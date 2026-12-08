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

function escapeHtml(val) {
  return String(val || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getBrevoConfig() {
  const apiKey = clean(
    process.env.BREVO_API_KEY || process.env.SENDINBLUE_API_KEY || ""
  );
  const senderName = clean(
    process.env.BREVO_SENDER_NAME ||
      process.env.SMTP_FROM_NAME ||
      "S2C Telecalling CRM"
  );
  const senderEmail = clean(
    process.env.BREVO_SENDER_EMAIL ||
      process.env.SMTP_FROM ||
      process.env.SENDER_EMAIL ||
      ""
  );
  return { apiKey, senderName, senderEmail };
}

async function sendBrevoTransactionalEmail({
  toEmail,
  toName,
  subject,
  htmlContent,
  textContent,
}) {
  const { apiKey, senderName, senderEmail } = getBrevoConfig();

  if (!apiKey) {
    return {
      sent: false,
      provider: "brevo-api",
      reason: "BREVO_API_KEY is missing in Vercel environment variables.",
    };
  }
  if (!senderEmail) {
    return {
      sent: false,
      provider: "brevo-api",
      reason: "BREVO_SENDER_EMAIL is missing in Vercel environment variables.",
    };
  }

  try {
    const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: toEmail, name: toName || toEmail }],
        subject,
        htmlContent,
        textContent,
      }),
    });

    if (resp.ok) {
      return { sent: true, provider: "brevo-api" };
    }

    const errBody = await resp.text().catch(() => "");
    console.error("[signup] Brevo API error:", resp.status, errBody);
    return {
      sent: false,
      provider: "brevo-api",
      reason: errBody || `Brevo HTTP ${resp.status}`,
    };
  } catch (err) {
    console.error("[signup] Brevo fetch error:", err?.message || err);
    return {
      sent: false,
      provider: "brevo-api",
      reason: err?.message || "Brevo network error",
    };
  }
}

async function sendVerificationLinkEmail({
  toEmail,
  adminName,
  companyName,
  actionLink,
}) {
  const platformName = "S2C Telecalling CRM";
  const subject = `Confirm your email address — ${platformName}`;
  const htmlContent = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc; color: #0f172a;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
        <h2 style="margin: 0 0 12px; font-size: 20px; color: #1d4ed8;">Confirm Your Email Address</h2>
        <p style="margin: 0 0 14px; font-size: 14px; line-height: 1.6;">
          Hello <strong>${escapeHtml(adminName)}</strong>,
        </p>
        <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #334155;">
          Please confirm your email address to activate your 15-day free trial workspace for <strong>${escapeHtml(companyName)}</strong> on <strong>${escapeHtml(platformName)}</strong>.
        </p>
        <a href="${escapeHtml(actionLink)}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 20px; border-radius: 8px;">
          Verify Email Address
        </a>
        <p style="margin: 20px 0 0; font-size: 12px; color: #64748b; word-break: break-all;">
          If the button does not work, copy and paste this link into your browser:<br />
          ${escapeHtml(actionLink)}
        </p>
      </div>
    </div>
  `;
  const textContent = [
    `Hello ${adminName},`,
    ``,
    `Please confirm your email address to activate your 15-day free trial workspace (${companyName}) on ${platformName}:`,
    actionLink,
  ].join("\n");

  return sendBrevoTransactionalEmail({
    toEmail,
    toName: adminName,
    subject,
    htmlContent,
    textContent,
  });
}

async function sendWelcomeCredentialsEmail({
  toEmail,
  adminName,
  companyName,
  password,
  loginUrl,
}) {
  const platformName = "S2C Telecalling CRM";
  const safeLoginUrl =
    clean(loginUrl) || "https://s2c-telecalling-crm.vercel.app/";
  const safePassword = password || "(password set during signup)";
  const subject = `Login Details — ${platformName} (${companyName})`;

  const textBody = [
    `Login Details — ${platformName}`,
    ``,
    `Hello ${adminName},`,
    `Your email verification is completed and your workspace (${companyName}) is active (15-Day Free Trial, 5 Seats).`,
    `Please proceed with your user account setup using the credentials below:`,
    ``,
    `Login URL: ${safeLoginUrl}`,
    `Username: ${toEmail}`,
    `Password: ${safePassword}`,
    ``,
    `=== PLATFORM QUICK GUIDE (${platformName}) ===`,
    `1. Sign In & Profile: Open ${safeLoginUrl}, sign in with your Username and Password, and update your details anytime under Profile.`,
    `2. Create Users: Go to Account Setup to add team members and assign roles (Tenant Admin, Supervisor, Team Lead, Agent).`,
    `3. Payments, GST & KYC: Go to Account Setup -> Billing / Payments / KYC to add GSTIN, upload KYC documents, and submit payment proofs.`,
    `4. Campaigns & Team Members: Go to Campaigns to create a campaign and assign Supervisors, Team Leads, and Agents.`,
    `5. Add Data (Manual, CSV, API): Add leads manually in the UI, import via CSV column mapping, or push leads via the REST API endpoint.`,
    `6. Make Calls: Call leads via Prospect Browse (manual), Pending Calls (continuous filtered preview), or Dialer (progressive), then log dispositions and follow-ups.`,
    `7. Reports & Monitoring: Open Reports to monitor call volume, connection rates, talk time, dispositions, and team/campaign performance.`,
  ].join("\n");

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 680px; margin: 0 auto; background: #f8fafc; padding: 24px; color: #0f172a;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
        <div style="background: linear-gradient(135deg, #1d4ed8 0%, #2563eb 100%); padding: 24px; color: #ffffff;">
          <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; opacity: 0.9; font-weight: 700;">
            ${escapeHtml(platformName)}
          </div>
          <h1 style="margin: 6px 0 4px; font-size: 22px; font-weight: 700;">
            Login Details — ${escapeHtml(platformName)}
          </h1>
          <p style="margin: 0; font-size: 14px; opacity: 0.95;">
            Workspace: <strong>${escapeHtml(companyName)}</strong> • 15-Day Free Trial (5 Seats)
          </p>
        </div>

        <div style="padding: 24px;">
          <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.6;">
            Hello <strong>${escapeHtml(adminName)}</strong>,
          </p>
          <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #334155;">
            Thank you! Your email verification is completed and your workspace is ready. Please save this email so you can easily find your login details later and proceed with your user account setup.
          </p>

          <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 10px; padding: 16px 20px; margin-bottom: 24px;">
            <div style="font-size: 13px; font-weight: 700; color: #1e40af; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 10px;">
              Your Login Credentials
            </div>
            <table cellpadding="6" cellspacing="0" border="0" style="width: 100%; border-collapse: collapse; font-size: 14px;">
              <tr>
                <td style="width: 120px; color: #475569; font-weight: 600;">Login URL:</td>
                <td><a href="${escapeHtml(safeLoginUrl)}" style="color: #1d4ed8; font-weight: 700; text-decoration: none;">${escapeHtml(safeLoginUrl)}</a></td>
              </tr>
              <tr>
                <td style="color: #475569; font-weight: 600;">Username:</td>
                <td style="font-weight: 700; color: #0f172a;">${escapeHtml(toEmail)}</td>
              </tr>
              <tr>
                <td style="color: #475569; font-weight: 600;">Password:</td>
                <td style="font-weight: 700; color: #0f172a;">${escapeHtml(safePassword)}</td>
              </tr>
            </table>
            <div style="margin-top: 16px;">
              <a href="${escapeHtml(safeLoginUrl)}" style="display: inline-block; background: #16a34a; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 10px 18px; border-radius: 8px;">
                Sign In to ${escapeHtml(platformName)}
              </a>
            </div>
          </div>

          <h2 style="margin: 0 0 12px; font-size: 17px; color: #0f172a; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px;">
            Platform User Guide — Getting Started
          </h2>

          <div style="font-size: 14px; line-height: 1.65; color: #334155;">
            <p style="margin: 10px 0;">
              <strong>1. Sign In &amp; Edit Profile:</strong> Open the Login URL above, sign in with your Username and Password, and open <strong>Profile</strong> anytime to update your name, contact/telephony settings, or password.
            </p>
            <p style="margin: 10px 0;">
              <strong>2. Create Users:</strong> Go to <strong>Account Setup</strong> to create team accounts and assign roles (<strong>Tenant Admin</strong>, <strong>Supervisor</strong>, <strong>Team Lead</strong>, or <strong>Agent</strong>) within your seat limit.
            </p>
            <p style="margin: 10px 0;">
              <strong>3. Payments, GST Details &amp; KYC:</strong> In <strong>Account Setup</strong>, open the billing/compliance section to enter your <strong>GST</strong> details, upload <strong>KYC</strong> documents, and submit payment proofs for seat upgrades or renewals.
            </p>
            <p style="margin: 10px 0;">
              <strong>4. Create Campaigns &amp; Add Members:</strong> Go to <strong>Campaigns</strong> to create a campaign, configure dispositions/fields, and add <strong>Supervisors</strong>, <strong>Team Leads</strong>, and <strong>Agents</strong> to the campaign.
            </p>
            <p style="margin: 10px 0;">
              <strong>5. Add Lead Data (Manual, CSV &amp; API):</strong> Add prospects <strong>Manually</strong> one by one, import bulk records via <strong>CSV</strong> upload with column mapping, or send leads automatically via your <strong>API</strong> lead ingestion endpoint.
            </p>
            <p style="margin: 10px 0;">
              <strong>6. Make Calls (Prospect Browse, Pending Calls &amp; Dialer):</strong> Use <strong>Prospect Browse</strong> for manual calling, <strong>Pending Calls</strong> for continuous filtered preview calling, or <strong>Dialer</strong> for progressive dialing—then save dispositions, notes, and follow-ups.
            </p>
            <p style="margin: 10px 0;">
              <strong>7. Reports &amp; Monitoring:</strong> Open <strong>Reports</strong> to monitor live call counts, connected vs. non-connected calls, talk duration, lead status, dispositions, and agent/campaign performance.
            </p>
          </div>
        </div>

        <div style="background: #f1f5f9; padding: 14px 24px; font-size: 12px; color: #64748b; text-align: center;">
          Sent by ${escapeHtml(platformName)} • Keep your login credentials safe.
        </div>
      </div>
    </div>
  `;

  return sendBrevoTransactionalEmail({
    toEmail,
    toName: adminName,
    subject,
    htmlContent: htmlBody,
    textContent: textBody,
  });
}

async function createUnconfirmedAuthUserAndSendLink(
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

  const { data: linkData, error: linkErr } =
    await adminSupabase.auth.admin.generateLink({
      type: "signup",
      email,
      password,
      options: emailRedirectTo ? { redirectTo: emailRedirectTo } : undefined,
    });

  if (linkErr) {
    throw new Error(linkErr.message);
  }

  const actionLink = linkData?.properties?.action_link;
  if (actionLink) {
    const mailRes = await sendVerificationLinkEmail({
      toEmail: email,
      adminName,
      companyName,
      actionLink,
    });
    return { actionLink, mailRes };
  }

  return { actionLink: null, mailRes: { sent: false, reason: "Missing action_link" } };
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
    const emailResult = await sendWelcomeCredentialsEmail({
      toEmail: email,
      adminName,
      companyName,
      password: passwordToShare,
      loginUrl,
    });
    return {
      alreadyProvisioned: true,
      tenantId: existingProfile.tenant_id,
      companyName,
      adminName,
      email,
      password: passwordToShare,
      emailResult,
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
      console.warn("[signup] license_periods insert warning:", licErr.message);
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

    if (body.action === "resend_verification") {
      const targetEmail = clean(body.email).toLowerCase();
      if (!targetEmail) {
        return NextResponse.json(
          { error: "Email is required to resend verification." },
          { status: 400 }
        );
      }

      const authUser = await findAuthUserByEmail(supabase, targetEmail);
      const meta = authUser?.user_metadata || {};
      const companyName = clean(
        body.company_name || meta.company_name || `${targetEmail.split("@")[0]} Workspace`
      );
      const adminName = clean(
        body.admin_name || meta.full_name || targetEmail.split("@")[0]
      );
      const emailRedirectTo =
        typeof body.email_redirect_to === "string" && clean(body.email_redirect_to)
          ? clean(body.email_redirect_to)
          : undefined;

      const { data: linkData, error: linkErr } =
        await supabase.auth.admin.generateLink({
          type: "signup",
          email: targetEmail,
          password:
            clean(body.admin_password || meta.pending_password || "") ||
            undefined,
          options: emailRedirectTo ? { redirectTo: emailRedirectTo } : undefined,
        });

      const actionLink = linkData?.properties?.action_link;
      if (!linkErr && actionLink) {
        const mailRes = await sendVerificationLinkEmail({
          toEmail: targetEmail,
          adminName,
          companyName,
          actionLink,
        });
        if (!mailRes.sent) {
          return NextResponse.json(
            { error: mailRes.reason || "Failed to resend verification email." },
            { status: 500 }
          );
        }
        return NextResponse.json({
          ok: true,
          verification_email_status: mailRes,
        });
      }

      const anonSupabase = getAnonSupabase();
      if (anonSupabase) {
        const { error: resendErr } = await anonSupabase.auth.resend({
          type: "signup",
          email: targetEmail,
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
        if (resendErr) {
          return NextResponse.json({ error: resendErr.message }, { status: 400 });
        }
        return NextResponse.json({
          ok: true,
          verification_email_status: {
            sent: true,
            provider: "supabase-auth-resend",
          },
        });
      }

      return NextResponse.json(
        { error: linkErr?.message || "Failed to resend verification email." },
        { status: 400 }
      );
    }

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
        email_status: provisioned.emailResult || null,
        message:
          "Thank you! Your email verification is completed and your workspace is ready. Please proceed with your user account setup.",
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
    let verificationMailRes = { sent: false };

    const userMeta = {
      company_name: companyName,
      full_name: adminName,
      pending_password: adminPassword,
      role: "tenant_admin",
      pending_tenant_provisioning: true,
    };

    if (anonSupabase) {
      const { error: signUpErr } = await anonSupabase.auth.signUp({
        email: adminEmail,
        password: adminPassword,
        options: {
          ...(emailRedirectTo ? { emailRedirectTo } : {}),
          data: userMeta,
        },
      });

      if (!signUpErr) {
        verificationMailRes = { sent: true, provider: "supabase-auth" };
      } else if (/already registered/i.test(signUpErr.message || "")) {
        const { error: resendErr } = await anonSupabase.auth.resend({
          type: "signup",
          email: adminEmail,
          options: {
            ...(emailRedirectTo ? { emailRedirectTo } : {}),
            data: userMeta,
          },
        });
        if (resendErr) {
          return NextResponse.json({ error: resendErr.message }, { status: 400 });
        }
        verificationMailRes = { sent: true, provider: "supabase-auth-resend" };
      } else if (isKeyError(signUpErr.message)) {
        const fallback = await createUnconfirmedAuthUserAndSendLink(supabase, {
          email: adminEmail,
          password: adminPassword,
          companyName,
          adminName,
          emailRedirectTo,
        });
        usedAdminFallback = true;
        verificationMailRes = fallback.mailRes;
      } else {
        return NextResponse.json({ error: signUpErr.message }, { status: 400 });
      }
    } else {
      const fallback = await createUnconfirmedAuthUserAndSendLink(supabase, {
        email: adminEmail,
        password: adminPassword,
        companyName,
        adminName,
        emailRedirectTo,
      });
      usedAdminFallback = true;
      verificationMailRes = fallback.mailRes;
    }

    return NextResponse.json(
      {
        ok: true,
        requires_email_verification: true,
        tenant_created: false,
        used_admin_fallback: usedAdminFallback,
        verification_email_status: verificationMailRes,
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
    console.error("[signup] Unexpected POST error:", err?.message || err);
    return NextResponse.json(
      { error: err?.message || "Signup failed." },
      { status: 500 }
    );
  }
}
