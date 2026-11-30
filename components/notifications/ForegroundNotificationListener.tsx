"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  registerMessagingServiceWorker,
  subscribeForegroundMessages,
  syncExistingFcmToken,
} from "@/lib/fcm";

function sanitizeSameOriginUrl(rawUrl?: string): string {
  const fallback = "/patient/dashboard";
  if (!rawUrl || typeof window === "undefined") return fallback;
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.origin !== window.location.origin) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}` || fallback;
  } catch {
    return fallback;
  }
}

interface ForegroundToast {
  id: number;
  title: string;
  body: string;
  icon: string;
  url: string;
}

export default function ForegroundNotificationListener() {
  const { user } = useAuth();
  const router = useRouter();
  const [toast, setToast] = useState<ForegroundToast | null>(null);

  useEffect(() => {
    registerMessagingServiceWorker();
  }, []);

  useEffect(() => {
    if (!user) return;

    let unsubscribe = () => {};
    let cancelled = false;

    async function init() {
      try {
        await syncExistingFcmToken(user!);
        if (cancelled) return;

        unsubscribe = await subscribeForegroundMessages((payload) => {
          const title =
            payload.notification?.title || payload.data?.title || "Dr. Pratima Agale Clinic";
          const body =
            payload.notification?.body ||
            payload.data?.body ||
            "You have a new update from the clinic.";
          const icon = payload.notification?.icon || payload.data?.icon || "/logo.png";
          const url = sanitizeSameOriginUrl(payload.data?.url || payload.data?.link);

          setToast({
            id: Date.now(),
            title,
            body,
            icon,
            url,
          });
        });
      } catch (err) {
        console.warn("FCM foreground listener skipped:", err);
      }
    }

    init();

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [user]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(timer);
  }, [toast]);

  if (!toast) return null;

  return (
    <div className="fixed bottom-5 right-5 z-50 max-w-sm w-[calc(100vw-2.5rem)]">
      <div
        role="button"
        tabIndex={0}
        onClick={() => {
          const target = toast.url;
          setToast(null);
          router.push(target);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            const target = toast.url;
            setToast(null);
            router.push(target);
          }
        }}
        className="w-full text-left rounded-2xl border p-4 shadow-lg backdrop-blur-md cursor-pointer transition-all hover:shadow-xl flex items-start gap-3"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-color)",
        }}
      >
        <div className="w-10 h-10 rounded-xl bg-sage-500/10 flex items-center justify-center shrink-0 overflow-hidden">
          {toast.icon ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={toast.icon} alt="" className="w-7 h-7 object-contain" />
          ) : (
            <Bell className="w-5 h-5 text-sage-600" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
            {toast.title}
          </p>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5 line-clamp-2">
            {toast.body}
          </p>
        </div>
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={(e) => {
            e.stopPropagation();
            setToast(null);
          }}
          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 rounded-lg"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
