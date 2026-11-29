"use client";

import { useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

const DEFAULT_DISPOSITIONS = [
  "Call Back",
  "Not Interested",
  "Interested",
  "Demo Completed",
  "Busy",
  "RNR",
  "Not At Office",
];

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
  onReloadAll,
  onNotify,
  onDialLead,
}) {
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

  // Single-lead calling session state
  const [callingActive, setCallingActive] = useState(false);
  const [queueIndex, setQueueIndex] = useState(0);
  const [completedLeadIds, setCompletedLeadIds] = useState([]);
  const [emptyReason, setEmptyReason] = useState(""); // "" | "no_calls" | "future_followup"

  // Per-lead call form state
  const [callPlacedForLead, setCallPlacedForLead] = useState(false);
  const [wrongNumber, setWrongNumber] = useState(false);
  const [selectedDisposition, setSelectedDisposition] = useState("");
  const [followUpDateTime, setFollowUpDateTime] = useState("");
  const [remark, setRemark] = useState("");
  const [dynamicFormValues, setDynamicFormValues] = useState({});
  const [customFieldEdits, setCustomFieldEdits] = useState({});
  const [editingFieldKeys, setEditingFieldKeys] = useState({});
  const [savingCallResult, setSavingCallResult] = useState(false);

  const dispositionOptions = useMemo(() => {
    const list = [];
    const seen = new Set();
    for (const d of dispositions || []) {
      const name = typeof d === "string" ? d : d?.name;
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        list.push({
          name,
          requires_followup: Boolean(d?.requires_followup),
        });
      }
    }
    if (list.length === 0) {
      for (const fallback of DEFAULT_DISPOSITIONS) {
        if (!seen.has(fallback.toLowerCase())) {
          seen.add(fallback.toLowerCase());
          list.push({ name: fallback, requires_followup: false });
        }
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

  const activeLead =
    filteredCallingQueue.length > 0
      ? filteredCallingQueue[Math.min(queueIndex, filteredCallingQueue.length - 1)]
      : null;

  // Hydrate lead-specific editable fields whenever activeLead changes
  useEffect(() => {
    if (!activeLead) return;
    const nextEdits = {};
    for (const cf of displayedCustomFields) {
      const key = cf.field_key;
      if (key) {
        nextEdits[key] = getLeadFieldValue(activeLead, key);
      }
    }
    setCustomFieldEdits(nextEdits);
    setEditingFieldKeys({});
    setCallPlacedForLead(false);
    setWrongNumber(false);
    setSelectedDisposition(activeLead.disposition || "");
    setFollowUpDateTime(
      activeLead.follow_up_at
        ? new Date(activeLead.follow_up_at).toISOString().slice(0, 16)
        : ""
    );
    setRemark(String(getLeadFieldValue(activeLead, "remark") || activeLead.notes || ""));
    setDynamicFormValues({});
  }, [activeLead, displayedCustomFields]);

  // If calling was active and the queue becomes empty, exit to pending summary with clear status
  useEffect(() => {
    if (!callingActive) return;
    if (filteredCallingQueue.length === 0) {
      setCallingActive(false);
      setEmptyReason(futureFollowUpMessage ? "future_followup" : "no_calls");
    } else if (queueIndex >= filteredCallingQueue.length) {
      setQueueIndex(filteredCallingQueue.length - 1);
    }
  }, [callingActive, filteredCallingQueue.length, queueIndex, futureFollowUpMessage]);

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

  function handlePlaceCall(lead) {
    if (!lead) return;
    setCallPlacedForLead(true);
    onDialLead?.(lead);
  }

  async function persistLeadCallOutcome(lead, advanceToNext) {
    if (!lead) return;
    setSavingCallResult(true);
    try {
      const mergedCustomFields = {
        ...getCustomFields(lead),
        ...customFieldEdits,
        ...(remark.trim() ? { remark: remark.trim() } : {}),
        ...(Object.keys(dynamicFormValues).length > 0
          ? { call_form_data: dynamicFormValues }
          : {}),
      };

      const isFollowUpDisp =
        Boolean(followUpDateTime) ||
        String(selectedDisposition || "").toLowerCase().includes("follow") ||
        String(selectedDisposition || "").toLowerCase().includes("call back");

      const nextStatus = wrongNumber
        ? "closed"
        : isFollowUpDisp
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
            status: nextStatus,
            disposition: wrongNumber ? "Wrong Number" : selectedDisposition || lead.disposition || null,
            follow_up_at: followUpDateTime ? new Date(followUpDateTime).toISOString() : null,
            last_called_at: new Date().toISOString(),
            notes: remark.trim() || lead.notes || null,
            custom_fields: mergedCustomFields,
          }),
        });
      }

      const remainingAfterThis = filteredCallingQueue.filter((item) => item.id !== lead.id);
      setCompletedLeadIds((prev) => [...prev, lead.id]);

      if (!advanceToNext) {
        setCallingActive(false);
        setEmptyReason(remainingAfterThis.length === 0 ? "no_calls" : "");
        onNotify?.(`Saved call details for ${lead.name || lead.phone}.`);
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
        onNotify?.(`Saved and moved to next lead.`);
      }

      await onReloadAll?.();
    } finally {
      setSavingCallResult(false);
    }
  }

  function handleCancelCall() {
    setCallingActive(false);
    setCallPlacedForLead(false);
    onNotify?.("Closed active call view.");
  }

  // =========================================================================
  // CALLING VIEW (Single Lead Focused Workspace)
  // =========================================================================
  if (callingActive && activeLead) {
    const existingCustom = getCustomFields(activeLead);
    const hasHistory = Boolean(
      activeLead.last_called_at || activeLead.disposition || activeLead.follow_up_at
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
            Active Calling Session · Lead <strong>{queueIndex + 1}</strong> of{" "}
            <strong>{filteredCallingQueue.length}</strong> in queue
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
            Back to Pending Calls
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
          {/* Customer Name Heading */}
          <div>
            <h3 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#0f172a" }}>
              {activeLead.name || "Unnamed Prospect"}
            </h3>
          </div>

          {/* Profile / Prospect Details + Campaign Custom Fields */}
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
              <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                <strong style={{ color: "#334155" }}>Name</strong>
                <span>{activeLead.name || "—"}</span>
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
                              style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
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

          {/* Call History (when present) */}
          {hasHistory && (
            <div style={{ display: "grid", gap: 6 }}>
              <strong style={{ fontSize: 13, color: "#0f172a" }}>History</strong>
              <div
                style={{
                  padding: "8px 12px",
                  borderRadius: 7,
                  background: "#e0f2fe",
                  color: "#0369a1",
                  fontSize: 12.5,
                }}
              >
                {activeLead.last_called_at
                  ? `Last called: ${new Date(activeLead.last_called_at).toLocaleString()}`
                  : "Pending call"}
                {activeLead.disposition ? ` · Disposition: ${activeLead.disposition}` : ""}
                {activeLead.follow_up_at
                  ? ` · Follow-up: ${new Date(activeLead.follow_up_at).toLocaleString()}`
                  : ""}
              </div>
            </div>
          )}

          {/* Customer Number & Call Action */}
          <div style={{ display: "grid", gap: 8 }}>
            <strong style={{ fontSize: 13, color: "#0f172a" }}>Call</strong>
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}>
              <span>{activeLead.phone || "No phone number"}</span>
              <button
                type="button"
                disabled={!activeLead.phone}
                onClick={() => handlePlaceCall(activeLead)}
                style={{
                  padding: "6px 14px",
                  borderRadius: 6,
                  border: "1px solid #15803d",
                  background: !activeLead.phone ? "#94a3b8" : "#16a34a",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 12.5,
                  cursor: !activeLead.phone ? "not-allowed" : "pointer",
                }}
              >
                {callPlacedForLead ? `Calling ${activeLead.phone}...` : `Call ${activeLead.phone || ""}`}
              </button>
              <label style={{ fontSize: 12.5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={wrongNumber}
                  onChange={(e) => setWrongNumber(e.target.checked)}
                />{" "}
                wrong number
              </label>
            </div>
          </div>

          {/* Dispositions */}
          <div style={{ display: "grid", gap: 8 }}>
            <strong style={{ fontSize: 13, color: "#0f172a" }}>Disposition</strong>
            <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
              {dispositionOptions.map((disp) => (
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
          </div>

          {/* Linked Form(s) for Selected Disposition */}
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

          {/* Optional Follow-Up Date & Remark */}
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

          {/* Save & Next / Save & Stop / Cancel */}
          <div
            style={{
              paddingTop: 12,
              borderTop: "1px solid #e2e8f0",
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <button
              type="button"
              disabled={savingCallResult}
              onClick={() => persistLeadCallOutcome(activeLead, true)}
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
              onClick={() => persistLeadCallOutcome(activeLead, false)}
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

            {/* Dispositions */}
            <div style={{ display: "grid", gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>Dispositions</div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                  gap: 8,
                }}
              >
                {dispositionOptions.map((disp) => (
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
