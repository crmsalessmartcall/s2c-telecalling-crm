"use client";

import { useMemo, useState } from "react";
import { HIERARCHY_ADMIN_ROLES, getDescendantUserIds, isTenantAdminRole } from "@/lib/hierarchy";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const COMPLETED_STATUSES = new Set(["closed", "completed", "converted", "won", "settled"]);
const OPEN_STATUSES = new Set(["new", "open", "fresh", "uncontacted", "in_progress", "in progress", "contacted"]);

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

function classifyLeadBucket(lead) {
  const st = String(lead?.status || "new").trim().toLowerCase();
  if (COMPLETED_STATUSES.has(st)) return "completed";
  if (lead?.follow_up_at || ["pending", "follow_up", "follow-up", "callback", "call_back", "reschedule"].includes(st)) {
    return "pending";
  }
  if (OPEN_STATUSES.has(st) || !lead?.disposition) {
    return "open";
  }
  return "pending";
}

function isNotConnectedDisposition(disp) {
  return ["rnr", "not reachable", "busy", "switched off", "no answer", "failed", "voicemail"].includes(
    String(disp || "").trim().toLowerCase()
  );
}

export default function ReportsSection({
  reportData,
  profile,
  leads = [],
  teamUsers = [],
  activeProjects = [],
}) {
  const [activeReportTab, setActiveReportTab] = useState("overview");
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

  const projectNameById = useMemo(() => {
    const map = {};
    for (const p of activeProjects || []) {
      if (p?.id) map[String(p.id)] = p.name || p.title || String(p.id);
    }
    return map;
  }, [activeProjects]);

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

  const userAndProjectScopedLeads = useMemo(() => {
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
    if (selectedSource === "all") return userAndProjectScopedLeads;
    return userAndProjectScopedLeads.filter(
      (l) =>
        String(l.source || "Direct / Unknown").trim().toLowerCase() ===
        selectedSource.toLowerCase()
    );
  }, [userAndProjectScopedLeads, selectedSource]);

  const scopedLeads = useMemo(() => {
    return sourceScopedLeads.filter((l) =>
      inDateRange(l.created_at || l.last_called_at, activeRange.start, activeRange.end)
    );
  }, [sourceScopedLeads, activeRange]);

  const sourceBreakdown = useMemo(() => {
    const today = getIstDayBounds(0);
    const yesterday = getIstDayBounds(-1);
    const prevDay = getIstDayBounds(-2, previousDayDate);
    const map = new Map();

    for (const l of userAndProjectScopedLeads) {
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
          open_leads: 0,
          pending_leads: 0,
          completed_leads: 0,
        });
      }
      const row = map.get(label);
      row.total_leads += 1;
      if (inDateRange(l.created_at || l.last_called_at, activeRange.start, activeRange.end)) {
        row.filtered_leads += 1;
      }
      if (inDateRange(l.created_at, today.start, today.end)) row.today_added += 1;
      if (inDateRange(l.created_at, yesterday.start, yesterday.end)) row.yesterday_added += 1;
      if (inDateRange(l.created_at, prevDay.start, prevDay.end)) row.previous_day_added += 1;
      if (l.assigned_to) row.assigned_leads += 1;
      else row.unassigned_leads += 1;

      const bucket = classifyLeadBucket(l);
      if (bucket === "completed") row.completed_leads += 1;
      else if (bucket === "pending") row.pending_leads += 1;
      else row.open_leads += 1;
    }

    return Array.from(map.values()).sort(
      (a, b) => b.filtered_leads - a.filtered_leads || b.total_leads - a.total_leads
    );
  }, [userAndProjectScopedLeads, activeRange, previousDayDate]);

  const campaignBreakdown = useMemo(() => {
    const today = getIstDayBounds(0);
    const yesterday = getIstDayBounds(-1);
    const map = new Map();

    for (const p of activeProjects || []) {
      if (!p?.id) continue;
      if (selectedProjectId !== "all" && String(p.id) !== String(selectedProjectId)) continue;
      map.set(String(p.id), {
        project_id: String(p.id),
        campaign_name: p.name || p.title || String(p.id),
        total_leads: 0,
        filtered_leads: 0,
        today_added: 0,
        yesterday_added: 0,
        assigned_leads: 0,
        unassigned_leads: 0,
        open_leads: 0,
        pending_leads: 0,
        completed_leads: 0,
        total_calls: 0,
        connected_calls: 0,
      });
    }

    for (const l of sourceScopedLeads) {
      const pid = String(l.project_id || "__unassigned_campaign__");
      if (!map.has(pid)) {
        map.set(pid, {
          project_id: pid,
          campaign_name: projectNameById[pid] || (pid === "__unassigned_campaign__" ? "General / Unassigned Campaign" : pid),
          total_leads: 0,
          filtered_leads: 0,
          today_added: 0,
          yesterday_added: 0,
          assigned_leads: 0,
          unassigned_leads: 0,
          open_leads: 0,
          pending_leads: 0,
          completed_leads: 0,
          total_calls: 0,
          connected_calls: 0,
        });
      }
      const row = map.get(pid);
      row.total_leads += 1;
      if (inDateRange(l.created_at || l.last_called_at, activeRange.start, activeRange.end)) {
        row.filtered_leads += 1;
      }
      if (inDateRange(l.created_at, today.start, today.end)) row.today_added += 1;
      if (inDateRange(l.created_at, yesterday.start, yesterday.end)) row.yesterday_added += 1;
      if (l.assigned_to) row.assigned_leads += 1;
      else row.unassigned_leads += 1;

      const bucket = classifyLeadBucket(l);
      if (bucket === "completed") row.completed_leads += 1;
      else if (bucket === "pending") row.pending_leads += 1;
      else row.open_leads += 1;

      const callTime = l.last_called_at || l.created_at;
      const st = String(l.status || "new");
      if (inDateRange(callTime, activeRange.start, activeRange.end) && (l.last_called_at || (st !== "new" && l.disposition))) {
        row.total_calls += 1;
        if (!isNotConnectedDisposition(l.disposition)) {
          row.connected_calls += 1;
        }
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => b.total_leads - a.total_leads || a.campaign_name.localeCompare(b.campaign_name)
    );
  }, [activeProjects, selectedProjectId, sourceScopedLeads, activeRange, projectNameById]);

  const computedStats = useMemo(() => {
    const hasFilter =
      selectedUserId !== "all" ||
      selectedProjectId !== "all" ||
      selectedSource !== "all" ||
      datePreset !== "all_time";

    const rawSummary = reportData?.summary || {};
    const hasBackendData =
      !hasFilter &&
      reportData &&
      (Number(rawSummary.total_calls ?? 0) > 0 ||
        Number(rawSummary.total_leads ?? 0) > 0 ||
        (Array.isArray(reportData?.recent_calls) && reportData.recent_calls.length > 0));

    const today = getIstDayBounds(0);
    const yesterday = getIstDayBounds(-1);

    let assignedLeads = 0;
    let unassignedLeads = 0;
    let openLeads = 0;
    let pendingLeads = 0;
    let completedLeads = 0;

    for (const l of scopedLeads) {
      if (l.assigned_to) assignedLeads += 1;
      else unassignedLeads += 1;

      const bucket = classifyLeadBucket(l);
      if (bucket === "completed") completedLeads += 1;
      else if (bucket === "pending") pendingLeads += 1;
      else openLeads += 1;
    }

    const todayAddedLeads = sourceScopedLeads.filter((l) =>
      inDateRange(l.created_at, today.start, today.end)
    ).length;
    const yesterdayAddedLeads = sourceScopedLeads.filter((l) =>
      inDateRange(l.created_at, yesterday.start, yesterday.end)
    ).length;

    if (hasBackendData) {
      const totalCalls = Number(rawSummary.total_calls ?? 0);
      const connectedCalls = Number(rawSummary.connected_calls ?? 0);
      const totalLeadsVal = Number(rawSummary.total_leads ?? scopedLeads.length);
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
          total_leads: totalLeadsVal,
          today_added_leads: Number(rawSummary.today_added_leads ?? todayAddedLeads),
          yesterday_added_leads: Number(rawSummary.yesterday_added_leads ?? yesterdayAddedLeads),
          assigned_leads: assignedLeads,
          unassigned_leads: unassignedLeads,
          open_leads: openLeads,
          pending_leads: pendingLeads,
          completed_leads: completedLeads,
          scheduled_followups: Number(rawSummary.scheduled_followups ?? pendingLeads),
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

      if (l.follow_up_at && !COMPLETED_STATUSES.has(st.toLowerCase())) {
        scheduledFollowups += 1;
      }

      if (l.disposition) {
        dispositions[l.disposition] = (dispositions[l.disposition] || 0) + 1;
      }

      const callTime = l.last_called_at || l.created_at;
      const callMatchesRange = inDateRange(callTime, activeRange.start, activeRange.end);

      if (callMatchesRange && (l.last_called_at || (st !== "new" && l.disposition))) {
        totalCalls += 1;
        if (!isNotConnectedDisposition(l.disposition)) {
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

    return {
      summary: {
        total_calls: totalCalls,
        connected_calls: connectedCalls,
        not_connected_calls: Math.max(0, totalCalls - connectedCalls),
        connect_rate: totalCalls > 0 ? Math.round((connectedCalls / totalCalls) * 100) : 0,
        avg_duration_seconds: totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0,
        total_leads: scopedLeads.length,
        today_added_leads: todayAddedLeads,
        yesterday_added_leads: yesterdayAddedLeads,
        assigned_leads: assignedLeads,
        unassigned_leads: unassignedLeads,
        open_leads: openLeads,
        pending_leads: pendingLeads,
        completed_leads: completedLeads,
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
    { label: "Total Leads", value: summary.total_leads, icon: "👥", bg: "#f8fafc", border: "#cbd5e1" },
    {
      label: "Today / Yesterday Added",
      value: `${summary.today_added_leads} / ${summary.yesterday_added_leads}`,
      icon: "📥",
      bg: "#fffbeb",
      border: "#fde68a",
    },
  ];

  const reportTabs = [
    { id: "overview", label: "Overview & Summary" },
    { id: "campaign", label: `Campaign-Wise (${campaignBreakdown.length})` },
    { id: "source", label: `Source-Wise Leads (${sourceBreakdown.length})` },
    { id: "workload", label: "Workload & Funnel" },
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
          <h3 style={{ margin: 0 }}>📈 Call &amp; Conversion Reports — Stage 2</h3>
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

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        {reportTabs.map((t) => {
          const isActive = activeReportTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveReportTab(t.id)}
              style={{
                padding: "7px 14px",
                borderRadius: 8,
                border: isActive ? "1px solid #1d4ed8" : "1px solid #cbd5e1",
                background: isActive ? "#2563eb" : "#ffffff",
                color: isActive ? "#ffffff" : "#334155",
                fontWeight: 700,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              {t.label}
            </button>
          );
        })}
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

      {activeReportTab === "campaign" && (
        <div style={{ marginBottom: 20 }}>
          <h4>📊 Campaign-Wise Performance Report</h4>
          <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f1f5f9" }}>
                <th>Campaign</th>
                <th>Total Leads</th>
                <th>Today Added</th>
                <th>Yesterday Added</th>
                <th>Assigned</th>
                <th>Unassigned</th>
                <th>Open</th>
                <th>Pending</th>
                <th>Completed</th>
                <th>Calls</th>
                <th>Connected</th>
              </tr>
            </thead>
            <tbody>
              {campaignBreakdown.map((row) => (
                <tr key={row.project_id}>
                  <td><strong>{row.campaign_name}</strong></td>
                  <td><strong>{row.total_leads}</strong></td>
                  <td>{row.today_added}</td>
                  <td>{row.yesterday_added}</td>
                  <td>{row.assigned_leads}</td>
                  <td>{row.unassigned_leads}</td>
                  <td>{row.open_leads}</td>
                  <td>{row.pending_leads}</td>
                  <td>{row.completed_leads}</td>
                  <td>{row.total_calls}</td>
                  <td>{row.connected_calls}</td>
                </tr>
              ))}
              {campaignBreakdown.length === 0 && (
                <tr>
                  <td colSpan="11">No campaign report data available yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {activeReportTab === "source" && (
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
                <th>Open</th>
                <th>Pending</th>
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
                  <td>{row.open_leads}</td>
                  <td>{row.pending_leads}</td>
                  <td>{row.completed_leads}</td>
                </tr>
              ))}
              {sourceBreakdown.length === 0 && (
                <tr>
                  <td colSpan="11">No source-wise lead data available yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {activeReportTab === "workload" && (
        <div style={{ marginBottom: 20 }}>
          <h4>🗂️ Lead Workload &amp; Funnel Summary</h4>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
              gap: 12,
              marginBottom: 14,
            }}
          >
            {[
              { label: "Total Leads Added", val: summary.total_leads },
              { label: "Assigned Leads", val: summary.assigned_leads },
              { label: "Unassigned Leads", val: summary.unassigned_leads },
              { label: "Open Leads", val: summary.open_leads },
              { label: "Pending / Follow-Up", val: summary.pending_leads },
              { label: "Completed / Closed", val: summary.completed_leads },
            ].map((item) => (
              <div
                key={item.label}
                style={{
                  padding: 12,
                  border: "1px solid #cbd5e1",
                  borderRadius: 8,
                  background: "#ffffff",
                }}
              >
                <div style={{ fontSize: 12, color: "#64748b" }}>{item.label}</div>
                <strong style={{ fontSize: 20, color: "#0f172a" }}>{item.val}</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeReportTab === "overview" && (
        <>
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
        </>
      )}
    </section>
  );
}
