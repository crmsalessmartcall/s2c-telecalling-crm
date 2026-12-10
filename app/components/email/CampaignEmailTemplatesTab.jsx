"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_VARIABLE_PLACEHOLDERS,
  WhatsAppTemplateVariableConfigurator,
  getAllowedTemplateVariables,
  renderTemplateText,
} from "@/lib/whatsappHelper";

const EMPTY_FORM = {
  id: null,
  name: "",
  from_name: "",
  reply_to_email: "",
  subject: "",
  body: "",
  is_active: true,
};

function normalizeTemplateItem(tpl, fallback = {}) {
  if (!tpl || typeof tpl !== "object") return null;
  const resolvedName = String(
    tpl.name || tpl.template_name || fallback.name || ""
  ).trim();
  const resolvedSubject = String(tpl.subject ?? fallback.subject ?? "").trim();
  const resolvedBody = String(
    tpl.body ?? tpl.content ?? tpl.message ?? fallback.body ?? ""
  );
  const resolvedId =
    tpl.id ||
    tpl.template_id ||
    fallback.id ||
    `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    ...fallback,
    ...tpl,
    id: resolvedId,
    name: resolvedName,
    template_name: resolvedName,
    from_name: String(tpl.from_name ?? fallback.from_name ?? "").trim(),
    reply_to_email: String(
      tpl.reply_to_email ?? fallback.reply_to_email ?? ""
    ).trim(),
    subject: resolvedSubject,
    body: resolvedBody,
    is_active:
      tpl.is_active !== undefined
        ? Boolean(tpl.is_active)
        : fallback.is_active !== undefined
        ? Boolean(fallback.is_active)
        : true,
  };
}

export default function CampaignEmailTemplatesTab({
  projectId,
  campaign = null,
  callFields = [],
  forms = [],
  authHeaders = {},
  onTemplatesChange = null,
}) {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [isEditing, setIsEditing] = useState(false);
  const [notice, setNotice] = useState(null);
  const [lastCreatedId, setLastCreatedId] = useState(null);
  const [variableDefaults, setVariableDefaults] = useState({});

  const bodyTextareaRef = useRef(null);
  const authHeadersRef = useRef(authHeaders);
  const onTemplatesChangeRef = useRef(onTemplatesChange);

  useEffect(() => {
    authHeadersRef.current = authHeaders || {};
  }, [authHeaders]);

  useEffect(() => {
    onTemplatesChangeRef.current = onTemplatesChange;
  }, [onTemplatesChange]);

  const notify = useCallback((type, message) => {
    setNotice({ type, message });
  }, []);

  const campaignId = campaign?.id || "";
  const campaignName = campaign?.name || "";
  const tenantId =
    campaign?.tenant_id ||
    campaign?.tenantId ||
    authHeaders?.["x-tenant-id"] ||
    "";

  const syncTemplates = useCallback((nextList) => {
    const cleanList = Array.isArray(nextList) ? nextList : [];
    setTemplates(cleanList);
    if (typeof onTemplatesChangeRef.current === "function") {
      onTemplatesChangeRef.current(cleanList);
    }
  }, []);

  const allowedVariables = useMemo(
    () =>
      getAllowedTemplateVariables({
        callFields,
        forms,
        campaign: campaign || (projectId ? { id: projectId } : null),
        customDefaults: variableDefaults,
      }),
    [callFields, forms, campaign, projectId, variableDefaults]
  );

  const mergedDefaultsMap = useMemo(() => {
    const out = { ...DEFAULT_VARIABLE_PLACEHOLDERS };
    for (const item of allowedVariables) {
      out[item.key] = item.defaultValue;
    }
    for (const [k, v] of Object.entries(variableDefaults || {})) {
      out[k] = v;
    }
    return out;
  }, [allowedVariables, variableDefaults]);

  const livePreview = useMemo(() => {
    if (!form.body.trim()) return "";
    return renderTemplateText(
      form.body,
      {
        campaign_name: campaignName || "",
        campaign: campaignName || "",
        campaign_id: String(projectId || campaignId || ""),
      },
      {
        allowedKeys: allowedVariables.map((v) => v.key),
        defaultValues: mergedDefaultsMap,
      }
    );
  }, [
    form.body,
    campaignName,
    campaignId,
    projectId,
    allowedVariables,
    mergedDefaultsMap,
  ]);

  const loadTemplates = useCallback(
    async ({ signal = null, clearNotice = true, preserveExisting = false } = {}) => {
      if (!projectId) {
        syncTemplates([]);
        return;
      }

      setLoading(true);
      if (clearNotice) setNotice(null);

      try {
        const params = new URLSearchParams({
          project_id: String(projectId),
          campaign_id: String(projectId),
        });
        if (tenantId) {
          params.set("tenant_id", String(tenantId));
        }

        const res = await fetch(`/api/email-templates?${params.toString()}`, {
          method: "GET",
          headers: { ...(authHeadersRef.current || {}) },
          cache: "no-store",
          signal: signal || undefined,
        });

        const data = await res.json().catch(() => ({}));
        if (signal?.aborted) return;

        if (!res.ok) {
          throw new Error(
            data?.error ||
              data?.message ||
              `Failed to load Email templates (${res.status})`
          );
        }

        const rawList = Array.isArray(data?.templates)
          ? data.templates
          : Array.isArray(data?.email_templates)
          ? data.email_templates
          : [];

        const normalizedList = rawList
          .map((item) => normalizeTemplateItem(item))
          .filter(Boolean);

        if (normalizedList.length > 0 || !preserveExisting) {
          syncTemplates(normalizedList);
        }
      } catch (err) {
        if (err?.name === "AbortError" || signal?.aborted) return;
        if (!preserveExisting) {
          syncTemplates([]);
        }
        notify("error", err?.message || "Unable to load Email templates.");
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [projectId, tenantId, notify, syncTemplates]
  );

  useEffect(() => {
    if (!projectId) {
      syncTemplates([]);
      return;
    }
    const controller = new AbortController();
    loadTemplates({ signal: controller.signal, clearNotice: true });
    return () => controller.abort();
  }, [projectId, loadTemplates, syncTemplates]);

  const handleInsertVariable = useCallback((token) => {
    if (!token) return;
    const el = bodyTextareaRef.current;
    if (
      el &&
      typeof el.selectionStart === "number" &&
      typeof el.selectionEnd === "number"
    ) {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      setForm((prev) => {
        const current = prev.body || "";
        return {
          ...prev,
          body: current.slice(0, start) + token + current.slice(end),
        };
      });
      requestAnimationFrame(() => {
        el.focus();
        const cursor = start + token.length;
        el.setSelectionRange(cursor, cursor);
      });
      return;
    }

    setForm((prev) => ({
      ...prev,
      body: prev.body
        ? `${prev.body}${prev.body.endsWith(" ") ? "" : " "}${token}`
        : token,
    }));
  }, []);

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setIsEditing(false);
  };

  const handleEdit = (tpl) => {
    if (tpl?.variable_defaults && typeof tpl.variable_defaults === "object") {
      setVariableDefaults((prev) => ({ ...prev, ...tpl.variable_defaults }));
    }
    setForm({
      id: tpl.id,
      name: tpl.name || tpl.template_name || "",
      from_name: tpl.from_name || "",
      reply_to_email: tpl.reply_to_email || "",
      subject: tpl.subject || "",
      body: tpl.body || "",
      is_active: tpl.is_active !== false,
    });
    setIsEditing(true);
    setNotice(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!projectId) {
      notify("error", "No campaign/project selected.");
      return;
    }

    const trimmedName = form.name.trim();
    const trimmedSubject = form.subject.trim();
    const trimmedBody = form.body.trim();
    if (!trimmedName || !trimmedSubject || !trimmedBody) {
      notify(
        "error",
        "Template name, subject line, and email body are required."
      );
      return;
    }

    setSaving(true);
    setNotice(null);

    const requestPayload = {
      ...(isEditing && form.id ? { id: form.id } : {}),
      ...(tenantId ? { tenant_id: tenantId } : {}),
      project_id: projectId,
      campaign_id: projectId,
      name: trimmedName,
      template_name: trimmedName,
      from_name: form.from_name.trim(),
      reply_to_email: form.reply_to_email.trim(),
      subject: trimmedSubject,
      body: trimmedBody,
      is_active: Boolean(form.is_active),
      variable_defaults: mergedDefaultsMap,
    };

    try {
      const isUpdate = Boolean(isEditing && form.id);
      const res = await fetch("/api/email-templates", {
        method: isUpdate ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authHeadersRef.current || {}),
        },
        body: JSON.stringify(requestPayload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.error || data?.message || "Failed to save Email template"
        );
      }

      const rawSaved =
        data?.template ||
        data?.item ||
        (data?.data && typeof data.data === "object" && !Array.isArray(data.data)
          ? data.data
          : null) || {
          ...requestPayload,
          id: data?.id || form.id,
        };

      const savedItem = normalizeTemplateItem(rawSaved, requestPayload);
      const displayedName =
        savedItem?.name || data?.created_template_name || trimmedName;

      if (savedItem) {
        setTemplates((prev) => {
          const exists = prev.some((t) => String(t.id) === String(savedItem.id));
          const updated = exists
            ? prev.map((t) =>
                String(t.id) === String(savedItem.id) ? savedItem : t
              )
            : [...prev, savedItem];
          if (typeof onTemplatesChangeRef.current === "function") {
            onTemplatesChangeRef.current(updated);
          }
          return updated;
        });
        if (!isUpdate) {
          setLastCreatedId(savedItem.id);
        }
      }

      resetForm();
      await loadTemplates({ clearNotice: false, preserveExisting: true });
      notify(
        "success",
        isUpdate
          ? `Email template "${displayedName}" updated.`
          : `Created Email template: "${displayedName}".`
      );
    } catch (err) {
      notify("error", err?.message || "Unable to save Email template.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!id) return;
    setDeletingId(id);
    setNotice(null);

    try {
      const params = new URLSearchParams({ id: String(id) });
      if (tenantId) {
        params.set("tenant_id", String(tenantId));
      }
      if (projectId) {
        params.set("project_id", String(projectId));
      }

      const res = await fetch(`/api/email-templates?${params.toString()}`, {
        method: "DELETE",
        headers: { ...(authHeadersRef.current || {}) },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.error || data?.message || "Failed to delete Email template"
        );
      }
      if (String(form.id) === String(id)) resetForm();
      if (String(lastCreatedId) === String(id)) setLastCreatedId(null);
      await loadTemplates({ clearNotice: false });
      notify("success", "Email template deleted.");
    } catch (err) {
      notify("error", err?.message || "Unable to delete Email template.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div
          role="alert"
          className={`rounded border px-3 py-2 text-sm ${
            notice.type === "error"
              ? "border-red-300 bg-red-50 text-red-800"
              : "border-emerald-300 bg-emerald-50 text-emerald-800"
          }`}
        >
          {notice.message}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-lg border border-slate-200 bg-white p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-800">
              {isEditing ? "Edit Email Template" : "Create Email Template"}
            </h3>
            {campaignName && (
              <p className="text-xs text-slate-500">
                Campaign:{" "}
                <strong className="text-slate-700">{campaignName}</strong>
              </p>
            )}
          </div>
          {isEditing && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs text-slate-600 underline hover:text-slate-900"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Template Name *
            </label>
            <input
              type="text"
              value={form.name}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="e.g., Prospect Follow Up"
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-800"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              From Name
            </label>
            <input
              type="text"
              value={form.from_name}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, from_name: e.target.value }))
              }
              placeholder="e.g., Campaign Team"
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-800"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Reply-To Email
            </label>
            <input
              type="email"
              value={form.reply_to_email}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  reply_to_email: e.target.value,
                }))
              }
              placeholder="e.g., team@example.com"
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-800"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Subject Line *
            </label>
            <input
              type="text"
              value={form.subject}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, subject: e.target.value }))
              }
              placeholder="Follow up with {{customer_name}}"
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-800"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Email Body *
          </label>
          <textarea
            ref={bodyTextareaRef}
            rows={5}
            value={form.body}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, body: e.target.value }))
            }
            placeholder="Hi {{customer_name}}, following up regarding {{campaign_name}}..."
            className="w-full rounded border border-slate-300 px-3 py-2 text-sm text-slate-800"
          />
        </div>

        {livePreview && (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <div className="mb-1 font-semibold text-slate-800">Preview:</div>
            <p className="whitespace-pre-wrap">{livePreview}</p>
          </div>
        )}

        <WhatsAppTemplateVariableConfigurator
          callFields={callFields}
          forms={forms}
          campaign={campaign || (projectId ? { id: projectId } : null)}
          variableDefaults={mergedDefaultsMap}
          onChangeVariableDefaults={setVariableDefaults}
          onInsertVariable={handleInsertVariable}
        />

        <div className="flex items-center justify-between pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={Boolean(form.is_active)}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, is_active: e.target.checked }))
              }
            />
            Active template
          </label>

          <button
            type="submit"
            disabled={saving || !projectId}
            className="rounded bg-blue-700 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-blue-600 disabled:opacity-50"
          >
            {saving
              ? "Saving..."
              : isEditing
              ? "Update Email Template"
              : "Save Email Template"}
          </button>
        </div>
      </form>

      <div className="space-y-2">
        <h4 className="text-sm font-semibold text-slate-800">
          Saved Email Templates ({templates.length})
        </h4>
        {loading && templates.length === 0 ? (
          <p className="text-xs text-slate-500">Loading Email templates...</p>
        ) : templates.length === 0 ? (
          <p className="rounded border border-dashed border-slate-300 p-4 text-xs text-slate-500">
            No Email templates configured for this campaign yet.
          </p>
        ) : (
          templates.map((tpl) => {
            const tplName = tpl.name || tpl.template_name || "Untitled Template";
            const isJustCreated =
              lastCreatedId && String(tpl.id) === String(lastCreatedId);

            return (
              <div
                key={tpl.id}
                className={`flex flex-col justify-between gap-3 rounded-lg border bg-white p-3 sm:flex-row sm:items-center ${
                  isJustCreated
                    ? "border-emerald-400 ring-1 ring-emerald-200"
                    : "border-slate-200"
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-900">
                      {tplName}
                    </span>
                    {isJustCreated && (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                        Newly Created
                      </span>
                    )}
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
                      Subject: {tpl.subject}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-xs text-slate-600">
                    {tpl.body}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleEdit(tpl)}
                    className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(tpl.id)}
                    disabled={deletingId === tpl.id}
                    className="rounded border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    {deletingId === tpl.id ? "Deleting..." : "Delete"}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
```[cite: 7]

If the list still looks empty after deploying this, check the **Console** or **Network** tab on `GET /api/email-templates`—if `GET /api/email-templates` returns a `400` or `500` error, share that response message and we'll trace it right away.
