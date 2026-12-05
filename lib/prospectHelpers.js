import { exportLeadsWithFormDataToCsv } from "@/lib/leadSampleHelpers";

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

export function dispositionNeedsFollowUp(dispObj, dispName) {
  if (dispObj && typeof dispObj.requires_followup === "boolean") {
    return dispObj.requires_followup;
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
        comment: lead.notes || getLeadFieldValue(lead, "remark") || "—",
        duration: lead.call_duration || cf.call_duration || "—",
        details: cf.call_details || "",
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

export function toStartOfDayMs(dateStr) {
  if (!dateStr) return null;
  const d = new Date(`${dateStr}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

export function toEndOfDayMs(dateStr) {
  if (!dateStr) return null;
  const d = new Date(`${dateStr}T23:59:59.999`);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

export function getStatusBadgeStyle(status) {
  const normalized = String(status || "new").toLowerCase();
  if (normalized === "converted") {
    return { background: "#dcfce7", color: "#166534", border: "1px solid #bbf7d0" };
  }
  if (normalized === "follow_up") {
    return { background: "#fef3c7", color: "#92400e", border: "1px solid #fde68a" };
  }
  if (normalized === "contacted") {
    return { background: "#dbeafe", color: "#1e40af", border: "1px solid #bfdbfe" };
  }
  if (normalized === "closed") {
    return { background: "#f1f5f9", color: "#475569", border: "1px solid #cbd5e1" };
  }
  return { background: "#ecfdf5", color: "#047857", border: "1px solid #a7f3d0" };
}

export function downloadFilteredCsv(rows, callFields = []) {
  exportLeadsWithFormDataToCsv(
    rows || [],
    `prospects-export-${new Date().toISOString().slice(0, 10)}.csv`,
    callFields
  );
}
