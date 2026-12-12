"use client";
 
import { useEffect, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import TemplateVariablesPicker from "./TemplateVariablesPicker";
import {
  buildAuthHeaders,
  buildTemplateAuthHeaders,
  renderTemplateWithPlaceholders,
  tenantPayloadExtra,
} from "./settingsHelpers";

function insertAtCursor(textareaEl, currentValue, token) {
  const text = String(currentValue || "");
  if (!textareaEl) {
    return `${text}${text && !text.endsWith(" ") ? " " : ""}${token}`;
  }
  const start =
    typeof textareaEl.selectionStart === "number" ? textareaEl.selectionStart : text.length;
  const end = typeof textareaEl.selectionEnd === "number" ? textareaEl.selectionEnd : text.length;
  const next = text.slice(0, start) + token + text.slice(end);
  requestAnimationFrame(() => {
    textareaEl.focus();
    const pos = start + token.length;
    textareaEl.setSelectionRange(pos, pos);
  });
  return next;
}

export default function SmsTemplatesSection({
  session,
  profile,
  selectedTenantScope,
  campaign,
  effectiveCanManage,
  templates = [],
  templateVariables = [],
  mergeSampleMap = {},
  onTemplatesChange,
  onNotify,
}) {
  const createBodyRef = useRef(null);
  const editBodyRef = useRef(null);

  const [smsForm, setSmsForm] = useState({
    name: "",
    sender_id: "",
    dlt_template_id: "",
    body: "",
    is_active: true,
  });
  const [defaultPlaceholders, setDefaultPlaceholders] = useState(() => {
    const initial = {};
    for (const v of templateVariables) {
      if (v.defaultPlaceholder) initial[v.key] = v.defaultPlaceholder;
    }
    return initial;
  });

  useEffect(() => {
    setDefaultPlaceholders((prev) => {
      const next = { ...prev };
      for (const v of templateVariables) {
        if (!Object.prototype.hasOwnProperty.call(next, v.key) && v.defaultPlaceholder) {
          next[v.key] = v.defaultPlaceholder;
        }
      }
      return next;
    });
  }, [templateVariables]);

  const [editingSmsId, setEditingSmsId] = useState(null);
  const [editingSmsForm, setEditingSmsForm] = useState({
    name: "",
    sender_id: "",
    dlt_template_id: "",
    body: "",
    is_active: true,
  });
  const [savingSms, setSavingSms] = useState(false);

  function handlePlaceholderChange(key, val) {
    setDefaultPlaceholders((prev) => ({ ...prev, [key]: val }));
  }

  function handleInsertToken(token) {
    if (editingSmsId) {
      setEditingSmsForm((prev) => ({
        ...prev,
        body: insertAtCursor(editBodyRef.current, prev.body, token),
      }));
    } else {
      setSmsForm((prev) => ({
        ...prev,
        body: insertAtCursor(createBodyRef.current, prev.body, token),
      }));
    }
  }

  async function handleAddSmsTemplate(e) {
    e.preventDefault();
    if (!effectiveCanManage || !smsForm.name.trim() || !smsForm.body.trim() || !campaign?.id) {
      return;
    }
    setSavingSms(true);
    try {
      const cleanName = smsForm.name.trim();
      const cleanSenderId = smsForm.sender_id.trim();
      const cleanDltId = smsForm.dlt_template_id.trim();
      const cleanBody = smsForm.body.trim();

      const res = await safeJsonFetch("/api/sms-templates", {
        method: "POST",
        headers: {
          ...buildAuthHeaders(session),
          ...buildTemplateAuthHeaders({ session, profile, selectedTenantScope, campaign }),
        },
        body: JSON.stringify({
          name: cleanName,
          sender_id: cleanSenderId || null,
          dlt_template_id: cleanDltId || null,
          body: cleanBody,
          default_placeholders: defaultPlaceholders,
          is_active: Boolean(smsForm.is_active),
          campaign_id: campaign.id,
          project_id: campaign.id,
          ...tenantPayloadExtra({ profile, selectedTenantScope, campaign }),
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save SMS template to database.");
        return;
      }

      const srvTpl = res.data?.template || res.data?.sms_template || res.data?.data;
      const created = {
        id: srvTpl?.id || `sms-${Date.now()}`,
        name: cleanName,
        sender_id: cleanSenderId,
        dlt_template_id: cleanDltId,
        body: cleanBody,
        default_placeholders: { ...defaultPlaceholders },
        is_active: Boolean(smsForm.is_active),
        campaign_id: campaign.id,
        project_id: campaign.id,
        created_at: new Date().toISOString(),
        ...(srvTpl || {}),
      };

      onTemplatesChange?.([created, ...(templates || [])]);
      setSmsForm({
        name: "",
        sender_id: "",
        dlt_template_id: "",
        body: "",
        is_active: true,
      });
      onNotify?.(`Saved SMS template "${cleanName}".`);
    } finally {
      setSavingSms(false);
    }
  }

  function startEditSmsTemplate(tpl) {
    setEditingSmsId(tpl.id);
    setEditingSmsForm({
      name: tpl.name || "",
      sender_id: tpl.sender_id || tpl.senderId || "",
      dlt_template_id: tpl.dlt_template_id || tpl.dltTemplateId || "",
      body: tpl.body || tpl.message || tpl.content || "",
      is_active: tpl.is_active !== false,
    });
    if (tpl.default_placeholders && typeof tpl.default_placeholders === "object") {
      setDefaultPlaceholders((prev) => ({ ...prev, ...tpl.default_placeholders }));
    }
  }

  async function handleSaveSmsEdit(e, tpl) {
    e.preventDefault();
    if (!effectiveCanManage || !tpl?.id || !editingSmsForm.name.trim() || !editingSmsForm.body.trim()) {
      return;
    }
    setSavingSms(true);
    try {
      const updatedFields = {
        name: editingSmsForm.name.trim(),
        sender_id: editingSmsForm.sender_id.trim(),
        dlt_template_id: editingSmsForm.dlt_template_id.trim(),
        body: editingSmsForm.body.trim(),
        default_placeholders: { ...defaultPlaceholders },
        is_active: Boolean(editingSmsForm.is_active),
      };

      const res = await safeJsonFetch("/api/sms-templates", {
        method: "PATCH",
        headers: {
          ...buildAuthHeaders(session),
          ...buildTemplateAuthHeaders({ session, profile, selectedTenantScope, campaign }),
        },
        body: JSON.stringify({
          id: tpl.id,
          ...updatedFields,
          campaign_id: campaign?.id,
          project_id: campaign?.id,
          ...tenantPayloadExtra({ profile, selectedTenantScope, campaign }),
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to update SMS template in database.");
        return;
      }

      const srvTpl = res.data?.template || res.data?.sms_template || res.data?.data || {};
      const nextList = (templates || []).map((item) =>
        item.id === tpl.id ? { ...item, ...updatedFields, ...srvTpl } : item
      );
      onTemplatesChange?.(nextList);
      setEditingSmsId(null);
      onNotify?.(`Updated SMS template "${updatedFields.name}".`);
    } finally {
      setSavingSms(false);
    }
  }

  async function handleDeleteSmsTemplate(tpl) {
    if (!effectiveCanManage || !tpl?.id) return;
    const confirmed =
      typeof window === "undefined" ? true : window.confirm(`Delete SMS template "${tpl.name}"?`);
    if (!confirmed) return;

    const params = new URLSearchParams({ id: tpl.id });
    if (campaign?.id) params.set("project_id", campaign.id);
    if (profile?.role === "super_admin" && selectedTenantScope) {
      params.set("tenant_id", selectedTenantScope);
    }
    const res = await safeJsonFetch(`/api/sms-templates?${params.toString()}`, {
      method: "DELETE",
      headers: buildTemplateAuthHeaders({ session, profile, selectedTenantScope, campaign }),
    });

    if (!res.ok) {
      onNotify?.(res.data?.error || "Failed to delete SMS template from database.");
      return;
    }

    const nextList = (templates || []).filter((item) => item.id !== tpl.id);
    onTemplatesChange?.(nextList);
    if (editingSmsId === tpl.id) setEditingSmsId(null);
    onNotify?.(`Deleted SMS template "${tpl.name}".`);
  }

  const activeBodyForPreview = editingSmsId ? editingSmsForm.body : smsForm.body;

  return (
    <div
      style={{
        padding: 18,
        border: "1px solid #cbd5e1",
        borderRadius: 10,
        background: "#ffffff",
        display: "grid",
        gap: 14,
      }}
    >
      <div>
        <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
          SMS Templates ({templates.length})
        </h4>
        <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
          Use the variables table below to insert tokens and configure default fallback placeholders.
        </div>
      </div>

      {effectiveCanManage && (
        <form onSubmit={handleAddSmsTemplate} style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              required
              placeholder="Template name *"
              value={smsForm.name}
              onChange={(e) => setSmsForm((f) => ({ ...f, name: e.target.value }))}
              style={{
                padding: "7px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                minWidth: 180,
                fontSize: 13,
              }}
            />
            <input
              placeholder="Sender ID (optional)"
              value={smsForm.sender_id}
              onChange={(e) => setSmsForm((f) => ({ ...f, sender_id: e.target.value }))}
              style={{
                padding: "7px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                minWidth: 150,
                fontSize: 13,
              }}
            />
            <input
              placeholder="DLT Template ID (optional)"
              value={smsForm.dlt_template_id}
              onChange={(e) => setSmsForm((f) => ({ ...f, dlt_template_id: e.target.value }))}
              style={{
                padding: "7px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                minWidth: 180,
                fontSize: 13,
              }}
            />
            <label style={{ fontSize: 12.5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={smsForm.is_active}
                onChange={(e) => setSmsForm((f) => ({ ...f, is_active: e.target.checked }))}
              />{" "}
              Active
            </label>
          </div>

          <textarea
            ref={createBodyRef}
            maxLength={1000}
            required
            rows={3}
            placeholder="SMS message body (e.g. Hi {{customer_name}}, thanks for speaking with us regarding {{campaign_name}}.) *"
            value={smsForm.body}
            onChange={(e) => setSmsForm((f) => ({ ...f, body: e.target.value }))}
            style={{
              width: "100%",
              padding: "8px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              fontSize: 13,
              boxSizing: "border-box",
            }}
          />

          <TemplateVariablesPicker
            variables={templateVariables}
            defaultPlaceholders={defaultPlaceholders}
            onChangeDefaultPlaceholder={handlePlaceholderChange}
            onInsertToken={handleInsertToken}
          />

          {activeBodyForPreview.trim() && (
            <div
              style={{
                padding: "8px 12px",
                borderRadius: 7,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                fontSize: 12,
                color: "#334155",
              }}
            >
              <strong>Sample Preview (with fallback placeholders):</strong>{" "}
              {renderTemplateWithPlaceholders(
                activeBodyForPreview,
                mergeSampleMap,
                defaultPlaceholders
              )}
            </div>
          )}

          <div>
            <button
              type="submit"
              disabled={savingSms}
              style={{
                padding: "7px 14px",
                borderRadius: 7,
                border: "1px solid #1d4ed8",
                background: "#2563eb",
                color: "#ffffff",
                fontWeight: 600,
                fontSize: 12.5,
                cursor: savingSms ? "not-allowed" : "pointer",
              }}
            >
              {savingSms ? "Saving..." : "+ Save SMS Template"}
            </button>
          </div>
        </form>
      )}

      <div style={{ display: "grid", gap: 10 }}>
        {templates.map((tpl) => {
          const isEditingThis = editingSmsId === tpl.id;
          const bodyText = tpl.body || tpl.message || tpl.content || "";
          return (
            <div
              key={tpl.id}
              style={{
                padding: 12,
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
              }}
            >
              {isEditingThis ? (
                <form onSubmit={(e) => handleSaveSmsEdit(e, tpl)} style={{ display: "grid", gap: 8 }}>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <input
                      required
                      value={editingSmsForm.name}
                      onChange={(e) =>
                        setEditingSmsForm((f) => ({ ...f, name: e.target.value }))
                      }
                      placeholder="Template name *"
                      style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                    />
                    <input
                      value={editingSmsForm.sender_id}
                      onChange={(e) =>
                        setEditingSmsForm((f) => ({ ...f, sender_id: e.target.value }))
                      }
                      placeholder="Sender ID"
                      style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                    />
                    <input
                      value={editingSmsForm.dlt_template_id}
                      onChange={(e) =>
                        setEditingSmsForm((f) => ({ ...f, dlt_template_id: e.target.value }))
                      }
                      placeholder="DLT Template ID"
                      style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                    />
                    <label style={{ fontSize: 12, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={editingSmsForm.is_active}
                        onChange={(e) =>
                          setEditingSmsForm((f) => ({ ...f, is_active: e.target.checked }))
                        }
                      />{" "}
                      Active
                    </label>
                  </div>
                  <textarea
                    ref={editBodyRef}
            maxLength={1000}
                    required
                    rows={3}
                    value={editingSmsForm.body}
                    onChange={(e) =>
                      setEditingSmsForm((f) => ({ ...f, body: e.target.value }))
                    }
                    style={{
                      width: "100%",
                      padding: "6px 9px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      boxSizing: "border-box",
                    }}
                  />
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="submit"
                      disabled={savingSms}
                      style={{ padding: "4px 10px", borderRadius: 6, cursor: "pointer" }}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSmsId(null)}
                      style={{ padding: "4px 10px", borderRadius: 6, cursor: "pointer" }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "grid", gap: 4 }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 13.5, color: "#0f172a" }}>{tpl.name}</strong>
                      <span style={{ fontSize: 11.5, color: "#475569" }}>
                        {tpl.is_active === false ? "Inactive" : "Active"}
                      </span>
                      {(tpl.sender_id || tpl.dlt_template_id) && (
                        <span style={{ fontSize: 11.5, color: "#64748b" }}>
                          {tpl.sender_id ? `Sender: ${tpl.sender_id}` : ""}
                          {tpl.sender_id && tpl.dlt_template_id ? " • " : ""}
                          {tpl.dlt_template_id ? `DLT: ${tpl.dlt_template_id}` : ""}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12.5, color: "#334155", whiteSpace: "pre-wrap" }}>
                      {bodyText}
                    </div>
                  </div>
                  {effectiveCanManage && (
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => startEditSmsTemplate(tpl)}
                        style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSmsTemplate(tpl)}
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
                </div>
              )}
            </div>
          );
        })}
        {templates.length === 0 && (
          <div style={{ fontSize: 12.5, color: "#64748b" }}>
            No SMS templates configured for this campaign yet.
          </div>
        )}
      </div>
    </div>
  );
}
