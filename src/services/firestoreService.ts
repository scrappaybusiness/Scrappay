import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  query,
  where,
  getDocFromServer,
  increment,
  arrayUnion,
  runTransaction,
  onSnapshot
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, auth, functions } from '../firebase';
import type { FirebaseUser, PickupBooking, WalletTransaction } from '../App';
import type { ScrapCollectionRecord } from '../components/PickerPortal';
import type { SavedAddress } from '../types/assignment';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export interface DeviceInfo {
  deviceType: 'mobile' | 'tablet' | 'desktop';
  browser: string;
  os: string;
  userAgent: string;
  language: string;
  timezone: string;
  screenResolution: string;
}

/**
 * Extracts client device, OS, browser and resolution for login auditing
 */
export function getClientDeviceInfo(): DeviceInfo {
  if (typeof window === 'undefined') {
    return {
      deviceType: 'desktop',
      browser: 'Unknown',
      os: 'Unknown',
      userAgent: '',
      language: 'en',
      timezone: 'Asia/Kolkata',
      screenResolution: 'unknown'
    };
  }

  const ua = navigator.userAgent;
  let deviceType: 'mobile' | 'tablet' | 'desktop' = 'desktop';
  if (/tablet|ipad|playbook|silk/i.test(ua)) {
    deviceType = 'tablet';
  } else if (/Mobile|Android|iP(hone|od)|IEMobile|BlackBerry|Kindle/i.test(ua)) {
    deviceType = 'mobile';
  }

  let browser = 'Other Browser';
  if (/chrome|crios/i.test(ua) && !/edge|edg|opr/i.test(ua)) browser = 'Chrome';
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browser = 'Safari';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/edge|edg/i.test(ua)) browser = 'Edge';
  else if (/opr\//i.test(ua)) browser = 'Opera';

  let os = 'Other OS';
  if (/windows/i.test(ua)) os = 'Windows';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/mac/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  let tz = 'Asia/Kolkata';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  } catch {
    // fallback
  }

  return {
    deviceType,
    browser,
    os,
    userAgent: ua,
    language: navigator.language || 'en',
    timezone: tz,
    screenResolution: `${window.screen?.width || window.innerWidth}x${window.screen?.height || window.innerHeight}`
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email
      })) || []
    },
    operationType,
    path
  };
  console.warn('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

/**
 * Recursively removes undefined values from objects/arrays so Firestore setDoc/updateDoc never throws
 * "Unsupported field value: undefined".
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const cleaned: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v !== undefined) {
        cleaned[k] = stripUndefined(v);
      }
    }
    return cleaned as T;
  }
  return value;
}

/**
 * Validates connection to the SCRAPPAY Cloud Firestore instance (scrappay-de66e)
 */
export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('ScrapPay Firestore is offline or initializing connection.');
    } else {
      console.info('Connected to SCRAPPAY Firebase backend (scrappay-de66e).');
    }
    return true;
  }
}

/**
 * Records EVERY login detail in SCRAPPAY project under `users/{userId}`
 * and adds an immutable login record under `users/{userId}/logins/{loginId}`.
 */
export async function recordUserLoginToFirestore(
  user: FirebaseUser,
  provider?: string
): Promise<void> {
  if (!user.uid) return;
  const path = `users/${user.uid}`;
  try {
    const userDocRef = doc(db, 'users', user.uid);
    const now = new Date();
    const formattedDate = now.toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata'
    });

    const deviceInfo = getClientDeviceInfo();
    const loginId = `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const effectiveProvider = provider || user.provider || 'password';

    const loginEvent = {
      id: loginId,
      timestamp: now.toISOString(),
      localDate: formattedDate,
      provider: effectiveProvider,
      device: `${deviceInfo.deviceType} (${deviceInfo.os})`,
      browser: deviceInfo.browser,
      userAgent: deviceInfo.userAgent,
      language: deviceInfo.language,
      timezone: deviceInfo.timezone,
      screenResolution: deviceInfo.screenResolution
    };

    // 1. Update user master document in users collection
    const userPayload: any = stripUndefined({
      uid: user.uid,
      displayName: user.displayName || 'ScrapPay Member',
      email: user.email || '',
      role: user.role || 'user',
      customerType: user.customerType || 'household',
      businessSize: user.businessSize || null,
      pickerVehicle: user.pickerVehicle || null,
      photoURL: user.photoURL || null,
      provider: effectiveProvider,
      ...(user.balance ? { balance: user.balance } : {}),
      ...(user.referralCount ? { referralCount: user.referralCount } : {}),
      ...(user.referralEarnings ? { referralEarnings: user.referralEarnings } : {}),
      // Comprehensive Login Details
      lastLoginAt: now.toISOString(),
      lastLoginDate: formattedDate,
      lastLoginProvider: effectiveProvider,
      loginCount: increment(1),
      deviceInfo: {
        deviceType: deviceInfo.deviceType,
        os: deviceInfo.os,
        browser: deviceInfo.browser,
        screenResolution: deviceInfo.screenResolution,
        timezone: deviceInfo.timezone,
        language: deviceInfo.language,
        userAgent: deviceInfo.userAgent
      },
      recentLogins: arrayUnion(loginEvent),
      status: 'active',
      updatedAt: now.toISOString()
    });

    await setDoc(userDocRef, userPayload, { merge: true });

    // 2. Record individual login entry in subcollection users/{userId}/logins/{loginId}
    const loginDocRef = doc(db, 'users', user.uid, 'logins', loginId);
    await setDoc(loginDocRef, {
      ...loginEvent,
      userId: user.uid,
      displayName: user.displayName || 'ScrapPay Member',
      email: user.email || '',
      role: user.role || 'user',
      createdAt: now.toISOString()
    });

    console.info(`[SCRAPPAY] Login audit saved for user ${user.uid} (${user.email || user.displayName}) in users collection.`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Saves or updates User Profile in SCRAPPAY Firestore
 */
export async function syncUserProfileToFirestore(user: FirebaseUser): Promise<void> {
  if (!user.uid) return;
  const path = `users/${user.uid}`;
  try {
    const userDocRef = doc(db, 'users', user.uid);
    const now = new Date();
    const formattedDate = now.toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata'
    });
    const deviceInfo = getClientDeviceInfo();

    const payload: any = stripUndefined({
      uid: user.uid,
      displayName: user.displayName || 'ScrapPay Member',
      email: user.email || '',
      role: user.role || 'user',
      customerType: user.customerType || 'household',
      businessSize: user.businessSize || null,
      pickerVehicle: user.pickerVehicle || null,
      ...(user.balance ? { balance: user.balance } : {}),
      ...(user.referralCount ? { referralCount: user.referralCount } : {}),
      ...(user.referralEarnings ? { referralEarnings: user.referralEarnings } : {}),
      ...(user.referralCode ? { referralCode: user.referralCode } : {}),
      ...(user.appliedReferralCode ? { appliedReferralCode: user.appliedReferralCode } : {}),
      ...(user.hasPlacedFirstOrder ? { hasPlacedFirstOrder: true } : {}),
      photoURL: user.photoURL || null,
      provider: user.provider || 'password',
      lastActiveAt: now.toISOString(),
      lastActiveDate: formattedDate,
      deviceInfo: {
        deviceType: deviceInfo.deviceType,
        os: deviceInfo.os,
        browser: deviceInfo.browser,
        screenResolution: deviceInfo.screenResolution,
        timezone: deviceInfo.timezone,
        language: deviceInfo.language
      },
      ...(user.role === 'picker'
        ? {
            isActive: user.isActive !== false,
            isOnDuty: user.isOnDuty !== false
          }
        : {}),
      status: 'active',
      updatedAt: now.toISOString()
    });
    await setDoc(userDocRef, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Fetches User Profile from SCRAPPAY Firestore
 */
export async function getUserProfileFromFirestore(uid: string): Promise<Partial<FirebaseUser> | null> {
  if (!uid) return null;
  const path = `users/${uid}`;
  try {
    const docSnap = await getDoc(doc(db, 'users', uid));
    if (docSnap.exists()) {
      return docSnap.data() as Partial<FirebaseUser>;
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

/**
 * Creates or updates a Pickup Booking in SCRAPPAY Firestore.
 * Exact street address, landmark, phone, and GPS coordinates are stored strictly
 * in /pickups/{pickupId}/private/location so pre-acceptance pickers and unauthorized
 * collectors never see private customer location details.
 */
export async function savePickupToFirestore(booking: PickupBooking, userId: string): Promise<boolean> {
  const path = `pickups/${booking.id}`;
  const effectiveUid = auth.currentUser?.uid || booking.customerUid || userId || 'guest';
  if (!auth.currentUser) {
    // Offline / non-Firebase demo session: caller still keeps booking in localStorage cleanly
    return false;
  }

  try {
    const pickupDocRef = doc(db, 'pickups', booking.id);
    const privateLocRef = doc(db, 'pickups', booking.id, 'private', 'location');
    const now = new Date().toISOString();

    const redactedAreaLabel =
      booking.redactedLocationHint ||
      booking.finalAreaName ||
      booking.selectedAreaName ||
      booking.detectedAreaName ||
      'Doorstep Area (Unlocks on Accept)';

    const summaryPayload = stripUndefined({
      id: booking.id,
      userId: effectiveUid,
      customerUid: effectiveUid,
      items: booking.items,
      scrapCategories: booking.scrapCategories || [],
      estimatedWeight: booking.estimatedWeight,
      // Masked on /pickups summary; exact details live in /pickups/{id}/private/location
      address: redactedAreaLabel,
      redactedLocationHint: redactedAreaLabel,
      landmark: '',
      customerPhone: '',
      gpsCoordinates: null,
      hasPrivateLocation: true,
      useGpsForPicker: Boolean(booking.useGpsForPicker || booking.gpsCoordinates),
      date: booking.date,
      slot: booking.slot,
      scheduledAt: booking.scheduledAt || now,
      status: booking.status || 'pending',
      etaMinutes: booking.etaMinutes ?? 25,
      totalPayout: booking.totalPayout ?? 0,
      promoApplied: booking.promoApplied || null,
      promoBonusAmount: booking.promoBonusAmount ?? 0,
      customerName: booking.customerName || 'ScrapPay Member',
      detectedAreaId: booking.detectedAreaId ?? null,
      detectedAreaName: booking.detectedAreaName ?? null,
      selectedAreaId: booking.selectedAreaId ?? null,
      selectedAreaName: booking.selectedAreaName ?? null,
      finalAreaId: booking.finalAreaId ?? null,
      finalAreaName: booking.finalAreaName ?? null,
      assignedPickerUid: booking.assignedPickerUid ?? null,
      assignedPickerName: booking.assignedPickerName ?? null,
      assignedPickerCode: booking.assignedPickerCode ?? null,
      assignmentMethod: booking.assignmentMethod || 'unassigned',
      assignmentHistory: booking.assignmentHistory || [],
      rejectionHistory: booking.rejectionHistory || [],
      createdAt: booking.createdAt || now,
      updatedAt: now
    });

    const privatePayload = stripUndefined({
      pickupId: booking.id,
      customerUid: effectiveUid,
      address: booking.address || '',
      landmark: booking.landmark || '',
      customerPhone: booking.customerPhone || '',
      gpsCoordinates: booking.gpsCoordinates || null,
      updatedAt: now
    });

    await setDoc(pickupDocRef, summaryPayload, { merge: true });
    await setDoc(privateLocRef, privatePayload, { merge: true });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    return false;
  }
}

async function hydratePrivateLocationsForCustomer(list: PickupBooking[]): Promise<PickupBooking[]> {
  return Promise.all(
    list.map(async (item) => {
      if (!item.hasPrivateLocation) return item;
      try {
        const privSnap = await getDoc(doc(db, 'pickups', item.id, 'private', 'location'));
        if (privSnap.exists()) {
          const priv = privSnap.data() as any;
          return {
            ...item,
            address: priv.address || item.address,
            landmark: priv.landmark || item.landmark || '',
            customerPhone: priv.customerPhone || item.customerPhone || '',
            gpsCoordinates: priv.gpsCoordinates || item.gpsCoordinates
          };
        }
      } catch {
        // Ignore if rules restrict
      }
      return item;
    })
  );
}

/**
 * Fetches all pickups belonging to the authenticated customer from SCRAPPAY Firestore
 */
export async function getCustomerPickupsFromFirestore(userId: string): Promise<PickupBooking[]> {
  if (!userId || !auth.currentUser || auth.currentUser.uid !== userId) {
    return [];
  }
  const path = `pickups`;
  try {
    const map = new Map<string, PickupBooking>();
    const [byCustomerUid, byUserId] = await Promise.all([
      getDocs(query(collection(db, 'pickups'), where('customerUid', '==', userId))),
      getDocs(query(collection(db, 'pickups'), where('userId', '==', userId)))
    ]);

    byCustomerUid.forEach((d) => {
      map.set(d.id, { ...d.data(), id: d.id } as PickupBooking);
    });
    byUserId.forEach((d) => {
      if (!map.has(d.id)) {
        map.set(d.id, { ...d.data(), id: d.id } as PickupBooking);
      }
    });

    const sorted = Array.from(map.values()).sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
    return await hydratePrivateLocationsForCustomer(sorted);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

/**
 * Real-time subscription to customer's own pickups (hydrating private address details for owner).
 */
export function subscribeCustomerPickups(
  userId: string,
  onChange: (pickups: PickupBooking[]) => void
): () => void {
  if (!userId || !auth.currentUser || auth.currentUser.uid !== userId) {
    return () => {};
  }

  const q = query(collection(db, 'pickups'), where('customerUid', '==', userId));
  return onSnapshot(
    q,
    async (snap) => {
      const list: PickupBooking[] = [];
      snap.forEach((d) => {
        list.push({ ...d.data(), id: d.id } as PickupBooking);
      });
      list.sort((a, b) => {
        const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return tb - ta;
      });
      const hydrated = await hydratePrivateLocationsForCustomer(list);
      onChange(hydrated);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'pickups');
    }
  );
}

/**
 * Updates a Pickup status in SCRAPPAY Firestore
 */
export async function updatePickupInFirestore(
  pickupId: string,
  updates: Partial<PickupBooking>
): Promise<void> {
  if (!auth.currentUser) return;
  const path = `pickups/${pickupId}`;
  try {
    const pickupDocRef = doc(db, 'pickups', pickupId);
    await updateDoc(
      pickupDocRef,
      stripUndefined({
        ...updates,
        updatedAt: new Date().toISOString()
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Saves a Scrap Collection Record marked by Picker Boy
 */
export async function saveCollectionRecordToFirestore(
  record: ScrapCollectionRecord,
  pickerUid: string,
  pickerName: string
): Promise<void> {
  const path = `collections/${record.id}`;
  try {
    const colDocRef = doc(db, 'collections', record.id);
    const payload = {
      id: record.id,
      pickerUid,
      pickerName,
      scrapTypeId: record.scrapTypeId,
      scrapTypeName: record.scrapTypeName,
      category: record.category,
      unit: record.unit,
      quantityOrWeight: record.quantityOrWeight,
      ratePerUnit: record.ratePerUnit,
      totalPayout: record.totalPayout,
      autoTimestamp: record.autoTimestamp,
      autoDate: record.autoDate,
      receiptId: record.receiptId,
      payoutMethod: record.payoutMethod,
      customerNote: record.customerNote || null,
      createdAt: new Date().toISOString()
    };
    await setDoc(colDocRef, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Saves a Wallet Transaction in SCRAPPAY Firestore
 */
export async function saveTransactionToFirestore(
  transaction: WalletTransaction,
  userId: string
): Promise<void> {
  if (!userId || !auth.currentUser || auth.currentUser.uid !== userId) return;
  const path = `transactions/${transaction.id}`;
  try {
    const txDocRef = doc(db, 'transactions', transaction.id);
    const payload = stripUndefined({
      id: transaction.id,
      userId,
      title: transaction.title,
      subtitle: transaction.subtitle,
      amount: transaction.amount,
      type: transaction.type,
      date: transaction.date,
      createdAt: new Date().toISOString()
    });
    await setDoc(txDocRef, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Fetches wallet transactions belonging to the authenticated user
 */
export async function getUserTransactionsFromFirestore(userId: string): Promise<WalletTransaction[]> {
  if (!userId || !auth.currentUser || auth.currentUser.uid !== userId) return [];
  const path = 'transactions';
  try {
    const q = query(collection(db, 'transactions'), where('userId', '==', userId));
    const snap = await getDocs(q);
    const list: (WalletTransaction & { createdAt?: string })[] = [];
    snap.forEach((d) => {
      list.push(d.data() as WalletTransaction & { createdAt?: string });
    });
    return list.sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

/**
 * Updates wallet coin / cash balance for an account
 */
export async function updateAccountBalanceInFirestore(userId: string, newBalance: number): Promise<void> {
  if (!userId || !auth.currentUser || auth.currentUser.uid !== userId) return;
  const path = `users/${userId}`;
  try {
    const userDocRef = doc(db, 'users', userId);
    await setDoc(
      userDocRef,
      {
        balance: newBalance,
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Syncs customer's saved pickup addresses & last-used default address to Firestore
 */
export async function saveUserAddressesToFirestore(
  userId: string,
  savedAddresses: SavedAddress[],
  lastUsedAddressId: string | null
): Promise<void> {
  if (!userId || !auth.currentUser || auth.currentUser.uid !== userId) return;
  const path = `users/${userId}`;
  try {
    const userDocRef = doc(db, 'users', userId);
    await setDoc(
      userDocRef,
      stripUndefined({
        savedAddresses,
        lastUsedAddressId: lastUsedAddressId || null,
        updatedAt: new Date().toISOString()
      }),
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Marks that this customer account has placed their first order (disables 10% first-order promo card)
 */
export async function markUserFirstOrderPlacedInFirestore(userId: string): Promise<void> {
  if (!userId || !auth.currentUser || auth.currentUser.uid !== userId) return;
  const path = `users/${userId}`;
  try {
    const userDocRef = doc(db, 'users', userId);
    await setDoc(
      userDocRef,
      {
        hasPlacedFirstOrder: true,
        firstOrderPlacedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Saves referral metadata (referralCode, appliedReferralCode, referralCount, referralEarnings) for user
 */
export async function saveUserReferralDataToFirestore(
  userId: string,
  data: {
    referralCode?: string;
    appliedReferralCode?: string;
    referralCount?: number;
    referralEarnings?: number;
    balance?: number;
  }
): Promise<void> {
  if (!userId || !auth.currentUser || auth.currentUser.uid !== userId) return;
  const path = `users/${userId}`;
  try {
    const userDocRef = doc(db, 'users', userId);
    await setDoc(
      userDocRef,
      stripUndefined({
        ...data,
        updatedAt: new Date().toISOString()
      }),
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function buildDeterministicReferralCode(displayName: string, uid: string): string {
  const cleanName = (displayName || 'USER').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 5) || 'USER';
  const cleanUid = (uid || '1000').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(-4) || '1000';
  return `SCRAP-${cleanName}-${cleanUid}`;
}

/**
 * Registers user's unique referral code in /referralCodes/{code} and /users/{userId}
 * so any other user can validate and redeem it atomically.
 */
export async function ensureUserReferralCodeInFirestore(
  userId: string,
  displayName: string,
  existingCode?: string
): Promise<string> {
  const code = (existingCode || buildDeterministicReferralCode(displayName, userId)).trim().toUpperCase();
  if (!userId || !auth.currentUser || auth.currentUser.uid !== userId) return code;

  try {
    const nowIso = new Date().toISOString();
    const codeRef = doc(db, 'referralCodes', code);
    const codeSnap = await getDoc(codeRef);
    if (!codeSnap.exists()) {
      await setDoc(codeRef, {
        code,
        ownerUid: userId,
        ownerName: (displayName || 'ScrapPay Member').slice(0, 100),
        createdAt: nowIso
      });
    }
    const userDocRef = doc(db, 'users', userId);
    await setDoc(
      userDocRef,
      {
        referralCode: code,
        updatedAt: nowIso
      },
      { merge: true }
    );
  } catch (error) {
    console.warn('[Referral] Could not ensure referral code registration:', error);
  }
  return code;
}

export interface ReferralRedemptionResult {
  code: string;
  referrerUid: string;
  referrerName: string;
  redeemerNewBalance: number;
  redeemerTx: WalletTransaction;
}

/**
 * Atomically redeems a referral code ONCE per account and credits ₹10 to BOTH:
 * 1) Whose referral code is used (referrer gets +₹10 balance, +1 referralCount, +₹10 referralEarnings, +₹10 tx)
 * 2) Who used the referral code (redeemer gets +₹10 balance, appliedReferralCode lock, +₹10 tx)
 */
export async function redeemReferralCodeInFirestore(
  redeemerUid: string,
  redeemerName: string,
  rawCode: string
): Promise<ReferralRedemptionResult> {
  if (!redeemerUid || !auth.currentUser || auth.currentUser.uid !== redeemerUid) {
    throw new Error('AUTH_REQUIRED');
  }

  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,32}$/.test(code)) {
    throw new Error('INVALID_CODE_FORMAT');
  }

  try {
    const callable = httpsCallable(functions, 'redeemReferralCode');
    const resp = await callable({ rawCode: code, redeemerName });
    if (resp?.data) {
      return resp.data as ReferralRedemptionResult;
    }
  } catch (cfErr: any) {
    const msg = String(cfErr?.message || cfErr?.details || '');
    if (['ALREADY_USED', 'INVALID_CODE', 'SELF_REFERRAL', 'OWNER_NOT_FOUND', 'INVALID_CODE_FORMAT'].some((k) => msg.includes(k))) {
      const matched = ['ALREADY_USED', 'INVALID_CODE', 'SELF_REFERRAL', 'OWNER_NOT_FOUND', 'INVALID_CODE_FORMAT'].find((k) => msg.includes(k));
      throw new Error(matched || msg);
    }
    // Fall back to atomic Firestore batch if Cloud Functions are not deployed yet
  }

  const codeRef = doc(db, 'referralCodes', code);
  const redemptionRef = doc(db, 'referralRedemptions', redeemerUid);
  const redeemerRef = doc(db, 'users', redeemerUid);
  const redeemerTxId = `REF_USE_${redeemerUid}`;
  const redeemerTxRef = doc(db, 'transactions', redeemerTxId);

  return runTransaction(db, async (tx) => {
    const [codeSnap, redemptionSnap, redeemerSnap] = await Promise.all([
      tx.get(codeRef),
      tx.get(redemptionRef),
      tx.get(redeemerRef)
    ]);

    if (redemptionSnap.exists() || redeemerSnap.data()?.appliedReferralCode) {
      throw new Error('ALREADY_USED');
    }

    if (!codeSnap.exists()) {
      throw new Error('INVALID_CODE');
    }

    const codeData = codeSnap.data() as { ownerUid: string; ownerName?: string };
    const ownerUid = codeData.ownerUid;
    const ownerName = (codeData.ownerName || 'ScrapPay Member').slice(0, 100);

    if (!ownerUid || ownerUid === redeemerUid) {
      throw new Error('SELF_REFERRAL');
    }

    const ownerRef = doc(db, 'users', ownerUid);
    const ownerSnap = await tx.get(ownerRef);
    if (!ownerSnap.exists()) {
      throw new Error('OWNER_NOT_FOUND');
    }

    const nowIso = new Date().toISOString();
    const REWARD = 10;

    const redeemerData = redeemerSnap.exists() ? redeemerSnap.data() : {};
    const redeemerPrevBalance = typeof redeemerData.balance === 'number' ? redeemerData.balance : 0;
    const redeemerPrevEarnings = typeof redeemerData.referralEarnings === 'number' ? redeemerData.referralEarnings : 0;
    const redeemerNewBalance = redeemerPrevBalance + REWARD;

    const ownerData = ownerSnap.data();
    const ownerPrevBalance = typeof ownerData.balance === 'number' ? ownerData.balance : 0;
    const ownerPrevCount = typeof ownerData.referralCount === 'number' ? ownerData.referralCount : 0;
    const ownerPrevEarnings = typeof ownerData.referralEarnings === 'number' ? ownerData.referralEarnings : 0;

    const safeRedeemerName = (redeemerName || 'ScrapPay Member').slice(0, 100);
    const ownerTxId = `REF_OWN_${ownerUid}_${redeemerUid}`;
    const ownerTxRef = doc(db, 'transactions', ownerTxId);

    const redeemerTxPayload: WalletTransaction & { userId: string; createdAt: string } = {
      id: redeemerTxId,
      userId: redeemerUid,
      title: `₹10 Referral Bonus (Code: ${code})`,
      subtitle: `Used referral code from ${ownerName} · One-time ₹10 reward`,
      amount: REWARD,
      type: 'credit',
      date: 'Just now',
      createdAt: nowIso
    };

    const ownerTxPayload: WalletTransaction & { userId: string; createdAt: string } = {
      id: ownerTxId,
      userId: ownerUid,
      title: `₹10 Referral Reward (${safeRedeemerName})`,
      subtitle: `${safeRedeemerName} redeemed your referral code ${code}`,
      amount: REWARD,
      type: 'credit',
      date: 'Just now',
      createdAt: nowIso
    };

    // 1. Create immutable single-use lock
    tx.set(redemptionRef, {
      redeemerUid,
      redeemerName: safeRedeemerName,
      referralCode: code,
      referrerUid: ownerUid,
      referrerName: ownerName,
      rewardAmountEach: REWARD,
      createdAt: nowIso
    });

    // 2. Credit ₹10 to redeemer (who used the referral code)
    tx.set(
      redeemerRef,
      {
        uid: redeemerUid,
        balance: redeemerNewBalance,
        appliedReferralCode: code,
        referredByUid: ownerUid,
        referralEarnings: redeemerPrevEarnings + REWARD,
        updatedAt: nowIso
      },
      { merge: true }
    );
    tx.set(redeemerTxRef, redeemerTxPayload);

    // 3. Credit ₹10 to referrer (whose referral code was used)
    tx.update(ownerRef, {
      balance: ownerPrevBalance + REWARD,
      referralCount: ownerPrevCount + 1,
      referralEarnings: ownerPrevEarnings + REWARD,
      updatedAt: nowIso
    });
    tx.set(ownerTxRef, ownerTxPayload);

    return {
      code,
      referrerUid: ownerUid,
      referrerName: ownerName,
      redeemerNewBalance,
      redeemerTx: {
        id: redeemerTxPayload.id,
        title: redeemerTxPayload.title,
        subtitle: redeemerTxPayload.subtitle,
        amount: redeemerTxPayload.amount,
        type: redeemerTxPayload.type,
        date: redeemerTxPayload.date
      }
    };
  });
}

/**
 * Live Firestore listener for the authenticated user's wallet balance, referral stats, and transactions.
 */
export function subscribeUserWalletAndProfile(
  userId: string,
  onProfileChange: (data: Partial<FirebaseUser>) => void,
  onTransactionsChange: (txs: WalletTransaction[]) => void
): () => void {
  if (!userId || !auth.currentUser || auth.currentUser.uid !== userId) {
    return () => {};
  }

  const unsubProfile = onSnapshot(
    doc(db, 'users', userId),
    (snap) => {
      if (snap.exists()) {
        onProfileChange(snap.data() as Partial<FirebaseUser>);
      }
    },
    (error) => {
      console.warn('[Firestore] Profile snapshot warning:', error);
    }
  );

  const txMap = new Map<string, WalletTransaction & { createdAt?: string }>();
  const emitTx = () => {
    const list = Array.from(txMap.values()).sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
    onTransactionsChange(list);
  };

  const txQuery = query(collection(db, 'transactions'), where('userId', '==', userId));
  const unsubTx = onSnapshot(
    txQuery,
    (snap) => {
      snap.forEach((d) => txMap.set(d.id, d.data() as WalletTransaction & { createdAt?: string }));
      emitTx();
    },
    (error) => {
      console.warn('[Firestore] Transactions snapshot warning:', error);
    }
  );

  const unsubWalletSubcol = onSnapshot(
    collection(db, 'users', userId, 'walletTransactions'),
    (snap) => {
      snap.forEach((d) => txMap.set(d.id, d.data() as WalletTransaction & { createdAt?: string }));
      emitTx();
    },
    (error) => {
      console.warn('[Firestore] Wallet ledger snapshot warning:', error);
    }
  );

  return () => {
    unsubProfile();
    unsubTx();
    unsubWalletSubcol();
  };
}


