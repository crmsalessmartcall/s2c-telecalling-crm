"use client";

import { useMemo, useState } from "react";
import { HIERARCHY_ADMIN_ROLES, getDescendantUserIds, isTenantAdminRole } from "@/lib/hierarchy";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function getIstDayBounds(offsetDays = 0, explicitDateStr = "") {
  if (explicitDateStr && /^\d{4}-\d{2}-\d{2}$/.test(explicitDateStr)) {
    const [y, m, d] = explicitDateStr.split("-").map(Number);
    const start = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - IST_OFFSET_MS);
    return { start, end: new Date(start.getTime() + DAY_MS - 1) };
  }
  const now = new Date();
  const istShifted = new Date(now.getTime() + IST_OFFSET_MS);
  const todayStart = new Date(
    Date.UTC(istShifted.getUTCFullYear(), istShifted.getUTCMonth(), istShifted.getUTCDate(), 0, 0, 0, 0) -
      IST_OFFSET_MS
  );
  const start = new Date(todayStart.getTime() + offsetDays * DAY_MS);
  return { start, end: new Date(start.getTime() + DAY_MS - 1) };
}

function getDefaultPreviousDayYmd() {
  const bounds = getIstDayBounds(-2);
  const ist = new Date(bounds.start.getTime() + IST_OFFSET_MS);
  return ist.toISOString().slice(0, 10);
}

function inDateRange(value, start, end) {
  if (!start && !end) return true;
  if (!value) return false;
  const ts = new Date(value).getTime();
  if (Number.isNaN(ts)) return false;
  if (start && ts < start.getTime()) return false;
  if (end && ts > end.getTime()) return false;
  return true;
}

export default function ReportsSection({
  reportData,
  profile,
  leads = [],
  teamUsers = [],
  activeProjects = [],
}) {
  const [selectedUserId, setSelectedUserId] = useState("all");
  const [selectedProjectId, setSelectedProjectId] = useState("all");
  const [selectedSource, setSelectedSource] = useState("all");
  const [datePreset, setDatePreset] = useState("all_time");
  const [previousDayDate, setPreviousDayDate] = useState(getDefaultPreviousDayYmd);
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");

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

  const sourceOptions = useMemo(() => {
    const set = new Set();
    for (const l of leads || []) {
      const s = String(l?.source || "").trim();
      if (s) set.add(s);
    }
    for (const s of reportData?.filters?.available_sources || []) {
      if (s) set.add(String(s));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [leads, reportData]);

  const activeRange = useMemo(() => {
    const today = getIstDayBounds(0);
    if (datePreset === "today") return today;
    if (datePreset === "yesterday") return getIstDayBounds(-1);
    if (datePreset === "previous_day") return getIstDayBounds(-2, previousDayDate);
    if (datePreset === "last_7_days") {
      return { start: getIstDayBounds(-6).start, end: new Date() };
    }
    if (datePreset === "last_30_days") {
      return { start: getIstDayBounds(-29).start, end: new Date() };
    }
    if (datePreset === "this_month") {
      const now = new Date();
      const ist = new Date(now.getTime() + IST_OFFSET_MS);
      return {
        start: new Date(
          Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1, 0, 0, 0, 0) - IST_OFFSET_MS
        ),
        end: now,
      };
    }
    if (datePreset === "custom") {
      const s = customStart ? getIstDayBounds(0, customStart).start : null;
      const e = customEnd ? getIstDayBounds(0, customEnd).end : null;
      return { start: s, end: e };
    }
    return { start: null, end: null };
  }, [datePreset, previousDayDate, customStart, customEnd]);

  const baseScopedLeads = useMemo(() => {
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

  const sourceScopedLeads = useMemo(() => {
    if (selectedSource === "all") return baseScopedLeads;
    return baseScopedLeads.filter(
      (l) =>
        String(l.source || "Direct / Unknown").trim().toLowerCase() ===
        selectedSource.toLowerCase()
    );
  }, [baseScopedLeads, selectedSource]);

  const scopedLeads = useMemo(() => {
    return sourceScopedLeads.filter((l) =>
      inDateRange(l.created_at || l.updated_at, activeRange.start, activeRange.end)
    );
  }, [sourceScopedLeads, activeRange]);

  const sourceBreakdown = useMemo(() => {
    const today = getIstDayBounds(0);
    const yesterday = getIstDayBounds(-1);
    const prevDay = getIstDayBounds(-2, previousDayDate);
    const map = new Map();

    for (const l of baseScopedLeads) {
      const label = String(l.source || "").trim() || "Direct / Unknown";
      if (!map.has(label)) {
        map.set(label, {
          source: label,
          total_leads: 0,
          filtered_leads: 0,
          today_added: 0,
          yesterday_added: 0,
          previous_day_added: 0,
          assigned_leads: 0,
          unassigned_leads: 0,
          completed_leads: 0,
        });
      }
      const row = map.get(label);
      row.total_leads += 1;
      if (inDateRange(l.created_at || l.updated_at, activeRange.start, activeRange.end)) {
        row.filtered_leads += 1;
      }
      if (inDateRange(l.created_at, today.start, today.end)) row.today_added += 1;
      if (inDateRange(l.created_at, yesterday.start, yesterday.end)) row.yesterday_added += 1;
      if (inDateRange(l.created_at, prevDay.start, prevDay.end)) row.previous_day_added += 1;
      if (l.assigned_to) row.assigned_leads += 1;
      else row.unassigned_leads += 1;
      if (["closed", "completed", "converted", "won"].includes(String(l.status || "").toLowerCase())) {
        row.completed_leads += 1;
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => b.filtered_leads - a.filtered_leads || b.total_leads - a.total_leads
    );
  }, [baseScopedLeads, activeRange, previousDayDate]);

  const computedStats = useMemo(() => {
    const rawSummary = reportData?.summary || {};
    const hasFilter =
      selectedUserId !== "all" ||
      selectedProjectId !== "all" ||
      selectedSource !== "all" ||
      datePreset !== "all_time";

    const hasBackendData =
      !hasFilter &&
      reportData &&
      (Number(rawSummary.total_calls ?? 0) > 0 ||
        Number(rawSummary.total_leads ?? 0) > 0 ||
        (Array.isArray(reportData?.recent_calls) && reportData.recent_calls.length > 0));

    if (hasBackendData) {
      const totalCalls = Number(rawSummary.total_calls ?? 0);
      const connectedCalls = Number(rawSummary.connected_calls ?? 0);
      return {
        summary: {
          total_calls: totalCalls,
          connected_calls: connectedCalls,
          not_connected_calls: Number(
            rawSummary.not_connected_calls ?? Math.max(0, totalCalls - connectedCalls)
          ),
          connect_rate: Number(
            rawSummary.connect_rate ??
              (totalCalls > 0 ? Math.round((connectedCalls / totalCalls) * 100) : 0)
          ),
          avg_duration_seconds: Number(rawSummary.avg_duration_seconds ?? 0),
          total_leads: Number(rawSummary.total_leads ?? 0),
          today_added_leads: Number(rawSummary.today_added_leads ?? 0),
          yesterday_added_leads: Number(rawSummary.yesterday_added_leads ?? 0),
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

      const callTime = l.last_called_at || l.updated_at || l.created_at;
      const callMatchesRange = inDateRange(callTime, activeRange.start, activeRange.end);

      if (callMatchesRange && (l.last_called_at || (st !== "new" && l.disposition))) {
        totalCalls += 1;
        const dispLower = String(l.disposition || "").trim().toLowerCase();
        const notConnected = ["rnr", "not reachable", "busy", "switched off", "no answer"].includes(
          dispLower
        );
        if (!notConnected) {
          connectedCalls += 1;
        }
        const dur = Number(l.call_duration || l.custom_fields?.call_duration || 0) || 0;
        totalDuration += dur;

        derivedRecent.push({
          id: l.id,
          created_at: callTime,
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

    const today = getIstDayBounds(0);
    const yesterday = getIstDayBounds(-1);

    return {
      summary: {
        total_calls: totalCalls,
        connected_calls: connectedCalls,
        not_connected_calls: Math.max(0, totalCalls - connectedCalls),
        connect_rate: totalCalls > 0 ? Math.round((connectedCalls / totalCalls) * 100) : 0,
        avg_duration_seconds: totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0,
        total_leads: scopedLeads.length,
        today_added_leads: sourceScopedLeads.filter((l) =>
          inDateRange(l.created_at, today.start, today.end)
        ).length,
        yesterday_added_leads: sourceScopedLeads.filter((l) =>
          inDateRange(l.created_at, yesterday.start, yesterday.end)
        ).length,
        scheduled_followups: scheduledFollowups,
      },
      dispositions,
      leadStatuses,
      recentCalls: derivedRecent.slice(0, 25),
    };
  }, [
    reportData,
    scopedLeads,
    sourceScopedLeads,
    selectedUserId,
    selectedProjectId,
    selectedSource,
    datePreset,
    activeRange,
  ]);

  const { summary, dispositions, leadStatuses, recentCalls } = computedStats;

  const cards = [
    { label: "Total Calls", value: summary.total_calls, icon: "📞", bg: "#eff6ff", border: "#bfdbfe" },
    {
      label: "Connected Calls",
      value: `${summary.connected_calls} (${summary.connect_rate}%)`,
      icon: "✅",
      bg: "#f0fdf4",
      border: "#bbf7d0",
    },
    { label: "Not Connected", value: summary.not_connected_calls, icon: "📵", bg: "#fff1f2", border: "#fecdd3" },
    { label: "Avg Duration", value: `${summary.avg_duration_seconds}s`, icon: "⏱️", bg: "#faf5ff", border: "#e9d5ff" },
    {
      label: "Leads (Filtered)",
      value: summary.total_leads,
      icon: "👥",
      bg: "#f8fafc",
      border: "#cbd5e1",
    },
    {
      label: "Today / Yesterday Added",
      value: `${summary.today_added_leads} / ${summary.yesterday_added_leads}`,
      icon: "📥",
      bg: "#fffbeb",
      border: "#fde68a",
    },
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
          <h3 style={{ margin: 0 }}>📈 Call &amp; Conversion Reports — Stage 1</h3>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            {canViewAllUsers
              ? `Showing tenant-wide report across all ${visibleUsers.length} user(s)`
              : "Showing report for your reporting team"}
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select
            value={datePreset}
            onChange={(e) => setDatePreset(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
            }}
          >
            <option value="all_time">All Time / Since Inception</option>
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="previous_day">Previous Day</option>
            <option value="last_7_days">Last 7 Days</option>
            <option value="last_30_days">Last 30 Days</option>
            <option value="this_month">This Month</option>
            <option value="custom">Custom Range</option>
          </select>

          {datePreset === "previous_day" && (
            <input
              type="date"
              value={previousDayDate}
              onChange={(e) => setPreviousDayDate(e.target.value)}
              style={{
                padding: "5px 8px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
              }}
            />
          )}

          {datePreset === "custom" && (
            <>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                style={{
                  padding: "5px 8px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 12.5,
                }}
              />
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                style={{
                  padding: "5px 8px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 12.5,
                }}
              />
            </>
          )}

          <select
            value={selectedSource}
            onChange={(e) => setSelectedSource(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
            }}
          >
            <option value="all">All Sources ({sourceOptions.length})</option>
            {sourceOptions.map((src) => (
              <option key={src} value={src}>
                {src}
              </option>
            ))}
          </select>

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

      <div style={{ marginBottom: 20 }}>
        <h4>📥 Source-Wise Lead Intake Report</h4>
        <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f1f5f9" }}>
              <th>Source</th>
              <th>Today Added</th>
              <th>Yesterday Added</th>
              <th>Previous Day</th>
              <th>Selected Period</th>
              <th>Total Leads</th>
              <th>Assigned</th>
              <th>Unassigned</th>
              <th>Completed</th>
            </tr>
          </thead>
          <tbody>
            {sourceBreakdown.map((row) => (
              <tr key={row.source}>
                <td><strong>{row.source}</strong></td>
                <td>{row.today_added}</td>
                <td>{row.yesterday_added}</td>
                <td>{row.previous_day_added}</td>
                <td>{row.filtered_leads}</td>
                <td><strong>{row.total_leads}</strong></td>
                <td>{row.assigned_leads}</td>
                <td>{row.unassigned_leads}</td>
                <td>{row.completed_leads}</td>
              </tr>
            ))}
            {sourceBreakdown.length === 0 && (
              <tr>
                <td colSpan="9">No source-wise lead data available yet.</td>
              </tr>
            )}
          </tbody>
        </table>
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
