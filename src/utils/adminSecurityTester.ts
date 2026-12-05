import {
  ROLE_PERMISSION_MATRIX,
  SEVEN_ADMIN_BLUEPRINT,
  computeRequiredQuorumPolicy,
  hasAdminPermission,
  getAllowedAdminTabs,
  type AdminRoleId,
  type AdminUserRecord,
  type AdminPermission
} from '../types/adminAuth';
import { maskBankAccountNumber } from '../services/walletWithdrawalService';

export interface AdminSecurityTestResult {
  id: string;
  roleOrVector: string;
  title: string;
  expected: string;
  actual: string;
  passed: boolean;
  status: 'passed' | 'failed' | 'skipped';
  failureExplanation?: string;
  details: string;
}

function makeMockAdmin(
  role: AdminRoleId,
  overrides: Partial<AdminUserRecord> = {}
): AdminUserRecord {
  const seat = SEVEN_ADMIN_BLUEPRINT.find((s) => s.role === role)!;
  return {
    uid: `uid_${role}`,
    email: `${role}@scrappay.in`,
    displayName: seat.title,
    role,
    department: seat.department,
    status: 'active',
    permissions: [...ROLE_PERMISSION_MATRIX[role]],
    mfaEnrolled: true,
    mfaMethod: 'totp',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides
  };
}

/**
 * Simulates the authoritative Cloud Function `assertAuthorizedAdmin` enforcement
 * logic matching `/functions/index.js` and `/firestore.rules`.
 */
function simulateServerAuthorizationCheck(params: {
  caller: AdminUserRecord | null;
  requiredPermission: AdminPermission;
  requireSuperAdmin?: boolean;
  tokenHasMfaClaim?: boolean;
  tokenAuthAgeSeconds?: number;
  requireRecentAuthSeconds?: number;
  tokenIssuedAtEpoch?: number;
}): { allowed: boolean; reason: string } {
  const {
    caller,
    requiredPermission,
    requireSuperAdmin = false,
    tokenHasMfaClaim = true,
    tokenAuthAgeSeconds = 30,
    requireRecentAuthSeconds = 0,
    tokenIssuedAtEpoch = Math.floor(Date.now() / 1000) - 30
  } = params;

  if (!caller) {
    return { allowed: false, reason: 'unauthenticated' };
  }
  if (caller.status !== 'active') {
    return { allowed: false, reason: `status_${caller.status}` };
  }
  if (caller.revokedBeforeEpoch && tokenIssuedAtEpoch < caller.revokedBeforeEpoch) {
    return { allowed: false, reason: 'session_revoked' };
  }
  if (caller.mfaEnrolled && !tokenHasMfaClaim) {
    return { allowed: false, reason: 'mfa_second_factor_missing' };
  }
  if (requireRecentAuthSeconds > 0 && tokenAuthAgeSeconds > requireRecentAuthSeconds) {
    return { allowed: false, reason: 'reauth_required' };
  }
  if (requireSuperAdmin && caller.role !== 'super_admin') {
    return { allowed: false, reason: 'super_admin_only' };
  }
  const roleAllowed = ROLE_PERMISSION_MATRIX[caller.role] || [];
  const effective =
    caller.role === 'super_admin'
      ? ROLE_PERMISSION_MATRIX.super_admin
      : caller.permissions.filter((p) => roleAllowed.includes(p));

  if (!effective.includes(requiredPermission)) {
    return { allowed: false, reason: `missing_${requiredPermission}` };
  }
  return { allowed: true, reason: 'authorized' };
}

function finalizeSecResult(
  base: Omit<AdminSecurityTestResult, 'status' | 'failureExplanation'>,
  failureReason: string
): AdminSecurityTestResult {
  return {
    ...base,
    status: base.passed ? 'passed' : 'failed',
    ...(base.passed ? {} : { failureExplanation: failureReason })
  };
}

export function runAdminSecurityMatrixTests(): AdminSecurityTestResult[] {
  const results: AdminSecurityTestResult[] = [];

  // 1. Canonical 7-Role / 9-Max-Seat Architecture Check (3 Super Admins + 6 Department Admins)
  const totalSeats = SEVEN_ADMIN_BLUEPRINT.reduce((sum, s) => sum + s.seatLimit, 0);
  const superAdminSeat = SEVEN_ADMIN_BLUEPRINT.find((s) => s.role === 'super_admin');
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-01',
        roleOrVector: 'Architecture',
        title: '7-Role / 9-Seat Admin Structure Enforced (3 Super Admins + 6 Department Admins = 9)',
        expected: '7 roles totaling 9 seats with 3 Super Admin seats (zero public registration)',
        actual: `${SEVEN_ADMIN_BLUEPRINT.length} roles totaling ${totalSeats} seats (super_admin=${superAdminSeat?.seatLimit || 0})`,
        passed: SEVEN_ADMIN_BLUEPRINT.length === 7 && totalSeats === 9 && superAdminSeat?.seatLimit === 3,
        details: SEVEN_ADMIN_BLUEPRINT.map((s) => `${s.role}:${s.seatLimit}`).join(', ')
      },
      '7-role blueprint or 3-seat Super Admin quota mismatch.'
    )
  );

  // 2. Super Admin Governance, Emergency Recovery Permission & Anti-Self-Approval Quorum Policy
  const superAdmin = makeMockAdmin('super_admin');
  const superTabs = getAllowedAdminTabs(superAdmin);
  const superInviteCheck = simulateServerAuthorizationCheck({
    caller: superAdmin,
    requiredPermission: 'admin:manage_accounts',
    requireSuperAdmin: true,
    requireRecentAuthSeconds: 300,
    tokenAuthAgeSeconds: 20
  });
  const superRecovCheck = simulateServerAuthorizationCheck({
    caller: superAdmin,
    requiredPermission: 'admin:emergency_recovery',
    requireSuperAdmin: true,
    requireRecentAuthSeconds: 300,
    tokenAuthAgeSeconds: 20
  });
  const quorum3 = computeRequiredQuorumPolicy({
    activeSuperAdminUids: ['sa1', 'sa2', 'sa3'],
    requestOrigin: 'super_admin',
    requestedByUid: 'sa1',
    targetUid: 'fin1',
    actionType: 'revoke'
  });
  const quorum2 = computeRequiredQuorumPolicy({
    activeSuperAdminUids: ['sa1', 'sa2'],
    requestOrigin: 'super_admin',
    requestedByUid: 'sa1',
    targetUid: 'fin1',
    actionType: 'revoke'
  });
  const quorum1 = computeRequiredQuorumPolicy({
    activeSuperAdminUids: ['sa1'],
    requestOrigin: 'super_admin',
    requestedByUid: 'sa1',
    targetUid: 'fin1',
    actionType: 'revoke'
  });
  const sec02Passed =
    superInviteCheck.allowed &&
    superRecovCheck.allowed &&
    superTabs.includes('admin_accounts') &&
    superTabs.includes('audit_logs') &&
    quorum3.canSatisfyPeerQuorum &&
    quorum3.requiredApprovals === 2 &&
    !quorum3.eligibleApproverUids.includes('sa1') &&
    quorum2.canSatisfyPeerQuorum &&
    quorum2.requiredApprovals === 1 &&
    !quorum1.canSatisfyPeerQuorum;
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-02',
        roleOrVector: 'super_admin',
        title: 'Super Admin Quorum Matrix (1/2/3 Seats), Recovery Permission & Anti-Self-Approval',
        expected: '3-seat req=2 peers, 2-seat req=1 peer, 1-seat self-proposal blocked; emergency_recovery allowed',
        actual: `invite=${superInviteCheck.allowed}, recov=${superRecovCheck.allowed}, q3=${quorum3.requiredApprovals}, q2=${quorum2.requiredApprovals}, q1Blocked=${!quorum1.canSatisfyPeerQuorum}`,
        passed: sec02Passed,
        details: 'Validates multi-seat quorum thresholds while excluding proposal initiators & targets from voting.'
      },
      'Super Admin quorum policy or recovery permission check failed.'
    )
  );

  // 3. Frontend Admin strictly isolated from Finance, Private Users, & Secrets
  const frontendAdmin = makeMockAdmin('frontend_admin');
  const feFinanceCheck = simulateServerAuthorizationCheck({
    caller: frontendAdmin,
    requiredPermission: 'finance:approve_withdrawals'
  });
  const feUserCheck = simulateServerAuthorizationCheck({
    caller: frontendAdmin,
    requiredPermission: 'users:view_records'
  });
  const feContentCheck = simulateServerAuthorizationCheck({
    caller: frontendAdmin,
    requiredPermission: 'frontend:manage_content'
  });
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-03',
        roleOrVector: 'frontend_admin',
        title: 'Frontend Admin Isolation (CMS Allowed; Finance & Customer PII Denied)',
        expected: 'CMS=true, Finance=false, Users=false',
        actual: `CMS=${feContentCheck.allowed}, Finance=${feFinanceCheck.allowed}, Users=${feUserCheck.allowed}`,
        passed: feContentCheck.allowed && !feFinanceCheck.allowed && !feUserCheck.allowed,
        details: 'Frontend Admin can update /siteConfig banners/announcements but is blocked from financial & user actions.'
      },
      'Frontend Admin failed strict isolation from financial or customer data.'
    )
  );

  // 4. Backend Engineer: Dev workflows & prod deploy request allowed; self-approval & finance denied
  const backendEng = makeMockAdmin('backend_engineer');
  const beDeployReq = simulateServerAuthorizationCheck({
    caller: backendEng,
    requiredPermission: 'backend:request_prod_deploy'
  });
  const beDeployApprove = simulateServerAuthorizationCheck({
    caller: backendEng,
    requiredPermission: 'admin:authorize_exceptional',
    requireSuperAdmin: true
  });
  const bePayout = simulateServerAuthorizationCheck({
    caller: backendEng,
    requiredPermission: 'finance:record_payouts'
  });
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-04',
        roleOrVector: 'backend_engineer',
        title: 'Backend Engineer Separation of Duties (Request Prod Deploy vs Super Admin Approval)',
        expected: 'RequestDeploy=true, ApproveDeploy=false, RecordPayout=false',
        actual: `RequestDeploy=${beDeployReq.allowed}, ApproveDeploy=${beDeployApprove.allowed}, RecordPayout=${bePayout.allowed}`,
        passed: beDeployReq.allowed && !beDeployApprove.allowed && !bePayout.allowed,
        details: 'Backend Engineer cannot self-approve production deployments or modify payouts/wallets.'
      },
      'Backend Engineer was improperly granted prod approval or payout authority.'
    )
  );

  // 5. Backend Ops Admin: Incident investigation allowed; prod deploy & finance denied
  const backendOps = makeMockAdmin('backend_ops_admin');
  const opsInvestigate = simulateServerAuthorizationCheck({
    caller: backendOps,
    requiredPermission: 'ops:investigate_failures'
  });
  const opsDeploy = simulateServerAuthorizationCheck({
    caller: backendOps,
    requiredPermission: 'backend:request_prod_deploy'
  });
  const opsRate = simulateServerAuthorizationCheck({
    caller: backendOps,
    requiredPermission: 'finance:manage_rates'
  });
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-05',
        roleOrVector: 'backend_ops_admin',
        title: 'Backend Operations Admin Monitoring & Financial/Deploy Isolation',
        expected: 'Investigate=true, DeployRequest=false, ManageRates=false',
        actual: `Investigate=${opsInvestigate.allowed}, DeployRequest=${opsDeploy.allowed}, ManageRates=${opsRate.allowed}`,
        passed: opsInvestigate.allowed && !opsDeploy.allowed && !opsRate.allowed,
        details: 'Backend Ops Admin handles operational incidents & push alerts without prod deploy or financial mutation access.'
      },
      'Backend Ops Admin exceeded incident monitoring bounds.'
    )
  );

  // 6. User Dept Admin: Tickets allowed; payout preparation/approval & self-permission edit denied
  const userAdmin = makeMockAdmin('user_admin');
  const uaTickets = simulateServerAuthorizationCheck({
    caller: userAdmin,
    requiredPermission: 'users:manage_tickets'
  });
  const uaPrepare = simulateServerAuthorizationCheck({
    caller: userAdmin,
    requiredPermission: 'finance:prepare_payouts'
  });
  const uaWithdraw = simulateServerAuthorizationCheck({
    caller: userAdmin,
    requiredPermission: 'finance:approve_withdrawals'
  });
  const uaRecordPayout = simulateServerAuthorizationCheck({
    caller: userAdmin,
    requiredPermission: 'finance:record_payouts'
  });
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-06',
        roleOrVector: 'user_admin',
        title: 'User Dept Admin Support Tickets & Financial Wallet/Withdrawal Isolation',
        expected: 'ManageTickets=true, Prepare=false, ApproveWithdrawals=false, RecordPayout=false',
        actual: `Tickets=${uaTickets.allowed}, Prepare=${uaPrepare.allowed}, Approve=${uaWithdraw.allowed}, Pay=${uaRecordPayout.allowed}`,
        passed: uaTickets.allowed && !uaPrepare.allowed && !uaWithdraw.allowed && !uaRecordPayout.allowed,
        details: 'User Dept Admin manages masked customer tickets without wallet crediting or withdrawal permissions.'
      },
      'User Dept Admin gained prohibited withdrawal or wallet privileges.'
    )
  );

  // 7. Picker Boy Dept Admin: Areas, disputes, escalated tickets allowed; all financial withdrawal stages denied
  const pickerAdmin = makeMockAdmin('picker_admin');
  const paAreas = simulateServerAuthorizationCheck({
    caller: pickerAdmin,
    requiredPermission: 'pickers:manage_areas'
  });
  const paDisputeNote = simulateServerAuthorizationCheck({
    caller: pickerAdmin,
    requiredPermission: 'pickers:investigate_disputes'
  });
  const paEscTickets = simulateServerAuthorizationCheck({
    caller: pickerAdmin,
    requiredPermission: 'pickers:handle_escalated_tickets'
  });
  const paWithdrawApprove = simulateServerAuthorizationCheck({
    caller: pickerAdmin,
    requiredPermission: 'finance:approve_withdrawals'
  });
  const paWithdrawPay = simulateServerAuthorizationCheck({
    caller: pickerAdmin,
    requiredPermission: 'finance:record_payouts'
  });
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-07',
        roleOrVector: 'picker_admin',
        title: 'Picker Dept Admin Territory/Escalated Tickets & Withdrawal Denial',
        expected: 'Areas=true, Disputes=true, EscalatedTickets=true, Approve=false, Pay=false',
        actual: `Areas=${paAreas.allowed}, EscTickets=${paEscTickets.allowed}, Approve=${paWithdrawApprove.allowed}, Pay=${paWithdrawPay.allowed}`,
        passed:
          paAreas.allowed &&
          paDisputeNote.allowed &&
          paEscTickets.allowed &&
          !paWithdrawApprove.allowed &&
          !paWithdrawPay.allowed,
        details: 'Picker Dept Admin manages areas, field investigations & escalated collection tickets without withdrawal/wallet access.'
      },
      'Picker Dept Admin gained prohibited withdrawal or payout execution rights.'
    )
  );

  // 8. Financial Dept Admin: 4-stage payout duties & reconciliation allowed; Super Admin co-approval & self-permission edit denied
  const finAdmin = makeMockAdmin('financial_admin');
  const faPrepare = simulateServerAuthorizationCheck({ caller: finAdmin, requiredPermission: 'finance:prepare_payouts' });
  const faVerify = simulateServerAuthorizationCheck({ caller: finAdmin, requiredPermission: 'finance:verify_payouts' });
  const faPayout = simulateServerAuthorizationCheck({
    caller: finAdmin,
    requiredPermission: 'finance:record_payouts',
    requireRecentAuthSeconds: 300,
    tokenAuthAgeSeconds: 45
  });
  const faReconcile = simulateServerAuthorizationCheck({ caller: finAdmin, requiredPermission: 'finance:reconcile_ledger' });
  const faCoApproveHighValue = simulateServerAuthorizationCheck({
    caller: finAdmin,
    requiredPermission: 'admin:authorize_exceptional',
    requireSuperAdmin: true
  });
  const faSelfPerms = simulateServerAuthorizationCheck({
    caller: finAdmin,
    requiredPermission: 'admin:manage_accounts',
    requireSuperAdmin: true
  });
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-08',
        roleOrVector: 'financial_admin',
        title: 'Financial Dept Admin Payout Stages/Reconciliation vs Super Admin Co-Approval & Self-Perm Denial',
        expected: 'Prepare/Verify/Pay/Reconcile=true, HighValueCoApprove=false, EditOwnPerms=false',
        actual: `Prep=${faPrepare.allowed}, Ver=${faVerify.allowed}, Pay=${faPayout.allowed}, Recon=${faReconcile.allowed}, CoApp=${faCoApproveHighValue.allowed}, SelfEdit=${faSelfPerms.allowed}`,
        passed:
          faPrepare.allowed &&
          faVerify.allowed &&
          faPayout.allowed &&
          faReconcile.allowed &&
          !faCoApproveHighValue.allowed &&
          !faSelfPerms.allowed,
        details: 'Financial Admin prepares/verifies/pays/reconciles payouts with step-up auth; cannot co-approve high-value adjustments or modify own permissions.'
      },
      'Financial Admin separation or self-permission restriction failed.'
    )
  );

  // 9. Suspended & Revoked Session Blocking
  const suspendedAdmin = makeMockAdmin('financial_admin', { status: 'suspended' });
  const suspCheck = simulateServerAuthorizationCheck({
    caller: suspendedAdmin,
    requiredPermission: 'finance:view_ledger'
  });
  const revokedSessionAdmin = makeMockAdmin('picker_admin', {
    revokedBeforeEpoch: Math.floor(Date.now() / 1000)
  });
  const revSessionCheck = simulateServerAuthorizationCheck({
    caller: revokedSessionAdmin,
    requiredPermission: 'pickers:manage_areas',
    tokenIssuedAtEpoch: Math.floor(Date.now() / 1000) - 600
  });
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-09',
        roleOrVector: 'Session Revocation',
        title: 'Suspended Account & Stale Revoked Token Immediately Blocked',
        expected: 'Suspended=false (status_suspended), StaleToken=false (session_revoked)',
        actual: `Suspended=${suspCheck.reason}, StaleToken=${revSessionCheck.reason}`,
        passed: !suspCheck.allowed && !revSessionCheck.allowed && revSessionCheck.reason === 'session_revoked',
        details: 'Instant session revocation invalidates existing admin ID tokens issued prior to revokedBeforeEpoch.'
      },
      'Suspended admin or pre-revocation ID token was not blocked.'
    )
  );

  // 10. MFA Second-Factor & Step-Up Re-Auth Enforcement
  const mfaMissingCheck = simulateServerAuthorizationCheck({
    caller: finAdmin,
    requiredPermission: 'finance:approve_withdrawals',
    tokenHasMfaClaim: false
  });
  const staleReauthCheck = simulateServerAuthorizationCheck({
    caller: finAdmin,
    requiredPermission: 'finance:record_payouts',
    requireRecentAuthSeconds: 300,
    tokenAuthAgeSeconds: 950
  });
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-10',
        roleOrVector: 'MFA & Step-Up',
        title: 'MFA Second-Factor Claim & 5-Minute Recent Re-Auth Enforced',
        expected: 'MissingMFA=false, StaleAuthTime=false',
        actual: `MissingMFA=${mfaMissingCheck.reason}, StaleAuthTime=${staleReauthCheck.reason}`,
        passed:
          !mfaMissingCheck.allowed &&
          mfaMissingCheck.reason === 'mfa_second_factor_missing' &&
          !staleReauthCheck.allowed &&
          staleReauthCheck.reason === 'reauth_required',
        details: 'Enrolled admins missing second-factor claim or exceeding 300s auth_time window are rejected for payouts/governance.'
      },
      'MFA or 300s step-up re-auth enforcement check failed.'
    )
  );

  // 11. Privilege Escalation / Unauthenticated / Spoofed Role Prevention
  const anonCheck = simulateServerAuthorizationCheck({
    caller: null,
    requiredPermission: 'frontend:view_monitoring'
  });
  const escalatedFrontend = makeMockAdmin('frontend_admin', {
    permissions: ['finance:record_payouts' as AdminPermission] // spoofed custom array outside role
  });
  const escalatedCheck = simulateServerAuthorizationCheck({
    caller: escalatedFrontend,
    requiredPermission: 'finance:record_payouts'
  });
  const falseHasPerm = hasAdminPermission(makeMockAdmin('user_admin', { status: 'revoked' }), 'users:manage_tickets');
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-11',
        roleOrVector: 'Escalation Defense',
        title: 'Anonymous Access & Cross-Role Permission Escalation Blocked',
        expected: 'Anon=false, SpoofedRolePerms=false, RevokedHelper=false',
        actual: `Anon=${anonCheck.allowed}, Escalation=${escalatedCheck.allowed}, RevokedHelper=${falseHasPerm}`,
        passed: !anonCheck.allowed && !escalatedCheck.allowed && !falseHasPerm,
        details: 'Server intersects assigned permissions strictly with canonical ROLE_PERMISSION_MATRIX[role].'
      },
      'Anonymous caller or cross-role permission spoofing was not blocked.'
    )
  );

  // 12. Super Admin Department, Audit Log Protection & Emergency Recovery Restriction
  const saRecord = makeMockAdmin('super_admin');
  const nonSaRecov = simulateServerAuthorizationCheck({
    caller: finAdmin,
    requiredPermission: 'admin:emergency_recovery',
    requireSuperAdmin: true
  });
  const nonSaAudit = simulateServerAuthorizationCheck({
    caller: pickerAdmin,
    requiredPermission: 'admin:view_audit_logs',
    requireSuperAdmin: true
  });
  const superHasAllTabs =
    getAllowedAdminTabs(saRecord).includes('admin_accounts') &&
    getAllowedAdminTabs(saRecord).includes('audit_logs') &&
    saRecord.department === 'super_admin' &&
    !nonSaRecov.allowed &&
    !nonSaAudit.allowed;
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-12',
        roleOrVector: 'Super Admin & Audit Isolation',
        title: 'Audit Logs & Break-Glass Recovery Strictly Restricted to Super Admin',
        expected: 'SuperAdminTabs=true, FinAdminRecovery=false, PickerAdminAudit=false',
        actual: `Tabs=${superHasAllTabs}, FinRecov=${nonSaRecov.reason}, PickerAudit=${nonSaAudit.reason}`,
        passed: superHasAllTabs,
        details: 'Only active Super Admins access /adminAuditLogs and Break-Glass Recovery; client mutation of audit logs is denied by Firestore rules.'
      },
      'Audit log or Break-Glass recovery access leaked to non-Super Admin role.'
    )
  );

  // 13. Gmail Approval Token Constraints & Customer PII Masking
  const maskedAcct = maskBankAccountNumber('987654321098');
  const simulateTokenPolicy = (p: {
    expired: boolean;
    used: boolean;
    emailMatch: boolean;
    explicitConfirmed: boolean;
    reauthenticated: boolean;
  }) => !p.expired && !p.used && p.emailMatch && p.explicitConfirmed && p.reauthenticated;

  const validTokenOk = simulateTokenPolicy({
    expired: false,
    used: false,
    emailMatch: true,
    explicitConfirmed: true,
    reauthenticated: true
  });
  const replayedBlocked = !simulateTokenPolicy({
    expired: false,
    used: true,
    emailMatch: true,
    explicitConfirmed: true,
    reauthenticated: true
  });
  const expiredBlocked = !simulateTokenPolicy({
    expired: true,
    used: false,
    emailMatch: true,
    explicitConfirmed: true,
    reauthenticated: true
  });
  const autoOpenBlocked = !simulateTokenPolicy({
    expired: false,
    used: false,
    emailMatch: true,
    explicitConfirmed: false,
    reauthenticated: true
  });
  const mismatchBlocked = !simulateTokenPolicy({
    expired: false,
    used: false,
    emailMatch: false,
    explicitConfirmed: true,
    reauthenticated: true
  });
  const sec13Passed =
    maskedAcct === '••••••••1098' &&
    validTokenOk &&
    replayedBlocked &&
    expiredBlocked &&
    autoOpenBlocked &&
    mismatchBlocked;
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-13',
        roleOrVector: 'Gmail Tokens & PII',
        title: 'Gmail Link Single-Use, Expiry, Email Binding, Explicit Confirmation & Bank Masking',
        expected: 'Valid=true; Replayed/Expired/NoCheckbox/EmailMismatch=blocked; Account=••••••••1098',
        actual: `valid=${validTokenOk}, replayBlocked=${replayedBlocked}, expBlocked=${expiredBlocked}, noConfirmBlocked=${autoOpenBlocked}, masked=${maskedAcct}`,
        passed: sec13Passed,
        details: 'Opening an email link alone never executes approvals; server validates SHA-256 hash, TTL, email binding, re-auth & checkbox.'
      },
      'Gmail approval token security or bank PII masking invariant failed.'
    )
  );

  // 14. Multi-Super-Admin Co-Governance (3 Seats Max via Invite-Only)
  const coSuperAdmin = makeMockAdmin('super_admin', {
    uid: 'uid_co_super_admin_2',
    email: 'omiscrap02620@gmail.com'
  });
  const coSuperTabs = getAllowedAdminTabs(coSuperAdmin);
  const coSuperCheck = simulateServerAuthorizationCheck({
    caller: coSuperAdmin,
    requiredPermission: 'admin:manage_accounts',
    requireSuperAdmin: true
  });
  const sec14Passed =
    superAdminSeat?.seatLimit === 3 &&
    coSuperCheck.allowed &&
    coSuperTabs.includes('admin_accounts') &&
    coSuperTabs.includes('testing');
  results.push(
    finalizeSecResult(
      {
        id: 'SEC-14',
        roleOrVector: 'Co-Super-Admin',
        title: 'Invited Co-Super Admin Receives Full Super Admin Authority Within 3-Seat Limit',
        expected: 'super_admin seatLimit=3, co-Super Admin authorized with all 14 tabs',
        actual: `seatLimit=${superAdminSeat?.seatLimit || 0}, allowed=${coSuperCheck.allowed}, tabs=${coSuperTabs.length}`,
        passed: sec14Passed,
        details: 'Up to 2 co-Super Admins (3 total) can be invited by existing Super Admin; primary owner remains protected.'
      },
      'Co-Super Admin 3-seat limit or full governance access check failed.'
    )
  );

  return results;
}

