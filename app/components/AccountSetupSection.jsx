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
  "tenant_admin",
  "admin",
  "billing",
  "billing_admin",
  "support",
  "noc",
  "provisioning",
  "platform_ops",
]);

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
  const isAuditViewer = isSuperAdmin || isGlobalStaff;
  const isCustomerView = !isAuditViewer;

  const canViewTenants = isSuperAdmin || hasPermission(profile, "manage_tenants");
  const canViewLicenses = isSuperAdmin || hasPermission(profile, "manage_licenses");
  const canApprovePayments =
    isSuperAdmin || hasPermission(profile, "approve_payments");

  const visibleSubTabs = useMemo(() => {
    if (isSuperAdmin) {
      return [
        { id: "tenants_licenses", label: "Tenants & Licenses" },
        { id: "global_settings", label: "Global Settings (New Campaigns)" },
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
  const [kycStatusFilter, setKycStatusFilter] = useState("all");
  const [pendingPaymentCount, setPendingPaymentCount] = useState(0);

  const [kycRecord, setKycRecord] = useState(null);
  const [kycSubmissions, setKycSubmissions] = useState([]);
  const [kycLoading, setKycLoading] = useState(false);

  const kycTenantId = !isGlobalStaff
    ? selectedTenantScope || profile?.tenant_id || ""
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

  useEffect(() => {
    if (activeSubTab === "kyc" || isAuditViewer) {
      loadKyc();
    }
    if (isAuditViewer) {
      loadBillingAlerts();
    }
  }, [activeSubTab, isAuditViewer, loadKyc, loadBillingAlerts]);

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
                ? "Super Admin — Tenants & Licenses, Global Settings (New Campaigns), Global Staff & Access Control, Tenant User Configuration, License History, Payment, and KYC."
                : isGlobalStaff
                ? `Global ${
                    profile?.role === "noc"
                      ? "NOC (Support Team)"
                      : profile?.role?.toUpperCase()
                  } — All-tenant global scope with configured page & capability access.`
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

      {activeSubTab === "global_settings" && isSuperAdmin && (
        <GlobalCampaignDefaultsTab
          session={session}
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
