"use client";

import { useEffect, useState } from "react";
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

export default function CampaignProspectsTab({
  session,
  profile,
  selectedTenantScope,
  campaign,
  teamUsers = [],
  callFields = [],
  isAgent,
  onReloadAll,
  onNotify,
}) {
  // Upload / Lead Actions only: "add_new" | "upload_csv" | "api" (Browse lives in ProspectBrowseSection)
  const [prospectMode, setProspectMode] = useState("add_new");

  const [leadForm, setLeadForm] = useState({
    name: "",
    phone: "",
    email: "",
    notes: "",
    assigned_to: "",
    custom_fields: {},
  });

  const [csvHeaders, setCsvHeaders] = useState([]);
  const [csvRawRows, setCsvRawRows] = useState([]);
  const [columnMapping, setColumnMapping] = useState({});
  const [importingRows, setImportingRows] = useState(false);

  const [apiTestPayload, setApiTestPayload] = useState(() =>
    buildDefaultTwoLeadPayload(teamUsers)
  );
  const [apiPayloadCustomized, setApiPayloadCustomized] = useState(false);

  useEffect(() => {
    if (!apiPayloadCustomized) {
      setApiTestPayload(buildDefaultTwoLeadPayload(teamUsers));
    }
  }, [teamUsers, campaign?.id, apiPayloadCustomized]);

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

  function handleCsvFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCsvRows(String(reader.result || ""));
      setCsvHeaders(parsed.headers);
      setCsvRawRows(parsed.rows);
      const stdMap = {
        name: "std:name",
        customer_name: "std:name",
        full_name: "std:name",
        phone: "std:phone",
        customer_number: "std:phone",
        mobile: "std:phone",
        email: "std:email",
        notes: "std:notes",
        user_id: "std:user_id",
        userid: "std:user_id",
        agent_user_id: "std:user_id",
      };
      const fieldKeys = new Set((callFields || []).map((f) => f.field_key));
      const nextMap = {};
      for (const h of parsed.headers) {
        const k = toKey(h);
        if (stdMap[k]) nextMap[h] = { target: stdMap[k], newFieldName: h };
        else if (fieldKeys.has(k)) nextMap[h] = { target: `custom:${k}`, newFieldName: h };
        else nextMap[h] = { target: "new_field", newFieldName: h };
      }
      setColumnMapping(nextMap);
      onNotify?.(`Loaded ${parsed.rows.length} CSV row(s) from "${file.name}".`);
    };
    reader.readAsText(file);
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
        const rowObj = { _row_number: idx + 2, custom_fields: {} };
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
          new_fields: newFields,
          rows: mappedRows,
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "CSV import failed.");
        return;
      }
      setCsvHeaders([]);
      setCsvRawRows([]);
      setColumnMapping({});
      onNotify?.(
        `Imported CSV — Created: ${res.data.created_count ?? res.data.uploaded_count ?? 0}, Updated: ${
          res.data.updated_count ?? 0
        }.`
      );
      await onReloadAll?.();
    } finally {
      setImportingRows(false);
    }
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

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {/* Action Selector Bar (Add New, Upload CSV, API only — no duplicate Browse or Download) */}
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

      {/* Add New */}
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
              placeholder="Phone *"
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

      {/* Upload CSV */}
      {prospectMode === "upload_csv" && (
        <div
          style={{
            padding: 14,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#ffffff",
          }}
        >
          <h4 style={{ marginTop: 0 }}>Upload CSV — {campaign.name}</h4>
          <div style={{ fontSize: 12, color: "#64748b", marginBottom: 8 }}>
            Sample CSV includes <code>user_id</code> with this campaign&apos;s member IDs (optional
            per lead).
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <input type="file" accept=".csv,text/csv" onChange={handleCsvFileChange} />
            <button
              type="button"
              onClick={handleDownloadSampleWithUserId}
              style={{ padding: "6px 10px", borderRadius: 6, cursor: "pointer" }}
            >
              Download Sample CSV
            </button>
          </div>
          {csvHeaders.length > 0 && (
            <form onSubmit={handleImportCsv} style={{ marginTop: 12, display: "grid", gap: 8 }}>
              {csvHeaders.map((h) => {
                const entry = columnMapping[h] || { target: "ignore", newFieldName: h };
                return (
                  <div
                    key={h}
                    style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}
                  >
                    <code style={{ minWidth: 120 }}>{h}</code>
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
                  </div>
                );
              })}
              <button
                type="submit"
                disabled={importingRows}
                style={{
                  width: "fit-content",
                  padding: "7px 14px",
                  borderRadius: 6,
                  border: "1px solid #15803d",
                  background: "#16a34a",
                  color: "#ffffff",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {importingRows ? "Importing..." : `Import ${csvRawRows.length} Rows`}
              </button>
            </form>
          )}
        </div>
      )}

      {/* API */}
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
