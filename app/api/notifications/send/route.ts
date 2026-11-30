import { NextRequest, NextResponse } from "next/server";
import { getAdminDb, getAdminMessaging } from "@/lib/firebase-admin";
import { authenticateDoctorRequest, verifyWorkerSecret } from "@/lib/security/api-auth";

const INVALID_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

function sanitizeRelativeUrl(rawUrl: unknown): string {
  const fallback = "/patient/dashboard";
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return fallback;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.hostname === "www.pratimaagale.in" ||
      parsed.hostname === "pratimaagale.in" ||
      parsed.hostname === "localhost"
    ) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}` || fallback;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export async function POST(req: NextRequest) {
  try {
    const isWorker = verifyWorkerSecret(req);
    if (!isWorker) {
      await authenticateDoctorRequest(req);
    }

    const body = await req.json().catch(() => null);
    const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
    const directToken = typeof body?.token === "string" ? body.token.trim() : "";
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const messageBody = typeof body?.body === "string" ? body.body.trim() : "";
    const icon =
      typeof body?.icon === "string" && body.icon.trim().startsWith("/")
        ? body.icon.trim()
        : "/logo.png";
    const targetUrl = sanitizeRelativeUrl(body?.url);

    if (!title || !messageBody) {
      return NextResponse.json(
        { error: "Notification title and body are required." },
        { status: 400 }
      );
    }

    if (!userId && !directToken) {
      return NextResponse.json(
        { error: "Either userId or token is required." },
        { status: 400 }
      );
    }

    const db = getAdminDb();
    const tokenRecords: Array<{ docId?: string; token: string }> = [];

    if (directToken) {
      tokenRecords.push({ token: directToken });
    } else {
      const snapshot = await db
        .collection("users")
        .doc(userId)
        .collection("fcmTokens")
        .get();
      snapshot.forEach((docSnap) => {
        const tokenValue = docSnap.data()?.token;
        if (typeof tokenValue === "string" && tokenValue.trim()) {
          tokenRecords.push({ docId: docSnap.id, token: tokenValue.trim() });
        }
      });
    }

    if (tokenRecords.length === 0) {
      return NextResponse.json(
        { success: true, sentCount: 0, failureCount: 0, cleanedUpTokens: 0 },
        { status: 200 }
      );
    }

    const messaging = getAdminMessaging();
    const response = await messaging.sendEachForMulticast({
      tokens: tokenRecords.map((r) => r.token),
      notification: {
        title,
        body: messageBody,
      },
      webpush: {
        notification: {
          title,
          body: messageBody,
          icon,
          badge: "/apple-touch-icon.png",
        },
        fcmOptions: {
          link: targetUrl,
        },
      },
      data: {
        title,
        body: messageBody,
        icon,
        url: targetUrl,
      },
    });

    let cleanedUpTokens = 0;
    const cleanupPromises: Promise<unknown>[] = [];

    response.responses.forEach((res, idx) => {
      if (!res.success && res.error && INVALID_TOKEN_CODES.has(res.error.code)) {
        const record = tokenRecords[idx];
        if (userId && record?.docId) {
          cleanedUpTokens += 1;
          cleanupPromises.push(
            db.collection("users").doc(userId).collection("fcmTokens").doc(record.docId).delete()
          );
        }
      }
    });

    if (cleanupPromises.length > 0) {
      await Promise.allSettled(cleanupPromises);
    }

    return NextResponse.json({
      success: true,
      sentCount: response.successCount,
      failureCount: response.failureCount,
      cleanedUpTokens,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Internal server error";
    if (message.startsWith("UNAUTHORIZED:")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (message.startsWith("FORBIDDEN:")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    console.error("Error sending FCM notification:", err);
    return NextResponse.json({ error: "Failed to send notification." }, { status: 500 });
  }
}
