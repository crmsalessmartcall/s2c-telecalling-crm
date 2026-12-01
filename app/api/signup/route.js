import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabaseServer";
import { isOfficialEmail } from "@/lib/hierarchy";

export const dynamic = "force-dynamic";

function getAnonSupabase() {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || !anonKey) {
    return null;
  }
  return createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    const body = await req.json().catch(() => ({}));

    const companyName = String(body.company_name || body.tenant_name || "").trim();
    const adminName = String(body.admin_name || body.full_name || "").trim();
    const adminEmail = String(body.admin_email || body.email || "")
      .trim()
      .toLowerCase();
    const adminPassword = String(body.admin_password || body.password || "");
    const emailRedirectTo =
      typeof body.email_redirect_to === "string" && body.email_redirect_to.trim()
        ? body.email_redirect_to.trim()
        : undefined;

    if (!companyName || !adminName || !adminEmail || !adminPassword) {
      return NextResponse.json(
        {
          error:
            "Company name, admin name, official email, and password are required.",
        },
        { status: 400 }
      );
    }

    if (adminPassword.length < 6) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters." },
        { status: 400 }
      );
    }

    const emailCheck = isOfficialEmail(adminEmail);
    if (!emailCheck.valid) {
      return NextResponse.json({ error: emailCheck.reason }, { status: 400 });
    }

    // Check existing profile before sending verification so duplicate signups are rejected early
    const { data: existingProfile } = await supabase
      .from("profiles")
      .select("id")
      .ilike("email", adminEmail)
      .maybeSingle();

    if (existingProfile) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }

    // Do NOT create tenant, license_periods, or profile yet.
    // Send verification email with pending signup metadata so provisioning only runs
    // after the email address is verified.
    const anonSupabase = getAnonSupabase();
    if (anonSupabase) {
      const { error: signUpErr } = await anonSupabase.auth.signUp({
        email: adminEmail,
        password: adminPassword,
        options: {
          ...(emailRedirectTo ? { emailRedirectTo } : {}),
          data: {
            company_name: companyName,
            full_name: adminName,
            role: "tenant_admin",
            pending_tenant_provisioning: true,
          },
        },
      });

      if (signUpErr && !/already registered/i.test(signUpErr.message || "")) {
        return NextResponse.json({ error: signUpErr.message }, { status: 400 });
      }
    } else {
      const { error: inviteErr } = await supabase.auth.admin.generateLink({
        type: "signup",
        email: adminEmail,
        password: adminPassword,
        options: emailRedirectTo ? { redirectTo: emailRedirectTo } : undefined,
      });
      if (inviteErr) {
        return NextResponse.json({ error: inviteErr.message }, { status: 400 });
      }
    }

    return NextResponse.json(
      {
        ok: true,
        requires_email_verification: true,
        tenant_created: false,
        pending_signup: {
          company_name: companyName,
          admin_name: adminName,
          admin_email: adminEmail,
          trial_seats: 5,
          trial_days: 15,
        },
        message: `Verification email sent to ${adminEmail}. No tenant or workspace is created until your email is verified.`,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to send verification email." },
      { status: 500 }
    );
  }
}
