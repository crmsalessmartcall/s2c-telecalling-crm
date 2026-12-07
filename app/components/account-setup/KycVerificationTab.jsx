"use client";

import { useEffect, useMemo, useState } from "react";
import { resolveTenantNameFromRecord } from "@/app/components/account-setup/LicenseHistoryTab";

function formatKycApproverCell(item, viewerIsPrivileged) {
  const statusVal = String(item?.status || "").toLowerCase();
  if (!["approved", "verified"].includes(statusVal)) {
    return statusVal === "rejected" ? "Rejected" : "Pending approval";
  }

  const roleRaw = String(item?.approved_by_role || "").toLowerCase();
  const deptLabel =
    item?.approved_by_department ||
    (roleRaw === "super_admin"
      ? "Super Admin"
      : roleRaw === "billing" || roleRaw === "billing_admin"
      ? "Billing"
      : item?.approved_by_role || "Billing");

  if (!viewerIsPrivileged) {
    return deptLabel;
  }

  const name = item?.approved_by_name || "Approved";
  const userId = item?.approved_by_user_id || item?.approved_by || "—";
  return `${name} · ID: ${userId} · ${deptLabel}`;
}

export default function KycVerificationTab({
  session,
  profile,
  tenants = [],
  selectedTenantScope = "",
  isSuperAdmin,
  isGlobalStaff,
  isAuditViewer,
  kycRecord,
  kycSubmissions = [],
  pendingKycCount = 0,
  kycLoading = false,
  statusFilterProp = "all",
  onLoadKyc,
  onReloadWorkspace,
  onNotify,
}) {
  const [kycTenantSearch, setKycTenantSearch] = useState("");
  const [kycTenantId, setKycTenantId] = useState(
    selectedTenantScope || profile?.tenant_id || ""
  );
  const [legalName, setLegalName] = useState("");
  const [panNumber, setPanNumber] = useState("");
  const [gstin, setGstin] = useState("");
  const [kycFile, setKycFile] = useState(null);
  const [kycStatusFilter, setKycStatusFilter] = useState(statusFilterProp || "all");
  const [kycSearchQuery, setKycSearchQuery] = useState("");
  const [kycSaving, setKycSaving] = useState(false);
  const [kycActionId, setKycActionId] = useState("");
  const [kycError, setKycError] = useState("");

  useEffect(() => {
    if (statusFilterProp) {
      setKycStatusFilter(statusFilterProp);
    }
  }, [statusFilterProp]);

  useEffect(() => {
    if (!isGlobalStaff && selectedTenantScope) {
      setKycTenantId(selectedTenantScope);
    } else if (!isGlobalStaff && profile?.tenant_id && !kycTenantId) {
      setKycTenantId(profile.tenant_id);
    }
  }, [isGlobalStaff, selectedTenantScope, profile?.tenant_id, kycTenantId]);

  useEffect(() => {
    if (!isGlobalStaff || kycTenantId) {
      setLegalName(kycRecord?.legal_name || "");
      setPanNumber(kycRecord?.pan_number || "");
      setGstin(kycRecord?.gstin || "");
    }
  }, [isGlobalStaff, kycTenantId, kycRecord]);

  const matchingTenantsForKyc = useMemo(() => {
    const q = kycTenantSearch.trim().toLowerCase();
    const list = Array.isArray(tenants) ? tenants : [];
    if (!q) return list;
    return list.filter((t) => {
      const name = String(t.name || "").toLowerCase();
      const id = String(t.id || "").toLowerCase();
      const pan = String(t.pan_number || "").toLowerCase();
      return name.includes(q) || id.includes(q) || pan.includes(q);
    });
  }, [tenants, kycTenantSearch]);

  const filteredKycSubmissions = useMemo(() => {
    const q = kycSearchQuery.trim().toLowerCase();
    return (kycSubmissions || []).filter((item) => {
      const st = String(item?.status || "pending").toLowerCase();
      if (
        kycStatusFilter === "pending" &&
        !["pending", "submitted"].includes(st)
      ) {
        return false;
      }
      if (
        kycStatusFilter === "approved" &&
        !["approved", "verified"].includes(st)
      ) {
        return false;
      }
      if (kycStatusFilter === "rejected" && st !== "rejected") {
        return false;
      }
      if (!q) return true;
      const tenantName = resolveTenantNameFromRecord(item, tenants);
      return [
        tenantName,
        item?.legal_name,
        item?.pan_number,
        item?.gstin,
        item?.approved_by_name,
        item?.approved_by_user_id,
        item?.approved_by_department,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [kycSubmissions, kycStatusFilter, kycSearchQuery, tenants]);

  async function handleKycDecision(kycItem, decision) {
    if (!session?.access_token || !kycItem) return;
    const targetId = kycItem.id || kycItem.tenant_id;
    setKycActionId(targetId);
    setKycError("");
    try {
      const res = await fetch("/api/kyc", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: kycItem.id,
          tenant_id: kycItem.tenant_id,
          status: decision === "approve" ? "approved" : "rejected",
          action: decision,
          notify_tenant: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error || `Failed to ${decision} KYC.`;
        setKycError(msg);
        onNotify?.(msg);
        return;
      }
      const tenantLabel = resolveTenantNameFromRecord(kycItem, tenants);
      onNotify?.(
        `KYC ${
          decision === "approve" ? "approved" : "rejected"
        } for ${tenantLabel}. Tenant user will be notified.`
      );
      await onLoadKyc?.();
      await onReloadWorkspace?.();
    } finally {
      setKycActionId("");
    }
  }

  async function handleSaveKyc(e) {
    e.preventDefault();
    if (!session?.access_token) return;
    const effectiveTenantId = isGlobalStaff
      ? kycTenantId
      : kycTenantId || profile?.tenant_id || "";
    if (!effectiveTenantId) {
      setKycError("Please select or search a tenant before saving KYC details.");
      return;
    }

    setKycSaving(true);
    setKycError("");
    try {
      const fd = new FormData();
      fd.append("tenant_id", effectiveTenantId);
      fd.append("legal_name", legalName.trim());
      fd.append("pan_number", panNumber.trim().toUpperCase());
      fd.append("gstin", gstin.trim().toUpperCase());
      if (isGlobalStaff) {
        fd.append("entry_mode", "manual_reference_by_billing");
      }
      if (kycFile) {
        fd.append("file", kycFile);
      }

      const res = await fetch("/api/kyc", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error || "Failed to save KYC details.";
        setKycError(msg);
        onNotify?.(msg);
        return;
      }

      setKycFile(null);
      if (isGlobalStaff) {
        setKycTenantId("");
        setKycTenantSearch("");
        setLegalName("");
        setPanNumber("");
        setGstin("");
      }
      onNotify?.(
        isGlobalStaff
          ? "Manual reference KYC saved for the selected tenant."
          : "KYC details and PAN document saved."
      );
      await onLoadKyc?.();
      await onReloadWorkspace?.();
    } catch (err) {
      const msg = err?.message || "Failed to save KYC details.";
      setKycError(msg);
      onNotify?.(msg);
    } finally {
      setKycSaving(false);
    }
  }

  return (
    <div
      style={{
        padding: 20,
        borderRadius: 12,
        border: "1px solid #cbd5e1",
        background: "#ffffff",
        display: "grid",
        gap: 18,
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
          <h3 style={{ margin: 0, fontSize: 16 }}>KYC &amp; PAN Verification</h3>
          <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
            {isAuditViewer
              ? "Review all-tenant KYC submissions, inspect uploaded PAN/documents, and approve or reject to notify the tenant user."
              : "Upload PAN card and billing KYC details for account compliance and receipts."}
          </p>
        </div>

        {!isAuditViewer && kycRecord?.status && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span
              style={{
                padding: "4px 10px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                background:
                  kycRecord.status === "verified" ||
                  kycRecord.status === "approved"
                    ? "#dcfce7"
                    : kycRecord.status === "rejected"
                    ? "#fee2e2"
                    : "#eff6ff",
                color:
                  kycRecord.status === "verified" ||
                  kycRecord.status === "approved"
                    ? "#166534"
                    : kycRecord.status === "rejected"
                    ? "#991b1b"
                    : "#1d4ed8",
              }}
            >
              KYC Status: {kycRecord.status}
            </span>
            {["approved", "verified"].includes(
              String(kycRecord.status || "").toLowerCase()
            ) && (
              <span style={{ fontSize: 12, fontWeight: 600, color: "#15803d" }}>
                ({formatKycApproverCell(kycRecord, false)})
              </span>
            )}
          </div>
        )}
      </div>

      {isAuditViewer && (
        <div style={{ display: "grid", gap: 10 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <strong style={{ fontSize: 14, color: "#0f172a" }}>
              Tenant KYC Requests ({filteredKycSubmissions.length} of{" "}
              {kycSubmissions.length})
            </strong>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                type="text"
                autoComplete="off"
                placeholder="Search tenant, PAN, approver..."
                value={kycSearchQuery}
                onChange={(e) => setKycSearchQuery(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                  minWidth: 190,
                }}
              />
              <select
                value={kycStatusFilter}
                onChange={(e) => setKycStatusFilter(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                }}
              >
                <option value="all">All ({kycSubmissions.length})</option>
                <option value="pending">Pending ({pendingKycCount})</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 13,
              }}
            >
              <thead>
                <tr
                  style={{
                    borderBottom: "1px solid #e2e8f0",
                    textAlign: "left",
                  }}
                >
                  <th style={{ padding: "8px 10px" }}>Tenant</th>
                  <th style={{ padding: "8px 10px" }}>Legal Name</th>
                  <th style={{ padding: "8px 10px" }}>PAN / GSTIN</th>
                  <th style={{ padding: "8px 10px" }}>Document</th>
                  <th style={{ padding: "8px 10px" }}>Status</th>
                  <th style={{ padding: "8px 10px" }}>
                    Approved By (Name, User ID &amp; Role)
                  </th>
                  <th style={{ padding: "8px 10px" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredKycSubmissions.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ padding: 12, color: "#64748b" }}>
                      No matching tenant KYC submissions found.
                    </td>
                  </tr>
                ) : (
                  filteredKycSubmissions.map((item, i) => {
                    const statusVal = String(
                      item.status || "pending"
                    ).toLowerCase();
                    const isApproved =
                      statusVal === "approved" || statusVal === "verified";
                    const isRejected = statusVal === "rejected";
                    const rowKey = item.id || item.tenant_id || i;
                    const isBusy =
                      kycActionId === (item.id || item.tenant_id);
                    return (
                      <tr
                        key={rowKey}
                        style={{ borderBottom: "1px solid #f1f5f9" }}
                      >
                        <td style={{ padding: "8px 10px", fontWeight: 700 }}>
                          {resolveTenantNameFromRecord(item, tenants)}
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          {item.legal_name || "—"}
                        </td>
                        <td style={{ padding: "8px 10px", fontSize: 12 }}>
                          <div>PAN: {item.pan_number || "—"}</div>
                          {item.gstin && <div>GSTIN: {item.gstin}</div>}
                        </td>
                        <td style={{ padding: "8px 10px", fontSize: 12 }}>
                          {item.document_url ? (
                            <a
                              href={item.document_url}
                              target="_blank"
                              rel="noreferrer"
                              style={{
                                color: "#0369a1",
                                fontWeight: 700,
                                textDecoration: "none",
                              }}
                            >
                              {item.document_name || "View Document"}
                            </a>
                          ) : (
                            item.document_name || "No document"
                          )}
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          <span
                            style={{
                              padding: "2px 8px",
                              borderRadius: 999,
                              fontSize: 11,
                              fontWeight: 700,
                              background: isApproved
                                ? "#dcfce7"
                                : isRejected
                                ? "#fee2e2"
                                : "#fef9c3",
                              color: isApproved
                                ? "#166534"
                                : isRejected
                                ? "#991b1b"
                                : "#854d0e",
                            }}
                          >
                            {statusVal}
                          </span>
                        </td>
                        <td
                          style={{
                            padding: "8px 10px",
                            fontSize: 12,
                            fontWeight: 600,
                            color: "#0f172a",
                          }}
                        >
                          {formatKycApproverCell(item, true)}
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              disabled={isBusy || isApproved}
                              onClick={() =>
                                handleKycDecision(item, "approve")
                              }
                              style={{
                                padding: "4px 10px",
                                borderRadius: 6,
                                border: "1px solid #15803d",
                                background: isApproved
                                  ? "#bbf7d0"
                                  : "#16a34a",
                                color: isApproved ? "#166534" : "#ffffff",
                                fontWeight: 700,
                                fontSize: 12,
                                cursor: isApproved ? "default" : "pointer",
                              }}
                            >
                              {isApproved ? "Approved" : "Approve"}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || isRejected}
                              onClick={() =>
                                handleKycDecision(item, "reject")
                              }
                              style={{
                                padding: "4px 10px",
                                borderRadius: 6,
                                border: "1px solid #dc2626",
                                background: "#ffffff",
                                color: "#dc2626",
                                fontWeight: 700,
                                fontSize: 12,
                                cursor: isRejected ? "default" : "pointer",
                              }}
                            >
                              Reject
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!isSuperAdmin && (
        <form
          onSubmit={handleSaveKyc}
          style={{
            display: "grid",
            gap: 14,
            ...(isGlobalStaff
              ? {
                  paddingTop: 14,
                  borderTop: "1px solid #e2e8f0",
                }
              : {}),
          }}
        >
          {isGlobalStaff && (
            <div>
              <strong style={{ fontSize: 14, color: "#0f172a" }}>
                Manual KYC Reference Entry (Customer-Provided Details)
              </strong>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>
                Search and pick a specific tenant only when adding customer-shared KYC details for reference.
              </p>
            </div>
          )}

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 12,
            }}
          >
            {isGlobalStaff && (
              <>
                <label
                  style={{
                    display: "grid",
                    gap: 4,
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  Search Tenant
                  <input
                    type="text"
                    name="kyc_tenant_search"
                    autoComplete="off"
                    placeholder="Search tenant name or ID..."
                    value={kycTenantSearch}
                    onChange={(e) => setKycTenantSearch(e.target.value)}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      fontSize: 12,
                    }}
                  />
                </label>

                <label
                  style={{
                    display: "grid",
                    gap: 4,
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  Select Tenant *
                  <select
                    value={kycTenantId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setKycTenantId(nextId);
                      const foundTenant = (tenants || []).find(
                        (t) => String(t.id) === String(nextId)
                      );
                      if (foundTenant?.name && !legalName) {
                        setLegalName(foundTenant.name);
                      }
                    }}
                    required
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      fontSize: 12,
                      background: "#ffffff",
                    }}
                  >
                    <option value="">
                      {matchingTenantsForKyc.length > 0
                        ? "Select matching tenant"
                        : "No matching tenant"}
                    </option>
                    {matchingTenantsForKyc.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name || t.id}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}

            <label
              style={{
                display: "grid",
                gap: 4,
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              Account / Legal Name
              <input
                type="text"
                placeholder="Enter legal or business name"
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>

            <label
              style={{
                display: "grid",
                gap: 4,
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              PAN Card Number *
              <input
                type="text"
                placeholder="e.g. ABCDE1234F"
                value={panNumber}
                onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                required
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>

            <label
              style={{
                display: "grid",
                gap: 4,
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              GSTIN (Optional)
              <input
                type="text"
                placeholder="e.g. 27ABCDE1234F1Z5"
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>

            <label
              style={{
                display: "grid",
                gap: 4,
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              PAN Card / KYC Document (Image or PDF)
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(e) => setKycFile(e.target.files?.[0] || null)}
                style={{
                  padding: "6px 8px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                }}
              />
            </label>
          </div>

          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <button
              type="submit"
              disabled={kycSaving || kycLoading}
              style={{
                padding: "9px 16px",
                borderRadius: 7,
                border: "1px solid #1d4ed8",
                background: "#2563eb",
                color: "#ffffff",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {kycSaving
                ? "Saving KYC..."
                : isGlobalStaff
                ? "Add Reference KYC"
                : "Save KYC Details"}
            </button>

            {!isGlobalStaff && kycRecord?.document_url && (
              <a
                href={kycRecord.document_url}
                target="_blank"
                rel="noreferrer"
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: "#0369a1",
                  textDecoration: "none",
                }}
              >
                View Uploaded Document ({kycRecord.document_name || "PAN File"})
              </a>
            )}
          </div>
        </form>
      )}

      {kycError && (
        <div
          style={{
            padding: "8px 12px",
            borderRadius: 6,
            background: "#fef2f2",
            border: "1px solid #fecaca",
            color: "#b91c1c",
            fontSize: 13,
          }}
        >
          {kycError}
        </div>
      )}
    </div>
  );
}
