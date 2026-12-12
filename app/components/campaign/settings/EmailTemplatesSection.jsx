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

function insertAtCursor(fieldEl, currentValue, token) {
  const text = String(currentValue || "");
  if (!fieldEl) {
    return `${text}${text && !text.endsWith(" ") ? " " : ""}${token}`;
  }
  const start = typeof fieldEl.selectionStart === "number" ? fieldEl.selectionStart : text.length;
  const end = typeof fieldEl.selectionEnd === "number" ? fieldEl.selectionEnd : text.length;
  const next = text.slice(0, start) + token + text.slice(end);
  requestAnimationFrame(() => {
    fieldEl.focus();
    const pos = start + token.length;
    fieldEl.setSelectionRange(pos, pos);
  });
  return next;
}

function formatTemplateTime(tpl) {
  const raw = tpl?.updated_at || tpl?.created_at;
  if (!raw) return "";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return String(raw);
  return parsed.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function EmailTemplatesSection({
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
  const createSubjectRef = useRef(null);
  const createBodyRef = useRef(null);
  const editBodyRef = useRef(null);
  const lastFocusedTargetRef = useRef("body");

  const [emailForm, setEmailForm] = useState({
    name: "",
    subject: "",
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

  const [editingEmailId, setEditingEmailId] = useState(null);
  const [editingEmailForm, setEditingEmailForm] = useState({
    name: "",
    subject: "",
    body: "",
    is_active: true,
  });
  const [savingEmail, setSavingEmail] = useState(false);

  function handlePlaceholderChange(key, val) {
    setDefaultPlaceholders((prev) => ({ ...prev, [key]: val }));
  }

  function handleInsertToken(token) {
    if (editingEmailId) {
      setEditingEmailForm((prev) => ({
        ...prev,
        body: insertAtCursor(editBodyRef.current, prev.body, token),
      }));
      return;
    }

    if (lastFocusedTargetRef.current === "subject") {
      setEmailForm((prev) => ({
        ...prev,
        subject: insertAtCursor(createSubjectRef.current, prev.subject, token),
      }));
    } else {
      setEmailForm((prev) => ({
        ...prev,
        body: insertAtCursor(createBodyRef.current, prev.body, token),
      }));
    }
  }

  async function handleAddEmailTemplate(e) {
    e.preventDefault();
    if (
      !effectiveCanManage ||
      !emailForm.name.trim() ||
      !emailForm.subject.trim() ||
      !emailForm.body.trim() ||
      !campaign?.id
    ) {
      return;
    }
    setSavingEmail(true);
    try {
      const cleanName = emailForm.name.trim();
      const cleanSubject = emailForm.subject.trim();
      const cleanBody = emailForm.body.trim();

      const res = await safeJsonFetch("/api/email-templates", {
        method: "POST",
        headers: {
          ...buildAuthHeaders(session),
          ...buildTemplateAuthHeaders({ session, profile, selectedTenantScope, campaign }),
        },
        body: JSON.stringify({
          name: cleanName,
          subject: cleanSubject,
          body: cleanBody,
          default_placeholders: defaultPlaceholders,
          is_active: Boolean(emailForm.is_active),
          campaign_id: campaign.id,
          project_id: campaign.id,
          ...tenantPayloadExtra({ profile, selectedTenantScope, campaign }),
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save Email template to database.");
        return;
      }

      const nowIso = new Date().toISOString();
      const srvTpl = res.data?.template || res.data?.email_template || res.data?.data;
      const created = {
        id: srvTpl?.id || `email-${Date.now()}`,
        name: cleanName,
        subject: cleanSubject,
        body: cleanBody,
        default_placeholders: { ...defaultPlaceholders },
        is_active: Boolean(emailForm.is_active),
        campaign_id: campaign.id,
        project_id: campaign.id,
        created_at: nowIso,
        updated_at: nowIso,
        ...(srvTpl || {}),
      };

      onTemplatesChange?.([created, ...(templates || [])]);
      setEmailForm({
        name: "",
        subject: "",
        body: "",
        is_active: true,
      });
      onNotify?.(`Saved Email template "${cleanName}".`);
    } finally {
      setSavingEmail(false);
    }
  }

  function startEditEmailTemplate(tpl) {
    setEditingEmailId(tpl.id);
    setEditingEmailForm({
      name: tpl.name || "",
      subject: tpl.subject || "",
      body: tpl.body || tpl.html || tpl.content || "",
      is_active: tpl.is_active !== false,
    });
    if (tpl.default_placeholders && typeof tpl.default_placeholders === "object") {
      setDefaultPlaceholders((prev) => ({ ...prev, ...tpl.default_placeholders }));
    }
  }

  async function handleSaveEmailEdit(e, tpl) {
    e.preventDefault();
    if (
      !effectiveCanManage ||
      !tpl?.id ||
      !editingEmailForm.name.trim() ||
      !editingEmailForm.subject.trim() ||
      !editingEmailForm.body.trim()
    ) {
      return;
    }
    setSavingEmail(true);
    try {
      const updatedFields = {
        name: editingEmailForm.name.trim(),
        subject: editingEmailForm.subject.trim(),
        body: editingEmailForm.body.trim(),
        default_placeholders: { ...defaultPlaceholders },
        is_active: Boolean(editingEmailForm.is_active),
        updated_at: new Date().toISOString(),
      };

      const res = await safeJsonFetch("/api/email-templates", {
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
        onNotify?.(res.data?.error || "Failed to update Email template in database.");
        return;
      }

      const srvTpl = res.data?.template || res.data?.email_template || res.data?.data || {};
      const nextList = (templates || []).map((item) =>
        item.id === tpl.id ? { ...item, ...updatedFields, ...srvTpl } : item
      );
      onTemplatesChange?.(nextList);
      setEditingEmailId(null);
      onNotify?.(`Updated Email template "${updatedFields.name}".`);
    } finally {
      setSavingEmail(false);
    }
  }

  async function handleDeleteEmailTemplate(tpl) {
    if (!effectiveCanManage || !tpl?.id) return;
    const confirmed =
      typeof window === "undefined" ? true : window.confirm(`Delete Email template "${tpl.name}"?`);
    if (!confirmed) return;

    const params = new URLSearchParams({ id: tpl.id });
    if (campaign?.id) params.set("project_id", campaign.id);
    if (profile?.role === "super_admin" && selectedTenantScope) {
      params.set("tenant_id", selectedTenantScope);
    }
    const res = await safeJsonFetch(`/api/email-templates?${params.toString()}`, {
      method: "DELETE",
      headers: buildTemplateAuthHeaders({ session, profile, selectedTenantScope, campaign }),
    });

    if (!res.ok) {
      onNotify?.(res.data?.error || "Failed to delete Email template from database.");
      return;
    }

    const nextList = (templates || []).filter((item) => item.id !== tpl.id);
    onTemplatesChange?.(nextList);
    if (editingEmailId === tpl.id) setEditingEmailId(null);
    onNotify?.(`Deleted Email template "${tpl.name}".`);
  }

  const previewSubject = editingEmailId ? editingEmailForm.subject : emailForm.subject;
  const previewBody = editingEmailId ? editingEmailForm.body : emailForm.body;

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
          Email Templates ({templates.length})
        </h4>
        <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
          Click + Insert to insert variables into the active Email Subject or Body field, and set default fallback placeholders.
        </div>
      </div>

      {effectiveCanManage && (
        <form onSubmit={handleAddEmailTemplate} style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              required
              placeholder="Template name *"
              value={emailForm.name}
              onChange={(e) => setEmailForm((f) => ({ ...f, name: e.target.value }))}
              style={{
                padding: "7px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                minWidth: 180,
                fontSize: 13,
              }}
            />
            <input
              ref={createSubjectRef}
              required
              placeholder="Email subject *"
              value={emailForm.subject}
              onFocus={() => {
                lastFocusedTargetRef.current = "subject";
              }}
              onChange={(e) => setEmailForm((f) => ({ ...f, subject: e.target.value }))}
              style={{
                padding: "7px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                minWidth: 260,
                fontSize: 13,
              }}
            />
            <label style={{ fontSize: 12.5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={emailForm.is_active}
                onChange={(e) => setEmailForm((f) => ({ ...f, is_active: e.target.checked }))}
              />{" "}
              Active
            </label>
          </div>

          <textarea
            ref={createBodyRef}
            maxLength={20000}
            required
            rows={4}
            placeholder="Email body *"
            value={emailForm.body}
            onFocus={() => {
              lastFocusedTargetRef.current = "body";
            }}
            onChange={(e) => setEmailForm((f) => ({ ...f, body: e.target.value }))}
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

          {(previewSubject.trim() || previewBody.trim()) && (
            <div
              style={{
                padding: "8px 12px",
                borderRadius: 7,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                fontSize: 12,
                color: "#334155",
                display: "grid",
                gap: 4,
              }}
            >
              <div>
                <strong>Subject Preview:</strong>{" "}
                {renderTemplateWithPlaceholders(
                  previewSubject,
                  mergeSampleMap,
                  defaultPlaceholders
                )}
              </div>
              <div>
                <strong>Body Preview:</strong>{" "}
                {renderTemplateWithPlaceholders(previewBody, mergeSampleMap, defaultPlaceholders)}
              </div>
            </div>
          )}

          <div>
            <button
              type="submit"
              disabled={savingEmail}
              style={{
                padding: "7px 14px",
                borderRadius: 7,
                border: "1px solid #1d4ed8",
                background: "#2563eb",
                color: "#ffffff",
                fontWeight: 600,
                fontSize: 12.5,
                cursor: savingEmail ? "not-allowed" : "pointer",
              }}
            >
              {savingEmail ? "Saving..." : "+ Save Email Template"}
            </button>
          </div>
        </form>
      )}

      <div style={{ display: "grid", gap: 10 }}>
        {templates.map((tpl) => {
          const isEditingThis = editingEmailId === tpl.id;
          const bodyText = tpl.body || tpl.html || tpl.content || "";
          const formattedTime = formatTemplateTime(tpl);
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
                <form
                  onSubmit={(e) => handleSaveEmailEdit(e, tpl)}
                  style={{ display: "grid", gap: 8 }}
                >
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <input
                      required
                      value={editingEmailForm.name}
                      onChange={(e) =>
                        setEditingEmailForm((f) => ({ ...f, name: e.target.value }))
                      }
                      placeholder="Template name *"
                      style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                    />
                    <input
                      required
                      value={editingEmailForm.subject}
                      onChange={(e) =>
                        setEditingEmailForm((f) => ({ ...f, subject: e.target.value }))
                      }
                      placeholder="Subject *"
                      style={{
                        padding: "5px 8px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        minWidth: 240,
                      }}
                    />
                    <label style={{ fontSize: 12, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={editingEmailForm.is_active}
                        onChange={(e) =>
                          setEditingEmailForm((f) => ({ ...f, is_active: e.target.checked }))
                        }
                      />{" "}
                      Active
                    </label>
                  </div>
                  <textarea
                    ref={editBodyRef}
            maxLength={20000}
                    required
                    rows={4}
                    value={editingEmailForm.body}
                    onChange={(e) =>
                      setEditingEmailForm((f) => ({ ...f, body: e.target.value }))
                    }
                    style={{
                      width: "100%",
                      padding: "6px 9px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      boxSizing: "border-box",
                    }}
                  />
                  {formattedTime && (
                    <div style={{ fontSize: 11.5, color: "#64748b" }}>
                      Last updated: {formattedTime}
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="submit"
                      disabled={savingEmail}
                      style={{ padding: "4px 10px", borderRadius: 6, cursor: "pointer" }}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingEmailId(null)}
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
                      {formattedTime && (
                        <span style={{ fontSize: 11.5, color: "#64748b" }}>
                          • {formattedTime}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>
                      Subject: {tpl.subject}
                    </div>
                    <div style={{ fontSize: 12.5, color: "#334155", whiteSpace: "pre-wrap" }}>
                      {bodyText}
                    </div>
                  </div>
                  {effectiveCanManage && (
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => startEditEmailTemplate(tpl)}
                        style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteEmailTemplate(tpl)}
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
            No Email templates configured for this campaign yet.
          </div>
        )}
      </div>
    </div>
  );
}
