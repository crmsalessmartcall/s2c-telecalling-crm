"use client";

import { isClosedStatusLike } from "@/lib/dispositionConfig";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canRoleSeeFollowUpAlerts } from "@/lib/hierarchy";

function getCustomFields(lead) {
  return lead?.custom_fields && typeof lead.custom_fields === "object"
    ? lead.custom_fields
    : {};
}

function getSecondaryDisposition(lead) {
  const cf = getCustomFields(lead);
  return (
    lead?.secondary_disposition ||
    lead?.sub_disposition ||
    cf?.secondary_disposition ||
    cf?.sub_disposition ||
    ""
  );
}

function getFollowUpTimestampMs(lead) {
  const raw = lead?.follow_up_at || lead?.followUpAt || "";
  if (!raw) return null;
  const ms = new Date(raw).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function getLeadKey(lead) {
  const fuMs = getFollowUpTimestampMs(lead);
  return `${lead?.id || ""}:${fuMs || ""}`;
}

export default function FollowUpAlertsBanner({
  profile,
  leads = [],
  teamUsers = [],
  activeProjects = [],
  selectedProjectId = "",
  onOpenFollowUpLead,
}) {
  const isAgent = profile?.role === "agent";
  const canShowAlerts = useMemo(
    () => canRoleSeeFollowUpAlerts(profile?.role),
    [profile?.role]
  );

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [dismissedKeys, setDismissedKeys] = useState([]);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const audioCtxRef = useRef(null);
  const lastAlertedDueIdsRef = useRef(new Set());

  useEffect(() => {
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  const projectById = useMemo(() => {
    const map = {};
    for (const p of activeProjects || []) {
      map[p.id] = p;
    }
    return map;
  }, [activeProjects]);

  const userById = useMemo(() => {
    const map = {};
    for (const u of teamUsers || []) {
      map[u.id] = u;
    }
    return map;
  }, [teamUsers]);

  const playReminderSound = useCallback(() => {
    if (!soundEnabled || !canShowAlerts || typeof window === "undefined") return;
    try {
      const AudioContextClass =
        window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;

      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioContextClass();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }

      const now = ctx.currentTime;
      const notes = [880, 1174.66];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);

        gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(
          0.12,
          now + idx * 0.14 + 0.02
        );
        gain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + idx * 0.14 + 0.13
        );

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.14);
      });
    } catch {
      // Ignore browser autoplay restrictions until user interacts
    }
  }, [soundEnabled, canShowAlerts]);

  const activeFollowUpLeads = useMemo(() => {
    if (!canShowAlerts) return [];
    const dismissedSet = new Set(dismissedKeys);
    return (leads || [])
      .filter((lead) => {
        if (!lead || lead.is_deleted) return false;
        if (isClosedStatusLike(lead.status) || lead.is_closed) return false;
        if (isAgent && profile?.id && lead.assigned_to !== profile.id) {
          return false;
        }
        if (selectedProjectId && lead.project_id !== selectedProjectId) {
          return false;
        }
        const fuMs = getFollowUpTimestampMs(lead);
        if (!fuMs) return false;
        // Only due / overdue follow-ups are shown; future ones appear when due.
        if (fuMs > nowMs) return false;
        if (dismissedSet.has(getLeadKey(lead))) return false;
        return true;
      })
      .sort((a, b) => {
        const aMs = getFollowUpTimestampMs(a) || Number.POSITIVE_INFINITY;
        const bMs = getFollowUpTimestampMs(b) || Number.POSITIVE_INFINITY;
        return aMs - bMs;
      });
  }, [canShowAlerts, leads, dismissedKeys, isAgent, profile?.id, selectedProjectId, nowMs]);

  const dueNowLeads = useMemo(() => {
    if (!canShowAlerts) return [];
    return activeFollowUpLeads.filter((lead) => {
      const fuMs = getFollowUpTimestampMs(lead);
      return fuMs !== null && fuMs <= nowMs;
    });
  }, [canShowAlerts, activeFollowUpLeads, nowMs]);

  const upcomingLeads = useMemo(() => {
    if (!canShowAlerts) return [];
    return activeFollowUpLeads.filter((lead) => {
      const fuMs = getFollowUpTimestampMs(lead);
      return fuMs !== null && fuMs > nowMs;
    });
  }, [canShowAlerts, activeFollowUpLeads, nowMs]);

  useEffect(() => {
    if (!canShowAlerts) return;
    const currentDueIds = new Set(dueNowLeads.map((l) => getLeadKey(l)));
    let hasBrandNewDue = false;

    for (const key of currentDueIds) {
      if (!lastAlertedDueIdsRef.current.has(key)) {
        hasBrandNewDue = true;
      }
    }

    lastAlertedDueIdsRef.current = currentDueIds;

    if (hasBrandNewDue && soundEnabled) {
      playReminderSound();
    }
  }, [canShowAlerts, dueNowLeads, soundEnabled, playReminderSound]);

  function handleDismissLead(lead) {
    const key = getLeadKey(lead);
    setDismissedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }

  function handleDismissAllDue() {
    const keys = dueNowLeads.map((l) => getLeadKey(l));
    setDismissedKeys((prev) => Array.from(new Set([...prev, ...keys])));
  }

  if (!canShowAlerts) {
    return null;
  }

  if (activeFollowUpLeads.length === 0) {
    return null;
  }

  const hasDue = dueNowLeads.length > 0;

  // Collapsed state: a small icon with the count. Click to see the details.
  if (!drawerOpen) {
    return (
      <div
        style={{
          position: "fixed",
          right: 18,
          bottom: 18,
          zIndex: 1200,
        }}
      >
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label={`${activeFollowUpLeads.length} follow-up reminders due. Click to view`}
          title={`${activeFollowUpLeads.length} follow-up(s) due`}
          style={{
            position: "relative",
            width: 34,
            height: 34,
            borderRadius: 999,
            border: "1px solid #f87171",
            background: "#fef2f2",
            boxShadow: "0 4px 12px rgba(15, 23, 42, 0.18)",
            fontSize: 16,
            lineHeight: 1,
            cursor: "pointer",
          }}
        >
          🔔
          <span
            style={{
              position: "absolute",
              top: -6,
              right: -6,
              minWidth: 18,
              height: 18,
              padding: "0 5px",
              borderRadius: 999,
              background: "#dc2626",
              color: "#ffffff",
              fontSize: 11,
              fontWeight: 700,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {activeFollowUpLeads.length}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Follow-up call reminders"
      style={{
        position: "fixed",
        right: 18,
        bottom: 18,
        zIndex: 1200,
        width: "min(760px, calc(100vw - 36px))",
        maxHeight: "75vh",
        overflowY: "auto",
        boxShadow: "0 12px 32px rgba(15, 23, 42, 0.28)",
        borderRadius: 10,
        border: hasDue ? "1px solid #f87171" : "1px solid #f59e0b",
        background: hasDue ? "#fef2f2" : "#fffbeb",
        color: "#0f172a",
        padding: "10px 14px",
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
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            fontSize: 13,
          }}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "2px 8px",
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 700,
              background: hasDue ? "#dc2626" : "#d97706",
              color: "#ffffff",
            }}
          >
            {hasDue
              ? `${dueNowLeads.length} DUE NOW`
              : `${upcomingLeads.length} UPCOMING`}
          </span>

          <strong>
            {hasDue
              ? `Follow-up call due for ${dueNowLeads
                  .slice(0, 2)
                  .map((l) => l.name || l.phone || "Prospect")
                  .join(", ")}${
                  dueNowLeads.length > 2
                    ? ` +${dueNowLeads.length - 2} more`
                    : ""
                }`
              : `Next follow-up: ${
                  upcomingLeads[0]?.name ||
                  upcomingLeads[0]?.phone ||
                  "Prospect"
                } at ${new Date(
                  getFollowUpTimestampMs(upcomingLeads[0])
                ).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}`}
          </strong>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            flexWrap: "wrap",
          }}
        >
          {hasDue && typeof onOpenFollowUpLead === "function" && (
            <button
              type="button"
              onClick={() => onOpenFollowUpLead(dueNowLeads[0])}
              style={{
                padding: "5px 10px",
                borderRadius: 6,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Open Follow-Up Lead
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (next) {
                setTimeout(() => playReminderSound(), 30);
              }
            }}
            style={{
              padding: "5px 9px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#334155",
              fontWeight: 600,
              fontSize: 11.5,
              cursor: "pointer",
            }}
          >
            {soundEnabled ? "🔔 Sound On" : "🔕 Sound Off"}
          </button>

          <button
            type="button"
            onClick={() => setDrawerOpen((o) => !o)}
            style={{
              padding: "5px 10px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#0f172a",
              fontWeight: 600,
              fontSize: 11.5,
              cursor: "pointer",
            }}
          >
            Minimise
          </button>

          {hasDue && (
            <button
              type="button"
              onClick={handleDismissAllDue}
              style={{
                padding: "5px 9px",
                borderRadius: 6,
                border: "1px solid #fca5a5",
                background: "#ffffff",
                color: "#b91c1c",
                fontWeight: 600,
                fontSize: 11.5,
                cursor: "pointer",
              }}
            >
              Dismiss Due
            </button>
          )}
        </div>
      </div>

      {drawerOpen && (
        <div
          style={{
            borderTop: "1px solid rgba(148, 163, 184, 0.35)",
            paddingTop: 8,
            display: "grid",
            gap: 6,
          }}
        >
          {activeFollowUpLeads.map((lead) => {
            const fuMs = getFollowUpTimestampMs(lead);
            const isDue = fuMs !== null && fuMs <= nowMs;
            const proj = projectById[lead.project_id];
            const handler = userById[lead.assigned_to];
            const secDisp = getSecondaryDisposition(lead);

            return (
              <div
                key={getLeadKey(lead)}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                  padding: "7px 10px",
                  borderRadius: 8,
                  background: "#ffffff",
                  border: isDue ? "1px solid #fecaca" : "1px solid #fde68a",
                  fontSize: 12,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "center",
                    flexWrap: "wrap",
                  }}
                >
                  <span
                    style={{
                      padding: "1px 6px",
                      borderRadius: 5,
                      fontSize: 10.5,
                      fontWeight: 700,
                      background: isDue ? "#fee2e2" : "#fef3c7",
                      color: isDue ? "#991b1b" : "#92400e",
                    }}
                  >
                    {isDue ? "DUE" : "UPCOMING"}
                  </span>
                  <strong>{lead.name || lead.phone || "Unnamed Lead"}</strong>
                  {lead.disposition && (
                    <span style={{ color: "#334155" }}>
                      · {lead.disposition}
                      {secDisp ? ` (${secDisp})` : ""}
                    </span>
                  )}
                  {proj?.name && (
                    <span style={{ color: "#64748b" }}>· {proj.name}</span>
                  )}
                  {!isAgent && handler && (
                    <span style={{ color: "#475569" }}>
                      · {handler.full_name || handler.email}
                    </span>
                  )}
                  <span
                    style={{
                      color: isDue ? "#b91c1c" : "#92400e",
                      fontWeight: 600,
                    }}
                  >
                    · {fuMs ? new Date(fuMs).toLocaleString() : ""}
                  </span>
                </div>

                <div style={{ display: "flex", gap: 6 }}>
                  {typeof onOpenFollowUpLead === "function" && (
                    <button
                      type="button"
                      onClick={() => onOpenFollowUpLead(lead)}
                      style={{
                        padding: "4px 9px",
                        borderRadius: 6,
                        border: "1px solid #15803d",
                        background: "#16a34a",
                        color: "#ffffff",
                        fontWeight: 700,
                        fontSize: 11.5,
                        cursor: "pointer",
                      }}
                    >
                      Open
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDismissLead(lead)}
                    style={{
                      padding: "4px 8px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#f8fafc",
                      color: "#475569",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
