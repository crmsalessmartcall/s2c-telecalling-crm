// app/components/whatsapp/whatsappHelpers.js

export function normalizePhoneForWhatsApp(rawPhone, defaultCountryCode = "91") {
  const digits = String(rawPhone || "").replace(/\D+/g, "");
  if (!digits) return "";
  if (digits.length === 10 && defaultCountryCode) {
    return `${defaultCountryCode}${digits}`;
  }
  if (digits.startsWith("0") && digits.length === 11 && defaultCountryCode) {
    return `${defaultCountryCode}${digits.slice(1)}`;
  }
  return digits;
}

export function renderWhatsAppTemplate(templateText = "", lead = {}) {
  const custom =
    lead?.custom_fields && typeof lead.custom_fields === "object" ? lead.custom_fields : {};
  const formData =
    lead?.form_data && typeof lead.form_data === "object" ? lead.form_data : {};

  const variables = {
    name: lead?.name || lead?.full_name || "Customer",
    phone: lead?.phone || "",
    email: lead?.email || "",
    company: lead?.company || custom.company || "",
    amount: lead?.amount ?? custom.amount ?? formData.amount ?? "",
    status: lead?.status || "",
    source: lead?.source || "",
    ...formData,
    ...custom,
  };

  return String(templateText || "").replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, key) => {
    const val = variables[key];
    return val === undefined || val === null ? "" : String(val);
  });
}

export function isMobileBrowser() {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isSmallViewport = window.innerWidth <= 768;
  return /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(ua) || isSmallViewport;
}

export function buildWhatsAppUrl(phone, message, forceMobile = false) {
  const cleanPhone = normalizePhoneForWhatsApp(phone);
  const encodedText = encodeURIComponent(String(message || ""));
  if (forceMobile || isMobileBrowser()) {
    return `https://wa.me/${cleanPhone}?text=${encodedText}`;
  }
  return `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${encodedText}`;
}
