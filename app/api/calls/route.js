import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import { normalizeAndValidatePhone } from "@/lib/ingestHelpers";
import { fetchAllRows } from "@/lib/fetchAllRows";

export const dynamic = "force-dynamic";

const GLOBAL_STAFF_ROLES = new Set([
  "billing",
  "support",
  "noc",
  "provisioning",
  "platform_ops",
]);

function normalizeRole(role) {
  return String(role || "").trim().toLowerCase();
}

function resolveTenantScope(profile, requestedTenantId) {
  const role = normalizeRole(profile?.role);
  if (role === "super_admin" || GLOBAL_STAFF_ROLES.has(role)) {
    return requestedTenantId || profile?.tenant_id || null;
  }
  return profile?.tenant_id || null;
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

    const { profile } = caller;
    const { searchParams } = new URL(req.url);
    const projectId = searchParams.get("project_id") || "";
    const leadId = searchParams.get("lead_id") || "";
    const statusFilter = searchParams.get("status") || "";
    const requestedTenantId = searchParams.get("tenant_id") || "";
    const tenantId = resolveTenantScope(profile, requestedTenantId);

    const rawLimit = searchParams.get("limit");
    const rawOffset = searchParams.get("offset");
    const fetchAll = searchParams.get("all") === "1";

    const buildBaseQuery = () => {
      let query = supabase
        .from("call_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true });
      if (tenantId) query = query.eq("tenant_id", tenantId);
      if (projectId) query = query.eq("project_id", projectId);
      if (leadId) query = query.eq("lead_id", leadId);
      if (statusFilter && statusFilter !== "all") {
        query = query.eq("status", statusFilter);
      }
      return query;
    };

    if (!fetchAll && rawLimit !== null) {
      const limit = Math.min(500, Math.max(1, Number(rawLimit) || 100));
      const offset = Math.max(0, Number(rawOffset) || 0);
      const { data, error } = await buildBaseQuery().range(
        offset,
        offset + limit - 1
      );
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      return NextResponse.json({
        ok: true,
        calls: data || [],
        limit,
        offset,
      });
    }

    const { data, error } = await fetchAllRows((from, to) =>
      buildBaseQuery().range(from, to)
    );
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, calls: data || [] });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load call logs." },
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
    const isSuperAdmin = role === "super_admin";
    const isGlobalStaff = GLOBAL_STAFF_ROLES.has(role);

    const body = await req.json().catch(() => ({}));
    let tenantId = resolveTenantScope(profile, body?.tenant_id);
    const projectId = body?.project_id || null;
    const leadId = body?.lead_id || null;

    if (leadId) {
      const { data: existingLead, error: leadLookupErr } = await supabase
        .from("leads")
        .select("id, tenant_id, project_id")
        .eq("id", leadId)
        .maybeSingle();

      if (leadLookupErr || !existingLead) {
        return NextResponse.json(
          { error: "Lead not found." },
          { status: 404 }
        );
      }

      if (
        !isSuperAdmin &&
        !isGlobalStaff &&
        existingLead.tenant_id &&
        profile.tenant_id &&
        String(existingLead.tenant_id) !== String(profile.tenant_id)
      ) {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }

      if (!tenantId && existingLead.tenant_id) {
        tenantId = existingLead.tenant_id;
      }
    }

    const rawPhone = body?.phone ?? "";
    const phoneCheck = normalizeAndValidatePhone(rawPhone);
    if (!phoneCheck.valid) {
      return NextResponse.json({ error: phoneCheck.reason }, { status: 400 });
    }

    const durationSeconds = Math.max(0, Number(body?.duration_seconds ?? 0) || 0);
    const callStatus = body?.status || "connected";
    const disposition = body?.disposition || null;
    const notes = body?.notes ?? null;
    const followUpAt = body?.follow_up_at || null;
    const customFields =
      body?.custom_fields && typeof body.custom_fields === "object"
        ? body.custom_fields
        : {};

    const callPayload = {
      phone: phoneCheck.normalized,
      status: callStatus,
      disposition,
      notes,
      duration_seconds: durationSeconds,
      custom_fields: customFields,
      provider: body?.provider || "smartcall",
      ...(projectId ? { project_id: projectId } : {}),
      ...(leadId ? { lead_id: leadId } : {}),
      ...(tenantId ? { tenant_id: tenantId } : {}),
      ...(user?.id ? { agent_id: user.id } : {}),
    };

    const { data: callLog, error: callErr } = await supabase
      .from("call_logs")
      .insert(callPayload)
      .select("*")
      .single();

    if (callErr) {
      return NextResponse.json({ error: callErr.message }, { status: 400 });
    }

    if (leadId) {
      const nextLeadStatus = followUpAt
        ? "follow_up"
        : callStatus === "completed" || callStatus === "connected"
        ? "contacted"
        : callStatus;

      const leadPatch = {
        last_called_at: new Date().toISOString(),
        status: nextLeadStatus,
        ...(disposition !== null ? { disposition } : {}),
        ...(notes !== null ? { notes } : {}),
        ...(followUpAt ? { follow_up_at: followUpAt } : {}),
        ...(Object.keys(customFields).length > 0
          ? { custom_fields: customFields }
          : {}),
      };

      let leadUpdateQuery = supabase
        .from("leads")
        .update(leadPatch)
        .eq("id", leadId);
      if (tenantId && !isSuperAdmin && !isGlobalStaff) {
        leadUpdateQuery = leadUpdateQuery.eq("tenant_id", tenantId);
      }
      await leadUpdateQuery;
    }

    return NextResponse.json({ ok: true, call: callLog }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to save call log." },
      { status: 500 }
    );
  }
}
