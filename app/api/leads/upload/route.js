import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  extractCustomFieldsFromRow,
  normalizeAndValidatePhone,
  normalizeFieldKey,
} from "@/lib/ingestHelpers";
import { recordAdminActivity } from "@/lib/activityTracker";
import { fetchAllRows } from "@/lib/fetchAllRows";

export const maxDuration = 60; // seconds (Vercel); client sends small chunks anyway
export const dynamic = "force-dynamic";

const DEFAULT_SUPABASE_URL = "https://yabrgtrerjyzahmswbzw.supabase.co";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getSupabaseServer() {
  const url =
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    DEFAULT_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

const STD_KEYS = new Set([
  "name",
  "customer_name",
  "phone",
  "customer_number",
  "email",
  "notes",
  "follow_up_at",
  "assigned_to",
  "user_id",
  "status",
  "disposition",
  "source",
  "project_id",
  "campaign_id",
]);

export async function POST(req) {
  try {
    const supabase = getSupabaseServer();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) {
      return NextResponse.json(
        { error: "Missing authorization token." },
        { status: 401 }
      );
    }

    const { data: authData, error: authErr } = await supabase.auth.getUser(token);
    if (authErr || !authData?.user) {
      return NextResponse.json(
        { error: "Invalid or expired session." },
        { status: 401 }
      );
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("id, role, tenant_id, full_name, email")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (!profile) {
      return NextResponse.json(
        { error: "User profile not found." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const projectId = body?.project_id || body?.campaign_id || null;
    let tenantId =
      profile.role === "super_admin"
        ? body?.tenant_id || profile.tenant_id || null
        : profile.tenant_id || null;

    let campaignName = null;
    if (projectId) {
      const { data: proj } = await supabase
        .from("projects")
        .select("name, tenant_id")
        .eq("id", projectId)
        .maybeSingle();
      campaignName = proj?.name || null;
      if (!tenantId && proj?.tenant_id) {
        tenantId = proj.tenant_id;
      }
    }

    const incomingRows = Array.isArray(body?.rows)
      ? body.rows
      : Array.isArray(body?.leads)
      ? body.leads
      : [];

    if (incomingRows.length === 0) {
      return NextResponse.json(
        { error: "No rows provided for import." },
        { status: 400 }
      );
    }

    let profileQuery = supabase.from("profiles").select("id, user_id, email");
    if (tenantId) {
      profileQuery = profileQuery.eq("tenant_id", tenantId);
    }
    const { data: tenantProfiles = [] } = await profileQuery;

    const profilePkByUserId = {};
    const profilePkByEmail = {};
    const validProfilePks = new Set();

    for (const p of tenantProfiles || []) {
      if (p?.id) validProfilePks.add(String(p.id));
      if (p?.user_id) {
        profilePkByUserId[String(p.user_id).trim().toLowerCase()] = p.id;
      }
      if (p?.email) {
        profilePkByEmail[String(p.email).trim().toLowerCase()] = p.id;
      }
    }
    const availableUserIds = Object.keys(profilePkByUserId);

    function resolveRowAssignee(row) {
      const rawUserId = row?.user_id;
      const rawAssignedTo = row?.assigned_to;

      const candidate =
        rawUserId !== undefined &&
        rawUserId !== null &&
        String(rawUserId).trim() !== ""
          ? String(rawUserId).trim()
          : rawAssignedTo !== undefined &&
            rawAssignedTo !== null &&
            String(rawAssignedTo).trim() !== ""
          ? String(rawAssignedTo).trim()
          : "";

      if (!candidate) {
        return { assignedProfileId: null, error: null };
      }

      const lower = candidate.toLowerCase();
      if (profilePkByUserId[lower]) {
        return { assignedProfileId: profilePkByUserId[lower], error: null };
      }
      if (profilePkByEmail[lower]) {
        return { assignedProfileId: profilePkByEmail[lower], error: null };
      }
      if (UUID_REGEX.test(candidate) && validProfilePks.has(candidate)) {
        return { assignedProfileId: candidate, error: null };
      }

      return {
        assignedProfileId: null,
        error: `Unknown user_id "${candidate}" in this tenant. Available user_ids: ${
          availableUserIds.length ? availableUserIds.join(", ") : "none"
        }`,
      };
    }

    let createdFieldsCount = 0;
    const newFields = Array.isArray(body?.new_fields) ? body.new_fields : [];
    for (const nf of newFields) {
      const key = normalizeFieldKey(nf?.field_key || nf?.label);
      const label = String(nf?.label || nf?.field_key || "").trim();
      if (!key || !label) continue;

      try {
        await supabase.from("call_fields").insert({
          field_key: key,
          label,
          field_type: nf?.field_type || "text",
          ...(projectId ? { project_id: projectId } : {}),
          ...(tenantId ? { tenant_id: tenantId } : {}),
        });
        createdFieldsCount += 1;
      } catch {
        // Ignore if field already exists
      }
    }

    // Load ALL existing leads of this campaign (not just the first 1000),
    // otherwise rows beyond 1000 are treated as new and get duplicated.
    const { data: existingLeads = [], error: existingErr } = await fetchAllRows(
      (from, to) => {
        let q = supabase
          .from("leads")
          .select(
            "id, name, phone, email, notes, assigned_to, custom_fields, project_id"
          )
          .order("id", { ascending: true });
        if (projectId) q = q.eq("project_id", projectId);
        else if (tenantId) q = q.eq("tenant_id", tenantId);
        return q.range(from, to);
      }
    );
    if (existingErr) {
      return NextResponse.json(
        { error: `Could not check existing leads: ${existingErr.message}` },
        { status: 400 }
      );
    }

    const byNormalizedPhone = new Map();
    for (const lead of existingLeads || []) {
      const norm = normalizeAndValidatePhone(lead.phone);
      if (norm.normalized && !byNormalizedPhone.has(norm.normalized)) {
        byNormalizedPhone.set(norm.normalized, lead);
      }
    }

    let createdCount = 0;
    let updatedCount = 0;
    let duplicateInFile = 0;
    const errors = [];
    const pendingInserts = [];
    const pendingUpdates = [];

    for (let idx = 0; idx < incomingRows.length; idx += 1) {
      const row = incomingRows[idx] || {};
      const rowNumber = row._row_number || idx + 2;

      const rawPhone = row.phone ?? row.customer_number ?? row.mobile ?? "";
      const phoneCheck = normalizeAndValidatePhone(rawPhone);
      if (!phoneCheck.valid) {
        errors.push({
          row_number: rowNumber,
          raw: rawPhone || JSON.stringify(row).slice(0, 120),
          reason: phoneCheck.reason,
        });
        continue;
      }

      const assigneeResult = resolveRowAssignee(row);
      if (assigneeResult.error) {
        errors.push({
          row_number: rowNumber,
          raw: row.user_id || row.assigned_to || rawPhone,
          reason: assigneeResult.error,
        });
        continue;
      }

      const cleanPhone = phoneCheck.normalized;
      const cleanName =
        String(row.name ?? row.customer_name ?? "").trim() ||
        `Lead ${cleanPhone.slice(-4)}`;
      const cleanEmail = String(row.email ?? "").trim() || null;
      const cleanNotes = String(row.notes ?? "").trim() || null;
      const customFields = extractCustomFieldsFromRow(row, STD_KEYS);
      const rowProjectId = row.project_id || row.campaign_id || projectId;

      const hasExplicitAssignee =
        (row.user_id !== undefined &&
          row.user_id !== null &&
          String(row.user_id).trim() !== "") ||
        (row.assigned_to !== undefined &&
          row.assigned_to !== null &&
          String(row.assigned_to).trim() !== "");

      const existing = byNormalizedPhone.get(cleanPhone);
      if (existing?.__pending) {
        // Same phone appears twice in this file: merge into the queued insert
        // (later row wins for filled values, same as before).
        const target = existing.__pending;
        if (row.name || row.customer_name) target.payload.name = cleanName;
        if (cleanEmail) target.payload.email = cleanEmail;
        if (cleanNotes) target.payload.notes = cleanNotes;
        target.payload.custom_fields = {
          ...(target.payload.custom_fields || {}),
          ...customFields,
        };
        duplicateInFile += 1;
        continue;
      }
      if (existing) {
        const mergedCustom = {
          ...(existing.custom_fields && typeof existing.custom_fields === "object"
            ? existing.custom_fields
            : {}),
          ...customFields,
        };

        const updatePayload = {
          name: row.name || row.customer_name ? cleanName : existing.name,
          email: cleanEmail ?? existing.email,
          notes: cleanNotes ?? existing.notes,
          custom_fields: mergedCustom,
          ...(rowProjectId ? { project_id: rowProjectId } : {}),
          ...(hasExplicitAssignee
            ? { assigned_to: assigneeResult.assignedProfileId }
            : {}),
        };

        pendingUpdates.push({
          id: existing.id,
          payload: updatePayload,
          rowNumber,
          cleanPhone,
        });
        byNormalizedPhone.set(cleanPhone, { ...existing, ...updatePayload });
      } else {
        const insertPayload = {
          name: cleanName,
          phone: cleanPhone,
          email: cleanEmail,
          notes: cleanNotes,
          status: row.status || "new",
          source: row.source || "csv_import",
          custom_fields: customFields,
          ...(rowProjectId ? { project_id: rowProjectId } : {}),
          ...(tenantId ? { tenant_id: tenantId } : {}),
          ...(assigneeResult.assignedProfileId
            ? { assigned_to: assigneeResult.assignedProfileId }
            : {}),
          ...(row.follow_up_at ? { follow_up_at: row.follow_up_at } : {}),
        };

        // Queue for bulk insert (one request per 500 rows instead of one per row).
        const pendingRec = { payload: insertPayload, rowNumber, cleanPhone };
        pendingInserts.push(pendingRec);
        // Reserve the phone so a duplicate inside the same file merges into it.
        byNormalizedPhone.set(cleanPhone, { __pending: pendingRec });
      }
    }

    // Run updates 10 at a time (much faster than one by one).
    for (let i = 0; i < pendingUpdates.length; i += 10) {
      const group = pendingUpdates.slice(i, i + 10);
      const results = await Promise.all(
        group.map((u) =>
          supabase.from("leads").update(u.payload).eq("id", u.id)
        )
      );
      results.forEach((res, k) => {
        if (res.error) {
          errors.push({
            row_number: group[k].rowNumber,
            raw: group[k].cleanPhone,
            reason: res.error.message,
          });
        } else {
          updatedCount += 1;
        }
      });
    }

    // Bulk insert queued new leads in chunks of 500.
    for (let i = 0; i < pendingInserts.length; i += 500) {
      const chunk = pendingInserts.slice(i, i + 500);
      const { error: bulkErr } = await supabase
        .from("leads")
        .insert(chunk.map((c) => c.payload));
      if (!bulkErr) {
        createdCount += chunk.length;
        continue;
      }
      // Bulk failed (e.g. one bad row): fall back to row-by-row for this chunk.
      for (const c of chunk) {
        const { error: oneErr } = await supabase.from("leads").insert(c.payload);
        if (oneErr) {
          errors.push({
            row_number: c.rowNumber,
            raw: c.cleanPhone,
            reason: oneErr.message,
          });
        } else {
          createdCount += 1;
        }
      }
    }

    const uploadedCount = createdCount + updatedCount;
    if (uploadedCount > 0) {
      await recordAdminActivity({
        supabaseClient: supabase,
        tenantId,
        actor: profile,
        category: "leads",
        action: "leads_uploaded",
        entityType: projectId ? "campaign" : "leads",
        entityId: projectId || null,
        entityName: campaignName || projectId || "Bulk Lead Import",
        details: {
          uploaded_count: uploadedCount,
          created_count: createdCount,
          updated_count: updatedCount,
          error_count: errors.length,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      uploaded_count: uploadedCount,
      created_count: createdCount,
      updated_count: updatedCount,
      error_count: errors.length,
      duplicate_in_file_count: duplicateInFile,
      errors,
      created_fields_count: createdFieldsCount,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Bulk lead import failed." },
      { status: 500 }
    );
  }
}
