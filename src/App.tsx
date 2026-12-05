/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Home,
  Tag,
  Truck,
  Wallet,
  Gift,
  UserPlus,
  Settings,
  LogOut,
  Sparkles,
  ArrowRight,
  CheckCircle2,
  Phone,
  Clock,
  Calendar,
  Copy,
  Share2,
  Headphones,
  Search,
  RefreshCw,
  X,
  Lock,
  Mail,
  Eye,
  EyeOff,
  ChevronRight,
  Plus,
  Coins,
  Package,
  Check,
  Building,
  User,
  Trophy,
  Camera,
  AlertTriangle,
  RotateCcw,
  MessageCircle,
  Menu,
  Award,
  Zap,
  ShieldCheck,
  Leaf,
  FileText,
  Info,
  Shield,
  ArrowLeft,
  CheckCircle,
  ExternalLink,
  HelpCircle,
  Send,
  CreditCard,
  Volume2,
  VolumeX,
  MapPin,
  Navigation,
  LocateFixed,
  Trash2,
  Edit2,
  Bell,
  Banknote,
  ShieldAlert,
  Image as ImageIcon
} from 'lucide-react';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile
} from './firebase';
import { RoleAuthModal } from './components/RoleAuthModal';
import { RoleAuthPage } from './components/RoleAuthPage';
import { PickerPortal } from './components/PickerPortal';
import { CustomerPickupModal } from './components/CustomerPickupModal';
import { AdminPortal } from './components/AdminPortal';
import { AdminAuthGate } from './components/AdminAuthGate';
import { AdminEmailApprovalView } from './components/AdminEmailApprovalView';
import {
  DEFAULT_SITE_CONFIG,
  subscribeFrontendSiteConfig,
  createCustomerSupportTicket,
  logFrontendTelemetry
} from './services/adminAuthService';
import type { AdminUserRecord, FrontendSiteConfig } from './types/adminAuth';
import type {
  PickupAssignmentMethod,
  AssignmentHistoryEntry,
  RejectionHistoryEntry,
  SavedAddress,
  InAppNotification,
  ScrapInspectionRecord,
  BankAccountRecord,
  WithdrawalRequest,
  WalletLedgerTransaction,
  ScrapRateConfig,
  ScrapInspectionCategory
} from './types/assignment';
import {
  testFirestoreConnection,
  syncUserProfileToFirestore,
  recordUserLoginToFirestore,
  savePickupToFirestore,
  updatePickupInFirestore,
  saveUserAddressesToFirestore,
  getUserProfileFromFirestore,
  getCustomerPickupsFromFirestore,
  getUserTransactionsFromFirestore,
  markUserFirstOrderPlacedInFirestore,
  buildDeterministicReferralCode,
  ensureUserReferralCodeInFirestore,
  redeemReferralCodeInFirestore,
  subscribeUserWalletAndProfile,
  subscribeCustomerPickups
} from './services/firestoreService';
import { getServiceAreas } from './services/areaAssignmentService';
import { resolveHybridAreaSelection } from './utils/geoPolygon';
import {
  registerFcmForUser,
  listenForegroundFcmMessages,
  subscribeUserNotifications,
  markNotificationAsRead
} from './services/notificationService';
import {
  confirmCustomerCollectionAndCreditWallet,
  reportCustomerCollectionDispute,
  getPickupInspectionRecords
} from './services/pickupWorkflowService';
import {
  validateBankAccountInput,
  saveCustomerBankAccount,
  deleteCustomerBankAccount,
  subscribeCustomerBankAccounts,
  subscribeCustomerWithdrawals,
  subscribeImmutableWalletLedger,
  submitWithdrawalRequest,
  subscribeDualScrapRates,
  DEFAULT_CUSTOMER_RATES,
  DEFAULT_PICKER_RATES
} from './services/walletWithdrawalService';

// --- TYPES & CONSTANTS ---

export type Language = 'en' | 'hi';
export type ActiveTab = 'dashboard' | 'rates' | 'pickups' | 'wallet' | 'settings' | 'about' | 'terms' | 'privacy';

export type UserRole = 'user' | 'picker' | 'admin';
export type CustomerType = 'household' | 'business';
export type BusinessSize = 'small' | 'medium' | 'large';
export type PickerVehicle = 'cycle' | 'thela' | 'auto' | 'pickup';

const BASE_PATH_PREFIX = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
const withBasePath = (relativePath: string) =>
  `${BASE_PATH_PREFIX}/${relativePath.replace(/^\/+/, '')}`;

export const LOGO_IMAGE = withBasePath('assets/aistudio/Code_Generated_Image_447ccb2d.png');
// Official helpline number - strictly isolated to Help & Support modal
export const HELPLINE_PHONE = '9262205461';
export const HELPLINE_FORMATTED = '+91 9262205461';

export interface WalletTransaction {
  id: string;
  title: string;
  subtitle: string;
  amount: number;
  type: 'credit' | 'debit';
  date: string;
}

export interface ScrapRate {
  id: string;
  category: 'Normal Recyclables' | 'Large Appliances' | 'Small Appliances' | 'IT/E-Waste' | 'Vehicle Scrap';
  backendCategory?: ScrapInspectionCategory;
  nameEn: string;
  nameHi: string;
  govtBenchmark: string;
  rate: number;
  unit: string;
  icon: string;
}

export interface PickupBooking {
  id: string;
  items: string;
  scrapCategories?: string[];
  estimatedWeight: string;
  address: string;
  redactedLocationHint?: string;
  hasPrivateLocation?: boolean;
  landmark: string;
  date: string;
  slot: string;
  status:
    | 'Scheduled'
    | 'En Route'
    | 'Arrived'
    | 'Completed'
    | 'Cancelled'
    | 'pending'
    | 'needs_area_review'
    | 'assigned'
    | 'accepted'
    | 'arrived'
    | 'inspection_submitted'
    | 'awaiting_customer_confirmation'
    | 'disputed'
    | 'rejected'
    | 'reassignment_required'
    | 'completed'
    | 'cancelled';
  customerName?: string;
  customerPhone?: string;
  customerUid?: string;
  etaMinutes?: number;
  totalPayout?: number;
  completedAt?: string;
  cancelledAt?: string;
  cancelReason?: string;
  weighedItems?: { name: string; weightKg: number; rate: number; total: number }[];
  payoutMethod?: 'online_upi' | 'wallet';
  receiptId?: string;
  gpsCoordinates?: { lat: number; lng: number };
  useGpsForPicker?: boolean;
  detectedAreaId?: string | null;
  detectedAreaName?: string | null;
  selectedAreaId?: string | null;
  selectedAreaName?: string | null;
  finalAreaId?: string | null;
  finalAreaName?: string | null;
  assignedPickerUid?: string | null;
  assignedPickerName?: string | null;
  assignedPickerCode?: string | null;
  assignmentMethod?: PickupAssignmentMethod;
  areaMismatch?: boolean;
  mismatchAcknowledged?: boolean;
  assignmentHistory?: AssignmentHistoryEntry[];
  rejectionHistory?: RejectionHistoryEntry[];
  acceptedByUid?: string;
  acceptedAt?: string;
  arrivedAt?: string;
  inspectionId?: string;
  inspectionSubmittedAt?: string;
  actualWeightKg?: number;
  approvedRatePerKg?: number;
  verifiedCategory?: string;
  pickerCollectionConfirmedAt?: string;
  customerConfirmedUid?: string;
  customerConfirmedAt?: string;
  walletCredited?: boolean;
  walletTransactionId?: string;
  disputedByUid?: string;
  disputeReason?: string;
  disputedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  scheduledAt?: string;
  promoApplied?: string;
  promoBonusAmount?: number;
}

export interface FirebaseUser {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  provider: 'google' | 'password';
  balance: number;
  referralCount: number;
  referralEarnings: number;
  referralCode?: string;
  appliedReferralCode?: string;
  hasPlacedFirstOrder?: boolean;
  role?: UserRole;
  customerType?: CustomerType;
  businessSize?: BusinessSize;
  pickerVehicle?: PickerVehicle;
  vehicleNumber?: string;
  phone?: string;
  pickerCode?: string; // Guaranteed unique collector code (must not be repeated) e.g. "PB-10492"
  isActive?: boolean;
  isOnDuty?: boolean;
  assignedAreaIds?: string[];
  fcmTokens?: string[];
}

export interface LeaderboardUser {
  rank: number;
  name: string;
  area: string;
  kgRecycled: number;
  coinsEarned: number;
  avatarBg: string;
  badge: string;
  isCurrentUser?: boolean;
}

// --- OFFICIAL GOVERNMENT RECYCLING BENCHMARK RATES (CPCB / MSTC) ---

const GOVT_OFFICIAL_RATES: ScrapRate[] = [
  { id: '1', category: 'Normal Recyclables', backendCategory: 'Iron', nameEn: 'Heavy Iron Scrap (HMS-1)', nameHi: 'लोहा व सरिया (HMS-1)', govtBenchmark: 'CPCB / MSTC Benchmark', rate: 32, unit: 'kg', icon: '🔩' },
  { id: '2', category: 'Normal Recyclables', backendCategory: 'Paper', nameEn: 'Old Newspaper (ONP Standard)', nameHi: 'पुराना अखबार (रद्दी)', govtBenchmark: 'Govt. Paper Mill Recycler Rate', rate: 15, unit: 'kg', icon: '📰' },
  { id: '3', category: 'Normal Recyclables', backendCategory: 'Cardboard', nameEn: 'Corrugated Cardboard (OCC-11)', nameHi: 'गत्ता व कार्टन बॉक्स', govtBenchmark: 'Paper Recycling Circular', rate: 14, unit: 'kg', icon: '📦' },
  { id: '4', category: 'Normal Recyclables', backendCategory: 'Plastic', nameEn: 'PET Plastic Bottles (Food Grade)', nameHi: 'पीईटी प्लास्टिक बोतलें', govtBenchmark: 'CPCB Plastic Waste Rules', rate: 24, unit: 'kg', icon: '🍾' },
  { id: '5', category: 'Normal Recyclables', backendCategory: 'HDPE Plastic', nameEn: 'HDPE Rigid Plastic (Buckets/Crates)', nameHi: 'कठोर प्लास्टिक बाल्टी', govtBenchmark: 'EPR Recycling Standard', rate: 20, unit: 'kg', icon: '🪑' },
  { id: '6', category: 'Normal Recyclables', backendCategory: 'Copper', nameEn: 'Heavy Copper Wire (Millberry)', nameHi: 'शुद्ध तांबा वायर', govtBenchmark: 'Metal Scrap Trade Corp. (MSTC)', rate: 510, unit: 'kg', icon: '⚡' },
  { id: '7', category: 'Normal Recyclables', backendCategory: 'Brass', nameEn: 'Honey Brass Utensils', nameHi: 'पीतल के बर्तन व फिटिंग', govtBenchmark: 'MSTC Non-Ferrous Benchmark', rate: 375, unit: 'kg', icon: '🪔' },
  { id: '8', category: 'Normal Recyclables', backendCategory: 'Aluminium', nameEn: 'Clean Aluminium Cast / Section', nameHi: 'एल्युमिनियम केन व सेक्शन', govtBenchmark: 'Secondary Metal Bureau', rate: 125, unit: 'kg', icon: '🥫' },
  { id: '16', category: 'Normal Recyclables', backendCategory: 'Steel', nameEn: 'Stainless Steel Scrap (SS-304)', nameHi: 'स्टेनलेस स्टील स्क्रैप (SS-304)', govtBenchmark: 'MSTC Ferrous Alloy Standard', rate: 38, unit: 'kg', icon: '🛡️' },
  { id: '17', category: 'Normal Recyclables', backendCategory: 'Other', nameEn: 'Mixed / Other Recyclables', nameHi: 'मिश्रित / अन्य रीसाइकल कबाड़', govtBenchmark: 'Approved Sorting Facility Rate', rate: 18, unit: 'kg', icon: '♻️' },
  { id: '9', category: 'IT/E-Waste', backendCategory: 'Battery', nameEn: 'Automobile / Inverter Battery', nameHi: 'इन्वर्टर / ऑटो बैटरी', govtBenchmark: 'CPCB Lead Battery Recycling Rules', rate: 98, unit: 'kg', icon: '🔋' },
  { id: '10', category: 'IT/E-Waste', backendCategory: 'E-waste', nameEn: 'E-Waste Motherboard / CPU', nameHi: 'कंप्यूटर सीपीयू व ई-वेस्ट', govtBenchmark: 'CPCB Authorized EPR Facility', rate: 95, unit: 'kg', icon: '💻' },
  { id: '11', category: 'Large Appliances', backendCategory: 'Air Conditioner', nameEn: 'Air Conditioner (1.5 Ton Copper)', nameHi: 'स्प्लिट एसी (कॉपर कंडेनसर)', govtBenchmark: 'Appliance Recovery Norms', rate: 3800, unit: 'piece', icon: '❄️' },
  { id: '12', category: 'Large Appliances', backendCategory: 'Refrigerator', nameEn: 'Refrigerator (Single Door)', nameHi: 'फ्रिज (सिंगल डोर)', govtBenchmark: 'Metal Recovery Standard', rate: 1150, unit: 'piece', icon: '🧊' },
  { id: '13', category: 'Small Appliances', backendCategory: 'Ceiling Fan', nameEn: 'Ceiling Fan (Copper Motor)', nameHi: 'सीलिंग फैन (पंखा)', govtBenchmark: 'Small EEE Scrap Norms', rate: 230, unit: 'piece', icon: '🌀' },
  { id: '14', category: 'Small Appliances', backendCategory: 'Microwave Oven', nameEn: 'Microwave Oven', nameHi: 'माइक्रोवेव ओवन', govtBenchmark: 'Appliance Recycling', rate: 360, unit: 'piece', icon: '📻' },
  { id: '15', category: 'Vehicle Scrap', backendCategory: 'Two-Wheeler Scrap', nameEn: 'Two-Wheeler / Scooter Scrap', nameHi: 'पुरानी बाइक / स्कूटी', govtBenchmark: 'Authorized Vehicle Scrappage Policy', rate: 2900, unit: 'piece', icon: '🛵' },
];

function mergeBackendRatesIntoCatalog(
  baseCatalog: ScrapRate[],
  backendRates: ScrapRateConfig[]
): ScrapRate[] {
  const byCategory = new Map<ScrapInspectionCategory, ScrapRateConfig>();
  backendRates.forEach((cfg) => byCategory.set(cfg.category, cfg));

  return baseCatalog
    .filter((item) => {
      if (!item.backendCategory) return true;
      const cfg = byCategory.get(item.backendCategory);
      return cfg ? cfg.active !== false : true;
    })
    .map((item) => {
      if (!item.backendCategory) return item;
      const cfg = byCategory.get(item.backendCategory);
      if (!cfg) return item;
      return { ...item, rate: cfg.pricePerKg };
    });
}

// Real pickups for live dispatch and route processing (starts clean with 0 false data)
const INITIAL_PICKUPS: PickupBooking[] = [];

// --- TRANSLATION STRINGS (EXCLUSIVELY ONE LANGUAGE AT A TIME) ---

const T = {
  en: {
    dashboard: 'Dashboard',
    scrapRates: 'Scrap Rates',
    myPickups: 'My Pickups',
    wallet: 'Wallet',
    referAndEarn: 'Refer & Earn',
    leaderboard: 'Leaderboard',
    settings: 'Settings',
    about: 'About ScrapPay',
    terms: 'Terms & Conditions',
    privacy: 'Privacy Policy',
    logOut: 'Log Out',
    hiGuest: 'Hi 👋, Guest',
    hiUser: 'Hi 👋,',
    browsingMode: 'Browsing Mode',
    verifiedUser: 'Verified Account',
    headerSubtitle: 'Sell scrap at verified official rates with free doorstep collection',
    loginBtn: 'Login',
    langButton: 'हिंदी',
    // Helpline
    helplineText: 'Customer Support & Dispatch Desk',
    callNow: 'Contact Support',
    whatsappUs: 'WhatsApp Support',
    // Dashboard Cards
    promoBadge: '10% EXTRA',
    promoTag: 'FIRST ORDER SPECIAL',
    promoTitle: 'Get 10% Extra Bonus on Your First Scrap Pickup! 💰',
    promoSub: 'Valid on your 1st order only · Automatically removed after first pickup',
    claimBtn: 'Claim 10%',
    pickupStatusTag: 'PICKUP SCHEDULED',
    partnerArriving: 'Partner arriving in 15 mins',
    trackBtn: 'Track',
    currentAddressTitle: 'Current Pickup Address',
    defaultAddress: 'Not configured yet',
    changeBtn: 'Change',
    todaysRatesTitle: "Today's Verified Scrap Rates",
    viewAll: 'View All →',
    gotScrapTitle: 'Got Scrap to Sell?',
    doorstepService: 'DOORSTEP SERVICE',
    gotScrapSub: 'Free doorstep collection with certified digital scales. Instant 100% online payment to UPI / Bank.',
    requestPickupNow: 'Request Pickup Now',
    leaderboardTitle: 'Green Recyclers Leaderboard',
    leaderboardSub: 'Neighborhood Champions',
    viewRank: 'View Rank →',
    // Scrap Rates Page
    ratesPageTitle: 'Official Scrap Rates',
    ratesPageSubtitle: 'CPCB & MSTC Authorized Recycling Benchmark Rates',
    schedulePickupPlus: 'Schedule Pickup +',
    searchPlaceholder: 'Search for iron, paper, battery, copper...',
    allCategory: 'All Items',
    // Pickups Page
    pickupsPageTitle: 'PICKUPS',
    tabScheduled: 'Scheduled',
    tabCompleted: 'Completed',
    tabCancelled: 'Cancelled',
    scheduleAnotherPickup: 'Schedule Another Pickup +',
    cancelPickupAction: 'Cancel Pickup',
    reScheduleAction: 'Book Again',
    simulateCompleteAction: 'Mark Completed',
    noScheduledPickups: 'No scheduled pickups',
    noScheduledPickupsSub: 'When you schedule a pickup, it will appear here with live status.',
    noCompletedPickups: 'No completed pickups yet',
    noCancelledPickups: 'No cancelled pickups',
    needHelp: 'NEED HELP?',
    requestCallback: 'Help & Customer Support Desk',
    // Wallet Page
    walletPageTitle: 'WALLET',
    currentBalance: 'Current Balance',
    withdrawBtn: 'Withdraw to UPI / Bank',
    weekly: 'WEEKLY',
    monthly: 'MONTHLY',
    lifetime: 'LIFETIME',
    transactionHistory: 'TRANSACTION HISTORY',
    noTransactionsYet: 'No transactions yet',
    noTransactionsSub: 'Your verified scrap earnings will appear here.',
    // Refer & Earn (inside Wallet)
    referPageTitle: 'REFER & EARN ₹10 EACH',
    referBannerText: 'Share your referral code! Both the code owner and the user who applies it receive ₹10 (usable once per account).',
    uniqueCodeTitle: 'Your unique ₹10 referral code',
    shareWhatsApp: 'Share via WhatsApp',
    copyReferralLink: 'Copy Referral Link',
    howItWorks: 'HOW IT WORKS?',
    step1Text: 'Share your unique referral link or code with friends & neighbors.',
    step2Text: 'Friend signs up and applies your referral code in Wallet (once per account).',
    step3Text: '₹10 is credited to your Wallet AND ₹10 to your friend’s Wallet instantly!',
    myReferralStats: 'MY REFERRAL STATS',
    totalInvites: 'TOTAL REFERRALS',
    totalEarned: 'REFERRAL EARNINGS',
    friends: 'Friends',
    // Leaderboard Page
    leaderboardPageTitle: 'Green Recyclers Leaderboard',
    leaderboardPageSub: 'Top waste segregators and circular economy champions in your locality',
    yourRankBanner: 'Your Community Rank',
    topRecyclersTab: 'Top Recyclers',
    allTimeTab: 'All Time',
    thisMonthTab: 'This Month',
    recycledKg: 'kg Recycled',
    // Settings Page
    settingsTitle: 'Settings',
    guestUser: 'Guest User',
    changeProfilePhoto: 'Change Profile Picture',
    uploadFromDevice: 'Upload photo from your device',
    loginMobileFirebase: 'Login / Sign In',
    manageAddresses: 'Manage Addresses',
    changeLanguage: 'Change Language',
    notifications: 'Notifications',
    helpSupport: 'Help & Support Desk',
    termsPrivacy: 'Terms & Conditions',
    privacyPolicy: 'Privacy Policy',
    aboutPlatform: 'About Platform',
    // Booking Modal
    bookPickupModalTitle: 'Schedule Doorstep Pickup',
    bookPickupModalSub: 'Certified collector arrives with digital scale. Fair on-spot payment.',
    itemSelectLabel: 'Select Scrap Category',
    weightEstimateLabel: 'Estimated Weight (kg)',
    streetAddressLabel: 'Street Address',
    landmarkLabel: 'Nearby Landmark',
    selectDateLabel: 'Pickup Date',
    selectSlotLabel: 'Preferred Time Slot',
    morningSlot: 'Morning (9:00 AM - 1:00 PM)',
    afternoonSlot: 'Afternoon (2:00 PM - 6:00 PM)',
    confirmBookingSubmit: 'Confirm & Schedule Pickup',
    // Login Modal
    firebaseModalTitle: 'Account Login & Preferences',
    googleSignInBtn: 'Continue with Google',
    orEmailAndPassword: 'Or continue with Email & Password',
    emailLabel: 'Email Address',
    passwordLabel: 'Password',
    tabSignIn: 'Sign In',
    tabRegister: 'Create Account',
    signInSubmit: 'Sign In',
    registerSubmit: 'Create ScrapPay Account'
  },
  hi: {
    dashboard: 'डैशबोर्ड',
    scrapRates: 'कबाड़ दरें',
    myPickups: 'मेरे पिकअप',
    wallet: 'वॉलेट',
    referAndEarn: 'रेफर व कमाएं',
    leaderboard: 'लीडरबोर्ड',
    settings: 'सेटिंग्स',
    about: 'स्क्रैपपे परिचय',
    terms: 'नियम व शर्तें',
    privacy: 'गोपनीयता नीति',
    logOut: 'लॉग आउट',
    hiGuest: 'नमस्ते 👋, अतिथि',
    hiUser: 'नमस्ते 👋,',
    browsingMode: 'ब्राउजिंग मोड',
    verifiedUser: 'सत्यापित खाता',
    headerSubtitle: 'सरकारी अधिकृत दरों पर कबाड़ बेचें और घर बैठे मुफ्त पिकअप पाएं',
    loginBtn: 'फायरबेस लॉगिन',
    langButton: 'English',
    // Helpline
    helplineText: 'ग्राहक सहायता व संपर्क केंद्र',
    callNow: 'सहायता से संपर्क करें',
    whatsappUs: 'व्हाट्सएप सहायता',
    // Dashboard Cards
    promoBadge: '10% अतिरिक्त',
    promoTag: 'पहला ऑर्डर विशेष',
    promoTitle: 'अपने पहले कबाड़ पिकअप पर 10% अतिरिक्त बोनस पाएं! 💰',
    promoSub: 'केवल आपके 1ले ऑर्डर पर मान्य · पहले पिकअप के बाद स्वतः हट जाएगा',
    claimBtn: '10% क्लेम करें',
    pickupStatusTag: 'पिकअप शेड्यूल हुआ',
    partnerArriving: 'पार्टनर 15 मिनट में पहुंच रहे हैं',
    trackBtn: 'ट्रैक करें',
    currentAddressTitle: 'वर्तमान पिकअप पता',
    defaultAddress: 'अभी सेट नहीं है',
    changeBtn: 'बदलें',
    todaysRatesTitle: 'आज के सत्यापित स्क्रैप भाव',
    viewAll: 'सभी देखें →',
    gotScrapTitle: 'क्या आपके पास कबाड़ है?',
    doorstepService: 'डोरस्टेप सेवा',
    gotScrapSub: 'डिजिटल कांटे से निष्पक्ष तौल। तुरंत 100% ऑनलाइन यूपीआई व बैंक में भुगतान।',
    requestPickupNow: 'पिकअप बुक करें',
    leaderboardTitle: 'ग्रीन रीसायकलर्स लीडरबोर्ड',
    leaderboardSub: 'मोहल्ला चैंपियंस',
    viewRank: 'रैंक देखें →',
    // Scrap Rates Page
    ratesPageTitle: 'अधिकृत स्क्रैप दरें',
    ratesPageSubtitle: 'सीपीसीबी (CPCB) व एमएसटीसी (MSTC) प्रमाणित मानक दरें',
    schedulePickupPlus: 'पिकअप शेड्यूल करें +',
    searchPlaceholder: 'लोहा, अखबार, बैटरी, तांबा खोजें...',
    allCategory: 'सभी वस्तुएं',
    // Pickups Page
    pickupsPageTitle: 'पिकअप सूची',
    tabScheduled: 'शेड्यूल',
    tabCompleted: 'पूर्ण',
    tabCancelled: 'रद्द',
    scheduleAnotherPickup: 'दूसरा पिकअप शेड्यूल करें +',
    cancelPickupAction: 'पिकअप रद्द करें',
    reScheduleAction: 'दोबारा बुक करें',
    simulateCompleteAction: 'पूर्ण चिह्नित करें',
    noScheduledPickups: 'कोई सक्रिय पिकअप नहीं है',
    noScheduledPickupsSub: 'जब आप पिकअप बुक करेंगे, वह यहाँ लाइव दिखेगा।',
    noCompletedPickups: 'अभी तक कोई पूर्ण पिकअप नहीं है',
    noCancelledPickups: 'कोई रद्द पिकअप नहीं है',
    needHelp: 'मदद चाहिए?',
    requestCallback: 'सहायता व समर्थन केंद्र',
    // Wallet Page
    walletPageTitle: 'वॉलेट',
    currentBalance: 'वर्तमान राशि',
    withdrawBtn: 'यूपीआई / बैंक में निकालें',
    weekly: 'साप्ताहिक',
    monthly: 'मासिक',
    lifetime: 'कुल कमाई',
    transactionHistory: 'लेन-देन इतिहास',
    noTransactionsYet: 'अभी कोई लेन-देन नहीं',
    noTransactionsSub: 'आपकी सत्यापित कबाड़ कमाई यहाँ दिखेगी।',
    // Refer & Earn (inside Wallet)
    referPageTitle: 'रेफर व दोनों ₹10 कमाएं',
    referBannerText: 'अपना रेफरल कोड साझा करें! कोड देने वाले और उपयोग करने वाले दोनों को ₹10 मिलते हैं (प्रति खाता केवल एक बार मान्य)।',
    uniqueCodeTitle: 'आपका विशिष्ट ₹10 रेफरल कोड',
    shareWhatsApp: 'व्हाट्सएप पर शेयर करें',
    copyReferralLink: 'रेफरल लिंक कॉपी करें',
    howItWorks: 'यह कैसे काम करता है?',
    step1Text: 'दोस्तों और पड़ोसियों के साथ अपना लिंक या कोड शेयर करें।',
    step2Text: 'दोस्त वॉलेट में आपका रेफरल कोड लागू करते हैं (प्रति खाता एक बार)।',
    step3Text: 'तुरंत ₹10 आपके वॉलेट में और ₹10 कोड उपयोग करने वाले के वॉलेट में क्रेडिट होते हैं!',
    myReferralStats: 'मेरे रेफरल आंकड़े',
    totalInvites: 'कुल रेफरल',
    totalEarned: 'रेफरल कमाई',
    friends: 'मित्र',
    // Leaderboard Page
    leaderboardPageTitle: 'ग्रीन रीसायकलर्स लीडरबोर्ड',
    leaderboardPageSub: 'आपके क्षेत्र के शीर्ष कचरा पृथक्करण व पर्यावरण मित्र',
    yourRankBanner: 'समुदाय में आपका स्थान',
    topRecyclersTab: 'शीर्ष रीसायकलर्स',
    allTimeTab: 'कुल समय',
    thisMonthTab: 'इस महीने',
    recycledKg: 'किग्रा रीसायकल',
    // Settings Page
    settingsTitle: 'सेटिंग्स',
    guestUser: 'अतिथि उपयोगकर्ता',
    changeProfilePhoto: 'प्रोफ़ाइल फ़ोटो बदलें',
    uploadFromDevice: 'डिवाइस से फ़ोटो अपलोड करें',
    loginMobileFirebase: 'लॉगिन / साइन इन करें',
    manageAddresses: 'पते प्रबंधित करें',
    changeLanguage: 'भाषा बदलें',
    notifications: 'सूचनाएं',
    helpSupport: 'सहायता व संपर्क केंद्र',
    termsPrivacy: 'नियम व शर्तें',
    privacyPolicy: 'गोपनीयता नीति',
    aboutPlatform: 'प्लेटफॉर्म परिचय',
    // Booking Modal
    bookPickupModalTitle: 'डोरस्टेप पिकअप बुक करें',
    bookPickupModalSub: 'प्रमाणित कलेक्टर डिजिटल कांटे के साथ पधारेंगे।',
    itemSelectLabel: 'कबाड़ श्रेणी चुनें',
    weightEstimateLabel: 'अनुमानित वजन (किग्रा)',
    streetAddressLabel: 'गली / मोहल्ला व मकान नंबर',
    landmarkLabel: 'नजदीकी लैंडमार्क',
    selectDateLabel: 'पिकअप की तारीख',
    selectSlotLabel: 'पसंदीदा समय',
    morningSlot: 'सुबह (9:00 AM - 1:00 PM)',
    afternoonSlot: 'दोपहर (2:00 PM - 6:00 PM)',
    confirmBookingSubmit: 'पिकअप पक्का करें',
    // Login Modal
    firebaseModalTitle: 'खाता लॉगिन व प्राथमिकताएं',
    googleSignInBtn: 'गूगल से लॉगिन करें',
    orEmailAndPassword: 'या ईमेल व पासवर्ड द्वारा जारी रखें',
    emailLabel: 'ईमेल पता',
    passwordLabel: 'पासवर्ड',
    tabSignIn: 'साइन इन',
    tabRegister: 'नया खाता बनाएं',
    signInSubmit: 'साइन इन करें',
    registerSubmit: 'खाता बनाएं'
  }
};

// ============================================================================
// 3D CARD TILT COMPONENT (PHYSICAL DEPTH WITHOUT CLUTTER)
// ============================================================================

function TiltCard({
  children,
  className = '',
  onClick
}: {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [transformStyle, setTransformStyle] = useState('');

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    // Only apply 3D tilt on desktop (fine pointer), ignore on touch for smooth mobile scrolling
    if (window.innerWidth < 768 || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    const rotX = ((y - centerY) / centerY) * -5.5; // Max 5.5 deg tilt
    const rotY = ((x - centerX) / centerX) * 5.5;

    setTransformStyle(`perspective(1000px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) scale3d(1.008, 1.008, 1.008)`);
  };

  const handleMouseLeave = () => {
    setTransformStyle('perspective(1000px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)');
  };

  return (
    <div
      ref={cardRef}
      onClick={onClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={{
        transform: transformStyle,
        transition: 'transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.22s ease'
      }}
      className={`tilt-card rounded-3xl ${className}`}
    >
      {children}
    </div>
  );
}

// ============================================================================
// UNDERSTANDABLE CALLIGRAPHY SCRAPPAY WORDMARK
// ============================================================================

function CalligraphyLogo({ size = 'normal' }: { size?: 'small' | 'normal' | 'large' }) {
  const textSize = size === 'large' 
    ? 'text-3xl sm:text-4xl' 
    : size === 'small' 
    ? 'text-base sm:text-xl' 
    : 'text-2xl';
  return (
    <div className="flex items-center gap-1.5 select-none whitespace-nowrap shrink-0">
      <span className={`font-calligraphy font-extrabold tracking-tight sm:tracking-wider text-slate-950 leading-none ${textSize}`}>
        SCRAP<span className="text-emerald-600 drop-shadow-xs">PAY</span>
      </span>
    </div>
  );
}

// ============================================================================
// 3D FRONT-VIEW VECTOR ASSETS FOR 12S CONTINUOUS ECO-TRANSFORMATION CYCLE
// (Modeled after image_a7d12cae.png with realistic anatomical human hands)
// ============================================================================

// 1. Realistic Top-Left Dropping Hand (Front 3D Perspective)
// Arm entering from left edge, hand extending horizontally rightward & tilted downward
function RealisticTopDroppingHand({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 160" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        {/* Volumetric skin gradient matching human anatomy */}
        <linearGradient id="topHandSkinGrad" x1="0" y1="40" x2="260" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#DCA17C" />
          <stop offset="35%" stopColor="#EDBE9E" />
          <stop offset="70%" stopColor="#F9D7BE" />
          <stop offset="100%" stopColor="#E5AD89" />
        </linearGradient>
        {/* Shadow underside gradient for 3D depth */}
        <linearGradient id="topHandUnderShdw" x1="120" y1="30" x2="120" y2="140" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#000000" stopOpacity="0" />
          <stop offset="65%" stopColor="#9C5D37" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#713918" stopOpacity="0.75" />
        </linearGradient>
        {/* Soft atmospheric drop shadow */}
        <filter id="handDropShdw" x="-15%" y="-15%" width="130%" height="130%">
          <feDropShadow dx="2" dy="8" stdDeviation="7" floodColor="#064E3B" floodOpacity="0.25" />
        </filter>
      </defs>
      
      <g filter="url(#handDropShdw)">
        {/* Forearm & Wrist entering horizontally from left */}
        <path
          d="M0 45 C40 45 80 48 115 54 C140 58 165 65 190 78 C210 88 230 102 245 116 C250 120 248 126 242 126 C230 126 215 118 200 112 C185 106 172 104 158 102 C130 98 100 96 60 94 C30 92 10 90 0 90 Z"
          fill="url(#topHandSkinGrad)"
        />

        {/* Realistic Thumb (bent naturally downward) */}
        <path
          d="M142 82 C155 92 170 104 178 116 C182 122 178 126 172 124 C162 120 152 108 140 96 C134 90 136 84 142 82 Z"
          fill="url(#topHandSkinGrad)"
          stroke="#C2825A"
          strokeWidth="1.2"
        />
        {/* Thumb nail with specular reflection */}
        <ellipse cx="176" cy="118" rx="4" ry="2.5" transform="rotate(-25 176 118)" fill="#FFF4EB" opacity="0.85" />

        {/* Index Finger (extended, drooping downward to let scrap drop) */}
        <path
          d="M185 76 C205 84 228 96 250 110 C256 114 254 120 247 120 C228 116 210 104 192 94 C184 88 180 80 185 76 Z"
          fill="url(#topHandSkinGrad)"
          stroke="#C2825A"
          strokeWidth="1.2"
        />
        <ellipse cx="250" cy="114" rx="4.5" ry="2.8" transform="rotate(30 250 114)" fill="#FFF4EB" opacity="0.85" />

        {/* Middle Finger (slightly curled downward) */}
        <path
          d="M182 82 C200 92 220 104 240 118 C246 122 242 127 236 126 C218 120 200 110 184 98 Z"
          fill="url(#topHandSkinGrad)"
          stroke="#B9774E"
          strokeWidth="1.2"
        />

        {/* Ring & Little Fingers */}
        <path
          d="M174 88 C190 98 208 108 225 120 C230 123 226 128 220 126 C205 120 190 110 176 100 Z"
          fill="url(#topHandSkinGrad)"
          stroke="#A86841"
          strokeWidth="1"
        />
        <path
          d="M166 94 C180 102 195 112 210 122 C214 124 211 128 206 127 C194 122 180 113 168 104 Z"
          fill="url(#topHandSkinGrad)"
          stroke="#995A34"
          strokeWidth="1"
        />

        {/* Anatomical Shadows & Knuckle Ridges */}
        <path d="M0 45 C40 45 80 48 115 54 C140 58 165 65 190 78 C210 88 230 102 245 116" fill="none" stroke="#FCE8DC" strokeWidth="2.5" opacity="0.6" />
        <path d="M80 94 C120 98 160 104 200 114" fill="none" stroke="url(#topHandUnderShdw)" strokeWidth="8" opacity="0.5" />
        <path d="M168 76 Q176 84 182 92" stroke="#B87348" strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />
        <path d="M186 84 Q194 92 202 100" stroke="#B87348" strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />
      </g>
    </svg>
  );
}

// 2. Realistic Bottom-Right Catching Hand (Front 3D Perspective)
// Hand entering from right edge with open cupped palm facing upward
function RealisticBottomCatchingHand({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 300 160" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bottomHandSkinGrad" x1="280" y1="120" x2="30" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#D99B75" />
          <stop offset="35%" stopColor="#EDB896" />
          <stop offset="70%" stopColor="#F8D4BC" />
          <stop offset="100%" stopColor="#E5AC88" />
        </linearGradient>
        <radialGradient id="palmCupGlow" cx="120" cy="85" r="70" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE3D2" />
          <stop offset="70%" stopColor="#EDBD9E" />
          <stop offset="100%" stopColor="#C9865D" />
        </radialGradient>
        <filter id="bottomHandDropShdw" x="-15%" y="-15%" width="130%" height="130%">
          <feDropShadow dx="-2" dy="8" stdDeviation="7" floodColor="#047857" floodOpacity="0.25" />
        </filter>
      </defs>

      <g filter="url(#bottomHandDropShdw)">
        {/* Forearm & Wrist entering horizontally from bottom-right */}
        <path
          d="M300 90 C260 88 230 84 195 80 C165 76 135 72 100 68 C68 64 45 68 35 78 C25 88 32 98 48 104 C70 112 105 118 140 124 C185 130 240 134 300 136 Z"
          fill="url(#bottomHandSkinGrad)"
        />

        {/* Cupped Palm Basin */}
        <ellipse cx="115" cy="88" rx="65" ry="34" fill="url(#palmCupGlow)" />

        {/* Naturally Curved Fingers facing left & upward to catch cash/coins */}
        {/* Pinky */}
        <path
          d="M48 68 C35 62 20 64 15 72 C10 80 20 86 35 84 C46 82 55 76 52 70 Z"
          fill="url(#bottomHandSkinGrad)"
          stroke="#B87348"
          strokeWidth="1.2"
        />
        {/* Ring Finger */}
        <path
          d="M52 62 C38 52 24 54 18 63 C12 72 24 78 38 76 C50 74 58 68 56 62 Z"
          fill="url(#bottomHandSkinGrad)"
          stroke="#B87348"
          strokeWidth="1.2"
        />
        {/* Middle Finger */}
        <path
          d="M60 56 C45 44 30 46 25 54 C20 63 32 70 48 68 C60 66 66 60 62 56 Z"
          fill="url(#bottomHandSkinGrad)"
          stroke="#B87348"
          strokeWidth="1.2"
        />
        {/* Index Finger */}
        <path
          d="M72 52 C58 40 44 42 40 50 C36 58 48 64 64 63 C75 62 78 56 74 52 Z"
          fill="url(#bottomHandSkinGrad)"
          stroke="#B87348"
          strokeWidth="1.2"
        />
        {/* Natural Nails */}
        <ellipse cx="18" cy="71" rx="3.5" ry="2" fill="#FFF4EB" opacity="0.85" />
        <ellipse cx="22" cy="61" rx="3.5" ry="2" fill="#FFF4EB" opacity="0.85" />
        <ellipse cx="29" cy="52" rx="3.5" ry="2" fill="#FFF4EB" opacity="0.85" />
        <ellipse cx="44" cy="48" rx="3.5" ry="2" fill="#FFF4EB" opacity="0.85" />

        {/* Thumb (curled naturally along top edge of cupped hand) */}
        <path
          d="M130 68 C115 54 95 48 82 54 C74 58 78 66 90 68 C105 70 120 74 135 78 Z"
          fill="url(#bottomHandSkinGrad)"
          stroke="#C2825A"
          strokeWidth="1.2"
        />
        <ellipse cx="84" cy="54" rx="4" ry="2.2" fill="#FFF4EB" opacity="0.85" />

        {/* Palm Creases & Life Line (where cash and coins gather) */}
        <path d="M60 82 Q90 92 135 84" stroke="#BF784D" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M75 96 Q105 106 145 98" stroke="#BF784D" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M100 74 Q125 82 145 92" stroke="#C2825A" strokeWidth="1.4" strokeLinecap="round" />
        
        {/* Soft highlight on palm rim */}
        <path d="M30 78 C45 70 80 66 120 68 C160 70 210 76 270 82" stroke="#FFFFFF" strokeWidth="1.8" opacity="0.5" strokeLinecap="round" />
      </g>
    </svg>
  );
}

// 3. Tornado-Style Glowing Helical Vortex Portal (Front 3D Perspective)
// Wide at the top, tapering narrow towards bottom, spinning glowing rings, NO text or branding
function TornadoVortexFunnel({ angle, isPulsing }: { angle: number; isPulsing: boolean }) {
  return (
    <div className="relative w-48 h-60 sm:w-56 sm:h-64 flex items-center justify-center select-none pointer-events-none">
      {/* Dynamic ambient energy glow */}
      <div
        className={`absolute inset-0 rounded-full transition-all duration-300 ${
          isPulsing
            ? 'bg-gradient-to-b from-amber-300/35 via-emerald-400/25 to-teal-400/20 blur-2xl scale-110'
            : 'bg-gradient-to-b from-amber-300/20 via-emerald-400/15 to-transparent blur-xl'
        }`}
      />

      <svg viewBox="0 0 220 250" className="w-full h-full" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="vortexGoldGrad" x1="0" y1="0" x2="220" y2="250" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="25%" stopColor="#FDE047" />
            <stop offset="65%" stopColor="#F59E0B" />
            <stop offset="100%" stopColor="#10B981" />
          </linearGradient>
          <linearGradient id="vortexEmeraldGrad" x1="220" y1="0" x2="0" y2="250" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6EE7B7" />
            <stop offset="50%" stopColor="#10B981" />
            <stop offset="100%" stopColor="#047857" />
          </linearGradient>
          <radialGradient id="vortexCoreGlow" cx="110" cy="120" r="100" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.45" />
            <stop offset="60%" stopColor="#10B981" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#047857" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Central luminous core */}
        <ellipse cx="110" cy="120" rx="65" ry="95" fill="url(#vortexCoreGlow)" />

        {/* TORNADO HELICAL SPIRAL FUNNEL (7 Stacked Rings tapering downward) */}
        {/* Ring 1 (Top Opening - Widest) */}
        <g style={{ transform: `rotate(${angle * 0.4}deg)`, transformOrigin: '110px 22px' }}>
          <ellipse cx="110" cy="22" rx="88" ry="18" stroke="url(#vortexGoldGrad)" strokeWidth="3" strokeDasharray="18 8" opacity="0.95" />
          <ellipse cx="110" cy="22" rx="80" ry="15" stroke="#FFFFFF" strokeWidth="1.5" strokeDasharray="10 14" opacity="0.8" />
        </g>

        {/* Ring 2 */}
        <g style={{ transform: `rotate(${-angle * 0.6}deg)`, transformOrigin: '110px 52px' }}>
          <ellipse cx="110" cy="52" rx="74" ry="15" stroke="url(#vortexGoldGrad)" strokeWidth="2.8" strokeDasharray="14 7" opacity="0.9" />
          <ellipse cx="110" cy="52" rx="68" ry="13" stroke="url(#vortexEmeraldGrad)" strokeWidth="1.5" strokeDasharray="8 10" opacity="0.75" />
        </g>

        {/* Ring 3 */}
        <g style={{ transform: `rotate(${angle * 0.8}deg)`, transformOrigin: '110px 86px' }}>
          <ellipse cx="110" cy="86" rx="60" ry="13" stroke="url(#vortexGoldGrad)" strokeWidth="2.6" strokeDasharray="12 6" opacity="0.9" />
          <ellipse cx="110" cy="86" rx="54" ry="11" stroke="#FEF08A" strokeWidth="1.4" opacity="0.8" />
        </g>

        {/* Ring 4 */}
        <g style={{ transform: `rotate(${-angle * 1.0}deg)`, transformOrigin: '110px 122px' }}>
          <ellipse cx="110" cy="122" rx="46" ry="11" stroke="url(#vortexGoldGrad)" strokeWidth="2.4" strokeDasharray="10 5" opacity="0.88" />
          <ellipse cx="110" cy="122" rx="40" ry="9" stroke="url(#vortexEmeraldGrad)" strokeWidth="1.5" strokeDasharray="6 8" opacity="0.75" />
        </g>

        {/* Ring 5 */}
        <g style={{ transform: `rotate(${angle * 1.3}deg)`, transformOrigin: '110px 158px' }}>
          <ellipse cx="110" cy="158" rx="34" ry="9" stroke="url(#vortexGoldGrad)" strokeWidth="2.2" strokeDasharray="8 4" opacity="0.88" />
          <ellipse cx="110" cy="158" rx="28" ry="7" stroke="#FFFFFF" strokeWidth="1.2" opacity="0.85" />
        </g>

        {/* Ring 6 */}
        <g style={{ transform: `rotate(${-angle * 1.6}deg)`, transformOrigin: '110px 192px' }}>
          <ellipse cx="110" cy="192" rx="22" ry="7" stroke="url(#vortexGoldGrad)" strokeWidth="2" strokeDasharray="6 4" opacity="0.9" />
          <ellipse cx="110" cy="192" rx="18" ry="5" stroke="url(#vortexEmeraldGrad)" strokeWidth="1.4" opacity="0.8" />
        </g>

        {/* Ring 7 (Bottom Spout - Narrowest Output) */}
        <g style={{ transform: `rotate(${angle * 2.0}deg)`, transformOrigin: '110px 222px' }}>
          <ellipse cx="110" cy="222" rx="14" ry="5" stroke="#FFFFFF" strokeWidth="2.5" strokeDasharray="4 3" opacity="0.95" />
          <ellipse cx="110" cy="222" rx="8" ry="3" fill="#FDE047" opacity="0.9" />
        </g>

        {/* Glowing Helical Spiral Streams linking top to bottom */}
        <path
          d="M30 22 Q70 70 85 120 T104 222"
          stroke="url(#vortexGoldGrad)"
          strokeWidth="2.2"
          strokeDasharray="8 6"
          opacity="0.8"
        />
        <path
          d="M190 22 Q150 70 135 120 T116 222"
          stroke="url(#vortexEmeraldGrad)"
          strokeWidth="2.2"
          strokeDasharray="8 6"
          opacity="0.8"
        />

        {/* Orbiting Golden Energy Embers */}
        {[0, 60, 120, 180, 240, 300].map((deg, i) => {
          const rad = ((angle + deg) * Math.PI) / 180;
          const rx = 80 - i * 11;
          const ry = 18 - i * 2.2;
          const y = 25 + i * 32;
          const px = 110 + Math.cos(rad) * rx;
          const py = y + Math.sin(rad) * ry;
          return (
            <circle
              key={i}
              cx={px}
              cy={py}
              r={i % 2 === 0 ? 3 : 2}
              fill={i % 2 === 0 ? '#FEF08A' : '#34D399'}
              filter="drop-shadow(0 0 4px #F59E0B)"
            />
          );
        })}
      </svg>
    </div>
  );
}

// 4. Front-View 3D Scrap Items: Bottle, Paper, Can, Cardboard Box
function Front3DPlasticBottle({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 60 120" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="fBottleGrad" x1="0" y1="20" x2="60" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#BAE6FD" stopOpacity="0.95" />
          <stop offset="40%" stopColor="#38BDF8" stopOpacity="0.8" />
          <stop offset="70%" stopColor="#0284C7" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#0369A1" stopOpacity="0.95" />
        </linearGradient>
      </defs>
      {/* Blue Cap */}
      <rect x="22" y="2" width="16" height="12" rx="2" fill="#0284C7" stroke="#0369A1" strokeWidth="1.2" />
      {/* Bottle Neck */}
      <path d="M24 14 L36 14 L40 28 L20 28 Z" fill="url(#fBottleGrad)" stroke="#0284C7" strokeWidth="1.2" />
      {/* 3D Bottle Body with Ribs */}
      <rect x="12" y="28" width="36" height="84" rx="8" fill="url(#fBottleGrad)" stroke="#0284C7" strokeWidth="1.5" />
      {/* Recycled Paper Label Band */}
      <rect x="12" y="56" width="36" height="28" fill="#ECFDF5" stroke="#10B981" strokeWidth="1" />
      <path d="M24 70 C24 64 32 64 32 70 C32 76 24 76 24 70 Z" fill="#10B981" />
      {/* Specular light reflections */}
      <line x1="18" y1="36" x2="18" y2="104" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" opacity="0.75" />
      <line x1="24" y1="40" x2="24" y2="52" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" opacity="0.6" />
    </svg>
  );
}

function Front3DCrumpledPaper({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 75 75" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="fPaperGrad" x1="0" y1="0" x2="75" y2="75" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="50%" stopColor="#F1F5F9" />
          <stop offset="100%" stopColor="#CBD5E1" />
        </linearGradient>
      </defs>
      {/* 3D Faceted Crumpled Paper Ball */}
      <polygon points="12,18 36,8 60,16 68,40 54,64 22,68 8,42" fill="url(#fPaperGrad)" stroke="#94A3B8" strokeWidth="1.5" />
      {/* Shaded Crease Facets */}
      <polygon points="36,8 44,36 12,18" fill="#E2E8F0" opacity="0.8" />
      <polygon points="60,16 44,36 68,40" fill="#CBD5E1" opacity="0.6" />
      <polygon points="68,40 44,36 54,64" fill="#94A3B8" opacity="0.4" />
      <polygon points="54,64 44,36 22,68" fill="#E2E8F0" opacity="0.9" />
      <polygon points="22,68 44,36 8,42" fill="#CBD5E1" opacity="0.7" />
      <polygon points="8,42 44,36 12,18" fill="#F8FAFC" opacity="0.9" />
      {/* Printed document lines on crumpled paper */}
      <line x1="18" y1="28" x2="30" y2="24" stroke="#64748B" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="28" y1="52" x2="48" y2="48" stroke="#10B981" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function Front3DAluminumCan({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 60 95" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="fCanGrad" x1="0" y1="20" x2="60" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#991B1B" />
          <stop offset="25%" stopColor="#EF4444" />
          <stop offset="60%" stopColor="#DC2626" />
          <stop offset="100%" stopColor="#7F1D1D" />
        </linearGradient>
        <linearGradient id="fRimGrad" x1="0" y1="0" x2="60" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#94A3B8" />
          <stop offset="50%" stopColor="#F8FAFC" />
          <stop offset="100%" stopColor="#64748B" />
        </linearGradient>
      </defs>
      {/* Top Rim */}
      <ellipse cx="30" cy="12" rx="24" ry="8" fill="url(#fRimGrad)" stroke="#64748B" strokeWidth="1.5" />
      <ellipse cx="30" cy="12" rx="8" ry="3" fill="#64748B" />
      <circle cx="30" cy="12" r="1.5" fill="#FFFFFF" />
      {/* Can Body */}
      <path
        d="M6 12 C6 16 16 19 30 19 C44 19 54 16 54 12 L54 78 C54 84 44 87 30 87 C16 87 6 84 6 78 Z"
        fill="url(#fCanGrad)"
        stroke="#7F1D1D"
        strokeWidth="1.5"
      />
      {/* Metallic specular streak */}
      <line x1="15" y1="20" x2="15" y2="80" stroke="#FFFFFF" strokeWidth="3" opacity="0.45" strokeLinecap="round" />
      {/* Recycling stamp */}
      <circle cx="30" cy="50" r="12" stroke="#FFFFFF" strokeWidth="1.5" strokeDasharray="3 3" opacity="0.8" />
      {/* Bottom Rim */}
      <ellipse cx="30" cy="79" rx="24" ry="7" fill="url(#fRimGrad)" stroke="#64748B" strokeWidth="1.5" />
    </svg>
  );
}

function Front3DCardboardBox({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 95 90" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="boxTopFace" x1="0" y1="0" x2="95" y2="45" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E5B27D" />
          <stop offset="100%" stopColor="#C98B59" />
        </linearGradient>
        <linearGradient id="boxLeftFace" x1="0" y1="35" x2="48" y2="90" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#B37444" />
          <stop offset="100%" stopColor="#8C532B" />
        </linearGradient>
        <linearGradient id="boxRightFace" x1="48" y1="35" x2="95" y2="90" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#C98854" />
          <stop offset="100%" stopColor="#9C5A30" />
        </linearGradient>
      </defs>
      {/* 3D Isometric Cardboard Box */}
      {/* Open Top Flaps */}
      <polygon points="48,8 88,24 48,40 8,24" fill="url(#boxTopFace)" stroke="#6E3B19" strokeWidth="1.5" />
      {/* Left Wall */}
      <polygon points="8,24 48,40 48,80 8,64" fill="url(#boxLeftFace)" stroke="#6E3B19" strokeWidth="1.5" />
      {/* Right Wall */}
      <polygon points="48,40 88,24 88,64 48,80" fill="url(#boxRightFace)" stroke="#6E3B19" strokeWidth="1.5" />
      {/* Packaging Tape */}
      <polygon points="38,13 58,21 48,29 28,21" fill="#F4D06F" opacity="0.9" />
      {/* Recycle Arrow Stamp */}
      <g transform="translate(60, 44) scale(0.65)" stroke="#4A2511" strokeWidth="2.4" fill="none">
        <path d="M12 2 L20 16 H4 Z" />
      </g>
    </svg>
  );
}

// 5. Shower/Rain Rewards: Crisp Indian Notes (₹500, ₹200) & 3D Gold Coins
function Front3DRupeeNote500({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 140 75" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="note500Front" x1="0" y1="0" x2="140" y2="75" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#B7E4D3" />
          <stop offset="50%" stopColor="#78C6A3" />
          <stop offset="100%" stopColor="#40916C" />
        </linearGradient>
      </defs>
      {/* Banknote Body */}
      <rect x="2" y="2" width="136" height="71" rx="5" fill="url(#note500Front)" stroke="#1B4332" strokeWidth="2" />
      {/* Guilloche inner pattern */}
      <rect x="6" y="6" width="128" height="63" rx="3" stroke="#2D6A4F" strokeWidth="1" strokeDasharray="3 2" fill="none" />
      {/* Watermark Oval */}
      <ellipse cx="34" cy="37" rx="18" ry="24" fill="#D8F3DC" opacity="0.65" stroke="#2D6A4F" strokeWidth="1" />
      {/* Bold ₹500 Value */}
      <text x="82" y="32" fill="#081C15" fontSize="18" fontWeight="900" fontFamily="sans-serif">₹500</text>
      <text x="82" y="48" fill="#1B4332" fontSize="8" fontWeight="bold" letterSpacing="0.8">RESERVE BANK</text>
      {/* Gold Security Thread */}
      <line x1="64" y1="2" x2="64" y2="73" stroke="#D4AF37" strokeWidth="2.5" strokeDasharray="5 2" />
      {/* Corner Values */}
      <text x="10" y="18" fill="#081C15" fontSize="10" fontWeight="bold">500</text>
      <text x="114" y="66" fill="#081C15" fontSize="10" fontWeight="bold">500</text>
    </svg>
  );
}

function Front3DRupeeNote200({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 140 75" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="note200Front" x1="0" y1="0" x2="140" y2="75" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FED7AA" />
          <stop offset="50%" stopColor="#FB923C" />
          <stop offset="100%" stopColor="#EA580C" />
        </linearGradient>
      </defs>
      {/* Banknote Body */}
      <rect x="2" y="2" width="136" height="71" rx="5" fill="url(#note200Front)" stroke="#9A3412" strokeWidth="2" />
      <rect x="6" y="6" width="128" height="63" rx="3" stroke="#7C2D12" strokeWidth="1" strokeDasharray="3 2" fill="none" />
      {/* Watermark Oval */}
      <ellipse cx="34" cy="37" rx="18" ry="24" fill="#FFEDD5" opacity="0.65" stroke="#9A3412" strokeWidth="1" />
      {/* Bold ₹200 Value */}
      <text x="82" y="32" fill="#431407" fontSize="18" fontWeight="900" fontFamily="sans-serif">₹200</text>
      <text x="82" y="48" fill="#7C2D12" fontSize="8" fontWeight="bold" letterSpacing="0.8">SCRAPPAY CASH</text>
      {/* Security Thread */}
      <line x1="64" y1="2" x2="64" y2="73" stroke="#FDE047" strokeWidth="2.5" strokeDasharray="5 2" />
      {/* Corner Values */}
      <text x="10" y="18" fill="#431407" fontSize="10" fontWeight="bold">200</text>
      <text x="114" y="66" fill="#431407" fontSize="10" fontWeight="bold">200</text>
    </svg>
  );
}

function Front3DGoldCoin({ className = '', size = 36 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 54 54" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="coinFaceGrad" x1="0" y1="0" x2="54" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="35%" stopColor="#FACC15" />
          <stop offset="70%" stopColor="#EAB308" />
          <stop offset="100%" stopColor="#854D0E" />
        </linearGradient>
        <radialGradient id="coinInnerFace" cx="27" cy="27" r="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF9C3" />
          <stop offset="60%" stopColor="#FACC15" />
          <stop offset="100%" stopColor="#CA8A04" />
        </radialGradient>
        <filter id="coinDepthShdw" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="1" dy="4" stdDeviation="3" floodColor="#78350F" floodOpacity="0.4" />
        </filter>
      </defs>
      <g filter="url(#coinDepthShdw)">
        {/* Outer 3D Rim */}
        <circle cx="27" cy="27" r="25" fill="url(#coinFaceGrad)" stroke="#A16207" strokeWidth="1.8" />
        {/* Milled Ridge Dots */}
        <circle cx="27" cy="27" r="22" stroke="#FFFBEB" strokeWidth="1" strokeDasharray="2 2" fill="none" />
        {/* Inner Coin Disk */}
        <circle cx="27" cy="27" r="18" fill="url(#coinInnerFace)" stroke="#B45309" strokeWidth="1.2" />
        {/* Embossed ₹ Symbol */}
        <text x="27" y="35" fill="#713F12" fontSize="24" fontWeight="900" fontFamily="sans-serif" textAnchor="middle">
          ₹
        </text>
        {/* Specular Star Sparkle */}
        <polygon points="18,15 20.5,18.5 24,18.5 21,21 22.5,24.5 18,22 13.5,24.5 15,21 12,18.5 15.5,18.5" fill="#FFFFFF" opacity="0.95" />
      </g>
    </svg>
  );
}

// ============================================================================
// CONTINUOUS 60FPS 12-SECOND 3D CONVERSION SHOWCASE (MODELED AFTER IMAGE_A7D12CAE.PNG)
// ============================================================================

export const PROMO_VIDEO_PATH = withBasePath('assets/aistudio/WhatsApp_Video_2026-11-07_at_11.34.36_AM_ef5c1944.mp4');

function AutonomousExplainerBanner({ lang }: { lang: Language }) {
  const [isMuted, setIsMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);

  const toggleMute = () => {
    if (videoRef.current) {
      const nextMuted = !videoRef.current.muted;
      videoRef.current.muted = nextMuted;
      setIsMuted(nextMuted);
    }
  };

  return (
    <div className="relative w-full rounded-3xl overflow-hidden border-2 border-emerald-500/40 shadow-2xl my-2 group aspect-[16/9] max-h-[520px] bg-slate-900">
      {/* Uploaded Video: Continuous loop playback covering 100% full frame with zero black bars */}
      <video
        ref={videoRef}
        src={PROMO_VIDEO_PATH}
        autoPlay
        loop
        muted={isMuted}
        playsInline
        preload="auto"
        className="w-full h-full object-cover block"
      />

      {/* Audio Mute/Unmute Overlay Control */}
      <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
        <button
          type="button"
          onClick={toggleMute}
          className="p-2 sm:px-3 sm:py-1.5 rounded-full bg-slate-900/85 hover:bg-slate-900 text-white border border-white/20 backdrop-blur-md text-xs font-bold flex items-center gap-1.5 shadow-lg transition-all cursor-pointer"
          title={isMuted ? 'Unmute Audio' : 'Mute Audio'}
        >
          {isMuted ? (
            <>
              <VolumeX className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline text-[11px] font-medium">{lang === 'hi' ? 'आवाज़ सुनें' : 'Unmute'}</span>
            </>
          ) : (
            <>
              <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline text-[11px] font-medium">{lang === 'hi' ? 'म्यूट' : 'Muted'}</span>
            </>
          )}
        </button>
      </div>

      {/* Bottom Info Pill */}
      <div className="absolute bottom-3 left-3 right-3 sm:right-auto z-10 pointer-events-none">
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-2xl bg-slate-950/80 border border-emerald-500/40 backdrop-blur-md text-xs text-white shadow-lg">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
          <span className="font-display font-black text-amber-300 tracking-wider">SCRAPPAY</span>
          <span className="text-[11px] text-slate-300 font-semibold">• {lang === 'hi' ? 'सफाई भी, कमाई भी!' : 'Safai Bhi, Kamai Bhi!'}</span>
        </div>
      </div>
    </div>
  );
}


// ============================================================================
// SAFE LOCAL STORAGE UTILITY & AVATAR IMAGE COMPRESSION
// Prevents QuotaExceededError by auto-purging bloated legacy data & resizing photos
// ============================================================================

// Self-healing Storage Cleanup: Immediately purge oversized legacy avatars
try {
  const currentAvatar = localStorage.getItem('scrappay_custom_avatar');
  if (currentAvatar && currentAvatar.length > 50000) {
    localStorage.removeItem('scrappay_custom_avatar');
  }
  const currentAuth = localStorage.getItem('scrappay_auth_user_v3');
  if (currentAuth && currentAuth.length > 50000) {
    localStorage.removeItem('scrappay_auth_user_v3');
  }
  const currentPickups = localStorage.getItem('scrappay_pickups_v4');
  if (currentPickups && (currentPickups.includes('PK-1021') || currentPickups.includes('9262205461') || currentPickups.includes('9876543210'))) {
    localStorage.removeItem('scrappay_pickups_v4');
  }
  const currentAuthV4 = localStorage.getItem('scrappay_auth_user_v4');
  if (currentAuthV4) {
    try {
      const parsedAuth = JSON.parse(currentAuthV4);
      const emailLower = String(parsedAuth?.email || '').toLowerCase();
      const uidStr = String(parsedAuth?.uid || '');
      if (
        uidStr.includes('user_anshu') ||
        uidStr.startsWith('google_user_') ||
        uidStr.startsWith('usr_') ||
        emailLower === 'user@gmail.com' ||
        emailLower === 'user@scrappay.com'
      ) {
        localStorage.removeItem('scrappay_auth_user_v4');
      }
    } catch {
      localStorage.removeItem('scrappay_auth_user_v4');
    }
  }
} catch {
  try {
    localStorage.removeItem('scrappay_custom_avatar');
    localStorage.removeItem('scrappay_auth_user_v3');
    localStorage.removeItem('scrappay_pickups_v4');
    const u = localStorage.getItem('scrappay_auth_user_v4');
    if (
      u &&
      (u.includes('user_anshu') ||
        u.includes('google_user_') ||
        u.includes('user@gmail.com') ||
        u.includes('user@scrappay.com'))
    ) {
      localStorage.removeItem('scrappay_auth_user_v4');
    }
  } catch {
    // Ignore
  }
}

export const safeLocalStorage = {
  getItem: (key: string): string | null => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string): void => {
    try {
      localStorage.setItem(key, value);
    } catch (e) {
      console.warn(`[Storage] Failed to set ${key}, attempting quota cleanup:`, e);
      try {
        localStorage.removeItem('scrappay_custom_avatar');
        localStorage.setItem(key, value);
      } catch (e2) {
        console.warn(`[Storage] Fallback failed for ${key}, operating in-memory:`, e2);
      }
    }
  },
  removeItem: (key: string): void => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  }
};

// Resizes and compresses user uploaded device photo to ~8-12KB (128x128 JPEG)
export const compressAndResizeAvatar = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Selected file is not an image'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Failed to load image for compression'));
      img.onload = () => {
        const MAX_DIM = 128;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_DIM) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          }
        } else {
          if (height > MAX_DIM) {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(reader.result as string);
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);
        // High-quality JPEG under 10KB
        const compressed = canvas.toDataURL('image/jpeg', 0.78);
        resolve(compressed);
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
};

// ============================================================================
// MAIN APPLICATION COMPONENT
// ============================================================================

export default function App() {
  const [lang, setLang] = useState<Language>('en');
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [isGmpQuotaExceeded, setIsGmpQuotaExceeded] = useState(false);

  // Listen to Google Maps Demo Key quota event
  useEffect(() => {
    const handleQuota = () => setIsGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  // Active Role ('user' for scrap seller/customer, 'picker' for pickup partner)
  const [activeRole, setActiveRole] = useState<UserRole>(() => {
    try {
      const saved = safeLocalStorage.getItem('scrappay_active_role');
      if (saved === 'picker' || saved === 'user') return saved;
      const userStr = safeLocalStorage.getItem('scrappay_auth_user_v4');
      if (userStr) {
        const u = JSON.parse(userStr);
        if (u.role === 'picker' || u.role === 'user') return u.role;
      }
      return 'user';
    } catch {
      return 'user';
    }
  });

  useEffect(() => {
    safeLocalStorage.setItem('scrappay_active_role', activeRole);
  }, [activeRole]);

  // Guard so two-step RoleAuthPage (Step 1: Sign-in -> Step 2: Flowchart) is not interrupted mid-login
  const roleAuthPendingRef = useRef(false);

  // Real User (Synced with Auth SDK and Local Profile, strictly null before login)
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(() => {
    try {
      const saved = safeLocalStorage.getItem('scrappay_auth_user_v4');
      const customPhoto = safeLocalStorage.getItem('scrappay_custom_avatar');
      if (saved) {
        const u = JSON.parse(saved);
        const emailLower = String(u?.email || '').toLowerCase();
        const uidStr = String(u?.uid || '');
        if (
          !emailLower ||
          emailLower === 'user@gmail.com' ||
          emailLower === 'user@scrappay.com' ||
          uidStr.startsWith('google_user_') ||
          uidStr.startsWith('usr_')
        ) {
          safeLocalStorage.removeItem('scrappay_auth_user_v4');
          return null;
        }
        if (customPhoto) u.photoURL = customPhoto;
        return u;
      }
      return null;
    } catch {
      return null;
    }
  });

  // Keep Firebase Auth State in sync
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!user) {
        // Handled cleanly in handleSignOut / main auth sync effect
      } else {
        if (roleAuthPendingRef.current) return;
        // Wait until RoleAuthPage completes Step 2 role selection when starting from signed-out UI
        const hasSavedProfile = Boolean(safeLocalStorage.getItem('scrappay_auth_user_v4'));
        if (!hasSavedProfile) return;

        // Active Firebase User
        setFirebaseUser(prev => {
          if (!prev) {
            const newUser: FirebaseUser = {
              uid: user.uid,
              displayName: user.displayName || user.email?.split('@')[0] || 'ScrapPay Member',
              email: user.email || '',
              photoURL: user.photoURL || undefined,
              provider: user.providerData?.[0]?.providerId === 'google.com' ? 'google' : 'password',
              balance: 0,
              referralCount: 0,
              referralEarnings: 0,
              role: activeRole
            };
            safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(newUser));
            return newUser;
          }
          return prev;
        });
      }
    });
    return () => unsubscribe();
  }, [activeRole]);

  // Validate SCRAPPAY Firestore Connectivity on startup
  useEffect(() => {
    testFirestoreConnection();
  }, []);

  // Record login audit with SCRAPPAY Cloud Firestore on every login
  useEffect(() => {
    if (firebaseUser?.uid) {
      recordUserLoginToFirestore(firebaseUser);
    }
  }, [firebaseUser?.uid]);

  // Sync active user profile with SCRAPPAY Cloud Firestore
  useEffect(() => {
    if (firebaseUser?.uid && auth.currentUser?.uid === firebaseUser.uid) {
      syncUserProfileToFirestore(firebaseUser);
    }
  }, [
    firebaseUser?.uid,
    firebaseUser?.displayName,
    firebaseUser?.role,
    firebaseUser?.customerType,
    firebaseUser?.businessSize,
    firebaseUser?.pickerVehicle
  ]);

  // User Profile Name Editing State
  const [profileNameInput, setProfileNameInput] = useState<string>(() => {
    try {
      const saved = safeLocalStorage.getItem('scrappay_auth_user_v4');
      if (saved) {
        const u = JSON.parse(saved);
        if (u.displayName) return u.displayName;
      }
    } catch {
      // Ignore
    }
    return '';
  });
  const [nameSaveSuccess, setNameSaveSuccess] = useState(false);

  useEffect(() => {
    if (firebaseUser?.displayName) {
      setProfileNameInput(firebaseUser.displayName);
    }
  }, [firebaseUser?.displayName]);

  const handleSaveProfileName = async (newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;

    const updatedUser: FirebaseUser = firebaseUser ? {
      ...firebaseUser,
      displayName: trimmed
    } : {
      uid: 'user_' + Date.now().toString(36),
      displayName: trimmed,
      email: '',
      provider: 'password',
      balance: walletBalance,
      referralCount: 0,
      referralEarnings: 0,
      role: 'user',
      customerType: 'household'
    };

    setFirebaseUser(updatedUser);
    safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(updatedUser));

    if (auth.currentUser) {
      try {
        await updateProfile(auth.currentUser, { displayName: trimmed });
      } catch (err) {
        console.warn('Profile name sync with Firebase Auth:', err);
      }
    }

    setNameSaveSuccess(true);
    setTimeout(() => setNameSaveSuccess(false), 3000);
  };

  // Real Wallet Balance (Defaults to ₹0 for authentic project)
  const [walletBalance, setWalletBalance] = useState<number>(() => {
    try {
      const saved = safeLocalStorage.getItem('scrappay_real_wallet_balance');
      return saved ? Number(saved) : 0;
    } catch {
      return 0;
    }
  });

  // Real Wallet Transactions (Empty initially, populated by live pickups and withdrawals)
  const [transactions, setTransactions] = useState<WalletTransaction[]>(() => {
    try {
      const saved = safeLocalStorage.getItem('scrappay_real_transactions');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Pickups list (Empty initially for real project)
  const [pickups, setPickups] = useState<PickupBooking[]>(() => {
    try {
      const saved = safeLocalStorage.getItem('scrappay_pickups_v4');
      return saved ? JSON.parse(saved) : INITIAL_PICKUPS;
    } catch {
      return INITIAL_PICKUPS;
    }
  });

  // First-order 10% Extra Promo state (per account — removed once first order is placed)
  const [hasPlacedFirstOrder, setHasPlacedFirstOrder] = useState<boolean>(() => {
    try {
      const savedUser = safeLocalStorage.getItem('scrappay_auth_user_v4');
      if (savedUser) {
        const parsed = JSON.parse(savedUser);
        if (parsed.hasPlacedFirstOrder) return true;
        if (parsed.uid && safeLocalStorage.getItem(`scrappay_first_order_${parsed.uid}`) === '1') {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  });

  // Wallet Refer & Earn (₹10 Referral System) State
  const [referralCodeInput, setReferralCodeInput] = useState<string>(() => {
    try {
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const refParam = params.get('ref');
        if (refParam) return refParam.trim().toUpperCase();
      }
    } catch {
      // Ignore query parse error
    }
    return '';
  });
  const [referralFeedback, setReferralFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [referralCopied, setReferralCopied] = useState<'code' | 'link' | null>(null);
  const [isApplyingReferral, setIsApplyingReferral] = useState(false);

  const userReferralCode = React.useMemo(() => {
    if (firebaseUser?.referralCode) return firebaseUser.referralCode;
    return buildDeterministicReferralCode(firebaseUser?.displayName || 'USER', firebaseUser?.uid || '1000');
  }, [firebaseUser?.referralCode, firebaseUser?.displayName, firebaseUser?.uid]);

  // Determine orders belonging to the active account for first-order promo eligibility
  const accountOrders = React.useMemo(() => {
    if (!firebaseUser?.uid) return pickups;
    return pickups.filter((p) => !p.customerUid || p.customerUid === firebaseUser.uid);
  }, [pickups, firebaseUser?.uid]);

  const isFirstOrderPromoEligible = !hasPlacedFirstOrder && accountOrders.length === 0;

  const handleApplyReferralCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setReferralFeedback(null);

    if (!firebaseUser?.uid || !auth.currentUser || auth.currentUser.uid !== firebaseUser.uid) {
      setReferralFeedback({
        type: 'error',
        message:
          lang === 'hi'
            ? 'रेफरल कोड उपयोग करने के लिए कृपया अपने सत्यापित खाते से लॉगिन करें।'
            : 'Please sign in with a verified account to redeem a referral code.'
      });
      return;
    }

    if (firebaseUser.appliedReferralCode) {
      setReferralFeedback({
        type: 'error',
        message:
          lang === 'hi'
            ? `रेफरल कोड (${firebaseUser.appliedReferralCode}) इस खाते पर पहले ही उपयोग किया जा चुका है। प्रत्येक उपयोगकर्ता केवल एक बार रेफरल कोड उपयोग कर सकता है।`
            : `Referral code (${firebaseUser.appliedReferralCode}) has already been used on this account. Each account can redeem a referral code only once.`
      });
      return;
    }

    const code = referralCodeInput.trim().toUpperCase();
    if (!code || code.length < 4) {
      setReferralFeedback({
        type: 'error',
        message: lang === 'hi' ? 'कृपया एक मान्य रेफरल कोड दर्ज करें।' : 'Please enter a valid referral code.'
      });
      return;
    }
    if (code === userReferralCode) {
      setReferralFeedback({
        type: 'error',
        message: lang === 'hi' ? 'आप अपना स्वयं का रेफरल कोड उपयोग नहीं कर सकते।' : 'You cannot use your own referral code.'
      });
      return;
    }

    setIsApplyingReferral(true);
    try {
      const result = await redeemReferralCodeInFirestore(
        firebaseUser.uid,
        firebaseUser.displayName,
        code
      );
      setWalletBalance(result.redeemerNewBalance);
      setTransactions((prev) => [
        result.redeemerTx,
        ...prev.filter((t) => t.id !== result.redeemerTx.id)
      ]);
      const updatedUser: FirebaseUser = {
        ...firebaseUser,
        balance: result.redeemerNewBalance,
        referralCode: userReferralCode,
        appliedReferralCode: result.code
      };
      setFirebaseUser(updatedUser);
      safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(updatedUser));
      setReferralCodeInput('');
      setReferralFeedback({
        type: 'success',
        message:
          lang === 'hi'
            ? `बधाई हो! कोड ${result.code} लागू हो गया — ₹10 आपके वॉलेट में और ₹10 ${result.referrerName} के वॉलेट में क्रेडिट हो गए हैं।`
            : `Success! Code ${result.code} redeemed — ₹10 credited to your wallet and ₹10 credited to ${result.referrerName}!`
      });
    } catch (err: any) {
      const msg = err?.message || '';
      if (msg === 'ALREADY_USED') {
        setReferralFeedback({
          type: 'error',
          message:
            lang === 'hi'
              ? 'यह खाता पहले ही एक बार रेफरल कोड का उपयोग कर चुका है।'
              : 'This account has already redeemed a referral code once.'
        });
      } else if (msg === 'SELF_REFERRAL') {
        setReferralFeedback({
          type: 'error',
          message: lang === 'hi' ? 'आप अपना स्वयं का रेफरल कोड उपयोग नहीं कर सकते।' : 'You cannot redeem your own referral code.'
        });
      } else if (msg === 'INVALID_CODE' || msg === 'OWNER_NOT_FOUND') {
        setReferralFeedback({
          type: 'error',
          message:
            lang === 'hi'
              ? 'यह रेफरल कोड अमान्य है या मौजूद नहीं है। कृपया सही कोड जांचें।'
              : 'Referral code not found. Please check the code shared by an active ScrapPay member.'
        });
      } else if (msg === 'INVALID_CODE_FORMAT') {
        setReferralFeedback({
          type: 'error',
          message: lang === 'hi' ? 'रेफरल कोड का प्रारूप अमान्य है।' : 'Invalid referral code format.'
        });
      } else if (msg === 'AUTH_REQUIRED') {
        setReferralFeedback({
          type: 'error',
          message:
            lang === 'hi'
              ? 'कृपया सत्यापित खाते से लॉगिन करें।'
              : 'Please sign in with a verified account to apply a referral code.'
        });
      } else {
        setReferralFeedback({
          type: 'error',
          message:
            lang === 'hi'
              ? 'रेफरल कोड लागू करने में त्रुटि हुई। कृपया पुनः प्रयास करें।'
              : 'Could not redeem referral code right now. Please try again.'
        });
      }
    } finally {
      setIsApplyingReferral(false);
    }
  };

  const [pickupSubTab, setPickupSubTab] = useState<'Scheduled' | 'Completed' | 'Cancelled'>('Scheduled');
  const [bookingFeedback, setBookingFeedback] = useState<{ type: 'success' | 'info' | 'error'; message: string } | null>(null);
  const [cancellingPickupId, setCancellingPickupId] = useState<string | null>(null);
  const [cancelReasonDraft, setCancelReasonDraft] = useState<string>('Rescheduling requested');
  const [leaderboardTimeframe, setLeaderboardTimeframe] = useState<'month' | 'all'>('month');

  // Notifications, Inspections, Disputes, Bank Accounts & Withdrawals
  const [customerNotifs, setCustomerNotifs] = useState<InAppNotification[]>([]);
  const [isCustNotifOpen, setIsCustNotifOpen] = useState(false);
  const [fcmToast, setFcmToast] = useState<{ title: string; body: string } | null>(null);
  const [inspectionsByPickupId, setInspectionsByPickupId] = useState<Record<string, ScrapInspectionRecord[]>>({});
  const [confirmingPickupId, setConfirmingPickupId] = useState<string | null>(null);
  const [disputeTargetPickupId, setDisputeTargetPickupId] = useState<string | null>(null);
  const [disputeReasonInput, setDisputeReasonInput] = useState<string>('');
  const [disputeBusyId, setDisputeBusyId] = useState<string | null>(null);

  const [bankAccounts, setBankAccounts] = useState<BankAccountRecord[]>([]);
  const [isBankFormOpen, setIsBankFormOpen] = useState(false);
  const [bankHolderInput, setBankHolderInput] = useState('');
  const [bankAccNoInput, setBankAccNoInput] = useState('');
  const [bankConfirmAccNoInput, setBankConfirmAccNoInput] = useState('');
  const [bankIfscInput, setBankIfscInput] = useState('');
  const [bankNameInput, setBankNameInput] = useState('');
  const [bankSaving, setBankSaving] = useState(false);
  const [bankFeedback, setBankFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<WalletLedgerTransaction[]>([]);
  const [walletNotice, setWalletNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modals
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isBookingModalOpen, setIsBookingModalOpen] = useState(false);
  const [isHelpModalOpen, setIsHelpModalOpen] = useState(false);
  const [isWithdrawModalOpen, setIsWithdrawModalOpen] = useState(false);
  const [adminInviteLaunch] = useState<{
    openAdmin: boolean;
    openInviteTab: boolean;
    invitationId: string;
  }>(() => {
    if (typeof window === 'undefined') {
      return { openAdmin: false, openInviteTab: false, invitationId: '' };
    }
    const qs = new URLSearchParams(window.location.search);
    const adminFlag = qs.get('admin');
    const inviteFlag = qs.get('adminInvite');
    const invitationIdParam = (qs.get('invitationId') || '').trim();
    const openInviteTab = inviteFlag === '1' || inviteFlag === 'true' || Boolean(invitationIdParam);
    const openAdmin = adminFlag === '1' || adminFlag === 'true' || openInviteTab;
    return {
      openAdmin,
      openInviteTab,
      invitationId: invitationIdParam
    };
  });
  const [isAdminPortalOpen, setIsAdminPortalOpen] = useState<boolean>(adminInviteLaunch.openAdmin);
  const [verifiedAdmin, setVerifiedAdmin] = useState<AdminUserRecord | null>(null);
  const [emailApprovalParams, setEmailApprovalParams] = useState<{
    action: 'approve' | 'reject';
    requestId: string;
    token: string;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const qs = new URLSearchParams(window.location.search);
    const act = qs.get('adminEmailAction');
    const reqId = qs.get('requestId');
    const tok = qs.get('token');
    if ((act === 'approve' || act === 'reject') && reqId && tok) {
      return { action: act, requestId: reqId, token: tok };
    }
    return null;
  });
  const [siteConfig, setSiteConfig] = useState<FrontendSiteConfig>(DEFAULT_SITE_CONFIG);

  // Subscribe live Frontend Admin CMS configuration (announcements, promo headline, maintenance banner)
  useEffect(() => {
    return subscribeFrontendSiteConfig((cfg) => {
      setSiteConfig(cfg);
    });
  }, []);

  // Capture non-blocking frontend runtime error telemetry for Frontend Admin monitoring
  useEffect(() => {
    const onWindowError = (event: ErrorEvent) => {
      if (!auth.currentUser) return;
      void logFrontendTelemetry({
        route: activeTab,
        level: 'error',
        message: event.message || 'Unhandled frontend error'
      });
    };
    window.addEventListener('error', onWindowError);
    return () => window.removeEventListener('error', onWindowError);
  }, [activeTab]);

  // Dual-audience backend-synced rates (Customer / User vs Picker Boy)
  const [customerBackendRates, setCustomerBackendRates] = useState<ScrapRateConfig[]>(DEFAULT_CUSTOMER_RATES);
  const [pickerBackendRates, setPickerBackendRates] = useState<ScrapRateConfig[]>(DEFAULT_PICKER_RATES);

  useEffect(() => {
    const unsubRates = subscribeDualScrapRates(({ customerRates, pickerRates }) => {
      setCustomerBackendRates(customerRates);
      setPickerBackendRates(pickerRates);
    });
    return () => unsubRates();
  }, []);

  const customerDisplayRates = useMemo(
    () => mergeBackendRatesIntoCatalog(GOVT_OFFICIAL_RATES, customerBackendRates),
    [customerBackendRates]
  );
  const pickerDisplayRates = useMemo(
    () => mergeBackendRatesIntoCatalog(GOVT_OFFICIAL_RATES, pickerBackendRates),
    [pickerBackendRates]
  );
  const rates = customerDisplayRates;

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');

  // Booking Form State
  const [selectedItemId, setSelectedItemId] = useState('1');
  const [estimatedKg, setEstimatedKg] = useState('25');
  const [streetAddress, setStreetAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [bookingDate, setBookingDate] = useState('Today');
  const [bookingSlot, setBookingSlot] = useState('Morning (9:00 AM - 1:00 PM)');
  const [isFetchingGps, setIsFetchingGps] = useState(false);
  const [liveGpsCoords, setLiveGpsCoords] = useState<{ lat: number; lng: number } | null>(null);

  // Saved Addresses & Last-Used Default Address (Settings Address Manager)
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>(() => {
    try {
      const saved = safeLocalStorage.getItem('scrappay_saved_addresses_v1');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [lastUsedAddressId, setLastUsedAddressId] = useState<string | null>(() => {
    return safeLocalStorage.getItem('scrappay_last_address_id_v1');
  });

  // Add / Edit Address Form State in Settings
  const [isAddressFormOpen, setIsAddressFormOpen] = useState<boolean>(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addrMode, setAddrMode] = useState<'live' | 'manual' | null>(null);
  const [addrLabel, setAddrLabel] = useState<string>('Home');
  const [addrStreet, setAddrStreet] = useState<string>('');
  const [addrLandmark, setAddrLandmark] = useState<string>('');
  const [addrCity, setAddrCity] = useState<string>('');
  const [addrState, setAddrState] = useState<string>('Bihar');
  const [addrPincode, setAddrPincode] = useState<string>('');
  const [addrGpsCoords, setAddrGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [addrDetectedArea, setAddrDetectedArea] = useState<{ id: string; name: string } | null>(null);
  const [addrGpsError, setAddrGpsError] = useState<string | null>(null);
  const [addrFormError, setAddrFormError] = useState<string | null>(null);
  const [addrSaveSuccess, setAddrSaveSuccess] = useState<string | null>(null);

  const activeDefaultAddress =
    savedAddresses.find((a) => a.id === lastUsedAddressId) || savedAddresses[0] || null;

  // Keep streetAddress & liveGpsCoords synced with active default address
  useEffect(() => {
    if (activeDefaultAddress) {
      const formatted = [
        activeDefaultAddress.streetAddress,
        activeDefaultAddress.city,
        activeDefaultAddress.pincode
      ]
        .filter(Boolean)
        .join(', ');
      setStreetAddress(formatted);
      setLandmark(activeDefaultAddress.landmark || '');
      if (activeDefaultAddress.gpsCoordinates) {
        setLiveGpsCoords(activeDefaultAddress.gpsCoordinates);
      }
    }
  }, [activeDefaultAddress]);

  // Persist savedAddresses & lastUsedAddressId to localStorage and Firestore
  useEffect(() => {
    safeLocalStorage.setItem('scrappay_saved_addresses_v1', JSON.stringify(savedAddresses));
    if (lastUsedAddressId) {
      safeLocalStorage.setItem('scrappay_last_address_id_v1', lastUsedAddressId);
    } else {
      safeLocalStorage.removeItem('scrappay_last_address_id_v1');
    }
    if (firebaseUser?.uid) {
      saveUserAddressesToFirestore(firebaseUser.uid, savedAddresses, lastUsedAddressId);
    }
  }, [savedAddresses, lastUsedAddressId, firebaseUser?.uid]);

  // Live Location Auto-Tracking for active Live address (updates coordinates quietly when granted)
  useEffect(() => {
    if (!activeDefaultAddress || activeDefaultAddress.mode !== 'live') return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;

    let watchId: number | null = null;
    try {
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'geolocation' as PermissionName }).then((perm) => {
          if (perm.state === 'granted') {
            watchId = navigator.geolocation.watchPosition(
              (pos) => {
                const lat = Number(pos.coords.latitude.toFixed(6));
                const lng = Number(pos.coords.longitude.toFixed(6));
                setLiveGpsCoords({ lat, lng });
                setSavedAddresses((prev) =>
                  prev.map((a) =>
                    a.id === activeDefaultAddress.id
                      ? { ...a, gpsCoordinates: { lat, lng }, updatedAt: new Date().toISOString() }
                      : a
                  )
                );
              },
              () => {
                // Silent ignore on passive background watch
              },
              { enableHighAccuracy: true, maximumAge: 60000, timeout: 15000 }
            );
          }
        }).catch(() => {});
      }
    } catch {
      // Ignore permission query unsupported
    }

    return () => {
      if (watchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [activeDefaultAddress?.id, activeDefaultAddress?.mode]);

  const resetAddressForm = () => {
    setEditingAddressId(null);
    setAddrMode(null);
    setAddrLabel('Home');
    setAddrStreet('');
    setAddrLandmark('');
    setAddrCity('');
    setAddrState('Bihar');
    setAddrPincode('');
    setAddrGpsCoords(null);
    setAddrDetectedArea(null);
    setAddrGpsError(null);
    setAddrFormError(null);
  };

  const handleOpenAddAddressForm = () => {
    resetAddressForm();
    setIsAddressFormOpen(true);
  };

  const handleStartEditAddress = (addr: SavedAddress) => {
    setEditingAddressId(addr.id);
    setAddrMode(addr.mode);
    setAddrLabel(addr.label);
    setAddrStreet(addr.streetAddress);
    setAddrLandmark(addr.landmark || '');
    setAddrCity(addr.city);
    setAddrState(addr.state || 'Bihar');
    setAddrPincode(addr.pincode);
    setAddrGpsCoords(addr.gpsCoordinates || null);
    setAddrDetectedArea(addr.areaId && addr.areaName ? { id: addr.areaId, name: addr.areaName } : null);
    setAddrGpsError(null);
    setAddrFormError(null);
    setIsAddressFormOpen(true);
  };

  // Request Live Location access and capture GPS + reverse geocoded details for Settings Address Builder
  const handleCaptureLiveAddressLocation = (existingAddressIdToUpdate?: string) => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      setAddrGpsError(
        lang === 'hi'
          ? 'आपके ब्राउज़र में GPS लोकेशन समर्थित नहीं है। कृपया मैन्युअल लोकेशन विकल्प चुनें।'
          : 'Geolocation is not supported by your browser. Please choose Manual Location.'
      );
      return;
    }

    setIsFetchingGps(true);
    setAddrGpsError(null);
    setAddrFormError(null);

    const handlePositionSuccess = async (pos: GeolocationPosition) => {
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lng = Number(pos.coords.longitude.toFixed(6));
      const coords = { lat, lng };

      let resolvedArea: { id: string; name: string } | null = null;
      try {
        const areas = await getServiceAreas();
        const match = resolveHybridAreaSelection(coords, null, areas);
        if (match.detectedAreaId && match.detectedAreaName) {
          resolvedArea = { id: match.detectedAreaId, name: match.detectedAreaName };
        }
      } catch {
        // Ignore area fetch error
      }

      const applyGeocodedFields = (formatted: string, cityVal?: string, stateVal?: string, pinVal?: string) => {
        if (existingAddressIdToUpdate) {
          setSavedAddresses((prev) =>
            prev.map((a) =>
              a.id === existingAddressIdToUpdate
                ? {
                    ...a,
                    gpsCoordinates: coords,
                    streetAddress: formatted || a.streetAddress,
                    city: cityVal || a.city,
                    state: stateVal || a.state,
                    pincode: pinVal || a.pincode,
                    areaId: resolvedArea?.id || a.areaId,
                    areaName: resolvedArea?.name || a.areaName,
                    updatedAt: new Date().toISOString()
                  }
                : a
            )
          );
          setAddrSaveSuccess(
            lang === 'hi' ? 'लाइव लोकेशन अपडेट की गई!' : 'Live GPS location refreshed!'
          );
          setTimeout(() => setAddrSaveSuccess(null), 3500);
        } else {
          setAddrGpsCoords(coords);
          setAddrDetectedArea(resolvedArea);
          setLiveGpsCoords(coords);
          if (formatted && !addrStreet.trim()) setAddrStreet(formatted);
          if (cityVal && !addrCity.trim()) setAddrCity(cityVal);
          if (stateVal) setAddrState(stateVal);
          if (pinVal && !addrPincode.trim()) setAddrPincode(pinVal);
        }
        setIsFetchingGps(false);
      };

      if (typeof window !== 'undefined' && (window as any).google?.maps?.Geocoder) {
        try {
          const geocoder = new (window as any).google.maps.Geocoder();
          geocoder.geocode({ location: coords }, (results: any, status: any) => {
            if (status === 'OK' && results && results[0]) {
              const comp = results[0].address_components || [];
              const findComp = (type: string) =>
                comp.find((c: any) => c.types?.includes(type))?.long_name || '';
              const cityFound = findComp('locality') || findComp('administrative_area_level_2') || '';
              const stateFound = findComp('administrative_area_level_1') || '';
              const pinFound = findComp('postal_code') || '';
              applyGeocodedFields(results[0].formatted_address, cityFound, stateFound, pinFound);
            } else {
              applyGeocodedFields(`Live GPS (${lat}° N, ${lng}° E)`);
            }
          });
        } catch {
          applyGeocodedFields(`Live GPS (${lat}° N, ${lng}° E)`);
        }
      } else {
        applyGeocodedFields(`Live GPS (${lat}° N, ${lng}° E)`);
      }
    };

    const handlePositionError = async (err: GeolocationPositionError, isFallbackRetry: boolean) => {
      // Desktop Chrome often fails high-accuracy GPS (code 2/3); retry once with Wi-Fi/network accuracy
      if (!isFallbackRetry && (err.code === 2 || err.code === 3)) {
        requestPosition(false, true);
        return;
      }

      setIsFetchingGps(false);
      console.warn('Live GPS permission error:', err);

      const errMsgLower = (err.message || '').toLowerCase();
      const isPolicyBlocked =
        errMsgLower.includes('permissions policy') ||
        errMsgLower.includes('feature policy') ||
        errMsgLower.includes('not allowed in this document');

      if (isPolicyBlocked) {
        setAddrGpsError(
          lang === 'hi'
            ? 'यह एम्बेडेड प्रीव्यू विंडो लोकेशन पॉपअप ब्लॉक कर रही है। कृपया पेज रिफ्रेश करें या नीचे दिए लिंक से ऐप को नए Chrome टैब में खोलें।'
            : 'This embedded preview frame blocked the location prompt. Reload the preview or open the app in a new Chrome tab below so Chrome asks for Location permission.'
        );
        return;
      }

      let permState: PermissionState | 'unknown' = 'unknown';
      try {
        if (navigator.permissions?.query) {
          const status = await navigator.permissions.query({ name: 'geolocation' });
          permState = status.state;
        }
      } catch {
        // Ignore permissions query errors
      }

      if (err.code === 1 || permState === 'denied') {
        setAddrGpsError(
          lang === 'hi'
            ? 'Chrome में इस साइट के लिए लोकेशन ब्लॉक है। ऊपर URL बार में लॉक/ट्यून आइकन पर क्लिक करें → Location को "Allow" पर सेट करें → Retry दबाएं (या नए Chrome टैब में खोलें)।'
            : 'Chrome has Location blocked for this window. Click the lock/tune icon beside Chrome’s URL bar → set Location to "Allow" → click Retry (or open in a new Chrome tab below).'
        );
      } else {
        setAddrGpsError(
          lang === 'hi'
            ? 'GPS सिग्नल नहीं मिल सका। कृपया डिवाइस की Location सेवा चालू करें या मैन्युअल लोकेशन विकल्प चुनें।'
            : 'Could not read GPS signal. Please turn on device Location/Wi-Fi and retry, or choose Manual Location.'
        );
      }
    };

    const requestPosition = (highAccuracy: boolean, isFallbackRetry: boolean) => {
      navigator.geolocation.getCurrentPosition(
        handlePositionSuccess,
        (err) => {
          void handlePositionError(err, isFallbackRetry);
        },
        {
          enableHighAccuracy: highAccuracy,
          timeout: highAccuracy ? 10000 : 15000,
          maximumAge: highAccuracy ? 0 : 60000
        }
      );
    };

    requestPosition(true, false);
  };

  // Save new or edited address in Settings
  const handleSaveAddressFromSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddrFormError(null);

    if (!addrMode) {
      setAddrFormError(
        lang === 'hi'
          ? 'कृपया दोनों में से एक विकल्प चुनें: लाइव लोकेशन या मैन्युअल लोकेशन।'
          : 'Please choose one option: either Live Location or Manual Location.'
      );
      return;
    }

    if (addrMode === 'live' && !addrGpsCoords) {
      setAddrFormError(
        lang === 'hi'
          ? 'लाइव लोकेशन सहेजने के लिए कृपया पहले लोकेशन एक्सेस की अनुमति दें।'
          : 'Please grant location access and capture your Live GPS coordinates first.'
      );
      return;
    }

    if (addrMode === 'manual') {
      if (!addrStreet.trim()) {
        setAddrFormError(lang === 'hi' ? 'कृपया गली / मकान का पता दर्ज करें।' : 'Please enter Street Address.');
        return;
      }
      if (!addrCity.trim()) {
        setAddrFormError(lang === 'hi' ? 'कृपया शहर का नाम दर्ज करें।' : 'Please enter City.');
        return;
      }
      if (!addrPincode.trim() || addrPincode.trim().length < 6) {
        setAddrFormError(lang === 'hi' ? 'कृपया 6 अंकों का पिन कोड दर्ज करें।' : 'Please enter a valid 6-digit PIN Code.');
        return;
      }
    }

    const now = new Date().toISOString();
    const id = editingAddressId || `addr_${Date.now().toString(36)}`;
    const finalStreet =
      addrStreet.trim() ||
      (addrGpsCoords ? `Live GPS (${addrGpsCoords.lat}° N, ${addrGpsCoords.lng}° E)` : 'Current Live Location');

    let matchedAreaId = addrDetectedArea?.id;
    let matchedAreaName = addrDetectedArea?.name;

    if (addrMode === 'manual') {
      try {
        const areas = await getServiceAreas();
        const activeAreas = areas.filter((a) => a.active);
        const fullText = `${finalStreet} ${addrLandmark.trim()}`.toLowerCase();
        const cityLower = addrCity.trim().toLowerCase();
        const pinClean = addrPincode.trim();

        const byName = activeAreas.find((a) => {
          const areaNameLower = (a.areaName || '').trim().toLowerCase();
          const cityMatches = !cityLower || !a.city || a.city.toLowerCase() === cityLower;
          return areaNameLower.length > 0 && cityMatches && fullText.includes(areaNameLower);
        });
        if (byName) {
          matchedAreaId = byName.id;
          matchedAreaName = byName.areaName;
        } else if (pinClean) {
          const pinMatches = activeAreas.filter((a) => (a.pincode || '').trim() === pinClean);
          if (pinMatches.length === 1) {
            matchedAreaId = pinMatches[0].id;
            matchedAreaName = pinMatches[0].areaName;
          }
        }
      } catch {
        // Ignore area auto-match errors
      }
    }

    const newAddr: SavedAddress = {
      id,
      label: addrLabel.trim() || 'Home',
      mode: addrMode,
      streetAddress: finalStreet,
      landmark: addrLandmark.trim() || undefined,
      city: addrCity.trim() || (matchedAreaName || 'India'),
      state: addrState.trim() || 'Bihar',
      pincode: addrPincode.trim() || '',
      gpsCoordinates: addrMode === 'live' && addrGpsCoords ? addrGpsCoords : undefined,
      areaId: matchedAreaId,
      areaName: matchedAreaName,
      createdAt: editingAddressId
        ? savedAddresses.find((a) => a.id === editingAddressId)?.createdAt || now
        : now,
      updatedAt: now
    };

    if (editingAddressId) {
      setSavedAddresses((prev) => prev.map((a) => (a.id === editingAddressId ? newAddr : a)));
      setAddrSaveSuccess(lang === 'hi' ? 'पता सफलतापूर्वक अपडेट किया गया!' : 'Address updated successfully!');
    } else {
      setSavedAddresses((prev) => [newAddr, ...prev]);
      setLastUsedAddressId(newAddr.id);
      setAddrSaveSuccess(lang === 'hi' ? 'नया पता जोड़ा गया और डिफ़ॉल्ट के रूप में सेट किया गया!' : 'New address added and set as default!');
    }

    setIsAddressFormOpen(false);
    resetAddressForm();
    setTimeout(() => setAddrSaveSuccess(null), 4000);
  };

  const handleDeleteSavedAddress = (addressId: string) => {
    setSavedAddresses((prev) => {
      const next = prev.filter((a) => a.id !== addressId);
      if (lastUsedAddressId === addressId) {
        setLastUsedAddressId(next[0]?.id || null);
      }
      return next;
    });
  };

  // Sync Auth State Changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        if (roleAuthPendingRef.current) return;
        const customPhoto = safeLocalStorage.getItem('scrappay_custom_avatar');
        const existingStr = safeLocalStorage.getItem('scrappay_auth_user_v4');
        if (!existingStr) return;
        const existingData = JSON.parse(existingStr);

        const userObj: FirebaseUser = {
          uid: fbUser.uid,
          displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'User',
          email: fbUser.email || '',
          photoURL: customPhoto || fbUser.photoURL || undefined,
          provider: fbUser.providerData[0]?.providerId === 'google.com' ? 'google' : 'password',
          balance: walletBalance,
          referralCount: 0,
          referralEarnings: 0,
          role: existingData.role || activeRole || 'user',
          customerType: existingData.customerType || 'household',
          businessSize: existingData.businessSize || 'small',
          pickerVehicle: existingData.pickerVehicle || 'auto'
        };
        setFirebaseUser(userObj);
        safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(userObj));
        recordUserLoginToFirestore(userObj);
        if (userObj.role && userObj.role !== activeRole) {
          setActiveRole(userObj.role);
        }

        // Load user's saved profile stats, transactions, addresses, and pickups from Firestore
        try {
          const [remoteProfile, remotePickups, remoteTransactions] = await Promise.all([
            getUserProfileFromFirestore(fbUser.uid) as Promise<any>,
            getCustomerPickupsFromFirestore(fbUser.uid),
            getUserTransactionsFromFirestore(fbUser.uid)
          ]);

          const localFirstOrder = safeLocalStorage.getItem(`scrappay_first_order_${fbUser.uid}`) === '1';
          const remoteFirstOrder = Boolean(remoteProfile?.hasPlacedFirstOrder) || remotePickups.length > 0;
          const resolvedFirstOrder = localFirstOrder || remoteFirstOrder;
          setHasPlacedFirstOrder(resolvedFirstOrder);
          if (resolvedFirstOrder) {
            safeLocalStorage.setItem(`scrappay_first_order_${fbUser.uid}`, '1');
          }

          if (remoteProfile) {
            const remoteBalance = typeof remoteProfile.balance === 'number' ? remoteProfile.balance : walletBalance;
            if (typeof remoteProfile.balance === 'number') {
              setWalletBalance(remoteProfile.balance);
            }
            const mergedUser: FirebaseUser = {
              ...userObj,
              balance: remoteBalance,
              referralCount: typeof remoteProfile.referralCount === 'number' ? remoteProfile.referralCount : userObj.referralCount,
              referralEarnings: typeof remoteProfile.referralEarnings === 'number' ? remoteProfile.referralEarnings : userObj.referralEarnings,
              referralCode: remoteProfile.referralCode || userObj.referralCode,
              appliedReferralCode: remoteProfile.appliedReferralCode || userObj.appliedReferralCode,
              hasPlacedFirstOrder: resolvedFirstOrder
            };
            setFirebaseUser(mergedUser);
            safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(mergedUser));

            if (Array.isArray(remoteProfile.savedAddresses) && remoteProfile.savedAddresses.length > 0) {
              setSavedAddresses((prev) => (prev.length === 0 ? remoteProfile.savedAddresses : prev));
              if (remoteProfile.lastUsedAddressId) {
                setLastUsedAddressId((prev) => prev || remoteProfile.lastUsedAddressId);
              }
            }
          }

          if (remoteTransactions.length > 0) {
            setTransactions((prev) => {
              const merged = new Map<string, WalletTransaction>();
              remoteTransactions.forEach((t) => merged.set(t.id, t));
              prev.forEach((t) => {
                if (!merged.has(t.id)) merged.set(t.id, t);
              });
              return Array.from(merged.values());
            });
          }

          if (remotePickups.length > 0) {
            setPickups(remotePickups);
          }
        } catch {
          // Ignore remote profile/pickups fetch error
        }
      } else {
        // If there's an existing active local user that was created via email or demo, keep it active
        // Only clear if the session had explicitly signed out or was a live Google session
        const existingStr = safeLocalStorage.getItem('scrappay_auth_user_v4');
        if (existingStr) {
          try {
            const parsed = JSON.parse(existingStr);
            if (parsed.provider === 'google') {
              setFirebaseUser(null);
              safeLocalStorage.removeItem('scrappay_auth_user_v4');
            }
          } catch {
            // Ignore parse errors
          }
        }
      }
    });
    return () => unsubscribe();
  }, []);

  // Ensure authenticated user's referral code is registered and subscribe to real-time wallet, pickups, bank accounts, withdrawals & notifications
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;

    void ensureUserReferralCodeInFirestore(
      uid,
      firebaseUser.displayName,
      firebaseUser.referralCode
    );

    void registerFcmForUser(uid);

    const unsubWallet = subscribeUserWalletAndProfile(
      uid,
      (remoteData) => {
        if (typeof remoteData.balance === 'number') {
          setWalletBalance(remoteData.balance);
        }
        setFirebaseUser((prev) => {
          if (!prev || prev.uid !== uid) return prev;
          const nextBalance = typeof remoteData.balance === 'number' ? remoteData.balance : prev.balance;
          const nextRefCount = typeof remoteData.referralCount === 'number' ? remoteData.referralCount : prev.referralCount;
          const nextRefEarnings = typeof remoteData.referralEarnings === 'number' ? remoteData.referralEarnings : prev.referralEarnings;
          const nextRefCode = remoteData.referralCode || prev.referralCode;
          const nextAppliedCode = remoteData.appliedReferralCode || prev.appliedReferralCode;
          const nextFirstOrder = remoteData.hasPlacedFirstOrder ?? prev.hasPlacedFirstOrder;

          if (
            nextBalance === prev.balance &&
            nextRefCount === prev.referralCount &&
            nextRefEarnings === prev.referralEarnings &&
            nextRefCode === prev.referralCode &&
            nextAppliedCode === prev.appliedReferralCode &&
            nextFirstOrder === prev.hasPlacedFirstOrder
          ) {
            return prev;
          }

          const updated: FirebaseUser = {
            ...prev,
            balance: nextBalance,
            referralCount: nextRefCount,
            referralEarnings: nextRefEarnings,
            referralCode: nextRefCode,
            appliedReferralCode: nextAppliedCode,
            hasPlacedFirstOrder: nextFirstOrder
          };
          safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(updated));
          return updated;
        });
      },
      (remoteTxs) => {
        setTransactions(remoteTxs);
      }
    );

    const unsubPickups = subscribeCustomerPickups(uid, (remotePickups) => {
      setPickups(remotePickups);
    });

    const unsubBanks = subscribeCustomerBankAccounts(uid, (list) => {
      setBankAccounts(list);
    });

    const unsubWithdrawals = subscribeCustomerWithdrawals(uid, (list) => {
      setWithdrawals(list);
    });

    const unsubLedger = subscribeImmutableWalletLedger(uid, (list) => {
      setLedgerEntries(list);
    });

    const unsubNotifs = subscribeUserNotifications(uid, (list) => {
      setCustomerNotifs(list);
    });

    const unsubFcm = listenForegroundFcmMessages((msg) => {
      setFcmToast({ title: msg.title, body: msg.body });
      setTimeout(() => setFcmToast(null), 6500);
    });

    return () => {
      unsubWallet();
      unsubPickups();
      unsubBanks();
      unsubWithdrawals();
      unsubLedger();
      unsubNotifs();
      unsubFcm();
    };
  }, [firebaseUser?.uid]);

  // Load scrap inspection records (photos, actual weight, rate/kg) whenever pickups enter inspection/confirmation/completed/disputed states
  useEffect(() => {
    if (!firebaseUser?.uid || !auth.currentUser) return;
    const inspectable = pickups.filter((p) =>
      ['inspection_submitted', 'awaiting_customer_confirmation', 'completed', 'Completed', 'disputed'].includes(p.status)
    );
    if (inspectable.length === 0) return;

    let cancelled = false;
    Promise.all(
      inspectable.map(async (p) => {
        const recs = await getPickupInspectionRecords(p.id);
        return { id: p.id, recs };
      })
    ).then((results) => {
      if (cancelled) return;
      setInspectionsByPickupId((prev) => {
        const next = { ...prev };
        results.forEach((r) => {
          if (r.recs.length > 0) next[r.id] = r.recs;
        });
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [pickups, firebaseUser?.uid]);

  // Picker Portal Action Handlers (Never credit wallet balance on the client; backend dual-confirmation Cloud Function handles credits)
  const handlePickerUpdatePickup = (
    pickupId: string,
    newStatus: PickupBooking['status'],
    payout?: number,
    weighedItems?: any[],
    method?: 'online_upi' | 'wallet'
  ) => {
    setPickups(prev =>
      prev.map(p => {
        if (p.id === pickupId) {
          return {
            ...p,
            status: newStatus,
            totalPayout: payout !== undefined ? payout : p.totalPayout,
            weighedItems,
            payoutMethod: method || 'wallet'
          };
        }
        return p;
      })
    );

    updatePickupInFirestore(pickupId, {
      status: newStatus,
      totalPayout: payout
    });
  };

  const handleAddPickupToRoute = (newPickup: PickupBooking) => {
    setPickups(prev => [newPickup, ...prev]);
  };

  const handleUpdateVehicle = (v: PickerVehicle) => {
    if (firebaseUser) {
      const updated = { ...firebaseUser, pickerVehicle: v };
      setFirebaseUser(updated);
      safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(updated));
    }
  };

  // Persist wallet locally (Firestore writes happen explicitly on actions so stale 0 never overwrites remote balance)
  useEffect(() => {
    safeLocalStorage.setItem('scrappay_real_wallet_balance', String(walletBalance));
  }, [walletBalance]);

  useEffect(() => {
    safeLocalStorage.setItem('scrappay_real_transactions', JSON.stringify(transactions));
  }, [transactions]);

  useEffect(() => {
    safeLocalStorage.setItem('scrappay_pickups_v4', JSON.stringify(pickups));
  }, [pickups]);

  const strings = T[lang];

  const handleToggleLang = () => {
    setLang(prev => (prev === 'en' ? 'hi' : 'en'));
  };

  // Sign out using Firebase SDK
  const handleSignOut = async () => {
    try {
      await signOut(auth);
      setFirebaseUser(null);
      setPickups([]);
      setTransactions([]);
      setWalletBalance(0);
      setHasPlacedFirstOrder(false);
      setSavedAddresses([]);
      setLastUsedAddressId(null);
      setReferralCodeInput('');
      setReferralFeedback(null);
      setCustomerNotifs([]);
      setBankAccounts([]);
      setWithdrawals([]);
      setLedgerEntries([]);
      setInspectionsByPickupId({});
      safeLocalStorage.removeItem('scrappay_auth_user_v4');
      safeLocalStorage.removeItem('scrappay_active_role');
      safeLocalStorage.removeItem('scrappay_pickups_v4');
      safeLocalStorage.removeItem('scrappay_real_transactions');
      safeLocalStorage.removeItem('scrappay_real_wallet_balance');
      safeLocalStorage.removeItem('scrappay_saved_addresses_v1');
      safeLocalStorage.removeItem('scrappay_last_address_id_v1');
      setActiveRole('user');
      setActiveTab('dashboard');
      setIsAdminPortalOpen(false);
      setVerifiedAdmin(null);
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  // Profile Picture Upload Handler (Compresses to tiny 128x128 JPEG to never exceed quota)
  const handleProfilePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const compressedBase64 = await compressAndResizeAvatar(file);
      safeLocalStorage.setItem('scrappay_custom_avatar', compressedBase64);
      if (firebaseUser) {
        setFirebaseUser(prev => prev ? { ...prev, photoURL: compressedBase64 } : null);
      }
      setBookingFeedback({
        type: 'success',
        message: lang === 'hi' ? 'फ़ोटो सफलतापूर्वक अपडेट हो गई!' : 'Profile picture updated successfully!'
      });
      setTimeout(() => setBookingFeedback(null), 4000);
    } catch (err) {
      console.error('Failed to compress avatar:', err);
      setBookingFeedback({
        type: 'error',
        message: lang === 'hi' ? 'फ़ोटो लोड करने में त्रुटि हुई' : 'Failed to process image. Please try another image.'
      });
      setTimeout(() => setBookingFeedback(null), 4500);
    }
  };

  // Pickup actions: Cancel, Dual-Confirmation Wallet Credit, Dispute
  const handleConfirmCancelPickup = (id: string) => {
    const reasonText = cancelReasonDraft.trim() || 'Cancelled by customer';
    setPickups(prev =>
      prev.map(p => {
        if (p.id === id) {
          return {
            ...p,
            status: 'Cancelled',
            cancelledAt: 'Just Now',
            cancelReason: reasonText
          };
        }
        return p;
      })
    );
    updatePickupInFirestore(id, {
      status: 'Cancelled',
      cancelledAt: 'Just Now',
      cancelReason: reasonText
    });
    setCancellingPickupId(null);
    setCancelReasonDraft('Rescheduling requested');
    setPickupSubTab('Cancelled');
    setBookingFeedback({
      type: 'info',
      message: lang === 'hi' ? `पिकअप #${id} रद्द कर दिया गया।` : `Pickup #${id} has been cancelled.`
    });
    setTimeout(() => setBookingFeedback(null), 5000);
  };

  const handleCustomerConfirmCollection = async (pickupId: string) => {
    if (!firebaseUser?.uid || !auth.currentUser) {
      setBookingFeedback({
        type: 'error',
        message: lang === 'hi' ? 'कृपया पहले लॉगिन करें।' : 'Please sign in to confirm collection.'
      });
      return;
    }
    setConfirmingPickupId(pickupId);
    try {
      const res = await confirmCustomerCollectionAndCreditWallet(pickupId);
      setPickupSubTab('Completed');
      setBookingFeedback({
        type: 'success',
        message: res.alreadyCredited
          ? `Pickup #${pickupId} already confirmed & credited (₹${res.amountCredited}).`
          : lang === 'hi'
          ? `संग्रह सत्यापित! ₹${res.amountCredited} सुरक्षित रूप से आपके वॉलेट में क्रेडिट हो गए हैं।`
          : `Collection confirmed! ₹${res.amountCredited} has been credited to your wallet (Ref: ${res.transactionId}).`
      });
    } catch (err: any) {
      setBookingFeedback({
        type: 'error',
        message:
          err?.message ||
          'Could not credit wallet from backend service. Ensure Cloud Functions are deployed for trusted settlement.'
      });
    } finally {
      setConfirmingPickupId(null);
      setTimeout(() => setBookingFeedback(null), 8000);
    }
  };

  const handleReportCollectionProblem = async (pickupId: string) => {
    if (!disputeReasonInput.trim() || disputeReasonInput.trim().length < 5) {
      setBookingFeedback({
        type: 'error',
        message: lang === 'hi' ? 'कृपया समस्या का कम से कम 5 अक्षरों का विवरण दें।' : 'Please enter at least 5 characters describing the issue.'
      });
      return;
    }
    setDisputeBusyId(pickupId);
    try {
      await reportCustomerCollectionDispute(pickupId, disputeReasonInput.trim());
      setDisputeTargetPickupId(null);
      setDisputeReasonInput('');
      setBookingFeedback({
        type: 'info',
        message:
          lang === 'hi'
            ? `पिकअप #${pickupId} के लिए विवाद दर्ज किया गया है। एडमिन समीक्षा होने तक वॉलेट क्रेडिट रोक दिया गया है।`
            : `Problem reported for #${pickupId}. Pickup is marked disputed and Admin has been notified (wallet credit locked).`
      });
    } catch (err: any) {
      setBookingFeedback({
        type: 'error',
        message: err?.message || 'Could not submit dispute report.'
      });
    } finally {
      setDisputeBusyId(null);
      setTimeout(() => setBookingFeedback(null), 8000);
    }
  };

  const handleSaveBankAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBankFeedback(null);
    if (!firebaseUser?.uid || !auth.currentUser) {
      setBankFeedback({ type: 'error', message: 'Please sign in with a verified account to save bank details.' });
      return;
    }
    const validation = validateBankAccountInput({
      accountHolderName: bankHolderInput,
      accountNumber: bankAccNoInput,
      confirmAccountNumber: bankConfirmAccNoInput,
      ifscCode: bankIfscInput,
      bankName: bankNameInput
    });
    if (!validation.valid) {
      setBankFeedback({ type: 'error', message: validation.error || 'Invalid bank details.' });
      return;
    }

    setBankSaving(true);
    try {
      await saveCustomerBankAccount(firebaseUser.uid, {
        accountHolderName: bankHolderInput,
        accountNumber: bankAccNoInput,
        confirmAccountNumber: bankConfirmAccNoInput,
        ifscCode: bankIfscInput,
        bankName: bankNameInput
      });
      setBankHolderInput('');
      setBankAccNoInput('');
      setBankConfirmAccNoInput('');
      setBankIfscInput('');
      setBankNameInput('');
      setIsBankFormOpen(false);
      setBankFeedback({
        type: 'success',
        message: lang === 'hi' ? 'बैंक खाता सुरक्षित रूप से सहेजा गया!' : 'Bank account validated and saved securely!'
      });
      setTimeout(() => setBankFeedback(null), 5000);
    } catch (err: any) {
      setBankFeedback({ type: 'error', message: err?.message || 'Failed to save bank account.' });
    } finally {
      setBankSaving(false);
    }
  };

  const handleSubmitWithdrawal = async (amount: number, bankAccountId: string) => {
    const res = await submitWithdrawalRequest({
      amount,
      bankAccountId,
      availableBalance: walletBalance
    });
    setWalletBalance(res.newBalance);
    setIsWithdrawModalOpen(false);
    setWalletNotice({
      type: 'success',
      message: res.message || "Your withdrawal request has been submitted successfully. Scrap Pay's admin team will review and process your request."
    });
    setTimeout(() => setWalletNotice(null), 9000);
  };

  const handleCreateBooking = (e: React.FormEvent) => {
    e.preventDefault();
    const item = rates.find(r => r.id === selectedItemId);
    const kg = parseFloat(estimatedKg) || 15;
    const estPayout = (item ? item.rate : 32) * kg;

    const newBooking: PickupBooking = {
      id: `SP-${Math.floor(1000 + Math.random() * 9000)}`,
      items: `${lang === 'hi' ? item?.nameHi : item?.nameEn} (${kg} kg)`,
      estimatedWeight: `${kg} kg`,
      address: streetAddress,
      landmark,
      date: bookingDate,
      slot: bookingSlot,
      status: 'Scheduled',
      etaMinutes: 20,
      totalPayout: estPayout,
      customerName: firebaseUser?.displayName || (lang === 'hi' ? 'स्क्रैपपे ग्राहक' : 'Customer'),
      customerPhone: firebaseUser?.email || '',
      gpsCoordinates: liveGpsCoords || undefined,
      useGpsForPicker: Boolean(liveGpsCoords)
    };

    setPickups([newBooking, ...pickups]);
    savePickupToFirestore(newBooking, firebaseUser?.uid || 'guest');
    setIsBookingModalOpen(false);
    setPickupSubTab('Scheduled');
    setActiveTab('pickups');
  };

  // Filtered rates
  const filteredRates = rates.filter(r => {
    const matchCat = selectedCategory === 'All' || r.category === selectedCategory;
    const matchSearch =
      r.nameEn.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.nameHi.toLowerCase().includes(searchQuery.toLowerCase());
    return matchCat && matchSearch;
  });

  // Refresh customer pickups from Firestore when switching to dashboard/pickups tabs
  useEffect(() => {
    if (!firebaseUser?.uid || activeRole !== 'user') return;
    if (activeTab !== 'pickups' && activeTab !== 'dashboard') return;
    if (!auth.currentUser || auth.currentUser.uid !== firebaseUser.uid) return;

    let cancelled = false;
    getCustomerPickupsFromFirestore(firebaseUser.uid).then((remotePickups) => {
      if (cancelled || remotePickups.length === 0) return;
      setPickups((prev) => {
        const merged = new Map<string, PickupBooking>();
        remotePickups.forEach((p) => merged.set(p.id, p));
        prev.forEach((p) => {
          if (!merged.has(p.id)) merged.set(p.id, p);
        });
        return Array.from(merged.values()).sort((a, b) => {
          const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return tb - ta;
        });
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, firebaseUser?.uid, activeRole]);

  // Unified status category classifiers (handles both legacy & hybrid-assignment statuses)
  const isPickupCompletedStatus = (status?: string) =>
    status === 'Completed' || status === 'completed';
  const isPickupCancelledStatus = (status?: string) =>
    status === 'Cancelled' || status === 'cancelled';
  const isPickupScheduledStatus = (status?: string) =>
    !isPickupCompletedStatus(status) && !isPickupCancelledStatus(status);

  const getPickupStatusMeta = (p: PickupBooking) => {
    switch (p.status) {
      case 'assigned':
        return {
          label: lang === 'hi' ? 'पिकर बॉय असाइन' : 'Collector Assigned',
          badgeClass: 'bg-emerald-100 text-emerald-900 border border-emerald-300'
        };
      case 'accepted':
        return {
          label: lang === 'hi' ? 'पिकर ने स्वीकार किया (रास्ते में)' : 'Collector Accepted & En Route',
          badgeClass: 'bg-emerald-600 text-white border border-emerald-700'
        };
      case 'arrived':
      case 'Arrived':
        return {
          label: lang === 'hi' ? 'दरवाजे पर पहुंचे' : 'Picker Arrived at Doorstep',
          badgeClass: 'bg-amber-100 text-amber-900 border border-amber-300'
        };
      case 'inspection_submitted':
        return {
          label: lang === 'hi' ? 'स्क्रैप निरीक्षण सबमिट' : 'Inspection Submitted',
          badgeClass: 'bg-indigo-100 text-indigo-900 border border-indigo-300'
        };
      case 'awaiting_customer_confirmation':
        return {
          label: lang === 'hi' ? 'आपकी पुष्टि की प्रतीक्षा' : 'Awaiting Your Confirmation',
          badgeClass: 'bg-amber-500 text-slate-950 border border-amber-600'
        };
      case 'disputed':
        return {
          label: lang === 'hi' ? 'विवादित · एडमिन समीक्षा' : 'Disputed · Under Admin Review',
          badgeClass: 'bg-rose-100 text-rose-900 border border-rose-300'
        };
      case 'En Route':
        return {
          label: lang === 'hi' ? 'रास्ते में' : 'En Route',
          badgeClass: 'bg-indigo-100 text-indigo-900 border border-indigo-300'
        };
      case 'needs_area_review':
        return {
          label: lang === 'hi' ? 'एरिया समीक्षा जारी' : 'Area Dispatch Review',
          badgeClass: 'bg-amber-100 text-amber-900 border border-amber-300'
        };
      case 'reassignment_required':
      case 'rejected':
        return {
          label: lang === 'hi' ? 'पुनरावंटन प्रक्रिया में' : 'Reassigning Collector',
          badgeClass: 'bg-amber-100 text-amber-900 border border-amber-300'
        };
      case 'pending':
      case 'Scheduled':
        return {
          label: lang === 'hi' ? 'शेड्यूल्ड' : 'Scheduled',
          badgeClass: 'bg-emerald-100 text-emerald-900 border border-emerald-300'
        };
      case 'Completed':
      case 'completed':
        return {
          label: lang === 'hi' ? 'पूर्ण' : 'Completed',
          badgeClass: 'bg-blue-100 text-blue-900 border border-blue-300'
        };
      default:
        return {
          label: lang === 'hi' ? 'रद्द' : 'Cancelled',
          badgeClass: 'bg-rose-100 text-rose-900 border border-rose-300'
        };
    }
  };

  // Filtered pickups by current sub-tab
  const scheduledPickupsList = pickups.filter(p => isPickupScheduledStatus(p.status));
  const completedPickupsList = pickups.filter(p => isPickupCompletedStatus(p.status));
  const cancelledPickupsList = pickups.filter(p => isPickupCancelledStatus(p.status));
  const currentTabPickups =
    pickupSubTab === 'Scheduled'
      ? scheduledPickupsList
      : pickupSubTab === 'Completed'
      ? completedPickupsList
      : cancelledPickupsList;

  // Handle Super Admin single-use Gmail approval links directly
  if (emailApprovalParams) {
    return (
      <AdminEmailApprovalView
        action={emailApprovalParams.action}
        requestId={emailApprovalParams.requestId}
        token={emailApprovalParams.token}
        onDone={(openAdminPortal) => {
          if (typeof window !== 'undefined') {
            const url = new URL(window.location.href);
            url.searchParams.delete('adminEmailAction');
            url.searchParams.delete('requestId');
            url.searchParams.delete('token');
            window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          }
          setEmailApprovalParams(null);
          if (openAdminPortal) {
            setIsAdminPortalOpen(true);
          }
        }}
      />
    );
  }

  const clearAdminUrlParams = () => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.delete('admin');
    url.searchParams.delete('adminInvite');
    url.searchParams.delete('invitationId');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  };

  // If Admin Portal is opened (including via ?admin=1 / ?invitationId=...) or activeRole is 'admin',
  // render invite-only AdminAuthGate directly even before Customer/Picker RoleAuthPage.
  if (isAdminPortalOpen || activeRole === 'admin') {
    const isAdminSessionSynced =
      verifiedAdmin &&
      verifiedAdmin.status === 'active' &&
      auth.currentUser?.uid === verifiedAdmin.uid;

    if (!isAdminSessionSynced) {
      return (
        <AdminAuthGate
          initialGateMode={adminInviteLaunch.openInviteTab ? 'accept_invite' : 'login'}
          initialInvitationId={adminInviteLaunch.invitationId}
          onVerifiedAdmin={(adminRec) => {
            setVerifiedAdmin(adminRec);
            if (!firebaseUser && auth.currentUser) {
              const fb = auth.currentUser;
              const adminUserObj: FirebaseUser = {
                uid: fb.uid,
                displayName: adminRec.displayName || fb.displayName || fb.email?.split('@')[0] || 'Administrator',
                email: adminRec.email || fb.email || '',
                photoURL: fb.photoURL || undefined,
                provider: fb.providerData?.[0]?.providerId === 'google.com' ? 'google' : 'password',
                balance: 0,
                referralCount: 0,
                referralEarnings: 0,
                role: 'admin'
              };
              setFirebaseUser(adminUserObj);
              safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(adminUserObj));
            }
            if (typeof window !== 'undefined') {
              const url = new URL(window.location.href);
              url.searchParams.delete('adminInvite');
              url.searchParams.delete('invitationId');
              window.history.replaceState({}, '', url.pathname + url.search + url.hash);
            }
          }}
          onExitAdmin={() => {
            clearAdminUrlParams();
            setIsAdminPortalOpen(false);
            setVerifiedAdmin(null);
            if (activeRole === 'admin') setActiveRole('user');
          }}
        />
      );
    }

    return (
      <div className={`min-h-screen ${lang === 'hi' ? 'font-devanagari' : ''}`}>
        <AdminPortal
          lang={lang}
          currentUser={firebaseUser}
          verifiedAdmin={verifiedAdmin}
          onAdminProfileUpdate={(updated) => setVerifiedAdmin(updated)}
          onExitAdmin={() => {
            clearAdminUrlParams();
            setIsAdminPortalOpen(false);
            if (activeRole === 'admin') setActiveRole('user');
          }}
        />
      </div>
    );
  }

  // CRITICAL REQUIREMENT: Before sign up or logging in, the user can ONLY see the Login or Sign-up page, and NOTHING else.
  // After login, the user can see everything according to their role.
  if (!firebaseUser) {
    return (
      <RoleAuthPage
        lang={lang}
        onToggleLang={handleToggleLang}
        onOpenAdminGate={() => setIsAdminPortalOpen(true)}
        onAuthFlowPendingChange={(pending) => {
          roleAuthPendingRef.current = pending;
        }}
        onSuccess={(u) => {
          roleAuthPendingRef.current = false;
          setFirebaseUser(u);
          safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(u));
          if (u.role) {
            setActiveRole(u.role);
            safeLocalStorage.setItem('scrappay_active_role', u.role);
          }
        }}
        defaultRole={activeRole}
      />
    );
  }

  const handleUpdateFirebaseUser = (updatedData: Partial<FirebaseUser>) => {
    setFirebaseUser(prev => {
      if (!prev) return null;
      const updated = { ...prev, ...updatedData };
      safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(updated));
      return updated;
    });
  };

  // If activeRole is 'picker', render the dedicated Picker Boy / Field Logistics Interface
  if (activeRole === 'picker') {
    return (
      <div className={`min-h-screen ${lang === 'hi' ? 'font-devanagari' : ''}`}>
        <PickerPortal
          lang={lang}
          user={firebaseUser}
          pickups={pickups}
          rates={pickerDisplayRates}
          onUpdatePickupStatus={handlePickerUpdatePickup}
          onAddPickupToRoute={handleAddPickupToRoute}
          onUpdateVehicle={handleUpdateVehicle}
          onOpenHelpModal={() => setIsHelpModalOpen(true)}
          onSignOut={handleSignOut}
          onToggleLang={handleToggleLang}
          onUpdateUser={handleUpdateFirebaseUser}
        />
        {isHelpModalOpen && (
          <HelpModal lang={lang} onClose={() => setIsHelpModalOpen(false)} />
        )}
        {isAuthModalOpen && (
          <RoleAuthModal
            lang={lang}
            initialRole="picker"
            onClose={() => setIsAuthModalOpen(false)}
            onSuccess={(u) => {
              setFirebaseUser(u);
              safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(u));
              if (u.role) setActiveRole(u.role);
              setIsAuthModalOpen(false);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className={`min-h-screen bg-[#F8FAFC] text-slate-950 flex flex-col md:flex-row font-sans selection:bg-emerald-500 selection:text-white ${lang === 'hi' ? 'font-devanagari' : ''}`}>
      
      {/* ============================================================== */}
      {/* 1. LEFT SIDEBAR NAVIGATION (DESKTOP) */}
      {/* ============================================================== */}
      <aside className="hidden md:flex w-64 bg-white border-r border-slate-200/90 shrink-0 flex-col justify-between p-5 shadow-xs sticky top-0 h-screen overflow-y-auto">
        
        <div className="space-y-6">
          
          {/* Logo & Calligraphic Wordmark */}
          <div className="flex items-center gap-3 px-2 py-1">
            <img
              src={LOGO_IMAGE}
              alt="ScrapPay"
              className="w-10 h-10 rounded-xl object-contain border border-slate-200 p-0.5 bg-white shadow-2xs"
            />
            <CalligraphyLogo size="normal" />
          </div>

          {/* Navigation Links */}
          <nav className="space-y-1.5 text-sm font-bold">
            
            <button
              onClick={() => setActiveTab('dashboard')}
              className={`w-full flex items-center gap-3.5 px-4 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'dashboard'
                  ? 'bg-emerald-50 text-emerald-800 shadow-2xs font-extrabold border border-emerald-200/60'
                  : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100'
              }`}
            >
              <Home className="w-5 h-5 text-emerald-600" />
              <span>{strings.dashboard}</span>
            </button>

            <button
              onClick={() => setActiveTab('rates')}
              className={`w-full flex items-center gap-3.5 px-4 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'rates'
                  ? 'bg-emerald-50 text-emerald-800 shadow-2xs font-extrabold border border-emerald-200/60'
                  : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100'
              }`}
            >
              <Tag className="w-5 h-5 text-emerald-600" />
              <span>{strings.scrapRates}</span>
            </button>

            <button
              onClick={() => setActiveTab('pickups')}
              className={`w-full flex items-center gap-3.5 px-4 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'pickups'
                  ? 'bg-emerald-50 text-emerald-800 shadow-2xs font-extrabold border border-emerald-200/60'
                  : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100'
              }`}
            >
              <Truck className="w-5 h-5 text-emerald-600" />
              <span>{strings.myPickups}</span>
            </button>

            <button
              onClick={() => setActiveTab('wallet')}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'wallet'
                  ? 'bg-emerald-50 text-emerald-800 shadow-2xs font-extrabold border border-emerald-200/60'
                  : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100'
              }`}
            >
              <div className="flex items-center gap-3.5">
                <Wallet className="w-5 h-5 text-emerald-600" />
                <span>{strings.wallet}</span>
              </div>
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
            </button>

            <button
              onClick={() => setActiveTab('settings')}
              className={`w-full flex items-center gap-3.5 px-4 py-3 rounded-2xl transition-all cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-emerald-50 text-emerald-800 shadow-2xs font-extrabold border border-emerald-200/60'
                  : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100'
              }`}
            >
              <Settings className="w-5 h-5 text-emerald-600" />
              <span>{strings.settings}</span>
            </button>

            {/* Information & Legal Section */}
            <div className="pt-3 border-t border-slate-200/60 space-y-1">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-3 block">Information</span>
              <button
                onClick={() => setActiveTab('about')}
                className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'about' ? 'bg-emerald-50 text-emerald-900 font-black border border-emerald-200/50' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Info className="w-3.5 h-3.5 text-emerald-600" />
                <span>{strings.about}</span>
              </button>
              <button
                onClick={() => setActiveTab('terms')}
                className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'terms' ? 'bg-emerald-50 text-emerald-900 font-black border border-emerald-200/50' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <FileText className="w-3.5 h-3.5 text-emerald-600" />
                <span>{strings.terms}</span>
              </button>
              <button
                onClick={() => setActiveTab('privacy')}
                className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'privacy' ? 'bg-emerald-50 text-emerald-900 font-black border border-emerald-200/50' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Shield className="w-3.5 h-3.5 text-emerald-600" />
                <span>{strings.privacy}</span>
              </button>
            </div>

          </nav>

        </div>

        {/* Bottom Support & Auth */}
        <div className="pt-4 border-t border-slate-200/80 space-y-2">

          {/* Admin Dispatch Hub Launcher */}
          <button
            onClick={() => setIsAdminPortalOpen(true)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200 text-xs font-black transition-all cursor-pointer shadow-2xs"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-700" />
              <span>{lang === 'hi' ? 'प्रशासन व क्षेत्र हब' : 'Admin Dispatch Hub'}</span>
            </div>
            <span className="px-1.5 py-0.5 rounded-full text-[9px] bg-indigo-600 text-white font-mono uppercase">
              Jamui
            </span>
          </button>

          {firebaseUser ? (
            <button
              onClick={handleSignOut}
              className="w-full flex items-center gap-2.5 px-4 py-2.5 rounded-2xl text-rose-600 hover:bg-rose-50 font-bold text-sm transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>{strings.logOut}</span>
            </button>
          ) : (
            <button
              onClick={() => setIsAuthModalOpen(true)}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-xs transition-colors cursor-pointer"
            >
              <User className="w-4 h-4" />
              <span>{strings.loginBtn}</span>
            </button>
          )}
        </div>

      </aside>

      {/* ============================================================== */}
      {/* 2. MAIN VIEW AREA (MOBILE-RESPONSIVE + HIGH CONTRAST) */}
      {/* ============================================================== */}
      <main className="flex-1 flex flex-col min-w-0 pb-20 md:pb-8 overflow-y-auto">
        
        {/* Google Maps Demo Key Quota Reached Banner (if applicable) */}
        {isGmpQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}

        {/* Top Header Bar (Fully Mobile Compatible - Profile Never Gets Cut Off) */}
        <header className="bg-white border-b border-slate-200/90 px-2 sm:px-8 py-2.5 sm:py-3.5 flex items-center justify-between gap-1.5 sm:gap-3 sticky top-0 z-30 shadow-2xs overflow-x-clip">
          
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {/* Mobile Logo Brand - Full Unclipped SCRAPPAY Wordmark */}
            <div className="md:hidden flex items-center gap-1.5 shrink-0">
              <img src={LOGO_IMAGE} alt="ScrapPay" className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg object-contain shrink-0" />
              <CalligraphyLogo size="small" />
            </div>

            <div className="hidden md:block">
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-black font-display text-slate-950 tracking-tight">
                  {firebaseUser ? `${strings.hiUser} ${firebaseUser.displayName}` : strings.hiGuest}
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-900 border border-emerald-300">
                  {firebaseUser 
                    ? (firebaseUser.customerType === 'business'
                        ? `🏢 Business (${firebaseUser.businessSize ? firebaseUser.businessSize.toUpperCase() : 'SME'})`
                        : `🏠 Household Recycler`)
                    : strings.browsingMode}
                </span>
              </div>
              <p className="text-xs text-slate-600 font-medium mt-0.5">
                {strings.headerSubtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
            {/* Admin Hub Button */}
            <button
              onClick={() => setIsAdminPortalOpen(true)}
              className="flex items-center gap-1 px-2 py-1.5 sm:px-3 sm:py-1.5 rounded-full sm:rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-950 font-black text-xs shadow-2xs transition-all cursor-pointer shrink-0"
              title="Admin Service Area & Dispatch Management"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
              <span className="hidden sm:inline">{lang === 'hi' ? 'प्रशासन हब' : 'Admin'}</span>
            </button>

            {/* Customer Notification Bell */}
            {firebaseUser && (() => {
              const unreadCustCount = customerNotifs.filter((n) => !n.read).length;
              return (
                <button
                  type="button"
                  onClick={() => setIsCustNotifOpen(true)}
                  className="relative p-2 rounded-full sm:rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 transition-colors cursor-pointer shrink-0"
                  title="Notifications"
                  aria-label="Open Notifications"
                >
                  <Bell className="w-4 h-4" />
                  {unreadCustCount > 0 && (
                    <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center">
                      {unreadCustCount}
                    </span>
                  )}
                </button>
              );
            })()}

            {/* Wallet Quick Button (Next to Language button) */}
            <button
              onClick={() => setActiveTab('wallet')}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3.5 sm:py-1.5 rounded-full sm:rounded-xl border text-xs font-black shadow-2xs transition-all cursor-pointer shrink-0 ${
                activeTab === 'wallet'
                  ? 'bg-emerald-600 text-white border-emerald-700'
                  : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-900'
              }`}
              title={lang === 'hi' ? 'मेरा वॉलेट व रेफर कमाई' : 'My Wallet & Refer ₹10'}
              aria-label="Open Wallet"
            >
              <Wallet className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'wallet' ? 'text-white' : 'text-emerald-700'}`} />
              <span className="font-mono">₹{walletBalance}</span>
            </button>

            {/* Language Switch Button (compact icon badge on mobile) */}
            <button
              onClick={handleToggleLang}
              className="px-2 py-1.5 sm:px-3.5 sm:py-1.5 rounded-full sm:rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-black text-slate-900 transition-colors shadow-2xs flex items-center gap-1 cursor-pointer shrink-0"
              title="Switch Language"
            >
              <span className="text-xs">🌐</span>
              <span className="hidden sm:inline">{strings.langButton}</span>
            </button>

            {/* Profile Picture / Login Trigger - CIRCLE & SHRINK-0 (Protected from being cut off on mobile) */}
            {firebaseUser ? (
              <button
                onClick={() => setActiveTab('settings')}
                className="shrink-0 flex items-center justify-center p-0.5 rounded-full border-2 border-emerald-500 bg-white hover:bg-slate-50 cursor-pointer shadow-2xs w-8 h-8 sm:w-auto sm:px-2.5 sm:py-1"
                title={lang === 'hi' ? 'मेरी प्रोफ़ाइल व सेटिंग्स' : 'Profile & Settings'}
                aria-label="User Profile"
              >
                {firebaseUser.photoURL ? (
                  <img
                    src={firebaseUser.photoURL}
                    alt={firebaseUser.displayName}
                    className="w-7 h-7 sm:w-7 sm:h-7 rounded-full object-cover shrink-0"
                  />
                ) : (
                  <div className="w-7 h-7 sm:w-7 sm:h-7 rounded-full bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                    {firebaseUser.displayName.charAt(0).toUpperCase()}
                  </div>
                )}
                <span className="text-xs font-bold text-slate-900 hidden sm:inline ml-1.5">
                  {firebaseUser.displayName.split(' ')[0]}
                </span>
              </button>
            ) : (
              <button
                onClick={() => setIsAuthModalOpen(true)}
                className="px-2.5 py-1.5 sm:px-3.5 sm:py-1.5 rounded-full sm:rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-xs flex items-center gap-1 cursor-pointer shrink-0"
              >
                <User className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{strings.loginBtn}</span>
              </button>
            )}

          </div>

        </header>

        {/* Content Container */}
        <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-6xl w-full mx-auto">

          {/* Frontend Admin Controlled Maintenance Banner */}
          {siteConfig.maintenanceBannerEnabled && siteConfig.maintenanceMessage && (
            <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 text-amber-950 px-4 py-3 text-xs font-bold flex items-center gap-2.5 shadow-xs">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{siteConfig.maintenanceMessage}</span>
            </div>
          )}

          {/* Frontend Admin Controlled Announcement Banner */}
          {siteConfig.announcementEnabled &&
            (lang === 'hi' ? siteConfig.announcementTextHi || siteConfig.announcementTextEn : siteConfig.announcementTextEn) && (
              <div className="rounded-2xl border border-emerald-300 bg-emerald-50 text-emerald-950 px-4 py-3 text-xs font-bold flex items-center gap-2.5 shadow-xs">
                <Sparkles className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  {lang === 'hi'
                    ? siteConfig.announcementTextHi || siteConfig.announcementTextEn
                    : siteConfig.announcementTextEn}
                </span>
              </div>
            )}

          {fcmToast && (
            <div className="rounded-2xl border-2 border-indigo-400 bg-indigo-950 text-white px-4 py-3 text-xs flex items-center justify-between gap-3 shadow-lg">
              <div className="flex items-center gap-2.5">
                <Bell className="w-4 h-4 text-amber-400 shrink-0" />
                <div>
                  <div className="font-black">{fcmToast.title}</div>
                  <div className="text-indigo-200">{fcmToast.body}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFcmToast(null);
                  setActiveTab('pickups');
                }}
                className="px-3 py-1 rounded-xl bg-emerald-500 text-slate-950 font-black cursor-pointer shrink-0"
              >
                View
              </button>
            </div>
          )}

          {bookingFeedback && (
            <div
              className={`rounded-2xl border-2 px-4 py-3 text-xs font-bold flex items-center justify-between gap-3 shadow-sm ${
                bookingFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : bookingFeedback.type === 'error'
                  ? 'bg-rose-50 border-rose-300 text-rose-950'
                  : 'bg-amber-50 border-amber-300 text-amber-950'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{bookingFeedback.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setBookingFeedback(null)}
                className="text-slate-500 hover:text-slate-800 font-black cursor-pointer px-1.5"
              >
                ✕
              </button>
            </div>
          )}
          
          {/* ============================================================== */}
          {/* A. DASHBOARD TAB */}
          {/* ============================================================== */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              
              {/* Autonomous Continuous Loop Animation Banner */}
              <AutonomousExplainerBanner lang={lang} />

              {/* Row 1: Special Promo (First Order Only) & Pickup Scheduled */}
              <div className={`grid grid-cols-1 ${isFirstOrderPromoEligible ? 'lg:grid-cols-2' : ''} gap-5`}>
                
                {/* 1. First-Order Special Promo Banner — Removed automatically after account places 1st order */}
                {isFirstOrderPromoEligible && (
                  <TiltCard className="promo-ombre p-6 text-white shadow-lg flex items-center justify-between gap-4">
                    <div className="space-y-1 max-w-md">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-black bg-white/25 px-2.5 py-0.5 rounded-full text-white">
                          {strings.promoBadge}
                        </span>
                        <span className="text-xs font-bold text-yellow-200 uppercase tracking-wider">
                          {strings.promoTag}
                        </span>
                      </div>
                      <h2 className="text-lg sm:text-xl font-black font-display leading-snug">
                        {(lang === 'hi'
                          ? siteConfig.promoBannerHeadlineHi || strings.promoTitle
                          : siteConfig.promoBannerHeadlineEn || strings.promoTitle)}
                      </h2>
                      <p className="text-xs text-white/95 font-medium">
                        {strings.promoSub}
                      </p>
                    </div>

                    <button
                      onClick={() => setIsBookingModalOpen(true)}
                      className="px-5 py-2.5 rounded-2xl bg-white text-emerald-950 hover:bg-emerald-50 font-black text-xs shadow-md transition-all shrink-0 cursor-pointer"
                    >
                      {strings.claimBtn}
                    </button>
                  </TiltCard>
                )}

                {/* 2. Pickup Scheduled Status Card (Tilt Card) */}
                {(() => {
                  const latestActivePickup = scheduledPickupsList[0];
                  return (
                    <TiltCard className="pickup-card-gradient p-6 text-white shadow-lg flex items-center justify-between gap-4">
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-xs flex items-center justify-center text-white shrink-0">
                          <Truck className="w-6 h-6" />
                        </div>
                        <div className="min-w-0">
                          <span className="text-[10px] font-mono uppercase tracking-widest text-emerald-200 font-bold">
                            {latestActivePickup ? `#${latestActivePickup.id} · ${strings.pickupStatusTag}` : strings.pickupStatusTag}
                          </span>
                          <h3 className="text-lg font-black font-display mt-0.5 truncate">
                            {latestActivePickup
                              ? getPickupStatusMeta(latestActivePickup).label
                              : (lang === 'hi' ? 'कोई सक्रिय पिकअप नहीं' : 'No Active Pickup Scheduled')}
                          </h3>
                          <p className="text-xs text-emerald-100 font-medium truncate">
                            {latestActivePickup
                              ? `${latestActivePickup.address}${latestActivePickup.assignedPickerName ? ` · ${latestActivePickup.assignedPickerName}` : ''}`
                              : (lang === 'hi' ? 'अपना कबाड़ बेचने के लिए नया पिकअप बुक करें' : 'Schedule a doorstep pickup in 1 click')}
                          </p>
                        </div>
                      </div>

                      <button
                        onClick={() => latestActivePickup ? setActiveTab('pickups') : setIsBookingModalOpen(true)}
                        className="px-5 py-2.5 rounded-2xl bg-white text-slate-950 hover:bg-slate-100 font-black text-xs shadow-md transition-all shrink-0 cursor-pointer"
                      >
                        {latestActivePickup ? strings.trackBtn : (lang === 'hi' ? 'बुक करें' : 'Schedule')}
                      </button>
                    </TiltCard>
                  );
                })()}

              </div>

              {/* Row 2: Current Address & Today's Rates */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                
                {/* 3. Current Pickup Address */}
                <TiltCard className="bg-white border-2 border-slate-200/90 p-6 shadow-xs flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                      {activeDefaultAddress?.mode === 'live' ? (
                        <Navigation className="w-6 h-6" />
                      ) : (
                        <Home className="w-6 h-6" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs text-slate-500 font-bold uppercase tracking-wide">
                          {strings.currentAddressTitle}
                        </span>
                        {activeDefaultAddress && (
                          <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-100 text-emerald-800">
                            {activeDefaultAddress.label} · {activeDefaultAddress.mode === 'live' ? 'Live GPS' : 'Manual'}
                          </span>
                        )}
                      </div>
                      <span className="text-sm sm:text-base font-black text-slate-950 block mt-0.5 truncate">
                        {activeDefaultAddress
                          ? `${activeDefaultAddress.streetAddress}${activeDefaultAddress.city ? `, ${activeDefaultAddress.city}` : ''}${activeDefaultAddress.pincode ? ` (${activeDefaultAddress.pincode})` : ''}`
                          : (lang === 'hi' ? 'कोई पता नहीं जोड़ा गया — सेटिंग्स में जोड़ें' : 'No saved address yet — Add in Settings')}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={() => {
                      setActiveTab('settings');
                      if (savedAddresses.length === 0) {
                        handleOpenAddAddressForm();
                      }
                    }}
                    className="text-xs font-bold text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-xl hover:bg-emerald-100 border border-emerald-200 cursor-pointer shrink-0"
                  >
                    {activeDefaultAddress ? strings.changeBtn : (lang === 'hi' ? 'जोड़ें' : 'Add')}
                  </button>
                </TiltCard>

                {/* 4. Today's Scrap Rates Preview */}
                <TiltCard className="bg-white border-2 border-slate-200/90 p-6 shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-slate-950 font-black text-sm">
                      <Tag className="w-4 h-4 text-emerald-600" />
                      <span>{strings.todaysRatesTitle}</span>
                    </div>
                    <button
                      onClick={() => setActiveTab('rates')}
                      className="text-xs font-bold text-emerald-800 hover:underline cursor-pointer"
                    >
                      {strings.viewAll}
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5 pt-1">
                    {(['Iron', 'Paper', 'Plastic'] as const).map((previewCat) => {
                      const liveRate =
                        customerBackendRates.find((r) => r.category === previewCat)?.pricePerKg ??
                        (previewCat === 'Iron' ? 32 : previewCat === 'Paper' ? 15 : 24);
                      const label =
                        previewCat === 'Iron'
                          ? lang === 'hi'
                            ? 'लोहा (HMS)'
                            : 'Iron / Steel'
                          : previewCat === 'Paper'
                          ? lang === 'hi'
                            ? 'रद्दी अखबार'
                            : 'Newspaper'
                          : lang === 'hi'
                          ? 'पीईटी प्लास्टिक'
                          : 'PET Plastic';
                      return (
                        <div key={previewCat} className="p-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-center">
                          <span className="text-xs font-bold text-slate-800 block">{label}</span>
                          <span className="text-base font-black text-emerald-800 font-mono">₹{liveRate}/kg</span>
                        </div>
                      );
                    })}
                  </div>
                </TiltCard>

              </div>

              {/* Row 3: Got Scrap to Sell? & User Leaderboard Standing */}
              {(() => {
                const completedPickups = completedPickupsList;
                const userTotalKg = completedPickups.reduce((acc, p) => acc + (parseFloat(p.estimatedWeight) || 0), 0);
                const userTotalEarnings = completedPickups.reduce((acc, p) => acc + (p.totalPayout || 0), 0);
                const userCoins = Math.floor(userTotalEarnings / 10);

                return (
                  <>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                      {/* 5. Got Scrap to Sell? Card */}
                      <TiltCard className="bg-emerald-700 rounded-3xl p-6 text-white shadow-lg space-y-3 flex flex-col justify-between">
                        <div className="space-y-2">
                          <span className="text-[10px] font-black uppercase tracking-wider bg-white/20 px-3 py-1 rounded-full text-white inline-block">
                            {strings.doorstepService}
                          </span>
                          <h2 className="text-2xl font-black font-display">
                            {strings.gotScrapTitle}
                          </h2>
                          <p className="text-xs text-emerald-50 leading-relaxed font-medium">
                            {strings.gotScrapSub}
                          </p>
                        </div>

                        <button
                          onClick={() => setIsBookingModalOpen(true)}
                          className="w-full py-3.5 px-4 rounded-2xl bg-white text-emerald-950 hover:bg-emerald-50 font-black text-sm shadow-md transition-all text-center cursor-pointer"
                        >
                          {strings.requestPickupNow}
                        </button>
                      </TiltCard>

                      {/* 6. Green Recyclers Standing Card (In-Dashboard Summary) */}
                      <TiltCard className="bg-gradient-to-br from-emerald-800 via-teal-800 to-emerald-900 rounded-3xl p-6 text-white shadow-lg flex flex-col justify-between gap-4 border border-emerald-500/30">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3.5">
                            <div className="w-12 h-12 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center text-2xl shrink-0 shadow-md">
                              {userTotalKg > 0 ? '🌱' : '🏆'}
                            </div>
                            <div>
                              <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-200 font-bold block">
                                {strings.yourRankBanner}
                              </span>
                              <h3 className="text-lg font-black font-display mt-0.5">
                                {firebaseUser ? firebaseUser.displayName : 'Guest User'}
                              </h3>
                              <p className="text-xs text-emerald-100">
                                {userTotalKg > 0 ? 'Active Eco Contributor' : 'Ready to start recycling'}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 bg-white/10 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-white/20 shrink-0">
                            <div className="text-center">
                              <span className="text-[10px] text-white/80 block uppercase font-bold">Recycled</span>
                              <span className="text-base font-black font-mono">{userTotalKg} kg</span>
                            </div>
                            <div className="w-px h-7 bg-white/20"></div>
                            <div className="text-center">
                              <span className="text-[10px] text-amber-300 block uppercase font-bold">Coins</span>
                              <span className="text-base font-black font-mono text-amber-300">{userCoins}</span>
                            </div>
                          </div>
                        </div>

                        {userTotalKg === 0 ? (
                          <div className="bg-white/10 rounded-2xl p-3 border border-white/15 text-xs text-emerald-50 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                              <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
                              <span>Schedule and complete your first pickup to record your waste diversion impact.</span>
                            </div>
                            <button
                              onClick={() => setIsBookingModalOpen(true)}
                              className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black shrink-0 cursor-pointer"
                            >
                              Schedule
                            </button>
                          </div>
                        ) : (
                          <div className="bg-white/10 rounded-2xl p-3 border border-white/15 text-xs text-emerald-100 flex items-center gap-2">
                            <Trophy className="w-4 h-4 text-amber-300 shrink-0" />
                            <span>You have completed {completedPickups.length} certified eco-pickups!</span>
                          </div>
                        )}
                      </TiltCard>
                    </div>

                    {/* Embedded Green Recyclers Leaderboard Section (Real Verified Pickups Only) */}
                    {(() => {
                      const zoneMap = new Map<string, { name: string; totalKg: number; pickupCount: number }>();
                      completedPickupsList.forEach((p) => {
                        const zoneName =
                          p.finalAreaName ||
                          p.selectedAreaName ||
                          p.detectedAreaName ||
                          (p.address ? p.address.split(',')[0].trim() : '') ||
                          (lang === 'hi' ? 'स्थानीय क्षेत्र' : 'Local Zone');
                        const kg = parseFloat(p.estimatedWeight) || 0;
                        const existing = zoneMap.get(zoneName) || { name: zoneName, totalKg: 0, pickupCount: 0 };
                        existing.totalKg += kg;
                        existing.pickupCount += 1;
                        zoneMap.set(zoneName, existing);
                      });
                      const realZoneStats = Array.from(zoneMap.values()).sort((a, b) => b.totalKg - a.totalKg);

                      return (
                        <div className="bg-white border-2 border-slate-200/90 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                                <Trophy className="w-5 h-5" />
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <h3 className="text-base sm:text-lg font-black font-display text-slate-950">
                                    {strings.leaderboardTitle}
                                  </h3>
                                  <span className="text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                                    {strings.leaderboardSub}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-500">
                                  {strings.leaderboardPageSub}
                                </p>
                              </div>
                            </div>
                          </div>

                          {realZoneStats.length === 0 ? (
                            <div className="p-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 text-center space-y-1.5">
                              <p className="text-sm font-black text-slate-800">
                                {lang === 'hi' ? 'अभी तक कोई पूर्ण पिकअप डेटा नहीं है' : 'No completed recycling data yet'}
                              </p>
                              <p className="text-xs text-slate-500">
                                {lang === 'hi'
                                  ? 'जैसे-जैसे सत्यापित डोरस्टेप पिकअप पूरे होते हैं, वास्तविक क्षेत्र रैंकिंग यहाँ दिखाई देती है।'
                                  : 'Live locality rankings populate automatically as verified doorstep pickups are completed.'}
                              </p>
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              {realZoneStats.map((zone, idx) => (
                                <div
                                  key={zone.name}
                                  className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3 hover:border-emerald-300 transition-all"
                                >
                                  <div className="flex items-center gap-3">
                                    <div className={`w-8 h-8 rounded-xl font-black text-xs flex items-center justify-center shrink-0 ${
                                      idx === 0 ? 'bg-amber-400 text-slate-950 shadow-sm' :
                                      idx === 1 ? 'bg-slate-300 text-slate-900' :
                                      idx === 2 ? 'bg-amber-700 text-white' :
                                      'bg-emerald-100 text-emerald-900'
                                    }`}>
                                      #{idx + 1}
                                    </div>

                                    <div>
                                      <h4 className="text-xs sm:text-sm font-black text-slate-950">{zone.name}</h4>
                                      <p className="text-[11px] text-slate-500 mt-0.5 font-medium">
                                        {zone.pickupCount} {lang === 'hi' ? 'सत्यापित पिकअप' : 'verified pickup(s)'}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="text-right shrink-0">
                                    <span className="text-xs sm:text-sm font-black font-mono text-emerald-800 block">
                                      {zone.totalKg.toFixed(1)} kg
                                    </span>
                                    <span className="text-[10px] text-slate-400 font-bold block">
                                      {lang === 'hi' ? 'रीसायकल वजन' : 'verified diverted'}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </>
                );
              })()}

            </div>
          )}

          {/* ============================================================== */}
          {/* C. OFFICIAL SCRAP RATES PAGE (GOVERNMENT BENCHMARKS) */}
          {/* ============================================================== */}
          {activeTab === 'rates' && (
            <div className="space-y-6">
              
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-2xl font-black font-display text-slate-950">{strings.ratesPageTitle}</h2>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
                      {lang === 'hi' ? 'ग्राहक लाइव बैकएंड दरें' : 'Live Customer Backend Rates'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 font-medium">{strings.ratesPageSubtitle}</p>
                </div>

                <button
                  onClick={() => setIsBookingModalOpen(true)}
                  className="px-6 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-md shadow-emerald-600/30 transition-all cursor-pointer"
                >
                  {strings.schedulePickupPlus}
                </button>
              </div>

              {/* Search Bar */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-4 top-3.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={strings.searchPlaceholder}
                  className="w-full pl-11 pr-4 py-3 rounded-2xl border-2 border-slate-200 bg-white text-xs font-semibold focus:border-emerald-600 focus:outline-none shadow-xs"
                />
              </div>

              {/* Category Filter Pills */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs font-bold">
                {['All', 'Normal Recyclables', 'Large Appliances', 'Small Appliances', 'IT/E-Waste', 'Vehicle Scrap'].map(cat => (
                  <button
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-4 py-2 rounded-xl whitespace-nowrap transition-all cursor-pointer ${
                      selectedCategory === cat
                        ? 'bg-emerald-600 text-white shadow-xs font-black'
                        : 'bg-white border-2 border-slate-200 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    {cat === 'All' ? strings.allCategory : cat}
                  </button>
                ))}
              </div>

              {/* Rates Grid with 3D Tilt */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredRates.map(item => (
                  <TiltCard
                    key={item.id}
                    className="bg-white border-2 border-slate-200/90 p-5 shadow-xs flex items-center justify-between hover:border-emerald-500"
                  >
                    <div className="flex items-center gap-3.5">
                      <span className="text-3xl select-none">{item.icon}</span>
                      <div>
                        <h3 className="text-sm font-black text-slate-950">
                          {lang === 'hi' ? item.nameHi : item.nameEn}
                        </h3>
                        <span className="text-[10px] text-slate-500 block">{item.govtBenchmark}</span>
                      </div>
                    </div>

                    <div className="text-right">
                      <span className="text-base font-black font-mono text-emerald-800">
                        ₹{item.rate}
                      </span>
                      <span className="text-xs text-slate-500 font-bold block">/{item.unit}</span>
                    </div>
                  </TiltCard>
                ))}
              </div>

            </div>
          )}

          {/* ============================================================== */}
          {/* D. PICKUPS TAB (WORKING SCHEDULED, COMPLETED & CANCELLED) */}
          {/* ============================================================== */}
          {activeTab === 'pickups' && (
            <div className="space-y-6 max-w-3xl mx-auto">
              
              <div className="text-center">
                <h2 className="text-2xl font-black font-display text-slate-950">{strings.pickupsPageTitle}</h2>
              </div>

              {/* Fully Working Segmented Tabs: Scheduled, Completed, Cancelled */}
              <div className="grid grid-cols-3 gap-2 p-1.5 bg-slate-200/80 rounded-2xl text-xs font-bold">
                <button
                  onClick={() => setPickupSubTab('Scheduled')}
                  className={`py-2.5 rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    pickupSubTab === 'Scheduled' ? 'bg-white text-emerald-950 shadow-xs font-black' : 'text-slate-700'
                  }`}
                >
                  <Truck className="w-4 h-4 text-emerald-600" />
                  <span>{strings.tabScheduled} ({scheduledPickupsList.length})</span>
                </button>

                <button
                  onClick={() => setPickupSubTab('Completed')}
                  className={`py-2.5 rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    pickupSubTab === 'Completed' ? 'bg-white text-emerald-950 shadow-xs font-black' : 'text-slate-700'
                  }`}
                >
                  <Package className="w-4 h-4 text-emerald-600" />
                  <span>{strings.tabCompleted} ({completedPickupsList.length})</span>
                </button>

                <button
                  onClick={() => setPickupSubTab('Cancelled')}
                  className={`py-2.5 rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    pickupSubTab === 'Cancelled' ? 'bg-white text-rose-950 shadow-xs font-black' : 'text-slate-700'
                  }`}
                >
                  <span>🗑️</span>
                  <span>{strings.tabCancelled} ({cancelledPickupsList.length})</span>
                </button>
              </div>

              {/* Schedule Another Pickup Button */}
              <button
                onClick={() => setIsBookingModalOpen(true)}
                className="w-full py-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-md shadow-emerald-600/30 transition-all cursor-pointer"
              >
                {strings.scheduleAnotherPickup}
              </button>

              {/* Active Tab's Pickups List */}
              <div className="space-y-4">
                {currentTabPickups.length === 0 ? (
                  <div className="bg-white rounded-3xl border-2 border-dashed border-slate-300 p-8 text-center space-y-2">
                    <div className="text-3xl">📭</div>
                    <h4 className="text-base font-bold text-slate-900">
                      {pickupSubTab === 'Scheduled' ? strings.noScheduledPickups : pickupSubTab === 'Completed' ? strings.noCompletedPickups : strings.noCancelledPickups}
                    </h4>
                    <p className="text-xs text-slate-500">
                      {pickupSubTab === 'Scheduled' ? strings.noScheduledPickupsSub : 'Pickup history reflects here.'}
                    </p>
                  </div>
                ) : (
                  currentTabPickups.map(p => {
                    const statusMeta = getPickupStatusMeta(p);
                    const isScheduledActive = isPickupScheduledStatus(p.status);
                    const isCancellingThis = cancellingPickupId === p.id;
                    const inspections = inspectionsByPickupId[p.id] || [];
                    const latestInsp = inspections[0] || null;
                    const needsCustomerReview =
                      p.status === 'inspection_submitted' || p.status === 'awaiting_customer_confirmation';
                    const isDisputingThis = disputeTargetPickupId === p.id;
                    return (
                      <TiltCard key={p.id} className="bg-white border-2 border-slate-200/90 p-5 shadow-xs space-y-3">
                        <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                          <span className="text-xs font-mono font-black text-slate-950">#{p.id}</span>
                          <span className={`text-xs font-black px-2.5 py-0.5 rounded-full ${statusMeta.badgeClass}`}>
                            {statusMeta.label}
                          </span>
                        </div>

                        <div className="flex items-center justify-between">
                          <h4 className="text-sm font-black text-slate-950">{p.items}</h4>
                          <span className="text-base font-mono font-black text-emerald-800">₹{p.totalPayout || 0}</span>
                        </div>

                        <div className="text-xs text-slate-600 space-y-1">
                          <p>📍 {p.address}{p.landmark ? `, ${p.landmark}` : ''}</p>
                          <p>🕒 {p.date} · {p.slot}</p>
                          {(p.finalAreaName || p.selectedAreaName) && (
                            <p className="text-indigo-700 font-bold">
                              🗺️ {lang === 'hi' ? 'सर्विस एरिया' : 'Service Area'}: {p.finalAreaName || p.selectedAreaName}
                            </p>
                          )}
                          {p.assignedPickerName && (
                            <p className="text-emerald-800 font-bold">
                              🛵 {lang === 'hi' ? 'पिकर बॉय' : 'Assigned Collector'}: {p.assignedPickerName}
                              {p.assignedPickerCode ? ` (${p.assignedPickerCode})` : ''}
                            </p>
                          )}
                          {p.arrivedAt && (
                            <p className="text-amber-700 font-bold">
                              📌 Arrived at {new Date(p.arrivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </p>
                          )}
                          {p.completedAt && <p className="text-emerald-700 font-bold">✓ Settled &amp; Credited ({p.completedAt})</p>}
                          {p.disputeReason && (
                            <p className="text-rose-700 font-bold bg-rose-50 px-2.5 py-1.5 rounded-xl border border-rose-200">
                              ⚠️ Dispute Reported: {p.disputeReason} (Wallet credit paused until admin resolution)
                            </p>
                          )}
                          {p.cancelReason && <p className="text-rose-600 font-bold">Reason: {p.cancelReason}</p>}
                        </div>

                        {/* Scrap Inspection Review Card (Photos, Verified Weight, Admin Rate/kg, Payout) */}
                        {latestInsp && (
                          <div className="p-3.5 rounded-2xl bg-indigo-50/80 border border-indigo-200 space-y-2.5 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-black text-indigo-950 uppercase text-[11px] flex items-center gap-1.5">
                                <ImageIcon className="w-3.5 h-3.5 text-indigo-700" />
                                <span>Scrap Inspection Details</span>
                              </span>
                              <span className="font-mono font-black text-emerald-800 text-sm">
                                ₹{latestInsp.calculatedTotal}
                              </span>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                              <div className="bg-white p-2 rounded-xl border border-indigo-100">
                                <span className="text-slate-400 block">Category</span>
                                <span className="font-black text-slate-900">{latestInsp.category}</span>
                              </div>
                              <div className="bg-white p-2 rounded-xl border border-indigo-100">
                                <span className="text-slate-400 block">Actual Weight</span>
                                <span className="font-black text-slate-900 font-mono">{latestInsp.actualWeightKg} kg</span>
                              </div>
                              <div className="bg-white p-2 rounded-xl border border-indigo-100">
                                <span className="text-slate-400 block">Approved Rate</span>
                                <span className="font-black text-slate-900 font-mono">₹{latestInsp.approvedRatePerKg}/kg</span>
                              </div>
                              <div className="bg-white p-2 rounded-xl border border-indigo-100">
                                <span className="text-slate-400 block">Condition</span>
                                <span className="font-black text-slate-900">{latestInsp.condition}</span>
                              </div>
                            </div>

                            {latestInsp.notes && (
                              <p className="text-[11px] text-slate-700 italic">Note: &quot;{latestInsp.notes}&quot;</p>
                            )}

                            {latestInsp.photoUrls && latestInsp.photoUrls.length > 0 && (
                              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                                {latestInsp.photoUrls.map((url, idx) => (
                                  <a
                                    key={idx}
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="w-16 h-16 rounded-xl overflow-hidden border border-indigo-200 shrink-0 block"
                                    title="View uploaded scrap photo"
                                  >
                                    <img
                                      src={url}
                                      alt={`Scrap photo ${idx + 1}`}
                                      className="w-full h-full object-cover"
                                    />
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Customer Prompt when Picker clicked SCRAP COLLECTED */}
                        {p.status === 'awaiting_customer_confirmation' && (
                          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-950">
                            🔔 Your scrap has been collected! Please review and confirm the collection details above to credit ₹{p.totalPayout || latestInsp?.calculatedTotal || 0} to your wallet.
                          </div>
                        )}

                        {/* Inline Report a Problem Form */}
                        {isDisputingThis && (
                          <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 space-y-2 text-xs">
                            <label className="block font-black text-rose-900">
                              Report a Problem (incorrect weight, amount, missing scrap, etc.):
                            </label>
                            <textarea
                              rows={2}
                              value={disputeReasonInput}
                              onChange={(e) => setDisputeReasonInput(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-rose-300 bg-white font-semibold text-slate-900"
                              placeholder="Describe the weight/price/item discrepancy..."
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={disputeBusyId === p.id}
                                onClick={() => handleReportCollectionProblem(p.id)}
                                className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black cursor-pointer disabled:opacity-60"
                              >
                                {disputeBusyId === p.id ? 'Submitting...' : 'Submit Dispute Report'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDisputeTargetPickupId(null);
                                  setDisputeReasonInput('');
                                }}
                                className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Inline Cancel Reason Box */}
                        {isCancellingThis && (
                          <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 space-y-2 text-xs">
                            <label className="block font-black text-rose-900">
                              {lang === 'hi' ? 'रद्द करने का कारण दर्ज करें:' : 'Reason for cancelling pickup:'}
                            </label>
                            <input
                              type="text"
                              value={cancelReasonDraft}
                              onChange={(e) => setCancelReasonDraft(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-rose-300 bg-white font-bold text-slate-900"
                              placeholder={lang === 'hi' ? 'जैसे: समय बदलना है' : 'e.g. Rescheduling requested'}
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleConfirmCancelPickup(p.id)}
                                className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black cursor-pointer"
                              >
                                {lang === 'hi' ? 'रद्द की पुष्टि करें' : 'Confirm Cancel'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setCancellingPickupId(null)}
                                className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold cursor-pointer"
                              >
                                {lang === 'hi' ? 'वापस जाएं' : 'Keep Pickup'}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Working Actions */}
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                          {needsCustomerReview && !isDisputingThis && (
                            <>
                              <button
                                type="button"
                                disabled={confirmingPickupId === p.id}
                                onClick={() => handleCustomerConfirmCollection(p.id)}
                                className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs cursor-pointer shadow-xs disabled:opacity-60"
                              >
                                {confirmingPickupId === p.id
                                  ? 'Crediting Wallet...'
                                  : `✓ CONFIRM COLLECTION (₹${p.totalPayout || latestInsp?.calculatedTotal || 0})`}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDisputeTargetPickupId(p.id);
                                  setDisputeReasonInput('');
                                }}
                                className="px-3.5 py-2.5 rounded-xl border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 font-black text-xs cursor-pointer flex items-center gap-1"
                              >
                                <ShieldAlert className="w-3.5 h-3.5" />
                                <span>REPORT A PROBLEM</span>
                              </button>
                            </>
                          )}

                          {isScheduledActive && !needsCustomerReview && p.status !== 'disputed' && !isCancellingThis && (
                            <>
                              <div className="flex-1 text-[11px] font-bold text-slate-500">
                                {p.status === 'accepted'
                                  ? 'Collector is navigating to your pickup address.'
                                  : p.status === 'arrived' || p.status === 'Arrived'
                                  ? 'Collector arrived — scrap photography & inspection in progress.'
                                  : 'Waiting for assigned Picker Boy acceptance & arrival.'}
                              </div>
                              {!['accepted', 'arrived', 'Arrived'].includes(p.status) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCancellingPickupId(p.id);
                                    setCancelReasonDraft('Rescheduling requested');
                                  }}
                                  className="px-4 py-2 rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50 font-bold text-xs cursor-pointer"
                                >
                                  {strings.cancelPickupAction}
                                </button>
                              )}
                            </>
                          )}

                          {isPickupCancelledStatus(p.status) && (
                            <button
                              type="button"
                              onClick={() => setIsBookingModalOpen(true)}
                              className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer"
                            >
                              {strings.reScheduleAction}
                            </button>
                          )}
                        </div>
                      </TiltCard>
                    );
                  })
                )}
              </div>

            </div>
          )}

          {/* ============================================================== */}
          {/* E. WALLET TAB (BALANCE, BANK ACCOUNTS, WITHDRAWALS & LEDGER)   */}
          {/* ============================================================== */}
          {activeTab === 'wallet' && (() => {
            const totalEarnedLifetime =
              ledgerEntries.length > 0
                ? ledgerEntries.filter((t) => t.type === 'credit').reduce((acc, t) => acc + t.amount, 0)
                : transactions.filter((t) => t.type === 'credit').reduce((acc, t) => acc + t.amount, 0);
            const pendingWithdrawals = withdrawals.filter(
              (w) => w.status === 'pending_admin_review' || w.status === 'approved'
            );
            const referralShareLink = `https://scrappay.com/?ref=${encodeURIComponent(userReferralCode)}`;
            const whatsappShareHref = `https://api.whatsapp.com/send?text=${encodeURIComponent(
              lang === 'hi'
                ? `ScrapPay पर मेरा रेफरल कोड ${userReferralCode} उपयोग करें — हम दोनों को वॉलेट में ₹10 बोनस मिलेगा (एक बार प्रति खाता): ${referralShareLink}`
                : `Use my ScrapPay referral code ${userReferralCode} in Wallet — BOTH of us get ₹10 bonus! (Once per account): ${referralShareLink}`
            )}`;

            return (
              <div className="space-y-6 max-w-3xl mx-auto">
                
                <div className="text-center">
                  <h2 className="text-2xl font-black font-display text-slate-950">{strings.walletPageTitle}</h2>
                </div>

                {walletNotice && (
                  <div
                    className={`rounded-2xl border-2 px-4 py-3 text-xs font-bold flex items-center justify-between gap-2 ${
                      walletNotice.type === 'success'
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                        : 'bg-rose-50 border-rose-300 text-rose-950'
                    }`}
                  >
                    <span>{walletNotice.message}</span>
                    <button
                      type="button"
                      onClick={() => setWalletNotice(null)}
                      className="font-black px-1 cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* Solid Green Card */}
                <div className="bg-emerald-700 rounded-3xl p-6 sm:p-8 text-white shadow-xl space-y-5 border border-emerald-600">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <span className="text-xs text-emerald-200 font-bold uppercase tracking-wider block">
                        Available Balance
                      </span>
                      <div className="text-4xl sm:text-5xl font-black font-mono tracking-tight mt-1">
                        ₹ {walletBalance}
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-emerald-200 font-bold uppercase tracking-wider block">
                        Pending Payouts
                      </span>
                      <span className="text-lg font-black font-mono text-amber-200">
                        ₹ {pendingWithdrawals.reduce((sum, w) => sum + w.amount, 0)}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={() => setIsWithdrawModalOpen(true)}
                    className="w-full py-3.5 rounded-2xl bg-white text-emerald-950 font-black text-sm shadow-md hover:bg-emerald-50 transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Banknote className="w-4 h-4 text-emerald-700" />
                    <span>WITHDRAW MONEY</span>
                  </button>
                </div>

                {/* 3 Metric Cards */}
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="bg-white rounded-3xl border-2 border-slate-200 p-4 shadow-xs">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Available</span>
                    <span className="text-lg font-black font-mono text-slate-950 block mt-1">₹ {walletBalance}</span>
                  </div>
                  <div className="bg-white rounded-3xl border-2 border-slate-200 p-4 shadow-xs">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Pending Review</span>
                    <span className="text-lg font-black font-mono text-amber-700 block mt-1">{pendingWithdrawals.length}</span>
                  </div>
                  <div className="bg-white rounded-3xl border-2 border-slate-200 p-4 shadow-xs">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Total Earnings</span>
                    <span className="text-lg font-black font-mono text-emerald-700 block mt-1">₹ {totalEarnedLifetime}</span>
                  </div>
                </div>

                {/* PART 7: SECURE BANK ACCOUNT DETAILS */}
                <div className="bg-white rounded-3xl border-2 border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-800 flex items-center justify-center shrink-0">
                        <Building className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-sm font-black text-slate-950">Bank Account Details (Private)</h3>
                        <p className="text-[11px] text-slate-500">
                          Private &amp; masked — never exposed to Picker Boys or public profiles.
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setIsBankFormOpen((v) => !v);
                        setBankFeedback(null);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs cursor-pointer shrink-0"
                    >
                      {isBankFormOpen ? 'Close Form' : '+ Add Bank Account'}
                    </button>
                  </div>

                  {bankFeedback && (
                    <div
                      className={`p-3 rounded-2xl text-xs font-bold border ${
                        bankFeedback.type === 'success'
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      {bankFeedback.message}
                    </div>
                  )}

                  {isBankFormOpen && (
                    <form onSubmit={handleSaveBankAccount} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-bold text-slate-700 uppercase mb-1">Account Holder Name *</label>
                          <input
                            type="text"
                            required
                            value={bankHolderInput}
                            onChange={(e) => setBankHolderInput(e.target.value)}
                            placeholder="As per bank passbook"
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 uppercase mb-1">Bank Name (Optional)</label>
                          <input
                            type="text"
                            value={bankNameInput}
                            onChange={(e) => setBankNameInput(e.target.value)}
                            placeholder="e.g. State Bank of India, HDFC"
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-bold text-slate-700 uppercase mb-1">Bank Account Number *</label>
                          <input
                            type="text"
                            required
                            inputMode="numeric"
                            value={bankAccNoInput}
                            onChange={(e) => setBankAccNoInput(e.target.value.replace(/\D/g, ''))}
                            placeholder="9 to 18 digits"
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono font-bold text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 uppercase mb-1">Confirm Account Number *</label>
                          <input
                            type="text"
                            required
                            inputMode="numeric"
                            value={bankConfirmAccNoInput}
                            onChange={(e) => setBankConfirmAccNoInput(e.target.value.replace(/\D/g, ''))}
                            placeholder="Re-enter account number"
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono font-bold text-slate-900"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block font-bold text-slate-700 uppercase mb-1">IFSC Code *</label>
                        <input
                          type="text"
                          required
                          maxLength={11}
                          value={bankIfscInput}
                          onChange={(e) => setBankIfscInput(e.target.value.toUpperCase())}
                          placeholder="e.g. SBIN0001234"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono font-bold text-slate-900 uppercase"
                        />
                      </div>

                      <p className="text-[10px] text-slate-500">
                        🔒 Scrap Pay never asks for or stores ATM PINs, OTPs, CVVs, or banking passwords.
                      </p>

                      <button
                        type="submit"
                        disabled={bankSaving}
                        className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer disabled:opacity-60"
                      >
                        {bankSaving ? 'Validating & Saving...' : 'Validate & Save Bank Account'}
                      </button>
                    </form>
                  )}

                  {bankAccounts.length === 0 ? (
                    <div className="p-4 rounded-2xl border border-dashed border-slate-300 text-center text-xs text-slate-500">
                      No bank accounts added yet. Add your bank account to submit withdrawal requests.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {bankAccounts.map((acct) => (
                        <div
                          key={acct.id}
                          className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs"
                        >
                          <div>
                            <div className="font-black text-slate-900">
                              {acct.bankName || 'Bank Account'} · <span className="font-mono">{acct.maskedAccountNumber}</span>
                            </div>
                            <div className="text-[11px] text-slate-600">
                              Holder: {acct.accountHolderName} · IFSC: <span className="font-mono">{acct.ifscCode}</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => firebaseUser?.uid && void deleteCustomerBankAccount(firebaseUser.uid, acct.id)}
                            className="p-2 rounded-xl text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Remove saved bank account"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* PART 6 & 8: PENDING WITHDRAWALS & WITHDRAWAL HISTORY */}
                {withdrawals.length > 0 && (
                  <div className="bg-white rounded-3xl border-2 border-slate-200 p-5 sm:p-6 shadow-xs space-y-3">
                    <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                      Withdrawal Requests &amp; Payout History ({withdrawals.length})
                    </h3>
                    <div className="space-y-2.5">
                      {withdrawals.map((w) => (
                        <div key={w.id} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-black text-slate-950">#{w.id}</span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                  w.status === 'paid'
                                    ? 'bg-emerald-100 text-emerald-900'
                                    : w.status === 'rejected'
                                    ? 'bg-rose-100 text-rose-900'
                                    : w.status === 'approved'
                                    ? 'bg-indigo-100 text-indigo-900'
                                    : 'bg-amber-100 text-amber-900'
                                }`}
                              >
                                {w.status.replace(/_/g, ' ')}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600">
                              {w.accountHolderName} · {w.maskedAccountNumber} · IFSC {w.ifscCode}
                            </div>
                            {w.payoutReference && (
                              <div className="text-[11px] font-bold text-emerald-700 font-mono">
                                UTR / Ref: {w.payoutReference}
                              </div>
                            )}
                            {w.rejectionReason && (
                              <div className="text-[11px] font-bold text-rose-700">
                                Rejection Reason: {w.rejectionReason} (Funds restored to wallet)
                              </div>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-mono font-black text-base text-slate-950 block">₹{w.amount}</span>
                            <span className="text-[10px] text-slate-400">
                              {w.requestedAt ? new Date(w.requestedAt).toLocaleString() : ''}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Integrated ₹10 Refer & Earn System inside Wallet Page */}
                <div className="bg-white rounded-3xl border-2 border-emerald-200 p-5 sm:p-6 shadow-xs space-y-5">
                  <div className="bg-emerald-50 rounded-2xl p-4 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                        <Gift className="w-5 h-5" />
                      </div>
                      <div>
                        <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">
                          {strings.referPageTitle}
                        </span>
                        <h3 className="text-sm sm:text-base font-black text-emerald-950">
                          {strings.referBannerText}
                        </h3>
                      </div>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-emerald-700 text-white font-mono font-black text-xs self-start sm:self-center shrink-0">
                      +₹10 / {lang === 'hi' ? 'रेफरल' : 'Referral'}
                    </span>
                  </div>

                  {/* Referral Stats Row */}
                  <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider block">
                        {strings.totalInvites}
                      </span>
                      <span className="text-xl font-black font-mono text-slate-950 mt-0.5 block">
                        {firebaseUser?.referralCount || 0} {strings.friends}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200">
                      <span className="text-[10px] font-black text-emerald-700 uppercase tracking-wider block">
                        {strings.totalEarned}
                      </span>
                      <span className="text-xl font-black font-mono text-emerald-800 mt-0.5 block">
                        ₹{firebaseUser?.referralEarnings || 0}
                      </span>
                    </div>
                  </div>

                  {/* Unique Referral Code & Share Actions */}
                  <div className="space-y-3">
                    <span className="text-xs text-slate-600 font-bold block">
                      {strings.uniqueCodeTitle}
                    </span>

                    <div className="p-3.5 rounded-2xl border-2 border-dashed border-emerald-500 bg-emerald-50/50 flex items-center justify-between text-sm sm:text-base font-black font-mono tracking-wider text-emerald-950">
                      <span>{userReferralCode}</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(userReferralCode);
                          setReferralCopied('code');
                          setTimeout(() => setReferralCopied(null), 2500);
                        }}
                        className="px-2.5 py-1.5 hover:bg-emerald-100 rounded-lg text-emerald-800 text-xs font-sans font-black flex items-center gap-1 cursor-pointer"
                      >
                        {referralCopied === 'code' ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
                        <span>{referralCopied === 'code' ? (lang === 'hi' ? 'कॉपी हुआ' : 'Copied') : (lang === 'hi' ? 'कोड कॉपी' : 'Copy')}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <a
                        href={whatsappShareHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Share2 className="w-4 h-4" />
                        <span>{strings.shareWhatsApp}</span>
                      </a>

                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(referralShareLink);
                          setReferralCopied('link');
                          setTimeout(() => setReferralCopied(null), 2500);
                        }}
                        className="py-3 px-4 rounded-2xl border-2 border-slate-200 hover:bg-slate-50 text-slate-900 font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {referralCopied === 'link' ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
                        <span>
                          {referralCopied === 'link'
                            ? (lang === 'hi' ? 'लिंक कॉपी हुआ!' : 'Link Copied!')
                            : strings.copyReferralLink}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Apply Friend's Referral Code (Once Per Account — Credits ₹10 to Both) */}
                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-black text-slate-900 uppercase tracking-wider block">
                        {lang === 'hi' ? 'रेफरल कोड लागू करें (केवल 1 बार · दोनों को ₹10)' : 'Apply Referral Code (Once per account · ₹10 to Both)'}
                      </label>
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                        {lang === 'hi' ? 'प्रति खाता 1 बार उपयोग' : '1-Time Use Only'}
                      </span>
                    </div>

                    {firebaseUser?.appliedReferralCode ? (
                      <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>
                          {lang === 'hi'
                            ? `कोड ${firebaseUser.appliedReferralCode} पहले ही उपयोग हो चुका है · ₹10 बोनस दोनों पक्षों को क्रेडिट किया गया।`
                            : `Code ${firebaseUser.appliedReferralCode} already redeemed (1-time limit used) · ₹10 credited to both you and code owner.`}
                        </span>
                      </div>
                    ) : (
                      <form onSubmit={handleApplyReferralCode} className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={referralCodeInput}
                          disabled={isApplyingReferral}
                          onChange={(e) => setReferralCodeInput(e.target.value.toUpperCase())}
                          placeholder={lang === 'hi' ? 'रेफरल कोड दर्ज करें' : 'Enter referral code'}
                          className="flex-1 px-4 py-2.5 rounded-2xl border-2 border-slate-200 bg-slate-50 focus:bg-white focus:border-emerald-600 focus:outline-none text-xs font-mono font-bold uppercase text-slate-900 disabled:opacity-60"
                        />
                        <button
                          type="submit"
                          disabled={isApplyingReferral}
                          className="px-5 py-2.5 rounded-2xl bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs shadow-xs cursor-pointer shrink-0 disabled:opacity-60"
                        >
                          {isApplyingReferral
                            ? (lang === 'hi' ? 'सत्यापित हो रहा है...' : 'Redeeming...')
                            : (lang === 'hi' ? 'लागू करें व ₹10 पाएं' : 'Apply Code (₹10 Both)')}
                        </button>
                      </form>
                    )}

                    {referralFeedback && (
                      <div
                        className={`p-3 rounded-2xl text-xs font-bold border ${
                          referralFeedback.type === 'success'
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                            : 'bg-rose-50 border-rose-200 text-rose-800'
                        }`}
                      >
                        {referralFeedback.message}
                      </div>
                    )}
                  </div>

                  {/* How It Works (₹10) */}
                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    <h4 className="text-xs font-black text-slate-950 uppercase tracking-wider">
                      {strings.howItWorks}
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs font-bold text-slate-800">
                      <div className="p-3 rounded-2xl bg-blue-50/70 border border-blue-100 flex items-start gap-2.5">
                        <Share2 className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                        <span>{strings.step1Text}</span>
                      </div>
                      <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-100 flex items-start gap-2.5">
                        <UserPlus className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <span>{strings.step2Text}</span>
                      </div>
                      <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-100 flex items-start gap-2.5">
                        <Wallet className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                        <span>{strings.step3Text}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Immutable Transaction History Ledger */}
                <div className="space-y-3 pt-2">
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    <span>{strings.transactionHistory} (Immutable Ledger)</span>
                  </h3>

                  {ledgerEntries.length === 0 && transactions.length === 0 ? (
                    <div className="bg-white rounded-3xl border-2 border-dashed border-slate-300 p-8 text-center space-y-2 shadow-2xs">
                      <div className="text-3xl">🧾</div>
                      <h4 className="text-sm font-bold text-slate-800">{strings.noTransactionsYet}</h4>
                      <p className="text-xs text-slate-500 max-w-sm mx-auto">{strings.noTransactionsSub}</p>
                    </div>
                  ) : (
                    <div className="bg-white rounded-3xl border-2 border-slate-200 p-5 space-y-3 shadow-xs">
                      {(ledgerEntries.length > 0 ? ledgerEntries : transactions).map((t: any) => (
                        <div key={t.id} className="flex items-center justify-between pb-2.5 border-b border-slate-100 last:border-b-0 last:pb-0 text-xs">
                          <div>
                            <span className="font-bold text-slate-900 block">
                              {t.title}
                              {t.pickupId ? ` · #${t.pickupId}` : ''}
                            </span>
                            <span className="text-[10px] text-slate-400">
                              {(t.date || (t.createdAt ? new Date(t.createdAt).toLocaleString() : ''))} · {t.subtitle}
                            </span>
                          </div>
                          <span className={`font-mono font-black text-sm ${t.type === 'credit' ? 'text-emerald-700' : 'text-rose-600'}`}>
                            {t.type === 'credit' ? '+' : '-'} ₹{t.amount}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

              </div>
            );
          })()}

          {/* ============================================================== */}
          {/* G. SETTINGS TAB WITH CUSTOM DEVICE PHOTO UPLOAD */}
          {/* ============================================================== */}
          {activeTab === 'settings' && (
            <div className="space-y-6 max-w-3xl mx-auto">
              
              {/* Profile Card Header */}
              {firebaseUser ? (
                <div className="bg-white rounded-3xl border-2 border-slate-200 p-6 sm:p-8 text-center space-y-3 shadow-xs">
                  {/* Profile Photo with Camera Overlay */}
                  <div className="relative w-24 h-24 mx-auto group">
                    {firebaseUser.photoURL ? (
                      <img
                        src={firebaseUser.photoURL}
                        alt={firebaseUser.displayName}
                        className="w-24 h-24 rounded-full object-cover border-4 border-emerald-500 shadow-md"
                      />
                    ) : (
                      <div className="w-24 h-24 rounded-full bg-emerald-600 text-white font-black text-3xl flex items-center justify-center shadow-md">
                        {firebaseUser.displayName.charAt(0).toUpperCase()}
                      </div>
                    )}

                    {/* Device upload label overlay */}
                    <label
                      htmlFor="profile-device-upload"
                      className="absolute inset-0 rounded-full bg-black/40 text-white flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                      title={strings.uploadFromDevice}
                    >
                      <Camera className="w-6 h-6" />
                      <span className="text-[9px] font-bold mt-1">Upload</span>
                    </label>

                    <input
                      id="profile-device-upload"
                      type="file"
                      accept="image/*"
                      onChange={handleProfilePhotoUpload}
                      className="hidden"
                    />
                  </div>

                  {/* Upload Button for Mobile users */}
                  <div>
                    <label
                      htmlFor="profile-device-upload"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-300 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{strings.changeProfilePhoto}</span>
                    </label>
                  </div>

                  <div className="w-full max-w-sm mx-auto space-y-3 pt-1">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-extrabold text-slate-500 uppercase tracking-wider text-left">
                        {lang === 'hi' ? 'प्रोफ़ाइल नाम (अपना नाम दर्ज करें)' : 'Profile Name (Enter Your Name)'}
                      </label>
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1">
                          <User className="w-4 h-4 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={profileNameInput}
                            onChange={(e) => setProfileNameInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveProfileName(profileNameInput);
                              }
                            }}
                            placeholder={lang === 'hi' ? 'अपना नाम दर्ज करें' : 'Enter your name'}
                            className="w-full pl-9 pr-3 py-2 rounded-xl border-2 border-slate-200 focus:border-emerald-600 focus:outline-none text-sm font-bold text-slate-900 bg-white"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSaveProfileName(profileNameInput)}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-xs transition-all cursor-pointer flex items-center gap-1 shrink-0"
                          title="Save updated name"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{lang === 'hi' ? 'सहेजें' : 'Save'}</span>
                        </button>
                      </div>
                    </div>

                    {nameSaveSuccess && (
                      <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center justify-center gap-1.5 animate-in fade-in duration-200">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <span>{lang === 'hi' ? 'नाम सफलतापूर्वक सहेजा गया!' : 'Name updated successfully!'}</span>
                      </div>
                    )}

                    <div className="text-center pt-1">
                      <p className="text-xs text-slate-500 font-medium">
                        {firebaseUser.email}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="bg-white rounded-3xl border-2 border-slate-200 p-6 sm:p-8 text-center space-y-4 shadow-xs">
                  <div className="w-20 h-20 rounded-full bg-slate-100 text-slate-400 font-bold text-2xl flex items-center justify-center mx-auto border-2 border-dashed border-slate-300">
                    <User className="w-8 h-8 text-slate-400" />
                  </div>
                  <div className="max-w-xs mx-auto space-y-2">
                    <label className="block text-xs font-extrabold text-slate-600 uppercase tracking-wider text-left">
                      {lang === 'hi' ? 'अपना नाम दर्ज करें' : 'Enter Your Name'}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={profileNameInput}
                        onChange={(e) => setProfileNameInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveProfileName(profileNameInput);
                          }
                        }}
                        placeholder={lang === 'hi' ? 'अपना पूरा नाम दर्ज करें' : 'Enter your full name'}
                        className="w-full px-3 py-2 rounded-xl border-2 border-slate-200 focus:border-emerald-600 focus:outline-none text-xs font-bold text-slate-900 bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveProfileName(profileNameInput)}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs cursor-pointer flex items-center gap-1 shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{lang === 'hi' ? 'सहेजें' : 'Save'}</span>
                      </button>
                    </div>
                    {nameSaveSuccess && (
                      <p className="text-xs text-emerald-600 font-bold flex items-center justify-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{lang === 'hi' ? 'नाम सहेजा गया!' : 'Name saved!'}</span>
                      </p>
                    )}
                  </div>
                  <div className="pt-2">
                    <button
                      onClick={() => setIsAuthModalOpen(true)}
                      className="px-6 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md shadow-emerald-600/30 cursor-pointer"
                    >
                      {strings.loginMobileFirebase}
                    </button>
                  </div>
                </div>
              )}

              {/* Role & Account Classification Card */}
              <div className="bg-white rounded-3xl border-2 border-slate-200 p-5 space-y-3.5 shadow-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-black">
                      <User className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-black text-slate-950 uppercase tracking-wider">
                        {lang === 'hi' ? 'भूमिका व खाता प्रकार' : 'Account Role & Profile'}
                      </h4>
                      <p className="text-[11px] text-slate-500 font-medium">
                        {lang === 'hi' ? 'घरेलू या व्यापारिक विक्रेता' : 'Household vs Commercial Seller configuration'}
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={() => setIsAuthModalOpen(true)}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                  >
                    {lang === 'hi' ? 'भूमिका बदलें' : 'Change Role'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      if (firebaseUser) {
                        const updated = { ...firebaseUser, customerType: 'household' as CustomerType };
                        setFirebaseUser(updated);
                        safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(updated));
                      }
                    }}
                    className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                      (!firebaseUser?.customerType || firebaseUser.customerType === 'household')
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-950 font-bold'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <div className="text-xs">🏡 {lang === 'hi' ? 'घरेलू विक्रेता' : 'Household Seller'}</div>
                    <div className="text-[10px] text-slate-500">Standard domestic recycling</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (firebaseUser) {
                        const updated = { ...firebaseUser, customerType: 'business' as CustomerType, businessSize: firebaseUser.businessSize || 'medium' };
                        setFirebaseUser(updated);
                        safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(updated));
                      }
                    }}
                    className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                      firebaseUser?.customerType === 'business'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-950 font-bold'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <div className="text-xs">🏢 {lang === 'hi' ? 'व्यापारिक विक्रेता' : 'Business Owner'}</div>
                    <div className="text-[10px] text-slate-500">{firebaseUser?.businessSize ? `${firebaseUser.businessSize.toUpperCase()} tier` : 'Bulk Commercial'}</div>
                  </button>
                </div>
              </div>

              {/* ADD & MANAGE PICKUP ADDRESSES SECTION (LIVE GPS OR MANUAL) */}
              <div className="bg-white rounded-3xl border-2 border-slate-200 p-5 sm:p-6 space-y-4 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                      <MapPin className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-black text-slate-950 uppercase tracking-wide">
                        {lang === 'hi' ? 'मेरे पिकअप पते (Add Address)' : 'Saved Pickup Addresses'}
                      </h4>
                      <p className="text-[11px] text-slate-500 font-medium">
                        {lang === 'hi'
                          ? 'लाइव लोकेशन (ऑटो ट्रैकिंग) या मैन्युअल पता जोड़ें। अंतिम उपयोग किया गया पता डिफ़ॉल्ट रहेगा।'
                          : 'Add Live Location (auto-tracking) or Manual Address. Last used address becomes your default.'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleOpenAddAddressForm}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-sm cursor-pointer shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>
                      {savedAddresses.length > 0
                        ? (lang === 'hi' ? 'और पता जोड़ें (Add More)' : 'Add More Address')
                        : (lang === 'hi' ? 'नया पता जोड़ें' : 'Add Address')}
                    </span>
                  </button>
                </div>

                {addrSaveSuccess && (
                  <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{addrSaveSuccess}</span>
                  </div>
                )}

                {/* Saved Addresses Cards List */}
                {savedAddresses.length === 0 && !isAddressFormOpen ? (
                  <div className="bg-slate-50 rounded-2xl border-2 border-dashed border-slate-200 p-6 text-center space-y-3">
                    <div className="w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-700 mx-auto flex items-center justify-center">
                      <LocateFixed className="w-5 h-5" />
                    </div>
                    <div>
                      <h5 className="text-sm font-black text-slate-900">
                        {lang === 'hi' ? 'कोई पता नहीं जोड़ा गया है' : 'No Pickup Addresses Added Yet'}
                      </h5>
                      <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                        {lang === 'hi'
                          ? 'पिकअप बुक करते समय बस पता चुनने के लिए यहाँ अपना लाइव या मैन्युअल पता जोड़ें।'
                          : 'Add your Live Location or Manual Address here so you can select it in one tap while scheduling a pickup.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleOpenAddAddressForm}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{lang === 'hi' ? 'पहला पता जोड़ें' : 'Add First Address'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {savedAddresses.map((addr) => {
                      const isDefault = addr.id === (lastUsedAddressId || savedAddresses[0]?.id);
                      return (
                        <div
                          key={addr.id}
                          className={`p-4 rounded-2xl border-2 transition-all space-y-2.5 ${
                            isDefault
                              ? 'border-emerald-500 bg-emerald-50/40'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <div
                                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                  addr.mode === 'live'
                                    ? 'bg-indigo-100 text-indigo-700'
                                    : 'bg-emerald-100 text-emerald-700'
                                }`}
                              >
                                {addr.mode === 'live' ? (
                                  <Navigation className="w-4 h-4" />
                                ) : (
                                  <Home className="w-4 h-4" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-black text-slate-950 text-sm">{addr.label}</span>
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                      addr.mode === 'live'
                                        ? 'bg-indigo-100 text-indigo-800'
                                        : 'bg-slate-100 text-slate-700'
                                    }`}
                                  >
                                    {addr.mode === 'live'
                                      ? (lang === 'hi' ? '📡 लाइव लोकेशन (ऑटो)' : '📡 Live Location')
                                      : (lang === 'hi' ? '✍️ मैन्युअल पता' : '✍️ Manual Location')}
                                  </span>
                                  {isDefault && (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-200">
                                      {lang === 'hi' ? 'डिफ़ॉल्ट (अंतिम उपयोग)' : 'Default / Last Used'}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs font-bold text-slate-800 mt-1">
                                  {addr.streetAddress}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {[addr.landmark, addr.city, addr.state, addr.pincode ? `PIN: ${addr.pincode}` : '']
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                                {addr.mode === 'live' && addr.gpsCoordinates && (
                                  <p className="text-[10px] font-mono text-indigo-700 mt-1">
                                    📍 {addr.gpsCoordinates.lat.toFixed(5)}° N, {addr.gpsCoordinates.lng.toFixed(5)}° E
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleStartEditAddress(addr)}
                                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                                title="Edit Address"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSavedAddress(addr.id)}
                                className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
                                title="Delete Address"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                            {!isDefault && (
                              <button
                                type="button"
                                onClick={() => setLastUsedAddressId(addr.id)}
                                className="px-3 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-bold text-[11px] cursor-pointer"
                              >
                                {lang === 'hi' ? 'डिफ़ॉल्ट सेट करें' : 'Set as Default'}
                              </button>
                            )}
                            {addr.mode === 'live' && (
                              <button
                                type="button"
                                onClick={() => handleCaptureLiveAddressLocation(addr.id)}
                                disabled={isFetchingGps}
                                className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 font-bold text-[11px] cursor-pointer disabled:opacity-60"
                              >
                                <RefreshCw className={`w-3 h-3 ${isFetchingGps ? 'animate-spin' : ''}`} />
                                <span>{lang === 'hi' ? 'लाइव GPS रिफ्रेश करें' : 'Refresh Live GPS'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* ADD / EDIT ADDRESS FORM (REQUIRED CHOICE: LIVE LOCATION OR MANUAL LOCATION) */}
                {isAddressFormOpen && (
                  <form
                    onSubmit={handleSaveAddressFromSettings}
                    className="mt-4 p-4 sm:p-5 rounded-2xl bg-slate-50 border-2 border-emerald-500/30 space-y-4 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <h5 className="font-black text-slate-950 text-sm">
                        {editingAddressId
                          ? (lang === 'hi' ? 'पता संपादित करें' : 'Edit Saved Address')
                          : (lang === 'hi' ? 'नया पता जोड़ें' : 'Add New Pickup Address')}
                      </h5>
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddressFormOpen(false);
                          resetAddressForm();
                        }}
                        className="w-7 h-7 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-600 font-bold cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>

                    {/* Step 1: Mandatory 2-Option Mode Choice */}
                    <div className="space-y-2">
                      <label className="block font-black text-slate-800 uppercase text-[11px]">
                        {lang === 'hi'
                          ? 'लोकेशन मोड चुनें (दोनों में से एक चुनना अनिवार्य है) *'
                          : 'Choose Location Method (Selecting One is Required) *'}
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setAddrMode('live');
                            setAddrFormError(null);
                            if (!addrGpsCoords) {
                              handleCaptureLiveAddressLocation();
                            }
                          }}
                          className={`p-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                            addrMode === 'live'
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-950 shadow-xs'
                              : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                          }`}
                        >
                          <div className="w-8 h-8 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                            <Navigation className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="font-black text-xs">
                              {lang === 'hi' ? '📡 लाइव लोकेशन (ऑटो ट्रैकिंग)' : '📡 LIVE LOCATION (Auto Tracking)'}
                            </div>
                            <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                              {lang === 'hi'
                                ? 'लोकेशन एक्सेस की अनुमति लेकर GPS से स्वतः लोकेशन ट्रैक करें'
                                : 'Requires location permission to auto-track your live GPS coordinates'}
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setAddrMode('manual');
                            setAddrFormError(null);
                            setAddrGpsError(null);
                          }}
                          className={`p-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                            addrMode === 'manual'
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-950 shadow-xs'
                              : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                          }`}
                        >
                          <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                            <Home className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="font-black text-xs">
                              {lang === 'hi' ? '✍️ मैन्युअल लोकेशन' : '✍️ MANUAL LOCATION'}
                            </div>
                            <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                              {lang === 'hi'
                                ? 'गली का पता, पिन कोड, शहर और लैंडमार्क स्वयं दर्ज करें'
                                : 'Enter street address, pincode, city & landmark manually'}
                            </p>
                          </div>
                        </button>
                      </div>
                    </div>

                    {addrFormError && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-bold flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <span>{addrFormError}</span>
                      </div>
                    )}

                    {/* LIVE LOCATION FLOW */}
                    {addrMode === 'live' && (
                      <div className="space-y-3 p-3.5 rounded-2xl bg-white border border-indigo-200">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div>
                            <span className="font-black text-indigo-950 block">
                              {lang === 'hi' ? 'लोकेशन एक्सेस की अनुमति दें' : 'Location Permission & Auto-Tracking'}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {lang === 'hi'
                                ? 'सटीक GPS निर्देशांक प्राप्त करने के लिए नीचे क्लिक करें'
                                : 'Click to allow browser GPS access so the Picker Boy can find you'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCaptureLiveAddressLocation()}
                            disabled={isFetchingGps}
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs shadow-xs cursor-pointer shrink-0 disabled:opacity-60"
                          >
                            <LocateFixed className={`w-4 h-4 ${isFetchingGps ? 'animate-spin' : ''}`} />
                            <span>
                              {isFetchingGps
                                ? (lang === 'hi' ? 'लोकेशन खोज रहे हैं...' : 'Detecting GPS...')
                                : addrGpsCoords
                                ? (lang === 'hi' ? 'लोकेशन अपडेट करें' : 'Re-Capture Live GPS')
                                : (lang === 'hi' ? 'लाइव लोकेशन चालू करें' : 'Allow & Capture Live GPS')}
                            </span>
                          </button>
                        </div>

                        {addrGpsError && (
                          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold space-y-2">
                            <div className="flex items-start gap-2">
                              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                              <span>{addrGpsError}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 pl-6">
                              <button
                                type="button"
                                onClick={() => handleCaptureLiveAddressLocation()}
                                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-black text-[11px] cursor-pointer"
                              >
                                {lang === 'hi' ? 'पुनः प्रयास करें' : 'Retry Location Access'}
                              </button>
                              {typeof window !== 'undefined' && (
                                <a
                                  href={window.location.href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-black text-[11px]"
                                >
                                  <span>{lang === 'hi' ? 'नए Chrome टैब में खोलें' : 'Open App in New Chrome Tab'}</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </div>
                        )}

                        {addrGpsCoords && (
                          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
                            <div className="flex items-center gap-1.5 font-black">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span>
                                {lang === 'hi' ? 'लाइव GPS सक्रिय व कैप्चर किया गया' : 'Live GPS Access Granted & Captured'}
                              </span>
                            </div>
                            <p className="font-mono text-[11px]">
                              📍 {addrGpsCoords.lat.toFixed(5)}° N, {addrGpsCoords.lng.toFixed(5)}° E
                              {addrDetectedArea ? ` • Area: ${addrDetectedArea.name}` : ''}
                            </p>
                          </div>
                        )}

                        {/* Address Label & Optional Floor/Landmark Confirmation */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          <div>
                            <label className="block font-bold text-slate-700 uppercase mb-1">
                              {lang === 'hi' ? 'पते का नाम (लेबल)' : 'Address Label'}
                            </label>
                            <input
                              type="text"
                              value={addrLabel}
                              onChange={(e) => setAddrLabel(e.target.value)}
                              placeholder="e.g. Home, Shop, Current Spot"
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white"
                            />
                          </div>
                          <div>
                            <label className="block font-bold text-slate-700 uppercase mb-1">
                              {lang === 'hi' ? 'नजदीकी लैंडमार्क (वैकल्पिक)' : 'Nearby Landmark (Optional)'}
                            </label>
                            <input
                              type="text"
                              value={addrLandmark}
                              onChange={(e) => setAddrLandmark(e.target.value)}
                              placeholder="e.g. Near Shiv Mandir / Gate 2"
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block font-bold text-slate-700 uppercase mb-1">
                            {lang === 'hi' ? 'मकान / गली विवरण (स्वतः या संपादित करें)' : 'House / Street Details (Auto-filled or Edit)'}
                          </label>
                          <input
                            type="text"
                            value={addrStreet}
                            onChange={(e) => setAddrStreet(e.target.value)}
                            placeholder="e.g. House 14, Main Road"
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white"
                          />
                        </div>
                      </div>
                    )}

                    {/* MANUAL LOCATION FLOW */}
                    {addrMode === 'manual' && (
                      <div className="space-y-3 p-3.5 rounded-2xl bg-white border border-emerald-200">
                        <div>
                          <label className="block font-bold text-slate-700 uppercase mb-1">
                            {lang === 'hi' ? 'पते का प्रकार / लेबल' : 'Address Label'}
                          </label>
                          <div className="flex flex-wrap gap-1.5 mb-2">
                            {['Home', 'Office / Shop', 'Alternative Address'].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setAddrLabel(preset)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                  addrLabel === preset
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : 'bg-slate-50 text-slate-700 border-slate-200'
                                }`}
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                          <input
                            type="text"
                            value={addrLabel}
                            onChange={(e) => setAddrLabel(e.target.value)}
                            placeholder="e.g. Home, Shop, Hostel"
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                          />
                        </div>

                        <div>
                          <label className="block font-bold text-slate-700 uppercase mb-1">
                            {lang === 'hi' ? 'मकान नंबर / गली का पता *' : 'Street Address / House / Flat *'}
                          </label>
                          <input
                            type="text"
                            value={addrStreet}
                            onChange={(e) => setAddrStreet(e.target.value)}
                            placeholder={lang === 'hi' ? 'मकान नं., गली या कॉलोनी दर्ज करें' : 'House No., Street, Colony'}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block font-bold text-slate-700 uppercase mb-1">
                              {lang === 'hi' ? 'शहर *' : 'City *'}
                            </label>
                            <input
                              type="text"
                              value={addrCity}
                              onChange={(e) => setAddrCity(e.target.value)}
                              placeholder="e.g. Jamui"
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                            />
                          </div>

                          <div>
                            <label className="block font-bold text-slate-700 uppercase mb-1">
                              {lang === 'hi' ? 'राज्य' : 'State'}
                            </label>
                            <input
                              type="text"
                              value={addrState}
                              onChange={(e) => setAddrState(e.target.value)}
                              placeholder="e.g. Bihar"
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                            />
                          </div>

                          <div>
                            <label className="block font-bold text-slate-700 uppercase mb-1">
                              {lang === 'hi' ? 'पिन कोड *' : 'PIN Code *'}
                            </label>
                            <input
                              type="text"
                              maxLength={6}
                              value={addrPincode}
                              onChange={(e) => setAddrPincode(e.target.value.replace(/\D/g, ''))}
                              placeholder="e.g. 811307"
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 font-mono"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block font-bold text-slate-700 uppercase mb-1">
                            {lang === 'hi' ? 'नजदीकी लैंडमार्क (वैकल्पिक)' : 'Nearby Landmark (Optional)'}
                          </label>
                          <input
                            type="text"
                            value={addrLandmark}
                            onChange={(e) => setAddrLandmark(e.target.value)}
                            placeholder={lang === 'hi' ? 'कोई प्रसिद्ध नजदीकी स्थान' : 'Any nearby landmark'}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddressFormOpen(false);
                          resetAddressForm();
                        }}
                        className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold cursor-pointer"
                      >
                        {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                      </button>
                      <button
                        type="submit"
                        className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black shadow-sm cursor-pointer"
                      >
                        {editingAddressId
                          ? (lang === 'hi' ? 'पता अपडेट करें' : 'Update Address')
                          : (lang === 'hi' ? 'पता सहेजें' : 'Save Address')}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Options List */}
              <div className="space-y-2.5">

                <div
                  onClick={handleToggleLang}
                  className="bg-white rounded-2xl border-2 border-slate-200 p-4 flex items-center justify-between hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-lg">🌐</span>
                    <span className="text-sm font-bold text-slate-950">{strings.changeLanguage} ({lang === 'en' ? 'English' : 'हिंदी'})</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>

                {/* Customer Support & Help Desk (Exclusively in Settings Page) */}
                <div
                  onClick={() => setIsHelpModalOpen(true)}
                  className="bg-emerald-50/70 rounded-2xl border-2 border-emerald-200 p-4 flex items-center justify-between hover:bg-emerald-100/70 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <Headphones className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-sm font-black text-slate-950 block">{strings.helpSupport}</span>
                      <span className="text-[11px] text-emerald-800 font-semibold">
                        {lang === 'hi' ? 'ग्राहक सहायता व व्हाट्सएप संपर्क केंद्र' : '24/7 Customer Support & WhatsApp Assistance'}
                      </span>
                    </div>
                  </div>
                  <span className="text-xs font-black text-white bg-emerald-600 px-3.5 py-1.5 rounded-xl">
                    {lang === 'hi' ? 'खोलें' : 'Contact'}
                  </span>
                </div>

                {/* About ScrapPay Page Link */}
                <div
                  onClick={() => setActiveTab('about')}
                  className="bg-white rounded-2xl border-2 border-slate-200 p-4 flex items-center justify-between hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-lg">ℹ️</span>
                    <span className="text-sm font-bold text-slate-950">{strings.aboutPlatform}</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>

                {/* Terms & Conditions Link */}
                <div
                  onClick={() => setActiveTab('terms')}
                  className="bg-white rounded-2xl border-2 border-slate-200 p-4 flex items-center justify-between hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-lg">📜</span>
                    <span className="text-sm font-bold text-slate-950">{strings.termsPrivacy}</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>

                {/* Privacy Policy Link */}
                <div
                  onClick={() => setActiveTab('privacy')}
                  className="bg-white rounded-2xl border-2 border-slate-200 p-4 flex items-center justify-between hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-lg">🔒</span>
                    <span className="text-sm font-bold text-slate-950">{strings.privacyPolicy}</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>

                {/* Logout if authenticated */}
                {firebaseUser && (
                  <button
                    onClick={handleSignOut}
                    className="w-full bg-rose-50 border-2 border-rose-200 text-rose-700 hover:bg-rose-100 rounded-2xl p-4 flex items-center justify-center gap-2 font-bold text-sm cursor-pointer mt-4"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>{strings.logOut}</span>
                  </button>
                )}

              </div>

            </div>
          )}

          {/* ============================================================== */}
          {/* H. ABOUT SCRAPPAY PAGE */}
          {/* ============================================================== */}
          {activeTab === 'about' && (
            <div className="space-y-6 max-w-4xl mx-auto">
              
              <div className="flex items-center justify-between">
                <button
                  onClick={() => setActiveTab('dashboard')}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
                <div className="inline-flex items-center gap-1.5 bg-emerald-100 text-emerald-900 px-3 py-1 rounded-full text-xs font-black">
                  <Leaf className="w-3.5 h-3.5 text-emerald-700" />
                  <span>CleanTech Circularity</span>
                </div>
              </div>

              <div className="bg-white rounded-3xl border-2 border-slate-200 p-6 sm:p-8 space-y-6 shadow-xs">
                <div className="space-y-2 border-b border-slate-100 pb-5">
                  <h2 className="text-2xl sm:text-3xl font-black font-display text-slate-950">
                    About ScrapPay Platform
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed font-medium">
                    ScrapPay is India's next-generation digital clean-tech waste recycling infrastructure. We bridge everyday households, enterprises, and local institutions with government-authorized recycling facilities.
                  </p>
                </div>

                {/* 3 Core Pillars */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-emerald-50 rounded-2xl p-4 border border-emerald-200 space-y-2">
                    <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold">
                      ⚖️
                    </div>
                    <h3 className="text-sm font-black text-emerald-950">100% Certified Digital Scales</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Zero weighing inaccuracies. Every pickup executive carries an ISO-certified, tamper-proof electronic scale calibrated regularly.
                    </p>
                  </div>

                  <div className="bg-amber-50 rounded-2xl p-4 border border-amber-200 space-y-2">
                    <div className="w-9 h-9 rounded-xl bg-amber-600 text-white flex items-center justify-center font-bold">
                      🏛️
                    </div>
                    <h3 className="text-sm font-black text-amber-950">Official Benchmark Pricing</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Rates are aligned with Central Pollution Control Board (CPCB) and Metal Scrap Trade Corporation (MSTC) guidelines to guarantee fair scrap remuneration.
                    </p>
                  </div>

                  <div className="bg-blue-50 rounded-2xl p-4 border border-blue-200 space-y-2">
                    <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold">
                      ⚡
                    </div>
                    <h3 className="text-sm font-black text-blue-950">Instant Online UPI & Bank Settlement</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Get paid immediately upon doorstep weigh-in. Funds transfer directly into your connected UPI handle, bank account, or ScrapPay Wallet (100% Online Payment Only).
                    </p>
                  </div>
                </div>

                {/* Mission & Impact */}
                <div className="space-y-3 pt-2">
                  <h3 className="text-base font-black text-slate-950">Our Zero-Landfill Mission</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Over 62 million tons of municipal solid waste are generated annually in India, with less than 25% properly segregated and recycled. ScrapPay's technology eliminates intermediaries and provides full chain-of-custody tracking from your doorstep directly into EPR-certified smelting and pulping mills.
                  </p>
                </div>

                {/* Verified Partner Network */}
                <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 space-y-2">
                  <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                    Background-Checked Eco-Warrior Logistics
                  </h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    All scrap pickup partners undergo government identity verification, background checks, and customer handling training before assignment to your neighborhood route.
                  </p>
                </div>
              </div>

            </div>
          )}

          {/* ============================================================== */}
          {/* I. TERMS & CONDITIONS PAGE */}
          {/* ============================================================== */}
          {activeTab === 'terms' && (
            <div className="space-y-6 max-w-4xl mx-auto">
              
              <div className="flex items-center justify-between">
                <button
                  onClick={() => setActiveTab('dashboard')}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
                <div className="inline-flex items-center gap-1.5 bg-slate-100 text-slate-900 px-3 py-1 rounded-full text-xs font-black">
                  <FileText className="w-3.5 h-3.5 text-slate-700" />
                  <span>Legal Policy · v2.4</span>
                </div>
              </div>

              <div className="bg-white rounded-3xl border-2 border-slate-200 p-6 sm:p-8 space-y-6 shadow-xs">
                <div className="space-y-1 border-b border-slate-100 pb-4">
                  <h2 className="text-2xl font-black font-display text-slate-950">Terms and Conditions</h2>
                  <p className="text-xs text-slate-500">Effective Date: November 2026</p>
                </div>

                <div className="space-y-5 text-xs text-slate-700 leading-relaxed">
                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">1. Acceptance of Agreement</h3>
                    <p>
                      By scheduling a doorstep scrap pickup, registering an account, or interacting with the ScrapPay platform, you agree to comply with and be bound by these Terms and Conditions. If you do not accept these terms, you should discontinue use of the service.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">2. Doorstep Scrap Collection Protocols</h3>
                    <p>
                      Pickups are performed at the premises address provided by the user. The user or an authorized representative (aged 18 or above) must be present at the scheduled slot to approve the weighing and authorize the receipt.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">3. Strictly Prohibited & Hazardous Waste Policy</h3>
                    <p>
                      ScrapPay strictly adheres to the Hazardous Wastes (Management and Handling) Rules. Under no circumstances will our partners collect: bio-medical waste, contaminated medical syringes, biological matter, chemical containers with toxic residue, live ammunition, explosives, radioactive elements, or stolen property. Offering hazardous goods will lead to immediate service cancellation and legal reporting.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">4. Certified Digital Scale Calibration</h3>
                    <p>
                      All scrap is weighed on-site using electronic load-cell scales inspected according to the Legal Metrology Act. The weight captured on the digital display at the time of pickup is final and binding for payout computation.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">5. Settlement & Payout Policy (100% Online)</h3>
                    <p>
                      Scrap payments are settled instantaneously upon completion of physical loading. Payouts are delivered exclusively via online digital methods: direct Unified Payments Interface (UPI), verified bank transfer (NEFT/IMPS), or ScrapPay Online Wallet. No physical cash transactions are accepted or disbursed. Any transaction disputes must be logged within 24 hours of receipt creation.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">6. Rescheduling & Cancellation</h3>
                    <p>
                      Users can cancel or reschedule any scheduled pickup up to 1 hour before the allocated time slot without incurring any penalty fee through the platform interface.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">7. Limitation of Liability</h3>
                    <p>
                      ScrapPay facilitates doorstep scrap collection and transparent pricing. In no event shall ScrapPay be liable for indirect, incidental, or consequential damages resulting from user misinformation regarding scrap ownership or premises accessibility.
                    </p>
                  </section>
                </div>
              </div>

            </div>
          )}

          {/* ============================================================== */}
          {/* J. PRIVACY POLICY PAGE */}
          {/* ============================================================== */}
          {activeTab === 'privacy' && (
            <div className="space-y-6 max-w-4xl mx-auto">
              
              <div className="flex items-center justify-between">
                <button
                  onClick={() => setActiveTab('dashboard')}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
                <div className="inline-flex items-center gap-1.5 bg-emerald-100 text-emerald-900 px-3 py-1 rounded-full text-xs font-black">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Data Protection Compliance</span>
                </div>
              </div>

              <div className="bg-white rounded-3xl border-2 border-slate-200 p-6 sm:p-8 space-y-6 shadow-xs">
                <div className="space-y-1 border-b border-slate-100 pb-4">
                  <h2 className="text-2xl sm:text-3xl font-black font-display text-slate-950">Privacy Policy</h2>
                  <p className="text-xs text-slate-500">Last Revised: November 2026</p>
                </div>

                <div className="space-y-5 text-xs text-slate-700 leading-relaxed">
                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">1. Information We Collect</h3>
                    <p>
                      To facilitate doorstep collection, we collect: personal identification (name, contact phone number, email address), location data (pickup street address, landmark, pin code), and transactional receipts (item categories, certified weights, payout methods).
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">2. How We Utilize Your Data</h3>
                    <p>
                      Your information is strictly used for: dispatching the verified pickup partner to your doorstep, issuing certified digital receipts, processing instant wallet and UPI settlements, and calculating your household landfill diversion metrics.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">3. Enterprise Cloud Security & Encryption</h3>
                    <p>
                      All user records and transaction ledgers are housed in enterprise Google Cloud infrastructure. Data is secured using TLS 1.3 encryption in transit and 256-bit AES encryption at rest, protected by strict Attribute-Based Access Control security rules.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">4. Strict Zero-Sale Policy</h3>
                    <p>
                      We never sell, lease, or monetize your personal information or address details to third-party data brokers or marketing agencies. Pickup details are shared exclusively with the assigned background-verified driver for execution of the specific order.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">5. Your Data Rights & Deletion</h3>
                    <p>
                      Under applicable privacy regulations, you have the right to request access to your stored transaction records, update your account information, or request full permanent deletion of your profile and data by contacting our support desk.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h3 className="text-sm font-black text-slate-900">6. Official Grievance Officer</h3>
                    <p>
                      For privacy inquiries or compliance concerns, reach our Data Protection Officer at: privacy@scrappay.com or through our dedicated Help & Support desk.
                    </p>
                  </section>
                </div>
              </div>

            </div>
          )}

        </div>

      </main>

      {/* ============================================================== */}
      {/* 3. MOBILE FIXED BOTTOM NAVIGATION BAR */}
      {/* ============================================================== */}
      {/* 3. MOBILE FIXED BOTTOM NAVIGATION BAR - '+' EXACTLY IN THE CENTRE */}
      {/* ============================================================== */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 bg-white border-t border-slate-200/90 py-1.5 px-2 z-40 flex items-center justify-between shadow-lg">
        {/* Left Side (2 Tabs: Dashboard, Rates) */}
        <div className="flex-1 flex items-center justify-around">
          <button
            onClick={() => setActiveTab('dashboard')}
            className={`flex flex-col items-center gap-0.5 text-[9px] sm:text-[10px] font-bold ${
              activeTab === 'dashboard' ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            <Home className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>{strings.dashboard}</span>
          </button>

          <button
            onClick={() => setActiveTab('rates')}
            className={`flex flex-col items-center gap-0.5 text-[9px] sm:text-[10px] font-bold ${
              activeTab === 'rates' ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            <Tag className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>{strings.scrapRates}</span>
          </button>
        </div>

        {/* EXACT CENTER: Elevated Floating '+' Action Button */}
        <div className="shrink-0 px-1.5 -mt-5 flex items-center justify-center">
          <button
            onClick={() => setIsBookingModalOpen(true)}
            className="w-12 h-12 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shadow-lg shadow-emerald-600/40 cursor-pointer active:scale-95 transition-transform"
            aria-label="Schedule Pickup"
            title={lang === 'hi' ? 'नया पिकअप बुक करें' : 'Schedule Pickup'}
          >
            <Plus className="w-6 h-6 stroke-[2.5]" />
          </button>
        </div>

        {/* Right Side (2 Tabs: Pickups, Settings) */}
        <div className="flex-1 flex items-center justify-around">
          <button
            onClick={() => setActiveTab('pickups')}
            className={`flex flex-col items-center gap-0.5 text-[9px] sm:text-[10px] font-bold ${
              activeTab === 'pickups' ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            <Truck className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>{strings.myPickups}</span>
          </button>

          <button
            onClick={() => setActiveTab('settings')}
            className={`flex flex-col items-center gap-0.5 text-[9px] sm:text-[10px] font-bold ${
              activeTab === 'settings' ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            <Settings className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>{strings.settings}</span>
          </button>
        </div>
      </nav>

      {/* ============================================================== */}
      {/* 4. SCHEDULE PICKUP MODAL (FEATURE 3: DRAGGABLE MAP & POLYGON)  */}
      {/* ============================================================== */}
      <CustomerPickupModal
        lang={lang}
        isOpen={isBookingModalOpen}
        onClose={() => setIsBookingModalOpen(false)}
        rates={rates}
        currentUser={firebaseUser}
        isFirstOrderEligible={isFirstOrderPromoEligible}
        savedAddresses={savedAddresses}
        lastUsedAddressId={lastUsedAddressId}
        onSelectAddressAsLastUsed={(addrId) => setLastUsedAddressId(addrId)}
        onOpenSettingsAddresses={() => {
          setActiveTab('settings');
          handleOpenAddAddressForm();
        }}
        onBookingSuccess={(newBooking, successMsg) => {
          setPickups(prev => [newBooking, ...prev.filter(p => p.id !== newBooking.id)]);
          setHasPlacedFirstOrder(true);
          if (firebaseUser?.uid) {
            safeLocalStorage.setItem(`scrappay_first_order_${firebaseUser.uid}`, '1');
            const updatedUser = { ...firebaseUser, hasPlacedFirstOrder: true };
            setFirebaseUser(updatedUser);
            safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(updatedUser));
            markUserFirstOrderPlacedInFirestore(firebaseUser.uid);
          }
          setIsBookingModalOpen(false);
          setPickupSubTab('Scheduled');
          setActiveTab('pickups');
          setBookingFeedback({
            type: 'success',
            message: `${lang === 'hi' ? 'पिकअप #' : 'Pickup #'}${newBooking.id} ${lang === 'hi' ? 'सफलतापूर्वक शेड्यूल हो गया!' : 'scheduled!'} ${successMsg}`
          });
          setTimeout(() => setBookingFeedback(null), 8000);
        }}
      />

      {/* ============================================================== */}
      {/* 5. ROLE-AWARE AUTHENTICATION & LOGIN MODAL */}
      {/* ============================================================== */}
      {isAuthModalOpen && (
        <RoleAuthModal
          lang={lang}
          initialRole={activeRole}
          onClose={() => setIsAuthModalOpen(false)}
          onSuccess={(user) => {
            setFirebaseUser(user);
            safeLocalStorage.setItem('scrappay_auth_user_v4', JSON.stringify(user));
            if (user.role) {
              setActiveRole(user.role);
            }
            setIsAuthModalOpen(false);
          }}
        />
      )}

      {/* ============================================================== */}
      {/* 6. DEDICATED HELP & SUPPORT MODAL (ONLY PLACE PHONE NO. APPEARS) */}
      {/* ============================================================== */}
      {isHelpModalOpen && (
        <HelpModal
          lang={lang}
          currentUser={firebaseUser}
          onClose={() => setIsHelpModalOpen(false)}
        />
      )}

      {/* ============================================================== */}
      {/* 7. REAL BANK WITHDRAWAL MODAL (PART 8)                         */}
      {/* ============================================================== */}
      {isWithdrawModalOpen && (
        <WithdrawModal
          lang={lang}
          currentBalance={walletBalance}
          bankAccounts={bankAccounts}
          onSubmitWithdrawal={handleSubmitWithdrawal}
          onOpenAddBank={() => {
            setIsWithdrawModalOpen(false);
            setActiveTab('wallet');
            setIsBankFormOpen(true);
          }}
          onClose={() => setIsWithdrawModalOpen(false)}
        />
      )}

      {/* ============================================================== */}
      {/* 8. CUSTOMER IN-APP NOTIFICATIONS DRAWER                        */}
      {/* ============================================================== */}
      {isCustNotifOpen && firebaseUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border-2 border-slate-200 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-black text-slate-950">Notifications</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCustNotifOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {customerNotifs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No notifications yet. Pickup alerts and payout updates appear here.
              </div>
            ) : (
              <div className="space-y-2.5">
                {customerNotifs.map((n) => (
                  <div
                    key={n.id}
                    className={`p-3.5 rounded-2xl border text-xs space-y-1.5 ${
                      n.read ? 'bg-slate-50 border-slate-200' : 'bg-emerald-50 border-emerald-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-slate-950">{n.title}</span>
                      <span className="text-[10px] text-slate-400">
                        {n.createdAt ? new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </div>
                    <p className="text-slate-700 leading-relaxed">{n.body}</p>
                    <div className="flex items-center gap-2 pt-1">
                      {n.pickupId && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!n.read) void markNotificationAsRead(firebaseUser.uid, n.id);
                            setIsCustNotifOpen(false);
                            setActiveTab('pickups');
                          }}
                          className="px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11px] cursor-pointer"
                        >
                          Open Pickup
                        </button>
                      )}
                      {!n.read && (
                        <button
                          type="button"
                          onClick={() => void markNotificationAsRead(firebaseUser.uid, n.id)}
                          className="px-3 py-1 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-[11px] cursor-pointer"
                        >
                          Mark as Read
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
}



// ============================================================================
// DEDICATED HELP & SUPPORT MODAL (THE ONLY LOCATION WHERE PHONE NO. APPEARS)
// ============================================================================

function HelpModal({
  lang,
  currentUser,
  onClose
}: {
  lang: Language;
  currentUser?: FirebaseUser | null;
  onClose: () => void;
}) {
  const [callerName, setCallerName] = useState(currentUser?.displayName || '');
  const [callerPhone, setCallerPhone] = useState('');
  const [queryTopic, setQueryTopic] = useState('Doorstep Pickup Schedule');
  const [ticketDetails, setTicketDetails] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [ticketErr, setTicketErr] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmitCallback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!callerPhone && !ticketDetails.trim()) return;
    setTicketErr(null);

    if (auth.currentUser && ticketDetails.trim().length >= 6) {
      setSubmittingTicket(true);
      try {
        await createCustomerSupportTicket({
          subject: queryTopic,
          category:
            queryTopic.includes('Pickup')
              ? 'pickup_issue'
              : queryTopic.includes('Payment')
              ? 'dispute_inquiry'
              : 'account_help',
          description: `${ticketDetails.trim()}${callerPhone ? ` (Phone: ${callerPhone})` : ''}`,
          priority: 'medium'
        });
      } catch (err: any) {
        setTicketErr(err?.message || 'Callback saved locally; live ticket desk offline.');
      } finally {
        setSubmittingTicket(false);
      }
    }
    setSubmitted(true);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
      <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl border-2 border-slate-200 space-y-5 max-h-[90vh] overflow-y-auto">
        
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
              <Headphones className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black font-display text-slate-950">
                Official ScrapPay Support Desk
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">
                Direct Toll-free Line & Prompt Assistance
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer">✕</button>
        </div>

        {/* Highlighted Official Phone Banner */}
        <div className="bg-gradient-to-br from-emerald-800 to-teal-900 rounded-2xl p-5 text-white space-y-3 shadow-md border border-emerald-600/40">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-200 font-bold">
              Direct Helpline
            </span>
            <span className="text-[10px] font-bold bg-white/20 px-2 py-0.5 rounded-full text-white">
              8:00 AM – 8:00 PM IST
            </span>
          </div>

          <div className="text-2xl sm:text-3xl font-black font-mono tracking-tight text-white flex items-center gap-3">
            <Phone className="w-6 h-6 text-emerald-300 animate-pulse" />
            <span>+91 9262205461</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <a
              href="tel:9262205461"
              className="py-2.5 px-3 rounded-xl bg-white text-emerald-950 font-black text-xs flex items-center justify-center gap-1.5 shadow-sm hover:bg-emerald-50 transition-colors"
            >
              <Phone className="w-3.5 h-3.5 text-emerald-700" />
              <span>Call Now</span>
            </a>
            <a
              href="https://wa.me/919262205461?text=Hello%20ScrapPay%20Support%2C%20I%20have%20an%20inquiry%20about%20my%20scrap%20pickup."
              target="_blank"
              rel="noreferrer"
              className="py-2.5 px-3 rounded-xl bg-[#25D366] text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm hover:bg-[#1EBE5D] transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp Chat</span>
            </a>
          </div>
        </div>

        {/* Callback & Support Ticket Section */}
        <div className="space-y-3 pt-1">
          <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">
            {lang === 'hi' ? 'सपोर्ट टिकट या कॉलबैक अनुरोध' : 'Support Ticket & Executive Callback'}
          </h4>

          {ticketErr && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
              {ticketErr}
            </div>
          )}

          {submitted ? (
            <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-4 text-center space-y-2">
              <CheckCircle className="w-8 h-8 text-emerald-600 mx-auto" />
              <h5 className="text-sm font-black text-emerald-950">Support Request Registered!</h5>
              <p className="text-xs text-slate-600">
                Our support team (+91 9262205461) has received your request{callerPhone ? ` for ${callerPhone}` : ''}.
              </p>
              <button
                onClick={() => setSubmitted(false)}
                className="text-xs font-bold text-emerald-700 underline cursor-pointer mt-1"
              >
                Submit another request
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmitCallback} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Your Name</label>
                  <input
                    type="text"
                    required
                    value={callerName}
                    onChange={(e) => setCallerName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-200 text-xs font-semibold focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Phone Number</label>
                  <input
                    type="tel"
                    required
                    value={callerPhone}
                    onChange={(e) => setCallerPhone(e.target.value)}
                    placeholder="9876543210"
                    className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-200 text-xs font-semibold focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Topic</label>
                <select
                  value={queryTopic}
                  onChange={(e) => setQueryTopic(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-200 text-xs font-semibold focus:border-emerald-600 focus:outline-none bg-white"
                >
                  <option value="Doorstep Pickup Schedule">Doorstep Pickup Scheduling</option>
                  <option value="Official Scrap Rate Clarification">Official Scrap Rate Clarification</option>
                  <option value="Bulk Scrap / Enterprise Pickup">Bulk Scrap / Commercial Estimation</option>
                  <option value="UPI / Wallet Payment Settlement">UPI / Payment Settlement Inquiry</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Issue Details (Optional for User Dept Desk)</label>
                <textarea
                  rows={2}
                  value={ticketDetails}
                  onChange={(e) => setTicketDetails(e.target.value)}
                  placeholder="Describe your pickup or account question..."
                  className="w-full px-3.5 py-2 rounded-xl border-2 border-slate-200 text-xs font-semibold focus:border-emerald-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submittingTicket}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md shadow-emerald-600/30 transition-all cursor-pointer disabled:opacity-60"
              >
                {submittingTicket ? 'Submitting Support Ticket...' : 'Submit Support Request'}
              </button>
            </form>
          )}
        </div>

      </div>
    </div>
  );
}

// ============================================================================
// REAL BANK WITHDRAWAL MODAL (PART 8: BACKEND ATOMIC RESERVE + PENDING REVIEW)
// ============================================================================

function WithdrawModal({
  lang,
  currentBalance,
  bankAccounts,
  onSubmitWithdrawal,
  onOpenAddBank,
  onClose
}: {
  lang: Language;
  currentBalance: number;
  bankAccounts: BankAccountRecord[];
  onSubmitWithdrawal: (amount: number, bankAccountId: string) => Promise<void>;
  onOpenAddBank: () => void;
  onClose: () => void;
}) {
  const [selectedBankId, setSelectedBankId] = useState<string>(bankAccounts[0]?.id || '');
  const [amount, setAmount] = useState(currentBalance > 0 ? String(currentBalance) : '');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!selectedBankId && bankAccounts.length > 0) {
      setSelectedBankId(bankAccounts[0].id);
    }
  }, [bankAccounts, selectedBankId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (bankAccounts.length === 0 || !selectedBankId) {
      setError('Please add and select a verified bank account first.');
      return;
    }

    const num = parseFloat(amount);
    if (isNaN(num) || num <= 0) {
      setError('Withdrawal amount must be greater than zero.');
      return;
    }
    if (num > currentBalance) {
      setError(`Withdrawal amount cannot exceed available balance (₹${currentBalance}).`);
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitWithdrawal(num, selectedBankId);
    } catch (err: any) {
      setError(err?.message || 'Withdrawal request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
      <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl border-2 border-slate-200 space-y-5">
        
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
              <Building className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black font-display text-slate-950">
                Withdraw Money to Bank
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">
                {lang === 'hi' ? 'बैंक खाते में सुरक्षित निकासी अनुरोध' : 'Admin-reviewed secure bank payout'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer">✕</button>
        </div>

        {/* Current Available Balance */}
        <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold text-slate-500 uppercase block">Available Balance</span>
            <span className="text-2xl font-black font-mono text-emerald-800">₹ {currentBalance}</span>
          </div>
          <span className="text-xs font-bold text-slate-600 bg-white px-2.5 py-1 rounded-lg border border-slate-200">
            Min. ₹1
          </span>
        </div>

        {error && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl p-3 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        {currentBalance <= 0 ? (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-center space-y-2">
            <span className="text-2xl">💡</span>
            <h4 className="text-xs font-black text-amber-950">Zero Wallet Balance</h4>
            <p className="text-xs text-amber-900 leading-relaxed">
              Your wallet balance is currently ₹0. Confirm a completed scrap collection to receive wallet earnings.
            </p>
          </div>
        ) : bankAccounts.length === 0 ? (
          <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 text-center space-y-3">
            <h4 className="text-xs font-black text-indigo-950">Add a Bank Account First</h4>
            <p className="text-xs text-indigo-900 leading-relaxed">
              You need a saved bank account with valid IFSC code before requesting a withdrawal.
            </p>
            <button
              type="button"
              onClick={onOpenAddBank}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs cursor-pointer"
            >
              + Add Bank Account
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-800 uppercase mb-1">
                Select Saved Bank Account
              </label>
              <select
                value={selectedBankId}
                onChange={(e) => setSelectedBankId(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-200 text-xs font-bold bg-white focus:border-emerald-600 focus:outline-none"
              >
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bankName || 'Bank'} · {b.maskedAccountNumber} ({b.ifscCode})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 uppercase mb-1">
                Amount (₹)
              </label>
              <input
                type="number"
                min="1"
                step="1"
                max={currentBalance}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="500"
                className="w-full px-4 py-2.5 rounded-xl border-2 border-slate-200 text-xs font-bold focus:border-emerald-600 focus:outline-none font-mono"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md shadow-emerald-600/30 transition-all cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Submitting Request...' : `Submit Withdrawal Request (₹${amount || 0})`}
            </button>
          </form>
        )}

      </div>
    </div>
  );
}
