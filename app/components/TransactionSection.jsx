"use client";

import { useCallback, useEffect, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

const DEFAULT_PLANS = [
  {
    code: "seat_pack_5_30d",
    label: "+5 Seats (30 Days)",
    seats_added: 5,
    duration_days: 30,
    amount: 249900,
    currency: "INR",
  },
  {
    code: "seat_pack_10_30d",
    label: "+10 Seats (30 Days)",
    seats_added: 10,
    duration_days: 30,
    amount: 449900,
    currency: "INR",
  },
  {
    code: "seat_pack_25_365d",
    label: "+25 Seats (365 Days)",
    seats_added: 25,
    duration_days: 365,
    amount: 9999900,
    currency: "INR",
  },
];

function formatAmount(amountPaise = 0, currency = "INR") {
  const value = Number(amountPaise || 0) / 100;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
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
  const [plans, setPlans] = useState(DEFAULT_PLANS);
  const [selectedPlanCode, setSelectedPlanCode] = useState(
    DEFAULT_PLANS[0].code
  );
  const [customSeats, setCustomSeats] = useState("5");
  const [customDays, setCustomDays] = useState("30");
  const [amountRupees, setAmountRupees] = useState("2499");
  const [paymentMethod, setPaymentMethod] = useState("bank_transfer");
  const [referenceNote, setReferenceNote] = useState("");
  const [markAsPaid, setMarkAsPaid] = useState(true);

  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const isCustomPack = selectedPlanCode === "custom_pack";

  const handlePlanChange = (nextCode) => {
    setSelectedPlanCode(nextCode);
    const matched = plans.find((p) => p.code === nextCode);
    if (matched) {
      setCustomSeats(String(matched.seats_added));
      setCustomDays(String(matched.duration_days));
      setAmountRupees(String(Math.round(Number(matched.amount || 0) / 100)));
    }
  };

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
      if (Array.isArray(res.data?.plans) && res.data.plans.length > 0) {
        setPlans(res.data.plans);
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

  async function handleAddManualSeats(e) {
    e.preventDefault();
    if (!session?.access_token) return;
    setSubmitting(true);
    setErrorMsg("");

    try {
      const seatsNum = Number(customSeats);
      const daysNum = Number(customDays);
      const rupeesNum = Number(amountRupees);

      const res = await safeJsonFetch("/api/transactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          plan_code: selectedPlanCode,
          seats_added: seatsNum,
          duration_days: daysNum,
          amount_rupees: Number.isFinite(rupeesNum) ? rupeesNum : 0,
          currency: "INR",
          payment_method: paymentMethod,
          reference_note: referenceNote.trim(),
          status: markAsPaid ? "paid" : "pending",
          ...(profile?.role === "super_admin" && selectedTenantScope
            ? { tenant_id: selectedTenantScope }
            : {}),
        }),
      });

      if (!res.ok) {
        const msg = res.data?.error || "Failed to add manual seat transaction.";
        setErrorMsg(msg);
        onNotify?.(msg);
        return;
      }

      setReferenceNote("");
      onNotify?.(
        markAsPaid
          ? `Added +${res.data?.transaction?.seats_added} seats manually (${res.data?.transaction?.gateway_order_id}).`
          : `Recorded pending manual transaction (${res.data?.transaction?.gateway_order_id}).`
      );
      await loadTransactions();
      await onReloadWorkspace?.();
    } finally {
      setSubmitting(false);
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
              Transactions &amp; Manual Seat Licenses
            </h3>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "#64748b" }}>
              Add or renew seat licenses manually via bank transfer, UPI, or
              invoice without needing a payment gateway.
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

        <form
          onSubmit={handleAddManualSeats}
          style={{ display: "grid", gap: 12 }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 12,
            }}
          >
            <label
              style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
            >
              License Pack
              <select
                value={selectedPlanCode}
                onChange={(e) => handlePlanChange(e.target.value)}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              >
                {plans.map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.label} — {formatAmount(plan.amount, plan.currency)}
                  </option>
                ))}
                <option value="custom_pack">Custom Seats &amp; Days</option>
              </select>
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
            >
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
                <option value="bank_transfer">
                  Bank Transfer (NEFT / RTGS / IMPS)
                </option>
                <option value="upi_manual">Manual UPI</option>
                <option value="invoice">Offline Invoice / Cash</option>
              </select>
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
            >
              Seats to Add
              <input
                type="number"
                min={1}
                max={5000}
                value={customSeats}
                disabled={!isCustomPack}
                onChange={(e) => setCustomSeats(e.target.value)}
                required
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: isCustomPack ? "#ffffff" : "#f8fafc",
                }}
              />
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
            >
              Validity (Days)
              <input
                type="number"
                min={1}
                max={3650}
                value={customDays}
                disabled={!isCustomPack}
                onChange={(e) => setCustomDays(e.target.value)}
                required
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: isCustomPack ? "#ffffff" : "#f8fafc",
                }}
              />
            </label>

            <label
              style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
            >
              Amount (INR ₹)
              <input
                type="number"
                min={0}
                step="0.01"
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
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
              UTR / Receipt Reference
              <input
                type="text"
                placeholder="Optional UTR or receipt #"
                value={referenceNote}
                onChange={(e) => setReferenceNote(e.target.value)}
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
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={markAsPaid}
                onChange={(e) => setMarkAsPaid(e.target.checked)}
              />
              Mark as Paid &amp; activate seats immediately
            </label>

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
              {submitting ? "Saving..." : "Record Manual License"}
            </button>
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
          <h4 style={{ margin: 0, fontSize: 15 }}>Transaction History</h4>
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
              <tr
                style={{ borderBottom: "1px solid #e2e8f0", textAlign: "left" }}
              >
                <th style={{ padding: "8px 10px" }}>Order ID</th>
                <th style={{ padding: "8px 10px" }}>Plan</th>
                <th style={{ padding: "8px 10px" }}>Seats / Days</th>
                <th style={{ padding: "8px 10px" }}>Amount</th>
                <th style={{ padding: "8px 10px" }}>Mode</th>
                <th style={{ padding: "8px 10px" }}>Reference</th>
                <th style={{ padding: "8px 10px" }}>Status</th>
                <th style={{ padding: "8px 10px" }}>Created</th>
              </tr>
            </thead>
            <tbody>
              {transactions.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ padding: 14, color: "#64748b" }}>
                    No transactions recorded yet.
                  </td>
                </tr>
              ) : (
                transactions.map((tx) => (
                  <tr
                    key={tx.id}
                    style={{ borderBottom: "1px solid #f1f5f9" }}
                  >
                    <td style={{ padding: "8px 10px", fontFamily: "monospace" }}>
                      {tx.gateway_order_id || tx.id}
                    </td>
                    <td style={{ padding: "8px 10px" }}>{tx.plan_code}</td>
                    <td style={{ padding: "8px 10px" }}>
                      +{tx.seats_added} seats · {tx.duration_days}d
                    </td>
                    <td style={{ padding: "8px 10px", fontWeight: 600 }}>
                      {formatAmount(tx.amount, tx.currency)}
                    </td>
                    <td style={{ padding: "8px 10px" }}>{tx.gateway}</td>
                    <td style={{ padding: "8px 10px", color: "#475569" }}>
                      {tx.metadata?.reference_note ||
                        tx.gateway_payment_id ||
                        "—"}
                    </td>
                    <td style={{ padding: "8px 10px" }}>
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background:
                            tx.status === "paid" ? "#dcfce7" : "#fef9c3",
                          color: tx.status === "paid" ? "#166534" : "#854d0e",
                        }}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td style={{ padding: "8px 10px", color: "#475569" }}>
                      {tx.created_at
                        ? new Date(tx.created_at).toLocaleString()
                        : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {Array.isArray(licenseHistory) && licenseHistory.length > 0 && (
          <div style={{ marginTop: 8, fontSize: 12, color: "#475569" }}>
            <strong>Active License Periods:</strong> {licenseHistory.length}{" "}
            period(s) on file.
          </div>
        )}
      </div>
    </section>
  );
}
