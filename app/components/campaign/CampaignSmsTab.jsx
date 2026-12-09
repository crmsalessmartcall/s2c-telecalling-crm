"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

const STANDARD_VARIABLES = [
  { key: "lead_name", label: "Lead Name", fallback: "there" },
  { key: "phone", label: "Phone", fallback: "" },
  { key: "email", label: "Email", fallback: "" },
  { key: "company", label: "Company", fallback: "your company" },
  { key: "agent_name", label: "Agent Name", fallback: "our team" },
  { key: "campaign_name", label: "Campaign Name", fallback: "our campaign" },
];

const SAMPLE_VALUES = {
  lead_name: "Aarav Sharma",
  phone: "+91 98765 43210",
  email: "aarav@example.com",
  company: "Apex Enterprises",
  agent_name: "Priya Nair",
  campaign_name: "Outbound Campaign",
};

function getAuthToken(session) {
  if (session?.access_token) return session.access_token;
  if (typeof window === "undefined") return "";
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.includes("auth-token")) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed?.access_token) return parsed.access_token;
      if (parsed?.currentSession?.access_token) return parsed.currentSession.access_token;
    }
  } catch {
    // ignore storage errors
  }
  return "";
}

function getItemProjectId(item) {
  return item?.project_id || item?.campaign_id || item?.projectId || "";
}

function extractVariables(text = "") {
  const matches = [...String(text || "").matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)];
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

function renderWithFallbacks(text = "", fallbacks = {}, campaignName = "") {
  const sample = {
    ...SAMPLE_VALUES,
    campaign_name: campaignName || SAMPLE_VALUES.campaign_name,
  };
  return String(text || "").replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, rawKey) => {
    const key = String(rawKey || "").trim();
    const fb = fallbacks?.[key];
    if (fb !== undefined && String(fb).trim() !== "") return String(fb);
    if (sample[key] !== undefined && String(sample[key]).trim() !== "") return String(sample[key]);
    return `[${key}]`;
  });
}

function getSmsMetrics(text = "") {
  const length = String(text || "").length;
  if (!length) return { length: 0, segments: 0 };
  if (length <= 160) return { length, segments: 1 };
  return { length, segments: Math.ceil(length / 153) };
}

export default function CampaignSmsTab({
  session,
  profile,
  campaign,
  selectedTenantScope = "",
  callFields = [],
  smsTemplates = [],
  canManageCampaign = true,
  onTemplatesChange,
  onReloadAll,
  onNotify,
}) {
  const bodyRef = useRef(null);
  const projectId = campaign?.id || "";
  const projectName = campaign?.name || "";

  const [editingId, setEditingId] = useState("");
  const [name, setName] = useState("");
  const [senderId, setSenderId] = useState("");
  const [dltTemplateId, setDltTemplateId] = useState("");
  const [status, setStatus] = useState("active");
  const [body, setBody] = useState("");
  const [fallbacks, setFallbacks] = useState({
    lead_name: "there",
    company: "your company",
    agent_name: "our team",
  });
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const availableVariables = useMemo(() => {
    const map = new Map();
    for (const v of STANDARD_VARIABLES) {
      map.set(v.key, { ...v, isCustom: false });
    }
    for (const f of callFields || []) {
      const rawKey = String(f?.field_key || f?.key || f?.name || f?.label || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "");
      if (!rawKey || map.has(rawKey)) continue;
      map.set(rawKey, {
        key: rawKey,
        label: f?.label || f?.name || rawKey,
        fallback: f?.default_value || "",
        isCustom: true,
      });
    }
    return Array.from(map.values());
  }, [callFields]);

  const filteredTemplates = useMemo(() => {
    const list = Array.isArray(smsTemplates) ? smsTemplates : [];
    if (!projectId) return list;
    return list.filter((t) => {
      const pid = getItemProjectId(t);
      return !pid || String(pid) === String(projectId);
    });
  }, [smsTemplates, projectId]);

  const usedKeys = useMemo(() => {
    const bodyKeys = extractVariables(body);
    const fbKeys = Object.keys(fallbacks || {}).filter(
      (k) => String(fallbacks[k] || "").trim() !== ""
    );
    return Array.from(new Set([...bodyKeys, ...fbKeys]));
  }, [body, fallbacks]);

  useEffect(() => {
    setErrorMsg("");
  }, [projectId]);

  function resetForm() {
    setEditingId("");
    setName("");
    setSenderId("");
    setDltTemplateId("");
    setStatus("active");
    setBody("");
    setFallbacks({
      lead_name: "there",
      company: "your company",
      agent_name: "our team",
    });
    setErrorMsg("");
  }

  function handleEdit(tpl) {
    if (!tpl) return;
    setEditingId(String(tpl.id || ""));
    setName(tpl.name || tpl.template_name || "");
    setSenderId(tpl.sender_id || tpl.sender || "");
    setDltTemplateId(tpl.dlt_template_id || tpl.template_id || "");
    setStatus(String(tpl.status || "active").toLowerCase());
    setBody(tpl.body || tpl.message || tpl.content || "");
    setFallbacks(
      tpl.variable_fallbacks && typeof tpl.variable_fallbacks === "object"
        ? { ...tpl.variable_fallbacks }
        : {
            lead_name: "there",
            company: "your company",
            agent_name: "our team",
          }
    );
    setErrorMsg("");
  }

  function insertVariableAtCursor(key) {
    const token = `{{${key}}}`;
    setFallbacks((prev) => {
      if (prev[key] !== undefined) return prev;
      const meta = availableVariables.find((v) => v.key === key);
      return { ...prev, [key]: meta?.fallback || "" };
    });

    const el = bodyRef.current;
    if (!el || typeof el.selectionStart !== "number") {
      setBody((prev) => (prev ? `${prev} ${token}` : token));
      return;
    }

    const start = el.selectionStart;
    const end = el.selectionEnd ?? start;
    const next = `${body.slice(0, start)}${token}${body.slice(end)}`;
    setBody(next);

    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  }

  async function handleSave(e) {
    e.preventDefault();
    if (!canManageCampaign) {
      setErrorMsg("You do not have permission to manage SMS templates.");
      return;
    }
    if (saving) return;
    setErrorMsg("");

    const cleanName = name.trim();
    const cleanBody = body.trim();
    if (!cleanName) {
      setErrorMsg("Template name is required.");
      return;
    }
    if (!cleanBody) {
      setErrorMsg("SMS body is required.");
      return;
    }

    const cleanFallbacks = {};
    for (const k of usedKeys) {
      cleanFallbacks[k] = String(fallbacks?.[k] ?? "").trim();
    }

    const payload = {
      channel: "sms",
      template_type: "sms",
      id: editingId || undefined,
      project_id: projectId || undefined,
      campaign_id: projectId || undefined,
      tenant_id: selectedTenantScope || profile?.tenant_id || undefined,
      name: cleanName,
      sender_id: senderId.trim().toUpperCase() || null,
      dlt_template_id: dltTemplateId.trim() || null,
      status,
      body: cleanBody,
      variables: usedKeys,
      variable_fallbacks: cleanFallbacks,
    };

    setSaving(true);
    try {
      const token = getAuthToken(session);
      const res = await safeJsonFetch("/api/call-config", {
        method: editingId ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });

      const record =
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
          const exists = list.some((x) => String(x.id) === String(record.id));
          if (exists) {
            return list.map((x) => (String(x.id) === String(record.id) ? record : x));
          }
          return [record, ...list];
        });
      }

      if (!res?.ok) {
        onNotify?.(
          res?.data?.error ||
            "SMS template updated locally; wire /api/call-config SMS persistence if not yet added."
        );
      } else {
        onNotify?.(
          editingId ? `Updated SMS template "${cleanName}".` : `Created SMS template "${cleanName}".`
        );
        await onReloadAll?.();
      }

      resetForm();
    } catch (err) {
      setErrorMsg(err?.message || "Failed to save SMS template.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(tpl) {
    if (!tpl?.id || deletingId) return;
    setDeletingId(String(tpl.id));
    setErrorMsg("");
    try {
      const token = getAuthToken(session);
      const params = new URLSearchParams({ channel: "sms", id: String(tpl.id) });
      if (projectId) params.set("project_id", String(projectId));

      const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
        method: "DELETE",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      if (typeof onTemplatesChange === "function") {
        onTemplatesChange((prev = []) =>
          (prev || []).filter((x) => String(x.id) !== String(tpl.id))
        );
      }

      if (String(editingId) === String(tpl.id)) {
        resetForm();
      }

      if (!res?.ok) {
        onNotify?.(
          res?.data?.error || `Removed SMS template "${tpl.name || "template"}" from view.`
        );
      } else {
        onNotify?.(`Deleted SMS template "${tpl.name || "template"}".`);
        await onReloadAll?.();
      }
    } catch (err) {
      setErrorMsg(err?.message || "Failed to delete SMS template.");
    } finally {
      setDeletingId("");
    }
  }

  const metrics = getSmsMetrics(body);
  const preview = renderWithFallbacks(body, fallbacks, projectName);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div
        style={{
          padding: 16,
          borderRadius: 10,
          border: "1px solid #e2e8f0",
          background: "#ffffff",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            marginBottom: 12,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16, color: "#0f172a" }}>
              {editingId ? "Edit SMS Template" : "Create SMS Template"}
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>
              Campaign: <strong>{projectName || "Selected Campaign"}</strong> • Insert{" "}
              <code>{"{{variable}}"}</code> tokens and set default fallback values.
            </p>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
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

        <form onSubmit={handleSave} style={{ display: "grid", gap: 12 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
              gap: 12,
            }}
          >
            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Template Name *
              <input
                type="text"
                placeholder="e.g. Callback Confirmation SMS"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!canManageCampaign}
                required
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              Sender ID
              <input
                type="text"
                maxLength={11}
                placeholder="e.g. S2CCRM"
                value={senderId}
                onChange={(e) => setSenderId(e.target.value)}
                disabled={!canManageCampaign}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              DLT / Template ID
              <input
                type="text"
                placeholder="Optional DLT / gateway ID"
                value={dltTemplateId}
                onChange={(e) => setDltTemplateId(e.target.value)}
                disabled={!canManageCampaign}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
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
                disabled={!canManageCampaign}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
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

          <div style={{ display: "grid", gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Insert Variables
            </span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {availableVariables.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  disabled={!canManageCampaign}
                  onClick={() => insertVariableAtCursor(v.key)}
                  style={{
                    padding: "4px 9px",
                    borderRadius: 999,
                    border: "1px solid #cbd5e1",
                    background: v.isCustom ? "#ecfdf5" : "#f8fafc",
                    color: v.isCustom ? "#047857" : "#1e293b",
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: canManageCampaign ? "pointer" : "not-allowed",
                  }}
                >
                  + {v.label} ({`{{${v.key}}}`})
                </button>
              ))}
            </div>
          </div>

          <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
            <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>SMS Template Body *</span>
              <span style={{ color: "#64748b", fontWeight: 500 }}>
                {metrics.length} chars • {metrics.segments}{" "}
                {metrics.segments === 1 ? "segment" : "segments"}
              </span>
            </span>
            <textarea
              ref={bodyRef}
              rows={4}
              placeholder="Hi {{lead_name}}, {{agent_name}} from {{company}} called regarding {{campaign_name}}."
              value={body}
              onChange={(e) => setBody(e.target.value)}
              disabled={!canManageCampaign}
              required
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                fontSize: 13,
                lineHeight: 1.45,
                resize: "vertical",
              }}
            />
          </label>

          {usedKeys.length > 0 && (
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
              <div style={{ fontSize: 12, fontWeight: 700, color: "#0f172a" }}>
                Default Fallback Values
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                  gap: 10,
                }}
              >
                {usedKeys.map((k) => (
                  <label
                    key={k}
                    style={{ display: "grid", gap: 3, fontSize: 11, fontWeight: 600 }}
                  >
                    <code>{`{{${k}}}`}</code>
                    <input
                      type="text"
                      placeholder={`Fallback for ${k}`}
                      value={fallbacks?.[k] ?? ""}
                      onChange={(e) =>
                        setFallbacks((prev) => ({ ...prev, [k]: e.target.value }))
                      }
                      disabled={!canManageCampaign}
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

          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "#f8fafc",
              border: "1px solid #e2e8f0",
              display: "grid",
              gap: 4,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>
              PREVIEW {senderId ? `• Sender: ${senderId.toUpperCase()}` : ""}
            </div>
            <div style={{ fontSize: 13, color: "#0f172a", whiteSpace: "pre-wrap" }}>
              {preview || "Preview will appear here."}
            </div>
          </div>

          {errorMsg && (
            <div style={{ fontSize: 12, fontWeight: 600, color: "#b91c1c" }}>{errorMsg}</div>
          )}

          {canManageCampaign && (
            <div>
              <button
                type="submit"
                disabled={saving}
                style={{
                  padding: "8px 16px",
                  borderRadius: 8,
                  border: "1px solid #047857",
                  background: "#059669",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: saving ? "not-allowed" : "pointer",
                }}
              >
                {saving ? "Saving..." : editingId ? "Update SMS Template" : "Save SMS Template"}
              </button>
            </div>
          )}
        </form>
      </div>

      <div
        style={{
          padding: 16,
          borderRadius: 10,
          border: "1px solid #e2e8f0",
          background: "#ffffff",
          display: "grid",
          gap: 10,
        }}
      >
        <h4 style={{ margin: 0, fontSize: 14, color: "#0f172a" }}>
          Saved SMS Templates ({filteredTemplates.length})
        </h4>

        {filteredTemplates.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "#64748b" }}>
            No SMS templates configured for this campaign yet.
          </p>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            {filteredTemplates.map((tpl, idx) => {
              const id = tpl.id || `sms-${idx}`;
              const tplName = tpl.name || tpl.template_name || `SMS Template ${idx + 1}`;
              const tplBody = tpl.body || tpl.message || tpl.content || "";
              const tplStatus = String(tpl.status || "active").toLowerCase();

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
                  <div style={{ display: "grid", gap: 4, maxWidth: 760 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 13 }}>{tplName}</strong>
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background: tplStatus === "active" ? "#dcfce7" : "#e2e8f0",
                          color: tplStatus === "active" ? "#166534" : "#475569",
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
                          DLT: <code>{tpl.dlt_template_id}</code>
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: "#334155", whiteSpace: "pre-wrap" }}>
                      {tplBody}
                    </div>
                  </div>

                  {canManageCampaign && (
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => handleEdit(tpl)}
                        style={{
                          padding: "5px 10px",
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
                        disabled={deletingId === String(id)}
                        onClick={() => handleDelete(tpl)}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 7,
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
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
