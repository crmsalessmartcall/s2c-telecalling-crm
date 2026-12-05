"use client";

import { useState } from "react";

const filterInputStyle = {
  width: "100%",
  marginTop: 5,
  padding: "7px 10px",
  borderRadius: 7,
  border: "1px solid #cbd5e1",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12.5,
  boxSizing: "border-box",
};

const filterGroupHeaderStyle = {
  width: "100%",
  padding: "10px 14px",
  background: "#f8fafc",
  border: "none",
  borderBottom: "1px solid #f1f5f9",
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  fontWeight: 700,
  fontSize: 12.5,
  color: "#0f172a",
  cursor: "pointer",
};

export default function ProspectFilterDrawer({
  draftFilters,
  setDraftFilters,
  isAgent,
  allocationUsers = [],
  activeProjects = [],
  campaignDispositions = [],
  allSecondaryDispositionChoices = [],
  otherFieldOptions = [],
  onApply,
  onClear,
}) {
  const [openGroups, setOpenGroups] = useState({
    basic: true,
    dates: true,
    callState: true,
    otherData: true,
  });

  function toggleGroup(groupKey) {
    setOpenGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  }

  return (
    <form
      onSubmit={onApply}
      style={{
        padding: 14,
        border: "1px solid #cbd5e1",
        borderRadius: 10,
        background: "#f8fafc",
        display: "grid",
        gap: 10,
      }}
    >
      <div
        style={{
          border: "1px solid #e2e8f0",
          borderRadius: 8,
          background: "#ffffff",
          overflow: "hidden",
        }}
      >
        <button
          type="button"
          onClick={() => toggleGroup("basic")}
          style={filterGroupHeaderStyle}
        >
          <span>Prospect, Contact, Handler &amp; Source</span>
          <span>{openGroups.basic ? "−" : "+"}</span>
        </button>

        {openGroups.basic && (
          <div
            style={{
              padding: 12,
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
              gap: 12,
            }}
          >
            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Name / Serial / Keyword
              <input
                placeholder="Customer name or SN..."
                value={draftFilters.search}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, search: e.target.value }))
                }
                style={filterInputStyle}
              />
            </label>

            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Contact (Phone or Email)
              <input
                placeholder="Phone or email..."
                value={draftFilters.contact}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, contact: e.target.value }))
                }
                style={filterInputStyle}
              />
            </label>

            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Source
              <input
                placeholder="e.g. online, referral..."
                value={draftFilters.source}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, source: e.target.value }))
                }
                style={filterInputStyle}
              />
            </label>

            {!isAgent && (
              <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                Handler / Assignee
                <select
                  value={draftFilters.assignee}
                  onChange={(e) =>
                    setDraftFilters((f) => ({ ...f, assignee: e.target.value }))
                  }
                  style={filterInputStyle}
                >
                  <option value="all">All Handlers</option>
                  <option value="__unassigned__">Unassigned</option>
                  {allocationUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name || u.email} {u.user_id ? `(${u.user_id})` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {activeProjects.length > 1 && (
              <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                Campaign
                <select
                  value={draftFilters.project_id}
                  onChange={(e) =>
                    setDraftFilters((f) => ({ ...f, project_id: e.target.value }))
                  }
                  style={filterInputStyle}
                >
                  <option value="">All Campaigns</option>
                  {activeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
      </div>

      <div
        style={{
          border: "1px solid #e2e8f0",
          borderRadius: 8,
          background: "#ffffff",
          overflow: "hidden",
        }}
      >
        <button
          type="button"
          onClick={() => toggleGroup("dates")}
          style={filterGroupHeaderStyle}
        >
          <span>Created Date, Last Called &amp; Due Date</span>
          <span>{openGroups.dates ? "−" : "+"}</span>
        </button>

        {openGroups.dates && (
          <div
            style={{
              padding: 12,
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
              gap: 12,
            }}
          >
            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Created From
              <input
                type="date"
                value={draftFilters.createdFrom}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, createdFrom: e.target.value }))
                }
                style={filterInputStyle}
              />
            </label>

            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Created To
              <input
                type="date"
                value={draftFilters.createdTo}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, createdTo: e.target.value }))
                }
                style={filterInputStyle}
              />
            </label>

            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Last Called From
              <input
                type="date"
                value={draftFilters.lastCalledFrom}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, lastCalledFrom: e.target.value }))
                }
                style={filterInputStyle}
              />
            </label>

            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Last Called To
              <input
                type="date"
                value={draftFilters.lastCalledTo}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, lastCalledTo: e.target.value }))
                }
                style={filterInputStyle}
              />
            </label>

            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Follow-Up Due Date
              <input
                type="date"
                value={draftFilters.dueDate}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, dueDate: e.target.value }))
                }
                style={filterInputStyle}
              />
            </label>
          </div>
        )}
      </div>

      <div
        style={{
          border: "1px solid #e2e8f0",
          borderRadius: 8,
          background: "#ffffff",
          overflow: "hidden",
        }}
      >
        <button
          type="button"
          onClick={() => toggleGroup("callState")}
          style={filterGroupHeaderStyle}
        >
          <span>Status, Dispositions &amp; Fresh Lead Flags</span>
          <span>{openGroups.callState ? "−" : "+"}</span>
        </button>

        {openGroups.callState && (
          <div style={{ padding: 12, display: "grid", gap: 10 }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                gap: 12,
              }}
            >
              <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                Status
                <select
                  value={draftFilters.status}
                  onChange={(e) =>
                    setDraftFilters((f) => ({ ...f, status: e.target.value }))
                  }
                  style={filterInputStyle}
                >
                  <option value="all">All Statuses</option>
                  <option value="new">new</option>
                  <option value="contacted">contacted</option>
                  <option value="follow_up">follow_up</option>
                  <option value="converted">converted</option>
                  <option value="closed">closed</option>
                </select>
              </label>

              <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                Disposition
                <select
                  value={draftFilters.disposition}
                  onChange={(e) =>
                    setDraftFilters((f) => ({ ...f, disposition: e.target.value }))
                  }
                  style={filterInputStyle}
                >
                  <option value="all">All Dispositions</option>
                  <option value="__none__">No Disposition</option>
                  {campaignDispositions.map((d) => (
                    <option key={d.name} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                Secondary Disposition
                <select
                  value={draftFilters.secondaryDisposition}
                  onChange={(e) =>
                    setDraftFilters((f) => ({
                      ...f,
                      secondaryDisposition: e.target.value,
                    }))
                  }
                  style={filterInputStyle}
                >
                  <option value="all">All Secondary Dispositions</option>
                  <option value="__none__">No Secondary Disposition</option>
                  {allSecondaryDispositionChoices.map((secOpt) => (
                    <option key={secOpt} value={secOpt}>
                      {secOpt}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div
              style={{
                display: "flex",
                gap: 18,
                flexWrap: "wrap",
                fontSize: 12,
                fontWeight: 600,
                color: "#334155",
              }}
            >
              <label
                style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}
              >
                <input
                  type="checkbox"
                  checked={draftFilters.onlyFreshCalls}
                  onChange={(e) =>
                    setDraftFilters((f) => ({ ...f, onlyFreshCalls: e.target.checked }))
                  }
                />
                Only Fresh Leads (Uncalled)
              </label>

              <label
                style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}
              >
                <input
                  type="checkbox"
                  checked={draftFilters.onlyFollowUps}
                  onChange={(e) =>
                    setDraftFilters((f) => ({ ...f, onlyFollowUps: e.target.checked }))
                  }
                />
                Scheduled Follow-Ups Only
              </label>
            </div>
          </div>
        )}
      </div>

      <div
        style={{
          border: "1px solid #e2e8f0",
          borderRadius: 8,
          background: "#ffffff",
          overflow: "hidden",
        }}
      >
        <button
          type="button"
          onClick={() => toggleGroup("otherData")}
          style={filterGroupHeaderStyle}
        >
          <span>Other Data &amp; Custom Fields</span>
          <span>{openGroups.otherData ? "−" : "+"}</span>
        </button>

        {openGroups.otherData && (
          <div
            style={{
              padding: 12,
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 12,
            }}
          >
            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Field / Parameter
              <select
                value={draftFilters.otherKey}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, otherKey: e.target.value }))
                }
                style={filterInputStyle}
              >
                <option value="">Select field...</option>
                {otherFieldOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Field Value
              <input
                placeholder="Enter value to match..."
                value={draftFilters.otherValue}
                onChange={(e) =>
                  setDraftFilters((f) => ({ ...f, otherValue: e.target.value }))
                }
                style={filterInputStyle}
              />
            </label>
          </div>
        )}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 2 }}>
        <button
          type="submit"
          style={{
            padding: "7px 15px",
            borderRadius: 7,
            border: "1px solid #15803d",
            background: "#16a34a",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          Apply Filter
        </button>
        <button
          type="button"
          onClick={onClear}
          style={{
            padding: "7px 13px",
            borderRadius: 7,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#334155",
            fontWeight: 600,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          Clear
        </button>
      </div>
    </form>
  );
}
