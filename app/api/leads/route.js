import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import { recordAdminActivity } from "@/lib/activityTracker";
import {
  normalizeAndValidatePhone,
  normalizeAndValidateEmail,
  splitFullName as importedSplitFullName,
} from "@/lib/ingestHelpers";
import { fetchAllRows } from "@/lib/fetchAllRows";

export const dynamic = "force-dynamic";

const MAX_BATCH_SIZE = 500;

const GLOBAL_STAFF_ROLES = new Set([
  "billing",
  "support",
  "noc",
  "provisioning",
  "platform_ops",
]);

function splitFullNameSafe(fullName = "") {
  if (typeof importedSplitFullName === "function") {
    return importedSplitFullName(fullName);
  }
  const cleaned = String(fullName || "").trim();
  if (!cleaned) {
    return { first_name: "", last_name: "" };
  }
  const parts = cleaned.split(/\s+/);
  return {
    first_name: parts[0] || "",
    last_name: parts.slice(1).join(" ") || "",
  };
}

function isMissingCreatedByError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  const code = String(err?.code || "").toUpperCase();
  return (
    msg.includes("created_by") &&
    (code === "42703" ||
      code === "PGRST204" ||
      msg.includes("does not exist") ||
      msg.includes("schema cache"))
  );
}

function stripCreatedBy(payload) {
  if (Array.isArray(payload)) {
    return payload.map((row) => {
      const copy = { ...row };
      delete copy.created_by;
      return copy;
    });
  }
  const copy = { ...payload };
  delete copy.created_by;
  return copy;
}

function normalizeRole(role) {
  return String(role || "").trim().toLowerCase();
}

function isSuperAdminRole(role) {
  return normalizeRole(role) === "super_admin";
}

function isGlobalStaffRole(role) {
  return GLOBAL_STAFF_ROLES.has(normalizeRole(role));
}

function isAdminRole(role) {
  const r = normalizeRole(role);
  return r === "super_admin" || r === "tenant_admin" || r === "admin";
}

function isManagerRole(role) {
  const r = normalizeRole(role);
  return (
    r === "supervisor" ||
    r === "team_leader" ||
    r === "team_lead" ||
    r === "tl"
  );
}

function resolveTenantScope(profile, requestedTenantId) {
  if (isSuperAdminRole(profile?.role) || isGlobalStaffRole(profile?.role)) {
    return requestedTenantId || profile?.tenant_id || null;
  }
  return profile?.tenant_id || null;
}

async function getDescendantUserIds(supabase, rootUserId, tenantId) {
  const descendants = new Set();
  let frontier = [rootUserId];
  const visited = new Set([rootUserId]);

  while (frontier.length > 0) {
    let query = supabase
      .from("profiles")
      .select("id")
      .in("reports_to", frontier);

    if (tenantId) {
      query = query.eq("tenant_id", tenantId);
    }

    const { data, error } = await query;
    if (error || !Array.isArray(data) || data.length === 0) break;

    const nextFrontier = [];
    for (const row of data) {
      if (row?.id && !visited.has(row.id)) {
        visited.add(row.id);
        descendants.add(row.id);
        nextFrontier.push(row.id);
      }
    }
    frontier = nextFrontier;
  }

  return Array.from(descendants);
}

async function resolveAllowedUserIds(supabase, userId, role, tenantId) {
  if (isAdminRole(role) || isGlobalStaffRole(role)) {
    return null;
  }
  if (isManagerRole(role)) {
    const descendants = await getDescendantUserIds(supabase, userId, tenantId);
    return [userId, ...descendants];
  }
  return [userId];
}

async function validateTenantProjectAndAssignee(
  supabase,
  { tenantId, projectId, assignedTo, isSuperAdmin }
) {
  if (projectId) {
    const { data: proj, error: projErr } = await supabase
      .from("projects")
      .select("id, tenant_id")
      .eq("id", projectId)
      .maybeSingle();

    if (projErr) {
      return { ok: false, status: 400, error: projErr.message };
    }
    if (!proj) {
      return { ok: false, status: 400, error: "Campaign/project not found." };
    }
    if (
      !isSuperAdmin &&
      tenantId &&
      proj.tenant_id &&
      String(proj.tenant_id) !== String(tenantId)
    ) {
      return {
        ok: false,
        status: 403,
        error: "Campaign/project belongs to another tenant.",
      };
    }
  }

  if (assignedTo) {
    const { data: assignee, error: assigneeErr } = await supabase
      .from("profiles")
      .select("id, tenant_id")
      .eq("id", assignedTo)
      .maybeSingle();

    if (assigneeErr) {
      return { ok: false, status: 400, error: assigneeErr.message };
    }
    if (!assignee) {
      return { ok: false, status: 400, error: "Assigned user not found." };
    }
    if (
      !isSuperAdmin &&
      tenantId &&
      assignee.tenant_id &&
      String(assignee.tenant_id) !== String(tenantId)
    ) {
      return {
        ok: false,
        status: 403,
        error: "Assigned user belongs to another tenant.",
      };
    }
  }

  return { ok: true };
}

function buildLeadPayload(rawLead, { tenantId, projectId, createdBy }) {
  const nameSplit = splitFullNameSafe(rawLead?.full_name || rawLead?.name || "");
  const firstName =
    String(rawLead?.first_name ?? nameSplit.first_name ?? "").trim() || null;
  const lastName =
    String(rawLead?.last_name ?? nameSplit.last_name ?? "").trim() || null;
  const fullName =
    String(
      rawLead?.full_name ||
        rawLead?.name ||
        [firstName, lastName].filter(Boolean).join(" ") ||
        ""
    ).trim() || null;

  const phoneCheck = normalizeAndValidatePhone(rawLead?.phone ?? "");
  const emailCheck = normalizeAndValidateEmail(rawLead?.email ?? "");
  const rawAssignedTo = String(rawLead?.assigned_to || "").trim();
  const assignedTo = rawAssignedTo || createdBy || null;
  const rawProjectId = String(
    rawLead?.project_id || rawLead?.campaign_id || projectId || ""
  ).trim();
  const resolvedProjectId = rawProjectId || null;

  const customFields =
    rawLead?.custom_fields && typeof rawLead.custom_fields === "object"
      ? { ...rawLead.custom_fields }
      : {};

  if (
    rawLead?.prospect_type !== undefined &&
    rawLead?.prospect_type !== null &&
    String(rawLead.prospect_type).trim() !== ""
  ) {
    customFields.prospect_type = String(rawLead.prospect_type).trim();
  }

  const basePayload = {
    first_name: firstName,
    last_name: lastName,
    full_name: fullName,
    name: fullName,
    phone: phoneCheck.normalized,
    email: emailCheck.normalized,
    company: String(rawLead?.company || "").trim() || null,
    source: String(rawLead?.source || "manual").trim() || "manual",
    status: String(rawLead?.status || "new").trim() || "new",
    disposition: rawLead?.disposition || null,
    notes: rawLead?.notes ?? null,
    follow_up_at: rawLead?.follow_up_at || null,
    last_called_at: rawLead?.last_called_at || null,
    assigned_to: assignedTo,
    custom_fields: customFields,
    ...(resolvedProjectId
      ? { project_id: resolvedProjectId, campaign_id: resolvedProjectId }
      : {}),
    ...(tenantId ? { tenant_id: tenantId } : {}),
    ...(createdBy ? { created_by: createdBy } : {}),
  };

  return {
    payload: basePayload,
    phoneCheck,
    emailCheck,
  };
}

function canUserAccessLead(lead, { userId, role, tenantId, allowedUserIds }) {
  if (!lead) return false;
  if (!isSuperAdminRole(role) && !isGlobalStaffRole(role)) {
    if (tenantId && String(lead.tenant_id || "") !== String(tenantId)) {
      return false;
    }
  }
  if (isAdminRole(role) || isGlobalStaffRole(role)) {
    return true;
  }
  const createdByVal = lead.created_by ?? null;
  if (Array.isArray(allowedUserIds)) {
    return (
      allowedUserIds.includes(lead.assigned_to) ||
      (createdByVal !== null && allowedUserIds.includes(createdByVal))
    );
  }
  return (
    lead.assigned_to === userId ||
    (createdByVal !== null && createdByVal === userId)
  );
}

async function fetchExistingLeadsForIds(supabase, targetIds) {
  const primary = await supabase
    .from("leads")
    .select("id, tenant_id, assigned_to, created_by, full_name, phone")
    .in("id", targetIds);

  if (!primary.error) {
    return { data: primary.data || [], error: null };
  }

  if (isMissingCreatedByError(primary.error)) {
    const fallback = await supabase
      .from("leads")
      .select("id, tenant_id, assigned_to, full_name, phone")
      .in("id", targetIds);
    return {
      data: (fallback.data || []).map((row) => ({ ...row, created_by: null })),
      error: fallback.error,
    };
  }

  return { data: null, error: primary.error };
}

async function safeRecordActivity(entry) {
  try {
    await recordAdminActivity(entry);
  } catch {
    // Non-blocking audit log guard
  }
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
    if (caller?.error || !caller?.profile) {
      return NextResponse.json(
        { error: caller?.error || "Unauthorized" },
        { status: caller?.status || 401 }
      );
    }

    const { user, profile } = caller;
    const role = normalizeRole(profile?.role);
    const { searchParams } = new URL(req.url);
    const projectId =
      searchParams.get("project_id") || searchParams.get("campaign_id") || "";
    const requestedTenantId = searchParams.get("tenant_id") || "";
    const tenantId = resolveTenantScope(profile, requestedTenantId);
    const statusFilter = String(searchParams.get("status") || "").trim();
    const dispositionFilter = String(
      searchParams.get("disposition") || ""
    ).trim();
    const searchQuery = String(searchParams.get("search") || "")
      .trim()
      .toLowerCase();
    const rawLimit = searchParams.get("limit");
    const rawOffset = searchParams.get("offset");
    const fetchAll = searchParams.get("all") === "1";

    const allowedUserIds = await resolveAllowedUserIds(
      supabase,
      user.id,
      role,
      tenantId
    );

    const buildQuery = () => {
      let query = supabase
        .from("leads")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true });

      if (tenantId) query = query.eq("tenant_id", tenantId);
      if (projectId) query = query.eq("project_id", projectId);
      if (statusFilter && statusFilter !== "all") {
        query = query.eq("status", statusFilter);
      }
      if (dispositionFilter && dispositionFilter !== "all") {
        query = query.eq("disposition", dispositionFilter);
      }
      if (allowedUserIds) {
        query = query.in("assigned_to", allowedUserIds);
      }
      return query;
    };

    let rows = [];
    if (!fetchAll && rawLimit !== null) {
      const limit = Math.min(1000, Math.max(1, Number(rawLimit) || 100));
      const offset = Math.max(0, Number(rawOffset) || 0);
      const { data, error } = await buildQuery().range(
        offset,
        offset + limit - 1
      );
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      rows = data || [];
    } else {
      const { data, error } = await fetchAllRows((from, to) =>
        buildQuery().range(from, to)
      );
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      rows = data || [];
    }

    if (searchQuery) {
      rows = rows.filter((lead) => {
        const hay = [
          lead?.full_name,
          lead?.name,
          lead?.first_name,
          lead?.last_name,
          lead?.phone,
          lead?.email,
          lead?.company,
          lead?.status,
          lead?.disposition,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(searchQuery);
      });
    }

    return NextResponse.json({ ok: true, leads: rows });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load leads." },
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
    if (caller?.error || !caller?.profile) {
      return NextResponse.json(
        { error: caller?.error || "Unauthorized" },
        { status: caller?.status || 401 }
      );
    }

    const { user, profile } = caller;
    const role = normalizeRole(profile?.role);
    const isSuperAdmin = isSuperAdminRole(role);
    const body = await req.json().catch(() => ({}));
    const tenantId = resolveTenantScope(profile, body?.tenant_id);
    const defaultProjectId = body?.project_id || body?.campaign_id || null;

    const rawList = Array.isArray(body?.leads)
      ? body.leads
      : Array.isArray(body?.rows)
      ? body.rows
      : [body];

    if (rawList.length > MAX_BATCH_SIZE) {
      return NextResponse.json(
        {
          error: `Batch limit exceeded. Maximum ${MAX_BATCH_SIZE} leads per request.`,
        },
        { status: 400 }
      );
    }

    const allowedUserIds = await resolveAllowedUserIds(
      supabase,
      user.id,
      role,
      tenantId
    );
    const allowedSet = allowedUserIds ? new Set(allowedUserIds) : null;

    const validPayloads = [];
    const rejected = [];

    for (let idx = 0; idx < rawList.length; idx += 1) {
      const item = rawList[idx] || {};
      const { payload, phoneCheck, emailCheck } = buildLeadPayload(item, {
        tenantId,
        projectId: defaultProjectId,
        createdBy: user.id,
      });

      if (!phoneCheck.valid) {
        rejected.push({
          row: idx + 1,
          name: payload.full_name || "",
          phone: item?.phone || "",
          reason: phoneCheck.reason,
        });
        continue;
      }

      if (!emailCheck.valid) {
        rejected.push({
          row: idx + 1,
          name: payload.full_name || "",
          email: item?.email || "",
          reason: emailCheck.reason,
        });
        continue;
      }

      if (!isAdminRole(role) && !isGlobalStaffRole(role)) {
        if (allowedSet) {
          if (payload.assigned_to && !allowedSet.has(payload.assigned_to)) {
            payload.assigned_to = user.id;
          }
        } else {
          payload.assigned_to = user.id;
        }
      }

      const scopeCheck = await validateTenantProjectAndAssignee(supabase, {
        tenantId,
        projectId: payload.project_id || null,
        assignedTo: payload.assigned_to || null,
        isSuperAdmin,
      });

      if (!scopeCheck.ok) {
        rejected.push({
          row: idx + 1,
          name: payload.full_name || "",
          phone: item?.phone || "",
          reason: scopeCheck.error,
        });
        continue;
      }

      validPayloads.push(payload);
    }

    if (validPayloads.length === 0) {
      return NextResponse.json(
        {
          error: rejected[0]?.reason || "No valid leads to create.",
          rejected,
          inserted_count: 0,
        },
        { status: 400 }
      );
    }

    let insertResult = await supabase
      .from("leads")
      .insert(validPayloads)
      .select("*");

    if (insertResult.error && isMissingCreatedByError(insertResult.error)) {
      insertResult = await supabase
        .from("leads")
        .insert(stripCreatedBy(validPayloads))
        .select("*");
    }

    const { data: insertedRows, error: insErr } = insertResult;
    if (insErr) {
      return NextResponse.json({ error: insErr.message }, { status: 400 });
    }

    const insertedList = insertedRows || [];
    const firstLead = insertedList[0] || null;
    const isBulk = rawList.length > 1 || insertedList.length > 1;
    const logTenantId = firstLead?.tenant_id || tenantId || null;

    await safeRecordActivity({
      supabaseClient: supabase,
      tenantId: logTenantId,
      actor: profile,
      category: "leads",
      action: isBulk ? "leads_uploaded" : "lead_created",
      entityType: "lead",
      entityId: firstLead?.id || null,
      entityName: isBulk
        ? `${insertedList.length} leads`
        : firstLead?.full_name || firstLead?.phone || "Lead",
      details: {
        inserted_count: insertedList.length,
        rejected_count: rejected.length,
        campaign_id: defaultProjectId || firstLead?.project_id || null,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        lead: firstLead,
        leads: insertedList,
        inserted_count: insertedList.length,
        rejected,
      },
      { status: 201 }
    );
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
    if (caller?.error || !caller?.profile) {
      return NextResponse.json(
        { error: caller?.error || "Unauthorized" },
        { status: caller?.status || 401 }
      );
    }

    const { user, profile } = caller;
    const role = normalizeRole(profile?.role);
    const isSuperAdmin = isSuperAdminRole(role);
    const body = await req.json().catch(() => ({}));
    const tenantId = resolveTenantScope(profile, body?.tenant_id);

    const rawIds = Array.isArray(body?.lead_ids)
      ? body.lead_ids
      : Array.isArray(body?.ids)
      ? body.ids
      : body?.id
      ? [body.id]
      : [];

    const targetIds = Array.from(
      new Set(rawIds.map((id) => String(id || "").trim()).filter(Boolean))
    );

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "Lead id or lead_ids array is required." },
        { status: 400 }
      );
    }

    if (targetIds.length > MAX_BATCH_SIZE) {
      return NextResponse.json(
        {
          error: `Batch limit exceeded. Maximum ${MAX_BATCH_SIZE} leads per request.`,
        },
        { status: 400 }
      );
    }

    const allowedUserIds = await resolveAllowedUserIds(
      supabase,
      user.id,
      role,
      tenantId
    );

    const { data: existingLeads, error: fetchErr } = await fetchExistingLeadsForIds(
      supabase,
      targetIds
    );

    if (fetchErr) {
      return NextResponse.json({ error: fetchErr.message }, { status: 400 });
    }

    const authorizedIds = (existingLeads || [])
      .filter((lead) =>
        canUserAccessLead(lead, {
          userId: user.id,
          role,
          tenantId,
          allowedUserIds,
        })
      )
      .map((lead) => lead.id);

    if (authorizedIds.length === 0) {
      return NextResponse.json(
        { error: "No authorized leads found to update." },
        { status: 403 }
      );
    }

    const patch =
      body?.updates && typeof body.updates === "object" ? body.updates : body;

    const updateFields = {};
    if (patch?.status !== undefined) updateFields.status = patch.status;
    if (patch?.disposition !== undefined)
      updateFields.disposition = patch.disposition;
    if (patch?.notes !== undefined) updateFields.notes = patch.notes;
    if (patch?.follow_up_at !== undefined)
      updateFields.follow_up_at = patch.follow_up_at;
    if (patch?.last_called_at !== undefined)
      updateFields.last_called_at = patch.last_called_at;
    if (patch?.company !== undefined) updateFields.company = patch.company;

    if (patch?.email !== undefined) {
      const emailCheck = normalizeAndValidateEmail(patch.email);
      if (!emailCheck.valid) {
        return NextResponse.json(
          { error: emailCheck.reason },
          { status: 400 }
        );
      }
      updateFields.email = emailCheck.normalized;
    }

    if (patch?.phone !== undefined) {
      const phoneCheck = normalizeAndValidatePhone(patch.phone);
      if (!phoneCheck.valid) {
        return NextResponse.json(
          { error: phoneCheck.reason },
          { status: 400 }
        );
      }
      updateFields.phone = phoneCheck.normalized;
    }

    if (patch?.full_name !== undefined || patch?.name !== undefined) {
      const nextName = String(patch.full_name ?? patch.name ?? "").trim();
      const split = splitFullNameSafe(nextName);
      updateFields.full_name = nextName || null;
      updateFields.name = nextName || null;
      updateFields.first_name = split.first_name;
      updateFields.last_name = split.last_name;
    }

    if (patch?.custom_fields && typeof patch.custom_fields === "object") {
      updateFields.custom_fields = patch.custom_fields;
    }

    let nextAssignee = undefined;
    if (patch?.assigned_to !== undefined) {
      nextAssignee = patch.assigned_to ? String(patch.assigned_to).trim() : null;
      if (
        nextAssignee &&
        !isAdminRole(role) &&
        !isGlobalStaffRole(role) &&
        allowedUserIds &&
        !allowedUserIds.includes(nextAssignee)
      ) {
        return NextResponse.json(
          { error: "Cannot assign lead outside your team hierarchy." },
          { status: 403 }
        );
      }
      updateFields.assigned_to = nextAssignee;
    }

    let nextProj = undefined;
    if (patch?.project_id !== undefined || patch?.campaign_id !== undefined) {
      nextProj =
        String(patch.project_id ?? patch.campaign_id ?? "").trim() || null;
      updateFields.project_id = nextProj;
      updateFields.campaign_id = nextProj;
    }

    if (nextAssignee || nextProj) {
      const scopeCheck = await validateTenantProjectAndAssignee(supabase, {
        tenantId,
        projectId: nextProj || null,
        assignedTo: nextAssignee || null,
        isSuperAdmin,
      });
      if (!scopeCheck.ok) {
        return NextResponse.json(
          { error: scopeCheck.error },
          { status: scopeCheck.status || 400 }
        );
      }
    }

    if (Object.keys(updateFields).length === 0) {
      return NextResponse.json(
        { error: "No valid fields provided to update." },
        { status: 400 }
      );
    }

    const { data: updatedRows, error: updErr } = await supabase
      .from("leads")
      .update(updateFields)
      .in("id", authorizedIds)
      .select("*");

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 400 });
    }

    const list = updatedRows || [];
    return NextResponse.json({
      ok: true,
      lead: list[0] || null,
      leads: list,
      updated_count: list.length,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update lead." },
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
    if (caller?.error || !caller?.profile) {
      return NextResponse.json(
        { error: caller?.error || "Unauthorized" },
        { status: caller?.status || 401 }
      );
    }

    const { user, profile } = caller;
    const role = normalizeRole(profile?.role);
    const { searchParams } = new URL(req.url);
    const body = await req.json().catch(() => ({}));
    const tenantId = resolveTenantScope(
      profile,
      body?.tenant_id || searchParams.get("tenant_id") || ""
    );

    const rawIds = Array.isArray(body?.lead_ids)
      ? body.lead_ids
      : Array.isArray(body?.ids)
      ? body.ids
      : body?.id
      ? [body.id]
      : searchParams.get("id")
      ? [searchParams.get("id")]
      : [];

    const targetIds = Array.from(
      new Set(rawIds.map((id) => String(id || "").trim()).filter(Boolean))
    );

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "Lead id or lead_ids array is required." },
        { status: 400 }
      );
    }

    if (targetIds.length > MAX_BATCH_SIZE) {
      return NextResponse.json(
        {
          error: `Batch limit exceeded. Maximum ${MAX_BATCH_SIZE} leads per request.`,
        },
        { status: 400 }
      );
    }

    const allowedUserIds = await resolveAllowedUserIds(
      supabase,
      user.id,
      role,
      tenantId
    );

    const { data: existingLeads, error: fetchErr } = await fetchExistingLeadsForIds(
      supabase,
      targetIds
    );

    if (fetchErr) {
      return NextResponse.json({ error: fetchErr.message }, { status: 400 });
    }

    const authorizedLeads = (existingLeads || []).filter((lead) =>
      canUserAccessLead(lead, {
        userId: user.id,
        role,
        tenantId,
        allowedUserIds,
      })
    );

    const authorizedIds = authorizedLeads.map((l) => l.id);
    if (authorizedIds.length === 0) {
      return NextResponse.json(
        { error: "No authorized leads found to delete." },
        { status: 403 }
      );
    }

    const { error: delErr } = await supabase
      .from("leads")
      .delete()
      .in("id", authorizedIds);

    if (delErr) {
      return NextResponse.json({ error: delErr.message }, { status: 400 });
    }

    const firstLead = authorizedLeads[0] || null;
    await safeRecordActivity({
      supabaseClient: supabase,
      tenantId: firstLead?.tenant_id || tenantId || null,
      actor: profile,
      category: "leads",
      action: authorizedIds.length > 1 ? "leads_deleted" : "lead_deleted",
      entityType: "lead",
      entityId: firstLead?.id || null,
      entityName:
        authorizedIds.length > 1
          ? `${authorizedIds.length} leads`
          : firstLead?.full_name || firstLead?.phone || "Lead",
      details: {
        deleted_count: authorizedIds.length,
      },
    });

    return NextResponse.json({
      ok: true,
      deleted_ids: authorizedIds,
      deleted_count: authorizedIds.length,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete lead." },
      { status: 500 }
    );
  }
}
