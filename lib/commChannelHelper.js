"use client";

import { useState } from "react";

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(val) {
  return UUID_REGEX.test(String(val || "").trim());
}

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

export function resolveTemplatePlaceholders(source) {
  const candidate =
    source?.variable_defaults ??
    source?.variable_fallbacks ??
    source?.default_placeholders ??
    source?.fallback_values ??
    source?.fallbacks;

  if (!candidate) return {};
  if (typeof candidate === "string") {
    try {
      const parsed = JSON.parse(candidate);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }
  return typeof candidate === "object" && !Array.isArray(candidate)
    ? candidate
    : {};
}

export function normalizeChannelTemplateRow(row, channel = "email") {
  if (!row || typeof row !== "object") return row;
  const placeholders = resolveTemplatePlaceholders(row);
  const resolvedName = String(row.name || row.template_name || "").trim();
  const resolvedBody = String(
    row.body ?? row.content ?? row.message ?? row.html_body ?? ""
  );
  const isActive =
    row.is_active !== undefined
      ? Boolean(row.is_active)
      : String(row.status || "active").toLowerCase() === "active";

  const base = {
    ...row,
    name: resolvedName,
    template_name: resolvedName,
    body: resolvedBody,
    content: row.content ?? resolvedBody,
    project_id: row.project_id || row.campaign_id || null,
    campaign_id: row.campaign_id || row.project_id || null,
    variable_defaults: placeholders,
    variable_fallbacks: placeholders,
    default_placeholders: placeholders,
    is_active: isActive,
    status: row.status || (isActive ? "active" : "inactive"),
  };

  if (channel === "email") {
    const resolvedReplyTo = String(
      row.reply_to_email || row.reply_to || ""
    ).trim();
    return {
      ...base,
      subject: String(row.subject || "").trim(),
      from_name: String(row.from_name || "").trim(),
      reply_to: resolvedReplyTo,
      reply_to_email: resolvedReplyTo,
    };
  }

  if (channel === "sms") {
    const dltId = String(
      row.dlt_template_id || row.template_id || row.dltTemplateId || ""
    ).trim();
    return {
      ...base,
      sender_id: String(row.sender_id || row.senderId || "").trim(),
      dlt_template_id: dltId,
      template_id: dltId,
    };
  }

  if (channel === "whatsapp") {
    return {
      ...base,
      category: String(row.category || "general").trim() || "general",
    };
  }

  return base;
}

export function interpolateChannelTemplate({
  template,
  lead,
  campaign,
  agentName,
  disposition,
  secondaryDisposition,
  followUpAt,
  remark,
  callFields = [],
  variableDefaults = {},
}) {
  const cf = getCustomFields(lead);
  const valuesMap = {
    ...(variableDefaults && typeof variableDefaults === "object"
      ? variableDefaults
      : {}),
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

  return String(template || "").replace(
    /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g,
    (_, key) => {
      const val = valuesMap[key];
      return val !== undefined && val !== null ? String(val) : "";
    }
  );
}

export function buildCampaignSeedPayloads(globalDefaults, { tenantId, projectId, createdBy = null }) {
  const safeDefaults = globalDefaults || {};
  const tId = isUuid(tenantId) ? String(tenantId).trim() : null;
  const pId = isUuid(projectId) ? String(projectId).trim() : null;
  const cBy = isUuid(createdBy) ? String(createdBy).trim() : null;

  const dispositions = (
    Array.isArray(safeDefaults.dispositions) ? safeDefaults.dispositions : []
  )
    .filter((d) => String(d?.name || "").trim())
    .map((d) => ({
      ...(tId ? { tenant_id: tId } : {}),
      ...(pId ? { project_id: pId, campaign_id: pId } : {}),
      name: String(d.name).trim(),
      secondary_options: Array.isArray(d.secondary_options)
        ? d.secondary_options
        : [],
      requires_followup: Boolean(d.requires_followup),
    }));

  const call_fields = (
    Array.isArray(safeDefaults.call_fields) ? safeDefaults.call_fields : []
  )
    .filter((f) => String(f?.label || f?.name || f?.field_key || f?.key || "").trim())
    .map((f, idx) => {
      const label = String(f.label || f.name || f.field_key || f.key).trim();
      const key = String(
        f.field_key ||
          f.key ||
          label
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_|_$/g, "") ||
          `field_${idx + 1}`
      ).trim();
      return {
        ...(tId ? { tenant_id: tId } : {}),
        ...(pId ? { project_id: pId, campaign_id: pId } : {}),
        key,
        field_key: key,
        label,
        field_type: f.field_type || "text",
        options: Array.isArray(f.options) ? f.options : [],
        is_editable: f.is_editable !== false,
        is_displayed: f.is_displayed !== false,
      };
    });

  const forms = (Array.isArray(safeDefaults.forms) ? safeDefaults.forms : [])
    .filter((fm) => String(fm?.name || "").trim())
    .map((fm) => ({
      ...(tId ? { tenant_id: tId } : {}),
      ...(pId ? { project_id: pId, campaign_id: pId } : {}),
      name: String(fm.name).trim(),
      linked_dispositions: Array.isArray(fm.linked_dispositions)
        ? fm.linked_dispositions
        : [],
      fields: Array.isArray(fm.fields) ? fm.fields : [],
    }));

  const whatsapp_templates = (
    Array.isArray(safeDefaults.whatsapp_templates)
      ? safeDefaults.whatsapp_templates
      : []
  )
    .filter(
      (t) =>
        String(t?.name || t?.template_name || "").trim() &&
        String(t?.body ?? t?.content ?? t?.message ?? "").trim()
    )
    .map((t, idx) => {
      const bodyText = String(t.body ?? t.content ?? t.message ?? "").trim();
      const defaults = resolveTemplatePlaceholders(t);
      return {
        ...(tId ? { tenant_id: tId } : {}),
        ...(pId ? { project_id: pId, campaign_id: pId } : {}),
        name: String(t.name || t.template_name).trim(),
        category: String(t.category || "general").trim() || "general",
        body: bodyText,
        is_default: t.is_default !== undefined ? Boolean(t.is_default) : idx === 0,
        is_active: t.is_active !== false,
        variable_defaults: defaults,
        ...(cBy ? { created_by: cBy } : {}),
      };
    });

  const sms_templates = (
    Array.isArray(safeDefaults.sms_templates) ? safeDefaults.sms_templates : []
  )
    .filter(
      (t) =>
        String(t?.name || t?.template_name || "").trim() &&
        String(t?.body ?? t?.content ?? t?.message ?? "").trim()
    )
    .map((t, idx) => {
      const bodyText = String(t.body ?? t.content ?? t.message ?? "").trim();
      const dltId = String(
        t.dlt_template_id || t.template_id || t.dltTemplateId || ""
      ).trim();
      const defaults = resolveTemplatePlaceholders(t);
      return {
        ...(tId ? { tenant_id: tId } : {}),
        ...(pId ? { project_id: pId, campaign_id: pId } : {}),
        name: String(t.name || t.template_name).trim(),
        sender_id: String(t.sender_id || t.senderId || "").trim(),
        dlt_template_id: dltId,
        template_id: dltId,
        body: bodyText,
        content: bodyText,
        is_default: t.is_default !== undefined ? Boolean(t.is_default) : idx === 0,
        is_active: t.is_active !== false,
        status: String(t.status || "active").trim(),
        variable_defaults: defaults,
        fallback_values: defaults,
        ...(cBy ? { created_by: cBy } : {}),
      };
    });

  const email_templates = (
    Array.isArray(safeDefaults.email_templates)
      ? safeDefaults.email_templates
      : []
  )
    .filter(
      (t) =>
        String(t?.name || t?.template_name || "").trim() &&
        String(t?.body ?? t?.content ?? t?.message ?? t?.html_body ?? "").trim()
    )
    .map((t, idx) => {
      const bodyText = String(
        t.body ?? t.content ?? t.message ?? t.html_body ?? ""
      ).trim();
      const replyTo = String(t.reply_to_email || t.reply_to || "").trim();
      const defaults = resolveTemplatePlaceholders(t);
      return {
        ...(tId ? { tenant_id: tId } : {}),
        ...(pId ? { project_id: pId, campaign_id: pId } : {}),
        name: String(t.name || t.template_name).trim(),
        from_name: String(t.from_name || "").trim(),
        reply_to_email: replyTo,
        reply_to: replyTo,
        subject:
          String(t.subject || "").trim() ||
          `Update from ${String(t.name || t.template_name).trim()}`,
        body: bodyText,
        content: bodyText,
        is_default: t.is_default !== undefined ? Boolean(t.is_default) : idx === 0,
        is_active: t.is_active !== false,
        status: String(t.status || "active").trim(),
        variable_defaults: defaults,
        fallback_values: defaults,
        ...(cBy ? { created_by: cBy } : {}),
      };
    });

  return {
    dispositions,
    call_fields,
    forms,
    whatsapp_templates,
    sms_templates,
    email_templates,
  };
}

export async function seedCampaignFromGlobalDefaults({
  supabase,
  globalDefaults,
  tenantId,
  projectId,
  createdBy = null,
  insertRowFn,
}) {
  if (!supabase || !isUuid(projectId)) {
    return {
      ok: false,
      seeded: {
        dispositions: 0,
        call_fields: 0,
        forms: 0,
        whatsapp_templates: 0,
        sms_templates: 0,
        email_templates: 0,
      },
    };
  }

  const payloads = buildCampaignSeedPayloads(globalDefaults, {
    tenantId,
    projectId,
    createdBy,
  });

  const runBatch = async (table, rows) => {
    let inserted = 0;
    for (const row of rows) {
      if (typeof insertRowFn === "function") {
        const res = await insertRowFn(table, row);
        if (!res?.error) inserted += 1;
      } else {
        const res = await supabase.from(table).insert(row);
        if (!res?.error) inserted += 1;
      }
    }
    return inserted;
  };

  const [
    dispCount,
    fieldCount,
    formCount,
    waCount,
    smsCount,
    emailCount,
  ] = await Promise.all([
    runBatch("dispositions", payloads.dispositions),
    runBatch("call_fields", payloads.call_fields),
    runBatch("campaign_forms", payloads.forms),
    runBatch("campaign_whatsapp_templates", payloads.whatsapp_templates),
    runBatch("campaign_sms_templates", payloads.sms_templates),
    runBatch("campaign_email_templates", payloads.email_templates),
  ]);

  return {
    ok: true,
    seeded: {
      dispositions: dispCount,
      call_fields: fieldCount,
      forms: formCount,
      whatsapp_templates: waCount,
      sms_templates: smsCount,
      email_templates: emailCount,
    },
  };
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

function pickWhatsAppTemplate(campaign, lead, contextPayload) {
  const cf = getCustomFields(lead);
  const customTpl =
    campaign?.whatsapp_template ||
    cf?.whatsapp_template ||
    "Hello {{name}}, following up regarding {{campaign_name}}.";

  return interpolateChannelTemplate({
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

  return interpolateChannelTemplate({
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
      interpolateChannelTemplate({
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
