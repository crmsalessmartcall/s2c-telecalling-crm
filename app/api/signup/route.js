import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabaseServer";
import { isOfficialEmail } from "@/lib/hierarchy";

export const dynamic = "force-dynamic";

const TRIAL_SEATS = 5;
const TRIAL_DAYS = 15;

function buildCandidateUserId(adminName, companyName) {
  const baseRaw = `${adminName || ""}_${companyName || ""}`
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const padded = (baseRaw || "tenant_admin").padEnd(5, "_");
  return padded.slice(0, 16);
}

async function resolveUniqueAdminUserId(supabase, adminName, companyName) {
  const base = buildCandidateUserId(adminName, companyName);
  const { data: similar } = await supabase
    .from("profiles")
    .select("user_id")
    .ilike("user_id", `${base}%`);

  const taken = new Set(
    (similar || []).map((r) => String(r.user_id || "").trim().toLowerCase())
  );

  if (!taken.has(base) && base.length >= 4) return base;

  for (let i = 1; i <= 9999; i += 1) {
    const suffix = `_${i}`;
    const candidate = `${base.slice(0, 20 - suffix.length)}${suffix}`;
    if (!taken.has(candidate) && candidate.length >= 4) {
      return candidate;
    }
  }
  return `admin_${Date.now().toString().slice(-8)}`;
}

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    const body = await req.json().catch(() => ({}));

    const companyName = String(body.company_name || body.tenant_name || "").trim();
    const adminName = String(body.admin_name || body.full_name || "").trim();
    const adminEmail = String(body.admin_email || body.email || "").trim().toLowerCase();
    const adminPassword = String(body.admin_password || body.password || "");

    if (!companyName || !adminName || !adminEmail || !adminPassword) {
      return NextResponse.json(
        { error: "Company name, admin name, official email, and password are required." },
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

    const adminUserId = await resolveUniqueAdminUserId(supabase, adminName, companyName);

    const startsAt = new Date();
    const endsAt = new Date(startsAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);

    const { data: tenant, error: tenantErr } = await supabase
      .from("tenants")
      .insert({
        name: companyName,
        max_licenses: TRIAL_SEATS,
        license_type: "trial",
        trial_ends_at: endsAt.toISOString(),
        telephony_config: {},
        status: "active",
      })
      .select()
      .single();

    if (tenantErr) {
      return NextResponse.json({ error: tenantErr.message }, { status: 400 });
    }

    await supabase.from("license_periods").insert({
      tenant_id: tenant.id,
      seat_count: TRIAL_SEATS,
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      reason: `15-day free trial (${TRIAL_SEATS} seats)`,
    });

    const { data: authData, error: authErr } = await supabase.auth.admin.createUser({
      email: adminEmail,
      password: adminPassword,
      email_confirm: false,
      user_metadata: {
        full_name: adminName,
        role: "tenant_admin",
        tenant_id: tenant.id,
      },
    });

    if (authErr) {
      await supabase.from("license_periods").delete().eq("tenant_id", tenant.id);
      await supabase.from("tenants").delete().eq("id", tenant.id);
      return NextResponse.json({ error: authErr.message }, { status: 400 });
    }

    const { data: profile, error: profErr } = await supabase
      .from("profiles")
      .insert({
        id: authData.user.id,
        tenant_id: tenant.id,
        user_id: adminUserId,
        full_name: adminName,
        email: adminEmail,
        role: "tenant_admin",
        telephony_type: "mobile",
        phone_number: null,
        is_active: false,
      })
      .select()
      .single();

    if (profErr) {
      await supabase.auth.admin.deleteUser(authData.user.id).catch(() => {});
      await supabase.from("license_periods").delete().eq("tenant_id", tenant.id);
      await supabase.from("tenants").delete().eq("id", tenant.id);
      return NextResponse.json({ error: profErr.message }, { status: 400 });
    }

    return NextResponse.json(
      {
        ok: true,
        requires_email_verification: true,
        tenant: {
          id: tenant.id,
          name: tenant.name,
          max_licenses: TRIAL_SEATS,
          license_type: "trial",
          trial_days: TRIAL_DAYS,
          trial_ends_at: endsAt.toISOString(),
        },
        admin: {
          id: profile.id,
          user_id: profile.user_id,
          email: profile.email,
          full_name: profile.full_name,
          is_active: profile.is_active,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to register tenant." },
      { status: 500 }
    );
  }
}
