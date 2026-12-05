import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  Users,
  FileText,
  Lock,
  Fingerprint,
  UserPlus,
  UserX,
  UserCheck,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Copy,
  Megaphone,
  Server,
  Rocket,
  Activity,
  Headphones,
  EyeOff,
  Sliders,
  Mail
} from 'lucide-react';
import {
  SEVEN_ADMIN_BLUEPRINT,
  ROLE_PERMISSION_MATRIX,
  REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS,
  QUORUM_POLICY_MATRIX,
  hasAdminPermission,
  type AdminUserRecord,
  type AdminInvitationRecord,
  type AdminRevocationActionType,
  type AdminRevocationRequestRecord,
  type AdminAuditLogRecord,
  type AdminRoleId,
  type AdminPermission,
  type FrontendSiteConfig,
  type DeploymentRequestRecord,
  type OperationalIncidentRecord,
  type SupportTicketRecord,
  type SupportTicketPriority,
  type SupportTicketStatus,
  type SupportTicketDepartment,
  type SupportTicketInternalNote,
  type SupportSlaConfig
} from '../types/adminAuth';
import {
  DEFAULT_SITE_CONFIG,
  createAdminInvite,
  revokeAdminInvite,
  createAdminRevocationRequest,
  approveAdminRevocationRequest,
  rejectAdminRevocationRequest,
  submitSelfRevokeOrUnrevokeRequest,
  fetchMyRevocationRequests,
  updateAdminRolePermissions,
  triggerEmergencySuperAdminRecovery,
  saveFrontendSiteConfig,
  recordDevWorkflowCheck,
  submitProductionDeployRequest,
  reviewProductionDeployRequest,
  updateOperationalIncident,
  fetchMaskedCustomerDirectory,
  manageSupportTicketOrAccount,
  replyToSupportTicket,
  addSupportTicketInternalNote,
  fetchSupportSlaConfig,
  saveSupportSlaConfig,
  checkOverdueSupportTickets,
  subscribeTicketInternalNotes,
  subscribeAdminUsers,
  subscribeAdminInvitations,
  subscribeAdminRevocationRequests,
  subscribeMyRevocationRequests,
  subscribeAdminAuditLogs,
  subscribeFrontendSiteConfig,
  subscribeFrontendTelemetry,
  subscribeDeploymentRequests,
  subscribeOperationalIncidents,
  subscribeSupportTicketsForAdmin,
  type MaskedCustomerSummary,
  type FrontendTelemetryEvent
} from '../services/adminAuthService';
import { requestGmailSendToken, getCachedGmailAccessToken } from '../firebase';

interface SharedPanelProps {
  admin: AdminUserRecord;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onRequireReauth: (label: string, retry: () => Promise<void>) => void;
}

const ROLE_LABELS: Record<AdminRoleId, string> = {
  super_admin: 'Super Admin',
  frontend_admin: 'Frontend Admin',
  backend_engineer: 'Backend Engineer',
  backend_ops_admin: 'Backend Operations Admin',
  user_admin: 'User Dept Admin',
  picker_admin: 'Picker Boy Dept Admin',
  financial_admin: 'Financial Dept Admin'
};

/**
 * 1. Department & 7-Seat Executive Overview
 */
export const AdminOverviewPanel: React.FC<{
  admin: AdminUserRecord;
  onOpenMfaModal: () => void;
  onNavigateTab: (tab: any) => void;
}> = ({ admin, onOpenMfaModal, onNavigateTab }) => {
  const [adminUsers, setAdminUsers] = useState<AdminUserRecord[]>([]);
  const [myRequests, setMyRequests] = useState<AdminRevocationRequestRecord[]>([]);
  const [selfRevokeOpen, setSelfRevokeOpen] = useState(false);
  const [selfRevokeReason, setSelfRevokeReason] = useState('');
  const [selfRevokeBusy, setSelfRevokeBusy] = useState(false);
  const [selfNotice, setSelfNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  useEffect(() => {
    const unsubMine = subscribeMyRevocationRequests(admin.uid, setMyRequests);
    void fetchMyRevocationRequests()
      .then((reqs) => {
        if (reqs.length > 0) setMyRequests(reqs);
      })
      .catch(() => null);
    let unsubAdmins = () => {};
    if (admin.role === 'super_admin') {
      unsubAdmins = subscribeAdminUsers(setAdminUsers);
    }
    return () => {
      unsubMine();
      unsubAdmins();
    };
  }, [admin.role, admin.uid]);

  const isPrimaryOwner = (admin.email || '').toLowerCase() === 'scrappay.business@gmail.com';
  const pendingSelfRevoke = myRequests.find(
    (r) => r.status === 'pending_approvals' && r.actionType === 'revoke'
  );

  const handleSubmitSelfRevoke = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selfRevokeReason.trim().length < 5) {
      setSelfNotice({ type: 'error', text: 'Please provide a clear reason (at least 5 characters).' });
      return;
    }
    setSelfRevokeBusy(true);
    setSelfNotice(null);
    try {
      const gmailToken = await requestGmailSendToken(admin.email);
      const created = await submitSelfRevokeOrUnrevokeRequest({
        actionType: 'revoke',
        reason: selfRevokeReason.trim(),
        gmailAccessToken: gmailToken
      });
      setMyRequests((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      setSelfRevokeOpen(false);
      setSelfRevokeReason('');
      const sentCount = (created.emailDispatches || []).filter((d) => d.status === 'sent').length;
      setSelfNotice({
        type: 'info',
        text:
          sentCount > 0
            ? `Self-revoke emails sent from your Gmail (${created.senderEmail || admin.email}) to ${sentCount} Super Admin inbox(es). Your role remains active until all 3 Super Admins approve.`
            : `Self-revoke request queued (0/${created.requiredApprovals}). Grant Gmail send permission or ask all 3 Super Admins to approve in Governance Console.`
      });
    } catch (err: any) {
      setSelfNotice({ type: 'error', text: err?.message || 'Could not submit self-revoke request.' });
    } finally {
      setSelfRevokeBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Verified Admin Identity & MFA Security Posture Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold uppercase tracking-wide">
              {ROLE_LABELS[admin.role]}
            </span>
            <span className="px-2.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold uppercase">
              Dept: {admin.department}
            </span>
            <span className="px-2.5 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-bold uppercase">
              Status: {admin.status}
            </span>
          </div>
          <h2 className="text-lg font-black text-slate-950 font-display mt-1">
            {admin.displayName} ({admin.email})
          </h2>
          <p className="text-xs text-slate-600">
            Authorized Permissions ({admin.permissions.length}):{' '}
            <span className="font-mono text-slate-800">
              {admin.permissions.slice(0, 6).join(', ')}
              {admin.permissions.length > 6 ? ` +${admin.permissions.length - 6} more` : ''}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          {admin.mfaEnrolled ? (
            <div className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>TOTP MFA Active</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenMfaModal}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Fingerprint className="w-4 h-4" />
              <span>Enroll TOTP MFA Now</span>
            </button>
          )}
        </div>
      </div>

      {/* Self-Service Role Revocation Governance Card (For any non-root administrator role) */}
      {!isPrimaryOwner && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-black text-slate-950 flex items-center gap-2">
                <Mail className="w-4 h-4 text-rose-600" />
                <span>Self-Service Role Revocation (Requires All 3 Super Admin Gmail Approvals)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                If you need to step down or revoke your {ROLE_LABELS[admin.role]} access, submitting a request dispatches individual approval links to all 3 active Super Admin Gmails.
              </p>
            </div>
            {!pendingSelfRevoke && (
              <button
                type="button"
                onClick={() => {
                  setSelfNotice(null);
                  setSelfRevokeOpen(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 self-start"
              >
                <UserX className="w-3.5 h-3.5" />
                <span>Request Self-Revoke Role</span>
              </button>
            )}
          </div>

          {selfNotice && (
            <div
              className={`p-3 rounded-xl text-xs border ${
                selfNotice.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-sky-50 border-sky-200 text-sky-900'
              }`}
            >
              {selfNotice.text}
            </div>
          )}

          {pendingSelfRevoke && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-bold">
                  Pending Self-Revoke Request ({pendingSelfRevoke.approvals?.length || 0} /{' '}
                  {pendingSelfRevoke.requiredApprovals || REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS} Super Admins Approved)
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-200/70 text-amber-900 text-[10px] font-bold uppercase">
                  Awaiting Gmail / Console Approvals
                </span>
              </div>
              <div className="text-[11px] text-amber-900">
                Sender Gmail: <span className="font-mono font-bold">{pendingSelfRevoke.senderEmail || admin.email}</span> · Reason: {pendingSelfRevoke.reason}
              </div>
              {pendingSelfRevoke.approvals && pendingSelfRevoke.approvals.length > 0 && (
                <div className="text-[11px] font-mono text-emerald-800">
                  Approved by:{' '}
                  {pendingSelfRevoke.approvals
                    .map((a) => `${a.email} (${a.channel === 'gmail_link' ? 'Gmail' : 'Console'})`)
                    .join(', ')}
                </div>
              )}
              {pendingSelfRevoke.emailDispatches && pendingSelfRevoke.emailDispatches.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {pendingSelfRevoke.emailDispatches.map((d) => (
                    <span
                      key={d.email}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                        d.status === 'sent'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-white border-amber-300 text-amber-900'
                      }`}
                    >
                      {d.email}: {d.status === 'sent' ? `Sent from ${d.senderEmail || pendingSelfRevoke.senderEmail || admin.email}` : d.status === 'smtp_not_configured' ? 'Pending Gmail Permission' : 'Failed'}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Self-Revoke Reason Modal */}
      {selfRevokeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <form
            onSubmit={handleSubmitSelfRevoke}
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-950">
                Request Self-Revocation of {ROLE_LABELS[admin.role]}
              </h3>
              <button
                type="button"
                onClick={() => setSelfRevokeOpen(false)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              This sends approval request emails <strong>directly from your Gmail ({admin.email})</strong> to all 3 active Super Admins. Your role will be revoked only after{' '}
              <strong>all 3 Super Admins approve</strong> while signed into their own Super Admin accounts.
            </p>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Reason for Revoking Your Role (min 5 chars)
              </label>
              <textarea
                required
                minLength={5}
                maxLength={300}
                rows={3}
                value={selfRevokeReason}
                onChange={(e) => setSelfRevokeReason(e.target.value)}
                placeholder="e.g. Stepping down from role / rotating credentials..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelfRevokeOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={selfRevokeBusy || selfRevokeReason.trim().length < 5}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
              >
                {selfRevokeBusy ? 'Sending from Your Gmail...' : `Confirm & Send from ${admin.email}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 7-Seat Multi-Department Architecture Grid */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-black text-slate-950 font-display">
              Scrap Pay 7-Administrator Organization Structure
            </h3>
            <p className="text-xs text-slate-500">
              Strict least-privilege department boundaries enforced by Cloud Functions &amp; Security Rules
            </p>
          </div>
          {admin.role === 'super_admin' && (
            <button
              type="button"
              onClick={() => onNavigateTab('admin_accounts')}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer self-start"
            >
              Manage Seats &amp; Invitations
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {SEVEN_ADMIN_BLUEPRINT.map((seat) => {
            const assignedList = adminUsers.filter((u) => u.role === seat.role && u.status !== 'revoked');
            const isCurrentSeat = admin.role === seat.role;
            return (
              <div
                key={seat.role}
                className={`p-4 rounded-xl border space-y-2 ${
                  isCurrentSeat
                    ? 'bg-emerald-50/50 border-emerald-300'
                    : 'bg-slate-50/70 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-950">{seat.title}</span>
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-mono text-slate-600 tabular-nums">
                    {assignedList.length || (isCurrentSeat ? 1 : 0)} / {seat.seatLimit} {seat.seatLimit === 1 ? 'Seat' : 'Seats'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">{seat.summary}</p>
                <div className="pt-1 border-t border-slate-200/70 text-[11px] space-y-1">
                  {assignedList.length > 0 ? (
                    assignedList.map((assigned) => (
                      <div key={assigned.uid} className="flex items-center justify-between text-emerald-800 font-bold gap-2">
                        <span className="truncate">{assigned.email}</span>
                        <span className="uppercase text-[10px] shrink-0">{assigned.status}</span>
                      </div>
                    ))
                  ) : isCurrentSeat ? (
                    <span className="text-emerald-700 font-bold">Active Session ({admin.email})</span>
                  ) : (
                    <span className="text-slate-400 font-medium">Seat Available / Invite-Only</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/**
 * 2. Super Admin ONLY: Account Provisioning, Invite-Only Flow, Permission Matrix & Session Revocation
 */
export const SuperAdminAccountsPanel: React.FC<SharedPanelProps> = ({
  admin,
  onToast,
  onRequireReauth
}) => {
  const [adminUsers, setAdminUsers] = useState<AdminUserRecord[]>([]);
  const [invitations, setInvitations] = useState<AdminInvitationRecord[]>([]);
  const [revocationRequests, setRevocationRequests] = useState<AdminRevocationRequestRecord[]>([]);
  const [proposingRevoke, setProposingRevoke] = useState<{
    target: AdminUserRecord;
    actionType: AdminRevocationActionType;
  } | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revocationBusy, setRevocationBusy] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<AdminRoleId>('financial_admin');
  const [busy, setBusy] = useState(false);
  const [lastIssuedSecret, setLastIssuedSecret] = useState<{
    id: string;
    email: string;
    role: string;
    secret: string;
  } | null>(null);
  const [shareBaseUrl, setShareBaseUrl] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const saved = window.localStorage.getItem('scrappay_public_portal_url');
      if (saved && saved.trim()) return saved.trim().replace(/\/+$/, '');
    } catch {
      // ignore storage failure
    }
    const origin = window.location.origin;
    return origin.includes('://ais-dev-')
      ? origin.replace('://ais-dev-', '://ais-pre-')
      : origin;
  });
  const [editingPermsUser, setEditingPermsUser] = useState<AdminUserRecord | null>(null);
  const [draftPerms, setDraftPerms] = useState<AdminPermission[]>([]);
  const [showRecoveryPanel, setShowRecoveryPanel] = useState(false);
  const [recoverySecret, setRecoverySecret] = useState('');
  const [recoveryReason, setRecoveryReason] = useState('');
  const [recoveryRevokeUids, setRecoveryRevokeUids] = useState<string[]>([]);
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  useEffect(() => {
    const u1 = subscribeAdminUsers(setAdminUsers);
    const u2 = subscribeAdminInvitations(setInvitations);
    const u3 = subscribeAdminRevocationRequests(setRevocationRequests);
    return () => {
      u1();
      u2();
      u3();
    };
  }, []);

  const executeWithReauth = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err: any) {
      if (String(err?.message || '').includes('REAUTH_REQUIRED')) {
        onRequireReauth(label, fn);
      } else {
        onToast(err?.message || 'Action failed', 'error');
      }
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await executeWithReauth(`Invite ${ROLE_LABELS[inviteRole]}`, async () => {
      const res = await createAdminInvite({
        email: inviteEmail.trim(),
        displayName: inviteName.trim(),
        role: inviteRole
      });
      setLastIssuedSecret({
        id: res.invitation.id,
        email: res.invitation.email,
        role: ROLE_LABELS[res.invitation.role],
        secret: res.oneTimeSecret
      });
      setInviteEmail('');
      setInviteName('');
      onToast(`Invitation created for ${res.invitation.email}`, 'success');
    });
    setBusy(false);
  };

  return (
    <div className="space-y-6">
      {/* One-Time Secret Banner */}
      {lastIssuedSecret && (
        <div className="p-4 rounded-2xl bg-emerald-950 text-white border border-emerald-600 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black uppercase tracking-wider text-emerald-300">
              One-Time Admin Invitation Credentials (Copy Now — Not Shown Again)
            </span>
            <button
              type="button"
              onClick={() => setLastIssuedSecret(null)}
              className="text-xs text-slate-300 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono bg-slate-900/90 p-3 rounded-xl">
            <div>
              <span className="text-slate-400 block text-[10px]">Email / Role</span>
              {lastIssuedSecret.email} ({lastIssuedSecret.role})
            </div>
            <div>
              <span className="text-slate-400 block text-[10px]">Invitation ID</span>
              {lastIssuedSecret.id}
            </div>
            <div>
              <span className="text-slate-400 block text-[10px]">Secret Code</span>
              <span className="text-emerald-300 font-bold">{lastIssuedSecret.secret}</span>
            </div>
          </div>
          <div className="space-y-1.5 bg-slate-900/70 p-3 rounded-xl border border-emerald-700/50">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              Public / Shareable Portal URL (Use Shared ais-pre- or Netlify URL — never ais-dev-)
            </label>
            <input
              type="url"
              value={shareBaseUrl}
              onChange={(e) => {
                const next = e.target.value;
                setShareBaseUrl(next);
                try {
                  if (next.trim()) {
                    window.localStorage.setItem('scrappay_public_portal_url', next.trim().replace(/\/+$/, ''));
                  } else {
                    window.localStorage.removeItem('scrappay_public_portal_url');
                  }
                } catch {
                  // ignore
                }
              }}
              placeholder="https://your-site.netlify.app"
              className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white focus:border-emerald-400 focus:outline-none"
            />
            {typeof window !== 'undefined' && window.location.origin.includes('://ais-dev-') && (
              <p className="text-[11px] text-amber-300">
                Note: Your current developer link (<code className="font-mono">ais-dev-...</code>) only opens for{' '}
                <code className="font-mono">scrappay.business@gmail.com</code>. We automatically switched the share link to{' '}
                <code className="font-mono">ais-pre-...</code> (or paste your Netlify URL above).
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const cleanBase = shareBaseUrl.trim().replace(/\/+$/, '');
                const inviteUrl = cleanBase
                  ? `${cleanBase}/?admin=1&invitationId=${encodeURIComponent(lastIssuedSecret.id)}`
                  : `/?admin=1&invitationId=${encodeURIComponent(lastIssuedSecret.id)}`;
                navigator.clipboard?.writeText(
                  `Scrap Pay Admin Invite\n` +
                    `Portal URL: ${inviteUrl}\n` +
                    `Email: ${lastIssuedSecret.email}\n` +
                    `Role: ${lastIssuedSecret.role}\n` +
                    `Invitation ID: ${lastIssuedSecret.id}\n` +
                    `Secret Code: ${lastIssuedSecret.secret}\n\n` +
                    `How to Open Your Admin Panel:\n` +
                    `1. Open the Portal URL above (opens Scrap Pay Governance Console -> Redeem Admin Invite).\n` +
                    `2. Sign in with your exact invited email (${lastIssuedSecret.email}) via "Continue with Google Workspace / Gmail" (or create/verify password account).\n` +
                    `3. Confirm the pre-filled Invitation ID (${lastIssuedSecret.id}) and paste your Secret Code.\n` +
                    `4. Click "Activate Invited Admin Seat" to enter your role dashboard.`
                );
                onToast('Invitation details & onboarding steps copied to clipboard.', 'success');
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Onboarding Instructions</span>
            </button>
            <a
              href={`mailto:${encodeURIComponent(lastIssuedSecret.email)}?subject=${encodeURIComponent(
                `Scrap Pay ${lastIssuedSecret.role} Invitation`
              )}&body=${encodeURIComponent(
                (() => {
                  const cleanBase = shareBaseUrl.trim().replace(/\/+$/, '');
                  const inviteUrl = cleanBase
                    ? `${cleanBase}/?admin=1&invitationId=${encodeURIComponent(lastIssuedSecret.id)}`
                    : `/?admin=1&invitationId=${encodeURIComponent(lastIssuedSecret.id)}`;
                  return (
                    `Hello,\n\nYou have been invited as a Scrap Pay ${lastIssuedSecret.role}.\n\n` +
                    `1. Open your direct Admin Portal URL:\n   ${inviteUrl}\n` +
                    `2. Switch to "Redeem Admin Invite" (selected automatically from the link) and sign in with your verified email (${lastIssuedSecret.email})\n` +
                    `3. Enter these one-time credentials:\n` +
                    `   - Invitation ID: ${lastIssuedSecret.id}\n` +
                    `   - Secret Code: ${lastIssuedSecret.secret}\n` +
                    `4. Click "Activate Invited Admin Seat" to launch your Admin Panel.\n\n` +
                    `This invitation expires in 48 hours.`
                  );
                })()
              )}`}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-emerald-500/40 text-emerald-200 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Send via Email App</span>
            </a>
          </div>
        </div>
      )}

      {/* Invite New Department Admin Form */}
      <form
        onSubmit={handleSendInvite}
        className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4"
      >
        <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100">
          <UserPlus className="w-4 h-4 text-emerald-700" />
          <h3 className="text-sm font-black text-slate-950">
            Invite Administrator (Up to 3 Super Admins + 6 Department Seats)
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              required
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              placeholder="e.g. Omkar / Priya Sharma"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">Verified Email</label>
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="admin@gmail.com"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">Administrator Seat Role</label>
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as AdminRoleId)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-white focus:border-emerald-600 focus:outline-none"
            >
              {SEVEN_ADMIN_BLUEPRINT.map((s) => (
                <option key={s.role} value={s.role}>
                  {s.title} ({s.departmentLabel}{s.seatLimit > 1 ? ` · Max ${s.seatLimit}` : ''})
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Issuing Invitation...' : 'Generate Invite-Only Credentials'}
          </button>
        </div>
      </form>

      {/* Provisioned Administrators Table */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <h3 className="text-sm font-black text-slate-950">
          Provisioned Administrators ({adminUsers.filter((u) => u.status !== 'revoked').length} / 9 Max Seats)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                <th className="py-2 pr-3">Administrator</th>
                <th className="py-2 pr-3">Role &amp; Dept</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">MFA</th>
                <th className="py-2 text-right">Governance Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {adminUsers.map((u) => (
                <tr key={u.uid}>
                  <td className="py-3 pr-3">
                    <div className="font-bold text-slate-950">{u.displayName}</div>
                    <div className="text-[11px] text-slate-500 font-mono">{u.email}</div>
                  </td>
                  <td className="py-3 pr-3">
                    <div className="font-bold text-slate-800">{ROLE_LABELS[u.role] || u.role}</div>
                    <div className="text-[10px] text-slate-500 uppercase">{u.department}</div>
                  </td>
                  <td className="py-3 pr-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        u.status === 'active'
                          ? 'bg-emerald-100 text-emerald-800'
                          : u.status === 'suspended'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {u.status}
                    </span>
                  </td>
                  <td className="py-3 pr-3">
                    <span className={u.mfaEnrolled ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                      {u.mfaEnrolled ? 'TOTP Active' : 'Pending'}
                    </span>
                  </td>
                  <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                    {u.role !== 'super_admin' && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPermsUser(u);
                          setDraftPerms([...(u.permissions || [])]);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] cursor-pointer"
                      >
                        Permissions
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setRevokeReason('');
                        setProposingRevoke({ target: u, actionType: 'revoke_sessions' });
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] cursor-pointer"
                    >
                      Request Session Reset
                    </button>
                    {u.uid !== admin.uid && (u.email || '').toLowerCase() !== 'scrappay.business@gmail.com' && (
                      <>
                        {u.status === 'active' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeReason('');
                                setProposingRevoke({ target: u, actionType: 'suspend' });
                              }}
                              className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-[11px] cursor-pointer"
                            >
                              Request Suspend
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeReason('');
                                setProposingRevoke({ target: u, actionType: 'revoke' });
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-[11px] cursor-pointer"
                            >
                              Request Revoke
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setRevokeReason('');
                              setProposingRevoke({ target: u, actionType: 'unrevoke' });
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-900 font-bold text-[11px] cursor-pointer"
                          >
                            Request Unrevoke
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {adminUsers.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    Initialize Super Admin with deployed Cloud Functions to populate /adminUsers.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Documented Super Admin 1 / 2 / 3 Quorum Governance Policy Matrix */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-black text-slate-950">
              Super Admin Quorum Governance Policy &amp; Anti-Self-Approval Rules
            </h3>
            <p className="text-[11px] text-slate-500">
              Server-enforced policy adapts cleanly for 1, 2, or 3 active Super Admin seats without impossible deadlocks or silent downgrades. Proposers and target seats are strictly barred from self-approval.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-700 self-start">
            Active Super Admins: {adminUsers.filter((u) => u.role === 'super_admin' && u.status === 'active').length} / 3
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {QUORUM_POLICY_MATRIX.map((tier) => {
            const activeSaCount = adminUsers.filter((u) => u.role === 'super_admin' && u.status === 'active').length;
            const isCurrentTier = activeSaCount === tier.activeSuperAdmins;
            return (
              <div
                key={tier.activeSuperAdmins}
                className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                  isCurrentTier ? 'bg-emerald-50/70 border-emerald-300' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-slate-950">{tier.label}</span>
                  {isCurrentTier && (
                    <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-black uppercase">
                      Current
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-700">
                  <strong>Super Admin Proposal:</strong> {tier.superAdminProposalRule}
                </p>
                <p className="text-[11px] text-slate-700">
                  <strong>Self-Service Request:</strong> {tier.selfServiceRule}
                </p>
                <p className="text-[11px] text-amber-800">
                  <strong>Recovery:</strong> {tier.recoveryNote}
                </p>
              </div>
            );
          })}
        </div>

        {(admin.email || '').toLowerCase() === 'scrappay.business@gmail.com' && (
          <div className="p-4 rounded-xl bg-amber-50/80 border border-amber-200 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h4 className="text-xs font-black text-amber-950">
                  Owner Break-Glass Emergency Recovery
                </h4>
                <p className="text-[11px] text-amber-900">
                  Revokes compromised Super Admin seats and restores verified owner authority using server <code className="font-mono bg-white px-1 rounded">SUPER_ADMIN_RECOVERY_SECRET</code> + step-up re-auth + MFA. All events are logged in immutable audit logs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRecoveryPanel((v) => !v)}
                className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold cursor-pointer"
              >
                {showRecoveryPanel ? 'Hide Break-Glass Form' : 'Open Break-Glass Recovery'}
              </button>
            </div>
            {showRecoveryPanel && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void executeWithReauth('Execute Owner Break-Glass Recovery', async () => {
                    setRecoveryBusy(true);
                    try {
                      const res = await triggerEmergencySuperAdminRecovery({
                        recoverySecret: recoverySecret.trim(),
                        reason: recoveryReason.trim(),
                        compromisedSuperAdminUids: recoveryRevokeUids
                      });
                      setRecoverySecret('');
                      setRecoveryReason('');
                      setRecoveryRevokeUids([]);
                      setShowRecoveryPanel(false);
                      onToast(`Break-Glass Recovery executed (${res.recoveryEvent.id}) & audited.`, 'success');
                    } finally {
                      setRecoveryBusy(false);
                    }
                  });
                }}
                className="space-y-3 pt-2 border-t border-amber-200"
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-800 mb-1">
                      Server Recovery Secret (SUPER_ADMIN_RECOVERY_SECRET)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={12}
                      autoComplete="off"
                      value={recoverySecret}
                      onChange={(e) => setRecoverySecret(e.target.value)}
                      placeholder="12+ character recovery secret"
                      className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-800 mb-1">
                      Incident &amp; Recovery Reason (min 8 chars)
                    </label>
                    <input
                      type="text"
                      required
                      minLength={8}
                      maxLength={300}
                      value={recoveryReason}
                      onChange={(e) => setRecoveryReason(e.target.value)}
                      placeholder="e.g. Co-Super Admin account compromised or device lost"
                      className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs"
                    />
                  </div>
                </div>
                {adminUsers.filter((u) => u.role === 'super_admin' && u.uid !== admin.uid).length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-bold text-slate-800 block">
                      Optional: Immediately Revoke Compromised Co-Super Admin Seat(s)
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {adminUsers
                        .filter((u) => u.role === 'super_admin' && u.uid !== admin.uid)
                        .map((co) => (
                          <label
                            key={co.uid}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-[11px] cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={recoveryRevokeUids.includes(co.uid)}
                              onChange={(e) =>
                                setRecoveryRevokeUids((prev) =>
                                  e.target.checked ? [...prev, co.uid] : prev.filter((id) => id !== co.uid)
                                )
                              }
                            />
                            <span className="font-mono">{co.email}</span>
                            <span className="text-slate-500">({co.status})</span>
                          </label>
                        ))}
                    </div>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={recoveryBusy}
                  className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {recoveryBusy ? 'Executing Recovery...' : 'Execute Audited Break-Glass Recovery'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Super Admin Peer Quorum Revocation & Unrevocation Approvals */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-black text-slate-950">
              Role Revocation &amp; Unrevocation Approvals ({revocationRequests.filter((r) => r.status === 'pending_approvals').length} Pending · Peer Quorum Required)
            </h3>
            <p className="text-[11px] text-slate-500">
              Both revoking and unrevoking require independent peer Super Admin approval via Gmail links or the Governance Console. Initiators and targets can never approve their own requests.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-700 self-start">
            Active Super Admins: {adminUsers.filter((u) => u.role === 'super_admin' && u.status === 'active').length} / 3
          </span>
        </div>

        {revocationRequests.some((r) => r.status === 'pending_approvals' && r.smtpConfigured === false) && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
            <strong>Gmail Delivery Notice:</strong> Configure server secrets <code className="font-mono bg-white px-1 rounded">SMTP_USER</code> (your Gmail) and <code className="font-mono bg-white px-1 rounded">SMTP_PASS</code> (16-char Gmail App Password) so approval emails arrive directly in eligible Super Admin Gmails. Requests can also be approved below by peer Super Admins.
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                <th className="py-2 pr-3">Target Admin</th>
                <th className="py-2 pr-3">Action, Origin &amp; Quorum Policy</th>
                <th className="py-2 pr-3">Approvals Quorum</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Governance Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {revocationRequests.map((req) => {
                const approvals = Array.isArray(req.approvals) ? req.approvals : [];
                const required = req.requiredApprovals || REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS;
                const alreadySignedByMe = approvals.some((a) => a.uid === admin.uid);
                const isSelfProposerOrTarget =
                  admin.uid === req.requestedByUid || admin.uid === req.targetUid;
                const actionLabel =
                  req.actionType === 'revoke'
                    ? 'Revoke Role'
                    : req.actionType === 'unrevoke'
                    ? 'Unrevoke Role'
                    : req.actionType === 'suspend'
                    ? 'Suspend Role'
                    : 'Reset Sessions';
                const statusBadge =
                  req.status === 'executed'
                    ? 'bg-emerald-100 text-emerald-800'
                    : req.status === 'pending_approvals'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-rose-100 text-rose-800';
                const sentCount = (req.emailDispatches || []).filter((d) => d.status === 'sent').length;
                return (
                  <tr key={req.id}>
                    <td className="py-3 pr-3">
                      <div className="font-bold text-slate-950">{req.targetDisplayName}</div>
                      <div className="text-[11px] text-slate-500 font-mono">{req.targetEmail}</div>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`font-bold ${
                            req.actionType === 'unrevoke' ? 'text-emerald-800' : 'text-slate-800'
                          }`}
                        >
                          {actionLabel} · {ROLE_LABELS[req.targetRole] || req.targetRole}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-bold uppercase">
                          {req.requestOrigin === 'self_service' ? 'Self-Request' : 'Super Admin'}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 max-w-xs truncate" title={req.reason}>
                        Reason: {req.reason}
                      </div>
                      {req.quorumPolicyNote && (
                        <div className="text-[10px] text-indigo-700 mt-0.5 max-w-xs">
                          {req.quorumPolicyNote}
                        </div>
                      )}
                      {req.emailDispatches && req.emailDispatches.length > 0 && (
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          Gmail Dispatch: {sentCount}/{req.emailDispatches.length} sent
                          {req.senderEmail ? ` · Sender: ${req.senderEmail}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <div className="font-bold text-slate-900 tabular-nums">
                        {approvals.length} / {required} Approved
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {approvals
                          .map((a) => `${a.email} (${a.channel === 'gmail_link' ? 'Gmail' : 'Console'})`)
                          .join(', ')}
                      </div>
                    </td>
                    <td className="py-3 pr-3">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${statusBadge}`}>
                        {req.status === 'pending_approvals' ? 'pending' : req.status}
                      </span>
                    </td>
                    <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                      {req.status === 'pending_approvals' ? (
                        <>
                          {alreadySignedByMe ? (
                            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[11px] inline-block">
                              Approved ({approvals.length}/{required})
                            </span>
                          ) : isSelfProposerOrTarget ? (
                            <span
                              title="Anti-self-approval: Proposer and target Super Admins are excluded from voting."
                              className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-300 text-slate-600 font-bold text-[10px] inline-block"
                            >
                              Self-Approval Blocked
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={revocationBusy}
                              onClick={() =>
                                void executeWithReauth(`Approve ${actionLabel} for ${req.targetEmail}`, async () => {
                                  setRevocationBusy(true);
                                  try {
                                    const res = await approveAdminRevocationRequest(req.id);
                                    if (res.executed) {
                                      onToast(`Peer quorum approval reached. ${actionLabel} executed for ${req.targetEmail}.`, 'success');
                                    } else {
                                      onToast(
                                        `Approval recorded (${res.request.approvals.length}/${required}). Waiting for remaining peer Super Admin(s).`,
                                        'info'
                                      );
                                    }
                                  } finally {
                                    setRevocationBusy(false);
                                  }
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
                            >
                              Approve ({approvals.length}/{required})
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={revocationBusy}
                            onClick={() =>
                              void executeWithReauth(`Cancel ${actionLabel} for ${req.targetEmail}`, async () => {
                                setRevocationBusy(true);
                                try {
                                  await rejectAdminRevocationRequest(req.id, 'Rejected by Super Admin');
                                  onToast(`Governance request rejected.`, 'info');
                                } finally {
                                  setRevocationBusy(false);
                                }
                              })
                            }
                            className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-400 font-medium capitalize">
                          {req.status}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {revocationRequests.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    No role revocation or unrevocation proposals submitted yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pending & Historical Invitations */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <h3 className="text-sm font-black text-slate-950">
          Administrator Invitations ({invitations.filter((i) => i.status === 'pending').length} Pending)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                <th className="py-2 pr-3">Administrator</th>
                <th className="py-2 pr-3">Role &amp; Dept</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Invitation ID</th>
                <th className="py-2 text-right">Governance Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invitations.map((inv) => {
                const statusStyles =
                  inv.status === 'accepted'
                    ? 'bg-emerald-100 text-emerald-800'
                    : inv.status === 'pending'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-rose-100 text-rose-800';
                return (
                  <tr key={inv.id}>
                    <td className="py-3 pr-3">
                      <div className="font-bold text-slate-950">{inv.displayName}</div>
                      <div className="text-[11px] text-slate-500 font-mono">{inv.email}</div>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="font-bold text-slate-800">{ROLE_LABELS[inv.role] || inv.role}</div>
                      <div className="text-[10px] text-slate-500 uppercase">{inv.department}</div>
                    </td>
                    <td className="py-3 pr-3">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${statusStyles}`}>
                        {inv.status}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="font-mono text-[11px] text-slate-800">{inv.id}</div>
                      <div className="text-[10px] text-slate-500">
                        {inv.expiresAt
                          ? `Expires ${new Date(inv.expiresAt).toLocaleDateString()}`
                          : inv.createdAt
                          ? `Issued ${new Date(inv.createdAt).toLocaleDateString()}`
                          : ''}
                      </div>
                    </td>
                    <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                      {inv.status === 'pending' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(inv.id);
                              onToast(`Invitation ID copied (${inv.id}).`, 'success');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] cursor-pointer"
                          >
                            Copy ID
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void (async () => {
                                try {
                                  await revokeAdminInvite(inv.id, 'Cancelled by Super Admin');
                                  onToast(`Invitation ${inv.id} revoked.`, 'info');
                                } catch (err: any) {
                                  onToast(err?.message || 'Failed to revoke invitation.', 'error');
                                }
                              })()
                            }
                            className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-[11px] cursor-pointer"
                          >
                            Revoke Invite
                          </button>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-400 font-medium capitalize">
                          {inv.status}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {invitations.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    No administrator invitations issued yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Scoped Permission Editor Modal */}
      {editingPermsUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-950">
                Scoped Permissions: {editingPermsUser.displayName}
              </h3>
              <button
                type="button"
                onClick={() => setEditingPermsUser(null)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {(ROLE_PERMISSION_MATRIX[editingPermsUser.role] || []).map((perm) => {
                const checked = draftPerms.includes(perm);
                return (
                  <label
                    key={perm}
                    className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200 text-xs cursor-pointer hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setDraftPerms((prev) =>
                          e.target.checked ? [...prev, perm] : prev.filter((p) => p !== perm)
                        );
                      }}
                    />
                    <span className="font-mono text-slate-800">{perm}</span>
                  </label>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() =>
                void executeWithReauth(`Update permissions for ${editingPermsUser.email}`, async () => {
                  await updateAdminRolePermissions(editingPermsUser.uid, draftPerms);
                  setEditingPermsUser(null);
                  onToast('Role permissions updated and logged to audit trail.', 'success');
                })
              }
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              Save Role Permissions
            </button>
          </div>
        </div>
      )}

      {/* 3-of-3 Quorum Revocation Proposal Modal */}
      {proposingRevoke && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (revokeReason.trim().length < 5) {
                onToast('Enter a clear reason (minimum 5 characters).', 'error');
                return;
              }
              const target = proposingRevoke.target;
              const actionType = proposingRevoke.actionType;
              void executeWithReauth(`Propose ${actionType} for ${target.email}`, async () => {
                setRevocationBusy(true);
                try {
                  const gmailToken = getCachedGmailAccessToken() || (await requestGmailSendToken(admin.email).catch(() => undefined));
                  await createAdminRevocationRequest({
                    targetUid: target.uid,
                    actionType,
                    reason: revokeReason.trim(),
                    ...(gmailToken ? { gmailAccessToken: gmailToken } : {})
                  });
                  setProposingRevoke(null);
                  setRevokeReason('');
                  onToast(
                    'Proposal submitted (0 peer approvals yet — initiator cannot self-approve). Notifications dispatched to independent Super Admin Gmails.',
                    'info'
                  );
                } finally {
                  setRevocationBusy(false);
                }
              });
            }}
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-950">
                Propose{' '}
                {proposingRevoke.actionType === 'revoke'
                  ? 'Role Revocation'
                  : proposingRevoke.actionType === 'unrevoke'
                  ? 'Role Unrevocation (Restore)'
                  : proposingRevoke.actionType === 'suspend'
                  ? 'Role Suspension'
                  : 'Session Reset'}
              </h3>
              <button
                type="button"
                onClick={() => setProposingRevoke(null)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div
              className={`p-3 rounded-xl border text-xs space-y-1 ${
                proposingRevoke.actionType === 'unrevoke'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <div className="font-bold">
                Target: {proposingRevoke.target.displayName} ({proposingRevoke.target.email})
              </div>
              <p className="text-[11px] leading-relaxed">
                This action cannot be approved or executed by the proposer alone. Submitting starts at <strong>0 peer approvals</strong> and dispatches single-use Gmail links to remaining independent Super Admins for unanimous quorum approval.
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Reason (min 5 chars)
              </label>
              <textarea
                required
                minLength={5}
                maxLength={300}
                rows={3}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="State security or operational reason visible in the immutable audit log & Gmail notification..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProposingRevoke(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={revocationBusy || revokeReason.trim().length < 5}
                className={`px-4 py-2 rounded-xl text-white font-bold text-xs cursor-pointer disabled:opacity-50 ${
                  proposingRevoke.actionType === 'unrevoke'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {revocationBusy ? 'Submitting...' : 'Submit Proposal for Peer Quorum'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/**
 * 3. Super Admin ONLY: Immutable Audit Log Viewer
 */
export const AdminAuditLogsPanel: React.FC = () => {
  const [logs, setLogs] = useState<AdminAuditLogRecord[]>([]);
  const [filterStatus, setFilterStatus] = useState<'all' | 'success' | 'denied'>('all');
  const [search, setSearch] = useState('');

  useEffect(() => subscribeAdminAuditLogs(setLogs), []);

  const filtered = logs.filter((l) => {
    if (filterStatus !== 'all' && l.status !== filterStatus) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const afterEmail = String(l.afterValue?.email || l.afterValue?.targetEmail || '').toLowerCase();
      const approverEmails = Array.isArray(l.afterValue?.approverEmails)
        ? l.afterValue.approverEmails.join(' ').toLowerCase()
        : '';
      return (
        l.action.toLowerCase().includes(q) ||
        l.actorEmail.toLowerCase().includes(q) ||
        l.targetId.toLowerCase().includes(q) ||
        afterEmail.includes(q) ||
        approverEmails.includes(q)
      );
    }
    return true;
  });

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div>
          <h3 className="text-base font-black text-slate-950">Immutable Administrator Audit Trail</h3>
          <p className="text-xs text-slate-500">
            Append-only records of every privileged action, denied attempt, MFA/re-auth check, and before/after diffs
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search action / email..."
            className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs focus:border-emerald-600 focus:outline-none"
          />
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as any)}
            className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white font-semibold"
          >
            <option value="all">All Events</option>
            <option value="success">Success</option>
            <option value="denied">Denied Attempts</option>
          </select>
        </div>
      </div>

      <div className="space-y-2.5 max-h-[600px] overflow-y-auto">
        {filtered.map((log) => {
          const targetEmail = log.afterValue?.email || log.afterValue?.targetEmail;
          const targetRole = log.afterValue?.role || log.afterValue?.targetRole;
          const targetAction = log.afterValue?.actionType;
          const approvers = Array.isArray(log.afterValue?.approverEmails)
            ? log.afterValue.approverEmails.join(', ')
            : null;
          return (
            <div
              key={log.id}
              className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                log.status === 'denied' ? 'bg-rose-50/70 border-rose-200' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      log.status === 'denied' ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'
                    }`}
                  >
                    {log.status}
                  </span>
                  <span className="font-mono font-bold text-slate-950">{log.action}</span>
                  <span className="text-slate-500">on {log.targetType}:{log.targetId}</span>
                </div>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
              <div className="text-[11px] text-slate-700">
                Actor: <strong>{log.actorEmail || log.actorUid}</strong> ({log.actorRole} · {log.actorDepartment})
                {log.reauthenticated ? ' · Re-Auth OK' : ''}
                {log.mfaVerified ? ' · MFA Verified' : ''}
              </div>
              {(targetEmail || targetRole || targetAction || approvers) && (
                <div className="text-[11px] text-slate-700">
                  Target Details:{' '}
                  {targetEmail && <strong className="font-mono">{String(targetEmail)}</strong>}
                  {targetRole && <span> ({String(targetRole)})</span>}
                  {targetAction && <span> · Action: {String(targetAction)}</span>}
                  {approvers && <span> · Approvers: {approvers}</span>}
                </div>
              )}
              {log.reason && <div className="text-[11px] text-slate-600">Reason: {log.reason}</div>}
            </div>
          );
        })}
        {filtered.length === 0 && (
          <p className="text-xs text-slate-400 text-center py-8">No matching audit log events recorded yet.</p>
        )}
      </div>
    </div>
  );
};

/**
 * 4. Frontend Admin Department Workspace: Homepage CMS & Telemetry
 */
export const FrontendCmsPanel: React.FC<SharedPanelProps> = ({ admin, onToast }) => {
  const [cfg, setCfg] = useState<FrontendSiteConfig>(DEFAULT_SITE_CONFIG);
  const [telemetry, setTelemetry] = useState<FrontendTelemetryEvent[]>([]);
  const [saving, setSaving] = useState(false);

  const canManage = hasAdminPermission(admin, 'frontend:manage_content');
  const canViewMon = hasAdminPermission(admin, 'frontend:view_monitoring');

  useEffect(() => subscribeFrontendSiteConfig(setCfg), []);
  useEffect(() => {
    if (!canViewMon) return;
    return subscribeFrontendTelemetry(setTelemetry);
  }, [canViewMon]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveFrontendSiteConfig(cfg);
      onToast('Homepage banners and announcements saved & audited.', 'success');
    } catch (err: any) {
      onToast(err?.message || 'Failed to update CMS config', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSave} className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-emerald-700" />
            <h3 className="text-base font-black text-slate-950">Homepage Content, Banners &amp; Announcements</h3>
          </div>
          <span className="text-[11px] text-slate-500">Zero access to finance or private user data</span>
        </div>

        <div className="flex items-center gap-4 flex-wrap">
          <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={cfg.announcementEnabled}
              onChange={(e) => setCfg({ ...cfg, announcementEnabled: e.target.checked })}
            />
            <span>Show Top Announcement Banner</span>
          </label>
          <label className="flex items-center gap-2 text-xs font-bold text-amber-800 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={cfg.maintenanceBannerEnabled}
              onChange={(e) => setCfg({ ...cfg, maintenanceBannerEnabled: e.target.checked })}
            />
            <span>Show Maintenance Notice</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">Announcement (English)</label>
            <input
              type="text"
              disabled={!canManage}
              value={cfg.announcementTextEn}
              onChange={(e) => setCfg({ ...cfg, announcementTextEn: e.target.value })}
              placeholder="Same-day doorstep scrap pickup now live across Jamui!"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">Announcement (Hindi)</label>
            <input
              type="text"
              disabled={!canManage}
              value={cfg.announcementTextHi}
              onChange={(e) => setCfg({ ...cfg, announcementTextHi: e.target.value })}
              placeholder="जमुई में आज ही डोरस्टेप स्क्रैप पिकअप उपलब्ध!"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">First-Order Promo Headline (EN)</label>
            <input
              type="text"
              disabled={!canManage}
              value={cfg.promoBannerHeadlineEn}
              onChange={(e) => setCfg({ ...cfg, promoBannerHeadlineEn: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">Maintenance Message</label>
            <input
              type="text"
              disabled={!canManage}
              value={cfg.maintenanceMessage}
              onChange={(e) => setCfg({ ...cfg, maintenanceMessage: e.target.value })}
              placeholder="Scheduled pickup slot maintenance window..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
        </div>

        {canManage && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Publishing...' : 'Publish Approved Frontend Settings'}
            </button>
          </div>
        )}
      </form>

      {canViewMon && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-3">
          <h3 className="text-sm font-black text-slate-950">Frontend Monitoring &amp; Client Telemetry</h3>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {telemetry.map((ev) => (
              <div key={ev.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex justify-between gap-2">
                <div>
                  <span className="font-mono font-bold uppercase text-slate-800 mr-2">[{ev.level}]</span>
                  <span className="font-bold text-slate-900">{ev.route}:</span>{' '}
                  <span className="text-slate-600">{ev.message}</span>
                </div>
                <span className="text-[11px] text-slate-400 font-mono shrink-0 tabular-nums">
                  {new Date(ev.createdAt).toLocaleTimeString()}
                </span>
              </div>
            ))}
            {telemetry.length === 0 && (
              <p className="text-xs text-slate-400">No client error telemetry reported.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * 5. Backend Engineering Workspace: Health, Dev Workflows & Controlled Prod Deploy Requests
 */
export const BackendEngineeringPanel: React.FC<SharedPanelProps> = ({
  admin,
  onToast,
  onRequireReauth
}) => {
  const [requests, setRequests] = useState<DeploymentRequestRecord[]>([]);
  const [versionTag, setVersionTag] = useState('v2.4.0');
  const [changeSummary, setChangeSummary] = useState('');
  const [checksPassed, setChecksPassed] = useState(true);
  const [workflowSummary, setWorkflowSummary] = useState('');
  const [busy, setBusy] = useState(false);

  const isSuper = admin.role === 'super_admin';
  const canRequest = hasAdminPermission(admin, 'backend:request_prod_deploy');

  useEffect(() => subscribeDeploymentRequests(setRequests), []);

  const handleRecordDevCheck = async () => {
    setBusy(true);
    try {
      await recordDevWorkflowCheck({
        workflowName: 'pre_deploy_build_lint_verification',
        status: 'passed',
        summary: workflowSummary || 'TypeScript compilation, security rules lint, and Cloud Functions syntax validated.'
      });
      setWorkflowSummary('');
      onToast('Development workflow verification logged.', 'success');
    } catch (err: any) {
      onToast(err?.message || 'Failed recording dev workflow check', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await submitProductionDeployRequest({
        targetEnvironment: 'production',
        versionTag,
        changeSummary,
        checksPassed
      });
      setChangeSummary('');
      onToast('Production deployment request queued for Super Admin approval.', 'success');
    } catch (err: any) {
      onToast(err?.message || 'Failed to request deployment', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReviewDeploy = async (requestId: string, decision: 'approved' | 'rejected') => {
    const run = async () => {
      await reviewProductionDeployRequest({
        requestId,
        decision,
        reviewNote: `${decision.toUpperCase()} by Super Admin (${admin.email})`
      });
      onToast(`Deployment request ${decision}.`, 'success');
    };
    try {
      await run();
    } catch (err: any) {
      if (String(err?.message || '').includes('REAUTH_REQUIRED')) {
        onRequireReauth(`${decision} production deploy`, run);
      } else {
        onToast(err?.message || 'Could not update deployment request', 'error');
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">Cloud Functions Runtime</div>
          <div className="text-lg font-black text-slate-950 mt-1">Node / v2 HTTPS Callables</div>
          <div className="text-xs text-emerald-700 font-semibold mt-1">Token Revocation + RBAC Enforced</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">Secrets Boundary</div>
          <div className="text-lg font-black text-slate-950 mt-1">Server-Side Only</div>
          <div className="text-xs text-slate-600 mt-1">Zero Service Account Keys in Client</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">Deploy Governance</div>
          <div className="text-lg font-black text-slate-950 mt-1 tabular-nums">
            {requests.filter((r) => r.status === 'pending_super_admin').length} Pending Approval
          </div>
          <div className="text-xs text-slate-600 mt-1">Super Admin Sign-Off Required</div>
        </div>
      </div>

      {/* Dev Workflow Check */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
        <div className="flex items-center gap-2">
          <Server className="w-4 h-4 text-emerald-700" />
          <h3 className="text-sm font-black text-slate-950">Authorized Development Workflow Diagnostic Log</h3>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={workflowSummary}
            onChange={(e) => setWorkflowSummary(e.target.value)}
            placeholder="Notes on staging / lint / function verification..."
            className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
          <button
            type="button"
            disabled={busy}
            onClick={handleRecordDevCheck}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            Record Dev Diagnostic
          </button>
        </div>
      </div>

      {/* Controlled Production Deployment Request */}
      {canRequest && (
        <form onSubmit={handleRequestDeploy} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2">
            <Rocket className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-black text-slate-950">Request Production Deployment (Controlled Workflow)</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={versionTag}
              onChange={(e) => setVersionTag(e.target.value)}
              placeholder="v2.4.0"
              className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
            />
            <input
              type="text"
              required
              value={changeSummary}
              onChange={(e) => setChangeSummary(e.target.value)}
              placeholder="Describe Functions / Rules release changes..."
              className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={checksPassed}
                onChange={(e) => setChecksPassed(e.target.checked)}
              />
              <span>Build, ESLint rules check &amp; RBAC tests passed</span>
            </label>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              Submit for Super Admin Approval
            </button>
          </div>
        </form>
      )}

      {/* Deployment Requests Queue */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-black text-slate-950">Deployment Approval Queue</h3>
        <div className="space-y-2">
          {requests.map((r) => (
            <div key={r.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-bold text-slate-950">
                  {r.versionTag} ({r.targetEnvironment}) ·{' '}
                  <span className="uppercase text-emerald-700">{r.status}</span>
                </div>
                <p className="text-slate-600 mt-0.5">{r.changeSummary}</p>
                <span className="text-[11px] text-slate-400">Requested by {r.requestedByEmail}</span>
              </div>
              {isSuper && r.status === 'pending_super_admin' && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleReviewDeploy(r.id, 'approved')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer"
                  >
                    Approve Deploy
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleReviewDeploy(r.id, 'rejected')}
                    className="px-3 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-[11px] cursor-pointer"
                  >
                    Reject
                  </button>
                </div>
              )}
            </div>
          ))}
          {requests.length === 0 && (
            <p className="text-xs text-slate-400">No deployment requests submitted yet.</p>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * 6. Backend Operations Admin Workspace: Logs, Failed Jobs, Notification Monitoring & Incidents
 */
export const BackendOpsPanel: React.FC<SharedPanelProps> = ({ onToast }) => {
  const [incidents, setIncidents] = useState<OperationalIncidentRecord[]>([]);
  const [telemetry, setTelemetry] = useState<FrontendTelemetryEvent[]>([]);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [severity, setSeverity] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [source, setSource] = useState<OperationalIncidentRecord['source']>('fcm_push');

  useEffect(() => {
    const u1 = subscribeOperationalIncidents(setIncidents);
    const u2 = subscribeFrontendTelemetry(setTelemetry);
    return () => {
      u1();
      u2();
    };
  }, []);

  const handleLogIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateOperationalIncident({
        severity,
        source,
        title,
        details,
        status: 'investigating',
        investigationNote: 'Opened in Backend Operations console'
      });
      setTitle('');
      setDetails('');
      onToast('Operational incident recorded for investigation.', 'success');
    } catch (err: any) {
      onToast(err?.message || 'Failed logging incident', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleLogIncident} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-black text-slate-950">Log Operational Failure / Notification Incident</h3>
          </div>
          <span className="text-[11px] text-slate-500">Zero production deploy or financial write access</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select
            value={source}
            onChange={(e) => setSource(e.target.value as any)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white"
          >
            <option value="fcm_push">FCM Push Notifications</option>
            <option value="pickup_dispatch">Pickup Dispatch Trigger</option>
            <option value="cloud_function">Cloud Function Runtime</option>
            <option value="frontend_telemetry">Client Telemetry</option>
            <option value="auth_security">Auth / Security Anomaly</option>
          </select>
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value as any)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white"
          >
            <option value="low">Low Severity</option>
            <option value="medium">Medium Severity</option>
            <option value="high">High Severity</option>
            <option value="critical">Critical Severity</option>
          </select>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Incident title"
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            required
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Failure details, affected notification/pickup ID, or root-cause hypothesis..."
            className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            Open Investigation
          </button>
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-black text-slate-950">Active Operational Incidents ({incidents.length})</h3>
        <div className="space-y-2">
          {incidents.map((inc) => (
            <div key={inc.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-bold text-slate-950">
                  <span className="uppercase px-1.5 py-0.5 rounded bg-slate-200 text-[10px] mr-1.5">
                    {inc.severity}
                  </span>
                  {inc.title} ({inc.status})
                </div>
                <p className="text-slate-600 mt-0.5">{inc.details}</p>
              </div>
              {inc.status !== 'resolved' && (
                <button
                  type="button"
                  onClick={() =>
                    void (async () => {
                      await updateOperationalIncident({
                        incidentId: inc.id,
                        severity: inc.severity,
                        source: inc.source,
                        title: inc.title,
                        details: inc.details,
                        status: 'resolved',
                        investigationNote: 'Verified mitigated and resolved by Backend Ops'
                      });
                      onToast(`Incident ${inc.id} marked resolved.`, 'success');
                    })()
                  }
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer shrink-0"
                >
                  Mark Resolved
                </button>
              )}
            </div>
          ))}
          {incidents.length === 0 && (
            <p className="text-xs text-slate-400">Zero active operational incidents logged.</p>
          )}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-2">
        <h3 className="text-sm font-black text-slate-950">Recent Telemetry &amp; Error Events ({telemetry.length})</h3>
        {telemetry.slice(0, 8).map((ev) => (
          <div key={ev.id} className="text-xs p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between">
            <span className="text-slate-700">[{ev.level}] {ev.route}: {ev.message}</span>
            <span className="font-mono text-slate-400 tabular-nums">{new Date(ev.createdAt).toLocaleTimeString()}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

/**
 * Internal Enterprise Support Ticket Card with Priority, SLA Countdown, Assignment,
 * Escalation to Picker/Finance, Customer Reply Thread, Admin Internal Notes & Resolution History.
 */
const SupportTicketCard: React.FC<{
  ticket: SupportTicketRecord;
  admin: AdminUserRecord;
  availableAdmins: AdminUserRecord[];
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ ticket, admin, availableAdmins, onToast }) => {
  const [statusDraft, setStatusDraft] = useState<SupportTicketStatus>(ticket.status);
  const [priorityDraft, setPriorityDraft] = useState<SupportTicketPriority>(ticket.priority || 'medium');
  const [noteDraft, setNoteDraft] = useState('');
  const [replyDraft, setReplyDraft] = useState('');
  const [internalNoteDraft, setInternalNoteDraft] = useState('');
  const [internalNotes, setInternalNotes] = useState<SupportTicketInternalNote[]>([]);
  const [showInternalNotes, setShowInternalNotes] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setStatusDraft(ticket.status);
    setPriorityDraft(ticket.priority || 'medium');
  }, [ticket.status, ticket.priority]);

  useEffect(() => {
    if (!showInternalNotes) return;
    return subscribeTicketInternalNotes(ticket.id, setInternalNotes);
  }, [ticket.id, showInternalNotes]);

  const communications = ticket.communications || ticket.communicationHistory || [];
  const resolutionHistory = ticket.resolutionHistory || [];
  const isOverdue = Boolean(
    ticket.slaBreached ||
      (ticket.responseDeadlineAt &&
        ticket.status !== 'resolved' &&
        ticket.status !== 'closed' &&
        new Date(ticket.responseDeadlineAt).getTime() <= Date.now())
  );

  const priorityBadgeClass =
    (ticket.priority || 'medium') === 'critical'
      ? 'bg-rose-600 text-white'
      : (ticket.priority || 'medium') === 'high'
      ? 'bg-amber-600 text-white'
      : (ticket.priority || 'medium') === 'low'
      ? 'bg-slate-200 text-slate-700'
      : 'bg-sky-100 text-sky-900';

  const handleManage = async (patch: Parameters<typeof manageSupportTicketOrAccount>[0], successText: string) => {
    setBusy(true);
    try {
      await manageSupportTicketOrAccount({ ticketId: ticket.id, ...patch });
      onToast(successText, 'success');
    } catch (err: any) {
      onToast(err?.message || 'Could not update support ticket', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`p-4 rounded-2xl border space-y-3 text-xs ${
        isOverdue
          ? 'bg-rose-50/50 border-rose-300'
          : ticket.status === 'escalated'
          ? 'bg-amber-50/50 border-amber-300'
          : 'bg-slate-50 border-slate-200'
      }`}
    >
      {/* Header Row */}
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-slate-950 text-sm">{ticket.subject}</span>
            <span className="font-mono text-[11px] text-slate-500">#{ticket.id}</span>
            <span className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] ${priorityBadgeClass}`}>
              {ticket.priority || 'medium'}
            </span>
            <span className="px-2 py-0.5 rounded bg-white border border-slate-300 font-bold uppercase text-[10px] text-slate-800">
              {ticket.status.replace(/_/g, ' ')}
            </span>
            {ticket.escalatedToDepartment && (
              <span className="px-2 py-0.5 rounded bg-indigo-100 border border-indigo-200 text-indigo-900 font-bold uppercase text-[10px]">
                Escalated → {ticket.escalatedToDepartment}
              </span>
            )}
            {isOverdue && (
              <span className="px-2 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-800 font-black uppercase text-[10px]">
                {ticket.autoEscalated ? 'SLA BREACHED · AUTO-ESCALATED' : 'SLA OVERDUE'}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-600 mt-1">
            Customer: <strong>{ticket.customerName}</strong> ({ticket.customerEmailMasked || ticket.customerUid}) · Category:{' '}
            <span className="font-mono">{ticket.category}</span>
            {ticket.assignedAdminEmail && (
              <span> · Assigned: <strong className="font-mono">{ticket.assignedAdminEmail}</strong></span>
            )}
          </div>
          <div className="text-[10px] text-slate-500 font-mono mt-0.5 flex flex-wrap gap-3">
            <span>Created: {ticket.createdAt ? new Date(ticket.createdAt).toLocaleString() : '—'}</span>
            {ticket.responseDeadlineAt && (
              <span>SLA Deadline: {new Date(ticket.responseDeadlineAt).toLocaleString()}</span>
            )}
            {ticket.resolvedAt && (
              <span className="text-emerald-700 font-bold">
                Resolved: {new Date(ticket.resolvedAt).toLocaleString()}
              </span>
            )}
            {ticket.closedAt && (
              <span>Closed: {new Date(ticket.closedAt).toLocaleString()}</span>
            )}
          </div>
        </div>
      </div>

      <div className="p-3 rounded-xl bg-white border border-slate-200 text-slate-700 leading-relaxed">
        {ticket.description}
      </div>

      {/* Controls: Priority, Status, Assignment, Escalation */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
        <select
          aria-label="Ticket Priority"
          value={priorityDraft}
          disabled={busy}
          onChange={(e) => {
            const p = e.target.value as SupportTicketPriority;
            setPriorityDraft(p);
            void handleManage(
              { priority: p, resolutionNotes: `Priority set to ${p}` },
              `Ticket #${ticket.id} priority set to ${p}.`
            );
          }}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-xs"
        >
          <option value="low">Priority: Low</option>
          <option value="medium">Priority: Medium</option>
          <option value="high">Priority: High</option>
          <option value="critical">Priority: Critical</option>
        </select>

        <select
          aria-label="Ticket Status"
          value={statusDraft}
          disabled={busy}
          onChange={(e) => setStatusDraft(e.target.value as SupportTicketStatus)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-xs"
        >
          <option value="open">Status: Open</option>
          <option value="assigned">Status: Assigned</option>
          <option value="in_progress">Status: In Progress</option>
          <option value="escalated">Status: Escalated</option>
          <option value="resolved">Status: Resolved</option>
          <option value="closed">Status: Closed</option>
        </select>

        {availableAdmins.length > 0 ? (
          <select
            aria-label="Assign Admin"
            disabled={busy}
            value={ticket.assignedAdminUid || ''}
            onChange={(e) => {
              const target = availableAdmins.find((a) => a.uid === e.target.value);
              if (!target) return;
              void handleManage(
                {
                  assignedAdminUid: target.uid,
                  assignedAdminEmail: target.email,
                  status: ticket.status === 'open' ? 'assigned' : ticket.status,
                  resolutionNotes: `Assigned to ${target.email}`
                },
                `Ticket #${ticket.id} assigned to ${target.email}.`
              );
            }}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-xs"
          >
            <option value="">Assign Admin...</option>
            {availableAdmins.map((a) => (
              <option key={a.uid} value={a.uid}>
                {a.displayName} ({a.role})
              </option>
            ))}
          </select>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void handleManage(
                {
                  assignedAdminUid: admin.uid,
                  assignedAdminEmail: admin.email,
                  status: ticket.status === 'open' ? 'assigned' : ticket.status,
                  resolutionNotes: `Self-assigned by ${admin.email}`
                },
                `Ticket #${ticket.id} assigned to ${admin.email}.`
              )
            }
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
          >
            Assign to Me
          </button>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void handleManage(
              {
                status: statusDraft,
                priority: priorityDraft,
                resolutionNotes: noteDraft.trim() || `Updated status to ${statusDraft}`
              },
              `Ticket #${ticket.id} updated (${statusDraft}).`
            )
          }
          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
        >
          Save Status &amp; Resolution Note
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={noteDraft}
          onChange={(e) => setNoteDraft(e.target.value)}
          placeholder="Resolution / escalation reason note..."
          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void handleManage(
              {
                escalateToDepartment: 'pickers',
                status: 'escalated',
                resolutionNotes: noteDraft.trim() || 'Escalated to Picker Boy Department for field collection inspection'
              },
              `Ticket #${ticket.id} escalated to Picker Boy Department.`
            )
          }
          className="px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 font-bold text-[11px] cursor-pointer disabled:opacity-50"
        >
          Escalate → Picker Boy Dept
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void handleManage(
              {
                escalateToDepartment: 'finance',
                status: 'escalated',
                resolutionNotes: noteDraft.trim() || 'Escalated to Financial Department for payout/ledger dispute'
              },
              `Ticket #${ticket.id} escalated to Financial Department.`
            )
          }
          className="px-3 py-1.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 border border-indigo-300 text-indigo-950 font-bold text-[11px] cursor-pointer disabled:opacity-50"
        >
          Escalate → Financial Dept
        </button>
      </div>

      {/* Customer Communication History & Reply Box */}
      <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
        <div className="text-[11px] font-black text-slate-800 uppercase">
          Customer Communication History ({communications.length})
        </div>
        {communications.length > 0 && (
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {communications.map((msg) => (
              <div
                key={msg.id}
                className={`p-2 rounded-lg text-[11px] border ${
                  msg.senderRole === 'admin'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-slate-50 border-slate-200 text-slate-800'
                }`}
              >
                <div className="flex justify-between gap-2 text-[10px] font-bold">
                  <span>
                    {msg.senderRole === 'admin' ? '🛡️' : '👤'} {msg.senderLabel || msg.senderName || msg.senderRole}
                  </span>
                  <span className="font-mono text-slate-500">
                    {msg.createdAt ? new Date(msg.createdAt).toLocaleString() : ''}
                  </span>
                </div>
                <div className="mt-0.5">{msg.message}</div>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <input
            type="text"
            value={replyDraft}
            onChange={(e) => setReplyDraft(e.target.value)}
            placeholder="Write customer-visible support response..."
            className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
          />
          <button
            type="button"
            disabled={busy || replyDraft.trim().length < 2}
            onClick={() =>
              void (async () => {
                setBusy(true);
                try {
                  await replyToSupportTicket({ ticketId: ticket.id, message: replyDraft.trim() });
                  setReplyDraft('');
                  onToast('Customer reply recorded and notification sent.', 'success');
                } catch (err: any) {
                  onToast(err?.message || 'Could not send reply', 'error');
                } finally {
                  setBusy(false);
                }
              })()
            }
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
          >
            Send Customer Reply
          </button>
        </div>
      </div>

      {/* Collapsible Toggles for Internal Notes & Resolution History */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setShowInternalNotes((v) => !v)}
          className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-[11px] cursor-pointer"
        >
          {showInternalNotes ? 'Hide Internal Notes' : 'Admin-Only Internal Notes'}
        </button>
        <button
          type="button"
          onClick={() => setShowHistory((v) => !v)}
          className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-[11px] cursor-pointer"
        >
          {showHistory ? 'Hide Resolution History' : `Resolution History (${resolutionHistory.length})`}
        </button>
      </div>

      {showInternalNotes && (
        <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
          <div className="text-[11px] font-black text-amber-950 uppercase">
            Internal Department Notes (Hidden From Customers · /supportTickets/{ticket.id}/internalNotes)
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {internalNotes.map((n) => (
              <div key={n.id} className="p-2 rounded-lg bg-white border border-amber-200 text-[11px]">
                <div className="flex justify-between gap-2 text-[10px] font-mono text-slate-500">
                  <span>{n.authorEmail} ({n.authorRole})</span>
                  <span>{new Date(n.createdAt).toLocaleString()}</span>
                </div>
                <div className="text-slate-900 mt-0.5">{n.note}</div>
              </div>
            ))}
            {internalNotes.length === 0 && (
              <p className="text-[11px] text-amber-800">No internal notes logged yet.</p>
            )}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={internalNoteDraft}
              onChange={(e) => setInternalNoteDraft(e.target.value)}
              placeholder="Add confidential internal department note..."
              className="flex-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
            />
            <button
              type="button"
              disabled={busy || internalNoteDraft.trim().length < 2}
              onClick={() =>
                void (async () => {
                  setBusy(true);
                  try {
                    await addSupportTicketInternalNote({
                      ticketId: ticket.id,
                      note: internalNoteDraft.trim()
                    });
                    setInternalNoteDraft('');
                    onToast('Internal note saved.', 'success');
                  } catch (err: any) {
                    onToast(err?.message || 'Failed saving internal note', 'error');
                  } finally {
                    setBusy(false);
                  }
                })()
              }
              className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
            >
              Add Internal Note
            </button>
          </div>
        </div>
      )}

      {showHistory && (
        <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-1.5">
          <div className="text-[11px] font-black text-slate-800 uppercase">
            Full Complaint Resolution &amp; Escalation Timeline
          </div>
          {resolutionHistory.map((h, i) => (
            <div key={i} className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px]">
              <div className="flex justify-between gap-2 font-mono text-[10px] text-slate-500">
                <span>
                  <strong>{h.status.toUpperCase()}</strong> by {h.changedByEmail} ({h.changedByRole})
                  {h.escalatedToDepartment ? ` → ${h.escalatedToDepartment}` : ''}
                </span>
                <span>{h.timestamp ? new Date(h.timestamp).toLocaleString() : ''}</span>
              </div>
              <div className="text-slate-800 mt-0.5">{h.note}</div>
            </div>
          ))}
          {resolutionHistory.length === 0 && (
            <p className="text-[11px] text-slate-400">No state transitions recorded yet.</p>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * 7. User Department Admin Workspace: Enterprise Support Tickets, SLA Engine & Masked Directory
 */
export const UserDepartmentPanel: React.FC<SharedPanelProps> = ({ admin, onToast }) => {
  const [customers, setCustomers] = useState<MaskedCustomerSummary[]>([]);
  const [loadingCust, setLoadingCust] = useState(false);
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);
  const [availableAdmins, setAvailableAdmins] = useState<AdminUserRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | SupportTicketStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | SupportTicketPriority>('all');
  const [slaConfig, setSlaConfig] = useState<SupportSlaConfig>({
    id: 'supportSlaConfig',
    lowHours: 48,
    mediumHours: 24,
    highHours: 4,
    criticalHours: 1,
    autoEscalateDepartment: 'super_admin',
    updatedAt: ''
  });
  const [slaBusy, setSlaBusy] = useState(false);
  const [checkingOverdue, setCheckingOverdue] = useState(false);

  useEffect(() => subscribeSupportTicketsForAdmin(setTickets), []);

  useEffect(() => {
    void fetchSupportSlaConfig()
      .then((cfg) => setSlaConfig(cfg))
      .catch(() => null);
  }, []);

  useEffect(() => {
    if (admin.role !== 'super_admin') return;
    return subscribeAdminUsers((list) =>
      setAvailableAdmins(list.filter((u) => u.status === 'active'))
    );
  }, [admin.role]);

  const loadCustomers = async () => {
    setLoadingCust(true);
    try {
      const list = await fetchMaskedCustomerDirectory();
      setCustomers(list);
    } catch (err: any) {
      onToast(err?.message || 'Could not load masked customer records', 'error');
    } finally {
      setLoadingCust(false);
    }
  };

  useEffect(() => {
    if (hasAdminPermission(admin, 'users:view_records')) {
      void loadCustomers();
    }
  }, [admin.uid]);

  const filteredTickets = tickets.filter((t) => {
    if (statusFilter !== 'all' && t.status !== statusFilter) return false;
    if (priorityFilter !== 'all' && (t.priority || 'medium') !== priorityFilter) return false;
    return true;
  });

  const handleSaveSla = async (e: React.FormEvent) => {
    e.preventDefault();
    setSlaBusy(true);
    try {
      const saved = await saveSupportSlaConfig({
        lowHours: slaConfig.lowHours,
        mediumHours: slaConfig.mediumHours,
        highHours: slaConfig.highHours,
        criticalHours: slaConfig.criticalHours,
        autoEscalateDepartment: slaConfig.autoEscalateDepartment
      });
      setSlaConfig(saved);
      onToast('Support SLA deadlines saved & audited.', 'success');
    } catch (err: any) {
      onToast(err?.message || 'Could not save SLA configuration', 'error');
    } finally {
      setSlaBusy(false);
    }
  };

  const handleCheckOverdue = async () => {
    setCheckingOverdue(true);
    try {
      const res = await checkOverdueSupportTickets();
      if (res.escalatedTicketIds.length > 0) {
        onToast(`Auto-escalated ${res.escalatedTicketIds.length} overdue SLA ticket(s).`, 'info');
      } else {
        onToast('All open support tickets are within configured SLA deadlines.', 'success');
      }
    } catch (err: any) {
      onToast(err?.message || 'Failed overdue SLA check', 'error');
    } finally {
      setCheckingOverdue(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Configurable SLA Deadlines & Overdue Auto-Escalation Bar */}
      <form
        onSubmit={handleSaveSla}
        className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-black text-slate-950">
              Configurable Support SLA Deadlines &amp; Automatic Overdue Escalation
            </h3>
          </div>
          <button
            type="button"
            disabled={checkingOverdue}
            onClick={() => void handleCheckOverdue()}
            className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 self-start"
          >
            {checkingOverdue ? 'Checking Overdue...' : 'Check Overdue SLA & Auto-Escalate'}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
          <div>
            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Critical (hrs)</label>
            <input
              type="number"
              min={1}
              max={720}
              value={slaConfig.criticalHours}
              onChange={(e) => setSlaConfig({ ...slaConfig, criticalHours: Number(e.target.value) || 1 })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">High (hrs)</label>
            <input
              type="number"
              min={1}
              max={720}
              value={slaConfig.highHours}
              onChange={(e) => setSlaConfig({ ...slaConfig, highHours: Number(e.target.value) || 4 })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Medium (hrs)</label>
            <input
              type="number"
              min={1}
              max={720}
              value={slaConfig.mediumHours}
              onChange={(e) => setSlaConfig({ ...slaConfig, mediumHours: Number(e.target.value) || 24 })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Low (hrs)</label>
            <input
              type="number"
              min={1}
              max={720}
              value={slaConfig.lowHours}
              onChange={(e) => setSlaConfig({ ...slaConfig, lowHours: Number(e.target.value) || 48 })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Default Auto-Escalate</label>
            <select
              value={slaConfig.autoEscalateDepartment}
              onChange={(e) =>
                setSlaConfig({
                  ...slaConfig,
                  autoEscalateDepartment: e.target.value as SupportTicketDepartment
                })
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold"
            >
              <option value="super_admin">Super Admin</option>
              <option value="pickers">Picker Boy Dept</option>
              <option value="finance">Financial Dept</option>
              <option value="users">User Dept</option>
            </select>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={slaBusy}
            className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {slaBusy ? 'Saving SLA...' : 'Save SLA Policy'}
          </button>
        </div>
      </form>

      {/* Support Tickets Inbox */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Headphones className="w-4 h-4 text-emerald-700" />
            <h3 className="text-base font-black text-slate-950">
              Customer Support Tickets ({filteredTickets.length} / {tickets.length})
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-bold"
            >
              <option value="all">All Statuses</option>
              <option value="open">Open</option>
              <option value="assigned">Assigned</option>
              <option value="in_progress">In Progress</option>
              <option value="escalated">Escalated</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as any)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-bold"
            >
              <option value="all">All Priorities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <span className="text-[11px] text-slate-500">Zero wallet credit or withdrawal approval access</span>
          </div>
        </div>

        <div className="space-y-3">
          {filteredTickets.map((t) => (
            <SupportTicketCard
              key={t.id}
              ticket={t}
              admin={admin}
              availableAdmins={availableAdmins}
              onToast={onToast}
            />
          ))}
          {filteredTickets.length === 0 && (
            <p className="text-xs text-slate-400">No support tickets match the selected filters.</p>
          )}
        </div>
      </div>

      {/* Masked Customer Directory */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <EyeOff className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-black text-slate-950">
              Masked Customer Directory ({customers.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={loadCustomers}
            disabled={loadingCust}
            className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingCust ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Masked Email</th>
                <th className="py-2 pr-3">Masked Phone</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Non-Financial Assistance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.map((c) => (
                <tr key={c.uid}>
                  <td className="py-2.5 pr-3 font-bold text-slate-900">{c.displayName}</td>
                  <td className="py-2.5 pr-3 font-mono text-slate-600">{c.maskedEmail || '—'}</td>
                  <td className="py-2.5 pr-3 font-mono text-slate-600">{c.maskedPhone || '—'}</td>
                  <td className="py-2.5 pr-3">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${c.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                      {c.isActive ? 'Active' : 'Disabled'}
                    </span>
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() =>
                        void (async () => {
                          try {
                            await manageSupportTicketOrAccount({
                              toggleUserActiveUid: c.uid,
                              nextUserActive: !c.isActive
                            });
                            setCustomers((prev) =>
                              prev.map((x) => (x.uid === c.uid ? { ...x, isActive: !c.isActive } : x))
                            );
                            onToast(`Customer account ${!c.isActive ? 'enabled' : 'disabled'}.`, 'info');
                          } catch (err: any) {
                            onToast(err?.message || 'Action failed', 'error');
                          }
                        })()
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[11px] cursor-pointer"
                    >
                      {c.isActive ? 'Disable Access' : 'Restore Access'}
                    </button>
                  </td>
                </tr>
              ))}
              {customers.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    Click Refresh once backend APIs are active to inspect masked customer records.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
