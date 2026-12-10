"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

const CALL_ALLOWED_ROLES = new Set([
  "supervisor",
  "sv",
  "team_leader",
  "team_lead",
  "tl",
  "agent",
  "telecaller",
]);

function canRoleMakePendingCalls(role) {
  const normalized = String(role || "").trim().toLowerCase();
  return CALL_ALLOWED_ROLES.has(normalized);
}

function getCustomFields(lead) {
  return lead?.custom_fields && typeof lead.custom_fields === "object"
    ? lead.custom_fields
    : {};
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

function extractSecondaryOptions(disp) {
  const raw = Array.isArray(disp?.secondary_options)
    ? disp.secondary_options
    : Array.isArray(disp?.sub_dispositions)
    ? disp.sub_dispositions
    : typeof disp?.secondary_options === "string"
    ? disp.secondary_options.split(",")
    : typeof disp?.sub_dispositions === "string"
    ? disp.sub_dispositions.split(",")
    : [];
  return raw.map((s) => String(s || "").trim()).filter(Boolean);
}

function getSavedFormDataMap(lead) {
  const cf = getCustomFields(lead);
  if (cf.call_form_data && typeof cf.call_form_data === "object") {
    return cf.call_form_data;
  }
  if (cf.form_responses && typeof cf.form_responses === "object") {
    return cf.form_responses;
  }
  return {};
}

function getUploadTypeLabel(lead) {
  const cf = getCustomFields(lead);
  const raw = String(
    lead?.upload_type ||
      lead?.ingestion_type ||
      lead?.entry_type ||
      cf?.upload_type ||
      cf?.ingestion_type ||
      cf?.entry_type ||
      lead?.source ||
      ""
  )
    .trim()
    .toLowerCase();

  if (
    raw.includes("api") ||
    raw.includes("webhook") ||
    raw.includes("ingest") ||
    raw.includes("rest")
  ) {
    return "API";
  }
  if (
    raw.includes("csv") ||
    raw.includes("excel") ||
    raw.includes("xls") ||
    raw.includes("xlsx") ||
    raw.includes("file") ||
    raw.includes("upload") ||
    raw.includes("bulk")
  ) {
    return "CSV";
  }
  if (raw.includes("manual") || raw.includes("ui") || raw.includes("form")) {
    return "Manual";
  }
  return raw ? raw.toUpperCase() : "Manual";
}

function formatCreatedDateTime(lead) {
  const raw =
    lead?.created_at ||
    lead?.createdAt ||
    getCustomFields(lead)?.created_at ||
    "";
  if (!raw) return "—";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return String(raw);
  return parsed.toLocaleString();
}

function formatFollowUpLabel(lead) {
  if (!lead?.follow_up_at) return "";
  const d = new Date(lead.follow_up_at);
  if (Number.isNaN(d.getTime())) return String(lead.follow_up_at);
  return d.toLocaleString();
}

function toLocalDateTimeInputValue(dateOrMs = Date.now()) {
  const d = new Date(dateOrMs);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function dispositionNeedsFollowUp(dispObj, dispName) {
  if (dispObj && typeof dispObj.requires_followup === "boolean") {
    return dispObj.requires_followup;
  }
  const lower = String(dispName || "").toLowerCase();
  return (
    lower.includes("follow") ||
    lower.includes("call back") ||
    lower.includes("callback")
  );
}

function getInteractionHistory(lead) {
  const cf = getCustomFields(lead);
  const rawList = Array.isArray(lead?.call_history)
    ? lead.call_history
    : Array.isArray(lead?.interactions)
    ? lead.interactions
    : Array.isArray(cf?.call_history)
    ? cf.call_history
    : [];

  if (rawList.length > 0) {
    return rawList.map((entry, idx) => ({
      id: entry?.id || `hist-${idx}`,
      timestamp: entry?.timestamp || entry?.called_at || entry?.created_at || "",
      disposition: entry?.disposition || "—",
      secondaryDisposition:
        entry?.secondary_disposition || entry?.sub_disposition || "",
      comment: entry?.comment || entry?.remark || entry?.notes || "—",
      duration: entry?.duration || entry?.call_duration || "—",
      details: entry?.details || entry?.info || "",
    }));
  }

  if (lead?.last_called_at || lead?.disposition || lead?.notes) {
    return [
      {
        id: `hist-latest-${lead?.id || "0"}`,
        timestamp: lead.last_called_at || lead.updated_at || "",
        disposition: lead.disposition || "—",
        secondaryDisposition: getSecondaryDisposition(lead),
        comment: lead.notes || cf?.remark || "—",
        duration: lead.call_duration || cf?.call_duration || "—",
        details: cf?.call_details || "",
      },
    ];
  }

  return [];
}

function maskPhone(phone) {
  const raw = String(phone || "");
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function isClosedOrCompletedLead(lead, nowMs = Date.now()) {
  if (!lead) return true;
  if (lead?.is_closed === true || lead?.is_deleted === true) return true;
  if (lead?.follow_up_at) {
    const fuMs = new Date(lead.follow_up_at).getTime();
    if (!Number.isNaN(fuMs) && fuMs > nowMs) return true;
  }
  const st = String(lead?.status || "").trim().toLowerCase();
  if (
    ["closed", "converted", "completed", "won", "lost", "archived", "deleted"].includes(
      st
    )
  ) {
    return true;
  }
  const disp = String(lead?.disposition || "").trim().toLowerCase();
  return disp === "close" || disp === "closed";
}

function isFollowUpLead(lead) {
  if (!lead) return false;
  const st = String(lead.status || "").toLowerCase();
  const disp = String(lead.disposition || "").toLowerCase();
  return (
    Boolean(lead.follow_up_at) ||
    st === "follow_up" ||
    disp.includes("call back") ||
    disp.includes("callback")
  );
}

function isFreshUnattendedLead(lead) {
  if (!lead) return false;
  if (isFollowUpLead(lead)) return false;
  const st = String(lead.status || "new").toLowerCase();
  const hasCalledAt = Boolean(lead.last_called_at);
  return !hasCalledAt && !lead.disposition && st === "new";
}

function isPendingCallLead(lead, nowMs = Date.now()) {
  if (!lead || isClosedOrCompletedLead(lead, nowMs)) return false;
  return true;
}

/**
 * Sorts so leads assigned to the current user come first, followed by unassigned leads,
 * ordered by overdue follow-up, follow-up timestamp, and creation time.
 */
function sortAssignedFirstThenUnassigned(list, currentUserId, nowMs) {
  return [...list].sort((a, b) => {
    const aAssignedToMe =
      currentUserId && String(a?.assigned_to || "") === String(currentUserId) ? 0 : 1;
    const bAssignedToMe =
      currentUserId && String(b?.assigned_to || "") === String(currentUserId) ? 0 : 1;
    if (aAssignedToMe !== bAssignedToMe) return aAssignedToMe - bAssignedToMe;

    const aUnassigned = !a?.assigned_to ? 0 : 1;
    const bUnassigned = !b?.assigned_to ? 0 : 1;
    if (aUnassigned !== bUnassigned) return aUnassigned - bUnassigned;

    const aOverdue =
      a?.follow_up_at && new Date(a.follow_up_at).getTime() <= nowMs ? 0 : 1;
    const bOverdue =
      b?.follow_up_at && new Date(b.follow_up_at).getTime() <= nowMs ? 0 : 1;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;

    const aFu = a?.follow_up_at
      ? new Date(a.follow_up_at).getTime()
      : Number.POSITIVE_INFINITY;
    const bFu = b?.follow_up_at
      ? new Date(b.follow_up_at).getTime()
      : Number.POSITIVE_INFINITY;
    if (aFu !== bFu) return aFu - bFu;

    const aCreated = a?.created_at ? new Date(a.created_at).getTime() : 0;
    const bCreated = b?.created_at ? new Date(b.created_at).getTime() : 0;
    return aCreated - bCreated;
  });
}

function normalizeTokenKey(key) {
  return String(key || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function applyTemplateMergeTokens(text, tokenMap = {}) {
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

  out = out.replace(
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

function getTemplateSubject(tpl) {
  return (
    tpl?.subject ??
    tpl?.email_subject ??
    tpl?.title ??
    tpl?.template_subject ??
    ""
  );
}

function getTemplateBody(tpl) {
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

function QueueTemplateComposerPanel({
  channel,
  targetPhone,
  targetEmail,
  templates = [],
  mergeTokens = {},
  campaignName,
  hidePhoneNumbers = false,
  onClose,
  onNotify,
}) {
  const initialTemplate = templates[0] || null;
  const [selectedTemplateId, setSelectedTemplateId] = useState(
    initialTemplate ? String(initialTemplate.id || initialTemplate.name || "0") : ""
  );
  const [recipientEmail, setRecipientEmail] = useState(targetEmail || "");
  const [subjectDirty, setSubjectDirty] = useState(false);
  const [bodyDirty, setBodyDirty] = useState(false);

  const computedSubject = useMemo(() => {
    const chosen = templates.find(
      (t, idx) => String(t.id || t.name || idx) === String(selectedTemplateId)
    );
    const rawSubj =
      getTemplateSubject(chosen) || `Update from ${campaignName || "CRM"}`;
    return applyTemplateMergeTokens(rawSubj, mergeTokens);
  }, [templates, selectedTemplateId, campaignName, mergeTokens]);

  const computedBody = useMemo(() => {
    const chosen = templates.find(
      (t, idx) => String(t.id || t.name || idx) === String(selectedTemplateId)
    );
    const rawBody = getTemplateBody(chosen);
    if (rawBody) {
      return applyTemplateMergeTokens(rawBody, mergeTokens);
    }
    return applyTemplateMergeTokens(
      `Hello {{customer_name}}, regarding {{campaign_name}}.`,
      mergeTokens
    );
  }, [templates, selectedTemplateId, mergeTokens]);

  const [emailSubject, setEmailSubject] = useState(computedSubject);
  const [messageBody, setMessageBody] = useState(computedBody);
  const [openingApp, setOpeningApp] = useState(false);

  useEffect(() => {
    if (targetEmail && !recipientEmail) {
      setRecipientEmail(targetEmail);
    }
  }, [targetEmail, recipientEmail]);

  useEffect(() => {
    if (!subjectDirty) {
      setEmailSubject(computedSubject);
    }
  }, [computedSubject, subjectDirty]);

  useEffect(() => {
    if (!bodyDirty) {
      setMessageBody(computedBody);
    }
  }, [computedBody, bodyDirty]);

  function handlePickTemplate(nextId) {
    setSelectedTemplateId(nextId);
    setSubjectDirty(false);
    setBodyDirty(false);

    const chosen = templates.find(
      (t, idx) => String(t.id || t.name || idx) === String(nextId)
    );
    if (!chosen) {
      setMessageBody(
        applyTemplateMergeTokens(
          `Hello {{customer_name}}, regarding {{campaign_name}}.`,
          mergeTokens
        )
      );
      return;
    }

    const rawSubj = getTemplateSubject(chosen);
    if (rawSubj) {
      setEmailSubject(applyTemplateMergeTokens(rawSubj, mergeTokens));
    }
    const rawBody = getTemplateBody(chosen);
    setMessageBody(
      applyTemplateMergeTokens(
        rawBody || `Hello {{customer_name}}, regarding {{campaign_name}}.`,
        mergeTokens
      )
    );
  }

  function handleOpenLocalChannel() {
    if (openingApp) return;
    const trimmedMsg = applyTemplateMergeTokens(messageBody.trim(), mergeTokens);
    if (!trimmedMsg) {
      onNotify?.("Please enter a message before sending.");
      return;
    }
    if (channel === "email" && !String(recipientEmail || "").trim()) {
      onNotify?.("Please enter a recipient email address.");
      return;
    }
    if (
      (channel === "whatsapp" || channel === "sms") &&
      !String(targetPhone || "").trim()
    ) {
      onNotify?.("No phone number available for this prospect.");
      return;
    }

    setOpeningApp(true);
    try {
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
        onClose?.();
        return;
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
        onClose?.();
        return;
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
              onChange={(e) => {
                setSubjectDirty(true);
                setEmailSubject(e.target.value);
              }}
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
          onChange={(e) => {
            setBodyDirty(true);
            setMessageBody(e.target.value);
          }}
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
          onClick={handleOpenLocalChannel}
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
          {openingApp
            ? "Opening..."
            : channel === "whatsapp"
            ? "Open WhatsApp"
            : channel === "sms"
            ? "Send via SMS"
            : "Send via Mail"}
        </button>
      </div>
    </div>
  );
}

export default function CampaignPendingCallsTab({
  session,
  profile,
  selectedTenantScope,
  campaign,
  teamUsers = [],
  callFields = [],
  dispositions = [],
  forms = [],
  campaignLeads = [],
  pendingCallLeads,
  onAllocateLeadToUser,
  isAgent,
  hidePhoneNumbers = false,
  onReloadAll,
  onNotify,
  onPatchLeads,
}) {
  const canCall = useMemo(() => canRoleMakePendingCalls(profile?.role), [profile?.role]);

  const isAgentLike =
    Boolean(isAgent) ||
    ["agent", "telecaller"].includes(String(profile?.role || "").toLowerCase());

  const canEditPrimaryPhone =
    !isAgentLike &&
    !hidePhoneNumbers &&
    ["supervisor", "sv", "team_leader", "team_lead", "tl"].includes(
      String(profile?.role || "").toLowerCase()
    );

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [queueFilter, setQueueFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedAssigneeFilter, setSelectedAssigneeFilter] = useState("all");
  const [selectedDispositionFilter, setSelectedDispositionFilter] = useState("all");
  const [selectedUploadTypeFilter, setSelectedUploadTypeFilter] = useState("all");
  const [customFieldFilters, setCustomFieldFilters] = useState({});

  const [callingActive, setCallingActive] = useState(false);
  const [activeCallLeadId, setActiveCallLeadId] = useState(null);
  const [hydratedLeadId, setHydratedLeadId] = useState(null);
  const [skippedLeadIds, setSkippedLeadIds] = useState([]);

  const [prospectDetailsOpen, setProspectDetailsOpen] = useState(false);

  const [leadNameVal, setLeadNameVal] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [primaryPhoneVal, setPrimaryPhoneVal] = useState("");
  const [editingPrimaryPhone, setEditingPrimaryPhone] = useState(false);
  const [secondaryNumbers, setSecondaryNumbers] = useState([]);
  const [addingSecondaryPhone, setAddingSecondaryPhone] = useState(false);
  const [newSecondaryPhoneInput, setNewSecondaryPhoneInput] = useState("");
  const [callTargetPhone, setCallTargetPhone] = useState("");
  const [callPlacedForLead, setCallPlacedForLead] = useState(false);

  // Template-based WhatsApp, SMS, and Email state next to phone number
  const [queueComposerState, setQueueComposerState] = useState(null);
  const [waTemplateList, setWaTemplateList] = useState([]);
  const [smsTemplateList, setSmsTemplateList] = useState([]);
  const [emailTemplateList, setEmailTemplateList] = useState([]);

  const [customFieldEdits, setCustomFieldEdits] = useState({});
  const [editingFieldKeys, setEditingFieldKeys] = useState({});
  const [expandedHistoryIds, setExpandedHistoryIds] = useState({});

  const [selectedDisposition, setSelectedDisposition] = useState("");
  const [selectedSecondaryDisposition, setSelectedSecondaryDisposition] = useState("");
  const [followUpDateTime, setFollowUpDateTime] = useState("");
  const [remark, setRemark] = useState("");
  const [dynamicFormValues, setDynamicFormValues] = useState({});
  const [validationError, setValidationError] = useState("");
  const [savingCall, setSavingCall] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const targetProjectId = campaign?.id || "";
  const effectiveTenantId =
    selectedTenantScope || campaign?.tenant_id || profile?.tenant_id || "";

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

  const minAllowedFollowUpInput = useMemo(
    () => toLocalDateTimeInputValue(nowTick),
    [nowTick]
  );

  const userById = useMemo(() => {
    const map = {};
    for (const u of teamUsers || []) {
      if (u?.id) map[String(u.id)] = u;
      if (u?.user_id) map[String(u.user_id)] = u;
    }
    return map;
  }, [teamUsers]);

  const campaignDispositions = useMemo(() => {
    const list = [];
    const seen = new Set();
    for (const d of dispositions || []) {
      const name =
        typeof d === "string" ? d.trim() : String(d?.name || "").trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        list.push({
          name,
          requires_followup: Boolean(d?.requires_followup),
          secondary_options: extractSecondaryOptions(d),
        });
      }
    }
    return list;
  }, [dispositions]);

  const displayedCustomFields = useMemo(() => {
    return (callFields || []).filter((cf) => cf?.is_displayed !== false);
  }, [callFields]);

  // Visible pool for any calling user (Agent, SV, TL):
  // Leads assigned to the current user + unassigned leads (`!lead.assigned_to`).
  const allPendingLeads = useMemo(() => {
    const sourceList = Array.isArray(pendingCallLeads)
      ? pendingCallLeads
      : campaignLeads;
    const currentUserId = profile?.id ? String(profile.id) : "";
    return (sourceList || []).filter((lead) => {
      if (!lead || lead.is_deleted) return false;
      if (currentUserId && lead.assigned_to) {
        if (String(lead.assigned_to) !== currentUserId) return false;
      }
      return isPendingCallLead(lead, nowTick);
    });
  }, [pendingCallLeads, campaignLeads, profile?.id, nowTick]);

  const counts = useMemo(() => {
    let followUps = 0;
    let overdue = 0;
    let fresh = 0;
    let assignedToMe = 0;
    let unassigned = 0;

    for (const l of allPendingLeads) {
      if (profile?.id && String(l.assigned_to || "") === String(profile.id)) {
        assignedToMe += 1;
      } else if (!l.assigned_to) {
        unassigned += 1;
      }

      if (isFollowUpLead(l)) {
        followUps += 1;
        if (l.follow_up_at && new Date(l.follow_up_at).getTime() <= nowTick) {
          overdue += 1;
        }
      } else if (isFreshUnattendedLead(l)) {
        fresh += 1;
      }
    }

    return {
      total: allPendingLeads.length,
      followUps,
      overdue,
      fresh,
      assignedToMe,
      unassigned,
    };
  }, [allPendingLeads, nowTick, profile?.id]);

  const filteredPendingLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const activeCfEntries = Object.entries(customFieldFilters).filter(
      ([, v]) => String(v || "").trim() !== ""
    );

    const list = allPendingLeads.filter((lead) => {
      if (queueFilter === "follow_up" && !isFollowUpLead(lead)) return false;
      if (queueFilter === "fresh" && !isFreshUnattendedLead(lead)) return false;
      if (queueFilter === "overdue") {
        if (!lead.follow_up_at || new Date(lead.follow_up_at).getTime() > nowTick) {
          return false;
        }
      }
      if (selectedAssigneeFilter !== "all") {
        if (selectedAssigneeFilter === "__unassigned__" && lead.assigned_to) {
          return false;
        }
        if (
          selectedAssigneeFilter !== "__unassigned__" &&
          String(lead.assigned_to || "") !== String(selectedAssigneeFilter)
        ) {
          return false;
        }
      }
      if (selectedDispositionFilter !== "all") {
        if (
          selectedDispositionFilter === "__none__" &&
          String(lead.disposition || "").trim()
        ) {
          return false;
        }
        if (
          selectedDispositionFilter !== "__none__" &&
          String(lead.disposition || "").toLowerCase() !==
            selectedDispositionFilter.toLowerCase()
        ) {
          return false;
        }
      }
      if (selectedUploadTypeFilter !== "all") {
        if (getUploadTypeLabel(lead) !== selectedUploadTypeFilter) return false;
      }
      if (activeCfEntries.length > 0) {
        const cf = getCustomFields(lead);
        for (const [key, filterVal] of activeCfEntries) {
          const rawLeadVal =
            key in lead && lead[key] !== undefined && lead[key] !== null
              ? lead[key]
              : cf[key] ?? "";
          if (
            !String(rawLeadVal || "")
              .toLowerCase()
              .includes(String(filterVal).trim().toLowerCase())
          ) {
            return false;
          }
        }
      }
      if (q) {
        const nameMatch = String(lead.name || "").toLowerCase().includes(q);
        const phoneMatch = hidePhoneNumbers
          ? false
          : String(lead.phone || "").toLowerCase().includes(q);
        const dispMatch = String(lead.disposition || "").toLowerCase().includes(q);
        const secDispMatch = String(getSecondaryDisposition(lead) || "")
          .toLowerCase()
          .includes(q);
        const handlerName = String(
          userById[lead.assigned_to]?.full_name ||
            userById[lead.assigned_to]?.email ||
            ""
        ).toLowerCase();
        if (
          !nameMatch &&
          !phoneMatch &&
          !dispMatch &&
          !secDispMatch &&
          !handlerName.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    const sorted = sortAssignedFirstThenUnassigned(
      list,
      profile?.id || null,
      nowTick
    );

    if (skippedLeadIds.length === 0) return sorted;

    const skippedRank = new Map(
      skippedLeadIds.map((id, index) => [String(id), index])
    );

    return [...sorted].sort((a, b) => {
      const aRank = skippedRank.has(String(a.id))
        ? skippedRank.get(String(a.id))
        : -1;
      const bRank = skippedRank.has(String(b.id))
        ? skippedRank.get(String(b.id))
        : -1;
      if (aRank === bRank) return 0;
      if (aRank === -1) return -1;
      if (bRank === -1) return 1;
      return aRank - bRank;
    });
  }, [
    allPendingLeads,
    queueFilter,
    nowTick,
    selectedAssigneeFilter,
    selectedDispositionFilter,
    selectedUploadTypeFilter,
    customFieldFilters,
    searchQuery,
    hidePhoneNumbers,
    userById,
    profile?.id,
    skippedLeadIds,
  ]);

  const activeCallLead = useMemo(() => {
    if (!activeCallLeadId) return null;
    return (
      filteredPendingLeads.find((l) => l.id === activeCallLeadId) ||
      allPendingLeads.find((l) => l.id === activeCallLeadId) ||
      null
    );
  }, [activeCallLeadId, filteredPendingLeads, allPendingLeads]);

  const hydrateLeadWorkspace = useCallback(
    (lead) => {
      if (!lead) return;
      const cf = getCustomFields(lead);
      const savedFormData = getSavedFormDataMap(lead);
      const nextEdits = {};
      for (const item of displayedCustomFields) {
        const key = item.field_key || item.key;
        if (key) {
          nextEdits[key] =
            key in lead && lead[key] !== undefined && lead[key] !== null
              ? lead[key]
              : cf[key] ?? "";
        }
      }
      const existingSecondary = Array.isArray(lead.secondary_phones)
        ? lead.secondary_phones
        : Array.isArray(cf.secondary_phones)
        ? cf.secondary_phones
        : [];

      setProspectDetailsOpen(false);
      setActiveCallLeadId(lead.id);
      setHydratedLeadId(lead.id);
      setLeadNameVal(lead.name || "");
      setEditingName(false);
      setPrimaryPhoneVal(lead.phone || "");
      setEditingPrimaryPhone(false);
      setSecondaryNumbers(existingSecondary);
      setAddingSecondaryPhone(false);
      setNewSecondaryPhoneInput("");
      setCallTargetPhone(lead.phone || "");
      setCallPlacedForLead(false);
      setQueueComposerState(null);
      setCustomFieldEdits(nextEdits);
      setEditingFieldKeys({});
      setExpandedHistoryIds({});

      const matchedDispObj =
        campaignDispositions.find(
          (d) =>
            d.name.toLowerCase() === String(lead.disposition || "").toLowerCase()
        ) || null;
      const initialDisp = matchedDispObj ? matchedDispObj.name : "";
      setSelectedDisposition(initialDisp);

      const savedSec = String(getSecondaryDisposition(lead) || "");
      const availableSec = extractSecondaryOptions(matchedDispObj);
      setSelectedSecondaryDisposition(
        availableSec.includes(savedSec) ? savedSec : availableSec[0] || ""
      );

      const needsFu = dispositionNeedsFollowUp(matchedDispObj, initialDisp);
      const existingFuInput = lead.follow_up_at
        ? toLocalDateTimeInputValue(lead.follow_up_at)
        : "";
      const nowInput = toLocalDateTimeInputValue(Date.now());
      if (needsFu) {
        setFollowUpDateTime(
          existingFuInput && existingFuInput >= nowInput
            ? existingFuInput
            : nowInput
        );
      } else {
        setFollowUpDateTime(existingFuInput || "");
      }

      setRemark(String(cf.remark || lead.notes || ""));
      setDynamicFormValues(savedFormData);
      setValidationError("");
    },
    [displayedCustomFields, campaignDispositions]
  );

  // Claim/allocate an unassigned lead to the active user (Agent, SV, TL)
  // so it immediately reflects in prospect rows and queue ownership.
  const ensureUserAllocationIfNeeded = useCallback(
    async (lead) => {
      if (!lead || !profile?.id) return lead;
      if (lead.assigned_to && String(lead.assigned_to) === String(profile.id)) {
        return lead;
      }
      if (lead.assigned_to) {
        return lead;
      }

      if (onAllocateLeadToUser) {
        return onAllocateLeadToUser(lead, { silentReload: true });
      }

      const patched = { ...lead, assigned_to: profile.id };
      onPatchLeads?.([lead.id], { assigned_to: profile.id });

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
            assigned_to: profile.id,
            ...(profile?.role === "super_admin" && selectedTenantScope
              ? { tenant_id: selectedTenantScope }
              : {}),
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to allocate unassigned lead.");
        }
      }
      return patched;
    },
    [
      profile?.id,
      profile?.role,
      selectedTenantScope,
      onAllocateLeadToUser,
      onPatchLeads,
      onNotify,
      session?.access_token,
    ]
  );

  function exitCallingSession() {
    setCallingActive(false);
    setActiveCallLeadId(null);
    setHydratedLeadId(null);
    setQueueComposerState(null);
    setValidationError("");
  }

  useEffect(() => {
    if (!callingActive) return;
    if (filteredPendingLeads.length === 0) {
      exitCallingSession();
      return;
    }
    if (!activeCallLead) {
      const first = filteredPendingLeads[0];
      ensureUserAllocationIfNeeded(first);
      hydrateLeadWorkspace(first);
      return;
    }
    if (hydratedLeadId !== activeCallLead.id) {
      ensureUserAllocationIfNeeded(activeCallLead);
      hydrateLeadWorkspace(activeCallLead);
    }
  }, [
    callingActive,
    filteredPendingLeads,
    activeCallLead,
    hydratedLeadId,
    hydrateLeadWorkspace,
    ensureUserAllocationIfNeeded,
  ]);

  const selectedDispositionObj = useMemo(() => {
    return (
      campaignDispositions.find(
        (d) =>
          d.name.toLowerCase() ===
          String(selectedDisposition || "").toLowerCase()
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
      selectedDisposition
    );
  }, [selectedDisposition, selectedDispositionObj]);

  const matchedForms = useMemo(() => {
    if (!selectedDisposition) return [];
    const targetLower = String(selectedDisposition).trim().toLowerCase();
    return (forms || []).filter((fm) => {
      const linked = Array.isArray(fm.linked_dispositions)
        ? fm.linked_dispositions
        : [];
      return linked.some(
        (item) => String(item || "").trim().toLowerCase() === targetLower
      );
    });
  }, [forms, selectedDisposition]);

  const agentDisplayName =
    profile?.full_name || profile?.name || session?.user?.email || "";

  const queueMergeTokens = useMemo(() => {
    const existingCustom = getCustomFields(activeCallLead);
    const cleanedFormData = Object.fromEntries(
      Object.entries(dynamicFormValues || {}).filter(
        ([k, v]) =>
          Boolean(k) &&
          v !== undefined &&
          v !== null &&
          String(v).trim() !== ""
      )
    );
    const resolvedName = leadNameVal || activeCallLead?.name || "Customer";
    const resolvedPhone =
      callTargetPhone || primaryPhoneVal || activeCallLead?.phone || "";
    const resolvedEmail = activeCallLead?.email || "";
    const resolvedCampaign = campaign?.name || "Campaign";
    const resolvedAgent = agentDisplayName || "Agent";
    const resolvedDisp = selectedDisposition || activeCallLead?.disposition || "";
    const resolvedSecDisp = selectedSecondaryDisposition || "";
    const resolvedFollowUp =
      followUpDateTime || activeCallLead?.follow_up_at || "";
    const resolvedRemark = remark || activeCallLead?.notes || "";

    return {
      customer_name: resolvedName,
      customer: resolvedName,
      name: resolvedName,
      lead_name: resolvedName,
      phone: resolvedPhone,
      mobile: resolvedPhone,
      phone_number: resolvedPhone,
      mobile_number: resolvedPhone,
      email: resolvedEmail,
      customer_email: resolvedEmail,
      campaign_name: resolvedCampaign,
      campaign: resolvedCampaign,
      project_name: resolvedCampaign,
      agent_name: resolvedAgent,
      agent: resolvedAgent,
      executive_name: resolvedAgent,
      disposition: resolvedDisp,
      secondary_disposition: resolvedSecDisp,
      sub_disposition: resolvedSecDisp,
      follow_up_at: resolvedFollowUp,
      followup_at: resolvedFollowUp,
      follow_up_time: resolvedFollowUp,
      remark: resolvedRemark,
      remarks: resolvedRemark,
      notes: resolvedRemark,
      ...(typeof existingCustom === "object"
        ? Object.fromEntries(
            Object.entries(existingCustom).filter(
              ([, v]) =>
                typeof v === "string" ||
                typeof v === "number" ||
                typeof v === "boolean"
            )
          )
        : {}),
      ...Object.fromEntries(
        Object.entries(customFieldEdits || {}).filter(
          ([, v]) =>
            typeof v === "string" ||
            typeof v === "number" ||
            typeof v === "boolean"
        )
      ),
      ...Object.fromEntries(
        Object.entries(cleanedFormData).filter(
          ([, v]) =>
            typeof v === "string" ||
            typeof v === "number" ||
            typeof v === "boolean"
        )
      ),
    };
  }, [
    leadNameVal,
    activeCallLead,
    callTargetPhone,
    primaryPhoneVal,
    campaign?.name,
    agentDisplayName,
    selectedDisposition,
    selectedSecondaryDisposition,
    followUpDateTime,
    remark,
    customFieldEdits,
    dynamicFormValues,
  ]);

  function toggleQueueChannelComposer(channel, phoneForRow, rowKey) {
    setQueueComposerState((prev) =>
      prev && prev.channel === channel && prev.key === rowKey
        ? null
        : { channel, phone: phoneForRow, key: rowKey }
    );
  }

  function renderQueueTemplateButtons(phoneForRow, rowKey) {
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
      queueComposerState && queueComposerState.key === rowKey
        ? queueComposerState
        : null;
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
                onClick={() =>
                  toggleQueueChannelComposer(b.channel, phoneForRow, rowKey)
                }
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
          <QueueTemplateComposerPanel
            channel={activeForRow.channel}
            targetPhone={activeForRow.phone}
            targetEmail={activeCallLead?.email || ""}
            templates={templatesForActive}
            mergeTokens={{
              ...queueMergeTokens,
              phone: activeForRow.phone || queueMergeTokens.phone,
              mobile: activeForRow.phone || queueMergeTokens.mobile,
              phone_number: activeForRow.phone || queueMergeTokens.phone_number,
            }}
            campaignName={campaign?.name || ""}
            hidePhoneNumbers={hidePhoneNumbers}
            onClose={() => setQueueComposerState(null)}
            onNotify={onNotify}
          />
        )}
      </div>
    );
  }

  if (!canCall) {
    return (
      <section
        style={{
          padding: 18,
          borderRadius: 10,
          border: "1px solid #e2e8f0",
          background: "#f8fafc",
          color: "#475569",
          fontSize: 13,
        }}
      >
        Only TL, SV, and Agent can make a call.
      </section>
    );
  }

  async function handleStartCallingQueue(startLead = null) {
    if (!canCall) return;
    if (startLead) {
      const allocatedLead = await ensureUserAllocationIfNeeded(startLead);
      setCallingActive(true);
      hydrateLeadWorkspace(allocatedLead || startLead);
      return;
    }
    if (filteredPendingLeads.length === 0) {
      onNotify?.("No pending calls in the selected queue filter.");
      return;
    }
    const firstLead = await ensureUserAllocationIfNeeded(filteredPendingLeads[0]);
    setCallingActive(true);
    hydrateLeadWorkspace(firstLead || filteredPendingLeads[0]);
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

  // Stays in the current calling window and launches local telephone dialer (`tel:`).
  async function handlePlaceCall(phoneToDial) {
    if (!activeCallLead || !phoneToDial || !canCall) return;
    await ensureUserAllocationIfNeeded(activeCallLead);
    setCallTargetPhone(phoneToDial);
    setCallPlacedForLead(true);
    triggerTelephoneDialer(phoneToDial);
    onNotify?.(
      `Dialer ready for ${
        hidePhoneNumbers ? maskPhone(phoneToDial) : phoneToDial
      }.`
    );
  }

  function applyQuickFollowUpOffset(hoursToAdd) {
    const target = new Date(Date.now() + hoursToAdd * 3600 * 1000);
    setFollowUpDateTime(toLocalDateTimeInputValue(target));
    setValidationError("");
  }

  async function persistLeadCallUpdate(lead, mode, stopAfterSave = false) {
    if (!lead || !canCall) return false;

    if (mode === "save") {
      if (showFollowUpField && !followUpDateTime) {
        setValidationError(
          `Disposition "${selectedDisposition}" requires a follow-up date and time.`
        );
        return false;
      }

      if (showFollowUpField && followUpDateTime) {
        const selectedFuMs = new Date(followUpDateTime).getTime();
        const earliestAllowedMs = new Date(
          toLocalDateTimeInputValue(Date.now())
        ).getTime();
        if (Number.isNaN(selectedFuMs) || selectedFuMs < earliestAllowedMs) {
          setValidationError(
            "Backdated follow-ups are not allowed. Select current time or a future time."
          );
          return false;
        }
      }
    }

    setValidationError("");
    setSavingCall(true);
    try {
      const effectiveFollowUpIso =
        mode === "save" && showFollowUpField && followUpDateTime
          ? new Date(followUpDateTime).toISOString()
          : lead.follow_up_at || null;

      const isCloseDisp =
        mode === "save" &&
        String(selectedDisposition || "").trim().toLowerCase() === "close";

      const isFollowUpDisp =
        mode === "save" &&
        (Boolean(effectiveFollowUpIso) ||
          String(selectedDisposition || "").toLowerCase().includes("follow") ||
          String(selectedDisposition || "").toLowerCase().includes("call back") ||
          String(selectedDisposition || "").toLowerCase().includes("callback"));

      const nextStatus =
        mode === "skip"
          ? lead.status || "new"
          : isCloseDisp
          ? "closed"
          : isFollowUpDisp
          ? "follow_up"
          : selectedDisposition
          ? "contacted"
          : "contacted";

      // Assign unassigned or owned lead to the active user (Agent, SV, TL)
      const nextAssignedTo = profile?.id
        ? lead.assigned_to || profile.id
        : lead.assigned_to || null;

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

      const newHistoryEntry = {
        id: `call-${Date.now()}`,
        timestamp: new Date().toISOString(),
        disposition:
          mode === "skip"
            ? "Skipped"
            : selectedDisposition || lead.disposition || "—",
        secondary_disposition:
          mode === "skip" ? "" : selectedSecondaryDisposition || "",
        sub_disposition:
          mode === "skip" ? "" : selectedSecondaryDisposition || "",
        comment:
          mode === "skip"
            ? remark.trim() || "Skipped in calling queue"
            : remark.trim() || "—",
        duration: existingCustom.call_duration || "—",
        phone_dialed: callTargetPhone || primaryPhoneVal || lead.phone || "",
        form_data:
          mode === "save" && Object.keys(cleanedFormData).length > 0
            ? cleanedFormData
            : undefined,
      };

      const mergedCustom = {
        ...existingCustom,
        ...customFieldEdits,
        secondary_phones: secondaryNumbers,
        ...(mode === "save"
          ? {
              secondary_disposition: selectedSecondaryDisposition || "",
              sub_disposition: selectedSecondaryDisposition || "",
            }
          : {}),
        ...(remark.trim() ? { remark: remark.trim() } : {}),
        ...(mode === "save" && Object.keys(cleanedFormData).length > 0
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
        call_history: [newHistoryEntry, ...existingHistory],
      };

      const patchPayload = {
        name: leadNameVal.trim() || lead.name,
        phone: canEditPrimaryPhone
          ? primaryPhoneVal.trim() || lead.phone
          : lead.phone,
        assigned_to: nextAssignedTo,
        status: nextStatus,
        disposition:
          mode === "save"
            ? selectedDisposition || lead.disposition || null
            : lead.disposition || null,
        secondary_disposition:
          mode === "save"
            ? selectedSecondaryDisposition || null
            : getSecondaryDisposition(lead) || null,
        sub_disposition:
          mode === "save"
            ? selectedSecondaryDisposition || null
            : getSecondaryDisposition(lead) || null,
        follow_up_at:
          mode === "save"
            ? showFollowUpField
              ? effectiveFollowUpIso
              : null
            : lead.follow_up_at || null,
        last_called_at: new Date().toISOString(),
        notes: remark.trim() || lead.notes || null,
        custom_fields: mergedCustom,
      };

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
          onNotify?.(res.data?.error || "Failed to save call update.");
          return false;
        }
      }

      onPatchLeads?.([lead.id], patchPayload);

      const currentIdx = filteredPendingLeads.findIndex((l) => l.id === lead.id);
      const remaining = filteredPendingLeads.filter((l) => l.id !== lead.id);
      const displayLabel =
        patchPayload.name ||
        (hidePhoneNumbers ? maskPhone(patchPayload.phone) : patchPayload.phone);

      if (mode === "save") {
        setSkippedLeadIds((prev) =>
          prev.filter((id) => String(id) !== String(lead.id))
        );
        onNotify?.(
          stopAfterSave
            ? `Saved and stopped calling session after "${displayLabel}".`
            : `Saved call for "${displayLabel}". Moving to next lead...`
        );
        if (stopAfterSave) {
          exitCallingSession();
        } else if (remaining.length > 0) {
          const nextCandidate =
            remaining[Math.min(currentIdx, remaining.length - 1)] || remaining[0];
          const nextLead = await ensureUserAllocationIfNeeded(nextCandidate);
          hydrateLeadWorkspace(nextLead || nextCandidate);
        } else {
          onNotify?.("All matching pending leads in this queue are completed.");
          exitCallingSession();
        }
      } else {
        setSkippedLeadIds((prev) => [
          ...prev.filter((id) => String(id) !== String(lead.id)),
          lead.id,
        ]);
        onNotify?.(`Skipped "${displayLabel}". Moving to next lead...`);
        if (remaining.length > 0) {
          const nextCandidate =
            remaining[Math.min(currentIdx, remaining.length - 1)] || remaining[0];
          const nextLead = await ensureUserAllocationIfNeeded(nextCandidate);
          hydrateLeadWorkspace(nextLead || nextCandidate);
        } else {
          onNotify?.("Only 1 lead in the filtered queue.");
        }
      }

      await onReloadAll?.();
      return true;
    } finally {
      setSavingCall(false);
    }
  }

  if (callingActive && activeCallLead) {
    const currentIndex = filteredPendingLeads.findIndex(
      (l) => l.id === activeCallLead.id
    );
    const positionLabel =
      currentIndex >= 0
        ? `Lead ${currentIndex + 1} of ${filteredPendingLeads.length}`
        : `Active Lead`;
    const existingCustom = getCustomFields(activeCallLead);
    const savedFormData = getSavedFormDataMap(activeCallLead);
    const allHistory = getInteractionHistory(activeCallLead);
    const latestThreeHistory = allHistory.slice(0, 3);
    const uploadTypeText = getUploadTypeLabel(activeCallLead);
    const createdAtText = formatCreatedDateTime(activeCallLead);
    const activeFollowUpLabel = formatFollowUpLabel(activeCallLead);

    return (
      <section style={{ display: "grid", gap: 14 }}>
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
            Continuous Preview Calling · <strong>{positionLabel}</strong> (
            {filteredPendingLeads.length} pending: {counts.assignedToMe} assigned +{" "}
            {counts.unassigned} unassigned)
          </div>
          <button
            type="button"
            onClick={exitCallingSession}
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
            ← Back to Pending Calls List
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
              <h3
                style={{
                  margin: 0,
                  fontSize: 20,
                  fontWeight: 700,
                  color: "#0f172a",
                }}
              >
                {leadNameVal || activeCallLead.name || "Unnamed Prospect"}
              </h3>
              {activeFollowUpLabel && (
                <div
                  style={{
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: "#b45309",
                  }}
                >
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
              {prospectDetailsOpen
                ? "Hide Prospect Details ▲"
                : "Show Prospect Details ▼"}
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

              <div
                style={{
                  padding: 14,
                  display: "grid",
                  gap: 10,
                  fontSize: 13,
                }}
              >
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

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "150px 1fr",
                    gap: 10,
                  }}
                >
                  <strong style={{ color: "#334155" }}>Source</strong>
                  <span>{activeCallLead.source || "—"}</span>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "150px 1fr",
                    gap: 10,
                  }}
                >
                  <strong style={{ color: "#334155" }}>Upload Type</strong>
                  <span style={{ color: "#0f172a", fontWeight: 600 }}>
                    {uploadTypeText}
                  </span>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "150px 1fr",
                    gap: 10,
                  }}
                >
                  <strong style={{ color: "#334155" }}>Created At</strong>
                  <span>{createdAtText}</span>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "150px 1fr",
                    gap: 10,
                  }}
                >
                  <strong style={{ color: "#334155" }}>Follow-Up Detail</strong>
                  <span
                    style={{
                      color: activeFollowUpLabel ? "#b45309" : "#64748b",
                      fontWeight: activeFollowUpLabel ? 700 : 400,
                    }}
                  >
                    {activeFollowUpLabel
                      ? `Follow-up on ${activeFollowUpLabel}`
                      : "No follow-up set"}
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
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: "#475569",
                    }}
                  >
                    Custom Fields
                  </div>

                  {displayedCustomFields.map((cf, cfIdx) => {
                    const key = cf.field_key || cf.key || `custom_${cfIdx}`;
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
                        <strong style={{ color: "#334155" }}>
                          {cf.label || key}
                        </strong>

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
                                setEditingFieldKeys((prev) => ({
                                  ...prev,
                                  [key]: false,
                                }))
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
                                  setEditingFieldKeys((prev) => ({
                                    ...prev,
                                    [key]: true,
                                  }))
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
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          color: "#0f766e",
                        }}
                      >
                        Saved Form Data
                        {existingCustom.form_name
                          ? ` (${existingCustom.form_name})`
                          : ""}
                      </div>
                      {Object.entries(savedFormData).map(([fk, fv]) => (
                        <div
                          key={fk}
                          style={{
                            display: "grid",
                            gridTemplateColumns: "150px 1fr",
                            gap: 10,
                          }}
                        >
                          <strong style={{ color: "#334155" }}>{fk}</strong>
                          <span>
                            {hidePhoneNumbers &&
                            fk.toLowerCase().includes("phone")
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
                          {item.secondaryDisposition
                            ? ` (${item.secondaryDisposition})`
                            : ""}
                        </span>
                        <span>
                          {isOpen ? "Hide details ▲" : "View details ▼"}
                        </span>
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
                            <strong>Disposition:</strong>{" "}
                            {item.disposition || "—"}
                          </div>
                          {item.secondaryDisposition && (
                            <div>
                              <strong>Secondary Disposition:</strong>{" "}
                              {item.secondaryDisposition}
                            </div>
                          )}
                          <div>
                            <strong>Comment / Remark:</strong>{" "}
                            {item.comment || "—"}
                          </div>
                          <div>
                            <strong>Call Duration:</strong>{" "}
                            {item.duration || "—"}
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
                {addingSecondaryPhone
                  ? "Close Secondary Number"
                  : "+ Add Another Number"}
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
                    <>
                      <button
                        type="button"
                        onClick={() => handlePlaceCall(primaryPhoneVal)}
                        style={{
                          padding: "6px 14px",
                          borderRadius: 6,
                          border: "1px solid #15803d",
                          background: "#16a34a",
                          color: "#ffffff",
                          fontWeight: 700,
                          fontSize: 12.5,
                          cursor: "pointer",
                        }}
                      >
                        {callPlacedForLead && callTargetPhone === primaryPhoneVal
                          ? `Dialing ${
                              hidePhoneNumbers
                                ? maskPhone(primaryPhoneVal)
                                : primaryPhoneVal
                            } (Ready)`
                          : `Call ${
                              hidePhoneNumbers
                                ? maskPhone(primaryPhoneVal)
                                : primaryPhoneVal
                            }`}
                      </button>

                      {renderQueueTemplateButtons(primaryPhoneVal, "primary")}
                    </>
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
                  <span style={{ fontSize: 11.5, color: "#64748b" }}>
                    (Secondary)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => handlePlaceCall(secNum)}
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
                  {callPlacedForLead && callTargetPhone === secNum
                    ? `Dialing ${
                        hidePhoneNumbers ? maskPhone(secNum) : secNum
                      } (Ready)`
                    : `Call ${
                        hidePhoneNumbers ? maskPhone(secNum) : secNum
                      }`}
                </button>
                {renderQueueTemplateButtons(secNum, `secondary-${idx}`)}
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
            <strong style={{ fontSize: 13, color: "#0f172a" }}>
              Disposition
            </strong>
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
                      name="queue_disposition"
                      value={disp.name}
                      checked={selectedDisposition === disp.name}
                      onChange={(e) => {
                        const nextDisp = e.target.value;
                        setSelectedDisposition(nextDisp);
                        const nextObj = campaignDispositions.find(
                          (d) =>
                            d.name.toLowerCase() === nextDisp.toLowerCase()
                        );
                        const nextSecList = extractSecondaryOptions(nextObj);
                        setSelectedSecondaryDisposition(nextSecList[0] || "");
                        setValidationError("");
                        const needsFu = dispositionNeedsFollowUp(
                          nextObj,
                          nextDisp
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
                  onChange={(e) =>
                    setSelectedSecondaryDisposition(e.target.value)
                  }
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
                  <div
                    style={{
                      fontSize: 12.5,
                      fontWeight: 700,
                      color: "#334155",
                    }}
                  >
                    {fm.name}
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns:
                        "repeat(auto-fit, minmax(190px, 1fr))",
                      gap: 10,
                    }}
                  >
                    {(fm.fields || []).map((ff) => {
                      const val = dynamicFormValues[ff.key] ?? "";
                      if (ff.field_type === "select") {
                        return (
                          <label
                            key={ff.key}
                            style={{ fontSize: 12, fontWeight: 600 }}
                          >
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
                          <div
                            key={ff.key}
                            style={{ fontSize: 12, fontWeight: 600 }}
                          >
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
                                    name={`queue_form_${fm.id}_${ff.key}`}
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
                        <label
                          key={ff.key}
                          style={{ fontSize: 12, fontWeight: 600 }}
                        >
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
                  border: validationError
                    ? "1px solid #dc2626"
                    : "1px solid #fde68a",
                  background: "#fffbeb",
                  display: "grid",
                  gap: 6,
                }}
              >
                <label
                  style={{
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: "#334155",
                  }}
                >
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
                        setValidationError(
                          "Cannot pick a past date/time. Reset to current time."
                        );
                        return;
                      }
                      setFollowUpDateTime(picked);
                      setValidationError("");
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
                    { label: "+1h", hours: 1 },
                    { label: "+3h", hours: 3 },
                    { label: "+24h", hours: 24 },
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

            <label
              style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}
            >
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

          {validationError && (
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
              {validationError}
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
              onClick={() => persistLeadCallUpdate(activeCallLead, "save", false)}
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
              {savingCall ? "Saving..." : "Save & Next"}
            </button>

            <button
              type="button"
              disabled={savingCall}
              onClick={() => persistLeadCallUpdate(activeCallLead, "save", true)}
              style={{
                padding: "7px 14px",
                borderRadius: 6,
                border: "1px solid #0f766e",
                background: "#f0fdfa",
                color: "#0f766e",
                fontWeight: 700,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              Save &amp; Stop
            </button>

            <button
              type="button"
              disabled={savingCall}
              onClick={() => persistLeadCallUpdate(activeCallLead, "skip", false)}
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
              Skip
            </button>

            <button
              type="button"
              disabled={savingCall}
              onClick={exitCallingSession}
              style={{
                padding: "7px 14px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                color: "#475569",
                fontWeight: 600,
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

  return (
    <section style={{ display: "grid", gap: 14 }}>
      <div
        style={{
          padding: "14px 16px",
          borderRadius: 10,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ display: "grid", gap: 3 }}>
          <h3
            style={{
              margin: 0,
              fontSize: 16,
              fontWeight: 700,
              color: "#0f172a",
            }}
          >
            Pending Calls Queue — {campaign?.name || "Campaign"}
          </h3>
          <div style={{ fontSize: 12, color: "#64748b" }}>
            {counts.total} pending ({counts.assignedToMe} assigned to you +{" "}
            {counts.unassigned} unassigned · {counts.followUps} follow-ups,{" "}
            {counts.overdue} overdue, {counts.fresh} fresh).
          </div>
        </div>

        <button
          type="button"
          onClick={() => handleStartCallingQueue(null)}
          disabled={filteredPendingLeads.length === 0}
          style={{
            padding: "8px 16px",
            borderRadius: 8,
            border: "1px solid #15803d",
            background: filteredPendingLeads.length === 0 ? "#94a3b8" : "#16a34a",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 13,
            cursor: filteredPendingLeads.length === 0 ? "not-allowed" : "pointer",
          }}
        >
          Start Calling ({filteredPendingLeads.length})
        </button>
      </div>

      <div
        style={{
          padding: "12px 14px",
          borderRadius: 10,
          border: "1px solid #e2e8f0",
          background: "#f8fafc",
          display: "grid",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {[
              { id: "all", label: `All (${counts.total})` },
              { id: "follow_up", label: `Follow-Ups (${counts.followUps})` },
              { id: "overdue", label: `Overdue (${counts.overdue})` },
              { id: "fresh", label: `Fresh (${counts.fresh})` },
            ].map((pill) => {
              const active = queueFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setQueueFilter(pill.id)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 999,
                    border: active ? "1px solid #1d4ed8" : "1px solid #cbd5e1",
                    background: active ? "#2563eb" : "#ffffff",
                    color: active ? "#ffffff" : "#334155",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            {!isAgentLike && (
              <select
                aria-label="Filter by handler"
                value={selectedAssigneeFilter}
                onChange={(e) => setSelectedAssigneeFilter(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 12,
                }}
              >
                <option value="all">All Handlers</option>
                <option value="__unassigned__">Unassigned</option>
                {(teamUsers || []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name || u.email}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Filter by disposition"
              value={selectedDispositionFilter}
              onChange={(e) => setSelectedDispositionFilter(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12,
              }}
            >
              <option value="all">All Dispositions</option>
              <option value="__none__">No Disposition</option>
              {campaignDispositions.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by upload type"
              value={selectedUploadTypeFilter}
              onChange={(e) => setSelectedUploadTypeFilter(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12,
              }}
            >
              <option value="all">All Upload Types</option>
              <option value="CSV">CSV</option>
              <option value="API">API</option>
              <option value="Manual">Manual</option>
            </select>

            <input
              type="search"
              placeholder="Search name, phone, disposition..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12,
                minWidth: 190,
              }}
            />
          </div>
        </div>

        {displayedCustomFields.length > 0 && (
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
              paddingTop: 4,
              borderTop: "1px dashed #cbd5e1",
            }}
          >
            <span style={{ fontSize: 11.5, fontWeight: 700, color: "#475569" }}>
              Custom Field Filters:
            </span>
            {displayedCustomFields.slice(0, 4).map((cf, idx) => {
              const key = cf.field_key || cf.key || `cf_${idx}`;
              return (
                <input
                  key={cf.id || key}
                  type="text"
                  placeholder={cf.label || key}
                  value={customFieldFilters[key] || ""}
                  onChange={(e) =>
                    setCustomFieldFilters((prev) => ({
                      ...prev,
                      [key]: e.target.value,
                    }))
                  }
                  style={{
                    padding: "5px 9px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 12,
                    minWidth: 140,
                  }}
                />
              );
            })}
          </div>
        )}
      </div>

      <div
        style={{
          overflowX: "auto",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
        }}
      >
        <table
          border="1"
          cellPadding="8"
          style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
        >
          <thead>
            <tr
              style={{
                background: "#f8fafc",
                textAlign: "left",
                color: "#0f172a",
              }}
            >
              <th>Customer</th>
              <th>Phone</th>
              <th>Queue Type</th>
              <th>Follow-Up Time</th>
              <th>Disposition</th>
              {!isAgentLike && <th>Assigned To</th>}
              <th style={{ textAlign: "center" }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredPendingLeads.map((lead) => {
              const followUp = isFollowUpLead(lead);
              const isOverdue =
                Boolean(lead.follow_up_at) &&
                new Date(lead.follow_up_at).getTime() <= nowTick;
              const handler = userById[lead.assigned_to];
              const secDisp = getSecondaryDisposition(lead);

              return (
                <tr key={lead.id}>
                  <td>
                    <strong>{lead.name || "—"}</strong>
                  </td>
                  <td>
                    <strong>
                      {hidePhoneNumbers
                        ? maskPhone(lead.phone)
                        : lead.phone || "—"}
                    </strong>
                  </td>
                  <td>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "2px 8px",
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 700,
                        background: followUp
                          ? isOverdue
                            ? "#fee2e2"
                            : "#fef3c7"
                          : "#e0f2fe",
                        color: followUp
                          ? isOverdue
                            ? "#991b1b"
                            : "#92400e"
                          : "#075985",
                      }}
                    >
                      {followUp
                        ? isOverdue
                          ? "Overdue Follow-Up"
                          : "Follow-Up"
                        : "Fresh Lead"}
                    </span>
                  </td>
                  <td>
                    {lead.follow_up_at ? (
                      <span
                        style={{
                          color: isOverdue ? "#b91c1c" : "#0f172a",
                          fontWeight: isOverdue ? 700 : 500,
                        }}
                      >
                        {new Date(lead.follow_up_at).toLocaleString()}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <div>{lead.disposition || "—"}</div>
                    {secDisp && (
                      <div
                        style={{
                          marginTop: 2,
                          display: "inline-block",
                          padding: "1px 7px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background: "#eef2ff",
                          color: "#3730a3",
                        }}
                      >
                        {secDisp}
                      </div>
                    )}
                  </td>
                  {!isAgentLike && (
                    <td>
                      {handler ? (
                        <span>
                          {handler.full_name || handler.email}
                          {handler.user_id ? ` (${handler.user_id})` : ""}
                        </span>
                      ) : (
                        <span style={{ color: "#64748b" }}>Unassigned</span>
                      )}
                    </td>
                  )}
                  <td style={{ textAlign: "center" }}>
                    <button
                      type="button"
                      onClick={() => handleStartCallingQueue(lead)}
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
                      Call
                    </button>
                  </td>
                </tr>
              );
            })}
            {filteredPendingLeads.length === 0 && (
              <tr>
                <td
                  colSpan={isAgentLike ? "6" : "7"}
                  style={{ color: "#64748b", padding: 18, textAlign: "center" }}
                >
                  No pending calls match the selected filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
