import { NextResponse } from "next/server";
import crypto from "crypto";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const SINGLE_SESSION_ROLES = new Set([
  "agent",
  "supervisor",
  "team_lead",
  "team_leader",
  "tl",
]);

function normalizeRole(role) {
  return String(role || "").trim().toLowerCase();
}

function isSingleSessionRole(role) {
  return SINGLE_SESSION_ROLES.has(normalizeRole(role));
}

function getClientIp(req) {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "unknown";
}

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    const caller = await getCallerProfile(req, supabase);
    if (caller.error) {
      return NextResponse.json(
        { error: caller.error },
        { status: caller.status || 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "").trim();
    const userId = String(caller.profile.id || "").trim();
    const sessionToken = String(body.session_token || "").trim().slice(0, 100);
    // Only the two reasons the app actually sends are accepted; anything else
    // is stored as "manual" so clients cannot write arbitrary text into the logs.
    const requestedReason = String(body.logout_reason || "manual")
      .trim()
      .toLowerCase();
    const logoutReason = requestedReason === "inactivity" ? "inactivity" : "manual";
    const deviceInfo = String(
      body.device_info || req.headers.get("user-agent") || "Unknown Device"
    ).slice(0, 300);
    const ipAddress = getClientIp(req);

    if (!userId) {
      return NextResponse.json(
        { error: "Authenticated user profile not found." },
        { status: 401 }
      );
    }

    const { data: profile, error: profErr } = await supabase
      .from("profiles")
      .select("id, tenant_id, role, active_session_token, active_session_device")
      .eq("id", userId)
      .maybeSingle();

    if (profErr || !profile) {
      return NextResponse.json(
        { error: profErr?.message || "User profile not found." },
        { status: 404 }
      );
    }

    const role = normalizeRole(profile.role);
    const restricted = isSingleSessionRole(role);

    // 1. REGISTER NEW SESSION ON LOGIN
    if (action === "register") {
      const newToken = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const hadPreviousSession = Boolean(profile.active_session_token);

      if (restricted) {
        const { error: kickErr } = await supabase
          .from("user_session_logs")
          .update({
            status: "kicked_out",
            ended_at: nowIso,
            end_reason: `Superseded by new login from ${deviceInfo}`,
          })
          .eq("user_id", userId)
          .eq("status", "active");

        if (kickErr) {
          return NextResponse.json(
            { error: `Failed to supersede previous session: ${kickErr.message}` },
            { status: 500 }
          );
        }

        const { error: profUpdateErr } = await supabase
          .from("profiles")
          .update({
            active_session_token: newToken,
            active_session_started_at: nowIso,
            active_session_device: deviceInfo,
          })
          .eq("id", userId);

        if (profUpdateErr) {
          return NextResponse.json(
            {
              error: `Failed to update active session on profile: ${profUpdateErr.message}`,
            },
            { status: 500 }
          );
        }
      }

      const { error: insertErr } = await supabase.from("user_session_logs").insert({
        user_id: userId,
        tenant_id: profile.tenant_id || null,
        role,
        session_token: newToken,
        device_info: deviceInfo,
        ip_address: ipAddress,
        status: "active",
        logged_in_at: nowIso,
        last_seen_at: nowIso,
      });

      if (insertErr) {
        return NextResponse.json(
          { error: `Failed to insert session log: ${insertErr.message}` },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        session_token: newToken,
        single_session_enforced: restricted,
        previous_session_terminated: restricted && hadPreviousSession,
        message:
          restricted && hadPreviousSession
            ? "Your previous active session on another device/tab has been logged out."
            : "Session started.",
      });
    }

    // 2. VALIDATE CURRENT SESSION (TAB FOCUS / PERIODIC CHECK)
    if (action === "validate") {
      if (!sessionToken) {
        return NextResponse.json({
          ok: true,
          valid: false,
          reason: "missing_token",
          message: "Session expired. Please sign in again.",
        });
      }

      const nowIso = new Date().toISOString();

      if (
        restricted &&
        profile.active_session_token &&
        profile.active_session_token !== sessionToken
      ) {
        await supabase
          .from("user_session_logs")
          .update({
            status: "kicked_out",
            ended_at: nowIso,
            end_reason: "Session token superseded by a newer login",
          })
          .eq("user_id", userId)
          .eq("session_token", sessionToken)
          .eq("status", "active");

        return NextResponse.json({
          ok: true,
          valid: false,
          reason: "kicked_out",
          message:
            "You have been logged out because a new session was initiated on another device or tab.",
        });
      }

      await supabase
        .from("user_session_logs")
        .update({ last_seen_at: nowIso })
        .eq("user_id", userId)
        .eq("session_token", sessionToken)
        .eq("status", "active");

      return NextResponse.json({
        ok: true,
        valid: true,
        single_session_enforced: restricted,
      });
    }

    // 3. HEARTBEAT FOR ACTIVE / REPORTS LARGE-SCREEN SESSION
    if (action === "heartbeat") {
      const nowIso = new Date().toISOString();
      let hbQuery = supabase
        .from("user_session_logs")
        .update({ last_seen_at: nowIso })
        .eq("user_id", userId)
        .eq("status", "active");

      if (sessionToken) {
        hbQuery = hbQuery.eq("session_token", sessionToken);
      }

      await hbQuery;
      return NextResponse.json({ ok: true, last_seen_at: nowIso });
    }

    // 4. LOGOUT (MANUAL OR INACTIVITY)
    if (action === "logout") {
      const nowIso = new Date().toISOString();
      const isIdleLogout = logoutReason === "inactivity";
      const nextStatus = isIdleLogout ? "inactivity_logout" : "logged_out";
      const reasonText = isIdleLogout
        ? "Automatically logged out due to inactivity"
        : "User logged out manually";

      let logQuery = supabase
        .from("user_session_logs")
        .update({
          status: nextStatus,
          ended_at: nowIso,
          logout_reason: logoutReason,
          end_reason: reasonText,
        })
        .eq("user_id", userId)
        .eq("status", "active");

      if (sessionToken) {
        logQuery = logQuery.eq("session_token", sessionToken);
      }

      await logQuery;

      if (!sessionToken || profile.active_session_token === sessionToken) {
        await supabase
          .from("profiles")
          .update({
            active_session_token: null,
            active_session_started_at: null,
            active_session_device: null,
          })
          .eq("id", userId);
      }

      return NextResponse.json({ ok: true, logout_reason: logoutReason });
    }

    return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Session check failed." },
      { status: 500 }
    );
  }
}
