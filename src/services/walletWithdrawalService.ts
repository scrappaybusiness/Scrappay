import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, auth, functions } from '../firebase';
import {
  SCRAP_INSPECTION_CATEGORIES,
  type BankAccountRecord,
  type WithdrawalRequest,
  type ScrapRateConfig,
  type ScrapRateAudience,
  type ScrapRateChangeRequest,
  type ScrapInspectionCategory,
  type WalletLedgerTransaction,
  type DailyReconciliationRecord
} from '../types/assignment';
import { OperationType, handleFirestoreError, stripUndefined } from './firestoreService';
import { proposeScrapRateChange, executeWithdrawalStageAction } from './adminAuthService';

export const DEFAULT_CUSTOMER_RATES: ScrapRateConfig[] = [
  { id: 'customer_iron', audience: 'customer', category: 'Iron', pricePerKg: 32, unit: 'kg', active: true },
  { id: 'customer_paper', audience: 'customer', category: 'Paper', pricePerKg: 15, unit: 'kg', active: true },
  { id: 'customer_cardboard', audience: 'customer', category: 'Cardboard', pricePerKg: 14, unit: 'kg', active: true },
  { id: 'customer_plastic', audience: 'customer', category: 'Plastic', pricePerKg: 24, unit: 'kg', active: true },
  { id: 'customer_hdpe_plastic', audience: 'customer', category: 'HDPE Plastic', pricePerKg: 20, unit: 'kg', active: true },
  { id: 'customer_copper', audience: 'customer', category: 'Copper', pricePerKg: 510, unit: 'kg', active: true },
  { id: 'customer_brass', audience: 'customer', category: 'Brass', pricePerKg: 375, unit: 'kg', active: true },
  { id: 'customer_aluminium', audience: 'customer', category: 'Aluminium', pricePerKg: 125, unit: 'kg', active: true },
  { id: 'customer_steel', audience: 'customer', category: 'Steel', pricePerKg: 38, unit: 'kg', active: true },
  { id: 'customer_other', audience: 'customer', category: 'Other', pricePerKg: 18, unit: 'kg', active: true },
  { id: 'customer_battery', audience: 'customer', category: 'Battery', pricePerKg: 98, unit: 'kg', active: true },
  { id: 'customer_e_waste', audience: 'customer', category: 'E-waste', pricePerKg: 95, unit: 'kg', active: true },
  { id: 'customer_air_conditioner', audience: 'customer', category: 'Air Conditioner', pricePerKg: 3800, unit: 'piece', active: true },
  { id: 'customer_refrigerator', audience: 'customer', category: 'Refrigerator', pricePerKg: 1150, unit: 'piece', active: true },
  { id: 'customer_ceiling_fan', audience: 'customer', category: 'Ceiling Fan', pricePerKg: 230, unit: 'piece', active: true },
  { id: 'customer_microwave_oven', audience: 'customer', category: 'Microwave Oven', pricePerKg: 360, unit: 'piece', active: true },
  { id: 'customer_two_wheeler_scrap', audience: 'customer', category: 'Two-Wheeler Scrap', pricePerKg: 2900, unit: 'piece', active: true }
];

export const DEFAULT_PICKER_RATES: ScrapRateConfig[] = [
  { id: 'picker_iron', audience: 'picker', category: 'Iron', pricePerKg: 30, unit: 'kg', active: true },
  { id: 'picker_paper', audience: 'picker', category: 'Paper', pricePerKg: 13, unit: 'kg', active: true },
  { id: 'picker_cardboard', audience: 'picker', category: 'Cardboard', pricePerKg: 12, unit: 'kg', active: true },
  { id: 'picker_plastic', audience: 'picker', category: 'Plastic', pricePerKg: 22, unit: 'kg', active: true },
  { id: 'picker_hdpe_plastic', audience: 'picker', category: 'HDPE Plastic', pricePerKg: 18, unit: 'kg', active: true },
  { id: 'picker_copper', audience: 'picker', category: 'Copper', pricePerKg: 490, unit: 'kg', active: true },
  { id: 'picker_brass', audience: 'picker', category: 'Brass', pricePerKg: 355, unit: 'kg', active: true },
  { id: 'picker_aluminium', audience: 'picker', category: 'Aluminium', pricePerKg: 118, unit: 'kg', active: true },
  { id: 'picker_steel', audience: 'picker', category: 'Steel', pricePerKg: 35, unit: 'kg', active: true },
  { id: 'picker_other', audience: 'picker', category: 'Other', pricePerKg: 16, unit: 'kg', active: true },
  { id: 'picker_battery', audience: 'picker', category: 'Battery', pricePerKg: 92, unit: 'kg', active: true },
  { id: 'picker_e_waste', audience: 'picker', category: 'E-waste', pricePerKg: 90, unit: 'kg', active: true },
  { id: 'picker_air_conditioner', audience: 'picker', category: 'Air Conditioner', pricePerKg: 3650, unit: 'piece', active: true },
  { id: 'picker_refrigerator', audience: 'picker', category: 'Refrigerator', pricePerKg: 1080, unit: 'piece', active: true },
  { id: 'picker_ceiling_fan', audience: 'picker', category: 'Ceiling Fan', pricePerKg: 215, unit: 'piece', active: true },
  { id: 'picker_microwave_oven', audience: 'picker', category: 'Microwave Oven', pricePerKg: 335, unit: 'piece', active: true },
  { id: 'picker_two_wheeler_scrap', audience: 'picker', category: 'Two-Wheeler Scrap', pricePerKg: 2750, unit: 'piece', active: true }
];

export const DEFAULT_AUTHORITATIVE_RATES: ScrapRateConfig[] = DEFAULT_CUSTOMER_RATES;

export function maskBankAccountNumber(accountNumber: string): string {
  const clean = String(accountNumber || '').replace(/\s+/g, '');
  if (clean.length <= 4) return clean;
  return `${'•'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
}

export function validateBankAccountInput(input: {
  accountHolderName: string;
  accountNumber: string;
  confirmAccountNumber: string;
  ifscCode: string;
  bankName?: string;
}): { valid: boolean; error?: string; cleanedIfsc?: string; cleanedAcc?: string } {
  const holder = (input.accountHolderName || '').trim();
  const acc = (input.accountNumber || '').replace(/\s+/g, '');
  const confirmAcc = (input.confirmAccountNumber || '').replace(/\s+/g, '');
  const ifsc = (input.ifscCode || '').trim().toUpperCase();

  if (holder.length < 2 || holder.length > 120) {
    return { valid: false, error: 'Account holder name must be between 2 and 120 characters.' };
  }
  if (!/^[0-9]{9,18}$/.test(acc)) {
    return { valid: false, error: 'Bank account number must be 9 to 18 numeric digits.' };
  }
  if (acc !== confirmAcc) {
    return { valid: false, error: 'Account number and confirmation account number do not match.' };
  }
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
    return {
      valid: false,
      error: 'Invalid IFSC code format. Expected 11 characters like SBIN0001234 (5th character must be 0).'
    };
  }
  return { valid: true, cleanedIfsc: ifsc, cleanedAcc: acc };
}

/**
 * Adds a validated private bank account under /users/{uid}/bankAccounts/{accountId}.
 * Never writes PINs, OTPs, passwords, or exposes details to Pickers or public profiles.
 */
export async function saveCustomerBankAccount(
  uid: string,
  input: {
    accountHolderName: string;
    accountNumber: string;
    confirmAccountNumber: string;
    ifscCode: string;
    bankName?: string;
  }
): Promise<BankAccountRecord> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    throw new Error('Authentication required to save bank details.');
  }

  const check = validateBankAccountInput(input);
  if (!check.valid || !check.cleanedAcc || !check.cleanedIfsc) {
    throw new Error(check.error || 'Invalid bank details.');
  }

  const nowIso = new Date().toISOString();
  const id = `BA_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const last4Digits = check.cleanedAcc.slice(-4);
  const maskedAccountNumber = maskBankAccountNumber(check.cleanedAcc);

  const payload: BankAccountRecord = {
    id,
    ownerUid: uid,
    accountHolderName: input.accountHolderName.trim(),
    accountNumber: check.cleanedAcc,
    maskedAccountNumber,
    last4Digits,
    ifscCode: check.cleanedIfsc,
    bankName: (input.bankName || '').trim() || 'Indian Bank Account',
    verified: false,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await setDoc(doc(db, 'users', uid, 'bankAccounts', id), stripUndefined(payload));
  return {
    ...payload,
    accountNumber: undefined // Return masked form to UI state
  };
}

export async function deleteCustomerBankAccount(uid: string, accountId: string): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    throw new Error('Authentication required.');
  }
  await deleteDoc(doc(db, 'users', uid, 'bankAccounts', accountId));
}

export function subscribeCustomerBankAccounts(
  uid: string,
  onChange: (accounts: BankAccountRecord[]) => void
): () => void {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    onChange([]);
    return () => {};
  }

  return onSnapshot(
    collection(db, 'users', uid, 'bankAccounts'),
    (snap) => {
      const list: BankAccountRecord[] = [];
      snap.forEach((d) => {
        const raw = d.data() as BankAccountRecord;
        // Strip raw full account number before passing into general UI state
        list.push({
          id: d.id,
          ownerUid: raw.ownerUid,
          accountHolderName: raw.accountHolderName,
          maskedAccountNumber: raw.maskedAccountNumber,
          last4Digits: raw.last4Digits,
          ifscCode: raw.ifscCode,
          bankName: raw.bankName,
          verified: raw.verified,
          createdAt: raw.createdAt,
          updatedAt: raw.updatedAt
        });
      });
      list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onChange(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/bankAccounts`)
  );
}

/**
 * Subscribe to immutable wallet transactions ledger (/users/{uid}/walletTransactions + /transactions compat)
 */
export function subscribeImmutableWalletLedger(
  uid: string,
  onChange: (entries: WalletLedgerTransaction[]) => void
): () => void {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    onChange([]);
    return () => {};
  }

  const txMap = new Map<string, WalletLedgerTransaction>();
  const emit = () => {
    const arr = Array.from(txMap.values()).sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
    onChange(arr);
  };

  const unsubSub = onSnapshot(
    collection(db, 'users', uid, 'walletTransactions'),
    (snap) => {
      snap.forEach((d) => txMap.set(d.id, { ...(d.data() as WalletLedgerTransaction), id: d.id }));
      emit();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/walletTransactions`)
  );

  const unsubLegacy = onSnapshot(
    query(collection(db, 'transactions'), where('userId', '==', uid)),
    (snap) => {
      snap.forEach((d) => {
        if (!txMap.has(d.id)) {
          txMap.set(d.id, { ...(d.data() as WalletLedgerTransaction), id: d.id });
        }
      });
      emit();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'transactions')
  );

  return () => {
    unsubSub();
    unsubLegacy();
  };
}

/**
 * Customer: Submit atomic withdrawal request via trusted backend Cloud Function
 */
let inFlightWithdrawalKey: string | null = null;

export async function submitWithdrawalRequest(params: {
  amount: number;
  bankAccountId: string;
  availableBalance: number;
  idempotencyKey?: string;
}): Promise<{
  withdrawal: WithdrawalRequest;
  newBalance: number;
  message: string;
}> {
  if (!auth.currentUser) {
    throw new Error('Please sign in with a verified account to withdraw funds.');
  }
  if (!Number.isFinite(params.amount) || params.amount <= 0) {
    throw new Error('Withdrawal amount must be greater than zero.');
  }
  if (params.amount > params.availableBalance) {
    throw new Error(`Withdrawal amount cannot exceed available balance (₹${params.availableBalance}).`);
  }
  if (!params.bankAccountId) {
    throw new Error('Please add and select a valid bank account first.');
  }

  const idemKey = params.idempotencyKey || `WD_${auth.currentUser.uid}_${params.bankAccountId}_${params.amount}_${Math.floor(Date.now() / 5000)}`;
  if (inFlightWithdrawalKey === idemKey) {
    throw new Error('Withdrawal submission is already in progress.');
  }

  inFlightWithdrawalKey = idemKey;
  try {
    const callable = httpsCallable(functions, 'requestWithdrawal');
    const resp = await callable({
      amount: params.amount,
      bankAccountId: params.bankAccountId,
      idempotencyKey: idemKey
    });
    return resp.data as {
      withdrawal: WithdrawalRequest;
      newBalance: number;
      message: string;
    };
  } catch (err: any) {
    const msg = err?.message || 'Could not reach backend withdrawal service. Please ensure Firebase Cloud Functions are deployed.';
    throw new Error(msg);
  } finally {
    inFlightWithdrawalKey = null;
  }
}

export function subscribeCustomerWithdrawals(
  uid: string,
  onChange: (list: WithdrawalRequest[]) => void
): () => void {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    onChange([]);
    return () => {};
  }
  const q = query(collection(db, 'withdrawals'), where('customerUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items: WithdrawalRequest[] = [];
      snap.forEach((d) => items.push({ ...(d.data() as WithdrawalRequest), id: d.id }));
      items.sort((a, b) => (b.requestedAt || '').localeCompare(a.requestedAt || ''));
      onChange(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'withdrawals')
  );
}

/**
 * Admin: Subscribe to all withdrawal requests across all customers
 */
export function subscribeAllWithdrawalsForAdmin(
  onChange: (list: WithdrawalRequest[]) => void
): () => void {
  if (!auth.currentUser) {
    onChange([]);
    return () => {};
  }
  return onSnapshot(
    collection(db, 'withdrawals'),
    (snap) => {
      const items: WithdrawalRequest[] = [];
      snap.forEach((d) => items.push({ ...(d.data() as WithdrawalRequest), id: d.id }));
      items.sort((a, b) => (b.requestedAt || '').localeCompare(a.requestedAt || ''));
      onChange(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'withdrawals')
  );
}

export async function adminPrepareWithdrawalRequest(withdrawalId: string): Promise<void> {
  await executeWithdrawalStageAction({ withdrawalId, action: 'prepare' });
}

export async function adminVerifyWithdrawalRequest(withdrawalId: string): Promise<void> {
  await executeWithdrawalStageAction({ withdrawalId, action: 'verify' });
}

export async function adminApproveWithdrawalRequest(withdrawalId: string): Promise<void> {
  await executeWithdrawalStageAction({ withdrawalId, action: 'approve' });
}

export async function adminCoApproveWithdrawalRequest(withdrawalId: string): Promise<void> {
  await executeWithdrawalStageAction({ withdrawalId, action: 'co_approve' });
}

export async function adminRejectWithdrawalRequest(withdrawalId: string, reason: string): Promise<void> {
  if (!reason || reason.trim().length < 3) {
    throw new Error('A mandatory rejection reason is required.');
  }
  await executeWithdrawalStageAction({ withdrawalId, action: 'reject', reason: reason.trim() });
}

export async function adminMarkWithdrawalRequestPaid(withdrawalId: string, payoutReference: string): Promise<void> {
  if (!payoutReference || payoutReference.trim().length < 4) {
    throw new Error('Please enter a valid bank transfer / UTR reference number.');
  }
  await executeWithdrawalStageAction({
    withdrawalId,
    action: 'mark_paid',
    payoutReference: payoutReference.trim()
  });
}

export function subscribeDailyReconciliations(
  onChange: (records: DailyReconciliationRecord[]) => void
): () => void {
  if (!auth.currentUser) {
    onChange([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, 'financialReconciliations'), orderBy('dateKey', 'desc'), limit(30)),
    (snap) => {
      const list: DailyReconciliationRecord[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as DailyReconciliationRecord), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeRecentWalletTransactions(
  onChange: (entries: WalletLedgerTransaction[]) => void
): () => void {
  if (!auth.currentUser) {
    onChange([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, 'transactions'), orderBy('createdAt', 'desc'), limit(60)),
    (snap) => {
      const list: WalletLedgerTransaction[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as WalletLedgerTransaction), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}

/**
 * Authoritative Dual-Audience Scrap Rates (/scrapRates)
 * Maintains distinct live schedules for Customers ('customer_*') and Picker Boys ('picker_*').
 */
export function buildDualScrapRateListsFromDocs(docs: Array<{ id: string; data: Partial<ScrapRateConfig> }>): {
  customerRates: ScrapRateConfig[];
  pickerRates: ScrapRateConfig[];
} {
  const customerMap = new Map<ScrapInspectionCategory, ScrapRateConfig>();
  const pickerMap = new Map<ScrapInspectionCategory, ScrapRateConfig>();

  DEFAULT_CUSTOMER_RATES.forEach((r) => customerMap.set(r.category, r));
  DEFAULT_PICKER_RATES.forEach((r) => pickerMap.set(r.category, r));

  // Track explicit audience overrides so legacy unprefixed docs do not overwrite newer audience docs
  const hasExplicitCustomer = new Set<ScrapInspectionCategory>();

  docs.forEach(({ id, data }) => {
    const cat = data.category as ScrapInspectionCategory;
    if (!SCRAP_INSPECTION_CATEGORIES.includes(cat)) return;

    const inferredAudience: ScrapRateAudience | 'legacy' =
      data.audience === 'picker' || id.startsWith('picker_')
        ? 'picker'
        : data.audience === 'customer' || id.startsWith('customer_')
        ? 'customer'
        : 'legacy';

    if (inferredAudience === 'picker') {
      pickerMap.set(cat, {
        ...(pickerMap.get(cat) || DEFAULT_PICKER_RATES[0]),
        ...(data as ScrapRateConfig),
        id,
        audience: 'picker',
        category: cat
      });
    } else if (inferredAudience === 'customer') {
      hasExplicitCustomer.add(cat);
      customerMap.set(cat, {
        ...(customerMap.get(cat) || DEFAULT_CUSTOMER_RATES[0]),
        ...(data as ScrapRateConfig),
        id,
        audience: 'customer',
        category: cat
      });
    } else if (!hasExplicitCustomer.has(cat)) {
      customerMap.set(cat, {
        ...(customerMap.get(cat) || DEFAULT_CUSTOMER_RATES[0]),
        ...(data as ScrapRateConfig),
        id,
        audience: 'customer',
        category: cat
      });
    }
  });

  return {
    customerRates: SCRAP_INSPECTION_CATEGORIES.map(
      (cat) => customerMap.get(cat) || DEFAULT_CUSTOMER_RATES.find((d) => d.category === cat)!
    ),
    pickerRates: SCRAP_INSPECTION_CATEGORIES.map(
      (cat) => pickerMap.get(cat) || DEFAULT_PICKER_RATES.find((d) => d.category === cat)!
    )
  };
}

export function subscribeDualScrapRates(
  onChange: (dual: { customerRates: ScrapRateConfig[]; pickerRates: ScrapRateConfig[] }) => void
): () => void {
  return onSnapshot(
    collection(db, 'scrapRates'),
    (snap) => {
      if (snap.empty) {
        onChange({ customerRates: DEFAULT_CUSTOMER_RATES, pickerRates: DEFAULT_PICKER_RATES });
        return;
      }
      const docs = snap.docs.map((d) => ({ id: d.id, data: d.data() as Partial<ScrapRateConfig> }));
      onChange(buildDualScrapRateListsFromDocs(docs));
    },
    () => {
      onChange({ customerRates: DEFAULT_CUSTOMER_RATES, pickerRates: DEFAULT_PICKER_RATES });
    }
  );
}

export function subscribeAuthoritativeScrapRates(
  onChange: (rates: ScrapRateConfig[]) => void,
  audience: ScrapRateAudience = 'picker'
): () => void {
  return subscribeDualScrapRates((dual) => {
    onChange(audience === 'customer' ? dual.customerRates : dual.pickerRates);
  });
}

export function subscribeScrapRateChangeRequests(
  onChange: (requests: ScrapRateChangeRequest[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'scrapRateChangeRequests'), orderBy('createdAt', 'desc'), limit(60)),
    (snap) => {
      const list: ScrapRateChangeRequest[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as ScrapRateChangeRequest), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}

export async function saveAdminScrapRate(
  category: ScrapInspectionCategory,
  pricePerKg: number,
  active: boolean,
  _adminUid: string,
  audience: ScrapRateAudience = 'customer',
  reason?: string
): Promise<ScrapRateChangeRequest> {
  if (!Number.isFinite(pricePerKg) || pricePerKg <= 0) {
    throw new Error('Price per kg must be greater than zero.');
  }
  const resp = await proposeScrapRateChange({
    audience,
    category,
    proposedPricePerKg: pricePerKg,
    proposedActive: active,
    reason
  });
  return resp.request;
}
