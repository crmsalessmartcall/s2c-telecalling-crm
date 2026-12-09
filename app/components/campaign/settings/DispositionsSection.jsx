"use client";

import { useEffect, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import {
  buildAuthHeaders,
  normalizeSecondaryList,
  tenantPayloadExtra,
} from "./settingsHelpers";

export default function DispositionsSection({
  session,
  profile,
  selectedTenantScope,
  campaign,
  effectiveCanManage,
  dispositions = [],
  onDispositionsChange,
  onReloadAll,
  onNotify,
}) {
  const [primaryDispName, setPrimaryDispName] = useState("");
  const [secondaryDispInput, setSecondaryDispInput] = useState("");
  const [requiresFollowup, setRequiresFollowup] = useState(false);
  const [editingDispId, setEditingDispId] = useState(null);
  const [editingDispForm, setEditingDispForm] = useState({
    name: "",
    secondaryText: "",
    requires_followup: false,
  });

  useEffect(() => {
    setEditingDispId(null);
    setPrimaryDispName("");
    setSecondaryDispInput("");
    setRequiresFollowup(false);
  }, [campaign?.id]);

  async function handleAddDisposition(e) {
    e.preventDefault();
    if (!effectiveCanManage || !primaryDispName.trim() || !campaign?.id) return;
    const cleanPrimary = primaryDispName.trim();
    const secondaryList = secondaryDispInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    let savedDisp = {
      id: `disp-${Date.now()}`,
      name: cleanPrimary,
      secondary_options: secondaryList,
      sub_dispositions: secondaryList,
      requires_followup: requiresFollowup,
      campaign_id: campaign.id,
      project_id: campaign.id,
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "POST",
        headers: buildAuthHeaders(session),
        body: JSON.stringify({
          kind: "disposition",
          name: cleanPrimary,
          secondary_options: secondaryList,
          sub_dispositions: secondaryList,
          requires_followup: requiresFollowup,
          campaign_id: campaign.id,
          project_id: campaign.id,
          ...tenantPayloadExtra({ profile, selectedTenantScope, campaign }),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save disposition.");
        return;
      }
      if (res.data?.disposition) {
        const list = normalizeSecondaryList(res.data.disposition);
        savedDisp = {
          ...res.data.disposition,
          secondary_options: list,
          sub_dispositions: list,
        };
      }
    }

    onDispositionsChange?.([...(dispositions || []), savedDisp]);
    setPrimaryDispName("");
    setSecondaryDispInput("");
    setRequiresFollowup(false);
    onNotify?.(`Added primary disposition "${cleanPrimary}".`);
    await onReloadAll?.();
  }

  async function handleSaveDispositionEdit(e, disp) {
    e.preventDefault();
    if (!effectiveCanManage || !disp?.id || !editingDispForm.name.trim() || !campaign?.id) return;
    const updatedName = editingDispForm.name.trim();
    const updatedSecondary = editingDispForm.secondaryText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "PATCH",
        headers: buildAuthHeaders(session),
        body: JSON.stringify({
          kind: "disposition",
          id: disp.id,
          name: updatedName,
          secondary_options: updatedSecondary,
          sub_dispositions: updatedSecondary,
          requires_followup: editingDispForm.requires_followup,
          campaign_id: campaign.id,
          project_id: campaign.id,
          ...tenantPayloadExtra({ profile, selectedTenantScope, campaign }),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to update disposition.");
        return;
      }
    }

    onDispositionsChange?.(
      (dispositions || []).map((item) =>
        item.id === disp.id
          ? {
              ...item,
              name: updatedName,
              secondary_options: updatedSecondary,
              sub_dispositions: updatedSecondary,
              requires_followup: editingDispForm.requires_followup,
            }
          : item
      )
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
            style={{
              padding: "7px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              minWidth: 190,
              fontSize: 13,
            }}
          />
          <input
            placeholder="Secondary dispositions (comma separated)"
            value={secondaryDispInput}
            onChange={(e) => setSecondaryDispInput(e.target.value)}
            style={{
              padding: "7px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              minWidth: 230,
              fontSize: 13,
            }}
          />
          <label style={{ fontSize: 12.5, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={requiresFollowup}
              onChange={(e) => setRequiresFollowup(e.target.checked)}
            />{" "}
            Follow-Up
          </label>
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
        </form>
      )}

      <table
        border="1"
        cellPadding="8"
        style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
      >
        <thead>
          <tr style={{ background: "#f8fafc", textAlign: "left" }}>
            <th>Primary Disposition</th>
            <th>Secondary Dispositions</th>
            <th>Follow-Up</th>
            {effectiveCanManage && <th>Modify</th>}
          </tr>
        </thead>
        <tbody>
          {(dispositions || []).map((d) => {
            const isEditing = editingDispId === d.id;
            const secList = normalizeSecondaryList(d);
            return (
              <tr key={d.id}>
                <td>
                  {isEditing ? (
                    <input
                      value={editingDispForm.name}
                      onChange={(e) =>
                        setEditingDispForm((f) => ({ ...f, name: e.target.value }))
                      }
                      style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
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
                      style={{
                        padding: "5px 8px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        width: "100%",
                        boxSizing: "border-box",
                      }}
                    />
                  ) : secList.length > 0 ? (
                    secList.join(", ")
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {isEditing ? (
                    <label style={{ fontSize: 12, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={editingDispForm.requires_followup}
                        onChange={(e) =>
                          setEditingDispForm((f) => ({
                            ...f,
                            requires_followup: e.target.checked,
                          }))
                        }
                      />{" "}
                      Follow-Up
                    </label>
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
                        <button
                          type="button"
                          onClick={(e) => handleSaveDispositionEdit(e, d)}
                          style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingDispId(null)}
                          style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                        >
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
                              secondaryText: secList.join(", "),
                              requires_followup: Boolean(d.requires_followup),
                            });
                          }}
                          style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDisposition(d)}
                          style={{
                            padding: "4px 9px",
                            borderRadius: 6,
                            border: "1px solid #fecaca",
                            background: "#fef2f2",
                            color: "#991b1b",
                            cursor: "pointer",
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
          {(dispositions || []).length === 0 && (
            <tr>
              <td colSpan={effectiveCanManage ? 4 : 3} style={{ color: "#64748b" }}>
                No dispositions added yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
