import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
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

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured" },
        { status: 500 }
      );
    }

    const caller = await getCallerProfile(req, supabase);
    if (caller?.error) {
      return NextResponse.json(
        { error: caller.error },
        { status: caller.status || 401 }
      );
    }

    const profile = caller.profile;
    const role = String(profile?.role || "").trim().toLowerCase();
    if (!profile || !ALLOWED_LOG_ROLES.has(role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const category = String(searchParams.get("category") || "all")
      .trim()
      .toLowerCase();
    const requestedTenantId = String(searchParams.get("tenant_id") || "").trim();
    const limit = Math.min(
      250,
      Math.max(20, Number(searchParams.get("limit") || 120))
    );

    const isGlobal = role === "super_admin" || isGlobalStaffProfile(profile);
    const targetTenantId = isGlobal
      ? requestedTenantId || profile.tenant_id || ""
      : profile.tenant_id || requestedTenantId || "";

    let activityQuery = supabase
      .from("admin_activity_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);

    if (targetTenantId) {
      activityQuery = activityQuery.eq("tenant_id", targetTenantId);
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
      inactivitySessionsQuery = inactivitySessionsQuery.eq(
        "tenant_id",
        targetTenantId
      );
    }

    const [actRes, sessRes] = await Promise.all([
      activityQuery,
      inactivitySessionsQuery,
    ]);

    if (actRes.error) {
      return NextResponse.json({ error: actRes.error.message }, { status: 500 });
    }

    const allLogs = Array.isArray(actRes.data) ? actRes.data : [];
    const filteredLogs =
      category && category !== "all"
        ? allLogs.filter(
            (item) =>
              String(item?.category || "")
                .trim()
                .toLowerCase() === category
          )
        : allLogs;

    const inactivitySessions = Array.isArray(sessRes.data) ? sessRes.data : [];
    const uniqueInactivityUsers = new Set(
      inactivitySessions.map((s) => String(s.user_id || "")).filter(Boolean)
    );

    return NextResponse.json({
      ok: true,
      logs: filteredLogs,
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
