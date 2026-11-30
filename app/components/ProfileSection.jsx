"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { safeJsonFetch } from "@/lib/crmHelpers";
import {
  isOfficialEmail,
  normalizeTelephonyType,
  validateTelephonyAndPhone,
} from "@/lib/hierarchy";

export default function ProfileSection({
  session,
  profile,
  teamUsers = [],
  onSaved,
  onNotify,
}) {
  const isTenantAdmin = profile?.role === "tenant_admin";

  const [fullName, setFullName] = useState(profile?.full_name || "");
  const [email, setEmail] = useState(profile?.email || "");
  const [role, setRole] = useState(profile?.role || "agent");
  const [reportsTo, setReportsTo] = useState(profile?.reports_to || "");
  const [telephonyType, setTelephonyType] = useState(
    normalizeTelephonyType(profile?.telephony_type)
  );
  const [phoneNumber, setPhoneNumber] = useState(profile?.phone_number || "");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    setFullName(profile?.full_name || "");
    setEmail(profile?.email || "");
    setRole(profile?.role || "agent");
    setReportsTo(profile?.reports_to || "");
    setTelephonyType(normalizeTelephonyType(profile?.telephony_type));
    setPhoneNumber(profile?.phone_number || "");
    setPassword("");
  }, [profile]);

  const reportingOptions = useMemo(() => {
    return (teamUsers || []).filter(
      (u) =>
        u.id !== profile?.id &&
        u.is_active !== false &&
        ["tenant_admin", "admin", "supervisor", "team_leader"].includes(u.role)
    );
  }, [teamUsers, profile?.id]);

  const reporterName = useMemo(() => {
    if (!reportsTo) return "Tenant Admin (Direct)";
    const found = (teamUsers || []).find((u) => String(u.id) === String(reportsTo));
    return found ? `${found.full_name || found.email} (${found.role})` : reportsTo;
  }, [reportsTo, teamUsers]);

  async function resolveAuthToken() {
    if (session?.access_token) return session.access_token;
    const { data } = await supabase.auth.getSession();
    if (data?.session?.access_token) return data.session.access_token;
    const { data: refreshed } = await supabase.auth.refreshSession();
    return refreshed?.session?.access_token || "";
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg("");

    if (!fullName.trim() || !email.trim()) {
      setErrorMsg("Full name and email are required.");
      return;
    }

    if (role === "tenant_admin") {
      const officialCheck = isOfficialEmail(email);
      if (!officialCheck.valid) {
        setErrorMsg(officialCheck.reason);
        return;
      }
    }

    const telCheck = validateTelephonyAndPhone(telephonyType, phoneNumber);
    if (!telCheck.valid) {
      setErrorMsg(telCheck.error);
      return;
    }

    if (password && password.length < 6) {
      setErrorMsg("New password must be at least 6 characters.");
      return;
    }

    setSaving(true);
    try {
      const token = await resolveAuthToken();
      if (!token) {
        const msg = "Auth session missing! Please sign in again.";
        setErrorMsg(msg);
        onNotify?.(msg);
        return;
      }

      const payload = {
        full_name: fullName.trim(),
        email: email.trim().toLowerCase(),
        telephony_type: telCheck.telephony_type,
        phone_number: telCheck.phone_number,
        ...(isTenantAdmin ? { role, reports_to: reportsTo || null } : {}),
        ...(password ? { password } : {}),
      };

      const res = await safeJsonFetch("/api/profile", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const msg = res.data?.error || "Failed to update profile.";
        setErrorMsg(msg);
        onNotify?.(msg);
        return;
      }

      setPassword("");
      onNotify?.("Profile settings updated and synced.");
      await onSaved?.();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      style={{
        maxWidth: 680,
        padding: 20,
        border: "1px solid #cbd5e1",
        borderRadius: 10,
        background: "#ffffff",
        display: "grid",
        gap: 16,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 17 }}>My Profile &amp; Calling Settings</h3>
          <p style={{ margin: "4px 0 0", fontSize: 12, color: "#64748b" }}>
            Changes here sync automatically with your account and Team directory.
          </p>
        </div>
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
          {profile?.role}
        </span>
      </div>

      <form onSubmit={handleSubmit} style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
            Full Name
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
          </label>

          <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
            Email ID
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
          </label>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
            Role
            {isTenantAdmin ? (
              <select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
              >
                <option value="tenant_admin">tenant_admin</option>
                <option value="supervisor">supervisor</option>
                <option value="team_leader">team_leader</option>
                <option value="agent">agent</option>
              </select>
            ) : (
              <input
                type="text"
                value={role}
                disabled
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #e2e8f0",
                  background: "#f8fafc",
                  color: "#475569",
                }}
              />
            )}
          </label>

          <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
            Reports To (User ID)
            {isTenantAdmin ? (
              <select
                value={reportsTo || ""}
                onChange={(e) => setReportsTo(e.target.value)}
                style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
              >
                <option value="">Tenant Admin (Top / Direct)</option>
                {reportingOptions.map((mgr) => (
                  <option key={mgr.id} value={mgr.id}>
                    {mgr.full_name || mgr.email} ({mgr.user_id || mgr.role}) — {mgr.role}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={reporterName}
                disabled
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "1px solid #e2e8f0",
                  background: "#f8fafc",
                  color: "#475569",
                }}
              />
            )}
          </label>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
            Calling Telephony Option
            <select
              value={telephonyType}
              onChange={(e) => setTelephonyType(e.target.value)}
              style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            >
              <option value="mobile">mobile (Phone optional)</option>
              <option value="simple2call">simple2call (Phone mandatory)</option>
            </select>
          </label>

          <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
            Phone Number{" "}
            {telephonyType === "simple2call" ? (
              <span style={{ color: "#b91c1c" }}>*</span>
            ) : (
              <span style={{ color: "#64748b", fontWeight: 400 }}>(Optional for mobile)</span>
            )}
            <input
              type="tel"
              placeholder="e.g. 9822334455"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              required={telephonyType === "simple2call"}
              style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            />
          </label>
        </div>

        <label style={{ display: "grid", gap: 4, fontSize: 13, fontWeight: 600 }}>
          New Password{" "}
          <span style={{ color: "#64748b", fontWeight: 400 }}>
            (Leave blank to keep current password)
          </span>
          <input
            type="password"
            placeholder="Enter new password (min 6 chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={6}
            style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
          />
        </label>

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

        <div>
          <button
            type="submit"
            disabled={saving}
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
            {saving ? "Saving..." : "Save Profile Changes"}
          </button>
        </div>
      </form>
    </section>
  );
}
