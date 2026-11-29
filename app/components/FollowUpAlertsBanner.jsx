"use client";

import { useEffect, useMemo, useState } from "react";

function isDueFollowUpLead(lead, nowMs) {
  if (!lead || lead.is_deleted) return false;
  if (!lead.follow_up_at) return false;
  const st = String(lead.status || "").toLowerCase();
  if (["closed", "converted", "completed"].includes(st)) return false;
  const disp = String(lead.disposition || "").trim().toLowerCase();
  if (disp === "close" || disp === "closed") return false;
  const fuMs = new Date(lead.follow_up_at).getTime();
  return !Number.isNaN(fuMs) && fuMs <= nowMs;
}

export default function FollowUpAlertsBanner({
  profile,
  leads = [],
  teamUsers = [],
  activeProjects = [],
  selectedProjectId = "",
  managerAutoDismissMs = 60000,
  onOpenFollowUpLead,
}) {
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [expanded, setExpanded] = useState(false);
  const [managerDismissedSignature, setManagerDismissedSignature] = useState("");

  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  const role = String(profile?.role || "agent").toLowerCase();
  const isManager = role === "manager" || role === "admin" || role === "super_admin";
  const isSupervisor = role === "supervisor" || role === "team_leader";

  const userById = useMemo(() => {
    const map = {};
    for (const u of teamUsers || []) map[u.id] = u;
    return map;
  }, [teamUsers]);

  const projectById = useMemo(() => {
    const map = {};
    for (const p of activeProjects || []) map[p.id] = p;
    return map;
  }, [activeProjects]);

  const scopedDueFollowUps = useMemo(() => {
    return (leads || []).filter((lead) => {
      if (!isDueFollowUpLead(lead, nowTick)) return false;
      if (selectedProjectId && lead.project_id && lead.project_id !== selectedProjectId) {
        return false;
      }

      if (isManager || isSupervisor) {
        return true;
      }

      // Agent: strictly only follow-ups assigned to the current user
      return Boolean(profile?.id && lead.assigned_to === profile.id);
    });
  }, [leads, nowTick, selectedProjectId, isManager, isSupervisor, profile?.id]);

  const alertSignature = useMemo(() => {
    const ids = scopedDueFollowUps.map((l) => `${l.id}:${l.follow_up_at}`).sort();
    return `${role}:${ids.join("|")}`;
  }, [role, scopedDueFollowUps]);

  useEffect(() => {
    if (!isManager || scopedDueFollowUps.length === 0) return;
    const timer = setTimeout(() => {
      setManagerDismissedSignature(alertSignature);
      setExpanded(false);
    }, managerAutoDismissMs);
    return () => clearTimeout(timer);
  }, [isManager, scopedDueFollowUps.length, alertSignature, managerAutoDismissMs]);

  if (scopedDueFollowUps.length === 0) {
    return null;
  }

  if (isManager && managerDismissedSignature === alertSignature) {
    return null;
  }

  const primaryLead = scopedDueFollowUps[0];
  const count = scopedDueFollowUps.length;
  const primaryOwner = userById[primaryLead.assigned_to];
  const primaryOwnerLabel = primaryOwner
    ? primaryOwner.full_name || primaryOwner.email
    : "Unassigned";
  const primaryCampaignName = projectById[primaryLead.project_id]?.name || "";

  const headingText = isSupervisor
    ? `You have ${count} follow-up(s) due across team & self`
    : isManager
    ? `You have ${count} follow-up(s) due (auto-hides after ${Math.round(
        managerAutoDismissMs / 1000
      )}s)`
    : `You have ${count} follow-up(s) due`;

  return (
    <div
      style={{
        padding: "12px 16px",
        borderRadius: 10,
        border: "1px solid #fcd34d",
        background: "#fffbeb",
        color: "#78350f",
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
        <div style={{ display: "grid", gap: 3, fontSize: 13 }}>
          <div style={{ fontWeight: 700, color: "#92400e" }}>{headingText}</div>
          <div>
            Spotlight: <strong>{primaryLead.name || primaryLead.phone}</strong> · Scheduled:{" "}
            <strong>{new Date(primaryLead.follow_up_at).toLocaleString()}</strong>
            {(isSupervisor || isManager) && (
              <span>
                {" "}
                · Handler: <strong>{primaryOwnerLabel}</strong>
              </span>
            )}
            {primaryCampaignName && <span> · Campaign: {primaryCampaignName}</span>}
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border: "1px solid #d97706",
              background: "#ffffff",
              color: "#92400e",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {expanded ? "Hide Follow-Up List ▲" : `View All (${count}) ▼`}
          </button>

          {typeof onOpenFollowUpLead === "function" && (
            <button
              type="button"
              onClick={() => onOpenFollowUpLead(primaryLead)}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Open Follow-Up
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div
          style={{
            borderTop: "1px solid #fde68a",
            paddingTop: 10,
            display: "grid",
            gap: 6,
            fontSize: 12.5,
          }}
        >
          {scopedDueFollowUps.map((item) => {
            const owner = userById[item.assigned_to];
            const ownerName = owner ? owner.full_name || owner.email : "Unassigned";
            return (
              <div
                key={item.id}
                style={{
                  padding: "8px 12px",
                  borderRadius: 7,
                  background: "#ffffff",
                  border: "1px solid #fde68a",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <div>
                  <strong>{item.name || item.phone}</strong> ({item.phone || "—"}) · Due:{" "}
                  <strong>{new Date(item.follow_up_at).toLocaleString()}</strong>
                  {(isSupervisor || isManager) && (
                    <span style={{ color: "#475569" }}> · Handler: {ownerName}</span>
                  )}
                </div>

                {typeof onOpenFollowUpLead === "function" && (
                  <button
                    type="button"
                    onClick={() => onOpenFollowUpLead(item)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      border: "1px solid #047857",
                      background: "#059669",
                      color: "#ffffff",
                      fontWeight: 700,
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    Complete Follow-Up
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
