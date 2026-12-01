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

const APPROVER_ROLES = new Set(["super_admin", "billing", "billing_admin"]);

const PAYMENT_DESTINATIONS = {
  neft: {
    accountName: "Mr. Sachin Subhash Waghmare",
    accountNumber: "10060571752",
    ifsc: "IDFB0040112",
    swift: "IDFBINBBMUM",
    bankName: "IDFC FIRST",
    branch: "Thane Branch",
  },
  upi: {
    payeeName: "Mr. Sachin Subhash Waghmare",
    upiId: "mesachin38-1@oksbi",
    upiNumber: "+91 8452066097",
  },
};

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

function getTrackingId(tx) {
  return (
    tx?.tracking_id ||
    tx?.receipt_number ||
    tx?.metadata?.receipt_number ||
    tx?.metadata?.invoice_number ||
    tx?.gateway_order_id ||
    tx?.id ||
    ""
  );
}

function getTenantLabel(tx, tenants = []) {
  const explicit = tx?.tenant_name || tx?.metadata?.tenant_name;
  if (explicit && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(explicit)) {
    return explicit;
  }
  const matchedTenant = (tenants || []).find(
    (t) => String(t.id) === String(tx?.tenant_id)
  );
  if (matchedTenant?.name) return matchedTenant.name;

  const idStr = String(tx?.tenant_id || explicit || "").trim().toLowerCase();
  if (idStr === "1d6f9b9e-5a55-4352-a8c2-f5b51c74827e") {
    return "Simple2call";
  }
  return explicit || (idStr ? `Tenant (${idStr.slice(0, 8)})` : "Unknown Tenant");
}

export default function TransactionSection({
  session,
  profile,
  tenants = [],
  isGlobalApprovalScope = false,
  canApprovePayments: canApproveProp = null,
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
  const [panNumber, setPanNumber] = useState("");
  const [gstin, setGstin] = useState("");
  const [proofFile, setProofFile] = useState(null);
  const [uploadedProof, setUploadedProof] = useState(null);
  const [uploadingProof, setUploadingProof] = useState(false);

  const [transactions, setTransactions] = useState([]);
  const [tenantFilter, setTenantFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionId, setActionId] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [activeInvoiceTx, setActiveInvoiceTx] = useState(null);
  const [previewProofTx, setPreviewProofTx] = useState(null);

  const isSuperAdmin = profile?.role === "super_admin";
  const hasGlobalView = Boolean(
    isGlobalApprovalScope ||
      isSuperAdmin ||
      (["billing", "billing_admin"].includes(profile?.role) && !profile?.tenant_id)
  );
  const canApprove =
    typeof canApproveProp === "boolean"
      ? canApproveProp
      : APPROVER_ROLES.has(profile?.role);

  const hasZeroLicense = !hasGlobalView && Number(licenseSummary?.total_seats ?? 0) <= 0;

  useEffect(() => {
    if (hasZeroLicense && Number(usersCount) < 1) {
      setUsersCount("1");
    }
  }, [hasZeroLicense, usersCount]);

  const quote = useMemo(
    () => computeQuote(usersCount, durationMonths),
    [usersCount, durationMonths]
  );

  const tenantOptions = useMemo(() => {
    const map = new Map();
    for (const t of tenants || []) {
      if (t?.id) map.set(String(t.id), t.name || `Tenant (${String(t.id).slice(0, 8)})`);
    }
    for (const tx of transactions || []) {
      if (tx.tenant_id && !map.has(String(tx.tenant_id))) {
        map.set(String(tx.tenant_id), getTenantLabel(tx, tenants));
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [transactions, tenants]);

  const pendingTransactions = useMemo(
    () => (transactions || []).filter((t) => t.status === "pending"),
    [transactions]
  );

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (transactions || []).filter((tx) => {
      if (
        hasGlobalView &&
        tenantFilter !== "all" &&
        String(tx.tenant_id) !== tenantFilter
      ) {
        return false;
      }
      if (statusFilter !== "all" && tx.status !== statusFilter) return false;
      if (!q) return true;
      const trackingId = getTrackingId(tx);
      const haystack = [
        trackingId,
        tx.receipt_number,
        tx.metadata?.receipt_number,
        tx.metadata?.invoice_number,
        tx.gateway_order_id,
        tx.id,
        getTenantLabel(tx, tenants),
        tx.metadata?.reference_note,
        tx.gateway_payment_id,
        tx.pan_number,
        tx.gstin,
        tx.proof_name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [transactions, hasGlobalView, tenantFilter, statusFilter, searchQuery, tenants]);

  const loadTransactions = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const qs = hasGlobalView ? "?scope=global" : "";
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
  }, [session?.access_token, hasGlobalView]);

  useEffect(() => {
    loadTransactions();
  }, [loadTransactions]);

  async function handleProofFileChange(e) {
    const file = e.target.files?.[0] || null;
    setProofFile(file);
    setUploadedProof(null);
    setErrorMsg("");

    if (!file || !session?.access_token) return;

    setUploadingProof(true);
    try {
      const fd = new FormData();
      fd.append("file", file);

      const res = await fetch("/api/transactions/proof", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: fd,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errText =
          data?.error || `Proof upload failed (HTTP ${res.status}).`;
        setErrorMsg(errText);
        onNotify?.(errText);
        setProofFile(null);
        return;
      }

      setUploadedProof({
        proof_path: data.proof_path,
        proof_name: data.proof_name || file.name,
        proof_type: data.proof_type || file.type,
        proof_url: data.proof_url || "",
      });
      onNotify?.(`Uploaded proof "${data.proof_name || file.name}".`);
    } catch (err) {
      const errText = err?.message || "Proof upload failed.";
      setErrorMsg(errText);
      onNotify?.(errText);
      setProofFile(null);
    } finally {
      setUploadingProof(false);
    }
  }

  async function handleSubmitRequest(e) {
    e.preventDefault();
    if (!session?.access_token) return;
    if (uploadingProof) {
      setErrorMsg("Please wait until the payment proof finishes uploading.");
      return;
    }

    setSubmitting(true);
    setErrorMsg("");

    try {
      const targetTenantId =
        hasGlobalView && tenantFilter !== "all"
          ? tenantFilter
          : hasGlobalView && selectedTenantScope
          ? selectedTenantScope
          : "";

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
          pan_number: panNumber.trim().toUpperCase(),
          gstin: gstin.trim().toUpperCase(),
          proof_path: uploadedProof?.proof_path || "",
          proof_name: uploadedProof?.proof_name || "",
          proof_type: uploadedProof?.proof_type || "",
          proof_url: uploadedProof?.proof_url || "",
          ...(targetTenantId ? { tenant_id: targetTenantId } : {}),
        }),
      });

      if (!res.ok) {
        const msg = res.data?.error || "Failed to submit payment request.";
        setErrorMsg(msg);
        onNotify?.(msg);
        return;
      }

      const createdId = getTrackingId(res.data?.transaction);
      setReferenceNote("");
      setProofFile(null);
      setUploadedProof(null);
      onNotify?.(
        `Payment submitted (${createdId || "ID pending"} · ${quote.users} users · ${
          quote.months
        } mo · ${formatINR(
          quote.totalAmount
        )}). Seats are NOT added yet — awaiting approval.`
      );
      await loadTransactions();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApprovalAction(txId, action) {
    if (!session?.access_token || !txId) return;
    if (!canApprove) {
      setErrorMsg("You do not have payment approval access.");
      return;
    }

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
        const msg = res.data?.error || `Failed to ${action} payment.`;
        setErrorMsg(msg);
        onNotify?.(msg);
        return;
      }

      const updatedTx = res.data?.transaction;
      if (action === "approve" && updatedTx) {
        const trackingId = getTrackingId(updatedTx);
        setActiveInvoiceTx(updatedTx);
        setPreviewProofTx(null);
        onNotify?.(
          `Approved payment ${trackingId} for ${getTenantLabel(
            updatedTx,
            tenants
          )}! Added +${updatedTx.seats_added} user licenses & generated receipt.`
        );
      } else {
        onNotify?.(`Payment request ${action}ed.`);
      }

      await loadTransactions();
      await onReloadWorkspace?.();
    } finally {
      setActionId("");
    }
  }

  return (
    <section style={{ display: "grid", gap: 16 }}>
      {/* Zero License Notice for Tenant Admin */}
      {hasZeroLicense && (
        <div
          style={{
            padding: "12px 16px",
            borderRadius: 10,
            background: "#fffbeb",
            border: "1px solid #f59e0b",
            color: "#92400e",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          <span>
            You currently have <strong>0 licenses</strong> (Tenant Admin access is free). Add at least <strong>1 license</strong> below and submit payment to unlock team users and workspace tabs.
          </span>
          <button
            type="button"
            onClick={() => setUsersCount("1")}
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
            Select 1 License
          </button>
        </div>
      )}

      {/* Structured Pending Verification Panel for Super Admin & Global Billing */}
      {canApprove && pendingTransactions.length > 0 && (
        <div
          style={{
            padding: 16,
            borderRadius: 10,
            background: "#fffbeb",
            border: "2px solid #f59e0b",
            display: "grid",
            gap: 10,
          }}
        >
          <strong style={{ color: "#92400e", fontSize: 15 }}>
            🔔 Pending Payment Verification ({pendingTransactions.length} awaiting
            approval) — review tenant, receipt/tracking ID, UTR, and attachment
            before adding licenses.
          </strong>

          <div style={{ display: "grid", gap: 8 }}>
            {pendingTransactions.map((pt) => {
              const proofUrl = pt.proof_url || pt.metadata?.proof_url || "";
              const proofName = pt.proof_name || pt.metadata?.proof_name || "";
              const trackingId = getTrackingId(pt);
              return (
                <div
                  key={pt.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 10,
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "#ffffff",
                    border: "1px solid #fde68a",
                    fontSize: 13,
                  }}
                >
                  <div style={{ display: "grid", gap: 2 }}>
                    <div>
                      <strong style={{ color: "#0f172a" }}>
                        Tenant: {getTenantLabel(pt, tenants)}
                      </strong>{" "}
                      · ID: <code>{trackingId}</code> · +{pt.seats_added} users (
                      {pt.duration_days}d) ·{" "}
                      <strong>{formatINR(Number(pt.amount || 0) / 100)}</strong>
                    </div>
                    <div style={{ fontSize: 12, color: "#475569" }}>
                      Mode: <code>{pt.gateway}</code> · UTR:{" "}
                      <code>
                        {pt.metadata?.reference_note || pt.gateway_payment_id || "—"}
                      </code>{" "}
                      · Attachment:{" "}
                      {proofName ? (
                        <strong>{proofName}</strong>
                      ) : (
                        <span>No file attached</span>
                      )}
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {(proofUrl || proofName) && (
                      <button
                        type="button"
                        onClick={() => setPreviewProofTx(pt)}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 6,
                          border: "1px solid #0284c7",
                          background: "#f0f9ff",
                          color: "#0369a1",
                          fontWeight: 700,
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        View Proof
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={actionId === pt.id}
                      onClick={() => handleApprovalAction(pt.id, "approve")}
                      style={{
                        padding: "5px 10px",
                        borderRadius: 6,
                        border: "1px solid #15803d",
                        background: "#16a34a",
                        color: "#ffffff",
                        fontWeight: 700,
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      {actionId === pt.id ? "Approving..." : "Approve & Add Seats"}
                    </button>
                    <button
                      type="button"
                      disabled={actionId === pt.id}
                      onClick={() => handleApprovalAction(pt.id, "reject")}
                      style={{
                        padding: "5px 10px",
                        borderRadius: 6,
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
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* NEFT & UPI Payment Details Card (Hidden for Global Approvers) */}
      {!hasGlobalView && (
        <div
          style={{
            padding: 16,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#f8fafc",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
            gap: 14,
            fontSize: 13,
          }}
        >
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "#ffffff",
              border: "1px solid #e2e8f0",
              display: "grid",
              gap: 4,
            }}
          >
            <strong style={{ fontSize: 14, color: "#0f172a" }}>
              🏦 NEFT / Bank Transfer Details
            </strong>
            <div>
              <strong>Name:</strong> {PAYMENT_DESTINATIONS.neft.accountName}
            </div>
            <div>
              <strong>Account Number:</strong>{" "}
              <code>{PAYMENT_DESTINATIONS.neft.accountNumber}</code>
            </div>
            <div>
              <strong>IFSC:</strong> <code>{PAYMENT_DESTINATIONS.neft.ifsc}</code>
            </div>
            <div>
              <strong>SWIFT Code:</strong>{" "}
              <code>{PAYMENT_DESTINATIONS.neft.swift}</code>
            </div>
            <div>
              <strong>Bank Name:</strong> {PAYMENT_DESTINATIONS.neft.bankName}
            </div>
            <div>
              <strong>Branch:</strong> {PAYMENT_DESTINATIONS.neft.branch}
            </div>
          </div>

          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "#ffffff",
              border: "1px solid #e2e8f0",
              display: "grid",
              gap: 4,
            }}
          >
            <strong style={{ fontSize: 14, color: "#0f172a" }}>
              📱 UPI Payment Details
            </strong>
            <div>
              <strong>Payee Name:</strong> {PAYMENT_DESTINATIONS.upi.payeeName}
            </div>
            <div>
              <strong>UPI ID:</strong> <code>{PAYMENT_DESTINATIONS.upi.upiId}</code>
            </div>
            <div>
              <strong>UPI Number:</strong>{" "}
              <code>{PAYMENT_DESTINATIONS.upi.upiNumber}</code>
            </div>
            <div style={{ color: "#64748b", fontSize: 12 }}>
              After paying, enter UTR / transaction ID and upload screenshot or NEFT PDF below.
            </div>
          </div>
        </div>
      )}

      {/* License Calculator & Payment Submission Form (Hidden for Global Approvers) */}
      {!hasGlobalView && (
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
                License Calculator &amp; Payment Submission
              </h3>
              <p style={{ margin: "4px 0 0", fontSize: 12, color: "#64748b" }}>
                Licenses are NOT added automatically on submission — seats and receipt are granted only after approval.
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
                gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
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
                  <option value="bank_transfer">NEFT / Bank Transfer</option>
                  <option value="upi_manual">UPI ID / UPI Number</option>
                </select>
              </label>

              <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
                UTR / Payment Reference *
                <input
                  type="text"
                  autoComplete="off"
                  placeholder="Enter UTR or transaction ID"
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

              <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
                PAN (Optional)
                <input
                  type="text"
                  autoComplete="off"
                  placeholder="e.g. ABCDE1234F"
                  value={panNumber}
                  onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                  }}
                />
              </label>

              <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
                GSTIN (Optional)
                <input
                  type="text"
                  autoComplete="off"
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

              <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
                Payment Screenshot or NEFT PDF
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={handleProofFileChange}
                  style={{
                    padding: "6px 8px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    fontSize: 12,
                  }}
                />
                {uploadingProof && (
                  <span style={{ fontSize: 11, color: "#1d4ed8" }}>
                    Uploading proof...
                  </span>
                )}
                {uploadedProof && (
                  <span style={{ fontSize: 11, color: "#15803d" }}>
                    Uploaded: {uploadedProof.proof_name}
                  </span>
                )}
                {!uploadingProof && !uploadedProof && proofFile && (
                  <span style={{ fontSize: 11, color: "#b91c1c" }}>
                    Upload failed for {proofFile.name} — see error below.
                  </span>
                )}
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
                disabled={submitting || uploadingProof}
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
                {submitting ? "Submitting..." : "Submit Payment for Approval"}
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
              <strong>GST Disclaimer:</strong> GST is additional on this pricing. Currently we are not collecting GST, so a GST invoice is not provided yet (only a standard receipt/invoice is generated once approved). Once GST billing starts, an additional <strong>18% GST</strong> will apply and a GST invoice will be issued.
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
      )}

      {/* Structured Transactions Queue */}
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
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <h4 style={{ margin: 0, fontSize: 15 }}>
            Transactions &amp; Verification Queue ({filteredTransactions.length})
          </h4>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {hasGlobalView && tenantOptions.length > 0 && (
              <select
                value={tenantFilter}
                onChange={(e) => setTenantFilter(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                }}
              >
                <option value="all">All Tenants ({tenantOptions.length})</option>
                {tenantOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
            <input
              type="text"
              autoComplete="off"
              placeholder="Search receipt ID, tenant, UTR..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                fontSize: 12,
                minWidth: 210,
              }}
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                fontSize: 12,
              }}
            >
              <option value="all">All Statuses ({transactions.length})</option>
              <option value="pending">Pending Approval ({pendingTransactions.length})</option>
              <option value="paid">Approved / Paid</option>
              <option value="rejected">Rejected</option>
            </select>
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
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table
            style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
          >
            <thead>
              <tr style={{ borderBottom: "1px solid #e2e8f0", textAlign: "left" }}>
                <th style={{ padding: "8px 10px" }}>Tenant</th>
                <th style={{ padding: "8px 10px" }}>Tracking / Receipt ID</th>
                <th style={{ padding: "8px 10px" }}>Users / Duration</th>
                <th style={{ padding: "8px 10px" }}>Amount</th>
                <th style={{ padding: "8px 10px" }}>Mode / UTR</th>
                <th style={{ padding: "8px 10px" }}>PAN / GSTIN</th>
                <th style={{ padding: "8px 10px" }}>Attachment</th>
                <th style={{ padding: "8px 10px" }}>Status</th>
                <th style={{ padding: "8px 10px" }}>Action / Receipt</th>
              </tr>
            </thead>
            <tbody>
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: 14, color: "#64748b" }}>
                    No matching license transactions found.
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((tx) => {
                  const amountRupees = Number(tx.amount || 0) / 100;
                  const isPending = tx.status === "pending";
                  const isPaid = tx.status === "paid";
                  const proofUrl = tx.proof_url || tx.metadata?.proof_url || "";
                  const proofName = tx.proof_name || tx.metadata?.proof_name || "";
                  const txPan = tx.pan_number || tx.metadata?.pan_number || "";
                  const txGstin = tx.gstin || tx.metadata?.gstin || "";
                  const trackingId = getTrackingId(tx);

                  return (
                    <tr key={tx.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "8px 10px", fontWeight: 600 }}>
                        {getTenantLabel(tx, tenants)}
                      </td>
                      <td style={{ padding: "8px 10px", fontFamily: "monospace", fontSize: 12 }}>
                        {trackingId}
                      </td>
                      <td style={{ padding: "8px 10px" }}>
                        +{tx.seats_added} users · {tx.duration_days}d
                      </td>
                      <td style={{ padding: "8px 10px", fontWeight: 600 }}>
                        {formatINR(amountRupees)}
                      </td>
                      <td style={{ padding: "8px 10px", fontSize: 12, color: "#475569" }}>
                        <div>{tx.gateway}</div>
                        <div>
                          UTR:{" "}
                          <code>
                            {tx.metadata?.reference_note || tx.gateway_payment_id || "—"}
                          </code>
                        </div>
                      </td>
                      <td style={{ padding: "8px 10px", fontSize: 12, color: "#475569" }}>
                        {txPan || txGstin ? (
                          <div>
                            {txPan && <div>PAN: {txPan}</div>}
                            {txGstin && <div>GST: {txGstin}</div>}
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td style={{ padding: "8px 10px", fontSize: 12 }}>
                        {proofUrl || proofName ? (
                          <div style={{ display: "grid", gap: 4 }}>
                            <span
                              style={{
                                maxWidth: 160,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                color: "#0f172a",
                                fontWeight: 600,
                              }}
                              title={proofName || "Attached Proof"}
                            >
                              {proofName || "Attached Proof"}
                            </span>
                            {proofUrl ? (
                              <button
                                type="button"
                                onClick={() => setPreviewProofTx(tx)}
                                style={{
                                  padding: "3px 8px",
                                  borderRadius: 5,
                                  border: "1px solid #0284c7",
                                  background: "#f0f9ff",
                                  color: "#0369a1",
                                  fontSize: 11,
                                  fontWeight: 700,
                                  cursor: "pointer",
                                  width: "fit-content",
                                }}
                              >
                                View Proof
                              </button>
                            ) : (
                              <span style={{ fontSize: 11, color: "#64748b" }}>
                                Stored
                              </span>
                            )}
                          </div>
                        ) : (
                          <span style={{ color: "#94a3b8" }}>No file</span>
                        )}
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
                          {isPending ? "pending approval" : tx.status}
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
                                {actionId === tx.id ? "Approving..." : "Approve"}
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
                          {isPending && !canApprove && (
                            <span style={{ fontSize: 12, color: "#854d0e" }}>
                              Waiting for Approval
                            </span>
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
                              View Receipt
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

      {/* Proof Preview Modal / Card (Image or PDF) */}
      {previewProofTx && (
        <div
          style={{
            padding: 18,
            border: "2px solid #0284c7",
            borderRadius: 10,
            background: "#f8fafc",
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
              gap: 8,
            }}
          >
            <div>
              <h4 style={{ margin: 0, fontSize: 15 }}>
                Payment Proof —{" "}
                {previewProofTx.proof_name ||
                  previewProofTx.metadata?.proof_name ||
                  "Attachment"}
              </h4>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "#475569" }}>
                Tenant: <strong>{getTenantLabel(previewProofTx, tenants)}</strong> · ID:{" "}
                <code>{getTrackingId(previewProofTx)}</code> · UTR:{" "}
                {previewProofTx.metadata?.reference_note || "—"}
              </p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {(previewProofTx.proof_url || previewProofTx.metadata?.proof_url) && (
                <a
                  href={previewProofTx.proof_url || previewProofTx.metadata?.proof_url}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    padding: "6px 12px",
                    borderRadius: 6,
                    border: "1px solid #0284c7",
                    background: "#ffffff",
                    color: "#0369a1",
                    fontWeight: 700,
                    fontSize: 12,
                    textDecoration: "none",
                  }}
                >
                  Open in New Tab
                </a>
              )}
              <button
                type="button"
                onClick={() => setPreviewProofTx(null)}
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

          {!(previewProofTx.proof_url || previewProofTx.metadata?.proof_url) ? (
            <div style={{ padding: 16, fontSize: 13, color: "#64748b" }}>
              Attachment file URL is unavailable or no file was stored for this request.
            </div>
          ) : String(
              previewProofTx.proof_type || previewProofTx.metadata?.proof_type || ""
            ).includes("pdf") ? (
            <iframe
              src={previewProofTx.proof_url || previewProofTx.metadata?.proof_url}
              title="Payment Proof PDF"
              style={{
                width: "100%",
                height: 460,
                border: "1px solid #cbd5e1",
                borderRadius: 8,
                background: "#ffffff",
              }}
            />
          ) : (
            <img
              src={previewProofTx.proof_url || previewProofTx.metadata?.proof_url}
              alt="Payment Proof Screenshot"
              style={{
                maxWidth: "100%",
                maxHeight: 460,
                objectFit: "contain",
                border: "1px solid #cbd5e1",
                borderRadius: 8,
                background: "#ffffff",
              }}
            />
          )}
        </div>
      )}

      {/* Approved Payment Receipt / Invoice Card */}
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
                Payment Receipt — {getTrackingId(activeInvoiceTx)}
              </h4>
              <p style={{ margin: "2px 0 0", fontSize: 12, color: "#475569" }}>
                Tenant: <strong>{getTenantLabel(activeInvoiceTx, tenants)}</strong> · Standard Non-GST Receipt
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
              <strong>Tenant:</strong> {getTenantLabel(activeInvoiceTx, tenants)}
            </div>
            <div>
              <strong>Tracking / Receipt ID:</strong> <code>{getTrackingId(activeInvoiceTx)}</code>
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
              <strong>PAN:</strong>{" "}
              {activeInvoiceTx.pan_number ||
                activeInvoiceTx.metadata?.pan_number ||
                "—"}
            </div>
            <div>
              <strong>GSTIN:</strong>{" "}
              {activeInvoiceTx.gstin || activeInvoiceTx.metadata?.gstin || "—"}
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
