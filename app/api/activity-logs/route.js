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
  "billing_admin",
  "support",
  "noc",
  "provisioning",
  "platform_ops",
]);

function normalizeCategory(raw) {
  const val = String(raw || "all").trim().toLowerCase();
  if (!val || val === "all") return "all";
  if (val === "dispositions" || val === "disposition") return "disposition";
  if (val === "campaigns" || val === "campaign") return "campaign";
  if (val === "leads" || val === "lead") return "leads";
  if (val === "sessions" || val === "session") return "session";
  if (val === "settings" || val === "setting") return "settings";
  return val;
}

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { ok: false, error: "Supabase server client not configured" },
        { status: 500 }
      );
    }

    const caller = await getCallerProfile(req, supabase);
    if (caller?.error) {
      return NextResponse.json(
        { ok: false, error: caller.error },
        { status: caller.status || 401 }
      );
    }

    const profile = caller.profile;
    const role = String(profile?.role || "").trim().toLowerCase();
    if (!profile || !ALLOWED_LOG_ROLES.has(role)) {
      return NextResponse.json(
        { ok: false, error: "Forbidden" },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const category = normalizeCategory(searchParams.get("category"));
    const requestedTenantId = String(searchParams.get("tenant_id") || "").trim();
    const limit = Math.min(
      250,
      Math.max(20, Number(searchParams.get("limit") || 150))
    );

    const isGlobal = role === "super_admin" || isGlobalStaffProfile(profile);

    // Tenant Admins and tenant-scoped staff are always locked to their own tenant_id
    const targetTenantId = isGlobal
      ? requestedTenantId || String(profile?.tenant_id || "").trim()
      : String(profile?.tenant_id || "").trim();

    if (!isGlobal && !targetTenantId) {
      return NextResponse.json({
        ok: true,
        logs: [],
        inactivity_stats: {
          total_forced_logouts: 0,
          unique_users_logged_out: 0,
        },
      });
    }

    let activityQuery = supabase
      .from("admin_activity_logs")
      .select(
        "id, tenant_id, category, action, actor_id, actor_name, actor_email, actor_role, entity_id, entity_name, details, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(limit);

    if (targetTenantId) {
      activityQuery = activityQuery.eq("tenant_id", targetTenantId);
    }

    let inactivityQuery = supabase
      .from("user_session_logs")
      .select("id, user_id, tenant_id, status, logout_reason, ended_at")
      .or("logout_reason.eq.inactivity,status.eq.inactivity_logout")
      .order("ended_at", { ascending: false })
      .limit(200);

    if (targetTenantId) {
      inactivityQuery = inactivityQuery.eq("tenant_id", targetTenantId);
    }

    const [actRes, sessRes] = await Promise.all([
      activityQuery,
      inactivityQuery,
    ]);

    if (actRes.error) {
      return NextResponse.json(
        { ok: false, error: actRes.error.message },
        { status: 500 }
      );
    }

    const allLogs = Array.isArray(actRes.data) ? actRes.data : [];
    const filteredLogs =
      category === "all"
        ? allLogs
        : allLogs.filter(
            (row) => normalizeCategory(row?.category) === category
          );

    const inactivityRows = Array.isArray(sessRes.data) ? sessRes.data : [];
    const distinctUsers = new Set(
      inactivityRows.map((r) => String(r?.user_id || "").trim()).filter(Boolean)
    );

    return NextResponse.json({
      ok: true,
      logs: filteredLogs,
      inactivity_stats: {
        total_forced_logouts: inactivityRows.length,
        unique_users_logged_out: distinctUsers.size,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to load activity logs" },
      { status: 500 }
    );
  }
}
