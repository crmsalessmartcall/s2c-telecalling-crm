"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

const DURATION_OPTIONS = [
  { months: 1, label: "1 Month" },
  { months: 3, label: "3 Months" },
  { months: 6, label: "6 Months" },
  { months: 12, label: "12 Months" },
];

const PRICING_SLABS = [
  { minUsers: 1, maxUsers: 9, label: "1–9 Users", rates: { 1: 1000, 3: 900, 6: 800, 12: 700 } },
  { minUsers: 10, maxUsers: 49, label: "10–49 Users", rates: { 1: 950, 3: 850, 6: 750, 12: 650 } },
  { minUsers: 50, maxUsers: 99, label: "50–99 Users", rates: { 1: 900, 3: 800, 6: 700, 12: 600 } },
  { minUsers: 100, maxUsers: Infinity, label: "100+ Users", rates: { 1: 800, 3: 750, 6: 650, 12: 550 } },
];

const APPROVER_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "billing",
  "billing_admin",
]);

function computeQuote(usersInput, monthsInput) {
  const users = Math.max(1, Math.floor(Number(usersInput) || 1));
  const months = Math.max(1, Math.floor(Number(monthsInput) || 1));
  const slab =
    PRICING_SLABS.find((s) => users >= s.minUsers && users <= s.maxUsers) ||
    PRICING_SLABS[PRICING_SLABS.length - 1];

  const ratePerMonth =
    slab.rates[months] ??
    (() => {
      const tiers = [1, 3, 6, 12];
      const lower = [...tiers].reverse().find((m) => m <= months) || 1;
      const upper = tiers.find((m) => m >= months) || 12;
      if (lower === upper) return slab.rates[lower];
      const ratio = (months - lower) / (upper - lower);
      return Math.round(
        slab.rates[lower] + (slab.rates[upper] - slab.rates[lower]) * ratio
      );
    })();

  const perUserTotal = ratePerMonth * months;
  const totalAmount = perUserTotal * users;

  return {
    users,
    months,
    durationDays: months * 30,
    slabLabel: slab.label,
    ratePerMonth,
    perUserTotal,
    totalAmount,
  };
}

function formatINR(amount = 0) {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    }).format(Number(amount || 0));
  } catch {
    return `₹${Number(amount || 0).toLocaleString("en-IN")}`;
  }
}

export default function TransactionSection({
  session,
  profile,
  selectedTenantScope = "",
  licenseSummary = { total_seats: 0, used_seats: 0, available_seats: 0 },
  licenseHistory = [],
  onReloadWorkspace,
  onNotify,
}) {
  const [usersCount, setUsersCount] = useState("1");
  const [durationMonths, setDurationMonths] = useState(1);
  const [paymentMethod, setPaymentMethod] = useState("bank_transfer");
  const [referenceNote, setReferenceNote] = useState("");

  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionId, setActionId] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [activeInvoiceTx, setActiveInvoiceTx] = useState(null);

  const canApprove = APPROVER_ROLES.has(profile?.role);
  const quote = useMemo(
    () => computeQuote(usersCount, durationMonths),
    [usersCount, durationMonths]
  );

  const loadTransactions = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const params = new URLSearchParams();
      if (profile?.role === "super_admin" && selectedTenantScope) {
        params.set("tenant_id", selectedTenantScope);
      }
      const qs = params.toString() ? `?${params.toString()}` : "";
      const res = await safeJsonFetch(`/api/transactions${qs}`, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        setErrorMsg(res.data?.error || "Failed to load transactions.");
        return;
      }
      setTransactions(
        Array.isArray(res.data?.transactions) ? res.data.transactions : []
      );
    } finally {
      setLoading(false);
    }
  }, [session?.access_token, profile?.role, selectedTenantScope]);

  useEffect(() => {
    loadTransactions();
  }, [loadTransactions]);

  async function handleSubmitRequest(e) {
    e.preventDefault();
    if (!session?.access_token) return;
    setSubmitting(true);
    setErrorMsg("");

    try {
      const res = await safeJsonFetch("/api/transactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          seats_added: quote.users,
          months: quote.months,
          duration_days: quote.durationDays,
          amount_rupees: quote.totalAmount,
          currency: "INR",
          payment_method: paymentMethod,
          reference_note: referenceNote.trim(),
          ...(profile?.role === "super_admin" && selectedTenantScope
            ? { tenant_id: selectedTenantScope }
            : {}),
        }),
      });

      if (!res.ok) {
        const msg = res.data?.error || "Failed to submit license request.";
        setErrorMsg(msg);
        onNotify?.(msg);
        return;
      }

      setReferenceNote("");
      onNotify?.(
        `License request (${quote.users} users · ${quote.months} mo · ${formatINR(
          quote.totalAmount
        )}) submitted for Tenant Admin approval.`
      );
      await loadTransactions();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApprovalAction(txId, action) {
    if (!session?.access_token || !txId) return;
    setActionId(txId);
    setErrorMsg("");

    try {
      const res = await safeJsonFetch("/api/transactions", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          transaction_id: txId,
          action,
        }),
      });

      if (!res.ok) {
        const msg = res.data?.error || `Failed to ${action} transaction.`;
        setErrorMsg(msg);
        onNotify?.(msg);
        return;
      }

      const updatedTx = res.data?.transaction;
      if (action === "approve" && updatedTx) {
        setActiveInvoiceTx(updatedTx);
        onNotify?.(
          `Approved payment and added +${updatedTx.seats_added} user licenses! Auto-invoice ready.`
        );
      } else {
        onNotify?.(`Transaction marked as ${action}ed.`);
      }

      await loadTransactions();
      await onReloadWorkspace?.();
    } finally {
      setActionId("");
    }
  }

  return (
    <section style={{ display: "grid", gap: 16 }}>
      <div
        style={{
          padding: 20,
          border: "1px solid #cbd5e1",
          borderRadius: 10,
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
            gap: 12,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 17 }}>
              License Calculator &amp; Payment Approval
            </h3>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "#64748b" }}>
              Enter users and duration to auto-calculate price. Licenses are added once payment is validated and approved by Tenant Admin.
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

        <form onSubmit={handleSubmitRequest} style={{ display: "grid", gap: 14 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 12,
            }}
          >
            <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
              Users (Seats)
              <input
                type="number"
                min={1}
                max={5000}
                value={usersCount}
                onChange={(e) => setUsersCount(e.target.value)}
                required
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
              Duration
              <select
                value={durationMonths}
                onChange={(e) => setDurationMonths(Number(e.target.value))}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              >
                {DURATION_OPTIONS.map((opt) => (
                  <option key={opt.months} value={opt.months}>
                    {opt.label} ({opt.months * 30} days)
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
              Payment Mode
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              >
                <option value="bank_transfer">Bank Transfer (NEFT / RTGS / IMPS)</option>
                <option value="upi_manual">Manual UPI</option>
                <option value="invoice">Offline Invoice / Cash</option>
              </select>
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
              UTR / Payment Reference *
              <input
                type="text"
                placeholder="Enter UTR or receipt #"
                value={referenceNote}
                onChange={(e) => setReferenceNote(e.target.value)}
                required
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
            </label>
          </div>

          <div
            style={{
              padding: 14,
              borderRadius: 8,
              background: "#f8fafc",
              border: "1px solid #cbd5e1",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            <div style={{ display: "grid", gap: 4, fontSize: 13 }}>
              <div>
                <strong>Slab:</strong> {quote.slabLabel} ·{" "}
                <strong>Rate:</strong> {formatINR(quote.ratePerMonth)} / user / month
                ({formatINR(quote.perUserTotal)} / user for {quote.months} mo)
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
                Calculated Amount: {formatINR(quote.totalAmount)}{" "}
                <span style={{ fontSize: 12, fontWeight: 500, color: "#475569" }}>
                  (No GST collected currently)
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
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
              {submitting ? "Submitting..." : "Submit for Approval"}
            </button>
          </div>

          <div
            style={{
              padding: "10px 12px",
              borderRadius: 7,
              background: "#fffbeb",
              border: "1px solid #fde68a",
              color: "#92400e",
              fontSize: 12,
              lineHeight: 1.45,
            }}
          >
            <strong>GST Disclaimer:</strong> GST is additional on this pricing. Currently we are not collecting GST, so a GST invoice is not provided yet (only a standard non-GST invoice is generated upon approval). Once GST billing starts, an additional <strong>18% GST</strong> will apply and a GST invoice will be issued.
          </div>
        </form>

        {errorMsg && (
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
            {errorMsg}
          </div>
        )}
      </div>

      <div
        style={{
          padding: 20,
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
          }}
        >
          <h4 style={{ margin: 0, fontSize: 15 }}>Transactions &amp; Approval Queue</h4>
          <button
            type="button"
            onClick={loadTransactions}
            disabled={loading}
            style={{
              padding: "6px 12px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table
            style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
          >
            <thead>
              <tr style={{ borderBottom: "1px solid #e2e8f0", textAlign: "left" }}>
                <th style={{ padding: "8px 10px" }}>Order ID</th>
                <th style={{ padding: "8px 10px" }}>Users / Duration</th>
                <th style={{ padding: "8px 10px" }}>Amount</th>
                <th style={{ padding: "8px 10px" }}>Mode</th>
                <th style={{ padding: "8px 10px" }}>UTR / Ref</th>
                <th style={{ padding: "8px 10px" }}>Status</th>
                <th style={{ padding: "8px 10px" }}>Action / Invoice</th>
              </tr>
            </thead>
            <tbody>
              {transactions.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: 14, color: "#64748b" }}>
                    No license transactions recorded yet.
                  </td>
                </tr>
              ) : (
                transactions.map((tx) => {
                  const amountRupees = Number(tx.amount || 0) / 100;
                  const isPending = tx.status === "pending";
                  const isPaid = tx.status === "paid";

                  return (
                    <tr key={tx.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "8px 10px", fontFamily: "monospace" }}>
                        {tx.gateway_order_id || tx.id}
                      </td>
                      <td style={{ padding: "8px 10px" }}>
                        +{tx.seats_added} users · {tx.duration_days}d
                      </td>
                      <td style={{ padding: "8px 10px", fontWeight: 600 }}>
                        {formatINR(amountRupees)}
                      </td>
                      <td style={{ padding: "8px 10px" }}>{tx.gateway}</td>
                      <td style={{ padding: "8px 10px", color: "#475569" }}>
                        {tx.metadata?.reference_note || tx.gateway_payment_id || "—"}
                      </td>
                      <td style={{ padding: "8px 10px" }}>
                        <span
                          style={{
                            padding: "2px 8px",
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 700,
                            background: isPaid
                              ? "#dcfce7"
                              : isPending
                              ? "#fef9c3"
                              : "#fee2e2",
                            color: isPaid
                              ? "#166534"
                              : isPending
                              ? "#854d0e"
                              : "#991b1b",
                          }}
                        >
                          {tx.status}
                        </span>
                      </td>
                      <td style={{ padding: "8px 10px" }}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {isPending && canApprove && (
                            <>
                              <button
                                type="button"
                                disabled={actionId === tx.id}
                                onClick={() => handleApprovalAction(tx.id, "approve")}
                                style={{
                                  padding: "4px 10px",
                                  borderRadius: 5,
                                  border: "1px solid #15803d",
                                  background: "#16a34a",
                                  color: "#ffffff",
                                  fontWeight: 700,
                                  fontSize: 12,
                                  cursor: "pointer",
                                }}
                              >
                                {actionId === tx.id ? "Approving..." : "Approve & Add Seats"}
                              </button>
                              <button
                                type="button"
                                disabled={actionId === tx.id}
                                onClick={() => handleApprovalAction(tx.id, "reject")}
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
                                Reject
                              </button>
                            </>
                          )}
                          {isPaid && (
                            <button
                              type="button"
                              onClick={() => setActiveInvoiceTx(tx)}
                              style={{
                                padding: "4px 10px",
                                borderRadius: 5,
                                border: "1px solid #2563eb",
                                background: "#eff6ff",
                                color: "#1d4ed8",
                                fontWeight: 700,
                                fontSize: 12,
                                cursor: "pointer",
                              }}
                            >
                              View Auto Invoice
                            </button>
                          )}
                          {!isPending && !isPaid && (
                            <span style={{ fontSize: 12, color: "#64748b" }}>—</span>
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

        {Array.isArray(licenseHistory) && licenseHistory.length > 0 && (
          <div style={{ marginTop: 8, fontSize: 12, color: "#475569" }}>
            <strong>Active License Periods:</strong> {licenseHistory.length} period(s) on file.
          </div>
        )}
      </div>

      {activeInvoiceTx && (
        <div
          style={{
            padding: 20,
            border: "2px solid #2563eb",
            borderRadius: 10,
            background: "#f8fafc",
            display: "grid",
            gap: 10,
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
              <h4 style={{ margin: 0, fontSize: 16 }}>
                Auto-Generated Invoice —{" "}
                {activeInvoiceTx.metadata?.invoice_number ||
                  activeInvoiceTx.gateway_order_id}
              </h4>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "#475569" }}>
                Standard Non-GST Invoice (GST not currently collected)
              </p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                onClick={() => window.print()}
                style={{
                  padding: "6px 12px",
                  borderRadius: 6,
                  border: "1px solid #1d4ed8",
                  background: "#2563eb",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Print / Save PDF
              </button>
              <button
                type="button"
                onClick={() => setActiveInvoiceTx(null)}
                style={{
                  padding: "6px 12px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontWeight: 600,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: 10,
              fontSize: 13,
              background: "#ffffff",
              padding: 14,
              borderRadius: 8,
              border: "1px solid #e2e8f0",
            }}
          >
            <div>
              <strong>Order / Ref ID:</strong> {activeInvoiceTx.gateway_order_id}
            </div>
            <div>
              <strong>Payment Mode:</strong> {activeInvoiceTx.gateway}
            </div>
            <div>
              <strong>UTR / Reference:</strong>{" "}
              {activeInvoiceTx.metadata?.reference_note ||
                activeInvoiceTx.gateway_payment_id ||
                "—"}
            </div>
            <div>
              <strong>Licenses Added:</strong> +{activeInvoiceTx.seats_added} users (
              {activeInvoiceTx.duration_days} days)
            </div>
            <div>
              <strong>Amount Paid:</strong>{" "}
              {formatINR(Number(activeInvoiceTx.amount || 0) / 100)}
            </div>
            <div>
              <strong>Approved At:</strong>{" "}
              {activeInvoiceTx.paid_at
                ? new Date(activeInvoiceTx.paid_at).toLocaleString()
                : "Approved"}
            </div>
          </div>

          <p style={{ margin: 0, fontSize: 12, color: "#92400e" }}>
            GST Note: GST is additional on pricing. Currently GST is not collected so no GST invoice is issued; once GST starts, 18% GST will apply with a GST invoice.
          </p>
        </div>
      )}
    </section>
  );
}
