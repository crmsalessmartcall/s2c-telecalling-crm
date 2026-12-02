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
  agent: new Set(["tenant_admin", "admin", "supervisor", "team_leader", "team_lead"]),
  team_leader: new Set(["tenant_admin", "admin", "supervisor"]),
  team_lead: new Set(["tenant_admin", "admin", "supervisor"]),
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

function extractCampaignMemberIds(campaign, campaignUsers = []) {
  const memberIds = new Set();

  for (const u of campaignUsers || []) {
    if (u?.id) memberIds.add(String(u.id));
    if (u?.user_id) memberIds.add(String(u.user_id));
  }

  const candidates = [
    campaign?.member_ids,
    campaign?.assigned_user_ids,
    campaign?.user_ids,
    campaign?.members,
    campaign?.campaign_members,
  ];

  for (const list of candidates) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item) continue;
      if (typeof item === "string" || typeof item === "number") {
        memberIds.add(String(item));
      } else if (typeof item === "object") {
        if (item.user_id) memberIds.add(String(item.user_id));
        if (item.profile_id) memberIds.add(String(item.profile_id));
        if (item.id) memberIds.add(String(item.id));
      }
    }
  }

  return memberIds;
}

/**
 * Determines whether a user can manage campaign settings (dispositions,
 * disposition forms, and campaign custom fields):
 * - super_admin / tenant_admin / admin: always true
 * - supervisor / team_leader / team_lead: true if user or anyone in their
 *   downline reporting hierarchy is part of the campaign's members/users
 */
export function canUserManageCampaignSettings({
  profile,
  campaign = null,
  teamUsers = [],
  campaignUsers = [],
  fallbackCanManage = false,
}) {
  const role = normalizeRoleName(profile?.role);
  if (role === "super_admin" || role === "tenant_admin" || role === "admin") {
    return true;
  }

  if (role === "supervisor" || role === "team_leader" || role === "team_lead") {
    if (!profile?.id) return Boolean(fallbackCanManage);
    const campaignMemberIds = extractCampaignMemberIds(campaign, campaignUsers);
    if (campaignMemberIds.size === 0) {
      return Boolean(fallbackCanManage);
    }
    const allProfiles = teamUsers && teamUsers.length > 0 ? teamUsers : campaignUsers;
    const accessibleIds = getDescendantUserIds(allProfiles, profile.id);
    for (const id of accessibleIds) {
      if (campaignMemberIds.has(String(id))) {
        return true;
      }
    }
    return false;
  }

  return Boolean(fallbackCanManage);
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
  const allowed = ALLOWED_MANAGER_ROLES_BY_ROLE[role];
  if (allowed && !allowed.has(mgrRole)) {
    return {
      valid: false,
      error: `Selected manager role (${mgrRole}) is not valid for ${role}.`,
    };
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
