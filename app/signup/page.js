"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { isOfficialEmail } from "@/lib/hierarchy";

const PENDING_STORAGE_KEY = "s2c_pending_trial_signup";
const DEFAULT_RESEND_COOLDOWN_SEC = 60;

function clean(val) {
  return String(val || "").trim();
}

function extractWaitSeconds(message = "") {
  const text = String(message || "");
  const secMatch =
    text.match(/after\s+(\d+)\s*sec/i) || text.match(/(\d+)\s*sec/i);
  if (secMatch?.[1]) return Math.max(1, Number(secMatch[1]));
  const minMatch = text.match(/(\d+)\s*min/i);
  if (minMatch?.[1]) return Math.max(1, Number(minMatch[1]) * 60);
  return 0;
}

export default function SignupPage() {
  const [companyName, setCompanyName] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [checkingVerify, setCheckingVerify] = useState(false);

  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [pendingSignup, setPendingSignup] = useState(null);
  const [completedSignup, setCompletedSignup] = useState(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const runVerifyAndProvision = useCallback(async (signupData, silent = false) => {
    if (!signupData?.admin_email) return;
    if (!silent) {
      setErrorMsg("");
      setInfoMsg("");
    }
    setCheckingVerify(true);
    try {
      const loginUrl =
        typeof window !== "undefined" ? `${window.location.origin}/` : "/";
      const res = await safeJsonFetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "check_and_provision",
          email: signupData.admin_email,
          company_name: signupData.company_name,
          admin_name: signupData.admin_name,
          admin_password: signupData.admin_password,
          login_url: loginUrl,
        }),
      });

      if (!res.ok || !res.data?.verified) {
        if (!silent) {
          setErrorMsg(
            res.data?.error ||
              "Email is not verified yet. Tenant was not created. Please click the verification link in your email first."
          );
        }
        return;
      }

      if (typeof window !== "undefined") {
        window.localStorage.removeItem(PENDING_STORAGE_KEY);
      }

      setCompletedSignup({
        company_name: signupData.company_name,
        admin_name: signupData.admin_name,
        username: res.data.username || signupData.admin_email,
        login_url: res.data.login_url || loginUrl,
        credentials_email_sent: Boolean(res.data.credentials_email_sent),
        email_reason: res.data?.email_status?.reason || "",
        message:
          res.data.message ||
          "Thank you! Verification is completed and you can now proceed with your user account setup.",
      });
      setPendingSignup(null);
      setResendCooldown(0);
    } finally {
      setCheckingVerify(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    let saved = null;
    try {
      const raw = window.localStorage.getItem(PENDING_STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch {
      saved = null;
    }

    const searchParams = new URLSearchParams(window.location.search);
    const queryEmail = clean(searchParams.get("email")).toLowerCase();
    const queryCompany = clean(searchParams.get("company"));
    const queryName = clean(searchParams.get("name"));

    const effectivePending = saved?.admin_email
      ? saved
      : queryEmail
      ? {
          company_name: queryCompany || `${queryEmail.split("@")[0]} Workspace`,
          admin_name: queryName || queryEmail.split("@")[0],
          admin_email: queryEmail,
          admin_password: "",
        }
      : null;

    const hash = window.location.hash || "";
    const hasExpiredLink =
      hash.includes("otp_expired") ||
      hash.toLowerCase().includes("expired") ||
      hash.toLowerCase().includes("invalid");
    const hasAuthCallback =
      Boolean(hash && hash.length > 1 && !hasExpiredLink) ||
      Boolean(searchParams.get("code")) ||
      Boolean(searchParams.get("token_hash"));

    if (effectivePending?.admin_email) {
      setPendingSignup(effectivePending);
      if (hasExpiredLink) {
        setErrorMsg(
          "This verification link has expired or was superseded. Please use the latest verification email or wait for the Resend timer if you need a new link."
        );
      } else if (hasAuthCallback) {
        runVerifyAndProvision(effectivePending, true);
      }
    }
  }, [runVerifyAndProvision]);

  async function handleSendVerification(e) {
    e.preventDefault();
    setErrorMsg("");
    setInfoMsg("");
    setCompletedSignup(null);

    const emailValidation = isOfficialEmail(adminEmail);
    if (!emailValidation.valid) {
      setErrorMsg(emailValidation.reason);
      return;
    }

    const cleanCompany = clean(companyName);
    const cleanName = clean(adminName);
    const cleanEmail = clean(adminEmail).toLowerCase();

    setSubmitting(true);
    try {
      const params = new URLSearchParams({
        email: cleanEmail,
        company: cleanCompany,
        name: cleanName,
      });
      const redirectTo =
        typeof window !== "undefined"
          ? `${window.location.origin}/signup?${params.toString()}`
          : undefined;

      const res = await safeJsonFetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_name: cleanCompany,
          admin_name: cleanName,
          admin_email: cleanEmail,
          admin_password: adminPassword,
          email_redirect_to: redirectTo,
        }),
      });

      if (!res.ok) {
        setErrorMsg(res.data?.error || "Could not send verification email.");
        return;
      }

      const nextPending = {
        company_name: cleanCompany,
        admin_name: cleanName,
        admin_email: cleanEmail,
        admin_password: adminPassword,
      };
      setPendingSignup(nextPending);
      setResendCooldown(DEFAULT_RESEND_COOLDOWN_SEC);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(
          PENDING_STORAGE_KEY,
          JSON.stringify(nextPending)
        );
      }

      const mailSent = Boolean(res.data?.verification_email_status?.sent);
      const mailReason = res.data?.verification_email_status?.reason;
      if (mailSent) {
        setInfoMsg(
          `Verification email sent to ${cleanEmail}. Please check your inbox (and Spam/Junk) and click the verification link.`
        );
      } else {
        setInfoMsg(
          `Signup started for ${cleanEmail}. If the email does not arrive shortly, use Resend Verification Email.${
            mailReason ? ` (${mailReason})` : ""
          }`
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendVerification() {
    if (!pendingSignup?.admin_email || resendCooldown > 0 || resending) return;
    setErrorMsg("");
    setInfoMsg("");
    setResending(true);
    try {
      const params = new URLSearchParams({
        email: pendingSignup.admin_email,
        company: pendingSignup.company_name || "",
        name: pendingSignup.admin_name || "",
      });
      const redirectTo =
        typeof window !== "undefined"
          ? `${window.location.origin}/signup?${params.toString()}`
          : undefined;

      const res = await safeJsonFetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resend_verification",
          email: pendingSignup.admin_email,
          company_name: pendingSignup.company_name,
          admin_name: pendingSignup.admin_name,
          admin_password: pendingSignup.admin_password,
          email_redirect_to: redirectTo,
        }),
      });

      if (!res.ok) {
        const msg = res.data?.error || "Could not resend verification email.";
        const parsedSec = extractWaitSeconds(msg);
        if (parsedSec > 0) {
          setResendCooldown(parsedSec);
        }
        setErrorMsg(msg);
        return;
      }

      setResendCooldown(DEFAULT_RESEND_COOLDOWN_SEC);
      setInfoMsg(
        `Verification email resent to ${pendingSignup.admin_email}. Please use this latest email link to verify.`
      );
    } finally {
      setResending(false);
    }
  }

  async function handleConfirmVerified() {
    await runVerifyAndProvision(pendingSignup, false);
  }

  function handleChangeEmailBeforeVerify() {
    setPendingSignup(null);
    setCompletedSignup(null);
    setResendCooldown(0);
    setInfoMsg("");
    setErrorMsg("");
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(PENDING_STORAGE_KEY);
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
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
        }}
      >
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

      {completedSignup ? (
        <div style={{ marginTop: 16, display: "grid", gap: 14 }}>
          <div
            style={{
              padding: 16,
              borderRadius: 10,
              background: "#f0fdf4",
              border: "1px solid #86efac",
              color: "#14532d",
              fontSize: 14,
              lineHeight: 1.6,
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>
              Thank You — Verification Completed!
            </div>
            <div>{completedSignup.message}</div>
          </div>

          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "#f8fafc",
              border: "1px solid #cbd5e1",
              fontSize: 13,
              lineHeight: 1.6,
            }}
          >
            <div>
              Company: <strong>{completedSignup.company_name}</strong>
            </div>
            <div>
              Username (Email): <strong>{completedSignup.username}</strong>
            </div>
            <div>
              Login URL: <strong>{completedSignup.login_url}</strong>
            </div>
            {completedSignup.credentials_email_sent ? (
              <div style={{ marginTop: 6, color: "#15803d" }}>
                Your login details (URL, username, and password) and Platform
                User Guide have been sent to your email.
              </div>
            ) : (
              <div style={{ marginTop: 6, color: "#b45309" }}>
                Workspace is ready, but the welcome email was not confirmed
                sent
                {completedSignup.email_reason
                  ? `: ${completedSignup.email_reason}`
                  : "."}
              </div>
            )}
          </div>

          <Link
            href="/"
            style={{
              display: "inline-block",
              textAlign: "center",
              padding: "10px 14px",
              borderRadius: 7,
              border: "1px solid #15803d",
              background: "#16a34a",
              color: "#ffffff",
              fontWeight: 700,
              textDecoration: "none",
            }}
          >
            Proceed to Sign In
          </Link>
        </div>
      ) : (
        <>
          <p style={{ margin: "8px 0 18px", fontSize: 13, color: "#475569" }}>
            Verify your <strong>official work email</strong> first. Your tenant
            workspace, trial license block, and admin profile are created only
            after email validation succeeds.
          </p>

          {!pendingSignup ? (
            <form
              onSubmit={handleSendVerification}
              style={{ display: "grid", gap: 12 }}
            >
              <label
                style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
              >
                Company / Tenant Name
                <input
                  type="text"
                  placeholder="e.g. Acme Telecalling Pvt Ltd"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  required
                  style={{
                    padding: "9px 11px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                  }}
                />
              </label>

              <label
                style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
              >
                Admin Full Name
                <input
                  type="text"
                  placeholder="Your full name"
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  required
                  style={{
                    padding: "9px 11px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                  }}
                />
              </label>

              <label
                style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
              >
                Official Admin Email (Work Domain Only)
                <input
                  type="email"
                  placeholder="name@yourcompany.com"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  required
                  style={{
                    padding: "9px 11px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                  }}
                />
              </label>

              <label
                style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}
              >
                Password
                <input
                  type="password"
                  placeholder="Minimum 6 characters"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  minLength={6}
                  required
                  style={{
                    padding: "9px 11px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                  }}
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
                {submitting
                  ? "Sending Verification Email..."
                  : "Send Verification Email"}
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
                  lineHeight: 1.5,
                }}
              >
                Company: <strong>{pendingSignup.company_name}</strong>
                <br />
                Pending Email: <strong>{pendingSignup.admin_email}</strong>
                <br />
                Status: <strong>Awaiting Email Verification</strong> (Tenant not
                created yet)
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
                  {checkingVerify
                    ? "Verifying & Creating Tenant..."
                    : "I Have Verified My Email"}
                </button>

                <button
                  type="button"
                  disabled={resending || resendCooldown > 0}
                  onClick={handleResendVerification}
                  style={{
                    padding: "9px 14px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    background: resendCooldown > 0 ? "#e2e8f0" : "#f8fafc",
                    color: resendCooldown > 0 ? "#64748b" : "#0f172a",
                    fontWeight: 600,
                    cursor:
                      resending || resendCooldown > 0
                        ? "not-allowed"
                        : "pointer",
                  }}
                >
                  {resending
                    ? "Resending..."
                    : resendCooldown > 0
                    ? `Resend in ${resendCooldown}s`
                    : "Resend Verification Email"}
                </button>

                <button
                  type="button"
                  onClick={handleChangeEmailBeforeVerify}
                  style={{
                    padding: "9px 14px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    color: "#334155",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Change Email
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
        </>
      )}
    </div>
  );
}
