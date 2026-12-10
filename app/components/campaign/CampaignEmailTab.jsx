"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
      if (parsed?.currentSession?.access_token) {
        return parsed.currentSession.access_token;
      }
    }
  } catch {
    // ignore storage errors
  }
  return "";
}

function getItemProjectId(item) {
  return item?.project_id || item?.campaign_id || item?.projectId || "";
}

function normalizeEmailTemplate(item, fallback = {}) {
  if (!item || typeof item !== "object") return null;
  const resolvedName = String(
    item.name || item.template_name || fallback.name || ""
  ).trim();
  const resolvedBody = String(
    item.body ?? item.html_body ?? item.content ?? fallback.body ?? ""
  );
  const isActive =
    item.is_active !== undefined
      ? Boolean(item.is_active)
      : item.status
      ? String(item.status).toLowerCase() === "active"
      : fallback.status
      ? String(fallback.status).toLowerCase() === "active"
      : true;

  return {
    ...fallback,
    ...item,
    id: item.id || item.template_id || fallback.id || `email-${Date.now()}`,
    name: resolvedName,
    template_name: resolvedName,
    project_id: item.project_id || item.campaign_id || fallback.project_id || "",
    campaign_id: item.campaign_id || item.project_id || fallback.campaign_id || "",
    from_name: item.from_name ?? item.sender_name ?? fallback.from_name ?? "",
    reply_to:
      item.reply_to || item.reply_to_email || fallback.reply_to || "",
    status: item.status || (isActive ? "active" : "inactive"),
    is_active: isActive,
    subject: String(item.subject ?? fallback.subject ?? ""),
    body: resolvedBody,
    variable_fallbacks:
      item.variable_fallbacks && typeof item.variable_fallbacks === "object"
        ? item.variable_fallbacks
        : item.variable_defaults && typeof item.variable_defaults === "object"
        ? item.variable_defaults
        : fallback.variable_fallbacks || {},
  };
}

function extractVariables(...texts) {
  const seen = new Set();
  const keys = [];
  for (const text of texts) {
    const matches = [
      ...String(text || "").matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g),
    ];
    for (const m of matches) {
      const key = String(m[1] || "").trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }
  return keys;
}

function renderWithFallbacks(text = "", fallbacks = {}, campaignName = "") {
  const sample = {
    ...SAMPLE_VALUES,
    campaign_name: campaignName || SAMPLE_VALUES.campaign_name,
  };
  return String(text || "").replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (_match, rawKey) => {
      const key = String(rawKey || "").trim();
      const fb = fallbacks?.[key];
      if (fb !== undefined && String(fb).trim() !== "") return String(fb);
      if (sample[key] !== undefined && String(sample[key]).trim() !== "") {
        return String(sample[key]);
      }
      return `[${key}]`;
    }
  );
}

function applyTemplatesUpdate(onTemplatesChange, updaterOrList) {
  if (typeof onTemplatesChange !== "function") return;
  try {
    onTemplatesChange((prev = []) => {
      const base = Array.isArray(prev) ? prev : [];
      return typeof updaterOrList === "function"
        ? updaterOrList(base)
        : updaterOrList;
    });
  } catch {
    if (typeof updaterOrList !== "function") {
      onTemplatesChange(updaterOrList);
    }
  }
}

export default function CampaignEmailTab({
  session,
  profile,
  campaign,
  selectedTenantScope = "",
  callFields = [],
  emailTemplates = [],
  canManageCampaign = true,
  onTemplatesChange,
  onReloadAll,
  onNotify,
}) {
  const subjectRef = useRef(null);
  const bodyRef = useRef(null);
  const activeTargetRef = useRef("body");

  const projectId = String(campaign?.id || "").trim();
  const projectName = campaign?.name || "";
  const effectiveTenantId = String(
    selectedTenantScope || campaign?.tenant_id || profile?.tenant_id || ""
  ).trim();

  const [fetchedTemplates, setFetchedTemplates] = useState([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [name, setName] = useState("");
  const [fromName, setFromName] = useState("");
  const [replyTo, setReplyTo] = useState("");
  const [status, setStatus] = useState("active");
  const [subject, setSubject] = useState("");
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
      const rawKey = String(
        f?.field_key || f?.key || f?.name || f?.label || ""
      )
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

  const fetchEmailTemplates = useCallback(
    async ({ signal = null } = {}) => {
      if (!projectId && !effectiveTenantId) {
        setFetchedTemplates([]);
        return [];
      }

      setLoadingTemplates(true);
      try {
        const params = new URLSearchParams();
        if (projectId) {
          params.set("project_id", projectId);
          params.set("campaign_id", projectId);
        }
        if (effectiveTenantId) {
          params.set("tenant_id", effectiveTenantId);
        }

        const token = getAuthToken(session);
        const res = await fetch(`/api/email-templates?${params.toString()}`, {
          method: "GET",
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(effectiveTenantId ? { "x-tenant-id": effectiveTenantId } : {}),
          },
          cache: "no-store",
          signal: signal || undefined,
        });

        const data = await res.json().catch(() => ({}));
        if (signal?.aborted) return [];
        if (!res.ok) return [];

        const rawList = Array.isArray(data?.templates)
          ? data.templates
          : Array.isArray(data?.email_templates)
          ? data.email_templates
          : Array.isArray(data?.data)
          ? data.data
          : [];

        const normalized = rawList
          .map((item) => normalizeEmailTemplate(item))
          .filter(Boolean);

        setFetchedTemplates(normalized);
        applyTemplatesUpdate(onTemplatesChange, normalized);
        return normalized;
      } catch (err) {
        if (err?.name === "AbortError" || signal?.aborted) return [];
        return [];
      } finally {
        if (!signal?.aborted) {
          setLoadingTemplates(false);
        }
      }
    },
    [projectId, effectiveTenantId, session, onTemplatesChange]
  );

  useEffect(() => {
    setErrorMsg("");
    const controller = new AbortController();
    fetchEmailTemplates({ signal: controller.signal });
    return () => controller.abort();
  }, [projectId, effectiveTenantId, fetchEmailTemplates]);

  const mergedTemplates = useMemo(() => {
    const propList = Array.isArray(emailTemplates) ? emailTemplates : [];
    const byId = new Map();

    for (const item of fetchedTemplates) {
      const norm = normalizeEmailTemplate(item);
      if (norm?.id) {
        byId.set(String(norm.id), norm);
      }
    }
    for (const item of propList) {
      const norm = normalizeEmailTemplate(item);
      if (norm?.id) {
        const existing = byId.get(String(norm.id));
        byId.set(String(norm.id), existing ? { ...existing, ...norm } : norm);
      }
    }

    return Array.from(byId.values());
  }, [fetchedTemplates, emailTemplates]);

  const filteredTemplates = useMemo(() => {
    if (!projectId) return mergedTemplates;
    return mergedTemplates.filter((t) => {
      const pid = getItemProjectId(t);
      return !pid || String(pid) === String(projectId);
    });
  }, [mergedTemplates, projectId]);

  const usedKeys = useMemo(() => {
    const tokenKeys = extractVariables(subject, body);
    const fbKeys = Object.keys(fallbacks || {}).filter(
      (k) => String(fallbacks[k] || "").trim() !== ""
    );
    return Array.from(new Set([...tokenKeys, ...fbKeys]));
  }, [subject, body, fallbacks]);

  function resetForm() {
    setEditingId("");
    setName("");
    setFromName("");
    setReplyTo("");
    setStatus("active");
    setSubject("");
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
    setFromName(tpl.from_name || tpl.sender_name || "");
    setReplyTo(tpl.reply_to || tpl.reply_to_email || "");
    setStatus(String(tpl.status || (tpl.is_active === false ? "inactive" : "active")).toLowerCase());
    setSubject(tpl.subject || "");
    setBody(tpl.body || tpl.html_body || tpl.content || "");
    const fbSource =
      tpl.variable_fallbacks && typeof tpl.variable_fallbacks === "object"
        ? tpl.variable_fallbacks
        : tpl.variable_defaults && typeof tpl.variable_defaults === "object"
        ? tpl.variable_defaults
        : null;
    setFallbacks(
      fbSource
        ? { ...fbSource }
        : {
            lead_name: "there",
            company: "your company",
            agent_name: "our team",
          }
    );
    setErrorMsg("");
  }

  function insertVariableIntoField(key) {
    const token = `{{${key}}}`;
    setFallbacks((prev) => {
      if (prev[key] !== undefined) return prev;
      const meta = availableVariables.find((v) => v.key === key);
      return { ...prev, [key]: meta?.fallback || "" };
    });

    if (activeTargetRef.current === "subject") {
      const el = subjectRef.current;
      if (!el || typeof el.selectionStart !== "number") {
        setSubject((prev) => (prev ? `${prev} ${token}` : token));
        return;
      }
      const start = el.selectionStart;
      const end = el.selectionEnd ?? start;
      setSubject(`${subject.slice(0, start)}${token}${subject.slice(end)}`);
      requestAnimationFrame(() => {
        el.focus();
        const pos = start + token.length;
        el.setSelectionRange(pos, pos);
      });
      return;
    }

    const el = bodyRef.current;
    if (!el || typeof el.selectionStart !== "number") {
      setBody((prev) => (prev ? `${prev} ${token}` : token));
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd ?? start;
    setBody(`${body.slice(0, start)}${token}${body.slice(end)}`);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  }

  async function handleSave(e) {
    e.preventDefault();
    if (!canManageCampaign) {
      setErrorMsg("You do not have permission to manage Email templates.");
      return;
    }
    if (saving) return;
    setErrorMsg("");

    const cleanName = name.trim();
    const cleanSubject = subject.trim();
    const cleanBody = body.trim();
    if (!cleanName) {
      setErrorMsg("Template name is required.");
      return;
    }
    if (!cleanSubject) {
      setErrorMsg("Email subject is required.");
      return;
    }
    if (!cleanBody) {
      setErrorMsg("Email body is required.");
      return;
    }

    const cleanFallbacks = {};
    for (const k of usedKeys) {
      cleanFallbacks[k] = String(fallbacks?.[k] ?? "").trim();
    }

    const payload = {
      channel: "email",
      template_type: "email",
      id: editingId || undefined,
      project_id: projectId || undefined,
      campaign_id: projectId || undefined,
      tenant_id: effectiveTenantId || undefined,
      name: cleanName,
      template_name: cleanName,
      from_name: fromName.trim() || null,
      reply_to: replyTo.trim() || null,
      reply_to_email: replyTo.trim() || null,
      status,
      is_active: status === "active",
      subject: cleanSubject,
      body: cleanBody,
      variables: usedKeys,
      variable_fallbacks: cleanFallbacks,
      variable_defaults: cleanFallbacks,
    };

    setSaving(true);
    try {
      const token = getAuthToken(session);
      const res = await safeJsonFetch("/api/call-config", {
        method: editingId ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(effectiveTenantId ? { "x-tenant-id": effectiveTenantId } : {}),
        },
        body: JSON.stringify(payload),
      });

      const rawRecord =
        res?.data?.email_template ||
        res?.data?.template ||
        res?.data?.item || {
          ...payload,
          id: editingId || res?.data?.id || `email-${Date.now()}`,
          updated_at: new Date().toISOString(),
        };

      const record = normalizeEmailTemplate(rawRecord, payload);

      if (record) {
        setFetchedTemplates((prev) => {
          const exists = prev.some((x) => String(x.id) === String(record.id));
          return exists
            ? prev.map((x) => (String(x.id) === String(record.id) ? record : x))
            : [record, ...prev];
        });

        applyTemplatesUpdate(onTemplatesChange, (list) => {
          const exists = list.some((x) => String(x.id) === String(record.id));
          if (exists) {
            return list.map((x) =>
              String(x.id) === String(record.id) ? record : x
            );
          }
          return [record, ...list];
        });
      }

      if (!res?.ok) {
        onNotify?.(
          res?.data?.error ||
            "Email template updated locally; wire /api/call-config Email persistence if not yet added."
        );
      } else {
        onNotify?.(
          editingId
            ? `Updated Email template "${cleanName}".`
            : `Created Email template "${cleanName}".`
        );
        await fetchEmailTemplates();
        await onReloadAll?.();
      }

      resetForm();
    } catch (err) {
      setErrorMsg(err?.message || "Failed to save Email template.");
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
      const params = new URLSearchParams({
        channel: "email",
        id: String(tpl.id),
      });
      if (projectId) params.set("project_id", String(projectId));
      if (effectiveTenantId) params.set("tenant_id", String(effectiveTenantId));

      const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
        method: "DELETE",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(effectiveTenantId ? { "x-tenant-id": effectiveTenantId } : {}),
        },
      });

      setFetchedTemplates((prev) =>
        prev.filter((x) => String(x.id) !== String(tpl.id))
      );

      applyTemplatesUpdate(onTemplatesChange, (list) =>
        list.filter((x) => String(x.id) !== String(tpl.id))
      );

      if (String(editingId) === String(tpl.id)) {
        resetForm();
      }

      if (!res?.ok) {
        onNotify?.(
          res?.data?.error ||
            `Removed Email template "${tpl.name || "template"}" from view.`
        );
      } else {
        onNotify?.(`Deleted Email template "${tpl.name || "template"}".`);
        await fetchEmailTemplates();
        await onReloadAll?.();
      }
    } catch (err) {
      setErrorMsg(err?.message || "Failed to delete Email template.");
    } finally {
      setDeletingId("");
    }
  }

  const previewSubject = renderWithFallbacks(subject, fallbacks, projectName);
  const previewBody = renderWithFallbacks(body, fallbacks, projectName);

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
              {editingId ? "Edit Email Template" : "Create Email Template"}
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>
              Campaign: <strong>{projectName || "Selected Campaign"}</strong> • Click
              a field (Subject or Body) then insert <code>{"{{variable}}"}</code>{" "}
              tokens.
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
            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              Template Name *
              <input
                type="text"
                placeholder="e.g. Proposal Follow-Up Email"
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

            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              From Name
              <input
                type="text"
                placeholder="e.g. {{agent_name}} at {{company}}"
                value={fromName}
                onChange={(e) => setFromName(e.target.value)}
                disabled={!canManageCampaign}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                }}
              />
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
              Reply-To Email
              <input
                type="email"
                placeholder="e.g. sales@company.com"
                value={replyTo}
                onChange={(e) => setReplyTo(e.target.value)}
                disabled={!canManageCampaign}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                }}
              />
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
            >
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
                  onClick={() => insertVariableIntoField(v.key)}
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

          <label
            style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
          >
            Subject Line *
            <input
              ref={subjectRef}
              type="text"
              placeholder="e.g. Following up with {{lead_name}} — {{campaign_name}}"
              value={subject}
              onFocus={() => {
                activeTargetRef.current = "subject";
              }}
              onChange={(e) => setSubject(e.target.value)}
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

          <label
            style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
          >
            Email Body *
            <textarea
              ref={bodyRef}
              rows={6}
              placeholder={
                "Hello {{lead_name}},\n\nThank you for connecting with {{agent_name}} from {{company}}.\n\nBest regards,\n{{agent_name}}"
              }
              value={body}
              onFocus={() => {
                activeTargetRef.current = "body";
              }}
              onChange={(e) => setBody(e.target.value)}
              disabled={!canManageCampaign}
              required
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                fontSize: 13,
                lineHeight: 1.5,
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
                    style={{
                      display: "grid",
                      gap: 3,
                      fontSize: 11,
                      fontWeight: 600,
                    }}
                  >
                    <code>{`{{${k}}}`}</code>
                    <input
                      type="text"
                      placeholder={`Fallback for ${k}`}
                      value={fallbacks?.[k] ?? ""}
                      onChange={(e) =>
                        setFallbacks((prev) => ({
                          ...prev,
                          [k]: e.target.value,
                        }))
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
              gap: 6,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>
              EMAIL PREVIEW
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
              Subject: {previewSubject || "—"}
            </div>
            <div
              style={{ fontSize: 13, color: "#334155", whiteSpace: "pre-wrap" }}
            >
              {previewBody || "Email body preview will appear here."}
            </div>
          </div>

          {errorMsg && (
            <div style={{ fontSize: 12, fontWeight: 600, color: "#b91c1c" }}>
              {errorMsg}
            </div>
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
                {saving
                  ? "Saving..."
                  : editingId
                  ? "Update Email Template"
                  : "Save Email Template"}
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
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
          }}
        >
          <h4 style={{ margin: 0, fontSize: 14, color: "#0f172a" }}>
            Saved Email Templates ({filteredTemplates.length})
          </h4>
          <button
            type="button"
            onClick={() => fetchEmailTemplates()}
            disabled={loadingTemplates}
            style={{
              padding: "4px 10px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              color: "#334155",
              fontSize: 11,
              fontWeight: 600,
              cursor: loadingTemplates ? "not-allowed" : "pointer",
            }}
          >
            {loadingTemplates ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {loadingTemplates && filteredTemplates.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "#64748b" }}>
            Loading Email templates...
          </p>
        ) : filteredTemplates.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "#64748b" }}>
            No Email templates configured for this campaign yet.
          </p>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            {filteredTemplates.map((tpl, idx) => {
              const id = tpl.id || `email-${idx}`;
              const tplName =
                tpl.name || tpl.template_name || `Email Template ${idx + 1}`;
              const tplStatus = String(
                tpl.status || (tpl.is_active === false ? "inactive" : "active")
              ).toLowerCase();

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
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <strong style={{ fontSize: 13 }}>{tplName}</strong>
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background:
                            tplStatus === "active" ? "#dcfce7" : "#e2e8f0",
                          color:
                            tplStatus === "active" ? "#166534" : "#475569",
                        }}
                      >
                        {tplStatus}
                      </span>
                      {(tpl.reply_to || tpl.reply_to_email) && (
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          Reply-To:{" "}
                          <code>{tpl.reply_to || tpl.reply_to_email}</code>
                        </span>
                      )}
                    </div>
                    {tpl.subject && (
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: "#0f172a",
                        }}
                      >
                        Subject: {tpl.subject}
                      </div>
                    )}
                    <div
                      style={{
                        fontSize: 12,
                        color: "#334155",
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {tpl.body || tpl.html_body || tpl.content || ""}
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
                          cursor:
                            deletingId === String(id)
                              ? "not-allowed"
                              : "pointer",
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
