"use client";

import {
  getMessaging,
  getToken,
  deleteToken,
  onMessage,
  isSupported,
  type Messaging,
  type MessagePayload,
} from "firebase/messaging";
import type { User } from "firebase/auth";
import { app } from "@/lib/firebase";

export type NotificationSupportState =
  | "checking"
  | "unsupported"
  | "default"
  | "granted"
  | "denied";

const SW_PATH = "/firebase-messaging-sw.js";
const ENABLED_KEY_PREFIX = "fcm_push_enabled_";
const TOKEN_KEY_PREFIX = "fcm_push_token_";

function getEnabledKey(uid: string): string {
  return `${ENABLED_KEY_PREFIX}${uid}`;
}

function getTokenKey(uid: string): string {
  return `${TOKEN_KEY_PREFIX}${uid}`;
}

export function isPushEnabledLocally(uid: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(getEnabledKey(uid)) === "true";
  } catch {
    return false;
  }
}

export function setPushEnabledLocally(uid: string, enabled: boolean, token?: string): void {
  if (typeof window === "undefined") return;
  try {
    if (enabled) {
      localStorage.setItem(getEnabledKey(uid), "true");
      if (token) {
        localStorage.setItem(getTokenKey(uid), token);
      }
    } else {
      localStorage.removeItem(getEnabledKey(uid));
      localStorage.removeItem(getTokenKey(uid));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export async function checkWebPushSupport(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return false;
  }
  try {
    return await isSupported();
  } catch {
    return false;
  }
}

export async function getMessagingInstance(): Promise<Messaging | null> {
  const supported = await checkWebPushSupport();
  if (!supported) return null;
  return getMessaging(app);
}

export async function registerMessagingServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined") return null;
  if (!("serviceWorker" in navigator) || !window.isSecureContext) {
    if (process.env.NODE_ENV === "development") {
      console.info("[FCM] Service worker not supported or insecure context.");
    }
    return null;
  }

  try {
    const existingRegs = await navigator.serviceWorker.getRegistrations();
    const existing = existingRegs.find((reg) => {
      const scriptUrl =
        reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || "";
      return scriptUrl.endsWith(SW_PATH) && reg.scope === `${window.location.origin}/`;
    });

    if (existing) {
      if (process.env.NODE_ENV === "development") {
        console.info("[FCM] Reusing existing service worker registration:", existing.scope);
      }
      await navigator.serviceWorker.ready;
      return existing;
    }

    const registration = await navigator.serviceWorker.register(SW_PATH, { scope: "/" });
    await navigator.serviceWorker.ready;
    if (process.env.NODE_ENV === "development") {
      console.info("[FCM] Registered service worker with scope:", registration.scope);
    }
    return registration;
  } catch (err) {
    console.error("[FCM] Service worker registration failed:", err);
    return null;
  }
}

async function saveTokenToBackend(user: User, token: string): Promise<void> {
  const idToken = await user.getIdToken();
  const res = await fetch("/api/notifications/fcm-token", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ token }),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Failed to save notification token.");
  }
}

async function removeTokenFromBackend(user: User, token: string): Promise<void> {
  const idToken = await user.getIdToken();
  const res = await fetch("/api/notifications/fcm-token", {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ token }),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Failed to remove notification token.");
  }
}

/**
 * Requests notification permission (only on explicit user action),
 * generates the FCM token, and registers it with the backend.
 */
export async function enableWebPushNotifications(user: User): Promise<{
  status: "enabled" | "denied" | "unsupported";
  token?: string;
}> {
  const supported = await checkWebPushSupport();
  if (!supported) {
    return { status: "unsupported" };
  }

  if (Notification.permission === "denied") {
    return { status: "denied" };
  }

  const permission =
    Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();

  if (permission !== "granted") {
    return { status: "denied" };
  }

  const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
  if (!vapidKey) {
    throw new Error(
      "Web Push VAPID key is not configured. Set NEXT_PUBLIC_FIREBASE_VAPID_KEY in your environment."
    );
  }

  const serviceWorkerRegistration = await registerMessagingServiceWorker();
  if (!serviceWorkerRegistration) {
    throw new Error("Could not register the notification service worker.");
  }
  const messaging = getMessaging(app);
  const token = await getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration,
  });

  if (!token) {
    throw new Error("Could not generate an FCM registration token for this browser.");
  }

  await saveTokenToBackend(user, token);
  setPushEnabledLocally(user.uid, true, token);

  return { status: "enabled", token };
}

/**
 * Silently refreshes/re-registers the FCM token if permission is already granted
 * and the user has enabled notifications on this browser. Never prompts.
 */
export async function syncExistingFcmToken(user: User): Promise<string | null> {
  const supported = await checkWebPushSupport();
  if (!supported) return null;
  if (Notification.permission !== "granted") return null;
  if (!isPushEnabledLocally(user.uid)) return null;

  const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
  if (!vapidKey) return null;

  const serviceWorkerRegistration = await registerMessagingServiceWorker();
  if (!serviceWorkerRegistration) {
    return null;
  }
  const messaging = getMessaging(app);
  const token = await getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration,
  });

  if (!token) return null;

  let previousToken: string | null = null;
  try {
    previousToken = localStorage.getItem(getTokenKey(user.uid));
  } catch {
    previousToken = null;
  }

  if (previousToken !== token) {
    await saveTokenToBackend(user, token);
    if (previousToken && previousToken !== token) {
      await removeTokenFromBackend(user, previousToken).catch(() => {});
    }
    setPushEnabledLocally(user.uid, true, token);
  }

  return token;
}

/**
 * Deletes the browser's FCM token and removes it from the backend.
 */
export async function disableWebPushNotifications(user: User): Promise<void> {
  const supported = await checkWebPushSupport();
  let storedToken: string | null = null;
  try {
    storedToken = localStorage.getItem(getTokenKey(user.uid));
  } catch {
    storedToken = null;
  }

  if (supported && Notification.permission === "granted") {
    try {
      const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
      const messaging = getMessaging(app);
      if (!storedToken && vapidKey) {
        const serviceWorkerRegistration = await registerMessagingServiceWorker();
        if (serviceWorkerRegistration) {
          storedToken = await getToken(messaging, {
            vapidKey,
            serviceWorkerRegistration,
          }).catch(() => null);
        }
      }
      await deleteToken(messaging).catch(() => {});
    } catch {
      // Proceed to backend cleanup even if browser token deletion fails
    }
  }

  if (storedToken) {
    await removeTokenFromBackend(user, storedToken);
  }

  setPushEnabledLocally(user.uid, false);
}

/**
 * Subscribes to foreground FCM messages while the app is open.
 */
export async function subscribeForegroundMessages(
  callback: (payload: MessagePayload) => void
): Promise<() => void> {
  const messaging = await getMessagingInstance();
  if (!messaging) return () => {};
  return onMessage(messaging, callback);
}
