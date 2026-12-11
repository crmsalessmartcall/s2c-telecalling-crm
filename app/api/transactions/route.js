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

const APPROVER_ROLES = new Set(["super_admin", "billing", "billing_admin"]);

const REQUEST_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "billing",
  "billing_admin",
]);

const KNOWN_TENANT_NAMES = {
  "1d6f9b9e-5a55-4352-a8c2-f5b51c74827e": "Simple2call",
};

function normalizeRole(role) {
  return String(role || "").trim().toLowerCase();
}

function isGlobalStaffProfile(profile) {
  const role = normalizeRole(profile?.role);
  if (role === "super_admin") return true;
  if (role === "billing" || role === "billing_admin") {
    return !profile?.tenant_id;
  }
  return false;
}

function hasApprovePaymentsPermission(profile) {
  const role = normalizeRole(profile?.role);
  if (role === "super_admin") return true;
  const perms = profile?.permissions;
  if (perms && typeof perms === "object" && "approve_payments" in perms) {
    return Boolean(perms.approve_payments);
  }
  if (Array.isArray(profile?.capabilities) && profile.capabilities.length > 0) {
    return profile.capabilities.includes("approve_payments");
  }
  return APPROVER_ROLES.has(role);
}

function canApproveTransaction(profile) {
  const role = normalizeRole(profile?.role);
  return (
    APPROVER_ROLES.has(role) &&
    isGlobalStaffProfile(profile) &&
    hasApprovePaymentsPermission(profile)
  );
}

function isValidTenantProofPath(proofPath, tenantId) {
  const cleanedPath = String(proofPath || "").trim();
  const cleanedTenant = String(tenantId || "").trim();
  if (!cleanedPath || !cleanedTenant) return false;
  if (cleanedPath.includes("..") || cleanedPath.startsWith("/")) return false;
  return cleanedPath.startsWith(`${cleanedTenant}/`);
}

function generateTrackingId() {
  const year = new Date().getFullYear();
  const suffix = `${String(Date.now()).slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;
  return `RCPT-${year}-${suffix}`;
}

function resolveTrackingId(tx) {
  return (
    tx?.metadata?.receipt_number ||
    tx?.metadata?.invoice_number ||
    tx?.gateway_order_id ||
    tx?.id ||
    ""
  );
}

function pickTenantNameFromRow(row) {
  if (!row || typeof row !== "object") return "";
  const candidate =
    row.tenant_name ||
    row.name ||
    row.company_name ||
    row.legal_name ||
    row.org_name ||
    row.title ||
    "";
  const cleaned = String(candidate || "").trim();
  return cleaned || "";
}

function fallbackTenantName(tenantId, email) {
  const idStr = String(tenantId || "").trim().toLowerCase();
  if (idStr && KNOWN_TENANT_NAMES[idStr]) {
    return KNOWN_TENANT_NAMES[idStr];
  }
  const emailStr = String(email || "").trim().toLowerCase();
  if (emailStr.endsWith("@simple2call.com")) {
    return "Simple2call";
  }
  return idStr ? `Tenant (${idStr.slice(0, 8)})` : "Unknown Tenant";
}

function formatApproverLabel(profile) {
  if (!profile) return "Approver";
  const name = profile.full_name || profile.user_id || profile.email || "Staff";
  const roleLabel =
    profile.role === "super_admin"
      ? "Super Admin"
      : profile.role === "billing" || profile.role === "billing_admin"
      ? "Billing"
      : profile.role || "Admin";
  const shortId = String(profile.id || "").slice(0, 8);
  return `${roleLabel} — ${name}${shortId ? ` (ID: ${shortId})` : ""}`;
}

const DURATION_TIERS = [1, 3, 6, 12];

const PRICING_MATRIX = [
  { minUsers: 1, maxUsers: 9, label: "1–9 Users", rates: { 1: 1000, 3: 900, 6: 800, 12: 700 } },
  { minUsers: 10, maxUsers: 49, label: "10–49 Users", rates: { 1: 950, 3: 850, 6: 750, 12: 650 } },
  { minUsers: 50, maxUsers: 99, label: "50–99 Users", rates: { 1: 900, 3: 800, 6: 700, 12: 600 } },
  { minUsers: 100, maxUsers: Infinity, label: "100+ Users", rates: { 1: 800, 3: 750, 6: 650, 12: 550 } },
];

function normalizePan(val) {
  const cleaned = String(val || "").trim().toUpperCase();
  return cleaned ? cleaned.slice(0, 15) : "";
}

function normalizeGstin(val) {
  const cleaned = String(val || "").trim().toUpperCase();
  return cleaned ? cleaned.slice(0, 20) : "";
}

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
  if (isGlobalStaffProfile(profile)) {
    return requestedTenantId || null;
  }
  return profile.tenant_id || null;
}

async function resolveTenantName(supabase, tenantId, creatorId) {
  if (tenantId) {
    const { data: tRow } = await supabase
      .from("tenants")
      .select("*")
      .eq("id", tenantId)
      .maybeSingle();
    const picked = pickTenantNameFromRow(tRow);
    if (picked) return picked;
  }

  let creatorEmail = "";
  if (creatorId) {
    const { data: pRow } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", creatorId)
      .maybeSingle();
    creatorEmail = pRow?.email || "";
    if (pRow?.tenant_id) {
      const { data: tRow2 } = await supabase
        .from("tenants")
        .select("*")
        .eq("id", pRow.tenant_id)
        .maybeSingle();
      const picked2 = pickTenantNameFromRow(tRow2);
      if (picked2) return picked2;
    }
  }

  return fallbackTenantName(tenantId, creatorEmail);
}

async function enrichTransactions(supabase, rows = []) {
  const tenantIds = [
    ...new Set((rows || []).map((r) => r.tenant_id).filter(Boolean)),
  ];
  const profileIds = [
    ...new Set(
      (rows || [])
        .flatMap((r) => [r.created_by, r.metadata?.approved_by])
        .filter(Boolean)
    ),
  ];

  const tenantMap = new Map();
  if (tenantIds.length > 0) {
    const { data: tRows } = await supabase
      .from("tenants")
      .select("*")
      .in("id", tenantIds);
    for (const t of tRows || []) {
      const picked = pickTenantNameFromRow(t);
      if (picked) {
        tenantMap.set(String(t.id), picked);
      }
    }
  }

  const profileMap = new Map();
  if (profileIds.length > 0) {
    const { data: pRows } = await supabase
      .from("profiles")
      .select("*")
      .in("id", profileIds);
    for (const p of pRows || []) {
      profileMap.set(String(p.id), p);
    }
  }

  const enriched = [];
  for (const tx of rows || []) {
    const effectiveTenantId = tx.tenant_id || "";
    const rawProofPath = tx?.proof_path || tx?.metadata?.proof_path || "";
    const proofPath =
      rawProofPath && isValidTenantProofPath(rawProofPath, effectiveTenantId)
        ? rawProofPath
        : "";
    const proofName =
      tx?.proof_name ||
      tx?.metadata?.proof_name ||
      (proofPath ? proofPath.split("/").pop() : "");
    const proofType = tx?.proof_type || tx?.metadata?.proof_type || "";

    let proofUrl = "";
    if (proofPath) {
      const { data: signed } = await supabase.storage
        .from("payment-proofs")
        .createSignedUrl(proofPath, 60 * 60 * 6);
      if (signed?.signedUrl) {
        proofUrl = signed.signedUrl;
      }
    }

    const creator = tx.created_by ? profileMap.get(String(tx.created_by)) : null;
    const approver = tx.metadata?.approved_by
      ? profileMap.get(String(tx.metadata.approved_by))
      : null;
    const resolvedTenantId = effectiveTenantId || creator?.tenant_id || "";
    const tenantName =
      (resolvedTenantId && tenantMap.get(String(resolvedTenantId))) ||
      tx?.metadata?.tenant_name ||
      fallbackTenantName(resolvedTenantId, creator?.email);
    const trackingId = resolveTrackingId(tx);
    const approvedByDisplay =
      tx?.metadata?.approved_by_display ||
      (approver ? formatApproverLabel(approver) : "") ||
      tx?.metadata?.approved_by_email ||
      "";

    enriched.push({
      ...tx,
      tracking_id: trackingId,
      receipt_number: trackingId,
      tenant_name: tenantName,
      approved_by_display: approvedByDisplay || null,
      proof_path: proofPath || null,
      proof_name: proofName || null,
      proof_type: proofType || null,
      proof_url: proofUrl || null,
      metadata: {
        ...(tx.metadata || {}),
        tracking_id: trackingId,
        receipt_number: trackingId,
        invoice_number: trackingId,
        tenant_name: tenantName,
        approved_by_display: approvedByDisplay || null,
        proof_path: proofPath || null,
        proof_name: proofName || null,
        proof_type: proofType || null,
        proof_url: proofUrl || null,
      },
    });
  }

  return enriched;
}

async function applySeatLicenseGrant(
  supabase,
  tenantId,
  seatsAdded,
  durationDays,
  reasonText,
  taxDetails = {},
  approverMeta = {}
) {
  const { data: tenant, error: tenantFetchErr } = await supabase
    .from("tenants")
    .select("*")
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

  const periodInsert = {
    tenant_id: tenantId,
    seat_count: Number(seatsAdded || 0),
    starts_at: now.toISOString(),
    ends_at: endsAt.toISOString(),
    reason: reasonText,
  };

  let { error: periodErr } = await supabase
    .from("license_periods")
    .insert({
      ...periodInsert,
      ...(approverMeta.approved_by_id
        ? { approved_by: approverMeta.approved_by_id }
        : {}),
      ...(approverMeta.approved_by_display
        ? { approved_by_display: approverMeta.approved_by_display }
        : {}),
    });

  if (periodErr && /column/i.test(periodErr.message || "")) {
    const fallbackRes = await supabase
      .from("license_periods")
      .insert(periodInsert);
    periodErr = fallbackRes.error;
  }

  if (periodErr) {
    return { error: periodErr.message };
  }

  const tenantUpdatePayload = {
    max_licenses: nextMax,
    license_type: "paid",
    status: "active",
  };
  if (taxDetails.pan_number) {
    tenantUpdatePayload.pan_number = taxDetails.pan_number;
  }
  if (taxDetails.gstin) {
    tenantUpdatePayload.gstin = taxDetails.gstin;
  }

  const { data: updatedTenant, error: tenantUpdErr } = await supabase
    .from("tenants")
    .update(tenantUpdatePayload)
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

    const callerRole = normalizeRole(caller.profile.role);
    if (!VIEW_ROLES.has(callerRole)) {
      return NextResponse.json(
        { error: "Not authorized to view transactions." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const isGlobal = isGlobalStaffProfile(caller.profile);
    const tenantId = resolveTenantId(
      caller.profile,
      searchParams.get("tenant_id")
    );

    let query = supabase
      .from("transactions")
      .select("*")
      .order("created_at", { ascending: false });

    if (tenantId) {
      query = query.eq("tenant_id", tenantId);
    } else if (!isGlobal) {
      return NextResponse.json(
        { error: "No tenant assigned to user." },
        { status: 400 }
      );
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const rowsEnriched = await enrichTransactions(supabase, data || []);
    const pendingCount = rowsEnriched.filter(
      (t) => t.status === "pending"
    ).length;

    return NextResponse.json({
      ok: true,
      pricing_matrix: PRICING_MATRIX,
      can_approve: canApproveTransaction(caller.profile),
      pending_count: pendingCount,
      transactions: rowsEnriched,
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

    const callerRole = normalizeRole(caller.profile.role);
    if (!REQUEST_ROLES.has(callerRole)) {
      return NextResponse.json(
        { error: "Not authorized to submit license payment requests." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const isGlobal = isGlobalStaffProfile(caller.profile);
    const tenantId = isGlobal
      ? body.tenant_id || caller.profile.tenant_id || null
      : caller.profile.tenant_id || null;

    if (!tenantId) {
      return NextResponse.json(
        { error: "tenant_id is required." },
        { status: 400 }
      );
    }

    if (!isGlobal && body.tenant_id && String(body.tenant_id) !== String(tenantId)) {
      return NextResponse.json(
        { error: "Forbidden: cannot submit payment requests for another tenant." },
        { status: 403 }
      );
    }

    const { data: tenantRow } = await supabase
      .from("tenants")
      .select("*")
      .eq("id", tenantId)
      .maybeSingle();

    const tenantName = await resolveTenantName(
      supabase,
      tenantId,
      caller.profile.id
    );

    const seatsAdded = Number(body.seats_added ?? body.users_count ?? 0);
    const months = Number(body.months ?? 0);
    const durationDays =
      months > 0 ? Math.round(months * 30) : Number(body.duration_days || 30);
    const effectiveMonths =
      months > 0 ? months : Math.max(1, Math.round(durationDays / 30));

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
    const rawProofPath = String(body.proof_path || "").trim();
    const proofName = String(body.proof_name || "").trim();
    const proofType = String(body.proof_type || "").trim();
    const panNumber =
      normalizePan(body.pan_number) || normalizePan(tenantRow?.pan_number);
    const gstin =
      normalizeGstin(body.gstin) || normalizeGstin(tenantRow?.gstin);

    if (!referenceNote) {
      return NextResponse.json(
        { error: "Please enter a UTR / NEFT / UPI reference number." },
        { status: 400 }
      );
    }

    if (rawProofPath && !isValidTenantProofPath(rawProofPath, tenantId)) {
      return NextResponse.json(
        { error: "Invalid payment proof path for this tenant." },
        { status: 400 }
      );
    }

    const { data: existingUtrTx } = await supabase
      .from("transactions")
      .select("id, status")
      .ilike("gateway_payment_id", referenceNote)
      .in("status", ["pending", "processing", "paid"])
      .limit(1)
      .maybeSingle();

    if (existingUtrTx) {
      return NextResponse.json(
        {
          error:
            "This UTR / payment reference number has already been submitted or processed.",
        },
        { status: 409 }
      );
    }

    const status = "pending";
    const planCode = `${seatsAdded}u_${effectiveMonths}m_${quote.rate_per_user_per_month_rupees}inr`;
    const trackingId = generateTrackingId();

    const metaPayload = {
      mode: "approval_required",
      tracking_id: trackingId,
      tenant_name: tenantName,
      pan_number: panNumber || null,
      gstin: gstin || null,
      payment_method: paymentMethod,
      reference_note: referenceNote,
      proof_path: rawProofPath || null,
      proof_name: proofName || null,
      proof_type: proofType || null,
      months: effectiveMonths,
      rate_per_user_per_month_rupees: quote.rate_per_user_per_month_rupees,
      slab_label: quote.slab_label,
      gst_applicable: false,
      gst_rate_percent: 18,
      gst_note:
        "GST is additional; currently GST is not collected so no GST invoice is issued. Standard receipt/invoice only; once GST starts, 18% GST will apply with a GST invoice.",
      invoice_number: trackingId,
      receipt_number: trackingId,
      requested_by_id: caller.profile.id || null,
      requested_by_email: caller.profile.email || null,
      requested_by_role: caller.profile.role || null,
    };

    const baseInsert = {
      tenant_id: tenantId,
      created_by: caller.profile.id,
      gateway: paymentMethod,
      gateway_order_id: trackingId,
      gateway_payment_id: referenceNote,
      plan_code: planCode,
      seats_added: seatsAdded,
      duration_days: durationDays,
      amount: quote.total_payable_paise,
      currency: "INR",
      status,
      paid_at: null,
      proof_path: rawProofPath || null,
      proof_name: proofName || null,
      proof_type: proofType || null,
      pan_number: panNumber || null,
      gstin: gstin || null,
      metadata: metaPayload,
    };

    const { data: createdTx, error: insErr } = await supabase
      .from("transactions")
      .insert(baseInsert)
      .select("*")
      .single();

    if (insErr) {
      return NextResponse.json({ error: insErr.message }, { status: 400 });
    }

    const [enrichedTx] = await enrichTransactions(supabase, [createdTx]);

    return NextResponse.json(
      {
        ok: true,
        transaction: enrichedTx,
        quote,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to submit payment request." },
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

    if (!canApproveTransaction(caller.profile)) {
      return NextResponse.json(
        {
          error:
            "Only authorized global billing staff or Super Admin with approval permission can approve or reject license payments.",
        },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const transactionId = body.transaction_id || body.id;
    const action = String(body.action || "").toLowerCase();

    if (!transactionId || !["approve", "reject"].includes(action)) {
      return NextResponse.json(
        {
          error:
            "transaction_id and valid action ('approve' or 'reject') are required.",
        },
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

    if (tx.status === "paid") {
      return NextResponse.json(
        { error: "This payment is already approved and seats are already added." },
        { status: 409 }
      );
    }

    if (tx.status === "processing") {
      return NextResponse.json(
        { error: "This payment approval is already in progress." },
        { status: 409 }
      );
    }

    const tenantName = await resolveTenantName(
      supabase,
      tx.tenant_id,
      tx.created_by
    );
    const trackingId = resolveTrackingId(tx) || generateTrackingId();
    const approverDisplay = formatApproverLabel(caller.profile);

    if (action === "reject") {
      const { data: rejectedTx, error: rejErr } = await supabase
        .from("transactions")
        .update({
          gateway_order_id: trackingId,
          status: "rejected",
          metadata: {
            ...(tx.metadata || {}),
            tracking_id: trackingId,
            receipt_number: trackingId,
            invoice_number: trackingId,
            tenant_name: tenantName,
            rejected_by: caller.profile.id,
            rejected_by_name: caller.profile.full_name || null,
            rejected_by_email: caller.profile.email || null,
            rejected_by_role: caller.profile.role || null,
            rejected_by_display: approverDisplay,
            rejected_at: new Date().toISOString(),
            rejection_reason:
              String(body.reason || "").trim() ||
              "Payment proof / UTR could not be verified",
          },
        })
        .eq("id", tx.id)
        .eq("status", "pending")
        .select("*")
        .maybeSingle();

      if (rejErr) {
        return NextResponse.json({ error: rejErr.message }, { status: 400 });
      }
      if (!rejectedTx) {
        return NextResponse.json(
          { error: "Transaction is no longer pending." },
          { status: 409 }
        );
      }

      const [enrichedRejected] = await enrichTransactions(supabase, [rejectedTx]);
      return NextResponse.json({
        ok: true,
        transaction: enrichedRejected,
      });
    }

    // 1. Atomically claim pending -> processing
    const { data: claimedTx, error: claimErr } = await supabase
      .from("transactions")
      .update({
        status: "processing",
        gateway_order_id: trackingId,
      })
      .eq("id", tx.id)
      .eq("status", "pending")
      .select("*")
      .maybeSingle();

    if (claimErr) {
      return NextResponse.json({ error: claimErr.message }, { status: 400 });
    }
    if (!claimedTx) {
      return NextResponse.json(
        { error: "Payment is already being processed or has already been handled." },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();
    const seatsAdded = Number(claimedTx.seats_added || 0);
    const durationDays = Number(claimedTx.duration_days || 30);
    const panNumber = normalizePan(
      claimedTx.pan_number || claimedTx.metadata?.pan_number
    );
    const gstin = normalizeGstin(
      claimedTx.gstin || claimedTx.metadata?.gstin
    );

    const reasonText = `Approved by ${approverDisplay} (${tenantName}) +${seatsAdded} seats, ${durationDays}d · Receipt: ${trackingId}`;

    // 2. Apply seat license grant; revert claimed row back to "pending" if grant fails
    const grant = await applySeatLicenseGrant(
      supabase,
      claimedTx.tenant_id,
      seatsAdded,
      durationDays,
      reasonText,
      { pan_number: panNumber, gstin },
      {
        approved_by_id: caller.profile.id,
        approved_by_display: approverDisplay,
      }
    );

    if (grant.error) {
      await supabase
        .from("transactions")
        .update({ status: "pending" })
        .eq("id", claimedTx.id)
        .eq("status", "processing");

      return NextResponse.json(
        { error: `Seat grant failed, transaction reverted to pending: ${grant.error}` },
        { status: 400 }
      );
    }

    // 3. Finalize processing -> paid
    const updatedMeta = {
      ...(claimedTx.metadata || {}),
      tracking_id: trackingId,
      tenant_name: tenantName,
      invoice_number: trackingId,
      receipt_number: trackingId,
      pan_number: panNumber || null,
      gstin: gstin || null,
      approved_by: caller.profile.id,
      approved_by_name: caller.profile.full_name || null,
      approved_by_user_id: caller.profile.user_id || null,
      approved_by_email: caller.profile.email || null,
      approved_by_role: caller.profile.role || null,
      approved_by_display: approverDisplay,
      approved_at: nowIso,
      gst_applicable: false,
      gst_rate_percent: 18,
    };

    const { data: approvedTx, error: appErr } = await supabase
      .from("transactions")
      .update({
        status: "paid",
        paid_at: nowIso,
        pan_number: panNumber || null,
        gstin: gstin || null,
        metadata: updatedMeta,
      })
      .eq("id", claimedTx.id)
      .eq("status", "processing")
      .select("*")
      .single();

    if (appErr) {
      return NextResponse.json({ error: appErr.message }, { status: 400 });
    }

    const [enrichedApproved] = await enrichTransactions(supabase, [approvedTx]);

    return NextResponse.json({
      ok: true,
      transaction: enrichedApproved,
      license_update: grant,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update transaction status." },
      { status: 500 }
    );
  }
}
