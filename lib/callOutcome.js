// Single place that decides whether a call counts as "connected".
// Calls are placed from the agent's own mobile phone, so the app never sees the
// real call log. The disposition the agent picks is the source of truth.

const NOT_CONNECTED_KEYWORDS = [
  "rnr",
  "not reachable",
  "unreachable",
  "busy",
  "switch", // switched off / switch off
  "no answer",
  "not answer",
  "unanswered",
  "ringing",
  "failed",
  "voicemail",
  "voice mail",
  "not picked",
  "not pick",
  "not connected",
  "out of coverage",
  "not responding",
  "disconnected",
];

const lower = (v) => String(v || "").trim().toLowerCase();

export function isNotConnectedDisposition(disp) {
  const d = lower(disp);
  if (!d || d === "-" || d === "—") return false;
  return NOT_CONNECTED_KEYWORDS.some((k) => d.includes(k));
}

// Value stored in call_logs.status when an agent saves a disposition.
export function callStatusFromDisposition(disp) {
  return isNotConnectedDisposition(disp) ? "not_connected" : "connected";
}
