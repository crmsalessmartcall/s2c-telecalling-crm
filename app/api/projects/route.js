import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import { HIERARCHY_ADMIN_ROLES, getDescendantUserIds } from "@/lib/hierarchy";
import { readGlobalCampaignDefaults } from "@/app/api/call-config/route";
import { recordAdminActivity } from "@/lib/activityTracker";
import { seedCampaignFromGlobalDefaults } from "@/lib/channelCore";
import { fetchAllRows } from "@/lib/fetchAllRows";

export const dynamic = "force-dynamic";

const FULL_ADMIN_ROLES = new Set(["super_admin", "tenant_admin", "admin"]);
const CREATE_CAMPAIGN_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "manager",
  "supervisor",
  "team_leader",
  "team_lead",
  "provisioning",
]);
const ARCHIVE_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "manager",
  "supervisor",
  "team_leader",
  "team_lead",
]);
const ARCHIVED_STATUSES = [
  "inactive",
  "archived",
  "closed",
  "completed",
  "disabled",
];

const GLOBAL_DEFAULTS_PROJECT_NAME = "__global_campaign_defaults__";
const DELETED_STATUS = "deleted";

function isDeletedProject(p) {
  return (
    String(p?.status || "").trim().toLowerCase() === DELETED_STATUS ||
    Boolean(p?.deleted_at)
  );
}

function normalizeRole(role) {
  return String(role || "").trim().toLowerCase();
}

function isArchivedStatus(status) {
  return ARCHIVED_STATUSES.includes(
    String(status || "active").trim().toLowerCase()
  );
}

function normalizeProjectRow(row) {
  return {
    ...row,
    hide_phone_numbers: Boolean(row?.hide_phone_numbers),
  };
}

function isSchemaColumnError(err, colName) {
  const msg = String(err?.message || "").toLowerCase();
  return (
    msg.includes(colName.toLowerCase()) &&
    (msg.includes("column") || msg.includes("schema cache"))
  );
}

async function safeInsertRows(supabase, table, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return { error: null };

  let currentRows = rows.map((r) => ({ ...r }));
  const optionalCols = [
    "campaign_id",
    "project_id",
    "secondary_options",
    "requires_followup",
    "is_displayed",
    "is_editable",
    "options",
    "field_type",
    "field_key",
    "key",
    "linked_dispositions",
    "fields",
    "category",
    "sender_id",
    "dlt_template_id",
    "template_id",
    "status",
    "is_active",
    "is_default",
    "from_name",
    "reply_to_email",
    "reply_to",
    "body",
    "content",
    "message",
    "subject",
    "variable_defaults",
    "variable_fallbacks",
    "default_placeholders",
    "fallback_values",
    "fallbacks",
    "variables",
    "created_by",
    "updated_at",
    "tenant_id",
  ];

  for (let attempt = 0; attempt <= optionalCols.length; attempt++) {
    const { error } = await supabase.from(table).insert(currentRows);
    if (!error) return { error: null };

    const badCol = optionalCols.find((col) => isSchemaColumnError(error, col));
    if (!badCol) return { error };

    currentRows = currentRows.map((row) => {
      const copy = { ...row };
      delete copy[badCol];
      return copy;
    });
  }
  return { error: null };
}

async function ensureCreatorCampaignMember(supabase, projectId, userId, tenantId) {
  if (!supabase || !projectId || !userId) return;

  const baseRow = {
    user_id: userId,
    ...(tenantId ? { tenant_id: tenantId } : {}),
  };

  const candidates = [
    { ...baseRow, project_id: projectId, campaign_id: projectId },
    { ...baseRow, project_id: projectId },
    { ...baseRow, campaign_id: projectId },
  ];

  for (const row of candidates) {
    const conflictTarget =
      "project_id" in row && "campaign_id" in row
        ? "project_id,user_id"
        : "project_id" in row
        ? "project_id,user_id"
        : "campaign_id,user_id";

    const { error } = await supabase
      .from("campaign_members")
      .upsert(row, { onConflict: conflictTarget });

    if (!error) return;

    const { error: insertErr } = await supabase
      .from("campaign_members")
      .insert(row);
    if (!insertErr) return;

    if (
      !isSchemaColumnError(error, "project_id") &&
      !isSchemaColumnError(error, "campaign_id") &&
      !isSchemaColumnError(error, "tenant_id")
    ) {
      return;
    }
  }
}

async function seedNewCampaignDefaults(
  supabase,
  projectId,
  tenantId,
  projectName,
  createdBy = null
) {
  if (!supabase || !projectId || !tenantId) return null;

  const globalDefaults = await readGlobalCampaignDefaults(supabase);
  const hydratedDefaults = {
    ...globalDefaults,
    whatsapp_templates: (globalDefaults?.whatsapp_templates || []).map((tpl) =>
      tpl && typeof tpl === "object"
        ? {
            ...tpl,
            body: String(tpl.body || "").replace(
              /\{\{campaign_name\}\}/g,
              projectName || ""
            ),
          }
        : tpl
    ),
  };

  const result = await seedCampaignFromGlobalDefaults({
    supabase,
    globalDefaults: hydratedDefaults,
    tenantId,
    projectId,
    createdBy,
    insertRowFn: (table, row) => safeInsertRows(supabase, table, [row]),
  });

  return result?.seeded || null;
}

async function getVisibleProjectIdsForHierarchy(
  supabase,
  tenantId,
  callerProfile
) {
  const role = normalizeRole(callerProfile?.role);
  if (!tenantId || HIERARCHY_ADMIN_ROLES.has(role)) {
    return null;
  }

  const [{ data: profiles }, { data: members }, { data: assignedLeads }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("id, reports_to")
        .eq("tenant_id", tenantId),
      supabase.from("campaign_members").select("*"),
      fetchAllRows((from, to) =>
        supabase
          .from("leads")
          .select("id, project_id, assigned_to")
          .eq("tenant_id", tenantId)
          .order("id", { ascending: true })
          .range(from, to)
      ),
    ]);

  const allowedUserIds = getDescendantUserIds(profiles || [], callerProfile.id);
  const visibleProjectIds = new Set();

  for (const m of members || []) {
    const projId = m?.project_id || m?.campaign_id;
    if (projId && m?.user_id && allowedUserIds.has(String(m.user_id))) {
      visibleProjectIds.add(String(projId));
    }
  }
  for (const l of assignedLeads || []) {
    if (
      l?.project_id &&
      l?.assigned_to &&
      allowedUserIds.has(String(l.assigned_to))
    ) {
      visibleProjectIds.add(String(l.project_id));
    }
  }

  return visibleProjectIds;
}

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured" },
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

    const role = normalizeRole(caller?.profile?.role);
    if (role === "platform_ops") {
      return NextResponse.json(
        { error: "Not authorized for campaigns" },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const requestedTenantId = searchParams.get("tenant_id");
    const includeArchivedParam = searchParams.get("include_archived");
    const statusFilter = (searchParams.get("status") || "")
      .trim()
      .toLowerCase();

    const targetTenantId =
      role === "super_admin" && requestedTenantId
        ? requestedTenantId
        : caller.profile.tenant_id;

    let query = supabase
      .from("projects")
      .select("*")
      .order("created_at", { ascending: false });

    if (targetTenantId) {
      query = query.eq("tenant_id", targetTenantId);
    } else if (role !== "super_admin") {
      return NextResponse.json(
        { error: "No tenant assigned to user" },
        { status: 400 }
      );
    }

    const { data: projects, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const allProjects = (projects || [])
      .filter((p) => p?.name !== GLOBAL_DEFAULTS_PROJECT_NAME)
      .filter((p) => !isDeletedProject(p))
      .map(normalizeProjectRow);

    const allowedProjectIds = await getVisibleProjectIdsForHierarchy(
      supabase,
      targetTenantId,
      caller.profile
    );

    let filteredProjects =
      allowedProjectIds === null
        ? allProjects
        : allProjects.filter(
            (p) =>
              allowedProjectIds.has(String(p.id)) ||
              String(p.created_by || "") === String(caller.profile.id)
          );

    const totalCountAll = filteredProjects.length;

    if (statusFilter === "archived" || statusFilter === "inactive") {
      filteredProjects = filteredProjects.filter((p) =>
        isArchivedStatus(p.status)
      );
    } else if (statusFilter === "active") {
      filteredProjects = filteredProjects.filter(
        (p) => !isArchivedStatus(p.status)
      );
    } else if (
      includeArchivedParam !== "true" &&
      includeArchivedParam !== "1" &&
      statusFilter !== "all"
    ) {
      filteredProjects = filteredProjects.filter(
        (p) => !isArchivedStatus(p.status)
      );
    }

    return NextResponse.json({
      projects: filteredProjects,
      total_count_all: totalCountAll,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Server error" },
      { status: 500 }
    );
  }
}

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured" },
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

    const role = normalizeRole(caller?.profile?.role);
    if (!CREATE_CAMPAIGN_ROLES.has(role)) {
      return NextResponse.json(
        {
          error:
            "Only admin, manager, supervisor, or team leader can create campaigns",
        },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const name = String(body.name || "").trim();
    const description = String(body.description || "").trim();
    const status = String(body.status || "active").trim() || "active";
    const hidePhoneNumbers = Boolean(body.hide_phone_numbers);
    const isCopiedCampaign = Boolean(
      body.is_copy || body.copy_from_project_id || body.source_project_id
    );
    const tenantId =
      role === "super_admin" && body.tenant_id
        ? body.tenant_id
        : caller.profile.tenant_id;

    if (!name) {
      return NextResponse.json(
        { error: "Campaign name is required" },
        { status: 400 }
      );
    }
    if (!tenantId) {
      return NextResponse.json(
        { error: "tenant_id is required" },
        { status: 400 }
      );
    }

    const basePayload = {
      tenant_id: tenantId,
      name,
      description: description || null,
      status,
      created_by: caller.profile.id,
    };

    let insertRes = await supabase
      .from("projects")
      .insert({
        ...basePayload,
        hide_phone_numbers: hidePhoneNumbers,
      })
      .select()
      .single();

    if (
      insertRes.error &&
      String(insertRes.error.message || "")
        .toLowerCase()
        .includes("hide_phone_numbers")
    ) {
      insertRes = await supabase
        .from("projects")
        .insert(basePayload)
        .select()
        .single();
    }

    if (insertRes.error) {
      return NextResponse.json(
        { error: insertRes.error.message },
        { status: 400 }
      );
    }

    const createdProject = normalizeProjectRow(insertRes.data);

    if (createdProject?.id && caller?.profile?.id) {
      await ensureCreatorCampaignMember(
        supabase,
        createdProject.id,
        caller.profile.id,
        tenantId
      );
    }

    let seededSummary = null;
    if (!isCopiedCampaign) {
      seededSummary = await seedNewCampaignDefaults(
        supabase,
        createdProject.id,
        tenantId,
        createdProject.name,
        caller?.profile?.id || null
      );
    }

    await recordAdminActivity({
      supabaseClient: supabase,
      tenantId: createdProject.tenant_id || tenantId,
      actor: caller.profile,
      category: "campaign",
      action: "campaign_created",
      entityType: "campaign",
      entityId: createdProject.id,
      entityName: createdProject.name,
      details: {
        status: createdProject.status || "active",
        hide_phone_numbers: createdProject.hide_phone_numbers,
        is_copied: isCopiedCampaign,
        ...(seededSummary ? { seeded: seededSummary } : {}),
      },
    });

    return NextResponse.json(
      { project: createdProject, id: createdProject.id },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Server error" },
      { status: 500 }
    );
  }
}

export async function PATCH(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured" },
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

    const role = normalizeRole(caller?.profile?.role);
    if (!ARCHIVE_ROLES.has(role)) {
      return NextResponse.json(
        { error: "Not authorized to update campaigns" },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const body = await req.json().catch(() => ({}));
    const projectId =
      body.id ||
      body.project_id ||
      body.campaign_id ||
      searchParams.get("id") ||
      searchParams.get("project_id");

    if (!projectId) {
      return NextResponse.json(
        { error: "Campaign id is required" },
        { status: 400 }
      );
    }

    const { data: existing, error: fetchErr } = await supabase
      .from("projects")
      .select("*")
      .eq("id", projectId)
      .maybeSingle();

    if (fetchErr) {
      return NextResponse.json({ error: fetchErr.message }, { status: 400 });
    }
    if (!existing) {
      return NextResponse.json(
        { error: "Campaign not found" },
        { status: 404 }
      );
    }

    if (
      role !== "super_admin" &&
      existing.tenant_id !== caller.profile.tenant_id
    ) {
      return NextResponse.json(
        { error: "Not authorized for this campaign" },
        { status: 403 }
      );
    }

    if (!HIERARCHY_ADMIN_ROLES.has(role)) {
      const allowedProjectIds = await getVisibleProjectIdsForHierarchy(
        supabase,
        existing.tenant_id,
        caller.profile
      );
      const isCreator =
        String(existing.created_by || "") === String(caller.profile.id);
      if (
        !isCreator &&
        (!allowedProjectIds || !allowedProjectIds.has(String(projectId)))
      ) {
        return NextResponse.json(
          { error: "You are not assigned to this campaign or its team" },
          { status: 403 }
        );
      }
    }

    const updates = {};
    if (typeof body.status === "string" && body.status.trim()) {
      updates.status = body.status.trim().toLowerCase();
    } else if (typeof body.archived === "boolean") {
      updates.status = body.archived ? "archived" : "active";
    } else if (typeof body.is_archived === "boolean") {
      updates.status = body.is_archived ? "archived" : "active";
    } else if (body.action === "archive" || body.mode === "archive") {
      updates.status = "archived";
    } else if (
      body.action === "unarchive" ||
      body.action === "activate" ||
      body.action === "restore"
    ) {
      updates.status = "active";
    }

    if (HIERARCHY_ADMIN_ROLES.has(role) || ARCHIVE_ROLES.has(role)) {
      if (typeof body.name === "string" && body.name.trim()) {
        updates.name = body.name.trim();
      }
      if (body.description !== undefined) {
        updates.description =
          body.description === null ? null : String(body.description).trim();
      }
      if (typeof body.hide_phone_numbers === "boolean") {
        updates.hide_phone_numbers = body.hide_phone_numbers;
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: "No valid fields provided to update" },
        { status: 400 }
      );
    }

    let updateRes = await supabase
      .from("projects")
      .update(updates)
      .eq("id", projectId)
      .select()
      .single();

    if (
      updateRes.error &&
      "hide_phone_numbers" in updates &&
      String(updateRes.error.message || "")
        .toLowerCase()
        .includes("hide_phone_numbers")
    ) {
      const { hide_phone_numbers: _omit, ...fallbackUpdates } = updates;
      updateRes = await supabase
        .from("projects")
        .update(fallbackUpdates)
        .eq("id", projectId)
        .select()
        .single();
    }

    if (updateRes.error) {
      return NextResponse.json(
        { error: updateRes.error.message },
        { status: 400 }
      );
    }

    const updatedProject = normalizeProjectRow(updateRes.data);
    const wasArchived = isArchivedStatus(existing.status);
    const nowArchived = isArchivedStatus(updatedProject.status);

    await recordAdminActivity({
      supabaseClient: supabase,
      tenantId:
        updatedProject.tenant_id || existing.tenant_id || caller.profile.tenant_id,
      actor: caller.profile,
      category: "campaign",
      action:
        !wasArchived && nowArchived
          ? "campaign_archived"
          : wasArchived && !nowArchived
          ? "campaign_restored"
          : "campaign_updated",
      entityType: "campaign",
      entityId: updatedProject.id,
      entityName: updatedProject.name,
      details: {
        previous_status: existing.status || "active",
        new_status: updatedProject.status || "active",
      },
    });

    return NextResponse.json({ project: updatedProject });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Server error" },
      { status: 500 }
    );
  }
}

export async function DELETE(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured" },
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

    const role = normalizeRole(caller?.profile?.role);
    if (!FULL_ADMIN_ROLES.has(role)) {
      return NextResponse.json(
        { error: "Only admin can delete campaigns" },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const body = await req.json().catch(() => ({}));
    const projectId =
      searchParams.get("id") ||
      searchParams.get("project_id") ||
      searchParams.get("campaign_id") ||
      body.id ||
      body.project_id ||
      body.campaign_id;

    if (!projectId) {
      return NextResponse.json(
        { error: "Campaign id is required" },
        { status: 400 }
      );
    }

    const { data: existing, error: fetchErr } = await supabase
      .from("projects")
      .select("id, name, tenant_id, status")
      .eq("id", projectId)
      .maybeSingle();

    if (fetchErr) {
      return NextResponse.json({ error: fetchErr.message }, { status: 400 });
    }
    if (!existing) {
      return NextResponse.json(
        { error: "Campaign not found" },
        { status: 404 }
      );
    }

    if (
      role !== "super_admin" &&
      existing.tenant_id !== caller.profile.tenant_id
    ) {
      return NextResponse.json(
        { error: "Not authorized for this campaign" },
        { status: 403 }
      );
    }

    if (existing.name === GLOBAL_DEFAULTS_PROJECT_NAME) {
      return NextResponse.json(
        { error: "Global campaign defaults cannot be deleted" },
        { status: 400 }
      );
    }

    // SOFT DELETE: a hard DELETE on "projects" cascades into leads, call_logs,
    // templates, members, etc. On a large tenant that one statement can lock
    // tables for minutes and make the whole database unresponsive.
    // We only flag the row here; data can be purged later with a batched job.
    const nowIso = new Date().toISOString();
    const attempts = [
      { status: DELETED_STATUS, deleted_at: nowIso, deleted_by: caller.profile.id },
      { status: DELETED_STATUS, deleted_at: nowIso },
      { status: DELETED_STATUS },
      { status: "archived" }, // fallback if a CHECK constraint rejects "deleted"
    ];

    let delErr = null;
    let appliedStatus = DELETED_STATUS;
    for (const patch of attempts) {
      const { error } = await supabase
        .from("projects")
        .update(patch)
        .eq("id", projectId);
      if (!error) {
        delErr = null;
        appliedStatus = patch.status;
        break;
      }
      delErr = error;
      const msg = String(error.message || "").toLowerCase();
      const retryable =
        msg.includes("column") ||
        msg.includes("schema cache") ||
        msg.includes("check constraint") ||
        msg.includes("invalid input value");
      if (!retryable) break;
    }

    if (delErr) {
      return NextResponse.json({ error: delErr.message }, { status: 400 });
    }

    await recordAdminActivity({
      supabaseClient: supabase,
      tenantId: existing.tenant_id || caller.profile.tenant_id,
      actor: caller.profile,
      category: "campaign",
      action: "campaign_deleted",
      entityType: "campaign",
      entityId: projectId,
      entityName: existing.name || projectId,
      details: {
        previous_status: existing.status || "active",
        mode: "soft_delete",
        applied_status: appliedStatus,
      },
    });

    return NextResponse.json({
      ok: true,
      deleted_id: projectId,
      mode: "soft_delete",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Server error" },
      { status: 500 }
    );
  }
}
