"use client";

import { useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { buildHierarchyOptions, normalizeTelephonyType } from "@/lib/hierarchy";

const STATUS_BADGE = {
  active: { bg: "#dcfce7", fg: "#166534", label: "Active" },
  disabled: { bg: "#fee2e2", fg: "#991b1b", label: "Disabled" },
  suspended: { bg: "#fef9c3", fg: "#854d0e", label: "Suspended" },
};

const GLOBAL_INTERNAL_ROLES = new Set([
  "billing",
  "support",
  "noc",
  "provisioning",
]);

function isTenantAdminUser(u) {
  return String(u?.role || "").toLowerCase() === "tenant_admin";
}

export default function TeamLicensesSection({
  session,
  profile,
  selectedTenantScope = "",
  teamUsers = [],
  licenseSummary = { total_seats: 0, used_seats: 0, available_seats: 0 },
  licenseHistory = [],
  onReload,
  onNotify,
}) {
  const isSuperAdmin = profile?.role === "super_admin";

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [showLicenseHistory, setShowLicenseHistory] = useState(false);
  const [userFilterTab, setUserFilterTab] = useState("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchUnlocked, setSearchUnlocked] = useState(false);
  const [unlockedPwUserIds, setUnlockedPwUserIds] = useState({});
  const [creatingUser, setCreatingUser] = useState(false);
  const [editingUserId, setEditingUserId] = useState(null);
  const [editForm, setEditForm] = useState({
    full_name: "",
    role: "agent",
    reports_to: "",
    telephony_type: "mobile",
    phone_number: "",
    status: "active",
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [resettingUserId, setResettingUserId] = useState(null);
  const [togglingUserId, setTogglingUserId] = useState(null);
  const [deletingUserId, setDeletingUserId] = useState(null);
  const [newPasswordByUser, setNewPasswordByUser] = useState({});

  const [newUserForm, setNewUserForm] = useState({
    user_id: "",
    full_name: "",
    email: "",
    password: "",
    role: "agent",
    reports_to: "",
    telephony_type: "mobile",
    phone_number: "",
  });

  // Reset search & password inputs whenever switching tabs/views so autofill doesn't linger
  useEffect(() => {
    setSearchQuery("");
    setNewPasswordByUser({});
    setUnlockedPwUserIds({});
  }, [userFilterTab, profile?.id]);

  useEffect(() => {
    if (!isSuperAdmin && GLOBAL_INTERNAL_ROLES.has(newUserForm.role)) {
      setNewUserForm((prev) => ({ ...prev, role: "agent", reports_to: "" }));
    }
  }, [isSuperAdmin, newUserForm.role]);

  // Reflect Super Admin created/internal users under Super Admin's User Configuration
  const scopedUsers = useMemo(() => {
    const list = Array.isArray(teamUsers) ? teamUsers : [];
    if (isSuperAdmin) {
      return list.filter(
        (u) =>
          u.created_by_super_admin ||
          GLOBAL_INTERNAL_ROLES.has(u.role) ||
          !u.tenant_id
      );
    }
    return list;
  }, [teamUsers, isSuperAdmin]);

  const userById = useMemo(() => {
    const map = new Map();
    for (const u of teamUsers || []) {
      map.set(String(u.id), u);
    }
    return map;
  }, [teamUsers]);

  const activeUsers = useMemo(
    () => scopedUsers.filter((u) => (u.status || "active") === "active"),
    [scopedUsers]
  );

  const disabledUsers = useMemo(
    () => scopedUsers.filter((u) => (u.status || "active") !== "active"),
    [scopedUsers]
  );

  const filteredUsers = useMemo(() => {
    const baseList = userFilterTab === "disabled" ? disabledUsers : activeUsers;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return baseList;
    return baseList.filter((u) => {
      const hay = [u.user_id, u.full_name, u.email, u.role, u.phone_number]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [userFilterTab, disabledUsers, activeUsers, searchQuery]);

  const createHierarchyOptions = useMemo(() => {
    const candidates = (teamUsers || []).filter(
      (u) => (u.status || "active") === "active"
    );
    return buildHierarchyOptions(candidates, newUserForm.role, profile, null);
  }, [teamUsers, newUserForm.role, profile]);

  const editHierarchyOptions = useMemo(() => {
    const candidates = (teamUsers || []).filter(
      (u) => (u.status || "active") === "active"
    );
    return buildHierarchyOptions(
      candidates,
      editForm.role,
      profile,
      editingUserId
    );
  }, [teamUsers, editForm.role, profile, editingUserId]);

  // Tenant Admin is not charged/counted as a paid seat; only active non-admin team users use seats
  const totalSeats = Number(licenseSummary?.total_seats || 0);
  const billableUsedSeats = useMemo(() => {
    const nonAdminActive = (teamUsers || []).filter(
      (u) => (u.status || "active") === "active" && !isTenantAdminUser(u)
    );
    if (nonAdminActive.length > 0 || (teamUsers || []).length > 0) {
      return nonAdminActive.length;
    }
    return Math.max(0, Number(licenseSummary?.used_seats || 0));
  }, [teamUsers, licenseSummary?.used_seats]);

  const availableSeats = Math.max(0, totalSeats - billableUsedSeats);
  const hasZeroLicense = !isSuperAdmin && totalSeats <= 0;
  const usagePct =
    totalSeats > 0
      ? Math.min(100, Math.round((billableUsedSeats / totalSeats) * 100))
      : 0;

  async function handleCreateUser(e) {
    e.preventDefault();
    if (!session?.access_token) return;

    if (!isSuperAdmin && GLOBAL_INTERNAL_ROLES.has(newUserForm.role)) {
      onNotify?.(
        "Only Super Admin can create billing, support, or provisioning users."
      );
      return;
    }

    if (hasZeroLicense) {
      onNotify?.(
        "You currently have 0 licenses. Please add/purchase a license in Payment first."
      );
      return;
    }

    if (!isSuperAdmin && availableSeats <= 0) {
      onNotify?.(
        "No license seats available. Increase seat capacity in Payment first."
      );
      return;
    }

    setCreatingUser(true);
    try {
      const res = await safeJsonFetch("/api/tenant/users", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          ...newUserForm,
          user_id: newUserForm.user_id.trim(),
          full_name: newUserForm.full_name.trim(),
          email: newUserForm.email.trim().toLowerCase(),
          telephony_type: normalizeTelephonyType(newUserForm.telephony_type),
          phone_number: newUserForm.phone_number.trim(),
          reports_to: newUserForm.reports_to || null,
          ...(isSuperAdmin && selectedTenantScope
            ? { tenant_id: selectedTenantScope }
            : {}),
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to create team user");
        return;
      }

      setNewUserForm({
        user_id: "",
        full_name: "",
        email: "",
        password: "",
        role: "agent",
        reports_to: "",
        telephony_type: "mobile",
        phone_number: "",
      });
      setShowCreateForm(false);
      onNotify?.(
        `User "${res.data?.user?.full_name || res.data?.user?.email}" created.`
      );
      await onReload?.();
    } finally {
      setCreatingUser(false);
    }
  }

  function startEditingUser(u) {
    setEditingUserId(u.id);
    setEditForm({
      full_name: u.full_name || "",
      role: isTenantAdminUser(u)
        ? "tenant_admin"
        : !isSuperAdmin && GLOBAL_INTERNAL_ROLES.has(u.role)
        ? "agent"
        : u.role || "agent",
      reports_to: u.reports_to || "",
      telephony_type: normalizeTelephonyType(u.telephony_type),
      phone_number: u.phone_number || "",
      status: "active",
    });
  }

  async function handleSaveEditUser(userId) {
    if (!session?.access_token) return;
    const target = userById.get(String(userId));
    const lockedTenantAdmin =
      isTenantAdminUser(target) || String(userId) === String(profile?.id);

    if (!isSuperAdmin && GLOBAL_INTERNAL_ROLES.has(editForm.role)) {
      onNotify?.(
        "Only Super Admin can assign billing, support, or provisioning roles."
      );
      return;
    }

    setSavingEdit(true);
    try {
      const res = await safeJsonFetch("/api/tenant/users", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: userId,
          full_name: editForm.full_name.trim(),
          role: lockedTenantAdmin ? "tenant_admin" : editForm.role,
          reports_to: editForm.reports_to || null,
          telephony_type: normalizeTelephonyType(editForm.telephony_type),
          phone_number: editForm.phone_number.trim(),
          status: lockedTenantAdmin ? "active" : editForm.status,
          ...(isSuperAdmin && selectedTenantScope
            ? { tenant_id: selectedTenantScope }
            : {}),
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to update user");
        return;
      }

      setEditingUserId(null);
      onNotify?.("Team user updated.");
      await onReload?.();
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleUserStatus(u) {
    if (!session?.access_token) return;

    // Prevent Tenant Admin from disabling themselves or another tenant_admin
    if (isTenantAdminUser(u) || String(u.id) === String(profile?.id)) {
      onNotify?.("Tenant Admin account cannot be disabled.");
      return;
    }

    const nextStatus =
      (u.status || "active") === "active" ? "disabled" : "active";
    if (!isSuperAdmin && nextStatus === "active" && availableSeats <= 0) {
      onNotify?.("No available license seats to re-enable this user.");
      return;
    }

    setTogglingUserId(u.id);
    try {
      const res = await safeJsonFetch("/api/tenant/users", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: u.id,
          status: nextStatus,
          ...(isSuperAdmin && selectedTenantScope
            ? { tenant_id: selectedTenantScope }
            : {}),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to change user status");
        return;
      }
      onNotify?.(
        `User ${u.full_name || u.email} ${
          nextStatus === "disabled" ? "disabled" : "enabled"
        }.`
      );
      await onReload?.();
    } finally {
      setTogglingUserId(null);
    }
  }

  async function handleResetPassword(u) {
    if (!session?.access_token) return;
    const nextPassword = String(newPasswordByUser[u.id] || "");
    if (nextPassword.length < 6) {
      onNotify?.(
        "Type a new password (at least 6 characters) first before clicking Reset PW."
      );
      return;
    }
    setResettingUserId(u.id);
    try {
      const res = await safeJsonFetch("/api/tenant/users", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: u.id,
          new_password: nextPassword,
          ...(isSuperAdmin && selectedTenantScope
            ? { tenant_id: selectedTenantScope }
            : {}),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to reset password");
        return;
      }
      setNewPasswordByUser((prev) => ({ ...prev, [u.id]: "" }));
      setUnlockedPwUserIds((prev) => ({ ...prev, [u.id]: false }));
      onNotify?.(`Password reset for ${u.full_name || u.email}.`);
    } finally {
      setResettingUserId(null);
    }
  }

  async function handleDeleteUser(u) {
    if (!session?.access_token) return;
    if (isTenantAdminUser(u) || String(u.id) === String(profile?.id)) {
      onNotify?.("Tenant Admin account cannot be deleted here.");
      return;
    }
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Permanently delete user "${u.full_name || u.email}"?`
      )
    ) {
      return;
    }
    setDeletingUserId(u.id);
    try {
      const qs =
        isSuperAdmin && selectedTenantScope
          ? `?id=${encodeURIComponent(u.id)}&tenant_id=${encodeURIComponent(
              selectedTenantScope
            )}`
          : `?id=${encodeURIComponent(u.id)}`;
      const res = await safeJsonFetch(`/api/tenant/users${qs}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to delete user");
        return;
      }
      onNotify?.(`Deleted user ${u.full_name || u.email}.`);
      await onReload?.();
    } finally {
      setDeletingUserId(null);
    }
  }

  return (
    <section style={{ display: "grid", gap: 16 }}>
      {/* Seat Capacity & Actions Bar */}
      <div
        style={{
          padding: "16px 20px",
          borderRadius: 12,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          display: "grid",
          gap: 12,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <h3 style={{ margin: 0, fontSize: 17 }}>Team &amp; Licenses</h3>
            <span
              style={{
                padding: "4px 10px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                background: isSuperAdmin
                  ? "#eff6ff"
                  : availableSeats > 0
                  ? "#dcfce7"
                  : "#fee2e2",
                color: isSuperAdmin
                  ? "#1d4ed8"
                  : availableSeats > 0
                  ? "#166534"
                  : "#991b1b",
              }}
            >
              {isSuperAdmin
                ? "Unlimited (No License Restriction)"
                : `${availableSeats} available of ${totalSeats} team licenses (Tenant Admin free)`}
            </span>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              disabled={hasZeroLicense}
              onClick={() => setShowCreateForm((v) => !v)}
              style={{
                padding: "8px 14px",
                borderRadius: 8,
                border: "1px solid #1d4ed8",
                background: hasZeroLicense
                  ? "#94a3b8"
                  : showCreateForm
                  ? "#1e40af"
                  : "#2563eb",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 13,
                cursor: hasZeroLicense ? "not-allowed" : "pointer",
              }}
            >
              {showCreateForm ? "Close User Form" : "+ Add User"}
            </button>

            <button
              type="button"
              onClick={() => setShowLicenseHistory((v) => !v)}
              style={{
                padding: "8px 14px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                color: "#0f172a",
                fontWeight: 700,
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              {showLicenseHistory ? "Hide License History" : "License History"}
            </button>
          </div>
        </div>

        {hasZeroLicense && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: "#fef2f2",
              border: "1px solid #fecaca",
              color: "#991b1b",
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            0 licenses active: only Tenant Admin is available. Please go to the{" "}
            <strong>Payment</strong> tab to add a license.
          </div>
        )}

        {!isSuperAdmin && (
          <div
            style={{
              height: 8,
              borderRadius: 999,
              background: "#e2e8f0",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${usagePct}%`,
                height: "100%",
                background: usagePct >= 100 ? "#dc2626" : "#2563eb",
                transition: "width 0.2s ease",
              }}
            />
          </div>
        )}

        {showLicenseHistory && (
          <div
            style={{
              marginTop: 4,
              padding: 12,
              borderRadius: 8,
              background: "#f8fafc",
              border: "1px solid #e2e8f0",
              display: "grid",
              gap: 8,
              fontSize: 12,
            }}
          >
            <strong>Recent License Periods ({licenseHistory.length})</strong>
            {licenseHistory.length === 0 ? (
              <span style={{ color: "#64748b" }}>
                No license periods recorded yet.
              </span>
            ) : (
              licenseHistory.map((lp, i) => (
                <div
                  key={lp.id || i}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                    paddingBottom: 6,
                    borderBottom: "1px solid #e2e8f0",
                  }}
                >
                  <span>
                    <strong>+{lp.seat_count ?? lp.seats_added ?? 0} seats</strong>{" "}
                    — {lp.reason || "License allocation"}
                  </span>
                  <span style={{ color: "#475569" }}>
                    {lp.starts_at
                      ? new Date(lp.starts_at).toLocaleDateString()
                      : "—"}{" "}
                    →{" "}
                    {lp.ends_at
                      ? new Date(lp.ends_at).toLocaleDateString()
                      : "—"}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Create Team Member Form */}
      {showCreateForm && !hasZeroLicense && (
        <form
          onSubmit={handleCreateUser}
          style={{
            padding: 20,
            borderRadius: 12,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            display: "grid",
            gap: 14,
          }}
        >
          <h4 style={{ margin: 0, fontSize: 15 }}>
            Create Team Member (RBAC &amp; Telephony)
          </h4>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 12,
            }}
          >
            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              User ID *
              <input
                type="text"
                placeholder="e.g. tl_rahul or sv1"
                value={newUserForm.user_id}
                onChange={(e) =>
                  setNewUserForm((f) => ({ ...f, user_id: e.target.value }))
                }
                required
                style={{
                  padding: "7px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              Full Name *
              <input
                type="text"
                placeholder="Full name"
                value={newUserForm.full_name}
                onChange={(e) =>
                  setNewUserForm((f) => ({ ...f, full_name: e.target.value }))
                }
                required
                style={{
                  padding: "7px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              Email (Gmail / Official allowed) *
              <input
                type="email"
                placeholder="user@gmail.com or company"
                value={newUserForm.email}
                onChange={(e) =>
                  setNewUserForm((f) => ({ ...f, email: e.target.value }))
                }
                required
                style={{
                  padding: "7px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              Password *
              <input
                type="password"
                autoComplete="new-password"
                placeholder="Min 6 chars"
                value={newUserForm.password}
                onChange={(e) =>
                  setNewUserForm((f) => ({ ...f, password: e.target.value }))
                }
                minLength={6}
                required
                style={{
                  padding: "7px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              Role *
              <select
                value={newUserForm.role}
                onChange={(e) =>
                  setNewUserForm((f) => ({
                    ...f,
                    role: e.target.value,
                    reports_to: "",
                  }))
                }
                style={{
                  padding: "7px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#fff",
                }}
              >
                <option value="agent">agent</option>
                <option value="team_leader">team_leader</option>
                <option value="supervisor">supervisor</option>
                {isSuperAdmin && (
                  <>
                    <option value="billing">billing</option>
                    <option value="noc">noc (NOC (Support Team))</option>
                    <option value="provisioning">provisioning</option>
                  </>
                )}
              </select>
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              Reports To
              <select
                value={newUserForm.reports_to}
                onChange={(e) =>
                  setNewUserForm((f) => ({ ...f, reports_to: e.target.value }))
                }
                style={{
                  padding: "7px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#fff",
                }}
              >
                {createHierarchyOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              Telephony Option *
              <select
                value={newUserForm.telephony_type}
                onChange={(e) =>
                  setNewUserForm((f) => ({
                    ...f,
                    telephony_type: e.target.value,
                  }))
                }
                style={{
                  padding: "7px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#fff",
                }}
              >
                <option value="mobile">mobile (Phone optional)</option>
                <option value="simple2call">simple2call (Phone required)</option>
              </select>
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              Phone Number{" "}
              {newUserForm.telephony_type === "simple2call"
                ? "*"
                : "(Optional)"}
              <input
                type="text"
                placeholder="e.g. 9822334455"
                value={newUserForm.phone_number}
                onChange={(e) =>
                  setNewUserForm((f) => ({
                    ...f,
                    phone_number: e.target.value,
                  }))
                }
                required={newUserForm.telephony_type === "simple2call"}
                style={{
                  padding: "7px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>
          </div>

          <div>
            <button
              type="submit"
              disabled={creatingUser || (!isSuperAdmin && availableSeats <= 0)}
              style={{
                padding: "9px 16px",
                borderRadius: 7,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {creatingUser ? "Creating..." : "Create User"}
            </button>
          </div>
        </form>
      )}

      {/* Users Table */}
      <div
        style={{
          padding: 20,
          borderRadius: 12,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          display: "grid",
          gap: 14,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={() => setUserFilterTab("active")}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border:
                  userFilterTab === "active"
                    ? "1px solid #0f172a"
                    : "1px solid #cbd5e1",
                background: userFilterTab === "active" ? "#0f172a" : "#f8fafc",
                color: userFilterTab === "active" ? "#ffffff" : "#334155",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Active Users ({activeUsers.length})
            </button>
            <button
              type="button"
              onClick={() => setUserFilterTab("disabled")}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border:
                  userFilterTab === "disabled"
                    ? "1px solid #0f172a"
                    : "1px solid #cbd5e1",
                background:
                  userFilterTab === "disabled" ? "#0f172a" : "#f8fafc",
                color: userFilterTab === "disabled" ? "#ffffff" : "#334155",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Disabled Users ({disabledUsers.length})
            </button>
          </div>

          <input
            type="search"
            name="directory_filter_input"
            autoComplete="off"
            readOnly={!searchUnlocked}
            onFocus={() => setSearchUnlocked(true)}
            placeholder="Search by name, user ID, email, role..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              fontSize: 12,
              minWidth: 230,
            }}
          />
        </div>

        <div style={{ overflowX: "auto" }}>
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: 13,
            }}
          >
            <thead>
              <tr
                style={{
                  borderBottom: "1px solid #e2e8f0",
                  textAlign: "left",
                }}
              >
                <th style={{ padding: "8px 10px" }}>User ID</th>
                <th style={{ padding: "8px 10px" }}>Name</th>
                <th style={{ padding: "8px 10px" }}>Email</th>
                <th style={{ padding: "8px 10px" }}>Role</th>
                <th style={{ padding: "8px 10px" }}>Reports To</th>
                <th style={{ padding: "8px 10px" }}>Telephony &amp; Phone</th>
                <th style={{ padding: "8px 10px" }}>Status</th>
                <th style={{ padding: "8px 10px" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ padding: 14, color: "#64748b" }}>
                    No users found in this view.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isEditing = editingUserId === u.id;
                  const protectedAdmin =
                    isTenantAdminUser(u) || String(u.id) === String(profile?.id);
                  const manager = u.reports_to
                    ? userById.get(String(u.reports_to))
                    : null;
                  const badge =
                    STATUS_BADGE[u.status || "active"] || STATUS_BADGE.active;

                  return (
                    <tr
                      key={u.id}
                      style={{
                        borderBottom: "1px solid #f1f5f9",
                        verticalAlign: "top",
                      }}
                    >
                      <td
                        style={{
                          padding: "8px 10px",
                          fontFamily: "monospace",
                          fontSize: 12,
                        }}
                      >
                        {u.user_id || "—"}
                      </td>

                      <td style={{ padding: "8px 10px", fontWeight: 600 }}>
                        {isEditing ? (
                          <input
                            type="text"
                            value={editForm.full_name}
                            onChange={(e) =>
                              setEditForm((f) => ({
                                ...f,
                                full_name: e.target.value,
                              }))
                            }
                            style={{
                              padding: "4px 6px",
                              borderRadius: 5,
                              border: "1px solid #cbd5e1",
                              fontSize: 12,
                            }}
                          />
                        ) : (
                          u.full_name || "—"
                        )}
                      </td>

                      <td style={{ padding: "8px 10px", fontSize: 12 }}>
                        {u.email}
                      </td>

                      <td style={{ padding: "8px 10px" }}>
                        {isEditing && !protectedAdmin ? (
                          <select
                            value={editForm.role}
                            onChange={(e) =>
                              setEditForm((f) => ({
                                ...f,
                                role: e.target.value,
                                reports_to: "",
                              }))
                            }
                            style={{
                              padding: "4px 6px",
                              borderRadius: 5,
                              border: "1px solid #cbd5e1",
                              fontSize: 12,
                              background: "#fff",
                            }}
                          >
                            <option value="agent">agent</option>
                            <option value="team_leader">team_leader</option>
                            <option value="supervisor">supervisor</option>
                            {isSuperAdmin && (
                              <>
                                <option value="billing">billing</option>
                                <option value="noc">
                                  noc (NOC (Support Team))
                                </option>
                                <option value="provisioning">
                                  provisioning
                                </option>
                              </>
                            )}
                          </select>
                        ) : (
                          <span
                            style={{
                              padding: "2px 8px",
                              borderRadius: 999,
                              background: "#f1f5f9",
                              fontSize: 11,
                              fontWeight: 700,
                            }}
                          >
                            {u.role === "noc" ? "NOC (Support Team)" : u.role}
                          </span>
                        )}
                      </td>

                      <td style={{ padding: "8px 10px", fontSize: 12 }}>
                        {isEditing ? (
                          <select
                            value={editForm.reports_to}
                            onChange={(e) =>
                              setEditForm((f) => ({
                                ...f,
                                reports_to: e.target.value,
                              }))
                            }
                            style={{
                              padding: "4px 6px",
                              borderRadius: 5,
                              border: "1px solid #cbd5e1",
                              fontSize: 12,
                              background: "#fff",
                            }}
                          >
                            {editHierarchyOptions.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : manager ? (
                          manager.full_name || manager.email
                        ) : (
                          "Direct / Top"
                        )}
                      </td>

                      <td style={{ padding: "8px 10px", fontSize: 12 }}>
                        {isEditing ? (
                          <div style={{ display: "grid", gap: 4 }}>
                            <select
                              value={editForm.telephony_type}
                              onChange={(e) =>
                                setEditForm((f) => ({
                                  ...f,
                                  telephony_type: e.target.value,
                                }))
                              }
                              style={{
                                padding: "3px 6px",
                                borderRadius: 5,
                                border: "1px solid #cbd5e1",
                                fontSize: 11,
                              }}
                            >
                              <option value="mobile">mobile</option>
                              <option value="simple2call">simple2call</option>
                            </select>
                            <input
                              type="text"
                              value={editForm.phone_number}
                              onChange={(e) =>
                                setEditForm((f) => ({
                                  ...f,
                                  phone_number: e.target.value,
                                }))
                              }
                              placeholder="Phone"
                              style={{
                                padding: "3px 6px",
                                borderRadius: 5,
                                border: "1px solid #cbd5e1",
                                fontSize: 11,
                              }}
                            />
                          </div>
                        ) : (
                          <>
                            <strong>
                              {normalizeTelephonyType(
                                u.telephony_type
                              ).toUpperCase()}
                            </strong>
                            {u.phone_number ? ` · ${u.phone_number}` : ""}
                          </>
                        )}
                      </td>

                      <td style={{ padding: "8px 10px" }}>
                        <span
                          style={{
                            padding: "2px 8px",
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 700,
                            background: badge.bg,
                            color: badge.fg,
                          }}
                        >
                          {badge.label}
                        </span>
                      </td>

                      <td style={{ padding: "8px 10px" }}>
                        <div style={{ display: "grid", gap: 6 }}>
                          <div
                            style={{ display: "flex", gap: 4, flexWrap: "wrap" }}
                          >
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  disabled={savingEdit}
                                  onClick={() => handleSaveEditUser(u.id)}
                                  style={{
                                    padding: "4px 8px",
                                    borderRadius: 5,
                                    border: "1px solid #15803d",
                                    background: "#16a34a",
                                    color: "#fff",
                                    fontSize: 11,
                                    fontWeight: 700,
                                    cursor: "pointer",
                                  }}
                                >
                                  {savingEdit ? "Saving..." : "Save"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingUserId(null)}
                                  style={{
                                    padding: "4px 8px",
                                    borderRadius: 5,
                                    border: "1px solid #cbd5e1",
                                    background: "#fff",
                                    fontSize: 11,
                                    cursor: "pointer",
                                  }}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startEditingUser(u)}
                                  style={{
                                    padding: "4px 8px",
                                    borderRadius: 5,
                                    border: "1px solid #cbd5e1",
                                    background: "#f8fafc",
                                    fontSize: 11,
                                    fontWeight: 600,
                                    cursor: "pointer",
                                  }}
                                >
                                  Edit
                                </button>

                                {!protectedAdmin && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={togglingUserId === u.id}
                                      onClick={() => handleToggleUserStatus(u)}
                                      style={{
                                        padding: "4px 8px",
                                        borderRadius: 5,
                                        border: "1px solid #cbd5e1",
                                        background: "#fff",
                                        fontSize: 11,
                                        fontWeight: 600,
                                        cursor: "pointer",
                                      }}
                                    >
                                      {togglingUserId === u.id
                                        ? "..."
                                        : (u.status || "active") === "active"
                                        ? "Disable"
                                        : "Enable"}
                                    </button>

                                    <button
                                      type="button"
                                      disabled={deletingUserId === u.id}
                                      onClick={() => handleDeleteUser(u)}
                                      style={{
                                        padding: "4px 8px",
                                        borderRadius: 5,
                                        border: "1px solid #fecaca",
                                        background: "#fef2f2",
                                        color: "#b91c1c",
                                        fontSize: 11,
                                        fontWeight: 600,
                                        cursor: "pointer",
                                      }}
                                    >
                                      {deletingUserId === u.id
                                        ? "..."
                                        : "Delete"}
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                          </div>

                          <div
                            style={{
                              display: "flex",
                              gap: 4,
                              alignItems: "center",
                            }}
                          >
                            <input
                              type="password"
                              name={`pw_reset_${u.id}`}
                              autoComplete="new-password"
                              readOnly={!unlockedPwUserIds[u.id]}
                              onFocus={() =>
                                setUnlockedPwUserIds((prev) => ({
                                  ...prev,
                                  [u.id]: true,
                                }))
                              }
                              placeholder="New password"
                              value={newPasswordByUser[u.id] || ""}
                              onChange={(e) =>
                                setNewPasswordByUser((prev) => ({
                                  ...prev,
                                  [u.id]: e.target.value,
                                }))
                              }
                              style={{
                                padding: "3px 6px",
                                borderRadius: 5,
                                border: "1px solid #cbd5e1",
                                fontSize: 11,
                                width: 105,
                              }}
                            />
                            <button
                              type="button"
                              disabled={resettingUserId === u.id}
                              onClick={() => handleResetPassword(u)}
                              style={{
                                padding: "3px 7px",
                                borderRadius: 5,
                                border: "1px solid #93c5fd",
                                background: "#eff6ff",
                                color: "#1d4ed8",
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: "pointer",
                              }}
                            >
                              {resettingUserId === u.id ? "..." : "Reset PW"}
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
