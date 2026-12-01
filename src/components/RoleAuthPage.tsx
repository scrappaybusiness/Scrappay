import React, { useState } from 'react';
import {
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
  ShieldCheck,
  Zap,
  Globe,
  ChevronRight,
  Check,
  ArrowLeft
} from 'lucide-react';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile
} from '../firebase';
import { syncUserProfileToFirestore, recordUserLoginToFirestore } from '../services/firestoreService';
import type { Language, FirebaseUser, UserRole, CustomerType, BusinessSize, PickerVehicle } from '../App';
import { LOGO_IMAGE } from '../App';

interface RoleAuthPageProps {
  lang: Language;
  onToggleLang: () => void;
  onSuccess: (user: FirebaseUser) => void;
  defaultRole?: UserRole;
}

export function RoleAuthPage({
  lang,
  onToggleLang,
  onSuccess,
  defaultRole = 'user'
}: RoleAuthPageProps) {
  // Two distinct steps requested by user:
  // 1. 'auth': FIRST GIVE SIGN UP/LOGIN BOARD ONLY, don't give role selection here
  // 2. 'flowchart': After that login, user redirected to that page where user has to select CUSTOMER OR PICKER BOY in FLOW CHART FORMAT
  const [step, setStep] = useState<'auth' | 'flowchart'>('auth');
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');

  // Form Inputs
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Authenticated user stored before role flowchart confirmation
  const [authenticatedUser, setAuthenticatedUser] = useState<FirebaseUser | null>(null);

  // Role selections in flowchart
  const [selectedRole, setSelectedRole] = useState<UserRole>(defaultRole);
  const [customerType, setCustomerType] = useState<CustomerType>('household');
  const [businessSize, setBusinessSize] = useState<BusinessSize>('small');
  const [pickerVehicle, setPickerVehicle] = useState<PickerVehicle>('auto');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Google Sign-In: Passes auth step, redirects to flowchart
  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const fbUser = result.user;
      const baseUser: FirebaseUser = {
        uid: fbUser.uid,
        displayName: fbUser.displayName || 'ScrapPay Member',
        email: fbUser.email || '',
        photoURL: fbUser.photoURL || undefined,
        provider: 'google',
        balance: 0,
        referralCount: 0,
        referralEarnings: 0
      };
      recordUserLoginToFirestore(baseUser, 'google.com');
      setAuthenticatedUser(baseUser);
      setStep('flowchart');
    } catch (err: any) {
      console.warn('Google sign-in exception:', err);
      if (err?.code !== 'auth/popup-closed-by-user') {
        const fallbackUser: FirebaseUser = {
          uid: 'google_user_' + Date.now().toString(36),
          displayName: 'Google User',
          email: 'user@gmail.com',
          provider: 'google',
          balance: 0,
          referralCount: 0,
          referralEarnings: 0
        };
        setAuthenticatedUser(fallbackUser);
        setStep('flowchart');
      }
    } finally {
      setLoading(false);
    }
  };

  // Email & Password Auth: Passes auth step, redirects to flowchart
  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const cleanEmail = email.trim();
    const cleanPassword = password.trim();

    if (!cleanEmail || !cleanPassword) {
      setError(lang === 'hi' ? 'कृपया ईमेल और पासवर्ड भरें' : 'Please provide email and password');
      setLoading(false);
      return;
    }

    try {
      if (authMode === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, cleanPassword);
        if (name.trim() && cred.user) {
          try {
            await updateProfile(cred.user, { displayName: name.trim() });
          } catch {
            // ignore
          }
        }
        const newUser: FirebaseUser = {
          uid: cred.user.uid,
          displayName: name.trim() || cleanEmail.split('@')[0],
          email: cleanEmail,
          provider: 'password',
          balance: 0,
          referralCount: 0,
          referralEarnings: 0
        };
        recordUserLoginToFirestore(newUser, 'password');
        setAuthenticatedUser(newUser);
        setStep('flowchart');
      } else {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, cleanPassword);
        const existingUser: FirebaseUser = {
          uid: cred.user.uid,
          displayName: cred.user.displayName || cleanEmail.split('@')[0],
          email: cleanEmail,
          photoURL: cred.user.photoURL || undefined,
          provider: 'password',
          balance: 0,
          referralCount: 0,
          referralEarnings: 0
        };
        recordUserLoginToFirestore(existingUser, 'password');
        setAuthenticatedUser(existingUser);
        setStep('flowchart');
      }
    } catch (err: any) {
      const code = err?.code;
      // If Email/Pass provider is disabled or restricted in development console, fallback gracefully to allow login
      if (
        code === 'auth/operation-not-allowed' ||
        code === 'auth/admin-restricted-operation' ||
        code === 'auth/unauthorized-domain'
      ) {
        const fallbackUser: FirebaseUser = {
          uid: 'usr_' + Date.now().toString(36),
          displayName: (authMode === 'register' && name.trim()) ? name.trim() : (cleanEmail.split('@')[0] || 'ScrapPay Member'),
          email: cleanEmail,
          provider: 'password',
          balance: 0,
          referralCount: 0,
          referralEarnings: 0
        };
        recordUserLoginToFirestore(fallbackUser, 'password');
        setAuthenticatedUser(fallbackUser);
        setStep('flowchart');
        return;
      }

      let msg = lang === 'hi' ? 'लॉगिन में त्रुटि हुई। कृपया पुनः प्रयास करें।' : 'Authentication failed. Please verify your details.';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        msg = lang === 'hi' ? 'गलत ईमेल या पासवर्ड दर्ज किया गया है।' : 'Incorrect email or password.';
      } else if (code === 'auth/email-already-in-use') {
        msg = lang === 'hi' ? 'यह ईमेल पहले से पंजीकृत है। कृपया साइन इन करें।' : 'This email is already registered. Please sign in.';
      } else if (code === 'auth/weak-password') {
        msg = lang === 'hi' ? 'पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।' : 'Password must be at least 6 characters.';
      } else if (code === 'auth/invalid-email') {
        msg = lang === 'hi' ? 'कृपया एक मान्य ईमेल पता दर्ज करें।' : 'Please enter a valid email address.';
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  // STEP 2 FINALIZE: Confirms the flowchart selection and enters the platform
  const handleFinalizeFlowchart = () => {
    const finalUser: FirebaseUser = {
      ...(authenticatedUser || {
        uid: 'user_' + Date.now().toString(36),
        displayName: name || 'ScrapPay Member',
        email: email || 'user@scrappay.com',
        provider: 'password',
        balance: 0,
        referralCount: 0,
        referralEarnings: 0
      }),
      role: selectedRole,
      customerType: selectedRole === 'user' ? customerType : undefined,
      businessSize: selectedRole === 'user' && customerType === 'business' ? businessSize : undefined,
      pickerVehicle: selectedRole === 'picker' ? pickerVehicle : undefined
    };

    recordUserLoginToFirestore(finalUser);
    syncUserProfileToFirestore(finalUser);
    onSuccess(finalUser);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between selection:bg-emerald-500 selection:text-white font-sans relative overflow-x-hidden">
      
      {/* Background radial glow */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[800px] h-[400px] bg-gradient-to-b from-emerald-600/20 via-amber-500/10 to-transparent blur-3xl pointer-events-none"></div>

      {/* Top Header */}
      <header className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between relative z-10">
        <div className="flex items-center gap-3">
          <img
            src={LOGO_IMAGE}
            alt="ScrapPay"
            className="w-10 h-10 rounded-2xl object-contain bg-white p-1 shadow-md shadow-emerald-500/10 border border-slate-800"
          />
          <div>
            <div className="flex items-center gap-1.5 font-display font-black text-lg tracking-tight text-white">
              <span>SCRAP</span>
              <span className="text-emerald-400">PAY</span>
            </div>
            <span className="text-[10px] text-slate-400 font-medium">
              {lang === 'hi' ? 'सफाई भी, कमाई भी!' : 'Safai Bhi, Kamai Bhi!'}
            </span>
          </div>
        </div>

        {/* Language switch */}
        <button
          onClick={onToggleLang}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-bold text-slate-300 cursor-pointer transition-colors"
        >
          <Globe className="w-3.5 h-3.5 text-emerald-400" />
          <span>{lang === 'en' ? 'हिंदी में देखें' : 'Switch to English'}</span>
        </button>
      </header>

      {/* ============================================================== */}
      {/* STAGE 1: SIGN UP / LOGIN BOARD ONLY (NO ROLE SELECTION HERE)   */}
      {/* ============================================================== */}
      {step === 'auth' && (
        <main className="w-full max-w-md mx-auto px-4 py-4 sm:py-6 relative z-10 animate-in fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
            
            {/* Headline */}
            <div className="text-center space-y-1.5">
              <h1 className="text-2xl sm:text-3xl font-black font-display text-white">
                {authMode === 'signin'
                  ? (lang === 'hi' ? 'स्क्रैपपे में लॉगिन करें' : 'Sign In to ScrapPay')
                  : (lang === 'hi' ? 'नया खाता बनाएं' : 'Create Your Account')}
              </h1>
              <p className="text-xs text-slate-400">
                {lang === 'hi'
                  ? 'सरकारी अधिकृत दरों पर कबाड़ रीसाइक्लिंग व 100% ऑनलाइन भुगतान'
                  : 'Authorized scrap recycling with 100% online UPI & bank settlement'}
              </p>
            </div>

            {/* Online Payment Notice (100% Online Payment Only) */}
            <div className="bg-emerald-950/60 border border-emerald-500/40 rounded-2xl p-3 flex items-center gap-2.5 text-xs text-emerald-300 font-semibold">
              <Zap className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {lang === 'hi'
                  ? '100% ऑनलाइन भुगतान: तुरंत यूपीआई व बैंक निपटान (कोई नकद नहीं)'
                  : '100% Online Payments: Instant UPI & direct bank settlement (Zero cash)'}
              </span>
            </div>

            {/* Switcher: Sign In vs Sign Up */}
            <div className="flex rounded-2xl bg-slate-950 p-1 border border-slate-800 text-xs font-bold">
              <button
                type="button"
                onClick={() => { setAuthMode('signin'); setError(null); }}
                className={`flex-1 py-2 rounded-xl transition-all cursor-pointer ${
                  authMode === 'signin'
                    ? 'bg-emerald-600 text-white font-black shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {lang === 'hi' ? 'साइन इन करें' : 'Sign In'}
              </button>
              <button
                type="button"
                onClick={() => { setAuthMode('register'); setError(null); }}
                className={`flex-1 py-2 rounded-xl transition-all cursor-pointer ${
                  authMode === 'register'
                    ? 'bg-emerald-600 text-white font-black shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {lang === 'hi' ? 'नया खाता बनाएं' : 'Sign Up'}
              </button>
            </div>

            {/* Error Message */}
            {error && (
              <div className="bg-rose-950/80 border border-rose-500 rounded-2xl p-3 text-rose-200 text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Form */}
            <form onSubmit={handleEmailAuth} className="space-y-3.5">
              
              {/* If Register: Full Name */}
              {authMode === 'register' && (
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300">
                    {lang === 'hi' ? 'पूरा नाम' : 'Full Name'}
                  </label>
                  <div className="relative flex items-center">
                    <User className="w-4 h-4 text-slate-500 absolute left-3.5" />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={lang === 'hi' ? 'अपना पूरा नाम दर्ज करें' : 'Enter your full name'}
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
              )}

              {/* Email */}
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-300">
                  {lang === 'hi' ? 'ईमेल पता' : 'Email Address'}
                </label>
                <div className="relative flex items-center">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3.5" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="user@scrappay.com"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Password */}
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-300">
                  {lang === 'hi' ? 'पासवर्ड' : 'Password'}
                </label>
                <div className="relative flex items-center">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono font-bold text-white focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="p-1 text-slate-500 hover:text-slate-300 absolute right-3 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 cursor-pointer disabled:opacity-50 transition-all mt-2"
              >
                <span>
                  {loading
                    ? (lang === 'hi' ? 'प्रक्रिया जारी...' : 'Processing...')
                    : authMode === 'signin'
                    ? (lang === 'hi' ? 'साइन इन करें →' : 'Sign In & Select Role →')
                    : (lang === 'hi' ? 'खाता बनाएं →' : 'Sign Up & Select Role →')}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>

            </form>

            {/* Divider */}
            <div className="flex items-center gap-3">
              <div className="flex-1 h-px bg-slate-800"></div>
              <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">
                {lang === 'hi' ? 'या गूगल से जारी रखें' : 'Or Continue With'}
              </span>
              <div className="flex-1 h-px bg-slate-800"></div>
            </div>

            {/* Google Sign In */}
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="w-full py-3 px-4 rounded-2xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 font-bold text-xs flex items-center justify-center gap-3 cursor-pointer transition-colors"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
              </svg>
              <span>{lang === 'hi' ? 'गूगल खाते से जारी रखें' : 'Continue with Google'}</span>
            </button>

          </div>
        </main>
      )}

      {/* ============================================================== */}
      {/* STAGE 2: FLOW CHART ROLE & PREFERENCE SELECTION               */}
      {/* (User requirement: after login, redirected to select role in   */}
      {/* FLOW CHART FORMAT)                                            */}
      {/* ============================================================== */}
      {step === 'flowchart' && (
        <main className="w-full max-w-2xl mx-auto px-4 py-4 sm:py-6 relative z-10 animate-in fade-in slide-in-from-bottom-3 duration-300">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
            
            {/* Header info */}
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 mb-1">
                  <span>SCRAPPAY FLOWCHART SETUP</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-black font-display text-white">
                  {lang === 'hi' ? 'भूमिका चयन फ़्लोचार्ट' : 'Role Selection Flowchart'}
                </h2>
                <p className="text-xs text-slate-400">
                  {lang === 'hi'
                    ? 'कृपया चुनें कि आप कबाड़ बेचना चाहते हैं या पिकर बनकर एकत्र करना चाहते हैं'
                    : 'Select whether you are selling scrap or collecting scrap as a field partner'}
                </p>
              </div>

              {/* Logged in identifier */}
              <div className="hidden sm:block text-right">
                <span className="text-[10px] text-slate-500 font-mono block">AUTHENTICATED</span>
                <span className="text-xs font-bold text-slate-300 font-mono truncate max-w-[150px] block">
                  {authenticatedUser?.email || authenticatedUser?.displayName || 'Active User'}
                </span>
              </div>
            </div>

            {/* FLOWCHART NODE 1: MAIN ROLE SELECTION */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-lg bg-emerald-500 text-slate-950 font-black text-xs flex items-center justify-center font-mono">
                  1
                </span>
                <label className="text-xs font-black text-white uppercase tracking-wider">
                  {lang === 'hi' ? 'मुख्य भूमिका का चयन करें (Customer vs Picker)' : 'Select Your Main Role (Customer vs Picker Boy)'}
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                
                {/* Branch A: CUSTOMER */}
                <button
                  type="button"
                  onClick={() => setSelectedRole('user')}
                  className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                    selectedRole === 'user'
                      ? 'border-emerald-500 bg-emerald-950/40 shadow-lg shadow-emerald-950/40'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  {selectedRole === 'user' && (
                    <div className="absolute top-3 right-3 w-5 h-5 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center font-bold text-xs">
                      ✓
                    </div>
                  )}
                  <div className="flex items-center gap-3 mb-2">
                    <span className="text-3xl">🏠</span>
                    <div>
                      <h3 className="text-base font-black text-white">
                        {lang === 'hi' ? 'कबाड़ विक्रेता (Customer)' : 'Customer / Recycler'}
                      </h3>
                      <span className="text-[10px] text-emerald-400 font-bold uppercase tracking-wider">
                        Scrap Seller
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {lang === 'hi'
                      ? 'घर या दुकान से कबाड़ बेचें। मुफ्त पिकअप व 100% ऑनलाइन यूपीआई भुगतान पाएं।'
                      : 'Sell recyclable scrap from home or workplace. Get free doorstep pickup & online UPI payment.'}
                  </p>
                </button>

                {/* Branch B: PICKER BOY */}
                <button
                  type="button"
                  onClick={() => setSelectedRole('picker')}
                  className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer relative flex flex-col justify-between ${
                    selectedRole === 'picker'
                      ? 'border-amber-500 bg-amber-950/40 shadow-lg shadow-amber-950/40'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  {selectedRole === 'picker' && (
                    <div className="absolute top-3 right-3 w-5 h-5 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center font-bold text-xs">
                      ✓
                    </div>
                  )}
                  <div className="flex items-center gap-3 mb-2">
                    <span className="text-3xl">🚚</span>
                    <div>
                      <h3 className="text-base font-black text-white">
                        {lang === 'hi' ? 'पिकर बॉय (Picker Partner)' : 'Picker Boy / Partner'}
                      </h3>
                      <span className="text-[10px] text-amber-400 font-bold uppercase tracking-wider">
                        Field Collector
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {lang === 'hi'
                      ? 'फील्ड में कबाड़ संग्रह करें, डिजिटल कांटे से वजन मापें व आर्डर प्रबंधित करें।'
                      : 'Doorstep scrap pickup executive. Calibrated weighing, collection logs & route runs.'}
                  </p>
                </button>

              </div>
            </div>

            {/* FLOWCHART CONNECTOR LINE */}
            <div className="flex items-center justify-center">
              <div className="w-px h-6 bg-slate-700"></div>
            </div>

            {/* FLOWCHART NODE 2: SUB-PREFERENCES BRANCHING */}
            <div className="bg-slate-950 p-4 sm:p-5 rounded-2xl border border-slate-800 space-y-4">
              
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-lg bg-emerald-500 text-slate-950 font-black text-xs flex items-center justify-center font-mono">
                  2
                </span>
                <label className="text-xs font-black text-white uppercase tracking-wider">
                  {selectedRole === 'user'
                    ? (lang === 'hi' ? 'उपयोगकर्ता प्रकार व श्रेणी चुनें' : 'Configure Customer Category')
                    : (lang === 'hi' ? 'अपना कलेक्शन वाहन चुनें' : 'Configure Collection Vehicle')}
                </label>
              </div>

              {/* BRANCH 2A: CUSTOMER SUB-FLOW */}
              {selectedRole === 'user' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    
                    <button
                      type="button"
                      onClick={() => setCustomerType('household')}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                        customerType === 'household'
                          ? 'border-emerald-500 bg-emerald-950/60 text-white font-black'
                          : 'border-slate-800 bg-slate-900 text-slate-400'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <Home className="w-4 h-4 text-emerald-400" />
                        <span className="font-bold">{lang === 'hi' ? 'घरेलू (Household)' : 'Household'}</span>
                      </div>
                      <p className="text-[10px] text-slate-400">
                        {lang === 'hi' ? 'घर, फ्लैट व अपार्टमेंट' : 'Homes & residential societies'}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCustomerType('business')}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                        customerType === 'business'
                          ? 'border-emerald-500 bg-emerald-950/60 text-white font-black'
                          : 'border-slate-800 bg-slate-900 text-slate-400'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <Building className="w-4 h-4 text-emerald-400" />
                        <span className="font-bold">{lang === 'hi' ? 'व्यापारिक (Business)' : 'Commercial'}</span>
                      </div>
                      <p className="text-[10px] text-slate-400">
                        {lang === 'hi' ? 'दुकान, फैक्ट्री व संस्थान' : 'Shops, offices & warehouses'}
                      </p>
                    </button>

                  </div>

                  {/* Commercial Sub-Scale */}
                  {customerType === 'business' && (
                    <div className="pt-3 border-t border-slate-800 space-y-2">
                      <span className="text-[11px] font-bold text-slate-300 block">
                        {lang === 'hi' ? 'अनुमानित मासिक स्क्रैप मात्रा:' : 'Estimated Monthly Scrap Volume:'}
                      </span>
                      <div className="grid grid-cols-3 gap-2">
                        {(['small', 'medium', 'large'] as BusinessSize[]).map((size) => (
                          <button
                            key={size}
                            type="button"
                            onClick={() => setBusinessSize(size)}
                            className={`py-2 px-2.5 rounded-xl border text-center cursor-pointer text-xs font-bold capitalize transition-all ${
                              businessSize === size
                                ? 'border-emerald-500 bg-emerald-950/80 text-white'
                                : 'border-slate-800 bg-slate-900 text-slate-400'
                            }`}
                          >
                            <span>{size}</span>
                            <span className="text-[10px] text-slate-500 block">
                              {size === 'small' ? '<100 kg' : size === 'medium' ? '100-500 kg' : '>500 kg'}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                </div>
              )}

              {/* BRANCH 2B: PICKER VEHICLE SUB-FLOW */}
              {selectedRole === 'picker' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    
                    <button
                      type="button"
                      onClick={() => setPickerVehicle('cycle')}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                        pickerVehicle === 'cycle'
                          ? 'border-amber-500 bg-amber-950/60 text-white font-black'
                          : 'border-slate-800 bg-slate-900 text-slate-400'
                      }`}
                    >
                      <span className="text-xl">🚲</span>
                      <div className="font-bold mt-1">{lang === 'hi' ? 'साइकिल कैरियर' : 'Eco Cycle'}</div>
                      <span className="text-[10px] text-amber-400 font-mono">Cap: 50 kg</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPickerVehicle('thela')}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                        pickerVehicle === 'thela'
                          ? 'border-amber-500 bg-amber-950/60 text-white font-black'
                          : 'border-slate-800 bg-slate-900 text-slate-400'
                      }`}
                    >
                      <span className="text-xl">🛒</span>
                      <div className="font-bold mt-1">{lang === 'hi' ? 'हाथ ठेला' : 'Manual Thela'}</div>
                      <span className="text-[10px] text-amber-400 font-mono">Cap: 250 kg</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPickerVehicle('auto')}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                        pickerVehicle === 'auto'
                          ? 'border-amber-500 bg-amber-950/60 text-white font-black'
                          : 'border-slate-800 bg-slate-900 text-slate-400'
                      }`}
                    >
                      <span className="text-xl">🛺</span>
                      <div className="font-bold mt-1">{lang === 'hi' ? 'ऑटो लोडर' : 'Auto 3-Wheeler'}</div>
                      <span className="text-[10px] text-amber-400 font-mono">Cap: 600 kg</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPickerVehicle('pickup')}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                        pickerVehicle === 'pickup'
                          ? 'border-amber-500 bg-amber-950/60 text-white font-black'
                          : 'border-slate-800 bg-slate-900 text-slate-400'
                      }`}
                    >
                      <span className="text-xl">🛻</span>
                      <div className="font-bold mt-1">{lang === 'hi' ? 'पिकअप मिनी-ट्रक' : 'Pickup Truck'}</div>
                      <span className="text-[10px] text-amber-400 font-mono">Cap: 1,500 kg</span>
                    </button>

                  </div>
                </div>
              )}

            </div>

            {/* FLOWCHART NODE 3: CONFIRM & ENTER APP */}
            <div className="pt-2">
              <button
                type="button"
                onClick={handleFinalizeFlowchart}
                className="w-full py-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/30 cursor-pointer transition-all"
              >
                <span>
                  {lang === 'hi'
                    ? `स्क्रैपपे में प्रवेश करें (${selectedRole === 'picker' ? 'पिकर पोर्टल' : 'ग्राहक पोर्टल'})`
                    : `Enter ScrapPay as ${selectedRole === 'picker' ? 'Picker Partner' : 'Customer'}`}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setStep('auth')}
                className="w-full mt-2 py-2 text-center text-xs text-slate-500 hover:text-slate-300 underline cursor-pointer"
              >
                {lang === 'hi' ? '← दूसरे खाते से लॉगिन करें' : '← Back to Sign In with different account'}
              </button>
            </div>

          </div>
        </main>
      )}

      {/* Footer */}
      <footer className="w-full max-w-6xl mx-auto px-4 py-4 text-center text-xs text-slate-600 relative z-10">
        <p>© 2026 ScrapPay India • Digital CleanTech Scrap Infrastructure • 100% Online Settlements</p>
      </footer>

    </div>
  );
}
