importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js");
try {
  importScripts("/firebase-config.js");
} catch (err) {
  console.warn("[firebase-messaging-sw.js] firebase-config.js não encontrado.");
}

if (self.CANILFLOW_FIREBASE_CONFIG?.firebaseConfig) {
  firebase.initializeApp(self.CANILFLOW_FIREBASE_CONFIG.firebaseConfig);
  const messaging = firebase.messaging();

  // Escuta mensagens recebidas quando o app/navegador está em segundo plano ou fechado
  messaging.onBackgroundMessage((payload) => {
    console.log("[firebase-messaging-sw.js] Mensagem em segundo plano:", payload);

    const notificationTitle = payload.notification?.title || "CanilFlow • Alerta";
    const notificationOptions = {
      body: payload.notification?.body || "Nova atualização na rotina operacional.",
      icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 192 192'%3E%3Crect width='192' height='192' rx='40' fill='%2310b981'/%3E%3Ctext x='96' y='122' font-size='96' text-anchor='middle'%3E%F0%9F%90%BE%3C/text%3E%3C/svg%3E",
      vibrate: [300, 150, 300],
      tag: payload.data?.taskId || "canilflow-alert",
      renotify: true,
      data: { url: "/" }
    };

    self.registration.showNotification(notificationTitle, notificationOptions);
  });
}

// Abre o aplicativo ao tocar na notificação
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ("focus" in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow("/");
      }
    })
  );
});
