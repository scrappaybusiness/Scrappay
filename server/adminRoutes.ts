import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import { cert, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type Auth, type DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import {
  ALL_ADMIN_PERMISSIONS,
  computeRequiredQuorumPolicy,
  REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS,
  ROLE_PERMISSION_MATRIX,
  type AdminAccountStatus,
  type AdminDepartmentId,
  type AdminPermission,
  type AdminRevocationActionType,
  type AdminRevocationApprovalEntry,
  type AdminRevocationEmailDispatch,
  type AdminRevocationRequestRecord,
  type AdminRoleId,
  type EmergencyRecoveryRecord,
  type SupportSlaConfig,
  type SupportTicketDepartment,
  type SupportTicketPriority,
  type SupportTicketRecord,
  type SupportTicketStatus
} from '../src/types/adminAuth.ts';
import {
  SCRAP_INSPECTION_CATEGORIES,
  type DailyReconciliationRecord,
  type FinancialGovernanceLimits,
  type ScrapInspectionCategory,
  type ScrapRateAudience,
  type ScrapRateChangeRequest,
  type WalletLedgerTransaction,
  type WithdrawalRequest,
  type WithdrawalStatus
} from '../src/types/assignment.ts';
import {
  isSmtpConfigured,
  sendSuperAdminApprovalEmail,
  sendViaRequesterGmailApi
} from './emailService.ts';

export const OWNER_BOOTSTRAP_EMAIL = 'scrappay.business@gmail.com';
export const BOOTSTRAP_LOCK_COLLECTION = 'system';
export const BOOTSTRAP_LOCK_DOC_ID = 'superAdminBootstrap';

const ADMIN_ROLE_DEPARTMENTS: Record<AdminRoleId, AdminDepartmentId> = {
  super_admin: 'super_admin',
  frontend_admin: 'frontend',
  backend_engineer: 'backend',
  backend_ops_admin: 'backend',
  user_admin: 'users',
  picker_admin: 'pickers',
  financial_admin: 'finance'
};

export const ADMIN_SEAT_LIMITS: Record<AdminRoleId, number> = {
  super_admin: 3,
  frontend_admin: 1,
  backend_engineer: 1,
  backend_ops_admin: 1,
  user_admin: 1,
  picker_admin: 1,
  financial_admin: 1
};

const VALID_DEPARTMENTS = new Set<string>([
  'super_admin',
  'executive',
  'frontend',
  'backend',
  'users',
  'pickers',
  'finance'
]);

interface FirebaseConfigFile {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseProjectConfig(): FirebaseConfigFile {
  const candidates: Array<string | URL> = [];

  try {
    if (typeof import.meta !== 'undefined' && typeof import.meta.url === 'string' && import.meta.url.length > 0) {
      candidates.push(new URL('../firebase-applet-config.json', import.meta.url));
    }
  } catch {
    // Ignore when bundled to CommonJS (e.g. Netlify Functions esbuild)
  }

  try {
    if (typeof __dirname === 'string' && __dirname.length > 0) {
      candidates.push(path.resolve(__dirname, '../firebase-applet-config.json'));
      candidates.push(path.resolve(__dirname, 'firebase-applet-config.json'));
    }
  } catch {
    // Ignore in pure ESM
  }

  if (process.env.LAMBDA_TASK_ROOT) {
    candidates.push(path.resolve(process.env.LAMBDA_TASK_ROOT, 'firebase-applet-config.json'));
  }
  candidates.push(path.resolve(process.cwd(), 'firebase-applet-config.json'));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf8');
        const parsed = JSON.parse(raw) as FirebaseConfigFile;
        if (parsed && parsed.projectId) {
          return parsed;
        }
      }
    } catch {
      // Try next fallback location
    }
  }
  return {
    projectId: String(process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'scrappay-de66e').trim(),
    firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID || undefined
  };
}

function getRawServiceAccountEnv(): string {
  return String(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.FIREBASE_SERVICE_ACCOUNT || ''
  ).trim();
}

function parseServiceAccountFromEnv(): (ServiceAccount & { project_id?: string; private_key?: string }) | null {
  let raw = getRawServiceAccountEnv();
  if (!raw) return null;

  if (
    (raw.startsWith("'") && raw.endsWith("'")) ||
    (raw.startsWith('"') && raw.endsWith('"'))
  ) {
    raw = raw.slice(1, -1).trim();
  }

  const tryParseJson = (txt: string) => {
    const parsed = JSON.parse(txt) as ServiceAccount & { project_id?: string; private_key?: string };
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.private_key === 'string') {
        parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
      }
      return parsed;
    }
    return null;
  };

  try {
    return tryParseJson(raw);
  } catch {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8');
      return tryParseJson(decoded);
    } catch (err: any) {
      console.warn('[ScrapPay AdminSDK] Could not parse FIREBASE_SERVICE_ACCOUNT_JSON:', err?.message || err);
      return null;
    }
  }
}

export function isServiceAccountCredentialConfigured(): boolean {
  return Boolean(
    parseServiceAccountFromEnv() ||
      String(process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim()
  );
}

let cachedApp: App | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;

function ensureAdminSdk(): { app: App; auth: Auth; db: Firestore; projectId: string } {
  const cfg = loadFirebaseProjectConfig();
  const serviceAccount = parseServiceAccountFromEnv();
  const hasGcpDefaultCreds = Boolean(String(process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim());
  const isExternalServerless = Boolean(
    process.env.NETLIFY ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.VERCEL
  );

  if (isExternalServerless && !serviceAccount && !hasGcpDefaultCreds) {
    const rawConfigured = Boolean(getRawServiceAccountEnv());
    throw new AdminRouteError(
      503,
      'FIREBASE_ADMIN_CREDENTIALS_MISSING',
      rawConfigured
        ? 'FIREBASE_SERVICE_ACCOUNT_JSON in Netlify Environment Variables could not be parsed as valid Firebase Service Account JSON. Re-paste the full JSON key (or base64) in Netlify -> Site configuration -> Environment variables and redeploy.'
        : 'FIREBASE_SERVICE_ACCOUNT_JSON is missing in Netlify Environment Variables. Add your Firebase Service Account JSON under Netlify -> Site configuration -> Environment variables and trigger a redeploy.'
    );
  }

  const projectId = serviceAccount?.project_id || serviceAccount?.projectId || cfg.projectId;

  if (!process.env.GOOGLE_CLOUD_QUOTA_PROJECT && projectId) {
    process.env.GOOGLE_CLOUD_QUOTA_PROJECT = projectId;
  }
  if (!cachedApp) {
    cachedApp =
      getApps().length > 0
        ? getApps()[0]
        : serviceAccount
        ? initializeApp({
            credential: cert(serviceAccount),
            projectId
          })
        : initializeApp({
            projectId
          });
  }
  if (!cachedAuth) {
    cachedAuth = getAuth(cachedApp);
  }
  if (!cachedDb) {
    cachedDb =
      cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== '(default)'
        ? getFirestore(cachedApp, cfg.firestoreDatabaseId)
        : getFirestore(cachedApp);
  }
  return { app: cachedApp, auth: cachedAuth, db: cachedDb, projectId };
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function safeTimingEqualStrings(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function serializeTimestampValue(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object' && val !== null) {
    const maybe = val as { toDate?: () => Date; _seconds?: number; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      return maybe.toDate().toISOString();
    }
    const secs = typeof maybe._seconds === 'number' ? maybe._seconds : maybe.seconds;
    if (typeof secs === 'number') {
      return new Date(secs * 1000).toISOString();
    }
  }
  return new Date().toISOString();
}

function serializeAdminProfile(uid: string, data: Record<string, any>) {
  return {
    ...data,
    uid,
    createdAt: serializeTimestampValue(data.createdAt),
    updatedAt: serializeTimestampValue(data.updatedAt),
    lastLoginAt: data.lastLoginAt ? serializeTimestampValue(data.lastLoginAt) : undefined
  };
}

export class AdminRouteError extends Error {
  statusCode: number;
  code: string;
  diagnostic?: string;

  constructor(statusCode: number, code: string, message: string, diagnostic?: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.diagnostic = diagnostic;
  }
}

export function isServiceUsageQuotaError(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  const codeStr = String(e?.code ?? '').toLowerCase();
  const msgStr = String(e?.message ?? '').toLowerCase();
  return (
    (codeStr === 'auth/internal-error' &&
      (msgStr.includes('identitytoolkit.googleapis.com') || msgStr.includes('iam-admin/iam'))) ||
    msgStr.includes('serviceusage.services.use') ||
    msgStr.includes('serviceusage.serviceusageconsumer') ||
    msgStr.includes('iam-admin/iam?project=')
  );
}

export function isPermissionOrIamError(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown; details?: unknown } | null;
  const codeStr = String(e?.code ?? '').toLowerCase();
  const msgStr = String(e?.message ?? '').toLowerCase();
  return (
    isServiceUsageQuotaError(err) ||
    codeStr === '7' ||
    codeStr.includes('permission-denied') ||
    codeStr.includes('permission_denied') ||
    codeStr.includes('insufficient-permission') ||
    msgStr.includes('permission_denied') ||
    msgStr.includes('missing or insufficient permissions') ||
    msgStr.includes('caller does not have permission') ||
    msgStr.includes('insufficient permission') ||
    msgStr.includes('could not load the default credentials')
  );
}

export interface VerifiedCallerContext {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  token: DecodedIdToken & Record<string, any>;
  authTime: number;
  issuedAt: number;
  reauthenticated: boolean;
  mfaVerified: boolean;
}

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

export interface SessionStatusDeps {
  getAdminDoc: (uid: string) => Promise<{ exists: boolean; data?: Record<string, any> }>;
  getBootstrapLock: () => Promise<{ exists: boolean; data?: Record<string, any> }>;
  hasAnySuperAdminDoc: (excludeUid?: string) => Promise<boolean>;
  getAuthUser: (uid: string) => Promise<{
    uid: string;
    email?: string;
    emailVerified: boolean;
    disabled?: boolean;
    displayName?: string;
    customClaims?: Record<string, any>;
    multiFactor?: { enrolledFactors?: Array<{ factorId?: string }> };
  }>;
  touchAdminLogin: (uid: string, mfaEnrolled: boolean, mfaMethod: string) => Promise<void>;
  isBootstrapSecretConfigured: () => boolean;
}

export async function evaluateAdminSessionWithDeps(
  caller: VerifiedCallerContext,
  deps: SessionStatusDeps
): Promise<{
  isAdmin: boolean;
  code: string;
  canBootstrapOwner: boolean;
  tokenRefreshRequired?: boolean;
  mfaRequired?: boolean;
  mfaEnrolled?: boolean;
  mfaVerified?: boolean;
  sessionRevoked?: boolean;
  status?: string;
  reason?: string;
  diagnostics: AdminDiagnosticsSummary;
  adminProfile?: Record<string, any>;
}> {
  const [adminSnap, lockSnap, authUser] = await Promise.all([
    deps.getAdminDoc(caller.uid),
    deps.getBootstrapLock(),
    deps.getAuthUser(caller.uid)
  ]);

  const bootstrapCompleted = Boolean(
    lockSnap.exists && (lockSnap.data?.completed === true || lockSnap.data?.disabled === true)
  );
  const bootstrapDisabled = Boolean(lockSnap.exists && lockSnap.data?.disabled === true);
  const bootstrapSecretConfigured = deps.isBootstrapSecretConfigured();

  const tokenSuperAdmin = caller.token.super_admin === true;
  const tokenAdmin = caller.token.admin === true;
  const authCustomClaims = authUser.customClaims || {};

  const baseDiagnostics = (
    adminData?: Record<string, any>,
    tokenRefreshRequired = false
  ): AdminDiagnosticsSummary => ({
    uid: caller.uid,
    email: caller.email,
    emailVerified: caller.emailVerified && authUser.emailVerified,
    adminRecordExists: adminSnap.exists,
    adminStatus: adminData?.status ?? null,
    adminRole: adminData?.role ?? null,
    adminDepartment: adminData?.department ?? null,
    customClaimSuperAdmin: tokenSuperAdmin,
    customClaimAdmin: tokenAdmin,
    bootstrapCompleted,
    bootstrapDisabled,
    bootstrapSecretConfigured,
    tokenRefreshRequired
  });

  if (authUser.disabled) {
    return {
      isAdmin: false,
      code: 'AUTH_ACCOUNT_DISABLED',
      canBootstrapOwner: false,
      reason: 'Firebase Authentication account is disabled.',
      diagnostics: baseDiagnostics(adminSnap.data)
    };
  }

  if (!caller.emailVerified || !authUser.emailVerified) {
    return {
      isAdmin: false,
      code: 'EMAIL_NOT_VERIFIED',
      canBootstrapOwner: false,
      reason: 'Verified email address is required before administrator access is granted.',
      diagnostics: baseDiagnostics(adminSnap.data)
    };
  }

  if (!adminSnap.exists || !adminSnap.data) {
    const isOwnerEmail = caller.email === OWNER_BOOTSTRAP_EMAIL && authUser.email?.toLowerCase() === OWNER_BOOTSTRAP_EMAIL;
    const otherSuperExists = isOwnerEmail ? await deps.hasAnySuperAdminDoc(caller.uid) : false;
    const canBootstrap = isOwnerEmail && !bootstrapCompleted && !bootstrapDisabled && !otherSuperExists;

    return {
      isAdmin: false,
      code: canBootstrap
        ? 'SUPER_ADMIN_BOOTSTRAP_REQUIRED'
        : isOwnerEmail && (bootstrapCompleted || bootstrapDisabled || otherSuperExists)
        ? 'BOOTSTRAP_ALREADY_COMPLETED'
        : 'ADMIN_RECORD_NOT_FOUND',
      canBootstrapOwner: canBootstrap,
      reason: canBootstrap
        ? bootstrapSecretConfigured
          ? 'Owner Firebase identity verified. Complete one-time Super Admin bootstrap to create /adminUsers record and assign super_admin custom claim.'
          : 'Owner Firebase identity verified, but server SUPER_ADMIN_BOOTSTRAP_SECRET is not configured yet.'
        : isOwnerEmail
        ? 'One-time Super Admin bootstrap has already completed, but no active /adminUsers record matches this UID.'
        : 'This account does not have an active administrator seat in /adminUsers. Ask the Super Admin for an invitation.',
      diagnostics: baseDiagnostics(undefined)
    };
  }

  const data = adminSnap.data;
  if (data.status !== 'active') {
    return {
      isAdmin: false,
      code: `ADMIN_STATUS_${String(data.status || 'UNKNOWN').toUpperCase()}`,
      canBootstrapOwner: false,
      status: String(data.status || 'unknown'),
      reason: `Administrator account status is '${data.status}'. Contact Super Admin.`,
      diagnostics: baseDiagnostics(data)
    };
  }

  if (data.revokedBeforeEpoch && caller.authTime > 0 && caller.authTime < Number(data.revokedBeforeEpoch)) {
    return {
      isAdmin: false,
      code: 'SESSION_REVOKED',
      canBootstrapOwner: false,
      sessionRevoked: true,
      reason: 'Administrator session was revoked. Sign out and sign in again to obtain a fresh session.',
      diagnostics: baseDiagnostics(data)
    };
  }

  // Enforce server-controlled Firebase custom claims match active role
  const isSuper = data.role === 'super_admin';
  const tokenHasClaims = isSuper
    ? tokenSuperAdmin && tokenAdmin
    : tokenAdmin && caller.token.adminRole === data.role;

  if (!tokenHasClaims) {
    const authUserHasClaims = isSuper
      ? authCustomClaims.super_admin === true && authCustomClaims.admin === true
      : authCustomClaims.admin === true && authCustomClaims.adminRole === data.role;

    return {
      isAdmin: false,
      code: authUserHasClaims ? 'TOKEN_REFRESH_REQUIRED' : 'CUSTOM_CLAIMS_NOT_ASSIGNED',
      canBootstrapOwner: false,
      tokenRefreshRequired: authUserHasClaims,
      reason: authUserHasClaims
        ? 'Administrator custom claims are active on your account; refreshing Firebase ID token...'
        : isSuper
        ? 'Account exists in /adminUsers but is missing the trusted super_admin: true Firebase custom claim.'
        : `Account is missing the trusted '${data.role}' custom claim.`,
      diagnostics: baseDiagnostics(data, authUserHasClaims)
    };
  }

  const enrolledFactors = authUser.multiFactor?.enrolledFactors || [];
  const serverMfaEnrolled = enrolledFactors.length > 0;
  const mfaMethod = enrolledFactors[0]?.factorId === 'totp' ? 'totp' : serverMfaEnrolled ? 'phone' : 'pending';
  await deps.touchAdminLogin(caller.uid, serverMfaEnrolled, mfaMethod);

  if (serverMfaEnrolled && !caller.mfaVerified) {
    return {
      isAdmin: false,
      code: 'MFA_REQUIRED',
      canBootstrapOwner: false,
      mfaRequired: true,
      mfaEnrolled: true,
      reason: 'Multi-factor authentication verification is required for this session.',
      diagnostics: baseDiagnostics(data)
    };
  }

  const role = data.role as AdminRoleId;
  const roleAllowed = ROLE_PERMISSION_MATRIX[role] || [];
  const effectivePermissions: AdminPermission[] =
    role === 'super_admin'
      ? [...ALL_ADMIN_PERMISSIONS]
      : Array.isArray(data.permissions)
      ? data.permissions.filter((p: AdminPermission) => roleAllowed.includes(p))
      : roleAllowed;

  const profile = serializeAdminProfile(caller.uid, {
    ...data,
    uid: caller.uid,
    permissions: effectivePermissions,
    mfaEnrolled: serverMfaEnrolled,
    mfaMethod,
    lastLoginAt: new Date().toISOString()
  });

  return {
    isAdmin: true,
    code: 'AUTHORIZED',
    canBootstrapOwner: false,
    mfaVerified: caller.mfaVerified,
    mfaEnrolled: serverMfaEnrolled,
    diagnostics: baseDiagnostics(data),
    adminProfile: profile
  };
}

export interface BootstrapDeps {
  getBootstrapSecret: () => string;
  getAuthUser: (uid: string) => Promise<{
    uid: string;
    email?: string;
    emailVerified: boolean;
    disabled?: boolean;
    displayName?: string;
    customClaims?: Record<string, any>;
    multiFactor?: { enrolledFactors?: Array<{ factorId?: string }> };
  }>;
  getBootstrapLock: () => Promise<{ exists: boolean; data?: Record<string, any> }>;
  hasOtherSuperAdmin: (uid: string) => Promise<boolean>;
  upsertSuperAdminDoc: (params: {
    uid: string;
    email: string;
    displayName: string;
    mfaEnrolled: boolean;
    mfaMethod: 'totp' | 'phone' | 'pending';
  }) => Promise<Record<string, any>>;
  setCustomUserClaims: (uid: string, claims: Record<string, any>) => Promise<void>;
  writeBootstrapLock: (uid: string, email: string) => Promise<void>;
  writeAuditLog: (entry: Record<string, any>) => Promise<void>;
}

export async function executeOneTimeSuperAdminBootstrapWithDeps(
  caller: VerifiedCallerContext,
  suppliedSecret: string,
  deps: BootstrapDeps
): Promise<{ success: true; adminProfile: Record<string, any>; requiresTokenRefresh: true }> {
  // 1. Verify caller email + emailVerified
  if (!caller.emailVerified || caller.email !== OWNER_BOOTSTRAP_EMAIL) {
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'unverified',
      actorDepartment: 'none',
      action: 'BOOTSTRAP_SUPER_ADMIN_ATTEMPT',
      targetType: 'admin_user',
      targetId: caller.uid,
      status: 'denied',
      reason: 'Unauthorized email attempted one-time Super Admin bootstrap.'
    });
    throw new AdminRouteError(
      403,
      'OWNER_ONLY',
      `Only verified owner account ${OWNER_BOOTSTRAP_EMAIL} can run Super Admin initialization.`
    );
  }

  // 2. Verify Firebase Auth user record directly on backend
  const authUser = await deps.getAuthUser(caller.uid);
  if (
    authUser.disabled ||
    !authUser.emailVerified ||
    String(authUser.email || '').toLowerCase() !== OWNER_BOOTSTRAP_EMAIL
  ) {
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'unverified',
      actorDepartment: 'none',
      action: 'BOOTSTRAP_SUPER_ADMIN_ATTEMPT',
      targetType: 'admin_user',
      targetId: caller.uid,
      status: 'denied',
      reason: 'Firebase Auth user record failed owner UID/email verification.'
    });
    throw new AdminRouteError(
      403,
      'OWNER_VERIFICATION_FAILED',
      'Backend Firebase Auth user verification failed for owner account.'
    );
  }

  // 3. Require configured server-side bootstrap secret
  const configuredSecret = deps.getBootstrapSecret().trim();
  if (!configuredSecret || configuredSecret.length < 8) {
    throw new AdminRouteError(
      503,
      'BOOTSTRAP_SECRET_NOT_CONFIGURED',
      'Server bootstrap secret is not configured. Set SUPER_ADMIN_BOOTSTRAP_SECRET (8+ characters, 16+ recommended) in AI Studio Settings -> Secrets and restart the server.'
    );
  }

  const candidateSecret = String(suppliedSecret || '').trim();
  if (!candidateSecret || !safeTimingEqualStrings(candidateSecret, configuredSecret)) {
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'unverified',
      actorDepartment: 'none',
      action: 'BOOTSTRAP_SUPER_ADMIN_ATTEMPT',
      targetType: 'admin_user',
      targetId: caller.uid,
      status: 'denied',
      reason: 'Invalid or missing SUPER_ADMIN_BOOTSTRAP_SECRET.'
    });
    throw new AdminRouteError(
      403,
      'INVALID_BOOTSTRAP_SECRET',
      'Invalid Super Admin bootstrap secret.'
    );
  }

  // 4. Permanently disabled check
  const lockSnap = await deps.getBootstrapLock();
  if (lockSnap.exists && (lockSnap.data?.disabled === true || lockSnap.data?.completed === true)) {
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'super_admin',
      actorDepartment: 'super_admin',
      action: 'BOOTSTRAP_SUPER_ADMIN_REPLAY',
      targetType: 'system',
      targetId: BOOTSTRAP_LOCK_DOC_ID,
      status: 'denied',
      reason: 'Bootstrap attempted after permanent completion lock.'
    });
    throw new AdminRouteError(
      410,
      'BOOTSTRAP_DISABLED',
      'One-time Super Admin bootstrap has already completed and is permanently disabled.'
    );
  }

  // 5. Prevent another Super Admin seat
  const conflict = await deps.hasOtherSuperAdmin(caller.uid);
  if (conflict) {
    throw new AdminRouteError(
      409,
      'SUPER_ADMIN_ALREADY_EXISTS',
      'A Super Admin seat is already provisioned in /adminUsers.'
    );
  }

  const enrolledFactors = authUser.multiFactor?.enrolledFactors || [];
  const hasMfa = enrolledFactors.length > 0;
  const mfaMethod = enrolledFactors[0]?.factorId === 'totp' ? 'totp' : hasMfa ? 'phone' : 'pending';
  const displayName = authUser.displayName || caller.name || 'Scrap Pay Owner';

  // 6. Create / idempotently ensure /adminUsers/{uid}
  const adminProfile = await deps.upsertSuperAdminDoc({
    uid: caller.uid,
    email: OWNER_BOOTSTRAP_EMAIL,
    displayName,
    mfaEnrolled: hasMfa,
    mfaMethod
  });

  // 7. Assign trusted Firebase custom claims including super_admin: true
  const existingClaims = authUser.customClaims || {};
  await deps.setCustomUserClaims(caller.uid, {
    ...existingClaims,
    admin: true,
    super_admin: true,
    adminRole: 'super_admin',
    adminDepartment: 'super_admin'
  });

  // 8. Lock & permanently disable bootstrap once doc + claims succeeded
  await deps.writeBootstrapLock(caller.uid, OWNER_BOOTSTRAP_EMAIL);

  await deps.writeAuditLog({
    actorUid: caller.uid,
    actorEmail: OWNER_BOOTSTRAP_EMAIL,
    actorRole: 'super_admin',
    actorDepartment: 'super_admin',
    action: 'BOOTSTRAP_SUPER_ADMIN',
    targetType: 'admin_user',
    targetId: caller.uid,
    status: 'success',
    afterValue: {
      role: 'super_admin',
      department: 'super_admin',
      customClaimSuperAdmin: true,
      bootstrapDisabled: true
    },
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  return {
    success: true,
    adminProfile,
    requiresTokenRefresh: true
  };
}

export interface RevocationQuorumDeps {
  getTargetAdmin: (uid: string) => Promise<Record<string, any> | null>;
  isActiveSuperAdmin: (uid: string) => Promise<boolean>;
  listActiveSuperAdminUids?: () => Promise<string[]>;
  countActiveSuperAdmins?: () => Promise<number>;
  hasPendingRequestForTargetAction: (targetUid: string, actionType: AdminRevocationActionType) => Promise<boolean>;
  saveNewRequest: (reqDoc: AdminRevocationRequestRecord) => Promise<void>;
  getRequestById: (requestId: string) => Promise<AdminRevocationRequestRecord | null>;
  updateRequestDoc: (requestId: string, patch: Partial<AdminRevocationRequestRecord>) => Promise<void>;
  invalidateSiblingEmailTokens?: (requestId: string, excludeTokenHash?: string) => Promise<void>;
  executeTargetRevocation: (params: {
    targetUid: string;
    targetRole: AdminRoleId;
    targetDepartment: AdminDepartmentId;
    actionType: AdminRevocationActionType;
    reason: string;
    requestId: string;
    finalApproverUid: string;
  }) => Promise<void>;
  writeAuditLog: (entry: Record<string, any>) => Promise<void>;
}

async function resolveQuorumPolicyForDeps(params: {
  requestOrigin: 'self_service' | 'super_admin';
  requestedByUid: string;
  targetUid: string;
  actionType: AdminRevocationActionType;
  deps: Pick<RevocationQuorumDeps, 'listActiveSuperAdminUids' | 'countActiveSuperAdmins'>;
}) {
  let activeUids: string[] = [];
  if (params.deps.listActiveSuperAdminUids) {
    activeUids = await params.deps.listActiveSuperAdminUids();
  } else if (params.deps.countActiveSuperAdmins) {
    const count = await params.deps.countActiveSuperAdmins();
    activeUids = Array.from({ length: count }, (_, idx) => `__sa_${idx}`);
  } else {
    activeUids = ['__sa_0', '__sa_1', '__sa_2'];
  }
  return computeRequiredQuorumPolicy({
    activeSuperAdminUids: activeUids,
    requestOrigin: params.requestOrigin,
    requestedByUid: params.requestedByUid,
    targetUid: params.targetUid,
    actionType: params.actionType
  });
}

export async function createRevocationRequestWithDeps(
  caller: {
    uid: string;
    email: string;
    displayName: string;
    role: AdminRoleId;
    department: AdminDepartmentId;
    reauthenticated: boolean;
    mfaVerified: boolean;
  },
  params: {
    targetUid: string;
    actionType: AdminRevocationActionType;
    reason: string;
    userAgentSummary?: string;
  },
  deps: RevocationQuorumDeps
): Promise<{ request: AdminRevocationRequestRecord }> {
  if (caller.role !== 'super_admin') {
    throw new AdminRouteError(403, 'SUPER_ADMIN_ONLY', 'Only active Super Admins may propose role revocations or unrevocations here.');
  }
  const cleanTargetUid = String(params.targetUid || '').trim();
  const cleanReason = String(params.reason || '').trim().slice(0, 300);
  if (!cleanTargetUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanTargetUid)) {
    throw new AdminRouteError(400, 'INVALID_TARGET_UID', 'Valid targetUid is required.');
  }
  if (!['revoke', 'suspend', 'unrevoke', 'revoke_sessions'].includes(params.actionType)) {
    throw new AdminRouteError(400, 'INVALID_ACTION_TYPE', 'actionType must be revoke, suspend, unrevoke, or revoke_sessions.');
  }
  if (cleanReason.length < 5) {
    throw new AdminRouteError(400, 'REASON_REQUIRED', 'A clear reason (min 5 characters) is required.');
  }
  if (cleanTargetUid === caller.uid && (params.actionType === 'revoke' || params.actionType === 'suspend')) {
    throw new AdminRouteError(
      400,
      'USE_SELF_REVOCATION_FLOW',
      'Use self-service role revocation when requesting revocation of your own seat.'
    );
  }

  const target = await deps.getTargetAdmin(cleanTargetUid);
  if (!target) {
    throw new AdminRouteError(404, 'NOT_FOUND', 'Target administrator account not found.');
  }
  if (
    String(target.email || '').toLowerCase() === OWNER_BOOTSTRAP_EMAIL &&
    (params.actionType === 'revoke' || params.actionType === 'suspend')
  ) {
    throw new AdminRouteError(
      403,
      'PRIMARY_OWNER_PROTECTED',
      'Primary platform owner account cannot be suspended or revoked.'
    );
  }
  if (params.actionType === 'unrevoke' && target.status === 'active') {
    throw new AdminRouteError(409, 'ALREADY_ACTIVE', 'Administrator role is already active.');
  }
  if ((params.actionType === 'revoke' || params.actionType === 'suspend') && target.status === 'revoked') {
    throw new AdminRouteError(409, 'ALREADY_REVOKED', 'Administrator role is already revoked.');
  }

  const duplicatePending = await deps.hasPendingRequestForTargetAction(cleanTargetUid, params.actionType);
  if (duplicatePending) {
    throw new AdminRouteError(
      409,
      'PENDING_REQUEST_EXISTS',
      'A pending Super Admin approval request already exists for this administrator and action.'
    );
  }

  const policy = await resolveQuorumPolicyForDeps({
    requestOrigin: 'super_admin',
    requestedByUid: caller.uid,
    targetUid: cleanTargetUid,
    actionType: params.actionType,
    deps
  });

  if (!policy.canSatisfyPeerQuorum) {
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actorDepartment: caller.department,
      action: 'PROPOSE_ADMIN_REVOCATION_BLOCKED',
      targetType: 'admin_user',
      targetId: cleanTargetUid,
      status: 'denied',
      reason: policy.blockReason || 'Insufficient independent Super Admin peers for quorum.',
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new AdminRouteError(
      412,
      'INSUFFICIENT_PEER_SUPER_ADMINS',
      policy.blockReason || 'Cannot satisfy independent peer Super Admin quorum without self-approval.'
    );
  }

  const targetRole = (target.role || 'user_admin') as AdminRoleId;
  const nowIso = new Date().toISOString();
  const requestId = `REVREQ_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  // Proposer NEVER pre-approves their own proposal; only independent Super Admins may approve.
  const reqDoc: AdminRevocationRequestRecord = {
    id: requestId,
    targetUid: cleanTargetUid,
    targetEmail: String(target.email || ''),
    targetDisplayName: String(target.displayName || target.email || 'Administrator'),
    targetRole,
    targetDepartment: (target.department || 'none') as AdminDepartmentId,
    actionType: params.actionType,
    requestOrigin: 'super_admin',
    reason: cleanReason,
    requestedByUid: caller.uid,
    requestedByEmail: caller.email,
    requiredApprovals: policy.requiredApprovals,
    activeSuperAdminCountAtCreation: policy.activeSuperAdminCount,
    quorumPolicyNote: policy.policySummary,
    eligibleApproverUids: policy.eligibleApproverUids,
    approvals: [],
    status: 'pending_approvals',
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await deps.saveNewRequest(reqDoc);
  await deps.writeAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: caller.role,
    actorDepartment: caller.department,
    action: params.actionType === 'unrevoke' ? 'PROPOSE_ADMIN_UNREVOKE' : 'PROPOSE_ADMIN_REVOCATION',
    targetType: 'admin_revocation_request',
    targetId: requestId,
    status: 'success',
    afterValue: {
      targetUid: cleanTargetUid,
      targetEmail: reqDoc.targetEmail,
      targetRole: reqDoc.targetRole,
      actionType: reqDoc.actionType,
      requestOrigin: 'super_admin',
      approvalsCount: 0,
      requiredApprovals: policy.requiredApprovals,
      activeSuperAdmins: policy.activeSuperAdminCount
    },
    reason: cleanReason,
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  return { request: reqDoc };
}

export async function createSelfRevocationOrUnrevokeRequestWithDeps(
  caller: {
    uid: string;
    email: string;
    displayName: string;
    reauthenticated: boolean;
    mfaVerified: boolean;
  },
  params: {
    actionType: 'revoke' | 'unrevoke';
    reason: string;
  },
  deps: RevocationQuorumDeps
): Promise<{ request: AdminRevocationRequestRecord }> {
  if (params.actionType !== 'revoke' && params.actionType !== 'unrevoke') {
    throw new AdminRouteError(400, 'INVALID_ACTION_TYPE', "Self-service actionType must be 'revoke' or 'unrevoke'.");
  }
  const cleanReason = String(params.reason || '').trim().slice(0, 300);
  if (cleanReason.length < 5) {
    throw new AdminRouteError(400, 'REASON_REQUIRED', 'Please enter a clear reason (minimum 5 characters).');
  }

  const target = await deps.getTargetAdmin(caller.uid);
  if (!target) {
    throw new AdminRouteError(404, 'NOT_FOUND', 'No administrator seat record exists for this account.');
  }

  const targetRole = (target.role || 'user_admin') as AdminRoleId;
  const targetDepartment = (target.department || 'none') as AdminDepartmentId;

  if (params.actionType === 'revoke') {
    if (String(target.email || caller.email).toLowerCase() === OWNER_BOOTSTRAP_EMAIL) {
      throw new AdminRouteError(
        403,
        'PRIMARY_OWNER_PROTECTED',
        'Primary platform owner account cannot be revoked.'
      );
    }
    if (target.status !== 'active') {
      throw new AdminRouteError(
        409,
        'NOT_ACTIVE',
        `Your administrator role is currently '${target.status}' and cannot request self-revocation.`
      );
    }
  } else {
    if (target.status === 'active') {
      throw new AdminRouteError(409, 'ALREADY_ACTIVE', 'Your administrator role is already active.');
    }
  }

  const duplicatePending = await deps.hasPendingRequestForTargetAction(caller.uid, params.actionType);
  if (duplicatePending) {
    throw new AdminRouteError(
      409,
      'PENDING_REQUEST_EXISTS',
      `You already have a pending ${params.actionType} request awaiting Super Admin Gmail approvals.`
    );
  }

  const policy = await resolveQuorumPolicyForDeps({
    requestOrigin: 'self_service',
    requestedByUid: caller.uid,
    targetUid: caller.uid,
    actionType: params.actionType,
    deps
  });

  if (!policy.canSatisfyPeerQuorum) {
    throw new AdminRouteError(
      412,
      'INSUFFICIENT_PEER_SUPER_ADMINS',
      policy.blockReason || 'No independent Super Admin peers are active to approve this request. Use Break-Glass Emergency Recovery.'
    );
  }

  const nowIso = new Date().toISOString();
  const requestId = `REVREQ_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const reqDoc: AdminRevocationRequestRecord = {
    id: requestId,
    targetUid: caller.uid,
    targetEmail: String(target.email || caller.email),
    targetDisplayName: String(target.displayName || caller.displayName || caller.email),
    targetRole,
    targetDepartment,
    actionType: params.actionType,
    requestOrigin: 'self_service',
    reason: cleanReason,
    requestedByUid: caller.uid,
    requestedByEmail: String(target.email || caller.email),
    requiredApprovals: policy.requiredApprovals,
    activeSuperAdminCountAtCreation: policy.activeSuperAdminCount,
    quorumPolicyNote: policy.policySummary,
    eligibleApproverUids: policy.eligibleApproverUids,
    approvals: [],
    status: 'pending_approvals',
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await deps.saveNewRequest(reqDoc);
  await deps.writeAuditLog({
    actorUid: caller.uid,
    actorEmail: reqDoc.targetEmail,
    actorRole: targetRole,
    actorDepartment: targetDepartment,
    action: params.actionType === 'unrevoke' ? 'SELF_REQUEST_UNREVOKE' : 'SELF_REQUEST_REVOCATION',
    targetType: 'admin_revocation_request',
    targetId: requestId,
    status: 'success',
    afterValue: {
      targetUid: caller.uid,
      targetRole,
      actionType: params.actionType,
      requestOrigin: 'self_service',
      approvalsCount: 0,
      requiredApprovals: policy.requiredApprovals,
      activeSuperAdmins: policy.activeSuperAdminCount
    },
    reason: cleanReason,
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  return { request: reqDoc };
}

export async function approveRevocationRequestWithDeps(
  caller: {
    uid: string;
    email: string;
    displayName: string;
    role: AdminRoleId;
    department: AdminDepartmentId;
    reauthenticated: boolean;
    mfaVerified: boolean;
  },
  params: {
    requestId: string;
    channel?: 'console' | 'gmail_link';
    userAgentSummary?: string;
  },
  deps: RevocationQuorumDeps
): Promise<{ request: AdminRevocationRequestRecord; executed: boolean }> {
  if (caller.role !== 'super_admin') {
    throw new AdminRouteError(403, 'SUPER_ADMIN_ONLY', 'Only active Super Admins may approve role revocations or unrevocations.');
  }
  const callerActive = await deps.isActiveSuperAdmin(caller.uid);
  if (!callerActive) {
    throw new AdminRouteError(403, 'ADMIN_INACTIVE', 'Suspended or revoked administrators cannot approve governance requests.');
  }

  const cleanReqId = String(params.requestId || '').trim();
  if (!cleanReqId) {
    throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'requestId is required.');
  }

  const reqDoc = await deps.getRequestById(cleanReqId);
  if (!reqDoc) {
    throw new AdminRouteError(404, 'NOT_FOUND', 'Approval request not found.');
  }
  if (reqDoc.status !== 'pending_approvals') {
    throw new AdminRouteError(409, 'REQUEST_NOT_PENDING', `Approval request is already '${reqDoc.status}'.`);
  }
  if (reqDoc.requestedByUid === caller.uid) {
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actorDepartment: caller.department,
      action: 'SELF_APPROVAL_BLOCKED',
      targetType: 'admin_revocation_request',
      targetId: cleanReqId,
      status: 'denied',
      reason: 'An administrator cannot approve a request they proposed.',
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new AdminRouteError(403, 'SELF_APPROVAL_FORBIDDEN', 'An administrator cannot approve their own governance proposal.');
  }
  if (reqDoc.targetUid === caller.uid) {
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actorDepartment: caller.department,
      action: 'TARGET_SELF_APPROVAL_BLOCKED',
      targetType: 'admin_revocation_request',
      targetId: cleanReqId,
      status: 'denied',
      reason: 'An administrator cannot approve an action targeting themselves.',
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new AdminRouteError(403, 'TARGET_SELF_APPROVAL_FORBIDDEN', 'An administrator cannot approve a governance action targeting themselves.');
  }

  const existingApprovals = Array.isArray(reqDoc.approvals) ? reqDoc.approvals : [];
  if (existingApprovals.some((a) => a.uid === caller.uid)) {
    throw new AdminRouteError(
      409,
      'ALREADY_APPROVED',
      'Your Super Admin account has already approved this request. Peer Super Admins must approve from their own accounts.'
    );
  }

  const nowIso = new Date().toISOString();
  const channel = params.channel === 'gmail_link' ? 'gmail_link' : 'console';
  const nextApprovals: AdminRevocationApprovalEntry[] = [
    ...existingApprovals,
    {
      uid: caller.uid,
      email: caller.email,
      displayName: caller.displayName,
      approvedAt: nowIso,
      channel,
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified,
      ...(params.userAgentSummary ? { userAgentSummary: params.userAgentSummary.slice(0, 120) } : {})
    }
  ];

  // Verify every unique approver UID is currently an active Super Admin AND distinct from proposer/target
  const uniqueApproverUids = Array.from(new Set(nextApprovals.map((a) => a.uid))).filter(
    (uid) => uid !== reqDoc.requestedByUid && uid !== reqDoc.targetUid
  );
  const activeChecks = await Promise.all(uniqueApproverUids.map((uid) => deps.isActiveSuperAdmin(uid)));
  const verifiedActiveCount = activeChecks.filter(Boolean).length;
  const required = Math.max(1, Number(reqDoc.requiredApprovals || REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS));

  if (verifiedActiveCount >= required) {
    await deps.executeTargetRevocation({
      targetUid: reqDoc.targetUid,
      targetRole: reqDoc.targetRole,
      targetDepartment: reqDoc.targetDepartment,
      actionType: reqDoc.actionType,
      reason: reqDoc.reason,
      requestId: reqDoc.id,
      finalApproverUid: caller.uid
    });
    const patch: Partial<AdminRevocationRequestRecord> = {
      approvals: nextApprovals,
      status: 'executed',
      executedAt: nowIso,
      updatedAt: nowIso
    };
    await deps.updateRequestDoc(reqDoc.id, patch);
    await deps.invalidateSiblingEmailTokens?.(reqDoc.id);
    const updated: AdminRevocationRequestRecord = { ...reqDoc, ...patch };
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actorDepartment: caller.department,
      action: reqDoc.actionType === 'unrevoke' ? 'EXECUTE_QUORUM_UNREVOKE' : 'EXECUTE_QUORUM_REVOCATION',
      targetType: 'admin_user',
      targetId: reqDoc.targetUid,
      status: 'success',
      afterValue: {
        requestId: reqDoc.id,
        actionType: reqDoc.actionType,
        targetRole: reqDoc.targetRole,
        channel,
        approverEmails: nextApprovals.map((a) => a.email)
      },
      reason: reqDoc.reason,
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    return { request: updated, executed: true };
  }

  const patch: Partial<AdminRevocationRequestRecord> = {
    approvals: nextApprovals,
    updatedAt: nowIso
  };
  await deps.updateRequestDoc(reqDoc.id, patch);
  const updated: AdminRevocationRequestRecord = { ...reqDoc, ...patch };
  await deps.writeAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: caller.role,
    actorDepartment: caller.department,
    action: reqDoc.actionType === 'unrevoke' ? 'APPROVE_ADMIN_UNREVOKE' : 'APPROVE_ADMIN_REVOCATION',
    targetType: 'admin_revocation_request',
    targetId: reqDoc.id,
    status: 'success',
    afterValue: {
      approvalsCount: nextApprovals.length,
      requiredApprovals: required,
      targetUid: reqDoc.targetUid,
      channel
    },
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });
  return { request: updated, executed: false };
}

export interface EmailTokenApprovalDeps {
  getEmailTokenRecord: (tokenHash: string) => Promise<{
    tokenHash: string;
    requestId: string;
    recipientUid: string;
    recipientEmail: string;
    usedAt?: string | null;
    expiresAt: string;
  } | null>;
  markEmailTokenUsed: (tokenHash: string, decision: 'approve' | 'reject', usedAt: string) => Promise<void>;
  getSuperAdminProfile: (uid: string) => Promise<{
    uid: string;
    email: string;
    displayName: string;
    role: AdminRoleId;
    department: AdminDepartmentId;
    status: string;
    mfaEnrolled?: boolean;
  } | null>;
  rejectRequestDoc: (params: {
    requestId: string;
    rejectedByUid: string;
    rejectedByEmail: string;
    reason: string;
    nowIso: string;
  }) => Promise<AdminRevocationRequestRecord>;
  quorumDeps: RevocationQuorumDeps;
}

export async function processEmailApprovalActionWithDeps(
  params: {
    requestId: string;
    rawToken: string;
    decision: 'approve' | 'reject';
    signedInCallerEmail?: string | null;
    signedInCallerUid?: string | null;
    reauthenticated?: boolean;
    mfaVerified?: boolean;
    explicitConfirmed?: boolean;
    userAgentSummary?: string;
  },
  deps: EmailTokenApprovalDeps
): Promise<{
  decision: 'approve' | 'reject';
  request: AdminRevocationRequestRecord;
  executed: boolean;
  recipientEmail: string;
  recipientUid: string;
}> {
  const cleanReqId = String(params.requestId || '').trim();
  const cleanToken = String(params.rawToken || '').trim();
  if (!cleanReqId || !/^[A-Za-z0-9_-]{4,128}$/.test(cleanReqId)) {
    throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'Valid requestId is required.');
  }
  if (!cleanToken || !/^[a-fA-F0-9]{32,128}$/.test(cleanToken)) {
    throw new AdminRouteError(400, 'INVALID_TOKEN', 'Invalid or malformed Gmail approval token.');
  }
  if (params.decision !== 'approve' && params.decision !== 'reject') {
    throw new AdminRouteError(400, 'INVALID_DECISION', "decision must be 'approve' or 'reject'.");
  }
  if (params.explicitConfirmed !== true) {
    throw new AdminRouteError(
      400,
      'EXPLICIT_CONFIRMATION_REQUIRED',
      'Explicit human confirmation checkbox and button submit are required before processing this email link.'
    );
  }
  if (params.reauthenticated !== true) {
    throw new AdminRouteError(
      428,
      'REAUTH_REQUIRED',
      'REAUTH_REQUIRED: Complete step-up re-authentication (within 5 minutes) before confirming this email approval.'
    );
  }

  const tokenHash = sha256Hex(cleanToken);
  const tokenRec = await deps.getEmailTokenRecord(tokenHash);
  if (!tokenRec || tokenRec.requestId !== cleanReqId) {
    throw new AdminRouteError(404, 'TOKEN_NOT_FOUND', 'Gmail approval link is invalid or does not match this request.');
  }
  if (tokenRec.usedAt) {
    throw new AdminRouteError(409, 'TOKEN_ALREADY_USED', 'This Gmail approval link has already been used or invalidated.');
  }
  if (new Date(tokenRec.expiresAt).getTime() <= Date.now()) {
    throw new AdminRouteError(410, 'TOKEN_EXPIRED', 'This Gmail approval link has expired (2-hour TTL).');
  }

  if (!params.signedInCallerEmail || !params.signedInCallerEmail.trim()) {
    throw new AdminRouteError(
      401,
      'SUPER_ADMIN_SIGNIN_REQUIRED',
      `Please sign in with your verified Super Admin Google account (${tokenRec.recipientEmail}) before confirming this Gmail approval.`
    );
  }

  if (
    params.signedInCallerEmail.trim().toLowerCase() !== tokenRec.recipientEmail.trim().toLowerCase() ||
    (params.signedInCallerUid && params.signedInCallerUid !== tokenRec.recipientUid)
  ) {
    throw new AdminRouteError(
      403,
      'EMAIL_MISMATCH',
      `You are currently signed in as ${params.signedInCallerEmail}, but this Gmail link is bound strictly to ${tokenRec.recipientEmail}.`
    );
  }

  const superAdmin = await deps.getSuperAdminProfile(tokenRec.recipientUid);
  if (!superAdmin || superAdmin.role !== 'super_admin' || superAdmin.status !== 'active') {
    throw new AdminRouteError(
      403,
      'SUPER_ADMIN_ONLY',
      'The recipient account for this approval link is no longer an active Super Admin.'
    );
  }

  if (superAdmin.mfaEnrolled === true && params.mfaVerified !== true) {
    throw new AdminRouteError(
      403,
      'MFA_REQUIRED',
      'MFA_REQUIRED: Multi-factor authentication is required on your session to approve via email link.'
    );
  }

  const nowIso = new Date().toISOString();
  await deps.markEmailTokenUsed(tokenHash, params.decision, nowIso);

  if (params.decision === 'reject') {
    const updated = await deps.rejectRequestDoc({
      requestId: cleanReqId,
      rejectedByUid: superAdmin.uid,
      rejectedByEmail: superAdmin.email,
      reason: `Rejected via Super Admin Gmail (${superAdmin.email})`,
      nowIso
    });
    await deps.quorumDeps.invalidateSiblingEmailTokens?.(cleanReqId, tokenHash);
    await deps.quorumDeps.writeAuditLog({
      actorUid: superAdmin.uid,
      actorEmail: superAdmin.email,
      actorRole: superAdmin.role,
      actorDepartment: superAdmin.department,
      action: 'REJECT_ADMIN_REVOCATION',
      targetType: 'admin_revocation_request',
      targetId: cleanReqId,
      status: 'success',
      afterValue: { status: 'rejected', channel: 'gmail_link', targetUid: updated.targetUid },
      reason: updated.rejectionReason || 'Rejected via Gmail link',
      reauthenticated: Boolean(params.reauthenticated),
      mfaVerified: Boolean(params.mfaVerified)
    });
    return {
      decision: 'reject',
      request: updated,
      executed: false,
      recipientEmail: superAdmin.email,
      recipientUid: superAdmin.uid
    };
  }

  const outcome = await approveRevocationRequestWithDeps(
    {
      uid: superAdmin.uid,
      email: superAdmin.email,
      displayName: superAdmin.displayName,
      role: superAdmin.role,
      department: superAdmin.department,
      reauthenticated: Boolean(params.reauthenticated),
      mfaVerified: Boolean(params.mfaVerified)
    },
    {
      requestId: cleanReqId,
      channel: 'gmail_link',
      userAgentSummary: params.userAgentSummary
    },
    deps.quorumDeps
  );

  if (outcome.executed) {
    await deps.quorumDeps.invalidateSiblingEmailTokens?.(cleanReqId, tokenHash);
  }

  return {
    decision: 'approve',
    request: outcome.request,
    executed: outcome.executed,
    recipientEmail: superAdmin.email,
    recipientUid: superAdmin.uid
  };
}

// ============================================================================
// PURE TESTABLE GOVERNANCE, FINANCIAL & SUPPORT HELPERS (AREAS 1, 2 & 3)
// ============================================================================

export const DEFAULT_FINANCIAL_LIMITS: FinancialGovernanceLimits = {
  id: 'financialGovernance',
  standardMaxAmount: 10000,
  highValueThreshold: 10000,
  dailyPayoutLimit: 50000,
  requireSeparatePreparerAndApprover: true,
  updatedAt: new Date(0).toISOString()
};

export const DEFAULT_SUPPORT_SLA_CONFIG: SupportSlaConfig = {
  id: 'supportSlaConfig',
  lowHours: 48,
  mediumHours: 24,
  highHours: 4,
  criticalHours: 1,
  autoEscalateDepartment: 'super_admin',
  updatedAt: new Date(0).toISOString()
};

export function computeSlaDeadlineIso(
  createdAtIso: string,
  priority: SupportTicketPriority,
  sla: SupportSlaConfig = DEFAULT_SUPPORT_SLA_CONFIG
): string {
  const baseMs = new Date(createdAtIso || Date.now()).getTime() || Date.now();
  const hours =
    priority === 'critical'
      ? Math.max(1, sla.criticalHours)
      : priority === 'high'
      ? Math.max(1, sla.highHours)
      : priority === 'low'
      ? Math.max(1, sla.lowHours)
      : Math.max(1, sla.mediumHours);
  return new Date(baseMs + hours * 60 * 60 * 1000).toISOString();
}

export interface EmergencyRecoveryDeps {
  getRecoverySecret: () => string;
  getAuthUser: (uid: string) => Promise<{
    uid: string;
    email?: string;
    emailVerified: boolean;
    disabled?: boolean;
    displayName?: string;
    multiFactor?: { enrolledFactors?: Array<{ factorId?: string }> };
  }>;
  listAllSuperAdmins: () => Promise<Array<{ uid: string; email: string; status: string }>>;
  restoreSuperAdminSeat: (uid: string, email: string, displayName: string, mfaEnrolled: boolean) => Promise<void>;
  revokeCompromisedAdminSeat: (uid: string, reason: string) => Promise<void>;
  saveRecoveryEvent: (event: EmergencyRecoveryRecord) => Promise<void>;
  writeAuditLog: (entry: Record<string, any>) => Promise<void>;
}

export async function executeEmergencyRecoveryWithDeps(
  caller: VerifiedCallerContext,
  params: {
    recoverySecret: string;
    reason: string;
    compromisedSuperAdminUids?: string[];
  },
  deps: EmergencyRecoveryDeps
): Promise<{ recoveryEvent: EmergencyRecoveryRecord; requiresTokenRefresh: true }> {
  if (!caller.emailVerified || caller.email !== OWNER_BOOTSTRAP_EMAIL) {
    throw new AdminRouteError(
      403,
      'OWNER_RECOVERY_ONLY',
      `Only verified owner account ${OWNER_BOOTSTRAP_EMAIL} may trigger Break-Glass Super Admin Recovery.`
    );
  }
  if (!caller.reauthenticated) {
    throw new AdminRouteError(
      428,
      'REAUTH_REQUIRED',
      'REAUTH_REQUIRED: Step-up re-authentication within 5 minutes is required for Break-Glass Recovery.'
    );
  }

  const configuredSecret = deps.getRecoverySecret().trim();
  if (!configuredSecret || configuredSecret.length < 12) {
    throw new AdminRouteError(
      503,
      'RECOVERY_SECRET_NOT_CONFIGURED',
      'Server SUPER_ADMIN_RECOVERY_SECRET (12+ characters) is not configured.'
    );
  }
  const supplied = String(params.recoverySecret || '').trim();
  if (!supplied || !safeTimingEqualStrings(supplied, configuredSecret)) {
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'super_admin',
      actorDepartment: 'super_admin',
      action: 'EMERGENCY_SUPER_ADMIN_RECOVERY',
      targetType: 'admin_user',
      targetId: caller.uid,
      status: 'denied',
      reason: 'Invalid SUPER_ADMIN_RECOVERY_SECRET provided.',
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new AdminRouteError(403, 'INVALID_RECOVERY_SECRET', 'Invalid Break-Glass Recovery secret.');
  }

  const cleanReason = String(params.reason || '').trim().slice(0, 300);
  if (cleanReason.length < 8) {
    throw new AdminRouteError(400, 'REASON_REQUIRED', 'A detailed emergency recovery reason (min 8 chars) is required.');
  }

  const authUser = await deps.getAuthUser(caller.uid);
  const enrolledMfa = (authUser.multiFactor?.enrolledFactors?.length || 0) > 0;
  if (enrolledMfa && !caller.mfaVerified) {
    throw new AdminRouteError(403, 'MFA_REQUIRED', 'MFA verification is required for Break-Glass Recovery.');
  }

  const allSuperAdmins = await deps.listAllSuperAdmins();
  const activeBefore = allSuperAdmins.filter((s) => s.status === 'active').length;
  const revokedCompromisedUids: string[] = [];

  for (const targetUid of Array.isArray(params.compromisedSuperAdminUids) ? params.compromisedSuperAdminUids : []) {
    const cleanUid = String(targetUid || '').trim();
    if (!cleanUid || cleanUid === caller.uid) continue;
    if (allSuperAdmins.some((s) => s.uid === cleanUid)) {
      await deps.revokeCompromisedAdminSeat(cleanUid, `Emergency Break-Glass revocation: ${cleanReason}`);
      revokedCompromisedUids.push(cleanUid);
    }
  }

  await deps.restoreSuperAdminSeat(
    caller.uid,
    caller.email,
    authUser.displayName || caller.name || 'Scrap Pay Owner',
    enrolledMfa
  );

  const recoveryId = `REC_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const event: EmergencyRecoveryRecord = {
    id: recoveryId,
    recoveredUid: caller.uid,
    recoveredEmail: caller.email,
    reason: cleanReason,
    revokedCompromisedUids,
    activeSuperAdminsBefore: activeBefore,
    mfaVerified: caller.mfaVerified,
    reauthenticated: caller.reauthenticated,
    createdAt: new Date().toISOString()
  };

  await deps.saveRecoveryEvent(event);
  await deps.writeAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: 'super_admin',
    actorDepartment: 'super_admin',
    action: 'EMERGENCY_SUPER_ADMIN_RECOVERY',
    targetType: 'admin_recovery_event',
    targetId: recoveryId,
    status: 'success',
    afterValue: {
      recoveredUid: caller.uid,
      revokedCompromisedUids,
      activeSuperAdminsBefore: activeBefore
    },
    reason: cleanReason,
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  return { recoveryEvent: event, requiresTokenRefresh: true };
}

export type WithdrawalStageAction = 'prepare' | 'verify' | 'approve' | 'co_approve' | 'mark_paid' | 'reject';

export interface WithdrawalWorkflowDeps {
  getLimits: () => Promise<FinancialGovernanceLimits>;
  getWithdrawal: (withdrawalId: string) => Promise<WithdrawalRequest | null>;
  getTodaySettledOrApprovedTotal: (datePrefix: string) => Promise<number>;
  updateWithdrawal: (withdrawalId: string, patch: Partial<WithdrawalRequest>) => Promise<void>;
  refundRejectedWithdrawal: (params: {
    withdrawal: WithdrawalRequest;
    reason: string;
    adminUid: string;
    adminEmail: string;
    nowIso: string;
  }) => Promise<void>;
  notifyUser?: (params: {
    recipientUid: string;
    title: string;
    body: string;
    withdrawalId: string;
    type: string;
  }) => Promise<void>;
  writeAuditLog: (entry: Record<string, any>) => Promise<void>;
}

export async function processWithdrawalStageWithDeps(
  caller: {
    uid: string;
    email: string;
    role: AdminRoleId;
    department: AdminDepartmentId;
    permissions: AdminPermission[];
    reauthenticated: boolean;
    mfaVerified: boolean;
  },
  params: {
    withdrawalId: string;
    action: WithdrawalStageAction;
    payoutReference?: string;
    reason?: string;
  },
  deps: WithdrawalWorkflowDeps
): Promise<{ withdrawal: WithdrawalRequest; action: WithdrawalStageAction }> {
  const cleanId = String(params.withdrawalId || '').trim();
  if (!cleanId) {
    throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'withdrawalId is required.');
  }

  const requiredPermMap: Record<WithdrawalStageAction, AdminPermission> = {
    prepare: 'finance:prepare_payouts',
    verify: 'finance:verify_payouts',
    approve: 'finance:approve_withdrawals',
    co_approve: 'admin:authorize_exceptional',
    mark_paid: 'finance:record_payouts',
    reject: 'finance:approve_withdrawals'
  };
  const neededPerm = requiredPermMap[params.action];
  if (!neededPerm) {
    throw new AdminRouteError(400, 'INVALID_ACTION', 'Unsupported withdrawal action.');
  }
  const hasPerm = caller.role === 'super_admin' || caller.permissions.includes(neededPerm);
  if (!hasPerm) {
    throw new AdminRouteError(403, 'FORBIDDEN', `Missing required financial permission: ${neededPerm}`);
  }
  if (params.action === 'co_approve' && caller.role !== 'super_admin') {
    throw new AdminRouteError(403, 'SUPER_ADMIN_ONLY', 'High-value payout co-approval requires an active Super Admin.');
  }

  const [limits, w] = await Promise.all([deps.getLimits(), deps.getWithdrawal(cleanId)]);
  if (!w) {
    throw new AdminRouteError(404, 'NOT_FOUND', 'Withdrawal request not found.');
  }
  const nowIso = new Date().toISOString();
  const amount = Number(w.amount || 0);
  const highValue = amount >= limits.highValueThreshold || amount > limits.standardMaxAmount;

  let nextPatch: Partial<WithdrawalRequest> = {};

  if (params.action === 'prepare') {
    if (w.status !== 'pending_admin_review') {
      throw new AdminRouteError(409, 'INVALID_STATE', `Cannot prepare withdrawal in status '${w.status}'.`);
    }
    nextPatch = {
      status: 'prepared',
      preparedByUid: caller.uid,
      preparedByEmail: caller.email,
      preparedAt: nowIso,
      requiresSuperAdminCoApproval: highValue,
      dutiesSeparationEnforced: limits.requireSeparatePreparerAndApprover,
      updatedAt: nowIso
    };
  } else if (params.action === 'verify') {
    if (w.status !== 'prepared') {
      throw new AdminRouteError(409, 'INVALID_STATE', `Withdrawal must be prepared first (current: '${w.status}').`);
    }
    nextPatch = {
      status: 'verified',
      verifiedByUid: caller.uid,
      verifiedByEmail: caller.email,
      verifiedAt: nowIso,
      requiresSuperAdminCoApproval: highValue,
      updatedAt: nowIso
    };
  } else if (params.action === 'approve') {
    if (w.status !== 'verified' && w.status !== 'pending_admin_review') {
      throw new AdminRouteError(409, 'INVALID_STATE', `Withdrawal must be verified before approval (current: '${w.status}').`);
    }
    if (limits.requireSeparatePreparerAndApprover && w.preparedByUid && w.preparedByUid === caller.uid && caller.role !== 'super_admin') {
      throw new AdminRouteError(
        403,
        'SEPARATION_OF_DUTIES_VIOLATION',
        'Duty separation enforced: the preparer cannot be the sole final approver of this payout.'
      );
    }
    const todayPrefix = nowIso.slice(0, 10);
    const todayTotal = await deps.getTodaySettledOrApprovedTotal(todayPrefix);
    if (todayTotal + amount > limits.dailyPayoutLimit) {
      throw new AdminRouteError(
        409,
        'DAILY_PAYOUT_LIMIT_EXCEEDED',
        `Daily payout cap of ₹${limits.dailyPayoutLimit} would be exceeded (current today: ₹${todayTotal}).`
      );
    }
    const nextStatus: WithdrawalStatus = highValue ? 'awaiting_super_admin_co_approval' : 'approved';
    nextPatch = {
      status: nextStatus,
      reviewedByAdminUid: caller.uid,
      reviewedByAdminEmail: caller.email,
      reviewedAt: nowIso,
      requiresSuperAdminCoApproval: highValue,
      updatedAt: nowIso
    };
  } else if (params.action === 'co_approve') {
    if (w.status !== 'awaiting_super_admin_co_approval') {
      throw new AdminRouteError(409, 'INVALID_STATE', `Withdrawal is not awaiting Super Admin co-approval (current: '${w.status}').`);
    }
    if (w.reviewedByAdminUid === caller.uid && w.preparedByUid === caller.uid) {
      throw new AdminRouteError(
        403,
        'SEPARATION_OF_DUTIES_VIOLATION',
        'Co-approving Super Admin must be independent when the same admin already prepared and approved this payout.'
      );
    }
    nextPatch = {
      status: 'approved',
      coApprovedBySuperAdminUid: caller.uid,
      coApprovedBySuperAdminEmail: caller.email,
      coApprovedAt: nowIso,
      updatedAt: nowIso
    };
  } else if (params.action === 'mark_paid') {
    if (w.status !== 'approved') {
      throw new AdminRouteError(409, 'INVALID_STATE', `Withdrawal must be fully approved (including Super Admin co-approval if high-value) before payment.`);
    }
    const cleanUtr = String(params.payoutReference || '').trim().slice(0, 128);
    if (cleanUtr.length < 4) {
      throw new AdminRouteError(400, 'UTR_REQUIRED', 'A valid bank UTR / IMPS / NEFT transfer reference (min 4 chars) is required.');
    }
    nextPatch = {
      status: 'paid',
      payoutReference: cleanUtr,
      paidByAdminUid: caller.uid,
      paidByAdminEmail: caller.email,
      paidAt: nowIso,
      updatedAt: nowIso
    };
  } else if (params.action === 'reject') {
    if (w.status === 'paid' || w.status === 'rejected') {
      throw new AdminRouteError(409, 'IMMUTABLE_FINAL_STATE', `Completed/settled withdrawal ('${w.status}') cannot be modified or deleted.`);
    }
    const cleanReason = String(params.reason || '').trim().slice(0, 500);
    if (cleanReason.length < 3) {
      throw new AdminRouteError(400, 'REASON_REQUIRED', 'Mandatory rejection reason (min 3 chars) is required.');
    }
    await deps.refundRejectedWithdrawal({
      withdrawal: w,
      reason: cleanReason,
      adminUid: caller.uid,
      adminEmail: caller.email,
      nowIso
    });
    nextPatch = {
      status: 'rejected',
      rejectionReason: cleanReason,
      reviewedByAdminUid: caller.uid,
      reviewedByAdminEmail: caller.email,
      reviewedAt: nowIso,
      updatedAt: nowIso
    };
  }

  await deps.updateWithdrawal(cleanId, nextPatch);
  const updated: WithdrawalRequest = { ...w, ...nextPatch };

  await deps.writeAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: caller.role,
    actorDepartment: caller.department,
    action: `WITHDRAWAL_${params.action.toUpperCase()}`,
    targetType: 'withdrawal',
    targetId: cleanId,
    status: 'success',
    beforeValue: { status: w.status, amount },
    afterValue: { status: updated.status, amount, payoutReference: updated.payoutReference || null },
    reason: params.reason || '',
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  if (deps.notifyUser && (updated.status === 'approved' || updated.status === 'paid' || updated.status === 'rejected')) {
    const title =
      updated.status === 'paid'
        ? 'Withdrawal Paid to Bank'
        : updated.status === 'rejected'
        ? 'Withdrawal Rejected — Balance Restored'
        : 'Withdrawal Approved';
    const body =
      updated.status === 'paid'
        ? `₹${amount} paid to ${w.maskedAccountNumber} (UTR: ${updated.payoutReference}).`
        : updated.status === 'rejected'
        ? `Withdrawal #${cleanId} (₹${amount}) rejected: ${updated.rejectionReason}. Funds returned to wallet.`
        : `Withdrawal #${cleanId} (₹${amount}) approved and queued for settlement.`;
    await deps.notifyUser({
      recipientUid: w.customerUid,
      title,
      body,
      withdrawalId: cleanId,
      type: `withdrawal_${updated.status}`
    });
  }

  return { withdrawal: updated, action: params.action };
}

export async function createLedgerAdjustmentWithDeps(
  caller: {
    uid: string;
    email: string;
    role: AdminRoleId;
    department: AdminDepartmentId;
    reauthenticated: boolean;
    mfaVerified: boolean;
  },
  params: {
    userId: string;
    entryKind: 'reversal' | 'adjustment';
    direction: 'credit' | 'debit';
    amount: number;
    referenceTransactionId: string;
    reason: string;
  },
  deps: {
    getOriginalTransaction: (userId: string, txId: string) => Promise<WalletLedgerTransaction | null>;
    applyAppendOnlyAdjustment: (p: {
      userId: string;
      txDoc: WalletLedgerTransaction;
      signedDelta: number;
    }) => Promise<{ newBalance: number }>;
    writeAuditLog: (entry: Record<string, any>) => Promise<void>;
  }
): Promise<{ transaction: WalletLedgerTransaction; newBalance: number }> {
  if (caller.role !== 'super_admin') {
    throw new AdminRouteError(
      403,
      'SUPER_ADMIN_CO_AUTH_REQUIRED',
      'Exceptional ledger reversals and manual adjustments require Super Admin authorization.'
    );
  }
  const cleanUid = String(params.userId || '').trim();
  const cleanRefTxId = String(params.referenceTransactionId || '').trim();
  const cleanReason = String(params.reason || '').trim().slice(0, 350);
  const amount = Math.round(Number(params.amount || 0) * 100) / 100;

  if (!cleanUid || !cleanRefTxId) {
    throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'userId and original referenceTransactionId are required.');
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
    throw new AdminRouteError(400, 'INVALID_AMOUNT', 'Adjustment amount must be > 0 and <= 1000000.');
  }
  if (cleanReason.length < 6) {
    throw new AdminRouteError(400, 'REASON_REQUIRED', 'Detailed reason (min 6 chars) is required for append-only reversal/adjustment.');
  }

  const orig = await deps.getOriginalTransaction(cleanUid, cleanRefTxId);
  if (!orig) {
    throw new AdminRouteError(
      404,
      'ORIGINAL_TX_NOT_FOUND',
      `Original transaction '${cleanRefTxId}' not found for user '${cleanUid}'. Completed entries are corrected strictly via referenced append-only reversals.`
    );
  }

  const nowIso = new Date().toISOString();
  const prefix = params.entryKind === 'reversal' ? 'REV' : 'ADJ';
  const uniqueTxId = `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const txDoc: WalletLedgerTransaction = {
    id: uniqueTxId,
    uniqueTxId,
    userId: cleanUid,
    type: params.direction,
    category: params.entryKind === 'reversal' ? 'ledger_reversal' : 'manual_adjustment',
    referenceTransactionId: cleanRefTxId,
    createdByUid: caller.uid,
    coApprovedByUid: caller.uid,
    reason: cleanReason,
    immutable: true,
    amount,
    title:
      params.entryKind === 'reversal'
        ? `Ledger Reversal for ${cleanRefTxId}`
        : `Authorized Financial Adjustment (${cleanRefTxId})`,
    subtitle: `${cleanReason} · Ref Tx: ${cleanRefTxId}`,
    date: nowIso.slice(0, 10),
    createdAt: nowIso
  };

  const signedDelta = params.direction === 'credit' ? amount : -amount;
  const { newBalance } = await deps.applyAppendOnlyAdjustment({
    userId: cleanUid,
    txDoc,
    signedDelta
  });

  await deps.writeAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: caller.role,
    actorDepartment: caller.department,
    action: params.entryKind === 'reversal' ? 'APPEND_LEDGER_REVERSAL' : 'APPEND_LEDGER_ADJUSTMENT',
    targetType: 'wallet_transaction',
    targetId: uniqueTxId,
    status: 'success',
    afterValue: {
      userId: cleanUid,
      referenceTransactionId: cleanRefTxId,
      direction: params.direction,
      amount,
      newBalance
    },
    reason: cleanReason,
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  return { transaction: txDoc, newBalance };
}

export function computeDailyReconciliationSummary(params: {
  dateKey: string;
  transactions: WalletLedgerTransaction[];
  withdrawals: WithdrawalRequest[];
  reconciledByUid: string;
  reconciledByEmail: string;
}): DailyReconciliationRecord {
  const dayTxs = params.transactions.filter((t) => String(t.createdAt || '').startsWith(params.dateKey));
  const dayWithdrawals = params.withdrawals.filter((w) => String(w.requestedAt || w.paidAt || '').startsWith(params.dateKey));

  let creditsTotal = 0;
  let refundsTotal = 0;
  let adjustmentsTotal = 0;
  let withdrawalReservesTotal = 0;

  for (const tx of dayTxs) {
    const amt = Number(tx.amount || 0);
    if (tx.category === 'withdrawal_refund') {
      refundsTotal += amt;
    } else if (tx.category === 'ledger_reversal' || tx.category === 'manual_adjustment') {
      adjustmentsTotal += tx.type === 'credit' ? amt : -amt;
    } else if (tx.category === 'withdrawal_reserve') {
      withdrawalReservesTotal += amt;
    } else if (tx.type === 'credit') {
      creditsTotal += amt;
    }
  }

  let withdrawalsRequestedTotal = 0;
  let withdrawalsPaidTotal = 0;
  let paidMissingUtr = 0;

  for (const w of dayWithdrawals) {
    const amt = Number(w.amount || 0);
    withdrawalsRequestedTotal += amt;
    if (w.status === 'paid') {
      withdrawalsPaidTotal += amt;
      if (!w.payoutReference || String(w.payoutReference).trim().length < 4) {
        paidMissingUtr += 1;
      }
    }
  }

  const netDelta = Math.round((creditsTotal + refundsTotal + adjustmentsTotal - withdrawalReservesTotal) * 100) / 100;
  const mismatchFlag = paidMissingUtr > 0;
  const createdAt = new Date().toISOString();

  return {
    id: `RECON_${params.dateKey}`,
    dateKey: params.dateKey,
    creditsTotal: Math.round(creditsTotal * 100) / 100,
    withdrawalsRequestedTotal: Math.round(withdrawalsRequestedTotal * 100) / 100,
    withdrawalsPaidTotal: Math.round(withdrawalsPaidTotal * 100) / 100,
    refundsTotal: Math.round(refundsTotal * 100) / 100,
    adjustmentsTotal: Math.round(adjustmentsTotal * 100) / 100,
    netDelta,
    transactionCount: dayTxs.length,
    withdrawalCount: dayWithdrawals.length,
    status: mismatchFlag ? 'discrepancy_flagged' : 'balanced',
    ...(mismatchFlag
      ? { discrepancyNotes: `${paidMissingUtr} paid withdrawal(s) are missing bank UTR references.` }
      : {}),
    reconciledByUid: params.reconciledByUid,
    reconciledByEmail: params.reconciledByEmail,
    createdAt
  };
}

export async function escalateOrUpdateSupportTicketWithDeps(
  caller: {
    uid: string;
    email: string;
    role: AdminRoleId;
    department: AdminDepartmentId;
  },
  params: {
    ticketId: string;
    status?: SupportTicketStatus;
    priority?: SupportTicketPriority;
    assignedAdminUid?: string;
    assignedAdminEmail?: string;
    escalateToDepartment?: SupportTicketDepartment;
    note?: string;
  },
  deps: {
    getTicket: (ticketId: string) => Promise<SupportTicketRecord | null>;
    updateTicket: (ticketId: string, patch: Partial<SupportTicketRecord>) => Promise<void>;
    writeAuditLog: (entry: Record<string, any>) => Promise<void>;
  }
): Promise<SupportTicketRecord> {
  const existing = await deps.getTicket(params.ticketId);
  if (!existing) {
    throw new AdminRouteError(404, 'NOT_FOUND', 'Support ticket not found.');
  }

  const isDeptScopedAdmin = caller.role === 'picker_admin' || caller.role === 'financial_admin';
  if (isDeptScopedAdmin) {
    const requiredDept: SupportTicketDepartment = caller.role === 'picker_admin' ? 'pickers' : 'finance';
    const hasAccess =
      existing.assignedDepartment === requiredDept || existing.escalatedToDepartment === requiredDept;
    if (!hasAccess) {
      throw new AdminRouteError(
        403,
        'TICKET_OUT_OF_DEPARTMENT_SCOPE',
        `Department admin '${caller.role}' may only act on tickets assigned or escalated to '${requiredDept}'.`
      );
    }
  }

  const nowIso = new Date().toISOString();
  const nextStatus: SupportTicketStatus = params.escalateToDepartment
    ? 'escalated'
    : params.status || existing.status;

  const historyEntry = {
    status: nextStatus,
    changedByUid: caller.uid,
    changedByEmail: caller.email,
    changedByRole: caller.role,
    note: String(params.note || `Updated to ${nextStatus}`).slice(0, 400),
    ...(params.escalateToDepartment ? { escalatedToDepartment: params.escalateToDepartment } : {}),
    timestamp: nowIso
  };

  const patch: Partial<SupportTicketRecord> = {
    status: nextStatus,
    ...(params.priority ? { priority: params.priority } : {}),
    ...(params.assignedAdminUid ? { assignedAdminUid: params.assignedAdminUid, assignedAdminEmail: params.assignedAdminEmail || '' } : {}),
    ...(params.escalateToDepartment
      ? {
          escalatedToDepartment: params.escalateToDepartment,
          assignedDepartment: params.escalateToDepartment,
          escalationReason: String(params.note || 'Escalated for specialized department review').slice(0, 400),
          escalatedByUid: caller.uid,
          escalatedAt: nowIso
        }
      : {}),
    ...(params.note ? { resolutionNotes: String(params.note).slice(0, 500) } : {}),
    ...(nextStatus === 'resolved' && !existing.resolvedAt ? { resolvedAt: nowIso } : {}),
    ...(nextStatus === 'closed' && !existing.closedAt ? { closedAt: nowIso } : {}),
    resolutionHistory: [...(Array.isArray(existing.resolutionHistory) ? existing.resolutionHistory : []), historyEntry],
    updatedAt: nowIso
  };

  await deps.updateTicket(params.ticketId, patch);
  await deps.writeAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: caller.role,
    actorDepartment: caller.department,
    action: params.escalateToDepartment ? 'ESCALATE_SUPPORT_TICKET' : 'UPDATE_SUPPORT_TICKET',
    targetType: 'support_ticket',
    targetId: params.ticketId,
    status: 'success',
    beforeValue: { status: existing.status, priority: existing.priority },
    afterValue: {
      status: nextStatus,
      priority: patch.priority || existing.priority,
      escalatedToDepartment: patch.escalatedToDepartment || existing.escalatedToDepartment || null
    },
    reason: historyEntry.note
  });

  return { ...existing, ...patch };
}

export async function autoEscalateOverdueTicketsWithDeps(
  caller: {
    uid: string;
    email: string;
    role: AdminRoleId;
    department: AdminDepartmentId;
  },
  deps: {
    getSlaConfig: () => Promise<SupportSlaConfig>;
    listOpenTickets: () => Promise<SupportTicketRecord[]>;
    updateTicket: (ticketId: string, patch: Partial<SupportTicketRecord>) => Promise<void>;
    writeAuditLog: (entry: Record<string, any>) => Promise<void>;
  }
): Promise<{ escalatedTicketIds: string[] }> {
  const [sla, openTickets] = await Promise.all([deps.getSlaConfig(), deps.listOpenTickets()]);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const escalatedTicketIds: string[] = [];

  for (const t of openTickets) {
    if (t.status === 'resolved' || t.status === 'closed' || t.status === 'escalated') continue;
    const deadlineIso = t.responseDeadlineAt || computeSlaDeadlineIso(t.createdAt, t.priority || 'medium', sla);
    if (new Date(deadlineIso).getTime() <= nowMs) {
      const targetDept: SupportTicketDepartment =
        t.category === 'payment_dispute'
          ? 'finance'
          : t.category === 'pickup_issue' || t.category === 'dispute_inquiry'
          ? 'pickers'
          : sla.autoEscalateDepartment || 'super_admin';
      const entry = {
        status: 'escalated' as SupportTicketStatus,
        changedByUid: caller.uid,
        changedByEmail: caller.email,
        changedByRole: caller.role,
        escalatedToDepartment: targetDept,
        note: `Automatic SLA overdue escalation (${t.priority || 'medium'} deadline ${deadlineIso} breached).`,
        timestamp: nowIso
      };
      await deps.updateTicket(t.id, {
        status: 'escalated',
        slaBreached: true,
        autoEscalated: true,
        escalatedToDepartment: targetDept,
        assignedDepartment: targetDept,
        escalatedAt: nowIso,
        escalationReason: entry.note,
        responseDeadlineAt: deadlineIso,
        resolutionHistory: [...(Array.isArray(t.resolutionHistory) ? t.resolutionHistory : []), entry],
        updatedAt: nowIso
      });
      escalatedTicketIds.push(t.id);
    }
  }

  if (escalatedTicketIds.length > 0) {
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actorDepartment: caller.department,
      action: 'AUTO_ESCALATE_OVERDUE_TICKETS',
      targetType: 'support_ticket_batch',
      targetId: `${escalatedTicketIds.length}_tickets`,
      status: 'success',
      afterValue: { escalatedTicketIds }
    });
  }

  return { escalatedTicketIds };
}

export const DEFAULT_CUSTOMER_RATE_MAP: Record<ScrapInspectionCategory, number> = {
  Iron: 32,
  Paper: 15,
  Cardboard: 14,
  Plastic: 24,
  'HDPE Plastic': 20,
  Copper: 510,
  Brass: 375,
  Aluminium: 125,
  Steel: 38,
  Other: 18,
  Battery: 98,
  'E-waste': 95,
  'Air Conditioner': 3800,
  Refrigerator: 1150,
  'Ceiling Fan': 230,
  'Microwave Oven': 360,
  'Two-Wheeler Scrap': 2900
};

export const DEFAULT_PICKER_RATE_MAP: Record<ScrapInspectionCategory, number> = {
  Iron: 30,
  Paper: 13,
  Cardboard: 12,
  Plastic: 22,
  'HDPE Plastic': 18,
  Copper: 490,
  Brass: 355,
  Aluminium: 118,
  Steel: 35,
  Other: 16,
  Battery: 92,
  'E-waste': 90,
  'Air Conditioner': 3650,
  Refrigerator: 1080,
  'Ceiling Fan': 215,
  'Microwave Oven': 335,
  'Two-Wheeler Scrap': 2750
};

export function buildDualScrapRateDocId(audience: ScrapRateAudience, category: ScrapInspectionCategory): string {
  const slug = category.toLowerCase().replace(/[^a-z0-9]/g, '_');
  return `${audience}_${slug}`;
}

export interface ScrapRateGovernanceDeps {
  getCurrentRateDoc: (docId: string, category: ScrapInspectionCategory, audience: ScrapRateAudience) => Promise<{
    pricePerKg: number;
    active: boolean;
  }>;
  saveRateChangeRequest: (reqDoc: ScrapRateChangeRequest) => Promise<void>;
  getRateChangeRequest: (requestId: string) => Promise<ScrapRateChangeRequest | null>;
  applyApprovedRateAndCloseRequest: (params: {
    requestId: string;
    rateDocId: string;
    audience: ScrapRateAudience;
    category: ScrapInspectionCategory;
    pricePerKg: number;
    active: boolean;
    approverUid: string;
    approverEmail: string;
    approverDisplayName: string;
    reviewNote: string;
    nowIso: string;
    approvalEntry: { uid: string; email: string; displayName: string; approvedAt: string };
  }) => Promise<ScrapRateChangeRequest>;
  rejectRateChangeRequest: (params: {
    requestId: string;
    reviewerUid: string;
    reviewerEmail: string;
    reviewNote: string;
    nowIso: string;
  }) => Promise<ScrapRateChangeRequest>;
  writeAuditLog: (entry: Record<string, any>) => Promise<void>;
}

export async function proposeScrapRateChangeWithDeps(
  caller: {
    uid: string;
    email: string;
    displayName: string;
    role: AdminRoleId;
    department: AdminDepartmentId;
    permissions?: AdminPermission[];
    reauthenticated: boolean;
    mfaVerified: boolean;
  },
  params: {
    audience: ScrapRateAudience;
    category: ScrapInspectionCategory;
    proposedPricePerKg: number;
    proposedActive?: boolean;
    reason?: string;
  },
  deps: ScrapRateGovernanceDeps
): Promise<{ request: ScrapRateChangeRequest }> {
  const canPropose =
    caller.role === 'super_admin' ||
    caller.role === 'financial_admin' ||
    (Array.isArray(caller.permissions) && caller.permissions.includes('finance:manage_rates'));
  if (!canPropose) {
    throw new AdminRouteError(
      403,
      'FORBIDDEN',
      'Only Financial Department Admins or Super Admins may propose scrap rate changes.'
    );
  }

  const audience = params.audience;
  if (audience !== 'customer' && audience !== 'picker') {
    throw new AdminRouteError(400, 'INVALID_AUDIENCE', "audience must be 'customer' or 'picker'.");
  }

  const category = params.category;
  if (!SCRAP_INSPECTION_CATEGORIES.includes(category)) {
    throw new AdminRouteError(400, 'INVALID_CATEGORY', 'Invalid scrap inspection category.');
  }

  const price = Number(params.proposedPricePerKg);
  if (!Number.isFinite(price) || price <= 0 || price > 100000) {
    throw new AdminRouteError(400, 'INVALID_PRICE', 'proposedPricePerKg must be greater than 0 and <= 100000.');
  }

  const proposedActive = typeof params.proposedActive === 'boolean' ? params.proposedActive : true;
  const cleanReason =
    String(params.reason || '').trim().slice(0, 300) ||
    `${audience === 'customer' ? 'Customer' : 'Picker Boy'} ${category} rate adjustment`;

  const rateDocId = buildDualScrapRateDocId(audience, category);
  const current = await deps.getCurrentRateDoc(rateDocId, category, audience);
  const nowIso = new Date().toISOString();
  const requestId = `RATEREQ_${audience.toUpperCase()}_${Date.now()}_${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;

  const reqDoc: ScrapRateChangeRequest = {
    id: requestId,
    audience,
    category,
    rateDocId,
    currentPricePerKg: current.pricePerKg,
    currentActive: current.active,
    proposedPricePerKg: Math.round(price * 100) / 100,
    proposedActive,
    reason: cleanReason,
    requestedByUid: caller.uid,
    requestedByEmail: caller.email,
    requestedByDisplayName: caller.displayName,
    requestedByRole: caller.role,
    requiredSuperAdminApprovals: 1,
    approvals: [],
    status: 'pending_super_admin',
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await deps.saveRateChangeRequest(reqDoc);
  await deps.writeAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: caller.role,
    actorDepartment: caller.department,
    action: 'PROPOSE_SCRAP_RATE_CHANGE',
    targetType: 'scrap_rate_change_request',
    targetId: requestId,
    status: 'success',
    beforeValue: { audience, category, pricePerKg: current.pricePerKg, active: current.active },
    afterValue: {
      audience,
      category,
      proposedPricePerKg: reqDoc.proposedPricePerKg,
      proposedActive,
      status: 'pending_super_admin'
    },
    reason: cleanReason,
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  return { request: reqDoc };
}

export async function reviewScrapRateChangeWithDeps(
  caller: {
    uid: string;
    email: string;
    displayName: string;
    role: AdminRoleId;
    department: AdminDepartmentId;
    reauthenticated: boolean;
    mfaVerified: boolean;
  },
  params: {
    requestId: string;
    decision: 'approved' | 'rejected';
    reviewNote?: string;
  },
  deps: ScrapRateGovernanceDeps
): Promise<{ request: ScrapRateChangeRequest; published: boolean }> {
  if (caller.role !== 'super_admin') {
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actorDepartment: caller.department,
      action: 'REVIEW_SCRAP_RATE_CHANGE',
      targetType: 'scrap_rate_change_request',
      targetId: String(params.requestId || 'unknown'),
      status: 'denied',
      reason: `Requires super_admin (>= 1 Super Admin approval); caller role is '${caller.role}'.`,
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new AdminRouteError(
      403,
      'SUPER_ADMIN_ONLY',
      'At least 1 active Super Admin approval is required before changing live scrap rates.'
    );
  }

  const cleanId = String(params.requestId || '').trim();
  if (!cleanId || !/^[A-Za-z0-9_-]{4,128}$/.test(cleanId)) {
    throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'Valid requestId is required.');
  }
  if (params.decision !== 'approved' && params.decision !== 'rejected') {
    throw new AdminRouteError(400, 'INVALID_DECISION', "decision must be 'approved' or 'rejected'.");
  }

  const existing = await deps.getRateChangeRequest(cleanId);
  if (!existing) {
    throw new AdminRouteError(404, 'NOT_FOUND', 'Scrap rate change request not found.');
  }
  if (existing.status !== 'pending_super_admin') {
    throw new AdminRouteError(
      409,
      'REQUEST_NOT_PENDING',
      `Scrap rate change request has already been ${existing.status}.`
    );
  }

  const nowIso = new Date().toISOString();
  const cleanNote = String(params.reviewNote || '').trim().slice(0, 300);

  if (params.decision === 'rejected') {
    const rejected = await deps.rejectRateChangeRequest({
      requestId: cleanId,
      reviewerUid: caller.uid,
      reviewerEmail: caller.email,
      reviewNote: cleanNote || `Rejected by Super Admin (${caller.email})`,
      nowIso
    });
    await deps.writeAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actorDepartment: caller.department,
      action: 'REJECT_SCRAP_RATE_CHANGE',
      targetType: 'scrap_rate_change_request',
      targetId: cleanId,
      status: 'success',
      afterValue: {
        audience: existing.audience,
        category: existing.category,
        status: 'rejected'
      },
      reason: cleanNote,
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    return { request: rejected, published: false };
  }

  const updatedReq = await deps.applyApprovedRateAndCloseRequest({
    requestId: cleanId,
    rateDocId: existing.rateDocId,
    audience: existing.audience,
    category: existing.category,
    pricePerKg: existing.proposedPricePerKg,
    active: existing.proposedActive,
    approverUid: caller.uid,
    approverEmail: caller.email,
    approverDisplayName: caller.displayName,
    reviewNote: cleanNote || `Approved by Super Admin (${caller.email})`,
    nowIso,
    approvalEntry: {
      uid: caller.uid,
      email: caller.email,
      displayName: caller.displayName,
      approvedAt: nowIso
    }
  });

  await deps.writeAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: caller.role,
    actorDepartment: caller.department,
    action: 'APPROVE_SCRAP_RATE_CHANGE',
    targetType: 'scrap_rate',
    targetId: existing.rateDocId,
    status: 'success',
    beforeValue: {
      audience: existing.audience,
      category: existing.category,
      pricePerKg: existing.currentPricePerKg,
      active: existing.currentActive
    },
    afterValue: {
      audience: existing.audience,
      category: existing.category,
      pricePerKg: existing.proposedPricePerKg,
      active: existing.proposedActive,
      requestId: cleanId,
      approvedBySuperAdminEmail: caller.email
    },
    reason: cleanNote || existing.reason,
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  return { request: updatedReq, published: true };
}

function handleRouteError(res: Response, err: unknown, fallbackCode: string, fallbackMsg: string) {
  if (err instanceof AdminRouteError) {
    return res.status(err.statusCode).json({
      ok: false,
      code: err.code,
      error: err.message,
      reason: err.message,
      diagnostic: err.diagnostic
    });
  }
  if (isServiceUsageQuotaError(err)) {
    return res.status(503).json({
      ok: false,
      code: 'FIREBASE_SERVICE_USAGE_IAM_REQUIRED',
      error:
        'Firebase Auth Admin requires Service Usage Consumer permission on scrappay-de66e.',
      reason:
        'In Google Cloud Console -> IAM for scrappay-de66e, add role "Service Usage Consumer" (roles/serviceusage.serviceUsageConsumer) alongside "Cloud Datastore User" and "Firebase Authentication Admin" to the preview service account.',
      diagnostic: 'FIREBASE_SERVICE_USAGE_IAM_REQUIRED'
    });
  }
  if (isPermissionOrIamError(err)) {
    return res.status(503).json({
      ok: false,
      code: 'FIREBASE_ADMIN_IAM_REQUIRED',
      error:
        'Firebase Admin SDK lacks Cloud Firestore or Firebase Auth IAM permissions on scrappay-de66e.',
      reason:
        'Server cannot read/write /adminUsers or set custom claims until Cloud IAM permissions (roles/datastore.user, roles/firebaseauth.admin, and roles/serviceusage.serviceUsageConsumer) are granted on scrappay-de66e.',
      diagnostic: 'FIREBASE_ADMIN_IAM_REQUIRED'
    });
  }
  const message = err instanceof Error ? err.message : fallbackMsg;
  return res.status(500).json({
    ok: false,
    code: fallbackCode,
    error: message || fallbackMsg,
    reason: message || fallbackMsg
  });
}

async function verifyBearerCaller(
  req: Request,
  options: { requireEmailVerified?: boolean; requireRecentAuthSeconds?: number } = {}
): Promise<VerifiedCallerContext> {
  const { auth } = ensureAdminSdk();
  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    throw new AdminRouteError(401, 'UNAUTHENTICATED', 'Authorization Bearer ID token is required.');
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    throw new AdminRouteError(401, 'UNAUTHENTICATED', 'Empty Firebase ID token.');
  }

  let decoded: DecodedIdToken & Record<string, any>;
  try {
    decoded = (await auth.verifyIdToken(idToken, true)) as DecodedIdToken & Record<string, any>;
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'auth/id-token-revoked') {
      throw new AdminRouteError(
        401,
        'SESSION_REVOKED',
        'SESSION_REVOKED: Your administrator session has been revoked. Please sign in again.'
      );
    }
    if (code === 'auth/insufficient-permission' || isPermissionOrIamError(err)) {
      // Fallback to stateless JWT signature/expiry verification; downstream Firestore/Auth will report IAM diagnostic cleanly
      try {
        decoded = (await auth.verifyIdToken(idToken, false)) as DecodedIdToken & Record<string, any>;
      } catch (innerErr: any) {
        throw new AdminRouteError(
          401,
          'INVALID_ID_TOKEN',
          innerErr?.message || 'Invalid or expired Firebase ID token.'
        );
      }
    } else if (code === 'auth/id-token-expired') {
      throw new AdminRouteError(401, 'TOKEN_EXPIRED', 'Firebase ID token expired. Refreshing session...');
    } else {
      throw new AdminRouteError(401, 'INVALID_ID_TOKEN', 'Invalid or expired Firebase ID token.');
    }
  }

  const emailVerified = decoded.email_verified === true;
  if (options.requireEmailVerified !== false && !emailVerified) {
    throw new AdminRouteError(
      403,
      'EMAIL_NOT_VERIFIED',
      'Verified email address is required for administrator access.'
    );
  }

  const authTime = Number(decoded.auth_time || 0);
  const nowEpoch = Math.floor(Date.now() / 1000);
  const maxAge = Number(options.requireRecentAuthSeconds || 0);
  const isRecentlyAuthed = maxAge > 0 ? authTime > 0 && nowEpoch - authTime <= maxAge : false;
  if (maxAge > 0 && !isRecentlyAuthed) {
    throw new AdminRouteError(
      428,
      'REAUTH_REQUIRED',
      'REAUTH_REQUIRED: This high-risk operation requires recent re-authentication (within 5 minutes).'
    );
  }

  return {
    uid: decoded.uid,
    email: String(decoded.email || '').toLowerCase(),
    emailVerified,
    name: String(decoded.name || decoded.email || 'Administrator'),
    token: decoded,
    authTime,
    issuedAt: Number(decoded.iat || 0),
    reauthenticated: isRecentlyAuthed || (authTime > 0 && nowEpoch - authTime <= 300),
    mfaVerified: Boolean(decoded.firebase && decoded.firebase.sign_in_second_factor)
  };
}

async function writeAuditLog(db: Firestore, entry: Record<string, any>): Promise<void> {
  try {
    const logId = `AUD_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    await db.collection('adminAuditLogs').doc(logId).set({
      id: logId,
      actorUid: entry.actorUid || 'anonymous',
      actorEmail: entry.actorEmail || '',
      actorRole: entry.actorRole || 'unverified',
      actorDepartment: entry.actorDepartment || 'none',
      action: String(entry.action || 'UNKNOWN_ACTION'),
      targetType: String(entry.targetType || 'system'),
      targetId: String(entry.targetId || 'unknown'),
      status: ['success', 'denied', 'error'].includes(entry.status) ? entry.status : 'error',
      beforeValue: entry.beforeValue ?? null,
      afterValue: entry.afterValue ?? null,
      reason: String(entry.reason || '').slice(0, 500),
      reauthenticated: Boolean(entry.reauthenticated),
      mfaVerified: Boolean(entry.mfaVerified),
      createdAt: new Date().toISOString()
    });
  } catch (err: any) {
    console.error('[AdminAudit] Failed writing audit log:', err?.message || err);
  }
}

async function assertAuthorizedAdminRequest(
  req: Request,
  requiredPermissions: AdminPermission[],
  options: {
    requireSuperAdmin?: boolean;
    requireRecentAuthSeconds?: number;
    skipMfaFactorCheck?: boolean;
    action: string;
    targetType: string;
    targetId: string;
  }
) {
  const { db } = ensureAdminSdk();
  const caller = await verifyBearerCaller(req, {
    requireEmailVerified: true,
    requireRecentAuthSeconds: options.requireRecentAuthSeconds || 0
  });

  const adminSnap = await db.collection('adminUsers').doc(caller.uid).get();
  if (!adminSnap.exists) {
    await writeAuditLog(db, {
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'unverified',
      actorDepartment: 'none',
      action: options.action,
      targetType: options.targetType,
      targetId: options.targetId,
      status: 'denied',
      reason: 'No server-validated /adminUsers record exists for UID.',
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new AdminRouteError(403, 'NOT_AN_ADMIN', 'Access denied: Account is not a provisioned administrator.');
  }

  const adminData = adminSnap.data() || {};
  const role = adminData.role as AdminRoleId;
  const department = ADMIN_ROLE_DEPARTMENTS[role] || adminData.department || 'none';

  if (adminData.status !== 'active') {
    await writeAuditLog(db, {
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: role,
      actorDepartment: department,
      action: options.action,
      targetType: options.targetType,
      targetId: options.targetId,
      status: 'denied',
      reason: `Administrator account status is '${adminData.status}'.`
    });
    throw new AdminRouteError(403, 'ADMIN_INACTIVE', `Administrator account is ${adminData.status}. Access blocked.`);
  }

  if (adminData.revokedBeforeEpoch && caller.authTime > 0 && caller.authTime < Number(adminData.revokedBeforeEpoch)) {
    throw new AdminRouteError(401, 'SESSION_REVOKED', 'SESSION_REVOKED: Session expired due to revocation.');
  }

  const hasValidClaim =
    role === 'super_admin'
      ? caller.token.super_admin === true && caller.token.admin === true
      : caller.token.admin === true && caller.token.adminRole === role;

  if (!hasValidClaim) {
    throw new AdminRouteError(
      403,
      'CUSTOM_CLAIMS_REQUIRED',
      role === 'super_admin'
        ? 'Missing required super_admin custom claim on Firebase ID token. Refresh session and retry.'
        : `Missing required '${role}' custom claim on Firebase ID token.`
    );
  }

  if (adminData.mfaEnrolled === true && !caller.mfaVerified && !options.skipMfaFactorCheck) {
    throw new AdminRouteError(
      403,
      'MFA_REQUIRED',
      'MFA_REQUIRED: Sign in with your enrolled Multi-Factor Authenticator.'
    );
  }

  if (options.requireSuperAdmin && role !== 'super_admin') {
    await writeAuditLog(db, {
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: role,
      actorDepartment: department,
      action: options.action,
      targetType: options.targetType,
      targetId: options.targetId,
      status: 'denied',
      reason: `Requires super_admin; caller role is '${role}'.`
    });
    throw new AdminRouteError(403, 'SUPER_ADMIN_ONLY', 'Only the Super Admin is authorized for this action.');
  }

  const roleAllowed = ROLE_PERMISSION_MATRIX[role] || [];
  const effectivePermissions: AdminPermission[] =
    role === 'super_admin'
      ? [...ALL_ADMIN_PERMISSIONS]
      : Array.isArray(adminData.permissions)
      ? adminData.permissions.filter((p: AdminPermission) => roleAllowed.includes(p))
      : roleAllowed;

  const missing = requiredPermissions.filter((p) => !effectivePermissions.includes(p));
  if (missing.length > 0) {
    await writeAuditLog(db, {
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: role,
      actorDepartment: department,
      action: options.action,
      targetType: options.targetType,
      targetId: options.targetId,
      status: 'denied',
      reason: `Missing permissions: ${missing.join(', ')}`
    });
    throw new AdminRouteError(403, 'FORBIDDEN', `Insufficient department permissions: ${missing.join(', ')}`);
  }

  return {
    uid: caller.uid,
    email: caller.email,
    displayName: String(adminData.displayName || caller.name),
    role,
    department,
    permissions: effectivePermissions,
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  };
}

function maskEmail(email: string): string {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 1) return s ? '***' : '';
  return `${s.slice(0, 2)}${'*'.repeat(Math.min(5, Math.max(2, at - 2)))}${s.slice(at)}`;
}

function maskPhone(phone: string): string {
  const digits = String(phone || '').replace(/\s+/g, '');
  if (digits.length <= 4) return digits;
  return `${'•'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function resolveAppBaseUrl(req: Request): string {
  const configured = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured && configured !== 'MY_APP_URL') {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
      }
    } catch {
      // Fall through to request-derived URL
    }
  }
  const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim().replace(/\/+$/, '') : '';
  if (reqOrigin) {
    try {
      const parsedOrigin = new URL(reqOrigin);
      if (parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:') {
        return parsedOrigin.origin;
      }
    } catch {
      // Fall through
    }
  }
  const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const safeHost = /^[a-zA-Z0-9.:-]+$/.test(forwardedHost) ? forwardedHost : 'localhost:3000';
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const proto = protoHeader === 'http' ? 'http' : 'https';
  return `${proto}://${safeHost}`;
}

async function invalidateSiblingEmailTokens(
  db: Firestore,
  requestId: string,
  excludeTokenHash?: string
): Promise<void> {
  const snap = await db.collection('adminRevocationEmailTokens').where('requestId', '==', requestId).get();
  const nowIso = new Date().toISOString();
  const batch = db.batch();
  let hasWrites = false;
  for (const d of snap.docs) {
    if (d.id === excludeTokenHash) continue;
    const data = d.data() || {};
    if (!data.usedAt) {
      batch.update(d.ref, { usedAt: nowIso, decision: 'invalidated_on_completion' });
      hasWrites = true;
    }
  }
  if (hasWrites) {
    await batch.commit();
  }
}

async function dispatchGovernanceEmailsForRequest(
  db: Firestore,
  req: Request,
  reqDoc: AdminRevocationRequestRecord,
  gmailSender?: { accessToken: string; fromEmail: string; fromName?: string }
): Promise<{
  emailDispatches: AdminRevocationEmailDispatch[];
  smtpConfigured: boolean;
  senderEmail: string;
}> {
  const superAdminsSnap = await db
    .collection('adminUsers')
    .where('role', '==', 'super_admin')
    .where('status', '==', 'active')
    .get();

  const recipients = superAdminsSnap.docs
    .map((d) => ({ uid: d.id, ...(d.data() || {}) }))
    .filter((u: any) => {
      if (typeof u.email !== 'string' || !u.email.includes('@')) return false;
      // Never dispatch approval links to proposer or target (anti-self-approval)
      if (u.uid === reqDoc.requestedByUid || u.uid === reqDoc.targetUid) return false;
      return true;
    });

  const baseUrl = resolveAppBaseUrl(req);
  const smtpReady = isSmtpConfigured();
  const hasRequesterGmailToken = Boolean(gmailSender?.accessToken && gmailSender?.fromEmail);
  const nowIso = new Date().toISOString();
  // Short 2-hour expiration window for Gmail approval tokens
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const dispatches: AdminRevocationEmailDispatch[] = [];
  const effectiveSenderEmail = String(
    gmailSender?.fromEmail || reqDoc.requestedByEmail || process.env.SMTP_USER || ''
  ).trim();

  for (const sa of recipients as Array<Record<string, any>>) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(rawToken);
    await db.collection('adminRevocationEmailTokens').doc(tokenHash).set({
      tokenHash,
      requestId: reqDoc.id,
      recipientUid: sa.uid,
      recipientEmail: String(sa.email).toLowerCase(),
      usedAt: null,
      decision: null,
      expiresAt,
      createdAt: nowIso
    });

    const approveUrl = `${baseUrl}/?adminEmailAction=approve&requestId=${encodeURIComponent(reqDoc.id)}&token=${rawToken}`;
    const rejectUrl = `${baseUrl}/?adminEmailAction=reject&requestId=${encodeURIComponent(reqDoc.id)}&token=${rawToken}`;

    const emailPayload = {
      toEmail: String(sa.email),
      toName: String(sa.displayName || sa.email),
      requestId: reqDoc.id,
      actionType: reqDoc.actionType,
      requestOrigin: (reqDoc.requestOrigin || 'super_admin') as 'self_service' | 'super_admin',
      targetDisplayName: reqDoc.targetDisplayName,
      targetEmail: reqDoc.targetEmail,
      targetRole: reqDoc.targetRole,
      reason: reqDoc.reason,
      requestedByEmail: reqDoc.requestedByEmail,
      requestedByDisplayName: reqDoc.targetDisplayName,
      requiredApprovals: reqDoc.requiredApprovals,
      approveUrl,
      rejectUrl
    };

    let mailRes: {
      status: 'sent' | 'smtp_not_configured' | 'failed';
      senderEmail?: string;
      transport: 'requester_gmail_oauth' | 'smtp_relay';
      sentAt?: string;
      error?: string;
    };

    if (hasRequesterGmailToken && gmailSender) {
      const oauthRes = await sendViaRequesterGmailApi({
        gmailAccessToken: gmailSender.accessToken,
        fromEmail: gmailSender.fromEmail,
        fromName: gmailSender.fromName,
        payload: emailPayload
      });
      if (oauthRes.status === 'sent' || !smtpReady) {
        mailRes = oauthRes;
      } else {
        const smtpRes = await sendSuperAdminApprovalEmail(emailPayload);
        mailRes = smtpRes.status === 'sent' ? smtpRes : oauthRes;
      }
    } else {
      mailRes = await sendSuperAdminApprovalEmail(emailPayload);
    }

    dispatches.push({
      uid: sa.uid,
      email: String(sa.email),
      displayName: String(sa.displayName || sa.email),
      senderEmail: mailRes.senderEmail || effectiveSenderEmail,
      transport: mailRes.transport,
      status: mailRes.status,
      ...(mailRes.sentAt ? { sentAt: mailRes.sentAt } : {}),
      ...(mailRes.error ? { error: mailRes.error } : {})
    });
  }

  const deliveryReady = hasRequesterGmailToken || smtpReady;
  await db.collection('adminRevocationRequests').doc(reqDoc.id).update({
    emailDispatches: dispatches,
    smtpConfigured: deliveryReady,
    senderEmail: effectiveSenderEmail,
    updatedAt: new Date().toISOString()
  });

  return {
    emailDispatches: dispatches,
    smtpConfigured: deliveryReady,
    senderEmail: effectiveSenderEmail
  };
}

export function createAdminRouter(): Router {
  const router = express.Router();

  /**
   * POST /api/admin/session-status
   * Verifies Firebase ID token, /adminUsers/{uid}, custom claims, and bootstrap lock state.
   */
  router.post('/session-status', async (req: Request, res: Response) => {
    try {
      const caller = await verifyBearerCaller(req, { requireEmailVerified: false });
      const { auth, db } = ensureAdminSdk();

      const result = await evaluateAdminSessionWithDeps(caller, {
        getAdminDoc: async (uid) => {
          const snap = await db.collection('adminUsers').doc(uid).get();
          return { exists: snap.exists, data: snap.exists ? snap.data() : undefined };
        },
        getBootstrapLock: async () => {
          const snap = await db.collection(BOOTSTRAP_LOCK_COLLECTION).doc(BOOTSTRAP_LOCK_DOC_ID).get();
          return { exists: snap.exists, data: snap.exists ? snap.data() : undefined };
        },
        hasAnySuperAdminDoc: async (excludeUid) => {
          const q = await db.collection('adminUsers').where('role', '==', 'super_admin').get();
          return q.docs.some((d) => d.id !== excludeUid && d.data().status !== 'revoked');
        },
        getAuthUser: async (uid) => {
          const rec = await auth.getUser(uid);
          return {
            uid: rec.uid,
            email: rec.email,
            emailVerified: rec.emailVerified,
            disabled: rec.disabled,
            displayName: rec.displayName,
            customClaims: rec.customClaims as Record<string, any> | undefined,
            multiFactor: rec.multiFactor
          };
        },
        touchAdminLogin: async (uid, mfaEnrolled, mfaMethod) => {
          await db.collection('adminUsers').doc(uid).set(
            {
              mfaEnrolled,
              mfaMethod,
              lastLoginAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp()
            },
            { merge: true }
          );
        },
        isBootstrapSecretConfigured: () => {
          const s = String(process.env.SUPER_ADMIN_BOOTSTRAP_SECRET || '').trim();
          return s.length >= 8;
        }
      });

      return res.json({ ok: true, ...result });
    } catch (err) {
      return handleRouteError(
        res,
        err,
        'ADMIN_SESSION_CHECK_FAILED',
        'Could not verify administrator session on backend.'
      );
    }
  });

  /**
   * POST /api/admin/bootstrap
   * Secure, one-time, owner-restricted Super Admin initialization.
   */
  router.post('/bootstrap', async (req: Request, res: Response) => {
    try {
      const caller = await verifyBearerCaller(req, { requireEmailVerified: true });
      const { auth, db } = ensureAdminSdk();
      const bootstrapSecret = String(req.body?.bootstrapSecret || '');

      const outcome = await executeOneTimeSuperAdminBootstrapWithDeps(caller, bootstrapSecret, {
        getBootstrapSecret: () => String(process.env.SUPER_ADMIN_BOOTSTRAP_SECRET || ''),
        getAuthUser: async (uid) => {
          const rec = await auth.getUser(uid);
          return {
            uid: rec.uid,
            email: rec.email,
            emailVerified: rec.emailVerified,
            disabled: rec.disabled,
            displayName: rec.displayName,
            customClaims: rec.customClaims as Record<string, any> | undefined,
            multiFactor: rec.multiFactor
          };
        },
        getBootstrapLock: async () => {
          const snap = await db.collection(BOOTSTRAP_LOCK_COLLECTION).doc(BOOTSTRAP_LOCK_DOC_ID).get();
          return { exists: snap.exists, data: snap.exists ? snap.data() : undefined };
        },
        hasOtherSuperAdmin: async (uid) => {
          const q = await db.collection('adminUsers').where('role', '==', 'super_admin').get();
          return q.docs.some((d) => d.id !== uid && d.data().status !== 'revoked');
        },
        upsertSuperAdminDoc: async ({ uid, email, displayName, mfaEnrolled, mfaMethod }) => {
          const adminRef = db.collection('adminUsers').doc(uid);
          const lockRef = db.collection(BOOTSTRAP_LOCK_COLLECTION).doc(BOOTSTRAP_LOCK_DOC_ID);
          await db.runTransaction(async (tx) => {
            const [lockSnap, existingSnap] = await Promise.all([tx.get(lockRef), tx.get(adminRef)]);
            if (lockSnap.exists && (lockSnap.data()?.disabled === true || lockSnap.data()?.completed === true)) {
              throw new AdminRouteError(
                410,
                'BOOTSTRAP_DISABLED',
                'One-time Super Admin bootstrap has already completed and is permanently disabled.'
              );
            }
            const existingData = existingSnap.exists ? existingSnap.data() || {} : {};
            tx.set(
              adminRef,
              {
                uid,
                email,
                displayName: existingData.displayName || displayName,
                department: 'super_admin',
                role: 'super_admin',
                status: 'active',
                permissions: [...ALL_ADMIN_PERMISSIONS],
                mfaEnrolled,
                mfaMethod,
                createdAt: existingData.createdAt || FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp(),
                lastLoginAt: FieldValue.serverTimestamp()
              },
              { merge: true }
            );
          });
          const saved = await adminRef.get();
          return serializeAdminProfile(uid, saved.data() || {});
        },
        setCustomUserClaims: async (uid, claims) => {
          await auth.setCustomUserClaims(uid, claims);
        },
        writeBootstrapLock: async (uid, email) => {
          const lockRef = db.collection(BOOTSTRAP_LOCK_COLLECTION).doc(BOOTSTRAP_LOCK_DOC_ID);
          await db.runTransaction(async (tx) => {
            const lockSnap = await tx.get(lockRef);
            if (lockSnap.exists && lockSnap.data()?.disabled === true) {
              return;
            }
            tx.set(lockRef, {
              completed: true,
              disabled: true,
              ownerUid: uid,
              ownerEmail: email,
              completedAt: FieldValue.serverTimestamp()
            });
          });
        },
        writeAuditLog: async (entry) => writeAuditLog(db, entry)
      });

      return res.json({ ok: true, ...outcome });
    } catch (err) {
      return handleRouteError(
        res,
        err,
        'BOOTSTRAP_FAILED',
        'Could not initialize Super Admin account.'
      );
    }
  });

  /**
   * POST /api/admin/invitations/create
   * Super Admin ONLY: Invite one of the remaining 6 department seats
   */
  router.post('/invitations/create', async (req: Request, res: Response) => {
    try {
      const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
      const adminAuth = await assertAuthorizedAdminRequest(req, ['admin:manage_accounts'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: 'CREATE_ADMIN_INVITATION',
        targetType: 'admin_invitation',
        targetId: cleanEmail || 'unknown'
      });

      const { displayName, role, customPermissions } = req.body || {};
      const cleanName = String(displayName || '').trim().slice(0, 120);
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new AdminRouteError(400, 'INVALID_EMAIL', 'A valid administrator email address is required.');
      }
      if (!cleanName || cleanName.length < 2) {
        throw new AdminRouteError(400, 'INVALID_NAME', 'Administrator full name (min 2 chars) is required.');
      }
      if (!role || !ROLE_PERMISSION_MATRIX[role as AdminRoleId]) {
        throw new AdminRouteError(400, 'INVALID_ROLE', 'Invalid administrator role selected.');
      }

      const typedRole = role as AdminRoleId;
      const { db } = ensureAdminSdk();
      const [existingUsersSnap, existingInvSnap] = await Promise.all([
        db.collection('adminUsers').get(),
        db.collection('adminInvitations').where('status', '==', 'pending').get()
      ]);

      const occupiedSeatsForRole = existingUsersSnap.docs.filter(
        (d) => d.data().role === typedRole && d.data().status !== 'revoked'
      ).length;

      const nowMs = Date.now();
      const activeInvitesForRole = existingInvSnap.docs.filter((d) => {
        const inv = d.data();
        const expMs = inv.expiresAt ? new Date(inv.expiresAt).getTime() : 0;
        return inv.role === typedRole && expMs > nowMs;
      }).length;

      const seatLimit = ADMIN_SEAT_LIMITS[typedRole] || 1;
      if (occupiedSeatsForRole + activeInvitesForRole >= seatLimit) {
        throw new AdminRouteError(
          409,
          'SEAT_OCCUPIED',
          `Seat limit (${seatLimit}) for role '${typedRole}' is already occupied or has an active pending invitation.`
        );
      }

      const duplicateEmail = existingUsersSnap.docs.find(
        (d) => d.data().email === cleanEmail && d.data().status !== 'revoked'
      );
      if (duplicateEmail) {
        throw new AdminRouteError(409, 'ALREADY_ADMIN', `${cleanEmail} already holds an administrator account.`);
      }

      const roleAllowed = ROLE_PERMISSION_MATRIX[typedRole];
      const assignedPerms =
        Array.isArray(customPermissions) && customPermissions.length > 0
          ? (customPermissions as AdminPermission[]).filter((p) => roleAllowed.includes(p))
          : roleAllowed;

      if (assignedPerms.length === 0) {
        throw new AdminRouteError(400, 'NO_PERMISSIONS', 'At least one valid role permission must be assigned.');
      }

      const invitationId = `INV_${typedRole.toUpperCase()}_${Date.now()}_${crypto
        .randomBytes(2)
        .toString('hex')
        .toUpperCase()}`;
      const rawSecret = `SP-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      const secretHash = sha256Hex(rawSecret);
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(nowMs + 48 * 60 * 60 * 1000).toISOString();

      const invDoc = {
        id: invitationId,
        email: cleanEmail,
        displayName: cleanName,
        role: typedRole,
        department: ADMIN_ROLE_DEPARTMENTS[typedRole],
        permissions: assignedPerms,
        secretHash,
        status: 'pending',
        invitedByUid: adminAuth.uid,
        invitedByEmail: adminAuth.email,
        expiresAt,
        createdAt: nowIso,
        updatedAt: nowIso
      };

      await db.collection('adminInvitations').doc(invitationId).set(invDoc);
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'CREATE_ADMIN_INVITATION',
        targetType: 'admin_invitation',
        targetId: invitationId,
        status: 'success',
        afterValue: {
          email: cleanEmail,
          role: typedRole,
          department: invDoc.department,
          permissions: assignedPerms,
          expiresAt
        },
        reauthenticated: adminAuth.reauthenticated,
        mfaVerified: adminAuth.mfaVerified
      });

      const { secretHash: _omit, ...publicInv } = invDoc;
      return res.json({
        ok: true,
        success: true,
        invitation: publicInv,
        oneTimeSecret: rawSecret
      });
    } catch (err) {
      return handleRouteError(res, err, 'CREATE_INVITATION_FAILED', 'Failed to create administrator invitation.');
    }
  });

  /**
   * POST /api/admin/invitations/accept
   */
  router.post('/invitations/accept', async (req: Request, res: Response) => {
    try {
      const caller = await verifyBearerCaller(req, { requireEmailVerified: true });
      const { invitationId, inviteSecret } = req.body || {};
      if (!invitationId || !inviteSecret) {
        throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'Invitation ID and one-time secret code are required.');
      }

      const { auth, db } = ensureAdminSdk();
      const invRef = db.collection('adminInvitations').doc(String(invitationId).trim());
      const adminRef = db.collection('adminUsers').doc(caller.uid);
      const suppliedHash = sha256Hex(String(inviteSecret).trim().toUpperCase());

      const outcome = await db.runTransaction(async (tx) => {
        const [invSnap, existingAdminSnap] = await Promise.all([tx.get(invRef), tx.get(adminRef)]);
        if (!invSnap.exists) {
          throw new AdminRouteError(404, 'INVITATION_NOT_FOUND', 'Invitation record not found.');
        }
        const inv = invSnap.data() || {};
        if (inv.status !== 'pending') {
          throw new AdminRouteError(409, 'INVITATION_UNAVAILABLE', `Invitation is already ${inv.status}.`);
        }
        if (inv.expiresAt && new Date(inv.expiresAt).getTime() <= Date.now()) {
          tx.update(invRef, { status: 'expired', updatedAt: new Date().toISOString() });
          throw new AdminRouteError(410, 'INVITATION_EXPIRED', 'This administrator invitation has expired.');
        }
        if (String(inv.email || '').toLowerCase() !== caller.email) {
          throw new AdminRouteError(
            403,
            'EMAIL_MISMATCH',
            `This invitation was issued for ${inv.email}, but you are signed in as ${caller.email}.`
          );
        }
        if (inv.secretHash !== suppliedHash) {
          throw new AdminRouteError(403, 'INVALID_SECRET', 'Invalid one-time invitation secret code.');
        }
        if (existingAdminSnap.exists && existingAdminSnap.data()?.status === 'active') {
          throw new AdminRouteError(409, 'ALREADY_ACTIVE_ADMIN', 'Your account already holds an active administrator profile.');
        }

        const role = inv.role as AdminRoleId;
        const department = inv.department || ADMIN_ROLE_DEPARTMENTS[role];
        const nowIso = new Date().toISOString();
        const adminProfile = {
          uid: caller.uid,
          email: caller.email,
          displayName: inv.displayName || caller.name,
          role,
          department,
          status: 'active',
          permissions: inv.permissions || ROLE_PERMISSION_MATRIX[role],
          mfaEnrolled: caller.mfaVerified,
          mfaMethod: caller.mfaVerified ? 'totp' : 'pending',
          invitedByUid: inv.invitedByUid,
          invitationId: inv.id,
          createdAt: nowIso,
          updatedAt: nowIso,
          lastLoginAt: nowIso
        };

        tx.update(invRef, {
          status: 'accepted',
          acceptedByUid: caller.uid,
          acceptedAt: nowIso,
          updatedAt: nowIso
        });
        tx.set(adminRef, adminProfile);
        return adminProfile;
      });

      await auth.setCustomUserClaims(caller.uid, {
        admin: true,
        super_admin: outcome.role === 'super_admin',
        adminRole: outcome.role,
        adminDepartment: outcome.department
      });

      await writeAuditLog(db, {
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorRole: outcome.role,
        actorDepartment: outcome.department,
        action: 'ACCEPT_ADMIN_INVITATION',
        targetType: 'admin_user',
        targetId: caller.uid,
        status: 'success',
        afterValue: { role: outcome.role, department: outcome.department, invitationId },
        reauthenticated: caller.reauthenticated,
        mfaVerified: caller.mfaVerified
      });

      return res.json({ ok: true, success: true, adminProfile: outcome });
    } catch (err) {
      return handleRouteError(res, err, 'ACCEPT_INVITATION_FAILED', 'Failed to verify and accept invitation.');
    }
  });

  /**
   * POST /api/admin/invitations/revoke
   */
  router.post('/invitations/revoke', async (req: Request, res: Response) => {
    try {
      const invitationId = String(req.body?.invitationId || '');
      const reason = String(req.body?.reason || 'Revoked by Super Admin');
      const adminAuth = await assertAuthorizedAdminRequest(req, ['admin:manage_accounts'], {
        requireSuperAdmin: true,
        action: 'REVOKE_ADMIN_INVITATION',
        targetType: 'admin_invitation',
        targetId: invitationId || 'unknown'
      });
      if (!invitationId) throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'invitationId is required.');

      const { db } = ensureAdminSdk();
      const invRef = db.collection('adminInvitations').doc(invitationId);
      const snap = await invRef.get();
      if (!snap.exists) throw new AdminRouteError(404, 'NOT_FOUND', 'Invitation not found.');
      const inv = snap.data() || {};
      if (inv.status !== 'pending') {
        throw new AdminRouteError(409, 'INVALID_STATE', `Cannot revoke invitation in status '${inv.status}'.`);
      }

      await invRef.update({
        status: 'revoked',
        revokedByUid: adminAuth.uid,
        revokeReason: reason.slice(0, 300),
        updatedAt: new Date().toISOString()
      });

      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'REVOKE_ADMIN_INVITATION',
        targetType: 'admin_invitation',
        targetId: invitationId,
        status: 'success',
        beforeValue: { status: inv.status, email: inv.email, role: inv.role },
        afterValue: { status: 'revoked' },
        reason
      });

      return res.json({ ok: true, success: true });
    } catch (err) {
      return handleRouteError(res, err, 'REVOKE_INVITATION_FAILED', 'Failed to revoke invitation.');
    }
  });

  /**
   * POST /api/admin/users/status
   * Single-device suspension, revocation, and reactivation/unrevoke are all blocked.
   * Requires unanimous 3-of-3 Super Admin approval via /revocation-requests.
   */
  router.post('/users/status', async (req: Request, res: Response) => {
    try {
      const { targetUid, newStatus } = req.body || {};
      await assertAuthorizedAdminRequest(req, ['admin:manage_accounts'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: 'UPDATE_ADMIN_STATUS',
        targetType: 'admin_user',
        targetId: String(targetUid || 'unknown')
      });

      if (!targetUid || !['active', 'suspended', 'revoked'].includes(newStatus)) {
        throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'targetUid and valid status are required.');
      }

      throw new AdminRouteError(
        403,
        'QUORUM_APPROVAL_REQUIRED',
        'Single-device role suspension, revocation, and unrevocation are disabled. All 3 Super Admins must unanimously approve via the Revocation & Unrevoke Governance workflow (Gmail / Admin Console).'
      );
    } catch (err) {
      return handleRouteError(res, err, 'UPDATE_STATUS_FAILED', 'Failed to update administrator status.');
    }
  });

  /**
   * POST /api/admin/users/revoke-sessions
   * Single-device session revocation is permanently blocked; requires 3/3 Super Admin quorum.
   */
  router.post('/users/revoke-sessions', async (req: Request, res: Response) => {
    try {
      const { targetUid } = req.body || {};
      await assertAuthorizedAdminRequest(req, ['admin:manage_accounts'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: 'REVOKE_ADMIN_SESSIONS',
        targetType: 'admin_user',
        targetId: String(targetUid || 'unknown')
      });

      throw new AdminRouteError(
        403,
        'QUORUM_APPROVAL_REQUIRED',
        'Single-device session revocation is disabled. All 3 Super Admins must unanimously approve via the Revocation Approvals workflow.'
      );
    } catch (err) {
      return handleRouteError(res, err, 'REVOKE_SESSIONS_FAILED', 'Failed to revoke administrator sessions.');
    }
  });

  /**
   * POST /api/admin/revocation-requests/create
   * Initiates a 3-of-3 unanimous Super Admin approval request to revoke/suspend/unrevoke/reset a role,
   * and dispatches signed approval emails to all 3 Super Admin Gmails.
   */
  router.post('/revocation-requests/create', async (req: Request, res: Response) => {
    try {
      const { targetUid, actionType, reason } = req.body || {};
      const adminAuth = await assertAuthorizedAdminRequest(req, ['admin:manage_accounts'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: actionType === 'unrevoke' ? 'PROPOSE_ADMIN_UNREVOKE' : 'PROPOSE_ADMIN_REVOCATION',
        targetType: 'admin_user',
        targetId: String(targetUid || 'unknown')
      });

      const { db } = ensureAdminSdk();
      const userAgentSummary = String(req.headers['user-agent'] || '').slice(0, 120);
      const outcome = await createRevocationRequestWithDeps(
        adminAuth,
        {
          targetUid: String(targetUid || ''),
          actionType: actionType as AdminRevocationActionType,
          reason: String(reason || ''),
          userAgentSummary
        },
        {
          getTargetAdmin: async (uid) => {
            const s = await db.collection('adminUsers').doc(uid).get();
            return s.exists ? s.data() || null : null;
          },
          isActiveSuperAdmin: async (uid) => {
            const s = await db.collection('adminUsers').doc(uid).get();
            return Boolean(s.exists && s.data()?.role === 'super_admin' && s.data()?.status === 'active');
          },
          countActiveSuperAdmins: async () => {
            const snap = await db
              .collection('adminUsers')
              .where('role', '==', 'super_admin')
              .where('status', '==', 'active')
              .get();
            return snap.size;
          },
          listActiveSuperAdminUids: async () => {
            const snap = await db
              .collection('adminUsers')
              .where('role', '==', 'super_admin')
              .where('status', '==', 'active')
              .get();
            return snap.docs.map((d) => d.id);
          },
          hasPendingRequestForTargetAction: async (tUid, act) => {
            const q = await db
              .collection('adminRevocationRequests')
              .where('targetUid', '==', tUid)
              .where('status', '==', 'pending_approvals')
              .get();
            return q.docs.some((d) => d.data().actionType === act);
          },
          saveNewRequest: async (reqDoc) => {
            await db.collection('adminRevocationRequests').doc(reqDoc.id).set(reqDoc);
          },
          getRequestById: async () => null,
          updateRequestDoc: async () => {},
          executeTargetRevocation: async () => {},
          writeAuditLog: (entry) => writeAuditLog(db, entry)
        }
      );

      const gmailHeader = req.headers['x-gmail-access-token'];
      const gmailToken =
        typeof gmailHeader === 'string' && gmailHeader.trim().length > 10
          ? gmailHeader.trim()
          : '';
      const dispatchInfo = await dispatchGovernanceEmailsForRequest(
        db,
        req,
        outcome.request,
        gmailToken
          ? {
              accessToken: gmailToken,
              fromEmail: adminAuth.email,
              fromName: adminAuth.displayName
            }
          : undefined
      );
      return res.json({
        ok: true,
        success: true,
        request: { ...outcome.request, ...dispatchInfo }
      });
    } catch (err) {
      return handleRouteError(res, err, 'CREATE_REVOCATION_REQUEST_FAILED', 'Failed to propose role governance request.');
    }
  });

  /**
   * POST /api/admin/revocation-requests/self-request
   * Allows ANY role (active for 'revoke', or revoked/suspended for 'unrevoke') to submit a request
   * that dispatches approval emails to all 3 Super Admin Gmails.
   */
  router.post('/revocation-requests/self-request', async (req: Request, res: Response) => {
    try {
      const caller = await verifyBearerCaller(req, { requireEmailVerified: true });
      const { actionType, reason } = req.body || {};
      const { db } = ensureAdminSdk();

      const outcome = await createSelfRevocationOrUnrevokeRequestWithDeps(
        {
          uid: caller.uid,
          email: caller.email,
          displayName: caller.name,
          reauthenticated: caller.reauthenticated,
          mfaVerified: caller.mfaVerified
        },
        {
          actionType,
          reason: String(reason || '')
        },
        {
          getTargetAdmin: async (uid) => {
            const s = await db.collection('adminUsers').doc(uid).get();
            return s.exists ? s.data() || null : null;
          },
          isActiveSuperAdmin: async (uid) => {
            const s = await db.collection('adminUsers').doc(uid).get();
            return Boolean(s.exists && s.data()?.role === 'super_admin' && s.data()?.status === 'active');
          },
          countActiveSuperAdmins: async () => {
            const snap = await db
              .collection('adminUsers')
              .where('role', '==', 'super_admin')
              .where('status', '==', 'active')
              .get();
            return snap.size;
          },
          listActiveSuperAdminUids: async () => {
            const snap = await db
              .collection('adminUsers')
              .where('role', '==', 'super_admin')
              .where('status', '==', 'active')
              .get();
            return snap.docs.map((d) => d.id);
          },
          hasPendingRequestForTargetAction: async (tUid, act) => {
            const q = await db
              .collection('adminRevocationRequests')
              .where('targetUid', '==', tUid)
              .where('status', '==', 'pending_approvals')
              .get();
            return q.docs.some((d) => d.data().actionType === act);
          },
          saveNewRequest: async (reqDoc) => {
            await db.collection('adminRevocationRequests').doc(reqDoc.id).set(reqDoc);
          },
          getRequestById: async () => null,
          updateRequestDoc: async () => {},
          executeTargetRevocation: async () => {},
          writeAuditLog: (entry) => writeAuditLog(db, entry)
        }
      );

      const gmailHeader = req.headers['x-gmail-access-token'];
      const gmailToken =
        typeof gmailHeader === 'string' && gmailHeader.trim().length > 10
          ? gmailHeader.trim()
          : '';
      const dispatchInfo = await dispatchGovernanceEmailsForRequest(
        db,
        req,
        outcome.request,
        gmailToken
          ? {
              accessToken: gmailToken,
              fromEmail: caller.email,
              fromName: caller.name
            }
          : undefined
      );
      return res.json({
        ok: true,
        success: true,
        request: { ...outcome.request, ...dispatchInfo }
      });
    } catch (err) {
      return handleRouteError(res, err, 'SELF_REQUEST_FAILED', 'Failed to submit self-service governance request.');
    }
  });

  /**
   * GET /api/admin/revocation-requests/mine
   * Lets any signed-in administrator (active, suspended, or revoked) view their own revoke/unrevoke approval status.
   */
  router.get('/revocation-requests/mine', async (req: Request, res: Response) => {
    try {
      const caller = await verifyBearerCaller(req, { requireEmailVerified: true });
      const { db } = ensureAdminSdk();
      const snap = await db
        .collection('adminRevocationRequests')
        .where('targetUid', '==', caller.uid)
        .get();
      const requests = snap.docs
        .map((d) => d.data() as AdminRevocationRequestRecord)
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        .slice(0, 10);
      return res.json({ ok: true, requests });
    } catch (err) {
      return handleRouteError(res, err, 'FETCH_MY_REQUESTS_FAILED', 'Failed to load your role requests.');
    }
  });

  /**
   * GET /api/admin/revocation-requests/email-action/preview
   * Read-only validation of a Super Admin Gmail link (safe against email link prefetchers).
   */
  router.get('/revocation-requests/email-action/preview', async (req: Request, res: Response) => {
    try {
      const requestId = String(req.query.requestId || '').trim();
      const rawToken = String(req.query.token || '').trim();
      if (!requestId || !/^[A-Za-z0-9_-]{4,128}$/.test(requestId)) {
        throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'Valid requestId is required.');
      }
      if (!rawToken || !/^[a-fA-F0-9]{32,128}$/.test(rawToken)) {
        throw new AdminRouteError(400, 'INVALID_TOKEN', 'Invalid Gmail approval token.');
      }

      const { db } = ensureAdminSdk();
      const tokenHash = sha256Hex(rawToken);
      const [tokenSnap, reqSnap] = await Promise.all([
        db.collection('adminRevocationEmailTokens').doc(tokenHash).get(),
        db.collection('adminRevocationRequests').doc(requestId).get()
      ]);

      if (!tokenSnap.exists) {
        throw new AdminRouteError(404, 'TOKEN_NOT_FOUND', 'Gmail approval link is invalid or does not exist.');
      }
      const tokenData = tokenSnap.data() || {};
      if (tokenData.requestId !== requestId) {
        throw new AdminRouteError(404, 'TOKEN_NOT_FOUND', 'Approval link does not match this request.');
      }
      if (!reqSnap.exists) {
        throw new AdminRouteError(404, 'NOT_FOUND', 'Governance request not found.');
      }

      const reqDoc = reqSnap.data() as AdminRevocationRequestRecord;
      const recipientSnap = tokenData.recipientUid
        ? await db.collection('adminUsers').doc(String(tokenData.recipientUid)).get()
        : null;
      const recipientData = recipientSnap && recipientSnap.exists ? recipientSnap.data() || {} : {};
      return res.json({
        ok: true,
        preview: {
          requestId: reqDoc.id,
          targetUid: reqDoc.targetUid,
          targetDisplayName: reqDoc.targetDisplayName,
          targetEmail: reqDoc.targetEmail,
          targetRole: reqDoc.targetRole,
          actionType: reqDoc.actionType,
          requestOrigin: reqDoc.requestOrigin || 'super_admin',
          reason: reqDoc.reason,
          requestedByUid: reqDoc.requestedByUid,
          requestedByEmail: reqDoc.requestedByEmail,
          quorumPolicyNote: reqDoc.quorumPolicyNote || '',
          status: reqDoc.status,
          approvals: Array.isArray(reqDoc.approvals) ? reqDoc.approvals : [],
          requiredApprovals: reqDoc.requiredApprovals || REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS,
          recipientEmail: tokenData.recipientEmail,
          mfaRequired: Boolean(recipientData.mfaEnrolled),
          expiresAt: tokenData.expiresAt || null,
          tokenUsed: Boolean(tokenData.usedAt),
          tokenExpired: new Date(tokenData.expiresAt || 0).getTime() <= Date.now()
        }
      });
    } catch (err) {
      return handleRouteError(res, err, 'EMAIL_PREVIEW_FAILED', 'Could not load Gmail approval preview.');
    }
  });

  /**
   * POST /api/admin/revocation-requests/email-action
   * Executes a signed single-use Super Admin Gmail approval or rejection atomically.
   * Requires step-up re-authentication, MFA verification (when enrolled), and explicit confirmation.
   */
  router.post('/revocation-requests/email-action', async (req: Request, res: Response) => {
    try {
      const { requestId, token, decision, explicitConfirmed } = req.body || {};
      const caller = await verifyBearerCaller(req, {
        requireEmailVerified: true,
        requireRecentAuthSeconds: 300
      });
      const signedInEmail = caller.email;

      const { auth, db } = ensureAdminSdk();
      const userAgentSummary = String(req.headers['user-agent'] || '').slice(0, 120);

      let targetExecParams: {
        targetUid: string;
        targetRole: AdminRoleId;
        targetDepartment: AdminDepartmentId;
        actionType: AdminRevocationActionType;
      } | null = null;

      const outcome = await db.runTransaction(async (tx) => {
        const result = await processEmailApprovalActionWithDeps(
          {
            requestId: String(requestId || ''),
            rawToken: String(token || ''),
            decision,
            signedInCallerEmail: signedInEmail,
            signedInCallerUid: caller.uid,
            reauthenticated: caller.reauthenticated,
            mfaVerified: caller.mfaVerified,
            explicitConfirmed: explicitConfirmed === true,
            userAgentSummary
          },
          {
            getEmailTokenRecord: async (tokenHash) => {
              const s = await tx.get(db.collection('adminRevocationEmailTokens').doc(tokenHash));
              return s.exists ? (s.data() as any) : null;
            },
            markEmailTokenUsed: async (tokenHash, dec, usedAt) => {
              tx.update(db.collection('adminRevocationEmailTokens').doc(tokenHash), { usedAt, decision: dec });
            },
            getSuperAdminProfile: async (uid) => {
              const s = await tx.get(db.collection('adminUsers').doc(uid));
              if (!s.exists) return null;
              const d = s.data() || {};
              return {
                uid: s.id,
                email: String(d.email || ''),
                displayName: String(d.displayName || d.email || 'Super Admin'),
                role: d.role as AdminRoleId,
                department: (d.department || 'super_admin') as AdminDepartmentId,
                status: String(d.status || ''),
                mfaEnrolled: Boolean(d.mfaEnrolled)
              };
            },
            rejectRequestDoc: async ({ requestId: rId, rejectedByUid, rejectedByEmail, reason, nowIso }) => {
              const reqRef = db.collection('adminRevocationRequests').doc(rId);
              const snap = await tx.get(reqRef);
              if (!snap.exists) {
                throw new AdminRouteError(404, 'NOT_FOUND', 'Approval request not found.');
              }
              const curr = snap.data() as AdminRevocationRequestRecord;
              if (curr.status !== 'pending_approvals') {
                throw new AdminRouteError(409, 'REQUEST_NOT_PENDING', `Request is already '${curr.status}'.`);
              }
              const patch: Partial<AdminRevocationRequestRecord> = {
                status: 'rejected',
                rejectedByUid,
                rejectedByEmail,
                rejectionReason: reason,
                updatedAt: nowIso
              };
              tx.update(reqRef, patch);
              return { ...curr, ...patch };
            },
            quorumDeps: {
              getTargetAdmin: async (uid) => {
                const s = await tx.get(db.collection('adminUsers').doc(uid));
                return s.exists ? s.data() || null : null;
              },
              isActiveSuperAdmin: async (uid) => {
                const s = await tx.get(db.collection('adminUsers').doc(uid));
                return Boolean(s.exists && s.data()?.role === 'super_admin' && s.data()?.status === 'active');
              },
              hasPendingRequestForTargetAction: async () => false,
              saveNewRequest: async () => {},
              getRequestById: async (rId) => {
                const s = await tx.get(db.collection('adminRevocationRequests').doc(rId));
                return s.exists ? (s.data() as AdminRevocationRequestRecord) : null;
              },
              updateRequestDoc: async (rId, patch) => {
                tx.update(db.collection('adminRevocationRequests').doc(rId), patch);
              },
              executeTargetRevocation: async (p) => {
                const targetRef = db.collection('adminUsers').doc(p.targetUid);
                const nowIso = new Date().toISOString();
                const nowEpoch = Math.floor(Date.now() / 1000);
                if (p.actionType === 'unrevoke') {
                  tx.update(targetRef, {
                    status: 'active',
                    revokedBeforeEpoch: 0,
                    updatedAt: nowIso,
                    statusChangedByUid: p.finalApproverUid,
                    statusReason: p.reason,
                    revocationRequestId: p.requestId
                  });
                } else if (p.actionType === 'revoke' || p.actionType === 'suspend') {
                  tx.update(targetRef, {
                    status: p.actionType === 'revoke' ? 'revoked' : 'suspended',
                    revokedBeforeEpoch: nowEpoch,
                    updatedAt: nowIso,
                    statusChangedByUid: p.finalApproverUid,
                    statusReason: p.reason,
                    revocationRequestId: p.requestId
                  });
                } else {
                  tx.update(targetRef, {
                    revokedBeforeEpoch: nowEpoch,
                    updatedAt: nowIso,
                    revocationRequestId: p.requestId
                  });
                }
                targetExecParams = {
                  targetUid: p.targetUid,
                  targetRole: p.targetRole,
                  targetDepartment: p.targetDepartment,
                  actionType: p.actionType
                };
              },
              invalidateSiblingEmailTokens: async () => {},
              writeAuditLog: async () => {}
            }
          }
        );
        return result;
      });

      if (outcome.decision === 'reject' || outcome.executed) {
        await invalidateSiblingEmailTokens(db, outcome.request.id);
      }

      if (outcome.executed && targetExecParams) {
        const execInfo = targetExecParams as {
          targetUid: string;
          targetRole: AdminRoleId;
          targetDepartment: AdminDepartmentId;
          actionType: AdminRevocationActionType;
        };
        if (execInfo.actionType === 'unrevoke') {
          await auth.setCustomUserClaims(execInfo.targetUid, {
            admin: true,
            super_admin: execInfo.targetRole === 'super_admin',
            adminRole: execInfo.targetRole,
            adminDepartment: execInfo.targetDepartment
          });
        } else if (execInfo.actionType === 'revoke' || execInfo.actionType === 'suspend') {
          await Promise.all([
            auth.revokeRefreshTokens(execInfo.targetUid),
            auth.setCustomUserClaims(execInfo.targetUid, {
              admin: false,
              super_admin: false,
              adminRole: null,
              adminDepartment: null
            })
          ]);
        } else {
          await auth.revokeRefreshTokens(execInfo.targetUid);
        }
      }

      await writeAuditLog(db, {
        actorUid: outcome.recipientUid,
        actorEmail: outcome.recipientEmail,
        actorRole: 'super_admin',
        actorDepartment: 'super_admin',
        action:
          outcome.decision === 'reject'
            ? 'REJECT_ADMIN_REVOCATION'
            : outcome.executed
            ? outcome.request.actionType === 'unrevoke'
              ? 'EXECUTE_QUORUM_UNREVOKE'
              : 'EXECUTE_QUORUM_REVOCATION'
            : outcome.request.actionType === 'unrevoke'
            ? 'APPROVE_ADMIN_UNREVOKE'
            : 'APPROVE_ADMIN_REVOCATION',
        targetType: 'admin_revocation_request',
        targetId: outcome.request.id,
        status: 'success',
        afterValue: {
          channel: 'gmail_link',
          decision: outcome.decision,
          executed: outcome.executed,
          approvalsCount: outcome.request.approvals.length,
          requiredApprovals: outcome.request.requiredApprovals,
          targetUid: outcome.request.targetUid,
          actionType: outcome.request.actionType
        },
        reason: outcome.request.reason,
        reauthenticated: caller.reauthenticated,
        mfaVerified: caller.mfaVerified
      });

      return res.json({ ok: true, success: true, ...outcome });
    } catch (err) {
      return handleRouteError(res, err, 'EMAIL_ACTION_FAILED', 'Failed to process Gmail approval link.');
    }
  });

  /**
   * POST /api/admin/revocation-requests/approve
   * Records a distinct peer Super Admin approval; blocks proposer/target self-approval.
   */
  router.post('/revocation-requests/approve', async (req: Request, res: Response) => {
    try {
      const { requestId } = req.body || {};
      const adminAuth = await assertAuthorizedAdminRequest(req, ['admin:manage_accounts'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: 'APPROVE_ADMIN_REVOCATION',
        targetType: 'admin_revocation_request',
        targetId: String(requestId || 'unknown')
      });

      const { auth, db } = ensureAdminSdk();
      const userAgentSummary = String(req.headers['user-agent'] || '').slice(0, 120);
      const outcome = await db.runTransaction(async (tx) => {
        const reqRef = db.collection('adminRevocationRequests').doc(String(requestId || '').trim());
        const snap = await tx.get(reqRef);
        if (!snap.exists) {
          throw new AdminRouteError(404, 'NOT_FOUND', 'Approval request not found.');
        }
        const reqDoc = snap.data() as AdminRevocationRequestRecord;
        if (reqDoc.status !== 'pending_approvals') {
          throw new AdminRouteError(409, 'REQUEST_NOT_PENDING', `Approval request is already '${reqDoc.status}'.`);
        }
        if (reqDoc.requestedByUid === adminAuth.uid) {
          throw new AdminRouteError(
            403,
            'SELF_APPROVAL_FORBIDDEN',
            'An administrator cannot approve their own governance proposal.'
          );
        }
        if (reqDoc.targetUid === adminAuth.uid) {
          throw new AdminRouteError(
            403,
            'TARGET_SELF_APPROVAL_FORBIDDEN',
            'An administrator cannot approve a governance action targeting themselves.'
          );
        }
        const existingApprovals = Array.isArray(reqDoc.approvals) ? reqDoc.approvals : [];
        if (existingApprovals.some((a) => a.uid === adminAuth.uid)) {
          throw new AdminRouteError(
            409,
            'ALREADY_APPROVED',
            'Your Super Admin account has already approved this request. Peer Super Admins must approve from their own accounts.'
          );
        }

        const nowIso = new Date().toISOString();
        const nextApprovals: AdminRevocationApprovalEntry[] = [
          ...existingApprovals,
          {
            uid: adminAuth.uid,
            email: adminAuth.email,
            displayName: adminAuth.displayName,
            approvedAt: nowIso,
            channel: 'console',
            reauthenticated: adminAuth.reauthenticated,
            mfaVerified: adminAuth.mfaVerified,
            ...(userAgentSummary ? { userAgentSummary } : {})
          }
        ];

        const uniqueUids = Array.from(new Set(nextApprovals.map((a) => a.uid))).filter(
          (uid) => uid !== reqDoc.requestedByUid && uid !== reqDoc.targetUid
        );
        const approverSnaps = await Promise.all(uniqueUids.map((u) => tx.get(db.collection('adminUsers').doc(u))));
        const verifiedActiveCount = approverSnaps.filter(
          (s) => s.exists && s.data()?.role === 'super_admin' && s.data()?.status === 'active'
        ).length;
        const required = Math.max(1, Number(reqDoc.requiredApprovals || REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS));

        const targetRef = db.collection('adminUsers').doc(reqDoc.targetUid);
        const targetSnap = await tx.get(targetRef);
        if (!targetSnap.exists) {
          throw new AdminRouteError(404, 'NOT_FOUND', 'Target administrator account no longer exists.');
        }
        const targetData = targetSnap.data() || {};
        if (
          String(targetData.email || '').toLowerCase() === OWNER_BOOTSTRAP_EMAIL &&
          (reqDoc.actionType === 'revoke' || reqDoc.actionType === 'suspend')
        ) {
          throw new AdminRouteError(
            403,
            'PRIMARY_OWNER_PROTECTED',
            'Primary platform owner account cannot be suspended or revoked.'
          );
        }

        if (verifiedActiveCount >= required) {
          const nowEpoch = Math.floor(Date.now() / 1000);
          if (reqDoc.actionType === 'unrevoke') {
            tx.update(targetRef, {
              status: 'active',
              revokedBeforeEpoch: 0,
              updatedAt: nowIso,
              statusChangedByUid: adminAuth.uid,
              statusReason: reqDoc.reason,
              revocationRequestId: reqDoc.id
            });
          } else if (reqDoc.actionType === 'revoke' || reqDoc.actionType === 'suspend') {
            tx.update(targetRef, {
              status: reqDoc.actionType === 'revoke' ? 'revoked' : 'suspended',
              revokedBeforeEpoch: nowEpoch,
              updatedAt: nowIso,
              statusChangedByUid: adminAuth.uid,
              statusReason: reqDoc.reason,
              revocationRequestId: reqDoc.id
            });
          } else {
            tx.update(targetRef, {
              revokedBeforeEpoch: nowEpoch,
              updatedAt: nowIso,
              revocationRequestId: reqDoc.id
            });
          }
          const patch: Partial<AdminRevocationRequestRecord> = {
            approvals: nextApprovals,
            status: 'executed',
            executedAt: nowIso,
            updatedAt: nowIso
          };
          tx.update(reqRef, patch);
          return { request: { ...reqDoc, ...patch }, executed: true };
        }

        const patch: Partial<AdminRevocationRequestRecord> = {
          approvals: nextApprovals,
          updatedAt: nowIso
        };
        tx.update(reqRef, patch);
        return { request: { ...reqDoc, ...patch }, executed: false };
      });

      if (outcome.executed) {
        await invalidateSiblingEmailTokens(db, outcome.request.id);
        const tUid = outcome.request.targetUid;
        if (outcome.request.actionType === 'unrevoke') {
          await auth.setCustomUserClaims(tUid, {
            admin: true,
            super_admin: outcome.request.targetRole === 'super_admin',
            adminRole: outcome.request.targetRole,
            adminDepartment: outcome.request.targetDepartment
          });
        } else if (outcome.request.actionType === 'revoke' || outcome.request.actionType === 'suspend') {
          await Promise.all([
            auth.revokeRefreshTokens(tUid),
            auth.setCustomUserClaims(tUid, {
              admin: false,
              super_admin: false,
              adminRole: null,
              adminDepartment: null
            })
          ]);
        } else {
          await auth.revokeRefreshTokens(tUid);
        }
        await writeAuditLog(db, {
          actorUid: adminAuth.uid,
          actorEmail: adminAuth.email,
          actorRole: adminAuth.role,
          actorDepartment: adminAuth.department,
          action: outcome.request.actionType === 'unrevoke' ? 'EXECUTE_QUORUM_UNREVOKE' : 'EXECUTE_QUORUM_REVOCATION',
          targetType: 'admin_user',
          targetId: tUid,
          status: 'success',
          afterValue: {
            requestId: outcome.request.id,
            actionType: outcome.request.actionType,
            channel: 'console',
            approverEmails: outcome.request.approvals.map((a) => a.email)
          },
          reason: outcome.request.reason,
          reauthenticated: adminAuth.reauthenticated,
          mfaVerified: adminAuth.mfaVerified
        });
      } else {
        await writeAuditLog(db, {
          actorUid: adminAuth.uid,
          actorEmail: adminAuth.email,
          actorRole: adminAuth.role,
          actorDepartment: adminAuth.department,
          action: outcome.request.actionType === 'unrevoke' ? 'APPROVE_ADMIN_UNREVOKE' : 'APPROVE_ADMIN_REVOCATION',
          targetType: 'admin_revocation_request',
          targetId: outcome.request.id,
          status: 'success',
          afterValue: {
            approvalsCount: outcome.request.approvals.length,
            requiredApprovals: outcome.request.requiredApprovals,
            targetUid: outcome.request.targetUid,
            channel: 'console'
          },
          reauthenticated: adminAuth.reauthenticated,
          mfaVerified: adminAuth.mfaVerified
        });
      }

      return res.json({ ok: true, success: true, ...outcome });
    } catch (err) {
      return handleRouteError(res, err, 'APPROVE_REVOCATION_FAILED', 'Failed to approve request.');
    }
  });

  /**
   * POST /api/admin/revocation-requests/reject
   * Cancels or rejects a pending revocation proposal and invalidates unused email tokens.
   */
  router.post('/revocation-requests/reject', async (req: Request, res: Response) => {
    try {
      const { requestId, reason = 'Rejected by Super Admin' } = req.body || {};
      const adminAuth = await assertAuthorizedAdminRequest(req, ['admin:manage_accounts'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: 'REJECT_ADMIN_REVOCATION',
        targetType: 'admin_revocation_request',
        targetId: String(requestId || 'unknown')
      });
      if (!requestId) throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'requestId is required.');

      const { db } = ensureAdminSdk();
      const reqRef = db.collection('adminRevocationRequests').doc(String(requestId).trim());
      const snap = await reqRef.get();
      if (!snap.exists) throw new AdminRouteError(404, 'NOT_FOUND', 'Revocation approval request not found.');
      const reqDoc = snap.data() as AdminRevocationRequestRecord;
      if (reqDoc.status !== 'pending_approvals') {
        throw new AdminRouteError(409, 'REQUEST_NOT_PENDING', `Cannot reject request in status '${reqDoc.status}'.`);
      }

      const cleanReason = String(reason || 'Rejected by Super Admin').slice(0, 300);
      await reqRef.update({
        status: 'rejected',
        rejectedByUid: adminAuth.uid,
        rejectedByEmail: adminAuth.email,
        rejectionReason: cleanReason,
        updatedAt: new Date().toISOString()
      });
      await invalidateSiblingEmailTokens(db, reqDoc.id);

      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'REJECT_ADMIN_REVOCATION',
        targetType: 'admin_revocation_request',
        targetId: reqDoc.id,
        status: 'success',
        afterValue: { status: 'rejected', targetUid: reqDoc.targetUid },
        reason: cleanReason,
        reauthenticated: adminAuth.reauthenticated,
        mfaVerified: adminAuth.mfaVerified
      });

      return res.json({ ok: true, success: true });
    } catch (err) {
      return handleRouteError(res, err, 'REJECT_REVOCATION_FAILED', 'Failed to reject revocation request.');
    }
  });

  /**
   * POST /api/admin/governance/emergency-recovery
   * Break-Glass Owner Super Admin recovery if Super Admin accounts become inaccessible or compromised.
   */
  router.post('/governance/emergency-recovery', async (req: Request, res: Response) => {
    try {
      const caller = await verifyBearerCaller(req, {
        requireEmailVerified: true,
        requireRecentAuthSeconds: 300
      });
      const { recoverySecret, reason, compromisedSuperAdminUids = [] } = req.body || {};
      const { auth, db } = ensureAdminSdk();

      const outcome = await executeEmergencyRecoveryWithDeps(
        caller,
        {
          recoverySecret: String(recoverySecret || ''),
          reason: String(reason || ''),
          compromisedSuperAdminUids: Array.isArray(compromisedSuperAdminUids) ? compromisedSuperAdminUids : []
        },
        {
          getRecoverySecret: () => String(process.env.SUPER_ADMIN_RECOVERY_SECRET || ''),
          getAuthUser: async (uid) => {
            const rec = await auth.getUser(uid);
            return {
              uid: rec.uid,
              email: rec.email,
              emailVerified: rec.emailVerified,
              disabled: rec.disabled,
              displayName: rec.displayName,
              multiFactor: rec.multiFactor
            };
          },
          listAllSuperAdmins: async () => {
            const snap = await db.collection('adminUsers').where('role', '==', 'super_admin').get();
            return snap.docs.map((d) => ({
              uid: d.id,
              email: String(d.data()?.email || ''),
              status: String(d.data()?.status || 'revoked')
            }));
          },
          restoreSuperAdminSeat: async (uid, email, displayName, mfaEnrolled) => {
            const nowIso = new Date().toISOString();
            await db.collection('adminUsers').doc(uid).set(
              {
                uid,
                email,
                displayName,
                role: 'super_admin',
                department: 'super_admin',
                status: 'active',
                permissions: [...ALL_ADMIN_PERMISSIONS],
                revokedBeforeEpoch: 0,
                mfaEnrolled,
                mfaMethod: mfaEnrolled ? 'totp' : 'pending',
                updatedAt: nowIso
              },
              { merge: true }
            );
            await auth.setCustomUserClaims(uid, {
              admin: true,
              super_admin: true,
              adminRole: 'super_admin',
              adminDepartment: 'super_admin'
            });
          },
          revokeCompromisedAdminSeat: async (uid, revReason) => {
            const nowIso = new Date().toISOString();
            const nowEpoch = Math.floor(Date.now() / 1000);
            await db.collection('adminUsers').doc(uid).set(
              {
                status: 'revoked',
                revokedBeforeEpoch: nowEpoch,
                statusReason: revReason,
                updatedAt: nowIso
              },
              { merge: true }
            );
            await Promise.all([
              auth.revokeRefreshTokens(uid),
              auth.setCustomUserClaims(uid, {
                admin: false,
                super_admin: false,
                adminRole: null,
                adminDepartment: null
              })
            ]);
          },
          saveRecoveryEvent: async (ev) => {
            await db.collection('adminRecoveryEvents').doc(ev.id).set(ev);
          },
          writeAuditLog: (entry) => writeAuditLog(db, entry)
        }
      );

      return res.json({ ok: true, success: true, ...outcome });
    } catch (err) {
      return handleRouteError(res, err, 'EMERGENCY_RECOVERY_FAILED', 'Failed to execute Break-Glass recovery.');
    }
  });

  /**
   * POST /api/admin/users/permissions
   */
  router.post('/users/permissions', async (req: Request, res: Response) => {
    try {
      const { targetUid, permissions } = req.body || {};
      const adminAuth = await assertAuthorizedAdminRequest(req, ['admin:manage_accounts'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: 'UPDATE_ADMIN_PERMISSIONS',
        targetType: 'admin_user',
        targetId: String(targetUid || 'unknown')
      });

      if (!targetUid || !Array.isArray(permissions)) {
        throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'targetUid and permissions array are required.');
      }
      if (targetUid === adminAuth.uid) {
        throw new AdminRouteError(403, 'SELF_PERMISSION_MODIFICATION_BLOCKED', 'Administrators cannot modify their own permissions.');
      }

      const { db } = ensureAdminSdk();
      const targetRef = db.collection('adminUsers').doc(targetUid);
      const snap = await targetRef.get();
      if (!snap.exists) throw new AdminRouteError(404, 'NOT_FOUND', 'Target administrator not found.');
      const target = snap.data() || {};
      if (target.role === 'super_admin') {
        throw new AdminRouteError(409, 'IMMUTABLE_SUPER_ADMIN', 'Super Admin permissions cannot be restricted.');
      }

      const roleAllowed = ROLE_PERMISSION_MATRIX[target.role as AdminRoleId] || [];
      const filtered = Array.from(new Set(permissions.filter((p: AdminPermission) => roleAllowed.includes(p))));

      await targetRef.update({ permissions: filtered, updatedAt: new Date().toISOString() });
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'UPDATE_ADMIN_PERMISSIONS',
        targetType: 'admin_user',
        targetId: targetUid,
        status: 'success',
        beforeValue: { permissions: target.permissions || [] },
        afterValue: { permissions: filtered },
        reauthenticated: adminAuth.reauthenticated,
        mfaVerified: adminAuth.mfaVerified
      });

      return res.json({ ok: true, success: true, permissions: filtered });
    } catch (err) {
      return handleRouteError(res, err, 'UPDATE_PERMISSIONS_FAILED', 'Failed to update administrator permissions.');
    }
  });

  /**
   * POST /api/admin/mfa-enrolled
   */
  router.post('/mfa-enrolled', async (req: Request, res: Response) => {
    try {
      const { auth, db } = ensureAdminSdk();
      const caller = await verifyBearerCaller(req, { requireEmailVerified: true });
      const adminAuth = await assertAuthorizedAdminRequest(req, [], {
        skipMfaFactorCheck: true,
        action: 'VERIFY_MFA_ENROLLMENT',
        targetType: 'admin_user',
        targetId: caller.uid
      });

      const userRecord = await auth.getUser(adminAuth.uid);
      const enrolledFactors = userRecord.multiFactor?.enrolledFactors || [];
      if (enrolledFactors.length === 0) {
        throw new AdminRouteError(409, 'MFA_NOT_FOUND', 'No MFA factor found on Firebase Auth account yet.');
      }

      const mfaMethod = enrolledFactors[0].factorId === 'totp' ? 'totp' : 'phone';
      await db.collection('adminUsers').doc(adminAuth.uid).update({
        mfaEnrolled: true,
        mfaMethod,
        updatedAt: new Date().toISOString()
      });

      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'VERIFY_MFA_ENROLLMENT',
        targetType: 'admin_user',
        targetId: adminAuth.uid,
        status: 'success',
        afterValue: { mfaEnrolled: true, factorCount: enrolledFactors.length },
        mfaVerified: true
      });

      return res.json({ ok: true, success: true, mfaEnrolled: true });
    } catch (err) {
      return handleRouteError(res, err, 'MFA_SYNC_FAILED', 'Failed to sync MFA enrollment status.');
    }
  });

  /**
   * POST /api/admin/frontend-config
   */
  router.post('/frontend-config', async (req: Request, res: Response) => {
    try {
      const adminAuth = await assertAuthorizedAdminRequest(req, ['frontend:manage_content'], {
        action: 'UPDATE_FRONTEND_CONFIG',
        targetType: 'site_config',
        targetId: 'homepage'
      });
      const d = req.body || {};
      const { db } = ensureAdminSdk();
      const configRef = db.collection('siteConfig').doc('homepage');
      const prevSnap = await configRef.get();
      const prev = prevSnap.exists ? prevSnap.data() : {};

      const payload = {
        id: 'homepage',
        announcementEnabled: Boolean(d.announcementEnabled),
        announcementTextEn: String(d.announcementTextEn || '').slice(0, 200),
        announcementTextHi: String(d.announcementTextHi || '').slice(0, 200),
        heroBannerBadgeEn: String(d.heroBannerBadgeEn || '').slice(0, 120),
        heroBannerBadgeHi: String(d.heroBannerBadgeHi || '').slice(0, 120),
        promoBannerHeadlineEn: String(d.promoBannerHeadlineEn || '').slice(0, 160),
        promoBannerHeadlineHi: String(d.promoBannerHeadlineHi || '').slice(0, 160),
        maintenanceBannerEnabled: Boolean(d.maintenanceBannerEnabled),
        maintenanceMessage: String(d.maintenanceMessage || '').slice(0, 240),
        updatedByUid: adminAuth.uid,
        updatedByEmail: adminAuth.email,
        updatedAt: new Date().toISOString()
      };

      await configRef.set(payload, { merge: true });
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'UPDATE_FRONTEND_CONFIG',
        targetType: 'site_config',
        targetId: 'homepage',
        status: 'success',
        beforeValue: prev,
        afterValue: payload
      });

      return res.json({ ok: true, success: true, config: payload });
    } catch (err) {
      return handleRouteError(res, err, 'FRONTEND_CONFIG_FAILED', 'Failed to update homepage CMS settings.');
    }
  });

  /**
   * POST /api/admin/dev-workflow
   */
  router.post('/dev-workflow', async (req: Request, res: Response) => {
    try {
      const adminAuth = await assertAuthorizedAdminRequest(req, ['backend:manage_dev_workflows'], {
        action: 'UPDATE_DEV_WORKFLOW',
        targetType: 'site_config',
        targetId: 'backendWorkflows'
      });
      const { workflowName, status, summary } = req.body || {};
      const { db } = ensureAdminSdk();
      const payload = {
        id: 'backendWorkflows',
        lastWorkflowName: String(workflowName || 'Diagnostics Run').slice(0, 80),
        lastWorkflowStatus: String(status || 'passed').slice(0, 40),
        lastWorkflowSummary: String(summary || '').slice(0, 400),
        updatedByUid: adminAuth.uid,
        updatedAt: new Date().toISOString()
      };
      await db.collection('siteConfig').doc('backendWorkflows').set(payload, { merge: true });
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'UPDATE_DEV_WORKFLOW',
        targetType: 'site_config',
        targetId: 'backendWorkflows',
        status: 'success',
        afterValue: payload
      });
      return res.json({ ok: true, success: true });
    } catch (err) {
      return handleRouteError(res, err, 'DEV_WORKFLOW_FAILED', 'Failed to record workflow diagnostic.');
    }
  });

  /**
   * POST /api/admin/deploy/request
   */
  router.post('/deploy/request', async (req: Request, res: Response) => {
    try {
      const adminAuth = await assertAuthorizedAdminRequest(req, ['backend:request_prod_deploy'], {
        action: 'REQUEST_PRODUCTION_DEPLOY',
        targetType: 'deployment_request',
        targetId: String(req.body?.versionTag || 'unknown')
      });
      const { targetEnvironment = 'production', versionTag, changeSummary, checksPassed } = req.body || {};
      if (!versionTag || !changeSummary) {
        throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'versionTag and changeSummary are required.');
      }
      if (!['staging', 'production'].includes(targetEnvironment)) {
        throw new AdminRouteError(400, 'INVALID_ENV', 'Invalid target environment.');
      }

      const { db } = ensureAdminSdk();
      const id = `DEP_${Date.now()}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const docData = {
        id,
        requestedByUid: adminAuth.uid,
        requestedByEmail: adminAuth.email,
        targetEnvironment,
        versionTag: String(versionTag).slice(0, 48),
        changeSummary: String(changeSummary).slice(0, 500),
        checksPassed: Boolean(checksPassed),
        status: 'pending_super_admin',
        createdAt: nowIso,
        updatedAt: nowIso
      };
      await db.collection('deploymentRequests').doc(id).set(docData);
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'REQUEST_PRODUCTION_DEPLOY',
        targetType: 'deployment_request',
        targetId: id,
        status: 'success',
        afterValue: { versionTag: docData.versionTag, targetEnvironment }
      });

      return res.json({ ok: true, success: true, deploymentRequest: docData });
    } catch (err) {
      return handleRouteError(res, err, 'DEPLOY_REQUEST_FAILED', 'Failed to submit production deployment request.');
    }
  });

  /**
   * POST /api/admin/deploy/review
   */
  router.post('/deploy/review', async (req: Request, res: Response) => {
    try {
      const { requestId, decision, reviewNote = '' } = req.body || {};
      const adminAuth = await assertAuthorizedAdminRequest(req, ['admin:authorize_exceptional'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: 'REVIEW_PRODUCTION_DEPLOY',
        targetType: 'deployment_request',
        targetId: String(requestId || 'unknown')
      });
      if (!requestId || !['approved', 'rejected', 'completed'].includes(decision)) {
        throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'requestId and valid decision are required.');
      }

      const { db } = ensureAdminSdk();
      const reqRef = db.collection('deploymentRequests').doc(requestId);
      const snap = await reqRef.get();
      if (!snap.exists) throw new AdminRouteError(404, 'NOT_FOUND', 'Deployment request not found.');
      const prev = snap.data() || {};

      await reqRef.update({
        status: decision,
        reviewedByUid: adminAuth.uid,
        reviewNote: String(reviewNote).slice(0, 300),
        updatedAt: new Date().toISOString()
      });

      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'REVIEW_PRODUCTION_DEPLOY',
        targetType: 'deployment_request',
        targetId: requestId,
        status: 'success',
        beforeValue: { status: prev.status },
        afterValue: { status: decision },
        reason: reviewNote,
        reauthenticated: adminAuth.reauthenticated,
        mfaVerified: adminAuth.mfaVerified
      });

      return res.json({ ok: true, success: true });
    } catch (err) {
      return handleRouteError(res, err, 'DEPLOY_REVIEW_FAILED', 'Failed to authorize deployment request.');
    }
  });

  /**
   * POST /api/admin/incidents/update
   */
  router.post('/incidents/update', async (req: Request, res: Response) => {
    try {
      const { incidentId, severity, source, title, details, status, investigationNote = '' } = req.body || {};
      const adminAuth = await assertAuthorizedAdminRequest(req, ['ops:investigate_failures'], {
        action: 'UPDATE_OPERATIONAL_INCIDENT',
        targetType: 'operational_incident',
        targetId: String(incidentId || 'new')
      });
      if (!title || !details) {
        throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'Incident title and details are required.');
      }

      const { db } = ensureAdminSdk();
      const id = incidentId || `INC_${Date.now()}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const ref = db.collection('operationalIncidents').doc(id);
      const prev = await ref.get();
      const nowIso = new Date().toISOString();

      const payload = {
        id,
        severity: ['low', 'medium', 'high', 'critical'].includes(severity) ? severity : 'medium',
        source: String(source || 'cloud_function').slice(0, 60),
        title: String(title).slice(0, 140),
        details: String(details).slice(0, 600),
        status: ['open', 'investigating', 'mitigated', 'resolved'].includes(status) ? status : 'investigating',
        investigatedByUid: adminAuth.uid,
        investigationNote: String(investigationNote).slice(0, 500),
        createdAt: prev.exists ? prev.data()?.createdAt || nowIso : nowIso,
        updatedAt: nowIso
      };

      await ref.set(payload, { merge: true });
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'UPDATE_OPERATIONAL_INCIDENT',
        targetType: 'operational_incident',
        targetId: id,
        status: 'success',
        afterValue: { status: payload.status, severity: payload.severity, title: payload.title }
      });

      return res.json({ ok: true, success: true, incident: payload });
    } catch (err) {
      return handleRouteError(res, err, 'INCIDENT_UPDATE_FAILED', 'Failed to update operational incident.');
    }
  });

  /**
   * POST /api/admin/customers/directory
   */
  router.post('/customers/directory', async (req: Request, res: Response) => {
    try {
      const adminAuth = await assertAuthorizedAdminRequest(req, ['users:view_records'], {
        action: 'VIEW_MASKED_CUSTOMERS',
        targetType: 'users_directory',
        targetId: 'masked_list'
      });

      const { db } = ensureAdminSdk();
      const snap = await db.collection('users').where('role', '==', 'user').limit(80).get();
      const customers = snap.docs.map((d) => {
        const u = d.data() || {};
        return {
          uid: d.id,
          displayName: u.displayName || 'Customer',
          maskedEmail: maskEmail(u.email || ''),
          maskedPhone: maskPhone(u.phone || ''),
          customerType: u.customerType || 'household',
          isActive: u.isActive !== false,
          hasPlacedFirstOrder: Boolean(u.hasPlacedFirstOrder),
          referralCode: u.referralCode || '',
          referralCount: Number(u.referralCount || 0),
          createdAt: serializeTimestampValue(u.createdAt || u.updatedAt || '')
        };
      });

      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'VIEW_MASKED_CUSTOMERS',
        targetType: 'users_directory',
        targetId: `count_${customers.length}`,
        status: 'success'
      });

      return res.json({ ok: true, customers });
    } catch (err) {
      return handleRouteError(res, err, 'CUSTOMERS_FETCH_FAILED', 'Failed to fetch masked customer directory.');
    }
  });

  /**
   * GET /api/admin/finance/config
   * Reads payout governance limits & duty-separation settings.
   */
  router.get('/finance/config', async (req: Request, res: Response) => {
    try {
      await assertAuthorizedAdminRequest(req, ['finance:view_ledger'], {
        action: 'VIEW_FINANCIAL_LIMITS',
        targetType: 'system_config',
        targetId: 'financialGovernance'
      });
      const { db } = ensureAdminSdk();
      const snap = await db.collection('system').doc('financialGovernance').get();
      const limits: FinancialGovernanceLimits = {
        ...DEFAULT_FINANCIAL_LIMITS,
        ...(snap.exists ? (snap.data() as Partial<FinancialGovernanceLimits>) : {})
      };
      return res.json({ ok: true, limits });
    } catch (err) {
      return handleRouteError(res, err, 'FINANCE_CONFIG_READ_FAILED', 'Failed to load financial governance limits.');
    }
  });

  /**
   * POST /api/admin/finance/config
   * Super Admin ONLY: Updates payout approval thresholds & duty separation policy.
   */
  router.post('/finance/config', async (req: Request, res: Response) => {
    try {
      const adminAuth = await assertAuthorizedAdminRequest(req, ['admin:configure_system'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: 'UPDATE_FINANCIAL_LIMITS',
        targetType: 'system_config',
        targetId: 'financialGovernance'
      });
      const {
        standardMaxAmount,
        highValueThreshold,
        dailyPayoutLimit,
        requireSeparatePreparerAndApprover = true
      } = req.body || {};

      const stdMax = Math.max(100, Number(standardMaxAmount || DEFAULT_FINANCIAL_LIMITS.standardMaxAmount));
      const hvThresh = Math.max(100, Number(highValueThreshold || stdMax));
      const dailyMax = Math.max(hvThresh, Number(dailyPayoutLimit || DEFAULT_FINANCIAL_LIMITS.dailyPayoutLimit));
      if (!Number.isFinite(stdMax) || !Number.isFinite(hvThresh) || !Number.isFinite(dailyMax)) {
        throw new AdminRouteError(400, 'INVALID_AMOUNT', 'Valid positive numeric payout limits are required.');
      }

      const { db } = ensureAdminSdk();
      const ref = db.collection('system').doc('financialGovernance');
      const prevSnap = await ref.get();
      const nowIso = new Date().toISOString();
      const nextLimits: FinancialGovernanceLimits = {
        id: 'financialGovernance',
        standardMaxAmount: stdMax,
        highValueThreshold: hvThresh,
        dailyPayoutLimit: dailyMax,
        requireSeparatePreparerAndApprover: Boolean(requireSeparatePreparerAndApprover),
        updatedByUid: adminAuth.uid,
        updatedByEmail: adminAuth.email,
        updatedAt: nowIso
      };

      await ref.set(nextLimits, { merge: true });
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'UPDATE_FINANCIAL_LIMITS',
        targetType: 'system_config',
        targetId: 'financialGovernance',
        status: 'success',
        beforeValue: prevSnap.exists ? prevSnap.data() : DEFAULT_FINANCIAL_LIMITS,
        afterValue: nextLimits,
        reauthenticated: adminAuth.reauthenticated,
        mfaVerified: adminAuth.mfaVerified
      });

      return res.json({ ok: true, success: true, limits: nextLimits });
    } catch (err) {
      return handleRouteError(res, err, 'FINANCE_CONFIG_SAVE_FAILED', 'Failed to update financial governance limits.');
    }
  });

  /**
   * POST /api/admin/finance/withdrawals/action
   * Enforces 4-stage separated financial duties: prepare -> verify -> approve (+ Super Admin co_approve) -> mark_paid / reject.
   */
  router.post('/finance/withdrawals/action', async (req: Request, res: Response) => {
    try {
      const { withdrawalId, action, payoutReference, reason } = req.body || {};
      const stagePermMap: Record<WithdrawalStageAction, AdminPermission> = {
        prepare: 'finance:prepare_payouts',
        verify: 'finance:verify_payouts',
        approve: 'finance:approve_withdrawals',
        co_approve: 'admin:authorize_exceptional',
        mark_paid: 'finance:record_payouts',
        reject: 'finance:approve_withdrawals'
      };
      const typedAction = String(action || '') as WithdrawalStageAction;
      const neededPerm = stagePermMap[typedAction];
      if (!neededPerm) {
        throw new AdminRouteError(400, 'INVALID_ACTION', 'Unsupported withdrawal action.');
      }

      const adminAuth = await assertAuthorizedAdminRequest(req, [neededPerm], {
        requireSuperAdmin: typedAction === 'co_approve',
        requireRecentAuthSeconds: 300,
        action: `WITHDRAWAL_${typedAction.toUpperCase()}`,
        targetType: 'withdrawal',
        targetId: String(withdrawalId || 'unknown')
      });

      const { db } = ensureAdminSdk();
      const result = await processWithdrawalStageWithDeps(
        adminAuth,
        {
          withdrawalId: String(withdrawalId || ''),
          action: typedAction,
          payoutReference: payoutReference ? String(payoutReference) : undefined,
          reason: reason ? String(reason) : undefined
        },
        {
          getLimits: async () => {
            const snap = await db.collection('system').doc('financialGovernance').get();
            return {
              ...DEFAULT_FINANCIAL_LIMITS,
              ...(snap.exists ? (snap.data() as Partial<FinancialGovernanceLimits>) : {})
            };
          },
          getWithdrawal: async (wId) => {
            const snap = await db.collection('withdrawals').doc(wId).get();
            return snap.exists ? (snap.data() as WithdrawalRequest) : null;
          },
          getTodaySettledOrApprovedTotal: async (datePrefix) => {
            const snap = await db.collection('withdrawals').get();
            return snap.docs.reduce((sum, d) => {
              const row = d.data() as WithdrawalRequest;
              const isSettling =
                row.status === 'approved' ||
                row.status === 'awaiting_super_admin_co_approval' ||
                row.status === 'paid';
              const matchDay = String(row.reviewedAt || row.paidAt || row.requestedAt || '').startsWith(datePrefix);
              return isSettling && matchDay ? sum + Number(row.amount || 0) : sum;
            }, 0);
          },
          updateWithdrawal: async (wId, patch) => {
            await db.collection('withdrawals').doc(wId).update(patch);
          },
          refundRejectedWithdrawal: async ({ withdrawal, reason: rejReason, nowIso }) => {
            await db.runTransaction(async (tx) => {
              const userRef = db.collection('users').doc(withdrawal.customerUid);
              const refundTxId = `WITHDRAW_REFUND_${withdrawal.id}`;
              const refundLedgerRef = userRef.collection('walletTransactions').doc(refundTxId);
              const refundCompatRef = db.collection('transactions').doc(refundTxId);
              const [userSnap, refundSnap] = await Promise.all([tx.get(userRef), tx.get(refundLedgerRef)]);
              if (!refundSnap.exists) {
                const prevBal = userSnap.exists && typeof userSnap.data()?.balance === 'number' ? Number(userSnap.data()?.balance) : 0;
                const refundDoc = {
                  id: refundTxId,
                  uniqueTxId: refundTxId,
                  userId: withdrawal.customerUid,
                  type: 'credit',
                  category: 'withdrawal_refund',
                  withdrawalId: withdrawal.id,
                  immutable: true,
                  amount: withdrawal.amount,
                  title: `Withdrawal Refund (#${withdrawal.id})`,
                  subtitle: `Rejected: ${rejReason.slice(0, 180)} · Funds restored to wallet`,
                  date: nowIso.slice(0, 10),
                  createdAt: nowIso
                };
                tx.set(userRef, { balance: prevBal + Number(withdrawal.amount || 0), updatedAt: nowIso }, { merge: true });
                tx.set(refundLedgerRef, refundDoc);
                tx.set(refundCompatRef, refundDoc);
              }
            });
          },
          notifyUser: async ({ recipientUid, title, body, withdrawalId: wId, type }) => {
            if (!recipientUid) return;
            const nId = `notif_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
            const nowIso = new Date().toISOString();
            const payload = {
              id: nId,
              recipientUid,
              recipientRole: 'customer',
              title,
              body,
              withdrawalId: wId,
              type,
              read: false,
              createdAt: nowIso
            };
            await Promise.all([
              db.collection('users').doc(recipientUid).collection('notifications').doc(nId).set(payload, { merge: true }),
              db.collection('notifications').doc(nId).set(payload, { merge: true })
            ]);
          },
          writeAuditLog: (entry) => writeAuditLog(db, entry)
        }
      );

      return res.json({ ok: true, success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'WITHDRAWAL_STAGE_FAILED', 'Failed to process financial withdrawal action.');
    }
  });

  /**
   * POST /api/admin/finance/ledger/adjustment
   * Super Admin co-authorized append-only financial reversal or adjustment with unique transaction ID.
   */
  router.post('/finance/ledger/adjustment', async (req: Request, res: Response) => {
    try {
      const adminAuth = await assertAuthorizedAdminRequest(req, ['admin:authorize_exceptional'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: 'APPEND_LEDGER_ADJUSTMENT',
        targetType: 'wallet_transaction',
        targetId: String(req.body?.referenceTransactionId || 'unknown')
      });

      const { userId, entryKind = 'reversal', direction = 'debit', amount, referenceTransactionId, reason } = req.body || {};
      const { db } = ensureAdminSdk();
      const outcome = await createLedgerAdjustmentWithDeps(
        adminAuth,
        {
          userId: String(userId || ''),
          entryKind: entryKind === 'adjustment' ? 'adjustment' : 'reversal',
          direction: direction === 'credit' ? 'credit' : 'debit',
          amount: Number(amount || 0),
          referenceTransactionId: String(referenceTransactionId || ''),
          reason: String(reason || '')
        },
        {
          getOriginalTransaction: async (uId, txId) => {
            const [uTx, cTx] = await Promise.all([
              db.collection('users').doc(uId).collection('walletTransactions').doc(txId).get(),
              db.collection('transactions').doc(txId).get()
            ]);
            if (uTx.exists) return uTx.data() as WalletLedgerTransaction;
            if (cTx.exists) return cTx.data() as WalletLedgerTransaction;
            return null;
          },
          applyAppendOnlyAdjustment: async ({ userId: uId, txDoc, signedDelta }) => {
            return db.runTransaction(async (tx) => {
              const userRef = db.collection('users').doc(uId);
              const userSnap = await tx.get(userRef);
              if (!userSnap.exists) {
                throw new AdminRouteError(404, 'USER_NOT_FOUND', 'Customer user wallet record not found.');
              }
              const prevBal = typeof userSnap.data()?.balance === 'number' ? Number(userSnap.data()?.balance) : 0;
              const nextBal = Math.round((prevBal + signedDelta) * 100) / 100;
              if (nextBal < 0) {
                throw new AdminRouteError(
                  409,
                  'INSUFFICIENT_WALLET_BALANCE',
                  `Reversal debit would drop wallet balance below ₹0 (current: ₹${prevBal}).`
                );
              }
              tx.set(userRef, { balance: nextBal, updatedAt: txDoc.createdAt }, { merge: true });
              tx.set(userRef.collection('walletTransactions').doc(txDoc.id), txDoc);
              tx.set(db.collection('transactions').doc(txDoc.id), txDoc);
              return { newBalance: nextBal };
            });
          },
          writeAuditLog: (entry) => writeAuditLog(db, entry)
        }
      );

      return res.json({ ok: true, success: true, ...outcome });
    } catch (err) {
      return handleRouteError(res, err, 'LEDGER_ADJUSTMENT_FAILED', 'Failed to record append-only ledger adjustment.');
    }
  });

  /**
   * POST /api/admin/finance/reconcile
   * Computes & persists immutable daily transaction reconciliation snapshot.
   */
  router.post('/finance/reconcile', async (req: Request, res: Response) => {
    try {
      const dateKey = String(req.body?.dateKey || new Date().toISOString().slice(0, 10)).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
        throw new AdminRouteError(400, 'INVALID_DATE', 'dateKey must be formatted as YYYY-MM-DD.');
      }
      const adminAuth = await assertAuthorizedAdminRequest(req, ['finance:reconcile_ledger'], {
        action: 'RUN_DAILY_RECONCILIATION',
        targetType: 'financial_reconciliation',
        targetId: `RECON_${dateKey}`
      });

      const { db } = ensureAdminSdk();
      const [txSnap, wdSnap] = await Promise.all([
        db.collection('transactions').limit(1000).get(),
        db.collection('withdrawals').limit(1000).get()
      ]);

      const transactions = txSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as WalletLedgerTransaction[];
      const withdrawals = wdSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as WithdrawalRequest[];

      const reconciliation = computeDailyReconciliationSummary({
        dateKey,
        transactions,
        withdrawals,
        reconciledByUid: adminAuth.uid,
        reconciledByEmail: adminAuth.email
      });

      await db.collection('financialReconciliations').doc(reconciliation.id).set(reconciliation);
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'RUN_DAILY_RECONCILIATION',
        targetType: 'financial_reconciliation',
        targetId: reconciliation.id,
        status: 'success',
        afterValue: reconciliation
      });

      return res.json({ ok: true, success: true, reconciliation });
    } catch (err) {
      return handleRouteError(res, err, 'RECONCILIATION_FAILED', 'Failed to run daily transaction reconciliation.');
    }
  });

  /**
   * POST /api/admin/support-tickets/manage
   * Supports priority, assignment, escalation to pickers/finance, SLA tracking & full resolution history.
   */
  router.post('/support-tickets/manage', async (req: Request, res: Response) => {
    try {
      const {
        ticketId,
        status,
        priority,
        assignedAdminUid,
        assignedAdminEmail,
        escalateToDepartment,
        resolutionNotes = '',
        toggleUserActiveUid,
        nextUserActive
      } = req.body || {};

      const caller = await verifyBearerCaller(req, { requireEmailVerified: true });
      const { db } = ensureAdminSdk();
      const callerSnap = await db.collection('adminUsers').doc(caller.uid).get();
      const callerRole = (callerSnap.data()?.role || 'unverified') as AdminRoleId;
      const neededPerm: AdminPermission =
        callerRole === 'picker_admin'
          ? 'pickers:handle_escalated_tickets'
          : callerRole === 'financial_admin'
          ? 'finance:handle_escalated_tickets'
          : 'users:manage_tickets';

      const adminAuth = await assertAuthorizedAdminRequest(req, [neededPerm], {
        action: 'MANAGE_SUPPORT_TICKET',
        targetType: ticketId ? 'support_ticket' : 'customer_account',
        targetId: String(ticketId || toggleUserActiveUid || 'unknown')
      });

      let updatedTicket: SupportTicketRecord | null = null;
      if (ticketId) {
        if (
          status &&
          !['open', 'assigned', 'in_progress', 'escalated', 'resolved', 'closed'].includes(status)
        ) {
          throw new AdminRouteError(400, 'INVALID_STATUS', 'Valid ticket status is required.');
        }
        if (priority && !['low', 'medium', 'high', 'critical'].includes(priority)) {
          throw new AdminRouteError(400, 'INVALID_PRIORITY', 'Valid ticket priority is required.');
        }
        if (escalateToDepartment && !['users', 'pickers', 'finance', 'super_admin'].includes(escalateToDepartment)) {
          throw new AdminRouteError(400, 'INVALID_DEPARTMENT', 'Valid escalation department is required.');
        }

        updatedTicket = await escalateOrUpdateSupportTicketWithDeps(
          adminAuth,
          {
            ticketId: String(ticketId),
            status,
            priority,
            assignedAdminUid: assignedAdminUid ? String(assignedAdminUid) : undefined,
            assignedAdminEmail: assignedAdminEmail ? String(assignedAdminEmail) : undefined,
            escalateToDepartment,
            note: String(resolutionNotes || '')
          },
          {
            getTicket: async (tId) => {
              const s = await db.collection('supportTickets').doc(tId).get();
              return s.exists ? (s.data() as SupportTicketRecord) : null;
            },
            updateTicket: async (tId, patch) => {
              await db.collection('supportTickets').doc(tId).update(patch);
            },
            writeAuditLog: (entry) => writeAuditLog(db, entry)
          }
        );
      }

      if (toggleUserActiveUid && typeof nextUserActive === 'boolean') {
        if (adminAuth.role !== 'super_admin' && !adminAuth.permissions.includes('users:assist_accounts')) {
          throw new AdminRouteError(403, 'FORBIDDEN', 'Requires users:assist_accounts permission.');
        }
        const userRef = db.collection('users').doc(toggleUserActiveUid);
        const userSnap = await userRef.get();
        if (!userSnap.exists) throw new AdminRouteError(404, 'NOT_FOUND', 'Customer user not found.');
        await userRef.update({
          isActive: nextUserActive,
          updatedAt: new Date().toISOString()
        });
        await writeAuditLog(db, {
          actorUid: adminAuth.uid,
          actorEmail: adminAuth.email,
          actorRole: adminAuth.role,
          actorDepartment: adminAuth.department,
          action: 'ASSIST_CUSTOMER_ACCOUNT_STATUS',
          targetType: 'customer_account',
          targetId: String(toggleUserActiveUid),
          status: 'success',
          afterValue: { isActive: nextUserActive },
          reason: resolutionNotes
        });
      }

      return res.json({ ok: true, success: true, ticket: updatedTicket });
    } catch (err) {
      return handleRouteError(res, err, 'SUPPORT_TICKET_FAILED', 'Failed to update support ticket / customer assistance.');
    }
  });

  /**
   * POST /api/admin/support-tickets/reply
   * Appends customer-visible communication & notifies the customer.
   */
  router.post('/support-tickets/reply', async (req: Request, res: Response) => {
    try {
      const { ticketId, message } = req.body || {};
      const cleanMsg = String(message || '').trim().slice(0, 800);
      if (!ticketId || cleanMsg.length < 2) {
        throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'ticketId and reply message are required.');
      }

      const caller = await verifyBearerCaller(req, { requireEmailVerified: true });
      const { db } = ensureAdminSdk();
      const callerSnap = await db.collection('adminUsers').doc(caller.uid).get();
      const callerRole = (callerSnap.data()?.role || 'unverified') as AdminRoleId;
      const neededPerm: AdminPermission =
        callerRole === 'picker_admin'
          ? 'pickers:handle_escalated_tickets'
          : callerRole === 'financial_admin'
          ? 'finance:handle_escalated_tickets'
          : 'users:manage_tickets';

      const adminAuth = await assertAuthorizedAdminRequest(req, [neededPerm], {
        action: 'REPLY_SUPPORT_TICKET',
        targetType: 'support_ticket',
        targetId: String(ticketId)
      });

      const ref = db.collection('supportTickets').doc(String(ticketId));
      const snap = await ref.get();
      if (!snap.exists) throw new AdminRouteError(404, 'NOT_FOUND', 'Support ticket not found.');
      const t = snap.data() as SupportTicketRecord;

      if (adminAuth.role === 'picker_admin' && t.assignedDepartment !== 'pickers' && t.escalatedToDepartment !== 'pickers') {
        throw new AdminRouteError(403, 'TICKET_OUT_OF_DEPARTMENT_SCOPE', 'Ticket is not assigned or escalated to Picker Boy Dept.');
      }
      if (adminAuth.role === 'financial_admin' && t.assignedDepartment !== 'finance' && t.escalatedToDepartment !== 'finance') {
        throw new AdminRouteError(403, 'TICKET_OUT_OF_DEPARTMENT_SCOPE', 'Ticket is not assigned or escalated to Financial Dept.');
      }

      const nowIso = new Date().toISOString();
      const entry = {
        id: `MSG_${Date.now()}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        senderUid: adminAuth.uid,
        senderName: adminAuth.displayName,
        senderRole: 'admin' as const,
        message: cleanMsg,
        createdAt: nowIso
      };

      const nextComms = [...(Array.isArray(t.communications) ? t.communications : []), entry];
      await ref.update({
        communications: nextComms,
        updatedAt: nowIso
      });

      if (t.customerUid) {
        const nId = `notif_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        const notifPayload = {
          id: nId,
          recipientUid: t.customerUid,
          recipientRole: 'customer',
          title: `Support Update (#${t.id})`,
          body: cleanMsg.slice(0, 300),
          type: 'support_reply',
          read: false,
          createdAt: nowIso
        };
        await Promise.all([
          db.collection('users').doc(t.customerUid).collection('notifications').doc(nId).set(notifPayload, { merge: true }),
          db.collection('notifications').doc(nId).set(notifPayload, { merge: true })
        ]);
      }

      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'REPLY_SUPPORT_TICKET',
        targetType: 'support_ticket',
        targetId: t.id,
        status: 'success',
        afterValue: { messageId: entry.id }
      });

      return res.json({ ok: true, success: true, entry });
    } catch (err) {
      return handleRouteError(res, err, 'SUPPORT_REPLY_FAILED', 'Failed to send customer support reply.');
    }
  });

  /**
   * POST /api/admin/support-tickets/internal-note
   * Stores strictly internal department notes in /supportTickets/{ticketId}/internalNotes (never exposed to customers).
   */
  router.post('/support-tickets/internal-note', async (req: Request, res: Response) => {
    try {
      const { ticketId, note } = req.body || {};
      const cleanNote = String(note || '').trim().slice(0, 800);
      if (!ticketId || cleanNote.length < 2) {
        throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'ticketId and internal note are required.');
      }

      const caller = await verifyBearerCaller(req, { requireEmailVerified: true });
      const { db } = ensureAdminSdk();
      const callerSnap = await db.collection('adminUsers').doc(caller.uid).get();
      const callerRole = (callerSnap.data()?.role || 'unverified') as AdminRoleId;
      const neededPerm: AdminPermission =
        callerRole === 'picker_admin'
          ? 'pickers:handle_escalated_tickets'
          : callerRole === 'financial_admin'
          ? 'finance:handle_escalated_tickets'
          : 'users:manage_tickets';

      const adminAuth = await assertAuthorizedAdminRequest(req, [neededPerm], {
        action: 'ADD_TICKET_INTERNAL_NOTE',
        targetType: 'support_ticket_note',
        targetId: String(ticketId)
      });

      const ref = db.collection('supportTickets').doc(String(ticketId));
      const snap = await ref.get();
      if (!snap.exists) throw new AdminRouteError(404, 'NOT_FOUND', 'Support ticket not found.');
      const t = snap.data() as SupportTicketRecord;

      if (adminAuth.role === 'picker_admin' && t.assignedDepartment !== 'pickers' && t.escalatedToDepartment !== 'pickers') {
        throw new AdminRouteError(403, 'TICKET_OUT_OF_DEPARTMENT_SCOPE', 'Ticket is outside Picker Boy Department scope.');
      }
      if (adminAuth.role === 'financial_admin' && t.assignedDepartment !== 'finance' && t.escalatedToDepartment !== 'finance') {
        throw new AdminRouteError(403, 'TICKET_OUT_OF_DEPARTMENT_SCOPE', 'Ticket is outside Financial Department scope.');
      }

      const nowIso = new Date().toISOString();
      const noteId = `NOTE_${Date.now()}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const noteDoc = {
        id: noteId,
        ticketId: t.id,
        authorUid: adminAuth.uid,
        authorEmail: adminAuth.email,
        authorRole: adminAuth.role,
        department: adminAuth.department,
        note: cleanNote,
        createdAt: nowIso
      };

      await ref.collection('internalNotes').doc(noteId).set(noteDoc);
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'ADD_TICKET_INTERNAL_NOTE',
        targetType: 'support_ticket',
        targetId: t.id,
        status: 'success',
        afterValue: { noteId }
      });

      return res.json({ ok: true, success: true, internalNote: noteDoc });
    } catch (err) {
      return handleRouteError(res, err, 'INTERNAL_NOTE_FAILED', 'Failed to record internal department note.');
    }
  });

  /**
   * GET & POST /api/admin/support-tickets/sla-config
   */
  router.get('/support-tickets/sla-config', async (req: Request, res: Response) => {
    try {
      await assertAuthorizedAdminRequest(req, ['users:manage_tickets'], {
        action: 'VIEW_SUPPORT_SLA_CONFIG',
        targetType: 'system_config',
        targetId: 'supportSlaConfig'
      });
      const { db } = ensureAdminSdk();
      const snap = await db.collection('system').doc('supportSlaConfig').get();
      const config: SupportSlaConfig = {
        ...DEFAULT_SUPPORT_SLA_CONFIG,
        ...(snap.exists ? (snap.data() as Partial<SupportSlaConfig>) : {})
      };
      return res.json({ ok: true, config });
    } catch (err) {
      return handleRouteError(res, err, 'SLA_CONFIG_READ_FAILED', 'Failed to load support SLA configuration.');
    }
  });

  router.post('/support-tickets/sla-config', async (req: Request, res: Response) => {
    try {
      const adminAuth = await assertAuthorizedAdminRequest(req, ['users:manage_tickets'], {
        action: 'UPDATE_SUPPORT_SLA_CONFIG',
        targetType: 'system_config',
        targetId: 'supportSlaConfig'
      });
      const { lowHours, mediumHours, highHours, criticalHours, autoEscalateDepartment = 'super_admin' } = req.body || {};
      const nextCfg: SupportSlaConfig = {
        id: 'supportSlaConfig',
        lowHours: Math.max(1, Number(lowHours || 48)),
        mediumHours: Math.max(1, Number(mediumHours || 24)),
        highHours: Math.max(1, Number(highHours || 4)),
        criticalHours: Math.max(1, Number(criticalHours || 1)),
        autoEscalateDepartment: ['users', 'pickers', 'finance', 'super_admin'].includes(autoEscalateDepartment)
          ? autoEscalateDepartment
          : 'super_admin',
        updatedByUid: adminAuth.uid,
        updatedAt: new Date().toISOString()
      };
      const { db } = ensureAdminSdk();
      await db.collection('system').doc('supportSlaConfig').set(nextCfg, { merge: true });
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'UPDATE_SUPPORT_SLA_CONFIG',
        targetType: 'system_config',
        targetId: 'supportSlaConfig',
        status: 'success',
        afterValue: nextCfg
      });
      return res.json({ ok: true, success: true, config: nextCfg });
    } catch (err) {
      return handleRouteError(res, err, 'SLA_CONFIG_SAVE_FAILED', 'Failed to save support SLA configuration.');
    }
  });

  /**
   * POST /api/admin/support-tickets/check-overdue
   * Runs SLA overdue scanner and auto-escalates breached open tickets.
   */
  router.post('/support-tickets/check-overdue', async (req: Request, res: Response) => {
    try {
      const adminAuth = await assertAuthorizedAdminRequest(req, ['users:manage_tickets'], {
        action: 'CHECK_OVERDUE_SUPPORT_TICKETS',
        targetType: 'support_ticket_batch',
        targetId: 'sla_sweep'
      });
      const { db } = ensureAdminSdk();
      const outcome = await autoEscalateOverdueTicketsWithDeps(adminAuth, {
        getSlaConfig: async () => {
          const s = await db.collection('system').doc('supportSlaConfig').get();
          return {
            ...DEFAULT_SUPPORT_SLA_CONFIG,
            ...(s.exists ? (s.data() as Partial<SupportSlaConfig>) : {})
          };
        },
        listOpenTickets: async () => {
          const snap = await db.collection('supportTickets').limit(300).get();
          return snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as SupportTicketRecord[];
        },
        updateTicket: async (tId, patch) => {
          await db.collection('supportTickets').doc(tId).update(patch);
        },
        writeAuditLog: (entry) => writeAuditLog(db, entry)
      });
      return res.json({ ok: true, success: true, ...outcome });
    } catch (err) {
      return handleRouteError(res, err, 'OVERDUE_CHECK_FAILED', 'Failed to run overdue ticket escalation check.');
    }
  });

  /**
   * POST /api/admin/disputes/investigate
   */
  router.post('/disputes/investigate', async (req: Request, res: Response) => {
    try {
      const { pickupId, investigationNote } = req.body || {};
      const adminAuth = await assertAuthorizedAdminRequest(req, ['pickers:investigate_disputes'], {
        action: 'INVESTIGATE_PICKUP_DISPUTE',
        targetType: 'pickup',
        targetId: String(pickupId || 'unknown')
      });
      if (!pickupId || !investigationNote || String(investigationNote).trim().length < 5) {
        throw new AdminRouteError(400, 'INVALID_ARGUMENT', 'pickupId and a detailed investigation note are required.');
      }

      const { db } = ensureAdminSdk();
      const adjId = `INVNOTE_${Date.now()}`;
      const noteDoc = {
        id: adjId,
        pickupId,
        adminUid: adminAuth.uid,
        action: 'investigation_note',
        resolutionNote: String(investigationNote).trim().slice(0, 600),
        createdAt: new Date().toISOString()
      };

      await db.collection('pickups').doc(pickupId).collection('adjustments').doc(adjId).set(noteDoc);
      await writeAuditLog(db, {
        actorUid: adminAuth.uid,
        actorEmail: adminAuth.email,
        actorRole: adminAuth.role,
        actorDepartment: adminAuth.department,
        action: 'INVESTIGATE_PICKUP_DISPUTE',
        targetType: 'pickup',
        targetId: pickupId,
        status: 'success',
        reason: noteDoc.resolutionNote
      });

      return res.json({ ok: true, success: true, adjustment: noteDoc });
    } catch (err) {
      return handleRouteError(res, err, 'DISPUTE_INVESTIGATION_FAILED', 'Failed to save dispute investigation note.');
    }
  });

  /**
   * POST /api/admin/scrap-rates/propose
   * Financial Admin or Super Admin proposes a rate change for 'customer' or 'picker' audience.
   * Does NOT alter live /scrapRates until at least 1 active Super Admin approves.
   */
  router.post('/scrap-rates/propose', async (req: Request, res: Response) => {
    try {
      const { audience, category, proposedPricePerKg, proposedActive = true, reason = '' } = req.body || {};
      const adminAuth = await assertAuthorizedAdminRequest(req, ['finance:manage_rates'], {
        requireRecentAuthSeconds: 300,
        action: 'PROPOSE_SCRAP_RATE_CHANGE',
        targetType: 'scrap_rate',
        targetId: `${String(audience || 'unknown')}_${String(category || 'unknown')}`
      });

      const { db } = ensureAdminSdk();
      const deps: ScrapRateGovernanceDeps = {
        getCurrentRateDoc: async (docId, cat, aud) => {
          const docSnap = await db.collection('scrapRates').doc(docId).get();
          if (docSnap.exists) {
            const d = docSnap.data() || {};
            return {
              pricePerKg:
                typeof d.pricePerKg === 'number'
                  ? d.pricePerKg
                  : aud === 'picker'
                  ? DEFAULT_PICKER_RATE_MAP[cat]
                  : DEFAULT_CUSTOMER_RATE_MAP[cat],
              active: d.active !== false
            };
          }
          if (aud === 'customer') {
            const legacySlug = cat.toLowerCase().replace(/[^a-z0-9]/g, '_');
            const legacySnap = await db.collection('scrapRates').doc(legacySlug).get();
            if (legacySnap.exists) {
              const d = legacySnap.data() || {};
              return {
                pricePerKg:
                  typeof d.pricePerKg === 'number' ? d.pricePerKg : DEFAULT_CUSTOMER_RATE_MAP[cat],
                active: d.active !== false
              };
            }
          }
          return {
            pricePerKg: aud === 'picker' ? DEFAULT_PICKER_RATE_MAP[cat] : DEFAULT_CUSTOMER_RATE_MAP[cat],
            active: true
          };
        },
        saveRateChangeRequest: async (reqDoc) => {
          await db.collection('scrapRateChangeRequests').doc(reqDoc.id).set(reqDoc);
        },
        getRateChangeRequest: async () => null,
        applyApprovedRateAndCloseRequest: async () => {
          throw new Error('Unused in propose');
        },
        rejectRateChangeRequest: async () => {
          throw new Error('Unused in propose');
        },
        writeAuditLog: (entry) => writeAuditLog(db, entry)
      };

      const outcome = await proposeScrapRateChangeWithDeps(
        adminAuth,
        {
          audience,
          category,
          proposedPricePerKg,
          proposedActive: Boolean(proposedActive),
          reason
        },
        deps
      );

      return res.json({ ok: true, success: true, ...outcome });
    } catch (err) {
      return handleRouteError(res, err, 'PROPOSE_SCRAP_RATE_FAILED', 'Failed to propose scrap rate change.');
    }
  });

  /**
   * POST /api/admin/scrap-rates/review
   * Strictly Super Admin ONLY (>= 1 Super Admin approval required before live publication).
   */
  router.post('/scrap-rates/review', async (req: Request, res: Response) => {
    try {
      const { requestId, decision, reviewNote = '' } = req.body || {};
      const adminAuth = await assertAuthorizedAdminRequest(req, ['finance:manage_rates'], {
        requireSuperAdmin: true,
        requireRecentAuthSeconds: 300,
        action: decision === 'rejected' ? 'REJECT_SCRAP_RATE_CHANGE' : 'APPROVE_SCRAP_RATE_CHANGE',
        targetType: 'scrap_rate_change_request',
        targetId: String(requestId || 'unknown')
      });

      const { db } = ensureAdminSdk();
      const deps: ScrapRateGovernanceDeps = {
        getCurrentRateDoc: async () => ({ pricePerKg: 0, active: true }),
        saveRateChangeRequest: async () => {},
        getRateChangeRequest: async (id) => {
          const snap = await db.collection('scrapRateChangeRequests').doc(id).get();
          return snap.exists ? (snap.data() as ScrapRateChangeRequest) : null;
        },
        applyApprovedRateAndCloseRequest: async (p) => {
          return db.runTransaction(async (tx) => {
            const reqRef = db.collection('scrapRateChangeRequests').doc(p.requestId);
            const rateRef = db.collection('scrapRates').doc(p.rateDocId);
            const reqSnap = await tx.get(reqRef);
            if (!reqSnap.exists) {
              throw new AdminRouteError(404, 'NOT_FOUND', 'Scrap rate change request not found.');
            }
            const currReq = reqSnap.data() as ScrapRateChangeRequest;
            if (currReq.status !== 'pending_super_admin') {
              throw new AdminRouteError(
                409,
                'REQUEST_NOT_PENDING',
                `Scrap rate change request has already been ${currReq.status}.`
              );
            }
            tx.set(
              rateRef,
              {
                id: p.rateDocId,
                audience: p.audience,
                category: p.category,
                pricePerKg: p.pricePerKg,
                active: p.active,
                approvedBySuperAdminUid: p.approverUid,
                approvedBySuperAdminEmail: p.approverEmail,
                approvedAt: p.nowIso,
                rateChangeRequestId: p.requestId,
                updatedBy: p.approverUid,
                updatedAt: p.nowIso
              },
              { merge: true }
            );
            const patch: Partial<ScrapRateChangeRequest> = {
              status: 'approved',
              approvals: [...(Array.isArray(currReq.approvals) ? currReq.approvals : []), p.approvalEntry],
              reviewedBySuperAdminUid: p.approverUid,
              reviewedBySuperAdminEmail: p.approverEmail,
              reviewNote: p.reviewNote,
              approvedAt: p.nowIso,
              updatedAt: p.nowIso
            };
            tx.update(reqRef, patch);
            return { ...currReq, ...patch };
          });
        },
        rejectRateChangeRequest: async (p) => {
          const reqRef = db.collection('scrapRateChangeRequests').doc(p.requestId);
          return db.runTransaction(async (tx) => {
            const reqSnap = await tx.get(reqRef);
            if (!reqSnap.exists) {
              throw new AdminRouteError(404, 'NOT_FOUND', 'Scrap rate change request not found.');
            }
            const currReq = reqSnap.data() as ScrapRateChangeRequest;
            if (currReq.status !== 'pending_super_admin') {
              throw new AdminRouteError(
                409,
                'REQUEST_NOT_PENDING',
                `Scrap rate change request has already been ${currReq.status}.`
              );
            }
            const patch: Partial<ScrapRateChangeRequest> = {
              status: 'rejected',
              reviewedBySuperAdminUid: p.reviewerUid,
              reviewedBySuperAdminEmail: p.reviewerEmail,
              reviewNote: p.reviewNote,
              rejectedAt: p.nowIso,
              updatedAt: p.nowIso
            };
            tx.update(reqRef, patch);
            return { ...currReq, ...patch };
          });
        },
        writeAuditLog: (entry) => writeAuditLog(db, entry)
      };

      const outcome = await reviewScrapRateChangeWithDeps(
        adminAuth,
        {
          requestId: String(requestId || ''),
          decision,
          reviewNote
        },
        deps
      );

      return res.json({ ok: true, success: true, ...outcome });
    } catch (err) {
      return handleRouteError(res, err, 'REVIEW_SCRAP_RATE_FAILED', 'Failed to review scrap rate change.');
    }
  });

  return router;
}

export function isValidAdminDepartment(dept: string): boolean {
  return VALID_DEPARTMENTS.has(dept);
}
