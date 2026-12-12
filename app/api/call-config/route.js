import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import { recordAdminActivity } from "@/lib/activityTracker";
import {
  isUuid,
  normalizeChannelTemplateRow,
  resolveTemplatePlaceholders,
  seedCampaignFromGlobalDefaults,
} from "@/lib/channelCore";

export const dynamic = "force-dynamic";

const GLOBAL_DEFAULTS_KEY = "__global_campaign_defaults__";

const CONFIG_EDITOR_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "supervisor",
  "team_lead",
  "team_leader",
  "tl",
  "manager",
]);

const FALLBACK_GLOBAL_DEFAULTS = {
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
  sms_templates: [],
  email_templates: [],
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

function isSuperAdminProfile(profile) {
  return String(profile?.role || "").trim().toLowerCase() === "super_admin";
}

function canEditCallConfig(profile) {
  const role = String(profile?.role || "").trim().toLowerCase();
  return CONFIG_EDITOR_ROLES.has(role);
}

async function requireAuthenticatedCaller(supabase, req) {
  const caller = await getCallerProfile(req, supabase);
  if (caller?.error || !caller?.profile) {
    return {
      error: NextResponse.json(
        { error: caller?.error || "Unauthorized" },
        { status: caller?.status || 401 }
      ),
    };
  }
  return { profile: caller.profile, user: caller.user };
}

async function resolveProjectInfo(supabase, projectId) {
  if (!projectId || !isUuid(projectId)) return null;
  for (const table of ["projects", "campaigns"]) {
    const { data, error } = await supabase
      .from(table)
      .select("id, name, tenant_id")
      .eq("id", projectId)
      .maybeSingle();
    if (!error && data) {
      return data;
    }
  }
  return null;
}

async function safeRecordAdminActivity(payload) {
  try {
    await recordAdminActivity(payload);
  } catch {
    // Never fail template/config mutations if activity logging encounters a non-fatal error
  }
}

export async function readGlobalCampaignDefaultsWithMeta(supabase) {
  const defaults = {
    dispositions: [...FALLBACK_GLOBAL_DEFAULTS.dispositions],
    forms: [...FALLBACK_GLOBAL_DEFAULTS.forms],
    whatsapp_templates: [...FALLBACK_GLOBAL_DEFAULTS.whatsapp_templates],
    sms_templates: [...FALLBACK_GLOBAL_DEFAULTS.sms_templates],
    email_templates: [...FALLBACK_GLOBAL_DEFAULTS.email_templates],
    call_fields: [...FALLBACK_GLOBAL_DEFAULTS.call_fields],
  };
  const meta = { source: "fallback", record_id: null, warning: "" };

  if (!supabase) {
    meta.warning = "Supabase client not configured.";
    return { defaults, ...meta };
  }

  try {
    const { data, error } = await supabase
      .from("projects")
      .select("id, description, status")
      .eq("name", GLOBAL_DEFAULTS_KEY)
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error) {
      meta.warning = `Could not read global defaults: ${error.message}`;
    } else if (!data) {
      meta.warning =
        "Global defaults have never been saved. New campaigns use built-in defaults.";
    } else if (!data.description) {
      meta.record_id = data.id;
      meta.warning = "Global defaults record is empty.";
    } else {
      meta.record_id = data.id;
      let parsed = null;
      try {
        parsed = JSON.parse(data.description);
      } catch {
        meta.warning =
          "Global defaults record is not valid JSON (it may have been cut off). Save again.";
      }
      if (parsed && typeof parsed === "object") {
        for (const key of Object.keys(defaults)) {
          if (Array.isArray(parsed[key])) defaults[key] = parsed[key];
        }
        meta.source = "saved";
      }
    }
  } catch (err) {
    meta.warning = err?.message || "Failed to read global defaults.";
  }

  return { defaults, ...meta };
}

export async function readGlobalCampaignDefaults(supabase) {
  const { defaults } = await readGlobalCampaignDefaultsWithMeta(supabase);
  return defaults;
}

async function writeGlobalCampaignDefaults(supabase, payload) {
  const cleanPayload = {
    dispositions: Array.isArray(payload?.dispositions)
      ? payload.dispositions
      : FALLBACK_GLOBAL_DEFAULTS.dispositions,
    forms: Array.isArray(payload?.forms)
      ? payload.forms
      : FALLBACK_GLOBAL_DEFAULTS.forms,
    whatsapp_templates: Array.isArray(payload?.whatsapp_templates)
      ? payload.whatsapp_templates
      : FALLBACK_GLOBAL_DEFAULTS.whatsapp_templates,
    sms_templates: Array.isArray(payload?.sms_templates)
      ? payload.sms_templates
      : FALLBACK_GLOBAL_DEFAULTS.sms_templates,
    email_templates: Array.isArray(payload?.email_templates)
      ? payload.email_templates
      : FALLBACK_GLOBAL_DEFAULTS.email_templates,
    call_fields: Array.isArray(payload?.call_fields)
      ? payload.call_fields
      : FALLBACK_GLOBAL_DEFAULTS.call_fields,
  };

  const serialized = JSON.stringify(cleanPayload);

  const { data: existing, error: findErr } = await supabase
    .from("projects")
    .select("id, status")
    .eq("name", GLOBAL_DEFAULTS_KEY)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (findErr) {
    throw new Error(
      `Failed to lookup global defaults record: ${findErr.message}`
    );
  }

  if (existing?.id) {
    const nextStatus = existing.status || "system_template";
    let { error: updErr } = await supabase
      .from("projects")
      .update({ description: serialized, status: nextStatus })
      .eq("id", existing.id);

    if (updErr && nextStatus === "system_template") {
      ({ error: updErr } = await supabase
        .from("projects")
        .update({ description: serialized, status: "inactive" })
        .eq("id", existing.id));
    }

    if (updErr) {
      throw new Error(`Failed to update global defaults: ${updErr.message}`);
    }
    return cleanPayload;
  }

  const { data: firstTenant, error: tenantErr } = await supabase
    .from("tenants")
    .select("id")
    .limit(1)
    .maybeSingle();

  if (tenantErr || !firstTenant?.id) {
    throw new Error(
      tenantErr?.message || "No tenant found to anchor global defaults record."
    );
  }

  let { error: insErr } = await supabase.from("projects").insert({
    tenant_id: firstTenant.id,
    name: GLOBAL_DEFAULTS_KEY,
    description: serialized,
    status: "system_template",
  });

  if (insErr) {
    ({ error: insErr } = await supabase.from("projects").insert({
      tenant_id: firstTenant.id,
      name: GLOBAL_DEFAULTS_KEY,
      description: serialized,
      status: "inactive",
    }));
  }

  if (insErr) {
    throw new Error(`Failed to insert global defaults: ${insErr.message}`);
  }

  return cleanPayload;
}

async function resolveTenantId({ supabase, req, body, projectId, callerProfile }) {
  const isSuperAdmin = isSuperAdminProfile(callerProfile);

  const requestedCandidates = [
    body?.tenant_id,
    body?.tenantId,
    req?.headers?.get?.("x-tenant-id"),
    body?.disposition?.tenant_id,
    body?.field?.tenant_id,
    body?.call_field?.tenant_id,
    body?.form?.tenant_id,
    body?.whatsapp_template?.tenant_id,
    body?.sms_template?.tenant_id,
    body?.template?.tenant_id,
    body?.email_template?.tenant_id,
  ];

  // Non-super-admins are locked to their own tenant
  if (!isSuperAdmin) {
    if (callerProfile?.tenant_id && isUuid(callerProfile.tenant_id)) {
      return String(callerProfile.tenant_id).trim();
    }
    return null;
  }

  for (const cand of requestedCandidates) {
    const trimmed = String(cand || "").trim();
    if (isUuid(trimmed)) return trimmed;
  }

  const projInfo = await resolveProjectInfo(supabase, projectId);
  if (projInfo?.tenant_id && isUuid(projInfo.tenant_id)) {
    return String(projInfo.tenant_id).trim();
  }

  if (callerProfile?.tenant_id && isUuid(callerProfile.tenant_id)) {
    return String(callerProfile.tenant_id).trim();
  }

  const { data: fallbackTenant } = await supabase
    .from("tenants")
    .select("id")
    .limit(1)
    .maybeSingle();
  if (fallbackTenant?.id && isUuid(fallbackTenant.id)) {
    return String(fallbackTenant.id).trim();
  }

  return null;
}

function resolveKind(rawKind) {
  const k = String(rawKind || "disposition").trim().toLowerCase();
  if (
    k === "form" ||
    k === "forms" ||
    k === "campaign_form" ||
    k === "campaign_forms"
  ) {
    return "form";
  }
  if (
    k === "field" ||
    k === "fields" ||
    k === "call_field" ||
    k === "call_fields" ||
    k === "custom_field"
  ) {
    return "field";
  }
  if (
    k === "whatsapp" ||
    k === "whatsapp_template" ||
    k === "whatsapp_templates" ||
    k === "campaign_whatsapp_templates"
  ) {
    return "whatsapp_template";
  }
  if (
    k === "sms" ||
    k === "sms_template" ||
    k === "sms_templates" ||
    k === "campaign_sms_templates"
  ) {
    return "sms_template";
  }
  if (
    k === "email" ||
    k === "email_template" ||
    k === "email_templates" ||
    k === "campaign_email_templates"
  ) {
    return "email_template";
  }
  return "disposition";
}

function tableForKind(kind) {
  if (kind === "form") return "campaign_forms";
  if (kind === "field") return "call_fields";
  if (kind === "whatsapp_template") return "campaign_whatsapp_templates";
  if (kind === "sms_template") return "campaign_sms_templates";
  if (kind === "email_template") return "campaign_email_templates";
  return "dispositions";
}

function cleanSecondaryConfig(raw) {
  let list = raw;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((s) => ({
      name: String(s?.name || "").trim(),
      requires_followup:
        typeof s?.requires_followup === "boolean" ? s.requires_followup : null,
      linked_status: String(s?.linked_status || "").trim(),
    }))
    .filter((s) => s.name);
}

function isMissingColumnError(err, colName) {
  const msg = String(err?.message || "").toLowerCase();
  return (
    msg.includes(colName.toLowerCase()) &&
    (msg.includes("column") || msg.includes("schema cache"))
  );
}

const OPTIONAL_SCHEMA_COLS = [
  "campaign_id",
  "project_id",
  "tenant_id",
  "is_displayed",
  "is_editable",
  "secondary_options",
  "requires_followup",
  "linked_status",
  "secondary_config",
  "options",
  "field_type",
  "field_key",
  "key",
  "linked_dispositions",
  "fields",
  "category",
  "sender_id",
  "dlt_template_id",
  "template_id",
  "status",
  "is_active",
  "is_default",
  "from_name",
  "reply_to_email",
  "reply_to",
  "body",
  "content",
  "message",
  "subject",
  "variable_defaults",
  "variable_fallbacks",
  "default_placeholders",
  "fallback_values",
  "fallbacks",
  "variables",
  "created_by",
  "updated_at",
];

async function safeInsertSingle(supabase, table, initialPayload) {
  let current = { ...initialPayload };
  for (let i = 0; i <= OPTIONAL_SCHEMA_COLS.length; i += 1) {
    const res = await supabase.from(table).insert(current).select().single();
    if (!res.error) return res;

    const badCol = OPTIONAL_SCHEMA_COLS.find(
      (col) => col in current && isMissingColumnError(res.error, col)
    );
    if (!badCol) return res;
    delete current[badCol];
  }
  return await supabase.from(table).insert(current).select().single();
}

async function resetDefaultTemplateFlag(supabase, table, tenantId, projectId) {
  if (!supabase || !table || !isUuid(projectId)) return;
  let query = supabase
    .from(table)
    .update({ is_default: false })
    .or(`project_id.eq.${projectId},campaign_id.eq.${projectId}`);
  if (tenantId && isUuid(tenantId)) {
    query = query.eq("tenant_id", tenantId);
  }
  const res = await query;
  if (res.error && isMissingColumnError(res.error, "campaign_id")) {
    let fallback = supabase
      .from(table)
      .update({ is_default: false })
      .eq("project_id", projectId);
    if (tenantId && isUuid(tenantId)) {
      fallback = fallback.eq("tenant_id", tenantId);
    }
    await fallback;
  }
}

export async function seedNewCampaignDefaults({
  supabase,
  tenantId,
  projectId,
  createdBy = null,
}) {
  const globalDefaults = await readGlobalCampaignDefaults(supabase);
  return await seedCampaignFromGlobalDefaults({
    supabase,
    globalDefaults,
    tenantId,
    projectId,
    createdBy,
    insertRowFn: (table, row) => safeInsertSingle(supabase, table, row),
  });
}

async function safeUpdateSingle(supabase, table, id, initialUpdates) {
  let current = { ...initialUpdates };
  for (let i = 0; i <= OPTIONAL_SCHEMA_COLS.length; i += 1) {
    if (Object.keys(current).length === 0) {
      const existing = await supabase
        .from(table)
        .select("*")
        .eq("id", id)
        .maybeSingle();
      return { data: existing.data || { id }, error: existing.error };
    }
    const res = await supabase
      .from(table)
      .update(current)
      .eq("id", id)
      .select()
      .single();
    if (!res.error) return res;

    const badCol = OPTIONAL_SCHEMA_COLS.find(
      (col) => col in current && isMissingColumnError(res.error, col)
    );
    if (!badCol) return res;
    delete current[badCol];
  }
  return await supabase.from(table).update(current).eq("id", id).select().single();
}

async function queryByProjectOrCampaign(supabase, table, idVal, tenantId = "") {
  let res;
  if (!idVal) {
    res = await supabase.from(table).select("*");
  } else {
    res = await supabase
      .from(table)
      .select("*")
      .or(`project_id.eq.${idVal},campaign_id.eq.${idVal}`);

    if (res.error && isMissingColumnError(res.error, "campaign_id")) {
      res = await supabase.from(table).select("*").eq("project_id", idVal);
    } else if (res.error && isMissingColumnError(res.error, "project_id")) {
      res = await supabase.from(table).select("*").eq("campaign_id", idVal);
    }
  }

  if (!res.error && tenantId && isUuid(tenantId) && Array.isArray(res.data)) {
    return {
      ...res,
      data: res.data.filter(
        (row) => row?.tenant_id && String(row.tenant_id) === String(tenantId)
      ),
    };
  }
  return res;
}

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const auth = await requireAuthenticatedCaller(supabase, req);
    if (auth.error) return auth.error;
    const callerProfile = auth.profile;
    const isSuperAdmin = isSuperAdminProfile(callerProfile);

    const { searchParams } = new URL(req.url);
    const scope = String(searchParams.get("scope") || "").trim().toLowerCase();

    if (scope === "global_defaults") {
      if (!isSuperAdmin) {
        return NextResponse.json(
          { error: "Forbidden: only Super Admin can view global defaults." },
          { status: 403 }
        );
      }
      const { defaults, source, record_id, warning } =
        await readGlobalCampaignDefaultsWithMeta(supabase);
      return NextResponse.json({
        ok: true,
        global_defaults: defaults,
        source,
        record_id,
        warning,
      });
    }

    const projectId = String(
      searchParams.get("project_id") || searchParams.get("campaign_id") || ""
    ).trim();

    const requestedTenantId = String(searchParams.get("tenant_id") || "").trim();
    const effectiveTenantId = isSuperAdmin
      ? requestedTenantId
      : String(callerProfile?.tenant_id || "").trim();

    if (!isSuperAdmin && (!effectiveTenantId || !isUuid(effectiveTenantId))) {
      return NextResponse.json(
        { error: "No tenant assigned to user." },
        { status: 400 }
      );
    }

    if (projectId && isUuid(projectId) && !isSuperAdmin) {
      const projInfo = await resolveProjectInfo(supabase, projectId);
      if (
        projInfo?.tenant_id &&
        String(projInfo.tenant_id) !== String(effectiveTenantId)
      ) {
        return NextResponse.json(
          { error: "Forbidden: campaign belongs to another tenant." },
          { status: 403 }
        );
      }
    }

    const [dispRes, fieldRes, formRes, waRes, smsRes, emailRes] =
      await Promise.all([
        queryByProjectOrCampaign(
          supabase,
          "dispositions",
          projectId,
          effectiveTenantId
        ),
        queryByProjectOrCampaign(
          supabase,
          "call_fields",
          projectId,
          effectiveTenantId
        ),
        queryByProjectOrCampaign(
          supabase,
          "campaign_forms",
          projectId,
          effectiveTenantId
        ),
        queryByProjectOrCampaign(
          supabase,
          "campaign_whatsapp_templates",
          projectId,
          effectiveTenantId
        ),
        queryByProjectOrCampaign(
          supabase,
          "campaign_sms_templates",
          projectId,
          effectiveTenantId
        ),
        queryByProjectOrCampaign(
          supabase,
          "campaign_email_templates",
          projectId,
          effectiveTenantId
        ),
      ]);

    const dispositions = dispRes.error ? [] : dispRes.data || [];
    const call_fields = fieldRes.error ? [] : fieldRes.data || [];
    const forms = formRes.error ? [] : formRes.data || [];
    const whatsapp_templates = waRes.error
      ? []
      : (waRes.data || []).map((row) =>
          normalizeChannelTemplateRow(row, "whatsapp")
        );
    const sms_templates = smsRes.error
      ? []
      : (smsRes.data || []).map((row) =>
          normalizeChannelTemplateRow(row, "sms")
        );
    const email_templates = emailRes.error
      ? []
      : (emailRes.data || []).map((row) =>
          normalizeChannelTemplateRow(row, "email")
        );

    return NextResponse.json({
      ok: true,
      dispositions,
      call_fields,
      fields: call_fields,
      forms,
      whatsapp_templates,
      sms_templates,
      email_templates,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load call configuration." },
      { status: 500 }
    );
  }
}

function normalizeFieldName(v) {
  return String(v || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// Returns the existing campaign field that already uses this label or key
// (case-insensitive, punctuation-insensitive), or null.
async function findDuplicateCampaignField(
  supabase,
  { projectId, label, key, excludeId = "" }
) {
  if (!projectId) return null;
  const wanted = new Set(
    [normalizeFieldName(label), normalizeFieldName(key)].filter(Boolean)
  );
  if (wanted.size === 0) return null;
  let rows = null;
  for (const col of ["project_id", "campaign_id"]) {
    const { data, error } = await supabase
      .from("call_fields")
      .select("*")
      .eq(col, projectId);
    if (!error) {
      rows = data || [];
      break;
    }
  }
  for (const row of rows || []) {
    if (excludeId && String(row.id) === String(excludeId)) continue;
    const names = [
      normalizeFieldName(row.label),
      normalizeFieldName(row.field_key),
      normalizeFieldName(row.key),
    ];
    if (names.some((n) => n && wanted.has(n))) return row;
  }
  return null;
}

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const auth = await requireAuthenticatedCaller(supabase, req);
    if (auth.error) return auth.error;
    const callerProfile = auth.profile;
    const isSuperAdmin = isSuperAdminProfile(callerProfile);

    const body = await req.json();

    if (String(body?.scope || "").trim().toLowerCase() === "global_defaults") {
      if (!isSuperAdmin) {
        return NextResponse.json(
          { error: "Only Super Admin can save global campaign defaults." },
          { status: 403 }
        );
      }

      await writeGlobalCampaignDefaults(supabase, body);

      const check = await readGlobalCampaignDefaultsWithMeta(supabase);
      if (check.source !== "saved") {
        return NextResponse.json(
          {
            error:
              check.warning ||
              "Global defaults were not stored correctly. Please try again.",
          },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        global_defaults: check.defaults,
        source: check.source,
        record_id: check.record_id,
      });
    }

    if (!canEditCallConfig(callerProfile)) {
      return NextResponse.json(
        { error: "Forbidden: insufficient role to modify call configuration." },
        { status: 403 }
      );
    }

    if (
      String(body?.action || "").trim().toLowerCase() === "seed_campaign" ||
      Boolean(body?.seed_defaults)
    ) {
      const targetProjectId = String(
        body?.project_id || body?.campaign_id || ""
      ).trim();
      const projInfo = await resolveProjectInfo(supabase, targetProjectId);
      if (
        projInfo?.tenant_id &&
        !isSuperAdmin &&
        String(projInfo.tenant_id) !== String(callerProfile?.tenant_id || "")
      ) {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
      const targetTenantId = await resolveTenantId({
        supabase,
        req,
        body,
        projectId: targetProjectId,
        callerProfile,
      });
      const seededResult = await seedNewCampaignDefaults({
        supabase,
        tenantId: targetTenantId,
        projectId: targetProjectId,
        createdBy: callerProfile?.id || null,
      });
      return NextResponse.json(seededResult);
    }

    const kind = resolveKind(body?.kind || body?.type);
    const table = tableForKind(kind);
    const projectId =
      String(body?.project_id || body?.campaign_id || "").trim() || null;
    const projInfo = await resolveProjectInfo(supabase, projectId);

    if (
      projInfo?.tenant_id &&
      !isSuperAdmin &&
      String(projInfo.tenant_id) !== String(callerProfile?.tenant_id || "")
    ) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const tenantId = await resolveTenantId({
      supabase,
      req,
      body,
      projectId,
      callerProfile,
    });
    if (!tenantId && !isSuperAdmin) {
      return NextResponse.json(
        { error: "A valid tenant is required to create call configuration." },
        { status: 400 }
      );
    }

    const createdById = isUuid(callerProfile?.id) ? callerProfile.id : null;

    let payload = {};
    if (kind === "disposition") {
      const d = body?.disposition || body;
      payload = {
        name: String(d?.name || "").trim(),
        secondary_options: Array.isArray(d?.secondary_options)
          ? d.secondary_options
          : [],
        requires_followup: Boolean(d?.requires_followup),
        linked_status: String(d?.linked_status || "").trim() || null,
        secondary_config: cleanSecondaryConfig(d?.secondary_config),
      };
      if (isUuid(d?.id)) payload.id = d.id;
    } else if (kind === "field") {
      const f = body?.field || body?.call_field || body;
      const label = String(f?.label || f?.name || "").trim();
      const key = String(
        f?.key ||
          f?.field_key ||
          label
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_|_$/g, "") ||
          `field_${Date.now()}`
      ).trim();
      payload = {
        key,
        field_key: key,
        label: label || key,
        field_type: f?.field_type || "text",
        options: Array.isArray(f?.options) ? f.options : [],
        is_editable: f?.is_editable !== false,
        is_displayed: f?.is_displayed !== false,
      };
      if (isUuid(f?.id)) payload.id = f.id;
    } else if (kind === "form") {
      const fm = body?.form || body;
      payload = {
        name: String(fm?.name || "").trim(),
        linked_dispositions: Array.isArray(fm?.linked_dispositions)
          ? fm.linked_dispositions
          : [],
        fields: Array.isArray(fm?.fields) ? fm.fields : [],
      };
      if (isUuid(fm?.id)) payload.id = fm.id;
    } else if (kind === "whatsapp_template") {
      const tpl = body?.whatsapp_template || body?.template || body;
      const templateBody = String(
        tpl?.body ?? tpl?.content ?? tpl?.message ?? ""
      ).trim();
      const fallbacks = resolveTemplatePlaceholders(tpl);
      const isDefault = Boolean(tpl?.is_default);
      if (isDefault && projectId) {
        await resetDefaultTemplateFlag(supabase, table, tenantId, projectId);
      }
      payload = {
        name: String(tpl?.name || tpl?.template_name || "").trim(),
        category: String(tpl?.category || "general").trim() || "general",
        is_default: isDefault,
        is_active: tpl?.is_active !== false,
        status: String(
          tpl?.status || (tpl?.is_active !== false ? "active" : "inactive")
        ).trim(),
        body: templateBody,
        content: templateBody,
        variable_defaults: fallbacks,
        variable_fallbacks: fallbacks,
        default_placeholders: fallbacks,
        fallback_values: fallbacks,
        ...(createdById ? { created_by: createdById } : {}),
      };
      if (isUuid(tpl?.id)) payload.id = tpl.id;
    } else if (kind === "sms_template") {
      const tpl = body?.sms_template || body?.template || body;
      const templateBody = String(
        tpl?.body ?? tpl?.content ?? tpl?.message ?? ""
      ).trim();
      const fallbacks = resolveTemplatePlaceholders(tpl);
      const isDefault = Boolean(tpl?.is_default);
      if (isDefault && projectId) {
        await resetDefaultTemplateFlag(supabase, table, tenantId, projectId);
      }
      payload = {
        name: String(tpl?.name || tpl?.template_name || "").trim(),
        sender_id: String(tpl?.sender_id || tpl?.senderId || "").trim(),
        dlt_template_id: String(
          tpl?.dlt_template_id || tpl?.template_id || tpl?.dltTemplateId || ""
        ).trim(),
        template_id: String(
          tpl?.dlt_template_id || tpl?.template_id || tpl?.dltTemplateId || ""
        ).trim(),
        is_default: isDefault,
        is_active: tpl?.is_active !== false,
        status: String(
          tpl?.status || (tpl?.is_active !== false ? "active" : "inactive")
        ).trim(),
        body: templateBody,
        content: templateBody,
        variable_defaults: fallbacks,
        variable_fallbacks: fallbacks,
        default_placeholders: fallbacks,
        fallback_values: fallbacks,
        fallbacks,
        ...(createdById ? { created_by: createdById } : {}),
      };
      if (isUuid(tpl?.id)) payload.id = tpl.id;
    } else if (kind === "email_template") {
      const tpl = body?.email_template || body?.template || body;
      const templateBody = String(
        tpl?.body ?? tpl?.content ?? tpl?.message ?? tpl?.html_body ?? ""
      ).trim();
      const fallbacks = resolveTemplatePlaceholders(tpl);
      const isDefault = Boolean(tpl?.is_default);
      if (isDefault && projectId) {
        await resetDefaultTemplateFlag(supabase, table, tenantId, projectId);
      }
      const replyTo = String(
        tpl?.reply_to_email ?? tpl?.reply_to ?? ""
      ).trim();
      payload = {
        name: String(tpl?.name || tpl?.template_name || "").trim(),
        from_name: String(tpl?.from_name || "").trim(),
        reply_to_email: replyTo,
        reply_to: replyTo,
        subject: String(tpl?.subject || "").trim(),
        is_default: isDefault,
        is_active: tpl?.is_active !== false,
        status: String(
          tpl?.status || (tpl?.is_active !== false ? "active" : "inactive")
        ).trim(),
        body: templateBody,
        content: templateBody,
        variable_defaults: fallbacks,
        variable_fallbacks: fallbacks,
        default_placeholders: fallbacks,
        fallback_values: fallbacks,
        fallbacks,
        ...(createdById ? { created_by: createdById } : {}),
      };
      if (isUuid(tpl?.id)) payload.id = tpl.id;
    }

    if (kind === "field" && projectId && isUuid(projectId)) {
      const dup = await findDuplicateCampaignField(supabase, {
        projectId,
        label: payload.label,
        key: payload.field_key,
      });
      if (dup) {
        return NextResponse.json(
          {
            error: `Field name "${
              payload.label || payload.field_key
            }" already exists in this campaign.`,
          },
          { status: 409 }
        );
      }
    }

    if (projectId && isUuid(projectId)) {
      payload.project_id = projectId;
      payload.campaign_id = projectId;
    }
    if (tenantId && isUuid(tenantId)) {
      payload.tenant_id = tenantId;
    }

    const { data, error } = await safeInsertSingle(supabase, table, payload);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const responseItem =
      kind === "email_template"
        ? normalizeChannelTemplateRow(data, "email")
        : kind === "sms_template"
        ? normalizeChannelTemplateRow(data, "sms")
        : kind === "whatsapp_template"
        ? normalizeChannelTemplateRow(data, "whatsapp")
        : data;
    const effectiveTenantId =
      data?.tenant_id || projInfo?.tenant_id || tenantId || null;

    await safeRecordAdminActivity({
      supabaseClient: supabase,
      tenantId: effectiveTenantId,
      actor: callerProfile,
      category: kind === "disposition" ? "disposition" : "campaign",
      action:
        kind === "disposition"
          ? "disposition_added"
          : kind === "field"
          ? "campaign_field_added"
          : kind === "form"
          ? "campaign_form_added"
          : kind === "whatsapp_template"
          ? "whatsapp_template_added"
          : kind === "sms_template"
          ? "sms_template_added"
          : "email_template_added",
      entityType: kind,
      entityId: data?.id || null,
      entityName:
        data?.label || data?.name || payload.label || payload.name || kind,
      details: {
        campaign: projInfo?.name || projectId || "global",
      },
    });

    if (kind === "email_template") {
      const createdName = responseItem?.name || payload.name || "Email Template";
      return NextResponse.json({
        ok: true,
        id: responseItem?.id,
        created_template_name: createdName,
        message: `Email template "${createdName}" created successfully.`,
        template: responseItem,
        item: responseItem,
        data: responseItem,
      });
    }

    return NextResponse.json({
      ok: true,
      id: data?.id,
      template: responseItem,
      item: responseItem,
      data: responseItem,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to create call configuration." },
      { status: 500 }
    );
  }
}

export async function PATCH(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const auth = await requireAuthenticatedCaller(supabase, req);
    if (auth.error) return auth.error;
    const callerProfile = auth.profile;

    if (!canEditCallConfig(callerProfile)) {
      return NextResponse.json(
        { error: "Forbidden: insufficient role to update call configuration." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const kind = resolveKind(body?.kind || body?.type);
    const table = tableForKind(kind);
    const id = String(
      body?.id ||
        body?.form_id ||
        body?.field_id ||
        body?.disposition_id ||
        body?.template_id ||
        body?.whatsapp_template_id ||
        body?.sms_template_id ||
        body?.email_template_id ||
        body?.disposition?.id ||
        body?.field?.id ||
        body?.form?.id ||
        body?.whatsapp_template?.id ||
        body?.sms_template?.id ||
        body?.email_template?.id ||
        body?.template?.id ||
        ""
    ).trim();

    if (!id) {
      return NextResponse.json(
        { error: "Record id is required to update." },
        { status: 400 }
      );
    }

    if (!isUuid(id)) {
      return NextResponse.json({ ok: true, id, local_only: true });
    }

    const { data: existingRow } = await supabase
      .from(table)
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (!existingRow) {
      return NextResponse.json({ error: "Record not found." }, { status: 404 });
    }

    const isSuperAdmin = isSuperAdminProfile(callerProfile);
    if (
      !isSuperAdmin &&
      String(existingRow?.tenant_id || "") !== String(callerProfile?.tenant_id || "")
    ) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    let updates = {};
    if (kind === "disposition") {
      const d = body?.disposition || body;
      updates = {
        ...(d?.name !== undefined ? { name: String(d.name).trim() } : {}),
        ...(d?.secondary_options !== undefined
          ? { secondary_options: d.secondary_options }
          : {}),
        ...(d?.requires_followup !== undefined
          ? { requires_followup: Boolean(d.requires_followup) }
          : {}),
        ...(d?.linked_status !== undefined
          ? { linked_status: String(d.linked_status || "").trim() || null }
          : {}),
        ...(d?.secondary_config !== undefined
          ? { secondary_config: cleanSecondaryConfig(d.secondary_config) }
          : {}),
      };
    } else if (kind === "field") {
      const f = body?.field || body?.call_field || body;
      updates = {
        ...(f?.label !== undefined ? { label: String(f.label).trim() } : {}),
        ...(f?.key !== undefined ? { key: String(f.key).trim() } : {}),
        ...(f?.field_key !== undefined
          ? { field_key: String(f.field_key).trim() }
          : {}),
        ...(f?.field_type !== undefined ? { field_type: f.field_type } : {}),
        ...(f?.options !== undefined ? { options: f.options } : {}),
        ...(f?.is_editable !== undefined
          ? { is_editable: Boolean(f.is_editable) }
          : {}),
        ...(f?.is_displayed !== undefined
          ? { is_displayed: Boolean(f.is_displayed) }
          : {}),
      };
    } else if (kind === "form") {
      const fm = body?.form || body;
      updates = {
        ...(fm?.name !== undefined ? { name: String(fm.name).trim() } : {}),
        ...(fm?.linked_dispositions !== undefined
          ? { linked_dispositions: fm.linked_dispositions }
          : {}),
        ...(fm?.fields !== undefined ? { fields: fm.fields } : {}),
      };
    } else if (kind === "whatsapp_template") {
      const tpl = body?.whatsapp_template || body?.template || body;
      const nextName = tpl?.name ?? tpl?.template_name;
      const nextBody = tpl?.body ?? tpl?.content ?? tpl?.message;
      const hasFallbacks =
        tpl?.variable_defaults !== undefined ||
        tpl?.variable_fallbacks !== undefined ||
        tpl?.default_placeholders !== undefined ||
        tpl?.fallback_values !== undefined ||
        tpl?.fallbacks !== undefined;
      const nextFallbacks = hasFallbacks
        ? resolveTemplatePlaceholders(tpl)
        : undefined;
      const targetProjectId = String(
        tpl?.project_id ||
          tpl?.campaign_id ||
          body?.project_id ||
          body?.campaign_id ||
          existingRow?.project_id ||
          existingRow?.campaign_id ||
          ""
      ).trim();
      if (tpl?.is_default && isUuid(targetProjectId)) {
        const tenantIdForReset = await resolveTenantId({
          supabase,
          req,
          body,
          projectId: targetProjectId,
          callerProfile,
        });
        await resetDefaultTemplateFlag(
          supabase,
          table,
          tenantIdForReset,
          targetProjectId
        );
      }
      updates = {
        updated_at: new Date().toISOString(),
        ...(nextName !== undefined ? { name: String(nextName).trim() } : {}),
        ...(tpl?.category !== undefined
          ? { category: String(tpl.category || "general").trim() || "general" }
          : {}),
        ...(tpl?.is_default !== undefined
          ? { is_default: Boolean(tpl.is_default) }
          : {}),
        ...(tpl?.is_active !== undefined
          ? { is_active: Boolean(tpl.is_active) }
          : {}),
        ...(tpl?.status !== undefined
          ? { status: String(tpl.status).trim() }
          : {}),
        ...(nextBody !== undefined
          ? {
              body: String(nextBody).trim(),
              content: String(nextBody).trim(),
            }
          : {}),
        ...(nextFallbacks !== undefined
          ? {
              variable_defaults: nextFallbacks,
              variable_fallbacks: nextFallbacks,
              default_placeholders: nextFallbacks,
              fallback_values: nextFallbacks,
            }
          : {}),
      };
    } else if (kind === "sms_template") {
      const tpl = body?.sms_template || body?.template || body;
      const nextName = tpl?.name ?? tpl?.template_name;
      const nextBody = tpl?.body ?? tpl?.content ?? tpl?.message;
      const nextDlt =
        tpl?.dlt_template_id ?? tpl?.template_id ?? tpl?.dltTemplateId;
      const hasFallbacks =
        tpl?.variable_defaults !== undefined ||
        tpl?.variable_fallbacks !== undefined ||
        tpl?.default_placeholders !== undefined ||
        tpl?.fallback_values !== undefined ||
        tpl?.fallbacks !== undefined;
      const nextFallbacks = hasFallbacks
        ? resolveTemplatePlaceholders(tpl)
        : undefined;
      const targetProjectId = String(
        tpl?.project_id ||
          tpl?.campaign_id ||
          body?.project_id ||
          body?.campaign_id ||
          existingRow?.project_id ||
          existingRow?.campaign_id ||
          ""
      ).trim();
      if (tpl?.is_default && isUuid(targetProjectId)) {
        const tenantIdForReset = await resolveTenantId({
          supabase,
          req,
          body,
          projectId: targetProjectId,
          callerProfile,
        });
        await resetDefaultTemplateFlag(
          supabase,
          table,
          tenantIdForReset,
          targetProjectId
        );
      }
      updates = {
        updated_at: new Date().toISOString(),
        ...(nextName !== undefined ? { name: String(nextName).trim() } : {}),
        ...(tpl?.sender_id !== undefined || tpl?.senderId !== undefined
          ? {
              sender_id: String(tpl.sender_id ?? tpl.senderId ?? "").trim(),
            }
          : {}),
        ...(nextDlt !== undefined
          ? {
              dlt_template_id: String(nextDlt || "").trim(),
              template_id: String(nextDlt || "").trim(),
            }
          : {}),
        ...(tpl?.is_default !== undefined
          ? { is_default: Boolean(tpl.is_default) }
          : {}),
        ...(tpl?.is_active !== undefined
          ? { is_active: Boolean(tpl.is_active) }
          : {}),
        ...(tpl?.status !== undefined
          ? { status: String(tpl.status).trim() }
          : {}),
        ...(nextBody !== undefined
          ? {
              body: String(nextBody).trim(),
              content: String(nextBody).trim(),
            }
          : {}),
        ...(nextFallbacks !== undefined
          ? {
              variable_defaults: nextFallbacks,
              variable_fallbacks: nextFallbacks,
              default_placeholders: nextFallbacks,
              fallback_values: nextFallbacks,
              fallbacks: nextFallbacks,
            }
          : {}),
      };
    } else if (kind === "email_template") {
      const tpl = body?.email_template || body?.template || body;
      const nextName = tpl?.name ?? tpl?.template_name;
      const nextBody =
        tpl?.body ?? tpl?.content ?? tpl?.message ?? tpl?.html_body;
      const hasFallbacks =
        tpl?.variable_defaults !== undefined ||
        tpl?.variable_fallbacks !== undefined ||
        tpl?.default_placeholders !== undefined ||
        tpl?.fallback_values !== undefined ||
        tpl?.fallbacks !== undefined;
      const nextFallbacks = hasFallbacks
        ? resolveTemplatePlaceholders(tpl)
        : undefined;
      const targetProjectId = String(
        tpl?.project_id ||
          tpl?.campaign_id ||
          body?.project_id ||
          body?.campaign_id ||
          existingRow?.project_id ||
          existingRow?.campaign_id ||
          ""
      ).trim();
      if (tpl?.is_default && isUuid(targetProjectId)) {
        const tenantIdForReset = await resolveTenantId({
          supabase,
          req,
          body,
          projectId: targetProjectId,
          callerProfile,
        });
        await resetDefaultTemplateFlag(
          supabase,
          table,
          tenantIdForReset,
          targetProjectId
        );
      }
      const hasReplyTo =
        tpl?.reply_to_email !== undefined || tpl?.reply_to !== undefined;
      const nextReplyTo = hasReplyTo
        ? String(tpl?.reply_to_email ?? tpl?.reply_to ?? "").trim()
        : undefined;
      updates = {
        updated_at: new Date().toISOString(),
        ...(nextName !== undefined ? { name: String(nextName).trim() } : {}),
        ...(tpl?.from_name !== undefined
          ? { from_name: String(tpl.from_name || "").trim() }
          : {}),
        ...(hasReplyTo
          ? { reply_to_email: nextReplyTo, reply_to: nextReplyTo }
          : {}),
        ...(tpl?.subject !== undefined
          ? { subject: String(tpl.subject).trim() }
          : {}),
        ...(tpl?.is_default !== undefined
          ? { is_default: Boolean(tpl.is_default) }
          : {}),
        ...(tpl?.is_active !== undefined
          ? { is_active: Boolean(tpl.is_active) }
          : {}),
        ...(tpl?.status !== undefined
          ? { status: String(tpl.status).trim() }
          : {}),
        ...(nextBody !== undefined
          ? {
              body: String(nextBody).trim(),
              content: String(nextBody).trim(),
            }
          : {}),
        ...(nextFallbacks !== undefined
          ? {
              variable_defaults: nextFallbacks,
              variable_fallbacks: nextFallbacks,
              default_placeholders: nextFallbacks,
              fallback_values: nextFallbacks,
              fallbacks: nextFallbacks,
            }
          : {}),
      };
    }

    if (
      kind === "field" &&
      (updates.label !== undefined ||
        updates.field_key !== undefined ||
        updates.key !== undefined)
    ) {
      const pid = existingRow.project_id || existingRow.campaign_id || null;
      const dup = await findDuplicateCampaignField(supabase, {
        projectId: pid,
        label: updates.label ?? existingRow.label,
        key: updates.field_key ?? updates.key ?? existingRow.field_key,
        excludeId: id,
      });
      if (dup) {
        return NextResponse.json(
          {
            error: `Field name "${
              updates.label || updates.field_key || updates.key
            }" already exists in this campaign.`,
          },
          { status: 409 }
        );
      }
    }

    const { data, error } = await safeUpdateSingle(supabase, table, id, updates);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const responseItem =
      kind === "email_template"
        ? normalizeChannelTemplateRow(data, "email")
        : kind === "sms_template"
        ? normalizeChannelTemplateRow(data, "sms")
        : kind === "whatsapp_template"
        ? normalizeChannelTemplateRow(data, "whatsapp")
        : data;
    const rowProjId = data?.project_id || data?.campaign_id || null;
    const projInfo = await resolveProjectInfo(supabase, rowProjId);
    const tenantId = await resolveTenantId({
      supabase,
      req,
      body,
      projectId: rowProjId,
      callerProfile,
    });

    await safeRecordAdminActivity({
      supabaseClient: supabase,
      tenantId: data?.tenant_id || projInfo?.tenant_id || tenantId,
      actor: callerProfile,
      category: kind === "disposition" ? "disposition" : "campaign",
      action:
        kind === "disposition"
          ? "disposition_updated"
          : kind === "field"
          ? "campaign_field_updated"
          : kind === "form"
          ? "campaign_form_updated"
          : kind === "whatsapp_template"
          ? "whatsapp_template_updated"
          : kind === "sms_template"
          ? "sms_template_updated"
          : "email_template_updated",
      entityType: kind,
      entityId: data?.id || id,
      entityName: data?.label || data?.name || id,
      details: {
        campaign: projInfo?.name || rowProjId || "global",
      },
    });

    return NextResponse.json({
      ok: true,
      id: data?.id,
      template: responseItem,
      item: responseItem,
      data: responseItem,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update call configuration." },
      { status: 500 }
    );
  }
}

export async function DELETE(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const auth = await requireAuthenticatedCaller(supabase, req);
    if (auth.error) return auth.error;
    const callerProfile = auth.profile;

    if (!canEditCallConfig(callerProfile)) {
      return NextResponse.json(
        { error: "Forbidden: insufficient role to delete call configuration." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    let body = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const kind = resolveKind(
      body?.kind ||
        body?.type ||
        searchParams.get("kind") ||
        searchParams.get("type") ||
        "disposition"
    );
    const id = String(
      body?.id ||
        body?.form_id ||
        body?.template_id ||
        body?.whatsapp_template_id ||
        body?.sms_template_id ||
        body?.email_template_id ||
        searchParams.get("id") ||
        searchParams.get("form_id") ||
        searchParams.get("template_id") ||
        ""
    ).trim();

    if (!id) {
      return NextResponse.json(
        { error: "Record id is required to delete." },
        { status: 400 }
      );
    }

    if (!isUuid(id)) {
      return NextResponse.json({ ok: true, deleted_id: id, local_only: true });
    }

    const table = tableForKind(kind);

    const { data: existingRow } = await supabase
      .from(table)
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (!existingRow) {
      return NextResponse.json({ error: "Record not found." }, { status: 404 });
    }

    const isSuperAdmin = isSuperAdminProfile(callerProfile);
    if (
      !isSuperAdmin &&
      String(existingRow?.tenant_id || "") !== String(callerProfile?.tenant_id || "")
    ) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const rowProjId =
      existingRow?.project_id ||
      existingRow?.campaign_id ||
      searchParams.get("project_id") ||
      searchParams.get("campaign_id") ||
      null;
    const projInfo = await resolveProjectInfo(supabase, rowProjId);
    const resolvedTenantId =
      existingRow?.tenant_id ||
      projInfo?.tenant_id ||
      callerProfile?.tenant_id ||
      (isSuperAdmin
        ? searchParams.get("tenant_id") || body?.tenant_id || null
        : null);

    await safeRecordAdminActivity({
      supabaseClient: supabase,
      tenantId: resolvedTenantId,
      actor: callerProfile,
      category: kind === "disposition" ? "disposition" : "campaign",
      action:
        kind === "disposition"
          ? "disposition_deleted"
          : kind === "field"
          ? "campaign_field_deleted"
          : kind === "form"
          ? "campaign_form_deleted"
          : kind === "whatsapp_template"
          ? "whatsapp_template_deleted"
          : kind === "sms_template"
          ? "sms_template_deleted"
          : "email_template_deleted",
      entityType: kind,
      entityId: id,
      entityName: existingRow?.label || existingRow?.name || id,
      details: {
        campaign: projInfo?.name || rowProjId || "global",
      },
    });

    return NextResponse.json({ ok: true, deleted_id: id });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete call configuration." },
      { status: 500 }
    );
  }
}
