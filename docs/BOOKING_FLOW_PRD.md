# PRODUCT REQUIREMENTS DOCUMENT

## APPOINTMENT BOOKING, CONFIRMATION & LIFECYCLE FLOW

**Clinic:** Dr. Pratima Agale Homeopathy Clinic  
**Website:** [https://www.pratimaagale.in](https://www.pratimaagale.in)  
**Product Area:** End-to-End Consultation Booking, Availability, Notifications & Self-Service Lifecycle  
**Application / Repository:** `pratima-agale-fresh`  
**Version:** 1.0 (Current-Flow Audit & Target Specification)  
**Date:** 02 December 2026  
**Status:** Active baseline audit & engineering specification  

---

### Document Control

| Field | Value |
| :--- | :--- |
| **Primary Routes** | `/book-appointment`, `/login`, `/check-appointment`, `/contact`, `/patient/dashboard`, `/doctor` |
| **Primary API Routes** | `POST /api/appointments`, `GET /api/availability`, `POST /api/appointments/lookup`, `GET/PATCH /api/appointments/[id]`, `POST /api/appointments/[id]/cancel`, `POST /api/appointments/[id]/reschedule`, `POST /api/appointments/[id]/progress`, `POST /api/internal/jobs`, `POST /api/notify-status` |
| **Core Services** | `lib/services/booking-manager.ts`, `lib/services/slot-service.ts`, `lib/services/availability-service.ts`, `lib/services/notification-service.ts`, `lib/notifications/templates.ts` |
| **Evidence Boundary** | Derived directly from read-only source inspection of `pratima-agale-fresh` on 02 December 2026 (`HEAD`: `25fce03`). Deployed Firebase rules, production secrets, Meta template approvals, and cron worker schedules require separate operational verification. |

---

## 1. Executive Summary

The appointment booking flow in `pratima-agale-fresh` has recently evolved into a **5-step, login-gated, online-only consultation flow** centered on `/book-appointment` and backed by transactional Firestore slot locking (`slotLocks`), server-side appointment creation (`POST /api/appointments`), Brevo email notifications (for both the patient and Dr. Pratima Agale), Meta WhatsApp Cloud API messaging, and OTP-verified patient self-service lookup (`/check-appointment`).

At the same time, source inspection shows several **parallel or legacy paths** (`/contact`, `AppointmentModal.tsx`, `POST /api/notify-status`, `/api/whatsapp/flow-endpoint`) and **wiring discrepancies** between client slot fetching, server availability calculation, notification templates, and self-service rescheduling. This PRD documents:

1. **How the booking and appointment lifecycle flow operates today** (verified end-to-end).
2. **Concrete audit findings** (bugs, drift, security/reliability gaps, and dead code).
3. **Target product and engineering requirements** to unify, harden, and complete the flow without breaking existing clinic operations.

---

## 2. Current-State End-to-End Flow (As Implemented)

### 2.1 High-Level Flow Architecture

```mermaid
flowchart TD
    User["Patient / Visitor"] -->|"Click Book CTA (Navbar, Home, DiseasePage, CaseStudies, AI Intake)"| Ctx["AppointmentContext.openAppointment()"]
    Ctx -->|"router.push('/book-appointment')"| BookPage["/book-appointment"]
    BookPage -->|"If unauthenticated"| Login["/login?redirect=/book-appointment"]
    Login -->|"Google OAuth or Email/Password"| BookPage

    User -->|"/#appointment (stale link from /patient/dashboard)"| Home["Homepage (no #appointment anchor)"]
    User -->|"/contact form"| Contact["/contact (unauthenticated/optional auth + Formspree + wa.me)"]
    User -->|"Nirvana AI Chat"| AITool["lib/ai/tools/executor.ts (book_appointment)"]

    BookPage -->|"Step 1: Online Consultation (fixed)"| Step2["Step 2: Date & Time"]
    Step2 -->|"Client Firestore: settings/availability + appointments"| Step3["Step 3: Patient Details"]
    Step3 -->|"Step 4: Review & Confirm"| PostAPI["POST /api/appointments"]
    AITool -->|"Direct call"| BookingMgr["createAppointmentBooking()"]
    Contact -->|"POST"| PostAPI

    PostAPI -->|"Rate Limit + Validation + Optional Bearer Token"| BookingMgr
    BookingMgr -->|"1. Transaction: slotLocks + appointments (Pending)"| SlotSvc["reserveSlotAtomic()"]
    BookingMgr -->|"2. Update status=Confirmed, calendar/meet=not_applicable"| ApptDoc[("Firestore: appointments")]
    BookingMgr -->|"3. Confirm lock"| LockDoc[("Firestore: slotLocks")]
    BookingMgr -->|"4. Upsert phone index"| LookupDoc[("Firestore: appointment_lookup/{phoneKey}")]
    BookingMgr -->|"5. Idempotent Brevo doctor alert"| DocEmail["sendDoctorBookingNotification()"]
    BookingMgr -->|"6. Enqueue & dispatch patient Email + WhatsApp"| NotifJob["notificationJobs/{id}_booking_confirmed"]
    BookingMgr -->|"7. Write audit trail"| AuditDoc[("Firestore: auditLogs")]

    PostAPI -->|"201 Created / 200 Duplicate + accessToken"| Step5["Step 5: Confirmed Screen"]
```

### 2.2 Entry Points Inventory

| Entry Point | File | Auth Required | Consultation Modes | Slot Check Mechanism | Target Backend |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Primary 5-Step Booking** | `app/book-appointment/page.tsx` | Yes (redirects to `/login`) | `"online"` only (fixed) | Client Firestore `fetchAvailabilitySettings()` + `fetchBookedSlotsForDate()` + `isSlotInPast()` | `POST /api/appointments` (with Bearer ID token + `idempotencyKey`) |
| **Global CTA Router** | `lib/appointment-context.tsx` | Delegates to `/book-appointment` | — | — | Routes via `router.push("/book-appointment")` |
| **Legacy Modal (Dormant)** | `components/AppointmentModal.tsx` | No | `"online"` only | Same client Firestore helpers | Mounted in `AppointmentProvider` with `isOpen` permanently `false` |
| **Patient Dashboard CTA** | `app/patient/dashboard/page.tsx` | Yes (`PatientGuard`) | — | — | Links to `/#appointment` (no `#appointment` element exists in `app/page.tsx`) |
| **Contact Page Form** | `app/contact/page.tsx` | Optional (guest fallback) | `"online"` hardcoded | Free-form date/time inputs (no slot check) | `POST /api/appointments` + Formspree + `wa.me` redirect |
| **Nirvana AI Tool** | `lib/ai/tools/executor.ts` | No (AI tool execution) | `"online"` hardcoded | Relies on `reserveSlotAtomic()` | Direct `createAppointmentBooking()` call |
| **WhatsApp Flow** | `app/api/whatsapp/flow-endpoint/route.ts` | Meta RSA/AES encrypted | Not submitted | `fetchAvailabilitySettings()` + `fetchBookedSlotsForDate()` | Handles `ping`, `INIT`, `date_selected` only; no booking submission handler |

### 2.3 Step-by-Step Primary Flow (`/book-appointment`)

1. **Auth Gate & Prefill (`app/book-appointment/page.tsx`, `app/login/page.tsx`, `lib/auth-context.tsx`):**
   - Unauthenticated users are redirected to `/login?redirect=/book-appointment` (preserving `?condition=` if passed).
   - `/login` supports Google Sign-In, Email/Password Sign-In, Sign-Up, and Password Reset (`sendPasswordResetEmail`). Doctors are redirected to `/doctor`; patients are redirected back to `redirectTarget` (default `/book-appointment`).
   - Once signed in, `patientEmail` and `patientName` are prefilled from Firebase Auth `user.email` and `user.displayName`.
2. **Step 1 — Consultation:**
   - Displays a single **Online Consultation** option (`consultationType` fixed to `"online"`).
3. **Step 2 — Date & Time:**
   - Default date is tomorrow (`getTomorrowIso()`), minimum date is today, timezone displayed as `Asia/Kolkata` (IST).
   - Hardcodes Sunday (`dayOfWeek === 0`) as closed on the client.
   - Fetches `settings/availability` and `appointments` for the selected date directly via Firebase Client SDK (`lib/firestore/availability.ts`), falling back to `DEFAULT_SLOTS` (`10:00`, `11:00`, `12:00`, `15:00`, `16:00`, `17:00`, `18:00`, `19:00`).
   - Filters out booked slots and past slots (`isSlotInPast()` with 5-minute grace period).
4. **Step 3 — Patient Details:**
   - Collects required `patientName` (min 2 chars), `patientEmail`, `patientPhone` (validated with `isValidIndianMobileNumber`), optional `reason`, optional `message`, and `previousPatient` checkbox (concatenated into `message` as `"Returning patient: Yes | ..."`).
5. **Step 4 — Review & Confirm:**
   - Renders summary and submits `POST /api/appointments` with `Authorization: Bearer <idToken>` and `idempotency-key` (UUID generated once per mount, rotated on `409 Conflict`).
   - On `409`, reloads slots, clears `appointmentTime`, returns user to Step 2, and generates a fresh `idempotencyKey`.
6. **Step 5 — Confirmation:**
   - Displays Reference ID (`appointment.id`), Status (`Confirmed`), Doctor, Consultation Type, Date & Time (IST), and links to `/check-appointment` and `/`.

### 2.4 Backend Transaction & Notification Pipeline

1. **API Ingress (`app/api/appointments/route.ts`):**
   - Rate-limits by client IP (`15` requests per `15` minutes via in-memory `checkRateLimit`).
   - If `Authorization: Bearer <token>` is present, verifies Firebase ID token via `getAdminAuth().verifyIdToken()` and derives `patientId = decoded.uid` (returns `401` if token is invalid; allows unauthenticated requests when header is omitted).
   - Validates fields (`patientName`, `patientEmail`, `patientPhone`, `YYYY-MM-DD`, `HH:mm`, `!isSlotInPast()`, and strictly `consultationType === "online"`).
2. **Atomic Reservation (`lib/services/slot-service.ts`):**
   - Checks `appointments` for existing `idempotencyKey`; if matched, returns `isDuplicate: true`.
   - Runs a Firestore transaction (`db.runTransaction`):
     - Reads `slotLocks/{doctorId}_{date}_{HH-mm}`. Rejects with `SLOT_ALREADY_BOOKED` if `status === "confirmed"` or `SLOT_LOCKED` if `status === "reserved"` and `expiresAt > now` (`SLOT_LOCK_HOLD_MINUTES = 10`).
     - Queries `appointments` for `doctorId`, `appointmentDate`, `appointmentTime` and rejects if any document has `status` in `["Confirmed", "Pending"]`.
     - Writes `slotLocks` (`status: "reserved"`) and `appointments` (`status: "Pending"`, 45-minute window via `getSlotTimestamps`, random 24-byte hex `accessSecret`).
3. **Confirmation & Indexing (`lib/services/booking-manager.ts`):**
   - Immediately updates `appointments/{id}` to `status: "Confirmed"`, `calendarSyncStatus: "not_applicable"`, `meetingStatus: "not_applicable"`.
   - Confirms `slotLocks/{lockId}` (`status: "confirmed"`).
   - Upserts `appointment_lookup/{91 + 10-digit phone}` with latest `appointmentId`, `appointmentDate`, `appointmentTime`, `status: "Confirmed"`.
4. **Doctor Notification (`lib/services/notification-service.ts` -> `sendDoctorBookingNotification`):**
   - Resolves target email from `DOCTOR_NOTIFICATION_EMAIL` or first address in `NEXT_PUBLIC_ALLOWED_DOCTOR_EMAIL`.
   - Claims deterministic Firestore marker `notificationJobs/{appointmentId}_doctor_booking` inside a transaction to ensure at-most-once delivery.
   - Sends HTML email via Brevo (`https://api.brevo.com/v3/smtp/email`) using `buildDoctorNewBookingEmail` (non-blocking if email fails).
5. **Patient Notification (`enqueueNotificationJob` + `dispatchNotificationJobNow`):**
   - Creates `notificationJobs/{appointmentId}_booking_confirmed` (`channel: "both"`, `maxRetries: 3`).
   - Immediately sends:
     - **Email (Brevo):** `buildConfirmationEmail` (note: `googleMeetUrl` is `undefined` and `accessSecret` is not passed).
     - **WhatsApp (Meta Graph API `v23.0`):** `sendWhatsAppViaCloud` sending a freeform `type: "text"` message (`buildWhatsAppTextMessage`).
   - Marks `appointments/{id}.notificationStatus.{email,whatsapp}` and schedules retries (`2m`, `8m`, `32m`) processed by `POST /api/internal/jobs` (authorized via worker secret or doctor auth).
6. **Audit & Response:**
   - Appends `APPOINTMENT_CREATED` to `auditLogs`.
   - Strips `accessSecret` and returns `{ success: true, isDuplicate, appointment, accessToken }` where `accessToken` is HMAC-SHA256 signed (`createAppointmentAccessToken`).

### 2.5 Post-Booking Lifecycle (`/check-appointment`, `/patient/dashboard`, `/doctor`)

- **Patient Lookup (`/check-appointment` & `POST /api/appointments/lookup`):**
  - Two-step OTP lookup: Step 1 (`{ phone }`) generates a 6-digit HMAC-hashed OTP in `appointment_otps/{phoneKey}` (10-minute TTL, max 5 attempts) and delivers it via WhatsApp and Brevo email while returning a uniform response to prevent phone enumeration. Step 2 (`{ phone, otp }`) verifies OTP and returns sanitized appointment + HMAC `accessToken`.
  - Also supports direct `?id=...&token=...` loading via `GET /api/appointments/[id]`.
  - Authenticated patients can cancel (`POST /api/appointments/[id]/cancel`) and submit symptom progress logs (`POST /api/appointments/[id]/progress`).
- **Patient Portal (`/patient/dashboard`):**
  - Queries `appointments` by `patientEmail` and `patientId` via Client SDK (`firestore.rules` permits read when `patientId == uid` or `patientEmail == token.email`).
  - Displays upcoming consultations, consultation history, and digital prescription modal; has no cancel/reschedule controls.
- **Doctor Portal (`/doctor`):**
  - Status dropdown updates non-cancel statuses via `PATCH /api/appointments/[id]` (`doctorUpdateAppointment`) and triggers `POST /api/notify-status` for `"Confirmed"` or `"Completed"`.
  - Selecting `"Cancelled"` opens `CancelModal` -> `POST /api/appointments/[id]/cancel` (releases slot lock, updates lookup, enqueues cancellation job, logs audit).
  - Reschedule opens `RescheduleModal` -> `POST /api/appointments/[id]/reschedule` (atomically swaps `slotLocks`, updates appointment + lookup, enqueues reschedule job, logs audit).

---

## 3. Source-Verified Audit Findings

| ID | Severity | Area | Observed Behavior in Codebase | Impact / Risk |
| :--- | :--- | :--- | :--- | :--- |
| **AUD-01** | High | Availability Consistency | `app/book-appointment/page.tsx` and `app/api/whatsapp/flow-endpoint/route.ts` read `settings/availability` and `appointments` directly via `lib/firestore/availability.ts`, only hardcoding Sunday closed (`dayOfWeek === 0` in `/book-appointment`). They ignore `availability.weeklyDays` (other than Sunday), `availability.blockedDates` (holidays/leave), and active `slotLocks` (`reserved` holds). Meanwhile, `GET /api/availability` (`lib/services/availability-service.ts`) enforces all three. | Patients can select a blocked holiday, closed weekday, or temporarily locked slot in the UI, only to fail at Step 4 with `409` (or book onto a blocked holiday since `POST /api/appointments` does not call `calculateDateAvailability` either!). |
| **AUD-02** | High | Blocked Date & Working-Day Server Enforcement | `POST /api/appointments` (`app/api/appointments/route.ts`) and `reserveSlotAtomic()` (`lib/services/slot-service.ts`) validate date format and `isSlotInPast()`, but **do not verify** `weeklyDays`, `blockedDates`, or configured `slots` from `getDoctorAvailabilitySettings()`. | Direct API callers, `/contact`, or AI bookings can book slots on Sundays, doctor leave (`blockedDates`), or arbitrary `HH:mm` times outside clinic hours. |
| **AUD-03** | High | Auth & Guest Policy Split | `/book-appointment` strictly requires Firebase login (`/login`), whereas `POST /api/appointments` accepts unauthenticated guest payloads, `/contact` submits as a guest if signed out (plus sends to Formspree and opens `wa.me`), and AI tool `executor.ts` books without `patientId`. | Unauthenticated `/contact` bookings lack `patientId` linkage in `/patient/dashboard` and bypass slot selection UX; conflicting product policy on whether login is mandatory. |
| **AUD-04** | Medium | WhatsApp Template Compliance | `sendWhatsAppViaCloud()` (`lib/services/notification-service.ts`) and `sendWhatsAppMessage()` (`lib/notifications/send-whatsapp.ts`) send freeform `type: "text"` messages. | Meta Cloud API rejects freeform text outside a 24-hour customer-initiated messaging window (error `131047`), causing confirmation, OTP, and cancellation WhatsApps to fail silently in production. |
| **AUD-05** | Medium | Multi-Booking Lookup Overwrite | `createAppointmentBooking()` writes `appointment_lookup/{phoneKey}` keyed solely by normalized phone number (`91XXXXXXXXXX`), overwriting `appointmentId` on each new booking. | If a patient books a follow-up or second family appointment with the same phone number, `/check-appointment` OTP lookup only returns the latest `appointmentId`. |
| **AUD-06** | Medium | Self-Service Reschedule & Email Link Gap | `executeNotificationJob()` constructs `EmailTemplateParams` without `accessSecret` (or signed `accessToken`). In `buildConfirmationEmail()`, the self-service link (`?id=...&token=...`) is gated on `p.appointmentId && p.accessSecret`, so it is never rendered. Additionally, `/check-appointment` has no UI calling `POST /api/appointments/[id]/reschedule`. | Patients receive no one-click manage link in confirmation emails and cannot self-reschedule online despite a working backend reschedule endpoint. |
| **AUD-07** | Medium | Broken / Dead Navigation & Legacy Code | `app/patient/dashboard/page.tsx:424` links "Book New Appointment" to `/#appointment`, which does not exist in `app/page.tsx`. `AppointmentModal.tsx` (683 lines) is still mounted inside `AppointmentProvider` (`lib/appointment-context.tsx`) with `isOpen` permanently `false`. | Logged-in patients clicking "Book New Appointment" on their dashboard land at the top of `/` instead of `/book-appointment`; dead modal bundle remains mounted globally. |
| **AUD-08** | Medium | Notification Pipeline Divergence | `POST /api/appointments` and cancel/reschedule flows use `notificationJobs` (Brevo + Meta Cloud + retries), whereas `app/doctor/page.tsx` status transitions (`Confirmed`/`Completed`) call `POST /api/notify-status` (`lib/notifications/send-email.ts` + `send-whatsapp.ts`) directly with no `notificationJobs` durability or retry. | Doctor-triggered status notifications have inconsistent email branding, no Firestore job tracking, and no retry on transient failures. |
| **AUD-09** | Medium | Client Date / Timezone Edge Cases | `app/book-appointment/page.tsx` computes `minDate` and `getTomorrowIso()` using `new Date().toISOString().split("T")[0]` (UTC date) and checks Sunday via `new Date(\`${dateStr}T00:00:00\`).getDay()` (browser local TZ), while displaying IST (`Asia/Kolkata`). | Between 00:00 and 05:30 IST (or for non-IST browsers), `minDate` and tomorrow's date can lag by 1 calendar day relative to IST. |
| **AUD-10** | Medium | Calendar / Meet Messaging Copy Mismatch | `booking-manager.ts` sets `calendarSyncStatus: "not_applicable"` and `meetingStatus: "not_applicable"` with no Google Meet URL created, while `buildConfirmationEmail` / `buildWhatsAppTextMessage` still reference "Online Video Consultation" / video call initiation and `Appointment` UI fields retain Meet references. | Operational expectations between clinic staff and patients must be explicit (whether Meet links are generated automatically, sent manually by doctor, or conducted via external video/WhatsApp). |
| **AUD-11** | Low | In-Memory Rate Limiter & Unscheduled Retry Worker | `lib/security/rate-limit.ts` stores buckets in a process-local `Map`. `POST /api/internal/jobs` processes `notificationJobs` retries, but there is no cron/scheduler definition in the repo (`vercel.json` / `firebase.json` check needed). | Rate limits reset across serverless instances; failed `notificationJobs` will not retry automatically unless an external cron invokes `POST /api/internal/jobs`. |
| **AUD-12** | Low | `appointmentId` Exposure & `/contact` Legacy Coupling | `/contact` still posts patient PII to third-party Formspree (`https://formspree.io/f/xjgenbzw`) alongside `POST /api/appointments`, and opens a prefilled `wa.me` link after 2 seconds. | Duplicates patient PHI to Formspree and forces a WhatsApp redirect even after an automated booking confirmation is already triggered. |

---

## 4. Product Goals & Non-Goals

### 4.1 Goals
- **One Canonical Booking Engine:** Route all web, patient-portal, AI-assistant, and WhatsApp booking channels through one availability validation and transactional reservation pipeline.
- **Zero Slot Drift or Invalid Bookings:** Ensure client slot pickers and server booking endpoints agree 100% on `weeklyDays`, `blockedDates`, configured `slots`, `slotLocks`, and `Asia/Kolkata` time calculations.
- **Reliable Omnichannel Confirmation:** Guarantee both Dr. Pratima Agale and the patient receive accurate, template-compliant email and WhatsApp notifications with durable retry tracking.
- **Complete Self-Service & Doctor Lifecycle:** Enable patients to view, reschedule, and cancel their bookings seamlessly via `/patient/dashboard` and `/check-appointment`, using the same transactional backend used by `/doctor`.
- **Clean UX & Zero Dead Links:** Fix broken CTAs (`/patient/dashboard` -> `/book-appointment`), retire unused legacy modals/forms, and make online consultation instructions crystal clear.

### 4.2 Non-Goals (Current Phase)
- Online payment gateway / Razorpay checkout integration (consultations remain free-to-request / offline-settled unless separately scoped).
- Multi-doctor marketplace routing (single primary clinician `default_doctor` / Dr. Pratima Agale remains the default scope, while keeping `doctorId` parameterizable).
- Re-introducing in-person clinic selection until explicitly requested by the clinic.

---

## 5. Target Functional Requirements

### 5.1 Entry Points & Navigation (`BOOK-01` – `BOOK-04`)
- **BOOK-01:** Every "Book Appointment" / "Book Consultation" CTA across `/`, Navbar, Condition pages, Case Studies, and `/patient/dashboard` MUST route to `/book-appointment` (preserving `?condition=...` when applicable). Fix `/patient/dashboard` link from `/#appointment` to `/book-appointment`.
- **BOOK-02:** Retire or clearly deprecate `components/AppointmentModal.tsx` from `AppointmentProvider` (`lib/appointment-context.tsx`) so unused modal state is not mounted globally.
- **BOOK-03:** Consolidate `/contact` appointment booking to either embed/link to `/book-appointment` or use `GET /api/availability` slot selection and drop the redundant Formspree PHI post and automatic `wa.me` popup once server booking succeeds.
- **BOOK-04:** Clarify and enforce guest vs. authenticated booking policy:
  - *Option A (Recommended — Login-Required Web Booking):* Keep `/book-appointment` gated behind `/login` so every web booking has a verified `patientId` linked to `/patient/dashboard`. Decide explicitly whether `/contact` and AI bookings remain guest-allowed or require sign-in.

### 5.2 Availability & Slot Integrity (`AVAIL-01` – `AVAIL-05`)
- **AVAIL-01:** `/book-appointment` Step 2 MUST fetch availability from `GET /api/availability?date=YYYY-MM-DD&doctorId=...` instead of calling client-side `fetchAvailabilitySettings()` + `fetchBookedSlotsForDate()`. This ensures `weeklyDays`, `blockedDates`, active `slotLocks`, `appointments`, and `isSlotInPast` are evaluated identically on client and server.
- **AVAIL-02:** `POST /api/appointments` and `reserveSlotAtomic()` MUST validate that the requested `appointmentDate` & `appointmentTime` is a working day (`weeklyDays`), is NOT in `blockedDates`, and is in the doctor's configured `slots` list (rejecting invalid slots with `400` or `409`).
- **AVAIL-03:** Standardize all date calculations (`minDate`, default tomorrow date, weekday check) in `app/book-appointment/page.tsx` to `Asia/Kolkata` (`Intl.DateTimeFormat(..., { timeZone: "Asia/Kolkata" })`) so users booking between 00:00–05:30 IST or from abroad never encounter off-by-one dates.
- **AVAIL-04:** Update `app/api/whatsapp/flow-endpoint/route.ts` to use `calculateDateAvailability()` (or `getDoctorAvailabilitySettings()` + `slotLocks`) for `INIT` and `date_selected`, and implement the final screen submission action to invoke `createAppointmentBooking()` with `consultationType: "online"`.
- **AVAIL-05:** Maintain atomic `slotLocks` (`SLOT_LOCK_HOLD_MINUTES = 10`) and `idempotencyKey` deduplication across create, cancel, and reschedule transactions.

### 5.3 Booking Details & Confirmation (`BOOK-05` – `BOOK-07`)
- **BOOK-05:** Prefill `patientName`, `patientEmail`, and `patientPhone` on `/book-appointment` Step 3 from Firebase Auth + `/users/{uid}` profile when available (gracefully falling back to Auth-only if no profile doc exists).
- **BOOK-06:** Enforce `consultationType === "online"` consistently across UI, API validation, AI tool calls, and templates until in-person consultations are re-enabled.
- **BOOK-07:** On Step 5 (Confirmed), display Reference ID, Status, Date & Time (IST), Consultation Type, clear instructions on how the online consultation will be initiated, and direct action links to `/patient/dashboard` (if signed in), `/check-appointment?id=...&token=...` (using `data.accessToken`), and `/`.

### 5.4 Notifications & Templates (`NOTIF-01` – `NOTIF-06`)
- **NOTIF-01:** Preserve immediate, at-most-once Brevo email alerts to Dr. Pratima Agale via `sendDoctorBookingNotification()` (`notificationJobs/{appointmentId}_doctor_booking`), non-blocking so email outages never fail a booking.
- **NOTIF-02:** Pass a signed `accessToken` (`createAppointmentAccessToken(appointmentId)`)—rather than raw `accessSecret`—into `buildConfirmationEmail()` and `buildRescheduledEmail()` so patient confirmation emails include a working, secure **"Manage / Reschedule / Cancel Appointment"** link (`/check-appointment?id=...&token=...`).
- **NOTIF-03:** Replace freeform Meta WhatsApp `type: "text"` payloads with pre-approved Meta `type: "template"` messages (confirmations, reschedules, cancellations, OTPs, and reminders) with graceful logging/fallback when templates are not yet configured.
- **NOTIF-04:** Route doctor-triggered status updates (`Confirmed`, `Completed`) through `notificationJobs` (`enqueueNotificationJob` + `dispatchNotificationJobNow`) instead of the legacy `POST /api/notify-status` path, so all notifications share uniform HTML templates, status tracking on `appointments.notificationStatus`, and retry durability.
- **NOTIF-05:** Configure an authenticated scheduled trigger (e.g., cron every 5 minutes with `WORKER_SECRET`) calling `POST /api/internal/jobs` so failed `notificationJobs` actually execute their exponential-backoff retries (`2m`, `8m`, `32m`).
- **NOTIF-06:** Resolve video consultation copy & Google Meet policy: either re-enable automatic Google Meet generation (`lib/services/google-meet.ts` / `google-calendar.ts`) when doctor OAuth is connected (setting `meetingStatus: "ready"` or `"failed"` instead of `"not_applicable"`), or explicitly document in UI & templates that Dr. Pratima Agale sends the video link / calls at appointment time.

### 5.5 Self-Service Lifecycle: Lookup, Reschedule & Cancel (`LIFE-01` – `LIFE-04`)
- **LIFE-01:** Support multiple appointments per phone number in OTP lookup (`/api/appointments/lookup`): instead of overwriting a single `appointment_lookup/{phoneKey}` document, query `appointments` by normalized phone (or store an array/subcollection of upcoming appointment IDs) and return upcoming/recent appointments for the verified phone.
- **LIFE-02:** Add a **Reschedule** flow to `/check-appointment` backed by `GET /api/availability` and `POST /api/appointments/[id]/reschedule` (using the patient's signed `accessToken`).
- **LIFE-03:** Add self-service **Cancel** and **Reschedule** actions directly inside `/patient/dashboard` for authenticated patients (authorized via Firebase ID token verifying `patientId == decoded.uid` or verified `patientEmail == decoded.email` on cancel/reschedule endpoints, without requiring phone OTP).
- **LIFE-04:** Ensure every state transition (`Pending` -> `Confirmed`, `Confirmed` -> `Cancelled`, reschedule, status update) runs server-side, updates `slotLocks`, updates `appointment_lookup`, dispatches notifications, and writes an immutable entry to `auditLogs`.

### 5.6 Security & Reliability (`SEC-01` – `SEC-04`)
- **SEC-01:** Never expose `accessSecret` or `doctorNotes` in any patient-facing API response or email/WhatsApp URL; use HMAC-signed `accessToken` with expiration/revocation support.
- **SEC-02:** Upgrade `lib/security/rate-limit.ts` from process-local `Map` to a shared/distributed store (e.g., Redis/Upstash or Firestore TTL counters) for `POST /api/appointments` and `POST /api/appointments/lookup` in serverless production.
- **SEC-03:** Keep `firestore.rules` aligned with `NEXT_PUBLIC_ALLOWED_DOCTOR_EMAIL` / Firebase Custom Claims so doctor reads and server-authenticated writes never diverge.
- **SEC-04:** Ensure `APP_SECRET` / `GOOGLE_ENCRYPTION_KEY`, `BREVO_API_KEY`, `DOCTOR_NOTIFICATION_EMAIL`, `WHATSAPP_ACCESS_TOKEN`, `PHONE_NUMBER_ID`, and `WORKER_SECRET` are validated at startup/health-check in production (fail-closed for security secrets; graceful degradation with alerting for optional notification channels).

---

## 6. Data Model Touchpoints

| Collection | Document Key | Purpose in Booking Flow | Required Evolution |
| :--- | :--- | :--- | :--- |
| `appointments` | Auto-ID | Source of truth for consultation, status, `patientId`, `accessSecret`, `idempotencyKey`, `notificationStatus`, `progressLogs` | Enforce server-side working-day/blocked-date validation before creation; keep writes server-only for patients |
| `slotLocks` | `{doctorId}_{YYYY-MM-DD}_{HH-mm}` | Transactional double-booking prevention (`reserved` with 10m TTL, `confirmed` once booked) | Read by `GET /api/availability`; atomically swapped on reschedule, deleted on cancel |
| `settings/availability` | `"availability"` | Clinic-wide `weeklyDays`, `slots`, `blockedDates` | Consumed exclusively via `availability-service.ts` on server |
| `appointment_lookup` | `91{10-digits}` | Legacy/phone-keyed index for OTP lookup | Support multiple appointment IDs per phone or query `appointments` directly via Admin SDK on verified OTP |
| `appointment_otps` | `91{10-digits}` | 6-digit HMAC OTP hash, 10m TTL, max 5 attempts | Preserve; add template-based WhatsApp OTP delivery |
| `notificationJobs` | `{appointmentId}_{type}[_...]` | Idempotent marker & retry queue for patient + doctor notifications | Extend to cover doctor-triggered status updates (`/doctor`) |
| `auditLogs` | Auto-ID | Immutable trail (`APPOINTMENT_CREATED`, `APPOINTMENT_CANCELLED`, `APPOINTMENT_RESCHEDULED`, `APPOINTMENT_UPDATED`) | Preserve and verify coverage across all mutations |

---

## 7. Phased Rollout & Acceptance Criteria

### Phase 1 — Flow Correctness & Broken-Link Fixes (Immediate)
1. Switch `/book-appointment` Step 2 to `GET /api/availability` and IST-safe date utilities (`AVAIL-01`, `AVAIL-03`).
2. Enforce `weeklyDays`, `blockedDates`, and configured `slots` inside `POST /api/appointments` / `reserveSlotAtomic()` (`AVAIL-02`).
3. Fix `/patient/dashboard` link from `/#appointment` to `/book-appointment` and remove dead `AppointmentModal` mounting (`BOOK-01`, `BOOK-02`).
4. Pass signed `accessToken` into patient confirmation/reschedule emails (`NOTIF-02`) and pass Step 5 link to `/check-appointment?id=...&token=...` (`BOOK-07`).

### Phase 2 — Self-Service Lifecycle & Notification Unification
1. Add Reschedule UI to `/check-appointment` (`LIFE-02`) and Cancel/Reschedule actions to `/patient/dashboard` with Firebase ID token authorization (`LIFE-03`).
2. Route `/doctor` status notifications through `notificationJobs` (`NOTIF-04`) and schedule `POST /api/internal/jobs` (`NOTIF-05`).
3. Fix multi-appointment lookup per phone number (`LIFE-01`) and align `/contact` with the canonical slot-checked booking flow (`BOOK-03`).

### Phase 3 — WhatsApp Templates, Meet Policy & Production Hardening
1. Migrate Meta WhatsApp notifications to approved templates (`NOTIF-03`) and complete `/api/whatsapp/flow-endpoint` submission handling (`AVAIL-04`).
2. Decide & implement Google Meet auto-generation vs. manual video initiation (`NOTIF-06`).
3. Replace in-memory rate limiter with distributed backing (`SEC-02`).

### Acceptance & Release Checklist
- [ ] Unit + integration tests cover `calculateDateAvailability` (`weeklyDays`, `blockedDates`, `slotLocks`), `POST /api/appointments` rejecting closed days/blocked dates, and idempotent duplicate prevention.
- [ ] Concurrency test confirms two simultaneous `POST /api/appointments` calls for the same slot yield one `201` and one `409`.
- [ ] Booking via `/book-appointment` produces: `appointments` doc (`Confirmed`), `slotLocks` doc (`confirmed`), doctor Brevo email (`notificationJobs/{id}_doctor_booking`), patient Brevo email with working manage link, and `APPOINTMENT_CREATED` in `auditLogs`.
- [ ] Patient can look up, reschedule, and cancel an appointment end-to-end without exposing `accessSecret` or `doctorNotes`.
- [ ] Zero broken `#appointment` links or conflicting consultation mode labels across UI and templates.
