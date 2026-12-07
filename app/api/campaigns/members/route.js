import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { HIERARCHY_ADMIN_ROLES, getDescendantUserIds } from "@/lib/hierarchy";

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function normalizeRole(role) {
  return String(role || "").trim().toLowerCase();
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

async function isUserInCallerSubordinateHierarchy(
  supabase,
  tenantId,
  callerId,
  targetUserId
) {
  if (!callerId || !targetUserId) return false;
  if (String(callerId) === String(targetUserId)) return true;

  let query = supabase.from("profiles").select("id, reports_to");
  if (tenantId) {
    query = query.eq("tenant_id", tenantId);
  }
  const { data: profiles, error } = await query;
  if (error) return false;

  const descendants = getDescendantUserIds(profiles || [], callerId);
  return descendants.has(String(targetUserId));
}

export async function GET(req) {
  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json({ error: "Server Supabase configuration missing" }, { status: 500 });
  }

  const caller = await getCallerProfile(req, supabase);
  if (caller.error) {
    return NextResponse.json({ error: caller.error }, { status: caller.status });
  }

  const role = normalizeRole(caller.profile.role);
  const { searchParams } = new URL(req.url);
  const projectId = searchParams.get("project_id") || searchParams.get("campaign_id") || "";
  const requestedTenantId = searchParams.get("tenant_id") || "";

  const targetTenantId =
    role === "super_admin"
      ? requestedTenantId || null
      : caller.profile.tenant_id || null;

  let query = supabase.from("campaign_members").select("*");
  if (projectId) query = query.eq("project_id", projectId);
  if (targetTenantId) query = query.eq("tenant_id", targetTenantId);

  const { data, error } = await query.order("created_at", { ascending: true });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const members = (data || []).map((row) => ({
    ...row,
    campaign_id: row.campaign_id || row.project_id,
    project_id: row.project_id || row.campaign_id,
  }));

  return NextResponse.json({ members });
}

export async function POST(req) {
  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json({ error: "Server Supabase configuration missing" }, { status: 500 });
  }

  const caller = await getCallerProfile(req, supabase);
  if (caller.error) {
    return NextResponse.json({ error: caller.error }, { status: caller.status });
  }

  const role = normalizeRole(caller.profile.role);
  const canManage = [
    "super_admin",
    "admin",
    "tenant_admin",
    "manager",
    "supervisor",
    "team_leader",
    "team_lead",
  ].includes(role);

  if (!canManage) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const projectId = body.project_id || body.campaign_id;
  const userId = body.user_id;

  if (!projectId || !userId) {
    return NextResponse.json(
      { error: "project_id and user_id are required" },
      { status: 400 }
    );
  }

  let tenantId =
    role === "super_admin"
      ? body.tenant_id || null
      : caller.profile.tenant_id || null;

  if (!tenantId) {
    const { data: proj } = await supabase
      .from("projects")
      .select("tenant_id")
      .eq("id", projectId)
      .maybeSingle();
    tenantId = proj?.tenant_id || null;
  }

  if (!HIERARCHY_ADMIN_ROLES.has(role)) {
    const allowedSubordinate = await isUserInCallerSubordinateHierarchy(
      supabase,
      tenantId,
      caller.profile.id,
      userId
    );
    if (!allowedSubordinate) {
      return NextResponse.json(
        { error: "You can only assign team members below you in your hierarchy" },
        { status: 403 }
      );
    }
  }

  const payload = {
    tenant_id: tenantId,
    project_id: projectId,
    user_id: userId,
  };

  const { data, error } = await supabase
    .from("campaign_members")
    .upsert(payload, { onConflict: "project_id,user_id" })
    .select("*")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({
    member: data
      ? { ...data, campaign_id: data.project_id }
      : { ...payload, campaign_id: projectId },
  });
}

export async function DELETE(req) {
  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json({ error: "Server Supabase configuration missing" }, { status: 500 });
  }

  const caller = await getCallerProfile(req, supabase);
  if (caller.error) {
    return NextResponse.json({ error: caller.error }, { status: caller.status || 401 });
  }

  const role = normalizeRole(caller.profile.role);
  const canManage = [
    "super_admin",
    "admin",
    "tenant_admin",
    "manager",
    "supervisor",
    "team_leader",
    "team_lead",
  ].includes(role);

  if (!canManage) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const body = await req.json().catch(() => ({}));
  const projectId =
    searchParams.get("project_id") ||
    searchParams.get("campaign_id") ||
    body.project_id ||
    body.campaign_id;
  const userId = searchParams.get("user_id") || body.user_id;

  if (!projectId || !userId) {
    return NextResponse.json(
      { error: "project_id and user_id are required" },
      { status: 400 }
    );
  }

  if (!HIERARCHY_ADMIN_ROLES.has(role)) {
    const tenantId =
      role === "super_admin"
        ? searchParams.get("tenant_id") || body.tenant_id || null
        : caller.profile.tenant_id || null;

    const allowedSubordinate = await isUserInCallerSubordinateHierarchy(
      supabase,
      tenantId,
      caller.profile.id,
      userId
    );
    if (!allowedSubordinate) {
      return NextResponse.json(
        { error: "You can only remove team members below you in your hierarchy" },
        { status: 403 }
      );
    }
  }

  const { error } = await supabase
    .from("campaign_members")
    .delete()
    .eq("project_id", projectId)
    .eq("user_id", userId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}
