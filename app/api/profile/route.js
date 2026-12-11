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
    const lockedRole = String(caller.profile.role || "").trim().toLowerCase();

    const fullName =
      typeof body.full_name === "string"
        ? body.full_name.trim()
        : caller.profile.full_name;
    const currentEmail = String(caller.profile.email || "").trim().toLowerCase();
    const nextEmail =
      typeof body.email === "string" && body.email.trim()
        ? body.email.trim().toLowerCase()
        : currentEmail;

    if (!fullName || !nextEmail) {
      return NextResponse.json(
        { error: "Full name and email are required." },
        { status: 400 }
      );
    }

    if (lockedRole === "tenant_admin") {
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

    const authUpdates = {};
    if (nextEmail && nextEmail !== currentEmail) {
      authUpdates.email = nextEmail;
      authUpdates.email_confirm = false;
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

    if (lockedRole === "tenant_admin" && "reports_to" in body) {
      const requestedManagerId =
        body.reports_to && String(body.reports_to) !== String(targetId)
          ? String(body.reports_to).trim()
          : null;

      if (!requestedManagerId) {
        profileUpdates.reports_to = null;
      } else {
        const { data: managerRow, error: mgrErr } = await supabase
          .from("profiles")
          .select("id, tenant_id")
          .eq("id", requestedManagerId)
          .maybeSingle();

        if (mgrErr) {
          return NextResponse.json({ error: mgrErr.message }, { status: 400 });
        }
        if (
          !managerRow ||
          String(managerRow.tenant_id || "") !== String(caller.profile.tenant_id || "")
        ) {
          return NextResponse.json(
            { error: "Assigned manager must belong to your tenant." },
            { status: 403 }
          );
        }
        profileUpdates.reports_to = managerRow.id;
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
