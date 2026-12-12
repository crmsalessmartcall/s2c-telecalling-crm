"use client";

import { resolveFollowUp, resolveLinkedStatus } from "@/lib/dispositionConfig";
import { useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { useCallTimer, formatCallClock } from "@/lib/useCallTimer";
import { callStatusFromDisposition } from "@/lib/callOutcome";
import { MobilePhoneCallModal } from "@/lib/commChannelHelper";
import { logChannelSend } from "@/lib/logChannelSend";

function getCustomFields(lead) {
  return lead?.custom_fields && typeof lead.custom_fields === "object"
    ? lead.custom_fields
    : {};
}

function getLeadFieldValue(lead, key) {
  if (!lead || !key) return "";
  if (key in lead && lead[key] !== undefined && lead[key] !== null) {
    return lead[key];
  }
  const cf = getCustomFields(lead);
  if (key in cf && cf[key] !== undefined && cf[key] !== null) {
    return cf[key];
  }
  return "";
}

function getSecondaryDisposition(lead) {
  const cf = getCustomFields(lead);
  return (
    lead?.secondary_disposition ||
    lead?.sub_disposition ||
    cf?.secondary_disposition ||
    cf?.sub_disposition ||
    ""
  );
}

function extractSecondaryOptions(dispObj) {
  const raw = Array.isArray(dispObj?.secondary_options)
    ? dispObj.secondary_options
    : Array.isArray(dispObj?.sub_dispositions)
    ? dispObj.sub_dispositions
    : typeof dispObj?.secondary_options === "string"
    ? dispObj.secondary_options.split(",")
    : typeof dispObj?.sub_dispositions === "string"
    ? dispObj.sub_dispositions.split(",")
    : [];
  return raw.map((s) => String(s || "").trim()).filter(Boolean);
}

function dispositionNeedsFollowUp(dispObj, dispName, secondaryName = "") {
  if (dispObj && typeof dispObj.requires_followup === "boolean") {
    return resolveFollowUp(dispObj, secondaryName);
  }
  const lower = String(dispName || "").toLowerCase();
  return (
    lower.includes("follow") ||
    lower.includes("call back") ||
    lower.includes("callback")
  );
}

function toLocalDateTimeInputValue(dateLike) {
  if (!dateLike) return "";
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function maskPhone(phone) {
  const raw = String(phone || "");
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function formatFollowUpLabel(lead) {
  if (!lead?.follow_up_at) return "";
  const d = new Date(lead.follow_up_at);
  if (Number.isNaN(d.getTime())) return String(lead.follow_up_at);
  return d.toLocaleString();
}

function formatCreatedDateTime(lead) {
  const raw = lead?.created_at || getLeadFieldValue(lead, "created_at");
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString();
}

function getUploadTypeLabel(lead) {
  const raw =
    lead?.upload_type ||
    getLeadFieldValue(lead, "upload_type") ||
    lead?.source ||
    "";
  const normalized = String(raw || "").trim().toLowerCase();
  if (!normalized) return "Manual / Standard";
  if (
    normalized.includes("bulk") ||
    normalized.includes("csv") ||
    normalized.includes("excel")
  ) {
    return `Bulk Upload (${raw})`;
  }
  if (normalized.includes("api") || normalized.includes("webhook")) {
    return `API / Integration (${raw})`;
  }
  return String(raw);
}

function getSavedFormDataMap(lead) {
  const cf = getCustomFields(lead);
  const combined = {
    ...(cf.call_form_data && typeof cf.call_form_data === "object"
      ? cf.call_form_data
      : {}),
    ...(cf.form_responses && typeof cf.form_responses === "object"
      ? cf.form_responses
      : {}),
  };
  return Object.fromEntries(
    Object.entries(combined).filter(
      ([, v]) => v !== undefined && v !== null && String(v).trim() !== ""
    )
  );
}

function getInteractionHistory(lead) {
  const cf = getCustomFields(lead);
  const rawList = Array.isArray(lead?.call_history)
    ? lead.call_history
    : Array.isArray(cf?.call_history)
    ? cf.call_history
    : [];

  if (rawList.length > 0) {
    return rawList.map((item, idx) => ({
      id: item?.id || `hist-${idx}`,
      timestamp: item?.timestamp || item?.called_at || item?.created_at || "",
      disposition: item?.disposition || "—",
      secondaryDisposition:
        item?.secondary_disposition || item?.sub_disposition || "",
      comment: item?.comment || item?.remark || item?.notes || "—",
      duration: item?.duration || item?.call_duration || "—",
      details: item?.details || item?.phone_dialed || "",
    }));
  }

  if (lead?.last_called_at || lead?.disposition || lead?.notes || cf?.remark) {
    return [
      {
        id: `hist-latest-${lead?.id || "0"}`,
        timestamp: lead.last_called_at || lead.updated_at || "",
        disposition: lead.disposition || "—",
        secondaryDisposition: getSecondaryDisposition(lead),
        comment: lead.notes || cf?.remark || "—",
        duration: lead.call_duration || cf?.call_duration || "—",
        details: "",
      },
    ];
  }

  return [];
}

function normalizeDispositionItems(rawList) {
  const list = [];
  const seen = new Set();
  for (const d of rawList || []) {
    const name =
      typeof d === "string"
        ? d.trim()
        : String(d?.name || d?.label || d?.disposition || "").trim();
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      list.push({
        name,
        requires_followup: Boolean(d?.requires_followup),
        secondary_options: extractSecondaryOptions(d),
        secondary_config: d?.secondary_config,
        linked_status: d?.linked_status || "",
      });
    }
  }
  return list;
}

function applyTemplateMergeTokens(text, tokenMap = {}) {
  let out = String(text || "");
  for (const [k, v] of Object.entries(tokenMap)) {
    const valStr = v === undefined || v === null ? "" : String(v);
    out = out.replace(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, "gi"), valStr);
  }
  return out;
}

function triggerTelephoneDialer(rawPhone) {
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

function TemplateComposerPanel({
  channel,
  targetPhone,
  targetEmail,
  templates = [],
  mergeTokens = {},
  hidePhoneNumbers = false,
  onClose,
  onNotify,
}) {
  const initialTemplate = templates[0] || null;
  const [selectedTemplateId, setSelectedTemplateId] = useState(
    initialTemplate ? String(initialTemplate.id || initialTemplate.name || "0") : ""
  );
  const [recipientEmail, setRecipientEmail] = useState(targetEmail || "");
  const [emailSubject, setEmailSubject] = useState(
    initialTemplate?.subject
      ? applyTemplateMergeTokens(initialTemplate.subject, mergeTokens)
      : `Update from ${mergeTokens.campaign_name || "CRM"}`
  );
  const [messageBody, setMessageBody] = useState(
    initialTemplate
      ? applyTemplateMergeTokens(
          initialTemplate.body ||
            initialTemplate.content ||
            initialTemplate.message ||
            "",
          mergeTokens
        )
      : `Hello ${mergeTokens.customer_name || "Customer"}, regarding ${
          mergeTokens.campaign_name || "your enquiry"
        }.`
  );
  const [openingApp, setOpeningApp] = useState(false);

  function handlePickTemplate(nextId) {
    setSelectedTemplateId(nextId);
    const chosen = templates.find(
      (t, idx) => String(t.id || t.name || idx) === String(nextId)
    );
    if (!chosen) return;
    if (chosen.subject) {
      setEmailSubject(applyTemplateMergeTokens(chosen.subject, mergeTokens));
    }
    setMessageBody(
      applyTemplateMergeTokens(
        chosen.body || chosen.content || chosen.message || "",
        mergeTokens
      )
    );
  }

  function handleOpenDeviceChannel() {
    if (openingApp) return;
    const trimmedMsg = messageBody.trim();
    if (!trimmedMsg) {
      onNotify?.("Please enter a message first.");
      return;
    }

    setOpeningApp(true);
    logChannelSend({
      channel,
      leadId: lead?.id,
      projectId: lead?.project_id || campaign?.id,
      source: "prospect_workspace",
    });
    try {
      if (channel === "whatsapp") {
        const digits = String(targetPhone || "").replace(/\D/g, "");
        if (typeof window !== "undefined") {
          const waUrl = digits
            ? `https://wa.me/${digits}?text=${encodeURIComponent(trimmedMsg)}`
            : `https://wa.me/?text=${encodeURIComponent(trimmedMsg)}`;
          window.open(waUrl, "_blank", "noopener,noreferrer");
        }
        onNotify?.(
          `Opened WhatsApp for ${
            hidePhoneNumbers ? maskPhone(targetPhone) : targetPhone || "prospect"
          }.`
        );
        onClose?.();
        return;
      }

      if (channel === "sms") {
        const cleanedPhone = String(targetPhone || "").replace(/[^+\d]/g, "");
        if (typeof window !== "undefined") {
          const smsUrl = cleanedPhone
            ? `sms:${cleanedPhone}?body=${encodeURIComponent(trimmedMsg)}`
            : `sms:?body=${encodeURIComponent(trimmedMsg)}`;
          window.location.href = smsUrl;
        }
        onNotify?.(
          `Opened mobile SMS app for ${
            hidePhoneNumbers ? maskPhone(targetPhone) : targetPhone || "prospect"
          }.`
        );
        onClose?.();
        return;
      }

      if (channel === "email") {
        const toAddr = encodeURIComponent(String(recipientEmail || "").trim());
        const subj = encodeURIComponent(
          emailSubject.trim() || `Update from ${mergeTokens.campaign_name || "CRM"}`
        );
        const body = encodeURIComponent(trimmedMsg);
        if (typeof window !== "undefined") {
          window.location.href = `mailto:${toAddr}?subject=${subj}&body=${body}`;
        }
        onNotify?.(
          `Opened email app${
            recipientEmail.trim() ? ` for ${recipientEmail.trim()}` : ""
          }.`
        );
        onClose?.();
      }
    } finally {
      setOpeningApp(false);
    }
  }

  return (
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
          {channel === "whatsapp"
            ? "WhatsApp Template"
            : channel === "sms"
            ? "Mobile SMS Template"
            : "Email Template"}{" "}
          ({templates.length})
        </strong>
        <button
          type="button"
          onClick={onClose}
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
        <span>Select Template</span>
        <select
          value={selectedTemplateId}
          onChange={(e) => handlePickTemplate(e.target.value)}
          style={{
            padding: "6px 8px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12.5,
          }}
        >
          {templates.length > 0 ? (
            templates.map((tpl, idx) => {
              const idStr = String(tpl.id || tpl.name || idx);
              return (
                <option key={idStr} value={idStr}>
                  {tpl.name || tpl.template_name || `Template ${idx + 1}`}
                </option>
              );
            })
          ) : (
            <option value="">Custom Message</option>
          )}
        </select>
      </label>

      {channel === "email" && (
        <>
          <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
            <span>Recipient Email</span>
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
          <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
            <span>Subject</span>
            <input
              type="text"
              value={emailSubject}
              onChange={(e) => setEmailSubject(e.target.value)}
              style={{
                padding: "6px 8px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
              }}
            />
          </label>
        </>
      )}

      <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
        <span>Message Preview</span>
        <textarea
          rows={3}
          value={messageBody}
          onChange={(e) => setMessageBody(e.target.value)}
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
          onClick={onClose}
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
          disabled={openingApp}
          onClick={handleOpenDeviceChannel}
          style={{
            padding: "5px 12px",
            borderRadius: 6,
            border: "1px solid #047857",
            background: "#059669",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 12,
            cursor: openingApp ? "not-allowed" : "pointer",
          }}
        >
          {channel === "whatsapp"
            ? "Open WhatsApp"
            : channel === "sms"
            ? "Open Mobile SMS"
            : "Open Email App"}
        </button>
      </div>
    </div>
  );
}

export default function ProspectCallWorkspace({
  session,
  profile,
  selectedTenantScope,
  lead,
  campaign,
  dispositions = [],
  forms = [],
  callFields = [],
  hidePhoneNumbers = false,
  onClose,
  onPatchLeads,
  onReload,
  onNotify,
}) {
  const isAgent = profile?.role === "agent";
  const canEditPrimaryPhone =
    !isAgent &&
    ["admin", "super_admin", "tenant_admin", "manager"].includes(
      String(profile?.role || "").toLowerCase()
    ) &&
    !hidePhoneNumbers;

  const [prospectDetailsOpen, setProspectDetailsOpen] = useState(false);
  const [leadNameVal, setLeadNameVal] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [primaryPhoneVal, setPrimaryPhoneVal] = useState("");
  const [editingPrimaryPhone, setEditingPrimaryPhone] = useState(false);
  const [secondaryNumbers, setSecondaryNumbers] = useState([]);
  const [addingSecondaryPhone, setAddingSecondaryPhone] = useState(false);
  const [newSecondaryPhoneInput, setNewSecondaryPhoneInput] = useState("");
  const [callPlacedForLead, setCallPlacedForLead] = useState(false);
  const callTimer = useCallTimer();
  const [callTargetPhone, setCallTargetPhone] = useState("");
  const [mobileCallModalInfo, setMobileCallModalInfo] = useState(null);
  const [customFieldEdits, setCustomFieldEdits] = useState({});
  const [editingFieldKeys, setEditingFieldKeys] = useState({});
  const [expandedHistoryIds, setExpandedHistoryIds] = useState({});
  const [selectedDisposition, setSelectedDisposition] = useState("");
  const [selectedSecondaryDisposition, setSelectedSecondaryDisposition] =
    useState("");
  const [followUpDateTime, setFollowUpDateTime] = useState("");
  const [remark, setRemark] = useState("");
  const [dynamicFormValues, setDynamicFormValues] = useState({});
  const [callValidationError, setCallValidationError] = useState("");
  const [savingCall, setSavingCall] = useState(false);
  const [minAllowedFollowUpInput, setMinAllowedFollowUpInput] = useState(() =>
    toLocalDateTimeInputValue(Date.now())
  );

  const [fetchedDispositions, setFetchedDispositions] = useState([]);
  const [fetchedForms, setFetchedForms] = useState([]);
  const [fetchedCallFields, setFetchedCallFields] = useState([]);

  const [composerState, setComposerState] = useState(null);
  const [waTemplateList, setWaTemplateList] = useState([]);
  const [smsTemplateList, setSmsTemplateList] = useState([]);
  const [emailTemplateList, setEmailTemplateList] = useState([]);

  const hydratedKeyRef = useRef("");

  useEffect(() => {
    const t = setInterval(() => {
      setMinAllowedFollowUpInput(toLocalDateTimeInputValue(Date.now()));
    }, 10000);
    return () => clearInterval(t);
  }, []);

  const targetProjectId =
    lead?.project_id || lead?.campaign_id || campaign?.id || "";
  const effectiveTenantId =
    selectedTenantScope || campaign?.tenant_id || profile?.tenant_id || "";

  const scopedPropDispositions = useMemo(() => {
    if (!Array.isArray(dispositions) || dispositions.length === 0) return [];
    if (!targetProjectId) return dispositions;
    const matched = dispositions.filter((d) => {
      const pid = d?.project_id || d?.campaign_id || "";
      return !pid || String(pid) === String(targetProjectId);
    });
    return matched.length > 0 ? matched : dispositions;
  }, [dispositions, targetProjectId]);

  useEffect(() => {
    if (!targetProjectId) {
      setFetchedDispositions([]);
      setFetchedForms([]);
      setFetchedCallFields([]);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const headers = session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {};
        const query = new URLSearchParams({
          project_id: String(targetProjectId),
        }).toString();
        const res = await fetch(`/api/call-config?${query}`, {
          method: "GET",
          headers,
          cache: "no-store",
        });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) {
          const dispList = Array.isArray(data?.dispositions)
            ? data.dispositions
            : Array.isArray(data?.data?.dispositions)
            ? data.data.dispositions
            : [];
          const formList = Array.isArray(data?.forms)
            ? data.forms
            : Array.isArray(data?.data?.forms)
            ? data.data.forms
            : [];
          const cfList = Array.isArray(data?.callFields)
            ? data.callFields
            : Array.isArray(data?.call_fields)
            ? data.call_fields
            : Array.isArray(data?.fields)
            ? data.fields
            : [];
          setFetchedDispositions(dispList);
          setFetchedForms(formList);
          setFetchedCallFields(cfList);
        }
      } catch {
        if (!cancelled) {
          setFetchedDispositions([]);
          setFetchedForms([]);
          setFetchedCallFields([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [targetProjectId, session?.access_token]);

  useEffect(() => {
    if (!targetProjectId && !effectiveTenantId) return;
    let cancelled = false;
    (async () => {
      try {
        const headers = session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {};
        const params = new URLSearchParams();
        if (targetProjectId) {
          params.set("project_id", String(targetProjectId));
          params.set("campaign_id", String(targetProjectId));
        }
        if (effectiveTenantId) {
          params.set("tenant_id", String(effectiveTenantId));
        }
        const qs = params.toString();
        const [waRes, smsRes, emailRes] = await Promise.all([
          safeJsonFetch(`/api/whatsapp-templates?${qs}`, {
            headers,
            cache: "no-store",
          }).catch(() => null),
          safeJsonFetch(`/api/sms-templates?${qs}`, {
            headers,
            cache: "no-store",
          }).catch(() => null),
          safeJsonFetch(`/api/email-templates?${qs}`, {
            headers,
            cache: "no-store",
          }).catch(() => null),
        ]);
        if (cancelled) return;

        const waItems =
          waRes?.data?.templates ||
          waRes?.data?.whatsapp_templates ||
          waRes?.data?.data ||
          [];
        const smsItems =
          smsRes?.data?.templates ||
          smsRes?.data?.sms_templates ||
          smsRes?.data?.data ||
          [];
        const emailItems =
          emailRes?.data?.templates ||
          emailRes?.data?.email_templates ||
          emailRes?.data?.data ||
          [];

        if (Array.isArray(waItems) && waItems.length > 0) setWaTemplateList(waItems);
        if (Array.isArray(smsItems) && smsItems.length > 0)
          setSmsTemplateList(smsItems);
        if (Array.isArray(emailItems) && emailItems.length > 0)
          setEmailTemplateList(emailItems);
      } catch {
        // non-blocking
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [targetProjectId, effectiveTenantId, session?.access_token]);

  const campaignDispositions = useMemo(() => {
    const combined = [
      ...scopedPropDispositions,
      ...(fetchedDispositions || []),
    ];
    return normalizeDispositionItems(combined);
  }, [scopedPropDispositions, fetchedDispositions]);

  const effectiveForms = useMemo(() => {
    if (Array.isArray(forms) && forms.length > 0) {
      if (!targetProjectId) return forms;
      const scoped = forms.filter(
        (fm) =>
          !fm?.project_id || String(fm.project_id) === String(targetProjectId)
      );
      return scoped.length > 0 ? scoped : forms;
    }
    return fetchedForms || [];
  }, [forms, fetchedForms, targetProjectId]);

  const effectiveCallFields = useMemo(() => {
    if (Array.isArray(callFields) && callFields.length > 0) {
      return callFields;
    }
    return fetchedCallFields || [];
  }, [callFields, fetchedCallFields]);

  const displayedCustomFields = useMemo(() => {
    const list = effectiveCallFields || [];
    if (!targetProjectId) {
      return list.filter((cf) => cf?.is_displayed !== false);
    }
    const scoped = list.filter(
      (cf) => !cf.project_id || String(cf.project_id) === String(targetProjectId)
    );
    return (scoped.length > 0 ? scoped : list).filter(
      (cf) => cf?.is_displayed !== false
    );
  }, [effectiveCallFields, targetProjectId]);

  useEffect(() => {
    if (!lead) return;
    const key = `${lead.id || ""}:${targetProjectId}`;
    if (key && hydratedKeyRef.current === key) return;
    hydratedKeyRef.current = key;

    const existingCustom = getCustomFields(lead);
    const savedFormData = getSavedFormDataMap(lead);
    const secList = Array.isArray(existingCustom?.secondary_phones)
      ? existingCustom.secondary_phones.filter(Boolean)
      : existingCustom?.secondary_phone
      ? [existingCustom.secondary_phone]
      : [];

    const nextFieldEdits = {};
    for (const cf of effectiveCallFields || []) {
      if (cf?.field_key) {
        nextFieldEdits[cf.field_key] = getLeadFieldValue(lead, cf.field_key);
      }
    }

    setProspectDetailsOpen(false);
    setLeadNameVal(lead.name || "");
    setEditingName(false);
    setPrimaryPhoneVal(lead.phone || "");
    setEditingPrimaryPhone(false);
    setSecondaryNumbers(secList);
    setAddingSecondaryPhone(false);
    setNewSecondaryPhoneInput("");
    setCallPlacedForLead(false);
    callTimer.reset();
    setCallTargetPhone(lead.phone || "");
    setComposerState(null);
    setCustomFieldEdits(nextFieldEdits);
    setEditingFieldKeys({});
    setExpandedHistoryIds({});

    const matchedDispObj =
      campaignDispositions.find(
        (d) =>
          String(d.name || "").toLowerCase() ===
          String(lead.disposition || "").toLowerCase()
      ) || null;
    const initialDisp = matchedDispObj ? matchedDispObj.name : "";
    setSelectedDisposition(initialDisp);

    const savedSec = String(getSecondaryDisposition(lead) || "");
    const availableSec = extractSecondaryOptions(matchedDispObj);
    const initialSecondary = availableSec.includes(savedSec)
      ? savedSec
      : availableSec[0] || "";
    setSelectedSecondaryDisposition(initialSecondary);

    const needsFu = dispositionNeedsFollowUp(
      matchedDispObj,
      initialDisp,
      initialSecondary
    );
    const existingFuInput = lead.follow_up_at
      ? toLocalDateTimeInputValue(lead.follow_up_at)
      : "";
    const nowInput = toLocalDateTimeInputValue(Date.now());
    if (needsFu) {
      setFollowUpDateTime(
        existingFuInput && existingFuInput >= nowInput ? existingFuInput : nowInput
      );
    } else {
      setFollowUpDateTime(existingFuInput || "");
    }

    setRemark(String(getLeadFieldValue(lead, "remark") || lead.notes || ""));
    setDynamicFormValues(savedFormData);
    setCallValidationError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead?.id, targetProjectId, campaignDispositions.length]);

  const selectedDispositionObj = useMemo(() => {
    return (
      campaignDispositions.find(
        (d) =>
          d.name.toLowerCase() === String(selectedDisposition || "").toLowerCase()
      ) || null
    );
  }, [campaignDispositions, selectedDisposition]);

  const secondaryDispositionOptions = useMemo(() => {
    return extractSecondaryOptions(selectedDispositionObj);
  }, [selectedDispositionObj]);

  const showFollowUpField = useMemo(() => {
    if (!selectedDisposition) return false;
    return dispositionNeedsFollowUp(
      selectedDispositionObj,
      selectedDisposition,
      selectedSecondaryDisposition
    );
  }, [selectedDisposition, selectedDispositionObj, selectedSecondaryDisposition]);

  const matchedForms = useMemo(() => {
    if (!selectedDisposition) return [];
    const targetLower = String(selectedDisposition).trim().toLowerCase();
    return (effectiveForms || []).filter((fm) => {
      const linked = Array.isArray(fm.linked_dispositions)
        ? fm.linked_dispositions
        : [];
      return linked.some(
        (item) => String(item || "").trim().toLowerCase() === targetLower
      );
    });
  }, [effectiveForms, selectedDisposition]);

  const enrichedLead = useMemo(() => {
    const existingCustom = getCustomFields(lead);
    const cleanedFormData = Object.fromEntries(
      Object.entries(dynamicFormValues || {}).filter(
        ([k, v]) =>
          Boolean(k) &&
          v !== undefined &&
          v !== null &&
          String(v).trim() !== ""
      )
    );
    return {
      ...lead,
      name: leadNameVal || lead?.name || "",
      phone: primaryPhoneVal || lead?.phone || "",
      custom_fields: {
        ...existingCustom,
        ...customFieldEdits,
        ...cleanedFormData,
        call_form_data: {
          ...(existingCustom?.call_form_data || {}),
          ...cleanedFormData,
        },
      },
    };
  }, [lead, leadNameVal, primaryPhoneVal, customFieldEdits, dynamicFormValues]);

  const agentDisplayName =
    profile?.full_name || profile?.name || session?.user?.email || "";

  const mergeTokens = useMemo(() => {
    const existingCustom = getCustomFields(enrichedLead);
    return {
      customer_name: enrichedLead?.name || "Customer",
      name: enrichedLead?.name || "Customer",
      phone: callTargetPhone || primaryPhoneVal || enrichedLead?.phone || "",
      email: enrichedLead?.email || "",
      campaign_name: campaign?.name || "Campaign",
      campaign: campaign?.name || "Campaign",
      agent_name: agentDisplayName || "Agent",
      disposition: selectedDisposition || enrichedLead?.disposition || "",
      secondary_disposition: selectedSecondaryDisposition || "",
      follow_up_at: followUpDateTime || enrichedLead?.follow_up_at || "",
      remark: remark || enrichedLead?.notes || "",
      ...(typeof existingCustom === "object"
        ? Object.fromEntries(
            Object.entries(existingCustom).filter(
              ([, v]) => typeof v === "string" || typeof v === "number"
            )
          )
        : {}),
    };
  }, [
    enrichedLead,
    callTargetPhone,
    primaryPhoneVal,
    campaign?.name,
    agentDisplayName,
    selectedDisposition,
    selectedSecondaryDisposition,
    followUpDateTime,
    remark,
  ]);

  if (!lead) return null;

  function toggleChannelComposer(channel, phoneForRow, rowKey) {
    setComposerState((prev) =>
      prev && prev.channel === channel && prev.key === rowKey
        ? null
        : { channel, phone: phoneForRow, key: rowKey }
    );
  }

  function renderTemplatePickerButtons(phoneForRow, rowKey) {
    const buttons = [
      {
        channel: "whatsapp",
        label: "WhatsApp",
        bg: "#f0fdf4",
        border: "#86efac",
        color: "#166534",
      },
      {
        channel: "sms",
        label: "SMS",
        bg: "#eff6ff",
        border: "#93c5fd",
        color: "#1e40af",
      },
      {
        channel: "email",
        label: "Email",
        bg: "#f5f3ff",
        border: "#c4b5fd",
        color: "#5b21b6",
      },
    ];

    const activeForRow =
      composerState && composerState.key === rowKey ? composerState : null;
    const templatesForActive =
      activeForRow?.channel === "whatsapp"
        ? waTemplateList
        : activeForRow?.channel === "sms"
        ? smsTemplateList
        : emailTemplateList;

    return (
      <div style={{ display: "grid", gap: 6 }}>
        <div
          style={{
            display: "inline-flex",
            gap: 6,
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          {buttons.map((b) => {
            const isSelected = activeForRow?.channel === b.channel;
            return (
              <button
                key={b.channel}
                type="button"
                onClick={() => toggleChannelComposer(b.channel, phoneForRow, rowKey)}
                style={{
                  padding: "4px 9px",
                  borderRadius: 6,
                  border: `1px solid ${isSelected ? b.color : b.border}`,
                  background: isSelected ? b.color : b.bg,
                  color: isSelected ? "#ffffff" : b.color,
                  fontWeight: 700,
                  fontSize: 11.5,
                  cursor: "pointer",
                }}
              >
                {b.label}
              </button>
            );
          })}
        </div>

        {activeForRow && (
          <TemplateComposerPanel
            channel={activeForRow.channel}
            targetPhone={activeForRow.phone}
            targetEmail={enrichedLead?.email || ""}
            templates={templatesForActive}
            mergeTokens={{
              ...mergeTokens,
              phone: activeForRow.phone || mergeTokens.phone,
            }}
            hidePhoneNumbers={hidePhoneNumbers}
            onClose={() => setComposerState(null)}
            onNotify={onNotify}
          />
        )}
      </div>
    );
  }

  function handleDialPhone(phoneToDial, e) {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    if (!phoneToDial) return;
    setCallTargetPhone(phoneToDial);
    setCallPlacedForLead(true);
    callTimer.start();
    triggerTelephoneDialer(phoneToDial);
    onNotify?.(
      `Dialer ready for ${
        hidePhoneNumbers ? maskPhone(phoneToDial) : phoneToDial
      }.`
    );
  }

  function handleAddSecondaryPhone(e) {
    e?.preventDefault?.();
    const trimmed = newSecondaryPhoneInput.trim();
    if (!trimmed) return;
    if (!secondaryNumbers.includes(trimmed)) {
      setSecondaryNumbers((prev) => [...prev, trimmed]);
    }
    setCallTargetPhone(trimmed);
    setNewSecondaryPhoneInput("");
    setAddingSecondaryPhone(false);
  }

  function applyQuickFollowUpOffset(hoursToAdd) {
    const target = new Date(Date.now() + hoursToAdd * 3600 * 1000);
    setFollowUpDateTime(toLocalDateTimeInputValue(target));
    setCallValidationError("");
  }

  async function handleSaveSingleLeadCall() {
    if (!lead) return;

    if (showFollowUpField && !followUpDateTime) {
      setCallValidationError(
        `Disposition "${selectedDisposition}" requires a follow-up date and time.`
      );
      return;
    }

    if (showFollowUpField && followUpDateTime) {
      const selectedFuMs = new Date(followUpDateTime).getTime();
      const earliestAllowedMs = new Date(
        toLocalDateTimeInputValue(Date.now())
      ).getTime();
      if (Number.isNaN(selectedFuMs) || selectedFuMs < earliestAllowedMs) {
        setCallValidationError(
          "Backdated follow-ups are not allowed. Select current time or a future time."
        );
        return;
      }
    }

    setCallValidationError("");
    setSavingCall(true);
    try {
      const effectiveFollowUpIso =
        showFollowUpField && followUpDateTime
          ? new Date(followUpDateTime).toISOString()
          : null;
      const isCloseDisp =
        String(selectedDisposition || "").trim().toLowerCase() === "close";
      const isFollowUpDisp =
        Boolean(effectiveFollowUpIso) ||
        String(selectedDisposition || "").toLowerCase().includes("follow") ||
        String(selectedDisposition || "").toLowerCase().includes("call back") ||
        String(selectedDisposition || "").toLowerCase().includes("callback");

      // A status linked to the disposition / secondary wins over the old rules.
      const linkedStatus = resolveLinkedStatus(
        selectedDispositionObj,
        selectedSecondaryDisposition
      );

      const nextStatus = linkedStatus
        ? linkedStatus
        : isCloseDisp
        ? "closed"
        : isFollowUpDisp
        ? "follow_up"
        : selectedDisposition
        ? "contacted"
        : lead.status || "contacted";

      const existingCustom = getCustomFields(lead);
      const existingHistory = getInteractionHistory(lead);
      const cleanedFormData = Object.fromEntries(
        Object.entries(dynamicFormValues || {}).filter(
          ([k, v]) =>
            Boolean(k) &&
            v !== undefined &&
            v !== null &&
            String(v).trim() !== ""
        )
      );
      const activeFormNames = matchedForms.map((f) => f.name).filter(Boolean);

      const callDurationSec = callTimer.getElapsed();

      const newEntry = {
        id: `call-${Date.now()}`,
        timestamp: new Date().toISOString(),
        disposition: selectedDisposition || lead.disposition || "—",
        secondary_disposition: selectedSecondaryDisposition || "",
        sub_disposition: selectedSecondaryDisposition || "",
        comment: remark.trim() || "—",
        duration:
          callDurationSec > 0
            ? `${callDurationSec}s`
            : existingCustom.call_duration || "—",
        phone_dialed: callTargetPhone || primaryPhoneVal || lead.phone || "",
        form_data:
          Object.keys(cleanedFormData).length > 0 ? cleanedFormData : undefined,
      };

      const mergedCustom = {
        ...existingCustom,
        ...customFieldEdits,
        secondary_phones: secondaryNumbers,
        secondary_disposition: selectedSecondaryDisposition || "",
        sub_disposition: selectedSecondaryDisposition || "",
        ...(remark.trim() ? { remark: remark.trim() } : {}),
        ...(Object.keys(cleanedFormData).length > 0
          ? {
              call_form_data: {
                ...(existingCustom.call_form_data || {}),
                ...cleanedFormData,
              },
              form_responses: {
                ...(existingCustom.form_responses || {}),
                ...cleanedFormData,
              },
              ...(activeFormNames.length > 0
                ? { form_name: activeFormNames.join(", ") }
                : {}),
              ...cleanedFormData,
            }
          : {}),
        call_history: [newEntry, ...existingHistory],
      };

      const patchPayload = {
        name: leadNameVal.trim() || lead.name,
        phone: canEditPrimaryPhone
          ? primaryPhoneVal.trim() || lead.phone
          : lead.phone,
        status: nextStatus,
        disposition: selectedDisposition || lead.disposition || null,
        secondary_disposition: selectedSecondaryDisposition || null,
        sub_disposition: selectedSecondaryDisposition || null,
        follow_up_at: effectiveFollowUpIso,
        last_called_at: new Date().toISOString(),
        notes: remark.trim() || lead.notes || null,
        ...(mergedCustom.amount !== undefined ? { amount: mergedCustom.amount } : {}),
        ...(mergedCustom.serial_number !== undefined
          ? { serial_number: mergedCustom.serial_number }
          : {}),
        custom_fields: mergedCustom,
      };

      // Record the call (duration + connected / not connected from the
      // disposition) so reports and history count it. Never blocks saving.
      if (session?.access_token) {
        try {
          await safeJsonFetch("/api/calls", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              ...(profile?.role === "super_admin" && selectedTenantScope
                ? { tenant_id: selectedTenantScope }
                : {}),
              project_id: lead.project_id || null,
              lead_id: lead.id,
              phone: callTargetPhone || primaryPhoneVal || lead.phone,
              status: callStatusFromDisposition(selectedDisposition),
              disposition: selectedDisposition || null,
              notes: remark.trim() || null,
              duration_seconds: callDurationSec,
            }),
          });
        } catch {
          // call log is best-effort
        }
      }

      if (session?.access_token) {
        const res = await safeJsonFetch("/api/leads", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: lead.id,
            lead_ids: [lead.id],
            ...patchPayload,
            ...(profile?.role === "super_admin" && selectedTenantScope
              ? { tenant_id: selectedTenantScope }
              : {}),
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to save call details.");
          return;
        }
      }

      hydratedKeyRef.current = "";
      onPatchLeads?.([lead.id], patchPayload);
      onNotify?.(
        `Saved call details for ${
          patchPayload.name ||
          (hidePhoneNumbers ? maskPhone(patchPayload.phone) : patchPayload.phone)
        }.`
      );
      onClose?.();
      await onReload?.();
    } finally {
      setSavingCall(false);
    }
  }

  const existingCustom = getCustomFields(lead);
  const savedFormData = getSavedFormDataMap(lead);
  const allHistory = getInteractionHistory(lead);
  const latestThreeHistory = allHistory.slice(0, 3);
  const uploadTypeText = getUploadTypeLabel(lead);
  const createdAtText = formatCreatedDateTime(lead);
  const activeFollowUpLabel = formatFollowUpLabel(lead);

  return (
    <section style={{ display: "grid", gap: 14 }}>
      <MobilePhoneCallModal
        callInfo={mobileCallModalInfo}
        hidePhoneNumbers={hidePhoneNumbers}
        onClose={() => setMobileCallModalInfo(null)}
        onNotify={onNotify}
      />

      <div
        style={{
          padding: "12px 16px",
          borderRadius: 10,
          border: "1px solid #cbd5e1",
          background: "#f8fafc",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
          fontSize: 12.5,
        }}
      >
        <div>
          Single Lead Calling ·{" "}
          <strong>
            {leadNameVal ||
              lead.name ||
              (hidePhoneNumbers ? maskPhone(lead.phone) : lead.phone)}
          </strong>
        </div>
        <button
          type="button"
          onClick={() => {
            hydratedKeyRef.current = "";
            onClose?.();
          }}
          style={{
            padding: "5px 11px",
            borderRadius: 7,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#334155",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          ← Back to Filtered Prospects
        </button>
      </div>

      <div
        style={{
          padding: 18,
          borderRadius: 10,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          display: "grid",
          gap: 16,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "grid", gap: 4 }}>
            <h3 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#0f172a" }}>
              {leadNameVal || lead.name || "Unnamed Prospect"}
            </h3>
            {activeFollowUpLabel && (
              <div style={{ fontSize: 12.5, fontWeight: 700, color: "#b45309" }}>
                Follow-up scheduled for: {activeFollowUpLabel}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setProspectDetailsOpen((prev) => !prev)}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border: "1px solid #86efac",
              background: prospectDetailsOpen ? "#dcfce7" : "#f0fdf4",
              color: "#166534",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {prospectDetailsOpen ? "Hide Prospect Details ▲" : "Show Prospect Details ▼"}
          </button>
        </div>

        {prospectDetailsOpen && (
          <div
            style={{
              border: "1px solid #bbf7d0",
              borderRadius: 8,
              overflow: "hidden",
              background: "#ffffff",
            }}
          >
            <div
              style={{
                padding: "8px 14px",
                background: "#dcfce7",
                color: "#166534",
                fontWeight: 700,
                fontSize: 13,
              }}
            >
              Prospect details
            </div>

            <div style={{ padding: 14, display: "grid", gap: 10, fontSize: 13 }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "150px 1fr",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <strong style={{ color: "#334155" }}>Name</strong>
                {editingName ? (
                  <div
                    style={{
                      display: "flex",
                      gap: 8,
                      alignItems: "center",
                      flexWrap: "wrap",
                    }}
                  >
                    <input
                      type="text"
                      value={leadNameVal}
                      onChange={(e) => setLeadNameVal(e.target.value)}
                      style={{
                        padding: "5px 8px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        minWidth: 200,
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setEditingName(false)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        background: "#f8fafc",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      Done
                    </button>
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      gap: 10,
                      alignItems: "center",
                      flexWrap: "wrap",
                    }}
                  >
                    <span>{leadNameVal || "—"}</span>
                    <button
                      type="button"
                      onClick={() => setEditingName(true)}
                      style={{
                        padding: "2px 8px",
                        borderRadius: 5,
                        border: "1px solid #cbd5e1",
                        background: "#f8fafc",
                        color: "#0f766e",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      edit
                    </button>
                  </div>
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                <strong style={{ color: "#334155" }}>Source</strong>
                <span>{lead.source || "—"}</span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                <strong style={{ color: "#334155" }}>Upload Type</strong>
                <span style={{ color: "#0f172a", fontWeight: 600 }}>{uploadTypeText}</span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                <strong style={{ color: "#334155" }}>Created At</strong>
                <span>{createdAtText}</span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                <strong style={{ color: "#334155" }}>Follow-Up Detail</strong>
                <span
                  style={{
                    color: activeFollowUpLabel ? "#b45309" : "#64748b",
                    fontWeight: activeFollowUpLabel ? 700 : 400,
                  }}
                >
                  {activeFollowUpLabel ? `Follow-up on ${activeFollowUpLabel}` : "No follow-up set"}
                </span>
              </div>

              <div
                style={{
                  marginTop: 4,
                  paddingTop: 10,
                  borderTop: "1px solid #e2e8f0",
                  display: "grid",
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: "#475569" }}>
                  Custom Fields
                </div>

                {displayedCustomFields.map((cf) => {
                  const key = cf.field_key;
                  const editable = cf.is_editable !== false;
                  const isEditingThis = Boolean(editable && editingFieldKeys[key]);
                  const currentVal =
                    key in customFieldEdits
                      ? customFieldEdits[key]
                      : existingCustom[key] ?? "";
                  const isPhoneField =
                    key === "phone" ||
                    String(cf.label || "").toLowerCase().includes("phone");

                  return (
                    <div
                      key={cf.id || key}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "150px 1fr",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <strong style={{ color: "#334155" }}>{cf.label || key}</strong>

                      {isEditingThis && !(hidePhoneNumbers && isPhoneField) ? (
                        <div
                          style={{
                            display: "flex",
                            gap: 8,
                            alignItems: "center",
                            flexWrap: "wrap",
                          }}
                        >
                          {cf.field_type === "select" ? (
                            <select
                              value={currentVal}
                              onChange={(e) =>
                                setCustomFieldEdits((prev) => ({
                                  ...prev,
                                  [key]: e.target.value,
                                }))
                              }
                              style={{
                                padding: "5px 8px",
                                borderRadius: 6,
                                border: "1px solid #cbd5e1",
                              }}
                            >
                              <option value="">-- Select --</option>
                              {(cf.options || []).map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type={
                                cf.field_type === "number"
                                  ? "number"
                                  : cf.field_type === "date"
                                  ? "date"
                                  : "text"
                              }
                              value={currentVal}
                              onChange={(e) =>
                                setCustomFieldEdits((prev) => ({
                                  ...prev,
                                  [key]: e.target.value,
                                }))
                              }
                              style={{
                                padding: "5px 8px",
                                borderRadius: 6,
                                border: "1px solid #cbd5e1",
                                minWidth: 180,
                              }}
                            />
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setEditingFieldKeys((prev) => ({ ...prev, [key]: false }))
                            }
                            style={{
                              padding: "4px 10px",
                              borderRadius: 6,
                              border: "1px solid #cbd5e1",
                              background: "#f8fafc",
                              fontSize: 12,
                              cursor: "pointer",
                            }}
                          >
                            Done
                          </button>
                        </div>
                      ) : (
                        <div
                          style={{
                            display: "flex",
                            gap: 10,
                            alignItems: "center",
                            flexWrap: "wrap",
                          }}
                        >
                          <span>
                            {currentVal !== ""
                              ? hidePhoneNumbers && isPhoneField
                                ? maskPhone(currentVal)
                                : String(currentVal)
                              : "N/A"}
                          </span>
                          {editable && !(hidePhoneNumbers && isPhoneField) && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingFieldKeys((prev) => ({ ...prev, [key]: true }))
                              }
                              style={{
                                padding: "2px 8px",
                                borderRadius: 5,
                                border: "1px solid #cbd5e1",
                                background: "#f8fafc",
                                color: "#0f766e",
                                fontSize: 11.5,
                                fontWeight: 600,
                                cursor: "pointer",
                              }}
                            >
                              edit
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {displayedCustomFields.length === 0 && (
                  <div style={{ fontSize: 12, color: "#64748b" }}>
                    No custom fields configured for this campaign.
                  </div>
                )}

                {Object.keys(savedFormData).length > 0 && (
                  <div
                    style={{
                      marginTop: 4,
                      paddingTop: 8,
                      borderTop: "1px dashed #cbd5e1",
                      display: "grid",
                      gap: 6,
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 700, color: "#0f766e" }}>
                      Saved Form Data
                      {existingCustom.form_name ? ` (${existingCustom.form_name})` : ""}
                    </div>
                    {Object.entries(savedFormData).map(([fk, fv]) => (
                      <div
                        key={fk}
                        style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}
                      >
                        <strong style={{ color: "#334155" }}>{fk}</strong>
                        <span>
                          {hidePhoneNumbers && fk.toLowerCase().includes("phone")
                            ? maskPhone(fv)
                            : String(fv)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div style={{ display: "grid", gap: 6 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <strong style={{ fontSize: 13, color: "#0f172a" }}>History</strong>
            <span style={{ fontSize: 11.5, color: "#64748b" }}>
              {allHistory.length} total interaction(s) · showing latest{" "}
              {Math.min(3, allHistory.length)} (click to expand)
            </span>
          </div>

          {latestThreeHistory.length > 0 ? (
            <div style={{ display: "grid", gap: 6 }}>
              {latestThreeHistory.map((item) => {
                const isOpen = Boolean(expandedHistoryIds[item.id]);
                const formattedDate = item.timestamp
                  ? new Date(item.timestamp).toLocaleString()
                  : "Recent interaction";
                return (
                  <div
                    key={item.id}
                    style={{
                      borderRadius: 7,
                      border: "1px solid #bae6fd",
                      background: "#f0f9ff",
                      overflow: "hidden",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedHistoryIds((prev) => ({
                          ...prev,
                          [item.id]: !prev[item.id],
                        }))
                      }
                      style={{
                        width: "100%",
                        padding: "8px 12px",
                        background: "transparent",
                        border: "none",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        color: "#0369a1",
                        fontSize: 12.5,
                        fontWeight: 600,
                        textAlign: "left",
                        cursor: "pointer",
                      }}
                    >
                      <span>
                        {formattedDate} · <strong>{item.disposition}</strong>
                        {item.secondaryDisposition ? ` (${item.secondaryDisposition})` : ""}
                      </span>
                      <span>{isOpen ? "Hide details ▲" : "View details ▼"}</span>
                    </button>

                    {isOpen && (
                      <div
                        style={{
                          padding: "8px 12px 10px",
                          borderTop: "1px solid #bae6fd",
                          background: "#ffffff",
                          fontSize: 12,
                          color: "#334155",
                          display: "grid",
                          gap: 4,
                        }}
                      >
                        <div>
                          <strong>Disposition:</strong> {item.disposition || "—"}
                        </div>
                        {item.secondaryDisposition && (
                          <div>
                            <strong>Secondary Disposition:</strong> {item.secondaryDisposition}
                          </div>
                        )}
                        <div>
                          <strong>Comment / Remark:</strong> {item.comment || "—"}
                        </div>
                        <div>
                          <strong>Call Duration:</strong> {item.duration || "—"}
                        </div>
                        {item.details && (
                          <div>
                            <strong>Call Info:</strong> {item.details}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              style={{
                padding: "8px 12px",
                borderRadius: 7,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                color: "#64748b",
                fontSize: 12,
              }}
            >
              No previous call history for this prospect.
            </div>
          )}
        </div>

        <div style={{ display: "grid", gap: 8 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <strong style={{ fontSize: 13, color: "#0f172a" }}>Call</strong>
            <button
              type="button"
              onClick={() => setAddingSecondaryPhone((prev) => !prev)}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                color: "#0f172a",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {addingSecondaryPhone ? "Close Secondary Number" : "+ Add Another Number"}
            </button>
          </div>

          <div
            style={{
              display: "flex",
              gap: 10,
              alignItems: "center",
              flexWrap: "wrap",
              fontSize: 13,
            }}
          >
            {canEditPrimaryPhone && editingPrimaryPhone ? (
              <>
                <input
                  type="tel"
                  value={primaryPhoneVal}
                  onChange={(e) => {
                    setPrimaryPhoneVal(e.target.value);
                    setCallTargetPhone(e.target.value);
                  }}
                  style={{
                    padding: "5px 8px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    minWidth: 160,
                  }}
                />
                <button
                  type="button"
                  onClick={() => setEditingPrimaryPhone(false)}
                  style={{
                    padding: "4px 10px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#f8fafc",
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Done
                </button>
              </>
            ) : (
              <>
                <strong>
                  {primaryPhoneVal
                    ? hidePhoneNumbers
                      ? maskPhone(primaryPhoneVal)
                      : primaryPhoneVal
                    : "No primary number"}
                </strong>

                {primaryPhoneVal && (
                  <button
                    type="button"
                    onClick={(e) => handleDialPhone(primaryPhoneVal, e)}
                    style={{
                      padding: "5px 12px",
                      borderRadius: 6,
                      border: "1px solid #15803d",
                      background: "#16a34a",
                      color: "#ffffff",
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Call {hidePhoneNumbers ? maskPhone(primaryPhoneVal) : primaryPhoneVal}
                  </button>
                )}

                {renderTemplatePickerButtons(primaryPhoneVal, "primary")}

                {callPlacedForLead && callTargetPhone === primaryPhoneVal && (
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: "#047857" }}>
                    Dialed {hidePhoneNumbers ? maskPhone(primaryPhoneVal) : primaryPhoneVal} ({formatCallClock(callTimer.seconds)})
                  </span>
                )}

                {canEditPrimaryPhone && (
                  <button
                    type="button"
                    onClick={() => setEditingPrimaryPhone(true)}
                    style={{
                      padding: "3px 8px",
                      borderRadius: 5,
                      border: "1px solid #cbd5e1",
                      background: "#f8fafc",
                      color: "#334155",
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    edit number
                  </button>
                )}
              </>
            )}
          </div>

          {secondaryNumbers.map((secNum, idx) => (
            <div
              key={`${secNum}-${idx}`}
              style={{
                display: "flex",
                gap: 10,
                alignItems: "center",
                flexWrap: "wrap",
                fontSize: 13,
              }}
            >
              <span>
                <strong>{hidePhoneNumbers ? maskPhone(secNum) : secNum}</strong>{" "}
                <span style={{ fontSize: 11.5, color: "#64748b" }}>(Secondary)</span>
              </span>
              <button
                type="button"
                onClick={(e) => handleDialPhone(secNum, e)}
                style={{
                  padding: "5px 12px",
                  borderRadius: 6,
                  border: "1px solid #15803d",
                  background: "#16a34a",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Call {hidePhoneNumbers ? maskPhone(secNum) : secNum}
              </button>
              {renderTemplatePickerButtons(secNum, `secondary-${idx}`)}
            </div>
          ))}

          {addingSecondaryPhone && (
            <div
              style={{
                display: "flex",
                gap: 8,
                alignItems: "center",
                flexWrap: "wrap",
                marginTop: 2,
              }}
            >
              <input
                type="tel"
                placeholder="Enter additional phone number..."
                value={newSecondaryPhoneInput}
                onChange={(e) => setNewSecondaryPhoneInput(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  minWidth: 210,
                  fontSize: 12.5,
                }}
              />
              <button
                type="button"
                onClick={handleAddSecondaryPhone}
                style={{
                  padding: "6px 12px",
                  borderRadius: 6,
                  border: "1px solid #1d4ed8",
                  background: "#2563eb",
                  color: "#ffffff",
                  fontWeight: 600,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Add Number
              </button>
            </div>
          )}
        </div>

        <div style={{ display: "grid", gap: 8 }}>
          <strong style={{ fontSize: 13, color: "#0f172a" }}>Disposition</strong>
          {campaignDispositions.length > 0 ? (
            <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
              {campaignDispositions.map((disp) => (
                <label
                  key={disp.name}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="radio"
                    name="single_lead_disposition"
                    value={disp.name}
                    checked={selectedDisposition === disp.name}
                    onChange={(e) => {
                      const nextDisp = e.target.value;
                      setSelectedDisposition(nextDisp);
                      const nextObj = campaignDispositions.find(
                        (d) => d.name.toLowerCase() === nextDisp.toLowerCase()
                      );
                      const nextSecList = extractSecondaryOptions(nextObj);
                      setSelectedSecondaryDisposition(nextSecList[0] || "");
                      setCallValidationError("");
                      const needsFu = dispositionNeedsFollowUp(
                        nextObj,
                        nextDisp,
                        nextSecList[0] || ""
                      );
                      if (needsFu) {
                        const nowStr = toLocalDateTimeInputValue(Date.now());
                        setFollowUpDateTime((prev) =>
                          prev && prev >= nowStr ? prev : nowStr
                        );
                      }
                    }}
                  />
                  <span>{disp.name}</span>
                </label>
              ))}
            </div>
          ) : (
            <div
              style={{
                padding: "8px 12px",
                borderRadius: 7,
                background: "#fef2f2",
                border: "1px solid #fecaca",
                color: "#991b1b",
                fontSize: 12.5,
              }}
            >
              No disposition configured for this campaign.
            </div>
          )}

          {secondaryDispositionOptions.length > 0 && (
            <label
              style={{
                marginTop: 6,
                maxWidth: 320,
                fontSize: 12.5,
                fontWeight: 700,
                color: "#334155",
                display: "grid",
                gap: 4,
              }}
            >
              <span>Secondary Disposition ({selectedDisposition})</span>
              <select
                value={selectedSecondaryDisposition}
                onChange={(e) => {
                  const nextSec = e.target.value;
                  setSelectedSecondaryDisposition(nextSec);
                  setCallValidationError("");
                  if (dispositionNeedsFollowUp(selectedDispositionObj, selectedDisposition, nextSec)) {
                    const nowStr = toLocalDateTimeInputValue(Date.now());
                    setFollowUpDateTime((prev) =>
                      prev && prev >= nowStr ? prev : nowStr
                    );
                  }
                }}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 13,
                }}
              >
                {secondaryDispositionOptions.map((secOpt) => (
                  <option key={secOpt} value={secOpt}>
                    {secOpt}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {matchedForms.length > 0 && (
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              display: "grid",
              gap: 10,
            }}
          >
            <strong style={{ fontSize: 13, color: "#0f172a" }}>Form</strong>
            {matchedForms.map((fm) => (
              <div key={fm.id} style={{ display: "grid", gap: 8 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
                  {fm.name}
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                    gap: 10,
                  }}
                >
                  {(fm.fields || []).map((ff) => {
                    const val = dynamicFormValues[ff.key] ?? "";
                    if (ff.field_type === "select") {
                      return (
                        <label key={ff.key} style={{ fontSize: 12, fontWeight: 600 }}>
                          {ff.label}
                          <select
                            value={val}
                            onChange={(e) =>
                              setDynamicFormValues((prev) => ({
                                ...prev,
                                [ff.key]: e.target.value,
                              }))
                            }
                            style={{
                              width: "100%",
                              marginTop: 4,
                              padding: "6px 8px",
                              borderRadius: 6,
                              border: "1px solid #cbd5e1",
                              background: "#ffffff",
                            }}
                          >
                            <option value="">-- Select --</option>
                            {(ff.options || []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    }
                    if (ff.field_type === "radio") {
                      return (
                        <div key={ff.key} style={{ fontSize: 12, fontWeight: 600 }}>
                          <div>{ff.label}</div>
                          <div
                            style={{
                              display: "flex",
                              gap: 10,
                              flexWrap: "wrap",
                              marginTop: 4,
                            }}
                          >
                            {(ff.options || []).map((opt) => (
                              <label
                                key={opt}
                                style={{ fontWeight: 400, cursor: "pointer" }}
                              >
                                <input
                                  type="radio"
                                  name={`single_form_${fm.id}_${ff.key}`}
                                  checked={val === opt}
                                  onChange={() =>
                                    setDynamicFormValues((prev) => ({
                                      ...prev,
                                      [ff.key]: opt,
                                    }))
                                  }
                                />{" "}
                                {opt}
                              </label>
                            ))}
                          </div>
                        </div>
                      );
                    }
                    return (
                      <label key={ff.key} style={{ fontSize: 12, fontWeight: 600 }}>
                        {ff.label}
                        <input
                          type={
                            ff.field_type === "number"
                              ? "number"
                              : ff.field_type === "date"
                              ? "date"
                              : "text"
                          }
                          value={val}
                          onChange={(e) =>
                            setDynamicFormValues((prev) => ({
                              ...prev,
                              [ff.key]: e.target.value,
                            }))
                          }
                          style={{
                            width: "100%",
                            marginTop: 4,
                            padding: "6px 8px",
                            borderRadius: 6,
                            border: "1px solid #cbd5e1",
                            background: "#ffffff",
                            boxSizing: "border-box",
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 12,
            alignItems: "start",
          }}
        >
          {showFollowUpField && (
            <div
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                border: callValidationError ? "1px solid #dc2626" : "1px solid #fde68a",
                background: "#fffbeb",
                display: "grid",
                gap: 6,
              }}
            >
              <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
                Future Follow-Up Date &amp; Time * (Current or Future Only)
                <input
                  type="datetime-local"
                  min={minAllowedFollowUpInput}
                  value={followUpDateTime}
                  onChange={(e) => {
                    const picked = e.target.value;
                    const earliest = toLocalDateTimeInputValue(Date.now());
                    if (picked && picked < earliest) {
                      setFollowUpDateTime(earliest);
                      setCallValidationError(
                        "Cannot pick a past date/time. Reset to current time."
                      );
                      return;
                    }
                    setFollowUpDateTime(picked);
                    setCallValidationError("");
                  }}
                  style={{
                    width: "100%",
                    marginTop: 4,
                    padding: "6px 8px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    boxSizing: "border-box",
                  }}
                />
              </label>

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {[
                  { label: "+5m", hours: 5 / 60 },
                  { label: "+15m", hours: 15 / 60 },
                  { label: "+1h", hours: 1 },
                  { label: "+3h", hours: 3 },
                  { label: "+1d", hours: 24 },
                  { label: "+2d", hours: 48 },
                  { label: "+3d", hours: 72 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyQuickFollowUpOffset(preset.hours)}
                    style={{
                      padding: "3px 8px",
                      borderRadius: 5,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      color: "#0f172a",
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
            Remark
            <input
              type="text"
              placeholder="Enter call remark..."
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              style={{
                width: "100%",
                marginTop: 4,
                padding: "6px 8px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                boxSizing: "border-box",
              }}
            />
          </label>
        </div>

        {callValidationError && (
          <div
            role="alert"
            style={{
              padding: "8px 12px",
              borderRadius: 7,
              border: "1px solid #fca5a5",
              background: "#fef2f2",
              color: "#b91c1c",
              fontSize: 12.5,
              fontWeight: 700,
            }}
          >
            {callValidationError}
          </div>
        )}

        <div
          style={{
            paddingTop: 12,
            borderTop: "1px solid #e2e8f0",
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            disabled={savingCall}
            onClick={handleSaveSingleLeadCall}
            style={{
              padding: "7px 16px",
              borderRadius: 6,
              border: "1px solid #047857",
              background: "#059669",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            {savingCall ? "Saving..." : "Save"}
          </button>

          <button
            type="button"
            disabled={savingCall}
            onClick={() => {
              hydratedKeyRef.current = "";
              onClose?.();
            }}
            style={{
              padding: "7px 14px",
              borderRadius: 6,
              border: "1px solid #ea580c",
              background: "#f97316",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    </section>
  );
}
