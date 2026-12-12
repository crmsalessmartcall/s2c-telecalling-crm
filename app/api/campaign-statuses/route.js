import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import { isUuid } from "@/lib/channelCore";

export const dynamic = "force-dynamic";

const TABLE = "campaign_statuses";
const EDITOR_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "supervisor",
  "team_lead",
  "team_leader",
  "tl",
  "manager",
]);
const TYPES = new Set(["open", "follow_up", "closed"]);

const role = (p) => String(p?.role || "").trim().toLowerCase();
const isSuper = (p) => role(p) === "super_admin";

function missingTable(err) {
  const m = String(err?.message || "").toLowerCase();
  return (
    m.includes("campaign_statuses") &&
    (m.includes("does not exist") || m.includes("schema cache") || m.includes("relation"))
  );
}

async function auth(req, supabase) {
  const caller = await getCallerProfile(req, supabase);
  if (caller?.error || !caller?.profile) {
    return {
      error: NextResponse.json(
        { error: caller?.error || "Unauthorized" },
        { status: caller?.status || 401 }
      ),
    };
  }
  return { profile: caller.profile };
}

async function projectTenant(supabase, projectId) {
  if (!isUuid(projectId)) return null;
  for (const t of ["projects", "campaigns"]) {
    const { data } = await supabase
      .from(t)
      .select("id, tenant_id")
      .eq("id", projectId)
      .maybeSingle();
    if (data) return data.tenant_id || null;
  }
  return null;
}

function cleanType(v) {
  const t = String(v || "open").trim().toLowerCase();
  return TYPES.has(t) ? t : "open";
}

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json({ error: "Supabase not configured." }, { status: 500 });
    }
    const a = await auth(req, supabase);
    if (a.error) return a.error;

    const { searchParams } = new URL(req.url);
    const projectId = String(
      searchParams.get("project_id") || searchParams.get("campaign_id") || ""
    ).trim();
    // scope=all: every configured status the caller's tenant can see (used by
    // reports, queues and follow-ups to know which statuses are closed).
    if (!isUuid(projectId)) {
      if (String(searchParams.get("scope") || "").toLowerCase() !== "all") {
        return NextResponse.json({ ok: true, statuses: [] });
      }
      let q = supabase.from(TABLE).select("*").order("sort_order", { ascending: true });
      if (!isSuper(a.profile)) {
        if (!a.profile.tenant_id) return NextResponse.json({ ok: true, statuses: [] });
        q = q.eq("tenant_id", a.profile.tenant_id);
      } else {
        const t = String(searchParams.get("tenant_id") || "").trim();
        if (isUuid(t)) q = q.eq("tenant_id", t);
      }
      const all = await q;
      if (all.error) {
        if (missingTable(all.error)) {
          return NextResponse.json({ ok: true, statuses: [], table_missing: true });
        }
        return NextResponse.json({ error: all.error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, statuses: all.data || [] });
    }

    const tenantId = await projectTenant(supabase, projectId);
    if (!isSuper(a.profile) && tenantId && String(tenantId) !== String(a.profile.tenant_id || "")) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const { data, error } = await supabase
      .from(TABLE)
      .select("*")
      .or(`project_id.eq.${projectId},campaign_id.eq.${projectId}`)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) {
      if (missingTable(error)) {
        return NextResponse.json({ ok: true, statuses: [], table_missing: true });
      }
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ ok: true, statuses: data || [] });
  } catch (err) {
    return NextResponse.json({ error: err?.message || "Failed to load statuses." }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json({ error: "Supabase not configured." }, { status: 500 });
    }
    const a = await auth(req, supabase);
    if (a.error) return a.error;
    if (!EDITOR_ROLES.has(role(a.profile))) {
      return NextResponse.json({ error: "Forbidden: insufficient role." }, { status: 403 });
    }

    const body = await req.json();
    const projectId = String(body?.project_id || body?.campaign_id || "").trim();
    if (!isUuid(projectId)) {
      return NextResponse.json({ error: "A valid campaign is required." }, { status: 400 });
    }
    const name = String(body?.name || "").trim();
    if (!name) return NextResponse.json({ error: "Status name is required." }, { status: 400 });

    const tenantId = await projectTenant(supabase, projectId);
    if (!isSuper(a.profile) && tenantId && String(tenantId) !== String(a.profile.tenant_id || "")) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const { data: existing } = await supabase
      .from(TABLE)
      .select("id, name, sort_order")
      .or(`project_id.eq.${projectId},campaign_id.eq.${projectId}`);
    if ((existing || []).some((s) => String(s.name || "").trim().toLowerCase() === name.toLowerCase())) {
      return NextResponse.json({ error: `Status "${name}" already exists.` }, { status: 409 });
    }
    const nextOrder =
      (existing || []).reduce((m, s) => Math.max(m, Number(s.sort_order || 0)), 0) + 1;

    const row = {
      name,
      status_type: cleanType(body?.status_type),
      color: String(body?.color || "").trim() || null,
      sort_order: Number.isFinite(Number(body?.sort_order)) ? Number(body.sort_order) : nextOrder,
      project_id: projectId,
      campaign_id: projectId,
      tenant_id: tenantId || a.profile.tenant_id || null,
    };

    let res = await supabase.from(TABLE).insert(row).select().single();
    if (res.error && String(res.error.message || "").toLowerCase().includes("campaign_id")) {
      delete row.campaign_id;
      res = await supabase.from(TABLE).insert(row).select().single();
    }
    if (res.error) {
      return NextResponse.json(
        {
          error: missingTable(res.error)
            ? "The campaign_statuses table does not exist yet. Run migrations/001_campaign_statuses_and_disposition_links.sql in Supabase."
            : res.error.message,
        },
        { status: 400 }
      );
    }
    return NextResponse.json({ ok: true, status: res.data });
  } catch (err) {
    return NextResponse.json({ error: err?.message || "Failed to create status." }, { status: 500 });
  }
}

export async function PATCH(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json({ error: "Supabase not configured." }, { status: 500 });
    }
    const a = await auth(req, supabase);
    if (a.error) return a.error;
    if (!EDITOR_ROLES.has(role(a.profile))) {
      return NextResponse.json({ error: "Forbidden: insufficient role." }, { status: 403 });
    }

    const body = await req.json();
    const id = String(body?.id || "").trim();
    if (!isUuid(id)) return NextResponse.json({ error: "Status id is required." }, { status: 400 });

    const { data: row } = await supabase.from(TABLE).select("*").eq("id", id).maybeSingle();
    if (!row) return NextResponse.json({ error: "Status not found." }, { status: 404 });
    if (!isSuper(a.profile) && String(row.tenant_id || "") !== String(a.profile.tenant_id || "")) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const updates = { updated_at: new Date().toISOString() };
    if (body?.name !== undefined) {
      const n = String(body.name).trim();
      if (!n) return NextResponse.json({ error: "Status name is required." }, { status: 400 });
      updates.name = n;
    }
    if (body?.status_type !== undefined) updates.status_type = cleanType(body.status_type);
    if (body?.color !== undefined) updates.color = String(body.color || "").trim() || null;
    if (body?.sort_order !== undefined && Number.isFinite(Number(body.sort_order))) {
      updates.sort_order = Number(body.sort_order);
    }

    const { data, error } = await supabase
      .from(TABLE)
      .update(updates)
      .eq("id", id)
      .select()
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    // Renaming a status keeps existing leads and linked dispositions in sync.
    const projectId = row.project_id || row.campaign_id;
    if (updates.name && updates.name !== row.name && isUuid(projectId)) {
      await supabase
        .from("leads")
        .update({ status: updates.name })
        .eq("project_id", projectId)
        .eq("status", row.name);
      const { data: disps } = await supabase
        .from("dispositions")
        .select("id, linked_status, secondary_config")
        .or(`project_id.eq.${projectId},campaign_id.eq.${projectId}`);
      for (const d of disps || []) {
        const cfg = Array.isArray(d.secondary_config) ? d.secondary_config : [];
        const nextCfg = cfg.map((s) =>
          s?.linked_status === row.name ? { ...s, linked_status: updates.name } : s
        );
        const patch = {};
        if (d.linked_status === row.name) patch.linked_status = updates.name;
        if (JSON.stringify(nextCfg) !== JSON.stringify(cfg)) patch.secondary_config = nextCfg;
        if (Object.keys(patch).length) {
          await supabase.from("dispositions").update(patch).eq("id", d.id);
        }
      }
    }
    return NextResponse.json({ ok: true, status: data });
  } catch (err) {
    return NextResponse.json({ error: err?.message || "Failed to update status." }, { status: 500 });
  }
}

export async function DELETE(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json({ error: "Supabase not configured." }, { status: 500 });
    }
    const a = await auth(req, supabase);
    if (a.error) return a.error;
    if (!EDITOR_ROLES.has(role(a.profile))) {
      return NextResponse.json({ error: "Forbidden: insufficient role." }, { status: 403 });
    }
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get("id") || "").trim();
    if (!isUuid(id)) return NextResponse.json({ error: "Status id is required." }, { status: 400 });

    const { data: row } = await supabase.from(TABLE).select("*").eq("id", id).maybeSingle();
    if (!row) return NextResponse.json({ error: "Status not found." }, { status: 404 });
    if (!isSuper(a.profile) && String(row.tenant_id || "") !== String(a.profile.tenant_id || "")) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
    const { error } = await supabase.from(TABLE).delete().eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ ok: true, deleted_id: id });
  } catch (err) {
    return NextResponse.json({ error: err?.message || "Failed to delete status." }, { status: 500 });
  }
}
