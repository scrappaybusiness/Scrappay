import React, { useState, useEffect, useRef } from 'react';
import {
  Truck,
  Phone,
  CheckCircle2,
  Clock,
  Calendar,
  Scale,
  X,
  FileText,
  ShieldCheck,
  ChevronRight,
  LogOut,
  MapPin,
  ArrowRight,
  Headphones,
  Printer,
  Search,
  Share2,
  Copy,
  Leaf,
  ArrowLeft,
  Sparkles,
  Info,
  DollarSign,
  Gift,
  HelpCircle,
  Plus,
  Settings,
  Globe,
  Radio,
  Bell,
  BellOff,
  User,
  Menu,
  Camera,
  Check,
  Trash2,
  Zap,
  Navigation,
  Compass,
  Package
} from 'lucide-react';
import type {
  Language,
  FirebaseUser,
  PickupBooking,
  ScrapRate,
  PickerVehicle
} from '../App';
import { safeLocalStorage, HELPLINE_FORMATTED, HELPLINE_PHONE, LOGO_IMAGE, compressAndResizeAvatar } from '../App';
import {
  saveCollectionRecordToFirestore,
  buildDeterministicReferralCode,
  ensureUserReferralCodeInFirestore,
  redeemReferralCodeInFirestore
} from '../services/firestoreService';
import { auth, onAuthStateChanged } from '../firebase';
import { syncPickerDutyStatus } from '../services/areaAssignmentService';
import {
  acceptPickupOrderAtomic,
  subscribePickerPickups
} from '../services/pickupWorkflowService';
import {
  listenForegroundFcmMessages,
  markNotificationAsRead,
  registerFcmForUser,
  subscribeUserNotifications
} from '../services/notificationService';
import type { InAppNotification } from '../types/assignment';
import { PickerRouteMap } from './PickerRouteMap';
import { PickerAssignedPickups } from './PickerAssignedPickups';
import { PickerInspectionModal } from './PickerInspectionModal';

export type PickerTab =
  | 'dashboard'
  | 'assigned_pickups'
  | 'map'
  | 'rates'
  | 'collections'
  | 'profile'
  | 'refer'
  | 'settings'
  | 'about'
  | 'terms'
  | 'privacy';

export interface PickerOrderNotification {
  id: string;
  pickupId: string;
  customerName: string;
  address: string;
  items: string;
  estimatedWeight: string;
  date: string;
  slot: string;
  receivedAt: string;
  read: boolean;
}

export interface ScrapCollectionRecord {
  id: string;
  scrapTypeId: string;
  scrapTypeName: string;
  category: string;
  unit: 'kg' | 'piece';
  quantityOrWeight: number;
  ratePerUnit: number;
  totalPayout: number;
  autoTimestamp: string; // Exact time marked by picker boy
  autoDate: string;
  customerNote?: string;
  payoutMethod: 'online_upi' | 'online_bank';
  pickupRefId?: string;
  receiptId: string;
}

interface PickerPortalProps {
  lang: Language;
  user: FirebaseUser;
  pickups: PickupBooking[];
  rates: ScrapRate[];
  onUpdatePickupStatus: (
    pickupId: string,
    newStatus: PickupBooking['status'],
    payout?: number,
    weighedItems?: any[],
    method?: 'online_upi' | 'wallet'
  ) => void;
  onAddPickupToRoute: (pickup: PickupBooking) => void;
  onUpdateVehicle: (vehicle: PickerVehicle) => void;
  onOpenHelpModal: () => void;
  onSignOut: () => void;
  onToggleLang: () => void;
  onUpdateUser?: (updatedData: Partial<FirebaseUser>) => void;
}

const VEHICLE_CONFIGS: Record<
  PickerVehicle,
  { name: string; nameHi: string; icon: string; capacityKg: number; payloadDesc: string }
> = {
  cycle: {
    name: 'Eco Cycle Carrier',
    nameHi: 'साइकिल कैरियर',
    icon: '🚲',
    capacityKg: 50,
    payloadDesc: 'Neighborhood & narrow lane rapid collection'
  },
  thela: {
    name: 'Thela (Manual Handcart)',
    nameHi: 'हाथ ठेला (हैंडकार्ट)',
    icon: '🛒',
    capacityKg: 250,
    payloadDesc: 'Dense residential ward collection'
  },
  auto: {
    name: 'Auto 3-Wheeler Loader',
    nameHi: 'ऑटो 3-व्हीलर लोडर',
    icon: '🛺',
    capacityKg: 600,
    payloadDesc: 'Urban cluster & high-volume daily runs'
  },
  pickup: {
    name: 'Pickup Mini-Truck',
    nameHi: 'पिकअप मिनी-ट्रक',
    icon: '🛻',
    capacityKg: 1500,
    payloadDesc: 'Commercial & bulk heavy scrap transport'
  }
};

export function PickerPortal({
  lang,
  user,
  pickups,
  rates,
  onUpdatePickupStatus,
  onAddPickupToRoute,
  onUpdateVehicle,
  onOpenHelpModal,
  onSignOut,
  onToggleLang,
  onUpdateUser
}: PickerPortalProps) {
  const currentVehicleKey: PickerVehicle = user.pickerVehicle || 'auto';
  const vehicleConfig = VEHICLE_CONFIGS[currentVehicleKey] || VEHICLE_CONFIGS.auto;

  const [activeTab, setActiveTab] = useState<PickerTab>('dashboard');
  const [isOnDuty, setIsOnDuty] = useState<boolean>(user.isOnDuty !== false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [isVehicleModalOpen, setIsVehicleModalOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [viewingReceipt, setViewingReceipt] = useState<ScrapCollectionRecord | null>(null);
  const [liveAssignedPickups, setLiveAssignedPickups] = useState<PickupBooking[]>([]);
  const [firestoreNotifs, setFirestoreNotifs] = useState<InAppNotification[]>([]);
  const [inspectingPickup, setInspectingPickup] = useState<PickupBooking | null>(null);
  const [navTargetPickupId, setNavTargetPickupId] = useState<string | null>(null);
  const [fcmToast, setFcmToast] = useState<{ title: string; body: string } | null>(null);
  const [notifActionBusyId, setNotifActionBusyId] = useState<string | null>(null);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [profilePhotoError, setProfilePhotoError] = useState<string | null>(null);

  const handleToggleDuty = () => {
    const nextDuty = !isOnDuty;
    setIsOnDuty(nextDuty);
    if (onUpdateUser) {
      onUpdateUser({ isOnDuty: nextDuty });
    }
    void syncPickerDutyStatus(user.uid, nextDuty);
  };

  const handleSelectTab = (tab: PickerTab) => {
    setActiveTab(tab);
    setMobileSidebarOpen(false);
  };

  const [authUid, setAuthUid] = useState<string | null>(() => auth.currentUser?.uid || null);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      setAuthUid(fbUser?.uid || null);
    });
    return () => unsubAuth();
  }, []);

  // Merge live Firestore pickups (assigned + open queue) with props fallback
  const mergedPickerPickups = React.useMemo(() => {
    const map = new Map<string, PickupBooking>();
    const openStatuses = new Set(['pending', 'Scheduled', 'needs_area_review', 'reassignment_required']);
    pickups
      .filter((p) => p.assignedPickerUid === user.uid || (!p.assignedPickerUid && openStatuses.has(p.status)))
      .forEach((p) => map.set(p.id, p));
    liveAssignedPickups.forEach((p) => map.set(p.id, p));
    return Array.from(map.values()).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
  }, [pickups, liveAssignedPickups, user.uid]);

  useEffect(() => {
    const effectiveUid = authUid || (auth.currentUser?.uid ?? null);
    if (!effectiveUid) return;
    const unsubPickups = subscribePickerPickups(effectiveUid, setLiveAssignedPickups);
    const unsubNotifs = subscribeUserNotifications(effectiveUid, setFirestoreNotifs);
    void registerFcmForUser(effectiveUid);
    const unsubForegroundFcm = listenForegroundFcmMessages((msg) => {
      if (isOnDuty) {
        setFcmToast({ title: msg.title, body: msg.body });
        setTimeout(() => setFcmToast(null), 6000);
      }
    });
    return () => {
      unsubPickups();
      unsubNotifs();
      unsubForegroundFcm();
    };
  }, [authUid, user.uid, isOnDuty]);

  // Real Collections State (Strictly real data - starts at 0/empty, persisted in storage)
  const [collections, setCollections] = useState<ScrapCollectionRecord[]>(() => {
    try {
      const saved = safeLocalStorage.getItem('scrappay_picker_collections_v2');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    safeLocalStorage.setItem('scrappay_picker_collections_v2', JSON.stringify(collections));
  }, [collections]);

  // Real Notifications State (without leaking private street addresses pre-acceptance)
  const [notifications, setNotifications] = useState<PickerOrderNotification[]>(() => {
    try {
      const saved = safeLocalStorage.getItem('scrappay_picker_notifications_v2');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    safeLocalStorage.setItem('scrappay_picker_notifications_v2', JSON.stringify(notifications));
  }, [notifications]);

  // Profile fields state
  const [profileNameInput, setProfileNameInput] = useState(user.displayName || '');
  const [profilePhoneInput, setProfilePhoneInput] = useState(user.phone || '');
  const [profileUpiInput, setProfileUpiInput] = useState(() => {
    return safeLocalStorage.getItem('scrappay_picker_upi') || '';
  });
  const [profileSaveSuccess, setProfileSaveSuccess] = useState(false);

  // Picker Refer & Earn (Single-use, ₹10 to BOTH)
  const pickerReferralCode = user.referralCode || buildDeterministicReferralCode(user.displayName || 'PARTNER', user.uid);
  const [pickerRefInput, setPickerRefInput] = useState('');
  const [pickerRefApplying, setPickerRefApplying] = useState(false);
  const [pickerRefFeedback, setPickerRefFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [pickerRefCopied, setPickerRefCopied] = useState<'code' | 'link' | null>(null);

  useEffect(() => {
    if (user.uid && auth.currentUser?.uid === user.uid) {
      void ensureUserReferralCodeInFirestore(user.uid, user.displayName || 'Field Partner', user.referralCode);
    }
  }, [user.uid]);

  useEffect(() => {
    if (user.displayName) {
      setProfileNameInput(user.displayName);
    }
  }, [user.displayName]);

  // Track assigned customer pickups cleanly while ON DUTY (strictly masking street address/GPS pre-acceptance)
  const knownPickupsRef = useRef<Set<string>>(new Set());
  const isFirstMountRef = useRef(true);

  useEffect(() => {
    if (isFirstMountRef.current) {
      mergedPickerPickups.forEach((p) => knownPickupsRef.current.add(p.id));
      isFirstMountRef.current = false;
      return;
    }

    mergedPickerPickups.forEach((p) => {
      if (!knownPickupsRef.current.has(p.id)) {
        knownPickupsRef.current.add(p.id);
        if (isOnDuty) {
          const areaLabel = p.finalAreaName || p.selectedAreaName || p.detectedAreaName || 'Assigned Service Zone';
          const newNotif: PickerOrderNotification = {
            id: 'NOTIF-' + p.id + '-' + Date.now().toString(36),
            pickupId: p.id,
            customerName: p.customerName || 'Customer',
            address: areaLabel,
            items: p.items,
            estimatedWeight: p.estimatedWeight || 'TBD',
            date: p.date,
            slot: p.slot,
            receivedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            read: false
          };
          setNotifications((prev) => [newNotif, ...prev]);
        }
      }
    });
  }, [mergedPickerPickups, isOnDuty]);

  // When off duty, active notification alerts are muted
  const unreadFirestoreNotifsCount = firestoreNotifs.filter((n) => !n.read).length;
  const unreadLocalNotifsCount = notifications.filter((n) => !n.read).length;
  const unreadNotificationsCount = isOnDuty
    ? (firestoreNotifs.length > 0 ? unreadFirestoreNotifsCount : unreadLocalNotifsCount)
    : 0;

  // Profile Picture Upload Handler
  const handlePickerPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProfilePhotoError(null);

    try {
      const compressedBase64 = await compressAndResizeAvatar(file);
      safeLocalStorage.setItem('scrappay_custom_avatar', compressedBase64);
      if (onUpdateUser) {
        onUpdateUser({ photoURL: compressedBase64 });
      }
      setProfileSaveSuccess(true);
      setTimeout(() => setProfileSaveSuccess(false), 3000);
    } catch (err) {
      console.error('Failed to compress avatar:', err);
      setProfilePhotoError(
        lang === 'hi' ? 'फ़ोटो लोड करने में त्रुटि हुई' : 'Failed to process image. Please try another image.'
      );
    }
  };

  // Profile Name & Details Save Handler
  const handleSavePickerProfile = () => {
    const cleanName = profileNameInput.trim();
    if (!cleanName) return;

    safeLocalStorage.setItem('scrappay_picker_upi', profileUpiInput.trim());
    if (onUpdateUser) {
      onUpdateUser({
        displayName: cleanName,
        phone: profilePhoneInput.trim()
      });
    }
    setProfileSaveSuccess(true);
    setTimeout(() => setProfileSaveSuccess(false), 3000);
  };

  // Form State for MARKING SCRAP ORDER (COLLECTIONS Tab)
  const [selectedScrapId, setSelectedScrapId] = useState<string>(rates[0]?.id || '1');
  const [measurementUnit, setMeasurementUnit] = useState<'kg' | 'piece'>('kg');
  const [weightOrQtyInput, setWeightOrQtyInput] = useState<string>('');
  const [selectedPickupLink, setSelectedPickupLink] = useState<string>('none');
  const [payoutMethod, setPayoutMethod] = useState<'online_upi' | 'online_bank'>('online_upi');
  const [customerNote, setCustomerNote] = useState<string>('');
  const [formError, setFormError] = useState<string>('');
  const [lastMarkedSuccess, setLastMarkedSuccess] = useState<string>('');

  // Rates page filter
  const [rateCategoryFilter, setRateCategoryFilter] = useState<string>('All');
  const [rateSearch, setRateSearch] = useState<string>('');

  // Active Rate for current selection
  const currentSelectedRate = rates.find(r => r.id === selectedScrapId) || rates[0];

  useEffect(() => {
    if (rates.length > 0 && !rates.some(r => r.id === selectedScrapId)) {
      setSelectedScrapId(rates[0].id);
      setMeasurementUnit(rates[0].unit === 'piece' ? 'piece' : 'kg');
    }
  }, [rates, selectedScrapId]);

  const handleScrapTypeSelect = (rateId: string) => {
    setSelectedScrapId(rateId);
    const r = rates.find(item => item.id === rateId);
    if (r) {
      setMeasurementUnit(r.unit === 'piece' ? 'piece' : 'kg');
    }
  };

  const parsedWeightOrQty = parseFloat(weightOrQtyInput) || 0;
  const currentUnitPrice = currentSelectedRate ? currentSelectedRate.rate : 0;
  const calculatedFormPayout = Math.round(parsedWeightOrQty * currentUnitPrice);

  // Active & Open Pickups visible to this Picker Boy (directly assigned + open unassigned queue)
  const pendingCustomerPickups = mergedPickerPickups.filter((p) =>
    [
      'assigned',
      'pending',
      'Scheduled',
      'needs_area_review',
      'reassignment_required',
      'accepted',
      'arrived',
      'inspection_submitted',
      'En Route',
      'Arrived'
    ].includes(p.status)
  );

  // REAL STATS - Strictly from authentic collections
  const totalKgCollectedToday = collections.reduce((acc, c) => {
    return c.unit === 'kg' ? acc + c.quantityOrWeight : acc;
  }, 0);

  const totalPayoutHandedToday = collections.reduce((acc, c) => acc + c.totalPayout, 0);
  const totalCollectionsCount = collections.length;

  const vehicleCapacityKg = vehicleConfig.capacityKg;
  const payloadPercentage = Math.min(
    100,
    vehicleCapacityKg > 0 ? Math.round((totalKgCollectedToday / vehicleCapacityKg) * 100) : 0
  );

  // SUBMIT COLLECTION FORM: AUTOMATIC TIMESTAMPING
  const handleMarkCollectionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (parsedWeightOrQty <= 0) {
      setFormError(
        lang === 'hi'
          ? 'कृपया मान्य वजन या मात्रा दर्ज करें (0 से अधिक)'
          : 'Please enter a valid weight or quantity (greater than 0)'
      );
      return;
    }

    if (!currentSelectedRate) {
      setFormError(lang === 'hi' ? 'कृपया कबाड़ का प्रकार चुनें' : 'Please select a scrap type');
      return;
    }

    // AUTOMATIC TIMING CREATION (Timestamped immediately upon marking)
    const now = new Date();
    const autoTimestamp = now.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    const autoDate = now.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });

    const receiptNumber = 'SP-COL-' + Math.floor(100000 + Math.random() * 900000);
    const collectionId = 'COL-' + Date.now().toString().slice(-6);

    const newRecord: ScrapCollectionRecord = {
      id: collectionId,
      scrapTypeId: currentSelectedRate.id,
      scrapTypeName: lang === 'hi' ? currentSelectedRate.nameHi : currentSelectedRate.nameEn,
      category: currentSelectedRate.category,
      unit: measurementUnit,
      quantityOrWeight: parsedWeightOrQty,
      ratePerUnit: currentUnitPrice,
      totalPayout: calculatedFormPayout,
      autoTimestamp,
      autoDate,
      customerNote: customerNote.trim() || undefined,
      payoutMethod,
      pickupRefId: selectedPickupLink !== 'none' ? selectedPickupLink : undefined,
      receiptId: receiptNumber
    };

    setCollections(prev => [newRecord, ...prev]);
    saveCollectionRecordToFirestore(newRecord, user.uid, user.displayName || 'Picker Partner');

    if (selectedPickupLink !== 'none') {
      onUpdatePickupStatus(
        selectedPickupLink,
        'Completed',
        calculatedFormPayout,
        [
          {
            name: newRecord.scrapTypeName,
            weightKg: newRecord.unit === 'kg' ? newRecord.quantityOrWeight : 1,
            rate: newRecord.ratePerUnit,
            total: newRecord.totalPayout
          }
        ],
        'wallet'
      );
    }

    setWeightOrQtyInput('');
    setCustomerNote('');
    setSelectedPickupLink('none');
    setLastMarkedSuccess(
      lang === 'hi'
        ? `कलेक्शन सफलतापूर्वक दर्ज! समय: ${autoTimestamp}`
        : `Scrap collection logged successfully! Auto Timestamp: ${autoTimestamp}`
    );

    setViewingReceipt(newRecord);

    setTimeout(() => {
      setLastMarkedSuccess('');
    }, 5000);
  };

  const filteredRates = rates.filter(r => {
    const matchCat = rateCategoryFilter === 'All' || r.category === rateCategoryFilter;
    const matchSearch =
      r.nameEn.toLowerCase().includes(rateSearch.toLowerCase()) ||
      r.nameHi.toLowerCase().includes(rateSearch.toLowerCase());
    return matchCat && matchSearch;
  });

  const categories = [
    'All',
    'Normal Recyclables',
    'Large Appliances',
    'Small Appliances',
    'IT/E-Waste',
    'Vehicle Scrap'
  ];

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col md:flex-row font-sans selection:bg-amber-500 selection:text-slate-950">
      
      {/* ============================================================== */}
      {/* MOBILE BACKDROP FOR LEFT VERTICAL DRAWER                       */}
      {/* ============================================================== */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs z-50 md:hidden transition-opacity cursor-pointer"
          onClick={() => setMobileSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* ============================================================== */}
      {/* 1. VERTICAL LEFT SIDEBAR NAVIGATION                            */}
      {/* (User requirement: align pages vertically on left side)        */}
      {/* ============================================================== */}
      <aside
        className={`fixed md:sticky top-0 left-0 z-50 md:z-30 h-screen w-64 bg-slate-950 border-r border-slate-800 flex flex-col justify-between p-4 sm:p-5 transition-transform duration-300 ease-in-out shrink-0 overflow-y-auto ${
          mobileSidebarOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full md:translate-x-0'
        }`}
      >
        <div className="space-y-5">
          {/* Brand Header & Mobile Close */}
          <div className="flex items-center justify-between pb-3 border-b border-slate-800/80">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-amber-500 flex items-center justify-center text-white font-black text-lg shadow-md shadow-amber-500/20 shrink-0">
                🚚
              </div>
              <div>
                <div className="flex items-center gap-1.5 font-display font-black text-white text-base tracking-tight leading-tight">
                  <span>SCRAP</span>
                  <span className="text-amber-400">PAY</span>
                  <span className="px-1.5 py-0.2 rounded-full text-[9px] font-black uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    Partner
                  </span>
                </div>
                <p className="text-[10px] text-slate-400 font-medium">
                  {lang === 'hi' ? 'पिकर पोर्टल' : 'Field Logistics Hub'}
                </p>
              </div>
            </div>

            {/* Mobile close button */}
            <button
              onClick={() => setMobileSidebarOpen(false)}
              className="md:hidden p-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Close menu"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Partner Circular Profile Mini-Card */}
          <button
            onClick={() => handleSelectTab('profile')}
            className="w-full flex items-center gap-3 p-2.5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-amber-500/50 transition-colors text-left cursor-pointer group"
          >
            <div className="w-10 h-10 rounded-full border-2 border-amber-400 overflow-hidden shrink-0 shadow-md bg-slate-800 flex items-center justify-center">
              {user.photoURL ? (
                <img src={user.photoURL} alt={user.displayName} className="w-full h-full object-cover rounded-full" />
              ) : (
                <div className="w-full h-full rounded-full bg-amber-500 text-slate-950 font-black flex items-center justify-center text-sm">
                  {(user.displayName || 'P').charAt(0).toUpperCase()}
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-black text-white truncate group-hover:text-amber-400 transition-colors">
                {user.displayName || 'Field Partner'}
              </div>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] text-amber-400/90 font-mono truncate">
                  {vehicleConfig.icon} {vehicleConfig.name.split(' ')[0]}
                </span>
                <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-mono text-[9px] font-black border border-amber-500/30">
                  {user.pickerCode || `PKR-${user.uid.slice(-5).toUpperCase()}`}
                </span>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-amber-400 shrink-0" />
          </button>

          {/* VERTICAL PAGES NAVIGATION */}
          <nav className="space-y-1.5 text-xs font-bold">
            
            {/* DASHBOARD */}
            <button
              onClick={() => handleSelectTab('dashboard')}
              className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'dashboard'
                  ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900/90'
              }`}
            >
              <Truck className={`w-4 h-4 ${activeTab === 'dashboard' ? 'text-slate-950' : 'text-amber-400'}`} />
              <span>{lang === 'hi' ? 'डैशबोर्ड' : 'DASHBOARD'}</span>
            </button>

            {/* MY ASSIGNED PICKUPS (AREA DISPATCH - FEATURE 6) */}
            <button
              onClick={() => handleSelectTab('assigned_pickups')}
              className={`w-full flex items-center justify-between px-3.5 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'assigned_pickups'
                  ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900/90'
              }`}
            >
              <div className="flex items-center gap-3">
                <Package className={`w-4 h-4 ${activeTab === 'assigned_pickups' ? 'text-slate-950' : 'text-amber-400'}`} />
                <span>{lang === 'hi' ? 'मेरी नियत पिकअप' : 'MY ASSIGNED PICKUPS'}</span>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                activeTab === 'assigned_pickups' ? 'bg-slate-950 text-amber-300' : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
              }`}>
                {pendingCustomerPickups.length > 0 ? pendingCustomerPickups.length : (lang === 'hi' ? 'नया' : 'AREA')}
              </span>
            </button>

            {/* MAP & ROUTE (Customer live location map) */}
            <button
              onClick={() => handleSelectTab('map')}
              className={`w-full flex items-center justify-between px-3.5 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'map'
                  ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900/90'
              }`}
            >
              <div className="flex items-center gap-3">
                <Compass className={`w-4 h-4 ${activeTab === 'map' ? 'text-slate-950' : 'text-amber-400'}`} />
                <span>{lang === 'hi' ? 'रूट व ग्राहक मैप' : 'MAP & ROUTE'}</span>
              </div>
              <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                activeTab === 'map' ? 'bg-slate-950 text-amber-300' : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              }`}>
                GPS
              </span>
            </button>

            {/* RATES */}
            <button
              onClick={() => handleSelectTab('rates')}
              className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'rates'
                  ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900/90'
              }`}
            >
              <Scale className={`w-4 h-4 ${activeTab === 'rates' ? 'text-slate-950' : 'text-amber-400'}`} />
              <span>{lang === 'hi' ? 'दर सूची' : 'RATES'}</span>
            </button>

            {/* COLLECTIONS */}
            <button
              onClick={() => handleSelectTab('collections')}
              className={`w-full flex items-center justify-between px-3.5 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'collections'
                  ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900/90'
              }`}
            >
              <div className="flex items-center gap-3">
                <CheckCircle2 className={`w-4 h-4 ${activeTab === 'collections' ? 'text-slate-950' : 'text-emerald-400'}`} />
                <span>{lang === 'hi' ? 'कलेक्शन दर्ज करें' : 'COLLECTIONS'}</span>
              </div>
              {collections.length > 0 && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                  activeTab === 'collections' ? 'bg-slate-950 text-white' : 'bg-slate-800 text-slate-200'
                }`}>
                  {collections.length}
                </span>
              )}
            </button>

            {/* PROFILE */}
            <button
              onClick={() => handleSelectTab('profile')}
              className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'profile'
                  ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900/90'
              }`}
            >
              <User className={`w-4 h-4 ${activeTab === 'profile' ? 'text-slate-950' : 'text-amber-400'}`} />
              <span>{lang === 'hi' ? 'प्रोफ़ाइल' : 'PROFILE'}</span>
            </button>

            {/* REFER & EARN */}
            <button
              onClick={() => handleSelectTab('refer')}
              className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'refer'
                  ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900/90'
              }`}
            >
              <Gift className={`w-4 h-4 ${activeTab === 'refer' ? 'text-slate-950' : 'text-amber-400'}`} />
              <span>{lang === 'hi' ? 'रेफर और कमाएं' : 'REFER & EARN'}</span>
            </button>

            {/* SETTINGS */}
            <button
              onClick={() => handleSelectTab('settings')}
              className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-amber-500 text-slate-950 shadow-md font-black'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900/90'
              }`}
            >
              <Settings className={`w-4 h-4 ${activeTab === 'settings' ? 'text-slate-950' : 'text-amber-400'}`} />
              <span>{lang === 'hi' ? 'सेटिंग्स' : 'SETTINGS'}</span>
            </button>

          </nav>
        </div>

        {/* Sidebar Bottom: Duty Status Mini-Badge with shortcut to Settings */}
        <div className="pt-4 border-t border-slate-800 space-y-2">
          <div className={`p-2.5 rounded-xl border text-[11px] font-bold flex items-center justify-between ${
            isOnDuty
              ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
          }`}>
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${isOnDuty ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`}></span>
              <span>{isOnDuty ? (lang === 'hi' ? 'ड्यूटी चालू' : 'On Duty') : (lang === 'hi' ? 'ऑफ ड्यूटी' : 'Off Duty')}</span>
            </div>
            <button
              onClick={() => handleSelectTab('settings')}
              className="text-[10px] text-amber-400 hover:text-amber-300 underline cursor-pointer"
            >
              {lang === 'hi' ? 'सेटिंग्स' : 'Settings'}
            </button>
          </div>
        </div>
      </aside>

      {/* ============================================================== */}
      {/* 2. MAIN CONTENT WRAPPER COLUMN                                 */}
      {/* ============================================================== */}
      <div className="flex-1 flex flex-col min-w-0">

        {/* ============================================================ */}
        {/* TOP COMMAND BAR (SLIM, PHONE-COMPATIBLE, DUTY REMOVED)       */}
        {/* ============================================================ */}
        <header className="bg-slate-950 border-b border-slate-800 sticky top-0 z-40 px-2 sm:px-6 py-2 sm:py-2.5 shadow-md overflow-x-clip">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-1.5 sm:gap-3">
            
            {/* Left: Mobile Menu Trigger + Brand Logo */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
              <button
                onClick={() => setMobileSidebarOpen(true)}
                className="md:hidden p-1.5 sm:p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer transition-colors shrink-0"
                aria-label="Open navigation menu"
                title="Open menu"
              >
                <Menu className="w-5 h-5 text-amber-400" />
              </button>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-500 flex items-center justify-center text-white text-sm sm:text-base shadow-sm shrink-0">
                  🚚
                </div>
                <div className="shrink-0">
                  <div className="flex items-center gap-1 sm:gap-1.5 font-display font-black text-white text-sm sm:text-base tracking-tight leading-tight whitespace-nowrap">
                    <span>SCRAP</span>
                    <span className="text-amber-400">PAY</span>
                    <span className="px-1 sm:px-1.5 py-0.2 rounded-full text-[8px] sm:text-[9px] font-black uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      Partner
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 hidden sm:block">
                    {lang === 'hi' ? 'डोरस्टेप कबाड़ संग्रह व डिजिटल कांटा' : 'Doorstep Scrap Collections & Logistics'}
                  </p>
                </div>
              </div>
            </div>

            {/* Right: Notifications, Vehicle Switcher & CIRCULAR PROFILE AVATAR (Protected from mobile cutting) */}
            <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
              
              {/* Notification Bell Button (Top Bar Only) */}
              <button
                onClick={() => setIsNotificationsOpen(prev => !prev)}
                className={`relative p-1.5 sm:p-2 rounded-xl transition-all cursor-pointer border shrink-0 ${
                  isNotificationsOpen
                    ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                    : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300'
                }`}
                title={
                  !isOnDuty
                    ? (lang === 'hi' ? 'ऑफ ड्यूटी - नोटिफिकेशन म्यूट हैं' : 'Off Duty - Notifications Muted')
                    : (lang === 'hi' ? 'ग्राहक आर्डर नोटिफिकेशन' : 'Customer Order Notifications')
                }
              >
                {!isOnDuty ? (
                  <BellOff className="w-4 h-4 text-slate-500" />
                ) : (
                  <Bell className="w-4 h-4 text-amber-400" />
                )}
                {isOnDuty && unreadNotificationsCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-white font-mono text-[9px] font-black flex items-center justify-center animate-pulse">
                    {unreadNotificationsCount}
                  </span>
                )}
              </button>

              {/* Vehicle Selector Badge */}
              <button
                onClick={() => setIsVehicleModalOpen(true)}
                className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-bold text-slate-200 transition-colors cursor-pointer shrink-0"
                title="Change collection vehicle"
              >
                <span className="text-sm">{vehicleConfig.icon}</span>
                <span className="hidden sm:inline font-mono text-[11px]">{vehicleConfig.name.split(' ')[0]}</span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 hidden sm:inline" />
              </button>

              {/* Collector Unique Code Badge */}
              <div
                className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-mono font-black"
                title="Verified Unique Collector Identifier"
              >
                <span>ID:</span>
                <span>{user.pickerCode || `PKR-${user.uid.slice(-5).toUpperCase()}`}</span>
              </div>

              {/* CIRCLE PROFILE (Shrink-0 and guaranteed perfect circle, never cut off on mobile) */}
              <button
                onClick={() => handleSelectTab('profile')}
                className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full border-2 overflow-hidden cursor-pointer shadow-md hover:scale-105 transition-all shrink-0 relative bg-slate-800 flex items-center justify-center ${
                  activeTab === 'profile'
                    ? 'border-amber-400 ring-2 ring-amber-400/40'
                    : 'border-amber-500/80 hover:border-amber-400'
                }`}
                title={lang === 'hi' ? 'पार्टनर प्रोफ़ाइल देखें' : 'View Partner Profile'}
                aria-label="Partner Profile"
              >
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Partner'}
                    className="w-full h-full object-cover rounded-full shrink-0"
                  />
                ) : (
                  <div className="w-full h-full rounded-full bg-amber-500 text-slate-950 font-black flex items-center justify-center text-xs sm:text-sm shrink-0">
                    {(user.displayName || 'P').charAt(0).toUpperCase()}
                  </div>
                )}
              </button>

            </div>

          </div>
        </header>

        {/* ============================================================== */}
        {/* 3. MAIN WORKSPACE / TAB CONTENT                                */}
        {/* ============================================================== */}
        <main className="flex-1 max-w-7xl w-full mx-auto p-3 sm:p-6 lg:p-8 space-y-6">

        {/* ============================================================ */}
        {/* TAB A: DASHBOARD                                             */}
        {/* ============================================================ */}
        {activeTab === 'dashboard' && (
          <div className="space-y-6">

            {/* Quick Shortcut: On / Off Duty Shift Toggle */}
            <div className={`rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all shadow-sm ${
              isOnDuty
                ? 'bg-emerald-950/50 border-emerald-500/40'
                : 'bg-rose-950/50 border-rose-500/40'
            }`}>
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                  isOnDuty
                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                    : 'bg-rose-500/20 border-rose-500/40 text-rose-400'
                }`}>
                  {isOnDuty ? <Bell className="w-5 h-5" /> : <BellOff className="w-5 h-5" />}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${isOnDuty ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`}></span>
                    <h3 className="text-sm font-black text-white">
                      {lang === 'hi'
                        ? (isOnDuty ? 'ड्यूटी स्थिति: ऑन ड्यूटी (सक्रिय)' : 'ड्यूटी स्थिति: ऑफ ड्यूटी (विराम)')
                        : (isOnDuty ? 'Shift Status: ON DUTY' : 'Shift Status: OFF DUTY')}
                    </h3>
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    {isOnDuty
                      ? (lang === 'hi'
                          ? 'आप सक्रिय हैं — नए ग्राहक पिकअप आर्डर और नोटिफिकेशन लाइव मिल रहे हैं।'
                          : 'You are active — receiving live customer pickup alerts & auto-assignments.')
                      : (lang === 'hi'
                          ? 'आप ऑफ ड्यूटी हैं — नए आर्डर नोटिफिकेशन अभी बंद (म्यूट) हैं।'
                          : 'You are on break — incoming order notifications are paused.')}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleToggleDuty}
                role="switch"
                aria-checked={isOnDuty}
                className={`px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2.5 shadow-md shrink-0 border ${
                  isOnDuty
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400 shadow-emerald-950/50'
                    : 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400 shadow-rose-950/50'
                }`}
              >
                <span className={`w-9 h-5 rounded-full p-0.5 flex items-center transition-colors ${
                  isOnDuty ? 'bg-emerald-900/70 justify-end' : 'bg-rose-950/70 justify-start'
                }`}>
                  <span className="w-4 h-4 rounded-full bg-white shadow-xs"></span>
                </span>
                <span>
                  {isOnDuty
                    ? (lang === 'hi' ? 'ऑफ ड्यूटी करें' : 'Go Off Duty')
                    : (lang === 'hi' ? 'ऑन ड्यूटी जाएं' : 'Go On Duty')}
                </span>
              </button>
            </div>
            
            {/* Top Shift Metrics Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              
              {/* 1. Vehicle Capacity Meter */}
              <div className="bg-slate-800/80 border border-slate-700/80 rounded-2xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400 font-bold">
                  <span>{lang === 'hi' ? 'वाहन पेलोड' : 'Vehicle Payload'}</span>
                  <span className="text-amber-400 font-mono">{vehicleConfig.icon} {vehicleConfig.capacityKg} kg</span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-black text-white font-mono">{totalKgCollectedToday}</span>
                  <span className="text-xs text-slate-400 font-bold">/ {vehicleConfig.capacityKg} kg</span>
                </div>
                <div className="w-full bg-slate-900 rounded-full h-2 overflow-hidden border border-slate-700">
                  <div
                    className="bg-amber-500 h-full transition-all duration-500"
                    style={{ width: `${payloadPercentage}%` }}
                  ></div>
                </div>
              </div>

              {/* 2. Collections Count */}
              <div className="bg-slate-800/80 border border-slate-700/80 rounded-2xl p-4 space-y-1">
                <span className="text-xs text-slate-400 font-bold">
                  {lang === 'hi' ? 'आज के कुल कलेक्शन' : "Today's Collections"}
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-black text-white font-mono">{totalCollectionsCount}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400">
                    {pendingCustomerPickups.length} {lang === 'hi' ? 'असाइन आर्डर' : 'Assigned Pickups'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 font-medium">
                  {lang === 'hi' ? 'प्रमाणित डिजिटल कांटा रिकॉर्ड' : 'Live calibrated scale logs'}
                </p>
              </div>

              {/* 3. Real Payouts Handed Over */}
              <div className="bg-slate-800/80 border border-slate-700/80 rounded-2xl p-4 space-y-1">
                <span className="text-xs text-slate-400 font-bold">
                  {lang === 'hi' ? 'कुल संवितरित राशि' : 'Total Payouts Logged'}
                </span>
                <div className="text-2xl font-black text-emerald-400 font-mono">
                  ₹{totalPayoutHandedToday.toLocaleString()}
                </div>
                <p className="text-[11px] text-slate-400 font-medium">
                  {lang === 'hi' ? '100% ऑनलाइन यूपीआई व बैंक निपटान' : '100% Online UPI & bank settlements'}
                </p>
              </div>

              {/* 4. Vehicle Status */}
              <div className="bg-slate-800/80 border border-slate-700/80 rounded-2xl p-4 space-y-1">
                <span className="text-xs text-slate-400 font-bold">
                  {lang === 'hi' ? 'संग्रहण साधन' : 'Active Vehicle'}
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-2xl">{vehicleConfig.icon}</span>
                  <span className="text-sm font-black text-slate-100 font-mono">{vehicleConfig.name}</span>
                </div>
                <button
                  onClick={() => setIsVehicleModalOpen(true)}
                  className="text-[11px] text-amber-400 hover:text-amber-300 font-bold underline cursor-pointer"
                >
                  {lang === 'hi' ? 'वाहन बदलें' : 'Change Vehicle'}
                </button>
              </div>

            </div>

            {/* Quick Action: Mark New Scrap Collection Banner */}
            <div className="bg-gradient-to-r from-amber-600/20 via-emerald-600/20 to-slate-800/80 border border-amber-500/40 rounded-3xl p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="space-y-1 text-center sm:text-left">
                <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'त्वरित संग्रहण' : 'Instant Field Entry'}</span>
                </div>
                <h3 className="text-lg font-black text-white">
                  {lang === 'hi' ? 'नया कबाड़ कलेक्शन दर्ज करें' : 'Mark New Scrap Collection'}
                </h3>
                <p className="text-xs text-slate-300 max-w-xl">
                  {lang === 'hi'
                    ? 'कबाड़ का प्रकार चुनें, वजन या मात्रा दर्ज करें। समय स्वतः दर्ज होगा और तुरंत रसीद बनेगी।'
                    : 'Select scrap type, measure weight or quantity. Automatic timestamping records the exact collection time.'}
                </p>
              </div>
              <button
                onClick={() => setActiveTab('collections')}
                className="px-6 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center gap-2 shadow-lg shadow-amber-500/20 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{lang === 'hi' ? 'कलेक्शन फॉर्म खोलें' : 'Open Collections Page'}</span>
              </button>
            </div>

            {/* Assigned Customer Doorstep Pickups */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-200 uppercase tracking-wider flex items-center gap-2">
                  <Truck className="w-4 h-4 text-amber-400" />
                  <span>{lang === 'hi' ? 'ग्राहकों द्वारा बुक किए गए पिकअप' : 'Assigned Customer Pickups'}</span>
                </h3>
                <span className="text-xs font-mono text-slate-400">
                  {pendingCustomerPickups.length} {lang === 'hi' ? 'लंबित' : 'Pending'}
                </span>
              </div>

              {pendingCustomerPickups.length === 0 ? (
                <div className="bg-slate-800/40 border border-slate-800 rounded-2xl p-6 text-center space-y-2">
                  <div className="text-2xl">📋</div>
                  <h4 className="text-sm font-bold text-slate-300">
                    {lang === 'hi' ? 'वर्तमान में कोई असाइन पिकअप नहीं' : 'No Scheduled Customer Pickups'}
                  </h4>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    {lang === 'hi'
                      ? 'जब ग्राहक कबाड़ पिकअप शेड्यूल करेंगे, वे यहाँ दिखेंगे। आप फील्ड में सीधे कलेक्शंस टैब से भी कबाड़ दर्ज कर सकते हैं।'
                      : 'When customers book doorstep scrap pickups, they will appear here. You can also log direct neighborhood collections in the Collections tab.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {pendingCustomerPickups.map((pickup, idx) => {
                    const isUnlocked = ['accepted', 'arrived', 'inspection_submitted', 'awaiting_customer_confirmation'].includes(pickup.status);
                    return (
                      <div
                        key={pickup.id}
                        className="bg-slate-800/80 border border-slate-700 rounded-2xl p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-6 h-6 rounded-lg bg-amber-500 text-slate-950 font-black text-xs flex items-center justify-center font-mono shrink-0">
                              #{idx + 1}
                            </span>
                            <span className="font-mono text-xs font-bold text-slate-300 truncate">{pickup.id}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {!pickup.assignedPickerUid && (
                              <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 uppercase">
                                {lang === 'hi' ? 'ओपन कतार' : 'OPEN QUEUE'}
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 uppercase">
                              {pickup.status}
                            </span>
                          </div>
                        </div>

                        <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-800 space-y-1 text-xs">
                          <div className="font-bold text-white">{pickup.customerName || 'Customer'}</div>
                          <div className="text-slate-400 flex items-start gap-1">
                            <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                            <span>
                              {pickup.finalAreaName || pickup.selectedAreaName || pickup.redactedLocationHint || 'Service Zone'}
                              {!isUnlocked && ' (Accept order to unlock doorstep location)'}
                            </span>
                          </div>
                          <div className="text-slate-400">
                            <span className="text-slate-500">Items: </span>
                            <span className="text-slate-200 font-semibold">{pickup.items} • {pickup.estimatedWeight}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleSelectTab('assigned_pickups')}
                            className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                          >
                            <Scale className="w-3.5 h-3.5" />
                            <span>
                              {isUnlocked
                                ? (lang === 'hi' ? 'नेविगेट / निरीक्षण करें' : 'Navigate / Inspect Order')
                                : (lang === 'hi' ? 'ऑर्डर स्वीकार / पढ़ें' : 'Accept or Review Order')}
                            </span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Recent Collections Quick Strip */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-200 uppercase tracking-wider flex items-center gap-2">
                  <Clock className="w-4 h-4 text-emerald-400" />
                  <span>{lang === 'hi' ? 'हालिया दर्ज किए गए कलेक्शन' : 'Recent Marked Collections'}</span>
                </h3>
                {collections.length > 0 && (
                  <button
                    onClick={() => setActiveTab('collections')}
                    className="text-xs text-amber-400 hover:text-amber-300 font-bold underline cursor-pointer"
                  >
                    {lang === 'hi' ? 'सभी देखें' : 'View All'}
                  </button>
                )}
              </div>

              {collections.length === 0 ? (
                <div className="bg-slate-800/40 border border-slate-800 rounded-2xl p-6 text-center space-y-2">
                  <div className="text-2xl">⚖️</div>
                  <h4 className="text-sm font-bold text-slate-300">
                    {lang === 'hi' ? 'आज अभी तक कोई कलेक्शन दर्ज नहीं' : 'No Collections Marked Yet Today'}
                  </h4>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    {lang === 'hi'
                      ? 'जब आप कबाड़ इकट्ठा करके वजन दर्ज करेंगे, वह ऑटोमैटिक टाइमस्टैम्प के साथ यहाँ रिकॉर्ड होगा।'
                      : 'When you collect scrap from households or businesses, log it in Collections to record exact weight and automatic timestamp.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {collections.slice(0, 3).map((col) => (
                    <div
                      key={col.id}
                      className="bg-slate-800/80 border border-slate-700 rounded-2xl p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[11px] font-bold text-amber-400">{col.id}</span>
                        <span className="text-[10px] font-mono font-bold text-slate-400 flex items-center gap-1">
                          <Clock className="w-3 h-3 text-emerald-400" />
                          {col.autoTimestamp}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-white truncate">{col.scrapTypeName}</div>
                      <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-700/60">
                        <span className="text-slate-300 font-mono">
                          {col.quantityOrWeight} {col.unit}
                        </span>
                        <span className="text-emerald-400 font-mono font-black text-sm">
                          ₹{col.totalPayout}
                        </span>
                      </div>
                      <button
                        onClick={() => setViewingReceipt(col)}
                        className="w-full py-1.5 rounded-xl bg-slate-700/60 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Printer className="w-3 h-3" />
                        <span>{lang === 'hi' ? 'रसीद देखें' : 'View Slip'}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

          </div>
        )}

        {/* ============================================================ */}
        {/* TAB B: RATES                                                 */}
        {/* ============================================================ */}
        {activeTab === 'rates' && (
          <div className="space-y-6">
            
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-xl sm:text-2xl font-black font-display text-white">
                    {lang === 'hi' ? 'पिकर बॉय लाइव कबाड़ दर सूची' : 'Picker Boy Scrap Rate Card'}
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-500/20 text-amber-300 border border-amber-500/40">
                    {lang === 'hi' ? 'बैकएंड सिंक्ड (पिकर दरें)' : 'Synced Live · Picker Rates'}
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  {lang === 'hi'
                    ? 'एडमिन बैकएंड व सुपर एडमिन द्वारा स्वीकृत फील्ड कलेक्शन खरीद मूल्य'
                    : 'Backend-approved Picker Boy field collection rates managed by Finance Admin & Super Admin'}
                </p>
              </div>

              {/* Search Bar */}
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={rateSearch}
                  onChange={(e) => setRateSearch(e.target.value)}
                  placeholder={lang === 'hi' ? 'कबाड़ खोजें...' : 'Search scrap rates...'}
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-2 overflow-x-auto pb-2">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setRateCategoryFilter(cat)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                    rateCategoryFilter === cat
                      ? 'bg-amber-500 text-slate-950 font-black'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* Rates Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredRates.map((rate) => (
                <div
                  key={rate.id}
                  className="bg-slate-800/80 border border-slate-700 hover:border-amber-500/50 rounded-2xl p-4 space-y-3 transition-all flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-2xl">{rate.icon}</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-900 text-amber-400 border border-amber-500/30">
                        {rate.category}
                      </span>
                    </div>

                    <div>
                      <h4 className="text-sm font-black text-white">
                        {lang === 'hi' ? rate.nameHi : rate.nameEn}
                      </h4>
                      <p className="text-[10px] text-slate-400">
                        {rate.govtBenchmark}
                      </p>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-700/60 flex items-center justify-between">
                    <div>
                      <span className="text-lg font-black font-mono text-emerald-400">
                        ₹{rate.rate}
                      </span>
                      <span className="text-xs text-slate-400 font-bold"> / {rate.unit}</span>
                    </div>

                    <button
                      onClick={() => {
                        handleScrapTypeSelect(rate.id);
                        setActiveTab('collections');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-1 cursor-pointer transition-colors shadow-sm"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{lang === 'hi' ? 'कलेक्शन दर्ज करें' : 'Log Collection'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>

          </div>
        )}

        {/* ============================================================ */}
        {/* TAB C: COLLECTIONS (ORDER MARKING + AUTOMATIC TIMESTAMP)     */}
        {/* ============================================================ */}
        {activeTab === 'collections' && (
          <div className="space-y-6">
            
            <div className="space-y-1">
              <h2 className="text-xl sm:text-2xl font-black font-display text-white">
                {lang === 'hi' ? 'कलेक्शन दर्ज करें (कबाड़ मार्किंग)' : 'Mark Collected Scrap'}
              </h2>
              <p className="text-xs text-slate-400">
                {lang === 'hi'
                  ? 'कबाड़ का प्रकार और वजन/मात्रा दर्ज करें। सबमिट करने पर समय स्वतः (Auto Timestamp) सेट हो जाएगा।'
                  : 'Select scrap type, measure weight or quantity. System automatically stamps the exact completion time.'}
              </p>
            </div>

            {/* Success notification */}
            {lastMarkedSuccess && (
              <div className="bg-emerald-950/80 border border-emerald-500 rounded-2xl p-4 text-emerald-200 text-xs font-bold flex items-center gap-2 animate-in fade-in">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{lastMarkedSuccess}</span>
              </div>
            )}

            {/* Form Error */}
            {formError && (
              <div className="bg-rose-950/80 border border-rose-500 rounded-2xl p-4 text-rose-200 text-xs font-bold flex items-center gap-2">
                <X className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              
              {/* LEFT: ORDER LOGGING FORM */}
              <div className="lg:col-span-5 bg-slate-800/90 border border-slate-700 rounded-3xl p-6 space-y-4 shadow-xl">
                <div className="flex items-center justify-between pb-3 border-b border-slate-700">
                  <div className="flex items-center gap-2">
                    <Scale className="w-5 h-5 text-amber-400" />
                    <span className="text-sm font-black text-white uppercase tracking-wider">
                      {lang === 'hi' ? 'कलेक्शन फॉर्म' : 'Collection Entry Slip'}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">
                    {lang === 'hi' ? 'सटीक डिजिटल कांटा' : 'Calibrated Scale'}
                  </span>
                </div>

                <form onSubmit={handleMarkCollectionSubmit} className="space-y-4">
                  
                  {/* 1. Scrap Type Selection */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-300 uppercase">
                      {lang === 'hi' ? 'कबाड़ का प्रकार (Scrap Type)' : 'Scrap Type'}
                    </label>
                    <select
                      value={selectedScrapId}
                      onChange={(e) => handleScrapTypeSelect(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white focus:outline-none focus:border-amber-500"
                    >
                      {rates.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.icon} {lang === 'hi' ? r.nameHi : r.nameEn} (₹{r.rate}/{r.unit})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* 2. Unit & Quantity / Weight */}
                  <div className="grid grid-cols-2 gap-3">
                    
                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-slate-300 uppercase">
                        {lang === 'hi' ? 'माप इकाई (Unit)' : 'Unit'}
                      </label>
                      <select
                        value={measurementUnit}
                        onChange={(e) => setMeasurementUnit(e.target.value as 'kg' | 'piece')}
                        className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white focus:outline-none focus:border-amber-500"
                      >
                        <option value="kg">{lang === 'hi' ? 'किलोग्राम (kg)' : 'Kilograms (kg)'}</option>
                        <option value="piece">{lang === 'hi' ? 'नग / पीस (piece)' : 'Pieces / Unit'}</option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-slate-300 uppercase">
                        {measurementUnit === 'kg' 
                          ? (lang === 'hi' ? 'वजन (Weight in kg)' : 'Weight (kg)') 
                          : (lang === 'hi' ? 'मात्रा (Quantity)' : 'Quantity (units)')}
                      </label>
                      <input
                        type="number"
                        step={measurementUnit === 'kg' ? '0.1' : '1'}
                        min="0.1"
                        required
                        value={weightOrQtyInput}
                        onChange={(e) => setWeightOrQtyInput(e.target.value)}
                        placeholder={measurementUnit === 'kg' ? 'उदा. 15.5' : 'उदा. 2'}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-mono font-bold text-white focus:outline-none focus:border-amber-500"
                      />
                    </div>

                  </div>

                  {/* 3. Link to Scheduled Pickup (Optional) */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-300 uppercase">
                      {lang === 'hi' ? 'असाइन आर्डर से जोड़ें (वैकल्पिक)' : 'Link Scheduled Pickup (Optional)'}
                    </label>
                    <select
                      value={selectedPickupLink}
                      onChange={(e) => setSelectedPickupLink(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white focus:outline-none focus:border-amber-500"
                    >
                      <option value="none">
                        {lang === 'hi' ? 'सीधा / ऑन-द-स्पॉट कलेक्शन' : 'Direct / Spot Collection'}
                      </option>
                      {pendingCustomerPickups.map((p) => (
                        <option key={p.id} value={p.id}>
                          #{p.id} - {p.customerName || 'Customer'} ({p.items})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* 4. Payment Method (Online Only) & Customer Note */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-slate-300 uppercase">
                        {lang === 'hi' ? 'भुगतान (केवल ऑनलाइन)' : 'Payout (Online Only)'}
                      </label>
                      <select
                        value={payoutMethod}
                        onChange={(e) => setPayoutMethod(e.target.value as 'online_upi' | 'online_bank')}
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white focus:outline-none focus:border-amber-500"
                      >
                        <option value="online_upi">📲 {lang === 'hi' ? 'ऑनलाइन यूपीआई ट्रांसफर' : 'Instant Online UPI'}</option>
                        <option value="online_bank">🏛️ {lang === 'hi' ? 'सीधा बैंक ट्रांसफर' : 'Direct Bank Transfer'}</option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-slate-300 uppercase">
                        {lang === 'hi' ? 'नोट / ग्राहक नाम' : 'Note / Customer'}
                      </label>
                      <input
                        type="text"
                        value={customerNote}
                        onChange={(e) => setCustomerNote(e.target.value)}
                        placeholder={lang === 'hi' ? 'वैकल्पिक टिप्पणी' : 'Optional note'}
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  {/* 5. Live Math Preview */}
                  <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-2">
                    <div className="flex justify-between text-xs text-slate-400">
                      <span>{lang === 'hi' ? 'लागू सरकारी दर:' : 'Applied Official Rate:'}</span>
                      <span className="font-mono text-white font-bold">
                        ₹{currentUnitPrice} / {measurementUnit}
                      </span>
                    </div>
                    <div className="flex justify-between text-xs text-slate-400">
                      <span>{lang === 'hi' ? 'मात्रा / वजन:' : 'Input Quantity / Weight:'}</span>
                      <span className="font-mono text-white font-bold">
                        {parsedWeightOrQty} {measurementUnit}
                      </span>
                    </div>
                    <div className="flex justify-between text-xs text-slate-400 pt-1 border-t border-slate-800">
                      <span>{lang === 'hi' ? 'समय निर्धारण:' : 'Timing:'}</span>
                      <span className="text-amber-400 font-bold flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {lang === 'hi' ? 'दर्ज करते ही स्वतः सेट होगा' : 'Auto-set on marking'}
                      </span>
                    </div>
                    <div className="flex justify-between items-baseline pt-2 border-t border-slate-800">
                      <span className="text-xs font-black text-slate-200">
                        {lang === 'hi' ? 'कुल देय राशि:' : 'Total Calculated Payout:'}
                      </span>
                      <span className="text-2xl font-black font-mono text-emerald-400">
                        ₹{calculatedFormPayout}
                      </span>
                    </div>
                  </div>

                  {/* Submit Button */}
                  <button
                    type="submit"
                    className="w-full py-3.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 cursor-pointer transition-all"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{lang === 'hi' ? 'कलेक्शन दर्ज करें (समय स्वतः सेट होगा)' : 'Mark Scrap as Collected'}</span>
                  </button>

                </form>

              </div>

              {/* RIGHT: REAL COLLECTION LOG */}
              <div className="lg:col-span-7 space-y-4">
                
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-black text-slate-200 uppercase tracking-wider flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span>{lang === 'hi' ? 'दर्ज कबाड़ कलेक्शन सूची' : 'Marked Collections Log'}</span>
                  </h3>
                  <span className="text-xs font-mono text-slate-400">
                    {collections.length} {lang === 'hi' ? 'रिकॉर्ड' : 'Records'}
                  </span>
                </div>

                {collections.length === 0 ? (
                  <div className="bg-slate-800/40 border border-slate-800 rounded-3xl p-10 text-center space-y-3">
                    <div className="w-16 h-16 rounded-full bg-slate-800 flex items-center justify-center mx-auto text-3xl">
                      📦
                    </div>
                    <h4 className="text-base font-black text-white">
                      {lang === 'hi' ? 'अभी तक कोई कलेक्शन दर्ज नहीं' : 'No Scrap Collections Marked Yet'}
                    </h4>
                    <p className="text-xs text-slate-400 max-w-md mx-auto">
                      {lang === 'hi'
                        ? 'फील्ड में कबाड़ प्राप्त करने के बाद बाईं ओर दिए गए फॉर्म में कबाड़ का प्रकार और वजन दर्ज करें। हर एंट्री का सटीक समय अपने आप रिकॉर्ड होता है।'
                        : 'After receiving scrap in the field, use the form on the left to enter scrap type and weight. The exact collection time will be automatically recorded.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
                    {collections.map((col) => (
                      <div
                        key={col.id}
                        className="bg-slate-800/90 border border-slate-700 hover:border-slate-600 rounded-2xl p-4 space-y-3 shadow-md"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-black text-amber-400">
                              {col.id}
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-900 text-slate-300 font-bold">
                              {col.category}
                            </span>
                          </div>

                          {/* AUTOMATIC TIMESTAMP DISPLAY */}
                          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/70 text-emerald-300 border border-emerald-500/30 text-xs font-mono font-bold">
                            <Clock className="w-3.5 h-3.5 text-emerald-400" />
                            <span>{col.autoTimestamp}</span>
                            <span className="text-[10px] text-emerald-400/80">({col.autoDate})</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between bg-slate-900/60 p-3 rounded-xl border border-slate-800">
                          <div>
                            <span className="text-xs text-slate-400 block font-medium">Scrap Item</span>
                            <span className="text-sm font-black text-white">{col.scrapTypeName}</span>
                          </div>
                          <div className="text-right">
                            <span className="text-xs text-slate-400 block font-medium">Measured Weight / Qty</span>
                            <span className="text-sm font-black text-amber-400 font-mono">
                              {col.quantityOrWeight} {col.unit}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
                          <div className="flex items-center gap-2">
                            <span>Rate: ₹{col.ratePerUnit}/{col.unit}</span>
                            <span>•</span>
                            <span className="capitalize">{col.payoutMethod === 'online_bank' ? '🏛️ Bank Transfer' : '📲 Online UPI'}</span>
                            {col.customerNote && (
                              <>
                                <span>•</span>
                                <span className="text-slate-300 truncate max-w-[120px]">{col.customerNote}</span>
                              </>
                            )}
                          </div>

                          <div className="flex items-center gap-3">
                            <span className="text-base font-black font-mono text-emerald-400">
                              ₹{col.totalPayout}
                            </span>
                            <button
                              onClick={() => setViewingReceipt(col)}
                              className="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Printer className="w-3 h-3" />
                              <span>{lang === 'hi' ? 'रसीद' : 'Slip'}</span>
                            </button>
                          </div>
                        </div>

                      </div>
                    ))}
                  </div>
                )}

              </div>

            </div>

          </div>
        )}

        {/* ============================================================ */}
        {/* TAB: MY ASSIGNED PICKUPS (FEATURE 6: AREA-BASED DISPATCH)    */}
        {/* ============================================================ */}
        {activeTab === 'assigned_pickups' && (
          <PickerAssignedPickups
            lang={lang}
            currentUser={user}
            onNavigateToPickup={(pickup) => {
              setNavTargetPickupId(pickup.id);
              handleSelectTab('map');
            }}
            onOpenInspectionForPickup={(pickup) => {
              setInspectingPickup(pickup);
            }}
          />
        )}

        {/* ============================================================ */}
        {/* TAB: MAP & ROUTE (CUSTOMER LOCATIONS & LIVE TRACKING)        */}
        {/* ============================================================ */}
        {activeTab === 'map' && (
          <PickerRouteMap
            lang={lang}
            currentUser={user}
            pickups={mergedPickerPickups}
            initialSelectedPickupId={navTargetPickupId}
            onOpenInspectionForPickup={(pickup) => {
              setInspectingPickup(pickup);
            }}
          />
        )}

        {/* ============================================================ */}
        {/* TAB: PROFILE (JUST LIKE THE USER PROFILE ONE)                */}
        {/* ============================================================ */}
        {activeTab === 'profile' && (
          <div className="space-y-6 max-w-3xl mx-auto">
            
            <div className="space-y-1">
              <h2 className="text-xl sm:text-2xl font-black font-display text-white">
                {lang === 'hi' ? 'पिकर पार्टनर प्रोफ़ाइल' : 'Field Partner Profile'}
              </h2>
              <p className="text-xs text-slate-400">
                {lang === 'hi'
                  ? 'अपनी प्रोफ़ाइल फ़ोटो, नाम, संपर्क विवरण और सीधे बैंक/यूपीआई भुगतान की जानकारी प्रबंधित करें'
                  : 'Manage your partner photo, full name, contact information, and online settlement details'}
              </p>
            </div>

            {/* Profile Card Header (exact format as customer profile) */}
            <div className="bg-slate-800/90 border border-slate-700 rounded-3xl p-6 sm:p-8 text-center space-y-4 shadow-xl">
              
              {/* Profile Photo with Camera Overlay */}
              <div className="relative w-28 h-28 mx-auto group">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName}
                    className="w-28 h-28 rounded-full object-cover border-4 border-amber-500 shadow-xl"
                  />
                ) : (
                  <div className="w-28 h-28 rounded-full bg-amber-500 text-slate-950 font-black text-4xl flex items-center justify-center shadow-xl">
                    {(user.displayName || 'P').charAt(0).toUpperCase()}
                  </div>
                )}

                {/* Device upload label overlay */}
                <label
                  htmlFor="picker-profile-upload"
                  className="absolute inset-0 rounded-full bg-black/60 text-white flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer border-4 border-transparent"
                  title="Upload photo from device"
                >
                  <Camera className="w-7 h-7 text-amber-400" />
                  <span className="text-[10px] font-bold mt-1">Upload</span>
                </label>

                <input
                  id="picker-profile-upload"
                  type="file"
                  accept="image/*"
                  onChange={handlePickerPhotoUpload}
                  className="hidden"
                />
              </div>

              {/* Upload Button */}
              <div>
                <label
                  htmlFor="picker-profile-upload"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 cursor-pointer shadow-sm transition-colors"
                >
                  <Camera className="w-3.5 h-3.5 text-amber-400" />
                  <span>{lang === 'hi' ? 'प्रोफ़ाइल फ़ोटो बदलें' : 'Change Profile Picture'}</span>
                </label>
                {profilePhotoError && (
                  <p className="text-[11px] text-rose-400 font-bold mt-2">{profilePhotoError}</p>
                )}
              </div>

              {/* Verified Unique Picker Code ID Badge */}
              <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-mono font-black shadow-sm">
                <ShieldCheck className="w-4 h-4 text-amber-400" />
                <span>OFFICIAL COLLECTOR ID: {user.pickerCode || `PKR-${user.uid.slice(-5).toUpperCase()}`}</span>
              </div>

              {/* Inputs Form */}
              <div className="w-full max-w-md mx-auto space-y-4 pt-2 text-left">
                
                {/* Full Name */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-extrabold text-slate-300 uppercase tracking-wider">
                    {lang === 'hi' ? 'पार्टनर का पूरा नाम' : 'Partner Full Name'}
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-amber-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={profileNameInput}
                      onChange={(e) => setProfileNameInput(e.target.value)}
                      placeholder={lang === 'hi' ? 'अपना पूरा नाम दर्ज करें' : 'Enter your full name'}
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                {/* Contact Phone */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-extrabold text-slate-300 uppercase tracking-wider">
                    {lang === 'hi' ? 'मोबाइल नंबर (कॉल व सत्यापन)' : 'Contact Phone Number'}
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-amber-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={profilePhoneInput}
                      onChange={(e) => setProfilePhoneInput(e.target.value)}
                      placeholder={lang === 'hi' ? '10 अंकों का मोबाइल नंबर' : 'Enter mobile number'}
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-mono font-bold text-white focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                {/* Partner Direct Settlement UPI */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-extrabold text-slate-300 uppercase tracking-wider">
                    {lang === 'hi' ? 'डिजिटल यूपीआई आईडी (कमीशन व आय निपटान)' : 'Partner UPI ID (Instant Payouts)'}
                  </label>
                  <div className="relative">
                    <Zap className="w-4 h-4 text-emerald-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={profileUpiInput}
                      onChange={(e) => setProfileUpiInput(e.target.value)}
                      placeholder="yourname@upi"
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-mono font-bold text-white focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500">
                    {lang === 'hi'
                      ? '100% ऑनलाइन डिजिटल भुगतान: आपका कमीशन तुरंत इस यूपीआई पर स्थानांतरित होगा।'
                      : '100% Online Digital Settlement: Commission & payouts credited to this UPI.'}
                  </p>
                </div>

                {/* Save Button */}
                <button
                  type="button"
                  onClick={handleSavePickerProfile}
                  className="w-full py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-amber-500/20 transition-all mt-2"
                >
                  <Check className="w-4 h-4" />
                  <span>{lang === 'hi' ? 'प्रोफ़ाइल सहेजें' : 'Save Profile Changes'}</span>
                </button>

                {profileSaveSuccess && (
                  <div className="p-3 rounded-2xl bg-emerald-950/80 border border-emerald-500/50 text-emerald-300 text-xs font-bold flex items-center justify-center gap-2 animate-in fade-in">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span>{lang === 'hi' ? 'प्रोफ़ाइल विवरण सफलतापूर्वक सहेजा गया!' : 'Profile updated successfully!'}</span>
                  </div>
                )}

                {/* Email & Partner Credentials */}
                <div className="pt-3 border-t border-slate-700/80 space-y-2 text-xs text-slate-400">
                  <div className="flex justify-between items-center">
                    <span>{lang === 'hi' ? 'ईमेल पता' : 'Registered Email'}:</span>
                    <span className="font-mono text-slate-200">{user.email || 'partner@scrappay.com'}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span>{lang === 'hi' ? 'पार्टनर आईडी' : 'Partner ID'}:</span>
                    <span className="font-mono font-bold text-amber-400">SP-PKR-{user.uid.slice(-6).toUpperCase()}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span>{lang === 'hi' ? 'सत्यापन स्थिति' : 'Verification'}:</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                      CPCB / MSTC Verified Partner
                    </span>
                  </div>
                </div>

              </div>

            </div>

            {/* Vehicle & Logistics Badges */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-slate-800/80 border border-slate-700 rounded-3xl p-5 space-y-2">
                <div className="flex items-center gap-2 text-amber-400 font-bold text-xs uppercase">
                  <Truck className="w-4 h-4" />
                  <span>{lang === 'hi' ? 'संग्रहण वाहन' : 'Assigned Vehicle'}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-3xl">{vehicleConfig.icon}</span>
                  <div>
                    <h4 className="text-sm font-black text-white">{vehicleConfig.name}</h4>
                    <span className="text-xs text-slate-400 font-mono">Payload: {vehicleConfig.capacityKg} kg</span>
                  </div>
                </div>
              </div>

              <div className="bg-slate-800/80 border border-slate-700 rounded-3xl p-5 space-y-2">
                <div className="flex items-center gap-2 text-emerald-400 font-bold text-xs uppercase">
                  <Scale className="w-4 h-4" />
                  <span>{lang === 'hi' ? 'डिजिटल कांटा प्रमाणीकरण' : 'Calibrated Scale'}</span>
                </div>
                <h4 className="text-sm font-black text-white">ISO-9001 Certified Scale</h4>
                <p className="text-xs text-slate-400">Tare & load cell calibrated for precision measurement.</p>
              </div>
            </div>

          </div>
        )}

        {/* ============================================================ */}
        {/* TAB D: REFER & EARN (₹10 EACH · SINGLE-USE PER ACCOUNT)      */}
        {/* ============================================================ */}
        {activeTab === 'refer' && (() => {
          const shareLink = `https://scrappay.com/?ref=${encodeURIComponent(pickerReferralCode)}`;
          const waHref = `https://api.whatsapp.com/send?text=${encodeURIComponent(
            lang === 'hi'
              ? `ScrapPay पर मेरा रेफरल कोड ${pickerReferralCode} उपयोग करें — हम दोनों को ₹10 मिलेंगे (प्रति खाता एक बार): ${shareLink}`
              : `Use my ScrapPay referral code ${pickerReferralCode} — BOTH of us get ₹10! (Once per account): ${shareLink}`
          )}`;

          const handleApplyPickerReferral = async (e: React.FormEvent) => {
            e.preventDefault();
            setPickerRefFeedback(null);

            if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
              setPickerRefFeedback({
                type: 'error',
                message: lang === 'hi' ? 'सत्यापित खाते से लॉगिन आवश्यक है।' : 'Please sign in with a verified account to redeem.'
              });
              return;
            }
            if (user.appliedReferralCode) {
              setPickerRefFeedback({
                type: 'error',
                message:
                  lang === 'hi'
                    ? `कोड ${user.appliedReferralCode} पहले ही उपयोग किया जा चुका है।`
                    : `Code ${user.appliedReferralCode} already redeemed once on this account.`
              });
              return;
            }
            const clean = pickerRefInput.trim().toUpperCase();
            if (!clean || clean.length < 4) {
              setPickerRefFeedback({
                type: 'error',
                message: lang === 'hi' ? 'मान्य रेफरल कोड दर्ज करें।' : 'Please enter a valid referral code.'
              });
              return;
            }
            if (clean === pickerReferralCode) {
              setPickerRefFeedback({
                type: 'error',
                message: lang === 'hi' ? 'अपना स्वयं का कोड उपयोग नहीं कर सकते।' : 'Cannot redeem your own referral code.'
              });
              return;
            }

            setPickerRefApplying(true);
            try {
              const res = await redeemReferralCodeInFirestore(user.uid, user.displayName || 'Field Partner', clean);
              if (onUpdateUser) {
                onUpdateUser({
                  balance: res.redeemerNewBalance,
                  referralCode: pickerReferralCode,
                  appliedReferralCode: res.code
                });
              }
              setPickerRefInput('');
              setPickerRefFeedback({
                type: 'success',
                message:
                  lang === 'hi'
                    ? `कोड ${res.code} लागू हो गया — ₹10 आपको व ₹10 ${res.referrerName} को मिले!`
                    : `Redeemed ${res.code}! ₹10 credited to your balance and ₹10 to ${res.referrerName}!`
              });
            } catch (err: any) {
              const codeErr = err?.message || '';
              setPickerRefFeedback({
                type: 'error',
                message:
                  codeErr === 'ALREADY_USED'
                    ? (lang === 'hi' ? 'रेफरल कोड प्रति खाता केवल एक बार उपयोग किया जा सकता है।' : 'Referral code can only be used once per account.')
                    : codeErr === 'SELF_REFERRAL'
                    ? (lang === 'hi' ? 'अपना कोड उपयोग नहीं कर सकते।' : 'Cannot use your own referral code.')
                    : (lang === 'hi' ? 'यह रेफरल कोड अमान्य है या मौजूद नहीं है।' : 'Referral code not found or invalid.')
              });
            } finally {
              setPickerRefApplying(false);
            }
          };

          return (
            <div className="space-y-6 max-w-3xl mx-auto">
              <div className="text-center space-y-1">
                <h2 className="text-2xl font-black font-display text-white">
                  {lang === 'hi' ? 'रेफर और ₹10-₹10 कमाएं' : 'Refer & Earn ₹10 Each'}
                </h2>
                <p className="text-xs text-slate-400">
                  {lang === 'hi'
                    ? 'कोड साझा करने वाले व उपयोग करने वाले दोनों को ₹10 मिलते हैं (प्रति खाता 1 बार)'
                    : 'Both the code owner and code user receive ₹10 each (usable once per account)'}
                </p>
              </div>

              {/* Banner */}
              <div className="bg-gradient-to-r from-emerald-950 via-slate-800 to-amber-950 rounded-3xl p-6 border border-emerald-500/40 text-center space-y-3 shadow-lg">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto text-2xl border border-emerald-500/30">
                  🎁
                </div>
                <h3 className="text-base sm:text-lg font-black text-white max-w-md mx-auto">
                  {lang === 'hi'
                    ? 'अपना कोड शेयर करें — दोनों पक्षों को सीधे वॉलेट में ₹10 बोनस मिलेगा!'
                    : 'Share your referral code — BOTH you and the code user earn ₹10 instantaneously!'}
                </h3>
                <div className="grid grid-cols-2 gap-3 max-w-sm mx-auto pt-2">
                  <div className="bg-slate-900/70 border border-slate-700 rounded-2xl p-3">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">{lang === 'hi' ? 'कुल रेफरल' : 'Referrals'}</span>
                    <span className="text-lg font-black font-mono text-white">{user.referralCount || 0}</span>
                  </div>
                  <div className="bg-slate-900/70 border border-emerald-500/30 rounded-2xl p-3">
                    <span className="text-[10px] font-bold text-emerald-300 uppercase block">{lang === 'hi' ? 'रेफरल कमाई' : 'Earnings'}</span>
                    <span className="text-lg font-black font-mono text-emerald-400">₹{user.referralEarnings || 0}</span>
                  </div>
                </div>
              </div>

              {/* Real Partner Code Box */}
              <div className="bg-slate-800/80 rounded-3xl border border-slate-700 p-6 space-y-4">
                <span className="text-xs text-slate-400 font-bold block text-center uppercase tracking-wider">
                  {lang === 'hi' ? 'आपका अनूठा ₹10 रेफरल कोड' : 'Your Unique ₹10 Referral Code'}
                </span>

                <div className="p-4 rounded-2xl border-2 border-dashed border-amber-500/60 bg-slate-900 flex items-center justify-between text-base sm:text-lg font-black font-mono tracking-widest text-amber-400">
                  <span>{pickerReferralCode}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(pickerReferralCode);
                      setPickerRefCopied('code');
                      setTimeout(() => setPickerRefCopied(null), 2000);
                    }}
                    className="px-2.5 py-1.5 hover:bg-slate-800 rounded-xl text-slate-300 hover:text-white cursor-pointer transition-colors text-xs font-sans font-bold flex items-center gap-1"
                    title="Copy Code"
                  >
                    {pickerRefCopied === 'code' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    <span>{pickerRefCopied === 'code' ? (lang === 'hi' ? 'कॉपी हुआ' : 'Copied') : (lang === 'hi' ? 'कॉपी' : 'Copy')}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs shadow-md flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>{lang === 'hi' ? 'व्हाट्सएप पर शेयर करें' : 'Share on WhatsApp'}</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(shareLink);
                      setPickerRefCopied('link');
                      setTimeout(() => setPickerRefCopied(null), 2000);
                    }}
                    className="py-3 px-4 rounded-2xl bg-slate-700 hover:bg-slate-600 text-slate-100 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    {pickerRefCopied === 'link' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    <span>
                      {pickerRefCopied === 'link'
                        ? (lang === 'hi' ? 'लिंक कॉपी हुआ!' : 'Link Copied!')
                        : (lang === 'hi' ? 'रेफरल लिंक कॉपी करें' : 'Copy Referral Link')}
                    </span>
                  </button>
                </div>

                {/* Redeem Referral Code (Once per account) */}
                <div className="pt-4 border-t border-slate-700 space-y-2.5">
                  <label className="text-xs font-black text-slate-200 uppercase tracking-wider block">
                    {lang === 'hi' ? 'रेफरल कोड लागू करें (1 बार · दोनों को ₹10)' : 'Redeem Referral Code (Once · ₹10 Both)'}
                  </label>
                  {user.appliedReferralCode ? (
                    <div className="p-3 rounded-2xl bg-emerald-950/60 border border-emerald-500/40 text-xs font-bold text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>
                        {lang === 'hi'
                          ? `कोड ${user.appliedReferralCode} पहले ही उपयोग हो चुका है।`
                          : `Code ${user.appliedReferralCode} already used on this account.`}
                      </span>
                    </div>
                  ) : (
                    <form onSubmit={handleApplyPickerReferral} className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={pickerRefInput}
                        disabled={pickerRefApplying}
                        onChange={(e) => setPickerRefInput(e.target.value.toUpperCase())}
                        placeholder={lang === 'hi' ? 'रेफरल कोड दर्ज करें' : 'Enter referral code'}
                        className="flex-1 px-4 py-2.5 rounded-2xl bg-slate-900 border border-slate-700 text-xs font-mono font-bold uppercase text-white focus:border-amber-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={pickerRefApplying}
                        className="px-5 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs cursor-pointer disabled:opacity-60"
                      >
                        {pickerRefApplying
                          ? (lang === 'hi' ? 'प्रक्रिया जारी...' : 'Applying...')
                          : (lang === 'hi' ? 'लागू करें (₹10 दोनों को)' : 'Redeem (₹10 Both)')}
                      </button>
                    </form>
                  )}
                  {pickerRefFeedback && (
                    <div
                      className={`p-3 rounded-2xl text-xs font-bold border ${
                        pickerRefFeedback.type === 'success'
                          ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-300'
                          : 'bg-rose-950/70 border-rose-500/50 text-rose-300'
                      }`}
                    >
                      {pickerRefFeedback.message}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        {/* ============================================================ */}
        {/* TAB E: SETTINGS PAGE                                         */}
        {/* (Includes: Language, Logout, Call & Support, Vehicle/Status) */}
        {/* ============================================================ */}
        {activeTab === 'settings' && (
          <div className="space-y-6 max-w-3xl mx-auto">
            
            <div className="border-b border-slate-800 pb-3">
              <h2 className="text-xl sm:text-2xl font-black font-display text-white">
                {lang === 'hi' ? 'पार्टनर सेटिंग्स व सहायता केंद्र' : 'Partner Settings & Support Hub'}
              </h2>
              <p className="text-xs text-slate-400">
                {lang === 'hi'
                  ? 'भाषा प्राथमिकता, आधिकारिक सपोर्ट हेल्पलाइन, वाहन नियंत्रण व लॉग आउट'
                  : 'Language preferences, official helpline desk, vehicle controls and account session'}
              </p>
            </div>

            {/* 0. DUTY SHIFT TOGGLE (SHIFTED FROM TOP HEADER) */}
            <div className="bg-slate-800/90 border border-slate-700 rounded-3xl p-5 sm:p-6 shadow-md space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className={`w-3 h-3 rounded-full ${isOnDuty ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`}></span>
                    <h3 className="text-base sm:text-lg font-black text-white">
                      {lang === 'hi' ? 'ड्यूटी स्थिति नियंत्रण (Duty Shift)' : 'Shift & Duty Status'}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-400 max-w-md">
                    {lang === 'hi'
                      ? 'जब आप ड्यूटी पर होते हैं (ON DUTY), तो नए कबाड़ आर्डर की तुरंत सूचना मिलती है। ऑफ ड्यूटी करने पर नोटिफिकेशन म्यूट रहते हैं।'
                      : 'When On Duty, you receive live notifications for incoming customer scrap orders. When Off Duty, notifications are paused.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleToggleDuty}
                  className={`px-5 py-3 rounded-2xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2.5 shadow-lg shrink-0 border ${
                    isOnDuty
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-900/40 border-emerald-400'
                      : 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-900/40 border-rose-400'
                  }`}
                >
                  <span className={`w-2.5 h-2.5 rounded-full bg-white ${isOnDuty ? 'animate-ping' : ''}`}></span>
                  <span>
                    {isOnDuty
                      ? (lang === 'hi' ? 'ड्यूटी चालू (ON DUTY)' : 'ACTIVE: ON DUTY')
                      : (lang === 'hi' ? 'ड्यूटी बंद (OFF DUTY)' : 'BREAK: OFF DUTY')}
                  </span>
                </button>
              </div>

              <div className={`p-3 rounded-2xl border text-xs flex items-center gap-2.5 font-semibold ${
                isOnDuty
                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                  : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
              }`}>
                {isOnDuty ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{lang === 'hi' ? 'आप अभी सक्रिय ड्यूटी पर हैं — नए कबाड़ आर्डर की सूचनाएं लाइव प्राप्त होंगी।' : 'You are currently active on duty — customer order alerts are live.'}</span>
                  </>
                ) : (
                  <>
                    <BellOff className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{lang === 'hi' ? 'आप अभी ऑफ ड्यूटी हैं — आर्डर नोटिफिकेशन म्यूट हैं और कोई नया आर्डर नहीं बजेगा।' : 'You are currently off duty — order notifications are muted.'}</span>
                  </>
                )}
              </div>
            </div>

            {/* PARTNER PROFILE SHORTCUT */}
            <div className="bg-slate-800/90 border border-slate-700 rounded-3xl p-5 sm:p-6 shadow-md flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {user.photoURL ? (
                  <img src={user.photoURL} alt={user.displayName} className="w-12 h-12 rounded-full object-cover border-2 border-amber-400" />
                ) : (
                  <div className="w-12 h-12 rounded-full bg-amber-500 text-slate-950 font-black text-xl flex items-center justify-center">
                    {(user.displayName || 'P').charAt(0).toUpperCase()}
                  </div>
                )}
                <div>
                  <h3 className="text-sm font-black text-white">{user.displayName || 'Field Partner'}</h3>
                  <span className="text-xs text-amber-400 font-mono">SP-PKR-{user.uid.slice(-6).toUpperCase()} • KYC Verified</span>
                </div>
              </div>
              <button
                onClick={() => setActiveTab('profile')}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs cursor-pointer shadow-sm transition-colors shrink-0"
              >
                {lang === 'hi' ? 'प्रोफ़ाइल देखें / बदलें' : 'View / Edit Profile'}
              </button>
            </div>

            {/* 1. LANGUAGE SELECTION */}
            <div className="bg-slate-800/90 border border-slate-700 rounded-3xl p-5 sm:p-6 space-y-3 shadow-md">
              <div className="flex items-center gap-2 text-white font-black text-sm">
                <Globe className="w-4 h-4 text-emerald-400" />
                <span>{lang === 'hi' ? 'भाषा प्राथमिकता (Language)' : 'Language Preferences'}</span>
              </div>
              <p className="text-xs text-slate-400">
                {lang === 'hi'
                  ? 'अपनी पसंदीदा भाषा चुनें (अंग्रेजी या हिंदी)'
                  : 'Choose your preferred language for the picker portal'}
              </p>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  onClick={() => {
                    if (lang !== 'en') onToggleLang();
                  }}
                  className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                    lang === 'en'
                      ? 'border-emerald-500 bg-emerald-950/40 text-white font-black'
                      : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  <div>
                    <span className="text-sm font-bold block">English</span>
                    <span className="text-[10px] text-slate-500">Standard English interface</span>
                  </div>
                  {lang === 'en' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                </button>

                <button
                  onClick={() => {
                    if (lang !== 'hi') onToggleLang();
                  }}
                  className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                    lang === 'hi'
                      ? 'border-emerald-500 bg-emerald-950/40 text-white font-black'
                      : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  <div>
                    <span className="text-sm font-bold block">हिंदी (Hindi)</span>
                    <span className="text-[10px] text-slate-500">देवनागरी हिंदी इंटरफ़ेस</span>
                  </div>
                  {lang === 'hi' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                </button>
              </div>
            </div>

            {/* 2. OFFICIAL CALL & SUPPORT DESK (HELPLINE) */}
            <div className="bg-slate-800/90 border border-slate-700 rounded-3xl p-5 sm:p-6 space-y-4 shadow-md">
              <div className="flex items-center gap-2 text-white font-black text-sm">
                <Headphones className="w-4 h-4 text-amber-400" />
                <span>{lang === 'hi' ? 'आधिकारिक सपोर्ट हेल्पलाइन' : 'Official Call & Support Desk'}</span>
              </div>

              {/* Helpline Banner */}
              <div className="bg-gradient-to-br from-emerald-950 via-slate-900 to-teal-950 rounded-2xl p-5 text-white space-y-3 border border-emerald-500/40 shadow-md">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-300 font-bold">
                    Direct Partner Helpline
                  </span>
                  <span className="text-[10px] font-bold bg-white/20 px-2.5 py-0.5 rounded-full text-white">
                    8:00 AM – 8:00 PM IST
                  </span>
                </div>

                <div className="text-2xl sm:text-3xl font-black font-mono tracking-tight text-white flex items-center gap-3">
                  <Phone className="w-6 h-6 text-emerald-300 animate-pulse" />
                  <span>{HELPLINE_FORMATTED}</span>
                </div>

                <p className="text-xs text-emerald-100">
                  {lang === 'hi'
                    ? 'फील्ड मार्ग, डिजिटल कांटे के पुनः अंशांकन अथवा तत्काल भुगतान सहायता हेतु सीधे कॉल करें।'
                    : 'Call directly for urgent route assistance, scale re-calibration, or digital transfer support.'}
                </p>

                <div className="pt-2 flex flex-wrap gap-2">
                  <a
                    href={`tel:${HELPLINE_PHONE}`}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-emerald-950 font-black text-xs shadow-md hover:bg-emerald-50 cursor-pointer"
                  >
                    <Phone className="w-3.5 h-3.5 text-emerald-700" />
                    <span>{lang === 'hi' ? 'सीधा कॉल करें' : 'Call Helpline Now'}</span>
                  </a>

                  <a
                    href={`https://wa.me/91${HELPLINE_PHONE}?text=Hello%20ScrapPay%20Support%20Team%2C%20I%20am%20a%20Field%20Partner%20needing%20assistance.`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md cursor-pointer"
                  >
                    <span>{lang === 'hi' ? 'व्हाट्सएप सपोर्ट' : 'WhatsApp Desk'}</span>
                  </a>
                </div>
              </div>

              {/* Partner Quick Topics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
                <div className="bg-slate-900/60 p-3.5 rounded-xl border border-slate-800 space-y-1">
                  <span className="font-bold text-white">⚖️ Scale Calibration</span>
                  <p className="text-slate-400 text-[11px]">Free physical re-calibration available every Monday at the local hub.</p>
                </div>
                <div className="bg-slate-900/60 p-3.5 rounded-xl border border-slate-800 space-y-1">
                  <span className="font-bold text-white">⚡ Instant UPI Transfer</span>
                  <p className="text-slate-400 text-[11px]">Direct transfer issues are automatically resolved within 15 minutes.</p>
                </div>
              </div>
            </div>

            {/* 3. PARTNER VEHICLE & DUTY CONTROLS */}
            <div className="bg-slate-800/90 border border-slate-700 rounded-3xl p-5 sm:p-6 space-y-3 shadow-md">
              <div className="flex items-center gap-2 text-white font-black text-sm">
                <Truck className="w-4 h-4 text-amber-400" />
                <span>{lang === 'hi' ? 'वाहन व शिफ्ट नियंत्रण' : 'Vehicle & Shift Logistics'}</span>
              </div>

              <div className="bg-slate-900 p-4 rounded-2xl border border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="text-2xl">{vehicleConfig.icon}</span>
                  <div>
                    <h4 className="text-sm font-bold text-white">{vehicleConfig.name}</h4>
                    <span className="text-xs text-amber-400 font-mono">Payload: {vehicleConfig.capacityKg} kg</span>
                  </div>
                </div>
                <button
                  onClick={() => setIsVehicleModalOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 border border-slate-700 cursor-pointer"
                >
                  {lang === 'hi' ? 'वाहन बदलें' : 'Change Vehicle'}
                </button>
              </div>
            </div>

            {/* 4. LOG OUT BUTTON */}
            <div className="bg-slate-800/90 border border-slate-700 rounded-3xl p-5 sm:p-6 space-y-3 shadow-md">
              <div className="flex items-center gap-2 text-white font-black text-sm">
                <LogOut className="w-4 h-4 text-rose-400" />
                <span>{lang === 'hi' ? 'सत्र समाप्त व लॉग आउट' : 'Account Session'}</span>
              </div>
              <p className="text-xs text-slate-400">
                {lang === 'hi'
                  ? 'अपने पार्टनर खाते से लॉग आउट करने पर आप वापस लॉगिन स्क्रीन पर पहुंच जाएंगे।'
                  : 'Logging out will end your field partner session and return you to the sign-in screen.'}
              </p>

              <button
                onClick={onSignOut}
                className="w-full py-3.5 rounded-2xl bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/50 text-rose-300 hover:text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm"
              >
                <LogOut className="w-4 h-4" />
                <span>{lang === 'hi' ? 'स्क्रैपपे से लॉग आउट करें' : 'Log Out from ScrapPay Partner'}</span>
              </button>
            </div>

          </div>
        )}

        {/* ============================================================ */}
        {/* TAB F: ABOUT PAGE                                            */}
        {/* ============================================================ */}
        {activeTab === 'about' && (
          <div className="space-y-6 max-w-4xl mx-auto">
            
            <div className="flex items-center justify-between">
              <button
                onClick={() => setActiveTab('dashboard')}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold text-slate-300 hover:bg-slate-700 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'वापस डैशबोर्ड' : 'Back to Dashboard'}</span>
              </button>
              <div className="inline-flex items-center gap-1.5 bg-emerald-950 text-emerald-300 border border-emerald-500/30 px-3 py-1 rounded-full text-xs font-black">
                <Leaf className="w-3.5 h-3.5 text-emerald-400" />
                <span>CleanTech Circularity</span>
              </div>
            </div>

            <div className="bg-slate-800/90 rounded-3xl border border-slate-700 p-6 sm:p-8 space-y-6 shadow-xl">
              <div className="space-y-2 border-b border-slate-700 pb-5">
                <h2 className="text-2xl sm:text-3xl font-black font-display text-white">
                  About ScrapPay Platform
                </h2>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed font-medium">
                  ScrapPay is India's next-generation digital clean-tech waste recycling infrastructure. We bridge everyday households, enterprises, and local institutions with government-authorized recycling facilities.
                </p>
              </div>

              {/* 3 Core Pillars */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-slate-900/80 rounded-2xl p-4 border border-slate-700 space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold">
                    ⚖️
                  </div>
                  <h3 className="text-sm font-black text-white">100% Certified Digital Scales</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Zero weighing inaccuracies. Every pickup executive carries an ISO-certified, tamper-proof electronic scale calibrated regularly.
                  </p>
                </div>

                <div className="bg-slate-900/80 rounded-2xl p-4 border border-slate-700 space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-amber-600 text-white flex items-center justify-center font-bold">
                    🏛️
                  </div>
                  <h3 className="text-sm font-black text-white">Official Benchmark Pricing</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Rates are aligned with Central Pollution Control Board (CPCB) and Metal Scrap Trade Corporation (MSTC) guidelines to guarantee fair scrap remuneration.
                  </p>
                </div>

                <div className="bg-slate-900/80 rounded-2xl p-4 border border-slate-700 space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold">
                    ⚡
                  </div>
                  <h3 className="text-sm font-black text-white">Instant Online UPI & Bank Settlement</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Get paid immediately upon doorstep weigh-in. Funds transfer directly into your connected UPI handle, bank account, or ScrapPay Wallet (100% Online Payment Only).
                  </p>
                </div>
              </div>

              {/* Mission & Impact */}
              <div className="space-y-3 pt-2">
                <h3 className="text-base font-black text-white">Our Zero-Landfill Mission</h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Over 62 million tons of municipal solid waste are generated annually in India, with less than 25% properly segregated and recycled. ScrapPay's technology eliminates intermediaries and provides full chain-of-custody tracking from your doorstep directly into EPR-certified smelting and pulping mills.
                </p>
              </div>

              {/* Verified Partner Network */}
              <div className="bg-slate-900/80 rounded-2xl p-4 border border-slate-700 space-y-2">
                <h4 className="text-xs font-black text-amber-400 uppercase tracking-wider">
                  Background-Checked Eco-Warrior Logistics
                </h4>
                <p className="text-xs text-slate-400 leading-relaxed">
                  All scrap pickup partners undergo government identity verification, background checks, and customer handling training before assignment to your neighborhood route.
                </p>
              </div>
            </div>

          </div>
        )}

        {/* ============================================================ */}
        {/* TAB G: TERMS & CONDITIONS PAGE                               */}
        {/* ============================================================ */}
        {activeTab === 'terms' && (
          <div className="space-y-6 max-w-4xl mx-auto">
            
            <div className="flex items-center justify-between">
              <button
                onClick={() => setActiveTab('dashboard')}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold text-slate-300 hover:bg-slate-700 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'वापस डैशबोर्ड' : 'Back to Dashboard'}</span>
              </button>
              <div className="inline-flex items-center gap-1.5 bg-slate-800 text-slate-300 border border-slate-700 px-3 py-1 rounded-full text-xs font-black">
                <FileText className="w-3.5 h-3.5 text-slate-400" />
                <span>Legal Policy · v2.4</span>
              </div>
            </div>

            <div className="bg-slate-800/90 rounded-3xl border border-slate-700 p-6 sm:p-8 space-y-6 shadow-xl">
              <div className="space-y-1 border-b border-slate-700 pb-4">
                <h2 className="text-2xl font-black font-display text-white">Terms and Conditions</h2>
                <p className="text-xs text-slate-400">Effective Date: November 2026</p>
              </div>

              <div className="space-y-5 text-xs text-slate-300 leading-relaxed">
                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">1. Acceptance of Agreement</h3>
                  <p>
                    By scheduling a doorstep scrap pickup, registering an account, or interacting with the ScrapPay platform, you agree to comply with and be bound by these Terms and Conditions. If you do not accept these terms, you should discontinue use of the service.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">2. Doorstep Scrap Collection Protocols</h3>
                  <p>
                    Pickups are performed at the premises address provided by the user. The user or an authorized representative (aged 18 or above) must be present at the scheduled slot to approve the weighing and authorize the receipt.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">3. Strictly Prohibited & Hazardous Waste Policy</h3>
                  <p>
                    ScrapPay strictly adheres to the Hazardous Wastes (Management and Handling) Rules. Under no circumstances will our partners collect: bio-medical waste, contaminated medical syringes, biological matter, chemical containers with toxic residue, live ammunition, explosives, radioactive elements, or stolen property. Offering hazardous goods will lead to immediate service cancellation and legal reporting.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">4. Certified Digital Scale Calibration</h3>
                  <p>
                    All scrap is weighed on-site using electronic load-cell scales inspected according to the Legal Metrology Act. The weight captured on the digital display at the time of pickup is final and binding for payout computation.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">5. Settlement & Payout Policy (100% Online)</h3>
                  <p>
                    Scrap payments are settled instantaneously upon completion of physical loading. Payouts are delivered exclusively via online digital methods: direct Unified Payments Interface (UPI), verified bank transfer (NEFT/IMPS), or ScrapPay Online Wallet. No physical cash transactions are accepted or disbursed. Any transaction disputes must be logged within 24 hours of receipt creation.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">6. Rescheduling & Cancellation</h3>
                  <p>
                    Users can cancel or reschedule any scheduled pickup up to 1 hour before the allocated time slot without incurring any penalty fee through the platform interface.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">7. Limitation of Liability</h3>
                  <p>
                    ScrapPay facilitates doorstep scrap collection and transparent pricing. In no event shall ScrapPay be liable for indirect, incidental, or consequential damages resulting from user misinformation regarding scrap ownership or premises accessibility.
                  </p>
                </section>
              </div>
            </div>

          </div>
        )}

        {/* ============================================================ */}
        {/* TAB H: PRIVACY POLICY PAGE                                   */}
        {/* ============================================================ */}
        {activeTab === 'privacy' && (
          <div className="space-y-6 max-w-4xl mx-auto">
            
            <div className="flex items-center justify-between">
              <button
                onClick={() => setActiveTab('dashboard')}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold text-slate-300 hover:bg-slate-700 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'वापस डैशबोर्ड' : 'Back to Dashboard'}</span>
              </button>
              <div className="inline-flex items-center gap-1.5 bg-emerald-950 text-emerald-300 border border-emerald-500/30 px-3 py-1 rounded-full text-xs font-black">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Data Protection Compliance</span>
              </div>
            </div>

            <div className="bg-slate-800/90 rounded-3xl border border-slate-700 p-6 sm:p-8 space-y-6 shadow-xl">
              <div className="space-y-1 border-b border-slate-700 pb-4">
                <h2 className="text-2xl sm:text-3xl font-black font-display text-white">Privacy Policy</h2>
                <p className="text-xs text-slate-400">Last Revised: November 2026</p>
              </div>

              <div className="space-y-5 text-xs text-slate-300 leading-relaxed">
                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">1. Information We Collect</h3>
                  <p>
                    To facilitate doorstep collection, we collect: personal identification (name, contact phone number, email address), location data (pickup street address, landmark, pin code), and transactional receipts (item categories, certified weights, payout methods).
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">2. How We Utilize Your Data</h3>
                  <p>
                    Your information is strictly used for: dispatching the verified pickup partner to your doorstep, issuing certified digital receipts, processing instant wallet and UPI settlements, and calculating your household landfill diversion metrics.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">3. Enterprise Cloud Security & Encryption</h3>
                  <p>
                    All user records and transaction ledgers are housed in enterprise Google Cloud infrastructure. Data is secured using TLS 1.3 encryption in transit and 256-bit AES encryption at rest, protected by strict Attribute-Based Access Control security rules.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">4. Strict Zero-Sale Policy</h3>
                  <p>
                    We never sell, lease, or monetize your personal information or address details to third-party data brokers or marketing agencies. Pickup details are shared exclusively with the assigned background-verified driver for execution of the specific order.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">5. Your Data Rights & Deletion</h3>
                  <p>
                    Under applicable privacy regulations, you have the right to request access to your stored transaction records, update your account information, or request full permanent deletion of your profile and data by contacting our support desk.
                  </p>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-sm font-black text-white">6. Official Grievance Officer</h3>
                  <p>
                    For privacy inquiries or compliance concerns, reach our Data Protection Officer at: privacy@scrappay.com or through our dedicated Help & Support desk.
                  </p>
                </section>
              </div>
            </div>

          </div>
        )}

      </main>

      {/* ============================================================== */}
      {/* 4. FOOTER: ABOUT, TERMS & CONDITIONS, PRIVACY AT THE BOTTOM    */}
      {/* (User requirement: about, privacy and terms will be in bottom) */}
      {/* ============================================================== */}
      <footer className="mt-auto bg-slate-950 border-t border-slate-800 px-4 sm:px-6 py-5 text-slate-400 text-xs">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="font-display font-black text-white text-sm">SCRAPPAY</span>
            <span className="text-[11px] text-slate-500">• Logistics & CleanTech Circularity</span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 text-xs font-bold">
            <button
              onClick={() => setActiveTab('about')}
              className={`hover:text-amber-400 cursor-pointer transition-colors ${activeTab === 'about' ? 'text-amber-400' : ''}`}
            >
              {lang === 'hi' ? 'हमारे बारे में (About)' : 'About ScrapPay'}
            </button>
            <span className="text-slate-700">•</span>
            <button
              onClick={() => setActiveTab('terms')}
              className={`hover:text-amber-400 cursor-pointer transition-colors ${activeTab === 'terms' ? 'text-amber-400' : ''}`}
            >
              {lang === 'hi' ? 'नियम व शर्तें (Terms)' : 'Terms & Conditions'}
            </button>
            <span className="text-slate-700">•</span>
            <button
              onClick={() => setActiveTab('privacy')}
              className={`hover:text-amber-400 cursor-pointer transition-colors ${activeTab === 'privacy' ? 'text-amber-400' : ''}`}
            >
              {lang === 'hi' ? 'गोपनीयता नीति (Privacy)' : 'Privacy Policy'}
            </button>
          </div>

          <p className="text-[11px] text-slate-500">
            © 2026 ScrapPay India • All rights reserved
          </p>
        </div>
      </footer>
      </div>

      {/* ============================================================== */}
      {/* 5. DIGITAL RECEIPT SLIP MODAL (POPUP ON RECORDING SCRAP)       */}
      {/* ============================================================== */}
      {viewingReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white text-slate-900 rounded-3xl max-w-md w-full p-6 shadow-2xl border-2 border-emerald-500 space-y-4 my-auto">
            
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <span className="text-xl">🧾</span>
                <div>
                  <h3 className="text-sm font-black text-slate-950 font-display">SCRAPPAY OFFICIAL SLIP</h3>
                  <span className="text-[10px] text-slate-500 font-mono">{viewingReceipt.receiptId}</span>
                </div>
              </div>
              <button
                onClick={() => setViewingReceipt(null)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="bg-emerald-50 p-3.5 rounded-2xl border border-emerald-200 text-center space-y-0.5">
              <span className="text-[10px] text-emerald-800 font-black uppercase tracking-wider">
                Total Payout Disbursed
              </span>
              <div className="text-3xl font-black text-emerald-950 font-mono">
                ₹{viewingReceipt.totalPayout}
              </div>
              <span className="text-[10px] text-emerald-700 font-bold">
                Payment: 📲 Online Instant UPI / Bank Settlement
              </span>
            </div>

            <div className="text-xs space-y-2 border-b border-slate-200 pb-3">
              <div className="flex justify-between text-slate-600">
                <span>Scrap Item:</span>
                <span className="font-bold text-slate-900">{viewingReceipt.scrapTypeName}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Quantity / Weight:</span>
                <span className="font-bold font-mono text-slate-900">
                  {viewingReceipt.quantityOrWeight} {viewingReceipt.unit}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Rate Applied:</span>
                <span className="font-bold font-mono text-slate-900">
                  ₹{viewingReceipt.ratePerUnit} / {viewingReceipt.unit}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Auto Timestamp:</span>
                <span className="font-bold font-mono text-emerald-700">
                  {viewingReceipt.autoTimestamp} ({viewingReceipt.autoDate})
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Partner Executive:</span>
                <span className="font-bold text-slate-900">
                  {user.displayName || 'Field Partner'} ({vehicleConfig.name})
                </span>
              </div>
              {viewingReceipt.customerNote && (
                <div className="flex justify-between text-slate-600">
                  <span>Customer Note:</span>
                  <span className="font-bold text-slate-900">{viewingReceipt.customerNote}</span>
                </div>
              )}
            </div>

            {/* Stamp & Seal */}
            <div className="flex items-center justify-between text-[11px] text-emerald-800 bg-emerald-100/60 p-2.5 rounded-xl">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                <span className="font-black">CPCB / MSTC Verified Weighing</span>
              </div>
              <span className="font-mono font-bold text-emerald-900">VERIFIED</span>
            </div>

            <button
              onClick={() => {
                window.print();
              }}
              className="w-full py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer shadow-md"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save Digital Slip</span>
            </button>

          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* 6. VEHICLE SWITCHER MODAL                                      */}
      {/* ============================================================== */}
      {isVehicleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-xs">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
            
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <h3 className="text-sm font-black text-white font-display">
                {lang === 'hi' ? 'कलेक्शन वाहन बदलें' : 'Select Collection Vehicle'}
              </h3>
              <button
                onClick={() => setIsVehicleModalOpen(false)}
                className="text-slate-400 hover:text-white font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2.5">
              {(Object.keys(VEHICLE_CONFIGS) as PickerVehicle[]).map((vKey) => {
                const cfg = VEHICLE_CONFIGS[vKey];
                const isSelected = currentVehicleKey === vKey;
                return (
                  <button
                    key={vKey}
                    onClick={() => {
                      onUpdateVehicle(vKey);
                      setIsVehicleModalOpen(false);
                    }}
                    className={`w-full p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                      isSelected
                        ? 'border-amber-500 bg-amber-950/40 text-white font-black'
                        : 'border-slate-800 bg-slate-800/40 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-2xl">{cfg.icon}</span>
                      <div>
                        <div className="text-xs font-bold">{lang === 'hi' ? cfg.nameHi : cfg.name}</div>
                        <div className="text-[10px] text-slate-400">{cfg.payloadDesc}</div>
                      </div>
                    </div>
                    <span className="text-xs font-mono font-bold text-amber-400">
                      Cap: {cfg.capacityKg} kg
                    </span>
                  </button>
                );
              })}
            </div>

          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* 7. TOP BELL NOTIFICATIONS PANEL (MODAL OVERLAY)                */}
      {/* ============================================================== */}
      {isNotificationsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-end p-3 sm:p-6 bg-slate-950/75 backdrop-blur-xs"
          onClick={() => setIsNotificationsOpen(false)}
        >
          <div
            className="bg-slate-900 border border-slate-800 rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[88vh] overflow-y-auto mt-12 sm:mt-14"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
              <div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30 mb-1">
                  <span>DISPATCH DESK NOTIFICATIONS</span>
                </div>
                <h3 className="text-lg sm:text-xl font-black font-display text-white">
                  {lang === 'hi' ? 'ग्राहक आर्डर नोटिफिकेशन' : 'Customer Order Notifications'}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {lang === 'hi'
                    ? 'जब ग्राहक कबाड़ पिकअप आर्डर करते हैं, यहाँ तुरंत सूचना मिलती है। ऑफ ड्यूटी रहने पर नोटिफिकेशन नहीं आती हैं।'
                    : 'Get instant alerts when customers book scrap pickups. When you are Off Duty, order notifications are silenced.'}
                </p>
              </div>

              <button
                onClick={() => setIsNotificationsOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white font-bold cursor-pointer shrink-0 flex items-center justify-center"
                aria-label="Close notifications"
              >
                ✕
              </button>
            </div>

            {/* Duty Status Badge & Switch */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                onClick={handleToggleDuty}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-black transition-all cursor-pointer border ${
                  isOnDuty
                    ? 'bg-emerald-950/80 border-emerald-500/50 text-emerald-300 shadow-md shadow-emerald-900/30'
                    : 'bg-rose-950/80 border-rose-500/50 text-rose-300'
                }`}
              >
                <span className={`w-2.5 h-2.5 rounded-full ${isOnDuty ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`}></span>
                <span>
                  {isOnDuty
                    ? (lang === 'hi' ? 'ड्यूटी पर: नोटिफिकेशन चालू' : 'On Duty: Receiving Orders')
                    : (lang === 'hi' ? 'ऑफ ड्यूटी: नोटिफिकेशन बंद' : 'Off Duty: Notifications Muted')}
                </span>
              </button>

              <span className="text-xs font-bold text-slate-300">
                {lang === 'hi' ? 'कुल सूचनाएं' : 'Total'}: <span className="font-mono text-amber-400">{notifications.length}</span>
                {isOnDuty && unreadNotificationsCount > 0 && (
                  <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/30">
                    {unreadNotificationsCount} {lang === 'hi' ? 'अनपढ़ी' : 'Unread'}
                  </span>
                )}
              </span>
            </div>

            {/* OFF-DUTY BANNER */}
            {!isOnDuty && (
              <div className="bg-rose-950/60 border border-rose-500/50 rounded-2xl p-4 text-rose-200 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center shrink-0">
                    <BellOff className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-black text-white">
                      {lang === 'hi' ? 'आप वर्तमान में ऑफ ड्यूटी हैं (नोटिफिकेशन म्यूट)' : 'You are Currently Off Duty (Notifications Paused)'}
                    </h4>
                    <p className="text-[11px] text-rose-300/90">
                      {lang === 'hi'
                        ? 'ऑफ ड्यूटी रहने के दौरान नए ग्राहक ऑर्डर्स के नोटिफिकेशन नहीं आएंगे।'
                        : 'Order alerts do not arrive while off duty. Switch On Duty to receive requests.'}
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => setIsOnDuty(true)}
                  className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs cursor-pointer shrink-0 transition-colors"
                >
                  {lang === 'hi' ? 'ऑन ड्यूटी जाएं' : 'Switch to On Duty'}
                </button>
              </div>
            )}

            {/* Action Bar */}
            {notifications.length > 0 && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  onClick={() => {
                    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                >
                  {lang === 'hi' ? 'सभी पढ़ें' : 'Mark all read'}
                </button>
                <button
                  onClick={() => setNotifications([])}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-rose-950/60 border border-slate-700 text-xs font-bold text-slate-400 hover:text-rose-300 cursor-pointer"
                  title="Clear all notifications"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {notifError && (
              <div className="p-3 rounded-2xl bg-rose-950/70 border border-rose-500/60 text-rose-200 text-xs font-bold">
                {notifError}
              </div>
            )}

            {/* Firestore Live Notifications List (with Part 1 Accept Order vs Mark As Read) */}
            {firestoreNotifs.length > 0 ? (
              <div className="space-y-3">
                {firestoreNotifs.map((notif) => {
                  const meta = notif.metadata || {};
                  const pickupObj = mergedPickerPickups.find((p) => p.id === notif.pickupId);
                  const canAccept =
                    Boolean(notif.pickupId) &&
                    (!pickupObj || ['assigned', 'pending', 'Scheduled'].includes(pickupObj.status));

                  return (
                    <div
                      key={notif.id}
                      className={`rounded-2xl border p-4 transition-all space-y-2.5 ${
                        !notif.read
                          ? 'bg-slate-800/95 border-amber-500/60 shadow-lg shadow-amber-950/30'
                          : 'bg-slate-800/50 border-slate-700/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full ${!notif.read ? 'bg-amber-400 animate-ping' : 'bg-slate-600'}`} />
                          <span className="font-mono text-xs font-bold text-amber-400">
                            {notif.pickupId ? `Order #${notif.pickupId}` : notif.title}
                          </span>
                          {!notif.read && (
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              NEW
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-500" />
                          {new Date(notif.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <div className="space-y-1 text-xs">
                        <div className="text-sm font-black text-white">{notif.title}</div>
                        <p className="text-slate-300 leading-relaxed">{notif.body}</p>
                        {meta.serviceArea && (
                          <div className="text-slate-400 flex flex-wrap gap-x-4 pt-1">
                            <span>Customer: <strong className="text-slate-200">{meta.customerName || pickupObj?.customerName}</strong></span>
                            <span>Area: <strong className="text-amber-300">{meta.serviceArea}</strong></span>
                            {meta.items && <span>Scrap: <strong className="text-slate-200">{meta.items}</strong></span>}
                            {meta.date && <span>Slot: <strong className="text-slate-200">{meta.date} {meta.slot}</strong></span>}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between pt-2 border-t border-slate-700/60 gap-2">
                        {canAccept && notif.pickupId && (
                          <button
                            type="button"
                            disabled={notifActionBusyId === notif.id}
                            onClick={async () => {
                              setNotifError(null);
                              setNotifActionBusyId(notif.id);
                              try {
                                await acceptPickupOrderAtomic(
                                  notif.pickupId!,
                                  user.uid,
                                  user.displayName || 'Picker Partner'
                                );
                                await markNotificationAsRead(user.uid, notif.id);
                                setNavTargetPickupId(notif.pickupId!);
                                setIsNotificationsOpen(false);
                                handleSelectTab('map');
                              } catch (err: any) {
                                setNotifError(err?.message || 'Could not accept order.');
                              } finally {
                                setNotifActionBusyId(null);
                              }
                            }}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-60"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{lang === 'hi' ? 'ऑर्डर स्वीकार करें' : 'ACCEPT ORDER'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            void markNotificationAsRead(user.uid, notif.id);
                          }}
                          disabled={notif.read}
                          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-300 cursor-pointer disabled:opacity-50"
                        >
                          {notif.read
                            ? (lang === 'hi' ? 'पढ़ा हुआ ✓' : 'Read ✓')
                            : (lang === 'hi' ? 'पढ़ा हुआ चिह्नित करें' : 'MARK AS READ')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : notifications.length === 0 ? (
              <div className="bg-slate-800/40 border border-slate-800 rounded-2xl p-6 text-center space-y-2.5">
                <div className="w-11 h-11 rounded-2xl bg-slate-800 flex items-center justify-center mx-auto text-xl text-slate-400">
                  🔔
                </div>
                <h4 className="text-sm font-bold text-slate-300">
                  {lang === 'hi' ? 'वर्तमान में कोई आर्डर नोटिफिकेशन नहीं' : 'No Order Notifications Yet'}
                </h4>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  {lang === 'hi'
                    ? 'जब ग्राहक आपके क्षेत्र में कबाड़ पिकअप आर्डर करेंगे, और आप ऑन ड्यूटी होंगे, यहाँ तुरंत अलर्ट मिलेगा।'
                    : 'When customers place scrap pickup bookings in your zone and you are On Duty, instant order notifications will appear here.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {notifications.map((notif) => (
                  <div
                    key={notif.id}
                    className={`rounded-2xl border p-4 transition-all space-y-2.5 ${
                      !notif.read
                        ? 'bg-slate-800/95 border-amber-500/60 shadow-lg shadow-amber-950/30'
                        : 'bg-slate-800/50 border-slate-700/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${!notif.read ? 'bg-amber-400 animate-ping' : 'bg-slate-600'}`} />
                        <span className="font-mono text-xs font-bold text-amber-400">Order #{notif.pickupId}</span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-500" />
                        {notif.receivedAt}
                      </span>
                    </div>

                    <div className="space-y-1 text-xs">
                      <div className="text-sm font-black text-white">{notif.customerName}</div>
                      <div className="flex items-start gap-1 text-slate-300">
                        <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>Area: {notif.address} (Accept Order to view exact doorstep address)</span>
                      </div>
                      <div className="text-slate-400 flex flex-wrap gap-x-4 pt-1">
                        <span>Items: <strong className="text-slate-200">{notif.items}</strong></span>
                        <span>Est. Weight: <strong className="text-emerald-400 font-mono">{notif.estimatedWeight}</strong></span>
                        <span>Slot: <strong className="text-slate-200">{notif.date} ({notif.slot})</strong></span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-700/60 gap-2">
                      <button
                        onClick={async () => {
                          setNotifError(null);
                          setNotifActionBusyId(notif.id);
                          try {
                            await acceptPickupOrderAtomic(
                              notif.pickupId,
                              user.uid,
                              user.displayName || 'Picker Partner'
                            );
                            setNotifications((prev) => prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n)));
                            setNavTargetPickupId(notif.pickupId);
                            setIsNotificationsOpen(false);
                            handleSelectTab('map');
                          } catch (err: any) {
                            setNotifError(err?.message || 'Could not accept pickup order.');
                          } finally {
                            setNotifActionBusyId(null);
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{lang === 'hi' ? 'ऑर्डर स्वीकार करें' : 'ACCEPT ORDER'}</span>
                      </button>

                      <button
                        onClick={() => {
                          setNotifications((prev) => prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n)));
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
                      >
                        {notif.read ? (lang === 'hi' ? 'पढ़ा हुआ ✓' : 'Read ✓') : (lang === 'hi' ? 'पढ़ा हुआ चिह्नित करें' : 'MARK AS READ')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Foreground FCM Toast */}
      {fcmToast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm bg-slate-900 border border-amber-500 text-white rounded-2xl p-4 shadow-2xl space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black text-amber-400 uppercase">{fcmToast.title}</span>
            <button onClick={() => setFcmToast(null)} className="text-slate-400 hover:text-white text-xs cursor-pointer">✕</button>
          </div>
          <p className="text-xs text-slate-200">{fcmToast.body}</p>
        </div>
      )}

      {/* Doorstep Inspection & Photo Upload Modal (Part 3, 4, 5A) */}
      <PickerInspectionModal
        lang={lang}
        isOpen={Boolean(inspectingPickup)}
        pickup={inspectingPickup}
        currentUser={user}
        onClose={() => setInspectingPickup(null)}
        onWorkflowUpdated={() => {
          // live snapshots update automatically
        }}
      />

    </div>
  );
}
