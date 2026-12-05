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
  | 'Iron'
  | 'Paper'
  | 'Cardboard'
  | 'Plastic'
  | 'HDPE Plastic'
  | 'Copper'
  | 'Brass'
  | 'Aluminium'
  | 'Steel'
  | 'Other'
  | 'Battery'
  | 'E-waste'
  | 'Air Conditioner'
  | 'Refrigerator'
  | 'Ceiling Fan'
  | 'Microwave Oven'
  | 'Two-Wheeler Scrap';

export const SCRAP_INSPECTION_CATEGORIES: ScrapInspectionCategory[] = [
  'Iron',
  'Paper',
  'Cardboard',
  'Plastic',
  'HDPE Plastic',
  'Copper',
  'Brass',
  'Aluminium',
  'Steel',
  'Other',
  'Battery',
  'E-waste',
  'Air Conditioner',
  'Refrigerator',
  'Ceiling Fan',
  'Microwave Oven',
  'Two-Wheeler Scrap'
];

export interface ScrapCategoryMeta {
  nameEn: string;
  nameHi: string;
  unit: 'kg' | 'piece';
  icon: string;
  group: 'Normal Recyclables' | 'IT/E-Waste' | 'Large Appliances' | 'Small Appliances' | 'Vehicle Scrap';
}

export const SCRAP_CATEGORY_METADATA: Record<ScrapInspectionCategory, ScrapCategoryMeta> = {
  Iron: {
    nameEn: 'Heavy Iron Scrap (HMS-1)',
    nameHi: 'लोहा व सरिया (HMS-1)',
    unit: 'kg',
    icon: '🔩',
    group: 'Normal Recyclables'
  },
  Paper: {
    nameEn: 'Old Newspaper (ONP Standard)',
    nameHi: 'पुराना अखबार (रद्दी)',
    unit: 'kg',
    icon: '📰',
    group: 'Normal Recyclables'
  },
  Cardboard: {
    nameEn: 'Corrugated Cardboard (OCC-11)',
    nameHi: 'गत्ता व कार्टन बॉक्स',
    unit: 'kg',
    icon: '📦',
    group: 'Normal Recyclables'
  },
  Plastic: {
    nameEn: 'PET Plastic Bottles (Food Grade)',
    nameHi: 'पीईटी प्लास्टिक बोतलें',
    unit: 'kg',
    icon: '🍾',
    group: 'Normal Recyclables'
  },
  'HDPE Plastic': {
    nameEn: 'HDPE Rigid Plastic (Buckets/Crates)',
    nameHi: 'कठोर प्लास्टिक बाल्टी',
    unit: 'kg',
    icon: '🪑',
    group: 'Normal Recyclables'
  },
  Copper: {
    nameEn: 'Heavy Copper Wire (Millberry)',
    nameHi: 'शुद्ध तांबा वायर',
    unit: 'kg',
    icon: '⚡',
    group: 'Normal Recyclables'
  },
  Brass: {
    nameEn: 'Honey Brass Utensils',
    nameHi: 'पीतल के बर्तन व फिटिंग',
    unit: 'kg',
    icon: '🪔',
    group: 'Normal Recyclables'
  },
  Aluminium: {
    nameEn: 'Clean Aluminium Cast / Section',
    nameHi: 'एल्युमिनियम केन व सेक्शन',
    unit: 'kg',
    icon: '🥫',
    group: 'Normal Recyclables'
  },
  Steel: {
    nameEn: 'Stainless Steel Scrap (SS-304)',
    nameHi: 'स्टेनलेस स्टील स्क्रैप (SS-304)',
    unit: 'kg',
    icon: '🛡️',
    group: 'Normal Recyclables'
  },
  Other: {
    nameEn: 'Mixed / Other Recyclables',
    nameHi: 'मिश्रित / अन्य रीसाइकल कबाड़',
    unit: 'kg',
    icon: '♻️',
    group: 'Normal Recyclables'
  },
  Battery: {
    nameEn: 'Automobile / Inverter Battery',
    nameHi: 'इन्वर्टर / ऑटो बैटरी',
    unit: 'kg',
    icon: '🔋',
    group: 'IT/E-Waste'
  },
  'E-waste': {
    nameEn: 'E-Waste Motherboard / CPU',
    nameHi: 'कंप्यूटर सीपीयू व ई-वेस्ट',
    unit: 'kg',
    icon: '💻',
    group: 'IT/E-Waste'
  },
  'Air Conditioner': {
    nameEn: 'Air Conditioner (1.5 Ton Copper)',
    nameHi: 'स्प्लिट एसी (कॉपर कंडेनसर)',
    unit: 'piece',
    icon: '❄️',
    group: 'Large Appliances'
  },
  Refrigerator: {
    nameEn: 'Refrigerator (Single Door)',
    nameHi: 'फ्रिज (सिंगल डोर)',
    unit: 'piece',
    icon: '🧊',
    group: 'Large Appliances'
  },
  'Ceiling Fan': {
    nameEn: 'Ceiling Fan (Copper Motor)',
    nameHi: 'सीलिंग फैन (पंखा)',
    unit: 'piece',
    icon: '🌀',
    group: 'Small Appliances'
  },
  'Microwave Oven': {
    nameEn: 'Microwave Oven',
    nameHi: 'माइक्रोवेव ओवन',
    unit: 'piece',
    icon: '📻',
    group: 'Small Appliances'
  },
  'Two-Wheeler Scrap': {
    nameEn: 'Two-Wheeler / Scooter Scrap',
    nameHi: 'पुरानी बाइक / स्कूटी',
    unit: 'piece',
    icon: '🛵',
    group: 'Vehicle Scrap'
  }
};

export type ScrapRateAudience = 'customer' | 'picker';

export interface ScrapRateConfig {
  id: string;
  audience?: ScrapRateAudience;
  category: ScrapInspectionCategory;
  pricePerKg: number;
  unit?: 'kg' | 'piece';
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

