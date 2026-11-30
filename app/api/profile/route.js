import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import {
  isOfficialEmail,
  validateTelephonyAndPhone,
} from "@/lib/hierarchy";

export const dynamic = "force-dynamic";

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    const caller = await getCallerProfile(req, supabase);
    if (caller.error) {
      return NextResponse.json(
        { error: caller.error },
        { status: caller.status || 401 }
      );
    }

    return NextResponse.json({ ok: true, profile: caller.profile });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load profile." },
      { status: 500 }
    );
  }
}

export async function PATCH(req) {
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
    const targetId = caller.profile.id;

    const fullName =
      typeof body.full_name === "string"
        ? body.full_name.trim()
        : caller.profile.full_name;
    const nextEmail =
      typeof body.email === "string"
        ? body.email.trim().toLowerCase()
        : String(caller.profile.email || "").toLowerCase();
    const nextRole =
      caller.profile.role === "tenant_admin" && typeof body.role === "string"
        ? body.role.trim()
        : caller.profile.role;

    if (!fullName || !nextEmail) {
      return NextResponse.json(
        { error: "Full name and email are required." },
        { status: 400 }
      );
    }

    if (nextRole === "tenant_admin") {
      const emailCheck = isOfficialEmail(nextEmail);
      if (!emailCheck.valid) {
        return NextResponse.json({ error: emailCheck.reason }, { status: 400 });
      }
    }

    const telCheck = validateTelephonyAndPhone(
      body.telephony_type ?? caller.profile.telephony_type,
      body.phone_number !== undefined
        ? body.phone_number
        : caller.profile.phone_number
    );
    if (!telCheck.valid) {
      return NextResponse.json({ error: telCheck.error }, { status: 400 });
    }

    const newPassword =
      typeof body.password === "string" ? body.password : "";
    if (newPassword && newPassword.length < 6) {
      return NextResponse.json(
        { error: "New password must be at least 6 characters." },
        { status: 400 }
      );
    }

    // Use admin.updateUserById on the server (supabase.auth.updateUser fails with "Auth session missing!")
    const authUpdates = {};
    if (nextEmail && nextEmail !== String(caller.profile.email || "").toLowerCase()) {
      authUpdates.email = nextEmail;
      authUpdates.email_confirm = true;
    }
    if (newPassword) {
      authUpdates.password = newPassword;
    }
    if (fullName !== caller.profile.full_name) {
      authUpdates.user_metadata = { full_name: fullName };
    }

    if (Object.keys(authUpdates).length > 0) {
      const { error: authUpdErr } = await supabase.auth.admin.updateUserById(
        targetId,
        authUpdates
      );
      if (authUpdErr) {
        return NextResponse.json({ error: authUpdErr.message }, { status: 400 });
      }
    }

    const profileUpdates = {
      full_name: fullName,
      email: nextEmail,
      telephony_type: telCheck.telephony_type,
      phone_number: telCheck.phone_number,
    };

    if (caller.profile.role === "tenant_admin") {
      profileUpdates.role = nextRole;
      if ("reports_to" in body) {
        profileUpdates.reports_to =
          body.reports_to && String(body.reports_to) !== String(targetId)
            ? body.reports_to
            : null;
      }
    }

    const { data: updatedProfile, error: profErr } = await supabase
      .from("profiles")
      .update(profileUpdates)
      .eq("id", targetId)
      .select("*")
      .single();

    if (profErr) {
      return NextResponse.json({ error: profErr.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, profile: updatedProfile });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update profile." },
      { status: 500 }
    );
  }
}
