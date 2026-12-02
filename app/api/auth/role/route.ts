import { NextRequest, NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { isAllowedDoctorEmail } from "@/lib/doctor-access";
import { authenticateFirebaseUser } from "@/lib/security/api-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const decoded = await authenticateFirebaseUser(req);
    const hasDoctorClaim = decoded.role === "doctor" || decoded.doctor === true;
    let isDoctor = hasDoctorClaim || isAllowedDoctorEmail(decoded.email);

    if (!isDoctor) {
      const userSnap = await getAdminDb()
        .collection("users")
        .doc(decoded.uid)
        .get()
        .catch(() => null);
      if (userSnap?.exists && userSnap.data()?.role === "doctor") {
        isDoctor = true;
      }
    }

    if (isDoctor && !hasDoctorClaim) {
      await getAdminAuth()
        .setCustomUserClaims(decoded.uid, { role: "doctor" })
        .catch(() => {});
    }

    return NextResponse.json({
      success: true,
      role: isDoctor ? "doctor" : "patient",
      isDoctor,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unauthorized";
    if (message.startsWith("UNAUTHORIZED:")) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    console.error("Role verification error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to verify role." },
      { status: 500 }
    );
  }
}
