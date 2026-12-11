import { createClient } from "@supabase/supabase-js";
import { supabaseConfig } from "./supabaseConfig";

const DEFAULT_SUPABASE_URL = "https://yabrgtrerjyzahmswbzw.supabase.co";

// Cache resolved caller auth per incoming Request object so multiple helpers
// during the same request never repeat auth.getUser + profiles lookups.
const requestCallerCache = new WeakMap();

let cachedAdminClient = null;
let cachedAdminKey = "";

export function getServiceSupabase() {
  const url =
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    supabaseConfig?.url ||
    DEFAULT_SUPABASE_URL;

  const secretKey =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    supabaseConfig?.secretKey ||
    "";

  if (!url || !secretKey) {
    throw new Error(
      "Missing SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY in server environment"
    );
  }

  const cacheKey = `${url}::${secretKey}`;
  if (cachedAdminClient && cachedAdminKey === cacheKey) {
    return cachedAdminClient;
  }

  cachedAdminClient = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  cachedAdminKey = cacheKey;
  return cachedAdminClient;
}

export const getSupabaseServerClient = getServiceSupabase;

export function extractBearerToken(req) {
  const authHeader =
    req?.headers?.get?.("authorization") ||
    req?.headers?.get?.("Authorization") ||
    "";
  return authHeader.replace(/^Bearer\s+/i, "").trim();
}

export async function getCallerProfile(req, supabaseAdmin = null) {
  const client = supabaseAdmin || getServiceSupabase();

  if (req && typeof req === "object" && requestCallerCache.has(req)) {
    return requestCallerCache.get(req);
  }

  const token = extractBearerToken(req);
  if (!token) {
    const res = { error: "Missing bearer token", status: 401 };
    if (req && typeof req === "object") requestCallerCache.set(req, res);
    return res;
  }

  const { data: userData, error: userErr } = await client.auth.getUser(token);
  if (userErr || !userData?.user) {
    const res = {
      error: userErr?.message || "Invalid or expired session",
      status: 401,
    };
    if (req && typeof req === "object") requestCallerCache.set(req, res);
    return res;
  }

  const { data: profile, error: profErr } = await client
    .from("profiles")
    .select("*")
    .eq("id", userData.user.id)
    .maybeSingle();

  if (profErr) {
    const res = {
      error: `Profile query error: ${profErr.message}`,
      status: 403,
    };
    if (req && typeof req === "object") requestCallerCache.set(req, res);
    return res;
  }

  if (!profile) {
    const res = {
      error: `No profile row for user ${userData.user.id}`,
      status: 403,
    };
    if (req && typeof req === "object") requestCallerCache.set(req, res);
    return res;
  }

  if (profile.is_active === false) {
    const res = {
      error: "Profile is inactive (is_active is false)",
      status: 403,
    };
    if (req && typeof req === "object") requestCallerCache.set(req, res);
    return res;
  }

  const okRes = {
    user: userData.user,
    profile,
    status: 200,
  };
  if (req && typeof req === "object") requestCallerCache.set(req, okRes);
  return okRes;
}
