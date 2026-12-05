import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  setDoc
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  auth,
  db,
  functions,
  googleProvider,
  multiFactor,
  TotpMultiFactorGenerator,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  getIdTokenResult,
  type TotpSecret
} from '../firebase';
import type {
  AdminUserRecord,
  AdminInvitationRecord,
  AdminRevocationActionType,
  AdminRevocationRequestRecord,
  AdminAuditLogRecord,
  AdminRoleId,
  AdminPermission,
  FrontendSiteConfig,
  SupportTicketRecord,
  SupportTicketInternalNote,
  SupportSlaConfig,
  DeploymentRequestRecord,
  OperationalIncidentRecord,
  EmergencyRecoveryRecord
} from '../types/adminAuth';
import type {
  FinancialGovernanceLimits,
  DailyReconciliationRecord,
  WithdrawalRequest,
  WalletLedgerTransaction
} from '../types/assignment';

export const DEFAULT_SITE_CONFIG: FrontendSiteConfig = {
  id: 'homepage',
  announcementEnabled: false,
  announcementTextEn: '',
  announcementTextHi: '',
  heroBannerBadgeEn: "INDIA'S TRUSTED RECYCLING PLATFORM",
  heroBannerBadgeHi: 'भारत का विश्वसनीय रीसाइक्लिंग प्लेटफॉर्म',
  promoBannerHeadlineEn: 'Get 10% Extra Cash on First Order!',
  promoBannerHeadlineHi: 'पहले ऑर्डर पर पाएं 10% अतिरिक्त नकद!',
  maintenanceBannerEnabled: false,
  maintenanceMessage: ''
};

export interface AdminDiagnosticsSummary {
  uid: string;
  email: string;
  emailVerified: boolean;
  adminRecordExists: boolean;
  adminStatus: string | null;
  adminRole: string | null;
  adminDepartment: string | null;
  customClaimSuperAdmin: boolean;
  customClaimAdmin: boolean;
  bootstrapCompleted: boolean;
  bootstrapDisabled: boolean;
  bootstrapSecretConfigured: boolean;
  tokenRefreshRequired: boolean;
}

export interface AdminSessionStatusResult {
  isAdmin: boolean;
  code?: string;
  canBootstrapOwner?: boolean;
  tokenRefreshRequired?: boolean;
  mfaRequired?: boolean;
  mfaEnrolled?: boolean;
  mfaVerified?: boolean;
  sessionRevoked?: boolean;
  status?: string;
  reason?: string;
  diagnostic?: string;
  diagnostics?: AdminDiagnosticsSummary;
  adminProfile?: AdminUserRecord;
}

export interface MaskedCustomerSummary {
  uid: string;
  displayName: string;
  maskedEmail: string;
  maskedPhone: string;
  customerType: string;
  isActive: boolean;
  hasPlacedFirstOrder: boolean;
  referralCode: string;
  referralCount: number;
  createdAt: string;
}

export interface FrontendTelemetryEvent {
  id: string;
  route: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  uid?: string;
  userAgent?: string;
  createdAt: string;
}

export class AdminApiError extends Error {
  code: string;
  diagnostic?: string;

  constructor(code: string, message: string, diagnostic?: string) {
    super(message);
    this.code = code;
    this.diagnostic = diagnostic;
  }
}

export function resolveApiBaseUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL
      ? String((import.meta as any).env.VITE_API_BASE_URL).trim().replace(/\/+$/, '')
      : '';
  return configured;
}

function buildAdminEndpointUrl(path: string): string {
  const base = resolveApiBaseUrl();
  const clean = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${clean}` : clean;
}

function getFetchCredentialsMode(): RequestCredentials {
  return resolveApiBaseUrl() ? 'omit' : 'include';
}

let useCloudFunctionsFallback = false;

export function isStaticBackendFallbackActive(): boolean {
  return useCloudFunctionsFallback;
}

function shouldFallbackToCloudFunctions(err: unknown): boolean {
  if (!(err instanceof AdminApiError)) return false;
  return (
    err.code === 'BACKEND_HTML_RESPONSE' ||
    err.code === 'BACKEND_UNREACHABLE' ||
    err.code === 'HTTP_404' ||
    err.code === 'HTTP_405' ||
    err.code === 'API_NOT_FOUND'
  );
}

const WITHDRAWAL_STAGE_CALLABLE_MAP: Record<string, string> = {
  prepare: 'adminPrepareWithdrawal',
  verify: 'adminVerifyWithdrawal',
  approve: 'adminApproveWithdrawal',
  co_approve: 'adminCoApproveWithdrawal',
  mark_paid: 'adminMarkWithdrawalPaid',
  reject: 'adminRejectWithdrawal'
};

const ADMIN_CALLABLE_MAP: Record<string, string> = {
  'session-status': 'getAdminSessionStatus',
  bootstrap: 'bootstrapSuperAdmin',
  'invitations/create': 'createAdminInvitation',
  'invitations/accept': 'acceptAdminInvitation',
  'invitations/revoke': 'revokeAdminInvitation',
  'users/status': 'adminUpdateAccountStatus',
  'users/revoke-sessions': 'adminRevokeSessions',
  'revocation-requests/create': 'requestAdminRevocation',
  'revocation-requests/self-request': 'requestSelfAdminRevocation',
  'revocation-requests/mine': 'getMyRevocationRequests',
  'revocation-requests/email-action/preview': 'previewEmailAdminApproval',
  'revocation-requests/email-action': 'confirmEmailAdminApproval',
  'revocation-requests/approve': 'approveAdminRevocation',
  'revocation-requests/reject': 'rejectAdminRevocation',
  'governance/emergency-recovery': 'emergencyRecoverSuperAdmin',
  'users/permissions': 'adminUpdatePermissions',
  'mfa-enrolled': 'adminMarkMfaEnrolled',
  'frontend-config': 'adminUpdateFrontendConfig',
  'dev-workflow': 'adminUpdateDevWorkflow',
  'deploy/request': 'requestProductionDeploy',
  'deploy/review': 'reviewProductionDeploy',
  'incidents/update': 'adminUpdateOperationalIncident',
  'customers/directory': 'adminListCustomerDirectory',
  'finance/ledger/adjustment': 'adminCreateLedgerAdjustment',
  'finance/reconcile': 'adminRunDailyReconciliation',
  'support-tickets/manage': 'adminUpdateSupportTicket',
  'support-tickets/reply': 'adminReplySupportTicket',
  'support-tickets/internal-note': 'adminAddTicketInternalNote',
  'support-tickets/check-overdue': 'adminCheckOverdueSupportTickets',
  'disputes/investigate': 'adminInvestigateDispute',
  'scrap-rates/propose': 'adminProposeScrapRateChange',
  'scrap-rates/review': 'adminReviewScrapRateChange'
};

async function invokeCloudFunctionFallback<T extends Record<string, any>>(
  cleanEndpoint: string,
  method: 'GET' | 'POST',
  body: Record<string, unknown> = {}
): Promise<T> {
  let callableName: string | undefined;
  let payload: Record<string, unknown> = { ...body };

  if (cleanEndpoint === 'finance/config') {
    callableName = method === 'GET' ? 'adminGetFinancialConfig' : 'adminSaveFinancialConfig';
  } else if (cleanEndpoint === 'support-tickets/sla-config') {
    callableName = method === 'GET' ? 'adminGetSupportSlaConfig' : 'adminSaveSupportSlaConfig';
  } else if (cleanEndpoint === 'finance/withdrawals/action') {
    const actionKey = String(body.action || '');
    callableName = WITHDRAWAL_STAGE_CALLABLE_MAP[actionKey];
    if (!callableName) {
      throw new AdminApiError('INVALID_ACTION', `Unsupported withdrawal action: ${actionKey}`);
    }
    const fn = httpsCallable(functions, callableName);
    await fn(payload);
    if (typeof body.withdrawalId === 'string') {
      const wSnap = await getDoc(doc(db, 'withdrawals', body.withdrawalId));
      if (wSnap.exists()) {
        return { success: true, withdrawal: wSnap.data() } as unknown as T;
      }
    }
    return { success: true } as unknown as T;
  } else {
    callableName = ADMIN_CALLABLE_MAP[cleanEndpoint];
  }

  if (!callableName) {
    throw new AdminApiError(
      'BACKEND_UNAVAILABLE',
      `Static host mode: Cloud Function handler not mapped for '${cleanEndpoint}'. Deploy Express backend or configure VITE_API_BASE_URL.`
    );
  }

  try {
    const callable = httpsCallable(functions, callableName);
    const resp = await callable(payload);
    return (resp.data || {}) as T;
  } catch (cfErr: any) {
    const cfCode = String(cfErr?.code || '');
    const cfMsg = String(cfErr?.message || '');
    if (cfCode === 'functions/not-found' || cfMsg.includes('Failed to fetch') || cfCode === 'functions/internal') {
      throw new AdminApiError(
        'CLOUD_FUNCTIONS_NOT_DEPLOYED',
        `Static hosting detected: '/api/admin' is not running on this static domain and Firebase Cloud Function '${callableName}' could not be reached. Deploy Firebase Cloud Functions ('firebase deploy --only functions') or configure VITE_API_BASE_URL to your live backend server.`
      );
    }
    throw normalizeAdminError(cfErr, `Cloud Function '${callableName}' failed`);
  }
}

async function parseAdminJsonResponse<T extends Record<string, any>>(
  response: globalThis.Response,
  fallbackMessage: string
): Promise<T> {
  const contentType = response.headers.get('content-type') || '';
  let rawText = '';
  try {
    rawText = await response.text();
  } catch {
    throw new AdminApiError(
      'BACKEND_READ_ERROR',
      'Unable to read response from the Scrap Pay admin backend. Click Retry Verification.'
    );
  }

  let data: any = null;
  if (rawText.trim().length > 0) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  if (!response.ok || (data && data.ok === false)) {
    const errCode = String(data?.code || `HTTP_${response.status}`);
    const looksLikeHtml =
      contentType.toLowerCase().includes('text/html') || rawText.trimStart().startsWith('<');
    const errMsg = String(
      data?.reason ||
        data?.error ||
        (looksLikeHtml
          ? `Administrator backend returned an unexpected HTML page (HTTP ${response.status}). Wait a moment or open the active preview URL, then click Retry Verification.`
          : `${fallbackMessage} (${response.status}).`)
    );
    throw new AdminApiError(errCode, errMsg, data?.diagnostic);
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    const looksLikeHtml =
      contentType.toLowerCase().includes('text/html') || rawText.trimStart().startsWith('<');
    if (looksLikeHtml) {
      const isPreviewCookieGate =
        response.url.includes('__cookie_check') ||
        response.url.includes('accounts.google.com') ||
        rawText.includes('__cookie_check') ||
        rawText.includes('_aistudio-iframe');
      if (isPreviewCookieGate) {
        throw new AdminApiError(
          'PREVIEW_SESSION_REFRESH_REQUIRED',
          'Your browser preview session cookie expired or is blocked inside the embedded frame. Click "Reload Page to Refresh Session" or "Open App in New Tab" below.'
        );
      }
      throw new AdminApiError(
        'BACKEND_HTML_RESPONSE',
        'The admin verification API (/api/admin) returned an HTML page instead of JSON. Reload the page or open the Development App URL in a new tab.'
      );
    }
    throw new AdminApiError(
      'BACKEND_INVALID_RESPONSE',
      'The admin verification API returned an empty or invalid response. Click Retry Verification.'
    );
  }

  return data as T;
}

export async function probeAndGrantPreviewSessionAccess(): Promise<{
  ok: boolean;
  redirectToCookieCheckUrl?: string;
}> {
  if (typeof document !== 'undefined' && typeof (document as any).requestStorageAccess === 'function') {
    try {
      await (document as any).requestStorageAccess();
    } catch {
      // Continue with health probe even if storage access prompt is denied or unnecessary
    }
  }
  try {
    const resp = await fetch(buildAdminEndpointUrl('/api/health'), {
      method: 'GET',
      credentials: getFetchCredentialsMode(),
      cache: 'no-store'
    });
    const text = await resp.text();
    const parsed = JSON.parse(text);
    if (resp.ok && parsed && parsed.ok === true) {
      useCloudFunctionsFallback = false;
      return { ok: true };
    }
  } catch {
    // Non-JSON response likely indicates static hosting or AI Studio preview cookie gate
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    const isAiStudioPreviewHost =
      host.includes('aistudio') || host.includes('usercontent.goog') || host.endsWith('.run.app');
    if (isAiStudioPreviewHost) {
      return {
        ok: false,
        redirectToCookieCheckUrl: `/__cookie_check.html?return_url=${encodeURIComponent(window.location.href)}`
      };
    }
    // On static hosts (GitHub Pages, Netlify, Vercel, Firebase Hosting), enable Cloud Functions fallback cleanly
    useCloudFunctionsFallback = true;
    return { ok: true };
  }
  return { ok: false };
}

export async function callAdminApi<T extends Record<string, any>>(
  endpoint: string,
  body: Record<string, unknown> = {},
  options: { forceTokenRefresh?: boolean; headers?: Record<string, string> } = {}
): Promise<T> {
  const cleanEndpoint = endpoint.replace(/^\/+/, '');
  const user = auth.currentUser;
  if (!user) {
    throw new AdminApiError('UNAUTHENTICATED', 'Please sign in with Firebase Authentication first.');
  }

  if (options.forceTokenRefresh) {
    await user.getIdToken(true);
  }

  if (useCloudFunctionsFallback && !resolveApiBaseUrl()) {
    return invokeCloudFunctionFallback<T>(cleanEndpoint, 'POST', body);
  }

  const idToken = await user.getIdToken(Boolean(options.forceTokenRefresh));
  const url = buildAdminEndpointUrl(`/api/admin/${cleanEndpoint}`);
  const doFetch = () =>
    fetch(url, {
      method: 'POST',
      credentials: getFetchCredentialsMode(),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...(options.headers || {})
      },
      body: JSON.stringify(body)
    });

  let response: globalThis.Response;
  try {
    response = await doFetch();
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      response = await doFetch();
    }
    return await parseAdminJsonResponse<T>(response, 'Administrator backend request failed');
  } catch (err) {
    const wrapped =
      err instanceof AdminApiError
        ? err
        : new AdminApiError(
            'BACKEND_UNREACHABLE',
            'Unable to reach Scrap Pay admin verification backend (/api/admin). Confirm the server is running.'
          );
    if (!resolveApiBaseUrl() && shouldFallbackToCloudFunctions(wrapped)) {
      useCloudFunctionsFallback = true;
      return invokeCloudFunctionFallback<T>(cleanEndpoint, 'POST', body);
    }
    throw wrapped;
  }
}

export async function callAdminGetApi<T extends Record<string, any>>(
  endpoint: string,
  options: { forceTokenRefresh?: boolean } = {}
): Promise<T> {
  const cleanEndpoint = endpoint.replace(/^\/+/, '');
  const user = auth.currentUser;
  if (!user) {
    throw new AdminApiError('UNAUTHENTICATED', 'Please sign in with Firebase Authentication first.');
  }

  if (options.forceTokenRefresh) {
    await user.getIdToken(true);
  }

  if (useCloudFunctionsFallback && !resolveApiBaseUrl()) {
    return invokeCloudFunctionFallback<T>(cleanEndpoint, 'GET', {});
  }

  const idToken = await user.getIdToken(Boolean(options.forceTokenRefresh));
  const url = buildAdminEndpointUrl(`/api/admin/${cleanEndpoint}`);
  const doFetch = () =>
    fetch(url, {
      method: 'GET',
      credentials: getFetchCredentialsMode(),
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${idToken}`
      }
    });

  let response: globalThis.Response;
  try {
    response = await doFetch();
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      response = await doFetch();
    }
    return await parseAdminJsonResponse<T>(response, 'Administrator backend request failed');
  } catch (err) {
    const wrapped =
      err instanceof AdminApiError
        ? err
        : new AdminApiError(
            'BACKEND_UNREACHABLE',
            'Unable to reach Scrap Pay admin verification backend (/api/admin). Confirm the server is running.'
          );
    if (!resolveApiBaseUrl() && shouldFallbackToCloudFunctions(wrapped)) {
      useCloudFunctionsFallback = true;
      return invokeCloudFunctionFallback<T>(cleanEndpoint, 'GET', {});
    }
    throw wrapped;
  }
}

function normalizeAdminError(err: unknown, fallback: string): Error {
  if (err instanceof AdminApiError) {
    return err;
  }
  const e = err as { message?: string; details?: string; code?: string } | null;
  const raw = e?.message || e?.details || fallback;
  if (typeof raw === 'string' && raw.includes('REAUTH_REQUIRED')) {
    return new AdminApiError('REAUTH_REQUIRED', raw);
  }
  if (typeof raw === 'string' && (raw === 'internal' || raw.includes('internal [0]'))) {
    return new AdminApiError(
      'BACKEND_CALL_FAILED',
      `${fallback} (Backend verification service unavailable.)`
    );
  }
  return new Error(raw || fallback);
}

/**
 * Verifies current Firebase Auth user's admin eligibility cleanly against backend registry and custom claims.
 * Automatically refreshes Firebase ID token once if claims were recently assigned.
 */
export async function fetchAdminSessionStatus(): Promise<AdminSessionStatusResult> {
  const user = auth.currentUser;
  if (!user) {
    return {
      isAdmin: false,
      code: 'UNAUTHENTICATED',
      reason: 'Please sign in first.'
    };
  }

  try {
    let status = await callAdminApi<AdminSessionStatusResult>('session-status', {});
    if (!status || typeof status !== 'object') {
      throw new AdminApiError(
        'BACKEND_INVALID_RESPONSE',
        'Administrator session response was empty. Click Retry Verification.'
      );
    }
    if (!status.isAdmin && status.tokenRefreshRequired) {
      await user.getIdToken(true);
      await getIdTokenResult(user, true).catch(() => null);
      status = await callAdminApi<AdminSessionStatusResult>('session-status', {}, { forceTokenRefresh: true });
      if (!status || typeof status !== 'object') {
        throw new AdminApiError(
          'BACKEND_INVALID_RESPONSE',
          'Administrator session response after token refresh was empty. Click Retry Verification.'
        );
      }
    }
    return status;
  } catch (err: any) {
    const code = err instanceof AdminApiError ? err.code : String(err?.code || 'SESSION_CHECK_ERROR');
    return {
      isAdmin: false,
      code,
      canBootstrapOwner: false,
      diagnostic: err?.diagnostic,
      reason: err?.message || `Could not verify administrator session (${code}).`
    };
  }
}

/**
 * Executes secure one-time Super Admin bootstrap for scrappay.business@gmail.com,
 * then forces Firebase ID token refresh and verifies the super_admin: true custom claim.
 */
export async function bootstrapSuperAdminAccount(bootstrapSecret: string): Promise<AdminUserRecord> {
  const user = auth.currentUser;
  if (!user) {
    throw new AdminApiError('UNAUTHENTICATED', 'Sign in with scrappay.business@gmail.com first.');
  }

  try {
    const resp = await callAdminApi<{
      success: boolean;
      adminProfile: AdminUserRecord;
      requiresTokenRefresh?: boolean;
    }>('bootstrap', { bootstrapSecret });

    // Force refresh Firebase ID token so newly assigned super_admin: true custom claim takes effect immediately
    await user.getIdToken(true);
    const refreshedToken = await getIdTokenResult(user, true);
    if (refreshedToken.claims?.super_admin !== true) {
      throw new AdminApiError(
        'CLAIM_PROPAGATION_PENDING',
        'Super Admin profile was created, but refreshed token does not yet include super_admin claim. Click Retry Verification.'
      );
    }

    // Confirm session passes full backend verification with refreshed token
    const verifiedStatus = await fetchAdminSessionStatus();
    if (verifiedStatus.isAdmin && verifiedStatus.adminProfile) {
      return verifiedStatus.adminProfile;
    }
    return resp.adminProfile;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Could not initialize Super Admin account.');
  }
}

export async function createAdminInvite(params: {
  email: string;
  displayName: string;
  role: AdminRoleId;
  customPermissions?: AdminPermission[];
}): Promise<{ invitation: AdminInvitationRecord; oneTimeSecret: string }> {
  try {
    return await callAdminApi<{ invitation: AdminInvitationRecord; oneTimeSecret: string }>(
      'invitations/create',
      params
    );
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to create administrator invitation.');
  }
}

export async function acceptAdminInvite(params: {
  invitationId: string;
  inviteSecret: string;
}): Promise<AdminUserRecord> {
  try {
    const resp = await callAdminApi<{ adminProfile: AdminUserRecord }>('invitations/accept', params);
    if (auth.currentUser) {
      await auth.currentUser.getIdToken(true);
      await getIdTokenResult(auth.currentUser, true).catch(() => null);
    }
    return resp.adminProfile;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to verify and accept invitation.');
  }
}

export async function revokeAdminInvite(invitationId: string, reason?: string): Promise<void> {
  try {
    await callAdminApi('invitations/revoke', { invitationId, reason });
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to revoke invitation.');
  }
}

export async function updateAdminStatus(params: {
  targetUid: string;
  newStatus: 'active' | 'suspended' | 'revoked';
  reason?: string;
}): Promise<void> {
  try {
    await callAdminApi('users/status', params);
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to update administrator status.');
  }
}

export async function revokeAdminUserSessions(targetUid: string, reason?: string): Promise<void> {
  try {
    await callAdminApi('users/revoke-sessions', { targetUid, reason });
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to revoke administrator sessions.');
  }
}

export async function createAdminRevocationRequest(params: {
  targetUid: string;
  actionType: AdminRevocationActionType;
  reason: string;
  gmailAccessToken?: string;
}): Promise<AdminRevocationRequestRecord> {
  try {
    const appBaseUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${((import.meta as any).env?.BASE_URL || '/').replace(/\/+$/, '')}`
        : undefined;
    const headers: Record<string, string> = {};
    if (params.gmailAccessToken) {
      headers['X-Gmail-Access-Token'] = params.gmailAccessToken;
    }
    const data = await callAdminApi<{ request: AdminRevocationRequestRecord }>(
      'revocation-requests/create',
      {
        targetUid: params.targetUid,
        actionType: params.actionType,
        reason: params.reason,
        ...(useCloudFunctionsFallback && params.gmailAccessToken
          ? { gmailAccessToken: params.gmailAccessToken }
          : {}),
        ...(appBaseUrl ? { appBaseUrl } : {})
      },
      { headers }
    );
    return data.request;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to propose administrator revocation.');
  }
}

export async function approveAdminRevocationRequest(
  requestId: string
): Promise<{ request: AdminRevocationRequestRecord; executed: boolean }> {
  try {
    return await callAdminApi<{ request: AdminRevocationRequestRecord; executed: boolean }>(
      'revocation-requests/approve',
      { requestId }
    );
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to approve revocation request.');
  }
}

export async function rejectAdminRevocationRequest(requestId: string, reason?: string): Promise<void> {
  try {
    await callAdminApi('revocation-requests/reject', { requestId, reason });
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to reject revocation request.');
  }
}

export interface EmailApprovalPreview {
  requestId: string;
  targetUid?: string;
  targetDisplayName: string;
  targetEmail: string;
  targetRole: AdminRoleId;
  actionType: AdminRevocationActionType;
  requestOrigin: 'super_admin' | 'self_service';
  reason: string;
  requestedByUid?: string;
  requestedByEmail: string;
  quorumPolicyNote?: string;
  status: 'pending_approvals' | 'executed' | 'rejected';
  approvals: import('../types/adminAuth').AdminRevocationApprovalEntry[];
  requiredApprovals: number;
  recipientEmail: string;
  mfaRequired?: boolean;
  expiresAt?: string | null;
  tokenUsed: boolean;
  tokenExpired: boolean;
}

export async function submitSelfRevokeOrUnrevokeRequest(params: {
  actionType: 'revoke' | 'unrevoke';
  reason: string;
  gmailAccessToken?: string;
}): Promise<AdminRevocationRequestRecord> {
  try {
    const appBaseUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${((import.meta as any).env?.BASE_URL || '/').replace(/\/+$/, '')}`
        : undefined;
    const headers: Record<string, string> = {};
    if (params.gmailAccessToken) {
      headers['X-Gmail-Access-Token'] = params.gmailAccessToken;
    }
    const data = await callAdminApi<{ request: AdminRevocationRequestRecord }>(
      'revocation-requests/self-request',
      {
        actionType: params.actionType,
        reason: params.reason,
        ...(useCloudFunctionsFallback && params.gmailAccessToken
          ? { gmailAccessToken: params.gmailAccessToken }
          : {}),
        ...(appBaseUrl ? { appBaseUrl } : {})
      },
      { headers }
    );
    return data.request;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to submit role governance request.');
  }
}

export async function fetchMyRevocationRequests(): Promise<AdminRevocationRequestRecord[]> {
  if (!auth.currentUser) return [];
  const data = await callAdminGetApi<{ requests?: AdminRevocationRequestRecord[] }>('revocation-requests/mine');
  return Array.isArray(data.requests) ? data.requests : [];
}

export async function previewEmailApprovalAction(
  requestId: string,
  token: string
): Promise<EmailApprovalPreview> {
  if (useCloudFunctionsFallback && !resolveApiBaseUrl()) {
    const fn = httpsCallable(functions, 'previewEmailAdminApproval');
    const resp = await fn({ requestId, token });
    return (resp.data as { preview: EmailApprovalPreview }).preview;
  }

  const qs = new URLSearchParams({ requestId, token });
  try {
    const response = await fetch(
      buildAdminEndpointUrl(`/api/admin/revocation-requests/email-action/preview?${qs.toString()}`),
      {
        method: 'GET',
        credentials: getFetchCredentialsMode()
      }
    );
    const data = await parseAdminJsonResponse<{ preview: EmailApprovalPreview }>(
      response,
      'Could not load Gmail approval details'
    );
    return data.preview;
  } catch (err) {
    if (!resolveApiBaseUrl() && shouldFallbackToCloudFunctions(err)) {
      useCloudFunctionsFallback = true;
      const fn = httpsCallable(functions, 'previewEmailAdminApproval');
      const resp = await fn({ requestId, token });
      return (resp.data as { preview: EmailApprovalPreview }).preview;
    }
    throw normalizeAdminError(err, 'Could not load Gmail approval details.');
  }
}

export async function confirmEmailApprovalAction(params: {
  requestId: string;
  token: string;
  decision: 'approve' | 'reject';
  explicitConfirmed: boolean;
}): Promise<{
  decision: 'approve' | 'reject';
  request: AdminRevocationRequestRecord;
  executed: boolean;
  recipientEmail: string;
}> {
  if (!auth.currentUser) {
    throw new AdminApiError(
      'UNAUTHENTICATED',
      'Sign in with the exact authorized Super Admin Google account first.'
    );
  }
  return callAdminApi<{
    decision: 'approve' | 'reject';
    request: AdminRevocationRequestRecord;
    executed: boolean;
    recipientEmail: string;
  }>('revocation-requests/email-action', params);
}

export async function triggerEmergencySuperAdminRecovery(params: {
  recoverySecret: string;
  reason: string;
  compromisedSuperAdminUids?: string[];
}): Promise<{ recoveryEvent: EmergencyRecoveryRecord; recoveredUid: string }> {
  try {
    const resp = await callAdminApi<{ recoveryEvent: EmergencyRecoveryRecord; recoveredUid: string }>(
      'governance/emergency-recovery',
      params
    );
    if (auth.currentUser) {
      await auth.currentUser.getIdToken(true);
      await getIdTokenResult(auth.currentUser, true).catch(() => null);
    }
    return resp;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Break-Glass emergency recovery failed.');
  }
}

export async function proposeScrapRateChange(params: {
  audience: 'customer' | 'picker';
  category: string;
  proposedPricePerKg: number;
  proposedActive: boolean;
  reason?: string;
}): Promise<{ request: import('../types/assignment').ScrapRateChangeRequest }> {
  try {
    return await callAdminApi<{ request: import('../types/assignment').ScrapRateChangeRequest }>(
      'scrap-rates/propose',
      params
    );
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to submit scrap rate change proposal.');
  }
}

export async function reviewScrapRateChange(params: {
  requestId: string;
  decision: 'approved' | 'rejected';
  reviewNote?: string;
}): Promise<{ request: import('../types/assignment').ScrapRateChangeRequest; published: boolean }> {
  try {
    return await callAdminApi<{
      request: import('../types/assignment').ScrapRateChangeRequest;
      published: boolean;
    }>('scrap-rates/review', params);
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to process scrap rate approval decision.');
  }
}

export async function updateAdminRolePermissions(
  targetUid: string,
  permissions: AdminPermission[]
): Promise<AdminPermission[]> {
  try {
    const resp = await callAdminApi<{ permissions: AdminPermission[] }>('users/permissions', {
      targetUid,
      permissions
    });
    return resp.permissions;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to update administrator permissions.');
  }
}

/**
 * Start TOTP MFA Enrollment for current administrator
 */
export async function generateAdminTotpSecret(): Promise<{ secret: TotpSecret; otpauthUri: string; secretKey: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required to enroll MFA.');
  const mfaUser = multiFactor(user);
  const session = await mfaUser.getSession();
  const secret = await TotpMultiFactorGenerator.generateSecret(session);
  const otpauthUri = secret.generateQrCodeUrl(user.email || user.uid, 'Scrap Pay Admin');
  return { secret, otpauthUri, secretKey: secret.secretKey };
}

export async function finalizeAdminTotpEnrollment(secret: TotpSecret, verificationCode: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  const mfaUser = multiFactor(user);
  const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, verificationCode.trim());
  await mfaUser.enroll(assertion, 'Scrap Pay Authenticator');
  await user.getIdToken(true);
  await callAdminApi('mfa-enrolled', {}, { forceTokenRefresh: true });
}

/**
 * Step-Up Recent Re-Authentication for High-Risk Actions
 */
export async function performStepUpReauth(password?: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('No active session to re-authenticate.');
  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
  if (password && hasPasswordProvider && user.email) {
    const cred = EmailAuthProvider.credential(user.email, password);
    await reauthenticateWithCredential(user, cred);
  } else {
    await reauthenticateWithPopup(user, googleProvider);
  }
  await user.getIdToken(true);
}

/**
 * Department Backend API Actions
 */
export async function saveFrontendSiteConfig(config: Partial<FrontendSiteConfig>): Promise<FrontendSiteConfig> {
  try {
    const resp = await callAdminApi<{ config: FrontendSiteConfig }>('frontend-config', config);
    return resp.config;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to update homepage CMS settings.');
  }
}

export async function recordDevWorkflowCheck(params: {
  workflowName: string;
  status: string;
  summary: string;
}): Promise<void> {
  try {
    await callAdminApi('dev-workflow', params);
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to record workflow diagnostic.');
  }
}

export async function submitProductionDeployRequest(params: {
  targetEnvironment: 'staging' | 'production';
  versionTag: string;
  changeSummary: string;
  checksPassed: boolean;
}): Promise<DeploymentRequestRecord> {
  try {
    const resp = await callAdminApi<{ deploymentRequest: DeploymentRequestRecord }>('deploy/request', params);
    return resp.deploymentRequest;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to submit production deployment request.');
  }
}

export async function reviewProductionDeployRequest(params: {
  requestId: string;
  decision: 'approved' | 'rejected' | 'completed';
  reviewNote: string;
}): Promise<void> {
  try {
    await callAdminApi('deploy/review', params);
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to authorize deployment request.');
  }
}

export async function updateOperationalIncident(params: {
  incidentId?: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  source: OperationalIncidentRecord['source'];
  title: string;
  details: string;
  status: OperationalIncidentRecord['status'];
  investigationNote?: string;
}): Promise<OperationalIncidentRecord> {
  try {
    const resp = await callAdminApi<{ incident: OperationalIncidentRecord }>('incidents/update', params);
    return resp.incident;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to update operational incident.');
  }
}

export async function fetchMaskedCustomerDirectory(): Promise<MaskedCustomerSummary[]> {
  try {
    const resp = await callAdminApi<{ customers: MaskedCustomerSummary[] }>('customers/directory', {});
    return resp.customers || [];
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to fetch masked customer directory.');
  }
}

export async function createCustomerSupportTicket(params: {
  subject: string;
  category: SupportTicketRecord['category'];
  description: string;
  priority?: SupportTicketRecord['priority'];
}): Promise<SupportTicketRecord> {
  const callable = httpsCallable(functions, 'submitSupportTicket');
  const resp = await callable(params);
  return (resp.data as { ticket: SupportTicketRecord }).ticket;
}

export async function fetchFinancialGovernanceLimits(): Promise<FinancialGovernanceLimits> {
  try {
    const resp = await callAdminGetApi<{ limits: FinancialGovernanceLimits }>('finance/config');
    return resp.limits;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to load financial governance limits.');
  }
}

export async function saveFinancialGovernanceLimits(params: {
  standardMaxAmount: number;
  highValueThreshold: number;
  dailyPayoutLimit: number;
  requireSeparatePreparerAndApprover: boolean;
}): Promise<FinancialGovernanceLimits> {
  try {
    const resp = await callAdminApi<{ limits: FinancialGovernanceLimits }>('finance/config', params);
    return resp.limits;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to save financial governance limits.');
  }
}

export async function executeWithdrawalStageAction(params: {
  withdrawalId: string;
  action: 'prepare' | 'verify' | 'approve' | 'co_approve' | 'mark_paid' | 'reject';
  payoutReference?: string;
  reason?: string;
}): Promise<{ withdrawal: WithdrawalRequest }> {
  try {
    return await callAdminApi<{ withdrawal: WithdrawalRequest }>('finance/withdrawals/action', params);
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to process withdrawal action.');
  }
}

export async function createAppendOnlyLedgerAdjustment(params: {
  userId: string;
  entryKind: 'reversal' | 'adjustment';
  direction: 'credit' | 'debit';
  amount: number;
  referenceTransactionId: string;
  reason: string;
}): Promise<{ transaction: WalletLedgerTransaction; newBalance: number }> {
  try {
    return await callAdminApi<{ transaction: WalletLedgerTransaction; newBalance: number }>(
      'finance/ledger/adjustment',
      params
    );
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to record append-only ledger entry.');
  }
}

export async function runDailyFinancialReconciliation(
  dateKey: string
): Promise<DailyReconciliationRecord> {
  try {
    const resp = await callAdminApi<{ reconciliation: DailyReconciliationRecord }>('finance/reconcile', {
      dateKey
    });
    return resp.reconciliation;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to run daily transaction reconciliation.');
  }
}

export async function manageSupportTicketOrAccount(params: {
  ticketId?: string;
  status?: SupportTicketRecord['status'];
  priority?: SupportTicketRecord['priority'];
  assignedAdminUid?: string;
  assignedAdminEmail?: string;
  escalateToDepartment?: SupportTicketRecord['escalatedToDepartment'];
  resolutionNotes?: string;
  toggleUserActiveUid?: string;
  nextUserActive?: boolean;
}): Promise<SupportTicketRecord | null> {
  try {
    const resp = await callAdminApi<{ ticket?: SupportTicketRecord | null }>('support-tickets/manage', params);
    return resp.ticket || null;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to update support ticket / customer assistance.');
  }
}

export async function replyToSupportTicket(params: {
  ticketId: string;
  message: string;
}): Promise<void> {
  try {
    await callAdminApi('support-tickets/reply', params);
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to send customer support reply.');
  }
}

export async function addSupportTicketInternalNote(params: {
  ticketId: string;
  note: string;
}): Promise<SupportTicketInternalNote> {
  try {
    const resp = await callAdminApi<{ internalNote: SupportTicketInternalNote }>(
      'support-tickets/internal-note',
      params
    );
    return resp.internalNote;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to save internal department note.');
  }
}

export async function fetchSupportSlaConfig(): Promise<SupportSlaConfig> {
  try {
    const resp = await callAdminGetApi<{ config: SupportSlaConfig }>('support-tickets/sla-config');
    return resp.config;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to load support SLA settings.');
  }
}

export async function saveSupportSlaConfig(params: {
  lowHours: number;
  mediumHours: number;
  highHours: number;
  criticalHours: number;
  autoEscalateDepartment: SupportSlaConfig['autoEscalateDepartment'];
}): Promise<SupportSlaConfig> {
  try {
    const resp = await callAdminApi<{ config: SupportSlaConfig }>('support-tickets/sla-config', params);
    return resp.config;
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to save support SLA configuration.');
  }
}

export async function checkOverdueSupportTickets(): Promise<{ escalatedTicketIds: string[] }> {
  try {
    return await callAdminApi<{ escalatedTicketIds: string[] }>('support-tickets/check-overdue', {});
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to check overdue support tickets.');
  }
}

export async function recordPickerDisputeInvestigation(pickupId: string, investigationNote: string): Promise<void> {
  try {
    await callAdminApi('disputes/investigate', { pickupId, investigationNote });
  } catch (err: any) {
    throw normalizeAdminError(err, 'Failed to save dispute investigation note.');
  }
}

export async function logFrontendTelemetry(params: {
  route: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}): Promise<void> {
  if (!auth.currentUser) return;
  try {
    const id = `TEL_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    await setDoc(doc(db, 'frontendTelemetry', id), {
      id,
      route: params.route.slice(0, 80),
      level: params.level,
      message: params.message.slice(0, 400),
      uid: auth.currentUser.uid,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 160) : '',
      createdAt: new Date().toISOString()
    });
  } catch {
    // Non-blocking telemetry
  }
}

/**
 * Public Homepage Config Listener (Customer & Frontend Admin)
 */
export function subscribeFrontendSiteConfig(
  onChange: (cfg: FrontendSiteConfig) => void
): () => void {
  return onSnapshot(
    doc(db, 'siteConfig', 'homepage'),
    (snap) => {
      if (snap.exists()) {
        onChange({ ...DEFAULT_SITE_CONFIG, ...(snap.data() as FrontendSiteConfig) });
      } else {
        onChange(DEFAULT_SITE_CONFIG);
      }
    },
    () => onChange(DEFAULT_SITE_CONFIG)
  );
}

/**
 * Scoped Admin Listeners (Rules-Enforced by Role)
 */
export function subscribeAdminUsers(onChange: (list: AdminUserRecord[]) => void): () => void {
  return onSnapshot(
    collection(db, 'adminUsers'),
    (snap) => {
      const list: AdminUserRecord[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as AdminUserRecord), uid: d.id }));
      list.sort((a, b) => (a.role || '').localeCompare(b.role || ''));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeAdminInvitations(onChange: (list: AdminInvitationRecord[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'adminInvitations'), orderBy('createdAt', 'desc'), limit(50)),
    (snap) => {
      const list: AdminInvitationRecord[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as AdminInvitationRecord), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeAdminRevocationRequests(
  onChange: (list: AdminRevocationRequestRecord[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'adminRevocationRequests'), orderBy('createdAt', 'desc'), limit(50)),
    (snap) => {
      const list: AdminRevocationRequestRecord[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as AdminRevocationRequestRecord), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeMyRevocationRequests(
  targetUid: string,
  onChange: (list: AdminRevocationRequestRecord[]) => void
): () => void {
  if (!targetUid) {
    onChange([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, 'adminRevocationRequests'), where('targetUid', '==', targetUid)),
    (snap) => {
      const list: AdminRevocationRequestRecord[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as AdminRevocationRequestRecord), id: d.id }));
      list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeAdminAuditLogs(onChange: (list: AdminAuditLogRecord[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'adminAuditLogs'), orderBy('createdAt', 'desc'), limit(120)),
    (snap) => {
      const list: AdminAuditLogRecord[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as AdminAuditLogRecord), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeFrontendTelemetry(onChange: (list: FrontendTelemetryEvent[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'frontendTelemetry'), orderBy('createdAt', 'desc'), limit(60)),
    (snap) => {
      const list: FrontendTelemetryEvent[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as FrontendTelemetryEvent), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeDeploymentRequests(onChange: (list: DeploymentRequestRecord[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'deploymentRequests'), orderBy('createdAt', 'desc'), limit(40)),
    (snap) => {
      const list: DeploymentRequestRecord[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as DeploymentRequestRecord), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeOperationalIncidents(onChange: (list: OperationalIncidentRecord[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'operationalIncidents'), orderBy('updatedAt', 'desc'), limit(60)),
    (snap) => {
      const list: OperationalIncidentRecord[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as OperationalIncidentRecord), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeSupportTicketsForAdmin(onChange: (list: SupportTicketRecord[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'supportTickets'), orderBy('createdAt', 'desc'), limit(80)),
    (snap) => {
      const list: SupportTicketRecord[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as SupportTicketRecord), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeDepartmentEscalatedTickets(
  department: 'pickers' | 'finance',
  onChange: (list: SupportTicketRecord[]) => void
): () => void {
  return onSnapshot(
    query(
      collection(db, 'supportTickets'),
      where('escalatedToDepartment', '==', department),
      limit(60)
    ),
    (snap) => {
      const list: SupportTicketRecord[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as SupportTicketRecord), id: d.id }));
      list.sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
      onChange(list);
    },
    () => onChange([])
  );
}

export function subscribeTicketInternalNotes(
  ticketId: string,
  onChange: (notes: SupportTicketInternalNote[]) => void
): () => void {
  if (!ticketId) {
    onChange([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, 'supportTickets', ticketId, 'internalNotes'), orderBy('createdAt', 'asc')),
    (snap) => {
      const list: SupportTicketInternalNote[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as SupportTicketInternalNote), id: d.id }));
      onChange(list);
    },
    () => onChange([])
  );
}
