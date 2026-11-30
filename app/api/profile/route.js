import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import {
  isOfficialEmail,
  normalizeTelephonyType,
  validateTelephonyAndPhone,
  validateReportingTarget,
} from "@/lib/hierarchy";

export const dynamic = "force-dynamic";

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    const caller = await getCallerProfile(req, supabase);
    if (caller.error) {
      return NextResponse.json({ error: caller.error }, { status: caller.status });
    }

    const { data: prof, error } = await supabase
      .from("profiles")
      .select(
        "id, tenant_id, user_id, full_name, email, role, reports_to, telephony_type, phone_number, is_active"
      )
      .eq("id", caller.profile.id)
      .maybeSingle();

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({
      profile: {
        ...prof,
        telephony_type: normalizeTelephonyType(prof?.telephony_type),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(req) {
  try {
    const supabase = getServiceSupabase();
    const caller = await getCallerProfile(req, supabase);
    if (caller.error) {
      return NextResponse.json({ error: caller.error }, { status: caller.status });
    }

    const body = await req.json().catch(() => ({}));
    const current = caller.profile;
    const isAdmin = current.role === "tenant_admin";

    const updates = {};

    if (typeof body.full_name === "string" && body.full_name.trim()) {
      updates.full_name = body.full_name.trim();
    }

    if (typeof body.email === "string" && body.email.trim()) {
      const cleanEmail = body.email.trim().toLowerCase();
      if (current.role === "tenant_admin") {
        const officialCheck = isOfficialEmail(cleanEmail);
        if (!officialCheck.valid) {
          return NextResponse.json({ error: officialCheck.reason }, { status: 400 });
        }
      }
      if (cleanEmail !== String(current.email || "").toLowerCase()) {
        const { error: authErr } = await supabase.auth.admin.updateUserById(current.id, {
          email: cleanEmail,
          email_confirm: true,
        });
        if (authErr) {
          return NextResponse.json({ error: authErr.message }, { status: 400 });
        }
      }
      updates.email = cleanEmail;
    }

    if ("telephony_type" in body || "phone_number" in body) {
      const nextTelType =
        "telephony_type" in body ? body.telephony_type : current.telephony_type;
      const nextPhone =
        "phone_number" in body ? body.phone_number : current.phone_number;
      const telCheck = validateTelephonyAndPhone(nextTelType, nextPhone);
      if (!telCheck.valid) {
        return NextResponse.json({ error: telCheck.error }, { status: 400 });
      }
      updates.telephony_type = telCheck.telephony_type;
      updates.phone_number = telCheck.phone_number;
    }

    // Only tenant_admin can change role or reports_to
    if (isAdmin) {
      if (typeof body.role === "string" && body.role.trim()) {
        if (!["tenant_admin", "supervisor", "team_leader", "agent"].includes(body.role.trim())) {
          return NextResponse.json({ error: "Invalid role." }, { status: 400 });
        }
        updates.role = body.role.trim();
      }
      if ("reports_to" in body && current.tenant_id) {
        const { data: tenantProfiles } = await supabase
          .from("profiles")
          .select("id, role")
          .eq("tenant_id", current.tenant_id);
        const profilesById = new Map((tenantProfiles || []).map((p) => [String(p.id), p]));
        const mgrCheck = validateReportingTarget(
          updates.role || current.role,
          body.reports_to || null,
          profilesById,
          current.id
        );
        if (!mgrCheck.valid) {
          return NextResponse.json({ error: mgrCheck.error }, { status: 400 });
        }
        updates.reports_to = mgrCheck.reports_to;
      }
    }

    let passwordUpdated = false;
    if (typeof body.password === "string" && body.password.length > 0) {
      if (body.password.length < 6) {
        return NextResponse.json(
          { error: "Password must be at least 6 characters." },
          { status: 400 }
        );
      }
      const { error: pwErr } = await supabase.auth.admin.updateUserById(current.id, {
        password: body.password,
      });
      if (pwErr) {
        return NextResponse.json({ error: pwErr.message }, { status: 400 });
      }
      passwordUpdated = true;
    }

    if (Object.keys(updates).length === 0 && !passwordUpdated) {
      return NextResponse.json({ error: "No changes provided." }, { status: 400 });
    }

    let finalProfile = current;
    if (Object.keys(updates).length > 0) {
      const { data: saved, error: updErr } = await supabase
        .from("profiles")
        .update(updates)
        .eq("id", current.id)
        .select()
        .single();
      if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 });
      finalProfile = saved;
    }

    return NextResponse.json({
      ok: true,
      password_updated: passwordUpdated,
      profile: {
        ...finalProfile,
        telephony_type: normalizeTelephonyType(finalProfile.telephony_type),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
