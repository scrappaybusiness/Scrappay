import React, { useState, useEffect } from 'react';
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker
} from '@vis.gl/react-google-maps';
import {
  ShieldCheck,
  MapPin,
  Compass,
  Users,
  Package,
  Layers,
  Plus,
  Trash2,
  Edit2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  ArrowRight,
  UserCheck,
  Activity,
  Calendar,
  Check,
  Play,
  Search,
  Building,
  Navigation,
  Copy,
  ExternalLink,
  Sparkles,
  Phone,
  Truck,
  Globe,
  Mail,
  Scale,
  Award,
  Banknote,
  Clock,
  Image as ImageIcon,
  ShieldAlert,
  FileText,
  Fingerprint
} from 'lucide-react';
import type { Language, FirebaseUser, PickupBooking } from '../App';
import {
  INDIA_CENTER_COORDS,
  JAMUI_CENTER_COORDS,
  MAJOR_INDIAN_CITIES,
  DEFAULT_JAMUI_SERVICE_AREAS,
  generateBoundaryBox,
  findIndianLocation,
  type IndianCityHub
} from '../utils/geoPolygon';
import {
  getServiceAreas,
  saveServiceArea,
  deleteServiceArea,
  getAllPickupsForAdmin,
  adminReassignPickup,
  generateUniquePickerCode,
  isPickerCodeUnique,
  getRegisteredPickers,
  savePickerCollector,
  deletePickerCollector,
  assignCollectorToServiceArea
} from '../services/areaAssignmentService';
import { runAllAssignmentTests, type TestCaseResult } from '../utils/assignmentTester';
import {
  runAdminSecurityMatrixTests,
  type AdminSecurityTestResult
} from '../utils/adminSecurityTester';
import {
  SCRAP_INSPECTION_CATEGORIES,
  SCRAP_CATEGORY_METADATA,
  type ServiceArea,
  type LatLng,
  type CollectorProfile,
  type WithdrawalRequest,
  type ScrapRateConfig,
  type ScrapRateAudience,
  type ScrapRateChangeRequest,
  type ScrapInspectionRecord,
  type ScrapInspectionCategory,
  type FinancialGovernanceLimits,
  type DailyReconciliationRecord,
  type WalletLedgerTransaction
} from '../types/assignment';
import {
  getAllowedAdminTabs,
  hasAdminPermission,
  hasAnyAdminPermission,
  SEVEN_ADMIN_BLUEPRINT,
  type AdminUserRecord,
  type AdminWorkspaceTab,
  type SupportTicketRecord
} from '../types/adminAuth';
import {
  subscribeAllWithdrawalsForAdmin,
  adminPrepareWithdrawalRequest,
  adminVerifyWithdrawalRequest,
  adminApproveWithdrawalRequest,
  adminCoApproveWithdrawalRequest,
  adminRejectWithdrawalRequest,
  adminMarkWithdrawalRequestPaid,
  subscribeDualScrapRates,
  subscribeScrapRateChangeRequests,
  subscribeDailyReconciliations,
  subscribeRecentWalletTransactions,
  DEFAULT_CUSTOMER_RATES,
  DEFAULT_PICKER_RATES
} from '../services/walletWithdrawalService';
import {
  getPickupInspectionRecords,
  adminResolveCollectionDispute
} from '../services/pickupWorkflowService';
import {
  recordPickerDisputeInvestigation,
  fetchAdminSessionStatus,
  proposeScrapRateChange,
  reviewScrapRateChange,
  fetchFinancialGovernanceLimits,
  saveFinancialGovernanceLimits,
  createAppendOnlyLedgerAdjustment,
  runDailyFinancialReconciliation,
  subscribeDepartmentEscalatedTickets,
  replyToSupportTicket,
  addSupportTicketInternalNote,
  manageSupportTicketOrAccount
} from '../services/adminAuthService';
import { TotpMfaEnrollmentModal, StepUpReauthModal } from './AdminAuthGate';
import {
  AdminOverviewPanel,
  SuperAdminAccountsPanel,
  AdminAuditLogsPanel,
  FrontendCmsPanel,
  BackendEngineeringPanel,
  BackendOpsPanel,
  UserDepartmentPanel
} from './AdminDepartmentViews';

interface AdminPortalProps {
  lang: Language;
  currentUser: FirebaseUser | null;
  verifiedAdmin: AdminUserRecord;
  onAdminProfileUpdate?: (updated: AdminUserRecord) => void;
  onExitAdmin: () => void;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  lang,
  currentUser,
  verifiedAdmin,
  onAdminProfileUpdate,
  onExitAdmin
}) => {
  const [apiKey] = useState<string>(() => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '');
  const [adminProfile, setAdminProfile] = useState<AdminUserRecord>(verifiedAdmin);
  useEffect(() => {
    setAdminProfile(verifiedAdmin);
  }, [verifiedAdmin]);

  const allowedTabs = getAllowedAdminTabs(adminProfile);
  const [activeTab, setActiveTab] = useState<AdminWorkspaceTab>(() =>
    allowedTabs.includes('overview') ? 'overview' : allowedTabs[0] || 'overview'
  );

  useEffect(() => {
    if (allowedTabs.length > 0 && !allowedTabs.includes(activeTab)) {
      setActiveTab(allowedTabs[0]);
    }
  }, [allowedTabs, activeTab]);

  const [isMfaModalOpen, setIsMfaModalOpen] = useState(false);
  const [reauthPrompt, setReauthPrompt] = useState<{
    actionLabel: string;
    retryFn: () => Promise<void>;
  } | null>(null);

  // In-App Toast Notification State (Never blocked by iframe policies)
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(prev => (prev?.message === message ? null : prev));
    }, 4500);
  };

  // In-App Delete Modals (Never blocked by iframe sandbox)
  const [areaToDelete, setAreaToDelete] = useState<ServiceArea | null>(null);
  const [collectorToDelete, setCollectorToDelete] = useState<CollectorProfile | null>(null);

  // Service Areas State
  const [areas, setAreas] = useState<ServiceArea[]>([]);
  const [loadingAreas, setLoadingAreas] = useState<boolean>(true);
  const [editingArea, setEditingArea] = useState<ServiceArea | null>(null);
  const [isCreatingArea, setIsCreatingArea] = useState<boolean>(false);
  const [areaSearchFilter, setAreaSearchFilter] = useState<string>('');

  // All-India Map Navigation & Boundary Adjustment State
  const [mapCenter, setMapCenter] = useState<LatLng>(JAMUI_CENTER_COORDS);
  const [mapZoom, setMapZoom] = useState<number>(12);
  const [citySearchInput, setCitySearchInput] = useState<string>('');
  const [citySearchFeedback, setCitySearchFeedback] = useState<string | null>(null);

  // Pickups State
  const [pickups, setPickups] = useState<PickupBooking[]>([]);
  const [loadingPickups, setLoadingPickups] = useState<boolean>(true);
  const [selectedPickupFilter, setSelectedPickupFilter] = useState<string>('all');
  const [reassigningPickup, setReassigningPickup] = useState<PickupBooking | null>(null);
  const [newPickerUid, setNewPickerUid] = useState<string>('');
  const [reassignReason, setReassignReason] = useState<string>('');

  // Automated Tests State
  const [testResults, setTestResults] = useState<TestCaseResult[]>([]);
  const [securityResults, setSecurityResults] = useState<AdminSecurityTestResult[]>([]);
  const [isRunningTests, setIsRunningTests] = useState<boolean>(false);

  // Picker Boys Directory (Real Registered Collectors Only — STRICTLY NO FAKE NAMES)
  const [availablePickers, setAvailablePickers] = useState<CollectorProfile[]>([]);
  const [loadingPickers, setLoadingPickers] = useState<boolean>(true);

  // Assign / Onboard Collector State
  const [isOnboardingPicker, setIsOnboardingPicker] = useState<boolean>(false);
  const [newCollectorName, setNewCollectorName] = useState<string>('');
  const [newCollectorEmail, setNewCollectorEmail] = useState<string>('');
  const [newCollectorPhone, setNewCollectorPhone] = useState<string>('');
  const [newCollectorAssignedAreaId, setNewCollectorAssignedAreaId] = useState<string>('');
  const [newCollectorCity, setNewCollectorCity] = useState<string>('Jamui');
  const [newCollectorState, setNewCollectorState] = useState<string>('Bihar');
  const [newCollectorArea, setNewCollectorArea] = useState<string>('');
  const [newCollectorVehicle, setNewCollectorVehicle] = useState<'cycle' | 'thela' | 'auto' | 'pickup'>('auto');
  const [newCollectorVehicleNumber, setNewCollectorVehicleNumber] = useState<string>('');
  const [newCollectorDutyState, setNewCollectorDutyState] = useState<boolean>(true);
  const [newCollectorScaleCertified, setNewCollectorScaleCertified] = useState<boolean>(true);
  const [newCollectorCode, setNewCollectorCode] = useState<string>('');
  const [codeValidationMsg, setCodeValidationMsg] = useState<{ isUnique: boolean; text: string } | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Picker Directory Search & Filter
  const [pickerSearchQuery, setPickerSearchQuery] = useState<string>('');
  const [pickerFilterAreaId, setPickerFilterAreaId] = useState<string>('all');
  const [pickerFilterDuty, setPickerFilterDuty] = useState<'all' | 'onduty' | 'offduty'>('all');

  // Part 9: Withdrawal Management, Financial Governance & Reconciliation State
  const [adminWithdrawals, setAdminWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [withdrawalFilter, setWithdrawalFilter] = useState<
    'all' | 'pending_admin_review' | 'prepared' | 'verified' | 'awaiting_super_admin_co_approval' | 'approved' | 'rejected' | 'paid'
  >('all');
  const [wdBusyId, setWdBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<WithdrawalRequest | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState<string>('');
  const [markPaidTarget, setMarkPaidTarget] = useState<WithdrawalRequest | null>(null);
  const [utrInput, setUtrInput] = useState<string>('');
  const [finLimits, setFinLimits] = useState<FinancialGovernanceLimits>({
    id: 'financialGovernance',
    standardMaxAmount: 10000,
    highValueThreshold: 10000,
    dailyPayoutLimit: 50000,
    requireSeparatePreparerAndApprover: true,
    updatedAt: ''
  });
  const [savingLimits, setSavingLimits] = useState<boolean>(false);
  const [reconciliations, setReconciliations] = useState<DailyReconciliationRecord[]>([]);
  const [reconDate, setReconDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [runningRecon, setRunningRecon] = useState<boolean>(false);
  const [recentTransactions, setRecentTransactions] = useState<WalletLedgerTransaction[]>([]);
  const [adjKind, setAdjKind] = useState<'reversal' | 'adjustment'>('reversal');
  const [adjDirection, setAdjDirection] = useState<'credit' | 'debit'>('credit');
  const [adjUserId, setAdjUserId] = useState<string>('');
  const [adjRefTxId, setAdjRefTxId] = useState<string>('');
  const [adjAmount, setAdjAmount] = useState<string>('');
  const [adjReason, setAdjReason] = useState<string>('');
  const [adjBusy, setAdjBusy] = useState<boolean>(false);
  const [escalatedFinanceTickets, setEscalatedFinanceTickets] = useState<SupportTicketRecord[]>([]);
  const [escalatedPickerTickets, setEscalatedPickerTickets] = useState<SupportTicketRecord[]>([]);
  const [escalatedReplyDraft, setEscalatedReplyDraft] = useState<Record<string, string>>({});
  const [escalatedNoteDraft, setEscalatedNoteDraft] = useState<Record<string, string>>({});

  // Part 10: Collection Management & Authoritative Scrap Rates State
  const [collectionFilter, setCollectionFilter] = useState<string>('all');
  const [collectionInspections, setCollectionInspections] = useState<Record<string, ScrapInspectionRecord[]>>({});
  const [disputeTarget, setDisputeTarget] = useState<PickupBooking | null>(null);
  const [resolveAction, setResolveAction] = useState<'resolve_and_credit' | 'adjust_weight' | 'cancel_payout'>('resolve_and_credit');
  const [resolveWeightInput, setResolveWeightInput] = useState<string>('');
  const [resolveAmountInput, setResolveAmountInput] = useState<string>('');
  const [resolveNoteInput, setResolveNoteInput] = useState<string>('');
  const [resolveBusy, setResolveBusy] = useState<boolean>(false);

  const [customerScrapRates, setCustomerScrapRates] = useState<ScrapRateConfig[]>(DEFAULT_CUSTOMER_RATES);
  const [pickerScrapRates, setPickerScrapRates] = useState<ScrapRateConfig[]>(DEFAULT_PICKER_RATES);
  const [rateRequests, setRateRequests] = useState<ScrapRateChangeRequest[]>([]);
  const [customerRateDrafts, setCustomerRateDrafts] = useState<
    Record<string, { price: string; active: boolean; reason: string }>
  >({});
  const [pickerRateDrafts, setPickerRateDrafts] = useState<
    Record<string, { price: string; active: boolean; reason: string }>
  >({});
  const [savingRateKey, setSavingRateKey] = useState<string | null>(null);
  const [reviewingRateReqId, setReviewingRateReqId] = useState<string | null>(null);

  const fetchAreas = async () => {
    setLoadingAreas(true);
    try {
      const data = await getServiceAreas();
      setAreas(data);
    } catch (err) {
      console.warn('Error fetching areas:', err);
    } finally {
      setLoadingAreas(false);
    }
  };

  const fetchPickups = async () => {
    setLoadingPickups(true);
    try {
      const data = await getAllPickupsForAdmin();
      setPickups(data);
    } catch (err) {
      console.warn('Error fetching pickups:', err);
    } finally {
      setLoadingPickups(false);
    }
  };

  const fetchPickers = async () => {
    setLoadingPickers(true);
    try {
      const data = await getRegisteredPickers();
      setAvailablePickers(data);
    } catch (err) {
      console.warn('Error fetching pickers:', err);
    } finally {
      setLoadingPickers(false);
    }
  };

  const handleRequireReauth = (actionLabel: string, retryFn: () => Promise<void>) => {
    setReauthPrompt({ actionLabel, retryFn });
  };

  const executeWithReauthFallback = async (
    actionLabel: string,
    fn: () => Promise<void>
  ): Promise<boolean> => {
    try {
      await fn();
      return true;
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('REAUTH_REQUIRED')) {
        showToast('Recent authentication required (5 min window). Please verify identity to continue.', 'info');
        handleRequireReauth(actionLabel, fn);
        return false;
      }
      throw err;
    }
  };

  useEffect(() => {
    const canSeeAreas = hasAnyAdminPermission(adminProfile, [
      'pickers:manage_areas',
      'pickers:monitor_pickups',
      'admin:configure_system'
    ]);
    const canSeePickups = hasAnyAdminPermission(adminProfile, [
      'pickers:monitor_pickups',
      'pickers:investigate_disputes',
      'finance:view_ledger',
      'finance:approve_withdrawals',
      'admin:configure_system'
    ]);
    const canSeePickers = hasAnyAdminPermission(adminProfile, [
      'pickers:manage_verification',
      'pickers:manage_areas',
      'pickers:monitor_pickups',
      'admin:configure_system'
    ]);
    const canSeeWithdrawals = hasAnyAdminPermission(adminProfile, [
      'finance:review_withdrawals',
      'finance:approve_withdrawals',
      'finance:record_payouts',
      'finance:view_ledger'
    ]);
    const canSeeRates = hasAnyAdminPermission(adminProfile, [
      'finance:manage_rates',
      'pickers:monitor_pickups',
      'admin:configure_system'
    ]);

    if (canSeeAreas) {
      void fetchAreas();
    } else {
      setLoadingAreas(false);
    }
    if (canSeePickups) {
      void fetchPickups();
    } else {
      setLoadingPickups(false);
    }
    if (canSeePickers) {
      void fetchPickers();
    } else {
      setLoadingPickers(false);
    }

    const unsubWithdrawals = canSeeWithdrawals
      ? subscribeAllWithdrawalsForAdmin((list) => {
          setAdminWithdrawals(list);
        })
      : () => {};

    if (canSeeWithdrawals) {
      void fetchFinancialGovernanceLimits()
        .then((limits) => setFinLimits(limits))
        .catch(() => null);
    }

    const unsubReconciliations = canSeeWithdrawals
      ? subscribeDailyReconciliations(setReconciliations)
      : () => {};

    const unsubRecentTxs = canSeeWithdrawals
      ? subscribeRecentWalletTransactions(setRecentTransactions)
      : () => {};

    const unsubFinanceTickets = hasAnyAdminPermission(adminProfile, [
      'finance:handle_escalated_tickets',
      'finance:view_ledger'
    ])
      ? subscribeDepartmentEscalatedTickets('finance', setEscalatedFinanceTickets)
      : () => {};

    const unsubPickerTickets = hasAnyAdminPermission(adminProfile, [
      'pickers:handle_escalated_tickets',
      'pickers:investigate_disputes'
    ])
      ? subscribeDepartmentEscalatedTickets('pickers', setEscalatedPickerTickets)
      : () => {};

    const unsubRates = canSeeRates
      ? subscribeDualScrapRates(({ customerRates, pickerRates }) => {
          setCustomerScrapRates(customerRates);
          setPickerScrapRates(pickerRates);
          setCustomerRateDrafts((prev) => {
            const next = { ...prev };
            customerRates.forEach((r) => {
              if (!next[r.category]) {
                next[r.category] = { price: String(r.pricePerKg), active: r.active, reason: '' };
              }
            });
            return next;
          });
          setPickerRateDrafts((prev) => {
            const next = { ...prev };
            pickerRates.forEach((r) => {
              if (!next[r.category]) {
                next[r.category] = { price: String(r.pricePerKg), active: r.active, reason: '' };
              }
            });
            return next;
          });
        })
      : () => {};

    const unsubRateRequests = hasAdminPermission(adminProfile, 'finance:manage_rates')
      ? subscribeScrapRateChangeRequests((list) => {
          setRateRequests(list);
        })
      : () => {};

    return () => {
      unsubWithdrawals();
      unsubReconciliations();
      unsubRecentTxs();
      unsubFinanceTickets();
      unsubPickerTickets();
      unsubRates();
      unsubRateRequests();
    };
  }, [adminProfile.uid, adminProfile.role, adminProfile.status]);

  useEffect(() => {
    if (activeTab !== 'collections' || pickups.length === 0) return;
    const inspectable = pickups.filter((p) =>
      ['inspection_submitted', 'awaiting_customer_confirmation', 'disputed', 'completed', 'Completed'].includes(p.status)
    );
    if (inspectable.length === 0) return;
    let cancelled = false;
    Promise.all(
      inspectable.slice(0, 40).map(async (p) => ({
        id: p.id,
        recs: await getPickupInspectionRecords(p.id)
      }))
    ).then((res) => {
      if (cancelled) return;
      setCollectionInspections((prev) => {
        const next = { ...prev };
        res.forEach((r) => {
          if (r.recs.length > 0) next[r.id] = r.recs;
        });
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, pickups]);

  // Copy unique code to clipboard
  const handleCopyCode = (code: string) => {
    navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2500);
  };

  // Pre-generate unique code when opening onboarding modal
  const handleOpenOnboardModal = async () => {
    const allocatedCodes = availablePickers.map(p => p.pickerCode);
    const code = await generateUniquePickerCode(allocatedCodes);
    setNewCollectorCode(code);
    setCodeValidationMsg({
      isUnique: true,
      text: 'Guaranteed 100% unique code generated. Will not be repeated.'
    });
    setNewCollectorName('');
    setNewCollectorEmail('');
    setNewCollectorPhone('');
    setNewCollectorAssignedAreaId(areas[0]?.id || '');
    if (areas[0]) {
      setNewCollectorArea(areas[0].areaName);
      setNewCollectorCity(areas[0].city);
      setNewCollectorState(areas[0].state);
    } else {
      setNewCollectorArea('');
      setNewCollectorCity('Jamui');
      setNewCollectorState('Bihar');
    }
    setNewCollectorVehicle('auto');
    setNewCollectorVehicleNumber('');
    setNewCollectorDutyState(true);
    setNewCollectorScaleCertified(true);
    setIsOnboardingPicker(true);
  };

  // Real-time validation of proposed picker code
  const handleValidatePickerCode = async (code: string) => {
    const clean = code.trim().toUpperCase();
    setNewCollectorCode(clean);
    if (!clean) {
      setCodeValidationMsg(null);
      return;
    }

    const isDuplicateLocal = availablePickers.some(p => p.pickerCode.toUpperCase() === clean);
    if (isDuplicateLocal) {
      setCodeValidationMsg({
        isUnique: false,
        text: 'This code is already assigned to another picker boy! Codes must never be repeated.'
      });
      return;
    }

    const isUniqueServer = await isPickerCodeUnique(clean);
    if (!isUniqueServer) {
      setCodeValidationMsg({
        isUnique: false,
        text: 'This code is already taken in the database. Please generate or pick another.'
      });
    } else {
      setCodeValidationMsg({
        isUnique: true,
        text: 'Code is completely unique across all registered collectors.'
      });
    }
  };

  // Save / Assign New Picker Boy
  const handleSaveNewCollector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCollectorName.trim()) {
      showToast('Please enter the Collector Full Name', 'error');
      return;
    }
    if (!newCollectorEmail.trim() || !newCollectorEmail.includes('@')) {
      showToast('Please enter a valid Gmail / Google Account address', 'error');
      return;
    }
    if (!newCollectorPhone.trim() || newCollectorPhone.trim().length < 8) {
      showToast('Please enter a valid Mobile Number (+91)', 'error');
      return;
    }
    if (!newCollectorCode.trim()) {
      showToast('Please allocate a Unique Picker Code', 'error');
      return;
    }

    if (codeValidationMsg && !codeValidationMsg.isUnique) {
      showToast('Cannot save: Picker code must be unique and not repeated!', 'error');
      return;
    }

    const selectedArea = areas.find(a => a.id === newCollectorAssignedAreaId);

    const newCollector: CollectorProfile = {
      uid: `picker_${Date.now()}`,
      name: newCollectorName.trim(),
      email: newCollectorEmail.trim().toLowerCase(),
      phone: newCollectorPhone.trim(),
      assignedAreaId: selectedArea ? selectedArea.id : undefined,
      assignedAreaName: selectedArea ? selectedArea.areaName : 'Floating / Reserve Fleet',
      defaultArea: selectedArea ? selectedArea.areaName : (newCollectorArea.trim() || 'General Territory'),
      city: selectedArea ? selectedArea.city : (newCollectorCity.trim() || 'Jamui'),
      state: selectedArea ? selectedArea.state : (newCollectorState.trim() || 'Bihar'),
      pickerCode: newCollectorCode.trim().toUpperCase(),
      isActive: true,
      isOnDuty: newCollectorDutyState,
      vehicle: newCollectorVehicle,
      vehicleNumber: newCollectorVehicleNumber.trim() || undefined,
      scaleCertified: newCollectorScaleCertified,
      capacityKg: newCollectorVehicle === 'cycle' ? 50 : newCollectorVehicle === 'thela' ? 150 : newCollectorVehicle === 'auto' ? 350 : 1000,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    try {
      await savePickerCollector(newCollector);
      await fetchPickers();
      await fetchAreas();
      setIsOnboardingPicker(false);
      showToast(
        lang === 'hi'
          ? `पिकर बॉय "${newCollector.name}" को ${selectedArea ? selectedArea.areaName : 'फ्लोटिंग फ्लीट'} में यूनिक कोड ${newCollector.pickerCode} के साथ असाइन किया गया!`
          : `Picker Boy "${newCollector.name}" assigned to ${selectedArea ? selectedArea.areaName : 'Floating Fleet'} with code ${newCollector.pickerCode}!`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to onboard collector', 'error');
    }
  };

  // Instant Area Reassignment for an assigned collector
  const handleQuickReassignArea = async (collector: CollectorProfile, targetAreaId: string) => {
    const targetArea = areas.find(a => a.id === targetAreaId) || null;
    try {
      await assignCollectorToServiceArea(collector, targetArea);
      await fetchPickers();
      await fetchAreas();
      showToast(
        lang === 'hi'
          ? `कलेक्टर "${collector.name}" को ${targetArea ? targetArea.areaName : 'फ्लोटिंग फ्लीट'} में पुनः असाइन किया गया!`
          : `Collector "${collector.name}" reassigned to ${targetArea ? targetArea.areaName : 'Floating Fleet'}!`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to reassign collector area', 'error');
    }
  };

  // Jump map to any Indian City / State / Pincode
  const handleJumpToIndiaLocation = (hub: IndianCityHub) => {
    setMapCenter(hub.coords);
    setMapZoom(13);
    setCitySearchFeedback(`Centered on ${hub.city}, ${hub.state} (PIN: ${hub.pincode})`);
    setTimeout(() => setCitySearchFeedback(null), 3000);

    if (editingArea) {
      const suggestedCode = `${hub.city.substring(0, 3).toUpperCase()}-${editingArea.areaName.replace(/\s+/g, '').substring(0, 6).toUpperCase()}-${hub.pincode}`;
      setEditingArea({
        ...editingArea,
        city: hub.city,
        state: hub.state,
        pincode: hub.pincode,
        areaCode: editingArea.areaCode.startsWith('NEW') || !editingArea.areaCode ? suggestedCode : editingArea.areaCode
      });
    }
  };

  const handleSearchCityOrPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!citySearchInput.trim()) return;

    const matched = findIndianLocation(citySearchInput);
    if (matched) {
      handleJumpToIndiaLocation(matched);
      setCitySearchInput('');
    } else {
      setCitySearchFeedback(`Could not find "${citySearchInput}". Pan map or enter exact coordinates.`);
      setTimeout(() => setCitySearchFeedback(null), 4000);
    }
  };

  // Adjust boundary box around current map center anywhere in India
  const handleGenerateBoxAroundCenter = (radiusKm: number) => {
    if (!editingArea) return;
    const newBox = generateBoundaryBox(mapCenter, radiusKm);
    setEditingArea({
      ...editingArea,
      boundary: newBox
    });
  };

  // Save Service Area (Create or Update)
  const handleSaveArea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingArea) return;

    if (!editingArea.areaName || !editingArea.city || !editingArea.state) {
      showToast('Please specify Area Name, City, and State.', 'error');
      return;
    }

    if (!editingArea.boundary || editingArea.boundary.length < 3) {
      showToast('A closed polygon boundary with at least 3 vertices is required.', 'error');
      return;
    }

    try {
      await saveServiceArea(editingArea);
      showToast(
        lang === 'hi'
          ? 'सर्विस एरिया सफलतापूर्वक सुरक्षित किया गया!'
          : `Service Area "${editingArea.areaName}" saved successfully!`,
        'success'
      );
      setEditingArea(null);
      setIsCreatingArea(false);
      await fetchAreas();
    } catch (err: any) {
      showToast(err?.message || 'Failed to save area', 'error');
    }
  };

  // Trigger in-app delete modal for service area
  const handleDeleteArea = (area: ServiceArea) => {
    setAreaToDelete(area);
  };

  // Confirmed Delete Service Area
  const confirmDeleteArea = async () => {
    if (!areaToDelete) return;
    const targetId = areaToDelete.id;
    const targetName = areaToDelete.areaName;
    try {
      await deleteServiceArea(targetId);
      setAreas(prev => prev.filter(a => a.id !== targetId));
      if (editingArea && editingArea.id === targetId) {
        setEditingArea(null);
        setIsCreatingArea(false);
      }
      setAreaToDelete(null);
      showToast(
        lang === 'hi'
          ? `सर्विस एरिया "${targetName}" सफलतापूर्वक हटा दिया गया!`
          : `Service Area "${targetName}" deleted successfully!`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete service area', 'error');
    }
  };

  // Trigger in-app delete modal for collector
  const handleDeleteCollector = (collector: CollectorProfile) => {
    setCollectorToDelete(collector);
  };

  // Confirmed Delete Collector
  const confirmDeleteCollector = async () => {
    if (!collectorToDelete) return;
    const targetUid = collectorToDelete.uid;
    const targetName = collectorToDelete.name;
    try {
      await deletePickerCollector(targetUid);
      setAvailablePickers(prev => prev.filter(p => p.uid !== targetUid));
      setCollectorToDelete(null);
      showToast(
        lang === 'hi'
          ? `कलेक्टर "${targetName}" सफलतापूर्वक हटा दिया गया!`
          : `Collector "${targetName}" removed successfully!`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete collector', 'error');
    }
  };

  // Toggle Area Active Status
  const handleToggleActive = async (area: ServiceArea) => {
    try {
      const updated = {
        ...area,
        active: !area.active
      };
      await saveServiceArea(updated);
      setAreas(prev => prev.map(a => a.id === area.id ? updated : a));
      showToast(
        `Area "${area.areaName}" is now ${updated.active ? 'Active' : 'Inactive'}`,
        'info'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to toggle area', 'error');
    }
  };

  // Manual Reassign Action
  const handleReassignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reassigningPickup || !newPickerUid) return;

    const selectedCollector = availablePickers.find(p => p.uid === newPickerUid);

    try {
      await adminReassignPickup(
        reassigningPickup.id,
        newPickerUid,
        selectedCollector ? `${selectedCollector.name} [${selectedCollector.pickerCode}]` : 'Assigned Collector',
        currentUser?.uid || 'admin',
        currentUser?.displayName || 'Authorized Administrator',
        reassignReason || 'Administrative route balancing & territory dispatch'
      );
      showToast(
        lang === 'hi'
          ? 'पिकअप सफलतापूर्वक नए पिकर बॉय को सौंपा गया!'
          : 'Pickup successfully reassigned!',
        'success'
      );
      setReassigningPickup(null);
      setNewPickerUid('');
      setReassignReason('');
      await fetchPickups();
    } catch (err: any) {
      showToast(err?.message || 'Failed to reassign pickup', 'error');
    }
  };

  // Run Automated Workflow & Role Security Matrix Tests
  const handleRunTests = async () => {
    setIsRunningTests(true);
    try {
      const [results, secResults] = await Promise.all([
        runAllAssignmentTests(),
        Promise.resolve(runAdminSecurityMatrixTests())
      ]);
      setTestResults(results);
      setSecurityResults(secResults);
    } catch (err) {
      console.error('Test execution error:', err);
    } finally {
      setIsRunningTests(false);
    }
  };

  // Filtered areas
  const filteredAreas = areas.filter(a => {
    const q = areaSearchFilter.toLowerCase();
    return (
      a.areaName.toLowerCase().includes(q) ||
      (a.city && a.city.toLowerCase().includes(q)) ||
      (a.state && a.state.toLowerCase().includes(q)) ||
      (a.pincode && a.pincode.includes(q)) ||
      a.areaCode.toLowerCase().includes(q)
    );
  });

  // Filtered pickups
  const filteredPickups = pickups.filter((p) => {
    if (selectedPickupFilter === 'all') return true;
    if (selectedPickupFilter === 'needs_review') return p.status === 'needs_area_review';
    if (selectedPickupFilter === 'reassign') return p.status === 'reassignment_required';
    return p.status?.toLowerCase() === selectedPickupFilter.toLowerCase();
  });

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      
      {/* Top Admin Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-indigo-50 text-indigo-900 border border-indigo-200 mb-2 shadow-2xs">
            <ShieldCheck className="w-4 h-4 text-indigo-700" />
            <span>
              SCRAPPAY{' '}
              {(
                SEVEN_ADMIN_BLUEPRINT.find((s) => s.role === adminProfile.role)?.title ||
                adminProfile.role
              ).toUpperCase()}{' '}
              · {adminProfile.department.toUpperCase()} DEPT
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black font-display text-slate-950 tracking-tight">
            {lang === 'hi' ? 'स्क्रैप पे सुरक्षित प्रशासन कंसोल' : 'Scrap Pay Department Console'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
            Signed in as <strong>{adminProfile.displayName}</strong> ({adminProfile.email}) · Server-verified claims &amp; audit trail active
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setIsMfaModalOpen(true)}
            className={`px-3.5 py-2 rounded-2xl border font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-colors ${
              adminProfile.mfaEnrolled
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
            }`}
          >
            <Fingerprint className="w-4 h-4" />
            <span>{adminProfile.mfaEnrolled ? 'MFA Active' : 'Enroll TOTP MFA'}</span>
          </button>
          <button
            onClick={onExitAdmin}
            className="px-4 py-2 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-md cursor-pointer transition-colors"
          >
            ← {lang === 'hi' ? 'पोर्टल पर लौटें' : 'Back to App'}
          </button>
        </div>
      </div>

      {/* Role-Scoped Admin Navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-slate-200">
        {([
          { id: 'overview', label: '🏛️ Overview' },
          { id: 'admin_accounts', label: '🛡️ 7-Admin Seats' },
          { id: 'audit_logs', label: '📜 Audit Logs' },
          { id: 'frontend_cms', label: '📣 Frontend CMS' },
          { id: 'backend_eng', label: '⚙️ Backend Eng' },
          { id: 'backend_ops', label: '📡 Backend Ops' },
          { id: 'user_dept', label: '🎧 User Support' },
          { id: 'areas', label: lang === 'hi' ? '🗺️ सर्विस एरिया (भारत)' : '🗺️ Service Areas', count: areas.length },
          { id: 'pickups', label: lang === 'hi' ? '📦 पिकअप व पुनरावंटन' : '📦 Dispatch Queue', count: pickups.length },
          { id: 'collections', label: lang === 'hi' ? '📸 संग्रह व विवाद' : '📸 Collections & Disputes', count: pickups.filter((p) => p.status === 'disputed').length },
          { id: 'withdrawals', label: lang === 'hi' ? '🏦 निकासी प्रबंधन' : '🏦 Withdrawals', count: adminWithdrawals.filter((w) => w.status === 'pending_admin_review').length },
          {
            id: 'rates',
            label: lang === 'hi' ? '⚖️ स्क्रैप दरें (ग्राहक / पिकर)' : '⚖️ Dual Scrap Rates',
            count:
              rateRequests.filter((r) => r.status === 'pending_super_admin').length ||
              SCRAP_INSPECTION_CATEGORIES.length * 2
          },
          { id: 'pickers', label: lang === 'hi' ? '🚚 पिकर बॉयज' : '🚚 Picker Boys', count: availablePickers.length },
          { id: 'testing', label: lang === 'hi' ? '🧪 टेस्ट सूट' : '🧪 Security & Workflow Tests' }
        ] as { id: AdminWorkspaceTab; label: string; count?: number }[])
          .filter((tab) => allowedTabs.includes(tab.id))
          .map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-black transition-all cursor-pointer whitespace-nowrap border ${
                  isActive
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-md shadow-emerald-600/20'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span className={`px-2 py-0.5 rounded-full text-[10px] ${
                    isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
                  }`}>
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
      </div>

      {/* =================================================================== */}
      {/* DEPARTMENT-SCOPED WORKSPACES                                        */}
      {/* =================================================================== */}
      {activeTab === 'overview' && (
        <AdminOverviewPanel
          admin={adminProfile}
          onOpenMfaModal={() => setIsMfaModalOpen(true)}
          onNavigateTab={(tab) => setActiveTab(tab)}
        />
      )}

      {activeTab === 'admin_accounts' && hasAdminPermission(adminProfile, 'admin:manage_accounts') && (
        <SuperAdminAccountsPanel
          admin={adminProfile}
          onToast={showToast}
          onRequireReauth={handleRequireReauth}
        />
      )}

      {activeTab === 'audit_logs' && hasAdminPermission(adminProfile, 'admin:view_audit_logs') && (
        <AdminAuditLogsPanel />
      )}

      {activeTab === 'frontend_cms' &&
        hasAnyAdminPermission(adminProfile, ['frontend:manage_content', 'frontend:manage_settings', 'frontend:view_monitoring']) && (
          <FrontendCmsPanel
            admin={adminProfile}
            onToast={showToast}
            onRequireReauth={handleRequireReauth}
          />
        )}

      {activeTab === 'backend_eng' &&
        hasAnyAdminPermission(adminProfile, ['backend:view_health', 'backend:manage_dev_workflows', 'backend:request_prod_deploy']) && (
          <BackendEngineeringPanel
            admin={adminProfile}
            onToast={showToast}
            onRequireReauth={handleRequireReauth}
          />
        )}

      {activeTab === 'backend_ops' &&
        hasAnyAdminPermission(adminProfile, ['ops:monitor_logs', 'ops:investigate_failures']) && (
          <BackendOpsPanel
            admin={adminProfile}
            onToast={showToast}
            onRequireReauth={handleRequireReauth}
          />
        )}

      {activeTab === 'user_dept' &&
        hasAnyAdminPermission(adminProfile, ['users:view_records', 'users:manage_tickets', 'users:assist_accounts']) && (
          <UserDepartmentPanel
            admin={adminProfile}
            onToast={showToast}
            onRequireReauth={handleRequireReauth}
          />
        )}

      {/* =================================================================== */}
      {/* TAB 1: SERVICE AREA MANAGEMENT (ALL-INDIA ADJUSTABLE)               */}
      {/* =================================================================== */}
      {activeTab === 'areas' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-black text-slate-900 font-display">
                {lang === 'hi' ? 'कॉन्फिगर किए गए सर्विस एरिया (समस्त भारत)' : 'Configured Service Areas (Pan-India)'}
              </h2>
              <p className="text-xs text-slate-500">
                {lang === 'hi'
                  ? 'भारत के किसी भी राज्य, शहर या पिन कोड के लिए क्षेत्र का नाम, सड़क, बहुभुज सीमा और प्राथमिक पिकर बॉय निर्धारित करें।'
                  : 'Define Area Name, Street, City, State, PIN code, boundary polygon and primary assigned collector.'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  const defaultCenter = mapCenter || JAMUI_CENTER_COORDS;
                  const newBox = generateBoundaryBox(defaultCenter, 2.5);
                  const newArea: ServiceArea = {
                    id: `area_${Date.now().toString().slice(-6)}`,
                    areaName: '',
                    street: '',
                    city: 'Jamui',
                    state: 'Bihar',
                    pincode: '811307',
                    areaCode: `AREA-${Date.now().toString().slice(-4)}`,
                    active: true,
                    assignedPickerUid: null,
                    assignedPickerName: null,
                    assignedPickerCode: null,
                    assignedPickerPhone: null,
                    boundary: newBox
                  };
                  setEditingArea(newArea);
                  setIsCreatingArea(true);
                }}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md shadow-emerald-600/30 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{lang === 'hi' ? 'नया एरिया बनाएं (समस्त भारत)' : 'Create New Service Area'}</span>
              </button>
            </div>
          </div>

          {/* Quick Search & Filter Toolbar */}
          <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  value={areaSearchFilter}
                  onChange={(e) => setAreaSearchFilter(e.target.value)}
                  placeholder="Filter areas by Area Name, Street, City, State, or PIN Code..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-2xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Quick India City Switcher */}
              <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto pb-1 sm:pb-0">
                <span className="text-[10px] font-black uppercase text-slate-400 whitespace-nowrap">Jump:</span>
                {['Jamui', 'Patna', 'Delhi / New Delhi', 'Mumbai', 'Bengaluru', 'Kolkata'].map(cityName => {
                  const hub = MAJOR_INDIAN_CITIES.find(c => c.city.toLowerCase().startsWith(cityName.toLowerCase().substring(0, 4)));
                  if (!hub) return null;
                  return (
                    <button
                      key={cityName}
                      type="button"
                      onClick={() => handleJumpToIndiaLocation(hub)}
                      className="px-2.5 py-1 rounded-xl bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 text-[10px] font-bold text-slate-700 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      📍 {hub.city}
                    </button>
                  );
                })}
              </div>
            </div>

            {citySearchFeedback && (
              <div className="text-[11px] font-bold text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 animate-fadeIn">
                {citySearchFeedback}
              </div>
            )}
          </div>

          {/* =============================================================== */}
          {/* CREATE / EDIT SERVICE AREA MODAL (ALL-INDIA ADJUSTABLE)         */}
          {/* =============================================================== */}
          {editingArea && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-xs">
              <div className="bg-white rounded-3xl max-w-3xl w-full p-5 sm:p-7 space-y-4 shadow-2xl border-2 border-slate-200 max-h-[92vh] overflow-y-auto">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold text-sm">
                      🗺️
                    </div>
                    <div>
                      <h3 className="font-black text-slate-900 text-base">
                        {isCreatingArea
                          ? (lang === 'hi' ? 'नया सर्विस एरिया बनाएं (भारत)' : 'Create New Service Area (Pan-India)')
                          : (lang === 'hi' ? `एरिया संपादित करें: ${editingArea.areaName}` : `Edit Service Area: ${editingArea.areaName}`)}
                      </h3>
                      <p className="text-[11px] text-slate-500 font-medium">
                        Enter street, city, state, pin code and adjust the geographic boundary on the map
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setEditingArea(null);
                      setIsCreatingArea(false);
                    }}
                    className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold"
                  >
                    ✕
                  </button>
                </div>

                <form onSubmit={handleSaveArea} className="space-y-4 text-xs">
                  
                  {/* Row 1: Area Name & Street */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-800 font-bold uppercase mb-1">
                        Area Name or Street *
                      </label>
                      <input
                        type="text"
                        required
                        value={editingArea.areaName}
                        onChange={(e) => {
                          const val = e.target.value;
                          const code = `${(editingArea.city || 'IND').substring(0, 3).toUpperCase()}-${val.replace(/\s+/g, '').substring(0, 6).toUpperCase()}-${editingArea.pincode || '000000'}`;
                          setEditingArea({
                            ...editingArea,
                            areaName: val,
                            areaCode: editingArea.areaCode.startsWith('NEW') || isCreatingArea ? code : editingArea.areaCode
                          });
                        }}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
                        placeholder="e.g. Boring Road, Connaught Place, Amrath, Indiranagar"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-800 font-bold uppercase mb-1">
                        Street Address / Locality / Landmark
                      </label>
                      <input
                        type="text"
                        value={editingArea.street || ''}
                        onChange={(e) => setEditingArea({ ...editingArea, street: e.target.value })}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
                        placeholder="e.g. Near Alankar Jewellers, Main Market Road"
                      />
                    </div>
                  </div>

                  {/* Row 2: City, State, PIN Code, Area Code */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-slate-800 font-bold uppercase mb-1">City *</label>
                      <input
                        type="text"
                        required
                        value={editingArea.city}
                        onChange={(e) => setEditingArea({ ...editingArea, city: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
                        placeholder="e.g. Patna, Jamui, Delhi"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-800 font-bold uppercase mb-1">State *</label>
                      <input
                        type="text"
                        required
                        value={editingArea.state}
                        onChange={(e) => setEditingArea({ ...editingArea, state: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
                        placeholder="e.g. Bihar, Delhi, Karnataka"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-800 font-bold uppercase mb-1">PIN Code *</label>
                      <input
                        type="text"
                        required
                        pattern="^[0-9]{6}$"
                        maxLength={6}
                        value={editingArea.pincode || ''}
                        onChange={(e) => setEditingArea({ ...editingArea, pincode: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 font-mono focus:border-emerald-600 focus:outline-none"
                        placeholder="e.g. 800001, 110001"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-800 font-bold uppercase mb-1">Area Code *</label>
                      <input
                        type="text"
                        required
                        value={editingArea.areaCode}
                        onChange={(e) => setEditingArea({ ...editingArea, areaCode: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 font-mono focus:border-emerald-600 focus:outline-none"
                        placeholder="e.g. PAT-BORING-800001"
                      />
                    </div>
                  </div>

                  {/* Primary Collector Selector (with Guaranteed Unique Picker Code) */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="block text-slate-800 font-bold uppercase">
                        Primary Assigned Picker Boy (With Unique Code) *
                      </label>
                      <span className="text-[10px] font-bold text-slate-500">
                        {availablePickers.length} collectors registered
                      </span>
                    </div>

                    <select
                      value={editingArea.assignedPickerUid || ''}
                      onChange={(e) => {
                        const selUid = e.target.value;
                        if (!selUid) {
                          setEditingArea({
                            ...editingArea,
                            assignedPickerUid: null,
                            assignedPickerName: null,
                            assignedPickerCode: null,
                            assignedPickerPhone: null
                          });
                          return;
                        }
                        const p = availablePickers.find(pick => pick.uid === selUid);
                        setEditingArea({
                          ...editingArea,
                          assignedPickerUid: selUid,
                          assignedPickerName: p ? p.name : null,
                          assignedPickerCode: p ? p.pickerCode : null,
                          assignedPickerPhone: p ? p.phone : null
                        });
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white"
                    >
                      <option value="">-- No Assigned Collector --</option>
                      {availablePickers.map((p) => (
                        <option key={p.uid} value={p.uid}>
                          {p.name} [{p.pickerCode}] - {p.vehicle ? p.vehicle.toUpperCase() : 'AUTO'} ({p.city}{p.defaultArea ? `, ${p.defaultArea}` : ''})
                        </option>
                      ))}
                    </select>

                    {availablePickers.length === 0 && (
                      <p className="text-[11px] text-amber-800 bg-amber-50 p-2.5 rounded-xl border border-amber-200">
                        ℹ️ No registered collectors yet. You can keep this unassigned, onboard a collector in the &quot;Collector Directory (Unique Codes)&quot; tab, or have collectors register in the Picker Boy Portal.
                      </p>
                    )}

                    {editingArea.assignedPickerCode && (
                      <div className="flex items-center gap-2 text-[11px] text-emerald-900 bg-emerald-100/70 px-3 py-1.5 rounded-xl border border-emerald-200">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span>
                          Assigned Collector Unique Code: <strong className="font-mono">{editingArea.assignedPickerCode}</strong>
                        </span>
                      </div>
                    )}
                  </div>

                  {/* =========================================================== */}
                  {/* ALL-INDIA INTERACTIVE MAP & POLYGON BOUNDARY ADJUSTER       */}
                  {/* =========================================================== */}
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="font-black text-slate-800 uppercase text-[11px] flex items-center gap-1.5">
                        <Compass className="w-3.5 h-3.5 text-emerald-600" />
                        <span>All-India Geographic Boundary Polygon</span>
                      </span>

                      {/* City/PIN Search on Map */}
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={citySearchInput}
                          onChange={(e) => setCitySearchInput(e.target.value)}
                          placeholder="Search Indian City or PIN..."
                          className="px-2.5 py-1 rounded-lg border border-slate-300 text-[11px] font-bold w-44"
                        />
                        <button
                          type="button"
                          onClick={handleSearchCityOrPin}
                          className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-bold text-[10px] cursor-pointer"
                        >
                          Find
                        </button>
                      </div>
                    </div>

                    {/* Polygon Boundary Generators & Presets */}
                    <div className="flex flex-wrap items-center gap-1.5 bg-slate-50 p-2.5 rounded-2xl border border-slate-200">
                      <span className="text-[10px] font-black uppercase text-slate-500 mr-1">Quick Boundary:</span>
                      
                      <button
                        type="button"
                        onClick={() => handleGenerateBoxAroundCenter(1.5)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:border-emerald-500 text-[10px] font-bold text-slate-800 cursor-pointer shadow-2xs"
                      >
                        📐 1.5 km Box
                      </button>

                      <button
                        type="button"
                        onClick={() => handleGenerateBoxAroundCenter(3.0)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:border-emerald-500 text-[10px] font-bold text-slate-800 cursor-pointer shadow-2xs"
                      >
                        📐 3.0 km Box
                      </button>

                      <button
                        type="button"
                        onClick={() => handleGenerateBoxAroundCenter(5.0)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:border-emerald-500 text-[10px] font-bold text-slate-800 cursor-pointer shadow-2xs"
                      >
                        📐 5.0 km Box
                      </button>

                      {/* Center to entered city if matched */}
                      {editingArea.city && (
                        <button
                          type="button"
                          onClick={() => {
                            const hub = findIndianLocation(editingArea.city);
                            if (hub) handleJumpToIndiaLocation(hub);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-[10px] font-black text-emerald-900 border border-emerald-300 cursor-pointer shadow-2xs ml-auto"
                        >
                          🎯 Center on {editingArea.city}
                        </button>
                      )}
                    </div>

                    {/* Interactive Google Map with Polygon Boundary */}
                    <div className="w-full h-56 sm:h-64 rounded-2xl overflow-hidden border border-slate-300 relative shadow-inner">
                      <APIProvider apiKey={apiKey} language={lang} region="IN">
                        <GoogleMap
                          mapId="ADMIN_AREA_MAP_ID"
                          internalUsageAttributionIds={['gmp_git_agentskills_v1']}
                          style={{ width: '100%', height: '100%' }}
                          center={mapCenter}
                          zoom={mapZoom}
                          gestureHandling="greedy"
                          disableDefaultUI={false}
                          onClick={(e: any) => {
                            if (e.detail?.latLng) {
                              const clickedPt: LatLng = {
                                lat: Number(e.detail.latLng.lat.toFixed(5)),
                                lng: Number(e.detail.latLng.lng.toFixed(5))
                              };
                              setEditingArea({
                                ...editingArea,
                                boundary: [...editingArea.boundary, clickedPt]
                              });
                            }
                          }}
                        >
                          {editingArea.boundary.map((vertex, i) => (
                            <AdvancedMarker
                              key={`vertex_${i}`}
                              position={vertex}
                              title={`Vertex ${i + 1}: ${vertex.lat.toFixed(5)}, ${vertex.lng.toFixed(5)}`}
                            >
                              <div className="flex flex-col items-center">
                                <div className="w-6 h-6 rounded-full bg-emerald-600 text-white font-mono font-black text-[10px] flex items-center justify-center border-2 border-white shadow-md">
                                  {i + 1}
                                </div>
                              </div>
                            </AdvancedMarker>
                          ))}
                        </GoogleMap>
                      </APIProvider>

                      <div className="absolute top-2 left-2 bg-slate-900/90 text-white px-2.5 py-1 rounded-lg text-[10px] font-mono border border-slate-700">
                        Map Center: {mapCenter.lat.toFixed(4)}° N, {mapCenter.lng.toFixed(4)}° E | {editingArea.boundary.length} Vertices
                      </div>

                      <div className="absolute bottom-2 right-2 bg-white/95 text-slate-800 px-2 py-1 rounded-lg text-[9px] font-bold border border-slate-300 shadow">
                        💡 Click anywhere on map to add vertex
                      </div>
                    </div>

                    {/* Vertex Coordinate Editor */}
                    <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                        <span>Polygon Vertices ({editingArea.boundary.length})</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const last = editingArea.boundary[editingArea.boundary.length - 1];
                              const newPt: LatLng = last
                                ? { lat: Number((last.lat + 0.005).toFixed(5)), lng: Number((last.lng + 0.005).toFixed(5)) }
                                : { ...mapCenter };
                              setEditingArea({ ...editingArea, boundary: [...editingArea.boundary, newPt] });
                            }}
                            className="text-[10px] font-black text-emerald-700 hover:text-emerald-800 underline cursor-pointer"
                          >
                            + Add Point
                          </button>
                          {editingArea.boundary.length > 3 && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingArea({
                                  ...editingArea,
                                  boundary: editingArea.boundary.slice(0, -1)
                                });
                              }}
                              className="text-[10px] font-bold text-rose-600 hover:text-rose-700 underline cursor-pointer ml-2"
                            >
                              - Remove Last
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-32 overflow-y-auto pr-1">
                        {editingArea.boundary.map((pt, i) => (
                          <div key={i} className="flex items-center gap-1 bg-white p-1.5 rounded-xl border border-slate-200 text-[10px] font-mono">
                            <span className="w-5 text-center font-bold text-emerald-700">#{i + 1}</span>
                            <input
                              type="number"
                              step="0.00001"
                              value={pt.lat}
                              onChange={(e) => {
                                const newBound = [...editingArea.boundary];
                                newBound[i] = { ...newBound[i], lat: parseFloat(e.target.value) || pt.lat };
                                setEditingArea({ ...editingArea, boundary: newBound });
                              }}
                              className="w-1/2 px-1.5 py-0.5 border border-slate-200 rounded font-mono text-[10px]"
                              title="Latitude"
                            />
                            <input
                              type="number"
                              step="0.00001"
                              value={pt.lng}
                              onChange={(e) => {
                                const newBound = [...editingArea.boundary];
                                newBound[i] = { ...newBound[i], lng: parseFloat(e.target.value) || pt.lng };
                                setEditingArea({ ...editingArea, boundary: newBound });
                              }}
                              className="w-1/2 px-1.5 py-0.5 border border-slate-200 rounded font-mono text-[10px]"
                              title="Longitude"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Active Toggle */}
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="checkbox"
                      id="areaActiveToggle"
                      checked={editingArea.active}
                      onChange={(e) => setEditingArea({ ...editingArea, active: e.target.checked })}
                      className="w-4 h-4 rounded text-emerald-600 cursor-pointer"
                    />
                    <label htmlFor="areaActiveToggle" className="font-bold text-slate-800 cursor-pointer">
                      Service Area Active (Accepting customer orders in this territory)
                    </label>
                  </div>

                  {/* Modal Action Buttons */}
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-3 border-t border-slate-100">
                    {!isCreatingArea ? (
                      <button
                        type="button"
                        onClick={() => handleDeleteArea(editingArea)}
                        className="w-full sm:w-auto py-2.5 px-3.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 font-bold flex items-center justify-center gap-1.5 cursor-pointer text-xs"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>{lang === 'hi' ? 'यह एरिया हटाएं' : 'Delete This Area'}</span>
                      </button>
                    ) : <div />}

                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingArea(null);
                          setIsCreatingArea(false);
                        }}
                        className="flex-1 sm:flex-none py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                      >
                        {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                      </button>
                      <button
                        type="submit"
                        className="flex-1 sm:flex-none py-2.5 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md shadow-emerald-600/30 cursor-pointer"
                      >
                        {lang === 'hi' ? 'सर्विस एरिया सुरक्षित करें' : 'Save Service Area'}
                      </button>
                    </div>
                  </div>

                </form>
              </div>
            </div>
          )}

          {/* Service Areas Grid */}
          {loadingAreas ? (
            <div className="p-8 text-center text-slate-500 text-xs">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-emerald-600" />
              <span>Loading configured service areas...</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {filteredAreas.map((area) => (
                <div
                  key={area.id}
                  className={`bg-white rounded-3xl border-2 p-5 space-y-4 shadow-xs transition-all ${
                    area.active ? 'border-emerald-200' : 'border-slate-200 opacity-70'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-black text-slate-950 text-base">{area.areaName}</span>
                        <span className="font-mono text-[10px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full font-bold">
                          {area.areaCode}
                        </span>
                      </div>
                      
                      {area.street && (
                        <p className="text-xs text-slate-600 mt-0.5">
                          📍 {area.street}
                        </p>
                      )}

                      <p className="text-[11px] text-slate-500 font-medium">
                        {area.city}, {area.state} {area.pincode ? `(PIN: ${area.pincode})` : ''}
                      </p>
                    </div>

                    <button
                      onClick={() => handleToggleActive(area)}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider cursor-pointer transition-colors ${
                        area.active
                          ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                          : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                      }`}
                    >
                      {area.active ? 'Active' : 'Inactive'}
                    </button>
                  </div>

                  {/* Assigned Primary Collector (with Unique Code Badge) */}
                  <div className="p-3 rounded-2xl bg-slate-50 text-xs space-y-1.5 border border-slate-100">
                    <span className="text-[10px] font-bold text-slate-500 uppercase block">
                      Primary Assigned Collector
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">
                        {area.assignedPickerName || 'Unassigned (Manual Dispatch)'}
                      </span>
                      {area.assignedPickerCode && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 font-mono font-black text-[10px] border border-emerald-300">
                          {area.assignedPickerCode}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Polygon Boundary Specs */}
                  <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                    <span>Vertices: {area.boundary?.length || 0}</span>
                    <span>Pan-India Ready</span>
                  </div>

                  {/* Area Card Actions */}
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                    <button
                      onClick={() => {
                        setEditingArea(area);
                        setIsCreatingArea(false);
                        if (area.boundary && area.boundary[0]) {
                          setMapCenter(area.boundary[0]);
                          setMapZoom(13);
                        }
                      }}
                      className="flex-1 py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>Edit Area</span>
                    </button>

                    <button
                      onClick={() => handleDeleteArea(area)}
                      className="p-2 rounded-xl text-rose-600 hover:bg-rose-50 border border-rose-200 cursor-pointer"
                      title="Delete Area"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: PICKUPS & DISPATCH MANAGEMENT (FEATURE 7)                    */}
      {/* =================================================================== */}
      {activeTab === 'pickups' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-black text-slate-900 font-display">
                Pickup Requests &amp; Dispatch Monitoring
              </h2>
              <p className="text-xs text-slate-500">
                Inspect territory allocation, review area mismatches, and reassign pickups with audit trail
              </p>
            </div>

            {/* Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {[
                { id: 'all', label: 'All' },
                { id: 'pending', label: 'Pending' },
                { id: 'assigned', label: 'Assigned' },
                { id: 'accepted', label: 'Accepted' },
                { id: 'needs_review', label: 'Area Review' },
                { id: 'reassign', label: 'Reassignment' }
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setSelectedPickupFilter(f.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                    selectedPickupFilter === f.id
                      ? 'bg-slate-900 text-white shadow-xs font-black'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Pickups Table / Cards */}
          {loadingPickups ? (
            <div className="p-8 text-center text-slate-500 text-xs">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-emerald-600" />
              <span>Loading pickup requests...</span>
            </div>
          ) : filteredPickups.length === 0 ? (
            <div className="bg-white rounded-3xl p-8 text-center border border-slate-200 space-y-2">
              <div className="text-2xl">📦</div>
              <p className="text-xs font-bold text-slate-600">No pickups match the selected filter.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredPickups.map((pickup) => (
                <div
                  key={pickup.id}
                  className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-black text-sm text-slate-950">{pickup.id}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-900">
                        {pickup.status}
                      </span>
                      {pickup.areaMismatch && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-100 text-amber-900 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3 text-amber-600" />
                          <span>Area Mismatch</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-xs font-bold text-slate-500">
                      <span>📅 {pickup.date}</span>
                      <span>⏰ {pickup.slot}</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Customer &amp; Address</span>
                      <span className="font-bold text-slate-900 block">{pickup.customerName || 'Customer'}</span>
                      <span className="text-slate-600">{pickup.address} {pickup.landmark ? `(Near ${pickup.landmark})` : ''}</span>
                    </div>

                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Resolved Area &amp; Method</span>
                      <span className="font-bold text-slate-900 block">
                        {pickup.finalAreaName || pickup.detectedAreaName || 'Unresolved Area'}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        Method: {pickup.assignmentMethod || 'automatic'}
                      </span>
                    </div>

                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Assigned Collector</span>
                      <span className="font-bold text-slate-900 block">
                        {pickup.assignedPickerName || (pickup.assignedPickerUid ? `Collector (${pickup.assignedPickerUid})` : 'Unassigned')}
                      </span>
                      <button
                        onClick={() => {
                          setReassigningPickup(pickup);
                          setNewPickerUid(pickup.assignedPickerUid || '');
                        }}
                        className="text-[11px] font-black text-indigo-600 hover:text-indigo-800 underline cursor-pointer mt-0.5 inline-block"
                      >
                        Reassign Collector →
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Reassign Modal */}
          {reassigningPickup && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
              <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border-2 border-slate-200">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <h3 className="font-black text-slate-900 text-sm">
                    Reassign Collector for {reassigningPickup.id}
                  </h3>
                  <button
                    onClick={() => setReassigningPickup(null)}
                    className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 font-bold"
                  >
                    ✕
                  </button>
                </div>

                <form onSubmit={handleReassignSubmit} className="space-y-3 text-xs">
                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">
                      Select Eligible Picker Boy (With Unique Code)
                    </label>
                    <select
                      value={newPickerUid}
                      onChange={(e) => setNewPickerUid(e.target.value)}
                      required
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                    >
                      <option value="">-- Choose Collector --</option>
                      {availablePickers.map((p) => (
                        <option key={p.uid} value={p.uid}>
                          {p.name} [{p.pickerCode}] - {p.city} ({p.defaultArea})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-bold uppercase mb-1">
                      Reason for Reassignment
                    </label>
                    <input
                      type="text"
                      value={reassignReason}
                      onChange={(e) => setReassignReason(e.target.value)}
                      placeholder="e.g. Primary collector off duty, vehicle full"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setReassigningPickup(null)}
                      className="py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black shadow-md cursor-pointer"
                    >
                      Confirm Reassignment
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: ASSIGN PICKER BOYS (GMAIL, MOBILE, AREA, UNIQUE CODE)        */}
      {/* =================================================================== */}
      {activeTab === 'pickers' && (() => {
        const filteredPickers = availablePickers.filter((picker) => {
          const q = pickerSearchQuery.toLowerCase().trim();
          const matchesQuery =
            !q ||
            picker.name.toLowerCase().includes(q) ||
            (picker.email && picker.email.toLowerCase().includes(q)) ||
            picker.phone.toLowerCase().includes(q) ||
            picker.pickerCode.toLowerCase().includes(q) ||
            picker.defaultArea.toLowerCase().includes(q);
          const matchesArea =
            pickerFilterAreaId === 'all' ||
            (pickerFilterAreaId === 'unassigned' ? !picker.assignedAreaId : picker.assignedAreaId === pickerFilterAreaId);
          const matchesDuty =
            pickerFilterDuty === 'all' ||
            (pickerFilterDuty === 'onduty' ? picker.isOnDuty : !picker.isOnDuty);
          return matchesQuery && matchesArea && matchesDuty;
        });

        const onDutyCount = availablePickers.filter(p => p.isOnDuty).length;
        const areasCoveredCount = new Set(availablePickers.map(p => p.assignedAreaId).filter(Boolean)).size;

        return (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-black text-slate-900 font-display">
                  {lang === 'hi' ? 'पिकर बॉय असाइनमेंट व यूनिक कोड प्रबंधन' : 'Assign & Manage Picker Boys (Unique Codes)'}
                </h2>
                <p className="text-xs text-slate-500">
                  {lang === 'hi'
                    ? 'जीमेल, मोबाइल नंबर, सर्विस एरिया और नॉन-रिपीटिंग यूनिक कोड (PB-XXXXX) के साथ पिकर बॉय नियुक्त करें।'
                    : 'Assign collectors with Gmail (Google Sign-In sync), mobile number, service area, and non-repeating unique code (PB-XXXXX).'}
                </p>
              </div>

              <button
                onClick={handleOpenOnboardModal}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-md shadow-amber-500/20 cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{lang === 'hi' ? 'नया पिकर बॉय असाइन करें' : 'Assign New Picker Boy'}</span>
              </button>
            </div>

            {/* Summary KPI Strip */}
            <div className="grid grid-cols-3 gap-3">
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
                <span className="text-[10px] font-black uppercase text-slate-500 block">Total Assigned</span>
                <span className="text-xl font-black text-slate-950 font-mono">{availablePickers.length}</span>
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
                <span className="text-[10px] font-black uppercase text-emerald-700 block">On-Duty Ready</span>
                <span className="text-xl font-black text-emerald-700 font-mono">{onDutyCount}</span>
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs">
                <span className="text-[10px] font-black uppercase text-indigo-700 block">Areas Covered</span>
                <span className="text-xl font-black text-indigo-700 font-mono">{areasCoveredCount}</span>
              </div>
            </div>

            {/* Assign / Onboarding Modal */}
            {isOnboardingPicker && (
              <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
                <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl border-2 border-slate-200 max-h-[92vh] overflow-y-auto">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center font-black text-sm">
                        🚚
                      </div>
                      <div>
                        <h3 className="font-black text-slate-900 text-base">
                          {lang === 'hi' ? 'पिकर बॉय असाइन करें' : 'Assign Picker Boy to Service Area'}
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Requires Name, Gmail, Mobile, Assigned Area &amp; Unique Code
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setIsOnboardingPicker(false)}
                      className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 font-bold cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>

                  <form onSubmit={handleSaveNewCollector} className="space-y-3.5 text-xs">
                    {/* Unique Code Display & Customizer */}
                    <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-300 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-black text-amber-950 text-[11px] uppercase">
                          Guaranteed Unique Collector Code *
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            const allocated = availablePickers.map(p => p.pickerCode);
                            const newGenerated = await generateUniquePickerCode(allocated);
                            handleValidatePickerCode(newGenerated);
                          }}
                          className="text-[10px] font-black text-amber-800 hover:text-amber-950 underline cursor-pointer"
                        >
                          ⚡ Re-Generate New Code
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          required
                          value={newCollectorCode}
                          onChange={(e) => handleValidatePickerCode(e.target.value)}
                          className="flex-1 px-3 py-2 rounded-xl border border-amber-400 font-mono font-black text-base text-amber-950 bg-white tracking-wider"
                          placeholder="e.g. PB-10492"
                        />
                        <button
                          type="button"
                          onClick={() => handleCopyCode(newCollectorCode)}
                          className="p-2 rounded-xl bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 cursor-pointer"
                          title="Copy Code"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                      </div>

                      {codeValidationMsg && (
                        <div className={`text-[10px] font-bold flex items-center gap-1.5 ${
                          codeValidationMsg.isUnique ? 'text-emerald-800' : 'text-rose-700'
                        }`}>
                          {codeValidationMsg.isUnique ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                          )}
                          <span>{codeValidationMsg.text}</span>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-slate-800 font-bold uppercase mb-1">Full Name *</label>
                        <input
                          type="text"
                          required
                          value={newCollectorName}
                          onChange={(e) => setNewCollectorName(e.target.value)}
                          placeholder="e.g. Rajesh Kumar"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                        />
                      </div>

                      <div>
                        <label className="block text-slate-800 font-bold uppercase mb-1">Mobile Number *</label>
                        <input
                          type="tel"
                          required
                          value={newCollectorPhone}
                          onChange={(e) => setNewCollectorPhone(e.target.value)}
                          placeholder="e.g. +91 9262205461"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-slate-800 font-bold uppercase mb-1">
                        Gmail / Google Account Email *
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="email"
                          required
                          value={newCollectorEmail}
                          onChange={(e) => setNewCollectorEmail(e.target.value)}
                          placeholder="e.g. picker.jamui@gmail.com"
                          className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                        />
                      </div>
                      <p className="text-[10px] text-slate-500 mt-1">
                        Used to link Firebase Google Sign-In / Email account &amp; sync assigned pickups automatically.
                      </p>
                    </div>

                    <div>
                      <label className="block text-slate-800 font-bold uppercase mb-1">
                        Area Will Given to Them (Service Territory) *
                      </label>
                      <select
                        value={newCollectorAssignedAreaId}
                        onChange={(e) => {
                          const areaId = e.target.value;
                          setNewCollectorAssignedAreaId(areaId);
                          const matched = areas.find(a => a.id === areaId);
                          if (matched) {
                            setNewCollectorArea(matched.areaName);
                            setNewCollectorCity(matched.city);
                            setNewCollectorState(matched.state);
                          } else {
                            setNewCollectorArea('Floating / Reserve Fleet');
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white"
                      >
                        <option value="">Floating / Reserve Fleet (Unassigned Area)</option>
                        {areas.map(area => (
                          <option key={area.id} value={area.id}>
                            {area.areaName} — {area.city}, {area.state} ({area.pincode})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-slate-800 font-bold uppercase mb-1">City *</label>
                        <input
                          type="text"
                          required
                          value={newCollectorCity}
                          onChange={(e) => setNewCollectorCity(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                        />
                      </div>

                      <div>
                        <label className="block text-slate-800 font-bold uppercase mb-1">State *</label>
                        <input
                          type="text"
                          required
                          value={newCollectorState}
                          onChange={(e) => setNewCollectorState(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-slate-800 font-bold uppercase mb-1">Transport Vehicle</label>
                        <select
                          value={newCollectorVehicle}
                          onChange={(e) => setNewCollectorVehicle(e.target.value as any)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white"
                        >
                          <option value="cycle">Cycle (50 kg)</option>
                          <option value="thela">Hand Cart / Thela (150 kg)</option>
                          <option value="auto">E-Rickshaw / Auto (350 kg)</option>
                          <option value="pickup">Pickup Van (1000 kg)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-slate-800 font-bold uppercase mb-1">Vehicle Plate No.</label>
                        <input
                          type="text"
                          value={newCollectorVehicleNumber}
                          onChange={(e) => setNewCollectorVehicleNumber(e.target.value)}
                          placeholder="e.g. BR-46-A-9012"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 font-mono"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newCollectorDutyState}
                          onChange={(e) => setNewCollectorDutyState(e.target.checked)}
                          className="w-4 h-4 accent-emerald-600"
                        />
                        <span className="font-bold text-slate-800">Start On-Duty (Active Dispatch)</span>
                      </label>

                      <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newCollectorScaleCertified}
                          onChange={(e) => setNewCollectorScaleCertified(e.target.checked)}
                          className="w-4 h-4 accent-emerald-600"
                        />
                        <span className="font-bold text-slate-800 flex items-center gap-1">
                          <Scale className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Digital Scale Verified</span>
                        </span>
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setIsOnboardingPicker(false)}
                        className="py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black shadow-md cursor-pointer"
                      >
                        Assign &amp; Allocate Code
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {/* Search & Filter Toolbar */}
            {availablePickers.length > 0 && (
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={pickerSearchQuery}
                    onChange={(e) => setPickerSearchQuery(e.target.value)}
                    placeholder="Search by Name, Gmail, Mobile, Code (PB-XXXXX)..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-900"
                  />
                </div>
                <select
                  value={pickerFilterAreaId}
                  onChange={(e) => setPickerFilterAreaId(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-800 bg-white"
                >
                  <option value="all">All Areas</option>
                  <option value="unassigned">Floating / Unassigned</option>
                  {areas.map(a => (
                    <option key={a.id} value={a.id}>{a.areaName}</option>
                  ))}
                </select>
                <select
                  value={pickerFilterDuty}
                  onChange={(e) => setPickerFilterDuty(e.target.value as any)}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-800 bg-white"
                >
                  <option value="all">All Duty States</option>
                  <option value="onduty">On-Duty Only</option>
                  <option value="offduty">Off-Duty Only</option>
                </select>
              </div>
            )}

            {/* Collectors List */}
            {filteredPickers.length === 0 ? (
              <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-8 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 mx-auto flex items-center justify-center font-bold text-xl">
                  👥
                </div>
                <h3 className="font-black text-slate-800 text-sm">
                  {availablePickers.length === 0 ? 'No Collectors Assigned Yet' : 'No Matching Collectors Found'}
                </h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {availablePickers.length === 0
                    ? 'Assign picker boys with their Gmail, mobile number, territory, and guaranteed non-repeating unique code (PB-XXXXX).'
                    : 'Try clearing your search query or area/duty filters.'}
                </p>
                {availablePickers.length === 0 && (
                  <button
                    type="button"
                    onClick={handleOpenOnboardModal}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs shadow-md cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Assign First Picker Boy</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredPickers.map((picker) => (
                  <div key={picker.uid} className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3.5 shadow-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-slate-950 flex items-center justify-center font-bold text-xl shrink-0">
                          🚚
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h4 className="font-black text-sm text-slate-950 truncate">{picker.name}</h4>
                            {picker.vehicle && (
                              <span className="text-[10px] uppercase font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">
                                {picker.vehicle}{picker.vehicleNumber ? ` · ${picker.vehicleNumber}` : ''}
                              </span>
                            )}
                            {picker.scaleCertified && (
                              <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-full inline-flex items-center gap-0.5">
                                <Award className="w-2.5 h-2.5" /> Scale
                              </span>
                            )}
                          </div>
                          {picker.email && (
                            <span className="text-[11px] text-indigo-700 font-semibold flex items-center gap-1 truncate mt-0.5">
                              <Mail className="w-3 h-3 shrink-0" />
                              <span className="truncate">{picker.email}</span>
                            </span>
                          )}
                          <span className="font-mono text-xs text-slate-600 flex items-center gap-1 mt-0.5">
                            <Phone className="w-3 h-3 text-slate-400" />
                            <span>{picker.phone}</span>
                          </span>
                          <span className="text-[10px] text-slate-400 block">{picker.city}, {picker.state}</span>
                        </div>
                      </div>

                      {/* Guaranteed Unique Picker Code Badge */}
                      <div className="flex flex-col items-end shrink-0">
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-950 shadow-2xs">
                          <span className="text-[10px] font-bold text-emerald-800 uppercase">CODE:</span>
                          <span className="font-mono font-black text-xs text-emerald-900 tracking-wider">
                            {picker.pickerCode}
                          </span>
                          <button
                            onClick={() => handleCopyCode(picker.pickerCode)}
                            className="hover:text-emerald-700 cursor-pointer ml-1 text-slate-500"
                            title="Copy Unique Code"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {copiedCode === picker.pickerCode && (
                          <span className="text-[9px] font-bold text-emerald-600 mt-0.5 animate-fadeIn">
                            Copied!
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="p-2.5 rounded-2xl bg-slate-50 border border-slate-100">
                        <span className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Assigned Service Area</span>
                        <select
                          value={picker.assignedAreaId || ''}
                          onChange={(e) => handleQuickReassignArea(picker, e.target.value)}
                          className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-extrabold text-slate-900"
                        >
                          <option value="">Floating / Reserve Fleet</option>
                          {areas.map(area => (
                            <option key={area.id} value={area.id}>
                              {area.areaName} ({area.pincode})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="p-2.5 rounded-2xl bg-slate-50 border border-slate-100 flex flex-col justify-center">
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">Duty State</span>
                        <span className={`font-black mt-0.5 ${picker.isOnDuty ? 'text-emerald-700' : 'text-slate-500'}`}>
                          {picker.isOnDuty ? '🟢 On Duty (Ready)' : '⚪ Off Duty'}
                        </span>
                      </div>
                    </div>

                    {/* Duty Toggle, Delete and Token status */}
                    <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={async () => {
                            const updated = { ...picker, isOnDuty: !picker.isOnDuty, updatedAt: new Date().toISOString() };
                            setAvailablePickers(prev => prev.map(p => p.uid === picker.uid ? updated : p));
                            await savePickerCollector(updated);
                          }}
                          className={`px-3 py-1 rounded-xl text-[10px] font-black uppercase cursor-pointer ${
                            picker.isOnDuty
                              ? 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                              : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                          }`}
                        >
                          {picker.isOnDuty ? 'Toggle Off-Duty' : 'Toggle On-Duty'}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeleteCollector(picker)}
                          className="p-1.5 rounded-xl text-rose-600 hover:bg-rose-50 border border-rose-200 cursor-pointer"
                          title="Delete Collector"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-lg">
                        Cap: {picker.capacityKg || 350} kg
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* =================================================================== */}
      {/* TAB 4: FINANCIAL GOVERNANCE, 4-STAGE WITHDRAWALS & RECONCILIATION   */}
      {/* =================================================================== */}
      {activeTab === 'withdrawals' && (() => {
        const filteredWds = adminWithdrawals.filter((w) =>
          withdrawalFilter === 'all' ? true : w.status === withdrawalFilter
        );
        const isSuperAdmin = adminProfile.role === 'super_admin';
        return (
          <div className="space-y-6">
            {/* Configurable Payout Limits & Separation Policy */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!isSuperAdmin) return;
                setSavingLimits(true);
                try {
                  const ran = await executeWithReauthFallback('Update Financial Governance Limits', async () => {
                    const updated = await saveFinancialGovernanceLimits({
                      standardMaxAmount: finLimits.standardMaxAmount,
                      highValueThreshold: finLimits.highValueThreshold,
                      dailyPayoutLimit: finLimits.dailyPayoutLimit,
                      requireSeparatePreparerAndApprover: finLimits.requireSeparatePreparerAndApprover
                    });
                    setFinLimits(updated);
                    showToast('Financial payout ceilings & separation-of-duties settings saved.', 'success');
                  });
                  if (!ran) return;
                } catch (err: any) {
                  showToast(err?.message || 'Could not save financial governance limits.', 'error');
                } finally {
                  setSavingLimits(false);
                }
              }}
              className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3 text-xs"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-black text-slate-950">
                    Financial Governance Limits &amp; 4-Stage Duty Separation Policy
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Withdrawals above ₹{finLimits.highValueThreshold} (or ₹{finLimits.standardMaxAmount}) automatically require additional Super Admin co-approval. Financial admins cannot modify their own permissions.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 text-[10px] font-bold uppercase self-start">
                  {isSuperAdmin ? 'Super Admin Editable' : 'Read-Only Enforced Limits'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                    Standard Max Payout (₹)
                  </label>
                  <input
                    type="number"
                    min={100}
                    disabled={!isSuperAdmin}
                    value={finLimits.standardMaxAmount}
                    onChange={(e) => setFinLimits({ ...finLimits, standardMaxAmount: Number(e.target.value) || 0 })}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-300 font-mono font-bold disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                    High-Value Super Admin Threshold (₹)
                  </label>
                  <input
                    type="number"
                    min={100}
                    disabled={!isSuperAdmin}
                    value={finLimits.highValueThreshold}
                    onChange={(e) => setFinLimits({ ...finLimits, highValueThreshold: Number(e.target.value) || 0 })}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-300 font-mono font-bold disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                    Daily Aggregate Payout Cap (₹)
                  </label>
                  <input
                    type="number"
                    min={500}
                    disabled={!isSuperAdmin}
                    value={finLimits.dailyPayoutLimit}
                    onChange={(e) => setFinLimits({ ...finLimits, dailyPayoutLimit: Number(e.target.value) || 0 })}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-300 font-mono font-bold disabled:bg-slate-50"
                  />
                </div>
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={finLimits.requireSeparatePreparerAndApprover}
                    onChange={(e) =>
                      setFinLimits({ ...finLimits, requireSeparatePreparerAndApprover: e.target.checked })
                    }
                  />
                  <span>Separate Preparer &amp; Approver</span>
                </label>
              </div>

              {isSuperAdmin && (
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingLimits}
                    className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                  >
                    {savingLimits ? 'Saving Policy...' : 'Save Financial Limits'}
                  </button>
                </div>
              )}
            </form>

            {/* Withdrawal Queue Header & Filters */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-black text-slate-900 font-display">
                  Withdrawal Requests &amp; 4-Stage Payout Queue
                </h2>
                <p className="text-xs text-slate-500">
                  Workflow: Prepare → Verify → Approve (+ Super Admin Co-Approval for high value) → Mark Paid with bank UTR reference. Settled payouts are append-only and immutable.
                </p>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'pending_admin_review', label: 'Pending' },
                  { id: 'prepared', label: 'Prepared' },
                  { id: 'verified', label: 'Verified' },
                  { id: 'awaiting_super_admin_co_approval', label: 'Needs Super Admin' },
                  { id: 'approved', label: 'Approved' },
                  { id: 'paid', label: 'Paid' },
                  { id: 'rejected', label: 'Rejected' }
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setWithdrawalFilter(f.id as any)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap ${
                      withdrawalFilter === f.id
                        ? 'bg-slate-900 text-white font-black'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredWds.length === 0 ? (
              <div className="bg-white rounded-3xl p-8 text-center border border-slate-200 text-xs text-slate-500">
                No withdrawal requests match the selected filter.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredWds.map((w) => {
                  const isHighValue =
                    w.requiresSuperAdminCoApproval ||
                    Number(w.amount || 0) >= finLimits.highValueThreshold ||
                    Number(w.amount || 0) > finLimits.standardMaxAmount;
                  const isFinalImmutable = w.status === 'paid' || w.status === 'rejected';
                  const canApproveNow =
                    w.status === 'verified' ||
                    (w.status === 'pending_admin_review' && !finLimits.requireSeparatePreparerAndApprover);

                  return (
                    <div key={w.id} className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-black text-sm text-slate-950">#{w.id}</span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                              w.status === 'paid'
                                ? 'bg-emerald-100 text-emerald-900'
                                : w.status === 'rejected'
                                ? 'bg-rose-100 text-rose-900'
                                : w.status === 'awaiting_super_admin_co_approval'
                                ? 'bg-amber-200 text-amber-950'
                                : w.status === 'approved'
                                ? 'bg-indigo-100 text-indigo-900'
                                : w.status === 'verified' || w.status === 'prepared'
                                ? 'bg-sky-100 text-sky-900'
                                : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            {w.status.replace(/_/g, ' ')}
                          </span>
                          {isHighValue && (
                            <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-800 text-[10px] font-black uppercase">
                              High-Value · Super Admin Co-Approval
                            </span>
                          )}
                          {isFinalImmutable && (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-300 text-slate-700 text-[10px] font-bold uppercase">
                              Immutable Record
                            </span>
                          )}
                        </div>
                        <span className="text-lg font-mono font-black text-emerald-800">₹{w.amount}</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div>
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Customer</span>
                          <span className="font-bold text-slate-900 block">{w.customerName}</span>
                          <span className="font-mono text-[10px] text-slate-500">UID: {w.customerUid}</span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Bank Account</span>
                          <span className="font-bold text-slate-900 block">{w.accountHolderName}</span>
                          <span className="font-mono text-[11px] text-slate-700">
                            {w.maskedAccountNumber} · IFSC {w.ifscCode}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Separation Audit Trail</span>
                          <span className="text-[11px] text-slate-600 block">
                            Requested: {w.requestedAt ? new Date(w.requestedAt).toLocaleString() : ''}
                          </span>
                          {w.preparedByEmail && (
                            <span className="font-mono text-[10px] text-slate-600 block">
                              Prepared: {w.preparedByEmail}
                            </span>
                          )}
                          {w.verifiedByEmail && (
                            <span className="font-mono text-[10px] text-slate-600 block">
                              Verified: {w.verifiedByEmail}
                            </span>
                          )}
                          {w.reviewedByAdminEmail && (
                            <span className="font-mono text-[10px] text-slate-600 block">
                              Approved/Reviewed: {w.reviewedByAdminEmail}
                            </span>
                          )}
                          {w.coApprovedBySuperAdminEmail && (
                            <span className="font-mono text-[10px] text-indigo-700 block">
                              Co-Approved (SA): {w.coApprovedBySuperAdminEmail}
                            </span>
                          )}
                          {w.payoutReference && (
                            <span className="font-mono font-bold text-[11px] text-emerald-700 block">
                              UTR: {w.payoutReference} ({w.paidByAdminEmail || ''})
                            </span>
                          )}
                          {w.rejectionReason && (
                            <span className="font-bold text-[11px] text-rose-700 block">
                              Rejected: {w.rejectionReason}
                            </span>
                          )}
                        </div>
                      </div>

                      {!isFinalImmutable &&
                        hasAnyAdminPermission(adminProfile, [
                          'finance:prepare_payouts',
                          'finance:verify_payouts',
                          'finance:approve_withdrawals',
                          'finance:record_payouts',
                          'admin:authorize_exceptional'
                        ]) && (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                            {w.status === 'pending_admin_review' &&
                              hasAdminPermission(adminProfile, 'finance:prepare_payouts') && (
                                <button
                                  type="button"
                                  disabled={wdBusyId === w.id}
                                  onClick={async () => {
                                    setWdBusyId(w.id);
                                    try {
                                      const ok = await executeWithReauthFallback(
                                        `Prepare Payout #${w.id}`,
                                        async () => {
                                          await adminPrepareWithdrawalRequest(w.id);
                                          showToast(`Withdrawal #${w.id} marked Prepared.`, 'success');
                                        }
                                      );
                                      if (!ok) return;
                                    } catch (err: any) {
                                      showToast(err?.message || 'Failed to prepare payout.', 'error');
                                    } finally {
                                      setWdBusyId(null);
                                    }
                                  }}
                                  className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-black text-xs cursor-pointer disabled:opacity-60"
                                >
                                  1. PREPARE PAYOUT
                                </button>
                              )}

                            {w.status === 'prepared' &&
                              hasAdminPermission(adminProfile, 'finance:verify_payouts') && (
                                <button
                                  type="button"
                                  disabled={wdBusyId === w.id}
                                  onClick={async () => {
                                    setWdBusyId(w.id);
                                    try {
                                      const ok = await executeWithReauthFallback(
                                        `Verify Payout #${w.id}`,
                                        async () => {
                                          await adminVerifyWithdrawalRequest(w.id);
                                          showToast(`Withdrawal #${w.id} verified and ready for approval.`, 'success');
                                        }
                                      );
                                      if (!ok) return;
                                    } catch (err: any) {
                                      showToast(err?.message || 'Failed to verify payout.', 'error');
                                    } finally {
                                      setWdBusyId(null);
                                    }
                                  }}
                                  className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white font-black text-xs cursor-pointer disabled:opacity-60"
                                >
                                  2. VERIFY DETAILS
                                </button>
                              )}

                            {canApproveNow &&
                              hasAdminPermission(adminProfile, 'finance:approve_withdrawals') && (
                                <button
                                  type="button"
                                  disabled={wdBusyId === w.id}
                                  onClick={async () => {
                                    setWdBusyId(w.id);
                                    try {
                                      const ok = await executeWithReauthFallback(
                                        `Approve Withdrawal #${w.id}`,
                                        async () => {
                                          await adminApproveWithdrawalRequest(w.id);
                                          showToast(
                                            isHighValue
                                              ? `Withdrawal #${w.id} approved and routed for Super Admin co-approval.`
                                              : `Withdrawal #${w.id} approved for bank settlement.`,
                                            'success'
                                          );
                                        }
                                      );
                                      if (!ok) return;
                                    } catch (err: any) {
                                      showToast(err?.message || 'Failed to approve withdrawal.', 'error');
                                    } finally {
                                      setWdBusyId(null);
                                    }
                                  }}
                                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs cursor-pointer disabled:opacity-60"
                                >
                                  3. APPROVE PAYOUT
                                </button>
                              )}

                            {w.status === 'awaiting_super_admin_co_approval' &&
                              (isSuperAdmin ? (
                                <button
                                  type="button"
                                  disabled={wdBusyId === w.id}
                                  onClick={async () => {
                                    setWdBusyId(w.id);
                                    try {
                                      const ok = await executeWithReauthFallback(
                                        `Super Admin Co-Approve #${w.id}`,
                                        async () => {
                                          await adminCoApproveWithdrawalRequest(w.id);
                                          showToast(`High-value withdrawal #${w.id} co-approved by Super Admin.`, 'success');
                                        }
                                      );
                                      if (!ok) return;
                                    } catch (err: any) {
                                      showToast(err?.message || 'Super Admin co-approval failed.', 'error');
                                    } finally {
                                      setWdBusyId(null);
                                    }
                                  }}
                                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs cursor-pointer disabled:opacity-60"
                                >
                                  CO-APPROVE HIGH-VALUE (SUPER ADMIN)
                                </button>
                              ) : (
                                <span className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 font-bold text-[11px]">
                                  Awaiting Super Admin High-Value Co-Approval
                                </span>
                              ))}

                            {w.status === 'approved' &&
                              hasAdminPermission(adminProfile, 'finance:record_payouts') && (
                                <button
                                  type="button"
                                  disabled={wdBusyId === w.id}
                                  onClick={() => {
                                    setMarkPaidTarget(w);
                                    setUtrInput('');
                                  }}
                                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs cursor-pointer disabled:opacity-60"
                                >
                                  4. MARK AS PAID (Enter UTR)
                                </button>
                              )}

                            {hasAdminPermission(adminProfile, 'finance:approve_withdrawals') && (
                              <button
                                type="button"
                                disabled={wdBusyId === w.id}
                                onClick={() => {
                                  setRejectTarget(w);
                                  setRejectReasonInput('');
                                }}
                                className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-black text-xs cursor-pointer disabled:opacity-60"
                              >
                                REJECT &amp; REFUND
                              </button>
                            )}
                          </div>
                        )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Daily Transaction Reconciliation Engine */}
            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-black text-slate-950">
                    Daily Financial Transaction Reconciliation
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Computes immutable credits, withdrawal reserves, refunds, adjustments, and flags paid payouts missing bank UTR references.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    value={reconDate}
                    onChange={(e) => setReconDate(e.target.value)}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={runningRecon || !reconDate}
                    onClick={async () => {
                      setRunningRecon(true);
                      try {
                        const rec = await runDailyFinancialReconciliation(reconDate);
                        showToast(
                          `Reconciliation for ${rec.dateKey}: ${rec.status.toUpperCase()} (${rec.transactionCount} tx, ${rec.withdrawalCount} payouts).`,
                          rec.status === 'balanced' ? 'success' : 'info'
                        );
                      } catch (err: any) {
                        showToast(err?.message || 'Reconciliation failed.', 'error');
                      } finally {
                        setRunningRecon(false);
                      }
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    {runningRecon ? 'Reconciling...' : 'Run Reconciliation'}
                  </button>
                </div>
              </div>

              {reconciliations.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Credits</th>
                        <th className="py-2 pr-3">Paid Out</th>
                        <th className="py-2 pr-3">Refunds / Adj</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2">Auditor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reconciliations.slice(0, 10).map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 pr-3 font-mono font-bold text-slate-900">{r.dateKey}</td>
                          <td className="py-2 pr-3 font-mono text-emerald-700">₹{r.creditsTotal}</td>
                          <td className="py-2 pr-3 font-mono text-slate-800">₹{r.withdrawalsPaidTotal}</td>
                          <td className="py-2 pr-3 font-mono text-slate-600">
                            ₹{r.refundsTotal} / ₹{r.adjustmentsTotal}
                          </td>
                          <td className="py-2 pr-3">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                r.status === 'balanced'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {r.status.replace(/_/g, ' ')}
                            </span>
                            {r.discrepancyNotes && (
                              <span className="block text-[10px] text-rose-700 mt-0.5">{r.discrepancyNotes}</span>
                            )}
                          </td>
                          <td className="py-2 text-[11px] font-mono text-slate-500">{r.reconciledByEmail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-slate-400">No daily reconciliation reports generated yet.</p>
              )}
            </div>

            {/* Append-Only Ledger Reversals & Adjustments (Super Admin Authorized) */}
            {isSuperAdmin && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const numAmt = Number(adjAmount);
                  if (!adjUserId.trim() || !adjRefTxId.trim() || !Number.isFinite(numAmt) || numAmt <= 0) {
                    showToast('Select a referenced transaction and valid adjustment amount > 0.', 'error');
                    return;
                  }
                  setAdjBusy(true);
                  try {
                    const ok = await executeWithReauthFallback('Append Immutable Ledger Reversal/Adjustment', async () => {
                      const res = await createAppendOnlyLedgerAdjustment({
                        userId: adjUserId.trim(),
                        entryKind: adjKind,
                        direction: adjDirection,
                        amount: numAmt,
                        referenceTransactionId: adjRefTxId.trim(),
                        reason: adjReason.trim()
                      });
                      setAdjAmount('');
                      setAdjReason('');
                      showToast(
                        `Append-only entry ${res.transaction.uniqueTxId || res.transaction.id} recorded (New Balance: ₹${res.newBalance}).`,
                        'success'
                      );
                    });
                    if (!ok) return;
                  } catch (err: any) {
                    showToast(err?.message || 'Failed to append ledger reversal/adjustment.', 'error');
                  } finally {
                    setAdjBusy(false);
                  }
                }}
                className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3 text-xs"
              >
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <div>
                    <h3 className="text-sm font-black text-slate-950">
                      Append-Only Ledger Reversal &amp; Exceptional Adjustment (Super Admin Only)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Completed transactions are never modified or deleted. Corrections create referenced <code className="font-mono">REV_*</code> / <code className="font-mono">ADJ_*</code> compensating ledger entries.
                    </p>
                  </div>
                </div>

                {recentTransactions.length > 0 && (
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                      Quick-Pick Recent Wallet Transaction
                    </label>
                    <select
                      value={adjRefTxId}
                      onChange={(e) => {
                        const tx = recentTransactions.find((t) => t.id === e.target.value);
                        if (tx) {
                          setAdjRefTxId(tx.id);
                          setAdjUserId(tx.userId);
                          setAdjAmount(String(tx.amount));
                        } else {
                          setAdjRefTxId(e.target.value);
                        }
                      }}
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs"
                    >
                      <option value="">-- Select original transaction (or type ID manually below) --</option>
                      {recentTransactions.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.uniqueTxId || t.id} · User {t.userId.slice(0, 8)}… · {t.type.toUpperCase()} ₹{t.amount} ({t.title})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                  <select
                    value={adjKind}
                    onChange={(e) => setAdjKind(e.target.value as any)}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-bold"
                  >
                    <option value="reversal">Ledger Reversal (REV_*)</option>
                    <option value="adjustment">Adjustment (ADJ_*)</option>
                  </select>
                  <select
                    value={adjDirection}
                    onChange={(e) => setAdjDirection(e.target.value as any)}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-bold"
                  >
                    <option value="credit">Credit (+ Balance)</option>
                    <option value="debit">Debit (− Balance)</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={adjUserId}
                    onChange={(e) => setAdjUserId(e.target.value)}
                    placeholder="Customer UID"
                    className="px-3 py-1.5 rounded-xl border border-slate-300 font-mono"
                  />
                  <input
                    type="text"
                    required
                    value={adjRefTxId}
                    onChange={(e) => setAdjRefTxId(e.target.value)}
                    placeholder="Original Tx ID"
                    className="px-3 py-1.5 rounded-xl border border-slate-300 font-mono"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={adjAmount}
                    onChange={(e) => setAdjAmount(e.target.value)}
                    placeholder="Amount ₹"
                    className="px-3 py-1.5 rounded-xl border border-slate-300 font-mono font-bold"
                  />
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={adjReason}
                    onChange={(e) => setAdjReason(e.target.value)}
                    placeholder="Detailed audit reason for this reversal/adjustment (min 6 chars)..."
                    className="flex-1 px-3 py-1.5 rounded-xl border border-slate-300"
                  />
                  <button
                    type="submit"
                    disabled={adjBusy}
                    className="px-4 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    {adjBusy ? 'Posting...' : 'Append Compensating Entry'}
                  </button>
                </div>
              </form>
            )}

            {/* Escalated Financial Support Tickets Queue */}
            {escalatedFinanceTickets.length > 0 && (
              <div className="bg-white rounded-3xl border border-indigo-200 p-5 shadow-xs space-y-3 text-xs">
                <h3 className="text-sm font-black text-indigo-950">
                  Escalated Payment Dispute Tickets ({escalatedFinanceTickets.length})
                </h3>
                <div className="space-y-2.5">
                  {escalatedFinanceTickets.map((t) => (
                    <div key={t.id} className="p-3.5 rounded-2xl bg-indigo-50/50 border border-indigo-200 space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-bold text-slate-950">
                          {t.subject} <span className="font-mono text-slate-500">(#{t.id})</span>
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white border border-indigo-200 font-bold uppercase text-[10px]">
                          {t.priority || 'medium'} · {t.status}
                        </span>
                      </div>
                      <p className="text-slate-700">{t.description}</p>
                      <div className="text-[11px] text-slate-500">
                        Customer: {t.customerName} ({t.customerEmailMasked || t.customerUid})
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={escalatedReplyDraft[t.id] || ''}
                          onChange={(e) => setEscalatedReplyDraft({ ...escalatedReplyDraft, [t.id]: e.target.value })}
                          placeholder="Reply to customer / add internal financial finding..."
                          className="flex-1 px-3 py-1.5 rounded-lg border border-indigo-200 bg-white"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const msg = (escalatedReplyDraft[t.id] || '').trim();
                            if (msg.length < 2) return;
                            try {
                              await replyToSupportTicket({ ticketId: t.id, message: msg });
                              setEscalatedReplyDraft({ ...escalatedReplyDraft, [t.id]: '' });
                              showToast('Customer response sent for payment dispute ticket.', 'success');
                            } catch (err: any) {
                              showToast(err?.message || 'Failed to reply.', 'error');
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] cursor-pointer"
                        >
                          Reply Customer
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await addSupportTicketInternalNote({
                                ticketId: t.id,
                                note: (escalatedNoteDraft[t.id] || escalatedReplyDraft[t.id] || 'Financial verification completed.').trim()
                              });
                              await manageSupportTicketOrAccount({
                                ticketId: t.id,
                                status: 'resolved',
                                resolutionNotes:
                                  (escalatedReplyDraft[t.id] || 'Resolved by Financial Department Admin').trim()
                              });
                              showToast(`Escalated ticket #${t.id} resolved.`, 'success');
                            } catch (err: any) {
                              showToast(err?.message || 'Could not resolve ticket.', 'error');
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
                        >
                          Mark Resolved
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* =================================================================== */}
      {/* TAB 5: COLLECTION MANAGEMENT & DISPUTE RESOLUTION (PART 10)         */}
      {/* =================================================================== */}
      {activeTab === 'collections' && (() => {
        const filteredCols = pickups.filter((p) => {
          if (collectionFilter === 'all') return true;
          if (collectionFilter === 'completed') return p.status === 'completed' || p.status === 'Completed';
          return p.status === collectionFilter;
        });

        const totalCredits = pickups
          .filter((p) => p.walletCredited || p.status === 'completed' || p.status === 'Completed')
          .reduce((acc, p) => acc + (p.totalPayout || 0), 0);

        const categoryWeights: Record<string, number> = {};
        pickups.forEach((p) => {
          if (p.verifiedCategory && typeof p.actualWeightKg === 'number') {
            categoryWeights[p.verifiedCategory] = (categoryWeights[p.verifiedCategory] || 0) + p.actualWeightKg;
          }
        });

        return (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white p-4 rounded-2xl border border-slate-200">
                <span className="text-[10px] font-black text-slate-400 uppercase block">Total Pickups</span>
                <span className="text-xl font-black font-mono text-slate-950">{pickups.length}</span>
              </div>
              <div className="bg-white p-4 rounded-2xl border border-amber-200">
                <span className="text-[10px] font-black text-amber-700 uppercase block">Awaiting Confirm</span>
                <span className="text-xl font-black font-mono text-amber-800">
                  {pickups.filter((p) => p.status === 'awaiting_customer_confirmation').length}
                </span>
              </div>
              <div className="bg-white p-4 rounded-2xl border border-rose-200">
                <span className="text-[10px] font-black text-rose-700 uppercase block">Disputed</span>
                <span className="text-xl font-black font-mono text-rose-700">
                  {pickups.filter((p) => p.status === 'disputed').length}
                </span>
              </div>
              <div className="bg-white p-4 rounded-2xl border border-emerald-200">
                <span className="text-[10px] font-black text-emerald-700 uppercase block">Settled Credits</span>
                <span className="text-xl font-black font-mono text-emerald-800">₹{totalCredits}</span>
              </div>
            </div>

            {Object.keys(categoryWeights).length > 0 && (
              <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-black text-slate-700 uppercase text-[10px]">Verified Scrap Weights:</span>
                {Object.entries(categoryWeights).map(([cat, wt]) => (
                  <span key={cat} className="px-2.5 py-1 rounded-xl bg-emerald-50 border border-emerald-200 font-bold text-emerald-900">
                    {cat}: {wt.toFixed(1)} kg
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {[
                { id: 'all', label: 'All' },
                { id: 'assigned', label: 'Assigned' },
                { id: 'accepted', label: 'Accepted' },
                { id: 'arrived', label: 'Arrived' },
                { id: 'inspection_submitted', label: 'Inspected' },
                { id: 'awaiting_customer_confirmation', label: 'Awaiting Confirm' },
                { id: 'disputed', label: 'Disputed' },
                { id: 'completed', label: 'Completed' }
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCollectionFilter(f.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap ${
                    collectionFilter === f.id
                      ? 'bg-slate-900 text-white font-black'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              {filteredCols.map((p) => {
                const insps = collectionInspections[p.id] || [];
                const latest = insps[0] || null;
                return (
                  <div key={p.id} className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-sm text-slate-950">#{p.id}</span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                            p.status === 'disputed'
                              ? 'bg-rose-100 text-rose-900'
                              : p.status === 'completed' || p.status === 'Completed'
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-indigo-100 text-indigo-900'
                          }`}
                        >
                          {p.status}
                        </span>
                        {p.walletCredited && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-600 text-white">
                            WALLET CREDITED
                          </span>
                        )}
                      </div>
                      <span className="font-mono font-black text-emerald-800 text-base">₹{p.totalPayout || 0}</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Customer</span>
                        <span className="font-bold text-slate-900 block">{p.customerName || 'Customer'}</span>
                        <span className="text-[11px] text-slate-500">{p.finalAreaName || p.selectedAreaName || 'Area N/A'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Picker Boy</span>
                        <span className="font-bold text-slate-900 block">{p.assignedPickerName || 'Unassigned'}</span>
                        <span className="text-[11px] text-slate-500 font-mono">{p.assignedPickerCode || ''}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Inspection Metrics</span>
                        <span className="font-bold text-slate-900 block">
                          {p.verifiedCategory || latest?.category || 'Pending'} · {p.actualWeightKg || latest?.actualWeightKg || '-'} kg
                        </span>
                        <span className="text-[11px] text-slate-500 font-mono">
                          Rate: ₹{p.approvedRatePerKg || latest?.approvedRatePerKg || '-'}/kg
                        </span>
                      </div>
                    </div>

                    {latest?.photoUrls && latest.photoUrls.length > 0 && (
                      <div className="flex items-center gap-2 overflow-x-auto pb-1">
                        {latest.photoUrls.map((url, idx) => (
                          <a
                            key={idx}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-16 h-16 rounded-xl overflow-hidden border border-slate-200 shrink-0 block"
                          >
                            <img src={url} alt={`Inspection ${idx + 1}`} className="w-full h-full object-cover" />
                          </a>
                        ))}
                      </div>
                    )}

                    {p.disputeReason && (
                      <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 font-bold">
                        ⚠️ Customer Dispute: {p.disputeReason}
                      </div>
                    )}

                    {(p.status === 'disputed' || p.status === 'awaiting_customer_confirmation') &&
                      hasAnyAdminPermission(adminProfile, ['finance:approve_withdrawals', 'pickers:investigate_disputes']) && (
                        <div className="pt-2 border-t border-slate-100 flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setDisputeTarget(p);
                              setResolveAction('resolve_and_credit');
                              setResolveWeightInput(String(p.actualWeightKg || latest?.actualWeightKg || ''));
                              setResolveAmountInput(String(p.totalPayout || latest?.calculatedTotal || ''));
                              setResolveNoteInput('');
                            }}
                            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs cursor-pointer"
                          >
                            {hasAdminPermission(adminProfile, 'finance:approve_withdrawals')
                              ? 'Resolve Dispute / Adjust Payout'
                              : 'Log Field Investigation Note'}
                          </button>
                        </div>
                      )}
                  </div>
                );
              })}
            </div>

            {escalatedPickerTickets.length > 0 && (
              <div className="bg-white rounded-3xl border border-amber-200 p-5 shadow-xs space-y-3 text-xs">
                <h3 className="text-sm font-black text-amber-950">
                  Escalated Collection Support Tickets ({escalatedPickerTickets.length})
                </h3>
                <div className="space-y-2.5">
                  {escalatedPickerTickets.map((t) => (
                    <div key={t.id} className="p-3.5 rounded-2xl bg-amber-50/50 border border-amber-200 space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-bold text-slate-950">
                          {t.subject} <span className="font-mono text-slate-500">(#{t.id})</span>
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white border border-amber-200 font-bold uppercase text-[10px]">
                          {t.priority || 'medium'} · {t.status}
                        </span>
                      </div>
                      <p className="text-slate-700">{t.description}</p>
                      <div className="text-[11px] text-slate-500">
                        Customer: {t.customerName} ({t.customerEmailMasked || t.customerUid})
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={escalatedNoteDraft[t.id] || ''}
                          onChange={(e) => setEscalatedNoteDraft({ ...escalatedNoteDraft, [t.id]: e.target.value })}
                          placeholder="Add Picker Boy dept internal investigation note or customer reply..."
                          className="flex-1 px-3 py-1.5 rounded-lg border border-amber-200 bg-white"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const note = (escalatedNoteDraft[t.id] || '').trim();
                            if (note.length < 2) return;
                            try {
                              await addSupportTicketInternalNote({ ticketId: t.id, note });
                              setEscalatedNoteDraft({ ...escalatedNoteDraft, [t.id]: '' });
                              showToast('Picker Dept internal note recorded.', 'success');
                            } catch (err: any) {
                              showToast(err?.message || 'Failed to save note.', 'error');
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-bold text-[11px] cursor-pointer"
                        >
                          Save Internal Note
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await manageSupportTicketOrAccount({
                                ticketId: t.id,
                                status: 'resolved',
                                resolutionNotes:
                                  (escalatedNoteDraft[t.id] || 'Resolved by Picker Boy Department Admin').trim()
                              });
                              showToast(`Collection support ticket #${t.id} resolved.`, 'success');
                            } catch (err: any) {
                              showToast(err?.message || 'Could not resolve ticket.', 'error');
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
                        >
                          Resolve Ticket
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* =================================================================== */}
      {/* TAB 6: DUAL AUTHORITATIVE SCRAP RATES + SUPER ADMIN APPROVAL GATE   */}
      {/* =================================================================== */}
      {activeTab === 'rates' && (() => {
        const pendingRateReqs = rateRequests.filter((r) => r.status === 'pending_super_admin');
        const historyRateReqs = rateRequests.filter((r) => r.status !== 'pending_super_admin').slice(0, 8);
        const isSuperAdmin = adminProfile.role === 'super_admin';

        const handleProposeRate = async (
          audience: ScrapRateAudience,
          category: ScrapInspectionCategory,
          draft: { price: string; active: boolean; reason: string }
        ) => {
          const unitLabel = SCRAP_CATEGORY_METADATA[category]?.unit || 'kg';
          const val = parseFloat(draft.price);
          if (!Number.isFinite(val) || val <= 0) {
            showToast(`Rate per ${unitLabel} must be greater than zero.`, 'error');
            return;
          }
          const opKey = `${audience}_${category}`;
          setSavingRateKey(opKey);
          try {
            const ran = await executeWithReauthFallback(
              `propose ${audience === 'customer' ? 'Customer' : 'Picker Boy'} ${category} rate`,
              async () => {
                await proposeScrapRateChange({
                  audience,
                  category,
                  proposedPricePerKg: val,
                  proposedActive: draft.active,
                  reason: draft.reason.trim() || undefined
                });
                showToast(
                  `Submitted ${audience === 'customer' ? 'Customer' : 'Picker Boy'} ${category} rate (₹${val}/${unitLabel}) for Super Admin approval.`,
                  'success'
                );
                if (audience === 'customer') {
                  setCustomerRateDrafts((prev) => ({
                    ...prev,
                    [category]: { ...draft, reason: '' }
                  }));
                } else {
                  setPickerRateDrafts((prev) => ({
                    ...prev,
                    [category]: { ...draft, reason: '' }
                  }));
                }
              }
            );
            if (!ran) return;
          } catch (err: any) {
            showToast(err?.message || 'Failed to submit scrap rate change request.', 'error');
          } finally {
            setSavingRateKey(null);
          }
        };

        const handleReviewRateRequest = async (
          requestId: string,
          decision: 'approved' | 'rejected'
        ) => {
          setReviewingRateReqId(requestId);
          try {
            const ran = await executeWithReauthFallback(
              `${decision === 'approved' ? 'approve and publish' : 'reject'} scrap rate change`,
              async () => {
                const res = await reviewScrapRateChange({ requestId, decision });
                const unitLabel = SCRAP_CATEGORY_METADATA[res.request.category]?.unit || 'kg';
                if (res.published) {
                  showToast(
                    `Approved & published ${res.request.audience === 'customer' ? 'Customer' : 'Picker Boy'} ${res.request.category} rate (₹${res.request.proposedPricePerKg}/${unitLabel}) live!`,
                    'success'
                  );
                } else {
                  showToast(`Rejected scrap rate change request (${res.request.category}).`, 'info');
                }
              }
            );
            if (!ran) return;
          } catch (err: any) {
            showToast(err?.message || 'Could not process scrap rate approval.', 'error');
          } finally {
            setReviewingRateReqId(null);
          }
        };

        const renderRateSection = (
          audience: ScrapRateAudience,
          title: string,
          subtitle: string,
          badgeText: string,
          liveRates: ScrapRateConfig[],
          drafts: Record<string, { price: string; active: boolean; reason: string }>,
          setDrafts: React.Dispatch<
            React.SetStateAction<Record<string, { price: string; active: boolean; reason: string }>>
          >,
          accent: 'emerald' | 'amber'
        ) => {
          const isEmerald = accent === 'emerald';
          return (
            <section
              className={`rounded-3xl border-2 p-5 sm:p-6 space-y-4 ${
                isEmerald
                  ? 'bg-emerald-50/40 border-emerald-200'
                  : 'bg-amber-50/40 border-amber-200'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200/80">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base sm:text-lg font-black text-slate-950 font-display">
                      {title}
                    </h3>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                        isEmerald
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-500 text-slate-950'
                      }`}
                    >
                      {badgeText}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>
                </div>
                <span className="text-[11px] font-mono font-bold text-slate-500">
                  {SCRAP_INSPECTION_CATEGORIES.length} Scrap Types · Backend Synced
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {SCRAP_INSPECTION_CATEGORIES.map((category: ScrapInspectionCategory) => {
                  const meta = SCRAP_CATEGORY_METADATA[category];
                  const unitLabel = meta?.unit || 'kg';
                  const rateObj = liveRates.find((r) => r.category === category);
                  const draft = drafts[category] || {
                    price: String(rateObj?.pricePerKg || 20),
                    active: rateObj?.active ?? true,
                    reason: ''
                  };
                  const pendingForCat = pendingRateReqs.find(
                    (req) => req.audience === audience && req.category === category
                  );
                  const opKey = `${audience}_${category}`;

                  return (
                    <div
                      key={opKey}
                      className="bg-white rounded-2xl border-2 border-slate-200 p-4 space-y-3 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-base">{meta?.icon || '♻️'}</span>
                            <span className="font-black text-sm text-slate-950 truncate">{category}</span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-bold">
                              {meta?.group || 'Recyclable'}
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-600 font-semibold block truncate mt-0.5">
                            {meta?.nameEn || category}
                          </span>
                          <span className="text-[11px] font-mono font-bold text-slate-500 block mt-0.5">
                            Live: ₹{rateObj?.pricePerKg ?? '--'}/{unitLabel}{' '}
                            {rateObj?.active === false ? '(Paused)' : ''}
                          </span>
                        </div>
                        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            checked={draft.active}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [category]: { ...draft, active: e.target.checked }
                              }))
                            }
                            className="w-4 h-4 accent-emerald-600"
                          />
                          <span>Active</span>
                        </label>
                      </div>

                      {rateObj?.approvedBySuperAdminEmail && (
                        <div className="text-[10px] text-slate-500 truncate">
                          Approved by Super Admin: {rateObj.approvedBySuperAdminEmail}
                        </div>
                      )}

                      {pendingForCat && (
                        <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900">
                          Pending Super Admin Approval: ₹{pendingForCat.proposedPricePerKg}/{unitLabel}
                        </div>
                      )}

                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                          Proposed Price (₹ / {unitLabel})
                        </label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={draft.price}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [category]: { ...draft, price: e.target.value }
                            }))
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-black text-sm text-slate-950"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                          Change Note (Optional)
                        </label>
                        <input
                          type="text"
                          value={draft.reason}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [category]: { ...draft, reason: e.target.value }
                            }))
                          }
                          placeholder="e.g. Market price revision"
                          className="w-full px-3 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-800"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={savingRateKey === opKey}
                        onClick={() => void handleProposeRate(audience, category, draft)}
                        className={`w-full py-2 rounded-xl font-black text-xs cursor-pointer disabled:opacity-60 transition-colors ${
                          isEmerald
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                        }`}
                      >
                        {savingRateKey === opKey
                          ? 'Submitting Proposal...'
                          : 'Submit for Super Admin Approval'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        };

        return (
          <div className="space-y-6">
            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-black text-slate-900 font-display">
                    Dual-Audience Scrap Rates Governance (/scrapRates)
                  </h2>
                  <p className="text-xs text-slate-600">
                    Manage separate live pricing for <strong>Customer / User</strong> and{' '}
                    <strong>Picker Boy</strong>. Any scrap rate edit requires{' '}
                    <strong>at least 1 active Super Admin approval</strong> before publishing to users or picker boys.
                  </p>
                </div>
                <span className="px-3 py-1 rounded-xl bg-slate-900 text-white font-bold text-[11px] shrink-0">
                  1+ Super Admin Approval Gate
                </span>
              </div>
            </div>

            {/* SUPER ADMIN SCRAP RATE APPROVAL QUEUE */}
            <div className="bg-white rounded-3xl border-2 border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm sm:text-base font-black text-slate-950">
                    Scrap Rate Approval Queue ({pendingRateReqs.length} Pending Super Admin Sign-Off)
                  </h3>
                  <p className="text-xs text-slate-500">
                    {isSuperAdmin
                      ? 'As an active Super Admin, approving a request immediately publishes the rate to live Customer or Picker Boy screens.'
                      : 'Rate proposals wait here until at least 1 active Super Admin approves and publishes them.'}
                  </p>
                </div>
              </div>

              {pendingRateReqs.length === 0 ? (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                  No pending scrap rate change proposals right now. Edit any rate below and submit for Super Admin approval.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {pendingRateReqs.map((req) => (
                    <div
                      key={req.id}
                      className="p-4 rounded-2xl bg-amber-50/70 border border-amber-300 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                              req.audience === 'customer'
                                ? 'bg-emerald-600 text-white'
                                : 'bg-amber-500 text-slate-950'
                            }`}
                          >
                            {req.audience === 'customer' ? 'Customer / User' : 'Picker Boy'}
                          </span>
                          <span className="font-black text-slate-950 text-sm">{req.category}</span>
                          <span className="font-mono font-bold text-slate-600">
                            ₹{req.currentPricePerKg}/{SCRAP_CATEGORY_METADATA[req.category]?.unit || 'kg'} →{' '}
                            <span className="text-emerald-800 font-black">
                              ₹{req.proposedPricePerKg}/{SCRAP_CATEGORY_METADATA[req.category]?.unit || 'kg'}
                            </span>
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-bold text-slate-700">
                            {req.proposedActive ? 'Active' : 'Paused'}
                          </span>
                        </div>
                        <p className="text-slate-700 font-medium">Reason: {req.reason}</p>
                        <p className="text-[11px] text-slate-500">
                          Proposed by {req.requestedByDisplayName || req.requestedByEmail} ({req.requestedByRole}) ·{' '}
                          {new Date(req.createdAt).toLocaleString()}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isSuperAdmin ? (
                          <>
                            <button
                              type="button"
                              disabled={reviewingRateReqId === req.id}
                              onClick={() => void handleReviewRateRequest(req.id, 'approved')}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs cursor-pointer disabled:opacity-60"
                            >
                              {reviewingRateReqId === req.id ? 'Publishing...' : 'Approve & Publish'}
                            </button>
                            <button
                              type="button"
                              disabled={reviewingRateReqId === req.id}
                              onClick={() => void handleReviewRateRequest(req.id, 'rejected')}
                              className="px-3 py-2 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-xs cursor-pointer disabled:opacity-60"
                            >
                              Reject
                            </button>
                          </>
                        ) : (
                          <span className="px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-amber-900 font-bold text-[11px]">
                            Awaiting 1 Super Admin Approval
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {historyRateReqs.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <div className="text-[11px] font-bold uppercase text-slate-400">
                    Recent Super Admin Rate Decisions
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {historyRateReqs.map((h) => (
                      <div
                        key={h.id}
                        className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-bold text-slate-900">
                            [{h.audience === 'customer' ? 'Customer' : 'Picker'}] {h.category}
                          </span>{' '}
                          <span className="font-mono text-slate-600">
                            ₹{h.currentPricePerKg} → ₹{h.proposedPricePerKg}/{SCRAP_CATEGORY_METADATA[h.category]?.unit || 'kg'}
                          </span>
                          {h.reviewedBySuperAdminEmail && (
                            <span className="text-slate-400 block truncate">
                              By {h.reviewedBySuperAdminEmail}
                            </span>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase shrink-0 ${
                            h.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {h.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* SECTION 1: CUSTOMER / USER SCRAP RATES */}
            {renderRateSection(
              'customer',
              '1. Customer / User Scrap Rates',
              'Displayed live on Customer Homepage, Official Scrap Rates page, Calculator, and Pickup booking.',
              'CUSTOMER / USER',
              customerScrapRates,
              customerRateDrafts,
              setCustomerRateDrafts,
              'emerald'
            )}

            {/* SECTION 2: PICKER BOY SCRAP RATES */}
            {renderRateSection(
              'picker',
              '2. Picker Boy Scrap Rates',
              'Displayed live in Picker Boy Portal & enforced during doorstep weighing inspection.',
              'PICKER BOY',
              pickerScrapRates,
              pickerRateDrafts,
              setPickerRateDrafts,
              'amber'
            )}
          </div>
        );
      })()}

      {/* =================================================================== */}
      {/* TAB 7: AUTOMATED SECURITY & WORKFLOW TEST RUNNER (DYNAMIC COUNTS)   */}
      {/* =================================================================== */}
      {activeTab === 'testing' && (() => {
        const secPassed = securityResults.filter((s) => (s.status || (s.passed ? 'passed' : 'failed')) === 'passed').length;
        const secSkipped = securityResults.filter((s) => s.status === 'skipped').length;
        const secFailed = securityResults.length - secPassed - secSkipped;

        const wfPassed = testResults.filter((t) => (t.status || (t.passed ? 'passed' : 'failed')) === 'passed').length;
        const wfSkipped = testResults.filter((t) => t.status === 'skipped').length;
        const wfFailed = testResults.length - wfPassed - wfSkipped;

        const hasExecuted = securityResults.length > 0 || testResults.length > 0;
        const totalTests = securityResults.length + testResults.length;
        const totalPassed = secPassed + wfPassed;
        const totalFailed = secFailed + wfFailed;
        const totalSkipped = secSkipped + wfSkipped;

        return (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-5 rounded-3xl border border-slate-200 shadow-xs">
              <div>
                <h2 className="text-lg font-black text-slate-900 font-display">
                  Automated Security &amp; Workflow Test Runner
                </h2>
                <p className="text-xs text-slate-500">
                  {hasExecuted
                    ? `Executed ${totalTests} total checks (${securityResults.length} RBAC & Security + ${testResults.length} Territory & Workflow). Results are computed live with zero simulated passes.`
                    : 'Executes 14 Multi-Department RBAC & Security checks + 22 Territory & Workflow cases (36 total tests) dynamically.'}
                </p>
              </div>

              <button
                onClick={handleRunTests}
                disabled={isRunningTests}
                className="px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md shadow-emerald-600/30 flex items-center gap-2 cursor-pointer disabled:opacity-60 shrink-0"
              >
                <Play className={`w-4 h-4 ${isRunningTests ? 'animate-spin' : ''}`} />
                <span>
                  {isRunningTests
                    ? 'Running Security & Workflow Tests...'
                    : hasExecuted
                    ? `Re-Run All ${totalTests} Tests`
                    : 'Run All Security & Workflow Tests'}
                </span>
              </button>
            </div>

            {hasExecuted && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-white p-4 rounded-2xl border border-slate-200">
                  <span className="text-[10px] font-black text-slate-400 uppercase block">Total Executed</span>
                  <span className="text-xl font-black font-mono text-slate-950">{totalTests}</span>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-emerald-200">
                  <span className="text-[10px] font-black text-emerald-700 uppercase block">Passed</span>
                  <span className="text-xl font-black font-mono text-emerald-700">{totalPassed}</span>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-rose-200">
                  <span className="text-[10px] font-black text-rose-700 uppercase block">Failed</span>
                  <span className="text-xl font-black font-mono text-rose-700">{totalFailed}</span>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-amber-200">
                  <span className="text-[10px] font-black text-amber-700 uppercase block">Skipped</span>
                  <span className="text-xl font-black font-mono text-amber-700">{totalSkipped}</span>
                </div>
              </div>
            )}

            {securityResults.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold px-1">
                  <span className="text-slate-800">
                    1. Multi-Department RBAC &amp; Security Matrix ({securityResults.length} Checks)
                  </span>
                  <div className="flex items-center gap-3 font-mono text-[11px]">
                    <span className="text-emerald-700">Passed: {secPassed}</span>
                    <span className="text-rose-700">Failed: {secFailed}</span>
                    <span className="text-amber-700">Skipped: {secSkipped}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  {securityResults.map((sec) => {
                    const status = sec.status || (sec.passed ? 'passed' : 'failed');
                    return (
                      <div
                        key={sec.id}
                        className={`p-4 rounded-2xl border transition-all ${
                          status === 'passed'
                            ? 'bg-indigo-50/70 border-indigo-200 text-slate-950'
                            : status === 'skipped'
                            ? 'bg-amber-50 border-amber-300 text-amber-950'
                            : 'bg-rose-50 border-rose-300 text-rose-950'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5">
                            {status === 'passed' ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            ) : status === 'skipped' ? (
                              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                            ) : (
                              <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                            )}
                            <div>
                              <div className="font-black text-xs">
                                [{sec.id} · {sec.roleOrVector}] {sec.title}
                              </div>
                              <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                                {sec.details} — Expected: <span className="font-mono">{sec.expected}</span> · Actual:{' '}
                                <span className="font-mono">{sec.actual}</span>
                              </p>
                              {status === 'failed' && sec.failureExplanation && (
                                <p className="text-[11px] font-bold text-rose-800 mt-1">
                                  Failure Reason: {sec.failureExplanation}
                                </p>
                              )}
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 ${
                              status === 'passed'
                                ? 'bg-emerald-200 text-emerald-900'
                                : status === 'skipped'
                                ? 'bg-amber-200 text-amber-900'
                                : 'bg-rose-200 text-rose-900'
                            }`}
                          >
                            {status.toUpperCase()}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {testResults.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold px-1">
                  <span className="text-slate-700">
                    2. Territory &amp; Workflow Execution Report ({testResults.length} Cases)
                  </span>
                  <div className="flex items-center gap-3 font-mono text-[11px]">
                    <span className="text-emerald-700">Passed: {wfPassed}</span>
                    <span className="text-rose-700">Failed: {wfFailed}</span>
                    <span className="text-amber-700">Skipped: {wfSkipped}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  {testResults.map((result) => {
                    const status = result.status || (result.passed ? 'passed' : 'failed');
                    return (
                      <div
                        key={result.caseNumber}
                        className={`p-4 rounded-2xl border transition-all ${
                          status === 'passed'
                            ? 'bg-emerald-50/80 border-emerald-300 text-emerald-950'
                            : status === 'skipped'
                            ? 'bg-amber-50 border-amber-300 text-amber-950'
                            : 'bg-rose-50 border-rose-300 text-rose-950'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5">
                            {status === 'passed' ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            ) : status === 'skipped' ? (
                              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                            ) : (
                              <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                            )}
                            <div>
                              <div className="font-black text-xs">
                                Test {result.caseNumber}: {result.title}
                              </div>
                              <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                                {result.details}
                              </p>
                              {status === 'failed' && (
                                <p className="text-[11px] font-bold text-rose-800 mt-1">
                                  Expected: {result.expected} · Actual: {result.actual}
                                </p>
                              )}
                            </div>
                          </div>

                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 ${
                              status === 'passed'
                                ? 'bg-emerald-200 text-emerald-900'
                                : status === 'skipped'
                                ? 'bg-amber-200 text-amber-900'
                                : 'bg-rose-200 text-rose-900'
                            }`}
                          >
                            {status.toUpperCase()}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* =================================================================== */}
      {/* IN-APP TOAST NOTIFICATION (Bypasses iframe alert restrictions)       */}
      {/* =================================================================== */}
      {toast && (
        <div
          className={`fixed top-5 right-5 z-50 max-w-sm px-4 py-3 rounded-2xl shadow-2xl border flex items-center gap-3 transition-all animate-fadeIn ${
            toast.type === 'success'
              ? 'bg-emerald-950 text-white border-emerald-600/60 shadow-emerald-950/40'
              : toast.type === 'error'
              ? 'bg-rose-950 text-white border-rose-600/60 shadow-rose-950/40'
              : 'bg-slate-900 text-white border-slate-700 shadow-slate-950/40'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          ) : toast.type === 'error' ? (
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
          ) : (
            <Sparkles className="w-5 h-5 text-amber-400 shrink-0" />
          )}
          <span className="text-xs font-bold leading-tight flex-1">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-white text-xs font-black cursor-pointer px-1 py-0.5"
          >
            ✕
          </button>
        </div>
      )}

      {/* =================================================================== */}
      {/* DELETE SERVICE AREA CONFIRMATION MODAL                              */}
      {/* =================================================================== */}
      {areaToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-950 font-display">
                  {lang === 'hi' ? 'सर्विस एरिया हटाएं?' : 'Delete Service Area?'}
                </h3>
                <p className="text-xs text-slate-500 font-bold">
                  {areaToDelete.areaName} ({areaToDelete.city}, {areaToDelete.state})
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {lang === 'hi'
                ? `क्या आप वाकई "${areaToDelete.areaName}" सर्विस एरिया को हटाना चाहते हैं? इसकी भौगोलिक सीमा और डिस्पैच रूटिंग तुरंत हटा दी जाएगी।`
                : `Are you sure you want to permanently delete the "${areaToDelete.areaName}" service area? Its geographic polygon boundary and automatic dispatch routing will be removed.`}
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setAreaToDelete(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-xs text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={confirmDeleteArea}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs shadow-md shadow-rose-600/30 cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'हाँ, एरिया हटाएं' : 'Confirm Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* DELETE COLLECTOR CONFIRMATION MODAL                                 */}
      {/* =================================================================== */}
      {collectorToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-950 font-display">
                  {lang === 'hi' ? 'कलेक्टर हटाएं?' : 'Delete Collector?'}
                </h3>
                <p className="text-xs text-slate-500 font-bold">
                  {collectorToDelete.name} [{collectorToDelete.pickerCode}]
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {lang === 'hi'
                ? `क्या आप वाकई कलेक्टर "${collectorToDelete.name}" (${collectorToDelete.pickerCode}) को हटाना चाहते हैं?`
                : `Are you sure you want to remove collector "${collectorToDelete.name}" with unique code ${collectorToDelete.pickerCode}?`}
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setCollectorToDelete(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-xs text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={confirmDeleteCollector}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs shadow-md shadow-rose-600/30 cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'हाँ, हटाएं' : 'Confirm Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* WITHDRAWAL REJECT MODAL (MANDATORY REASON + ATOMIC REFUND)          */}
      {/* =================================================================== */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 space-y-4 text-xs">
            <h3 className="text-base font-black text-slate-950">Reject Withdrawal #{rejectTarget.id}</h3>
            <p className="text-slate-600">
              Rejecting ₹{rejectTarget.amount} for {rejectTarget.customerName} automatically restores the reserved funds to their wallet balance.
            </p>
            <div>
              <label className="block font-bold text-slate-800 uppercase mb-1">Mandatory Rejection Reason *</label>
              <textarea
                rows={3}
                value={rejectReasonInput}
                onChange={(e) => setRejectReasonInput(e.target.value)}
                placeholder="e.g. Incorrect IFSC code or beneficiary name mismatch"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={wdBusyId === rejectTarget.id}
                onClick={async () => {
                  if (!rejectReasonInput.trim() || rejectReasonInput.trim().length < 3) {
                    showToast('Please enter a mandatory rejection reason.', 'error');
                    return;
                  }
                  setWdBusyId(rejectTarget.id);
                  try {
                    const targetId = rejectTarget.id;
                    const reason = rejectReasonInput.trim();
                    const ok = await executeWithReauthFallback(`Reject Withdrawal #${targetId}`, async () => {
                      await adminRejectWithdrawalRequest(targetId, reason);
                      showToast(`Withdrawal #${targetId} rejected & funds refunded to wallet.`, 'success');
                      setRejectTarget(null);
                    });
                    if (!ok) return;
                  } catch (err: any) {
                    showToast(err?.message || 'Failed to reject withdrawal.', 'error');
                  } finally {
                    setWdBusyId(null);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black cursor-pointer disabled:opacity-60"
              >
                Confirm Reject &amp; Refund
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* WITHDRAWAL MARK AS PAID MODAL (UTR / BANK REFERENCE REQUIRED)       */}
      {/* =================================================================== */}
      {markPaidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 space-y-4 text-xs">
            <h3 className="text-base font-black text-slate-950">Mark Withdrawal Paid #{markPaidTarget.id}</h3>
            <p className="text-slate-600">
              Confirm bank transfer of <strong>₹{markPaidTarget.amount}</strong> to {markPaidTarget.accountHolderName} ({markPaidTarget.maskedAccountNumber}, {markPaidTarget.ifscCode}) is complete.
            </p>
            <div>
              <label className="block font-bold text-slate-800 uppercase mb-1">Bank UTR / Payment Reference *</label>
              <input
                type="text"
                value={utrInput}
                onChange={(e) => setUtrInput(e.target.value)}
                placeholder="e.g. UTR332198475612"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMarkPaidTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={wdBusyId === markPaidTarget.id}
                onClick={async () => {
                  if (!utrInput.trim() || utrInput.trim().length < 4) {
                    showToast('Please enter a valid UTR / bank payment reference.', 'error');
                    return;
                  }
                  setWdBusyId(markPaidTarget.id);
                  try {
                    const targetId = markPaidTarget.id;
                    const utr = utrInput.trim();
                    const ok = await executeWithReauthFallback(`Mark Paid #${targetId}`, async () => {
                      await adminMarkWithdrawalRequestPaid(targetId, utr);
                      showToast(`Withdrawal #${targetId} marked paid (UTR: ${utr}).`, 'success');
                      setMarkPaidTarget(null);
                    });
                    if (!ok) return;
                  } catch (err: any) {
                    showToast(err?.message || 'Failed to mark withdrawal paid.', 'error');
                  } finally {
                    setWdBusyId(null);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer disabled:opacity-60"
              >
                Confirm Paid
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* ADMIN DISPUTE RESOLUTION / INVESTIGATION MODAL                      */}
      {/* =================================================================== */}
      {disputeTarget && (() => {
        const canFinancialResolve = hasAdminPermission(adminProfile, 'finance:approve_withdrawals');
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
            <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 space-y-4 text-xs">
              <h3 className="text-base font-black text-slate-950">
                {canFinancialResolve
                  ? `Resolve Collection #${disputeTarget.id}`
                  : `Picker Dept Investigation #${disputeTarget.id}`}
              </h3>
              {disputeTarget.disputeReason && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 font-bold">
                  Dispute: {disputeTarget.disputeReason}
                </div>
              )}

              {canFinancialResolve ? (
                <>
                  <div>
                    <label className="block font-bold text-slate-800 uppercase mb-1">Resolution Action</label>
                    <select
                      value={resolveAction}
                      onChange={(e) => setResolveAction(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold bg-white text-slate-900"
                    >
                      <option value="resolve_and_credit">Resolve &amp; Credit Submitted Amount</option>
                      <option value="adjust_weight">Adjust Weight/Amount &amp; Credit Wallet</option>
                      <option value="cancel_payout">Cancel Collection Payout</option>
                    </select>
                  </div>

                  {resolveAction === 'adjust_weight' && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-slate-700 uppercase mb-1">Adjusted Weight (kg)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={resolveWeightInput}
                          onChange={(e) => setResolveWeightInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 uppercase mb-1">Final Payout (₹)</label>
                        <input
                          type="number"
                          step="1"
                          value={resolveAmountInput}
                          onChange={(e) => setResolveAmountInput(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold"
                        />
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                  Picker Boy Department investigation mode: financial settlement &amp; wallet credits remain restricted to the Financial Department Admin.
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-800 uppercase mb-1">
                  {canFinancialResolve ? 'Resolution Note (Audit Log) *' : 'Field Investigation Note (Audit Log) *'}
                </label>
                <textarea
                  rows={3}
                  value={resolveNoteInput}
                  onChange={(e) => setResolveNoteInput(e.target.value)}
                  placeholder="Explain the verification & findings..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDisputeTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={resolveBusy}
                  onClick={async () => {
                    if (!resolveNoteInput.trim() || resolveNoteInput.trim().length < 4) {
                      showToast('Please enter a detailed note for the audit log.', 'error');
                      return;
                    }
                    setResolveBusy(true);
                    try {
                      if (canFinancialResolve) {
                        const payload = {
                          pickupId: disputeTarget.id,
                          action: resolveAction,
                          adjustedWeightKg:
                            resolveAction === 'adjust_weight' ? parseFloat(resolveWeightInput) : undefined,
                          adjustedAmount:
                            resolveAction === 'adjust_weight' ? parseFloat(resolveAmountInput) : undefined,
                          resolutionNote: resolveNoteInput.trim()
                        };
                        const ok = await executeWithReauthFallback(
                          `Resolve Collection #${disputeTarget.id}`,
                          async () => {
                            await adminResolveCollectionDispute(payload);
                            showToast(`Collection #${disputeTarget.id} resolved & audit log recorded.`, 'success');
                            setDisputeTarget(null);
                            await fetchPickups();
                          }
                        );
                        if (!ok) return;
                      } else {
                        await recordPickerDisputeInvestigation(disputeTarget.id, resolveNoteInput.trim());
                        showToast(`Investigation findings logged for #${disputeTarget.id}.`, 'success');
                        setDisputeTarget(null);
                        await fetchPickups();
                      }
                    } catch (err: any) {
                      showToast(err?.message || 'Failed to record dispute update.', 'error');
                    } finally {
                      setResolveBusy(false);
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer disabled:opacity-60"
                >
                  {resolveBusy
                    ? 'Saving...'
                    : canFinancialResolve
                    ? 'Execute Resolution'
                    : 'Save Investigation Note'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* =================================================================== */}
      {/* TOTP MFA ENROLLMENT & STEP-UP RE-AUTHENTICATION MODALS              */}
      {/* =================================================================== */}
      {isMfaModalOpen && (
        <TotpMfaEnrollmentModal
          onClose={() => setIsMfaModalOpen(false)}
          onSuccess={() => {
            setIsMfaModalOpen(false);
            showToast('TOTP Multi-Factor Authentication enabled!', 'success');
            void fetchAdminSessionStatus().then((st) => {
              if (st.adminProfile) {
                setAdminProfile(st.adminProfile);
                onAdminProfileUpdate?.(st.adminProfile);
              }
            });
          }}
        />
      )}

      {reauthPrompt && (
        <StepUpReauthModal
          actionLabel={reauthPrompt.actionLabel}
          onClose={() => setReauthPrompt(null)}
          onSuccess={() => {
            const retry = reauthPrompt.retryFn;
            setReauthPrompt(null);
            void retry().catch((err: any) => {
              showToast(err?.message || 'Action failed after re-authentication.', 'error');
            });
          }}
        />
      )}

    </div>
  );
};
