"use client";

import { useEffect, useMemo, useState } from "react";
import {
  applyTemplateMergeTokens,
  getTemplateBody,
  getTemplateSubject,
  openLocalChannelApp,
} from "./templateMerge";

export default function QueueTemplateComposerPanel({
  channel,
  targetPhone,
  targetEmail,
  templates = [],
  mergeTokens = {},
  campaignName,
  hidePhoneNumbers = false,
  onClose,
  onNotify,
}) {
  const initialTemplate = templates[0] || null;
  const [selectedTemplateId, setSelectedTemplateId] = useState(
    initialTemplate ? String(initialTemplate.id || initialTemplate.name || "0") : ""
  );
  const [recipientEmail, setRecipientEmail] = useState(targetEmail || "");
  const [subjectDirty, setSubjectDirty] = useState(false);
  const [bodyDirty, setBodyDirty] = useState(false);

  const computedSubject = useMemo(() => {
    const chosen = templates.find(
      (t, idx) => String(t.id || t.name || idx) === String(selectedTemplateId)
    );
    const rawSubj =
      getTemplateSubject(chosen) || `Update from ${campaignName || "CRM"}`;
    return applyTemplateMergeTokens(rawSubj, mergeTokens);
  }, [templates, selectedTemplateId, campaignName, mergeTokens]);

  const computedBody = useMemo(() => {
    const chosen = templates.find(
      (t, idx) => String(t.id || t.name || idx) === String(selectedTemplateId)
    );
    const rawBody = getTemplateBody(chosen);
    if (rawBody) {
      return applyTemplateMergeTokens(rawBody, mergeTokens);
    }
    return applyTemplateMergeTokens(
      `Hello {{customer_name}}, regarding {{campaign_name}}.`,
      mergeTokens
    );
  }, [templates, selectedTemplateId, mergeTokens]);

  const [emailSubject, setEmailSubject] = useState(computedSubject);
  const [messageBody, setMessageBody] = useState(computedBody);

  useEffect(() => {
    if (targetEmail && !recipientEmail) {
      setRecipientEmail(targetEmail);
    }
  }, [targetEmail, recipientEmail]);

  useEffect(() => {
    if (!subjectDirty) {
      setEmailSubject(computedSubject);
    }
  }, [computedSubject, subjectDirty]);

  useEffect(() => {
    if (!bodyDirty) {
      setMessageBody(computedBody);
    }
  }, [computedBody, bodyDirty]);

  function handlePickTemplate(nextId) {
    setSelectedTemplateId(nextId);
    setSubjectDirty(false);
    setBodyDirty(false);

    const chosen = templates.find(
      (t, idx) => String(t.id || t.name || idx) === String(nextId)
    );
    if (!chosen) {
      setMessageBody(
        applyTemplateMergeTokens(
          `Hello {{customer_name}}, regarding {{campaign_name}}.`,
          mergeTokens
        )
      );
      return;
    }

    const rawSubj = getTemplateSubject(chosen);
    if (rawSubj) {
      setEmailSubject(applyTemplateMergeTokens(rawSubj, mergeTokens));
    }
    const rawBody = getTemplateBody(chosen);
    setMessageBody(
      applyTemplateMergeTokens(
        rawBody || `Hello {{customer_name}}, regarding {{campaign_name}}.`,
        mergeTokens
      )
    );
  }

  function handleSend() {
    const opened = openLocalChannelApp({
      channel,
      targetPhone,
      recipientEmail,
      emailSubject,
      messageBody,
      mergeTokens,
      campaignName,
      hidePhoneNumbers,
      onNotify,
    });
    if (opened) {
      onClose?.();
    }
  }

  return (
    <div
      style={{
        padding: 12,
        borderRadius: 8,
        border: "1px solid #cbd5e1",
        background: "#f8fafc",
        display: "grid",
        gap: 8,
        maxWidth: 540,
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
        <strong style={{ fontSize: 12.5, color: "#0f172a" }}>
          {channel === "whatsapp"
            ? "WhatsApp Template"
            : channel === "sms"
            ? "Mobile SMS Template"
            : "Email Template"}{" "}
          ({templates.length})
        </strong>
        <button
          type="button"
          onClick={onClose}
          style={{
            border: "none",
            background: "transparent",
            color: "#64748b",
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
          value={selectedTemplateId}
          onChange={(e) => handlePickTemplate(e.target.value)}
          style={{
            padding: "6px 8px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12.5,
          }}
        >
          {templates.length > 0 ? (
            templates.map((tpl, idx) => {
              const idStr = String(tpl.id || tpl.name || idx);
              return (
                <option key={idStr} value={idStr}>
                  {tpl.name || tpl.template_name || `Template ${idx + 1}`}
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
          <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
            <span>Recipient Email</span>
            <input
              type="email"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              placeholder="customer@example.com"
              style={{
                padding: "6px 8px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
              }}
            />
          </label>
          <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
            <span>Subject</span>
            <input
              type="text"
              value={emailSubject}
              onChange={(e) => {
                setSubjectDirty(true);
                setEmailSubject(e.target.value);
              }}
              style={{
                padding: "6px 8px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
              }}
            />
          </label>
        </>
      )}

      <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
        <span>Message Preview</span>
        <textarea
          rows={3}
          value={messageBody}
          onChange={(e) => {
            setBodyDirty(true);
            setMessageBody(e.target.value);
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
            padding: "5px 10px",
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
          onClick={handleSend}
          style={{
            padding: "5px 12px",
            borderRadius: 6,
            border: "1px solid #047857",
            background: "#059669",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          {channel === "whatsapp"
            ? "Open WhatsApp"
            : channel === "sms"
            ? "Send via SMS"
            : "Send via Mail"}
        </button>
      </div>
    </div>
  );
}
