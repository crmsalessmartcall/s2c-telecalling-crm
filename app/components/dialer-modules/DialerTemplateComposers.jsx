"use client";

import { useEffect, useMemo, useState } from "react";
import { applyMergeTokens, maskPhone } from "./dialerHelpers";
import { logChannelSend } from "@/lib/logChannelSend";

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

function getTemplateSubject(tpl, fallback = "") {
  if (!tpl) return fallback;
  return (
    tpl.subject ||
    tpl.email_subject ||
    tpl.title ||
    fallback
  );
}

export function UnifiedChannelComposerBox({
  channel = "whatsapp",
  phone = "",
  email = "",
  customerName = "",
  hidePhone = false,
  waTemplates = [],
  smsTemplates = [],
  emailTemplates = [],
  mergeTokens = {},
  onClose,
  onNotify,
}) {
  const activeTemplates = useMemo(() => {
    if (channel === "whatsapp") return Array.isArray(waTemplates) ? waTemplates : [];
    if (channel === "sms") return Array.isArray(smsTemplates) ? smsTemplates : [];
    return Array.isArray(emailTemplates) ? emailTemplates : [];
  }, [channel, waTemplates, smsTemplates, emailTemplates]);

  const firstTpl = activeTemplates[0] || null;

  const [selectedTplId, setSelectedTplId] = useState(
    firstTpl ? String(firstTpl.id || firstTpl.name || "0") : ""
  );
  const [recipientEmail, setRecipientEmail] = useState(email || "");
  const [subjectText, setSubjectText] = useState(() =>
    applyMergeTokens(
      getTemplateSubject(
        firstTpl,
        "Follow-up regarding {{campaign_name}}"
      ),
      mergeTokens
    )
  );
  const [bodyText, setBodyText] = useState(() =>
    applyMergeTokens(
      getTemplateBody(
        firstTpl,
        channel === "whatsapp"
          ? "Hi {{customer_name}}, following up regarding {{campaign_name}}."
          : channel === "sms"
          ? "Hello {{customer_name}}, regarding {{campaign_name}}."
          : "Hi {{customer_name}},\n\nSharing details regarding {{campaign_name}}.\n\nBest regards,\n{{agent_name}}"
      ),
      mergeTokens
    )
  );
  const [bodyDirty, setBodyDirty] = useState(false);

  useEffect(() => {
    setRecipientEmail(email || "");
  }, [email]);

  useEffect(() => {
    const nextFirst = activeTemplates[0] || null;
    const nextId = nextFirst
      ? String(nextFirst.id || nextFirst.name || "0")
      : "";
    setSelectedTplId(nextId);
    setBodyDirty(false);

    const defaultFallback =
      channel === "whatsapp"
        ? "Hi {{customer_name}}, following up regarding {{campaign_name}}."
        : channel === "sms"
        ? "Hello {{customer_name}}, regarding {{campaign_name}}."
        : "Hi {{customer_name}},\n\nSharing details regarding {{campaign_name}}.\n\nBest regards,\n{{agent_name}}";

    setBodyText(
      applyMergeTokens(getTemplateBody(nextFirst, defaultFallback), mergeTokens)
    );
    setSubjectText(
      applyMergeTokens(
        getTemplateSubject(nextFirst, "Follow-up regarding {{campaign_name}}"),
        mergeTokens
      )
    );
  }, [channel, activeTemplates, mergeTokens]);

  function handleSelectTemplate(nextId) {
    setSelectedTplId(nextId);
    setBodyDirty(false);
    const chosen = activeTemplates.find(
      (t, i) => String(t.id || t.name || i) === String(nextId)
    );
    const defaultFallback =
      channel === "whatsapp"
        ? "Hi {{customer_name}}, following up regarding {{campaign_name}}."
        : channel === "sms"
        ? "Hello {{customer_name}}, regarding {{campaign_name}}."
        : "Hi {{customer_name}},\n\nSharing details regarding {{campaign_name}}.\n\nBest regards,\n{{agent_name}}";

    setBodyText(
      applyMergeTokens(getTemplateBody(chosen, defaultFallback), mergeTokens)
    );
    if (channel === "email") {
      setSubjectText(
        applyMergeTokens(
          getTemplateSubject(chosen, "Follow-up regarding {{campaign_name}}"),
          mergeTokens
        )
      );
    }
  }

  function handleOpenChannelApp() {
    const mergedBody = applyMergeTokens(bodyText.trim(), mergeTokens);
    if (!mergedBody) {
      onNotify?.("Please enter a message first.");
      return;
    }

    const trackSend = () =>
      logChannelSend({
        channel,
        leadId: mergeTokens?.lead_id,
        projectId: mergeTokens?.campaign_id,
        source: "dialer",
      });

    if (channel === "whatsapp") {
      trackSend();
      const digits = String(phone || "").replace(/\D/g, "");
      if (typeof window !== "undefined") {
        const waUrl = digits
          ? `https://wa.me/${digits}?text=${encodeURIComponent(mergedBody)}`
          : `https://wa.me/?text=${encodeURIComponent(mergedBody)}`;
        window.open(waUrl, "_blank", "noopener,noreferrer");
      }
      onNotify?.(
        `Opened WhatsApp for ${hidePhone ? maskPhone(phone) : phone || customerName || "prospect"}.`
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
      trackSend();
      if (typeof window !== "undefined") {
        window.location.href = `sms:${cleanedPhone}?body=${encodeURIComponent(mergedBody)}`;
      }
      onNotify?.(
        `Opened mobile SMS app for ${hidePhone ? maskPhone(phone) : phone}.`
      );
      onClose?.();
      return;
    }

    const cleanTo = String(recipientEmail || "").trim();
    const cleanSubject = applyMergeTokens(subjectText.trim(), mergeTokens);
    if (!cleanTo && !cleanSubject && !mergedBody) {
      onNotify?.("Enter an email address or message before opening Email.");
      return;
    }
    trackSend();
    if (typeof window !== "undefined") {
      const query = new URLSearchParams();
      if (cleanSubject) query.set("subject", cleanSubject);
      if (mergedBody) query.set("body", mergedBody);
      const qs = query.toString();
      window.location.href = `mailto:${encodeURIComponent(cleanTo)}${qs ? `?${qs}` : ""}`;
    }
    onNotify?.(
      `Opened email app${
        cleanTo ? ` for ${cleanTo}` : customerName ? ` for ${customerName}` : ""
      }.`
    );
    onClose?.();
  }

  const palette =
    channel === "whatsapp"
      ? {
          border: "#86efac",
          bg: "#f0fdf4",
          title: "#166534",
          btnBg: "#16a34a",
          btnBorder: "#15803d",
          btnLabel: "Open WhatsApp",
          heading: `WhatsApp Template (${activeTemplates.length})`,
        }
      : channel === "sms"
      ? {
          border: "#93c5fd",
          bg: "#eff6ff",
          title: "#1e40af",
          btnBg: "#2563eb",
          btnBorder: "#1d4ed8",
          btnLabel: "Open Mobile SMS",
          heading: `Mobile SMS Template (${activeTemplates.length}) · ${
            hidePhone ? maskPhone(phone) : phone
          }`,
        }
      : {
          border: "#c4b5fd",
          bg: "#f5f3ff",
          title: "#5b21b6",
          btnBg: "#7c3aed",
          btnBorder: "#6d28d9",
          btnLabel: "Open Email App",
          heading: `Email Template (${activeTemplates.length})${
            customerName ? ` · ${customerName}` : ""
          }`,
        };

  return (
    <div
      style={{
        marginTop: 6,
        padding: 12,
        borderRadius: 8,
        border: `1px solid ${palette.border}`,
        background: palette.bg,
        display: "grid",
        gap: 8,
        maxWidth: 500,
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
        <strong style={{ fontSize: 12.5, color: palette.title }}>
          {palette.heading}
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

      <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
        <span>Select Template</span>
        <select
          value={selectedTplId}
          onChange={(e) => handleSelectTemplate(e.target.value)}
          style={{
            padding: "6px 8px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12.5,
          }}
        >
          {activeTemplates.length > 0 ? (
            activeTemplates.map((tpl, i) => {
              const keyStr = String(tpl.id || tpl.name || i);
              return (
                <option key={keyStr} value={keyStr}>
                  {tpl.name || tpl.template_name || `Template ${i + 1}`}
                </option>
              );
            })
          ) : (
            <option value="">Custom Message</option>
          )}
        </select>
      </label>

      {channel === "email" && (
        <>
          <input
            type="email"
            placeholder="Recipient email address..."
            value={recipientEmail}
            onChange={(e) => setRecipientEmail(e.target.value)}
            style={{
              width: "100%",
              padding: "6px 8px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
              boxSizing: "border-box",
            }}
          />
          <input
            type="text"
            placeholder="Subject..."
            value={subjectText}
            onChange={(e) => setSubjectText(e.target.value)}
            style={{
              width: "100%",
              padding: "6px 8px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
              boxSizing: "border-box",
            }}
          />
        </>
      )}

      <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
        <span>Message Preview</span>
        <textarea
          rows={3}
          value={bodyDirty ? bodyText : applyMergeTokens(bodyText, mergeTokens)}
          onChange={(e) => {
            setBodyDirty(true);
            setBodyText(e.target.value);
          }}
          style={{
            width: "100%",
            padding: "6px 8px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12.5,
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
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleOpenChannelApp}
          style={{
            padding: "5px 12px",
            borderRadius: 6,
            border: `1px solid ${palette.btnBorder}`,
            background: palette.btnBg,
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          {palette.btnLabel}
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
  return (
    <UnifiedChannelComposerBox
      channel="sms"
      phone={phone}
      hidePhone={hidePhone}
      smsTemplates={templates}
      mergeTokens={mergeTokens}
      onClose={onClose}
      onNotify={onNotify}
    />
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
  return (
    <UnifiedChannelComposerBox
      channel="email"
      email={initialEmail}
      customerName={customerName}
      emailTemplates={templates}
      mergeTokens={mergeTokens}
      onClose={onClose}
      onNotify={onNotify}
    />
  );
}
