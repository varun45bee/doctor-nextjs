import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/utils/phone";
import { normalizeAppointment } from "@/lib/types/appointment";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { createAppointmentAccessToken } from "@/lib/security/encryption";
import { sendEmailWithBrevo, sendWhatsAppViaCloud } from "@/lib/services/notification-service";

export const dynamic = "force-dynamic";

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_OTP_ATTEMPTS = 5;

function hashOtp(phoneKey: string, otp: string): string {
  const secret = process.env.APP_SECRET || process.env.GOOGLE_ENCRYPTION_KEY || "otp-fallback-dev-secret";
  return crypto.createHmac("sha256", secret).update(`${phoneKey}:${otp}`).digest("hex");
}

function safeTimingEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * POST /api/appointments/lookup
 * Two-step OTP-verified appointment lookup by registered patient phone.
 * Step 1: { phone } -> sends 6-digit OTP to registered contact (uniform response prevents enumeration).
 * Step 2: { phone, otp } -> verifies OTP and returns sanitized appointment + signed accessToken.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get("x-forwarded-for") || req.ip || "unknown";
    const ipLimit = checkRateLimit(`lookup:ip:${ip}`, 10, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many lookup attempts. Please try again later." },
        { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSeconds) } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
    const otp = typeof body?.otp === "string" ? body.otp.trim() : "";

    if (!phone) {
      return NextResponse.json(
        { success: false, error: "Please enter your registered 10-digit mobile number." },
        { status: 400 }
      );
    }

    const phoneKey = normalizePhone(phone);
    if (!phoneKey || phoneKey.length < 10) {
      return NextResponse.json(
        { success: false, error: "Invalid mobile number format." },
        { status: 400 }
      );
    }

    const phoneLimit = checkRateLimit(`lookup:phone:${phoneKey}`, 5, 15 * 60 * 1000);
    if (!phoneLimit.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many verification attempts for this number. Please try again later." },
        { status: 429, headers: { "Retry-After": String(phoneLimit.retryAfterSeconds) } }
      );
    }

    const db = getAdminDb();

    // STEP 1: Request OTP (uniform generic response to prevent phone enumeration)
    if (!otp) {
      const lookupSnap = await db.collection("appointment_lookup").doc(phoneKey).get();
      if (lookupSnap.exists) {
        const appointmentId = lookupSnap.data()?.appointmentId;
        if (appointmentId) {
          const apptSnap = await db.collection("appointments").doc(appointmentId).get();
          if (apptSnap.exists) {
            const appt = normalizeAppointment({ id: apptSnap.id, ...apptSnap.data() });
            const code = String(crypto.randomInt(100000, 1000000));
            const otpHash = hashOtp(phoneKey, code);

            await db.collection("appointment_otps").doc(phoneKey).set({
              otpHash,
              appointmentId,
              attempts: 0,
              expiresAt: Date.now() + OTP_TTL_MS,
              createdAt: new Date().toISOString(),
            });

            // Deliver OTP to registered channels
            if (appt.patientPhone) {
              await sendWhatsAppViaCloud(
                appt.patientPhone,
                `Your Dr. Pratima Agale Clinic verification code is ${code}. It expires in 10 minutes.`
              ).catch((err) => console.warn("OTP WhatsApp send warning:", err));
            }
            if (appt.patientEmail) {
              await sendEmailWithBrevo(
                appt.patientEmail,
                "Your Clinic Appointment Verification Code",
                `<p>Your verification code for Dr. Pratima Agale Homeopathy Clinic is <strong>${code}</strong>. It expires in 10 minutes.</p>`
              ).catch((err) => console.warn("OTP Email send warning:", err));
            }
          }
        }
      }

      return NextResponse.json({
        success: true,
        otpRequired: true,
        message: "If an appointment exists for this number, a 6-digit verification code has been sent to your registered WhatsApp/email.",
      });
    }

    // STEP 2: Verify OTP
    if (!/^\d{6}$/.test(otp)) {
      return NextResponse.json(
        { success: false, error: "Please enter a valid 6-digit verification code." },
        { status: 400 }
      );
    }

    const otpRef = db.collection("appointment_otps").doc(phoneKey);
    const otpSnap = await otpRef.get();

    if (!otpSnap.exists) {
      return NextResponse.json(
        { success: false, error: "Invalid or expired verification code." },
        { status: 401 }
      );
    }

    const otpData = otpSnap.data() as {
      otpHash: string;
      appointmentId: string;
      attempts: number;
      expiresAt: number;
    };

    if (Date.now() > otpData.expiresAt || otpData.attempts >= MAX_OTP_ATTEMPTS) {
      await otpRef.delete().catch(() => {});
      return NextResponse.json(
        { success: false, error: "Verification code expired or too many failed attempts. Please request a new code." },
        { status: 401 }
      );
    }

    const candidateHash = hashOtp(phoneKey, otp);
    if (!safeTimingEqualHex(candidateHash, otpData.otpHash)) {
      await otpRef.update({ attempts: (otpData.attempts || 0) + 1 }).catch(() => {});
      return NextResponse.json(
        { success: false, error: "Invalid verification code." },
        { status: 401 }
      );
    }

    // OTP verified: consume OTP and load appointment
    await otpRef.delete().catch(() => {});

    const apptSnap = await db.collection("appointments").doc(otpData.appointmentId).get();
    if (!apptSnap.exists) {
      return NextResponse.json(
        { success: false, error: "Appointment not found." },
        { status: 404 }
      );
    }

    const appointment = normalizeAppointment({
      id: apptSnap.id,
      ...apptSnap.data(),
    });

    // Strip internal secrets and private clinician notes
    const {
      accessSecret: _secret,
      doctorNotes: _docNotes,
      ...sanitizedAppointment
    } = appointment;

    const accessToken = createAppointmentAccessToken(appointment.id);

    return NextResponse.json({
      success: true,
      appointment: sanitizedAppointment,
      accessToken,
    });
  } catch (err: unknown) {
    console.error("POST /api/appointments/lookup error:", err);
    return NextResponse.json(
      { success: false, error: "Lookup failed. Please try again." },
      { status: 500 }
    );
  }
}
