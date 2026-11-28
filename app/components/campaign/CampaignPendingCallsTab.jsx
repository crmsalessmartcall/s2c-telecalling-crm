"use client";

import { useMemo, useState } from "react";
import { getAssignedUserLabel, isLeadPendingDial } from "@/lib/crmHelpers";

export default function CampaignPendingCallsTab({
  campaign,
  teamUsers = [],
  callFields = [],
  campaignLeads = [],
  isAgent,
  activeCallLeadId,
  onStartCall,
  onOpenProspectBrowse,
}) {
  const [searchText, setSearchText] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("all"); // "all" | "unassigned" | userId

  const pendingLeads = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return (campaignLeads || []).filter((lead) => {
      if (!isLeadPendingDial(lead)) return false;

      const assignedTo = lead.assigned_to || lead.user_id || "";
      if (assigneeFilter === "unassigned" && assignedTo) return false;
      if (
        assigneeFilter !== "all" &&
        assigneeFilter !== "unassigned" &&
        assignedTo !== assigneeFilter
      ) {
        return false;
      }

      if (!q) return true;
      const haystack = [
        lead.name,
        lead.phone,
        lead.email,
        lead.status,
        lead.disposition,
        lead.notes,
        JSON.stringify(lead.custom_fields || {}),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [campaignLeads, searchText, assigneeFilter]);

  return (
    <div
      style={{
        padding: 16,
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
          <h4 style={{ margin: 0 }}>
            Pending Calls — {campaign?.name || "Campaign"} ({pendingLeads.length})
          </h4>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            Prospects waiting to be dialed in this campaign.
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            placeholder="Search name, phone, notes..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
          />

          {!isAgent && (
            <select
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            >
              <option value="all">All Assignees</option>
              <option value="unassigned">Unassigned Pool</option>
              {teamUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name || u.email}
                </option>
              ))}
            </select>
          )}

          {typeof onOpenProspectBrowse === "function" && (
            <button
              type="button"
              onClick={onOpenProspectBrowse}
              style={{
                padding: "6px 11px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                fontWeight: 600,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Prospect Browse
            </button>
          )}
        </div>
      </div>

      <table
        border="1"
        cellPadding="8"
        style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
      >
        <thead>
          <tr style={{ background: "#f8fafc", textAlign: "left" }}>
            <th>#</th>
            <th>Prospect</th>
            <th>Phone</th>
            <th>Assignee</th>
            <th>Status</th>
            {(callFields || []).slice(0, 2).map((cf) => (
              <th key={cf.id || cf.field_key}>{cf.label || cf.field_key}</th>
            ))}
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {pendingLeads.map((lead, idx) => {
            const isCalling = activeCallLeadId === lead.id;
            return (
              <tr key={lead.id}>
                <td>{idx + 1}</td>
                <td>
                  <strong>{lead.name || "Unnamed Prospect"}</strong>
                  {lead.email ? (
                    <div style={{ fontSize: 11, color: "#64748b" }}>{lead.email}</div>
                  ) : null}
                </td>
                <td>{lead.phone || "—"}</td>
                <td>{getAssignedUserLabel(lead, teamUsers)}</td>
                <td>{lead.disposition || lead.status || "Pending"}</td>
                {(callFields || []).slice(0, 2).map((cf) => (
                  <td key={cf.id || cf.field_key}>
                    {lead.custom_fields?.[cf.field_key] ?? "—"}
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    onClick={() => onStartCall?.(lead)}
                    style={{
                      padding: "5px 11px",
                      borderRadius: 6,
                      border: "1px solid #15803d",
                      background: isCalling ? "#0f766e" : "#16a34a",
                      color: "#ffffff",
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    {isCalling ? "Calling..." : "Call"}
                  </button>
                </td>
              </tr>
            );
          })}
          {pendingLeads.length === 0 && (
            <tr>
              <td
                colSpan={5 + Math.min((callFields || []).length, 2)}
                style={{ color: "#64748b" }}
              >
                No pending calls match the current filter.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
