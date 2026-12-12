import { isClosedStatusLike, resolveFollowUp } from "@/lib/dispositionConfig";

export const CALL_ALLOWED_ROLES = new Set([
  "supervisor",
  "sv",
  "team_leader",
  "team_lead",
  "tl",
  "agent",
  "telecaller",
]);

export function canRoleMakePendingCalls(role) {
  return CALL_ALLOWED_ROLES.has(String(role || "").trim().toLowerCase());
}

export function isManagerLikeRole(role) {
  return ["supervisor", "sv", "team_leader", "team_lead", "tl"].includes(
    String(role || "").trim().toLowerCase()
  );
}

export function getCustomFields(lead) {
  return lead?.custom_fields && typeof lead.custom_fields === "object"
    ? lead.custom_fields
    : {};
}

export function getSecondaryDisposition(lead) {
  const cf = getCustomFields(lead);
  return (
    lead?.secondary_disposition ||
    lead?.sub_disposition ||
    cf?.secondary_disposition ||
    cf?.sub_disposition ||
    ""
  );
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

export function getSavedFormDataMap(lead) {
  const cf = getCustomFields(lead);
  if (cf.call_form_data && typeof cf.call_form_data === "object") {
    return cf.call_form_data;
  }
  if (cf.form_responses && typeof cf.form_responses === "object") {
    return cf.form_responses;
  }
  return {};
}

export function getUploadTypeLabel(lead) {
  const cf = getCustomFields(lead);
  const raw = String(
    lead?.upload_type ||
      lead?.ingestion_type ||
      lead?.entry_type ||
      cf?.upload_type ||
      cf?.ingestion_type ||
      cf?.entry_type ||
      lead?.source ||
      ""
  )
    .trim()
    .toLowerCase();

  if (
    raw.includes("api") ||
    raw.includes("webhook") ||
    raw.includes("ingest") ||
    raw.includes("rest")
  ) {
    return "API";
  }
  if (
    raw.includes("csv") ||
    raw.includes("excel") ||
    raw.includes("xls") ||
    raw.includes("xlsx") ||
    raw.includes("file") ||
    raw.includes("upload") ||
    raw.includes("bulk")
  ) {
    return "CSV";
  }
  if (raw.includes("manual") || raw.includes("ui") || raw.includes("form")) {
    return "Manual";
  }
  return raw ? raw.toUpperCase() : "Manual";
}

export function formatCreatedDateTime(lead) {
  const raw =
    lead?.created_at ||
    lead?.createdAt ||
    getCustomFields(lead)?.created_at ||
    "";
  if (!raw) return "—";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return String(raw);
  return parsed.toLocaleString();
}

export function formatFollowUpLabel(lead) {
  if (!lead?.follow_up_at) return "";
  const d = new Date(lead.follow_up_at);
  if (Number.isNaN(d.getTime())) return String(lead.follow_up_at);
  return d.toLocaleString();
}

export function toLocalDateTimeInputValue(dateOrMs = Date.now()) {
  const d = new Date(dateOrMs);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

// secondaryName: when the disposition has secondary options, the chosen
// secondary decides whether a follow-up is needed (falls back to the primary).
export function dispositionNeedsFollowUp(dispObj, dispName, secondaryName = "") {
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

export function getInteractionHistory(lead) {
  const cf = getCustomFields(lead);
  const rawList = Array.isArray(lead?.call_history)
    ? lead.call_history
    : Array.isArray(lead?.interactions)
    ? lead.interactions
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
      details: entry?.details || entry?.info || "",
    }));
  }

  if (lead?.last_called_at || lead?.disposition || lead?.notes) {
    return [
      {
        id: `hist-latest-${lead?.id || "0"}`,
        timestamp: lead.last_called_at || lead.updated_at || "",
        disposition: lead.disposition || "—",
        secondaryDisposition: getSecondaryDisposition(lead),
        comment: lead.notes || cf?.remark || "—",
        duration: lead.call_duration || cf?.call_duration || "—",
        details: cf?.call_details || "",
      },
    ];
  }

  return [];
}

export function maskPhone(phone) {
  const raw = String(phone || "");
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function isClosedOrCompletedLead(lead, nowMs = Date.now()) {
  if (!lead) return true;
  if (lead?.is_closed === true || lead?.is_deleted === true) return true;
  if (lead?.follow_up_at) {
    const fuMs = new Date(lead.follow_up_at).getTime();
    if (!Number.isNaN(fuMs) && fuMs > nowMs) return true;
  }
  if (isClosedStatusLike(lead?.status)) {
    return true;
  }
  const disp = String(lead?.disposition || "").trim().toLowerCase();
  return disp === "close" || disp === "closed";
}

export function isFollowUpLead(lead) {
  if (!lead) return false;
  const st = String(lead.status || "").toLowerCase();
  const disp = String(lead.disposition || "").toLowerCase();
  return (
    Boolean(lead.follow_up_at) ||
    st === "follow_up" ||
    disp.includes("call back") ||
    disp.includes("callback")
  );
}

export function isFreshUnattendedLead(lead) {
  if (!lead) return false;
  if (isFollowUpLead(lead)) return false;
  const st = String(lead.status || "new").toLowerCase();
  const hasCalledAt = Boolean(lead.last_called_at);
  return !hasCalledAt && !lead.disposition && st === "new";
}

export function isPendingCallLead(lead, nowMs = Date.now()) {
  if (!lead || isClosedOrCompletedLead(lead, nowMs)) return false;
  return true;
}

/**
 * Role-scoped pending lead eligibility (same rule for every calling role):
 * - Supervisor / TL / Agent / Telecaller: leads assigned to them
 *   (`assigned_to === userId`) PLUS unassigned leads (`!lead.assigned_to`).
 *   Never leads assigned to someone else (those stay in Prospect Browse).
 *   An unassigned lead is assigned to the user when they call it.
 */
export function isLeadEligibleForRoleQueue(lead, role, userId) {
  if (!lead) return false;
  const ownerId = lead.assigned_to ? String(lead.assigned_to) : "";
  const currentId = userId ? String(userId) : "";

  // Unassigned pool is available to every calling role.
  if (!ownerId) return true;
  if (!currentId) return false;
  return ownerId === currentId;
}

/**
 * Own assigned leads come first; then unassigned leads.
 */
export function sortOwnFirstThenUnassigned(list, currentUserId, nowMs) {
  const uid = currentUserId ? String(currentUserId) : "";
  return [...list].sort((a, b) => {
    const aOwn = uid && String(a?.assigned_to || "") === uid ? 0 : 1;
    const bOwn = uid && String(b?.assigned_to || "") === uid ? 0 : 1;
    if (aOwn !== bOwn) return aOwn - bOwn;

    const aUnassigned = !a?.assigned_to ? 0 : 1;
    const bUnassigned = !b?.assigned_to ? 0 : 1;
    if (aUnassigned !== bUnassigned) return aUnassigned - bUnassigned;

    const aOverdue =
      a?.follow_up_at && new Date(a.follow_up_at).getTime() <= nowMs ? 0 : 1;
    const bOverdue =
      b?.follow_up_at && new Date(b.follow_up_at).getTime() <= nowMs ? 0 : 1;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;

    const aFu = a?.follow_up_at
      ? new Date(a.follow_up_at).getTime()
      : Number.POSITIVE_INFINITY;
    const bFu = b?.follow_up_at
      ? new Date(b.follow_up_at).getTime()
      : Number.POSITIVE_INFINITY;
    if (aFu !== bFu) return aFu - bFu;

    const aCreated = a?.created_at ? new Date(a.created_at).getTime() : 0;
    const bCreated = b?.created_at ? new Date(b.created_at).getTime() : 0;
    return aCreated - bCreated;
  });
}
