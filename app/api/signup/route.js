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

function isMissingColumnError(message = "") {
  const lower = String(message || "").toLowerCase();
  return (
    lower.includes("schema cache") ||
    lower.includes("does not exist") ||
    lower.includes("column")
  );
}

async function sendViaBrevoSmtp({
  host,
  port,
  user,
  pass,
  fromEmail,
  fromName,
  toEmail,
  subject,
  text,
  html,
}) {
  try {
    const mod = await import("nodemailer");
    const nodemailer = mod?.default || mod;
    if (!nodemailer?.createTransport) return null;

    const transporter = nodemailer.createTransport({
      host,
      port: Number(port) || 587,
      secure: Number(port) === 465,
      auth: { user, pass },
    });

    await transporter.sendMail({
      from: `${fromName} <${fromEmail}>`,
      to: toEmail,
      subject,
      text,
      html,
    });
    return { sent: true, provider: "brevo-smtp" };
  } catch (err) {
    return {
      sent: false,
      provider: "brevo-smtp",
      reason: err?.message || "SMTP send failed",
    };
  }
}

async function sendWelcomeCredentialsEmail({
  toEmail,
  adminName,
  companyName,
  password,
  loginUrl,
}) {
  const safeLoginUrl =
    clean(loginUrl) || "https://s2c-telecalling-crm.vercel.app/";
  const subject = `Welcome to ${companyName} — Your Telecalling CRM Login Credentials`;
  const textBody = [
    `Hello ${adminName},`,
    ``,
    `Your email verification is complete and your 15-day free trial workspace (${companyName}) is ready.`,
    ``,
    `Login URL: ${safeLoginUrl}`,
    `Username: ${toEmail}`,
    `Password: ${password || "(set during signup)"}`,
    ``,
    `Please sign in using the link above.`,
  ].join("\n");

  const htmlBody = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #0f172a;">
      <h2>Welcome to S2C Telecalling CRM</h2>
      <p>Hello <strong>${adminName}</strong>,</p>
      <p>Your email verification is complete and your tenant workspace (<strong>${companyName}</strong>) is ready with a 15-day free trial (5 seats).</p>
      <table cellpadding="6" cellspacing="0" border="0" style="border-collapse: collapse; margin: 12px 0;">
        <tr><td><strong>Login URL:</strong></td><td><a href="${safeLoginUrl}">${safeLoginUrl}</a></td></tr>
        <tr><td><strong>Username:</strong></td><td>${toEmail}</td></tr>
        <tr><td><strong>Password:</strong></td><td>${password || "(set during signup)"}</td></tr>
      </table>
      <p>You can now sign in and start using your workspace.</p>
    </div>
  `;

  const senderName = clean(
    process.env.BREVO_SENDER_NAME ||
      process.env.SMTP_FROM_NAME ||
      "S2C Telecalling CRM"
  );
  const senderEmail = clean(
    process.env.BREVO_SENDER_EMAIL ||
      process.env.SMTP_FROM ||
      process.env.SENDER_EMAIL ||
      process.env.BREVO_SMTP_USER ||
      process.env.SMTP_USER ||
      "c5d815001@smtp-brevo.com"
  );

  // 1. Brevo HTTP API if API key is provided
  const brevoApiKey = clean(
    process.env.BREVO_API_KEY || process.env.SENDINBLUE_API_KEY || ""
  );
  if (brevoApiKey) {
    const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": brevoApiKey,
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: toEmail, name: adminName }],
        subject,
        htmlContent: htmlBody,
        textContent: textBody,
      }),
    });
    if (resp.ok) {
      return { sent: true, provider: "brevo-api" };
    }
  }

  // 2. Brevo SMTP via nodemailer if SMTP credentials are provided
  const smtpHost = clean(
    process.env.BREVO_SMTP_HOST || process.env.SMTP_HOST || "smtp-relay.brevo.com"
  );
  const smtpPort = clean(
    process.env.BREVO_SMTP_PORT || process.env.SMTP_PORT || "587"
  );
  const smtpUser = clean(
    process.env.BREVO_SMTP_USER ||
      process.env.SMTP_USER ||
      "c5d815001@smtp-brevo.com"
  );
  const smtpPass = clean(
    process.env.BREVO_SMTP_PASS ||
      process.env.BREVO_SMTP_KEY ||
      process.env.SMTP_PASS ||
      ""
  );

  if (smtpHost && smtpUser && smtpPass) {
    const smtpRes = await sendViaBrevoSmtp({
      host: smtpHost,
      port: smtpPort,
      user: smtpUser,
      pass: smtpPass,
      fromEmail: senderEmail,
      fromName: senderName,
      toEmail,
      subject,
      text: textBody,
      html: htmlBody,
    });
    if (smtpRes) return smtpRes;
  }

  return { sent: false, provider: "none" };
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
      pending_password: password,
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

async function insertTenantResilient(supabase, payloadWithTrialDates) {
  const firstTry = await supabase
    .from("tenants")
    .insert(payloadWithTrialDates)
    .select("*")
    .single();

  if (!firstTry.error && firstTry.data) {
    return firstTry.data;
  }

  if (isMissingColumnError(firstTry.error?.message)) {
    const fallbackPayload = {
      name: payloadWithTrialDates.name,
      status: payloadWithTrialDates.status,
      license_type: payloadWithTrialDates.license_type,
      max_licenses: payloadWithTrialDates.max_licenses,
    };
    const secondTry = await supabase
      .from("tenants")
      .insert(fallbackPayload)
      .select("*")
      .single();

    if (!secondTry.error && secondTry.data) {
      return secondTry.data;
    }
    throw new Error(
      secondTry.error?.message || "Failed to create tenant workspace."
    );
  }

  throw new Error(
    firstTry.error?.message || "Failed to create tenant after verification."
  );
}

async function upsertProfileResilient(supabase, profilePayload) {
  const firstTry = await supabase
    .from("profiles")
    .upsert(profilePayload, { onConflict: "id" });

  if (!firstTry.error) return;

  if (isMissingColumnError(firstTry.error?.message)) {
    const { status: _ignoredStatus, ...withoutStatus } = profilePayload;
    const secondTry = await supabase
      .from("profiles")
      .upsert(withoutStatus, { onConflict: "id" });
    if (!secondTry.error) return;

    const { is_active: _ignoredActive, ...minimalPayload } = withoutStatus;
    const thirdTry = await supabase
      .from("profiles")
      .upsert(minimalPayload, { onConflict: "id" });
    if (!thirdTry.error) return;

    throw new Error(
      thirdTry.error?.message || "Failed to create admin profile."
    );
  }

  throw new Error(firstTry.error?.message || "Failed to create admin profile.");
}

async function provisionVerifiedTenantAdmin(
  supabase,
  authUser,
  fallbackCompany,
  fallbackName,
  fallbackPassword = "",
  loginUrl = ""
) {
  const email = clean(authUser.email).toLowerCase();
  const meta = authUser.user_metadata || {};
  const companyName = clean(
    fallbackCompany || meta.company_name || `${email.split("@")[0]} Workspace`
  );
  const adminName = clean(
    fallbackName || meta.full_name || email.split("@")[0]
  );
  const passwordToShare = clean(
    fallbackPassword || meta.pending_password || ""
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
      companyName,
      adminName,
      email,
      password: passwordToShare,
      emailResult: { sent: false, skipped: true },
    };
  }

  const now = new Date();
  const trialEndsAt = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
  const trialSeats = 5;

  const tenant = await insertTenantResilient(supabase, {
    name: companyName,
    status: "active",
    license_type: "trial",
    max_licenses: trialSeats,
    trial_starts_at: now.toISOString(),
    trial_ends_at: trialEndsAt.toISOString(),
  });

  try {
    const { error: licErr } = await supabase.from("license_periods").insert({
      tenant_id: tenant.id,
      seat_count: trialSeats,
      starts_at: now.toISOString(),
      ends_at: trialEndsAt.toISOString(),
      reason: "15-day free trial upon verified admin signup",
    });
    if (licErr && !isMissingColumnError(licErr.message)) {
      console.warn("license_periods insert warning:", licErr.message);
    }
  } catch {
    // Ignore if license_periods table/columns are optional in this schema
  }

  const userCode = email
    .split("@")[0]
    .replace(/[^a-zA-Z0-9_]/g, "_")
    .slice(0, 32);

  await upsertProfileResilient(supabase, {
    id: authUser.id,
    user_id: userCode || `admin_${authUser.id.slice(0, 8)}`,
    full_name: adminName,
    email,
    role: "tenant_admin",
    tenant_id: tenant.id,
    is_active: true,
    telephony_type: "mobile",
  });

  if (meta.pending_password && supabase?.auth?.admin?.updateUserById) {
    try {
      await supabase.auth.admin.updateUserById(authUser.id, {
        user_metadata: {
          ...meta,
          pending_password: null,
          pending_tenant_provisioning: false,
        },
      });
    } catch {
      // Ignore metadata cleanup failure
    }
  }

  const emailResult = await sendWelcomeCredentialsEmail({
    toEmail: email,
    adminName,
    companyName,
    password: passwordToShare,
    loginUrl,
  });

  return {
    alreadyProvisioned: false,
    tenantId: tenant.id,
    trialEndsAt: trialEndsAt.toISOString(),
    companyName,
    adminName,
    email,
    password: passwordToShare,
    emailResult,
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

      const origin = new URL(req.url).origin;
      const loginUrl = clean(body.login_url) || `${origin}/`;

      const provisioned = await provisionVerifiedTenantAdmin(
        supabase,
        authUser,
        body.company_name,
        body.admin_name,
        body.admin_password,
        loginUrl
      );

      return NextResponse.json({
        ok: true,
        verified: true,
        tenant_created: true,
        already_provisioned: provisioned.alreadyProvisioned,
        tenant_id: provisioned.tenantId,
        login_url: loginUrl,
        username: provisioned.email,
        credentials_email_sent: Boolean(provisioned.emailResult?.sent),
        message:
          "Thank you! Your email verification is completed and your workspace is ready. You can now proceed to sign in.",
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
            pending_password: adminPassword,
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
