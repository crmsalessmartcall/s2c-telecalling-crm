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
