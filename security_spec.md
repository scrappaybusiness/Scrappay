# Scrap Pay Security Rules Specification (Multi-Department Admin Architecture)

## Roles & Trust Boundaries
1. `super_admin` (`executive`): Full read/governance over `/adminUsers`, `/adminInvitations`, `/adminAuditLogs`, system config, and exceptional approvals (`reviewProductionDeploy`). No direct client balance writes or silent ledger tampering.
2. `frontend_admin` (`frontend`): Reads/updates `/siteConfig/homepage` and `/siteAssets/*` storage, reads `/frontendTelemetry`. Zero access to `/users`, `/withdrawals`, `/walletTransactions`, `/pickups`, `/adminAuditLogs`, `/adminUsers`, `/deploymentRequests`.
3. `backend_engineer` (`backend`): Reads `/deploymentRequests`, `/operationalIncidents`, `/frontendTelemetry`, `/siteConfig/backendWorkflows`; submits `/deploymentRequests` via Cloud Functions (`status: 'pending_super_admin'`). Cannot self-approve prod deploys or read bank/wallet ledgers.
4. `backend_ops_admin` (`backend`): Reads/monitors `/operationalIncidents`, `/frontendTelemetry`, `/deploymentRequests`, admin alert notifications. Investigates failures via Cloud Functions. Zero prod deploy approval and zero financial mutations.
5. `user_admin` (`users`): Reads/updates `/supportTickets` and reads masked customer directory via `adminListCustomerDirectory` Cloud Function. Zero access to `/users/{uid}/bankAccounts`, `/withdrawals`, or `/walletTransactions`.
6. `picker_admin` (`pickers`): Manages `/serviceAreas`, picker profiles (`role == 'picker'`), `/pickups`, `/pickups/{id}/private` (for dispatch oversight), `/collections`, and records non-financial dispute investigation notes. Zero withdrawal or wallet balance mutations.
7. `financial_admin` (`finance`): Reads/manages `/scrapRates`, `/withdrawals` (masked bank account fields only), `/walletTransactions`, `/transactions`, `/pickups` & `/adjustments`. Approves/rejects/pays withdrawals and resolves financial disputes strictly via Cloud Functions with recent re-auth. Zero raw `/users/{uid}/bankAccounts` client reads.

## Closed Attack Vectors
- Removed `request.auth.uid == 'admin'` and `/users/{uid}.role == 'admin'` bypasses.
- Closed open `/users/{userId}` `allow get: if ... || isAuthenticated()` PII leak.
- Prohibited all client writes to `balance`, `totalEarnings`, `/walletTransactions`, `/adminUsers`, `/adminInvitations`, `/adminAuditLogs`, `/withdrawals`, and `/withdrawalLocks`.
- Locked `/users/{userId}/bankAccounts` reads strictly to `isOwner(userId)`.
- Enforced `email_verified == true` and active `/adminUsers/{uid}` record checks in both Firestore and Storage rules.
