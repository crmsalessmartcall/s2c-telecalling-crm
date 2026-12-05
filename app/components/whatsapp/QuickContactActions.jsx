// app/components/whatsapp/QuickContactActions.jsx
"use client";

import { useState } from "react";
import {
  buildWhatsAppUrl,
  isMobileBrowser,
  normalizePhoneForWhatsApp,
  renderWhatsAppTemplate,
} from "@/app/components/whatsapp/whatsappHelpers";

const DEFAULT_TEMPLATE =
  "Hi {{name}}, regarding your inquiry for {{amount}} — please let us know a good time to connect.";

export default function QuickContactActions({
  lead = {},
  templateText = DEFAULT_TEMPLATE,
  useTelephony = false,
  onCallInitiated,
  onWhatsAppOpened,
}) {
  const [copiedNotice, setCopiedNotice] = useState("");

  const renderedMessage = renderWhatsAppTemplate(templateText, lead);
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
        setCopiedNotice("Template copied & WhatsApp opened");
        setTimeout(() => setCopiedNotice(""), 2500);
      }
    } catch {
      // Clipboard permission can fail on some browsers; URL still carries text
    }

    const mobile = isMobileBrowser();
    const url = buildWhatsAppUrl(waPhone, renderedMessage, mobile);

    if (typeof onWhatsAppOpened === "function") {
      onWhatsAppOpened({ lead, message: renderedMessage, phone: waPhone, url });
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
      onCallInitiated({ lead, phone: telPhone, startedAt, mode: useTelephony ? "telephony" : mobile ? "mobile" : "desktop" });
    }

    if (useTelephony) {
      return;
    }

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

      <button
        type="button"
        onClick={handleWhatsAppClick}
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
