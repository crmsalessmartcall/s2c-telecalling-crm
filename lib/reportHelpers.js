import { isNotConnectedDisposition } from "@/lib/callOutcome";
import { isClosedStatusLike, isFollowUpStatusLike } from "@/lib/dispositionConfig";
import { getDescendantUserIds, isTenantAdminRole } from "@/lib/hierarchy";

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_REPORT_RANGE_MS = 31 * DAY_MS;
export const FIFTEEN_MIN_MS = 15 * 60 * 1000;
export const ONE_HOUR_MS = 60 * 60 * 1000;

export const COMPLETED_STATUSES = new Set([
  "closed",
  "completed",
  "converted",
  "won",
  "settled",
]);

export const OPEN_STATUSES = new Set([
  "new",
  "open",
  "fresh",
  "uncontacted",
  "in_progress",
  "in progress",
  "contacted",
]);

export function getTodayIstYmd() {
  const now = new Date();
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.toISOString().slice(0, 10);
}

export function getIstDayBounds(offsetDays = 0, explicitDateStr = "") {
  if (explicitDateStr && /^\d{4}-\d{2}-\d{2}$/.test(explicitDateStr)) {
    const [y, m, d] = explicitDateStr.split("-").map(Number);
    const start = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - IST_OFFSET_MS);
    return { start, end: new Date(start.getTime() + DAY_MS - 1) };
  }
  const now = new Date();
  const istShifted = new Date(now.getTime() + IST_OFFSET_MS);
  const todayStart = new Date(
    Date.UTC(
      istShifted.getUTCFullYear(),
      istShifted.getUTCMonth(),
      istShifted.getUTCDate(),
      0,
      0,
      0,
      0
    ) - IST_OFFSET_MS
  );
  const start = new Date(todayStart.getTime() + offsetDays * DAY_MS);
  return { start, end: new Date(start.getTime() + DAY_MS - 1) };
}

export function getDefaultPreviousDayYmd() {
  const bounds = getIstDayBounds(-2);
  const ist = new Date(bounds.start.getTime() + IST_OFFSET_MS);
  return ist.toISOString().slice(0, 10);
}

export function formatHour24To12AmPm(hour24) {
  const h = ((Number(hour24) % 24) + 24) % 24;
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:00 ${period}`;
}

export function formatTwelveHourSlotLabel(hour24) {
  const startLabel = formatHour24To12AmPm(hour24);
  const endLabel = formatHour24To12AmPm(hour24 + 1);
  return `${startLabel} – ${endLabel}`;
}

export function getIstHourOfDay(tsValue) {
  if (!tsValue) return null;
  const d = new Date(tsValue);
  if (Number.isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours();
}

export function formatDateTimeAmPm(tsValue) {
  if (!tsValue) return "-";
  const d = new Date(tsValue);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

/**
 * Enforces a maximum 1-month (31-day) window on any report date range.
 */
export function clampOneMonthRange(rawStart, rawEnd) {
  const fallbackEnd = getIstDayBounds(0).end;
  const end =
    rawEnd instanceof Date && !Number.isNaN(rawEnd.getTime()) ? rawEnd : fallbackEnd;
  let start =
    rawStart instanceof Date && !Number.isNaN(rawStart.getTime())
      ? rawStart
      : new Date(end.getTime() - MAX_REPORT_RANGE_MS);

  if (start.getTime() > end.getTime()) {
    start = new Date(end.getTime() - MAX_REPORT_RANGE_MS);
  }

  if (end.getTime() - start.getTime() > MAX_REPORT_RANGE_MS) {
    start = new Date(end.getTime() - MAX_REPORT_RANGE_MS);
  }

  return { start, end };
}

export function inDateRange(value, start, end) {
  if (!start && !end) return true;
  if (!value) return false;
  const ts = new Date(value).getTime();
  if (Number.isNaN(ts)) return false;
  if (start && ts < start.getTime()) return false;
  if (end && ts > end.getTime()) return false;
  return true;
}

export function classifyLeadBucket(lead) {
  const st = String(lead?.status || "new").trim().toLowerCase();
  if (COMPLETED_STATUSES.has(st) || isClosedStatusLike(st)) return "completed";
  if (
    lead?.follow_up_at ||
    isFollowUpStatusLike(st) ||
    ["reschedule"].includes(st)
  ) {
    return "pending";
  }
  if (OPEN_STATUSES.has(st) || !lead?.disposition) {
    return "open";
  }
  return "pending";
}

// Calls are made from the agent's own mobile, so the real call log is not
// available. The disposition the agent picks decides connected / not connected
// (see lib/callOutcome.js). Status and duration are only a fallback when no
// disposition was recorded.
export { isNotConnectedDisposition };

export function isConnectedCallRow(c) {
  const disp = String(c?.disposition || "").trim();
  if (disp && disp !== "-" && disp !== "—") {
    return !isNotConnectedDisposition(disp);
  }
  const status = String(c?.status || "").trim().toLowerCase();
  if (["not_connected", "failed", "no_answer", "busy"].includes(status)) return false;
  if (["connected", "completed", "answered"].includes(status)) return true;
  return Number(c?.duration_seconds || 0) > 0;
}

export function formatDuration(sec) {
  const total = Math.max(0, Math.round(Number(sec || 0)));
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}m ${rem}s`;
}

export function formatHhMmSs(seconds) {
  const sec = Math.max(0, Math.round(Number(seconds || 0)));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(rem).padStart(
    2,
    "0"
  )}`;
}

export function formatClock(tsValue) {
  if (!tsValue) return "-";
  const d = new Date(tsValue);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

export function extractCustomFormEntries(callRow = {}, linkedLead = null) {
  const entries = {};
  const candidates = [
    callRow?.form_data,
    callRow?.custom_fields,
    callRow?.form_values,
    callRow?.responses,
    callRow?.metadata?.form_data,
    callRow?.metadata?.custom_fields,
    linkedLead?.form_data,
    linkedLead?.custom_fields,
  ];

  for (const obj of candidates) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
    for (const [rawKey, rawVal] of Object.entries(obj)) {
      const key = String(rawKey || "").trim();
      if (!key) continue;
      if (rawVal === undefined || rawVal === null || rawVal === "") continue;
      if (entries[key] === undefined) {
        entries[key] =
          typeof rawVal === "object" ? JSON.stringify(rawVal) : String(rawVal);
      }
    }
  }

  return entries;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportRowsToCsv(filename, headers, rows) {
  const escapeCell = (val) => {
    const str = val === null || val === undefined ? "" : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.map(escapeCell).join(","),
    ...rows.map((r) => r.map(escapeCell).join(",")),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\n")], {
    type: "text/csv;charset=utf-8;",
  });
  triggerDownload(blob, filename);
}

function escapeXml(val) {
  const str = val === null || val === undefined ? "" : String(val);
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeSheetName(name, fallback = "Sheet") {
  const cleaned = String(name || fallback)
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31);
  return cleaned || fallback;
}

export function exportMultiSheetWorkbook(filename, sheets = []) {
  const worksheetXml = sheets
    .map((sheet) => {
      const safeName = escapeXml(sanitizeSheetName(sheet.name, "Report"));
      const allRows = [sheet.headers || [], ...(sheet.rows || [])];
      const rowsXml = allRows
        .map((row, rIdx) => {
          const isHeader = rIdx === 0;
          const cellsXml = (row || [])
            .map((cell) => {
              const raw = cell === null || cell === undefined ? "" : String(cell);
              const isNum =
                !isHeader &&
                raw.trim() !== "" &&
                !/^[0-9]{1,2}\/[0-9]{1,2}\/[0-9]{2,4}/.test(raw.trim()) &&
                !/^[+-]?0[0-9]+/.test(raw.trim()) &&
                Number.isFinite(Number(raw)) &&
                String(Number(raw)) === raw.trim();
              const cellType = isNum ? "Number" : "String";
              const styleAttr = isHeader ? ' ss:StyleID="HeaderStyle"' : "";
              return `<Cell${styleAttr}><Data ss:Type="${cellType}">${escapeXml(raw)}</Data></Cell>`;
            })
            .join("");
          return `<Row>${cellsXml}</Row>`;
        })
        .join("");

      return `<Worksheet ss:Name="${safeName}"><Table>${rowsXml}</Table></Worksheet>`;
    })
    .join("");

  const workbookXml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Calibri" ss:Size="11"/>
    </Style>
    <Style ss:ID="HeaderStyle">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#0F172A"/>
      <Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  ${worksheetXml}
</Workbook>`;

  const blob = new Blob([workbookXml], {
    type: "application/vnd.ms-excel;charset=utf-8;",
  });
  triggerDownload(blob, filename);
}

export function resolveHierarchyVisibleUsers(allUsers = [], callerProfile = null) {
  const users = Array.isArray(allUsers) ? allUsers : [];
  if (!callerProfile?.id) return users;

  const myId = String(callerProfile.id);
  const role = String(callerProfile.role || "").trim().toLowerCase();

  if (
    isTenantAdminRole(role) ||
    ["super_admin", "admin", "billing", "support", "noc", "provisioning", "platform_ops"].includes(
      role
    )
  ) {
    return users;
  }

  if (role === "agent") {
    return users.filter((u) => String(u.id) === myId);
  }

  const allowedIds = getDescendantUserIds(users, myId);
  allowedIds.add(myId);

  return users.filter((u) => allowedIds.has(String(u.id)));
}
