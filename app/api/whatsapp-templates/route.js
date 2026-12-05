import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
 
function getSupabaseAdmin() {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !serviceKey) {
    throw new Error("Missing Supabase environment variables");
  }

  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function resolveCallerProfile(request, supabase) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  if (token) {
    const { data: userData, error: userErr } = await supabase.auth.getUser(token);
    if (!userErr && userData?.user?.id) {
      const { data: prof } = await supabase
        .from("profiles")
        .select("id, tenant_id, role")
        .eq("id", userData.user.id)
        .maybeSingle();
      if (prof?.tenant_id) return prof;
    }
  }

  const headerTenantId = request.headers.get("x-tenant-id");
  const headerUserId = request.headers.get("x-user-id");
  if (headerTenantId) {
    return { id: headerUserId || null, tenant_id: headerTenantId };
  }

  return null;
}

export async function GET(request) {
  try {
    const supabase = getSupabaseAdmin();
    const { searchParams } = new URL(request.url);
    const projectId = searchParams.get("project_id") || searchParams.get("campaign_id");
    const queryTenantId = searchParams.get("tenant_id");

    const profile = await resolveCallerProfile(request, supabase);
    const tenantId = profile?.tenant_id || queryTenantId;

    if (!tenantId && (!projectId || projectId === "all")) {
      return NextResponse.json({ templates: [] });
    }

    let query = supabase
      .from("campaign_whatsapp_templates")
      .select("*")
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: true });

    if (tenantId) {
      query = query.eq("tenant_id", tenantId);
    }
    if (projectId && projectId !== "all") {
      query = query.eq("project_id", projectId);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ templates: data || [] });
  } catch (err) {
    return NextResponse.json(
      { error: err.message || "Failed to load templates" },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  try {
    const supabase = getSupabaseAdmin();
    const body = await request.json();
    const profile = await resolveCallerProfile(request, supabase);

    const projectId = body.project_id || body.campaign_id;
    let tenantId = profile?.tenant_id || body.tenant_id || null;

    if (!tenantId && projectId) {
      const { data: proj } = await supabase
        .from("projects")
        .select("tenant_id")
        .eq("id", projectId)
        .maybeSingle();
      tenantId = proj?.tenant_id || null;
    }

    const name = String(body.name || "").trim();
    const templateBody = String(body.body || "").trim();
    const isDefault = Boolean(body.is_default);

    if (!tenantId || !projectId || !name || !templateBody) {
      return NextResponse.json(
        { error: "tenant_id, project_id, name, and body are required" },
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

    const { data, error } = await supabase
      .from("campaign_whatsapp_templates")
      .insert({
        tenant_id: tenantId,
        project_id: projectId,
        name,
        body: templateBody,
        is_default: isDefault,
        created_by: profile?.id || body.created_by || null,
      })
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ template: data }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err.message || "Failed to save template" },
      { status: 500 }
    );
  }
}

export async function PATCH(request) {
  try {
    const supabase = getSupabaseAdmin();
    const body = await request.json();
    const profile = await resolveCallerProfile(request, supabase);

    const id = body.id;
    if (!id) {
      return NextResponse.json({ error: "Template id is required" }, { status: 400 });
    }

    const updates = { updated_at: new Date().toISOString() };
    if (body.name !== undefined) updates.name = String(body.name).trim();
    if (body.body !== undefined) updates.body = String(body.body).trim();
    if (body.is_default !== undefined) {
      updates.is_default = Boolean(body.is_default);
      if (updates.is_default && body.project_id) {
        let resetQuery = supabase
          .from("campaign_whatsapp_templates")
          .update({ is_default: false })
          .eq("project_id", body.project_id);
        if (profile?.tenant_id) {
          resetQuery = resetQuery.eq("tenant_id", profile.tenant_id);
        }
        await resetQuery;
      }
    }

    let updateQuery = supabase
      .from("campaign_whatsapp_templates")
      .update(updates)
      .eq("id", id);

    if (profile?.tenant_id) {
      updateQuery = updateQuery.eq("tenant_id", profile.tenant_id);
    }

    const { data, error } = await updateQuery.select("*").single();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ template: data });
  } catch (err) {
    return NextResponse.json(
      { error: err.message || "Failed to update template" },
      { status: 500 }
    );
  }
}

export async function DELETE(request) {
  try {
    const supabase = getSupabaseAdmin();
    const profile = await resolveCallerProfile(request, supabase);
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "Template id is required" }, { status: 400 });
    }

    let deleteQuery = supabase
      .from("campaign_whatsapp_templates")
      .delete()
      .eq("id", id);

    if (profile?.tenant_id) {
      deleteQuery = deleteQuery.eq("tenant_id", profile.tenant_id);
    }

    const { error } = await deleteQuery;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return NextResponse.json(
      { error: err.message || "Failed to delete template" },
      { status: 500 }
    );
  }
}
