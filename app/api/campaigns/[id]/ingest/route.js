import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function POST(req, context) {
  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json(
      { error: "Server Supabase configuration missing" },
      { status: 500 }
    );
  }

  const params = await context.params;
  const campaignId = params?.id;
  if (!campaignId) {
    return NextResponse.json({ error: "Missing campaign id" }, { status: 400 });
  }

  const { data: campaign, error: campErr } = await supabase
    .from("projects")
    .select("id, tenant_id")
    .eq("id", campaignId)
    .maybeSingle();

  if (campErr || !campaign) {
    return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => ({}));
  const incomingLeads = Array.isArray(body?.leads)
    ? body.leads
    : Array.isArray(body)
    ? body
    : [body];

  const validItems = incomingLeads.filter(
    (item) => item && (item.name || item.phone || item.email)
  );

  if (validItems.length === 0) {
    return NextResponse.json(
      { error: "Provide at least one lead with name, phone, or email." },
      { status: 400 }
    );
  }

  const rowsToInsert = validItems.map((item) => {
    const customFields =
      item.custom_fields && typeof item.custom_fields === "object"
        ? { ...item.custom_fields }
        : {};
    for (const [k, v] of Object.entries(item)) {
      if (
        ![
          "name",
          "phone",
          "email",
          "notes",
          "user_id",
          "assigned_to",
          "custom_fields",
          "source",
        ].includes(k) &&
        v !== undefined
      ) {
        customFields[k] = v;
      }
    }

    return {
      tenant_id: campaign.tenant_id,
      project_id: campaign.id,
      name: String(item.name || "").trim() || "Prospect",
      phone: String(item.phone || "").trim(),
      email: String(item.email || "").trim(),
      notes: String(item.notes || "").trim(),
      assigned_to: item.assigned_to || item.user_id || null,
      status: "Pending",
      source: item.source || "api",
      custom_fields: customFields,
    };
  });

  const { data, error } = await supabase
    .from("leads")
    .insert(rowsToInsert)
    .select("*");

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({
    inserted_count: (data || []).length,
    leads: data || [],
    lead: (data || [])[0] || null,
  });
}
