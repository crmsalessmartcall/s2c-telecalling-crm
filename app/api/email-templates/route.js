import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabaseServer";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

const OPTIONAL_COLS = [
  "from_name",
  "reply_to_email",
  "variable_defaults",
  "is_default",
  "is_active",
  "created_by",
];

async function safeInsertTemplate(supabase, payload) {
  const current = { ...payload };
  for (let i = 0; i <= OPTIONAL_COLS.length; i += 1) {
    const res = await supabase
      .from("campaign_email_templates")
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
  return await supabase
    .from("campaign_email_templates")
    .insert(current)
    .select("*")
    .single();
}

async function safeUpdateTemplate(supabase, id, tenantId, updates) {
  const current = { ...updates };
  for (let i = 0; i <= OPTIONAL_COLS.length; i += 1) {
    let q = supabase
      .from("campaign_email_templates")
      .update(current)
      .eq("id", id);
    if (tenantId && isUuid(tenantId)) {
      q = q.eq("tenant_id", tenantId);
    }
    const res = await q.select("*").single();
    if (!res.error) return res;

    const badCol = OPTIONAL_COLS.find(
      (col) => col in current && isMissingColumnError(res.error, col)
    );
    if (!badCol) return res;
    delete current[badCol];
  }
  let fallbackQ = supabase
    .from("campaign_email_templates")
    .update(current)
    .eq("id", id);
  if (tenantId && isUuid(tenantId)) {
    fallbackQ = fallbackQ.eq("tenant_id", tenantId);
  }
  return await fallbackQ.select("*").single();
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
      return NextResponse.json({ ok: true, templates: [] });
    }

    let query = supabase
      .from("campaign_email_templates")
      .select("*")
      .order("created_at", { ascending: true });

    if (tenantId && isUuid(tenantId)) {
      query = query.eq("tenant_id", tenantId);
    }
    if (projectId && projectId !== "all" && isUuid(projectId)) {
      query = query.eq("project_id", projectId);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const sorted = Array.isArray(data)
      ? [...data].sort(
          (a, b) => Number(Boolean(b?.is_default)) - Number(Boolean(a?.is_default))
        )
      : [];

    return NextResponse.json({ ok: true, templates: sorted });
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
    const name = String(body?.name || "").trim();
    const subject = String(body?.subject || "").trim();
    const templateBody = String(body?.body || body?.message || "").trim();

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
      await supabase
        .from("campaign_email_templates")
        .update({ is_default: false })
        .eq("tenant_id", tenantId)
        .eq("project_id", projectId);
    }

    const createdByCandidate = String(
      profile?.id || body?.created_by || ""
    ).trim();

    const { data, error } = await safeInsertTemplate(supabase, {
      tenant_id: tenantId,
      project_id: projectId,
      name,
      from_name: String(body?.from_name || "").trim(),
      reply_to_email: String(body?.reply_to_email || "").trim(),
      subject,
      body: templateBody,
      variable_defaults:
        body?.variable_defaults && typeof body.variable_defaults === "object"
          ? body.variable_defaults
          : {},
      is_default: isDefault,
      is_active: body?.is_active !== false,
      created_by: isUuid(createdByCandidate) ? createdByCandidate : null,
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json(
      { ok: true, id: data?.id, template: data, item: data },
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
    if (body?.name !== undefined) updates.name = String(body.name).trim();
    if (body?.from_name !== undefined) {
      updates.from_name = String(body.from_name || "").trim();
    }
    if (body?.reply_to_email !== undefined) {
      updates.reply_to_email = String(body.reply_to_email || "").trim();
    }
    if (body?.subject !== undefined) updates.subject = String(body.subject).trim();
    if (body?.body !== undefined || body?.message !== undefined) {
      updates.body = String(body?.body ?? body?.message ?? "").trim();
    }
    if (body?.is_active !== undefined) {
      updates.is_active = Boolean(body.is_active);
    }
    if (body?.variable_defaults && typeof body.variable_defaults === "object") {
      updates.variable_defaults = body.variable_defaults;
    }
    if (body?.is_default !== undefined) {
      updates.is_default = Boolean(body.is_default);
      const targetProjectId = String(
        body?.project_id || body?.campaign_id || ""
      ).trim();
      if (updates.is_default && isUuid(targetProjectId)) {
        let resetQuery = supabase
          .from("campaign_email_templates")
          .update({ is_default: false })
          .eq("project_id", targetProjectId);
        if (tenantId && isUuid(tenantId)) {
          resetQuery = resetQuery.eq("tenant_id", tenantId);
        }
        await resetQuery;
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

    return NextResponse.json({ ok: true, template: data, item: data });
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

    let deleteQuery = supabase
      .from("campaign_email_templates")
      .delete()
      .eq("id", id);

    if (tenantId && isUuid(tenantId)) {
      deleteQuery = deleteQuery.eq("tenant_id", tenantId);
    }

    const { error } = await deleteQuery;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, deleted: true, deleted_id: id });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete Email template" },
      { status: 500 }
    );
  }
}
