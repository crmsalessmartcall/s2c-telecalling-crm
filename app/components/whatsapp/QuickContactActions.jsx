"use client";

import React, { useEffect, useMemo, useState } from "react";
import { buildWhatsAppUrl } from "./whatsappHelpers";

function replacePlaceholders(templateText, lead = {}) {
  const firstName = String(lead.name || lead.full_name || "there").trim().split(/\s+/)[0] || "there";
  const fullName = String(lead.name || lead.full_name || "there").trim() || "there";
  const phone = String(lead.phone || lead.mobile || "").trim();
  const campaignName = String(lead.campaign_name || lead.project_name || "").trim();

  return String(templateText || "")
    .replace(/\{\{\s*name\s*\}\}/gi, fullName)
    .replace(/\{\{\s*first_name\s*\}\}/gi, firstName)
    .replace(/\{\{\s*phone\s*\}\}/gi, phone)
    .replace(/\{\{\s*campaign\s*\}\}/gi, campaignName);
}

export default function QuickContactActions({
  lead = {},
  templates = [],
  hidePhone = false,
  defaultCountryCode = "91",
  onLogActivity = null,
}) {
  const rawPhone = lead?.phone || lead?.mobile || "";
  const hasPhone = Boolean(String(rawPhone || "").replace(/\D/g, ""));

  const availableTemplates = useMemo(
    () => (Array.isArray(templates) ? templates.filter(Boolean) : []),
    [templates]
  );

  const [selectedTemplateId, setSelectedTemplateId] = useState(
    () => availableTemplates[0]?.id || ""
  );
  const [statusMessage, setStatusMessage] = useState("");

  useEffect(() => {
    if (!availableTemplates.length) {
      setSelectedTemplateId("");
      return;
    }
    const stillExists = availableTemplates.some((t) => String(t.id) === String(selectedTemplateId));
    if (!stillExists) {
      setSelectedTemplateId(availableTemplates[0].id);
    }
  }, [availableTemplates, selectedTemplateId]);

  const activeTemplate = useMemo(
    () =>
      availableTemplates.find((t) => String(t.id) === String(selectedTemplateId)) ||
      availableTemplates[0] ||
      null,
    [availableTemplates, selectedTemplateId]
  );

  const handleCallClick = () => {
    if (!hasPhone) {
      setStatusMessage("No valid phone number available for this lead.");
      return;
    }

    const digitsOnly = String(rawPhone).replace(/\D/g, "");
    const telTarget = digitsOnly.length === 10 ? `+${defaultCountryCode}${digitsOnly}` : `+${digitsOnly}`;

    setStatusMessage("");
    if (typeof onLogActivity === "function") {
      onLogActivity({
        type: "call",
        leadId: lead?.id,
        phone: rawPhone,
      });
    }

    window.location.href = `tel:${telTarget}`;
  };

  const handleWhatsAppClick = () => {
    if (!hasPhone) {
      setStatusMessage("No valid WhatsApp phone number available for this lead.");
      return;
    }

    const bodyText = activeTemplate?.body || activeTemplate?.message || activeTemplate?.content || "";
    const resolvedMessage = bodyText ? replacePlaceholders(bodyText, lead) : "";
    const url = buildWhatsAppUrl(rawPhone, resolvedMessage, false, defaultCountryCode);

    if (!url) {
      setStatusMessage("Unable to build WhatsApp link from this phone number.");
      return;
    }

    setStatusMessage("");
    if (typeof onLogActivity === "function") {
      onLogActivity({
        type: "whatsapp",
        leadId: lead?.id,
        templateId: activeTemplate?.id || null,
        phone: rawPhone,
      });
    }

    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {availableTemplates.length > 0 && (
        <select
          value={selectedTemplateId}
          onChange={(e) => {
            setSelectedTemplateId(e.target.value);
            setStatusMessage("");
          }}
          aria-label="Select WhatsApp template"
          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 focus:border-slate-500 focus:outline-none"
        >
          {availableTemplates.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {tpl.name || tpl.title || "Template"}
            </option>
          ))}
        </select>
      )}

      <button
        type="button"
        onClick={handleCallClick}
        disabled={!hasPhone}
        className="rounded bg-slate-800 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {hidePhone ? "Call Lead" : `Call (${rawPhone || "N/A"})`}
      </button>

      <button
        type="button"
        onClick={handleWhatsAppClick}
        disabled={!hasPhone}
        className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
      >
        WhatsApp
      </button>

      {statusMessage && (
        <span className="text-xs text-amber-700" role="status">
          {statusMessage}
        </span>
      )}
    </div>
  );
}
