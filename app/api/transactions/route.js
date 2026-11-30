import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const BILLING_ROLES = new Set(["super_admin", "tenant_admin", "admin"]);

const PLAN_CATALOG = {
  seat_pack_5_30d: {
    code: "seat_pack_5_30d",
    label: "+5 Seats (30 Days)",
    seats_added: 5,
    duration_days: 30,
    amount: 249900, // ₹2,499.00 in paise
    currency: "INR",
  },
  seat_pack_10_30d: {
    code: "seat_pack_10_30d",
    label: "+10 Seats (30 Days)",
    seats_added: 10,
    duration_days: 30,
    amount: 449900, // ₹4,499.00 in paise
    currency: "INR",
  },
  seat_pack_25_365d: {
    code: "seat_pack_25_365d",
    label: "+25 Seats (365 Days)",
    seats_added: 25,
    duration_days: 365,
    amount: 9999900, // ₹99,999.00 in paise
    currency: "INR",
  },
};

function resolveTenantId(profile, requestedTenantId) {
  if (profile.role === "super_admin") {
    return requestedTenantId || profile.tenant_id || null;
  }
  return profile.tenant_id || null;
}

async function applySeatLicenseGrant(
  supabase,
  tenantId,
  seatsAdded,
  durationDays,
  reasonText
) {
  const { data: tenant, error: tenantFetchErr } = await supabase
    .from("tenants")
    .select("id, max_licenses, license_type, status")
    .eq("id", tenantId)
    .single();

  if (tenantFetchErr || !tenant) {
    return {
      error: tenantFetchErr?.message || "Tenant not found for seat allocation.",
    };
  }

  const currentMax = Number(tenant.max_licenses || 0);
  const nextMax = currentMax + Number(seatsAdded || 0);

  const now = new Date();
  const endsAt = new Date(
    now.getTime() + Number(durationDays || 30) * 24 * 60 * 60 * 1000
  );

  const { error: periodErr } = await supabase.from("license_periods").insert({
    tenant_id: tenantId,
    seat_count: Number(seatsAdded || 0),
    starts_at: now.toISOString(),
    ends_at: endsAt.toISOString(),
    reason: reasonText,
  });

  if (periodErr) {
    return { error: periodErr.message };
  }

  const { data: updatedTenant, error: tenantUpdErr } = await supabase
    .from("tenants")
    .update({
      max_licenses: nextMax,
      license_type: "paid",
      status: "active",
    })
    .eq("id", tenantId)
    .select("*")
    .single();

  if (tenantUpdErr) {
    return { error: tenantUpdErr.message };
  }

  return {
    tenant: updatedTenant,
    previous_max_licenses: currentMax,
    new_max_licenses: nextMax,
  };
}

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

    if (!BILLING_ROLES.has(caller.profile.role)) {
      return NextResponse.json(
        { error: "Not authorized to view transactions." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const tenantId = resolveTenantId(caller.profile, searchParams.get("tenant_id"));

    let query = supabase
      .from("transactions")
      .select("*")
      .order("created_at", { ascending: false });

    if (tenantId) {
      query = query.eq("tenant_id", tenantId);
    } else if (caller.profile.role !== "super_admin") {
      return NextResponse.json(
        { error: "No tenant assigned to user." },
        { status: 400 }
      );
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      plans: Object.values(PLAN_CATALOG),
      transactions: data || [],
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load transactions." },
      { status: 500 }
    );
  }
}

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    const caller = await getCallerProfile(req, supabase);
    if (caller.error) {
      return NextResponse.json(
        { error: caller.error },
        { status: caller.status || 401 }
      );
    }

    if (!BILLING_ROLES.has(caller.profile.role)) {
      return NextResponse.json(
        { error: "Only Tenant Admin can record manual seat transactions." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const tenantId = resolveTenantId(caller.profile, body.tenant_id);
    if (!tenantId) {
      return NextResponse.json(
        { error: "tenant_id is required." },
        { status: 400 }
      );
    }

    const catalogPlan = PLAN_CATALOG[body.plan_code] || null;
    const isCustom = !catalogPlan || body.plan_code === "custom_pack";

    const seatsAdded = isCustom
      ? Number(body.seats_added || 0)
      : Number(catalogPlan.seats_added);
    const durationDays = isCustom
      ? Number(body.duration_days || 30)
      : Number(catalogPlan.duration_days);

    if (!Number.isInteger(seatsAdded) || seatsAdded <= 0 || seatsAdded > 5000) {
      return NextResponse.json(
        { error: "Seats to add must be a whole number between 1 and 5000." },
        { status: 400 }
      );
    }

    if (
      !Number.isInteger(durationDays) ||
      durationDays <= 0 ||
      durationDays > 3650
    ) {
      return NextResponse.json(
        { error: "Duration days must be a whole number between 1 and 3650." },
        { status: 400 }
      );
    }

    const rawAmount =
      body.amount_paise !== undefined
        ? Number(body.amount_paise)
        : body.amount_rupees !== undefined && body.amount_rupees !== ""
        ? Math.round(Number(body.amount_rupees) * 100)
        : catalogPlan
        ? catalogPlan.amount
        : seatsAdded * 50000;

    const amount =
      Number.isFinite(rawAmount) && rawAmount >= 0 ? Math.round(rawAmount) : 0;
    const currency = String(
      body.currency || catalogPlan?.currency || "INR"
    ).toUpperCase();
    const paymentMethod = String(
      body.payment_method || body.gateway || "bank_transfer"
    )
      .trim()
      .toLowerCase();
    const referenceNote = String(body.reference_note || body.utr || "").trim();
    const status = body.status === "pending" ? "pending" : "paid";
    const planCode = isCustom
      ? `custom_${seatsAdded}s_${durationDays}d`
      : catalogPlan.code;

    const orderId = `manual_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 7)}`;
    const nowIso = new Date().toISOString();

    const baseInsert = {
      tenant_id: tenantId,
      created_by: caller.profile.id,
      gateway: paymentMethod,
      gateway_order_id: orderId,
      gateway_payment_id:
        status === "paid" ? referenceNote || `ref_${Date.now()}` : null,
      plan_code: planCode,
      seats_added: seatsAdded,
      duration_days: durationDays,
      amount,
      currency,
      status,
      paid_at: status === "paid" ? nowIso : null,
    };

    let txResult = await supabase
      .from("transactions")
      .insert({
        ...baseInsert,
        metadata: {
          mode: "manual_offline",
          payment_method: paymentMethod,
          reference_note: referenceNote || null,
          recorded_by_email: caller.profile.email || null,
        },
      })
      .select("*")
      .single();

    if (
      txResult.error &&
      /column .*metadata/i.test(txResult.error.message || "")
    ) {
      txResult = await supabase
        .from("transactions")
        .insert(baseInsert)
        .select("*")
        .single();
    }

    if (txResult.error) {
      return NextResponse.json(
        { error: txResult.error.message },
        { status: 400 }
      );
    }

    let licenseUpdate = null;
    if (status === "paid") {
      const reasonText = `Manual ${paymentMethod} (+${seatsAdded} seats, ${durationDays}d)${
        referenceNote ? ` · Ref: ${referenceNote}` : ""
      }`;
      const grant = await applySeatLicenseGrant(
        supabase,
        tenantId,
        seatsAdded,
        durationDays,
        reasonText
      );
      if (grant.error) {
        return NextResponse.json({ error: grant.error }, { status: 400 });
      }
      licenseUpdate = grant;
    }

    return NextResponse.json(
      {
        ok: true,
        transaction: txResult.data,
        license_update: licenseUpdate,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to record manual transaction." },
      { status: 500 }
    );
  }
}
