/**
 * Scrap Pay - End-to-End Dispatch, Inspection, Dual-Confirmation Wallet, Withdrawals
 * & Secure Multi-Department Administrator RBAC System
 * Firebase Cloud Functions (v2)
 * Project: scrappay-de66e
 */

const crypto = require("crypto");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();

const OWNER_BOOTSTRAP_EMAIL = "scrappay.business@gmail.com";

const ADMIN_ROLE_PERMISSIONS = {
  super_admin: [
    "admin:manage_accounts",
    "admin:view_audit_logs",
    "admin:configure_system",
    "admin:authorize_exceptional",
    "admin:emergency_recovery",
    "frontend:manage_content",
    "frontend:manage_settings",
    "frontend:view_monitoring",
    "backend:view_health",
    "backend:manage_dev_workflows",
    "backend:request_prod_deploy",
    "ops:monitor_logs",
    "ops:investigate_failures",
    "users:view_records",
    "users:manage_tickets",
    "users:assist_accounts",
    "pickers:manage_verification",
    "pickers:manage_areas",
    "pickers:monitor_pickups",
    "pickers:investigate_disputes",
    "pickers:handle_escalated_tickets",
    "finance:view_ledger",
    "finance:manage_rates",
    "finance:prepare_payouts",
    "finance:verify_payouts",
    "finance:review_withdrawals",
    "finance:approve_withdrawals",
    "finance:record_payouts",
    "finance:reconcile_ledger",
    "finance:handle_escalated_tickets"
  ],
  frontend_admin: [
    "frontend:manage_content",
    "frontend:manage_settings",
    "frontend:view_monitoring"
  ],
  backend_engineer: [
    "backend:view_health",
    "backend:manage_dev_workflows",
    "backend:request_prod_deploy"
  ],
  backend_ops_admin: [
    "ops:monitor_logs",
    "ops:investigate_failures"
  ],
  user_admin: [
    "users:view_records",
    "users:manage_tickets",
    "users:assist_accounts"
  ],
  picker_admin: [
    "pickers:manage_verification",
    "pickers:manage_areas",
    "pickers:monitor_pickups",
    "pickers:investigate_disputes",
    "pickers:handle_escalated_tickets"
  ],
  financial_admin: [
    "finance:view_ledger",
    "finance:manage_rates",
    "finance:prepare_payouts",
    "finance:verify_payouts",
    "finance:review_withdrawals",
    "finance:approve_withdrawals",
    "finance:record_payouts",
    "finance:reconcile_ledger",
    "finance:handle_escalated_tickets"
  ]
};

const ADMIN_ROLE_DEPARTMENTS = {
  super_admin: "super_admin",
  frontend_admin: "frontend",
  backend_engineer: "backend",
  backend_ops_admin: "backend",
  user_admin: "users",
  picker_admin: "pickers",
  financial_admin: "finance"
};

const ADMIN_SEAT_LIMITS = {
  super_admin: 3,
  frontend_admin: 1,
  backend_engineer: 1,
  backend_ops_admin: 1,
  user_admin: 1,
  picker_admin: 1,
  financial_admin: 1
};

const VALID_CATEGORIES = [
  "Iron",
  "Paper",
  "Cardboard",
  "Plastic",
  "HDPE Plastic",
  "Copper",
  "Brass",
  "Aluminium",
  "Steel",
  "Other",
  "Battery",
  "E-waste",
  "Air Conditioner",
  "Refrigerator",
  "Ceiling Fan",
  "Microwave Oven",
  "Two-Wheeler Scrap"
];

const PIECE_CATEGORIES = new Set([
  "Air Conditioner",
  "Refrigerator",
  "Ceiling Fan",
  "Microwave Oven",
  "Two-Wheeler Scrap"
]);

const DEFAULT_CATEGORY_RATES = {
  Iron: 32,
  Paper: 15,
  Cardboard: 14,
  Plastic: 24,
  "HDPE Plastic": 20,
  Copper: 510,
  Brass: 375,
  Aluminium: 125,
  Steel: 38,
  Other: 18,
  Battery: 98,
  "E-waste": 95,
  "Air Conditioner": 3800,
  Refrigerator: 1150,
  "Ceiling Fan": 230,
  "Microwave Oven": 360,
  "Two-Wheeler Scrap": 2900
};

const DEFAULT_PICKER_CATEGORY_RATES = {
  Iron: 30,
  Paper: 13,
  Cardboard: 12,
  Plastic: 22,
  "HDPE Plastic": 18,
  Copper: 490,
  Brass: 355,
  Aluminium: 118,
  Steel: 35,
  Other: 16,
  Battery: 92,
  "E-waste": 90,
  "Air Conditioner": 3650,
  Refrigerator: 1080,
  "Ceiling Fan": 215,
  "Microwave Oven": 335,
  "Two-Wheeler Scrap": 2750
};

function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

function maskEmail(email) {
  const s = String(email || "").trim();
  const at = s.indexOf("@");
  if (at <= 1) return s ? "***" : "";
  return `${s.slice(0, 2)}${"*".repeat(Math.min(5, Math.max(2, at - 2)))}${s.slice(at)}`;
}

function maskPhone(phone) {
  const digits = String(phone || "").replace(/\s+/g, "");
  if (digits.length <= 4) return digits;
  return `${"•".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

/**
 * Standard Ray-Casting Point-in-Polygon Algorithm
 */
function isPointInPolygon(point, polygon) {
  if (!polygon || polygon.length < 3) return false;
  let inside = false;
  const x = point.lat;
  const y = point.lng;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lat;
    const yi = polygon[i].lng;
    const xj = polygon[j].lat;
    const yj = polygon[j].lng;

    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }

  return inside;
}

/**
 * Immutable Admin Audit Logger (/adminAuditLogs/{logId})
 */
async function writeAdminAuditLog({
  actorUid = "anonymous",
  actorEmail = "",
  actorRole = "anonymous",
  actorDepartment = "none",
  action,
  targetType,
  targetId,
  status = "success",
  beforeValue = null,
  afterValue = null,
  reason = "",
  reauthenticated = false,
  mfaVerified = false
}) {
  try {
    const logId = `LOG_${Date.now()}_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const payload = {
      id: logId,
      actorUid: String(actorUid || "anonymous"),
      actorEmail: String(actorEmail || ""),
      actorRole: String(actorRole || "anonymous"),
      actorDepartment: String(actorDepartment || "none"),
      action: String(action || "UNKNOWN_ACTION").slice(0, 120),
      targetType: String(targetType || "system").slice(0, 80),
      targetId: String(targetId || "none").slice(0, 160),
      status: ["success", "denied", "error"].includes(status) ? status : "error",
      beforeValue: beforeValue || null,
      afterValue: afterValue || null,
      reason: String(reason || "").slice(0, 500),
      reauthenticated: Boolean(reauthenticated),
      mfaVerified: Boolean(mfaVerified),
      createdAt: new Date().toISOString()
    };
    await db.collection("adminAuditLogs").doc(logId).set(payload);
    return payload;
  } catch (err) {
    console.error("[AdminAudit] Failed writing audit log:", err.message);
    return null;
  }
}

/**
 * Helper: Assert caller is authenticated & explicitly verify Firebase ID token (with revocation check)
 */
async function verifyCallerAuth(request, options = {}) {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }

  let verifiedToken = request.auth.token || {};
  const rawAuthHeader = request.rawRequest?.headers?.authorization || request.rawRequest?.headers?.Authorization;
  if (typeof rawAuthHeader === "string" && rawAuthHeader.startsWith("Bearer ")) {
    const idToken = rawAuthHeader.slice(7).trim();
    if (idToken) {
      try {
        verifiedToken = await admin.auth().verifyIdToken(idToken, true);
      } catch (err) {
        if (err && err.code === "auth/id-token-revoked") {
          throw new HttpsError("unauthenticated", "SESSION_REVOKED: Your administrator session has been revoked. Please sign in again.");
        }
        throw new HttpsError("unauthenticated", "Invalid or expired Firebase ID token.");
      }
    }
  }

  if (verifiedToken.uid && verifiedToken.uid !== request.auth.uid) {
    throw new HttpsError("unauthenticated", "Token UID mismatch.");
  }

  if (options.requireEmailVerified !== false && verifiedToken.email_verified !== true) {
    throw new HttpsError("permission-denied", "Verified email address is required for administrator access.");
  }

  const authTime = Number(verifiedToken.auth_time || 0);
  const nowEpoch = Math.floor(Date.now() / 1000);
  const maxAge = Number(options.requireRecentAuthSeconds || 0);
  const isRecentlyAuthed = maxAge > 0 ? authTime > 0 && nowEpoch - authTime <= maxAge : false;

  if (maxAge > 0 && !isRecentlyAuthed) {
    throw new HttpsError(
      "failed-precondition",
      "REAUTH_REQUIRED: This high-risk operation requires recent re-authentication (within 5 minutes)."
    );
  }

  return {
    uid: request.auth.uid,
    email: String(verifiedToken.email || "").toLowerCase(),
    name: verifiedToken.name || verifiedToken.email || "Administrator",
    token: verifiedToken,
    authTime,
    reauthenticated: isRecentlyAuthed || (authTime > 0 && nowEpoch - authTime <= 300),
    mfaVerified: Boolean(verifiedToken.firebase && verifiedToken.firebase.sign_in_second_factor)
  };
}

/**
 * Legacy helper kept for existing customer/picker callables
 */
function requireAuth(request) {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }
  return request.auth;
}

/**
 * Authoritative Server-Side Multi-Department Admin Authorization
 * - Never trusts role/department/permissions sent by frontend
 * - Checks /adminUsers/{uid}, status == 'active', session revocation epoch, MFA, & explicit permissions
 * - Records denied access attempts to /adminAuditLogs
 */
async function assertAuthorizedAdmin(request, requiredPermissions = [], options = {}) {
  const caller = await verifyCallerAuth(request, {
    requireEmailVerified: true,
    requireRecentAuthSeconds: options.requireRecentAuthSeconds || 0
  });

  const adminRef = db.collection("adminUsers").doc(caller.uid);
  const adminSnap = await adminRef.get();

  if (!adminSnap.exists) {
    await writeAdminAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: "unverified",
      actorDepartment: "none",
      action: options.action || "ADMIN_ACCESS_CHECK",
      targetType: options.targetType || "admin_endpoint",
      targetId: options.targetId || "unknown",
      status: "denied",
      reason: "No server-validated /adminUsers record exists for UID.",
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new HttpsError("permission-denied", "Access denied: Account is not a provisioned administrator.");
  }

  const adminData = adminSnap.data();
  const role = adminData.role;
  const department = ADMIN_ROLE_DEPARTMENTS[role] || adminData.department || "none";

  if (adminData.status !== "active") {
    await writeAdminAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: role || "unverified",
      actorDepartment: department,
      action: options.action || "ADMIN_ACCESS_CHECK",
      targetType: options.targetType || "admin_endpoint",
      targetId: options.targetId || "unknown",
      status: "denied",
      reason: `Administrator account status is '${adminData.status}'.`,
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new HttpsError("permission-denied", `Administrator account is ${adminData.status}. Access blocked.`);
  }

  if (adminData.revokedBeforeEpoch && caller.authTime > 0 && caller.authTime < Number(adminData.revokedBeforeEpoch)) {
    await writeAdminAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: role || "unverified",
      actorDepartment: department,
      action: options.action || "ADMIN_ACCESS_CHECK",
      targetType: options.targetType || "admin_endpoint",
      targetId: options.targetId || "unknown",
      status: "denied",
      reason: "Session issued before revocation timestamp.",
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new HttpsError("unauthenticated", "SESSION_REVOKED: Session expired due to security revocation. Sign in again.");
  }

  if (adminData.mfaEnrolled === true && !caller.mfaVerified && !options.skipMfaFactorCheck) {
    await writeAdminAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: role || "unverified",
      actorDepartment: department,
      action: options.action || "ADMIN_ACCESS_CHECK",
      targetType: options.targetType || "admin_endpoint",
      targetId: options.targetId || "unknown",
      status: "denied",
      reason: "MFA is enrolled on this account but token is missing second-factor claim.",
      reauthenticated: caller.reauthenticated,
      mfaVerified: false
    });
    throw new HttpsError("permission-denied", "MFA_REQUIRED: Please sign in using your enrolled Multi-Factor Authenticator.");
  }

  if (options.requireSuperAdmin && role !== "super_admin") {
    await writeAdminAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: role || "unverified",
      actorDepartment: department,
      action: options.action || "SUPER_ADMIN_REQUIRED",
      targetType: options.targetType || "admin_endpoint",
      targetId: options.targetId || "unknown",
      status: "denied",
      reason: `Requires super_admin; caller role is '${role}'.`,
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new HttpsError("permission-denied", "Only the Super Admin is authorized for this action.");
  }

  const roleAllowed = ADMIN_ROLE_PERMISSIONS[role] || [];
  const serverAssignedPerms = Array.isArray(adminData.permissions)
    ? adminData.permissions.filter((p) => role === "super_admin" || roleAllowed.includes(p))
    : roleAllowed;
  const effectivePermissions = role === "super_admin" ? ADMIN_ROLE_PERMISSIONS.super_admin : serverAssignedPerms;

  const missing = (requiredPermissions || []).filter((p) => !effectivePermissions.includes(p));
  if (missing.length > 0) {
    await writeAdminAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: role || "unverified",
      actorDepartment: department,
      action: options.action || "PERMISSION_DENIED",
      targetType: options.targetType || "admin_endpoint",
      targetId: options.targetId || "unknown",
      status: "denied",
      reason: `Missing required permission(s): ${missing.join(", ")}`,
      reauthenticated: caller.reauthenticated,
      mfaVerified: caller.mfaVerified
    });
    throw new HttpsError(
      "permission-denied",
      `Insufficient department permissions. Missing: ${missing.join(", ")}`
    );
  }

  return {
    uid: caller.uid,
    email: caller.email,
    displayName: adminData.displayName || caller.name,
    role,
    department,
    permissions: effectivePermissions,
    adminData,
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  };
}


/**
 * Helper: Write standardized notification to /users/{uid}/notifications + /notifications
 * and send FCM push notification if device tokens exist.
 */
async function sendUserNotification({
  recipientUid,
  recipientRole,
  title,
  body,
  type,
  pickupId = null,
  withdrawalId = null,
  areaId = null,
  notifId = null,
  metadata = {}
}) {
  if (!recipientUid) return;
  const id = notifId || `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();

  const payload = {
    id,
    recipientUid,
    recipientRole,
    title: String(title).slice(0, 160),
    body: String(body).slice(0, 500),
    pickupId,
    withdrawalId,
    areaId,
    type,
    metadata,
    read: false,
    createdAt: nowIso
  };

  await Promise.all([
    db.collection("users").doc(recipientUid).collection("notifications").doc(id).set(payload, { merge: true }),
    db.collection("notifications").doc(id).set(payload, { merge: true })
  ]);

  if (recipientUid === "admin") return;

  try {
    const tokensSet = new Set();
    const [userSnap, tokenDocs] = await Promise.all([
      db.collection("users").doc(recipientUid).get(),
      db.collection("users").doc(recipientUid).collection("fcmTokens").get()
    ]);

    if (userSnap.exists && Array.isArray(userSnap.data().fcmTokens)) {
      userSnap.data().fcmTokens.forEach((t) => {
        if (typeof t === "string" && t.length > 10) tokensSet.add(t);
      });
    }
    tokenDocs.forEach((docSnap) => {
      const t = docSnap.data()?.token;
      if (typeof t === "string" && t.length > 10) tokensSet.add(t);
    });

    const tokens = Array.from(tokensSet);
    if (tokens.length > 0) {
      await admin.messaging().sendEachForMulticast({
        tokens,
        notification: {
          title: payload.title,
          body: payload.body
        },
        data: {
          type: String(type),
          pickupId: pickupId ? String(pickupId) : "",
          withdrawalId: withdrawalId ? String(withdrawalId) : "",
          notificationId: String(id)
        }
      });
    }
  } catch (err) {
    console.warn(`[FCM] Push delivery note for ${recipientUid}:`, err.message);
  }
}

/**
 * Helper: Resolve authoritative category rate from /scrapRates collection (segmented by 'customer' vs 'picker')
 */
async function getAuthoritativeRatePerKg(category, audience = "picker") {
  const cleanCategory = VALID_CATEGORIES.includes(category) ? category : "Other";
  const slug = cleanCategory.toLowerCase().replace(/[^a-z0-9]/g, "_");
  const aud = audience === "customer" ? "customer" : "picker";

  const audSnap = await db.collection("scrapRates").doc(`${aud}_${slug}`).get();
  if (audSnap.exists && audSnap.data().active !== false && typeof audSnap.data().pricePerKg === "number") {
    return audSnap.data().pricePerKg;
  }

  const rateSnap = await db.collection("scrapRates").doc(slug).get();
  if (rateSnap.exists && rateSnap.data().active !== false && typeof rateSnap.data().pricePerKg === "number") {
    return rateSnap.data().pricePerKg;
  }
  const querySnap = await db.collection("scrapRates")
    .where("category", "==", cleanCategory)
    .where("active", "==", true)
    .limit(5)
    .get();
  const matchedAud = querySnap.docs.find((d) => d.data().audience === aud && typeof d.data().pricePerKg === "number");
  if (matchedAud) {
    return matchedAud.data().pricePerKg;
  }
  if (!querySnap.empty && typeof querySnap.docs[0].data().pricePerKg === "number") {
    return querySnap.docs[0].data().pricePerKg;
  }
  if (aud === "picker") {
    return DEFAULT_PICKER_CATEGORY_RATES[cleanCategory] || DEFAULT_CATEGORY_RATES[cleanCategory] || 16;
  }
  return DEFAULT_CATEGORY_RATES[cleanCategory] || 18;
}

/**
 * Cloud Function: onPickupCreated
 * Resolves confirmed area + primary picker, keeps exact address/GPS out of pre-acceptance notifications.
 */
exports.onPickupCreated = onDocumentCreated("pickups/{pickupId}", async (event) => {
  const snapshot = event.data;
  if (!snapshot) return;

  const pickupId = event.params.pickupId;
  const pickup = snapshot.data();

  if (pickup.assignmentProcessed === true) {
    return;
  }

  try {
    const areasSnap = await db.collection("serviceAreas").where("active", "==", true).get();
    const serviceAreas = [];
    areasSnap.forEach((docSnap) => {
      serviceAreas.push({ id: docSnap.id, ...docSnap.data() });
    });

    let gpsCoordinates = pickup.gpsCoordinates || null;
    if (!gpsCoordinates) {
      const privSnap = await db.collection("pickups").doc(pickupId).collection("private").doc("location").get();
      if (privSnap.exists && privSnap.data().gpsCoordinates) {
        gpsCoordinates = privSnap.data().gpsCoordinates;
      }
    }

    let detectedArea = null;
    if (gpsCoordinates && typeof gpsCoordinates.lat === "number" && typeof gpsCoordinates.lng === "number") {
      for (const area of serviceAreas) {
        if (isPointInPolygon(gpsCoordinates, area.boundary)) {
          detectedArea = area;
          break;
        }
      }
    }

    const detectedAreaId = detectedArea ? detectedArea.id : null;
    const selectedAreaId = pickup.selectedAreaId || null;
    const areaMismatch = Boolean(detectedAreaId && selectedAreaId && detectedAreaId !== selectedAreaId);

    let finalArea = null;
    let finalStatus = "pending";
    let assignedPickerUid = null;
    let assignedPickerName = null;
    let assignmentMethod = "unassigned";
    let pickerData = null;

    if (areaMismatch) {
      finalArea = serviceAreas.find((a) => a.id === selectedAreaId) || detectedArea;
      finalStatus = "needs_area_review";
      assignmentMethod = "mismatch_flagged";
    } else if (detectedArea) {
      finalArea = detectedArea;
      finalStatus = "assigned";
      assignmentMethod = "gps_confirmed";
    } else if (selectedAreaId) {
      finalArea = serviceAreas.find((a) => a.id === selectedAreaId) || null;
      finalStatus = finalArea ? "assigned" : "needs_area_review";
      assignmentMethod = finalArea ? "manual_selection" : "unassigned";
    } else if (pickup.assignedPickerUid) {
      finalArea = serviceAreas.find((a) => a.id === pickup.finalAreaId) || null;
      finalStatus = "assigned";
      assignmentMethod = pickup.assignmentMethod || "manual_selection";
    } else {
      finalStatus = "needs_area_review";
      assignmentMethod = "unassigned";
    }

    if (finalArea && finalArea.assignedPickerUid && finalStatus === "assigned") {
      const pickerDoc = await db.collection("users").doc(finalArea.assignedPickerUid).get();
      pickerData = pickerDoc.exists ? pickerDoc.data() : null;

      const isActive = pickerData ? pickerData.isActive !== false : true;
      const isOnDuty = pickerData ? pickerData.isOnDuty !== false : true;

      if (isActive && isOnDuty) {
        assignedPickerUid = finalArea.assignedPickerUid;
        assignedPickerName =
          finalArea.assignedPickerName || (pickerData ? pickerData.displayName : "Assigned Collector");
      } else {
        finalStatus = "reassignment_required";
        assignedPickerUid = null;
        assignedPickerName = null;
      }
    }

    const areaLabel = finalArea ? finalArea.areaName : pickup.finalAreaName || pickup.selectedAreaName || "Service Zone";

    await snapshot.ref.update({
      assignmentProcessed: true,
      detectedAreaId,
      detectedAreaName: detectedArea ? detectedArea.areaName : null,
      finalAreaId: finalArea ? finalArea.id : pickup.finalAreaId || null,
      finalAreaName: areaLabel,
      assignedPickerUid,
      assignedPickerName,
      assignedPickerCode: finalArea
        ? finalArea.assignedPickerCode || (pickerData ? pickerData.pickerCode : null)
        : null,
      assignmentMethod,
      status: finalStatus,
      areaMismatch,
      processedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: new Date().toISOString()
    });

    if (assignedPickerUid) {
      await sendUserNotification({
        notifId: `assign_${pickupId}`,
        recipientUid: assignedPickerUid,
        recipientRole: "picker",
        title: "New Scrap Pickup Request",
        body: `Pickup #${pickupId} from ${pickup.customerName || "Customer"} in ${areaLabel} (${pickup.date || "Today"} · ${pickup.slot || ""}). Categories: ${pickup.items || "Scrap"} (${pickup.estimatedWeight || "Est."}). Accept to unlock address.`,
        pickupId,
        areaId: finalArea ? finalArea.id : null,
        type: "pickup_assigned",
        metadata: {
          customerName: pickup.customerName || "Customer",
          serviceArea: areaLabel,
          pickupDate: pickup.date || "",
          preferredTime: pickup.slot || "",
          scrapCategories: pickup.scrapCategories || [pickup.items || "Scrap"],
          estimatedQuantity: pickup.estimatedWeight || "",
          requestCreatedAt: pickup.createdAt || new Date().toISOString()
        }
      });
    } else if (finalStatus === "reassignment_required" || finalStatus === "needs_area_review") {
      await sendUserNotification({
        notifId: `admin_alert_${pickupId}`,
        recipientUid: "admin",
        recipientRole: "admin",
        title:
          finalStatus === "reassignment_required"
            ? "Collector Off Duty: Reassignment Required"
            : "Area Mismatch / Review Required",
        body: `Pickup #${pickupId} in ${areaLabel} requires admin review or manual reassignment.`,
        pickupId,
        type: finalStatus === "reassignment_required" ? "reassignment_required" : "area_review"
      });
    }
  } catch (error) {
    console.error(`[Assignment Error] Failed to process pickup ${pickupId}:`, error);
  }
});

/**
 * PART 1 & 2: Accept pickup order atomically & unlock private location
 */
exports.acceptPickupOrder = onCall(async (request) => {
  const auth = requireAuth(request);
  const { pickupId } = request.data || {};
  if (!pickupId || typeof pickupId !== "string") {
    throw new HttpsError("invalid-argument", "pickupId is required.");
  }

  const pickupRef = db.collection("pickups").doc(pickupId);
  const pickerRef = db.collection("users").doc(auth.uid);

  const result = await db.runTransaction(async (tx) => {
    const [pickupSnap, pickerSnap] = await Promise.all([tx.get(pickupRef), tx.get(pickerRef)]);
    if (!pickupSnap.exists) {
      throw new HttpsError("not-found", "Pickup request not found.");
    }
    const pickup = pickupSnap.data();

    if (pickup.assignedPickerUid && pickup.assignedPickerUid !== auth.uid) {
      throw new HttpsError("permission-denied", "This pickup is assigned to another Picker Boy.");
    }
    if (pickup.acceptedByUid && pickup.acceptedByUid !== auth.uid) {
      throw new HttpsError("failed-precondition", "This pickup has already been accepted by another Picker Boy.");
    }
    if (!["assigned", "pending", "Scheduled", "needs_area_review", "reassignment_required"].includes(pickup.status)) {
      throw new HttpsError("failed-precondition", `Pickup cannot be accepted in status: ${pickup.status}`);
    }

    const nowIso = new Date().toISOString();
    const pickerName =
      (pickerSnap.exists && (pickerSnap.data().displayName || pickerSnap.data().name)) ||
      pickup.assignedPickerName ||
      "Picker Partner";

    tx.update(pickupRef, {
      status: "accepted",
      assignedPickerUid: auth.uid,
      assignedPickerName: pickerName,
      acceptedByUid: auth.uid,
      acceptedAt: nowIso,
      updatedAt: nowIso
    });

    return {
      pickupId,
      customerUid: pickup.customerUid || pickup.userId || null,
      pickerName,
      acceptedAt: nowIso
    };
  });

  if (result.customerUid) {
    await sendUserNotification({
      recipientUid: result.customerUid,
      recipientRole: "customer",
      title: "Picker Boy Accepted Your Pickup",
      body: `${result.pickerName} has accepted pickup #${pickupId} and is preparing to head toward your location.`,
      pickupId,
      type: "pickup_accepted"
    });
  }

  const privSnap = await pickupRef.collection("private").doc("location").get();
  return {
    success: true,
    status: "accepted",
    acceptedAt: result.acceptedAt,
    privateLocation: privSnap.exists ? privSnap.data() : null
  };
});

/**
 * PART 3: Mark Picker Boy as arrived at customer location
 */
exports.markPickerArrived = onCall(async (request) => {
  const auth = requireAuth(request);
  const { pickupId } = request.data || {};
  if (!pickupId || typeof pickupId !== "string") {
    throw new HttpsError("invalid-argument", "pickupId is required.");
  }

  const pickupRef = db.collection("pickups").doc(pickupId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(pickupRef);
    if (!snap.exists) {
      throw new HttpsError("not-found", "Pickup not found.");
    }
    const pickup = snap.data();
    if (pickup.assignedPickerUid !== auth.uid && pickup.acceptedByUid !== auth.uid) {
      throw new HttpsError("permission-denied", "Only the assigned Picker Boy can mark arrival.");
    }
    if (pickup.status !== "accepted") {
      throw new HttpsError("failed-precondition", "Pickup must be accepted before marking arrival.");
    }

    const nowIso = new Date().toISOString();
    tx.update(pickupRef, {
      status: "arrived",
      arrivedAt: nowIso,
      updatedAt: nowIso
    });
    return {
      arrivedAt: nowIso,
      customerUid: pickup.customerUid || pickup.userId || null,
      pickerName: pickup.assignedPickerName || "Your Picker Boy"
    };
  });

  if (result.customerUid) {
    await sendUserNotification({
      recipientUid: result.customerUid,
      recipientRole: "customer",
      title: "Picker Boy Has Arrived!",
      body: `${result.pickerName} has arrived at your location for pickup #${pickupId}.`,
      pickupId,
      type: "picker_arrived"
    });
  }

  return { success: true, status: "arrived", arrivedAt: result.arrivedAt };
});

/**
 * PART 4: Submit mobile scrap inspection + Firebase Storage photo refs
 * Authoritatively recalculates pricePerKg and total using /scrapRates.
 */
exports.submitScrapInspection = onCall(async (request) => {
  const auth = requireAuth(request);
  const {
    pickupId,
    category,
    actualWeightKg,
    quantityCount = 1,
    condition = "Good",
    photoUrls = [],
    storagePaths = [],
    notes = ""
  } = request.data || {};

  if (!pickupId || !VALID_CATEGORIES.includes(category)) {
    throw new HttpsError("invalid-argument", "Valid pickupId and scrap category are required.");
  }
  const weight = Number(actualWeightKg);
  if (!Number.isFinite(weight) || weight <= 0 || weight > 10000) {
    throw new HttpsError("invalid-argument", "Actual weight must be greater than 0 kg.");
  }
  if (!Array.isArray(photoUrls) || photoUrls.length < 1) {
    throw new HttpsError("invalid-argument", "At least one scrap photograph is required.");
  }

  const approvedRatePerKg = await getAuthoritativeRatePerKg(category);
  const pickupRef = db.collection("pickups").doc(pickupId);
  const inspectionId = `INSP_${pickupId}_${Date.now()}`;
  const inspectionRef = pickupRef.collection("inspection").doc(inspectionId);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(pickupRef);
    if (!snap.exists) {
      throw new HttpsError("not-found", "Pickup not found.");
    }
    const pickup = snap.data();
    if (pickup.assignedPickerUid !== auth.uid && pickup.acceptedByUid !== auth.uid) {
      throw new HttpsError("permission-denied", "Only the assigned Picker Boy can submit scrap inspection.");
    }
    if (!["arrived", "inspection_submitted"].includes(pickup.status)) {
      throw new HttpsError("failed-precondition", "Arrival must be recorded before submitting inspection.");
    }

    const isPieceCategory = PIECE_CATEGORIES.has(category);
    const qty = Math.max(1, Number(quantityCount) || 1);
    const baseAmount = Math.round((isPieceCategory ? qty : weight) * approvedRatePerKg);
    const promoBonusApplied = pickup.promoApplied === "FIRST10_EXTRA" ? Math.round(baseAmount * 0.1) : 0;
    const calculatedTotal = baseAmount + promoBonusApplied;
    const nowIso = new Date().toISOString();

    const inspectionDoc = {
      id: inspectionId,
      pickupId,
      pickerUid: auth.uid,
      pickerName: pickup.assignedPickerName || "Picker Partner",
      category,
      actualWeightKg: weight,
      quantityCount: Number(quantityCount) > 0 ? Number(quantityCount) : 1,
      condition: String(condition).slice(0, 120),
      approvedRatePerKg,
      calculatedTotal,
      promoBonusApplied,
      photoUrls: photoUrls.slice(0, 10),
      storagePaths: Array.isArray(storagePaths) ? storagePaths.slice(0, 10) : [],
      notes: String(notes || "").slice(0, 600),
      submittedAt: nowIso
    };

    tx.set(inspectionRef, inspectionDoc);
    tx.update(pickupRef, {
      status: "inspection_submitted",
      inspectionId,
      inspectionSubmittedAt: nowIso,
      totalPayout: calculatedTotal,
      promoBonusAmount: promoBonusApplied,
      actualWeightKg: weight,
      approvedRatePerKg,
      verifiedCategory: category,
      updatedAt: nowIso
    });

    return {
      inspectionDoc,
      customerUid: pickup.customerUid || pickup.userId || null
    };
  });

  if (result.customerUid) {
    await sendUserNotification({
      recipientUid: result.customerUid,
      recipientRole: "customer",
      title: "Scrap Inspection Submitted",
      body: `Inspection complete for pickup #${pickupId}: ${weight} kg ${category} @ ₹${approvedRatePerKg}/kg = ₹${result.inspectionDoc.calculatedTotal}.`,
      pickupId,
      type: "inspection_submitted"
    });
  }

  return { success: true, status: "inspection_submitted", inspection: result.inspectionDoc };
});

/**
 * PART 5A: Picker Boy declares SCRAP COLLECTED (does NOT credit wallet yet!)
 */
exports.declareScrapCollected = onCall(async (request) => {
  const auth = requireAuth(request);
  const { pickupId } = request.data || {};
  if (!pickupId || typeof pickupId !== "string") {
    throw new HttpsError("invalid-argument", "pickupId is required.");
  }

  const pickupRef = db.collection("pickups").doc(pickupId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(pickupRef);
    if (!snap.exists) {
      throw new HttpsError("not-found", "Pickup not found.");
    }
    const pickup = snap.data();
    if (pickup.assignedPickerUid !== auth.uid && pickup.acceptedByUid !== auth.uid) {
      throw new HttpsError("permission-denied", "Only the assigned Picker Boy can declare collection.");
    }
    if (pickup.status !== "inspection_submitted" || !pickup.inspectionId) {
      throw new HttpsError("failed-precondition", "Scrap photography & inspection must be submitted before marking collected.");
    }

    const nowIso = new Date().toISOString();
    tx.update(pickupRef, {
      status: "awaiting_customer_confirmation",
      pickerCollectionConfirmedAt: nowIso,
      updatedAt: nowIso
    });

    return {
      customerUid: pickup.customerUid || pickup.userId || null,
      collectedAt: nowIso
    };
  });

  if (result.customerUid) {
    await sendUserNotification({
      recipientUid: result.customerUid,
      recipientRole: "customer",
      title: "Scrap Collected — Confirmation Needed",
      body: "Your scrap has been collected! Please review and confirm the collection details.",
      pickupId,
      type: "awaiting_customer_confirmation"
    });
  }

  return { success: true, status: "awaiting_customer_confirmation", collectedAt: result.collectedAt };
});

/**
 * PART 5B & 6: Customer confirms collection -> single atomic idempotent wallet credit
 */
exports.confirmCollectionAndCreditWallet = onCall(async (request) => {
  const auth = requireAuth(request);
  const { pickupId } = request.data || {};
  if (!pickupId || typeof pickupId !== "string") {
    throw new HttpsError("invalid-argument", "pickupId is required.");
  }

  const pickupRef = db.collection("pickups").doc(pickupId);
  const txId = `CREDIT_PICKUP_${pickupId}`;

  const result = await db.runTransaction(async (tx) => {
    const pickupSnap = await tx.get(pickupRef);
    if (!pickupSnap.exists) {
      throw new HttpsError("not-found", "Pickup not found.");
    }
    const pickup = pickupSnap.data();
    const customerUid = pickup.customerUid || pickup.userId;
    if (customerUid !== auth.uid) {
      throw new HttpsError("permission-denied", "Only the pickup customer can confirm collection.");
    }

    const ledgerRef = db.collection("users").doc(customerUid).collection("walletTransactions").doc(txId);
    const compatTxRef = db.collection("transactions").doc(txId);
    const userRef = db.collection("users").doc(customerUid);

    const [ledgerSnap, userSnap] = await Promise.all([tx.get(ledgerRef), tx.get(userRef)]);

    if (pickup.walletCredited === true || ledgerSnap.exists) {
      return {
        alreadyCredited: true,
        amountCredited: pickup.totalPayout || 0,
        transactionId: txId,
        customerUid
      };
    }

    if (pickup.status !== "awaiting_customer_confirmation" || !pickup.pickerCollectionConfirmedAt) {
      throw new HttpsError(
        "failed-precondition",
        "Both Picker Boy declaration and submitted inspection are required before confirming collection."
      );
    }
    if (pickup.status === "disputed") {
      throw new HttpsError("failed-precondition", "Disputed pickups cannot be credited until resolved by admin.");
    }

    let creditAmount = Number(pickup.totalPayout || 0);
    if (pickup.inspectionId) {
      const inspSnap = await tx.get(pickupRef.collection("inspection").doc(pickup.inspectionId));
      if (inspSnap.exists) {
        creditAmount = Number(inspSnap.data().calculatedTotal || creditAmount);
      }
    }
    if (!Number.isFinite(creditAmount) || creditAmount <= 0) {
      throw new HttpsError("failed-precondition", "Verified payout amount must be greater than ₹0.");
    }

    const nowIso = new Date().toISOString();
    const userData = userSnap.exists ? userSnap.data() : {};
    const prevBalance = typeof userData.balance === "number" ? userData.balance : 0;
    const prevTotalEarnings = typeof userData.totalEarnings === "number" ? userData.totalEarnings : 0;
    const newBalance = prevBalance + creditAmount;

    const ledgerDoc = {
      id: txId,
      userId: customerUid,
      type: "credit",
      category: "pickup_credit",
      pickupId,
      amount: creditAmount,
      title: `Pickup Payout (#${pickupId})`,
      subtitle: `${pickup.verifiedCategory || pickup.items || "Scrap"} · ${pickup.actualWeightKg || ""} kg · Verified Dual Confirmation`,
      date: "Just now",
      createdAt: nowIso
    };

    tx.set(ledgerRef, ledgerDoc);
    tx.set(compatTxRef, ledgerDoc);
    tx.set(
      userRef,
      {
        uid: customerUid,
        balance: newBalance,
        totalEarnings: prevTotalEarnings + creditAmount,
        updatedAt: nowIso
      },
      { merge: true }
    );
    tx.update(pickupRef, {
      status: "completed",
      customerConfirmedUid: auth.uid,
      customerConfirmedAt: nowIso,
      completedAt: nowIso,
      walletCredited: true,
      walletTransactionId: txId,
      totalPayout: creditAmount,
      updatedAt: nowIso
    });

    return {
      alreadyCredited: false,
      amountCredited: creditAmount,
      newBalance,
      transactionId: txId,
      customerUid,
      pickerUid: pickup.assignedPickerUid || null
    };
  });

  if (!result.alreadyCredited) {
    await sendUserNotification({
      notifId: `wallet_credit_${pickupId}`,
      recipientUid: result.customerUid,
      recipientRole: "customer",
      title: `₹${result.amountCredited} Credited to Wallet`,
      body: `₹${result.amountCredited} has been credited to your Scrap Pay wallet for completed pickup #${pickupId}.`,
      pickupId,
      type: "wallet_credited"
    });
  }

  return {
    success: true,
    status: "completed",
    alreadyCredited: result.alreadyCredited,
    amountCredited: result.amountCredited,
    transactionId: result.transactionId
  };
});

/**
 * PART 5C: Customer reports a problem -> blocks wallet credit, notifies admin
 */
exports.reportCollectionDispute = onCall(async (request) => {
  const auth = requireAuth(request);
  const { pickupId, reason } = request.data || {};
  if (!pickupId || !reason || String(reason).trim().length < 5) {
    throw new HttpsError("invalid-argument", "pickupId and a detailed problem description (min 5 chars) are required.");
  }

  const pickupRef = db.collection("pickups").doc(pickupId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(pickupRef);
    if (!snap.exists) {
      throw new HttpsError("not-found", "Pickup not found.");
    }
    const pickup = snap.data();
    const customerUid = pickup.customerUid || pickup.userId;
    if (customerUid !== auth.uid) {
      throw new HttpsError("permission-denied", "Only the customer can report a problem for this pickup.");
    }
    if (pickup.walletCredited === true) {
      throw new HttpsError("failed-precondition", "Cannot dispute an already credited pickup.");
    }

    const nowIso = new Date().toISOString();
    tx.update(pickupRef, {
      status: "disputed",
      disputedByUid: auth.uid,
      disputeReason: String(reason).trim().slice(0, 600),
      disputedAt: nowIso,
      updatedAt: nowIso
    });
  });

  await sendUserNotification({
    recipientUid: "admin",
    recipientRole: "admin",
    title: "Customer Dispute Reported",
    body: `Customer reported an issue on pickup #${pickupId}: "${String(reason).trim().slice(0, 200)}". Wallet credit locked pending review.`,
    pickupId,
    type: "dispute_reported"
  });

  return { success: true, status: "disputed" };
});

/**
 * PART 8: Customer Withdrawal Request with atomic balance reservation & double-submit lock
 */
exports.requestWithdrawal = onCall(async (request) => {
  const auth = requireAuth(request);
  const { amount, bankAccountId, idempotencyKey } = request.data || {};

  const numAmount = Number(amount);
  if (!Number.isFinite(numAmount) || numAmount <= 0) {
    throw new HttpsError("invalid-argument", "Withdrawal amount must be greater than zero.");
  }
  if (!bankAccountId || typeof bankAccountId !== "string") {
    throw new HttpsError("invalid-argument", "Please select a saved bank account.");
  }

  const cleanIdempotencyKey = String(idempotencyKey || `WD_${auth.uid}_${Date.now()}`).slice(0, 128);
  const userRef = db.collection("users").doc(auth.uid);
  const bankRef = userRef.collection("bankAccounts").doc(bankAccountId);
  const withdrawalId = `WD_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const withdrawalRef = db.collection("withdrawals").doc(withdrawalId);
  const lockRef = db.collection("withdrawalLocks").doc(`${auth.uid}_${cleanIdempotencyKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`);

  const res = await db.runTransaction(async (tx) => {
    const [userSnap, bankSnap, lockSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(bankRef),
      tx.get(lockRef)
    ]);

    if (lockSnap.exists) {
      throw new HttpsError("already-exists", "Duplicate withdrawal request prevented.");
    }
    if (!bankSnap.exists) {
      throw new HttpsError("failed-precondition", "Selected bank account does not exist.");
    }
    const bank = bankSnap.data();
    if (bank.ownerUid !== auth.uid || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bank.ifscCode || "")) {
      throw new HttpsError("failed-precondition", "Valid verified bank details are required.");
    }

    const userData = userSnap.exists ? userSnap.data() : {};
    const availableBalance = typeof userData.balance === "number" ? userData.balance : 0;
    if (numAmount > availableBalance) {
      throw new HttpsError("failed-precondition", `Withdrawal amount cannot exceed available balance (₹${availableBalance}).`);
    }

    const nowIso = new Date().toISOString();
    const newBalance = availableBalance - numAmount;
    const reserveTxId = `WITHDRAW_RESERVE_${withdrawalId}`;
    const reserveLedgerRef = userRef.collection("walletTransactions").doc(reserveTxId);
    const reserveCompatRef = db.collection("transactions").doc(reserveTxId);

    const withdrawalDoc = {
      id: withdrawalId,
      customerUid: auth.uid,
      customerName: userData.displayName || auth.token.name || "ScrapPay Customer",
      bankAccountId,
      accountHolderName: bank.accountHolderName,
      maskedAccountNumber: bank.maskedAccountNumber,
      ifscCode: bank.ifscCode,
      bankName: bank.bankName || "Bank Account",
      amount: numAmount,
      idempotencyKey: cleanIdempotencyKey,
      status: "pending_admin_review",
      requestedAt: nowIso
    };

    const ledgerDoc = {
      id: reserveTxId,
      userId: auth.uid,
      type: "debit",
      category: "withdrawal_reserve",
      withdrawalId,
      amount: numAmount,
      title: `Withdrawal Request (#${withdrawalId})`,
      subtitle: `${bank.bankName || "Bank"} ${bank.maskedAccountNumber} (${bank.ifscCode}) · Pending Admin Review`,
      date: "Just now",
      createdAt: nowIso
    };

    tx.set(lockRef, { withdrawalId, customerUid: auth.uid, createdAt: nowIso });
    tx.set(userRef, { balance: newBalance, updatedAt: nowIso }, { merge: true });
    tx.set(withdrawalRef, withdrawalDoc);
    tx.set(reserveLedgerRef, ledgerDoc);
    tx.set(reserveCompatRef, ledgerDoc);

    return { withdrawalDoc, newBalance };
  });

  await Promise.all([
    sendUserNotification({
      recipientUid: auth.uid,
      recipientRole: "customer",
      title: "Withdrawal Request Submitted",
      body: "Your withdrawal request has been submitted successfully. Scrap Pay's admin team will review and process your request.",
      withdrawalId,
      type: "withdrawal_submitted"
    }),
    sendUserNotification({
      recipientUid: "admin",
      recipientRole: "admin",
      title: "New Withdrawal Request",
      body: `${res.withdrawalDoc.customerName} requested ₹${numAmount} to ${res.withdrawalDoc.maskedAccountNumber} (${res.withdrawalDoc.ifscCode}).`,
      withdrawalId,
      type: "withdrawal_review_needed"
    })
  ]);

  return {
    success: true,
    withdrawal: res.withdrawalDoc,
    newBalance: res.newBalance,
    message: "Your withdrawal request has been submitted successfully. Scrap Pay's admin team will review and process your request."
  };
});

const DEFAULT_FINANCIAL_LIMITS = {
  id: "financialGovernance",
  standardMaxAmount: 10000,
  highValueThreshold: 10000,
  dailyPayoutLimit: 50000,
  requireSeparatePreparerAndApprover: true
};

const DEFAULT_SUPPORT_SLA_CONFIG = {
  id: "supportSlaConfig",
  lowHours: 48,
  mediumHours: 24,
  highHours: 4,
  criticalHours: 1,
  autoEscalateDepartment: "super_admin"
};

async function loadFinancialLimits() {
  const snap = await db.collection("system").doc("financialGovernance").get();
  return {
    ...DEFAULT_FINANCIAL_LIMITS,
    ...(snap.exists ? snap.data() || {} : {})
  };
}

function computeSlaDeadlineIso(createdAtIso, priority, sla = DEFAULT_SUPPORT_SLA_CONFIG) {
  const baseMs = new Date(createdAtIso || Date.now()).getTime() || Date.now();
  const hours =
    priority === "critical"
      ? Math.max(1, Number(sla.criticalHours || 1))
      : priority === "high"
      ? Math.max(1, Number(sla.highHours || 4))
      : priority === "low"
      ? Math.max(1, Number(sla.lowHours || 48))
      : Math.max(1, Number(sla.mediumHours || 24));
  return new Date(baseMs + hours * 60 * 60 * 1000).toISOString();
}

/**
 * PART 9A-1: Financial Stage 1 — Prepare Withdrawal Payout Batch
 */
exports.adminPrepareWithdrawal = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["finance:prepare_payouts"], {
    action: "WITHDRAWAL_PREPARE",
    targetType: "withdrawal",
    targetId: request.data?.withdrawalId || "unknown",
    requireRecentAuthSeconds: 300
  });
  const { withdrawalId } = request.data || {};
  if (!withdrawalId) throw new HttpsError("invalid-argument", "withdrawalId is required.");

  const limits = await loadFinancialLimits();
  const wRef = db.collection("withdrawals").doc(withdrawalId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(wRef);
    if (!snap.exists) throw new HttpsError("not-found", "Withdrawal request not found.");
    const w = snap.data();
    if (w.status !== "pending_admin_review") {
      throw new HttpsError("failed-precondition", `Cannot prepare withdrawal in status: ${w.status}`);
    }
    const nowIso = new Date().toISOString();
    const highValue = Number(w.amount || 0) >= limits.highValueThreshold || Number(w.amount || 0) > limits.standardMaxAmount;
    tx.update(wRef, {
      status: "prepared",
      preparedByUid: adminAuth.uid,
      preparedByEmail: adminAuth.email,
      preparedAt: nowIso,
      requiresSuperAdminCoApproval: highValue,
      dutiesSeparationEnforced: Boolean(limits.requireSeparatePreparerAndApprover),
      updatedAt: nowIso
    });
    return { amount: w.amount, beforeStatus: w.status };
  });

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "WITHDRAWAL_PREPARE",
    targetType: "withdrawal",
    targetId: withdrawalId,
    status: "success",
    beforeValue: { status: result.beforeStatus, amount: result.amount },
    afterValue: { status: "prepared", amount: result.amount },
    reauthenticated: adminAuth.reauthenticated,
    mfaVerified: adminAuth.mfaVerified
  });

  return { success: true, status: "prepared" };
});

/**
 * PART 9A-2: Financial Stage 2 — Verify Withdrawal Bank Details & Ledger Reserve
 */
exports.adminVerifyWithdrawal = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["finance:verify_payouts"], {
    action: "WITHDRAWAL_VERIFY",
    targetType: "withdrawal",
    targetId: request.data?.withdrawalId || "unknown",
    requireRecentAuthSeconds: 300
  });
  const { withdrawalId } = request.data || {};
  if (!withdrawalId) throw new HttpsError("invalid-argument", "withdrawalId is required.");

  const limits = await loadFinancialLimits();
  const wRef = db.collection("withdrawals").doc(withdrawalId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(wRef);
    if (!snap.exists) throw new HttpsError("not-found", "Withdrawal request not found.");
    const w = snap.data();
    if (w.status !== "prepared") {
      throw new HttpsError("failed-precondition", `Withdrawal must be prepared before verification (current: ${w.status}).`);
    }
    const nowIso = new Date().toISOString();
    const highValue = Number(w.amount || 0) >= limits.highValueThreshold || Number(w.amount || 0) > limits.standardMaxAmount;
    tx.update(wRef, {
      status: "verified",
      verifiedByUid: adminAuth.uid,
      verifiedByEmail: adminAuth.email,
      verifiedAt: nowIso,
      requiresSuperAdminCoApproval: highValue,
      updatedAt: nowIso
    });
    return { amount: w.amount, beforeStatus: w.status };
  });

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "WITHDRAWAL_VERIFY",
    targetType: "withdrawal",
    targetId: withdrawalId,
    status: "success",
    beforeValue: { status: result.beforeStatus, amount: result.amount },
    afterValue: { status: "verified", amount: result.amount },
    reauthenticated: adminAuth.reauthenticated,
    mfaVerified: adminAuth.mfaVerified
  });

  return { success: true, status: "verified" };
});

/**
 * PART 9A-3: Financial Stage 3 — Approve Withdrawal (enforces duty separation, daily limits, & high-value Super Admin gate)
 */
exports.adminApproveWithdrawal = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["finance:approve_withdrawals"], {
    action: "APPROVE_WITHDRAWAL",
    targetType: "withdrawal",
    targetId: request.data?.withdrawalId || "unknown",
    requireRecentAuthSeconds: 300
  });
  const { withdrawalId } = request.data || {};
  if (!withdrawalId) throw new HttpsError("invalid-argument", "withdrawalId is required.");

  const [limits, allWithdrawalsSnap] = await Promise.all([
    loadFinancialLimits(),
    db.collection("withdrawals").get()
  ]);
  const todayPrefix = new Date().toISOString().slice(0, 10);
  const todayTotal = allWithdrawalsSnap.docs.reduce((sum, d) => {
    const row = d.data();
    const settling = ["approved", "awaiting_super_admin_co_approval", "paid"].includes(row.status);
    const sameDay = String(row.reviewedAt || row.paidAt || row.requestedAt || "").startsWith(todayPrefix);
    return settling && sameDay ? sum + Number(row.amount || 0) : sum;
  }, 0);

  const wRef = db.collection("withdrawals").doc(withdrawalId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(wRef);
    if (!snap.exists) throw new HttpsError("not-found", "Withdrawal request not found.");
    const w = snap.data();
    if (!["verified", "pending_admin_review"].includes(w.status)) {
      throw new HttpsError("failed-precondition", `Cannot approve withdrawal in status: ${w.status}`);
    }
    if (
      limits.requireSeparatePreparerAndApprover &&
      w.preparedByUid &&
      w.preparedByUid === adminAuth.uid &&
      adminAuth.role !== "super_admin"
    ) {
      throw new HttpsError(
        "permission-denied",
        "Duty separation enforced: the preparer cannot be the sole final approver of this payout."
      );
    }
    const amt = Number(w.amount || 0);
    if (todayTotal + amt > limits.dailyPayoutLimit) {
      throw new HttpsError(
        "failed-precondition",
        `Daily payout limit of ₹${limits.dailyPayoutLimit} would be exceeded.`
      );
    }
    const highValue = amt >= limits.highValueThreshold || amt > limits.standardMaxAmount;
    const nextStatus = highValue ? "awaiting_super_admin_co_approval" : "approved";
    const nowIso = new Date().toISOString();
    tx.update(wRef, {
      status: nextStatus,
      reviewedByAdminUid: adminAuth.uid,
      reviewedByAdminEmail: adminAuth.email,
      reviewedAt: nowIso,
      requiresSuperAdminCoApproval: highValue,
      updatedAt: nowIso
    });
    return {
      customerUid: w.customerUid,
      amount: amt,
      beforeStatus: w.status,
      nextStatus,
      nowIso
    };
  });

  await Promise.all([
    result.nextStatus === "approved"
      ? sendUserNotification({
          recipientUid: result.customerUid,
          recipientRole: "customer",
          title: "Withdrawal Approved",
          body: `Your withdrawal request #${withdrawalId} for ₹${result.amount} has been approved and queued for bank payout.`,
          withdrawalId,
          type: "withdrawal_approved"
        })
      : Promise.resolve(),
    writeAdminAuditLog({
      actorUid: adminAuth.uid,
      actorEmail: adminAuth.email,
      actorRole: adminAuth.role,
      actorDepartment: adminAuth.department,
      action: "APPROVE_WITHDRAWAL",
      targetType: "withdrawal",
      targetId: withdrawalId,
      status: "success",
      beforeValue: { status: result.beforeStatus, amount: result.amount },
      afterValue: { status: result.nextStatus, amount: result.amount },
      reauthenticated: adminAuth.reauthenticated,
      mfaVerified: adminAuth.mfaVerified
    })
  ]);

  return { success: true, status: result.nextStatus };
});

/**
 * PART 9A-4: Super Admin Co-Approval for High-Value Payouts
 */
exports.adminCoApproveWithdrawal = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["admin:authorize_exceptional"], {
    requireSuperAdmin: true,
    action: "WITHDRAWAL_CO_APPROVE",
    targetType: "withdrawal",
    targetId: request.data?.withdrawalId || "unknown",
    requireRecentAuthSeconds: 300
  });
  const { withdrawalId } = request.data || {};
  if (!withdrawalId) throw new HttpsError("invalid-argument", "withdrawalId is required.");

  const wRef = db.collection("withdrawals").doc(withdrawalId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(wRef);
    if (!snap.exists) throw new HttpsError("not-found", "Withdrawal request not found.");
    const w = snap.data();
    if (w.status !== "awaiting_super_admin_co_approval") {
      throw new HttpsError("failed-precondition", `Withdrawal is not awaiting Super Admin co-approval (current: ${w.status}).`);
    }
    if (w.reviewedByAdminUid === adminAuth.uid && w.preparedByUid === adminAuth.uid) {
      throw new HttpsError("permission-denied", "Independent Super Admin co-approval is required.");
    }
    const nowIso = new Date().toISOString();
    tx.update(wRef, {
      status: "approved",
      coApprovedBySuperAdminUid: adminAuth.uid,
      coApprovedBySuperAdminEmail: adminAuth.email,
      coApprovedAt: nowIso,
      updatedAt: nowIso
    });
    return { customerUid: w.customerUid, amount: w.amount, beforeStatus: w.status };
  });

  await Promise.all([
    sendUserNotification({
      recipientUid: result.customerUid,
      recipientRole: "customer",
      title: "High-Value Withdrawal Approved",
      body: `Your withdrawal request #${withdrawalId} for ₹${result.amount} passed dual authorization and is queued for payout.`,
      withdrawalId,
      type: "withdrawal_approved"
    }),
    writeAdminAuditLog({
      actorUid: adminAuth.uid,
      actorEmail: adminAuth.email,
      actorRole: adminAuth.role,
      actorDepartment: adminAuth.department,
      action: "WITHDRAWAL_CO_APPROVE",
      targetType: "withdrawal",
      targetId: withdrawalId,
      status: "success",
      beforeValue: { status: result.beforeStatus, amount: result.amount },
      afterValue: { status: "approved", amount: result.amount },
      reauthenticated: adminAuth.reauthenticated,
      mfaVerified: adminAuth.mfaVerified
    })
  ]);

  return { success: true, status: "approved" };
});

/**
 * PART 9B: Financial Department Admin Rejects Pending/Unsettled Withdrawal Request & Restores Balance
 */
exports.adminRejectWithdrawal = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["finance:approve_withdrawals"], {
    action: "REJECT_WITHDRAWAL",
    targetType: "withdrawal",
    targetId: request.data?.withdrawalId || "unknown",
    requireRecentAuthSeconds: 300
  });
  const { withdrawalId, reason } = request.data || {};
  if (!withdrawalId || !reason || String(reason).trim().length < 3) {
    throw new HttpsError("invalid-argument", "withdrawalId and a mandatory rejection reason are required.");
  }

  const wRef = db.collection("withdrawals").doc(withdrawalId);
  const cleanReason = String(reason).trim().slice(0, 500);
  const result = await db.runTransaction(async (tx) => {
    const wSnap = await tx.get(wRef);
    if (!wSnap.exists) throw new HttpsError("not-found", "Withdrawal request not found.");
    const w = wSnap.data();
    if (w.status === "paid" || w.status === "rejected") {
      throw new HttpsError("failed-precondition", `Immutable completed/settled withdrawal (${w.status}) cannot be modified or deleted.`);
    }
    if (!["pending_admin_review", "prepared", "verified", "awaiting_super_admin_co_approval", "approved"].includes(w.status)) {
      throw new HttpsError("failed-precondition", `Cannot reject withdrawal in status: ${w.status}`);
    }

    const userRef = db.collection("users").doc(w.customerUid);
    const refundTxId = `WITHDRAW_REFUND_${withdrawalId}`;
    const refundLedgerRef = userRef.collection("walletTransactions").doc(refundTxId);
    const refundCompatRef = db.collection("transactions").doc(refundTxId);

    const [userSnap, refundSnap] = await Promise.all([tx.get(userRef), tx.get(refundLedgerRef)]);
    const nowIso = new Date().toISOString();

    if (!refundSnap.exists) {
      const prevBal = userSnap.exists && typeof userSnap.data().balance === "number" ? userSnap.data().balance : 0;
      const refundDoc = {
        id: refundTxId,
        uniqueTxId: refundTxId,
        userId: w.customerUid,
        type: "credit",
        category: "withdrawal_refund",
        withdrawalId,
        immutable: true,
        amount: w.amount,
        title: `Withdrawal Refund (#${withdrawalId})`,
        subtitle: `Rejected: ${cleanReason.slice(0, 200)} · Funds restored to wallet`,
        date: nowIso.slice(0, 10),
        createdAt: nowIso
      };
      tx.set(userRef, { balance: prevBal + w.amount, updatedAt: nowIso }, { merge: true });
      tx.set(refundLedgerRef, refundDoc);
      tx.set(refundCompatRef, refundDoc);
    }

    tx.update(wRef, {
      status: "rejected",
      rejectionReason: cleanReason,
      reviewedByAdminUid: adminAuth.uid,
      reviewedByAdminEmail: adminAuth.email,
      reviewedAt: nowIso,
      updatedAt: nowIso
    });

    return { customerUid: w.customerUid, amount: w.amount, beforeStatus: w.status };
  });

  await Promise.all([
    sendUserNotification({
      recipientUid: result.customerUid,
      recipientRole: "customer",
      title: "Withdrawal Rejected — Funds Restored",
      body: `Your withdrawal request #${withdrawalId} (₹${result.amount}) was rejected: "${cleanReason}". ₹${result.amount} has been restored to your wallet.`,
      withdrawalId,
      type: "withdrawal_rejected"
    }),
    writeAdminAuditLog({
      actorUid: adminAuth.uid,
      actorEmail: adminAuth.email,
      actorRole: adminAuth.role,
      actorDepartment: adminAuth.department,
      action: "REJECT_WITHDRAWAL",
      targetType: "withdrawal",
      targetId: withdrawalId,
      status: "success",
      beforeValue: { status: result.beforeStatus, amount: result.amount },
      afterValue: { status: "rejected", refundedAmount: result.amount },
      reason: cleanReason,
      reauthenticated: adminAuth.reauthenticated,
      mfaVerified: adminAuth.mfaVerified
    })
  ]);

  return { success: true, status: "rejected" };
});

/**
 * PART 9C: Financial Department Admin Marks Approved Withdrawal Paid (UTR / Reference)
 */
exports.adminMarkWithdrawalPaid = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["finance:record_payouts"], {
    action: "MARK_WITHDRAWAL_PAID",
    targetType: "withdrawal",
    targetId: request.data?.withdrawalId || "unknown",
    requireRecentAuthSeconds: 300
  });
  const { withdrawalId, payoutReference } = request.data || {};
  if (!withdrawalId || !payoutReference || String(payoutReference).trim().length < 4) {
    throw new HttpsError("invalid-argument", "withdrawalId and a valid bank transfer / UTR reference number are required.");
  }

  const cleanUtr = String(payoutReference).trim().slice(0, 128);
  const wRef = db.collection("withdrawals").doc(withdrawalId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(wRef);
    if (!snap.exists) throw new HttpsError("not-found", "Withdrawal request not found.");
    const w = snap.data();
    if (w.status !== "approved") {
      throw new HttpsError("failed-precondition", "Withdrawal must be approved before marking as paid.");
    }
    const nowIso = new Date().toISOString();
    tx.update(wRef, {
      status: "paid",
      payoutReference: cleanUtr,
      paidByAdminUid: adminAuth.uid,
      paidByAdminEmail: adminAuth.email,
      paidAt: nowIso,
      updatedAt: nowIso
    });
    return { customerUid: w.customerUid, amount: w.amount, beforeStatus: w.status };
  });

  await Promise.all([
    sendUserNotification({
      recipientUid: result.customerUid,
      recipientRole: "customer",
      title: "Withdrawal Paid to Your Bank",
      body: `₹${result.amount} has been transferred to your bank account for withdrawal #${withdrawalId} (Ref: ${cleanUtr}).`,
      withdrawalId,
      type: "withdrawal_paid"
    }),
    writeAdminAuditLog({
      actorUid: adminAuth.uid,
      actorEmail: adminAuth.email,
      actorRole: adminAuth.role,
      actorDepartment: adminAuth.department,
      action: "MARK_WITHDRAWAL_PAID",
      targetType: "withdrawal",
      targetId: withdrawalId,
      status: "success",
      beforeValue: { status: result.beforeStatus, amount: result.amount },
      afterValue: { status: "paid", payoutReference: cleanUtr, amount: result.amount },
      reauthenticated: adminAuth.reauthenticated,
      mfaVerified: adminAuth.mfaVerified
    })
  ]);

  return { success: true, status: "paid" };
});

/**
 * PART 9D: Super Admin Co-Authorized Append-Only Ledger Reversal / Adjustment
 */
exports.adminCreateLedgerAdjustment = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["admin:authorize_exceptional"], {
    requireSuperAdmin: true,
    action: "APPEND_LEDGER_ADJUSTMENT",
    targetType: "wallet_transaction",
    targetId: String(request.data?.referenceTransactionId || "unknown"),
    requireRecentAuthSeconds: 300
  });

  const { userId, entryKind = "reversal", direction = "debit", amount, referenceTransactionId, reason } = request.data || {};
  const cleanUid = String(userId || "").trim();
  const cleanRefTx = String(referenceTransactionId || "").trim();
  const cleanReason = String(reason || "").trim().slice(0, 350);
  const numAmount = Math.round(Number(amount || 0) * 100) / 100;

  if (!cleanUid || !cleanRefTx || !Number.isFinite(numAmount) || numAmount <= 0 || cleanReason.length < 6) {
    throw new HttpsError("invalid-argument", "userId, referenceTransactionId, positive amount, and reason (min 6 chars) are required.");
  }

  const origUserTx = await db.collection("users").doc(cleanUid).collection("walletTransactions").doc(cleanRefTx).get();
  const origCompatTx = await db.collection("transactions").doc(cleanRefTx).get();
  if (!origUserTx.exists && !origCompatTx.exists) {
    throw new HttpsError("not-found", `Original transaction '${cleanRefTx}' not found.`);
  }

  const nowIso = new Date().toISOString();
  const prefix = entryKind === "adjustment" ? "ADJ" : "REV";
  const uniqueTxId = `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const dir = direction === "credit" ? "credit" : "debit";
  const signedDelta = dir === "credit" ? numAmount : -numAmount;

  const txDoc = {
    id: uniqueTxId,
    uniqueTxId,
    userId: cleanUid,
    type: dir,
    category: entryKind === "adjustment" ? "manual_adjustment" : "ledger_reversal",
    referenceTransactionId: cleanRefTx,
    createdByUid: adminAuth.uid,
    coApprovedByUid: adminAuth.uid,
    reason: cleanReason,
    immutable: true,
    amount: numAmount,
    title: entryKind === "adjustment" ? `Authorized Adjustment (${cleanRefTx})` : `Ledger Reversal for ${cleanRefTx}`,
    subtitle: `${cleanReason} · Ref Tx: ${cleanRefTx}`,
    date: nowIso.slice(0, 10),
    createdAt: nowIso
  };

  const userRef = db.collection("users").doc(cleanUid);
  const { newBalance } = await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) throw new HttpsError("not-found", "Customer user wallet not found.");
    const prevBal = typeof userSnap.data().balance === "number" ? userSnap.data().balance : 0;
    const nextBal = Math.round((prevBal + signedDelta) * 100) / 100;
    if (nextBal < 0) throw new HttpsError("failed-precondition", "Reversal debit would drop wallet balance below ₹0.");
    tx.set(userRef, { balance: nextBal, updatedAt: nowIso }, { merge: true });
    tx.set(userRef.collection("walletTransactions").doc(uniqueTxId), txDoc);
    tx.set(db.collection("transactions").doc(uniqueTxId), txDoc);
    return { newBalance: nextBal };
  });

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "APPEND_LEDGER_ADJUSTMENT",
    targetType: "wallet_transaction",
    targetId: uniqueTxId,
    status: "success",
    afterValue: { userId: cleanUid, referenceTransactionId: cleanRefTx, amount: numAmount, direction: dir, newBalance },
    reason: cleanReason,
    reauthenticated: adminAuth.reauthenticated,
    mfaVerified: adminAuth.mfaVerified
  });

  return { success: true, transaction: txDoc, newBalance };
});

/**
 * PART 9E: Financial Daily Transaction Reconciliation
 */
exports.adminRunDailyReconciliation = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["finance:reconcile_ledger"], {
    action: "RUN_DAILY_RECONCILIATION",
    targetType: "financial_reconciliation",
    targetId: `RECON_${String(request.data?.dateKey || new Date().toISOString().slice(0, 10)).slice(0, 10)}`
  });
  const dateKey = String(request.data?.dateKey || new Date().toISOString().slice(0, 10)).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new HttpsError("invalid-argument", "dateKey must be YYYY-MM-DD.");
  }

  const [txSnap, wdSnap] = await Promise.all([
    db.collection("transactions").limit(1000).get(),
    db.collection("withdrawals").limit(1000).get()
  ]);

  let creditsTotal = 0;
  let refundsTotal = 0;
  let adjustmentsTotal = 0;
  let withdrawalReservesTotal = 0;
  let txCount = 0;
  txSnap.forEach((d) => {
    const t = d.data();
    if (!String(t.createdAt || "").startsWith(dateKey)) return;
    txCount++;
    const amt = Number(t.amount || 0);
    if (t.category === "withdrawal_refund") refundsTotal += amt;
    else if (t.category === "ledger_reversal" || t.category === "manual_adjustment") adjustmentsTotal += t.type === "credit" ? amt : -amt;
    else if (t.category === "withdrawal_reserve") withdrawalReservesTotal += amt;
    else if (t.type === "credit") creditsTotal += amt;
  });

  let withdrawalsRequestedTotal = 0;
  let withdrawalsPaidTotal = 0;
  let paidMissingUtr = 0;
  let wdCount = 0;
  wdSnap.forEach((d) => {
    const w = d.data();
    if (!String(w.requestedAt || w.paidAt || "").startsWith(dateKey)) return;
    wdCount++;
    const amt = Number(w.amount || 0);
    withdrawalsRequestedTotal += amt;
    if (w.status === "paid") {
      withdrawalsPaidTotal += amt;
      if (!w.payoutReference || String(w.payoutReference).trim().length < 4) paidMissingUtr++;
    }
  });

  const recon = {
    id: `RECON_${dateKey}`,
    dateKey,
    creditsTotal: Math.round(creditsTotal * 100) / 100,
    withdrawalsRequestedTotal: Math.round(withdrawalsRequestedTotal * 100) / 100,
    withdrawalsPaidTotal: Math.round(withdrawalsPaidTotal * 100) / 100,
    refundsTotal: Math.round(refundsTotal * 100) / 100,
    adjustmentsTotal: Math.round(adjustmentsTotal * 100) / 100,
    netDelta: Math.round((creditsTotal + refundsTotal + adjustmentsTotal - withdrawalReservesTotal) * 100) / 100,
    transactionCount: txCount,
    withdrawalCount: wdCount,
    status: paidMissingUtr > 0 ? "discrepancy_flagged" : "balanced",
    ...(paidMissingUtr > 0 ? { discrepancyNotes: `${paidMissingUtr} paid withdrawal(s) are missing UTR reference.` } : {}),
    reconciledByUid: adminAuth.uid,
    reconciledByEmail: adminAuth.email,
    createdAt: new Date().toISOString()
  };

  await db.collection("financialReconciliations").doc(recon.id).set(recon);
  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "RUN_DAILY_RECONCILIATION",
    targetType: "financial_reconciliation",
    targetId: recon.id,
    status: "success",
    afterValue: recon
  });

  return { success: true, reconciliation: recon };
});

/**
 * PART 10: Financial / Super Admin Resolves Collection Dispute With Financial Payout Adjustment
 * Requires Super Admin authorization when adjusted payout meets/exceeds the high-value threshold.
 */
exports.adminResolveDispute = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["finance:approve_withdrawals"], {
    action: "RESOLVE_FINANCIAL_DISPUTE",
    targetType: "pickup",
    targetId: request.data?.pickupId || "unknown",
    requireRecentAuthSeconds: 300
  });
  const { pickupId, action, adjustedWeightKg, adjustedAmount, resolutionNote } = request.data || {};
  if (!pickupId || !action || !resolutionNote || String(resolutionNote).trim().length < 3) {
    throw new HttpsError("invalid-argument", "pickupId, action, and resolutionNote are required.");
  }

  const limits = await loadFinancialLimits();
  const pickupRef = db.collection("pickups").doc(pickupId);
  const adjId = `ADJ_${Date.now()}`;
  const adjRef = pickupRef.collection("adjustments").doc(adjId);
  const txId = `CREDIT_PICKUP_${pickupId}`;

  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(pickupRef);
    if (!snap.exists) throw new HttpsError("not-found", "Pickup not found.");
    const pickup = snap.data();
    const customerUid = pickup.customerUid || pickup.userId;
    const nowIso = new Date().toISOString();
    const targetAmt = Number(adjustedAmount) >= 0 ? Number(adjustedAmount) : pickup.totalPayout || 0;

    if (action === "resolve_and_credit" && targetAmt >= limits.highValueThreshold && adminAuth.role !== "super_admin") {
      throw new HttpsError(
        "permission-denied",
        `Exceptional dispute credits >= ₹${limits.highValueThreshold} require Super Admin authorization.`
      );
    }

    const adjustmentDoc = {
      id: adjId,
      pickupId,
      adminUid: adminAuth.uid,
      adminEmail: adminAuth.email,
      adminRole: adminAuth.role,
      adjustedWeightKg: Number(adjustedWeightKg) > 0 ? Number(adjustedWeightKg) : pickup.actualWeightKg || 0,
      adjustedAmount: targetAmt,
      resolutionNote: String(resolutionNote).trim().slice(0, 600),
      action,
      createdAt: nowIso
    };
    tx.set(adjRef, adjustmentDoc);

    if (action === "resolve_and_credit" && customerUid) {
      const creditAmount = adjustmentDoc.adjustedAmount;
      const userRef = db.collection("users").doc(customerUid);
      const ledgerRef = userRef.collection("walletTransactions").doc(txId);
      const compatRef = db.collection("transactions").doc(txId);
      const [userSnap, ledgerSnap] = await Promise.all([tx.get(userRef), tx.get(ledgerRef)]);

      if (!ledgerSnap.exists && pickup.walletCredited !== true && creditAmount > 0) {
        const prevBal = userSnap.exists && typeof userSnap.data().balance === "number" ? userSnap.data().balance : 0;
        const prevEarnings =
          userSnap.exists && typeof userSnap.data().totalEarnings === "number" ? userSnap.data().totalEarnings : 0;
        const ledgerDoc = {
          id: txId,
          uniqueTxId: txId,
          userId: customerUid,
          type: "credit",
          category: "pickup_credit",
          pickupId,
          immutable: true,
          amount: creditAmount,
          title: `Dispute Resolved Payout (#${pickupId})`,
          subtitle: `Admin adjustment (${adjId}): ${adjustmentDoc.resolutionNote.slice(0, 120)}`,
          date: nowIso.slice(0, 10),
          createdAt: nowIso
        };
        tx.set(ledgerRef, ledgerDoc);
        tx.set(compatRef, ledgerDoc);
        tx.set(
          userRef,
          { balance: prevBal + creditAmount, totalEarnings: prevEarnings + creditAmount, updatedAt: nowIso },
          { merge: true }
        );
      }

      tx.update(pickupRef, {
        status: "completed",
        totalPayout: creditAmount,
        walletCredited: true,
        walletTransactionId: txId,
        completedAt: nowIso,
        updatedAt: nowIso
      });
    } else if (action === "cancel_payout") {
      tx.update(pickupRef, {
        status: "cancelled",
        cancelReason: `Admin Dispute Resolution: ${adjustmentDoc.resolutionNote}`,
        updatedAt: nowIso
      });
    }

    return {
      adjustmentDoc,
      customerUid,
      beforeStatus: pickup.status,
      beforePayout: pickup.totalPayout || 0
    };
  });

  await Promise.all([
    outcome.customerUid
      ? sendUserNotification({
          recipientUid: outcome.customerUid,
          recipientRole: "customer",
          title: "Dispute Reviewed by Admin",
          body: `Your dispute on pickup #${pickupId} was resolved: ${outcome.adjustmentDoc.resolutionNote}`,
          pickupId,
          type: "dispute_resolved"
        })
      : Promise.resolve(),
    writeAdminAuditLog({
      actorUid: adminAuth.uid,
      actorEmail: adminAuth.email,
      actorRole: adminAuth.role,
      actorDepartment: adminAuth.department,
      action: "RESOLVE_FINANCIAL_DISPUTE",
      targetType: "pickup",
      targetId: pickupId,
      status: "success",
      beforeValue: { status: outcome.beforeStatus, totalPayout: outcome.beforePayout },
      afterValue: {
        action,
        adjustedWeightKg: outcome.adjustmentDoc.adjustedWeightKg,
        adjustedAmount: outcome.adjustmentDoc.adjustedAmount
      },
      reason: outcome.adjustmentDoc.resolutionNote,
      reauthenticated: adminAuth.reauthenticated,
      mfaVerified: adminAuth.mfaVerified
    })
  ]);

  return { success: true, adjustment: outcome.adjustmentDoc };
});

// ============================================================================
// PART 11: MULTI-DEPARTMENT ADMINISTRATOR SYSTEM (7 ROLES / RBAC / MFA / AUDIT)
// ============================================================================

/**
 * Bootstrap Owner Super Admin (Strictly restricted to verified owner email scrappay.business@gmail.com)
 */
exports.bootstrapSuperAdmin = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, { requireEmailVerified: true });
  if (caller.email !== OWNER_BOOTSTRAP_EMAIL) {
    await writeAdminAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: "unverified",
      actorDepartment: "none",
      action: "BOOTSTRAP_SUPER_ADMIN_ATTEMPT",
      targetType: "admin_user",
      targetId: caller.uid,
      status: "denied",
      reason: "Unauthorized email attempted Super Admin bootstrap."
    });
    throw new HttpsError("permission-denied", "Only the verified platform owner can initialize Super Admin.");
  }

  const configuredSecret = String(process.env.SUPER_ADMIN_BOOTSTRAP_SECRET || "").trim();
  if (!configuredSecret || configuredSecret.length < 8) {
    throw new HttpsError(
      "failed-precondition",
      "Server SUPER_ADMIN_BOOTSTRAP_SECRET (8+ characters, 16+ recommended) is not configured."
    );
  }

  const suppliedSecret = String(request.data?.bootstrapSecret || "").trim();
  const ha = crypto.createHash("sha256").update(suppliedSecret).digest();
  const hb = crypto.createHash("sha256").update(configuredSecret).digest();
  if (!suppliedSecret || !crypto.timingSafeEqual(ha, hb)) {
    await writeAdminAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: "unverified",
      actorDepartment: "none",
      action: "BOOTSTRAP_SUPER_ADMIN_ATTEMPT",
      targetType: "admin_user",
      targetId: caller.uid,
      status: "denied",
      reason: "Invalid or missing bootstrap secret."
    });
    throw new HttpsError("permission-denied", "Invalid Super Admin bootstrap secret.");
  }

  const lockRef = db.collection("system").doc("superAdminBootstrap");
  const lockSnap = await lockRef.get();
  if (lockSnap.exists && (lockSnap.data().disabled === true || lockSnap.data().completed === true)) {
    throw new HttpsError("failed-precondition", "One-time Super Admin bootstrap is permanently disabled.");
  }

  const existingSuperSnap = await db.collection("adminUsers").where("role", "==", "super_admin").get();
  const conflict = existingSuperSnap.docs.find((d) => d.id !== caller.uid && d.data().status !== "revoked");
  if (conflict) {
    throw new HttpsError("failed-precondition", "A Super Admin seat is already provisioned.");
  }

  const authUser = await admin.auth().getUser(caller.uid);
  if (authUser.disabled || !authUser.emailVerified || String(authUser.email || "").toLowerCase() !== OWNER_BOOTSTRAP_EMAIL) {
    throw new HttpsError("permission-denied", "Firebase Authentication owner record verification failed.");
  }
  const enrolledFactors = authUser.multiFactor?.enrolledFactors || [];
  const hasMfa = enrolledFactors.length > 0;
  const adminRef = db.collection("adminUsers").doc(caller.uid);

  await db.runTransaction(async (tx) => {
    const [txLock, existingDoc] = await Promise.all([tx.get(lockRef), tx.get(adminRef)]);
    if (txLock.exists && (txLock.data().disabled === true || txLock.data().completed === true)) {
      throw new HttpsError("failed-precondition", "One-time Super Admin bootstrap is permanently disabled.");
    }
    const existingData = existingDoc.exists ? existingDoc.data() : {};
    tx.set(
      adminRef,
      {
        uid: caller.uid,
        email: OWNER_BOOTSTRAP_EMAIL,
        displayName: existingData.displayName || authUser.displayName || caller.name || "Scrap Pay Owner",
        role: "super_admin",
        department: "super_admin",
        status: "active",
        permissions: ADMIN_ROLE_PERMISSIONS.super_admin,
        mfaEnrolled: hasMfa,
        mfaMethod: hasMfa ? "totp" : "pending",
        createdAt: existingData.createdAt || admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        lastLoginAt: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );
  });

  await admin.auth().setCustomUserClaims(caller.uid, {
    ...(authUser.customClaims || {}),
    admin: true,
    super_admin: true,
    adminRole: "super_admin",
    adminDepartment: "super_admin"
  });

  await lockRef.set({
    completed: true,
    disabled: true,
    ownerUid: caller.uid,
    ownerEmail: OWNER_BOOTSTRAP_EMAIL,
    completedAt: admin.firestore.FieldValue.serverTimestamp()
  });

  const savedSnap = await adminRef.get();
  const savedData = savedSnap.data() || {};
  const profile = {
    ...savedData,
    uid: caller.uid,
    createdAt: savedData.createdAt?.toDate ? savedData.createdAt.toDate().toISOString() : new Date().toISOString(),
    updatedAt: savedData.updatedAt?.toDate ? savedData.updatedAt.toDate().toISOString() : new Date().toISOString(),
    lastLoginAt: savedData.lastLoginAt?.toDate ? savedData.lastLoginAt.toDate().toISOString() : new Date().toISOString()
  };

  await writeAdminAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: "super_admin",
    actorDepartment: "super_admin",
    action: "BOOTSTRAP_SUPER_ADMIN",
    targetType: "admin_user",
    targetId: caller.uid,
    status: "success",
    afterValue: { role: "super_admin", department: "super_admin", super_admin: true, mfaEnrolled: hasMfa },
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  return { success: true, adminProfile: profile, requiresTokenRefresh: true };
});

/**
 * Verify current caller's Admin Session, Custom Claims, Status, Revocation Epoch & MFA state
 */
exports.getAdminSessionStatus = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, { requireEmailVerified: false });
  const adminRef = db.collection("adminUsers").doc(caller.uid);
  const lockRef = db.collection("system").doc("superAdminBootstrap");
  const [adminSnap, lockSnap, authUser] = await Promise.all([
    adminRef.get(),
    lockRef.get(),
    admin.auth().getUser(caller.uid)
  ]);

  const bootstrapCompleted = Boolean(lockSnap.exists && (lockSnap.data().completed === true || lockSnap.data().disabled === true));
  const bootstrapDisabled = Boolean(lockSnap.exists && lockSnap.data().disabled === true);
  const bootstrapSecretConfigured = String(process.env.SUPER_ADMIN_BOOTSTRAP_SECRET || "").trim().length >= 8;
  const token = caller.token || {};
  const emailVerified = Boolean(token.email_verified === true && authUser.emailVerified);

  const buildDiagnostics = (adminData, tokenRefreshRequired = false) => ({
    uid: caller.uid,
    email: caller.email,
    emailVerified,
    adminRecordExists: adminSnap.exists,
    adminStatus: adminData?.status || null,
    adminRole: adminData?.role || null,
    adminDepartment: adminData?.department || null,
    customClaimSuperAdmin: token.super_admin === true,
    customClaimAdmin: token.admin === true,
    bootstrapCompleted,
    bootstrapDisabled,
    bootstrapSecretConfigured,
    tokenRefreshRequired
  });

  if (authUser.disabled) {
    return {
      isAdmin: false,
      code: "AUTH_ACCOUNT_DISABLED",
      canBootstrapOwner: false,
      reason: "Firebase Authentication account is disabled.",
      diagnostics: buildDiagnostics(adminSnap.exists ? adminSnap.data() : undefined)
    };
  }

  if (!emailVerified) {
    return {
      isAdmin: false,
      code: "EMAIL_NOT_VERIFIED",
      canBootstrapOwner: false,
      reason: "Verified email address is required before administrator access is granted.",
      diagnostics: buildDiagnostics(adminSnap.exists ? adminSnap.data() : undefined)
    };
  }

  if (!adminSnap.exists) {
    const isOwnerEmail = caller.email === OWNER_BOOTSTRAP_EMAIL && String(authUser.email || "").toLowerCase() === OWNER_BOOTSTRAP_EMAIL;
    const superSnap = isOwnerEmail ? await db.collection("adminUsers").where("role", "==", "super_admin").get() : null;
    const otherSuperExists = superSnap ? superSnap.docs.some((d) => d.id !== caller.uid && d.data().status !== "revoked") : false;
    const canBootstrap = isOwnerEmail && !bootstrapCompleted && !bootstrapDisabled && !otherSuperExists;
    return {
      isAdmin: false,
      code: canBootstrap
        ? "SUPER_ADMIN_BOOTSTRAP_REQUIRED"
        : isOwnerEmail && (bootstrapCompleted || bootstrapDisabled || otherSuperExists)
        ? "BOOTSTRAP_ALREADY_COMPLETED"
        : "ADMIN_RECORD_NOT_FOUND",
      canBootstrapOwner: canBootstrap,
      reason: canBootstrap
        ? bootstrapSecretConfigured
          ? "Owner Firebase identity verified. Complete one-time Super Admin bootstrap."
          : "Owner Firebase identity verified, but server SUPER_ADMIN_BOOTSTRAP_SECRET is not configured in Functions."
        : "Account is not registered in /adminUsers.",
      diagnostics: buildDiagnostics(undefined)
    };
  }

  const data = adminSnap.data();
  if (data.status !== "active") {
    return {
      isAdmin: false,
      code: "ADMIN_INACTIVE",
      canBootstrapOwner: false,
      status: data.status,
      reason: `Administrator account is ${data.status}.`,
      diagnostics: buildDiagnostics(data)
    };
  }

  if (data.revokedBeforeEpoch && caller.authTime > 0 && caller.authTime < Number(data.revokedBeforeEpoch)) {
    return {
      isAdmin: false,
      code: "SESSION_REVOKED",
      canBootstrapOwner: false,
      sessionRevoked: true,
      reason: "Session invalidated by revocation. Please re-sign in.",
      diagnostics: buildDiagnostics(data)
    };
  }

  const isSuper = data.role === "super_admin";
  const hasClaims = isSuper
    ? token.super_admin === true && token.admin === true
    : token.admin === true && token.adminRole === data.role;
  if (!hasClaims) {
    const authUserHasClaims = isSuper
      ? authUser.customClaims?.super_admin === true && authUser.customClaims?.admin === true
      : authUser.customClaims?.admin === true && authUser.customClaims?.adminRole === data.role;
    return {
      isAdmin: false,
      code: authUserHasClaims ? "TOKEN_REFRESH_REQUIRED" : "CUSTOM_CLAIMS_NOT_ASSIGNED",
      canBootstrapOwner: false,
      tokenRefreshRequired: Boolean(authUserHasClaims),
      reason: "Administrator custom claims are missing from your Firebase ID token.",
      diagnostics: buildDiagnostics(data, Boolean(authUserHasClaims))
    };
  }

  const enrolledFactors = authUser.multiFactor?.enrolledFactors || [];
  const serverMfaEnrolled = enrolledFactors.length > 0;
  const nowIso = new Date().toISOString();

  await adminRef.set(
    {
      mfaEnrolled: serverMfaEnrolled,
      mfaMethod: serverMfaEnrolled ? "totp" : "pending",
      lastLoginAt: nowIso,
      updatedAt: nowIso
    },
    { merge: true }
  );

  if (serverMfaEnrolled && !caller.mfaVerified) {
    return {
      isAdmin: false,
      code: "MFA_REQUIRED",
      canBootstrapOwner: false,
      mfaRequired: true,
      mfaEnrolled: true,
      reason: "Multi-factor authentication verification is required for this session.",
      diagnostics: buildDiagnostics(data)
    };
  }

  const roleAllowed = ADMIN_ROLE_PERMISSIONS[data.role] || [];
  const effectivePermissions =
    data.role === "super_admin"
      ? ADMIN_ROLE_PERMISSIONS.super_admin
      : Array.isArray(data.permissions)
      ? data.permissions.filter((p) => roleAllowed.includes(p))
      : roleAllowed;

  return {
    isAdmin: true,
    code: "AUTHORIZED",
    canBootstrapOwner: false,
    mfaVerified: caller.mfaVerified,
    mfaEnrolled: serverMfaEnrolled,
    diagnostics: buildDiagnostics(data),
    adminProfile: {
      ...data,
      uid: caller.uid,
      createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt,
      updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : data.updatedAt,
      permissions: effectivePermissions,
      mfaEnrolled: serverMfaEnrolled,
      lastLoginAt: nowIso
    }
  };
});

/**
 * Super Admin ONLY: Create an invite-only administrator invitation (7-seat quota enforced)
 */
exports.createAdminInvitation = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["admin:manage_accounts"], {
    requireSuperAdmin: true,
    action: "CREATE_ADMIN_INVITATION",
    targetType: "admin_invitation",
    targetId: String(request.data?.email || "unknown").toLowerCase(),
    requireRecentAuthSeconds: 300
  });

  const { email, displayName, role, customPermissions } = request.data || {};
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanName = String(displayName || "").trim().slice(0, 120);

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new HttpsError("invalid-argument", "A valid administrator email address is required.");
  }
  if (!cleanName || cleanName.length < 2) {
    throw new HttpsError("invalid-argument", "Administrator full name (min 2 chars) is required.");
  }
  if (!role || !ADMIN_ROLE_PERMISSIONS[role]) {
    throw new HttpsError("invalid-argument", "Invalid administrator role selected.");
  }

  const [existingUsersSnap, existingInvSnap] = await Promise.all([
    db.collection("adminUsers").get(),
    db.collection("adminInvitations").where("status", "==", "pending").get()
  ]);

  const occupiedSeatsForRole = existingUsersSnap.docs.filter(
    (d) => d.data().role === role && d.data().status !== "revoked"
  ).length;

  const nowMs = Date.now();
  const activeInvitesForRole = existingInvSnap.docs.filter((d) => {
    const inv = d.data();
    const expMs = inv.expiresAt ? new Date(inv.expiresAt).getTime() : 0;
    return inv.role === role && expMs > nowMs;
  }).length;

  const seatLimit = ADMIN_SEAT_LIMITS[role] || 1;
  if (occupiedSeatsForRole + activeInvitesForRole >= seatLimit) {
    throw new HttpsError(
      "failed-precondition",
      `Seat limit (${seatLimit}) for role '${role}' is already occupied or has an active pending invitation.`
    );
  }

  const duplicateEmail = existingUsersSnap.docs.find(
    (d) => d.data().email === cleanEmail && d.data().status !== "revoked"
  );
  if (duplicateEmail) {
    throw new HttpsError("already-exists", `${cleanEmail} already holds an administrator account.`);
  }

  const roleAllowed = ADMIN_ROLE_PERMISSIONS[role];
  const assignedPerms =
    Array.isArray(customPermissions) && customPermissions.length > 0
      ? customPermissions.filter((p) => roleAllowed.includes(p))
      : roleAllowed;

  if (assignedPerms.length === 0) {
    throw new HttpsError("invalid-argument", "At least one valid role permission must be assigned.");
  }

  const invitationId = `INV_${role.toUpperCase()}_${Date.now()}_${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const rawSecret = `SP-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  const secretHash = sha256Hex(rawSecret);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(nowMs + 48 * 60 * 60 * 1000).toISOString();

  const invDoc = {
    id: invitationId,
    email: cleanEmail,
    displayName: cleanName,
    role,
    department: ADMIN_ROLE_DEPARTMENTS[role],
    permissions: assignedPerms,
    secretHash,
    status: "pending",
    invitedByUid: adminAuth.uid,
    invitedByEmail: adminAuth.email,
    expiresAt,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await db.collection("adminInvitations").doc(invitationId).set(invDoc);
  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "CREATE_ADMIN_INVITATION",
    targetType: "admin_invitation",
    targetId: invitationId,
    status: "success",
    afterValue: { email: cleanEmail, role, department: invDoc.department, permissions: assignedPerms, expiresAt },
    reauthenticated: adminAuth.reauthenticated,
    mfaVerified: adminAuth.mfaVerified
  });

  // Return sanitized invitation + one-time secret ONLY to Super Admin
  const { secretHash: _omit, ...publicInv } = invDoc;
  return {
    success: true,
    invitation: publicInv,
    oneTimeSecret: rawSecret
  };
});

/**
 * Accept an invite-only admin invitation using authenticated Firebase account + secret code
 */
exports.acceptAdminInvitation = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, { requireEmailVerified: true });
  const { invitationId, inviteSecret } = request.data || {};
  if (!invitationId || !inviteSecret) {
    throw new HttpsError("invalid-argument", "Invitation ID and one-time secret code are required.");
  }

  const invRef = db.collection("adminInvitations").doc(String(invitationId).trim());
  const adminRef = db.collection("adminUsers").doc(caller.uid);
  const suppliedHash = sha256Hex(String(inviteSecret).trim().toUpperCase());

  const outcome = await db.runTransaction(async (tx) => {
    const [invSnap, existingAdminSnap] = await Promise.all([tx.get(invRef), tx.get(adminRef)]);
    if (!invSnap.exists) {
      throw new HttpsError("not-found", "Invitation record not found.");
    }
    const inv = invSnap.data();

    if (inv.status !== "pending") {
      throw new HttpsError("failed-precondition", `Invitation is already ${inv.status}.`);
    }
    if (inv.expiresAt && new Date(inv.expiresAt).getTime() <= Date.now()) {
      tx.update(invRef, { status: "expired", updatedAt: new Date().toISOString() });
      throw new HttpsError("deadline-exceeded", "This administrator invitation has expired.");
    }
    if (String(inv.email || "").toLowerCase() !== caller.email) {
      throw new HttpsError(
        "permission-denied",
        `This invitation was issued for ${inv.email}, but you are signed in as ${caller.email}.`
      );
    }
    if (inv.secretHash !== suppliedHash) {
      throw new HttpsError("permission-denied", "Invalid one-time invitation secret code.");
    }
    if (existingAdminSnap.exists && existingAdminSnap.data().status === "active") {
      throw new HttpsError("already-exists", "Your account already holds an active administrator profile.");
    }

    const nowIso = new Date().toISOString();
    const adminProfile = {
      uid: caller.uid,
      email: caller.email,
      displayName: inv.displayName || caller.name,
      role: inv.role,
      department: inv.department || ADMIN_ROLE_DEPARTMENTS[inv.role],
      status: "active",
      permissions: inv.permissions || ADMIN_ROLE_PERMISSIONS[inv.role],
      mfaEnrolled: caller.mfaVerified,
      mfaMethod: caller.mfaVerified ? "totp" : "pending",
      invitedByUid: inv.invitedByUid,
      invitationId: inv.id,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastLoginAt: nowIso
    };

    tx.update(invRef, {
      status: "accepted",
      acceptedByUid: caller.uid,
      acceptedAt: nowIso,
      updatedAt: nowIso
    });
    tx.set(adminRef, adminProfile);

    return adminProfile;
  });

  await admin.auth().setCustomUserClaims(caller.uid, {
    admin: true,
    super_admin: outcome.role === "super_admin",
    adminRole: outcome.role,
    adminDepartment: outcome.department
  });

  await writeAdminAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: outcome.role,
    actorDepartment: outcome.department,
    action: "ACCEPT_ADMIN_INVITATION",
    targetType: "admin_user",
    targetId: caller.uid,
    status: "success",
    afterValue: { role: outcome.role, department: outcome.department, invitationId },
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  return { success: true, adminProfile: outcome };
});

/**
 * Super Admin ONLY: Revoke pending invitation
 */
exports.revokeAdminInvitation = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["admin:manage_accounts"], {
    requireSuperAdmin: true,
    action: "REVOKE_ADMIN_INVITATION",
    targetType: "admin_invitation",
    targetId: request.data?.invitationId || "unknown"
  });
  const { invitationId, reason = "Revoked by Super Admin" } = request.data || {};
  if (!invitationId) throw new HttpsError("invalid-argument", "invitationId is required.");

  const invRef = db.collection("adminInvitations").doc(invitationId);
  const snap = await invRef.get();
  if (!snap.exists) throw new HttpsError("not-found", "Invitation not found.");
  const inv = snap.data();
  if (inv.status !== "pending") {
    throw new HttpsError("failed-precondition", `Cannot revoke invitation in status '${inv.status}'.`);
  }

  const nowIso = new Date().toISOString();
  await invRef.update({
    status: "revoked",
    revokedByUid: adminAuth.uid,
    revokeReason: String(reason).slice(0, 300),
    updatedAt: nowIso
  });

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "REVOKE_ADMIN_INVITATION",
    targetType: "admin_invitation",
    targetId: invitationId,
    status: "success",
    beforeValue: { status: inv.status, email: inv.email, role: inv.role },
    afterValue: { status: "revoked" },
    reason
  });

  return { success: true };
});

const REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS = 3;

/**
 * Super Admin ONLY: Single-device status mutation disabled — revocation, suspension, and unrevocation all require 3-of-3 quorum
 */
exports.adminUpdateAccountStatus = onCall(async (request) => {
  await assertAuthorizedAdmin(request, ["admin:manage_accounts"], {
    requireSuperAdmin: true,
    action: "UPDATE_ADMIN_STATUS",
    targetType: "admin_user",
    targetId: request.data?.targetUid || "unknown",
    requireRecentAuthSeconds: 300
  });

  throw new HttpsError(
    "failed-precondition",
    "QUORUM_APPROVAL_REQUIRED: Single-device role revocation, suspension, and unrevocation are disabled. All 3 Super Admins must unanimously approve via requestAdminRevocation / approveAdminRevocation."
  );
});

/**
 * Super Admin ONLY: Blocked on single device — requires unanimous 3-of-3 Super Admin quorum
 */
exports.adminRevokeSessions = onCall(async (request) => {
  await assertAuthorizedAdmin(request, ["admin:manage_accounts"], {
    requireSuperAdmin: true,
    action: "REVOKE_ADMIN_SESSIONS",
    targetType: "admin_user",
    targetId: request.data?.targetUid || "unknown",
    requireRecentAuthSeconds: 300
  });

  throw new HttpsError(
    "failed-precondition",
    "QUORUM_APPROVAL_REQUIRED: Single-device session revocation is disabled. All 3 Super Admins must unanimously approve via requestAdminRevocation / approveAdminRevocation."
  );
});

function computeQuorumPolicyForFunctions(activeSuperAdminUids, requestedByUid, targetUid, requestOrigin) {
  const uniqueActive = Array.from(new Set(activeSuperAdminUids));
  const activeCount = Math.min(3, uniqueActive.length);
  const eligible = uniqueActive.filter((uid) => uid !== requestedByUid && uid !== targetUid);

  if (eligible.length === 0) {
    return {
      activeSuperAdminCount: activeCount,
      eligibleApproverUids: [],
      requiredApprovals: 0,
      canSatisfyPeerQuorum: false,
      policySummary: `Blocked: Only ${activeCount} active Super Admin(s), zero independent peer voters without self-approval.`
    };
  }

  if (requestOrigin === "self_service") {
    const required = Math.min(3, eligible.length);
    return {
      activeSuperAdminCount: activeCount,
      eligibleApproverUids: eligible,
      requiredApprovals: required,
      canSatisfyPeerQuorum: true,
      policySummary: `${required}-of-${required} active Super Admin peers required (target excluded).`
    };
  }

  const required = eligible.length;
  return {
    activeSuperAdminCount: activeCount,
    eligibleApproverUids: eligible,
    requiredApprovals: required,
    canSatisfyPeerQuorum: true,
    policySummary: `${required} independent peer Super Admin approval(s) required (proposer and target excluded).`
  };
}

async function invalidateUnusedEmailTokensForRequest(requestId) {
  const snap = await db.collection("adminRevocationEmailTokens").where("requestId", "==", requestId).get();
  if (snap.empty) return;
  const nowIso = new Date().toISOString();
  const batch = db.batch();
  let dirty = false;
  snap.forEach((d) => {
    if (!d.data()?.usedAt) {
      batch.update(d.ref, { usedAt: nowIso, decision: "invalidated_on_completion" });
      dirty = true;
    }
  });
  if (dirty) await batch.commit();
}

/**
 * Super Admin ONLY: Propose a role revocation/suspension/unrevoke/session-reset requiring independent peer Super Admin approvals
 */
exports.requestAdminRevocation = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["admin:manage_accounts"], {
    requireSuperAdmin: true,
    action: "PROPOSE_ADMIN_REVOCATION",
    targetType: "admin_user",
    targetId: String(request.data?.targetUid || "unknown"),
    requireRecentAuthSeconds: 300
  });

  const { targetUid, actionType, reason } = request.data || {};
  const cleanTargetUid = String(targetUid || "").trim();
  const cleanReason = String(reason || "").trim().slice(0, 300);
  if (!cleanTargetUid || !["revoke", "suspend", "unrevoke", "revoke_sessions"].includes(actionType)) {
    throw new HttpsError("invalid-argument", "Valid targetUid and actionType ('revoke'|'suspend'|'unrevoke'|'revoke_sessions') required.");
  }
  if (cleanReason.length < 5) {
    throw new HttpsError("invalid-argument", "Reason (min 5 characters) is required.");
  }

  const targetSnap = await db.collection("adminUsers").doc(cleanTargetUid).get();
  if (!targetSnap.exists) throw new HttpsError("not-found", "Target administrator not found.");
  const target = targetSnap.data() || {};
  if (String(target.email || "").toLowerCase() === OWNER_BOOTSTRAP_EMAIL && (actionType === "revoke" || actionType === "suspend")) {
    throw new HttpsError("permission-denied", "Primary platform owner account cannot be suspended or revoked.");
  }

  const existingPending = await db
    .collection("adminRevocationRequests")
    .where("targetUid", "==", cleanTargetUid)
    .where("status", "==", "pending_approvals")
    .get();
  if (existingPending.docs.some((d) => d.data().actionType === actionType)) {
    throw new HttpsError("already-exists", "A pending approval request already exists for this role.");
  }

  const activeSaSnap = await db.collection("adminUsers").where("role", "==", "super_admin").where("status", "==", "active").get();
  const policy = computeQuorumPolicyForFunctions(
    activeSaSnap.docs.map((d) => d.id),
    adminAuth.uid,
    cleanTargetUid,
    "super_admin"
  );

  if (!policy.canSatisfyPeerQuorum) {
    throw new HttpsError("failed-precondition", policy.policySummary);
  }

  const nowIso = new Date().toISOString();
  const requestId = `REVREQ_${Date.now()}_${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const reqDoc = {
    id: requestId,
    targetUid: cleanTargetUid,
    targetEmail: String(target.email || ""),
    targetDisplayName: String(target.displayName || target.email || "Administrator"),
    targetRole: target.role,
    targetDepartment: target.department,
    actionType,
    requestOrigin: "super_admin",
    reason: cleanReason,
    requestedByUid: adminAuth.uid,
    requestedByEmail: adminAuth.email,
    requiredApprovals: policy.requiredApprovals,
    activeSuperAdminCountAtCreation: policy.activeSuperAdminCount,
    quorumPolicyNote: policy.policySummary,
    eligibleApproverUids: policy.eligibleApproverUids,
    approvals: [],
    status: "pending_approvals",
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await db.collection("adminRevocationRequests").doc(requestId).set(reqDoc);

  const dispatchResult = await dispatchGovernanceEmailsInFunctions(reqDoc, {
    gmailAccessToken: request.data?.gmailAccessToken,
    fromEmail: adminAuth.email,
    fromName: adminAuth.displayName,
    appBaseUrl: request.data?.appBaseUrl
  });

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: actionType === "unrevoke" ? "PROPOSE_ADMIN_UNREVOKE" : "PROPOSE_ADMIN_REVOCATION",
    targetType: "admin_revocation_request",
    targetId: requestId,
    status: "success",
    afterValue: {
      targetUid: cleanTargetUid,
      actionType,
      approvalsCount: 0,
      requiredApprovals: policy.requiredApprovals,
      activeSuperAdmins: policy.activeSuperAdminCount
    },
    reason: cleanReason,
    reauthenticated: adminAuth.reauthenticated,
    mfaVerified: adminAuth.mfaVerified
  });

  return { success: true, request: { ...reqDoc, ...dispatchResult } };
});

/**
 * Super Admin ONLY: Approve pending revocation/unrevoke request; blocks self-approval & executes on peer quorum
 */
exports.approveAdminRevocation = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["admin:manage_accounts"], {
    requireSuperAdmin: true,
    action: "APPROVE_ADMIN_REVOCATION",
    targetType: "admin_revocation_request",
    targetId: String(request.data?.requestId || "unknown"),
    requireRecentAuthSeconds: 300
  });

  const requestId = String(request.data?.requestId || "").trim();
  if (!requestId) throw new HttpsError("invalid-argument", "requestId is required.");

  const outcome = await db.runTransaction(async (tx) => {
    const reqRef = db.collection("adminRevocationRequests").doc(requestId);
    const snap = await tx.get(reqRef);
    if (!snap.exists) throw new HttpsError("not-found", "Approval request not found.");
    const reqDoc = snap.data();
    if (reqDoc.status !== "pending_approvals") {
      throw new HttpsError("failed-precondition", `Request is already '${reqDoc.status}'.`);
    }
    if (reqDoc.requestedByUid === adminAuth.uid) {
      throw new HttpsError("permission-denied", "An administrator cannot approve their own governance proposal.");
    }
    if (reqDoc.targetUid === adminAuth.uid) {
      throw new HttpsError("permission-denied", "An administrator cannot approve a governance action targeting themselves.");
    }
    const existingApprovals = Array.isArray(reqDoc.approvals) ? reqDoc.approvals : [];
    if (existingApprovals.some((a) => a.uid === adminAuth.uid)) {
      throw new HttpsError("already-exists", "Your Super Admin account already approved this request.");
    }

    const nowIso = new Date().toISOString();
    const nextApprovals = [
      ...existingApprovals,
      {
        uid: adminAuth.uid,
        email: adminAuth.email,
        displayName: adminAuth.displayName,
        approvedAt: nowIso,
        channel: "console",
        reauthenticated: adminAuth.reauthenticated,
        mfaVerified: adminAuth.mfaVerified
      }
    ];
    const uniqueUids = Array.from(new Set(nextApprovals.map((a) => a.uid))).filter(
      (uid) => uid !== reqDoc.requestedByUid && uid !== reqDoc.targetUid
    );
    const approverSnaps = await Promise.all(uniqueUids.map((u) => tx.get(db.collection("adminUsers").doc(u))));
    const verifiedActiveCount = approverSnaps.filter(
      (s) => s.exists && s.data()?.role === "super_admin" && s.data()?.status === "active"
    ).length;

    const required = Math.max(1, Number(reqDoc.requiredApprovals || REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS));

    const targetRef = db.collection("adminUsers").doc(reqDoc.targetUid);
    const targetSnap = await tx.get(targetRef);
    if (!targetSnap.exists) throw new HttpsError("not-found", "Target admin no longer exists.");
    const targetData = targetSnap.data() || {};
    if (String(targetData.email || "").toLowerCase() === OWNER_BOOTSTRAP_EMAIL && (reqDoc.actionType === "revoke" || reqDoc.actionType === "suspend")) {
      throw new HttpsError("permission-denied", "Primary platform owner account cannot be suspended or revoked.");
    }

    if (verifiedActiveCount >= required) {
      const nowEpoch = Math.floor(Date.now() / 1000);
      if (reqDoc.actionType === "unrevoke") {
        tx.update(targetRef, {
          status: "active",
          revokedBeforeEpoch: 0,
          updatedAt: nowIso,
          statusChangedByUid: adminAuth.uid,
          statusReason: reqDoc.reason,
          revocationRequestId: reqDoc.id
        });
      } else if (reqDoc.actionType === "revoke" || reqDoc.actionType === "suspend") {
        tx.update(targetRef, {
          status: reqDoc.actionType === "revoke" ? "revoked" : "suspended",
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
      const patch = { approvals: nextApprovals, status: "executed", executedAt: nowIso, updatedAt: nowIso };
      tx.update(reqRef, patch);
      return { request: { ...reqDoc, ...patch }, executed: true };
    }

    const patch = { approvals: nextApprovals, updatedAt: nowIso };
    tx.update(reqRef, patch);
    return { request: { ...reqDoc, ...patch }, executed: false };
  });

  if (outcome.executed) {
    await invalidateUnusedEmailTokensForRequest(outcome.request.id);
    const tUid = outcome.request.targetUid;
    if (outcome.request.actionType === "unrevoke") {
      await admin.auth().setCustomUserClaims(tUid, {
        admin: true,
        super_admin: outcome.request.targetRole === "super_admin",
        adminRole: outcome.request.targetRole,
        adminDepartment: outcome.request.targetDepartment
      });
    } else if (outcome.request.actionType === "revoke" || outcome.request.actionType === "suspend") {
      await Promise.all([
        admin.auth().revokeRefreshTokens(tUid),
        admin.auth().setCustomUserClaims(tUid, {
          admin: false,
          super_admin: false,
          adminRole: null,
          adminDepartment: null
        })
      ]);
    } else {
      await admin.auth().revokeRefreshTokens(tUid);
    }
  }

  return { success: true, ...outcome };
});

/**
 * Super Admin ONLY: Reject/Cancel a pending revocation approval request & invalidate unused tokens
 */
exports.rejectAdminRevocation = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["admin:manage_accounts"], {
    requireSuperAdmin: true,
    action: "REJECT_ADMIN_REVOCATION",
    targetType: "admin_revocation_request",
    targetId: String(request.data?.requestId || "unknown"),
    requireRecentAuthSeconds: 300
  });
  const requestId = String(request.data?.requestId || "").trim();
  const reason = String(request.data?.reason || "Rejected by Super Admin").slice(0, 300);
  if (!requestId) throw new HttpsError("invalid-argument", "requestId is required.");

  const reqRef = db.collection("adminRevocationRequests").doc(requestId);
  const snap = await reqRef.get();
  if (!snap.exists) throw new HttpsError("not-found", "Revocation request not found.");
  if (snap.data().status !== "pending_approvals") {
    throw new HttpsError("failed-precondition", "Revocation request is no longer pending.");
  }
  await reqRef.update({
    status: "rejected",
    rejectedByUid: adminAuth.uid,
    rejectedByEmail: adminAuth.email,
    rejectionReason: reason,
    updatedAt: new Date().toISOString()
  });
  await invalidateUnusedEmailTokensForRequest(requestId);
  return { success: true };
});

/**
 * Owner Break-Glass Emergency Super Admin Recovery
 */
exports.emergencyRecoverSuperAdmin = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, {
    requireEmailVerified: true,
    requireRecentAuthSeconds: 300
  });
  if (caller.email !== OWNER_BOOTSTRAP_EMAIL) {
    throw new HttpsError("permission-denied", "Only verified platform owner can perform Break-Glass recovery.");
  }

  const configured = String(process.env.SUPER_ADMIN_RECOVERY_SECRET || "").trim();
  if (!configured || configured.length < 12) {
    throw new HttpsError("failed-precondition", "Server SUPER_ADMIN_RECOVERY_SECRET is not configured.");
  }

  const supplied = String(request.data?.recoverySecret || "").trim();
  const ha = crypto.createHash("sha256").update(supplied).digest();
  const hb = crypto.createHash("sha256").update(configured).digest();
  if (!supplied || !crypto.timingSafeEqual(ha, hb)) {
    throw new HttpsError("permission-denied", "Invalid Break-Glass Recovery secret.");
  }

  const cleanReason = String(request.data?.reason || "").trim().slice(0, 300);
  if (cleanReason.length < 8) {
    throw new HttpsError("invalid-argument", "Detailed emergency reason (min 8 chars) is required.");
  }

  const authUser = await admin.auth().getUser(caller.uid);
  const mfaEnrolled = (authUser.multiFactor?.enrolledFactors?.length || 0) > 0;
  if (mfaEnrolled && !caller.mfaVerified) {
    throw new HttpsError("permission-denied", "MFA_REQUIRED: Complete multi-factor verification first.");
  }

  const allSaSnap = await db.collection("adminUsers").where("role", "==", "super_admin").get();
  const activeBefore = allSaSnap.docs.filter((d) => d.data()?.status === "active").length;
  const compromised = Array.isArray(request.data?.compromisedSuperAdminUids) ? request.data.compromisedSuperAdminUids : [];
  const revokedCompromisedUids = [];
  const nowIso = new Date().toISOString();
  const nowEpoch = Math.floor(Date.now() / 1000);

  for (const targetUid of compromised) {
    const cleanUid = String(targetUid || "").trim();
    if (!cleanUid || cleanUid === caller.uid) continue;
    if (allSaSnap.docs.some((d) => d.id === cleanUid)) {
      await db.collection("adminUsers").doc(cleanUid).set(
        { status: "revoked", revokedBeforeEpoch: nowEpoch, statusReason: cleanReason, updatedAt: nowIso },
        { merge: true }
      );
      await Promise.all([
        admin.auth().revokeRefreshTokens(cleanUid),
        admin.auth().setCustomUserClaims(cleanUid, { admin: false, super_admin: false, adminRole: null, adminDepartment: null })
      ]);
      revokedCompromisedUids.push(cleanUid);
    }
  }

  await db.collection("adminUsers").doc(caller.uid).set(
    {
      uid: caller.uid,
      email: caller.email,
      displayName: authUser.displayName || caller.name || "Scrap Pay Owner",
      role: "super_admin",
      department: "super_admin",
      status: "active",
      permissions: ADMIN_ROLE_PERMISSIONS.super_admin,
      revokedBeforeEpoch: 0,
      mfaEnrolled,
      mfaMethod: mfaEnrolled ? "totp" : "pending",
      updatedAt: nowIso
    },
    { merge: true }
  );

  await admin.auth().setCustomUserClaims(caller.uid, {
    admin: true,
    super_admin: true,
    adminRole: "super_admin",
    adminDepartment: "super_admin"
  });

  const recId = `REC_${Date.now()}_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const recEvent = {
    id: recId,
    recoveredUid: caller.uid,
    recoveredEmail: caller.email,
    reason: cleanReason,
    revokedCompromisedUids,
    activeSuperAdminsBefore: activeBefore,
    mfaVerified: caller.mfaVerified,
    reauthenticated: caller.reauthenticated,
    createdAt: nowIso
  };
  await db.collection("adminRecoveryEvents").doc(recId).set(recEvent);
  await writeAdminAuditLog({
    actorUid: caller.uid,
    actorEmail: caller.email,
    actorRole: "super_admin",
    actorDepartment: "super_admin",
    action: "EMERGENCY_SUPER_ADMIN_RECOVERY",
    targetType: "admin_recovery_event",
    targetId: recId,
    status: "success",
    afterValue: recEvent,
    reason: cleanReason,
    reauthenticated: caller.reauthenticated,
    mfaVerified: caller.mfaVerified
  });

  return { success: true, recoveryEvent: recEvent, recoveredUid: caller.uid };
});

/**
 * Super Admin ONLY: Update Permissions (scoped safely within role's permission set, never self)
 */
exports.adminUpdatePermissions = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["admin:manage_accounts"], {
    requireSuperAdmin: true,
    action: "UPDATE_ADMIN_PERMISSIONS",
    targetType: "admin_user",
    targetId: request.data?.targetUid || "unknown",
    requireRecentAuthSeconds: 300
  });

  const { targetUid, permissions } = request.data || {};
  if (!targetUid || !Array.isArray(permissions)) {
    throw new HttpsError("invalid-argument", "targetUid and permissions array are required.");
  }
  if (targetUid === adminAuth.uid) {
    throw new HttpsError("permission-denied", "Administrators cannot modify their own permissions.");
  }

  const targetRef = db.collection("adminUsers").doc(targetUid);
  const snap = await targetRef.get();
  if (!snap.exists) throw new HttpsError("not-found", "Target administrator not found.");
  const target = snap.data();

  if (target.role === "super_admin") {
    throw new HttpsError("failed-precondition", "Super Admin permissions cannot be restricted.");
  }

  const roleAllowed = ADMIN_ROLE_PERMISSIONS[target.role] || [];
  const filtered = Array.from(new Set(permissions.filter((p) => roleAllowed.includes(p))));

  await targetRef.update({
    permissions: filtered,
    updatedAt: new Date().toISOString()
  });

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "UPDATE_ADMIN_PERMISSIONS",
    targetType: "admin_user",
    targetId: targetUid,
    status: "success",
    beforeValue: { permissions: target.permissions || [] },
    afterValue: { permissions: filtered },
    reauthenticated: adminAuth.reauthenticated,
    mfaVerified: adminAuth.mfaVerified
  });

  return { success: true, permissions: filtered };
});

/**
 * Admin syncs MFA enrollment status verified directly from Firebase Auth user record
 */
exports.adminMarkMfaEnrolled = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, [], {
    action: "VERIFY_MFA_ENROLLMENT",
    targetType: "admin_user",
    targetId: request.auth?.uid || "unknown",
    skipMfaFactorCheck: true
  });

  const userRecord = await admin.auth().getUser(adminAuth.uid);
  const enrolledFactors = userRecord.multiFactor?.enrolledFactors || [];
  const hasMfa = enrolledFactors.length > 0;

  if (!hasMfa) {
    throw new HttpsError("failed-precondition", "No MFA factor found on Firebase Auth account yet.");
  }

  const nowIso = new Date().toISOString();
  await db.collection("adminUsers").doc(adminAuth.uid).update({
    mfaEnrolled: true,
    mfaMethod: enrolledFactors[0].factorId === "totp" ? "totp" : "phone",
    updatedAt: nowIso
  });

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "VERIFY_MFA_ENROLLMENT",
    targetType: "admin_user",
    targetId: adminAuth.uid,
    status: "success",
    afterValue: { mfaEnrolled: true, factorCount: enrolledFactors.length },
    mfaVerified: true
  });

  return { success: true, mfaEnrolled: true };
});

/**
 * Frontend Admin / Super Admin: Manage Homepage Banners, Announcements & Frontend Settings
 */
exports.adminUpdateFrontendConfig = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["frontend:manage_content"], {
    action: "UPDATE_FRONTEND_CONFIG",
    targetType: "site_config",
    targetId: "homepage"
  });

  const d = request.data || {};
  const configRef = db.collection("siteConfig").doc("homepage");
  const prevSnap = await configRef.get();
  const prevData = prevSnap.exists ? prevSnap.data() : null;
  const nowIso = new Date().toISOString();

  const nextData = {
    id: "homepage",
    announcementEnabled: Boolean(d.announcementEnabled),
    announcementTextEn: String(d.announcementTextEn || "").slice(0, 300),
    announcementTextHi: String(d.announcementTextHi || "").slice(0, 300),
    heroBannerBadgeEn: String(d.heroBannerBadgeEn || "INDIA'S TRUSTED RECYCLING PLATFORM").slice(0, 120),
    heroBannerBadgeHi: String(d.heroBannerBadgeHi || "भारत का विश्वसनीय रीसाइक्लिंग प्लेटफॉर्म").slice(0, 120),
    promoBannerHeadlineEn: String(d.promoBannerHeadlineEn || "Get 10% Extra Cash on First Order!").slice(0, 160),
    promoBannerHeadlineHi: String(d.promoBannerHeadlineHi || "पहले ऑर्डर पर पाएं 10% अतिरिक्त नकद!").slice(0, 160),
    maintenanceBannerEnabled: Boolean(d.maintenanceBannerEnabled),
    maintenanceMessage: String(d.maintenanceMessage || "").slice(0, 300),
    updatedByUid: adminAuth.uid,
    updatedByEmail: adminAuth.email,
    updatedAt: nowIso
  };

  await configRef.set(nextData, { merge: true });
  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "UPDATE_FRONTEND_CONFIG",
    targetType: "site_config",
    targetId: "homepage",
    status: "success",
    beforeValue: prevData,
    afterValue: nextData
  });

  return { success: true, config: nextData };
});

/**
 * Backend Engineer: Request Production Deployment (Pending Super Admin Approval)
 */
exports.requestProductionDeploy = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["backend:request_prod_deploy"], {
    action: "REQUEST_PROD_DEPLOY",
    targetType: "deployment_request",
    targetId: String(request.data?.versionTag || "unknown")
  });

  const { targetEnvironment = "production", versionTag, changeSummary, checksPassed } = request.data || {};
  if (!versionTag || !changeSummary || String(changeSummary).trim().length < 5) {
    throw new HttpsError("invalid-argument", "versionTag and changeSummary (min 5 chars) are required.");
  }

  const reqId = `DEP_${Date.now()}_${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const payload = {
    id: reqId,
    requestedByUid: adminAuth.uid,
    requestedByEmail: adminAuth.email,
    targetEnvironment: targetEnvironment === "staging" ? "staging" : "production",
    versionTag: String(versionTag).trim().slice(0, 64),
    changeSummary: String(changeSummary).trim().slice(0, 500),
    checksPassed: Boolean(checksPassed),
    status: "pending_super_admin",
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await db.collection("deploymentRequests").doc(reqId).set(payload);
  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "REQUEST_PROD_DEPLOY",
    targetType: "deployment_request",
    targetId: reqId,
    status: "success",
    afterValue: payload
  });

  return { success: true, deploymentRequest: payload };
});

/**
 * Super Admin ONLY: Approve/Reject Production Deployment Request
 */
exports.reviewProductionDeploy = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["admin:authorize_exceptional"], {
    requireSuperAdmin: true,
    action: "REVIEW_PROD_DEPLOY",
    targetType: "deployment_request",
    targetId: request.data?.requestId || "unknown",
    requireRecentAuthSeconds: 300
  });

  const { requestId, decision, reviewNote = "" } = request.data || {};
  if (!requestId || !["approved", "rejected", "completed"].includes(decision)) {
    throw new HttpsError("invalid-argument", "requestId and decision ('approved'|'rejected'|'completed') required.");
  }

  const ref = db.collection("deploymentRequests").doc(requestId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Deployment request not found.");
  const prev = snap.data();

  if (prev.requestedByUid === adminAuth.uid && (!reviewNote || String(reviewNote).trim().length < 5)) {
    throw new HttpsError("failed-precondition", "Override reason (min 5 chars) required to authorize your own request.");
  }

  const nowIso = new Date().toISOString();
  await ref.update({
    status: decision,
    reviewedByUid: adminAuth.uid,
    reviewNote: String(reviewNote).trim().slice(0, 400),
    updatedAt: nowIso
  });

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "REVIEW_PROD_DEPLOY",
    targetType: "deployment_request",
    targetId: requestId,
    status: "success",
    beforeValue: { status: prev.status },
    afterValue: { status: decision },
    reason: reviewNote,
    reauthenticated: adminAuth.reauthenticated,
    mfaVerified: adminAuth.mfaVerified
  });

  return { success: true, status: decision };
});

/**
 * Backend Ops Admin / Super Admin: Log or Update Operational Incident Investigation
 */
exports.adminUpdateOperationalIncident = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["ops:investigate_failures"], {
    action: "UPDATE_OPERATIONAL_INCIDENT",
    targetType: "operational_incident",
    targetId: request.data?.incidentId || "new"
  });

  const { incidentId, severity = "medium", source = "cloud_function", title, details, status = "investigating", investigationNote = "" } =
    request.data || {};
  const id = incidentId || `INC_${Date.now()}_${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const ref = db.collection("operationalIncidents").doc(id);
  const prevSnap = await ref.get();
  const prev = prevSnap.exists ? prevSnap.data() : null;
  const nowIso = new Date().toISOString();

  const payload = {
    id,
    severity: ["low", "medium", "high", "critical"].includes(severity) ? severity : "medium",
    source: String(source).slice(0, 64),
    title: String(title || prev?.title || "Operational Failure Alert").slice(0, 160),
    details: String(details || prev?.details || "").slice(0, 600),
    status: ["open", "investigating", "mitigated", "resolved"].includes(status) ? status : "investigating",
    investigatedByUid: adminAuth.uid,
    investigationNote: String(investigationNote || "").slice(0, 500),
    createdAt: prev?.createdAt || nowIso,
    updatedAt: nowIso
  };

  await ref.set(payload, { merge: true });
  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "UPDATE_OPERATIONAL_INCIDENT",
    targetType: "operational_incident",
    targetId: id,
    status: "success",
    beforeValue: prev ? { status: prev.status } : null,
    afterValue: { status: payload.status, severity: payload.severity },
    reason: payload.investigationNote
  });

  return { success: true, incident: payload };
});

/**
 * User Dept Admin / Super Admin: Fetch Masked Customer Directory (Never returns raw bank account numbers or tokens)
 */
exports.adminListCustomerDirectory = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["users:view_records"], {
    action: "VIEW_MASKED_CUSTOMERS",
    targetType: "users_directory",
    targetId: "customers"
  });

  const usersSnap = await db.collection("users").limit(150).get();
  const customers = [];
  usersSnap.forEach((d) => {
    const u = d.data();
    if (u.role === "picker") return;
    customers.push({
      uid: d.id,
      displayName: u.displayName || "ScrapPay User",
      maskedEmail: maskEmail(u.email),
      maskedPhone: maskPhone(u.phone),
      customerType: u.customerType || "household",
      isActive: u.isActive !== false,
      hasPlacedFirstOrder: Boolean(u.hasPlacedFirstOrder),
      referralCode: u.referralCode || "",
      referralCount: u.referralCount || 0,
      createdAt: u.createdAt || u.updatedAt || ""
    });
  });

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "VIEW_MASKED_CUSTOMERS",
    targetType: "users_directory",
    targetId: "customers",
    status: "success",
    afterValue: { returnedCount: customers.length }
  });

  return { success: true, customers };
});

/**
 * Customer: Submit Support Ticket from Settings Help Desk with SLA deadline & department routing
 */
exports.submitSupportTicket = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, { requireEmailVerified: false });
  const { subject, category = "account_help", description, priority = "medium" } = request.data || {};
  if (!subject || String(subject).trim().length < 3 || !description || String(description).trim().length < 5) {
    throw new HttpsError("invalid-argument", "Subject and detailed description are required.");
  }

  const validCats = ["pickup_issue", "account_help", "app_bug", "dispute_inquiry", "payment_dispute", "other"];
  const cleanCategory = validCats.includes(category) ? category : "other";
  const cleanPriority = ["low", "medium", "high", "critical"].includes(priority) ? priority : "medium";
  const slaSnap = await db.collection("system").doc("supportSlaConfig").get();
  const slaCfg = { ...DEFAULT_SUPPORT_SLA_CONFIG, ...(slaSnap.exists ? slaSnap.data() || {} : {}) };

  const ticketId = `TKT_${Date.now()}_${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const assignedDepartment =
    cleanCategory === "payment_dispute"
      ? "finance"
      : cleanCategory === "pickup_issue" || cleanCategory === "dispute_inquiry"
      ? "pickers"
      : "users";

  const ticket = {
    id: ticketId,
    customerUid: caller.uid,
    customerName: caller.name,
    customerEmailMasked: maskEmail(caller.email),
    subject: String(subject).trim().slice(0, 140),
    category: cleanCategory,
    description: String(description).trim().slice(0, 800),
    status: "open",
    priority: cleanPriority,
    assignedDepartment,
    responseDeadlineAt: computeSlaDeadlineIso(nowIso, cleanPriority, slaCfg),
    slaBreached: false,
    communications: [],
    resolutionHistory: [
      {
        status: "open",
        changedByUid: caller.uid,
        changedByEmail: caller.email || "",
        changedByRole: "customer",
        note: "Ticket created by customer",
        timestamp: nowIso
      }
    ],
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await db.collection("supportTickets").doc(ticketId).set(ticket);
  return { success: true, ticket };
});

/**
 * Support Admins / Escalated Dept Admins: Manage Priority, Assignment, Status, Escalations & Resolution History
 */
exports.adminUpdateSupportTicket = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, { requireEmailVerified: true });
  const callerDoc = await db.collection("adminUsers").doc(caller.uid).get();
  const callerRole = callerDoc.exists ? callerDoc.data()?.role : "unverified";
  const neededPerm =
    callerRole === "picker_admin"
      ? "pickers:handle_escalated_tickets"
      : callerRole === "financial_admin"
      ? "finance:handle_escalated_tickets"
      : "users:manage_tickets";

  const adminAuth = await assertAuthorizedAdmin(request, [neededPerm], {
    action: "UPDATE_SUPPORT_TICKET",
    targetType: "support_ticket",
    targetId: request.data?.ticketId || "unknown"
  });

  const {
    ticketId,
    status,
    priority,
    assignedAdminUid,
    assignedAdminEmail,
    escalateToDepartment,
    resolutionNotes = "",
    toggleUserActiveUid,
    nextUserActive
  } = request.data || {};

  if (toggleUserActiveUid && typeof nextUserActive === "boolean") {
    const permCheck = adminAuth.permissions.includes("users:assist_accounts") || adminAuth.role === "super_admin";
    if (!permCheck) {
      throw new HttpsError("permission-denied", "Requires users:assist_accounts permission.");
    }
    const targetUserRef = db.collection("users").doc(toggleUserActiveUid);
    const targetSnap = await targetUserRef.get();
    if (!targetSnap.exists) throw new HttpsError("not-found", "Customer user record not found.");
    const prevActive = targetSnap.data().isActive !== false;
    await targetUserRef.update({ isActive: nextUserActive, updatedAt: new Date().toISOString() });
    await writeAdminAuditLog({
      actorUid: adminAuth.uid,
      actorEmail: adminAuth.email,
      actorRole: adminAuth.role,
      actorDepartment: adminAuth.department,
      action: "ASSIST_CUSTOMER_ACCOUNT_STATUS",
      targetType: "customer_user",
      targetId: toggleUserActiveUid,
      status: "success",
      beforeValue: { isActive: prevActive },
      afterValue: { isActive: nextUserActive }
    });
    return { success: true, isActive: nextUserActive };
  }

  if (!ticketId) {
    throw new HttpsError("invalid-argument", "ticketId is required.");
  }
  if (status && !["open", "assigned", "in_progress", "escalated", "resolved", "closed"].includes(status)) {
    throw new HttpsError("invalid-argument", "Invalid support ticket status.");
  }

  const ref = db.collection("supportTickets").doc(ticketId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Support ticket not found.");
  const prev = snap.data();

  if (adminAuth.role === "picker_admin" && prev.assignedDepartment !== "pickers" && prev.escalatedToDepartment !== "pickers") {
    throw new HttpsError("permission-denied", "Ticket is outside Picker Boy Department scope.");
  }
  if (adminAuth.role === "financial_admin" && prev.assignedDepartment !== "finance" && prev.escalatedToDepartment !== "finance") {
    throw new HttpsError("permission-denied", "Ticket is outside Financial Department scope.");
  }

  const nowIso = new Date().toISOString();
  const nextStatus = escalateToDepartment ? "escalated" : status || prev.status;
  const histEntry = {
    status: nextStatus,
    changedByUid: adminAuth.uid,
    changedByEmail: adminAuth.email,
    changedByRole: adminAuth.role,
    note: String(resolutionNotes || `Updated to ${nextStatus}`).slice(0, 400),
    ...(escalateToDepartment ? { escalatedToDepartment } : {}),
    timestamp: nowIso
  };

  const patch = {
    status: nextStatus,
    ...(priority && ["low", "medium", "high", "critical"].includes(priority) ? { priority } : {}),
    ...(assignedAdminUid ? { assignedAdminUid, assignedAdminEmail: assignedAdminEmail || "" } : {}),
    ...(escalateToDepartment
      ? {
          escalatedToDepartment,
          assignedDepartment: escalateToDepartment,
          escalationReason: String(resolutionNotes || "Escalated to specialized department").slice(0, 400),
          escalatedByUid: adminAuth.uid,
          escalatedAt: nowIso
        }
      : {}),
    resolutionNotes: String(resolutionNotes || prev.resolutionNotes || "").slice(0, 600),
    ...(nextStatus === "resolved" && !prev.resolvedAt ? { resolvedAt: nowIso } : {}),
    ...(nextStatus === "closed" && !prev.closedAt ? { closedAt: nowIso } : {}),
    resolutionHistory: [...(Array.isArray(prev.resolutionHistory) ? prev.resolutionHistory : []), histEntry],
    updatedAt: nowIso
  };

  await ref.update(patch);
  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: escalateToDepartment ? "ESCALATE_SUPPORT_TICKET" : "UPDATE_SUPPORT_TICKET",
    targetType: "support_ticket",
    targetId: ticketId,
    status: "success",
    beforeValue: { status: prev.status, priority: prev.priority },
    afterValue: { status: nextStatus, priority: patch.priority || prev.priority, escalatedToDepartment: escalateToDepartment || null },
    reason: histEntry.note
  });

  return { success: true, status: nextStatus };
});

/**
 * Append Customer Communication Reply to Support Ticket
 */
exports.adminReplySupportTicket = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, { requireEmailVerified: true });
  const callerDoc = await db.collection("adminUsers").doc(caller.uid).get();
  const callerRole = callerDoc.exists ? callerDoc.data()?.role : "unverified";
  const neededPerm =
    callerRole === "picker_admin"
      ? "pickers:handle_escalated_tickets"
      : callerRole === "financial_admin"
      ? "finance:handle_escalated_tickets"
      : "users:manage_tickets";

  const adminAuth = await assertAuthorizedAdmin(request, [neededPerm], {
    action: "REPLY_SUPPORT_TICKET",
    targetType: "support_ticket",
    targetId: request.data?.ticketId || "unknown"
  });
  const { ticketId, message } = request.data || {};
  const cleanMsg = String(message || "").trim().slice(0, 800);
  if (!ticketId || cleanMsg.length < 2) throw new HttpsError("invalid-argument", "ticketId and reply message required.");

  const ref = db.collection("supportTickets").doc(ticketId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Support ticket not found.");
  const t = snap.data();

  if (adminAuth.role === "picker_admin" && t.assignedDepartment !== "pickers" && t.escalatedToDepartment !== "pickers") {
    throw new HttpsError("permission-denied", "Ticket outside Picker Boy Dept scope.");
  }
  if (adminAuth.role === "financial_admin" && t.assignedDepartment !== "finance" && t.escalatedToDepartment !== "finance") {
    throw new HttpsError("permission-denied", "Ticket outside Financial Dept scope.");
  }

  const nowIso = new Date().toISOString();
  const entry = {
    id: `MSG_${Date.now()}_${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
    senderUid: adminAuth.uid,
    senderName: adminAuth.displayName,
    senderRole: "admin",
    message: cleanMsg,
    createdAt: nowIso
  };
  await ref.update({
    communications: [...(Array.isArray(t.communications) ? t.communications : []), entry],
    updatedAt: nowIso
  });

  if (t.customerUid) {
    await sendUserNotification({
      recipientUid: t.customerUid,
      recipientRole: "customer",
      title: `Support Update (#${t.id})`,
      body: cleanMsg.slice(0, 300),
      type: "support_reply"
    });
  }

  return { success: true, entry };
});

/**
 * Add Admin-Only Internal Note to /supportTickets/{ticketId}/internalNotes
 */
exports.adminAddTicketInternalNote = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, { requireEmailVerified: true });
  const callerDoc = await db.collection("adminUsers").doc(caller.uid).get();
  const callerRole = callerDoc.exists ? callerDoc.data()?.role : "unverified";
  const neededPerm =
    callerRole === "picker_admin"
      ? "pickers:handle_escalated_tickets"
      : callerRole === "financial_admin"
      ? "finance:handle_escalated_tickets"
      : "users:manage_tickets";

  const adminAuth = await assertAuthorizedAdmin(request, [neededPerm], {
    action: "ADD_TICKET_INTERNAL_NOTE",
    targetType: "support_ticket",
    targetId: request.data?.ticketId || "unknown"
  });
  const { ticketId, note } = request.data || {};
  const cleanNote = String(note || "").trim().slice(0, 800);
  if (!ticketId || cleanNote.length < 2) throw new HttpsError("invalid-argument", "ticketId and note required.");

  const ref = db.collection("supportTickets").doc(ticketId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Support ticket not found.");
  const t = snap.data();

  if (adminAuth.role === "picker_admin" && t.assignedDepartment !== "pickers" && t.escalatedToDepartment !== "pickers") {
    throw new HttpsError("permission-denied", "Ticket outside Picker Boy Dept scope.");
  }
  if (adminAuth.role === "financial_admin" && t.assignedDepartment !== "finance" && t.escalatedToDepartment !== "finance") {
    throw new HttpsError("permission-denied", "Ticket outside Financial Dept scope.");
  }

  const noteId = `NOTE_${Date.now()}_${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const noteDoc = {
    id: noteId,
    ticketId: t.id,
    authorUid: adminAuth.uid,
    authorEmail: adminAuth.email,
    authorRole: adminAuth.role,
    department: adminAuth.department,
    note: cleanNote,
    createdAt: new Date().toISOString()
  };
  await ref.collection("internalNotes").doc(noteId).set(noteDoc);
  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "ADD_TICKET_INTERNAL_NOTE",
    targetType: "support_ticket",
    targetId: t.id,
    status: "success",
    afterValue: { noteId }
  });
  return { success: true, internalNote: noteDoc };
});

/**
 * Picker Dept Admin / Super Admin: Manage Picker Boy Verification, Status & Area Assignment
 */
exports.adminManagePickerAccount = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["pickers:manage_verification"], {
    action: "MANAGE_PICKER_ACCOUNT",
    targetType: "picker_user",
    targetId: request.data?.uid || "unknown"
  });

  const p = request.data || {};
  if (!p.uid) throw new HttpsError("invalid-argument", "Picker UID is required.");

  const userRef = db.collection("users").doc(p.uid);
  const prevSnap = await userRef.get();
  const prevData = prevSnap.exists ? prevSnap.data() : null;
  const nowIso = new Date().toISOString();

  // Never modify wallet balance, totalEarnings, or admin role from picker management
  const payload = {
    uid: p.uid,
    displayName: String(p.name || p.displayName || prevData?.displayName || "Registered Collector").slice(0, 120),
    name: String(p.name || p.displayName || prevData?.displayName || "Registered Collector").slice(0, 120),
    email: String(p.email || prevData?.email || "").trim().toLowerCase(),
    phone: String(p.phone || prevData?.phone || "").slice(0, 32),
    role: "picker",
    pickerCode: String(p.pickerCode || prevData?.pickerCode || "PB-PENDING").slice(0, 32),
    pickerVehicle: p.vehicle || prevData?.pickerVehicle || "auto",
    vehicleNumber: p.vehicleNumber || prevData?.vehicleNumber || null,
    assignedAreaId: p.assignedAreaId || null,
    assignedAreaName: p.assignedAreaName || p.defaultArea || null,
    defaultArea: p.defaultArea || p.assignedAreaName || "General Area",
    city: String(p.city || prevData?.city || "Jamui").slice(0, 80),
    state: String(p.state || prevData?.state || "Bihar").slice(0, 80),
    scaleCertified: p.scaleCertified !== false,
    capacityKg: Number(p.capacityKg) > 0 ? Number(p.capacityKg) : 350,
    isActive: p.isActive !== false,
    isOnDuty: p.isOnDuty !== false,
    status: p.isActive !== false ? "active" : "inactive",
    updatedAt: nowIso,
    createdAt: prevData?.createdAt || nowIso
  };

  await userRef.set(payload, { merge: true });

  if (payload.assignedAreaId && payload.assignedAreaId !== "floating") {
    await db.collection("serviceAreas").doc(payload.assignedAreaId).set(
      {
        assignedPickerUid: payload.uid,
        assignedPickerName: payload.displayName,
        assignedPickerCode: payload.pickerCode,
        assignedPickerPhone: payload.phone,
        updatedAt: nowIso
      },
      { merge: true }
    );
  }

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "MANAGE_PICKER_ACCOUNT",
    targetType: "picker_user",
    targetId: p.uid,
    status: "success",
    beforeValue: prevData ? { isActive: prevData.isActive, assignedAreaId: prevData.assignedAreaId } : null,
    afterValue: { isActive: payload.isActive, assignedAreaId: payload.assignedAreaId, pickerCode: payload.pickerCode }
  });

  return { success: true, picker: payload };
});

/**
 * Picker Dept Admin / Super Admin: Save Service Area & Boundary
 */
exports.adminSaveServiceArea = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["pickers:manage_areas"], {
    action: "SAVE_SERVICE_AREA",
    targetType: "service_area",
    targetId: request.data?.area?.id || "new"
  });

  const area = request.data?.area;
  if (!area || !area.areaName) {
    throw new HttpsError("invalid-argument", "Service area name and polygon data are required.");
  }

  const areaId = area.id || `area_${Date.now()}`;
  const ref = db.collection("serviceAreas").doc(areaId);
  const prevSnap = await ref.get();
  const prev = prevSnap.exists ? prevSnap.data() : null;
  const nowIso = new Date().toISOString();

  const payload = {
    ...area,
    id: areaId,
    updatedAt: nowIso,
    createdAt: prev?.createdAt || area.createdAt || nowIso
  };

  await ref.set(payload, { merge: true });
  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "SAVE_SERVICE_AREA",
    targetType: "service_area",
    targetId: areaId,
    status: "success",
    beforeValue: prev ? { areaName: prev.areaName, assignedPickerUid: prev.assignedPickerUid } : null,
    afterValue: { areaName: payload.areaName, assignedPickerUid: payload.assignedPickerUid || null }
  });

  return { success: true, area: payload };
});

/**
 * Picker Dept Admin / Super Admin: Manually Reassign Pickup
 */
exports.adminReassignPickup = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["pickers:manage_areas"], {
    action: "REASSIGN_PICKUP",
    targetType: "pickup",
    targetId: request.data?.pickupId || "unknown"
  });

  const { pickupId, newPickerUid, newPickerName, reason = "Administrative territory balancing" } = request.data || {};
  if (!pickupId || !newPickerUid) {
    throw new HttpsError("invalid-argument", "pickupId and newPickerUid are required.");
  }

  const pickupRef = db.collection("pickups").doc(pickupId);
  const snap = await pickupRef.get();
  if (!snap.exists) throw new HttpsError("not-found", "Pickup not found.");
  const currentData = snap.data();
  const nowIso = new Date().toISOString();

  const historyEntry = {
    oldPickerUid: currentData.assignedPickerUid || null,
    oldPickerName: currentData.assignedPickerName || null,
    newPickerUid,
    newPickerName: newPickerName || "Assigned Collector",
    changedBy: adminAuth.uid,
    changedByName: adminAuth.displayName,
    timestamp: nowIso,
    reason: String(reason).slice(0, 300)
  };

  await pickupRef.update({
    assignedPickerUid: newPickerUid,
    assignedPickerName: historyEntry.newPickerName,
    status: "assigned",
    assignmentMethod: "admin_manual",
    assignmentHistory: [...(currentData.assignmentHistory || []), historyEntry],
    updatedAt: nowIso
  });

  await Promise.all([
    sendUserNotification({
      recipientUid: newPickerUid,
      recipientRole: "picker",
      title: "Pickup Reassigned to You",
      body: `Admin reassigned pickup #${pickupId} to you. Open Pickup Orders to accept.`,
      pickupId,
      type: "pickup_assigned"
    }),
    writeAdminAuditLog({
      actorUid: adminAuth.uid,
      actorEmail: adminAuth.email,
      actorRole: adminAuth.role,
      actorDepartment: adminAuth.department,
      action: "REASSIGN_PICKUP",
      targetType: "pickup",
      targetId: pickupId,
      status: "success",
      beforeValue: { assignedPickerUid: currentData.assignedPickerUid || null },
      afterValue: { assignedPickerUid: newPickerUid },
      reason
    })
  ]);

  return { success: true };
});

/**
 * Picker Dept Admin: Investigate Collection Dispute (Non-financial investigation notes ONLY)
 */
exports.adminInvestigateDispute = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["pickers:investigate_disputes"], {
    action: "INVESTIGATE_PICKUP_DISPUTE",
    targetType: "pickup",
    targetId: request.data?.pickupId || "unknown"
  });

  const { pickupId, investigationNote } = request.data || {};
  if (!pickupId || !investigationNote || String(investigationNote).trim().length < 5) {
    throw new HttpsError("invalid-argument", "pickupId and investigationNote (min 5 chars) are required.");
  }

  const pickupRef = db.collection("pickups").doc(pickupId);
  const snap = await pickupRef.get();
  if (!snap.exists) throw new HttpsError("not-found", "Pickup not found.");

  const cleanNote = String(investigationNote).trim().slice(0, 600);
  const adjId = `INVNOTE_${Date.now()}`;
  const nowIso = new Date().toISOString();

  await Promise.all([
    pickupRef.collection("adjustments").doc(adjId).set({
      id: adjId,
      pickupId,
      adminUid: adminAuth.uid,
      adminRole: adminAuth.role,
      action: "investigation_note",
      resolutionNote: cleanNote,
      createdAt: nowIso
    }),
    pickupRef.update({
      pickerDeptInvestigationNote: cleanNote,
      pickerDeptInvestigatedAt: nowIso,
      updatedAt: nowIso
    }),
    writeAdminAuditLog({
      actorUid: adminAuth.uid,
      actorEmail: adminAuth.email,
      actorRole: adminAuth.role,
      actorDepartment: adminAuth.department,
      action: "INVESTIGATE_PICKUP_DISPUTE",
      targetType: "pickup",
      targetId: pickupId,
      status: "success",
      afterValue: { investigationNote: cleanNote }
    })
  ]);

  return { success: true, noteId: adjId };
});

/**
 * Super Admin Approval Gate: Update Authoritative Dual-Audience Scrap Rates
 * (Financial Dept Admin proposals are queued for >= 1 Super Admin approval before live write)
 */
exports.adminSaveScrapRate = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["finance:manage_rates"], {
    requireSuperAdmin: true,
    requireRecentAuthSeconds: 300,
    action: "APPROVE_SCRAP_RATE_CHANGE",
    targetType: "scrap_rate",
    targetId: `${String(request.data?.audience || "customer")}_${String(request.data?.category || "unknown")}`
  });

  const { category, pricePerKg, active = true, audience = "customer" } = request.data || {};
  if (!["customer", "picker"].includes(audience)) {
    throw new HttpsError("invalid-argument", "audience must be 'customer' or 'picker'.");
  }
  if (!VALID_CATEGORIES.includes(category)) {
    throw new HttpsError("invalid-argument", "Invalid scrap category.");
  }
  const numRate = Number(pricePerKg);
  if (!Number.isFinite(numRate) || numRate <= 0 || numRate > 100000) {
    throw new HttpsError("invalid-argument", "pricePerKg must be greater than 0.");
  }

  const slug = category.toLowerCase().replace(/[^a-z0-9]/g, "_");
  const docId = `${audience}_${slug}`;
  const rateRef = db.collection("scrapRates").doc(docId);
  const prevSnap = await rateRef.get();
  const prev = prevSnap.exists ? prevSnap.data() : null;
  const nowIso = new Date().toISOString();

  const payload = {
    id: docId,
    audience,
    category,
    pricePerKg: numRate,
    active: Boolean(active),
    approvedBySuperAdminUid: adminAuth.uid,
    approvedBySuperAdminEmail: adminAuth.email,
    approvedAt: nowIso,
    updatedBy: adminAuth.uid,
    updatedByEmail: adminAuth.email,
    updatedAt: nowIso
  };

  await rateRef.set(payload, { merge: true });
  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "APPROVE_SCRAP_RATE_CHANGE",
    targetType: "scrap_rate",
    targetId: docId,
    status: "success",
    beforeValue: prev ? { audience, pricePerKg: prev.pricePerKg, active: prev.active } : null,
    afterValue: { audience, pricePerKg: numRate, active: Boolean(active) },
    reauthenticated: adminAuth.reauthenticated,
    mfaVerified: adminAuth.mfaVerified
  });

  return { success: true, rate: payload };
});

/**
 * Server-Side Single-Use Referral Redemption (₹10 to Referrer & ₹10 to Redeemer)
 */
exports.redeemReferralCode = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, { requireEmailVerified: false });
  const { rawCode, redeemerName } = request.data || {};
  const code = String(rawCode || "").trim().toUpperCase();

  if (!/^[A-Z0-9-]{4,32}$/.test(code)) {
    throw new HttpsError("invalid-argument", "INVALID_CODE_FORMAT");
  }

  const codeRef = db.collection("referralCodes").doc(code);
  const redemptionRef = db.collection("referralRedemptions").doc(caller.uid);
  const redeemerRef = db.collection("users").doc(caller.uid);

  const result = await db.runTransaction(async (tx) => {
    const [codeSnap, redemptionSnap, redeemerSnap] = await Promise.all([
      tx.get(codeRef),
      tx.get(redemptionRef),
      tx.get(redeemerRef)
    ]);

    if (redemptionSnap.exists || redeemerSnap.data()?.appliedReferralCode) {
      throw new HttpsError("already-exists", "ALREADY_USED");
    }
    if (!codeSnap.exists) {
      throw new HttpsError("not-found", "INVALID_CODE");
    }

    const codeData = codeSnap.data();
    const ownerUid = codeData.ownerUid;
    if (!ownerUid || ownerUid === caller.uid) {
      throw new HttpsError("failed-precondition", "SELF_REFERRAL");
    }

    const ownerRef = db.collection("users").doc(ownerUid);
    const ownerSnap = await tx.get(ownerRef);
    if (!ownerSnap.exists) {
      throw new HttpsError("not-found", "OWNER_NOT_FOUND");
    }

    const REWARD = 10;
    const nowIso = new Date().toISOString();
    const ownerName = String(codeData.ownerName || "ScrapPay Member").slice(0, 100);
    const safeRedeemerName = String(redeemerName || caller.name || "ScrapPay Member").slice(0, 100);

    const redeemerPrevBal = typeof redeemerSnap.data()?.balance === "number" ? redeemerSnap.data().balance : 0;
    const redeemerPrevEarnings =
      typeof redeemerSnap.data()?.referralEarnings === "number" ? redeemerSnap.data().referralEarnings : 0;
    const redeemerNewBalance = redeemerPrevBal + REWARD;

    const ownerData = ownerSnap.data();
    const ownerPrevBal = typeof ownerData.balance === "number" ? ownerData.balance : 0;
    const ownerPrevCount = typeof ownerData.referralCount === "number" ? ownerData.referralCount : 0;
    const ownerPrevEarnings = typeof ownerData.referralEarnings === "number" ? ownerData.referralEarnings : 0;

    const redeemerTxId = `REF_USE_${caller.uid}`;
    const ownerTxId = `REF_OWN_${ownerUid}_${caller.uid}`;

    const redeemerTxPayload = {
      id: redeemerTxId,
      userId: caller.uid,
      category: "referral_bonus",
      title: `₹10 Referral Bonus (Code: ${code})`,
      subtitle: `Used referral code from ${ownerName} · One-time ₹10 reward`,
      amount: REWARD,
      type: "credit",
      date: "Just now",
      createdAt: nowIso
    };

    const ownerTxPayload = {
      id: ownerTxId,
      userId: ownerUid,
      category: "referral_bonus",
      title: `₹10 Referral Reward (${safeRedeemerName})`,
      subtitle: `${safeRedeemerName} redeemed your referral code ${code}`,
      amount: REWARD,
      type: "credit",
      date: "Just now",
      createdAt: nowIso
    };

    tx.set(redemptionRef, {
      redeemerUid: caller.uid,
      redeemerName: safeRedeemerName,
      referralCode: code,
      referrerUid: ownerUid,
      referrerName: ownerName,
      rewardAmountEach: REWARD,
      createdAt: nowIso
    });

    tx.set(
      redeemerRef,
      {
        uid: caller.uid,
        balance: redeemerNewBalance,
        appliedReferralCode: code,
        referredByUid: ownerUid,
        referralEarnings: redeemerPrevEarnings + REWARD,
        updatedAt: nowIso
      },
      { merge: true }
    );
    tx.set(db.collection("transactions").doc(redeemerTxId), redeemerTxPayload);
    tx.set(redeemerRef.collection("walletTransactions").doc(redeemerTxId), redeemerTxPayload);

    tx.set(
      ownerRef,
      {
        balance: ownerPrevBal + REWARD,
        referralCount: ownerPrevCount + 1,
        referralEarnings: ownerPrevEarnings + REWARD,
        updatedAt: nowIso
      },
      { merge: true }
    );
    tx.set(db.collection("transactions").doc(ownerTxId), ownerTxPayload);
    tx.set(ownerRef.collection("walletTransactions").doc(ownerTxId), ownerTxPayload);

    return {
      code,
      referrerUid: ownerUid,
      referrerName: ownerName,
      redeemerNewBalance,
      redeemerTx: {
        id: redeemerTxPayload.id,
        title: redeemerTxPayload.title,
        subtitle: redeemerTxPayload.subtitle,
        amount: redeemerTxPayload.amount,
        type: redeemerTxPayload.type,
        date: redeemerTxPayload.date
      }
    };
  });

  return result;
});

/**
 * Picker Dept Admin / Super Admin: Delete Service Area
 */
exports.adminDeleteServiceArea = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["pickers:manage_areas"], {
    action: "DELETE_SERVICE_AREA",
    targetType: "service_area",
    targetId: String(request.data?.areaId || "unknown")
  });
  const areaId = String(request.data?.areaId || "").trim();
  if (!areaId) throw new HttpsError("invalid-argument", "areaId is required.");

  const ref = db.collection("serviceAreas").doc(areaId);
  const snap = await ref.get();
  const prev = snap.exists ? snap.data() : null;
  if (snap.exists) {
    await ref.delete();
  }

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "DELETE_SERVICE_AREA",
    targetType: "service_area",
    targetId: areaId,
    status: "success",
    beforeValue: prev ? { areaName: prev.areaName } : null
  });

  return { success: true };
});

/**
 * Backend Engineer / Super Admin: Record & Manage Development Workflows / Diagnostics
 */
exports.adminUpdateDevWorkflow = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["backend:manage_dev_workflows"], {
    action: "UPDATE_DEV_WORKFLOW",
    targetType: "dev_workflow",
    targetId: String(request.data?.workflowName || "diagnostics")
  });

  const { workflowName, status = "passed", summary = "" } = request.data || {};
  if (!workflowName || String(workflowName).trim().length < 3) {
    throw new HttpsError("invalid-argument", "workflowName is required.");
  }

  const nowIso = new Date().toISOString();
  await db.collection("siteConfig").doc("backendWorkflows").set(
    {
      lastWorkflowName: String(workflowName).trim().slice(0, 120),
      lastStatus: String(status).slice(0, 40),
      lastSummary: String(summary).slice(0, 400),
      updatedByUid: adminAuth.uid,
      updatedByEmail: adminAuth.email,
      updatedAt: nowIso
    },
    { merge: true }
  );

  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "UPDATE_DEV_WORKFLOW",
    targetType: "dev_workflow",
    targetId: String(workflowName).trim().slice(0, 120),
    status: "success",
    afterValue: { status, summary: String(summary).slice(0, 200) }
  });

  return { success: true, updatedAt: nowIso };
});

async function dispatchGovernanceEmailsInFunctions(reqDoc, opts = {}) {
  const superAdminsSnap = await db
    .collection("adminUsers")
    .where("role", "==", "super_admin")
    .where("status", "==", "active")
    .get();

  const recipients = superAdminsSnap.docs
    .map((d) => ({ uid: d.id, ...(d.data() || {}) }))
    .filter((u) => typeof u.email === "string" && u.email.includes("@") && u.uid !== reqDoc.requestedByUid && u.uid !== reqDoc.targetUid);

  const rawBase = String(opts.appBaseUrl || process.env.APP_URL || "").trim().replace(/\/+$/, "");
  const baseUrl = rawBase && /^https?:\/\//i.test(rawBase) ? rawBase : "https://scrappay-de66e.web.app";
  const gmailAccessToken = String(opts.gmailAccessToken || "").trim();
  const fromEmail = String(opts.fromEmail || reqDoc.requestedByEmail || "").trim();
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const dispatches = [];

  for (const sa of recipients) {
    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = sha256Hex(rawToken);
    await db.collection("adminRevocationEmailTokens").doc(tokenHash).set({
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

    if (gmailAccessToken.length > 10 && fromEmail) {
      try {
        const subj = `[Scrap Pay] GOVERNANCE APPROVAL REQUIRED — ${reqDoc.targetEmail}`;
        const body = [
          `Scrap Pay Governance Security Notice`,
          `Target: ${reqDoc.targetDisplayName} (${reqDoc.targetEmail})`,
          `Action: ${reqDoc.actionType}`,
          `Reason: ${reqDoc.reason}`,
          ``,
          `Review & Approve: ${approveUrl}`,
          `Review & Reject: ${rejectUrl}`,
          `Single-use link expires in 2 hours.`
        ].join("\r\n");
        const mime = [
          `From: ${fromEmail}`,
          `To: ${sa.email}`,
          `Subject: =?UTF-8?B?${Buffer.from(subj, "utf8").toString("base64")}?=`,
          `MIME-Version: 1.0`,
          `Content-Type: text/plain; charset="UTF-8"`,
          ``,
          body
        ].join("\r\n");
        const raw = Buffer.from(mime, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
        const resp = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${gmailAccessToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ raw })
        });
        dispatches.push({
          uid: sa.uid,
          email: String(sa.email),
          displayName: String(sa.displayName || sa.email),
          senderEmail: fromEmail,
          transport: "requester_gmail_oauth",
          status: resp.ok ? "sent" : "failed",
          ...(resp.ok ? { sentAt: new Date().toISOString() } : { error: `Gmail HTTP ${resp.status}` })
        });
      } catch (err) {
        dispatches.push({
          uid: sa.uid,
          email: String(sa.email),
          displayName: String(sa.displayName || sa.email),
          senderEmail: fromEmail,
          transport: "requester_gmail_oauth",
          status: "failed",
          error: String(err?.message || "Gmail send error").slice(0, 180)
        });
      }
    } else {
      dispatches.push({
        uid: sa.uid,
        email: String(sa.email),
        displayName: String(sa.displayName || sa.email),
        senderEmail: fromEmail,
        transport: "smtp_relay",
        status: "smtp_not_configured",
        error: "Grant Gmail send permission on request or use Governance Console approvals."
      });
    }
  }

  await db.collection("adminRevocationRequests").doc(reqDoc.id).update({
    emailDispatches: dispatches,
    smtpConfigured: gmailAccessToken.length > 10,
    senderEmail: fromEmail,
    updatedAt: new Date().toISOString()
  });

  return { emailDispatches: dispatches, smtpConfigured: gmailAccessToken.length > 10, senderEmail: fromEmail };
}

/**
 * Self-Service Role Revoke / Unrevoke Request (for any admin seat)
 */
exports.requestSelfAdminRevocation = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, { requireEmailVerified: true });
  const { actionType, reason, gmailAccessToken, appBaseUrl } = request.data || {};
  if (actionType !== "revoke" && actionType !== "unrevoke") {
    throw new HttpsError("invalid-argument", "actionType must be 'revoke' or 'unrevoke'.");
  }
  const cleanReason = String(reason || "").trim().slice(0, 300);
  if (cleanReason.length < 5) {
    throw new HttpsError("invalid-argument", "Reason (min 5 characters) is required.");
  }

  const targetSnap = await db.collection("adminUsers").doc(caller.uid).get();
  if (!targetSnap.exists) throw new HttpsError("not-found", "No administrator seat record exists for this account.");
  const target = targetSnap.data() || {};

  if (actionType === "revoke") {
    if (String(target.email || caller.email).toLowerCase() === OWNER_BOOTSTRAP_EMAIL) {
      throw new HttpsError("permission-denied", "Primary platform owner account cannot be revoked.");
    }
    if (target.status !== "active") {
      throw new HttpsError("failed-precondition", `Your role is currently '${target.status}'.`);
    }
  } else if (target.status === "active") {
    throw new HttpsError("failed-precondition", "Your administrator role is already active.");
  }

  const existingPending = await db
    .collection("adminRevocationRequests")
    .where("targetUid", "==", caller.uid)
    .where("status", "==", "pending_approvals")
    .get();
  if (existingPending.docs.some((d) => d.data().actionType === actionType)) {
    throw new HttpsError("already-exists", `A pending ${actionType} request already exists.`);
  }

  const activeSaSnap = await db.collection("adminUsers").where("role", "==", "super_admin").where("status", "==", "active").get();
  const policy = computeQuorumPolicyForFunctions(
    activeSaSnap.docs.map((d) => d.id),
    caller.uid,
    caller.uid,
    "self_service"
  );
  if (!policy.canSatisfyPeerQuorum) {
    throw new HttpsError("failed-precondition", policy.policySummary);
  }

  const nowIso = new Date().toISOString();
  const requestId = `REVREQ_${Date.now()}_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const reqDoc = {
    id: requestId,
    targetUid: caller.uid,
    targetEmail: String(target.email || caller.email),
    targetDisplayName: String(target.displayName || caller.name || caller.email),
    targetRole: target.role || "user_admin",
    targetDepartment: target.department || "none",
    actionType,
    requestOrigin: "self_service",
    reason: cleanReason,
    requestedByUid: caller.uid,
    requestedByEmail: String(target.email || caller.email),
    requiredApprovals: policy.requiredApprovals,
    activeSuperAdminCountAtCreation: policy.activeSuperAdminCount,
    quorumPolicyNote: policy.policySummary,
    eligibleApproverUids: policy.eligibleApproverUids,
    approvals: [],
    status: "pending_approvals",
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await db.collection("adminRevocationRequests").doc(requestId).set(reqDoc);
  const dispatchInfo = await dispatchGovernanceEmailsInFunctions(reqDoc, {
    gmailAccessToken,
    fromEmail: caller.email,
    fromName: caller.name,
    appBaseUrl
  });

  await writeAdminAuditLog({
    actorUid: caller.uid,
    actorEmail: reqDoc.targetEmail,
    actorRole: reqDoc.targetRole,
    actorDepartment: reqDoc.targetDepartment,
    action: actionType === "unrevoke" ? "SELF_REQUEST_UNREVOKE" : "SELF_REQUEST_REVOCATION",
    targetType: "admin_revocation_request",
    targetId: requestId,
    status: "success",
    afterValue: { targetUid: caller.uid, actionType, requiredApprovals: policy.requiredApprovals },
    reason: cleanReason
  });

  return { success: true, request: { ...reqDoc, ...dispatchInfo } };
});

/**
 * Fetch current caller's own revocation/unrevocation requests
 */
exports.getMyRevocationRequests = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, { requireEmailVerified: true });
  const snap = await db.collection("adminRevocationRequests").where("targetUid", "==", caller.uid).get();
  const requests = snap.docs
    .map((d) => d.data())
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .slice(0, 10);
  return { success: true, requests };
});

/**
 * Read-only Gmail Approval Link Preview (safe against email prefetchers)
 */
exports.previewEmailAdminApproval = onCall(async (request) => {
  const requestId = String(request.data?.requestId || "").trim();
  const rawToken = String(request.data?.token || "").trim();
  if (!requestId || !/^[A-Za-z0-9_-]{4,128}$/.test(requestId)) {
    throw new HttpsError("invalid-argument", "Valid requestId is required.");
  }
  if (!rawToken || !/^[a-fA-F0-9]{32,128}$/.test(rawToken)) {
    throw new HttpsError("invalid-argument", "Invalid Gmail approval token.");
  }

  const tokenHash = sha256Hex(rawToken);
  const [tokenSnap, reqSnap] = await Promise.all([
    db.collection("adminRevocationEmailTokens").doc(tokenHash).get(),
    db.collection("adminRevocationRequests").doc(requestId).get()
  ]);

  if (!tokenSnap.exists || tokenSnap.data().requestId !== requestId) {
    throw new HttpsError("not-found", "Gmail approval link is invalid or does not exist.");
  }
  if (!reqSnap.exists) {
    throw new HttpsError("not-found", "Governance request not found.");
  }

  const tokenData = tokenSnap.data() || {};
  const reqDoc = reqSnap.data() || {};
  const recipientSnap = tokenData.recipientUid
    ? await db.collection("adminUsers").doc(String(tokenData.recipientUid)).get()
    : null;
  const recipientData = recipientSnap && recipientSnap.exists ? recipientSnap.data() || {} : {};

  return {
    success: true,
    preview: {
      requestId: reqDoc.id,
      targetUid: reqDoc.targetUid,
      targetDisplayName: reqDoc.targetDisplayName,
      targetEmail: reqDoc.targetEmail,
      targetRole: reqDoc.targetRole,
      actionType: reqDoc.actionType,
      requestOrigin: reqDoc.requestOrigin || "super_admin",
      reason: reqDoc.reason,
      requestedByUid: reqDoc.requestedByUid,
      requestedByEmail: reqDoc.requestedByEmail,
      quorumPolicyNote: reqDoc.quorumPolicyNote || "",
      status: reqDoc.status,
      approvals: Array.isArray(reqDoc.approvals) ? reqDoc.approvals : [],
      requiredApprovals: reqDoc.requiredApprovals || REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS,
      recipientEmail: tokenData.recipientEmail,
      mfaRequired: Boolean(recipientData.mfaEnrolled),
      expiresAt: tokenData.expiresAt || null,
      tokenUsed: Boolean(tokenData.usedAt),
      tokenExpired: new Date(tokenData.expiresAt || 0).getTime() <= Date.now()
    }
  };
});

/**
 * Confirm or Reject a signed single-use Gmail approval link (requires step-up auth + exact Super Admin)
 */
exports.confirmEmailAdminApproval = onCall(async (request) => {
  const caller = await verifyCallerAuth(request, {
    requireEmailVerified: true,
    requireRecentAuthSeconds: 300
  });
  const { requestId, token, decision, explicitConfirmed } = request.data || {};
  if (!explicitConfirmed) {
    throw new HttpsError("failed-precondition", "Explicit confirmation checkbox must be checked.");
  }
  if (decision !== "approve" && decision !== "reject") {
    throw new HttpsError("invalid-argument", "Decision must be 'approve' or 'reject'.");
  }
  if (!requestId || !token) {
    throw new HttpsError("invalid-argument", "requestId and token are required.");
  }

  const tokenHash = sha256Hex(String(token).trim());
  const nowIso = new Date().toISOString();

  const outcome = await db.runTransaction(async (tx) => {
    const tokenRef = db.collection("adminRevocationEmailTokens").doc(tokenHash);
    const reqRef = db.collection("adminRevocationRequests").doc(String(requestId).trim());
    const [tokenSnap, reqSnap, callerAdminSnap] = await Promise.all([
      tx.get(tokenRef),
      tx.get(reqRef),
      tx.get(db.collection("adminUsers").doc(caller.uid))
    ]);

    if (!tokenSnap.exists || tokenSnap.data().requestId !== requestId) {
      throw new HttpsError("not-found", "Invalid Gmail approval link.");
    }
    const tok = tokenSnap.data();
    if (tok.usedAt) throw new HttpsError("already-exists", "This approval link has already been used.");
    if (new Date(tok.expiresAt || 0).getTime() <= Date.now()) {
      throw new HttpsError("deadline-exceeded", "This approval link has expired.");
    }
    if (String(tok.recipientEmail || "").toLowerCase() !== caller.email) {
      throw new HttpsError("permission-denied", `Sign in with ${tok.recipientEmail} to submit this decision.`);
    }
    if (!callerAdminSnap.exists || callerAdminSnap.data().role !== "super_admin" || callerAdminSnap.data().status !== "active") {
      throw new HttpsError("permission-denied", "Active Super Admin account required.");
    }
    if (callerAdminSnap.data().mfaEnrolled === true && !caller.mfaVerified) {
      throw new HttpsError("permission-denied", "MFA_REQUIRED: Sign in with your enrolled MFA device.");
    }
    if (!reqSnap.exists) throw new HttpsError("not-found", "Governance request not found.");
    const reqDoc = reqSnap.data();
    if (reqDoc.status !== "pending_approvals") {
      throw new HttpsError("failed-precondition", `Request is already '${reqDoc.status}'.`);
    }

    tx.update(tokenRef, { usedAt: nowIso, decision });

    if (decision === "reject") {
      const patch = {
        status: "rejected",
        rejectedByUid: caller.uid,
        rejectedByEmail: caller.email,
        rejectionReason: `Rejected via Gmail link by ${caller.email}`,
        updatedAt: nowIso
      };
      tx.update(reqRef, patch);
      return { decision: "reject", request: { ...reqDoc, ...patch }, executed: false, recipientEmail: caller.email };
    }

    if (reqDoc.requestedByUid === caller.uid || reqDoc.targetUid === caller.uid) {
      throw new HttpsError("permission-denied", "Self-approval of governance proposals or targets is forbidden.");
    }

    const existingApprovals = Array.isArray(reqDoc.approvals) ? reqDoc.approvals : [];
    if (existingApprovals.some((a) => a.uid === caller.uid)) {
      throw new HttpsError("already-exists", "You already approved this request.");
    }

    const nextApprovals = [
      ...existingApprovals,
      {
        uid: caller.uid,
        email: caller.email,
        displayName: callerAdminSnap.data().displayName || caller.name,
        approvedAt: nowIso,
        channel: "gmail_link",
        reauthenticated: caller.reauthenticated,
        mfaVerified: caller.mfaVerified
      }
    ];
    const uniqueUids = Array.from(new Set(nextApprovals.map((a) => a.uid))).filter(
      (u) => u !== reqDoc.requestedByUid && u !== reqDoc.targetUid
    );
    const approverSnaps = await Promise.all(uniqueUids.map((u) => tx.get(db.collection("adminUsers").doc(u))));
    const verifiedActiveCount = approverSnaps.filter(
      (s) => s.exists && s.data()?.role === "super_admin" && s.data()?.status === "active"
    ).length;
    const required = Math.max(1, Number(reqDoc.requiredApprovals || REQUIRED_SUPER_ADMIN_REVOCATION_APPROVALS));

    if (verifiedActiveCount >= required) {
      const targetRef = db.collection("adminUsers").doc(reqDoc.targetUid);
      const nowEpoch = Math.floor(Date.now() / 1000);
      if (reqDoc.actionType === "unrevoke") {
        tx.update(targetRef, { status: "active", revokedBeforeEpoch: 0, updatedAt: nowIso, statusChangedByUid: caller.uid, statusReason: reqDoc.reason, revocationRequestId: reqDoc.id });
      } else if (reqDoc.actionType === "revoke" || reqDoc.actionType === "suspend") {
        tx.update(targetRef, { status: reqDoc.actionType === "revoke" ? "revoked" : "suspended", revokedBeforeEpoch: nowEpoch, updatedAt: nowIso, statusChangedByUid: caller.uid, statusReason: reqDoc.reason, revocationRequestId: reqDoc.id });
      } else {
        tx.update(targetRef, { revokedBeforeEpoch: nowEpoch, updatedAt: nowIso, revocationRequestId: reqDoc.id });
      }
      const patch = { approvals: nextApprovals, status: "executed", executedAt: nowIso, updatedAt: nowIso };
      tx.update(reqRef, patch);
      return { decision: "approve", request: { ...reqDoc, ...patch }, executed: true, recipientEmail: caller.email };
    }

    const patch = { approvals: nextApprovals, updatedAt: nowIso };
    tx.update(reqRef, patch);
    return { decision: "approve", request: { ...reqDoc, ...patch }, executed: false, recipientEmail: caller.email };
  });

  if (outcome.decision === "reject" || outcome.executed) {
    await invalidateUnusedEmailTokensForRequest(outcome.request.id);
  }
  if (outcome.executed) {
    const tUid = outcome.request.targetUid;
    if (outcome.request.actionType === "unrevoke") {
      await admin.auth().setCustomUserClaims(tUid, {
        admin: true,
        super_admin: outcome.request.targetRole === "super_admin",
        adminRole: outcome.request.targetRole,
        adminDepartment: outcome.request.targetDepartment
      });
    } else if (outcome.request.actionType === "revoke" || outcome.request.actionType === "suspend") {
      await Promise.all([
        admin.auth().revokeRefreshTokens(tUid),
        admin.auth().setCustomUserClaims(tUid, { admin: false, super_admin: false, adminRole: null, adminDepartment: null })
      ]);
    } else {
      await admin.auth().revokeRefreshTokens(tUid);
    }
  }

  return { success: true, ...outcome };
});

/**
 * Financial Governance Config Read & Save
 */
exports.adminGetFinancialConfig = onCall(async (request) => {
  await assertAuthorizedAdmin(request, ["finance:view_ledger"], {
    action: "VIEW_FINANCIAL_LIMITS",
    targetType: "system_config",
    targetId: "financialGovernance"
  });
  const limits = await loadFinancialLimits();
  return { success: true, limits };
});

exports.adminSaveFinancialConfig = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["admin:configure_system"], {
    requireSuperAdmin: true,
    requireRecentAuthSeconds: 300,
    action: "UPDATE_FINANCIAL_LIMITS",
    targetType: "system_config",
    targetId: "financialGovernance"
  });
  const d = request.data || {};
  const stdMax = Math.max(100, Number(d.standardMaxAmount || DEFAULT_FINANCIAL_LIMITS.standardMaxAmount));
  const hvThresh = Math.max(100, Number(d.highValueThreshold || stdMax));
  const dailyMax = Math.max(hvThresh, Number(d.dailyPayoutLimit || DEFAULT_FINANCIAL_LIMITS.dailyPayoutLimit));
  const nextLimits = {
    id: "financialGovernance",
    standardMaxAmount: stdMax,
    highValueThreshold: hvThresh,
    dailyPayoutLimit: dailyMax,
    requireSeparatePreparerAndApprover: Boolean(d.requireSeparatePreparerAndApprover !== false),
    updatedByUid: adminAuth.uid,
    updatedByEmail: adminAuth.email,
    updatedAt: new Date().toISOString()
  };
  await db.collection("system").doc("financialGovernance").set(nextLimits, { merge: true });
  await writeAdminAuditLog({
    actorUid: adminAuth.uid,
    actorEmail: adminAuth.email,
    actorRole: adminAuth.role,
    actorDepartment: adminAuth.department,
    action: "UPDATE_FINANCIAL_LIMITS",
    targetType: "system_config",
    targetId: "financialGovernance",
    status: "success",
    afterValue: nextLimits
  });
  return { success: true, limits: nextLimits };
});

/**
 * Support SLA Configuration Read, Save & Overdue Escalation Sweep
 */
exports.adminGetSupportSlaConfig = onCall(async (request) => {
  await assertAuthorizedAdmin(request, ["users:manage_tickets"], {
    action: "VIEW_SUPPORT_SLA_CONFIG",
    targetType: "system_config",
    targetId: "supportSlaConfig"
  });
  const snap = await db.collection("system").doc("supportSlaConfig").get();
  return {
    success: true,
    config: { ...DEFAULT_SUPPORT_SLA_CONFIG, ...(snap.exists ? snap.data() || {} : {}) }
  };
});

exports.adminSaveSupportSlaConfig = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["users:manage_tickets"], {
    action: "UPDATE_SUPPORT_SLA_CONFIG",
    targetType: "system_config",
    targetId: "supportSlaConfig"
  });
  const d = request.data || {};
  const nextCfg = {
    id: "supportSlaConfig",
    lowHours: Math.max(1, Number(d.lowHours || 48)),
    mediumHours: Math.max(1, Number(d.mediumHours || 24)),
    highHours: Math.max(1, Number(d.highHours || 4)),
    criticalHours: Math.max(1, Number(d.criticalHours || 1)),
    autoEscalateDepartment: ["users", "pickers", "finance", "super_admin"].includes(d.autoEscalateDepartment)
      ? d.autoEscalateDepartment
      : "super_admin",
    updatedByUid: adminAuth.uid,
    updatedAt: new Date().toISOString()
  };
  await db.collection("system").doc("supportSlaConfig").set(nextCfg, { merge: true });
  return { success: true, config: nextCfg };
});

exports.adminCheckOverdueSupportTickets = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["users:manage_tickets"], {
    action: "CHECK_OVERDUE_SUPPORT_TICKETS",
    targetType: "support_ticket_batch",
    targetId: "sla_sweep"
  });
  const slaSnap = await db.collection("system").doc("supportSlaConfig").get();
  const sla = { ...DEFAULT_SUPPORT_SLA_CONFIG, ...(slaSnap.exists ? slaSnap.data() || {} : {}) };
  const snap = await db.collection("supportTickets").limit(300).get();
  const nowMs = Date.now();
  const nowIso = new Date().toISOString();
  const escalatedTicketIds = [];

  for (const docSnap of snap.docs) {
    const t = docSnap.data();
    if (!["open", "assigned", "in_progress"].includes(t.status)) continue;
    const deadlineIso = t.responseDeadlineAt || computeSlaDeadlineIso(t.createdAt, t.priority, sla);
    if (new Date(deadlineIso).getTime() <= nowMs) {
      const targetDept =
        t.category === "payment_dispute"
          ? "finance"
          : t.category === "pickup_issue" || t.category === "dispute_inquiry"
          ? "pickers"
          : sla.autoEscalateDepartment || "super_admin";
      await docSnap.ref.update({
        status: "escalated",
        slaBreached: true,
        escalatedToDepartment: targetDept,
        assignedDepartment: targetDept,
        escalationReason: `Auto-escalated after exceeding SLA deadline (${deadlineIso})`,
        escalatedAt: nowIso,
        updatedAt: nowIso
      });
      escalatedTicketIds.push(docSnap.id);
    }
  }

  return { success: true, escalatedTicketIds };
});

/**
 * Dual Scrap Rate Proposal & Super Admin Approval
 */
exports.adminProposeScrapRateChange = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["finance:manage_rates"], {
    requireRecentAuthSeconds: 300,
    action: "PROPOSE_SCRAP_RATE_CHANGE",
    targetType: "scrap_rate",
    targetId: `${String(request.data?.audience || "customer")}_${String(request.data?.category || "unknown")}`
  });
  const { audience = "customer", category, proposedPricePerKg, proposedActive = true, reason = "" } = request.data || {};
  if (!["customer", "picker"].includes(audience)) throw new HttpsError("invalid-argument", "Invalid audience.");
  if (!VALID_CATEGORIES.includes(category)) throw new HttpsError("invalid-argument", "Invalid scrap category.");
  const numRate = Number(proposedPricePerKg);
  if (!Number.isFinite(numRate) || numRate <= 0) throw new HttpsError("invalid-argument", "Positive pricePerKg required.");

  const currentRate = await getAuthoritativeRatePerKg(category, audience);
  const slug = category.toLowerCase().replace(/[^a-z0-9]/g, "_");
  const rateDocId = `${audience}_${slug}`;
  const reqId = `RATE_${audience.toUpperCase()}_${Date.now()}_${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const nowIso = new Date().toISOString();

  const reqDoc = {
    id: reqId,
    audience,
    category,
    rateDocId,
    currentPricePerKg: currentRate,
    proposedPricePerKg: numRate,
    currentActive: true,
    proposedActive: Boolean(proposedActive),
    reason: String(reason || "").trim().slice(0, 300),
    proposedByUid: adminAuth.uid,
    proposedByEmail: adminAuth.email,
    proposedByRole: adminAuth.role,
    status: "pending_super_admin",
    requiredSuperAdminApprovals: 1,
    approvals: [],
    createdAt: nowIso,
    updatedAt: nowIso
  };
  await db.collection("scrapRateChangeRequests").doc(reqId).set(reqDoc);
  return { success: true, request: reqDoc };
});

exports.adminReviewScrapRateChange = onCall(async (request) => {
  const adminAuth = await assertAuthorizedAdmin(request, ["finance:manage_rates"], {
    requireSuperAdmin: true,
    requireRecentAuthSeconds: 300,
    action: request.data?.decision === "rejected" ? "REJECT_SCRAP_RATE_CHANGE" : "APPROVE_SCRAP_RATE_CHANGE",
    targetType: "scrap_rate_change_request",
    targetId: String(request.data?.requestId || "unknown")
  });
  const { requestId, decision, reviewNote = "" } = request.data || {};
  if (!requestId || !["approved", "rejected"].includes(decision)) {
    throw new HttpsError("invalid-argument", "requestId and decision ('approved'|'rejected') required.");
  }

  const reqRef = db.collection("scrapRateChangeRequests").doc(requestId);
  const nowIso = new Date().toISOString();

  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(reqRef);
    if (!snap.exists) throw new HttpsError("not-found", "Scrap rate proposal not found.");
    const curr = snap.data();
    if (curr.status !== "pending_super_admin") {
      throw new HttpsError("failed-precondition", `Proposal already ${curr.status}.`);
    }
    if (decision === "rejected") {
      const patch = {
        status: "rejected",
        reviewedBySuperAdminUid: adminAuth.uid,
        reviewedBySuperAdminEmail: adminAuth.email,
        reviewNote: String(reviewNote || "").slice(0, 300),
        rejectedAt: nowIso,
        updatedAt: nowIso
      };
      tx.update(reqRef, patch);
      return { request: { ...curr, ...patch }, published: false };
    }

    const rateRef = db.collection("scrapRates").doc(curr.rateDocId);
    tx.set(
      rateRef,
      {
        id: curr.rateDocId,
        audience: curr.audience,
        category: curr.category,
        pricePerKg: curr.proposedPricePerKg,
        active: curr.proposedActive,
        approvedBySuperAdminUid: adminAuth.uid,
        approvedBySuperAdminEmail: adminAuth.email,
        approvedAt: nowIso,
        rateChangeRequestId: curr.id,
        updatedBy: adminAuth.uid,
        updatedAt: nowIso
      },
      { merge: true }
    );
    const patch = {
      status: "approved",
      reviewedBySuperAdminUid: adminAuth.uid,
      reviewedBySuperAdminEmail: adminAuth.email,
      reviewNote: String(reviewNote || "").slice(0, 300),
      approvedAt: nowIso,
      updatedAt: nowIso
    };
    tx.update(reqRef, patch);
    return { request: { ...curr, ...patch }, published: true };
  });

  return { success: true, ...outcome };
});



