export function normalizePhoneForWhatsApp(rawPhone, defaultCountryCode = "91") {
  const digitsOnly = String(rawPhone || "").replace(/\D/g, "");
  if (!digitsOnly) return "";

  if (digitsOnly.length === 10 && defaultCountryCode) {
    return `${defaultCountryCode}${digitsOnly}`;
  }

  return digitsOnly;
}

export function buildWhatsAppUrl(
  phone,
  message = "",
  forceMobile = false,
  defaultCountryCode = "91"
) {
  const normalizedPhone = normalizePhoneForWhatsApp(phone, defaultCountryCode);
  if (!normalizedPhone) return "";

  const encodedText = message ? `?text=${encodeURIComponent(message)}` : "";
  if (forceMobile) {
    return `https://wa.me/${normalizedPhone}${encodedText}`;
  }

  return `https://api.whatsapp.com/send?phone=${normalizedPhone}${encodedText}`;
}
