"use client";

import { useMemo, useState } from "react";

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

export function resolveTenantNameFromRecord(item, tenants = []) {
  if (item?.tenant_name) return item.tenant_name;
  const matched = (tenants || []).find(
    (t) => String(t.id) === String(item?.tenant_id)
  );
  if (matched?.name) return matched.name;
  const reasonStr = String(item?.reason || "");
  const parenMatch = reasonStr.match(/\(([^()]+)\)/);
  if (parenMatch?.[1]) return parenMatch[1];
  if (
    String(item?.tenant_id || "").toLowerCase() ===
    "1d6f9b9e-5a55-4352-a8c2-f5b51c74827e"
  ) {
    return "Simple2call";
  }
  return item?.tenant_id
    ? `Tenant (${String(item.tenant_id).slice(0, 8)})`
    : "Global / Unassigned";
}

function resolveApproverDisplay(item, { isCustomerView = false } = {}) {
  const explicitDisplay = String(item?.approved_by_display || "").trim();
  const approverName = String(
    item?.approved_by_name || item?.approved_by_email || ""
  ).trim();
  const approverUserId = String(item?.approved_by_user_id || "").trim();
  const approverRole = String(
    item?.approved_by_role || item?.approver_role || ""
  )
    .trim()
    .toLowerCase();
  const approverId = String(
    item?.approved_by_id ||
      item?.approved_by ||
      item?.changed_by_id ||
      item?.changed_by ||
      ""
  ).trim();
  const reason = String(item?.reason || "");

  const isBillingApprover =
    approverRole === "billing" ||
    approverRole === "billing_admin" ||
    /billing/i.test(explicitDisplay) ||
    /billing/i.test(reason);

  const isSuperAdminApprover =
    approverRole === "super_admin" ||
    /super\s*admin/i.test(explicitDisplay) ||
    /super\s*admin/i.test(reason);

  if (isCustomerView) {
    if (isBillingApprover) return "Approved by Billing Admin";
    if (isSuperAdminApprover) return "Approved by Super Admin";
    if (/noc|support/i.test(reason)) return "Approved by NOC (Support Team)";
    if (/trial/i.test(reason)) return "System Trial";
    return explicitDisplay || approverName || "—";
  }

  const roleTitle = isBillingApprover
    ? "Billing"
    : isSuperAdminApprover
    ? "Super Admin"
    : approverRole || (explicitDisplay ? "Admin" : "");

  const idPart = approverUserId || approverId;
  if (roleTitle && approverName && idPart) {
    return `${roleTitle} — ${approverName} (ID: ${idPart})`;
  }
  if (roleTitle && idPart) {
    return `${roleTitle} (ID: ${idPart})`;
  }
  if (explicitDisplay) {
    return idPart && !explicitDisplay.includes(idPart)
      ? `${explicitDisplay} (ID: ${idPart})`
      : explicitDisplay;
  }
  if (approverName && idPart) {
    return `${approverName} (ID: ${idPart})`;
  }
  if (idPart) return `ID: ${idPart}`;
  if (roleTitle) return roleTitle;
  if (/trial/i.test(reason)) return "System Trial";
  return "—";
}

export default function LicenseHistoryTab({
  tenants = [],
  licenseHistory = [],
  isAuditViewer,
  isCustomerView,
}) {
  const [historySearch, setHistorySearch] = useState("");
  const [historyFilter, setHistoryFilter] = useState("all");
  const [historyTenantFilter, setHistoryTenantFilter] = useState("all");

  const historyTenantOptions = useMemo(() => {
    const map = new Map();
    for (const item of Array.isArray(licenseHistory) ? licenseHistory : []) {
      const label = resolveTenantNameFromRecord(item, tenants);
      const key = String(item.tenant_id || label);
      map.set(key, label);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [licenseHistory, tenants]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return (Array.isArray(licenseHistory) ? licenseHistory : []).filter(
      (item) => {
        const status = getLicenseValidityStatus(item);
        if (historyFilter !== "all" && status.tone !== historyFilter) {
          return false;
        }
        const tenantName = resolveTenantNameFromRecord(item, tenants);
        const tenantKey = String(item.tenant_id || tenantName);
        if (
          historyTenantFilter !== "all" &&
          tenantKey !== historyTenantFilter
        ) {
          return false;
        }
        if (!q) return true;
        const approverText = resolveApproverDisplay(item, {
          isCustomerView,
        });
        const hay = [
          tenantName,
          approverText,
          item.reason,
          item.id,
          item.tenant_id,
          item.seat_count,
        ]
          .filter((v) => v !== undefined && v !== null)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      }
    );
  }, [
    licenseHistory,
    historySearch,
    historyFilter,
    historyTenantFilter,
    tenants,
    isCustomerView,
  ]);

  return (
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
            {isAuditViewer
              ? "Inspect tenant name, seat allocations, validity dates, approver details (ID, name & role), and receipt/tracking IDs."
              : "Inspect your tenant seat allocations, validity dates, approval status, and receipt/tracking IDs."}
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {isAuditViewer && historyTenantOptions.length > 0 && (
            <select
              value={historyTenantFilter}
              onChange={(e) => setHistoryTenantFilter(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                fontSize: 12,
              }}
            >
              <option value="all">All Tenants</option>
              {historyTenantOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          <input
            type="text"
            name="license_history_search"
            autoComplete="off"
            placeholder="Search tenant, approver, receipt ID..."
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              fontSize: 12,
              minWidth: 210,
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
              <th style={{ padding: "8px 10px" }}>Tenant</th>
              <th style={{ padding: "8px 10px" }}>Seats</th>
              <th style={{ padding: "8px 10px" }}>Validity Status</th>
              <th style={{ padding: "8px 10px" }}>Valid From</th>
              <th style={{ padding: "8px 10px" }}>Valid Till</th>
              <th style={{ padding: "8px 10px" }}>Remaining</th>
              <th style={{ padding: "8px 10px" }}>
                {isAuditViewer ? "Approved By (ID, Name & Role)" : "Approval"}
              </th>
              <th style={{ padding: "8px 10px" }}>License / Receipt Details</th>
            </tr>
          </thead>
          <tbody>
            {filteredHistory.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ padding: 14, color: "#64748b" }}>
                  No license history entries match your filter.
                </td>
              </tr>
            ) : (
              filteredHistory.map((item, idx) => {
                const status = getLicenseValidityStatus(item);
                const seats = Number(
                  item.seat_count ?? item.seats_added ?? 0
                );
                const tenantName = resolveTenantNameFromRecord(
                  item,
                  tenants
                );
                const approverLabel = resolveApproverDisplay(item, {
                  isCustomerView,
                });
                return (
                  <tr
                    key={item.id || idx}
                    style={{ borderBottom: "1px solid #f1f5f9" }}
                  >
                    <td style={{ padding: "8px 10px", fontWeight: 700 }}>
                      {tenantName}
                    </td>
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
                        fontWeight: 600,
                        color: "#0f172a",
                      }}
                    >
                      {approverLabel}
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
  );
}
