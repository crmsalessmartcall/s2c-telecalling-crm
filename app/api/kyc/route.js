import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const ALLOWED_ADMIN_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "billing",
  "billing_admin",
]);

const APPROVER_ROLES = new Set(["super_admin", "billing", "billing_admin"]);

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const MAX_FILE_BYTES = 8 * 1024 * 1024;

function cleanPan(val) {
  return String(val || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 15);
}

function cleanGstin(val) {
  return String(val || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 20);
}

function isGlobalApprover(caller) {
  return (
    caller.profile.role === "super_admin" ||
    ((caller.profile.role === "billing" ||
      caller.profile.role === "billing_admin") &&
      !caller.profile.tenant_id)
  );
}

function resolveTargetTenantId(caller, requestedTenantId) {
  if (isGlobalApprover(caller)) {
    return requestedTenantId || null;
  }
  return caller.profile.tenant_id || requestedTenantId || null;
}

function formatTenantNotification(status, tenantName, reason = "") {
  const cleanStatus = String(status || "").toLowerCase();
  if (cleanStatus === "approved" || cleanStatus === "verified") {
    return `Your KYC for ${tenantName || "your account"} has been approved.`;
  }
  if (cleanStatus === "rejected") {
    return reason
      ? `Your KYC for ${tenantName || "your account"} was rejected: ${reason}.`
      : `Your KYC for ${tenantName || "your account"} was rejected. Please re-submit updated details.`;
  }
  return `Your KYC for ${tenantName || "your account"} is under review.`;
}

function formatDepartmentRole(roleRaw) {
  const role = String(roleRaw || "").toLowerCase();
  if (role === "super_admin") return "Super Admin";
  if (role === "billing" || role === "billing_admin") return "Billing";
  return roleRaw || "";
}

async function enrichKycRows(
  supabase,
  rows = [],
  tenantsById = new Map(),
  profilesById = new Map()
) {
  const enriched = [];
  for (const kycRecord of rows || []) {
    if (!kycRecord) continue;
    const docPath = kycRecord.document_path || "";
    let documentUrl = kycRecord.document_url || "";
    if (docPath) {
      const { data: signed } = await supabase.storage
        .from("payment-proofs")
        .createSignedUrl(docPath, 60 * 60 * 12);
      if (signed?.signedUrl) {
        documentUrl = signed.signedUrl;
      }
    }

    const tenantRow = tenantsById.get(String(kycRecord.tenant_id));
    const tenantName =
      tenantRow?.name || kycRecord.legal_name || "Tenant Account";
    const notificationText = formatTenantNotification(
      kycRecord.status,
      tenantName,
      kycRecord.rejection_reason || ""
    );

    const isApproved = ["approved", "verified"].includes(
      String(kycRecord.status || "").toLowerCase()
    );
    const approverId =
      kycRecord.approved_by || (isApproved ? kycRecord.updated_by : null) || "";
    const approverProfile = approverId
      ? profilesById.get(String(approverId))
      : null;

    const approvedByRole =
      kycRecord.approved_by_role ||
      approverProfile?.role ||
      (isApproved ? "billing" : null);
    const approvedByName =
      kycRecord.approved_by_name ||
      approverProfile?.full_name ||
      approverProfile?.email ||
      null;
    const approvedByUserId =
      kycRecord.approved_by_user_id ||
      approverProfile?.user_id ||
      (approverId ? String(approverId).slice(0, 8) : null);
    const approvedByDepartment = formatDepartmentRole(approvedByRole);

    enriched.push({
      ...kycRecord,
      tenant_name: tenantName,
      document_url: documentUrl,
      tenant_notification: notificationText,
      approved_by: approverId || null,
      approved_by_name: isApproved ? approvedByName : null,
      approved_by_user_id: isApproved ? approvedByUserId : null,
      approved_by_role: isApproved ? approvedByRole : null,
      approved_by_department: isApproved ? approvedByDepartment : null,
    });
  }
  return enriched;
}

async function fetchKycContextMaps(supabase) {
  const [{ data: allTenants }, { data: allProfiles }] = await Promise.all([
    supabase.from("tenants").select("id, name, pan_number, gstin"),
    supabase.from("profiles").select("id, user_id, full_name, email, role"),
  ]);

  const tenantsById = new Map(
    (allTenants || []).map((t) => [String(t.id), t])
  );
  const profilesById = new Map(
    (allProfiles || []).map((p) => [String(p.id), p])
  );
  return { tenantsById, profilesById };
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

    if (!ALLOWED_ADMIN_ROLES.has(caller.profile.role)) {
      return NextResponse.json(
        { error: "Only administrators can access KYC settings." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const scope = searchParams.get("scope");
    const requestedTenantId = searchParams.get("tenant_id");
    const globalMode =
      isGlobalApprover(caller) &&
      (scope === "global" || !requestedTenantId);

    const { tenantsById, profilesById } = await fetchKycContextMaps(supabase);

    if (globalMode) {
      const { data: allKyc, error } = await supabase
        .from("tenant_kyc")
        .select("*")
        .order("updated_at", { ascending: false });

      if (
        error &&
        error.code !== "PGRST116" &&
        !/does not exist/i.test(error.message || "")
      ) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }

      const list = await enrichKycRows(
        supabase,
        allKyc || [],
        tenantsById,
        profilesById
      );
      const selected = requestedTenantId
        ? list.find((r) => String(r.tenant_id) === String(requestedTenantId)) ||
          null
        : list[0] || null;

      return NextResponse.json({
        ok: true,
        kyc: selected,
        kyc_list: list,
      });
    }

    const tenantId = resolveTargetTenantId(caller, requestedTenantId);
    if (!tenantId) {
      return NextResponse.json({
        ok: true,
        kyc: null,
        kyc_list: [],
      });
    }

    const tenantRow = tenantsById.get(String(tenantId)) || null;
    const { data: kycRow, error } = await supabase
      .from("tenant_kyc")
      .select("*")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (
      error &&
      error.code !== "PGRST116" &&
      !/does not exist/i.test(error.message || "")
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const [enriched] = kycRow
      ? await enrichKycRows(supabase, [kycRow], tenantsById, profilesById)
      : [null];

    const fallbackKyc = enriched || {
      tenant_id: tenantId,
      tenant_name: tenantRow?.name || "Tenant Account",
      legal_name: tenantRow?.name || "",
      pan_number: tenantRow?.pan_number || "",
      gstin: tenantRow?.gstin || "",
      document_name: "",
      document_path: "",
      document_type: "",
      document_url: "",
      status: tenantRow?.pan_number ? "submitted" : "pending",
      tenant_notification: formatTenantNotification(
        tenantRow?.pan_number ? "submitted" : "pending",
        tenantRow?.name || "Tenant Account"
      ),
    };

    return NextResponse.json({
      ok: true,
      tenant_id: tenantId,
      tenant_name: tenantRow?.name || "",
      kyc: fallbackKyc,
      kyc_list: kycRow ? [fallbackKyc] : [],
      notification: fallbackKyc.tenant_notification,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load KYC details." },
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

    if (!ALLOWED_ADMIN_ROLES.has(caller.profile.role)) {
      return NextResponse.json(
        { error: "Only administrators can update KYC details." },
        { status: 403 }
      );
    }

    const formData = await req.formData().catch(() => null);
    const requestedTenantId = formData?.get("tenant_id");
    const tenantId = resolveTargetTenantId(caller, requestedTenantId);

    if (!tenantId) {
      return NextResponse.json(
        { error: "tenant_id is required to save KYC details." },
        { status: 400 }
      );
    }

    const legalName = String(formData?.get("legal_name") || "").trim();
    const panNumber = cleanPan(formData?.get("pan_number"));
    const gstin = cleanGstin(formData?.get("gstin"));
    const file = formData?.get("file");

    if (!panNumber) {
      return NextResponse.json(
        { error: "PAN card number is required for KYC." },
        { status: 400 }
      );
    }

    const { data: existingKyc } = await supabase
      .from("tenant_kyc")
      .select("*")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    let documentPath = existingKyc?.document_path || "";
    let documentName = existingKyc?.document_name || "";
    let documentType = existingKyc?.document_type || "";

    if (file && typeof file.arrayBuffer === "function" && file.size > 0) {
      const mimeType = String(file.type || "").toLowerCase();
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        return NextResponse.json(
          { error: "PAN/KYC document must be a JPG, PNG, WEBP image or PDF." },
          { status: 400 }
        );
      }

      const buffer = Buffer.from(await file.arrayBuffer());
      if (buffer.byteLength === 0 || buffer.byteLength > MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: "Document size must be between 1 byte and 8 MB." },
          { status: 400 }
        );
      }

      const safeName = String(file.name || "pan-kyc")
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .slice(0, 80);
      documentPath = `kyc/${tenantId}/${Date.now()}_${safeName}`;
      documentName = file.name || safeName;
      documentType = mimeType;

      const { error: uploadErr } = await supabase.storage
        .from("payment-proofs")
        .upload(documentPath, buffer, {
          contentType: mimeType,
          upsert: false,
        });

      if (uploadErr) {
        return NextResponse.json(
          { error: uploadErr.message || "Failed to upload KYC document." },
          { status: 400 }
        );
      }
    }

    const nowIso = new Date().toISOString();
    const isSuperAdminSave = caller.profile.role === "super_admin";
    const kycPayload = {
      tenant_id: tenantId,
      legal_name: legalName || null,
      pan_number: panNumber,
      gstin: gstin || null,
      document_path: documentPath || null,
      document_name: documentName || null,
      document_type: documentType || null,
      status: isSuperAdminSave ? "approved" : "submitted",
      updated_by: caller.profile.id,
      updated_at: nowIso,
      ...(isSuperAdminSave
        ? {
            approved_by: caller.profile.id,
            approved_by_role: caller.profile.role,
            reviewed_at: nowIso,
          }
        : {}),
    };

    const { data: savedKyc, error: saveErr } = await supabase
      .from("tenant_kyc")
      .upsert(kycPayload, { onConflict: "tenant_id" })
      .select("*")
      .single();

    if (saveErr) {
      return NextResponse.json({ error: saveErr.message }, { status: 400 });
    }

    await supabase
      .from("tenants")
      .update({
        pan_number: panNumber,
        gstin: gstin || null,
      })
      .eq("id", tenantId);

    const { tenantsById, profilesById } = await fetchKycContextMaps(supabase);
    const [enriched] = await enrichKycRows(
      supabase,
      [savedKyc],
      tenantsById,
      profilesById
    );

    return NextResponse.json({
      ok: true,
      kyc: enriched,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to save KYC details." },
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
        {
          error:
            "Only Super Admin or authorized Billing can approve or reject KYC.",
        },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawAction = String(body.action || body.status || "").toLowerCase();
    const nextStatus =
      rawAction === "approve" ||
      rawAction === "approved" ||
      rawAction === "verified"
        ? "approved"
        : rawAction === "reject" || rawAction === "rejected"
        ? "rejected"
        : "";

    if (!nextStatus) {
      return NextResponse.json(
        { error: "Valid action ('approve' or 'reject') is required." },
        { status: 400 }
      );
    }

    const targetId = body.id || null;
    const targetTenantId = body.tenant_id || null;

    let query = supabase.from("tenant_kyc").select("*");
    if (targetId) {
      query = query.eq("id", targetId);
    } else if (targetTenantId) {
      query = query.eq("tenant_id", targetTenantId);
    } else {
      return NextResponse.json(
        { error: "KYC id or tenant_id is required." },
        { status: 400 }
      );
    }

    const { data: existing, error: findErr } = await query.maybeSingle();
    if (findErr || !existing) {
      return NextResponse.json(
        { error: findErr?.message || "KYC record not found." },
        { status: 404 }
      );
    }

    const nowIso = new Date().toISOString();
    const rejectionReason =
      nextStatus === "rejected"
        ? String(body.reason || "").trim() || "KYC documents need revision"
        : null;

    const updatePayload = {
      status: nextStatus,
      approved_by: caller.profile.id,
      approved_by_role: caller.profile.role,
      reviewed_at: nowIso,
      updated_at: nowIso,
      ...(rejectionReason ? { rejection_reason: rejectionReason } : {}),
    };

    let { data: updated, error: updErr } = await supabase
      .from("tenant_kyc")
      .update(updatePayload)
      .eq("id", existing.id)
      .select("*")
      .single();

    if (updErr && /column/i.test(updErr.message || "")) {
      const fallback = await supabase
        .from("tenant_kyc")
        .update({ status: nextStatus, updated_at: nowIso })
        .eq("id", existing.id)
        .select("*")
        .single();
      updated = fallback.data;
      updErr = fallback.error;
    }

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 400 });
    }

    const { tenantsById, profilesById } = await fetchKycContextMaps(supabase);
    const [enriched] = await enrichKycRows(
      supabase,
      [updated],
      tenantsById,
      profilesById
    );

    return NextResponse.json({
      ok: true,
      kyc: enriched,
      notification: enriched?.tenant_notification || "",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update KYC status." },
      { status: 500 }
    );
  }
}
