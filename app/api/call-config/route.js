import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

const DEFAULT_SUPABASE_URL = "https://yabrgtrerjyzahmswbzw.supabase.co";

function getSupabaseServer() {
  const url =
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    DEFAULT_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

function normalizeSecondaryList(raw, fallbackRaw) {
  const source =
    Array.isArray(raw) || typeof raw === "string"
      ? raw
      : Array.isArray(fallbackRaw) || typeof fallbackRaw === "string"
      ? fallbackRaw
      : [];

  if (Array.isArray(source)) {
    return source.map((item) => String(item || "").trim()).filter(Boolean);
  }
  if (typeof source === "string") {
    return source
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeFormRecord(row) {
  if (!row) return null;
  const cid = row.campaign_id || row.project_id || null;
  const linked = Array.isArray(row.linked_dispositions)
    ? row.linked_dispositions.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
  const fields = Array.isArray(row.fields) ? row.fields : [];
  return {
    ...row,
    campaign_id: cid,
    project_id: cid,
    linked_dispositions: linked,
    fields,
  };
}

function normalizeDispositionRecord(row) {
  if (!row) return null;
  const cid = row.campaign_id || row.project_id || null;
  const list = normalizeSecondaryList(row.secondary_options, row.sub_dispositions);
  return {
    ...row,
    campaign_id: cid,
    project_id: cid,
    secondary_options: list,
    sub_dispositions: list,
  };
}

async function queryByCampaign(supabase, tableName, campaignId, tenantId) {
  let query = supabase.from(tableName).select("*");
  if (campaignId) {
    query = query.or(`campaign_id.eq.${campaignId},project_id.eq.${campaignId}`);
  }
  if (tenantId) {
    query = query.eq("tenant_id", tenantId);
  }
  return query;
}

export async function GET(req) {
  try {
    const supabase = getSupabaseServer();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const { searchParams } = new URL(req.url);
    const campaignId =
      searchParams.get("campaign_id") || searchParams.get("project_id") || "";
    const tenantId = searchParams.get("tenant_id") || "";

    const [fieldsRes, dispRes, formsRes] = await Promise.all([
      queryByCampaign(supabase, "call_fields", campaignId, tenantId),
      queryByCampaign(supabase, "dispositions", campaignId, tenantId),
      queryByCampaign(supabase, "campaign_forms", campaignId, tenantId),
    ]);

    if (fieldsRes.error) {
      return NextResponse.json({ error: fieldsRes.error.message }, { status: 400 });
    }
    if (dispRes.error) {
      return NextResponse.json({ error: dispRes.error.message }, { status: 400 });
    }

    const formsList = formsRes.error
      ? []
      : (formsRes.data || []).map(normalizeFormRecord).filter(Boolean);

    const dispositionsList = (dispRes.data || [])
      .map(normalizeDispositionRecord)
      .filter(Boolean);

    return NextResponse.json({
      ok: true,
      call_fields: fieldsRes.data || [],
      dispositions: dispositionsList,
      forms: formsList,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to load call configuration." },
      { status: 500 }
    );
  }
}

export async function POST(req) {
  try {
    const supabase = getSupabaseServer();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const body = await req.json();
    const kind = body?.kind || body?.type || "disposition";
    const campaignId = body?.campaign_id || body?.project_id || null;
    const tenantId = body?.tenant_id || null;

    if (kind === "form") {
      const name = String(body?.name || "").trim();
      if (!name) {
        return NextResponse.json({ error: "Form name is required." }, { status: 400 });
      }

      const payload = {
        campaign_id: campaignId,
        project_id: campaignId,
        tenant_id: tenantId,
        name,
        linked_dispositions: Array.isArray(body?.linked_dispositions)
          ? body.linked_dispositions.map((x) => String(x || "").trim()).filter(Boolean)
          : [],
        fields: Array.isArray(body?.fields) ? body.fields : [],
      };

      const { data, error } = await supabase
        .from("campaign_forms")
        .insert(payload)
        .select("*")
        .single();

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }

      return NextResponse.json({ ok: true, form: normalizeFormRecord(data) }, { status: 201 });
    }

    if (kind === "call_field" || kind === "field") {
      const label = String(body?.label || body?.field_key || "").trim();
      const fieldKey = String(
        body?.field_key || label.toLowerCase().replace(/[^a-z0-9]+/g, "_")
      ).trim();
      if (!label || !fieldKey) {
        return NextResponse.json(
          { error: "Field label or key is required." },
          { status: 400 }
        );
      }

      const payload = {
        campaign_id: campaignId,
        project_id: campaignId,
        tenant_id: tenantId,
        label,
        field_key: fieldKey,
        field_type: body?.field_type || "text",
        is_displayed: body?.is_displayed !== false,
        is_editable: body?.is_editable !== false,
      };

      const { data, error } = await supabase
        .from("call_fields")
        .insert(payload)
        .select("*")
        .single();

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }

      return NextResponse.json({ ok: true, call_field: data, field: data }, { status: 201 });
    }

    const name = String(body?.name || "").trim();
    if (!name) {
      return NextResponse.json({ error: "Disposition name is required." }, { status: 400 });
    }

    const secondaryList = normalizeSecondaryList(
      body?.secondary_options,
      body?.sub_dispositions
    );

    const payload = {
      campaign_id: campaignId,
      project_id: campaignId,
      tenant_id: tenantId,
      name,
      secondary_options: secondaryList,
      sub_dispositions: secondaryList,
      requires_followup: Boolean(body?.requires_followup),
    };

    const { data, error } = await supabase
      .from("dispositions")
      .insert(payload)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json(
      { ok: true, disposition: normalizeDispositionRecord(data) },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to save call configuration." },
      { status: 500 }
    );
  }
}

export async function PATCH(req) {
  try {
    const supabase = getSupabaseServer();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const body = await req.json();
    const kind = body?.kind || body?.type || "disposition";
    const id = body?.id;
    if (!id) {
      return NextResponse.json({ error: "Record id is required." }, { status: 400 });
    }

    const cid = body?.campaign_id || body?.project_id;

    if (kind === "form") {
      const patch = {};
      if (cid) {
        patch.campaign_id = cid;
        patch.project_id = cid;
      }
      if ("name" in body) patch.name = String(body.name || "").trim();
      if ("linked_dispositions" in body) {
        patch.linked_dispositions = Array.isArray(body.linked_dispositions)
          ? body.linked_dispositions.map((x) => String(x || "").trim()).filter(Boolean)
          : [];
      }
      if ("fields" in body) {
        patch.fields = Array.isArray(body.fields) ? body.fields : [];
      }
      patch.updated_at = new Date().toISOString();

      const { data, error } = await supabase
        .from("campaign_forms")
        .update(patch)
        .eq("id", id)
        .select("*")
        .single();

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }

      return NextResponse.json({ ok: true, form: normalizeFormRecord(data) });
    }

    if (kind === "call_field" || kind === "field") {
      const patch = {};
      if (cid) {
        patch.campaign_id = cid;
        patch.project_id = cid;
      }
      if ("is_editable" in body) patch.is_editable = Boolean(body.is_editable);
      if ("is_displayed" in body) patch.is_displayed = Boolean(body.is_displayed);
      if ("label" in body) patch.label = String(body.label || "").trim();

      const { data, error } = await supabase
        .from("call_fields")
        .update(patch)
        .eq("id", id)
        .select("*")
        .single();

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }

      return NextResponse.json({ ok: true, call_field: data, field: data });
    }

    const patch = {};
    if (cid) {
      patch.campaign_id = cid;
      patch.project_id = cid;
    }
    if ("name" in body) patch.name = String(body.name || "").trim();
    if ("secondary_options" in body || "sub_dispositions" in body) {
      const secondaryList = normalizeSecondaryList(
        body?.secondary_options,
        body?.sub_dispositions
      );
      patch.secondary_options = secondaryList;
      patch.sub_dispositions = secondaryList;
    }
    if ("requires_followup" in body) {
      patch.requires_followup = Boolean(body.requires_followup);
    }

    const { data, error } = await supabase
      .from("dispositions")
      .update(patch)
      .eq("id", id)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, disposition: normalizeDispositionRecord(data) });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to update call configuration." },
      { status: 500 }
    );
  }
}

export async function DELETE(req) {
  try {
    const supabase = getSupabaseServer();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    const { searchParams } = new URL(req.url);
    let body = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const kind = body?.kind || body?.type || searchParams.get("kind") || "disposition";
    const id = body?.id || searchParams.get("id") || "";
    if (!id) {
      return NextResponse.json({ error: "Record id is required." }, { status: 400 });
    }

    const table =
      kind === "form"
        ? "campaign_forms"
        : kind === "call_field" || kind === "field"
        ? "call_fields"
        : "dispositions";

    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, deleted_id: id });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete call configuration." },
      { status: 500 }
    );
  }
}
