"use client";

import { useCallback, useEffect, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

export const DEFAULT_GLOBAL_SETTINGS = {
  scope: "all_tenants_new_campaigns",
  super_admin_only: true,
  allow_tenant_campaign_edit_later: true,
  dispositions: [
    {
      name: "Connected",
      requires_followup: false,
      secondary_options: ["Interested", "Callback Requested", "Qualified"],
    },
    {
      name: "Follow Up",
      requires_followup: true,
      secondary_options: ["Morning", "Evening", "Callback Scheduled"],
    },
    {
      name: "Not Reachable",
      requires_followup: true,
      secondary_options: ["Switched Off", "No Answer", "Busy", "RNR"],
    },
    {
      name: "Interested",
      requires_followup: true,
      secondary_options: ["Demo Requested", "Quote Requested", "Site Visit"],
    },
    {
      name: "Not Interested",
      requires_followup: false,
      secondary_options: ["Price High", "Competitor", "Not Looking Now"],
    },
    {
      name: "Do Not Call",
      requires_followup: false,
      secondary_options: ["DND Request", "Wrong Number"],
    },
    {
      name: "Close",
      requires_followup: false,
      secondary_options: ["Converted", "Closed Lost"],
    },
  ],
  forms: [
    {
      id: "global-form-default",
      name: "Call Outcome Form",
      linked_dispositions: ["Connected", "Follow Up", "Interested"],
      fields: [
        {
          key: "reason_or_notes",
          label: "Reason / Call Summary",
          field_type: "text",
          options: [],
          allow_customer_edit: true,
        },
        {
          key: "next_action_date",
          label: "Next Action Date",
          field_type: "date",
          options: [],
          allow_customer_edit: true,
        },
      ],
    },
  ],
  whatsapp_templates: [
    {
      id: "global-wa-default",
      name: "Standard WhatsApp Follow-Up",
      body: "Hello {{customer_name}}, following up regarding your inquiry with {{campaign_name}}. Please let us know a convenient time to connect.",
      variable_mode: "variable_and_fixed",
      fixed_value: "SmartCall",
      allow_customer_edit: true,
    },
  ],
  sms_templates: [
    {
      id: "global-sms-default",
      name: "Standard SMS Follow-Up",
      body: "Hi {{customer_name}}, thank you for speaking with {{agent_name}} regarding {{campaign_name}}. Reply or call us back for assistance.",
      variable_mode: "variable_and_fixed",
      fixed_value: "SmartCall",
      allow_customer_edit: true,
    },
  ],
  email_templates: [
    {
      id: "global-email-default",
      name: "Standard Email Follow-Up",
      subject: "Follow-up regarding {{campaign_name}} — {{customer_name}}",
      body: "Hi {{customer_name}},\n\nThank you for your time regarding {{campaign_name}}. Sharing a quick summary and next steps.\n\nBest regards,\n{{agent_name}}",
      variable_mode: "variable_and_fixed",
      fixed_value: "SmartCall",
      allow_customer_edit: true,
    },
  ],
  call_fields: [
    {
      field_key: "email",
      label: "Email",
      field_type: "email",
      options: [],
      is_editable: true,
      allow_customer_edit: true,
      is_displayed: true,
    },
    {
      field_key: "city",
      label: "City",
      field_type: "text",
      options: [],
      is_editable: true,
      allow_customer_edit: true,
      is_displayed: true,
    },
    {
      field_key: "follow_up_date",
      label: "Follow-Up Date",
      field_type: "date",
      options: [],
      is_editable: true,
      allow_customer_edit: true,
      is_displayed: true,
    },
    {
      field_key: "remark",
      label: "Remark",
      field_type: "text",
      options: [],
      is_editable: true,
      allow_customer_edit: true,
      is_displayed: true,
    },
  ],
};

const VARIABLE_TOKENS = [
  "{{customer_name}}",
  "{{first_name}}",
  "{{phone}}",
  "{{email}}",
  "{{campaign_name}}",
  "{{agent_name}}",
  "{{disposition}}",
  "{{follow_up_at}}",
  "{{remark}}",
];

function parseCommaList(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function ensureDefaultEmailField(fieldsList) {
  const arr = Array.isArray(fieldsList) ? [...fieldsList] : [];
  const hasEmail = arr.some(
    (f) => String(f?.field_key || "").trim().toLowerCase() === "email"
  );
  if (hasEmail) return arr;
  return [
    {
      field_key: "email",
      label: "Email",
      field_type: "email",
      options: [],
      is_editable: true,
      allow_customer_edit: true,
      is_displayed: true,
    },
    ...arr,
  ];
}

export default function GlobalCampaignDefaultsTab({
  session,
  profile,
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
  const [newFormCustomerEdit, setNewFormCustomerEdit] = useState(true);
  const [editingFormIndex, setEditingFormIndex] = useState(null);
  const [editingFormReasonsText, setEditingFormReasonsText] = useState("");

  const [globalWaTemplates, setGlobalWaTemplates] = useState(
    DEFAULT_GLOBAL_SETTINGS.whatsapp_templates
  );
  const [globalSmsTemplates, setGlobalSmsTemplates] = useState(
    DEFAULT_GLOBAL_SETTINGS.sms_templates
  );
  const [globalEmailTemplates, setGlobalEmailTemplates] = useState(
    DEFAULT_GLOBAL_SETTINGS.email_templates
  );

  const [templateChannel, setTemplateChannel] = useState("whatsapp");
  const [newTplName, setNewTplName] = useState("");
  const [newTplSubject, setNewTplSubject] = useState("");
  const [newTplBody, setNewTplBody] = useState("");
  const [newTplVariableMode, setNewTplVariableMode] = useState(
    "variable_and_fixed"
  );
  const [newTplFixedValue, setNewTplFixedValue] = useState("");
  const [newTplCustomerEdit, setNewTplCustomerEdit] = useState(true);
  const [editingTplKey, setEditingTplKey] = useState(null);

  const [globalCallFields, setGlobalCallFields] = useState(
    DEFAULT_GLOBAL_SETTINGS.call_fields
  );
  const [newCfLabel, setNewCfLabel] = useState("");
  const [newCfKey, setNewCfKey] = useState("");
  const [newCfType, setNewCfType] = useState("text");
  const [newCfCustomerEdit, setNewCfCustomerEdit] = useState(true);
  const [editingCfIndex, setEditingCfIndex] = useState(null);
  const [savingGlobalDefaults, setSavingGlobalDefaults] = useState(false);

  const loadGlobalDefaults = useCallback(async () => {
    if (!isSuperAdmin) return;
    if (typeof window !== "undefined") {
      try {
        const cached = window.localStorage.getItem(
          "s2c_global_campaign_defaults"
        );
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed.dispositions))
            setGlobalDispositions(parsed.dispositions);
          if (Array.isArray(parsed.forms)) setGlobalForms(parsed.forms);
          if (Array.isArray(parsed.whatsapp_templates))
            setGlobalWaTemplates(parsed.whatsapp_templates);
          if (Array.isArray(parsed.sms_templates))
            setGlobalSmsTemplates(parsed.sms_templates);
          if (Array.isArray(parsed.email_templates))
            setGlobalEmailTemplates(parsed.email_templates);
          if (Array.isArray(parsed.call_fields))
            setGlobalCallFields(ensureDefaultEmailField(parsed.call_fields));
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
      if (Array.isArray(gd.sms_templates)) {
        setGlobalSmsTemplates(gd.sms_templates);
      }
      if (Array.isArray(gd.email_templates)) {
        setGlobalEmailTemplates(gd.email_templates);
      }
      if (Array.isArray(gd.call_fields)) {
        setGlobalCallFields(ensureDefaultEmailField(gd.call_fields));
      }
      if (typeof window !== "undefined") {
        window.localStorage.setItem(
          "s2c_global_campaign_defaults",
          JSON.stringify({
            ...gd,
            call_fields: ensureDefaultEmailField(
              gd.call_fields || DEFAULT_GLOBAL_SETTINGS.call_fields
            ),
          })
        );
      }
    }
  }, [isSuperAdmin, session?.access_token]);

  useEffect(() => {
    if (isSuperAdmin && isActive) {
      loadGlobalDefaults();
    }
  }, [isSuperAdmin, isActive, loadGlobalDefaults]);

  if (!isSuperAdmin) return null;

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
          ? {
              ...row,
              secondary_options: parseCommaList(editingDispSecondaryText),
            }
          : row
      );
      const finalizedForms = globalForms.map((row, i) =>
        editingFormIndex === i
          ? { ...row, linked_dispositions: parseCommaList(editingFormReasonsText) }
          : row
      );
      const finalizedCallFields = ensureDefaultEmailField(globalCallFields);

      setGlobalDispositions(finalizedDispositions);
      setGlobalForms(finalizedForms);
      setGlobalCallFields(finalizedCallFields);
      setEditingDispIndex(null);
      setEditingDispSecondaryText("");
      setEditingFormIndex(null);
      setEditingFormReasonsText("");
      setEditingTplKey(null);
      setEditingCfIndex(null);

      const payload = {
        scope: "global_defaults",
        tenant_scope: "all_tenants",
        apply_to_new_campaigns_only: true,
        allow_tenant_campaign_edit_later: true,
        updated_by_role: "super_admin",
        updated_by_email: profile?.email || session?.user?.email || "",
        dispositions: finalizedDispositions,
        forms: finalizedForms,
        whatsapp_templates: globalWaTemplates,
        sms_templates: globalSmsTemplates,
        email_templates: globalEmailTemplates,
        call_fields: finalizedCallFields,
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
        "Saved Super Admin Global Campaign Settings across all tenants. Newly created tenants and new campaigns will use these defaults and can be edited later inside each campaign."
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
            allow_customer_edit: Boolean(newFormCustomerEdit),
          },
        ],
      },
    ]);
    setNewFormName("");
    setNewFormReasons("");
    setNewFormFieldLabel("");
    setNewFormFieldType("text");
    setNewFormCustomerEdit(true);
  }

  function insertVariableIntoTemplate(token) {
    if (templateChannel === "email" && !newTplBody && newTplSubject) {
      setNewTplSubject((prev) => `${prev ? `${prev} ` : ""}${token}`);
      return;
    }
    setNewTplBody((prev) => `${prev ? `${prev} ` : ""}${token}`);
  }

  function handleAddChannelTemplate(e) {
    e.preventDefault();
    const name = newTplName.trim();
    const body = newTplBody.trim();
    const subject = newTplSubject.trim();
    if (!name || !body) return;

    const baseItem = {
      id: `global-${templateChannel}-${Date.now()}`,
      name,
      body,
      variable_mode: newTplVariableMode,
      fixed_value: newTplFixedValue.trim(),
      allow_customer_edit: Boolean(newTplCustomerEdit),
    };

    if (templateChannel === "whatsapp") {
      setGlobalWaTemplates((prev) => [...prev, baseItem]);
    } else if (templateChannel === "sms") {
      setGlobalSmsTemplates((prev) => [...prev, baseItem]);
    } else {
      setGlobalEmailTemplates((prev) => [
        ...prev,
        {
          ...baseItem,
          subject: subject || "Follow-up regarding {{campaign_name}}",
        },
      ]);
    }

    setNewTplName("");
    setNewTplSubject("");
    setNewTplBody("");
    setNewTplFixedValue("");
    setNewTplCustomerEdit(true);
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
        allow_customer_edit: Boolean(newCfCustomerEdit),
        is_displayed: true,
      },
    ]);
    setNewCfLabel("");
    setNewCfKey("");
    setNewCfType("text");
    setNewCfCustomerEdit(true);
  }

  const activeTemplatesList =
    templateChannel === "whatsapp"
      ? globalWaTemplates
      : templateChannel === "sms"
      ? globalSmsTemplates
      : globalEmailTemplates;

  const setActiveTemplatesList =
    templateChannel === "whatsapp"
      ? setGlobalWaTemplates
      : templateChannel === "sms"
      ? setGlobalSmsTemplates
      : setGlobalEmailTemplates;

  const totalTemplatesCount =
    globalWaTemplates.length +
    globalSmsTemplates.length +
    globalEmailTemplates.length;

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
            Global Campaign Defaults — Super Admin Only (All Tenants · New Campaigns)
          </h3>
          <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
            Visible and editable by Super Admin only. Saving updates defaults for
            all tenants so newly created tenants and new campaigns automatically
            receive these dispositions, forms, WhatsApp/SMS/Email templates, and
            fields (including Email &amp; Date), and can edit them later inside
            their respective campaign.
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
          {
            id: "dispositions",
            label: `Dispositions (${globalDispositions.length})`,
          },
          { id: "forms", label: `Forms (${globalForms.length})` },
          {
            id: "whatsapp_templates",
            label: `Templates (${totalTemplatesCount} · WA ${globalWaTemplates.length} / SMS ${globalSmsTemplates.length} / Email ${globalEmailTemplates.length})`,
          },
          {
            id: "call_fields",
            label: `Custom Fields (${globalCallFields.length})`,
          },
        ].map((sub) => (
          <button
            key={sub.id}
            type="button"
            onClick={() => setGlobalSection(sub.id)}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border:
                globalSection === sub.id
                  ? "1px solid #0f172a"
                  : "1px solid #cbd5e1",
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
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <input
              placeholder="Disposition name (e.g. Call Back / Interested)"
              value={newDispName}
              onChange={(e) => setNewDispName(e.target.value)}
              required
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
              }}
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
                    <div
                      style={{
                        display: "flex",
                        gap: 8,
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      <input
                        value={d.name}
                        onChange={(e) =>
                          setGlobalDispositions((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, name: e.target.value } : row
                            )
                          )
                        }
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                        }}
                      />
                      <input
                        value={editingDispSecondaryText}
                        onChange={(e) =>
                          setEditingDispSecondaryText(e.target.value)
                        }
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
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <input
              placeholder="Form name (e.g. Follow-Up Reason Form)"
              value={newFormName}
              onChange={(e) => setNewFormName(e.target.value)}
              required
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
              }}
            />
            <input
              placeholder="Trigger dispositions (comma separated)"
              value={newFormReasons}
              onChange={(e) => setNewFormReasons(e.target.value)}
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                minWidth: 220,
              }}
            />
            <input
              placeholder="Field label (e.g. Next Call Date)"
              value={newFormFieldLabel}
              onChange={(e) => setNewFormFieldLabel(e.target.value)}
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
              }}
            />
            <select
              value={newFormFieldType}
              onChange={(e) => setNewFormFieldType(e.target.value)}
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
              }}
            >
              <option value="text">Text</option>
              <option value="email">Email</option>
              <option value="number">Number</option>
              <option value="date">Date</option>
            </select>
            <label style={{ fontSize: 12, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={newFormCustomerEdit}
                onChange={(e) => setNewFormCustomerEdit(e.target.checked)}
              />{" "}
              Editable in campaign later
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
                allow_customer_edit: true,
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
                    <div
                      style={{
                        display: "flex",
                        gap: 8,
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      <input
                        value={fm.name}
                        onChange={(e) =>
                          setGlobalForms((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, name: e.target.value } : row
                            )
                          )
                        }
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                        }}
                      />
                      <input
                        value={editingFormReasonsText}
                        onChange={(e) =>
                          setEditingFormReasonsText(e.target.value)
                        }
                        placeholder="Dispositions (comma separated)"
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          minWidth: 200,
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
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                        }}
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
                                      {
                                        ...firstField,
                                        field_type: e.target.value,
                                      },
                                      ...(row.fields || []).slice(1),
                                    ],
                                  }
                                : row
                            )
                          )
                        }
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                        }}
                      >
                        <option value="text">Text</option>
                        <option value="email">Email</option>
                        <option value="number">Number</option>
                        <option value="date">Date</option>
                      </select>
                      <label style={{ fontSize: 12, fontWeight: 600 }}>
                        <input
                          type="checkbox"
                          checked={firstField.allow_customer_edit !== false}
                          onChange={(e) =>
                            setGlobalForms((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? {
                                      ...row,
                                      fields: [
                                        {
                                          ...firstField,
                                          allow_customer_edit: e.target.checked,
                                        },
                                        ...(row.fields || []).slice(1),
                                      ],
                                    }
                                  : row
                            )
                          }
                        />{" "}
                        Editable in campaign later
                      </label>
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
                        Fields:{" "}
                        {(fm.fields || [])
                          .map((f) => `${f.label} (${f.field_type || "text"})`)
                          .join(", ")}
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
                            setGlobalForms((prev) =>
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

      {globalSection === "whatsapp_templates" && (
        <div style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {[
              {
                id: "whatsapp",
                label: `WhatsApp (${globalWaTemplates.length})`,
              },
              { id: "sms", label: `SMS (${globalSmsTemplates.length})` },
              {
                id: "email",
                label: `Email (${globalEmailTemplates.length})`,
              },
            ].map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => {
                  setTemplateChannel(ch.id);
                  setEditingTplKey(null);
                }}
                style={{
                  padding: "5px 11px",
                  borderRadius: 6,
                  border:
                    templateChannel === ch.id
                      ? "1px solid #1d4ed8"
                      : "1px solid #cbd5e1",
                  background: templateChannel === ch.id ? "#eff6ff" : "#ffffff",
                  color: templateChannel === ch.id ? "#1d4ed8" : "#334155",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                {ch.label}
              </button>
            ))}
          </div>

          <form
            onSubmit={handleAddChannelTemplate}
            style={{ display: "grid", gap: 8, maxWidth: 680 }}
          >
            <input
              placeholder={`Template name (e.g. Default ${templateChannel.toUpperCase()} Follow-Up)`}
              value={newTplName}
              onChange={(e) => setNewTplName(e.target.value)}
              required
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
              }}
            />

            {templateChannel === "email" && (
              <input
                placeholder="Email subject (supports {{customer_name}}, {{campaign_name}})"
                value={newTplSubject}
                onChange={(e) => setNewTplSubject(e.target.value)}
                style={{
                  padding: "7px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            )}

            <div
              style={{
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <label style={{ fontSize: 12, fontWeight: 600 }}>
                Value Mode:{" "}
                <select
                  value={newTplVariableMode}
                  onChange={(e) => setNewTplVariableMode(e.target.value)}
                  style={{
                    padding: "5px 8px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                  }}
                >
                  <option value="variable_and_fixed">
                    Variable + Fixed Value
                  </option>
                  <option value="variable_only">Variable Only</option>
                  <option value="fixed_only">Fixed Value Only</option>
                </select>
              </label>

              <input
                placeholder="Fixed value / tag (optional)"
                value={newTplFixedValue}
                onChange={(e) => setNewTplFixedValue(e.target.value)}
                style={{
                  padding: "5px 8px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  minWidth: 180,
                }}
              />

              <label style={{ fontSize: 12, fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={newTplCustomerEdit}
                  onChange={(e) => setNewTplCustomerEdit(e.target.checked)}
                />{" "}
                Editable in campaign later
              </label>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {VARIABLE_TOKENS.map((tok) => (
                <button
                  key={tok}
                  type="button"
                  onClick={() => insertVariableIntoTemplate(tok)}
                  style={{
                    padding: "2px 7px",
                    borderRadius: 5,
                    border: "1px solid #cbd5e1",
                    background: "#f8fafc",
                    color: "#0f172a",
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  + {tok}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              placeholder={`Template ${templateChannel.toUpperCase()} message body...`}
              value={newTplBody}
              onChange={(e) => setNewTplBody(e.target.value)}
              required
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
              }}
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
                + Add {templateChannel.toUpperCase()} Template
              </button>
            </div>
          </form>

          <div style={{ display: "grid", gap: 8 }}>
            {activeTemplatesList.map((tpl, idx) => {
              const rowKey = `${templateChannel}-${idx}`;
              const isEditing = editingTplKey === rowKey;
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
                    <div style={{ display: "grid", gap: 8, maxWidth: 680 }}>
                      <input
                        value={tpl.name}
                        onChange={(e) =>
                          setActiveTemplatesList((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, name: e.target.value } : row
                            )
                          )
                        }
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                        }}
                      />
                      {templateChannel === "email" && (
                        <input
                          value={tpl.subject || ""}
                          placeholder="Subject"
                          onChange={(e) =>
                            setActiveTemplatesList((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, subject: e.target.value }
                                  : row
                              )
                            )
                          }
                          style={{
                            padding: "6px 8px",
                            borderRadius: 6,
                            border: "1px solid #cbd5e1",
                          }}
                        />
                      )}
                      <textarea
                        rows={3}
                        value={tpl.body}
                        onChange={(e) =>
                          setActiveTemplatesList((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, body: e.target.value } : row
                            )
                          )
                        }
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                        }}
                      />
                      <label style={{ fontSize: 12, fontWeight: 600 }}>
                        <input
                          type="checkbox"
                          checked={tpl.allow_customer_edit !== false}
                          onChange={(e) =>
                            setActiveTemplatesList((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? {
                                      ...row,
                                      allow_customer_edit: e.target.checked,
                                    }
                                  : row
                              )
                            )
                          }
                        />{" "}
                        Editable in campaign later
                      </label>
                      <div>
                        <button
                          type="button"
                          onClick={() => setEditingTplKey(null)}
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
                        <strong>
                          [{templateChannel.toUpperCase()}] {tpl.name}
                        </strong>
                        {templateChannel === "email" && tpl.subject && (
                          <span style={{ color: "#334155", fontWeight: 600 }}>
                            Subject: {tpl.subject}
                          </span>
                        )}
                        <span style={{ color: "#475569" }}>{tpl.body}</span>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          Mode: {tpl.variable_mode || "variable_and_fixed"}
                          {tpl.fixed_value
                            ? ` · Fixed: ${tpl.fixed_value}`
                            : ""}{" "}
                          ·{" "}
                          {tpl.allow_customer_edit !== false
                            ? "Editable in campaign later"
                            : "Fixed"}
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => setEditingTplKey(rowKey)}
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
                            setActiveTemplatesList((prev) =>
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
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <input
              placeholder="Field label (e.g. Email / Follow-Up Date)"
              value={newCfLabel}
              onChange={(e) => setNewCfLabel(e.target.value)}
              required
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
              }}
            />
            <input
              placeholder="Field key (optional)"
              value={newCfKey}
              onChange={(e) => setNewCfKey(e.target.value)}
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
              }}
            />
            <select
              value={newCfType}
              onChange={(e) => setNewCfType(e.target.value)}
              style={{
                padding: "7px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
              }}
            >
              <option value="text">Text</option>
              <option value="email">Email</option>
              <option value="number">Number</option>
              <option value="date">Date</option>
            </select>
            <label style={{ fontSize: 12, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={newCfCustomerEdit}
                onChange={(e) => setNewCfCustomerEdit(e.target.checked)}
              />{" "}
              Editable in campaign later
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
              + Add Custom Field
            </button>
          </form>

          <div style={{ display: "grid", gap: 8 }}>
            {globalCallFields.map((cf, idx) => {
              const isEditing = editingCfIndex === idx;
              const isDefaultEmail =
                String(cf.field_key || "").toLowerCase() === "email";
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
                    <div
                      style={{
                        display: "flex",
                        gap: 8,
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      <input
                        value={cf.label}
                        onChange={(e) =>
                          setGlobalCallFields((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, label: e.target.value } : row
                            )
                          )
                        }
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                        }}
                      />
                      <input
                        value={cf.field_key || ""}
                        disabled={isDefaultEmail}
                        onChange={(e) =>
                          setGlobalCallFields((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, field_key: e.target.value }
                                : row
                            )
                          )
                        }
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                        }}
                      />
                      <select
                        value={cf.field_type || "text"}
                        onChange={(e) =>
                          setGlobalCallFields((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, field_type: e.target.value }
                                : row
                            )
                          )
                        }
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                        }}
                      >
                        <option value="text">Text</option>
                        <option value="email">Email</option>
                        <option value="number">Number</option>
                        <option value="date">Date</option>
                      </select>
                      <label style={{ fontSize: 12, fontWeight: 600 }}>
                        <input
                          type="checkbox"
                          checked={cf.allow_customer_edit !== false}
                          onChange={(e) =>
                            setGlobalCallFields((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? {
                                      ...row,
                                      allow_customer_edit: e.target.checked,
                                      is_editable: e.target.checked,
                                    }
                                  : row
                              )
                            )
                          }
                        />{" "}
                        Editable in campaign later
                      </label>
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
                        <strong>{cf.label}</strong> <code>({cf.field_key})</code>{" "}
                        · {cf.field_type}
                        {isDefaultEmail ? " · Default Email Field" : ""}
                        {cf.allow_customer_edit !== false
                          ? " · Editable in campaign later"
                          : ""}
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
                        {!isDefaultEmail && (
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
                        )}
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
