/* eslint-disable no-undef */
importScripts("https://www.gstatic.com/firebasejs/12.14.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/12.14.0/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyCoI56cR9GMyHIqDBRxUnUZyo0mmMSPG1k",
  authDomain: "doc-web-a913f.firebaseapp.com",
  projectId: "doc-web-a913f",
  storageBucket: "doc-web-a913f.firebasestorage.app",
  messagingSenderId: "772213810505",
  appId: "1:772213810505:web:c0c033f7c5be102d806698",
  measurementId: "G-L6W3H8QCDQ",
});

const messaging = firebase.messaging();

function sanitizeTargetUrl(rawUrl) {
  const fallback = "/patient/dashboard";
  if (!rawUrl || typeof rawUrl !== "string") {
    return fallback;
  }
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin !== self.location.origin) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}` || fallback;
  } catch {
    return fallback;
  }
}

messaging.onBackgroundMessage((payload) => {
  // When payload.notification is present, the FCM SDK displays the notification automatically.
  // Only call showNotification manually for data-only messages to avoid duplicates.
  if (payload.notification) {
    return;
  }

  const data = payload.data || {};
  const title = data.title || "Dr. Pratima Agale Clinic";
  const options = {
    body: data.body || "You have a new update from the clinic.",
    icon: data.icon || "/logo.png",
    badge: "/apple-touch-icon.png",
    data: {
      url: sanitizeTargetUrl(data.url || data.link),
    },
  };

  self.registration.showNotification(title, options);
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const data = event.notification.data || {};
  const rawTarget =
    data.url ||
    data.link ||
    (data.FCM_MSG &&
      ((data.FCM_MSG.data && (data.FCM_MSG.data.url || data.FCM_MSG.data.link)) ||
        (data.FCM_MSG.notification && data.FCM_MSG.notification.click_action)));
  const targetUrl = sanitizeTargetUrl(rawTarget);

  event.waitUntil(
    clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if (client.url.startsWith(self.location.origin) && "focus" in client) {
            return client.focus().then((focused) => {
              if (focused && "navigate" in focused) {
                return focused.navigate(targetUrl);
              }
              return focused;
            });
          }
        }
        if (clients.openWindow) {
          return clients.openWindow(targetUrl);
        }
      })
  );
});
