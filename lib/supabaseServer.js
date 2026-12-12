import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import { supabaseConfig } from "./supabaseConfig";

const DEFAULT_SUPABASE_URL = "https://yabrgtrerjyzahmswbzw.supabase.co";

// Cache resolved caller auth per incoming Request object so multiple helpers
// during the same request never repeat auth.getUser + profiles lookups.
const requestCallerCache = new WeakMap();

// Speed: one page load fires 5-8 API calls with the SAME login token. Without
// this, each of them repeats "verify token" + "load profile" (2 round trips to
// Supabase) before doing any real work. Successful lookups are kept for a few
// seconds, and identical lookups happening at the same moment share one query.
// Failures are never cached. Trade-off: a role change or deactivation can take
// up to CALLER_CACHE_TTL_MS to be noticed.
const CALLER_CACHE_TTL_MS = 20 * 1000;
const CALLER_CACHE_MAX = 500;
const callerCache = new Map(); // tokenHash -> { at, value }
const callerInflight = new Map(); // tokenHash -> Promise

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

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

async function lookupCaller(client, token) {
  const { data: userData, error: userErr } = await client.auth.getUser(token);
  if (userErr || !userData?.user) {
    return {
      error: userErr?.message || "Invalid or expired session",
      status: 401,
    };
  }

  const { data: profile, error: profErr } = await client
    .from("profiles")
    .select("*")
    .eq("id", userData.user.id)
    .maybeSingle();

  if (profErr) {
    return { error: `Profile query error: ${profErr.message}`, status: 403 };
  }

  if (!profile) {
    return { error: `No profile row for user ${userData.user.id}`, status: 403 };
  }

  if (profile.is_active === false) {
    return { error: "Profile is inactive (is_active is false)", status: 403 };
  }

  return { user: userData.user, profile, status: 200 };
}

export async function getCallerProfile(req, supabaseAdmin = null) {
  const client = supabaseAdmin || getServiceSupabase();

  if (req && typeof req === "object" && requestCallerCache.has(req)) {
    return requestCallerCache.get(req);
  }

  const remember = (res) => {
    if (req && typeof req === "object") requestCallerCache.set(req, res);
    return res;
  };

  const token = extractBearerToken(req);
  if (!token) {
    return remember({ error: "Missing bearer token", status: 401 });
  }

  const key = hashToken(token);
  const now = Date.now();

  const hit = callerCache.get(key);
  if (hit && now - hit.at < CALLER_CACHE_TTL_MS) {
    return remember(hit.value);
  }

  let pending = callerInflight.get(key);
  if (!pending) {
    pending = lookupCaller(client, token)
      .then((res) => {
        if (res.status === 200) {
          if (callerCache.size >= CALLER_CACHE_MAX) {
            // drop expired entries, then the oldest one if still full
            for (const [k, v] of callerCache) {
              if (Date.now() - v.at >= CALLER_CACHE_TTL_MS) callerCache.delete(k);
            }
            if (callerCache.size >= CALLER_CACHE_MAX) {
              callerCache.delete(callerCache.keys().next().value);
            }
          }
          callerCache.set(key, { at: Date.now(), value: res });
        }
        return res;
      })
      .finally(() => {
        callerInflight.delete(key);
      });
    callerInflight.set(key, pending);
  }

  return remember(await pending);
}
