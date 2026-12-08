import { NextResponse } from "next/server";
import crypto from "crypto";
import { getServiceSupabase } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

// Roles restricted to 1 active session at a time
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
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "").trim();
    const userId = String(body.user_id || "").trim();
    const sessionToken = String(body.session_token || "").trim();
    const deviceInfo = String(
      body.device_info || req.headers.get("user-agent") || "Unknown Device"
    ).slice(0, 300);
    const ipAddress = getClientIp(req);

    if (!userId) {
      return NextResponse.json(
        { error: "user_id is required." },
        { status: 400 }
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
            { error: `Failed to update active session on profile: ${profUpdateErr.message}` },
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

    // 2. VALIDATE CURRENT SESSION (HEARTBEAT / TAB FOCUS)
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
        // Ensure this old session log row is also marked kicked_out if still active
        await supabase
          .from("user_session_logs")
          .update({
            status: "kicked_out",
            ended_at: nowIso,
            end_reason: "Session token superseded by a newer login",
          })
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
        .eq("session_token", sessionToken)
        .eq("status", "active");

      return NextResponse.json({
        ok: true,
        valid: true,
        single_session_enforced: restricted,
      });
    }

    // 3. MANUAL LOGOUT
    if (action === "logout") {
      const nowIso = new Date().toISOString();

      if (sessionToken) {
        await supabase
          .from("user_session_logs")
          .update({
            status: "logged_out",
            ended_at: nowIso,
            end_reason: "User logged out manually",
          })
          .eq("session_token", sessionToken)
          .eq("status", "active");
      }

      if (restricted && (!sessionToken || profile.active_session_token === sessionToken)) {
        await supabase
          .from("profiles")
          .update({
            active_session_token: null,
            active_session_started_at: null,
            active_session_device: null,
          })
          .eq("id", userId);
      }

      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Session check failed." },
      { status: 500 }
    );
  }
}
