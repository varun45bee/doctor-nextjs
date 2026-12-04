"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  ArrowLeft,
  Loader2,
  Mail,
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function sanitizeRedirect(raw: string | null): string {
  if (!raw) return "/book-appointment";
  const trimmed = raw.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  return "/book-appointment";
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTarget = sanitizeRedirect(searchParams?.get("redirect") ?? null);

  const {
    user,
    isDoctor,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
    authError,
    clearAuthError,
    loading,
  } = useAuth();

  const [mode, setMode] = useState<"signin" | "signup" | "forgot">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  useEffect(() => {
    if (!loading && user) {
      if (isDoctor) {
        router.replace("/doctor");
      } else {
        const patientDest = redirectTarget.startsWith("/doctor")
          ? "/book-appointment"
          : redirectTarget;
        router.replace(patientDest);
      }
    }
  }, [user, isDoctor, loading, redirectTarget, router]);

  const switchMode = (nextMode: "signin" | "signup" | "forgot") => {
    setMode(nextMode);
    setLocalError(null);
    setResetSent(false);
    clearAuthError();
  };

  const handleGoogleSignIn = async () => {
    setSubmitting(true);
    setLocalError(null);
    clearAuthError();
    try {
      await signInWithGoogle(redirectTarget);
    } catch (err) {
      console.error(err);
      setLocalError("Google sign-in could not be completed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    const cleanEmail = email.trim();
    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      setLocalError("Please enter a valid email address.");
      return;
    }

    if (mode === "forgot") {
      setSubmitting(true);
      try {
        const ok = await sendPasswordReset(cleanEmail);
        if (ok) setResetSent(true);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!password || password.length < 6) {
      setLocalError("Password must be at least 6 characters long.");
      return;
    }

    if (mode === "signup" && password !== confirmPassword) {
      setLocalError("Passwords do not match. Please re-enter.");
      return;
    }

    setSubmitting(true);
    try {
      if (mode === "signin") {
        await signInWithEmail(cleanEmail, password, redirectTarget);
      } else {
        await signUpWithEmail("", cleanEmail, password, redirectTarget);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const displayError = localError || authError;

  return (
    <div
      className="min-h-screen flex flex-col justify-between py-8 px-4 sm:px-6 lg:px-8 relative overflow-hidden"
      style={{ backgroundColor: "var(--bg-base)" }}
    >
      {/* Top Bar */}
      <div className="max-w-6xl w-full mx-auto flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm font-medium text-sage-700 dark:text-sage-300 hover:text-sage-900 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Clinic Home
        </Link>
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-full overflow-hidden relative border border-sage-200 bg-white shadow-xs">
            <Image src="/logo.png" alt="Dr. Pratima Agale" fill className="object-contain p-0.5" priority />
          </div>
          <span className="text-xs px-3 py-1 rounded-full bg-sage-100 dark:bg-sage-900/50 text-sage-800 dark:text-sage-200 border border-sage-200 dark:border-sage-800 font-medium">
            Dr. Pratima Agale Clinic
          </span>
        </div>
      </div>

      {/* Main Auth Card */}
      <div className="max-w-md w-full mx-auto my-auto py-8">
        <div
          className="rounded-3xl border p-8 sm:p-10 shadow-xl transition-all"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-color)",
          }}
        >
          {/* Branding Header */}
          <div className="text-center mb-6">
            <div className="w-16 h-16 mx-auto mb-3 relative rounded-full overflow-hidden shadow-md border-2 border-sage-300 dark:border-sage-700 bg-white p-1.5">
              <Image
                src="/logo.png"
                alt="Dr. Pratima Agale Clinic"
                fill
                className="object-contain p-1"
                priority
              />
            </div>
            <h1
              className="text-2xl sm:text-3xl font-serif text-[var(--text-primary)] mb-1.5"
              style={{ fontFamily: "'Cormorant Garamond', serif" }}
            >
              {mode === "signin" && "Welcome Back"}
              {mode === "signup" && "Create Your Account"}
              {mode === "forgot" && "Reset Password"}
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              {mode === "signin" && "Sign in to book or manage your consultation."}
              {mode === "signup" && "Register with your email or Google to book an appointment."}
              {mode === "forgot" && "Enter your email to receive a password reset link."}
            </p>
          </div>

          {displayError && (
            <div className="mb-5 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200 text-xs sm:text-sm flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{displayError}</span>
            </div>
          )}

          {resetSent && (
            <div className="mb-5 p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Password reset email sent. Check your inbox to continue.</span>
            </div>
          )}

          {mode !== "forgot" && (
            <>
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={submitting || loading}
                className="w-full flex items-center justify-center gap-3 px-6 py-3 rounded-full border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800/80 text-zinc-800 dark:text-zinc-100 font-medium text-sm transition-all shadow-sm hover:shadow active:scale-[0.99] disabled:opacity-60 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin text-sage-600" />
                ) : (
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.34 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.16 0 9.97 0 12s.45 3.84 1.25 5.42l4.03-3.15Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.34 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98Z"
                    />
                  </svg>
                )}
                <span>Continue with Google</span>
              </button>

              <p className="mt-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)] text-center">
                By continuing with Google, you allow us to use your basic Google account information,
                such as your name and email address, to authenticate your account and manage your
                consultations. Google Calendar and Meet access are not requested by basic sign-in.
              </p>

              <div className="flex items-center gap-3 my-5">
                <div className="flex-1 h-px bg-[var(--border-color)]" />
                <span className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                  OR
                </span>
                <div className="flex-1 h-px bg-[var(--border-color)]" />
              </div>
            </>
          )}

          <form onSubmit={handleEmailSubmit} className="space-y-3.5">
            <div className="relative">
              <Mail className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                disabled={submitting}
                className="w-full pl-11 pr-4 py-3 rounded-full border border-[var(--border-color)] bg-[var(--bg-base)] text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-sage-500/30 focus:border-sage-600 transition"
              />
            </div>

            {mode !== "forgot" && (
              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  disabled={submitting}
                  className="w-full pl-11 pr-11 py-3 rounded-full border border-[var(--border-color)] bg-[var(--bg-base)] text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-sage-500/30 focus:border-sage-600 transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            )}

            {mode === "signup" && (
              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm password"
                  disabled={submitting}
                  className="w-full pl-11 pr-4 py-3 rounded-full border border-[var(--border-color)] bg-[var(--bg-base)] text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-sage-500/30 focus:border-sage-600 transition"
                />
              </div>
            )}

            {mode === "signin" && (
              <div className="flex justify-end px-1">
                <button
                  type="button"
                  onClick={() => switchMode("forgot")}
                  className="text-xs font-medium text-sage-700 dark:text-sage-400 hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || loading}
              className="w-full py-3 rounded-full bg-sage-600 hover:bg-sage-700 text-white font-semibold text-sm transition-all shadow-md active:scale-[0.99] disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {mode === "signin" && (submitting ? "Signing in..." : "Continue with Email")}
                {mode === "signup" && (submitting ? "Creating account..." : "Create Account")}
                {mode === "forgot" && (submitting ? "Sending link..." : "Send Reset Link")}
              </span>
            </button>
          </form>

          {/* Mode Switchers */}
          <div className="mt-6 text-center text-xs text-[var(--text-secondary)]">
            {mode === "signin" && (
              <p>
                New patient?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("signup")}
                  className="text-sage-700 dark:text-sage-400 font-semibold hover:underline cursor-pointer"
                >
                  Create Account
                </button>
              </p>
            )}
            {mode === "signup" && (
              <p>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("signin")}
                  className="text-sage-700 dark:text-sage-400 font-semibold hover:underline cursor-pointer"
                >
                  Sign In
                </button>
              </p>
            )}
            {mode === "forgot" && (
              <button
                type="button"
                onClick={() => switchMode("signin")}
                className="text-sage-700 dark:text-sage-400 font-semibold hover:underline cursor-pointer"
              >
                Back to Sign In
              </button>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-[var(--border-color)] flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-[var(--text-muted)]">
            <Link href="/privacy-policy" className="hover:text-sage-700 dark:hover:text-sage-300 underline">
              Privacy Policy
            </Link>
            <Link href="/terms" className="hover:text-sage-700 dark:hover:text-sage-300 underline">
              Terms &amp; Conditions
            </Link>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="max-w-6xl w-full mx-auto text-center text-xs text-[var(--text-muted)] py-4">
        © {new Date().getFullYear()} Dr. Pratima Agale Homeopathic Clinic. All patient data is confidential and protected.
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--bg-base)]">
          <Loader2 className="w-8 h-8 animate-spin text-sage-600" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
