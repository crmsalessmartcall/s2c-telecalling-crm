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
  if (
    val === "dispositions" ||
    val === "disposition" ||
    val.startsWith("disposition_")
  ) {
    return "disposition";
  }
  if (
    val === "campaigns" ||
    val === "campaign" ||
    val.startsWith("campaign_")
  ) {
    return "campaign";
  }
  if (
    val === "leads" ||
    val === "lead" ||
    val.startsWith("lead_") ||
    val.startsWith("leads_")
  ) {
    return "leads";
  }
  if (
    val === "sessions" ||
    val === "session" ||
    val.includes("inactivity") ||
    val.includes("logout")
  ) {
    return "session";
  }
  if (
    val === "settings" ||
    val === "setting" ||
    val.includes("timeout")
  ) {
    return "settings";
  }
  return val;
}

function buildInactivityLogEntries(inactivityRows, existingLogs, profileMap) {
  const existingSessionIds = new Set(
    (existingLogs || [])
      .map((row) =>
        String(row?.details?.session_id || row?.entity_id || "").trim()
      )
      .filter(Boolean)
  );

  const synthetic = [];
  for (const sess of inactivityRows || []) {
    const sessId = String(sess?.id || "").trim();
    if (sessId && existingSessionIds.has(sessId)) continue;

    const uid = String(sess?.user_id || "").trim();
    const userInfo = profileMap.get(uid) || {};
    const actorName = userInfo.full_name || userInfo.email || uid || "User";
    const actorEmail = userInfo.email || "";
    const actorRole = sess?.role || userInfo.role || "user";
    const createdAt =
      sess?.ended_at || sess?.last_seen_at || new Date().toISOString();

    synthetic.push({
      id: `session-inactivity-${sessId || `${uid}-${createdAt}`}`,
      tenant_id: sess?.tenant_id || null,
      category: "session",
      action: "forced_inactivity_logout",
      actor_id: uid || null,
      actor_name: actorName,
      actor_email: actorEmail,
      actor_role: actorRole,
      entity_id: sessId || uid || null,
      entity_name: actorName,
      details: {
        session_id: sessId || undefined,
        logout_reason: sess?.logout_reason || "inactivity",
        status: sess?.status || "inactivity_logout",
        device: sess?.device_info || undefined,
      },
      created_at: createdAt,
    });
  }
  return synthetic;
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
    const requestedTenantId = String(
      searchParams.get("tenant_id") || ""
    ).trim();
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
        resolved_tenant_id: null,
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

    // Apply SQL category filter when querying a specific non-session category
    if (category && category !== "all" && category !== "session") {
      activityQuery = activityQuery.eq("category", category);
    }

    let inactivityQuery = supabase
      .from("user_session_logs")
      .select(
        "id, user_id, tenant_id, role, device_info, status, logout_reason, last_seen_at, ended_at"
      )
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

    const baseLogs = Array.isArray(actRes.data) ? actRes.data : [];
    const inactivityRows = Array.isArray(sessRes.data) ? sessRes.data : [];

    const userIds = Array.from(
      new Set(
        inactivityRows
          .map((r) => String(r?.user_id || "").trim())
          .filter(Boolean)
      )
    );

    const profileMap = new Map();
    if (userIds.length > 0) {
      const { data: profilesData } = await supabase
        .from("profiles")
        .select("id, full_name, email, role")
        .in("id", userIds);

      for (const p of profilesData || []) {
        if (p?.id) {
          profileMap.set(String(p.id), p);
        }
      }
    }

    const syntheticSessionLogs = buildInactivityLogEntries(
      inactivityRows,
      baseLogs,
      profileMap
    );

    const combinedLogs = [...baseLogs, ...syntheticSessionLogs].sort(
      (a, b) =>
        new Date(b?.created_at || 0).getTime() -
        new Date(a?.created_at || 0).getTime()
    );

    const filteredLogs =
      category === "all"
        ? combinedLogs.slice(0, limit)
        : combinedLogs
            .filter((row) => {
              const rowCat = normalizeCategory(row?.category);
              const rowAct = normalizeCategory(row?.action);
              return rowCat === category || rowAct === category;
            })
            .slice(0, limit);

    const distinctUsers = new Set(
      inactivityRows
        .map((r) => String(r?.user_id || "").trim())
        .filter(Boolean)
    );

    return NextResponse.json({
      ok: true,
      resolved_tenant_id: targetTenantId || null,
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
