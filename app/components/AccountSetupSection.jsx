"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import {
  ALL_WORKSPACE_TABS,
  ROLE_DEFAULT_TABS,
  resolveVisibleTabsForProfile,
} from "@/app/page";
import {
  GLOBAL_STAFF_ROLES,
  GRANULAR_PERMISSIONS,
  hasPermission,
  isGlobalStaffProfile,
  resolveGranularPermissions,
} from "@/lib/accessControl";
import TeamLicensesSection from "@/app/components/TeamLicensesSection";
import TransactionSection from "@/app/components/TransactionSection";
import TenantsSection from "@/app/components/TenantsSection";

const ADMIN_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "billing",
  "support",
  "knock",
  "provisioning",
  "platform_ops",
]);

const INTERNAL_PROFILES = [
  {
    role: "billing",
    label: "Billing User (Global All-Tenant Billing)",
    description:
      "Global access across all tenants. Configure payment validation/approval, reports, or other pages/options.",
    defaultTabs: ["Account Setup", "Reports", "Profile"],
  },
  {
    role: "knock",
    label: "Knock / Support User (Global All-Tenant Support & Reports)",
    description:
      "Global access across all tenants. Grant or restrict reports, prospect browse, or specific pages/settings.",
    defaultTabs: ["Reports", "Campaigns", "Profile"],
  },
  {
    role: "provisioning",
    label: "Provisioning User (Global All-Tenant Setup)",
    description:
      "Global access across all tenants. Grant or restrict setup, prospect/campaign settings, or tabs.",
    defaultTabs: ["Account Setup", "Campaigns", "Profile"],
  },
];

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
  initialSubTab = "",
  tenants = [],
  selectedTenantScope = "",
  onChangeTenantScope,
  teamUsers = [],
  globalStaffUsers = [],
  licenseSummary = { total_seats: 0, used_seats: 0, available_seats: 0 },
  licenseHistory = [],
  onReload,
  onNotify,
}) {
  const isAdmin = ADMIN_ROLES.has(profile?.role);
  const isSuperAdmin = profile?.role === "super_admin";
  const isGlobalStaff = isGlobalStaffProfile(profile);

  const canViewTenants = isSuperAdmin || hasPermission(profile, "manage_tenants");
  const canViewLicenses = isSuperAdmin || hasPermission(profile, "manage_licenses");
  const canApprovePayments =
    isSuperAdmin || hasPermission(profile, "approve_payments");

  const visibleSubTabs = useMemo(() => {
    if (isSuperAdmin) {
      return [
        { id: "tenants_licenses", label: "Tenants & Licenses" },
        { id: "internal_access", label: "Global Staff & Access Control" },
        { id: "user_config", label: "Tenant User Configuration" },
        { id: "license_history", label: "License History" },
        { id: "payment", label: "Payment" },
        { id: "kyc", label: "KYC" },
      ];
    }

    if (isGlobalStaff) {
      const tabs = [];
      if (canViewTenants) {
        tabs.push({ id: "tenants_licenses", label: "Tenants & Licenses" });
      }
      if (canViewLicenses) {
        tabs.push({ id: "license_history", label: "License History" });
      }
      if (canApprovePayments || profile?.role === "billing") {
        tabs.push({ id: "payment", label: "Payment (All Tenants)" });
      }
      tabs.push({ id: "kyc", label: "KYC" });
      return tabs;
    }

    // Tenant Admin / Admin: strictly tenant-level tabs (no billing/knock/provisioning creation)
    return [
      { id: "user_config", label: "User Configuration" },
      { id: "license_history", label: "License History" },
      { id: "payment", label: "Payment" },
      { id: "kyc", label: "KYC" },
    ];
  }, [
    isSuperAdmin,
    isGlobalStaff,
    canViewTenants,
    canViewLicenses,
    canApprovePayments,
    profile?.role,
  ]);

  const [activeSubTab, setActiveSubTab] = useState(
    initialSubTab && visibleSubTabs.some((t) => t.id === initialSubTab)
      ? initialSubTab
      : visibleSubTabs[0]?.id || "user_config"
  );
  const [historySearch, setHistorySearch] = useState("");
  const [historyFilter, setHistoryFilter] = useState("all");

  // Super Admin global staff & granular access state
  const [selectedStaffId, setSelectedStaffId] = useState("");
  const [staffForm, setStaffForm] = useState({
    user_id: "",
    full_name: "",
    email: "",
    password: "",
    role: "billing",
    visible_tabs: [
      ...(ROLE_DEFAULT_TABS.billing || ["Account Setup", "Reports", "Profile"]),
    ],
    capabilities: resolveGranularPermissions({ role: "billing" }),
  });
  const [savingStaff, setSavingStaff] = useState(false);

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

  useEffect(() => {
    if (initialSubTab && visibleSubTabs.some((t) => t.id === initialSubTab)) {
      setActiveSubTab(initialSubTab);
    }
  }, [initialSubTab, visibleSubTabs]);

  useEffect(() => {
    if (!visibleSubTabs.some((t) => t.id === activeSubTab)) {
      setActiveSubTab(visibleSubTabs[0]?.id || "user_config");
    }
  }, [visibleSubTabs, activeSubTab]);

  useEffect(() => {
    if (selectedTenantScope) {
      setKycTenantId(selectedTenantScope);
    } else if (profile?.tenant_id && !kycTenantId) {
      setKycTenantId(profile.tenant_id);
    }
  }, [selectedTenantScope, profile?.tenant_id, kycTenantId]);

  // Global staff list only (excludes normal tenant users: agent, supervisor, team_leader, tenant_admin)
  const globalStaffList = useMemo(() => {
    const source =
      Array.isArray(globalStaffUsers) && globalStaffUsers.length > 0
        ? globalStaffUsers
        : teamUsers || [];
    return source.filter((u) => GLOBAL_STAFF_ROLES.has(u.role));
  }, [globalStaffUsers, teamUsers]);

  function handleSelectProfileTemplate(roleKey) {
    const defaults =
      ROLE_DEFAULT_TABS[roleKey] ||
      (roleKey === "knock"
        ? ["Reports", "Campaigns", "Profile"]
        : ["Account Setup", "Reports", "Profile"]);
    setStaffForm((prev) => ({
      ...prev,
      role: roleKey,
      visible_tabs: [...defaults],
      capabilities: resolveGranularPermissions({ role: roleKey }),
    }));
  }

  function handleLoadExistingStaff(userId) {
    setSelectedStaffId(userId);
    if (!userId) {
      handleSelectProfileTemplate("billing");
      setStaffForm((prev) => ({
        ...prev,
        user_id: "",
        full_name: "",
        email: "",
        password: "",
      }));
      return;
    }
    const found = globalStaffList.find((u) => String(u.id) === String(userId));
    if (!found) return;
    const resolvedTabs = resolveVisibleTabsForProfile(found);
    setStaffForm({
      user_id: found.user_id || "",
      full_name: found.full_name || "",
      email: found.email || "",
      password: "",
      role: GLOBAL_STAFF_ROLES.has(found.role) ? found.role : "billing",
      visible_tabs: resolvedTabs,
      capabilities: resolveGranularPermissions(found),
    });
  }

  async function handleSaveGlobalStaff(e) {
    e.preventDefault();
    if (!session?.access_token || !isSuperAdmin) return;
    setSavingStaff(true);
    try {
      const hiddenTabs = ALL_WORKSPACE_TABS.filter(
        (t) => !staffForm.visible_tabs.includes(t)
      );
      const permissionsPayload = {
        visible_tabs: staffForm.visible_tabs,
        hidden_tabs: hiddenTabs,
        global_scope: true,
        capabilities: { ...staffForm.capabilities },
      };

      if (selectedStaffId) {
        const res = await safeJsonFetch("/api/tenant/users", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: selectedStaffId,
            full_name: staffForm.full_name.trim(),
            role: staffForm.role,
            tenant_id: null,
            visible_tabs: staffForm.visible_tabs,
            hidden_tabs: hiddenTabs,
            permissions: permissionsPayload,
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to update global staff access.");
          return;
        }
        onNotify?.(
          `Updated global ${staffForm.role} access for ${
            staffForm.full_name || staffForm.email
          }.`
        );
      } else {
        const res = await safeJsonFetch("/api/tenant/users", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            user_id: staffForm.user_id.trim(),
            full_name: staffForm.full_name.trim(),
            email: staffForm.email.trim().toLowerCase(),
            password: staffForm.password,
            role: staffForm.role,
            tenant_id: null,
            telephony_type: "mobile",
            phone_number: "",
            visible_tabs: staffForm.visible_tabs,
            hidden_tabs: hiddenTabs,
            permissions: permissionsPayload,
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to create global staff user.");
          return;
        }
        setStaffForm({
          user_id: "",
          full_name: "",
          email: "",
          password: "",
          role: staffForm.role,
          visible_tabs: [...staffForm.visible_tabs],
          capabilities: { ...staffForm.capabilities },
        });
        onNotify?.(
          `Created global ${staffForm.role} user with all-tenant scope and selected access.`
        );
      }
      await onReload?.();
    } finally {
      setSavingStaff(false);
    }
  }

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
    return (Array.isArray(licenseHistory) ? licenseHistory : []).filter(
      (item) => {
        const status = getLicenseValidityStatus(item);
        if (historyFilter !== "all" && status.tone !== historyFilter) {
          return false;
        }
        if (!q) return true;
        const hay = [item.reason, item.id, item.tenant_id, item.seat_count]
          .filter((v) => v !== undefined && v !== null)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      }
    );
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
      await onReload?.();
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
        Account Setup is available to administrators only.
      </div>
    );
  }

  return (
    <section style={{ display: "grid", gap: 16 }}>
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
                ? "Super Admin — Tenants & Licenses, Global Staff & Access Control, Tenant User Configuration, License History, Payment, and KYC."
                : isGlobalStaff
                ? `Global ${profile?.role?.toUpperCase()} — All-tenant global scope with configured page & capability access.`
                : "Tenant Admin — User Configuration, License History, Payment, and KYC."}
            </p>
          </div>

          {!isGlobalStaff && (
            <div
              style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12 }}
            >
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
          )}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {visibleSubTabs.map((tab) => {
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

      {/* Tenants & Licenses — Super Admin or Global Staff granted manage_tenants */}
      {activeSubTab === "tenants_licenses" && canViewTenants && (
        <TenantsSection
          session={session}
          profile={profile}
          tenants={tenants}
          selectedTenantScope={selectedTenantScope}
          onChangeTenantScope={onChangeTenantScope}
          onReload={onReload}
          onNotify={onNotify}
        />
      )}

      {/* Tenant User Configuration (Tenant users only: tenant_admin, supervisor, team_leader, agent) */}
      {activeSubTab === "user_config" && isSuperAdmin && (
        <TeamLicensesSection
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          teamUsers={teamUsers.filter(
            (u) => !GLOBAL_STAFF_ROLES.has(u.role) && u.role !== "super_admin"
          )}
          licenseSummary={licenseSummary}
          licenseHistory={licenseHistory}
          onReload={onReload}
          onNotify={onNotify}
        />
      )}

      {activeSubTab === "user_config" && !isSuperAdmin && !isGlobalStaff && (
        <TeamLicensesSection
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          teamUsers={teamUsers.filter(
            (u) => !GLOBAL_STAFF_ROLES.has(u.role) && u.role !== "super_admin"
          )}
          licenseSummary={licenseSummary}
          licenseHistory={licenseHistory}
          onReload={onReload}
          onNotify={onNotify}
        />
      )}

      {/* License History & Validity */}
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
                Inspect seat allocations, validity dates, remaining days, and
                receipt/tracking IDs.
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
                    const seats = Number(
                      item.seat_count ?? item.seats_added ?? 0
                    );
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
                        <td
                          style={{
                            padding: "8px 10px",
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          {status.tone === "expired"
                            ? "Expired"
                            : getRemainingDays(item.ends_at)}
                        </td>
                        <td
                          style={{
                            padding: "8px 10px",
                            fontSize: 12,
                            color: "#334155",
                          }}
                        >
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

      {/* Payment Tab */}
      {activeSubTab === "payment" && (
        <TransactionSection
          session={session}
          profile={profile}
          tenants={tenants}
          isGlobalApprovalScope={isSuperAdmin || isGlobalStaff}
          canApprovePayments={canApprovePayments}
          selectedTenantScope={selectedTenantScope}
          licenseSummary={licenseSummary}
          licenseHistory={licenseHistory}
          onReloadWorkspace={onReload}
          onNotify={onNotify}
        />
      )}

      {/* KYC Tab */}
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
              <h3 style={{ margin: 0, fontSize: 16 }}>KYC &amp; PAN Verification</h3>
              <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
                Upload PAN card and billing KYC details for account compliance and
                receipts.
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
              {(isSuperAdmin || isGlobalStaff) && (
                <label
                  style={{
                    display: "grid",
                    gap: 4,
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  Tenant (Global Scope)
                  <select
                    value={kycTenantId}
                    onChange={(e) => setKycTenantId(e.target.value)}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      fontSize: 12,
                      background: "#ffffff",
                    }}
                  >
                    <option value="">Select Tenant</option>
                    {(tenants || []).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name || t.id}
                      </option>
                    ))}
                  </select>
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

      {/* Global Staff Profiles & Granular Access Control — Super Admin only */}
      {activeSubTab === "internal_access" && isSuperAdmin && (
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
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>
              Global Staff &amp; Granular Access Control (All Tenants, No License Limit)
            </h3>
            <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
              Users created here are global staff (Billing, Knock, Provisioning) with
              access across all tenants and no seat license restrictions. Decide
              page visibility and individual capability access (Given / Not Given).
            </p>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 10,
            }}
          >
            {INTERNAL_PROFILES.map((item) => {
              const active = !selectedStaffId && staffForm.role === item.role;
              return (
                <button
                  key={item.role}
                  type="button"
                  onClick={() => {
                    setSelectedStaffId("");
                    handleSelectProfileTemplate(item.role);
                  }}
                  style={{
                    textAlign: "left",
                    padding: 12,
                    borderRadius: 8,
                    border: active ? "2px solid #1d4ed8" : "1px solid #cbd5e1",
                    background: active ? "#eff6ff" : "#f8fafc",
                    cursor: "pointer",
                    display: "grid",
                    gap: 4,
                  }}
                >
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    {item.label}
                  </strong>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    {item.description}
                  </span>
                </button>
              );
            })}
          </div>

          <form onSubmit={handleSaveGlobalStaff} style={{ display: "grid", gap: 14 }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                gap: 12,
              }}
            >
              <label
                style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
              >
                Edit Global Staff User (Optional)
                <select
                  value={selectedStaffId}
                  onChange={(e) => handleLoadExistingStaff(e.target.value)}
                  style={{
                    padding: "7px 9px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#fff",
                  }}
                >
                  <option value="">+ Create New Global Staff User</option>
                  {globalStaffList.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name || u.email} ({u.role})
                    </option>
                  ))}
                </select>
              </label>

              <label
                style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
              >
                Global Role *
                <select
                  value={staffForm.role}
                  onChange={(e) => handleSelectProfileTemplate(e.target.value)}
                  style={{
                    padding: "7px 9px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#fff",
                  }}
                >
                  <option value="billing">billing (Global Billing)</option>
                  <option value="knock">knock (Global Knock / Support)</option>
                  <option value="provisioning">
                    provisioning (Global Provisioning)
                  </option>
                </select>
              </label>

              {!selectedStaffId && (
                <>
                  <label
                    style={{
                      display: "grid",
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    User ID *
                    <input
                      type="text"
                      placeholder="e.g. billing_global_1"
                      value={staffForm.user_id}
                      onChange={(e) =>
                        setStaffForm((f) => ({ ...f, user_id: e.target.value }))
                      }
                      required
                      style={{
                        padding: "7px 9px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </label>

                  <label
                    style={{
                      display: "grid",
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    Full Name *
                    <input
                      type="text"
                      placeholder="Full name"
                      value={staffForm.full_name}
                      onChange={(e) =>
                        setStaffForm((f) => ({
                          ...f,
                          full_name: e.target.value,
                        }))
                      }
                      required
                      style={{
                        padding: "7px 9px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </label>

                  <label
                    style={{
                      display: "grid",
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    Email *
                    <input
                      type="email"
                      placeholder="staff@company.com"
                      value={staffForm.email}
                      onChange={(e) =>
                        setStaffForm((f) => ({ ...f, email: e.target.value }))
                      }
                      required
                      style={{
                        padding: "7px 9px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </label>

                  <label
                    style={{
                      display: "grid",
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    Password *
                    <input
                      type="password"
                      placeholder="Min 6 chars"
                      value={staffForm.password}
                      onChange={(e) =>
                        setStaffForm((f) => ({
                          ...f,
                          password: e.target.value,
                        }))
                      }
                      minLength={6}
                      required
                      style={{
                        padding: "7px 9px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </label>
                </>
              )}
            </div>

            {/* Page / Tab Access (Access Given / Not Given) */}
            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "#f8fafc",
                border: "1px solid #cbd5e1",
                display: "grid",
                gap: 10,
              }}
            >
              <strong style={{ fontSize: 13 }}>
                Page Access (Access Given / Not Given):
              </strong>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                  gap: 8,
                }}
              >
                {ALL_WORKSPACE_TABS.map((tabName) => {
                  const isGiven = staffForm.visible_tabs.includes(tabName);
                  return (
                    <label
                      key={tabName}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 10px",
                        borderRadius: 6,
                        background: "#ffffff",
                        border: "1px solid #e2e8f0",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      <span>{tabName}</span>
                      <select
                        value={isGiven ? "given" : "not_given"}
                        onChange={(e) => {
                          const wantGiven = e.target.value === "given";
                          setStaffForm((prev) => {
                            const next = wantGiven
                              ? Array.from(new Set([...prev.visible_tabs, tabName]))
                              : prev.visible_tabs.filter((t) => t !== tabName);
                            return { ...prev, visible_tabs: next };
                          });
                        }}
                        style={{
                          padding: "3px 6px",
                          borderRadius: 5,
                          border: "1px solid #cbd5e1",
                          fontSize: 11,
                          fontWeight: 700,
                          color: isGiven ? "#166534" : "#991b1b",
                          background: isGiven ? "#dcfce7" : "#fee2e2",
                        }}
                      >
                        <option value="given">Access Given</option>
                        <option value="not_given">Not Given</option>
                      </select>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Granular Capabilities & Settings (Access Given / Not Given across all tenants) */}
            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "#f8fafc",
                border: "1px solid #cbd5e1",
                display: "grid",
                gap: 10,
              }}
            >
              <strong style={{ fontSize: 13 }}>
                Global Capabilities &amp; Options (All Tenants):
              </strong>
              <div style={{ display: "grid", gap: 8 }}>
                {GRANULAR_PERMISSIONS.map((perm) => {
                  const isGiven = Boolean(staffForm.capabilities?.[perm.key]);
                  return (
                    <div
                      key={perm.key}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 12,
                        flexWrap: "wrap",
                        padding: "10px 12px",
                        borderRadius: 6,
                        background: "#ffffff",
                        border: "1px solid #e2e8f0",
                      }}
                    >
                      <div style={{ display: "grid", gap: 2 }}>
                        <span style={{ fontSize: 12, fontWeight: 700 }}>
                          {perm.label}
                        </span>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          {perm.description}
                        </span>
                      </div>

                      <select
                        value={isGiven ? "given" : "not_given"}
                        onChange={(e) => {
                          const wantGiven = e.target.value === "given";
                          setStaffForm((prev) => ({
                            ...prev,
                            capabilities: {
                              ...prev.capabilities,
                              [perm.key]: wantGiven,
                            },
                          }));
                        }}
                        style={{
                          padding: "4px 8px",
                          borderRadius: 5,
                          border: "1px solid #cbd5e1",
                          fontSize: 11,
                          fontWeight: 700,
                          color: isGiven ? "#166534" : "#991b1b",
                          background: isGiven ? "#dcfce7" : "#fee2e2",
                        }}
                      >
                        <option value="given">Access Given</option>
                        <option value="not_given">Not Given</option>
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <button
                type="submit"
                disabled={savingStaff}
                style={{
                  padding: "9px 16px",
                  borderRadius: 7,
                  border: "1px solid #15803d",
                  background: "#16a34a",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                {savingStaff
                  ? "Saving..."
                  : selectedStaffId
                  ? "Save Global Staff Access"
                  : `Create Global ${staffForm.role.toUpperCase()} User`}
              </button>
            </div>
          </form>

          {/* Existing Global Staff Directory */}
          <div style={{ display: "grid", gap: 8 }}>
            <strong style={{ fontSize: 13 }}>
              Global Staff Users ({globalStaffList.length})
            </strong>
            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: 12,
                }}
              >
                <thead>
                  <tr
                    style={{
                      borderBottom: "1px solid #e2e8f0",
                      textAlign: "left",
                    }}
                  >
                    <th style={{ padding: "8px 10px" }}>Name</th>
                    <th style={{ padding: "8px 10px" }}>Email</th>
                    <th style={{ padding: "8px 10px" }}>Role</th>
                    <th style={{ padding: "8px 10px" }}>Scope</th>
                    <th style={{ padding: "8px 10px" }}>Pages Given</th>
                    <th style={{ padding: "8px 10px" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {globalStaffList.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ padding: 12, color: "#64748b" }}>
                        No global staff users created yet.
                      </td>
                    </tr>
                  ) : (
                    globalStaffList.map((staff) => (
                      <tr
                        key={staff.id}
                        style={{ borderBottom: "1px solid #f1f5f9" }}
                      >
                        <td style={{ padding: "8px 10px", fontWeight: 700 }}>
                          {staff.full_name || staff.user_id || "—"}
                        </td>
                        <td style={{ padding: "8px 10px" }}>{staff.email}</td>
                        <td style={{ padding: "8px 10px", fontWeight: 700 }}>
                          {staff.role}
                        </td>
                        <td style={{ padding: "8px 10px", color: "#15803d", fontWeight: 600 }}>
                          Global (All Tenants, Unlimited)
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          {resolveVisibleTabsForProfile(staff).join(", ") ||
                            "None"}
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          <button
                            type="button"
                            onClick={() => handleLoadExistingStaff(staff.id)}
                            style={{
                              padding: "4px 10px",
                              borderRadius: 6,
                              border: "1px solid #cbd5e1",
                              background: "#f8fafc",
                              fontWeight: 700,
                              fontSize: 11,
                              cursor: "pointer",
                            }}
                          >
                            Edit Access
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
