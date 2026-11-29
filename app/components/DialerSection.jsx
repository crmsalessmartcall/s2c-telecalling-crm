"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

function getCustomFields(lead) {
  return lead?.custom_fields && typeof lead.custom_fields === "object"
    ? lead.custom_fields
    : {};
}

function getLeadFieldValue(lead, key) {
  if (!lead || !key) return "";
  if (key in lead && lead[key] !== undefined && lead[key] !== null) {
    return lead[key];
  }
  const cf = getCustomFields(lead);
  if (key in cf && cf[key] !== undefined && cf[key] !== null) {
    return cf[key];
  }
  return "";
}

function formatLocalInput(isoOrMs) {
  if (!isoOrMs) return "";
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function formatDurationClock(totalSeconds) {
  const sec = Math.max(0, Number(totalSeconds || 0));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function maskPhone(phone) {
  const raw = String(phone || "");
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function getStatusBadgeStyle(status) {
  const st = String(status || "new").toLowerCase();
  if (st === "converted" || st === "connected" || st === "completed") {
    return { bg: "#dcfce7", color: "#166534", border: "#86efac", label: `✓ ${st}` };
  }
  if (st === "follow_up") {
    return { bg: "#fef3c7", color: "#92400e", border: "#fcd34d", label: "⏰ Follow-Up" };
  }
  if (st === "closed" || st === "no_answer" || st === "busy") {
    return { bg: "#fee2e2", color: "#991b1b", border: "#fca5a5", label: `• ${st}` };
  }
  return { bg: "#dbeafe", color: "#1e40af", border: "#93c5fd", label: "✨ Fresh Lead" };
}

function isLeadClosedOrDone(lead) {
  if (!lead || lead.is_deleted || lead.is_closed === true) return true;
  const st = String(lead.status || "").toLowerCase();
  if (["closed", "converted", "completed", "won", "lost"].includes(st)) return true;
  const disp = String(lead.disposition || "").trim().toLowerCase();
  return disp === "close" || disp === "closed";
}

function isFollowUpDueOrActive(lead, nowMs = Date.now()) {
  if (isLeadClosedOrDone(lead)) return false;
  const st = String(lead?.status || "").toLowerCase();
  const disp = String(lead?.disposition || "").toLowerCase();
  const hasFuFlag = st === "follow_up" || disp.includes("call back") || disp.includes("follow");
  if (!lead?.follow_up_at) return hasFuFlag;
  const fuMs = new Date(lead.follow_up_at).getTime();
  if (Number.isNaN(fuMs)) return hasFuFlag;
  return fuMs <= nowMs + 60000 || hasFuFlag;
}

function isFreshLead(lead, nowMs = Date.now()) {
  if (isLeadClosedOrDone(lead)) return false;
  if (isFollowUpDueOrActive(lead, nowMs)) return false;
  const st = String(lead?.status || "new").toLowerCase();
  return !lead?.last_called_at && !lead?.disposition && st === "new";
}

function dispositionRequiresFollowUp(dispObj, dispName) {
  if (dispObj && typeof dispObj.requires_followup === "boolean") {
    return dispObj.requires_followup;
  }
  const lower = String(dispName || "").toLowerCase();
  return (
    lower.includes("follow") ||
    lower.includes("call back") ||
    lower.includes("callback")
  );
}

function getLeadHistory(lead) {
  const cf = getCustomFields(lead);
  const rawList = Array.isArray(lead?.call_history)
    ? lead.call_history
    : Array.isArray(cf?.call_history)
    ? cf.call_history
    : [];

  if (rawList.length > 0) {
    return rawList.map((entry, idx) => ({
      id: entry?.id || `hist-${idx}`,
      timestamp: entry?.timestamp || entry?.called_at || entry?.created_at || "",
      disposition: entry?.disposition || "—",
      comment: entry?.comment || entry?.remark || entry?.notes || "—",
      duration: entry?.duration || entry?.call_duration || "—",
    }));
  }

  if (lead?.last_called_at || lead?.disposition || lead?.notes) {
    return [
      {
        id: `hist-latest-${lead?.id || "0"}`,
        timestamp: lead.last_called_at || lead.updated_at || "",
        disposition: lead.disposition || "—",
        comment: lead.notes || getLeadFieldValue(lead, "remark") || "—",
        duration: lead.call_duration || cf.call_duration || "—",
      },
    ];
  }

  return [];
}

function matchesFilter(lead, filter, userById, nowMs) {
  if (isLeadClosedOrDone(lead)) return false;

  if (Array.isArray(filter.campaignIds) && filter.campaignIds.length > 0) {
    const allowed = new Set(filter.campaignIds.map(String));
    if (!allowed.has(String(lead.project_id || ""))) return false;
  }

  if (filter.status !== "all" && (lead.status || "new") !== filter.status) return false;

  if (filter.disposition !== "all") {
    if (filter.disposition === "__none__" && lead.disposition) return false;
    if (
      filter.disposition !== "__none__" &&
      (lead.disposition || "") !== filter.disposition
    ) {
      return false;
    }
  }

  const isFresh = isFreshLead(lead, nowMs);
  const isFollowup = isFollowUpDueOrActive(lead, nowMs);

  if (filter.callKind === "fresh" && !isFresh) return false;
  if (filter.callKind === "followup" && !isFollowup) return false;
  if (filter.callKind === "fresh_and_followup" && !isFresh && !isFollowup) return false;

  if (filter.paramKey && filter.paramValue.trim()) {
    const needle = filter.paramValue.trim().toLowerCase();
    if (filter.paramKey === "user_id") {
      const uid = String(userById?.[lead.assigned_to]?.user_id || "").toLowerCase();
      if (!uid.includes(needle)) return false;
    } else {
      const val = getLeadFieldValue(lead, filter.paramKey);
      if (!String(val).toLowerCase().includes(needle)) return false;
    }
  }

  return true;
}

/**
 * Interleaves leads in round-robin order across campaigns:
 * 1st from Campaign A, 1st from Campaign B, 1st from Campaign C,
 * then 2nd from each, and continues through remaining leads of any campaign.
 */
function buildRoundRobinCampaignQueue(leadsList, orderedCampaignIds) {
  const buckets = new Map();
  const discoveredOrder = [];

  for (const cid of orderedCampaignIds || []) {
    const key = String(cid);
    if (!buckets.has(key)) {
      buckets.set(key, []);
      discoveredOrder.push(key);
    }
  }

  for (const lead of leadsList || []) {
    const key = String(lead.project_id || "__none__");
    if (!buckets.has(key)) {
      buckets.set(key, []);
      discoveredOrder.push(key);
    }
    buckets.get(key).push(lead);
  }

  const result = [];
  let addedInPass = true;
  let passIdx = 0;

  while (addedInPass) {
    addedInPass = false;
    for (const key of discoveredOrder) {
      const list = buckets.get(key) || [];
      if (passIdx < list.length) {
        result.push(list[passIdx]);
        addedInPass = true;
      }
    }
    passIdx += 1;
  }

  return result;
}

export default function DialerSection({
  session,
  profile,
  selectedTenantScope,
  activeProjects = [],
  selectedProjectId,
  teamUsers = [],
  leads = [],
  callFields = [],
  dispositions = [],
  forms = [],
  callLogs = [],
  initialDialLead,
  onClearInitialDialLead,
  onReload,
  onNotify,
}) {
  const isAgent = profile?.role === "agent";
  const canEditPrimaryPhone =
    !isAgent &&
    ["admin", "super_admin", "tenant_admin", "manager"].includes(
      String(profile?.role || "").toLowerCase()
    );

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [localLeadPatches, setLocalLeadPatches] = useState({});

  const allActiveIds = useMemo(
    () => (activeProjects || []).map((p) => p.id).filter(Boolean),
    [activeProjects]
  );

  const [filter, setFilter] = useState(() => ({
    campaignIds: selectedProjectId ? [selectedProjectId] : allActiveIds,
    status: "all",
    disposition: "all",
    callKind: "all",
    paramKey: "",
    paramValue: "",
  }));

  useEffect(() => {
    setFilter((prev) => {
      if (prev.campaignIds && prev.campaignIds.length > 0) return prev;
      if (selectedProjectId) return { ...prev, campaignIds: [selectedProjectId] };
      if (allActiveIds.length > 0) return { ...prev, campaignIds: allActiveIds };
      return prev;
    });
  }, [selectedProjectId, allActiveIds]);

  const [queueActive, setQueueActive] = useState(false);
  const [queueLeadIds, setQueueLeadIds] = useState([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [liveSeconds, setLiveSeconds] = useState(0);

  // Single-lead workspace state inside Dialer
  const [leadNameVal, setLeadNameVal] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [primaryPhoneVal, setPrimaryPhoneVal] = useState("");
  const [editingPrimaryPhone, setEditingPrimaryPhone] = useState(false);
  const [callPlacedLocal, setCallPlacedLocal] = useState(false);
  const [customFieldEdits, setCustomFieldEdits] = useState({});
  const [editingFieldKeys, setEditingFieldKeys] = useState({});
  const [expandedHistoryIds, setExpandedHistoryIds] = useState({});
  const [dynamicFormValues, setDynamicFormValues] = useState({});
  const [validationError, setValidationError] = useState("");
  const [savingCall, setSavingCall] = useState(false);

  const [form, setForm] = useState({
    lead_id: "",
    phone: "",
    status: "connected",
    disposition: "",
    notes: "",
    duration_seconds: 0,
    follow_up_at: "",
    custom_fields: {},
    callStartedAt: null,
  });

  const effectiveLeads = useMemo(() => {
    return (leads || [])
      .filter((l) => l && !l.is_deleted)
      .map((l) => ({
        ...l,
        ...(localLeadPatches[l.id] || {}),
      }));
  }, [leads, localLeadPatches]);

  const userById = useMemo(() => {
    const map = {};
    for (const u of teamUsers || []) {
      map[u.id] = u;
    }
    return map;
  }, [teamUsers]);

  const projectById = useMemo(() => {
    const map = {};
    for (const p of activeProjects || []) {
      map[p.id] = p;
    }
    return map;
  }, [activeProjects]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!form.callStartedAt) {
      setLiveSeconds(0);
      return;
    }
    const tick = () => {
      const elapsed = Math.max(
        0,
        Math.round((Date.now() - new Date(form.callStartedAt).getTime()) / 1000)
      );
      setLiveSeconds(elapsed);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [form.callStartedAt]);

  function hydrateWorkspaceFromLead(lead) {
    if (!lead) return;
    const cf = getCustomFields(lead);
    const nextEdits = {};
    for (const item of callFields || []) {
      if (item?.field_key) {
        nextEdits[item.field_key] = getLeadFieldValue(lead, item.field_key);
      }
    }
    setLeadNameVal(lead.name || "");
    setEditingName(false);
    setPrimaryPhoneVal(lead.phone || "");
    setEditingPrimaryPhone(false);
    setCallPlacedLocal(false);
    setCustomFieldEdits(nextEdits);
    setEditingFieldKeys({});
    setExpandedHistoryIds({});
    setDynamicFormValues({});
    setValidationError("");

    setForm({
      lead_id: lead.id || "",
      phone: lead.phone || "",
      status: "connected",
      disposition: lead.disposition || "",
      notes: lead.notes || "",
      duration_seconds: 0,
      follow_up_at: lead.follow_up_at ? formatLocalInput(lead.follow_up_at) : "",
      custom_fields: { ...cf },
      callStartedAt: null,
    });
  }

  useEffect(() => {
    if (!initialDialLead) return;
    const leadHidePhone = Boolean(projectById[initialDialLead.project_id]?.hide_phone_numbers);
    setQueueActive(false);
    setQueueLeadIds([]);
    setQueueIndex(0);
    hydrateWorkspaceFromLead(initialDialLead);
    setForm((prev) => ({
      ...prev,
      status: "connected",
      callStartedAt: new Date().toISOString(),
    }));
    onNotify?.(
      `Started call to ${initialDialLead.name} (${
        leadHidePhone ? maskPhone(initialDialLead.phone) : initialDialLead.phone
      }).`
    );
    onClearInitialDialLead?.();
  }, [initialDialLead, onClearInitialDialLead, onNotify, projectById]);

  const [callLogPage, setCallLogPage] = useState(1);
  const [expandedCallIds, setExpandedCallIds] = useState({});

  const paramOptions = useMemo(() => {
    const base = [
      { key: "city", label: "City (city)" },
      { key: "user_id", label: "User ID (user_id)" },
    ];
    for (const cf of callFields || []) {
      if (cf.field_key && cf.field_key !== "city" && cf.field_key !== "user_id") {
        base.push({ key: cf.field_key, label: `${cf.label} (${cf.field_key})` });
      }
    }
    return base;
  }, [callFields]);

  const orderedCampaignIds = useMemo(() => {
    if (Array.isArray(filter.campaignIds) && filter.campaignIds.length > 0) {
      return filter.campaignIds;
    }
    return allActiveIds;
  }, [filter.campaignIds, allActiveIds]);

  /**
   * Computed queue:
   * - Filters by selected campaigns, call kind, status, disposition, and parameter filter.
   * - For agents: orders assigned leads first (round-robin across selected campaigns),
   *   followed by unassigned leads (round-robin across selected campaigns).
   */
  const computedQueueLeads = useMemo(() => {
    const filtered = effectiveLeads.filter((l) =>
      matchesFilter(l, filter, userById, nowTick)
    );

    if (!isAgent || !profile?.id) {
      return buildRoundRobinCampaignQueue(filtered, orderedCampaignIds);
    }

    const assignedToMe = filtered.filter((l) => l.assigned_to === profile.id);
    const unassignedPool = filtered.filter((l) => !l.assigned_to);

    return [
      ...buildRoundRobinCampaignQueue(assignedToMe, orderedCampaignIds),
      ...buildRoundRobinCampaignQueue(unassignedPool, orderedCampaignIds),
    ];
  }, [effectiveLeads, filter, userById, nowTick, isAgent, profile?.id, orderedCampaignIds]);

  const queueLeads = useMemo(() => {
    if (!queueActive) return computedQueueLeads;
    const byId = new Map(effectiveLeads.map((l) => [l.id, l]));
    const activeIdsSet = new Set(queueLeadIds);
    const preserved = queueLeadIds
      .map((id) => byId.get(id))
      .filter((l) => l && matchesFilter(l, filter, userById, nowTick));

    // Incorporate any newly matching follow-up leads dynamically without losing current order
    const extras = computedQueueLeads.filter((l) => !activeIdsSet.has(l.id));
    return [...preserved, ...extras];
  }, [queueActive, queueLeadIds, computedQueueLeads, effectiveLeads, filter, userById, nowTick]);

  const currentLead = useMemo(() => {
    if (queueActive && queueLeads.length > 0) {
      return queueLeads[Math.min(queueIndex, queueLeads.length - 1)] || null;
    }
    if (form.lead_id) {
      return effectiveLeads.find((l) => l.id === form.lead_id) || null;
    }
    return null;
  }, [queueActive, queueLeads, queueIndex, form.lead_id, effectiveLeads]);

  const currentAssignee = currentLead?.assigned_to ? userById[currentLead.assigned_to] : null;
  const activeCampaignId =
    currentLead?.project_id ||
    (orderedCampaignIds.length === 1 ? orderedCampaignIds[0] : "") ||
    selectedProjectId ||
    "";
  const hidePhone = Boolean(projectById[activeCampaignId]?.hide_phone_numbers);

  const selectedDispositionObj = useMemo(
    () => (dispositions || []).find((d) => d.name === form.disposition) || null,
    [dispositions, form.disposition]
  );

  const showFollowUpInput = useMemo(() => {
    if (!form.disposition) return false;
    return dispositionRequiresFollowUp(selectedDispositionObj, form.disposition);
  }, [form.disposition, selectedDispositionObj]);

  const matchedForms = useMemo(() => {
    if (!form.disposition) return [];
    return (forms || []).filter((fm) => {
      const linked = Array.isArray(fm.linked_dispositions)
        ? fm.linked_dispositions
        : [];
      return linked.includes(form.disposition);
    });
  }, [forms, form.disposition]);

  const displayedCustomFields = useMemo(
    () => (callFields || []).filter((cf) => cf?.is_displayed !== false),
    [callFields]
  );

  const minFollowUpInput = useMemo(() => formatLocalInput(nowTick), [nowTick]);

  const todayStats = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const todayCalls = (callLogs || []).filter((c) => {
      const t = c.created_at ? new Date(c.created_at).getTime() : 0;
      return !Number.isNaN(t) && t >= todayMs;
    });
    const connected = todayCalls.filter((c) =>
      ["connected", "completed", "converted"].includes(String(c.status || "").toLowerCase())
    ).length;
    return {
      callsToday: todayCalls.length,
      connectedToday: connected,
      queueRemaining: queueActive
        ? Math.max(0, queueLeads.length - queueIndex)
        : queueLeads.length,
    };
  }, [callLogs, queueActive, queueLeads, queueIndex]);

  const CALLS_PER_PAGE = 10;
  const totalPages = Math.max(1, Math.ceil((callLogs || []).length / CALLS_PER_PAGE));
  const pageCalls = useMemo(() => {
    const start = (callLogPage - 1) * CALLS_PER_PAGE;
    return (callLogs || []).slice(start, start + CALLS_PER_PAGE);
  }, [callLogs, callLogPage]);

  function toggleCampaignSelection(campaignId) {
    setFilter((prev) => {
      const current = Array.isArray(prev.campaignIds) ? prev.campaignIds : [];
      const exists = current.includes(campaignId);
      const nextIds = exists
        ? current.filter((id) => id !== campaignId)
        : [...current, campaignId];
      return { ...prev, campaignIds: nextIds };
    });
  }

  function selectAllCampaigns() {
    setFilter((prev) => ({ ...prev, campaignIds: [...allActiveIds] }));
  }

  function clearCampaignSelection() {
    setFilter((prev) => ({ ...prev, campaignIds: [] }));
  }

  function applyQuickFollowUpOffset(hoursToAdd) {
    const targetMs = Date.now() + hoursToAdd * 60 * 60 * 1000;
    setForm((prev) => ({
      ...prev,
      follow_up_at: formatLocalInput(targetMs),
    }));
    setValidationError("");
  }

  function handleDispositionChange(nextDispositionName) {
    const dispObj = (dispositions || []).find((d) => d.name === nextDispositionName);
    const needsFu = dispositionRequiresFollowUp(dispObj, nextDispositionName);
    const nowLocal = formatLocalInput(Date.now());
    setForm((prev) => {
      const nextFollowUp = needsFu
        ? prev.follow_up_at && prev.follow_up_at >= nowLocal
          ? prev.follow_up_at
          : formatLocalInput(Date.now() + 24 * 60 * 60 * 1000)
        : prev.follow_up_at;
      return {
        ...prev,
        disposition: nextDispositionName,
        follow_up_at: nextFollowUp,
      };
    });
    setValidationError("");
  }

  function handleApplyQueue(e) {
    e.preventDefault();
    if (computedQueueLeads.length === 0) {
      setQueueActive(false);
      setQueueLeadIds([]);
      setQueueIndex(0);
      onNotify?.("No pending leads match the selected campaigns and filter.");
      return;
    }

    const ids = computedQueueLeads.map((l) => l.id);
    setQueueActive(true);
    setQueueLeadIds(ids);
    setQueueIndex(0);
    hydrateWorkspaceFromLead(computedQueueLeads[0]);
    onNotify?.(
      `Loaded ${computedQueueLeads.length} lead(s) across ${
        orderedCampaignIds.length || "all"
      } campaign(s) (1 of ${computedQueueLeads.length}).`
    );
  }

  function handleLocalCallClick(targetPhone, e) {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    const phoneNum = targetPhone || primaryPhoneVal || form.phone;
    if (!phoneNum) {
      onNotify?.("No phone number available to call.");
      return;
    }
    setCallPlacedLocal(true);
    setForm((prev) => ({
      ...prev,
      phone: phoneNum,
      status: "connected",
      callStartedAt: prev.callStartedAt || new Date().toISOString(),
    }));
  }

  function handleEndCall() {
    setForm((prev) => {
      const elapsed = prev.callStartedAt
        ? Math.max(1, Math.round((Date.now() - new Date(prev.callStartedAt).getTime()) / 1000))
        : prev.duration_seconds || 15;
      return { ...prev, duration_seconds: elapsed, callStartedAt: null };
    });
    onNotify?.("Call ended. Set disposition/follow-up and choose Save & Next or Save & Stop.");
  }

  function handleCancelCall() {
    setCallPlacedLocal(false);
    setForm((prev) => ({
      ...prev,
      callStartedAt: null,
      duration_seconds: 0,
      status: "no_answer",
    }));
    onNotify?.("Active call cancelled.");
  }

  async function saveCall({ moveToNext }) {
    if (!session?.access_token) return;
    const phoneToSave = (primaryPhoneVal || form.phone || "").trim();
    if (!phoneToSave) {
      onNotify?.("Phone number is required to save call log.");
      return;
    }

    if (showFollowUpInput && !form.follow_up_at) {
      setValidationError(
        `Disposition "${form.disposition}" requires a follow-up date and time.`
      );
      return;
    }

    if (showFollowUpInput && form.follow_up_at) {
      const pickedMs = new Date(form.follow_up_at).getTime();
      const minMs = new Date(formatLocalInput(Date.now())).getTime();
      if (Number.isNaN(pickedMs) || pickedMs < minMs) {
        setValidationError(
          "Backdated follow-ups are not allowed. Choose current time or a future time."
        );
        return;
      }
    }

    setValidationError("");
    setSavingCall(true);

    try {
      const duration = form.callStartedAt
        ? Math.max(1, Math.round((Date.now() - new Date(form.callStartedAt).getTime()) / 1000))
        : Number(form.duration_seconds || 0);

      const effectiveFollowUpIso = form.follow_up_at
        ? new Date(form.follow_up_at).toISOString()
        : null;
      const isCloseDisp = String(form.disposition || "").trim().toLowerCase() === "close";
      const isFollowUpDisp =
        Boolean(effectiveFollowUpIso) ||
        dispositionRequiresFollowUp(selectedDispositionObj, form.disposition);

      const nextLeadStatus = isCloseDisp
        ? "closed"
        : isFollowUpDisp
        ? "follow_up"
        : form.disposition
        ? "contacted"
        : currentLead?.status || "contacted";

      // If agent is calling an unassigned lead, allocate it to the agent upon saving
      const shouldAllocateToMe =
        Boolean(currentLead?.id) && isAgent && profile?.id && !currentLead?.assigned_to;
      const nextAssignedTo = shouldAllocateToMe
        ? profile.id
        : currentLead?.assigned_to || null;

      const existingCf = getCustomFields(currentLead);
      const existingHistory = getLeadHistory(currentLead);
      const newHistoryEntry = {
        id: `call-${Date.now()}`,
        timestamp: new Date().toISOString(),
        disposition: form.disposition || currentLead?.disposition || "—",
        comment: form.notes.trim() || "—",
        duration: `${duration}s`,
      };

      const mergedCustomFields = {
        ...existingCf,
        ...form.custom_fields,
        ...customFieldEdits,
        ...(form.notes.trim() ? { remark: form.notes.trim() } : {}),
        ...(Object.keys(dynamicFormValues).length > 0
          ? { call_form_data: dynamicFormValues }
          : {}),
        call_history: [newHistoryEntry, ...existingHistory],
      };

      const res = await safeJsonFetch("/api/calls", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          tenant_id:
            profile?.role === "super_admin" ? selectedTenantScope || undefined : undefined,
          project_id: activeCampaignId || null,
          lead_id: form.lead_id || currentLead?.id || null,
          phone: phoneToSave,
          status: form.status,
          disposition: form.disposition || null,
          notes: form.notes || null,
          duration_seconds: duration,
          follow_up_at: effectiveFollowUpIso,
          assigned_to: nextAssignedTo,
          custom_fields: mergedCustomFields,
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save call log.");
        return;
      }

      const activeLeadId = form.lead_id || currentLead?.id;
      if (activeLeadId) {
        const leadPatch = {
          name: leadNameVal.trim() || currentLead?.name,
          phone: canEditPrimaryPhone ? phoneToSave : currentLead?.phone,
          status: nextLeadStatus,
          disposition: form.disposition || currentLead?.disposition || null,
          follow_up_at: effectiveFollowUpIso,
          last_called_at: new Date().toISOString(),
          notes: form.notes || currentLead?.notes || null,
          ...(nextAssignedTo ? { assigned_to: nextAssignedTo } : {}),
          custom_fields: mergedCustomFields,
        };

        setLocalLeadPatches((prev) => ({
          ...prev,
          [activeLeadId]: { ...(prev[activeLeadId] || {}), ...leadPatch },
        }));

        await safeJsonFetch("/api/leads", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: activeLeadId,
            lead_ids: [activeLeadId],
            ...leadPatch,
          }),
        });
      }

      if (shouldAllocateToMe) {
        onNotify?.(
          `Allocated unassigned lead "${leadNameVal || phoneToSave}" to you.`
        );
      }

      await onReload?.();

      const remainingAfterSave = queueLeads.filter((l) => l.id !== activeLeadId);
      if (moveToNext && queueActive && remainingAfterSave.length > 0) {
        const nextLead = remainingAfterSave[0];
        setQueueLeadIds(remainingAfterSave.map((l) => l.id));
        setQueueIndex(0);
        hydrateWorkspaceFromLead(nextLead);
        onNotify?.(
          `Saved call. Next lead (1 of ${remainingAfterSave.length}): ${
            nextLead.name || nextLead.phone
          }.`
        );
      } else if (moveToNext && queueActive) {
        setQueueActive(false);
        setQueueLeadIds([]);
        setQueueIndex(0);
        onNotify?.("Saved call. All leads in the selected queue have been completed.");
      } else {
        setQueueActive(false);
        setQueueLeadIds([]);
        setQueueIndex(0);
        setCallPlacedLocal(false);
        setForm((prev) => ({ ...prev, callStartedAt: null, notes: "", follow_up_at: "" }));
        onNotify?.("Call saved and dialer stopped.");
      }
    } finally {
      setSavingCall(false);
    }
  }

  async function handleQuickFollowUp(leadId) {
    if (!session?.access_token || !leadId) return;
    const followUpIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const res = await safeJsonFetch("/api/leads", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        lead_id: leadId,
        status: "follow_up",
        follow_up_at: followUpIso,
      }),
    });
    if (!res.ok) {
      onNotify?.(res.data?.error || "Failed to schedule follow-up.");
      return;
    }
    setLocalLeadPatches((prev) => ({
      ...prev,
      [leadId]: { ...(prev[leadId] || {}), status: "follow_up", follow_up_at: followUpIso },
    }));
    onNotify?.("Scheduled +24h follow-up for lead.");
    await onReload?.();
  }

  const badge = getStatusBadgeStyle(currentLead?.status || form.status);
  const currentHistory = getLeadHistory(currentLead);
  const campaignNameForLead =
    projectById[currentLead?.project_id]?.name ||
    projectById[activeCampaignId]?.name ||
    "All Selected Campaigns";

  return (
    <section>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 14,
        }}
      >
        <h3 style={{ margin: 0 }}>
          📞 {isAgent ? "My Calling Desk" : "SmartCall Dialer Console"}
        </h3>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span
            style={{
              padding: "5px 10px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              background: "#eff6ff",
              color: "#1d4ed8",
              border: "1px solid #bfdbfe",
            }}
          >
            📊 Calls Today: {todayStats.callsToday}
          </span>
          <span
            style={{
              padding: "5px 10px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              background: "#f0fdf4",
              color: "#15803d",
              border: "1px solid #bbf7d0",
            }}
          >
            ✅ Connected: {todayStats.connectedToday}
          </span>
          <span
            style={{
              padding: "5px 10px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              background: "#fefce8",
              color: "#a16207",
              border: "1px solid #fef08a",
            }}
          >
            📋 Queue Ready: {todayStats.queueRemaining}
          </span>
        </div>
      </div>

      {/* Multi-Campaign Selection & Re-Filter Bar */}
      <form
        onSubmit={handleApplyQueue}
        style={{
          padding: 14,
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#f8fafc",
          marginBottom: 16,
          display: "grid",
          gap: 12,
        }}
      >
        <div style={{ display: "grid", gap: 6 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <strong style={{ fontSize: 12.5, color: "#0f172a" }}>
              Select Campaigns ({orderedCampaignIds.length} selected ·{" "}
              {computedQueueLeads.length} calls available)
            </strong>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                onClick={selectAllCampaigns}
                style={{
                  padding: "3px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Select All
              </button>
              <button
                type="button"
                onClick={clearCampaignSelection}
                style={{
                  padding: "3px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Clear
              </button>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {(activeProjects || []).map((proj) => {
              const checked = (filter.campaignIds || []).includes(proj.id);
              return (
                <label
                  key={proj.id}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 10px",
                    borderRadius: 7,
                    border: checked ? "1px solid #059669" : "1px solid #cbd5e1",
                    background: checked ? "#ecfdf5" : "#ffffff",
                    color: checked ? "#047857" : "#334155",
                    fontSize: 12,
                    fontWeight: checked ? 700 : 500,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleCampaignSelection(proj.id)}
                  />
                  <span>{proj.name}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
            paddingTop: 4,
            borderTop: "1px solid #e2e8f0",
          }}
        >
          <select
            value={filter.callKind}
            onChange={(e) => setFilter((f) => ({ ...f, callKind: e.target.value }))}
            style={{ padding: "6px 8px", borderRadius: 6, background: "#ffffff" }}
          >
            <option value="all">Fresh &amp; Follow-Up</option>
            <option value="fresh">Only Fresh Call</option>
            <option value="followup">Only Follow-Up Call</option>
            <option value="fresh_and_followup">Fresh + Follow-Up Queue</option>
          </select>

          <select
            value={filter.status}
            onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value }))}
            style={{ padding: "6px 8px", borderRadius: 6, background: "#ffffff" }}
          >
            <option value="all">All Statuses</option>
            <option value="new">new</option>
            <option value="contacted">contacted</option>
            <option value="follow_up">follow_up</option>
            <option value="converted">converted</option>
            <option value="closed">closed</option>
          </select>

          <select
            value={filter.disposition}
            onChange={(e) => setFilter((f) => ({ ...f, disposition: e.target.value }))}
            style={{ padding: "6px 8px", borderRadius: 6, background: "#ffffff" }}
          >
            <option value="all">All Dispositions</option>
            <option value="__none__">No Disposition</option>
            {(dispositions || []).map((d) => (
              <option key={d.id || d.name} value={d.name}>
                {d.name}
              </option>
            ))}
          </select>

          {!isAgent && (
            <>
              <select
                value={filter.paramKey}
                onChange={(e) => setFilter((f) => ({ ...f, paramKey: e.target.value }))}
                style={{ padding: "6px 8px", borderRadius: 6, background: "#ffffff" }}
              >
                <option value="">Parameter Filter</option>
                {paramOptions.map((po) => (
                  <option key={po.key} value={po.key}>
                    {po.label}
                  </option>
                ))}
              </select>

              <input
                placeholder="Filter value (e.g. Mumbai or user ID)"
                value={filter.paramValue}
                onChange={(e) => setFilter((f) => ({ ...f, paramValue: e.target.value }))}
                style={{
                  width: 175,
                  padding: "6px 8px",
                  borderRadius: 6,
                  background: "#ffffff",
                }}
              />
            </>
          )}

          <button
            type="submit"
            style={{
              fontWeight: 700,
              padding: "7px 14px",
              borderRadius: 6,
              border: "1px solid #1d4ed8",
              background: "#2563eb",
              color: "#ffffff",
              cursor: "pointer",
            }}
          >
            ▶ Start / Load Queue ({computedQueueLeads.length})
          </button>
        </div>
      </form>

      {/* Single-Lead Calling Workspace inside Dialer */}
      <div
        style={{
          padding: 16,
          border: form.callStartedAt ? "2px solid #16a34a" : "1px solid #cbd5e1",
          borderRadius: 12,
          background: "#ffffff",
          marginBottom: 22,
          boxShadow: "0 1px 4px rgba(15, 23, 42, 0.05)",
          display: "grid",
          gap: 14,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h4 style={{ margin: 0, fontSize: 16 }}>
              {leadNameVal || currentLead?.name || "Calling Workspace"}{" "}
              {queueActive && queueLeads.length > 0
                ? `(Lead ${Math.min(queueIndex + 1, queueLeads.length)} of ${
                    queueLeads.length
                  })`
                : currentLead
                ? `(${campaignNameForLead})`
                : "(Direct / Manual)"}
            </h4>

            <span
              style={{
                padding: "3px 10px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                background: badge.bg,
                color: badge.color,
                border: `1px solid ${badge.border}`,
              }}
            >
              {badge.label}
            </span>

            {currentLead && isAgent && !currentLead.assigned_to && (
              <span
                style={{
                  padding: "3px 9px",
                  borderRadius: 999,
                  fontSize: 11.5,
                  fontWeight: 700,
                  background: "#fef3c7",
                  color: "#92400e",
                  border: "1px solid #fcd34d",
                }}
              >
                Unassigned Pool (Allocates to You on Save)
              </span>
            )}

            {form.callStartedAt && (
              <span
                style={{
                  padding: "3px 10px",
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 700,
                  background: "#dcfce7",
                  color: "#166534",
                  border: "1px solid #4ade80",
                }}
              >
                ● Live Call: {formatDurationClock(liveSeconds)}
              </span>
            )}
          </div>

          {!queueActive && !currentLead && (
            <input
              placeholder="Phone number..."
              value={hidePhone ? maskPhone(form.phone) : form.phone}
              readOnly={hidePhone}
              onChange={(e) => {
                if (!hidePhone) {
                  const val = e.target.value;
                  setPrimaryPhoneVal(val);
                  setForm((prev) => ({ ...prev, phone: val }));
                }
              }}
              style={{
                width: 210,
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #94a3b8",
              }}
            />
          )}
        </div>

        {/* Prospect Details Box with Inline Edit */}
        <div
          style={{
            border: "1px solid #bbf7d0",
            borderRadius: 8,
            overflow: "hidden",
            background: "#ffffff",
          }}
        >
          <div
            style={{
              padding: "8px 14px",
              background: "#dcfce7",
              color: "#166534",
              fontWeight: 700,
              fontSize: 13,
            }}
          >
            Prospect details · Campaign: {campaignNameForLead}
          </div>

          <div style={{ padding: 14, display: "grid", gap: 10, fontSize: 13 }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "150px 1fr",
                alignItems: "center",
                gap: 10,
              }}
            >
              <strong style={{ color: "#334155" }}>Name</strong>
              {editingName ? (
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <input
                    type="text"
                    value={leadNameVal}
                    onChange={(e) => setLeadNameVal(e.target.value)}
                    style={{
                      padding: "5px 8px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      minWidth: 200,
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setEditingName(false)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#f8fafc",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Done
                  </button>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <span>{leadNameVal || currentLead?.name || "Direct Number"}</span>
                  <button
                    type="button"
                    onClick={() => setEditingName(true)}
                    style={{
                      padding: "2px 8px",
                      borderRadius: 5,
                      border: "1px solid #cbd5e1",
                      background: "#f8fafc",
                      color: "#0f766e",
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    edit
                  </button>
                </div>
              )}
            </div>

            {!isAgent && (
              <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                <strong style={{ color: "#334155" }}>Assigned User ID</strong>
                <span>
                  <code>{currentAssignee?.user_id || "Unassigned"}</code>
                </span>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
              <strong style={{ color: "#334155" }}>Follow-Up</strong>
              <span>
                {currentLead?.follow_up_at
                  ? new Date(currentLead.follow_up_at).toLocaleString()
                  : "None"}
              </span>
            </div>

            {displayedCustomFields.map((cf) => {
              const key = cf.field_key;
              const editable = cf.is_editable !== false;
              const isEditingThis = Boolean(editable && editingFieldKeys[key]);
              const currentVal =
                key in customFieldEdits
                  ? customFieldEdits[key]
                  : getLeadFieldValue(currentLead, key);

              return (
                <div
                  key={cf.id || key}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "150px 1fr",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <strong style={{ color: "#334155" }}>{cf.label || key}</strong>
                  {isEditingThis ? (
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <input
                        type={
                          cf.field_type === "number"
                            ? "number"
                            : cf.field_type === "date"
                            ? "date"
                            : "text"
                        }
                        value={currentVal}
                        onChange={(e) =>
                          setCustomFieldEdits((prev) => ({
                            ...prev,
                            [key]: e.target.value,
                          }))
                        }
                        style={{
                          padding: "5px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          minWidth: 180,
                        }}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setEditingFieldKeys((prev) => ({ ...prev, [key]: false }))
                        }
                        style={{
                          padding: "4px 10px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          background: "#f8fafc",
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        Done
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                      <span>{currentVal !== "" ? String(currentVal) : "N/A"}</span>
                      {editable && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditingFieldKeys((prev) => ({ ...prev, [key]: true }))
                          }
                          style={{
                            padding: "2px 8px",
                            borderRadius: 5,
                            border: "1px solid #cbd5e1",
                            background: "#f8fafc",
                            color: "#0f766e",
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          edit
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* History Section */}
        <div style={{ display: "grid", gap: 6 }}>
          <strong style={{ fontSize: 13, color: "#0f172a" }}>History</strong>
          {currentHistory.length > 0 ? (
            <div style={{ display: "grid", gap: 6 }}>
              {currentHistory.slice(0, 3).map((item) => {
                const isOpen = Boolean(expandedHistoryIds[item.id]);
                const tsLabel = item.timestamp
                  ? new Date(item.timestamp).toLocaleString()
                  : "Recent interaction";
                return (
                  <div
                    key={item.id}
                    style={{
                      borderRadius: 7,
                      border: "1px solid #bae6fd",
                      background: "#f0f9ff",
                      overflow: "hidden",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedHistoryIds((prev) => ({
                          ...prev,
                          [item.id]: !prev[item.id],
                        }))
                      }
                      style={{
                        width: "100%",
                        padding: "8px 12px",
                        background: "transparent",
                        border: "none",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        color: "#0369a1",
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      <span>
                        {tsLabel} · <strong>{item.disposition}</strong>
                      </span>
                      <span>{isOpen ? "Hide ▲" : "Details ▼"}</span>
                    </button>
                    {isOpen && (
                      <div
                        style={{
                          padding: "8px 12px",
                          borderTop: "1px solid #bae6fd",
                          background: "#ffffff",
                          fontSize: 12,
                          color: "#334155",
                        }}
                      >
                        <strong>Remark:</strong> {item.comment || "—"} |{" "}
                        <strong>Duration:</strong> {item.duration || "—"}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ fontSize: 12, color: "#64748b" }}>
              No previous call history for this prospect.
            </div>
          )}
        </div>

        {/* Call Button & Session Controls */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {canEditPrimaryPhone && editingPrimaryPhone ? (
            <>
              <input
                type="tel"
                value={primaryPhoneVal}
                onChange={(e) => {
                  setPrimaryPhoneVal(e.target.value);
                  setForm((prev) => ({ ...prev, phone: e.target.value }));
                }}
                style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
              />
              <button type="button" onClick={() => setEditingPrimaryPhone(false)}>
                Done
              </button>
            </>
          ) : (
            <>
              {(primaryPhoneVal || form.phone) && (
                <button
                  type="button"
                  onClick={(e) => handleLocalCallClick(primaryPhoneVal || form.phone, e)}
                  style={{
                    padding: "8px 14px",
                    borderRadius: 8,
                    border: "1px solid #15803d",
                    background: callPlacedLocal || form.callStartedAt ? "#dcfce7" : "#16a34a",
                    color: callPlacedLocal || form.callStartedAt ? "#166534" : "#ffffff",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  📞 Call {hidePhone ? maskPhone(primaryPhoneVal || form.phone) : primaryPhoneVal || form.phone}
                </button>
              )}
              {canEditPrimaryPhone && (
                <button
                  type="button"
                  onClick={() => setEditingPrimaryPhone(true)}
                  style={{
                    padding: "5px 9px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#f8fafc",
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  edit number
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={handleEndCall}
            disabled={!form.callStartedAt}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid #d97706",
              background: "#fef3c7",
              color: "#92400e",
              fontWeight: 700,
              cursor: !form.callStartedAt ? "not-allowed" : "pointer",
            }}
          >
            ⏹ End Call
          </button>

          <button
            type="button"
            onClick={handleCancelCall}
            style={{
              padding: "8px 12px",
              borderRadius: 8,
              border: "1px solid #fca5a5",
              background: "#fef2f2",
              color: "#991b1b",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            ✕ Cancel Call
          </button>

          <label style={{ fontSize: 12, fontWeight: 600 }}>
            Call Status:{" "}
            <select
              value={form.status}
              onChange={(e) => setForm((prev) => ({ ...prev, status: e.target.value }))}
              style={{ padding: "6px 8px", borderRadius: 6 }}
            >
              <option value="connected">connected</option>
              <option value="completed">completed</option>
              <option value="no_answer">no_answer</option>
              <option value="busy">busy</option>
            </select>
          </label>

          <label style={{ fontSize: 12, fontWeight: 600 }}>
            Duration (s):{" "}
            <input
              type="number"
              min="0"
              value={form.callStartedAt ? liveSeconds : form.duration_seconds}
              onChange={(e) => setForm((prev) => ({ ...prev, duration_seconds: e.target.value }))}
              style={{ width: 72, padding: "6px 8px", borderRadius: 6 }}
            />
          </label>
        </div>

        {/* Disposition, Follow-Up Date/Time, Custom Fields & Remark */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
            gap: 10,
          }}
        >
          <label style={{ fontSize: 12, fontWeight: 600 }}>
            Disposition:
            <select
              value={form.disposition}
              onChange={(e) => handleDispositionChange(e.target.value)}
              style={{ width: "100%", marginTop: 4, padding: "7px 8px", borderRadius: 6 }}
            >
              <option value="">-- Select Disposition --</option>
              {(dispositions || []).map((d) => (
                <option key={d.id || d.name} value={d.name}>
                  {d.name} {d.requires_followup ? "(Follow-Up)" : ""}
                </option>
              ))}
            </select>
          </label>

          {showFollowUpInput && (
            <div style={{ fontSize: 12, fontWeight: 600 }}>
              <div>Follow-Up Time * (Current or Future):</div>
              <input
                type="datetime-local"
                min={minFollowUpInput}
                value={form.follow_up_at}
                onChange={(e) => {
                  const picked = e.target.value;
                  const earliest = formatLocalInput(Date.now());
                  if (picked && picked < earliest) {
                    setForm((prev) => ({ ...prev, follow_up_at: earliest }));
                    setValidationError("Backdated follow-ups are not allowed.");
                    return;
                  }
                  setValidationError("");
                  setForm((prev) => ({ ...prev, follow_up_at: picked }));
                }}
                style={{ width: "100%", marginTop: 4, padding: "6px 8px", borderRadius: 6 }}
              />
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>
                <button
                  type="button"
                  onClick={() => applyQuickFollowUpOffset(1)}
                  style={{ fontSize: 11, padding: "2px 6px" }}
                >
                  +1h
                </button>
                <button
                  type="button"
                  onClick={() => applyQuickFollowUpOffset(3)}
                  style={{ fontSize: 11, padding: "2px 6px" }}
                >
                  +3h
                </button>
                <button
                  type="button"
                  onClick={() => applyQuickFollowUpOffset(24)}
                  style={{ fontSize: 11, padding: "2px 6px" }}
                >
                  +24h
                </button>
              </div>
            </div>
          )}

          {(callFields || []).map((cf) => {
            const inputType =
              cf.field_type === "number" ? "number" : cf.field_type === "date" ? "date" : "text";
            return (
              <label key={cf.id || cf.field_key} style={{ fontSize: 12, fontWeight: 600 }}>
                {cf.label}:
                <input
                  type={inputType}
                  value={form.custom_fields[cf.field_key] || ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      custom_fields: { ...prev.custom_fields, [cf.field_key]: val },
                    }));
                  }}
                  style={{ width: "100%", marginTop: 4, padding: "7px 8px", borderRadius: 6 }}
                />
              </label>
            );
          })}

          <label style={{ fontSize: 12, fontWeight: 600 }}>
            Remark / Call Notes:
            <input
              placeholder="Short summary of call..."
              value={form.notes}
              onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              style={{ width: "100%", marginTop: 4, padding: "7px 8px", borderRadius: 6 }}
            />
          </label>
        </div>

        {/* Dynamic Form Linked to Selected Disposition */}
        {matchedForms.length > 0 && (
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              display: "grid",
              gap: 8,
            }}
          >
            <strong style={{ fontSize: 12.5, color: "#0f172a" }}>Disposition Form</strong>
            {matchedForms.map((fm) => (
              <div
                key={fm.id}
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                  gap: 10,
                }}
              >
                {(fm.fields || []).map((ff) => (
                  <label key={ff.key} style={{ fontSize: 12, fontWeight: 600 }}>
                    {ff.label}
                    <input
                      type={ff.field_type === "number" ? "number" : "text"}
                      value={dynamicFormValues[ff.key] || ""}
                      onChange={(e) =>
                        setDynamicFormValues((prev) => ({
                          ...prev,
                          [ff.key]: e.target.value,
                        }))
                      }
                      style={{
                        width: "100%",
                        marginTop: 4,
                        padding: "6px 8px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        background: "#ffffff",
                      }}
                    />
                  </label>
                ))}
              </div>
            ))}
          </div>
        )}

        {validationError && (
          <div
            role="alert"
            style={{
              padding: "8px 12px",
              borderRadius: 7,
              border: "1px solid #fca5a5",
              background: "#fef2f2",
              color: "#b91c1c",
              fontSize: 12.5,
              fontWeight: 700,
            }}
          >
            {validationError}
          </div>
        )}

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button
            type="button"
            disabled={savingCall}
            onClick={() => saveCall({ moveToNext: true })}
            style={{
              fontWeight: 700,
              padding: "9px 16px",
              borderRadius: 8,
              border: "1px solid #15803d",
              background: "#16a34a",
              color: "#ffffff",
              cursor: savingCall ? "not-allowed" : "pointer",
            }}
          >
            {savingCall ? "Saving..." : "💾 Save & Next Lead"}
          </button>
          <button
            type="button"
            disabled={savingCall}
            onClick={() => saveCall({ moveToNext: false })}
            style={{
              fontWeight: 600,
              padding: "9px 16px",
              borderRadius: 8,
              border: "1px solid #64748b",
              background: "#f1f5f9",
              color: "#0f172a",
              cursor: savingCall ? "not-allowed" : "pointer",
            }}
          >
            ✓ Save &amp; Stop
          </button>
        </div>
      </div>

      {/* Call Logs */}
      <div
        style={{
          padding: 14,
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
            gap: 8,
            marginBottom: 10,
          }}
        >
          <h4 style={{ margin: 0 }}>
            🕘 Call Logs ({(callLogs || []).length} total — Page {callLogPage} of {totalPages},
            10 per page)
          </h4>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <button
              type="button"
              disabled={callLogPage <= 1}
              onClick={() => setCallLogPage((p) => Math.max(1, p - 1))}
            >
              Prev 10
            </button>
            <span style={{ fontSize: 12 }}>
              {callLogPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={callLogPage >= totalPages}
              onClick={() => setCallLogPage((p) => Math.min(totalPages, p + 1))}
            >
              Next 10
            </button>
          </div>
        </div>

        <table
          border="1"
          cellPadding="7"
          style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}
        >
          <thead>
            <tr>
              <th>Details</th>
              <th>Time</th>
              <th>Phone</th>
              <th>Status</th>
              <th>Disposition</th>
              <th>Duration</th>
            </tr>
          </thead>
          <tbody>
            {pageCalls.map((c) => {
              const open = Boolean(expandedCallIds[c.id]);
              const cfEntries =
                c.custom_fields && typeof c.custom_fields === "object"
                  ? Object.entries(c.custom_fields).filter(([k]) => k !== "call_history")
                  : [];
              const rowHidePhone = Boolean(projectById[c.project_id]?.hide_phone_numbers);
              const matchedLead = c.lead_id
                ? effectiveLeads.find((l) => l.id === c.lead_id)
                : null;
              const logAssignee = matchedLead?.assigned_to
                ? userById[matchedLead.assigned_to]
                : null;
              return (
                <Fragment key={c.id}>
                  <tr>
                    <td>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCallIds((prev) => ({ ...prev, [c.id]: !prev[c.id] }))
                        }
                      >
                        {open ? "Collapse" : "Expand"}
                      </button>
                    </td>
                    <td>{c.created_at ? new Date(c.created_at).toLocaleString() : "-"}</td>
                    <td>{rowHidePhone ? maskPhone(c.phone) : c.phone}</td>
                    <td>{c.status}</td>
                    <td>{c.disposition || "-"}</td>
                    <td>{c.duration_seconds || 0}s</td>
                  </tr>
                  {open && (
                    <tr>
                      <td colSpan="6" style={{ background: "#f8fafc" }}>
                        <div style={{ marginBottom: 6 }}>
                          <strong>Provider:</strong> {c.provider || "smartcall"} |{" "}
                          {!isAgent && (
                            <>
                              <strong>User ID:</strong> <code>{logAssignee?.user_id || "—"}</code>{" "}
                              |{" "}
                            </>
                          )}
                          <strong>Notes:</strong> {c.notes || "-"}
                        </div>
                        <div style={{ marginBottom: 8 }}>
                          <strong>Parameters:</strong>{" "}
                          {cfEntries.length > 0
                            ? cfEntries.map(([k, v]) => `${k}: ${String(v)}`).join(" | ")
                            : "None"}
                        </div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button
                            type="button"
                            onClick={() => {
                              setQueueActive(false);
                              setQueueLeadIds([]);
                              setQueueIndex(0);
                              if (matchedLead) {
                                hydrateWorkspaceFromLead(matchedLead);
                              }
                              setForm((prev) => ({
                                ...prev,
                                lead_id: c.lead_id || "",
                                phone: c.phone || "",
                                status: "connected",
                                disposition: c.disposition || "",
                                notes: c.notes || "",
                                custom_fields:
                                  c.custom_fields && typeof c.custom_fields === "object"
                                    ? { ...c.custom_fields }
                                    : {},
                                callStartedAt: new Date().toISOString(),
                              }));
                              onNotify?.(
                                `Calling back ${
                                  rowHidePhone ? maskPhone(c.phone) : c.phone
                                }.`
                              );
                            }}
                          >
                            Call Back
                          </button>
                          {c.lead_id && (
                            <button
                              type="button"
                              onClick={() => handleQuickFollowUp(c.lead_id)}
                            >
                              Schedule +24h Follow-Up
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {pageCalls.length === 0 && (
              <tr>
                <td colSpan="6">No call logs found.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
