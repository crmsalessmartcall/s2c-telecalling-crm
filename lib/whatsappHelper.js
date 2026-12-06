"use client";

import { useEffect, useMemo, useState } from "react";

export const DEFAULT_WHATSAPP_TEMPLATES = [
  {
    id: "tpl-prospect-intro",
    name: "Prospect Browse — Intro & Walkthrough",
    category: "Prospect Browse",
    body: "Hi {{customer_name}}, I'm {{agent_name}} from {{campaign_name}}. We saw your inquiry ({{source}} / {{upload_type}}, Ref: {{lead_id}}) and wanted to share details for {{phone}}. Note: {{remark}}. Shall we connect for a quick call?",
  },
  {
    id: "tpl-pending-followup",
    name: "Pending Call — Follow-Up Reminder",
    category: "Pending Calls",
    body: "Hello {{customer_name}}, this is {{agent_name}} regarding your pending call for {{campaign_name}} (Status: {{status}}, Follow-up: {{follow_up_at}}, Disposition: {{disposition}}). Last remark: {{remark}}. Callback: {{callback_number}}.",
  },
  {
    id: "tpl-dialer-summary",
    name: "Dialer — Post-Call Summary",
    category: "Dialer",
    body: "Hi {{customer_name}}, thanks for speaking with {{agent_name}} on {{phone}} for {{campaign_name}}. Disposition: {{disposition}}{{secondary_disposition_suffix}} | Next Follow-up: {{follow_up_at}} | Remark: {{remark}}.",
  },
];

export const DEFAULT_VARIABLE_PLACEHOLDERS = {
  customer_name: "Dear Customer",
  name: "Dear Customer",
  phone: "",
  campaign_name: "our campaign",
  campaign: "our campaign",
  campaign_id: "",
  lead_id: "",
  agent_name: "our team",
  status: "open",
  disposition: "",
  secondary_disposition: "",
  secondary_disposition_suffix: "",
  follow_up_at: "upcoming",
  remark: "",
  callback_number: "",
  source: "direct inquiry",
  upload_type: "standard",
  created_at: "",
  amount: "",
  serial_number: "",
};

const BASE_VARIABLE_DEFINITIONS = [
  { key: "customer_name", label: "Customer Name", defaultValue: "Dear Customer" },
  { key: "phone", label: "Phone Number", defaultValue: "" },
  { key: "campaign_name", label: "Campaign Name", defaultValue: "our campaign" },
  { key: "campaign_id", label: "Campaign ID", defaultValue: "" },
  { key: "lead_id", label: "Lead ID", defaultValue: "" },
  { key: "agent_name", label: "Agent Name", defaultValue: "our team" },
  { key: "status", label: "Lead Status", defaultValue: "open" },
  { key: "disposition", label: "Disposition", defaultValue: "" },
  { key: "secondary_disposition", label: "Secondary Disposition", defaultValue: "" },
  { key: "follow_up_at", label: "Follow-Up Date & Time", defaultValue: "upcoming" },
  { key: "remark", label: "Call Remark", defaultValue: "" },
  { key: "callback_number", label: "Callback Number", defaultValue: "" },
  { key: "source", label: "Lead Source", defaultValue: "direct inquiry" },
  { key: "upload_type", label: "Upload Type", defaultValue: "standard" },
  { key: "created_at", label: "Created Date", defaultValue: "" },
  { key: "amount", label: "Amount", defaultValue: "" },
  { key: "serial_number", label: "Serial Number", defaultValue: "" },
];

export function getAllowedTemplateVariables({
  callFields = [],
  forms = [],
  campaign = null,
  customDefaults = {},
}) {
  const map = new Map();

  for (const def of BASE_VARIABLE_DEFINITIONS) {
    const savedDefault =
      customDefaults && def.key in customDefaults
        ? String(customDefaults[def.key] ?? "")
        : def.defaultValue;
    map.set(def.key, {
      key: def.key,
      token: `{{${def.key}}}`,
      label: def.label,
      sourceType: "Standard Field",
      defaultValue: savedDefault,
    });
  }

  const projId = campaign?.id ? String(campaign.id) : "";

  for (const cf of callFields || []) {
    if (!cf?.field_key) continue;
    if (projId && cf.project_id && String(cf.project_id) !== projId) continue;
    const key = String(cf.field_key).trim();
    const savedDefault =
      customDefaults && key in customDefaults
        ? String(customDefaults[key] ?? "")
        : String(cf.default_value ?? DEFAULT_VARIABLE_PLACEHOLDERS[key] ?? "");
    map.set(key, {
      key,
      token: `{{${key}}}`,
      label: cf.label || key,
      sourceType: "Campaign / Custom Field",
      defaultValue: savedDefault,
    });
  }

  for (const fm of forms || []) {
    if (!fm) continue;
    if (projId && fm.project_id && String(fm.project_id) !== projId) continue;
    for (const ff of fm.fields || []) {
      const key = String(ff?.key || ff?.name || ff?.label || "").trim();
      if (!key) continue;
      if (map.has(key)) continue;
      const savedDefault =
        customDefaults && key in customDefaults
          ? String(customDefaults[key] ?? "")
          : String(ff?.default_value ?? "");
      map.set(key, {
        key,
        token: `{{${key}}}`,
        label: ff?.label || key,
        sourceType: `Form (${fm.name || "Form"})`,
        defaultValue: savedDefault,
      });
    }
  }

  const campaignVars = Array.isArray(campaign?.whatsapp_variables)
    ? campaign.whatsapp_variables
    : [];
  for (const cv of campaignVars) {
    const key =
      typeof cv === "string"
        ? cv.replace(/^\{\{|\}\}$/g, "").trim()
        : String(cv?.key || cv?.name || "").trim();
    if (!key) continue;
    const existing = map.get(key);
    const defaultFromCv =
      typeof cv === "object" && cv !== null && "default_value" in cv
        ? String(cv.default_value ?? "")
        : typeof cv === "object" && cv !== null && "defaultValue" in cv
        ? String(cv.defaultValue ?? "")
        : undefined;
    const savedDefault =
      customDefaults && key in customDefaults
        ? String(customDefaults[key] ?? "")
        : defaultFromCv !== undefined
        ? defaultFromCv
        : existing?.defaultValue ?? "";
    map.set(key, {
      key,
      token: `{{${key}}}`,
      label:
        (typeof cv === "object" && cv !== null && (cv.label || cv.key)) ||
        existing?.label ||
        key,
      sourceType: "Campaign Variable",
      defaultValue: savedDefault,
    });
  }

  return Array.from(map.values());
}

function formatDateTimeSafe(val) {
  if (!val) return "";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString();
}

export function buildTemplateContext({
  lead = {},
  campaign = null,
  agentName = "",
  phone = "",
  disposition = "",
  secondaryDisposition = "",
  followUpAt = "",
  remark = "",
  callbackNumber = "",
}) {
  const cf =
    lead?.custom_fields && typeof lead.custom_fields === "object"
      ? lead.custom_fields
      : {};
  const formData =
    cf?.call_form_data && typeof cf.call_form_data === "object"
      ? cf.call_form_data
      : cf?.form_responses && typeof cf.form_responses === "object"
      ? cf.form_responses
      : {};

  const resolvedPhone = String(phone || lead?.phone || "").trim();
  const resolvedName = String(lead?.name || "").trim();
  const resolvedCampaign = String(
    campaign?.name || lead?.campaign_name || lead?.project_name || ""
  ).trim();
  const resolvedDisposition = String(disposition || lead?.disposition || "").trim();
  const resolvedSecondary = String(
    secondaryDisposition ||
      lead?.secondary_disposition ||
      lead?.sub_disposition ||
      cf?.secondary_disposition ||
      ""
  ).trim();
  const resolvedFollowUp = formatDateTimeSafe(followUpAt || lead?.follow_up_at || "");
  const resolvedRemark = String(
    remark || cf?.remark || lead?.notes || ""
  ).trim();

  return {
    customer_name: resolvedName,
    name: resolvedName,
    phone: resolvedPhone,
    campaign_name: resolvedCampaign,
    campaign: resolvedCampaign,
    campaign_id: String(campaign?.id || lead?.project_id || lead?.campaign_id || ""),
    lead_id: String(lead?.id || ""),
    agent_name: String(agentName || "").trim(),
    status: String(lead?.status || ""),
    disposition: resolvedDisposition,
    secondary_disposition: resolvedSecondary,
    secondary_disposition_suffix: resolvedSecondary ? ` (${resolvedSecondary})` : "",
    follow_up_at: resolvedFollowUp,
    remark: resolvedRemark,
    callback_number: String(callbackNumber || campaign?.callback_number || "").trim(),
    source: String(lead?.source || cf?.source || "").trim(),
    upload_type: String(lead?.upload_type || cf?.upload_type || "").trim(),
    created_at: formatDateTimeSafe(lead?.created_at || ""),
    amount:
      lead?.amount !== undefined && lead?.amount !== null && String(lead.amount).trim() !== ""
        ? String(lead.amount)
        : cf?.amount !== undefined && cf?.amount !== null && String(cf.amount).trim() !== ""
        ? String(cf.amount)
        : "",
    serial_number:
      lead?.serial_number !== undefined &&
      lead?.serial_number !== null &&
      String(lead.serial_number).trim() !== ""
        ? String(lead.serial_number)
        : cf?.serial_number !== undefined &&
          cf?.serial_number !== null &&
          String(cf.serial_number).trim() !== ""
        ? String(cf.serial_number)
        : "",
    ...formData,
    ...cf,
  };
}

export function renderTemplateText(
  templateBody,
  vars = {},
  { allowedKeys = null, defaultValues = {} } = {}
) {
  const allowedSet = Array.isArray(allowedKeys) && allowedKeys.length > 0
    ? new Set(allowedKeys.map(String))
    : null;

  return String(templateBody || "").replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, rawKey) => {
    const key = String(rawKey || "").trim();
    if (allowedSet && !allowedSet.has(key)) {
      return "";
    }

    const actualVal = vars[key];
    if (
      actualVal !== undefined &&
      actualVal !== null &&
      String(actualVal).trim() !== ""
    ) {
      return String(actualVal);
    }

    if (
      defaultValues &&
      key in defaultValues &&
      defaultValues[key] !== undefined &&
      defaultValues[key] !== null &&
      String(defaultValues[key]).trim() !== ""
    ) {
      return String(defaultValues[key]);
    }

    const fallbackDefault = DEFAULT_VARIABLE_PLACEHOLDERS[key];
    if (fallbackDefault !== undefined && String(fallbackDefault).trim() !== "") {
      return String(fallbackDefault);
    }

    return "";
  });
}

function normalizeWhatsAppDigits(rawPhone) {
  return String(rawPhone || "").replace(/\D/g, "");
}

export function WhatsAppTemplateVariableConfigurator({
  callFields = [],
  forms = [],
  campaign = null,
  variableDefaults = {},
  onChangeVariableDefaults,
  onInsertVariable,
}) {
  const [filterText, setFilterText] = useState("");

  const variables = useMemo(
    () =>
      getAllowedTemplateVariables({
        callFields,
        forms,
        campaign,
        customDefaults: variableDefaults,
      }),
    [callFields, forms, campaign, variableDefaults]
  );

  const filteredVariables = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return variables;
    return variables.filter(
      (v) =>
        v.key.toLowerCase().includes(q) ||
        v.token.toLowerCase().includes(q) ||
        v.label.toLowerCase().includes(q) ||
        v.sourceType.toLowerCase().includes(q)
    );
  }, [variables, filterText]);

  function handleDefaultChange(key, nextDefault) {
    onChangeVariableDefaults?.({
      ...(variableDefaults || {}),
      [key]: nextDefault,
    });
  }

  return (
    <div
      style={{
        border: "1px solid #cbd5e1",
        borderRadius: 10,
        background: "#f8fafc",
        padding: 14,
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
          flexWrap: "wrap",
        }}
      >
        <div>
          <strong style={{ fontSize: 13.5, color: "#0f172a" }}>
            Allowed Template Variables &amp; Default Placeholders
          </strong>
          <div style={{ fontSize: 12, color: "#475569" }}>
            Click a variable to insert it into your template. If a lead&apos;s value is blank,
            its default placeholder is used (or left empty if no default is set).
          </div>
        </div>
        <input
          type="text"
          placeholder="Search variables..."
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          style={{
            padding: "5px 10px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12.5,
            minWidth: 180,
          }}
        />
      </div>

      <div style={{ overflowX: "auto", background: "#ffffff", borderRadius: 8, border: "1px solid #e2e8f0" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
          <thead>
            <tr style={{ background: "#f1f5f9", borderBottom: "1px solid #e2e8f0", textAlign: "left" }}>
              <th style={{ padding: "8px 10px" }}>Variable</th>
              <th style={{ padding: "8px 10px" }}>Field / Source</th>
              <th style={{ padding: "8px 10px" }}>Default Placeholder (If Blank)</th>
              <th style={{ padding: "8px 10px", textAlign: "right" }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredVariables.map((item, idx) => (
              <tr
                key={item.key}
                style={{
                  borderBottom: idx < filteredVariables.length - 1 ? "1px solid #f1f5f9" : "none",
                }}
              >
                <td style={{ padding: "8px 10px", fontFamily: "monospace", fontWeight: 700, color: "#0f766e" }}>
                  {item.token}
                </td>
                <td style={{ padding: "8px 10px", color: "#334155" }}>
                  <div>{item.label}</div>
                  <div style={{ fontSize: 11, color: "#64748b" }}>{item.sourceType}</div>
                </td>
                <td style={{ padding: "8px 10px" }}>
                  <input
                    type="text"
                    placeholder="Leave blank if none"
                    value={item.defaultValue}
                    onChange={(e) => handleDefaultChange(item.key, e.target.value)}
                    style={{
                      width: "100%",
                      maxWidth: 220,
                      padding: "5px 8px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      fontSize: 12,
                    }}
                  />
                </td>
                <td style={{ padding: "8px 10px", textAlign: "right" }}>
                  {onInsertVariable && (
                    <button
                      type="button"
                      onClick={() => onInsertVariable(item.token)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 6,
                        border: "1px solid #0f766e",
                        background: "#f0fdfa",
                        color: "#0f766e",
                        fontWeight: 700,
                        fontSize: 11.5,
                        cursor: "pointer",
                      }}
                    >
                      + Insert
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {filteredVariables.length === 0 && (
              <tr>
                <td colSpan="4" style={{ padding: 14, textAlign: "center", color: "#64748b" }}>
                  No matching variables found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function WhatsAppTemplateModal({
  open,
  onClose,
  phone,
  lead,
  campaign,
  agentName,
  disposition,
  secondaryDisposition,
  followUpAt,
  remark,
  templates = [],
  callFields = [],
  forms = [],
  variableDefaults = {},
  onSent,
  onNotify,
}) {
  const availableTemplates = useMemo(() => {
    const list = Array.isArray(templates) && templates.length > 0 ? templates : [];
    const merged = [...list];
    for (const def of DEFAULT_WHATSAPP_TEMPLATES) {
      if (!merged.some((t) => (t.id || t.name) === (def.id || def.name))) {
        merged.push(def);
      }
    }
    return merged;
  }, [templates]);

  const allowedVars = useMemo(
    () =>
      getAllowedTemplateVariables({
        callFields,
        forms,
        campaign,
        customDefaults: {
          ...variableDefaults,
          ...(campaign?.whatsapp_variable_defaults || {}),
        },
      }),
    [callFields, forms, campaign, variableDefaults]
  );

  const allowedKeys = useMemo(() => allowedVars.map((v) => v.key), [allowedVars]);

  const mergedDefaults = useMemo(() => {
    const out = { ...DEFAULT_VARIABLE_PLACEHOLDERS };
    for (const v of allowedVars) {
      out[v.key] = v.defaultValue;
    }
    return out;
  }, [allowedVars]);

  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [customMessage, setCustomMessage] = useState("");

  const vars = useMemo(
    () =>
      buildTemplateContext({
        lead,
        campaign,
        agentName,
        phone,
        disposition,
        secondaryDisposition,
        followUpAt,
        remark,
      }),
    [
      lead,
      campaign,
      agentName,
      phone,
      disposition,
      secondaryDisposition,
      followUpAt,
      remark,
    ]
  );

  useEffect(() => {
    if (!open) return;
    const firstId =
      availableTemplates[0]?.id || availableTemplates[0]?.name || "tpl-prospect-intro";
    setSelectedTemplateId(firstId);
    const firstTpl = availableTemplates[0];
    setCustomMessage(
      renderTemplateText(firstTpl?.body || firstTpl?.message || firstTpl?.text || "", vars, {
        allowedKeys,
        defaultValues: mergedDefaults,
      })
    );
  }, [open, availableTemplates, vars, allowedKeys, mergedDefaults]);

  if (!open) return null;

  const activeTemplate =
    availableTemplates.find((t) => String(t.id || t.name) === String(selectedTemplateId)) ||
    availableTemplates[0];

  function handleSelectTemplate(nextId) {
    setSelectedTemplateId(nextId);
    const chosen = availableTemplates.find((t) => String(t.id || t.name) === String(nextId));
    const rawBody = chosen?.body || chosen?.message || chosen?.text || "";
    setCustomMessage(
      renderTemplateText(rawBody, vars, {
        allowedKeys,
        defaultValues: mergedDefaults,
      })
    );
  }

  function handleSendWhatsApp(e) {
    e?.preventDefault?.();
    const digits = normalizeWhatsAppDigits(phone);
    if (!digits) {
      onNotify?.("Valid phone number is required to send WhatsApp.");
      return;
    }
    const textToSend = String(customMessage || "").trim();
    const url = `https://wa.me/${digits}${
      textToSend ? `?text=${encodeURIComponent(textToSend)}` : ""
    }`;
    window.open(url, "_blank", "noopener,noreferrer");
    onSent?.({
      phone: String(phone || "").trim(),
      template: activeTemplate,
      message: textToSend,
    });
    onNotify?.(
      `Opened WhatsApp using template "${activeTemplate?.name || "Selected Template"}".`
    );
    onClose?.();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Choose WhatsApp Template"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        zIndex: 9999,
      }}
      onClick={onClose}
    >
      <form
        onSubmit={handleSendWhatsApp}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 540,
          background: "#ffffff",
          borderRadius: 12,
          border: "1px solid #cbd5e1",
          padding: 18,
          display: "grid",
          gap: 14,
          boxShadow: "0 20px 40px rgba(15, 23, 42, 0.2)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong style={{ fontSize: 15, color: "#0f172a" }}>
            Send WhatsApp to {vars.customer_name || mergedDefaults.customer_name || "Customer"} ({phone})
          </strong>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: "none",
              background: "transparent",
              fontSize: 16,
              cursor: "pointer",
              color: "#64748b",
            }}
          >
            ✕
          </button>
        </div>

        <label style={{ display: "grid", gap: 6, fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
          <span>Select WhatsApp Template ({availableTemplates.length} available)</span>
          <select
            value={selectedTemplateId}
            onChange={(e) => handleSelectTemplate(e.target.value)}
            style={{
              padding: "8px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            {availableTemplates.map((tpl) => {
              const id = tpl.id || tpl.name;
              const label = tpl.name || tpl.title || id;
              return (
                <option key={id} value={id}>
                  {label}
                  {tpl.category ? ` (${tpl.category})` : ""}
                </option>
              );
            })}
          </select>
        </label>

        <label style={{ display: "grid", gap: 6, fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
          <span>Message Preview (Actual Value → Default Placeholder → Blank)</span>
          <textarea
            rows={5}
            value={customMessage}
            onChange={(e) => setCustomMessage(e.target.value)}
            style={{
              width: "100%",
              padding: "8px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              fontSize: 13,
              lineHeight: 1.45,
              boxSizing: "border-box",
            }}
          />
        </label>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "7px 14px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              color: "#334155",
              fontWeight: 600,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            style={{
              padding: "7px 16px",
              borderRadius: 7,
              border: "1px solid #15803d",
              background: "#16a34a",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            Send on WhatsApp
          </button>
        </div>
      </form>
    </div>
  );
}

export function WhatsAppActionButton({
  phone,
  name,
  lead,
  campaign,
  campaignName,
  agentName,
  disposition,
  secondaryDisposition,
  followUpAt,
  remark,
  templates = [],
  callFields = [],
  forms = [],
  variableDefaults = {},
  hidePhoneNumbers = false,
  onNotify,
  compact = false,
}) {
  const [modalOpen, setModalOpen] = useState(false);
  if (!phone) return null;

  const displayPhone = hidePhoneNumbers ? "****" : phone;
  const resolvedLead = lead || { name };
  const resolvedCampaign = campaign || (campaignName ? { name: campaignName } : null);
  const templateList =
    Array.isArray(templates) && templates.length > 0
      ? templates
      : Array.isArray(resolvedCampaign?.whatsapp_templates)
      ? resolvedCampaign.whatsapp_templates
      : resolvedCampaign?.whatsapp_template
      ? [
          typeof resolvedCampaign.whatsapp_template === "string"
            ? {
                id: "campaign-default",
                name: "Campaign Template",
                body: resolvedCampaign.whatsapp_template,
              }
            : resolvedCampaign.whatsapp_template,
        ]
      : [];

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e?.preventDefault?.();
          e?.stopPropagation?.();
          setModalOpen(true);
        }}
        style={{
          padding: compact ? "5px 11px" : "6px 14px",
          borderRadius: 6,
          border: "1px solid #15803d",
          background: "#ecfdf5",
          color: "#15803d",
          fontWeight: 700,
          fontSize: compact ? 12 : 12.5,
          cursor: "pointer",
        }}
      >
        WhatsApp {displayPhone}
      </button>

      <WhatsAppTemplateModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        phone={phone}
        lead={resolvedLead}
        campaign={resolvedCampaign}
        agentName={agentName}
        disposition={disposition}
        secondaryDisposition={secondaryDisposition}
        followUpAt={followUpAt}
        remark={remark}
        templates={templateList}
        callFields={callFields}
        forms={forms}
        variableDefaults={variableDefaults}
        onNotify={onNotify}
      />
    </>
  );
}
