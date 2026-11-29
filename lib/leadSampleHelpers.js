export function downloadLeadCsvSample(filename = "sample-leads.csv") {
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
      "",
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
      "",
      "Requested brochure",
      "40000",
      "Follow up after 3 PM",
      "SN-1002",
    ],
  ];

  const csvContent = sampleRows
    .map((row) =>
      row
        .map((cell) => {
          const s = cell === null || cell === undefined ? "" : String(cell);
          return `"${s.replace(/"/g, '""')}"`;
        })
        .join(",")
    )
    .join("\n");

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

export function exportLeadsWithFormDataToCsv(rows = [], filename = "campaign-leads-export.csv") {
  const formKeysSet = new Set();

  for (const row of rows || []) {
    const cf =
      row?.custom_fields && typeof row.custom_fields === "object" ? row.custom_fields : {};
    const formObj =
      cf.call_form_data && typeof cf.call_form_data === "object"
        ? cf.call_form_data
        : cf.form_responses && typeof cf.form_responses === "object"
        ? cf.form_responses
        : {};

    for (const k of Object.keys(formObj)) {
      if (k) formKeysSet.add(k);
    }
  }

  const formKeys = Array.from(formKeysSet);
  const headers = [
    "Name",
    "Phone",
    "Email",
    "Status",
    "Disposition",
    "Sub Disposition",
    "Follow Up At",
    "Notes",
    "Created At",
    ...formKeys.map((k) => `Form: ${k}`),
  ];

  const escapeCsv = (val) => {
    const str = val === null || val === undefined ? "" : String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };

  const lines = [
    headers.map(escapeCsv).join(","),
    ...(rows || []).map((row) => {
      const cf =
        row?.custom_fields && typeof row.custom_fields === "object" ? row.custom_fields : {};
      const formObj =
        cf.call_form_data && typeof cf.call_form_data === "object"
          ? cf.call_form_data
          : cf.form_responses && typeof cf.form_responses === "object"
          ? cf.form_responses
          : {};

      const baseCells = [
        row.name || "",
        row.phone || "",
        row.email || "",
        row.status || "",
        row.disposition || "",
        row.sub_disposition || cf.sub_disposition || "",
        row.follow_up_at || "",
        row.notes || "",
        row.created_at || "",
      ];

      const formCells = formKeys.map((k) => formObj[k] ?? "");
      return [...baseCells, ...formCells].map(escapeCsv).join(",");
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
