"use client";

import { useEffect, useMemo, useState } from "react";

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
  pendingCallLeads = [],
  isAgent,
  onReloadAll,
  onNotify,
  onDialLead,
}) {
  const [callType, setCallType] = useState("all"); // "all" | "fresh" | "follow_up"
  const [dueByDate, setDueByDate] = useState("");
  const [selectedDispositions, setSelectedDispositions] = useState([]);
  const [fieldKey, setFieldKey] = useState("");
  const [fieldValue, setFieldValue] = useState("");

  // Applied filter state so filtering visibly updates the active calling queue
  const [appliedFilters, setAppliedFilters] = useState({
    callType: "all",
    dueByDate: "",
    dispositions: [],
    fieldKey: "",
    fieldValue: "",
  });

  const [sessionStarted, setSessionStarted] = useState(false);
  const [queueIndex, setQueueIndex] = useState(0);

  const dispositionOptions = useMemo(() => {
    const names = [];
    const seen = new Set();
    for (const d of dispositions || []) {
      const label = typeof d === "string" ? d : d?.name;
      if (label && !seen.has(label.toLowerCase())) {
        seen.add(label.toLowerCase());
        names.push(label);
      }
    }
    if (names.length === 0) {
      for (const fallback of DEFAULT_DISPOSITIONS) {
        if (!seen.has(fallback.toLowerCase())) {
          seen.add(fallback.toLowerCase());
          names.push(fallback);
        }
      }
    }
    return names;
  }, [dispositions]);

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

  // Scope pending calls to the logged-in user's allocated leads
  const userAllocatedLeads = useMemo(() => {
    const list = Array.isArray(pendingCallLeads) ? pendingCallLeads : [];
    if (!profile?.id) return list;
    if (isAgent) {
      return list.filter((lead) => lead.assigned_to === profile.id);
    }
    const assignedToUser = list.filter((lead) => lead.assigned_to === profile.id);
    return assignedToUser.length > 0 ? assignedToUser : list;
  }, [pendingCallLeads, profile?.id, isAgent]);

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

  useEffect(() => {
    setQueueIndex(0);
  }, [filteredCallingQueue.length, appliedFilters]);

  function toggleDisposition(dispName) {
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
    onNotify?.("Applied Pending Calls filters to your calling queue.");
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
    onNotify?.("Reset Pending Calls filters.");
  }

  function handleStartCalling() {
    if (filteredCallingQueue.length === 0) {
      onNotify?.("No leads match the current filters for calling.");
      return;
    }
    const safeIdx = Math.min(queueIndex, filteredCallingQueue.length - 1);
    const targetLead = filteredCallingQueue[safeIdx];
    setSessionStarted(true);
    setQueueIndex(safeIdx);
    onDialLead?.(targetLead);
  }

  function handleDialSpecificLead(lead, idx) {
    if (!lead) return;
    setSessionStarted(true);
    setQueueIndex(idx);
    onDialLead?.(lead);
  }

  const activeLead = filteredCallingQueue[queueIndex] || null;

  return (
    <section style={{ display: "grid", gap: 16 }}>
      {/* Quick Stats */}
      <div
        style={{
          padding: "14px 18px",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
          display: "grid",
          gap: 8,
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
            Quick Stats {campaign?.name ? `— ${campaign.name}` : ""}
          </h3>
          {onReloadAll && (
            <button
              type="button"
              onClick={() => onReloadAll?.()}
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
              ({filteredCallingQueue.length} matching active filter)
            </span>
          </div>

          <div style={{ fontWeight: 700, color: "#334155" }}>Follow ups pending</div>
          <div>
            <strong>{quickStats.todayFollowUps}</strong> Today /{" "}
            <strong>{quickStats.overallFollowUps}</strong> Overall
          </div>
        </div>
      </div>

      {/* Optional Filters */}
      <form
        onSubmit={handleApplyFilters}
        style={{
          padding: 18,
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
          display: "grid",
          gap: 16,
        }}
      >
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
          Optional Filters
        </h3>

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
            {dispositionOptions.map((dispName) => (
              <label
                key={dispName}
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
                  checked={selectedDispositions.includes(dispName)}
                  onChange={() => toggleDisposition(dispName)}
                />
                <span>{dispName}</span>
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
          <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155", display: "grid", gap: 5 }}>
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

          <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155", display: "grid", gap: 5 }}>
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

      {/* Start Calling & Allocated Filtered Queue */}
      <div
        style={{
          padding: 18,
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
            gap: 10,
          }}
        >
          <div>
            <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
              Calling Queue ({filteredCallingQueue.length})
            </h4>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              {sessionStarted && activeLead
                ? `Active lead ${queueIndex + 1} of ${filteredCallingQueue.length}: ${
                    activeLead.name || activeLead.phone
                  }`
                : "Ready to dial leads allocated to you under the active filter."}
            </div>
          </div>

          <button
            type="button"
            disabled={filteredCallingQueue.length === 0}
            onClick={handleStartCalling}
            style={{
              padding: "8px 16px",
              borderRadius: 8,
              border: "1px solid #15803d",
              background: filteredCallingQueue.length === 0 ? "#94a3b8" : "#16a34a",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 13,
              cursor: filteredCallingQueue.length === 0 ? "not-allowed" : "pointer",
            }}
          >
            Start Calling
          </button>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table
            border="1"
            cellPadding="8"
            style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
          >
            <thead>
              <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                <th>#</th>
                <th>Customer</th>
                <th>Phone</th>
                <th>Status</th>
                <th>Disposition</th>
                <th>Due Date</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredCallingQueue.map((lead, idx) => (
                <tr
                  key={lead.id}
                  style={{
                    background: sessionStarted && idx === queueIndex ? "#ecfdf5" : "#ffffff",
                  }}
                >
                  <td>{idx + 1}</td>
                  <td>
                    <strong>{lead.name || "—"}</strong>
                  </td>
                  <td>{lead.phone || "—"}</td>
                  <td>
                    <code>{lead.status || "new"}</code>
                  </td>
                  <td>{lead.disposition || "—"}</td>
                  <td>
                    {lead.follow_up_at
                      ? new Date(lead.follow_up_at).toLocaleDateString()
                      : "—"}
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() => handleDialSpecificLead(lead, idx)}
                      style={{
                        padding: "5px 11px",
                        borderRadius: 6,
                        border: "1px solid #15803d",
                        background: "#16a34a",
                        color: "#ffffff",
                        fontWeight: 700,
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      Call
                    </button>
                  </td>
                </tr>
              ))}
              {filteredCallingQueue.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ color: "#64748b", textAlign: "center", padding: 16 }}>
                    No leads available for calling with the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
