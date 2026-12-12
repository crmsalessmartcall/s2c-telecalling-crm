"use client";
 
import {
  getSecondaryDisposition,
  isFollowUpLead,
  maskPhone,
} from "./queueSelectors";

export default function PendingCallsQueueTable({
  campaignName,
  counts,
  isManagerRole,
  filteredPendingLeads,
  tableLeads,
  queueTotalCount,
  queueUnassignedCount,
  queueFilter,
  setQueueFilter,
  selectedDispositionFilter,
  setSelectedDispositionFilter,
  selectedUploadTypeFilter,
  setSelectedUploadTypeFilter,
  campaignDispositions,
  searchQuery,
  setSearchQuery,
  displayedCustomFields,
  customFieldFilters,
  setCustomFieldFilters,
  hidePhoneNumbers,
  nowTick,
  userById,
  onStartCallingQueue,
}) {
  // Rows shown in the table: only the user's own assigned leads (unassigned
  // leads are counted and called after them, but not listed).
  const rowLeads = Array.isArray(tableLeads) ? tableLeads : filteredPendingLeads;
  // Total callable queue (own + unassigned) used by "Start Calling".
  const queueTotal =
    typeof queueTotalCount === "number" ? queueTotalCount : filteredPendingLeads.length;
  const unassignedWaiting =
    typeof queueUnassignedCount === "number" ? queueUnassignedCount : 0;

  return (
    <section style={{ display: "grid", gap: 14 }}>
      <div
        style={{
          padding: "14px 16px",
          borderRadius: 10,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ display: "grid", gap: 3 }}>
          <h3
            style={{
              margin: 0,
              fontSize: 16,
              fontWeight: 700,
              color: "#0f172a",
            }}
          >
            Pending Calls Queue — {campaignName || "Campaign"}
          </h3>
          <div style={{ fontSize: 12, color: "#64748b" }}>
            {counts.total} pending
            {` (${counts.assignedToMe} assigned to you + ${counts.unassigned} unassigned · ${counts.followUps} follow-ups, ${counts.overdue} overdue, ${counts.fresh} fresh)`}
            .
          </div>
        </div>

        <button
          type="button"
          onClick={() => onStartCallingQueue(null)}
          disabled={queueTotal === 0}
          style={{
            padding: "8px 16px",
            borderRadius: 8,
            border: "1px solid #15803d",
            background:
              queueTotal === 0 ? "#94a3b8" : "#16a34a",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 13,
            cursor:
              queueTotal === 0 ? "not-allowed" : "pointer",
          }}
        >
          Start Calling ({queueTotal})
        </button>
      </div>

      <div
        style={{
          padding: "12px 14px",
          borderRadius: 10,
          border: "1px solid #e2e8f0",
          background: "#f8fafc",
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
            gap: 10,
          }}
        >
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {[
              { id: "all", label: `All (${counts.total})` },
              { id: "follow_up", label: `Follow-Ups (${counts.followUps})` },
              { id: "overdue", label: `Overdue (${counts.overdue})` },
              { id: "fresh", label: `Fresh (${counts.fresh})` },
            ].map((pill) => {
              const active = queueFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setQueueFilter(pill.id)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 999,
                    border: active ? "1px solid #1d4ed8" : "1px solid #cbd5e1",
                    background: active ? "#2563eb" : "#ffffff",
                    color: active ? "#ffffff" : "#334155",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <select
              aria-label="Filter by disposition"
              value={selectedDispositionFilter}
              onChange={(e) => setSelectedDispositionFilter(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12,
              }}
            >
              <option value="all">All Dispositions</option>
              <option value="__none__">No Disposition</option>
              {campaignDispositions.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by upload type"
              value={selectedUploadTypeFilter}
              onChange={(e) => setSelectedUploadTypeFilter(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12,
              }}
            >
              <option value="all">All Upload Types</option>
              <option value="CSV">CSV</option>
              <option value="API">API</option>
              <option value="Manual">Manual</option>
            </select>

            <input
              type="search"
              placeholder="Search name, phone, disposition..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12,
                minWidth: 190,
              }}
            />
          </div>
        </div>

        {displayedCustomFields.length > 0 && (
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
              paddingTop: 4,
              borderTop: "1px dashed #cbd5e1",
            }}
          >
            <span style={{ fontSize: 11.5, fontWeight: 700, color: "#475569" }}>
              Custom Field Filters:
            </span>
            {displayedCustomFields.slice(0, 4).map((cf, idx) => {
              const key = cf.field_key || cf.key || `cf_${idx}`;
              return (
                <input
                  key={cf.id || key}
                  type="text"
                  placeholder={cf.label || key}
                  value={customFieldFilters[key] || ""}
                  onChange={(e) =>
                    setCustomFieldFilters((prev) => ({
                      ...prev,
                      [key]: e.target.value,
                    }))
                  }
                  style={{
                    padding: "5px 9px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 12,
                    minWidth: 140,
                  }}
                />
              );
            })}
          </div>
        )}
      </div>

      <div
        style={{
          overflowX: "auto",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
        }}
      >
        <table
          border="1"
          cellPadding="8"
          style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
        >
          <thead>
            <tr
              style={{
                background: "#f8fafc",
                textAlign: "left",
                color: "#0f172a",
              }}
            >
              <th>Customer</th>
              <th>Phone</th>
              <th>Queue Type</th>
              <th>Follow-Up Time</th>
              <th>Disposition</th>
              <th>Assigned To</th>
              <th style={{ textAlign: "center" }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {rowLeads.map((lead) => {
              const followUp = isFollowUpLead(lead);
              const isOverdue =
                Boolean(lead.follow_up_at) &&
                new Date(lead.follow_up_at).getTime() <= nowTick;
              const handler = userById[lead.assigned_to];
              const secDisp = getSecondaryDisposition(lead);

              return (
                <tr key={lead.id}>
                  <td>
                    <strong>{lead.name || "—"}</strong>
                  </td>
                  <td>
                    <strong>
                      {hidePhoneNumbers
                        ? maskPhone(lead.phone)
                        : lead.phone || "—"}
                    </strong>
                  </td>
                  <td>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "2px 8px",
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 700,
                        background: followUp
                          ? isOverdue
                            ? "#fee2e2"
                            : "#fef3c7"
                          : "#e0f2fe",
                        color: followUp
                          ? isOverdue
                            ? "#991b1b"
                            : "#92400e"
                          : "#075985",
                      }}
                    >
                      {followUp
                        ? isOverdue
                          ? "Overdue Follow-Up"
                          : "Follow-Up"
                        : "Fresh Lead"}
                    </span>
                  </td>
                  <td>
                    {lead.follow_up_at ? (
                      <span
                        style={{
                          color: isOverdue ? "#b91c1c" : "#0f172a",
                          fontWeight: isOverdue ? 700 : 500,
                        }}
                      >
                        {new Date(lead.follow_up_at).toLocaleString()}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <div>{lead.disposition || "—"}</div>
                    {secDisp && (
                      <div
                        style={{
                          marginTop: 2,
                          display: "inline-block",
                          padding: "1px 7px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background: "#eef2ff",
                          color: "#3730a3",
                        }}
                      >
                        {secDisp}
                      </div>
                    )}
                  </td>
                  <td>
                    {handler ? (
                      <span>
                        {handler.full_name || handler.email}
                        {handler.user_id ? ` (${handler.user_id})` : ""}
                      </span>
                    ) : (
                      <span style={{ color: "#64748b" }}>Unassigned</span>
                    )}
                  </td>
                  <td style={{ textAlign: "center" }}>
                    <button
                      type="button"
                      onClick={() => onStartCallingQueue(lead)}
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
                      Call
                    </button>
                  </td>
                </tr>
              );
            })}
            {rowLeads.length === 0 && (
              <tr>
                <td
                  colSpan="7"
                  style={{ color: "#64748b", padding: 18, textAlign: "center" }}
                >
                  {unassignedWaiting > 0
                    ? `No leads are assigned to you right now. ${unassignedWaiting} unassigned lead(s) are waiting - click "Start Calling" to take them one by one.`
                    : "No pending calls match the selected filter."}
                </td>
              </tr>
            )}
            {rowLeads.length > 0 && unassignedWaiting > 0 && (
              <tr>
                <td
                  colSpan="7"
                  style={{
                    color: "#475569",
                    background: "#f8fafc",
                    padding: 12,
                    textAlign: "center",
                    fontSize: 12.5,
                  }}
                >
                  + {unassignedWaiting} unassigned lead(s) will come up for calling
                  after your assigned leads. Each one is assigned to you when you
                  call it.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
