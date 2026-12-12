"use client";

import { useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { STATUS_TYPES } from "@/lib/dispositionConfig";
import { buildAuthHeaders } from "./settingsHelpers";

const inputStyle = {
  padding: "7px 10px",
  borderRadius: 7,
  border: "1px solid #cbd5e1",
  fontSize: 13,
};
const smallBtn = { padding: "4px 9px", borderRadius: 6, cursor: "pointer" };

const TYPE_LABEL = {
  open: "Open",
  follow_up: "Follow-up",
  closed: "Closed",
};

export default function StatusesSection({
  session,
  campaign,
  effectiveCanManage,
  statuses = [],
  usingDefaults = false,
  tableMissing = false,
  onReload,
  onNotify,
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState("open");
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", status_type: "open" });
  const [busy, setBusy] = useState(false);

  async function call(method, body, query = "") {
    return safeJsonFetch(`/api/campaign-statuses${query}`, {
      method,
      headers: buildAuthHeaders(session),
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async function handleAdd(e) {
    e.preventDefault();
    if (!effectiveCanManage || !name.trim() || !campaign?.id || busy) return;
    setBusy(true);
    const res = await call("POST", {
      name: name.trim(),
      status_type: type,
      project_id: campaign.id,
      campaign_id: campaign.id,
    });
    setBusy(false);
    if (!res.ok) {
      onNotify?.(res.data?.error || "Failed to add status.");
      return;
    }
    setName("");
    setType("open");
    onNotify?.(`Added status "${res.data?.status?.name || name.trim()}".`);
    await onReload?.();
  }

  // The built-in list is only a fallback. The first edit/delete turns it into
  // a real, editable list for this campaign.
  async function copyDefaultsIntoCampaign() {
    for (const [idx, s] of statuses.entries()) {
      await call("POST", {
        name: s.name,
        status_type: s.status_type,
        sort_order: idx + 1,
        project_id: campaign.id,
        campaign_id: campaign.id,
      });
    }
    await onReload?.();
  }

  async function handleSave(s) {
    if (!editForm.name.trim() || busy) return;
    setBusy(true);
    const res = await call("PATCH", {
      id: s.id,
      name: editForm.name.trim(),
      status_type: editForm.status_type,
    });
    setBusy(false);
    if (!res.ok) {
      onNotify?.(res.data?.error || "Failed to update status.");
      return;
    }
    setEditingId(null);
    onNotify?.("Status updated.");
    await onReload?.();
  }

  async function handleDelete(s) {
    if (busy) return;
    const ok =
      typeof window === "undefined"
        ? true
        : window.confirm(
            `Delete status "${s.name}"? Leads already on this status keep the name.`
          );
    if (!ok) return;
    setBusy(true);
    const res = await call("DELETE", null, `?id=${encodeURIComponent(s.id)}`);
    setBusy(false);
    if (!res.ok) {
      onNotify?.(res.data?.error || "Failed to delete status.");
      return;
    }
    onNotify?.(`Deleted status "${s.name}".`);
    await onReload?.();
  }

  return (
    <div
      style={{
        padding: 18,
        border: "1px solid #cbd5e1",
        borderRadius: 10,
        background: "#ffffff",
      }}
    >
      <h4 style={{ marginTop: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
        Lead Status ({statuses.length})
      </h4>
      <p style={{ margin: "0 0 12px", fontSize: 12.5, color: "#64748b" }}>
        Create the stages a lead moves through (for example New, Follow Up, Closed
        Won, Closed Lost). Then link each disposition to a status under
        Disposition settings. &quot;Closed&quot; statuses leave the pending-call queue.
      </p>

      {tableMissing && (
        <div
          style={{
            padding: "8px 12px",
            borderRadius: 8,
            background: "#fef2f2",
            border: "1px solid #fecaca",
            color: "#991b1b",
            fontSize: 12.5,
            marginBottom: 12,
          }}
        >
          The statuses table is not created yet. Run
          migrations/001_campaign_statuses_and_disposition_links.sql in Supabase,
          then reload.
        </div>
      )}

      {effectiveCanManage && (
        <form
          onSubmit={handleAdd}
          style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}
        >
          <input
            placeholder="Status name (e.g. Closed Won)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            style={{ ...inputStyle, minWidth: 200 }}
          />
          <select value={type} onChange={(e) => setType(e.target.value)} style={inputStyle}>
            {STATUS_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={busy}
            style={{
              padding: "7px 14px",
              borderRadius: 7,
              border: "1px solid #1d4ed8",
              background: "#2563eb",
              color: "#ffffff",
              fontWeight: 600,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            + Add Status
          </button>
        </form>
      )}

      {usingDefaults && effectiveCanManage && !tableMissing && (
        <div
          style={{
            padding: "8px 12px",
            borderRadius: 8,
            background: "#eff6ff",
            border: "1px solid #bfdbfe",
            color: "#1e3a8a",
            fontSize: 12.5,
            marginBottom: 12,
            display: "flex",
            gap: 10,
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          This campaign uses the built-in statuses below.
          <button
            type="button"
            onClick={copyDefaultsIntoCampaign}
            style={{ ...smallBtn, border: "1px solid #93c5fd", background: "#ffffff" }}
          >
            Customize this list
          </button>
        </div>
      )}

      <table
        border="1"
        cellPadding="8"
        style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
      >
        <thead>
          <tr style={{ background: "#f8fafc", textAlign: "left" }}>
            <th>Status</th>
            <th>Type</th>
            {effectiveCanManage && <th>Modify</th>}
          </tr>
        </thead>
        <tbody>
          {statuses.map((s) => {
            const isEditing = editingId === s.id;
            const isBuiltIn = usingDefaults || String(s.id).startsWith("default-");
            return (
              <tr key={s.id}>
                <td>
                  {isEditing ? (
                    <input
                      value={editForm.name}
                      onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                      style={{ ...inputStyle, padding: "5px 8px" }}
                    />
                  ) : (
                    <strong>{s.name}</strong>
                  )}
                </td>
                <td>
                  {isEditing ? (
                    <select
                      value={editForm.status_type}
                      onChange={(e) =>
                        setEditForm((f) => ({ ...f, status_type: e.target.value }))
                      }
                      style={{ ...inputStyle, padding: "5px 8px" }}
                    >
                      {STATUS_TYPES.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    TYPE_LABEL[s.status_type] || s.status_type
                  )}
                </td>
                {effectiveCanManage && (
                  <td>
                    {isBuiltIn ? (
                      <span style={{ color: "#94a3b8", fontSize: 12 }}>Built-in</span>
                    ) : isEditing ? (
                      <div style={{ display: "flex", gap: 6 }}>
                        <button type="button" onClick={() => handleSave(s)} style={smallBtn}>
                          Save
                        </button>
                        <button type="button" onClick={() => setEditingId(null)} style={smallBtn}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(s.id);
                            setEditForm({ name: s.name || "", status_type: s.status_type || "open" });
                          }}
                          style={smallBtn}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(s)}
                          style={{
                            ...smallBtn,
                            border: "1px solid #fecaca",
                            background: "#fef2f2",
                            color: "#991b1b",
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
