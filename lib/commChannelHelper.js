"use client";

import { useEffect, useMemo, useState } from "react";
import {
  BASE_VARIABLE_DEFINITIONS,
  DEFAULT_CHANNEL_TEMPLATES,
  DEFAULT_VARIABLE_PLACEHOLDERS,
  DEFAULT_WHATSAPP_TEMPLATES,
  UUID_REGEX,
  buildCampaignSeedPayloads,
  buildTemplateContext,
  detectMobileDevice,
  formatDateTimeSafe,
  getAllowedTemplateVariables,
  getCustomFields,
  interpolateChannelTemplate,
  isUuid,
  maskPhoneNumber,
  normalizeChannelTemplateRow,
  normalizeDialNumber,
  normalizePhoneDigits,
  renderTemplateText,
  resolveTemplatePlaceholders,
  seedCampaignFromGlobalDefaults,
} from "./channelCore";

// Re-export core helpers so existing client imports keep working.
export {
  BASE_VARIABLE_DEFINITIONS,
  DEFAULT_CHANNEL_TEMPLATES,
  DEFAULT_VARIABLE_PLACEHOLDERS,
  DEFAULT_WHATSAPP_TEMPLATES,
  UUID_REGEX,
  buildCampaignSeedPayloads,
  buildTemplateContext,
  detectMobileDevice,
  formatDateTimeSafe,
  getAllowedTemplateVariables,
  getCustomFields,
  interpolateChannelTemplate,
  isUuid,
  maskPhoneNumber,
  normalizeChannelTemplateRow,
  normalizeDialNumber,
  normalizePhoneDigits,
  renderTemplateText,
  resolveTemplatePlaceholders,
  seedCampaignFromGlobalDefaults,
};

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
  const displayPhone = hidePhone
    ? maskPhoneNumber(normalizedPhone)
    : normalizedPhone;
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

  onNotify?.(
    `Initiated call for ${lead?.name || displayPhone} (${displayPhone}).`
  );
}

export function ChannelTemplateVariableConfigurator({
  callFields = [],
  forms = [],
  campaign = null,
  channel = "whatsapp",
  variableDefaults = {},
  onChangeVariableDefaults,
  onInsertVariable,
}) {
  const [filterText, setFilterText] = useState("");

  const variables = useMemo(
    () =>
      getAllowedTemplateVariables({
        callFields,
        forms,
        campaign,
        channel,
        customDefaults: variableDefaults,
      }),
    [callFields, forms, campaign, channel, variableDefaults]
  );

  const filteredVariables = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return variables;
    return variables.filter(
      (v) =>
        v.key.toLowerCase().includes(q) ||
        v.token.toLowerCase().includes(q) ||
        v.label.toLowerCase().includes(q) ||
        v.sourceType.toLowerCase().includes(q)
    );
  }, [variables, filterText]);

  function handleDefaultChange(key, nextDefault) {
    onChangeVariableDefaults?.({
      ...(variableDefaults || {}),
      [key]: nextDefault,
    });
  }

  return (
    <div
      style={{
        border: "1px solid #cbd5e1",
        borderRadius: 10,
        background: "#f8fafc",
        padding: 14,
        display: "grid",
        gap: 10,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div>
          <strong style={{ fontSize: 13.5, color: "#0f172a" }}>
            Allowed Template Variables &amp; Default Placeholders
          </strong>
          <div style={{ fontSize: 12, color: "#475569" }}>
            Click a variable to insert it into your template. If a lead&apos;s
            value is blank, its default placeholder is used (or left empty if no
            default is set).
          </div>
        </div>
        <input
          type="text"
          placeholder="Search variables..."
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          style={{
            padding: "5px 10px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12.5,
            minWidth: 180,
          }}
        />
      </div>

      <div
        style={{
          overflowX: "auto",
          background: "#ffffff",
          borderRadius: 8,
          border: "1px solid #e2e8f0",
        }}
      >
        <table
          style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}
        >
          <thead>
            <tr
              style={{
                background: "#f1f5f9",
                borderBottom: "1px solid #e2e8f0",
                textAlign: "left",
              }}
            >
              <th style={{ padding: "8px 10px" }}>Variable</th>
              <th style={{ padding: "8px 10px" }}>Field / Source</th>
              <th style={{ padding: "8px 10px" }}>
                Default Placeholder (If Blank)
              </th>
              <th style={{ padding: "8px 10px", textAlign: "right" }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredVariables.map((item, idx) => (
              <tr
                key={item.key}
                style={{
                  borderBottom:
                    idx < filteredVariables.length - 1
                      ? "1px solid #f1f5f9"
                      : "none",
                }}
              >
                <td
                  style={{
                    padding: "8px 10px",
                    fontFamily: "monospace",
                    fontWeight: 700,
                    color: "#0f766e",
                  }}
                >
                  {item.token}
                </td>
                <td style={{ padding: "8px 10px", color: "#334155" }}>
                  <div>{item.label}</div>
                  <div style={{ fontSize: 11, color: "#64748b" }}>
                    {item.sourceType}
                  </div>
                </td>
                <td style={{ padding: "8px 10px" }}>
                  <input
                    type="text"
                    placeholder="Leave blank if none"
                    value={item.defaultValue}
                    onChange={(e) =>
                      handleDefaultChange(item.key, e.target.value)
                    }
                    style={{
                      width: "100%",
                      maxWidth: 220,
                      padding: "5px 8px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      fontSize: 12,
                    }}
                  />
                </td>
                <td style={{ padding: "8px 10px", textAlign: "right" }}>
                  {onInsertVariable && (
                    <button
                      type="button"
                      onClick={() => onInsertVariable(item.token)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 6,
                        border: "1px solid #0f766e",
                        background: "#f0fdfa",
                        color: "#0f766e",
                        fontWeight: 700,
                        fontSize: 11.5,
                        cursor: "pointer",
                      }}
                    >
                      + Insert
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {filteredVariables.length === 0 && (
              <tr>
                <td
                  colSpan="4"
                  style={{ padding: 14, textAlign: "center", color: "#64748b" }}
                >
                  No matching variables found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const WhatsAppTemplateVariableConfigurator =
  ChannelTemplateVariableConfigurator;

function collectChannelTemplateCandidates({
  channel = "whatsapp",
  templates = [],
  campaign = null,
}) {
  const ch = String(channel || "whatsapp").toLowerCase();
  const list = Array.isArray(templates) && templates.length > 0 ? templates : [];
  const merged = [...list];

  const campaignListKey =
    ch === "sms"
      ? "sms_templates"
      : ch === "email"
      ? "email_templates"
      : "whatsapp_templates";
  const campaignSingleKey =
    ch === "sms"
      ? "sms_template"
      : ch === "email"
      ? "email_template"
      : "whatsapp_template";

  if (merged.length === 0 && Array.isArray(campaign?.[campaignListKey])) {
    merged.push(...campaign[campaignListKey]);
  }
  if (merged.length === 0 && campaign?.[campaignSingleKey]) {
    const rawSingle = campaign[campaignSingleKey];
    merged.push(
      typeof rawSingle === "string"
        ? { id: `${ch}-campaign-default`, name: "Campaign Template", body: rawSingle }
        : rawSingle
    );
  }

  const defaults =
    DEFAULT_CHANNEL_TEMPLATES[ch] || DEFAULT_CHANNEL_TEMPLATES.whatsapp;
  for (const def of defaults) {
    if (!merged.some((t) => (t?.id || t?.name) === (def?.id || def?.name))) {
      merged.push(def);
    }
  }

  return merged;
}

export function ChannelTemplateModal({
  open,
  onClose,
  channel = "whatsapp",
  phone = "",
  email = "",
  lead = null,
  campaign = null,
  agentName = "",
  disposition = "",
  secondaryDisposition = "",
  followUpAt = "",
  remark = "",
  callbackNumber = "",
  templates = [],
  callFields = [],
  forms = [],
  variableDefaults = {},
  onSent,
  onNotify,
}) {
  const ch = String(channel || "whatsapp").toLowerCase();

  const availableTemplates = useMemo(
    () =>
      collectChannelTemplateCandidates({
        channel: ch,
        templates,
        campaign,
      }),
    [ch, templates, campaign]
  );

  const allowedVars = useMemo(
    () =>
      getAllowedTemplateVariables({
        callFields,
        forms,
        campaign,
        channel: ch,
        customDefaults: {
          ...variableDefaults,
          ...(campaign?.[`${ch}_variable_defaults`] || {}),
          ...(campaign?.whatsapp_variable_defaults || {}),
        },
      }),
    [callFields, forms, campaign, ch, variableDefaults]
  );

  const allowedKeys = useMemo(
    () => allowedVars.map((v) => v.key),
    [allowedVars]
  );

  const mergedDefaults = useMemo(() => {
    const out = { ...DEFAULT_VARIABLE_PLACEHOLDERS };
    for (const v of allowedVars) {
      out[v.key] = v.defaultValue;
    }
    return out;
  }, [allowedVars]);

  const vars = useMemo(
    () =>
      buildTemplateContext({
        lead,
        campaign,
        agentName,
        phone,
        email,
        disposition,
        secondaryDisposition,
        followUpAt,
        remark,
        callbackNumber,
      }),
    [
      lead,
      campaign,
      agentName,
      phone,
      email,
      disposition,
      secondaryDisposition,
      followUpAt,
      remark,
      callbackNumber,
    ]
  );

  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [subjectValue, setSubjectValue] = useState("");
  const [customMessage, setCustomMessage] = useState("");

  useEffect(() => {
    if (!open) return;
    const firstTpl = availableTemplates[0];
    const firstId = firstTpl?.id || firstTpl?.name || `${ch}-default`;
    setSelectedTemplateId(firstId);
    setSubjectValue(
      renderTemplateText(
        firstTpl?.subject ||
          (vars.campaign_name
            ? `Follow-up: ${vars.campaign_name}`
            : `Follow-up${vars.customer_name ? ` for ${vars.customer_name}` : ""}`),
        vars,
        { allowedKeys, defaultValues: mergedDefaults }
      )
    );
    setCustomMessage(
      renderTemplateText(
        firstTpl?.body || firstTpl?.message || firstTpl?.content || firstTpl?.text || "",
        vars,
        { allowedKeys, defaultValues: mergedDefaults }
      )
    );
  }, [open, availableTemplates, vars, allowedKeys, mergedDefaults, ch]);

  if (!open) return null;

  const activeTemplate =
    availableTemplates.find(
      (t) => String(t?.id || t?.name) === String(selectedTemplateId)
    ) || availableTemplates[0];

  function handleSelectTemplate(nextId) {
    setSelectedTemplateId(nextId);
    const chosen = availableTemplates.find(
      (t) => String(t?.id || t?.name) === String(nextId)
    );
    const rawBody =
      chosen?.body || chosen?.message || chosen?.content || chosen?.text || "";
    const rawSubject =
      chosen?.subject ||
      (vars.campaign_name
        ? `Follow-up: ${vars.campaign_name}`
        : `Follow-up${vars.customer_name ? ` for ${vars.customer_name}` : ""}`);
    setSubjectValue(
      renderTemplateText(rawSubject, vars, {
        allowedKeys,
        defaultValues: mergedDefaults,
      })
    );
    setCustomMessage(
      renderTemplateText(rawBody, vars, {
        allowedKeys,
        defaultValues: mergedDefaults,
      })
    );
  }

  function handleSend(e) {
    e?.preventDefault?.();
    const textToSend = String(customMessage || "").trim();

    if (ch === "email") {
      const targetEmail = String(email || lead?.email || "").trim();
      if (!targetEmail) {
        onNotify?.("Valid email address is required to send Email.");
        return;
      }
      if (typeof window !== "undefined") {
        const mailtoUrl = `mailto:${encodeURIComponent(
          targetEmail
        )}?subject=${encodeURIComponent(
          subjectValue || ""
        )}&body=${encodeURIComponent(textToSend)}`;
        window.open(mailtoUrl, "_blank", "noopener,noreferrer");
      }
      onSent?.({
        channel: "email",
        email: targetEmail,
        subject: subjectValue,
        template: activeTemplate,
        message: textToSend,
      });
      onNotify?.(
        `Opened mail client for ${targetEmail} using template "${
          activeTemplate?.name || "Selected Template"
        }".`
      );
      onClose?.();
      return;
    }

    const digits = normalizePhoneDigits(phone);
    const dialTarget = normalizeDialNumber(phone);
    if (!digits && !dialTarget) {
      onNotify?.(
        `Valid phone number is required to send ${
          ch === "sms" ? "SMS" : "WhatsApp"
        }.`
      );
      return;
    }

    if (typeof window !== "undefined") {
      if (ch === "sms") {
        window.open(
          `sms:${dialTarget || digits}${
            textToSend ? `?body=${encodeURIComponent(textToSend)}` : ""
          }`,
          "_blank",
          "noopener,noreferrer"
        );
      } else {
        const waUrl = digits
          ? `https://wa.me/${digits}${
              textToSend ? `?text=${encodeURIComponent(textToSend)}` : ""
            }`
          : `https://wa.me/${
              textToSend ? `?text=${encodeURIComponent(textToSend)}` : ""
            }`;
        window.open(waUrl, "_blank", "noopener,noreferrer");
      }
    }

    onSent?.({
      channel: ch,
      phone: String(phone || "").trim(),
      template: activeTemplate,
      message: textToSend,
    });
    onNotify?.(
      `Prepared ${
        ch === "sms" ? "SMS" : "WhatsApp"
      } using template "${activeTemplate?.name || "Selected Template"}".`
    );
    onClose?.();
  }

  const recipientLabel =
    ch === "email"
      ? String(email || lead?.email || "Customer")
      : `${
          vars.customer_name || mergedDefaults.customer_name || "Customer"
        } (${phone || "—"})`;

  const actionLabel =
    ch === "email"
      ? "Send Email"
      : ch === "sms"
      ? "Send SMS"
      : "Send on WhatsApp";

  const accentBorder =
    ch === "email" ? "#4338ca" : ch === "sms" ? "#0e7490" : "#15803d";
  const accentBg =
    ch === "email" ? "#4f46e5" : ch === "sms" ? "#0891b2" : "#16a34a";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Choose ${ch.toUpperCase()} Template`}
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
        onSubmit={handleSend}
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
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <strong style={{ fontSize: 15, color: "#0f172a" }}>
            Send {ch === "email" ? "Email" : ch === "sms" ? "SMS" : "WhatsApp"}{" "}
            to {recipientLabel}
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

        <label
          style={{
            display: "grid",
            gap: 6,
            fontSize: 12.5,
            fontWeight: 700,
            color: "#334155",
          }}
        >
          <span>Select Template ({availableTemplates.length} available)</span>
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

        {ch === "email" && (
          <label
            style={{
              display: "grid",
              gap: 6,
              fontSize: 12.5,
              fontWeight: 700,
              color: "#334155",
            }}
          >
            <span>Subject</span>
            <input
              type="text"
              value={subjectValue}
              onChange={(e) => setSubjectValue(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                fontSize: 13,
                boxSizing: "border-box",
              }}
            />
          </label>
        )}

        <label
          style={{
            display: "grid",
            gap: 6,
            fontSize: 12.5,
            fontWeight: 700,
            color: "#334155",
          }}
        >
          <span>Message Preview (Actual Value → Default Placeholder → Blank)</span>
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
              border: `1px solid ${accentBorder}`,
              background: accentBg,
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            {actionLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

export const WhatsAppTemplateModal = ChannelTemplateModal;

export function ChannelActionButton({
  channel = "whatsapp",
  label,
  phone = "",
  email = "",
  name = "",
  lead = null,
  campaign = null,
  campaignName = "",
  agentName = "",
  disposition = "",
  secondaryDisposition = "",
  followUpAt = "",
  remark = "",
  callbackNumber = "",
  templates = [],
  callFields = [],
  forms = [],
  variableDefaults = {},
  hidePhoneNumbers = false,
  onSent,
  onNotify,
  compact = false,
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const ch = String(channel || "whatsapp").toLowerCase();

  const resolvedEmail = String(email || lead?.email || "").trim();
  const resolvedPhone = String(phone || lead?.phone || "").trim();
  if (ch === "email" && !resolvedEmail) return null;
  if (ch !== "email" && !resolvedPhone) return null;

  const displayPhone = hidePhoneNumbers ? "****" : resolvedPhone;
  const resolvedLead = lead || { name, phone: resolvedPhone, email: resolvedEmail };
  const resolvedCampaign =
    campaign || (campaignName ? { name: campaignName } : null);

  const styleMap =
    ch === "email"
      ? {
          border: "1px solid #4338ca",
          background: "#eef2ff",
          color: "#4338ca",
        }
      : ch === "sms"
      ? {
          border: "1px solid #0e7490",
          background: "#ecfeff",
          color: "#0e7490",
        }
      : {
          border: "1px solid #15803d",
          background: "#ecfdf5",
          color: "#15803d",
        };

  const buttonText =
    label ||
    (ch === "email"
      ? `Email ${resolvedEmail}`
      : ch === "sms"
      ? `SMS ${displayPhone}`
      : `WhatsApp ${displayPhone}`);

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
          ...styleMap,
          fontWeight: 700,
          fontSize: compact ? 12 : 12.5,
          cursor: "pointer",
        }}
      >
        {buttonText}
      </button>

      <ChannelTemplateModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        channel={ch}
        phone={resolvedPhone}
        email={resolvedEmail}
        lead={resolvedLead}
        campaign={resolvedCampaign}
        agentName={agentName}
        disposition={disposition}
        secondaryDisposition={secondaryDisposition}
        followUpAt={followUpAt}
        remark={remark}
        callbackNumber={callbackNumber}
        templates={templates}
        callFields={callFields}
        forms={forms}
        variableDefaults={variableDefaults}
        onSent={onSent}
        onNotify={onNotify}
      />
    </>
  );
}

export function WhatsAppActionButton(props) {
  return <ChannelActionButton {...props} channel="whatsapp" />;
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
  callbackNumber = "",
  callFields = [],
  forms = [],
  whatsappTemplates = [],
  smsTemplates = [],
  emailTemplates = [],
  variableDefaults = {},
  hidePhoneNumbers = false,
  compact = false,
  onDialLead,
  onNotify,
}) {
  const [mobileModalInfo, setMobileModalInfo] = useState(null);
  const [activeModalChannel, setActiveModalChannel] = useState(null);

  const normalizedPhone = normalizeDialNumber(phone);
  const targetEmail = String(email || lead?.email || "").trim();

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

  function handleChannelOpen(e, ch) {
    e?.stopPropagation?.();
    if (ch === "email") {
      if (!targetEmail) {
        onNotify?.("No email address available for this prospect.");
        return;
      }
      setActiveModalChannel("email");
      return;
    }
    if (!normalizedPhone) {
      onNotify?.(
        `No phone number available for ${ch === "sms" ? "SMS" : "WhatsApp"}.`
      );
      return;
    }
    setActiveModalChannel(ch);
  }

  const templatesForActiveChannel =
    activeModalChannel === "email"
      ? emailTemplates
      : activeModalChannel === "sms"
      ? smsTemplates
      : whatsappTemplates;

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

      <ChannelTemplateModal
        open={Boolean(activeModalChannel)}
        onClose={() => setActiveModalChannel(null)}
        channel={activeModalChannel || "whatsapp"}
        phone={normalizedPhone}
        email={targetEmail}
        lead={lead}
        campaign={campaign}
        agentName={agentName}
        disposition={disposition}
        secondaryDisposition={secondaryDisposition}
        followUpAt={followUpAt}
        remark={remark}
        callbackNumber={callbackNumber}
        templates={templatesForActiveChannel}
        callFields={callFields}
        forms={forms}
        variableDefaults={variableDefaults}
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
          onClick={(e) => handleChannelOpen(e, "sms")}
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
          onClick={(e) => handleChannelOpen(e, "whatsapp")}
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
          onClick={(e) => handleChannelOpen(e, "email")}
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
