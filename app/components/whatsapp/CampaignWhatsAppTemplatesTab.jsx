"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { renderWhatsAppTemplate } from "@/app/components/whatsapp/whatsappHelpers";

const STANDARD_VARIABLES = [
  { key: "name", label: "Customer Name" },
  { key: "phone", label: "Phone" },
  { key: "amount", label: "Amount" },
  { key: "company", label: "Company" },
  { key: "status", label: "Lead Status" },
  { key: "source", label: "Source" },
  { key: "email", label: "Email" },
];

export default function CampaignWhatsAppTemplatesTab({
  projectId,
  customFields = [],
  authHeaders = {},
}) {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [name, setName] = useState("");
  const [body, setBody] = useState(
    "Hi {{name}}, regarding your inquiry for {{amount}} — please let us know a good time to connect."
  );
  const [isDefault, setIsDefault] = useState(false);
  const [notice, setNotice] = useState("");
  const textareaRef = useRef(null);

  const availableVariables = useMemo(() => {
    const customVars = (customFields || [])
      .map((f) => {
        const key = typeof f === "string" ? f : f?.field_key || f?.name || f?.key;
        const label = typeof f === "string" ? f : f?.label || f?.name || key;
        return key ? { key: String(key).trim(), label: String(label).trim() } : null;
      })
      .filter(Boolean);

    const seen = new Set(STANDARD_VARIABLES.map((v) => v.key));
    const merged = [...STANDARD_VARIABLES];
    for (const cv of customVars) {
      if (!seen.has(cv.key)) {
        seen.add(cv.key);
        merged.push(cv);
      }
    }
    return merged;
  }, [customFields]);

  const sampleLead = useMemo(() => {
    const customSample = {};
    for (const v of availableVariables) {
      if (!["name", "phone", "amount", "company", "status", "source", "email"].includes(v.key)) {
        customSample[v.key] = `[${v.label}]`;
      }
    }
    return {
      name: "Sachin",
      phone: "9876543210",
      amount: "₹25,000",
      company: "Acme Corp",
      status: "Follow-Up",
      source: "Website",
      email: "sachin@example.com",
      custom_fields: customSample,
    };
  }, [availableVariables]);

  async function loadTemplates() {
    if (!projectId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/whatsapp-templates?project_id=${encodeURIComponent(projectId)}`, {
        headers: authHeaders,
      });
      const data = await res.json();
      if (res.ok) setTemplates(data.templates || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadTemplates();
  }, [projectId]);

  function insertVariable(varKey) {
    const token = `{{${varKey}}}`;
    const el = textareaRef.current;
    if (!el) {
      setBody((prev) => `${prev} ${token}`.trim());
      return;
    }
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const next = body.slice(0, start) + token + body.slice(end);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + token.length;
      el.setSelectionRange(cursor, cursor);
    });
  }

  function startEdit(tpl) {
    setEditingId(tpl.id);
    setName(tpl.name);
    setBody(tpl.body);
    setIsDefault(Boolean(tpl.is_default));
    setNotice("");
  }

  function resetForm() {
    setEditingId(null);
    setName("");
    setBody(
      "Hi {{name}}, regarding your inquiry for {{amount}} — please let us know a good time to connect."
    );
    setIsDefault(false);
  }

  async function handleSave(e) {
    e.preventDefault();
    if (!projectId || !name.trim() || !body.trim()) return;
    setSaving(true);
    setNotice("");
    try {
      const isEdit = Boolean(editingId);
      const res = await fetch("/api/whatsapp-templates", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          id: editingId,
          project_id: projectId,
          name: name.trim(),
          body: body.trim(),
          is_default: isDefault,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || "Failed to save template");
        return;
      }
      resetForm();
      setNotice(isEdit ? "Template updated." : "Template created.");
      await loadTemplates();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id) {
    const res = await fetch(`/api/whatsapp-templates?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: authHeaders,
    });
    if (res.ok) {
      if (editingId === id) resetForm();
      await loadTemplates();
    }
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <form
        onSubmit={handleSave}
        style={{
          padding: 14,
          borderRadius: 10,
          border: "1px solid #cbd5e1",
          background: "#f8fafc",
          display: "grid",
          gap: 10,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 14, color: "#0f172a" }}>
          {editingId ? "✏️ Edit Campaign WhatsApp Template" : "💬 Create Campaign WhatsApp Template"}
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="text"
            placeholder="Template name (e.g. Payment Reminder, Intro Message)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            style={{
              flex: 1,
              minWidth: 220,
              padding: "7px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 13,
            }}
          />

          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12.5,
              fontWeight: 600,
              color: "#334155",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            Default for this campaign
          </label>
        </div>

        <div>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", marginBottom: 6 }}>
            Click to insert variable:
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {availableVariables.map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => insertVariable(v.key)}
                style={{
                  padding: "4px 9px",
                  borderRadius: 999,
                  border: "1px solid #93c5fd",
                  background: "#eff6ff",
                  color: "#1d4ed8",
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                + {`{{${v.key}}}`}
              </button>
            ))}
          </div>
        </div>

        <textarea
          ref={textareaRef}
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          required
          placeholder="Hi {{name}}, your pending amount is {{amount}}..."
          style={{
            width: "100%",
            padding: "8px 10px",
            borderRadius: 7,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 13,
            fontFamily: "inherit",
          }}
        />

        <div
          style={{
            padding: "8px 10px",
            borderRadius: 7,
            background: "#ecfdf5",
            border: "1px solid #a7f3d0",
            fontSize: 12.5,
            color: "#065f46",
          }}
        >
          <strong>Live Preview (Sachin):</strong> {renderWhatsAppTemplate(body, sampleLead)}
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            type="submit"
            disabled={saving}
            style={{
              padding: "7px 14px",
              borderRadius: 7,
              border: "1px solid #15803d",
              background: "#16a34a",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            {saving ? "Saving..." : editingId ? "Update Template" : "Save Template"}
          </button>

          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              style={{
                padding: "7px 12px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
          )}

          {notice && <span style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>{notice}</span>}
        </div>
      </form>

      <div>
        <h4 style={{ margin: "0 0 8px 0" }}>
          Saved Campaign Templates ({templates.length})
        </h4>
        {loading ? (
          <div style={{ fontSize: 12.5, color: "#64748b" }}>Loading templates...</div>
        ) : templates.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "#64748b" }}>
            No WhatsApp templates saved for this campaign yet.
          </div>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                style={{
                  padding: 12,
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13, color: "#0f172a" }}>
                    {tpl.name}{" "}
                    {tpl.is_default && (
                      <span
                        style={{
                          marginLeft: 6,
                          padding: "2px 7px",
                          borderRadius: 999,
                          background: "#dcfce7",
                          color: "#166534",
                          fontSize: 11,
                        }}
                      >
                        Default
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12.5, color: "#334155", marginTop: 4 }}>{tpl.body}</div>
                </div>

                <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={() => startEdit(tpl)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(tpl.id)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      border: "1px solid #fecaca",
                      background: "#fef2f2",
                      color: "#b91c1c",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
