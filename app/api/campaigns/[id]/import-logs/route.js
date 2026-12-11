import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function getCallerProfile(req, supabase) {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return { error: "Missing bearer token", status: 401 };

  const { data: userData, error: authErr } = await supabase.auth.getUser(token);
  if (authErr || !userData?.user) {
    return { error: "Unauthorized", status: 401 };
  }

  const { data: profile, error: profErr } = await supabase
    .from("profiles")
    .select("id, role, tenant_id, full_name, email")
    .eq("id", userData.user.id)
    .maybeSingle();

  if (profErr || !profile) {
    return { error: "Profile not found", status: 403 };
  }
  return { profile };
}

export async function GET(req, context) {
  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json(
      { error: "Server Supabase configuration missing" },
      { status: 500 }
    );
  }

  const caller = await getCallerProfile(req, supabase);
  if (caller.error) {
    return NextResponse.json({ error: caller.error }, { status: caller.status });
  }

  const canView = [
    "super_admin",
    "admin",
    "tenant_admin",
    "supervisor",
    "manager",
    "team_leader",
  ].includes(caller.profile.role);

  if (!canView) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const params = await context.params;
  const campaignId = params?.id;
  if (!campaignId) {
    return NextResponse.json({ error: "Missing campaign id" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("campaign_import_logs")
    .select("*")
    .eq("project_id", campaignId)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json(
    { logs: data || [] },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req, context) {
  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json(
      { error: "Server Supabase configuration missing" },
      { status: 500 }
    );
  }

  const caller = await getCallerProfile(req, supabase);
  if (caller.error) {
    return NextResponse.json({ error: caller.error }, { status: caller.status });
  }

  const canUpload = [
    "super_admin",
    "admin",
    "tenant_admin",
    "supervisor",
    "manager",
    "team_leader",
  ].includes(caller.profile.role);

  if (!canUpload) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const params = await context.params;
  const campaignId = params?.id;
  if (!campaignId) {
    return NextResponse.json({ error: "Missing campaign id" }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const uploaderName = caller.profile.full_name || caller.profile.email || "User";
  const uploaderRole = caller.profile.role || "staff";

  let tenantId =
    caller.profile.role === "super_admin"
      ? body.tenant_id || null
      : caller.profile.tenant_id || null;

  if (!tenantId) {
    const { data: proj } = await supabase
      .from("projects")
      .select("tenant_id")
      .eq("id", campaignId)
      .maybeSingle();
    tenantId = proj?.tenant_id || null;
  }

  const record = {
    tenant_id: tenantId,
    project_id: campaignId,
    file_name: body.file_name || "upload.csv",
    uploaded_by_id: caller.profile.id,
    uploaded_by_name: uploaderName,
    uploaded_by_role: uploaderRole,
    status: body.status || "Imported",
    unique_key: body.unique_key || "phone",
    summary: body.summary || {},
    rows: body.rows || [],
    headers: body.headers || [],
    raw_rows: body.raw_rows || [],
    column_mapping: body.column_mapping || {},
  };

  const { data, error } = await supabase
    .from("campaign_import_logs")
    .insert(record)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ log: data });
}

// Update an existing import log (status / progress / final summary).
export async function PATCH(req, context) {
  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json(
      { error: "Server Supabase configuration missing" },
      { status: 500 }
    );
  }

  const caller = await getCallerProfile(req, supabase);
  if (caller.error) {
    return NextResponse.json({ error: caller.error }, { status: caller.status });
  }

  const canUpload = [
    "super_admin",
    "admin",
    "tenant_admin",
    "supervisor",
    "manager",
    "team_leader",
  ].includes(caller.profile.role);
  if (!canUpload) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const params = await context.params;
  const campaignId = params?.id;
  const body = await req.json().catch(() => ({}));
  const logId = body.log_id || body.id;
  if (!campaignId || !logId) {
    return NextResponse.json(
      { error: "Missing campaign id or log id" },
      { status: 400 }
    );
  }

  const allowed = [
    "status",
    "summary",
    "rows",
    "headers",
    "raw_rows",
    "column_mapping",
    "unique_key",
    "file_name",
  ];
  const updates = {};
  for (const key of allowed) {
    if (body[key] !== undefined) updates[key] = body[key];
  }
  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }

  let query = supabase
    .from("campaign_import_logs")
    .update(updates)
    .eq("id", logId)
    .eq("project_id", campaignId);
  if (caller.profile.role !== "super_admin" && caller.profile.tenant_id) {
    query = query.eq("tenant_id", caller.profile.tenant_id);
  }

  const { data, error } = await query.select("*").maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (!data) {
    return NextResponse.json({ error: "Import log not found" }, { status: 404 });
  }
  return NextResponse.json({ log: data });
}

export async function DELETE(req, context) {
  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json(
      { error: "Server Supabase configuration missing" },
      { status: 500 }
    );
  }

  const caller = await getCallerProfile(req, supabase);
  if (caller.error) {
    return NextResponse.json({ error: caller.error }, { status: caller.status });
  }

  const canDelete = ["super_admin", "admin", "tenant_admin"].includes(
    caller.profile.role
  );
  if (!canDelete) {
    return NextResponse.json(
      { error: "Only Admin or Tenant Admin can delete import history." },
      { status: 403 }
    );
  }

  const params = await context.params;
  const campaignId = params?.id;
  const { searchParams } = new URL(req.url);
  const body = await req.json().catch(() => ({}));
  const logId =
    searchParams.get("log_id") || searchParams.get("id") || body.log_id || body.id;

  if (!campaignId || !logId) {
    return NextResponse.json(
      { error: "Missing campaign id or log id" },
      { status: 400 }
    );
  }

  const { error } = await supabase
    .from("campaign_import_logs")
    .delete()
    .eq("id", logId)
    .eq("project_id", campaignId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}
