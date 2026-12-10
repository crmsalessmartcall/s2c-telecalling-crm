"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { WhatsAppActionButton } from "@/lib/whatsappHelper";

const PAGE_SIZE_OPTIONS = [10, 15, 25, 50, 100];
const MAX_PAGE_SIZE = 100;

function sanitizePageSize(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return 10;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(num)));
}

function getDispositionProjectId(disp) {
  return disp?.project_id || disp?.campaign_id || disp?.projectId || "";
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

function getLeadEmail(lead) {
  if (!lead) return "";
  const direct =
    lead.email ||
    lead.customer_email ||
    lead.email_address ||
    getLeadFieldValue(lead, "email") ||
    getLeadFieldValue(lead, "customer_email") ||
    "";
  return String(direct || "").trim();
}

function formatLocalInput(isoOrMs) {
  if (!isoOrMs) return "";
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function getFutureMinLocalInput() {
  return formatLocalInput(Date.now() + 60 * 1000);
}

function formatDurationClock(totalSeconds) {
  const sec = Math.max(0, Number(totalSeconds || 0));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function maskPhone(phone) {
  const raw = String(phone || "");
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function normalizeTokenKey(key) {
  return String(key || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function applyMergeTokens(text, tokenMap = {}) {
  const src = String(text || "");
  if (!src) return "";

  const lookup = new Map();
  for (const [k, v] of Object.entries(tokenMap || {})) {
    const val = v === undefined || v === null ? "" : String(v);
    if (k) {
      lookup.set(String(k).trim().toLowerCase(), val);
      const norm = normalizeTokenKey(k);
      if (norm && !lookup.has(norm)) lookup.set(norm, val);
    }
  }

  return src.replace(
    /\{\{\s*([^{}]+?)\s*\}\}|\{\s*([^{}]+?)\s*\}|\[\[\s*([^\[\]]+?)\s*\]\]|%([a-zA-Z0-9_.-]+)%/g,
    (match, t1, t2, t3, t4) => {
      const name = String(t1 || t2 || t3 || t4 || "").trim();
      if (!name) return match;
      const lower = name.toLowerCase();
      const norm = normalizeTokenKey(name);
      if (lookup.has(lower)) return lookup.get(lower);
      if (norm && lookup.has(norm)) return lookup.get(norm);
      return match;
    }
  );
}

function launchTelephoneLink(rawPhone) {
  const cleaned = String(rawPhone || "").replace(/[^+\d]/g, "");
  if (!cleaned || typeof window === "undefined") return false;
  const href = `tel:${cleaned}`;
  try {
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.rel = "noopener noreferrer";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } catch {
    window.location.href = href;
  }
  return true;
}

function getStatusBadgeStyle(status) {
  const st = String(status || "new").toLowerCase();
  if (st === "converted" || st === "connected" || st === "completed") {
    return { bg: "#dcfce7", color: "#166534", border: "#86efac", label: `✓ ${st}` };
  }
  if (st === "follow_up") {
    return { bg: "#fef3c7", color: "#92400e", border: "#fcd34d", label: "⏰ Follow-Up" };
  }
  if (st === "closed" || st === "no_answer" || st === "busy") {
    return { bg: "#fee2e2", color: "#991b1b", border: "#fca5a5", label: `• ${st}` };
  }
  return { bg: "#dbeafe", color: "#1e40af", border: "#93c5fd", label: "✨ Fresh Lead" };
}

function isLeadClosedOrDone(lead) {
  if (!lead || lead.is_deleted || lead.is_closed === true) return true;
  const st = String(lead.status || "").toLowerCase();
  if (["closed", "converted", "completed", "won", "lost"].includes(st)) return true;
  const disp = String(lead.disposition || "").trim().toLowerCase();
  return disp === "close" || disp === "closed";
}

function isFutureFollowUp(lead, nowMs = Date.now()) {
  if (!lead?.follow_up_at) return false;
  const fuMs = new Date(lead.follow_up_at).getTime();
  if (Number.isNaN(fuMs)) return false;
  return fuMs > nowMs + 60000;
}

function isOverdueOrDueFollowUp(lead, nowMs = Date.now()) {
  if (isLeadClosedOrDone(lead)) return false;
  if (isFutureFollowUp(lead, nowMs)) return false;
  const st = String(lead?.status || "").toLowerCase();
  const disp = String(lead?.disposition || "").toLowerCase();
  const hasFuFlag = st === "follow_up" || disp.includes("call back") || disp.includes("follow");
  if (!lead?.follow_up_at) return false;
  const fuMs = new Date(lead.follow_up_at).getTime();
  if (Number.isNaN(fuMs)) return false;
  return fuMs <= nowMs + 60000 || (hasFuFlag && fuMs <= nowMs + 60000);
}

function isFreshDialableLead(lead, nowMs = Date.now()) {
  if (isLeadClosedOrDone(lead)) return false;
  if (isFutureFollowUp(lead, nowMs)) return false;
  if (isOverdueOrDueFollowUp(lead, nowMs)) return false;
  const st = String(lead?.status || "new").toLowerCase();
  return st === "new" || (!lead?.last_called_at && !lead?.disposition && st !== "follow_up");
}

function isDialableNow(lead, nowMs = Date.now()) {
  if (isLeadClosedOrDone(lead)) return false;
  if (isFutureFollowUp(lead, nowMs)) return false;
  return isOverdueOrDueFollowUp(lead, nowMs) || isFreshDialableLead(lead, nowMs);
}

function dispositionRequiresFollowUp(dispObj, dispName) {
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

function getLeadHistory(lead, matchingLogs = []) {
  const cf = getCustomFields(lead);
  const rawList = Array.isArray(lead?.call_history)
    ? lead.call_history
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
    }));
  }

  if (Array.isArray(matchingLogs) && matchingLogs.length > 0) {
    return matchingLogs.map((c, idx) => ({
      id: c?.id || `log-${idx}`,
      timestamp: c?.created_at || "",
      disposition: c?.disposition || c?.status || "—",
      secondaryDisposition:
        c?.secondary_disposition || c?.sub_disposition || "",
      comment: c?.notes || c?.remark || "—",
      duration:
        c?.duration_seconds !== undefined && c?.duration_seconds !== null
          ? `${c.duration_seconds}s`
          : "—",
    }));
  }

  if (lead?.last_called_at || lead?.disposition || lead?.notes) {
    return [
      {
        id: `hist-latest-${lead?.id || "0"}`,
        timestamp: lead.last_called_at || lead.updated_at || "",
        disposition: lead.disposition || "—",
        secondaryDisposition:
          lead.secondary_disposition || lead.sub_disposition || "",
        comment: lead.notes || getLeadFieldValue(lead, "remark") || "—",
        duration: lead.call_duration || cf.call_duration || "—",
      },
    ];
  }

  return [];
}

function matchesFilter(lead, filter, nowMs) {
  if (!isDialableNow(lead, nowMs)) return false;

  if (Array.isArray(filter.campaignIds) && filter.campaignIds.length > 0) {
    const allowed = new Set(filter.campaignIds.map(String));
    if (!allowed.has(String(lead.project_id || ""))) return false;
  }

  if (filter.customerName && filter.customerName.trim()) {
    const nameNeedle = filter.customerName.trim().toLowerCase();
    const leadName = String(lead.name || "").toLowerCase();
    if (!leadName.includes(nameNeedle)) return false;
  }

  if (filter.phoneQuery && filter.phoneQuery.trim()) {
    const phoneNeedle = filter.phoneQuery.trim().toLowerCase();
    const digitsNeedle = phoneNeedle.replace(/\D/g, "");
    const rawPhone = String(lead.phone || "").toLowerCase();
    const rawDigits = rawPhone.replace(/\D/g, "");
    const matchesText = rawPhone.includes(phoneNeedle);
    const matchesDigits = digitsNeedle.length > 0 && rawDigits.includes(digitsNeedle);
    if (!matchesText && !matchesDigits) return false;
  }

  if (filter.createdDate) {
    const createdIso = lead.created_at ? formatLocalInput(lead.created_at).slice(0, 10) : "";
    if (createdIso !== filter.createdDate) return false;
  }

  if (filter.status !== "all" && (lead.status || "new") !== filter.status) return false;

  const isFresh = isFreshDialableLead(lead, nowMs);
  const isOverdueFu = isOverdueOrDueFollowUp(lead, nowMs);

  if (filter.callKind === "fresh" && !isFresh) return false;
  if (filter.callKind === "followup" && !isOverdueFu) return false;
  if (filter.callKind === "fresh_and_followup" && !isFresh && !isOverdueFu) return false;

  return true;
}

function buildRoundRobinCampaignQueue(leadsList, orderedCampaignIds) {
  const buckets = new Map();
  const discoveredOrder = [];

  for (const cid of orderedCampaignIds || []) {
    const key = String(cid);
    if (!buckets.has(key)) {
      buckets.set(key, []);
      discoveredOrder.push(key);
    }
  }

  for (const lead of leadsList || []) {
    const key = String(lead.project_id || "__none__");
    if (!buckets.has(key)) {
      buckets.set(key, []);
      discoveredOrder.push(key);
    }
    buckets.get(key).push(lead);
  }

  const result = [];
  let addedInPass = true;
  let passIdx = 0;

  while (addedInPass) {
    addedInPass = false;
    for (const key of discoveredOrder) {
      const list = buckets.get(key) || [];
      if (passIdx < list.length) {
        result.push(list[passIdx]);
        addedInPass = true;
      }
    }
    passIdx += 1;
  }

  return result;
}

function SmsComposerBox({
  phone,
  hidePhone = false,
  templates = [],
  mergeTokens = {},
  onClose,
  onNotify,
}) {
  const firstTpl = templates[0] || null;
  const [selectedTplId, setSelectedTplId] = useState(
    firstTpl ? String(firstTpl.id || firstTpl.name || "0") : ""
  );

  const initialBody = useMemo(() => {
    const raw =
      firstTpl?.body ??
      firstTpl?.content ??
      firstTpl?.message ??
      firstTpl?.text ??
      firstTpl?.sms_body ??
      "Hello {{customer_name}}, regarding {{campaign_name}}.";
    return applyMergeTokens(raw, mergeTokens);
  }, [firstTpl, mergeTokens]);

  const [smsText, setSmsText] = useState(initialBody);
  const [smsDirty, setSmsDirty] = useState(false);

  useEffect(() => {
    if (!smsDirty) {
      setSmsText(initialBody);
    }
  }, [initialBody, smsDirty]);

  function handleSelectTemplate(nextId) {
    setSelectedTplId(nextId);
    setSmsDirty(false);
    const chosen = templates.find(
      (t, i) => String(t.id || t.name || i) === String(nextId)
    );
    const raw =
      chosen?.body ??
      chosen?.content ??
      chosen?.message ??
      chosen?.text ??
      chosen?.sms_body ??
      "Hello {{customer_name}}, regarding {{campaign_name}}.";
    setSmsText(applyMergeTokens(raw, mergeTokens));
  }

  function handleSendSms() {
    const merged = applyMergeTokens(smsText.trim(), mergeTokens);
    if (!merged) {
      onNotify?.("Please enter an SMS message first.");
      return;
    }
    const cleanedPhone = String(phone || "").replace(/[^+\d]/g, "");
    if (!cleanedPhone) {
      onNotify?.("No phone number available for SMS.");
      return;
    }
    if (typeof window !== "undefined") {
      window.location.href = `sms:${cleanedPhone}?body=${encodeURIComponent(merged)}`;
    }
    onNotify?.(
      `Opened SMS composer for ${hidePhone ? maskPhone(phone) : phone}.`
    );
    onClose?.();
  }

  return (
    <div
      style={{
        marginTop: 6,
        padding: 10,
        borderRadius: 8,
        border: "1px solid #93c5fd",
        background: "#eff6ff",
        display: "grid",
        gap: 8,
        maxWidth: 460,
        textAlign: "left",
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
        <strong style={{ fontSize: 12, color: "#1e40af" }}>
          Send SMS to {hidePhone ? maskPhone(phone) : phone}
        </strong>
        <button
          type="button"
          onClick={onClose}
          style={{
            border: "none",
            background: "transparent",
            color: "#475569",
            fontWeight: 700,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          ✕
        </button>
      </div>

      {templates.length > 0 && (
        <select
          value={selectedTplId}
          onChange={(e) => handleSelectTemplate(e.target.value)}
          style={{
            padding: "5px 8px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            fontSize: 12,
          }}
        >
          {templates.map((tpl, i) => {
            const keyStr = String(tpl.id || tpl.name || i);
            return (
              <option key={keyStr} value={keyStr}>
                {tpl.name || tpl.template_name || `SMS Template ${i + 1}`}
              </option>
            );
          })}
        </select>
      )}

      <textarea
        rows={3}
        value={smsText}
        onChange={(e) => {
          setSmsDirty(true);
          setSmsText(e.target.value);
        }}
        style={{
          width: "100%",
          padding: "6px 8px",
          borderRadius: 6,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          fontSize: 12,
          boxSizing: "border-box",
        }}
      />

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button
          type="button"
          onClick={onClose}
          style={{
            padding: "4px 10px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#334155",
            fontSize: 11.5,
            cursor: "pointer",
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSendSms}
          style={{
            padding: "4px 12px",
            borderRadius: 6,
            border: "1px solid #1d4ed8",
            background: "#2563eb",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 11.5,
            cursor: "pointer",
          }}
        >
          Open SMS App
        </button>
      </div>
    </div>
  );
}

function EmailComposerBox({
  initialEmail = "",
  customerName = "",
  mergeTokens = {},
  onClose,
  onNotify,
}) {
  const [toEmail, setToEmail] = useState(initialEmail);
  const [subject, setSubject] = useState(
    applyMergeTokens("Follow-up regarding {{campaign_name}}", mergeTokens)
  );
  const [bodyText, setBodyText] = useState(
    applyMergeTokens(
      "Hi {{customer_name}},\n\nSharing details regarding {{campaign_name}}.\n\nBest regards,\n{{agent_name}}",
      mergeTokens
    )
  );

  useEffect(() => {
    setToEmail(initialEmail);
  }, [initialEmail]);

  function handleSendEmail() {
    const cleanTo = String(toEmail || "").trim();
    const cleanSubject = applyMergeTokens(subject.trim(), mergeTokens);
    const cleanBody = applyMergeTokens(bodyText.trim(), mergeTokens);

    if (!cleanTo && !cleanSubject && !cleanBody) {
      onNotify?.("Enter an email address or message before opening Email.");
      return;
    }

    if (typeof window !== "undefined") {
      const query = new URLSearchParams();
      if (cleanSubject) query.set("subject", cleanSubject);
      if (cleanBody) query.set("body", cleanBody);
      const qs = query.toString();
      window.location.href = `mailto:${encodeURIComponent(cleanTo)}${qs ? `?${qs}` : ""}`;
    }

    onNotify?.(
      `Opened Email composer${cleanTo ? ` for ${cleanTo}` : customerName ? ` for ${customerName}` : ""}.`
    );
    onClose?.();
  }

  return (
    <div
      style={{
        marginTop: 6,
        padding: 10,
        borderRadius: 8,
        border: "1px solid #c4b5fd",
        background: "#f5f3ff",
        display: "grid",
        gap: 8,
        maxWidth: 460,
        textAlign: "left",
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
        <strong style={{ fontSize: 12, color: "#5b21b6" }}>
          Send Email{customerName ? ` to ${customerName}` : ""}
        </strong>
        <button
          type="button"
          onClick={onClose}
          style={{
            border: "none",
            background: "transparent",
            color: "#475569",
            fontWeight: 700,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          ✕
        </button>
      </div>

      <input
        type="email"
        placeholder="Recipient email address..."
        value={toEmail}
        onChange={(e) => setToEmail(e.target.value)}
        style={{
          width: "100%",
          padding: "5px 8px",
          borderRadius: 6,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          fontSize: 12,
          boxSizing: "border-box",
        }}
      />

      <input
        type="text"
        placeholder="Subject..."
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
        style={{
          width: "100%",
          padding: "5px 8px",
          borderRadius: 6,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          fontSize: 12,
          boxSizing: "border-box",
        }}
      />

      <textarea
        rows={3}
        value={bodyText}
        onChange={(e) => setBodyText(e.target.value)}
        style={{
          width: "100%",
          padding: "6px 8px",
          borderRadius: 6,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          fontSize: 12,
          boxSizing: "border-box",
        }}
      />

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button
          type="button"
          onClick={onClose}
          style={{
            padding: "4px 10px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#334155",
            fontSize: 11.5,
            cursor: "pointer",
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSendEmail}
          style={{
            padding: "4px 12px",
            borderRadius: 6,
            border: "1px solid #6d28d9",
            background: "#7c3aed",
            color: "#ffffff",
            fontWeight: 700,
            fontSize: 11.5,
            cursor: "pointer",
          }}
        >
          Open Email App
        </button>
      </div>
    </div>
  );
}

export default function DialerSection({
  session,
  profile,
  selectedTenantScope,
  activeProjects = [],
  selectedProjectId,
  teamUsers = [],
  leads = [],
  callFields = [],
  dispositions = [],
  forms = [],
  callLogs = [],
  initialDialLead,
  onClearInitialDialLead,
  onReload,
  onNotify,
}) {
  const isAgent = profile?.role === "agent";
  const canEditPrimaryPhoneBase =
    !isAgent &&
    ["admin", "super_admin", "tenant_admin", "manager"].includes(
      String(profile?.role || "").toLowerCase()
    );

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [localLeadPatches, setLocalLeadPatches] = useState({});
  const [fetchedConfigByProject, setFetchedConfigByProject] = useState({});
  const [loadingConfig, setLoadingConfig] = useState(false);

  const [prospectDetailsOpen, setProspectDetailsOpen] = useState(false);
  const [smsTemplates, setSmsTemplates] = useState([]);
  const [activeSmsTarget, setActiveSmsTarget] = useState(null);
  const [activeEmailTarget, setActiveEmailTarget] = useState(null);

  const allActiveIds = useMemo(
    () => (activeProjects || []).map((p) => p.id).filter(Boolean),
    [activeProjects]
  );

  const [filter, setFilter] = useState(() => ({
    campaignIds:
      allActiveIds.length > 0 ? allActiveIds : selectedProjectId ? [selectedProjectId] : [],
    customerName: "",
    phoneQuery: "",
    createdDate: "",
    callKind: "all",
    status: "all",
  }));

  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    if (allActiveIds.length === 0) return;
    setFilter((prev) => {
      const existing = Array.isArray(prev.campaignIds) ? prev.campaignIds : [];
      const validExisting = existing.filter((id) => allActiveIds.includes(id));
      if (validExisting.length > 0) return prev;
      return { ...prev, campaignIds: [...allActiveIds] };
    });
  }, [allActiveIds]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    filter.campaignIds,
    filter.customerName,
    filter.phoneQuery,
    filter.createdDate,
    filter.callKind,
    filter.status,
    pageSize,
  ]);

  const [queueActive, setQueueActive] = useState(false);
  const [queueLeadIds, setQueueLeadIds] = useState([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [liveSeconds, setLiveSeconds] = useState(0);

  const [leadNameVal, setLeadNameVal] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [primaryPhoneVal, setPrimaryPhoneVal] = useState("");
  const [extraNumbers, setExtraNumbers] = useState([]);
  const [addingPhone, setAddingPhone] = useState(false);
  const [newExtraPhoneVal, setNewExtraPhoneVal] = useState("");
  const [editingPrimaryPhone, setEditingPrimaryPhone] = useState(false);
  const [callPlacedLocal, setCallPlacedLocal] = useState(false);
  const [customFieldEdits, setCustomFieldEdits] = useState({});
  const [editingFieldKeys, setEditingFieldKeys] = useState({});
  const [expandedHistoryIds, setExpandedHistoryIds] = useState({});
  const [selectedSecondaryDisposition, setSelectedSecondaryDisposition] = useState("");
  const [dynamicFormValues, setDynamicFormValues] = useState({});
  const [validationError, setValidationError] = useState("");
  const [savingCall, setSavingCall] = useState(false);

  const hydratedLeadSessionRef = useRef("");

  const [form, setForm] = useState({
    lead_id: "",
    phone: "",
    status: "connected",
    disposition: "",
    notes: "",
    duration_seconds: 0,
    follow_up_at: "",
    custom_fields: {},
    callStartedAt: null,
  });

  const effectiveLeads = useMemo(() => {
    return (leads || [])
      .filter((l) => l && !l.is_deleted)
      .map((l) => ({
        ...l,
        ...(localLeadPatches[l.id] || {}),
      }));
  }, [leads, localLeadPatches]);

  const projectById = useMemo(() => {
    const map = {};
    for (const p of activeProjects || []) {
      map[p.id] = p;
    }
    return map;
  }, [activeProjects]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!form.callStartedAt) {
      setLiveSeconds(0);
      return;
    }
    const tick = () => {
      const elapsed = Math.max(
        0,
        Math.round((Date.now() - new Date(form.callStartedAt).getTime()) / 1000)
      );
      setLiveSeconds(elapsed);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [form.callStartedAt]);

  function hydrateWorkspaceFromLead(lead, force = false) {
    if (!lead) return;
    const sessionKey = `${lead.id || ""}:${lead.project_id || lead.campaign_id || ""}`;
    if (!force && sessionKey && hydratedLeadSessionRef.current === sessionKey) {
      return;
    }
    hydratedLeadSessionRef.current = sessionKey;

    const cf = getCustomFields(lead);
    const nextEdits = {};
    for (const item of callFields || []) {
      if (item?.field_key) {
        nextEdits[item.field_key] = getLeadFieldValue(lead, item.field_key);
      }
    }
    const altNumbers = Array.isArray(cf?.secondary_phones)
      ? cf.secondary_phones.filter(Boolean)
      : cf?.secondary_phone
      ? [cf.secondary_phone]
      : [];

    setProspectDetailsOpen(false);
    setActiveSmsTarget(null);
    setActiveEmailTarget(null);
    setLeadNameVal(lead.name || "");
    setEditingName(false);
    setPrimaryPhoneVal(lead.phone || "");
    setExtraNumbers(altNumbers);
    setAddingPhone(false);
    setNewExtraPhoneVal("");
    setEditingPrimaryPhone(false);
    setCallPlacedLocal(false);
    setCustomFieldEdits(nextEdits);
    setEditingFieldKeys({});
    setExpandedHistoryIds({});
    setSelectedSecondaryDisposition(
      String(lead.secondary_disposition || lead.sub_disposition || "")
    );
    setDynamicFormValues(
      cf.call_form_data && typeof cf.call_form_data === "object"
        ? { ...cf.call_form_data }
        : {}
    );
    setValidationError("");

    setForm({
      lead_id: lead.id || "",
      phone: lead.phone || "",
      status: "connected",
      disposition: "",
      notes: "",
      duration_seconds: 0,
      follow_up_at: "",
      custom_fields: { ...cf },
      callStartedAt: null,
    });
  }

  useEffect(() => {
    if (!initialDialLead) return;
    const leadHidePhone = Boolean(
      projectById[initialDialLead.project_id || initialDialLead.campaign_id]
        ?.hide_phone_numbers
    );
    setQueueActive(false);
    setQueueLeadIds([]);
    setQueueIndex(0);
    hydrateWorkspaceFromLead(initialDialLead, true);
    onNotify?.(
      `Opened ${initialDialLead.name || "prospect"} (${
        leadHidePhone ? maskPhone(initialDialLead.phone) : initialDialLead.phone
      }).`
    );
    onClearInitialDialLead?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDialLead, onClearInitialDialLead, onNotify, projectById]);

  const orderedCampaignIds = useMemo(() => {
    if (Array.isArray(filter.campaignIds) && filter.campaignIds.length > 0) {
      return filter.campaignIds;
    }
    return allActiveIds;
  }, [filter.campaignIds, allActiveIds]);

  const computedQueueLeads = useMemo(() => {
    const filtered = effectiveLeads.filter((l) => matchesFilter(l, filter, nowTick));

    if (!isAgent || !profile?.id) {
      return buildRoundRobinCampaignQueue(filtered, orderedCampaignIds);
    }

    const assignedToMe = filtered.filter((l) => l.assigned_to === profile.id);
    const unassignedPool = filtered.filter((l) => !l.assigned_to);

    return [
      ...buildRoundRobinCampaignQueue(assignedToMe, orderedCampaignIds),
      ...buildRoundRobinCampaignQueue(unassignedPool, orderedCampaignIds),
    ];
  }, [effectiveLeads, filter, nowTick, isAgent, profile?.id, orderedCampaignIds]);

  const effectivePageSize = sanitizePageSize(pageSize);
  const totalQueuePages = Math.max(1, Math.ceil(computedQueueLeads.length / effectivePageSize));
  const safeQueuePage = Math.min(currentPage, totalQueuePages);

  const paginatedQueueLeads = useMemo(() => {
    const start = (safeQueuePage - 1) * effectivePageSize;
    return computedQueueLeads.slice(start, start + effectivePageSize);
  }, [computedQueueLeads, safeQueuePage, effectivePageSize]);

  const queueLeads = useMemo(() => {
    if (!queueActive) return paginatedQueueLeads;
    const byId = new Map(effectiveLeads.map((l) => [l.id, l]));
    const activeIdsSet = new Set(queueLeadIds);
    const preserved = queueLeadIds
      .map((id) => byId.get(id))
      .filter((l) => l && matchesFilter(l, filter, nowTick));

    const extras = computedQueueLeads.filter((l) => !activeIdsSet.has(l.id));
    return [...preserved, ...extras];
  }, [
    queueActive,
    queueLeadIds,
    paginatedQueueLeads,
    computedQueueLeads,
    effectiveLeads,
    filter,
    nowTick,
  ]);

  const currentLead = useMemo(() => {
    if (queueActive && queueLeads.length > 0) {
      return queueLeads[Math.min(queueIndex, queueLeads.length - 1)] || null;
    }
    if (form.lead_id) {
      return effectiveLeads.find((l) => l.id === form.lead_id) || null;
    }
    return null;
  }, [queueActive, queueLeads, queueIndex, form.lead_id, effectiveLeads]);

  const activeCampaignId =
    currentLead?.project_id ||
    currentLead?.campaign_id ||
    (orderedCampaignIds.length === 1 ? orderedCampaignIds[0] : "") ||
    selectedProjectId ||
    "";
  const activeCampaign = projectById[activeCampaignId] || null;
  const hidePhone = Boolean(activeCampaign?.hide_phone_numbers);
  const canEditPrimaryPhone = canEditPrimaryPhoneBase && !hidePhone;

  useEffect(() => {
    const targetProjectId = currentLead?.project_id || currentLead?.campaign_id;
    if (!targetProjectId || !session?.access_token) return;

    const projKey = String(targetProjectId);
    if (projKey in fetchedConfigByProject) return;

    let cancelled = false;
    setLoadingConfig(true);

    (async () => {
      try {
        const params = new URLSearchParams({ project_id: projKey });
        if (profile?.role === "super_admin" && selectedTenantScope) {
          params.set("tenant_id", selectedTenantScope);
        }
        const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (!cancelled && res.ok) {
          setFetchedConfigByProject((prev) => ({
            ...prev,
            [projKey]: {
              dispositions: Array.isArray(res.data?.dispositions) ? res.data.dispositions : [],
              forms: Array.isArray(res.data?.forms) ? res.data.forms : [],
            },
          }));
        }
      } finally {
        if (!cancelled) setLoadingConfig(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    currentLead?.project_id,
    currentLead?.campaign_id,
    session?.access_token,
    profile?.role,
    selectedTenantScope,
    fetchedConfigByProject,
  ]);

  useEffect(() => {
    const projId = currentLead?.project_id || currentLead?.campaign_id || activeCampaignId;
    const tenantId = selectedTenantScope || activeCampaign?.tenant_id || profile?.tenant_id || "";
    if (!projId && !tenantId) return;

    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams();
        if (projId) {
          params.set("project_id", String(projId));
          params.set("campaign_id", String(projId));
        }
        if (tenantId) params.set("tenant_id", String(tenantId));
        const headers = session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {};
        const res = await safeJsonFetch(`/api/sms-templates?${params.toString()}`, {
          cache: "no-store",
          headers,
        }).catch(() => null);
        if (cancelled) return;
        const list =
          res?.data?.templates || res?.data?.sms_templates || res?.data?.data || [];
        if (Array.isArray(list) && list.length > 0) {
          setSmsTemplates(list);
        }
      } catch {
        // non-blocking
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    currentLead?.project_id,
    currentLead?.campaign_id,
    activeCampaignId,
    selectedTenantScope,
    activeCampaign?.tenant_id,
    profile?.tenant_id,
    session?.access_token,
  ]);

  const campaignDispositions = useMemo(() => {
    const targetProjectId = currentLead?.project_id || currentLead?.campaign_id;
    if (!targetProjectId) return [];
    const projKey = String(targetProjectId);

    const mergedMap = new Map();
    for (const d of dispositions || []) {
      if (String(getDispositionProjectId(d)) === projKey) {
        const key = d?.id || d?.name;
        if (key) mergedMap.set(String(key), d);
      }
    }
    for (const d of fetchedConfigByProject[projKey]?.dispositions || []) {
      const key = d?.id || d?.name;
      if (key) mergedMap.set(String(key), d);
    }

    return Array.from(mergedMap.values());
  }, [dispositions, fetchedConfigByProject, currentLead?.project_id, currentLead?.campaign_id]);

  const selectedDispositionObj = useMemo(
    () =>
      campaignDispositions.find(
        (d) => String(d.name || "").toLowerCase() === String(form.disposition || "").toLowerCase()
      ) || null,
    [campaignDispositions, form.disposition]
  );

  const secondaryDispositionOptions = useMemo(
    () => extractSecondaryOptions(selectedDispositionObj),
    [selectedDispositionObj]
  );

  const showFollowUpInput = useMemo(() => {
    if (!form.disposition) return false;
    return dispositionRequiresFollowUp(selectedDispositionObj, form.disposition);
  }, [form.disposition, selectedDispositionObj]);

  const matchedForms = useMemo(() => {
    if (!form.disposition) return [];
    const targetLower = String(form.disposition).trim().toLowerCase();
    const projKey =
      currentLead?.project_id || currentLead?.campaign_id
        ? String(currentLead.project_id || currentLead.campaign_id)
        : "";
    const allForms = [
      ...(forms || []),
      ...(projKey ? fetchedConfigByProject[projKey]?.forms || [] : []),
    ];

    const deduped = new Map();
    for (const fm of allForms) {
      if (!fm) continue;
      if (projKey && fm.project_id && String(fm.project_id) !== projKey) {
        continue;
      }
      const linked = Array.isArray(fm.linked_dispositions) ? fm.linked_dispositions : [];
      if (linked.some((item) => String(item || "").trim().toLowerCase() === targetLower)) {
        deduped.set(String(fm.id || fm.name), fm);
      }
    }
    return Array.from(deduped.values());
  }, [
    forms,
    fetchedConfigByProject,
    form.disposition,
    currentLead?.project_id,
    currentLead?.campaign_id,
  ]);

  const displayedCustomFields = useMemo(() => {
    const list = callFields || [];
    const leadProjId = currentLead?.project_id || currentLead?.campaign_id;
    if (!leadProjId) {
      return list.filter((cf) => cf?.is_displayed !== false);
    }
    const scoped = list.filter(
      (cf) => !cf.project_id || String(cf.project_id) === String(leadProjId)
    );
    return (scoped.length > 0 ? scoped : list).filter((cf) => cf?.is_displayed !== false);
  }, [callFields, currentLead?.project_id, currentLead?.campaign_id]);

  const minFollowUpInput = useMemo(() => getFutureMinLocalInput(), [nowTick]);

  const leadHistory = useMemo(() => {
    if (!currentLead) return [];
    const logsForLead = (callLogs || []).filter(
      (c) =>
        (currentLead.id && c.lead_id === currentLead.id) ||
        (currentLead.phone && c.phone && String(c.phone) === String(currentLead.phone))
    );
    return getLeadHistory(currentLead, logsForLead);
  }, [currentLead, callLogs]);

  const todayStats = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const todayCalls = (callLogs || []).filter((c) => {
      const t = c.created_at ? new Date(c.created_at).getTime() : 0;
      return !Number.isNaN(t) && t >= todayMs;
    });
    const connected = todayCalls.filter((c) =>
      ["connected", "completed", "converted"].includes(String(c.status || "").toLowerCase())
    ).length;
    return {
      callsToday: todayCalls.length,
      connectedToday: connected,
      queueRemaining: queueActive
        ? Math.max(0, queueLeads.length - queueIndex)
        : computedQueueLeads.length,
    };
  }, [callLogs, queueActive, queueLeads, queueIndex, computedQueueLeads.length]);

  const enrichedCurrentLeadForWhatsApp = useMemo(() => {
    if (!currentLead) return null;
    const existingCustom = getCustomFields(currentLead);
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
      ...currentLead,
      name: leadNameVal || currentLead.name || "",
      phone: primaryPhoneVal || currentLead.phone || "",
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
  }, [currentLead, leadNameVal, primaryPhoneVal, customFieldEdits, dynamicFormValues]);

  const agentDisplayName =
    profile?.full_name || profile?.name || session?.user?.email || "";

  const activeMergeTokens = useMemo(() => {
    const campaignName =
      projectById[currentLead?.project_id || currentLead?.campaign_id]?.name ||
      activeCampaign?.name ||
      "Campaign";
    const custName = leadNameVal || currentLead?.name || "Customer";
    const custPhone = primaryPhoneVal || currentLead?.phone || "";
    const custEmail = getLeadEmail(enrichedCurrentLeadForWhatsApp || currentLead);
    const existingCf = getCustomFields(currentLead);

    return {
      customer_name: custName,
      customer: custName,
      name: custName,
      lead_name: custName,
      phone: custPhone,
      mobile: custPhone,
      phone_number: custPhone,
      email: custEmail,
      customer_email: custEmail,
      campaign_name: campaignName,
      campaign: campaignName,
      agent_name: agentDisplayName || "Agent",
      agent: agentDisplayName || "Agent",
      disposition: form.disposition || currentLead?.disposition || "",
      secondary_disposition: selectedSecondaryDisposition || "",
      follow_up_at: form.follow_up_at || currentLead?.follow_up_at || "",
      remark: form.notes || currentLead?.notes || "",
      ...existingCf,
      ...customFieldEdits,
    };
  }, [
    projectById,
    currentLead,
    enrichedCurrentLeadForWhatsApp,
    activeCampaign?.name,
    leadNameVal,
    primaryPhoneVal,
    agentDisplayName,
    form.disposition,
    selectedSecondaryDisposition,
    form.follow_up_at,
    form.notes,
    customFieldEdits,
  ]);

  function renderEmailButton(targetLead, targetKey, compact = false) {
    const emailAddr = getLeadEmail(targetLead);
    const displayName =
      targetLead === currentLead
        ? leadNameVal || targetLead?.name || "Customer"
        : targetLead?.name || "Customer";
    const targetProj =
      projectById[targetLead?.project_id || targetLead?.campaign_id] || activeCampaign;
    const targetTokens =
      targetLead === currentLead
        ? activeMergeTokens
        : {
            customer_name: displayName,
            customer: displayName,
            name: displayName,
            phone: targetLead?.phone || "",
            mobile: targetLead?.phone || "",
            email: emailAddr,
            customer_email: emailAddr,
            campaign_name: targetProj?.name || "Campaign",
            campaign: targetProj?.name || "Campaign",
            agent_name: agentDisplayName || "Agent",
            ...getCustomFields(targetLead),
          };

    const isSelected = activeEmailTarget?.key === targetKey;

    return (
      <>
        <button
          type="button"
          onClick={() => {
            setActiveSmsTarget(null);
            setActiveEmailTarget((prev) =>
              prev?.key === targetKey
                ? null
                : {
                    key: targetKey,
                    email: emailAddr,
                    customerName: displayName,
                    mergeTokens: targetTokens,
                  }
            );
          }}
          style={{
            padding: compact ? "5px 10px" : "6px 12px",
            borderRadius: 7,
            border: "1px solid #c4b5fd",
            background: isSelected ? "#7c3aed" : "#f5f3ff",
            color: isSelected ? "#ffffff" : "#5b21b6",
            fontWeight: 700,
            fontSize: compact ? 12 : 12.5,
            cursor: "pointer",
          }}
        >
          Email
        </button>

        {isSelected && (
          <EmailComposerBox
            initialEmail={activeEmailTarget.email}
            customerName={activeEmailTarget.customerName}
            mergeTokens={activeEmailTarget.mergeTokens}
            onClose={() => setActiveEmailTarget(null)}
            onNotify={onNotify}
          />
        )}
      </>
    );
  }

  function toggleCampaignSelection(campaignId) {
    setFilter((prev) => {
      const current = Array.isArray(prev.campaignIds) ? prev.campaignIds : [];
      const exists = current.includes(campaignId);
      const nextIds = exists
        ? current.filter((id) => id !== campaignId)
        : [...current, campaignId];
      return { ...prev, campaignIds: nextIds };
    });
  }

  function selectAllCampaigns() {
    setFilter((prev) => ({ ...prev, campaignIds: [...allActiveIds] }));
  }

  function clearCampaignSelection() {
    setFilter((prev) => ({ ...prev, campaignIds: [] }));
  }

  function clearFilters() {
    setFilter({
      campaignIds: [...allActiveIds],
      customerName: "",
      phoneQuery: "",
      createdDate: "",
      callKind: "all",
      status: "all",
    });
    setPageSize(10);
    setCurrentPage(1);
  }

  function startCallingFromLead(startLead, batchQueueList = paginatedQueueLeads) {
    const sourceList = batchQueueList.length > 0 ? batchQueueList : computedQueueLeads;
    const orderedIds = sourceList.map((l) => l.id);
    const foundIdx = startLead ? orderedIds.indexOf(startLead.id) : 0;
    const safeIdx = foundIdx >= 0 ? foundIdx : 0;
    const targetLead = sourceList[safeIdx] || startLead;
    if (!targetLead) return;

    setQueueActive(true);
    setQueueLeadIds(orderedIds);
    setQueueIndex(safeIdx);
    hydrateWorkspaceFromLead(targetLead, true);
  }

  function handleStartQueue(e) {
    e?.preventDefault?.();
    if (paginatedQueueLeads.length === 0) {
      setQueueActive(false);
      setQueueLeadIds([]);
      setQueueIndex(0);
      onNotify?.("No pending leads match the selected campaigns and filter.");
      return;
    }
    startCallingFromLead(paginatedQueueLeads[0], paginatedQueueLeads);
    onNotify?.(
      `Started calling batch of ${paginatedQueueLeads.length} lead(s) (1 of ${paginatedQueueLeads.length}).`
    );
  }

  function handleCancelWorkspace() {
    hydratedLeadSessionRef.current = "";
    setQueueActive(false);
    setQueueLeadIds([]);
    setQueueIndex(0);
    setCallPlacedLocal(false);
    setActiveSmsTarget(null);
    setActiveEmailTarget(null);
    setSelectedSecondaryDisposition("");
    setValidationError("");
    setForm((prev) => ({
      ...prev,
      lead_id: "",
      phone: "",
      disposition: "",
      notes: "",
      follow_up_at: "",
      callStartedAt: null,
    }));
  }

  function handleLocalCallClick(targetPhone, e) {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    const phoneNum = targetPhone || primaryPhoneVal || form.phone;
    if (!phoneNum) {
      onNotify?.("No phone number available to call.");
      return;
    }
    launchTelephoneLink(phoneNum);
    setCallPlacedLocal(true);
    setForm((prev) => ({
      ...prev,
      phone: phoneNum,
      status: "connected",
      callStartedAt: prev.callStartedAt || new Date().toISOString(),
    }));
  }

  function handleRowDirectCall(lead, rowHidePhone) {
    if (!lead?.phone) {
      onNotify?.("No phone number available for this prospect.");
      return;
    }
    launchTelephoneLink(lead.phone);
    startCallingFromLead(lead, paginatedQueueLeads);
    setCallPlacedLocal(true);
    setForm((prev) => ({
      ...prev,
      lead_id: lead.id || prev.lead_id,
      phone: lead.phone,
      status: "connected",
      callStartedAt: prev.callStartedAt || new Date().toISOString(),
    }));
    onNotify?.(
      `Dialing ${lead.name || "prospect"} (${
        rowHidePhone ? maskPhone(lead.phone) : lead.phone
      })...`
    );
  }

  function handleAddExtraPhone() {
    const trimmed = newExtraPhoneVal.trim();
    if (!trimmed) return;
    setExtraNumbers((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setNewExtraPhoneVal("");
    setAddingPhone(false);
  }

  function applyQuickFollowUpOffset(hoursToAdd) {
    const targetMs = Date.now() + hoursToAdd * 60 * 60 * 1000;
    setForm((prev) => ({
      ...prev,
      follow_up_at: formatLocalInput(targetMs),
    }));
    setValidationError("");
  }

  function handleDispositionChange(nextDispositionName) {
    const dispObj = campaignDispositions.find(
      (d) => String(d.name || "").toLowerCase() === String(nextDispositionName || "").toLowerCase()
    );
    const nextSecOptions = extractSecondaryOptions(dispObj);
    setSelectedSecondaryDisposition(nextSecOptions[0] || "");

    const needsFu = dispositionRequiresFollowUp(dispObj, nextDispositionName);
    const earliestFuture = getFutureMinLocalInput();
    setForm((prev) => {
      const nextFollowUp = needsFu
        ? prev.follow_up_at && prev.follow_up_at >= earliestFuture
          ? prev.follow_up_at
          : formatLocalInput(Date.now() + 24 * 60 * 60 * 1000)
        : "";
      return {
        ...prev,
        disposition: nextDispositionName,
        follow_up_at: nextFollowUp,
      };
    });
    setValidationError("");
  }

  async function saveCall({ moveToNext }) {
    if (!session?.access_token) return;
    const phoneToSave = (primaryPhoneVal || form.phone || "").trim();
    if (!phoneToSave) {
      onNotify?.("Phone number is required to save call.");
      return;
    }

    const earliestFuture = getFutureMinLocalInput();

    if (showFollowUpInput && !form.follow_up_at) {
      setValidationError(
        `Disposition "${form.disposition}" requires a future follow-up date and time.`
      );
      return;
    }

    if (showFollowUpInput && form.follow_up_at) {
      const pickedMs = new Date(form.follow_up_at).getTime();
      if (Number.isNaN(pickedMs) || pickedMs <= Date.now()) {
        setForm((prev) => ({ ...prev, follow_up_at: earliestFuture }));
        setValidationError(
          "Past or current follow-up times are not allowed. Select a future date and time."
        );
        return;
      }
    }

    setValidationError("");
    setSavingCall(true);

    try {
      const duration = form.callStartedAt
        ? Math.max(1, Math.round((Date.now() - new Date(form.callStartedAt).getTime()) / 1000))
        : Number(form.duration_seconds || 0);

      const effectiveFollowUpIso =
        showFollowUpInput && form.follow_up_at
          ? new Date(form.follow_up_at).toISOString()
          : null;

      const isCloseDisp = String(form.disposition || "").trim().toLowerCase() === "close";
      const isFollowUpDisp =
        Boolean(effectiveFollowUpIso) ||
        dispositionRequiresFollowUp(selectedDispositionObj, form.disposition);

      const nextLeadStatus = isCloseDisp
        ? "closed"
        : isFollowUpDisp
        ? "follow_up"
        : form.disposition
        ? "contacted"
        : currentLead?.status || "contacted";

      const shouldAllocateToMe =
        Boolean(currentLead?.id) && isAgent && profile?.id && !currentLead?.assigned_to;
      const nextAssignedTo = shouldAllocateToMe
        ? profile.id
        : currentLead?.assigned_to || null;

      const existingCf = { ...getCustomFields(currentLead) };
      delete existingCf.secondary_disposition;
      delete existingCf.sub_disposition;

      const existingHistory = getLeadHistory(currentLead);
      const newHistoryEntry = {
        id: `call-${Date.now()}`,
        timestamp: new Date().toISOString(),
        disposition: form.disposition || currentLead?.disposition || "—",
        secondary_disposition: selectedSecondaryDisposition || "",
        comment: form.notes.trim() || "—",
        duration: `${duration}s`,
      };

      const cleanedFormResponses = Object.fromEntries(
        Object.entries(dynamicFormValues || {}).filter(
          ([k, v]) => Boolean(k) && v !== undefined && v !== null && String(v).trim() !== ""
        )
      );
      const activeFormNames = matchedForms.map((f) => f.name).filter(Boolean);

      const mergedFormData = {
        ...(existingCf.call_form_data && typeof existingCf.call_form_data === "object"
          ? existingCf.call_form_data
          : {}),
        ...cleanedFormResponses,
      };

      const mergedCustomFields = {
        ...existingCf,
        ...form.custom_fields,
        ...customFieldEdits,
        ...(extraNumbers.length > 0 ? { secondary_phones: extraNumbers } : {}),
        ...(form.notes.trim() ? { remark: form.notes.trim() } : {}),
        ...(Object.keys(mergedFormData).length > 0
          ? {
              call_form_data: mergedFormData,
              form_responses: mergedFormData,
              ...(activeFormNames.length > 0 ? { form_name: activeFormNames.join(", ") } : {}),
            }
          : {}),
        call_history: [newHistoryEntry, ...existingHistory],
      };
      delete mergedCustomFields.secondary_disposition;
      delete mergedCustomFields.sub_disposition;

      const res = await safeJsonFetch("/api/calls", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          tenant_id:
            profile?.role === "super_admin" ? selectedTenantScope || undefined : undefined,
          project_id: currentLead?.project_id || activeCampaignId || null,
          lead_id: form.lead_id || currentLead?.id || null,
          phone: phoneToSave,
          status: form.status,
          disposition: form.disposition || null,
          secondary_disposition: selectedSecondaryDisposition || null,
          sub_disposition: selectedSecondaryDisposition || null,
          notes: form.notes || null,
          duration_seconds: duration,
          follow_up_at: effectiveFollowUpIso,
          assigned_to: nextAssignedTo,
          custom_fields: mergedCustomFields,
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save call.");
        return;
      }

      const activeLeadId = form.lead_id || currentLead?.id;
      if (activeLeadId) {
        const leadPatch = {
          name: leadNameVal.trim() || currentLead?.name,
          phone: canEditPrimaryPhone ? phoneToSave : currentLead?.phone,
          status: nextLeadStatus,
          disposition: form.disposition || currentLead?.disposition || null,
          secondary_disposition: selectedSecondaryDisposition || null,
          sub_disposition: selectedSecondaryDisposition || null,
          follow_up_at: effectiveFollowUpIso,
          last_called_at: new Date().toISOString(),
          notes: form.notes || currentLead?.notes || null,
          ...(nextAssignedTo ? { assigned_to: nextAssignedTo } : {}),
          custom_fields: mergedCustomFields,
        };

        setLocalLeadPatches((prev) => ({
          ...prev,
          [activeLeadId]: { ...(prev[activeLeadId] || {}), ...leadPatch },
        }));

        await safeJsonFetch("/api/leads", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: activeLeadId,
            lead_ids: [activeLeadId],
            ...leadPatch,
          }),
        });
      }

      if (shouldAllocateToMe) {
        onNotify?.(`Allocated unassigned lead "${leadNameVal || phoneToSave}" to you.`);
      }

      await onReload?.();

      const remainingAfterSave = queueLeads.filter((l) => l.id !== activeLeadId);
      if (moveToNext && queueActive && remainingAfterSave.length > 0) {
        const nextLead = remainingAfterSave[0];
        setQueueLeadIds(remainingAfterSave.map((l) => l.id));
        setQueueIndex(0);
        hydrateWorkspaceFromLead(nextLead, true);
        onNotify?.(
          `Saved. Next lead (1 of ${remainingAfterSave.length}): ${
            nextLead.name || nextLead.phone
          }.`
        );
      } else if (moveToNext && queueActive) {
        setQueueActive(false);
        setQueueLeadIds([]);
        setQueueIndex(0);
        handleCancelWorkspace();
        onNotify?.("Saved. All calls in the active calling batch are finished.");
      } else {
        handleCancelWorkspace();
        onNotify?.("Saved call.");
      }
    } finally {
      setSavingCall(false);
    }
  }

  if (queueActive && currentLead) {
    const badge = getStatusBadgeStyle(currentLead?.status || form.status);
    const campaignNameForLead =
      projectById[currentLead?.project_id || currentLead?.campaign_id]?.name ||
      activeCampaign?.name ||
      "";
    const campaignObjForLead =
      projectById[currentLead?.project_id || currentLead?.campaign_id] ||
      activeCampaign ||
      null;

    return (
      <section style={{ display: "grid", gap: 14 }}>
        <div
          style={{
            padding: "10px 14px",
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#f8fafc",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 13 }}>
            <strong>
              Active Calling Session · Lead {Math.min(queueIndex + 1, queueLeads.length)} of{" "}
              {queueLeads.length}
            </strong>
            {campaignNameForLead && (
              <span style={{ color: "#475569" }}>Campaign: {campaignNameForLead}</span>
            )}
            <span
              style={{
                padding: "2px 9px",
                borderRadius: 999,
                fontSize: 11.5,
                fontWeight: 700,
                background: badge.bg,
                color: badge.color,
                border: `1px solid ${badge.border}`,
              }}
            >
              {badge.label}
            </span>
            {isAgent && !currentLead.assigned_to && (
              <span
                style={{
                  padding: "2px 9px",
                  borderRadius: 999,
                  fontSize: 11.5,
                  fontWeight: 700,
                  background: "#fef3c7",
                  color: "#92400e",
                  border: "1px solid #fcd34d",
                }}
              >
                Unassigned (Allocates on Save)
              </span>
            )}
            {form.callStartedAt && (
              <span
                style={{
                  padding: "2px 9px",
                  borderRadius: 999,
                  fontSize: 11.5,
                  fontWeight: 700,
                  background: "#dcfce7",
                  color: "#166534",
                  border: "1px solid #4ade80",
                }}
              >
                ● {formatDurationClock(liveSeconds)}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleCancelWorkspace}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#0f172a",
              fontWeight: 600,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Back to Queue
          </button>
        </div>

        <div
          style={{
            padding: 18,
            border: "1px solid #cbd5e1",
            borderRadius: 12,
            background: "#ffffff",
            display: "grid",
            gap: 16,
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
            <h3 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#0f172a" }}>
              {leadNameVal || currentLead.name || "Prospect"}
            </h3>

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
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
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
                    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                      <span>{leadNameVal || currentLead.name || "—"}</span>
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
                  <strong style={{ color: "#334155" }}>Campaign</strong>
                  <span>{campaignNameForLead || "—"}</span>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                  <strong style={{ color: "#334155" }}>Source</strong>
                  <span>{currentLead.source || getLeadFieldValue(currentLead, "source") || "manual"}</span>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                  <strong style={{ color: "#334155" }}>Upload Type</strong>
                  <span>
                    {currentLead.upload_type ||
                      getLeadFieldValue(currentLead, "upload_type") ||
                      "Manual"}
                  </span>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                  <strong style={{ color: "#334155" }}>Created At</strong>
                  <span>
                    {currentLead.created_at
                      ? new Date(currentLead.created_at).toLocaleString()
                      : "—"}
                  </span>
                </div>

                {displayedCustomFields.length > 0 && (
                  <>
                    <div
                      style={{
                        borderTop: "1px solid #e2e8f0",
                        paddingTop: 8,
                        fontWeight: 700,
                        color: "#334155",
                        fontSize: 12.5,
                      }}
                    >
                      Custom Fields
                    </div>
                    {displayedCustomFields.map((cf) => {
                      const key = cf.field_key;
                      const editable = cf.is_editable !== false;
                      const isEditingThis = Boolean(editable && editingFieldKeys[key]);
                      const currentVal =
                        key in customFieldEdits
                          ? customFieldEdits[key]
                          : getLeadFieldValue(currentLead, key);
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
                          {isEditingThis && !(hidePhone && isPhoneField) ? (
                            <div
                              style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}
                            >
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
                              style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}
                            >
                              <span>
                                {currentVal !== ""
                                  ? hidePhone && isPhoneField
                                    ? maskPhone(currentVal)
                                    : String(currentVal)
                                  : "N/A"}
                              </span>
                              {editable && !(hidePhone && isPhoneField) && (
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
                  </>
                )}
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
              <strong style={{ fontSize: 13.5, color: "#0f172a" }}>History</strong>
              <span style={{ fontSize: 12, color: "#64748b" }}>
                {leadHistory.length} total interaction(s) · showing latest{" "}
                {Math.min(leadHistory.length, 5)} (click to expand)
              </span>
            </div>

            {leadHistory.length > 0 ? (
              <div style={{ display: "grid", gap: 6 }}>
                {leadHistory.slice(0, 5).map((item) => {
                  const isOpen = Boolean(expandedHistoryIds[item.id]);
                  const tsLabel = item.timestamp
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
                          color: "#0369a1",
                          fontSize: 12.5,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        <span>
                          {tsLabel} · <strong>{item.disposition}</strong>
                          {item.secondaryDisposition ? ` (${item.secondaryDisposition})` : ""}
                        </span>
                        <span>{isOpen ? "Hide ▲" : "Details ▼"}</span>
                      </button>
                      {isOpen && (
                        <div
                          style={{
                            padding: "8px 12px",
                            borderTop: "1px solid #bae6fd",
                            background: "#ffffff",
                            fontSize: 12,
                            color: "#334155",
                          }}
                        >
                          <strong>Disposition:</strong> {item.disposition || "—"}
                          {item.secondaryDisposition
                            ? ` (${item.secondaryDisposition})`
                            : ""}{" "}
                          | <strong>Remark:</strong> {item.comment || "—"} |{" "}
                          <strong>Duration:</strong> {item.duration || "—"}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: 7,
                  border: "1px solid #bae6fd",
                  background: "#f0f9ff",
                  color: "#0369a1",
                  fontSize: 12.5,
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
              <strong style={{ fontSize: 13.5, color: "#0f172a" }}>
                Call, WhatsApp, SMS &amp; Email
              </strong>
              <button
                type="button"
                onClick={() => setAddingPhone((v) => !v)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  color: "#0f172a",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                + Add Another Number
              </button>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {canEditPrimaryPhone && editingPrimaryPhone ? (
                <>
                  <input
                    type="tel"
                    value={primaryPhoneVal}
                    onChange={(e) => {
                      setPrimaryPhoneVal(e.target.value);
                      setForm((prev) => ({ ...prev, phone: e.target.value }));
                    }}
                    style={{
                      padding: "6px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setEditingPrimaryPhone(false)}
                    style={{
                      padding: "5px 10px",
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
                  <span style={{ fontSize: 13.5, fontWeight: 600, color: "#0f172a" }}>
                    {hidePhone ? maskPhone(primaryPhoneVal) : primaryPhoneVal}
                  </span>
                  {primaryPhoneVal && (
                    <>
                      <button
                        type="button"
                        onClick={(e) => handleLocalCallClick(primaryPhoneVal, e)}
                        style={{
                          padding: "6px 12px",
                          borderRadius: 7,
                          border: "1px solid #15803d",
                          background: "#16a34a",
                          color: "#ffffff",
                          fontWeight: 700,
                          fontSize: 12.5,
                          cursor: "pointer",
                        }}
                      >
                        Call {hidePhone ? maskPhone(primaryPhoneVal) : primaryPhoneVal}
                      </button>
                      <WhatsAppActionButton
                        phone={primaryPhoneVal}
                        lead={enrichedCurrentLeadForWhatsApp}
                        campaign={campaignObjForLead}
                        agentName={agentDisplayName}
                        disposition={form.disposition}
                        secondaryDisposition={selectedSecondaryDisposition}
                        followUpAt={form.follow_up_at}
                        remark={form.notes}
                        templates={campaignObjForLead?.whatsapp_templates || []}
                        callFields={callFields}
                        forms={forms}
                        variableDefaults={campaignObjForLead?.whatsapp_variable_defaults || {}}
                        hidePhoneNumbers={hidePhone}
                        onNotify={onNotify}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setActiveEmailTarget(null);
                          setActiveSmsTarget((prev) =>
                            prev?.key === "primary"
                              ? null
                              : { key: "primary", phone: primaryPhoneVal }
                          );
                        }}
                        style={{
                          padding: "6px 12px",
                          borderRadius: 7,
                          border: "1px solid #93c5fd",
                          background:
                            activeSmsTarget?.key === "primary" ? "#2563eb" : "#eff6ff",
                          color:
                            activeSmsTarget?.key === "primary" ? "#ffffff" : "#1e40af",
                          fontWeight: 700,
                          fontSize: 12.5,
                          cursor: "pointer",
                        }}
                      >
                        SMS
                      </button>
                    </>
                  )}
                  {renderEmailButton(enrichedCurrentLeadForWhatsApp || currentLead, "primary", false)}
                  {canEditPrimaryPhone && (
                    <button
                      type="button"
                      onClick={() => setEditingPrimaryPhone(true)}
                      style={{
                        padding: "4px 9px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        background: "#f8fafc",
                        color: "#0f766e",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      edit number
                    </button>
                  )}
                </>
              )}
            </div>

            {activeSmsTarget?.key === "primary" && primaryPhoneVal && (
              <SmsComposerBox
                phone={primaryPhoneVal}
                hidePhone={hidePhone}
                templates={smsTemplates}
                mergeTokens={{
                  ...activeMergeTokens,
                  phone: primaryPhoneVal,
                  mobile: primaryPhoneVal,
                  phone_number: primaryPhoneVal,
                }}
                onClose={() => setActiveSmsTarget(null)}
                onNotify={onNotify}
              />
            )}

            {extraNumbers.map((altPhone, altIdx) => (
              <Fragment key={altPhone}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, color: "#334155" }}>
                    {hidePhone ? maskPhone(altPhone) : altPhone}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => handleLocalCallClick(altPhone, e)}
                    style={{
                      padding: "5px 11px",
                      borderRadius: 7,
                      border: "1px solid #15803d",
                      background: "#16a34a",
                      color: "#ffffff",
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Call {hidePhone ? maskPhone(altPhone) : altPhone}
                  </button>
                  <WhatsAppActionButton
                    phone={altPhone}
                    lead={enrichedCurrentLeadForWhatsApp}
                    campaign={campaignObjForLead}
                    agentName={agentDisplayName}
                    disposition={form.disposition}
                    secondaryDisposition={selectedSecondaryDisposition}
                    followUpAt={form.follow_up_at}
                    remark={form.notes}
                    templates={campaignObjForLead?.whatsapp_templates || []}
                    callFields={callFields}
                    forms={forms}
                    variableDefaults={campaignObjForLead?.whatsapp_variable_defaults || {}}
                    hidePhoneNumbers={hidePhone}
                    onNotify={onNotify}
                    compact
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setActiveEmailTarget(null);
                      setActiveSmsTarget((prev) =>
                        prev?.key === `alt-${altIdx}`
                          ? null
                          : { key: `alt-${altIdx}`, phone: altPhone }
                      );
                    }}
                    style={{
                      padding: "5px 10px",
                      borderRadius: 7,
                      border: "1px solid #93c5fd",
                      background:
                        activeSmsTarget?.key === `alt-${altIdx}` ? "#2563eb" : "#eff6ff",
                      color:
                        activeSmsTarget?.key === `alt-${altIdx}` ? "#ffffff" : "#1e40af",
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    SMS
                  </button>
                  {renderEmailButton(
                    enrichedCurrentLeadForWhatsApp || currentLead,
                    `alt-${altIdx}`,
                    true
                  )}
                </div>

                {activeSmsTarget?.key === `alt-${altIdx}` && (
                  <SmsComposerBox
                    phone={altPhone}
                    hidePhone={hidePhone}
                    templates={smsTemplates}
                    mergeTokens={{
                      ...activeMergeTokens,
                      phone: altPhone,
                      mobile: altPhone,
                      phone_number: altPhone,
                    }}
                    onClose={() => setActiveSmsTarget(null)}
                    onNotify={onNotify}
                  />
                )}
              </Fragment>
            ))}

            {addingPhone && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  type="tel"
                  placeholder="Enter additional phone number"
                  value={newExtraPhoneVal}
                  onChange={(e) => setNewExtraPhoneVal(e.target.value)}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                  }}
                />
                <button
                  type="button"
                  onClick={handleAddExtraPhone}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 6,
                    border: "1px solid #047857",
                    background: "#059669",
                    color: "#ffffff",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Add
                </button>
              </div>
            )}

            {callPlacedLocal && (
              <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
                Dialing {hidePhone ? maskPhone(form.phone) : form.phone} ({formatDurationClock(liveSeconds)})
              </div>
            )}
          </div>

          <div style={{ display: "grid", gap: 8 }}>
            <strong style={{ fontSize: 13.5, color: "#0f172a" }}>
              Disposition ({campaignNameForLead || "Campaign"})
            </strong>
            {loadingConfig && campaignDispositions.length === 0 ? (
              <div style={{ fontSize: 12.5, color: "#64748b" }}>
                Loading dispositions for {campaignNameForLead || "campaign"}...
              </div>
            ) : campaignDispositions.length > 0 ? (
              <div style={{ display: "grid", gap: 6 }}>
                {campaignDispositions.map((disp) => {
                  const isChecked = form.disposition === disp.name;
                  return (
                    <label
                      key={disp.id || disp.name}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                        fontSize: 13,
                        color: "#0f172a",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="radio"
                        name="dialer_disposition_choice"
                        checked={isChecked}
                        onChange={() => handleDispositionChange(disp.name)}
                      />
                      <span>{disp.name}</span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <div style={{ fontSize: 12.5, color: "#64748b" }}>
                No dispositions configured for {campaignNameForLead || "campaign"}.
              </div>
            )}

            {secondaryDispositionOptions.length > 0 && (
              <label
                style={{
                  marginTop: 4,
                  maxWidth: 320,
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "#334155",
                  display: "grid",
                  gap: 4,
                }}
              >
                <span>Secondary Disposition ({form.disposition})</span>
                <select
                  value={selectedSecondaryDisposition}
                  onChange={(e) => setSelectedSecondaryDisposition(e.target.value)}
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

          {showFollowUpInput && (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                border: "1px solid #fcd34d",
                background: "#fffbeb",
                display: "grid",
                gap: 8,
                maxWidth: 420,
              }}
            >
              <label style={{ fontSize: 12.5, fontWeight: 700, color: "#92400e" }}>
                Future Follow-Up Date &amp; Time *
                <input
                  type="datetime-local"
                  min={minFollowUpInput}
                  value={form.follow_up_at}
                  onChange={(e) => {
                    const picked = e.target.value;
                    const earliest = getFutureMinLocalInput();
                    if (picked && picked < earliest) {
                      setForm((prev) => ({ ...prev, follow_up_at: earliest }));
                      setValidationError(
                        "Past or current follow-up times are blocked. Only future dates/times are allowed."
                      );
                      return;
                    }
                    setValidationError("");
                    setForm((prev) => ({ ...prev, follow_up_at: picked }));
                  }}
                  style={{
                    display: "block",
                    width: "100%",
                    marginTop: 5,
                    padding: "7px 9px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                  }}
                />
              </label>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => applyQuickFollowUpOffset(1)}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 5,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 11.5,
                    cursor: "pointer",
                  }}
                >
                  +1h
                </button>
                <button
                  type="button"
                  onClick={() => applyQuickFollowUpOffset(3)}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 5,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 11.5,
                    cursor: "pointer",
                  }}
                >
                  +3h
                </button>
                <button
                  type="button"
                  onClick={() => applyQuickFollowUpOffset(24)}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 5,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 11.5,
                    cursor: "pointer",
                  }}
                >
                  +24h
                </button>
              </div>
            </div>
          )}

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
                      gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                      gap: 10,
                    }}
                  >
                    {(fm.fields || []).map((ff) => {
                      const fieldKey = ff.key || ff.name || ff.label;
                      const val = dynamicFormValues[fieldKey] ?? "";
                      if (ff.field_type === "select") {
                        return (
                          <label key={fieldKey} style={{ fontSize: 12, fontWeight: 600 }}>
                            {ff.label || fieldKey}
                            <select
                              value={val}
                              onChange={(e) =>
                                setDynamicFormValues((prev) => ({
                                  ...prev,
                                  [fieldKey]: e.target.value,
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
                          <div key={fieldKey} style={{ fontSize: 12, fontWeight: 600 }}>
                            <div>{ff.label || fieldKey}</div>
                            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
                              {(ff.options || []).map((opt) => (
                                <label key={opt} style={{ fontWeight: 400, cursor: "pointer" }}>
                                  <input
                                    type="radio"
                                    name={`dialer_form_${fm.id}_${fieldKey}`}
                                    checked={val === opt}
                                    onChange={() =>
                                      setDynamicFormValues((prev) => ({
                                        ...prev,
                                        [fieldKey]: opt,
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
                        <label key={fieldKey} style={{ fontSize: 12, fontWeight: 600 }}>
                          {ff.label || fieldKey}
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
                                [fieldKey]: e.target.value,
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

          <div style={{ display: "grid", gap: 6 }}>
            <strong style={{ fontSize: 13.5, color: "#0f172a" }}>Remark</strong>
            <input
              type="text"
              placeholder="Enter call remark..."
              value={form.notes}
              onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              style={{
                width: "100%",
                padding: "8px 11px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                fontSize: 13,
              }}
            />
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

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              disabled={savingCall}
              onClick={() => saveCall({ moveToNext: true })}
              style={{
                padding: "8px 14px",
                borderRadius: 7,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12.5,
                cursor: savingCall ? "not-allowed" : "pointer",
              }}
            >
              {savingCall ? "Saving..." : "Save & Next Call"}
            </button>

            <button
              type="button"
              disabled={savingCall}
              onClick={() => saveCall({ moveToNext: false })}
              style={{
                padding: "8px 14px",
                borderRadius: 7,
                border: "1px solid #0284c7",
                background: "#0ea5e9",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12.5,
                cursor: savingCall ? "not-allowed" : "pointer",
              }}
            >
              Save &amp; Stop
            </button>

            <button
              type="button"
              onClick={handleCancelWorkspace}
              style={{
                padding: "8px 14px",
                borderRadius: 7,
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

  return (
    <section style={{ display: "grid", gap: 14 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#0f172a" }}>
          📞 {isAgent ? "My Calling Desk" : "SmartCall Dialer Console"} ({computedQueueLeads.length}{" "}
          pending)
        </h3>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span
            style={{
              padding: "5px 10px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              background: "#eff6ff",
              color: "#1d4ed8",
              border: "1px solid #bfdbfe",
            }}
          >
            📊 Calls Today: {todayStats.callsToday}
          </span>
          <span
            style={{
              padding: "5px 10px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              background: "#f0fdf4",
              color: "#15803d",
              border: "1px solid #bbf7d0",
            }}
          >
            ✅ Connected: {todayStats.connectedToday}
          </span>
          <span
            style={{
              padding: "5px 10px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              background: "#fefce8",
              color: "#a16207",
              border: "1px solid #fef08a",
            }}
          >
            📋 Queue Ready: {todayStats.queueRemaining}
          </span>
        </div>
      </div>

      <form
        onSubmit={handleStartQueue}
        style={{
          padding: 14,
          border: "1px solid #e2e8f0",
          borderRadius: 10,
          background: "#ffffff",
          display: "grid",
          gap: 12,
        }}
      >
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
            <strong style={{ fontSize: 12.5, color: "#0f172a" }}>
              Campaigns ({orderedCampaignIds.length} selected · {computedQueueLeads.length}{" "}
              pending calls)
            </strong>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                onClick={selectAllCampaigns}
                style={{
                  padding: "3px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Select All
              </button>
              <button
                type="button"
                onClick={clearCampaignSelection}
                style={{
                  padding: "3px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Clear
              </button>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {(activeProjects || []).map((proj) => {
              const checked = (filter.campaignIds || []).includes(proj.id);
              return (
                <label
                  key={proj.id}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 10px",
                    borderRadius: 7,
                    border: checked ? "1px solid #059669" : "1px solid #cbd5e1",
                    background: checked ? "#ecfdf5" : "#ffffff",
                    color: checked ? "#047857" : "#334155",
                    fontSize: 12,
                    fontWeight: checked ? 700 : 500,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleCampaignSelection(proj.id)}
                  />
                  <span>{proj.name}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
            paddingTop: 8,
            borderTop: "1px solid #f1f5f9",
          }}
        >
          <input
            placeholder="Customer name..."
            value={filter.customerName}
            onChange={(e) => setFilter((f) => ({ ...f, customerName: e.target.value }))}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              fontSize: 12.5,
              minWidth: 165,
            }}
          />

          <input
            placeholder="Phone number..."
            value={filter.phoneQuery}
            onChange={(e) => setFilter((f) => ({ ...f, phoneQuery: e.target.value }))}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              fontSize: 12.5,
              minWidth: 150,
            }}
          />

          <label style={{ fontSize: 12, color: "#334155", display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span>Created:</span>
            <input
              type="date"
              value={filter.createdDate}
              onChange={(e) => setFilter((f) => ({ ...f, createdDate: e.target.value }))}
              style={{
                padding: "5px 8px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                fontSize: 12,
              }}
            />
          </label>

          <select
            value={filter.callKind}
            onChange={(e) => setFilter((f) => ({ ...f, callKind: e.target.value }))}
            style={{ padding: "6px 8px", borderRadius: 7, border: "1px solid #cbd5e1", fontSize: 12.5 }}
          >
            <option value="all">Fresh &amp; Follow-Up</option>
            <option value="fresh">Only Fresh Call</option>
            <option value="followup">Only Follow-Up Call</option>
            <option value="fresh_and_followup">Fresh + Follow-Up Queue</option>
          </select>

          <select
            value={filter.status}
            onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value }))}
            style={{ padding: "6px 8px", borderRadius: 7, border: "1px solid #cbd5e1", fontSize: 12.5 }}
          >
            <option value="all">All Statuses</option>
            <option value="new">new</option>
            <option value="contacted">contacted</option>
            <option value="follow_up">follow_up</option>
          </select>

          <label style={{ fontSize: 12, color: "#334155", display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span>Per page:</span>
            <select
              value={effectivePageSize}
              onChange={(e) => setPageSize(sanitizePageSize(e.target.value))}
              style={{ padding: "6px 8px", borderRadius: 7, border: "1px solid #cbd5e1", fontSize: 12.5 }}
            >
              {PAGE_SIZE_OPTIONS.map((sz) => (
                <option key={sz} value={sz}>
                  {sz} records
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={clearFilters}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
              color: "#334155",
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Reset Filters
          </button>

          <button
            type="submit"
            style={{
              marginLeft: "auto",
              fontWeight: 700,
              padding: "7px 14px",
              borderRadius: 7,
              border: "1px solid #15803d",
              background: "#16a34a",
              color: "#ffffff",
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            ▶ Start Calling ({paginatedQueueLeads.length})
          </button>
        </div>
      </form>

      <div
        style={{
          border: "1px solid #e2e8f0",
          borderRadius: 10,
          background: "#ffffff",
          overflow: "hidden",
        }}
      >
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", textAlign: "left" }}>
              <th style={{ padding: "10px 14px" }}>Prospect</th>
              <th style={{ padding: "10px 14px" }}>Campaign</th>
              <th style={{ padding: "10px 14px" }}>Phone</th>
              <th style={{ padding: "10px 14px" }}>Type / Follow-Up</th>
              <th style={{ padding: "10px 14px" }}>Created</th>
              <th style={{ padding: "10px 14px", textAlign: "right" }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {paginatedQueueLeads.map((lead, idx) => {
              const isFu = isOverdueOrDueFollowUp(lead, nowTick);
              const rowProj = projectById[lead.project_id || lead.campaign_id] || null;
              const projName = rowProj?.name || "—";
              const rowHidePhone = Boolean(rowProj?.hide_phone_numbers);
              const rowKey = `row-${lead.id || idx}`;

              return (
                <Fragment key={lead.id || idx}>
                  <tr
                    style={{
                      borderBottom:
                        idx < paginatedQueueLeads.length - 1 ? "1px solid #f1f5f9" : "none",
                    }}
                  >
                    <td style={{ padding: "10px 14px", fontWeight: 600, color: "#0f172a" }}>
                      {lead.name || "Unnamed Prospect"}
                      {isAgent && !lead.assigned_to && (
                        <span
                          style={{
                            marginLeft: 8,
                            padding: "1px 6px",
                            borderRadius: 999,
                            fontSize: 10.5,
                            fontWeight: 700,
                            background: "#fef3c7",
                            color: "#92400e",
                          }}
                        >
                          Unassigned
                        </span>
                      )}
                    </td>
                    <td style={{ padding: "10px 14px", color: "#334155" }}>{projName}</td>
                    <td style={{ padding: "10px 14px", color: "#0f172a" }}>
                      {rowHidePhone ? maskPhone(lead.phone) : lead.phone || "—"}
                    </td>
                    <td style={{ padding: "10px 14px", color: "#334155", fontSize: 12 }}>
                      {isFu ? (
                        <span>
                          Follow-Up (Due)
                          {lead.follow_up_at
                            ? ` · ${new Date(lead.follow_up_at).toLocaleString()}`
                            : ""}
                        </span>
                      ) : (
                        <span>Fresh</span>
                      )}
                    </td>
                    <td style={{ padding: "10px 14px", color: "#64748b", fontSize: 12 }}>
                      {lead.created_at ? new Date(lead.created_at).toLocaleDateString() : "—"}
                    </td>
                    <td style={{ padding: "10px 14px", textAlign: "right" }}>
                      <div
                        style={{
                          display: "inline-flex",
                          gap: 6,
                          alignItems: "center",
                          flexWrap: "wrap",
                          justifyContent: "flex-end",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => handleRowDirectCall(lead, rowHidePhone)}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 6,
                            border: "1px solid #047857",
                            background: "#ecfdf5",
                            color: "#047857",
                            fontWeight: 700,
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          Call
                        </button>

                        {lead.phone && (
                          <WhatsAppActionButton
                            phone={lead.phone}
                            lead={lead}
                            campaign={rowProj}
                            agentName={agentDisplayName}
                            disposition={lead.disposition || ""}
                            secondaryDisposition={
                              lead.secondary_disposition || lead.sub_disposition || ""
                            }
                            followUpAt={lead.follow_up_at || ""}
                            remark={lead.notes || ""}
                            templates={rowProj?.whatsapp_templates || []}
                            callFields={callFields}
                            forms={forms}
                            variableDefaults={rowProj?.whatsapp_variable_defaults || {}}
                            hidePhoneNumbers={rowHidePhone}
                            onNotify={onNotify}
                            compact
                          />
                        )}

                        {lead.phone && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveEmailTarget(null);
                              setActiveSmsTarget((prev) =>
                                prev?.key === rowKey
                                  ? null
                                  : { key: rowKey, phone: lead.phone, lead, proj: rowProj }
                              );
                            }}
                            style={{
                              padding: "5px 10px",
                              borderRadius: 6,
                              border: "1px solid #93c5fd",
                              background:
                                activeSmsTarget?.key === rowKey ? "#2563eb" : "#eff6ff",
                              color:
                                activeSmsTarget?.key === rowKey ? "#ffffff" : "#1e40af",
                              fontWeight: 700,
                              fontSize: 12,
                              cursor: "pointer",
                            }}
                          >
                            SMS
                          </button>
                        )}

                        {renderEmailButton(lead, rowKey, true)}
                      </div>

                      {activeSmsTarget?.key === rowKey && lead.phone && (
                        <SmsComposerBox
                          phone={lead.phone}
                          hidePhone={rowHidePhone}
                          templates={smsTemplates}
                          mergeTokens={{
                            customer_name: lead.name || "Customer",
                            customer: lead.name || "Customer",
                            name: lead.name || "Customer",
                            phone: lead.phone,
                            mobile: lead.phone,
                            email: getLeadEmail(lead),
                            campaign_name: projName,
                            campaign: projName,
                            agent_name: agentDisplayName || "Agent",
                            ...getCustomFields(lead),
                          }}
                          onClose={() => setActiveSmsTarget(null)}
                          onNotify={onNotify}
                        />
                      )}
                    </td>
                  </tr>
                </Fragment>
              );
            })}
            {paginatedQueueLeads.length === 0 && (
              <tr>
                <td colSpan="6" style={{ padding: 20, textAlign: "center", color: "#64748b" }}>
                  No pending calls match the selected campaigns and filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {computedQueueLeads.length > 0 && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            fontSize: 13,
            color: "#334155",
          }}
        >
          <span>
            Showing {(safeQueuePage - 1) * effectivePageSize + 1}–
            {Math.min(safeQueuePage * effectivePageSize, computedQueueLeads.length)} of{" "}
            {computedQueueLeads.length} (max {MAX_PAGE_SIZE} per page)
          </span>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <button
              type="button"
              disabled={safeQueuePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                cursor: safeQueuePage <= 1 ? "not-allowed" : "pointer",
              }}
            >
              ← Prev
            </button>
            <span style={{ padding: "0 6px" }}>
              Page <strong>{safeQueuePage}</strong> of <strong>{totalQueuePages}</strong>
            </span>
            <button
              type="button"
              disabled={safeQueuePage >= totalQueuePages}
              onClick={() => setCurrentPage((p) => Math.min(totalQueuePages, p + 1))}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                cursor: safeQueuePage >= totalQueuePages ? "not-allowed" : "pointer",
              }}
            >
              Next →
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
