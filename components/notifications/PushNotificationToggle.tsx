"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, CheckCircle2, AlertCircle, Loader2, Info } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  checkWebPushSupport,
  disableWebPushNotifications,
  enableWebPushNotifications,
  isPushEnabledLocally,
  type NotificationSupportState,
} from "@/lib/fcm";

export default function PushNotificationToggle() {
  const { user } = useAuth();
  const [state, setState] = useState<NotificationSupportState>("checking");
  const [isEnabled, setIsEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  useEffect(() => {
    let mounted = true;
    async function inspectState() {
      const supported = await checkWebPushSupport();
      if (!mounted) return;

      if (!supported) {
        setState("unsupported");
        setIsEnabled(false);
        return;
      }

      const perm = Notification.permission;
      setState(perm);
      setIsEnabled(perm === "granted" && Boolean(user && isPushEnabledLocally(user.uid)));
    }
    inspectState();
    return () => {
      mounted = false;
    };
  }, [user]);

  const handleEnable = async () => {
    if (!user) return;
    setBusy(true);
    setFeedback(null);

    try {
      const result = await enableWebPushNotifications(user);
      if (result.status === "unsupported") {
        setState("unsupported");
        setIsEnabled(false);
      } else if (result.status === "denied") {
        setState("denied");
        setIsEnabled(false);
        setFeedback({
          type: "error",
          text: "Notification permission was denied. You can enable it in your browser site settings.",
        });
      } else {
        setState("granted");
        setIsEnabled(true);
        setFeedback({
          type: "success",
          text: "Browser notifications are now enabled for this device.",
        });
      }
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Could not enable notifications.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    if (!user) return;
    setBusy(true);
    setFeedback(null);

    try {
      await disableWebPushNotifications(user);
      setIsEnabled(false);
      setFeedback({
        type: "success",
        text: "Browser notifications have been disabled for this device.",
      });
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Could not disable notifications.",
      });
    } finally {
      setBusy(false);
    }
  };

  if (!user) return null;

  return (
    <div
      className="rounded-2xl border p-6 sm:p-8 shadow-sm mt-8"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-color)",
      }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sage-500/10 flex items-center justify-center shrink-0">
            {isEnabled ? (
              <Bell className="w-5 h-5 text-sage-600 dark:text-sage-400" />
            ) : (
              <BellOff className="w-5 h-5 text-[var(--text-secondary)]" />
            )}
          </div>
          <div>
            <h2 className="text-lg font-medium text-[var(--text-primary)]">
              Browser Push Notifications
            </h2>
            <p className="text-sm text-[var(--text-secondary)] mt-0.5">
              Receive appointment updates and clinic messages directly in your browser.
            </p>
          </div>
        </div>

        <div className="shrink-0">
          {state === "checking" && (
            <span className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] px-4 py-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Checking support...
            </span>
          )}

          {state === "unsupported" && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] bg-[var(--bg-base)] border border-[var(--border-color)] px-3.5 py-2 rounded-full">
              <Info className="w-3.5 h-3.5" />
              Not supported in this browser
            </span>
          )}

          {state === "denied" && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 px-3.5 py-2 rounded-full">
              <AlertCircle className="w-3.5 h-3.5" />
              Blocked in browser settings
            </span>
          )}

          {(state === "default" || (state === "granted" && !isEnabled)) && (
            <button
              type="button"
              onClick={handleEnable}
              disabled={busy}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-sage-600 hover:bg-sage-700 text-white font-medium text-sm transition-all shadow-sm active:scale-95 disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Bell className="w-4 h-4" />
              )}
              <span>{busy ? "Enabling..." : "Enable Notifications"}</span>
            </button>
          )}

          {state === "granted" && isEnabled && (
            <button
              type="button"
              onClick={handleDisable}
              disabled={busy}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-base)] hover:bg-red-50 dark:hover:bg-red-950/20 text-[var(--text-primary)] hover:text-red-600 dark:hover:text-red-400 font-medium text-sm transition-all disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <BellOff className="w-4 h-4" />
              )}
              <span>{busy ? "Disabling..." : "Disable Notifications"}</span>
            </button>
          )}
        </div>
      </div>

      {state === "denied" && (
        <p className="mt-4 text-xs text-[var(--text-secondary)]">
          To receive browser notifications, click the lock/tune icon in your browser&apos;s address
          bar, set <strong>Notifications</strong> to <strong>Allow</strong>, and reload this page.
        </p>
      )}

      {feedback && (
        <div
          className={`mt-4 flex items-center gap-2 text-xs px-3.5 py-2.5 rounded-xl border ${
            feedback.type === "success"
              ? "bg-emerald-50 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/40 text-emerald-700 dark:text-emerald-300"
              : "bg-red-50 dark:bg-red-950/25 border-red-200 dark:border-red-800/40 text-red-700 dark:text-red-300"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
