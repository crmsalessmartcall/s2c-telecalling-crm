"use client";

import { useEffect, useMemo, useState } from "react";
import { applyMergeTokens, maskPhone } from "./dialerHelpers";

export function SmsComposerBox({
  phone,
  hidePhone = false,
  templates = [],
  mergeTokens = {},
  onClose,
  onNotify,
}) {
  const firstTpl = templates[0] || null;
  const [selectedTplId, setSelectedTplId] = useState(
    firstTpl ? String(firstTpl.id || firstTpl.name || "0") : ""
  );

  const initialBody = useMemo(() => {
    const raw =
      firstTpl?.body ??
      firstTpl?.content ??
      firstTpl?.message ??
      firstTpl?.text ??
      firstTpl?.sms_body ??
      "Hello {{customer_name}}, regarding {{campaign_name}}.";
    return applyMergeTokens(raw, mergeTokens);
  }, [firstTpl, mergeTokens]);

  const [smsText, setSmsText] = useState(initialBody);
  const [smsDirty, setSmsDirty] = useState(false);

  useEffect(() => {
    if (!smsDirty) {
      setSmsText(initialBody);
    }
  }, [initialBody, smsDirty]);

  function handleSelectTemplate(nextId) {
    setSelectedTplId(nextId);
    setSmsDirty(false);
    const chosen = templates.find(
      (t, i) => String(t.id || t.name || i) === String(nextId)
    );
    const raw =
      chosen?.body ??
      chosen?.content ??
      chosen?.message ??
      chosen?.text ??
      chosen?.sms_body ??
      "Hello {{customer_name}}, regarding {{campaign_name}}.";
    setSmsText(applyMergeTokens(raw, mergeTokens));
  }

  function handleSendSms() {
    const merged = applyMergeTokens(smsText.trim(), mergeTokens);
    if (!merged) {
      onNotify?.("Please enter an SMS message first.");
      return;
    }
    const cleanedPhone = String(phone || "").replace(/[^+\d]/g, "");
    if (!cleanedPhone) {
      onNotify?.("No phone number available for SMS.");
      return;
    }
    if (typeof window !== "undefined") {
      window.location.href = `sms:${cleanedPhone}?body=${encodeURIComponent(merged)}`;
    }
    onNotify?.(
      `Opened SMS composer for ${hidePhone ? maskPhone(phone) : phone}.`
    );
    onClose?.();
  }

  return (
    <div
      style={{
        marginTop: 6,
        padding: 10,
        borderRadius: 8,
        border: "1px solid #93c5fd",
        background: "#eff6ff",
        display: "grid",
        gap: 8,
        maxWidth: 460,
        textAlign: "left",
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
        <strong style={{ fontSize: 12, color: "#1e40af" }}>
          Send SMS to {hidePhone ? maskPhone(phone) : phone}
        </strong>
        <button
          type="button"
          onClick={onClose}
          style={{
            border: "none",
            background: "transparent",
            color: "#475569",
            fontWeight: 700,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          ✕
        </button>
      </div>

      {templates.length > 0 && (
        <select
          value={selectedTplId}
          onChange={(e) => handleSelectTemplate(e.target.value)}
          style={{
            padding: "5px 8px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12,
          }}
        >
          {templates.map((tpl, i) => {
            const keyStr = String(tpl.id || tpl.name || i);
            return (
              <option key={keyStr} value={keyStr}>
                {tpl.name || tpl.template_name || `SMS Template ${i + 1}`}
              </option>
            );
          })}
        </select>
      )}

      <textarea
        rows={3}
        value={smsText}
        onChange={(e) => {
          setSmsDirty(true);
          setSmsText(e.target.value);
        }}
        style={{
          width: "100%",
          padding: "6px 8px",
          borderRadius: 6,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          fontSize: 12,
          boxSizing: "border-box",
        }}
      />

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button
          type="button"
          onClick={onClose}
          style={{
            padding: "4px 10px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#334155",
            fontSize: 11.5,
            cursor: "pointer",
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSendSms}
          style={{
            padding: "4px 12px",
            borderRadius: 6,
            border: "1px solid #1d4ed8",
            background: "#2563eb",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 11.5,
            cursor: "pointer",
          }}
        >
          Open SMS App
        </button>
      </div>
    </div>
  );
}

export function EmailComposerBox({
  initialEmail = "",
  customerName = "",
  templates = [],
  mergeTokens = {},
  onClose,
  onNotify,
}) {
  const firstTpl = templates[0] || null;
  const [selectedTplId, setSelectedTplId] = useState(
    firstTpl ? String(firstTpl.id || firstTpl.name || "0") : ""
  );
  const [toEmail, setToEmail] = useState(initialEmail);
  const [subject, setSubject] = useState(
    applyMergeTokens(
      firstTpl?.subject || "Follow-up regarding {{campaign_name}}",
      mergeTokens
    )
  );
  const [bodyText, setBodyText] = useState(
    applyMergeTokens(
      firstTpl?.body ||
        firstTpl?.content ||
        firstTpl?.message ||
        firstTpl?.html_body ||
        "Hi {{customer_name}},\n\nSharing details regarding {{campaign_name}}.\n\nBest regards,\n{{agent_name}}",
      mergeTokens
    )
  );

  useEffect(() => {
    setToEmail(initialEmail);
  }, [initialEmail]);

  function handleSelectTemplate(nextId) {
    setSelectedTplId(nextId);
    const chosen = templates.find(
      (t, i) => String(t.id || t.name || i) === String(nextId)
    );
    if (!chosen) return;
    setSubject(
      applyMergeTokens(
        chosen.subject || "Follow-up regarding {{campaign_name}}",
        mergeTokens
      )
    );
    setBodyText(
      applyMergeTokens(
        chosen.body ||
          chosen.content ||
          chosen.message ||
          chosen.html_body ||
          "",
        mergeTokens
      )
    );
  }

  function handleSendEmail() {
    const cleanTo = String(toEmail || "").trim();
    const cleanSubject = applyMergeTokens(subject.trim(), mergeTokens);
    const cleanBody = applyMergeTokens(bodyText.trim(), mergeTokens);

    if (!cleanTo && !cleanSubject && !cleanBody) {
      onNotify?.("Enter an email address or message before opening Email.");
      return;
    }

    if (typeof window !== "undefined") {
      const query = new URLSearchParams();
      if (cleanSubject) query.set("subject", cleanSubject);
      if (cleanBody) query.set("body", cleanBody);
      const qs = query.toString();
      window.location.href = `mailto:${encodeURIComponent(cleanTo)}${qs ? `?${qs}` : ""}`;
    }

    onNotify?.(
      `Opened Email composer${
        cleanTo ? ` for ${cleanTo}` : customerName ? ` for ${customerName}` : ""
      }.`
    );
    onClose?.();
  }

  return (
    <div
      style={{
        marginTop: 6,
        padding: 10,
        borderRadius: 8,
        border: "1px solid #c4b5fd",
        background: "#f5f3ff",
        display: "grid",
        gap: 8,
        maxWidth: 460,
        textAlign: "left",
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
        <strong style={{ fontSize: 12, color: "#5b21b6" }}>
          Send Email{customerName ? ` to ${customerName}` : ""}
        </strong>
        <button
          type="button"
          onClick={onClose}
          style={{
            border: "none",
            background: "transparent",
            color: "#475569",
            fontWeight: 700,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          ✕
        </button>
      </div>

      {templates.length > 0 && (
        <select
          value={selectedTplId}
          onChange={(e) => handleSelectTemplate(e.target.value)}
          style={{
            padding: "5px 8px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12,
          }}
        >
          {templates.map((tpl, i) => {
            const keyStr = String(tpl.id || tpl.name || i);
            return (
              <option key={keyStr} value={keyStr}>
                {tpl.name || tpl.template_name || `Email Template ${i + 1}`}
              </option>
            );
          })}
        </select>
      )}

      <input
        type="email"
        placeholder="Recipient email address..."
        value={toEmail}
        onChange={(e) => setToEmail(e.target.value)}
        style={{
          width: "100%",
          padding: "5px 8px",
          borderRadius: 6,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          fontSize: 12,
          boxSizing: "border-box",
        }}
      />

      <input
        type="text"
        placeholder="Subject..."
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
        style={{
          width: "100%",
          padding: "5px 8px",
          borderRadius: 6,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          fontSize: 12,
          boxSizing: "border-box",
        }}
      />

      <textarea
        rows={3}
        value={bodyText}
        onChange={(e) => setBodyText(e.target.value)}
        style={{
          width: "100%",
          padding: "6px 8px",
          borderRadius: 6,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          fontSize: 12,
          boxSizing: "border-box",
        }}
      />

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button
          type="button"
          onClick={onClose}
          style={{
            padding: "4px 10px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#334155",
            fontSize: 11.5,
            cursor: "pointer",
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSendEmail}
          style={{
            padding: "4px 12px",
            borderRadius: 6,
            border: "1px solid #6d28d9",
            background: "#7c3aed",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 11.5,
            cursor: "pointer",
          }}
        >
          Open Email App
        </button>
      </div>
    </div>
  );
}
