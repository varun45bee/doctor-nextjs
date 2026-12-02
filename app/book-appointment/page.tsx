"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Calendar,
  Clock,
  CheckCircle2,
  ArrowLeft,
  ArrowRight,
  Video,
  MapPin,
  User,
  Phone,
  Mail,
  Loader2,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import {
  fetchAvailabilitySettings,
  fetchBookedSlotsForDate,
  type AvailabilitySettings,
} from "@/lib/firestore/availability";
import { isValidIndianMobileNumber } from "@/lib/phone-validation";
import { isSlotInPast } from "@/lib/utils/timezone";
import type { ConsultationType } from "@/lib/types/appointment";

const DEFAULT_SLOTS = [
  "10:00",
  "11:00",
  "12:00",
  "15:00",
  "16:00",
  "17:00",
  "18:00",
  "19:00",
];

const STEPS = [
  "Type",
  "Date & Time",
  "Details",
  "Review",
  "Confirmed",
];

function formatSlotLabel(time24: string): string {
  const [hStr, mStr] = time24.split(":");
  const h = Number(hStr);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr} ${period}`;
}

function getTomorrowIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().split("T")[0];
}

function BookAppointmentContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialCondition = searchParams?.get("condition") || "";
  const { user, loading: authLoading } = useAuth();

  const [step, setStep] = useState<number>(1);
  const [consultationType, setConsultationType] = useState<ConsultationType>("online");
  const [appointmentDate, setAppointmentDate] = useState<string>(getTomorrowIso);
  const [appointmentTime, setAppointmentTime] = useState<string>("");
  const [patientName, setPatientName] = useState<string>("");
  const [patientEmail, setPatientEmail] = useState<string>("");
  const [patientPhone, setPatientPhone] = useState<string>("");
  const [reason, setReason] = useState<string>(initialCondition);
  const [message, setMessage] = useState<string>("");
  const [previousPatient, setPreviousPatient] = useState<boolean>(false);

  const [availability, setAvailability] = useState<AvailabilitySettings | null>(null);
  const [bookedSlots, setBookedSlots] = useState<string[]>([]);
  const [loadingSlots, setLoadingSlots] = useState<boolean>(false);
  const [slotError, setSlotError] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>("");

  const [confirmation, setConfirmation] = useState<{
    id: string;
    status: string;
    date: string;
    time: string;
    type: ConsultationType;
    patientName: string;
  } | null>(null);

  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `book_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  );

  const minDate = useMemo(() => new Date().toISOString().split("T")[0], []);

  // Redirect unauthenticated users to login with return destination
  useEffect(() => {
    if (!authLoading && !user) {
      const target = initialCondition
        ? `/book-appointment?condition=${encodeURIComponent(initialCondition)}`
        : "/book-appointment";
      router.replace(`/login?redirect=${encodeURIComponent(target)}`);
    }
  }, [authLoading, user, initialCondition, router]);

  // Prefill from Firebase Auth only (no separate profile document required)
  useEffect(() => {
    if (user) {
      setPatientEmail((prev) => prev || user.email || "");
      setPatientName((prev) => prev || user.displayName || "");
    }
  }, [user]);

  useEffect(() => {
    fetchAvailabilitySettings()
      .then((settings) => setAvailability(settings))
      .catch((err) => console.warn("Could not load availability settings:", err));
  }, []);

  const loadSlots = async (dateStr: string) => {
    setSlotError("");
    setBookedSlots([]);
    if (!dateStr) return;

    const selected = new Date(`${dateStr}T00:00:00`);
    const dayOfWeek = selected.getDay();
    if (dayOfWeek === 0) {
      setSlotError("The clinic is closed on Sundays. Please select Monday to Saturday.");
      return;
    }

    setLoadingSlots(true);
    try {
      const booked = await fetchBookedSlotsForDate(dateStr);
      setBookedSlots(booked);
    } catch (err) {
      console.error("Failed to fetch booked slots:", err);
      setSlotError("Could not load available slots. Please try another date.");
    } finally {
      setLoadingSlots(false);
    }
  };

  useEffect(() => {
    if (user && appointmentDate) {
      loadSlots(appointmentDate);
    }
  }, [user, appointmentDate]);

  const availableSlots = useMemo(() => {
    const baseSlots =
      availability?.slots && availability.slots.length > 0
        ? availability.slots
        : DEFAULT_SLOTS;
    return baseSlots.filter(
      (slot) => !bookedSlots.includes(slot) && !isSlotInPast(appointmentDate, slot)
    );
  }, [availability, bookedSlots, appointmentDate]);

  const handleNextFromDate = () => {
    setError("");
    if (!appointmentDate) {
      setError("Please select a preferred date.");
      return;
    }
    if (slotError) {
      setError(slotError);
      return;
    }
    if (!appointmentTime) {
      setError("Please select an available time slot.");
      return;
    }
    setStep(3);
  };

  const handleNextFromDetails = () => {
    setError("");
    if (!patientName.trim() || patientName.trim().length < 2) {
      setError("Please enter the patient's full name (at least 2 characters).");
      return;
    }
    if (!patientEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patientEmail.trim())) {
      setError("Please enter a valid email address.");
      return;
    }
    if (!patientPhone.trim() || !isValidIndianMobileNumber(patientPhone.trim())) {
      setError("Please enter a valid 10-digit Indian mobile number.");
      return;
    }
    setStep(4);
  };

  const handleConfirmBooking = async () => {
    setError("");
    setSubmitting(true);

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        router.replace("/login?redirect=/book-appointment");
        return;
      }

      const fullMessage = [
        previousPatient ? "Returning patient: Yes" : "",
        message.trim(),
      ]
        .filter(Boolean)
        .join(" | ");

      const res = await fetch("/api/appointments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
          "idempotency-key": idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          patientName: patientName.trim(),
          patientEmail: patientEmail.trim().toLowerCase(),
          patientPhone: patientPhone.trim(),
          appointmentDate,
          appointmentTime,
          consultationType,
          condition: reason.trim() || "General Consultation",
          message: fullMessage,
          doctorId: "default_doctor",
          idempotencyKey: idempotencyKeyRef.current,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        if (res.status === 409) {
          await loadSlots(appointmentDate);
          setAppointmentTime("");
          setStep(2);
          idempotencyKeyRef.current =
            typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
              ? crypto.randomUUID()
              : `book_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        }
        throw new Error(data.error || "Could not complete your booking. Please try again.");
      }

      const appt = data.appointment;
      setConfirmation({
        id: appt.id,
        status: appt.status || "Pending",
        date: appt.appointmentDate || appointmentDate,
        time: appt.appointmentTime || appointmentTime,
        type: appt.consultationType || consultationType,
        patientName: appt.patientName || patientName.trim(),
      });
      setStep(5);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to submit appointment.");
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-base)]">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-8 h-8 animate-spin text-sage-600" />
          <p className="text-sm text-[var(--text-secondary)]">
            {authLoading ? "Checking your session..." : "Redirecting to sign in..."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen py-10 px-4 sm:px-6 lg:px-8"
      style={{ backgroundColor: "var(--bg-base)" }}
    >
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-medium text-sage-700 dark:text-sage-300 hover:underline"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Home
          </Link>
          <span className="text-xs text-[var(--text-secondary)]">
            Signed in as <strong>{user.email}</strong>
          </span>
        </div>

        {/* Header */}
        <div className="mb-6">
          <h1
            className="text-3xl sm:text-4xl font-serif text-[var(--text-primary)]"
            style={{ fontFamily: "'Cormorant Garamond', serif" }}
          >
            Book Your Consultation
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Dr. Pratima Agale (MD Homeopathy) • Quick 4-step booking
          </p>
        </div>

        {/* Progress Stepper */}
        <div className="flex items-center justify-between mb-8 gap-2">
          {STEPS.map((label, idx) => {
            const num = idx + 1;
            const active = step === num;
            const done = step > num;
            return (
              <div key={label} className="flex-1 flex flex-col items-center gap-1.5">
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold border transition-colors ${
                    done
                      ? "bg-sage-600 border-sage-600 text-white"
                      : active
                      ? "bg-sage-100 dark:bg-sage-900/50 border-sage-600 text-sage-800 dark:text-sage-200"
                      : "bg-[var(--bg-surface)] border-[var(--border-color)] text-[var(--text-muted)]"
                  }`}
                >
                  {done ? <CheckCircle2 className="w-4 h-4" /> : num}
                </div>
                <span className="text-[11px] font-medium text-[var(--text-secondary)] hidden sm:block">
                  {label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Main Card */}
        <div
          className="rounded-3xl border p-6 sm:p-8 shadow-sm"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-color)",
          }}
        >
          {error && (
            <div className="mb-5 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200 text-xs sm:text-sm flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* STEP 1: APPOINTMENT TYPE */}
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                  Select Consultation Type
                </h2>
                <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                  Choose how you would like to consult with Dr. Pratima Agale.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setConsultationType("online")}
                  className={`p-5 rounded-2xl border text-left transition-all cursor-pointer ${
                    consultationType === "online"
                      ? "border-sage-600 bg-sage-50/70 dark:bg-sage-950/30 ring-2 ring-sage-500/20"
                      : "border-[var(--border-color)] bg-[var(--bg-base)] hover:border-sage-400"
                  }`}
                >
                  <Video className="w-6 h-6 text-sage-600 mb-3" />
                  <p className="font-semibold text-[var(--text-primary)]">Online Consultation</p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    Video / phone consultation from the comfort of your home.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setConsultationType("in-person")}
                  className={`p-5 rounded-2xl border text-left transition-all cursor-pointer ${
                    consultationType === "in-person"
                      ? "border-sage-600 bg-sage-50/70 dark:bg-sage-950/30 ring-2 ring-sage-500/20"
                      : "border-[var(--border-color)] bg-[var(--bg-base)] hover:border-sage-400"
                  }`}
                >
                  <MapPin className="w-6 h-6 text-sage-600 mb-3" />
                  <p className="font-semibold text-[var(--text-primary)]">In-Clinic Visit</p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    Visit Dr. Pratima Agale&apos;s clinic in Kalyan, Maharashtra.
                  </p>
                </button>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setStep(2);
                  }}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-sage-600 hover:bg-sage-700 text-white text-sm font-medium transition-all cursor-pointer"
                >
                  <span>Continue</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: DATE AND TIME */}
          {step === 2 && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                    Select Date & Time
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    All timings are in India Standard Time (Asia/Kolkata • IST).
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-1.5">
                  Preferred Date
                </label>
                <div className="relative">
                  <Calendar className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="date"
                    min={minDate}
                    value={appointmentDate}
                    onChange={(e) => {
                      setAppointmentDate(e.target.value);
                      setAppointmentTime("");
                    }}
                    className="w-full pl-11 pr-4 py-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-sage-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-2">
                  Available Time Slots
                </label>

                {slotError ? (
                  <p className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 rounded-xl p-3">
                    {slotError}
                  </p>
                ) : loadingSlots ? (
                  <div className="flex items-center gap-2 text-sm text-[var(--text-secondary)] py-4">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Checking available slots...</span>
                  </div>
                ) : availableSlots.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)] bg-[var(--bg-base)] border border-[var(--border-color)] rounded-xl p-3">
                    No open slots remain for this date. Please choose another date.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {availableSlots.map((slot) => (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setAppointmentTime(slot)}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                          appointmentTime === slot
                            ? "bg-sage-600 border-sage-600 text-white shadow-sm"
                            : "bg-[var(--bg-base)] border-[var(--border-color)] text-[var(--text-primary)] hover:border-sage-500"
                        }`}
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>{formatSlotLabel(slot)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-[var(--border-color)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-base)] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={handleNextFromDate}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-sage-600 hover:bg-sage-700 text-white text-sm font-medium cursor-pointer"
                >
                  <span>Continue</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: PATIENT DETAILS */}
          {step === 3 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                  Patient Contact Details
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Only essential details needed for your appointment confirmation.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
                  Patient Name *
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    required
                    value={patientName}
                    onChange={(e) => setPatientName(e.target.value)}
                    placeholder="Full name"
                    className="w-full pl-11 pr-4 py-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-sage-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
                    Email Address *
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      required
                      value={patientEmail}
                      onChange={(e) => setPatientEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full pl-11 pr-4 py-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-sage-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
                    Mobile Number *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="tel"
                      required
                      value={patientPhone}
                      onChange={(e) => setPatientPhone(e.target.value)}
                      placeholder="10-digit mobile number"
                      className="w-full pl-11 pr-4 py-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-sage-500"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
                  Reason for Appointment (Optional)
                </label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. PCOS, Thyroid, Skin allergy, Pediatric care"
                  className="w-full px-4 py-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-sage-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">
                  Additional Message (Optional)
                </label>
                <textarea
                  rows={2}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Any helpful note for the clinic..."
                  className="w-full px-4 py-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-base)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-sage-500"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={previousPatient}
                  onChange={(e) => setPreviousPatient(e.target.checked)}
                  className="rounded border-[var(--border-color)] text-sage-600 focus:ring-sage-500"
                />
                <span>I am a returning patient</span>
              </label>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-[var(--border-color)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-base)] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={handleNextFromDetails}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-sage-600 hover:bg-sage-700 text-white text-sm font-medium cursor-pointer"
                >
                  <span>Review Booking</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: REVIEW & CONFIRM */}
          {step === 4 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                  Review & Confirm Appointment
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Please verify your appointment details before submitting.
                </p>
              </div>

              <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-base)] p-4 space-y-2.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Doctor</span>
                  <span className="font-medium text-[var(--text-primary)]">Dr. Pratima Agale</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Consultation Type</span>
                  <span className="font-medium text-[var(--text-primary)]">
                    {consultationType === "online" ? "Online Consultation" : "In-Clinic Visit"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Date & Time</span>
                  <span className="font-medium text-[var(--text-primary)]">
                    {appointmentDate} • {formatSlotLabel(appointmentTime)} (IST)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Patient Name</span>
                  <span className="font-medium text-[var(--text-primary)]">{patientName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Email</span>
                  <span className="font-medium text-[var(--text-primary)]">{patientEmail}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Mobile</span>
                  <span className="font-medium text-[var(--text-primary)]">{patientPhone}</span>
                </div>
                {reason && (
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Reason</span>
                    <span className="font-medium text-[var(--text-primary)]">{reason}</span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <ShieldCheck className="w-4 h-4 text-sage-600 shrink-0" />
                <span>You will receive confirmation via email and WhatsApp.</span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-[var(--border-color)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-base)] cursor-pointer disabled:opacity-60"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={handleConfirmBooking}
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-sage-600 hover:bg-sage-700 text-white text-sm font-semibold shadow-sm cursor-pointer disabled:opacity-60"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{submitting ? "Submitting..." : "Confirm Appointment"}</span>
                </button>
              </div>
            </div>
          )}

          {/* STEP 5: CONFIRMATION */}
          {step === 5 && confirmation && (
            <div className="text-center space-y-5 py-2">
              <div className="w-14 h-14 mx-auto rounded-full bg-emerald-100 dark:bg-emerald-950/50 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
              </div>

              <div>
                <h2 className="text-2xl font-serif text-[var(--text-primary)]">
                  Appointment {confirmation.status === "Confirmed" ? "Confirmed" : "Submitted"}
                </h2>
                <p className="text-sm text-[var(--text-secondary)] mt-1">
                  {confirmation.status === "Confirmed"
                    ? "Your appointment has been booked and confirmation notifications have been sent."
                    : "Your appointment request has been submitted successfully. Our clinic will contact you regarding confirmation."}
                </p>
              </div>

              <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-base)] p-4 text-left space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Reference ID</span>
                  <span className="font-mono font-semibold text-[var(--text-primary)]">
                    {confirmation.id}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Status</span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {confirmation.status}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Doctor</span>
                  <span className="font-medium text-[var(--text-primary)]">Dr. Pratima Agale</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Date & Time</span>
                  <span className="font-medium text-[var(--text-primary)]">
                    {confirmation.date} • {formatSlotLabel(confirmation.time)} (IST)
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Link
                  href="/check-appointment"
                  className="px-5 py-2.5 rounded-full border border-[var(--border-color)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-base)]"
                >
                  Check Appointment Status
                </Link>
                <Link
                  href="/"
                  className="px-6 py-2.5 rounded-full bg-sage-600 hover:bg-sage-700 text-white text-sm font-medium"
                >
                  Back to Home
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function BookAppointmentPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--bg-base)]">
          <Loader2 className="w-8 h-8 animate-spin text-sage-600" />
        </div>
      }
    >
      <BookAppointmentContent />
    </Suspense>
  );
}
