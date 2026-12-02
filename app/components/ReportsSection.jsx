"use client";

import { useMemo, useState } from "react";
import { HIERARCHY_ADMIN_ROLES, getDescendantUserIds, isTenantAdminRole } from "@/lib/hierarchy";

export default function ReportsSection({
  reportData,
  profile,
  leads = [],
  teamUsers = [],
  activeProjects = [],
}) {
  const [selectedUserId, setSelectedUserId] = useState("all");
  const [selectedProjectId, setSelectedProjectId] = useState("all");

  const role = String(profile?.role || "").trim().toLowerCase();
  const isTenantAdmin = isTenantAdminRole(role);
  const canViewAllUsers =
    isTenantAdmin ||
    HIERARCHY_ADMIN_ROLES.has(role) ||
    ["billing", "support", "noc", "provisioning", "platform_ops"].includes(role);

  const visibleUsers = useMemo(() => {
    const allUsers = Array.isArray(teamUsers) ? teamUsers : [];
    if (canViewAllUsers || !profile?.id) {
      return allUsers;
    }
    const allowedIds = getDescendantUserIds(allUsers, profile.id);
    return allUsers.filter((u) => allowedIds.has(String(u.id)));
  }, [teamUsers, canViewAllUsers, profile?.id]);

  const userById = useMemo(() => {
    const map = {};
    for (const u of teamUsers || []) {
      map[String(u.id)] = u;
    }
    return map;
  }, [teamUsers]);

  const scopedLeads = useMemo(() => {
    const allLeads = Array.isArray(leads) ? leads : [];
    const visibleUserIds = new Set(visibleUsers.map((u) => String(u.id)));

    return allLeads.filter((l) => {
      if (!canViewAllUsers && visibleUserIds.size > 0) {
        if (!l?.assigned_to || !visibleUserIds.has(String(l.assigned_to))) {
          return false;
        }
      }
      if (selectedProjectId !== "all" && String(l.project_id) !== String(selectedProjectId)) {
        return false;
      }
      if (selectedUserId !== "all") {
        if (selectedUserId === "__unassigned__" && l.assigned_to) return false;
        if (
          selectedUserId !== "__unassigned__" &&
          String(l.assigned_to || "") !== String(selectedUserId)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [leads, canViewAllUsers, visibleUsers, selectedProjectId, selectedUserId]);

  const computedStats = useMemo(() => {
    const rawSummary = reportData?.summary || {};
    const hasFilter = selectedUserId !== "all" || selectedProjectId !== "all";
    const hasBackendData =
      !hasFilter &&
      reportData &&
      (Number(rawSummary.total_calls ?? 0) > 0 ||
        Number(rawSummary.total_leads ?? 0) > 0 ||
        (Array.isArray(reportData?.recent_calls) && reportData.recent_calls.length > 0));

    if (hasBackendData) {
      return {
        summary: {
          total_calls: Number(rawSummary.total_calls ?? 0),
          connected_calls: Number(rawSummary.connected_calls ?? 0),
          avg_duration_seconds: Number(rawSummary.avg_duration_seconds ?? 0),
          total_leads: Number(rawSummary.total_leads ?? 0),
          scheduled_followups: Number(rawSummary.scheduled_followups ?? 0),
        },
        dispositions:
          reportData?.dispositions && typeof reportData.dispositions === "object"
            ? reportData.dispositions
            : {},
        leadStatuses:
          reportData?.lead_statuses && typeof reportData.lead_statuses === "object"
            ? reportData.lead_statuses
            : {},
        recentCalls: Array.isArray(reportData?.recent_calls) ? reportData.recent_calls : [],
      };
    }

    const dispositions = {};
    const leadStatuses = {};
    let totalCalls = 0;
    let connectedCalls = 0;
    let totalDuration = 0;
    let scheduledFollowups = 0;
    const derivedRecent = [];

    for (const l of scopedLeads) {
      const st = String(l.status || "new");
      leadStatuses[st] = (leadStatuses[st] || 0) + 1;

      if (l.follow_up_at && !["closed", "completed", "converted"].includes(st.toLowerCase())) {
        scheduledFollowups += 1;
      }

      if (l.disposition) {
        dispositions[l.disposition] = (dispositions[l.disposition] || 0) + 1;
      }

      if (l.last_called_at || (st !== "new" && l.disposition)) {
        totalCalls += 1;
        if (!["rnr", "not reachable", "busy", "switched off", "no answer"].includes(
          String(l.disposition || "").toLowerCase()
        )) {
          connectedCalls += 1;
        }
        const dur = Number(l.call_duration || l.custom_fields?.call_duration || 0) || 0;
        totalDuration += dur;

        derivedRecent.push({
          id: l.id,
          created_at: l.last_called_at || l.updated_at || l.created_at,
          phone: l.phone,
          assigned_to: l.assigned_to,
          provider: l.source || "smartcall",
          status: st,
          disposition: l.disposition || "-",
          duration_seconds: dur,
          notes: l.notes || "-",
        });
      }
    }

    derivedRecent.sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );

    return {
      summary: {
        total_calls: totalCalls,
        connected_calls: connectedCalls,
        avg_duration_seconds: totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0,
        total_leads: scopedLeads.length,
        scheduled_followups: scheduledFollowups,
      },
      dispositions,
      leadStatuses,
      recentCalls: derivedRecent.slice(0, 25),
    };
  }, [reportData, scopedLeads, selectedUserId, selectedProjectId]);

  const { summary, dispositions, leadStatuses, recentCalls } = computedStats;

  const cards = [
    { label: "Total Calls", value: summary.total_calls, icon: "📞", bg: "#eff6ff", border: "#bfdbfe" },
    { label: "Connected Calls", value: summary.connected_calls, icon: "✅", bg: "#f0fdf4", border: "#bbf7d0" },
    { label: "Avg Duration", value: `${summary.avg_duration_seconds}s`, icon: "⏱️", bg: "#faf5ff", border: "#e9d5ff" },
    { label: "Total Leads", value: summary.total_leads, icon: "👥", bg: "#f8fafc", border: "#cbd5e1" },
    { label: "Follow-Ups Scheduled", value: summary.scheduled_followups, icon: "⏰", bg: "#fffbeb", border: "#fde68a" },
  ];

  return (
    <section>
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
          <h3 style={{ margin: 0 }}>📈 Call &amp; Conversion Reports</h3>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            {canViewAllUsers
              ? `Showing tenant-wide report across all ${visibleUsers.length} user(s)`
              : "Showing report for your reporting team"}
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
            }}
          >
            <option value="all">All Users ({visibleUsers.length})</option>
            <option value="__unassigned__">Unassigned Leads</option>
            {visibleUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.full_name || u.email} {u.user_id ? `(${u.user_id})` : ""} — {u.role}
              </option>
            ))}
          </select>

          {activeProjects.length > 0 && (
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
              }}
            >
              <option value="all">All Campaigns</option>
              {activeProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
          gap: 12,
          marginBottom: 20,
        }}
      >
        {cards.map((c) => (
          <div
            key={c.label}
            style={{
              padding: 14,
              border: `1px solid ${c.border}`,
              borderRadius: 10,
              background: c.bg,
            }}
          >
            <div style={{ fontSize: 12, color: "#475569", fontWeight: 600 }}>
              {c.icon} {c.label}
            </div>
            <strong style={{ fontSize: 22, color: "#0f172a", display: "block", marginTop: 4 }}>
              {c.value}
            </strong>
          </div>
        ))}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 12,
          marginBottom: 20,
        }}
      >
        <div style={{ padding: 14, border: "1px solid #cbd5e1", borderRadius: 10, background: "#ffffff" }}>
          <h4 style={{ marginTop: 0 }}>🏷️ Calls by Disposition</h4>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {Object.entries(dispositions).map(([k, v]) => (
              <li key={k}>
                {k}: <strong>{v}</strong>
              </li>
            ))}
            {Object.keys(dispositions).length === 0 && <li>No disposition data yet.</li>}
          </ul>
        </div>

        <div style={{ padding: 14, border: "1px solid #cbd5e1", borderRadius: 10, background: "#ffffff" }}>
          <h4 style={{ marginTop: 0 }}>📌 Leads by Status</h4>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {Object.entries(leadStatuses).map(([k, v]) => (
              <li key={k}>
                {k}: <strong>{v}</strong>
              </li>
            ))}
            {Object.keys(leadStatuses).length === 0 && <li>No lead status data yet.</li>}
          </ul>
        </div>
      </div>

      <h4>🕘 Recent Call Activity</h4>
      <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ background: "#f1f5f9" }}>
            <th>Time</th>
            <th>Phone</th>
            <th>User</th>
            <th>Provider</th>
            <th>Status</th>
            <th>Disposition</th>
            <th>Duration</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {recentCalls.map((c) => {
            const u = c.assigned_to ? userById[String(c.assigned_to)] : null;
            return (
              <tr key={c.id}>
                <td>{c.created_at ? new Date(c.created_at).toLocaleString() : "-"}</td>
                <td><strong>{c.phone}</strong></td>
                <td>{u ? u.full_name || u.user_id || u.email : "-"}</td>
                <td>{c.provider || "smartcall"}</td>
                <td>{c.status}</td>
                <td>{c.disposition || "-"}</td>
                <td>{c.duration_seconds || 0}s</td>
                <td>{c.notes || "-"}</td>
              </tr>
            );
          })}
          {recentCalls.length === 0 && (
            <tr>
              <td colSpan="8">No call records available yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
