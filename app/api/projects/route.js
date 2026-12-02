import { NextResponse } from "next/server";
import { getServiceSupabase, resolveAuthContext } from "@/lib/serverAuth";

const VIEW_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "supervisor",
  "team_leader",
  "manager",
  "agent",
  "billing",
  "support",
  "noc",
  "provisioning",
  "platform_ops",
]);
const MANAGE_ROLES = new Set(["super_admin", "tenant_admin", "admin"]);
const ARCHIVED_STATUSES = [
  "inactive",
  "archived",
  "closed",
  "completed",
  "disabled",
];

function isArchivedStatus(status) {
  return ARCHIVED_STATUSES.includes(
    String(status || "active").trim().toLowerCase()
  );
}

function getDescendants(profiles, rootId) {
  const allowed = new Set([rootId]);
  let added = true;
  while (added) {
    added = false;
    for (const p of profiles) {
      if (p.reports_to && allowed.has(p.reports_to) && !allowed.has(p.id)) {
        allowed.add(p.id);
        added = true;
      }
    }
  }
  return allowed;
}

function resolveTargetTenantId(req, auth, explicitTenantId = "") {
  const url = new URL(req.url);
  const queryTenantId = url.searchParams.get("tenant_id") || "";
  const candidate = String(explicitTenantId || queryTenantId || "").trim();

  if (auth.profile.role === "super_admin" || auth.isGlobalStaff) {
    return candidate || auth.profile.tenant_id || "";
  }
  return auth.profile.tenant_id || "";
}

function normalizeProjectRow(row) {
  return {
    ...row,
    hide_phone_numbers: Boolean(row?.hide_phone_numbers),
  };
}

export async function GET(req) {
  try {
    const auth = await resolveAuthContext(req);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    if (!VIEW_ROLES.has(auth.profile.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const svc = getServiceSupabase();
    const targetTenantId = resolveTargetTenantId(req, auth);

    const url = new URL(req.url);
    const includeArchivedParam = url.searchParams.get("include_archived");
    const statusFilter = (url.searchParams.get("status") || "").trim().toLowerCase();

    let query = svc
      .from("projects")
      .select("*")
      .order("created_at", { ascending: false });

    if (targetTenantId) {
      query = query.eq("tenant_id", targetTenantId);
    }

    const { data: allRows, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    let projects = (allRows || []).map(normalizeProjectRow);

    if (
      !MANAGE_ROLES.has(auth.profile.role) &&
      !auth.isGlobalStaff &&
      auth.profile.role !== "platform_ops"
    ) {
      let tenantProfilesQuery = svc.from("profiles").select("id, reports_to");
      if (targetTenantId) {
        tenantProfilesQuery = tenantProfilesQuery.eq("tenant_id", targetTenantId);
      } else if (auth.profile.tenant_id) {
        tenantProfilesQuery = tenantProfilesQuery.eq(
          "tenant_id",
          auth.profile.tenant_id
        );
      }
      const { data: tenantProfiles } = await tenantProfilesQuery;
      const allowedUserIds = getDescendants(
        tenantProfiles || [],
        auth.profile.id
      );

      let memberRows = [];
      const byProject = await svc
        .from("campaign_members")
        .select("project_id, user_id");
      if (!byProject.error && Array.isArray(byProject.data)) {
        memberRows = byProject.data.map((r) => ({
          project_id: r.project_id,
          user_id: r.user_id,
        }));
      } else {
        const byCampaign = await svc
          .from("campaign_members")
          .select("campaign_id, user_id");
        if (!byCampaign.error && Array.isArray(byCampaign.data)) {
          memberRows = byCampaign.data.map((r) => ({
            project_id: r.campaign_id,
            user_id: r.user_id,
          }));
        }
      }

      const allowedProjectIds = new Set(
        memberRows
          .filter((m) => allowedUserIds.has(m.user_id))
          .map((m) => m.project_id)
          .filter(Boolean)
      );

      let leadsQuery = svc.from("leads").select("project_id, assigned_to");
      if (targetTenantId) {
        leadsQuery = leadsQuery.eq("tenant_id", targetTenantId);
      }
      const { data: assignedLeads } = await leadsQuery;
      for (const l of assignedLeads || []) {
        if (l.assigned_to && allowedUserIds.has(l.assigned_to) && l.project_id) {
          allowedProjectIds.add(l.project_id);
        }
      }

      projects = projects.filter((p) => allowedProjectIds.has(p.id));
    }

    const totalCountAll = projects.length;

    if (statusFilter === "archived" || statusFilter === "inactive") {
      projects = projects.filter((p) => isArchivedStatus(p.status));
    } else if (statusFilter === "active") {
      projects = projects.filter((p) => !isArchivedStatus(p.status));
    } else if (includeArchivedParam !== "true") {
      projects = projects.filter((p) => !isArchivedStatus(p.status));
    }

    return NextResponse.json({
      projects,
      total_count_all: totalCountAll,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load projects" },
      { status: 500 }
    );
  }
}

export async function POST(req) {
  try {
    const auth = await resolveAuthContext(req);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    if (!MANAGE_ROLES.has(auth.profile.role)) {
      return NextResponse.json(
        { error: "Only Admin can create campaigns" },
        { status: 403 }
      );
    }

    const body = await req.json();
    const name = String(body?.name || "").trim();
    const description = String(body?.description || "").trim();
    const status = String(body?.status || "active").trim() || "active";
    const hidePhoneNumbers = Boolean(body?.hide_phone_numbers);

    if (!name) {
      return NextResponse.json(
        { error: "Campaign name is required" },
        { status: 400 }
      );
    }

    const targetTenantId = resolveTargetTenantId(req, auth, body?.tenant_id);
    if (!targetTenantId) {
      return NextResponse.json(
        { error: "Tenant context is required to create a campaign" },
        { status: 400 }
      );
    }

    const svc = getServiceSupabase();
    const basePayload = {
      tenant_id: targetTenantId,
      name,
      description: description || null,
      status,
      created_by: auth.profile.id,
    };

    let insertRes = await svc
      .from("projects")
      .insert({
        ...basePayload,
        hide_phone_numbers: hidePhoneNumbers,
      })
      .select("*")
      .single();

    if (
      insertRes.error &&
      String(insertRes.error.message || "")
        .toLowerCase()
        .includes("hide_phone_numbers")
    ) {
      insertRes = await svc
        .from("projects")
        .insert(basePayload)
        .select("*")
        .single();
    }

    if (insertRes.error) {
      return NextResponse.json(
        { error: insertRes.error.message },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { project: normalizeProjectRow(insertRes.data) },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to create project" },
      { status: 500 }
    );
  }
}

export async function PATCH(req) {
  try {
    const auth = await resolveAuthContext(req);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    if (!MANAGE_ROLES.has(auth.profile.role)) {
      return NextResponse.json(
        { error: "Only Admin can update campaigns" },
        { status: 403 }
      );
    }

    const body = await req.json();
    const id = String(body?.id || "").trim();
    if (!id) {
      return NextResponse.json(
        { error: "Campaign id is required" },
        { status: 400 }
      );
    }

    const svc = getServiceSupabase();
    const { data: existing, error: fetchErr } = await svc
      .from("projects")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json(
        { error: "Campaign not found" },
        { status: 404 }
      );
    }

    if (
      auth.profile.role !== "super_admin" &&
      !auth.isGlobalStaff &&
      existing.tenant_id !== auth.profile.tenant_id
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const updates = {};
    if (body?.name !== undefined) {
      const cleanName = String(body.name || "").trim();
      if (!cleanName) {
        return NextResponse.json(
          { error: "Campaign name cannot be empty" },
          { status: 400 }
        );
      }
      updates.name = cleanName;
    }
    if (body?.description !== undefined) {
      updates.description = String(body.description || "").trim() || null;
    }
    if (body?.status !== undefined) {
      updates.status = String(body.status || "active").trim() || "active";
    }
    if (body?.hide_phone_numbers !== undefined) {
      updates.hide_phone_numbers = Boolean(body.hide_phone_numbers);
    }

    let updateRes = await svc
      .from("projects")
      .update(updates)
      .eq("id", id)
      .select("*")
      .single();

    if (
      updateRes.error &&
      "hide_phone_numbers" in updates &&
      String(updateRes.error.message || "")
        .toLowerCase()
        .includes("hide_phone_numbers")
    ) {
      const { hide_phone_numbers: _omit, ...fallbackUpdates } = updates;
      updateRes = await svc
        .from("projects")
        .update(fallbackUpdates)
        .eq("id", id)
        .select("*")
        .single();
    }

    if (updateRes.error) {
      return NextResponse.json(
        { error: updateRes.error.message },
        { status: 400 }
      );
    }

    return NextResponse.json({ project: normalizeProjectRow(updateRes.data) });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update project" },
      { status: 500 }
    );
  }
}

export async function DELETE(req) {
  try {
    const auth = await resolveAuthContext(req);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    if (!["super_admin", "tenant_admin"].includes(auth.profile.role)) {
      return NextResponse.json(
        {
          error:
            "Only Super Admin or Tenant Admin can permanently delete a campaign",
        },
        { status: 403 }
      );
    }

    const url = new URL(req.url);
    const id = String(url.searchParams.get("id") || "").trim();
    if (!id) {
      return NextResponse.json(
        { error: "Campaign id is required" },
        { status: 400 }
      );
    }

    const svc = getServiceSupabase();
    const { data: existing, error: fetchErr } = await svc
      .from("projects")
      .select("id, tenant_id, name")
      .eq("id", id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json(
        { error: "Campaign not found" },
        { status: 404 }
      );
    }

    if (
      auth.profile.role !== "super_admin" &&
      existing.tenant_id !== auth.profile.tenant_id
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await svc.from("leads").delete().eq("project_id", id);
    await svc.from("call_fields").delete().eq("project_id", id);
    await svc.from("dispositions").delete().eq("project_id", id);
    await svc.from("campaign_members").delete().eq("project_id", id);

    const { error: delErr } = await svc.from("projects").delete().eq("id", id);
    if (delErr) {
      return NextResponse.json({ error: delErr.message }, { status: 400 });
    }

    return NextResponse.json({ deleted: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete project" },
      { status: 500 }
    );
  }
}
