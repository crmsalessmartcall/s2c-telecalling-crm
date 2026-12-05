"use client";

import React, { useCallback, useEffect, useState } from "react";

const EMPTY_FORM = {
  id: null,
  name: "",
  category: "general",
  body: "",
  is_active: true,
};

export default function CampaignWhatsAppTemplatesTab({
  projectId,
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

  const notify = useCallback((type, message) => {
    setNotice({ type, message });
  }, []);

  const loadTemplates = useCallback(async () => {
    if (!projectId) {
      setTemplates([]);
      return;
    }

    setLoading(true);
    setNotice(null);

    try {
      const query = new URLSearchParams({ project_id: String(projectId) }).toString();
      const res = await fetch(`/api/whatsapp-templates?${query}`, {
        method: "GET",
        headers: {
          ...authHeaders,
        },
        cache: "no-store",
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || data?.message || `Failed to load templates (${res.status})`);
      }

      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.templates)
        ? data.templates
        : Array.isArray(data?.data)
        ? data.data
        : [];

      setTemplates(list);
      if (typeof onTemplatesChange === "function") {
        onTemplatesChange(list);
      }
    } catch (err) {
      setTemplates([]);
      notify("error", err?.message || "Unable to load WhatsApp templates.");
    } finally {
      setLoading(false);
    }
  }, [projectId, authHeaders, onTemplatesChange, notify]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setIsEditing(false);
  };

  const handleEdit = (tpl) => {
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
        ? `/api/whatsapp-templates/${encodeURIComponent(form.id)}`
        : "/api/whatsapp-templates";
      const method = isUpdate ? "PATCH" : "POST";

      const res = await fetch(endpoint, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          ...(isUpdate ? { id: form.id } : {}),
          project_id: projectId,
          campaign_id: projectId,
          name: trimmedName,
          category: form.category || "general",
          body: trimmedBody,
          is_active: Boolean(form.is_active),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || data?.message || `Failed to save template (${res.status})`);
      }

      resetForm();
      await loadTemplates();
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
      const res = await fetch(`/api/whatsapp-templates/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: {
          ...authHeaders,
        },
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || data?.message || `Failed to delete template (${res.status})`);
      }

      if (String(form.id) === String(id)) {
        resetForm();
      }
      await loadTemplates();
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

      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">
            {isEditing ? "Edit WhatsApp Template" : "Create WhatsApp Template"}
          </h3>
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
            <label className="mb-1 block text-xs font-medium text-slate-700">Template Name</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="e.g., Welcome Follow-up"
              className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-800 focus:border-slate-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Category</label>
            <select
              value={form.category}
              onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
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
            Message Body <span className="font-normal text-slate-500">(supports {"{{name}}"}, {"{{first_name}}"}, {"{{phone}}"}, {"{{campaign}}"})</span>
          </label>
          <textarea
            rows={4}
            value={form.body}
            onChange={(e) => setForm((prev) => ({ ...prev, body: e.target.value }))}
            placeholder="Hi {{first_name}}, following up regarding {{campaign}}..."
            className="w-full rounded border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-slate-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-between">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={Boolean(form.is_active)}
              onChange={(e) => setForm((prev) => ({ ...prev, is_active: e.target.checked }))}
              className="rounded border-slate-300"
            />
            Active template
          </label>

          <button
            type="submit"
            disabled={saving || !projectId}
            className="rounded bg-slate-900 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Saving..." : isEditing ? "Update Template" : "Save Template"}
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
                    <p className="whitespace-pre-wrap text-xs text-slate-600">{bodyText}</p>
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
