"use client";

import { useEffect, useMemo, useState } from "react";
import { getDescendantUserIds, isTenantAdminRole } from "@/lib/hierarchy";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const FIFTEEN_MIN_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

const COMPLETED_STATUSES = new Set([
  "closed",
  "completed",
  "converted",
  "won",
  "settled",
]);

const OPEN_STATUSES = new Set([
  "new",
  "open",
  "fresh",
  "uncontacted",
  "in_progress",
  "in progress",
  "contacted",
]);

function getIstDayBounds(offsetDays = 0, explicitDateStr = "") {
  if (explicitDateStr && /^\d{4}-\d{2}-\d{2}$/.test(explicitDateStr)) {
    const [y, m, d] = explicitDateStr.split("-").map(Number);
    const start = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - IST_OFFSET_MS);
    return { start, end: new Date(start.getTime() + DAY_MS - 1) };
  }
  const now = new Date();
  const istShifted = new Date(now.getTime() + IST_OFFSET_MS);
  const todayStart = new Date(
    Date.UTC(
      istShifted.getUTCFullYear(),
      istShifted.getUTCMonth(),
      istShifted.getUTCDate(),
      0,
      0,
      0,
      0
    ) - IST_OFFSET_MS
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
  if (
    lead?.follow_up_at ||
    ["pending", "follow_up", "follow-up", "callback", "call_back", "reschedule"].includes(st)
  ) {
    return "pending";
  }
  if (OPEN_STATUSES.has(st) || !lead?.disposition) {
    return "open";
  }
  return "pending";
}

function isNotConnectedDisposition(disp) {
  return [
    "rnr",
    "not reachable",
    "busy",
    "switched off",
    "no answer",
    "failed",
    "voicemail",
  ].includes(String(disp || "").trim().toLowerCase());
}

function isConnectedCallRow(c) {
  const status = String(c?.status || "").trim().toLowerCase();
  if (["connected", "completed", "answered"].includes(status)) return true;
  if (Number(c?.duration_seconds || 0) > 0) return true;
  const disp = String(c?.disposition || "").trim();
  if (!disp || disp === "-") return false;
  return !isNotConnectedDisposition(disp);
}

function formatDuration(sec) {
  const total = Math.max(0, Math.round(Number(sec || 0)));
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}m ${rem}s`;
}

function formatHhMmSs(seconds) {
  const sec = Math.max(0, Math.round(Number(seconds || 0)));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(rem).padStart(
    2,
    "0"
  )}`;
}

function formatClock(tsValue) {
  if (!tsValue) return "-";
  const d = new Date(tsValue);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function extractCustomFormEntries(callRow = {}, linkedLead = null) {
  const entries = {};
  const candidates = [
    callRow?.form_data,
    callRow?.custom_fields,
    callRow?.form_values,
    callRow?.responses,
    callRow?.metadata?.form_data,
    callRow?.metadata?.custom_fields,
    linkedLead?.form_data,
    linkedLead?.custom_fields,
  ];

  for (const obj of candidates) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
    for (const [rawKey, rawVal] of Object.entries(obj)) {
      const key = String(rawKey || "").trim();
      if (!key) continue;
      if (rawVal === undefined || rawVal === null || rawVal === "") continue;
      if (entries[key] === undefined) {
        entries[key] =
          typeof rawVal === "object" ? JSON.stringify(rawVal) : String(rawVal);
      }
    }
  }

  return entries;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function exportRowsToCsv(filename, headers, rows) {
  const escapeCell = (val) => {
    const str = val === null || val === undefined ? "" : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.map(escapeCell).join(","),
    ...rows.map((r) => r.map(escapeCell).join(",")),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\n")], {
    type: "text/csv;charset=utf-8;",
  });
  triggerDownload(blob, filename);
}

function escapeXml(val) {
  const str = val === null || val === undefined ? "" : String(val);
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeSheetName(name, fallback = "Sheet") {
  const cleaned = String(name || fallback)
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31);
  return cleaned || fallback;
}

function exportMultiSheetWorkbook(filename, sheets = []) {
  const worksheetXml = sheets
    .map((sheet) => {
      const safeName = escapeXml(sanitizeSheetName(sheet.name, "Report"));
      const allRows = [sheet.headers || [], ...(sheet.rows || [])];
      const rowsXml = allRows
        .map((row, rIdx) => {
          const isHeader = rIdx === 0;
          const cellsXml = (row || [])
            .map((cell) => {
              const raw = cell === null || cell === undefined ? "" : String(cell);
              const isNum =
                !isHeader &&
                raw.trim() !== "" &&
                !/^[0-9]{1,2}\/[0-9]{1,2}\/[0-9]{2,4}/.test(raw.trim()) &&
                !/^[+-]?0[0-9]+/.test(raw.trim()) &&
                Number.isFinite(Number(raw)) &&
                String(Number(raw)) === raw.trim();
              const cellType = isNum ? "Number" : "String";
              const styleAttr = isHeader ? ' ss:StyleID="HeaderStyle"' : "";
              return `<Cell${styleAttr}><Data ss:Type="${cellType}">${escapeXml(raw)}</Data></Cell>`;
            })
            .join("");
          return `<Row>${cellsXml}</Row>`;
        })
        .join("");

      return `<Worksheet ss:Name="${safeName}"><Table>${rowsXml}</Table></Worksheet>`;
    })
    .join("");

  const workbookXml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Calibri" ss:Size="11"/>
    </Style>
    <Style ss:ID="HeaderStyle">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#0F172A"/>
      <Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  ${worksheetXml}
</Workbook>`;

  const blob = new Blob([workbookXml], {
    type: "application/vnd.ms-excel;charset=utf-8;",
  });
  triggerDownload(blob, filename);
}

function resolveHierarchyVisibleUsers(allUsers = [], callerProfile = null) {
  const users = Array.isArray(allUsers) ? allUsers : [];
  if (!callerProfile?.id) return users;

  const myId = String(callerProfile.id);
  const role = String(callerProfile.role || "").trim().toLowerCase();

  if (
    isTenantAdminRole(role) ||
    ["super_admin", "admin", "billing", "support", "noc", "provisioning", "platform_ops"].includes(
      role
    )
  ) {
    return users;
  }

  if (role === "agent") {
    return users.filter((u) => String(u.id) === myId);
  }

  const allowedIds = getDescendantUserIds(users, myId);
  allowedIds.add(myId);

  return users.filter((u) => allowedIds.has(String(u.id)));
}

function StatusIndicator({ active, activeLabel = "Active", inactiveLabel = "Inactive" }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 9px",
        borderRadius: 999,
        fontSize: 11.5,
        fontWeight: 700,
        background: active ? "#dcfce7" : "#fee2e2",
        color: active ? "#166534" : "#991b1b",
        border: `1px solid ${active ? "#86efac" : "#fca5a5"}`,
      }}
    >
      <span
        style={{
          width: 9,
          height: 9,
          borderRadius: "50%",
          background: active ? "#16a34a" : "#dc2626",
          display: "inline-block",
        }}
      />
      {active ? activeLabel : inactiveLabel}
    </span>
  );
}

function HorizontalBarChart({ title, subtitle, items = [], maxValue = 1 }) {
  const safeMax = Math.max(1, Number(maxValue || 1));
  const chartHeight = Math.max(70, items.length * 34 + 28);

  return (
    <div
      style={{
        padding: 14,
        borderRadius: 10,
        border: "1px solid #cbd5e1",
        background: "#ffffff",
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>{title}</div>
      {subtitle && (
        <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2, marginBottom: 8 }}>
          {subtitle}
        </div>
      )}

      {items.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b", padding: "12px 0" }}>
          No data available for current filters.
        </div>
      ) : (
        <svg
          viewBox={`0 0 600 ${chartHeight}`}
          role="img"
          aria-label={title}
          style={{ width: "100%", height: "auto", display: "block" }}
        >
          <line
            x1="150"
            y1="10"
            x2="150"
            y2={chartHeight - 12}
            stroke="#cbd5e1"
            strokeWidth="1.5"
          />
          <line
            x1="150"
            y1={chartHeight - 12}
            x2="585"
            y2={chartHeight - 12}
            stroke="#cbd5e1"
            strokeWidth="1.5"
          />
          {items.map((item, index) => {
            const y = 16 + index * 32;
            const val = Number(item.value || 0);
            const width = Math.max(4, Math.round((val / safeMax) * 350));
            return (
              <g key={`${item.label}-${index}`}>
                <text
                  x="140"
                  y={y + 13}
                  textAnchor="end"
                  fontSize="11.5"
                  fontWeight="600"
                  fill="#334155"
                >
                  {String(item.label).slice(0, 22)}
                </text>
                <rect x="156" y={y} width={width} height="17" rx="4" fill={item.color || "#2563eb"} />
                <text
                  x={164 + width}
                  y={y + 13}
                  fontSize="11.5"
                  fontWeight="700"
                  fill="#0f172a"
                >
                  {val}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

function GraphicalReportsPanel({
  summary = {},
  dispositionBreakdown = [],
  campaignBreakdown = [],
  sourceBreakdown = [],
}) {
  const funnelBars = useMemo(
    () => [
      { label: "Open Leads", value: summary.open_leads || 0, color: "#2563eb" },
      { label: "Pending / Follow-Up", value: summary.pending_leads || 0, color: "#d97706" },
      { label: "Completed / Closed", value: summary.completed_leads || 0, color: "#16a34a" },
      { label: "Unassigned Leads", value: summary.unassigned_leads || 0, color: "#64748b" },
    ],
    [summary]
  );

  const dispositionBars = useMemo(
    () =>
      (dispositionBreakdown || []).slice(0, 6).map((d, idx) => ({
        label: d.disposition,
        value: d.total_calls || 0,
        color: ["#0d9488", "#2563eb", "#7c3aed", "#ea580c", "#16a34a", "#dc2626"][idx % 6],
      })),
    [dispositionBreakdown]
  );

  const campaignBars = useMemo(
    () =>
      (campaignBreakdown || []).slice(0, 6).map((c) => ({
        label: c.campaign_name,
        value: c.total_calls || c.total_leads || 0,
        color: "#1d4ed8",
      })),
    [campaignBreakdown]
  );

  const sourceBars = useMemo(
    () =>
      (sourceBreakdown || []).slice(0, 6).map((s) => ({
        label: s.source,
        value: s.filtered_leads ?? s.total_leads ?? 0,
        color: "#0f766e",
      })),
    [sourceBreakdown]
  );

  const funnelMax = Math.max(1, ...funnelBars.map((i) => i.value));
  const dispMax = Math.max(1, ...dispositionBars.map((i) => i.value));
  const campMax = Math.max(1, ...campaignBars.map((i) => i.value));
  const sourceMax = Math.max(1, ...sourceBars.map((i) => i.value));

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
        gap: 14,
        marginBottom: 20,
      }}
    >
      <HorizontalBarChart
        title="🗂️ Lead Funnel & Workload Graph"
        subtitle="Breakdown of open, follow-up pending, closed, and unassigned leads"
        items={funnelBars}
        maxValue={funnelMax}
      />
      <HorizontalBarChart
        title="🏷️ Top Dispositions Graph"
        subtitle="Call count across top call outcomes"
        items={dispositionBars}
        maxValue={dispMax}
      />
      <HorizontalBarChart
        title="📊 Campaign Activity Graph"
        subtitle="Call / lead volume across top campaigns"
        items={campaignBars}
        maxValue={campMax}
      />
      <HorizontalBarChart
        title="📥 Source Lead Intake Graph"
        subtitle="Leads by acquisition source in current scope"
        items={sourceBars}
        maxValue={sourceMax}
      />
    </div>
  );
}

export default function ReportsSection({
  reportData,
  profile,
  leads = [],
  callLogs = [],
  teamUsers = [],
  activeProjects = [],
}) {
  const [activeReportTab, setActiveReportTab] = useState("overview");
  const [selectedUserId, setSelectedUserId] = useState("all");
  const [selectedProjectId, setSelectedProjectId] = useState("all");
  const [selectedSource, setSelectedSource] = useState("all");
  const [selectedDisposition, setSelectedDisposition] = useState("all");
  const [selectedCallConnectivity, setSelectedCallConnectivity] = useState("all");
  const [selectedStatus, setSelectedStatus] = useState("all");
  const [minDurationFilter, setMinDurationFilter] = useState("0");
  const [onlyScheduledFollowups, setOnlyScheduledFollowups] = useState(false);

  const [trackingFilter, setTrackingFilter] = useState("all");
  const [trackingSearch, setTrackingSearch] = useState("");

  const [datePreset, setDatePreset] = useState("all_time");
  const [previousDayDate, setPreviousDayDate] = useState(getDefaultPreviousDayYmd);
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [callSearch, setCallSearch] = useState("");

  const scheduleStorageKey = useMemo(() => {
    const tKey = profile?.tenant_id || "global";
    const uKey = profile?.id || "anon";
    return `s2c_report_schedules_${tKey}_${uKey}`;
  }, [profile?.tenant_id, profile?.id]);

  const [schedules, setSchedules] = useState([]);
  const [scheduleName, setScheduleName] = useState("");
  const [scheduleFrequency, setScheduleFrequency] = useState("daily");
  const [scheduleTimeIst, setScheduleTimeIst] = useState("09:00");
  const [scheduleFormat, setScheduleFormat] = useState("multisheet_xls");
  const [scheduleNotice, setScheduleNotice] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(scheduleStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setSchedules(parsed);
      }
    } catch {
      // Ignore storage read errors
    }
  }, [scheduleStorageKey]);

  const persistSchedules = (nextList) => {
    setSchedules(nextList);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(scheduleStorageKey, JSON.stringify(nextList));
      } catch {
        // Ignore storage write errors
      }
    }
  };

  const role = String(profile?.role || "").trim().toLowerCase();
  const isTenantAdmin = isTenantAdminRole(role);
  const isFullTenantViewer =
    isTenantAdmin ||
    ["super_admin", "admin", "billing", "support", "noc", "provisioning", "platform_ops"].includes(
      role
    );
  const isAgentRole = role === "agent";

  const visibleUsers = useMemo(() => {
    const baseList = Array.isArray(teamUsers) ? [...teamUsers] : [];
    if (profile?.id && !baseList.some((u) => String(u.id) === String(profile.id))) {
      baseList.unshift(profile);
    }
    return resolveHierarchyVisibleUsers(baseList, profile);
  }, [teamUsers, profile]);

  const visibleUserIds = useMemo(
    () => new Set(visibleUsers.map((u) => String(u.id))),
    [visibleUsers]
  );

  const userById = useMemo(() => {
    const map = {};
    for (const u of visibleUsers) {
      map[String(u.id)] = u;
    }
    return map;
  }, [visibleUsers]);

  const projectNameById = useMemo(() => {
    const map = {};
    for (const p of activeProjects || []) {
      if (p?.id) map[String(p.id)] = p.name || p.title || String(p.id);
    }
    return map;
  }, [activeProjects]);

  const leadById = useMemo(() => {
    const map = {};
    for (const l of leads || []) {
      if (l?.id) map[String(l.id)] = l;
    }
    return map;
  }, [leads]);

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

  const dispositionOptions = useMemo(() => {
    const set = new Set();
    for (const c of callLogs || []) {
      const d = String(c?.disposition || "").trim();
      if (d && d !== "-") set.add(d);
    }
    for (const l of leads || []) {
      const d = String(l?.disposition || "").trim();
      if (d && d !== "-") set.add(d);
    }
    for (const k of Object.keys(reportData?.dispositions || {})) {
      if (k && k !== "-") set.add(String(k));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [callLogs, leads, reportData?.dispositions]);

  const statusOptions = useMemo(() => {
    const set = new Set();
    for (const l of leads || []) {
      const s = String(l?.status || "").trim();
      if (s) set.add(s);
    }
    for (const c of callLogs || []) {
      const s = String(c?.status || "").trim();
      if (s) set.add(s);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [leads, callLogs]);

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

  const hierarchyLeads = useMemo(() => {
    const allLeads = Array.isArray(leads) ? leads : [];
    if (isFullTenantViewer) return allLeads;
    if (isAgentRole) {
      return allLeads.filter(
        (l) => l?.assigned_to && String(l.assigned_to) === String(profile?.id)
      );
    }
    return allLeads.filter(
      (l) => l?.assigned_to && visibleUserIds.has(String(l.assigned_to))
    );
  }, [leads, isFullTenantViewer, isAgentRole, profile?.id, visibleUserIds]);

  const userAndProjectScopedLeads = useMemo(() => {
    return hierarchyLeads.filter((l) => {
      if (selectedProjectId !== "all" && String(l.project_id) !== String(selectedProjectId)) {
        return false;
      }
      if (selectedUserId !== "all") {
        if (selectedUserId === "__unassigned__") {
          return isFullTenantViewer && !l.assigned_to;
        }
        if (String(l.assigned_to || "") !== String(selectedUserId)) {
          return false;
        }
      }
      if (
        selectedDisposition !== "all" &&
        String(l.disposition || "").trim().toLowerCase() !==
          selectedDisposition.toLowerCase()
      ) {
        return false;
      }
      if (
        selectedStatus !== "all" &&
        String(l.status || "").trim().toLowerCase() !== selectedStatus.toLowerCase()
      ) {
        return false;
      }
      if (onlyScheduledFollowups && !l.follow_up_at) {
        return false;
      }
      return true;
    });
  }, [
    hierarchyLeads,
    selectedProjectId,
    selectedUserId,
    isFullTenantViewer,
    selectedDisposition,
    selectedStatus,
    onlyScheduledFollowups,
  ]);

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

  const normalizedCallRecords = useMemo(() => {
    const rawLogs =
      Array.isArray(callLogs) && callLogs.length > 0
        ? callLogs
        : Array.isArray(reportData?.recent_calls)
        ? reportData.recent_calls
        : [];

    const minDur = Math.max(0, Number(minDurationFilter || 0));

    if (rawLogs.length > 0) {
      return rawLogs
        .map((c, idx) => {
          const linkedLead = c.lead_id ? leadById[String(c.lead_id)] : null;
          const actorId =
            c.agent_id ||
            c.user_id ||
            c.created_by ||
            c.assigned_to ||
            linkedLead?.assigned_to ||
            "";
          const projectId = c.project_id || linkedLead?.project_id || "";
          const source = String(c.source || linkedLead?.source || "").trim();
          const durationSeconds = Number(c.duration_seconds || 0);
          const customFormData = extractCustomFormEntries(c, linkedLead);
          return {
            id: c.id || `${c.phone || "call"}-${c.created_at || idx}`,
            lead_id: c.lead_id || linkedLead?.id || "",
            created_at: c.created_at,
            phone: c.phone || linkedLead?.phone || "-",
            lead_name: linkedLead?.name || c.lead_name || "-",
            user_id: actorId ? String(actorId) : "",
            project_id: projectId ? String(projectId) : "",
            source: source || "Direct / Unknown",
            provider: c.provider || "smartcall",
            status: c.status || "-",
            disposition: c.disposition || "-",
            duration_seconds: durationSeconds,
            follow_up_at: c.follow_up_at || linkedLead?.follow_up_at || "",
            notes: c.notes || "-",
            custom_form_data: customFormData,
            connected: isConnectedCallRow(c),
          };
        })
        .filter((c) => {
          if (!isFullTenantViewer) {
            if (!c.user_id || !visibleUserIds.has(c.user_id)) return false;
          }
          if (selectedProjectId !== "all" && c.project_id !== String(selectedProjectId)) {
            return false;
          }
          if (selectedUserId !== "all") {
            if (selectedUserId === "__unassigned__") {
              return isFullTenantViewer && !c.user_id;
            }
            if (c.user_id !== String(selectedUserId)) {
              return false;
            }
          }
          if (
            selectedSource !== "all" &&
            c.source.toLowerCase() !== selectedSource.toLowerCase()
          ) {
            return false;
          }
          if (
            selectedDisposition !== "all" &&
            String(c.disposition || "").trim().toLowerCase() !==
              selectedDisposition.toLowerCase()
          ) {
            return false;
          }
          if (selectedCallConnectivity === "connected" && !c.connected) {
            return false;
          }
          if (selectedCallConnectivity === "not_connected" && c.connected) {
            return false;
          }
          if (
            selectedStatus !== "all" &&
            String(c.status || "").trim().toLowerCase() !== selectedStatus.toLowerCase()
          ) {
            return false;
          }
          if (minDur > 0 && Number(c.duration_seconds || 0) < minDur) {
            return false;
          }
          if (onlyScheduledFollowups && !c.follow_up_at) {
            return false;
          }
          if (!inDateRange(c.created_at, activeRange.start, activeRange.end)) {
            return false;
          }
          return true;
        });
    }

    const derived = [];
    for (const l of scopedLeads) {
      const st = String(l.status || "new");
      const callTime = l.last_called_at || l.created_at;
      if (l.last_called_at || (st !== "new" && l.disposition)) {
        const dur = Number(l.call_duration || l.custom_fields?.call_duration || 0) || 0;
        const connected = !isNotConnectedDisposition(l.disposition);
        if (minDur > 0 && dur < minDur) continue;
        if (selectedCallConnectivity === "connected" && !connected) continue;
        if (selectedCallConnectivity === "not_connected" && connected) continue;
        derived.push({
          id: l.id,
          lead_id: l.id,
          created_at: callTime,
          phone: l.phone || "-",
          lead_name: l.name || "-",
          user_id: l.assigned_to ? String(l.assigned_to) : "",
          project_id: l.project_id ? String(l.project_id) : "",
          source: String(l.source || "").trim() || "Direct / Unknown",
          provider: l.source || "smartcall",
          status: st,
          disposition: l.disposition || "-",
          duration_seconds: dur,
          follow_up_at: l.follow_up_at || "",
          notes: l.notes || "-",
          custom_form_data: extractCustomFormEntries({}, l),
          connected,
        });
      }
    }
    return derived.sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );
  }, [
    callLogs,
    reportData?.recent_calls,
    leadById,
    isFullTenantViewer,
    visibleUserIds,
    selectedProjectId,
    selectedUserId,
    selectedSource,
    selectedDisposition,
    selectedCallConnectivity,
    selectedStatus,
    minDurationFilter,
    onlyScheduledFollowups,
    activeRange,
    scopedLeads,
  ]);

  const agentTrackingReport = useMemo(() => {
    const today = getIstDayBounds(0);
    const nowMs = Date.now();
    const rawLogs = Array.isArray(callLogs) ? callLogs : [];

    const scopedUsers = visibleUsers.filter((u) => {
      if (!u?.id) return false;
      if (selectedUserId !== "all" && selectedUserId !== "__unassigned__") {
        return String(u.id) === String(selectedUserId);
      }
      return true;
    });

    const rows = scopedUsers.map((u) => {
      const uid = String(u.id);
      const userTodayCalls = rawLogs.filter((c) => {
        const linkedLead = c.lead_id ? leadById[String(c.lead_id)] : null;
        const actorId = String(
          c.agent_id || c.user_id || c.created_by || c.assigned_to || linkedLead?.assigned_to || ""
        );
        if (actorId !== uid) return false;
        if (selectedProjectId !== "all") {
          const pid = String(c.project_id || linkedLead?.project_id || "");
          if (pid !== String(selectedProjectId)) return false;
        }
        return inDateRange(c.created_at, today.start, today.end);
      });

      const callTimes = userTodayCalls
        .map((c) => new Date(c.created_at).getTime())
        .filter((t) => !Number.isNaN(t))
        .sort((a, b) => a - b);

      const firstCallMs = callTimes.length > 0 ? callTimes[0] : null;
      const lastCallMs = callTimes.length > 0 ? callTimes[callTimes.length - 1] : null;

      const lastSeenTodayMs =
        u.last_seen_at && inDateRange(u.last_seen_at, today.start, today.end)
          ? new Date(u.last_seen_at).getTime()
          : 0;
      const lastLoginTodayMs =
        u.last_login_at && inDateRange(u.last_login_at, today.start, today.end)
          ? new Date(u.last_login_at).getTime()
          : 0;

      const latestActivityMs = Math.max(lastCallMs || 0, lastSeenTodayMs, lastLoginTodayMs);

      const loggedInToday =
        callTimes.length > 0 ||
        lastSeenTodayMs > 0 ||
        lastLoginTodayMs > 0 ||
        uid === String(profile?.id || "");

      const active15Min = latestActivityMs > 0 && nowMs - latestActivityMs <= FIFTEEN_MIN_MS;
      const active1Hour = latestActivityMs > 0 && nowMs - latestActivityMs <= ONE_HOUR_MS;

      const connectedCalls = userTodayCalls.filter((c) => isConnectedCallRow(c)).length;
      const totalCalls = userTodayCalls.length;
      const notConnectedCalls = Math.max(0, totalCalls - connectedCalls);
      const totalTalktime = userTodayCalls.reduce(
        (sum, c) => sum + Number(c.duration_seconds || 0),
        0
      );

      return {
        user_id: uid,
        user_code: u.user_id || "-",
        email: u.email || "-",
        name: u.full_name || u.email || uid,
        role: u.role || "agent",
        loggedInToday,
        active15Min,
        active1Hour,
        firstCallAt: firstCallMs ? new Date(firstCallMs).toISOString() : null,
        lastCallAt: lastCallMs ? new Date(lastCallMs).toISOString() : null,
        totalCalls,
        connectedCalls,
        notConnectedCalls,
        totalTalktime,
      };
    });

    const totalCount = rows.length;
    const loggedInCount = rows.filter((r) => r.loggedInToday).length;
    const notLoggedInCount = Math.max(0, totalCount - loggedInCount);
    const active15Count = rows.filter((r) => r.active15Min).length;
    const active1hCount = rows.filter((r) => r.active1Hour).length;
    const inactive1hCount = Math.max(0, totalCount - active1hCount);

    return {
      rows: rows.sort(
        (a, b) =>
          Number(b.active15Min) - Number(a.active15Min) ||
          Number(b.active1Hour) - Number(a.active1Hour) ||
          Number(b.loggedInToday) - Number(a.loggedInToday) ||
          a.name.localeCompare(b.name)
      ),
      totalCount,
      loggedInCount,
      notLoggedInCount,
      active15Count,
      active1hCount,
      inactive1hCount,
    };
  }, [visibleUsers, callLogs, leadById, selectedUserId, selectedProjectId, profile?.id]);

  const filteredTrackingRows = useMemo(() => {
    const q = trackingSearch.trim().toLowerCase();
    return agentTrackingReport.rows.filter((r) => {
      if (trackingFilter === "logged_in" && !r.loggedInToday) return false;
      if (trackingFilter === "not_logged_in" && r.loggedInToday) return false;
      if (trackingFilter === "active_15m" && !r.active15Min) return false;
      if (trackingFilter === "active_1h" && !r.active1Hour) return false;
      if (trackingFilter === "inactive" && r.active1Hour) return false;
      if (!q) return true;
      return (
        String(r.name || "").toLowerCase().includes(q) ||
        String(r.email || "").toLowerCase().includes(q) ||
        String(r.user_code || "").toLowerCase().includes(q) ||
        String(r.role || "").toLowerCase().includes(q)
      );
    });
  }, [agentTrackingReport.rows, trackingFilter, trackingSearch]);

  const customFormFieldKeys = useMemo(() => {
    const keys = new Set();
    for (const rec of normalizedCallRecords) {
      for (const k of Object.keys(rec.custom_form_data || {})) {
        keys.add(k);
      }
    }
    return Array.from(keys).sort((a, b) => a.localeCompare(b));
  }, [normalizedCallRecords]);

  const transactionRows = useMemo(() => {
    return normalizedCallRecords.map((c) => {
      const u = c.user_id ? userById[c.user_id] : null;
      return {
        transaction_id: c.id,
        call_time: c.created_at ? new Date(c.created_at).toLocaleString() : "-",
        lead_id: c.lead_id || "-",
        lead_name: c.lead_name || "-",
        phone: c.phone || "-",
        campaign_name: c.project_id ? projectNameById[c.project_id] || c.project_id : "-",
        source: c.source || "-",
        user_name: u ? u.full_name || u.user_id || u.email : "-",
        user_role: u?.role || "-",
        call_status: c.status || "-",
        disposition_outcome: c.disposition || "-",
        duration_seconds: c.duration_seconds || 0,
        follow_up_at: c.follow_up_at ? new Date(c.follow_up_at).toLocaleString() : "-",
        notes: c.notes || "-",
        custom_form_data: c.custom_form_data || {},
      };
    });
  }, [normalizedCallRecords, userById, projectNameById]);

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
          campaign_name:
            projectNameById[pid] ||
            (pid === "__unassigned_campaign__" ? "General / Unassigned Campaign" : pid),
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
    }

    for (const c of normalizedCallRecords) {
      const pid = String(c.project_id || "__unassigned_campaign__");
      if (!map.has(pid)) continue;
      const row = map.get(pid);
      row.total_calls += 1;
      if (c.connected) row.connected_calls += 1;
    }

    return Array.from(map.values()).sort(
      (a, b) => b.total_leads - a.total_leads || a.campaign_name.localeCompare(b.campaign_name)
    );
  }, [
    activeProjects,
    selectedProjectId,
    sourceScopedLeads,
    activeRange,
    projectNameById,
    normalizedCallRecords,
  ]);

  const agentBreakdown = useMemo(() => {
    const map = new Map();

    for (const u of visibleUsers) {
      if (!u?.id) continue;
      if (selectedUserId !== "all" && String(u.id) !== String(selectedUserId)) continue;
      map.set(String(u.id), {
        user_id: String(u.id),
        user_code: u.user_id || "-",
        name: u.full_name || u.email || String(u.id),
        role: u.role || "-",
        assigned_leads: 0,
        open_leads: 0,
        pending_leads: 0,
        completed_leads: 0,
        total_calls: 0,
        connected_calls: 0,
        total_duration: 0,
      });
    }

    for (const l of scopedLeads) {
      const uid = l.assigned_to ? String(l.assigned_to) : "";
      if (!uid || !visibleUserIds.has(uid)) continue;
      if (!map.has(uid)) continue;
      const row = map.get(uid);
      row.assigned_leads += 1;
      const bucket = classifyLeadBucket(l);
      if (bucket === "completed") row.completed_leads += 1;
      else if (bucket === "pending") row.pending_leads += 1;
      else row.open_leads += 1;
    }

    for (const c of normalizedCallRecords) {
      const uid = c.user_id || "";
      if (!uid || !visibleUserIds.has(uid)) continue;
      if (!map.has(uid)) continue;
      const row = map.get(uid);
      row.total_calls += 1;
      if (c.connected) row.connected_calls += 1;
      row.total_duration += Number(c.duration_seconds || 0);
    }

    if (isFullTenantViewer && (selectedUserId === "all" || selectedUserId === "__unassigned__")) {
      const unassignedLeadsCount = scopedLeads.filter((l) => !l.assigned_to).length;
      const unassignedCalls = normalizedCallRecords.filter((c) => !c.user_id);
      if (unassignedLeadsCount > 0 || unassignedCalls.length > 0) {
        const uConn = unassignedCalls.filter((c) => c.connected).length;
        const uDur = unassignedCalls.reduce((s, c) => s + Number(c.duration_seconds || 0), 0);
        map.set("__unassigned__", {
          user_id: "__unassigned__",
          user_code: "-",
          name: "Unassigned Pool",
          role: "unassigned",
          assigned_leads: unassignedLeadsCount,
          open_leads: scopedLeads.filter(
            (l) => !l.assigned_to && classifyLeadBucket(l) === "open"
          ).length,
          pending_leads: scopedLeads.filter(
            (l) => !l.assigned_to && classifyLeadBucket(l) === "pending"
          ).length,
          completed_leads: scopedLeads.filter(
            (l) => !l.assigned_to && classifyLeadBucket(l) === "completed"
          ).length,
          total_calls: unassignedCalls.length,
          connected_calls: uConn,
          total_duration: uDur,
        });
      }
    }

    return Array.from(map.values())
      .map((r) => ({
        ...r,
        connect_rate: r.total_calls > 0 ? Math.round((r.connected_calls / r.total_calls) * 100) : 0,
        avg_duration: r.total_calls > 0 ? Math.round(r.total_duration / r.total_calls) : 0,
      }))
      .sort((a, b) => b.total_calls - a.total_calls || b.assigned_leads - a.assigned_leads);
  }, [
    visibleUsers,
    visibleUserIds,
    selectedUserId,
    scopedLeads,
    normalizedCallRecords,
    isFullTenantViewer,
  ]);

  const dispositionBreakdown = useMemo(() => {
    const map = new Map();
    for (const c of normalizedCallRecords) {
      const disp = String(c.disposition || "").trim() || "Unassigned";
      if (!map.has(disp)) {
        map.set(disp, {
          disposition: disp,
          total_calls: 0,
          connected_calls: 0,
          not_connected_calls: 0,
          total_duration: 0,
        });
      }
      const row = map.get(disp);
      row.total_calls += 1;
      if (c.connected) row.connected_calls += 1;
      else row.not_connected_calls += 1;
      row.total_duration += Number(c.duration_seconds || 0);
    }

    const total = normalizedCallRecords.length;
    return Array.from(map.values())
      .map((r) => ({
        ...r,
        share_pct: total > 0 ? Math.round((r.total_calls / total) * 100) : 0,
        avg_duration: r.total_calls > 0 ? Math.round(r.total_duration / r.total_calls) : 0,
      }))
      .sort((a, b) => b.total_calls - a.total_calls);
  }, [normalizedCallRecords]);

  const computedStats = useMemo(() => {
    const today = getIstDayBounds(0);
    const yesterday = getIstDayBounds(-1);

    let assignedLeads = 0;
    let unassignedLeads = 0;
    let openLeads = 0;
    let pendingLeads = 0;
    let completedLeads = 0;
    let scheduledFollowups = 0;
    const leadStatuses = {};

    for (const l of scopedLeads) {
      const st = String(l.status || "new");
      leadStatuses[st] = (leadStatuses[st] || 0) + 1;

      if (l.assigned_to) assignedLeads += 1;
      else unassignedLeads += 1;

      if (l.follow_up_at && !COMPLETED_STATUSES.has(st.toLowerCase())) {
        scheduledFollowups += 1;
      }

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

    const totalCalls = normalizedCallRecords.length;
    const connectedCalls = normalizedCallRecords.filter((c) => c.connected).length;
    const totalDuration = normalizedCallRecords.reduce(
      (acc, c) => acc + Number(c.duration_seconds || 0),
      0
    );

    const dispositions = {};
    for (const d of dispositionBreakdown) {
      dispositions[d.disposition] = d.total_calls;
    }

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
      recentCalls: normalizedCallRecords,
    };
  }, [scopedLeads, sourceScopedLeads, normalizedCallRecords, dispositionBreakdown]);

  const filteredCallLogsForTab = useMemo(() => {
    const q = callSearch.trim().toLowerCase();
    if (!q) return normalizedCallRecords;
    return normalizedCallRecords.filter((c) => {
      const u = c.user_id ? userById[c.user_id] : null;
      const userName = u ? `${u.full_name || ""} ${u.user_id || ""} ${u.email || ""}` : "";
      const campName = c.project_id ? projectNameById[c.project_id] || "" : "";
      const customText = Object.entries(c.custom_form_data || {})
        .map(([k, v]) => `${k} ${v}`)
        .join(" ");
      return (
        String(c.phone || "").toLowerCase().includes(q) ||
        String(c.lead_name || "").toLowerCase().includes(q) ||
        String(c.disposition || "").toLowerCase().includes(q) ||
        String(c.status || "").toLowerCase().includes(q) ||
        String(c.notes || "").toLowerCase().includes(q) ||
        userName.toLowerCase().includes(q) ||
        campName.toLowerCase().includes(q) ||
        customText.toLowerCase().includes(q)
      );
    });
  }, [normalizedCallRecords, callSearch, userById, projectNameById]);

  const { summary, dispositions, leadStatuses, recentCalls } = computedStats;
  const dateStamp = new Date().toISOString().slice(0, 10);

  function buildTransactionCsvPayload(rowsToExport = transactionRows) {
    const baseHeaders = [
      "Transaction ID",
      "Call Time",
      "Lead ID",
      "Lead Name",
      "Phone",
      "Campaign",
      "Source",
      "User",
      "Role",
      "Call Status",
      "Disposition Outcome",
      "Duration (s)",
      "Follow-Up At",
      "Notes",
    ];
    const dynamicHeaders = customFormFieldKeys.map((k) => `Form: ${k}`);
    const csvRows = rowsToExport.map((r) => [
      r.transaction_id,
      r.call_time,
      r.lead_id,
      r.lead_name,
      r.phone,
      r.campaign_name,
      r.source,
      r.user_name,
      r.user_role,
      r.call_status,
      r.disposition_outcome,
      r.duration_seconds,
      r.follow_up_at,
      r.notes,
      ...customFormFieldKeys.map((k) => r.custom_form_data?.[k] ?? ""),
    ]);

    return {
      headers: [...baseHeaders, ...dynamicHeaders],
      rows: csvRows,
    };
  }

  function handleDownloadTransactionsAndFormCsv(rowsToExport = transactionRows) {
    const payload = buildTransactionCsvPayload(rowsToExport);
    exportRowsToCsv(
      `call-transactions-disposition-form-${dateStamp}.csv`,
      payload.headers,
      payload.rows
    );
  }

  function handleDownloadMultiSheetWorkbook(customPrefix = "crm-multi-sheet-report") {
    const txPayload = buildTransactionCsvPayload(transactionRows);

    exportMultiSheetWorkbook(`${customPrefix}-${dateStamp}.xls`, [
      {
        name: "Agent Tracking",
        headers: [
          "User ID",
          "Name",
          "Email",
          "Role",
          "Logged In Today",
          "Last 15 Mins",
          "Last 1 Hour",
          "First Call Time",
          "Last Call Time",
          "Connected Calls",
          "Not Connected Calls",
          "Total Talktime",
        ],
        rows: agentTrackingReport.rows.map((r) => [
          r.user_code,
          r.name,
          r.email,
          r.role,
          r.loggedInToday ? "Yes" : "No",
          r.active15Min ? "Green" : "Red",
          r.active1Hour ? "Green" : "Red",
          r.firstCallAt ? formatClock(r.firstCallAt) : "-",
          r.lastCallAt ? formatClock(r.lastCallAt) : "-",
          r.connectedCalls,
          r.notConnectedCalls,
          formatHhMmSs(r.totalTalktime),
        ]),
      },
      {
        name: "Summary & Hierarchy",
        headers: [
          "User ID",
          "Name",
          "Role",
          "Assigned Leads",
          "Open",
          "Pending",
          "Completed",
          "Total Calls",
          "Connected",
          "Connect %",
          "Talk Time (s)",
          "Avg Duration (s)",
        ],
        rows: agentBreakdown.map((r) => [
          r.user_code,
          r.name,
          r.role,
          r.assigned_leads,
          r.open_leads,
          r.pending_leads,
          r.completed_leads,
          r.total_calls,
          r.connected_calls,
          `${r.connect_rate}%`,
          r.total_duration,
          r.avg_duration,
        ]),
      },
      {
        name: "Transactions & Forms",
        headers: txPayload.headers,
        rows: txPayload.rows,
      },
      {
        name: "Campaign-Wise",
        headers: [
          "Campaign",
          "Total Leads",
          "Today Added",
          "Yesterday Added",
          "Assigned",
          "Unassigned",
          "Open",
          "Pending",
          "Completed",
          "Total Calls",
          "Connected Calls",
        ],
        rows: campaignBreakdown.map((r) => [
          r.campaign_name,
          r.total_leads,
          r.today_added,
          r.yesterday_added,
          r.assigned_leads,
          r.unassigned_leads,
          r.open_leads,
          r.pending_leads,
          r.completed_leads,
          r.total_calls,
          r.connected_calls,
        ]),
      },
      {
        name: "Source-Wise",
        headers: [
          "Source",
          "Today Added",
          "Yesterday Added",
          "Previous Day",
          "Selected Period",
          "Total Leads",
          "Assigned",
          "Unassigned",
          "Open",
          "Pending",
          "Completed",
        ],
        rows: sourceBreakdown.map((r) => [
          r.source,
          r.today_added,
          r.yesterday_added,
          r.previous_day_added,
          r.filtered_leads,
          r.total_leads,
          r.assigned_leads,
          r.unassigned_leads,
          r.open_leads,
          r.pending_leads,
          r.completed_leads,
        ]),
      },
      {
        name: "Dispositions",
        headers: [
          "Disposition",
          "Total Calls",
          "Share %",
          "Connected Calls",
          "Not Connected Calls",
          "Avg Duration (s)",
        ],
        rows: dispositionBreakdown.map((r) => [
          r.disposition,
          r.total_calls,
          `${r.share_pct}%`,
          r.connected_calls,
          r.not_connected_calls,
          r.avg_duration,
        ]),
      },
      {
        name: "Call Logs",
        headers: [
          "Time",
          "Lead",
          "Phone",
          "Campaign",
          "Source",
          "User",
          "Status",
          "Disposition",
          "Duration (s)",
          "Notes",
        ],
        rows: normalizedCallRecords.map((c) => {
          const u = c.user_id ? userById[c.user_id] : null;
          return [
            c.created_at ? new Date(c.created_at).toLocaleString() : "-",
            c.lead_name || "-",
            c.phone || "-",
            c.project_id ? projectNameById[c.project_id] || c.project_id : "-",
            c.source || "-",
            u ? u.full_name || u.user_id || u.email : "-",
            c.status || "-",
            c.disposition || "-",
            c.duration_seconds || 0,
            c.notes || "-",
          ];
        }),
      },
    ]);
  }

  function handleResetAllFilters() {
    setSelectedUserId("all");
    setSelectedProjectId("all");
    setSelectedSource("all");
    setSelectedDisposition("all");
    setSelectedCallConnectivity("all");
    setSelectedStatus("all");
    setMinDurationFilter("0");
    setOnlyScheduledFollowups(false);
    setDatePreset("all_time");
    setCustomStart("");
    setCustomEnd("");
    setCallSearch("");
    setTrackingFilter("all");
    setTrackingSearch("");
  }

  function handleAddSchedule(e) {
    e.preventDefault();
    const trimmedName =
      scheduleName.trim() || `${scheduleFrequency.toUpperCase()} Report (${scheduleTimeIst} IST)`;
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: trimmedName,
      frequency: scheduleFrequency,
      timeIst: scheduleTimeIst || "09:00",
      format: scheduleFormat,
      active: true,
      filtersSnapshot: {
        datePreset,
        selectedUserId,
        selectedProjectId,
        selectedSource,
        selectedDisposition,
        selectedCallConnectivity,
        selectedStatus,
        minDurationFilter,
        onlyScheduledFollowups,
      },
      lastRunAt: null,
    };
    persistSchedules([entry, ...schedules]);
    setScheduleName("");
    setScheduleNotice(`Saved schedule "${entry.name}".`);
  }

  function handleRunScheduleNow(sched) {
    const slug = (sched.name || "scheduled-report")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    if (sched.format === "csv_transactions_form") {
      const payload = buildTransactionCsvPayload(transactionRows);
      exportRowsToCsv(`${slug || "transactions"}-${dateStamp}.csv`, payload.headers, payload.rows);
    } else {
      handleDownloadMultiSheetWorkbook(slug || "multi-sheet-report");
    }
    const updated = schedules.map((item) =>
      item.id === sched.id ? { ...item, lastRunAt: new Date().toLocaleString() } : item
    );
    persistSchedules(updated);
    setScheduleNotice(`Exported "${sched.name}" now (${transactionRows.length} transactions).`);
  }

  function handleToggleSchedule(id) {
    persistSchedules(
      schedules.map((item) => (item.id === id ? { ...item, active: !item.active } : item))
    );
  }

  function handleDeleteSchedule(id) {
    persistSchedules(schedules.filter((item) => item.id !== id));
  }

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
    { id: "graphical_charts", label: "Graphical Charts" },
    {
      id: "agent_tracking",
      label: `Agent Tracking (${agentTrackingReport.loggedInCount}/${agentTrackingReport.totalCount} Logged In)`,
    },
    { id: "campaign", label: `Campaign-Wise (${campaignBreakdown.length})` },
    {
      id: "agent",
      label: isAgentRole ? "My Performance" : `Team & Agent Detail (${agentBreakdown.length})`,
    },
    { id: "source", label: `Source-Wise (${sourceBreakdown.length})` },
    { id: "disposition", label: `Dispositions (${dispositionBreakdown.length})` },
    {
      id: "transactions",
      label: `Transaction & Form Detail (${transactionRows.length})`,
    },
    { id: "call_logs", label: `Call Logs (${normalizedCallRecords.length})` },
    { id: "workload", label: "Workload & Funnel" },
    { id: "scheduled_exports", label: `Scheduled Exports (${schedules.length})` },
  ];

  const hierarchySubtitle = useMemo(() => {
    if (isFullTenantViewer) {
      return `Admin View — showing all tenant hierarchy users (${visibleUsers.length} user(s))`;
    }
    if (role === "supervisor") {
      return `Supervisor View — showing your own report and downward team hierarchy (${visibleUsers.length} visible)`;
    }
    if (role === "team_leader" || role === "team_lead") {
      return `Team Leader View — showing your own report and downward team hierarchy (${visibleUsers.length} visible)`;
    }
    if (isAgentRole) {
      return "Agent View — showing your personal call & lead report";
    }
    return "Showing report for your downward hierarchy scope";
  }, [isFullTenantViewer, role, isAgentRole, visibleUsers.length]);

  const trackingChartSeries = [
    { label: "Logged In Today", count: agentTrackingReport.loggedInCount, color: "#2563eb" },
    { label: "Active (15m)", count: agentTrackingReport.active15Count, color: "#16a34a" },
    { label: "Active (1h)", count: agentTrackingReport.active1hCount, color: "#0d9488" },
    { label: "Inactive (1h)", count: agentTrackingReport.inactive1hCount, color: "#dc2626" },
    { label: "Not Logged In", count: agentTrackingReport.notLoggedInCount, color: "#64748b" },
  ];
  const trackingMax = Math.max(1, agentTrackingReport.totalCount);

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
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>{hierarchySubtitle}</div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            onClick={() => handleDownloadMultiSheetWorkbook("crm-multi-sheet-report")}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border: "1px solid #1e40af",
              background: "#1d4ed8",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            📊 Export Multi-Sheet (.xls)
          </button>

          <button
            type="button"
            onClick={() => handleDownloadTransactionsAndFormCsv(transactionRows)}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border: "1px solid #0f766e",
              background: "#0d9488",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            ⬇️ Transaction + Form CSV ({transactionRows.length})
          </button>
        </div>
      </div>

      {/* Primary & Advanced Filters Bar */}
      <div
        style={{
          padding: 12,
          borderRadius: 10,
          border: "1px solid #e2e8f0",
          background: "#f8fafc",
          marginBottom: 16,
          display: "grid",
          gap: 10,
        }}
      >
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

          {!isAgentRole && (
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
              <option value="all">All Visible Users ({visibleUsers.length})</option>
              {isFullTenantViewer && <option value="__unassigned__">Unassigned Leads</option>}
              {visibleUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name || u.email} {u.user_id ? `(${u.user_id})` : ""} — {u.role}
                </option>
              ))}
            </select>
          )}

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

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select
            value={selectedDisposition}
            onChange={(e) => setSelectedDisposition(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
            }}
          >
            <option value="all">All Dispositions ({dispositionOptions.length})</option>
            {dispositionOptions.map((disp) => (
              <option key={disp} value={disp}>
                {disp}
              </option>
            ))}
          </select>

          <select
            value={selectedCallConnectivity}
            onChange={(e) => setSelectedCallConnectivity(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
            }}
          >
            <option value="all">All Call Outcomes</option>
            <option value="connected">Connected Only</option>
            <option value="not_connected">Not Connected Only</option>
          </select>

          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
            }}
          >
            <option value="all">All Statuses ({statusOptions.length})</option>
            {statusOptions.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            value={minDurationFilter}
            onChange={(e) => setMinDurationFilter(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
            }}
          >
            <option value="0">Any Talk Duration</option>
            <option value="1">Talk Time &gt; 0s</option>
            <option value="15">Talk Time &ge; 15s</option>
            <option value="30">Talk Time &ge; 30s</option>
            <option value="60">Talk Time &ge; 60s</option>
          </select>

          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "5px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={onlyScheduledFollowups}
              onChange={(e) => setOnlyScheduledFollowups(e.target.checked)}
            />
            Scheduled Follow-Up Only
          </label>

          <button
            type="button"
            onClick={handleResetAllFilters}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#334155",
              fontWeight: 600,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Reset Filters
          </button>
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

      {activeReportTab === "graphical_charts" && (
        <div style={{ marginBottom: 22 }}>
          <h4 style={{ marginTop: 0, marginBottom: 10 }}>
            📊 Graphical Performance &amp; Pipeline Charts
          </h4>
          <GraphicalReportsPanel
            summary={summary}
            dispositionBreakdown={dispositionBreakdown}
            campaignBreakdown={campaignBreakdown}
            sourceBreakdown={sourceBreakdown}
          />
        </div>
      )}

      {activeReportTab === "agent_tracking" && (
        <div style={{ marginBottom: 22 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
              marginBottom: 12,
            }}
          >
            <div>
              <h4 style={{ margin: 0 }}>
                📊 Graphical Agent Tracking &amp; Daily Calling Activity Report (00:00 – 23:59)
              </h4>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                Agents logged in today: <strong>{agentTrackingReport.loggedInCount}</strong> of{" "}
                <strong>{agentTrackingReport.totalCount}</strong> · Green = active within window · Red = inactive / not active
              </div>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                type="text"
                placeholder="Search agent name or email..."
                value={trackingSearch}
                onChange={(e) => setTrackingSearch(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                  minWidth: 190,
                }}
              />
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `agent-tracking-${dateStamp}.csv`,
                    [
                      "User ID",
                      "Name",
                      "Email",
                      "Role",
                      "Logged In Today",
                      "Last 15 Mins",
                      "Last 1 Hour",
                      "First Call Time",
                      "Last Call Time",
                      "Connected Calls",
                      "Not Connected Calls",
                      "Total Talktime",
                    ],
                    filteredTrackingRows.map((r) => [
                      r.user_code,
                      r.name,
                      r.email,
                      r.role,
                      r.loggedInToday ? "Yes" : "No",
                      r.active15Min ? "Green" : "Red",
                      r.active1Hour ? "Green" : "Red",
                      r.firstCallAt ? formatClock(r.firstCallAt) : "-",
                      r.lastCallAt ? formatClock(r.lastCallAt) : "-",
                      r.connectedCalls,
                      r.notConnectedCalls,
                      formatHhMmSs(r.totalTalktime),
                    ])
                  )
                }
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid #0f766e",
                  background: "#0d9488",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                ⬇️ Export Tracking CSV
              </button>
            </div>
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
            {[
              { id: "all", label: `Displaying all ${agentTrackingReport.totalCount} users` },
              { id: "logged_in", label: `Logged In Today (${agentTrackingReport.loggedInCount})` },
              { id: "active_15m", label: `Active Last 15m (${agentTrackingReport.active15Count})` },
              { id: "active_1h", label: `Active Last 1h (${agentTrackingReport.active1hCount})` },
              { id: "inactive", label: `Not Active 1h (${agentTrackingReport.inactive1hCount})` },
              { id: "not_logged_in", label: `Not Logged In (${agentTrackingReport.notLoggedInCount})` },
            ].map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setTrackingFilter(chip.id)}
                style={{
                  padding: "5px 10px",
                  borderRadius: 7,
                  border: trackingFilter === chip.id ? "1px solid #1d4ed8" : "1px solid #cbd5e1",
                  background: trackingFilter === chip.id ? "#2563eb" : "#ffffff",
                  color: trackingFilter === chip.id ? "#ffffff" : "#334155",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div
            style={{
              padding: 14,
              borderRadius: 10,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              marginBottom: 16,
            }}
          >
            <div style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a", marginBottom: 6 }}>
              Agent Login &amp; Activity Summary Graph ({agentTrackingReport.loggedInCount} /{" "}
              {agentTrackingReport.totalCount} Logged In Today)
            </div>
            <svg
              viewBox="0 0 620 210"
              role="img"
              aria-label="Graphical agent login and activity report"
              style={{ width: "100%", maxWidth: 720, height: "auto", display: "block" }}
            >
              <line x1="145" y1="14" x2="145" y2="188" stroke="#cbd5e1" strokeWidth="1.5" />
              <line x1="145" y1="188" x2="590" y2="188" stroke="#cbd5e1" strokeWidth="1.5" />
              {trackingChartSeries.map((item, index) => {
                const y = 20 + index * 34;
                const width = Math.max(4, Math.round((item.count / trackingMax) * 365));
                return (
                  <g key={item.label}>
                    <text
                      x="135"
                      y={y + 13}
                      textAnchor="end"
                      fontSize="12"
                      fontWeight="600"
                      fill="#334155"
                    >
                      {item.label}
                    </text>
                    <rect x="152" y={y} width={width} height="18" rx="4" fill={item.color} />
                    <text
                      x={160 + width}
                      y={y + 13}
                      fontSize="12"
                      fontWeight="700"
                      fill="#0f172a"
                    >
                      {item.count} / {agentTrackingReport.totalCount}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table
              border="1"
              cellPadding="8"
              style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
            >
              <thead>
                <tr style={{ background: "#f1f5f9" }}>
                  <th>User / Email</th>
                  <th>Role</th>
                  <th>Today Login</th>
                  <th>Call Activity in Last 15 Mins</th>
                  <th>Call Activity in Last 1 Hour</th>
                  <th>First Call Time</th>
                  <th>Last Call Time</th>
                  <th>Connected Calls</th>
                  <th>Not-Connected Calls</th>
                  <th>Total Talktime</th>
                </tr>
              </thead>
              <tbody>
                {filteredTrackingRows.map((row) => (
                  <tr key={row.user_id}>
                    <td>
                      <div>
                        <strong>{row.name}</strong>
                      </div>
                      <div style={{ fontSize: 11.5, color: "#64748b" }}>{row.email}</div>
                    </td>
                    <td>{row.role}</td>
                    <td>
                      <StatusIndicator
                        active={row.loggedInToday}
                        activeLabel="Logged In"
                        inactiveLabel="Not Logged In"
                      />
                    </td>
                    <td>
                      <StatusIndicator
                        active={row.active15Min}
                        activeLabel="Active (15m)"
                        inactiveLabel="Inactive"
                      />
                    </td>
                    <td>
                      <StatusIndicator
                        active={row.active1Hour}
                        activeLabel="Active (1h)"
                        inactiveLabel="Inactive"
                      />
                    </td>
                    <td>{formatClock(row.firstCallAt)}</td>
                    <td>{formatClock(row.lastCallAt)}</td>
                    <td>{row.connectedCalls}</td>
                    <td>{row.notConnectedCalls}</td>
                    <td>{formatHhMmSs(row.totalTalktime)}</td>
                  </tr>
                ))}
                {filteredTrackingRows.length === 0 && (
                  <tr>
                    <td colSpan="10">No users match the selected tracking filter.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeReportTab === "scheduled_exports" && (
        <div style={{ marginBottom: 20 }}>
          <h4 style={{ marginTop: 0 }}>⏰ Scheduled &amp; Multi-Sheet Report Exports</h4>
          <p style={{ fontSize: 12.5, color: "#64748b", marginTop: 0 }}>
            Save recurring export schedules (capturing your current filter view) or run an immediate Multi-Sheet (.xls) / Transaction + Form CSV export.
          </p>

          <form
            onSubmit={handleAddSchedule}
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
              padding: 12,
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              marginBottom: 14,
            }}
          >
            <input
              type="text"
              placeholder="Schedule name (e.g. Daily SV/TL/Agent Pack)"
              value={scheduleName}
              onChange={(e) => setScheduleName(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
                minWidth: 220,
              }}
            />

            <select
              value={scheduleFrequency}
              onChange={(e) => setScheduleFrequency(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
              }}
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>

            <input
              type="time"
              value={scheduleTimeIst}
              onChange={(e) => setScheduleTimeIst(e.target.value)}
              style={{
                padding: "5px 8px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
              }}
            />

            <select
              value={scheduleFormat}
              onChange={(e) => setScheduleFormat(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
              }}
            >
              <option value="multisheet_xls">Multi-Sheet Workbook (.xls)</option>
              <option value="csv_transactions_form">Transactions + Custom Form (.csv)</option>
            </select>

            <button
              type="submit"
              style={{
                padding: "6px 14px",
                borderRadius: 7,
                border: "1px solid #1d4ed8",
                background: "#2563eb",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              + Save Schedule
            </button>
          </form>

          {scheduleNotice && (
            <div
              style={{
                padding: "8px 12px",
                borderRadius: 7,
                background: "#ecfdf5",
                border: "1px solid #a7f3d0",
                color: "#065f46",
                fontSize: 12.5,
                fontWeight: 600,
                marginBottom: 12,
              }}
            >
              {scheduleNotice}
            </div>
          )}

          <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f1f5f9" }}>
                <th>Schedule Name</th>
                <th>Frequency</th>
                <th>Time (IST)</th>
                <th>Format</th>
                <th>Status</th>
                <th>Last Exported</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {schedules.map((s) => (
                <tr key={s.id}>
                  <td><strong>{s.name}</strong></td>
                  <td style={{ textTransform: "capitalize" }}>{s.frequency}</td>
                  <td>{s.timeIst}</td>
                  <td>
                    {s.format === "csv_transactions_form"
                      ? "Transactions + Form CSV"
                      : "Multi-Sheet (.xls)"}
                  </td>
                  <td>{s.active ? "Active" : "Paused"}</td>
                  <td>{s.lastRunAt || "Never"}</td>
                  <td>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => handleRunScheduleNow(s)}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 6,
                          border: "1px solid #0f766e",
                          background: "#0d9488",
                          color: "#ffffff",
                          fontWeight: 700,
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        Run &amp; Download
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleSchedule(s.id)}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          background: "#ffffff",
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        {s.active ? "Pause" : "Resume"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSchedule(s.id)}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 6,
                          border: "1px solid #fecaca",
                          background: "#fef2f2",
                          color: "#b91c1c",
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {schedules.length === 0 && (
                <tr>
                  <td colSpan="7">No scheduled exports configured yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {activeReportTab === "transactions" && (
        <div style={{ marginBottom: 20 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
              marginBottom: 8,
            }}
          >
            <div>
              <h4 style={{ margin: 0 }}>
                🧾 Call Transaction, Disposition &amp; Custom Form Detail ({transactionRows.length})
              </h4>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                Each row preserves an individual call transaction with its disposition outcome and captured custom form fields.
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleDownloadTransactionsAndFormCsv(transactionRows)}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #0f766e",
                background: "#0d9488",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              ⬇️ Export All Transactions + Form Fields CSV
            </button>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ background: "#f1f5f9" }}>
                  <th>Transaction ID</th>
                  <th>Call Time</th>
                  <th>Lead</th>
                  <th>Phone</th>
                  <th>Campaign</th>
                  <th>User</th>
                  <th>Disposition Outcome</th>
                  <th>Duration</th>
                  <th>Custom Form Fields &amp; Notes</th>
                </tr>
              </thead>
              <tbody>
                {transactionRows.slice(0, 100).map((row) => {
                  const formEntries = Object.entries(row.custom_form_data || {});
                  return (
                    <tr key={row.transaction_id}>
                      <td>{row.transaction_id}</td>
                      <td>{row.call_time}</td>
                      <td>{row.lead_name}</td>
                      <td><strong>{row.phone}</strong></td>
                      <td>{row.campaign_name}</td>
                      <td>{row.user_name}</td>
                      <td><strong>{row.disposition_outcome}</strong></td>
                      <td>{row.duration_seconds}s</td>
                      <td>
                        {formEntries.length > 0 ? (
                          <div>
                            {formEntries.map(([k, v]) => (
                              <div key={k}>
                                <strong>{k}:</strong> {v}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span>-</span>
                        )}
                        {row.notes && row.notes !== "-" && (
                          <div style={{ color: "#475569", marginTop: 4 }}>
                            <strong>Notes:</strong> {row.notes}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {transactionRows.length === 0 && (
                  <tr>
                    <td colSpan="9">No call transactions available for the selected filters.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeReportTab === "campaign" && (
        <div style={{ marginBottom: 20 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 8,
            }}
          >
            <h4 style={{ margin: 0 }}>📊 Campaign-Wise Performance Report</h4>
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  `campaign-report-${dateStamp}.csv`,
                  [
                    "Campaign",
                    "Total Leads",
                    "Today Added",
                    "Yesterday Added",
                    "Assigned",
                    "Unassigned",
                    "Open",
                    "Pending",
                    "Completed",
                    "Total Calls",
                    "Connected Calls",
                  ],
                  campaignBreakdown.map((r) => [
                    r.campaign_name,
                    r.total_leads,
                    r.today_added,
                    r.yesterday_added,
                    r.assigned_leads,
                    r.unassigned_leads,
                    r.open_leads,
                    r.pending_leads,
                    r.completed_leads,
                    r.total_calls,
                    r.connected_calls,
                  ])
                )
              }
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #0f766e",
                background: "#0d9488",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              ⬇️ Export Campaign CSV
            </button>
          </div>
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

      {activeReportTab === "agent" && (
        <div style={{ marginBottom: 20 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 8,
            }}
          >
            <h4 style={{ margin: 0 }}>
              {isAgentRole
                ? "🧑‍💼 My Performance & Calling Summary"
                : "🧑‍💼 Hierarchy Productivity & Calling Detail"}
            </h4>
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  `hierarchy-performance-${dateStamp}.csv`,
                  [
                    "User ID",
                    "Name",
                    "Role",
                    "Assigned Leads",
                    "Open",
                    "Pending",
                    "Completed",
                    "Total Calls",
                    "Connected Calls",
                    "Connect Rate %",
                    "Total Talk Time (s)",
                    "Avg Duration (s)",
                  ],
                  agentBreakdown.map((r) => [
                    r.user_code,
                    r.name,
                    r.role,
                    r.assigned_leads,
                    r.open_leads,
                    r.pending_leads,
                    r.completed_leads,
                    r.total_calls,
                    r.connected_calls,
                    `${r.connect_rate}%`,
                    r.total_duration,
                    r.avg_duration,
                  ])
                )
              }
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #0f766e",
                background: "#0d9488",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              ⬇️ Export Performance CSV
            </button>
          </div>
          <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f1f5f9" }}>
                <th>User ID</th>
                <th>Name</th>
                <th>Role</th>
                <th>Assigned Leads</th>
                <th>Open</th>
                <th>Pending</th>
                <th>Completed</th>
                <th>Total Calls</th>
                <th>Connected</th>
                <th>Connect %</th>
                <th>Talk Time</th>
                <th>Avg Duration</th>
              </tr>
            </thead>
            <tbody>
              {agentBreakdown.map((row) => (
                <tr key={row.user_id}>
                  <td>{row.user_code}</td>
                  <td><strong>{row.name}</strong></td>
                  <td>{row.role}</td>
                  <td><strong>{row.assigned_leads}</strong></td>
                  <td>{row.open_leads}</td>
                  <td>{row.pending_leads}</td>
                  <td>{row.completed_leads}</td>
                  <td><strong>{row.total_calls}</strong></td>
                  <td>{row.connected_calls}</td>
                  <td>{row.connect_rate}%</td>
                  <td>{formatDuration(row.total_duration)}</td>
                  <td>{row.avg_duration}s</td>
                </tr>
              ))}
              {agentBreakdown.length === 0 && (
                <tr>
                  <td colSpan="12">No performance data available in your hierarchy scope.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {activeReportTab === "source" && (
        <div style={{ marginBottom: 20 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 8,
            }}
          >
            <h4 style={{ margin: 0 }}>📥 Source-Wise Lead Intake Report</h4>
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  `source-intake-report-${dateStamp}.csv`,
                  [
                    "Source",
                    "Today Added",
                    "Yesterday Added",
                    "Previous Day",
                    "Selected Period",
                    "Total Leads",
                    "Assigned",
                    "Unassigned",
                    "Open",
                    "Pending",
                    "Completed",
                  ],
                  sourceBreakdown.map((r) => [
                    r.source,
                    r.today_added,
                    r.yesterday_added,
                    r.previous_day_added,
                    r.filtered_leads,
                    r.total_leads,
                    r.assigned_leads,
                    r.unassigned_leads,
                    r.open_leads,
                    r.pending_leads,
                    r.completed_leads,
                  ])
                )
              }
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #0f766e",
                background: "#0d9488",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              ⬇️ Export Source CSV
            </button>
          </div>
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

      {activeReportTab === "disposition" && (
        <div style={{ marginBottom: 20 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 8,
            }}
          >
            <h4 style={{ margin: 0 }}>🏷️ Full Disposition &amp; Outcome Report</h4>
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  `disposition-report-${dateStamp}.csv`,
                  [
                    "Disposition",
                    "Total Calls",
                    "Share %",
                    "Connected Calls",
                    "Not Connected Calls",
                    "Avg Duration (s)",
                  ],
                  dispositionBreakdown.map((r) => [
                    r.disposition,
                    r.total_calls,
                    `${r.share_pct}%`,
                    r.connected_calls,
                    r.not_connected_calls,
                    r.avg_duration,
                  ])
                )
              }
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #0f766e",
                background: "#0d9488",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              ⬇️ Export Disposition CSV
            </button>
          </div>
          <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f1f5f9" }}>
                <th>Disposition</th>
                <th>Total Calls</th>
                <th>Share %</th>
                <th>Connected</th>
                <th>Not Connected</th>
                <th>Avg Duration</th>
              </tr>
            </thead>
            <tbody>
              {dispositionBreakdown.map((row) => (
                <tr key={row.disposition}>
                  <td><strong>{row.disposition}</strong></td>
                  <td><strong>{row.total_calls}</strong></td>
                  <td>{row.share_pct}%</td>
                  <td>{row.connected_calls}</td>
                  <td>{row.not_connected_calls}</td>
                  <td>{row.avg_duration}s</td>
                </tr>
              ))}
              {dispositionBreakdown.length === 0 && (
                <tr>
                  <td colSpan="6">No disposition records available yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {activeReportTab === "call_logs" && (
        <div style={{ marginBottom: 20 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
              marginBottom: 8,
            }}
          >
            <h4 style={{ margin: 0 }}>📋 Detailed Call Logs ({filteredCallLogsForTab.length})</h4>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="text"
                placeholder="Search phone, lead, disposition, user..."
                value={callSearch}
                onChange={(e) => setCallSearch(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  fontSize: 12.5,
                  minWidth: 230,
                }}
              />
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `call-logs-${dateStamp}.csv`,
                    [
                      "Time",
                      "Lead Name",
                      "Phone",
                      "Campaign",
                      "Source",
                      "User",
                      "Provider",
                      "Status",
                      "Disposition",
                      "Duration (s)",
                      "Notes",
                    ],
                    filteredCallLogsForTab.map((c) => {
                      const u = c.user_id ? userById[c.user_id] : null;
                      return [
                        c.created_at ? new Date(c.created_at).toLocaleString() : "-",
                        c.lead_name || "-",
                        c.phone || "-",
                        c.project_id ? projectNameById[c.project_id] || c.project_id : "-",
                        c.source || "-",
                        u ? u.full_name || u.user_id || u.email : "-",
                        c.provider || "smartcall",
                        c.status || "-",
                        c.disposition || "-",
                        c.duration_seconds || 0,
                        c.notes || "-",
                      ];
                    })
                  )
                }
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid #0f766e",
                  background: "#0d9488",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                ⬇️ Export Call Logs CSV
              </button>
            </div>
          </div>
          <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f1f5f9" }}>
                <th>Time</th>
                <th>Lead</th>
                <th>Phone</th>
                <th>Campaign</th>
                <th>Source</th>
                <th>User</th>
                <th>Status</th>
                <th>Disposition</th>
                <th>Duration</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {filteredCallLogsForTab.slice(0, 100).map((c) => {
                const u = c.user_id ? userById[c.user_id] : null;
                return (
                  <tr key={c.id}>
                    <td>{c.created_at ? new Date(c.created_at).toLocaleString() : "-"}</td>
                    <td>{c.lead_name || "-"}</td>
                    <td><strong>{c.phone}</strong></td>
                    <td>{c.project_id ? projectNameById[c.project_id] || "-" : "-"}</td>
                    <td>{c.source || "-"}</td>
                    <td>{u ? u.full_name || u.user_id || u.email : "-"}</td>
                    <td>{c.status}</td>
                    <td>{c.disposition || "-"}</td>
                    <td>{c.duration_seconds || 0}s</td>
                    <td>{c.notes || "-"}</td>
                  </tr>
                );
              })}
              {filteredCallLogsForTab.length === 0 && (
                <tr>
                  <td colSpan="10">No call records match the current filters.</td>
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
          <GraphicalReportsPanel
            summary={summary}
            dispositionBreakdown={dispositionBreakdown}
            campaignBreakdown={campaignBreakdown}
            sourceBreakdown={sourceBreakdown}
          />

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
              {recentCalls.slice(0, 25).map((c) => {
                const u = c.user_id ? userById[c.user_id] : null;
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
