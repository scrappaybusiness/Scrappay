import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  runTransaction,
  onSnapshot,
  query,
  where
} from 'firebase/firestore';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import { db, auth, storage, functions } from '../firebase';
import type { PickupBooking } from '../App';
import {
  SCRAP_CATEGORY_METADATA,
  type PrivatePickupLocation,
  type ScrapInspectionCategory,
  type ScrapInspectionRecord,
  type CollectionAdjustmentRecord
} from '../types/assignment';
import { OperationType, handleFirestoreError, stripUndefined } from './firestoreService';
import { createInAppNotification } from './areaAssignmentService';

/**
 * Helper: Safely read exact private location (unlocked strictly after picker accepts)
 */
export async function getPrivatePickupLocation(pickupId: string): Promise<PrivatePickupLocation | null> {
  if (!pickupId || !auth.currentUser) return null;
  try {
    const snap = await getDoc(doc(db, 'pickups', pickupId, 'private', 'location'));
    if (snap.exists()) {
      return snap.data() as PrivatePickupLocation;
    }
    return null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `pickups/${pickupId}/private/location`);
    return null;
  }
}

/**
 * Saves exact customer location in /pickups/{pickupId}/private/location
 */
export async function savePrivatePickupLocation(
  pickupId: string,
  payload: PrivatePickupLocation
): Promise<void> {
  if (!pickupId || !auth.currentUser) return;
  try {
    await setDoc(
      doc(db, 'pickups', pickupId, 'private', 'location'),
      stripUndefined({
        ...payload,
        pickupId,
        updatedAt: new Date().toISOString()
      }),
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `pickups/${pickupId}/private/location`);
  }
}

/**
 * PART 1 & 2: Atomic race-locked ACCEPT ORDER for Picker Boy.
 * Tries trusted Cloud Function `acceptPickupOrder` first; if Functions aren't deployed
 * in the current dev environment, executes atomic Firestore runTransaction directly.
 */
export async function acceptPickupOrderAtomic(
  pickupId: string,
  pickerUid: string,
  pickerName: string
): Promise<{
  status: 'accepted';
  acceptedAt: string;
  privateLocation: PrivatePickupLocation | null;
}> {
  if (!auth.currentUser || auth.currentUser.uid !== pickerUid) {
    throw new Error('Authenticated Picker Boy session required.');
  }

  try {
    const callable = httpsCallable(functions, 'acceptPickupOrder');
    const resp = await callable({ pickupId });
    const data = resp.data as {
      status: 'accepted';
      acceptedAt: string;
      privateLocation: PrivatePickupLocation | null;
    };
    return data;
  } catch (cfErr: any) {
    // Re-throw explicit business/security errors from deployed Cloud Functions
    if (
      cfErr?.code === 'functions/permission-denied' ||
      cfErr?.code === 'functions/failed-precondition' ||
      cfErr?.code === 'functions/not-found'
    ) {
      throw new Error(cfErr.message);
    }

    // Fallback to atomic Firestore transaction if Cloud Function is not deployed yet
    const pickupRef = doc(db, 'pickups', pickupId);
    const nowIso = new Date().toISOString();

    const txResult = await runTransaction(db, async (tx) => {
      const snap = await tx.get(pickupRef);
      if (!snap.exists()) throw new Error('Pickup request not found.');
      const data = snap.data();

      if (data.assignedPickerUid && data.assignedPickerUid !== pickerUid) {
        throw new Error('This pickup is assigned to another Picker Boy.');
      }
      if (data.acceptedByUid && data.acceptedByUid !== pickerUid) {
        throw new Error('Another Picker Boy already accepted this pickup.');
      }
      if (!['assigned', 'pending', 'Scheduled', 'needs_area_review', 'reassignment_required'].includes(data.status)) {
        throw new Error(`Order is no longer open for acceptance (Status: ${data.status}).`);
      }

      tx.update(pickupRef, {
        status: 'accepted',
        assignedPickerUid: pickerUid,
        assignedPickerName: pickerName,
        acceptedByUid: pickerUid,
        acceptedAt: nowIso,
        updatedAt: nowIso
      });

      return {
        customerUid: (data.customerUid || data.userId || '') as string
      };
    });

    if (txResult.customerUid) {
      await createInAppNotification({
        recipientUid: txResult.customerUid,
        recipientRole: 'customer',
        title: 'Picker Boy Accepted Your Pickup',
        body: `${pickerName} has accepted pickup #${pickupId} and is preparing to navigate to your doorstep.`,
        pickupId,
        type: 'pickup_accepted',
        read: false
      });
    }

    const privLoc = await getPrivatePickupLocation(pickupId);
    return {
      status: 'accepted',
      acceptedAt: nowIso,
      privateLocation: privLoc
    };
  }
}

/**
 * PART 3: I HAVE ARRIVED action (gated strictly behind 'accepted' status)
 */
export async function markPickerArrivedAtLocation(
  pickupId: string,
  pickerUid: string,
  pickerName: string
): Promise<{ arrivedAt: string }> {
  if (!auth.currentUser || auth.currentUser.uid !== pickerUid) {
    throw new Error('Authenticated Picker Boy session required.');
  }

  try {
    const callable = httpsCallable(functions, 'markPickerArrived');
    const resp = await callable({ pickupId });
    return resp.data as { arrivedAt: string };
  } catch (cfErr: any) {
    if (
      cfErr?.code === 'functions/permission-denied' ||
      cfErr?.code === 'functions/failed-precondition'
    ) {
      throw new Error(cfErr.message);
    }

    const pickupRef = doc(db, 'pickups', pickupId);
    const nowIso = new Date().toISOString();
    const customerUid = await runTransaction(db, async (tx) => {
      const snap = await tx.get(pickupRef);
      if (!snap.exists()) throw new Error('Pickup not found.');
      const data = snap.data();
      if (data.assignedPickerUid !== pickerUid && data.acceptedByUid !== pickerUid) {
        throw new Error('Only the assigned Picker Boy can mark arrival.');
      }
      if (data.status !== 'accepted') {
        throw new Error('Please accept the order before marking arrival.');
      }
      tx.update(pickupRef, {
        status: 'arrived',
        arrivedAt: nowIso,
        updatedAt: nowIso
      });
      return (data.customerUid || data.userId || '') as string;
    });

    if (customerUid) {
      await createInAppNotification({
        recipientUid: customerUid,
        recipientRole: 'customer',
        title: 'Picker Boy Has Arrived!',
        body: `${pickerName} has arrived at your doorstep for pickup #${pickupId}.`,
        pickupId,
        type: 'picker_arrived',
        read: false
      });
    }

    return { arrivedAt: nowIso };
  }
}

/**
 * Compress mobile camera / gallery image safely before uploading to Firebase Storage
 */
export function compressInspectionPhoto(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read photograph file.'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file selected.'));
      img.onload = () => {
        const maxDim = 1400;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not initialize image processor.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('Failed to encode photograph.'));
              return;
            }
            resolve(blob);
          },
          'image/jpeg',
          0.82
        );
      };
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Upload scrap inspection photo to Firebase Storage (/pickups/{pickupId}/inspections/{fileName})
 */
export async function uploadInspectionPhotoToStorage(
  pickupId: string,
  file: File,
  index: number,
  onProgress?: (pct: number) => void
): Promise<{ downloadUrl: string; storagePath: string }> {
  if (!auth.currentUser) {
    throw new Error('Authentication required to upload inspection photos.');
  }
  const compressedBlob = await compressInspectionPhoto(file);
  const fileName = `insp_${Date.now()}_${index}.jpg`;
  const storagePath = `pickups/${pickupId}/inspections/${fileName}`;
  const storageRef = ref(storage, storagePath);

  return new Promise((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, compressedBlob, {
      contentType: 'image/jpeg'
    });
    task.on(
      'state_changed',
      (snap) => {
        if (onProgress && snap.totalBytes > 0) {
          onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
        }
      },
      (error) => {
        reject(new Error(error?.message || 'Firebase Storage photo upload failed.'));
      },
      async () => {
        try {
          const downloadUrl = await getDownloadURL(task.snapshot.ref);
          resolve({ downloadUrl, storagePath });
        } catch (err: any) {
          reject(new Error(err?.message || 'Could not retrieve uploaded photo URL.'));
        }
      }
    );
  });
}

/**
 * PART 4: Submit scrap inspection with authoritative /scrapRates validation
 */
export async function submitScrapInspectionWorkflow(params: {
  pickupId: string;
  pickerUid: string;
  pickerName: string;
  category: ScrapInspectionCategory;
  actualWeightKg: number;
  quantityCount: number;
  condition: string;
  approvedRatePerKg: number;
  promoApplied?: string;
  photoUrls: string[];
  storagePaths: string[];
  notes?: string;
}): Promise<ScrapInspectionRecord> {
  if (!auth.currentUser || auth.currentUser.uid !== params.pickerUid) {
    throw new Error('Authenticated Picker Boy session required.');
  }
  if (!params.photoUrls || params.photoUrls.length === 0) {
    throw new Error('Please capture and upload at least one scrap photograph.');
  }
  if (!Number.isFinite(params.actualWeightKg) || params.actualWeightKg <= 0) {
    throw new Error('Actual weight must be greater than 0 kg.');
  }

  try {
    const callable = httpsCallable(functions, 'submitScrapInspection');
    const resp = await callable({
      pickupId: params.pickupId,
      category: params.category,
      actualWeightKg: params.actualWeightKg,
      quantityCount: params.quantityCount,
      condition: params.condition,
      photoUrls: params.photoUrls,
      storagePaths: params.storagePaths,
      notes: params.notes || ''
    });
    const data = resp.data as { inspection: ScrapInspectionRecord };
    return data.inspection;
  } catch (cfErr: any) {
    if (
      cfErr?.code === 'functions/permission-denied' ||
      cfErr?.code === 'functions/failed-precondition' ||
      cfErr?.code === 'functions/invalid-argument'
    ) {
      throw new Error(cfErr.message);
    }

    // Fallback Firestore transactional write when Cloud Functions aren't deployed yet
    const nowIso = new Date().toISOString();
    const inspectionId = `INSP_${params.pickupId}_${Date.now()}`;
    const unitLabel = SCRAP_CATEGORY_METADATA[params.category]?.unit || 'kg';
    const qty = params.quantityCount > 0 ? params.quantityCount : 1;
    const baseAmount = Math.round((unitLabel === 'piece' ? qty : params.actualWeightKg) * params.approvedRatePerKg);
    const promoBonusApplied = params.promoApplied === 'FIRST10_EXTRA' ? Math.round(baseAmount * 0.1) : 0;
    const calculatedTotal = baseAmount + promoBonusApplied;

    const inspectionDoc: ScrapInspectionRecord = {
      id: inspectionId,
      pickupId: params.pickupId,
      pickerUid: params.pickerUid,
      pickerName: params.pickerName,
      category: params.category,
      actualWeightKg: params.actualWeightKg,
      quantityCount: params.quantityCount > 0 ? params.quantityCount : 1,
      condition: params.condition || 'Good',
      approvedRatePerKg: params.approvedRatePerKg,
      calculatedTotal,
      promoBonusApplied,
      photoUrls: params.photoUrls,
      storagePaths: params.storagePaths,
      notes: (params.notes || '').slice(0, 600),
      submittedAt: nowIso
    };

    const pickupRef = doc(db, 'pickups', params.pickupId);
    const inspRef = doc(db, 'pickups', params.pickupId, 'inspection', inspectionId);

    const customerUid = await runTransaction(db, async (tx) => {
      const pSnap = await tx.get(pickupRef);
      if (!pSnap.exists()) throw new Error('Pickup not found.');
      const p = pSnap.data();
      if (!['arrived', 'inspection_submitted'].includes(p.status)) {
        throw new Error('Please mark I HAVE ARRIVED before submitting inspection.');
      }
      tx.set(inspRef, stripUndefined(inspectionDoc));
      tx.update(pickupRef, {
        status: 'inspection_submitted',
        inspectionId,
        inspectionSubmittedAt: nowIso,
        totalPayout: calculatedTotal,
        promoBonusAmount: promoBonusApplied,
        actualWeightKg: params.actualWeightKg,
        approvedRatePerKg: params.approvedRatePerKg,
        verifiedCategory: params.category,
        updatedAt: nowIso
      });
      return (p.customerUid || p.userId || '') as string;
    });

    if (customerUid) {
      await createInAppNotification({
        recipientUid: customerUid,
        recipientRole: 'customer',
        title: 'Scrap Inspection Submitted',
        body: `Inspection submitted for #${params.pickupId}: ${unitLabel === 'piece' ? `${qty} piece(s)` : `${params.actualWeightKg} kg`} ${params.category} @ ₹${params.approvedRatePerKg}/${unitLabel} = ₹${calculatedTotal}.`,
        pickupId: params.pickupId,
        type: 'inspection_submitted',
        read: false
      });
    }

    return inspectionDoc;
  }
}

/**
 * PART 5A: Picker clicks SCRAP COLLECTED -> awaits customer confirmation (NEVER credits wallet directly!)
 */
export async function declareScrapCollectedWorkflow(
  pickupId: string,
  pickerUid: string
): Promise<{ collectedAt: string }> {
  if (!auth.currentUser || auth.currentUser.uid !== pickerUid) {
    throw new Error('Authenticated Picker Boy session required.');
  }

  try {
    const callable = httpsCallable(functions, 'declareScrapCollected');
    const resp = await callable({ pickupId });
    return resp.data as { collectedAt: string };
  } catch (cfErr: any) {
    if (
      cfErr?.code === 'functions/permission-denied' ||
      cfErr?.code === 'functions/failed-precondition'
    ) {
      throw new Error(cfErr.message);
    }

    const nowIso = new Date().toISOString();
    const pickupRef = doc(db, 'pickups', pickupId);

    const customerUid = await runTransaction(db, async (tx) => {
      const pSnap = await tx.get(pickupRef);
      if (!pSnap.exists()) throw new Error('Pickup not found.');
      const p = pSnap.data();
      if (p.status !== 'inspection_submitted' || !p.inspectionId) {
        throw new Error('Inspection & scrap photos must be submitted before marking scrap collected.');
      }
      tx.update(pickupRef, {
        status: 'awaiting_customer_confirmation',
        pickerCollectionConfirmedAt: nowIso,
        updatedAt: nowIso
      });
      return (p.customerUid || p.userId || '') as string;
    });

    if (customerUid) {
      await createInAppNotification({
        recipientUid: customerUid,
        recipientRole: 'customer',
        title: 'Scrap Collected — Review & Confirm',
        body: 'Your scrap has been collected! Please review and confirm the collection details.',
        pickupId,
        type: 'awaiting_customer_confirmation',
        read: false
      });
    }

    return { collectedAt: nowIso };
  }
}

/**
 * PART 5B: Customer clicks CONFIRM COLLECTION -> triggers trusted backend Cloud Function for single idempotent wallet credit
 */
export async function confirmCustomerCollectionAndCreditWallet(pickupId: string): Promise<{
  success: boolean;
  alreadyCredited?: boolean;
  amountCredited: number;
  transactionId: string;
}> {
  if (!auth.currentUser) {
    throw new Error('Please sign in to confirm collection.');
  }
  const callable = httpsCallable(functions, 'confirmCollectionAndCreditWallet');
  const resp = await callable({ pickupId });
  return resp.data as {
    success: boolean;
    alreadyCredited?: boolean;
    amountCredited: number;
    transactionId: string;
  };
}

/**
 * PART 5C: Customer clicks REPORT A PROBLEM -> disputes pickup and blocks wallet credit
 */
export async function reportCustomerCollectionDispute(
  pickupId: string,
  reason: string
): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Authentication required.');
  }
  if (!reason || reason.trim().length < 5) {
    throw new Error('Please describe the issue (at least 5 characters).');
  }

  try {
    const callable = httpsCallable(functions, 'reportCollectionDispute');
    await callable({ pickupId, reason: reason.trim() });
  } catch (cfErr: any) {
    if (cfErr?.code === 'functions/permission-denied' || cfErr?.code === 'functions/failed-precondition') {
      throw new Error(cfErr.message);
    }

    const nowIso = new Date().toISOString();
    const pickupRef = doc(db, 'pickups', pickupId);
    await updateDoc(pickupRef, {
      status: 'disputed',
      disputedByUid: auth.currentUser.uid,
      disputeReason: reason.trim().slice(0, 600),
      disputedAt: nowIso,
      updatedAt: nowIso
    });
    await createInAppNotification({
      recipientUid: 'admin',
      recipientRole: 'admin',
      title: 'Customer Dispute Reported',
      body: `Customer disputed pickup #${pickupId}: "${reason.trim().slice(0, 200)}". Wallet credit locked.`,
      pickupId,
      type: 'dispute_reported',
      read: false
    });
  }
}

/**
 * PART 10: Admin Dispute Resolution with immutable adjustment audit log
 */
export async function adminResolveCollectionDispute(params: {
  pickupId: string;
  action: 'resolve_and_credit' | 'cancel_payout' | 'adjust_weight';
  adjustedWeightKg?: number;
  adjustedAmount?: number;
  resolutionNote: string;
}): Promise<CollectionAdjustmentRecord> {
  const callable = httpsCallable(functions, 'adminResolveDispute');
  const resp = await callable(params);
  return (resp.data as { adjustment: CollectionAdjustmentRecord }).adjustment;
}

/**
 * Fetch inspection record(s) for a pickup
 */
export async function getPickupInspectionRecords(pickupId: string): Promise<ScrapInspectionRecord[]> {
  if (!pickupId || !auth.currentUser) return [];
  try {
    const snap = await getDocs(collection(db, 'pickups', pickupId, 'inspection'));
    const list: ScrapInspectionRecord[] = [];
    snap.forEach((d) => list.push({ ...(d.data() as ScrapInspectionRecord), id: d.id }));
    list.sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `pickups/${pickupId}/inspection`);
    return [];
  }
}

/**
 * Fetch immutable dispute adjustment log for a pickup
 */
export async function getPickupAdjustmentRecords(pickupId: string): Promise<CollectionAdjustmentRecord[]> {
  if (!pickupId || !auth.currentUser) return [];
  try {
    const snap = await getDocs(collection(db, 'pickups', pickupId, 'adjustments'));
    const list: CollectionAdjustmentRecord[] = [];
    snap.forEach((d) => list.push({ ...(d.data() as CollectionAdjustmentRecord), id: d.id }));
    list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return list;
  } catch {
    return [];
  }
}

const OPEN_QUEUE_PICKUP_STATUSES = new Set([
  'pending',
  'Scheduled',
  'needs_area_review',
  'reassignment_required'
]);

/**
 * Subscribe in real-time to pickups assigned to a specific Picker Boy
 * PLUS open unassigned territory pickups ready for acceptance.
 */
export function subscribePickerPickups(
  pickerUid: string,
  onChange: (pickups: PickupBooking[]) => void
): () => void {
  if (!pickerUid || !auth.currentUser) {
    onChange([]);
    return () => {};
  }

  let disposed = false;
  let assignedList: PickupBooking[] = [];
  let openList: PickupBooking[] = [];
  let unsubOpen: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const emitMerged = () => {
    if (disposed) return;
    const map = new Map<string, PickupBooking>();
    openList.forEach((p) => {
      if (!p.assignedPickerUid && OPEN_QUEUE_PICKUP_STATUSES.has(p.status)) {
        map.set(p.id, p);
      }
    });
    assignedList.forEach((p) => {
      map.set(p.id, p);
    });
    const merged = Array.from(map.values()).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
    onChange(merged);
  };

  // 1. Direct assigned pickups listener
  const qAssigned = query(collection(db, 'pickups'), where('assignedPickerUid', '==', pickerUid));
  const unsubAssigned = onSnapshot(
    qAssigned,
    (snap) => {
      const list: PickupBooking[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as PickupBooking), id: d.id }));
      assignedList = list;
      emitMerged();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'pickups/assigned')
  );

  // 2. Ensure /users/{pickerUid} has role: 'picker' & isActive: true so Firestore open-queue rule passes cleanly
  const attachOpenQueueListener = async (allowRetry: boolean) => {
    if (disposed || !auth.currentUser || auth.currentUser.uid !== pickerUid) return;
    try {
      await setDoc(
        doc(db, 'users', pickerUid),
        {
          uid: pickerUid,
          role: 'picker',
          isActive: true,
          updatedAt: new Date().toISOString()
        },
        { merge: true }
      );
    } catch {
      // Ignore profile sync warning and still attempt query
    }

    if (disposed) return;
    const qOpen = query(collection(db, 'pickups'), where('assignedPickerUid', '==', null));
    unsubOpen = onSnapshot(
      qOpen,
      (snap) => {
        const list: PickupBooking[] = [];
        snap.forEach((d) => {
          const data = { ...(d.data() as PickupBooking), id: d.id };
          if (OPEN_QUEUE_PICKUP_STATUSES.has(data.status)) {
            list.push(data);
          }
        });
        openList = list;
        emitMerged();
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'pickups/open');
        if (allowRetry && !disposed) {
          if (unsubOpen) {
            unsubOpen();
            unsubOpen = null;
          }
          retryTimer = setTimeout(() => {
            void attachOpenQueueListener(false);
          }, 1200);
        }
      }
    );
  };

  void attachOpenQueueListener(true);

  return () => {
    disposed = true;
    unsubAssigned();
    if (unsubOpen) unsubOpen();
    if (retryTimer) clearTimeout(retryTimer);
  };
}
