"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_VARIABLE_PLACEHOLDERS,
  WhatsAppTemplateVariableConfigurator,
  getAllowedTemplateVariables,
  renderTemplateText,
} from "@/lib/commChannelHelper";
const EMPTY_FORM = {
  id: null,
  name: "",
  category: "general",
  body: "",
  is_active: true,
};

export default function CampaignWhatsAppTemplatesTab({
  projectId,
  campaign = null,
  callFields = [],
  forms = [],
  authHeaders = {},
  onTemplatesChange = null,
  onSaveCampaignDefaults = null,
}) {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [isEditing, setIsEditing] = useState(false);
  const [notice, setNotice] = useState(null);

  const [fetchedCallFields, setFetchedCallFields] = useState([]);
  const [fetchedForms, setFetchedForms] = useState([]);
  const [variableDefaults, setVariableDefaults] = useState(() => ({
    ...(campaign?.whatsapp_variable_defaults &&
    typeof campaign.whatsapp_variable_defaults === "object"
      ? campaign.whatsapp_variable_defaults
      : {}),
  }));

  const bodyTextareaRef = useRef(null);
  const authHeadersRef = useRef(authHeaders);
  const onTemplatesChangeRef = useRef(onTemplatesChange);
  const onSaveCampaignDefaultsRef = useRef(onSaveCampaignDefaults);
  const hydratedDefaultsProjectRef = useRef("");

  useEffect(() => {
    authHeadersRef.current = authHeaders || {};
  }, [authHeaders]);

  useEffect(() => {
    onTemplatesChangeRef.current = onTemplatesChange;
  }, [onTemplatesChange]);

  useEffect(() => {
    onSaveCampaignDefaultsRef.current = onSaveCampaignDefaults;
  }, [onSaveCampaignDefaults]);

  const notify = useCallback((type, message) => {
    setNotice({ type, message });
  }, []);

  const campaignId = campaign?.id || "";
  const campaignName = campaign?.name || "";
  const campaignDefaults = campaign?.whatsapp_variable_defaults;

  const effectiveCampaign = useMemo(() => {
    if (campaign && typeof campaign === "object") {
      return {
        ...campaign,
        id: campaign.id || projectId,
      };
    }
    return projectId ? { id: projectId } : null;
  }, [campaign, projectId]);

  useEffect(() => {
    const key = String(projectId || campaignId || "");
    if (!key) return;
    if (hydratedDefaultsProjectRef.current === key) return;
    if (campaignDefaults && typeof campaignDefaults === "object") {
      hydratedDefaultsProjectRef.current = key;
      setVariableDefaults((prev) => ({
        ...campaignDefaults,
        ...prev,
      }));
    }
  }, [projectId, campaignId, campaignDefaults]);

  useEffect(() => {
    if (!projectId) {
      setFetchedCallFields([]);
      setFetchedForms([]);
      return;
    }

    const controller = new AbortController();
    const headers = { ...(authHeadersRef.current || {}) };

    (async () => {
      try {
        const query = new URLSearchParams({
          project_id: String(projectId),
        }).toString();
        const res = await fetch(`/api/call-config?${query}`, {
          method: "GET",
          headers,
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!controller.signal.aborted && res.ok) {
          const cfList = Array.isArray(data?.callFields)
            ? data.callFields
            : Array.isArray(data?.call_fields)
            ? data.call_fields
            : Array.isArray(data?.fields)
            ? data.fields
            : [];
          const fmList = Array.isArray(data?.forms) ? data.forms : [];
          setFetchedCallFields(cfList);
          setFetchedForms(fmList);
        }
      } catch (err) {
        if (err?.name !== "AbortError") {
          // Ignore if call-config fetch fails; props still apply
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [projectId]);

  const mergedCampaignCallFields = useMemo(() => {
    const targetId = String(projectId || campaignId || "");
    const combined = [...(callFields || []), ...(fetchedCallFields || [])];
    const map = new Map();
    for (const cf of combined) {
      if (!cf?.field_key) continue;
      if (targetId && cf.project_id && String(cf.project_id) !== targetId) {
        continue;
      }
      map.set(String(cf.field_key).trim(), cf);
    }
    return Array.from(map.values());
  }, [callFields, fetchedCallFields, projectId, campaignId]);

  const mergedCampaignForms = useMemo(() => {
    const targetId = String(projectId || campaignId || "");
    const combined = [...(forms || []), ...(fetchedForms || [])];
    const map = new Map();
    for (const fm of combined) {
      if (!fm) continue;
      if (targetId && fm.project_id && String(fm.project_id) !== targetId) {
        continue;
      }
      const key = fm.id || fm.name;
      if (key) map.set(String(key), fm);
    }
    return Array.from(map.values());
  }, [forms, fetchedForms, projectId, campaignId]);

  const allowedVariables = useMemo(
    () =>
      getAllowedTemplateVariables({
        callFields: mergedCampaignCallFields,
        forms: mergedCampaignForms,
        campaign: effectiveCampaign,
        customDefaults: variableDefaults,
      }),
    [
      mergedCampaignCallFields,
      mergedCampaignForms,
      effectiveCampaign,
      variableDefaults,
    ]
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

  const liveFallbackPreview = useMemo(() => {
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
    async ({ signal = null, clearNotice = true } = {}) => {
      if (!projectId) {
        setTemplates([]);
        return;
      }

      setLoading(true);
      if (clearNotice) {
        setNotice(null);
      }

      try {
        const query = new URLSearchParams({
          project_id: String(projectId),
        }).toString();
        const res = await fetch(`/api/whatsapp-templates?${query}`, {
          method: "GET",
          headers: {
            ...(authHeadersRef.current || {}),
          },
          cache: "no-store",
          signal: signal || undefined,
        });

        const data = await res.json().catch(() => ({}));
        if (signal?.aborted) return;

        if (!res.ok) {
          throw new Error(
            data?.error ||
              data?.message ||
              `Failed to load templates (${res.status})`
          );
        }

        const list = Array.isArray(data)
          ? data
          : Array.isArray(data?.templates)
          ? data.templates
          : Array.isArray(data?.data)
          ? data.data
          : [];

        const aggregatedDefaults = {};
        for (const item of list) {
          const savedDefs =
            item?.variable_defaults && typeof item.variable_defaults === "object"
              ? item.variable_defaults
              : item?.default_values && typeof item.default_values === "object"
              ? item.default_values
              : null;
          if (savedDefs) {
            Object.assign(aggregatedDefaults, savedDefs);
          }
        }
        if (Object.keys(aggregatedDefaults).length > 0) {
          setVariableDefaults((prev) => ({
            ...aggregatedDefaults,
            ...prev,
          }));
        }

        setTemplates(list);
        if (typeof onTemplatesChangeRef.current === "function") {
          onTemplatesChangeRef.current(list);
        }
      } catch (err) {
        if (err?.name === "AbortError" || signal?.aborted) return;
        setTemplates([]);
        notify("error", err?.message || "Unable to load WhatsApp templates.");
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [projectId, notify]
  );

  useEffect(() => {
    if (!projectId) {
      setTemplates([]);
      return;
    }
    const controller = new AbortController();
    loadTemplates({ signal: controller.signal, clearNotice: true });
    return () => {
      controller.abort();
    };
  }, [projectId, loadTemplates]);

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
        const nextBody = current.slice(0, start) + token + current.slice(end);
        return { ...prev, body: nextBody };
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
    const savedDefs =
      tpl?.variable_defaults && typeof tpl.variable_defaults === "object"
        ? tpl.variable_defaults
        : tpl?.default_values && typeof tpl.default_values === "object"
        ? tpl.default_values
        : null;

    if (savedDefs) {
      setVariableDefaults((prev) => ({
        ...prev,
        ...savedDefs,
      }));
    }

    setForm({
      id: tpl.id,
      name: tpl.name || tpl.title || "",
      category: tpl.category || "general",
      body: tpl.body || tpl.message || tpl.content || "",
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
    const trimmedBody = form.body.trim();
    if (!trimmedName || !trimmedBody) {
      notify("error", "Template name and message body are required.");
      return;
    }

    setSaving(true);
    setNotice(null);

    try {
      const isUpdate = Boolean(isEditing && form.id);
      const endpoint = isUpdate
        ? `/api/whatsapp-templates?id=${encodeURIComponent(form.id)}`
        : "/api/whatsapp-templates";
      const method = isUpdate ? "PATCH" : "POST";

      const res = await fetch(endpoint, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(authHeadersRef.current || {}),
        },
        body: JSON.stringify({
          ...(isUpdate ? { id: form.id } : {}),
          project_id: projectId,
          campaign_id: projectId,
          name: trimmedName,
          category: form.category || "general",
          body: trimmedBody,
          is_active: Boolean(form.is_active),
          variable_defaults: mergedDefaultsMap,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.error ||
            data?.message ||
            `Failed to save template (${res.status})`
        );
      }

      if (typeof onSaveCampaignDefaultsRef.current === "function") {
        await onSaveCampaignDefaultsRef.current(mergedDefaultsMap);
      }

      resetForm();
      await loadTemplates({ clearNotice: false });
      notify("success", isUpdate ? "Template updated." : "Template created.");
    } catch (err) {
      notify("error", err?.message || "Unable to save WhatsApp template.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!id) return;

    setDeletingId(id);
    setNotice(null);

    try {
      const res = await fetch(
        `/api/whatsapp-templates?id=${encodeURIComponent(id)}`,
        {
          method: "DELETE",
          headers: {
            ...(authHeadersRef.current || {}),
          },
        }
      );

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.error ||
            data?.message ||
            `Failed to delete template (${res.status})`
        );
      }

      if (String(form.id) === String(id)) {
        resetForm();
      }
      await loadTemplates({ clearNotice: false });
      notify("success", "Template deleted.");
    } catch (err) {
      notify("error", err?.message || "Unable to delete WhatsApp template.");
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
              {isEditing ? "Edit WhatsApp Template" : "Create WhatsApp Template"}
            </h3>
            {campaignName && (
              <p className="text-xs text-slate-500">
                Campaign:{" "}
                <strong className="text-slate-700">{campaignName}</strong> (
                {allowedVariables.length} applicable variables)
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
              Template Name
            </label>
            <input
              type="text"
              value={form.name}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="e.g., Welcome Follow-up"
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-800 focus:border-slate-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Category
            </label>
            <select
              value={form.category}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, category: e.target.value }))
              }
              className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 focus:border-slate-500 focus:outline-none"
            >
              <option value="general">General</option>
              <option value="followup">Follow-up</option>
              <option value="greeting">Greeting</option>
              <option value="reminder">Reminder</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Message Body{" "}
            <span className="font-normal text-slate-500">
              (use the variables table below to insert campaign-specific tokens
              &amp; set default fallback values)
            </span>
          </label>
          <textarea
            ref={bodyTextareaRef}
            maxLength={1024}
            rows={4}
            value={form.body}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, body: e.target.value }))
            }
            placeholder="Hi {{customer_name}}, following up regarding {{campaign_name}}..."
            className="w-full rounded border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-slate-500 focus:outline-none"
          />
        </div>

        {liveFallbackPreview && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs text-slate-700">
            <div className="mb-1 font-semibold text-emerald-900">
              Fallback Preview (when lead fields are blank):
            </div>
            <p className="whitespace-pre-wrap text-slate-800">
              {liveFallbackPreview}
            </p>
          </div>
        )}

        <WhatsAppTemplateVariableConfigurator
          callFields={mergedCampaignCallFields}
          forms={mergedCampaignForms}
          campaign={effectiveCampaign}
          variableDefaults={mergedDefaultsMap}
          onChangeVariableDefaults={(nextDefaults) =>
            setVariableDefaults(nextDefaults)
          }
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
              className="rounded border-slate-300"
            />
            Active template
          </label>

          <button
            type="submit"
            disabled={saving || !projectId}
            className="rounded bg-slate-900 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving
              ? "Saving..."
              : isEditing
              ? "Update Template"
              : "Save Template"}
          </button>
        </div>
      </form>

      <div className="space-y-3">
        <h4 className="text-sm font-semibold text-slate-800">
          Saved Templates ({templates.length})
        </h4>

        {loading ? (
          <p className="text-xs text-slate-500">Loading templates...</p>
        ) : templates.length === 0 ? (
          <p className="rounded border border-dashed border-slate-300 p-4 text-xs text-slate-500">
            No WhatsApp templates configured for this campaign yet.
          </p>
        ) : (
          <div className="space-y-2">
            {templates.map((tpl) => {
              const id = tpl.id;
              const bodyText = tpl.body || tpl.message || tpl.content || "";
              return (
                <div
                  key={id}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:flex-row sm:items-center"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-slate-900">
                        {tpl.name || tpl.title || "Untitled Template"}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                        {tpl.category || "general"}
                      </span>
                      {tpl.is_active === false && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          Inactive
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap text-xs text-slate-600">
                      {bodyText}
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
                      onClick={() => handleDelete(id)}
                      disabled={deletingId === id}
                      className="rounded border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      {deletingId === id ? "Deleting..." : "Delete"}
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
