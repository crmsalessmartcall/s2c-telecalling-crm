import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabaseServer";
import { isGlobalStaffProfile } from "@/lib/accessControl";

export const dynamic = "force-dynamic";

const ALLOWED_LOG_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "supervisor",
  "team_leader",
  "team_lead",
  "tl",
  "billing",
  "support",
  "noc",
  "provisioning",
  "platform_ops",
]);

function getBearerToken(req) {
  const auth = req.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return "";
}

export async function GET(req) {
  try {
    const token = getBearerToken(req);
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured" },
        { status: 500 }
      );
    }

    const { data: userData, error: authErr } = await supabase.auth.getUser(token);
    if (authErr || !userData?.user) {
      return NextResponse.json({ error: "Invalid session token" }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("id, tenant_id, role, full_name, email, permissions")
      .eq("id", userData.user.id)
      .maybeSingle();

    const role = String(profile?.role || "").trim().toLowerCase();
    if (!profile || !ALLOWED_LOG_ROLES.has(role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const category = String(searchParams.get("category") || "all")
      .trim()
      .toLowerCase();
    const requestedTenantId = String(searchParams.get("tenant_id") || "").trim();
    const limit = Math.min(250, Math.max(20, Number(searchParams.get("limit") || 120)));

    const isGlobal = role === "super_admin" || isGlobalStaffProfile(profile);
    const targetTenantId = isGlobal ? requestedTenantId : profile.tenant_id;

    let activityQuery = supabase
      .from("admin_activity_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);

    if (targetTenantId) {
      activityQuery = activityQuery.eq("tenant_id", targetTenantId);
    }
    if (category && category !== "all") {
      activityQuery = activityQuery.eq("category", category);
    }

    let inactivitySessionsQuery = supabase
      .from("user_session_logs")
      .select(
        "id, user_id, tenant_id, role, status, logout_reason, end_reason, ended_at, logged_in_at"
      )
      .or("logout_reason.eq.inactivity,status.eq.inactivity_logout")
      .order("ended_at", { ascending: false })
      .limit(200);

    if (targetTenantId) {
      inactivitySessionsQuery = inactivitySessionsQuery.eq("tenant_id", targetTenantId);
    }

    const [actRes, sessRes] = await Promise.all([
      activityQuery,
      inactivitySessionsQuery,
    ]);

    if (actRes.error) {
      return NextResponse.json({ error: actRes.error.message }, { status: 500 });
    }

    const inactivitySessions = Array.isArray(sessRes.data) ? sessRes.data : [];
    const uniqueInactivityUsers = new Set(
      inactivitySessions.map((s) => String(s.user_id || "")).filter(Boolean)
    );

    return NextResponse.json({
      ok: true,
      logs: Array.isArray(actRes.data) ? actRes.data : [],
      inactivity_stats: {
        total_forced_logouts: inactivitySessions.length,
        unique_users_logged_out: uniqueInactivityUsers.size,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load activity logs" },
      { status: 500 }
    );
  }
}
