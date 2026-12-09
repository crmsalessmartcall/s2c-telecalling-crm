export function toKey(raw) {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (cleaned === "to_field") return "to";
  return cleaned;
} 

export function getTemplateProjectId(tpl) {
  return tpl?.project_id || tpl?.campaign_id || tpl?.projectId || "";
}

export function normalizeSecondaryList(disp) {
  const raw = Array.isArray(disp?.secondary_options)
    ? disp.secondary_options
    : Array.isArray(disp?.sub_dispositions)
    ? disp.sub_dispositions
    : typeof disp?.secondary_options === "string"
    ? disp.secondary_options.split(",")
    : typeof disp?.sub_dispositions === "string"
    ? disp.sub_dispositions.split(",")
    : [];
  return raw.map((s) => String(s || "").trim()).filter(Boolean);
}

export function normalizeOptionsList(raw) {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s || "").trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function normalizeFormFields(fields = []) {
  return (Array.isArray(fields) ? fields : []).map((f, idx) => {
    const label = String(f?.label || f?.name || f?.key || `Field ${idx + 1}`).trim();
    const fieldType = String(f?.field_type || f?.type || "text").toLowerCase();
    const options = normalizeOptionsList(f?.options);
    return {
      key: String(f?.key || f?.field_key || toKey(label) || `field_${idx + 1}`),
      label,
      field_type: ["text", "number", "date", "select", "radio"].includes(fieldType)
        ? fieldType
        : "text",
      options,
    };
  });
}

const STANDARD_TEMPLATE_VARIABLES = [
  { token: "{{customer_name}}", key: "customer_name", label: "Customer Name", source: "Standard Field", defaultPlaceholder: "Dear Customer" },
  { token: "{{phone}}", key: "phone", label: "Phone Number", source: "Standard Field", defaultPlaceholder: "" },
  { token: "{{campaign_name}}", key: "campaign_name", label: "Campaign Name", source: "Standard Field", defaultPlaceholder: "our campaign" },
  { token: "{{campaign_id}}", key: "campaign_id", label: "Campaign ID", source: "Standard Field", defaultPlaceholder: "" },
  { token: "{{lead_id}}", key: "lead_id", label: "Lead ID", source: "Standard Field", defaultPlaceholder: "" },
  { token: "{{agent_name}}", key: "agent_name", label: "Agent Name", source: "Standard Field", defaultPlaceholder: "our team" },
  { token: "{{status}}", key: "status", label: "Lead Status", source: "Standard Field", defaultPlaceholder: "open" },
  { token: "{{disposition}}", key: "disposition", label: "Disposition", source: "Standard Field", defaultPlaceholder: "" },
  { token: "{{secondary_disposition}}", key: "secondary_disposition", label: "Secondary Disposition", source: "Standard Field", defaultPlaceholder: "" },
  { token: "{{follow_up_at}}", key: "follow_up_at", label: "Follow Up Date & Time", source: "Standard Field", defaultPlaceholder: "upcoming" },
  { token: "{{remark}}", key: "remark", label: "Call Remark", source: "Standard Field", defaultPlaceholder: "" },
  { token: "{{callback_number}}", key: "callback_number", label: "Callback Number", source: "Standard Field", defaultPlaceholder: "" },
  { token: "{{source}}", key: "source", label: "Lead Source", source: "Standard Field", defaultPlaceholder: "direct inquiry" },
  { token: "{{upload_type}}", key: "upload_type", label: "Upload Type", source: "Standard Field", defaultPlaceholder: "standard" },
  { token: "{{created_at}}", key: "created_at", label: "Created Date", source: "Standard Field", defaultPlaceholder: "" },
];

export function buildTemplateVariables({ callFields = [], forms = [] } = {}) {
  const map = new Map();
  for (const item of STANDARD_TEMPLATE_VARIABLES) {
    map.set(item.key, { ...item });
  }

  for (const cf of Array.isArray(callFields) ? callFields : []) {
    const key = toKey(cf?.field_key || cf?.label);
    if (!key) continue;
    const label = String(cf?.label || key).trim();
    const existing = map.get(key);
    map.set(key, {
      token: `{{${key}}}`,
      key,
      label,
      source: existing ? `${existing.source} / Custom Field` : "Campaign / Custom Field",
      defaultPlaceholder: existing?.defaultPlaceholder || "",
    });
  }

  for (const fm of Array.isArray(forms) ? forms : []) {
    const formName = String(fm?.name || "Form").trim();
    for (const ff of Array.isArray(fm?.fields) ? fm.fields : []) {
      const key = toKey(ff?.key || ff?.label);
      if (!key) continue;
      const label = String(ff?.label || key).trim();
      const existing = map.get(key);
      map.set(key, {
        token: `{{${key}}}`,
        key,
        label,
        source: existing ? `${existing.source}, ${formName}` : `Form (${formName})`,
        defaultPlaceholder: existing?.defaultPlaceholder || "",
      });
    }
  }

  return Array.from(map.values());
}

export function renderTemplateWithPlaceholders(text, contextMap = {}, defaultPlaceholders = {}) {
  const raw = String(text || "");
  return raw.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, token) => {
    const key = String(token || "").trim().toLowerCase();
    const liveVal = Object.prototype.hasOwnProperty.call(contextMap, key)
      ? String(contextMap[key] ?? "").trim()
      : "";
    if (liveVal) return liveVal;

    const fallback = Object.prototype.hasOwnProperty.call(defaultPlaceholders, key)
      ? String(defaultPlaceholders[key] ?? "").trim()
      : "";
    if (fallback) return fallback;

    return match;
  });
}

export function buildAuthHeaders(session) {
  return {
    "Content-Type": "application/json",
    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
  };
}

export function getEffectiveTenantId({ session, profile, selectedTenantScope, campaign }) {
  return profile?.role === "super_admin" && selectedTenantScope
    ? selectedTenantScope
    : profile?.tenant_id || campaign?.tenant_id || "";
}

export function buildTemplateAuthHeaders({ session, profile, selectedTenantScope, campaign }) {
  const effectiveTenantId = getEffectiveTenantId({
    session,
    profile,
    selectedTenantScope,
    campaign,
  });
  return {
    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    ...(effectiveTenantId ? { "x-tenant-id": effectiveTenantId } : {}),
    ...(profile?.id ? { "x-user-id": profile.id } : {}),
  };
}

export function tenantPayloadExtra({ profile, selectedTenantScope, campaign }) {
  const effectiveTenantId = getEffectiveTenantId({
    profile,
    selectedTenantScope,
    campaign,
  });
  return effectiveTenantId ? { tenant_id: effectiveTenantId } : {};
}
