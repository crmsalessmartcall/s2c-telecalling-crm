"use client";

import { useState } from "react";

function getCustomFields(lead) {
  return lead?.custom_fields && typeof lead.custom_fields === "object"
    ? lead.custom_fields
    : {};
}

export function maskPhoneNumber(phone) {
  const raw = String(phone || "");
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function normalizeDialNumber(phone) {
  const raw = String(phone || "").trim();
  if (!raw) return "";
  const cleaned = raw.replace(/[^\d+]/g, "");
  return cleaned || raw;
}

export function detectMobileDevice() {
  if (typeof navigator === "undefined") return false;
  const ua = String(navigator.userAgent || "").toLowerCase();
  const isTouchMac =
    navigator.platform === "MacIntel" && Number(navigator.maxTouchPoints || 0) > 1;
  return (
    /android|iphone|ipad|ipod|mobile|windows phone|iemobile|opera mini/.test(ua) ||
    isTouchMac
  );
}

export function MobilePhoneCallModal({
  callInfo,
  hidePhoneNumbers = false,
  onClose,
  onNotify,
}) {
  if (!callInfo) return null;

  const displayNumber = hidePhoneNumbers
    ? maskPhoneNumber(callInfo.phone)
    : callInfo.phone || "—";
  const telHref = `tel:${normalizeDialNumber(callInfo.phone)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mobile Phone Call"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "rgba(15, 23, 42, 0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 400,
          borderRadius: 12,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          padding: 18,
          display: "grid",
          gap: 12,
          boxShadow: "0 20px 45px rgba(15, 23, 42, 0.25)",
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
          <strong style={{ fontSize: 15, color: "#0f172a" }}>
            Mobile Call Dialer
          </strong>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "4px 9px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              color: "#334155",
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Close
          </button>
        </div>

        <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.5 }}>
          <div>
            <strong>Prospect:</strong> {callInfo.leadName || "—"}
          </div>
          <div>
            <strong>Number:</strong> {displayNumber}
          </div>
          {callInfo.campaignName && (
            <div>
              <strong>Campaign:</strong> {callInfo.campaignName}
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
          <a
            href={telHref}
            onClick={() => {
              onNotify?.(`Opening phone dialer for ${displayNumber}...`);
            }}
            style={{
              flex: 1,
              textAlign: "center",
              padding: "8px 12px",
              borderRadius: 7,
              border: "1px solid #047857",
              background: "#059669",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              textDecoration: "none",
            }}
          >
            Dial on Phone
          </a>

          <button
            type="button"
            onClick={() => {
              onClose?.();
            }}
            style={{
              padding: "8px 12px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              color: "#0f172a",
              fontWeight: 600,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export function executeTelephonyCall({
  phone,
  lead = null,
  campaign = null,
  profile = null,
  onDialLead,
  onNotify,
  onOpenMobileModal,
}) {
  const normalizedPhone = normalizeDialNumber(phone);
  if (!normalizedPhone) {
    onNotify?.("No valid phone number available to call.");
    return;
  }

  const hidePhone = Boolean(campaign?.hide_phone_numbers);
  const displayPhone = hidePhone ? maskPhoneNumber(normalizedPhone) : normalizedPhone;
  const isMobile = detectMobileDevice();

  if (typeof onDialLead === "function") {
    onDialLead({
      phone: normalizedPhone,
      lead,
      campaign,
      profile,
      isMobile,
    });
  }

  if (isMobile && typeof onOpenMobileModal === "function") {
    onOpenMobileModal({
      phone: normalizedPhone,
      leadName: lead?.name || "",
      campaignName: campaign?.name || campaign?.title || "",
      lead,
      campaign,
    });
    return;
  }

  onNotify?.(`Initiated call for ${lead?.name || displayPhone} (${displayPhone}).`);
}

function buildInterpolatedMessage({
  template,
  lead,
  campaign,
  agentName,
  disposition,
  secondaryDisposition,
  followUpAt,
  remark,
  callFields = [],
}) {
  const cf = getCustomFields(lead);
  const valuesMap = {
    name: lead?.name || "",
    customer_name: lead?.name || "",
    phone: lead?.phone || "",
    email: lead?.email || "",
    source: lead?.source || "",
    status: lead?.status || "",
    disposition: disposition || lead?.disposition || "",
    secondary_disposition:
      secondaryDisposition ||
      lead?.secondary_disposition ||
      lead?.sub_disposition ||
      cf?.secondary_disposition ||
      cf?.sub_disposition ||
      "",
    follow_up_at: followUpAt || lead?.follow_up_at || "",
    remark: remark || cf?.remark || lead?.notes || "",
    notes: remark || lead?.notes || cf?.remark || "",
    amount: lead?.amount ?? cf?.amount ?? "",
    serial_number: lead?.serial_number ?? cf?.serial_number ?? "",
    campaign_name: campaign?.name || campaign?.title || "",
    agent_name: agentName || "",
  };

  for (const field of callFields || []) {
    if (field?.field_key && !(field.field_key in valuesMap)) {
      valuesMap[field.field_key] =
        lead?.[field.field_key] ?? cf?.[field.field_key] ?? "";
    }
  }

  for (const [k, v] of Object.entries(cf)) {
    if (!(k in valuesMap) && v !== null && typeof v !== "object") {
      valuesMap[k] = v;
    }
  }

  return String(template || "").replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, key) => {
    const val = valuesMap[key];
    return val !== undefined && val !== null ? String(val) : "";
  });
}

function pickWhatsAppTemplate(campaign, lead, contextPayload) {
  const cf = getCustomFields(lead);
  const customTpl =
    campaign?.whatsapp_template ||
    cf?.whatsapp_template ||
    "Hello {{name}}, following up regarding {{campaign_name}}.";

  return buildInterpolatedMessage({
    template: customTpl,
    lead,
    campaign,
    ...contextPayload,
  });
}

function pickSmsTemplate(campaign, lead, contextPayload) {
  const cf = getCustomFields(lead);
  const customTpl =
    campaign?.sms_template ||
    cf?.sms_template ||
    "Hi {{name}}, this is {{agent_name}} calling from {{campaign_name}}.";

  return buildInterpolatedMessage({
    template: customTpl,
    lead,
    campaign,
    ...contextPayload,
  });
}

export function CallingChannelBar({
  phone,
  email,
  lead = null,
  campaign = null,
  profile = null,
  agentName = "",
  disposition = "",
  secondaryDisposition = "",
  followUpAt = "",
  remark = "",
  callFields = [],
  forms = [],
  hidePhoneNumbers = false,
  compact = false,
  onDialLead,
  onNotify,
}) {
  const [mobileModalInfo, setMobileModalInfo] = useState(null);

  const normalizedPhone = normalizeDialNumber(phone);
  const targetEmail = String(email || lead?.email || "").trim();

  const contextPayload = {
    agentName,
    disposition,
    secondaryDisposition,
    followUpAt,
    remark,
    callFields,
    forms,
  };

  function handleCallClick(e) {
    e?.stopPropagation?.();
    if (!normalizedPhone) {
      onNotify?.("No phone number available for this prospect.");
      return;
    }
    executeTelephonyCall({
      phone: normalizedPhone,
      lead,
      campaign,
      profile,
      onDialLead,
      onNotify,
      onOpenMobileModal: (info) => setMobileModalInfo(info),
    });
  }

  function handleSmsClick(e) {
    e?.stopPropagation?.();
    if (!normalizedPhone) {
      onNotify?.("No phone number available for SMS.");
      return;
    }
    if (typeof window === "undefined") return;
    const bodyText = encodeURIComponent(
      pickSmsTemplate(campaign, lead, contextPayload)
    );
    window.open(`sms:${normalizedPhone}?body=${bodyText}`, "_blank", "noopener,noreferrer");
    onNotify?.(
      `Prepared SMS for ${hidePhoneNumbers ? maskPhoneNumber(normalizedPhone) : normalizedPhone}.`
    );
  }

  function handleWhatsAppClick(e) {
    e?.stopPropagation?.();
    if (!normalizedPhone) {
      onNotify?.("No phone number available for WhatsApp.");
      return;
    }
    if (typeof window === "undefined") return;
    const digitsOnly = normalizedPhone.replace(/\D/g, "");
    const textEncoded = encodeURIComponent(
      pickWhatsAppTemplate(campaign, lead, contextPayload)
    );
    const waUrl = digitsOnly
      ? `https://wa.me/${digitsOnly}?text=${textEncoded}`
      : `https://wa.me/?text=${textEncoded}`;
    window.open(waUrl, "_blank", "noopener,noreferrer");
    onNotify?.(
      `Opened WhatsApp chat for ${
        hidePhoneNumbers ? maskPhoneNumber(normalizedPhone) : normalizedPhone
      }.`
    );
  }

  function handleEmailClick(e) {
    e?.stopPropagation?.();
    if (!targetEmail) {
      onNotify?.("No email address available for this prospect.");
      return;
    }
    if (typeof window === "undefined") return;
    const subjectText = encodeURIComponent(
      campaign?.name || campaign?.title
        ? `Follow-up: ${campaign.name || campaign.title}`
        : `Follow-up${lead?.name ? ` for ${lead.name}` : ""}`
    );
    const bodyText = encodeURIComponent(
      buildInterpolatedMessage({
        template:
          campaign?.email_template ||
          "Hello {{name}},\n\nThank you for connecting with us.\n\nBest regards,\n{{agent_name}}",
        lead,
        campaign,
        ...contextPayload,
      })
    );
    window.open(
      `mailto:${encodeURIComponent(targetEmail)}?subject=${subjectText}&body=${bodyText}`,
      "_blank",
      "noopener,noreferrer"
    );
    onNotify?.(`Opened mail client for ${targetEmail}.`);
  }

  const btnBaseStyle = {
    padding: compact ? "4px 8px" : "5px 10px",
    borderRadius: 6,
    fontSize: compact ? 11.5 : 12,
    fontWeight: 700,
    cursor: "pointer",
    lineHeight: 1.2,
  };

  return (
    <>
      <MobilePhoneCallModal
        callInfo={mobileModalInfo}
        hidePhoneNumbers={hidePhoneNumbers}
        onClose={() => setMobileModalInfo(null)}
        onNotify={onNotify}
      />

      <div
        style={{
          display: "inline-flex",
          gap: 5,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <button
          type="button"
          onClick={handleCallClick}
          disabled={!normalizedPhone}
          style={{
            ...btnBaseStyle,
            border: "1px solid #1d4ed8",
            background: "#eff6ff",
            color: "#1d4ed8",
            opacity: normalizedPhone ? 1 : 0.5,
          }}
        >
          Call
        </button>

        <button
          type="button"
          onClick={handleSmsClick}
          disabled={!normalizedPhone}
          style={{
            ...btnBaseStyle,
            border: "1px solid #0e7490",
            background: "#ecfeff",
            color: "#0e7490",
            opacity: normalizedPhone ? 1 : 0.5,
          }}
        >
          SMS
        </button>

        <button
          type="button"
          onClick={handleWhatsAppClick}
          disabled={!normalizedPhone}
          style={{
            ...btnBaseStyle,
            border: "1px solid #15803d",
            background: "#f0fdf4",
            color: "#15803d",
            opacity: normalizedPhone ? 1 : 0.5,
          }}
        >
          WhatsApp
        </button>

        <button
          type="button"
          onClick={handleEmailClick}
          disabled={!targetEmail}
          style={{
            ...btnBaseStyle,
            border: "1px solid #4338ca",
            background: "#eef2ff",
            color: "#4338ca",
            opacity: targetEmail ? 1 : 0.5,
          }}
        >
          Email
        </button>
      </div>
    </>
  );
}
