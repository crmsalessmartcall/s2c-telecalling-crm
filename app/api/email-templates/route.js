import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabaseServer";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TABLE_CANDIDATES = ["campaign_email_templates", "email_templates"];

function isUuid(val) {
  return UUID_REGEX.test(String(val || "").trim());
}

function getBearerToken(request) {
  const authHeader =
    request.headers.get("authorization") ||
    request.headers.get("Authorization") ||
    "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return "";
  return authHeader.slice(7).trim();
}

function extractTrailingId(request) {
  try {
    const { pathname } = new URL(request.url);
    const match = pathname.match(/\/api\/email-templates\/([^/?#]+)\/?$/i);
    if (match && match[1] && match[1].toLowerCase() !== "route.js") {
      return decodeURIComponent(match[1]).trim();
    }
  } catch {
    // ignore URL parse error
  }
  return "";
}

async function resolveCallerProfile(request, supabase) {
  const token = getBearerToken(request);
  if (token) {
    try {
      const { data: userData, error: userErr } =
        await supabase.auth.getUser(token);
      if (!userErr && userData?.user?.id) {
        const { data: prof } = await supabase
          .from("profiles")
          .select("id, tenant_id, role")
          .eq("id", userData.user.id)
          .maybeSingle();

        return (
          prof || {
            id: userData.user.id,
            tenant_id:
              userData.user.user_metadata?.tenant_id ||
              userData.user.app_metadata?.tenant_id ||
              null,
            role: userData.user.user_metadata?.role || null,
          }
        );
      }
    } catch {
      // fall through
    }
  }

  const headerTenantId = String(request.headers.get("x-tenant-id") || "").trim();
  const headerUserId = String(request.headers.get("x-user-id") || "").trim();
  if (headerTenantId || headerUserId) {
    return {
      id: isUuid(headerUserId) ? headerUserId : null,
      tenant_id: isUuid(headerTenantId) ? headerTenantId : null,
    };
  }
  return null;
}

async function resolveTenantId(supabase, request, profile, bodyOrQuery = {}) {
  const candidates = [
    bodyOrQuery?.tenant_id,
    bodyOrQuery?.tenantId,
    request?.headers?.get?.("x-tenant-id"),
    profile?.tenant_id,
  ];
  for (const cand of candidates) {
    const trimmed = String(cand || "").trim();
    if (isUuid(trimmed)) return trimmed;
  }

  const projectId = String(
    bodyOrQuery?.project_id || bodyOrQuery?.campaign_id || ""
  ).trim();
  if (isUuid(projectId)) {
    for (const table of ["projects", "campaigns"]) {
      const { data, error } = await supabase
        .from(table)
        .select("tenant_id")
        .eq("id", projectId)
        .maybeSingle();
      if (!error && data?.tenant_id && isUuid(data.tenant_id)) {
        return String(data.tenant_id).trim();
      }
    }
  }
  return null;
}

function isMissingColumnError(err, colName) {
  const msg = String(err?.message || "").toLowerCase();
  return (
    msg.includes(String(colName || "").toLowerCase()) &&
    (msg.includes("column") || msg.includes("schema cache"))
  );
}

function isMissingTableError(err) {
  const msg = String(err?.message || "").toLowerCase();
  return (
    msg.includes("relation") ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}

function resolvePlaceholdersObject(source) {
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

function normalizeTemplateRow(row) {
  if (!row || typeof row !== "object") return row;
  const placeholders = resolvePlaceholdersObject(row);
  const resolvedName = String(row.name || row.template_name || "").trim();
  const resolvedBody = String(
    row.body ?? row.content ?? row.message ?? row.html_body ?? ""
  );
  const resolvedReplyTo = String(
    row.reply_to_email || row.reply_to || ""
  ).trim();
  const isActive =
    row.is_active !== undefined
      ? Boolean(row.is_active)
      : String(row.status || "active").toLowerCase() === "active";

  return {
    ...row,
    name: resolvedName,
    template_name: resolvedName,
    body: resolvedBody,
    content: row.content ?? resolvedBody,
    reply_to: resolvedReplyTo,
    reply_to_email: resolvedReplyTo,
    project_id: row.project_id || row.campaign_id || null,
    campaign_id: row.campaign_id || row.project_id || null,
    variable_defaults: placeholders,
    variable_fallbacks: placeholders,
    default_placeholders: placeholders,
    is_active: isActive,
    status: row.status || (isActive ? "active" : "inactive"),
  };
}

const OPTIONAL_COLS = [
  "project_id",
  "campaign_id",
  "from_name",
  "reply_to_email",
  "reply_to",
  "variable_defaults",
  "variable_fallbacks",
  "default_placeholders",
  "fallback_values",
  "is_default",
  "is_active",
  "status",
  "content",
  "created_by",
  "updated_at",
];

async function safeInsertTemplateInTable(supabase, table, payload) {
  const current = { ...payload };
  for (let i = 0; i <= OPTIONAL_COLS.length; i += 1) {
    const res = await supabase
      .from(table)
      .insert(current)
      .select("*")
      .single();
    if (!res.error) return res;

    const badCol = OPTIONAL_COLS.find(
      (col) => col in current && isMissingColumnError(res.error, col)
    );
    if (!badCol) return res;
    delete current[badCol];
  }
  return await supabase.from(table).insert(current).select("*").single();
}

async function safeInsertTemplate(supabase, payload) {
  let lastRes = null;
  for (const table of TABLE_CANDIDATES) {
    const res = await safeInsertTemplateInTable(supabase, table, payload);
    if (!res.error) return res;
    lastRes = res;
    if (!isMissingTableError(res.error)) return res;
  }
  return lastRes;
}

async function safeUpdateTemplateInTable(supabase, table, id, tenantId, updates) {
  const current = { ...updates };
  for (let i = 0; i <= OPTIONAL_COLS.length; i += 1) {
    let q = supabase.from(table).update(current).eq("id", id);
    if (tenantId && isUuid(tenantId)) {
      q = q.eq("tenant_id", tenantId);
    }
    const res = await q.select("*").maybeSingle();
    if (!res.error && res.data) return res;

    if (!res.error && !res.data && tenantId && isUuid(tenantId)) {
      const retryWithoutTenant = await supabase
        .from(table)
        .update(current)
        .eq("id", id)
        .select("*")
        .maybeSingle();
      if (!retryWithoutTenant.error && retryWithoutTenant.data) {
        return retryWithoutTenant;
      }
    }

    if (res.error) {
      const badCol = OPTIONAL_COLS.find(
        (col) => col in current && isMissingColumnError(res.error, col)
      );
      if (!badCol) return res;
      delete current[badCol];
    } else {
      return res;
    }
  }

  return await supabase
    .from(table)
    .update(current)
    .eq("id", id)
    .select("*")
    .maybeSingle();
}

async function safeUpdateTemplate(supabase, id, tenantId, updates) {
  let lastRes = null;
  for (const table of TABLE_CANDIDATES) {
    const res = await safeUpdateTemplateInTable(
      supabase,
      table,
      id,
      tenantId,
      updates
    );
    if (!res.error && res.data) return res;
    lastRes = res;
    if (res.error && !isMissingTableError(res.error)) return res;
  }
  return lastRes;
}

async function applyProjectOrCampaignFilter(query, projectId) {
  if (!projectId || projectId === "all" || !isUuid(projectId)) {
    return query;
  }
  return query.or(`project_id.eq.${projectId},campaign_id.eq.${projectId}`);
}

async function queryTemplatesFromTable(supabase, table, tenantId, projectId) {
  const runQuery = async ({ orderByCreated = true, useOrFilter = true } = {}) => {
    let q = supabase.from(table).select("*");
    if (orderByCreated) {
      q = q.order("created_at", { ascending: true });
    }
    if (tenantId && isUuid(tenantId)) {
      q = q.eq("tenant_id", tenantId);
    }
    if (projectId && projectId !== "all" && isUuid(projectId)) {
      if (useOrFilter) {
        q = await applyProjectOrCampaignFilter(q, projectId);
      } else {
        q = q.eq("project_id", projectId);
      }
    }
    return await q;
  };

  let res = await runQuery({ orderByCreated: true, useOrFilter: true });
  if (
    res.error &&
    (isMissingColumnError(res.error, "project_id") ||
      isMissingColumnError(res.error, "campaign_id"))
  ) {
    res = await runQuery({ orderByCreated: true, useOrFilter: false });
  }
  if (res.error && isMissingColumnError(res.error, "created_at")) {
    res = await runQuery({ orderByCreated: false, useOrFilter: true });
  }
  return res;
}

export async function GET(request) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const { searchParams } = new URL(request.url);
    const projectId = String(
      searchParams.get("project_id") || searchParams.get("campaign_id") || ""
    ).trim();
    const queryTenantId = String(searchParams.get("tenant_id") || "").trim();

    const profile = await resolveCallerProfile(request, supabase);
    const tenantId = await resolveTenantId(supabase, request, profile, {
      tenant_id: queryTenantId,
      project_id: projectId,
    });

    if (!tenantId && (!projectId || projectId === "all")) {
      return NextResponse.json({
        ok: true,
        count: 0,
        templates: [],
        email_templates: [],
        data: [],
      });
    }

    let finalRes = null;
    for (const table of TABLE_CANDIDATES) {
      const res = await queryTemplatesFromTable(
        supabase,
        table,
        tenantId,
        projectId
      );
      if (!res.error) {
        finalRes = res;
        break;
      }
      finalRes = res;
      if (!isMissingTableError(res.error)) break;
    }

    if (finalRes?.error) {
      return NextResponse.json(
        { error: finalRes.error.message },
        { status: 400 }
      );
    }

    const normalized = Array.isArray(finalRes?.data)
      ? finalRes.data.map(normalizeTemplateRow)
      : [];

    const sorted = [...normalized].sort(
      (a, b) => Number(Boolean(b?.is_default)) - Number(Boolean(a?.is_default))
    );

    return NextResponse.json({
      ok: true,
      count: sorted.length,
      templates: sorted,
      email_templates: sorted,
      data: sorted,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load Email templates" },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const body = await request.json();
    const profile = await resolveCallerProfile(request, supabase);

    const projectId = String(
      body?.project_id || body?.campaign_id || ""
    ).trim();
    const tenantId = await resolveTenantId(supabase, request, profile, body);
    const name = String(body?.name || body?.template_name || "").trim();
    const subject = String(body?.subject || "").trim();
    const templateBody = String(
      body?.body ?? body?.content ?? body?.message ?? body?.html_body ?? ""
    ).trim();

    if (!tenantId || !projectId || !name || !subject || !templateBody) {
      return NextResponse.json(
        {
          error:
            "tenant_id, project_id, name, subject, and body are required",
        },
        { status: 400 }
      );
    }

    if (!isUuid(tenantId) || !isUuid(projectId)) {
      return NextResponse.json(
        { error: "tenant_id and project_id must be valid UUIDs" },
        { status: 400 }
      );
    }

    const isDefault = Boolean(body?.is_default);
    if (isDefault) {
      for (const table of TABLE_CANDIDATES) {
        const resetRes = await supabase
          .from(table)
          .update({ is_default: false })
          .eq("tenant_id", tenantId)
          .or(`project_id.eq.${projectId},campaign_id.eq.${projectId}`);
        if (!resetRes.error || !isMissingTableError(resetRes.error)) break;
      }
    }

    const createdByCandidate = String(
      profile?.id || body?.created_by || ""
    ).trim();
    const placeholders = resolvePlaceholdersObject(body);
    const replyTo = String(
      body?.reply_to_email ?? body?.reply_to ?? ""
    ).trim();
    const isActive =
      body?.is_active !== undefined
        ? Boolean(body.is_active)
        : String(body?.status || "active").toLowerCase() === "active";

    const { data, error } = await safeInsertTemplate(supabase, {
      tenant_id: tenantId,
      project_id: projectId,
      campaign_id: projectId,
      name,
      from_name: String(body?.from_name || "").trim(),
      reply_to_email: replyTo,
      reply_to: replyTo,
      subject,
      body: templateBody,
      content: templateBody,
      variable_defaults: placeholders,
      variable_fallbacks: placeholders,
      default_placeholders: placeholders,
      fallback_values: placeholders,
      is_default: isDefault,
      is_active: isActive,
      status: body?.status || (isActive ? "active" : "inactive"),
      created_by: isUuid(createdByCandidate) ? createdByCandidate : null,
    });

    if (error || !data?.id) {
      return NextResponse.json(
        { error: error?.message || "Database insert returned no record id." },
        { status: 400 }
      );
    }

    const normalized = normalizeTemplateRow(data);

    return NextResponse.json(
      {
        ok: true,
        id: normalized?.id,
        created_template_name: normalized?.name,
        message: `Email template "${normalized?.name}" created successfully.`,
        template: normalized,
        item: normalized,
        data: normalized,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to save Email template" },
      { status: 500 }
    );
  }
}

export async function PATCH(request) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const profile = await resolveCallerProfile(request, supabase);
    const tenantId = await resolveTenantId(supabase, request, profile, body);
    const id = String(body?.id || extractTrailingId(request) || "").trim();

    if (!id) {
      return NextResponse.json(
        { error: "Template id is required" },
        { status: 400 }
      );
    }

    const updates = { updated_at: new Date().toISOString() };
    const nextName = body?.name ?? body?.template_name;
    if (nextName !== undefined) updates.name = String(nextName).trim();
    if (body?.from_name !== undefined) {
      updates.from_name = String(body.from_name || "").trim();
    }
    if (body?.reply_to_email !== undefined || body?.reply_to !== undefined) {
      const nextReplyTo = String(
        body?.reply_to_email ?? body?.reply_to ?? ""
      ).trim();
      updates.reply_to_email = nextReplyTo;
      updates.reply_to = nextReplyTo;
    }
    if (body?.subject !== undefined) updates.subject = String(body.subject).trim();
    if (
      body?.body !== undefined ||
      body?.content !== undefined ||
      body?.message !== undefined ||
      body?.html_body !== undefined
    ) {
      const nextBody = String(
        body?.body ?? body?.content ?? body?.message ?? body?.html_body ?? ""
      ).trim();
      updates.body = nextBody;
      updates.content = nextBody;
    }
    if (body?.is_active !== undefined) {
      const activeBool = Boolean(body.is_active);
      updates.is_active = activeBool;
      updates.status = activeBool ? "active" : "inactive";
    } else if (body?.status !== undefined) {
      const nextStatus = String(body.status || "active").toLowerCase();
      updates.status = nextStatus;
      updates.is_active = nextStatus === "active";
    }
    if (
      body?.variable_defaults !== undefined ||
      body?.variable_fallbacks !== undefined ||
      body?.default_placeholders !== undefined ||
      body?.fallback_values !== undefined ||
      body?.fallbacks !== undefined
    ) {
      const placeholders = resolvePlaceholdersObject(body);
      updates.variable_defaults = placeholders;
      updates.variable_fallbacks = placeholders;
      updates.default_placeholders = placeholders;
      updates.fallback_values = placeholders;
    }
    if (body?.is_default !== undefined) {
      updates.is_default = Boolean(body.is_default);
      const targetProjectId = String(
        body?.project_id || body?.campaign_id || ""
      ).trim();
      if (updates.is_default && isUuid(targetProjectId)) {
        for (const table of TABLE_CANDIDATES) {
          let resetQuery = supabase
            .from(table)
            .update({ is_default: false })
            .or(
              `project_id.eq.${targetProjectId},campaign_id.eq.${targetProjectId}`
            );
          if (tenantId && isUuid(tenantId)) {
            resetQuery = resetQuery.eq("tenant_id", tenantId);
          }
          const resetRes = await resetQuery;
          if (!resetRes.error || !isMissingTableError(resetRes.error)) break;
        }
      }
    }

    const { data, error } = await safeUpdateTemplate(
      supabase,
      id,
      tenantId,
      updates
    );
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (!data) {
      return NextResponse.json(
        { error: "Email template not found." },
        { status: 404 }
      );
    }

    const normalized = normalizeTemplateRow(data);

    return NextResponse.json({
      ok: true,
      template: normalized,
      item: normalized,
      data: normalized,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update Email template" },
      { status: 500 }
    );
  }
}

export async function DELETE(request) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const profile = await resolveCallerProfile(request, supabase);
    const { searchParams } = new URL(request.url);
    const body = await request.json().catch(() => ({}));
    const tenantId = await resolveTenantId(supabase, request, profile, {
      tenant_id: searchParams.get("tenant_id") || body?.tenant_id,
      project_id:
        searchParams.get("project_id") ||
        searchParams.get("campaign_id") ||
        body?.project_id ||
        body?.campaign_id,
    });

    const id = String(
      searchParams.get("id") || body?.id || extractTrailingId(request) || ""
    ).trim();

    if (!id) {
      return NextResponse.json(
        { error: "Template id is required" },
        { status: 400 }
      );
    }

    let lastRes = null;
    for (const table of TABLE_CANDIDATES) {
      let deleteQuery = supabase.from(table).delete().eq("id", id);
      if (tenantId && isUuid(tenantId)) {
        deleteQuery = deleteQuery.eq("tenant_id", tenantId);
      }
      let res = await deleteQuery.select("id");

      if (!res.error && (!Array.isArray(res.data) || res.data.length === 0) && tenantId && isUuid(tenantId)) {
        res = await supabase.from(table).delete().eq("id", id).select("id");
      }

      if (!res.error) {
        lastRes = res;
        break;
      }
      lastRes = res;
      if (!isMissingTableError(res.error)) break;
    }

    if (lastRes?.error) {
      return NextResponse.json(
        { error: lastRes.error.message },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      deleted: true,
      deleted_id: id,
      deleted_count: Array.isArray(lastRes?.data) ? lastRes.data.length : 0,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete Email template" },
      { status: 500 }
    );
  }
}
