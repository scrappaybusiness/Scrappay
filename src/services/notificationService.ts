import {
  collection,
  doc,
  setDoc,
  updateDoc,
  query,
  where,
  onSnapshot
} from 'firebase/firestore';
import { getToken, onMessage } from 'firebase/messaging';
import {
  db,
  auth,
  firebaseConfig,
  FIREBASE_VAPID_KEY,
  getMessagingInstance
} from '../firebase';
import type { InAppNotification } from '../types/assignment';
import { OperationType, handleFirestoreError } from './firestoreService';

/**
 * Registers Firebase Cloud Messaging service worker and persists FCM token
 * under /users/{uid}/fcmTokens/{tokenId} + /users/{uid}.fcmTokens.
 */
export async function registerFcmForUser(uid: string): Promise<{
  registered: boolean;
  reason?: string;
}> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    return { registered: false, reason: 'auth_required' };
  }
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return { registered: false, reason: 'browser_unsupported' };
  }

  try {
    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();

    if (permission !== 'granted') {
      return { registered: false, reason: 'permission_denied' };
    }

    const messaging = await getMessagingInstance();
    if (!messaging) {
      return { registered: false, reason: 'messaging_unsupported' };
    }

    if (!FIREBASE_VAPID_KEY) {
      return { registered: false, reason: 'missing_vapid_key' };
    }

    const swParams = new URLSearchParams({
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      projectId: firebaseConfig.projectId,
      storageBucket: firebaseConfig.storageBucket,
      messagingSenderId: firebaseConfig.messagingSenderId,
      appId: firebaseConfig.appId
    });

    const basePrefix = ((import.meta as any).env?.BASE_URL || '/').replace(/\/+$/, '');
    const registration = await navigator.serviceWorker.register(
      `${basePrefix}/firebase-messaging-sw.js?${swParams.toString()}`
    );

    const token = await getToken(messaging, {
      vapidKey: FIREBASE_VAPID_KEY,
      serviceWorkerRegistration: registration
    });

    if (!token) {
      return { registered: false, reason: 'no_token' };
    }

    const tokenId = token.slice(-24).replace(/[^a-zA-Z0-9_-]/g, '_');
    await setDoc(
      doc(db, 'users', uid, 'fcmTokens', tokenId),
      {
        token,
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );

    return { registered: true };
  } catch (err) {
    console.warn('[FCM Registration Note]', err);
    return { registered: false, reason: err instanceof Error ? err.message : 'fcm_error' };
  }
}

/**
 * Listens for foreground FCM push messages while the app tab is active.
 */
export function listenForegroundFcmMessages(
  onReceive: (payload: { title: string; body: string; data?: Record<string, string> }) => void
): () => void {
  let active = true;
  let unsubFn: (() => void) | null = null;

  getMessagingInstance().then((messaging) => {
    if (!active || !messaging) return;
    unsubFn = onMessage(messaging, (payload) => {
      onReceive({
        title: payload.notification?.title || 'Scrap Pay Alert',
        body: payload.notification?.body || '',
        data: (payload.data as Record<string, string>) || {}
      });
    });
  });

  return () => {
    active = false;
    if (unsubFn) unsubFn();
  };
}

/**
 * Subscribes in real time to user-scoped notifications (/users/{uid}/notifications)
 * merged with /notifications?recipientUid==uid so notifications from both sources stay synced.
 */
export function subscribeUserNotifications(
  uid: string,
  onChange: (notifications: InAppNotification[]) => void
): () => void {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    onChange([]);
    return () => {};
  }

  const mapById = new Map<string, InAppNotification>();
  const emit = () => {
    const list = Array.from(mapById.values()).sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
    onChange(list);
  };

  const unsubUserSubcol = onSnapshot(
    collection(db, 'users', uid, 'notifications'),
    (snap) => {
      snap.forEach((docSnap) => {
        const d = docSnap.data() as InAppNotification;
        mapById.set(docSnap.id, { ...d, id: docSnap.id });
      });
      emit();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/notifications`)
  );

  const unsubGlobalFeed = onSnapshot(
    query(collection(db, 'notifications'), where('recipientUid', '==', uid)),
    (snap) => {
      snap.forEach((docSnap) => {
        const d = docSnap.data() as InAppNotification;
        if (!mapById.has(docSnap.id)) {
          mapById.set(docSnap.id, { ...d, id: docSnap.id });
        }
      });
      emit();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
  );

  return () => {
    unsubUserSubcol();
    unsubGlobalFeed();
  };
}

/**
 * Marks an in-app notification as READ ONLY (never accepts or alters pickup assignment).
 */
export async function markNotificationAsRead(uid: string, notificationId: string): Promise<void> {
  if (!uid || !notificationId || !auth.currentUser) return;
  const nowIso = new Date().toISOString();
  await Promise.allSettled([
    updateDoc(doc(db, 'users', uid, 'notifications', notificationId), {
      read: true,
      readAt: nowIso
    }),
    updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
      readAt: nowIso
    })
  ]);
}
