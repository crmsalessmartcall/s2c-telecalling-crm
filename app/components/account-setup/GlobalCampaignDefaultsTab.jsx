"use client";

import { useCallback, useEffect, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

export const DEFAULT_GLOBAL_SETTINGS = {
  dispositions: [
    {
      name: "Connected",
      requires_followup: false,
      secondary_options: ["Interested", "Callback Requested"],
    },
    {
      name: "Follow Up",
      requires_followup: true,
      secondary_options: ["Morning", "Evening"],
    },
    {
      name: "Not Reachable",
      requires_followup: false,
      secondary_options: ["Switched Off", "No Answer"],
    },
    {
      name: "Close",
      requires_followup: false,
      secondary_options: ["Converted", "Not Interested"],
    },
  ],
  forms: [
    {
      id: "global-form-default",
      name: "Call Outcome Form",
      linked_dispositions: ["Connected", "Follow Up"],
      fields: [
        {
          key: "reason_or_notes",
          label: "Reason / Call Summary",
          field_type: "text",
          options: [],
        },
      ],
    },
  ],
  whatsapp_templates: [
    {
      id: "global-wa-default",
      name: "Standard Follow-Up Template",
      body: "Hello {{name}}, following up regarding your inquiry with {{campaign_name}}. Please let us know a convenient time to connect.",
    },
  ],
  call_fields: [
    {
      field_key: "city",
      label: "City",
      field_type: "text",
      options: [],
      is_editable: true,
      is_displayed: true,
    },
    {
      field_key: "remark",
      label: "Remark",
      field_type: "text",
      options: [],
      is_editable: true,
      is_displayed: true,
    },
  ],
};

function parseCommaList(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function GlobalCampaignDefaultsTab({
  session,
  isSuperAdmin,
  isActive,
  onNotify,
}) {
  const [globalSection, setGlobalSection] = useState("dispositions");
  const [globalDispositions, setGlobalDispositions] = useState(
    DEFAULT_GLOBAL_SETTINGS.dispositions
  );
  const [newDispName, setNewDispName] = useState("");
  const [newDispFollowUp, setNewDispFollowUp] = useState(false);
  const [newDispSecondary, setNewDispSecondary] = useState("");
  const [editingDispIndex, setEditingDispIndex] = useState(null);
  const [editingDispSecondaryText, setEditingDispSecondaryText] = useState("");

  const [globalForms, setGlobalForms] = useState(DEFAULT_GLOBAL_SETTINGS.forms);
  const [newFormName, setNewFormName] = useState("");
  const [newFormReasons, setNewFormReasons] = useState("");
  const [newFormFieldLabel, setNewFormFieldLabel] = useState("");
  const [newFormFieldType, setNewFormFieldType] = useState("text");
  const [editingFormIndex, setEditingFormIndex] = useState(null);
  const [editingFormReasonsText, setEditingFormReasonsText] = useState("");

  const [globalWaTemplates, setGlobalWaTemplates] = useState(
    DEFAULT_GLOBAL_SETTINGS.whatsapp_templates
  );
  const [newWaName, setNewWaName] = useState("");
  const [newWaBody, setNewWaBody] = useState("");
  const [editingWaIndex, setEditingWaIndex] = useState(null);

  const [globalCallFields, setGlobalCallFields] = useState(
    DEFAULT_GLOBAL_SETTINGS.call_fields
  );
  const [newCfLabel, setNewCfLabel] = useState("");
  const [newCfKey, setNewCfKey] = useState("");
  const [newCfType, setNewCfType] = useState("text");
  const [editingCfIndex, setEditingCfIndex] = useState(null);
  const [savingGlobalDefaults, setSavingGlobalDefaults] = useState(false);

  const loadGlobalDefaults = useCallback(async () => {
    if (!isSuperAdmin) return;
    if (typeof window !== "undefined") {
      try {
        const cached = window.localStorage.getItem("s2c_global_campaign_defaults");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed.dispositions)) setGlobalDispositions(parsed.dispositions);
          if (Array.isArray(parsed.forms)) setGlobalForms(parsed.forms);
          if (Array.isArray(parsed.whatsapp_templates))
            setGlobalWaTemplates(parsed.whatsapp_templates);
          if (Array.isArray(parsed.call_fields)) setGlobalCallFields(parsed.call_fields);
        }
      } catch {
        // ignore storage parse error
      }
    }

    if (!session?.access_token) return;
    const res = await safeJsonFetch("/api/call-config?scope=global_defaults", {
      cache: "no-store",
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    if (res.ok && res.data?.global_defaults) {
      const gd = res.data.global_defaults;
      if (Array.isArray(gd.dispositions)) {
        setGlobalDispositions(gd.dispositions);
      }
      if (Array.isArray(gd.forms)) {
        setGlobalForms(gd.forms);
      }
      if (Array.isArray(gd.whatsapp_templates)) {
        setGlobalWaTemplates(gd.whatsapp_templates);
      }
      if (Array.isArray(gd.call_fields)) {
        setGlobalCallFields(gd.call_fields);
      }
      if (typeof window !== "undefined") {
        window.localStorage.setItem(
          "s2c_global_campaign_defaults",
          JSON.stringify(gd)
        );
      }
    }
  }, [isSuperAdmin, session?.access_token]);

  useEffect(() => {
    if (isSuperAdmin && isActive) {
      loadGlobalDefaults();
    }
  }, [isSuperAdmin, isActive, loadGlobalDefaults]);

  function startEditingDisposition(idx) {
    const target = globalDispositions[idx];
    setEditingDispIndex(idx);
    setEditingDispSecondaryText((target?.secondary_options || []).join(", "));
  }

  function finishEditingDisposition(idx) {
    const parsedSecondary = parseCommaList(editingDispSecondaryText);
    setGlobalDispositions((prev) =>
      prev.map((row, i) =>
        i === idx ? { ...row, secondary_options: parsedSecondary } : row
      )
    );
    setEditingDispIndex(null);
    setEditingDispSecondaryText("");
  }

  function startEditingForm(idx) {
    const target = globalForms[idx];
    setEditingFormIndex(idx);
    setEditingFormReasonsText((target?.linked_dispositions || []).join(", "));
  }

  function finishEditingForm(idx) {
    const parsedLinked = parseCommaList(editingFormReasonsText);
    setGlobalForms((prev) =>
      prev.map((row, i) =>
        i === idx ? { ...row, linked_dispositions: parsedLinked } : row
      )
    );
    setEditingFormIndex(null);
    setEditingFormReasonsText("");
  }

  async function handleSaveGlobalDefaults(e) {
    e?.preventDefault?.();
    if (!isSuperAdmin) return;
    setSavingGlobalDefaults(true);
    try {
      const finalizedDispositions = globalDispositions.map((row, i) =>
        editingDispIndex === i
          ? { ...row, secondary_options: parseCommaList(editingDispSecondaryText) }
          : row
      );
      const finalizedForms = globalForms.map((row, i) =>
        editingFormIndex === i
          ? { ...row, linked_dispositions: parseCommaList(editingFormReasonsText) }
          : row
      );

      setGlobalDispositions(finalizedDispositions);
      setGlobalForms(finalizedForms);
      setEditingDispIndex(null);
      setEditingDispSecondaryText("");
      setEditingFormIndex(null);
      setEditingFormReasonsText("");
      setEditingWaIndex(null);
      setEditingCfIndex(null);

      const payload = {
        scope: "global_defaults",
        dispositions: finalizedDispositions,
        forms: finalizedForms,
        whatsapp_templates: globalWaTemplates,
        call_fields: globalCallFields,
      };

      if (session?.access_token) {
        const res = await safeJsonFetch("/api/call-config", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          onNotify?.(
            res.data?.error || "Failed to save Global Campaign Settings."
          );
          return;
        }
      }

      if (typeof window !== "undefined") {
        window.localStorage.setItem(
          "s2c_global_campaign_defaults",
          JSON.stringify(payload)
        );
      }

      onNotify?.(
        "Saved Global Campaign Settings. Newly created campaigns across tenants will inherit these defaults; existing and copied campaigns remain unchanged."
      );
    } finally {
      setSavingGlobalDefaults(false);
    }
  }

  function handleAddGlobalDisposition(e) {
    e.preventDefault();
    const name = newDispName.trim();
    if (!name) return;
    const secondaryOptions = parseCommaList(newDispSecondary);
    setGlobalDispositions((prev) => [
      ...prev,
      {
        name,
        requires_followup: Boolean(newDispFollowUp),
        secondary_options: secondaryOptions,
      },
    ]);
    setNewDispName("");
    setNewDispFollowUp(false);
    setNewDispSecondary("");
  }

  function handleAddGlobalForm(e) {
    e.preventDefault();
    const name = newFormName.trim();
    const fieldLabel = newFormFieldLabel.trim() || "Notes / Reason";
    if (!name) return;
    const linked = parseCommaList(newFormReasons);
    const fieldKey = fieldLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
    setGlobalForms((prev) => [
      ...prev,
      {
        id: `global-form-${Date.now()}`,
        name,
        linked_dispositions: linked,
        fields: [
          {
            key: fieldKey || "custom_note",
            label: fieldLabel,
            field_type: newFormFieldType,
            options: [],
          },
        ],
      },
    ]);
    setNewFormName("");
    setNewFormReasons("");
    setNewFormFieldLabel("");
    setNewFormFieldType("text");
  }

  function handleAddGlobalWaTemplate(e) {
    e.preventDefault();
    const name = newWaName.trim();
    const body = newWaBody.trim();
    if (!name || !body) return;
    setGlobalWaTemplates((prev) => [
      ...prev,
      { id: `global-wa-${Date.now()}`, name, body },
    ]);
    setNewWaName("");
    setNewWaBody("");
  }

  function handleAddGlobalCallField(e) {
    e.preventDefault();
    const label = newCfLabel.trim();
    if (!label) return;
    const key =
      newCfKey.trim() ||
      label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "");
    setGlobalCallFields((prev) => [
      ...prev,
      {
        field_key: key || `field_${Date.now()}`,
        label,
        field_type: newCfType,
        options: [],
        is_editable: true,
        is_displayed: true,
      },
    ]);
    setNewCfLabel("");
    setNewCfKey("");
    setNewCfType("text");
  }

  if (!isSuperAdmin) return null;

  return (
    <div
      style={{
        padding: 20,
        borderRadius: 12,
        border: "1px solid #cbd5e1",
        background: "#ffffff",
        display: "grid",
        gap: 16,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: 16, color: "#0f172a" }}>
            Global Campaign Defaults (Applies to Newly Created Campaigns Only)
          </h3>
          <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
            Edit any disposition, form, WhatsApp template, or custom field and click Save Global Settings. Newly created campaigns immediately get these defaults; existing and copied campaigns remain untouched.
          </p>
        </div>

        <button
          type="button"
          disabled={savingGlobalDefaults}
          onClick={handleSaveGlobalDefaults}
          style={{
            padding: "8px 16px",
            borderRadius: 8,
            border: "1px solid #15803d",
            background: "#16a34a",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          {savingGlobalDefaults ? "Saving..." : "Save Global Settings"}
        </button>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {[
          { id: "dispositions", label: `Dispositions (${globalDispositions.length})` },
          { id: "forms", label: `Forms (${globalForms.length})` },
          {
            id: "whatsapp_templates",
            label: `WhatsApp Templates (${globalWaTemplates.length})`,
          },
          { id: "call_fields", label: `Custom Fields (${globalCallFields.length})` },
        ].map((sub) => (
          <button
            key={sub.id}
            type="button"
            onClick={() => setGlobalSection(sub.id)}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border: globalSection === sub.id ? "1px solid #0f172a" : "1px solid #cbd5e1",
              background: globalSection === sub.id ? "#0f172a" : "#f8fafc",
              color: globalSection === sub.id ? "#ffffff" : "#334155",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {sub.label}
          </button>
        ))}
      </div>

      {globalSection === "dispositions" && (
        <div style={{ display: "grid", gap: 12 }}>
          <form
            onSubmit={handleAddGlobalDisposition}
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
          >
            <input
              placeholder="Disposition name (e.g. Call Back)"
              value={newDispName}
              onChange={(e) => setNewDispName(e.target.value)}
              required
              style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
            <input
              placeholder="Secondary options (comma separated)"
              value={newDispSecondary}
              onChange={(e) => setNewDispSecondary(e.target.value)}
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                minWidth: 220,
              }}
            />
            <label style={{ fontSize: 12, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={newDispFollowUp}
                onChange={(e) => setNewDispFollowUp(e.target.checked)}
              />{" "}
              Requires Follow-Up
            </label>
            <button
              type="submit"
              style={{
                padding: "7px 13px",
                borderRadius: 6,
                border: "1px solid #1d4ed8",
                background: "#2563eb",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              + Add Disposition
            </button>
          </form>

          <div style={{ display: "grid", gap: 8 }}>
            {globalDispositions.map((d, idx) => {
              const isEditing = editingDispIndex === idx;
              return (
                <div
                  key={`${d.name}-${idx}`}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 7,
                    border: "1px solid #e2e8f0",
                    background: "#f8fafc",
                    display: "grid",
                    gap: 8,
                    fontSize: 12.5,
                  }}
                >
                  {isEditing ? (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <input
                        value={d.name}
                        onChange={(e) =>
                          setGlobalDispositions((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, name: e.target.value } : row
                            )
                          )
                        }
                        style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                      />
                      <input
                        value={editingDispSecondaryText}
                        onChange={(e) => setEditingDispSecondaryText(e.target.value)}
                        placeholder="Secondary options (comma separated)"
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          minWidth: 220,
                        }}
                      />
                      <label style={{ fontSize: 12, fontWeight: 600 }}>
                        <input
                          type="checkbox"
                          checked={Boolean(d.requires_followup)}
                          onChange={(e) =>
                            setGlobalDispositions((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, requires_followup: e.target.checked }
                                  : row
                              )
                            )
                          }
                        />{" "}
                        Requires Follow-Up
                      </label>
                      <button
                        type="button"
                        onClick={() => finishEditingDisposition(idx)}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 5,
                          border: "1px solid #15803d",
                          background: "#16a34a",
                          color: "#ffffff",
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        Done
                      </button>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <div>
                        <strong>{d.name}</strong>
                        {d.requires_followup ? " · Follow-up required" : ""}
                        {(d.secondary_options || []).length > 0
                          ? ` · Sub: ${d.secondary_options.join(", ")}`
                          : ""}
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => startEditingDisposition(idx)}
                          style={{
                            padding: "3px 8px",
                            borderRadius: 5,
                            border: "1px solid #cbd5e1",
                            background: "#ffffff",
                            color: "#0f172a",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setGlobalDispositions((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          style={{
                            padding: "3px 8px",
                            borderRadius: 5,
                            border: "1px solid #fecaca",
                            background: "#fef2f2",
                            color: "#b91c1c",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {globalSection === "forms" && (
        <div style={{ display: "grid", gap: 12 }}>
          <form
            onSubmit={handleAddGlobalForm}
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
          >
            <input
              placeholder="Form name (e.g. Follow-Up Reason Form)"
              value={newFormName}
              onChange={(e) => setNewFormName(e.target.value)}
              required
              style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
            <input
              placeholder="Trigger dispositions/reasons (comma separated)"
              value={newFormReasons}
              onChange={(e) => setNewFormReasons(e.target.value)}
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                minWidth: 230,
              }}
            />
            <input
              placeholder="Field label (e.g. Reason)"
              value={newFormFieldLabel}
              onChange={(e) => setNewFormFieldLabel(e.target.value)}
              style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
            <select
              value={newFormFieldType}
              onChange={(e) => setNewFormFieldType(e.target.value)}
              style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            >
              <option value="text">Text</option>
              <option value="number">Number</option>
              <option value="date">Date</option>
            </select>
            <button
              type="submit"
              style={{
                padding: "7px 13px",
                borderRadius: 6,
                border: "1px solid #1d4ed8",
                background: "#2563eb",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              + Add Form
            </button>
          </form>

          <div style={{ display: "grid", gap: 8 }}>
            {globalForms.map((fm, idx) => {
              const isEditing = editingFormIndex === idx;
              const firstField = fm.fields?.[0] || {
                key: "reason_or_notes",
                label: "Reason / Call Summary",
                field_type: "text",
                options: [],
              };
              return (
                <div
                  key={fm.id || idx}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 7,
                    border: "1px solid #e2e8f0",
                    background: "#f8fafc",
                    display: "grid",
                    gap: 8,
                    fontSize: 12.5,
                  }}
                >
                  {isEditing ? (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <input
                        value={fm.name}
                        onChange={(e) =>
                          setGlobalForms((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, name: e.target.value } : row
                            )
                          )
                        }
                        style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                      />
                      <input
                        value={editingFormReasonsText}
                        onChange={(e) => setEditingFormReasonsText(e.target.value)}
                        placeholder="Dispositions/reasons (comma separated)"
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          minWidth: 220,
                        }}
                      />
                      <input
                        value={firstField.label}
                        onChange={(e) =>
                          setGlobalForms((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    fields: [
                                      { ...firstField, label: e.target.value },
                                      ...(row.fields || []).slice(1),
                                    ],
                                  }
                                : row
                            )
                          )
                        }
                        placeholder="Field label"
                        style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                      />
                      <select
                        value={firstField.field_type || "text"}
                        onChange={(e) =>
                          setGlobalForms((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    fields: [
                                      { ...firstField, field_type: e.target.value },
                                      ...(row.fields || []).slice(1),
                                    ],
                                  }
                                : row
                            )
                          )
                        }
                        style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                      >
                        <option value="text">Text</option>
                        <option value="number">Number</option>
                        <option value="date">Date</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => finishEditingForm(idx)}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 5,
                          border: "1px solid #15803d",
                          background: "#16a34a",
                          color: "#ffffff",
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        Done
                      </button>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <div>
                        <strong>{fm.name}</strong>
                        {(fm.linked_dispositions || []).length > 0
                          ? ` · For: ${fm.linked_dispositions.join(", ")}`
                          : " · All dispositions"}
                        {" · "}
                        Fields: {(fm.fields || []).map((f) => f.label).join(", ")}
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => startEditingForm(idx)}
                          style={{
                            padding: "3px 8px",
                            borderRadius: 5,
                            border: "1px solid #cbd5e1",
                            background: "#ffffff",
                            color: "#0f172a",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setGlobalForms((prev) => prev.filter((_, i) => i !== idx))
                          }
                          style={{
                            padding: "3px 8px",
                            borderRadius: 5,
                            border: "1px solid #fecaca",
                            background: "#fef2f2",
                            color: "#b91c1c",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {globalSection === "whatsapp_templates" && (
        <div style={{ display: "grid", gap: 12 }}>
          <form
            onSubmit={handleAddGlobalWaTemplate}
            style={{ display: "grid", gap: 8, maxWidth: 640 }}
          >
            <input
              placeholder="Template name (e.g. Common Welcome Template)"
              value={newWaName}
              onChange={(e) => setNewWaName(e.target.value)}
              required
              style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
            <textarea
              rows={3}
              placeholder="Template message body..."
              value={newWaBody}
              onChange={(e) => setNewWaBody(e.target.value)}
              required
              style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
            <div>
              <button
                type="submit"
                style={{
                  padding: "7px 13px",
                  borderRadius: 6,
                  border: "1px solid #1d4ed8",
                  background: "#2563eb",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                + Add WhatsApp Template
              </button>
            </div>
          </form>

          <div style={{ display: "grid", gap: 8 }}>
            {globalWaTemplates.map((tpl, idx) => {
              const isEditing = editingWaIndex === idx;
              return (
                <div
                  key={tpl.id || idx}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 7,
                    border: "1px solid #e2e8f0",
                    background: "#f8fafc",
                    display: "grid",
                    gap: 8,
                    fontSize: 12.5,
                  }}
                >
                  {isEditing ? (
                    <div style={{ display: "grid", gap: 8, maxWidth: 640 }}>
                      <input
                        value={tpl.name}
                        onChange={(e) =>
                          setGlobalWaTemplates((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, name: e.target.value } : row
                            )
                          )
                        }
                        style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                      />
                      <textarea
                        rows={3}
                        value={tpl.body}
                        onChange={(e) =>
                          setGlobalWaTemplates((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, body: e.target.value } : row
                            )
                          )
                        }
                        style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                      />
                      <div>
                        <button
                          type="button"
                          onClick={() => setEditingWaIndex(null)}
                          style={{
                            padding: "4px 10px",
                            borderRadius: 5,
                            border: "1px solid #15803d",
                            background: "#16a34a",
                            color: "#ffffff",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 10,
                      }}
                    >
                      <div style={{ display: "grid", gap: 3 }}>
                        <strong>{tpl.name}</strong>
                        <span style={{ color: "#475569" }}>{tpl.body}</span>
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => setEditingWaIndex(idx)}
                          style={{
                            padding: "3px 8px",
                            borderRadius: 5,
                            border: "1px solid #cbd5e1",
                            background: "#ffffff",
                            color: "#0f172a",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setGlobalWaTemplates((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          style={{
                            padding: "3px 8px",
                            borderRadius: 5,
                            border: "1px solid #fecaca",
                            background: "#fef2f2",
                            color: "#b91c1c",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {globalSection === "call_fields" && (
        <div style={{ display: "grid", gap: 12 }}>
          <form
            onSubmit={handleAddGlobalCallField}
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
          >
            <input
              placeholder="Field label (e.g. Company Name)"
              value={newCfLabel}
              onChange={(e) => setNewCfLabel(e.target.value)}
              required
              style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
            <input
              placeholder="Field key (optional)"
              value={newCfKey}
              onChange={(e) => setNewCfKey(e.target.value)}
              style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
            <select
              value={newCfType}
              onChange={(e) => setNewCfType(e.target.value)}
              style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            >
              <option value="text">Text</option>
              <option value="number">Number</option>
              <option value="date">Date</option>
            </select>
            <button
              type="submit"
              style={{
                padding: "7px 13px",
                borderRadius: 6,
                border: "1px solid #1d4ed8",
                background: "#2563eb",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              + Add Custom Field
            </button>
          </form>

          <div style={{ display: "grid", gap: 8 }}>
            {globalCallFields.map((cf, idx) => {
              const isEditing = editingCfIndex === idx;
              return (
                <div
                  key={`${cf.field_key}-${idx}`}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 7,
                    border: "1px solid #e2e8f0",
                    background: "#f8fafc",
                    display: "grid",
                    gap: 8,
                    fontSize: 12.5,
                  }}
                >
                  {isEditing ? (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <input
                        value={cf.label}
                        onChange={(e) =>
                          setGlobalCallFields((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, label: e.target.value } : row
                            )
                          )
                        }
                        style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                      />
                      <input
                        value={cf.field_key || ""}
                        onChange={(e) =>
                          setGlobalCallFields((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, field_key: e.target.value } : row
                            )
                          )
                        }
                        style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                      />
                      <select
                        value={cf.field_type || "text"}
                        onChange={(e) =>
                          setGlobalCallFields((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, field_type: e.target.value } : row
                            )
                          )
                        }
                        style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                      >
                        <option value="text">Text</option>
                        <option value="number">Number</option>
                        <option value="date">Date</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => setEditingCfIndex(null)}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 5,
                          border: "1px solid #15803d",
                          background: "#16a34a",
                          color: "#ffffff",
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        Done
                      </button>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <div>
                        <strong>{cf.label}</strong> <code>({cf.field_key})</code> ·{" "}
                        {cf.field_type}
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => setEditingCfIndex(idx)}
                          style={{
                            padding: "3px 8px",
                            borderRadius: 5,
                            border: "1px solid #cbd5e1",
                            background: "#ffffff",
                            color: "#0f172a",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setGlobalCallFields((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          style={{
                            padding: "3px 8px",
                            borderRadius: 5,
                            border: "1px solid #fecaca",
                            background: "#fef2f2",
                            color: "#b91c1c",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
