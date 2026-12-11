import { NextResponse } from "next/server";
import crypto from "crypto";
import { getServiceSupabase } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

function verifyWebhookSecret(req, expectedSecret) {
  const secret = String(expectedSecret || "").trim();
  if (!secret) {
    return { ok: false, status: 503, error: "Webhook secret is not configured." };
  }

  const provided = String(
    req.headers.get("x-smartcall-secret") ||
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
      ""
  ).trim();

  const bufA = Buffer.from(provided, "utf8");
  const bufB = Buffer.from(secret, "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return { ok: false, status: 401, error: "Invalid webhook secret" };
  }

  if (!crypto.timingSafeEqual(bufA, bufB)) {
    return { ok: false, status: 401, error: "Invalid webhook secret" };
  }

  return { ok: true };
}

export async function POST(req) {
  try {
    const authCheck = verifyWebhookSecret(
      req,
      process.env.SMARTCALL_WEBHOOK_SECRET
    );
    if (!authCheck.ok) {
      return NextResponse.json(
        { error: authCheck.error },
        { status: authCheck.status }
      );
    }

    const body = await req.json().catch(() => ({}));
    const tenantId = String(body.tenant_id || "").trim();
    const phone = String(body.phone || body.customer_number || "").trim();

    if (!tenantId || !phone) {
      return NextResponse.json(
        { error: "tenant_id and phone (or customer_number) are required" },
        { status: 400 }
      );
    }

    const supabase = getServiceSupabase();

    const { data: tenantRow, error: tenantErr } = await supabase
      .from("tenants")
      .select("id")
      .eq("id", tenantId)
      .maybeSingle();

    if (tenantErr || !tenantRow) {
      return NextResponse.json(
        { error: "Invalid or unknown tenant_id" },
        { status: 400 }
      );
    }

    let verifiedProjectId = null;
    if (body.project_id) {
      const reqProjId = String(body.project_id).trim();
      const { data: projRow } = await supabase
        .from("projects")
        .select("id, tenant_id")
        .eq("id", reqProjId)
        .maybeSingle();

      if (!projRow || String(projRow.tenant_id || "") !== tenantId) {
        return NextResponse.json(
          { error: "project_id does not belong to the specified tenant_id" },
          { status: 400 }
        );
      }
      verifiedProjectId = projRow.id;
    }

    let verifiedLeadId = null;
    if (body.lead_id) {
      const reqLeadId = String(body.lead_id).trim();
      const { data: leadRow } = await supabase
        .from("leads")
        .select("id, tenant_id, project_id")
        .eq("id", reqLeadId)
        .maybeSingle();

      if (!leadRow || String(leadRow.tenant_id || "") !== tenantId) {
        return NextResponse.json(
          { error: "lead_id does not belong to the specified tenant_id" },
          { status: 400 }
        );
      }
      if (
        verifiedProjectId &&
        leadRow.project_id &&
        String(leadRow.project_id) !== String(verifiedProjectId)
      ) {
        return NextResponse.json(
          { error: "lead_id does not belong to the specified project_id" },
          { status: 400 }
        );
      }
      verifiedLeadId = leadRow.id;
      if (!verifiedProjectId && leadRow.project_id) {
        verifiedProjectId = leadRow.project_id;
      }
    }

    let verifiedAgentId = null;
    if (body.agent_id) {
      const reqAgentId = String(body.agent_id).trim();
      const { data: agentRow } = await supabase
        .from("profiles")
        .select("id, tenant_id")
        .eq("id", reqAgentId)
        .maybeSingle();

      if (!agentRow || String(agentRow.tenant_id || "") !== tenantId) {
        return NextResponse.json(
          { error: "agent_id does not belong to the specified tenant_id" },
          { status: 400 }
        );
      }
      verifiedAgentId = agentRow.id;
    }

    const durationSeconds = Math.max(
      0,
      Number(body.duration_seconds ?? body.duration ?? 0)
    );
    const status = String(body.status || body.event || "completed").trim();
    const disposition = body.disposition ? String(body.disposition).trim() : null;

    const { data: created, error } = await supabase
      .from("call_logs")
      .insert({
        tenant_id: tenantId,
        project_id: verifiedProjectId,
        lead_id: verifiedLeadId,
        agent_id: verifiedAgentId,
        phone,
        provider: "smartcall",
        external_call_id: body.call_id || body.external_call_id || null,
        status,
        disposition,
        notes: body.notes || body.recording_url || null,
        custom_fields:
          body.custom_fields && typeof body.custom_fields === "object"
            ? body.custom_fields
            : {},
        duration_seconds: durationSeconds,
        started_at: body.started_at || new Date().toISOString(),
        ended_at: body.ended_at || new Date().toISOString(),
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    if (verifiedLeadId) {
      const patch = { last_called_at: new Date().toISOString() };
      if (disposition) patch.disposition = disposition;
      await supabase
        .from("leads")
        .update(patch)
        .eq("id", verifiedLeadId)
        .eq("tenant_id", tenantId);
    }

    return NextResponse.json({ ok: true, call: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
