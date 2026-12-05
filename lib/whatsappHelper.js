"use client";

export function maskWhatsAppPhone(phone) {
  const raw = String(phone || "");
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function normalizeWhatsAppDigits(phone, defaultCountryCode = "91") {
  const digitsOnly = String(phone || "").replace(/\D/g, "");
  if (!digitsOnly) return "";
  if (digitsOnly.length === 10 && defaultCountryCode) {
    return `${defaultCountryCode}${digitsOnly}`;
  }
  return digitsOnly;
}

export function buildWhatsAppMessage({
  name = "",
  phone = "",
  campaignName = "",
  template = "",
  hidePhoneNumbers = false,
}) {
  const safePhoneForText = hidePhoneNumbers
    ? maskWhatsAppPhone(phone)
    : String(phone || "");
  const baseTemplate =
    String(template || "").trim() ||
    "Hello {{name}}, we are reaching out regarding {{campaign}}.";

  return baseTemplate
    .replace(/\{\{\s*name\s*\}\}/gi, String(name || "there").trim())
    .replace(/\{\{\s*phone\s*\}\}/gi, safePhoneForText)
    .replace(/\{\{\s*maskedPhone\s*\}\}/gi, maskWhatsAppPhone(phone))
    .replace(/\{\{\s*campaign\s*\}\}/gi, String(campaignName || "your inquiry").trim());
}

export function openWhatsAppChat({
  phone,
  name = "",
  campaignName = "",
  template = "",
  hidePhoneNumbers = false,
  defaultCountryCode = "91",
  onNotify,
}) {
  if (hidePhoneNumbers) {
    onNotify?.("WhatsApp direct chat is hidden while phone masking is enabled.");
    return false;
  }

  const normalizedDigits = normalizeWhatsAppDigits(phone, defaultCountryCode);
  if (!normalizedDigits) {
    onNotify?.("No valid phone number available for WhatsApp.");
    return false;
  }

  const text = buildWhatsAppMessage({
    name,
    phone,
    campaignName,
    template,
    hidePhoneNumbers: false,
  });

  const url = `https://wa.me/${normalizedDigits}?text=${encodeURIComponent(text)}`;
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
  return true;
}

export function WhatsAppActionButton({
  phone,
  name = "",
  campaignName = "",
  template = "",
  hidePhoneNumbers = false,
  defaultCountryCode = "91",
  onNotify,
  onAfterOpen,
  disabled = false,
  compact = false,
}) {
  const hasPhone = Boolean(String(phone || "").trim());
  const digits = normalizeWhatsAppDigits(phone, defaultCountryCode);
  const displayPhone = hidePhoneNumbers ? maskWhatsAppPhone(phone) : phone;
  const isBlockedByPrivacy = Boolean(hidePhoneNumbers);
  const isDisabled = disabled || !hasPhone || (!hidePhoneNumbers && !digits);

  function handleClick() {
    if (isDisabled) return;
    if (isBlockedByPrivacy) {
      onNotify?.("WhatsApp direct chat is hidden while phone masking is enabled.");
      return;
    }
    const opened = openWhatsAppChat({
      phone,
      name,
      campaignName,
      template,
      hidePhoneNumbers: false,
      defaultCountryCode,
      onNotify,
    });
    if (opened) {
      onAfterOpen?.(phone);
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isDisabled}
      title={
        isBlockedByPrivacy
          ? "Phone numbers are masked for this campaign"
          : `Message ${displayPhone} on WhatsApp`
      }
      style={{
        padding: compact ? "5px 12px" : "6px 14px",
        borderRadius: 6,
        border: isBlockedByPrivacy ? "1px solid #cbd5e1" : "1px solid #047857",
        background: isBlockedByPrivacy ? "#f1f5f9" : "#10b981",
        color: isBlockedByPrivacy ? "#64748b" : "#ffffff",
        fontWeight: 700,
        fontSize: compact ? 12 : 12.5,
        cursor: isDisabled ? "not-allowed" : "pointer",
        opacity: isDisabled ? 0.65 : 1,
      }}
    >
      {isBlockedByPrivacy
        ? `WhatsApp (${displayPhone}) Hidden`
        : `WhatsApp ${displayPhone}`}
    </button>
  );
}
