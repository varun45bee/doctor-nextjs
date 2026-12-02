import { getAdminDb } from "@/lib/firebase-admin";
import {
  reserveSlotAtomic,
  confirmSlotLock,
  releaseSlotLock,
  buildSlotLockId,
} from "@/lib/services/slot-service";
import {
  enqueueNotificationJob,
  dispatchNotificationJobNow,
  sendDoctorBookingNotification,
} from "@/lib/services/notification-service";
import { logAuditEvent } from "@/lib/services/audit-service";
import { verifyAppointmentAccessToken } from "@/lib/security/encryption";
import { getSlotTimestamps, isSlotInPast } from "@/lib/utils/timezone";
import {
  Appointment,
  ConsultationType,
  normalizeAppointment,
} from "@/lib/types/appointment";

export interface CreateBookingInput {
  doctorId?: string;
  patientName: string;
  patientEmail: string;
  patientPhone: string;
  appointmentDate: string; // YYYY-MM-DD
  appointmentTime: string; // HH:mm
  consultationType: ConsultationType;
  condition?: string;
  age?: string;
  message?: string;
  lang?: string;
  idempotencyKey?: string;
  patientId?: string;
}

export async function createAppointmentBooking(
  input: CreateBookingInput,
  actorIp?: string
): Promise<{
  success: boolean;
  appointment: Appointment;
  isDuplicate?: boolean;
}> {
  const doctorId = input.doctorId || "default_doctor";

  // 1. Atomically reserve slot lock and create pending appointment
  const reservation = await reserveSlotAtomic({
    ...input,
    doctorId,
    date: input.appointmentDate,
    time: input.appointmentTime,
  });

  const { appointmentId, slotLockId, accessSecret, isDuplicate } = reservation;
  const db = getAdminDb();
  const apptRef = db.collection("appointments").doc(appointmentId);

  // If this was an idempotent duplicate, return existing appointment directly
  if (isDuplicate) {
    const snap = await apptRef.get();
    return {
      success: true,
      appointment: normalizeAppointment({ id: snap.id, ...snap.data() }),
      isDuplicate: true,
    };
  }

  // 2. Prepare appointment entity for Calendar & Meet creation
  const tempAppointment: Appointment = {
    id: appointmentId,
    patientId: input.patientId,
    patientName: input.patientName,
    patientEmail: input.patientEmail,
    patientPhone: input.patientPhone,
    doctorId,
    appointmentDate: input.appointmentDate,
    appointmentTime: input.appointmentTime,
    timezone: "Asia/Kolkata",
    consultationType: input.consultationType,
    status: "Pending",
    condition: input.condition,
    age: input.age,
    message: input.message,
    lang: input.lang,
    accessSecret,
    createdAt: new Date(),
  };

  // 3. Mark appointment Confirmed
  const updates: Record<string, unknown> = {
    status: "Confirmed",
    calendarSyncStatus: "not_applicable",
    meetingStatus: "not_applicable",
    updatedAt: new Date(),
  };

  await apptRef.update(updates);

  // 4. Confirm slot lock
  await confirmSlotLock(slotLockId, appointmentId);

  // 5. Create / update appointment lookup for legacy / phone lookup
  try {
    const phoneClean = input.patientPhone.replace(/\D/g, "");
    const phoneKey = phoneClean.length === 10 ? `91${phoneClean}` : phoneClean;
    if (phoneKey) {
      await db.collection("appointment_lookup").doc(phoneKey).set({
        patientName: input.patientName,
        patientPhone: input.patientPhone,
        appointmentDate: input.appointmentDate,
        appointmentTime: input.appointmentTime,
        status: "Confirmed",
        appointmentId,
        updatedAt: new Date(),
      });
    }
  } catch (lookupErr) {
    console.warn("Could not write appointment_lookup doc:", lookupErr);
  }

  // 7. Notify Dr. Pratima Agale of the new booking (non-blocking for booking validity)
  const actualStatus = String(updates.status || tempAppointment.status || "Pending");
  await sendDoctorBookingNotification({
    appointmentId,
    patientName: input.patientName,
    patientEmail: input.patientEmail,
    patientPhone: input.patientPhone,
    consultationType: input.consultationType,
    appointmentDate: input.appointmentDate,
    appointmentTime: input.appointmentTime,
    consultationReason: input.condition || input.message,
    createdAtIso: new Date().toISOString(),
    status: actualStatus,
  }).catch((docErr) => {
    console.warn("Doctor booking notification failed (appointment preserved):", docErr);
  });

  // 8. Enqueue durable notification job (Email & WhatsApp) and await immediate dispatch
  const jobId = await enqueueNotificationJob(
    {
      appointmentId,
      type: "booking_confirmed",
      channel: "both",
      patientName: input.patientName,
      patientEmail: input.patientEmail,
      patientPhone: input.patientPhone,
      appointmentDate: input.appointmentDate,
      appointmentTime: input.appointmentTime,
      consultationType: input.consultationType,
      googleMeetUrl: undefined,
    },
    `${appointmentId}_booking_confirmed`
  );

  await dispatchNotificationJobNow(jobId).catch((dispatchErr) => {
    console.warn("Immediate notification dispatch deferred to retry worker:", dispatchErr instanceof Error ? dispatchErr.message : "Unknown");
  });

  // 8. Audit Log
  await logAuditEvent({
    action: "APPOINTMENT_CREATED",
    entityType: "appointment",
    entityId: appointmentId,
    actor: {
      type: "patient",
      ip: actorIp,
    },
    details: {
      date: input.appointmentDate,
      time: input.appointmentTime,
      type: input.consultationType,
      calendarSyncStatus: "not_applicable",
    },
    timestamp: new Date().toISOString(),
  });

  const finalSnap = await apptRef.get();
  return {
    success: true,
    appointment: normalizeAppointment({ id: finalSnap.id, ...finalSnap.data() }),
  };
}

export async function cancelAppointmentBooking(params: {
  appointmentId: string;
  actor: { type: "doctor" | "patient" | "admin"; id?: string; ip?: string };
  reason?: string;
  token?: string; // patient access secret
}): Promise<{ success: boolean; appointment: Appointment }> {
  const db = getAdminDb();
  const apptRef = db.collection("appointments").doc(params.appointmentId);
  const snap = await apptRef.get();

  if (!snap.exists) {
    throw new Error("Appointment not found");
  }

  const appt = normalizeAppointment({ id: snap.id, ...snap.data() });

  // Security check: if patient, verify signed access token or legacy accessSecret
  if (params.actor.type === "patient") {
    const hasSignedToken = Boolean(
      params.token && verifyAppointmentAccessToken(params.token, params.appointmentId)
    );
    const hasLegacySecret = Boolean(
      params.token && appt.accessSecret && params.token === appt.accessSecret
    );
    if (!hasSignedToken && !hasLegacySecret) {
      throw new Error("UNAUTHORIZED: Invalid appointment access token");
    }
  }

  if (appt.status === "Cancelled") {
    return { success: true, appointment: appt };
  }

  // 1. Release slot lock
  const slotLockId = buildSlotLockId(
    appt.doctorId,
    appt.appointmentDate,
    appt.appointmentTime
  );
  await releaseSlotLock(slotLockId);

  // 2. Update appointment in Firestore
  const nowIso = new Date().toISOString();
  await apptRef.update({
    status: "Cancelled",
    cancellationReason: params.reason || "Cancelled by user",
    cancelledAt: nowIso,
    cancelledBy: params.actor.type,
    updatedAt: new Date(),
  });

  // 4. Update lookup
  if (appt.patientPhone) {
    const phoneClean = appt.patientPhone.replace(/\D/g, "");
    const phoneKey = phoneClean.length === 10 ? `91${phoneClean}` : phoneClean;
    if (phoneKey) {
      await db
        .collection("appointment_lookup")
        .doc(phoneKey)
        .update({ status: "Cancelled", updatedAt: new Date() })
        .catch(() => {});
    }
  }

  // 5. Enqueue & dispatch cancellation notification
  const cancelJobId = await enqueueNotificationJob(
    {
      appointmentId: appt.id,
      type: "booking_cancelled",
      channel: "both",
      patientName: appt.patientName,
      patientEmail: appt.patientEmail,
      patientPhone: appt.patientPhone,
      appointmentDate: appt.appointmentDate,
      appointmentTime: appt.appointmentTime,
      consultationType: appt.consultationType,
      googleMeetUrl: appt.googleMeetUrl,
    },
    `${appt.id}_booking_cancelled`
  );
  await dispatchNotificationJobNow(cancelJobId).catch((err) => {
    console.warn("Cancellation notification deferred to worker:", err instanceof Error ? err.message : "Unknown");
  });

  // 6. Audit log
  await logAuditEvent({
    action: "APPOINTMENT_CANCELLED",
    entityType: "appointment",
    entityId: appt.id,
    actor: params.actor,
    details: { reason: params.reason },
    timestamp: nowIso,
  });

  const updatedSnap = await apptRef.get();
  return {
    success: true,
    appointment: normalizeAppointment({ id: updatedSnap.id, ...updatedSnap.data() }),
  };
}

export async function rescheduleAppointmentBooking(params: {
  appointmentId: string;
  newDate: string;
  newTime: string;
  actor: { type: "doctor" | "patient" | "admin"; id?: string; ip?: string };
  reason?: string;
  token?: string; // patient access secret
}): Promise<{ success: boolean; appointment: Appointment }> {
  const db = getAdminDb();
  const apptRef = db.collection("appointments").doc(params.appointmentId);
  const snap = await apptRef.get();

  if (!snap.exists) {
    throw new Error("Appointment not found");
  }

  const appt = normalizeAppointment({ id: snap.id, ...snap.data() });

  // Security check
  if (params.actor.type === "patient") {
    const hasSignedToken = Boolean(
      params.token && verifyAppointmentAccessToken(params.token, params.appointmentId)
    );
    const hasLegacySecret = Boolean(
      params.token && appt.accessSecret && params.token === appt.accessSecret
    );
    if (!hasSignedToken && !hasLegacySecret) {
      throw new Error("UNAUTHORIZED: Invalid appointment access token");
    }
  }

  const oldDate = appt.appointmentDate;
  const oldTime = appt.appointmentTime;

  if (oldDate === params.newDate && oldTime === params.newTime) {
    return { success: true, appointment: appt };
  }

  if (isSlotInPast(params.newDate, params.newTime)) {
    throw new Error("INVALID_SLOT: Cannot reschedule an appointment to a past date or time.");
  }

  // 1. Reserve the new slot atomically (checks both confirmed and active reserved locks + appointments)
  const newLockId = buildSlotLockId(appt.doctorId, params.newDate, params.newTime);
  const oldLockId = buildSlotLockId(appt.doctorId, oldDate, oldTime);
  const newLockRef = db.collection("slotLocks").doc(newLockId);
  const now = new Date();
  const { startIso, endIso } = getSlotTimestamps(params.newDate, params.newTime);

  await db.runTransaction(async (transaction) => {
    const lockDoc = await transaction.get(newLockRef);
    if (lockDoc.exists) {
      const lData = lockDoc.data();
      const lockExpires = lData?.expiresAt?.toDate
        ? lData.expiresAt.toDate()
        : new Date(lData?.expiresAt || 0);

      if (lData?.status === "confirmed") {
        throw new Error("SLOT_ALREADY_BOOKED: The new time slot is already booked.");
      }

      if (
        lData?.status === "reserved" &&
        lData?.appointmentId !== appt.id &&
        lockExpires.getTime() > now.getTime()
      ) {
        throw new Error("SLOT_LOCKED: The new time slot is currently on temporary hold.");
      }
    }

    const conflictQuery = await transaction.get(
      db
        .collection("appointments")
        .where("doctorId", "==", appt.doctorId)
        .where("appointmentDate", "==", params.newDate)
        .where("appointmentTime", "==", params.newTime)
    );

    for (const docSnap of conflictQuery.docs) {
      if (docSnap.id === appt.id) continue;
      const st = docSnap.data().status;
      if (st === "Confirmed" || st === "Pending") {
        throw new Error("SLOT_ALREADY_BOOKED: An appointment already exists for this slot.");
      }
    }

    transaction.set(newLockRef, {
      id: newLockId,
      doctorId: appt.doctorId,
      date: params.newDate,
      time: params.newTime,
      appointmentId: appt.id,
      lockedAt: now,
      status: "confirmed",
      updatedAt: now,
    });

    transaction.update(apptRef, {
      appointmentDate: params.newDate,
      appointmentTime: params.newTime,
      startTimestamp: startIso,
      endTimestamp: endIso,
      rescheduledFrom: `${oldDate} ${oldTime}`,
      updatedAt: now,
    });
  });

  // 2. Release old slot lock safely after new lock + appointment update commit
  if (oldLockId !== newLockId) {
    await releaseSlotLock(oldLockId);
  }

  const nowIso = new Date().toISOString();

  // 3. Update appointment_lookup
  if (appt.patientPhone) {
    const phoneClean = appt.patientPhone.replace(/\D/g, "");
    const phoneKey = phoneClean.length === 10 ? `91${phoneClean}` : phoneClean;
    if (phoneKey) {
      await db
        .collection("appointment_lookup")
        .doc(phoneKey)
        .update({
          appointmentDate: params.newDate,
          appointmentTime: params.newTime,
          updatedAt: new Date(),
        })
        .catch(() => {});
    }
  }

  // 4. Enqueue & dispatch reschedule notification
  const reschedJobId = await enqueueNotificationJob(
    {
      appointmentId: appt.id,
      type: "booking_rescheduled",
      channel: "both",
      patientName: appt.patientName,
      patientEmail: appt.patientEmail,
      patientPhone: appt.patientPhone,
      appointmentDate: params.newDate,
      appointmentTime: params.newTime,
      consultationType: appt.consultationType,
      googleMeetUrl: appt.googleMeetUrl,
    },
    `${appt.id}_booking_rescheduled_${params.newDate}_${params.newTime}`
  );
  await dispatchNotificationJobNow(reschedJobId).catch((err) => {
    console.warn("Reschedule notification deferred to worker:", err instanceof Error ? err.message : "Unknown");
  });

  // 7. Audit log
  await logAuditEvent({
    action: "APPOINTMENT_RESCHEDULED",
    entityType: "appointment",
    entityId: appt.id,
    actor: params.actor,
    details: {
      from: `${oldDate} ${oldTime}`,
      to: `${params.newDate} ${params.newTime}`,
      reason: params.reason,
    },
    timestamp: nowIso,
  });

  const updatedSnap = await apptRef.get();
  return {
    success: true,
    appointment: normalizeAppointment({ id: updatedSnap.id, ...updatedSnap.data() }),
  };
}
