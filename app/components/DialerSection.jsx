"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { resolveLinkedStatus } from "@/lib/dispositionConfig";
import {
  MAX_PAGE_SIZE,
  PAGE_SIZE_OPTIONS,
  buildRoundRobinCampaignQueue,
  dispositionRequiresFollowUp,
  extractSecondaryOptions,
  formatLocalInput,
  getCustomFields,
  getDispositionProjectId,
  getFutureMinLocalInput,
  getLeadEmail,
  getLeadFieldValue,
  getLeadHistory,
  launchTelephoneLink,
  maskPhone,
  matchesFilter,
  sanitizePageSize,
} from "./dialer-modules/dialerHelpers";
import DialerActiveCallCard from "./dialer-modules/DialerActiveCallCard";
import DialerQueueTable from "./dialer-modules/DialerQueueTable";

const ADMIN_PHONE_EDIT_ROLES = new Set([
  "admin",
  "super_admin",
  "tenant_admin",
  "manager",
]);

const CONNECTED_CALL_STATUSES = new Set([
  "connected",
  "completed",
  "converted",
]);

function sanitizePhoneForDial(rawPhone) {
  const cleaned = String(rawPhone || "")
    .replace(/[^\d+\s()-]/g, "")
    .trim();
  return cleaned;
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
  const normalizedRole = String(profile?.role || "").trim().toLowerCase();
  const isAgent = normalizedRole === "agent";
  const canEditPrimaryPhoneBase =
    !isAgent && ADMIN_PHONE_EDIT_ROLES.has(normalizedRole);

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [localLeadPatches, setLocalLeadPatches] = useState({});
  const [fetchedConfigByProject, setFetchedConfigByProject] = useState({});
  const [loadingConfig, setLoadingConfig] = useState(false);

  const [prospectDetailsOpen, setProspectDetailsOpen] = useState(false);
  const [whatsappTemplates, setWhatsappTemplates] = useState([]);
  const [smsTemplates, setSmsTemplates] = useState([]);
  const [emailTemplates, setEmailTemplates] = useState([]);
  const [activeSmsTarget, setActiveSmsTarget] = useState(null);
  const [activeEmailTarget, setActiveEmailTarget] = useState(null);

  const allActiveIds = useMemo(
    () => (activeProjects || []).map((p) => p.id).filter(Boolean),
    [activeProjects]
  );

  const [filter, setFilter] = useState(() => ({
    campaignIds:
      allActiveIds.length > 0
        ? allActiveIds
        : selectedProjectId
        ? [selectedProjectId]
        : [],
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
  const [selectedSecondaryDisposition, setSelectedSecondaryDisposition] =
    useState("");
  const [dynamicFormValues, setDynamicFormValues] = useState({});
  const [validationError, setValidationError] = useState("");
  const [savingCall, setSavingCall] = useState(false);

  const hydratedLeadSessionRef = useRef("");
  const inFlightConfigProjectsRef = useRef(new Set());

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
    if (!queueActive) return;
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 15000);
    return () => clearInterval(timer);
  }, [queueActive]);

  useEffect(() => {
    if (!form.callStartedAt) {
      setLiveSeconds(0);
      return;
    }
    const startedMs = new Date(form.callStartedAt).getTime();
    if (Number.isNaN(startedMs)) {
      setLiveSeconds(0);
      return;
    }
    const tick = () => {
      setLiveSeconds(Math.max(0, Math.round((Date.now() - startedMs) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [form.callStartedAt]);

  const hydrateWorkspaceFromLead = useCallback(
    (lead, force = false) => {
      if (!lead) return;
      const sessionKey = `${lead.id || ""}:${
        lead.project_id || lead.campaign_id || ""
      }`;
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
    },
    [callFields]
  );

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
  }, [
    initialDialLead,
    onClearInitialDialLead,
    onNotify,
    projectById,
    hydrateWorkspaceFromLead,
  ]);

  const orderedCampaignIds = useMemo(() => {
    if (Array.isArray(filter.campaignIds) && filter.campaignIds.length > 0) {
      return filter.campaignIds;
    }
    return allActiveIds;
  }, [filter.campaignIds, allActiveIds]);

  const computedQueueLeads = useMemo(() => {
    const filtered = effectiveLeads.filter((l) =>
      matchesFilter(l, filter, nowTick)
    );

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
  const totalQueuePages = Math.max(
    1,
    Math.ceil(computedQueueLeads.length / effectivePageSize)
  );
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

  const targetConfigProjectId =
    currentLead?.project_id || currentLead?.campaign_id || "";
  const hasCachedProjectConfig = targetConfigProjectId
    ? String(targetConfigProjectId) in fetchedConfigByProject
    : true;

  useEffect(() => {
    if (!targetConfigProjectId || !session?.access_token) return;
    const projKey = String(targetConfigProjectId);
    if (hasCachedProjectConfig || inFlightConfigProjectsRef.current.has(projKey)) {
      return;
    }

    inFlightConfigProjectsRef.current.add(projKey);
    let cancelled = false;
    setLoadingConfig(true);

    (async () => {
      try {
        const params = new URLSearchParams({ project_id: projKey });
        if (normalizedRole === "super_admin" && selectedTenantScope) {
          params.set("tenant_id", selectedTenantScope);
        }
        const res = await safeJsonFetch(
          `/api/call-config?${params.toString()}`,
          {
            cache: "no-store",
            headers: { Authorization: `Bearer ${session.access_token}` },
          }
        );
        if (!cancelled && res.ok) {
          setFetchedConfigByProject((prev) => ({
            ...prev,
            [projKey]: {
              dispositions: Array.isArray(res.data?.dispositions)
                ? res.data.dispositions
                : [],
              forms: Array.isArray(res.data?.forms) ? res.data.forms : [],
            },
          }));
        }
      } finally {
        inFlightConfigProjectsRef.current.delete(projKey);
        if (!cancelled) setLoadingConfig(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    targetConfigProjectId,
    hasCachedProjectConfig,
    session?.access_token,
    normalizedRole,
    selectedTenantScope,
  ]);

  const templateProjId =
    currentLead?.project_id || currentLead?.campaign_id || activeCampaignId || "";
  const templateTenantId =
    selectedTenantScope || activeCampaign?.tenant_id || profile?.tenant_id || "";
  const authToken = session?.access_token || "";

  useEffect(() => {
    if (!templateProjId && !templateTenantId) return;

    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams();
        if (templateProjId) {
          params.set("project_id", String(templateProjId));
          params.set("campaign_id", String(templateProjId));
        }
        if (templateTenantId) {
          params.set("tenant_id", String(templateTenantId));
        }
        const headers = authToken
          ? { Authorization: `Bearer ${authToken}` }
          : {};
        const qs = params.toString();

        const [waRes, smsRes, emailRes] = await Promise.all([
          safeJsonFetch(`/api/whatsapp-templates?${qs}`, {
            cache: "no-store",
            headers,
          }).catch(() => null),
          safeJsonFetch(`/api/sms-templates?${qs}`, {
            cache: "no-store",
            headers,
          }).catch(() => null),
          safeJsonFetch(`/api/email-templates?${qs}`, {
            cache: "no-store",
            headers,
          }).catch(() => null),
        ]);
        if (cancelled) return;

        const pickList = (res, key) => {
          const list =
            res?.data?.[key] || res?.data?.templates || res?.data?.data || [];
          return Array.isArray(list) ? list : [];
        };
        const isActiveTpl = (t) =>
          t?.is_active !== false &&
          String(t?.status || "active").toLowerCase() !== "inactive";

        if (waRes?.ok) {
          setWhatsappTemplates(
            pickList(waRes, "whatsapp_templates").filter(isActiveTpl)
          );
        }
        if (smsRes?.ok) {
          setSmsTemplates(pickList(smsRes, "sms_templates").filter(isActiveTpl));
        }
        if (emailRes?.ok) {
          setEmailTemplates(
            pickList(emailRes, "email_templates").filter(isActiveTpl)
          );
        }
      } catch {
        // non-blocking
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [templateProjId, templateTenantId, authToken]);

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
  }, [
    dispositions,
    fetchedConfigByProject,
    currentLead?.project_id,
    currentLead?.campaign_id,
  ]);

  const selectedDispositionObj = useMemo(
    () =>
      campaignDispositions.find(
        (d) =>
          String(d.name || "").toLowerCase() ===
          String(form.disposition || "").toLowerCase()
      ) || null,
    [campaignDispositions, form.disposition]
  );

  const secondaryDispositionOptions = useMemo(
    () => extractSecondaryOptions(selectedDispositionObj),
    [selectedDispositionObj]
  );

  const showFollowUpInput = useMemo(() => {
    if (!form.disposition) return false;
    return dispositionRequiresFollowUp(
      selectedDispositionObj,
      form.disposition,
      selectedSecondaryDisposition
    );
  }, [form.disposition, selectedDispositionObj, selectedSecondaryDisposition]);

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
      const linked = Array.isArray(fm.linked_dispositions)
        ? fm.linked_dispositions
        : [];
      if (
        linked.some(
          (item) => String(item || "").trim().toLowerCase() === targetLower
        )
      ) {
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
    return (scoped.length > 0 ? scoped : list).filter(
      (cf) => cf?.is_displayed !== false
    );
  }, [callFields, currentLead?.project_id, currentLead?.campaign_id]);

  const minFollowUpInput = useMemo(() => getFutureMinLocalInput(), [nowTick]);

  const leadHistory = useMemo(() => {
    if (!currentLead) return [];
    const logsForLead = (callLogs || []).filter(
      (c) =>
        (currentLead.id && c.lead_id === currentLead.id) ||
        (currentLead.phone &&
          c.phone &&
          String(c.phone) === String(currentLead.phone))
    );
    return getLeadHistory(currentLead, logsForLead);
  }, [currentLead, callLogs]);

  const todayStats = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    let callsToday = 0;
    let connectedToday = 0;

    for (const c of callLogs || []) {
      const t = c.created_at ? new Date(c.created_at).getTime() : 0;
      if (!Number.isNaN(t) && t >= todayMs) {
        callsToday += 1;
        if (CONNECTED_CALL_STATUSES.has(String(c.status || "").toLowerCase())) {
          connectedToday += 1;
        }
      }
    }

    return {
      callsToday,
      connectedToday,
      queueRemaining: queueActive
        ? Math.max(0, queueLeads.length - queueIndex)
        : computedQueueLeads.length,
    };
  }, [callLogs, queueActive, queueLeads.length, queueIndex, computedQueueLeads.length]);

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
  }, [
    currentLead,
    leadNameVal,
    primaryPhoneVal,
    customFieldEdits,
    dynamicFormValues,
  ]);

  const agentDisplayName =
    profile?.full_name || profile?.name || session?.user?.email || "";

  const activeMergeTokens = useMemo(() => {
    const campaignName =
      projectById[currentLead?.project_id || currentLead?.campaign_id]?.name ||
      activeCampaign?.name ||
      "Campaign";
    const custName = leadNameVal || currentLead?.name || "Customer";
    const custPhone = primaryPhoneVal || currentLead?.phone || "";
    const custEmail = getLeadEmail(
      enrichedCurrentLeadForWhatsApp || currentLead
    );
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
    const sourceList =
      batchQueueList.length > 0 ? batchQueueList : computedQueueLeads;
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
    const phoneNum = sanitizePhoneForDial(
      targetPhone || primaryPhoneVal || form.phone
    );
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
    const safePhone = sanitizePhoneForDial(lead?.phone);
    if (!safePhone) {
      onNotify?.("No phone number available for this prospect.");
      return;
    }
    launchTelephoneLink(safePhone);
    startCallingFromLead(lead, paginatedQueueLeads);
    setCallPlacedLocal(true);
    setForm((prev) => ({
      ...prev,
      lead_id: lead.id || prev.lead_id,
      phone: safePhone,
      status: "connected",
      callStartedAt: prev.callStartedAt || new Date().toISOString(),
    }));
    onNotify?.(
      `Dialing ${lead.name || "prospect"} (${
        rowHidePhone ? maskPhone(safePhone) : safePhone
      })...`
    );
  }

  function handleAddExtraPhone() {
    const trimmed = sanitizePhoneForDial(newExtraPhoneVal);
    if (!trimmed) return;
    setExtraNumbers((prev) =>
      prev.includes(trimmed) ? prev : [...prev, trimmed]
    );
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
    const dispObj =
      campaignDispositions.find(
        (d) =>
          String(d.name || "").toLowerCase() ===
          String(nextDispositionName || "").toLowerCase()
      ) || null;
    const nextSecOptions = extractSecondaryOptions(dispObj);
    setSelectedSecondaryDisposition(nextSecOptions[0] || "");

    const needsFu = dispositionRequiresFollowUp(
      dispObj,
      nextDispositionName,
      nextSecOptions[0] || ""
    );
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

  // Follow-up can differ per secondary disposition, so re-check on every change.
  function handleSecondaryDispositionChange(nextSec) {
    setSelectedSecondaryDisposition(nextSec);
    const needsFu = dispositionRequiresFollowUp(
      selectedDispositionObj,
      form.disposition,
      nextSec
    );
    const earliestFuture = getFutureMinLocalInput();
    setForm((prev) => ({
      ...prev,
      follow_up_at: needsFu
        ? prev.follow_up_at && prev.follow_up_at >= earliestFuture
          ? prev.follow_up_at
          : formatLocalInput(Date.now() + 24 * 60 * 60 * 1000)
        : "",
    }));
    setValidationError("");
  }

  async function saveCall({ moveToNext }) {
    if (!session?.access_token || savingCall) return;
    const phoneToSave = sanitizePhoneForDial(
      primaryPhoneVal || form.phone || ""
    );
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
      const startedMs = form.callStartedAt
        ? new Date(form.callStartedAt).getTime()
        : NaN;
      const duration =
        form.callStartedAt && !Number.isNaN(startedMs)
          ? Math.max(1, Math.round((Date.now() - startedMs) / 1000))
          : Number(form.duration_seconds || 0);

      const effectiveFollowUpIso =
        showFollowUpInput && form.follow_up_at
          ? new Date(form.follow_up_at).toISOString()
          : null;

      const isCloseDisp =
        String(form.disposition || "").trim().toLowerCase() === "close";
      const isFollowUpDisp =
        Boolean(effectiveFollowUpIso) ||
        dispositionRequiresFollowUp(
          selectedDispositionObj,
          form.disposition,
          selectedSecondaryDisposition
        );

      // A status linked to the disposition / secondary wins over the old rules.
      const linkedStatus = resolveLinkedStatus(
        selectedDispositionObj,
        selectedSecondaryDisposition
      );

      const nextLeadStatus = linkedStatus
        ? linkedStatus
        : isCloseDisp
        ? "closed"
        : isFollowUpDisp
        ? "follow_up"
        : form.disposition
        ? "contacted"
        : currentLead?.status || "contacted";

      const shouldAllocateToMe =
        Boolean(currentLead?.id) &&
        isAgent &&
        profile?.id &&
        !currentLead?.assigned_to;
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
          ([k, v]) =>
            Boolean(k) &&
            v !== undefined &&
            v !== null &&
            String(v).trim() !== ""
        )
      );
      const activeFormNames = matchedForms.map((f) => f.name).filter(Boolean);

      const mergedFormData = {
        ...(existingCf.call_form_data &&
        typeof existingCf.call_form_data === "object"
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
              ...(activeFormNames.length > 0
                ? { form_name: activeFormNames.join(", ") }
                : {}),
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
            normalizedRole === "super_admin"
              ? selectedTenantScope || undefined
              : undefined,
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
        onNotify?.(
          `Allocated unassigned lead "${leadNameVal || phoneToSave}" to you.`
        );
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
    const campaignNameForLead =
      projectById[currentLead?.project_id || currentLead?.campaign_id]?.name ||
      activeCampaign?.name ||
      "";
    const campaignObjForLead =
      projectById[currentLead?.project_id || currentLead?.campaign_id] ||
      activeCampaign ||
      null;

    return (
      <DialerActiveCallCard
        currentLead={currentLead}
        queueLeads={queueLeads}
        queueIndex={queueIndex}
        campaignNameForLead={campaignNameForLead}
        campaignObjForLead={campaignObjForLead}
        isAgent={isAgent}
        canEditPrimaryPhone={canEditPrimaryPhone}
        hidePhone={hidePhone}
        loadingConfig={loadingConfig}
        liveSeconds={liveSeconds}
        prospectDetailsOpen={prospectDetailsOpen}
        onToggleProspectDetails={() => setProspectDetailsOpen((prev) => !prev)}
        leadNameVal={leadNameVal}
        editingName={editingName}
        onLeadNameChange={setLeadNameVal}
        onSetEditingName={setEditingName}
        primaryPhoneVal={primaryPhoneVal}
        editingPrimaryPhone={editingPrimaryPhone}
        onPrimaryPhoneChange={(val) => {
          setPrimaryPhoneVal(val);
          setForm((prev) => ({ ...prev, phone: val }));
        }}
        onSetEditingPrimaryPhone={setEditingPrimaryPhone}
        extraNumbers={extraNumbers}
        addingPhone={addingPhone}
        newExtraPhoneVal={newExtraPhoneVal}
        onToggleAddingPhone={() => setAddingPhone((v) => !v)}
        onNewExtraPhoneChange={setNewExtraPhoneVal}
        onAddExtraPhone={handleAddExtraPhone}
        callPlacedLocal={callPlacedLocal}
        customFieldEdits={customFieldEdits}
        editingFieldKeys={editingFieldKeys}
        displayedCustomFields={displayedCustomFields}
        onCustomFieldChange={(key, val) =>
          setCustomFieldEdits((prev) => ({ ...prev, [key]: val }))
        }
        onToggleEditingField={(key, open) =>
          setEditingFieldKeys((prev) => ({ ...prev, [key]: open }))
        }
        leadHistory={leadHistory}
        expandedHistoryIds={expandedHistoryIds}
        onToggleHistoryItem={(id) =>
          setExpandedHistoryIds((prev) => ({ ...prev, [id]: !prev[id] }))
        }
        enrichedCurrentLeadForWhatsApp={enrichedCurrentLeadForWhatsApp}
        agentDisplayName={agentDisplayName}
        activeMergeTokens={activeMergeTokens}
        whatsappTemplates={whatsappTemplates}
        smsTemplates={smsTemplates}
        emailTemplates={emailTemplates}
        callFields={callFields}
        forms={forms}
        activeSmsTarget={activeSmsTarget}
        activeEmailTarget={activeEmailTarget}
        onSetActiveSmsTarget={setActiveSmsTarget}
        onSetActiveEmailTarget={setActiveEmailTarget}
        onLocalCallClick={handleLocalCallClick}
        campaignDispositions={campaignDispositions}
        secondaryDispositionOptions={secondaryDispositionOptions}
        selectedSecondaryDisposition={selectedSecondaryDisposition}
        onSecondaryDispositionChange={handleSecondaryDispositionChange}
        showFollowUpInput={showFollowUpInput}
        minFollowUpInput={minFollowUpInput}
        onQuickFollowUpOffset={applyQuickFollowUpOffset}
        matchedForms={matchedForms}
        dynamicFormValues={dynamicFormValues}
        onDynamicFormValueChange={(fieldKey, val) =>
          setDynamicFormValues((prev) => ({ ...prev, [fieldKey]: val }))
        }
        form={form}
        onDispositionChange={handleDispositionChange}
        onFollowUpChange={(picked) => {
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
        onNotesChange={(notes) => setForm((prev) => ({ ...prev, notes }))}
        validationError={validationError}
        savingCall={savingCall}
        onSaveCall={saveCall}
        onCancelWorkspace={handleCancelWorkspace}
        onNotify={onNotify}
      />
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
        <h3
          style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#0f172a" }}
        >
          📞 {isAgent ? "My Calling Desk" : "SmartCall Dialer Console"} (
          {computedQueueLeads.length} pending)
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
              Campaigns ({orderedCampaignIds.length} selected ·{" "}
              {computedQueueLeads.length} pending calls)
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
                    border: checked
                      ? "1px solid #059669"
                      : "1px solid #cbd5e1",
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
            onChange={(e) =>
              setFilter((f) => ({ ...f, customerName: e.target.value }))
            }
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
            onChange={(e) =>
              setFilter((f) => ({ ...f, phoneQuery: e.target.value }))
            }
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              fontSize: 12.5,
              minWidth: 150,
            }}
          />

          <label
            style={{
              fontSize: 12,
              color: "#334155",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <span>Created:</span>
            <input
              type="date"
              value={filter.createdDate}
              onChange={(e) =>
                setFilter((f) => ({ ...f, createdDate: e.target.value }))
              }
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
            onChange={(e) =>
              setFilter((f) => ({ ...f, callKind: e.target.value }))
            }
            style={{
              padding: "6px 8px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              fontSize: 12.5,
            }}
          >
            <option value="all">Fresh &amp; Follow-Up</option>
            <option value="fresh">Only Fresh Call</option>
            <option value="followup">Only Follow-Up Call</option>
            <option value="fresh_and_followup">Fresh + Follow-Up Queue</option>
          </select>

          <select
            value={filter.status}
            onChange={(e) =>
              setFilter((f) => ({ ...f, status: e.target.value }))
            }
            style={{
              padding: "6px 8px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              fontSize: 12.5,
            }}
          >
            <option value="all">All Statuses</option>
            <option value="new">new</option>
            <option value="contacted">contacted</option>
            <option value="follow_up">follow_up</option>
          </select>

          <label
            style={{
              fontSize: 12,
              color: "#334155",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <span>Per page:</span>
            <select
              value={effectivePageSize}
              onChange={(e) => setPageSize(sanitizePageSize(e.target.value))}
              style={{
                padding: "6px 8px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                fontSize: 12.5,
              }}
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

      <DialerQueueTable
        paginatedQueueLeads={paginatedQueueLeads}
        projectById={projectById}
        nowTick={nowTick}
        isAgent={isAgent}
        agentDisplayName={agentDisplayName}
        whatsappTemplates={whatsappTemplates}
        smsTemplates={smsTemplates}
        emailTemplates={emailTemplates}
        callFields={callFields}
        forms={forms}
        activeSmsTarget={activeSmsTarget}
        activeEmailTarget={activeEmailTarget}
        onSetActiveSmsTarget={setActiveSmsTarget}
        onSetActiveEmailTarget={setActiveEmailTarget}
        onRowDirectCall={handleRowDirectCall}
        onNotify={onNotify}
      />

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
            {Math.min(
              safeQueuePage * effectivePageSize,
              computedQueueLeads.length
            )}{" "}
            of {computedQueueLeads.length} (max {MAX_PAGE_SIZE} per page)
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
              Page <strong>{safeQueuePage}</strong> of{" "}
              <strong>{totalQueuePages}</strong>
            </span>
            <button
              type="button"
              disabled={safeQueuePage >= totalQueuePages}
              onClick={() =>
                setCurrentPage((p) => Math.min(totalQueuePages, p + 1))
              }
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                cursor:
                  safeQueuePage >= totalQueuePages ? "not-allowed" : "pointer",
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
