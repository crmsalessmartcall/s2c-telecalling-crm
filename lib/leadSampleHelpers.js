export function getTenantSampleUserIds(teamUsers = []) {
  const users = Array.isArray(teamUsers) ? teamUsers : [];
  const first = users[0] || {};
  const second = users[1] || users[0] || {};
  return {
    firstUserId: first.user_id || first.id || "",
    secondUserId: second.user_id || second.id || "",
  };
}

export function buildLeadCsvSample(teamUsers = []) {
  const { firstUserId, secondUserId } = getTenantSampleUserIds(teamUsers);
  const sampleRows = [
    [
      "name",
      "phone",
      "email",
      "status",
      "source",
      "user_id",
      "notes",
      "amount",
      "remark",
      "serial_number",
    ],
    [
      "Rahul Sharma",
      "9876543210",
      "rahul.sharma@example.com",
      "new",
      "csv_import",
      firstUserId,
      "Interested in callback",
      "25000",
      "Morning slot preferred",
      "SN-1001",
    ],
    [
      "Priya Nair",
      "9822334455",
      "priya.nair@example.com",
      "new",
      "csv_import",
      secondUserId,
      "Requested brochure",
      "40000",
      "Follow up after 3 PM",
      "SN-1002",
    ],
  ];

  return sampleRows
    .map((row) =>
      row
        .map((cell) => {
          const s = cell === null || cell === undefined ? "" : String(cell);
          return `"${s.replace(/"/g, '""')}"`;
        })
        .join(",")
    )
    .join("\n");
}

export function downloadLeadCsvSample(filename = "sample-leads.csv", teamUsers = []) {
  const csvContent = buildLeadCsvSample(teamUsers);
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function buildIngestCurlSample({ origin = "", projectId = "", tenantId = "" } = {}) {
  const baseUrl = origin || "http://localhost:3000";
  const endpoint = projectId
    ? `${baseUrl}/api/campaigns/${projectId}/ingest`
    : `${baseUrl}/api/leads`;

  const payload = {
    ...(tenantId ? { tenant_id: tenantId } : {}),
    ...(projectId ? { project_id: projectId } : {}),
    leads: [
      {
        name: "API Test Lead",
        phone: "9811223344",
        email: "apitest@example.com",
        source: "rest_api",
        notes: "Ingested via REST API",
        custom_fields: {
          amount: "15000",
          remark: "High intent",
        },
      },
    ],
  };

  return `curl -X POST "${endpoint}" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer YOUR_ACCESS_TOKEN" \\
  -d '${JSON.stringify(payload, null, 2)}'`;
}

const RESERVED_CUSTOM_KEYS = new Set([
  "call_history",
  "call_form_data",
  "form_responses",
  "secondary_phones",
]);

function extractFormResponsesMap(cf) {
  if (!cf || typeof cf !== "object") return {};
  if (cf.call_form_data && typeof cf.call_form_data === "object") {
    return cf.call_form_data;
  }
  if (cf.form_responses && typeof cf.form_responses === "object") {
    return cf.form_responses;
  }
  return {};
}

export function exportLeadsWithFormDataToCsv(
  rows = [],
  filename = "campaign-leads-export.csv",
  callFields = []
) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const safeCallFields = Array.isArray(callFields) ? callFields : [];

  const standardHeaders = [
    "id",
    "name",
    "phone",
    "email",
    "status",
    "disposition",
    "secondary_disposition",
    "sub_disposition",
    "assigned_to",
    "source",
    "follow_up_at",
    "last_called_at",
    "notes",
    "created_at",
  ];

  const customFieldKeysSet = new Set();
  const formKeysSet = new Set();

  for (const cf of safeCallFields) {
    if (cf?.field_key && !standardHeaders.includes(cf.field_key)) {
      customFieldKeysSet.add(cf.field_key);
    }
  }

  for (const row of safeRows) {
    const cf =
      row?.custom_fields && typeof row.custom_fields === "object" ? row.custom_fields : {};
    const formObj = extractFormResponsesMap(cf);
    const formKeyNames = new Set(Object.keys(formObj));

    for (const k of formKeyNames) {
      if (k) formKeysSet.add(k);
    }

    for (const [k, v] of Object.entries(cf)) {
      if (!k || RESERVED_CUSTOM_KEYS.has(k) || formKeyNames.has(k)) continue;
      if (v !== undefined && v !== null && typeof v !== "object") {
        customFieldKeysSet.add(k);
      }
    }
  }

  const customFieldKeys = Array.from(customFieldKeysSet);
  const formKeys = Array.from(formKeysSet);

  const headers = [
    ...standardHeaders,
    ...customFieldKeys.map((k) => `Field: ${k}`),
    ...formKeys.map((k) => `Form: ${k}`),
  ];

  const escapeCsv = (val) => {
    if (val === null || val === undefined) return '""';
    const str = typeof val === "object" ? JSON.stringify(val) : String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };

  const lines = [
    headers.map(escapeCsv).join(","),
    ...safeRows.map((row) => {
      const cf =
        row?.custom_fields && typeof row.custom_fields === "object" ? row.custom_fields : {};
      const formObj = extractFormResponsesMap(cf);

      const standardCells = standardHeaders.map((key) => {
        if (key === "secondary_disposition" || key === "sub_disposition") {
          return (
            row?.[key] ??
            row?.secondary_disposition ??
            row?.sub_disposition ??
            cf?.[key] ??
            cf?.secondary_disposition ??
            cf?.sub_disposition ??
            ""
          );
        }
        if (key in row && row[key] !== undefined && row[key] !== null) {
          return row[key];
        }
        return cf[key] ?? "";
      });

      const customCells = customFieldKeys.map((k) =>
        row?.[k] !== undefined && row?.[k] !== null ? row[k] : cf[k] ?? ""
      );

      const formCells = formKeys.map((k) => formObj[k] ?? cf[k] ?? "");

      return [...standardCells, ...customCells, ...formCells].map(escapeCsv).join(",");
    }),
  ];

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
