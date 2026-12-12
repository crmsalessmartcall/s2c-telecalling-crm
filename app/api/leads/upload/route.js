import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import {
  extractCustomFieldsFromRow,
  normalizeAndValidatePhone,
  normalizeFieldKey,
} from "@/lib/ingestHelpers";
import { recordAdminActivity } from "@/lib/activityTracker";
import { fetchAllRows } from "@/lib/fetchAllRows";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const caller = await getCallerProfile(req, supabase);
    if (caller?.error || !caller?.profile) {
      return NextResponse.json(
        { error: caller?.error || "Unauthorized" },
        { status: caller?.status || 401 }
      );
    }

    const profile = caller.profile;
    const isSuperAdmin =
      String(profile?.role || "").trim().toLowerCase() === "super_admin";

    const body = await req.json().catch(() => ({}));
    const projectId = String(
      body?.project_id || body?.campaign_id || ""
    ).trim() || null;
    let tenantId = isSuperAdmin
      ? body?.tenant_id || profile.tenant_id || null
      : profile.tenant_id || null;

    let campaignName = null;
    if (projectId) {
      const { data: proj, error: projErr } = await supabase
        .from("projects")
        .select("id, name, tenant_id")
        .eq("id", projectId)
        .maybeSingle();

      if (projErr) {
        return NextResponse.json({ error: projErr.message }, { status: 400 });
      }
      if (!proj) {
        return NextResponse.json(
          { error: "Campaign/project not found." },
          { status: 404 }
        );
      }
      if (
        !isSuperAdmin &&
        tenantId &&
        proj.tenant_id &&
        String(proj.tenant_id) !== String(tenantId)
      ) {
        return NextResponse.json(
          { error: "Campaign/project belongs to another tenant." },
          { status: 403 }
        );
      }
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
    const existingFieldNames = new Set();
    if (newFields.length > 0 && projectId) {
      const { data: existingFields } = await supabase
        .from("call_fields")
        .select("field_key, label")
        .eq("project_id", projectId);
      for (const f of existingFields || []) {
        const a = normalizeFieldKey(f.field_key);
        const b = normalizeFieldKey(f.label);
        if (a) existingFieldNames.add(a);
        if (b) existingFieldNames.add(b);
      }
    }
    for (const nf of newFields) {
      const key = normalizeFieldKey(nf?.field_key || nf?.label);
      const label = String(nf?.label || nf?.field_key || "").trim();
      if (!key || !label) continue;
      // Already exists in this campaign: reuse it, never create a duplicate.
      if (existingFieldNames.has(key) || existingFieldNames.has(normalizeFieldKey(label))) {
        continue;
      }
      existingFieldNames.add(key);

      const { error: cfErr } = await supabase.from("call_fields").insert({
        field_key: key,
        label,
        field_type: nf?.field_type || "text",
        ...(projectId ? { project_id: projectId } : {}),
        ...(tenantId ? { tenant_id: tenantId } : {}),
      });
      if (!cfErr) {
        createdFieldsCount += 1;
      }
    }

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

      const rowProjectId =
        String(row.project_id || row.campaign_id || projectId || "").trim() ||
        null;
      if (rowProjectId && projectId && rowProjectId !== projectId) {
        const { data: rowProj } = await supabase
          .from("projects")
          .select("id, tenant_id")
          .eq("id", rowProjectId)
          .maybeSingle();
        if (
          !rowProj ||
          (!isSuperAdmin &&
            tenantId &&
            rowProj.tenant_id &&
            String(rowProj.tenant_id) !== String(tenantId))
        ) {
          errors.push({
            row_number: rowNumber,
            raw: rowProjectId,
            reason: "Row project_id does not belong to your tenant.",
          });
          continue;
        }
      }

      const cleanPhone = phoneCheck.normalized;
      const cleanName =
        String(row.name ?? row.customer_name ?? "").trim() ||
        `Lead ${cleanPhone.slice(-4)}`;
      const cleanEmail = String(row.email ?? "").trim() || null;
      const cleanNotes = String(row.notes ?? "").trim() || null;
      const customFields = extractCustomFieldsFromRow(row, STD_KEYS);

      const hasExplicitAssignee =
        (row.user_id !== undefined &&
          row.user_id !== null &&
          String(row.user_id).trim() !== "") ||
        (row.assigned_to !== undefined &&
          row.assigned_to !== null &&
          String(row.assigned_to).trim() !== "");

      const existing = byNormalizedPhone.get(cleanPhone);
      if (existing?.__pending) {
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

        const pendingRec = { payload: insertPayload, rowNumber, cleanPhone };
        pendingInserts.push(pendingRec);
        byNormalizedPhone.set(cleanPhone, { __pending: pendingRec });
      }
    }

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

    for (let i = 0; i < pendingInserts.length; i += 500) {
      const chunk = pendingInserts.slice(i, i + 500);
      const { error: bulkErr } = await supabase
        .from("leads")
        .insert(chunk.map((c) => c.payload));
      if (!bulkErr) {
        createdCount += chunk.length;
        continue;
      }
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
