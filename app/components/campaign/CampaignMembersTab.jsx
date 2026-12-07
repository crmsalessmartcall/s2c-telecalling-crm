"use client";

import { useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import {
  canRoleBeAllocatedLeads,
  getDescendantUserIds,
  HIERARCHY_ADMIN_ROLES,
} from "@/lib/hierarchy";

export default function CampaignMembersTab({
  session,
  profile,
  selectedTenantScope,
  campaign,
  teamUsers = [],
  assignedMemberIds = new Set(),
  campaignLeads = [],
  pendingCallLeads = [],
  canManageCampaign,
  onReloadAll,
  onNotify,
  onLocalMemberChange,
  onPatchLeads,
}) {
  const [search, setSearch] = useState("");
  const [savingUserId, setSavingUserId] = useState(null);
  const [distributing, setDistributing] = useState(false);
  const [transferTargetByUser, setTransferTargetByUser] = useState({});

  const projectId = campaign?.id || "";
  const normalizedRole = String(profile?.role || "").trim().toLowerCase();
  const isFullHierarchyAdmin = HIERARCHY_ADMIN_ROLES.has(normalizedRole);

  const subordinateIds = useMemo(() => {
    if (!profile?.id) return new Set();
    return getDescendantUserIds(teamUsers || [], profile.id);
  }, [teamUsers, profile?.id]);

  // Full admins see all allocatable tenant users; SV / TL see themselves + subordinates below them
  const scopedRosterUsers = useMemo(() => {
    const list = Array.isArray(teamUsers) ? teamUsers : [];
    if (isFullHierarchyAdmin) return list;
    if (!profile?.id) return [];
    return list.filter(
      (u) =>
        String(u.id) === String(profile.id) || subordinateIds.has(String(u.id))
    );
  }, [teamUsers, isFullHierarchyAdmin, profile?.id, subordinateIds]);

  const allocatableUsers = useMemo(() => {
    return scopedRosterUsers.filter((u) => canRoleBeAllocatedLeads(u?.role));
  }, [scopedRosterUsers]);

  const allocatableAssignedMemberIds = useMemo(() => {
    const allowedIds = new Set(allocatableUsers.map((u) => String(u.id)));
    return Array.from(assignedMemberIds).filter((id) =>
      allowedIds.has(String(id))
    );
  }, [allocatableUsers, assignedMemberIds]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = scopedRosterUsers;
    if (!q) return list;
    return list.filter(
      (u) =>
        String(u.user_id || "").toLowerCase().includes(q) ||
        String(u.full_name || "").toLowerCase().includes(q) ||
        String(u.email || "").toLowerCase().includes(q) ||
        String(u.role || "").toLowerCase().includes(q)
    );
  }, [scopedRosterUsers, search]);

  function canModifyUserMembership(targetUser) {
    if (!canManageCampaign || !targetUser?.id) return false;
    if (!canRoleBeAllocatedLeads(targetUser.role)) return false;
    if (isFullHierarchyAdmin) return true;
    // Creator / top member has access by default and can add/remove subordinates below them
    return subordinateIds.has(String(targetUser.id));
  }

  async function handleRemoveOrToggleMember(user, currentlyAssigned) {
    if (!projectId || !user?.id) return;

    if (!canModifyUserMembership(user)) {
      onNotify?.(
        !canRoleBeAllocatedLeads(user.role)
          ? "Tenant Admin cannot be added to a campaign or allocated leads."
          : "You can only add or remove team members below you in your hierarchy."
      );
      return;
    }

    if (currentlyAssigned) {
      const userAssignedLeads = (campaignLeads || []).filter(
        (l) => String(l.assigned_to) === String(user.id)
      );
      const transferTo = transferTargetByUser[user.id] || "";

      if (userAssignedLeads.length > 0 && !transferTo) {
        onNotify?.(
          `Cannot remove ${user.full_name || user.email}: ${
            userAssignedLeads.length
          } lead(s) are assigned to them. Select another campaign member to transfer leads to first.`
        );
        return;
      }

      if (userAssignedLeads.length > 0 && transferTo) {
        const leadIds = userAssignedLeads.map((l) => l.id);
        onPatchLeads?.(leadIds, { assigned_to: transferTo });
        if (session?.access_token) {
          await safeJsonFetch("/api/leads", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              lead_ids: leadIds,
              assigned_to: transferTo,
            }),
          });
        }
      }
    }

    setSavingUserId(user.id);
    const nextAssigned = !currentlyAssigned;
    try {
      if (session?.access_token) {
        if (nextAssigned) {
          const res = await safeJsonFetch("/api/campaigns/members", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              project_id: projectId,
              campaign_id: projectId,
              user_id: user.id,
              tenant_id:
                normalizedRole === "super_admin"
                  ? selectedTenantScope || undefined
                  : undefined,
            }),
          });
          if (!res.ok) {
            onNotify?.(res.data?.error || "Failed to add campaign member.");
            return;
          }
        } else {
          const params = new URLSearchParams({
            project_id: projectId,
            campaign_id: projectId,
            user_id: user.id,
          });
          if (normalizedRole === "super_admin" && selectedTenantScope) {
            params.set("tenant_id", selectedTenantScope);
          }
          const res = await safeJsonFetch(
            `/api/campaigns/members?${params.toString()}`,
            {
              method: "DELETE",
              headers: { Authorization: `Bearer ${session.access_token}` },
            }
          );
          if (!res.ok) {
            onNotify?.(res.data?.error || "Failed to remove campaign member.");
            return;
          }
        }
      }

      onLocalMemberChange?.(user.id, nextAssigned);
      onNotify?.(
        nextAssigned
          ? `Added ${user.full_name || user.email} (${
              user.user_id || "—"
            }) to "${campaign?.name || "project"}".`
          : `Removed ${user.full_name || user.email} (${
              user.user_id || "—"
            }) from "${campaign?.name || "project"}".`
      );
      await onReloadAll?.();
    } finally {
      setSavingUserId(null);
    }
  }

  async function handleDistributePendingLeads() {
    const memberIds = allocatableAssignedMemberIds;
    if (memberIds.length === 0) {
      onNotify?.(
        "Select at least one operational member (TL, Supervisor, or Agent) in this project to distribute pending leads."
      );
      return;
    }
    if (!Array.isArray(pendingCallLeads) || pendingCallLeads.length === 0) {
      onNotify?.("No pending leads available to distribute.");
      return;
    }

    setDistributing(true);
    try {
      const perMemberCounts = new Map(memberIds.map((id) => [id, 0]));
      const updatesByAssignee = new Map(memberIds.map((id) => [id, []]));

      for (let i = 0; i < pendingCallLeads.length; i += 1) {
        const assigneeId = memberIds[i % memberIds.length];
        const lead = pendingCallLeads[i];
        perMemberCounts.set(
          assigneeId,
          (perMemberCounts.get(assigneeId) || 0) + 1
        );
        updatesByAssignee.get(assigneeId).push(lead.id);
        onPatchLeads?.(lead.id, { assigned_to: assigneeId });
      }

      if (session?.access_token) {
        const patchPromises = [];
        for (const [assigneeId, leadIds] of updatesByAssignee.entries()) {
          if (leadIds.length === 0) continue;
          patchPromises.push(
            safeJsonFetch("/api/leads", {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${session.access_token}`,
              },
              body: JSON.stringify({
                lead_ids: leadIds,
                assigned_to: assigneeId,
              }),
            })
          );
        }
        await Promise.all(patchPromises);
      }

      const breakdown = memberIds
        .map((id) => {
          const u = (teamUsers || []).find((x) => String(x.id) === String(id));
          const label = u?.user_id
            ? `${u.full_name || u.email} (${u.user_id})`
            : u?.full_name || u?.email || id;
          return `${label}: ${perMemberCounts.get(id) || 0}`;
        })
        .join(", ");

      onNotify?.(
        `Equally distributed ${pendingCallLeads.length} pending lead(s) (${breakdown}).`
      );
      await onReloadAll?.();
    } finally {
      setDistributing(false);
    }
  }

  return (
    <div
      style={{
        padding: 16,
        border: "1px solid #cbd5e1",
        borderRadius: 10,
        background: "#ffffff",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div>
          <h4 style={{ margin: 0 }}>
            Members ({allocatableAssignedMemberIds.length} of{" "}
            {allocatableUsers.length} assignable users mapped to{" "}
            {campaign?.name || "project"})
          </h4>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            Pending leads in project:{" "}
            <strong>{pendingCallLeads.length}</strong>. Use each member&apos;s{" "}
            <strong>User ID</strong> in CSV/API <code>user_id</code> assignment.
            {!isFullHierarchyAdmin && (
              <span>
                {" "}
                As campaign creator/lead, you have access by default and can add team
                members below you in your hierarchy.
              </span>
            )}
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            placeholder="Search by user ID, name, email, role..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              minWidth: 240,
            }}
          />
          {canManageCampaign && (
            <button
              type="button"
              disabled={distributing || allocatableAssignedMemberIds.length === 0}
              onClick={handleDistributePendingLeads}
              style={{
                padding: "6px 12px",
                borderRadius: 6,
                border: "1px solid #047857",
                background: "#059669",
                color: "#ffffff",
                fontWeight: 700,
                cursor:
                  allocatableAssignedMemberIds.length === 0
                    ? "not-allowed"
                    : "pointer",
              }}
            >
              {distributing
                ? "Distributing..."
                : `Distribute Pending Leads (${pendingCallLeads.length})`}
            </button>
          )}
        </div>
      </div>

      <table
        border="1"
        cellPadding="8"
        style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
      >
        <thead>
          <tr style={{ background: "#f8fafc" }}>
            <th>User ID</th>
            <th>User</th>
            <th>Email</th>
            <th>Role</th>
            <th>Assigned Leads</th>
            <th>Transfer Before Remove</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {filteredUsers.map((u) => {
            const isAllocatable = canRoleBeAllocatedLeads(u?.role);
            const isSelf = String(u.id) === String(profile?.id);
            const isAssigned = isAllocatable && assignedMemberIds.has(u.id);
            const canToggleThisUser = canModifyUserMembership(u);
            const userLeadCount = (campaignLeads || []).filter(
              (l) => String(l.assigned_to) === String(u.id)
            ).length;
            const otherMembers = allocatableUsers.filter(
              (other) =>
                String(other.id) !== String(u.id) &&
                assignedMemberIds.has(other.id)
            );

            return (
              <tr
                key={u.id}
                style={{ background: isAssigned ? "#f0fdf4" : "#ffffff" }}
              >
                <td>
                  <code>{u.user_id || "—"}</code>
                </td>
                <td>
                  <strong>{u.full_name || u.email}</strong>
                  {isSelf && !isFullHierarchyAdmin && (
                    <span
                      style={{
                        marginLeft: 6,
                        fontSize: 11,
                        color: "#047857",
                        fontWeight: 600,
                      }}
                    >
                      (Default Access)
                    </span>
                  )}
                </td>
                <td>{u.email}</td>
                <td>
                  <code>{u.role}</code>
                </td>
                <td>
                  <strong>{userLeadCount}</strong>
                </td>
                <td>
                  {isAssigned && userLeadCount > 0 ? (
                    <select
                      value={transferTargetByUser[u.id] || ""}
                      onChange={(e) =>
                        setTransferTargetByUser((prev) => ({
                          ...prev,
                          [u.id]: e.target.value,
                        }))
                      }
                      style={{ padding: "4px 6px", borderRadius: 6 }}
                    >
                      <option value="">-- Transfer to member --</option>
                      {otherMembers.map((om) => (
                        <option key={om.id} value={om.id}>
                          {om.full_name || om.email} ({om.user_id || "—"})
                        </option>
                      ))}
                    </select>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {!isAllocatable ? (
                    <span style={{ color: "#94a3b8", fontSize: 12 }}>—</span>
                  ) : !canToggleThisUser ? (
                    <span style={{ color: "#64748b", fontSize: 12 }}>
                      {isAssigned ? "Active" : "View Only"}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={savingUserId === u.id}
                      onClick={() => handleRemoveOrToggleMember(u, isAssigned)}
                      style={{
                        padding: "5px 10px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        background: isAssigned ? "#ffffff" : "#2563eb",
                        color: isAssigned ? "#0f172a" : "#ffffff",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {savingUserId === u.id
                        ? "Saving..."
                        : isAssigned
                        ? "Remove"
                        : "+ Add to Campaign"}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
          {filteredUsers.length === 0 && (
            <tr>
              <td colSpan="7">No users match your search.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
