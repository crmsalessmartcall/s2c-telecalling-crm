import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const VIEW_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "billing",
  "billing_admin",
]);

const APPROVER_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "billing",
  "billing_admin",
]);

const REQUEST_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "billing",
  "billing_admin",
]);

const DURATION_TIERS = [1, 3, 6, 12];

// Per-user monthly rates in INR by seat bracket and billing duration (months)
const PRICING_MATRIX = [
  { minUsers: 1, maxUsers: 9, label: "1–9 Users", rates: { 1: 1000, 3: 900, 6: 800, 12: 700 } },
  { minUsers: 10, maxUsers: 49, label: "10–49 Users", rates: { 1: 950, 3: 850, 6: 750, 12: 650 } },
  { minUsers: 50, maxUsers: 99, label: "50–99 Users", rates: { 1: 900, 3: 800, 6: 700, 12: 600 } },
  { minUsers: 100, maxUsers: Infinity, label: "100+ Users", rates: { 1: 800, 3: 750, 6: 650, 12: 550 } },
];

export function calculateLicenseQuote(seatsCount, monthsCount) {
  const seats = Math.max(1, Math.floor(Number(seatsCount || 1)));
  const months = Math.max(1, Math.floor(Number(monthsCount || 1)));

  const bracket =
    PRICING_MATRIX.find((b) => seats >= b.minUsers && seats <= b.maxUsers) ||
    PRICING_MATRIX[PRICING_MATRIX.length - 1];

  let ratePerUserPerMonth = bracket.rates[1];
  if (DURATION_TIERS.includes(months)) {
    ratePerUserPerMonth = bracket.rates[months];
  } else {
    // Interpolate smoothly across nearest slab if a custom month count is entered
    const lowerSlab =
      [...DURATION_TIERS].reverse().find((m) => m <= months) || 1;
    const upperSlab = DURATION_TIERS.find((m) => m >= months) || 12;
    if (lowerSlab === upperSlab) {
      ratePerUserPerMonth = bracket.rates[lowerSlab];
    } else {
      const ratio = (months - lowerSlab) / (upperSlab - lowerSlab);
      ratePerUserPerMonth = Math.round(
        bracket.rates[lowerSlab] +
          (bracket.rates[upperSlab] - bracket.rates[lowerSlab]) * ratio
      );
    }
  }

  const perUserTotalRupees = ratePerUserPerMonth * months;
  const subtotalRupees = perUserTotalRupees * seats;
  const durationDays = months * 30;

  return {
    seats,
    months,
    duration_days: durationDays,
    slab_label: bracket.label,
    rate_per_user_per_month_rupees: ratePerUserPerMonth,
    per_user_total_rupees: perUserTotalRupees,
    subtotal_rupees: subtotalRupees,
    subtotal_paise: Math.round(subtotalRupees * 100),
    gst_applicable: false,
    gst_rate_percent: 18,
    gst_amount_rupees: 0,
    total_payable_rupees: subtotalRupees,
    total_payable_paise: Math.round(subtotalRupees * 100),
  };
}

function resolveTenantId(profile, requestedTenantId) {
  if (profile.role === "super_admin" || profile.role === "billing" || profile.role === "billing_admin") {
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

    if (!VIEW_ROLES.has(caller.profile.role)) {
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
    } else if (
      caller.profile.role !== "super_admin" &&
      caller.profile.role !== "billing" &&
      caller.profile.role !== "billing_admin"
    ) {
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
      pricing_matrix: PRICING_MATRIX,
      can_approve: APPROVER_ROLES.has(caller.profile.role),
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

    if (!REQUEST_ROLES.has(caller.profile.role)) {
      return NextResponse.json(
        { error: "Not authorized to submit license requests." },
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

    const seatsAdded = Number(body.seats_added ?? body.users_count ?? 0);
    const months = Number(body.months ?? 0);
    const durationDays =
      months > 0 ? Math.round(months * 30) : Number(body.duration_days || 30);
    const effectiveMonths = months > 0 ? months : Math.max(1, Math.round(durationDays / 30));

    if (!Number.isInteger(seatsAdded) || seatsAdded <= 0 || seatsAdded > 5000) {
      return NextResponse.json(
        { error: "Users/seats count must be a whole number between 1 and 5000." },
        { status: 400 }
      );
    }

    if (!Number.isInteger(durationDays) || durationDays <= 0 || durationDays > 3650) {
      return NextResponse.json(
        { error: "Duration must be a valid positive period." },
        { status: 400 }
      );
    }

    const quote = calculateLicenseQuote(seatsAdded, effectiveMonths);
    const paymentMethod = String(
      body.payment_method || body.gateway || "bank_transfer"
    )
      .trim()
      .toLowerCase();
    const referenceNote = String(body.reference_note || body.utr || "").trim();

    if (!referenceNote) {
      return NextResponse.json(
        { error: "Please enter a UTR / payment reference number for validation." },
        { status: 400 }
      );
    }

    // Always submit as 'pending' so Tenant Admin / Approver validates before seats are granted
    const status = "pending";
    const planCode = `${seatsAdded}u_${effectiveMonths}m_${quote.rate_per_user_per_month_rupees}inr`;
    const orderId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const invoiceNumber = `INV-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;

    const metaPayload = {
      mode: "manual_approval_required",
      payment_method: paymentMethod,
      reference_note: referenceNote,
      months: effectiveMonths,
      rate_per_user_per_month_rupees: quote.rate_per_user_per_month_rupees,
      slab_label: quote.slab_label,
      gst_applicable: false,
      gst_rate_percent: 18,
      gst_note:
        "GST is additional; currently GST is not collected so no GST invoice is issued. Standard non-GST invoice only; once GST starts, 18% GST will apply with a GST invoice.",
      invoice_number: invoiceNumber,
      requested_by_email: caller.profile.email || null,
      requested_by_role: caller.profile.role || null,
    };

    const baseInsert = {
      tenant_id: tenantId,
      created_by: caller.profile.id,
      gateway: paymentMethod,
      gateway_order_id: orderId,
      gateway_payment_id: referenceNote,
      plan_code: planCode,
      seats_added: seatsAdded,
      duration_days: durationDays,
      amount: quote.total_payable_paise,
      currency: "INR",
      status,
      paid_at: null,
    };

    let txResult = await supabase
      .from("transactions")
      .insert({
        ...baseInsert,
        metadata: metaPayload,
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

    return NextResponse.json(
      {
        ok: true,
        transaction: txResult.data,
        quote,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to submit license request." },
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

    if (!APPROVER_ROLES.has(caller.profile.role)) {
      return NextResponse.json(
        { error: "Only Tenant Admin, Super Admin, or Billing can validate/approve payments." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const transactionId = body.transaction_id || body.id;
    const action = String(body.action || "").toLowerCase();

    if (!transactionId || !["approve", "reject"].includes(action)) {
      return NextResponse.json(
        { error: "transaction_id and valid action ('approve' or 'reject') are required." },
        { status: 400 }
      );
    }

    const { data: tx, error: txErr } = await supabase
      .from("transactions")
      .select("*")
      .eq("id", transactionId)
      .single();

    if (txErr || !tx) {
      return NextResponse.json(
        { error: txErr?.message || "Transaction not found." },
        { status: 404 }
      );
    }

    if (
      caller.profile.role === "tenant_admin" &&
      caller.profile.tenant_id &&
      String(tx.tenant_id) !== String(caller.profile.tenant_id)
    ) {
      return NextResponse.json(
        { error: "Cannot approve transactions outside your tenant." },
        { status: 403 }
      );
    }

    if (tx.status === "paid") {
      return NextResponse.json(
        { error: "This transaction is already approved and paid." },
        { status: 400 }
      );
    }

    if (action === "reject") {
      const { data: rejectedTx, error: rejErr } = await supabase
        .from("transactions")
        .update({
          status: "rejected",
          metadata: {
            ...(tx.metadata || {}),
            rejected_by: caller.profile.id,
            rejected_by_email: caller.profile.email || null,
            rejected_at: new Date().toISOString(),
            rejection_reason: String(body.reason || "").trim() || "Payment verification declined",
          },
        })
        .eq("id", tx.id)
        .select("*")
        .single();

      if (rejErr) {
        return NextResponse.json({ error: rejErr.message }, { status: 400 });
      }

      return NextResponse.json({
        ok: true,
        transaction: rejectedTx,
      });
    }

    const nowIso = new Date().toISOString();
    const seatsAdded = Number(tx.seats_added || 0);
    const durationDays = Number(tx.duration_days || 30);
    const invoiceNumber =
      tx.metadata?.invoice_number ||
      `INV-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;

    const updatedMeta = {
      ...(tx.metadata || {}),
      invoice_number: invoiceNumber,
      approved_by: caller.profile.id,
      approved_by_email: caller.profile.email || null,
      approved_by_role: caller.profile.role || null,
      approved_at: nowIso,
      gst_applicable: false,
      gst_rate_percent: 18,
    };

    let approvedRes = await supabase
      .from("transactions")
      .update({
        status: "paid",
        paid_at: nowIso,
        metadata: updatedMeta,
      })
      .eq("id", tx.id)
      .select("*")
      .single();

    if (
      approvedRes.error &&
      /column .*metadata/i.test(approvedRes.error.message || "")
    ) {
      approvedRes = await supabase
        .from("transactions")
        .update({
          status: "paid",
          paid_at: nowIso,
        })
        .eq("id", tx.id)
        .select("*")
        .single();
    }

    if (approvedRes.error) {
      return NextResponse.json(
        { error: approvedRes.error.message },
        { status: 400 }
      );
    }

    const reasonText = `Approved Payment (${tx.gateway || "manual"}) +${seatsAdded} seats, ${durationDays}d · Inv: ${invoiceNumber}`;
    const grant = await applySeatLicenseGrant(
      supabase,
      tx.tenant_id,
      seatsAdded,
      durationDays,
      reasonText
    );

    if (grant.error) {
      return NextResponse.json({ error: grant.error }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      transaction: approvedRes.data,
      license_update: grant,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update transaction status." },
      { status: 500 }
    );
  }
}
