import { maskPhone } from "./queueSelectors";
import { logChannelSend } from "@/lib/logChannelSend";

export function normalizeTokenKey(key) {
  return String(key || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function applyTemplateMergeTokens(text, tokenMap = {}) {
  let out = String(text || "");
  if (!out) return "";

  const normalizedMap = new Map();
  for (const [rawKey, rawVal] of Object.entries(tokenMap || {})) {
    const valStr = rawVal === undefined || rawVal === null ? "" : String(rawVal);
    if (rawKey) {
      normalizedMap.set(String(rawKey).trim().toLowerCase(), valStr);
      const normKey = normalizeTokenKey(rawKey);
      if (normKey && !normalizedMap.has(normKey)) {
        normalizedMap.set(normKey, valStr);
      }
    }
  }

  return out.replace(
    /\{\{\s*([^{}]+?)\s*\}\}|\{\s*([^{}]+?)\s*\}|\[\[\s*([^\[\]]+?)\s*\]\]|%([a-zA-Z0-9_.-]+)%/g,
    (match, k1, k2, k3, k4) => {
      const tokenName = String(k1 || k2 || k3 || k4 || "").trim();
      if (!tokenName) return match;
      const lower = tokenName.toLowerCase();
      const norm = normalizeTokenKey(tokenName);
      if (normalizedMap.has(lower)) return normalizedMap.get(lower);
      if (norm && normalizedMap.has(norm)) return normalizedMap.get(norm);
      return match;
    }
  );
}

export function triggerTelephoneDialer(rawPhone) {
  const cleaned = String(rawPhone || "").replace(/[^+\d]/g, "");
  if (!cleaned || typeof window === "undefined") return false;
  const telHref = `tel:${cleaned}`;
  try {
    const link = document.createElement("a");
    link.href = telHref;
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {
    window.location.href = telHref;
  }
  return true;
}

export function getTemplateSubject(tpl) {
  return (
    tpl?.subject ??
    tpl?.email_subject ??
    tpl?.title ??
    tpl?.template_subject ??
    ""
  );
}

export function getTemplateBody(tpl) {
  return (
    tpl?.body ??
    tpl?.content ??
    tpl?.message ??
    tpl?.text ??
    tpl?.template_body ??
    tpl?.sms_body ??
    tpl?.whatsapp_body ??
    ""
  );
}

export function openLocalChannelApp({
  channel,
  targetPhone,
  recipientEmail,
  emailSubject,
  messageBody,
  mergeTokens,
  campaignName,
  hidePhoneNumbers,
  onNotify,
}) {
  const trimmedMsg = applyTemplateMergeTokens(messageBody.trim(), mergeTokens);
  if (!trimmedMsg) {
    onNotify?.("Please enter a message before sending.");
    return false;
  }
  if (channel === "email" && !String(recipientEmail || "").trim()) {
    onNotify?.("Please enter a recipient email address.");
    return false;
  }
  if (
    (channel === "whatsapp" || channel === "sms") &&
    !String(targetPhone || "").trim()
  ) {
    onNotify?.("No phone number available for this prospect.");
    return false;
  }

  logChannelSend({
    channel,
    leadId: mergeTokens?.lead_id,
    projectId: mergeTokens?.campaign_id,
    source: "pending_calls",
  });

  if (channel === "whatsapp") {
    const digits = String(targetPhone || "").replace(/\D/g, "");
    if (typeof window !== "undefined" && digits) {
      window.open(
        `https://wa.me/${digits}?text=${encodeURIComponent(trimmedMsg)}`,
        "_blank",
        "noopener,noreferrer"
      );
    }
    onNotify?.(
      `Opened WhatsApp for ${
        hidePhoneNumbers ? maskPhone(targetPhone) : targetPhone
      }.`
    );
    return true;
  }

  if (channel === "sms") {
    const cleanedPhone = String(targetPhone || "").replace(/[^+\d]/g, "");
    if (typeof window !== "undefined" && cleanedPhone) {
      window.location.href = `sms:${cleanedPhone}?body=${encodeURIComponent(
        trimmedMsg
      )}`;
    }
    onNotify?.(
      `Opened mobile SMS app for ${
        hidePhoneNumbers ? maskPhone(targetPhone) : targetPhone
      }.`
    );
    return true;
  }

  if (channel === "email") {
    const toAddr = encodeURIComponent(String(recipientEmail || "").trim());
    const subj = encodeURIComponent(
      applyTemplateMergeTokens(
        emailSubject.trim() || `Update from ${campaignName || "CRM"}`,
        mergeTokens
      )
    );
    const body = encodeURIComponent(trimmedMsg);
    if (typeof window !== "undefined") {
      window.location.href = `mailto:${toAddr}?subject=${subj}&body=${body}`;
    }
    onNotify?.(`Opened mail app for ${recipientEmail.trim()}.`);
    return true;
  }

  return false;
}
