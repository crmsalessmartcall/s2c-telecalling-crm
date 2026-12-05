"use client";

import { useEffect, useMemo, useState } from "react";
import {
  buildWhatsAppUrl,
  isMobileBrowser,
  normalizePhoneForWhatsApp,
  renderWhatsAppTemplate,
} from "@/app/components/whatsapp/whatsappHelpers";

const FALLBACK_TEMPLATE = {
  id: "__default__",
  name: "Standard Greeting",
  body: "Hi {{name}}, regarding your inquiry for {{amount}} — please let us know a good time to connect.",
};

export default function QuickContactActions({
  lead = {},
  templates = [],
  useTelephony = false,
  onCallInitiated,
  onWhatsAppOpened,
}) {
  const campaignTemplates = useMemo(() => {
    const pid = String(lead?.project_id || "");
    const scoped = (templates || []).filter(
      (t) => !pid || !t.project_id || String(t.project_id) === pid
    );
    return scoped.length > 0 ? scoped : [FALLBACK_TEMPLATE];
  }, [templates, lead?.project_id]);

  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [copiedNotice, setCopiedNotice] = useState("");

  useEffect(() => {
    const def = campaignTemplates.find((t) => t.is_default) || campaignTemplates[0];
    if (def && !campaignTemplates.some((t) => String(t.id) === String(selectedTemplateId))) {
      setSelectedTemplateId(String(def.id));
    }
  }, [campaignTemplates, selectedTemplateId]);

  const activeTemplate = useMemo(
    () =>
      campaignTemplates.find((t) => String(t.id) === String(selectedTemplateId)) ||
      campaignTemplates[0] ||
      FALLBACK_TEMPLATE,
    [campaignTemplates, selectedTemplateId]
  );

  const renderedMessage = useMemo(
    () => renderWhatsAppTemplate(activeTemplate.body, lead),
    [activeTemplate.body, lead]
  );

  const waPhone = normalizePhoneForWhatsApp(lead?.phone);
  const telPhone = String(lead?.phone || "").replace(/[^+\d]/g, "");

  async function handleWhatsAppClick() {
    if (!waPhone) {
      alert("Valid customer phone number is missing.");
      return;
    }

    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(renderedMessage);
        setCopiedNotice("Copied & opened");
        setTimeout(() => setCopiedNotice(""), 2500);
      }
    } catch {
      // Clipboard may be blocked on some mobile browsers; wa.me URL still carries text
    }

    const mobile = isMobileBrowser();
    const url = buildWhatsAppUrl(waPhone, renderedMessage, mobile);

    if (typeof onWhatsAppOpened === "function") {
      onWhatsAppOpened({
        lead,
        template: activeTemplate,
        message: renderedMessage,
        phone: waPhone,
        url,
      });
    }

    if (mobile) {
      window.location.href = url;
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  function handleCallClick() {
    if (!telPhone) {
      alert("Customer phone number is missing.");
      return;
    }

    const startedAt = new Date().toISOString();
    const mobile = isMobileBrowser();

    if (typeof onCallInitiated === "function") {
      onCallInitiated({
        lead,
        phone: telPhone,
        startedAt,
        mode: useTelephony ? "telephony" : mobile ? "mobile" : "desktop",
      });
    }

    if (useTelephony) return;

    if (mobile) {
      window.location.href = `tel:${telPhone}`;
    } else {
      alert(`Laptop detected: Please call ${telPhone} (${lead?.name || "Customer"}) from your mobile phone.`);
    }
  }

  return (
    <div style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <button
        type="button"
        onClick={handleCallClick}
        style={{
          padding: "6px 12px",
          borderRadius: 7,
          border: "1px solid #1d4ed8",
          background: "#2563eb",
          color: "#ffffff",
          fontWeight: 700,
          fontSize: 12.5,
          cursor: "pointer",
        }}
      >
        📞 Call
      </button>

      {campaignTemplates.length > 1 && (
        <select
          value={String(activeTemplate.id)}
          onChange={(e) => setSelectedTemplateId(e.target.value)}
          title="Select WhatsApp Template"
          style={{
            padding: "5px 8px",
            borderRadius: 7,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12,
            maxWidth: 165,
          }}
        >
          {campaignTemplates.map((tpl) => (
            <option key={tpl.id} value={String(tpl.id)}>
              {tpl.name}
            </option>
          ))}
        </select>
      )}

      <button
        type="button"
        onClick={handleWhatsAppClick}
        title={renderedMessage}
        style={{
          padding: "6px 12px",
          borderRadius: 7,
          border: "1px solid #15803d",
          background: "#16a34a",
          color: "#ffffff",
          fontWeight: 700,
          fontSize: 12.5,
          cursor: "pointer",
        }}
      >
        💬 WhatsApp
      </button>

      {copiedNotice && (
        <span style={{ fontSize: 11.5, color: "#15803d", fontWeight: 600 }}>{copiedNotice}</span>
      )}
    </div>
  );
}
