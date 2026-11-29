"use client";

import { useEffect, useMemo, useState } from "react";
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
      comment: entry?.comment || entry?.remark || entry?.notes || "—",
      duration: entry?.duration || entry?.call_duration || "—",
      details: entry?.details || entry?.info || "",
    }));
  }

  // Fallback single snapshot if lead has last_called_at / disposition / notes without array
  if (lead?.last_called_at || lead?.disposition || lead?.notes) {
    return [
      {
        id: `hist-latest-${lead?.id || "0"}`,
        timestamp: lead.last_called_at || lead.updated_at || "",
        disposition: lead.disposition || "—",
        comment: lead.notes || getLeadFieldValue(lead, "remark") || "—",
        duration: lead.call_duration || cf.call_duration || "—",
        details: cf.call_details || "",
      },
    ];
  }

  return [];
}

function isFreshLead(lead) {
  const st = String(lead?.status || "new").toLowerCase();
  return !lead?.last_called_at && !lead?.disposition && st === "new";
}

function isFollowUpLead(lead) {
  const st = String(lead?.status || "").toLowerCase();
  const disp = String(lead?.disposition || "").toLowerCase();
  return Boolean(lead?.follow_up_at) || st === "follow_up" || disp.includes("call back");
}

function isDueToday(lead) {
  if (!lead?.follow_up_at) return false;
  const parsed = new Date(lead.follow_up_at);
  if (Number.isNaN(parsed.getTime())) return false;
  const now = new Date();
  return (
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate()
  );
}

function isFutureFollowUp(lead, nowMs = Date.now()) {
  if (!lead?.follow_up_at) return false;
  const ms = new Date(lead.follow_up_at).getTime();
  return !Number.isNaN(ms) && ms > nowMs;
}

function formatAvailableAfter(targetDate) {
  if (!targetDate) return "";
  const diffMs = targetDate.getTime() - Date.now();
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

export default function CampaignPendingCallsTab({
  session,
  profile,
  campaign,
  callFields = [],
  dispositions = [],
  forms = [],
  pendingCallLeads = [],
  isAgent,
  mode = "pending", // "pending" | "single"
  initialLead = null,
  onExitSingleCall,
  onReloadAll,
  onNotify,
  onDialLead,
}) {
  const canEditPrimaryPhone = !isAgent && ["admin", "super_admin", "manager"].includes(
    String(profile?.role || "").toLowerCase()
  );

  // Collapsible filter drawer (hidden by default)
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Filter draft & applied state
  const [callType, setCallType] = useState("all"); // "all" | "fresh" | "follow_up"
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

  // Pending-call queue session state
  const [callingActive, setCallingActive] = useState(false);
  const [queueIndex, setQueueIndex] = useState(0);
  const [completedLeadIds, setCompletedLeadIds] = useState([]);
  const [emptyReason, setEmptyReason] = useState(""); // "" | "no_calls" | "future_followup"

  // Per-lead call form state
  const [callTargetPhone, setCallTargetPhone] = useState("");
  const [callPlacedForLead, setCallPlacedForLead] = useState(false);
  const [selectedDisposition, setSelectedDisposition] = useState("");
  const [followUpDateTime, setFollowUpDateTime] = useState("");
  const [remark, setRemark] = useState("");
  const [dynamicFormValues, setDynamicFormValues] = useState({});

  // Editable Name, Primary Phone (manager/admin only), Secondary Numbers, Custom Fields
  const [leadNameVal, setLeadNameVal] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [primaryPhoneVal, setPrimaryPhoneVal] = useState("");
  const [editingPrimaryPhone, setEditingPrimaryPhone] = useState(false);
  const [secondaryNumbers, setSecondaryNumbers] = useState([]);
  const [addingSecondaryPhone, setAddingSecondaryPhone] = useState(false);
  const [newSecondaryPhoneInput, setNewSecondaryPhoneInput] = useState("");

  const [customFieldEdits, setCustomFieldEdits] = useState({});
  const [editingFieldKeys, setEditingFieldKeys] = useState({});

  // Collapsible history items (latest 3 shown, expand on click)
  const [expandedHistoryIds, setExpandedHistoryIds] = useState({});
  const [savingCallResult, setSavingCallResult] = useState(false);

  // Strictly use campaign's configured dispositions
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
        });
      }
    }
    return list;
  }, [dispositions]);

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

  // Strict campaign + user allocation scoping
  const userAllocatedLeads = useMemo(() => {
    const list = Array.isArray(pendingCallLeads) ? pendingCallLeads : [];
    return list.filter((lead) => {
      if (!lead || lead.is_deleted) return false;
      if (campaign?.id && lead.project_id && lead.project_id !== campaign.id) {
        return false;
      }
      if (completedLeadIds.includes(lead.id)) {
        return false;
      }
      if (!profile?.id) return false;
      if (isAgent) {
        return lead.assigned_to === profile.id;
      }
      const hasAnyPersonalAssignments = list.some((item) => item.assigned_to === profile.id);
      return hasAnyPersonalAssignments ? lead.assigned_to === profile.id : true;
    });
  }, [pendingCallLeads, campaign?.id, completedLeadIds, profile?.id, isAgent]);

  const quickStats = useMemo(() => {
    const totalCallsAvailable = userAllocatedLeads.length;
    const followUpsList = userAllocatedLeads.filter((lead) => isFollowUpLead(lead));
    const todayFollowUps = followUpsList.filter((lead) => isDueToday(lead)).length;
    return {
      totalCallsAvailable,
      todayFollowUps,
      overallFollowUps: followUpsList.length,
    };
  }, [userAllocatedLeads]);

  const filteredCallingQueue = useMemo(() => {
    const dueByMs = toEndOfDayMs(appliedFilters.dueByDate);
    const dispSet = new Set(
      (appliedFilters.dispositions || []).map((d) => String(d).toLowerCase())
    );
    const needle = String(appliedFilters.fieldValue || "").trim().toLowerCase();

    return userAllocatedLeads.filter((lead) => {
      if (appliedFilters.callType === "fresh" && !isFreshLead(lead)) {
        return false;
      }
      if (appliedFilters.callType === "follow_up" && !isFollowUpLead(lead)) {
        return false;
      }

      if (dueByMs !== null) {
        if (!lead.follow_up_at) return false;
        const fuMs = new Date(lead.follow_up_at).getTime();
        if (Number.isNaN(fuMs) || fuMs > dueByMs) return false;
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
  }, [userAllocatedLeads, appliedFilters]);

  const futureFollowUpMessage = useMemo(() => {
    const nowMs = Date.now();
    const upcoming = userAllocatedLeads
      .filter((lead) => isFutureFollowUp(lead, nowMs))
      .map((lead) => new Date(lead.follow_up_at))
      .filter((d) => !Number.isNaN(d.getTime()))
      .sort((a, b) => a.getTime() - b.getTime());

    if (upcoming.length === 0) return "";
    return `No current call available right now. Next follow-up call will be available after ${formatAvailableAfter(
      upcoming[0]
    )}.`;
  }, [userAllocatedLeads]);

  const isSingleProspectMode = mode === "single" && Boolean(initialLead);

  const activeLead = isSingleProspectMode
    ? initialLead
    : filteredCallingQueue.length > 0
    ? filteredCallingQueue[Math.min(queueIndex, filteredCallingQueue.length - 1)]
    : null;

  // Hydrate editable fields whenever activeLead changes
  useEffect(() => {
    if (!activeLead) return;
    const cf = getCustomFields(activeLead);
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

    const hasValidCampaignDisp = campaignDispositions.some(
      (d) => d.name.toLowerCase() === String(activeLead.disposition || "").toLowerCase()
    );
    setSelectedDisposition(hasValidCampaignDisp ? activeLead.disposition : "");

    setFollowUpDateTime(
      activeLead.follow_up_at
        ? new Date(activeLead.follow_up_at).toISOString().slice(0, 16)
        : ""
    );
    setRemark(String(getLeadFieldValue(activeLead, "remark") || activeLead.notes || ""));
    setDynamicFormValues({});
    setExpandedHistoryIds({});
  }, [activeLead, displayedCustomFields, campaignDispositions]);

  // Exit queue calling if no leads remain
  useEffect(() => {
    if (isSingleProspectMode || !callingActive) return;
    if (filteredCallingQueue.length === 0) {
      setCallingActive(false);
      setEmptyReason(futureFollowUpMessage ? "future_followup" : "no_calls");
    } else if (queueIndex >= filteredCallingQueue.length) {
      setQueueIndex(filteredCallingQueue.length - 1);
    }
  }, [isSingleProspectMode, callingActive, filteredCallingQueue.length, queueIndex, futureFollowUpMessage]);

  const matchedForms = useMemo(() => {
    if (!selectedDisposition) return [];
    return (forms || []).filter((fm) => {
      const linked = Array.isArray(fm.linked_dispositions) ? fm.linked_dispositions : [];
      return linked.includes(selectedDisposition);
    });
  }, [forms, selectedDisposition]);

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

  function handleStartCalling() {
    if (filteredCallingQueue.length === 0) {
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
    onDialLead?.({ ...activeLead, phone: phoneToDial });
  }

  function toggleHistoryItem(historyId) {
    setExpandedHistoryIds((prev) => ({
      ...prev,
      [historyId]: !prev[historyId],
    }));
  }

  async function persistLeadCallOutcome(lead, options = { advanceToNext: false, closeAfter: false }) {
    if (!lead) return;
    setSavingCallResult(true);
    try {
      const existingCustom = getCustomFields(lead);
      const existingHistory = getInteractionHistory(lead);
      const newInteractionEntry = {
        id: `call-${Date.now()}`,
        timestamp: new Date().toISOString(),
        disposition: selectedDisposition || lead.disposition || "—",
        comment: remark.trim() || "—",
        duration: existingCustom.call_duration || "—",
        phone_dialed: callTargetPhone || primaryPhoneVal || lead.phone || "",
      };

      const mergedCustomFields = {
        ...existingCustom,
        ...customFieldEdits,
        secondary_phones: secondaryNumbers,
        ...(remark.trim() ? { remark: remark.trim() } : {}),
        ...(Object.keys(dynamicFormValues).length > 0
          ? { call_form_data: dynamicFormValues }
          : {}),
        call_history: [newInteractionEntry, ...existingHistory],
      };

      const isFollowUpDisp =
        Boolean(followUpDateTime) ||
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
            follow_up_at: followUpDateTime ? new Date(followUpDateTime).toISOString() : null,
            last_called_at: new Date().toISOString(),
            notes: remark.trim() || lead.notes || null,
            custom_fields: mergedCustomFields,
          }),
        });
      }

      if (isSingleProspectMode) {
        onNotify?.(`Saved call details for ${leadNameVal.trim() || lead.name || lead.phone}.`);
        await onReloadAll?.();
        onExitSingleCall?.();
        return;
      }

      const remainingAfterThis = filteredCallingQueue.filter((item) => item.id !== lead.id);
      setCompletedLeadIds((prev) => [...prev, lead.id]);

      if (options.closeAfter || !options.advanceToNext) {
        setCallingActive(false);
        setEmptyReason(remainingAfterThis.length === 0 ? "no_calls" : "");
        onNotify?.(`Saved call details for ${leadNameVal.trim() || lead.name || lead.phone}.`);
        await onReloadAll?.();
        return;
      }

      if (remainingAfterThis.length === 0) {
        setCallingActive(false);
        const allRemainingFuture = userAllocatedLeads
          .filter((item) => item.id !== lead.id)
          .some((item) => isFutureFollowUp(item));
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
    setCallPlacedForLead(false);
    if (isSingleProspectMode) {
      onExitSingleCall?.();
      return;
    }
    setCallingActive(false);
    onNotify?.("Closed active call view.");
  }

  // =========================================================================
  // CALLING WORKSPACE (Single Lead — Pending Call Queue or Prospect Call)
  // =========================================================================
  if ((isSingleProspectMode || callingActive) && activeLead) {
    const existingCustom = getCustomFields(activeLead);
    const allHistory = getInteractionHistory(activeLead);
    const latestThreeHistory = allHistory.slice(0, 3);
    const allPhoneOptions = [primaryPhoneVal || activeLead.phone, ...secondaryNumbers].filter(
      Boolean
    );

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
          <div>
            {isSingleProspectMode ? (
              <span>
                Prospect Calling · <strong>{leadNameVal || activeLead.name || activeLead.phone}</strong>
              </span>
            ) : (
              <span>
                Active Calling Session · Lead <strong>{queueIndex + 1}</strong> of{" "}
                <strong>{filteredCallingQueue.length}</strong> in queue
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
          {/* 1. Customer Name Heading */}
          <div>
            <h3 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#0f172a" }}>
              {leadNameVal || activeLead.name || "Unnamed Prospect"}
            </h3>
          </div>

          {/* 2. Profile / Prospect Details + Editable Name + Custom Fields */}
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
              {/* Editable Customer Name */}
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
                <strong style={{ color: "#334155" }}>Source</strong>
                <span>{activeLead.source || "—"}</span>
              </div>

              {/* Campaign Custom Fields under Profile */}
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

                {displayedCustomFields.length === 0 && (
                  <div style={{ fontSize: 12, color: "#64748b" }}>
                    No custom fields configured for this campaign.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 3. Call History (Latest 3 Only + Total Count + Click to Expand Details) */}
          <div style={{ display: "grid", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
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

          {/* 4. Call & Phone Numbers (Primary not editable by agent; + Add Another Number supported) */}
          <div style={{ display: "grid", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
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

            {/* Primary Phone Row */}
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
                  <span>{primaryPhoneVal || "No primary number"}</span>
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
                        ? `Calling ${primaryPhoneVal}...`
                        : `Call ${primaryPhoneVal}`}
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

            {/* Secondary Numbers Added During Call */}
            {secondaryNumbers.map((secNum, idx) => (
              <div
                key={`${secNum}-${idx}`}
                style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}
              >
                <span>
                  {secNum} <span style={{ fontSize: 11.5, color: "#64748b" }}>(Secondary)</span>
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
                    ? `Calling ${secNum}...`
                    : `Call ${secNum}`}
                </button>
              </div>
            ))}

            {/* Inline Input to Add Another Number */}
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

          {/* 5. Campaign Dispositions Only */}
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
                      onChange={(e) => setSelectedDisposition(e.target.value)}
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
          </div>

          {/* 6. Linked Form(s) for Selected Disposition */}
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

          {/* 7. Additional Information: Follow-Up & Remark */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 12,
            }}
          >
            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              Follow-Up Date &amp; Time (Optional)
              <input
                type="datetime-local"
                value={followUpDateTime}
                onChange={(e) => setFollowUpDateTime(e.target.value)}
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

          {/* 8. Footer Actions: Save & Cancel for single prospect; Save & Next Call / Save & Stop / Cancel for pending queue */}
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

  // =========================================================================
  // PENDING CALLS OVERVIEW (Quick Stats -> Hidden Filter -> Start Calling)
  // =========================================================================
  return (
    <section style={{ display: "grid", gap: 16 }}>
      {/* 1. Quick Stats */}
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
            <strong>{quickStats.totalCallsAvailable}</strong>{" "}
            <span style={{ color: "#64748b", fontSize: 12 }}>
              ({filteredCallingQueue.length} in active calling queue)
            </span>
          </div>

          <div style={{ fontWeight: 700, color: "#334155" }}>Follow ups pending</div>
          <div>
            <strong>{quickStats.todayFollowUps}</strong> Today /{" "}
            <strong>{quickStats.overallFollowUps}</strong> Overall
          </div>
        </div>

        {(emptyReason || (filteredCallingQueue.length === 0 && futureFollowUpMessage)) && (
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

      {/* 2. Optional Filters (Hidden by default until toggled) */}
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
            {/* Call type */}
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
                <span>Fresh and Follow up Calls</span>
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
                <span>Only Follow Up Calls</span>
              </label>
            </fieldset>

            {/* Due by */}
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

            {/* Dispositions (only from campaign's configured disposition list) */}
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

            {/* Field-wise filter */}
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

      {/* 3. Start Calling */}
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
          Ready to call <strong>{filteredCallingQueue.length}</strong> matching lead(s) in{" "}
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
