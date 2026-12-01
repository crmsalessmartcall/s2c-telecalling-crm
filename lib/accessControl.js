export const GLOBAL_STAFF_ROLES = new Set([
  "billing",
  "billing_admin",
  "noc",
  "support",
  "knock",
  "provisioning",
]);

export const GRANULAR_PERMISSIONS = [
  {
    key: "approve_payments",
    label: "Payment Validation & Approval (All Tenants)",
    description:
      "Verify payment proofs/transaction IDs and approve license seats across all tenants.",
    defaultFor: {
      billing: true,
      billing_admin: true,
      noc: false,
      support: false,
      knock: false,
      provisioning: false,
    },
  },
  {
    key: "view_reports",
    label: "Reports Access (All Tenants)",
    description:
      "View call, disposition, and performance reports across all tenants.",
    defaultFor: {
      billing: true,
      billing_admin: true,
      noc: true,
      support: true,
      knock: true,
      provisioning: false,
    },
  },
  {
    key: "prospect_browse",
    label: "Prospect Browse & Campaign Config (All Tenants)",
    description:
      "Access prospect browse views and campaign/lead settings across tenants.",
    defaultFor: {
      billing: false,
      billing_admin: false,
      noc: true,
      support: true,
      knock: true,
      provisioning: true,
    },
  },
  {
    key: "manage_tenants",
    label: "Tenant Creation & Management",
    description: "Create new tenants and inspect tenant profiles.",
    defaultFor: {
      billing: false,
      billing_admin: false,
      noc: false,
      support: false,
      knock: false,
      provisioning: false,
    },
  },
  {
    key: "manage_licenses",
    label: "License History & Seat Allocation",
    description:
      "View license periods, validity, and seat allocations across tenants.",
    defaultFor: {
      billing: true,
      billing_admin: true,
      noc: false,
      support: false,
      knock: false,
      provisioning: true,
    },
  },
];

export function isGlobalStaffProfile(profile) {
  if (!profile?.role) return false;
  if (profile.role === "super_admin" || profile.role === "platform_ops")
    return true;
  if (GLOBAL_STAFF_ROLES.has(profile.role) && !profile.tenant_id) return true;
  return false;
}

export function resolveGranularPermissions(profile) {
  const role = profile?.role || "billing";
  const saved =
    profile?.permissions && typeof profile.permissions === "object"
      ? profile.permissions
      : {};
  const savedCaps =
    saved.capabilities && typeof saved.capabilities === "object"
      ? saved.capabilities
      : saved;

  const resolved = {};
  for (const perm of GRANULAR_PERMISSIONS) {
    if (typeof savedCaps[perm.key] === "boolean") {
      resolved[perm.key] = savedCaps[perm.key];
    } else if (profile?.role === "super_admin") {
      resolved[perm.key] = true;
    } else {
      resolved[perm.key] = Boolean(perm.defaultFor?.[role]);
    }
  }
  return resolved;
}

export function hasPermission(profile, permissionKey) {
  if (!profile?.role) return false;
  if (profile.role === "super_admin") return true;
  const perms = resolveGranularPermissions(profile);
  return Boolean(perms[permissionKey]);
}
