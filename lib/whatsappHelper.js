"use client";

import { useEffect, useMemo, useState } from "react";

export const DEFAULT_WHATSAPP_TEMPLATES = [
  {
    id: "tpl-prospect-intro",
    name: "Prospect Browse — Intro & Walkthrough",
    category: "Prospect Browse",
    body: "Hi {{customer_name}}, I'm {{agent_name}} from {{campaign_name}}. We saw your inquiry ({{source}} / {{upload_type}}, Ref: {{lead_id}}) and wanted to share details for {{phone}}. Note: {{remark}}. Shall we connect for a quick call?",
  },
  {
    id: "tpl-pending-followup",
    name: "Pending Call — Follow-Up Reminder",
    category: "Pending Calls",
    body: "Hello {{customer_name}}, this is {{agent_name}} regarding your pending call for {{campaign_name}} (Status: {{status}}, Follow-up: {{follow_up_at}}, Disposition: {{disposition}}). Last remark: {{remark}}. Callback: {{callback_number}}.",
  },
  {
    id: "tpl-dialer-summary",
    name: "Dialer — Post-Call Summary",
    category: "Dialer",
    body: "Hi {{customer_name}}, thanks for speaking with {{agent_name}} on {{phone}} for {{campaign_name}}. Disposition: {{disposition}}{{secondary_disposition_suffix}} | Next Follow-up: {{follow_up_at}} | Remark: {{remark}}.",
  },
];

function formatDateTimeSafe(val) {
  if (!val) return "";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString();
}

export function buildTemplateContext({
  lead = {},
  campaign = null,
  agentName = "",
  phone = "",
  disposition = "",
  secondaryDisposition = "",
  followUpAt = "",
  remark = "",
  callbackNumber = "",
}) {
  const cf =
    lead?.custom_fields && typeof lead.custom_fields === "object"
      ? lead.custom_fields
      : {};
  const formData =
    cf?.call_form_data && typeof cf.call_form_data === "object"
      ? cf.call_form_data
      : cf?.form_responses && typeof cf.form_responses === "object"
      ? cf.form_responses
      : {};

  const resolvedPhone = String(phone || lead?.phone || "").trim();
  const resolvedName = String(lead?.name || "Customer").trim();
  const resolvedCampaign = String(
    campaign?.name || lead?.campaign_name || lead?.project_name || "Campaign"
  ).trim();
  const resolvedDisposition = String(disposition || lead?.disposition || "").trim();
  const resolvedSecondary = String(
    secondaryDisposition ||
      lead?.secondary_disposition ||
      lead?.sub_disposition ||
      cf?.secondary_disposition ||
      ""
  ).trim();
  const resolvedFollowUp = formatDateTimeSafe(followUpAt || lead?.follow_up_at || "");
  const resolvedRemark = String(
    remark || cf?.remark || lead?.notes || ""
  ).trim();

  const baseVars = {
    customer_name: resolvedName,
    name: resolvedName,
    phone: resolvedPhone,
    campaign_name: resolvedCampaign,
    campaign: resolvedCampaign,
    campaign_id: String(campaign?.id || lead?.project_id || lead?.campaign_id || ""),
    lead_id: String(lead?.id || ""),
    agent_name: String(agentName || "Team").trim(),
    status: String(lead?.status || "new"),
    disposition: resolvedDisposition || "—",
    secondary_disposition: resolvedSecondary || "—",
    secondary_disposition_suffix: resolvedSecondary ? ` (${resolvedSecondary})` : "",
    follow_up_at: resolvedFollowUp || "Not scheduled",
    remark: resolvedRemark || "—",
    callback_number: String(callbackNumber || campaign?.callback_number || "").trim(),
    source: String(lead?.source || cf?.source || "—"),
    upload_type: String(lead?.upload_type || cf?.upload_type || "—"),
    created_at: formatDateTimeSafe(lead?.created_at || ""),
    amount: String(lead?.amount ?? cf?.amount ?? ""),
    serial_number: String(lead?.serial_number ?? cf?.serial_number ?? ""),
    ...formData,
    ...cf,
  };

  return baseVars;
}

export function renderTemplateText(templateBody, vars = {}) {
  return String(templateBody || "").replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, key) => {
    const val = vars[key];
    return val !== undefined && val !== null && String(val).trim() !== ""
      ? String(val)
      : "";
  });
}

function normalizeWhatsAppDigits(rawPhone) {
  return String(rawPhone || "").replace(/\D/g, "");
}

export function WhatsAppTemplateModal({
  open,
  onClose,
  phone,
  lead,
  campaign,
  agentName,
  disposition,
  secondaryDisposition,
  followUpAt,
  remark,
  templates = [],
  onSent,
  onNotify,
}) {
  const availableTemplates = useMemo(() => {
    const list = Array.isArray(templates) && templates.length > 0 ? templates : [];
    const merged = [...list];
    for (const def of DEFAULT_WHATSAPP_TEMPLATES) {
      if (!merged.some((t) => (t.id || t.name) === (def.id || def.name))) {
        merged.push(def);
      }
    }
    return merged;
  }, [templates]);

  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [customMessage, setCustomMessage] = useState("");

  const vars = useMemo(
    () =>
      buildTemplateContext({
        lead,
        campaign,
        agentName,
        phone,
        disposition,
        secondaryDisposition,
        followUpAt,
        remark,
      }),
    [
      lead,
      campaign,
      agentName,
      phone,
      disposition,
      secondaryDisposition,
      followUpAt,
      remark,
    ]
  );

  useEffect(() => {
    if (!open) return;
    const firstId =
      availableTemplates[0]?.id || availableTemplates[0]?.name || "tpl-prospect-intro";
    setSelectedTemplateId(firstId);
    const firstTpl = availableTemplates[0];
    setCustomMessage(
      renderTemplateText(firstTpl?.body || firstTpl?.message || firstTpl?.text || "", vars)
    );
  }, [open, availableTemplates, vars]);

  if (!open) return null;

  const activeTemplate =
    availableTemplates.find((t) => String(t.id || t.name) === String(selectedTemplateId)) ||
    availableTemplates[0];

  function handleSelectTemplate(nextId) {
    setSelectedTemplateId(nextId);
    const chosen = availableTemplates.find((t) => String(t.id || t.name) === String(nextId));
    const rawBody = chosen?.body || chosen?.message || chosen?.text || "";
    setCustomMessage(renderTemplateText(rawBody, vars));
  }

  function handleSendWhatsApp(e) {
    e?.preventDefault?.();
    const digits = normalizeWhatsAppDigits(phone);
    if (!digits) {
      onNotify?.("Valid phone number is required to send WhatsApp.");
      return;
    }
    const textToSend = String(customMessage || "").trim();
    const url = `https://wa.me/${digits}${
      textToSend ? `?text=${encodeURIComponent(textToSend)}` : ""
    }`;
    window.open(url, "_blank", "noopener,noreferrer");
    onSent?.({
      phone: String(phone || "").trim(),
      template: activeTemplate,
      message: textToSend,
    });
    onNotify?.(
      `Opened WhatsApp using template "${activeTemplate?.name || "Selected Template"}".`
    );
    onClose?.();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Choose WhatsApp Template"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        zIndex: 9999,
      }}
      onClick={onClose}
    >
      <form
        onSubmit={handleSendWhatsApp}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 540,
          background: "#ffffff",
          borderRadius: 12,
          border: "1px solid #cbd5e1",
          padding: 18,
          display: "grid",
          gap: 14,
          boxShadow: "0 20px 40px rgba(15, 23, 42, 0.2)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong style={{ fontSize: 15, color: "#0f172a" }}>
            Send WhatsApp to {vars.customer_name} ({phone})
          </strong>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: "none",
              background: "transparent",
              fontSize: 16,
              cursor: "pointer",
              color: "#64748b",
            }}
          >
            ✕
          </button>
        </div>

        <label style={{ display: "grid", gap: 6, fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
          <span>Select WhatsApp Template ({availableTemplates.length} available)</span>
          <select
            value={selectedTemplateId}
            onChange={(e) => handleSelectTemplate(e.target.value)}
            style={{
              padding: "8px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            {availableTemplates.map((tpl) => {
              const id = tpl.id || tpl.name;
              const label = tpl.name || tpl.title || id;
              return (
                <option key={id} value={id}>
                  {label}
                  {tpl.category ? ` (${tpl.category})` : ""}
                </option>
              );
            })}
          </select>
        </label>

        <label style={{ display: "grid", gap: 6, fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
          <span>Message Preview (Fields Auto-Filled)</span>
          <textarea
            rows={5}
            value={customMessage}
            onChange={(e) => setCustomMessage(e.target.value)}
            style={{
              width: "100%",
              padding: "8px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              fontSize: 13,
              lineHeight: 1.45,
              boxSizing: "border-box",
            }}
          />
        </label>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "7px 14px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              color: "#334155",
              fontWeight: 600,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            style={{
              padding: "7px 16px",
              borderRadius: 7,
              border: "1px solid #15803d",
              background: "#16a34a",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            Send on WhatsApp
          </button>
        </div>
      </form>
    </div>
  );
}

export function WhatsAppActionButton({
  phone,
  name,
  lead,
  campaign,
  campaignName,
  agentName,
  disposition,
  secondaryDisposition,
  followUpAt,
  remark,
  templates = [],
  hidePhoneNumbers = false,
  onNotify,
  compact = false,
}) {
  const [modalOpen, setModalOpen] = useState(false);
  if (!phone) return null;

  const displayPhone = hidePhoneNumbers ? "****" : phone;
  const resolvedLead = lead || { name };
  const resolvedCampaign = campaign || (campaignName ? { name: campaignName } : null);
  const templateList =
    Array.isArray(templates) && templates.length > 0
      ? templates
      : Array.isArray(resolvedCampaign?.whatsapp_templates)
      ? resolvedCampaign.whatsapp_templates
      : resolvedCampaign?.whatsapp_template
      ? [
          typeof resolvedCampaign.whatsapp_template === "string"
            ? {
                id: "campaign-default",
                name: "Campaign Template",
                body: resolvedCampaign.whatsapp_template,
              }
            : resolvedCampaign.whatsapp_template,
        ]
      : [];

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e?.preventDefault?.();
          e?.stopPropagation?.();
          setModalOpen(true);
        }}
        style={{
          padding: compact ? "5px 11px" : "6px 14px",
          borderRadius: 6,
          border: "1px solid #15803d",
          background: "#ecfdf5",
          color: "#15803d",
          fontWeight: 700,
          fontSize: compact ? 12 : 12.5,
          cursor: "pointer",
        }}
      >
        WhatsApp {displayPhone}
      </button>

      <WhatsAppTemplateModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        phone={phone}
        lead={resolvedLead}
        campaign={resolvedCampaign}
        agentName={agentName}
        disposition={disposition}
        secondaryDisposition={secondaryDisposition}
        followUpAt={followUpAt}
        remark={remark}
        templates={templateList}
        onNotify={onNotify}
      />
    </>
  );
}
