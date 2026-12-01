import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Mail,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  ArrowLeft,
  UserCheck,
  UserX,
  Lock
} from 'lucide-react';
import {
  auth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type FirebaseSDKUser
} from '../firebase';
import {
  previewEmailApprovalAction,
  confirmEmailApprovalAction,
  performStepUpReauth,
  AdminApiError,
  type EmailApprovalPreview
} from '../services/adminAuthService';
import type { AdminRevocationActionType, AdminRevocationRequestRecord } from '../types/adminAuth';

interface AdminEmailApprovalViewProps {
  action: 'approve' | 'reject';
  requestId: string;
  token: string;
  onDone: (openAdminPortal?: boolean) => void;
}

const ACTION_LABELS: Record<AdminRevocationActionType, string> = {
  revoke: 'Revoke Administrator Role',
  unrevoke: 'Unrevoke / Restore Administrator Role',
  suspend: 'Suspend Administrator Role',
  revoke_sessions: 'Force Session Reset'
};

export const AdminEmailApprovalView: React.FC<AdminEmailApprovalViewProps> = ({
  action,
  requestId,
  token,
  onDone
}) => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [reauthBusy, setReauthBusy] = useState(false);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [explicitConfirmed, setExplicitConfirmed] = useState(false);
  const [preview, setPreview] = useState<EmailApprovalPreview | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<FirebaseSDKUser | null>(auth.currentUser);
  const [completed, setCompleted] = useState<{
    decision: 'approve' | 'reject';
    request: AdminRevocationRequestRecord;
    executed: boolean;
    recipientEmail: string;
  } | null>(null);

  useEffect(() => {
    return onAuthStateChanged(auth, (u) => setCurrentUser(u));
  }, []);

  const loadPreview = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const p = await previewEmailApprovalAction(requestId, token);
      setPreview(p);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not validate this Gmail approval link.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPreview();
  }, [requestId, token]);

  const handleSignInRecipientGoogle = async () => {
    if (!preview) return;
    setSigningIn(true);
    setErrorMsg(null);
    try {
      const targetedProvider = new GoogleAuthProvider();
      targetedProvider.setCustomParameters({
        prompt: 'select_account',
        login_hint: preview.recipientEmail
      });
      await signInWithPopup(auth, targetedProvider);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Google sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleConfirm = async (decision: 'approve' | 'reject') => {
    if (!explicitConfirmed) {
      setErrorMsg('Check the explicit governance confirmation box before submitting.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setNeedsReauth(false);
    try {
      const outcome = await confirmEmailApprovalAction({
        requestId,
        token,
        decision,
        explicitConfirmed: true
      });
      setCompleted(outcome);
      await loadPreview().catch(() => null);
    } catch (err: any) {
      if (err instanceof AdminApiError && err.code === 'REAUTH_REQUIRED') {
        setNeedsReauth(true);
      }
      setErrorMsg(err?.message || 'Failed to record Gmail approval decision.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStepUpReauth = async () => {
    setReauthBusy(true);
    setErrorMsg(null);
    try {
      await performStepUpReauth();
      setNeedsReauth(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Google step-up re-authentication failed.');
    } finally {
      setReauthBusy(false);
    }
  };

  const signedInEmailLower = currentUser?.email?.trim().toLowerCase() || '';
  const recipientEmailLower = preview?.recipientEmail?.trim().toLowerCase() || '';
  const isSignedInAsRecipient = Boolean(
    preview && signedInEmailLower && signedInEmailLower === recipientEmailLower
  );
  const hasEmailMismatch = Boolean(
    preview && signedInEmailLower && signedInEmailLower !== recipientEmailLower
  );

  const canAct = Boolean(
    preview &&
      !completed &&
      !preview.tokenUsed &&
      !preview.tokenExpired &&
      preview.status === 'pending_approvals' &&
      isSignedInAsRecipient
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-800 bg-slate-900/95 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
              <Mail className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-black text-white">
                Super Admin Gmail Approval
              </h1>
              <p className="text-xs text-slate-400">
                Unanimous 3-of-3 Quorum Governance Verification
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onDone(false)}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Home</span>
          </button>
        </div>

        <div className="p-6 space-y-5">
          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-xs text-slate-400">
              <RefreshCw className="w-6 h-6 text-emerald-400 animate-spin" />
              <span>Verifying single-use Gmail governance token...</span>
            </div>
          ) : (
            <>
              {errorMsg && (
                <div className="p-3.5 rounded-xl bg-rose-950/70 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {completed && (
                <div className="p-4 rounded-xl bg-emerald-950/70 border border-emerald-500/40 space-y-2 text-xs text-emerald-100">
                  <div className="flex items-center gap-2 font-black text-emerald-300 text-sm">
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                    <span>
                      {completed.decision === 'reject'
                        ? 'Request Rejected via Gmail'
                        : completed.executed
                        ? `Unanimous Approval Complete — ${ACTION_LABELS[completed.request.actionType]} Executed`
                        : `Gmail Approval Recorded (${completed.request.approvals.length} / ${completed.request.requiredApprovals})`}
                    </span>
                  </div>
                  <p className="text-emerald-100/90 leading-relaxed">
                    Verified by <strong>{completed.recipientEmail}</strong>.{' '}
                    {completed.decision === 'approve' && !completed.executed
                      ? 'Waiting for the remaining Super Admin(s) to approve from their Gmail or Governance Console.'
                      : 'This change has been persisted atomically and recorded in the immutable audit trail.'}
                  </p>
                </div>
              )}

              {preview && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-slate-800/80 border border-slate-700 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold uppercase ${
                          preview.actionType === 'unrevoke'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                        }`}
                      >
                        {ACTION_LABELS[preview.actionType] || preview.actionType}
                      </span>
                      <span className="px-2.5 py-1 rounded-md bg-slate-900 border border-slate-700 text-[11px] font-mono text-slate-300">
                        {preview.approvals.length} / {preview.requiredApprovals} Approved
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div className="bg-slate-900/70 rounded-lg p-2.5 border border-slate-700/60">
                        <span className="text-[10px] uppercase text-slate-400 font-bold block">
                          Target Role Account
                        </span>
                        <span className="font-bold text-white block">{preview.targetDisplayName}</span>
                        <span className="font-mono text-[11px] text-slate-300">{preview.targetEmail}</span>
                      </div>
                      <div className="bg-slate-900/70 rounded-lg p-2.5 border border-slate-700/60">
                        <span className="text-[10px] uppercase text-slate-400 font-bold block">
                          Request Origin &amp; Sender
                        </span>
                        <span className="font-bold text-white block">
                          {preview.requestOrigin === 'self_service'
                            ? 'Self-Service Role Request'
                            : 'Super Admin Proposal'}
                        </span>
                        <span className="font-mono text-[11px] text-slate-300">
                          From {preview.requestedByEmail}
                        </span>
                      </div>
                    </div>

                    <div className="bg-slate-900/70 rounded-lg p-3 border border-slate-700/60 text-xs">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block mb-1">
                        Stated Reason
                      </span>
                      <p className="text-slate-200 leading-relaxed">{preview.reason}</p>
                    </div>

                    <div className="bg-slate-900/70 rounded-lg p-3 border border-slate-700/60 text-xs space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400 font-bold">Authorized Super Admin Recipient:</span>
                        <span className="font-mono text-emerald-300 font-bold">{preview.recipientEmail}</span>
                      </div>
                      {preview.quorumPolicyNote && (
                        <div className="text-[11px] text-sky-300 leading-relaxed">
                          Policy: {preview.quorumPolicyNote}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span>
                          Expires:{' '}
                          <span className="text-slate-200 font-mono">
                            {preview.expiresAt ? new Date(preview.expiresAt).toLocaleString() : '2-hour window'}
                          </span>
                        </span>
                        {preview.mfaRequired && (
                          <span className="px-2 py-0.5 rounded bg-emerald-950 border border-emerald-500/40 text-emerald-300 font-bold text-[10px]">
                            MFA + 5m Re-Auth Enforced
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Approvals so far:{' '}
                        {preview.approvals.length === 0 ? (
                          <span className="text-amber-300 font-semibold">0 (None yet)</span>
                        ) : (
                          <span className="text-emerald-300 font-mono">
                            {preview.approvals
                              .map((a) => `${a.email} (${a.channel === 'gmail_link' ? 'Gmail' : 'Console'})`)
                              .join(', ')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Require Super Admin to be signed in as preview.recipientEmail */}
                  {!completed && !preview.tokenUsed && !preview.tokenExpired && preview.status === 'pending_approvals' && !isSignedInAsRecipient && (
                    <div className="p-4 rounded-xl bg-amber-950/60 border border-amber-500/40 text-xs text-amber-100 space-y-3">
                      <div className="font-bold flex items-center gap-1.5 text-amber-300">
                        <Lock className="w-4 h-4 shrink-0" />
                        <span>
                          {hasEmailMismatch
                            ? `Signed in as ${currentUser?.email} — Must Verify as ${preview.recipientEmail}`
                            : `Super Admin Sign-In Required (${preview.recipientEmail})`}
                        </span>
                      </div>
                      <p className="leading-relaxed text-amber-100/90">
                        To prevent unauthorized approval from sent email copies, only the verified Google account{' '}
                        <strong>{preview.recipientEmail}</strong> can confirm this vote.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={signingIn}
                          onClick={() => void handleSignInRecipientGoogle()}
                          className="inline-flex items-center gap-2.5 px-4 py-2 rounded-lg bg-white hover:bg-slate-100 text-slate-900 font-bold text-xs cursor-pointer disabled:opacity-50"
                        >
                          <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
                            <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                            <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                            <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                          </svg>
                          <span>{signingIn ? 'Signing in...' : `Sign in with Google (${preview.recipientEmail})`}</span>
                        </button>
                        {hasEmailMismatch && (
                          <button
                            type="button"
                            onClick={() => void signOut(auth)}
                            className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs cursor-pointer"
                          >
                            Sign Out
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {!completed && (preview.tokenUsed || preview.tokenExpired || preview.status !== 'pending_approvals') && (
                    <div className="p-3.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-slate-300 flex items-start gap-2.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>
                        {preview.tokenUsed
                          ? 'This single-use Gmail approval link has already been redeemed.'
                          : preview.tokenExpired
                          ? 'This Gmail approval link has expired.'
                          : `This request is already finalized (${preview.status}).`}
                      </span>
                    </div>
                  )}

                  {canAct && (
                    <div className="space-y-3">
                      <p className="text-[11px] text-slate-400 text-center">
                        Authenticated as <span className="text-emerald-300 font-mono">{preview.recipientEmail}</span>. Opening this email link never approves automatically — explicit confirmation and recent sign-in are required.
                      </p>

                      {needsReauth && (
                        <div className="p-3 rounded-xl bg-amber-950/70 border border-amber-500/40 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
                          <span>Step-up re-authentication (&lt; 5 min) required before finalizing.</span>
                          <button
                            type="button"
                            disabled={reauthBusy}
                            onClick={() => void handleStepUpReauth()}
                            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer disabled:opacity-50"
                          >
                            {reauthBusy ? 'Re-Authenticating...' : 'Verify Identity Now'}
                          </button>
                        </div>
                      )}

                      <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-800/80 border border-slate-700 text-xs text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={explicitConfirmed}
                          onChange={(e) => setExplicitConfirmed(e.target.checked)}
                          className="mt-0.5 accent-emerald-500 cursor-pointer"
                        />
                        <span>
                          I confirm I am <strong>{preview.recipientEmail}</strong> and I authorize recording my single-use decision for <strong>{preview.targetEmail}</strong> ({ACTION_LABELS[preview.actionType] || preview.actionType}).
                        </span>
                      </label>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <button
                          type="button"
                          disabled={submitting || !explicitConfirmed}
                          onClick={() => void handleConfirm('approve')}
                          className={`py-3 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 ${
                            action === 'approve'
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white ring-2 ring-emerald-400/50'
                              : 'bg-emerald-700/80 hover:bg-emerald-600 text-white'
                          }`}
                        >
                          {preview.actionType === 'unrevoke' ? (
                            <UserCheck className="w-4 h-4" />
                          ) : (
                            <UserX className="w-4 h-4" />
                          )}
                          <span>
                            {submitting
                              ? 'Submitting...'
                              : `Confirm Approve (${preview.approvals.length + 1}/${preview.requiredApprovals})`}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={submitting || !explicitConfirmed}
                          onClick={() => void handleConfirm('reject')}
                          className={`py-3 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 ${
                            action === 'reject'
                              ? 'bg-rose-600 hover:bg-rose-500 text-white ring-2 ring-rose-400/50'
                              : 'bg-rose-950/90 hover:bg-rose-900 border border-rose-500/40 text-rose-200'
                          }`}
                        >
                          <XCircle className="w-4 h-4" />
                          <span>{submitting ? 'Submitting...' : 'Confirm Reject Request'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2 border-t border-slate-800 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => onDone(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                >
                  Return to Scrap Pay
                </button>
                <button
                  type="button"
                  onClick={() => onDone(true)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  Open Governance Console
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
