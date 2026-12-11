import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB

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

    const formData = await req.formData().catch(() => null);
    const file = formData?.get("file");
    const requestedTenantId = String(formData?.get("tenant_id") || "").trim();

    if (!file || typeof file.arrayBuffer !== "function") {
      return NextResponse.json(
        { error: "Please attach a payment screenshot (PNG/JPG/WEBP) or NEFT PDF." },
        { status: 400 }
      );
    }

    const mimeType = String(file.type || "").toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return NextResponse.json(
        { error: "Only JPG, PNG, WEBP images or PDF files are allowed." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: "File size must be between 1 byte and 8 MB." },
        { status: 400 }
      );
    }

    const role = String(caller.profile.role || "").trim().toLowerCase();
    const isGlobalBillingOrSuper =
      role === "super_admin" ||
      ((role === "billing" || role === "billing_admin") && !caller.profile.tenant_id);

    const tenantFolder = isGlobalBillingOrSuper
      ? requestedTenantId || caller.profile.tenant_id || ""
      : String(caller.profile.tenant_id || "").trim();

    if (!tenantFolder) {
      return NextResponse.json(
        { error: "A valid tenant context is required to upload payment proof." },
        { status: 400 }
      );
    }

    const safeName = String(file.name || "payment-proof")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 80);
    const storagePath = `${tenantFolder}/${Date.now()}_${safeName}`;

    const { error: uploadErr } = await supabase.storage
      .from("payment-proofs")
      .upload(storagePath, buffer, {
        contentType: mimeType,
        upsert: false,
      });

    if (uploadErr) {
      return NextResponse.json(
        { error: uploadErr.message || "Failed to upload payment proof." },
        { status: 400 }
      );
    }

    const { data: signed } = await supabase.storage
      .from("payment-proofs")
      .createSignedUrl(storagePath, 60 * 60 * 24);

    return NextResponse.json(
      {
        ok: true,
        tenant_id: tenantFolder,
        proof_path: storagePath,
        proof_name: file.name || safeName,
        proof_type: mimeType,
        proof_url: signed?.signedUrl || "",
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to upload proof file." },
      { status: 500 }
    );
  }
}
