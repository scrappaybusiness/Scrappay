/**
 * Types and interfaces for Scrap Pay's Hybrid Area-Based Pickup Assignment,
 * Inspection, Dual-Confirmation Wallet, Bank Accounts & Withdrawal System.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export interface ServiceArea {
  id: string;
  areaName: string;
  street?: string;
  areaCode: string;
  city: string;
  state: string;
  pincode?: string;
  boundary: LatLng[];
  assignedPickerUid: string | null;
  assignedPickerName?: string | null;
  assignedPickerPhone?: string | null;
  assignedPickerCode?: string | null;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type PickupAssignmentMethod =
  | 'gps_confirmed'
  | 'manual_selection'
  | 'mismatch_flagged'
  | 'admin_manual'
  | 'admin_override'
  | 'unassigned'
  | 'polygon_gps'
  | 'manual_fallback'
  | 'manual_unassigned';

export type ExtendedPickupStatus =
  | 'pending'
  | 'needs_area_review'
  | 'assigned'
  | 'accepted'
  | 'arrived'
  | 'inspection_submitted'
  | 'awaiting_customer_confirmation'
  | 'completed'
  | 'disputed'
  | 'rejected'
  | 'reassignment_required'
  | 'cancelled'
  | 'Scheduled'
  | 'En Route'
  | 'Arrived';

export interface AssignmentHistoryEntry {
  oldPickerUid: string | null;
  oldPickerName?: string | null;
  newPickerUid: string | null;
  newPickerName?: string | null;
  changedBy: string;
  changedByName?: string;
  timestamp: string;
  reason?: string;
}

export interface RejectionHistoryEntry {
  pickerUid: string;
  pickerName?: string;
  reason?: string;
  timestamp: string;
}

export interface AreaMatchResult {
  detectedAreaId: string | null;
  detectedAreaName: string | null;
  selectedAreaId: string | null;
  selectedAreaName: string | null;
  finalAreaId: string | null;
  finalAreaName: string | null;
  assignmentMethod: PickupAssignmentMethod;
  isMismatch: boolean;
  isOutsideAllAreas: boolean;
  requiresAdminReview: boolean;
  reviewReason?: string;
}

export interface PickerAssignmentResult {
  assignedPickerUid: string | null;
  assignedPickerName: string | null;
  status: ExtendedPickupStatus;
  reassignmentRequired: boolean;
  notificationCreated: boolean;
  reason?: string;
}

export type NotificationEventType =
  | 'pickup_assigned'
  | 'pickup_accepted'
  | 'pickup_rejected'
  | 'reassignment_required'
  | 'area_review'
  | 'picker_arrived'
  | 'inspection_submitted'
  | 'awaiting_customer_confirmation'
  | 'wallet_credited'
  | 'dispute_reported'
  | 'dispute_resolved'
  | 'withdrawal_submitted'
  | 'withdrawal_approved'
  | 'withdrawal_rejected'
  | 'withdrawal_paid';

export interface InAppNotification {
  id: string;
  recipientUid: string;
  recipientRole: 'picker' | 'customer' | 'admin';
  title: string;
  body: string;
  pickupId?: string;
  withdrawalId?: string;
  areaId?: string;
  type: NotificationEventType;
  metadata?: Record<string, any>;
  read: boolean;
  readAt?: string;
  createdAt: string;
}

export interface CollectorProfile {
  uid: string;
  name: string;
  email?: string;
  phone: string;
  assignedAreaId?: string;
  assignedAreaName?: string;
  defaultArea: string;
  city: string;
  state: string;
  pickerCode: string;
  isActive: boolean;
  isOnDuty: boolean;
  vehicle: 'cycle' | 'thela' | 'auto' | 'pickup';
  vehicleNumber?: string;
  scaleCertified?: boolean;
  capacityKg?: number;
  fcmTokens?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface SavedAddress {
  id: string;
  label: string;
  mode: 'live' | 'manual';
  streetAddress: string;
  landmark?: string;
  city: string;
  state?: string;
  pincode: string;
  gpsCoordinates?: LatLng;
  areaId?: string;
  areaName?: string;
  createdAt: string;
  updatedAt: string;
}

export type ScrapInspectionCategory =
  | 'Plastic'
  | 'Paper'
  | 'Cardboard'
  | 'Iron'
  | 'Aluminium'
  | 'Copper'
  | 'Steel'
  | 'E-waste'
  | 'Other';

export const SCRAP_INSPECTION_CATEGORIES: ScrapInspectionCategory[] = [
  'Plastic',
  'Paper',
  'Cardboard',
  'Iron',
  'Aluminium',
  'Copper',
  'Steel',
  'E-waste',
  'Other'
];

export type ScrapRateAudience = 'customer' | 'picker';

export interface ScrapRateConfig {
  id: string;
  audience?: ScrapRateAudience;
  category: ScrapInspectionCategory;
  pricePerKg: number;
  active: boolean;
  approvedBySuperAdminUid?: string;
  approvedBySuperAdminEmail?: string;
  approvedAt?: string;
  rateChangeRequestId?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface ScrapRateApprovalEntry {
  uid: string;
  email: string;
  displayName: string;
  approvedAt: string;
}

export interface ScrapRateChangeRequest {
  id: string;
  audience: ScrapRateAudience;
  category: ScrapInspectionCategory;
  rateDocId: string;
  currentPricePerKg: number;
  currentActive: boolean;
  proposedPricePerKg: number;
  proposedActive: boolean;
  reason: string;
  requestedByUid: string;
  requestedByEmail: string;
  requestedByDisplayName: string;
  requestedByRole: string;
  requiredSuperAdminApprovals: number;
  approvals: ScrapRateApprovalEntry[];
  status: 'pending_super_admin' | 'approved' | 'rejected';
  reviewedBySuperAdminUid?: string;
  reviewedBySuperAdminEmail?: string;
  reviewNote?: string;
  approvedAt?: string;
  rejectedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PrivatePickupLocation {
  pickupId: string;
  customerUid: string;
  address: string;
  landmark?: string;
  customerPhone?: string;
  gpsCoordinates?: LatLng | null;
  updatedAt?: string;
}

export interface ScrapInspectionRecord {
  id: string;
  pickupId: string;
  pickerUid: string;
  pickerName?: string;
  category: ScrapInspectionCategory;
  actualWeightKg: number;
  quantityCount?: number;
  condition: string;
  approvedRatePerKg: number;
  calculatedTotal: number;
  promoBonusApplied?: number;
  photoUrls: string[];
  storagePaths?: string[];
  notes?: string;
  submittedAt: string;
}

export interface CollectionAdjustmentRecord {
  id: string;
  pickupId: string;
  adminUid: string;
  adjustedWeightKg?: number;
  adjustedAmount?: number;
  resolutionNote: string;
  action: 'resolve_and_credit' | 'cancel_payout' | 'adjust_weight';
  createdAt: string;
}

export interface BankAccountRecord {
  id: string;
  ownerUid: string;
  accountHolderName: string;
  accountNumber?: string; // Stored only in private /users/{uid}/bankAccounts
  maskedAccountNumber: string;
  last4Digits: string;
  ifscCode: string;
  bankName?: string;
  verified?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export type WithdrawalStatus =
  | 'pending_admin_review'
  | 'prepared'
  | 'verified'
  | 'awaiting_super_admin_co_approval'
  | 'approved'
  | 'rejected'
  | 'paid';

export interface WithdrawalRequest {
  id: string;
  customerUid: string;
  customerName: string;
  bankAccountId: string;
  accountHolderName: string;
  maskedAccountNumber: string;
  ifscCode: string;
  bankName?: string;
  amount: number;
  idempotencyKey?: string;
  status: WithdrawalStatus;
  rejectionReason?: string;
  payoutReference?: string;
  preparedByUid?: string;
  preparedByEmail?: string;
  preparedAt?: string;
  verifiedByUid?: string;
  verifiedByEmail?: string;
  verifiedAt?: string;
  reviewedByAdminUid?: string;
  reviewedByAdminEmail?: string;
  requiresSuperAdminCoApproval?: boolean;
  coApprovedBySuperAdminUid?: string;
  coApprovedBySuperAdminEmail?: string;
  coApprovedAt?: string;
  paidByAdminUid?: string;
  paidByAdminEmail?: string;
  dutiesSeparationEnforced?: boolean;
  requestedAt: string;
  reviewedAt?: string;
  paidAt?: string;
  updatedAt?: string;
}

export interface WalletLedgerTransaction {
  id: string;
  uniqueTxId?: string;
  userId: string;
  type: 'credit' | 'debit';
  category?:
    | 'pickup_credit'
    | 'withdrawal_reserve'
    | 'withdrawal_refund'
    | 'referral_bonus'
    | 'ledger_reversal'
    | 'manual_adjustment';
  pickupId?: string;
  withdrawalId?: string;
  referenceTransactionId?: string;
  createdByUid?: string;
  coApprovedByUid?: string;
  reason?: string;
  immutable?: boolean;
  amount: number;
  title: string;
  subtitle: string;
  date: string;
  createdAt: string;
}

export interface FinancialGovernanceLimits {
  id: string;
  standardMaxAmount: number;
  highValueThreshold: number;
  dailyPayoutLimit: number;
  requireSeparatePreparerAndApprover: boolean;
  updatedByUid?: string;
  updatedByEmail?: string;
  updatedAt: string;
}

export interface DailyReconciliationRecord {
  id: string;
  dateKey: string;
  creditsTotal: number;
  withdrawalsRequestedTotal: number;
  withdrawalsPaidTotal: number;
  refundsTotal: number;
  adjustmentsTotal: number;
  netDelta: number;
  transactionCount: number;
  withdrawalCount: number;
  status: 'balanced' | 'discrepancy_flagged';
  discrepancyNotes?: string;
  reconciledByUid: string;
  reconciledByEmail: string;
  createdAt: string;
}

