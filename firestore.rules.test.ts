/**
 * Scrap Pay Security Specification & Rules Matrix Reference
 * Verifies role isolation rules enforced by firestore.rules and Cloud Functions.
 * Used alongside src/utils/adminSecurityTester.ts for automated verification.
 */
export const FIRESTORE_RULES_SECURITY_CASES = [
  {
    id: 'deny_anonymous_admin_registry',
    description: 'Anonymous and customer callers cannot read or write /adminUsers, /adminInvitations, or /adminAuditLogs',
    expectedAllowed: false
  },
  {
    id: 'deny_self_role_escalation',
    description: 'Setting role:"admin" on /users/{uid} does NOT grant admin privileges anywhere in rules or Cloud Functions',
    expectedAllowed: false
  },
  {
    id: 'deny_direct_client_balance_overwrite',
    description: 'No client caller (even Super Admin) can overwrite /users/{uid}.balance or /users/{uid}.totalEarnings directly',
    expectedAllowed: false
  },
  {
    id: 'isolate_frontend_admin_from_finance',
    description: 'frontend_admin can write /siteConfig/homepage but is denied /withdrawals, /scrapRates, /users, and /deploymentRequests',
    expectedAllowed: false
  },
  {
    id: 'isolate_picker_admin_from_withdrawals',
    description: 'picker_admin can write /serviceAreas and investigate disputes but cannot approve/pay /withdrawals',
    expectedAllowed: false
  },
  {
    id: 'mask_bank_accounts_from_admins',
    description: 'Only owner isOwner(userId) can read /users/{uid}/bankAccounts; financial_admin reads masked fields on /withdrawals',
    expectedAllowed: true
  },
  {
    id: 'deny_client_email_token_reads',
    description: 'No client caller (even Super Admin) can read or write /adminRevocationEmailTokens/{tokenHash} or /system/{docId}',
    expectedAllowed: false
  },
  {
    id: 'deny_audit_log_mutation',
    description: 'Audit logs /adminAuditLogs/{logId} deny all client create, update, and delete operations',
    expectedAllowed: false
  },
  {
    id: 'isolate_support_internal_notes_from_customers',
    description: 'Customers cannot read or write /supportTickets/{ticketId}/internalNotes; only authorized department admins can read',
    expectedAllowed: false
  },
  {
    id: 'scope_escalated_support_tickets_by_department',
    description: 'picker_admin and financial_admin can list/get only support tickets assigned or escalated to their department',
    expectedAllowed: true
  },
  {
    id: 'protect_daily_reconciliations_and_recovery_logs',
    description: 'Only financial_admin/super_admin read /financialReconciliations and only super_admin reads /adminRecoveryEvents; client writes are denied',
    expectedAllowed: false
  },
  {
    id: 'immutable_financial_ledger_enforcement',
    description: 'Completed entries in /users/{uid}/walletTransactions and /transactions deny all client update and delete operations',
    expectedAllowed: false
  }
];

