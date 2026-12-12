import { NextResponse } from "next/server";
import { getCallerProfile } from "@/lib/supabaseServer";
import { isUuid } from "@/lib/channelCore";
 
// Shared access control for /api/email-templates, /api/sms-templates and
// /api/whatsapp-templates.
//
// These routes use the Supabase service-role client (which bypasses row-level
// security), so every tenant check has to happen here in code.

const GLOBAL_STAFF_ROLES = new Set([
  "billing",
  "billing_admin",
  "noc",
  "support",
  "knock",
  "provisioning",
]);

// Same roles that can open campaign Settings in the UI.
const TEMPLATE_WRITE_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "manager",
  "supervisor",
  "team_lead",
  "team_leader",
  "tl",
]);

function norm(v) {
  return String(v || "").trim().toLowerCase();
}

function forbidden(message, status = 403) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Verifies the bearer token and decides what the caller may do.
 * Returns { error: NextResponse } or { profile, role, privileged, tenantId }.
 *  - write=false (GET): any signed-in, active user of a tenant.
 *  - write=true (POST/PATCH/DELETE): only campaign-management roles.
 *  - privileged = super_admin, or global staff without a tenant. These may
 *    read/write across tenants (as before); everyone else is locked to their
 *    own tenant.
 */
export async function authorizeTemplateRequest(req, supabase, { write = false } = {}) {
  const caller = await getCallerProfile(req, supabase);
  if (caller.error) {
    return { error: forbidden(caller.error, caller.status || 401) };
  }

  const profile = caller.profile;
  const role = norm(profile.role);
  const isSuperAdmin = role === "super_admin";
  const isGlobalStaff = GLOBAL_STAFF_ROLES.has(role) && !profile.tenant_id;
  const privileged = isSuperAdmin || isGlobalStaff;

  if (write && !TEMPLATE_WRITE_ROLES.has(role)) {
    return { error: forbidden("Forbidden: your role cannot manage templates.") };
  }
  if (!privileged && !isUuid(String(profile.tenant_id || ""))) {
    return { error: forbidden("No tenant assigned to caller.") };
  } 

  return {
    profile,
    role,
    privileged,
    tenantId: isUuid(String(profile.tenant_id || "")) ? String(profile.tenant_id) : null,
  };
}

async function loadProject(supabase, projectId) {
  if (!projectId || !isUuid(projectId)) return null;
  for (const table of ["projects", "campaigns"]) {
    const { data, error } = await supabase
      .from(table)
      .select("id, name, tenant_id")
      .eq("id", projectId)
      .maybeSingle();
    if (!error && data) return data;
  }
  return null;
}

/**
 * Blocks a non-privileged caller from touching another tenant's campaign.
 * Returns a NextResponse to send, or null when access is fine.
 */
export async function assertProjectAccess(supabase, auth, projectId) {
  if (auth.privileged) return null;
  const pid = String(projectId || "").trim();
  if (!pid || !isUuid(pid)) return null;
  const project = await loadProject(supabase, pid);
  if (!project) return null;
  if (!project.tenant_id || String(project.tenant_id) !== String(auth.tenantId)) {
    return forbidden("Forbidden: campaign belongs to another tenant.");
  }
  return null;
}

/** Finds an existing template row by id in the first table that has it. */
export async function loadTemplateRow(supabase, tables, id) {
  for (const table of tables) {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (!error && data) return data;
  }
  return null;
}

/** Blocks a non-privileged caller from editing/deleting another tenant's template. */
export async function assertTemplateRowAccess(supabase, auth, row) {
  if (!row || auth.privileged) return null;
  if (row.tenant_id) {
    return String(row.tenant_id) === String(auth.tenantId)
      ? null
      : forbidden("Forbidden: template belongs to another tenant.");
  }
  // Legacy row without tenant_id: decide by the campaign it belongs to.
  const projectId = row.project_id || row.campaign_id;
  const project = await loadProject(supabase, String(projectId || ""));
  if (project?.tenant_id && String(project.tenant_id) === String(auth.tenantId)) {
    return null;
  }
  return forbidden("Forbidden: template belongs to another tenant.");
}

/** Drops rows that belong to other tenants from a list response. */
export function filterRowsToTenant(rows, auth, { projectScoped = false } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (auth.privileged) return list;
  return list.filter((r) => {
    if (r?.tenant_id) return String(r.tenant_id) === String(auth.tenantId);
    // No tenant on the row: only acceptable when the query was already limited
    // to one of this tenant's campaigns (assertProjectAccess ran first).
    return projectScoped;
  });
}

/**
 * Decides which tenant a new/updated template is stored under.
 * Non-privileged callers: always their own tenant (client values are ignored).
 * Privileged callers: tenant_id from body/query/header, else the campaign's
 * tenant, else their own. There is no "first tenant in the table" fallback.
 */
export async function resolveScopedTenantId({
  supabase,
  req,
  body,
  projectId,
  callerProfile,
}) {
  const role = norm(callerProfile?.role);
  const privileged =
    role === "super_admin" ||
    (GLOBAL_STAFF_ROLES.has(role) && !callerProfile?.tenant_id);

  if (!privileged) {
    const own = String(callerProfile?.tenant_id || "").trim();
    return isUuid(own) ? own : null;
  }

  let queryTenant = "";
  try {
    queryTenant = new URL(req.url).searchParams.get("tenant_id") || "";
  } catch {
    queryTenant = "";
  }

  const candidates = [
    body?.tenant_id,
    body?.tenantId,
    queryTenant,
    req?.headers?.get?.("x-tenant-id"),
    body?.email_template?.tenant_id,
    body?.sms_template?.tenant_id,
    body?.whatsapp_template?.tenant_id,
    body?.template?.tenant_id,
  ];
  for (const cand of candidates) {
    const trimmed = String(cand || "").trim();
    if (isUuid(trimmed)) return trimmed;
  }

  const project = await loadProject(supabase, projectId);
  if (project?.tenant_id && isUuid(String(project.tenant_id))) {
    return String(project.tenant_id).trim();
  }

  const own = String(callerProfile?.tenant_id || "").trim();
  return isUuid(own) ? own : null;
}

// Max body length per channel (characters).
export const TEMPLATE_BODY_LIMITS = { sms: 1000, whatsapp: 1024, email: 20000 };

/** Rejects oversized template payloads (name / subject / body) before they reach the database. */
export function assertTemplatePayloadSize(body, channel = "sms") {
  try {
    if (JSON.stringify(body || {}).length > 60000) {
      return forbidden("Template is too large.", 413);
    }
  } catch {
    return forbidden("Invalid template payload.", 400);
  }
  const tpl =
    body?.sms_template ||
    body?.email_template ||
    body?.whatsapp_template ||
    body?.template ||
    body;
  const name = String(tpl?.name || tpl?.template_name || "");
  if (name.length > 200) {
    return forbidden("Template name is too long (max 200 characters).", 400);
  }
  const subject = String(tpl?.subject || tpl?.email_subject || "");
  if (subject.length > 300) {
    return forbidden("Email subject is too long (max 300 characters).", 400);
  }
  const text = String(tpl?.body ?? tpl?.content ?? tpl?.message ?? "");
  const max = TEMPLATE_BODY_LIMITS[channel] || 1000;
  if (text.length > max) {
    return forbidden(
      `Template message is too long: ${text.length} characters (max ${max} for ${channel}).`,
      400
    );
  }
  return null;
}
