// Server-safe channel/template core. NO "use client", NO React.
// Import this from API routes and server code.

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(val) {
  return UUID_REGEX.test(String(val || "").trim());
}

export function getCustomFields(lead) {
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

export const BASE_VARIABLE_DEFINITIONS = [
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

export function formatDateTimeSafe(val) {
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
