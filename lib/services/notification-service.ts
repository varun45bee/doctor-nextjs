import { getAdminDb } from "@/lib/firebase-admin";
import type { NotificationJob } from "@/lib/types/appointment";
import {
  buildConfirmationEmail,
  buildCancellationEmail,
  buildRescheduledEmail,
  buildDoctorNewBookingEmail,
  buildDoctorNewChatEmail,
  buildWhatsAppTextMessage,
  type DoctorNewBookingEmailParams,
  EmailTemplateParams,
} from "@/lib/notifications/templates";
import { getAppBaseUrl } from "@/lib/utils/url";

export function getDoctorNotificationEmail(): string | undefined {
  const explicit = process.env.DOCTOR_NOTIFICATION_EMAIL?.trim();
  if (explicit) return explicit;
  const fromAllowed = process.env.NEXT_PUBLIC_ALLOWED_DOCTOR_EMAIL?.split(",")[0]?.trim();
  return fromAllowed || undefined;
}

/**
 * Sends a one-time Brevo email to Dr. Pratima Agale when a new appointment is booked.
 * Uses a deterministic Firestore marker to prevent duplicate notifications and never throws.
 */
export async function sendDoctorBookingNotification(
  params: Omit<DoctorNewBookingEmailParams, "baseUrl">
): Promise<{ sent: boolean; skipped?: boolean; error?: string }> {
  const doctorEmail = getDoctorNotificationEmail();
  if (!doctorEmail) {
    console.warn("Doctor notification email not configured; skipping doctor booking alert.");
    return { sent: false, skipped: true, error: "Doctor email not configured" };
  }

  const db = getAdminDb();
  const markerRef = db
    .collection("notificationJobs")
    .doc(`${params.appointmentId}_doctor_booking`);

  let claimed = false;
  try {
    await db.runTransaction(async (tx) => {
      const existing = await tx.get(markerRef);
      if (existing.exists) return;
      tx.set(markerRef, {
        id: markerRef.id,
        appointmentId: params.appointmentId,
        type: "doctor_new_booking",
        recipient: doctorEmail,
        status: "processing",
        createdAt: new Date().toISOString(),
      });
      claimed = true;
    });
  } catch (err) {
    console.warn("Failed to claim doctor booking notification marker:", err);
    return { sent: false, error: "Failed to claim notification marker" };
  }

  if (!claimed) {
    return { sent: false, skipped: true };
  }

  const tpl = buildDoctorNewBookingEmail({
    ...params,
    baseUrl: getAppBaseUrl(),
  });

  const res = await sendEmailWithBrevo(doctorEmail, tpl.subject, tpl.html);
  await markerRef
    .update({
      status: res.success ? "completed" : "failed",
      completedAt: new Date().toISOString(),
      lastError: res.error || null,
    })
    .catch(() => {});

  return { sent: res.success, error: res.error };
}

export interface DoctorNewChatNotificationResult {
  sent: boolean;
  skipped?: boolean;
  reason?: string;
  error?: string;
}

const PROCESSING_LOCK_TIMEOUT_MS = 2 * 60 * 1000;

/**
 * Sends a one-time Brevo email to Dr. Pratima Agale on the first patient message
 * of a conversation, guarded by an atomic Firestore transaction on `conversations/{id}`.
 * Never marks `firstMessageEmailSent = true` if Brevo fails, allowing safe retries.
 */
export async function sendDoctorNewChatNotification(params: {
  conversationId: string;
  requesterUid?: string;
}): Promise<DoctorNewChatNotificationResult> {
  const doctorEmail = getDoctorNotificationEmail();
  if (!doctorEmail) {
    return { sent: false, skipped: true, reason: "Doctor email not configured" };
  }

  const db = getAdminDb();
  const convRef = db.collection("conversations").doc(params.conversationId);

  let claimed = false;
  let patientName = "Guest";
  let createdAtIso = new Date().toISOString();
  let fallbackPreview = "New chat message";
  let unauthorized = false;
  let notFound = false;

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(convRef);
    if (!snap.exists) {
      notFound = true;
      return;
    }

    const data = snap.data() || {};
    if (
      params.requesterUid &&
      data.patientId &&
      data.patientId !== params.requesterUid &&
      params.conversationId !== `conv_${params.requesterUid}`
    ) {
      unauthorized = true;
      return;
    }

    if (data.firstMessageEmailSent === true) {
      return;
    }

    if (data.firstMessageEmailStatus === "processing" && data.firstMessageEmailAttemptedAt) {
      const attemptedMs = Date.parse(String(data.firstMessageEmailAttemptedAt));
      if (!Number.isNaN(attemptedMs) && Date.now() - attemptedMs < PROCESSING_LOCK_TIMEOUT_MS) {
        return;
      }
    }

    patientName = typeof data.patientName === "string" && data.patientName.trim()
      ? data.patientName.trim()
      : "Guest";
    fallbackPreview = typeof data.lastMessage === "string" && data.lastMessage.trim()
      ? data.lastMessage.trim()
      : "New chat message";
    if (data.createdAt?.toDate) {
      createdAtIso = data.createdAt.toDate().toISOString();
    } else if (typeof data.createdAt === "string") {
      createdAtIso = data.createdAt;
    }

    tx.update(convRef, {
      firstMessageEmailStatus: "processing",
      firstMessageEmailAttemptedAt: new Date().toISOString(),
    });
    claimed = true;
  });

  if (notFound) {
    return { sent: false, skipped: true, reason: "Conversation not found" };
  }
  if (unauthorized) {
    throw new Error("FORBIDDEN: User does not own this conversation.");
  }
  if (!claimed) {
    return { sent: false, skipped: true, reason: "Already sent or processing" };
  }

  // Read the first patient message from Firestore (authoritative server-side preview)
  let firstMessagePreview = fallbackPreview;
  try {
    const firstMsgSnap = await convRef
      .collection("messages")
      .where("senderRole", "==", "patient")
      .orderBy("createdAt", "asc")
      .limit(1)
      .get();
    if (!firstMsgSnap.empty) {
      const msgData = firstMsgSnap.docs[0].data();
      if (typeof msgData?.text === "string" && msgData.text.trim()) {
        firstMessagePreview = msgData.text.trim();
      }
    }
  } catch {
    // Fallback to conversation lastMessage if composite index is not yet built
  }

  const tpl = buildDoctorNewChatEmail({
    patientName,
    firstMessagePreview,
    createdAtIso,
    conversationStatus: "New Conversation",
    baseUrl: getAppBaseUrl(),
  });

  const res = await sendEmailWithBrevo(doctorEmail, tpl.subject, tpl.html);

  if (res.success) {
    await convRef
      .update({
        firstMessageEmailSent: true,
        firstMessageEmailStatus: "sent",
        firstMessageEmailSentAt: new Date().toISOString(),
        firstMessageEmailError: null,
      })
      .catch(() => {});
    return { sent: true };
  }

  await convRef
    .update({
      firstMessageEmailSent: false,
      firstMessageEmailStatus: "failed",
      firstMessageEmailError: res.error || "Brevo send failed",
    })
    .catch(() => {});

  return { sent: false, error: res.error };
}

export async function sendEmailWithBrevo(
  to: string,
  subject: string,
  htmlContent: string
): Promise<{ success: boolean; error?: string }> {
  const apiKey = process.env.BREVO_API_KEY;
  const from = process.env.EMAIL_FROM?.trim() || "clinic@pratimaagale.in";
  const fromName = process.env.EMAIL_FROM_NAME?.trim() || "Dr. Pratima Agale Clinic";

  if (!apiKey) {
    console.warn("BREVO_API_KEY is not configured; email sending skipped.");
    return { success: false, error: "BREVO_API_KEY not configured" };
  }

  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: fromName, email: from },
        to: [{ email: to }],
        subject,
        htmlContent,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("Brevo API error:", data);
      return {
        success: false,
        error: data?.message || data?.code || `HTTP ${res.status}`,
      };
    }

    return { success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Network error";
    console.error("Brevo fetch error:", err);
    return { success: false, error: message };
  }
}

export async function sendWhatsAppViaCloud(
  toPhone: string,
  bodyText: string
): Promise<{ success: boolean; error?: string }> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = process.env.PHONE_NUMBER_ID;

  if (!token || !phoneId) {
    console.warn("WhatsApp credentials not set; WhatsApp sending skipped.");
    return { success: false, error: "WhatsApp credentials not set" };
  }

  // Clean phone number: digits only
  const cleaned = toPhone.replace(/\D/g, "");
  const formattedPhone = cleaned.length === 10 ? `91${cleaned}` : cleaned;

  try {
    const res = await fetch(`https://graph.facebook.com/v23.0/${phoneId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: formattedPhone,
        type: "text",
        text: { body: bodyText },
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("WhatsApp Cloud API error:", data);
      return {
        success: false,
        error: data?.error?.message || `HTTP ${res.status}`,
      };
    }

    return { success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Network error";
    console.error("WhatsApp Cloud fetch error:", err);
    return { success: false, error: message };
  }
}

/**
 * Enqueues a notification job in the Firestore `notificationJobs` collection.
 * Uses a deterministic ID when `idempotencyKey` is provided to prevent duplicate jobs.
 */
export async function enqueueNotificationJob(
  job: Omit<NotificationJob, "id" | "status" | "retryCount" | "maxRetries" | "nextRetryAt" | "createdAt">,
  idempotencyKey?: string
): Promise<string> {
  const db = getAdminDb();
  const now = new Date();
  const jobId = idempotencyKey
    ? idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, "_")
    : `${job.appointmentId}_${job.type}_${Date.now()}`;
  const docRef = db.collection("notificationJobs").doc(jobId);

  const existing = await docRef.get();
  if (existing.exists) {
    return docRef.id;
  }

  const record: NotificationJob = {
    ...job,
    id: docRef.id,
    status: "pending",
    retryCount: 0,
    maxRetries: 3,
    nextRetryAt: now.toISOString(),
    createdAt: now.toISOString(),
  };

  await docRef.set(record);
  return docRef.id;
}

/**
 * Atomically claims and executes a specific notification job immediately (awaited).
 * Records completion or exponential-backoff retry state in Firestore.
 */
export async function dispatchNotificationJobNow(jobId: string): Promise<void> {
  const db = getAdminDb();
  const docRef = db.collection("notificationJobs").doc(jobId);

  let claimedJob: NotificationJob | null = null;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap.exists) return;
    const data = snap.data() as NotificationJob;
    if (data.status !== "pending") return;
    tx.update(docRef, { status: "processing" });
    claimedJob = data;
  });

  if (!claimedJob) return;
  const job = claimedJob as NotificationJob;

  try {
    const res = await executeNotificationJob(job);
    const isComplete =
      (job.channel === "email" && res.emailSent) ||
      (job.channel === "whatsapp" && res.whatsappSent) ||
      (job.channel === "both" && (res.emailSent || res.whatsappSent));

    if (isComplete) {
      await docRef.update({
        status: "completed",
        completedAt: new Date().toISOString(),
        lastError: res.errors.length ? res.errors.join("; ") : null,
      });
    } else {
      throw new Error(res.errors.join("; ") || "Delivery incomplete");
    }
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const newRetries = (job.retryCount || 0) + 1;

    if (newRetries >= job.maxRetries) {
      await docRef.update({
        status: "failed",
        retryCount: newRetries,
        lastError: errorMessage,
      });
    } else {
      const backoffMs = Math.pow(4, newRetries) * 30 * 1000;
      const nextTime = new Date(Date.now() + backoffMs).toISOString();
      await docRef.update({
        status: "pending",
        retryCount: newRetries,
        nextRetryAt: nextTime,
        lastError: errorMessage,
      });
    }
  }
}

/**
 * Processes a single notification job and updates Firestore.
 */
export async function executeNotificationJob(
  job: NotificationJob
): Promise<{ emailSent: boolean; whatsappSent: boolean; errors: string[] }> {
  const db = getAdminDb();
  const errors: string[] = [];
  let emailSent = false;
  let whatsappSent = false;

  const tplParams: EmailTemplateParams = {
    patientName: job.patientName,
    appointmentDate: job.appointmentDate,
    appointmentTime: job.appointmentTime,
    consultationType: job.consultationType,
    googleMeetUrl: job.googleMeetUrl,
    appointmentId: job.appointmentId,
    baseUrl: getAppBaseUrl(),
  };

  // 1. Send Email if requested and available
  if ((job.channel === "email" || job.channel === "both") && job.patientEmail) {
    let emailPayload: { subject: string; html: string };

    if (job.type === "booking_confirmed") {
      emailPayload = buildConfirmationEmail(tplParams);
    } else if (job.type === "booking_cancelled") {
      emailPayload = buildCancellationEmail(tplParams);
    } else if (job.type === "booking_rescheduled") {
      emailPayload = buildRescheduledEmail(tplParams);
    } else {
      emailPayload = buildConfirmationEmail(tplParams);
    }

    const emailRes = await sendEmailWithBrevo(
      job.patientEmail,
      emailPayload.subject,
      emailPayload.html
    );

    if (emailRes.success) {
      emailSent = true;
    } else {
      errors.push(`Email error: ${emailRes.error}`);
    }
  }

  // 2. Send WhatsApp if requested and phone available
  if ((job.channel === "whatsapp" || job.channel === "both") && job.patientPhone) {
    const waType =
      job.type === "booking_confirmed"
        ? "confirmed"
        : job.type === "booking_cancelled"
        ? "cancelled"
        : job.type === "booking_rescheduled"
        ? "rescheduled"
        : "reminder";

    const waText = buildWhatsAppTextMessage(waType, tplParams);
    const waRes = await sendWhatsAppViaCloud(job.patientPhone, waText);

    if (waRes.success) {
      whatsappSent = true;
    } else {
      errors.push(`WhatsApp error: ${waRes.error}`);
    }
  }

  // Update appointment notificationStatus if appointmentId present
  if (job.appointmentId) {
    const apptUpdate: Record<string, unknown> = {};
    if (job.patientEmail) {
      apptUpdate["notificationStatus.email"] = emailSent ? "sent" : "failed";
      if (emailSent) {
        apptUpdate["notificationStatus.emailSentAt"] = new Date().toISOString();
      }
    }
    if (job.patientPhone) {
      apptUpdate["notificationStatus.whatsapp"] = whatsappSent ? "sent" : "failed";
      if (whatsappSent) {
        apptUpdate["notificationStatus.whatsappSentAt"] = new Date().toISOString();
      }
    }

    await db
      .collection("appointments")
      .doc(job.appointmentId)
      .update(apptUpdate)
      .catch((err) => console.warn("Failed to update appointment notification status:", err));
  }

  return { emailSent, whatsappSent, errors };
}

/**
 * Worker function to process pending or retryable notification jobs.
 */
export async function processNotificationJobsWorker(limit = 10): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
}> {
  const db = getAdminDb();
  const now = new Date();

  const snapshot = await db
    .collection("notificationJobs")
    .where("status", "in", ["pending", "processing"])
    .where("nextRetryAt", "<=", now.toISOString())
    .limit(limit)
    .get();

  let processed = 0;
  let succeeded = 0;
  let failed = 0;

  for (const doc of snapshot.docs) {
    const job = doc.data() as NotificationJob;
    processed++;

    // Mark processing
    await doc.ref.update({ status: "processing" });

    try {
      const res = await executeNotificationJob(job);
      const isComplete =
        (job.channel === "email" && res.emailSent) ||
        (job.channel === "whatsapp" && res.whatsappSent) ||
        (job.channel === "both" && (res.emailSent || res.whatsappSent));

      if (isComplete) {
        succeeded++;
        await doc.ref.update({
          status: "completed",
          completedAt: new Date().toISOString(),
          lastError: res.errors.length ? res.errors.join("; ") : null,
        });
      } else {
        throw new Error(res.errors.join("; ") || "Delivery incomplete");
      }
    } catch (err: unknown) {
      failed++;
      const errorMessage = err instanceof Error ? err.message : String(err);
      const newRetries = (job.retryCount || 0) + 1;

      if (newRetries >= job.maxRetries) {
        await doc.ref.update({
          status: "failed",
          retryCount: newRetries,
          lastError: errorMessage,
        });
      } else {
        // Exponential backoff: 2 min, 8 min, 32 min
        const backoffMs = Math.pow(4, newRetries) * 30 * 1000;
        const nextTime = new Date(Date.now() + backoffMs).toISOString();

        await doc.ref.update({
          status: "pending",
          retryCount: newRetries,
          nextRetryAt: nextTime,
          lastError: errorMessage,
        });
      }
    }
  }

  return { processed, succeeded, failed };
}
