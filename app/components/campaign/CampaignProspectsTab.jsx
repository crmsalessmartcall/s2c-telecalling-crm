"use client";

import { useEffect, useMemo, useState } from "react";
import { parseCsvRows, safeJsonFetch } from "@/lib/crmHelpers";
import {
  buildLeadCsvSample,
  getTenantSampleUserIds,
} from "@/lib/leadSampleHelpers";

function toKey(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function escapeCsvCell(val) {
  const str = val === null || val === undefined ? "" : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function getDigits(val) {
  return String(val || "").replace(/\D/g, "");
}

function buildDefaultTwoLeadPayload(teamUsers = []) {
  const { firstUserId, secondUserId } = getTenantSampleUserIds(teamUsers);
  return JSON.stringify(
    {
      leads: [
        {
          name: "Rahul Sharma",
          phone: "9876543210",
          email: "rahul@example.com",
          serial_number: "SN-1001",
          user_id: firstUserId,
        },
        {
          name: "Priya Nair",
          phone: "9876543211",
          email: "priya@example.com",
          serial_number: "SN-1002",
          user_id: secondUserId,
        },
      ],
    },
    null,
    2
  );
}

function extractComparableRecord(rowObj, uniqueKey) {
  const cf =
    rowObj.custom_fields && typeof rowObj.custom_fields === "object"
      ? rowObj.custom_fields
      : {};
  const payload = {
    name: String(rowObj.name || "").trim(),
    phone: getDigits(rowObj.phone) || String(rowObj.phone || "").trim(),
    email: String(rowObj.email || "").trim().toLowerCase(),
    notes: String(rowObj.notes || "").trim(),
    user_id: String(rowObj.user_id || "").trim(),
    custom_fields: cf,
  };
  const uniqueVal =
    uniqueKey === "phone"
      ? getDigits(rowObj.phone)
      : uniqueKey === "email"
      ? String(rowObj.email || "").trim().toLowerCase()
      : uniqueKey === "name"
      ? String(rowObj.name || "").trim().toLowerCase()
      : String(rowObj[uniqueKey] ?? cf[uniqueKey] ?? "")
          .trim()
          .toLowerCase();

  return {
    uniqueVal,
    signature: JSON.stringify(payload),
    payload,
  };
}

export default function CampaignProspectsTab({
  session,
  profile,
  selectedTenantScope,
  campaign,
  teamUsers = [],
  callFields = [],
  campaignLeads = [],
  isAgent,
  onReloadAll,
  onNotify,
}) {
  const [prospectMode, setProspectMode] = useState("add_new"); // "add_new" | "upload_csv" | "api"

  // Only top-level admins can delete previous import log entries; supervisors/managers are view-only
  const canDeleteImportLog = [
    "super_admin",
    "admin",
    "tenant_admin",
  ].includes(profile?.role);

  const [leadForm, setLeadForm] = useState({
    name: "",
    phone: "",
    email: "",
    notes: "",
    assigned_to: "",
    custom_fields: {},
  });

  const [activeFileName, setActiveFileName] = useState("");
  const [activeBatchId, setActiveBatchId] = useState(null);
  const [csvHeaders, setCsvHeaders] = useState([]);
  const [csvRawRows, setCsvRawRows] = useState([]);
  const [columnMapping, setColumnMapping] = useState({});
  const [uniqueFieldKey, setUniqueFieldKey] = useState("phone");
  const [importingRows, setImportingRows] = useState(false);

  const [importLogs, setImportLogs] = useState([]);
  const [selectedLogId, setSelectedLogId] = useState(null);
  const [selectedErrorRowNums, setSelectedErrorRowNums] = useState([]);

  const [apiTestPayload, setApiTestPayload] = useState(() =>
    buildDefaultTwoLeadPayload(teamUsers)
  );
  const [apiPayloadCustomized, setApiPayloadCustomized] = useState(false);

  useEffect(() => {
    if (!apiPayloadCustomized) {
      setApiTestPayload(buildDefaultTwoLeadPayload(teamUsers));
    }
  }, [teamUsers, campaign?.id, apiPayloadCustomized]);

  // Campaign-scoped key so all authorized staff in the campaign share the full import history
  const storageKey = useMemo(
    () => `s2c_campaign_import_logs_${campaign?.id || "default"}`,
    [campaign?.id]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setImportLogs(parsed);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setImportLogs([]);
  }, [storageKey]);

  function persistImportLogs(nextLogs) {
    setImportLogs(nextLogs);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(nextLogs));
      } catch {
        // ignore quota errors
      }
    }
  }

  const uniqueKeyOptions = useMemo(() => {
    const base = [
      { key: "phone", label: "Phone Number (phone)" },
      { key: "email", label: "Email (email)" },
      { key: "name", label: "Customer Name (name)" },
      { key: "serial_number", label: "Serial Number (serial_number)" },
    ];
    const seen = new Set(base.map((o) => o.key));
    for (const cf of callFields || []) {
      if (cf?.field_key && !seen.has(cf.field_key)) {
        seen.add(cf.field_key);
        base.push({
          key: cf.field_key,
          label: `${cf.label || cf.field_key} (${cf.field_key})`,
        });
      }
    }
    return base;
  }, [callFields]);

  const selectedLog = useMemo(
    () => importLogs.find((item) => item.id === selectedLogId) || null,
    [importLogs, selectedLogId]
  );

  const errorRowsInSelectedLog = useMemo(() => {
    if (!selectedLog || !Array.isArray(selectedLog.rows)) return [];
    return selectedLog.rows.filter((r) => r.status === "Error");
  }, [selectedLog]);

  function buildAutoMapping(headers = []) {
    const stdMap = {
      name: "std:name",
      customer_name: "std:name",
      full_name: "std:name",
      first_name: "std:name",
      phone: "std:phone",
      customer_number: "std:phone",
      mobile: "std:phone",
      mobile_phone: "std:phone",
      email: "std:email",
      notes: "std:notes",
      remark: "std:notes",
      user_id: "std:user_id",
      userid: "std:user_id",
      agent_user_id: "std:user_id",
      handler: "std:user_id",
    };
    const fieldKeys = new Set((callFields || []).map((f) => f.field_key));
    const nextMap = {};
    for (const h of headers) {
      const k = toKey(h);
      if (stdMap[k]) nextMap[h] = { target: stdMap[k], newFieldName: h };
      else if (fieldKeys.has(k)) nextMap[h] = { target: `custom:${k}`, newFieldName: h };
      else nextMap[h] = { target: "new_field", newFieldName: h };
    }
    return nextMap;
  }

  function handleCsvFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCsvRows(String(reader.result || ""));
      const nextMap = buildAutoMapping(parsed.headers);
      const batchId = `imp_${Date.now()}`;

      setActiveFileName(file.name);
      setActiveBatchId(batchId);
      setCsvHeaders(parsed.headers);
      setCsvRawRows(parsed.rows);
      setColumnMapping(nextMap);
      setSelectedLogId(batchId);
      setSelectedErrorRowNums([]);

      const pendingEntry = {
        id: batchId,
        fileName: file.name,
        uploadedBy: profile?.email || profile?.full_name || "user",
        createdAt: new Date().toISOString(),
        status: "Pending Mapping",
        uniqueKey: uniqueFieldKey,
        headers: parsed.headers,
        rawRows: parsed.rows,
        columnMapping: nextMap,
        summary: {
          total: parsed.rows.length,
          created: 0,
          updated: 0,
          errors: 0,
          noChange: 0,
        },
        rows: [],
      };
      persistImportLogs([pendingEntry, ...importLogs]);
      onNotify?.(
        `Selected "${file.name}" (${parsed.rows.length} rows). Complete mapping and click Upload to import.`
      );
    };
    reader.readAsText(file);
  }

  function handleCancelStagedUpload() {
    if (activeBatchId) {
      persistImportLogs(
        importLogs.filter(
          (item) => !(item.id === activeBatchId && item.status === "Pending Mapping")
        )
      );
    }
    setActiveFileName("");
    setActiveBatchId(null);
    setCsvHeaders([]);
    setCsvRawRows([]);
    setColumnMapping({});
    setSelectedLogId(null);
    setSelectedErrorRowNums([]);
  }

  function handleSelectPreviousImport(entry) {
    setSelectedLogId(entry.id);
    setSelectedErrorRowNums([]);
    if (entry.status === "Pending Mapping") {
      setActiveFileName(entry.fileName);
      setActiveBatchId(entry.id);
      setCsvHeaders(entry.headers || []);
      setCsvRawRows(entry.rawRows || []);
      setColumnMapping(entry.columnMapping || buildAutoMapping(entry.headers || []));
      if (entry.uniqueKey) setUniqueFieldKey(entry.uniqueKey);
    }
  }

  function handleDeleteImportLog(entryId) {
    if (!canDeleteImportLog) return;
    persistImportLogs(importLogs.filter((item) => item.id !== entryId));
    if (selectedLogId === entryId) {
      setSelectedLogId(null);
      setSelectedErrorRowNums([]);
    }
    if (activeBatchId === entryId) {
      setActiveFileName("");
      setActiveBatchId(null);
      setCsvHeaders([]);
      setCsvRawRows([]);
      setColumnMapping({});
    }
    onNotify?.("Deleted import log entry.");
  }

  async function handleImportCsv(e) {
    e.preventDefault();
    if (!session?.access_token || !campaign?.id || csvRawRows.length === 0) return;
    setImportingRows(true);
    try {
      const newFields = [];
      for (const h of csvHeaders) {
        const entry = columnMapping[h];
        if (entry?.target === "new_field") {
          const cleanKey = toKey(entry.newFieldName || h);
          if (cleanKey) {
            newFields.push({
              field_key: cleanKey,
              label: String(entry.newFieldName || h).trim(),
              field_type: "text",
            });
          }
        }
      }

      const mappedRows = csvRawRows.map((rawRow, idx) => {
        const rowObj = {
          _row_number: idx + 1,
          _raw: rawRow,
          custom_fields: {},
        };
        for (const h of csvHeaders) {
          const val = rawRow[h];
          const entry = columnMapping[h] || { target: "ignore" };
          if (entry.target === "ignore") continue;
          if (entry.target.startsWith("std:")) {
            rowObj[entry.target.replace("std:", "")] = val;
          } else if (entry.target.startsWith("custom:")) {
            const cKey = entry.target.replace("custom:", "");
            if (val !== "") rowObj.custom_fields[cKey] = val;
          } else if (entry.target === "new_field") {
            const nKey = toKey(entry.newFieldName || h);
            if (nKey && val !== "") rowObj.custom_fields[nKey] = val;
          }
        }
        return rowObj;
      });

      const existingByUnique = new Map();
      for (const existing of campaignLeads || []) {
        const exComp = extractComparableRecord(existing, uniqueFieldKey);
        if (exComp.uniqueVal && !existingByUnique.has(exComp.uniqueVal)) {
          existingByUnique.set(exComp.uniqueVal, existing);
        }
      }

      const validRowsToSend = [];
      const rowAuditList = [];
      let createdCount = 0;
      let updatedCount = 0;
      let noChangeCount = 0;
      let errorCount = 0;

      for (const r of mappedRows) {
        const rawPhone = String(r.phone || "").trim();
        const phoneDigits = getDigits(rawPhone);
        const comp = extractComparableRecord(r, uniqueFieldKey);
        const hasName = Boolean(String(r.name || "").trim());

        // Validate 10-digit phone number whenever phone is provided or used as unique key
        if ((rawPhone || uniqueFieldKey === "phone") && phoneDigits.length !== 10) {
          errorCount += 1;
          rowAuditList.push({
            rowNumber: r._row_number,
            raw: r._raw,
            name: r.name || "",
            phone: rawPhone,
            email: r.email || "",
            status: "Error",
            errorReason: `Invalid phone "${rawPhone || "empty"}" (${phoneDigits.length} digits; must be 10 digits).`,
          });
          continue;
        }

        if (!comp.uniqueVal) {
          errorCount += 1;
          rowAuditList.push({
            rowNumber: r._row_number,
            raw: r._raw,
            name: r.name || "",
            phone: rawPhone,
            email: r.email || "",
            status: "Error",
            errorReason: `Missing unique value for "${uniqueFieldKey}".`,
          });
          continue;
        }

        if (!hasName && phoneDigits.length !== 10) {
          errorCount += 1;
          rowAuditList.push({
            rowNumber: r._row_number,
            raw: r._raw,
            name: r.name || "",
            phone: rawPhone,
            email: r.email || "",
            status: "Error",
            errorReason: "Customer name or valid 10-digit phone is required.",
          });
          continue;
        }

        const matchedLead = existingByUnique.get(comp.uniqueVal);
        if (!matchedLead) {
          createdCount += 1;
          validRowsToSend.push(r);
          rowAuditList.push({
            rowNumber: r._row_number,
            raw: r._raw,
            name: r.name || "",
            phone: rawPhone,
            email: r.email || "",
            status: "Created",
            errorReason: "",
          });
        } else {
          const prevComp = extractComparableRecord(matchedLead, uniqueFieldKey);
          if (prevComp.signature === comp.signature) {
            noChangeCount += 1;
            rowAuditList.push({
              rowNumber: r._row_number,
              raw: r._raw,
              name: r.name || matchedLead.name || "",
              phone: rawPhone || matchedLead.phone || "",
              email: r.email || matchedLead.email || "",
              status: "No Change",
              errorReason: "",
            });
          } else {
            updatedCount += 1;
            validRowsToSend.push(r);
            rowAuditList.push({
              rowNumber: r._row_number,
              raw: r._raw,
              name: r.name || matchedLead.name || "",
              phone: rawPhone || matchedLead.phone || "",
              email: r.email || matchedLead.email || "",
              status: "Updated",
              errorReason: "",
            });
          }
        }
      }

      if (validRowsToSend.length > 0) {
        const res = await safeJsonFetch("/api/leads/upload", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            project_id: campaign.id,
            tenant_id:
              profile?.role === "super_admin" ? selectedTenantScope || undefined : undefined,
            unique_field: uniqueFieldKey,
            new_fields: newFields,
            rows: validRowsToSend.map(({ _raw, ...rest }) => rest),
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "CSV import failed.");
          return;
        }
      }

      const batchId = activeBatchId || `imp_${Date.now()}`;
      const completedEntry = {
        id: batchId,
        fileName: activeFileName || `upload_${new Date().toISOString().slice(0, 10)}.csv`,
        uploadedBy: profile?.email || profile?.full_name || "user",
        createdAt: new Date().toISOString(),
        status: "Imported",
        uniqueKey: uniqueFieldKey,
        headers: csvHeaders,
        rawRows: csvRawRows,
        columnMapping,
        summary: {
          total: mappedRows.length,
          created: createdCount,
          updated: updatedCount,
          errors: errorCount,
          noChange: noChangeCount,
        },
        rows: rowAuditList,
      };

      const filteredExisting = importLogs.filter((item) => item.id !== batchId);
      persistImportLogs([completedEntry, ...filteredExisting]);
      setSelectedLogId(batchId);
      setSelectedErrorRowNums(
        rowAuditList.filter((r) => r.status === "Error").map((r) => r.rowNumber)
      );

      setActiveFileName("");
      setActiveBatchId(null);
      setCsvHeaders([]);
      setCsvRawRows([]);
      setColumnMapping({});

      onNotify?.(
        `Imported "${completedEntry.fileName}" — Total: ${completedEntry.summary.total}, Created: ${completedEntry.summary.created}, Updated: ${completedEntry.summary.updated}, Errors: ${completedEntry.summary.errors}, No Change: ${completedEntry.summary.noChange}.`
      );
      await onReloadAll?.();
    } finally {
      setImportingRows(false);
    }
  }

  function handleDownloadFailedRowsCsv() {
    const chosenRows = errorRowsInSelectedLog.filter((r) =>
      selectedErrorRowNums.includes(r.rowNumber)
    );
    const targetRows = chosenRows.length > 0 ? chosenRows : errorRowsInSelectedLog;
    if (targetRows.length === 0) {
      onNotify?.("No failed rows available to download.");
      return;
    }

    const headers = [
      ...(selectedLog?.headers && selectedLog.headers.length > 0
        ? selectedLog.headers
        : ["name", "phone", "email"]),
      "error_reason",
    ];

    const lines = [
      headers.map(escapeCsvCell).join(","),
      ...targetRows.map((r) =>
        headers
          .map((h) => {
            if (h === "error_reason") return escapeCsvCell(r.errorReason || "Validation failed");
            return escapeCsvCell(r.raw?.[h] ?? r[h] ?? "");
          })
          .join(",")
      ),
    ];

    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const baseName = String(selectedLog?.fileName || "failed_records").replace(/\.csv$/i, "");
    link.download = `${baseName}_failed_records.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify?.(`Downloaded ${targetRows.length} failed record(s) for re-upload.`);
  }

  function handleDownloadSampleWithUserId() {
    const csv = buildLeadCsvSample(teamUsers);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const safeSlug = String(campaign?.name || "campaign")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_");
    link.href = url;
    link.download = `${safeSlug}_sample_leads.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify?.("Downloaded sample CSV including user_id column.");
  }

  async function handleCopy(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      onNotify?.(`Copied ${label}.`);
    } catch {
      onNotify?.(`Unable to copy ${label} automatically.`);
    }
  }

  async function handleAddSingle(e) {
    e.preventDefault();
    if (!session?.access_token || !campaign?.id) return;
    if (getDigits(leadForm.phone).length !== 10) {
      onNotify?.("Phone number must be exactly 10 digits.");
      return;
    }
    const res = await safeJsonFetch("/api/leads", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        ...leadForm,
        assigned_to: leadForm.assigned_to || null,
        source: "manual",
        project_id: campaign.id,
        tenant_id:
          profile?.role === "super_admin" ? selectedTenantScope || undefined : undefined,
      }),
    });
    if (!res.ok) {
      onNotify?.(res.data?.error || "Failed to add prospect.");
      return;
    }
    setLeadForm({
      name: "",
      phone: "",
      email: "",
      notes: "",
      assigned_to: "",
      custom_fields: {},
    });
    onNotify?.(`Added prospect "${res.data.lead?.name || leadForm.name}".`);
    await onReloadAll?.();
  }

  async function handleTestApi(e) {
    e.preventDefault();
    if (!campaign?.id) return;
    let body = {};
    try {
      body = JSON.parse(apiTestPayload);
    } catch {
      onNotify?.("Invalid JSON payload.");
      return;
    }
    const res = await safeJsonFetch(
      `/api/campaigns/${encodeURIComponent(campaign.id)}/ingest`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    );
    if (!res.ok) {
      onNotify?.(res.data?.error || "API ingest failed.");
      return;
    }
    const count = res.data.inserted_count ?? (res.data.lead ? 1 : 0);
    onNotify?.(`Ingested ${count} lead(s) into ${campaign.name}.`);
    await onReloadAll?.();
  }

  if (isAgent) {
    return null;
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const campaignIngestUrl = campaign?.id
    ? `${origin}/api/campaigns/${campaign.id}/ingest`
    : "/api/campaigns/<campaign_id>/ingest";

  const curlCommand = (() => {
    let compact = apiTestPayload.replace(/\s+/g, " ").trim();
    try {
      compact = JSON.stringify(JSON.parse(apiTestPayload));
    } catch {
      // keep trimmed payload
    }
    return `curl --location --request POST '${campaignIngestUrl}' --header 'Content-Type: application/json' --data-raw '${compact}'`;
  })();

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div
        style={{
          padding: 12,
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <label style={{ fontSize: 12, fontWeight: 700 }}>
          Lead Action:{" "}
          <select
            value={prospectMode}
            onChange={(e) => setProspectMode(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: 7, fontWeight: 600 }}
          >
            <option value="add_new">Add New</option>
            <option value="upload_csv">Upload CSV</option>
            <option value="api">API</option>
          </select>
        </label>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {[
            { id: "add_new", label: "Add New" },
            { id: "upload_csv", label: "Upload CSV" },
            { id: "api", label: "API" },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setProspectMode(item.id)}
              style={{
                padding: "6px 11px",
                borderRadius: 7,
                border: "1px solid",
                borderColor: prospectMode === item.id ? "#047857" : "#cbd5e1",
                background: prospectMode === item.id ? "#ecfdf5" : "#f8fafc",
                color: prospectMode === item.id ? "#047857" : "#334155",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {prospectMode === "add_new" && (
        <div
          style={{
            padding: 14,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#ffffff",
          }}
        >
          <h4 style={{ marginTop: 0 }}>Add New Prospect — {campaign.name}</h4>
          <form
            onSubmit={handleAddSingle}
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: 8,
            }}
          >
            <input
              placeholder="Customer Name *"
              value={leadForm.name}
              onChange={(e) => setLeadForm((f) => ({ ...f, name: e.target.value }))}
              required
            />
            <input
              placeholder="10-Digit Phone *"
              value={leadForm.phone}
              onChange={(e) => setLeadForm((f) => ({ ...f, phone: e.target.value }))}
              required
            />
            <input
              placeholder="Email"
              value={leadForm.email}
              onChange={(e) => setLeadForm((f) => ({ ...f, email: e.target.value }))}
            />
            <select
              value={leadForm.assigned_to}
              onChange={(e) => setLeadForm((f) => ({ ...f, assigned_to: e.target.value }))}
            >
              <option value="">Unassigned Pool</option>
              {teamUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name || u.email} ({u.user_id || "—"})
                </option>
              ))}
            </select>
            {(callFields || []).map((cf) => (
              <input
                key={cf.id || cf.field_key}
                placeholder={cf.label}
                disabled={cf.is_editable === false}
                value={leadForm.custom_fields[cf.field_key] || ""}
                onChange={(e) => {
                  const val = e.target.value;
                  setLeadForm((f) => ({
                    ...f,
                    custom_fields: { ...f.custom_fields, [cf.field_key]: val },
                  }));
                }}
              />
            ))}
            <input
              placeholder="Notes"
              value={leadForm.notes}
              onChange={(e) => setLeadForm((f) => ({ ...f, notes: e.target.value }))}
            />
            <button
              type="submit"
              style={{
                padding: "7px 12px",
                borderRadius: 6,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Save Prospect
            </button>
          </form>
        </div>
      )}

      {prospectMode === "upload_csv" && (
        <div style={{ display: "grid", gap: 16 }}>
          <div
            style={{
              padding: 16,
              border: "1px solid #cbd5e1",
              borderRadius: 10,
              background: "#ffffff",
              display: "grid",
              gap: 12,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
              }}
            >
              <div>
                <h4 style={{ margin: 0 }}>Import Prospects — {campaign.name}</h4>
                <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                  Validates 10-digit phone numbers and unique parameter to classify Created, Updated,
                  No Change, or Error rows.
                </div>
              </div>

              <label style={{ fontSize: 12, fontWeight: 700 }}>
                Unique Key:{" "}
                <select
                  value={uniqueFieldKey}
                  onChange={(e) => setUniqueFieldKey(e.target.value)}
                  style={{ padding: "5px 9px", borderRadius: 6, fontWeight: 600 }}
                >
                  {uniqueKeyOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <input type="file" accept=".csv,text/csv" onChange={handleCsvFileChange} />
              <button
                type="button"
                onClick={handleDownloadSampleWithUserId}
                style={{ padding: "6px 10px", borderRadius: 6, fontSize: 12, cursor: "pointer" }}
              >
                Download Sample CSV
              </button>
            </div>

            {csvHeaders.length > 0 && (
              <form
                onSubmit={handleImportCsv}
                style={{
                  paddingTop: 10,
                  borderTop: "1px solid #e2e8f0",
                  display: "grid",
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 700 }}>
                  Column Mapping — {activeFileName} ({csvRawRows.length} rows)
                </div>

                {csvHeaders.map((h) => {
                  const entry = columnMapping[h] || { target: "ignore", newFieldName: h };
                  return (
                    <div
                      key={h}
                      style={{
                        display: "flex",
                        gap: 8,
                        alignItems: "center",
                        flexWrap: "wrap",
                        fontSize: 12,
                      }}
                    >
                      <code style={{ minWidth: 140 }}>{h}</code>
                      <span>→</span>
                      <select
                        value={entry.target}
                        onChange={(e) =>
                          setColumnMapping((prev) => ({
                            ...prev,
                            [h]: { ...entry, target: e.target.value },
                          }))
                        }
                      >
                        <option value="std:name">Customer Name</option>
                        <option value="std:phone">Phone</option>
                        <option value="std:email">Email</option>
                        <option value="std:user_id">Assigned User ID (user_id)</option>
                        <option value="std:notes">Notes</option>
                        {(callFields || []).map((cf) => (
                          <option key={cf.id || cf.field_key} value={`custom:${cf.field_key}`}>
                            {cf.label} ({cf.field_key})
                          </option>
                        ))}
                        <option value="new_field">Create New Field</option>
                        <option value="ignore">Ignore</option>
                      </select>
                      {entry.target === "new_field" && (
                        <input
                          placeholder="New field label"
                          value={entry.newFieldName || h}
                          onChange={(e) =>
                            setColumnMapping((prev) => ({
                              ...prev,
                              [h]: { ...entry, newFieldName: e.target.value },
                            }))
                          }
                          style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                        />
                      )}
                    </div>
                  );
                })}

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                  <button
                    type="submit"
                    disabled={importingRows}
                    style={{
                      padding: "7px 14px",
                      borderRadius: 6,
                      border: "1px solid #15803d",
                      background: "#16a34a",
                      color: "#ffffff",
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    {importingRows ? "Uploading..." : "Upload"}
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelStagedUpload}
                    style={{
                      padding: "7px 12px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>

          {selectedLog && selectedLog.status === "Imported" && (
            <div
              style={{
                padding: 16,
                border: "1px solid #cbd5e1",
                borderRadius: 10,
                background: "#ffffff",
                display: "grid",
                gap: 12,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  flexWrap: "wrap",
                  gap: 12,
                }}
              >
                <div>
                  <h4 style={{ margin: 0 }}>Import Summary — {selectedLog.fileName}</h4>
                  <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                    Unique key: <code>{selectedLog.uniqueKey || "phone"}</code>
                  </div>
                </div>

                {errorRowsInSelectedLog.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadFailedRowsCsv}
                    style={{
                      padding: "6px 12px",
                      borderRadius: 7,
                      border: "1px solid #b91c1c",
                      background: "#dc2626",
                      color: "#ffffff",
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    ⬇ Download Selected Failed CSV (
                    {selectedErrorRowNums.length > 0
                      ? selectedErrorRowNums.length
                      : errorRowsInSelectedLog.length}
                    )
                  </button>
                )}
              </div>

              <div
                style={{
                  display: "flex",
                  gap: 16,
                  flexWrap: "wrap",
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                <span>Total: {selectedLog.summary?.total ?? 0}</span>
                <span style={{ color: "#15803d" }}>
                  Created: {selectedLog.summary?.created ?? 0}
                </span>
                <span style={{ color: "#1d4ed8" }}>
                  Updated: {selectedLog.summary?.updated ?? 0}
                </span>
                <span style={{ color: "#b91c1c" }}>
                  Errors: {selectedLog.summary?.errors ?? 0}
                </span>
                <span style={{ color: "#475569" }}>
                  No Change: {selectedLog.summary?.noChange ?? 0}
                </span>
              </div>

              <table
                border="1"
                cellPadding="7"
                style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}
              >
                <thead>
                  <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                    <th style={{ width: 32 }}>Pick</th>
                    <th>#</th>
                    <th>Name</th>
                    <th>Phone</th>
                    <th>Email</th>
                    <th>Status</th>
                    <th>Error Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {(selectedLog.rows || []).map((r) => {
                    const isErr = r.status === "Error";
                    return (
                      <tr key={r.rowNumber}>
                        <td style={{ textAlign: "center" }}>
                          {isErr ? (
                            <input
                              type="checkbox"
                              checked={selectedErrorRowNums.includes(r.rowNumber)}
                              onChange={() =>
                                setSelectedErrorRowNums((prev) =>
                                  prev.includes(r.rowNumber)
                                    ? prev.filter((x) => x !== r.rowNumber)
                                    : [...prev, r.rowNumber]
                                )
                              }
                            />
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>{r.rowNumber}</td>
                        <td>{r.name || "—"}</td>
                        <td>{r.phone || "—"}</td>
                        <td>{r.email || "—"}</td>
                        <td>
                          <strong>{r.status}</strong>
                        </td>
                        <td style={{ color: isErr ? "#b91c1c" : "#64748b" }}>
                          {r.errorReason || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div
            style={{
              padding: 16,
              border: "1px solid #cbd5e1",
              borderRadius: 10,
              background: "#ffffff",
              display: "grid",
              gap: 10,
            }}
          >
            <h4 style={{ margin: 0 }}>Previous Imports</h4>
            <div style={{ fontSize: 12, color: "#64748b" }}>
              Displaying <strong>{importLogs.length}</strong> prospect upload(s) for{" "}
              <strong>{campaign.name}</strong>. Click a file to inspect its summary or resume
              pending mapping.
            </div>

            <table
              border="1"
              cellPadding="8"
              style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
            >
              <thead>
                <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                  <th>File</th>
                  <th>Created</th>
                  <th>Summary</th>
                  <th>Status</th>
                  {canDeleteImportLog && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {importLogs.map((entry) => {
                  const isImported = entry.status === "Imported";
                  return (
                    <tr key={entry.id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => handleSelectPreviousImport(entry)}
                          style={{
                            background: "transparent",
                            border: "none",
                            padding: 0,
                            color: "#047857",
                            fontWeight: 700,
                            textDecoration: "underline",
                            cursor: "pointer",
                          }}
                        >
                          {entry.fileName}
                        </button>
                      </td>
                      <td>{new Date(entry.createdAt).toLocaleString()}</td>
                      <td>
                        {isImported
                          ? `Total ${entry.summary?.total ?? 0} | Created ${
                              entry.summary?.created ?? 0
                            } | Updated ${entry.summary?.updated ?? 0} | Errors ${
                              entry.summary?.errors ?? 0
                            } | No Change ${entry.summary?.noChange ?? 0}`
                          : `${entry.rawRows?.length ?? 0} row(s) awaiting mapping`}
                      </td>
                      <td>
                        <span
                          style={{
                            padding: "2px 8px",
                            borderRadius: 6,
                            fontSize: 11,
                            fontWeight: 700,
                            background: isImported ? "#dcfce7" : "#fef3c7",
                            color: isImported ? "#166534" : "#92400e",
                          }}
                        >
                          {entry.status}
                        </span>
                      </td>
                      {canDeleteImportLog && (
                        <td>
                          <button
                            type="button"
                            onClick={() => handleDeleteImportLog(entry.id)}
                            style={{
                              padding: "4px 9px",
                              borderRadius: 6,
                              border: "1px solid #fecaca",
                              background: "#fef2f2",
                              color: "#b91c1c",
                              fontWeight: 600,
                              fontSize: 12,
                              cursor: "pointer",
                            }}
                          >
                            Delete
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {importLogs.length === 0 && (
                  <tr>
                    <td colSpan={canDeleteImportLog ? "5" : "4"} style={{ color: "#64748b" }}>
                      No previous CSV uploads recorded for this campaign yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {prospectMode === "api" && (
        <div
          style={{
            padding: 14,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#ffffff",
            display: "grid",
            gap: 10,
            maxWidth: 680,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8,
            }}
          >
            <h4 style={{ margin: 0 }}>API Ingest — {campaign.name}</h4>
            <button
              type="button"
              onClick={() => {
                setApiPayloadCustomized(false);
                setApiTestPayload(buildDefaultTwoLeadPayload(teamUsers));
              }}
              style={{ padding: "4px 8px", borderRadius: 6, fontSize: 11, cursor: "pointer" }}
            >
              Reset 2-Lead Sample
            </button>
          </div>
          <div style={{ fontSize: 12, color: "#64748b" }}>
            <code>user_id</code> is optional per lead; sample uses this campaign&apos;s member IDs.
          </div>
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
              fontSize: 12,
            }}
          >
            <code>POST {campaignIngestUrl}</code>
            <button
              type="button"
              onClick={() => handleCopy(campaignIngestUrl, "campaign POST URL")}
              style={{ padding: "4px 8px", borderRadius: 6, cursor: "pointer" }}
            >
              📋 Copy URL
            </button>
            <button
              type="button"
              onClick={() => handleCopy(curlCommand, "POST cURL command")}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                border: "1px solid #1d4ed8",
                background: "#2563eb",
                color: "#ffffff",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              📋 Copy cURL (POST)
            </button>
          </div>
          <form onSubmit={handleTestApi} style={{ display: "grid", gap: 8 }}>
            <textarea
              rows={10}
              value={apiTestPayload}
              onChange={(e) => {
                setApiPayloadCustomized(true);
                setApiTestPayload(e.target.value);
              }}
              style={{
                padding: 8,
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                fontFamily: "monospace",
                fontSize: 12,
              }}
            />
            <button
              type="submit"
              style={{
                width: "fit-content",
                padding: "6px 12px",
                borderRadius: 6,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              ▶ Send Test Leads
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
