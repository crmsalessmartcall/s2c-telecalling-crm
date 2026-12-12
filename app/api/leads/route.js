import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import { recordAdminActivity } from "@/lib/activityTracker";
import { normalizeAndValidatePhone } from "@/lib/ingestHelpers";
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

// Local helper: lib/ingestHelpers.js does not export an email validator, which
// caused "normalizeAndValidateEmail is not a function" on every lead save.
// An empty email is allowed (valid, normalized = null).
function normalizeAndValidateEmail(rawEmail) {
  const email = String(rawEmail ?? "").trim().toLowerCase();
  if (!email) return { valid: true, normalized: null, reason: "" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, normalized: email, reason: "Invalid email address" };
  }
  return { valid: true, normalized: email, reason: "" };
}

function splitFullNameSafe(fullName = "") {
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

// Optional lead columns. Different Supabase projects have different columns
// (e.g. "Could not find the 'first_name' column of 'leads' in the schema
// cache"). If the database rejects one of these, drop it and retry, so saving a
// lead never fails just because an optional column does not exist.
const OPTIONAL_LEAD_COLUMNS = new Set([
  "first_name",
  "last_name",
  "full_name",
  "company",
  "campaign_id",
  "created_by",
]);

function missingColumnFromError(err) {
  const msg = String(err?.message || "");
  const m =
    msg.match(/Could not find the '([^']+)' column/i) ||
    msg.match(/column "?(?:leads\.)?([a-z_]+)"? (?:of relation "?leads"? )?does not exist/i) ||
    msg.match(/leads\.([a-z_]+) does not exist/i);
  return m ? m[1] : null;
}

function stripColumnFrom(payload, column) {
  if (Array.isArray(payload)) {
    return payload.map((row) => {
      const copy = { ...row };
      delete copy[column];
      return copy;
    });
  }
  const copy = { ...payload };
  delete copy[column];
  return copy;
}

async function runWithColumnFallback(run, payload) {
  let current = payload;
  let res = await run(current);
  for (let i = 0; i < 8 && res.error; i += 1) {
    const col = missingColumnFromError(res.error);
    if (!col || !OPTIONAL_LEAD_COLUMNS.has(col)) break;
    current = stripColumnFrom(current, col);
    res = await run(current);
  }
  return res;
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
      .in("reports_to", frontier); // real column name (was reporting_manager_id, which does not exist)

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

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Campaigns (projects) the given users are members of. Used so supervisors,
// team leaders and agents still see UNASSIGNED leads of their own campaigns.
async function getMemberProjectIds(supabase, userIds, tenantId) {
  const ids = (userIds || []).filter((id) => UUID_RE.test(String(id)));
  if (ids.length === 0) return [];
  let query = supabase
    .from("campaign_members")
    .select("project_id")
    .in("user_id", ids);
  if (tenantId) query = query.eq("tenant_id", tenantId);
  const { data, error } = await query;
  if (error) return [];
  return Array.from(
    new Set((data || []).map((r) => r?.project_id).filter(Boolean))
  );
}

// SECURITY: returns the project ids that do NOT belong to the tenant.
// super_admin / global staff (or no tenant) are not restricted.
async function findForeignProjectIds(supabase, projectIds, tenantId, role) {
  if (!tenantId || isSuperAdminRole(role) || isGlobalStaffRole(role)) {
    return new Set();
  }
  const wanted = Array.from(
    new Set((projectIds || []).map((x) => String(x || "").trim()).filter(Boolean))
  );
  if (wanted.length === 0) return new Set();
  const valid = wanted.filter((id) => UUID_RE.test(id));
  const ok = new Set();
  if (valid.length > 0) {
    const { data, error } = await supabase
      .from("projects")
      .select("id, tenant_id")
      .in("id", valid);
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      if (String(row.tenant_id || "") === String(tenantId)) ok.add(String(row.id));
    }
  }
  return new Set(wanted.filter((id) => !ok.has(id)));
}

function canonicalRole(role) {
  const r = normalizeRole(role);
  if (r === "sv") return "supervisor";
  if (r === "team_lead" || r === "tl") return "team_leader";
  if (r === "telecaller" || r === "executive") return "agent";
  if (r === "admin") return "tenant_admin";
  return r;
}

// Who may receive leads from whom (a user may always keep a lead for themself
// if their own role can make calls):
//   Tenant Admin / Super Admin / global staff -> Supervisor, Team Leader, Agent
//   Supervisor  -> Team Leader, Agent (and themself)
//   Team Leader -> Agent (and themself)
//   Agent       -> themself only
const CALLING_ROLES = new Set(["supervisor", "team_leader", "agent"]);
const ASSIGNABLE_BY_CALLER = {
  tenant_admin: ["supervisor", "team_leader", "agent"],
  super_admin: ["supervisor", "team_leader", "agent"],
  supervisor: ["team_leader", "agent"],
  team_leader: ["agent"],
  agent: [],
};

// Returns a Map(assigneeId -> error message) for assignees the caller may NOT
// give a lead to. Leads can never be assigned to Tenant Admin.
async function findBlockedAssignees(supabase, assigneeIds, callerId, callerRole) {
  const valid = Array.from(
    new Set((assigneeIds || []).map((x) => String(x || "").trim()).filter(Boolean))
  ).filter((id) => UUID_RE.test(id));
  const blocked = new Map();
  if (valid.length === 0) return blocked;

  const { data, error } = await supabase
    .from("profiles")
    .select("id, role")
    .in("id", valid);
  if (error) throw new Error(error.message);

  const cRole = canonicalRole(callerRole);
  const allowedRoles = new Set(
    ASSIGNABLE_BY_CALLER[cRole] ||
      (isGlobalStaffRole(cRole) ? ASSIGNABLE_BY_CALLER.tenant_admin : [])
  );

  for (const row of data || []) {
    const id = String(row.id);
    const targetRole = canonicalRole(row.role);
    if (targetRole === "tenant_admin" || targetRole === "super_admin" || !CALLING_ROLES.has(targetRole)) {
      blocked.set(id, "Leads cannot be allocated or assigned to Tenant Admin.");
      continue;
    }
    const isSelf = id === String(callerId) && CALLING_ROLES.has(cRole);
    if (!isSelf && !allowedRoles.has(targetRole)) {
      blocked.set(
        id,
        cRole === "team_leader"
          ? "Team Leader can transfer leads only to themself or an Agent."
          : cRole === "supervisor"
          ? "Supervisor can transfer leads only to themself, a Team Leader or an Agent."
          : "You are not allowed to assign leads to this user."
      );
    }
  }
  // Ids that are not profiles at all are rejected by the tenant check below.
  return blocked;
}

// Project ids where the given users already have assigned leads. Treated like
// campaign membership, so an agent who works a campaign also sees that
// campaign's unassigned leads in Pending Calls.
async function getAssignedLeadProjectIds(supabase, userIds, tenantId) {
  const ids = (userIds || []).filter((id) => UUID_RE.test(String(id)));
  if (ids.length === 0) return [];
  let query = supabase
    .from("leads")
    .select("project_id")
    .in("assigned_to", ids)
    .not("project_id", "is", null)
    .limit(1000);
  if (tenantId) query = query.eq("tenant_id", tenantId);
  const { data, error } = await query;
  if (error) return [];
  return Array.from(new Set((data || []).map((r) => r?.project_id).filter(Boolean)));
}

// SECURITY: returns the assignee ids that are NOT profiles of the tenant.
async function findForeignAssigneeIds(supabase, assigneeIds, tenantId, role) {
  if (!tenantId || isSuperAdminRole(role) || isGlobalStaffRole(role)) {
    return new Set();
  }
  const wanted = Array.from(
    new Set((assigneeIds || []).map((x) => String(x || "").trim()).filter(Boolean))
  );
  if (wanted.length === 0) return new Set();
  const valid = wanted.filter((id) => UUID_RE.test(id));
  const ok = new Set();
  if (valid.length > 0) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id")
      .in("id", valid)
      .eq("tenant_id", tenantId);
    if (error) throw new Error(error.message);
    for (const row of data || []) ok.add(String(row.id));
  }
  return new Set(wanted.filter((id) => !ok.has(id)));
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

function buildLeadPayload(rawLead, { tenantId, projectId, createdBy, creatorRole }) {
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
  // Tenant Admin / Super Admin / global staff never make calls, so a lead they
  // create without choosing an assignee stays UNASSIGNED (it used to be
  // assigned to the admin who uploaded it).
  const creatorCannotOwnLeads =
    isAdminRole(creatorRole) || isGlobalStaffRole(creatorRole);
  const assignedTo =
    rawAssignedTo || (creatorCannotOwnLeads ? null : createdBy) || null;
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

function canUserAccessLead(
  lead,
  { userId, role, tenantId, allowedUserIds, allowUnassigned = false }
) {
  if (!lead) return false;
  if (!isSuperAdminRole(role) && !isGlobalStaffRole(role)) {
    if (tenantId && String(lead.tenant_id || "") !== String(tenantId)) {
      return false;
    }
  }
  if (isAdminRole(role) || isGlobalStaffRole(role)) {
    return true;
  }
  // Unassigned leads are a shared pool: any caller of the same tenant may pick
  // one up (assign it to themselves) or update it. Never used for delete.
  if (allowUnassigned && !lead.assigned_to) {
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
    .select("id, tenant_id, assigned_to, created_by, name, phone")
    .in("id", targetIds);

  if (!primary.error) {
    return { data: primary.data || [], error: null };
  }

  if (isMissingCreatedByError(primary.error)) {
    const fallback = await supabase
      .from("leads")
      .select("id, tenant_id, assigned_to, name, phone")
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

    // Non-admin roles: own/team leads PLUS unassigned leads in campaigns the
    // team belongs to (this is how the pool of unassigned leads worked before).
    const [memberIds, workedProjectIds] = allowedUserIds
      ? await Promise.all([
          getMemberProjectIds(supabase, allowedUserIds, tenantId),
          getAssignedLeadProjectIds(supabase, allowedUserIds, tenantId),
        ])
      : [[], []];
    const memberProjectIds = Array.from(new Set([...memberIds, ...workedProjectIds]));
    const safeAllowedIds = (allowedUserIds || []).filter((id) =>
      UUID_RE.test(String(id))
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
        const clauses = [];
        if (safeAllowedIds.length > 0) {
          clauses.push(`assigned_to.in.(${safeAllowedIds.join(",")})`);
        }
        if (memberProjectIds.length > 0) {
          clauses.push(
            `and(assigned_to.is.null,project_id.in.(${memberProjectIds.join(",")}))`
          );
        }
        // No ids at all -> match nothing instead of everything.
        query = clauses.length
          ? query.or(clauses.join(","))
          : query.eq("assigned_to", "00000000-0000-0000-0000-000000000000");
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
        creatorRole: role,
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

      validPayloads.push(payload);
    }

    // SECURITY: every project and assignee must belong to the caller's tenant.
    if (validPayloads.length > 0) {
      const foreignProjects = await findForeignProjectIds(
        supabase,
        validPayloads.map((p) => p.project_id).filter(Boolean),
        tenantId,
        role
      );
      const foreignAssignees = await findForeignAssigneeIds(
        supabase,
        validPayloads.map((p) => p.assigned_to).filter(Boolean),
        tenantId,
        role
      );
      const blockedAssignees = await findBlockedAssignees(
        supabase,
        validPayloads.map((p) => p.assigned_to).filter(Boolean),
        user.id,
        role
      );
      for (let i = validPayloads.length - 1; i >= 0; i -= 1) {
        const p = validPayloads[i];
        if (p.assigned_to && blockedAssignees.has(String(p.assigned_to))) {
          rejected.push({
            row: i + 1,
            name: p.full_name || "",
            phone: p.phone || "",
            reason: blockedAssignees.get(String(p.assigned_to)),
          });
          validPayloads.splice(i, 1);
        }
      }
      if (foreignProjects.size > 0 || foreignAssignees.size > 0) {
        for (let i = validPayloads.length - 1; i >= 0; i -= 1) {
          const p = validPayloads[i];
          const badProject = p.project_id && foreignProjects.has(String(p.project_id));
          const badAssignee = p.assigned_to && foreignAssignees.has(String(p.assigned_to));
          if (badProject || badAssignee) {
            rejected.push({
              row: i + 1,
              name: p.full_name || "",
              phone: p.phone || "",
              reason: badProject
                ? "Campaign not found in your workspace."
                : "Assignee not found in your workspace.",
            });
            validPayloads.splice(i, 1);
          }
        }
      }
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

    const insertResult = await runWithColumnFallback(
      (rows) => supabase.from("leads").insert(rows).select("*"),
      validPayloads
    );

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
        : firstLead?.name || firstLead?.full_name || firstLead?.phone || "Lead",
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
          allowUnassigned: true,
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
    if (patch?.is_closed !== undefined) updateFields.is_closed = Boolean(patch.is_closed);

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

    if (patch?.assigned_to !== undefined) {
      const nextAssignee = patch.assigned_to
        ? String(patch.assigned_to).trim()
        : null;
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
      if (nextAssignee) {
        const blocked = await findBlockedAssignees(
          supabase,
          [nextAssignee],
          user.id,
          role
        );
        if (blocked.size > 0) {
          return NextResponse.json(
            { error: Array.from(blocked.values())[0] },
            { status: 400 }
          );
        }
        const foreign = await findForeignAssigneeIds(
          supabase,
          [nextAssignee],
          tenantId,
          role
        );
        if (foreign.size > 0) {
          return NextResponse.json(
            { error: "Assignee not found in your workspace." },
            { status: 403 }
          );
        }
      }
      updateFields.assigned_to = nextAssignee;
    }

    if (patch?.project_id !== undefined || patch?.campaign_id !== undefined) {
      const nextProj =
        String(patch.project_id ?? patch.campaign_id ?? "").trim() || null;
      if (nextProj) {
        const foreign = await findForeignProjectIds(
          supabase,
          [nextProj],
          tenantId,
          role
        );
        if (foreign.size > 0) {
          return NextResponse.json(
            { error: "Campaign not found in your workspace." },
            { status: 403 }
          );
        }
      }
      updateFields.project_id = nextProj;
      updateFields.campaign_id = nextProj;
    }

    if (Object.keys(updateFields).length === 0) {
      return NextResponse.json(
        { error: "No valid fields provided to update." },
        { status: 400 }
      );
    }

    const { data: updatedRows, error: updErr } = await runWithColumnFallback(
      (fields) =>
        supabase.from("leads").update(fields).in("id", authorizedIds).select("*"),
      updateFields
    );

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
          : firstLead?.name || firstLead?.full_name || firstLead?.phone || "Lead",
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
