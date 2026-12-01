"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import TransactionSection from "@/app/components/TransactionSection";

const ADMIN_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "billing",
  "billing_admin",
]);

function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString();
}

function getLicenseValidityStatus(period) {
  const now = Date.now();
  const start = period?.starts_at ? new Date(period.starts_at).getTime() : 0;
  const end = period?.ends_at ? new Date(period.ends_at).getTime() : 0;
  if (end && end < now) return { label: "Expired", tone: "expired" };
  if (start && start > now) return { label: "Scheduled", tone: "scheduled" };
  return { label: "Active", tone: "active" };
}

function getRemainingDays(endsAt) {
  if (!endsAt) return "—";
  const diffMs = new Date(endsAt).getTime() - Date.now();
  if (diffMs <= 0) return "0 days";
  return `${Math.ceil(diffMs / (1000 * 60 * 60 * 24))} days left`;
}

export default function AccountSetupSection({
  session,
  profile,
  initialSubTab = "user_config",
  selectedTenantScope = "",
  licenseSummary = { total_seats: 0, used_seats: 0, available_seats: 0 },
  licenseHistory = [],
  activeUsers = [],
  disabledUsers = [],
  onOpenAddMember,
  onEditUser,
  onToggleUserStatus,
  onDeleteUser,
  onReloadWorkspace,
  onNotify,
  children,
}) {
  const [activeSubTab, setActiveSubTab] = useState(initialSubTab);
  const [userViewMode, setUserViewMode] = useState("active");
  const [historySearch, setHistorySearch] = useState("");
  const [historyFilter, setHistoryFilter] = useState("all");

  // KYC state
  const [kycTenantId, setKycTenantId] = useState(
    selectedTenantScope || profile?.tenant_id || ""
  );
  const [legalName, setLegalName] = useState("");
  const [panNumber, setPanNumber] = useState("");
  const [gstin, setGstin] = useState("");
  const [kycFile, setKycFile] = useState(null);
  const [kycRecord, setKycRecord] = useState(null);
  const [kycLoading, setKycLoading] = useState(false);
  const [kycSaving, setKycSaving] = useState(false);
  const [kycError, setKycError] = useState("");

  const isAdmin = ADMIN_ROLES.has(profile?.role);
  const isSuperAdmin = profile?.role === "super_admin";

  useEffect(() => {
    if (initialSubTab) {
      setActiveSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  useEffect(() => {
    if (selectedTenantScope) {
      setKycTenantId(selectedTenantScope);
    } else if (profile?.tenant_id && !kycTenantId) {
      setKycTenantId(profile.tenant_id);
    }
  }, [selectedTenantScope, profile?.tenant_id, kycTenantId]);

  const loadKyc = useCallback(async () => {
    if (!session?.access_token || !isAdmin) return;
    setKycLoading(true);
    setKycError("");
    try {
      const qs = kycTenantId
        ? `?tenant_id=${encodeURIComponent(kycTenantId)}`
        : "";
      const res = await safeJsonFetch(`/api/kyc${qs}`, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        setKycError(res.data?.error || "Failed to load KYC details.");
        return;
      }
      const record = res.data?.kyc || null;
      setKycRecord(record);
      setLegalName(record?.legal_name || res.data?.tenant_name || "");
      setPanNumber(record?.pan_number || "");
      setGstin(record?.gstin || "");
    } finally {
      setKycLoading(false);
    }
  }, [session?.access_token, isAdmin, kycTenantId]);

  useEffect(() => {
    if (activeSubTab === "kyc") {
      loadKyc();
    }
  }, [activeSubTab, loadKyc]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return (Array.isArray(licenseHistory) ? licenseHistory : []).filter((item) => {
      const status = getLicenseValidityStatus(item);
      if (historyFilter !== "all" && status.tone !== historyFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        item.reason,
        item.id,
        item.tenant_id,
        item.seat_count,
      ]
        .filter((v) => v !== undefined && v !== null)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [licenseHistory, historySearch, historyFilter]);

  async function handleSaveKyc(e) {
    e.preventDefault();
    if (!session?.access_token) return;
    setKycSaving(true);
    setKycError("");
    try {
      const fd = new FormData();
      if (kycTenantId) fd.append("tenant_id", kycTenantId);
      fd.append("legal_name", legalName.trim());
      fd.append("pan_number", panNumber.trim().toUpperCase());
      fd.append("gstin", gstin.trim().toUpperCase());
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
      setKycRecord(data.kyc || null);
      onNotify?.("KYC details and PAN document saved.");
      await onReloadWorkspace?.();
    } catch (err) {
      const msg = err?.message || "Failed to save KYC details.";
      setKycError(msg);
      onNotify?.(msg);
    } finally {
      setKycSaving(false);
    }
  }

  if (!isAdmin) {
    return (
      <div
        style={{
          padding: 20,
          borderRadius: 10,
          border: "1px solid #fecaca",
          background: "#fef2f2",
          color: "#991b1b",
          fontSize: 13,
          fontWeight: 600,
        }}
      >
        Account Setup, license configuration, payments, and KYC are restricted to administrators only.
      </div>
    );
  }

  const displayedUsers =
    userViewMode === "disabled" ? disabledUsers || [] : activeUsers || [];

  const subTabs = [
    { id: "user_config", label: "User Configuration" },
    { id: "license_history", label: "License History" },
    { id: "payment", label: "Payment" },
    { id: "kyc", label: "KYC" },
  ];

  return (
    <section style={{ display: "grid", gap: 16 }}>
      {/* Account Setup Header & Sub-Navigation */}
      <div
        style={{
          padding: "16px 20px",
          borderRadius: 12,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          display: "grid",
          gap: 14,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 18, color: "#0f172a" }}>
              Account Setup
            </h2>
            <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
              {isSuperAdmin
                ? "Platform Super Admin — manage users, license validity & history, payment approvals, and KYC."
                : "Admin Only — manage team users, license validity & history, payments, and PAN/KYC details."}
            </p>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
            <span
              style={{
                padding: "4px 10px",
                borderRadius: 999,
                background: "#f1f5f9",
                border: "1px solid #cbd5e1",
                fontWeight: 700,
              }}
            >
              Total Seats: {licenseSummary.total_seats ?? 0}
            </span>
            <span
              style={{
                padding: "4px 10px",
                borderRadius: 999,
                background: "#eff6ff",
                border: "1px solid #bfdbfe",
                color: "#1d4ed8",
                fontWeight: 700,
              }}
            >
              Used: {licenseSummary.used_seats ?? 0}
            </span>
            <span
              style={{
                padding: "4px 10px",
                borderRadius: 999,
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                color: "#15803d",
                fontWeight: 700,
              }}
            >
              Available: {licenseSummary.available_seats ?? 0}
            </span>
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {subTabs.map((tab) => {
            const active = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id)}
                style={{
                  padding: "8px 14px",
                  borderRadius: 8,
                  border: active ? "1px solid #1d4ed8" : "1px solid #cbd5e1",
                  background: active ? "#1d4ed8" : "#f8fafc",
                  color: active ? "#ffffff" : "#334155",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. User Configuration Tab */}
      {activeSubTab === "user_config" && (
        <div
          style={{
            padding: 20,
            borderRadius: 12,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            display: "grid",
            gap: 14,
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
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button
                type="button"
                onClick={() => setUserViewMode("active")}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border:
                    userViewMode === "active"
                      ? "1px solid #0f172a"
                      : "1px solid #cbd5e1",
                  background: userViewMode === "active" ? "#0f172a" : "#ffffff",
                  color: userViewMode === "active" ? "#ffffff" : "#334155",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Active Users ({(activeUsers || []).length})
              </button>
              <button
                type="button"
                onClick={() => setUserViewMode("disabled")}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border:
                    userViewMode === "disabled"
                      ? "1px solid #0f172a"
                      : "1px solid #cbd5e1",
                  background: userViewMode === "disabled" ? "#0f172a" : "#ffffff",
                  color: userViewMode === "disabled" ? "#ffffff" : "#334155",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Disabled Users ({(disabledUsers || []).length})
              </button>
            </div>

            {typeof onOpenAddMember === "function" && (
              <button
                type="button"
                onClick={onOpenAddMember}
                style={{
                  padding: "8px 14px",
                  borderRadius: 7,
                  border: "1px solid #1d4ed8",
                  background: "#2563eb",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                + Add Team Member
              </button>
            )}
          </div>

          {children ? (
            children
          ) : (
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
                    <th style={{ padding: "8px 10px" }}>User ID</th>
                    <th style={{ padding: "8px 10px" }}>Name</th>
                    <th style={{ padding: "8px 10px" }}>Email</th>
                    <th style={{ padding: "8px 10px" }}>Role</th>
                    <th style={{ padding: "8px 10px" }}>Status</th>
                    <th style={{ padding: "8px 10px" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ padding: 14, color: "#64748b" }}>
                        No {userViewMode} users found.
                      </td>
                    </tr>
                  ) : (
                    displayedUsers.map((u) => {
                      const isDisabled =
                        u.is_active === false || u.status === "disabled";
                      return (
                        <tr
                          key={u.id}
                          style={{ borderBottom: "1px solid #f1f5f9" }}
                        >
                          <td
                            style={{
                              padding: "8px 10px",
                              fontFamily: "monospace",
                              fontSize: 12,
                            }}
                          >
                            {u.user_code || u.username || u.id}
                          </td>
                          <td style={{ padding: "8px 10px", fontWeight: 600 }}>
                            {u.full_name || u.name || "—"}
                          </td>
                          <td style={{ padding: "8px 10px" }}>
                            {u.email || "—"}
                          </td>
                          <td style={{ padding: "8px 10px" }}>
                            <code>{u.role || "agent"}</code>
                          </td>
                          <td style={{ padding: "8px 10px" }}>
                            <span
                              style={{
                                padding: "2px 8px",
                                borderRadius: 999,
                                fontSize: 11,
                                fontWeight: 700,
                                background: isDisabled ? "#fee2e2" : "#dcfce7",
                                color: isDisabled ? "#991b1b" : "#166534",
                              }}
                            >
                              {isDisabled ? "Disabled" : "Active"}
                            </span>
                          </td>
                          <td style={{ padding: "8px 10px" }}>
                            <div
                              style={{
                                display: "flex",
                                gap: 6,
                                flexWrap: "wrap",
                              }}
                            >
                              {typeof onEditUser === "function" && (
                                <button
                                  type="button"
                                  onClick={() => onEditUser(u)}
                                  style={{
                                    padding: "4px 10px",
                                    borderRadius: 5,
                                    border: "1px solid #2563eb",
                                    background: "#2563eb",
                                    color: "#ffffff",
                                    fontWeight: 700,
                                    fontSize: 12,
                                    cursor: "pointer",
                                  }}
                                >
                                  Edit
                                </button>
                              )}
                              {typeof onToggleUserStatus === "function" && (
                                <button
                                  type="button"
                                  onClick={() => onToggleUserStatus(u)}
                                  style={{
                                    padding: "4px 10px",
                                    borderRadius: 5,
                                    border: "1px solid #cbd5e1",
                                    background: "#f8fafc",
                                    color: "#334155",
                                    fontWeight: 600,
                                    fontSize: 12,
                                    cursor: "pointer",
                                  }}
                                >
                                  {isDisabled ? "Enable" : "Disable"}
                                </button>
                              )}
                              {typeof onDeleteUser === "function" && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteUser(u)}
                                  style={{
                                    padding: "4px 10px",
                                    borderRadius: 5,
                                    border: "1px solid #dc2626",
                                    background: "#ffffff",
                                    color: "#dc2626",
                                    fontWeight: 700,
                                    fontSize: 12,
                                    cursor: "pointer",
                                  }}
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 2. License History Tab */}
      {activeSubTab === "license_history" && (
        <div
          style={{
            padding: 20,
            borderRadius: 12,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            display: "grid",
            gap: 14,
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
              <h3 style={{ margin: 0, fontSize: 16 }}>
                License History &amp; Validity ({filteredHistory.length})
              </h3>
              <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
                Inspect each license allocation, seat count, validity window, remaining days, and receipt/tracking ID.
              </p>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                type="text"
                placeholder="Search receipt ID, reason..."
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                  minWidth: 200,
                }}
              />
              <select
                value={historyFilter}
                onChange={(e) => setHistoryFilter(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                }}
              >
                <option value="all">All Validity States</option>
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="scheduled">Scheduled</option>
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
                  <th style={{ padding: "8px 10px" }}>Seats</th>
                  <th style={{ padding: "8px 10px" }}>Validity Status</th>
                  <th style={{ padding: "8px 10px" }}>Valid From</th>
                  <th style={{ padding: "8px 10px" }}>Valid Till</th>
                  <th style={{ padding: "8px 10px" }}>Remaining</th>
                  <th style={{ padding: "8px 10px" }}>License / Receipt Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: 14, color: "#64748b" }}>
                      No license history entries match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map((item, idx) => {
                    const status = getLicenseValidityStatus(item);
                    const seats = Number(item.seat_count ?? item.seats_added ?? 0);
                    return (
                      <tr
                        key={item.id || idx}
                        style={{ borderBottom: "1px solid #f1f5f9" }}
                      >
                        <td style={{ padding: "8px 10px", fontWeight: 700 }}>
                          {seats >= 0 ? `+${seats}` : seats} seats
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          <span
                            style={{
                              padding: "2px 8px",
                              borderRadius: 999,
                              fontSize: 11,
                              fontWeight: 700,
                              background:
                                status.tone === "active"
                                  ? "#dcfce7"
                                  : status.tone === "expired"
                                  ? "#fee2e2"
                                  : "#fef9c3",
                              color:
                                status.tone === "active"
                                  ? "#166534"
                                  : status.tone === "expired"
                                  ? "#991b1b"
                                  : "#854d0e",
                            }}
                          >
                            {status.label}
                          </span>
                        </td>
                        <td style={{ padding: "8px 10px", fontSize: 12 }}>
                          {formatDateTime(item.starts_at)}
                        </td>
                        <td style={{ padding: "8px 10px", fontSize: 12 }}>
                          {formatDateTime(item.ends_at)}
                        </td>
                        <td style={{ padding: "8px 10px", fontSize: 12, fontWeight: 600 }}>
                          {status.tone === "expired"
                            ? "Expired"
                            : getRemainingDays(item.ends_at)}
                        </td>
                        <td style={{ padding: "8px 10px", fontSize: 12, color: "#334155" }}>
                          {item.reason || "License allocation"}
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

      {/* 3. Payment Tab */}
      {activeSubTab === "payment" && (
        <TransactionSection
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          licenseSummary={licenseSummary}
          licenseHistory={licenseHistory}
          onReloadWorkspace={onReloadWorkspace}
          onNotify={onNotify}
        />
      )}

      {/* 4. KYC Tab */}
      {activeSubTab === "kyc" && (
        <div
          style={{
            padding: 20,
            borderRadius: 12,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            display: "grid",
            gap: 16,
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
              <h3 style={{ margin: 0, fontSize: 16 }}>
                KYC &amp; PAN Verification
              </h3>
              <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
                Upload PAN card and billing KYC details for account compliance and receipts.
              </p>
            </div>

            {kycRecord?.status && (
              <span
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 700,
                  background:
                    kycRecord.status === "verified" ? "#dcfce7" : "#eff6ff",
                  color:
                    kycRecord.status === "verified" ? "#166534" : "#1d4ed8",
                }}
              >
                KYC Status: {kycRecord.status}
              </span>
            )}
          </div>

          <form onSubmit={handleSaveKyc} style={{ display: "grid", gap: 14 }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: 12,
              }}
            >
              {isSuperAdmin && (
                <label
                  style={{
                    display: "grid",
                    gap: 4,
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  Tenant ID (Super Admin Scope)
                  <input
                    type="text"
                    placeholder="Enter tenant UUID"
                    value={kycTenantId}
                    onChange={(e) => setKycTenantId(e.target.value)}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      fontFamily: "monospace",
                      fontSize: 12,
                    }}
                  />
                </label>
              )}

              <label
                style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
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
                style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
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
                style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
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
                style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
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
                {kycSaving ? "Saving KYC..." : "Save KYC Details"}
              </button>

              {kycRecord?.document_url && (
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
      )}
    </section>
  );
}
