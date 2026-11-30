"use client";

import { useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { isOfficialEmail } from "@/lib/hierarchy";

export default function SignupPage() {
  const [companyName, setCompanyName] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [checkingVerify, setCheckingVerify] = useState(false);

  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [pendingEmail, setPendingEmail] = useState("");

  async function handleCreateTenant(e) {
    e.preventDefault();
    setErrorMsg("");
    setInfoMsg("");

    const emailValidation = isOfficialEmail(adminEmail);
    if (!emailValidation.valid) {
      setErrorMsg(emailValidation.reason);
      return;
    }

    setSubmitting(true);
    try {
      const res = await safeJsonFetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_name: companyName.trim(),
          admin_name: adminName.trim(),
          admin_email: adminEmail.trim().toLowerCase(),
          admin_password: adminPassword,
        }),
      });

      if (!res.ok) {
        setErrorMsg(res.data?.error || "Could not create tenant.");
        return;
      }

      const cleanEmail = adminEmail.trim().toLowerCase();
      setPendingEmail(cleanEmail);

      // Trigger Supabase's free signup verification email
      const redirectTo =
        typeof window !== "undefined" ? `${window.location.origin}/signup` : undefined;
      await supabase.auth.resend({
        type: "signup",
        email: cleanEmail,
        options: redirectTo ? { emailRedirectTo: redirectTo } : undefined,
      });

      setInfoMsg(
        `Trial workspace created (5 seats • 15 days • Trial). A free verification link was sent to ${cleanEmail}. Please verify your inbox to activate your account.`
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendVerification() {
    if (!pendingEmail) return;
    setErrorMsg("");
    setInfoMsg("");
    setResending(true);
    try {
      const redirectTo =
        typeof window !== "undefined" ? `${window.location.origin}/signup` : undefined;
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: pendingEmail,
        options: redirectTo ? { emailRedirectTo: redirectTo } : undefined,
      });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      setInfoMsg(`Verification email resent to ${pendingEmail}. Check Spam/Junk if needed.`);
    } finally {
      setResending(false);
    }
  }

  async function handleConfirmVerified() {
    if (!pendingEmail) return;
    setErrorMsg("");
    setInfoMsg("");
    setCheckingVerify(true);
    try {
      const res = await safeJsonFetch("/api/auth/verify-admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: pendingEmail }),
      });

      if (!res.ok || !res.data?.verified) {
        setErrorMsg(
          res.data?.error || "Email is not verified yet. Please click the link in your email."
        );
        return;
      }

      setInfoMsg(res.data.message || "Email verified! You can now sign in.");
    } finally {
      setCheckingVerify(false);
    }
  }

  return (
    <div
      style={{
        maxWidth: 480,
        margin: "48px auto",
        padding: 24,
        border: "1px solid #cbd5e1",
        borderRadius: 12,
        background: "#ffffff",
        fontFamily: "system-ui, -apple-system, sans-serif",
        color: "#0f172a",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 20 }}>Start 15-Day Free Trial</h2>
        <span
          style={{
            padding: "4px 10px",
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 700,
            background: "#eff6ff",
            color: "#1d4ed8",
            border: "1px solid #bfdbfe",
          }}
        >
          5 Seats • Trial • 15 Days
        </span>
      </div>

      <p style={{ margin: "8px 0 18px", fontSize: 13, color: "#475569" }}>
        Create your tenant workspace with a <strong>15-day free trial</strong> and{" "}
        <strong>5 user licenses</strong>. Tenant Admin must use an{" "}
        <strong>official work email</strong> (Gmail/free domains are not allowed).
      </p>

      {!pendingEmail ? (
        <form onSubmit={handleCreateTenant} style={{ display: "grid", gap: 12 }}>
          <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
            Company / Tenant Name
            <input
              type="text"
              placeholder="e.g. Acme Telecalling Pvt Ltd"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              required
              style={{ padding: "9px 11px", borderRadius: 7, border: "1px solid #cbd5e1" }}
            />
          </label>

          <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
            Admin Full Name
            <input
              type="text"
              placeholder="Your full name"
              value={adminName}
              onChange={(e) => setAdminName(e.target.value)}
              required
              style={{ padding: "9px 11px", borderRadius: 7, border: "1px solid #cbd5e1" }}
            />
          </label>

          <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
            Official Admin Email (Work Domain Only)
            <input
              type="email"
              placeholder="name@yourcompany.com"
              value={adminEmail}
              onChange={(e) => setAdminEmail(e.target.value)}
              required
              style={{ padding: "9px 11px", borderRadius: 7, border: "1px solid #cbd5e1" }}
            />
          </label>

          <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
            Password
            <input
              type="password"
              placeholder="Minimum 6 characters"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              minLength={6}
              required
              style={{ padding: "9px 11px", borderRadius: 7, border: "1px solid #cbd5e1" }}
            />
          </label>

          <button
            type="submit"
            disabled={submitting}
            style={{
              marginTop: 4,
              padding: "10px 14px",
              borderRadius: 7,
              border: "1px solid #1d4ed8",
              background: "#2563eb",
              color: "#ffffff",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {submitting ? "Creating Trial Workspace..." : "Create Tenant & Send Verification"}
          </button>
        </form>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "#f8fafc",
              border: "1px solid #cbd5e1",
              fontSize: 13,
            }}
          >
            Pending official email: <strong>{pendingEmail}</strong>
            <br />
            License Type: <strong>trial</strong> • Seats: <strong>5</strong> • Duration:{" "}
            <strong>15 days</strong>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              disabled={checkingVerify}
              onClick={handleConfirmVerified}
              style={{
                padding: "9px 14px",
                borderRadius: 7,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {checkingVerify ? "Checking..." : "I Have Verified My Email"}
            </button>

            <button
              type="button"
              disabled={resending}
              onClick={handleResendVerification}
              style={{
                padding: "9px 14px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {resending ? "Resending..." : "Resend Verification Email"}
            </button>
          </div>
        </div>
      )}

      {infoMsg && (
        <div
          style={{
            marginTop: 14,
            padding: 10,
            borderRadius: 7,
            background: "#f0fdf4",
            border: "1px solid #bbf7d0",
            color: "#166534",
            fontSize: 13,
          }}
        >
          {infoMsg}
        </div>
      )}

      {errorMsg && (
        <div
          style={{
            marginTop: 14,
            padding: 10,
            borderRadius: 7,
            background: "#fef2f2",
            border: "1px solid #fecaca",
            color: "#b91c1c",
            fontSize: 13,
          }}
        >
          {errorMsg}
        </div>
      )}

      <div style={{ marginTop: 18, fontSize: 13 }}>
        Already have an account?{" "}
        <Link href="/" style={{ color: "#2563eb", fontWeight: 600 }}>
          Sign In
        </Link>
      </div>
    </div>
  );
}
