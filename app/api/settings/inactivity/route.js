import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabaseServer";
import { recordAdminActivity } from "@/lib/activityTracker";
import { isGlobalStaffProfile } from "@/lib/accessControl";

export const dynamic = "force-dynamic";

const ALLOWED_MINUTES = new Set([15, 20, 30, 45, 60]);

function getBearerToken(req) {
  const auth = req.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return "";
}

export async function PATCH(req) {
  try {
    const token = getBearerToken(req);
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabase = getServiceSupabase();
    const { data: userData, error: authErr } = await supabase.auth.getUser(token);
    if (authErr || !userData?.user) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

    const { data: actor } = await supabase
      .from("profiles")
      .select("id, tenant_id, role, full_name, email")
      .eq("id", userData.user.id)
      .maybeSingle();

    const actorRole = String(actor?.role || "").trim().toLowerCase();
    const isAdmin =
      actorRole === "super_admin" ||
      actorRole === "tenant_admin" ||
      actorRole === "admin" ||
      isGlobalStaffProfile(actor);

    if (!actor || !isAdmin) {
      return NextResponse.json(
        { error: "Only administrators can update inactivity timeouts." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const scope = String(body.scope || "tenant").trim().toLowerCase(); // 'tenant' | 'user'
    const targetTenantId =
      actorRole === "super_admin" || isGlobalStaffProfile(actor)
        ? body.tenant_id || actor.tenant_id
        : actor.tenant_id;

    if (scope === "tenant") {
      const mins = Number(body.inactivity_timeout_minutes);
      if (!ALLOWED_MINUTES.has(mins)) {
        return NextResponse.json(
          { error: "Choose 15, 20, 30, 45, or 60 minutes." },
          { status: 400 }
        );
      }
      if (!targetTenantId) {
        return NextResponse.json(
          { error: "tenant_id is required." },
          { status: 400 }
        );
      }

      const { error: updErr } = await supabase
        .from("tenants")
        .update({ inactivity_timeout_minutes: mins })
        .eq("id", targetTenantId);

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 500 });
      }

      await recordAdminActivity({
        supabaseClient: supabase,
        tenantId: targetTenantId,
        actor,
        category: "settings",
        action: "tenant_inactivity_timeout_updated",
        entityType: "tenant",
        entityId: targetTenantId,
        entityName: "Default Inactivity Timeout",
        details: { inactivity_timeout_minutes: mins },
      });

      return NextResponse.json({
        ok: true,
        inactivity_timeout_minutes: mins,
      });
    }

    if (scope === "user") {
      const targetUserId = String(body.user_id || "").trim();
      if (!targetUserId) {
        return NextResponse.json({ error: "user_id is required." }, { status: 400 });
      }

      // Allow null / "default" to clear custom override and inherit tenant timeout
      const rawMins = body.inactivity_timeout_minutes;
      const nextUserMins =
        rawMins === null || rawMins === "" || rawMins === "default"
          ? null
          : Number(rawMins);

      if (nextUserMins !== null && !ALLOWED_MINUTES.has(nextUserMins)) {
        return NextResponse.json(
          { error: "Choose Default, 15, 20, 30, 45, or 60 minutes." },
          { status: 400 }
        );
      }

      const { data: targetUser } = await supabase
        .from("profiles")
        .select("id, tenant_id, full_name, email, role")
        .eq("id", targetUserId)
        .maybeSingle();

      if (!targetUser) {
        return NextResponse.json({ error: "Target user not found." }, { status: 404 });
      }

      if (
        actorRole !== "super_admin" &&
        !isGlobalStaffProfile(actor) &&
        targetUser.tenant_id !== actor.tenant_id
      ) {
        return NextResponse.json({ error: "Cross-tenant update denied." }, { status: 403 });
      }

      const { error: uErr } = await supabase
        .from("profiles")
        .update({ inactivity_timeout_minutes: nextUserMins })
        .eq("id", targetUserId);

      if (uErr) {
        return NextResponse.json({ error: uErr.message }, { status: 500 });
      }

      await recordAdminActivity({
        supabaseClient: supabase,
        tenantId: targetUser.tenant_id || targetTenantId,
        actor,
        category: "settings",
        action: "user_inactivity_timeout_updated",
        entityType: "user",
        entityId: targetUserId,
        entityName: targetUser.full_name || targetUser.email || targetUserId,
        details: {
          inactivity_timeout_minutes: nextUserMins ?? "tenant_default",
        },
      });

      return NextResponse.json({
        ok: true,
        user_id: targetUserId,
        inactivity_timeout_minutes: nextUserMins,
      });
    }

    return NextResponse.json({ error: "Invalid scope." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update inactivity setting." },
      { status: 500 }
    );
  }
}
