import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { authenticateDoctorRequest } from "@/lib/security/api-auth";
import { verifyAppointmentAccessToken } from "@/lib/security/encryption";
import { normalizeAppointment, type ProgressLog } from "@/lib/types/appointment";
import { logAuditEvent } from "@/lib/services/audit-service";
import { checkRateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;
    const ip = req.headers.get("x-forwarded-for") || req.ip || "unknown";
    const rl = checkRateLimit(`progress:${ip}:${id}`, 20, 15 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many progress updates. Please try again later." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const token =
      typeof body?.token === "string"
        ? body.token.trim()
        : req.nextUrl.searchParams.get("token")?.trim();
    const rating = Number(body?.rating);
    const notes = typeof body?.notes === "string" ? body.notes.trim() : "";

    if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
      return NextResponse.json(
        { success: false, error: "Symptom rating must be an integer between 1 and 10." },
        { status: 400 }
      );
    }

    if (!notes || notes.length > 2000) {
      return NextResponse.json(
        { success: false, error: "Progress notes are required (max 2000 characters)." },
        { status: 400 }
      );
    }

    const db = getAdminDb();
    const apptRef = db.collection("appointments").doc(id);
    const snap = await apptRef.get();

    if (!snap.exists) {
      return NextResponse.json(
        { success: false, error: "Appointment not found." },
        { status: 404 }
      );
    }

    const appt = normalizeAppointment({ id: snap.id, ...snap.data() });

    // Authorize: valid signed accessToken, matching legacy accessSecret, owning Firebase user, or doctor
    let actorType: "patient" | "doctor" = "patient";
    let actorId: string | undefined;
    let actorEmail: string | undefined;
    let authorized = false;

    if (token) {
      if (verifyAppointmentAccessToken(token, id) || (appt.accessSecret && token === appt.accessSecret)) {
        authorized = true;
      }
    }

    if (!authorized) {
      const authHeader = req.headers.get("authorization");
      if (authHeader && authHeader.startsWith("Bearer ")) {
        try {
          const docAuth = await authenticateDoctorRequest(req);
          authorized = true;
          actorType = "doctor";
          actorId = docAuth.uid;
          actorEmail = docAuth.email;
        } catch {
          try {
            const decoded = await getAdminAuth().verifyIdToken(authHeader.substring(7).trim());
            const decodedEmail = decoded.email?.toLowerCase();
            if (
              (appt.patientId && appt.patientId === decoded.uid) ||
              (appt.patientEmail && decodedEmail && appt.patientEmail.toLowerCase() === decodedEmail)
            ) {
              authorized = true;
              actorType = "patient";
              actorId = decoded.uid;
              actorEmail = decodedEmail;
            }
          } catch {
            // Invalid token
          }
        }
      }
    }

    if (!authorized) {
      return NextResponse.json(
        { success: false, error: "UNAUTHORIZED: Valid appointment token or user authentication required." },
        { status: 401 }
      );
    }

    const logEntry: ProgressLog = {
      rating,
      notes,
      loggedAt: new Date().toISOString(),
    };

    await apptRef.update({
      progressLogs: FieldValue.arrayUnion(logEntry),
      updatedAt: new Date(),
    });

    await logAuditEvent({
      action: "APPOINTMENT_PROGRESS_LOGGED",
      entityType: "appointment",
      entityId: id,
      actor: {
        type: actorType,
        id: actorId,
        email: actorEmail,
        ip,
      },
      details: { rating },
      timestamp: logEntry.loggedAt,
    });

    return NextResponse.json({
      success: true,
      progressLog: logEntry,
    });
  } catch (err: unknown) {
    console.error("POST /api/appointments/[id]/progress error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to record progress update." },
      { status: 500 }
    );
  }
}
