import { NextResponse } from "next/server";
import crypto from "crypto";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import {
  extractCustomFieldsFromRow,
  normalizeAndValidatePhone,
  normalizeFieldKey,
} from "@/lib/ingestHelpers";
import { recordAdminActivity } from "@/lib/activityTracker";

export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_INGEST_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "supervisor",
  "team_lead",
  "team_leader",
  "tl",
  "manager",
]);

const STD_KEYS = new Set([
  "name",
  "customer_name",
  "phone",
  "customer_number",
  "mobile",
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
  "tenant_id",
]);

function extractIngestKey(req) {
  const headerKey =
    req.headers.get("x-ingest-key") || req.headers.get("x-api-key") || "";
  return headerKey.trim();
}

function timingSafeEqualsString(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function POST(req, context) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const params = await context?.params;
    const projectId = String(params?.id || "").trim();
    if (!projectId) {
      return NextResponse.json(
        { error: "Campaign/project ID is required in URL." },
        { status: 400 }
      );
    }

    const { data: project, error: projErr } = await supabase
      .from("projects")
      .select("id, tenant_id, name")
      .eq("id", projectId)
      .maybeSingle();

    if (projErr) {
      return NextResponse.json({ error: projErr.message }, { status: 400 });
    }
    if (!project) {
      return NextResponse.json(
        { error: "Campaign/project not found." },
        { status: 404 }
      );
    }

    // Authenticate caller OR verify per-request ingest secret
    const caller = await getCallerProfile(req, supabase);
    const providedIngestKey = extractIngestKey(req);
    const configuredIngestSecret = String(
      process.env.CAMPAIGN_INGEST_SECRET || ""
    ).trim();
    const hasValidIngestSecret =
      Boolean(configuredIngestSecret) &&
      timingSafeEqualsString(providedIngestKey, configuredIngestSecret);

    let callerProfile = null;
    if (!caller.error && caller.profile) {
      callerProfile = caller.profile;
      const role = String(callerProfile.role || "").trim().toLowerCase();
      if (!ALLOWED_INGEST_ROLES.has(role)) {
        return NextResponse.json(
          { error: "Forbidden: insufficient role to ingest leads." },
          { status: 403 }
        );
      }
      if (
        role !== "super_admin" &&
        project.tenant_id &&
        String(callerProfile.tenant_id || "") !== String(project.tenant_id)
      ) {
        return NextResponse.json(
          { error: "Forbidden: campaign belongs to another tenant." },
          { status: 403 }
        );
      }
    } else if (!hasValidIngestSecret) {
      return NextResponse.json(
        { error: caller.error || "Unauthorized" },
        { status: caller.status || 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const tenantId =
      callerProfile?.role === "super_admin" && body?.tenant_id
        ? body.tenant_id
        : project.tenant_id || callerProfile?.tenant_id || null;

    const incomingRows = Array.isArray(body?.leads)
      ? body.leads
      : Array.isArray(body?.rows)
      ? body.rows
      : body &&
        typeof body === "object" &&
        (body.phone || body.customer_number || body.mobile)
      ? [body]
      : [];

    if (incomingRows.length === 0) {
      return NextResponse.json(
        { error: "No leads provided in request payload." },
        { status: 400 }
      );
    }

    // Load profiles in this tenant to resolve custom user_id -> profiles.id (UUID)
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

    // Optional new custom fields
    let createdFieldsCount = 0;
    const newFields = Array.isArray(body?.new_fields) ? body.new_fields : [];
    for (const nf of newFields) {
      const key = normalizeFieldKey(nf?.field_key || nf?.label);
      const label = String(nf?.label || nf?.field_key || "").trim();
      if (!key || !label) continue;
      const { error: cfErr } = await supabase.from("call_fields").insert({
        field_key: key,
        label,
        field_type: nf?.field_type || "text",
        project_id: project.id,
        ...(tenantId ? { tenant_id: tenantId } : {}),
      });
      if (!cfErr) {
        createdFieldsCount += 1;
      }
    }

    // Load existing leads in this project to dedupe by normalized phone
    const { data: existingLeads = [] } = await supabase
      .from("leads")
      .select(
        "id, name, phone, email, notes, assigned_to, custom_fields, project_id"
      )
      .eq("project_id", project.id);

    const byNormalizedPhone = new Map();
    for (const lead of existingLeads || []) {
      const norm = normalizeAndValidatePhone(lead.phone);
      if (norm.normalized && !byNormalizedPhone.has(norm.normalized)) {
        byNormalizedPhone.set(norm.normalized, lead);
      }
    }

    let createdCount = 0;
    let updatedCount = 0;
    const errors = [];

    for (let idx = 0; idx < incomingRows.length; idx += 1) {
      const row = incomingRows[idx] || {};
      const rowNumber = row._row_number || idx + 1;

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

      const hasExplicitAssignee =
        (row.user_id !== undefined &&
          row.user_id !== null &&
          String(row.user_id).trim() !== "") ||
        (row.assigned_to !== undefined &&
          row.assigned_to !== null &&
          String(row.assigned_to).trim() !== "");

      const existing = byNormalizedPhone.get(cleanPhone);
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
          project_id: project.id,
          ...(hasExplicitAssignee
            ? { assigned_to: assigneeResult.assignedProfileId }
            : {}),
        };

        const { data: updatedLead, error: updErr } = await supabase
          .from("leads")
          .update(updatePayload)
          .eq("id", existing.id)
          .select("*")
          .single();

        if (updErr) {
          errors.push({
            row_number: rowNumber,
            raw: cleanPhone,
            reason: updErr.message,
          });
        } else {
          updatedCount += 1;
          byNormalizedPhone.set(
            cleanPhone,
            updatedLead || { ...existing, ...updatePayload }
          );
        }
      } else {
        const insertPayload = {
          name: cleanName,
          phone: cleanPhone,
          email: cleanEmail,
          notes: cleanNotes,
          status: row.status || "new",
          source: row.source || "api_ingest",
          custom_fields: customFields,
          project_id: project.id,
          ...(tenantId ? { tenant_id: tenantId } : {}),
          ...(assigneeResult.assignedProfileId
            ? { assigned_to: assigneeResult.assignedProfileId }
            : {}),
          ...(row.follow_up_at ? { follow_up_at: row.follow_up_at } : {}),
        };

        const { data: insertedLead, error: insErr } = await supabase
          .from("leads")
          .insert(insertPayload)
          .select("*")
          .single();

        if (insErr) {
          errors.push({
            row_number: rowNumber,
            raw: cleanPhone,
            reason: insErr.message,
          });
        } else {
          createdCount += 1;
          byNormalizedPhone.set(cleanPhone, insertedLead || insertPayload);
        }
      }
    }

    const ingestedCount = createdCount + updatedCount;
    if (ingestedCount > 0) {
      const fileName = String(body?.file_name || body?.filename || "").trim();
      await recordAdminActivity({
        supabaseClient: supabase,
        tenantId,
        actor: callerProfile || {
          id: null,
          full_name: "Ingest Key",
          role: "api_ingest",
        },
        category: "leads",
        action: "leads_uploaded",
        entityType: "campaign",
        entityId: project.id,
        entityName: project.name || fileName || project.id,
        details: {
          ...(fileName ? { file_name: fileName } : {}),
          uploaded_count: ingestedCount,
          created_count: createdCount,
          updated_count: updatedCount,
          error_count: errors.length,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      project_id: project.id,
      ingested_count: ingestedCount,
      created_count: createdCount,
      updated_count: updatedCount,
      error_count: errors.length,
      errors,
      created_fields_count: createdFieldsCount,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Lead ingest failed." },
      { status: 500 }
    );
  }
}
