import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { getAdminAuth } from "@/lib/firebase-admin";
import { isAllowedDoctorEmail } from "@/lib/doctor-access";

export interface AuthenticatedDoctor {
  uid: string;
  email: string;
}

/**
 * Extracts and verifies a Firebase ID token from the Authorization header.
 * Throws UNAUTHORIZED if the header is missing, malformed, or the token is invalid/expired.
 */
export async function authenticateFirebaseUser(req: NextRequest): Promise<DecodedIdToken> {
  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("UNAUTHORIZED: Missing or malformed Authorization header.");
  }

  const token = authHeader.substring(7).trim();
  if (!token) {
    throw new Error("UNAUTHORIZED: Empty Bearer token.");
  }

  const auth = getAdminAuth();
  try {
    return await auth.verifyIdToken(token);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Token verification failed";
    throw new Error(`UNAUTHORIZED: ${msg}`);
  }
}

/**
 * Extracts and verifies the Firebase ID token from the Authorization header
 * and enforces doctor authorization.
 * Throws UNAUTHORIZED (401) for invalid/missing auth, FORBIDDEN (403) for non-doctors.
 */
export async function authenticateDoctorRequest(
  req: NextRequest
): Promise<AuthenticatedDoctor> {
  const decoded = await authenticateFirebaseUser(req);
  const email = decoded.email?.toLowerCase() || "";
  const hasDoctorClaim = decoded.role === "doctor" || decoded.doctor === true;

  if (!hasDoctorClaim && (!email || !isAllowedDoctorEmail(email))) {
    throw new Error("FORBIDDEN: User does not have doctor privileges.");
  }

  return {
    uid: decoded.uid,
    email,
  };
}

/**
 * Verifies that the internal worker secret or admin token is present.
 */
export function verifyWorkerSecret(req: NextRequest): boolean {
  const authHeader = req.headers.get("authorization");
  const configuredSecret = process.env.INTERNAL_WORKER_SECRET || process.env.APP_SECRET;

  if (configuredSecret && authHeader === `Bearer ${configuredSecret}`) {
    return true;
  }

  const querySecret = req.nextUrl.searchParams.get("secret");
  if (configuredSecret && querySecret === configuredSecret) {
    return true;
  }

  return false;
}
