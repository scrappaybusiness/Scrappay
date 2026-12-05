/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/11.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.0.0/firebase-messaging-compat.js');

(function initScrapPayMessagingSW() {
  try {
    const params = new URL(self.location.href).searchParams;
    const apiKey = params.get('apiKey');
    const authDomain = params.get('authDomain');
    const projectId = params.get('projectId');
    const storageBucket = params.get('storageBucket');
    const messagingSenderId = params.get('messagingSenderId');
    const appId = params.get('appId');

    if (!apiKey || !projectId || !messagingSenderId || !appId) {
      return;
    }

    firebase.initializeApp({
      apiKey,
      authDomain,
      projectId,
      storageBucket,
      messagingSenderId,
      appId
    });

    const messaging = firebase.messaging();
    messaging.onBackgroundMessage((payload) => {
      const notification = payload.notification || {};
      const title = notification.title || 'Scrap Pay Notification';
      const options = {
        body: notification.body || 'You have an update on Scrap Pay.',
        icon: './assets/aistudio/Code_Generated_Image_447ccb2d.png',
        data: payload.data || {}
      };
      self.registration.showNotification(title, options);
    });
  } catch (err) {
    // Graceful no-op if SW registered without Firebase query config
    console.warn('[ScrapPay FCM SW] Init skipped:', err);
  }
})();

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
      if (clientsArr && clientsArr.length > 0) {
        return clientsArr[0].focus();
      }
      return self.clients.openWindow('./');
    })
  );
});
