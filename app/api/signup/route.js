import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseConfig } from "@/lib/supabaseConfig";
import { getServiceSupabase } from "@/lib/supabaseServer";
import { isOfficialEmail } from "@/lib/hierarchy";

export const dynamic = "force-dynamic";

function clean(val) {
  return String(val || "").trim();
}

function getSupabaseUrl() {
  return clean(
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.SUPABASE_URL ||
      supabaseConfig?.url ||
      ""
  );
}

function getAnonOrPublishableKey() {
  return clean(
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      supabaseConfig?.publishableKey ||
      ""
  );
}

function getAnonSupabase() {
  const url = getSupabaseUrl();
  const key = getAnonOrPublishableKey();
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function isKeyError(message = "") {
  const lower = String(message || "").toLowerCase();
  return lower.includes("invalid api key") || lower.includes("jwt");
}

async function createUnconfirmedAuthUserViaAdmin(
  adminSupabase,
  { email, password, companyName, adminName, emailRedirectTo }
) {
  const { error: createErr } = await adminSupabase.auth.admin.createUser({
    email,
    password,
    email_confirm: false,
    user_metadata: {
      company_name: companyName,
      full_name: adminName,
      role: "tenant_admin",
      pending_tenant_provisioning: true,
    },
  });

  if (createErr && !/already/i.test(createErr.message || "")) {
    throw new Error(createErr.message);
  }

  if (adminSupabase?.auth?.admin?.generateLink) {
    const { error: linkErr } = await adminSupabase.auth.admin.generateLink({
      type: "signup",
      email,
      password,
      options: emailRedirectTo ? { redirectTo: emailRedirectTo } : undefined,
    });
    if (linkErr) {
      throw new Error(linkErr.message);
    }
  }
}

async function findAuthUserByEmail(supabase, email) {
  const normalized = clean(email).toLowerCase();
  let page = 1;
  const perPage = 200;
  while (page <= 10) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error) return null;
    const users = data?.users || [];
    const match = users.find(
      (u) => clean(u.email).toLowerCase() === normalized
    );
    if (match) return match;
    if (users.length < perPage) break;
    page += 1;
  }
  return null;
}

async function provisionVerifiedTenantAdmin(
  supabase,
  authUser,
  fallbackCompany,
  fallbackName
) {
  const email = clean(authUser.email).toLowerCase();
  const meta = authUser.user_metadata || {};
  const companyName = clean(
    fallbackCompany || meta.company_name || `${email.split("@")[0]} Workspace`
  );
  const adminName = clean(
    fallbackName || meta.full_name || email.split("@")[0]
  );

  const { data: existingProfile } = await supabase
    .from("profiles")
    .select("id, tenant_id, role")
    .eq("id", authUser.id)
    .maybeSingle();

  if (existingProfile?.tenant_id) {
    return {
      alreadyProvisioned: true,
      tenantId: existingProfile.tenant_id,
    };
  }

  const now = new Date();
  const trialEndsAt = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
  const trialSeats = 5;

  const { data: tenant, error: tenantErr } = await supabase
    .from("tenants")
    .insert({
      name: companyName,
      status: "active",
      license_type: "trial",
      max_licenses: trialSeats,
      trial_starts_at: now.toISOString(),
      trial_ends_at: trialEndsAt.toISOString(),
    })
    .select("*")
    .single();

  if (tenantErr || !tenant) {
    throw new Error(
      tenantErr?.message || "Failed to create tenant after verification."
    );
  }

  await supabase.from("license_periods").insert({
    tenant_id: tenant.id,
    seat_count: trialSeats,
    starts_at: now.toISOString(),
    ends_at: trialEndsAt.toISOString(),
    reason: "15-day free trial upon verified admin signup",
  });

  const userCode = email
    .split("@")[0]
    .replace(/[^a-zA-Z0-9_]/g, "_")
    .slice(0, 32);

  const { error: profErr } = await supabase.from("profiles").upsert(
    {
      id: authUser.id,
      user_id: userCode || `admin_${authUser.id.slice(0, 8)}`,
      full_name: adminName,
      email,
      role: "tenant_admin",
      tenant_id: tenant.id,
      status: "active",
      telephony_type: "mobile",
    },
    { onConflict: "id" }
  );

  if (profErr) {
    throw new Error(profErr.message || "Failed to create admin profile.");
  }

  return {
    alreadyProvisioned: false,
    tenantId: tenant.id,
    trialEndsAt: trialEndsAt.toISOString(),
  };
}

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    const { searchParams } = new URL(req.url);
    const email = clean(searchParams.get("email")).toLowerCase();

    if (!email) {
      return NextResponse.json(
        { error: "Email query parameter is required." },
        { status: 400 }
      );
    }

    const authUser = await findAuthUserByEmail(supabase, email);
    const verified = Boolean(
      authUser?.email_confirmed_at || authUser?.confirmed_at
    );

    const { data: profile } = authUser
      ? await supabase
          .from("profiles")
          .select("id, tenant_id, role")
          .eq("id", authUser.id)
          .maybeSingle()
      : { data: null };

    return NextResponse.json({
      ok: true,
      email,
      verified,
      tenant_created: Boolean(profile?.tenant_id),
      tenant_id: profile?.tenant_id || null,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to check verification status." },
      { status: 500 }
    );
  }
}

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    const body = await req.json().catch(() => ({}));

    if (body.action === "check_and_provision") {
      const targetEmail = clean(body.email).toLowerCase();
      if (!targetEmail) {
        return NextResponse.json(
          { error: "Email is required to verify signup status." },
          { status: 400 }
        );
      }

      const authUser = await findAuthUserByEmail(supabase, targetEmail);
      const isConfirmed = Boolean(
        authUser?.email_confirmed_at || authUser?.confirmed_at
      );

      if (!authUser || !isConfirmed) {
        return NextResponse.json(
          {
            ok: false,
            verified: false,
            tenant_created: false,
            error:
              "Email is not verified yet. Tenant workspace has NOT been created. Please click the verification link in your email first.",
          },
          { status: 400 }
        );
      }

      const provisioned = await provisionVerifiedTenantAdmin(
        supabase,
        authUser,
        body.company_name,
        body.admin_name
      );

      return NextResponse.json({
        ok: true,
        verified: true,
        tenant_created: true,
        already_provisioned: provisioned.alreadyProvisioned,
        tenant_id: provisioned.tenantId,
        message:
          "Email verified! Your tenant workspace, 15-day trial, and 5 seats are now active. You can sign in.",
      });
    }

    const companyName = clean(body.company_name || body.tenant_name || "");
    const adminName = clean(body.admin_name || body.full_name || "");
    const adminEmail = clean(body.admin_email || body.email || "").toLowerCase();
    const adminPassword = String(body.admin_password || body.password || "");
    const emailRedirectTo =
      typeof body.email_redirect_to === "string" && clean(body.email_redirect_to)
        ? clean(body.email_redirect_to)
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

    const anonSupabase = getAnonSupabase();
    let usedAdminFallback = false;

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
        if (isKeyError(signUpErr.message)) {
          await createUnconfirmedAuthUserViaAdmin(supabase, {
            email: adminEmail,
            password: adminPassword,
            companyName,
            adminName,
            emailRedirectTo,
          });
          usedAdminFallback = true;
        } else {
          return NextResponse.json({ error: signUpErr.message }, { status: 400 });
        }
      }
    } else {
      await createUnconfirmedAuthUserViaAdmin(supabase, {
        email: adminEmail,
        password: adminPassword,
        companyName,
        adminName,
        emailRedirectTo,
      });
      usedAdminFallback = true;
    }

    return NextResponse.json(
      {
        ok: true,
        requires_email_verification: true,
        tenant_created: false,
        used_admin_fallback: usedAdminFallback,
        pending_signup: {
          company_name: companyName,
          admin_name: adminName,
          admin_email: adminEmail,
          trial_seats: 5,
          trial_days: 15,
        },
        message: `Verification email sent to ${adminEmail}. Your tenant will only be created once your email is verified.`,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Signup failed." },
      { status: 500 }
    );
  }
}
