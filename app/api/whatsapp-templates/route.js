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
      // fall through to header lookup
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
      .from("campaign_whatsapp_templates")
      .select("*")
      .order("is_default", { ascending: false })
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

    return NextResponse.json({ ok: true, templates: data || [] });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load templates" },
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
    const templateBody = String(body?.body || "").trim();
    const isDefault = Boolean(body?.is_default);

    if (!tenantId || !projectId || !name || !templateBody) {
      return NextResponse.json(
        { error: "tenant_id, project_id, name, and body are required" },
        { status: 400 }
      );
    }

    if (!isUuid(tenantId) || !isUuid(projectId)) {
      return NextResponse.json(
        { error: "tenant_id and project_id must be valid UUIDs" },
        { status: 400 }
      );
    }

    if (isDefault) {
      await supabase
        .from("campaign_whatsapp_templates")
        .update({ is_default: false })
        .eq("tenant_id", tenantId)
        .eq("project_id", projectId);
    }

    const createdByCandidate = String(
      profile?.id || body?.created_by || ""
    ).trim();

    const { data, error } = await supabase
      .from("campaign_whatsapp_templates")
      .insert({
        tenant_id: tenantId,
        project_id: projectId,
        name,
        body: templateBody,
        is_default: isDefault,
        created_by: isUuid(createdByCandidate) ? createdByCandidate : null,
      })
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json(
      { ok: true, id: data?.id, template: data, item: data },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to save template" },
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

    const body = await request.json();
    const profile = await resolveCallerProfile(request, supabase);

    const id = String(body?.id || "").trim();
    if (!id) {
      return NextResponse.json(
        { error: "Template id is required" },
        { status: 400 }
      );
    }

    const updates = { updated_at: new Date().toISOString() };
    if (body?.name !== undefined) updates.name = String(body.name).trim();
    if (body?.body !== undefined) updates.body = String(body.body).trim();
    if (body?.is_default !== undefined) {
      updates.is_default = Boolean(body.is_default);
      const targetProjectId = String(
        body?.project_id || body?.campaign_id || ""
      ).trim();
      if (updates.is_default && isUuid(targetProjectId)) {
        let resetQuery = supabase
          .from("campaign_whatsapp_templates")
          .update({ is_default: false })
          .eq("project_id", targetProjectId);
        if (profile?.tenant_id && isUuid(profile.tenant_id)) {
          resetQuery = resetQuery.eq("tenant_id", profile.tenant_id);
        }
        await resetQuery;
      }
    }

    let updateQuery = supabase
      .from("campaign_whatsapp_templates")
      .update(updates)
      .eq("id", id);

    if (profile?.tenant_id && isUuid(profile.tenant_id)) {
      updateQuery = updateQuery.eq("tenant_id", profile.tenant_id);
    }

    const { data, error } = await updateQuery.select("*").single();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, template: data, item: data });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update template" },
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
    const id = String(searchParams.get("id") || "").trim();

    if (!id) {
      return NextResponse.json(
        { error: "Template id is required" },
        { status: 400 }
      );
    }

    let deleteQuery = supabase
      .from("campaign_whatsapp_templates")
      .delete()
      .eq("id", id);

    if (profile?.tenant_id && isUuid(profile.tenant_id)) {
      deleteQuery = deleteQuery.eq("tenant_id", profile.tenant_id);
    }

    const { error } = await deleteQuery;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, deleted: true, deleted_id: id });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete template" },
      { status: 500 }
    );
  }
}
