"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

function maskPhoneNumber(phone) {
  const raw = String(phone || "").trim();
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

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

function getUploadTypeLabel(lead) {
  const cf = getCustomFields(lead);
  const raw = String(
    lead?.upload_type ||
      lead?.ingestion_type ||
      lead?.entry_type ||
      cf?.upload_type ||
      cf?.ingestion_type ||
      cf?.entry_type ||
      lead?.source ||
      ""
  )
    .trim()
    .toLowerCase();

  if (
    raw.includes("api") ||
    raw.includes("webhook") ||
    raw.includes("ingest") ||
    raw.includes("rest")
  ) {
    return "API";
  }
  if (
    raw.includes("csv") ||
    raw.includes("excel") ||
    raw.includes("xls") ||
    raw.includes("xlsx") ||
    raw.includes("file") ||
    raw.includes("upload") ||
    raw.includes("bulk")
  ) {
    return "CSV";
  }
  if (raw.includes("manual") || raw.includes("ui") || raw.includes("form")) {
    return "Manual";
  }
  return raw ? raw.toUpperCase() : "Manual";
}

function formatCreatedDateTime(lead) {
  const raw =
    lead?.created_at ||
    lead?.createdAt ||
    getCustomFields(lead)?.created_at ||
    "";
  if (!raw) return "—";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return String(raw);
  return parsed.toLocaleString();
}

function getInteractionHistory(lead) {
  const cf = getCustomFields(lead);
  const rawList = Array.isArray(lead?.call_history)
    ? lead.call_history
    : Array.isArray(lead?.interactions)
    ? lead.interactions
    : Array.isArray(cf?.call_history)
    ? cf.call_history
    : [];

  if (rawList.length > 0) {
    return rawList.map((entry, idx) => ({
      id: entry?.id || `hist-${idx}`,
      timestamp: entry?.timestamp || entry?.called_at || entry?.created_at || "",
      disposition: entry?.disposition || "—",
      secondaryDisposition:
        entry?.secondary_disposition || entry?.sub_disposition || "",
      comment: entry?.comment || entry?.remark || entry?.notes || "—",
      duration: entry?.duration || entry?.call_duration || "—",
      details: entry?.details || entry?.info || "",
    }));
  }

  if (lead?.last_called_at || lead?.disposition || lead?.notes) {
    return [
      {
        id: `hist-latest-${lead?.id || "0"}`,
        timestamp: lead.last_called_at || lead.updated_at || "",
        disposition: lead.disposition || "—",
        secondaryDisposition:
          lead.secondary_disposition ||
          lead.sub_disposition ||
          cf.secondary_disposition ||
          cf.sub_disposition ||
          "",
        comment: lead.notes || getLeadFieldValue(lead, "remark") || "—",
        duration: lead.call_duration || cf.call_duration || "—",
        details: cf.call_details || "",
      },
    ];
  }

  return [];
}

function getFollowUpTimeMs(lead) {
  if (!lead?.follow_up_at) return null;
  const ms = new Date(lead.follow_up_at).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function isFollowUpLead(lead) {
  const st = String(lead?.status || "").toLowerCase();
  const disp = String(lead?.disposition || "").toLowerCase();
  return Boolean(lead?.follow_up_at) || st === "follow_up" || disp.includes("call back");
}

function isDueOrOverdueFollowUp(lead, nowMs = Date.now()) {
  const fuMs = getFollowUpTimeMs(lead);
  if (fuMs !== null) {
    return fuMs <= nowMs;
  }
  const st = String(lead?.status || "").toLowerCase();
  return st === "follow_up";
}

function isFutureFollowUp(lead, nowMs = Date.now()) {
  const fuMs = getFollowUpTimeMs(lead);
  return fuMs !== null && fuMs > nowMs;
}

function isFreshLead(lead) {
  if (isFollowUpLead(lead)) return false;
  const st = String(lead?.status || "new").toLowerCase();
  return !lead?.last_called_at && !lead?.disposition && st === "new";
}

function isCallableNow(lead, nowMs = Date.now()) {
  if (isFutureFollowUp(lead, nowMs)) return false;
  return true;
}

function isDueToday(lead) {
  const fuMs = getFollowUpTimeMs(lead);
  if (fuMs === null) return false;
  const parsed = new Date(fuMs);
  const now = new Date();
  return (
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate()
  );
}

function formatAvailableAfter(targetDate, nowMs = Date.now()) {
  if (!targetDate) return "";
  const diffMs = targetDate.getTime() - nowMs;
  const formattedTime = targetDate.toLocaleString();
  if (diffMs <= 0) return formattedTime;

  const totalMinutes = Math.ceil(diffMs / 60000);
  if (totalMinutes < 60) {
    return `${totalMinutes} minute(s) (${formattedTime})`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) {
    return mins > 0
      ? `${hours} hour(s) ${mins} minute(s) (${formattedTime})`
      : `${hours} hour(s) (${formattedTime})`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0
    ? `${days} day(s) ${remHours} hour(s) (${formattedTime})`
    : `${days} day(s) (${formattedTime})`;
}

function toEndOfDayMs(dateStr) {
  if (!dateStr) return null;
  const d = new Date(`${dateStr}T23:59:59.999`);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

function dispositionNeedsFollowUp(dispObj, dispName) {
  if (dispObj && typeof dispObj.requires_followup === "boolean") {
    return dispObj.requires_followup;
  }
  const lower = String(dispName || "").toLowerCase();
  return lower.includes("follow") || lower.includes("call back") || lower.includes("callback");
}

function extractSecondaryOptions(disp) {
  const raw = Array.isArray(disp?.secondary_options)
    ? disp.secondary_options
    : Array.isArray(disp?.sub_dispositions)
    ? disp.sub_dispositions
    : typeof disp?.secondary_options === "string"
    ? disp.secondary_options.split(",")
    : typeof disp?.sub_dispositions === "string"
    ? disp.sub_dispositions.split(",")
    : [];
  return raw.map((s) => String(s || "").trim()).filter(Boolean);
}

function formatLocalDateTimeInput(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

function isPastDateTimeInput(dateTimeLocalStr) {
  if (!dateTimeLocalStr) return false;
  const chosen = new Date(dateTimeLocalStr);
  if (Number.isNaN(chosen.getTime())) return true;
  const currentMinute = new Date();
  currentMinute.setSeconds(0, 0);
  chosen.setSeconds(0, 0);
  return chosen.getTime() < currentMinute.getTime();
}

export default function CampaignPendingCallsTab({
  session,
  profile,
  campaign,
  callFields = [],
  dispositions = [],
  forms = [],
  pendingCallLeads = [],
  unassignedOpenLeads = [],
  onAllocateNextUnassignedLead,
  isAgent,
  mode = "pending",
  initialLead = null,
  onExitSingleCall,
  onReloadAll,
  onNotify,
  onDialLead,
}) {
  const hidePhone = Boolean(campaign?.hide_phone_numbers);
  const canEditPrimaryPhone =
    !isAgent &&
    !hidePhone &&
    ["admin", "super_admin", "manager", "tenant_admin"].includes(
      String(profile?.role || "").toLowerCase()
    );

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [notifiedFollowUpIds, setNotifiedFollowUpIds] = useState([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [prospectDetailsOpen, setProspectDetailsOpen] = useState(false);

  const [callType, setCallType] = useState("all");
  const [dueByDate, setDueByDate] = useState("");
  const [selectedDispositions, setSelectedDispositions] = useState([]);
  const [fieldKey, setFieldKey] = useState("");
  const [fieldValue, setFieldValue] = useState("");

  const [appliedFilters, setAppliedFilters] = useState({
    callType: "all",
    dueByDate: "",
    dispositions: [],
    fieldKey: "",
    fieldValue: "",
  });

  const [callingActive, setCallingActive] = useState(false);
  const [queueIndex, setQueueIndex] = useState(0);
  const [completedLeadIds, setCompletedLeadIds] = useState([]);
  const [claimedFromUnassigned, setClaimedFromUnassigned] = useState([]);
  const [emptyReason, setEmptyReason] = useState("");

  const [callTargetPhone, setCallTargetPhone] = useState("");
  const [callPlacedForLead, setCallPlacedForLead] = useState(false);
  const [selectedDisposition, setSelectedDisposition] = useState("");
  const [selectedSecondaryDisposition, setSelectedSecondaryDisposition] = useState("");
  const [followUpDateTime, setFollowUpDateTime] = useState("");
  const [formValidationError, setFormValidationError] = useState("");
  const [remark, setRemark] = useState("");
  const [dynamicFormValues, setDynamicFormValues] = useState({});

  const [leadNameVal, setLeadNameVal] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [primaryPhoneVal, setPrimaryPhoneVal] = useState("");
  const [editingPrimaryPhone, setEditingPrimaryPhone] = useState(false);
  const [secondaryNumbers, setSecondaryNumbers] = useState([]);
  const [addingSecondaryPhone, setAddingSecondaryPhone] = useState(false);
  const [newSecondaryPhoneInput, setNewSecondaryPhoneInput] = useState("");

  const [customFieldEdits, setCustomFieldEdits] = useState({});
  const [editingFieldKeys, setEditingFieldKeys] = useState({});
  const [expandedHistoryIds, setExpandedHistoryIds] = useState({});
  const [savingCallResult, setSavingCallResult] = useState(false);

  const hydratedLeadKeyRef = useRef("");

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const campaignDispositions = useMemo(() => {
    const list = [];
    const seen = new Set();
    for (const d of dispositions || []) {
      const name = typeof d === "string" ? d.trim() : String(d?.name || "").trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        list.push({
          name,
          requires_followup: Boolean(d?.requires_followup),
          secondary_options: extractSecondaryOptions(d),
        });
      }
    }
    return list;
  }, [dispositions]);

  const selectedDispositionObj = useMemo(() => {
    return (
      campaignDispositions.find(
        (d) => d.name.toLowerCase() === String(selectedDisposition || "").toLowerCase()
      ) || null
    );
  }, [campaignDispositions, selectedDisposition]);

  const secondaryDispositionOptions = useMemo(() => {
    return extractSecondaryOptions(selectedDispositionObj);
  }, [selectedDispositionObj]);

  const showFollowUpField = useMemo(() => {
    if (!selectedDisposition) return false;
    return dispositionNeedsFollowUp(selectedDispositionObj, selectedDisposition);
  }, [selectedDisposition, selectedDispositionObj]);

  const displayedCustomFields = useMemo(() => {
    return (callFields || []).filter((cf) => cf?.is_displayed !== false);
  }, [callFields]);

  const filterableFieldOptions = useMemo(() => {
    const base = [
      { key: "name", label: "Customer Name (name)" },
      { key: "phone", label: "Phone (phone)" },
      { key: "email", label: "Email (email)" },
      { key: "serial_number", label: "Serial Number (serial_number)" },
      { key: "amount", label: "Amount (amount)" },
      { key: "remark", label: "Remark (remark)" },
    ];
    const seen = new Set(base.map((item) => item.key));
    for (const cf of callFields || []) {
      if (cf?.field_key && !seen.has(cf.field_key)) {
        seen.add(cf.field_key);
        base.push({
          key: cf.field_key,
          label: `${cf.label || cf.field_key} (${cf.field_key})`,
        });
      }
    }
    return base;
  }, [callFields]);

  const userAllocatedLeads = useMemo(() => {
    const allocatedList = Array.isArray(pendingCallLeads) ? pendingCallLeads : [];
    const claimedList = Array.isArray(claimedFromUnassigned) ? claimedFromUnassigned : [];
    const mergedMap = new Map();

    for (const l of allocatedList) {
      if (l?.id) mergedMap.set(l.id, l);
    }
    for (const l of claimedList) {
      if (l?.id) {
        mergedMap.set(l.id, {
          ...(mergedMap.get(l.id) || {}),
          ...l,
          assigned_to: profile?.id || l.assigned_to,
        });
      }
    }

    return Array.from(mergedMap.values()).filter((lead) => {
      if (!lead || lead.is_deleted) return false;
      const leadCampaignId = lead.campaign_id || lead.project_id;
      if (campaign?.id && leadCampaignId && leadCampaignId !== campaign.id) {
        return false;
      }
      if (completedLeadIds.includes(lead.id)) {
        return false;
      }
      if (!profile?.id) return false;
      if (isAgent) {
        return lead.assigned_to === profile.id;
      }
      const hasAnyPersonalAssignments = Array.from(mergedMap.values()).some(
        (item) => item.assigned_to === profile.id
      );
      return hasAnyPersonalAssignments ? lead.assigned_to === profile.id : true;
    });
  }, [pendingCallLeads, claimedFromUnassigned, campaign?.id, completedLeadIds, profile?.id, isAgent]);

  useEffect(() => {
    if (!profile?.id) return;
    const dueNow = userAllocatedLeads.filter((lead) => {
      if (!lead?.id || !lead?.follow_up_at) return false;
      const fuMs = getFollowUpTimeMs(lead);
      return fuMs !== null && fuMs <= nowTick && !notifiedFollowUpIds.includes(lead.id);
    });

    if (dueNow.length > 0) {
      const newIds = dueNow.map((l) => l.id);
      setNotifiedFollowUpIds((prev) => Array.from(new Set([...prev, ...newIds])));
      const campaignName = campaign?.name || "this campaign";
      if (dueNow.length === 1) {
        const one = dueNow[0];
        onNotify?.(
          `Follow-up due now for "${one.name || (hidePhone ? maskPhoneNumber(one.phone) : one.phone)}" in campaign "${campaignName}".`
        );
      } else {
        onNotify?.(
          `You have ${dueNow.length} follow-up call(s) due now in campaign "${campaignName}".`
        );
      }
    }
  }, [nowTick, userAllocatedLeads, notifiedFollowUpIds, campaign?.name, profile?.id, onNotify, hidePhone]);

  const callableQueue = useMemo(() => {
    const dueByMs = toEndOfDayMs(appliedFilters.dueByDate);
    const dispSet = new Set(
      (appliedFilters.dispositions || []).map((d) => String(d).toLowerCase())
    );
    const needle = String(appliedFilters.fieldValue || "").trim().toLowerCase();

    const matching = userAllocatedLeads.filter((lead) => {
      if (!isCallableNow(lead, nowTick)) {
        return false;
      }

      if (appliedFilters.callType === "fresh" && !isFreshLead(lead)) {
        return false;
      }
      if (appliedFilters.callType === "follow_up" && !isDueOrOverdueFollowUp(lead, nowTick)) {
        return false;
      }

      if (dueByMs !== null) {
        const fuMs = getFollowUpTimeMs(lead);
        if (fuMs === null || fuMs > dueByMs) return false;
      }

      if (dispSet.size > 0) {
        const leadDisp = String(lead.disposition || "").toLowerCase();
        if (!leadDisp || !dispSet.has(leadDisp)) return false;
      }

      if (appliedFilters.fieldKey && needle) {
        const val = String(getLeadFieldValue(lead, appliedFilters.fieldKey) || "").toLowerCase();
        if (!val.includes(needle)) return false;
      }

      return true;
    });

    return matching.sort((a, b) => {
      const aDue = isDueOrOverdueFollowUp(a, nowTick);
      const bDue = isDueOrOverdueFollowUp(b, nowTick);
      if (aDue && !bDue) return -1;
      if (!aDue && bDue) return 1;

      if (aDue && bDue) {
        const aTime = getFollowUpTimeMs(a) ?? 0;
        const bTime = getFollowUpTimeMs(b) ?? 0;
        if (aTime !== bTime) return aTime - bTime;
      }

      const aFresh = isFreshLead(a);
      const bFresh = isFreshLead(b);
      if (aFresh && !bFresh) return -1;
      if (!aFresh && bFresh) return 1;

      return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
    });
  }, [userAllocatedLeads, appliedFilters, nowTick]);

  const quickStats = useMemo(() => {
    const callsAvailableNow = callableQueue.length;
    const dueFollowUpsNow = userAllocatedLeads.filter((lead) =>
      isDueOrOverdueFollowUp(lead, nowTick)
    ).length;
    const todayFollowUps = userAllocatedLeads.filter((lead) => isDueToday(lead)).length;
    return {
      callsAvailableNow,
      dueFollowUpsNow,
      todayFollowUps,
      overallFollowUps: userAllocatedLeads.filter((lead) => isFollowUpLead(lead)).length,
    };
  }, [callableQueue.length, userAllocatedLeads, nowTick]);

  const futureFollowUpMessage = useMemo(() => {
    const upcoming = userAllocatedLeads
      .filter((lead) => isFutureFollowUp(lead, nowTick))
      .map((lead) => new Date(lead.follow_up_at))
      .filter((d) => !Number.isNaN(d.getTime()))
      .sort((a, b) => a.getTime() - b.getTime());

    if (upcoming.length === 0) return "";
    return `No current call available right now. Next follow-up call will be available after ${formatAvailableAfter(
      upcoming[0],
      nowTick
    )}.`;
  }, [userAllocatedLeads, nowTick]);

  const isSingleProspectMode = mode === "single" && Boolean(initialLead);

  const activeLead = isSingleProspectMode
    ? initialLead
    : callableQueue.length > 0
    ? callableQueue[Math.min(queueIndex, callableQueue.length - 1)]
    : null;

  useEffect(() => {
    const leadId = activeLead?.id || "";
    const campId = activeLead?.project_id || activeLead?.campaign_id || "";
    if (!leadId) {
      hydratedLeadKeyRef.current = "";
      return;
    }
    const leadSessionKey = `${leadId}:${campId}:${isSingleProspectMode ? "single" : "queue"}`;
    if (hydratedLeadKeyRef.current === leadSessionKey) {
      return;
    }
    hydratedLeadKeyRef.current = leadSessionKey;

    const cf = getCustomFields(activeLead);
    const savedFormData =
      cf.call_form_data && typeof cf.call_form_data === "object"
        ? cf.call_form_data
        : cf.form_responses && typeof cf.form_responses === "object"
        ? cf.form_responses
        : {};

    const nextEdits = {};
    for (const item of displayedCustomFields) {
      const key = item.field_key;
      if (key) {
        nextEdits[key] = getLeadFieldValue(activeLead, key);
      }
    }

    const existingSecondary = Array.isArray(activeLead.secondary_phones)
      ? activeLead.secondary_phones
      : Array.isArray(cf.secondary_phones)
      ? cf.secondary_phones
      : [];

    setProspectDetailsOpen(false);
    setLeadNameVal(activeLead.name || "");
    setEditingName(false);
    setPrimaryPhoneVal(activeLead.phone || "");
    setEditingPrimaryPhone(false);
    setSecondaryNumbers(existingSecondary);
    setAddingSecondaryPhone(false);
    setNewSecondaryPhoneInput("");
    setCallTargetPhone(activeLead.phone || "");

    setCustomFieldEdits(nextEdits);
    setEditingFieldKeys({});
    setCallPlacedForLead(false);
    setFormValidationError("");

    const matchedDispObj = campaignDispositions.find(
      (d) => d.name.toLowerCase() === String(activeLead.disposition || "").toLowerCase()
    );
    const activeDispName = matchedDispObj ? matchedDispObj.name : "";
    setSelectedDisposition(activeDispName);

    const savedSec = String(
      activeLead.secondary_disposition ||
        activeLead.sub_disposition ||
        cf.secondary_disposition ||
        cf.sub_disposition ||
        ""
    );
    const availableSec = extractSecondaryOptions(matchedDispObj);
    setSelectedSecondaryDisposition(
      availableSec.includes(savedSec) ? savedSec : availableSec[0] || ""
    );

    setFollowUpDateTime(
      activeLead.follow_up_at &&
        !isPastDateTimeInput(formatLocalDateTimeInput(new Date(activeLead.follow_up_at)))
        ? formatLocalDateTimeInput(new Date(activeLead.follow_up_at))
        : ""
    );
    setRemark(String(getLeadFieldValue(activeLead, "remark") || activeLead.notes || ""));
    setDynamicFormValues(savedFormData);
    setExpandedHistoryIds({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLead?.id, activeLead?.project_id, activeLead?.campaign_id, isSingleProspectMode]);

  useEffect(() => {
    if (isSingleProspectMode || !callingActive) return;
    if (callableQueue.length === 0) {
      setCallingActive(false);
      setEmptyReason(futureFollowUpMessage ? "future_followup" : "no_calls");
    } else if (queueIndex >= callableQueue.length) {
      setQueueIndex(callableQueue.length - 1);
    }
  }, [
    isSingleProspectMode,
    callingActive,
    callableQueue.length,
    queueIndex,
    futureFollowUpMessage,
  ]);

  const matchedForms = useMemo(() => {
    if (!selectedDisposition) return [];
    const targetLower = String(selectedDisposition).trim().toLowerCase();
    return (forms || []).filter((fm) => {
      const linked = Array.isArray(fm.linked_dispositions) ? fm.linked_dispositions : [];
      return linked.some((item) => String(item || "").trim().toLowerCase() === targetLower);
    });
  }, [forms, selectedDisposition]);

  function applyQuickFollowUpOffset(hoursToAdd) {
    const target = new Date(Date.now() + hoursToAdd * 3600 * 1000);
    setFollowUpDateTime(formatLocalDateTimeInput(target));
    setFormValidationError("");
  }

  function toggleDispositionFilter(dispName) {
    setSelectedDispositions((prev) =>
      prev.includes(dispName) ? prev.filter((item) => item !== dispName) : [...prev, dispName]
    );
  }

  function handleApplyFilters(e) {
    e?.preventDefault?.();
    const nextFilters = {
      callType,
      dueByDate,
      dispositions: [...selectedDispositions],
      fieldKey,
      fieldValue,
    };
    setAppliedFilters(nextFilters);
    setQueueIndex(0);
    setEmptyReason("");
    onNotify?.("Applied filter to your pending call queue.");
  }

  function handleResetFilters() {
    const cleared = {
      callType: "all",
      dueByDate: "",
      dispositions: [],
      fieldKey: "",
      fieldValue: "",
    };
    setCallType("all");
    setDueByDate("");
    setSelectedDispositions([]);
    setFieldKey("");
    setFieldValue("");
    setAppliedFilters(cleared);
    setQueueIndex(0);
    setEmptyReason("");
    onNotify?.("Cleared filters.");
  }

  async function tryClaimOneUnassignedLeadIfNeeded() {
    if (!isAgent || !profile?.id) return null;
    const alreadyClaimedIds = new Set(claimedFromUnassigned.map((l) => l.id));
    const candidate = (unassignedOpenLeads || []).find(
      (l) => l?.id && !alreadyClaimedIds.has(l.id) && !completedLeadIds.includes(l.id)
    );
    if (!candidate) return null;

    const claimedLead = { ...candidate, assigned_to: profile.id };
    setClaimedFromUnassigned((prev) => [...prev, claimedLead]);

    if (typeof onAllocateNextUnassignedLead === "function") {
      await onAllocateNextUnassignedLead(claimedLead);
    } else if (session?.access_token) {
      await safeJsonFetch("/api/leads", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          lead_ids: [candidate.id],
          assigned_to: profile.id,
        }),
      });
      onNotify?.(
        `Unassigned lead "${candidate.name || (hidePhone ? maskPhoneNumber(candidate.phone) : candidate.phone)}" allocated to you.`
      );
      await onReloadAll?.();
    }
    return claimedLead;
  }

  async function handleStartCalling() {
    hydratedLeadKeyRef.current = "";
    let pool = callableQueue;
    if (pool.length === 0 && isAgent) {
      const claimed = await tryClaimOneUnassignedLeadIfNeeded();
      if (claimed && isCallableNow(claimed, Date.now())) {
        pool = [claimed];
      }
    }

    if (pool.length === 0) {
      setCallingActive(false);
      setEmptyReason(futureFollowUpMessage ? "future_followup" : "no_calls");
      return;
    }

    setEmptyReason("");
    setQueueIndex(0);
    setCallingActive(true);
  }

  function handleAddSecondaryPhone(e) {
    e?.preventDefault?.();
    const trimmed = newSecondaryPhoneInput.trim();
    if (!trimmed) return;
    if (!secondaryNumbers.includes(trimmed)) {
      setSecondaryNumbers((prev) => [...prev, trimmed]);
    }
    setCallTargetPhone(trimmed);
    setNewSecondaryPhoneInput("");
    setAddingSecondaryPhone(false);
  }

  function handlePlaceCall(phoneToDial) {
    if (!activeLead || !phoneToDial) return;
    setCallTargetPhone(phoneToDial);
    setCallPlacedForLead(true);
    if (!isSingleProspectMode) {
      onDialLead?.({ ...activeLead, phone: phoneToDial });
    } else {
      onNotify?.(`Dialing ${hidePhone ? maskPhoneNumber(phoneToDial) : phoneToDial}...`);
    }
  }

  function toggleHistoryItem(historyId) {
    setExpandedHistoryIds((prev) => ({
      ...prev,
      [historyId]: !prev[historyId],
    }));
  }

  async function persistLeadCallOutcome(lead, options = { advanceToNext: false, closeAfter: false }) {
    if (!lead) return;

    if (showFollowUpField) {
      if (!followUpDateTime) {
        setFormValidationError(
          `Disposition "${selectedDisposition}" requires a follow-up date and time.`
        );
        return;
      }
      if (isPastDateTimeInput(followUpDateTime)) {
        setFormValidationError(
          "Backdated follow-up date and time cannot be set. Choose a current or future time."
        );
        return;
      }
    }
    setFormValidationError("");

    setSavingCallResult(true);
    try {
      const effectiveFollowUpIso =
        showFollowUpField && followUpDateTime
          ? new Date(followUpDateTime).toISOString()
          : null;

      const existingCustom = { ...getCustomFields(lead) };
      delete existingCustom.secondary_disposition;
      delete existingCustom.sub_disposition;

      const existingHistory = getInteractionHistory(lead);
      const cleanedFormData = Object.fromEntries(
        Object.entries(dynamicFormValues || {}).filter(
          ([k, v]) => Boolean(k) && v !== undefined && v !== null && String(v).trim() !== ""
        )
      );
      const activeFormNames = matchedForms.map((f) => f.name).filter(Boolean);

      const newInteractionEntry = {
        id: `call-${Date.now()}`,
        timestamp: new Date().toISOString(),
        disposition: selectedDisposition || lead.disposition || "—",
        secondary_disposition: selectedSecondaryDisposition || "",
        comment: remark.trim() || "—",
        duration: existingCustom.call_duration || "—",
        phone_dialed: callTargetPhone || primaryPhoneVal || lead.phone || "",
        form_data: Object.keys(cleanedFormData).length > 0 ? cleanedFormData : undefined,
      };

      const mergedCustomFields = {
        ...existingCustom,
        ...customFieldEdits,
        secondary_phones: secondaryNumbers,
        ...(remark.trim() ? { remark: remark.trim() } : {}),
        ...(Object.keys(cleanedFormData).length > 0
          ? {
              call_form_data: {
                ...(existingCustom.call_form_data || {}),
                ...cleanedFormData,
              },
              form_responses: {
                ...(existingCustom.form_responses || {}),
                ...cleanedFormData,
              },
              ...(activeFormNames.length > 0 ? { form_name: activeFormNames.join(", ") } : {}),
            }
          : {}),
        call_history: [newInteractionEntry, ...existingHistory],
      };
      delete mergedCustomFields.secondary_disposition;
      delete mergedCustomFields.sub_disposition;

      const isFollowUpDisp =
        Boolean(effectiveFollowUpIso) ||
        String(selectedDisposition || "").toLowerCase().includes("follow") ||
        String(selectedDisposition || "").toLowerCase().includes("call back");

      const nextStatus = isFollowUpDisp
        ? "follow_up"
        : selectedDisposition
        ? "contacted"
        : lead.status || "contacted";

      if (session?.access_token) {
        await safeJsonFetch("/api/leads", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: lead.id,
            lead_ids: [lead.id],
            name: leadNameVal.trim() || lead.name,
            phone: canEditPrimaryPhone ? primaryPhoneVal.trim() || lead.phone : lead.phone,
            status: nextStatus,
            disposition: selectedDisposition || lead.disposition || null,
            secondary_disposition: selectedSecondaryDisposition || null,
            sub_disposition: selectedSecondaryDisposition || null,
            follow_up_at: effectiveFollowUpIso,
            last_called_at: new Date().toISOString(),
            notes: remark.trim() || lead.notes || null,
            ...(mergedCustomFields.amount !== undefined ? { amount: mergedCustomFields.amount } : {}),
            ...(mergedCustomFields.serial_number !== undefined
              ? { serial_number: mergedCustomFields.serial_number }
              : {}),
            custom_fields: mergedCustomFields,
          }),
        });
      }

      hydratedLeadKeyRef.current = "";
      const displayLabel =
        leadNameVal.trim() ||
        lead.name ||
        (hidePhone ? maskPhoneNumber(lead.phone) : lead.phone);

      if (isSingleProspectMode) {
        onNotify?.(`Saved call details for ${displayLabel}.`);
        await onReloadAll?.();
        onExitSingleCall?.();
        return;
      }

      const nextCompletedIds = [...completedLeadIds, lead.id];
      setCompletedLeadIds(nextCompletedIds);

      const remainingAfterThis = callableQueue.filter((item) => item.id !== lead.id);

      if (options.closeAfter || !options.advanceToNext) {
        setCallingActive(false);
        setEmptyReason(remainingAfterThis.length === 0 ? "no_calls" : "");
        onNotify?.(`Saved call details for ${displayLabel}.`);
        await onReloadAll?.();
        return;
      }

      if (remainingAfterThis.length === 0 && isAgent) {
        const claimed = await tryClaimOneUnassignedLeadIfNeeded();
        if (claimed && isCallableNow(claimed, Date.now())) {
          setQueueIndex(0);
          setEmptyReason("");
          onNotify?.("Allocated next unassigned lead and continued calling.");
          return;
        }
      }

      if (remainingAfterThis.length === 0) {
        setCallingActive(false);
        const allRemainingFuture = userAllocatedLeads
          .filter((item) => !nextCompletedIds.includes(item.id))
          .some((item) => isFutureFollowUp(item, Date.now()));
        setEmptyReason(allRemainingFuture ? "future_followup" : "no_calls");
        onNotify?.("Completed calling for available leads.");
      } else {
        setQueueIndex((prev) => Math.min(prev, remainingAfterThis.length - 1));
        onNotify?.("Saved and moved to next lead.");
      }

      await onReloadAll?.();
    } finally {
      setSavingCallResult(false);
    }
  }

  function handleCancelCall() {
    hydratedLeadKeyRef.current = "";
    setCallPlacedForLead(false);
    setFormValidationError("");
    if (isSingleProspectMode) {
      onExitSingleCall?.();
      return;
    }
    setCallingActive(false);
    onNotify?.("Closed active call view.");
  }

  if ((isSingleProspectMode || callingActive) && activeLead) {
    const existingCustom = getCustomFields(activeLead);
    const savedFormData =
      existingCustom.call_form_data && typeof existingCustom.call_form_data === "object"
        ? existingCustom.call_form_data
        : existingCustom.form_responses && typeof existingCustom.form_responses === "object"
        ? existingCustom.form_responses
        : {};
    const allHistory = getInteractionHistory(activeLead);
    const latestThreeHistory = allHistory.slice(0, 3);
    const uploadTypeText = getUploadTypeLabel(activeLead);
    const createdAtText = formatCreatedDateTime(activeLead);
    const isCurrentDueFollowUp = isDueOrOverdueFollowUp(activeLead, nowTick);

    return (
      <section style={{ display: "grid", gap: 14 }}>
        <div
          style={{
            padding: "12px 16px",
            borderRadius: 10,
            border: "1px solid #cbd5e1",
            background: "#f8fafc",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            fontSize: 12.5,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {isSingleProspectMode ? (
              <span>
                Prospect Calling ·{" "}
                <strong>
                  {leadNameVal ||
                    activeLead.name ||
                    (hidePhone ? maskPhoneNumber(activeLead.phone) : activeLead.phone)}
                </strong>
              </span>
            ) : (
              <span>
                Active Calling Session · Lead <strong>{queueIndex + 1}</strong> of{" "}
                <strong>{callableQueue.length}</strong> in queue
              </span>
            )}
            {isCurrentDueFollowUp && (
              <span
                style={{
                  padding: "2px 8px",
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                  background: "#fef3c7",
                  color: "#92400e",
                  border: "1px solid #fde68a",
                }}
              >
                Due Follow-Up
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleCancelCall}
            style={{
              padding: "5px 11px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#334155",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {isSingleProspectMode ? "Back to Prospects" : "Back to Pending Calls"}
          </button>
        </div>

        <div
          style={{
            padding: 18,
            borderRadius: 10,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            display: "grid",
            gap: 16,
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
            <h3 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#0f172a" }}>
              {leadNameVal || activeLead.name || "Unnamed Prospect"}
            </h3>

            <button
              type="button"
              onClick={() => setProspectDetailsOpen((prev) => !prev)}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #86efac",
                background: prospectDetailsOpen ? "#dcfce7" : "#f0fdf4",
                color: "#166534",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {prospectDetailsOpen ? "Hide Prospect Details ▲" : "Show Prospect Details ▼"}
            </button>
          </div>

          {prospectDetailsOpen && (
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
                Prospect details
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
                      <span>{leadNameVal || "—"}</span>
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

                <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                  <strong style={{ color: "#334155" }}>Phone</strong>
                  <span>
                    {primaryPhoneVal
                      ? hidePhone
                        ? maskPhoneNumber(primaryPhoneVal)
                        : primaryPhoneVal
                      : "—"}
                  </span>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                  <strong style={{ color: "#334155" }}>Source</strong>
                  <span>{activeLead.source || "—"}</span>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                  <strong style={{ color: "#334155" }}>Upload Type</strong>
                  <span style={{ color: "#0f172a", fontWeight: 600 }}>{uploadTypeText}</span>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                  <strong style={{ color: "#334155" }}>Created At</strong>
                  <span>{createdAtText}</span>
                </div>

                <div
                  style={{
                    marginTop: 4,
                    paddingTop: 10,
                    borderTop: "1px solid #e2e8f0",
                    display: "grid",
                    gap: 10,
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: "#475569" }}>
                    Custom Fields
                  </div>

                  {displayedCustomFields.map((cf) => {
                    const key = cf.field_key;
                    const editable = cf.is_editable !== false;
                    const isEditingThis = Boolean(editable && editingFieldKeys[key]);
                    const currentVal =
                      key in customFieldEdits ? customFieldEdits[key] : existingCustom[key] ?? "";
                    const isPhoneField =
                      key === "phone" || String(cf.label || "").toLowerCase().includes("phone");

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

                        {isEditingThis && !(hidePhone && isPhoneField) ? (
                          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                            {cf.field_type === "select" ? (
                              <select
                                value={currentVal}
                                onChange={(e) =>
                                  setCustomFieldEdits((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                                style={{
                                  padding: "5px 8px",
                                  borderRadius: 6,
                                  border: "1px solid #cbd5e1",
                                }}
                              >
                                <option value="">-- Select --</option>
                                {(cf.options || []).map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : (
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
                                  setCustomFieldEdits((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                                style={{
                                  padding: "5px 8px",
                                  borderRadius: 6,
                                  border: "1px solid #cbd5e1",
                                  minWidth: 180,
                                }}
                              />
                            )}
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
                            <span>
                              {currentVal !== ""
                                ? hidePhone && isPhoneField
                                  ? maskPhoneNumber(currentVal)
                                  : String(currentVal)
                                : "N/A"}
                            </span>
                            {editable && !(hidePhone && isPhoneField) && (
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

                  {displayedCustomFields.length === 0 && (
                    <div style={{ fontSize: 12, color: "#64748b" }}>
                      No custom fields configured for this campaign.
                    </div>
                  )}

                  {Object.keys(savedFormData).length > 0 && (
                    <div
                      style={{
                        marginTop: 4,
                        paddingTop: 8,
                        borderTop: "1px dashed #cbd5e1",
                        display: "grid",
                        gap: 6,
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700, color: "#0f766e" }}>
                        Saved Form Data
                        {existingCustom.form_name ? ` (${existingCustom.form_name})` : ""}
                      </div>
                      {Object.entries(savedFormData).map(([fk, fv]) => (
                        <div
                          key={fk}
                          style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}
                        >
                          <strong style={{ color: "#334155" }}>{fk}</strong>
                          <span>
                            {hidePhone && fk.toLowerCase().includes("phone")
                              ? maskPhoneNumber(fv)
                              : String(fv)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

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
              <strong style={{ fontSize: 13, color: "#0f172a" }}>History</strong>
              <span style={{ fontSize: 11.5, color: "#64748b" }}>
                {allHistory.length} total interaction(s) · showing latest{" "}
                {Math.min(3, allHistory.length)} (click to expand)
              </span>
            </div>

            {latestThreeHistory.length > 0 ? (
              <div style={{ display: "grid", gap: 6 }}>
                {latestThreeHistory.map((item) => {
                  const isOpen = Boolean(expandedHistoryIds[item.id]);
                  const formattedDate = item.timestamp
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
                        onClick={() => toggleHistoryItem(item.id)}
                        style={{
                          width: "100%",
                          padding: "8px 12px",
                          background: "transparent",
                          border: "none",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                          color: "#0369a1",
                          fontSize: 12.5,
                          fontWeight: 600,
                          textAlign: "left",
                          cursor: "pointer",
                        }}
                      >
                        <span>
                          {formattedDate} · <strong>{item.disposition}</strong>
                          {item.secondaryDisposition ? ` (${item.secondaryDisposition})` : ""}
                        </span>
                        <span>{isOpen ? "Hide details ▲" : "View details ▼"}</span>
                      </button>

                      {isOpen && (
                        <div
                          style={{
                            padding: "8px 12px 10px",
                            borderTop: "1px solid #bae6fd",
                            background: "#ffffff",
                            fontSize: 12,
                            color: "#334155",
                            display: "grid",
                            gap: 4,
                          }}
                        >
                          <div>
                            <strong>Disposition:</strong> {item.disposition || "—"}
                          </div>
                          {item.secondaryDisposition && (
                            <div>
                              <strong>Secondary Disposition:</strong> {item.secondaryDisposition}
                            </div>
                          )}
                          <div>
                            <strong>Comment / Remark:</strong> {item.comment || "—"}
                          </div>
                          <div>
                            <strong>Call Duration:</strong> {item.duration || "—"}
                          </div>
                          {item.details && (
                            <div>
                              <strong>Call Info:</strong> {item.details}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div
                style={{
                  padding: "8px 12px",
                  borderRadius: 7,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  color: "#64748b",
                  fontSize: 12,
                }}
              >
                No previous call history for this prospect.
              </div>
            )}
          </div>

          <div style={{ display: "grid", gap: 8 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <strong style={{ fontSize: 13, color: "#0f172a" }}>Call</strong>
              <button
                type="button"
                onClick={() => setAddingSecondaryPhone((prev) => !prev)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  color: "#0f172a",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {addingSecondaryPhone ? "Close Secondary Number" : "+ Add Another Number"}
              </button>
            </div>

            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}>
              {canEditPrimaryPhone && editingPrimaryPhone ? (
                <>
                  <input
                    type="tel"
                    value={primaryPhoneVal}
                    onChange={(e) => {
                      setPrimaryPhoneVal(e.target.value);
                      setCallTargetPhone(e.target.value);
                    }}
                    style={{
                      padding: "5px 8px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      minWidth: 160,
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setEditingPrimaryPhone(false)}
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
                </>
              ) : (
                <>
                  <span>
                    {primaryPhoneVal
                      ? hidePhone
                        ? maskPhoneNumber(primaryPhoneVal)
                        : primaryPhoneVal
                      : "No primary number"}
                  </span>
                  {primaryPhoneVal && (
                    <button
                      type="button"
                      onClick={() => handlePlaceCall(primaryPhoneVal)}
                      style={{
                        padding: "6px 14px",
                        borderRadius: 6,
                        border: "1px solid #15803d",
                        background: "#16a34a",
                        color: "#ffffff",
                        fontWeight: 700,
                        fontSize: 12.5,
                        cursor: "pointer",
                      }}
                    >
                      {callPlacedForLead && callTargetPhone === primaryPhoneVal
                        ? `Calling ${hidePhone ? maskPhoneNumber(primaryPhoneVal) : primaryPhoneVal}...`
                        : `Call ${hidePhone ? maskPhoneNumber(primaryPhoneVal) : primaryPhoneVal}`}
                    </button>
                  )}
                  {canEditPrimaryPhone && (
                    <button
                      type="button"
                      onClick={() => setEditingPrimaryPhone(true)}
                      style={{
                        padding: "3px 8px",
                        borderRadius: 5,
                        border: "1px solid #cbd5e1",
                        background: "#f8fafc",
                        color: "#334155",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      edit number
                    </button>
                  )}
                </>
              )}
            </div>

            {secondaryNumbers.map((secNum, idx) => (
              <div
                key={`${secNum}-${idx}`}
                style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}
              >
                <span>
                  {hidePhone ? maskPhoneNumber(secNum) : secNum}{" "}
                  <span style={{ fontSize: 11.5, color: "#64748b" }}>(Secondary)</span>
                </span>
                <button
                  type="button"
                  onClick={() => handlePlaceCall(secNum)}
                  style={{
                    padding: "5px 12px",
                    borderRadius: 6,
                    border: "1px solid #15803d",
                    background: "#16a34a",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  {callPlacedForLead && callTargetPhone === secNum
                    ? `Calling ${hidePhone ? maskPhoneNumber(secNum) : secNum}...`
                    : `Call ${hidePhone ? maskPhoneNumber(secNum) : secNum}`}
                </button>
              </div>
            ))}

            {addingSecondaryPhone && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 2 }}>
                <input
                  type="tel"
                  placeholder="Enter additional phone number..."
                  value={newSecondaryPhoneInput}
                  onChange={(e) => setNewSecondaryPhoneInput(e.target.value)}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    minWidth: 210,
                    fontSize: 12.5,
                  }}
                />
                <button
                  type="button"
                  onClick={handleAddSecondaryPhone}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 6,
                    border: "1px solid #1d4ed8",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontWeight: 600,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Add Number
                </button>
              </div>
            )}
          </div>

          <div style={{ display: "grid", gap: 8 }}>
            <strong style={{ fontSize: 13, color: "#0f172a" }}>Disposition</strong>
            {campaignDispositions.length > 0 ? (
              <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
                {campaignDispositions.map((disp) => (
                  <label
                    key={disp.name}
                    style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}
                  >
                    <input
                      type="radio"
                      name="call_disposition_choice"
                      value={disp.name}
                      checked={selectedDisposition === disp.name}
                      onChange={(e) => {
                        const nextDisp = e.target.value;
                        setSelectedDisposition(nextDisp);
                        const nextObj = campaignDispositions.find(
                          (item) => item.name.toLowerCase() === nextDisp.toLowerCase()
                        );
                        const nextSecList = extractSecondaryOptions(nextObj);
                        setSelectedSecondaryDisposition(nextSecList[0] || "");
                        setFormValidationError("");
                      }}
                    />
                    <span>{disp.name}</span>
                  </label>
                ))}
              </div>
            ) : (
              <div
                style={{
                  padding: "8px 12px",
                  borderRadius: 7,
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  color: "#991b1b",
                  fontSize: 12.5,
                }}
              >
                No disposition configured for this campaign. Please add dispositions in the campaign{" "}
                <strong>Setting</strong> tab first.
              </div>
            )}

            {secondaryDispositionOptions.length > 0 && (
              <label
                style={{
                  marginTop: 6,
                  maxWidth: 320,
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "#334155",
                  display: "grid",
                  gap: 4,
                }}
              >
                <span>Secondary Disposition ({selectedDisposition})</span>
                <select
                  value={selectedSecondaryDisposition}
                  onChange={(e) => setSelectedSecondaryDisposition(e.target.value)}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 13,
                  }}
                >
                  {secondaryDispositionOptions.map((secOpt) => (
                    <option key={secOpt} value={secOpt}>
                      {secOpt}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {matchedForms.length > 0 && (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                display: "grid",
                gap: 10,
              }}
            >
              <strong style={{ fontSize: 13, color: "#0f172a" }}>Form</strong>
              {matchedForms.map((fm) => (
                <div key={fm.id} style={{ display: "grid", gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
                    {fm.name}
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                      gap: 10,
                    }}
                  >
                    {(fm.fields || []).map((ff) => {
                      const val = dynamicFormValues[ff.key] ?? "";
                      if (ff.field_type === "select") {
                        return (
                          <label key={ff.key} style={{ fontSize: 12, fontWeight: 600 }}>
                            {ff.label}
                            <select
                              value={val}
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
                            >
                              <option value="">-- Select --</option>
                              {(ff.options || []).map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </label>
                        );
                      }
                      if (ff.field_type === "radio") {
                        return (
                          <div key={ff.key} style={{ fontSize: 12, fontWeight: 600 }}>
                            <div>{ff.label}</div>
                            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
                              {(ff.options || []).map((opt) => (
                                <label key={opt} style={{ fontWeight: 400, cursor: "pointer" }}>
                                  <input
                                    type="radio"
                                    name={`call_form_${fm.id}_${ff.key}`}
                                    checked={val === opt}
                                    onChange={() =>
                                      setDynamicFormValues((prev) => ({
                                        ...prev,
                                        [ff.key]: opt,
                                      }))
                                    }
                                  />{" "}
                                  {opt}
                                </label>
                              ))}
                            </div>
                          </div>
                        );
                      }
                      return (
                        <label key={ff.key} style={{ fontSize: 12, fontWeight: 600 }}>
                          {ff.label}
                          <input
                            type={
                              ff.field_type === "number"
                                ? "number"
                                : ff.field_type === "date"
                                ? "date"
                                : "text"
                            }
                            value={val}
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
                              boxSizing: "border-box",
                            }}
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 12,
              alignItems: "start",
            }}
          >
            {showFollowUpField && (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  border: formValidationError ? "1px solid #dc2626" : "1px solid #fde68a",
                  background: "#fffbeb",
                  display: "grid",
                  gap: 6,
                }}
              >
                <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
                  Future Follow-Up Date &amp; Time *
                  <input
                    type="datetime-local"
                    min={formatLocalDateTimeInput(new Date())}
                    value={followUpDateTime}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      if (nextVal && isPastDateTimeInput(nextVal)) {
                        setFormValidationError(
                          "Backdated follow-up date and time cannot be set. Choose a current or future time."
                        );
                        return;
                      }
                      setFollowUpDateTime(nextVal);
                      setFormValidationError("");
                    }}
                    style={{
                      width: "100%",
                      marginTop: 4,
                      padding: "6px 8px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      boxSizing: "border-box",
                    }}
                  />
                </label>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {[
                    { label: "+1h", hours: 1 },
                    { label: "+3h", hours: 3 },
                    { label: "+24h", hours: 24 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => applyQuickFollowUpOffset(preset.hours)}
                      style={{
                        padding: "3px 8px",
                        borderRadius: 5,
                        border: "1px solid #cbd5e1",
                        background: "#ffffff",
                        color: "#0f172a",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              Remark
              <input
                type="text"
                placeholder="Enter call remark..."
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                style={{
                  width: "100%",
                  marginTop: 4,
                  padding: "6px 8px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  boxSizing: "border-box",
                }}
              />
            </label>
          </div>

          {formValidationError && (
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
              {formValidationError}
            </div>
          )}

          <div
            style={{
              paddingTop: 12,
              borderTop: "1px solid #e2e8f0",
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            {isSingleProspectMode ? (
              <>
                <button
                  type="button"
                  disabled={savingCallResult}
                  onClick={() =>
                    persistLeadCallOutcome(activeLead, { advanceToNext: false, closeAfter: true })
                  }
                  style={{
                    padding: "7px 16px",
                    borderRadius: 6,
                    border: "1px solid #047857",
                    background: "#059669",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  {savingCallResult ? "Saving..." : "Save"}
                </button>
                <button
                  type="button"
                  disabled={savingCallResult}
                  onClick={handleCancelCall}
                  style={{
                    padding: "7px 14px",
                    borderRadius: 6,
                    border: "1px solid #ea580c",
                    background: "#f97316",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12.5,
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
                  disabled={savingCallResult}
                  onClick={() =>
                    persistLeadCallOutcome(activeLead, { advanceToNext: true, closeAfter: false })
                  }
                  style={{
                    padding: "7px 14px",
                    borderRadius: 6,
                    border: "1px solid #047857",
                    background: "#059669",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  {savingCallResult ? "Saving..." : "Save & Next Call"}
                </button>

                <button
                  type="button"
                  disabled={savingCallResult}
                  onClick={() =>
                    persistLeadCallOutcome(activeLead, { advanceToNext: false, closeAfter: true })
                  }
                  style={{
                    padding: "7px 14px",
                    borderRadius: 6,
                    border: "1px solid #0284c7",
                    background: "#0ea5e9",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  Save &amp; Stop
                </button>

                <button
                  type="button"
                  disabled={savingCallResult}
                  onClick={handleCancelCall}
                  style={{
                    padding: "7px 14px",
                    borderRadius: 6,
                    border: "1px solid #ea580c",
                    background: "#f97316",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section style={{ display: "grid", gap: 16 }}>
      <div
        style={{
          padding: "16px 18px",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
          display: "grid",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
            Quick Stats
          </h3>
          {onReloadAll && (
            <button
              type="button"
              onClick={() => {
                setEmptyReason("");
                onReloadAll?.();
              }}
              style={{
                padding: "5px 11px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                color: "#334155",
                fontWeight: 600,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Refresh
            </button>
          )}
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "180px 1fr",
            rowGap: 6,
            columnGap: 14,
            fontSize: 13,
          }}
        >
          <div style={{ fontWeight: 700, color: "#334155" }}>Calls available</div>
          <div>
            <strong>{quickStats.callsAvailableNow}</strong>{" "}
            <span style={{ color: "#64748b", fontSize: 12 }}>
              ({quickStats.dueFollowUpsNow} due follow-up(s) first)
            </span>
          </div>

          <div style={{ fontWeight: 700, color: "#334155" }}>Follow ups pending</div>
          <div>
            <strong>{quickStats.todayFollowUps}</strong> Today /{" "}
            <strong>{quickStats.overallFollowUps}</strong> Overall
          </div>
        </div>

        {(emptyReason || (callableQueue.length === 0 && futureFollowUpMessage)) && (
          <div
            style={{
              marginTop: 4,
              padding: "10px 12px",
              borderRadius: 8,
              border: "1px solid #fde68a",
              background: "#fffbeb",
              color: "#92400e",
              fontSize: 12.5,
              fontWeight: 600,
            }}
          >
            {emptyReason === "future_followup" && futureFollowUpMessage
              ? futureFollowUpMessage
              : emptyReason === "no_calls"
              ? "No call available for now."
              : futureFollowUpMessage || "No call available for now."}
          </div>
        )}
      </div>

      <div
        style={{
          padding: "16px 18px",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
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
            gap: 8,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
            Optional Filters
          </h3>

          <button
            type="button"
            onClick={() => setFiltersOpen((prev) => !prev)}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: filtersOpen ? "#eff6ff" : "#f8fafc",
              color: filtersOpen ? "#1d4ed8" : "#0f172a",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {filtersOpen ? "Hide Filters" : "Show Filters"}
          </button>
        </div>

        {filtersOpen && (
          <form onSubmit={handleApplyFilters} style={{ display: "grid", gap: 14, paddingTop: 4 }}>
            <fieldset style={{ border: "none", padding: 0, margin: 0, display: "grid", gap: 6 }}>
              <legend style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", marginBottom: 4 }}>
                Call type
              </legend>
              <label style={{ fontSize: 13, cursor: "pointer", display: "inline-flex", gap: 8 }}>
                <input
                  type="radio"
                  name="pending_call_type"
                  value="all"
                  checked={callType === "all"}
                  onChange={(e) => setCallType(e.target.value)}
                />
                <span>Fresh and Due Follow up Calls</span>
              </label>
              <label style={{ fontSize: 13, cursor: "pointer", display: "inline-flex", gap: 8 }}>
                <input
                  type="radio"
                  name="pending_call_type"
                  value="fresh"
                  checked={callType === "fresh"}
                  onChange={(e) => setCallType(e.target.value)}
                />
                <span>Only Fresh Calls</span>
              </label>
              <label style={{ fontSize: 13, cursor: "pointer", display: "inline-flex", gap: 8 }}>
                <input
                  type="radio"
                  name="pending_call_type"
                  value="follow_up"
                  checked={callType === "follow_up"}
                  onChange={(e) => setCallType(e.target.value)}
                />
                <span>Only Due / Overdue Follow Up Calls</span>
              </label>
            </fieldset>

            <div style={{ display: "grid", gap: 6, maxWidth: 280 }}>
              <label
                htmlFor="pending-due-by"
                style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}
              >
                Due by
              </label>
              <input
                id="pending-due-by"
                type="date"
                value={dueByDate}
                onChange={(e) => setDueByDate(e.target.value)}
                style={{
                  padding: "7px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                }}
              />
            </div>

            <div style={{ display: "grid", gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>Dispositions</div>
              {campaignDispositions.length > 0 ? (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                    gap: 8,
                  }}
                >
                  {campaignDispositions.map((disp) => (
                    <label
                      key={disp.name}
                      style={{
                        fontSize: 13,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={selectedDispositions.includes(disp.name)}
                        onChange={() => toggleDispositionFilter(disp.name)}
                      />
                      <span>{disp.name}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: "#64748b" }}>
                  No dispositions available in this campaign yet. Add dispositions in campaign{" "}
                  <strong>Setting</strong> first.
                </div>
              )}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                gap: 10,
                maxWidth: 540,
              }}
            >
              <label
                style={{
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "#334155",
                  display: "grid",
                  gap: 5,
                }}
              >
                <span>Filter by Field</span>
                <select
                  value={fieldKey}
                  onChange={(e) => setFieldKey(e.target.value)}
                  style={{
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 13,
                  }}
                >
                  <option value="">-- Any Field --</option>
                  {filterableFieldOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label
                style={{
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "#334155",
                  display: "grid",
                  gap: 5,
                }}
              >
                <span>Field Value</span>
                <input
                  type="text"
                  placeholder="Enter value to filter..."
                  value={fieldValue}
                  onChange={(e) => setFieldValue(e.target.value)}
                  style={{
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    fontSize: 13,
                  }}
                />
              </label>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="submit"
                style={{
                  padding: "7px 14px",
                  borderRadius: 7,
                  border: "1px solid #1d4ed8",
                  background: "#2563eb",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 12.5,
                  cursor: "pointer",
                }}
              >
                Apply Filter
              </button>
              <button
                type="button"
                onClick={handleResetFilters}
                style={{
                  padding: "7px 12px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  color: "#334155",
                  fontWeight: 600,
                  fontSize: 12.5,
                  cursor: "pointer",
                }}
              >
                Reset Filters
              </button>
            </div>
          </form>
        )}
      </div>

      <div
        style={{
          padding: "16px 18px",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ fontSize: 13, color: "#334155" }}>
          Ready to call <strong>{callableQueue.length}</strong> matching lead(s) in{" "}
          <strong>{campaign?.name || "this campaign"}</strong>.
        </div>

        <button
          type="button"
          onClick={handleStartCalling}
          style={{
            padding: "9px 18px",
            borderRadius: 8,
            border: "1px solid #15803d",
            background: "#16a34a",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          Start Calling
        </button>
      </div>
    </section>
  );
}
