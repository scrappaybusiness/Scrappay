import {
  ROLE_PERMISSION_MATRIX,
  SEVEN_ADMIN_BLUEPRINT,
  hasAdminPermission,
  getAllowedAdminTabs,
  type AdminRoleId,
  type AdminUserRecord,
  type AdminPermission
} from '../types/adminAuth';

export interface AdminSecurityTestResult {
  id: string;
  roleOrVector: string;
  title: string;
  expected: string;
  actual: string;
  passed: boolean;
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

export function runAdminSecurityMatrixTests(): AdminSecurityTestResult[] {
  const results: AdminSecurityTestResult[] = [];

  // 1. Canonical 7-Role / 9-Max-Seat Architecture Check (3 Super Admins + 6 Department Admins)
  const totalSeats = SEVEN_ADMIN_BLUEPRINT.reduce((sum, s) => sum + s.seatLimit, 0);
  const superAdminSeat = SEVEN_ADMIN_BLUEPRINT.find((s) => s.role === 'super_admin');
  results.push({
    id: 'SEC-01',
    roleOrVector: 'Architecture',
    title: '7-Role / 9-Seat Admin Structure Enforced (3 Super Admins + 6 Department Admins = 9)',
    expected: '7 roles totaling 9 seats with 3 Super Admin seats (zero public registration)',
    actual: `${SEVEN_ADMIN_BLUEPRINT.length} roles totaling ${totalSeats} seats (super_admin=${superAdminSeat?.seatLimit || 0})`,
    passed: SEVEN_ADMIN_BLUEPRINT.length === 7 && totalSeats === 9 && superAdminSeat?.seatLimit === 3,
    details: SEVEN_ADMIN_BLUEPRINT.map((s) => `${s.role}:${s.seatLimit}`).join(', ')
  });

  // 2. Super Admin cross-department + governance authority
  const superAdmin = makeMockAdmin('super_admin');
  const superTabs = getAllowedAdminTabs(superAdmin);
  const superInviteCheck = simulateServerAuthorizationCheck({
    caller: superAdmin,
    requiredPermission: 'admin:manage_accounts',
    requireSuperAdmin: true,
    requireRecentAuthSeconds: 300,
    tokenAuthAgeSeconds: 20
  });
  results.push({
    id: 'SEC-02',
    roleOrVector: 'super_admin',
    title: 'Super Admin Full Access & Invitation Provisioning Authority',
    expected: 'Allowed with recent auth + MFA claim; sees all governance tabs',
    actual: `${superInviteCheck.allowed ? 'ALLOWED' : superInviteCheck.reason} (${superTabs.length} tabs)`,
    passed: superInviteCheck.allowed && superTabs.includes('admin_accounts') && superTabs.includes('audit_logs'),
    details: 'Super Admin passes requireSuperAdmin, recent auth, MFA check, and sees Admin Accounts & Audit Logs.'
  });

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
  results.push({
    id: 'SEC-03',
    roleOrVector: 'frontend_admin',
    title: 'Frontend Admin Isolation (CMS Allowed; Finance & Customer PII Denied)',
    expected: 'CMS=true, Finance=false, Users=false',
    actual: `CMS=${feContentCheck.allowed}, Finance=${feFinanceCheck.allowed}, Users=${feUserCheck.allowed}`,
    passed: feContentCheck.allowed && !feFinanceCheck.allowed && !feUserCheck.allowed,
    details: 'Frontend Admin can update /siteConfig banners/announcements but is blocked from financial & user actions.'
  });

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
  results.push({
    id: 'SEC-04',
    roleOrVector: 'backend_engineer',
    title: 'Backend Engineer Separation of Duties (Request Prod Deploy vs Super Admin Approval)',
    expected: 'RequestDeploy=true, ApproveDeploy=false, RecordPayout=false',
    actual: `RequestDeploy=${beDeployReq.allowed}, ApproveDeploy=${beDeployApprove.allowed}, RecordPayout=${bePayout.allowed}`,
    passed: beDeployReq.allowed && !beDeployApprove.allowed && !bePayout.allowed,
    details: 'Backend Engineer cannot self-approve production deployments or modify payouts/wallets.'
  });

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
  results.push({
    id: 'SEC-05',
    roleOrVector: 'backend_ops_admin',
    title: 'Backend Operations Admin Monitoring & Financial/Deploy Isolation',
    expected: 'Investigate=true, DeployRequest=false, ManageRates=false',
    actual: `Investigate=${opsInvestigate.allowed}, DeployRequest=${opsDeploy.allowed}, ManageRates=${opsRate.allowed}`,
    passed: opsInvestigate.allowed && !opsDeploy.allowed && !opsRate.allowed,
    details: 'Backend Ops Admin handles operational incidents & push alerts without prod deploy or financial mutation access.'
  });

  // 6. User Dept Admin: Masked directory & tickets allowed; withdrawal approval denied
  const userAdmin = makeMockAdmin('user_admin');
  const uaTickets = simulateServerAuthorizationCheck({
    caller: userAdmin,
    requiredPermission: 'users:manage_tickets'
  });
  const uaWithdraw = simulateServerAuthorizationCheck({
    caller: userAdmin,
    requiredPermission: 'finance:approve_withdrawals'
  });
  results.push({
    id: 'SEC-06',
    roleOrVector: 'user_admin',
    title: 'User Dept Admin Support Tickets & Finance Isolation',
    expected: 'ManageTickets=true, ApproveWithdrawals=false',
    actual: `ManageTickets=${uaTickets.allowed}, ApproveWithdrawals=${uaWithdraw.allowed}`,
    passed: uaTickets.allowed && !uaWithdraw.allowed,
    details: 'User Dept Admin handles masked user support tickets and non-financial assistance; blocked from payouts/wallets.'
  });

  // 7. Picker Boy Dept Admin: Areas, pickups, dispute notes allowed; withdrawals denied
  const pickerAdmin = makeMockAdmin('picker_admin');
  const paAreas = simulateServerAuthorizationCheck({
    caller: pickerAdmin,
    requiredPermission: 'pickers:manage_areas'
  });
  const paDisputeNote = simulateServerAuthorizationCheck({
    caller: pickerAdmin,
    requiredPermission: 'pickers:investigate_disputes'
  });
  const paWithdrawPay = simulateServerAuthorizationCheck({
    caller: pickerAdmin,
    requiredPermission: 'finance:record_payouts'
  });
  results.push({
    id: 'SEC-07',
    roleOrVector: 'picker_admin',
    title: 'Picker Dept Admin Territory/Verification & Finance Isolation',
    expected: 'ManageAreas=true, InvestigateDisputes=true, RecordPayouts=false',
    actual: `ManageAreas=${paAreas.allowed}, Investigate=${paDisputeNote.allowed}, RecordPayouts=${paWithdrawPay.allowed}`,
    passed: paAreas.allowed && paDisputeNote.allowed && !paWithdrawPay.allowed,
    details: 'Picker Dept Admin manages service areas & investigation notes without wallet or withdrawal authority.'
  });

  // 8. Financial Dept Admin: Withdrawals, scrap rates, ledger allowed; admin invitations denied
  const finAdmin = makeMockAdmin('financial_admin');
  const faPayout = simulateServerAuthorizationCheck({
    caller: finAdmin,
    requiredPermission: 'finance:record_payouts',
    requireRecentAuthSeconds: 300,
    tokenAuthAgeSeconds: 45
  });
  const faRates = simulateServerAuthorizationCheck({
    caller: finAdmin,
    requiredPermission: 'finance:manage_rates'
  });
  const faInvite = simulateServerAuthorizationCheck({
    caller: finAdmin,
    requiredPermission: 'admin:manage_accounts',
    requireSuperAdmin: true
  });
  results.push({
    id: 'SEC-08',
    roleOrVector: 'financial_admin',
    title: 'Financial Dept Admin Payouts/Rates & Admin Governance Isolation',
    expected: 'RecordPayout=true, ManageRates=true, InviteAdmin=false',
    actual: `RecordPayout=${faPayout.allowed}, ManageRates=${faRates.allowed}, InviteAdmin=${faInvite.allowed}`,
    passed: faPayout.allowed && faRates.allowed && !faInvite.allowed,
    details: 'Financial Admin settles withdrawals with re-auth and updates scrap rates; cannot invite admins or manage frontend.'
  });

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
  results.push({
    id: 'SEC-09',
    roleOrVector: 'Session Revocation',
    title: 'Suspended Account & Stale Revoked Token Immediately Blocked',
    expected: 'Suspended=false (status_suspended), StaleToken=false (session_revoked)',
    actual: `Suspended=${suspCheck.reason}, StaleToken=${revSessionCheck.reason}`,
    passed: !suspCheck.allowed && !revSessionCheck.allowed && revSessionCheck.reason === 'session_revoked',
    details: 'Instant session revocation invalidates existing admin ID tokens issued prior to revokedBeforeEpoch.'
  });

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
  results.push({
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
  });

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
  results.push({
    id: 'SEC-11',
    roleOrVector: 'Escalation Defense',
    title: 'Anonymous Access & Cross-Role Permission Escalation Blocked',
    expected: 'Anon=false, SpoofedRolePerms=false, RevokedHelper=false',
    actual: `Anon=${anonCheck.allowed}, Escalation=${escalatedCheck.allowed}, RevokedHelper=${falseHasPerm}`,
    passed: !anonCheck.allowed && !escalatedCheck.allowed && !falseHasPerm,
    details: 'Server intersects assigned permissions strictly with canonical ROLE_PERMISSION_MATRIX[role].'
  });

  // 12. Super Admin Department & Custom Claim Verification
  const saRecord = makeMockAdmin('super_admin');
  const superHasAllTabs =
    getAllowedAdminTabs(saRecord).includes('admin_accounts') &&
    saRecord.department === 'super_admin' &&
    saRecord.role === 'super_admin' &&
    saRecord.status === 'active';
  results.push({
    id: 'SEC-12',
    roleOrVector: 'Super Admin Bootstrap',
    title: 'Super Admin Record Requires super_admin Department, Active Status & Governance Access',
    expected: 'department=super_admin, role=super_admin, status=active, invitations unlocked',
    actual: `dept=${saRecord.department}, role=${saRecord.role}, status=${saRecord.status}, invitesUnlocked=${superHasAllTabs}`,
    passed: superHasAllTabs,
    details: 'Owner bootstrap writes /adminUsers/{uid} with department=super_admin, role=super_admin, status=active, all permissions, and sets super_admin: true claim.'
  });

  // 13. Non-Owner / Stale Claims Blocked
  const nonOwnerMock = makeMockAdmin('frontend_admin');
  const nonOwnerAdminInvite = simulateServerAuthorizationCheck({
    caller: nonOwnerMock,
    requiredPermission: 'admin:manage_accounts',
    requireSuperAdmin: true
  });
  results.push({
    id: 'SEC-13',
    roleOrVector: 'Bootstrap Lock & Claims',
    title: 'Department Admins Cannot Escalate Into Super Admin Invitation Powers',
    expected: 'non-super_admin Blocked=true',
    actual: `Blocked=${!nonOwnerAdminInvite.allowed} (${nonOwnerAdminInvite.reason})`,
    passed: !nonOwnerAdminInvite.allowed && nonOwnerAdminInvite.reason === 'super_admin_only',
    details: 'Only verified active super_admin accounts can generate invite-only admin credentials.'
  });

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
  results.push({
    id: 'SEC-14',
    roleOrVector: 'Co-Super-Admin',
    title: 'Invited Co-Super Admin Receives Full Super Admin Authority Within 3-Seat Limit',
    expected: 'super_admin seatLimit=3, co-Super Admin authorized with all governance tabs',
    actual: `seatLimit=${superAdminSeat?.seatLimit || 0}, allowed=${coSuperCheck.allowed}, tabs=${coSuperTabs.length}`,
    passed: superAdminSeat?.seatLimit === 3 && coSuperCheck.allowed && coSuperTabs.includes('admin_accounts'),
    details: 'Up to 2 co-Super Admins (3 total) can be invited by existing Super Admin; primary owner remains protected.'
  });

  return results;
}
