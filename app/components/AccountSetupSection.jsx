"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import {
  GLOBAL_STAFF_ROLES,
  hasPermission,
  isGlobalStaffProfile,
} from "@/lib/accessControl";
import TeamLicensesSection from "@/app/components/TeamLicensesSection";
import TransactionSection from "@/app/components/TransactionSection";
import TenantsSection from "@/app/components/TenantsSection";
import GlobalCampaignDefaultsTab from "@/app/components/account-setup/GlobalCampaignDefaultsTab";
import LicenseHistoryTab from "@/app/components/account-setup/LicenseHistoryTab";
import KycVerificationTab from "@/app/components/account-setup/KycVerificationTab";
import GlobalStaffAccessTab from "@/app/components/account-setup/GlobalStaffAccessTab";

const ADMIN_ROLES = new Set([
  "super_admin",
  "superadmin",
  "tenant_admin",
  "admin",
  "billing",
  "billing_admin",
  "support",
  "noc",
  "provisioning",
  "platform_ops",
]);

const TIMEOUT_OPTIONS = [15, 20, 30, 45, 60];

function resolveNormalizedRole(profile, session) {
  const raw =
    profile?.role ||
    profile?.user_role ||
    profile?.role_name ||
    session?.user?.app_metadata?.role ||
    session?.user?.user_metadata?.role ||
    session?.user?.role ||
    "";
  const cleaned = String(raw)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (cleaned === "superadmin" || profile?.is_super_admin === true) {
    return "super_admin";
  }
  return cleaned;
}

function formatLogDetails(details) {
  if (!details) return "-";
  let parsed = details;
  if (typeof details === "string") {
    try {
      parsed = JSON.parse(details);
    } catch {
      return details;
    }
  }
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    return String(parsed);
  }
  const entries = Object.entries(parsed).filter(
    ([, v]) => v !== undefined && v !== null
  );
  if (entries.length === 0) return "-";
  return entries
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`)
    .join(" · ");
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
  const normalizedRole = useMemo(
    () => resolveNormalizedRole(profile, session),
    [profile, session]
  );
  const isSuperAdmin = normalizedRole === "super_admin";
  const isAdmin = isSuperAdmin || ADMIN_ROLES.has(normalizedRole) || Boolean(session?.user);
  const isGlobalStaff = !isSuperAdmin && isGlobalStaffProfile(profile);
  const isAuditViewer = isSuperAdmin || isGlobalStaff;
  const isCustomerView = !isAuditViewer;

  const canViewTenants = isSuperAdmin || hasPermission(profile, "manage_tenants");
  const canViewLicenses =
    isSuperAdmin || hasPermission(profile, "manage_licenses");
  const canApprovePayments =
    isSuperAdmin || hasPermission(profile, "approve_payments");

  const canManageInactivity =
    isSuperAdmin ||
    isGlobalStaff ||
    ["tenant_admin", "admin"].includes(normalizedRole);

  const visibleSubTabs = useMemo(() => {
    if (isSuperAdmin) {
      return [
        { id: "tenants_licenses", label: "Tenants & Licenses" },
        { id: "global_settings", label: "Global Settings (New Campaigns)" },
        { id: "internal_access", label: "Global Staff & Access Control" },
        { id: "user_config", label: "Tenant User Configuration" },
        { id: "activity_tracker", label: "Activity Tracker" },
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
      if (canApprovePayments || normalizedRole === "billing") {
        tabs.push({ id: "payment", label: "Payment (All Tenants)" });
      }
      tabs.push({ id: "activity_tracker", label: "Activity Tracker" });
      tabs.push({ id: "kyc", label: "KYC" });
      return tabs;
    }

    return [
      { id: "user_config", label: "User Configuration" },
      { id: "activity_tracker", label: "Activity Tracker" },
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
    normalizedRole,
  ]);

  const [activeSubTab, setActiveSubTab] = useState(
    initialSubTab && visibleSubTabs.some((t) => t.id === initialSubTab)
      ? initialSubTab
      : isSuperAdmin
      ? "global_settings"
      : visibleSubTabs[0]?.id || "user_config"
  );
  const [kycStatusFilter, setKycStatusFilter] = useState("all");
  const [pendingPaymentCount, setPendingPaymentCount] = useState(0);

  const [kycRecord, setKycRecord] = useState(null);
  const [kycSubmissions, setKycSubmissions] = useState([]);
  const [kycLoading, setKycLoading] = useState(false);

  const effectiveTenantId = useMemo(() => {
    if (isAuditViewer) {
      return selectedTenantScope || profile?.tenant_id || "";
    }
    return profile?.tenant_id || selectedTenantScope || "";
  }, [isAuditViewer, selectedTenantScope, profile?.tenant_id]);

  const activeTenantObj = useMemo(() => {
    if (!effectiveTenantId) return null;
    return (
      (tenants || []).find(
        (t) => String(t.id) === String(effectiveTenantId)
      ) || null
    );
  }, [tenants, effectiveTenantId]);

  const [tenantTimeoutMins, setTenantTimeoutMins] = useState(15);
  const [selectedUserIdForTimeout, setSelectedUserIdForTimeout] = useState("");
  const [selectedUserTimeoutVal, setSelectedUserTimeoutVal] =
    useState("default");
  const [savingTimeout, setSavingTimeout] = useState(false);

  const [activityLogs, setActivityLogs] = useState([]);
  const [activityCategory, setActivityCategory] = useState("all");
  const istYmdOf = (offsetDays = 0) =>
    new Date(Date.now() + 330 * 60000 - offsetDays * 86400000)
      .toISOString()
      .slice(0, 10);
  const activityToday = istYmdOf(0);
  const activityOldest = istYmdOf(7); // max 7 days back
  const [activityDate, setActivityDate] = useState(istYmdOf(0));
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState("");
  const [inactivityStats, setInactivityStats] = useState({
    total_forced_logouts: 0,
    unique_users_logged_out: 0,
  });

  useEffect(() => {
    const initialMins = Number(
      activeTenantObj?.inactivity_timeout_minutes ||
        profile?.inactivity_timeout_minutes ||
        15
    );
    if (TIMEOUT_OPTIONS.includes(initialMins)) {
      setTenantTimeoutMins(initialMins);
    }
  }, [
    activeTenantObj?.inactivity_timeout_minutes,
    profile?.inactivity_timeout_minutes,
  ]);

  const tenantScopedUsers = useMemo(
    () =>
      (teamUsers || []).filter(
        (u) => !GLOBAL_STAFF_ROLES.has(u.role) && u.role !== "super_admin"
      ),
    [teamUsers]
  );

  useEffect(() => {
    if (!selectedUserIdForTimeout && tenantScopedUsers[0]?.id) {
      const firstId = String(tenantScopedUsers[0].id);
      setSelectedUserIdForTimeout(firstId);
      const override = tenantScopedUsers[0]?.inactivity_timeout_minutes;
      setSelectedUserTimeoutVal(override ? String(override) : "default");
    }
  }, [selectedUserIdForTimeout, tenantScopedUsers]);

  const kycTenantId = !isGlobalStaff
    ? profile?.tenant_id || selectedTenantScope || ""
    : "";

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

  const loadKyc = useCallback(async () => {
    if (!session?.access_token || !isAdmin) return;
    setKycLoading(true);
    try {
      const params = new URLSearchParams();
      if (isAuditViewer) {
        params.set("scope", "global");
      }
      if (kycTenantId) {
        params.set("tenant_id", kycTenantId);
      }
      const qs = params.toString() ? `?${params.toString()}` : "";
      const res = await safeJsonFetch(`/api/kyc${qs}`, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (res.ok) {
        const record = res.data?.kyc || null;
        setKycRecord(record);
        setKycSubmissions(
          Array.isArray(res.data?.kyc_list)
            ? res.data.kyc_list
            : Array.isArray(res.data?.submissions)
            ? res.data.submissions
            : record
            ? [record]
            : []
        );
      }
    } finally {
      setKycLoading(false);
    }
  }, [session?.access_token, isAdmin, isAuditViewer, kycTenantId]);

  const loadBillingAlerts = useCallback(async () => {
    if (!session?.access_token || !isAuditViewer) return;
    const res = await safeJsonFetch("/api/transactions?scope=global", {
      cache: "no-store",
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    if (res.ok && Array.isArray(res.data?.transactions)) {
      const count = res.data.transactions.filter(
        (t) => String(t?.status || "").toLowerCase() === "pending"
      ).length;
      setPendingPaymentCount(count);
    }
  }, [session?.access_token, isAuditViewer]);

  const loadActivityLogs = useCallback(async () => {
    if (!session?.access_token || !isAdmin) return;
    setActivityLoading(true);
    setActivityError("");
    try {
      const params = new URLSearchParams();
      params.set("category", activityCategory || "all");
      params.set("limit", "150");
      params.set(
        "date",
        activityDate && activityDate >= activityOldest && activityDate <= activityToday
          ? activityDate
          : activityToday
      );
      if (effectiveTenantId) {
        params.set("tenant_id", String(effectiveTenantId));
      }
      params.set("t", String(Date.now()));

      const res = await safeJsonFetch(`/api/activity-logs?${params.toString()}`, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (!res.ok) {
        setActivityError(
          res.data?.error || `Failed to load activity logs (${res.status}).`
        );
        return;
      }

      const rawLogs = Array.isArray(res.data?.logs) ? res.data.logs : [];
      const filteredLogs =
        activityCategory && activityCategory !== "all"
          ? rawLogs.filter(
              (item) =>
                String(item?.category || "")
                  .trim()
                  .toLowerCase() === String(activityCategory).toLowerCase()
            )
          : rawLogs;

      setActivityLogs(filteredLogs);
      if (res.data?.inactivity_stats) {
        setInactivityStats(res.data.inactivity_stats);
      }
    } catch (err) {
      setActivityError(err?.message || "Failed to load activity logs.");
    } finally {
      setActivityLoading(false);
    }
  }, [session?.access_token, isAdmin, activityCategory, activityDate, effectiveTenantId]);

  useEffect(() => {
    if (!session?.access_token || !isAdmin) return;
    if (activeSubTab === "kyc" || isAuditViewer) {
      loadKyc();
    }
    if (isAuditViewer) {
      loadBillingAlerts();
    }
    if (
      activeSubTab === "activity_tracker" ||
      activeSubTab === "user_config"
    ) {
      loadActivityLogs();
    }
  }, [
    session?.access_token,
    isAdmin,
    activeSubTab,
    isAuditViewer,
    loadKyc,
    loadBillingAlerts,
    loadActivityLogs,
  ]);

  async function handleSaveTenantTimeout() {
    if (!session?.access_token || savingTimeout) return;
    setSavingTimeout(true);
    try {
      const res = await safeJsonFetch("/api/settings/inactivity", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          scope: "tenant",
          tenant_id: effectiveTenantId,
          inactivity_timeout_minutes: Number(tenantTimeoutMins),
        }),
      });
      if (!res.ok) {
        onNotify?.(
          res.data?.error || "Failed to save default inactivity timeout."
        );
        return;
      }
      onNotify?.(
        `Default inactivity auto-logout set to ${tenantTimeoutMins} minutes.`
      );
      await Promise.all([onReload?.(), loadActivityLogs()]);
    } finally {
      setSavingTimeout(false);
    }
  }

  async function handleSaveUserTimeout() {
    if (!session?.access_token || !selectedUserIdForTimeout || savingTimeout)
      return;
    setSavingTimeout(true);
    try {
      const res = await safeJsonFetch("/api/settings/inactivity", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          scope: "user",
          user_id: selectedUserIdForTimeout,
          inactivity_timeout_minutes:
            selectedUserTimeoutVal === "default"
              ? null
              : Number(selectedUserTimeoutVal),
        }),
      });
      if (!res.ok) {
        onNotify?.(
          res.data?.error || "Failed to save user inactivity timeout."
        );
        return;
      }
      onNotify?.(
        selectedUserTimeoutVal === "default"
          ? "User reset to Tenant Default inactivity timeout."
          : `User inactivity timeout set to ${selectedUserTimeoutVal} minutes.`
      );
      await Promise.all([onReload?.(), loadActivityLogs()]);
    } finally {
      setSavingTimeout(false);
    }
  }

  const pendingKycCount = useMemo(() => {
    return (kycSubmissions || []).filter((item) =>
      ["pending", "submitted"].includes(
        String(item?.status || "").toLowerCase()
      )
    ).length;
  }, [kycSubmissions]);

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
      {isAuditViewer && (pendingPaymentCount > 0 || pendingKycCount > 0) && (
        <div
          style={{
            padding: "12px 16px",
            borderRadius: 10,
            background: "#fffbeb",
            border: "1.5px solid #f59e0b",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            fontSize: 13,
          }}
        >
          <div
            style={{
              display: "flex",
              gap: 14,
              flexWrap: "wrap",
              alignItems: "center",
              color: "#92400e",
              fontWeight: 700,
            }}
          >
            {pendingPaymentCount > 0 && (
              <span>
                Payment Pending Alert: {pendingPaymentCount} payment request(s)
                awaiting verification.
              </span>
            )}
            {pendingKycCount > 0 && (
              <span>
                KYC Pending Alert: {pendingKycCount} KYC submission(s) awaiting
                approval.
              </span>
            )}
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {pendingPaymentCount > 0 &&
              visibleSubTabs.some((t) => t.id === "payment") && (
                <button
                  type="button"
                  onClick={() => setActiveSubTab("payment")}
                  style={{
                    padding: "5px 11px",
                    borderRadius: 6,
                    border: "1px solid #d97706",
                    background: "#ffffff",
                    color: "#92400e",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Review Payments ({pendingPaymentCount})
                </button>
              )}
            {pendingKycCount > 0 &&
              visibleSubTabs.some((t) => t.id === "kyc") && (
                <button
                  type="button"
                  onClick={() => {
                    setKycStatusFilter("pending");
                    setActiveSubTab("kyc");
                  }}
                  style={{
                    padding: "5px 11px",
                    borderRadius: 6,
                    border: "1px solid #d97706",
                    background: "#ffffff",
                    color: "#92400e",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Review KYC ({pendingKycCount})
                </button>
              )}
          </div>
        </div>
      )}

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
                ? "Super Admin — Tenants & Licenses, Global Settings (New Campaigns), Global Staff & Access Control, Tenant User Configuration, Activity Tracker, License History, Payment, and KYC."
                : isGlobalStaff
                ? `Global ${
                    normalizedRole === "noc"
                      ? "NOC (Support Team)"
                      : normalizedRole.toUpperCase()
                  } — All-tenant global scope with configured page & capability access.`
                : "Tenant Admin — User Configuration, Activity Tracker, License History, Payment, and KYC."}
            </p>
          </div>

          {!isGlobalStaff && (
            <div
              style={{
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                fontSize: 12,
              }}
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
              <span
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  color: "#991b1b",
                  fontWeight: 700,
                }}
              >
                Forced Idle Logouts: {inactivityStats.total_forced_logouts ?? 0}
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

      {activeSubTab === "global_settings" && isSuperAdmin && (
        <GlobalCampaignDefaultsTab
          session={session}
          profile={profile}
          isSuperAdmin={isSuperAdmin}
          isActive={activeSubTab === "global_settings"}
          onNotify={onNotify}
        />
      )}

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

      {activeSubTab === "user_config" && (
        <>
          {canManageInactivity && (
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
                  gap: 8,
                }}
              >
                <div>
                  <h3 style={{ margin: 0, fontSize: 15, color: "#0f172a" }}>
                    ⏳ Inactivity Auto-Logout Settings (All Roles)
                  </h3>
                  <p
                    style={{
                      margin: "2px 0 0",
                      fontSize: 12,
                      color: "#64748b",
                    }}
                  >
                    Logs out inactive users (Agent, TL, Supervisor, Admin) after
                    the configured idle time. Reports Large Screen Keep-Alive
                    pauses timeout for Supervisor, TL &amp; Admin.
                  </p>
                </div>
                <span
                  style={{
                    padding: "4px 10px",
                    borderRadius: 999,
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    color: "#991b1b",
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  Forced Inactivity Logouts:{" "}
                  {inactivityStats.total_forced_logouts} (
                  {inactivityStats.unique_users_logged_out} users)
                </span>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                  gap: 14,
                }}
              >
                <div
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: "1px solid #e2e8f0",
                    background: "#f8fafc",
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <strong style={{ fontSize: 13 }}>
                    1. Default Inactivity Timeout (Admin Level)
                  </strong>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <select
                      value={tenantTimeoutMins}
                      onChange={(e) =>
                        setTenantTimeoutMins(Number(e.target.value))
                      }
                      style={{
                        padding: "7px 10px",
                        borderRadius: 7,
                        border: "1px solid #cbd5e1",
                        background: "#ffffff",
                        fontSize: 13,
                        flex: 1,
                      }}
                    >
                      {TIMEOUT_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          {m} Minutes
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={savingTimeout}
                      onClick={handleSaveTenantTimeout}
                      style={{
                        padding: "7px 14px",
                        borderRadius: 7,
                        border: "1px solid #1d4ed8",
                        background: "#1d4ed8",
                        color: "#ffffff",
                        fontWeight: 700,
                        fontSize: 12.5,
                        cursor: savingTimeout ? "not-allowed" : "pointer",
                      }}
                    >
                      {savingTimeout ? "Saving..." : "Save Default"}
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: "1px solid #e2e8f0",
                    background: "#f8fafc",
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <strong style={{ fontSize: 13 }}>
                    2. Individual User Override (Optional)
                  </strong>
                  <div
                    style={{
                      display: "flex",
                      gap: 8,
                      flexWrap: "wrap",
                      alignItems: "center",
                    }}
                  >
                    <select
                      value={selectedUserIdForTimeout}
                      onChange={(e) => {
                        const uid = e.target.value;
                        setSelectedUserIdForTimeout(uid);
                        const found = tenantScopedUsers.find(
                          (u) => String(u.id) === String(uid)
                        );
                        setSelectedUserTimeoutVal(
                          found?.inactivity_timeout_minutes
                            ? String(found.inactivity_timeout_minutes)
                            : "default"
                        );
                      }}
                      style={{
                        padding: "7px 10px",
                        borderRadius: 7,
                        border: "1px solid #cbd5e1",
                        background: "#ffffff",
                        fontSize: 12.5,
                        flex: 1,
                        minWidth: 150,
                      }}
                    >
                      {tenantScopedUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name || u.email} ({u.role})
                        </option>
                      ))}
                    </select>

                    <select
                      value={selectedUserTimeoutVal}
                      onChange={(e) => setSelectedUserTimeoutVal(e.target.value)}
                      style={{
                        padding: "7px 10px",
                        borderRadius: 7,
                        border: "1px solid #cbd5e1",
                        background: "#ffffff",
                        fontSize: 12.5,
                      }}
                    >
                      <option value="default">
                        Tenant Default ({tenantTimeoutMins}m)
                      </option>
                      {TIMEOUT_OPTIONS.map((m) => (
                        <option key={m} value={String(m)}>
                          {m} Minutes
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={savingTimeout || !selectedUserIdForTimeout}
                      onClick={handleSaveUserTimeout}
                      style={{
                        padding: "7px 12px",
                        borderRadius: 7,
                        border: "1px solid #0f766e",
                        background: "#0d9488",
                        color: "#ffffff",
                        fontWeight: 700,
                        fontSize: 12.5,
                        cursor: savingTimeout ? "not-allowed" : "pointer",
                      }}
                    >
                      Apply
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          <TeamLicensesSection
            session={session}
            profile={profile}
            selectedTenantScope={selectedTenantScope}
            teamUsers={tenantScopedUsers}
            licenseSummary={licenseSummary}
            licenseHistory={licenseHistory}
            onReload={onReload}
            onNotify={onNotify}
          />
        </>
      )}

      {activeSubTab === "activity_tracker" && (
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
              gap: 10,
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: 16, color: "#0f172a" }}>
                📋 Admin Activity Tracker
              </h3>
              <p
                style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}
              >
                Tracks campaign creation/archive/deletion, lead uploads/deletes,
                disposition changes, timeout settings, and forced inactivity
                logouts.
              </p>
            </div>

            <div
              style={{
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                <button
                  type="button"
                  onClick={() => setActivityDate(activityToday)}
                  style={{ padding: "6px 9px", borderRadius: 7, border: "1px solid #cbd5e1", background: activityDate === activityToday ? "#1d4ed8" : "#f8fafc", color: activityDate === activityToday ? "#fff" : "#0f172a", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setActivityDate(istYmdOf(1))}
                  style={{ padding: "6px 9px", borderRadius: 7, border: "1px solid #cbd5e1", background: activityDate === istYmdOf(1) ? "#1d4ed8" : "#f8fafc", color: activityDate === istYmdOf(1) ? "#fff" : "#0f172a", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                >
                  Yesterday
                </button>
                <input
                  type="date"
                  value={activityDate}
                  min={activityOldest}
                  max={activityToday}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!v) return;
                    setActivityDate(v > activityToday ? activityToday : v < activityOldest ? activityOldest : v);
                  }}
                  title="Pick any day within the last 7 days"
                  style={{ padding: "5px 8px", borderRadius: 7, border: "1px solid #cbd5e1", background: "#fff", fontSize: 12.5 }}
                />
              </div>
              <select
                value={activityCategory}
                onChange={(e) => setActivityCategory(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 12.5,
                }}
              >
                <option value="all">All Categories</option>
                <option value="campaign">Campaigns</option>
                <option value="leads">Lead Uploads / Deletes</option>
                <option value="disposition">Dispositions</option>
                <option value="session">Logouts / Kick-outs</option>
                <option value="settings">Timeout Settings</option>
              </select>

              <button
                type="button"
                onClick={loadActivityLogs}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  color: "#0f172a",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Refresh Logs
              </button>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
              gap: 10,
            }}
          >
            <div
              style={{
                padding: 12,
                borderRadius: 9,
                border: "1px solid #fecaca",
                background: "#fef2f2",
              }}
            >
              <div style={{ fontSize: 12, color: "#991b1b", fontWeight: 600 }}>
                Forced Logouts (Idle + Kick-outs)
              </div>
              <strong style={{ fontSize: 20, color: "#7f1d1d" }}>
                {inactivityStats.total_forced_logouts}
              </strong>
            </div>

            <div
              style={{
                padding: 12,
                borderRadius: 9,
                border: "1px solid #fed7aa",
                background: "#fff7ed",
              }}
            >
              <div style={{ fontSize: 12, color: "#9a3412", fontWeight: 600 }}>
                Distinct Users Logged Out
              </div>
              <strong style={{ fontSize: 20, color: "#7c2d12" }}>
                {inactivityStats.unique_users_logged_out}
              </strong>
            </div>

            <div
              style={{
                padding: 12,
                borderRadius: 9,
                border: "1px solid #bfdbfe",
                background: "#eff6ff",
              }}
            >
              <div style={{ fontSize: 12, color: "#1e40af", fontWeight: 600 }}>
                Tracked Activities Shown
              </div>
              <strong style={{ fontSize: 20, color: "#1e3a8a" }}>
                {activityLogs.length}
              </strong>
            </div>
          </div>

          {activityError ? (
            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "#fef2f2",
                border: "1px solid #fecaca",
                fontSize: 13,
                color: "#991b1b",
                fontWeight: 600,
              }}
            >
              {activityError}
            </div>
          ) : activityLoading ? (
            <div style={{ fontSize: 13, color: "#64748b" }}>
              Loading activity logs...
            </div>
          ) : activityLogs.length === 0 ? (
            <div
              style={{
                padding: 16,
                borderRadius: 8,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                fontSize: 13,
                color: "#64748b",
              }}
            >
              No activity logs recorded yet for the selected filter.
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: 12.5,
                }}
              >
                <thead>
                  <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                    <th
                      style={{
                        padding: "8px 10px",
                        borderBottom: "1px solid #e2e8f0",
                      }}
                    >
                      Time
                    </th>
                    <th
                      style={{
                        padding: "8px 10px",
                        borderBottom: "1px solid #e2e8f0",
                      }}
                    >
                      Who (Actor)
                    </th>
                    <th
                      style={{
                        padding: "8px 10px",
                        borderBottom: "1px solid #e2e8f0",
                      }}
                    >
                      Role
                    </th>
                    <th
                      style={{
                        padding: "8px 10px",
                        borderBottom: "1px solid #e2e8f0",
                      }}
                    >
                      Action
                    </th>
                    <th
                      style={{
                        padding: "8px 10px",
                        borderBottom: "1px solid #e2e8f0",
                      }}
                    >
                      Item / Target
                    </th>
                    <th
                      style={{
                        padding: "8px 10px",
                        borderBottom: "1px solid #e2e8f0",
                      }}
                    >
                      Details
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {activityLogs.map((log) => (
                    <tr key={log.id}>
                      <td
                        style={{
                          padding: "8px 10px",
                          borderBottom: "1px solid #f1f5f9",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {log.created_at
                          ? new Date(log.created_at).toLocaleString()
                          : "-"}
                      </td>
                      <td
                        style={{
                          padding: "8px 10px",
                          borderBottom: "1px solid #f1f5f9",
                          fontWeight: 600,
                        }}
                      >
                        {log.actor_name || log.actor_email || "-"}
                      </td>
                      <td
                        style={{
                          padding: "8px 10px",
                          borderBottom: "1px solid #f1f5f9",
                        }}
                      >
                        {log.actor_role || "-"}
                      </td>
                      <td
                        style={{
                          padding: "8px 10px",
                          borderBottom: "1px solid #f1f5f9",
                          fontWeight: 700,
                          color: "#1e3a8a",
                        }}
                      >
                        {String(log.action || "").replace(/_/g, " ")}
                      </td>
                      <td
                        style={{
                          padding: "8px 10px",
                          borderBottom: "1px solid #f1f5f9",
                        }}
                      >
                        {log.entity_name || log.entity_id || "-"}
                      </td>
                      <td
                        style={{
                          padding: "8px 10px",
                          borderBottom: "1px solid #f1f5f9",
                          color: "#475569",
                        }}
                      >
                        {formatLogDetails(log.details)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeSubTab === "license_history" && (
        <LicenseHistoryTab
          tenants={tenants}
          licenseHistory={licenseHistory}
          isAuditViewer={isAuditViewer}
          isCustomerView={isCustomerView}
        />
      )}

      {activeSubTab === "payment" && (
        <TransactionSection
          session={session}
          profile={profile}
          tenants={tenants}
          isGlobalApprovalScope={isAuditViewer}
          canApprovePayments={canApprovePayments}
          selectedTenantScope={selectedTenantScope}
          licenseSummary={licenseSummary}
          licenseHistory={licenseHistory}
          onReloadWorkspace={onReload}
          onNotify={onNotify}
        />
      )}

      {activeSubTab === "kyc" && (
        <KycVerificationTab
          session={session}
          profile={profile}
          tenants={tenants}
          selectedTenantScope={selectedTenantScope}
          isSuperAdmin={isSuperAdmin}
          isGlobalStaff={isGlobalStaff}
          isAuditViewer={isAuditViewer}
          kycRecord={kycRecord}
          kycSubmissions={kycSubmissions}
          pendingKycCount={pendingKycCount}
          kycLoading={kycLoading}
          statusFilterProp={kycStatusFilter}
          onLoadKyc={loadKyc}
          onReloadWorkspace={onReload}
          onNotify={onNotify}
        />
      )}

      {activeSubTab === "internal_access" && isSuperAdmin && (
        <GlobalStaffAccessTab
          session={session}
          isSuperAdmin={isSuperAdmin}
          teamUsers={teamUsers}
          globalStaffUsers={globalStaffUsers}
          onReload={onReload}
          onNotify={onNotify}
        />
      )}
    </section>
  );
}
