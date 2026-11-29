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

function normalizeSubDispositions(raw) {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item || "").trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeFormRecord(row) {
  if (!row) return null;
  const linked = Array.isArray(row.linked_dispositions)
    ? row.linked_dispositions.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
  const fields = Array.isArray(row.fields) ? row.fields : [];
  return {
    ...row,
    linked_dispositions: linked,
    fields,
  };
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
    const projectId =
      searchParams.get("project_id") || searchParams.get("campaign_id") || "";
    const tenantId = searchParams.get("tenant_id") || "";

    let fieldsQuery = supabase.from("call_fields").select("*");
    let dispQuery = supabase.from("dispositions").select("*");
    let formsQuery = supabase.from("campaign_forms").select("*");

    if (projectId) {
      fieldsQuery = fieldsQuery.eq("project_id", projectId);
      dispQuery = dispQuery.eq("project_id", projectId);
      formsQuery = formsQuery.eq("project_id", projectId);
    }
    if (tenantId) {
      fieldsQuery = fieldsQuery.eq("tenant_id", tenantId);
      dispQuery = dispQuery.eq("tenant_id", tenantId);
      formsQuery = formsQuery.eq("tenant_id", tenantId);
    }

    const [fieldsRes, dispRes, formsRes] = await Promise.all([
      fieldsQuery,
      dispQuery,
      formsQuery,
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

    const dispositionsList = (dispRes.data || []).map((d) => ({
      ...d,
      sub_dispositions: normalizeSubDispositions(d.sub_dispositions),
    }));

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
    const projectId = body?.project_id || body?.campaign_id || null;
    const tenantId = body?.tenant_id || null;

    if (kind === "form") {
      const name = String(body?.name || "").trim();
      if (!name) {
        return NextResponse.json({ error: "Form name is required." }, { status: 400 });
      }

      const payload = {
        project_id: projectId,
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

    if (kind === "call_field") {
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
        project_id: projectId,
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

      return NextResponse.json({ ok: true, call_field: data }, { status: 201 });
    }

    const name = String(body?.name || "").trim();
    if (!name) {
      return NextResponse.json({ error: "Disposition name is required." }, { status: 400 });
    }

    const payload = {
      project_id: projectId,
      tenant_id: tenantId,
      name,
      sub_dispositions: normalizeSubDispositions(body?.sub_dispositions),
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
      {
        ok: true,
        disposition: {
          ...data,
          sub_dispositions: normalizeSubDispositions(data.sub_dispositions),
        },
      },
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

    if (kind === "form") {
      const patch = {};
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

    const patch = {};
    if ("name" in body) patch.name = String(body.name || "").trim();
    if ("sub_dispositions" in body) {
      patch.sub_dispositions = normalizeSubDispositions(body.sub_dispositions);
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

    return NextResponse.json({
      ok: true,
      disposition: {
        ...data,
        sub_dispositions: normalizeSubDispositions(data.sub_dispositions),
      },
    });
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
        : kind === "call_field"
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
