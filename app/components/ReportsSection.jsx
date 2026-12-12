"use client";

import { useEffect, useMemo, useState } from "react";
import { isTenantAdminRole } from "@/lib/hierarchy";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { DEFAULT_STATUSES } from "@/lib/dispositionConfig";
import {
  clampOneMonthRange,
  classifyLeadBucket,
  COMPLETED_STATUSES,
  exportMultiSheetWorkbook,
  exportRowsToCsv,
  extractCustomFormEntries,
  FIFTEEN_MIN_MS,
  formatClock,
  formatDateTimeAmPm,
  formatHhMmSs,
  formatTwelveHourSlotLabel,
  getDefaultPreviousDayYmd,
  getIstDayBounds,
  getIstHourOfDay,
  getTodayIstYmd,
  inDateRange,
  isConnectedCallRow,
  isNotConnectedDisposition,
  IST_OFFSET_MS,
  MAX_REPORT_RANGE_MS,
  ONE_HOUR_MS,
  resolveHierarchyVisibleUsers,
} from "@/app/components/reports/reportHelpers";
import AgentTrackingTab from "@/app/components/reports/AgentTrackingTab";
import ReportTablesAndExports from "@/app/components/reports/ReportTablesAndExports";
import ChannelSendsReport from "@/app/components/reports/ChannelSendsReport";

const WALLBOARD_ALLOWED_ROLES = new Set([
  "supervisor",
  "team_leader",
  "team_lead",
  "tl",
  "tenant_admin",
  "admin",
  "super_admin",
]);

function capToNotAfterNow(dateObj, nowMs = Date.now()) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) {
    return new Date(nowMs);
  }
  return dateObj.getTime() > nowMs ? new Date(nowMs) : dateObj;
}

function getUniqueCustomerKey(call) {
  if (call?.lead_id) {
    return `lead:${String(call.lead_id).trim()}`;
  }
  const digits = String(call?.phone || "").replace(/\D/g, "");
  if (digits) {
    const normalizedPhone = digits.length >= 10 ? digits.slice(-10) : digits;
    return `phone:${normalizedPhone}`;
  }
  return `call:${String(call?.id || Math.random())}`;
}

function getSupervisorRefId(user) {
  return String(
    user?.reporting_to ||
      user?.supervisor_id ||
      user?.manager_id ||
      user?.team_leader_id ||
      user?.tl_id ||
      user?.parent_id ||
      ""
  ).trim();
}

function collectDownwardHierarchyIds(allUsers = [], rootUserId = "") {
  const rootId = String(rootUserId || "").trim();
  const included = new Set();
  if (!rootId) return included;
  included.add(rootId);

  let added = true;
  while (added) {
    added = false;
    for (const u of allUsers || []) {
      const uid = String(u?.id || "").trim();
      if (!uid || included.has(uid)) continue;
      const parentId = getSupervisorRefId(u);
      if (parentId && included.has(parentId)) {
        included.add(uid);
        added = true;
      }
    }
  }
  return included;
}

function isSessionRowActive(sessionRow) {
  const st = String(sessionRow?.status || "").trim().toLowerCase();
  if (
    st === "logged_out" ||
    st === "logout" ||
    st === "ended" ||
    st === "expired" ||
    st === "kicked_out" ||
    st === "inactivity_logout"
  ) {
    return false;
  }
  const logoutAt =
    sessionRow?.logout_at || sessionRow?.logged_out_at || sessionRow?.ended_at || "";
  if (st === "active" || st === "online" || st === "logged_in") {
    return !logoutAt;
  }
  return !logoutAt;
}

const SESSION_INACTIVITY_MS = 15 * 60 * 1000;

// When did this session stop counting as "logged in"?
// - ended / logged out: its end time
// - still marked active: 15 minutes after the last activity (locked out),
//   never later than now.
function getSessionEffectiveEndMs(sessionRow, nowMs) {
  const loginAt =
    sessionRow?.login_at ||
    sessionRow?.logged_in_at ||
    sessionRow?.started_at ||
    sessionRow?.created_at ||
    "";
  const loginMs = loginAt ? new Date(loginAt).getTime() : NaN;
  const seenRaw = sessionRow?.last_seen_at || "";
  const seenMs = seenRaw ? new Date(seenRaw).getTime() : NaN;
  const lastActivityMs = !Number.isNaN(seenMs) ? seenMs : loginMs;

  if (!isSessionRowActive(sessionRow)) {
    const endRaw =
      sessionRow?.logout_at || sessionRow?.logged_out_at || sessionRow?.ended_at || "";
    const endMs = endRaw ? new Date(endRaw).getTime() : NaN;
    if (!Number.isNaN(endMs)) return Math.min(endMs, nowMs);
    return Number.isNaN(lastActivityMs) ? nowMs : Math.min(lastActivityMs, nowMs);
  }
  if (Number.isNaN(lastActivityMs)) return nowMs;
  return Math.min(lastActivityMs + SESSION_INACTIVITY_MS, nowMs);
}

export default function ReportsSection({
  reportData,
  profile,
  leads = [],
  callLogs = [],
  teamUsers = [],
  activeProjects = [],
  wallboardMode = false,
  onToggleWallboardMode,
  inactivityTimeoutMinutes = 15,
  session = null,
  campaignStatuses = [],
  onLeadPatched,
}) {
  const todayIstYmd = getTodayIstYmd();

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

  const [sessionDateYmd, setSessionDateYmd] = useState(todayIstYmd);
  const [sessionSearch, setSessionSearch] = useState("");
  const [hourlyReportDate, setHourlyReportDate] = useState(todayIstYmd);

  const [datePreset, setDatePreset] = useState("this_month");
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

  useEffect(() => {
    const currentToday = getTodayIstYmd();
    if (sessionDateYmd && sessionDateYmd > currentToday) {
      setSessionDateYmd(currentToday);
    }
    if (hourlyReportDate && hourlyReportDate > currentToday) {
      setHourlyReportDate(currentToday);
    }
    if (previousDayDate && previousDayDate > currentToday) {
      setPreviousDayDate(currentToday);
    }
  }, [sessionDateYmd, hourlyReportDate, previousDayDate]);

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
    [
      "super_admin",
      "admin",
      "billing",
      "support",
      "noc",
      "provisioning",
      "platform_ops",
    ].includes(role);
  const isAgentRole = role === "agent";

  // Strictly limited to supervisor, team_leader/tl, and admin roles (never agent)
  const canUseLargeScreenKeepAlive =
    !isAgentRole && WALLBOARD_ALLOWED_ROLES.has(role);

  const combinedPoolUsers = useMemo(() => {
    const map = new Map();
    for (const u of Array.isArray(teamUsers) ? teamUsers : []) {
      if (u?.id) map.set(String(u.id), u);
    }
    if (profile?.id && !map.has(String(profile.id))) {
      map.set(String(profile.id), profile);
    }
    return Array.from(map.values());
  }, [teamUsers, profile]);

  const visibleUsers = useMemo(() => {
    const helperResolved = resolveHierarchyVisibleUsers(combinedPoolUsers, profile);
    if (isFullTenantViewer) {
      return helperResolved.length > 0 ? helperResolved : combinedPoolUsers;
    }
    if (isAgentRole) {
      return profile?.id
        ? combinedPoolUsers.filter((u) => String(u.id) === String(profile.id))
        : [];
    }

    const downwardIds = collectDownwardHierarchyIds(combinedPoolUsers, profile?.id);
    const merged = new Map();
    for (const u of helperResolved) {
      if (u?.id) merged.set(String(u.id), u);
    }
    for (const u of combinedPoolUsers) {
      if (u?.id && downwardIds.has(String(u.id))) {
        merged.set(String(u.id), u);
      }
    }
    if (profile?.id && !merged.has(String(profile.id))) {
      merged.set(String(profile.id), profile);
    }
    return Array.from(merged.values());
  }, [combinedPoolUsers, profile, isFullTenantViewer, isAgentRole]);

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

  const activeSessionUserIds = useMemo(() => {
    const activeSet = new Set();
    const rawSessions = Array.isArray(reportData?.session_logs)
      ? reportData.session_logs
      : [];
    for (const s of rawSessions) {
      const uid = String(s?.user_id || s?.profile_id || "").trim();
      if (!uid) continue;
      if (isSessionRowActive(s)) {
        activeSet.add(uid);
      }
    }
    if (profile?.id) {
      activeSet.add(String(profile.id));
    }
    return activeSet;
  }, [reportData?.session_logs, profile?.id]);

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

  // ---- Edit a lead's status straight from the report ----
  const [savingStatusRowId, setSavingStatusRowId] = useState("");
  const [statusEditError, setStatusEditError] = useState("");

  function statusOptionsForProject(projectId, currentValue = "") {
    const forProject = (campaignStatuses || []).filter(
      (st) =>
        projectId &&
        (String(st.project_id || "") === String(projectId) ||
          String(st.campaign_id || "") === String(projectId))
    );
    const names = (forProject.length > 0 ? forProject : DEFAULT_STATUSES).map(
      (st) => st.name
    );
    const set = new Set(names);
    if (currentValue && currentValue !== "-") set.add(currentValue);
    return Array.from(set);
  }

  async function handleChangeLeadStatus(row, nextStatus) {
    if (!row?.lead_id || !nextStatus || nextStatus === row.lead_status) return;
    const token = session?.access_token;
    if (!token) {
      setStatusEditError("Session expired. Please sign in again.");
      return;
    }
    setStatusEditError("");
    setSavingStatusRowId(String(row.id));
    const res = await safeJsonFetch("/api/leads", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        id: row.lead_id,
        lead_ids: [row.lead_id],
        status: nextStatus,
      }),
    });
    setSavingStatusRowId("");
    if (!res.ok) {
      setStatusEditError(res.data?.error || "Failed to update lead status.");
      return;
    }
    onLeadPatched?.(row.lead_id, { status: nextStatus });
  }

  const activeRange = useMemo(() => {
    const now = new Date();
    const nowMs = now.getTime();
    const today = getIstDayBounds(0);
    const safeTodayEnd = capToNotAfterNow(today.end, nowMs);

    if (datePreset === "today") {
      return clampOneMonthRange(today.start, safeTodayEnd);
    }
    if (datePreset === "yesterday") {
      const y = getIstDayBounds(-1);
      return clampOneMonthRange(y.start, capToNotAfterNow(y.end, nowMs));
    }
    if (datePreset === "previous_day") {
      const safePrevYmd =
        previousDayDate && previousDayDate > todayIstYmd ? todayIstYmd : previousDayDate;
      const p = getIstDayBounds(-2, safePrevYmd);
      return clampOneMonthRange(p.start, capToNotAfterNow(p.end, nowMs));
    }
    if (datePreset === "last_7_days") {
      return clampOneMonthRange(getIstDayBounds(-6).start, now);
    }
    if (datePreset === "last_1_month" || datePreset === "last_30_days") {
      return clampOneMonthRange(getIstDayBounds(-30).start, now);
    }
    if (datePreset === "this_month") {
      const ist = new Date(nowMs + IST_OFFSET_MS);
      const monthStart = new Date(
        Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1, 0, 0, 0, 0) - IST_OFFSET_MS
      );
      return clampOneMonthRange(monthStart, now);
    }
    if (datePreset === "custom") {
      const rawEnd = customEnd ? getIstDayBounds(0, customEnd).end : safeTodayEnd;
      const end = capToNotAfterNow(rawEnd, nowMs);
      const start = customStart
        ? getIstDayBounds(0, customStart).start
        : new Date(end.getTime() - MAX_REPORT_RANGE_MS);
      return clampOneMonthRange(start, end);
    }
    return clampOneMonthRange(getIstDayBounds(-30).start, now);
  }, [datePreset, previousDayDate, todayIstYmd, customStart, customEnd]);

  const isCustomClamped = useMemo(() => {
    if (datePreset !== "custom" || !customStart || !customEnd) return false;
    const nowMs = Date.now();
    const rawS = getIstDayBounds(0, customStart).start.getTime();
    const rawE = capToNotAfterNow(getIstDayBounds(0, customEnd).end, nowMs).getTime();
    return rawE - rawS > MAX_REPORT_RANGE_MS;
  }, [datePreset, customStart, customEnd]);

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
            lead_status: linkedLead?.status || "",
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
          lead_status: st,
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

  const normalizedSessions = useMemo(() => {
    const rawSessions = Array.isArray(reportData?.session_logs) ? reportData.session_logs : [];
    const safeSessionYmd =
      sessionDateYmd && sessionDateYmd > todayIstYmd ? todayIstYmd : sessionDateYmd;
    const targetDay = getIstDayBounds(0, safeSessionYmd);
    const nowMs = Date.now();
    const effectiveEndMs = Math.min(targetDay.end.getTime(), nowMs);

    if (rawSessions.length > 0) {
      return rawSessions
        .map((s, idx) => {
          const uid = String(s.user_id || s.profile_id || "");
          const u = uid ? userById[uid] : null;
          const loginAt = s.login_at || s.logged_in_at || s.started_at || s.created_at || "";
          const logoutAt = s.logout_at || s.logged_out_at || s.ended_at || "";

          const loginMs = loginAt ? new Date(loginAt).getTime() : NaN;
          const logoutMs = logoutAt ? new Date(logoutAt).getTime() : NaN;
          const isStillActive = isSessionRowActive(s);
          const endMs = !Number.isNaN(logoutMs) ? logoutMs : nowMs;
          const durationSec =
            !Number.isNaN(loginMs) && endMs >= loginMs
              ? Math.round((endMs - loginMs) / 1000)
              : Number(s.duration_seconds || 0);

          const rawStatus = String(s.status || "").trim();
          const statusLabel =
            rawStatus ||
            (s.terminated_reason
              ? "Replaced by New Session"
              : !isStillActive && logoutAt
              ? "Logged Out"
              : "Active");

          return {
            id: s.id || `${uid || "sess"}-${loginAt || idx}`,
            user_id: uid,
            user_code: u?.user_id || s.user_code || "-",
            user_name: u?.full_name || s.user_name || u?.email || s.email || uid || "-",
            email: u?.email || s.email || "-",
            role: u?.role || s.role || "agent",
            login_at: loginAt,
            logout_at: isStillActive ? "" : logoutAt,
            duration_seconds: durationSec,
            duration_label: durationSec > 0 ? formatHhMmSs(durationSec) : "-",
            status: statusLabel,
            device_info: s.device_info || s.device || s.user_agent || s.ip_address || "-",
          };
        })
        .filter((s) => {
          if (!isFullTenantViewer && s.user_id && !visibleUserIds.has(s.user_id)) {
            return false;
          }
          if (
            selectedUserId !== "all" &&
            selectedUserId !== "__unassigned__" &&
            s.user_id !== String(selectedUserId)
          ) {
            return false;
          }
          const loginMs = s.login_at ? new Date(s.login_at).getTime() : NaN;
          if (Number.isNaN(loginMs) || loginMs > effectiveEndMs) {
            return false;
          }
          const logoutMs = s.logout_at ? new Date(s.logout_at).getTime() : nowMs;
          return loginMs <= effectiveEndMs && logoutMs >= targetDay.start.getTime();
        })
        .sort(
          (a, b) => new Date(b.login_at || 0).getTime() - new Date(a.login_at || 0).getTime()
        );
    }

    return visibleUsers
      .filter((u) => {
        if (
          selectedUserId !== "all" &&
          selectedUserId !== "__unassigned__" &&
          String(u.id) !== String(selectedUserId)
        ) {
          return false;
        }
        const loginOk =
          u.last_login_at &&
          new Date(u.last_login_at).getTime() <= effectiveEndMs &&
          inDateRange(u.last_login_at, targetDay.start, new Date(effectiveEndMs));
        const logoutOk =
          u.last_logout_at &&
          new Date(u.last_logout_at).getTime() <= effectiveEndMs &&
          inDateRange(u.last_logout_at, targetDay.start, new Date(effectiveEndMs));
        const seenOk =
          u.last_seen_at &&
          new Date(u.last_seen_at).getTime() <= effectiveEndMs &&
          inDateRange(u.last_seen_at, targetDay.start, new Date(effectiveEndMs));
        const isSelfToday =
          safeSessionYmd === todayIstYmd && String(u.id) === String(profile?.id || "");
        return Boolean(loginOk || logoutOk || seenOk || isSelfToday);
      })
      .map((u) => {
        const loginAt = u.last_login_at || u.last_seen_at || "";
        const logoutAt = u.last_logout_at || "";
        const loginMs = loginAt ? new Date(loginAt).getTime() : NaN;
        const logoutMs = logoutAt ? new Date(logoutAt).getTime() : NaN;
        const durationSec =
          !Number.isNaN(loginMs) && !Number.isNaN(logoutMs) && logoutMs >= loginMs
            ? Math.round((logoutMs - loginMs) / 1000)
            : 0;
        const isActiveNow =
          activeSessionUserIds.has(String(u.id)) ||
          (safeSessionYmd === todayIstYmd && String(u.id) === String(profile?.id || ""));
        return {
          id: `prof-sess-${u.id}`,
          user_id: String(u.id),
          user_code: u.user_id || "-",
          user_name: u.full_name || u.email || String(u.id),
          email: u.email || "-",
          role: u.role || "agent",
          login_at: loginAt,
          logout_at: isActiveNow ? "" : logoutAt,
          duration_seconds: durationSec,
          duration_label: durationSec > 0 ? formatHhMmSs(durationSec) : "-",
          status: isActiveNow ? "Active" : logoutAt ? "Logged Out" : "Active",
          device_info: u.last_device || "-",
        };
      })
      .sort((a, b) => new Date(b.login_at || 0).getTime() - new Date(a.login_at || 0).getTime());
  }, [
    reportData?.session_logs,
    sessionDateYmd,
    todayIstYmd,
    userById,
    isFullTenantViewer,
    visibleUserIds,
    selectedUserId,
    visibleUsers,
    profile?.id,
    activeSessionUserIds,
  ]);

  const filteredSessionRows = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase();
    if (!q) return normalizedSessions;
    return normalizedSessions.filter(
      (s) =>
        String(s.user_name || "").toLowerCase().includes(q) ||
        String(s.email || "").toLowerCase().includes(q) ||
        String(s.role || "").toLowerCase().includes(q) ||
        String(s.status || "").toLowerCase().includes(q) ||
        String(s.device_info || "").toLowerCase().includes(q)
    );
  }, [normalizedSessions, sessionSearch]);

  const hourlyReportRows = useMemo(() => {
    const nowMs = Date.now();
    const currentToday = getTodayIstYmd();
    const safeDateYmd =
      hourlyReportDate && hourlyReportDate > currentToday ? currentToday : hourlyReportDate;
    const isViewingToday = safeDateYmd === currentToday;
    const dayBounds = getIstDayBounds(0, safeDateYmd);
    const rawLogs = Array.isArray(callLogs) ? callLogs : [];

    const dayCalls = rawLogs.filter((c) => {
      const callMs = c?.created_at ? new Date(c.created_at).getTime() : NaN;
      if (Number.isNaN(callMs) || callMs > nowMs) return false;

      const linkedLead = c.lead_id ? leadById[String(c.lead_id)] : null;
      const actorId = String(
        c.agent_id || c.user_id || c.created_by || c.assigned_to || linkedLead?.assigned_to || ""
      );
      const pid = String(c.project_id || linkedLead?.project_id || "");

      if (!isFullTenantViewer && (!actorId || !visibleUserIds.has(actorId))) {
        return false;
      }
      if (selectedProjectId !== "all" && pid !== String(selectedProjectId)) {
        return false;
      }
      if (selectedUserId !== "all") {
        if (selectedUserId === "__unassigned__") {
          if (!isFullTenantViewer || actorId) return false;
        } else if (actorId !== String(selectedUserId)) {
          return false;
        }
      }
      return inDateRange(c.created_at, dayBounds.start, dayBounds.end);
    });

    const allowedSessionUsers = new Set(
      visibleUsers
        .filter((u) => {
          if (!u?.id) return false;
          if (selectedUserId !== "all" && selectedUserId !== "__unassigned__") {
            return String(u.id) === String(selectedUserId);
          }
          return true;
        })
        .map((u) => String(u.id))
    );

    const rawSessions = Array.isArray(reportData?.session_logs) ? reportData.session_logs : [];
    const daySessions = rawSessions.filter((s) => {
      const uid = String(s.user_id || s.profile_id || "");
      if (!uid || !allowedSessionUsers.has(uid)) return false;

      const loginAt = s.login_at || s.logged_in_at || s.started_at || s.created_at || "";
      const logoutAt = s.logout_at || s.logged_out_at || s.ended_at || "";
      const loginMs = loginAt ? new Date(loginAt).getTime() : NaN;
      if (Number.isNaN(loginMs) || loginMs > nowMs) return false;

      const effectiveLogoutMs = Math.min(
        getSessionEffectiveEndMs(s, nowMs),
        dayBounds.end.getTime(),
        nowMs
      );
      return loginMs <= dayBounds.end.getTime() && effectiveLogoutMs >= dayBounds.start.getTime();
    });

    const slots = [];
    for (let hour24 = 0; hour24 < 24; hour24 += 1) {
      const slotStartMs = dayBounds.start.getTime() + hour24 * ONE_HOUR_MS;
      const slotEndMs = Math.min(slotStartMs + ONE_HOUR_MS - 1, nowMs);

      if (isViewingToday && slotStartMs > nowMs) {
        slots.push({
          hour24,
          slot_label: formatTwelveHourSlotLabel(hour24),
          calls_made: 0,
          connected_calls: 0,
          logged_in_agents: 0,
          agent_names: [],
        });
        continue;
      }

      const slotCalls = dayCalls.filter((c) => getIstHourOfDay(c.created_at) === hour24);
      const slotConnected = slotCalls.filter((c) => isConnectedCallRow(c)).length;

      const loggedInUserIds = new Set();

      // Real session logs only. A session counts as "logged in" from login
      // until it ended, or - if still marked active - until 15 minutes after
      // the last activity (inactivity lock-out). No sessions = 0 agents.
      for (const s of daySessions) {
        const uid = String(s.user_id || s.profile_id || "");
        if (!uid || !allowedSessionUsers.has(uid)) continue;

        const loginAt = s.login_at || s.logged_in_at || s.started_at || s.created_at || "";
        const loginMs = loginAt ? new Date(loginAt).getTime() : NaN;
        if (Number.isNaN(loginMs) || loginMs > slotEndMs) continue;

        const effectiveLogoutMs = getSessionEffectiveEndMs(s, nowMs);
        if (effectiveLogoutMs >= slotStartMs) {
          loggedInUserIds.add(uid);
        }
      }

      const agentNames = Array.from(loggedInUserIds)
        .map((uid) => {
          const u = userById[uid];
          const baseName = u ? u.full_name || u.email || uid : uid;
          const roleLabel = u?.role ? String(u.role).replace(/_/g, " ") : "";
          return roleLabel && !isFullTenantViewer ? `${baseName} (${roleLabel})` : baseName;
        })
        .sort((a, b) => a.localeCompare(b));

      slots.push({
        hour24,
        slot_label: formatTwelveHourSlotLabel(hour24),
        calls_made: slotCalls.length,
        connected_calls: slotConnected,
        logged_in_agents: loggedInUserIds.size,
        agent_names: agentNames,
      });
    }

    return slots;
  }, [
    hourlyReportDate,
    callLogs,
    leadById,
    isFullTenantViewer,
    visibleUserIds,
    selectedProjectId,
    selectedUserId,
    visibleUsers,
    reportData?.session_logs,
    userById,
  ]);

  const agentTrackingReport = useMemo(() => {
    const today = getIstDayBounds(0);
    const nowMs = Date.now();
    const rawLogs = Array.isArray(callLogs) ? callLogs : [];
    const rawSessions = Array.isArray(reportData?.session_logs) ? reportData.session_logs : [];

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
        const callMs = c?.created_at ? new Date(c.created_at).getTime() : NaN;
        if (Number.isNaN(callMs) || callMs > nowMs) return false;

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

      const userTodaySessions = rawSessions.filter((s) => {
        const sUid = String(s?.user_id || s?.profile_id || "").trim();
        if (sUid !== uid) return false;
        const loginAt = s?.login_at || s?.logged_in_at || s?.started_at || s?.created_at || "";
        const logoutAt = s?.logout_at || s?.logged_out_at || s?.ended_at || "";
        const loginMs = loginAt ? new Date(loginAt).getTime() : NaN;
        if (Number.isNaN(loginMs) || loginMs > nowMs) return false;
        const logoutMs = logoutAt ? new Date(logoutAt).getTime() : nowMs;
        return loginMs <= today.end.getTime() && logoutMs >= today.start.getTime();
      });

      const hasActiveSessionToday =
        userTodaySessions.some((s) => isSessionRowActive(s)) ||
        activeSessionUserIds.has(uid) ||
        uid === String(profile?.id || "");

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

      const loggedInToday =
        callTimes.length > 0 ||
        lastSeenTodayMs > 0 ||
        lastLoginTodayMs > 0 ||
        userTodaySessions.length > 0 ||
        hasActiveSessionToday;

      const active15Min =
        lastCallMs !== null && lastCallMs <= nowMs && nowMs - lastCallMs <= FIFTEEN_MIN_MS;
      const active1Hour =
        lastCallMs !== null && lastCallMs <= nowMs && nowMs - lastCallMs <= ONE_HOUR_MS;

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
  }, [
    visibleUsers,
    callLogs,
    reportData?.session_logs,
    leadById,
    selectedUserId,
    selectedProjectId,
    profile?.id,
    activeSessionUserIds,
  ]);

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
      if (inDateRange(l.created_at || l.last_called_at, activeRange.start, activeRange.end)) {
        row.total_leads += 1;
        row.filtered_leads += 1;
        if (l.assigned_to) row.assigned_leads += 1;
        else row.unassigned_leads += 1;

        const bucket = classifyLeadBucket(l);
        if (bucket === "completed") row.completed_leads += 1;
        else if (bucket === "pending") row.pending_leads += 1;
        else row.open_leads += 1;
      }
      if (inDateRange(l.created_at, today.start, today.end)) row.today_added += 1;
      if (inDateRange(l.created_at, yesterday.start, yesterday.end)) row.yesterday_added += 1;
      if (inDateRange(l.created_at, prevDay.start, prevDay.end)) row.previous_day_added += 1;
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
      if (inDateRange(l.created_at || l.last_called_at, activeRange.start, activeRange.end)) {
        row.total_leads += 1;
        row.filtered_leads += 1;
        if (l.assigned_to) row.assigned_leads += 1;
        else row.unassigned_leads += 1;

        const bucket = classifyLeadBucket(l);
        if (bucket === "completed") row.completed_leads += 1;
        else if (bucket === "pending") row.pending_leads += 1;
        else row.open_leads += 1;
      }
      if (inDateRange(l.created_at, today.start, today.end)) row.today_added += 1;
      if (inDateRange(l.created_at, yesterday.start, yesterday.end)) row.yesterday_added += 1;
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
        unique_calls: 0,
        connected_calls: 0,
        total_duration: 0,
        _uniqueKeys: new Set(),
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
      row._uniqueKeys.add(getUniqueCustomerKey(c));
      if (c.connected) row.connected_calls += 1;
      row.total_duration += Number(c.duration_seconds || 0);
    }

    if (isFullTenantViewer && (selectedUserId === "all" || selectedUserId === "__unassigned__")) {
      const unassignedLeadsCount = scopedLeads.filter((l) => !l.assigned_to).length;
      const unassignedCalls = normalizedCallRecords.filter((c) => !c.user_id);
      if (unassignedLeadsCount > 0 || unassignedCalls.length > 0) {
        const uConn = unassignedCalls.filter((c) => c.connected).length;
        const uDur = unassignedCalls.reduce((s, c) => s + Number(c.duration_seconds || 0), 0);
        const uUniqueKeys = new Set(unassignedCalls.map((c) => getUniqueCustomerKey(c)));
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
          unique_calls: uUniqueKeys.size,
          connected_calls: uConn,
          total_duration: uDur,
          _uniqueKeys: uUniqueKeys,
        });
      }
    }

    return Array.from(map.values())
      .map(({ _uniqueKeys, ...r }) => ({
        ...r,
        unique_calls: _uniqueKeys ? _uniqueKeys.size : Number(r.unique_calls || 0),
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
    const uniqueCalls = new Set(normalizedCallRecords.map((c) => getUniqueCustomerKey(c))).size;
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
        unique_calls: uniqueCalls,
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

  function handleDownloadHourlyCsv() {
    exportRowsToCsv(
      `hourly-calls-agents-${hourlyReportDate || dateStamp}.csv`,
      [
        "Date",
        "Hour Slot (12-Hr AM/PM)",
        "Calls Made",
        "Connected Calls",
        "Logged-In Agents",
        "Logged-In Agent Names",
      ],
      hourlyReportRows.map((slot) => [
        hourlyReportDate || dateStamp,
        slot.slot_label,
        slot.calls_made,
        slot.connected_calls,
        slot.logged_in_agents,
        (slot.agent_names || []).join("; "),
      ])
    );
  }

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
        name: "12-Hr Hourly",
        headers: [
          "Date",
          "Hour Slot (12-Hr AM/PM)",
          "Calls Made",
          "Connected Calls",
          "Logged-In Agents",
          "Logged-In Agent Names",
        ],
        rows: hourlyReportRows.map((slot) => [
          hourlyReportDate || dateStamp,
          slot.slot_label,
          slot.calls_made,
          slot.connected_calls,
          slot.logged_in_agents,
          (slot.agent_names || []).join("; "),
        ]),
      },
      {
        name: "Session Login-Logout",
        headers: [
          "User ID",
          "Agent Name",
          "Email",
          "Role",
          "Logged In At",
          "Logged Out At",
          "Session Duration",
          "Status",
          "Device / Details",
        ],
        rows: filteredSessionRows.map((s) => [
          s.user_code,
          s.user_name,
          s.email,
          s.role,
          s.login_at ? formatDateTimeAmPm(s.login_at) : "-",
          s.logout_at ? formatDateTimeAmPm(s.logout_at) : "Still Logged In",
          s.duration_label,
          s.status,
          s.device_info,
        ]),
      },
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
          "Unique Calls",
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
          r.unique_calls,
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
    const currentToday = getTodayIstYmd();
    setSelectedUserId("all");
    setSelectedProjectId("all");
    setSelectedSource("all");
    setSelectedDisposition("all");
    setSelectedCallConnectivity("all");
    setSelectedStatus("all");
    setMinDurationFilter("0");
    setOnlyScheduledFollowups(false);
    setDatePreset("this_month");
    setCustomStart("");
    setCustomEnd("");
    setCallSearch("");
    setTrackingFilter("all");
    setTrackingSearch("");
    setSessionDateYmd(currentToday);
    setSessionSearch("");
    setHourlyReportDate(currentToday);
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
    { label: "Unique Calls", value: summary.unique_calls, icon: "🎯", bg: "#f0f9ff", border: "#bae6fd" },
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
    { id: "hourly_report", label: "12-Hr Hourly Report" },
    {
      id: "agent_tracking",
      label: `Agent & Session Tracking (${agentTrackingReport.loggedInCount}/${agentTrackingReport.totalCount} Logged In)`,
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
    { id: "channel_sends", label: "SMS / WhatsApp / Email" },
    { id: "scheduled_exports", label: `Scheduled Exports (${schedules.length})` },
  ];

  const hierarchySubtitle = useMemo(() => {
    const rangeLabel = `${activeRange.start.toLocaleDateString()} – ${activeRange.end.toLocaleDateString()} (Max 1 Month)`;
    const idleLabel = `Idle Auto-Logout: ${inactivityTimeoutMinutes}m`;
    if (isFullTenantViewer) {
      return `Admin View · ${rangeLabel} · ${visibleUsers.length} user(s) · ${idleLabel}`;
    }
    if (role === "supervisor") {
      return `Supervisor View (24-Hr Hierarchy Scope) · ${rangeLabel} · ${visibleUsers.length} visible · ${idleLabel}`;
    }
    if (role === "team_leader" || role === "team_lead" || role === "tl") {
      return `Team Leader View (24-Hr Hierarchy Scope) · ${rangeLabel} · ${visibleUsers.length} visible · ${idleLabel}`;
    }
    if (isAgentRole) {
      return `Agent View · ${rangeLabel} · ${idleLabel}`;
    }
    return `Hierarchy Scope · ${rangeLabel} · ${idleLabel}`;
  }, [isFullTenantViewer, role, isAgentRole, visibleUsers.length, activeRange, inactivityTimeoutMinutes]);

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
          {canUseLargeScreenKeepAlive && typeof onToggleWallboardMode === "function" && (
            <button
              type="button"
              onClick={onToggleWallboardMode}
              title="Keep session active while displaying Reports on a large screen (Supervisor, TL & Admin only)"
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: wallboardMode ? "1px solid #15803d" : "1px solid #cbd5e1",
                background: wallboardMode ? "#16a34a" : "#ffffff",
                color: wallboardMode ? "#ffffff" : "#0f172a",
                fontWeight: 700,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              {wallboardMode
                ? "📺 Large Screen Keep-Alive: ON"
                : "📺 Large Screen Keep-Alive: OFF"}
            </button>
          )}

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

      {/* Primary & Advanced Filters Bar (Max 1-Month Window & No Future Dates Enforced) */}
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
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="previous_day">Particular Day (Backdate)</option>
            <option value="last_7_days">Last 7 Days</option>
            <option value="this_month">This Month (Max 1M)</option>
            <option value="last_1_month">Last 1 Month (31 Days Max)</option>
            <option value="custom">Custom Range (Max 1 Month)</option>
          </select>

          {datePreset === "previous_day" && (
            <input
              type="date"
              max={todayIstYmd}
              value={previousDayDate}
              onChange={(e) => {
                const val = e.target.value;
                setPreviousDayDate(val && val > todayIstYmd ? todayIstYmd : val);
              }}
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
                max={todayIstYmd}
                value={customStart}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomStart(val && val > todayIstYmd ? todayIstYmd : val);
                }}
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
                max={todayIstYmd}
                value={customEnd}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomEnd(val && val > todayIstYmd ? todayIstYmd : val);
                }}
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

          <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
            {isCustomClamped
              ? "Capped to max 1 month (31 days) · No future dates"
              : "Max window: 1 month · No future dates"}
          </span>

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

      {activeReportTab === "overview" && (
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
      )}

      {activeReportTab === "channel_sends" ? (
        <ChannelSendsReport
          session={session}
          rangeStart={activeRange.start}
          rangeEnd={activeRange.end}
          userById={userById}
        />
      ) : activeReportTab === "agent_tracking" ? (
        <AgentTrackingTab
          agentTrackingReport={agentTrackingReport}
          filteredTrackingRows={filteredTrackingRows}
          trackingFilter={trackingFilter}
          setTrackingFilter={setTrackingFilter}
          trackingSearch={trackingSearch}
          setTrackingSearch={setTrackingSearch}
          sessionRows={filteredSessionRows}
          sessionDateYmd={sessionDateYmd}
          setSessionDateYmd={(val) =>
            setSessionDateYmd(val && val > todayIstYmd ? todayIstYmd : val)
          }
          maxDateYmd={todayIstYmd}
          sessionSearch={sessionSearch}
          setSessionSearch={setSessionSearch}
          dateStamp={dateStamp}
        />
      ) : (
        <ReportTablesAndExports
          activeReportTab={activeReportTab}
          isAgentRole={isAgentRole}
          dateStamp={dateStamp}
          maxDateYmd={todayIstYmd}
          summary={summary}
          dispositions={dispositions}
          leadStatuses={leadStatuses}
          recentCalls={recentCalls}
          campaignBreakdown={campaignBreakdown}
          agentBreakdown={agentBreakdown}
          sourceBreakdown={sourceBreakdown}
          dispositionBreakdown={dispositionBreakdown}
          hourlyReportRows={hourlyReportRows}
          hourlyReportDate={hourlyReportDate}
          setHourlyReportDate={(val) =>
            setHourlyReportDate(val && val > todayIstYmd ? todayIstYmd : val)
          }
          handleDownloadHourlyCsv={handleDownloadHourlyCsv}
          transactionRows={transactionRows}
          filteredCallLogsForTab={filteredCallLogsForTab}
          callSearch={callSearch}
          setCallSearch={setCallSearch}
          userById={userById}
          projectNameById={projectNameById}
          handleDownloadTransactionsAndFormCsv={handleDownloadTransactionsAndFormCsv}
          schedules={schedules}
          scheduleName={scheduleName}
          setScheduleName={setScheduleName}
          scheduleFrequency={scheduleFrequency}
          setScheduleFrequency={setScheduleFrequency}
          scheduleTimeIst={scheduleTimeIst}
          setScheduleTimeIst={setScheduleTimeIst}
          scheduleFormat={scheduleFormat}
          setScheduleFormat={setScheduleFormat}
          scheduleNotice={scheduleNotice}
          handleAddSchedule={handleAddSchedule}
          handleRunScheduleNow={handleRunScheduleNow}
          handleToggleSchedule={handleToggleSchedule}
          handleDeleteSchedule={handleDeleteSchedule}
          canEditLeadStatus={!isAgentRole}
          statusOptionsForProject={statusOptionsForProject}
          onChangeLeadStatus={handleChangeLeadStatus}
          savingStatusRowId={savingStatusRowId}
          statusEditError={statusEditError}
        />
      )}
    </section>
  );
}
