import crypto from "crypto";
import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const STATE_MAP = {
  initiated: "initiated",
  ringing: "ringing",
  answered: "connected",
  connected: "connected",
  hold: "on_hold",
  on_hold: "on_hold",
  transferred: "transferred",
  completed: "ended",
  ended: "ended",
  failed: "failed",
  busy: "failed",
  no_answer: "failed",
};

function timingSafeEqualStr(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyWebhookAuth(req, rawBodyText) {
  const secret =
    process.env.WEBHOOK_SECRET ||
    process.env.SIMPLE2CALL_WEBHOOK_SECRET ||
    process.env.WEBHOOK_SIGNING_SECRET ||
    "";

  if (!secret) {
    // Fail closed in production if webhook secret is missing
    if (process.env.NODE_ENV === "production") {
      return { ok: false, status: 503, error: "Webhook secret not configured." };
    }
    return { ok: true };
  }

  const headerSecret =
    req.headers.get("x-webhook-secret") ||
    req.headers.get("x-api-key") ||
    req.headers.get("x-simple2call-secret") ||
    "";

  const authHeader = req.headers.get("authorization") || "";
  const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();

  if (
    timingSafeEqualStr(headerSecret, secret) ||
    timingSafeEqualStr(bearerToken, secret)
  ) {
    return { ok: true };
  }

  // Optional HMAC-SHA256 signature support (e.g., x-signature: sha256=... or hex)
  const rawSig = (req.headers.get("x-signature") || "").trim();
  if (rawSig) {
    const cleanSig = rawSig.replace(/^sha256=/i, "").trim();
    const expectedHex = crypto
      .createHmac("sha256", secret)
      .update(rawBodyText || "")
      .digest("hex");
    if (timingSafeEqualStr(cleanSig.toLowerCase(), expectedHex.toLowerCase())) {
      return { ok: true };
    }
  }

  return { ok: false, status: 401, error: "Unauthorized webhook request." };
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "s2c-telecalling-crm-webhook",
  });
}

export async function POST(req) {
  try {
    const rawBodyText = await req.text();
    const auth = verifyWebhookAuth(req, rawBodyText);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    let payload = {};
    if (rawBodyText) {
      try {
        payload = JSON.parse(rawBodyText);
      } catch {
        return NextResponse.json(
          { error: "Invalid JSON payload." },
          { status: 400 }
        );
      }
    }

    const callId = payload.call_id || payload.callId || payload.sid || null;
    const rawStatus = String(payload.status || payload.event || "")
      .trim()
      .toLowerCase();
    const mappedState = STATE_MAP[rawStatus];

    if (callId && mappedState) {
      const supabase = getServiceSupabase();
      const updatePayload = {
        call_state: mappedState,
        raw_webhook_payload: payload,
      };
      if (typeof payload.duration === "number" && Number.isFinite(payload.duration)) {
        updatePayload.duration_seconds = Math.max(0, Math.round(payload.duration));
      }
      if (typeof payload.recording_url === "string" && payload.recording_url.trim()) {
        updatePayload.recording_url = payload.recording_url.trim();
      }
      if (mappedState === "ended" || mappedState === "failed") {
        updatePayload.ended_at = new Date().toISOString();
      }

      const { error: updErr } = await supabase
        .from("call_logs")
        .update(updatePayload)
        .eq("external_call_id", String(callId));

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 400 });
      }
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Webhook processing failed." },
      { status: 500 }
    );
  }
}
