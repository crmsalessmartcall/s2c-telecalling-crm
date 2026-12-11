"use client";

import { useEffect, useMemo, useState } from "react";

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(val) {
  return UUID_REGEX.test(String(val || "").trim());
}

function getCustomFields(lead) {
  return lead?.custom_fields && typeof lead.custom_fields === "object"
    ? lead.custom_fields
    : {};
}

export function maskPhoneNumber(phone) {
  const raw = String(phone || "");
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function normalizeDialNumber(phone) {
  const raw = String(phone || "").trim();
  if (!raw) return "";
  const cleaned = raw.replace(/[^\d+]/g, "");
  return cleaned || raw;
}

export function normalizePhoneDigits(rawPhone) {
  return String(rawPhone || "").replace(/\D/g, "");
}

export function detectMobileDevice() {
  if (typeof navigator === "undefined") return false;
  const ua = String(navigator.userAgent || "").toLowerCase();
  const isTouchMac =
    navigator.platform === "MacIntel" && Number(navigator.maxTouchPoints || 0) > 1;
  return (
    /android|iphone|ipad|ipod|mobile|windows phone|iemobile|opera mini/.test(ua) ||
    isTouchMac
  );
}

export const DEFAULT_VARIABLE_PLACEHOLDERS = {
  customer_name: "Dear Customer",
  name: "Dear Customer",
  phone: "",
  email: "",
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
  notes: "",
  callback_number: "",
  source: "direct inquiry",
  upload_type: "standard",
  created_at: "",
  amount: "",
  serial_number: "",
};

const BASE_VARIABLE_DEFINITIONS = [
  { key: "customer_name", label: "Customer Name", defaultValue: "Dear Customer" },
  { key: "name", label: "Name", defaultValue: "Dear Customer" },
  { key: "phone", label: "Phone Number", defaultValue: "" },
  { key: "email", label: "Email Address", defaultValue: "" },
  { key: "campaign_name", label: "Campaign Name", defaultValue: "our campaign" },
  { key: "campaign_id", label: "Campaign ID", defaultValue: "" },
  { key: "lead_id", label: "Lead ID", defaultValue: "" },
  { key: "agent_name", label: "Agent Name", defaultValue: "our team" },
  { key: "status", label: "Lead Status", defaultValue: "open" },
  { key: "disposition", label: "Disposition", defaultValue: "" },
  { key: "secondary_disposition", label: "Secondary Disposition", defaultValue: "" },
  { key: "follow_up_at", label: "Follow-Up Date & Time", defaultValue: "upcoming" },
  { key: "remark", label: "Call Remark", defaultValue: "" },
  { key: "notes", label: "Notes", defaultValue: "" },
  { key: "callback_number", label: "Callback Number", defaultValue: "" },
  { key: "source", label: "Lead Source", defaultValue: "direct inquiry" },
  { key: "upload_type", label: "Upload Type", defaultValue: "standard" },
  { key: "created_at", label: "Created Date", defaultValue: "" },
  { key: "amount", label: "Amount", defaultValue: "" },
  { key: "serial_number", label: "Serial Number", defaultValue: "" },
];

export const DEFAULT_CHANNEL_TEMPLATES = {
  whatsapp: [
    {
      id: "tpl-wa-prospect-intro",
      name: "Prospect Browse — Intro & Walkthrough",
      category: "Prospect Browse",
      body: "Hi {{customer_name}}, I'm {{agent_name}} from {{campaign_name}}. We saw your inquiry ({{source}} / {{upload_type}}, Ref: {{lead_id}}) and wanted to share details for {{phone}}. Note: {{remark}}. Shall we connect for a quick call?",
    },
    {
      id: "tpl-wa-pending-followup",
      name: "Pending Call — Follow-Up Reminder",
      category: "Pending Calls",
      body: "Hello {{customer_name}}, this is {{agent_name}} regarding your pending call for {{campaign_name}} (Status: {{status}}, Follow-up: {{follow_up_at}}, Disposition: {{disposition}}). Last remark: {{remark}}. Callback: {{callback_number}}.",
    },
    {
      id: "tpl-wa-dialer-summary",
      name: "Dialer — Post-Call Summary",
      category: "Dialer",
      body: "Hi {{customer_name}}, thanks for speaking with {{agent_name}} on {{phone}} for {{campaign_name}}. Disposition: {{disposition}}{{secondary_disposition_suffix}} | Next Follow-up: {{follow_up_at}} | Remark: {{remark}}.",
    },
  ],
  sms: [
    {
      id: "tpl-sms-followup",
      name: "Standard Follow-Up SMS",
      category: "Follow-Up",
      body: "Hi {{customer_name}}, this is {{agent_name}} from {{campaign_name}} regarding your inquiry. Follow-up: {{follow_up_at}}. Callback: {{callback_number}}.",
    },
  ],
  email: [
    {
      id: "tpl-email-followup",
      name: "Standard Follow-Up Email",
      category: "Follow-Up",
      subject: "Follow-up from {{campaign_name}} — {{customer_name}}",
      body: "Hello {{customer_name}},\n\nThank you for connecting with {{agent_name}} from {{campaign_name}}.\nDisposition: {{disposition}}{{secondary_disposition_suffix}}\nFollow-up: {{follow_up_at}}\nRemark: {{remark}}\n\nBest regards,\n{{agent_name}}",
    },
  ],
};

export const DEFAULT_WHATSAPP_TEMPLATES = DEFAULT_CHANNEL_TEMPLATES.whatsapp;

export function resolveTemplatePlaceholders(source) {
  const candidate =
    source?.variable_defaults ??
    source?.variable_fallbacks ??
    source?.default_placeholders ??
    source?.fallback_values ??
    source?.fallbacks;

  if (!candidate) return {};
  if (typeof candidate === "string") {
    try {
      const parsed = JSON.parse(candidate);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }
  return typeof candidate === "object" && !Array.isArray(candidate)
    ? candidate
    : {};
}

export function normalizeChannelTemplateRow(row, channel = "email") {
  if (!row || typeof row !== "object") return row;
  const placeholders = resolveTemplatePlaceholders(row);
  const resolvedName = String(row.name || row.template_name || "").trim();
  const resolvedBody = String(
    row.body ?? row.content ?? row.message ?? row.html_body ?? ""
  );
  const isActive =
    row.is_active !== undefined
      ? Boolean(row.is_active)
      : String(row.status || "active").toLowerCase() === "active";

  const base = {
    ...row,
    channel,
    name: resolvedName,
    template_name: resolvedName,
    body: resolvedBody,
    content: row.content ?? resolvedBody,
    project_id: row.project_id || row.campaign_id || null,
    campaign_id: row.campaign_id || row.project_id || null,
    variable_defaults: placeholders,
    variable_fallbacks: placeholders,
    default_placeholders: placeholders,
    is_active: isActive,
    status: row.status || (isActive ? "active" : "inactive"),
  };

  if (channel === "email") {
    const resolvedReplyTo = String(
      row.reply_to_email || row.reply_to || ""
    ).trim();
    return {
      ...base,
      subject: String(row.subject || "").trim(),
      from_name: String(row.from_name || "").trim(),
      reply_to: resolvedReplyTo,
      reply_to_email: resolvedReplyTo,
    };
  }

  if (channel === "sms") {
    const dltId = String(
      row.dlt_template_id || row.template_id || row.dltTemplateId || ""
    ).trim();
    return {
      ...base,
      sender_id: String(row.sender_id || row.senderId || "").trim(),
      dlt_template_id: dltId,
      template_id: dltId,
    };
  }

  if (channel === "whatsapp") {
    return {
      ...base,
      category: String(row.category || "general").trim() || "general",
    };
  }

  return base;
}

function formatDateTimeSafe(val) {
  if (!val) return "";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString();
}

export function getAllowedTemplateVariables({
  callFields = [],
  forms = [],
  campaign = null,
  customDefaults = {},
  channel = "whatsapp",
} = {}) {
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
      if (!key || map.has(key)) continue;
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

  const channelVarsKey =
    channel === "sms"
      ? "sms_variables"
      : channel === "email"
      ? "email_variables"
      : "whatsapp_variables";

  const campaignVars = Array.isArray(campaign?.[channelVarsKey])
    ? campaign[channelVarsKey]
    : Array.isArray(campaign?.whatsapp_variables)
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

export function buildTemplateContext({
  lead = {},
  campaign = null,
  agentName = "",
  phone = "",
  email = "",
  disposition = "",
  secondaryDisposition = "",
  followUpAt = "",
  remark = "",
  callbackNumber = "",
} = {}) {
  const cf = getCustomFields(lead);
  const formData =
    cf?.call_form_data && typeof cf.call_form_data === "object"
      ? cf.call_form_data
      : cf?.form_responses && typeof cf.form_responses === "object"
      ? cf.form_responses
      : {};

  const resolvedPhone = String(phone || lead?.phone || "").trim();
  const resolvedEmail = String(email || lead?.email || cf?.email || "").trim();
  const resolvedName = String(lead?.name || "").trim();
  const resolvedCampaign = String(
    campaign?.name ||
      campaign?.title ||
      lead?.campaign_name ||
      lead?.project_name ||
      ""
  ).trim();
  const resolvedDisposition = String(
    disposition || lead?.disposition || ""
  ).trim();
  const resolvedSecondary = String(
    secondaryDisposition ||
      lead?.secondary_disposition ||
      lead?.sub_disposition ||
      cf?.secondary_disposition ||
      cf?.sub_disposition ||
      ""
  ).trim();
  const resolvedFollowUp = formatDateTimeSafe(
    followUpAt || lead?.follow_up_at || ""
  );
  const resolvedRemark = String(
    remark || cf?.remark || lead?.notes || ""
  ).trim();

  return {
    customer_name: resolvedName,
    name: resolvedName,
    phone: resolvedPhone,
    email: resolvedEmail,
    campaign_name: resolvedCampaign,
    campaign: resolvedCampaign,
    campaign_id: String(
      campaign?.id || lead?.project_id || lead?.campaign_id || ""
    ),
    lead_id: String(lead?.id || ""),
    agent_name: String(agentName || "").trim(),
    status: String(lead?.status || ""),
    disposition: resolvedDisposition,
    secondary_disposition: resolvedSecondary,
    secondary_disposition_suffix: resolvedSecondary
      ? ` (${resolvedSecondary})`
      : "",
    follow_up_at: resolvedFollowUp,
    remark: resolvedRemark,
    notes: resolvedRemark,
    callback_number: String(
      callbackNumber || campaign?.callback_number || ""
    ).trim(),
    source: String(lead?.source || cf?.source || "").trim(),
    upload_type: String(lead?.upload_type || cf?.upload_type || "").trim(),
    created_at: formatDateTimeSafe(lead?.created_at || ""),
    amount:
      lead?.amount !== undefined &&
      lead?.amount !== null &&
      String(lead.amount).trim() !== ""
        ? String(lead.amount)
        : cf?.amount !== undefined &&
          cf?.amount !== null &&
          String(cf.amount).trim() !== ""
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
  { allowedKeys = null, defaultValues = {}, keepUnmatched = false } = {}
) {
  const allowedSet =
    Array.isArray(allowedKeys) && allowedKeys.length > 0
      ? new Set(allowedKeys.map(String))
      : null;

  return String(templateBody || "").replace(
    /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g,
    (match, rawKey) => {
      const key = String(rawKey || "").trim();
      if (allowedSet && !allowedSet.has(key)) {
        return keepUnmatched ? match : "";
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
      if (
        fallbackDefault !== undefined &&
        String(fallbackDefault).trim() !== ""
      ) {
        return String(fallbackDefault);
      }

      return keepUnmatched ? match : "";
    }
  );
}

export function interpolateChannelTemplate({
  template,
  lead,
  campaign,
  agentName,
  phone,
  email,
  disposition,
  secondaryDisposition,
  followUpAt,
  remark,
  callbackNumber,
  callFields = [],
  forms = [],
  variableDefaults = {},
  allowedKeys = null,
}) {
  const contextVars = buildTemplateContext({
    lead,
    campaign,
    agentName,
    phone,
    email,
    disposition,
    secondaryDisposition,
    followUpAt,
    remark,
    callbackNumber,
  });

  const allowedList =
    Array.isArray(allowedKeys) && allowedKeys.length > 0
      ? allowedKeys
      : getAllowedTemplateVariables({
          callFields,
          forms,
          campaign,
          customDefaults: variableDefaults,
        }).map((v) => v.key);

  return renderTemplateText(template, contextVars, {
    allowedKeys: allowedList,
    defaultValues: {
      ...DEFAULT_VARIABLE_PLACEHOLDERS,
      ...(variableDefaults && typeof variableDefaults === "object"
        ? variableDefaults
        : {}),
    },
  });
}

export function buildCampaignSeedPayloads(
  globalDefaults,
  { tenantId, projectId, createdBy = null }
) {
  const safeDefaults = globalDefaults || {};
  const tId = isUuid(tenantId) ? String(tenantId).trim() : null;
  const pId = isUuid(projectId) ? String(projectId).trim() : null;
  const cBy = isUuid(createdBy) ? String(createdBy).trim() : null;

  const dispositions = (
    Array.isArray(safeDefaults.dispositions) ? safeDefaults.dispositions : []
  )
    .filter((d) => String(d?.name || "").trim())
    .map((d) => ({
      ...(tId ? { tenant_id: tId } : {}),
      ...(pId ? { project_id: pId, campaign_id: pId } : {}),
      name: String(d.name).trim(),
      secondary_options: Array.isArray(d.secondary_options)
        ? d.secondary_options
        : [],
      requires_followup: Boolean(d.requires_followup),
    }));

  const call_fields = (
    Array.isArray(safeDefaults.call_fields) ? safeDefaults.call_fields : []
  )
    .filter((f) =>
      String(f?.label || f?.name || f?.field_key || f?.key || "").trim()
    )
    .map((f, idx) => {
      const label = String(f.label || f.name || f.field_key || f.key).trim();
      const key = String(
        f.field_key ||
          f.key ||
          label
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_|_$/g, "") ||
          `field_${idx + 1}`
      ).trim();
      return {
        ...(tId ? { tenant_id: tId } : {}),
        ...(pId ? { project_id: pId, campaign_id: pId } : {}),
        key,
        field_key: key,
        label,
        field_type: f.field_type || "text",
        options: Array.isArray(f.options) ? f.options : [],
        is_editable: f.is_editable !== false,
        is_displayed: f.is_displayed !== false,
      };
    });

  const forms = (Array.isArray(safeDefaults.forms) ? safeDefaults.forms : [])
    .filter((fm) => String(fm?.name || "").trim())
    .map((fm) => ({
      ...(tId ? { tenant_id: tId } : {}),
      ...(pId ? { project_id: pId, campaign_id: pId } : {}),
      name: String(fm.name).trim(),
      linked_dispositions: Array.isArray(fm.linked_dispositions)
        ? fm.linked_dispositions
        : [],
      fields: Array.isArray(fm.fields) ? fm.fields : [],
    }));

  const whatsapp_templates = (
    Array.isArray(safeDefaults.whatsapp_templates)
      ? safeDefaults.whatsapp_templates
      : []
  )
    .filter(
      (t) =>
        String(t?.name || t?.template_name || "").trim() &&
        String(t?.body ?? t?.content ?? t?.message ?? "").trim()
    )
    .map((t, idx) => {
      const bodyText = String(t.body ?? t.content ?? t.message ?? "").trim();
      const defaults = resolveTemplatePlaceholders(t);
      return {
        ...(tId ? { tenant_id: tId } : {}),
        ...(pId ? { project_id: pId, campaign_id: pId } : {}),
        name: String(t.name || t.template_name).trim(),
        category: String(t.category || "general").trim() || "general",
        body: bodyText,
        is_default:
          t.is_default !== undefined ? Boolean(t.is_default) : idx === 0,
        is_active: t.is_active !== false,
        variable_defaults: defaults,
        ...(cBy ? { created_by: cBy } : {}),
      };
    });

  const sms_templates = (
    Array.isArray(safeDefaults.sms_templates) ? safeDefaults.sms_templates : []
  )
    .filter(
      (t) =>
        String(t?.name || t?.template_name || "").trim() &&
        String(t?.body ?? t?.content ?? t?.message ?? "").trim()
    )
    .map((t, idx) => {
      const bodyText = String(t.body ?? t.content ?? t.message ?? "").trim();
      const dltId = String(
        t.dlt_template_id || t.template_id || t.dltTemplateId || ""
      ).trim();
      const defaults = resolveTemplatePlaceholders(t);
      return {
        ...(tId ? { tenant_id: tId } : {}),
        ...(pId ? { project_id: pId, campaign_id: pId } : {}),
        name: String(t.name || t.template_name).trim(),
        sender_id: String(t.sender_id || t.senderId || "").trim(),
        dlt_template_id: dltId,
        template_id: dltId,
        body: bodyText,
        content: bodyText,
        is_default:
          t.is_default !== undefined ? Boolean(t.is_default) : idx === 0,
        is_active: t.is_active !== false,
        status: String(t.status || "active").trim(),
        variable_defaults: defaults,
        fallback_values: defaults,
        ...(cBy ? { created_by: cBy } : {}),
      };
    });

  const email_templates = (
    Array.isArray(safeDefaults.email_templates)
      ? safeDefaults.email_templates
      : []
  )
    .filter(
      (t) =>
        String(t?.name || t?.template_name || "").trim() &&
        String(
          t?.body ?? t?.content ?? t?.message ?? t?.html_body ?? ""
        ).trim()
    )
    .map((t, idx) => {
      const bodyText = String(
        t.body ?? t.content ?? t.message ?? t.html_body ?? ""
      ).trim();
      const replyTo = String(t.reply_to_email || t.reply_to || "").trim();
      const defaults = resolveTemplatePlaceholders(t);
      return {
        ...(tId ? { tenant_id: tId } : {}),
        ...(pId ? { project_id: pId, campaign_id: pId } : {}),
        name: String(t.name || t.template_name).trim(),
        from_name: String(t.from_name || "").trim(),
        reply_to_email: replyTo,
        reply_to: replyTo,
        subject:
          String(t.subject || "").trim() ||
          `Update from ${String(t.name || t.template_name).trim()}`,
        body: bodyText,
        content: bodyText,
        is_default:
          t.is_default !== undefined ? Boolean(t.is_default) : idx === 0,
        is_active: t.is_active !== false,
        status: String(t.status || "active").trim(),
        variable_defaults: defaults,
        fallback_values: defaults,
        ...(cBy ? { created_by: cBy } : {}),
      };
    });

  return {
    dispositions,
    call_fields,
    forms,
    whatsapp_templates,
    sms_templates,
    email_templates,
  };
}

export async function seedCampaignFromGlobalDefaults({
  supabase,
  globalDefaults,
  tenantId,
  projectId,
  createdBy = null,
  insertRowFn,
}) {
  if (!supabase || !isUuid(projectId)) {
    return {
      ok: false,
      seeded: {
        dispositions: 0,
        call_fields: 0,
        forms: 0,
        whatsapp_templates: 0,
        sms_templates: 0,
        email_templates: 0,
      },
    };
  }

  const payloads = buildCampaignSeedPayloads(globalDefaults, {
    tenantId,
    projectId,
    createdBy,
  });

  const runBatch = async (table, rows) => {
    let inserted = 0;
    for (const row of rows) {
      if (typeof insertRowFn === "function") {
        const res = await insertRowFn(table, row);
        if (!res?.error) inserted += 1;
      } else {
        const res = await supabase.from(table).insert(row);
        if (!res?.error) inserted += 1;
      }
    }
    return inserted;
  };

  const [dispCount, fieldCount, formCount, waCount, smsCount, emailCount] =
    await Promise.all([
      runBatch("dispositions", payloads.dispositions),
      runBatch("call_fields", payloads.call_fields),
      runBatch("campaign_forms", payloads.forms),
      runBatch("campaign_whatsapp_templates", payloads.whatsapp_templates),
      runBatch("campaign_sms_templates", payloads.sms_templates),
      runBatch("campaign_email_templates", payloads.email_templates),
    ]);

  return {
    ok: true,
    seeded: {
      dispositions: dispCount,
      call_fields: fieldCount,
      forms: formCount,
      whatsapp_templates: waCount,
      sms_templates: smsCount,
      email_templates: emailCount,
    },
  };
}

export function MobilePhoneCallModal({
  callInfo,
  hidePhoneNumbers = false,
  onClose,
  onNotify,
}) {
  if (!callInfo) return null;

  const displayNumber = hidePhoneNumbers
    ? maskPhoneNumber(callInfo.phone)
    : callInfo.phone || "—";
  const telHref = `tel:${normalizeDialNumber(callInfo.phone)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mobile Phone Call"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "rgba(15, 23, 42, 0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 400,
          borderRadius: 12,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          padding: 18,
          display: "grid",
          gap: 12,
          boxShadow: "0 20px 45px rgba(15, 23, 42, 0.25)",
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
          <strong style={{ fontSize: 15, color: "#0f172a" }}>
            Mobile Call Dialer
          </strong>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "4px 9px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              color: "#334155",
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Close
          </button>
        </div>

        <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.5 }}>
          <div>
            <strong>Prospect:</strong> {callInfo.leadName || "—"}
          </div>
          <div>
            <strong>Number:</strong> {displayNumber}
          </div>
          {callInfo.campaignName && (
            <div>
              <strong>Campaign:</strong> {callInfo.campaignName}
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
          <a
            href={telHref}
            onClick={() => {
              onNotify?.(`Opening phone dialer for ${displayNumber}...`);
            }}
            style={{
              flex: 1,
              textAlign: "center",
              padding: "8px 12px",
              borderRadius: 7,
              border: "1px solid #047857",
              background: "#059669",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              textDecoration: "none",
            }}
          >
            Dial on Phone
          </a>

          <button
            type="button"
            onClick={() => {
              onClose?.();
            }}
            style={{
              padding: "8px 12px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              color: "#0f172a",
              fontWeight: 600,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export function executeTelephonyCall({
  phone,
  lead = null,
  campaign = null,
  profile = null,
  onDialLead,
  onNotify,
  onOpenMobileModal,
}) {
  const normalizedPhone = normalizeDialNumber(phone);
  if (!normalizedPhone) {
    onNotify?.("No valid phone number available to call.");
    return;
  }

  const hidePhone = Boolean(campaign?.hide_phone_numbers);
  const displayPhone = hidePhone
    ? maskPhoneNumber(normalizedPhone)
    : normalizedPhone;
  const isMobile = detectMobileDevice();

  if (typeof onDialLead === "function") {
    onDialLead({
      phone: normalizedPhone,
      lead,
      campaign,
      profile,
      isMobile,
    });
  }

  if (isMobile && typeof onOpenMobileModal === "function") {
    onOpenMobileModal({
      phone: normalizedPhone,
      leadName: lead?.name || "",
      campaignName: campaign?.name || campaign?.title || "",
      lead,
      campaign,
    });
    return;
  }

  onNotify?.(
    `Initiated call for ${lead?.name || displayPhone} (${displayPhone}).`
  );
}

export function ChannelTemplateVariableConfigurator({
  callFields = [],
  forms = [],
  campaign = null,
  channel = "whatsapp",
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
        channel,
        customDefaults: variableDefaults,
      }),
    [callFields, forms, campaign, channel, variableDefaults]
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
            Click a variable to insert it into your template. If a lead&apos;s
            value is blank, its default placeholder is used (or left empty if no
            default is set).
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

      <div
        style={{
          overflowX: "auto",
          background: "#ffffff",
          borderRadius: 8,
          border: "1px solid #e2e8f0",
        }}
      >
        <table
          style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}
        >
          <thead>
            <tr
              style={{
                background: "#f1f5f9",
                borderBottom: "1px solid #e2e8f0",
                textAlign: "left",
              }}
            >
              <th style={{ padding: "8px 10px" }}>Variable</th>
              <th style={{ padding: "8px 10px" }}>Field / Source</th>
              <th style={{ padding: "8px 10px" }}>
                Default Placeholder (If Blank)
              </th>
              <th style={{ padding: "8px 10px", textAlign: "right" }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredVariables.map((item, idx) => (
              <tr
                key={item.key}
                style={{
                  borderBottom:
                    idx < filteredVariables.length - 1
                      ? "1px solid #f1f5f9"
                      : "none",
                }}
              >
                <td
                  style={{
                    padding: "8px 10px",
                    fontFamily: "monospace",
                    fontWeight: 700,
                    color: "#0f766e",
                  }}
                >
                  {item.token}
                </td>
                <td style={{ padding: "8px 10px", color: "#334155" }}>
                  <div>{item.label}</div>
                  <div style={{ fontSize: 11, color: "#64748b" }}>
                    {item.sourceType}
                  </div>
                </td>
                <td style={{ padding: "8px 10px" }}>
                  <input
                    type="text"
                    placeholder="Leave blank if none"
                    value={item.defaultValue}
                    onChange={(e) =>
                      handleDefaultChange(item.key, e.target.value)
                    }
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
                <td
                  colSpan="4"
                  style={{ padding: 14, textAlign: "center", color: "#64748b" }}
                >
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

export const WhatsAppTemplateVariableConfigurator =
  ChannelTemplateVariableConfigurator;

function collectChannelTemplateCandidates({
  channel = "whatsapp",
  templates = [],
  campaign = null,
}) {
  const ch = String(channel || "whatsapp").toLowerCase();
  const list = Array.isArray(templates) && templates.length > 0 ? templates : [];
  const merged = [...list];

  const campaignListKey =
    ch === "sms"
      ? "sms_templates"
      : ch === "email"
      ? "email_templates"
      : "whatsapp_templates";
  const campaignSingleKey =
    ch === "sms"
      ? "sms_template"
      : ch === "email"
      ? "email_template"
      : "whatsapp_template";

  if (merged.length === 0 && Array.isArray(campaign?.[campaignListKey])) {
    merged.push(...campaign[campaignListKey]);
  }
  if (merged.length === 0 && campaign?.[campaignSingleKey]) {
    const rawSingle = campaign[campaignSingleKey];
    merged.push(
      typeof rawSingle === "string"
        ? { id: `${ch}-campaign-default`, name: "Campaign Template", body: rawSingle }
        : rawSingle
    );
  }

  const defaults =
    DEFAULT_CHANNEL_TEMPLATES[ch] || DEFAULT_CHANNEL_TEMPLATES.whatsapp;
  for (const def of defaults) {
    if (!merged.some((t) => (t?.id || t?.name) === (def?.id || def?.name))) {
      merged.push(def);
    }
  }

  return merged;
}

export function ChannelTemplateModal({
  open,
  onClose,
  channel = "whatsapp",
  phone = "",
  email = "",
  lead = null,
  campaign = null,
  agentName = "",
  disposition = "",
  secondaryDisposition = "",
  followUpAt = "",
  remark = "",
  callbackNumber = "",
  templates = [],
  callFields = [],
  forms = [],
  variableDefaults = {},
  onSent,
  onNotify,
}) {
  const ch = String(channel || "whatsapp").toLowerCase();

  const availableTemplates = useMemo(
    () =>
      collectChannelTemplateCandidates({
        channel: ch,
        templates,
        campaign,
      }),
    [ch, templates, campaign]
  );

  const allowedVars = useMemo(
    () =>
      getAllowedTemplateVariables({
        callFields,
        forms,
        campaign,
        channel: ch,
        customDefaults: {
          ...variableDefaults,
          ...(campaign?.[`${ch}_variable_defaults`] || {}),
          ...(campaign?.whatsapp_variable_defaults || {}),
        },
      }),
    [callFields, forms, campaign, ch, variableDefaults]
  );

  const allowedKeys = useMemo(
    () => allowedVars.map((v) => v.key),
    [allowedVars]
  );

  const mergedDefaults = useMemo(() => {
    const out = { ...DEFAULT_VARIABLE_PLACEHOLDERS };
    for (const v of allowedVars) {
      out[v.key] = v.defaultValue;
    }
    return out;
  }, [allowedVars]);

  const vars = useMemo(
    () =>
      buildTemplateContext({
        lead,
        campaign,
        agentName,
        phone,
        email,
        disposition,
        secondaryDisposition,
        followUpAt,
        remark,
        callbackNumber,
      }),
    [
      lead,
      campaign,
      agentName,
      phone,
      email,
      disposition,
      secondaryDisposition,
      followUpAt,
      remark,
      callbackNumber,
    ]
  );

  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [subjectValue, setSubjectValue] = useState("");
  const [customMessage, setCustomMessage] = useState("");

  useEffect(() => {
    if (!open) return;
    const firstTpl = availableTemplates[0];
    const firstId = firstTpl?.id || firstTpl?.name || `${ch}-default`;
    setSelectedTemplateId(firstId);
    setSubjectValue(
      renderTemplateText(
        firstTpl?.subject ||
          (vars.campaign_name
            ? `Follow-up: ${vars.campaign_name}`
            : `Follow-up${vars.customer_name ? ` for ${vars.customer_name}` : ""}`),
        vars,
        { allowedKeys, defaultValues: mergedDefaults }
      )
    );
    setCustomMessage(
      renderTemplateText(
        firstTpl?.body || firstTpl?.message || firstTpl?.content || firstTpl?.text || "",
        vars,
        { allowedKeys, defaultValues: mergedDefaults }
      )
    );
  }, [open, availableTemplates, vars, allowedKeys, mergedDefaults, ch]);

  if (!open) return null;

  const activeTemplate =
    availableTemplates.find(
      (t) => String(t?.id || t?.name) === String(selectedTemplateId)
    ) || availableTemplates[0];

  function handleSelectTemplate(nextId) {
    setSelectedTemplateId(nextId);
    const chosen = availableTemplates.find(
      (t) => String(t?.id || t?.name) === String(nextId)
    );
    const rawBody =
      chosen?.body || chosen?.message || chosen?.content || chosen?.text || "";
    const rawSubject =
      chosen?.subject ||
      (vars.campaign_name
        ? `Follow-up: ${vars.campaign_name}`
        : `Follow-up${vars.customer_name ? ` for ${vars.customer_name}` : ""}`);
    setSubjectValue(
      renderTemplateText(rawSubject, vars, {
        allowedKeys,
        defaultValues: mergedDefaults,
      })
    );
    setCustomMessage(
      renderTemplateText(rawBody, vars, {
        allowedKeys,
        defaultValues: mergedDefaults,
      })
    );
  }

  function handleSend(e) {
    e?.preventDefault?.();
    const textToSend = String(customMessage || "").trim();

    if (ch === "email") {
      const targetEmail = String(email || lead?.email || "").trim();
      if (!targetEmail) {
        onNotify?.("Valid email address is required to send Email.");
        return;
      }
      if (typeof window !== "undefined") {
        const mailtoUrl = `mailto:${encodeURIComponent(
          targetEmail
        )}?subject=${encodeURIComponent(
          subjectValue || ""
        )}&body=${encodeURIComponent(textToSend)}`;
        window.open(mailtoUrl, "_blank", "noopener,noreferrer");
      }
      onSent?.({
        channel: "email",
        email: targetEmail,
        subject: subjectValue,
        template: activeTemplate,
        message: textToSend,
      });
      onNotify?.(
        `Opened mail client for ${targetEmail} using template "${
          activeTemplate?.name || "Selected Template"
        }".`
      );
      onClose?.();
      return;
    }

    const digits = normalizePhoneDigits(phone);
    const dialTarget = normalizeDialNumber(phone);
    if (!digits && !dialTarget) {
      onNotify?.(
        `Valid phone number is required to send ${
          ch === "sms" ? "SMS" : "WhatsApp"
        }.`
      );
      return;
    }

    if (typeof window !== "undefined") {
      if (ch === "sms") {
        window.open(
          `sms:${dialTarget || digits}${
            textToSend ? `?body=${encodeURIComponent(textToSend)}` : ""
          }`,
          "_blank",
          "noopener,noreferrer"
        );
      } else {
        const waUrl = digits
          ? `https://wa.me/${digits}${
              textToSend ? `?text=${encodeURIComponent(textToSend)}` : ""
            }`
          : `https://wa.me/${
              textToSend ? `?text=${encodeURIComponent(textToSend)}` : ""
            }`;
        window.open(waUrl, "_blank", "noopener,noreferrer");
      }
    }

    onSent?.({
      channel: ch,
      phone: String(phone || "").trim(),
      template: activeTemplate,
      message: textToSend,
    });
    onNotify?.(
      `Prepared ${
        ch === "sms" ? "SMS" : "WhatsApp"
      } using template "${activeTemplate?.name || "Selected Template"}".`
    );
    onClose?.();
  }

  const recipientLabel =
    ch === "email"
      ? String(email || lead?.email || "Customer")
      : `${
          vars.customer_name || mergedDefaults.customer_name || "Customer"
        } (${phone || "—"})`;

  const actionLabel =
    ch === "email"
      ? "Send Email"
      : ch === "sms"
      ? "Send SMS"
      : "Send on WhatsApp";

  const accentBorder =
    ch === "email" ? "#4338ca" : ch === "sms" ? "#0e7490" : "#15803d";
  const accentBg =
    ch === "email" ? "#4f46e5" : ch === "sms" ? "#0891b2" : "#16a34a";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Choose ${ch.toUpperCase()} Template`}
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
        onSubmit={handleSend}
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
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <strong style={{ fontSize: 15, color: "#0f172a" }}>
            Send {ch === "email" ? "Email" : ch === "sms" ? "SMS" : "WhatsApp"}{" "}
            to {recipientLabel}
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

        <label
          style={{
            display: "grid",
            gap: 6,
            fontSize: 12.5,
            fontWeight: 700,
            color: "#334155",
          }}
        >
          <span>Select Template ({availableTemplates.length} available)</span>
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

        {ch === "email" && (
          <label
            style={{
              display: "grid",
              gap: 6,
              fontSize: 12.5,
              fontWeight: 700,
              color: "#334155",
            }}
          >
            <span>Subject</span>
            <input
              type="text"
              value={subjectValue}
              onChange={(e) => setSubjectValue(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                fontSize: 13,
                boxSizing: "border-box",
              }}
            />
          </label>
        )}

        <label
          style={{
            display: "grid",
            gap: 6,
            fontSize: 12.5,
            fontWeight: 700,
            color: "#334155",
          }}
        >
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
              border: `1px solid ${accentBorder}`,
              background: accentBg,
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            {actionLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

export const WhatsAppTemplateModal = ChannelTemplateModal;

export function ChannelActionButton({
  channel = "whatsapp",
  label,
  phone = "",
  email = "",
  name = "",
  lead = null,
  campaign = null,
  campaignName = "",
  agentName = "",
  disposition = "",
  secondaryDisposition = "",
  followUpAt = "",
  remark = "",
  callbackNumber = "",
  templates = [],
  callFields = [],
  forms = [],
  variableDefaults = {},
  hidePhoneNumbers = false,
  onSent,
  onNotify,
  compact = false,
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const ch = String(channel || "whatsapp").toLowerCase();

  const resolvedEmail = String(email || lead?.email || "").trim();
  const resolvedPhone = String(phone || lead?.phone || "").trim();
  if (ch === "email" && !resolvedEmail) return null;
  if (ch !== "email" && !resolvedPhone) return null;

  const displayPhone = hidePhoneNumbers ? "****" : resolvedPhone;
  const resolvedLead = lead || { name, phone: resolvedPhone, email: resolvedEmail };
  const resolvedCampaign =
    campaign || (campaignName ? { name: campaignName } : null);

  const styleMap =
    ch === "email"
      ? {
          border: "1px solid #4338ca",
          background: "#eef2ff",
          color: "#4338ca",
        }
      : ch === "sms"
      ? {
          border: "1px solid #0e7490",
          background: "#ecfeff",
          color: "#0e7490",
        }
      : {
          border: "1px solid #15803d",
          background: "#ecfdf5",
          color: "#15803d",
        };

  const buttonText =
    label ||
    (ch === "email"
      ? `Email ${resolvedEmail}`
      : ch === "sms"
      ? `SMS ${displayPhone}`
      : `WhatsApp ${displayPhone}`);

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
          ...styleMap,
          fontWeight: 700,
          fontSize: compact ? 12 : 12.5,
          cursor: "pointer",
        }}
      >
        {buttonText}
      </button>

      <ChannelTemplateModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        channel={ch}
        phone={resolvedPhone}
        email={resolvedEmail}
        lead={resolvedLead}
        campaign={resolvedCampaign}
        agentName={agentName}
        disposition={disposition}
        secondaryDisposition={secondaryDisposition}
        followUpAt={followUpAt}
        remark={remark}
        callbackNumber={callbackNumber}
        templates={templates}
        callFields={callFields}
        forms={forms}
        variableDefaults={variableDefaults}
        onSent={onSent}
        onNotify={onNotify}
      />
    </>
  );
}

export function WhatsAppActionButton(props) {
  return <ChannelActionButton {...props} channel="whatsapp" />;
}

export function CallingChannelBar({
  phone,
  email,
  lead = null,
  campaign = null,
  profile = null,
  agentName = "",
  disposition = "",
  secondaryDisposition = "",
  followUpAt = "",
  remark = "",
  callbackNumber = "",
  callFields = [],
  forms = [],
  whatsappTemplates = [],
  smsTemplates = [],
  emailTemplates = [],
  variableDefaults = {},
  hidePhoneNumbers = false,
  compact = false,
  onDialLead,
  onNotify,
}) {
  const [mobileModalInfo, setMobileModalInfo] = useState(null);
  const [activeModalChannel, setActiveModalChannel] = useState(null);

  const normalizedPhone = normalizeDialNumber(phone);
  const targetEmail = String(email || lead?.email || "").trim();

  function handleCallClick(e) {
    e?.stopPropagation?.();
    if (!normalizedPhone) {
      onNotify?.("No phone number available for this prospect.");
      return;
    }
    executeTelephonyCall({
      phone: normalizedPhone,
      lead,
      campaign,
      profile,
      onDialLead,
      onNotify,
      onOpenMobileModal: (info) => setMobileModalInfo(info),
    });
  }

  function handleChannelOpen(e, ch) {
    e?.stopPropagation?.();
    if (ch === "email") {
      if (!targetEmail) {
        onNotify?.("No email address available for this prospect.");
        return;
      }
      setActiveModalChannel("email");
      return;
    }
    if (!normalizedPhone) {
      onNotify?.(
        `No phone number available for ${ch === "sms" ? "SMS" : "WhatsApp"}.`
      );
      return;
    }
    setActiveModalChannel(ch);
  }

  const templatesForActiveChannel =
    activeModalChannel === "email"
      ? emailTemplates
      : activeModalChannel === "sms"
      ? smsTemplates
      : whatsappTemplates;

  const btnBaseStyle = {
    padding: compact ? "4px 8px" : "5px 10px",
    borderRadius: 6,
    fontSize: compact ? 11.5 : 12,
    fontWeight: 700,
    cursor: "pointer",
    lineHeight: 1.2,
  };

  return (
    <>
      <MobilePhoneCallModal
        callInfo={mobileModalInfo}
        hidePhoneNumbers={hidePhoneNumbers}
        onClose={() => setMobileModalInfo(null)}
        onNotify={onNotify}
      />

      <ChannelTemplateModal
        open={Boolean(activeModalChannel)}
        onClose={() => setActiveModalChannel(null)}
        channel={activeModalChannel || "whatsapp"}
        phone={normalizedPhone}
        email={targetEmail}
        lead={lead}
        campaign={campaign}
        agentName={agentName}
        disposition={disposition}
        secondaryDisposition={secondaryDisposition}
        followUpAt={followUpAt}
        remark={remark}
        callbackNumber={callbackNumber}
        templates={templatesForActiveChannel}
        callFields={callFields}
        forms={forms}
        variableDefaults={variableDefaults}
        onNotify={onNotify}
      />

      <div
        style={{
          display: "inline-flex",
          gap: 5,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <button
          type="button"
          onClick={handleCallClick}
          disabled={!normalizedPhone}
          style={{
            ...btnBaseStyle,
            border: "1px solid #1d4ed8",
            background: "#eff6ff",
            color: "#1d4ed8",
            opacity: normalizedPhone ? 1 : 0.5,
          }}
        >
          Call
        </button>

        <button
          type="button"
          onClick={(e) => handleChannelOpen(e, "sms")}
          disabled={!normalizedPhone}
          style={{
            ...btnBaseStyle,
            border: "1px solid #0e7490",
            background: "#ecfeff",
            color: "#0e7490",
            opacity: normalizedPhone ? 1 : 0.5,
          }}
        >
          SMS
        </button>

        <button
          type="button"
          onClick={(e) => handleChannelOpen(e, "whatsapp")}
          disabled={!normalizedPhone}
          style={{
            ...btnBaseStyle,
            border: "1px solid #15803d",
            background: "#f0fdf4",
            color: "#15803d",
            opacity: normalizedPhone ? 1 : 0.5,
          }}
        >
          WhatsApp
        </button>

        <button
          type="button"
          onClick={(e) => handleChannelOpen(e, "email")}
          disabled={!targetEmail}
          style={{
            ...btnBaseStyle,
            border: "1px solid #4338ca",
            background: "#eef2ff",
            color: "#4338ca",
            opacity: targetEmail ? 1 : 0.5,
          }}
        >
          Email
        </button>
      </div>
    </>
  );
}
