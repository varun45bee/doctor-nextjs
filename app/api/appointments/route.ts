import { NextRequest, NextResponse } from "next/server";
import { createAppointmentBooking } from "@/lib/services/booking-manager";
import { isValidPhone } from "@/lib/phone-validation";
import { getAdminAuth } from "@/lib/firebase-admin";
import { isSlotInPast } from "@/lib/utils/timezone";
import { createAppointmentAccessToken } from "@/lib/security/encryption";
import { checkRateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const clientIp =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.ip ||
      "unknown";
    const rl = checkRateLimit(`appointments:create:${clientIp}`, 15, 15 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many booking requests. Please wait a few minutes and try again." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const body = await req.json().catch(() => ({}));

    const {
      patientName,
      patientEmail,
      patientPhone,
      appointmentDate,
      appointmentTime,
      consultationType = "online",
      condition,
      age,
      message,
      lang = "en",
      doctorId = "default_doctor",
    } = body;

    // Derive authenticated patientId strictly from verified Firebase ID token if provided
    let verifiedPatientId: string | undefined;
    const authHeader = req.headers.get("authorization");
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const idToken = authHeader.substring(7).trim();
      if (idToken) {
        try {
          const decoded = await getAdminAuth().verifyIdToken(idToken);
          verifiedPatientId = decoded.uid;
        } catch {
          return NextResponse.json(
            { success: false, error: "Invalid or expired authentication session." },
            { status: 401 }
          );
        }
      }
    }

    // Idempotency key from header or body
    const idempotencyKey =
      req.headers.get("idempotency-key") ||
      req.headers.get("x-idempotency-key") ||
      (typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : undefined);

    // Validation
    if (!patientName || typeof patientName !== "string" || patientName.trim().length < 2) {
      return NextResponse.json(
        { success: false, error: "Patient name must be at least 2 characters long." },
        { status: 400 }
      );
    }

    if (!patientEmail || typeof patientEmail !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patientEmail.trim())) {
      return NextResponse.json(
        { success: false, error: "A valid email address is required." },
        { status: 400 }
      );
    }

    if (!patientPhone || typeof patientPhone !== "string" || !isValidPhone(patientPhone)) {
      return NextResponse.json(
        { success: false, error: "A valid 10-digit mobile number is required." },
        { status: 400 }
      );
    }

    if (!appointmentDate || typeof appointmentDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(appointmentDate)) {
      return NextResponse.json(
        { success: false, error: "Valid appointment date (YYYY-MM-DD) is required." },
        { status: 400 }
      );
    }

    if (!appointmentTime || typeof appointmentTime !== "string" || !/^\d{1,2}:\d{2}$/.test(appointmentTime)) {
      return NextResponse.json(
        { success: false, error: "Valid appointment time (HH:mm) is required." },
        { status: 400 }
      );
    }

    if (isSlotInPast(appointmentDate, appointmentTime)) {
      return NextResponse.json(
        { success: false, error: "Selected date and time slot is in the past." },
        { status: 400 }
      );
    }

    if (consultationType !== "online" && consultationType !== "in-person") {
      return NextResponse.json(
        { success: false, error: "Consultation type must be 'online' or 'in-person'." },
        { status: 400 }
      );
    }

    const ip = req.headers.get("x-forwarded-for") || req.ip || undefined;

    const result = await createAppointmentBooking(
      {
        doctorId: typeof doctorId === "string" && doctorId.trim() ? doctorId.trim() : "default_doctor",
        patientName: patientName.trim(),
        patientEmail: patientEmail.trim().toLowerCase(),
        patientPhone: patientPhone.trim(),
        appointmentDate,
        appointmentTime,
        consultationType,
        condition: typeof condition === "string" ? condition.trim() : undefined,
        age: age !== undefined && age !== null ? String(age).trim() : undefined,
        message: typeof message === "string" ? message.trim() : undefined,
        lang: typeof lang === "string" ? lang.trim() : "en",
        idempotencyKey,
        patientId: verifiedPatientId,
      },
      ip
    );

    const { accessSecret: _secret, ...safeAppointment } = result.appointment;
    const accessToken = createAppointmentAccessToken(result.appointment.id);

    return NextResponse.json(
      {
        success: true,
        isDuplicate: result.isDuplicate,
        appointment: safeAppointment,
        accessToken,
      },
      { status: result.isDuplicate ? 200 : 201 }
    );
  } catch (err: unknown) {
    const errorStr = err instanceof Error ? err.message : String(err);

    if (errorStr.startsWith("SLOT_ALREADY_BOOKED") || errorStr.startsWith("SLOT_LOCKED")) {
      return NextResponse.json(
        { success: false, error: errorStr.split(": ")[1] || errorStr },
        { status: 409 }
      );
    }

    console.error("Booking error in POST /api/appointments:", err);
    return NextResponse.json(
      { success: false, error: "Failed to create appointment. Please try again." },
      { status: 500 }
    );
  }
}
