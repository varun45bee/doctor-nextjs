import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { verifyMetaWebhookSignature } from "@/lib/security/meta-webhook";

export const dynamic = "force-dynamic";

/**
 * Meta Webhook verification handshake
 */
export async function GET(req: NextRequest) {
  const mode = req.nextUrl.searchParams.get("hub.mode");
  const token = req.nextUrl.searchParams.get("hub.verify_token");
  const challenge = req.nextUrl.searchParams.get("hub.challenge");

  const expectedToken = process.env.VERIFY_TOKEN;

  if (mode === "subscribe" && expectedToken && token === expectedToken) {
    return new Response(challenge ?? "", {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  return NextResponse.json(
    { error: "Webhook verification failed." },
    { status: 403 }
  );
}

/**
 * Meta Webhook event receiver for status updates & message deliveries
 */
export async function POST(req: NextRequest) {
  let rawBody = "";
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const signature = req.headers.get("x-hub-signature-256");
  const sigCheck = verifyMetaWebhookSignature(rawBody, signature);
  if (!sigCheck.ok) {
    return NextResponse.json(
      { error: sigCheck.error || "Unauthorized" },
      { status: sigCheck.status || 401 }
    );
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody || "{}");
  } catch {
    return NextResponse.json({ error: "Malformed JSON payload" }, { status: 400 });
  }

  try {
    // Process status updates (e.g. sent, delivered, read, failed)
    const entries = Array.isArray(payload.entry) ? payload.entry : [];
    const db = getAdminDb();

    for (const entry of entries) {
      for (const change of entry.changes || []) {
        const statuses = change.value?.statuses || [];
        for (const st of statuses) {
          const recipientId = st.recipient_id;
          const status = st.status; // "delivered", "read", "failed"

          if (recipientId && status) {
            try {
              const snapshot = await db
                .collection("appointments")
                .where("patientPhone", "==", recipientId)
                .orderBy("createdAt", "desc")
                .limit(1)
                .get();

              if (!snapshot.empty) {
                const apptDoc = snapshot.docs[0];
                await apptDoc.ref.update({
                  "notificationStatus.whatsapp": status === "failed" ? "failed" : "sent",
                  "notificationStatus.whatsappDelivery": status,
                  "notificationStatus.whatsappDeliveredAt": new Date().toISOString(),
                });
              }
            } catch (err) {
              console.warn("Could not record WhatsApp status in appointment:", err instanceof Error ? err.message : "Unknown");
            }
          }
        }
      }
    }

    return NextResponse.json({ success: true, status: "EVENT_RECEIVED" });
  } catch (err: unknown) {
    console.error("WhatsApp webhook error:", err instanceof Error ? err.message : "Unknown");
    return NextResponse.json({ error: "Webhook processing error" }, { status: 500 });
  }
}
