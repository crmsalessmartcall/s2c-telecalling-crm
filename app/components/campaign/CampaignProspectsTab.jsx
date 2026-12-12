"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

const UPLOAD_CHUNK_SIZE = 200; // rows per request, keeps each call well under server time limits
const STALE_PROCESSING_MS = 5 * 60 * 1000; // "Processing" with no finish after 30 min = interrupted (Stop button also ends it manually)

function normalizeDbLog(row) {
  const status = row.status || "Imported";
  const createdAt = row.created_at || row.createdAt || new Date().toISOString();
  const lastTouch = row.updated_at || row.summary?.last_progress_at || createdAt;
  const isStale =
    status === "Processing" &&
    Date.now() - new Date(lastTouch).getTime() > STALE_PROCESSING_MS;
  return {
    isStale,
    id: row.id,
    fileName: row.file_name || row.fileName || "upload.csv",
    uploadedByName: row.uploaded_by_name || row.uploadedByName || "Unknown",
    uploadedByRole: row.uploaded_by_role || row.uploadedByRole || "staff",
    createdAt: row.created_at || row.createdAt || new Date().toISOString(),
    status: row.status || "Imported",
    uniqueKey: row.unique_key || row.uniqueKey || "phone",
    headers: Array.isArray(row.headers) ? row.headers : [],
    rawRows: Array.isArray(row.raw_rows) ? row.raw_rows : row.rawRows || [],
    columnMapping:
      row.column_mapping && typeof row.column_mapping === "object"
        ? row.column_mapping
        : row.columnMapping || {},
    summary:
      row.summary && typeof row.summary === "object"
        ? row.summary
        : { total: 0, created: 0, updated: 0, errors: 0, noChange: 0 },
    rows: Array.isArray(row.rows) ? row.rows : [],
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
    buildDefaultTwoLeadPayload(teamUsers)
  );
  const [apiPayloadCustomized, setApiPayloadCustomized] = useState(false);

  useEffect(() => {
    if (!apiPayloadCustomized) {
      setApiSamplePayload(buildDefaultTwoLeadPayload(teamUsers));
    }
  }, [teamUsers, campaign?.id, apiPayloadCustomized]);

  const loadImportLogsFromDb = useCallback(async () => {
    if (!session?.access_token || !campaign?.id) return;
    setLoadingLogs(true);
    try {
      const res = await safeJsonFetch(
        `/api/campaigns/${encodeURIComponent(campaign.id)}/import-logs`,
        {
          headers: { Authorization: `Bearer ${session.access_token}` },
        }
      );
      if (res.ok && Array.isArray(res.data?.logs)) {
        setImportLogs(res.data.logs.map(normalizeDbLog));
      }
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

  // Large imports: show one small page of rows at a time.
  const LOG_ROWS_PER_PAGE = 50;
  const [logRowPage, setLogRowPage] = useState(1);
  const [logRowFilter, setLogRowFilter] = useState("all");
  useEffect(() => {
    setLogRowPage(1);
    setLogRowFilter("all");
  }, [selectedLogId]);
  const filteredLogRows = useMemo(() => {
    const rows = Array.isArray(selectedLog?.rows) ? selectedLog.rows : [];
    return logRowFilter === "errors"
      ? rows.filter((r) => r.status === "Error")
      : rows;
  }, [selectedLog, logRowFilter]);
  const logRowPageCount = Math.max(
    1,
    Math.ceil(filteredLogRows.length / LOG_ROWS_PER_PAGE)
  );
  const pagedLogRows = useMemo(() => {
    const page = Math.min(logRowPage, logRowPageCount);
    return filteredLogRows.slice(
      (page - 1) * LOG_ROWS_PER_PAGE,
      page * LOG_ROWS_PER_PAGE
    );
  }, [filteredLogRows, logRowPage, logRowPageCount]);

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

  async function saveImportLogToDb(payload) {
    if (!session?.access_token || !campaign?.id) return null;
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
            profile?.role === "super_admin"
              ? selectedTenantScope || undefined
              : campaign?.tenant_id || profile?.tenant_id || undefined,
        }),
      }
    );
    if (res.ok && res.data?.log) {
      return normalizeDbLog(res.data.log);
    }
    return null;
  }

  async function patchImportLog(logId, updates) {
    if (!session?.access_token || !campaign?.id || !logId) return null;
    if (String(logId).startsWith("staged_")) return null;
    const res = await safeJsonFetch(
      `/api/campaigns/${encodeURIComponent(campaign.id)}/import-logs`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ log_id: logId, ...updates }),
      }
    ).catch(() => null);
    return res?.ok && res.data?.log ? normalizeDbLog(res.data.log) : null;
  }

  // While any import is Processing, refresh history every 10s.
  const hasProcessingImport = importLogs.some(
    (l) => l.status === "Processing" && !l.isStale
  );
  useEffect(() => {
    if (!hasProcessingImport) return;
    const t = setInterval(() => loadImportLogsFromDb(), 10000);
    return () => clearInterval(t);
  }, [hasProcessingImport, loadImportLogsFromDb]);

  function handleCsvFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCsvRows(String(reader.result || ""));
      const nextMap = buildAutoMapping(parsed.headers);
      const batchId = `staged_${Date.now()}`;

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
        uploadedByName: profile?.full_name || profile?.email || "User",
        uploadedByRole: profile?.role || "staff",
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
      setImportLogs((prev) => [
        pendingEntry,
        ...prev.filter((item) => !String(item.id).startsWith("staged_")),
      ]);
      onNotify?.(
        `Selected "${file.name}" (${parsed.rows.length} rows). Complete mapping and click Upload to import. You can leave this page — the file stays under Previous Imports as "Pending Mapping".`
      );

      // Save the staged file to the database so it survives page changes.
      saveImportLogToDb({
        file_name: file.name,
        status: "Pending Mapping",
        unique_key: uniqueFieldKey,
        summary: {
          total: parsed.rows.length,
          created: 0,
          updated: 0,
          errors: 0,
          noChange: 0,
        },
        rows: [],
        headers: parsed.headers,
        raw_rows: parsed.rows,
        column_mapping: nextMap,
      })
        .then((dbLog) => {
          if (!dbLog) return;
          setImportLogs((prev) =>
            prev.map((item) => (item.id === batchId ? dbLog : item))
          );
          setActiveBatchId((cur) => (cur === batchId ? dbLog.id : cur));
          setSelectedLogId((cur) => (cur === batchId ? dbLog.id : cur));
        })
        .catch(() => {});
    };
    reader.readAsText(file);
  }

  function handleCancelStagedUpload() {
    const cancelId = activeBatchId;
    if (
      cancelId &&
      !String(cancelId).startsWith("staged_") &&
      session?.access_token &&
      campaign?.id
    ) {
      safeJsonFetch(
        `/api/campaigns/${encodeURIComponent(
          campaign.id
        )}/import-logs?log_id=${encodeURIComponent(cancelId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${session.access_token}` },
        }
      ).catch(() => {});
    }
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

  async function handleDeleteImportLog(entryId) {
    if (!canDeleteImportLog || !campaign?.id) return;
    if (String(entryId).startsWith("staged_")) {
      setImportLogs((prev) => prev.filter((item) => item.id !== entryId));
      return;
    }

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
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to delete import log.");
        return;
      }
    }

    setImportLogs((prev) => prev.filter((item) => item.id !== entryId));
    if (selectedLogId === entryId) {
      setSelectedLogId(null);
      setSelectedErrorRowNums([]);
    }
    onNotify?.("Deleted import log from database.");
  }

  // Column-mapping checks: one field per column, and "Create New Field" can
  // never reuse a name that already exists (standard or campaign field).
  const mappingIssues = useMemo(() => {
    const RESERVED = new Set([
      "name", "customer_name", "phone", "customer_number", "mobile", "email",
      "notes", "status", "source", "user_id", "assigned_to", "follow_up_at",
      "disposition", "project_id", "campaign_id",
    ]);
    const existingNames = new Set();
    for (const cf of callFields || []) {
      const a = toKey(cf.field_key);
      const b = toKey(cf.label);
      if (a) existingNames.add(a);
      if (b) existingNames.add(b);
    }
    const issues = {};
    const byTarget = {};
    for (const h of csvHeaders || []) {
      const entry = columnMapping[h];
      if (!entry || entry.target === "ignore") continue;
      let tKey = entry.target;
      if (entry.target === "new_field") {
        const nk = toKey(entry.newFieldName || h);
        if (!nk) {
          issues[h] = "Enter a name for the new field.";
          continue;
        }
        if (RESERVED.has(nk) || existingNames.has(nk)) {
          issues[h] = `Field "${entry.newFieldName || h}" already exists. Choose a different name, or map this column to the existing field.`;
          continue;
        }
        tKey = `new:${nk}`;
      }
      (byTarget[tKey] = byTarget[tKey] || []).push(h);
    }
    for (const [tKey, cols] of Object.entries(byTarget)) {
      if (cols.length > 1) {
        for (const h of cols) {
          issues[h] = `Same field is selected for more than one column (${cols.join(", ")}). Choose a different field.`;
        }
      }
    }
    return issues;
  }, [csvHeaders, columnMapping, callFields]);
  const hasMappingIssues = Object.keys(mappingIssues).length > 0;

  const stoppedLogIdsRef = useRef(new Set());

  async function handleStopImport(entry) {
    if (!entry?.id) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Stop importing "${entry.fileName}"? Rows already imported are kept. You can upload the file again later (no duplicates).`
      )
    ) {
      return;
    }
    stoppedLogIdsRef.current.add(String(entry.id));
    const summary = { ...(entry.summary || {}), stopped_by_user: true };
    await patchImportLog(entry.id, { status: "Partially Imported", summary });
    setImportLogs((prev) =>
      prev.map((l) =>
        l.id === entry.id ? { ...l, status: "Partially Imported", summary } : l
      )
    );
    onNotify?.(`Import of "${entry.fileName}" stopped. You can now upload another file.`);
    await loadImportLogsFromDb();
  }

  async function handleImportCsv(e) {
    e.preventDefault();
    if (!session?.access_token || !campaign?.id || csvRawRows.length === 0) return;
    if (importingRows) return; // double-click guard
    if (hasMappingIssues) {
      onNotify?.(
        `Fix the column mapping first: ${Object.values(mappingIssues)[0]}`
      );
      return;
    }

    const stagedName = activeFileName || "";
    const running = importLogs.find(
      (l) =>
        l.status === "Processing" &&
        !l.isStale &&
        l.fileName === stagedName &&
        l.id !== activeBatchId
    );
    if (running) {
      onNotify?.(
        `"${stagedName}" is already being imported. Please wait for it to finish — check Previous Imports.`
      );
      return;
    }
    const recentSame = importLogs.find(
      (l) =>
        l.status === "Imported" &&
        l.fileName === stagedName &&
        Number(l.summary?.total || 0) === csvRawRows.length &&
        Date.now() - new Date(l.createdAt).getTime() < 24 * 60 * 60 * 1000
    );
    if (
      recentSame &&
      typeof window !== "undefined" &&
      !window.confirm(
        `"${stagedName}" with ${csvRawRows.length} rows was already imported in the last 24 hours. Import it again?`
      )
    ) {
      return;
    }

    setImportingRows(true);
    let currentLogId = null;
    try {
      const effMapping = columnMapping;

      const newFields = [];
      const seenNewKeys = new Set();
      for (const h of csvHeaders) {
        const entry = effMapping[h];
        if (entry?.target === "new_field") {
          const cleanKey = toKey(entry.newFieldName || h);
          if (cleanKey && !seenNewKeys.has(cleanKey)) {
            seenNewKeys.add(cleanKey);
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
          const entry = effMapping[h] || { target: "ignore" };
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

      const fileName =
        activeFileName || `upload_${new Date().toISOString().slice(0, 10)}.csv`;

      // Mark this import as Processing in the database first, so the status is
      // visible even if the user moves to another page.
      let logId =
        activeBatchId && !String(activeBatchId).startsWith("staged_")
          ? activeBatchId
          : null;
      const startSummary = {
        total: mappedRows.length,
        created: 0,
        updated: 0,
        errors: errorCount,
        noChange: noChangeCount,
        processed: 0,
        to_send: validRowsToSend.length,
        last_progress_at: new Date().toISOString(),
      };
      if (logId) {
        await patchImportLog(logId, {
          status: "Processing",
          summary: startSummary,
          unique_key: uniqueFieldKey,
          column_mapping: columnMapping,
        });
      } else {
        const created = await saveImportLogToDb({
          file_name: fileName,
          status: "Processing",
          unique_key: uniqueFieldKey,
          summary: startSummary,
          rows: [],
          headers: csvHeaders,
          raw_rows: csvRawRows,
          column_mapping: columnMapping,
        });
        logId = created?.id || null;
      }
      currentLogId = logId;
      setImportLogs((prev) =>
        prev.map((item) =>
          item.id === activeBatchId || item.id === logId
            ? { ...item, id: logId || item.id, status: "Processing", summary: startSummary }
            : item
        )
      );

      if (validRowsToSend.length > UPLOAD_CHUNK_SIZE) {
        onNotify?.(
          `Import of "${fileName}" started (${validRowsToSend.length} rows). You can continue other work in the app — keep this browser tab open. Progress and the final result will appear under Previous Imports.`
        );
      }

      // Send rows in small chunks; use the SERVER's counts for the summary.
      let serverCreated = 0;
      let serverUpdated = 0;
      let serverErrors = 0;
      let processed = 0;
      let failedMessage = "";
      const cleanRows = validRowsToSend.map(({ _raw, ...rest }) => rest);
      for (let i = 0; i < cleanRows.length; i += UPLOAD_CHUNK_SIZE) {
        if (logId && stoppedLogIdsRef.current.has(String(logId))) {
          failedMessage = "Stopped by user.";
          break;
        }
        const chunk = cleanRows.slice(i, i + UPLOAD_CHUNK_SIZE);
        const res = await safeJsonFetch("/api/leads/upload", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            project_id: campaign.id,
            tenant_id:
              profile?.role === "super_admin"
                ? selectedTenantScope || undefined
                : campaign?.tenant_id || profile?.tenant_id || undefined,
            file_name: fileName,
            unique_field: uniqueFieldKey,
            new_fields: i === 0 ? newFields : [],
            rows: chunk,
          }),
        }).catch((err) => ({ ok: false, data: { error: err?.message } }));

        if (!res?.ok) {
          failedMessage =
            res?.data?.error ||
            `Upload stopped at row ${processed + 1} of ${cleanRows.length}.`;
          break;
        }
        serverCreated += Number(res.data?.created_count || 0);
        serverUpdated += Number(res.data?.updated_count || 0);
        serverErrors += Number(res.data?.error_count || 0);
        for (const er of res.data?.errors || []) {
          rowAuditList.push({
            rowNumber: er.row_number,
            raw: {},
            name: "",
            phone: er.raw || "",
            email: "",
            status: "Error",
            errorReason: er.reason || "Server rejected row",
          });
        }
        processed += chunk.length;
        if (logId && cleanRows.length > UPLOAD_CHUNK_SIZE) {
          patchImportLog(logId, {
            summary: {
              ...startSummary,
              created: serverCreated,
              updated: serverUpdated,
              errors: errorCount + serverErrors,
              processed,
              last_progress_at: new Date().toISOString(),
            },
          });
        }
      }

      if (validRowsToSend.length > 0) {
        createdCount = serverCreated;
        updatedCount = serverUpdated;
        errorCount += serverErrors;
      }

      if (failedMessage) {
        // Rows that were never sent: flag them so they can be downloaded and
        // re-uploaded (they show as Error / "Not imported").
        let sentSoFar = 0;
        let notImported = 0;
        for (const ar of rowAuditList) {
          if (ar.status === "Created" || ar.status === "Updated") {
            sentSoFar += 1;
            if (sentSoFar > processed) {
              ar.status = "Error";
              ar.errorReason = "Not imported (import stopped before this row).";
              notImported += 1;
            }
          }
        }
        errorCount += notImported;
        const partialSummary = {
          total: mappedRows.length,
          created: createdCount,
          updated: updatedCount,
          errors: errorCount,
          noChange: noChangeCount,
          processed,
          not_imported: notImported,
        };
        if (logId) {
          await patchImportLog(logId, {
            status: "Partially Imported",
            summary: partialSummary,
            rows: rowAuditList,
          });
        }
        onNotify?.(
          `Import of "${fileName}" stopped: ${failedMessage} Imported ${processed} of ${validRowsToSend.length} rows. Re-uploading the same file is safe — existing phones are updated, not duplicated.`
        );
        await loadImportLogsFromDb();
        await onReloadAll?.();
        return;
      }

      const summaryObj = {
        total: mappedRows.length,
        created: createdCount,
        updated: updatedCount,
        errors: errorCount,
        noChange: noChangeCount,
        processed,
      };
      const finalPayload = {
        file_name: fileName,
        status: "Imported",
        unique_key: uniqueFieldKey,
        summary: summaryObj,
        rows: rowAuditList,
        headers: csvHeaders,
        raw_rows: csvRawRows,
        column_mapping: columnMapping,
      };
      const savedDbLog = logId
        ? await patchImportLog(logId, finalPayload)
        : await saveImportLogToDb(finalPayload);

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
        ...prev.filter(
          (item) => item.id !== activeBatchId && item.id !== completedEntry.id
        ),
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
      // Never leave an import stuck on "Processing" if something throws.
      if (currentLogId) {
        await patchImportLog(currentLogId, {
          status: "Partially Imported",
          summary: {
            total: csvRawRows.length,
            created: 0,
            updated: 0,
            errors: csvRawRows.length,
            noChange: 0,
            processed: 0,
          },
        });
      }
      onNotify?.(
        `Import failed: ${err?.message || "unexpected error"}. Please check Previous Imports and try again.`
      );
      await loadImportLogsFromDb();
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
          profile?.role === "super_admin"
            ? selectedTenantScope || undefined
            : campaign?.tenant_id || profile?.tenant_id || undefined,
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
                Add New Prospect — {campaign.name}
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
                  {teamUsers
                    .filter((u) =>
                      ["agent", "telecaller", "supervisor", "sv", "team_leader", "team_lead", "tl"].includes(
                        String(u?.role || "").trim().toLowerCase()
                      )
                    )
                    .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name || u.email} ({u.user_id || "—"})
                    </option>
                  ))}
                </select>
              </label>

              {(callFields || []).map((cf) => (
                <label key={cf.id || cf.field_key} style={fieldLabelStyle}>
                  <span>{cf.label}</span>
                  <input
                    type="text"
                    placeholder={`Enter ${cf.label.toLowerCase()}`}
                    disabled={cf.is_editable === false}
                    value={leadForm.custom_fields[cf.field_key] || ""}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLeadForm((f) => ({
                        ...f,
                        custom_fields: { ...f.custom_fields, [cf.field_key]: val },
                      }));
                    }}
                    style={{
                      ...fieldInputStyle,
                      ...(cf.is_editable === false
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
                        style={
                          mappingIssues[h]
                            ? { border: "2px solid #dc2626", borderRadius: 4 }
                            : undefined
                        }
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
                      {mappingIssues[h] && (
                        <span style={{ color: "#b91c1c", fontWeight: 600 }}>
                          ⚠ {mappingIssues[h]}
                        </span>
                      )}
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
                          style={{
                            padding: "4px 8px",
                            borderRadius: 6,
                            border: mappingIssues[h]
                              ? "2px solid #dc2626"
                              : "1px solid #cbd5e1",
                          }}
                        />
                      )}
                    </div>
                  );
                })}

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                  <button
                    type="submit"
                    disabled={importingRows || hasMappingIssues}
                    title={hasMappingIssues ? "Fix the highlighted column mapping first" : undefined}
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

          {selectedLog &&
            (selectedLog.status === "Imported" ||
              selectedLog.status === "Partially Imported") && (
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

              <div
                style={{
                  display: "flex",
                  gap: 10,
                  alignItems: "center",
                  flexWrap: "wrap",
                  fontSize: 12,
                }}
              >
                <select
                  value={logRowFilter}
                  onChange={(e) => {
                    setLogRowFilter(e.target.value);
                    setLogRowPage(1);
                  }}
                >
                  <option value="all">All rows ({(selectedLog.rows || []).length})</option>
                  <option value="errors">
                    Errors / not imported only ({errorRowsInSelectedLog.length})
                  </option>
                </select>
                <span style={{ color: "#64748b" }}>
                  Showing{" "}
                  {filteredLogRows.length === 0
                    ? 0
                    : (Math.min(logRowPage, logRowPageCount) - 1) * LOG_ROWS_PER_PAGE + 1}
                  –
                  {Math.min(
                    Math.min(logRowPage, logRowPageCount) * LOG_ROWS_PER_PAGE,
                    filteredLogRows.length
                  )}{" "}
                  of {filteredLogRows.length}
                </span>
                <button
                  type="button"
                  disabled={logRowPage <= 1}
                  onClick={() => setLogRowPage((n) => Math.max(1, n - 1))}
                >
                  ‹ Prev
                </button>
                <span>
                  Page {Math.min(logRowPage, logRowPageCount)} / {logRowPageCount}
                </span>
                <button
                  type="button"
                  disabled={logRowPage >= logRowPageCount}
                  onClick={() => setLogRowPage((n) => Math.min(logRowPageCount, n + 1))}
                >
                  Next ›
                </button>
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
                  {pagedLogRows.map((r) => {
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
              <strong>{campaign.name}</strong> across all campaign staff.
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
                  const isProcessing = entry.status === "Processing" && !entry.isStale;
                  const isPartial =
                    entry.status === "Partially Imported" ||
                    (entry.status === "Processing" && entry.isStale);
                  const statusLabel =
                    entry.status === "Processing" && entry.isStale
                      ? "Interrupted"
                      : entry.status;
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
                        {isProcessing
                          ? `Importing… ${entry.summary?.processed ?? 0} / ${
                              entry.summary?.to_send ?? entry.summary?.total ?? 0
                            } rows sent`
                          : isPartial
                          ? `Stopped after ${entry.summary?.processed ?? 0} of ${
                              entry.summary?.to_send ?? entry.summary?.total ?? 0
                            } rows | Created ${entry.summary?.created ?? 0} | Updated ${
                              entry.summary?.updated ?? 0
                            } — re-upload is safe (no duplicates)`
                          : isImported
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
                            background: isImported
                              ? "#dcfce7"
                              : isProcessing
                              ? "#dbeafe"
                              : isPartial
                              ? "#fee2e2"
                              : "#fef3c7",
                            color: isImported
                              ? "#166534"
                              : isProcessing
                              ? "#1e40af"
                              : isPartial
                              ? "#991b1b"
                              : "#92400e",
                          }}
                        >
                          {statusLabel}
                        </span>
                        {isProcessing && (
                          <button
                            type="button"
                            onClick={() => handleStopImport(entry)}
                            style={{
                              marginLeft: 8,
                              padding: "3px 9px",
                              borderRadius: 6,
                              border: "1px solid #fca5a5",
                              background: "#ffffff",
                              color: "#b91c1c",
                              fontWeight: 700,
                              fontSize: 11,
                              cursor: "pointer",
                            }}
                          >
                            Stop
                          </button>
                        )}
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
            <h4 style={{ margin: 0 }}>API Ingest — {campaign.name}</h4>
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
