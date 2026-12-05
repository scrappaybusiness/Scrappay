import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  query,
  where,
  runTransaction
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, auth, functions } from '../firebase';
import { stripUndefined } from './firestoreService';
import type { FirebaseUser, PickupBooking } from '../App';
import type {
  ServiceArea,
  ExtendedPickupStatus,
  AssignmentHistoryEntry,
  RejectionHistoryEntry,
  InAppNotification,
  CollectorProfile
} from '../types/assignment';
import {
  DEFAULT_JAMUI_SERVICE_AREAS,
  JAMUI_CENTER_COORDS,
  resolveHybridAreaSelection
} from '../utils/geoPolygon';

export { JAMUI_CENTER_COORDS };

/**
 * In-memory fallback cache if offline or initializing
 */
let cachedAreas: ServiceArea[] = [...DEFAULT_JAMUI_SERVICE_AREAS];

/**
 * Fetches all service areas from Firestore /serviceAreas.
 * If empty, automatically seeds the Jamui clean service areas.
 */
export async function getServiceAreas(): Promise<ServiceArea[]> {
  try {
    const colRef = collection(db, 'serviceAreas');
    const snapshot = await getDocs(colRef);

    if (snapshot.empty) {
      // Check if user previously modified or deleted areas locally
      const wasInitialized = typeof window !== 'undefined' && localStorage.getItem('scrappay_service_areas_initialized');
      if (wasInitialized) {
        const localSaved = localStorage.getItem('scrappay_custom_service_areas');
        if (localSaved) {
          try {
            cachedAreas = JSON.parse(localSaved);
            return cachedAreas;
          } catch {}
        }
      }

      console.info('[Jamui Assignment] No service areas in Firestore. Seeding clean Jamui defaults...');
      for (const area of DEFAULT_JAMUI_SERVICE_AREAS) {
        try {
          await setDoc(doc(db, 'serviceAreas', area.id), {
            ...area,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          });
        } catch {}
      }
      cachedAreas = [...DEFAULT_JAMUI_SERVICE_AREAS];
      if (typeof window !== 'undefined') {
        localStorage.setItem('scrappay_service_areas_initialized', 'true');
        localStorage.setItem('scrappay_custom_service_areas', JSON.stringify(cachedAreas));
      }
      return cachedAreas;
    }

    const areas: ServiceArea[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as ServiceArea;
      areas.push({
        ...data,
        id: docSnap.id
      });
    });

    cachedAreas = areas;
    if (typeof window !== 'undefined') {
      localStorage.setItem('scrappay_service_areas_initialized', 'true');
      localStorage.setItem('scrappay_custom_service_areas', JSON.stringify(areas));
    }
    return areas;
  } catch (error) {
    console.warn('[Jamui Assignment] Could not fetch serviceAreas from Firestore, using cached/local:', error);
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('scrappay_custom_service_areas');
      if (saved) {
        try {
          cachedAreas = JSON.parse(saved);
          return cachedAreas;
        } catch {}
      }
    }
    return cachedAreas;
  }
}

/**
 * Saves or updates a service area in Firestore & local persistence
 */
export async function saveServiceArea(area: ServiceArea): Promise<void> {
  const areaId = area.id || `area_${Date.now()}`;
  const now = new Date().toISOString();
  const payload: ServiceArea = {
    ...area,
    id: areaId,
    updatedAt: now,
    createdAt: area.createdAt || now
  };

  // Update in-memory cache and localStorage
  const idx = cachedAreas.findIndex(a => a.id === areaId);
  if (idx >= 0) {
    cachedAreas[idx] = payload;
  } else {
    cachedAreas.push(payload);
  }
  if (typeof window !== 'undefined') {
    localStorage.setItem('scrappay_custom_service_areas', JSON.stringify(cachedAreas));
    localStorage.setItem('scrappay_service_areas_initialized', 'true');
  }

  if (auth.currentUser) {
    try {
      await httpsCallable(functions, 'adminSaveServiceArea')({ area: payload });
      return;
    } catch (cfErr: any) {
      if (String(cfErr?.message || '').includes('permission-denied') || String(cfErr?.code || '').includes('permission-denied')) {
        throw cfErr;
      }
    }
  }

  try {
    await setDoc(doc(db, 'serviceAreas', areaId), payload, { merge: true });
  } catch (error) {
    console.warn('Firestore setDoc warning (saved locally):', error);
  }
}

/**
 * Deletes a service area from Firestore and local cache
 */
export async function deleteServiceArea(areaId: string): Promise<void> {
  // 1. Immediately remove from local memory cache so UI updates instantly
  cachedAreas = cachedAreas.filter(a => a.id !== areaId);

  // 2. Remove from localStorage
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('scrappay_custom_service_areas', JSON.stringify(cachedAreas));
      localStorage.setItem('scrappay_service_areas_initialized', 'true');
    } catch (e) {
      console.warn('Failed to update localStorage after delete:', e);
    }
  }

  if (auth.currentUser) {
    try {
      await httpsCallable(functions, 'adminDeleteServiceArea')({ areaId });
      return;
    } catch (cfErr: any) {
      if (String(cfErr?.message || '').includes('permission-denied') || String(cfErr?.code || '').includes('permission-denied')) {
        throw cfErr;
      }
    }
  }

  // 3. Delete from Firestore
  try {
    await deleteDoc(doc(db, 'serviceAreas', areaId));
  } catch (error) {
    console.warn('[ServiceArea] Firestore deleteDoc note (already removed from local state):', error);
  }
}

/**
 * Fetches real registered / onboarded collectors from Firestore & local storage.
 * Strictly no fake mock names!
 */
export async function getRegisteredPickers(): Promise<CollectorProfile[]> {
  const pickersMap = new Map<string, CollectorProfile>();

  // 1. Check local storage for onboarded collectors
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('scrappay_onboarded_pickers');
      if (saved) {
        const list = JSON.parse(saved) as CollectorProfile[];
        list.forEach(p => {
          if (p && p.uid) pickersMap.set(p.uid, p);
        });
      }
    } catch (err) {
      console.warn('Error reading local onboarded pickers:', err);
    }
  }

  // 2. Fetch from Firestore users collection
  try {
    const q = query(collection(db, 'users'), where('role', '==', 'picker'));
    const snapshot = await getDocs(q);
    snapshot.forEach(docSnap => {
      const data = docSnap.data();
      const uid = docSnap.id;
      const code = data.pickerCode || pickersMap.get(uid)?.pickerCode || 'PB-PENDING';
      pickersMap.set(uid, {
        uid,
        name: data.displayName || data.name || 'Registered Collector',
        email: data.email || pickersMap.get(uid)?.email || '',
        phone: data.phone || data.phoneNumber || '+91 9262200000',
        assignedAreaId: data.assignedAreaId || pickersMap.get(uid)?.assignedAreaId,
        assignedAreaName: data.assignedAreaName || pickersMap.get(uid)?.assignedAreaName,
        defaultArea: data.defaultArea || data.assignedAreaName || data.assignedArea || 'General Area',
        city: data.city || 'Jamui',
        state: data.state || 'Bihar',
        pickerCode: code,
        isActive: data.isActive !== false,
        isOnDuty: data.isOnDuty !== false,
        vehicle: data.pickerVehicle || data.vehicle || 'auto',
        vehicleNumber: data.vehicleNumber,
        scaleCertified: data.scaleCertified ?? true,
        capacityKg: data.capacityKg || 350,
        fcmTokens: data.fcmTokens || []
      });
    });
  } catch (err) {
    console.warn('Could not query Firestore for collectors, using stored collectors:', err);
  }

  return Array.from(pickersMap.values());
}

/**
 * Saves or assigns a collector to Firestore /users, updates assigned ServiceArea, and local storage
 */
export async function savePickerCollector(collector: CollectorProfile): Promise<void> {
  const now = new Date().toISOString();

  // If a user with this email already exists in Firestore, link to their existing UID
  if (collector.email && collector.email.trim().length > 0) {
    try {
      const cleanEmail = collector.email.trim().toLowerCase();
      const qEmail = query(collection(db, 'users'), where('email', '==', cleanEmail));
      const snap = await getDocs(qEmail);
      if (!snap.empty) {
        collector.uid = snap.docs[0].id;
      }
    } catch (e) {
      console.warn('Could not check user by email in Firestore:', e);
    }
  }

  // 1. Update localStorage
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('scrappay_onboarded_pickers');
      const list = saved ? JSON.parse(saved) : [];
      const idx = list.findIndex((p: any) => p.uid === collector.uid);
      if (idx >= 0) {
        list[idx] = collector;
      } else {
        list.unshift(collector);
      }
      localStorage.setItem('scrappay_onboarded_pickers', JSON.stringify(list));
    } catch (e) {
      console.warn('Failed to save collector to localStorage:', e);
    }
  }

  // 2. Route through audited backend Cloud Function when online & authenticated
  if (auth.currentUser) {
    try {
      await httpsCallable(functions, 'adminManagePickerAccount')(collector);
      if (collector.assignedAreaId && collector.assignedAreaId !== 'floating') {
        const idx = cachedAreas.findIndex(a => a.id === collector.assignedAreaId);
        if (idx >= 0) {
          cachedAreas[idx] = {
            ...cachedAreas[idx],
            assignedPickerUid: collector.uid,
            assignedPickerName: collector.name,
            assignedPickerCode: collector.pickerCode,
            assignedPickerPhone: collector.phone,
            updatedAt: now
          };
        }
      }
      return;
    } catch (cfErr: any) {
      if (String(cfErr?.message || '').includes('permission-denied') || String(cfErr?.code || '').includes('permission-denied')) {
        throw cfErr;
      }
    }
  }

  // Fallback direct write (subject to Firestore Picker Dept rules)
  try {
    await setDoc(
      doc(db, 'users', collector.uid),
      {
        uid: collector.uid,
        displayName: collector.name,
        name: collector.name,
        email: collector.email?.trim().toLowerCase() || '',
        phone: collector.phone,
        role: 'picker',
        pickerCode: collector.pickerCode,
        pickerVehicle: collector.vehicle,
        vehicleNumber: collector.vehicleNumber || null,
        assignedAreaId: collector.assignedAreaId || null,
        assignedAreaName: collector.assignedAreaName || collector.defaultArea || null,
        defaultArea: collector.defaultArea || collector.assignedAreaName || 'General Area',
        city: collector.city,
        state: collector.state,
        scaleCertified: collector.scaleCertified ?? true,
        capacityKg: collector.capacityKg || 350,
        isActive: collector.isActive,
        isOnDuty: collector.isOnDuty,
        status: collector.isActive ? 'active' : 'inactive',
        updatedAt: now,
        createdAt: collector.createdAt || now
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Could not save collector to Firestore users doc:', err);
  }

  // 3. If an area was assigned, automatically update the ServiceArea document
  if (collector.assignedAreaId && collector.assignedAreaId !== 'floating') {
    try {
      const areaRef = doc(db, 'serviceAreas', collector.assignedAreaId);
      const areaPayload = {
        assignedPickerUid: collector.uid,
        assignedPickerName: collector.name,
        assignedPickerCode: collector.pickerCode,
        assignedPickerPhone: collector.phone,
        updatedAt: now
      };
      await setDoc(areaRef, areaPayload, { merge: true });

      // Update in-memory cachedAreas
      const idx = cachedAreas.findIndex(a => a.id === collector.assignedAreaId);
      if (idx >= 0) {
        cachedAreas[idx] = {
          ...cachedAreas[idx],
          ...areaPayload
        };
      }
    } catch (err) {
      console.warn('Could not auto-link serviceArea to collector in Firestore:', err);
    }
  }
}

/**
 * Assigns or reassigns a collector to a service area (or unassigns if areaId is null)
 */
export async function assignCollectorToServiceArea(
  collector: CollectorProfile,
  targetArea: ServiceArea | null
): Promise<void> {
  const updatedCollector: CollectorProfile = {
    ...collector,
    assignedAreaId: targetArea ? targetArea.id : undefined,
    assignedAreaName: targetArea ? targetArea.areaName : 'Floating / Reserve Fleet',
    defaultArea: targetArea ? targetArea.areaName : 'Floating / Reserve Fleet',
    city: targetArea ? targetArea.city : collector.city,
    state: targetArea ? targetArea.state : collector.state,
    updatedAt: new Date().toISOString()
  };

  await savePickerCollector(updatedCollector);

  // If a target area was selected, update its primary picker
  if (targetArea) {
    await saveServiceArea({
      ...targetArea,
      assignedPickerUid: collector.uid,
      assignedPickerName: collector.name,
      assignedPickerCode: collector.pickerCode,
      assignedPickerPhone: collector.phone,
      updatedAt: new Date().toISOString()
    });
  }
}

/**
 * Deletes a collector from local storage and Firestore
 */
export async function deletePickerCollector(collectorUid: string): Promise<void> {
  // 1. LocalStorage
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('scrappay_onboarded_pickers');
      if (saved) {
        const list = JSON.parse(saved);
        const filtered = list.filter((p: any) => p.uid !== collectorUid);
        localStorage.setItem('scrappay_onboarded_pickers', JSON.stringify(filtered));
      }
    } catch (e) {
      console.warn('Failed to remove collector from localStorage:', e);
    }
  }

  // 2. Firestore
  try {
    await deleteDoc(doc(db, 'users', collectorUid));
  } catch (err) {
    console.warn('Firestore delete user note:', err);
  }
}

/**
 * Dynamically tracked allocated picker codes to guarantee non-repetition
 */
const KNOWN_ALLOCATED_PICKER_CODES = new Set<string>();

let hasCheckedDbCodes = false;

/**
 * Generates a guaranteed unique code for a Picker Boy (format: PB-XXXXX).
 * Must not be repeated across any collector in the system.
 */
export async function generateUniquePickerCode(additionalCodes: string[] = []): Promise<string> {
  const allocated = new Set<string>(KNOWN_ALLOCATED_PICKER_CODES);
  additionalCodes.forEach(c => c && allocated.add(c.trim().toUpperCase()));

  if (!hasCheckedDbCodes) {
    try {
      const usersSnap = await getDocs(collection(db, 'users'));
      usersSnap.forEach(d => {
        const data = d.data();
        if (data.pickerCode) {
          allocated.add(String(data.pickerCode).trim().toUpperCase());
          KNOWN_ALLOCATED_PICKER_CODES.add(String(data.pickerCode).trim().toUpperCase());
        }
      });
      hasCheckedDbCodes = true;
    } catch {
      // Offline, test environment or rules-restricted: rely on allocated set
      hasCheckedDbCodes = true;
    }
  }

  // Generate guaranteed unique 5-digit code
  let candidate = '';
  let attempts = 0;
  while (attempts < 1000) {
    attempts++;
    const randomNum = Math.floor(10000 + Math.random() * 90000);
    candidate = `PB-${randomNum}`;
    if (!allocated.has(candidate)) {
      allocated.add(candidate);
      KNOWN_ALLOCATED_PICKER_CODES.add(candidate);
      return candidate;
    }
  }

  // Fallback with timestamp suffix if range exhausted
  candidate = `PB-${Date.now().toString().slice(-5)}`;
  KNOWN_ALLOCATED_PICKER_CODES.add(candidate);
  return candidate;
}

/**
 * Checks if a proposed Picker Code is unique (not repeated)
 */
export async function isPickerCodeUnique(code: string, excludeUid?: string): Promise<boolean> {
  if (!code || code.trim().length === 0) return false;
  const cleanCode = code.trim().toUpperCase();

  try {
    const q = query(collection(db, 'users'), where('pickerCode', '==', cleanCode));
    const snap = await getDocs(q);
    if (snap.empty) return true;
    if (excludeUid && snap.size === 1 && snap.docs[0].id === excludeUid) {
      return true;
    }
    return false;
  } catch {
    // If offline check in-memory
    return !KNOWN_ALLOCATED_PICKER_CODES.has(cleanCode);
  }
}

/**
 * Ensures a picker has a unique non-repeating code and updates their Firestore record
 */
export async function ensurePickerUniqueCode(user: Partial<FirebaseUser> & { uid: string }): Promise<string> {
  if (user.pickerCode && user.pickerCode.trim().length > 0) {
    KNOWN_ALLOCATED_PICKER_CODES.add(user.pickerCode.trim().toUpperCase());
    return user.pickerCode.trim().toUpperCase();
  }

  const newCode = await generateUniquePickerCode();
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      pickerCode: newCode,
      updatedAt: new Date().toISOString()
    });
  } catch (err) {
    console.warn(`[PickerCode] Could not update user ${user.uid} with code ${newCode}:`, err);
  }
  return newCode;
}

/**
 * Fetches user profile for Picker availability checks (Firestore + local onboarded fallback)
 */
export async function getPickerUser(pickerUid: string): Promise<Partial<FirebaseUser> | null> {
  try {
    const userSnap = await getDoc(doc(db, 'users', pickerUid));
    if (userSnap.exists()) {
      return userSnap.data() as Partial<FirebaseUser>;
    }
  } catch {
    // Fall back to local registry if offline
  }

  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('scrappay_onboarded_pickers');
      if (saved) {
        const list = JSON.parse(saved) as CollectorProfile[];
        const found = list.find((p) => p.uid === pickerUid);
        if (found) {
          return {
            uid: found.uid,
            displayName: found.name,
            email: found.email,
            phone: found.phone,
            pickerCode: found.pickerCode,
            isActive: found.isActive,
            isOnDuty: found.isOnDuty
          };
        }
      }
    } catch {
      // ignore local parse errors
    }
  }
  return null;
}

/**
 * Persists a Picker Boy's On/Off Duty status to Firestore & local registry
 */
export async function syncPickerDutyStatus(pickerUid: string, isOnDuty: boolean): Promise<void> {
  if (!pickerUid) return;
  const now = new Date().toISOString();

  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('scrappay_onboarded_pickers');
      if (saved) {
        const list = JSON.parse(saved) as CollectorProfile[];
        const updated = list.map((p) =>
          p.uid === pickerUid ? { ...p, isOnDuty, updatedAt: now } : p
        );
        localStorage.setItem('scrappay_onboarded_pickers', JSON.stringify(updated));
      }
    } catch {
      // ignore localStorage errors
    }
  }

  try {
    await setDoc(
      doc(db, 'users', pickerUid),
      {
        isOnDuty,
        updatedAt: now
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Could not sync picker duty status to Firestore:', err);
  }
}

/**
 * Creates an in-app notification for a picker, customer, or admin.
 * Writes both to /users/{recipientUid}/notifications (when user-scoped) and /notifications compat feed.
 */
export async function createInAppNotification(notif: Omit<InAppNotification, 'id' | 'createdAt'>): Promise<void> {
  if (!auth.currentUser) return;
  try {
    const notifId = `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const payload = stripUndefined({
      ...notif,
      id: notifId,
      createdAt: new Date().toISOString()
    }) as InAppNotification;

    const writes: Promise<void>[] = [setDoc(doc(db, 'notifications', notifId), payload)];
    if (notif.recipientUid && notif.recipientUid !== 'admin' && notif.recipientUid !== 'customer') {
      writes.push(setDoc(doc(db, 'users', notif.recipientUid, 'notifications', notifId), payload));
    }
    await Promise.allSettled(writes);
  } catch (error) {
    console.warn('Could not write notification to Firestore:', error);
  }
}

/**
 * Core Hybrid Area Resolution and Automatic Picker Assignment
 * Evaluates polygon containment, customer manual selection, picker on-duty status,
 * and sets correct assignment status without trusting arbitrary client status.
 */
export async function processPickupAssignment(
  pickupData: Partial<PickupBooking>,
  customerUid: string,
  customerName: string,
  customerPhone: string
): Promise<{
  updatedBooking: Partial<PickupBooking>;
  assignmentMessage: string;
}> {
  const areas = await getServiceAreas();
  const coords = pickupData.gpsCoordinates || null;
  const userSelectedAreaId = pickupData.selectedAreaId || null;

  // 1. Resolve hybrid area matching
  const matchResult = resolveHybridAreaSelection(coords, userSelectedAreaId, areas);
  const now = new Date().toISOString();

  let finalStatus: ExtendedPickupStatus = 'pending';
  let assignedPickerUid: string | null = null;
  let assignedPickerName: string | null = null;
  let assignmentMessage = '';

  const initialHistory: AssignmentHistoryEntry[] = [];

  let targetArea: ServiceArea | undefined = matchResult.finalAreaId ? areas.find(a => a.id === matchResult.finalAreaId) : undefined;

  // 2. Check if admin review is required due to mismatch or outside all areas
  if (matchResult.requiresAdminReview || !matchResult.finalAreaId) {
    finalStatus = 'needs_area_review';
    assignmentMessage = matchResult.isMismatch
      ? `Area mismatch flagged: GPS indicates ${matchResult.detectedAreaName || 'unknown'} but ${matchResult.selectedAreaName} was selected. Queued for admin verification.`
      : 'Location is outside configured service boundaries. Sent to admin for manual dispatch review.';

    // Notify Admin of review requirement
    await createInAppNotification({
      recipientUid: 'admin',
      recipientRole: 'admin',
      title: 'Pickup Requires Area Review',
      body: `Pickup ${pickupData.id || ''} requires area review: ${matchResult.reviewReason || 'Area verification needed'}.`,
      pickupId: pickupData.id,
      type: 'area_review',
      read: false
    });
  } else {
    // 3. Find target service area and primary assigned picker
    if (targetArea && targetArea.assignedPickerUid) {
      // 4. Verify Picker Boy is Active and On-Duty
      const pickerProfile = await getPickerUser(targetArea.assignedPickerUid);

      const isActive = pickerProfile ? pickerProfile.isActive !== false : true;
      const isOnDuty = pickerProfile ? pickerProfile.isOnDuty === true : true; // default true if unconfigured

      if (isActive && isOnDuty) {
        // Successful automatic assignment
        finalStatus = 'assigned';
        assignedPickerUid = targetArea.assignedPickerUid;
        assignedPickerName = targetArea.assignedPickerName || pickerProfile?.displayName || 'Assigned Collector';
        assignmentMessage = `Automatically assigned to ${assignedPickerName} (${targetArea.areaName} Service Area).`;

        initialHistory.push({
          oldPickerUid: null,
          newPickerUid: assignedPickerUid,
          newPickerName: assignedPickerName,
          changedBy: 'system_auto_assignment',
          timestamp: now,
          reason: `Automatic assignment for ${targetArea.areaName} via ${matchResult.assignmentMethod}`
        });

        // Notify Assigned Picker Boy WITHOUT exposing exact street address or GPS coordinates pre-acceptance
        await createInAppNotification({
          recipientUid: assignedPickerUid,
          recipientRole: 'picker',
          title: 'New Scrap Pickup Request',
          body: `Pickup #${pickupData.id || ''} in ${targetArea.areaName} for ${customerName} (${pickupData.items || 'Scrap'}, Est. ${pickupData.estimatedWeight || 'TBD'}) • ${pickupData.date || ''} ${pickupData.slot || ''}. Tap Accept Order to unlock doorstep address.`,
          pickupId: pickupData.id,
          areaId: targetArea.id,
          type: 'pickup_assigned',
          metadata: {
            pickupId: pickupData.id || '',
            customerName,
            serviceArea: targetArea.areaName,
            date: pickupData.date || '',
            slot: pickupData.slot || '',
            items: pickupData.items || 'Scrap',
            estimatedWeight: pickupData.estimatedWeight || '',
            createdAt: now
          },
          read: false
        });
      } else {
        // Picker is off duty or inactive -> Reassignment Required
        finalStatus = 'reassignment_required';
        assignmentMessage = `Primary collector for ${targetArea.areaName} is currently off-duty. Order queued for admin reassignment.`;

        initialHistory.push({
          oldPickerUid: targetArea.assignedPickerUid,
          newPickerUid: null,
          changedBy: 'system_off_duty_check',
          timestamp: now,
          reason: `Primary collector ${targetArea.assignedPickerName} is off duty or inactive.`
        });

        // Notify Admin of reassignment need
        await createInAppNotification({
          recipientUid: 'admin',
          recipientRole: 'admin',
          title: '⚠️ Reassignment Required: Collector Off-Duty',
          body: `Primary collector for ${targetArea.areaName} is off-duty. Pickup ${pickupData.id} needs reassignment.`,
          pickupId: pickupData.id,
          type: 'reassignment_required',
          read: false
        });
      }
    } else {
      // Area has no configured picker boy
      finalStatus = 'needs_area_review';
      assignmentMessage = `Service area ${targetArea?.areaName || 'selected'} has no assigned collector. Queued for admin dispatch.`;
    }
  }

  const assignedPickerCodeValue =
    assignedPickerUid && targetArea?.assignedPickerCode ? targetArea.assignedPickerCode : null;

  const redactedHint =
    matchResult.finalAreaName ||
    matchResult.selectedAreaName ||
    matchResult.detectedAreaName ||
    pickupData.redactedLocationHint ||
    'Assigned Service Zone';

  const updatedBooking: Partial<PickupBooking> = {
    customerUid,
    customerName,
    customerPhone,
    redactedLocationHint: redactedHint,
    detectedAreaId: matchResult.detectedAreaId,
    detectedAreaName: matchResult.detectedAreaName,
    selectedAreaId: matchResult.selectedAreaId,
    selectedAreaName: matchResult.selectedAreaName,
    finalAreaId: matchResult.finalAreaId,
    finalAreaName: matchResult.finalAreaName,
    assignedPickerUid,
    assignedPickerName,
    assignedPickerCode: assignedPickerCodeValue,
    assignmentMethod: matchResult.assignmentMethod,
    status: finalStatus,
    assignmentHistory: initialHistory,
    rejectionHistory: [],
    scheduledAt: pickupData.scheduledAt || now,
    updatedAt: now,
    createdAt: pickupData.createdAt || now
  };

  return { updatedBooking, assignmentMessage };
}

/**
 * Picker Boy Action: Atomically accept an assigned pickup (locks competing acceptances)
 */
export async function acceptAssignedPickup(
  pickupId: string,
  pickerUid: string,
  pickerName: string
): Promise<void> {
  const pickupRef = doc(db, 'pickups', pickupId);
  const now = new Date().toISOString();

  const customerUid = await runTransaction(db, async (tx) => {
    const snap = await tx.get(pickupRef);
    if (!snap.exists()) {
      throw new Error('Pickup request not found.');
    }
    const data = snap.data();
    if (data.assignedPickerUid && data.assignedPickerUid !== pickerUid) {
      throw new Error('Pickup is assigned to another Picker Boy.');
    }
    if (data.acceptedByUid && data.acceptedByUid !== pickerUid) {
      throw new Error('Another Picker Boy already accepted this order.');
    }
    if (!['assigned', 'pending', 'Scheduled', 'needs_area_review', 'reassignment_required'].includes(data.status)) {
      throw new Error(`Cannot accept pickup in current status: ${data.status}`);
    }

    tx.update(pickupRef, {
      status: 'accepted',
      assignedPickerUid: pickerUid,
      assignedPickerName: pickerName,
      acceptedByUid: pickerUid,
      acceptedAt: now,
      updatedAt: now
    });
    return (data.customerUid || data.userId || '') as string;
  });

  if (customerUid) {
    await createInAppNotification({
      recipientUid: customerUid,
      recipientRole: 'customer',
      title: 'Collector Accepted Your Pickup',
      body: `${pickerName} has accepted your scrap collection request #${pickupId} and is preparing to navigate.`,
      pickupId,
      type: 'pickup_accepted',
      read: false
    });
  }
}

/**
 * Picker Boy Action: Reject an assigned pickup
 * Triggers admin reassignment workflow
 */
export async function rejectAssignedPickup(
  pickupId: string,
  pickerUid: string,
  pickerName: string,
  reason: string
): Promise<void> {
  const pickupRef = doc(db, 'pickups', pickupId);
  const snap = await getDoc(pickupRef);
  const now = new Date().toISOString();

  const currentData = snap.exists() ? snap.data() : {};
  const currentRejections = currentData.rejectionHistory || [];

  const newRejection: RejectionHistoryEntry = {
    pickerUid,
    pickerName,
    reason: reason || 'Not specified by collector',
    timestamp: now
  };

  await updateDoc(pickupRef, {
    status: 'reassignment_required',
    assignedPickerUid: null,
    assignedPickerName: null,
    rejectionReason: reason,
    rejectionHistory: [...currentRejections, newRejection],
    updatedAt: now
  });

  // Alert admin for immediate reassignment
  await createInAppNotification({
    recipientUid: 'admin',
    recipientRole: 'admin',
    title: '🚨 Pickup Rejected: Reassignment Needed',
    body: `${pickerName} rejected pickup ${pickupId} (Reason: ${reason || 'Unavailable'}). Please reassign.`,
    pickupId,
    type: 'pickup_rejected',
    read: false
  });
}

/**
 * Admin Action: Manually reassign a pickup to another eligible Picker Boy
 */
export async function adminReassignPickup(
  pickupId: string,
  newPickerUid: string,
  newPickerName: string,
  adminUid: string,
  adminName: string,
  reason?: string
): Promise<void> {
  if (auth.currentUser) {
    try {
      await httpsCallable(functions, 'adminReassignPickup')({
        pickupId,
        newPickerUid,
        newPickerName,
        reason
      });
      return;
    } catch (cfErr: any) {
      if (String(cfErr?.message || '').includes('permission-denied') || String(cfErr?.code || '').includes('permission-denied')) {
        throw cfErr;
      }
    }
  }

  const pickupRef = doc(db, 'pickups', pickupId);
  const snap = await getDoc(pickupRef);
  const now = new Date().toISOString();

  const currentData = snap.exists() ? snap.data() : {};
  const oldPickerUid = currentData.assignedPickerUid || null;
  const oldPickerName = currentData.assignedPickerName || null;
  const currentHistory = currentData.assignmentHistory || [];

  const historyEntry: AssignmentHistoryEntry = {
    oldPickerUid,
    oldPickerName,
    newPickerUid,
    newPickerName,
    changedBy: adminUid,
    changedByName: adminName,
    timestamp: now,
    reason: reason || 'Manual Admin Reassignment'
  };

  await updateDoc(pickupRef, {
    assignedPickerUid: newPickerUid,
    assignedPickerName: newPickerName,
    status: 'assigned',
    assignmentMethod: 'admin_manual',
    assignmentHistory: [...currentHistory, historyEntry],
    updatedAt: now
  });

  // Notify new collector
  await createInAppNotification({
    recipientUid: newPickerUid,
    recipientRole: 'picker',
    title: '📦 Pickup Reassigned to You',
    body: `Admin ${adminName} has assigned pickup ${pickupId} to you. Please review and accept.`,
    pickupId,
    type: 'pickup_assigned',
    read: false
  });
}

/**
 * Fetch all pickups assigned to a specific Picker Boy
 */
export async function getPickerAssignedPickups(pickerUid: string): Promise<PickupBooking[]> {
  try {
    const q = query(
      collection(db, 'pickups'),
      where('assignedPickerUid', '==', pickerUid)
    );
    const snap = await getDocs(q);
    const list: PickupBooking[] = [];
    snap.forEach((d) => {
      list.push({ ...d.data(), id: d.id } as PickupBooking);
    });
    return list;
  } catch (err) {
    console.warn('Error fetching picker pickups:', err);
    return [];
  }
}

/**
 * Fetch all pickups for Admin Dashboard
 */
export async function getAllPickupsForAdmin(): Promise<PickupBooking[]> {
  try {
    const snap = await getDocs(collection(db, 'pickups'));
    const list: PickupBooking[] = [];
    snap.forEach((d) => {
      list.push({ ...d.data(), id: d.id } as PickupBooking);
    });
    return list;
  } catch (err) {
    console.warn('Error fetching admin pickups:', err);
    return [];
  }
}
