"use client";

import { useEffect, useMemo, useRef, useState } from "react";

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

function maskPhone(phone) {
  const raw = String(phone || "");
  if (!raw) return "No number";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function playAlertBeep() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

export default function FollowUpAlertsBanner({
  profile,
  leads = [],
  teamUsers = [],
  activeProjects = [],
  selectedProjectId = "",
  onOpenFollowUpLead,
}) {
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [expanded, setExpanded] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const lastAlertKeyRef = useRef("");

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
    return (leads || [])
      .filter((lead) => {
        if (!isDueFollowUpLead(lead, nowTick)) return false;
        if (selectedProjectId && lead.project_id && lead.project_id !== selectedProjectId) {
          return false;
        }

        if (isManager || isSupervisor) {
          return true;
        }

        // Agent: strictly only follow-ups assigned to the current user
        return Boolean(profile?.id && lead.assigned_to === profile.id);
      })
      .sort((a, b) => new Date(a.follow_up_at).getTime() - new Date(b.follow_up_at).getTime());
  }, [leads, nowTick, selectedProjectId, isManager, isSupervisor, profile?.id]);

  const alertSignature = useMemo(() => {
    const items = scopedDueFollowUps.map((l) => `${l.id}:${l.follow_up_at}`);
    return `${role}:${items.join("|")}`;
  }, [role, scopedDueFollowUps]);

  useEffect(() => {
    if (scopedDueFollowUps.length === 0) {
      lastAlertKeyRef.current = "";
      return;
    }
    if (soundEnabled && alertSignature && lastAlertKeyRef.current !== alertSignature) {
      lastAlertKeyRef.current = alertSignature;
      playAlertBeep();
    }
  }, [scopedDueFollowUps.length, alertSignature, soundEnabled]);

  if (scopedDueFollowUps.length === 0) {
    return null;
  }

  const primaryLead = scopedDueFollowUps[0];
  const count = scopedDueFollowUps.length;
  const primaryProject = projectById[primaryLead.project_id];
  const primaryHidePhone = Boolean(primaryProject?.hide_phone_numbers);
  const primaryDisplayNumber = primaryLead.phone
    ? primaryHidePhone
      ? maskPhone(primaryLead.phone)
      : primaryLead.phone
    : "No number";
  const primaryOwner = userById[primaryLead.assigned_to];
  const primaryOwnerLabel = primaryOwner
    ? primaryOwner.full_name || primaryOwner.email
    : "Unassigned";
  const primaryCampaignName = primaryProject?.name || "";

  const headingText = isSupervisor
    ? `Follow-Up Alert #1 of ${count} due across team & self`
    : isManager
    ? `Follow-Up Alert #1 of ${count} due (Active across all pages)`
    : `Follow-Up Alert #1 of ${count} due`;

  const numberMessage = `Number Alert: Call ${primaryLead.name || "Prospect"} on ${primaryDisplayNumber}`;

  return (
    <div
      role="alert"
      aria-live="polite"
      style={{
        padding: "12px 16px",
        borderRadius: 10,
        border: "1px solid #f59e0b",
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
        <div style={{ display: "grid", gap: 4, fontSize: 13 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span
              style={{
                padding: "2px 8px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 800,
                background: "#dc2626",
                color: "#ffffff",
              }}
            >
              {count} DUE
            </span>
            <span style={{ fontWeight: 700, color: "#92400e" }}>{headingText}</span>
          </div>

          <div style={{ fontWeight: 600, color: "#0f172a" }}>
            {numberMessage}{" "}
            <span style={{ fontWeight: 400, color: "#78350f" }}>
              · Scheduled: <strong>{new Date(primaryLead.follow_up_at).toLocaleString()}</strong>
              {(isSupervisor || isManager) && (
                <span>
                  {" "}
                  · Handler: <strong>{primaryOwnerLabel}</strong>
                </span>
              )}
              {primaryCampaignName && <span> · Campaign: {primaryCampaignName}</span>}
            </span>
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => setSoundEnabled((prev) => !prev)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #d97706",
              background: soundEnabled ? "#fef3c7" : "#ffffff",
              color: "#92400e",
              fontWeight: 700,
              fontSize: 11.5,
              cursor: "pointer",
            }}
          >
            {soundEnabled ? "🔔 Sound On" : "🔕 Sound Off"}
          </button>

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
          {scopedDueFollowUps.map((item, idx) => {
            const owner = userById[item.assigned_to];
            const ownerName = owner ? owner.full_name || owner.email : "Unassigned";
            const hidePhone = Boolean(projectById[item.project_id]?.hide_phone_numbers);
            const displayNumber = item.phone
              ? hidePhone
                ? maskPhone(item.phone)
                : item.phone
              : "No number";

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
                  <strong>
                    #{idx + 1} · {item.name || item.phone}
                  </strong>{" "}
                  — Number Message: <strong>{displayNumber}</strong> · Due:{" "}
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
                    Open Follow-Up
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
