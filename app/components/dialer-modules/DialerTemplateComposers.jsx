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

function getAvailableVariables(mergeTokens = {}) {
  const baseKeys = [
    "customer_name",
    "phone",
    "email",
    "campaign_name",
    "agent_name",
    "disposition",
    "remark",
  ];
  const tokenKeys = Object.keys(mergeTokens || {}).filter(Boolean);
  return Array.from(new Set([...baseKeys, ...tokenKeys]));
}

function TemplateComposerBox({
  channel = "whatsapp",
  phone = "",
  initialEmail = "",
  customerName = "",
  hidePhone = false,
  templates = [],
  mergeTokens = {},
  onClose,
  onNotify,
}) {
  const firstTpl = templates[0] || null;
  const [selectedTplId, setSelectedTplId] = useState(
    firstTpl
      ? String(firstTpl.id || firstTpl.name || firstTpl.template_name || "0")
      : "custom"
  );
  const [selectedVar, setSelectedVar] = useState("");
  const [toEmail, setToEmail] = useState(initialEmail || mergeTokens?.email || "");

  const defaultBody = useMemo(() => {
    if (channel === "whatsapp") {
      return "Hi {{customer_name}}, I'm {{agent_name}} from {{campaign_name}}. Wanted to connect regarding {{phone}}.";
    }
    if (channel === "sms") {
      return "Hello {{customer_name}}, regarding {{campaign_name}}.";
    }
    return "Hi {{customer_name}},\n\nSharing details regarding {{campaign_name}}.\n\nBest regards,\n{{agent_name}}";
  }, [channel, mergeTokens]);

  const initialBody = useMemo(() => {
    const raw = getTemplateBody(firstTpl, defaultBody);
    return applyMergeTokens(raw, mergeTokens);
  }, [firstTpl, defaultBody, mergeTokens]);

  const initialSubject = useMemo(() => {
    const raw = getTemplateSubject(
      firstTpl,
      `Update from ${mergeTokens?.campaign_name || "CRM"}`
    );
    return applyMergeTokens(raw, mergeTokens);
  }, [firstTpl, mergeTokens]);

  const [subject, setSubject] = useState(initialSubject);
  const [messageBody, setMessageBody] = useState(initialBody);
  const [isDirty, setIsDirty] = useState(false);

  const variables = useMemo(() => getAvailableVariables(mergeTokens), [mergeTokens]);

  useEffect(() => {
    if (initialEmail !== undefined) {
      setToEmail(initialEmail || mergeTokens?.email || "");
    }
  }, [initialEmail, mergeTokens]);

  useEffect(() => {
    if (!isDirty) {
      setMessageBody(initialBody);
      setSubject(initialSubject);
    }
  }, [initialBody, initialSubject, isDirty]);

  function handleSelectTemplate(nextId) {
    setSelectedTplId(nextId);
    setIsDirty(false);
    if (nextId === "custom") {
      setSubject(
        applyMergeTokens(
          `Update from ${mergeTokens?.campaign_name || "CRM"}`,
          mergeTokens
        )
      );
      setMessageBody(applyMergeTokens(defaultBody, mergeTokens));
      return;
    }
    const chosen = templates.find(
      (t, i) => String(t.id || t.name || t.template_name || i) === String(nextId)
    );
    if (!chosen) return;
    setSubject(applyMergeTokens(getTemplateSubject(chosen), mergeTokens));
    setMessageBody(applyMergeTokens(getTemplateBody(chosen, defaultBody), mergeTokens));
  }

  function handleInsertVariable(varKey) {
    setSelectedVar("");
    if (!varKey) return;
    const rawTokenVal = mergeTokens?.[varKey];
    const insertText =
      rawTokenVal !== undefined && rawTokenVal !== null && String(rawTokenVal) !== ""
        ? String(rawTokenVal)
        : `{{${varKey}}}`;
    setIsDirty(true);
    setMessageBody((prev) => {
      const base = String(prev || "");
      const needsSpace = base.length > 0 && !/\s$/.test(base);
      return `${base}${needsSpace ? " " : ""}${insertText}`;
    });
  }

  function handleOpenNativeApp() {
    const mergedBody = applyMergeTokens(String(messageBody || "").trim(), mergeTokens);
    if (!mergedBody) {
      onNotify?.("Please enter a message first.");
      return;
    }

    if (channel === "whatsapp") {
      const digits = String(phone || "").replace(/\D/g, "");
      if (typeof window !== "undefined") {
        const waUrl = digits
          ? `https://wa.me/${digits}?text=${encodeURIComponent(mergedBody)}`
          : `https://wa.me/?text=${encodeURIComponent(mergedBody)}`;
        window.open(waUrl, "_blank", "noopener,noreferrer");
      }
      onNotify?.(
        `Opened WhatsApp for ${
          hidePhone ? maskPhone(phone) : phone || customerName || "prospect"
        }.`
      );
      onClose?.();
      return;
    }

    if (channel === "sms") {
      const cleanedPhone = String(phone || "").replace(/[^+\d]/g, "");
      if (!cleanedPhone) {
        onNotify?.("No phone number available for SMS.");
        return;
      }
      if (typeof window !== "undefined") {
        window.location.href = `sms:${cleanedPhone}?body=${encodeURIComponent(mergedBody)}`;
      }
      onNotify?.(
        `Opened mobile SMS app for ${hidePhone ? maskPhone(phone) : phone}.`
      );
      onClose?.();
      return;
    }

    const cleanTo = String(toEmail || "").trim();
    const cleanSubject = applyMergeTokens(String(subject || "").trim(), mergeTokens);
    if (!cleanTo && !cleanSubject && !mergedBody) {
      onNotify?.("Enter an email address or message before opening Email.");
      return;
    }
    if (typeof window !== "undefined") {
      const params = new URLSearchParams();
      if (cleanSubject) params.set("subject", cleanSubject);
      if (mergedBody) params.set("body", mergedBody);
      const qs = params.toString();
      window.location.href = `mailto:${encodeURIComponent(cleanTo)}${qs ? `?${qs}` : ""}`;
    }
    onNotify?.(
      `Opened email app${
        cleanTo ? ` for ${cleanTo}` : customerName ? ` for ${customerName}` : ""
      }.`
    );
    onClose?.();
  }

  const theme =
    channel === "whatsapp"
      ? {
          border: "#86efac",
          bg: "#f0fdf4",
          titleColor: "#166534",
          btnBorder: "#15803d",
          btnBg: "#16a34a",
          title: `WhatsApp Template (${templates.length})`,
          cta: "Open WhatsApp",
        }
      : channel === "sms"
      ? {
          border: "#93c5fd",
          bg: "#eff6ff",
          titleColor: "#1e40af",
          btnBorder: "#1d4ed8",
          btnBg: "#2563eb",
          title: `Mobile SMS Template (${templates.length})`,
          cta: "Open Mobile SMS",
        }
      : {
          border: "#c4b5fd",
          bg: "#f5f3ff",
          titleColor: "#5b21b6",
          btnBorder: "#6d28d9",
          btnBg: "#7c3aed",
          title: `Email Template (${templates.length})`,
          cta: "Open Email App",
        };

  return (
    <div
      style={{
        marginTop: 6,
        padding: 12,
        borderRadius: 8,
        border: `1px solid ${theme.border}`,
        background: theme.bg,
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
        <strong style={{ fontSize: 12.5, color: theme.titleColor }}>
          {theme.title}
          {channel !== "email" && phone
            ? ` · ${hidePhone ? maskPhone(phone) : phone}`
            : customerName
            ? ` · ${customerName}`
            : ""}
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

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
          gap: 8,
        }}
      >
        <label style={{ display: "grid", gap: 4, fontSize: 11.5, fontWeight: 600, color: "#334155" }}>
          <span>Select Template</span>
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
                  {tpl.name || tpl.template_name || `Template ${i + 1}`}
                </option>
              );
            })}
            <option value="custom">Custom Message</option>
          </select>
        </label>

        <label style={{ display: "grid", gap: 4, fontSize: 11.5, fontWeight: 600, color: "#334155" }}>
          <span>Insert Variable</span>
          <select
            value={selectedVar}
            onChange={(e) => handleInsertVariable(e.target.value)}
            style={{
              padding: "5px 8px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12,
              color: "#0f172a",
            }}
          >
            <option value="">-- Pick Variable --</option>
            {variables.map((vKey) => (
              <option key={vKey} value={vKey}>
                {`{{${vKey}}}`}
              </option>
            ))}
          </select>
        </label>
      </div>

      {channel === "email" && (
        <>
          <input
            type="email"
            placeholder="Recipient email address..."
            value={toEmail}
            onChange={(e) => setToEmail(e.target.value)}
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
          <input
            type="text"
            placeholder="Subject..."
            value={subject}
            onChange={(e) => {
              setIsDirty(true);
              setSubject(e.target.value);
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
        </>
      )}

      <label style={{ display: "grid", gap: 4, fontSize: 11.5, fontWeight: 600, color: "#334155" }}>
        <span>Message Preview</span>
        <textarea
          rows={3}
          value={messageBody}
          onChange={(e) => {
            setIsDirty(true);
            setMessageBody(e.target.value);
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
      </label>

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
          onClick={handleOpenNativeApp}
          style={{
            padding: "4px 12px",
            borderRadius: 6,
            border: `1px solid ${theme.btnBorder}`,
            background: theme.btnBg,
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 11.5,
            cursor: "pointer",
          }}
        >
          {theme.cta}
        </button>
      </div>
    </div>
  );
}

export function WhatsAppComposerBox(props) {
  return <TemplateComposerBox channel="whatsapp" {...props} />;
}

export function SmsComposerBox(props) {
  return <TemplateComposerBox channel="sms" {...props} />;
}

export function EmailComposerBox(props) {
  return <TemplateComposerBox channel="email" {...props} />;
}
