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

function resolveTargetTenantId(caller, requestedTenantId) {
  if (caller.profile.role === "super_admin") {
    return requestedTenantId || caller.profile.tenant_id || null;
  }
  return caller.profile.tenant_id || null;
}

async function attachSignedProofUrl(supabase, kycRecord) {
  if (!kycRecord) return null;
  const docPath = kycRecord.document_path || "";
  let documentUrl = "";
  if (docPath) {
    const { data: signed } = await supabase.storage
      .from("payment-proofs")
      .createSignedUrl(docPath, 60 * 60 * 12);
    documentUrl = signed?.signedUrl || "";
  }
  return {
    ...kycRecord,
    document_url: documentUrl,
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

    if (!ALLOWED_ADMIN_ROLES.has(caller.profile.role)) {
      return NextResponse.json(
        { error: "Only administrators can access KYC settings." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const tenantId = resolveTargetTenantId(caller, searchParams.get("tenant_id"));

    if (!tenantId) {
      return NextResponse.json({
        ok: true,
        kyc: null,
      });
    }

    const { data: tenantRow } = await supabase
      .from("tenants")
      .select("id, name, pan_number, gstin")
      .eq("id", tenantId)
      .maybeSingle();

    const { data: kycRow, error } = await supabase
      .from("tenant_kyc")
      .select("*")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (error && error.code !== "PGRST116" && !/does not exist/i.test(error.message || "")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const enriched = await attachSignedProofUrl(supabase, kycRow);

    return NextResponse.json({
      ok: true,
      tenant_id: tenantId,
      tenant_name: tenantRow?.name || "",
      kyc: enriched || {
        tenant_id: tenantId,
        legal_name: tenantRow?.name || "",
        pan_number: tenantRow?.pan_number || "",
        gstin: tenantRow?.gstin || "",
        document_name: "",
        document_path: "",
        document_type: "",
        document_url: "",
        status: tenantRow?.pan_number ? "submitted" : "pending",
      },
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
    const kycPayload = {
      tenant_id: tenantId,
      legal_name: legalName || null,
      pan_number: panNumber,
      gstin: gstin || null,
      document_path: documentPath || null,
      document_name: documentName || null,
      document_type: documentType || null,
      status: caller.profile.role === "super_admin" ? "verified" : "submitted",
      updated_by: caller.profile.id,
      updated_at: nowIso,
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

    const enriched = await attachSignedProofUrl(supabase, savedKyc);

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
