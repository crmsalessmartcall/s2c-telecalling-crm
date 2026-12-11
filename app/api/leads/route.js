import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import {
  extractCustomFieldsFromRow,
  normalizeAndValidatePhone,
} from "@/lib/ingestHelpers";
import { HIERARCHY_ADMIN_ROLES, getDescendantUserIds } from "@/lib/hierarchy";
import { recordAdminActivity } from "@/lib/activityTracker";
import { fetchAllRows } from "@/lib/fetchAllRows";

export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const GLOBAL_STAFF_ROLES = new Set([
  "billing",
  "support",
  "noc",
  "provisioning",
  "platform_ops",
]);

const STD_KEYS = new Set([
  "name",
  "customer_name",
  "phone",
  "customer_number",
  "email",
  "notes",
  "follow_up_at",
  "last_called_at",
  "assigned_to",
  "user_id",
  "status",
  "disposition",
  "secondary_disposition",
  "sub_disposition",
  "source",
  "project_id",
  "campaign_id",
  "tenant_id",
  "custom_fields",
]);

const ID_CHUNK_SIZE = 100;

function chunkArray(items, size = ID_CHUNK_SIZE) {
  const list = Array.isArray(items) ? items : [];
  const chunks = [];
  for (let i = 0; i < list.length; i += size) {
    chunks.push(list.slice(i, i + size));
  }
  return chunks;
}

function normalizeRole(role) {
  return String(role || "").trim().toLowerCase();
}

function resolveTenantScope(profile, requestedTenantId, isGlobalStaff = false) {
  const role = normalizeRole(profile?.role);
  if (role === "super_admin" || isGlobalStaff) {
    return requestedTenantId || profile?.tenant_id || null;
  }
  return profile?.tenant_id || null;
}

async function resolveAssigneeProfileId(
  supabase,
  tenantId,
  rawValue,
  actorProfileId = null
) {
  if (rawValue === undefined || rawValue === null) {
    return { profileId: null, role: null, error: null };
  }

  const trimmed = String(rawValue).trim();
  if (!trimmed) {
    return { profileId: null, role: null, error: null };
  }

  let profileQuery = supabase.from("profiles").select("id, user_id, email, role");
  if (tenantId) {
    profileQuery = profileQuery.eq("tenant_id", tenantId);
  }
  const { data: profiles = [] } = await profileQuery;

  const byUserId = {};
  const byEmail = {};
  const byId = new Map();

  for (const p of profiles || []) {
    if (p?.id) byId.set(String(p.id), p);
    if (p?.user_id) {
      byUserId[String(p.user_id).trim().toLowerCase()] = p;
    }
    if (p?.email) {
      byEmail[String(p.email).trim().toLowerCase()] = p;
    }
  }

  const lower = trimmed.toLowerCase();
  if (byUserId[lower]) {
    const match = byUserId[lower];
    return { profileId: match.id, role: match.role || null, error: null };
  }
  if (byEmail[lower]) {
    const match = byEmail[lower];
    return { profileId: match.id, role: match.role || null, error: null };
  }
  if (UUID_REGEX.test(trimmed)) {
    const match = byId.get(trimmed);
    if (match) {
      return { profileId: match.id, role: match.role || null, error: null };
    }
    if (actorProfileId && trimmed === String(actorProfileId)) {
      const { data: selfRow } = await supabase
        .from("profiles")
        .select("id, role")
        .eq("id", trimmed)
        .maybeSingle();
      if (selfRow?.id) {
        return {
          profileId: selfRow.id,
          role: selfRow.role || null,
          error: null,
        };
      }
    }
  }

  const available = Object.keys(byUserId);
  return {
    profileId: null,
    role: null,
    error: `Unknown user_id "${trimmed}" in this tenant. Available user_ids: ${
      available.length ? available.join(", ") : "none"
    }`,
  };
}

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const caller = await getCallerProfile(req, supabase);
    if (caller?.error) {
      return NextResponse.json(
        { error: caller.error },
        { status: caller.status || 401 }
      );
    }

    const { profile } = caller;
    const role = normalizeRole(profile?.role);
    const isGlobalStaff = GLOBAL_STAFF_ROLES.has(role);

    const { searchParams } = new URL(req.url);
    const projectId =
      searchParams.get("project_id") || searchParams.get("campaign_id") || "";
    const assignedTo = searchParams.get("assigned_to") || "";
    const requestedTenantId = searchParams.get("tenant_id") || "";
    const tenantId = resolveTenantScope(profile, requestedTenantId, isGlobalStaff);

    // Page through all rows (PostgREST caps each response at 1000).
    const { data, error } = await fetchAllRows((from, to) => {
      let query = supabase
        .from("leads")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true });
      if (tenantId) query = query.eq("tenant_id", tenantId);
      if (projectId) query = query.eq("project_id", projectId);
      if (assignedTo) query = query.eq("assigned_to", assignedTo);
      return query.range(from, to);
    });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const allLeads = data || [];
    if (!tenantId || HIERARCHY_ADMIN_ROLES.has(role) || isGlobalStaff) {
      return NextResponse.json({ ok: true, leads: allLeads });
    }

    const [{ data: profiles }, { data: members }] = await Promise.all([
      supabase
        .from("profiles")
        .select("id, reports_to")
        .eq("tenant_id", tenantId),
      supabase.from("campaign_members").select("project_id, user_id"),
    ]);

    const allowedUserIds = getDescendantUserIds(profiles || [], profile.id);

    const allowedProjectIds = new Set(
      (members || [])
        .filter(
          (m) =>
            m?.project_id &&
            m?.user_id &&
            allowedUserIds.has(String(m.user_id))
        )
        .map((m) => String(m.project_id))
    );

    for (const l of allLeads) {
      if (
        l?.project_id &&
        l?.assigned_to &&
        allowedUserIds.has(String(l.assigned_to))
      ) {
        allowedProjectIds.add(String(l.project_id));
      }
    }

    const scopedLeads = allLeads.filter((l) => {
      if (l?.assigned_to && allowedUserIds.has(String(l.assigned_to))) {
        return true;
      }
      if (
        !l?.assigned_to &&
        l?.project_id &&
        allowedProjectIds.has(String(l.project_id))
      ) {
        return true;
      }
      return false;
    });

    return NextResponse.json({ ok: true, leads: scopedLeads });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to fetch leads." },
      { status: 500 }
    );
  }
}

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
    if (caller?.error) {
      return NextResponse.json(
        { error: caller.error },
        { status: caller.status || 401 }
      );
    }

    const { profile } = caller;
    const role = normalizeRole(profile?.role);
    const isGlobalStaff = GLOBAL_STAFF_ROLES.has(role);

    const body = await req.json().catch(() => ({}));
    let tenantId = resolveTenantScope(profile, body?.tenant_id, isGlobalStaff);
    const projectId = body?.project_id || body?.campaign_id || null;
    let campaignName = null;

    if (projectId) {
      const { data: proj, error: projErr } = await supabase
        .from("projects")
        .select("id, name, tenant_id")
        .eq("id", projectId)
        .maybeSingle();

      if (projErr || !proj) {
        return NextResponse.json(
          { error: "Campaign not found." },
          { status: 404 }
        );
      }
      if (
        role !== "super_admin" &&
        !isGlobalStaff &&
        proj.tenant_id &&
        profile.tenant_id &&
        proj.tenant_id !== profile.tenant_id
      ) {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
      campaignName = proj?.name || null;
      if (!tenantId && proj?.tenant_id) {
        tenantId = proj.tenant_id;
      }
    }

    const rawPhone = body?.phone ?? body?.customer_number ?? body?.mobile ?? "";
    const phoneCheck = normalizeAndValidatePhone(rawPhone);
    if (!phoneCheck.valid) {
      return NextResponse.json({ error: phoneCheck.reason }, { status: 400 });
    }

    const rawAssigneeInput =
      body?.user_id !== undefined &&
      body?.user_id !== null &&
      String(body.user_id).trim() !== ""
        ? body.user_id
        : body?.assigned_to;

    const assigneeCheck = await resolveAssigneeProfileId(
      supabase,
      tenantId,
      rawAssigneeInput,
      profile.id
    );
    if (assigneeCheck.error) {
      return NextResponse.json({ error: assigneeCheck.error }, { status: 400 });
    }

    if (
      assigneeCheck.profileId &&
      normalizeRole(assigneeCheck.role) === "tenant_admin"
    ) {
      return NextResponse.json(
        { error: "Leads cannot be allocated or assigned to Tenant Admin." },
        { status: 400 }
      );
    }

    if (
      assigneeCheck.profileId &&
      tenantId &&
      !HIERARCHY_ADMIN_ROLES.has(role) &&
      !isGlobalStaff
    ) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, reports_to")
        .eq("tenant_id", tenantId);
      const allowedUserIds = getDescendantUserIds(profiles || [], profile.id);
      if (!allowedUserIds.has(String(assigneeCheck.profileId))) {
        return NextResponse.json(
          {
            error:
              "You can only assign leads to yourself or users in your reporting team.",
          },
          { status: 403 }
        );
      }
    }

    const cleanPhone = phoneCheck.normalized;
    const cleanName =
      String(body?.name ?? body?.customer_name ?? "").trim() ||
      `Lead ${cleanPhone.slice(-4)}`;
    const cleanEmail = String(body?.email ?? "").trim() || null;
    const cleanNotes = String(body?.notes ?? "").trim() || null;

    const providedCustom =
      body?.custom_fields && typeof body.custom_fields === "object"
        ? body.custom_fields
        : {};
    const extraCustom = extractCustomFieldsFromRow(body, STD_KEYS);
    const customFields = { ...extraCustom, ...providedCustom };

    const insertPayload = {
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
      notes: cleanNotes,
      status: body?.status || "new",
      disposition: body?.disposition || null,
      source: body?.source || "manual",
      assigned_to: assigneeCheck.profileId,
      follow_up_at: body?.follow_up_at || null,
      ...(body?.last_called_at ? { last_called_at: body.last_called_at } : {}),
      custom_fields: customFields,
      ...(projectId ? { project_id: projectId } : {}),
      ...(tenantId ? { tenant_id: tenantId } : {}),
    };

    const { data: lead, error } = await supabase
      .from("leads")
      .insert(insertPayload)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    await recordAdminActivity({
      supabaseClient: supabase,
      tenantId: lead?.tenant_id || tenantId || null,
      actor: profile,
      category: "leads",
      action: "leads_uploaded",
      entityType: "lead",
      entityId: lead?.id || null,
      entityName: lead?.name || cleanName,
      details: {
        uploaded_count: 1,
        source: insertPayload.source,
        ...(campaignName ? { campaign: campaignName } : {}),
      },
    });

    return NextResponse.json({ ok: true, lead }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to create lead." },
      { status: 500 }
    );
  }
}

export async function PATCH(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const caller = await getCallerProfile(req, supabase);
    if (caller?.error) {
      return NextResponse.json(
        { error: caller.error },
        { status: caller.status || 401 }
      );
    }

    const { profile } = caller;
    const role = normalizeRole(profile?.role);
    const isGlobalStaff = GLOBAL_STAFF_ROLES.has(role);
    const isTenantAdminUser = role === "tenant_admin";

    const body = await req.json().catch(() => ({}));
    let tenantId = resolveTenantScope(profile, body?.tenant_id, isGlobalStaff);

    const targetIds =
      Array.isArray(body?.lead_ids) && body.lead_ids.length > 0
        ? body.lead_ids.filter(Boolean)
        : body?.lead_id
        ? [body.lead_id]
        : body?.id
        ? [body.id]
        : [];

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "lead_id or lead_ids is required." },
        { status: 400 }
      );
    }

    const patch = {};
    if ("user_id" in body || "assigned_to" in body) {
      if (isTenantAdminUser) {
        return NextResponse.json(
          { error: "Tenant Admin cannot transfer or assign leads." },
          { status: 403 }
        );
      }

      const rawAssigneeInput =
        body?.user_id !== undefined &&
        body?.user_id !== null &&
        String(body.user_id).trim() !== ""
          ? body.user_id
          : body?.assigned_to;

      const assigneeCheck = await resolveAssigneeProfileId(
        supabase,
        tenantId,
        rawAssigneeInput,
        profile.id
      );
      if (assigneeCheck.error) {
        return NextResponse.json({ error: assigneeCheck.error }, { status: 400 });
      }

      if (
        assigneeCheck.profileId &&
        normalizeRole(assigneeCheck.role) === "tenant_admin"
      ) {
        return NextResponse.json(
          { error: "Leads cannot be allocated or assigned to Tenant Admin." },
          { status: 400 }
        );
      }

      if (
        assigneeCheck.profileId &&
        tenantId &&
        !HIERARCHY_ADMIN_ROLES.has(role) &&
        !isGlobalStaff
      ) {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("id, reports_to")
          .eq("tenant_id", tenantId);
        const allowedUserIds = getDescendantUserIds(profiles || [], profile.id);
        if (!allowedUserIds.has(String(assigneeCheck.profileId))) {
          return NextResponse.json(
            {
              error:
                "You can only distribute leads to yourself or agents mapped under your hierarchy.",
            },
            { status: 403 }
          );
        }
      }

      patch.assigned_to = assigneeCheck.profileId;
    }

    if ("status" in body) patch.status = body.status;
    if ("disposition" in body) patch.disposition = body.disposition || null;
    if ("follow_up_at" in body) patch.follow_up_at = body.follow_up_at || null;
    if ("last_called_at" in body)
      patch.last_called_at = body.last_called_at || null;
    if ("notes" in body) patch.notes = body.notes;
    if ("name" in body && body.name) patch.name = String(body.name).trim();
    if ("phone" in body && body.phone) {
      const phoneCheck = normalizeAndValidatePhone(body.phone);
      if (!phoneCheck.valid) {
        return NextResponse.json({ error: phoneCheck.reason }, { status: 400 });
      }
      patch.phone = phoneCheck.normalized;
    }
    if ("email" in body)
      patch.email = body.email ? String(body.email).trim() : null;
    if ("project_id" in body || "campaign_id" in body) {
      patch.project_id = body.project_id ?? body.campaign_id ?? null;
    }
    if ("is_closed" in body) patch.is_closed = Boolean(body.is_closed);
    if (body?.custom_fields && typeof body.custom_fields === "object") {
      patch.custom_fields = body.custom_fields;
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json(
        { error: "No valid update fields provided." },
        { status: 400 }
      );
    }

    const updatedRows = [];
    for (const idChunk of chunkArray(targetIds)) {
      let query = supabase.from("leads").update(patch).in("id", idChunk);
      if (tenantId) {
        query = query.eq("tenant_id", tenantId);
      }
      const { data, error } = await query.select("*");
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      if (Array.isArray(data)) {
        updatedRows.push(...data);
      }
    }

    if (updatedRows.length > 0) {
      const effectiveTenantId =
        tenantId || updatedRows[0]?.tenant_id || profile?.tenant_id || null;
      const updatedCount = updatedRows.length;
      const sampleNames = updatedRows
        .slice(0, 3)
        .map((r) => r?.name || r?.phone || r?.id)
        .filter(Boolean);

      await recordAdminActivity({
        supabaseClient: supabase,
        tenantId: effectiveTenantId,
        actor: profile,
        category: "leads",
        action: "lead_updated",
        entityType: updatedCount === 1 ? "lead" : "leads",
        entityId: updatedCount === 1 ? String(updatedRows[0].id) : null,
        entityName:
          sampleNames.length > 0
            ? `${updatedCount} lead(s): ${sampleNames.join(", ")}`
            : `${updatedCount} lead(s)`,
        details: {
          updated_count: updatedCount,
          updated_fields: Object.keys(patch),
          lead_ids: updatedRows.slice(0, 20).map((r) => r.id),
        },
      });
    }

    return NextResponse.json({
      ok: true,
      updated_count: updatedRows.length,
      leads: updatedRows,
      lead: updatedRows.length === 1 ? updatedRows[0] : undefined,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update leads." },
      { status: 500 }
    );
  }
}

export async function DELETE(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const caller = await getCallerProfile(req, supabase);
    if (caller?.error) {
      return NextResponse.json(
        { error: caller.error },
        { status: caller.status || 401 }
      );
    }

    const { profile } = caller;
    const role = normalizeRole(profile?.role);
    const isGlobalStaff = GLOBAL_STAFF_ROLES.has(role);

    const { searchParams } = new URL(req.url);
    let body = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    let tenantId = resolveTenantScope(
      profile,
      body?.tenant_id || searchParams.get("tenant_id") || "",
      isGlobalStaff
    );
    const singleId =
      body?.lead_id ||
      body?.id ||
      searchParams.get("lead_id") ||
      searchParams.get("id") ||
      "";
    const targetIds =
      Array.isArray(body?.lead_ids) && body.lead_ids.length > 0
        ? body.lead_ids.filter(Boolean)
        : singleId
        ? [singleId]
        : [];

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "lead_id or lead_ids is required." },
        { status: 400 }
      );
    }

    const toDeleteRows = [];
    for (const idChunk of chunkArray(targetIds)) {
      let previewQuery = supabase
        .from("leads")
        .select("id, name, phone, project_id, tenant_id")
        .in("id", idChunk);
      if (tenantId) {
        previewQuery = previewQuery.eq("tenant_id", tenantId);
      }
      const { data: chunkRows = [], error: previewErr } = await previewQuery;
      if (previewErr) {
        return NextResponse.json({ error: previewErr.message }, { status: 400 });
      }
      if (Array.isArray(chunkRows)) {
        toDeleteRows.push(...chunkRows);
      }
    }

    if (!tenantId && toDeleteRows[0]?.tenant_id) {
      tenantId = toDeleteRows[0].tenant_id;
    }

    for (const idChunk of chunkArray(targetIds)) {
      let query = supabase.from("leads").delete().in("id", idChunk);
      if (tenantId) {
        query = query.eq("tenant_id", tenantId);
      }
      const { error } = await query;
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
    }

    const deletedCount =
      toDeleteRows.length > 0 ? toDeleteRows.length : targetIds.length;
    const sampleNames = toDeleteRows
      .slice(0, 3)
      .map((r) => r?.name || r?.phone || r?.id)
      .filter(Boolean);

    await recordAdminActivity({
      supabaseClient: supabase,
      tenantId,
      actor: profile,
      category: "leads",
      action: "leads_deleted",
      entityType: "leads",
      entityId: targetIds.length === 1 ? String(targetIds[0]) : null,
      entityName:
        sampleNames.length > 0
          ? `${deletedCount} lead(s): ${sampleNames.join(", ")}`
          : `${deletedCount} lead(s)`,
      details: {
        deleted_count: deletedCount,
        lead_ids: targetIds.slice(0, 20),
      },
    });

    return NextResponse.json({ ok: true, deleted_count: deletedCount });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete leads." },
      { status: 500 }
    );
  }
}
