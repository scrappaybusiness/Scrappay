import React, { useState } from 'react';
import {
  X,
  Mail,
  Lock,
  Eye,
  EyeOff,
  User,
  Truck,
  Building,
  Home,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Sparkles,
  ChevronRight,
  ShieldCheck,
  Bike,
  Navigation
} from 'lucide-react';
import {
  auth,
  createGoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile
} from '../firebase';
import { syncUserProfileToFirestore, recordUserLoginToFirestore } from '../services/firestoreService';
import type { Language, FirebaseUser, UserRole, CustomerType, BusinessSize, PickerVehicle } from '../App';

interface RoleAuthModalProps {
  lang: Language;
  onClose: () => void;
  onSuccess: (user: FirebaseUser) => void;
  initialRole?: UserRole;
}

export function RoleAuthModal({
  lang,
  onClose,
  onSuccess,
  initialRole = 'user'
}: RoleAuthModalProps) {
  // Steps in Flowchart: 'auth' -> 'role' -> 'userType' / 'vehicle' -> 'businessSize'
  const [step, setStep] = useState<'auth' | 'role_select'>('auth');
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  
  // Credentials
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googlePopupBlockedInfo, setGooglePopupBlockedInfo] = useState(false);

  // Role selections (as per ScrapPay flowchart)
  const [selectedRole, setSelectedRole] = useState<UserRole>(initialRole);
  const [customerType, setCustomerType] = useState<CustomerType>('household');
  const [businessSize, setBusinessSize] = useState<BusinessSize>('small');
  const [pickerVehicle, setPickerVehicle] = useState<PickerVehicle>('auto');

  // Stored authenticated user while configuring role
  const [authenticatedUser, setAuthenticatedUser] = useState<FirebaseUser | null>(null);

  const handleGoogleRedirectSignIn = async () => {
    setLoading(true);
    setError(null);
    setGooglePopupBlockedInfo(false);
    try {
      await signInWithRedirect(auth, createGoogleAuthProvider());
    } catch (redirErr: any) {
      setLoading(false);
      setError(
        redirErr?.message ||
          (lang === 'hi'
            ? 'Google रीडायरेक्ट लॉगिन शुरू नहीं हो सका। कृपया पुनः प्रयास करें।'
            : 'Could not start Google redirect sign-in. Please allow popups or try again.')
      );
    }
  };

  // Continue with Google
  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    setGooglePopupBlockedInfo(false);
    const popupStartedAt = Date.now();
    try {
      const result = await signInWithPopup(auth, createGoogleAuthProvider());
      const fbUser = result.user;
      if (!fbUser?.email) {
        setError(
          lang === 'hi'
            ? 'Google खाते से ईमेल प्राप्त नहीं हुआ। कृपया पुनः प्रयास करें।'
            : 'Google account did not return an email address. Please select a valid Google account.'
        );
        return;
      }
      const baseUser: FirebaseUser = {
        uid: fbUser.uid,
        displayName: fbUser.displayName || fbUser.email.split('@')[0] || 'ScrapPay User',
        email: fbUser.email,
        photoURL: fbUser.photoURL || undefined,
        provider: 'google',
        balance: 0,
        referralCount: 0,
        referralEarnings: 0,
        role: selectedRole,
        customerType: selectedRole === 'user' ? customerType : undefined,
        businessSize: selectedRole === 'user' && customerType === 'business' ? businessSize : undefined,
        pickerVehicle: selectedRole === 'picker' ? pickerVehicle : undefined
      };
      recordUserLoginToFirestore(baseUser, 'google.com');
      setAuthenticatedUser(baseUser);
      setStep('role_select');
    } catch (err: any) {
      const code = err?.code;
      const elapsedMs = Date.now() - popupStartedAt;
      const isTopLevelWindow = typeof window !== 'undefined' && window.self === window.top;
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      const isImmediateAutoClose =
        (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') && elapsedMs < 1500;

      if ((code === 'auth/popup-blocked' || isImmediateAutoClose) && isTopLevelWindow) {
        try {
          await signInWithRedirect(auth, createGoogleAuthProvider());
          return;
        } catch (redirErr: any) {
          setGooglePopupBlockedInfo(true);
          setError(
            redirErr?.message ||
              (lang === 'hi'
                ? 'पॉपअप ब्लॉक है। कृपया ब्राउज़र सेटिंग्स में पॉपअप अनुमति दें।'
                : 'Popup was blocked by browser settings. Please allow popups and try again.')
          );
          return;
        }
      }

      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/popup-blocked') {
        setGooglePopupBlockedInfo(true);
        if (!isTopLevelWindow) {
          setError(
            lang === 'hi'
              ? `इस एम्बेडेड प्रीव्यू विंडो में Google पॉपअप खुलने से पहले बंद/ब्लॉक हो गया। सभी Gmail खाते देखने के लिए नीचे "Open in New Tab" दबाएं (और जांचें कि "${host}" Firebase Authorized Domains में है)।`
              : `The embedded preview frame blocked or closed Google's account picker popup before emails could load. Click "Open in New Tab" below to select your Gmail account cleanly (also verify "${host}" is in Firebase Authorized domains).`
          );
        } else if (code === 'auth/popup-blocked') {
          setError(
            lang === 'hi'
              ? 'ब्राउज़र ने पॉपअप विंडो को अवरुद्ध कर दिया। कृपया पॉपअप अनुमति दें या नीचे फुल-पेज रीडायरेक्ट आज़माएं।'
              : 'Popup was blocked by browser settings. Allow popups or click "Use Full-Page Google Redirect" below.'
          );
        } else {
          setError(
            lang === 'hi'
              ? 'साइन-इन विंडो बंद कर दी गई थी। अपना Google खाता चुनने के लिए पुनः प्रयास करें या नीचे फुल-पेज रीडायरेक्ट आज़माएं।'
              : 'Google account selector closed before completing sign-in. Try again or click "Use Full-Page Google Redirect" below.'
          );
        }
      } else if (code === 'auth/unauthorized-domain') {
        setError(
          lang === 'hi'
            ? `डोमेन (${host}) Firebase Auth में अधिकृत नहीं है।`
            : `Domain "${host}" is not authorized in Firebase Authentication -> Settings -> Authorized domains.`
        );
      } else if (code === 'auth/operation-not-allowed') {
        setError(
          lang === 'hi'
            ? 'Firebase Console में Google Sign-In सक्षम नहीं है।'
            : 'Google Sign-In is disabled in Firebase Console -> Authentication -> Sign-in method.'
        );
      } else {
        setError(
          err?.message ||
            (lang === 'hi'
              ? 'गूगल साइन इन पूरा नहीं हो सका। कृपया पुनः प्रयास करें या ईमेल व पासवर्ड से लॉगिन करें।'
              : 'Google Sign-In could not be completed. Please try again or sign in with Email & Password below.')
        );
      }
    } finally {
      setLoading(false);
    }
  };

  // Email Sign In / Register
  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;

    setLoading(true);
    setError(null);
    try {
      if (authMode === 'signin') {
        const result = await signInWithEmailAndPassword(auth, email.trim(), password);
        const fbUser = result.user;
        const baseUser: FirebaseUser = {
          uid: fbUser.uid,
          displayName: fbUser.displayName || email.split('@')[0],
          email: fbUser.email || email.trim(),
          photoURL: fbUser.photoURL || undefined,
          provider: 'password',
          balance: 0,
          referralCount: 0,
          referralEarnings: 0,
          role: selectedRole,
          customerType: selectedRole === 'user' ? customerType : undefined,
          businessSize: selectedRole === 'user' && customerType === 'business' ? businessSize : undefined,
          pickerVehicle: selectedRole === 'picker' ? pickerVehicle : undefined
        };
        recordUserLoginToFirestore(baseUser, 'password');
        setAuthenticatedUser(baseUser);
        setStep('role_select');
      } else {
        const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
        const fbUser = result.user;
        if (name && fbUser) {
          await updateProfile(fbUser, { displayName: name.trim() });
        }
        const baseUser: FirebaseUser = {
          uid: fbUser.uid,
          displayName: name.trim() || email.split('@')[0],
          email: fbUser.email || email.trim(),
          provider: 'password',
          balance: 0,
          referralCount: 0,
          referralEarnings: 0,
          role: selectedRole,
          customerType: selectedRole === 'user' ? customerType : undefined,
          businessSize: selectedRole === 'user' && customerType === 'business' ? businessSize : undefined,
          pickerVehicle: selectedRole === 'picker' ? pickerVehicle : undefined
        };
        recordUserLoginToFirestore(baseUser, 'password');
        setAuthenticatedUser(baseUser);
        setStep('role_select');
      }
    } catch (err: any) {
      const code = err?.code;
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';

      let msg = lang === 'hi' ? 'लॉगिन में त्रुटि हुई। कृपया पुनः प्रयास करें।' : 'Authentication failed. Please verify your details.';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        msg = lang === 'hi' ? 'गलत ईमेल या पासवर्ड दर्ज किया गया है।' : 'Incorrect email or password.';
      } else if (code === 'auth/email-already-in-use') {
        msg = lang === 'hi' ? 'यह ईमेल पहले से पंजीकृत है। कृपया साइन इन करें।' : 'This email is already registered. Please sign in.';
      } else if (code === 'auth/weak-password') {
        msg = lang === 'hi' ? 'पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।' : 'Password must be at least 6 characters.';
      } else if (code === 'auth/invalid-email') {
        msg = lang === 'hi' ? 'कृपया एक मान्य ईमेल पता दर्ज करें।' : 'Please enter a valid email address.';
      } else if (code === 'auth/user-not-found') {
        msg = lang === 'hi' ? 'इस ईमेल के लिए कोई खाता नहीं मिला। कृपया नया खाता बनाएं।' : 'No account found with this email. Please switch to Create Account.';
      } else if (code === 'auth/unauthorized-domain') {
        msg =
          lang === 'hi'
            ? `डोमेन (${host}) Firebase Auth में अधिकृत नहीं है।`
            : `Domain "${host}" is not authorized in Firebase Authentication -> Settings -> Authorized domains.`;
      } else if (code === 'auth/operation-not-allowed') {
        msg =
          lang === 'hi'
            ? 'Email/Password साइन-इन Firebase Console में अक्षम है। कृपया Google से लॉगिन करें।'
            : 'Email/Password sign-in is disabled in Firebase Console. Please enable it or use Google Sign-In.';
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  // Finalize role and enter app
  const handleFinalizeAndEnter = () => {
    if (!authenticatedUser) {
      setStep('auth');
      setError(lang === 'hi' ? 'कृपया पहले अपना खाता चुनकर साइन इन करें।' : 'Please sign in with your account first.');
      return;
    }

    const finalUser: FirebaseUser = {
      ...authenticatedUser,
      role: selectedRole,
      customerType: selectedRole === 'user' ? customerType : undefined,
      businessSize: selectedRole === 'user' && customerType === 'business' ? businessSize : undefined,
      pickerVehicle: selectedRole === 'picker' ? pickerVehicle : undefined,
      isActive: true,
      isOnDuty: selectedRole === 'picker' ? true : undefined
    };

    recordUserLoginToFirestore(finalUser);
    syncUserProfileToFirestore(finalUser);
    onSuccess(finalUser);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-7 shadow-2xl border-2 border-slate-200 space-y-4 sm:space-y-5 my-auto max-h-[95vh] overflow-y-auto">
        
        {/* Top Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 flex items-center justify-center text-white font-black text-sm shadow-xs">
              SP
            </div>
            <div>
              <h3 className="text-base font-black font-display text-slate-950">
                {step === 'auth' ? (lang === 'hi' ? 'लॉगिन / पंजीकरण' : 'Login / Sign Up') : (lang === 'hi' ? 'अपनी भूमिका चुनें' : 'Select Your Role & Preferences')}
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">
                {step === 'auth' 
                  ? (lang === 'hi' ? 'सत्यापित आधिकारिक कबाड़ रीसाइक्लिंग नेटवर्क' : 'Verified official doorstep scrap recycling network')
                  : (lang === 'hi' ? 'स्क्रैपपे रोल चयन व वाहन विन्यास' : 'Tailored interface for scrap sellers and pickup partners')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center text-xs font-bold transition-colors cursor-pointer"
          >
            ✕
          </button>
        </div>

        {error && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl p-3 space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{error}</span>
            </div>
            {googlePopupBlockedInfo && typeof window !== 'undefined' && (
              <div className="pl-6">
                {window.self !== window.top ? (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px]"
                  >
                    <span>{lang === 'hi' ? 'नए टैब में खोलें' : 'Open in New Tab to Pick Gmail'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleGoogleRedirectSignIn}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
                  >
                    <span>{lang === 'hi' ? 'फुल-पेज Google रीडायरेक्ट आज़माएं' : 'Use Full-Page Google Redirect'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* STEP 1: LOGIN / SIGN UP */}
        {step === 'auth' && (
          <div className="space-y-4">
            {/* Quick Google Sign In */}
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="w-full py-3 px-4 rounded-2xl border-2 border-slate-200 hover:border-emerald-600 bg-white hover:bg-emerald-50/40 text-slate-900 font-bold text-xs sm:text-sm shadow-xs flex items-center justify-center gap-3 transition-all cursor-pointer disabled:opacity-50"
            >
              <svg className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
              </svg>
              <span>{loading ? (lang === 'hi' ? 'कनेक्ट हो रहा है...' : 'Connecting...') : (lang === 'hi' ? 'गूगल से जारी रखें' : 'Continue with Google')}</span>
            </button>

            <div className="flex items-center gap-3">
              <div className="flex-1 h-px bg-slate-200"></div>
              <span className="text-[11px] text-slate-400 font-bold uppercase tracking-wider">
                {lang === 'hi' ? 'या ईमेल से लॉगिन' : 'Or Email Login'}
              </span>
              <div className="flex-1 h-px bg-slate-200"></div>
            </div>

            {/* Sign In vs Register Tabs */}
            <div className="flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => { setAuthMode('signin'); setError(null); }}
                className={`flex-1 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  authMode === 'signin' ? 'bg-white text-slate-950 shadow-2xs font-black' : 'text-slate-500'
                }`}
              >
                {lang === 'hi' ? 'साइन इन' : 'Sign In'}
              </button>
              <button
                type="button"
                onClick={() => { setAuthMode('register'); setError(null); }}
                className={`flex-1 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  authMode === 'register' ? 'bg-white text-slate-950 shadow-2xs font-black' : 'text-slate-500'
                }`}
              >
                {lang === 'hi' ? 'नया खाता बनाएं' : 'Create Account'}
              </button>
            </div>

            <form onSubmit={handleEmailAuth} className="space-y-3">
              {authMode === 'register' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                    {lang === 'hi' ? 'पूरा नाम' : 'Your Full Name'}
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={lang === 'hi' ? 'अपना पूरा नाम दर्ज करें' : 'Enter your full name'}
                    className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-200 text-xs font-bold focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  {lang === 'hi' ? 'ईमेल पता' : 'Email Address'}
                </label>
                <div className="relative flex items-center">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="user@scrappay.com"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border-2 border-slate-200 text-xs font-bold focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  {lang === 'hi' ? 'पासवर्ड' : 'Password'}
                </label>
                <div className="relative flex items-center">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl border-2 border-slate-200 text-xs font-bold focus:border-emerald-600 focus:outline-none font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs sm:text-sm shadow-md shadow-emerald-600/30 transition-all cursor-pointer mt-1 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                <span>
                  {loading
                    ? (lang === 'hi' ? 'प्रक्रिया जारी...' : 'Processing...')
                    : authMode === 'signin'
                    ? (lang === 'hi' ? 'साइन इन करें' : 'Sign In')
                    : (lang === 'hi' ? 'खाता बनाएं' : 'Create Account')}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        )}

        {/* STEP 2: FLOWCHART ROLE & PREFERENCE SELECTION */}
        {step === 'role_select' && (
          <div className="space-y-4">
            
            {/* Step 2.1: Select Your Role (User vs Picker) */}
            <div>
              <label className="block text-[11px] font-black text-slate-800 uppercase tracking-wider mb-2">
                1. {lang === 'hi' ? 'अपनी मुख्य भूमिका चुनें' : 'Select Your Role'}
              </label>

              <div className="grid grid-cols-2 gap-3">
                {/* Branch A: User */}
                <button
                  type="button"
                  onClick={() => setSelectedRole('user')}
                  className={`p-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer flex flex-col justify-between ${
                    selectedRole === 'user'
                      ? 'border-emerald-600 bg-emerald-50/70 shadow-sm ring-2 ring-emerald-600/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between w-full mb-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-black">
                      <User className="w-4 h-4" />
                    </div>
                    {selectedRole === 'user' && (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    )}
                  </div>
                  <div>
                    <h4 className="text-sm font-black text-slate-900">
                      {lang === 'hi' ? 'उपयोगकर्ता (User)' : 'User / Customer'}
                    </h4>
                    <p className="text-[10px] text-slate-500 font-medium leading-tight mt-0.5">
                      {lang === 'hi' ? 'कबाड़ बेचें व नकद कमाएं' : 'Sell scrap & earn instant cash at doorstep'}
                    </p>
                  </div>
                </button>

                {/* Branch B: Picker */}
                <button
                  type="button"
                  onClick={() => setSelectedRole('picker')}
                  className={`p-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer flex flex-col justify-between ${
                    selectedRole === 'picker'
                      ? 'border-emerald-600 bg-emerald-50/70 shadow-sm ring-2 ring-emerald-600/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between w-full mb-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-600 text-white flex items-center justify-center font-black">
                      <Truck className="w-4 h-4" />
                    </div>
                    {selectedRole === 'picker' && (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    )}
                  </div>
                  <div>
                    <h4 className="text-sm font-black text-slate-900">
                      {lang === 'hi' ? 'पिकर बॉय (Picker)' : 'Picker / Driver'}
                    </h4>
                    <p className="text-[10px] text-slate-500 font-medium leading-tight mt-0.5">
                      {lang === 'hi' ? 'कबाड़ एकत्र करें व मार्ग संभालें' : 'Manage pickup routes, weigh & collect scrap'}
                    </p>
                  </div>
                </button>
              </div>
            </div>

            {/* Step 2.2: Sub-options based on flowchart */}
            {selectedRole === 'user' ? (
              <div className="space-y-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                {/* Select User Type: Household vs Business Owner */}
                <div>
                  <label className="block text-[11px] font-black text-slate-800 uppercase tracking-wider mb-1.5">
                    2. {lang === 'hi' ? 'उपयोगकर्ता प्रकार चुनें' : 'Select User Type'}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCustomerType('household')}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                        customerType === 'household'
                          ? 'border-emerald-600 bg-white text-emerald-950 font-black shadow-2xs'
                          : 'border-slate-200 bg-white/70 text-slate-600'
                      }`}
                    >
                      <Home className="w-4 h-4 text-emerald-600 shrink-0" />
                      <div>
                        <div className="text-xs font-bold">{lang === 'hi' ? 'घरेलू (Household)' : 'Household'}</div>
                        <div className="text-[9px] text-slate-400">{lang === 'hi' ? 'घर व अपार्टमेंट' : 'Homes & residential'}</div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCustomerType('business')}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                        customerType === 'business'
                          ? 'border-emerald-600 bg-white text-emerald-950 font-black shadow-2xs'
                          : 'border-slate-200 bg-white/70 text-slate-600'
                      }`}
                    >
                      <Building className="w-4 h-4 text-emerald-600 shrink-0" />
                      <div>
                        <div className="text-xs font-bold">{lang === 'hi' ? 'व्यवसाय (Business)' : 'Business Owner'}</div>
                        <div className="text-[9px] text-slate-400">{lang === 'hi' ? 'दुकान व संस्थान' : 'Commercial & retail'}</div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* If Business Owner: Select Business Size */}
                {customerType === 'business' && (
                  <div className="pt-2 border-t border-slate-200">
                    <label className="block text-[11px] font-black text-slate-800 uppercase tracking-wider mb-1.5">
                      3. {lang === 'hi' ? 'व्यापार का आकार चुनें' : 'Select Business Size'}
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setBusinessSize('small')}
                        className={`p-2 rounded-xl border text-center transition-all cursor-pointer ${
                          businessSize === 'small'
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-950 font-black'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <div className="text-xs font-bold">{lang === 'hi' ? 'छोटा' : 'Small'}</div>
                        <div className="text-[9px] text-slate-500">&lt;100 kg/mo</div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setBusinessSize('medium')}
                        className={`p-2 rounded-xl border text-center transition-all cursor-pointer ${
                          businessSize === 'medium'
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-950 font-black'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <div className="text-xs font-bold">{lang === 'hi' ? 'मध्यम' : 'Medium'}</div>
                        <div className="text-[9px] text-slate-500">100-500 kg</div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setBusinessSize('large')}
                        className={`p-2 rounded-xl border text-center transition-all cursor-pointer ${
                          businessSize === 'large'
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-950 font-black'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <div className="text-xs font-bold">{lang === 'hi' ? 'बड़ा' : 'Large'}</div>
                        <div className="text-[9px] text-slate-500">&gt;500 kg/mo</div>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* Picker Branch: Select Your Vehicle */
              <div className="space-y-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                <label className="block text-[11px] font-black text-slate-800 uppercase tracking-wider mb-1.5">
                  2. {lang === 'hi' ? 'अपना वाहन चुनें' : 'Select Your Vehicle'}
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {/* Option 1: Cycle */}
                  <button
                    type="button"
                    onClick={() => setPickerVehicle('cycle')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                      pickerVehicle === 'cycle'
                        ? 'border-emerald-600 bg-white text-emerald-950 font-black shadow-2xs'
                        : 'border-slate-200 bg-white/70 text-slate-600'
                    }`}
                  >
                    <span className="text-lg">🚲</span>
                    <div>
                      <div className="text-xs font-bold">{lang === 'hi' ? 'साइकिल' : 'Cycle'}</div>
                      <div className="text-[9px] text-slate-400">Cap: ~50 kg</div>
                    </div>
                  </button>

                  {/* Option 2: Thela (Handcart) */}
                  <button
                    type="button"
                    onClick={() => setPickerVehicle('thela')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                      pickerVehicle === 'thela'
                        ? 'border-emerald-600 bg-white text-emerald-950 font-black shadow-2xs'
                        : 'border-slate-200 bg-white/70 text-slate-600'
                    }`}
                  >
                    <span className="text-lg">🛒</span>
                    <div>
                      <div className="text-xs font-bold">{lang === 'hi' ? 'ठेला' : 'Thela (Handcart)'}</div>
                      <div className="text-[9px] text-slate-400">Cap: ~250 kg</div>
                    </div>
                  </button>

                  {/* Option 3: Auto */}
                  <button
                    type="button"
                    onClick={() => setPickerVehicle('auto')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                      pickerVehicle === 'auto'
                        ? 'border-emerald-600 bg-white text-emerald-950 font-black shadow-2xs'
                        : 'border-slate-200 bg-white/70 text-slate-600'
                    }`}
                  >
                    <span className="text-lg">🛺</span>
                    <div>
                      <div className="text-xs font-bold">{lang === 'hi' ? 'ऑटो' : 'Auto (3-Wheeler)'}</div>
                      <div className="text-[9px] text-slate-400">Cap: ~600 kg</div>
                    </div>
                  </button>

                  {/* Option 4: Pickup */}
                  <button
                    type="button"
                    onClick={() => setPickerVehicle('pickup')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                      pickerVehicle === 'pickup'
                        ? 'border-emerald-600 bg-white text-emerald-950 font-black shadow-2xs'
                        : 'border-slate-200 bg-white/70 text-slate-600'
                    }`}
                  >
                    <span className="text-lg">🛻</span>
                    <div>
                      <div className="text-xs font-bold">{lang === 'hi' ? 'पिकअप' : 'Pickup (Mini-Truck)'}</div>
                      <div className="text-[9px] text-slate-400">Cap: ~1,500 kg</div>
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* Step 3: Enter ScrapPay App */}
            <button
              type="button"
              onClick={handleFinalizeAndEnter}
              className="w-full py-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm shadow-md shadow-emerald-600/30 transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <span>{lang === 'hi' ? 'स्क्रैपपे ऐप में प्रवेश करें' : 'Enter ScrapPay App'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}

      </div>
    </div>
  );
}
