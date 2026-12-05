import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAnalytics, isSupported, Analytics } from 'firebase/analytics';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
  multiFactor,
  TotpMultiFactorGenerator,
  getMultiFactorResolver,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  getIdTokenResult,
  sendEmailVerification,
  User as FirebaseSDKUser
} from 'firebase/auth';
import type { TotpSecret, MultiFactorResolver } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getFunctions } from 'firebase/functions';
import { getMessaging, isSupported as isMessagingSupported, Messaging } from 'firebase/messaging';
import firebaseConfig from '../firebase-applet-config.json';

// Initialize Firebase App targeting SCRAPPAY project (scrappay-de66e)
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Initialize Firebase Analytics (safe for browser environments)
let analytics: Analytics | null = null;
if (typeof window !== 'undefined') {
  isSupported().then((supported) => {
    if (supported) {
      analytics = getAnalytics(app);
    }
  }).catch(() => {
    // Fallback if analytics not supported or blocked
  });
}

// Initialize Firebase Auth
export const auth = getAuth(app);

export function createGoogleAuthProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

export const googleProvider = createGoogleAuthProvider();

export const WORKSPACE_GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.send'] as const;

// In-memory only OAuth access token cache (never persisted to localStorage/sessionStorage)
let cachedGmailAccessToken: string | null = null;
let cachedGmailAccessEmail: string | null = null;

if (typeof window !== 'undefined') {
  onAuthStateChanged(auth, (user) => {
    if (!user || (cachedGmailAccessEmail && user.email?.toLowerCase() !== cachedGmailAccessEmail.toLowerCase())) {
      cachedGmailAccessToken = null;
      cachedGmailAccessEmail = null;
    }
  });
}

export function getCachedGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export function clearCachedGmailAccessToken(): void {
  cachedGmailAccessToken = null;
  cachedGmailAccessEmail = null;
}

/**
 * Obtains a Google OAuth access token authorized to send email from the signed-in user's own Gmail.
 * Must be triggered directly from an explicit user click.
 */
export async function requestGmailSendToken(loginHintEmail?: string): Promise<string> {
  const current = auth.currentUser;
  const targetEmail = (loginHintEmail || current?.email || '').trim().toLowerCase();
  if (
    cachedGmailAccessToken &&
    (!targetEmail || cachedGmailAccessEmail === targetEmail)
  ) {
    return cachedGmailAccessToken;
  }

  const gmailProvider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_GMAIL_SCOPES) {
    gmailProvider.addScope(scope);
  }
  gmailProvider.setCustomParameters({
    prompt: 'consent select_account',
    ...(targetEmail ? { login_hint: targetEmail } : {})
  });

  const hasGoogleLinked = Boolean(current?.providerData?.some((p) => p.providerId === 'google.com'));
  const result =
    current && hasGoogleLinked
      ? await reauthenticateWithPopup(current, gmailProvider)
      : await signInWithPopup(auth, gmailProvider);

  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;
  if (!accessToken) {
    throw new Error('Could not obtain Gmail send authorization from Google. Please try again and allow email sending.');
  }

  cachedGmailAccessToken = accessToken;
  cachedGmailAccessEmail = (result.user?.email || targetEmail || '').toLowerCase() || null;
  return accessToken;
}

const configuredDatabaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;
export const db = (configuredDatabaseId && configuredDatabaseId !== '(default)')
  ? getFirestore(app, configuredDatabaseId)
  : getFirestore(app);

// Initialize Firebase Storage & Cloud Functions
export const storage = getStorage(app);
export const functions = getFunctions(app, 'us-central1');
export const FIREBASE_VAPID_KEY: string =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_FIREBASE_VAPID_KEY) || '';

let cachedMessaging: Messaging | null = null;

export async function getMessagingInstance(): Promise<Messaging | null> {
  if (typeof window === 'undefined') return null;
  if (cachedMessaging) return cachedMessaging;
  try {
    const supported = await isMessagingSupported();
    if (!supported) return null;
    cachedMessaging = getMessaging(app);
    return cachedMessaging;
  } catch {
    return null;
  }
}

export {
  app,
  analytics,
  firebaseConfig,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
  multiFactor,
  TotpMultiFactorGenerator,
  getMultiFactorResolver,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  getIdTokenResult,
  sendEmailVerification
};
export type { FirebaseSDKUser, TotpSecret, MultiFactorResolver };

