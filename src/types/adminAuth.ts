/**
 * Types, Role Definitions, Department Structure & Permission Matrix
 * for Scrap Pay's Multi-Department Administrator System.
 *
 * NOTE: Client-side permission helpers control UI navigation visibility only.
 * Every privileged operation MUST be authorized server-side in Cloud Functions
 * and Firestore/Storage security rules.
 */

export type AdminRoleId =
  | 'super_admin'
  | 'frontend_admin'
  | 'backend_engineer'
  | 'backend_ops_admin'
  | 'user_admin'
  | 'picker_admin'
  | 'financial_admin';

export type AdminDepartmentId =
  | 'super_admin'
  | 'executive'
  | 'frontend'
  | 'backend'
  | 'users'
  | 'pickers'
  | 'finance';

export type AdminAccountStatus = 'active' | 'suspended' | 'revoked';

export type AdminPermission =
  // Super Admin Governance
  | 'admin:manage_accounts'
  | 'admin:view_audit_logs'
  | 'admin:configure_system'
  | 'admin:authorize_exceptional'
  | 'admin:emergency_recovery'
  // Frontend Admin
  | 'frontend:manage_content'
  | 'frontend:manage_settings'
  | 'frontend:view_monitoring'
  // Backend Engineer
  | 'backend:view_health'
  | 'backend:manage_dev_workflows'
  | 'backend:request_prod_deploy'
  // Backend Operations Admin
  | 'ops:monitor_logs'
  | 'ops:investigate_failures'
  // User Department Admin
  | 'users:view_records'
  | 'users:manage_tickets'
  | 'users:assist_accounts'
  // Picker Boy Department Admin
  | 'pickers:manage_verification'
  | 'pickers:manage_areas'
  | 'pickers:monitor_pickups'
  | 'pickers:investigate_disputes'
  | 'pickers:handle_escalated_tickets'
  // Financial Department Admin
  | 'finance:view_ledger'
  | 'finance:manage_rates'
  | 'finance:review_withdrawals'
  | 'finance:prepare_payouts'
  | 'finance:verify_payouts'
  | 'finance:approve_withdrawals'
  | 'finance:record_payouts'
  | 'finance:reconcile_ledger'
  | 'finance:handle_escalated_tickets';

export const ALL_ADMIN_PERMISSIONS: AdminPermission[] = [
  'admin:manage_accounts',
  'admin:view_audit_logs',
  'admin:configure_system',
  'admin:authorize_exceptional',
  'admin:emergency_recovery',
  'frontend:manage_content',
  'frontend:manage_settings',
  'frontend:view_monitoring',
  'backend:view_health',
  'backend:manage_dev_workflows',
  'backend:request_prod_deploy',
  'ops:monitor_logs',
  'ops:investigate_failures',
  'users:view_records',
  'users:manage_tickets',
  'users:assist_accounts',
  'pickers:manage_verification',
  'pickers:manage_areas',
  'pickers:monitor_pickups',
  'pickers:investigate_disputes',
  'pickers:handle_escalated_tickets',
  'finance:view_ledger',
  'finance:manage_rates',
  'finance:review_withdrawals',
  'finance:prepare_payouts',
  'finance:verify_payouts',
  'finance:approve_withdrawals',
  'finance:record_payouts',
  'finance:reconcile_ledger',
  'finance:handle_escalated_tickets'
];

export const ROLE_PERMISSION_MATRIX: Record<AdminRoleId, AdminPermission[]> = {
  super_admin: [...ALL_ADMIN_PERMISSIONS],
  frontend_admin: [
    'frontend:manage_content',
    'frontend:manage_settings',
    'frontend:view_monitoring'
  ],
  backend_engineer: [
    'backend:view_health',
    'backend:manage_dev_workflows',
    'backend:request_prod_deploy'
  ],
  backend_ops_admin: [
    'ops:monitor_logs',
    'ops:investigate_failures'
  ],
  user_admin: [
    'users:view_records',
    'users:manage_tickets',
    'users:assist_accounts'
  ],
  picker_admin: [
    'pickers:manage_verification',
    'pickers:manage_areas',
    'pickers:monitor_pickups',
    'pickers:investigate_disputes',
    'pickers:handle_escalated_tickets'
  ],
  financial_admin: [
    'finance:view_ledger',
    'finance:manage_rates',
    'finance:review_withdrawals',
    'finance:prepare_payouts',
    'finance:verify_payouts',
    'finance:approve_withdrawals',
    'finance:record_payouts',
    'finance:reconcile_ledger',
    'finance:handle_escalated_tickets'
  ]
};

export interface AdminRoleDefinition {
  role: AdminRoleId;
  department: AdminDepartmentId;
  title: string;
  departmentLabel: string;
  seatLimit: number;
  summary: string;
  prohibitedActions: string[];
}

/**
 * Multi-Department Administrator Organization Blueprint:
 * Up to 3 Super Admins (Owner + 2 Co-Super Admins) + 1 Frontend Admin +
 * 2 Backend Admins (Engineer + Ops) + 1 User Dept Admin + 1 Picker Boy Dept Admin +
 * 1 Financial Dept Admin = 7 roles / 9 max seats.
 */
export const SEVEN_ADMIN_BLUEPRINT: AdminRoleDefinition[] = [
  {
    role: 'super_admin',
    department: 'super_admin',
    title: 'Super Admin',
    departmentLabel: 'Super Admin Governance',
    seatLimit: 3,
    summary: 'System owner & up to 2 invited co-Super Admins with cross-department oversight, admin provisioning, audit logs, and exceptional authorizations.',
    prohibitedActions: ['Never bypasses immutable ledger via direct client balance overwrite']
  },
  {
    role: 'frontend_admin',
    department: 'frontend',
    title: 'Frontend Admin',
    departmentLabel: 'Frontend & Content',
    seatLimit: 1,
    summary: 'Manages homepage banners, announcements, approved UI settings, and frontend telemetry.',
    prohibitedActions: ['No financial operations', 'No customer private records', 'No backend secrets or deploys']
  },
  {
    role: 'backend_engineer',
    department: 'backend',
    title: 'Backend Engineer',
    departmentLabel: 'Backend Engineering',
    seatLimit: 1,
    summary: 'Views backend health & diagnostics, manages authorized dev workflows, and requests production deployments.',
    prohibitedActions: ['No direct wallet or payout edits', 'Cannot self-approve production deployments']
  },
  {
    role: 'backend_ops_admin',
    department: 'backend',
    title: 'Backend Operations Admin',
    departmentLabel: 'Backend Operations',
    seatLimit: 1,
    summary: 'Monitors logs, failed jobs, notification delivery issues, and investigates operational incidents.',
    prohibitedActions: ['No production deployment permission', 'No direct financial record modification']
  },
  {
    role: 'user_admin',
    department: 'users',
    title: 'User Department Admin',
    departmentLabel: 'User Support & Accounts',
    seatLimit: 1,
    summary: 'Views permitted customer records (masked), manages support tickets, and assists with account issues.',
    prohibitedActions: ['No wallet crediting', 'No withdrawal approval', 'No unrestricted bank data access']
  },
  {
    role: 'picker_admin',
    department: 'pickers',
    title: 'Picker Boy Department Admin',
    departmentLabel: 'Picker Fleet & Territory',
    seatLimit: 1,
    summary: 'Manages Picker Boy verification, service areas, pickup monitoring, and dispute investigation.',
    prohibitedActions: ['No withdrawal approval', 'No wallet balance modification']
  },
  {
    role: 'financial_admin',
    department: 'finance',
    title: 'Financial Department Admin',
    departmentLabel: 'Finance & Payouts',
    seatLimit: 1,
    summary: 'Views immutable ledger, manages scrap rates, reviews/approves/rejects withdrawals, and records UTR bank payouts.',
    prohibitedActions: ['No silent edits to completed transactions', 'No direct client wallet balance overwrites']
  }
];

export interface AdminUserRecord {
  uid: string;
  email: string;
  displayName: string;
  role: AdminRoleId;
  department: AdminDepartmentId;
  status: AdminAccountStatus;
  permissions: AdminPermission[];
  mfaEnrolled: boolean;
  mfaMethod?: 'totp' | 'phone' | 'pending';
  revokedBeforeEpoch?: number;
  invitedByUid?: string;
  invitationId?: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export const MAX_SUPER_ADMIN_SEATS = 3;
export const REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS = 3;

export type AdminRevocationActionType = 'revoke' | 'suspend' | 'unrevoke' | 'revoke_sessions';

export interface QuorumPolicyTier {
  activeSuperAdmins: 0 | 1 | 2 | 3;
  label: string;
  selfServiceRule: string;
  superAdminProposalRule: string;
  recoveryNote: string;
}

export const QUORUM_POLICY_MATRIX: QuorumPolicyTier[] = [
  {
    activeSuperAdmins: 3,
    label: '3 of 3 Active Super Admin Seats Occupied',
    selfServiceRule: 'Requires 3 unanimous Super Admin approvals (or 2 remaining peers if the target seat itself is an active Super Admin).',
    superAdminProposalRule: 'Proposer and target cannot vote; requires all remaining peer Super Admins (2 peers for standard roles, 1 remaining peer if targeting an active Super Admin seat).',
    recoveryNote: 'Full peer quorum active; emergency recovery disabled unless seats become inaccessible.'
  },
  {
    activeSuperAdmins: 2,
    label: '2 of 3 Active Super Admin Seats Occupied',
    selfServiceRule: 'Requires 2 of 2 occupied active Super Admin approvals (never impossible 3-seat requirement; never silently dropped below all occupied non-self peers).',
    superAdminProposalRule: 'Proposer cannot self-approve; requires the other active Super Admin (1 independent peer + proposer = 100% of active Super Admins).',
    recoveryNote: 'If targeting the 2nd active Super Admin directly, zero remaining peers exist — must invite a 3rd Super Admin or invoke Break-Glass Recovery.'
  },
  {
    activeSuperAdmins: 1,
    label: '1 of 3 Active Super Admin Seats Occupied',
    selfServiceRule: 'Requires 1 independent peer Super Admin approval (self-service cannot be approved by target alone).',
    superAdminProposalRule: 'Self-approval of own proposal is strictly blocked. Peer quorum cannot be completed until a 2nd Super Admin seat is active or Break-Glass Recovery is authorized.',
    recoveryNote: 'Use Server Break-Glass Emergency Recovery (requires SUPER_ADMIN_RECOVERY_SECRET + MFA + step-up) if locked out or alone.'
  },
  {
    activeSuperAdmins: 0,
    label: '0 Active Super Admin Seats (Locked Out)',
    selfServiceRule: 'No active Super Admins available to approve.',
    superAdminProposalRule: 'All standard governance actions paused.',
    recoveryNote: 'Only Break-Glass Emergency Recovery with SUPER_ADMIN_RECOVERY_SECRET can restore Super Admin seat access.'
  }
];

export interface ComputedQuorumPolicy {
  activeSuperAdminCount: number;
  eligibleApproverUids: string[];
  requiredApprovals: number;
  canSatisfyPeerQuorum: boolean;
  policySummary: string;
  blockReason?: string;
}

export function computeRequiredQuorumPolicy(params: {
  activeSuperAdminUids: string[];
  requestOrigin: 'self_service' | 'super_admin';
  requestedByUid: string;
  targetUid: string;
  actionType: AdminRevocationActionType;
}): ComputedQuorumPolicy {
  const uniqueActive = Array.from(new Set(params.activeSuperAdminUids.filter(Boolean)));
  const activeCount = Math.min(uniqueActive.length, MAX_SUPER_ADMIN_SEATS);

  // An admin can NEVER approve a request targeting themselves OR a proposal they created.
  const eligible = uniqueActive.filter((uid) => {
    if (uid === params.requestedByUid) return false;
    if (uid === params.targetUid) return false;
    return true;
  });

  if (activeCount === 0) {
    return {
      activeSuperAdminCount: 0,
      eligibleApproverUids: [],
      requiredApprovals: 1,
      canSatisfyPeerQuorum: false,
      policySummary: '0 active Super Admins: use Break-Glass Emergency Recovery.',
      blockReason: 'No active Super Admin seats exist to satisfy peer quorum. Use Break-Glass Emergency Recovery.'
    };
  }

  if (eligible.length === 0) {
    return {
      activeSuperAdminCount: activeCount,
      eligibleApproverUids: [],
      requiredApprovals: activeCount === 1 ? 2 : activeCount,
      canSatisfyPeerQuorum: false,
      policySummary: `Peer quorum blocked (${activeCount} active Super Admin(s), 0 eligible independent approvers).`,
      blockReason:
        'An administrator cannot approve their own proposal or an action targeting themselves. Add another Super Admin seat or use Break-Glass Emergency Recovery.'
    };
  }

  const requiredApprovals = eligible.length;
  const modeNote =
    params.requestOrigin === 'self_service'
      ? `Self-service request requires ${requiredApprovals} of ${requiredApprovals} eligible Super Admin approval(s) (${activeCount} active seats).`
      : `Proposal excludes initiator & target; requires ${requiredApprovals} of ${requiredApprovals} independent peer Super Admin approval(s) (${activeCount} active seats).`;

  return {
    activeSuperAdminCount: activeCount,
    eligibleApproverUids: eligible,
    requiredApprovals,
    canSatisfyPeerQuorum: true,
    policySummary: modeNote
  };
}

export interface EmergencyRecoveryRecord {
  id: string;
  recoveredUid: string;
  recoveredEmail: string;
  reason: string;
  revokedCompromisedUids: string[];
  activeSuperAdminsBefore: number;
  mfaVerified: boolean;
  reauthenticated: boolean;
  createdAt: string;
}

export interface AdminRevocationApprovalEntry {
  uid: string;
  email: string;
  displayName: string;
  approvedAt: string;
  channel?: 'console' | 'gmail_link';
  reauthenticated?: boolean;
  mfaVerified?: boolean;
  userAgentSummary?: string;
}

export interface AdminRevocationEmailDispatch {
  uid: string;
  email: string;
  displayName?: string;
  senderEmail?: string;
  transport?: 'requester_gmail_oauth' | 'smtp_relay';
  status: 'sent' | 'smtp_not_configured' | 'failed';
  sentAt?: string;
  error?: string;
}

export interface AdminRevocationRequestRecord {
  id: string;
  targetUid: string;
  targetEmail: string;
  targetDisplayName: string;
  targetRole: AdminRoleId;
  targetDepartment: AdminDepartmentId;
  actionType: AdminRevocationActionType;
  requestOrigin?: 'self_service' | 'super_admin';
  senderEmail?: string;
  reason: string;
  requestedByUid: string;
  requestedByEmail: string;
  requiredApprovals: number;
  activeSuperAdminCountAtCreation?: number;
  quorumPolicyNote?: string;
  eligibleApproverUids?: string[];
  approvals: AdminRevocationApprovalEntry[];
  emailDispatches?: AdminRevocationEmailDispatch[];
  smtpConfigured?: boolean;
  status: 'pending_approvals' | 'executed' | 'rejected';
  rejectedByUid?: string;
  rejectedByEmail?: string;
  rejectionReason?: string;
  executedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminInvitationRecord {
  id: string;
  email: string;
  displayName: string;
  role: AdminRoleId;
  department: AdminDepartmentId;
  permissions: AdminPermission[];
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  invitedByUid: string;
  invitedByEmail: string;
  expiresAt: string;
  acceptedByUid?: string;
  acceptedAt?: string;
  revokedByUid?: string;
  revokeReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminAuditLogRecord {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: AdminRoleId | 'unverified' | 'anonymous';
  actorDepartment: AdminDepartmentId | 'none';
  action: string;
  targetType: string;
  targetId: string;
  status: 'success' | 'denied' | 'error';
  beforeValue?: Record<string, any> | null;
  afterValue?: Record<string, any> | null;
  reason?: string;
  reauthenticated?: boolean;
  mfaVerified?: boolean;
  createdAt: string;
}

export interface FrontendSiteConfig {
  id: string;
  announcementEnabled: boolean;
  announcementTextEn: string;
  announcementTextHi: string;
  heroBannerBadgeEn: string;
  heroBannerBadgeHi: string;
  promoBannerHeadlineEn: string;
  promoBannerHeadlineHi: string;
  maintenanceBannerEnabled: boolean;
  maintenanceMessage: string;
  updatedByUid?: string;
  updatedByEmail?: string;
  updatedAt?: string;
}

export type SupportTicketPriority = 'low' | 'medium' | 'high' | 'critical';
export type SupportTicketStatus = 'open' | 'assigned' | 'in_progress' | 'escalated' | 'resolved' | 'closed';
export type SupportTicketDepartment = 'users' | 'pickers' | 'finance' | 'super_admin';

export interface SupportTicketCommunication {
  id: string;
  senderUid: string;
  senderRole: 'customer' | 'admin';
  senderName?: string;
  senderLabel?: string;
  message: string;
  createdAt: string;
}

export interface SupportTicketInternalNote {
  id: string;
  ticketId: string;
  authorUid: string;
  authorEmail: string;
  authorRole: AdminRoleId;
  department: AdminDepartmentId;
  note: string;
  createdAt: string;
}

export interface SupportTicketResolutionEntry {
  status: SupportTicketStatus;
  changedByUid: string;
  changedByEmail: string;
  changedByRole: string;
  note: string;
  escalatedToDepartment?: SupportTicketDepartment;
  timestamp: string;
}

export interface SupportSlaConfig {
  id: string;
  lowHours: number;
  mediumHours: number;
  highHours: number;
  criticalHours: number;
  autoEscalateDepartment: SupportTicketDepartment;
  updatedByUid?: string;
  updatedByEmail?: string;
  updatedAt: string;
}

export interface SupportTicketRecord {
  id: string;
  customerUid: string;
  customerName: string;
  customerEmailMasked?: string;
  subject: string;
  category: 'pickup_issue' | 'account_help' | 'app_bug' | 'dispute_inquiry' | 'payment_dispute' | 'other';
  description: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  assignedAdminUid?: string;
  assignedAdminEmail?: string;
  assignedDepartment?: SupportTicketDepartment;
  escalatedToDepartment?: SupportTicketDepartment;
  escalationReason?: string;
  escalatedByUid?: string;
  escalatedAt?: string;
  autoEscalated?: boolean;
  responseDeadlineAt?: string;
  slaBreached?: boolean;
  relatedPickupId?: string;
  relatedWithdrawalId?: string;
  resolutionNotes?: string;
  communications?: SupportTicketCommunication[];
  communicationHistory?: SupportTicketCommunication[];
  resolutionHistory?: SupportTicketResolutionEntry[];
  resolvedAt?: string;
  closedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeploymentRequestRecord {
  id: string;
  requestedByUid: string;
  requestedByEmail: string;
  targetEnvironment: 'staging' | 'production';
  versionTag: string;
  changeSummary: string;
  checksPassed: boolean;
  status: 'pending_super_admin' | 'approved' | 'rejected' | 'completed';
  reviewedByUid?: string;
  reviewNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OperationalIncidentRecord {
  id: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  source: 'fcm_push' | 'pickup_dispatch' | 'cloud_function' | 'frontend_telemetry' | 'auth_security';
  title: string;
  details: string;
  status: 'open' | 'investigating' | 'mitigated' | 'resolved';
  investigatedByUid?: string;
  investigationNote?: string;
  createdAt: string;
  updatedAt: string;
}

export type AdminWorkspaceTab =
  | 'overview'
  | 'admin_accounts'
  | 'audit_logs'
  | 'frontend_cms'
  | 'backend_eng'
  | 'backend_ops'
  | 'user_dept'
  | 'areas'
  | 'pickups'
  | 'pickers'
  | 'collections'
  | 'withdrawals'
  | 'rates'
  | 'testing';

export function hasAdminPermission(
  admin: AdminUserRecord | null | undefined,
  permission: AdminPermission
): boolean {
  if (!admin || admin.status !== 'active') return false;
  if (admin.role === 'super_admin') return true;
  return Array.isArray(admin.permissions) && admin.permissions.includes(permission);
}

export function hasAnyAdminPermission(
  admin: AdminUserRecord | null | undefined,
  permissions: AdminPermission[]
): boolean {
  return permissions.some((p) => hasAdminPermission(admin, p));
}

export function getAllowedAdminTabs(admin: AdminUserRecord | null | undefined): AdminWorkspaceTab[] {
  if (!admin || admin.status !== 'active') return [];
  const tabs: AdminWorkspaceTab[] = ['overview'];

  if (hasAdminPermission(admin, 'admin:manage_accounts')) tabs.push('admin_accounts');
  if (hasAdminPermission(admin, 'admin:view_audit_logs')) tabs.push('audit_logs');

  if (hasAnyAdminPermission(admin, ['frontend:manage_content', 'frontend:manage_settings', 'frontend:view_monitoring'])) {
    tabs.push('frontend_cms');
  }
  if (hasAnyAdminPermission(admin, ['backend:view_health', 'backend:manage_dev_workflows', 'backend:request_prod_deploy'])) {
    tabs.push('backend_eng');
  }
  if (hasAnyAdminPermission(admin, ['ops:monitor_logs', 'ops:investigate_failures'])) {
    tabs.push('backend_ops');
  }
  if (hasAnyAdminPermission(admin, ['users:view_records', 'users:manage_tickets', 'users:assist_accounts'])) {
    tabs.push('user_dept');
  }
  if (
    hasAnyAdminPermission(admin, [
      'pickers:manage_areas',
      'pickers:monitor_pickups',
      'pickers:manage_verification',
      'pickers:investigate_disputes',
      'pickers:handle_escalated_tickets'
    ])
  ) {
    tabs.push('areas', 'pickups', 'pickers', 'collections');
  }
  if (
    hasAnyAdminPermission(admin, [
      'finance:review_withdrawals',
      'finance:prepare_payouts',
      'finance:verify_payouts',
      'finance:approve_withdrawals',
      'finance:record_payouts',
      'finance:reconcile_ledger',
      'finance:view_ledger',
      'finance:handle_escalated_tickets'
    ])
  ) {
    if (!tabs.includes('collections')) tabs.push('collections');
    tabs.push('withdrawals');
  }
  if (hasAdminPermission(admin, 'finance:manage_rates')) {
    tabs.push('rates');
  }
  if (hasAnyAdminPermission(admin, ['backend:manage_dev_workflows', 'admin:configure_system'])) {
    tabs.push('testing');
  }
  return Array.from(new Set(tabs));
}
