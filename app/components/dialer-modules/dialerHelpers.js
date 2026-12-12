import { isClosedStatusLike, resolveFollowUp } from "@/lib/dispositionConfig";
export const PAGE_SIZE_OPTIONS = [10, 15, 25, 50, 100];
export const MAX_PAGE_SIZE = 100;

export function sanitizePageSize(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return 10;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(num)));
}

export function getDispositionProjectId(disp) {
  return disp?.project_id || disp?.campaign_id || disp?.projectId || "";
}

export function extractSecondaryOptions(disp) {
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

export function getCustomFields(lead) {
  return lead?.custom_fields && typeof lead.custom_fields === "object"
    ? lead.custom_fields
    : {};
}

export function getLeadFieldValue(lead, key) {
  if (!lead || !key) return "";
  if (key in lead && lead[key] !== undefined && lead[key] !== null) {
    return lead[key];
  }
  const cf = getCustomFields(lead);
  if (key in cf && cf[key] !== undefined && cf[key] !== null) {
    return cf[key];
  }
  return "";
}

export function getLeadEmail(lead) {
  if (!lead) return "";
  const direct =
    lead.email ||
    lead.customer_email ||
    lead.email_address ||
    getLeadFieldValue(lead, "email") ||
    getLeadFieldValue(lead, "customer_email") ||
    "";
  return String(direct || "").trim();
}

export function formatLocalInput(isoOrMs) {
  if (!isoOrMs) return "";
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function getFutureMinLocalInput() {
  return formatLocalInput(Date.now() + 60 * 1000);
}

export function formatDurationClock(totalSeconds) {
  const sec = Math.max(0, Number(totalSeconds || 0));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function maskPhone(phone) {
  const raw = String(phone || "");
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function normalizeTokenKey(key) {
  return String(key || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function applyMergeTokens(text, tokenMap = {}) {
  const src = String(text || "");
  if (!src) return "";

  const lookup = new Map();
  for (const [k, v] of Object.entries(tokenMap || {})) {
    const val = v === undefined || v === null ? "" : String(v);
    if (k) {
      lookup.set(String(k).trim().toLowerCase(), val);
      const norm = normalizeTokenKey(k);
      if (norm && !lookup.has(norm)) lookup.set(norm, val);
    }
  }

  return src.replace(
    /\{\{\s*([^{}]+?)\s*\}\}|\{\s*([^{}]+?)\s*\}|\[\[\s*([^\[\]]+?)\s*\]\]|%([a-zA-Z0-9_.-]+)%/g,
    (match, t1, t2, t3, t4) => {
      const name = String(t1 || t2 || t3 || t4 || "").trim();
      if (!name) return match;
      const lower = name.toLowerCase();
      const norm = normalizeTokenKey(name);
      if (lookup.has(lower)) return lookup.get(lower);
      if (norm && lookup.has(norm)) return lookup.get(norm);
      return match;
    }
  );
}

export function launchTelephoneLink(rawPhone) {
  const cleaned = String(rawPhone || "").replace(/[^+\d]/g, "");
  if (!cleaned || typeof window === "undefined") return false;
  const href = `tel:${cleaned}`;
  try {
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.rel = "noopener noreferrer";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } catch {
    window.location.href = href;
  }
  return true;
}

export function getStatusBadgeStyle(status) {
  const st = String(status || "new").toLowerCase();
  if (st === "converted" || st === "connected" || st === "completed") {
    return { bg: "#dcfce7", color: "#166534", border: "#86efac", label: `✓ ${st}` };
  }
  if (st === "follow_up") {
    return { bg: "#fef3c7", color: "#92400e", border: "#fcd34d", label: "⏰ Follow-Up" };
  }
  if (st === "closed" || st === "no_answer" || st === "busy") {
    return { bg: "#fee2e2", color: "#991b1b", border: "#fca5a5", label: `• ${st}` };
  }
  return { bg: "#dbeafe", color: "#1e40af", border: "#93c5fd", label: "✨ Fresh Lead" };
}

export function isLeadClosedOrDone(lead) {
  if (!lead || lead.is_deleted || lead.is_closed === true) return true;
  if (isClosedStatusLike(lead.status)) return true;
  const disp = String(lead.disposition || "").trim().toLowerCase();
  return disp === "close" || disp === "closed";
}

export function isFutureFollowUp(lead, nowMs = Date.now()) {
  if (!lead?.follow_up_at) return false;
  const fuMs = new Date(lead.follow_up_at).getTime();
  if (Number.isNaN(fuMs)) return false;
  return fuMs > nowMs + 60000;
}

export function isOverdueOrDueFollowUp(lead, nowMs = Date.now()) {
  if (isLeadClosedOrDone(lead)) return false;
  if (isFutureFollowUp(lead, nowMs)) return false;
  const st = String(lead?.status || "").toLowerCase();
  const disp = String(lead?.disposition || "").toLowerCase();
  const hasFuFlag = st === "follow_up" || disp.includes("call back") || disp.includes("follow");
  if (!lead?.follow_up_at) return false;
  const fuMs = new Date(lead.follow_up_at).getTime();
  if (Number.isNaN(fuMs)) return false;
  return fuMs <= nowMs + 60000 || (hasFuFlag && fuMs <= nowMs + 60000);
}

export function isFreshDialableLead(lead, nowMs = Date.now()) {
  if (isLeadClosedOrDone(lead)) return false;
  if (isFutureFollowUp(lead, nowMs)) return false;
  if (isOverdueOrDueFollowUp(lead, nowMs)) return false;
  const st = String(lead?.status || "new").toLowerCase();
  return st === "new" || (!lead?.last_called_at && !lead?.disposition && st !== "follow_up");
}

export function isDialableNow(lead, nowMs = Date.now()) {
  if (isLeadClosedOrDone(lead)) return false;
  if (isFutureFollowUp(lead, nowMs)) return false;
  return isOverdueOrDueFollowUp(lead, nowMs) || isFreshDialableLead(lead, nowMs);
}

export function dispositionRequiresFollowUp(dispObj, dispName, secondaryName = "") {
  if (dispObj && typeof dispObj.requires_followup === "boolean") {
    return resolveFollowUp(dispObj, secondaryName);
  }
  const lower = String(dispName || "").toLowerCase();
  return (
    lower.includes("follow") ||
    lower.includes("call back") ||
    lower.includes("callback")
  );
}

export function getLeadHistory(lead, matchingLogs = []) {
  const cf = getCustomFields(lead);
  const rawList = Array.isArray(lead?.call_history)
    ? lead.call_history
    : Array.isArray(cf?.call_history)
    ? cf.call_history
    : [];

  if (rawList.length > 0) {
    return rawList.map((entry, idx) => ({
      id: entry?.id || `hist-${idx}`,
      timestamp: entry?.timestamp || entry?.called_at || entry?.created_at || "",
      disposition: entry?.disposition || "—",
      secondaryDisposition:
        entry?.secondary_disposition || entry?.sub_disposition || "",
      comment: entry?.comment || entry?.remark || entry?.notes || "—",
      duration: entry?.duration || entry?.call_duration || "—",
    }));
  }

  if (Array.isArray(matchingLogs) && matchingLogs.length > 0) {
    return matchingLogs.map((c, idx) => ({
      id: c?.id || `log-${idx}`,
      timestamp: c?.created_at || "",
      disposition: c?.disposition || c?.status || "—",
      secondaryDisposition:
        c?.secondary_disposition || c?.sub_disposition || "",
      comment: c?.notes || c?.remark || "—",
      duration:
        c?.duration_seconds !== undefined && c?.duration_seconds !== null
          ? `${c.duration_seconds}s`
          : "—",
    }));
  }

  if (lead?.last_called_at || lead?.disposition || lead?.notes) {
    return [
      {
        id: `hist-latest-${lead?.id || "0"}`,
        timestamp: lead.last_called_at || lead.updated_at || "",
        disposition: lead.disposition || "—",
        secondaryDisposition:
          lead.secondary_disposition || lead.sub_disposition || "",
        comment: lead.notes || getLeadFieldValue(lead, "remark") || "—",
        duration: lead.call_duration || cf.call_duration || "—",
      },
    ];
  }

  return [];
}

export function matchesFilter(lead, filter, nowMs) {
  if (!isDialableNow(lead, nowMs)) return false;

  if (Array.isArray(filter.campaignIds) && filter.campaignIds.length > 0) {
    const allowed = new Set(filter.campaignIds.map(String));
    if (!allowed.has(String(lead.project_id || ""))) return false;
  }

  if (filter.customerName && filter.customerName.trim()) {
    const nameNeedle = filter.customerName.trim().toLowerCase();
    const leadName = String(lead.name || "").toLowerCase();
    if (!leadName.includes(nameNeedle)) return false;
  }

  if (filter.phoneQuery && filter.phoneQuery.trim()) {
    const phoneNeedle = filter.phoneQuery.trim().toLowerCase();
    const digitsNeedle = phoneNeedle.replace(/\D/g, "");
    const rawPhone = String(lead.phone || "").toLowerCase();
    const rawDigits = rawPhone.replace(/\D/g, "");
    const matchesText = rawPhone.includes(phoneNeedle);
    const matchesDigits = digitsNeedle.length > 0 && rawDigits.includes(digitsNeedle);
    if (!matchesText && !matchesDigits) return false;
  }

  if (filter.createdDate) {
    const createdIso = lead.created_at ? formatLocalInput(lead.created_at).slice(0, 10) : "";
    if (createdIso !== filter.createdDate) return false;
  }

  if (filter.status !== "all" && (lead.status || "new") !== filter.status) return false;

  const isFresh = isFreshDialableLead(lead, nowMs);
  const isOverdueFu = isOverdueOrDueFollowUp(lead, nowMs);

  if (filter.callKind === "fresh" && !isFresh) return false;
  if (filter.callKind === "followup" && !isOverdueFu) return false;
  if (filter.callKind === "fresh_and_followup" && !isFresh && !isOverdueFu) return false;

  return true;
}

export function buildRoundRobinCampaignQueue(leadsList, orderedCampaignIds) {
  const buckets = new Map();
  const discoveredOrder = [];

  for (const cid of orderedCampaignIds || []) {
    const key = String(cid);
    if (!buckets.has(key)) {
      buckets.set(key, []);
      discoveredOrder.push(key);
    }
  }

  for (const lead of leadsList || []) {
    const key = String(lead.project_id || "__none__");
    if (!buckets.has(key)) {
      buckets.set(key, []);
      discoveredOrder.push(key);
    }
    buckets.get(key).push(lead);
  }

  const result = [];
  let addedInPass = true;
  let passIdx = 0;

  while (addedInPass) {
    addedInPass = false;
    for (const key of discoveredOrder) {
      const list = buckets.get(key) || [];
      if (passIdx < list.length) {
        result.push(list[passIdx]);
        addedInPass = true;
      }
    }
    passIdx += 1;
  }

  return result;
}
