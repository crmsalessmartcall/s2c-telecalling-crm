"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { parseCsvRows, safeJsonFetch } from "@/lib/crmHelpers";
import {
  buildLeadCsvSample,
  getTenantSampleUserIds,
} from "@/lib/leadSampleHelpers";
import { canRoleBeAllocatedLeads } from "@/lib/hierarchy";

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
  const safeUsers = Array.isArray(teamUsers)
    ? teamUsers.filter((u) => canRoleBeAllocatedLeads(u?.role))
    : [];
  const { firstUserId, secondUserId } = getTenantSampleUserIds(safeUsers);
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
  const safeRow = rowObj && typeof rowObj === "object" ? rowObj : {};
  const cf =
    safeRow.custom_fields && typeof safeRow.custom_fields === "object"
      ? safeRow.custom_fields
      : {};
  const payload = {
    name: String(safeRow.name || "").trim(),
    phone: getDigits(safeRow.phone) || String(safeRow.phone || "").trim(),
    email: String(safeRow.email || "").trim().toLowerCase(),
    notes: String(safeRow.notes || "").trim(),
    user_id: String(safeRow.user_id || "").trim(),
    custom_fields: cf,
  };
  const uniqueVal =
    uniqueKey === "phone"
      ? getDigits(safeRow.phone)
      : uniqueKey === "email"
      ? String(safeRow.email || "").trim().toLowerCase()
      : uniqueKey === "name"
      ? String(safeRow.name || "").trim().toLowerCase()
      : String(safeRow[uniqueKey] ?? cf[uniqueKey] ?? "")
          .trim()
          .toLowerCase();

  return {
    uniqueVal,
    signature: JSON.stringify(payload),
    payload,
  };
}

function normalizeDbLog(row) {
  const safeRow = row && typeof row === "object" ? row : {};
  return {
    id: safeRow.id,
    fileName: safeRow.file_name || safeRow.fileName || "upload.csv",
    uploadedByName: safeRow.uploaded_by_name || safeRow.uploadedByName || "Unknown",
    uploadedByRole: safeRow.uploaded_by_role || safeRow.uploadedByRole || "staff",
    createdAt: safeRow.created_at || safeRow.createdAt || new Date().toISOString(),
    status: safeRow.status || "Imported",
    uniqueKey: safeRow.unique_key || safeRow.uniqueKey || "phone",
    headers: Array.isArray(safeRow.headers) ? safeRow.headers : [],
    rawRows: Array.isArray(safeRow.raw_rows)
      ? safeRow.raw_rows
      : Array.isArray(safeRow.rawRows)
      ? safeRow.rawRows
      : [],
    columnMapping:
      safeRow.column_mapping && typeof safeRow.column_mapping === "object"
        ? safeRow.column_mapping
        : safeRow.columnMapping && typeof safeRow.columnMapping === "object"
        ? safeRow.columnMapping
        : {},
    summary:
      safeRow.summary && typeof safeRow.summary === "object"
        ? safeRow.summary
        : { total: 0, created: 0, updated: 0, errors: 0, noChange: 0 },
    rows: Array.isArray(safeRow.rows) ? safeRow.rows : [],
  };
}

const fieldLabelStyle = {
  display: "grid",
  gap: 5,
  fontSize: 12,
  fontWeight: 700,
  color: "#334155",
};

const fieldInputStyle = {
  width: "100%",
  padding: "9px 11px",
  borderRadius: 8,
  border: "1px solid #cbd5e1",
  background: "#f8fafc",
  color: "#0f172a",
  fontSize: 13,
  fontWeight: 500,
  boxSizing: "border-box",
};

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
  const safeTeamUsers = useMemo(
    () =>
      (Array.isArray(teamUsers) ? teamUsers : []).filter((u) =>
        canRoleBeAllocatedLeads(u?.role)
      ),
    [teamUsers]
  );
  const safeCallFields = Array.isArray(callFields) ? callFields : [];
  const safeCampaignLeads = Array.isArray(campaignLeads) ? campaignLeads : [];
  const campaignName = campaign?.name || "Campaign";

  const [prospectMode, setProspectMode] = useState("add_new"); // "add_new" | "upload_csv" | "api"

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
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [selectedLogId, setSelectedLogId] = useState(null);
  const [selectedErrorRowNums, setSelectedErrorRowNums] = useState([]);

  const [apiSamplePayload, setApiSamplePayload] = useState(() =>
    buildDefaultTwoLeadPayload(safeTeamUsers)
  );
  const [apiPayloadCustomized, setApiPayloadCustomized] = useState(false);

  useEffect(() => {
    setSelectedLogId(null);
    setSelectedErrorRowNums([]);
    setActiveFileName("");
    setActiveBatchId(null);
    setCsvHeaders([]);
    setCsvRawRows([]);
    setColumnMapping({});
  }, [campaign?.id]);

  useEffect(() => {
    if (!apiPayloadCustomized) {
      setApiSamplePayload(buildDefaultTwoLeadPayload(safeTeamUsers));
    }
  }, [safeTeamUsers, campaign?.id, apiPayloadCustomized]);

  const loadImportLogsFromDb = useCallback(async () => {
    if (!session?.access_token || !campaign?.id) {
      setImportLogs([]);
      return;
    }
    setLoadingLogs(true);
    try {
      const res = await safeJsonFetch(
        `/api/campaigns/${encodeURIComponent(campaign.id)}/import-logs`,
        {
          headers: { Authorization: `Bearer ${session.access_token}` },
        }
      );
      if (res?.ok && Array.isArray(res.data?.logs)) {
        setImportLogs(res.data.logs.map(normalizeDbLog));
      }
    } catch (err) {
      console.error("Failed to load import logs:", err);
    } finally {
      setLoadingLogs(false);
    }
  }, [session?.access_token, campaign?.id]);

  useEffect(() => {
    loadImportLogsFromDb();
  }, [loadImportLogsFromDb]);

  const uniqueKeyOptions = useMemo(() => {
    const base = [
      { key: "phone", label: "Phone Number (phone)" },
      { key: "email", label: "Email (email)" },
      { key: "name", label: "Customer Name (name)" },
      { key: "serial_number", label: "Serial Number (serial_number)" },
    ];
    const seen = new Set(base.map((o) => o.key));
    for (const cf of safeCallFields) {
      if (cf?.field_key && !seen.has(cf.field_key)) {
        seen.add(cf.field_key);
        base.push({
          key: cf.field_key,
          label: `${cf.label || cf.field_key} (${cf.field_key})`,
        });
      }
    }
    return base;
  }, [safeCallFields]);

  const selectedLog = useMemo(
    () => importLogs.find((item) => item.id === selectedLogId) || null,
    [importLogs, selectedLogId]
  );

  const errorRowsInSelectedLog = useMemo(() => {
    if (!selectedLog || !Array.isArray(selectedLog.rows)) return [];
    return selectedLog.rows.filter((r) => r?.status === "Error");
  }, [selectedLog]);

  function buildAutoMapping(headers = []) {
    const safeHeaders = Array.isArray(headers) ? headers : [];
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
    const fieldKeys = new Set(safeCallFields.map((f) => f?.field_key).filter(Boolean));
    const nextMap = {};
    for (const h of safeHeaders) {
      const k = toKey(h);
      if (stdMap[k]) nextMap[h] = { target: stdMap[k], newFieldName: h };
      else if (fieldKeys.has(k)) nextMap[h] = { target: `custom:${k}`, newFieldName: h };
      else nextMap[h] = { target: "new_field", newFieldName: h };
    }
    return nextMap;
  }

  async function saveImportLogToDb(payload) {
    if (!session?.access_token || !campaign?.id) return null;
    try {
      const res = await safeJsonFetch(
        `/api/campaigns/${encodeURIComponent(campaign.id)}/import-logs`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            ...payload,
            tenant_id:
              profile?.role === "super_admin" ? selectedTenantScope || undefined : undefined,
          }),
        }
      );
      if (res?.ok && res.data?.log) {
        return normalizeDbLog(res.data.log);
      }
    } catch (err) {
      console.error("Failed to save import log:", err);
    }
    return null;
  }

  function handleCsvFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCsvRows(String(reader.result || "")) || {};
      const parsedHeaders = Array.isArray(parsed.headers) ? parsed.headers : [];
      const parsedRows = Array.isArray(parsed.rows) ? parsed.rows : [];
      const nextMap = buildAutoMapping(parsedHeaders);
      const batchId = `staged_${Date.now()}`;

      setActiveFileName(file.name);
      setActiveBatchId(batchId);
      setCsvHeaders(parsedHeaders);
      setCsvRawRows(parsedRows);
      setColumnMapping(nextMap);
      setSelectedLogId(batchId);
      setSelectedErrorRowNums([]);

      const pendingEntry = {
        id: batchId,
        fileName: file.name,
        uploadedByName: profile?.full_name || profile?.email || "User",
        uploadedByRole: profile?.role || "staff",
        createdAt: new Date().toISOString(),
        status: "Pending Mapping",
        uniqueKey: uniqueFieldKey,
        headers: parsedHeaders,
        rawRows: parsedRows,
        columnMapping: nextMap,
        summary: {
          total: parsedRows.length,
          created: 0,
          updated: 0,
          errors: 0,
          noChange: 0,
        },
        rows: [],
      };
      setImportLogs((prev) => [
        pendingEntry,
        ...prev.filter((item) => item.status !== "Pending Mapping"),
      ]);
      onNotify?.(
        `Selected "${file.name}" (${parsedRows.length} rows). Complete mapping and click Upload to import.`
      );
    };
    reader.readAsText(file);
  }

  function handleCancelStagedUpload() {
    setImportLogs((prev) => prev.filter((item) => item.id !== activeBatchId));
    setActiveFileName("");
    setActiveBatchId(null);
    setCsvHeaders([]);
    setCsvRawRows([]);
    setColumnMapping({});
    setSelectedLogId(null);
    setSelectedErrorRowNums([]);
  }

  function handleSelectPreviousImport(entry) {
    if (!entry) return;
    setSelectedLogId(entry.id);
    setSelectedErrorRowNums([]);
    if (entry.status === "Pending Mapping") {
      const headersList = Array.isArray(entry.headers) ? entry.headers : [];
      setActiveFileName(entry.fileName || "upload.csv");
      setActiveBatchId(entry.id);
      setCsvHeaders(headersList);
      setCsvRawRows(Array.isArray(entry.rawRows) ? entry.rawRows : []);
      setColumnMapping(entry.columnMapping || buildAutoMapping(headersList));
      if (entry.uniqueKey) setUniqueFieldKey(entry.uniqueKey);
    }
  }

  async function handleDeleteImportLog(entryId) {
    if (!canDeleteImportLog || !campaign?.id) return;
    if (String(entryId).startsWith("staged_")) {
      setImportLogs((prev) => prev.filter((item) => item.id !== entryId));
      return;
    }

    try {
      if (session?.access_token) {
        const res = await safeJsonFetch(
          `/api/campaigns/${encodeURIComponent(campaign.id)}/import-logs?log_id=${encodeURIComponent(
            entryId
          )}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bearer ${session.access_token}` },
          }
        );
        if (!res?.ok) {
          onNotify?.(res?.data?.error || "Failed to delete import log.");
          return;
        }
      }
    } catch (err) {
      onNotify?.(err?.message || "Failed to delete import log.");
      return;
    }

    setImportLogs((prev) => prev.filter((item) => item.id !== entryId));
    if (selectedLogId === entryId) {
      setSelectedLogId(null);
      setSelectedErrorRowNums([]);
    }
    onNotify?.("Deleted import log from database.");
  }

  async function handleImportCsv(e) {
    e.preventDefault();
    if (!session?.access_token || !campaign?.id || csvRawRows.length === 0) return;
    setImportingRows(true);
    try {
      const newFields = [];
      for (const h of csvHeaders) {
        const entry = columnMapping?.[h];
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
        const safeRaw = rawRow && typeof rawRow === "object" ? rawRow : {};
        const rowObj = {
          _row_number: idx + 1,
          _raw: safeRaw,
          custom_fields: {},
        };
        for (const h of csvHeaders) {
          const val = safeRaw[h];
          const entry = columnMapping?.[h] || { target: "ignore" };
          if (entry.target === "ignore") continue;
          if (entry.target.startsWith("std:")) {
            rowObj[entry.target.replace("std:", "")] = val;
          } else if (entry.target.startsWith("custom:")) {
            const cKey = entry.target.replace("custom:", "");
            if (val !== "" && val !== undefined && val !== null) {
              rowObj.custom_fields[cKey] = val;
            }
          } else if (entry.target === "new_field") {
            const nKey = toKey(entry.newFieldName || h);
            if (nKey && val !== "" && val !== undefined && val !== null) {
              rowObj.custom_fields[nKey] = val;
            }
          }
        }
        return rowObj;
      });

      const existingByUnique = new Map();
      for (const existing of safeCampaignLeads) {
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
        if (!res?.ok) {
          onNotify?.(res?.data?.error || "CSV import failed.");
          return;
        }
      }

      const fileName =
        activeFileName || `upload_${new Date().toISOString().slice(0, 10)}.csv`;
      const summaryObj = {
        total: mappedRows.length,
        created: createdCount,
        updated: updatedCount,
        errors: errorCount,
        noChange: noChangeCount,
      };

      const savedDbLog = await saveImportLogToDb({
        file_name: fileName,
        status: "Imported",
        unique_key: uniqueFieldKey,
        summary: summaryObj,
        rows: rowAuditList,
        headers: csvHeaders,
        raw_rows: csvRawRows,
        column_mapping: columnMapping,
      });

      const completedEntry = savedDbLog || {
        id: `imp_${Date.now()}`,
        fileName,
        uploadedByName: profile?.full_name || profile?.email || "User",
        uploadedByRole: profile?.role || "staff",
        createdAt: new Date().toISOString(),
        status: "Imported",
        uniqueKey: uniqueFieldKey,
        headers: csvHeaders,
        rawRows: csvRawRows,
        columnMapping,
        summary: summaryObj,
        rows: rowAuditList,
      };

      setImportLogs((prev) => [
        completedEntry,
        ...prev.filter((item) => item.id !== activeBatchId),
      ]);
      setSelectedLogId(completedEntry.id);
      setSelectedErrorRowNums(
        rowAuditList.filter((r) => r.status === "Error").map((r) => r.rowNumber)
      );

      setActiveFileName("");
      setActiveBatchId(null);
      setCsvHeaders([]);
      setCsvRawRows([]);
      setColumnMapping({});

      onNotify?.(
        `Imported "${completedEntry.fileName}" — Total: ${summaryObj.total}, Created: ${summaryObj.created}, Updated: ${summaryObj.updated}, Errors: ${summaryObj.errors}, No Change: ${summaryObj.noChange}.`
      );
      await onReloadAll?.();
      await loadImportLogsFromDb();
    } catch (err) {
      onNotify?.(err?.message || "CSV import encountered an unexpected error.");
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
      ...(Array.isArray(selectedLog?.headers) && selectedLog.headers.length > 0
        ? selectedLog.headers
        : ["name", "phone", "email"]),
      "error_reason",
    ];

    const lines = [
      headers.map(escapeCsvCell).join(","),
      ...targetRows.map((r) =>
        headers
          .map((h) => {
            if (h === "error_reason") return escapeCsvCell(r?.errorReason || "Validation failed");
            return escapeCsvCell(r?.raw?.[h] ?? r?.[h] ?? "");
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
    const csv = buildLeadCsvSample(safeTeamUsers);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const safeSlug = String(campaignName)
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
    try {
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
      if (!res?.ok) {
        onNotify?.(res?.data?.error || "Failed to add prospect.");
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
      onNotify?.(`Added prospect "${res.data?.lead?.name || leadForm.name}".`);
      await onReloadAll?.();
    } catch (err) {
      onNotify?.(err?.message || "Failed to add prospect.");
    }
  }

  if (isAgent) {
    return null;
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const campaignIngestUrl = campaign?.id
    ? `${origin}/api/campaigns/${campaign.id}/ingest`
    : "/api/campaigns/<campaign_id>/ingest";

  const curlCommand = (() => {
    let compact = apiSamplePayload.replace(/\s+/g, " ").trim();
    try {
      compact = JSON.stringify(JSON.parse(apiSamplePayload));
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
      </div>

      {prospectMode === "add_new" && (
        <div
          style={{
            padding: 20,
            border: "1px solid #cbd5e1",
            borderRadius: 12,
            background: "#ffffff",
            display: "grid",
            gap: 16,
            maxWidth: 820,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "baseline",
              flexWrap: "wrap",
              gap: 8,
              paddingBottom: 12,
              borderBottom: "1px solid #e2e8f0",
            }}
          >
            <div>
              <h4 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
                Add New Prospect — {campaignName}
              </h4>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
                Enter prospect contact details and optional campaign fields below.
              </div>
            </div>
            <span style={{ fontSize: 11, color: "#64748b" }}>
              <strong style={{ color: "#dc2626" }}>*</strong> Required fields
            </span>
          </div>

          <form onSubmit={handleAddSingle} style={{ display: "grid", gap: 16 }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: 14,
              }}
            >
              <label style={fieldLabelStyle}>
                <span>
                  Name <span style={{ color: "#dc2626" }}>*</span>
                </span>
                <input
                  type="text"
                  placeholder="Enter customer name"
                  value={leadForm.name}
                  onChange={(e) => setLeadForm((f) => ({ ...f, name: e.target.value }))}
                  required
                  style={fieldInputStyle}
                />
              </label>

              <label style={fieldLabelStyle}>
                <span>
                  Phone Number (10 digits) <span style={{ color: "#dc2626" }}>*</span>
                </span>
                <input
                  type="tel"
                  placeholder="Enter 10-digit number"
                  value={leadForm.phone}
                  onChange={(e) => setLeadForm((f) => ({ ...f, phone: e.target.value }))}
                  required
                  style={fieldInputStyle}
                />
              </label>

              <label style={fieldLabelStyle}>
                <span>Email</span>
                <input
                  type="email"
                  placeholder="name@example.com"
                  value={leadForm.email}
                  onChange={(e) => setLeadForm((f) => ({ ...f, email: e.target.value }))}
                  style={fieldInputStyle}
                />
              </label>

              <label style={fieldLabelStyle}>
                <span>Assigned To</span>
                <select
                  value={leadForm.assigned_to}
                  onChange={(e) => setLeadForm((f) => ({ ...f, assigned_to: e.target.value }))}
                  style={fieldInputStyle}
                >
                  <option value="">Unassigned Pool</option>
                  {safeTeamUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name || u.email} ({u.user_id || "—"})
                    </option>
                  ))}
                </select>
              </label>

              {safeCallFields.map((cf) => (
                <label key={cf?.id || cf?.field_key} style={fieldLabelStyle}>
                  <span>{cf?.label || cf?.field_key}</span>
                  <input
                    type="text"
                    placeholder={`Enter ${String(cf?.label || cf?.field_key || "value").toLowerCase()}`}
                    disabled={cf?.is_editable === false}
                    value={leadForm.custom_fields?.[cf?.field_key] || ""}
                    onChange={(e) => {
                      const val = e.target.value;
                      const fk = cf?.field_key;
                      if (!fk) return;
                      setLeadForm((f) => ({
                        ...f,
                        custom_fields: { ...f.custom_fields, [fk]: val },
                      }));
                    }}
                    style={{
                      ...fieldInputStyle,
                      ...(cf?.is_editable === false
                        ? { background: "#f1f5f9", color: "#94a3b8", cursor: "not-allowed" }
                        : {}),
                    }}
                  />
                </label>
              ))}
            </div>

            <label style={fieldLabelStyle}>
              <span>Notes</span>
              <textarea
                rows={3}
                placeholder="Add context, call notes, or remarks..."
                value={leadForm.notes}
                onChange={(e) => setLeadForm((f) => ({ ...f, notes: e.target.value }))}
                style={{ ...fieldInputStyle, resize: "vertical" }}
              />
            </label>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 10,
                paddingTop: 6,
                borderTop: "1px solid #f1f5f9",
              }}
            >
              <button
                type="submit"
                style={{
                  padding: "9px 18px",
                  borderRadius: 8,
                  border: "1px solid #15803d",
                  background: "#16a34a",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                Save Prospect
              </button>
            </div>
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
                <h4 style={{ margin: 0 }}>Import Prospects — {campaignName}</h4>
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
                  const entry = columnMapping?.[h] || { target: "ignore", newFieldName: h };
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
                        {safeCallFields.map((cf) => (
                          <option key={cf?.id || cf?.field_key} value={`custom:${cf?.field_key}`}>
                            {cf?.label || cf?.field_key} ({cf?.field_key})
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
                    Uploaded by <strong>{selectedLog.uploadedByName}</strong> (
                    <code>{selectedLog.uploadedByRole}</code>) · Unique key:{" "}
                    <code>{selectedLog.uniqueKey || "phone"}</code>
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
                  {(Array.isArray(selectedLog.rows) ? selectedLog.rows : []).map((r, i) => {
                    const isErr = r?.status === "Error";
                    return (
                      <tr key={r?.rowNumber ?? i}>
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
                        <td>{r?.rowNumber ?? i + 1}</td>
                        <td>{r?.name || "—"}</td>
                        <td>{r?.phone || "—"}</td>
                        <td>{r?.email || "—"}</td>
                        <td>
                          <strong>{r?.status || "—"}</strong>
                        </td>
                        <td style={{ color: isErr ? "#b91c1c" : "#64748b" }}>
                          {r?.errorReason || "—"}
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
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h4 style={{ margin: 0 }}>Previous Imports</h4>
              <button
                type="button"
                disabled={loadingLogs}
                onClick={loadImportLogsFromDb}
                style={{ padding: "5px 10px", borderRadius: 6, fontSize: 12, cursor: "pointer" }}
              >
                {loadingLogs ? "Loading..." : "Refresh History"}
              </button>
            </div>
            <div style={{ fontSize: 12, color: "#64748b" }}>
              Displaying <strong>{importLogs.length}</strong> prospect upload(s) for{" "}
              <strong>{campaignName}</strong> across all campaign staff.
            </div>

            <table
              border="1"
              cellPadding="8"
              style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
            >
              <thead>
                <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                  <th>File</th>
                  <th>Uploaded By</th>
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
                      <td>
                        <strong>{entry.uploadedByName}</strong>{" "}
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          ({entry.uploadedByRole})
                        </span>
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
                    <td colSpan={canDeleteImportLog ? "6" : "5"} style={{ color: "#64748b" }}>
                      No previous CSV uploads recorded in the database for this campaign yet.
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
            <h4 style={{ margin: 0 }}>API Ingest — {campaignName}</h4>
          </div>
          <div style={{ fontSize: 12, color: "#64748b" }}>
            Send leads directly from your external tool or system via POST.{" "}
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
          <textarea
            rows={10}
            value={apiSamplePayload}
            onChange={(e) => {
              setApiPayloadCustomized(true);
              setApiSamplePayload(e.target.value);
            }}
            style={{
              padding: 8,
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              fontFamily: "monospace",
              fontSize: 12,
            }}
          />
        </div>
      )}
    </div>
  );
}

