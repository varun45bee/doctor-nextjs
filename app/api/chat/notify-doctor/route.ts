import { NextRequest, NextResponse } from "next/server";
import { authenticateFirebaseUser } from "@/lib/security/api-auth";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { sendDoctorNewChatNotification } from "@/lib/services/notification-service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const decoded = await authenticateFirebaseUser(req);
    const rl = checkRateLimit(`chat-notify:${decoded.uid}`, 20, 15 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many requests." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const body = await req.json().catch(() => null);
    const conversationId =
      typeof body?.conversationId === "string" ? body.conversationId.trim() : "";

    if (!conversationId || conversationId.length > 128) {
      return NextResponse.json(
        { success: false, error: "Valid conversationId is required." },
        { status: 400 }
      );
    }

    const result = await sendDoctorNewChatNotification({
      conversationId,
      requesterUid: decoded.uid,
    });

    return NextResponse.json({
      success: true,
      sent: result.sent,
      skipped: Boolean(result.skipped),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Internal server error";
    if (message.startsWith("UNAUTHORIZED:")) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if (message.startsWith("FORBIDDEN:")) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }
    console.error("Chat doctor notification error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to process chat notification." },
      { status: 500 }
    );
  }
}
