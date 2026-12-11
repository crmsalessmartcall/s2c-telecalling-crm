"use client";

import { useEffect, useMemo, useState } from "react";
import { applyMergeTokens, maskPhone } from "./dialerHelpers";

function getTemplateBody(tpl, fallback = "") {
  if (!tpl) return fallback;
  return (
    tpl.body ??
    tpl.content ??
    tpl.message ??
    tpl.text ??
    tpl.sms_body ??
    tpl.html_body ??
    fallback
  );
}

function getTemplateSubject(tpl, fallback = "Follow-up regarding {{campaign_name}}") {
  if (!tpl) return fallback;
  return tpl.subject || tpl.email_subject || tpl.title || fallback;
}

export function WhatsAppComposerBox({
  phone,
  hidePhone = false,
  templates = [],
  mergeTokens = {},
  onClose,
  onNotify,
}) {
  const firstTpl = templates[0] || null;
  const [selectedTplId, setSelectedTplId] = useState(
    firstTpl ? String(firstTpl.id || firstTpl.name || firstTpl.template_name || "0") : "custom"
  );

  const initialBody = useMemo(() => {
    const raw = getTemplateBody(
      firstTpl,
      "Hi {{customer_name}}, I'm {{agent_name}} from {{campaign_name}}. Wanted to connect regarding {{phone}}."
    );
    return applyMergeTokens(raw, mergeTokens);
  }, [firstTpl, mergeTokens]);

  const [waText, setWaText] = useState(initialBody);
  const [waDirty, setWaDirty] = useState(false);

  useEffect(() => {
    if (!waDirty) {
      setWaText(initialBody);
    }
  }, [initialBody, waDirty]);

  function handleSelectTemplate(nextId) {
    setSelectedTplId(nextId);
    setWaDirty(false);
    if (nextId === "custom") {
      setWaText(
        applyMergeTokens(
          "Hi {{customer_name}}, regarding {{campaign_name}}.",
          mergeTokens
        )
      );
      return;
    }
    const chosen = templates.find(
      (t, i) => String(t.id || t.name || t.template_name || i) === String(nextId)
    );
    const raw = getTemplateBody(
      chosen,
      "Hi {{customer_name}}, regarding {{campaign_name}}."
    );
    setWaText(applyMergeTokens(raw, mergeTokens));
  }

  function handleSendWhatsApp() {
    const merged = applyMergeTokens(waText.trim(), mergeTokens);
    if (!merged) {
      onNotify?.("Please enter a WhatsApp message first.");
      return;
    }
    const digits = String(phone || "").replace(/\D/g, "");
    if (typeof window !== "undefined") {
      const waUrl = digits
        ? `https://wa.me/${digits}?text=${encodeURIComponent(merged)}`
        : `https://wa.me/?text=${encodeURIComponent(merged)}`;
      window.open(waUrl, "_blank", "noopener,noreferrer");
    }
    onNotify?.(
      `Opened WhatsApp for ${hidePhone ? maskPhone(phone) : phone || "prospect"}.`
    );
    onClose?.();
  }

  return (
    <div
      style={{
        marginTop: 6,
        padding: 10,
        borderRadius: 8,
        border: "1px solid #86efac",
        background: "#f0fdf4",
        display: "grid",
        gap: 8,
        maxWidth: 480,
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
        <strong style={{ fontSize: 12, color: "#166534" }}>
          Send WhatsApp to {hidePhone ? maskPhone(phone) : phone} ({templates.length}{" "}
          template{templates.length === 1 ? "" : "s"})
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

      <label style={{ display: "grid", gap: 4, fontSize: 11.5, fontWeight: 600, color: "#166534" }}>
        <span>Select WhatsApp Template</span>
        <select
          value={selectedTplId}
          onChange={(e) => handleSelectTemplate(e.target.value)}
          style={{
            padding: "5px 8px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12,
            color: "#0f172a",
          }}
        >
          {templates.map((tpl, i) => {
            const keyStr = String(tpl.id || tpl.name || tpl.template_name || i);
            return (
              <option key={keyStr} value={keyStr}>
                {tpl.name || tpl.template_name || `WhatsApp Template ${i + 1}`}
              </option>
            );
          })}
          <option value="custom">Custom Message</option>
        </select>
      </label>

      <textarea
        rows={3}
        value={waText}
        onChange={(e) => {
          setWaDirty(true);
          setWaText(e.target.value);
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
          onClick={handleSendWhatsApp}
          style={{
            padding: "4px 12px",
            borderRadius: 6,
            border: "1px solid #15803d",
            background: "#16a34a",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 11.5,
            cursor: "pointer",
          }}
        >
          Open WhatsApp
        </button>
      </div>
    </div>
  );
}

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
    firstTpl ? String(firstTpl.id || firstTpl.name || firstTpl.template_name || "0") : "custom"
  );

  const initialBody = useMemo(() => {
    const raw = getTemplateBody(
      firstTpl,
      "Hello {{customer_name}}, regarding {{campaign_name}}."
    );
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
    if (nextId === "custom") {
      setSmsText(
        applyMergeTokens(
          "Hello {{customer_name}}, regarding {{campaign_name}}.",
          mergeTokens
        )
      );
      return;
    }
    const chosen = templates.find(
      (t, i) => String(t.id || t.name || t.template_name || i) === String(nextId)
    );
    const raw = getTemplateBody(
      chosen,
      "Hello {{customer_name}}, regarding {{campaign_name}}."
    );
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
        maxWidth: 480,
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
          Send SMS to {hidePhone ? maskPhone(phone) : phone} ({templates.length}{" "}
          template{templates.length === 1 ? "" : "s"})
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

      <label style={{ display: "grid", gap: 4, fontSize: 11.5, fontWeight: 600, color: "#1e40af" }}>
        <span>Select SMS Template</span>
        <select
          value={selectedTplId}
          onChange={(e) => handleSelectTemplate(e.target.value)}
          style={{
            padding: "5px 8px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12,
            color: "#0f172a",
          }}
        >
          {templates.map((tpl, i) => {
            const keyStr = String(tpl.id || tpl.name || tpl.template_name || i);
            return (
              <option key={keyStr} value={keyStr}>
                {tpl.name || tpl.template_name || `SMS Template ${i + 1}`}
              </option>
            );
          })}
          <option value="custom">Custom Message</option>
        </select>
      </label>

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
    firstTpl ? String(firstTpl.id || firstTpl.name || firstTpl.template_name || "0") : "custom"
  );
  const [toEmail, setToEmail] = useState(initialEmail);
  const [subject, setSubject] = useState(
    applyMergeTokens(getTemplateSubject(firstTpl), mergeTokens)
  );
  const [bodyText, setBodyText] = useState(
    applyMergeTokens(
      getTemplateBody(
        firstTpl,
        "Hi {{customer_name}},\n\nSharing details regarding {{campaign_name}}.\n\nBest regards,\n{{agent_name}}"
      ),
      mergeTokens
    )
  );

  useEffect(() => {
    setToEmail(initialEmail);
  }, [initialEmail]);

  function handleSelectTemplate(nextId) {
    setSelectedTplId(nextId);
    if (nextId === "custom") {
      setSubject(
        applyMergeTokens("Update from {{campaign_name}}", mergeTokens)
      );
      setBodyText(
        applyMergeTokens(
          "Hi {{customer_name}},\n\nSharing details regarding {{campaign_name}}.",
          mergeTokens
        )
      );
      return;
    }
    const chosen = templates.find(
      (t, i) => String(t.id || t.name || t.template_name || i) === String(nextId)
    );
    if (!chosen) return;
    setSubject(applyMergeTokens(getTemplateSubject(chosen), mergeTokens));
    setBodyText(
      applyMergeTokens(
        getTemplateBody(
          chosen,
          "Hi {{customer_name}},\n\nSharing details regarding {{campaign_name}}."
        ),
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
        maxWidth: 480,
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
          Send Email{customerName ? ` to ${customerName}` : ""} ({templates.length}{" "}
          template{templates.length === 1 ? "" : "s"})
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

      <label style={{ display: "grid", gap: 4, fontSize: 11.5, fontWeight: 600, color: "#5b21b6" }}>
        <span>Select Email Template</span>
        <select
          value={selectedTplId}
          onChange={(e) => handleSelectTemplate(e.target.value)}
          style={{
            padding: "5px 8px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12,
            color: "#0f172a",
          }}
        >
          {templates.map((tpl, i) => {
            const keyStr = String(tpl.id || tpl.name || tpl.template_name || i);
            return (
              <option key={keyStr} value={keyStr}>
                {tpl.name || tpl.template_name || `Email Template ${i + 1}`}
              </option>
            );
          })}
          <option value="custom">Custom Message</option>
        </select>
      </label>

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
