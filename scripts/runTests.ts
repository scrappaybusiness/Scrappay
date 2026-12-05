import { runAllAssignmentTests } from '../src/utils/assignmentTester.ts';
import { runAdminSecurityMatrixTests } from '../src/utils/adminSecurityTester.ts';
import {
  ALL_ADMIN_PERMISSIONS,
  ROLE_PERMISSION_MATRIX,
  computeRequiredQuorumPolicy,
  getAllowedAdminTabs,
  type AdminUserRecord,
  type SupportTicketRecord
} from '../src/types/adminAuth.ts';
import {
  ADMIN_SEAT_LIMITS,
  DEFAULT_FINANCIAL_LIMITS,
  DEFAULT_SUPPORT_SLA_CONFIG,
  autoEscalateOverdueTicketsWithDeps,
  buildDualScrapRateDocId,
  computeDailyReconciliationSummary,
  createLedgerAdjustmentWithDeps,
  escalateOrUpdateSupportTicketWithDeps,
  evaluateAdminSessionWithDeps,
  executeEmergencyRecoveryWithDeps,
  executeOneTimeSuperAdminBootstrapWithDeps,
  OWNER_BOOTSTRAP_EMAIL,
  processWithdrawalStageWithDeps,
  proposeScrapRateChangeWithDeps,
  reviewScrapRateChangeWithDeps,
  type BootstrapDeps,
  type ScrapRateGovernanceDeps,
  type SessionStatusDeps,
  type VerifiedCallerContext
} from '../server/adminRoutes.ts';
import { buildDualScrapRateListsFromDocs } from '../src/services/walletWithdrawalService.ts';

interface BackendTestResult {
  id: string;
  title: string;
  passed: boolean;
  status?: 'passed' | 'failed' | 'skipped';
  details: string;
}

async function runSuperAdminBootstrapTests(): Promise<BackendTestResult[]> {
  const results: BackendTestResult[] = [];

  // Shared in-memory backend state simulating Firestore + Firebase Auth custom claims
  const adminUsers = new Map<string, Record<string, any>>();
  const systemDocs = new Map<string, Record<string, any>>();
  const customClaimsByUid = new Map<string, Record<string, any>>();
  const auditLogs: Array<Record<string, any>> = [];
  const SERVER_SECRET = 'scrap_pay_super_bootstrap_2026_secret!';

  const ownerUid = 'uid_owner_scrappay';
  const rogueUid = 'uid_rogue_user';

  const makeCaller = (uid: string, email: string, emailVerified = true): VerifiedCallerContext => ({
    uid,
    email,
    emailVerified,
    name: 'Test User',
    token: {
      uid,
      email,
      email_verified: emailVerified,
      ...(customClaimsByUid.get(uid) || {})
    } as any,
    authTime: Math.floor(Date.now() / 1000) - 10,
    issuedAt: Math.floor(Date.now() / 1000) - 10,
    reauthenticated: true,
    mfaVerified: false
  });

  const makeBootstrapDeps = (secretValue = SERVER_SECRET): BootstrapDeps => ({
    getBootstrapSecret: () => secretValue,
    getAuthUser: async (uid) => ({
      uid,
      email: uid === ownerUid ? OWNER_BOOTSTRAP_EMAIL : 'rogue@example.com',
      emailVerified: true,
      disabled: false,
      displayName: uid === ownerUid ? 'Scrap Pay Owner' : 'Rogue User',
      customClaims: customClaimsByUid.get(uid) || {},
      multiFactor: { enrolledFactors: [] }
    }),
    getBootstrapLock: async () => {
      const lock = systemDocs.get('superAdminBootstrap');
      return { exists: Boolean(lock), data: lock };
    },
    hasOtherSuperAdmin: async (uid) => {
      for (const [docUid, data] of adminUsers.entries()) {
        if (docUid !== uid && data.role === 'super_admin' && data.status !== 'revoked') return true;
      }
      return false;
    },
    upsertSuperAdminDoc: async ({ uid, email, displayName, mfaEnrolled, mfaMethod }) => {
      const prev = adminUsers.get(uid) || {};
      const record = {
        uid,
        email,
        displayName: prev.displayName || displayName,
        department: 'super_admin',
        role: 'super_admin',
        status: 'active',
        permissions: [...ALL_ADMIN_PERMISSIONS],
        mfaEnrolled,
        mfaMethod,
        createdAt: prev.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString()
      };
      adminUsers.set(uid, record);
      return record;
    },
    setCustomUserClaims: async (uid, claims) => {
      customClaimsByUid.set(uid, { ...claims });
    },
    writeBootstrapLock: async (uid, email) => {
      systemDocs.set('superAdminBootstrap', {
        completed: true,
        disabled: true,
        ownerUid: uid,
        ownerEmail: email,
        completedAt: new Date().toISOString()
      });
    },
    writeAuditLog: async (entry) => {
      auditLogs.push(entry);
    }
  });

  const sessionDeps: SessionStatusDeps = {
    getAdminDoc: async (uid) => {
      const d = adminUsers.get(uid);
      return { exists: Boolean(d), data: d };
    },
    getBootstrapLock: async () => {
      const lock = systemDocs.get('superAdminBootstrap');
      return { exists: Boolean(lock), data: lock };
    },
    hasAnySuperAdminDoc: async (excludeUid) => {
      for (const [docUid, data] of adminUsers.entries()) {
        if (docUid !== excludeUid && data.role === 'super_admin' && data.status !== 'revoked') return true;
      }
      return false;
    },
    getAuthUser: async (uid) => ({
      uid,
      email: uid === ownerUid ? OWNER_BOOTSTRAP_EMAIL : 'rogue@example.com',
      emailVerified: true,
      disabled: false,
      displayName: uid === ownerUid ? 'Scrap Pay Owner' : 'Rogue User',
      customClaims: customClaimsByUid.get(uid) || {},
      multiFactor: { enrolledFactors: [] }
    }),
    touchAdminLogin: async () => {},
    isBootstrapSecretConfigured: () => true
  };

  // TEST 1: Initial owner session before bootstrap shows clean diagnostics (NOT internal [0]) and canBootstrapOwner=true
  const preSession = await evaluateAdminSessionWithDeps(
    makeCaller(ownerUid, OWNER_BOOTSTRAP_EMAIL),
    sessionDeps
  );
  results.push({
    id: 'BOOT-01',
    title: 'Owner Pre-Bootstrap Session Status Reports Clear Diagnostic & Eligible Bootstrap',
    passed:
      !preSession.isAdmin &&
      preSession.canBootstrapOwner &&
      preSession.code === 'SUPER_ADMIN_BOOTSTRAP_REQUIRED' &&
      !String(preSession.reason || '').includes('internal [0]'),
    details: `code=${preSession.code}, canBootstrapOwner=${preSession.canBootstrapOwner}`
  });

  // TEST 2: Arbitrary non-owner user is rejected even if they possess the bootstrap secret
  let rogueRejected = false;
  try {
    await executeOneTimeSuperAdminBootstrapWithDeps(
      makeCaller(rogueUid, 'rogue@example.com'),
      SERVER_SECRET,
      makeBootstrapDeps()
    );
  } catch (err: any) {
    rogueRejected = err?.code === 'OWNER_ONLY';
  }
  results.push({
    id: 'BOOT-02',
    title: 'Non-Owner User Rejected Even With Valid Bootstrap Secret',
    passed: rogueRejected && !adminUsers.has(rogueUid),
    details: `rogueRejected=${rogueRejected}`
  });

  // TEST 3: Owner with wrong bootstrap secret is rejected
  let wrongSecretRejected = false;
  try {
    await executeOneTimeSuperAdminBootstrapWithDeps(
      makeCaller(ownerUid, OWNER_BOOTSTRAP_EMAIL),
      'wrong-secret-attempt',
      makeBootstrapDeps()
    );
  } catch (err: any) {
    wrongSecretRejected = err?.code === 'INVALID_BOOTSTRAP_SECRET';
  }
  results.push({
    id: 'BOOT-03',
    title: 'Owner With Invalid Bootstrap Secret Rejected',
    passed: wrongSecretRejected && !adminUsers.has(ownerUid),
    details: `wrongSecretRejected=${wrongSecretRejected}`
  });

  // TEST 4: Successful one-time owner bootstrap creates /adminUsers/{uid}, sets super_admin: true claim, and locks bootstrap
  const bootOutcome = await executeOneTimeSuperAdminBootstrapWithDeps(
    makeCaller(ownerUid, OWNER_BOOTSTRAP_EMAIL),
    SERVER_SECRET,
    makeBootstrapDeps()
  );
  const storedDoc = adminUsers.get(ownerUid);
  const storedClaims = customClaimsByUid.get(ownerUid);
  const lockDoc = systemDocs.get('superAdminBootstrap');
  results.push({
    id: 'BOOT-04',
    title: 'One-Time Bootstrap Creates /adminUsers/{uid}, Assigns super_admin: true Claim & Locks Permanently',
    passed:
      bootOutcome.success &&
      storedDoc?.email === OWNER_BOOTSTRAP_EMAIL &&
      storedDoc?.department === 'super_admin' &&
      storedDoc?.role === 'super_admin' &&
      storedDoc?.status === 'active' &&
      Array.isArray(storedDoc?.permissions) &&
      storedDoc.permissions.length === ALL_ADMIN_PERMISSIONS.length &&
      storedClaims?.super_admin === true &&
      lockDoc?.completed === true &&
      lockDoc?.disabled === true,
    details: `role=${storedDoc?.role}, dept=${storedDoc?.department}, claim=${storedClaims?.super_admin}, lockDisabled=${lockDoc?.disabled}`
  });

  // TEST 5: Subsequent bootstrap attempt is permanently disabled after completion
  let replayBlocked = false;
  try {
    await executeOneTimeSuperAdminBootstrapWithDeps(
      makeCaller(ownerUid, OWNER_BOOTSTRAP_EMAIL),
      SERVER_SECRET,
      makeBootstrapDeps()
    );
  } catch (err: any) {
    replayBlocked = err?.code === 'BOOTSTRAP_DISABLED';
  }
  results.push({
    id: 'BOOT-05',
    title: 'One-Time Bootstrap Is Permanently Disabled After Successful Completion',
    passed: replayBlocked,
    details: `replayBlocked=${replayBlocked}`
  });

  // TEST 6: Stale token before refresh signals TOKEN_REFRESH_REQUIRED; fresh token authorizes Super Admin & unlocks invitations tab
  const staleSession = await evaluateAdminSessionWithDeps(
    {
      ...makeCaller(ownerUid, OWNER_BOOTSTRAP_EMAIL),
      token: { uid: ownerUid, email: OWNER_BOOTSTRAP_EMAIL, email_verified: true } as any
    },
    sessionDeps
  );
  const freshSession = await evaluateAdminSessionWithDeps(
    makeCaller(ownerUid, OWNER_BOOTSTRAP_EMAIL),
    sessionDeps
  );
  const unlockedTabs = getAllowedAdminTabs(freshSession.adminProfile as AdminUserRecord);
  results.push({
    id: 'BOOT-06',
    title: 'Refreshed Super Admin Login Passes Claims/Status Check & Unlocks Department Invitations',
    passed:
      !staleSession.isAdmin &&
      staleSession.tokenRefreshRequired === true &&
      freshSession.isAdmin === true &&
      freshSession.adminProfile?.role === 'super_admin' &&
      unlockedTabs.includes('admin_accounts'),
    details: `staleRefreshNeeded=${staleSession.tokenRefreshRequired}, freshIsAdmin=${freshSession.isAdmin}, inviteTab=${unlockedTabs.includes('admin_accounts')}`
  });

  // TEST 7: Super Admin seat capacity supports primary owner + 2 invited co-Super Admins (3 max seats)
  const superSeatLimit = ADMIN_SEAT_LIMITS.super_admin;
  results.push({
    id: 'BOOT-07',
    title: 'Super Admin Seat Capacity Supports Primary Owner Plus 2 Co-Super Admins (3 Seats Max)',
    passed: superSeatLimit === 3 && OWNER_BOOTSTRAP_EMAIL === 'scrappay.business@gmail.com',
    details: `ADMIN_SEAT_LIMITS.super_admin=${superSeatLimit}, owner=${OWNER_BOOTSTRAP_EMAIL}`
  });

  // TEST 8-10: Unanimous 3-of-3 Super Admin Revocation Quorum Enforcement
  const {
    createRevocationRequestWithDeps,
    approveRevocationRequestWithDeps
  } = await import('../server/adminRoutes.ts');

  const sa1Uid = 'uid_sa_1';
  const sa2Uid = 'uid_sa_2';
  const sa3Uid = 'uid_sa_3';
  const targetFinUid = 'uid_fin_target';

  const quorumAdmins = new Map<string, Record<string, any>>([
    [sa1Uid, { uid: sa1Uid, email: OWNER_BOOTSTRAP_EMAIL, displayName: 'Owner SA', role: 'super_admin', department: 'super_admin', status: 'active' }],
    [sa2Uid, { uid: sa2Uid, email: 'omiscrap02620@gmail.com', displayName: 'Om SA', role: 'super_admin', department: 'super_admin', status: 'active' }],
    [sa3Uid, { uid: sa3Uid, email: 'co3@scrappay.in', displayName: 'Co3 SA', role: 'super_admin', department: 'super_admin', status: 'active' }],
    [targetFinUid, { uid: targetFinUid, email: 'fin@scrappay.in', displayName: 'Finance Admin', role: 'financial_admin', department: 'finance', status: 'active' }]
  ]);
  const revRequests = new Map<string, any>();
  let executedCount = 0;

  const revDeps: any = {
    getTargetAdmin: async (uid: string) => quorumAdmins.get(uid) || null,
    isActiveSuperAdmin: async (uid: string) => {
      const a = quorumAdmins.get(uid);
      return Boolean(a && a.role === 'super_admin' && a.status === 'active');
    },
    listActiveSuperAdminUids: async () =>
      Array.from(quorumAdmins.values())
        .filter((a) => a.role === 'super_admin' && a.status === 'active')
        .map((a) => a.uid),
    hasPendingRequestForTargetAction: async (tUid: string, act: string) =>
      Array.from(revRequests.values()).some(
        (r) => r.targetUid === tUid && r.actionType === act && r.status === 'pending_approvals'
      ),
    saveNewRequest: async (r: any) => {
      revRequests.set(r.id, r);
    },
    getRequestById: async (id: string) => revRequests.get(id) || null,
    updateRequestDoc: async (id: string, patch: any) => {
      const prev = revRequests.get(id);
      if (prev) revRequests.set(id, { ...prev, ...patch });
    },
    executeTargetRevocation: async ({ targetUid, actionType }: any) => {
      executedCount++;
      const t = quorumAdmins.get(targetUid);
      if (t) quorumAdmins.set(targetUid, { ...t, status: actionType === 'revoke' ? 'revoked' : 'suspended' });
    },
    writeAuditLog: async (entry: any) => {
      auditLogs.push(entry);
    }
  };

  const callerFor = (uid: string) => {
    const a = quorumAdmins.get(uid)!;
    return {
      uid,
      email: a.email,
      displayName: a.displayName,
      role: a.role,
      department: a.department,
      reauthenticated: true,
      mfaVerified: true
    };
  };

  const propRes = await createRevocationRequestWithDeps(
    callerFor(sa1Uid),
    { targetUid: targetFinUid, actionType: 'revoke', reason: 'Offboarding finance administrator seat' },
    revDeps
  );

  // Proposer cannot self-approve their own proposal (SELF_APPROVAL_FORBIDDEN); request starts at 0/2 eligible peers
  let selfApprovalBlocked = false;
  try {
    await approveRevocationRequestWithDeps(callerFor(sa1Uid), { requestId: propRes.request.id }, revDeps);
  } catch (err: any) {
    selfApprovalBlocked = err?.code === 'SELF_APPROVAL_FORBIDDEN';
  }

  results.push({
    id: 'QUORUM-01',
    title: 'Proposal Starts 0/2 Independent Peers & Strictly Blocks Proposer Self-Approval',
    passed:
      propRes.request.status === 'pending_approvals' &&
      propRes.request.approvals.length === 0 &&
      propRes.request.requiredApprovals === 2 &&
      executedCount === 0 &&
      selfApprovalBlocked &&
      quorumAdmins.get(targetFinUid)?.status === 'active',
    details: `status=${propRes.request.status}, approvals=0/${propRes.request.requiredApprovals}, selfBlocked=${selfApprovalBlocked}, targetStatus=${quorumAdmins.get(targetFinUid)?.status}`
  });

  // 1st independent peer Super Admin (SA2) approves -> 1/2 pending, NOT executed yet, and duplicate SA2 vote blocked
  const step2 = await approveRevocationRequestWithDeps(callerFor(sa2Uid), { requestId: propRes.request.id }, revDeps);
  let dupPeerBlocked = false;
  try {
    await approveRevocationRequestWithDeps(callerFor(sa2Uid), { requestId: propRes.request.id }, revDeps);
  } catch (err: any) {
    dupPeerBlocked = err?.code === 'ALREADY_APPROVED';
  }
  results.push({
    id: 'QUORUM-02',
    title: 'First Independent Peer Approval Reaches 1/2 Pending & Blocks Duplicate Vote',
    passed:
      !step2.executed &&
      step2.request.status === 'pending_approvals' &&
      step2.request.approvals.length === 1 &&
      dupPeerBlocked &&
      executedCount === 0 &&
      quorumAdmins.get(targetFinUid)?.status === 'active',
    details: `executed=${step2.executed}, approvals=${step2.request.approvals.length}/2, dupBlocked=${dupPeerBlocked}`
  });

  // 2nd independent peer Super Admin (SA3) approves -> 2/2 peer quorum met -> executes revocation immediately
  const step3 = await approveRevocationRequestWithDeps(callerFor(sa3Uid), { requestId: propRes.request.id }, revDeps);
  results.push({
    id: 'QUORUM-03',
    title: 'Unanimous Peer Quorum (2/2 Independent Super Admins) Executes Role Revocation Atomically',
    passed:
      step3.executed &&
      step3.request.status === 'executed' &&
      step3.request.approvals.length === 2 &&
      executedCount === 1 &&
      quorumAdmins.get(targetFinUid)?.status === 'revoked',
    details: `executed=${step3.executed}, approvals=${step3.request.approvals.length}/2, targetStatus=${quorumAdmins.get(targetFinUid)?.status}`
  });

  // TEST 11-14: Dual-Audience Scrap Rates (Customer vs Picker Boy) & >=1 Super Admin Approval
  const customerCopperId = buildDualScrapRateDocId('customer', 'Copper');
  const pickerCopperId = buildDualScrapRateDocId('picker', 'Copper');

  const dualParsed = buildDualScrapRateListsFromDocs([
    { id: customerCopperId, data: { audience: 'customer', category: 'Copper', pricePerKg: 545, active: true } },
    { id: pickerCopperId, data: { audience: 'picker', category: 'Copper', pricePerKg: 505, active: true } }
  ]);
  const parsedCustomerCopper = dualParsed.customerRates.find((r) => r.category === 'Copper')?.pricePerKg;
  const parsedPickerCopper = dualParsed.pickerRates.find((r) => r.category === 'Copper')?.pricePerKg;
  results.push({
    id: 'RATE-01',
    title: 'Dual Scrap Rate Schedules Isolate Customer / User Rates From Picker Boy Rates',
    passed:
      customerCopperId === 'customer_copper' &&
      pickerCopperId === 'picker_copper' &&
      parsedCustomerCopper === 545 &&
      parsedPickerCopper === 505,
    details: `customerCopper=${parsedCustomerCopper}, pickerCopper=${parsedPickerCopper}`
  });

  const liveScrapRates = new Map<string, any>([
    ['customer_iron', { id: 'customer_iron', audience: 'customer', category: 'Iron', pricePerKg: 32, active: true }],
    ['picker_iron', { id: 'picker_iron', audience: 'picker', category: 'Iron', pricePerKg: 30, active: true }]
  ]);
  const rateChangeRequests = new Map<string, any>();
  const rateAuditLogs: Array<Record<string, any>> = [];

  const rateDeps: ScrapRateGovernanceDeps = {
    getCurrentRateDoc: async (docId, _cat, audience) => {
      const existing = liveScrapRates.get(docId);
      if (existing) return { pricePerKg: existing.pricePerKg, active: existing.active !== false };
      return { pricePerKg: audience === 'customer' ? 32 : 30, active: true };
    },
    saveRateChangeRequest: async (reqDoc) => {
      rateChangeRequests.set(reqDoc.id, reqDoc);
    },
    getRateChangeRequest: async (requestId) => rateChangeRequests.get(requestId) || null,
    applyApprovedRateAndCloseRequest: async ({
      requestId,
      rateDocId,
      audience,
      category,
      pricePerKg,
      active,
      approverUid,
      approverEmail,
      reviewNote,
      nowIso,
      approvalEntry
    }) => {
      liveScrapRates.set(rateDocId, {
        id: rateDocId,
        audience,
        category,
        pricePerKg,
        active,
        approvedBySuperAdminUid: approverUid,
        approvedBySuperAdminEmail: approverEmail,
        approvedAt: nowIso,
        rateChangeRequestId: requestId,
        updatedAt: nowIso
      });
      const existingReq = rateChangeRequests.get(requestId);
      const updated = {
        ...existingReq,
        approvals: [...(existingReq?.approvals || []), approvalEntry],
        status: 'approved',
        reviewedBySuperAdminUid: approverUid,
        reviewedBySuperAdminEmail: approverEmail,
        reviewNote,
        approvedAt: nowIso,
        updatedAt: nowIso
      };
      rateChangeRequests.set(requestId, updated);
      return updated;
    },
    rejectRateChangeRequest: async ({ requestId, reviewerUid, reviewerEmail, reviewNote, nowIso }) => {
      const existingReq = rateChangeRequests.get(requestId);
      const updated = {
        ...existingReq,
        status: 'rejected',
        reviewedBySuperAdminUid: reviewerUid,
        reviewedBySuperAdminEmail: reviewerEmail,
        reviewNote,
        rejectedAt: nowIso,
        updatedAt: nowIso
      };
      rateChangeRequests.set(requestId, updated);
      return updated;
    },
    writeAuditLog: async (entry) => {
      rateAuditLogs.push(entry);
    }
  };

  const financeCaller = {
    uid: 'uid_fin_rate',
    email: 'finance@scrappay.in',
    displayName: 'Finance Dept Admin',
    role: 'financial_admin' as const,
    department: 'finance' as const,
    reauthenticated: true,
    mfaVerified: false
  };
  const superAdminCaller = {
    uid: 'uid_sa_rate',
    email: OWNER_BOOTSTRAP_EMAIL,
    displayName: 'ScrapPay Super Admin',
    role: 'super_admin' as const,
    department: 'super_admin' as const,
    reauthenticated: true,
    mfaVerified: false
  };

  // RATE-02: Finance Admin proposes Customer Iron rate increase 32 -> 37; live rate must remain 32 until approved
  const custProposal = await proposeScrapRateChangeWithDeps(
    financeCaller,
    { audience: 'customer', category: 'Iron', proposedPricePerKg: 37, proposedActive: true, reason: 'Q4 Customer rate revision' },
    rateDeps
  );
  results.push({
    id: 'RATE-02',
    title: 'Financial Admin Scrap Rate Proposal Stays Pending Without Altering Live Rates',
    passed:
      custProposal.request.status === 'pending_super_admin' &&
      custProposal.request.requiredSuperAdminApprovals === 1 &&
      custProposal.request.audience === 'customer' &&
      liveScrapRates.get('customer_iron')?.pricePerKg === 32 &&
      liveScrapRates.get('picker_iron')?.pricePerKg === 30,
    details: `status=${custProposal.request.status}, liveCustomerIron=${liveScrapRates.get('customer_iron')?.pricePerKg}`
  });

  // RATE-03: Non-Super-Admin (Financial Admin) cannot approve own/any rate change request
  let finApprovalDenied = false;
  try {
    await reviewScrapRateChangeWithDeps(
      financeCaller,
      { requestId: custProposal.request.id, decision: 'approved' },
      rateDeps
    );
  } catch (err: any) {
    finApprovalDenied = err?.code === 'SUPER_ADMIN_ONLY';
  }
  const hasDeniedRateLog = rateAuditLogs.some(
    (l) => l.action === 'REVIEW_SCRAP_RATE_CHANGE' && l.status === 'denied'
  );
  results.push({
    id: 'RATE-03',
    title: 'Non-Super-Admin Approval Attempt Rejected (SUPER_ADMIN_ONLY) & Logged',
    passed: finApprovalDenied && hasDeniedRateLog && liveScrapRates.get('customer_iron')?.pricePerKg === 32,
    details: `finApprovalDenied=${finApprovalDenied}, deniedAuditLogged=${hasDeniedRateLog}`
  });

  // RATE-04: Single (>= 1) Super Admin approves Customer Iron rate AND Picker Boy Iron rate separately
  const pickerProposal = await proposeScrapRateChangeWithDeps(
    financeCaller,
    { audience: 'picker', category: 'Iron', proposedPricePerKg: 34, proposedActive: true, reason: 'Picker payout adjustment' },
    rateDeps
  );
  const approvedCust = await reviewScrapRateChangeWithDeps(
    superAdminCaller,
    { requestId: custProposal.request.id, decision: 'approved', reviewNote: 'Verified customer Iron rate' },
    rateDeps
  );
  const approvedPicker = await reviewScrapRateChangeWithDeps(
    superAdminCaller,
    { requestId: pickerProposal.request.id, decision: 'approved', reviewNote: 'Verified picker Iron rate' },
    rateDeps
  );
  results.push({
    id: 'RATE-04',
    title: 'Single (>= 1) Super Admin Approval Publishes Customer & Picker Boy Rates Independently',
    passed:
      approvedCust.published &&
      approvedCust.request.status === 'approved' &&
      approvedPicker.published &&
      approvedPicker.request.status === 'approved' &&
      liveScrapRates.get('customer_iron')?.pricePerKg === 37 &&
      liveScrapRates.get('picker_iron')?.pricePerKg === 34,
    details: `liveCustomerIron=${liveScrapRates.get('customer_iron')?.pricePerKg}, livePickerIron=${liveScrapRates.get('picker_iron')?.pricePerKg}`
  });

  // TEST 15-18: Self-Service Role Revoke + Unrevoke + Signed Gmail Link Quorum Approvals
  const nodeCrypto = await import('node:crypto');
  const {
    createSelfRevocationOrUnrevokeRequestWithDeps,
    processEmailApprovalActionWithDeps
  } = await import('../server/adminRoutes.ts');

  const pickerAdminUid = 'uid_picker_dept';
  const unrevAdmins = new Map<string, Record<string, any>>([
    [sa1Uid, { uid: sa1Uid, email: OWNER_BOOTSTRAP_EMAIL, displayName: 'Owner SA', role: 'super_admin', department: 'super_admin', status: 'active' }],
    [sa2Uid, { uid: sa2Uid, email: 'omiscrap02620@gmail.com', displayName: 'Om SA', role: 'super_admin', department: 'super_admin', status: 'active' }],
    [sa3Uid, { uid: sa3Uid, email: 'co3@scrappay.in', displayName: 'Co3 SA', role: 'super_admin', department: 'super_admin', status: 'active' }],
    [pickerAdminUid, { uid: pickerAdminUid, email: 'picker-lead@scrappay.in', displayName: 'Picker Dept Lead', role: 'picker_admin', department: 'picker', status: 'active' }]
  ]);
  const unrevRequests = new Map<string, any>();
  const emailTokens = new Map<string, any>();
  const hashHex = (raw: string) => nodeCrypto.createHash('sha256').update(raw).digest('hex');

  const mintTokenForSa = (requestId: string, saUid: string, expired = false) => {
    const raw = nodeCrypto.randomBytes(24).toString('hex');
    const tokenHash = hashHex(raw);
    const sa = unrevAdmins.get(saUid)!;
    emailTokens.set(tokenHash, {
      tokenHash,
      requestId,
      recipientUid: saUid,
      recipientEmail: sa.email,
      usedAt: null,
      expiresAt: new Date(Date.now() + (expired ? -60_000 : 86_400_000)).toISOString()
    });
    return raw;
  };

  const unrevQuorumDeps: any = {
    getTargetAdmin: async (uid: string) => unrevAdmins.get(uid) || null,
    isActiveSuperAdmin: async (uid: string) => {
      const a = unrevAdmins.get(uid);
      return Boolean(a && a.role === 'super_admin' && a.status === 'active');
    },
    listActiveSuperAdminUids: async () =>
      Array.from(unrevAdmins.values())
        .filter((a) => a.role === 'super_admin' && a.status === 'active')
        .map((a) => a.uid),
    countActiveSuperAdmins: async () =>
      Array.from(unrevAdmins.values()).filter((a) => a.role === 'super_admin' && a.status === 'active').length,
    hasPendingRequestForTargetAction: async (tUid: string, act: string) =>
      Array.from(unrevRequests.values()).some(
        (r) => r.targetUid === tUid && r.actionType === act && r.status === 'pending_approvals'
      ),
    saveNewRequest: async (r: any) => {
      unrevRequests.set(r.id, r);
    },
    getRequestById: async (id: string) => unrevRequests.get(id) || null,
    updateRequestDoc: async (id: string, patch: any) => {
      const prev = unrevRequests.get(id);
      if (prev) unrevRequests.set(id, { ...prev, ...patch });
    },
    invalidateSiblingEmailTokens: async (requestId: string, excludeHash?: string) => {
      const now = new Date().toISOString();
      for (const [k, rec] of emailTokens.entries()) {
        if (rec.requestId === requestId && k !== excludeHash && !rec.usedAt) {
          emailTokens.set(k, { ...rec, usedAt: now, decision: 'invalidated' });
        }
      }
    },
    executeTargetRevocation: async ({ targetUid, actionType }: any) => {
      const t = unrevAdmins.get(targetUid);
      if (!t) return;
      unrevAdmins.set(targetUid, {
        ...t,
        status: actionType === 'unrevoke' ? 'active' : actionType === 'revoke' ? 'revoked' : 'suspended'
      });
    },
    writeAuditLog: async () => {}
  };

  const makeEmailDeps = () => ({
    getEmailTokenRecord: async (tokenHash: string) => emailTokens.get(tokenHash) || null,
    markEmailTokenUsed: async (tokenHash: string, decision: 'approve' | 'reject', usedAt: string) => {
      const rec = emailTokens.get(tokenHash);
      if (rec) emailTokens.set(tokenHash, { ...rec, usedAt, decision });
    },
    getSuperAdminProfile: async (uid: string) => (unrevAdmins.get(uid) as any) || null,
    rejectRequestDoc: async ({ requestId, rejectedByUid, rejectedByEmail, reason, nowIso }: any) => {
      const prev = unrevRequests.get(requestId);
      const next = { ...prev, status: 'rejected', rejectedByUid, rejectedByEmail, rejectionReason: reason, updatedAt: nowIso };
      unrevRequests.set(requestId, next);
      return next;
    },
    quorumDeps: unrevQuorumDeps
  });

  // UNREV-01: Any active role requests self-revoke (0/3), all 3 Super Admins approve via Gmail links -> revoked at 3/3
  const selfRev = await createSelfRevocationOrUnrevokeRequestWithDeps(
    { uid: pickerAdminUid, email: 'picker-lead@scrappay.in', displayName: 'Picker Dept Lead', reauthenticated: true, mfaVerified: false },
    { actionType: 'revoke', reason: 'Stepping down from picker admin role' },
    unrevQuorumDeps
  );
  let dupSelfBlocked = false;
  try {
    await createSelfRevocationOrUnrevokeRequestWithDeps(
      { uid: pickerAdminUid, email: 'picker-lead@scrappay.in', displayName: 'Picker Dept Lead', reauthenticated: true, mfaVerified: false },
      { actionType: 'revoke', reason: 'Duplicate request attempt' },
      unrevQuorumDeps
    );
  } catch (err: any) {
    dupSelfBlocked = err?.code === 'PENDING_REQUEST_EXISTS';
  }
  const revTok1 = mintTokenForSa(selfRev.request.id, sa1Uid);
  const revTok2 = mintTokenForSa(selfRev.request.id, sa2Uid);
  const revTok3 = mintTokenForSa(selfRev.request.id, sa3Uid);
  const gRev1 = await processEmailApprovalActionWithDeps(
    { requestId: selfRev.request.id, rawToken: revTok1, decision: 'approve', signedInCallerEmail: OWNER_BOOTSTRAP_EMAIL, signedInCallerUid: sa1Uid, reauthenticated: true, explicitConfirmed: true },
    makeEmailDeps()
  );
  const gRev2 = await processEmailApprovalActionWithDeps(
    { requestId: selfRev.request.id, rawToken: revTok2, decision: 'approve', signedInCallerEmail: 'omiscrap02620@gmail.com', signedInCallerUid: sa2Uid, reauthenticated: true, explicitConfirmed: true },
    makeEmailDeps()
  );
  const stillActiveBeforeThird = unrevAdmins.get(pickerAdminUid)?.status === 'active';
  const gRev3 = await processEmailApprovalActionWithDeps(
    { requestId: selfRev.request.id, rawToken: revTok3, decision: 'approve', signedInCallerEmail: 'co3@scrappay.in', signedInCallerUid: sa3Uid, reauthenticated: true, explicitConfirmed: true },
    makeEmailDeps()
  );
  results.push({
    id: 'UNREV-01',
    title: 'Self-Revoke Request Starts 0/3, Blocks Duplicates & Revokes Only After All 3 Super Admin Gmail Approvals',
    passed:
      selfRev.request.requestOrigin === 'self_service' &&
      selfRev.request.approvals.length === 0 &&
      dupSelfBlocked &&
      !gRev1.executed &&
      !gRev2.executed &&
      stillActiveBeforeThird &&
      gRev3.executed &&
      gRev3.request.approvals.every((a) => a.channel === 'gmail_link') &&
      unrevAdmins.get(pickerAdminUid)?.status === 'revoked',
    details: `dupBlocked=${dupSelfBlocked}, activeAt2=${stillActiveBeforeThird}, statusAfter3=${unrevAdmins.get(pickerAdminUid)?.status}`
  });

  // UNREV-02: Revoked role submits self-unrevoke request (0/3); all 3 Super Admins approve via Gmail links -> restored to active
  const selfUnrev = await createSelfRevocationOrUnrevokeRequestWithDeps(
    { uid: pickerAdminUid, email: 'picker-lead@scrappay.in', displayName: 'Picker Dept Lead', reauthenticated: true, mfaVerified: false },
    { actionType: 'unrevoke', reason: 'Returning after credential rotation' },
    unrevQuorumDeps
  );
  const unTok1 = mintTokenForSa(selfUnrev.request.id, sa1Uid);
  const unTok2 = mintTokenForSa(selfUnrev.request.id, sa2Uid);
  const unTok3 = mintTokenForSa(selfUnrev.request.id, sa3Uid);
  const gUnrev1 = await processEmailApprovalActionWithDeps(
    { requestId: selfUnrev.request.id, rawToken: unTok1, decision: 'approve', signedInCallerEmail: OWNER_BOOTSTRAP_EMAIL, signedInCallerUid: sa1Uid, reauthenticated: true, explicitConfirmed: true },
    makeEmailDeps()
  );
  const gUnrev2 = await processEmailApprovalActionWithDeps(
    { requestId: selfUnrev.request.id, rawToken: unTok2, decision: 'approve', signedInCallerEmail: 'omiscrap02620@gmail.com', signedInCallerUid: sa2Uid, reauthenticated: true, explicitConfirmed: true },
    makeEmailDeps()
  );
  const stillRevokedBeforeThird = unrevAdmins.get(pickerAdminUid)?.status === 'revoked';
  const gUnrev3 = await processEmailApprovalActionWithDeps(
    { requestId: selfUnrev.request.id, rawToken: unTok3, decision: 'approve', signedInCallerEmail: 'co3@scrappay.in', signedInCallerUid: sa3Uid, reauthenticated: true, explicitConfirmed: true },
    makeEmailDeps()
  );
  results.push({
    id: 'UNREV-02',
    title: 'Revoked Role Self-Unrevoke Dispatches 0/3 Request & Restores Active Access After All 3 Super Admin Gmail Approvals',
    passed:
      selfUnrev.request.actionType === 'unrevoke' &&
      !gUnrev1.executed &&
      !gUnrev2.executed &&
      stillRevokedBeforeThird &&
      gUnrev3.executed &&
      gUnrev3.request.status === 'executed' &&
      unrevAdmins.get(pickerAdminUid)?.status === 'active',
    details: `revokedAt2=${stillRevokedBeforeThird}, restoredStatus=${unrevAdmins.get(pickerAdminUid)?.status}`
  });

  // UNREV-03: Replay, expired link, unauthenticated, explicit confirmation, reauth, email match, and sibling invalidation
  const badProp = await createSelfRevocationOrUnrevokeRequestWithDeps(
    { uid: pickerAdminUid, email: 'picker-lead@scrappay.in', displayName: 'Picker Dept Lead', reauthenticated: true, mfaVerified: false },
    { actionType: 'revoke', reason: 'Security token validation test' },
    unrevQuorumDeps
  );
  const validTok = mintTokenForSa(badProp.request.id, sa1Uid);
  const siblingTok = mintTokenForSa(badProp.request.id, sa3Uid);
  const expiredTok = mintTokenForSa(badProp.request.id, sa2Uid, true);
  let noConfirmBlocked = false;
  try {
    await processEmailApprovalActionWithDeps(
      { requestId: badProp.request.id, rawToken: validTok, decision: 'approve', signedInCallerEmail: OWNER_BOOTSTRAP_EMAIL, reauthenticated: true, explicitConfirmed: false },
      makeEmailDeps()
    );
  } catch (err: any) {
    noConfirmBlocked = err?.code === 'EXPLICIT_CONFIRMATION_REQUIRED';
  }
  let noReauthBlocked = false;
  try {
    await processEmailApprovalActionWithDeps(
      { requestId: badProp.request.id, rawToken: validTok, decision: 'approve', signedInCallerEmail: OWNER_BOOTSTRAP_EMAIL, reauthenticated: false, explicitConfirmed: true },
      makeEmailDeps()
    );
  } catch (err: any) {
    noReauthBlocked = err?.code === 'REAUTH_REQUIRED';
  }
  let anonBlocked = false;
  try {
    await processEmailApprovalActionWithDeps(
      { requestId: badProp.request.id, rawToken: validTok, decision: 'approve', signedInCallerEmail: null, reauthenticated: true, explicitConfirmed: true },
      makeEmailDeps()
    );
  } catch (err: any) {
    anonBlocked = err?.code === 'SUPER_ADMIN_SIGNIN_REQUIRED';
  }
  let mismatchBlocked = false;
  try {
    await processEmailApprovalActionWithDeps(
      { requestId: badProp.request.id, rawToken: validTok, decision: 'approve', signedInCallerEmail: 'picker-lead@scrappay.in', reauthenticated: true, explicitConfirmed: true },
      makeEmailDeps()
    );
  } catch (err: any) {
    mismatchBlocked = err?.code === 'EMAIL_MISMATCH';
  }
  let expiredBlocked = false;
  try {
    await processEmailApprovalActionWithDeps(
      { requestId: badProp.request.id, rawToken: expiredTok, decision: 'approve', signedInCallerEmail: 'omiscrap02620@gmail.com', reauthenticated: true, explicitConfirmed: true },
      makeEmailDeps()
    );
  } catch (err: any) {
    expiredBlocked = err?.code === 'TOKEN_EXPIRED';
  }
  // Reject via sa1 -> marks validTok used AND invalidates siblingTok
  await processEmailApprovalActionWithDeps(
    { requestId: badProp.request.id, rawToken: validTok, decision: 'reject', signedInCallerEmail: OWNER_BOOTSTRAP_EMAIL, signedInCallerUid: sa1Uid, reauthenticated: true, explicitConfirmed: true },
    makeEmailDeps()
  );
  let replayTokenBlocked = false;
  try {
    await processEmailApprovalActionWithDeps(
      { requestId: badProp.request.id, rawToken: validTok, decision: 'approve', signedInCallerEmail: OWNER_BOOTSTRAP_EMAIL, signedInCallerUid: sa1Uid, reauthenticated: true, explicitConfirmed: true },
      makeEmailDeps()
    );
  } catch (err: any) {
    replayTokenBlocked = err?.code === 'TOKEN_ALREADY_USED';
  }
  let siblingInvalidated = false;
  try {
    await processEmailApprovalActionWithDeps(
      { requestId: badProp.request.id, rawToken: siblingTok, decision: 'approve', signedInCallerEmail: 'co3@scrappay.in', signedInCallerUid: sa3Uid, reauthenticated: true, explicitConfirmed: true },
      makeEmailDeps()
    );
  } catch (err: any) {
    siblingInvalidated = err?.code === 'TOKEN_ALREADY_USED';
  }
  results.push({
    id: 'UNREV-03',
    title: 'Gmail Links Enforce Confirmation, Re-Auth, Sign-In, Email Match, Replay, Sibling Invalidation & Expiry',
    passed: noConfirmBlocked && noReauthBlocked && anonBlocked && mismatchBlocked && replayTokenBlocked && siblingInvalidated && expiredBlocked,
    details: `noConfirm=${noConfirmBlocked}, noReauth=${noReauthBlocked}, anon=${anonBlocked}, mismatch=${mismatchBlocked}, replay=${replayTokenBlocked}, siblingInvalidated=${siblingInvalidated}, expired=${expiredBlocked}`
  });

  // UNREV-04: Deadlock-safe Super Admin unrevoke adapts quorum to remaining active Super Admins (2/2) and restores co-Super Admin
  unrevAdmins.set(sa3Uid, { ...unrevAdmins.get(sa3Uid)!, status: 'revoked' });
  const saUnrev = await createSelfRevocationOrUnrevokeRequestWithDeps(
    { uid: sa3Uid, email: 'co3@scrappay.in', displayName: 'Co3 SA', reauthenticated: true, mfaVerified: false },
    { actionType: 'unrevoke', reason: 'Restoring 3rd Super Admin seat' },
    unrevQuorumDeps
  );
  const saTok1 = mintTokenForSa(saUnrev.request.id, sa1Uid);
  const saTok2 = mintTokenForSa(saUnrev.request.id, sa2Uid);
  const saStep1 = await processEmailApprovalActionWithDeps(
    { requestId: saUnrev.request.id, rawToken: saTok1, decision: 'approve', signedInCallerEmail: OWNER_BOOTSTRAP_EMAIL, signedInCallerUid: sa1Uid, reauthenticated: true, explicitConfirmed: true },
    makeEmailDeps()
  );
  const saStep2 = await processEmailApprovalActionWithDeps(
    { requestId: saUnrev.request.id, rawToken: saTok2, decision: 'approve', signedInCallerEmail: 'omiscrap02620@gmail.com', signedInCallerUid: sa2Uid, reauthenticated: true, explicitConfirmed: true },
    makeEmailDeps()
  );
  results.push({
    id: 'UNREV-04',
    title: 'Deadlock-Safe Super Admin Unrevoke Uses Remaining Active Super Admins (2/2) Without Deadlock',
    passed:
      saUnrev.request.requiredApprovals === 2 &&
      !saStep1.executed &&
      saStep2.executed &&
      unrevAdmins.get(sa3Uid)?.status === 'active',
    details: `required=${saUnrev.request.requiredApprovals}, restoredSa3=${unrevAdmins.get(sa3Uid)?.status}`
  });

  // TEST 19: QUORUM-POLICY-01 (Explicit 0/1/2/3 seat policy behavior)
  const p3 = computeRequiredQuorumPolicy({ activeSuperAdminUids: ['a', 'b', 'c'], requestOrigin: 'super_admin', requestedByUid: 'a', targetUid: 'x', actionType: 'revoke' });
  const p2 = computeRequiredQuorumPolicy({ activeSuperAdminUids: ['a', 'b'], requestOrigin: 'super_admin', requestedByUid: 'a', targetUid: 'x', actionType: 'revoke' });
  const p1 = computeRequiredQuorumPolicy({ activeSuperAdminUids: ['a'], requestOrigin: 'super_admin', requestedByUid: 'a', targetUid: 'x', actionType: 'revoke' });
  const p0 = computeRequiredQuorumPolicy({ activeSuperAdminUids: [], requestOrigin: 'super_admin', requestedByUid: 'a', targetUid: 'x', actionType: 'revoke' });
  results.push({
    id: 'QUORUM-POLICY-01',
    title: 'Quorum Policy Adapts Across 3/2/1/0 Active Seats Without Self-Approval or Silent Lowering',
    passed:
      p3.canSatisfyPeerQuorum && p3.requiredApprovals === 2 &&
      p2.canSatisfyPeerQuorum && p2.requiredApprovals === 1 &&
      !p1.canSatisfyPeerQuorum &&
      !p0.canSatisfyPeerQuorum,
    details: `3seats=${p3.requiredApprovals}, 2seats=${p2.requiredApprovals}, 1seatBlocked=${!p1.canSatisfyPeerQuorum}, 0seatsBlocked=${!p0.canSatisfyPeerQuorum}`
  });

  // TEST 20: RECOV-01 (Owner Break-Glass Emergency Recovery)
  const RECOVERY_SECRET = 'break_glass_recovery_2026_secret!';
  const recAdmins = new Map<string, any>([
    [ownerUid, { uid: ownerUid, email: OWNER_BOOTSTRAP_EMAIL, status: 'suspended', role: 'super_admin' }],
    ['uid_bad_co', { uid: 'uid_bad_co', email: 'bad@scrappay.in', status: 'active', role: 'super_admin' }]
  ]);
  const recEvents: any[] = [];
  const recDeps = {
    getRecoverySecret: () => RECOVERY_SECRET,
    getAuthUser: async (uid: string) => ({
      uid,
      email: uid === ownerUid ? OWNER_BOOTSTRAP_EMAIL : 'rogue@example.com',
      emailVerified: true,
      displayName: 'Scrap Pay Owner',
      multiFactor: { enrolledFactors: [] }
    }),
    listAllSuperAdmins: async () => Array.from(recAdmins.values()),
    restoreSuperAdminSeat: async (uid: string) => {
      recAdmins.set(uid, { ...recAdmins.get(uid), status: 'active', role: 'super_admin' });
    },
    revokeCompromisedAdminSeat: async (uid: string) => {
      recAdmins.set(uid, { ...recAdmins.get(uid), status: 'revoked' });
    },
    saveRecoveryEvent: async (ev: any) => {
      recEvents.push(ev);
    },
    writeAuditLog: async (e: any) => {
      auditLogs.push(e);
    }
  };
  let nonOwnerRecBlocked = false;
  try {
    await executeEmergencyRecoveryWithDeps(
      makeCaller('uid_non_owner', 'rogue@example.com'),
      { recoverySecret: RECOVERY_SECRET, reason: 'Unauthorized attempt' },
      recDeps
    );
  } catch (err: any) {
    nonOwnerRecBlocked = err?.code === 'OWNER_RECOVERY_ONLY';
  }
  const recSuccess = await executeEmergencyRecoveryWithDeps(
    makeCaller(ownerUid, OWNER_BOOTSTRAP_EMAIL),
    { recoverySecret: RECOVERY_SECRET, reason: 'Owner account lockout emergency restore', compromisedSuperAdminUids: ['uid_bad_co'] },
    recDeps
  );
  results.push({
    id: 'RECOV-01',
    title: 'Break-Glass Recovery Restores Owner Seat, Revokes Compromised Seat & Blocks Non-Owner',
    passed:
      nonOwnerRecBlocked &&
      recSuccess.requiresTokenRefresh &&
      recAdmins.get(ownerUid)?.status === 'active' &&
      recAdmins.get('uid_bad_co')?.status === 'revoked' &&
      recEvents.length === 1,
    details: `nonOwnerBlocked=${nonOwnerRecBlocked}, ownerStatus=${recAdmins.get(ownerUid)?.status}, badCoStatus=${recAdmins.get('uid_bad_co')?.status}`
  });

  // TEST 21: FIN-01 (4-stage payout separation + high-value Super Admin co-approval + immutability)
  const wdStore = new Map<string, any>([
    ['WD-9001', {
      id: 'WD-9001',
      customerUid: 'cust_1',
      amount: 15000,
      status: 'pending_admin_review',
      maskedAccountNumber: '••••••••4321',
      accountHolderName: 'Asha Devi',
      ifscCode: 'SBIN0001234',
      requestedAt: new Date().toISOString()
    }]
  ]);
  const finDeps = {
    getLimits: async () => ({ ...DEFAULT_FINANCIAL_LIMITS, highValueThreshold: 10000, standardMaxAmount: 10000, dailyPayoutLimit: 50000, requireSeparatePreparerAndApprover: true }),
    getWithdrawal: async (id: string) => wdStore.get(id) || null,
    getTodaySettledOrApprovedTotal: async () => 0,
    updateWithdrawal: async (id: string, patch: any) => {
      wdStore.set(id, { ...wdStore.get(id), ...patch });
    },
    refundRejectedWithdrawal: async () => {},
    writeAuditLog: async (e: any) => {
      auditLogs.push(e);
    }
  };
  const pickerFinAttempt = await processWithdrawalStageWithDeps(
    { uid: 'picker_1', email: 'picker@scrappay.in', role: 'picker_admin', department: 'pickers', permissions: ROLE_PERMISSION_MATRIX.picker_admin, reauthenticated: true, mfaVerified: true },
    { withdrawalId: 'WD-9001', action: 'prepare' },
    finDeps
  ).then(() => false).catch((e) => e?.code === 'FORBIDDEN');

  const finPrepCaller = { uid: 'fin_prep', email: 'fin@scrappay.in', role: 'financial_admin' as const, department: 'finance' as const, permissions: ROLE_PERMISSION_MATRIX.financial_admin, reauthenticated: true, mfaVerified: true };
  await processWithdrawalStageWithDeps(finPrepCaller, { withdrawalId: 'WD-9001', action: 'prepare' }, finDeps);
  await processWithdrawalStageWithDeps(finPrepCaller, { withdrawalId: 'WD-9001', action: 'verify' }, finDeps);

  // Same preparer financial_admin cannot approve own prepared high-value payout
  const selfApproveFinBlocked = await processWithdrawalStageWithDeps(finPrepCaller, { withdrawalId: 'WD-9001', action: 'approve' }, finDeps)
    .then(() => false)
    .catch((e) => e?.code === 'SEPARATION_OF_DUTIES_VIOLATION');

  // Another approver moves it to awaiting_super_admin_co_approval (because ₹15,000 >= ₹10,000)
  const finApprover2 = { ...finPrepCaller, uid: 'fin_approver_2', email: 'fin2@scrappay.in' };
  const hvApprove = await processWithdrawalStageWithDeps(finApprover2, { withdrawalId: 'WD-9001', action: 'approve' }, finDeps);
  const prematurePayBlocked = await processWithdrawalStageWithDeps(finApprover2, { withdrawalId: 'WD-9001', action: 'mark_paid', payoutReference: 'UTR123456' }, finDeps)
    .then(() => false)
    .catch((e) => e?.code === 'INVALID_STATE');

  const saFinCaller = { uid: sa1Uid, email: OWNER_BOOTSTRAP_EMAIL, role: 'super_admin' as const, department: 'super_admin' as const, permissions: ALL_ADMIN_PERMISSIONS, reauthenticated: true, mfaVerified: true };
  const coAppRes = await processWithdrawalStageWithDeps(saFinCaller, { withdrawalId: 'WD-9001', action: 'co_approve' }, finDeps);
  const paidRes = await processWithdrawalStageWithDeps(finApprover2, { withdrawalId: 'WD-9001', action: 'mark_paid', payoutReference: 'UTR88776655' }, finDeps);
  const mutatePaidBlocked = await processWithdrawalStageWithDeps(saFinCaller, { withdrawalId: 'WD-9001', action: 'reject', reason: 'Cannot mutate completed' }, finDeps)
    .then(() => false)
    .catch((e) => e?.code === 'IMMUTABLE_FINAL_STATE');

  results.push({
    id: 'FIN-01',
    title: '4-Stage Payout Separation, High-Value Super Admin Co-Approval & Immutable Completed Payout Guard',
    passed:
      pickerFinAttempt &&
      selfApproveFinBlocked &&
      hvApprove.withdrawal.status === 'awaiting_super_admin_co_approval' &&
      prematurePayBlocked &&
      coAppRes.withdrawal.status === 'approved' &&
      paidRes.withdrawal.status === 'paid' &&
      mutatePaidBlocked,
    details: `pickerDenied=${pickerFinAttempt}, sepDuties=${selfApproveFinBlocked}, hvStatus=${hvApprove.withdrawal.status}, immutBlocked=${mutatePaidBlocked}`
  });

  // TEST 22: FIN-02 (Append-only Ledger Reversal + Daily Reconciliation Discrepancy Flag)
  const txsStore = new Map<string, any>([
    ['TX_ORIG_1', { id: 'TX_ORIG_1', uniqueTxId: 'TX_ORIG_1', userId: 'cust_1', type: 'credit', category: 'scrap_payout', amount: 500, createdAt: '2026-12-01T10:00:00.000Z' }]
  ]);
  const revBlockedForFin = await createLedgerAdjustmentWithDeps(
    finPrepCaller,
    { userId: 'cust_1', entryKind: 'reversal', direction: 'debit', amount: 100, referenceTransactionId: 'TX_ORIG_1', reason: 'Weight over-credit reversal' },
    { getOriginalTransaction: async (_u, id) => txsStore.get(id) || null, applyAppendOnlyAdjustment: async () => ({ newBalance: 400 }), writeAuditLog: async () => {} }
  ).then(() => false).catch((e) => e?.code === 'SUPER_ADMIN_CO_AUTH_REQUIRED');

  const revEntry = await createLedgerAdjustmentWithDeps(
    saFinCaller,
    { userId: 'cust_1', entryKind: 'reversal', direction: 'debit', amount: 100, referenceTransactionId: 'TX_ORIG_1', reason: 'Scale recalibration partial reversal' },
    {
      getOriginalTransaction: async (_u, id) => txsStore.get(id) || null,
      applyAppendOnlyAdjustment: async ({ txDoc }) => {
        txsStore.set(txDoc.id, txDoc);
        return { newBalance: 400 };
      },
      writeAuditLog: async () => {}
    }
  );
  const reconMissingUtr = computeDailyReconciliationSummary({
    dateKey: '2026-12-01',
    transactions: Array.from(txsStore.values()),
    withdrawals: [{ id: 'WD_BAD', amount: 250, status: 'paid', payoutReference: '', requestedAt: '2026-12-01T11:00:00.000Z' } as any],
    reconciledByUid: sa1Uid,
    reconciledByEmail: OWNER_BOOTSTRAP_EMAIL
  });
  results.push({
    id: 'FIN-02',
    title: 'Append-Only Ledger Reversal (REV_*) Requires Super Admin & Daily Reconciliation Flags Missing UTR',
    passed:
      revBlockedForFin &&
      revEntry.transaction.id.startsWith('REV_') &&
      revEntry.transaction.immutable === true &&
      revEntry.newBalance === 400 &&
      reconMissingUtr.status === 'discrepancy_flagged',
    details: `finBlocked=${revBlockedForFin}, txId=${revEntry.transaction.id}, reconStatus=${reconMissingUtr.status}`
  });

  // TEST 23: SUP-01 (Support Ticket Escalation Scope + Overdue SLA Auto-Escalation)
  const ticketsStore = new Map<string, SupportTicketRecord>([
    ['TKT-101', {
      id: 'TKT-101',
      customerUid: 'cust_1',
      customerName: 'Mohan Lal',
      subject: 'Payment dispute on Copper payout',
      category: 'payment_dispute',
      description: 'Bank payout shows pending past 48h',
      status: 'open',
      priority: 'critical',
      assignedDepartment: 'users',
      createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(), // 3 hours old (> 1h critical SLA)
      updatedAt: new Date().toISOString()
    }],
    ['TKT-102', {
      id: 'TKT-102',
      customerUid: 'cust_2',
      customerName: 'Sita Devi',
      subject: 'Picker missed slot',
      category: 'pickup_issue',
      description: 'No arrival at doorstep',
      status: 'assigned',
      priority: 'high',
      assignedDepartment: 'users',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }]
  ]);
  const ticketDeps = {
    getTicket: async (id: string) => ticketsStore.get(id) || null,
    updateTicket: async (id: string, patch: any) => {
      const prev = ticketsStore.get(id);
      if (prev) ticketsStore.set(id, { ...prev, ...patch });
    },
    writeAuditLog: async () => {}
  };
  const pickerOutOfScopeBlocked = await escalateOrUpdateSupportTicketWithDeps(
    { uid: 'picker_adm', email: 'pa@scrappay.in', role: 'picker_admin', department: 'pickers' },
    { ticketId: 'TKT-101', status: 'resolved', note: 'Trying unescalated finance ticket' },
    ticketDeps
  ).then(() => false).catch((e) => e?.code === 'TICKET_OUT_OF_DEPARTMENT_SCOPE');

  const autoEscResult = await autoEscalateOverdueTicketsWithDeps(
    { uid: 'user_adm', email: 'ua@scrappay.in', role: 'user_admin', department: 'users' },
    {
      getSlaConfig: async () => DEFAULT_SUPPORT_SLA_CONFIG,
      listOpenTickets: async () => Array.from(ticketsStore.values()),
      updateTicket: ticketDeps.updateTicket,
      writeAuditLog: async () => {}
    }
  );
  const escToPicker = await escalateOrUpdateSupportTicketWithDeps(
    { uid: 'user_adm', email: 'ua@scrappay.in', role: 'user_admin', department: 'users' },
    { ticketId: 'TKT-102', escalateToDepartment: 'pickers', priority: 'high', note: 'Needs picker department dispatch follow-up' },
    ticketDeps
  );
  const resolvedByPicker = await escalateOrUpdateSupportTicketWithDeps(
    { uid: 'picker_adm', email: 'pa@scrappay.in', role: 'picker_admin', department: 'pickers' },
    { ticketId: 'TKT-102', status: 'resolved', note: 'Collector arrived and completed slot' },
    ticketDeps
  );

  results.push({
    id: 'SUP-01',
    title: 'Support Tickets Enforce Dept Escalation Scope, Overdue SLA Auto-Escalation & Resolution History',
    passed:
      pickerOutOfScopeBlocked &&
      autoEscResult.escalatedTicketIds.includes('TKT-101') &&
      ticketsStore.get('TKT-101')?.escalatedToDepartment === 'finance' &&
      ticketsStore.get('TKT-101')?.slaBreached === true &&
      escToPicker.escalatedToDepartment === 'pickers' &&
      resolvedByPicker.status === 'resolved' &&
      Boolean(resolvedByPicker.resolvedAt) &&
      (resolvedByPicker.resolutionHistory?.length || 0) >= 2,
    details: `outOfScopeBlocked=${pickerOutOfScopeBlocked}, autoEsc=${autoEscResult.escalatedTicketIds.join(',')}, tkt102=${resolvedByPicker.status}`
  });

  return results;
}

async function main() {
  console.log('Starting Scrap Pay Workflow, Admin Security & Bootstrap Test Suite...\n');
  const results = await runAllAssignmentTests();
  let passedCount = 0;

  for (const r of results) {
    const status = r.passed ? '✅ PASS' : '❌ FAIL';
    if (r.passed) passedCount++;
    console.log(`${status} [Case ${r.caseNumber}]: ${r.title}`);
    console.log(`   Expected: ${r.expected}`);
    console.log(`   Actual:   ${r.actual}`);
    console.log(`   Details:  ${r.details}\n`);
  }

  const secResults = runAdminSecurityMatrixTests();
  console.log(`\nRunning Multi-Department Admin RBAC & Security Matrix (${secResults.length} Cases)...\n`);
  let secPassedCount = 0;

  for (const s of secResults) {
    const status = s.passed ? '✅ PASS' : '❌ FAIL';
    if (s.passed) secPassedCount++;
    console.log(`${status} [${s.id} · ${s.roleOrVector}]: ${s.title}`);
    console.log(`   Expected: ${s.expected}`);
    console.log(`   Actual:   ${s.actual}`);
    console.log(`   Details:  ${s.details}\n`);
  }

  const bootResults = await runSuperAdminBootstrapTests();
  console.log(`\nRunning Super Admin One-Time Bootstrap & Custom Claim Suite (${bootResults.length} Cases)...\n`);
  let bootPassedCount = 0;

  for (const b of bootResults) {
    const status = b.passed ? '✅ PASS' : '❌ FAIL';
    if (b.passed) bootPassedCount++;
    console.log(`${status} [${b.id}]: ${b.title}`);
    console.log(`   Details:  ${b.details}\n`);
  }

  const wfPassed = results.filter((r) => (r.status || (r.passed ? 'passed' : 'failed')) === 'passed').length;
  const wfSkipped = results.filter((r) => r.status === 'skipped').length;
  const wfFailed = results.length - wfPassed - wfSkipped;

  const secPassed = secResults.filter((s) => (s.status || (s.passed ? 'passed' : 'failed')) === 'passed').length;
  const secSkipped = secResults.filter((s) => s.status === 'skipped').length;
  const secFailed = secResults.length - secPassed - secSkipped;

  const bootPassed = bootResults.filter((b) => (b.status || (b.passed ? 'passed' : 'failed')) === 'passed').length;
  const bootSkipped = bootResults.filter((b) => b.status === 'skipped').length;
  const bootFailed = bootResults.length - bootPassed - bootSkipped;

  const totalPassed = wfPassed + secPassed + bootPassed;
  const totalFailed = wfFailed + secFailed + bootFailed;
  const totalSkipped = wfSkipped + secSkipped + bootSkipped;
  const totalCases = results.length + secResults.length + bootResults.length;

  console.log(`===============================================`);
  console.log(`WORKFLOW SUITE:    ${wfPassed} passed, ${wfFailed} failed, ${wfSkipped} skipped / ${results.length}`);
  console.log(`SECURITY SUITE:    ${secPassed} passed, ${secFailed} failed, ${secSkipped} skipped / ${secResults.length}`);
  console.log(`GOVERNANCE SUITE:  ${bootPassed} passed, ${bootFailed} failed, ${bootSkipped} skipped / ${bootResults.length}`);
  console.log(`TOTAL COMBINED:    ${totalPassed} passed, ${totalFailed} failed, ${totalSkipped} skipped / ${totalCases}`);
  console.log(`===============================================`);

  if (totalFailed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

main().catch((err) => {
  console.error('Fatal error running tests:', err);
  process.exit(1);
});
