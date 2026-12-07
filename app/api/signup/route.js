import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import * as supabaseServerModule from "@/lib/supabaseServer";
import { isOfficialEmail } from "@/lib/hierarchy";

export const dynamic = "force-dynamic";

function getSupabaseUrl() {
  return String(
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_PROJECT_URL ||
      ""
  ).trim();
}

function getAnonKey() {
  return String(
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      ""
  ).trim();
}

function getServiceKey() {
  return String(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SERVICE_KEY ||
      process.env.SUPABASE_SECRET_KEY ||
      ""
  ).trim();
}

function createServerClient(url, key) {
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function getAnonSupabase() {
  const url = getSupabaseUrl();
  const anonKey = getAnonKey();
  if (!url || !anonKey) return null;
  try {
    return createServerClient(url, anonKey);
  } catch {
    return null;
  }
}

function getAdminSupabase() {
  const url = getSupabaseUrl();
  const serviceKey = getServiceKey();
  if (url && serviceKey) {
    try {
      return createServerClient(url, serviceKey);
    } catch {
      // fall through to helper
    }
  }
  try {
    if (typeof supabaseServerModule.getServiceSupabase === "function") {
      return supabaseServerModule.getServiceSupabase();
    }
    if (typeof supabaseServerModule.getAdminSupabase === "function") {
      return supabaseServerModule.getAdminSupabase();
    }
  } catch {
    return null;
  }
  return null;
}

function formatSupabaseError(errMessage = "", context = "") {
  const raw = String(errMessage || "").trim();
  const lower = raw.toLowerCase();
  const hasUrl = Boolean(getSupabaseUrl());
  const hasAnon = Boolean(getAnonKey());
  const hasService = Boolean(getServiceKey());

  if (!hasUrl || (!hasAnon && !hasService)) {
    return `Missing Supabase environment variables on server (url=${hasUrl}, anon=${hasAnon}, service=${hasService}). Check Vercel Environment Variables and redeploy.`;
  }
  if (lower.includes("invalid api key") || lower.includes("jwt")) {
    return `Supabase rejected the API key${context ? ` during ${context}` : ""} (${raw}). Verify NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY belong to the same Supabase project and redeploy.`;
  }
  return raw || "Signup service error.";
}

async function findAuthUserByEmail(adminClient, email) {
  if (!adminClient?.auth?.admin?.listUsers) {
    throw new Error(
      formatSupabaseError(
        "Admin user lookup requires SUPABASE_SERVICE_ROLE_KEY.",
        "user lookup"
      )
    );
  }
  const normalized = String(email || "").trim().toLowerCase();
  let page = 1;
  const perPage = 200;

  while (page <= 10) {
    const { data, error } = await adminClient.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error) {
      throw new Error(formatSupabaseError(error.message, "listUsers"));
    }
    const users = data?.users || [];
    const match = users.find(
      (u) => String(u.email || "").trim().toLowerCase() === normalized
    );
    if (match) return match;
    if (users.length < perPage) break;
    page += 1;
  }
  return null;
}

async function provisionVerifiedTenantAdmin(
  adminClient,
  authUser,
  fallbackCompany,
  fallbackName
) {
  const email = String(authUser.email || "").trim().toLowerCase();
  const meta = authUser.user_metadata || {};
  const companyName = String(
    fallbackCompany || meta.company_name || `${email.split("@")[0]} Workspace`
  ).trim();
  const adminName = String(
    fallbackName || meta.full_name || email.split("@")[0]
  ).trim();

  const { data: existingProfile, error: existingErr } = await adminClient
    .from("profiles")
    .select("id, tenant_id, role")
    .eq("id", authUser.id)
    .maybeSingle();

  if (existingErr) {
    throw new Error(formatSupabaseError(existingErr.message, "profile lookup"));
  }

  if (existingProfile?.tenant_id) {
    return {
      alreadyProvisioned: true,
      tenantId: existingProfile.tenant_id,
    };
  }

  const now = new Date();
  const trialEndsAt = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
  const trialSeats = 5;

  const { data: tenant, error: tenantErr } = await adminClient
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
      formatSupabaseError(
        tenantErr?.message || "Failed to create tenant after verification.",
        "tenant insert"
      )
    );
  }

  await adminClient.from("license_periods").insert({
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

  const { error: profErr } = await adminClient.from("profiles").upsert(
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
    throw new Error(
      formatSupabaseError(profErr.message, "admin profile upsert")
    );
  }

  return {
    alreadyProvisioned: false,
    tenantId: tenant.id,
    trialEndsAt: trialEndsAt.toISOString(),
  };
}

export async function GET(req) {
  try {
    const adminClient = getAdminSupabase();
    if (!adminClient) {
      return NextResponse.json(
        {
          error: formatSupabaseError(
            "Missing Supabase service configuration.",
            "GET signup status"
          ),
        },
        { status: 500 }
      );
    }

    const { searchParams } = new URL(req.url);
    const email = String(searchParams.get("email") || "").trim().toLowerCase();
    if (!email) {
      return NextResponse.json(
        { error: "Email query parameter is required." },
        { status: 400 }
      );
    }

    const authUser = await findAuthUserByEmail(adminClient, email);
    const verified = Boolean(
      authUser?.email_confirmed_at || authUser?.confirmed_at
    );

    const { data: profile } = authUser
      ? await adminClient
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
      { error: formatSupabaseError(err?.message, "GET signup status") },
      { status: 500 }
    );
  }
}

export async function POST(req) {
  try {
    const adminClient = getAdminSupabase();
    const anonClient = getAnonSupabase();

    if (!getSupabaseUrl() || (!adminClient && !anonClient)) {
      return NextResponse.json(
        {
          error: formatSupabaseError(
            "Supabase environment variables are missing or invalid on the server.",
            "client initialization"
          ),
        },
        { status: 500 }
      );
    }

    const body = await req.json().catch(() => ({}));

    if (body.action === "check_and_provision") {
      const targetEmail = String(body.email || "").trim().toLowerCase();
      if (!targetEmail) {
        return NextResponse.json(
          { error: "Email is required to verify signup status." },
          { status: 400 }
        );
      }

      if (!adminClient) {
        return NextResponse.json(
          {
            error: formatSupabaseError(
              "SUPABASE_SERVICE_ROLE_KEY is required to verify email confirmation and provision the tenant.",
              "check_and_provision"
            ),
          },
          { status: 500 }
        );
      }

      const authUser = await findAuthUserByEmail(adminClient, targetEmail);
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
        adminClient,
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

    const companyName = String(
      body.company_name || body.tenant_name || ""
    ).trim();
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

    if (adminClient) {
      const { data: existingProfile, error: profLookupErr } = await adminClient
        .from("profiles")
        .select("id")
        .ilike("email", adminEmail)
        .maybeSingle();

      if (profLookupErr) {
        return NextResponse.json(
          {
            error: formatSupabaseError(
              profLookupErr.message,
              "existing profile check"
            ),
          },
          { status: 500 }
        );
      }

      if (existingProfile) {
        return NextResponse.json(
          { error: "An account with this email already exists." },
          { status: 409 }
        );
      }
    }

    if (anonClient) {
      const { error: signUpErr } = await anonClient.auth.signUp({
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
        return NextResponse.json(
          { error: formatSupabaseError(signUpErr.message, "auth.signUp") },
          { status: 400 }
        );
      }
    } else if (adminClient?.auth?.admin?.createUser) {
      const { error: createErr } = await adminClient.auth.admin.createUser({
        email: adminEmail,
        password: adminPassword,
        email_confirm: false,
        user_metadata: {
          company_name: companyName,
          full_name: adminName,
          role: "tenant_admin",
          pending_tenant_provisioning: true,
        },
      });
      if (createErr && !/already/i.test(createErr.message || "")) {
        return NextResponse.json(
          {
            error: formatSupabaseError(
              createErr.message,
              "admin.createUser"
            ),
          },
          { status: 400 }
        );
      }
      if (adminClient?.auth?.admin?.generateLink) {
        const { error: linkErr } = await adminClient.auth.admin.generateLink({
          type: "signup",
          email: adminEmail,
          password: adminPassword,
          options: emailRedirectTo ? { redirectTo: emailRedirectTo } : undefined,
        });
        if (linkErr) {
          return NextResponse.json(
            {
              error: formatSupabaseError(
                linkErr.message,
                "admin.generateLink"
              ),
            },
            { status: 400 }
          );
        }
      }
    } else {
      return NextResponse.json(
        {
          error: formatSupabaseError(
            "NEXT_PUBLIC_SUPABASE_ANON_KEY is missing for auth signup.",
            "auth signup"
          ),
        },
        { status: 500 }
      );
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
        message: `Verification email sent to ${adminEmail}. Your tenant will only be created once your email is verified.`,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: formatSupabaseError(err?.message || "Signup failed.", "POST /api/signup") },
      { status: 500 }
    );
  }
}
