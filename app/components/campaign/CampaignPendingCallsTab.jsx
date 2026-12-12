"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import useCampaignStatuses from "@/lib/useCampaignStatuses";
import { isClosedStatusName, resolveLinkedStatus } from "@/lib/dispositionConfig";
import { useCallTimer } from "@/lib/useCallTimer";
import { callStatusFromDisposition } from "@/lib/callOutcome";
import ActiveCallingWorkspace from "./pending-calls/ActiveCallingWorkspace";
import PendingCallsQueueTable from "./pending-calls/PendingCallsQueueTable";
import {
  canRoleMakePendingCalls,
  dispositionNeedsFollowUp,
  extractSecondaryOptions,
  getCustomFields,
  getInteractionHistory,
  getSavedFormDataMap,
  getSecondaryDisposition,
  getUploadTypeLabel,
  isFollowUpLead,
  isFreshUnattendedLead,
  isLeadEligibleForRoleQueue,
  isManagerLikeRole,
  isPendingCallLead,
  maskPhone,
  sortOwnFirstThenUnassigned,
  toLocalDateTimeInputValue,
} from "./pending-calls/queueSelectors";
import { triggerTelephoneDialer } from "./pending-calls/templateMerge";

const PHONE_EDIT_ROLES = new Set([
  "supervisor",
  "sv",
  "team_leader",
  "team_lead",
  "tl",
]);

function sanitizePhoneInput(rawPhone) {
  return String(rawPhone || "")
    .replace(/[^\d+\s()-]/g, "")
    .trim();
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
  const { statuses: campaignStatuses } = useCampaignStatuses(
    session?.access_token || "",
    campaign?.id || ""
  );
  const roleStr = profile?.role || (isAgent ? "agent" : "");
  const normalizedRole = String(roleStr || "").trim().toLowerCase();
  const canCall = useMemo(() => canRoleMakePendingCalls(roleStr), [roleStr]);
  const isManagerRole = useMemo(() => isManagerLikeRole(roleStr), [roleStr]);

  const canEditPrimaryPhone =
    isManagerRole && !hidePhoneNumbers && PHONE_EDIT_ROLES.has(normalizedRole);

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [queueFilter, setQueueFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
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
  const callTimer = useCallTimer();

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

  const savingCallRef = useRef(false);

  useEffect(() => {
    if (!callingActive) return;
    const timer = setInterval(() => setNowTick(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [callingActive]);

  const targetProjectId = campaign?.id || "";
  const effectiveTenantId =
    selectedTenantScope || campaign?.tenant_id || profile?.tenant_id || "";
  const authToken = session?.access_token || "";

  useEffect(() => {
    if (!targetProjectId && !effectiveTenantId) return;
    let cancelled = false;
    (async () => {
      try {
        const headers = authToken
          ? { Authorization: `Bearer ${authToken}` }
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

        if (waRes?.ok && Array.isArray(waItems)) setWaTemplateList(waItems);
        if (smsRes?.ok && Array.isArray(smsItems)) setSmsTemplateList(smsItems);
        if (emailRes?.ok && Array.isArray(emailItems))
          setEmailTemplateList(emailItems);
      } catch {
        // non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [targetProjectId, effectiveTenantId, authToken]);

  const [minAllowedFollowUpInput, setMinAllowedFollowUpInput] = useState(() =>
    toLocalDateTimeInputValue(Date.now())
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setMinAllowedFollowUpInput(toLocalDateTimeInputValue(Date.now()));
    }, 30000);
    return () => clearInterval(timer);
  }, []);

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
          secondary_config: d?.secondary_config,
          linked_status: d?.linked_status || "",
        });
      }
    }
    return list;
  }, [dispositions]);

  const displayedCustomFields = useMemo(
    () => (callFields || []).filter((cf) => cf?.is_displayed !== false),
    [callFields]
  );

  const allPendingLeads = useMemo(() => {
    const sourceList = Array.isArray(pendingCallLeads)
      ? pendingCallLeads
      : campaignLeads;
    return (sourceList || []).filter((lead) => {
      if (!lead || lead.is_deleted) return false;
      if (!isPendingCallLead(lead, nowTick)) return false;
      if (isClosedStatusName(lead.status, campaignStatuses)) return false;
      return isLeadEligibleForRoleQueue(lead, roleStr, profile?.id);
    });
  }, [pendingCallLeads, campaignLeads, nowTick, roleStr, profile?.id, campaignStatuses]);

  const counts = useMemo(() => {
    let followUps = 0;
    let overdue = 0;
    let fresh = 0;
    let assignedToMe = 0;
    let unassigned = 0;
    const uid = profile?.id ? String(profile.id) : "";

    for (const l of allPendingLeads) {
      if (uid && String(l.assigned_to || "") === uid) {
        assignedToMe += 1;
      } else if (!l.assigned_to) {
        unassigned += 1;
      }

      if (isFollowUpLead(l)) {
        followUps += 1;
        if (l.follow_up_at) {
          const fuMs = new Date(l.follow_up_at).getTime();
          if (!Number.isNaN(fuMs) && fuMs <= nowTick) {
            overdue += 1;
          }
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
    const dispFilterLower = selectedDispositionFilter.toLowerCase();
    const activeCfEntries = Object.entries(customFieldFilters)
      .filter(([, v]) => String(v || "").trim() !== "")
      .map(([k, v]) => [k, String(v).trim().toLowerCase()]);

    const list = allPendingLeads.filter((lead) => {
      if (queueFilter === "follow_up" && !isFollowUpLead(lead)) return false;
      if (queueFilter === "fresh" && !isFreshUnattendedLead(lead)) return false;
      if (queueFilter === "overdue") {
        if (!lead.follow_up_at) return false;
        const fuMs = new Date(lead.follow_up_at).getTime();
        if (Number.isNaN(fuMs) || fuMs > nowTick) return false;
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
          String(lead.disposition || "").toLowerCase() !== dispFilterLower
        ) {
          return false;
        }
      }
      if (selectedUploadTypeFilter !== "all") {
        if (getUploadTypeLabel(lead) !== selectedUploadTypeFilter) return false;
      }
      if (activeCfEntries.length > 0) {
        const cf = getCustomFields(lead);
        for (const [key, filterNeedle] of activeCfEntries) {
          const rawLeadVal =
            key in lead && lead[key] !== undefined && lead[key] !== null
              ? lead[key]
              : cf[key] ?? "";
          if (!String(rawLeadVal || "").toLowerCase().includes(filterNeedle)) {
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

    const sorted = sortOwnFirstThenUnassigned(list, profile?.id || null, nowTick);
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
      callTimer.reset();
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

  // Claim unassigned leads for the calling agent; never reassign leads owned by someone else.
  const ensureUnassignedLeadClaimed = useCallback(
    async (lead) => {
      if (!lead || !profile?.id) return lead;
      if (lead.assigned_to) return lead;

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
            ...(normalizedRole === "super_admin" && selectedTenantScope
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
      normalizedRole,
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
      ensureUnassignedLeadClaimed(first);
      hydrateLeadWorkspace(first);
      return;
    }
    if (hydratedLeadId !== activeCallLead.id) {
      ensureUnassignedLeadClaimed(activeCallLead);
      hydrateLeadWorkspace(activeCallLead);
    }
  }, [
    callingActive,
    filteredPendingLeads,
    activeCallLead,
    hydratedLeadId,
    hydrateLeadWorkspace,
    ensureUnassignedLeadClaimed,
  ]);

  const selectedDispositionObj = useMemo(
    () =>
      campaignDispositions.find(
        (d) =>
          d.name.toLowerCase() ===
          String(selectedDisposition || "").toLowerCase()
      ) || null,
    [campaignDispositions, selectedDisposition]
  );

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

  // Table lists only the user's own assigned leads; unassigned leads are
  // counted for "Start Calling" and claimed one by one when called.
  const ownTableLeads = filteredPendingLeads.filter(
    (l) => l?.assigned_to && String(l.assigned_to) === String(profile?.id || "")
  );
  const queueUnassignedCount = filteredPendingLeads.filter(
    (l) => !l?.assigned_to
  ).length;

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
      const allocatedLead = await ensureUnassignedLeadClaimed(startLead);
      setCallingActive(true);
      hydrateLeadWorkspace(allocatedLead || startLead);
      return;
    }
    if (filteredPendingLeads.length === 0) {
      onNotify?.("No pending calls in the selected queue filter.");
      return;
    }
    const firstLead = await ensureUnassignedLeadClaimed(filteredPendingLeads[0]);
    setCallingActive(true);
    hydrateLeadWorkspace(firstLead || filteredPendingLeads[0]);
  }

  function handleAddSecondaryPhone(e) {
    e?.preventDefault?.();
    const trimmed = sanitizePhoneInput(newSecondaryPhoneInput);
    if (!trimmed) return;
    if (!secondaryNumbers.includes(trimmed)) {
      setSecondaryNumbers((prev) => [...prev, trimmed]);
    }
    setCallTargetPhone(trimmed);
    setNewSecondaryPhoneInput("");
    setAddingSecondaryPhone(false);
  }

  // Keeps user in the current calling window and opens local `tel:` dialer.
  async function handlePlaceCall(phoneToDial) {
    const safePhone = sanitizePhoneInput(phoneToDial);
    if (!activeCallLead || !safePhone || !canCall) return;
    await ensureUnassignedLeadClaimed(activeCallLead);
    setCallTargetPhone(safePhone);
    setCallPlacedForLead(true);
    callTimer.start();
    triggerTelephoneDialer(safePhone);
    onNotify?.(
      `Dialer ready for ${
        hidePhoneNumbers ? maskPhone(safePhone) : safePhone
      }.`
    );
  }

  function applyQuickFollowUpOffset(hoursToAdd) {
    const target = new Date(Date.now() + hoursToAdd * 3600 * 1000);
    setFollowUpDateTime(toLocalDateTimeInputValue(target));
    setValidationError("");
  }

  async function persistLeadCallUpdate(lead, mode, stopAfterSave = false) {
    if (!lead || !canCall || savingCallRef.current) return false;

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
    savingCallRef.current = true;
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

      // A status linked to the disposition / secondary wins over the old rules.
      const linkedStatus =
        mode === "save"
          ? resolveLinkedStatus(selectedDispositionObj, selectedSecondaryDisposition)
          : "";

      const nextStatus =
        mode === "skip"
          ? lead.status || "new"
          : linkedStatus
          ? linkedStatus
          : isCloseDisp
          ? "closed"
          : isFollowUpDisp
          ? "follow_up"
          : selectedDisposition
          ? "contacted"
          : "contacted";

      // Preserve existing owner; assign unassigned lead to current user on save.
      const nextAssignedTo =
        mode === "save" && !lead.assigned_to && profile?.id
          ? profile.id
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

      const safeDialedPhone = sanitizePhoneInput(
        callTargetPhone || primaryPhoneVal || lead.phone || ""
      );

      const callDurationSec = callTimer.getElapsed();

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
        duration:
          callDurationSec > 0
            ? `${callDurationSec}s`
            : existingCustom.call_duration || "—",
        phone_dialed: safeDialedPhone,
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
          ? sanitizePhoneInput(primaryPhoneVal) || lead.phone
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

      // Record the call (duration + connected / not connected from the
      // disposition) so reports and history count it. Never blocks saving.
      if (mode === "save" && session?.access_token) {
        try {
          await safeJsonFetch("/api/calls", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              ...(normalizedRole === "super_admin" && selectedTenantScope
                ? { tenant_id: selectedTenantScope }
                : {}),
              project_id: lead.project_id || campaign?.id || null,
              lead_id: lead.id,
              phone: safeDialedPhone || lead.phone,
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
            ...(normalizedRole === "super_admin" && selectedTenantScope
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
          const nextLead = await ensureUnassignedLeadClaimed(nextCandidate);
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
          const nextLead = await ensureUnassignedLeadClaimed(nextCandidate);
          hydrateLeadWorkspace(nextLead || nextCandidate);
        } else {
          onNotify?.("Only 1 lead in the filtered queue.");
        }
      }

      await onReloadAll?.();
      return true;
    } finally {
      savingCallRef.current = false;
      setSavingCall(false);
    }
  }

  if (callingActive && activeCallLead) {
    return (
      <ActiveCallingWorkspace
        activeCallLead={activeCallLead}
        currentIndex={filteredPendingLeads.findIndex(
          (l) => l.id === activeCallLead.id
        )}
        totalFilteredCount={filteredPendingLeads.length}
        counts={counts}
        isManagerRole={isManagerRole}
        canEditPrimaryPhone={canEditPrimaryPhone}
        hidePhoneNumbers={hidePhoneNumbers}
        displayedCustomFields={displayedCustomFields}
        campaignDispositions={campaignDispositions}
        matchedForms={matchedForms}
        campaignName={campaign?.name || ""}
        queueMergeTokens={queueMergeTokens}
        waTemplateList={waTemplateList}
        smsTemplateList={smsTemplateList}
        emailTemplateList={emailTemplateList}
        queueComposerState={queueComposerState}
        setQueueComposerState={setQueueComposerState}
        prospectDetailsOpen={prospectDetailsOpen}
        setProspectDetailsOpen={setProspectDetailsOpen}
        leadNameVal={leadNameVal}
        setLeadNameVal={setLeadNameVal}
        editingName={editingName}
        setEditingName={setEditingName}
        primaryPhoneVal={primaryPhoneVal}
        setPrimaryPhoneVal={setPrimaryPhoneVal}
        editingPrimaryPhone={editingPrimaryPhone}
        setEditingPrimaryPhone={setEditingPrimaryPhone}
        secondaryNumbers={secondaryNumbers}
        addingSecondaryPhone={addingSecondaryPhone}
        setAddingSecondaryPhone={setAddingSecondaryPhone}
        newSecondaryPhoneInput={newSecondaryPhoneInput}
        setNewSecondaryPhoneInput={setNewSecondaryPhoneInput}
        callTargetPhone={callTargetPhone}
        callPlacedForLead={callPlacedForLead}
        liveSeconds={callTimer.seconds}
        customFieldEdits={customFieldEdits}
        setCustomFieldEdits={setCustomFieldEdits}
        editingFieldKeys={editingFieldKeys}
        setEditingFieldKeys={setEditingFieldKeys}
        expandedHistoryIds={expandedHistoryIds}
        setExpandedHistoryIds={setExpandedHistoryIds}
        selectedDisposition={selectedDisposition}
        setSelectedDisposition={setSelectedDisposition}
        selectedSecondaryDisposition={selectedSecondaryDisposition}
        setSelectedSecondaryDisposition={setSelectedSecondaryDisposition}
        showFollowUpField={showFollowUpField}
        followUpDateTime={followUpDateTime}
        setFollowUpDateTime={setFollowUpDateTime}
        minAllowedFollowUpInput={minAllowedFollowUpInput}
        toLocalDateTimeInputValue={toLocalDateTimeInputValue}
        dispositionNeedsFollowUp={dispositionNeedsFollowUp}
        remark={remark}
        setRemark={setRemark}
        dynamicFormValues={dynamicFormValues}
        setDynamicFormValues={setDynamicFormValues}
        validationError={validationError}
        setValidationError={setValidationError}
        savingCall={savingCall}
        onExitCallingSession={exitCallingSession}
        onPlaceCall={handlePlaceCall}
        onAddSecondaryPhone={handleAddSecondaryPhone}
        onApplyQuickFollowUpOffset={applyQuickFollowUpOffset}
        onSaveOrSkip={persistLeadCallUpdate}
        onNotify={onNotify}
      />
    );
  }

  return (
    <PendingCallsQueueTable
      campaignName={campaign?.name || ""}
      counts={counts}
      isManagerRole={isManagerRole}
      filteredPendingLeads={filteredPendingLeads}
      tableLeads={ownTableLeads}
      queueTotalCount={filteredPendingLeads.length}
      queueUnassignedCount={queueUnassignedCount}
      queueFilter={queueFilter}
      setQueueFilter={setQueueFilter}
      selectedDispositionFilter={selectedDispositionFilter}
      setSelectedDispositionFilter={setSelectedDispositionFilter}
      selectedUploadTypeFilter={selectedUploadTypeFilter}
      setSelectedUploadTypeFilter={setSelectedUploadTypeFilter}
      campaignDispositions={campaignDispositions}
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      displayedCustomFields={displayedCustomFields}
      customFieldFilters={customFieldFilters}
      setCustomFieldFilters={setCustomFieldFilters}
      hidePhoneNumbers={hidePhoneNumbers}
      nowTick={nowTick}
      userById={userById}
      onStartCallingQueue={handleStartCallingQueue}
    />
  );
}
