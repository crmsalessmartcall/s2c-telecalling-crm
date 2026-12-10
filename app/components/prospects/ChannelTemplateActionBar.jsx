"use client";

import { useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

function replaceTemplateTokens(text, contextMap = {}) {
  let out = String(text || "");
  for (const [k, v] of Object.entries(contextMap)) {
    const safeVal = v === undefined || v === null ? "" : String(v);
    out = out.replace(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, "gi"), safeVal);
  }
  return out;
}

export default function ChannelTemplateActionBar({
  session,
  profile,
  selectedTenantScope,
  phone = "",
  email = "",
  lead = null,
  campaign = null,
  agentName = "",
  disposition = "",
  secondaryDisposition = "",
  followUpAt = "",
  remark = "",
  callFields = [],
  forms = [],
  hidePhoneNumbers = false,
  compact = false,
  onNotify,
}) {
  const [activeChannel, setActiveChannel] = useState(null); // "sms" | "email" | "whatsapp" | null
  const [smsTemplates, setSmsTemplates] = useState([]);
  const [emailTemplates, setEmailTemplates] = useState([]);
  const [waTemplates, setWaTemplates] = useState([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [customMessage, setCustomMessage] = useState("");
  const [customSubject, setCustomSubject] = useState("");
  const [recipientEmail, setRecipientEmail] = useState(email || lead?.email || "");
  const [sending, setSending] = useState(false);

  const projectId = lead?.project_id || lead?.campaign_id || campaign?.id || "";
  const tenantId =
    selectedTenantScope || campaign?.tenant_id || profile?.tenant_id || "";

  useEffect(() => {
    setRecipientEmail(email || lead?.email || "");
  }, [email, lead?.email, lead?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!projectId && !tenantId) return;

    const headers = session?.access_token
      ? { Authorization: `Bearer ${session.access_token}` }
      : {};
    const params = new URLSearchParams();
    if (projectId) {
      params.set("project_id", String(projectId));
      params.set("campaign_id", String(projectId));
    }
    if (tenantId) params.set("tenant_id", String(tenantId));
    const qs = params.toString();

    (async () => {
      try {
        const [smsRes, emailRes, waRes] = await Promise.all([
          safeJsonFetch(`/api/sms-templates?${qs}`, { headers, cache: "no-store" }).catch(() => null),
          safeJsonFetch(`/api/email-templates?${qs}`, { headers, cache: "no-store" }).catch(() => null),
          safeJsonFetch(`/api/whatsapp-templates?${qs}`, { headers, cache: "no-store" }).catch(() => null),
        ]);
        if (cancelled) return;

        const smsList =
          smsRes?.data?.templates || smsRes?.data?.sms_templates || smsRes?.data?.data || [];
        const emailList =
          emailRes?.data?.templates ||
          emailRes?.data?.email_templates ||
          emailRes?.data?.data ||
          [];
        const waList =
          waRes?.data?.templates ||
          waRes?.data?.whatsapp_templates ||
          waRes?.data?.data ||
          [];

        if (Array.isArray(smsList) && smsList.length > 0) setSmsTemplates(smsList);
        if (Array.isArray(emailList) && emailList.length > 0) setEmailTemplates(emailList);
        if (Array.isArray(waList) && waList.length > 0) setWaTemplates(waList);
      } catch {
        // fallback handled below if endpoints are not present
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [projectId, tenantId, session?.access_token]);

  const mergeContext = useMemo(() => {
    const cf =
      lead?.custom_fields && typeof lead.custom_fields === "object"
        ? lead.custom_fields
        : {};
    const formResponses =
      cf.call_form_data && typeof cf.call_form_data === "object"
        ? cf.call_form_data
        : {};
    const baseMap = {
      customer_name: lead?.name || "Customer",
      name: lead?.name || "Customer",
      phone: phone || lead?.phone || "",
      email: recipientEmail || lead?.email || "",
      campaign_name: campaign?.name || "Campaign",
      campaign: campaign?.name || "Campaign",
      campaign_id: projectId || "",
      lead_id: lead?.id || "",
      agent_name: agentName || "Agent",
      disposition: disposition || lead?.disposition || "",
      secondary_disposition: secondaryDisposition || "",
      follow_up_at: followUpAt || lead?.follow_up_at || "",
      remark: remark || lead?.notes || "",
    };

    for (const [k, v] of Object.entries(cf)) {
      if (typeof v === "string" || typeof v === "number") {
        baseMap[k] = String(v);
      }
    }
    for (const [k, v] of Object.entries(formResponses)) {
      if (typeof v === "string" || typeof v === "number") {
        baseMap[k] = String(v);
      }
    }
    for (const f of callFields || []) {
      const fk = f?.field_key || f?.key;
      if (fk && !(fk in baseMap)) {
        baseMap[fk] = String(lead?.[fk] ?? cf?.[fk] ?? "");
      }
    }
    for (const fm of forms || []) {
      for (const ff of fm?.fields || []) {
        if (ff?.key && !(ff.key in baseMap)) {
          baseMap[ff.key] = String(formResponses?.[ff.key] ?? "");
        }
      }
    }
    return baseMap;
  }, [
    lead,
    phone,
    recipientEmail,
    campaign,
    projectId,
    agentName,
    disposition,
    secondaryDisposition,
    followUpAt,
    remark,
    callFields,
    forms,
  ]);

  const activeList = useMemo(() => {
    if (activeChannel === "sms") return smsTemplates;
    if (activeChannel === "email") return emailTemplates;
    if (activeChannel === "whatsapp") return waTemplates;
    return [];
  }, [activeChannel, smsTemplates, emailTemplates, waTemplates]);

  function openChannel(channel) {
    if (activeChannel === channel) {
      setActiveChannel(null);
      return;
    }
    setActiveChannel(channel);
    const list =
      channel === "sms"
        ? smsTemplates
        : channel === "email"
        ? emailTemplates
        : waTemplates;

    if (Array.isArray(list) && list.length > 0) {
      const first = list[0];
      const firstId = String(first.id || first.name || "");
      setSelectedTemplateId(firstId);
      setCustomSubject(
        replaceTemplateTokens(first.subject || `Update from ${campaign?.name || "CRM"}`, mergeContext)
      );
      setCustomMessage(
        replaceTemplateTokens(
          first.body || first.content || first.message || "",
          mergeContext
        )
      );
    } else {
      setSelectedTemplateId("");
      setCustomSubject(`Update from ${campaign?.name || "CRM"}`);
      setCustomMessage(
        `Hello ${mergeContext.customer_name}, regarding ${mergeContext.campaign_name}.`
      );
    }
  }

  function handleSelectTemplate(nextId) {
    setSelectedTemplateId(nextId);
    const found = activeList.find(
      (t) => String(t.id || t.name || "") === String(nextId)
    );
    if (!found) return;
    if (found.subject) {
      setCustomSubject(replaceTemplateTokens(found.subject, mergeContext));
    }
    const rawBody = found.body || found.content || found.message || "";
    setCustomMessage(replaceTemplateTokens(rawBody, mergeContext));
  }

  async function handleSend() {
    if (!activeChannel || sending) return;
    if (activeChannel === "email" && !String(recipientEmail || "").trim()) {
      onNotify?.("Please enter a recipient email address.");
      return;
    }
    if (
      (activeChannel === "sms" || activeChannel === "whatsapp") &&
      !String(phone || "").trim()
    ) {
      onNotify?.("No phone number available for this prospect.");
      return;
    }
    if (!String(customMessage || "").trim()) {
      onNotify?.("Template / message body cannot be empty.");
      return;
    }

    setSending(true);
    try {
      const headers = {
        "Content-Type": "application/json",
        ...(session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {}),
      };

      if (activeChannel === "whatsapp") {
        const res = await safeJsonFetch("/api/whatsapp/send", {
          method: "POST",
          headers,
          body: JSON.stringify({
            tenant_id: tenantId || undefined,
            project_id: projectId || undefined,
            lead_id: lead?.id || undefined,
            phone,
            template_id: selectedTemplateId || undefined,
            message: customMessage.trim(),
          }),
        }).catch(() => null);

        if (res && !res.ok) {
          onNotify?.(res.data?.error || "Failed to send WhatsApp message.");
          return;
        }
        const digits = String(phone || "").replace(/\D/g, "");
        if (typeof window !== "undefined" && digits) {
          window.open(
            `https://wa.me/${digits}?text=${encodeURIComponent(customMessage.trim())}`,
            "_blank",
            "noopener,noreferrer"
          );
        }
        onNotify?.(`WhatsApp prepared/sent for ${lead?.name || phone}.`);
        setActiveChannel(null);
        return;
      }

      if (activeChannel === "sms") {
        const res = await safeJsonFetch("/api/sms/send", {
          method: "POST",
          headers,
          body: JSON.stringify({
            tenant_id: tenantId || undefined,
            project_id: projectId || undefined,
            lead_id: lead?.id || undefined,
            phone,
            template_id: selectedTemplateId || undefined,
            message: customMessage.trim(),
          }),
        }).catch(() => null);

        if (res && !res.ok) {
          onNotify?.(res.data?.error || "Failed to send SMS.");
          return;
        }
        onNotify?.(`SMS queued/sent to ${hidePhoneNumbers ? "prospect" : phone}.`);
        setActiveChannel(null);
        return;
      }

      if (activeChannel === "email") {
        const res = await safeJsonFetch("/api/email/send", {
          method: "POST",
          headers,
          body: JSON.stringify({
            tenant_id: tenantId || undefined,
            project_id: projectId || undefined,
            lead_id: lead?.id || undefined,
            to: recipientEmail.trim(),
            template_id: selectedTemplateId || undefined,
            subject: customSubject.trim() || `Update from ${campaign?.name || "CRM"}`,
            body: customMessage.trim(),
          }),
        }).catch(() => null);

        if (res && !res.ok) {
          onNotify?.(res.data?.error || "Failed to send Email.");
          return;
        }
        onNotify?.(`Email sent to ${recipientEmail.trim()}.`);
        setActiveChannel(null);
      }
    } finally {
      setSending(false);
    }
  }

  const btnPad = compact ? "4px 9px" : "5px 11px";
  const btnFont = compact ? 11.5 : 12;

  return (
    <div style={{ display: "grid", gap: 8, width: "100%" }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <button
          type="button"
          onClick={() => openChannel("whatsapp")}
          style={{
            padding: btnPad,
            borderRadius: 6,
            border: activeChannel === "whatsapp" ? "1px solid #15803d" : "1px solid #86efac",
            background: activeChannel === "whatsapp" ? "#16a34a" : "#f0fdf4",
            color: activeChannel === "whatsapp" ? "#ffffff" : "#166534",
            fontWeight: 700,
            fontSize: btnFont,
            cursor: "pointer",
          }}
        >
          WhatsApp
        </button>

        <button
          type="button"
          onClick={() => openChannel("sms")}
          style={{
            padding: btnPad,
            borderRadius: 6,
            border: activeChannel === "sms" ? "1px solid #1d4ed8" : "1px solid #93c5fd",
            background: activeChannel === "sms" ? "#2563eb" : "#eff6ff",
            color: activeChannel === "sms" ? "#ffffff" : "#1e40af",
            fontWeight: 700,
            fontSize: btnFont,
            cursor: "pointer",
          }}
        >
          SMS
        </button>

        <button
          type="button"
          onClick={() => openChannel("email")}
          style={{
            padding: btnPad,
            borderRadius: 6,
            border: activeChannel === "email" ? "1px solid #6d28d9" : "1px solid #c4b5fd",
            background: activeChannel === "email" ? "#7c3aed" : "#f5f3ff",
            color: activeChannel === "email" ? "#ffffff" : "#5b21b6",
            fontWeight: 700,
            fontSize: btnFont,
            cursor: "pointer",
          }}
        >
          Email
        </button>
      </div>

      {activeChannel && (
        <div
          style={{
            padding: 12,
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            background: "#f8fafc",
            display: "grid",
            gap: 8,
            maxWidth: 540,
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
            <strong style={{ fontSize: 12.5, color: "#0f172a" }}>
              Choose {activeChannel.toUpperCase()} Template ({activeList.length} available)
            </strong>
            <button
              type="button"
              onClick={() => setActiveChannel(null)}
              style={{
                border: "none",
                background: "transparent",
                color: "#64748b",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              ✕
            </button>
          </div>

          <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
            <span>Template</span>
            <select
              value={selectedTemplateId}
              onChange={(e) => handleSelectTemplate(e.target.value)}
              style={{
                padding: "6px 8px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
              }}
            >
              {activeList.length > 0 ? (
                activeList.map((tpl, idx) => {
                  const idVal = String(tpl.id || tpl.name || `tpl-${idx}`);
                  return (
                    <option key={idVal} value={idVal}>
                      {tpl.name || tpl.template_name || `Template ${idx + 1}`}
                    </option>
                  );
                })
              ) : (
                <option value="">Custom Message (no saved templates)</option>
              )}
            </select>
          </label>

          {activeChannel === "email" && (
            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              <span>To Email</span>
              <input
                type="email"
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
                placeholder="customer@example.com"
                style={{
                  padding: "6px 8px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 12.5,
                }}
              />
            </label>
          )}

          {activeChannel === "email" && (
            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
              <span>Subject</span>
              <input
                type="text"
                value={customSubject}
                onChange={(e) => setCustomSubject(e.target.value)}
                style={{
                  padding: "6px 8px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 12.5,
                }}
              />
            </label>
          )}

          <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
            <span>Message Preview / Content</span>
            <textarea
              rows={3}
              value={customMessage}
              onChange={(e) => setCustomMessage(e.target.value)}
              style={{
                width: "100%",
                padding: "6px 8px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
                boxSizing: "border-box",
              }}
            />
          </label>

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button
              type="button"
              onClick={() => setActiveChannel(null)}
              style={{
                padding: "5px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                color: "#334155",
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={handleSend}
              style={{
                padding: "5px 12px",
                borderRadius: 6,
                border: "1px solid #047857",
                background: "#059669",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: sending ? "not-allowed" : "pointer",
              }}
            >
              {sending
                ? "Sending..."
                : activeChannel === "whatsapp"
                ? "Send on WhatsApp"
                : activeChannel === "sms"
                ? "Send SMS"
                : "Send Email"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
