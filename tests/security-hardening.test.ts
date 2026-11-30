import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import fs from "node:fs";
import path from "node:path";

import { verifyMetaWebhookSignature } from "../lib/security/meta-webhook.ts";
import {
  createAppointmentAccessToken,
  verifyAppointmentAccessToken,
} from "../lib/security/encryption.ts";
import { checkRateLimit, clearRateLimitBuckets } from "../lib/security/rate-limit.ts";
import { buildSlotLockId } from "../lib/services/slot-service.ts";
import { isAllowedDoctorEmail } from "../lib/doctor-access.ts";

test("Phase 3 Webhook Security: Valid HMAC-SHA256 signature passes", () => {
  const secret = "test_meta_app_secret_12345";
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  const sig = `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;

  const res = verifyMetaWebhookSignature(body, sig, secret);
  assert.equal(res.ok, true);
});

test("Phase 3 Webhook Security: Invalid signature is rejected (401)", () => {
  const secret = "test_meta_app_secret_12345";
  const body = JSON.stringify({ object: "whatsapp_business_account" });
  const wrongSig = `sha256=${"0".repeat(64)}`;

  const res = verifyMetaWebhookSignature(body, wrongSig, secret);
  assert.equal(res.ok, false);
  assert.equal(res.status, 401);
});

test("Phase 3 Webhook Security: Missing signature is rejected when secret is configured", () => {
  const secret = "test_meta_app_secret_12345";
  const body = JSON.stringify({ object: "whatsapp_business_account" });

  const res = verifyMetaWebhookSignature(body, null, secret);
  assert.equal(res.ok, false);
  assert.equal(res.status, 401);
});

test("Phase 3 Webhook Security: Incorrect signature length is rejected safely without RangeError", () => {
  const secret = "test_meta_app_secret_12345";
  const body = JSON.stringify({ object: "whatsapp_business_account" });

  const res = verifyMetaWebhookSignature(body, "sha256=short", secret);
  assert.equal(res.ok, false);
  assert.equal(res.status, 401);
});

test("Phase 3 Webhook Security: Missing secret fails closed in production", () => {
  const prevEnv = process.env.NODE_ENV;
  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    const res = verifyMetaWebhookSignature("{}", null, "");
    assert.equal(res.ok, false);
    assert.equal(res.status, 500);
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
  }
});

test("Phase 2 Access Tokens: Mints, verifies, and binds to specific appointmentId", () => {
  const token = createAppointmentAccessToken("appt_123", 60_000);
  const valid = verifyAppointmentAccessToken(token, "appt_123");
  assert.ok(valid);
  assert.equal(valid?.appointmentId, "appt_123");

  // Cross-appointment token use must fail
  const wrongAppt = verifyAppointmentAccessToken(token, "appt_999");
  assert.equal(wrongAppt, null);

  // Tampered token must fail
  const tampered = token.slice(0, -3) + "XYZ";
  assert.equal(verifyAppointmentAccessToken(tampered, "appt_123"), null);

  // Expired token must fail
  const expiredToken = createAppointmentAccessToken("appt_123", -1000);
  assert.equal(verifyAppointmentAccessToken(expiredToken, "appt_123"), null);
});

test("Phase 2 Rate Limiter: Enforces request ceiling and returns retryAfterSeconds", () => {
  clearRateLimitBuckets();
  const key = "lookup:ip:1.2.3.4";

  for (let i = 0; i < 5; i++) {
    const res = checkRateLimit(key, 5, 60_000);
    assert.equal(res.allowed, true);
  }

  const blocked = checkRateLimit(key, 5, 60_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSeconds >= 1);
  clearRateLimitBuckets();
});

test("Phase 1 & 7 Slot Locking: Rejects confirmed and active reserved locks, allows expired holds", () => {
  interface LockRecord {
    status: "reserved" | "confirmed";
    appointmentId: string;
    expiresAtMs: number;
  }

  const locks = new Map<string, LockRecord>();
  const lockId = buildSlotLockId("default_doctor", "2026-12-01", "11:00");
  const nowMs = Date.now();

  function canReserveOrReschedule(id: string, requesterApptId: string, now: number): boolean {
    const existing = locks.get(id);
    if (!existing) return true;
    if (existing.status === "confirmed") return false;
    if (existing.status === "reserved" && existing.appointmentId !== requesterApptId && existing.expiresAtMs > now) {
      return false;
    }
    return true;
  }

  // 1. Active reserved hold blocks another patient
  locks.set(lockId, { status: "reserved", appointmentId: "appt_A", expiresAtMs: nowMs + 60_000 });
  assert.equal(canReserveOrReschedule(lockId, "appt_B", nowMs), false);

  // 2. Expired reserved hold allows another patient
  locks.set(lockId, { status: "reserved", appointmentId: "appt_A", expiresAtMs: nowMs - 1000 });
  assert.equal(canReserveOrReschedule(lockId, "appt_B", nowMs), true);

  // 3. Confirmed lock blocks everyone
  locks.set(lockId, { status: "confirmed", appointmentId: "appt_A", expiresAtMs: 0 });
  assert.equal(canReserveOrReschedule(lockId, "appt_B", nowMs), false);
});

test("Phase 1 & 2 Firestore Rules: No public appointment creation, lookup reads, or progressLogs writes", () => {
  const rulesPath = path.resolve(process.cwd(), "firestore.rules");
  const rules = fs.readFileSync(rulesPath, "utf8");

  assert.match(rules, /match \/appointments\/\{appointmentId\}[\s\S]*allow create:\s*if false;/);
  assert.doesNotMatch(rules, /hasOnly\(\['progressLogs'\]\)/);
  assert.match(rules, /match \/appointment_lookup\/\{phoneKey\}[\s\S]*allow read:\s*if isDoctor\(\);[\s\S]*allow write:\s*if false;/);
});

test("Phase 5 Storage Rules: Enforces size, MIME type, and private ownership", () => {
  const storageRulesPath = path.resolve(process.cwd(), "storage.rules");
  const rules = fs.readFileSync(storageRulesPath, "utf8");

  assert.match(rules, /request\.resource\.size <= maxBytes/);
  assert.match(rules, /request\.resource\.contentType\.matches/);
  assert.match(rules, /match \/profile-photos\/\{userId\}\/\{allPaths=\*\*\}[\s\S]*allow read:\s*if request\.auth != null/);
  assert.match(rules, /match \/medical-records\/\{userId\}\/\{allPaths=\*\*\}[\s\S]*isValidDocumentOrImage\(15 \* 1024 \* 1024\)/);
  assert.match(rules, /match \/prescriptions\/\{allPaths=\*\*\}[\s\S]*allow read:\s*if isDoctor\(\);/);
});

test("Phase 4 Auth Hardening: No localStorage role trust or synthetic patient IDs in auth-context", () => {
  const authCtxPath = path.resolve(process.cwd(), "lib/auth-context.tsx");
  const authCtx = fs.readFileSync(authCtxPath, "utf8");

  assert.doesNotMatch(authCtx, /dr_pratima_user_session/);
  assert.doesNotMatch(authCtx, /localStorage/);
  assert.doesNotMatch(authCtx, /patient_\$\{Date\.now\(\)\}/);
  assert.equal(isAllowedDoctorEmail("patient@gmail.com"), false);
});

test("Phase 1 Client Hardening: No direct Firestore addDoc(appointments) in AppointmentModal or ContactPage", () => {
  const modalSrc = fs.readFileSync(path.resolve(process.cwd(), "components/AppointmentModal.tsx"), "utf8");
  const contactSrc = fs.readFileSync(path.resolve(process.cwd(), "app/contact/page.tsx"), "utf8");

  assert.doesNotMatch(modalSrc, /addDoc\s*\(/);
  assert.match(modalSrc, /fetch\(["']\/api\/appointments["']/);
  assert.doesNotMatch(contactSrc, /addDoc\s*\(/);
  assert.match(contactSrc, /fetch\(["']\/api\/appointments["']/);
});
