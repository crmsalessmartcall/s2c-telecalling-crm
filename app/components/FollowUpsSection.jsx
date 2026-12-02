"use client";

import { useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { canRoleMakeCalls, isTenantAdminRole } from "@/lib/hierarchy";

function maskPhone(phone) {
  const raw = String(phone || "");
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function toLocalDateTimeInputValue(dateVal) {
  if (!dateVal) return "";
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function getTimingBadge(followUpAt, nowMs = Date.now()) {
  const ms = new Date(followUpAt).getTime();
  if (Number.isNaN(ms)) {
    return { label: "Scheduled", bg: "#f1f5f9", color: "#334155", border: "#cbd5e1" };
  }
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const endOfToday = startOfToday + 24 * 60 * 60 * 1000;

  if (ms < nowMs) {
    return { label: "Overdue", bg: "#fef2f2", color: "#b91c1c", border: "#fecaca" };
  }
  if (ms >= startOfToday && ms < endOfToday) {
    return { label: "Due Today", bg: "#fffbeb", color: "#92400e", border: "#fde68a" };
  }
  return { label: "Upcoming", bg: "#f0fdf4", color: "#166534", border: "#bbf7d0" };
}

export default function FollowUpsSection({
  session,
  profile,
  selectedTenantScope,
  activeProjects = [],
  teamUsers = [],
  leads = [],
  dispositions = [],
  forms = [],
  callFields = [],
  onReload,
  onNotify,
  onDialLead,
}) {
  const isTenantAdmin = isTenantAdminRole(profile?.role);
  const canCall = useMemo(() => canRoleMakeCalls(profile?.role), [profile?.role]);

  const [projectFilter, setProjectFilter] = useState("");
  const [timingFilter, setTimingFilter] = useState("all");
  const [dispositionFilter, setDispositionFilter] = useState("all");
  const [search, setSearch] = useState("");

  const [hideComments, setHideComments] = useState(false);
  const [hiddenLeadIds, setHiddenLeadIds] = useState(() => new Set());
  const [showHiddenLeads, setShowHiddenLeads] = useState(false);

  const [activeCallLeadId, setActiveCallLeadId] = useState(null);
  const [callDisposition, setCallDisposition] = useState("");
  const [callSubDisposition, setCallSubDisposition] = useState("");
  const [callNotes, setCallNotes] = useState("");
  const [nextFollowUpAt, setNextFollowUpAt] = useState("");
  const [formResponses, setFormResponses] = useState({});
  const [savingId, setSavingId] = useState(null);

  const [editingLeadId, setEditingLeadId] = useState(null);
  const [editName, setEditName] = useState("");
  const [editDisposition, setEditDisposition] = useState("");
  const [editFollowUpAt, setEditFollowUpAt] = useState("");
  const [editNotes, setEditNotes] = useState("");

  const userById = useMemo(() => {
    const map = {};
    for (const u of teamUsers || []) {
      map[u.id] = u;
    }
    return map;
  }, [teamUsers]);

  const projectById = useMemo(() => {
    const map = {};
    for (const p of activeProjects || []) {
      map[p.id] = p;
    }
    return map;
  }, [activeProjects]);

  const projectNameById = useMemo(() => {
    const map = {};
    for (const p of activeProjects || []) {
      map[p.id] = p.name;
    }
    return map;
  }, [activeProjects]);

  const baseFollowUps = useMemo(() => {
    return (leads || []).filter((l) => {
      if (!l?.follow_up_at) return false;
      const st = String(l.status || "").toLowerCase();
      return !["closed", "completed", "converted", "won", "lost"].includes(st);
    });
  }, [leads]);

  const timingCounts = useMemo(() => {
    const now = new Date();
    const nowMs = now.getTime();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const endOfToday = startOfToday + 24 * 60 * 60 * 1000;

    let overdue = 0;
    let today = 0;
    let upcoming = 0;

    for (const l of baseFollowUps) {
      if (projectFilter && l.project_id !== projectFilter) continue;
      if (!showHiddenLeads && hiddenLeadIds.has(l.id)) continue;
      const fuMs = new Date(l.follow_up_at).getTime();
      if (Number.isNaN(fuMs)) continue;
      if (fuMs < nowMs) overdue += 1;
      if (fuMs >= startOfToday && fuMs < endOfToday) today += 1;
      if (fuMs >= nowMs) upcoming += 1;
    }

    return { overdue, today, upcoming };
  }, [baseFollowUps, projectFilter, hiddenLeadIds, showHiddenLeads]);

  const scheduledFollowUps = useMemo(() => {
    const now = new Date();
    const nowMs = now.getTime();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const endOfToday = startOfToday + 24 * 60 * 60 * 1000;

    return baseFollowUps
      .filter((l) => {
        if (!showHiddenLeads && hiddenLeadIds.has(l.id)) return false;
        if (projectFilter && l.project_id !== projectFilter) return false;

        if (dispositionFilter !== "all") {
          if (dispositionFilter === "__none__" && l.disposition) return false;
          if (dispositionFilter !== "__none__" && (l.disposition || "") !== dispositionFilter) {
            return false;
          }
        }

        const fuMs = new Date(l.follow_up_at).getTime();
        if (!Number.isNaN(fuMs)) {
          if (timingFilter === "overdue" && fuMs >= nowMs) return false;
          if (timingFilter === "today" && (fuMs < startOfToday || fuMs >= endOfToday)) return false;
          if (timingFilter === "upcoming" && fuMs < nowMs) return false;
        }

        if (search.trim()) {
          const q = search.trim().toLowerCase();
          const assignee = userById[l.assigned_to];
          const assigneeUid = String(assignee?.user_id || "").toLowerCase();
          const assigneeName = String(assignee?.full_name || assignee?.email || "").toLowerCase();
          const hit =
            String(l.name || "").toLowerCase().includes(q) ||
            String(l.phone || "").toLowerCase().includes(q) ||
            String(l.email || "").toLowerCase().includes(q) ||
            String(l.disposition || "").toLowerCase().includes(q) ||
            (!hideComments && String(l.notes || "").toLowerCase().includes(q)) ||
            assigneeUid.includes(q) ||
            assigneeName.includes(q);
          if (!hit) return false;
        }

        return true;
      })
      .sort((a, b) => new Date(a.follow_up_at).getTime() - new Date(b.follow_up_at).getTime());
  }, [
    baseFollowUps,
    showHiddenLeads,
    hiddenLeadIds,
    projectFilter,
    dispositionFilter,
    timingFilter,
    search,
    userById,
    hideComments,
  ]);

  const activeCallLead = useMemo(() => {
    if (!activeCallLeadId || !canCall) return null;
    return (leads || []).find((l) => String(l.id) === String(activeCallLeadId)) || null;
  }, [leads, activeCallLeadId, canCall]);

  const editingLead = useMemo(() => {
    if (!editingLeadId) return null;
    return (leads || []).find((l) => String(l.id) === String(editingLeadId)) || null;
  }, [leads, editingLeadId]);

  const campaignDispositions = useMemo(() => {
    const targetLead = activeCallLead || editingLead;
    if (!targetLead) return dispositions || [];
    const pid = targetLead.project_id || targetLead.campaign_id;
    const scoped = (dispositions || []).filter(
      (d) => !d.project_id || String(d.project_id) === String(pid)
    );
    return scoped.length > 0 ? scoped : dispositions || [];
  }, [activeCallLead, editingLead, dispositions]);

  const selectedDispositionObj = useMemo(() => {
    return (
      campaignDispositions.find(
        (d) => String(d.name || "").toLowerCase() === String(callDisposition || "").toLowerCase()
      ) || null
    );
  }, [campaignDispositions, callDisposition]);

  const matchedForms = useMemo(() => {
    if (!activeCallLead) return [];
    const pid = activeCallLead.project_id || activeCallLead.campaign_id;
    const scoped = (forms || []).filter(
      (fm) => !fm.project_id || String(fm.project_id) === String(pid)
    );
    if (!callDisposition) return scoped;
    const byDisp = scoped.filter(
      (fm) =>
        Array.isArray(fm.linked_dispositions) &&
        fm.linked_dispositions.some(
          (dName) => String(dName).toLowerCase() === String(callDisposition).toLowerCase()
        )
    );
    return byDisp.length > 0 ? byDisp : scoped;
  }, [activeCallLead, forms, callDisposition]);

  const extraCampaignFields = useMemo(() => {
    if (!activeCallLead) return [];
    const pid = activeCallLead.project_id || activeCallLead.campaign_id;
    return (callFields || []).filter(
      (f) => f && (!f.project_id || String(f.project_id) === String(pid))
    );
  }, [activeCallLead, callFields]);

  function openSinglePageCallView(lead) {
    if (!lead || !canCall || isTenantAdmin) return;
    setEditingLeadId(null);
    setActiveCallLeadId(lead.id);
    setCallDisposition(lead.disposition || "");
    setCallSubDisposition(lead.sub_disposition || lead.secondary_disposition || "");
    setCallNotes(lead.notes || "");
    setNextFollowUpAt("");
    const existingCustom =
      lead.custom_fields && typeof lead.custom_fields === "object" ? lead.custom_fields : {};
    setFormResponses(existingCustom);
    onDialLead?.(lead);
  }

  function closeSinglePageCallView() {
    setActiveCallLeadId(null);
    setCallDisposition("");
    setCallSubDisposition("");
    setCallNotes("");
    setNextFollowUpAt("");
    setFormResponses({});
  }

  function openEditFollowUpView(lead) {
    if (!lead) return;
    setActiveCallLeadId(null);
    setEditingLeadId(lead.id);
    setEditName(lead.name || "");
    setEditDisposition(lead.disposition || "");
    setEditFollowUpAt(toLocalDateTimeInputValue(lead.follow_up_at));
    setEditNotes(lead.notes || "");
  }

  function closeEditFollowUpView() {
    setEditingLeadId(null);
    setEditName("");
    setEditDisposition("");
    setEditFollowUpAt("");
    setEditNotes("");
  }

  async function handleSaveFollowUpEdit(e) {
    e.preventDefault();
    if (!editingLead?.id) return;
    setSavingId(editingLead.id);
    try {
      const payload = {
        lead_id: editingLead.id,
        id: editingLead.id,
        name: editName.trim() || editingLead.name,
        disposition: editDisposition || null,
        notes: editNotes,
        follow_up_at: editFollowUpAt
          ? new Date(editFollowUpAt).toISOString()
          : null,
        status: editFollowUpAt ? "follow_up" : editingLead.status || "contacted",
        tenant_id:
          profile?.role === "super_admin" ? selectedTenantScope || undefined : undefined,
      };

      if (session?.access_token) {
        const res = await safeJsonFetch("/api/leads", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to update follow-up.");
          return;
        }
      }

      onNotify?.(`Updated follow-up for ${payload.name || editingLead.phone}.`);
      await onReload?.();
      closeEditFollowUpView();
    } finally {
      setSavingId(null);
    }
  }

  function toggleHideLead(leadId) {
    if (!leadId) return;
    setHiddenLeadIds((prev) => {
      const next = new Set(prev);
      if (next.has(leadId)) next.delete(leadId);
      else next.add(leadId);
      return next;
    });
  }

  async function handleSaveCallDiscussion(lead, { markCompleted = false } = {}) {
    if (!lead?.id || !canCall) return;
    setSavingId(lead.id);
    try {
      const hasFollowUpDate = Boolean(nextFollowUpAt);
      const nextStatus = markCompleted
        ? "completed"
        : hasFollowUpDate
        ? "follow_up"
        : callDisposition
        ? "contacted"
        : lead.status || "follow_up";

      const payload = {
        lead_id: lead.id,
        id: lead.id,
        status: nextStatus,
        disposition: callDisposition || lead.disposition || null,
        sub_disposition: callSubDisposition || null,
        notes: callNotes,
        custom_fields: formResponses,
        follow_up_at: markCompleted
          ? null
          : hasFollowUpDate
          ? new Date(nextFollowUpAt).toISOString()
          : lead.follow_up_at,
        last_called_at: new Date().toISOString(),
        tenant_id: profile?.role === "super_admin" ? selectedTenantScope || undefined : undefined,
      };

      if (session?.access_token) {
        const res = await safeJsonFetch("/api/leads", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to save call update.");
          return;
        }
      }

      onNotify?.(
        markCompleted
          ? `Completed follow-up and saved call notes for ${lead.name || lead.phone}.`
          : `Saved call discussion and update for ${lead.name || lead.phone}.`
      );
      await onReload?.();
      closeSinglePageCallView();
    } finally {
      setSavingId(null);
    }
  }

  async function handleCompleteFollowUp(lead) {
    if (!lead?.id) return;
    setSavingId(lead.id);
    try {
      if (session?.access_token) {
        const res = await safeJsonFetch("/api/leads", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            lead_id: lead.id,
            id: lead.id,
            status: "completed",
            follow_up_at: null,
            tenant_id: profile?.role === "super_admin" ? selectedTenantScope || undefined : undefined,
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to mark follow-up completed.");
          return;
        }
      }

      onNotify?.(`Marked follow-up completed for ${lead.name || lead.phone}.`);
      await onReload?.();
    } finally {
      setSavingId(null);
    }
  }

  if (editingLead) {
    const hidePhone = Boolean(projectById[editingLead.project_id]?.hide_phone_numbers);
    return (
      <section style={{ display: "grid", gap: 14 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
            paddingBottom: 10,
            borderBottom: "1px solid #e2e8f0",
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#0f172a" }}>
              Edit Follow-Up — {editingLead.name || (hidePhone ? maskPhone(editingLead.phone) : editingLead.phone)}
            </h3>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              Campaign: <strong>{projectNameById[editingLead.project_id] || "—"}</strong> · Phone:{" "}
              <strong>{hidePhone ? maskPhone(editingLead.phone) : editingLead.phone || "—"}</strong>
            </div>
          </div>

          <button
            type="button"
            onClick={closeEditFollowUpView}
            style={{
              padding: "7px 12px",
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#0f172a",
              fontWeight: 600,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            ← Back to Follow-Ups
          </button>
        </div>

        <form
          onSubmit={handleSaveFollowUpEdit}
          style={{
            padding: 16,
            borderRadius: 10,
            border: "1px solid #e2e8f0",
            background: "#ffffff",
            display: "grid",
            gap: 12,
          }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
              gap: 12,
            }}
          >
            <label style={{ display: "grid", gap: 4, fontSize: 12.5, fontWeight: 600, color: "#334155" }}>
              <span>Lead Name</span>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12.5, fontWeight: 600, color: "#334155" }}>
              <span>Disposition</span>
              <select
                value={editDisposition}
                onChange={(e) => setEditDisposition(e.target.value)}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 13,
                }}
              >
                <option value="">No Disposition</option>
                {campaignDispositions.map((d) => (
                  <option key={d.id || d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12.5, fontWeight: 600, color: "#334155" }}>
              <span>Follow-Up Date &amp; Time</span>
              <input
                type="datetime-local"
                value={editFollowUpAt}
                onChange={(e) => setEditFollowUpAt(e.target.value)}
                style={{
                  padding: "7px 10px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                }}
              />
            </label>
          </div>

          <label style={{ display: "grid", gap: 4, fontSize: 12.5, fontWeight: 600, color: "#334155" }}>
            <span>Notes / Comment</span>
            <textarea
              rows={3}
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                fontSize: 13,
                fontFamily: "inherit",
              }}
            />
          </label>

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={closeEditFollowUpView}
              style={{
                padding: "8px 14px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                color: "#334155",
                fontWeight: 600,
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingId === editingLead.id}
              style={{
                padding: "8px 16px",
                borderRadius: 8,
                border: "1px solid #047857",
                background: "#059669",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              {savingId === editingLead.id ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </form>
      </section>
    );
  }

  if (activeCallLead && canCall) {
    const hidePhone = Boolean(projectById[activeCallLead.project_id]?.hide_phone_numbers);
    const isLeadHidden = hiddenLeadIds.has(activeCallLead.id);
    const assignee = userById[activeCallLead.assigned_to];
    const secondaryOpts = Array.isArray(selectedDispositionObj?.secondary_options)
      ? selectedDispositionObj.secondary_options
      : [];

    const dynamicFields = [];
    const seenKeys = new Set();
    for (const fm of matchedForms) {
      for (const ff of fm.fields || []) {
        const k = ff.key || ff.label;
        if (!k || seenKeys.has(k)) continue;
        seenKeys.add(k);
        dynamicFields.push(ff);
      }
    }
    for (const cf of extraCampaignFields) {
      const k = cf.field_key || cf.key || cf.label;
      if (!k || seenKeys.has(k)) continue;
      seenKeys.add(k);
      dynamicFields.push({
        key: k,
        label: cf.label || k,
        field_type: cf.field_type || "text",
        options: cf.options || [],
      });
    }

    return (
      <section style={{ display: "grid", gap: 16 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
            paddingBottom: 12,
            borderBottom: "1px solid #e2e8f0",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={closeSinglePageCallView}
              style={{
                padding: "7px 12px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                color: "#0f172a",
                fontWeight: 600,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              ← Back to Follow-Ups
            </button>
            <div>
              <h3 style={{ margin: 0, fontSize: 19, fontWeight: 700, color: "#0f172a" }}>
                Call Workspace — {activeCallLead.name || "Unnamed Prospect"}
              </h3>
              <div style={{ fontSize: 12, color: "#64748b" }}>
                Campaign: <strong>{projectNameById[activeCallLead.project_id] || "—"}</strong> ·
                Scheduled Follow-Up:{" "}
                <strong>{new Date(activeCallLead.follow_up_at).toLocaleString()}</strong>
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              onClick={() => setHideComments((prev) => !prev)}
              style={{
                padding: "7px 12px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                background: hideComments ? "#fef3c7" : "#ffffff",
                color: "#0f172a",
                fontWeight: 600,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {hideComments ? "Show Comment" : "Hide Comment"}
            </button>

            <button
              type="button"
              onClick={() => toggleHideLead(activeCallLead.id)}
              style={{
                padding: "7px 12px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                background: isLeadHidden ? "#e0f2fe" : "#ffffff",
                color: "#0f172a",
                fontWeight: 600,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {isLeadHidden ? "Unhide Prospect" : "Hide Prospect"}
            </button>
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
            gap: 14,
          }}
        >
          <div
            style={{
              padding: 16,
              borderRadius: 10,
              border: "1px solid #e2e8f0",
              background: "#ffffff",
              display: "grid",
              gap: 10,
              alignContent: "start",
            }}
          >
            <strong style={{ fontSize: 14, color: "#0f172a" }}>Prospect &amp; Call Summary</strong>

            <div style={{ fontSize: 13, display: "grid", gap: 6, color: "#334155" }}>
              <div>
                <span style={{ color: "#64748b" }}>Phone: </span>
                <strong style={{ fontSize: 14, color: "#0f172a" }}>
                  {hidePhone ? maskPhone(activeCallLead.phone) : activeCallLead.phone || "—"}
                </strong>
              </div>
              {activeCallLead.email && (
                <div>
                  <span style={{ color: "#64748b" }}>Email: </span>
                  <span>{activeCallLead.email}</span>
                </div>
              )}
              <div>
                <span style={{ color: "#64748b" }}>Assigned Agent: </span>
                <span>
                  {assignee ? assignee.full_name || assignee.email || assignee.user_id : "Unassigned"}
                </span>
              </div>
              <div>
                <span style={{ color: "#64748b" }}>Current Disposition: </span>
                <strong>{activeCallLead.disposition || "No Disposition"}</strong>
              </div>
            </div>

            {!hideComments ? (
              <div
                style={{
                  padding: 10,
                  borderRadius: 8,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  fontSize: 12.5,
                  color: "#334155",
                }}
              >
                <div style={{ fontSize: 11, fontWeight: 700, color: "#64748b", marginBottom: 4 }}>
                  Previous Discussion / Notes
                </div>
                {activeCallLead.notes ? (
                  <div style={{ whiteSpace: "pre-wrap" }}>{activeCallLead.notes}</div>
                ) : (
                  <span style={{ color: "#94a3b8" }}>No previous notes recorded.</span>
                )}
              </div>
            ) : (
              <div
                style={{
                  padding: 10,
                  borderRadius: 8,
                  background: "#fffbeb",
                  border: "1px dashed #fcd34d",
                  fontSize: 12,
                  color: "#92400e",
                }}
              >
                Comment / notes hidden by agent preference.
              </div>
            )}
          </div>

          <div
            style={{
              padding: 16,
              borderRadius: 10,
              border: "1px solid #e2e8f0",
              background: "#ffffff",
              display: "grid",
              gap: 12,
              gridColumn: "span 1",
            }}
          >
            <strong style={{ fontSize: 14, color: "#0f172a" }}>
              Capture Call Outcome &amp; Relevant Discussion
            </strong>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                <span>Disposition</span>
                <select
                  value={callDisposition}
                  onChange={(e) => {
                    setCallDisposition(e.target.value);
                    setCallSubDisposition("");
                  }}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 13,
                  }}
                >
                  <option value="">Select disposition...</option>
                  {campaignDispositions.map((d) => (
                    <option key={d.id || d.name} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>

              {secondaryOpts.length > 0 && (
                <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  <span>Sub-Disposition</span>
                  <select
                    value={callSubDisposition}
                    onChange={(e) => setCallSubDisposition(e.target.value)}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 8,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      fontSize: 13,
                    }}
                  >
                    <option value="">Select option...</option>
                    {secondaryOpts.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                <span>Next Follow-Up (Optional)</span>
                <input
                  type="datetime-local"
                  value={nextFollowUpAt}
                  onChange={(e) => setNextFollowUpAt(e.target.value)}
                  style={{
                    padding: "7px 10px",
                    borderRadius: 8,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 13,
                  }}
                />
              </label>
            </div>

            {dynamicFields.length > 0 && (
              <div
                style={{
                  padding: 12,
                  borderRadius: 8,
                  border: "1px solid #e2e8f0",
                  background: "#f8fafc",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                  gap: 10,
                }}
              >
                {dynamicFields.map((ff) => {
                  const fieldKey = ff.key || ff.label;
                  const val = formResponses[fieldKey] ?? "";
                  const opts = Array.isArray(ff.options) ? ff.options : [];
                  return (
                    <label
                      key={fieldKey}
                      style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#334155" }}
                    >
                      <span>{ff.label || fieldKey}</span>
                      {ff.field_type === "select" && opts.length > 0 ? (
                        <select
                          value={val}
                          onChange={(e) =>
                            setFormResponses((prev) => ({ ...prev, [fieldKey]: e.target.value }))
                          }
                          style={{
                            padding: "7px 9px",
                            borderRadius: 7,
                            border: "1px solid #cbd5e1",
                            background: "#ffffff",
                            fontSize: 12.5,
                          }}
                        >
                          <option value="">Select...</option>
                          {opts.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={ff.field_type === "number" ? "number" : ff.field_type === "date" ? "date" : "text"}
                          value={val}
                          onChange={(e) =>
                            setFormResponses((prev) => ({ ...prev, [fieldKey]: e.target.value }))
                          }
                          style={{
                            padding: "7px 9px",
                            borderRadius: 7,
                            border: "1px solid #cbd5e1",
                            background: "#ffffff",
                            fontSize: 12.5,
                          }}
                        />
                      )}
                    </label>
                  );
                })}
              </div>
            )}

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "#334155" }}>
              <span>Discussion / Call Notes</span>
              <textarea
                rows={4}
                placeholder="Write relevant call discussion, objection, commitment, or next steps..."
                value={callNotes}
                onChange={(e) => setCallNotes(e.target.value)}
                style={{
                  padding: "9px 11px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                  fontFamily: "inherit",
                  resize: "vertical",
                }}
              />
            </label>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
              <button
                type="button"
                disabled={savingId === activeCallLead.id}
                onClick={() => handleSaveCallDiscussion(activeCallLead, { markCompleted: false })}
                style={{
                  padding: "8px 14px",
                  borderRadius: 8,
                  border: "1px solid #047857",
                  background: "#059669",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                {savingId === activeCallLead.id ? "Saving..." : "Save Call & Discussion"}
              </button>

              <button
                type="button"
                disabled={savingId === activeCallLead.id}
                onClick={() => handleSaveCallDiscussion(activeCallLead, { markCompleted: true })}
                style={{
                  padding: "8px 14px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  color: "#0f172a",
                  fontWeight: 600,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                Save &amp; Mark Completed
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section style={{ display: "grid", gap: 14 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#0f172a" }}>
            Scheduled Follow-Ups ({scheduledFollowUps.length})
          </h3>
          <button
            type="button"
            onClick={() => setHideComments((prev) => !prev)}
            style={{
              padding: "5px 11px",
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              background: hideComments ? "#fef3c7" : "#ffffff",
              color: "#0f172a",
              fontWeight: 600,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {hideComments ? "Show Comment" : "Hide Comment"}
          </button>
          {hiddenLeadIds.size > 0 && (
            <button
              type="button"
              onClick={() => setShowHiddenLeads((prev) => !prev)}
              style={{
                padding: "5px 11px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                background: showHiddenLeads ? "#e0f2fe" : "#ffffff",
                color: "#0f172a",
                fontWeight: 600,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {showHiddenLeads
                ? `Hide Hidden (${hiddenLeadIds.size})`
                : `Show Hidden (${hiddenLeadIds.size})`}
            </button>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => setTimingFilter(timingFilter === "overdue" ? "all" : "overdue")}
            style={{
              padding: "5px 12px",
              borderRadius: 999,
              border: timingFilter === "overdue" ? "2px solid #991b1b" : "1px solid #fca5a5",
              background: "#fef2f2",
              color: "#991b1b",
              fontSize: 12,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Overdue: {timingCounts.overdue}
          </button>
          <button
            type="button"
            onClick={() => setTimingFilter(timingFilter === "today" ? "all" : "today")}
            style={{
              padding: "5px 12px",
              borderRadius: 999,
              border: timingFilter === "today" ? "2px solid #92400e" : "1px solid #fcd34d",
              background: "#fffbeb",
              color: "#92400e",
              fontSize: 12,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Due Today: {timingCounts.today}
          </button>
          <button
            type="button"
            onClick={() => setTimingFilter(timingFilter === "upcoming" ? "all" : "upcoming")}
            style={{
              padding: "5px 12px",
              borderRadius: 999,
              border: timingFilter === "upcoming" ? "2px solid #166534" : "1px solid #86efac",
              background: "#f0fdf4",
              color: "#166534",
              fontSize: 12,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Upcoming: {timingCounts.upcoming}
          </button>
        </div>
      </div>

      <div
        style={{
          padding: 12,
          border: "1px solid #e2e8f0",
          borderRadius: 10,
          background: "#f8fafc",
          display: "flex",
          gap: 8,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          style={{
            padding: "7px 10px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12.5,
          }}
        >
          <option value="">All Active Campaigns</option>
          {(activeProjects || []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <select
          value={timingFilter}
          onChange={(e) => setTimingFilter(e.target.value)}
          style={{
            padding: "7px 10px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12.5,
          }}
        >
          <option value="all">All Follow-Up Times</option>
          <option value="overdue">Overdue</option>
          <option value="today">Due Today</option>
          <option value="upcoming">Upcoming</option>
        </select>

        <select
          value={dispositionFilter}
          onChange={(e) => setDispositionFilter(e.target.value)}
          style={{
            padding: "7px 10px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12.5,
          }}
        >
          <option value="all">All Dispositions</option>
          <option value="__none__">No Disposition</option>
          {(dispositions || []).map((d) => (
            <option key={d.id} value={d.name}>
              {d.name}
            </option>
          ))}
        </select>

        <input
          placeholder="Search name, phone, user ID, notes..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            width: 240,
            padding: "7px 10px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12.5,
          }}
        />

        {(projectFilter || timingFilter !== "all" || dispositionFilter !== "all" || search) && (
          <button
            type="button"
            onClick={() => {
              setProjectFilter("");
              setTimingFilter("all");
              setDispositionFilter("all");
              setSearch("");
            }}
            style={{
              padding: "7px 12px",
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Reset
          </button>
        )}
      </div>

      <div
        style={{
          border: "1px solid #e2e8f0",
          borderRadius: 10,
          background: "#ffffff",
          overflowX: "auto",
        }}
      >
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", textAlign: "left" }}>
              <th style={{ padding: "10px 12px" }}>Lead</th>
              <th style={{ padding: "10px 12px" }}>Phone</th>
              <th style={{ padding: "10px 12px" }}>Campaign</th>
              <th style={{ padding: "10px 12px" }}>Assigned User</th>
              <th style={{ padding: "10px 12px" }}>Disposition</th>
              <th style={{ padding: "10px 12px" }}>Follow-Up Schedule</th>
              <th style={{ padding: "10px 12px" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {scheduledFollowUps.map((l, idx) => {
              const badge = getTimingBadge(l.follow_up_at);
              const hidePhone = Boolean(projectById[l.project_id]?.hide_phone_numbers);
              const assignee = userById[l.assigned_to];
              const isLeadHidden = hiddenLeadIds.has(l.id);

              return (
                <tr
                  key={l.id}
                  style={{
                    borderBottom: idx < scheduledFollowUps.length - 1 ? "1px solid #f1f5f9" : "none",
                    opacity: isLeadHidden ? 0.65 : 1,
                  }}
                >
                  <td style={{ padding: "10px 12px" }}>
                    <div style={{ fontWeight: 700, color: "#0f172a" }}>{l.name}</div>
                    {l.email && <div style={{ fontSize: 11.5, color: "#64748b" }}>{l.email}</div>}
                    {!hideComments && l.notes && (
                      <div style={{ fontSize: 11.5, color: "#475569", marginTop: 2 }}>{l.notes}</div>
                    )}
                  </td>
                  <td style={{ padding: "10px 12px", whiteSpace: "nowrap" }}>
                    <strong>{hidePhone ? maskPhone(l.phone) : l.phone}</strong>
                  </td>
                  <td style={{ padding: "10px 12px" }}>{projectNameById[l.project_id] || "-"}</td>
                  <td style={{ padding: "10px 12px" }}>
                    {assignee ? (
                      <div>
                        <div>{assignee.full_name || assignee.email}</div>
                        {assignee.user_id && (
                          <code style={{ fontSize: 11, color: "#64748b" }}>{assignee.user_id}</code>
                        )}
                      </div>
                    ) : (
                      <span style={{ color: "#94a3b8" }}>Unassigned</span>
                    )}
                  </td>
                  <td style={{ padding: "10px 12px" }}>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "3px 9px",
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 600,
                        background: "#eff6ff",
                        color: "#1e40af",
                        border: "1px solid #bfdbfe",
                      }}
                    >
                      {l.disposition || "No Disposition"}
                    </span>
                  </td>
                  <td style={{ padding: "10px 12px" }}>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "2px 8px",
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 700,
                        background: badge.bg,
                        color: badge.color,
                        border: `1px solid ${badge.border}`,
                        marginBottom: 3,
                      }}
                    >
                      {badge.label}
                    </span>
                    <div style={{ fontSize: 12, color: "#334155" }}>
                      {new Date(l.follow_up_at).toLocaleString()}
                    </div>
                  </td>
                  <td style={{ padding: "10px 12px" }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      {canCall && !isTenantAdmin && (
                        <button
                          type="button"
                          onClick={() => openSinglePageCallView(l)}
                          style={{
                            fontWeight: 700,
                            padding: "6px 11px",
                            borderRadius: 7,
                            border: "1px solid #15803d",
                            background: "#16a34a",
                            color: "#ffffff",
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          Call
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={savingId === l.id}
                        onClick={() => handleCompleteFollowUp(l)}
                        style={{
                          padding: "6px 10px",
                          borderRadius: 7,
                          border: "1px solid #cbd5e1",
                          background: "#f8fafc",
                          color: "#0f172a",
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        {savingId === l.id ? "Saving..." : "Complete"}
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditFollowUpView(l)}
                        style={{
                          padding: "6px 10px",
                          borderRadius: 7,
                          border: "1px solid #cbd5e1",
                          background: "#ffffff",
                          color: "#0f172a",
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        Edit
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleHideLead(l.id)}
                        style={{
                          padding: "6px 9px",
                          borderRadius: 7,
                          border: "1px solid #cbd5e1",
                          background: "#ffffff",
                          color: "#475569",
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        {isLeadHidden ? "Unhide" : "Hide"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}

            {scheduledFollowUps.length === 0 && (
              <tr>
                <td colSpan={7} style={{ padding: 20, textAlign: "center", color: "#64748b" }}>
                  No follow-ups match the selected filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
