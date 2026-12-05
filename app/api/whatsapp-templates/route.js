import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/supabaseServer";

export async function GET(request) {
  try {
    const { supabase, profile, error: authError } = await getAuthenticatedContext(request);
    if (authError || !profile?.tenant_id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const projectId = searchParams.get("project_id") || searchParams.get("campaign_id");

    let query = supabase
      .from("campaign_whatsapp_templates")
      .select("*")
      .eq("tenant_id", profile.tenant_id)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: true });

    if (projectId && projectId !== "all") {
      query = query.eq("project_id", projectId);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ templates: data || [] });
  } catch (err) {
    return NextResponse.json({ error: err.message || "Failed to load templates" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const { supabase, profile, error: authError } = await getAuthenticatedContext(request);
    if (authError || !profile?.tenant_id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const projectId = body.project_id || body.campaign_id;
    const name = String(body.name || "").trim();
    const templateBody = String(body.body || "").trim();
    const isDefault = Boolean(body.is_default);

    if (!projectId || !name || !templateBody) {
      return NextResponse.json(
        { error: "project_id, name, and body are required" },
        { status: 400 }
      );
    }

    if (isDefault) {
      await supabase
        .from("campaign_whatsapp_templates")
        .update({ is_default: false })
        .eq("tenant_id", profile.tenant_id)
        .eq("project_id", projectId);
    }

    const { data, error } = await supabase
      .from("campaign_whatsapp_templates")
      .insert({
        tenant_id: profile.tenant_id,
        project_id: projectId,
        name,
        body: templateBody,
        is_default: isDefault,
        created_by: profile.id,
      })
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ template: data }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err.message || "Failed to save template" }, { status: 500 });
  }
}

export async function PATCH(request) {
  try {
    const { supabase, profile, error: authError } = await getAuthenticatedContext(request);
    if (authError || !profile?.tenant_id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const id = body.id;
    if (!id) {
      return NextResponse.json({ error: "Template id is required" }, { status: 400 });
    }

    const updates = { updated_at: new Date().toISOString() };
    if (body.name !== undefined) updates.name = String(body.name).trim();
    if (body.body !== undefined) updates.body = String(body.body).trim();
    if (body.is_default !== undefined) {
      updates.is_default = Boolean(body.is_default);
      if (updates.is_default && body.project_id) {
        await supabase
          .from("campaign_whatsapp_templates")
          .update({ is_default: false })
          .eq("tenant_id", profile.tenant_id)
          .eq("project_id", body.project_id);
      }
    }

    const { data, error } = await supabase
      .from("campaign_whatsapp_templates")
      .update(updates)
      .eq("id", id)
      .eq("tenant_id", profile.tenant_id)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ template: data });
  } catch (err) {
    return NextResponse.json({ error: err.message || "Failed to update template" }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const { supabase, profile, error: authError } = await getAuthenticatedContext(request);
    if (authError || !profile?.tenant_id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Template id is required" }, { status: 400 });
    }

    const { error } = await supabase
      .from("campaign_whatsapp_templates")
      .delete()
      .eq("id", id)
      .eq("tenant_id", profile.tenant_id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return NextResponse.json({ error: err.message || "Failed to delete template" }, { status: 500 });
  }
}b
