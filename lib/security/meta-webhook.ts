import crypto from "crypto";

export interface MetaSignatureResult {
  ok: boolean;
  status?: number;
  error?: string;
}

/**
 * Validates Meta's `x-hub-signature-256` HMAC-SHA256 webhook signature.
 * - Fails closed in production if META_APP_SECRET / APP_SECRET is missing.
 * - Rejects missing or malformed signatures whenever a secret is configured.
 * - Checks buffer lengths before calling crypto.timingSafeEqual.
 */
export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secretOverride?: string
): MetaSignatureResult {
  const appSecret =
    secretOverride !== undefined
      ? secretOverride
      : process.env.META_APP_SECRET || process.env.APP_SECRET;

  if (!appSecret) {
    if (process.env.NODE_ENV === "production") {
      return {
        ok: false,
        status: 500,
        error: "Webhook signature secret is not configured.",
      };
    }
    return { ok: true };
  }

  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return {
      ok: false,
      status: 401,
      error: "Missing or malformed webhook signature.",
    };
  }

  const expectedSignature = `sha256=${crypto
    .createHmac("sha256", appSecret)
    .update(rawBody)
    .digest("hex")}`;

  const sigBuf = Buffer.from(signatureHeader, "utf8");
  const expectedBuf = Buffer.from(expectedSignature, "utf8");

  if (sigBuf.length !== expectedBuf.length) {
    return {
      ok: false,
      status: 401,
      error: "Invalid webhook signature.",
    };
  }

  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return {
      ok: false,
      status: 401,
      error: "Invalid webhook signature.",
    };
  }

  return { ok: true };
}
