import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const CHANNELS = new Set(["sms", "whatsapp", "email"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FULL_VIEW = new Set(["super_admin", "tenant_admin", "admin"]);
const MAX_DAYS = 31;

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) return NextResponse.json({ ok: false, error: "Server not configured" }, { status: 500 });
    const caller = await getCallerProfile(req, supabase);
    if (caller?.error) return NextResponse.json({ ok: false, error: caller.error }, { status: caller.status || 401 });
    const p = caller.profile;
    const body = await req.json().catch(() => ({}));
    const channel = String(body.channel || "").toLowerCase();
    if (!CHANNELS.has(channel)) return NextResponse.json({ ok: false, error: "Invalid channel" }, { status: 400 });
    const uuidOrNull = (v) => (UUID.test(String(v || "")) ? String(v) : null);
    const { error } = await supabase.from("channel_send_logs").insert({
      tenant_id: p.tenant_id || null,
      user_id: p.id,
      user_role: p.role || null,
      channel,
      lead_id: uuidOrNull(body.lead_id),
      project_id: uuidOrNull(body.project_id),
      template_id: body.template_id ? String(body.template_id).slice(0, 80) : null,
      source: body.source ? String(body.source).slice(0, 40) : null,
    });
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e?.message || "Failed" }, { status: 500 });
  }
}

// GET ?from=ISO&to=ISO  -> counts per channel and per user (tenant-scoped; non-admins see only themselves)
export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) return NextResponse.json({ ok: false, error: "Server not configured" }, { status: 500 });
    const caller = await getCallerProfile(req, supabase);
    if (caller?.error) return NextResponse.json({ ok: false, error: caller.error }, { status: caller.status || 401 });
    const p = caller.profile;
    const sp = new URL(req.url).searchParams;
    const to = sp.get("to") ? new Date(sp.get("to")) : new Date();
    let from = sp.get("from") ? new Date(sp.get("from")) : new Date(to.getTime() - 86400000);
    if (Number.isNaN(to.getTime()) || Number.isNaN(from.getTime())) {
      return NextResponse.json({ ok: false, error: "Invalid dates" }, { status: 400 });
    }
    if (to.getTime() - from.getTime() > MAX_DAYS * 86400000) from = new Date(to.getTime() - MAX_DAYS * 86400000);

    let q = supabase
      .from("channel_send_logs")
      .select("user_id, user_role, channel, created_at")
      .gte("created_at", from.toISOString())
      .lte("created_at", to.toISOString())
      .limit(20000);
    if (p.tenant_id) q = q.eq("tenant_id", p.tenant_id);
    else if (String(p.role) !== "super_admin") return NextResponse.json({ ok: true, totals: {}, by_user: [] });
    if (!FULL_VIEW.has(String(p.role || "").toLowerCase())) q = q.eq("user_id", p.id);

    const { data, error } = await q;
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });

    const totals = { sms: 0, whatsapp: 0, email: 0, total: 0 };
    const byUser = new Map();
    for (const r of data || []) {
      totals[r.channel] += 1;
      totals.total += 1;
      const u = byUser.get(r.user_id) || { user_id: r.user_id, sms: 0, whatsapp: 0, email: 0, total: 0 };
      u[r.channel] += 1;
      u.total += 1;
      byUser.set(r.user_id, u);
    }
    return NextResponse.json({ ok: true, totals, by_user: Array.from(byUser.values()) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e?.message || "Failed" }, { status: 500 });
  }
}
