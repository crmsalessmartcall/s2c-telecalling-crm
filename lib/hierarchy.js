const FREE_CONSUMER_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.in",
  "yahoo.co.in",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "yandex.com",
  "rediffmail.com",
]);

export const HIERARCHY_ADMIN_ROLES = new Set(["super_admin", "tenant_admin", "admin"]);

const ALLOWED_MANAGER_ROLES_BY_ROLE = {
  agent: new Set(["tenant_admin", "admin", "supervisor", "team_leader"]),
  team_leader: new Set(["tenant_admin", "admin", "supervisor"]),
  supervisor: new Set(["tenant_admin", "admin", "supervisor"]),
};

export function normalizeRoleName(role) {
  return String(role || "").trim().toLowerCase();
}

export function isTenantAdminRole(role) {
  return normalizeRoleName(role) === "tenant_admin";
}

export function canRoleMakeCalls(role) {
  const normalized = normalizeRoleName(role);
  if (!normalized) return false;
  return normalized !== "tenant_admin";
}

export function canRoleTransferLeads(role) {
  const normalized = normalizeRoleName(role);
  if (!normalized) return false;
  return normalized !== "tenant_admin";
}

export function canRoleBeAllocatedLeads(role) {
  const normalized = normalizeRoleName(role);
  if (!normalized) return false;
  return normalized !== "tenant_admin";
}

export function canRoleSeeFollowUpAlerts(role) {
  const normalized = normalizeRoleName(role);
  if (!normalized) return false;
  return normalized !== "tenant_admin";
}

export function isOfficialEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  const parts = clean.split("@");
  if (parts.length !== 2 || !parts[0] || !parts[1] || !parts[1].includes(".")) {
    return { valid: false, reason: "Please enter a valid email address." };
  }
  const domain = parts[1];
  if (FREE_CONSUMER_DOMAINS.has(domain)) {
    return {
      valid: false,
      reason: `Free email domain (@${domain}) is not allowed for Tenant Admin. Please use an official company email address.`,
    };
  }
  return { valid: true, domain };
}

export function normalizeTelephonyType(raw) {
  const val = String(raw || "mobile").trim().toLowerCase();
  return val === "simple2call" ? "simple2call" : "mobile";
}

export function normalizePhoneNumber(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length > 10 && digits.startsWith("91")) {
    return digits.slice(-10);
  }
  return digits;
}

export function validateTelephonyAndPhone(telephonyType, rawPhone) {
  const mode = normalizeTelephonyType(telephonyType);
  const digits = normalizePhoneNumber(rawPhone);

  if (mode === "simple2call") {
    if (!digits || digits.length < 10) {
      return {
        valid: false,
        telephony_type: mode,
        phone_number: null,
        error: "Phone number (at least 10 digits) is mandatory when Simple2Call is selected.",
      };
    }
    return { valid: true, telephony_type: mode, phone_number: digits };
  }

  // mobile mode: phone number is optional; if provided, validate length
  if (!digits) {
    return { valid: true, telephony_type: mode, phone_number: null };
  }
  if (digits.length < 10 || digits.length > 15) {
    return {
      valid: false,
      telephony_type: mode,
      phone_number: null,
      error: "Please enter a valid phone number (10 to 15 digits) or leave it blank for Mobile mode.",
    };
  }
  return { valid: true, telephony_type: mode, phone_number: digits };
}

/**
 * Returns Set of profile IDs that `userId` can see in their hierarchy:
 * - Includes `userId` itself
 * - Recursively includes all profiles whose `reports_to` points to someone in the set
 *   (supports SV -> SV -> TL -> Agent, SV -> TL -> Agent, SV -> Agent, TL -> Agent, etc.)
 */
export function getDescendantUserIds(profiles = [], rootUserId) {
  const included = new Set();
  if (!rootUserId) return included;

  const rootStr = String(rootUserId);
  included.add(rootStr);

  const childrenByManager = new Map();
  for (const p of profiles || []) {
    if (!p?.id || !p?.reports_to) continue;
    const managerId = String(p.reports_to);
    if (!childrenByManager.has(managerId)) {
      childrenByManager.set(managerId, []);
    }
    childrenByManager.get(managerId).push(String(p.id));
  }

  const queue = [rootStr];
  while (queue.length > 0) {
    const currentId = queue.shift();
    const directReports = childrenByManager.get(currentId) || [];
    for (const childId of directReports) {
      if (!included.has(childId)) {
        included.add(childId);
        queue.push(childId);
      }
    }
  }

  return included;
}

/**
 * Validates allowed reporting targets for a given role within the same tenant.
 */
export function validateReportingTarget(role, reportsToId, profilesById, selfId = null) {
  if (!reportsToId) {
    return { valid: true, reports_to: null };
  }
  const targetStr = String(reportsToId);
  if (selfId && targetStr === String(selfId)) {
    return { valid: false, error: "A user cannot report to themselves." };
  }
  const manager = profilesById?.get ? profilesById.get(targetStr) : null;
  if (!manager) {
    return { valid: false, error: "Selected reporting user does not exist in this tenant." };
  }

  const mgrRole = manager.role;
  if (role === "agent") {
    if (!ALLOWED_MANAGER_ROLES_BY_ROLE.agent.has(mgrRole)) {
      return {
        valid: false,
        error: "An Agent can report to a Team Leader, Supervisor, or Admin.",
      };
    }
  } else if (role === "team_leader") {
    if (!ALLOWED_MANAGER_ROLES_BY_ROLE.team_leader.has(mgrRole)) {
      return {
        valid: false,
        error: "A Team Leader can report to a Supervisor or Admin.",
      };
    }
  } else if (role === "supervisor") {
    if (!ALLOWED_MANAGER_ROLES_BY_ROLE.supervisor.has(mgrRole)) {
      return {
        valid: false,
        error: "A Supervisor can report to an Admin or another Supervisor.",
      };
    }
  }

  return { valid: true, reports_to: targetStr };
}

/**
 * Builds dropdown options for the "Reports To" selector based on the user's role
 * and active tenant profiles.
 */
export function buildHierarchyOptions(users = [], role = "agent", currentProfile = null, selfId = null) {
  const allowedRoles = ALLOWED_MANAGER_ROLES_BY_ROLE[role];
  const options = [{ value: "", label: "Direct / Top (No Manager)" }];
  const seen = new Set([""]);

  if (currentProfile?.id) {
    const curId = String(currentProfile.id);
    const curRole = currentProfile.role || "tenant_admin";
    const canPickCurrent =
      (!selfId || curId !== String(selfId)) &&
      (!allowedRoles || allowedRoles.has(curRole) || HIERARCHY_ADMIN_ROLES.has(curRole));

    if (canPickCurrent && !seen.has(curId)) {
      seen.add(curId);
      const curName = currentProfile.full_name || currentProfile.email || "Admin";
      options.push({
        value: curId,
        label: `${curName} (${curRole})`,
      });
    }
  }

  for (const u of users || []) {
    if (!u?.id) continue;
    const idStr = String(u.id);
    if (seen.has(idStr)) continue;
    if (selfId && idStr === String(selfId)) continue;
    if ((u.status || "active") !== "active") continue;
    if (allowedRoles && !allowedRoles.has(u.role)) continue;

    seen.add(idStr);
    const displayName = u.full_name || u.email || u.user_id || idStr;
    options.push({
      value: idStr,
      label: `${displayName} (${u.role || "user"})`,
    });
  }

  return options;
}
