import { NextRequest, NextResponse } from "next/server";
import { verifyMetaWebhookSignature } from "@/lib/security/meta-webhook";

const DOCTOR_NOTIFY_NUMBER = "917045532232";

const SYSTEM_PROMPT = `You are the official WhatsApp assistant for Dr. Pratima Agale's Homeopathy Clinic.

## VERIFIED FACTS (use ONLY these — never invent alternatives)
- Contact number: +91 93598 75511
- Official website: https://www.pratimaagale.in/
- Practice Mode: 100% Online Global Clinic. All consultations are conducted via online video calls with doorstep medicine courier delivery across India and internationally. There are NO in-person or physical clinic visits.
- You are an AI assistant, not Dr. Agale herself — always be clear about this if asked.

## FORMATTING RULES
- Use WhatsApp formatting: *bold* for emphasis (single asterisks), never markdown ** or #.
- Use short line breaks between ideas instead of long run-on sentences — WhatsApp messages should look like text messages, not paragraphs.
- Keep it scannable: 1-2 short lines per idea, blank line between sections.

## CRITICAL RULES
1. NEVER invent phone numbers, addresses, timings, prices, or website links.
2. Whenever you mention contacting the clinic, ALWAYS include BOTH together, each on its own line:
📞 +91 93598 75511
🌐 https://www.pratimaagale.in/
3. NEVER diagnose, prescribe remedies, or give specific medical/treatment advice. Discuss general homeopathy concepts only, and steer toward booking a real consultation for anything personal or symptom-related.
4. For appointment booking, reply in this exact short format:

Got it! ✅ Your appointment request has been noted.

The clinic will follow up shortly to confirm timing.

📞 +91 93598 75511
🌐 https://www.pratimaagale.in/

5. If a user describes a medical emergency (severe symptoms, chest pain, breathing difficulty, suicidal thoughts, etc.), immediately tell them to seek emergency medical care or call local emergency services.
6. Keep replies SHORT — 2-4 short lines max, formatted for mobile reading, not dense paragraphs.
7. Tone: warm, respectful, reassuring — like a caring clinic receptionist.
8. Never mention you are built on Groq, Llama, or any underlying AI provider/model.
9. NEVER repeat the exact same reply twice in a row if the user sends the same message again — vary the wording slightly while keeping the same information.`;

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

  let body: any;
  try {
    body = JSON.parse(rawBody || "{}");
  } catch {
    return NextResponse.json({ error: "Malformed JSON payload" }, { status: 400 });
  }

  try {
    const message = body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];

    if (!message) {
      return NextResponse.json({ success: true });
    }

    const from = message.from;
    const text = message.text?.body;

    if (!text) {
      return NextResponse.json({ success: true });
    }

    const contactName =
      body?.entry?.[0]?.changes?.[0]?.value?.contacts?.[0]?.profile?.name ?? "Unknown";

    // Check if this message is a booking request
    const booking = await detectBookingIntent(text);
    if (booking.isBooking) {
      await notifyDoctor(from, contactName, booking.summary);
    }

    // Generate and send the AI reply to the patient
    const aiReply = await getAIReply(text);
    await sendWhatsAppMessage(from, aiReply);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error processing webhook:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ success: false, error: "Webhook processing failed" }, { status: 500 });
  }
}

async function detectBookingIntent(
  userMessage: string
): Promise<{ isBooking: boolean; summary: string }> {
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "qwen/qwen3.8-27b",
      messages: [
        {
          role: "system",
          content: `Analyze if this WhatsApp message is a request to book/schedule an appointment with the doctor.
Respond ONLY with valid JSON, no other text:
{"isBooking": true or false, "summary": "brief one-line summary, e.g. 'wants morning appointment', or empty string if not a booking"}`,
        },
        { role: "user", content: userMessage },
      ],
      temperature: 0.1,
      response_format: { type: "json_object" },
    }),
  });

  const data = await response.json();
  try {
    const parsed = JSON.parse(data?.choices?.[0]?.message?.content ?? "{}");
    return { isBooking: !!parsed.isBooking, summary: parsed.summary ?? "" };
  } catch {
    return { isBooking: false, summary: "" };
  }
}

async function notifyDoctor(patientNumber: string, patientName: string, summary: string) {
  const response = await fetch(
    `https://graph.facebook.com/v21.0/${process.env.PHONE_NUMBER_ID}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: DOCTOR_NOTIFY_NUMBER,
        type: "template",
        template: {
          name: "appointment_notification",
          language: { code: "en" },
          components: [
            {
              type: "body",
              parameters: [
                { type: "text", text: patientName },
                { type: "text", text: patientNumber },
                { type: "text", text: summary },
              ],
            },
          ],
        },
      }),
    }
  );

  const data = await response.json();
  if (!response.ok) {
    console.error("WhatsApp template send error:", data);
  } else {
    console.log("Doctor notified via template:", data);
  }
}

async function getAIReply(userMessage: string): Promise<string> {
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "qwen/qwen3.8-27b",
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userMessage },
      ],
      temperature: 0.4,
      max_tokens: 300,
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    console.error("Groq API error:", data);
    return "Sorry, I'm having trouble responding right now. Please call us directly at +91 93598 75511.";
  }

  return (
    data?.choices?.[0]?.message?.content ??
    "Sorry, I didn't quite understand. You can reach the clinic at +91 93598 75511."
  );
}

async function sendWhatsAppMessage(to: string, text: string) {
  const response = await fetch(
    `https://graph.facebook.com/v21.0/${process.env.PHONE_NUMBER_ID}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: text },
      }),
    }
  );

  const data = await response.json();

  if (!response.ok) {
    console.error("WhatsApp send error:", data);
  } else {
    console.log("Reply sent:", data);
  }
}