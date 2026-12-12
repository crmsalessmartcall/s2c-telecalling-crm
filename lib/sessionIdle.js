// Shared 15-minute inactivity rule for session logs (no DB writes).
export const SESSION_IDLE_MS = 15 * 60 * 1000;

// If a session is still "active" but its last activity was > 15 min ago,
// treat it as an inactivity logout at last_seen_at + 15 min.
export function deriveIdleEnd(row, nowMs = Date.now()) {
  if (!row || String(row.status || "").toLowerCase() !== "active" || row.ended_at) {
    return null;
  }
  const seen = new Date(row.last_seen_at || row.logged_in_at || row.created_at || "").getTime();
  if (Number.isNaN(seen)) return null;
  const endMs = seen + SESSION_IDLE_MS;
  if (endMs > nowMs) return null;
  return new Date(endMs).toISOString();
}

// Real "last active" end of a session, as ISO string (or "" if still live).
// - manual logout: ended_at (exact)
// - inactivity / kicked out: ended_at is only when the system NOTICED it
//   (often hours later), so cap it at last_seen_at + 15 min.
// - still "active" but idle > 15 min: last_seen_at + 15 min.
export function getRealEnd(row, nowMs = Date.now()) {
  if (!row) return "";
  const st = String(row.status || "").toLowerCase();
  const idleEnd = deriveIdleEnd(row, nowMs);
  if (idleEnd) return idleEnd;
  if (st === "active" && !row.ended_at) return "";
  const endMs = row.ended_at ? new Date(row.ended_at).getTime() : NaN;
  if (st === "logged_out" || st === "logout") {
    return Number.isNaN(endMs) ? "" : new Date(endMs).toISOString();
  }
  const seenMs = row.last_seen_at ? new Date(row.last_seen_at).getTime() : NaN;
  if (!Number.isNaN(seenMs)) {
    const cap = seenMs + SESSION_IDLE_MS;
    return new Date(Number.isNaN(endMs) ? cap : Math.min(endMs, cap)).toISOString();
  }
  return Number.isNaN(endMs) ? "" : new Date(endMs).toISOString();
}
