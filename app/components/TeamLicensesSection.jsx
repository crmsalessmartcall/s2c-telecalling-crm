"use client";

import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { safeJsonFetch } from "@/lib/crmHelpers";
import {
  normalizeTelephonyType,
  validateTelephonyAndPhone,
} from "@/lib/hierarchy";

function pickFirst(obj, keys = []) {
  if (!obj || typeof obj !== "object") return undefined;
  for (const key of keys) {
    const val = obj[key];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      return val;
    }
  }
  return undefined;
}

function formatSeatsValue(row) {
  const raw = pickFirst(row, [
    "seats",
    "seats_delta",
    "seatsDelta",
    "seat_count",
    "seatCount",
    "added_seats",
    "addedSeats",
    "delta",
  ]);
  if (raw === undefined) return "—";
  const str = String(raw).trim();
  if (str.startsWith("+") || str.startsWith("-")) return str;
  const num = Number(str);
  if (!Number.isNaN(num) && num > 0) return `+${num}`;
  return str;
}

function formatDateValue(raw) {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString();
}

function resolveLicenseLabel(row) {
  const explicit = pickFirst(row, [
    "label",
    "license_label",
    "licenseLabel",
    "badge",
    "status",
  ]);
  if (explicit !== undefined) return String(explicit);

  if (row?.is_active === true || row?.active === true) return "Active Now";
  if (row?.is_active === false || row?.active === false) return "Expired";

  const endRaw = pickFirst(row, [
    "end_date",
    "endDate",
    "ends_at",
    "endsAt",
    "expires_at",
    "expiresAt",
  ]);
  if (endRaw) {
    const endMs = new Date(endRaw).getTime();
    if (!Number.isNaN(endMs)) {
      return endMs >= Date.now() ? "Active Now" : "Expired";
    }
  }

  return "—";
}

function getAllowedManagers(teamUsers, role, excludeId = null) {
  const activePool = (teamUsers || []).filter(
    (u) => u.is_active !== false && (!excludeId || String(u.id) !== String(excludeId))
  );
  if (role === "agent") {
    return activePool.filter((u) =>
      ["tenant_admin", "admin", "supervisor", "team_leader"].includes(u.role)
    );
  }
  if (role === "team_leader") {
    return activePool.filter((u) =>
      ["tenant_admin", "admin", "supervisor"].includes(u.role)
    );
  }
  if (role === "supervisor") {
    return activePool.filter((u) =>
      ["tenant_admin", "admin", "supervisor"].includes(u.role)
    );
  }
  return activePool;
}

export default function TeamLicensesSection({
  session,
  profile,
  selectedTenantScope,
  teamUsers = [],
  licenseSummary = null,
  licenseHistory = [],
  onReload,
  onNotify,
  onUpdateUser,
  onResetPassword,
  onToggleUserActive,
  onDeleteUser,
}) {
  const [statusTab, setStatusTab] = useState("active");
  const [showLicenseHistory, setShowLicenseHistory] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);

  const [newUserForm, setNewUserForm] = useState({
    user_id: "",
    full_name: "",
    email: "",
    password: "",
    role: "agent",
    reports_to: profile?.id || "",
    telephony_type: "mobile",
    phone_number: "",
  });
  const [creatingUser, setCreatingUser] = useState(false);

  const [editingUserId, setEditingUserId] = useState(null);
  const [editForm, setEditForm] = useState({
    full_name: "",
    user_id: "",
    email: "",
    role: "agent",
    reports_to: "",
    telephony_type: "mobile",
    phone_number: "",
    password: "",
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [busyUserKey, setBusyUserKey] = useState(null);

  const userById = useMemo(() => {
    const map = new Map();
    for (const u of teamUsers || []) {
      if (u?.id) map.set(String(u.id), u);
    }
    return map;
  }, [teamUsers]);

  const activeUsers = useMemo(
    () => (teamUsers || []).filter((u) => u.is_active !== false),
    [teamUsers]
  );

  const disabledUsers = useMemo(
    () => (teamUsers || []).filter((u) => u.is_active === false),
    [teamUsers]
  );

  const visibleUsers = statusTab === "disabled" ? disabledUsers : activeUsers;

  const seatStats = useMemo(() => {
    const activeCount = activeUsers.length;
    const totalLicenses =
      Number(licenseSummary?.total_seats ?? licenseSummary?.totalLicenses ?? 0) ||
      Math.max(activeCount + 1, 4);
    const availableLicenses =
      licenseSummary?.available_seats !== undefined
        ? Number(licenseSummary.available_seats)
        : Math.max(0, totalLicenses - activeCount);
    const utilizationPct =
      totalLicenses > 0 ? Math.min(100, Math.round((activeCount / totalLicenses) * 100)) : 0;

    return {
      activeCount,
      totalLicenses,
      availableLicenses,
      utilizationPct,
    };
  }, [activeUsers.length, licenseSummary]);

  const newUserManagers = useMemo(
    () => getAllowedManagers(teamUsers, newUserForm.role, null),
    [teamUsers, newUserForm.role]
  );

  const editUserManagers = useMemo(
    () => getAllowedManagers(teamUsers, editForm.role, editingUserId),
    [teamUsers, editForm.role, editingUserId]
  );

  async function handleCreateUser(e) {
    e.preventDefault();
    const telCheck = validateTelephonyAndPhone(
      newUserForm.telephony_type,
      newUserForm.phone_number
    );
    if (!telCheck.valid) {
      onNotify?.(telCheck.error);
      return;
    }

    setCreatingUser(true);
    try {
      const res = await safeJsonFetch("/api/tenant/users", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {}),
        },
        body: JSON.stringify({
          user_id: newUserForm.user_id.trim(),
          full_name: newUserForm.full_name.trim(),
          email: newUserForm.email.trim().toLowerCase(),
          password: newUserForm.password,
          role: newUserForm.role,
          reports_to: newUserForm.reports_to || null,
          telephony_type: telCheck.telephony_type,
          phone_number: telCheck.phone_number,
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to create team member.");
        return;
      }

      setNewUserForm({
        user_id: "",
        full_name: "",
        email: "",
        password: "",
        role: "agent",
        reports_to: profile?.id || "",
        telephony_type: "mobile",
        phone_number: "",
      });
      setShowAddForm(false);
      onNotify?.(`Created user "${res.data?.user?.full_name || newUserForm.full_name}".`);
      await onReload?.();
    } finally {
      setCreatingUser(false);
    }
  }

  function startEditing(user) {
    setEditingUserId(user.id);
    setEditForm({
      full_name: user.full_name || "",
      user_id: user.user_id || "",
      email: user.email || "",
      role: user.role || "agent",
      reports_to: user.reports_to || "",
      telephony_type: normalizeTelephonyType(user.telephony_type),
      phone_number: user.phone_number || "",
      password: "",
    });
  }

  function cancelEditing() {
    setEditingUserId(null);
  }

  async function patchUserViaApi(user, fieldsToUpdate) {
    if (session?.access_token) {
      const res = await safeJsonFetch("/api/tenant/users", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: user.id,
          user_id_pk: user.id,
          ...fieldsToUpdate,
          ...(profile?.role === "super_admin" && selectedTenantScope
            ? { tenant_id: selectedTenantScope }
            : {}),
        }),
      });
      if (res.ok) return { ok: true };
      return { ok: false, error: res.data?.error || "Failed to update user." };
    }

    if (!supabase) {
      return { ok: false, error: "Supabase client not initialized." };
    }

    const { error } = await supabase
      .from("profiles")
      .update(fieldsToUpdate)
      .eq("id", user.id);

    if (error) return { ok: false, error: error.message };
    return { ok: true };
  }

  async function handleSaveEdit(e, user) {
    e.preventDefault();
    if (!user?.id) return;

    const telCheck = validateTelephonyAndPhone(
      editForm.telephony_type,
      editForm.phone_number
    );
    if (!telCheck.valid) {
      onNotify?.(telCheck.error);
      return;
    }

    if (editForm.password && editForm.password.length < 6) {
      onNotify?.("Password must be at least 6 characters.");
      return;
    }

    setSavingEdit(true);
    try {
      const payload = {
        full_name: editForm.full_name.trim(),
        user_id: editForm.user_id.trim(),
        email: editForm.email.trim().toLowerCase(),
        role: editForm.role,
        reports_to: editForm.reports_to || null,
        telephony_type: telCheck.telephony_type,
        phone_number: telCheck.phone_number,
        ...(editForm.password ? { password: editForm.password } : {}),
      };

      if (onUpdateUser) {
        await onUpdateUser(user, { user_id_pk: user.id, ...payload });
      } else {
        const result = await patchUserViaApi(user, payload);
        if (!result.ok) {
          onNotify?.(result.error || "Failed to update user details.");
          return;
        }
      }

      setEditingUserId(null);
      onNotify?.(`Updated "${payload.full_name || payload.email}" (${payload.user_id || "—"}).`);
      await onReload?.();
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleActive(user, nextActive) {
    if (!user?.id) return;
    const actionKey = `${user.id}:${nextActive ? "enable" : "disable"}`;
    setBusyUserKey(actionKey);
    try {
      if (onToggleUserActive) {
        await onToggleUserActive(user, nextActive);
      } else {
        const result = await patchUserViaApi(user, { is_active: nextActive });
        if (!result.ok) {
          onNotify?.(result.error || "Failed to update user status.");
          return;
        }
      }

      if (!nextActive) {
        setStatusTab("disabled");
        onNotify?.(`Disabled "${user.full_name || user.email}". Switched to Disabled Users.`);
      } else {
        setStatusTab("active");
        onNotify?.(`Re-enabled "${user.full_name || user.email}". Switched to Active Users.`);
      }
      await onReload?.();
    } finally {
      setBusyUserKey(null);
    }
  }

  async function handlePasswordReset(user) {
    if (!user?.id) return;
    const actionKey = `${user.id}:reset`;
    setBusyUserKey(actionKey);
    try {
      if (onResetPassword) {
        await onResetPassword(user);
      } else if (user.email) {
        const { error } = await supabase.auth.resetPasswordForEmail(user.email);
        if (error) {
          onNotify?.(error.message);
          return;
        }
      }
      onNotify?.(`Password reset sent for ${user.email || user.full_name}.`);
    } finally {
      setBusyUserKey(null);
    }
  }

  async function handleDelete(user) {
    if (!user?.id) return;
    const actionKey = `${user.id}:delete`;
    setBusyUserKey(actionKey);
    try {
      if (onDeleteUser) {
        await onDeleteUser(user);
      } else if (session?.access_token) {
        const res = await safeJsonFetch("/api/tenant/users", {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ id: user.id }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to delete user.");
          return;
        }
      }
      onNotify?.(`Deleted user "${user.full_name || user.email}".`);
      await onReload?.();
    } finally {
      setBusyUserKey(null);
    }
  }

  const isNearCapacity = seatStats.availableLicenses === 0;

  return (
    <section style={{ display: "grid", gap: 16 }}>
      {/* Top License Availability Header + Add User + History Toggle */}
      <div
        style={{
          padding: "14px 16px",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 14,
        }}
      >
        <div style={{ display: "grid", gap: 6, minWidth: 240 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>Team &amp; Licenses</h3>
            <span
              style={{
                padding: "4px 10px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                background: isNearCapacity ? "#fef2f2" : "#eff6ff",
                color: isNearCapacity ? "#991b1b" : "#1d4ed8",
                border: `1px solid ${isNearCapacity ? "#fecaca" : "#bfdbfe"}`,
              }}
            >
              {seatStats.availableLicenses} available of {seatStats.totalLicenses} licenses
            </span>
          </div>

          <div
            aria-hidden="true"
            style={{
              width: "100%",
              maxWidth: 280,
              height: 6,
              borderRadius: 999,
              background: "#e2e8f0",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${seatStats.utilizationPct}%`,
                height: "100%",
                background: isNearCapacity ? "#dc2626" : "#2563eb",
                transition: "width 160ms ease",
              }}
            />
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            style={{
              padding: "7px 13px",
              borderRadius: 7,
              border: "1px solid #1d4ed8",
              background: showAddForm ? "#1e40af" : "#2563eb",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {showAddForm ? "Close User Form" : "+ Add Team Member"}
          </button>

          <button
            type="button"
            onClick={() => setShowLicenseHistory((prev) => !prev)}
            style={{
              padding: "7px 12px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: showLicenseHistory ? "#eef2ff" : "#f8fafc",
              color: "#0f172a",
              fontWeight: 600,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {showLicenseHistory ? "Hide License History" : "License History"}
          </button>
        </div>
      </div>

      {/* Add User Form with Hierarchy & Telephony */}
      {showAddForm && (
        <form
          onSubmit={handleCreateUser}
          style={{
            padding: 16,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#f8fafc",
            display: "grid",
            gap: 12,
          }}
        >
          <h4 style={{ margin: 0, fontSize: 14 }}>Create Team Member (RBAC &amp; Telephony)</h4>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              User ID *
              <input
                type="text"
                placeholder="e.g. tl_rahul or sv1"
                value={newUserForm.user_id}
                onChange={(e) => setNewUserForm((f) => ({ ...f, user_id: e.target.value }))}
                required
                style={{ padding: "7px 9px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Full Name *
              <input
                type="text"
                placeholder="Full name"
                value={newUserForm.full_name}
                onChange={(e) => setNewUserForm((f) => ({ ...f, full_name: e.target.value }))}
                required
                style={{ padding: "7px 9px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Email (Gmail / Official allowed) *
              <input
                type="email"
                placeholder="user@gmail.com or company.com"
                value={newUserForm.email}
                onChange={(e) => setNewUserForm((f) => ({ ...f, email: e.target.value }))}
                required
                style={{ padding: "7px 9px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Password *
              <input
                type="password"
                placeholder="Min 6 chars"
                value={newUserForm.password}
                onChange={(e) => setNewUserForm((f) => ({ ...f, password: e.target.value }))}
                minLength={6}
                required
                style={{ padding: "7px 9px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Role *
              <select
                value={newUserForm.role}
                onChange={(e) => setNewUserForm((f) => ({ ...f, role: e.target.value }))}
                style={{ padding: "7px 9px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
              >
                <option value="agent">agent</option>
                <option value="team_leader">team_leader</option>
                <option value="supervisor">supervisor</option>
              </select>
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Reports To
              <select
                value={newUserForm.reports_to}
                onChange={(e) => setNewUserForm((f) => ({ ...f, reports_to: e.target.value }))}
                style={{ padding: "7px 9px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
              >
                <option value="">Tenant Admin (Direct)</option>
                {newUserManagers.map((mgr) => (
                  <option key={mgr.id} value={mgr.id}>
                    {mgr.full_name || mgr.email} ({mgr.user_id || mgr.role}) — {mgr.role}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Telephony Option *
              <select
                value={newUserForm.telephony_type}
                onChange={(e) =>
                  setNewUserForm((f) => ({ ...f, telephony_type: e.target.value }))
                }
                style={{ padding: "7px 9px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
              >
                <option value="mobile">mobile (Phone optional)</option>
                <option value="simple2call">simple2call (Phone mandatory)</option>
              </select>
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Phone Number{" "}
              {newUserForm.telephony_type === "simple2call" ? (
                <span style={{ color: "#b91c1c" }}>*</span>
              ) : (
                <span style={{ color: "#64748b", fontWeight: 400 }}>(Optional)</span>
              )}
              <input
                type="tel"
                placeholder="e.g. 9822334455"
                value={newUserForm.phone_number}
                onChange={(e) => setNewUserForm((f) => ({ ...f, phone_number: e.target.value }))}
                required={newUserForm.telephony_type === "simple2call"}
                style={{ padding: "7px 9px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
              />
            </label>
          </div>

          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="submit"
              disabled={creatingUser}
              style={{
                padding: "7px 14px",
                borderRadius: 6,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {creatingUser ? "Creating..." : "Create User"}
            </button>
          </div>
        </form>
      )}

      {/* Collapsible Tenant License History */}
      {showLicenseHistory && (
        <div
          style={{
            padding: 16,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#ffffff",
            display: "grid",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h4 style={{ margin: 0, fontSize: 14 }}>Your Tenant License History</h4>
            <span style={{ fontSize: 12, color: "#64748b" }}>
              {(licenseHistory || []).length} record(s)
            </span>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table
              border="1"
              cellPadding="8"
              style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
            >
              <thead>
                <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                  <th>Seats</th>
                  <th>License Label</th>
                  <th>Start Date</th>
                  <th>End Date</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {(licenseHistory || []).map((row, idx) => {
                  const seatsDisplay = formatSeatsValue(row);
                  const labelDisplay = resolveLicenseLabel(row);
                  const startRaw = pickFirst(row, [
                    "start_date",
                    "startDate",
                    "starts_at",
                    "startsAt",
                    "created_at",
                    "createdAt",
                  ]);
                  const endRaw = pickFirst(row, [
                    "end_date",
                    "endDate",
                    "ends_at",
                    "endsAt",
                    "expires_at",
                    "expiresAt",
                  ]);
                  const reasonDisplay =
                    pickFirst(row, ["reason", "note", "notes", "description"]) ?? "—";

                  return (
                    <tr key={row.id || idx}>
                      <td><strong>{seatsDisplay}</strong></td>
                      <td>{labelDisplay}</td>
                      <td>{formatDateValue(startRaw)}</td>
                      <td>{formatDateValue(endRaw)}</td>
                      <td>{String(reasonDisplay)}</td>
                    </tr>
                  );
                })}
                {(licenseHistory || []).length === 0 && (
                  <tr>
                    <td colSpan="5" style={{ color: "#64748b" }}>
                      No license history records found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* User Directory: Active vs. Disabled Tabs */}
      <div
        style={{
          padding: 16,
          border: "1px solid #cbd5e1",
          borderRadius: 10,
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
            gap: 12,
          }}
        >
          <div role="tablist" aria-label="User status filter" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              role="tab"
              aria-selected={statusTab === "active"}
              onClick={() => {
                setStatusTab("active");
                setEditingUserId(null);
              }}
              style={{
                padding: "7px 14px",
                borderRadius: 8,
                border: statusTab === "active" ? "1px solid #0f172a" : "1px solid #cbd5e1",
                background: statusTab === "active" ? "#0f172a" : "#f8fafc",
                color: statusTab === "active" ? "#ffffff" : "#0f172a",
                fontWeight: 700,
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              Active Users ({activeUsers.length})
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={statusTab === "disabled"}
              onClick={() => {
                setStatusTab("disabled");
                setEditingUserId(null);
              }}
              style={{
                padding: "7px 14px",
                borderRadius: 8,
                border: statusTab === "disabled" ? "1px solid #0f172a" : "1px solid #cbd5e1",
                background: statusTab === "disabled" ? "#0f172a" : "#f8fafc",
                color: statusTab === "disabled" ? "#ffffff" : "#0f172a",
                fontWeight: 700,
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              Disabled Users ({disabledUsers.length})
            </button>
          </div>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table
            border="1"
            cellPadding="8"
            style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
          >
            <thead>
              <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                <th>User ID</th>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Reports To</th>
                <th>Telephony &amp; Phone</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleUsers.map((u) => {
                const isEditing = editingUserId === u.id;
                const isDisabled = u.is_active === false;
                const mgr = u.reports_to ? userById.get(String(u.reports_to)) : null;
                const telMode = normalizeTelephonyType(u.telephony_type);

                return (
                  <tr key={u.id} style={{ background: isEditing ? "#f8fafc" : "#ffffff" }}>
                    <td>
                      {isEditing ? (
                        <input
                          aria-label="User ID"
                          value={editForm.user_id}
                          onChange={(e) => setEditForm((f) => ({ ...f, user_id: e.target.value }))}
                          style={{ padding: "5px 7px", borderRadius: 6, border: "1px solid #94a3b8", width: 110 }}
                        />
                      ) : (
                        <code>{u.user_id || "—"}</code>
                      )}
                    </td>

                    <td>
                      {isEditing ? (
                        <input
                          aria-label="Full Name"
                          value={editForm.full_name}
                          onChange={(e) => setEditForm((f) => ({ ...f, full_name: e.target.value }))}
                          style={{ padding: "5px 7px", borderRadius: 6, border: "1px solid #94a3b8", width: 140 }}
                        />
                      ) : (
                        <strong>{u.full_name || "—"}</strong>
                      )}
                    </td>

                    <td>
                      {isEditing ? (
                        <input
                          type="email"
                          aria-label="Email"
                          value={editForm.email}
                          onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                          style={{ padding: "5px 7px", borderRadius: 6, border: "1px solid #94a3b8", width: 175 }}
                        />
                      ) : (
                        u.email || "—"
                      )}
                    </td>

                    <td>
                      {isEditing ? (
                        <select
                          aria-label="Role"
                          value={editForm.role}
                          onChange={(e) => setEditForm((f) => ({ ...f, role: e.target.value }))}
                          style={{ padding: "5px 7px", borderRadius: 6, border: "1px solid #94a3b8" }}
                        >
                          <option value="agent">agent</option>
                          <option value="team_leader">team_leader</option>
                          <option value="supervisor">supervisor</option>
                          <option value="tenant_admin">tenant_admin</option>
                        </select>
                      ) : (
                        <code>{u.role || "agent"}</code>
                      )}
                    </td>

                    <td>
                      {isEditing ? (
                        <select
                          aria-label="Reports To"
                          value={editForm.reports_to || ""}
                          onChange={(e) => setEditForm((f) => ({ ...f, reports_to: e.target.value }))}
                          style={{ padding: "5px 7px", borderRadius: 6, border: "1px solid #94a3b8" }}
                        >
                          <option value="">Tenant Admin (Direct)</option>
                          {editUserManagers.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.full_name || m.user_id || m.email} ({m.role})
                            </option>
                          ))}
                        </select>
                      ) : mgr ? (
                        <span>
                          {mgr.full_name || mgr.user_id || mgr.email}{" "}
                          <small style={{ color: "#64748b" }}>({mgr.role})</small>
                        </span>
                      ) : u.role === "tenant_admin" ? (
                        <span style={{ color: "#64748b" }}>Top</span>
                      ) : (
                        <span>Admin (Direct)</span>
                      )}
                    </td>

                    <td>
                      {isEditing ? (
                        <div style={{ display: "grid", gap: 4 }}>
                          <select
                            aria-label="Telephony Mode"
                            value={editForm.telephony_type}
                            onChange={(e) =>
                              setEditForm((f) => ({ ...f, telephony_type: e.target.value }))
                            }
                            style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid #94a3b8" }}
                          >
                            <option value="mobile">mobile</option>
                            <option value="simple2call">simple2call</option>
                          </select>
                          <input
                            type="tel"
                            aria-label="Phone Number"
                            placeholder={
                              editForm.telephony_type === "simple2call"
                                ? "Phone (required)"
                                : "Phone (optional)"
                            }
                            value={editForm.phone_number}
                            onChange={(e) =>
                              setEditForm((f) => ({ ...f, phone_number: e.target.value }))
                            }
                            style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid #94a3b8", width: 130 }}
                          />
                          <input
                            type="password"
                            aria-label="New Password"
                            placeholder="New password (optional)"
                            value={editForm.password}
                            onChange={(e) => setEditForm((f) => ({ ...f, password: e.target.value }))}
                            style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid #94a3b8", width: 130 }}
                          />
                        </div>
                      ) : (
                        <div>
                          <code>{telMode}</code>
                          {u.phone_number ? ` • ${u.phone_number}` : ""}
                        </div>
                      )}
                    </td>

                    <td>
                      <span
                        style={{
                          padding: "3px 9px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background: isDisabled ? "#fee2e2" : "#dcfce7",
                          color: isDisabled ? "#991b1b" : "#166534",
                        }}
                      >
                        {isDisabled ? "Disabled" : "Active"}
                      </span>
                    </td>

                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={(e) => handleSaveEdit(e, u)}
                              style={{
                                padding: "5px 10px",
                                borderRadius: 6,
                                border: "1px solid #15803d",
                                background: "#16a34a",
                                color: "#ffffff",
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              {savingEdit ? "Saving..." : "Save"}
                            </button>
                            <button
                              type="button"
                              disabled={busyUserKey === `${u.id}:reset`}
                              onClick={() => handlePasswordReset(u)}
                              style={{ padding: "5px 9px", borderRadius: 6, cursor: "pointer" }}
                            >
                              Reset Email
                            </button>
                            <button
                              type="button"
                              onClick={cancelEditing}
                              style={{ padding: "5px 9px", borderRadius: 6, cursor: "pointer" }}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => startEditing(u)}
                              style={{
                                padding: "5px 10px",
                                borderRadius: 6,
                                border: "1px solid #1d4ed8",
                                background: "#2563eb",
                                color: "#ffffff",
                                fontWeight: 600,
                                cursor: "pointer",
                              }}
                            >
                              Edit
                            </button>

                            {!isDisabled ? (
                              u.role !== "tenant_admin" && (
                                <button
                                  type="button"
                                  disabled={busyUserKey === `${u.id}:disable`}
                                  onClick={() => handleToggleActive(u, false)}
                                  style={{ padding: "5px 9px", borderRadius: 6, cursor: "pointer" }}
                                >
                                  Disable
                                </button>
                              )
                            ) : (
                              <button
                                type="button"
                                disabled={busyUserKey === `${u.id}:enable`}
                                onClick={() => handleToggleActive(u, true)}
                                style={{
                                  padding: "5px 10px",
                                  borderRadius: 6,
                                  border: "1px solid #047857",
                                  background: "#059669",
                                  color: "#ffffff",
                                  fontWeight: 700,
                                  cursor: "pointer",
                                }}
                              >
                                Re-enable
                              </button>
                            )}

                            {u.role !== "tenant_admin" && (
                              <button
                                type="button"
                                disabled={busyUserKey === `${u.id}:delete`}
                                onClick={() => handleDelete(u)}
                                style={{ padding: "5px 9px", borderRadius: 6, cursor: "pointer" }}
                              >
                                Delete
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {visibleUsers.length === 0 && (
                <tr>
                  <td colSpan="8" style={{ color: "#64748b" }}>
                    {statusTab === "disabled"
                      ? "No disabled users."
                      : "No active users found."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
