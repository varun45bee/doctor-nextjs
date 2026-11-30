import { NextResponse } from "next/server";

/**
 * Deprecated unused WhatsApp webhook stub.
 * Active webhooks are handled by /api/webhook and /api/integrations/whatsapp/webhook.
 */
export async function GET() {
  return NextResponse.json(
    { error: "This endpoint has been deprecated." },
    { status: 410 }
  );
}

export async function POST() {
  return NextResponse.json(
    { error: "This endpoint has been deprecated." },
    { status: 410 }
  );
}
