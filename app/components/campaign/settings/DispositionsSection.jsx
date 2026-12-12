"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { getSecondaryConfig } from "@/lib/dispositionConfig";
import {
  buildAuthHeaders,
  normalizeSecondaryList,
  tenantPayloadExtra,
} from "./settingsHelpers";

const inputStyle = {
  padding: "7px 10px",
  borderRadius: 7,
  border: "1px solid #cbd5e1",
  fontSize: 13,
};
const smallBtn = { padding: "4px 9px", borderRadius: 6, cursor: "pointer" };

function splitNames(text) {
  const seen = new Set();
  const out = [];
  for (const raw of String(text || "").split(",")) {
    const n = raw.trim();
    if (n && !seen.has(n.toLowerCase())) {
      seen.add(n.toLowerCase());
      out.push(n);
    }
  }
  return out;
}

const keyOf = (n) => String(n || "").trim().toLowerCase();

// Build the saved config. Every secondary gets an explicit follow-up value.
function buildSecondaryConfig(names, cfg, primaryFollowUp) {
  return names.map((name) => {
    const c = cfg[keyOf(name)] || {};
    return {
      name,
      requires_followup:
        typeof c.requires_followup === "boolean" ? c.requires_followup : primaryFollowUp,
      linked_status: c.linked_status || "",
    };
  });
}

// One row per secondary: its own follow-up switch and its own linked status.
function SecondaryRows({ names, cfg, setCfg, primaryFollowUp, statusNames }) {
  if (names.length === 0) return null;
  return (
    <div
      style={{
        width: "100%",
        border: "1px solid #e2e8f0",
        borderRadius: 8,
        background: "#f8fafc",
        padding: "8px 10px",
        display: "grid",
        gap: 6,
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
        Per secondary disposition: follow-up needed and linked status
      </div>
      {names.map((name) => {
        const c = cfg[keyOf(name)] || {};
        const followUp =
          typeof c.requires_followup === "boolean" ? c.requires_followup : primaryFollowUp;
        const linked = c.linked_status || "";
        return (
          <div
            key={name}
            style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}
          >
            <span style={{ minWidth: 150, fontSize: 13, fontWeight: 600 }}>{name}</span>
            <label style={{ fontSize: 12.5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={followUp}
                onChange={(e) =>
                  setCfg((prev) => ({
                    ...prev,
                    [keyOf(name)]: { ...(prev[keyOf(name)] || {}), requires_followup: e.target.checked },
                  }))
                }
              />{" "}
              Follow-Up
            </label>
            <select
              value={linked}
              onChange={(e) =>
                setCfg((prev) => ({
                  ...prev,
                  [keyOf(name)]: { ...(prev[keyOf(name)] || {}), linked_status: e.target.value },
                }))
              }
              style={{ ...inputStyle, padding: "5px 8px" }}
            >
              <option value="">Status: same as primary</option>
              {statusNames.map((s) => (
                <option key={s} value={s}>
                  Status: {s}
                </option>
              ))}
            </select>
          </div>
        );
      })}
    </div>
  );
}

function cfgFromDisposition(d) {
  const out = {};
  for (const s of getSecondaryConfig(d)) {
    out[keyOf(s.name)] = {
      requires_followup: s.requires_followup === null ? Boolean(d?.requires_followup) : s.requires_followup,
      linked_status: s.linked_status || "",
    };
  }
  return out;
}

export default function DispositionsSection({
  session,
  profile,
  selectedTenantScope,
  campaign,
  effectiveCanManage,
  dispositions = [],
  statuses = [],
  onDispositionsChange,
  onReloadAll,
  onNotify,
}) {
  const [primaryDispName, setPrimaryDispName] = useState("");
  const [secondaryDispInput, setSecondaryDispInput] = useState("");
  const [requiresFollowup, setRequiresFollowup] = useState(false);
  const [linkedStatus, setLinkedStatus] = useState("");
  const [secCfg, setSecCfg] = useState({});
  const [editingDispId, setEditingDispId] = useState(null);
  const [editingDispForm, setEditingDispForm] = useState({
    name: "",
    secondaryText: "",
    requires_followup: false,
    linked_status: "",
  });
  const [editSecCfg, setEditSecCfg] = useState({});

  const statusNames = useMemo(() => {
    const names = (statuses || []).map((s) => s?.name).filter(Boolean);
    return Array.from(new Set(names));
  }, [statuses]);

  useEffect(() => {
    setEditingDispId(null);
    setPrimaryDispName("");
    setSecondaryDispInput("");
    setRequiresFollowup(false);
    setLinkedStatus("");
    setSecCfg({});
  }, [campaign?.id]);

  const addNames = splitNames(secondaryDispInput);
  const editNames = splitNames(editingDispForm.secondaryText);

  // Warn when the database has no columns for the new fields yet.
  function warnIfNotPersisted(sent, row) {
    const wantsLink =
      sent.linked_status || (sent.secondary_config || []).some((s) => s.linked_status);
    const hasColumns =
      row && ("linked_status" in row || "secondary_config" in row);
    if ((wantsLink || (sent.secondary_config || []).length > 0) && row && !hasColumns) {
      onNotify?.(
        "Saved, but status links and per-secondary follow-up were not stored. Run migrations/001_campaign_statuses_and_disposition_links.sql in Supabase."
      );
    }
  }

  async function handleAddDisposition(e) {
    e.preventDefault();
    if (!effectiveCanManage || !primaryDispName.trim() || !campaign?.id) return;
    const cleanPrimary = primaryDispName.trim();
    const secondaryList = addNames;
    const secondaryConfig = buildSecondaryConfig(secondaryList, secCfg, requiresFollowup);
    // With secondaries, follow-up is decided per secondary.
    const primaryFlag =
      secondaryList.length > 0
        ? secondaryConfig.some((s) => s.requires_followup)
        : requiresFollowup;

    const sent = {
      name: cleanPrimary,
      secondary_options: secondaryList,
      sub_dispositions: secondaryList,
      requires_followup: primaryFlag,
      linked_status: linkedStatus,
      secondary_config: secondaryConfig,
    };

    let savedDisp = {
      id: `disp-${Date.now()}`,
      ...sent,
      campaign_id: campaign.id,
      project_id: campaign.id,
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "POST",
        headers: buildAuthHeaders(session),
        body: JSON.stringify({
          kind: "disposition",
          ...sent,
          campaign_id: campaign.id,
          project_id: campaign.id,
          ...tenantPayloadExtra({ profile, selectedTenantScope, campaign }),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save disposition.");
        return;
      }
      const row = res.data?.item || res.data?.data || res.data?.disposition || null;
      if (row?.id) {
        const list = normalizeSecondaryList(row);
        savedDisp = { ...savedDisp, ...row, secondary_options: list, sub_dispositions: list };
        warnIfNotPersisted(sent, row);
      }
    }

    onDispositionsChange?.([...(dispositions || []), savedDisp]);
    setPrimaryDispName("");
    setSecondaryDispInput("");
    setRequiresFollowup(false);
    setLinkedStatus("");
    setSecCfg({});
    onNotify?.(`Added primary disposition "${cleanPrimary}".`);
    await onReloadAll?.();
  }

  async function handleSaveDispositionEdit(e, disp) {
    e.preventDefault();
    if (!effectiveCanManage || !disp?.id || !editingDispForm.name.trim() || !campaign?.id) return;
    const updatedName = editingDispForm.name.trim();
    const updatedSecondary = editNames;
    const secondaryConfig = buildSecondaryConfig(
      updatedSecondary,
      editSecCfg,
      editingDispForm.requires_followup
    );
    const primaryFlag =
      updatedSecondary.length > 0
        ? secondaryConfig.some((s) => s.requires_followup)
        : editingDispForm.requires_followup;

    const sent = {
      name: updatedName,
      secondary_options: updatedSecondary,
      sub_dispositions: updatedSecondary,
      requires_followup: primaryFlag,
      linked_status: editingDispForm.linked_status,
      secondary_config: secondaryConfig,
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "PATCH",
        headers: buildAuthHeaders(session),
        body: JSON.stringify({
          kind: "disposition",
          id: disp.id,
          ...sent,
          campaign_id: campaign.id,
          project_id: campaign.id,
          ...tenantPayloadExtra({ profile, selectedTenantScope, campaign }),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to update disposition.");
        return;
      }
      warnIfNotPersisted(sent, res.data?.item || res.data?.data || null);
    }

    onDispositionsChange?.(
      (dispositions || []).map((item) => (item.id === disp.id ? { ...item, ...sent } : item))
    );
    setEditingDispId(null);
    onNotify?.("Disposition updated.");
    await onReloadAll?.();
  }

  async function handleDeleteDisposition(disp) {
    if (!effectiveCanManage || !disp?.id || !campaign?.id) return;
    const confirmed =
      typeof window === "undefined" ? true : window.confirm(`Delete disposition "${disp.name}"?`);
    if (!confirmed) return;

    if (session?.access_token) {
      const params = new URLSearchParams({
        kind: "disposition",
        id: disp.id,
        campaign_id: campaign.id,
        project_id: campaign.id,
      });
      if (profile?.role === "super_admin" && selectedTenantScope) {
        params.set("tenant_id", selectedTenantScope);
      }
      const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to delete disposition.");
        return;
      }
    }

    onDispositionsChange?.((dispositions || []).filter((item) => item.id !== disp.id));
    if (editingDispId === disp.id) setEditingDispId(null);
    onNotify?.(`Deleted disposition "${disp.name}".`);
    await onReloadAll?.();
  }

  const statusSelect = (value, onChange) => (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={inputStyle}>
      <option value="">Linked status: none</option>
      {statusNames.map((s) => (
        <option key={s} value={s}>
          Linked status: {s}
        </option>
      ))}
      {value && !statusNames.includes(value) && <option value={value}>Linked status: {value}</option>}
    </select>
  );

  const colCount = effectiveCanManage ? 5 : 4;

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
        Disposition (Primary &amp; Secondary — {dispositions.length})
      </h4>

      {effectiveCanManage && (
        <form
          onSubmit={handleAddDisposition}
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
            marginBottom: 14,
          }}
        >
          <input
            placeholder="Primary disposition (e.g. Interested)"
            value={primaryDispName}
            onChange={(e) => setPrimaryDispName(e.target.value)}
            required
            style={{ ...inputStyle, minWidth: 190 }}
          />
          <input
            placeholder="Secondary dispositions (comma separated)"
            value={secondaryDispInput}
            onChange={(e) => setSecondaryDispInput(e.target.value)}
            style={{ ...inputStyle, minWidth: 230 }}
          />
          {addNames.length === 0 ? (
            <label style={{ fontSize: 12.5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={requiresFollowup}
                onChange={(e) => setRequiresFollowup(e.target.checked)}
              />{" "}
              Follow-Up
            </label>
          ) : (
            <span style={{ fontSize: 12, color: "#64748b" }}>
              Follow-up is set per secondary below
            </span>
          )}
          {statusSelect(linkedStatus, setLinkedStatus)}
          <button
            type="submit"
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
            + Add Disposition
          </button>
          <SecondaryRows
            names={addNames}
            cfg={secCfg}
            setCfg={setSecCfg}
            primaryFollowUp={requiresFollowup}
            statusNames={statusNames}
          />
        </form>
      )}

      <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ background: "#f8fafc", textAlign: "left" }}>
            <th>Primary Disposition</th>
            <th>Secondary Dispositions</th>
            <th>Linked Status</th>
            <th>Follow-Up</th>
            {effectiveCanManage && <th>Modify</th>}
          </tr>
        </thead>
        <tbody>
          {(dispositions || []).map((d) => {
            const isEditing = editingDispId === d.id;
            const secCfgList = getSecondaryConfig(d);
            const hasSecondary = secCfgList.length > 0;
            return (
              <Fragment key={d.id}>
                <tr>
                  <td>
                    {isEditing ? (
                      <input
                        value={editingDispForm.name}
                        onChange={(e) => setEditingDispForm((f) => ({ ...f, name: e.target.value }))}
                        style={{ ...inputStyle, padding: "5px 8px" }}
                      />
                    ) : (
                      <strong>{d.name}</strong>
                    )}
                  </td>
                  <td>
                    {isEditing ? (
                      <input
                        placeholder="Sub1, Sub2"
                        value={editingDispForm.secondaryText}
                        onChange={(e) =>
                          setEditingDispForm((f) => ({ ...f, secondaryText: e.target.value }))
                        }
                        style={{ ...inputStyle, padding: "5px 8px", width: "100%", boxSizing: "border-box" }}
                      />
                    ) : hasSecondary ? (
                      <div style={{ display: "grid", gap: 3 }}>
                        {secCfgList.map((s) => {
                          const fu = s.requires_followup === null ? Boolean(d.requires_followup) : s.requires_followup;
                          return (
                            <div key={s.name}>
                              {s.name}{" "}
                              <span style={{ fontSize: 11.5, color: fu ? "#b45309" : "#64748b" }}>
                                {fu ? "· Follow-Up" : "· No follow-up"}
                              </span>
                              {s.linked_status && (
                                <span style={{ fontSize: 11.5, color: "#1d4ed8" }}> → {s.linked_status}</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    {isEditing
                      ? statusSelect(editingDispForm.linked_status, (v) =>
                          setEditingDispForm((f) => ({ ...f, linked_status: v }))
                        )
                      : d.linked_status || "—"}
                  </td>
                  <td>
                    {isEditing ? (
                      editNames.length === 0 ? (
                        <label style={{ fontSize: 12, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={editingDispForm.requires_followup}
                            onChange={(e) =>
                              setEditingDispForm((f) => ({ ...f, requires_followup: e.target.checked }))
                            }
                          />{" "}
                          Follow-Up
                        </label>
                      ) : (
                        <span style={{ fontSize: 12, color: "#64748b" }}>Per secondary</span>
                      )
                    ) : hasSecondary ? (
                      "Per secondary"
                    ) : d.requires_followup ? (
                      "Required"
                    ) : (
                      "Standard"
                    )}
                  </td>
                  {effectiveCanManage && (
                    <td>
                      {isEditing ? (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button type="button" onClick={(e) => handleSaveDispositionEdit(e, d)} style={smallBtn}>
                            Save
                          </button>
                          <button type="button" onClick={() => setEditingDispId(null)} style={smallBtn}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDispId(d.id);
                              setEditingDispForm({
                                name: d.name || "",
                                secondaryText: normalizeSecondaryList(d).join(", "),
                                requires_followup: Boolean(d.requires_followup),
                                linked_status: d.linked_status || "",
                              });
                              setEditSecCfg(cfgFromDisposition(d));
                            }}
                            style={smallBtn}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDisposition(d)}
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
                {isEditing && editNames.length > 0 && (
                  <tr> 
                    <td colSpan={colCount}>
                      <SecondaryRows
                        names={editNames}
                        cfg={editSecCfg}
                        setCfg={setEditSecCfg}
                        primaryFollowUp={editingDispForm.requires_followup}
                        statusNames={statusNames}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
          {(dispositions || []).length === 0 && (
            <tr>
              <td colSpan={colCount} style={{ color: "#64748b" }}>
                No dispositions added yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
