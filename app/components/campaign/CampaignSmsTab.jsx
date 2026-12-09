"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

const DEFAULT_VARIABLES = [
  { key: "lead_name", label: "Lead Name", fallback: "there" },
  { key: "phone", label: "Phone", fallback: "" },
  { key: "email", label: "Email", fallback: "" },
  { key: "company", label: "Company", fallback: "your organization" },
  { key: "agent_name", label: "Agent Name", fallback: "our team" },
  { key: "campaign_name", label: "Campaign Name", fallback: "our program" },
];

const SAMPLE_LEAD_VALUES = {
  lead_name: "Aarav Sharma",
  phone: "+91 98765 43210",
  email: "aarav@example.com",
  company: "Apex Retail",
  agent_name: "Priya Nair",
  campaign_name: "Q4 Outreach",
};

function computeSmsSegments(text = "") {
  const length = String(text || "").length;
  if (length === 0) return { length: 0, segments: 0, perSegment: 160 };
  // Standard GSM-7 single SMS = 160 chars; multi-part = 153 chars/segment
  if (length <= 160) return { length, segments: 1, perSegment: 160 };
  return {
    length,
    segments: Math.ceil(length / 153),
    perSegment: 153,
  };
}

function renderPreviewBody(body = "", variableFallbacks = {}, campaignName = "") {
  const sampleContext = {
    ...SAMPLE_LEAD_VALUES,
    campaign_name: campaignName || SAMPLE_LEAD_VALUES.campaign_name,
  };

  return String(body || "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, rawKey) => {
    const key = String(rawKey || "").trim();
    const fallback = variableFallbacks?.[key];
    if (fallback !== undefined && String(fallback).trim() !== "") {
      return String(fallback);
    }
    if (sampleContext[key] !== undefined && String(sampleContext[key]).trim() !== "") {
      return String(sampleContext[key]);
    }
    return `[${key}]`;
  });
}

function extractVariableKeys(body = "") {
  const matches = [...String(body || "").matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)];
  const seen = new Set();
  const keys = [];
  for (const m of matches) {
    const key = String(m[1] || "").trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

export default function CampaignSmsTab({
  session,
  profile,
  projectId,
  projectName = "",
  selectedTenantScope = "",
  callFields = [],
  smsTemplates = [],
  onTemplatesChange,
  onReloadConfig,
  onNotify,
}) {
  const bodyInputRef = useRef(null);

  const [editingId, setEditingId] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [dltTemplateId, setDltTemplateId] = useState("");
  const [senderId, setSenderId] = useState("");
  const [status, setStatus] = useState("active");
  const [bodyText, setBodyText] = useState("");
  const [variableFallbacks, setVariableFallbacks] = useState({
    lead_name: "there",
    company: "your organization",
    agent_name: "our team",
  });
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [localError, setLocalError] = useState("");

  const availableVariables = useMemo(() => {
    const map = new Map();
    for (const v of DEFAULT_VARIABLES) {
      map.set(v.key, { ...v, source: "standard" });
    }
    for (const f of callFields || []) {
      const rawKey = String(f?.field_key || f?.key || f?.name || f?.label || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "");
      if (!rawKey) continue;
      if (!map.has(rawKey)) {
        map.set(rawKey, {
          key: rawKey,
          label: f?.label || f?.name || rawKey,
          fallback: f?.default_value || "",
          source: "custom_field",
        });
      }
    }
    return Array.from(map.values());
  }, [callFields]);

  const campaignTemplates = useMemo(() => {
    const list = Array.isArray(smsTemplates) ? smsTemplates : [];
    if (!projectId) return list;
    return list.filter((t) => {
      const tProj = t?.project_id || t?.campaign_id;
      return !tProj || String(tProj) === String(projectId);
    });
  }, [smsTemplates, projectId]);

  const detectedKeys = useMemo(() => {
    const fromBody = extractVariableKeys(bodyText);
    const fromFallbacks = Object.keys(variableFallbacks || {}).filter(
      (k) => String(variableFallbacks[k] || "").trim() !== ""
    );
    return Array.from(new Set([...fromBody, ...fromFallbacks]));
  }, [bodyText, variableFallbacks]);

  useEffect(() => {
    setLocalError("");
  }, [projectId]);

  function resetForm() {
    setEditingId("");
    setTemplateName("");
    setDltTemplateId("");
    setSenderId("");
    setStatus("active");
    setBodyText("");
    setVariableFallbacks({
      lead_name: "there",
      company: "your organization",
      agent_name: "our team",
    });
    setLocalError("");
  }

  function handleStartEdit(tpl) {
    if (!tpl) return;
    setEditingId(String(tpl.id || ""));
    setTemplateName(tpl.name || tpl.template_name || "");
    setDltTemplateId(tpl.dlt_template_id || tpl.template_id || "");
    setSenderId(tpl.sender_id || tpl.sender || "");
    setStatus(String(tpl.status || "active").toLowerCase());
    setBodyText(tpl.body || tpl.message || tpl.content || "");
    setVariableFallbacks(
      tpl.variable_fallbacks && typeof tpl.variable_fallbacks === "object"
        ? { ...tpl.variable_fallbacks }
        : {
            lead_name: "there",
            company: "your organization",
            agent_name: "our team",
          }
    );
    setLocalError("");
  }

  function handleInsertVariable(varKey) {
    const token = `{{${varKey}}}`;
    const el = bodyInputRef.current;

    setVariableFallbacks((prev) => {
      if (prev[varKey] !== undefined) return prev;
      const meta = availableVariables.find((v) => v.key === varKey);
      return { ...prev, [varKey]: meta?.fallback || "" };
    });

    if (!el || typeof el.selectionStart !== "number") {
      setBodyText((prev) => (prev ? `${prev} ${token}` : token));
      return;
    }

    const start = el.selectionStart;
    const end = el.selectionEnd ?? start;
    const nextValue = `${bodyText.slice(0, start)}${token}${bodyText.slice(end)}`;
    setBodyText(nextValue);

    requestAnimationFrame(() => {
      el.focus();
      const cursorPos = start + token.length;
      el.setSelectionRange(cursorPos, cursorPos);
    });
  }

  function handleFallbackChange(key, value) {
    setVariableFallbacks((prev) => ({
      ...prev,
      [key]: value,
    }));
  }

  async function handleSaveTemplate(e) {
    e.preventDefault();
    if (saving) return;
    setLocalError("");

    const cleanName = templateName.trim();
    const cleanBody = bodyText.trim();
    if (!cleanName) {
      setLocalError("Please enter an SMS template name.");
      return;
    }
    if (!cleanBody) {
      setLocalError("Please enter SMS template body text.");
      return;
    }

    const normalizedFallbacks = {};
    for (const key of detectedKeys) {
      normalizedFallbacks[key] = String(variableFallbacks?.[key] ?? "").trim();
    }

    const payload = {
      channel: "sms",
      template_type: "sms",
      id: editingId || undefined,
      project_id: projectId || undefined,
      tenant_id: selectedTenantScope || profile?.tenant_id || undefined,
      name: cleanName,
      dlt_template_id: dltTemplateId.trim() || null,
      sender_id: senderId.trim().toUpperCase() || null,
      status: status || "active",
      body: cleanBody,
      variables: detectedKeys,
      variable_fallbacks: normalizedFallbacks,
    };

    setSaving(true);
    try {
      const token = session?.access_token || "";
      const res = await safeJsonFetch("/api/call-config", {
        method: editingId ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });

      const savedRecord =
        res?.data?.sms_template ||
        res?.data?.template ||
        res?.data?.item || {
          ...payload,
          id: editingId || res?.data?.id || `sms-${Date.now()}`,
          updated_at: new Date().toISOString(),
        };

      if (typeof onTemplatesChange === "function") {
        onTemplatesChange((prev = []) => {
          const list = Array.isArray(prev) ? prev : [];
          const exists = list.some(
            (item) => String(item.id) === String(savedRecord.id)
          );
          if (exists) {
            return list.map((item) =>
              String(item.id) === String(savedRecord.id) ? savedRecord : item
            );
          }
          return [savedRecord, ...list];
        });
      }

      if (!res?.ok) {
        onNotify?.(
          res?.data?.error ||
            "SMS template staged locally; connect /api/call-config SMS persistence if not yet deployed."
        );
      } else {
        onNotify?.(
          editingId
            ? `Updated SMS template "${cleanName}".`
            : `Created SMS template "${cleanName}".`
        );
        if (typeof onReloadConfig === "function") {
          await onReloadConfig();
        }
      }

      resetForm();
    } catch (err) {
      setLocalError(err?.message || "Failed to save SMS template.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTemplate(tpl) {
    if (!tpl?.id || deletingId) return;
    setDeletingId(String(tpl.id));
    setLocalError("");
    try {
      const token = session?.access_token || "";
      const params = new URLSearchParams({
        channel: "sms",
        id: String(tpl.id),
      });
      if (projectId) params.set("project_id", String(projectId));

      const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
        method: "DELETE",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      if (typeof onTemplatesChange === "function") {
        onTemplatesChange((prev = []) =>
          (prev || []).filter((item) => String(item.id) !== String(tpl.id))
        );
      }

      if (String(editingId) === String(tpl.id)) {
        resetForm();
      }

      if (!res?.ok) {
        onNotify?.(
          res?.data?.error ||
            `Removed SMS template "${tpl.name || "template"}" from current view.`
        );
      } else {
        onNotify?.(`Deleted SMS template "${tpl.name || "template"}".`);
        if (typeof onReloadConfig === "function") {
          await onReloadConfig();
        }
      }
    } catch (err) {
      setLocalError(err?.message || "Failed to delete SMS template.");
    } finally {
      setDeletingId("");
    }
  }

  const metrics = computeSmsSegments(bodyText);
  const previewText = renderPreviewBody(bodyText, variableFallbacks, projectName);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Create / Edit SMS Template Card */}
      <div
        style={{
          padding: 16,
          borderRadius: 10,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            marginBottom: 12,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>
              {editingId ? "Edit SMS Template" : "Create SMS Template"}
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>
              Campaign: <strong>{projectName || "Current Campaign"}</strong> • Use{" "}
              <code>{"{{variable}}"}</code> placeholders with default fallbacks.
            </p>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              style={{
                padding: "6px 12px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                color: "#334155",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Cancel Edit
            </button>
          )}
        </div>

        <form onSubmit={handleSaveTemplate} style={{ display: "grid", gap: 12 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: 12,
            }}
          >
            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Template Name *
              <input
                type="text"
                placeholder="e.g. Follow-Up Reminder SMS"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                required
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Sender ID / Header
              <input
                type="text"
                maxLength={11}
                placeholder="e.g. S2CCRM"
                value={senderId}
                onChange={(e) => setSenderId(e.target.value)}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              DLT / Provider Template ID
              <input
                type="text"
                placeholder="Optional DLT / gateway ID"
                value={dltTemplateId}
                onChange={(e) => setDltTemplateId(e.target.value)}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Status
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                  background: "#ffffff",
                }}
              >
                <option value="active">Active</option>
                <option value="draft">Draft</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
          </div>

          {/* Insertable Variables */}
          <div style={{ display: "grid", gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Insert Campaign & Lead Variables
            </span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {availableVariables.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => handleInsertVariable(v.key)}
                  title={`Insert {{${v.key}}} (${v.source === "custom_field" ? "Custom Field" : "Standard"})`}
                  style={{
                    padding: "4px 9px",
                    borderRadius: 999,
                    border: "1px solid #bfdbfe",
                    background: v.source === "custom_field" ? "#f0fdf4" : "#eff6ff",
                    color: v.source === "custom_field" ? "#166534" : "#1d4ed8",
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  + {v.label} ({`{{${v.key}}}`})
                </button>
              ))}
            </div>
          </div>

          {/* SMS Body */}
          <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
            <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>SMS Message Body *</span>
              <span style={{ color: "#64748b", fontWeight: 500 }}>
                {metrics.length} chars • {metrics.segments}{" "}
                {metrics.segments === 1 ? "SMS part" : "SMS parts"}
              </span>
            </span>
            <textarea
              ref={bodyInputRef}
              rows={4}
              placeholder="Hi {{lead_name}}, thanks for speaking with {{agent_name}} from {{company}}..."
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              required
              style={{
                padding: "10px 12px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                fontSize: 13,
                lineHeight: 1.45,
                resize: "vertical",
              }}
            />
          </label>

          {/* Default Fallback Values for Variables */}
          {detectedKeys.length > 0 && (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                display: "grid",
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: "#1e293b" }}>
                Default Variable Fallbacks (when lead/field value is empty)
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                  gap: 10,
                }}
              >
                {detectedKeys.map((key) => (
                  <label
                    key={key}
                    style={{ display: "grid", gap: 3, fontSize: 11, fontWeight: 600 }}
                  >
                    <code>{`{{${key}}}`}</code>
                    <input
                      type="text"
                      placeholder={`Fallback for ${key}`}
                      value={variableFallbacks?.[key] ?? ""}
                      onChange={(e) => handleFallbackChange(key, e.target.value)}
                      style={{
                        padding: "6px 8px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        fontSize: 12,
                        background: "#ffffff",
                      }}
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Live SMS Preview */}
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "#f1f5f9",
              border: "1px solid #e2e8f0",
              display: "grid",
              gap: 4,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>
              LIVE PREVIEW {senderId ? `• From: ${senderId.toUpperCase()}` : ""}
            </div>
            <div
              style={{
                fontSize: 13,
                color: "#0f172a",
                whiteSpace: "pre-wrap",
                lineHeight: 1.45,
              }}
            >
              {previewText || "Your SMS template preview will appear here as you type."}
            </div>
          </div>

          {localError && (
            <div style={{ color: "#b91c1c", fontSize: 12, fontWeight: 600 }}>
              {localError}
            </div>
          )}

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="submit"
              disabled={saving}
              style={{
                padding: "8px 16px",
                borderRadius: 7,
                border: "1px solid #1d4ed8",
                background: "#2563eb",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 13,
                cursor: saving ? "not-allowed" : "pointer",
                opacity: saving ? 0.7 : 1,
              }}
            >
              {saving
                ? "Saving..."
                : editingId
                ? "Update SMS Template"
                : "Create SMS Template"}
            </button>
          </div>
        </form>
      </div>

      {/* Saved SMS Templates List */}
      <div
        style={{
          padding: 16,
          borderRadius: 10,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          display: "grid",
          gap: 10,
        }}
      >
        <h4 style={{ margin: 0, fontSize: 14 }}>
          Campaign SMS Templates ({campaignTemplates.length})
        </h4>

        {campaignTemplates.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "#64748b" }}>
            No SMS templates configured for this campaign yet. Use the form above to create one.
          </p>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            {campaignTemplates.map((tpl, idx) => {
              const id = tpl.id || `tpl-${idx}`;
              const name = tpl.name || tpl.template_name || `SMS Template ${idx + 1}`;
              const tplBody = tpl.body || tpl.message || tpl.content || "";
              const tplStatus = String(tpl.status || "active").toLowerCase();
              const isActive = tplStatus === "active";

              return (
                <div
                  key={id}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: "1px solid #e2e8f0",
                    background: "#f8fafc",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "grid", gap: 4, maxWidth: 780 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 13 }}>{name}</strong>
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background: isActive ? "#dcfce7" : "#e2e8f0",
                          color: isActive ? "#166534" : "#475569",
                        }}
                      >
                        {tplStatus}
                      </span>
                      {tpl.sender_id && (
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          Sender: <code>{tpl.sender_id}</code>
                        </span>
                      )}
                      {tpl.dlt_template_id && (
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          DLT ID: <code>{tpl.dlt_template_id}</code>
                        </span>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: "#334155",
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {tplBody}
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => handleStartEdit(tpl)}
                      style={{
                        padding: "5px 10px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        background: "#ffffff",
                        color: "#1e293b",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === String(id)}
                      onClick={() => handleDeleteTemplate(tpl)}
                      style={{
                        padding: "5px 10px",
                        borderRadius: 6,
                        border: "1px solid #fecaca",
                        background: "#fef2f2",
                        color: "#b91c1c",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: deletingId === String(id) ? "not-allowed" : "pointer",
                      }}
                    >
                      {deletingId === String(id) ? "Deleting..." : "Delete"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
