import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabaseServer";
import { recordAdminActivity } from "@/lib/activityTracker";
import {
  isUuid,
  normalizeChannelTemplateRow,
  resolveTemplatePlaceholders,
} from "@/lib/commChannelHelper";

function getBearerToken(req) {
  const authHeader =
    req.headers.get("authorization") || req.headers.get("Authorization") || "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return "";
  return authHeader.slice(7).trim();
}

async function resolveCallerProfile(supabase, req) {
  const token = getBearerToken(req);
  if (token) {
    try {
      const { data: userData } = await supabase.auth.getUser(token);
      const authUser = userData?.user;
      if (authUser) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("id, tenant_id, role, full_name, email")
          .eq("id", authUser.id)
          .maybeSingle();
        return (
          profile || {
            id: authUser.id,
            email: authUser.email,
            tenant_id:
              authUser.user_metadata?.tenant_id ||
              authUser.app_metadata?.tenant_id ||
              null,
            role: authUser.user_metadata?.role || null,
          }
        );
      }
    } catch {
      // fall through
    }
  }

  const headerTenantId = String(req.headers.get("x-tenant-id") || "").trim();
  const headerUserId = String(req.headers.get("x-user-id") || "").trim();
  if (headerTenantId || headerUserId) {
    return {
      id: isUuid(headerUserId) ? headerUserId : null,
      tenant_id: isUuid(headerTenantId) ? headerTenantId : null,
    };
  }
  return null;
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

async function resolveTenantId({ supabase, req, body, projectId, callerProfile }) {
  const candidates = [
    body?.tenant_id,
    body?.tenantId,
    req?.headers?.get?.("x-tenant-id"),
    body?.email_template?.tenant_id,
    body?.template?.tenant_id,
  ];

  for (const cand of candidates) {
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

  const token = getBearerToken(req);
  if (token) {
    const { data: userData } = await supabase.auth.getUser(token);
    const authUser = userData?.user;
    if (authUser) {
      const metaTenant =
        authUser.user_metadata?.tenant_id || authUser.app_metadata?.tenant_id;
      if (metaTenant && isUuid(metaTenant)) {
        return String(metaTenant).trim();
      }

      const { data: profileById } = await supabase
        .from("profiles")
        .select("tenant_id")
        .eq("id", authUser.id)
        .maybeSingle();
      if (profileById?.tenant_id && isUuid(profileById.tenant_id)) {
        return String(profileById.tenant_id).trim();
      }
    }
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

function isMissingTableOrColumnError(err) {
  const msg = String(err?.message || "").toLowerCase();
  const code = String(err?.code || "").toUpperCase();
  return (
    code === "42P01" ||
    code === "42703" ||
    msg.includes("does not exist") ||
    msg.includes("column") ||
    msg.includes("schema cache") ||
    msg.includes("relation")
  );
}

function isMissingColumnError(err, colName) {
  const msg = String(err?.message || "").toLowerCase();
  return (
    msg.includes(colName.toLowerCase()) &&
    (msg.includes("column") || msg.includes("schema cache"))
  );
}

const OPTIONAL_COLS = [
  "campaign_id",
  "project_id",
  "tenant_id",
  "from_name",
  "reply_to_email",
  "reply_to",
  "subject",
  "status",
  "is_active",
  "is_default",
  "body",
  "content",
  "message",
  "variable_defaults",
  "variable_fallbacks",
  "default_placeholders",
  "fallback_values",
  "fallbacks",
  "variables",
  "created_by",
  "updated_at",
];

async function safeInsertTemplate(supabase, payload) {
  for (const table of ["campaign_email_templates", "email_templates"]) {
    let current = { ...payload };
    for (let i = 0; i <= OPTIONAL_COLS.length; i += 1) {
      const res = await supabase.from(table).insert(current).select().single();
      if (!res.error) return { data: res.data, error: null, table };

      if (isMissingTableOrColumnError(res.error)) {
        const badCol = OPTIONAL_COLS.find(
          (col) => col in current && isMissingColumnError(res.error, col)
        );
        if (badCol) {
          delete current[badCol];
          continue;
        }
        if (table === "campaign_email_templates") {
          break;
        }
      }
      return { data: null, error: res.error, table };
    }
  }
  return {
    data: null,
    error: { message: "Unable to save Email template in database." },
    table: "campaign_email_templates",
  };
}

async function safeUpdateTemplate(supabase, id, updates) {
  for (const table of ["campaign_email_templates", "email_templates"]) {
    let current = { ...updates };
    for (let i = 0; i <= OPTIONAL_COLS.length; i += 1) {
      if (Object.keys(current).length === 0) {
        const existing = await supabase
          .from(table)
          .select("*")
          .eq("id", id)
          .maybeSingle();
        if (!existing.error && existing.data) {
          return { data: existing.data, error: null, table };
        }
      }
      const res = await supabase
        .from(table)
        .update(current)
        .eq("id", id)
        .select()
        .single();
      if (!res.error) return { data: res.data, error: null, table };

      if (isMissingTableOrColumnError(res.error)) {
        const badCol = OPTIONAL_COLS.find(
          (col) => col in current && isMissingColumnError(res.error, col)
        );
        if (badCol) {
          delete current[badCol];
          continue;
        }
        if (table === "campaign_email_templates") {
          break;
        }
      }
      return { data: null, error: res.error, table };
    }
  }
  return {
    data: null,
    error: { message: "Unable to update Email template in database." },
    table: "campaign_email_templates",
  };
}

async function clearDefaultEmailTemplates(supabase, projectId, tenantId) {
  if (!supabase || !isUuid(projectId)) return;
  for (const table of ["campaign_email_templates", "email_templates"]) {
    let query = supabase
      .from(table)
      .update({ is_default: false })
      .or(`project_id.eq.${projectId},campaign_id.eq.${projectId}`);
    if (tenantId && isUuid(tenantId)) {
      query = query.eq("tenant_id", tenantId);
    }
    const res = await query;
    if (!res.error) return;
    if (isMissingColumnError(res.error, "campaign_id")) {
      let fallback = supabase
        .from(table)
        .update({ is_default: false })
        .eq("project_id", projectId);
      if (tenantId && isUuid(tenantId)) {
        fallback = fallback.eq("tenant_id", tenantId);
      }
      const fbRes = await fallback;
      if (!fbRes.error) return;
    }
  }
}

async function queryEmailTemplatesByProject(supabase, projectId) {
  for (const table of ["campaign_email_templates", "email_templates"]) {
    if (!projectId) {
      const res = await supabase.from(table).select("*");
      if (!res.error) return res.data || [];
      if (!isMissingTableOrColumnError(res.error)) return [];
      continue;
    }

    let res = await supabase
      .from(table)
      .select("*")
      .or(`project_id.eq.${projectId},campaign_id.eq.${projectId}`);

    if (res.error && isMissingColumnError(res.error, "campaign_id")) {
      res = await supabase.from(table).select("*").eq("project_id", projectId);
    } else if (res.error && isMissingColumnError(res.error, "project_id")) {
      res = await supabase.from(table).select("*").eq("campaign_id", projectId);
    }

    if (!res.error) {
      return res.data || [];
    }
    if (!isMissingTableOrColumnError(res.error)) {
      return [];
    }
  }
  return [];
}

async function safeRecordAdminActivity(payload) {
  try {
    await recordAdminActivity(payload);
  } catch {
    // Do not block template CRUD if audit logging fails
  }
}

function extractIdFromUrl(req) {
  try {
    const pathname = new URL(req.url).pathname || "";
    const parts = pathname.split("/").filter(Boolean);
    const idx = parts.findIndex((p) => p === "email-templates");
    if (idx >= 0 && parts[idx + 1]) {
      return decodeURIComponent(parts[idx + 1]).trim();
    }
  } catch {
    // ignore
  }
  return "";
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

    const { searchParams } = new URL(req.url);
    const projectId = String(
      searchParams.get("project_id") || searchParams.get("campaign_id") || ""
    ).trim();

    const rows = await queryEmailTemplatesByProject(supabase, projectId);
    const normalized = rows.map((row) =>
      normalizeChannelTemplateRow(row, "email")
    );

    return NextResponse.json({
      ok: true,
      email_templates: normalized,
      templates: normalized,
      items: normalized,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load Email templates." },
      { status: 500 }
    );
  }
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

    const body = await req.json();
    const callerProfile = await resolveCallerProfile(supabase, req);
    const tpl = body?.email_template || body?.template || body;

    const projectId =
      String(
        body?.project_id ||
          body?.campaign_id ||
          tpl?.project_id ||
          tpl?.campaign_id ||
          ""
      ).trim() || null;

    const tenantId = await resolveTenantId({
      supabase,
      req,
      body,
      projectId,
      callerProfile,
    });
    const projInfo = await resolveProjectInfo(supabase, projectId);

    const name = String(tpl?.name || tpl?.template_name || "").trim();
    const templateBody = String(
      tpl?.body ?? tpl?.content ?? tpl?.message ?? tpl?.html_body ?? ""
    ).trim();

    if (!name) {
      return NextResponse.json(
        { error: "Email template name is required." },
        { status: 400 }
      );
    }
    if (!templateBody) {
      return NextResponse.json(
        { error: "Email template body is required." },
        { status: 400 }
      );
    }

    const fallbacks = resolveTemplatePlaceholders(tpl);
    const createdById = isUuid(callerProfile?.id) ? callerProfile.id : null;
    const isDefault = Boolean(tpl?.is_default);
    const isActive = tpl?.is_active !== false;

    if (isDefault && projectId && isUuid(projectId)) {
      await clearDefaultEmailTemplates(supabase, projectId, tenantId);
    }

    const replyTo = String(tpl?.reply_to_email ?? tpl?.reply_to ?? "").trim();
    const payload = {
      name,
      from_name: String(tpl?.from_name || "").trim(),
      reply_to_email: replyTo,
      reply_to: replyTo,
      subject: String(tpl?.subject || "").trim(),
      is_default: isDefault,
      is_active: isActive,
      status: String(
        tpl?.status || (isActive ? "active" : "inactive")
      ).trim(),
      body: templateBody,
      content: templateBody,
      variable_defaults: fallbacks,
      variable_fallbacks: fallbacks,
      default_placeholders: fallbacks,
      fallback_values: fallbacks,
      fallbacks,
      ...(projectId && isUuid(projectId)
        ? { project_id: projectId, campaign_id: projectId }
        : {}),
      ...(tenantId && isUuid(tenantId) ? { tenant_id: tenantId } : {}),
      ...(createdById ? { created_by: createdById } : {}),
    };
    if (isUuid(tpl?.id)) {
      payload.id = tpl.id;
    }

    const { data, error } = await safeInsertTemplate(supabase, payload);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const normalized = normalizeChannelTemplateRow(data, "email");
    const createdName = normalized?.name || name;
    const effectiveTenantId =
      data?.tenant_id || projInfo?.tenant_id || tenantId || null;

    await safeRecordAdminActivity({
      supabaseClient: supabase,
      tenantId: effectiveTenantId,
      actor: callerProfile || {
        full_name: body?.actor_name || "Campaign User",
        role: body?.actor_role || "supervisor/admin",
      },
      category: "campaign",
      action: "email_template_added",
      entityType: "email_template",
      entityId: data?.id || null,
      entityName: createdName,
      details: {
        campaign: projInfo?.name || projectId || "global",
      },
    });

    return NextResponse.json({
      ok: true,
      id: data?.id,
      created_template_name: createdName,
      message: `Email template "${createdName}" created successfully.`,
      template: normalized,
      item: normalized,
      data: normalized,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to create Email template." },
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

    const { searchParams } = new URL(req.url);
    const body = await req.json();
    const callerProfile = await resolveCallerProfile(supabase, req);
    const tpl = body?.email_template || body?.template || body;

    const id = String(
      extractIdFromUrl(req) ||
        body?.id ||
        body?.template_id ||
        body?.email_template_id ||
        tpl?.id ||
        searchParams.get("id") ||
        searchParams.get("template_id") ||
        ""
    ).trim();

    if (!id) {
      return NextResponse.json(
        { error: "Email template id is required to update." },
        { status: 400 }
      );
    }

    if (!isUuid(id)) {
      return NextResponse.json({ ok: true, id, local_only: true });
    }

    const nextName = tpl?.name ?? tpl?.template_name;
    const nextBody = tpl?.body ?? tpl?.content ?? tpl?.message ?? tpl?.html_body;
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
        ""
    ).trim();
    const tenantId = await resolveTenantId({
      supabase,
      req,
      body,
      projectId: targetProjectId || null,
      callerProfile,
    });

    if (tpl?.is_default && isUuid(targetProjectId)) {
      await clearDefaultEmailTemplates(supabase, targetProjectId, tenantId);
    }

    const hasReplyTo =
      tpl?.reply_to_email !== undefined || tpl?.reply_to !== undefined;
    const nextReplyTo = hasReplyTo
      ? String(tpl?.reply_to_email ?? tpl?.reply_to ?? "").trim()
      : undefined;

    const updates = {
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
      ...(tpl?.status !== undefined ? { status: String(tpl.status).trim() } : {}),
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

    const { data, error } = await safeUpdateTemplate(supabase, id, updates);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const normalized = normalizeChannelTemplateRow(data, "email");
    const rowProjId =
      data?.project_id || data?.campaign_id || targetProjectId || null;
    const projInfo = await resolveProjectInfo(supabase, rowProjId);

    await safeRecordAdminActivity({
      supabaseClient: supabase,
      tenantId: data?.tenant_id || projInfo?.tenant_id || tenantId,
      actor: callerProfile || {
        full_name: body?.actor_name || "Campaign User",
        role: body?.actor_role || "supervisor/admin",
      },
      category: "campaign",
      action: "email_template_updated",
      entityType: "email_template",
      entityId: data?.id || id,
      entityName: normalized?.name || id,
      details: {
        campaign: projInfo?.name || rowProjId || "global",
      },
    });

    return NextResponse.json({
      ok: true,
      id: data?.id || id,
      template: normalized,
      item: normalized,
      data: normalized,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update Email template." },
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

    const { searchParams } = new URL(req.url);
    let body = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const callerProfile = await resolveCallerProfile(supabase, req);
    const id = String(
      extractIdFromUrl(req) ||
        body?.id ||
        body?.template_id ||
        body?.email_template_id ||
        searchParams.get("id") ||
        searchParams.get("template_id") ||
        ""
    ).trim();

    if (!id) {
      return NextResponse.json(
        { error: "Email template id is required to delete." },
        { status: 400 }
      );
    }

    if (!isUuid(id)) {
      return NextResponse.json({ ok: true, deleted_id: id, local_only: true });
    }

    let existingRow = null;
    for (const table of ["campaign_email_templates", "email_templates"]) {
      const found = await supabase
        .from(table)
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (!found.error && found.data) {
        existingRow = found.data;
      }
      const delRes = await supabase.from(table).delete().eq("id", id);
      if (delRes.error && !isMissingTableOrColumnError(delRes.error)) {
        return NextResponse.json(
          { error: delRes.error.message },
          { status: 400 }
        );
      }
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
      searchParams.get("tenant_id") ||
      body?.tenant_id ||
      null;

    await safeRecordAdminActivity({
      supabaseClient: supabase,
      tenantId: resolvedTenantId,
      actor: callerProfile || {
        full_name: body?.actor_name || "Campaign User",
        role: body?.actor_role || "supervisor/admin",
      },
      category: "campaign",
      action: "email_template_deleted",
      entityType: "email_template",
      entityId: id,
      entityName: existingRow?.name || id,
      details: {
        campaign: projInfo?.name || rowProjId || "global",
      },
    });

    return NextResponse.json({ ok: true, deleted_id: id });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete Email template." },
      { status: 500 }
    );
  }
}
