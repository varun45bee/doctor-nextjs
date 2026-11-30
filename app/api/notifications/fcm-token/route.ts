import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { authenticateFirebaseUser } from "@/lib/security/api-auth";

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function validateToken(token: unknown): token is string {
  return typeof token === "string" && token.trim().length >= 20 && token.trim().length <= 4096;
}

export async function POST(req: NextRequest) {
  try {
    const decoded = await authenticateFirebaseUser(req);
    const body = await req.json().catch(() => null);
    const token = body?.token;

    if (!validateToken(token)) {
      return NextResponse.json({ error: "Invalid FCM token." }, { status: 400 });
    }

    const cleanToken = token.trim();
    const tokenId = hashToken(cleanToken);
    const db = getAdminDb();
    const docRef = db.collection("users").doc(decoded.uid).collection("fcmTokens").doc(tokenId);
    const existing = await docRef.get();

    const payload: Record<string, unknown> = {
      token: cleanToken,
      platform: "web",
      userAgent: req.headers.get("user-agent")?.slice(0, 256) || "unknown",
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (!existing.exists) {
      payload.createdAt = FieldValue.serverTimestamp();
    }

    await docRef.set(payload, { merge: true });

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Internal server error";
    if (message.startsWith("UNAUTHORIZED:")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("Error saving FCM token:", err);
    return NextResponse.json({ error: "Failed to save FCM token." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const decoded = await authenticateFirebaseUser(req);
    const body = await req.json().catch(() => null);
    const token = body?.token;

    if (!validateToken(token)) {
      return NextResponse.json({ error: "Invalid FCM token." }, { status: 400 });
    }

    const tokenId = hashToken(token.trim());
    const db = getAdminDb();
    await db.collection("users").doc(decoded.uid).collection("fcmTokens").doc(tokenId).delete();

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Internal server error";
    if (message.startsWith("UNAUTHORIZED:")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("Error removing FCM token:", err);
    return NextResponse.json({ error: "Failed to remove FCM token." }, { status: 500 });
  }
}
