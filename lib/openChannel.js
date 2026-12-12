"use client";
import { detectMobileDevice } from "@/lib/channelCore";

function clickLink(href) {
  const a = document.createElement("a");
  a.href = href;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 500);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// Opens WhatsApp / SMS / Email for the user and returns a short status message.
// Desktop: WhatsApp -> WhatsApp Web, Email -> Gmail compose in a new tab,
// SMS -> tries an installed handler (e.g. Phone Link) and copies the text.
export function openChannelApp({ channel, phone = "", email = "", subject = "", body = "" }) {
  if (typeof window === "undefined") return "";
  const isMobile = Boolean(detectMobileDevice?.());
  const text = String(body || "");

  if (channel === "whatsapp") {
    const digits = String(phone || "").replace(/\D/g, "");
    const url = digits
      ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank", "noopener,noreferrer");
    return "Opened WhatsApp.";
  }

  if (channel === "sms") {
    const cleaned = String(phone || "").replace(/[^+\d]/g, "");
    clickLink(`sms:${cleaned}?body=${encodeURIComponent(text)}`);
    if (!isMobile) {
      copyText(text);
      return "SMS opens on a phone. The message is copied - paste it in your SMS app or Phone Link.";
    }
    return "Opened SMS app.";
  }

  if (channel === "email") {
    const to = String(email || "").trim();
    if (isMobile) {
      const q = new URLSearchParams();
      if (subject) q.set("subject", subject);
      if (text) q.set("body", text);
      const qs = q.toString().replace(/\+/g, "%20");
      clickLink(`mailto:${encodeURIComponent(to)}${qs ? `?${qs}` : ""}`);
      return "Opened mail app.";
    }
    const url =
      "https://mail.google.com/mail/?view=cm&fs=1" +
      `&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
    window.open(url, "_blank", "noopener,noreferrer");
    return "Opened Gmail compose in a new tab.";
  }
  return "";
}
