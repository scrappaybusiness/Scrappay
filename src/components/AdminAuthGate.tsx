import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  Lock,
  KeyRound,
  Mail,
  AlertTriangle,
  CheckCircle2,
  LogOut,
  ArrowLeft,
  Fingerprint,
  RefreshCw,
  Copy,
  UserCheck
} from 'lucide-react';
import {
  auth,
  createGoogleAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged,
  getMultiFactorResolver,
  TotpMultiFactorGenerator,
  sendEmailVerification,
  requestGmailSendToken,
  type MultiFactorResolver,
  type TotpSecret,
  type FirebaseSDKUser
} from '../firebase';
import {
  fetchAdminSessionStatus,
  bootstrapSuperAdminAccount,
  acceptAdminInvite,
  generateAdminTotpSecret,
  finalizeAdminTotpEnrollment,
  performStepUpReauth,
  submitSelfRevokeOrUnrevokeRequest,
  fetchMyRevocationRequests,
  subscribeMyRevocationRequests,
  probeAndGrantPreviewSessionAccess,
  triggerEmergencySuperAdminRecovery,
  type AdminSessionStatusResult
} from '../services/adminAuthService';
import type { AdminRevocationRequestRecord, AdminUserRecord } from '../types/adminAuth';

interface AdminAuthGateProps {
  onVerifiedAdmin: (admin: AdminUserRecord) => void;
  onExitAdmin: () => void;
  initialGateMode?: 'login' | 'accept_invite';
  initialInvitationId?: string;
}

export const AdminAuthGate: React.FC<AdminAuthGateProps> = ({
  onVerifiedAdmin,
  onExitAdmin,
  initialGateMode = 'login',
  initialInvitationId = ''
}) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseSDKUser | null>(auth.currentUser);
  const [checkingSession, setCheckingSession] = useState<boolean>(true);
  const [sessionStatus, setSessionStatus] = useState<AdminSessionStatusResult | null>(null);
  const [gateMode, setGateMode] = useState<'login' | 'accept_invite'>(initialGateMode);
  const [emailAuthMode, setEmailAuthMode] = useState<'signin' | 'register'>('signin');

  // Sign-In Form
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [googlePopupBlockedInfo, setGooglePopupBlockedInfo] = useState(false);

  // Firebase Auth MFA Challenge State
  const [mfaResolver, setMfaResolver] = useState<MultiFactorResolver | null>(null);
  const [mfaOtp, setMfaOtp] = useState('');

  // Invite Onboarding Form
  const [invitationId, setInvitationId] = useState(initialInvitationId);
  const [inviteSecret, setInviteSecret] = useState('');

  // One-Time Super Admin Bootstrap Secret (entered by owner, never hardcoded in client)
  const [bootstrapSecret, setBootstrapSecret] = useState('');

  // Self-Unrevoke Governance Request State (for revoked / suspended roles)
  const [myGovernanceRequests, setMyGovernanceRequests] = useState<AdminRevocationRequestRecord[]>([]);
  const [unrevokeReason, setUnrevokeReason] = useState('');
  const [unrevokeBusy, setUnrevokeBusy] = useState(false);

  // Break-Glass Owner Emergency Recovery State
  const [showRecovery, setShowRecovery] = useState(false);
  const [recoverySecret, setRecoverySecret] = useState('');
  const [recoveryReason, setRecoveryReason] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  const verifyCurrentSession = async () => {
    setCheckingSession(true);
    setErrorMsg(null);
    try {
      const status = await fetchAdminSessionStatus();
      setSessionStatus(status);
      if (status?.isAdmin && status.adminProfile) {
        onVerifiedAdmin(status.adminProfile);
      }
    } catch (err: any) {
      setSessionStatus({ isAdmin: false, reason: err?.message || 'Verification failed.' });
    } finally {
      setCheckingSession(false);
    }
  };

  useEffect(() => {
    void getRedirectResult(auth)
      .then((res) => {
        if (res?.user) {
          setFirebaseUser(res.user);
          void verifyCurrentSession();
        }
      })
      .catch((err: any) => {
        if (!handleMfaError(err) && err?.code && err.code !== 'auth/popup-closed-by-user') {
          setErrorMsg(formatGoogleAuthError(err));
        }
      });

    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
      if (u) {
        void verifyCurrentSession();
      } else {
        setSessionStatus(null);
        setMyGovernanceRequests([]);
        setCheckingSession(false);
      }
    });
    return () => unsub();
  }, []);

  const isRevokedOrSuspended = Boolean(
    firebaseUser &&
      (sessionStatus?.code === 'ADMIN_INACTIVE' ||
        sessionStatus?.diagnostics?.adminStatus === 'revoked' ||
        sessionStatus?.diagnostics?.adminStatus === 'suspended')
  );

  useEffect(() => {
    if (!firebaseUser || !isRevokedOrSuspended) return;
    const unsub = subscribeMyRevocationRequests(firebaseUser.uid, setMyGovernanceRequests);
    void fetchMyRevocationRequests()
      .then((list) => {
        if (list.length > 0) setMyGovernanceRequests(list);
      })
      .catch(() => null);
    return () => unsub();
  }, [firebaseUser?.uid, isRevokedOrSuspended]);

  const handleRequestSelfUnrevoke = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unrevokeReason.trim().length < 5) {
      setErrorMsg('Please enter a clear reason for unrevoking your role (min 5 characters).');
      return;
    }
    setUnrevokeBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const gmailToken = await requestGmailSendToken(firebaseUser?.email || undefined);
      const created = await submitSelfRevokeOrUnrevokeRequest({
        actionType: 'unrevoke',
        reason: unrevokeReason.trim(),
        gmailAccessToken: gmailToken
      });
      setMyGovernanceRequests((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      setUnrevokeReason('');
      const sentCount = (created.emailDispatches || []).filter((d) => d.status === 'sent').length;
      setInfoMsg(
        sentCount > 0
          ? `Unrevoke request sent from your Gmail (${created.senderEmail || firebaseUser?.email}) to ${sentCount} Super Admin inbox(es). Access restores once unanimous Super Admin approval completes.`
          : `Unrevoke request queued (0/${created.requiredApprovals}). Grant Gmail send permission or ask Super Admins to approve inside Governance Console.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not submit unrevoke request.');
    } finally {
      setUnrevokeBusy(false);
    }
  };

  const handleMfaError = (err: any): boolean => {
    if (err?.code === 'auth/multi-factor-auth-required') {
      const resolver = getMultiFactorResolver(auth, err);
      setMfaResolver(resolver);
      setErrorMsg(null);
      setInfoMsg('Enter the 6-digit authenticator code from your enrolled MFA app.');
      return true;
    }
    return false;
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      if (emailAuthMode === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        try {
          await sendEmailVerification(cred.user);
          setInfoMsg(
            `Account created for ${cred.user.email}. Check your inbox and click the verification link, then click "I've Verified — Refresh".`
          );
        } catch {
          // User can also trigger verification from the Verification Banner
        }
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
      await verifyCurrentSession();
    } catch (err: any) {
      if (!handleMfaError(err)) {
        if (err?.code === 'auth/email-already-in-use') {
          setErrorMsg('An account with this email already exists. Switch to "Sign In" or use Google Workspace / Gmail.');
        } else {
          setErrorMsg(err?.message || 'Sign-in failed. Verify your credentials.');
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const formatGoogleAuthError = (err: any): string => {
    const code = err?.code;
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    const isTopLevelWindow = typeof window !== 'undefined' && window.self === window.top;
    if (code === 'auth/unauthorized-domain') {
      return `Domain "${host}" is not authorized in Firebase Authentication. Add "${host}" under Firebase Console -> Authentication -> Settings -> Authorized domains.`;
    }
    if (code === 'auth/popup-blocked') {
      return isTopLevelWindow
        ? 'Popup was blocked by your browser. Allow popups or click "Use Full-Page Google Redirect" below.'
        : `Embedded preview blocked Google's popup window. Click "Open in New Tab" below (and verify "${host}" is in Firebase Authorized domains).`;
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return isTopLevelWindow
        ? 'Google account selector closed before completing sign-in. Try again or click "Use Full-Page Google Redirect" below.'
        : `Google's account selector popup closed/blocked inside the embedded preview frame. Click "Open in New Tab" below to pick your admin Gmail cleanly (also verify "${host}" is in Firebase Authorized domains).`;
    }
    if (code === 'auth/operation-not-allowed') {
      return 'Google Sign-In is disabled in Firebase Console -> Authentication -> Sign-in method.';
    }
    return err?.message || 'Google authentication failed.';
  };

  const handleGoogleRedirectSignIn = async () => {
    setBusy(true);
    setErrorMsg(null);
    setGooglePopupBlockedInfo(false);
    try {
      await signInWithRedirect(auth, createGoogleAuthProvider());
    } catch (redirErr: any) {
      setBusy(false);
      setErrorMsg(formatGoogleAuthError(redirErr));
    }
  };

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    setGooglePopupBlockedInfo(false);
    const popupStartedAt = Date.now();
    try {
      await signInWithPopup(auth, createGoogleAuthProvider());
      await verifyCurrentSession();
    } catch (err: any) {
      const elapsedMs = Date.now() - popupStartedAt;
      const isTopLevelWindow = typeof window !== 'undefined' && window.self === window.top;
      const isImmediateAutoClose =
        (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') && elapsedMs < 1500;

      if ((err?.code === 'auth/popup-blocked' || isImmediateAutoClose) && isTopLevelWindow) {
        try {
          await signInWithRedirect(auth, createGoogleAuthProvider());
          return;
        } catch (redirErr: any) {
          setGooglePopupBlockedInfo(true);
          setErrorMsg(formatGoogleAuthError(redirErr));
          return;
        }
      }
      if (!handleMfaError(err)) {
        if (
          err?.code === 'auth/popup-blocked' ||
          err?.code === 'auth/popup-closed-by-user' ||
          err?.code === 'auth/cancelled-popup-request'
        ) {
          setGooglePopupBlockedInfo(true);
        }
        setErrorMsg(formatGoogleAuthError(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResolveMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaResolver) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const totpHint = mfaResolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID) || mfaResolver.hints[0];
      if (!totpHint) {
        throw new Error('No supported TOTP factor found on account.');
      }
      const assertion = TotpMultiFactorGenerator.assertionForSignIn(totpHint.uid, mfaOtp.trim());
      await mfaResolver.resolveSignIn(assertion);
      setMfaResolver(null);
      setMfaOtp('');
      await verifyCurrentSession();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Invalid MFA verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleBootstrapOwner = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!bootstrapSecret.trim()) {
      setErrorMsg('Enter the server-configured SUPER_ADMIN_BOOTSTRAP_SECRET to initialize Super Admin.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const profile = await bootstrapSuperAdminAccount(bootstrapSecret);
      setBootstrapSecret('');
      setInfoMsg('Super Admin seat initialized, custom claim super_admin verified, and bootstrap locked.');
      onVerifiedAdmin(profile);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Super Admin initialization failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const profile = await acceptAdminInvite({
        invitationId: invitationId.trim(),
        inviteSecret: inviteSecret.trim()
      });
      setInfoMsg(`Welcome! Verified seat assigned: ${profile.role}`);
      onVerifiedAdmin(profile);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not redeem administrator invitation.');
    } finally {
      setBusy(false);
    }
  };

  const handleBreakGlassRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoverySecret.trim() || recoverySecret.trim().length < 12) {
      setErrorMsg('Enter server SUPER_ADMIN_RECOVERY_SECRET (12+ characters).');
      return;
    }
    if (recoveryReason.trim().length < 8) {
      setErrorMsg('Enter a clear emergency recovery reason (min 8 characters).');
      return;
    }
    setRecoveryBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      try {
        await triggerEmergencySuperAdminRecovery({
          recoverySecret: recoverySecret.trim(),
          reason: recoveryReason.trim()
        });
      } catch (err: any) {
        if (String(err?.message || '').includes('REAUTH_REQUIRED')) {
          await performStepUpReauth();
          await triggerEmergencySuperAdminRecovery({
            recoverySecret: recoverySecret.trim(),
            reason: recoveryReason.trim()
          });
        } else {
          throw err;
        }
      }
      setRecoverySecret('');
      setRecoveryReason('');
      setShowRecovery(false);
      setInfoMsg('Break-Glass Super Admin recovery completed and recorded in immutable audit logs.');
      await verifyCurrentSession();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Break-Glass Super Admin recovery failed.');
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleSwitchAccount = async () => {
    setMfaResolver(null);
    setSessionStatus(null);
    await signOut(auth);
  };

  const handleSendVerificationEmail = async () => {
    if (!firebaseUser) return;
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await sendEmailVerification(firebaseUser);
      setInfoMsg(`Verification email sent to ${firebaseUser.email}. Click the link in your inbox, then press "I've Verified — Refresh".`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not send verification email.');
    } finally {
      setBusy(false);
    }
  };

  const handleReloadVerifiedEmail = async () => {
    if (!firebaseUser) return;
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await firebaseUser.reload();
      if (auth.currentUser) {
        setFirebaseUser(auth.currentUser);
        await auth.currentUser.getIdToken(true);
      }
      await verifyCurrentSession();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to refresh email verification status.');
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchToGoogleSignIn = async () => {
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    setGooglePopupBlockedInfo(false);
    const popupStartedAt = Date.now();
    try {
      await signInWithPopup(auth, createGoogleAuthProvider());
      await verifyCurrentSession();
    } catch (err: any) {
      const elapsedMs = Date.now() - popupStartedAt;
      const isTopLevelWindow = typeof window !== 'undefined' && window.self === window.top;
      const isImmediateAutoClose =
        (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') && elapsedMs < 1500;

      if ((err?.code === 'auth/popup-blocked' || isImmediateAutoClose) && isTopLevelWindow) {
        try {
          await signInWithRedirect(auth, createGoogleAuthProvider());
          return;
        } catch (redirErr: any) {
          setGooglePopupBlockedInfo(true);
          setErrorMsg(formatGoogleAuthError(redirErr));
          return;
        }
      }
      if (!handleMfaError(err)) {
        if (
          err?.code === 'auth/popup-blocked' ||
          err?.code === 'auth/popup-closed-by-user' ||
          err?.code === 'auth/cancelled-popup-request'
        ) {
          setGooglePopupBlockedInfo(true);
        }
        setErrorMsg(formatGoogleAuthError(err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Top Security Header */}
        <div className="px-6 py-5 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-black tracking-tight text-white">
                Scrap Pay Governance Console
              </h1>
              <p className="text-xs text-slate-400">
                Invite-Only Multi-Department Administrator Access
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onExitAdmin}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Security Notice */}
          <div className="p-3.5 rounded-xl bg-slate-800/70 border border-slate-700/80 text-xs text-slate-300 flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Public administrator registration is disabled. Access requires server-validated Firebase custom claims, an active seat in <code className="text-emerald-300 font-mono">/adminUsers</code>, and MFA verification when enrolled.
            </span>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-950/70 border border-rose-500/40 text-xs text-rose-200 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              {googlePopupBlockedInfo && typeof window !== 'undefined' && (
                <div className="pl-6">
                  {window.self !== window.top ? (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-900 font-bold text-[11px]"
                    >
                      Open in New Tab to Pick Google Account
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleGoogleRedirectSignIn}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-900 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                    >
                      Use Full-Page Google Redirect
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {infoMsg && (
            <div className="p-3.5 rounded-xl bg-emerald-950/70 border border-emerald-500/40 text-xs text-emerald-200 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {/* Mode Tabs */}
          {!mfaResolver && (
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-800/80 border border-slate-700">
              <button
                type="button"
                onClick={() => {
                  setGateMode('login');
                  setErrorMsg(null);
                }}
                className={`py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  gateMode === 'login' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                Admin Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setGateMode('accept_invite');
                  setErrorMsg(null);
                }}
                className={`py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  gateMode === 'accept_invite' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                Redeem Admin Invite
              </button>
            </div>
          )}

          {/* MFA Challenge Screen */}
          {mfaResolver ? (
            <form onSubmit={handleResolveMfa} className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-800 border border-slate-700 space-y-2">
                <div className="flex items-center gap-2 text-emerald-400 text-xs font-bold">
                  <Fingerprint className="w-4 h-4" />
                  <span>Two-Factor Verification Required</span>
                </div>
                <p className="text-xs text-slate-300">
                  Enter the 6-digit verification code generated by your authenticator app.
                </p>
              </div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={mfaOtp}
                onChange={(e) => setMfaOtp(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="w-full px-4 py-3 rounded-xl bg-slate-800 border border-slate-700 text-center text-lg font-mono tracking-widest text-white focus:border-emerald-500 focus:outline-none"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busy || mfaOtp.length < 6}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                >
                  {busy ? 'Verifying...' : 'Verify MFA & Enter Console'}
                </button>
                <button
                  type="button"
                  onClick={() => setMfaResolver(null)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : checkingSession ? (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-slate-400 text-xs">
              <RefreshCw className="w-6 h-6 text-emerald-400 animate-spin" />
              <span>Verifying Firebase token claims and administrator registry...</span>
            </div>
          ) : firebaseUser ? (
            <div className="space-y-4">
              {/* Authenticated Firebase Identity Bar */}
              <div className="p-3.5 rounded-xl bg-slate-800/90 border border-slate-700 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400 font-bold block">
                    Signed-In Identity
                  </span>
                  <span className="text-xs font-bold text-white truncate block">
                    {firebaseUser.email || firebaseUser.uid}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleSwitchAccount}
                  className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Switch</span>
                </button>
              </div>

              {gateMode === 'accept_invite' ? (
                <form onSubmit={handleAcceptInvite} className="space-y-3.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1">
                      Invitation ID
                    </label>
                    <input
                      type="text"
                      required
                      value={invitationId}
                      onChange={(e) => setInvitationId(e.target.value)}
                      placeholder="INV_FINANCIAL_ADMIN_..."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-mono text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1">
                      One-Time Invitation Secret
                    </label>
                    <input
                      type="text"
                      required
                      value={inviteSecret}
                      onChange={(e) => setInviteSecret(e.target.value.toUpperCase())}
                      placeholder="SP-XXXXXXXXXX"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-mono text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <UserCheck className="w-4 h-4" />
                    <span>{busy ? 'Activating Seat...' : 'Activate Invited Admin Seat'}</span>
                  </button>
                </form>
              ) : (
                <div className="space-y-3">
                  {sessionStatus?.canBootstrapOwner ? (
                    <form
                      onSubmit={handleBootstrapOwner}
                      className="p-4 rounded-xl bg-emerald-950/60 border border-emerald-500/40 space-y-3"
                    >
                      <div className="text-xs font-bold text-emerald-300">
                        Verified Platform Owner Detected — One-Time Bootstrap
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Your verified owner account (<span className="font-mono text-white">{firebaseUser.email}</span>) can initialize the Super Admin governance seat in <code className="text-emerald-300">/adminUsers</code>, assign the <code className="text-emerald-300">super_admin: true</code> custom claim, and permanently disable bootstrap after completion.
                      </p>

                      {!sessionStatus.diagnostics?.bootstrapSecretConfigured && (
                        <div className="p-2.5 rounded-lg bg-amber-950/70 border border-amber-500/40 text-[11px] text-amber-200 leading-relaxed">
                          Server <code className="font-mono text-amber-100">SUPER_ADMIN_BOOTSTRAP_SECRET</code> (8+ characters, 16+ recommended) is not configured yet in this server process.
                        </div>
                      )}

                      <div>
                        <label className="block text-[11px] font-bold text-slate-200 mb-1">
                          Server Bootstrap Secret
                        </label>
                        <input
                          type="password"
                          required
                          autoComplete="off"
                          value={bootstrapSecret}
                          onChange={(e) => setBootstrapSecret(e.target.value)}
                          placeholder="Enter SUPER_ADMIN_BOOTSTRAP_SECRET"
                          className="w-full px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-mono text-white focus:border-emerald-500 focus:outline-none"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={busy || !bootstrapSecret.trim()}
                        className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                      >
                        {busy ? 'Initializing Super Admin...' : 'Initialize Super Admin Seat'}
                      </button>
                    </form>
                  ) : (
                    <div className="p-4 rounded-xl bg-slate-800 border border-slate-700 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-amber-400">
                          Administrator Authorization Required
                        </span>
                        {sessionStatus?.code && (
                          <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] font-mono text-slate-300">
                            {sessionStatus.code}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {sessionStatus?.reason || 'This account is not provisioned as an active administrator.'}
                      </p>

                      {sessionStatus?.diagnostics && (
                        <div className="p-3 rounded-lg bg-slate-900/90 border border-slate-700/80 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                          <div className="text-slate-400">Email Verified:</div>
                          <div className={sessionStatus.diagnostics.emailVerified ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {sessionStatus.diagnostics.emailVerified ? 'Verified' : 'Unverified'}
                          </div>
                          <div className="text-slate-400">/adminUsers Record:</div>
                          <div className={sessionStatus.diagnostics.adminRecordExists ? 'text-emerald-400 font-bold' : 'text-amber-300 font-bold'}>
                            {sessionStatus.diagnostics.adminRecordExists
                              ? `${sessionStatus.diagnostics.adminRole || 'seat'} (${sessionStatus.diagnostics.adminStatus || 'unknown'})`
                              : 'Not Provisioned'}
                          </div>
                          <div className="text-slate-400">super_admin Claim:</div>
                          <div className={sessionStatus.diagnostics.customClaimSuperAdmin ? 'text-emerald-400 font-bold' : 'text-amber-300 font-bold'}>
                            {sessionStatus.diagnostics.customClaimSuperAdmin ? 'Active (true)' : 'Missing'}
                          </div>
                          <div className="text-slate-400">Bootstrap Lock:</div>
                          <div className="text-slate-200 font-mono">
                            {sessionStatus.diagnostics.bootstrapDisabled ? 'Locked (Completed)' : 'Open / Pending'}
                          </div>
                        </div>
                      )}

                      {(!firebaseUser.emailVerified || sessionStatus?.code === 'EMAIL_NOT_VERIFIED') && (
                        <div className="p-3 rounded-lg bg-sky-950/60 border border-sky-500/40 space-y-2.5 text-[11px] text-sky-100">
                          <div className="font-bold text-sky-300">
                            Step 1 Required: Verify Email for {firebaseUser.email}
                          </div>
                          <p className="text-sky-100/90 leading-relaxed">
                            Password sign-in accounts start unverified. Either sign in with Google Workspace / Gmail (auto-verified) or verify via email link below before initializing Super Admin.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={handleSwitchToGoogleSignIn}
                              disabled={busy}
                              className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-900 font-bold cursor-pointer disabled:opacity-50"
                            >
                              Sign in with Google (Auto-Verify)
                            </button>
                            <button
                              type="button"
                              onClick={handleSendVerificationEmail}
                              disabled={busy}
                              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold cursor-pointer disabled:opacity-50"
                            >
                              Send Verification Email
                            </button>
                            <button
                              type="button"
                              onClick={handleReloadVerifiedEmail}
                              disabled={busy}
                              className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-bold cursor-pointer disabled:opacity-50"
                            >
                              I&apos;ve Verified — Refresh
                            </button>
                          </div>
                        </div>
                      )}

                      {(sessionStatus?.code === 'FIREBASE_ADMIN_IAM_REQUIRED' ||
                        sessionStatus?.code === 'FIREBASE_SERVICE_USAGE_IAM_REQUIRED') && (
                        <div className="p-2.5 rounded-lg bg-amber-950/70 border border-amber-500/40 text-[11px] text-amber-200 leading-relaxed">
                          Backend service account requires <code className="font-mono">roles/datastore.user</code>, <code className="font-mono">roles/firebaseauth.admin</code>, and <code className="font-mono">roles/serviceusage.serviceUsageConsumer</code> on Firebase project <code className="font-mono">scrappay-de66e</code> to manage <code className="font-mono">/adminUsers</code> and custom claims.
                        </div>
                      )}

                      {isRevokedOrSuspended && (
                        <div className="p-3.5 rounded-xl bg-slate-900 border border-emerald-500/35 space-y-3">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-xs font-bold text-emerald-300">
                              Request Role Unrevoke (Super Admin Gmail Quorum)
                            </span>
                            <span className="px-2 py-0.5 rounded bg-rose-950/80 border border-rose-500/40 text-[10px] font-bold uppercase text-rose-300">
                              Status: {sessionStatus?.diagnostics?.adminStatus || 'revoked'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-300 leading-relaxed">
                            Any revoked or suspended role can request restoration. Submitting dispatches individual approval links to all active Super Admin Gmails; once unanimous approval is complete, refresh your session to regain access.
                          </p>

                          {(() => {
                            const pendingUnrevoke = myGovernanceRequests.find(
                              (r) => r.status === 'pending_approvals' && r.actionType === 'unrevoke'
                            );
                            if (pendingUnrevoke) {
                              const count = pendingUnrevoke.approvals?.length || 0;
                              const reqCount = pendingUnrevoke.requiredApprovals || 3;
                              return (
                                <div className="p-3 rounded-lg bg-amber-950/50 border border-amber-500/40 space-y-2 text-[11px]">
                                  <div className="flex items-center justify-between gap-2 text-amber-200 font-bold">
                                    <span>Pending Unrevoke Request</span>
                                    <span className="font-mono">{count} / {reqCount} Approved</span>
                                  </div>
                                  <div className="text-slate-300">
                                    Sender Gmail: <span className="font-mono text-white">{pendingUnrevoke.senderEmail || firebaseUser?.email}</span> · Reason: {pendingUnrevoke.reason}
                                  </div>
                                  {pendingUnrevoke.approvals && pendingUnrevoke.approvals.length > 0 && (
                                    <div className="text-emerald-300 font-mono">
                                      Approved: {pendingUnrevoke.approvals.map((a) => `${a.email} (${a.channel === 'gmail_link' ? 'Gmail' : 'Console'})`).join(', ')}
                                    </div>
                                  )}
                                  {pendingUnrevoke.emailDispatches && pendingUnrevoke.emailDispatches.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 pt-1">
                                      {pendingUnrevoke.emailDispatches.map((d) => (
                                        <span
                                          key={d.email}
                                          className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                                            d.status === 'sent'
                                              ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                                              : 'bg-slate-800 border-amber-500/40 text-amber-200'
                                          }`}
                                        >
                                          {d.email}: {d.status === 'sent' ? 'Sent from Your Gmail' : d.status === 'smtp_not_configured' ? 'Permission Pending' : 'Failed'}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            }
                            return (
                              <form onSubmit={handleRequestSelfUnrevoke} className="space-y-2.5">
                                <textarea
                                  required
                                  minLength={5}
                                  maxLength={300}
                                  rows={2}
                                  value={unrevokeReason}
                                  onChange={(e) => setUnrevokeReason(e.target.value)}
                                  placeholder="Reason for requesting unrevoke (min 5 chars)..."
                                  className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white focus:border-emerald-500 focus:outline-none"
                                />
                                <button
                                  type="submit"
                                  disabled={unrevokeBusy || unrevokeReason.trim().length < 5}
                                  className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {unrevokeBusy ? 'Sending from Your Gmail...' : `Confirm & Send from ${firebaseUser?.email || 'Your Gmail'}`}
                                </button>
                              </form>
                            );
                          })()}
                        </div>
                      )}

                      {firebaseUser.email?.toLowerCase() === 'scrappay.business@gmail.com' && (
                        <div className="p-3.5 rounded-xl bg-slate-900 border border-amber-500/40 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-amber-300">
                              Owner Break-Glass Emergency Recovery
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowRecovery((v) => !v)}
                              className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[10px] font-bold cursor-pointer"
                            >
                              {showRecovery ? 'Hide Recovery' : 'Recover Super Admin Seat'}
                            </button>
                          </div>
                          <p className="text-[11px] text-slate-300 leading-relaxed">
                            Use only if all Super Admin seats are locked out or inaccessible. Requires verified owner identity, step-up re-authentication, MFA (if enrolled), and server <code className="font-mono text-amber-200">SUPER_ADMIN_RECOVERY_SECRET</code>.
                          </p>
                          {showRecovery && (
                            <form onSubmit={handleBreakGlassRecovery} className="space-y-2.5 pt-1">
                              <input
                                type="password"
                                required
                                autoComplete="off"
                                value={recoverySecret}
                                onChange={(e) => setRecoverySecret(e.target.value)}
                                placeholder="SUPER_ADMIN_RECOVERY_SECRET (12+ chars)"
                                className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs font-mono text-white focus:border-amber-500 focus:outline-none"
                              />
                              <textarea
                                required
                                minLength={8}
                                maxLength={300}
                                rows={2}
                                value={recoveryReason}
                                onChange={(e) => setRecoveryReason(e.target.value)}
                                placeholder="Incident reason for Break-Glass recovery (min 8 chars)..."
                                className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white focus:border-amber-500 focus:outline-none"
                              />
                              <button
                                type="submit"
                                disabled={recoveryBusy}
                                className="w-full py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                {recoveryBusy ? 'Executing Break-Glass Recovery...' : 'Authorize Step-Up & Restore Super Admin'}
                              </button>
                            </form>
                          )}
                        </div>
                      )}

                      {sessionStatus?.code === 'CLOUD_FUNCTIONS_NOT_DEPLOYED' && (
                        <div className="p-3 rounded-lg bg-amber-950/70 border border-amber-500/40 space-y-2 text-[11px] text-amber-100 leading-relaxed">
                          <div className="font-bold text-amber-300">
                            Static Deployment Detected — Backend Setup Required
                          </div>
                          <p>
                            This site is running on a static host where <code className="font-mono">/api/admin</code> is not active, and Firebase Cloud Functions for <code className="font-mono">scrappay-de66e</code> have not been deployed yet.
                          </p>
                          <p className="text-amber-200/90">
                            Run <code className="font-mono text-white">firebase deploy --only functions</code> (with <code className="font-mono">SUPER_ADMIN_BOOTSTRAP_SECRET</code> set), OR deploy this project to Vercel/Netlify/Render/Railway and set <code className="font-mono text-white">VITE_API_BASE_URL</code>.
                          </p>
                        </div>
                      )}

                      {(sessionStatus?.code === 'PREVIEW_SESSION_REFRESH_REQUIRED' ||
                        sessionStatus?.code === 'BACKEND_HTML_RESPONSE' ||
                        sessionStatus?.code === 'HTTP_502' ||
                        sessionStatus?.code === 'HTTP_503' ||
                        sessionStatus?.code === 'BACKEND_UNREACHABLE') && (
                        <div className="p-3 rounded-lg bg-sky-950/60 border border-sky-500/40 space-y-2.5 text-[11px] text-sky-100">
                          <div className="font-bold text-sky-300">
                            Preview Browser Session Needs Cookie Access or Server Warmup
                          </div>
                          <p className="text-sky-100/90 leading-relaxed">
                            The preview proxy intercepted the API request or the backend was still starting up. Click <strong>Grant Cookie Access &amp; Retry</strong> below, or open the app directly in a first-party browser tab.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                setErrorMsg(null);
                                try {
                                  const probe = await probeAndGrantPreviewSessionAccess();
                                  if (probe.ok) {
                                    await verifyCurrentSession();
                                  } else if (probe.redirectToCookieCheckUrl) {
                                    window.location.assign(probe.redirectToCookieCheckUrl);
                                  } else {
                                    window.location.reload();
                                  }
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold cursor-pointer disabled:opacity-50"
                            >
                              {busy ? 'Checking Session...' : 'Grant Cookie Access & Retry'}
                            </button>
                            <a
                              href={typeof window !== 'undefined' ? window.location.href : '/'}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-900 font-bold inline-flex items-center"
                            >
                              Open App in New Tab
                            </a>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleReloadVerifiedEmail}
                          disabled={busy}
                          className="px-3.5 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Retry Verification
                        </button>
                        <button
                          type="button"
                          onClick={() => setGateMode('accept_invite')}
                          className="px-3.5 py-2 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold cursor-pointer"
                        >
                          Have an Invite Code?
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-slate-100 text-slate-900 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <KeyRound className="w-4 h-4 text-emerald-700" />
                <span>Continue with Google Workspace / Gmail</span>
              </button>

              <div className="flex items-center gap-3 text-[11px] text-slate-500">
                <div className="flex-1 h-px bg-slate-800" />
                <span>OR SIGN IN WITH EMAIL</span>
                <div className="flex-1 h-px bg-slate-800" />
              </div>

              <form onSubmit={handleEmailSignIn} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Administrator Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@scrappay.in"
                      className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                >
                  {busy
                    ? 'Authenticating...'
                    : emailAuthMode === 'register'
                    ? 'Create Invited Email Account & Send Verification'
                    : 'Sign In to Admin Gate'}
                </button>
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setEmailAuthMode((m) => (m === 'signin' ? 'register' : 'signin'));
                      setErrorMsg(null);
                    }}
                    className="text-[11px] text-slate-400 hover:text-emerald-300 underline cursor-pointer"
                  >
                    {emailAuthMode === 'signin'
                      ? 'First-time non-Google email? Create password account'
                      : 'Already have a password account? Back to Sign In'}
                  </button>
                </div>
              </form>

              {gateMode === 'accept_invite' && (
                <p className="text-[11px] text-amber-300 text-center">
                  Step 1: Sign in above with your invited verified email address. Step 2: Enter your Invitation ID and one-time Secret Code.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * TOTP Multi-Factor Authenticator Enrollment Modal
 */
export const TotpMfaEnrollmentModal: React.FC<{
  onClose: () => void;
  onSuccess: () => void;
}> = ({ onClose, onSuccess }) => {
  const [step, setStep] = useState<'init' | 'verify'>('init');
  const [secretObj, setSecretObj] = useState<TotpSecret | null>(null);
  const [secretKey, setSecretKey] = useState('');
  const [otpauthUri, setOtpauthUri] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleGenerate = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await generateAdminTotpSecret();
      setSecretObj(res.secret);
      setSecretKey(res.secretKey);
      setOtpauthUri(res.otpauthUri);
      setStep('verify');
    } catch (e: any) {
      const msg = String(e?.message || '');
      const codeStr = String(e?.code || '');
      if (codeStr === 'auth/operation-not-allowed' || msg.includes('operation-not-allowed') || msg.includes('TOTP based MFA not enabled')) {
        setErr(
          'TOTP MFA is not enabled yet on Firebase project scrappay-de66e. To turn it on: open Firebase Console -> Authentication -> Settings -> Multi-factor authentication -> upgrade to Identity Platform (if prompted) and enable "TOTP". (You can continue using the Admin Console without TOTP while MFA shows Pending.)'
        );
      } else if (codeStr === 'auth/requires-recent-login' || msg.includes('requires-recent-login')) {
        setErr(
          'Recent sign-in required to enroll MFA. Sign out and sign back in with Google, then try enrolling TOTP MFA again.'
        );
      } else {
        setErr(
          msg ||
            'Could not generate TOTP secret. Ensure Multi-Factor Auth (TOTP) is enabled in Firebase Console Identity Platform.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secretObj) return;
    setBusy(true);
    setErr(null);
    try {
      await finalizeAdminTotpEnrollment(secretObj, code);
      onSuccess();
    } catch (e: any) {
      setErr(e?.message || 'Invalid authenticator verification code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Fingerprint className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-950">Enroll TOTP Authenticator MFA</h3>
              <p className="text-[11px] text-slate-500">Google Authenticator / Authy / 1Password</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">
            ✕
          </button>
        </div>

        {err && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">{err}</div>
        )}

        {step === 'init' ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-600 leading-relaxed">
              Generate a cryptographic TOTP key linked to your administrator account. Once verified, every sensitive backend request validates your MFA claim.
            </p>
            <button
              type="button"
              onClick={handleGenerate}
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Generating Secret...' : 'Generate Authenticator Key'}
            </button>
          </div>
        ) : (
          <form onSubmit={handleVerify} className="space-y-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase text-slate-500">Manual Setup Secret Key</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(secretKey);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="text-[11px] font-bold text-emerald-700 flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <code className="block text-xs font-mono text-slate-900 break-all bg-white p-2 rounded-lg border border-slate-200">
                {secretKey}
              </code>
              {otpauthUri && (
                <p className="text-[10px] text-slate-500 break-all">
                  URI: {otpauthUri.slice(0, 64)}...
                </p>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                6-Digit Verification Code
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-center font-mono text-base tracking-widest focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={busy || code.length < 6}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Enrolling...' : 'Verify & Activate MFA'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

/**
 * Step-Up Re-Authentication Modal for High-Risk Actions
 */
export const StepUpReauthModal: React.FC<{
  actionLabel: string;
  onSuccess: () => void;
  onClose: () => void;
}> = ({ actionLabel, onSuccess, onClose }) => {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const hasPasswordProvider = Boolean(
    auth.currentUser?.providerData.some((p) => p.providerId === 'password')
  );

  const handleReauth = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await performStepUpReauth(hasPasswordProvider ? password : undefined);
      onSuccess();
    } catch (error: any) {
      setErr(error?.message || 'Re-authentication failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-950">Step-Up Re-Authentication</h3>
              <p className="text-[11px] text-slate-500">Required for high-risk operation</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">
            ✕
          </button>
        </div>

        <p className="text-xs text-slate-700">
          Action: <strong>{actionLabel}</strong>. Confirm your identity to refresh your token <code className="text-xs bg-slate-100 px-1 rounded">auth_time</code>.
        </p>

        {err && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">{err}</div>}

        {hasPasswordProvider ? (
          <form onSubmit={handleReauth} className="space-y-3">
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Confirm your administrator password"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs focus:border-emerald-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Verifying...' : 'Confirm Password & Continue'}
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => void handleReauth()}
            disabled={busy}
            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Verifying Google Session...' : 'Re-Authenticate with Google'}
          </button>
        )}
      </div>
    </div>
  );
};
