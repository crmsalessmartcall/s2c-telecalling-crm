import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const MAX_EMAIL_LENGTH = 254;
const RATE_LIMIT_MAX = 20; // attempts
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // per 10 minutes, per IP
const attemptsByIp = new Map();

// Best-effort limiter. On serverless hosting each instance has its own memory,
// so this slows down scripted guessing but is not a hard guarantee.
function isRateLimited(req) {
  const fwd = req.headers.get("x-forwarded-for") || "";
  const ip = fwd.split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
  const now = Date.now();
  const entry = attemptsByIp.get(ip);
  if (!entry || now - entry.start > RATE_LIMIT_WINDOW_MS) {
    attemptsByIp.set(ip, { start: now, count: 1 });
    if (attemptsByIp.size > 5000) {
      for (const [key, val] of attemptsByIp) {
        if (now - val.start > RATE_LIMIT_WINDOW_MS) attemptsByIp.delete(key);
      }
    }
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_MAX;
}

// In Postgres ILIKE, % and _ are wildcards. Escape them so the typed email is
// matched literally (still case-insensitive).
function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

const NOT_VERIFIED_MESSAGE =
  "Email is not verified yet. Please open the verification email in your inbox and click the link first.";

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase server client not configured." },
        { status: 500 }
      );
    }

    if (isRateLimited(req)) {
      return NextResponse.json(
        { verified: false, error: "Too many attempts. Please try again in a few minutes." },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();

    if (!email) {
      return NextResponse.json({ error: "Email is required." }, { status: 400 });
    }
    if (email.length > MAX_EMAIL_LENGTH || !email.includes("@")) {
      return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    }

    const { data: profile, error: profErr } = await supabase
      .from("profiles")
      .select("id, email, role, is_active")
      .ilike("email", escapeLike(email))
      .maybeSingle();

    // Same answer whether the account does not exist or is simply not verified,
    // so this endpoint cannot be used to find out which emails are registered.
    if (profErr || !profile) {
      return NextResponse.json(
        { verified: false, error: NOT_VERIFIED_MESSAGE },
        { status: 400 }
      );
    }

    const { data: authUserRes, error: getUserErr } =
      await supabase.auth.admin.getUserById(profile.id);

    if (getUserErr || !authUserRes?.user) {
      return NextResponse.json(
        { verified: false, error: NOT_VERIFIED_MESSAGE },
        { status: 400 }
      );
    }

    const authUser = authUserRes.user;
    if (!authUser.email_confirmed_at) {
      return NextResponse.json(
        {
          verified: false,
          error: NOT_VERIFIED_MESSAGE,
        },
        { status: 400 }
      );
    }

    const meta =
      authUser.user_metadata && typeof authUser.user_metadata === "object"
        ? authUser.user_metadata
        : {};
    const isPendingTrialProvisioning = Boolean(meta.pending_tenant_provisioning);

    if (!profile.is_active && isPendingTrialProvisioning) {
      const { error: updErr } = await supabase
        .from("profiles")
        .update({ is_active: true })
        .eq("id", profile.id);

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 400 });
      }

      const cleanedMetadata = { ...meta };
      delete cleanedMetadata.pending_tenant_provisioning;
      await supabase.auth.admin
        .updateUserById(profile.id, { user_metadata: cleanedMetadata })
        .catch(() => null);
    }

    return NextResponse.json({
      verified: true,
      message:
        !profile.is_active && isPendingTrialProvisioning
          ? "Official email verified! Your trial workspace is now active."
          : "Email verification status confirmed.",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "Verification check failed." },
      { status: 500 }
    );
  }
}
