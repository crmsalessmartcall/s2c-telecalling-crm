// Shared rules for dispositions, secondary dispositions, follow-up and status.
// Used by settings screens, calling screens and reports so they all agree.

export const DEFAULT_STATUSES = [
  { id: "default-new", name: "new", status_type: "open", is_default: true },
  { id: "default-contacted", name: "contacted", status_type: "open", is_default: true },
  { id: "default-follow_up", name: "follow_up", status_type: "follow_up", is_default: true },
  { id: "default-converted", name: "converted", status_type: "closed", is_default: true },
  { id: "default-closed", name: "closed", status_type: "closed", is_default: true },
];

export const STATUS_TYPES = [
  { id: "open", label: "Open (still workable)" },
  { id: "follow_up", label: "Follow-up (waiting for callback)" },
  { id: "closed", label: "Closed (no more calls)" },
];

const lower = (v) => String(v || "").trim().toLowerCase();

export function statusList(statuses) {
  return Array.isArray(statuses) && statuses.length > 0 ? statuses : DEFAULT_STATUSES;
}

export function findStatus(statuses, name) {
  const n = lower(name);
  if (!n) return null;
  return statusList(statuses).find((s) => lower(s?.name) === n) || null;
}

// open | follow_up | closed. Unknown names fall back to the old built-in rules.
export function getStatusType(statuses, name) {
  const found = findStatus(statuses, name);
  if (found?.status_type) return lower(found.status_type);
  const n = lower(name);
  if (["closed", "converted", "completed", "won", "lost", "archived", "deleted"].includes(n)) {
    return "closed";
  }
  if (["follow_up", "follow-up", "pending", "callback", "call_back"].includes(n)) {
    return "follow_up";
  }
  return "open";
}

export function isClosedStatusName(name, statuses) {
  return getStatusType(statuses, name) === "closed";
}

export function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string" && raw.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function secondaryNames(disp) {
  const raw = Array.isArray(disp?.secondary_options)
    ? disp.secondary_options
    : Array.isArray(disp?.sub_dispositions)
    ? disp.sub_dispositions
    : typeof disp?.secondary_options === "string"
    ? disp.secondary_options.split(",")
    : typeof disp?.sub_dispositions === "string"
    ? disp.sub_dispositions.split(",")
    : [];
  return raw.map((s) => String(s || "").trim()).filter(Boolean);
}

// One entry per secondary: { name, requires_followup: true|false|null, linked_status }
// requires_followup null = not set for this secondary, inherit from the primary.
export function getSecondaryConfig(disp) {
  const saved = parseJsonArray(disp?.secondary_config);
  return secondaryNames(disp).map((name) => {
    const hit = saved.find((s) => lower(s?.name) === lower(name));
    return {
      name,
      requires_followup:
        typeof hit?.requires_followup === "boolean" ? hit.requires_followup : null,
      linked_status: String(hit?.linked_status || "").trim(),
    };
  });
}

// No secondaries -> the primary flag decides.
// Has secondaries -> the chosen secondary decides; if it has no own setting it
// inherits the primary flag (so existing data keeps working).
export function resolveFollowUp(disp, secondaryName) {
  if (!disp) return false;
  const primaryFlag = Boolean(disp.requires_followup);
  const cfg = getSecondaryConfig(disp);
  if (cfg.length === 0 || !secondaryName) return primaryFlag;
  const hit = cfg.find((s) => lower(s.name) === lower(secondaryName));
  if (!hit) return primaryFlag;
  return hit.requires_followup === null ? primaryFlag : hit.requires_followup;
}

// Status linked to the selected secondary, else to the primary, else "".
export function resolveLinkedStatus(disp, secondaryName) {
  if (!disp) return "";
  const hit = getSecondaryConfig(disp).find(
    (s) => lower(s.name) === lower(secondaryName)
  );
  return hit?.linked_status || String(disp.linked_status || "").trim() || "";
}

// Status to save on the lead after a call.
//  1. status linked to the disposition / secondary disposition
//  2. otherwise the old behaviour (follow_up / closed / contacted)
export function computeNextLeadStatus({
  disp,
  dispName,
  secondaryName,
  needsFollowUp,
  statuses,
}) {
  const linked = resolveLinkedStatus(disp, secondaryName);
  if (linked) return linked;
  const n = lower(dispName);
  if (n === "close" || n === "closed") return "closed";
  if (needsFollowUp) return "follow_up";
  return "contacted";
}

// ---------------------------------------------------------------------------
// App-wide registry of configured statuses (all campaigns the user can see).
// Screens that only look at a lead's status text (queues, follow-ups, reports)
// use this to know which custom statuses are "closed" or "follow-up".
// ---------------------------------------------------------------------------
const BUILTIN_CLOSED = ["closed", "converted", "completed", "won", "lost", "archived", "deleted"];
const BUILTIN_FOLLOW_UP = ["follow_up", "follow-up", "pending", "callback", "call_back"];
const registeredClosed = new Set();
const registeredFollowUp = new Set();

export function registerCampaignStatuses(list) {
  registeredClosed.clear();
  registeredFollowUp.clear();
  for (const s of Array.isArray(list) ? list : []) {
    const n = lower(s?.name);
    if (!n) continue;
    const t = lower(s?.status_type);
    if (t === "closed") registeredClosed.add(n);
    else if (t === "follow_up") registeredFollowUp.add(n);
  }
}

export function isClosedStatusLike(name) {
  const n = lower(name);
  return BUILTIN_CLOSED.includes(n) || registeredClosed.has(n);
}

export function isFollowUpStatusLike(name) {
  const n = lower(name);
  return BUILTIN_FOLLOW_UP.includes(n) || registeredFollowUp.has(n);
}
