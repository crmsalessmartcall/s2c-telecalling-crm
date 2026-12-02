"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { exportLeadsWithFormDataToCsv } from "@/lib/leadSampleHelpers";
import {
  canRoleBeAllocatedLeads,
  canRoleMakeCalls,
  canRoleTransferLeads,
  isTenantAdminRole,
} from "@/lib/hierarchy";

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
        comment: lead.notes || getLeadFieldValue(lead, "remark") || "—",
        duration: lead.call_duration || cf.call_duration || "—",
        details: cf.call_details || "",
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

function toStartOfDayMs(dateStr) {
  if (!dateStr) return null;
  const d = new Date(`${dateStr}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

function toEndOfDayMs(dateStr) {
  if (!dateStr) return null;
  const d = new Date(`${dateStr}T23:59:59.999`);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

function getStatusBadgeStyle(status) {
  const normalized = String(status || "new").toLowerCase();
  if (normalized === "converted") {
    return { background: "#dcfce7", color: "#166534", border: "1px solid #bbf7d0" };
  }
  if (normalized === "follow_up") {
    return { background: "#fef3c7", color: "#92400e", border: "1px solid #fde68a" };
  }
  if (normalized === "contacted") {
    return { background: "#dbeafe", color: "#1e40af", border: "1px solid #bfdbfe" };
  }
  if (normalized === "closed") {
    return { background: "#f1f5f9", color: "#475569", border: "1px solid #cbd5e1" };
  }
  return { background: "#ecfdf5", color: "#047857", border: "1px solid #a7f3d0" };
}

function downloadFilteredCsv(rows, callFields = []) {
  exportLeadsWithFormDataToCsv(
    rows || [],
    `prospects-export-${new Date().toISOString().slice(0, 10)}.csv`,
    callFields
  );
}

const filterInputStyle = {
  width: "100%",
  marginTop: 5,
  padding: "7px 10px",
  borderRadius: 7,
  border: "1px solid #cbd5e1",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12.5,
  boxSizing: "border-box",
};

const readOnlyInfoStyle = {
  width: "100%",
  marginTop: 5,
  padding: "7px 10px",
  borderRadius: 7,
  border: "1px solid #e2e8f0",
  background: "#f8fafc",
  color: "#334155",
  fontSize: 12.5,
  boxSizing: "border-box",
};

const filterGroupHeaderStyle = {
  width: "100%",
  padding: "10px 14px",
  background: "#f8fafc",
  border: "none",
  borderBottom: "1px solid #f1f5f9",
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  fontWeight: 700,
  fontSize: 12.5,
  color: "#0f172a",
  cursor: "pointer",
};

const stickyThStyle = {
  position: "sticky",
  top: 0,
  zIndex: 2,
  background: "#f8fafc",
  color: "#0f172a",
  fontWeight: 700,
  fontSize: 12,
  letterSpacing: "0.01em",
};

export default function ProspectBrowseSection({
  session,
  profile,
  selectedTenantScope,
  activeProjects = [],
  teamUsers = [],
  eligibleAssignees = null,
  leads = [],
  dispositions = [],
  forms = [],
  callFields = [],
  initialCallLead = null,
  onClearInitialCallLead,
  onReload,
  onNotify,
  onDialLead,
  onStartProspectCall,
  onPatchLeads,
  onDeleteLeads,
  onBulkAssign,
  onBulkUpdateDisposition,
  onBulkDelete,
  onDownloadCsv,
}) {
  const isAgent = profile?.role === "agent";
  const isTenantAdmin = isTenantAdminRole(profile?.role);
  const canCall = useMemo(() => canRoleMakeCalls(profile?.role), [profile?.role]);
  const canTransfer = useMemo(
    () => isTenantAdmin || canRoleTransferLeads(profile?.role),
    [isTenantAdmin, profile?.role]
  );

  const canEditPrimaryPhoneBase =
    !isAgent &&
    !isTenantAdmin &&
    ["admin", "super_admin", "manager"].includes(
      String(profile?.role || "").toLowerCase()
    );

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState({
    basic: true,
    dates: true,
    callState: true,
    otherData: true,
  });

  // Collapsed by default to keep large field sets fast and compact on initial render
  const [prospectDetailsOpen, setProspectDetailsOpen] = useState(false);

  const emptyFilters = useMemo(
    () => ({
      search: "",
      contact: "",
      source: "",
      project_id: "",
      assignee: "all",
      status: "all",
      disposition: "all",
      secondaryDisposition: "all",
      dueDate: "",
      createdFrom: "",
      createdTo: "",
      lastCalledFrom: "",
      lastCalledTo: "",
      onlyFreshCalls: false,
      onlyFollowUps: false,
      otherKey: "",
      otherValue: "",
    }),
    []
  );

  const [draftFilters, setDraftFilters] = useState(emptyFilters);
  const [appliedFilters, setAppliedFilters] = useState(emptyFilters);

  const [pageSize, setPageSize] = useState(10);
  const [showAllRows, setShowAllRows] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState([]);

  const [bulkAction, setBulkAction] = useState(
    canTransfer ? "assign" : "disposition"
  );
  const [bulkAssigneeId, setBulkAssigneeId] = useState("");
  const [bulkDisposition, setBulkDisposition] = useState("");
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  const [editingLead, setEditingLead] = useState(null);
  const [editForm, setEditForm] = useState({
    name: "",
    phone: "",
    email: "",
    source: "",
    status: "new",
    disposition: "",
    secondary_disposition: "",
    follow_up_at: "",
    amount: "",
    remark: "",
    serial_number: "",
    customFields: {},
  });
  const [editValidationError, setEditValidationError] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Direct single-lead calling workspace inside Prospect Browse (only for calling roles)
  const [callingLeadId, setCallingLeadId] = useState(null);
  const [leadNameVal, setLeadNameVal] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [primaryPhoneVal, setPrimaryPhoneVal] = useState("");
  const [editingPrimaryPhone, setEditingPrimaryPhone] = useState(false);
  const [secondaryNumbers, setSecondaryNumbers] = useState([]);
  const [addingSecondaryPhone, setAddingSecondaryPhone] = useState(false);
  const [newSecondaryPhoneInput, setNewSecondaryPhoneInput] = useState("");
  const [callTargetPhone, setCallTargetPhone] = useState("");
  const [callPlacedForLead, setCallPlacedForLead] = useState(false);
  const [customFieldEdits, setCustomFieldEdits] = useState({});
  const [editingFieldKeys, setEditingFieldKeys] = useState({});
  const [expandedHistoryIds, setExpandedHistoryIds] = useState({});
  const [selectedDisposition, setSelectedDisposition] = useState("");
  const [selectedSecondaryDisposition, setSelectedSecondaryDisposition] = useState("");
  const [followUpDateTime, setFollowUpDateTime] = useState("");
  const [remark, setRemark] = useState("");
  const [dynamicFormValues, setDynamicFormValues] = useState({});
  const [callValidationError, setCallValidationError] = useState("");
  const [savingCall, setSavingCall] = useState(false);

  const hydratedCallLeadKeyRef = useRef("");

  useEffect(() => {
    if (!canTransfer && bulkAction === "assign") {
      setBulkAction("disposition");
    }
  }, [canTransfer, bulkAction]);

  useEffect(() => {
    if (!canCall && callingLeadId) {
      setCallingLeadId(null);
    }
  }, [canCall, callingLeadId]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!initialCallLead?.id) return;
    onClearInitialCallLead?.();
    if (!canCall) return;
    hydratedCallLeadKeyRef.current = "";
    setEditingLead(null);
    setCallingLeadId(initialCallLead.id);
    if (typeof onStartProspectCall === "function") {
      onStartProspectCall(initialCallLead);
    }
  }, [initialCallLead, onClearInitialCallLead, onStartProspectCall, canCall]);

  const minAllowedFollowUpInput = useMemo(
    () => toLocalDateTimeInputValue(nowTick),
    [nowTick]
  );

  const campaignDispositions = useMemo(() => {
    const list = [];
    const seen = new Set();
    for (const d of dispositions || []) {
      const name = typeof d === "string" ? d.trim() : String(d?.name || "").trim();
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

  const allSecondaryDispositionChoices = useMemo(() => {
    const set = new Set();
    for (const d of campaignDispositions) {
      for (const opt of d.secondary_options || []) {
        set.add(opt);
      }
    }
    for (const l of leads || []) {
      const sec = getSecondaryDisposition(l);
      if (sec) set.add(String(sec).trim());
    }
    return Array.from(set);
  }, [campaignDispositions, leads]);

  const displayedCustomFields = useMemo(() => {
    return (callFields || []).filter((cf) => cf?.is_displayed !== false);
  }, [callFields]);

  const activeCallingLead = useMemo(() => {
    if (!callingLeadId || !canCall) return null;
    const found = (leads || []).find((l) => l.id === callingLeadId) || null;
    if (found) return found;
    if (initialCallLead?.id === callingLeadId) return initialCallLead;
    return null;
  }, [leads, callingLeadId, initialCallLead, canCall]);

  useEffect(() => {
    const leadId = activeCallingLead?.id || "";
    const campId = activeCallingLead?.project_id || activeCallingLead?.campaign_id || "";
    if (!leadId) {
      hydratedCallLeadKeyRef.current = "";
      return;
    }
    const sessionKey = `${leadId}:${campId}`;
    if (hydratedCallLeadKeyRef.current === sessionKey) {
      return;
    }
    hydratedCallLeadKeyRef.current = sessionKey;

    const cf = getCustomFields(activeCallingLead);
    const savedFormData = getSavedFormDataMap(activeCallingLead);

    const nextEdits = {};
    for (const item of displayedCustomFields) {
      const key = item.field_key;
      if (key) {
        nextEdits[key] = getLeadFieldValue(activeCallingLead, key);
      }
    }
    const existingSecondary = Array.isArray(activeCallingLead.secondary_phones)
      ? activeCallingLead.secondary_phones
      : Array.isArray(cf.secondary_phones)
      ? cf.secondary_phones
      : [];

    setProspectDetailsOpen(false);
    setLeadNameVal(activeCallingLead.name || "");
    setEditingName(false);
    setPrimaryPhoneVal(activeCallingLead.phone || "");
    setEditingPrimaryPhone(false);
    setSecondaryNumbers(existingSecondary);
    setAddingSecondaryPhone(false);
    setNewSecondaryPhoneInput("");
    setCallTargetPhone(activeCallingLead.phone || "");
    setCallPlacedForLead(false);
    setCustomFieldEdits(nextEdits);
    setEditingFieldKeys({});
    setExpandedHistoryIds({});

    const matchedDispObj =
      campaignDispositions.find(
        (d) =>
          d.name.toLowerCase() ===
          String(activeCallingLead.disposition || "").toLowerCase()
      ) || null;
    const initialDisp = matchedDispObj ? matchedDispObj.name : "";
    setSelectedDisposition(initialDisp);

    const savedSec = String(getSecondaryDisposition(activeCallingLead) || "");
    const availableSec = extractSecondaryOptions(matchedDispObj);
    setSelectedSecondaryDisposition(
      availableSec.includes(savedSec) ? savedSec : availableSec[0] || ""
    );

    const needsFu = dispositionNeedsFollowUp(matchedDispObj, initialDisp);
    const existingFuInput = activeCallingLead.follow_up_at
      ? toLocalDateTimeInputValue(activeCallingLead.follow_up_at)
      : "";
    const nowInput = toLocalDateTimeInputValue(Date.now());
    if (needsFu) {
      setFollowUpDateTime(
        existingFuInput && existingFuInput >= nowInput ? existingFuInput : nowInput
      );
    } else {
      setFollowUpDateTime(existingFuInput || "");
    }

    setRemark(
      String(
        getLeadFieldValue(activeCallingLead, "remark") ||
          activeCallingLead.notes ||
          ""
      )
    );
    setDynamicFormValues(savedFormData);
    setCallValidationError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCallingLead?.id, activeCallingLead?.project_id, activeCallingLead?.campaign_id]);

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
    return dispositionNeedsFollowUp(selectedDispositionObj, selectedDisposition);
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

  const editSecondaryOptions = useMemo(() => {
    const matched = campaignDispositions.find(
      (d) =>
        d.name.toLowerCase() === String(editForm.disposition || "").toLowerCase()
    );
    return extractSecondaryOptions(matched);
  }, [campaignDispositions, editForm.disposition]);

  const projectById = useMemo(() => {
    const map = {};
    for (const p of activeProjects || []) {
      map[p.id] = p;
    }
    return map;
  }, [activeProjects]);

  const userById = useMemo(() => {
    const map = {};
    for (const u of teamUsers || []) {
      map[u.id] = u;
    }
    return map;
  }, [teamUsers]);

  // Never allocate leads to tenant_admin
  const allocationUsers = useMemo(() => {
    const sourceList = Array.isArray(eligibleAssignees)
      ? eligibleAssignees
      : teamUsers || [];
    return sourceList.filter(
      (u) => !isTenantAdminRole(u?.role) && canRoleBeAllocatedLeads(u?.role)
    );
  }, [eligibleAssignees, teamUsers]);

  const otherFieldOptions = useMemo(() => {
    const base = [
      { key: "serial_number", label: "Serial Number (serial_number)" },
      { key: "amount", label: "Amount (amount)" },
      { key: "remark", label: "Remark (remark)" },
      { key: "city", label: "City (city)" },
    ];
    const seen = new Set(base.map((b) => b.key));
    for (const cf of callFields || []) {
      if (cf?.field_key && !seen.has(cf.field_key)) {
        seen.add(cf.field_key);
        base.push({
          key: cf.field_key,
          label: `${cf.label || cf.field_key} (${cf.field_key})`,
        });
      }
    }
    return base;
  }, [callFields]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (appliedFilters.search.trim()) count += 1;
    if (appliedFilters.contact.trim()) count += 1;
    if (appliedFilters.source.trim()) count += 1;
    if (appliedFilters.project_id) count += 1;
    if (appliedFilters.assignee !== "all") count += 1;
    if (appliedFilters.status !== "all") count += 1;
    if (appliedFilters.disposition !== "all") count += 1;
    if (appliedFilters.secondaryDisposition !== "all") count += 1;
    if (appliedFilters.dueDate) count += 1;
    if (appliedFilters.createdFrom || appliedFilters.createdTo) count += 1;
    if (appliedFilters.lastCalledFrom || appliedFilters.lastCalledTo) count += 1;
    if (appliedFilters.onlyFreshCalls) count += 1;
    if (appliedFilters.onlyFollowUps) count += 1;
    if (appliedFilters.otherKey && appliedFilters.otherValue.trim()) count += 1;
    return count;
  }, [appliedFilters]);

  const filteredLeads = useMemo(() => {
    return (leads || []).filter((lead) => {
      if (isAgent && profile?.id && lead.assigned_to !== profile.id) {
        return false;
      }

      if (lead.is_deleted) return false;

      if (appliedFilters.project_id && lead.project_id !== appliedFilters.project_id) {
        return false;
      }

      if (appliedFilters.search.trim()) {
        const q = appliedFilters.search.trim().toLowerCase();
        const nameMatch = String(lead.name || "").toLowerCase().includes(q);
        const phoneMatch = String(lead.phone || "").toLowerCase().includes(q);
        const emailMatch = String(lead.email || "").toLowerCase().includes(q);
        const serialMatch = String(getLeadFieldValue(lead, "serial_number"))
          .toLowerCase()
          .includes(q);
        if (!nameMatch && !phoneMatch && !emailMatch && !serialMatch) return false;
      }

      if (appliedFilters.contact.trim()) {
        const c = appliedFilters.contact.trim().toLowerCase();
        const hit =
          String(lead.phone || "").toLowerCase().includes(c) ||
          String(lead.email || "").toLowerCase().includes(c);
        if (!hit) return false;
      }

      if (appliedFilters.source.trim()) {
        const s = appliedFilters.source.trim().toLowerCase();
        if (!String(lead.source || "").toLowerCase().includes(s)) return false;
      }

      if (appliedFilters.assignee !== "all") {
        if (appliedFilters.assignee === "__unassigned__" && lead.assigned_to) return false;
        if (
          appliedFilters.assignee !== "__unassigned__" &&
          lead.assigned_to !== appliedFilters.assignee
        ) {
          return false;
        }
      }

      const st = String(lead.status || "new").toLowerCase();
      if (appliedFilters.status !== "all" && (lead.status || "new") !== appliedFilters.status) {
        return false;
      }

      if (appliedFilters.disposition !== "all") {
        if (appliedFilters.disposition === "__none__" && lead.disposition) return false;
        if (
          appliedFilters.disposition !== "__none__" &&
          (lead.disposition || "") !== appliedFilters.disposition
        ) {
          return false;
        }
      }

      const secDispVal = String(getSecondaryDisposition(lead) || "");
      if (appliedFilters.secondaryDisposition !== "all") {
        if (appliedFilters.secondaryDisposition === "__none__" && secDispVal) return false;
        if (
          appliedFilters.secondaryDisposition !== "__none__" &&
          secDispVal !== appliedFilters.secondaryDisposition
        ) {
          return false;
        }
      }

      if (appliedFilters.dueDate) {
        if (!lead.follow_up_at) return false;
        const fuDate = new Date(lead.follow_up_at).toISOString().slice(0, 10);
        if (fuDate !== appliedFilters.dueDate) return false;
      }

      const createdStart = toStartOfDayMs(appliedFilters.createdFrom);
      const createdEnd = toEndOfDayMs(appliedFilters.createdTo);
      if (createdStart !== null || createdEnd !== null) {
        const cMs = lead.created_at ? new Date(lead.created_at).getTime() : NaN;
        if (Number.isNaN(cMs)) return false;
        if (createdStart !== null && cMs < createdStart) return false;
        if (createdEnd !== null && cMs > createdEnd) return false;
      }

      const calledStart = toStartOfDayMs(appliedFilters.lastCalledFrom);
      const calledEnd = toEndOfDayMs(appliedFilters.lastCalledTo);
      if (calledStart !== null || calledEnd !== null) {
        const lcMs = lead.last_called_at ? new Date(lead.last_called_at).getTime() : NaN;
        if (Number.isNaN(lcMs)) return false;
        if (calledStart !== null && lcMs < calledStart) return false;
        if (calledEnd !== null && lcMs > calledEnd) return false;
      }

      const hasFollowUp = Boolean(lead.follow_up_at);
      const wasCalled = Boolean(lead.last_called_at) || st !== "new";
      if (appliedFilters.onlyFreshCalls && (hasFollowUp || wasCalled)) return false;
      if (appliedFilters.onlyFollowUps && !hasFollowUp && st !== "follow_up") return false;

      if (appliedFilters.otherKey && appliedFilters.otherValue.trim()) {
        const needle = appliedFilters.otherValue.trim().toLowerCase();
        const val = getLeadFieldValue(lead, appliedFilters.otherKey);
        if (!String(val).toLowerCase().includes(needle)) return false;
      }

      return true;
    });
  }, [leads, appliedFilters, isAgent, profile?.id]);

  const effectiveLimit = showAllRows
    ? Math.max(1, filteredLeads.length)
    : Number(pageSize) || 10;
  const totalPages = Math.max(1, Math.ceil(filteredLeads.length / effectiveLimit));

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const visibleLeads = useMemo(() => {
    if (showAllRows) return filteredLeads;
    const start = (currentPage - 1) * effectiveLimit;
    return filteredLeads.slice(start, start + effectiveLimit);
  }, [filteredLeads, showAllRows, currentPage, effectiveLimit]);

  const visibleIdSet = useMemo(() => new Set(visibleLeads.map((l) => l.id)), [visibleLeads]);
  const allVisibleSelected =
    visibleLeads.length > 0 && visibleLeads.every((l) => selectedIds.includes(l.id));

  const hasSelection = selectedIds.length > 0;
  const isDeleteBulk = bulkAction === "delete";

  function applyQuickFollowUpOffset(hoursToAdd) {
    const target = new Date(Date.now() + hoursToAdd * 3600 * 1000);
    setFollowUpDateTime(toLocalDateTimeInputValue(target));
    setCallValidationError("");
  }

  function openEditView(lead) {
    if (!lead) return;
    const cf = getCustomFields(lead);
    const mappedCustom = {};
    for (const item of callFields || []) {
      if (item?.field_key) {
        mappedCustom[item.field_key] = getLeadFieldValue(lead, item.field_key);
      }
    }
    hydratedCallLeadKeyRef.current = "";
    setCallingLeadId(null);
    setEditValidationError("");
    setEditingLead(lead);
    setEditForm({
      name: lead.name || "",
      phone: lead.phone || "",
      email: lead.email || "",
      source: lead.source || "",
      status: lead.status || "new",
      disposition: lead.disposition || "",
      secondary_disposition: String(getSecondaryDisposition(lead) || ""),
      follow_up_at: lead.follow_up_at
        ? toLocalDateTimeInputValue(lead.follow_up_at)
        : "",
      amount: String(getLeadFieldValue(lead, "amount") || ""),
      remark: String(getLeadFieldValue(lead, "remark") || lead.notes || ""),
      serial_number: String(getLeadFieldValue(lead, "serial_number") || ""),
      customFields: { ...cf, ...mappedCustom },
    });
  }

  async function handleSaveEditedLead(e) {
    e.preventDefault();
    if (!editingLead?.id) return;

    const editingHidePhone = Boolean(
      projectById[editingLead.project_id || editingLead.campaign_id]?.hide_phone_numbers
    );

    const trimmedFollowUp = String(editForm.follow_up_at || "").trim();
    let nextFollowUpIso = null;
    if (trimmedFollowUp) {
      const selectedMs = new Date(trimmedFollowUp).getTime();
      const earliestMs = new Date(toLocalDateTimeInputValue(Date.now())).getTime();
      if (Number.isNaN(selectedMs) || selectedMs < earliestMs) {
        setEditValidationError(
          "Backdated follow-ups are not allowed. Choose current time or a future time, or clear the field."
        );
        return;
      }
      nextFollowUpIso = new Date(selectedMs).toISOString();
    }

    setEditValidationError("");
    setSavingEdit(true);
    try {
      const cleanSecDisp = String(editForm.secondary_disposition || "").trim();
      const mergedCustom = {
        ...getCustomFields(editingLead),
        ...editForm.customFields,
        secondary_disposition: cleanSecDisp,
        sub_disposition: cleanSecDisp,
        ...(editForm.amount !== "" ? { amount: editForm.amount } : {}),
        ...(editForm.remark !== "" ? { remark: editForm.remark } : {}),
        ...(editForm.serial_number !== "" ? { serial_number: editForm.serial_number } : {}),
      };

      const nextStatus = nextFollowUpIso
        ? "follow_up"
        : editForm.status === "follow_up"
        ? "contacted"
        : editForm.status || "new";

      const patchPayload = {
        name: editForm.name.trim() || editingLead.name,
        phone: editingHidePhone
          ? editingLead.phone
          : editForm.phone.trim() || editingLead.phone,
        email: editForm.email.trim() || null,
        source: editForm.source.trim() || null,
        status: nextStatus,
        disposition: editForm.disposition || null,
        secondary_disposition: cleanSecDisp || null,
        sub_disposition: cleanSecDisp || null,
        follow_up_at: nextFollowUpIso,
        notes: editForm.remark.trim() || null,
        amount: editForm.amount,
        remark: editForm.remark,
        serial_number: editForm.serial_number,
        custom_fields: mergedCustom,
      };

      if (session?.access_token) {
        await safeJsonFetch("/api/leads", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: editingLead.id,
            lead_ids: [editingLead.id],
            ...patchPayload,
            ...(profile?.role === "super_admin" && selectedTenantScope
              ? { tenant_id: selectedTenantScope }
              : {}),
          }),
        });
      }

      onPatchLeads?.([editingLead.id], patchPayload);
      onNotify?.(
        `Updated details for ${
          patchPayload.name || (editingHidePhone ? maskPhone(patchPayload.phone) : patchPayload.phone)
        }.`
      );
      setEditingLead(null);
      await onReload?.();
    } finally {
      setSavingEdit(false);
    }
  }

  function handleCallRowClick(lead) {
    if (!lead || !canCall) return;
    hydratedCallLeadKeyRef.current = "";
    setEditingLead(null);
    setCallingLeadId(lead.id);
    if (typeof onStartProspectCall === "function") {
      onStartProspectCall(lead);
    }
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

  function handlePlaceCall(phoneToDial) {
    if (!activeCallingLead || !phoneToDial || !canCall) return;
    setCallTargetPhone(phoneToDial);
    setCallPlacedForLead(true);
    onDialLead?.({ ...activeCallingLead, phone: phoneToDial });
  }

  async function handleSaveSingleLeadCall() {
    if (!activeCallingLead || !canCall) return;

    const activeCallingHidePhone = Boolean(
      projectById[activeCallingLead.project_id || activeCallingLead.campaign_id]
        ?.hide_phone_numbers
    );
    const canEditThisLeadPrimaryPhone =
      canEditPrimaryPhoneBase && !activeCallingHidePhone;

    if (showFollowUpField && !followUpDateTime) {
      setCallValidationError(
        `Disposition "${selectedDisposition}" requires a follow-up date and time.`
      );
      return;
    }

    if (showFollowUpField && followUpDateTime) {
      const selectedFuMs = new Date(followUpDateTime).getTime();
      const earliestAllowedMs = new Date(toLocalDateTimeInputValue(Date.now())).getTime();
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

      const nextStatus = isCloseDisp
        ? "closed"
        : isFollowUpDisp
        ? "follow_up"
        : selectedDisposition
        ? "contacted"
        : activeCallingLead.status || "contacted";

      const existingCustom = getCustomFields(activeCallingLead);
      const existingHistory = getInteractionHistory(activeCallingLead);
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

      const newEntry = {
        id: `call-${Date.now()}`,
        timestamp: new Date().toISOString(),
        disposition: selectedDisposition || activeCallingLead.disposition || "—",
        secondary_disposition: selectedSecondaryDisposition || "",
        sub_disposition: selectedSecondaryDisposition || "",
        comment: remark.trim() || "—",
        duration: existingCustom.call_duration || "—",
        phone_dialed: callTargetPhone || primaryPhoneVal || activeCallingLead.phone || "",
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
        name: leadNameVal.trim() || activeCallingLead.name,
        phone: canEditThisLeadPrimaryPhone
          ? primaryPhoneVal.trim() || activeCallingLead.phone
          : activeCallingLead.phone,
        status: nextStatus,
        disposition: selectedDisposition || activeCallingLead.disposition || null,
        secondary_disposition: selectedSecondaryDisposition || null,
        sub_disposition: selectedSecondaryDisposition || null,
        follow_up_at: effectiveFollowUpIso,
        last_called_at: new Date().toISOString(),
        notes: remark.trim() || activeCallingLead.notes || null,
        ...(mergedCustom.amount !== undefined ? { amount: mergedCustom.amount } : {}),
        ...(mergedCustom.serial_number !== undefined
          ? { serial_number: mergedCustom.serial_number }
          : {}),
        custom_fields: mergedCustom,
      };

      if (session?.access_token) {
        await safeJsonFetch("/api/leads", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: activeCallingLead.id,
            lead_ids: [activeCallingLead.id],
            ...patchPayload,
            ...(profile?.role === "super_admin" && selectedTenantScope
              ? { tenant_id: selectedTenantScope }
              : {}),
          }),
        });
      }

      hydratedCallLeadKeyRef.current = "";
      onPatchLeads?.([activeCallingLead.id], patchPayload);
      onNotify?.(
        `Saved call details for ${
          patchPayload.name ||
          (activeCallingHidePhone ? maskPhone(patchPayload.phone) : patchPayload.phone)
        }.`
      );
      setCallingLeadId(null);
      await onReload?.();
    } finally {
      setSavingCall(false);
    }
  }

  function toggleGroup(groupKey) {
    setOpenGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  }

  function handleApplyFilters(e) {
    e?.preventDefault?.();
    setAppliedFilters({ ...draftFilters });
    setCurrentPage(1);
    setSelectedIds([]);
    onNotify?.("Applied prospect filters.");
  }

  function handleClearFilters() {
    setDraftFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
    setCurrentPage(1);
    setSelectedIds([]);
    onNotify?.("Cleared prospect filters.");
  }

  function toggleSelectAllVisible() {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIdSet.has(id)));
    } else {
      setSelectedIds((prev) =>
        Array.from(new Set([...prev, ...visibleLeads.map((l) => l.id)]))
      );
    }
  }

  function toggleSelectRow(id) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function runBulkPatchApi(patchBody) {
    if (!session?.access_token) {
      return { ok: false, error: "Missing session token." };
    }
    return safeJsonFetch("/api/leads", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        lead_ids: selectedIds,
        ...patchBody,
        ...(profile?.role === "super_admin" && selectedTenantScope
          ? { tenant_id: selectedTenantScope }
          : {}),
      }),
    });
  }

  async function runBulkDeleteApi(idsToDelete) {
    if (!session?.access_token) {
      return { ok: false, error: "Missing session token." };
    }
    const res = await safeJsonFetch("/api/leads", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        lead_ids: idsToDelete,
        ...(profile?.role === "super_admin" && selectedTenantScope
          ? { tenant_id: selectedTenantScope }
          : {}),
      }),
    });
    if (res.ok) return res;

    for (const id of idsToDelete) {
      const params = new URLSearchParams({ id });
      if (profile?.role === "super_admin" && selectedTenantScope) {
        params.set("tenant_id", selectedTenantScope);
      }
      await safeJsonFetch(`/api/leads?${params.toString()}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
    }
    return { ok: true };
  }

  async function handleExecuteBulkAction(e) {
    e.preventDefault();
    if (selectedIds.length === 0) {
      onNotify?.("Select at least one prospect checkbox first.");
      return;
    }

    setBulkSubmitting(true);
    try {
      if (bulkAction === "assign") {
        if (!canTransfer) {
          onNotify?.("You are not authorized to transfer or assign leads.");
          return;
        }
        const chosenUser = bulkAssigneeId ? userById[bulkAssigneeId] : null;
        if (chosenUser && !canRoleBeAllocatedLeads(chosenUser.role)) {
          onNotify?.("Leads cannot be allocated to Tenant Admin.");
          return;
        }
        if (onBulkAssign) {
          await onBulkAssign(selectedIds, bulkAssigneeId || null);
        } else {
          const res = await runBulkPatchApi({
            assigned_to: bulkAssigneeId || null,
          });
          if (!res.ok) {
            onNotify?.(res.data?.error || "Failed to assign selected prospects.");
            return;
          }
          onPatchLeads?.(selectedIds, { assigned_to: bulkAssigneeId || null });
        }
        onNotify?.(`Updated assignment for ${selectedIds.length} prospect(s).`);
      } else if (bulkAction === "disposition") {
        if (!bulkDisposition) {
          onNotify?.("Choose a disposition before applying.");
          return;
        }
        if (onBulkUpdateDisposition) {
          await onBulkUpdateDisposition(selectedIds, bulkDisposition);
        } else {
          const res = await runBulkPatchApi({
            disposition: bulkDisposition,
            status:
              String(bulkDisposition).trim().toLowerCase() === "close"
                ? "closed"
                : "contacted",
          });
          if (!res.ok) {
            onNotify?.(res.data?.error || "Failed to update disposition.");
            return;
          }
          onPatchLeads?.(selectedIds, {
            disposition: bulkDisposition,
            status:
              String(bulkDisposition).trim().toLowerCase() === "close"
                ? "closed"
                : "contacted",
          });
        }
        onNotify?.(
          `Updated disposition to "${bulkDisposition}" for ${selectedIds.length} prospect(s).`
        );
      } else if (bulkAction === "delete") {
        const confirmed =
          typeof window === "undefined"
            ? true
            : window.confirm(
                `Permanently delete ${selectedIds.length} selected prospect(s)? This cannot be undone.`
              );
        if (!confirmed) return;

        if (onBulkDelete) {
          await onBulkDelete(selectedIds);
        } else {
          const res = await runBulkDeleteApi(selectedIds);
          if (!res.ok) {
            onNotify?.(res.data?.error || "Failed to delete selected prospects.");
            return;
          }
          onDeleteLeads?.(selectedIds);
        }
        onNotify?.(`Deleted ${selectedIds.length} prospect(s) permanently.`);
      }

      setSelectedIds([]);
      await onReload?.();
    } finally {
      setBulkSubmitting(false);
    }
  }

  function handleExportCsvClick() {
    if (onDownloadCsv) {
      onDownloadCsv(filteredLeads);
      return;
    }
    downloadFilteredCsv(filteredLeads, callFields);
    onNotify?.(`Downloaded CSV for ${filteredLeads.length} prospect(s).`);
  }

  if (activeCallingLead && canCall) {
    const activeCallingHidePhone = Boolean(
      projectById[activeCallingLead.project_id || activeCallingLead.campaign_id]
        ?.hide_phone_numbers
    );
    const canEditPrimaryPhone =
      canEditPrimaryPhoneBase && !activeCallingHidePhone;
    const existingCustom = getCustomFields(activeCallingLead);
    const savedFormData = getSavedFormDataMap(activeCallingLead);
    const allHistory = getInteractionHistory(activeCallingLead);
    const latestThreeHistory = allHistory.slice(0, 3);
    const uploadTypeText = getUploadTypeLabel(activeCallingLead);
    const createdAtText = formatCreatedDateTime(activeCallingLead);
    const activeFollowUpLabel = formatFollowUpLabel(activeCallingLead);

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
            Single Lead Calling ·{" "}
            <strong>
              {leadNameVal ||
                activeCallingLead.name ||
                (activeCallingHidePhone
                  ? maskPhone(activeCallingLead.phone)
                  : activeCallingLead.phone)}
            </strong>
          </div>
          <button
            type="button"
            onClick={() => {
              hydratedCallLeadKeyRef.current = "";
              setCallingLeadId(null);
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
                {leadNameVal || activeCallingLead.name || "Unnamed Prospect"}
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
                  <span>{activeCallingLead.source || "—"}</span>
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

                        {isEditingThis && !(activeCallingHidePhone && isPhoneField) ? (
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
                                ? activeCallingHidePhone && isPhoneField
                                  ? maskPhone(currentVal)
                                  : String(currentVal)
                                : "N/A"}
                            </span>
                            {editable && !(activeCallingHidePhone && isPhoneField) && (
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
                            {activeCallingHidePhone && fk.toLowerCase().includes("phone")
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
                  <span>
                    {primaryPhoneVal
                      ? activeCallingHidePhone
                        ? maskPhone(primaryPhoneVal)
                        : primaryPhoneVal
                      : "No primary number"}
                  </span>
                  {primaryPhoneVal && (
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
                            activeCallingHidePhone
                              ? maskPhone(primaryPhoneVal)
                              : primaryPhoneVal
                          } (Ready)`
                        : `Call ${
                            activeCallingHidePhone
                              ? maskPhone(primaryPhoneVal)
                              : primaryPhoneVal
                          }`}
                    </button>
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
                  {activeCallingHidePhone ? maskPhone(secNum) : secNum}{" "}
                  <span style={{ fontSize: 11.5, color: "#64748b" }}>(Secondary)</span>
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
                        activeCallingHidePhone ? maskPhone(secNum) : secNum
                      } (Ready)`
                    : `Call ${activeCallingHidePhone ? maskPhone(secNum) : secNum}`}
                </button>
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
                        const needsFu = dispositionNeedsFollowUp(nextObj, nextDisp);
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
                            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
                              {(ff.options || []).map((opt) => (
                                <label key={opt} style={{ fontWeight: 400, cursor: "pointer" }}>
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
                hydratedCallLeadKeyRef.current = "";
                setCallingLeadId(null);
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

  if (editingLead) {
    const editingHidePhone = Boolean(
      projectById[editingLead.project_id || editingLead.campaign_id]?.hide_phone_numbers
    );
    const editableCustomFields = (callFields || []).filter(
      (cf) => !["amount", "remark", "serial_number"].includes(cf?.field_key)
    );
    const fixedUploadType = getUploadTypeLabel(editingLead);
    const fixedCreatedAt = formatCreatedDateTime(editingLead);
    const currentFollowUpDisplay = editForm.follow_up_at
      ? new Date(editForm.follow_up_at).toLocaleString()
      : formatFollowUpLabel(editingLead);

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
            gap: 10,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
              Edit Prospect —{" "}
              {editingLead.name ||
                (editingHidePhone ? maskPhone(editingLead.phone) : editingLead.phone)}
            </h3>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              Update prospect fields below and save to return to Prospects Browse.
            </div>
            {currentFollowUpDisplay && (
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: "#b45309",
                  marginTop: 4,
                }}
              >
                Follow-up scheduled for: {currentFollowUpDisplay}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setEditingLead(null)}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#334155",
              fontWeight: 600,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            ← Back to Prospects Browse
          </button>
        </div>

        <form
          onSubmit={handleSaveEditedLead}
          style={{
            padding: 18,
            borderRadius: 10,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            display: "grid",
            gap: 14,
          }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 12,
            }}
          >
            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              Customer Name
              <input
                type="text"
                required
                value={editForm.name}
                onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                style={filterInputStyle}
              />
            </label>

            {editingHidePhone ? (
              <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
                <div>Phone Number (Hidden)</div>
                <div style={readOnlyInfoStyle}>{maskPhone(editingLead.phone)}</div>
              </div>
            ) : (
              <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
                Phone Number
                <input
                  type="tel"
                  required
                  value={editForm.phone}
                  onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                  style={filterInputStyle}
                />
              </label>
            )}

            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              Email
              <input
                type="email"
                value={editForm.email}
                onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                style={filterInputStyle}
              />
            </label>

            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              Source
              <input
                type="text"
                value={editForm.source}
                onChange={(e) => setEditForm((f) => ({ ...f, source: e.target.value }))}
                style={filterInputStyle}
              />
            </label>

            <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              <div>Upload Type (Read-Only)</div>
              <div style={readOnlyInfoStyle}>{fixedUploadType}</div>
            </div>

            <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              <div>Created At (Read-Only)</div>
              <div style={readOnlyInfoStyle}>{fixedCreatedAt}</div>
            </div>

            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              Amount
              <input
                type="text"
                value={editForm.amount}
                onChange={(e) => setEditForm((f) => ({ ...f, amount: e.target.value }))}
                style={filterInputStyle}
              />
            </label>

            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              Serial Number
              <input
                type="text"
                value={editForm.serial_number}
                onChange={(e) => setEditForm((f) => ({ ...f, serial_number: e.target.value }))}
                style={filterInputStyle}
              />
            </label>

            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              Status
              <select
                value={editForm.status}
                onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}
                style={filterInputStyle}
              >
                <option value="new">new</option>
                <option value="contacted">contacted</option>
                <option value="follow_up">follow_up</option>
                <option value="converted">converted</option>
                <option value="closed">closed</option>
              </select>
            </label>

            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              Disposition
              <select
                value={editForm.disposition}
                onChange={(e) => {
                  const nextDisp = e.target.value;
                  const matched = campaignDispositions.find(
                    (d) => d.name.toLowerCase() === nextDisp.toLowerCase()
                  );
                  const secOpts = extractSecondaryOptions(matched);
                  setEditForm((f) => ({
                    ...f,
                    disposition: nextDisp,
                    secondary_disposition: secOpts.includes(f.secondary_disposition)
                      ? f.secondary_disposition
                      : secOpts[0] || "",
                  }));
                }}
                style={filterInputStyle}
              >
                <option value="">-- None --</option>
                {campaignDispositions.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              Secondary Disposition
              <select
                value={editForm.secondary_disposition}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, secondary_disposition: e.target.value }))
                }
                style={filterInputStyle}
              >
                <option value="">-- None --</option>
                {(editSecondaryOptions.length > 0
                  ? editSecondaryOptions
                  : allSecondaryDispositionChoices
                ).map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </label>

            <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                <span>Follow-Up Date &amp; Time</span>
                {editForm.follow_up_at && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditForm((f) => ({ ...f, follow_up_at: "" }));
                      setEditValidationError("");
                    }}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "#b91c1c",
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
              <input
                type="datetime-local"
                min={minAllowedFollowUpInput}
                value={editForm.follow_up_at}
                onChange={(e) => {
                  const picked = e.target.value;
                  const earliest = toLocalDateTimeInputValue(Date.now());
                  if (picked && picked < earliest) {
                    setEditForm((f) => ({ ...f, follow_up_at: earliest }));
                    setEditValidationError(
                      "Cannot pick a past date/time. Reset to current time."
                    );
                    return;
                  }
                  setEditValidationError("");
                  setEditForm((f) => ({
                    ...f,
                    follow_up_at: picked,
                    ...(picked ? { status: "follow_up" } : {}),
                  }));
                }}
                style={filterInputStyle}
              />
            </div>

            <label
              style={{
                fontSize: 12.5,
                fontWeight: 700,
                color: "#334155",
                gridColumn: "1 / -1",
              }}
            >
              Remark / Notes
              <input
                type="text"
                value={editForm.remark}
                onChange={(e) => setEditForm((f) => ({ ...f, remark: e.target.value }))}
                style={filterInputStyle}
              />
            </label>
          </div>

          {editValidationError && (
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
              {editValidationError}
            </div>
          )}

          {editableCustomFields.length > 0 && (
            <div
              style={{
                paddingTop: 12,
                borderTop: "1px solid #e2e8f0",
                display: "grid",
                gap: 10,
              }}
            >
              <strong style={{ fontSize: 13, color: "#0f172a" }}>Campaign Custom Fields</strong>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                  gap: 12,
                }}
              >
                {editableCustomFields.map((cf) => {
                  const key = cf.field_key;
                  const val = editForm.customFields?.[key] ?? "";
                  return (
                    <label
                      key={cf.id || key}
                      style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}
                    >
                      {cf.label || key}
                      {cf.field_type === "select" ? (
                        <select
                          value={val}
                          onChange={(e) =>
                            setEditForm((f) => ({
                              ...f,
                              customFields: { ...f.customFields, [key]: e.target.value },
                            }))
                          }
                          style={filterInputStyle}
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
                          value={val}
                          onChange={(e) =>
                            setEditForm((f) => ({
                              ...f,
                              customFields: { ...f.customFields, [key]: e.target.value },
                            }))
                          }
                          style={filterInputStyle}
                        />
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 4 }}>
            <button
              type="submit"
              disabled={savingEdit}
              style={{
                padding: "8px 16px",
                borderRadius: 7,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              {savingEdit ? "Saving..." : "Save"}
            </button>
            <button
              type="button"
              disabled={savingEdit}
              onClick={() => setEditingLead(null)}
              style={{
                padding: "8px 14px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                color: "#334155",
                fontWeight: 600,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      </section>
    );
  }

  return (
    <section style={{ display: "grid", gap: 14 }}>
      <div
        style={{
          padding: "12px 16px",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
            Prospects Browse
          </h3>
          <span
            style={{
              padding: "3px 10px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              background: "#f1f5f9",
              color: "#334155",
              border: "1px solid #e2e8f0",
            }}
          >
            {filteredLeads.length} matching
          </span>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => setFilterDrawerOpen((prev) => !prev)}
            style={{
              padding: "7px 13px",
              borderRadius: 7,
              border: filterDrawerOpen ? "1px solid #2563eb" : "1px solid #cbd5e1",
              background: filterDrawerOpen ? "#eff6ff" : "#f8fafc",
              color: filterDrawerOpen ? "#1d4ed8" : "#0f172a",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {filterDrawerOpen ? "Hide Filters" : "Filter"}
            {activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
          </button>

          <button
            type="button"
            onClick={() => onReload?.()}
            style={{
              padding: "7px 13px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#334155",
              fontWeight: 600,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Refresh
          </button>

          <button
            type="button"
            onClick={handleExportCsvClick}
            style={{
              padding: "7px 14px",
              borderRadius: 7,
              border: "1px solid #15803d",
              background: "#16a34a",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Download Leads + Calling CSV
          </button>
        </div>
      </div>

      {filterDrawerOpen && (
        <form
          onSubmit={handleApplyFilters}
          style={{
            padding: 14,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#f8fafc",
            display: "grid",
            gap: 10,
          }}
        >
          <div
            style={{
              border: "1px solid #e2e8f0",
              borderRadius: 8,
              background: "#ffffff",
              overflow: "hidden",
            }}
          >
            <button
              type="button"
              onClick={() => toggleGroup("basic")}
              style={filterGroupHeaderStyle}
            >
              <span>Prospect, Contact, Handler &amp; Source</span>
              <span>{openGroups.basic ? "−" : "+"}</span>
            </button>

            {openGroups.basic && (
              <div
                style={{
                  padding: 12,
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
                  gap: 12,
                }}
              >
                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Name / Serial / Keyword
                  <input
                    placeholder="Customer name or SN..."
                    value={draftFilters.search}
                    onChange={(e) => setDraftFilters((f) => ({ ...f, search: e.target.value }))}
                    style={filterInputStyle}
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Contact (Phone or Email)
                  <input
                    placeholder="Phone or email..."
                    value={draftFilters.contact}
                    onChange={(e) => setDraftFilters((f) => ({ ...f, contact: e.target.value }))}
                    style={filterInputStyle}
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Source
                  <input
                    placeholder="e.g. online, referral..."
                    value={draftFilters.source}
                    onChange={(e) => setDraftFilters((f) => ({ ...f, source: e.target.value }))}
                    style={filterInputStyle}
                  />
                </label>

                {!isAgent && (
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Handler / Assignee
                    <select
                      value={draftFilters.assignee}
                      onChange={(e) =>
                        setDraftFilters((f) => ({ ...f, assignee: e.target.value }))
                      }
                      style={filterInputStyle}
                    >
                      <option value="all">All Handlers</option>
                      <option value="__unassigned__">Unassigned</option>
                      {allocationUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name || u.email} {u.user_id ? `(${u.user_id})` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {activeProjects.length > 1 && (
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Campaign
                    <select
                      value={draftFilters.project_id}
                      onChange={(e) =>
                        setDraftFilters((f) => ({ ...f, project_id: e.target.value }))
                      }
                      style={filterInputStyle}
                    >
                      <option value="">All Campaigns</option>
                      {activeProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
          </div>

          <div
            style={{
              border: "1px solid #e2e8f0",
              borderRadius: 8,
              background: "#ffffff",
              overflow: "hidden",
            }}
          >
            <button
              type="button"
              onClick={() => toggleGroup("dates")}
              style={filterGroupHeaderStyle}
            >
              <span>Created Date, Last Called &amp; Due Date</span>
              <span>{openGroups.dates ? "−" : "+"}</span>
            </button>

            {openGroups.dates && (
              <div
                style={{
                  padding: 12,
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                  gap: 12,
                }}
              >
                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Created From
                  <input
                    type="date"
                    value={draftFilters.createdFrom}
                    onChange={(e) =>
                      setDraftFilters((f) => ({ ...f, createdFrom: e.target.value }))
                    }
                    style={filterInputStyle}
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Created To
                  <input
                    type="date"
                    value={draftFilters.createdTo}
                    onChange={(e) =>
                      setDraftFilters((f) => ({ ...f, createdTo: e.target.value }))
                    }
                    style={filterInputStyle}
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Last Called From
                  <input
                    type="date"
                    value={draftFilters.lastCalledFrom}
                    onChange={(e) =>
                      setDraftFilters((f) => ({ ...f, lastCalledFrom: e.target.value }))
                    }
                    style={filterInputStyle}
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Last Called To
                  <input
                    type="date"
                    value={draftFilters.lastCalledTo}
                    onChange={(e) =>
                      setDraftFilters((f) => ({ ...f, lastCalledTo: e.target.value }))
                    }
                    style={filterInputStyle}
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Follow-Up Due Date
                  <input
                    type="date"
                    value={draftFilters.dueDate}
                    onChange={(e) => setDraftFilters((f) => ({ ...f, dueDate: e.target.value }))}
                    style={filterInputStyle}
                  />
                </label>
              </div>
            )}
          </div>

          <div
            style={{
              border: "1px solid #e2e8f0",
              borderRadius: 8,
              background: "#ffffff",
              overflow: "hidden",
            }}
          >
            <button
              type="button"
              onClick={() => toggleGroup("callState")}
              style={filterGroupHeaderStyle}
            >
              <span>Status, Dispositions &amp; Fresh Lead Flags</span>
              <span>{openGroups.callState ? "−" : "+"}</span>
            </button>

            {openGroups.callState && (
              <div style={{ padding: 12, display: "grid", gap: 10 }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                    gap: 12,
                  }}
                >
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Status
                    <select
                      value={draftFilters.status}
                      onChange={(e) => setDraftFilters((f) => ({ ...f, status: e.target.value }))}
                      style={filterInputStyle}
                    >
                      <option value="all">All Statuses</option>
                      <option value="new">new</option>
                      <option value="contacted">contacted</option>
                      <option value="follow_up">follow_up</option>
                      <option value="converted">converted</option>
                      <option value="closed">closed</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Disposition
                    <select
                      value={draftFilters.disposition}
                      onChange={(e) =>
                        setDraftFilters((f) => ({ ...f, disposition: e.target.value }))
                      }
                      style={filterInputStyle}
                    >
                      <option value="all">All Dispositions</option>
                      <option value="__none__">No Disposition</option>
                      {campaignDispositions.map((d) => (
                        <option key={d.name} value={d.name}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Secondary Disposition
                    <select
                      value={draftFilters.secondaryDisposition}
                      onChange={(e) =>
                        setDraftFilters((f) => ({
                          ...f,
                          secondaryDisposition: e.target.value,
                        }))
                      }
                      style={filterInputStyle}
                    >
                      <option value="all">All Secondary Dispositions</option>
                      <option value="__none__">No Secondary Disposition</option>
                      {allSecondaryDispositionChoices.map((secOpt) => (
                        <option key={secOpt} value={secOpt}>
                          {secOpt}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div
                  style={{
                    display: "flex",
                    gap: 18,
                    flexWrap: "wrap",
                    fontSize: 12,
                    fontWeight: 600,
                    color: "#334155",
                  }}
                >
                  <label
                    style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}
                  >
                    <input
                      type="checkbox"
                      checked={draftFilters.onlyFreshCalls}
                      onChange={(e) =>
                        setDraftFilters((f) => ({ ...f, onlyFreshCalls: e.target.checked }))
                      }
                    />
                    Only Fresh Leads (Uncalled)
                  </label>

                  <label
                    style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}
                  >
                    <input
                      type="checkbox"
                      checked={draftFilters.onlyFollowUps}
                      onChange={(e) =>
                        setDraftFilters((f) => ({ ...f, onlyFollowUps: e.target.checked }))
                      }
                    />
                    Scheduled Follow-Ups Only
                  </label>
                </div>
              </div>
            )}
          </div>

          <div
            style={{
              border: "1px solid #e2e8f0",
              borderRadius: 8,
              background: "#ffffff",
              overflow: "hidden",
            }}
          >
            <button
              type="button"
              onClick={() => toggleGroup("otherData")}
              style={filterGroupHeaderStyle}
            >
              <span>Other Data &amp; Custom Fields</span>
              <span>{openGroups.otherData ? "−" : "+"}</span>
            </button>

            {openGroups.otherData && (
              <div
                style={{
                  padding: 12,
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                  gap: 12,
                }}
              >
                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Field / Parameter
                  <select
                    value={draftFilters.otherKey}
                    onChange={(e) => setDraftFilters((f) => ({ ...f, otherKey: e.target.value }))}
                    style={filterInputStyle}
                  >
                    <option value="">Select field...</option>
                    {otherFieldOptions.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Field Value
                  <input
                    placeholder="Enter value to match..."
                    value={draftFilters.otherValue}
                    onChange={(e) =>
                      setDraftFilters((f) => ({ ...f, otherValue: e.target.value }))
                    }
                    style={filterInputStyle}
                  />
                </label>
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 2 }}>
            <button
              type="submit"
              style={{
                padding: "7px 15px",
                borderRadius: 7,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Apply Filter
            </button>
            <button
              type="button"
              onClick={handleClearFilters}
              style={{
                padding: "7px 13px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                color: "#334155",
                fontWeight: 600,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Clear
            </button>
          </div>
        </form>
      )}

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
        <div>
          Displaying <strong>{visibleLeads.length}</strong> of{" "}
          <strong>{filteredLeads.length}</strong> prospect(s)
          {!isAgent && hasSelection && (
            <span style={{ marginLeft: 10, color: "#1d4ed8", fontWeight: 700 }}>
              · {selectedIds.length} selected
            </span>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => {
              setShowAllRows(false);
              setCurrentPage(1);
            }}
            style={{
              padding: "6px 11px",
              borderRadius: 7,
              border: !showAllRows ? "1px solid #0f172a" : "1px solid #cbd5e1",
              background: !showAllRows ? "#0f172a" : "#ffffff",
              color: !showAllRows ? "#ffffff" : "#0f172a",
              fontWeight: 600,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Browse ({pageSize}/page)
          </button>

          <button
            type="button"
            onClick={() => {
              setShowAllRows(true);
              setCurrentPage(1);
            }}
            style={{
              padding: "6px 11px",
              borderRadius: 7,
              border: showAllRows ? "1px solid #0f172a" : "1px solid #cbd5e1",
              background: showAllRows ? "#0f172a" : "#ffffff",
              color: showAllRows ? "#ffffff" : "#0f172a",
              fontWeight: 600,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Display All ({filteredLeads.length})
          </button>

          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setShowAllRows(false);
              setCurrentPage(1);
            }}
            style={{
              padding: "6px 9px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            <option value={10}>10 / page</option>
            <option value={25}>25 / page</option>
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
          </select>
        </div>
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
            <tr style={{ textAlign: "left" }}>
              {!isAgent && (
                <th style={{ ...stickyThStyle, width: 38, textAlign: "center" }}>
                  <input
                    type="checkbox"
                    aria-label="Select all visible prospects"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    style={{ cursor: "pointer" }}
                  />
                </th>
              )}
              <th style={stickyThStyle}>Customer</th>
              <th style={stickyThStyle}>Phone</th>
              <th style={stickyThStyle}>Amount</th>
              <th style={stickyThStyle}>Remark</th>
              <th style={stickyThStyle}>Serial</th>
              <th style={stickyThStyle}>Assigned To</th>
              <th style={stickyThStyle}>Status</th>
              <th style={stickyThStyle}>Disposition</th>
              <th style={{ ...stickyThStyle, textAlign: "center" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleLeads.map((lead) => {
              const hidePhone = Boolean(projectById[lead.project_id]?.hide_phone_numbers);
              const assignee = userById[lead.assigned_to];
              const amountVal = getLeadFieldValue(lead, "amount");
              const remarkVal = getLeadFieldValue(lead, "remark") || lead.notes;
              const serialVal = getLeadFieldValue(lead, "serial_number");
              const secDispVal = getSecondaryDisposition(lead);
              const isSelected = selectedIds.includes(lead.id);
              const badgeStyle = getStatusBadgeStyle(lead.status);
              const followUpLabel = formatFollowUpLabel(lead);

              return (
                <tr
                  key={lead.id}
                  style={{
                    background: isSelected ? "#eff6ff" : "#ffffff",
                  }}
                >
                  {!isAgent && (
                    <td style={{ textAlign: "center" }}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${lead.name || lead.phone}`}
                        checked={isSelected}
                        onChange={() => toggleSelectRow(lead.id)}
                        style={{ cursor: "pointer" }}
                      />
                    </td>
                  )}
                  <td>
                    <strong style={{ color: "#0f172a" }}>{lead.name || "—"}</strong>
                    {lead.email && (
                      <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 1 }}>
                        {lead.email}
                      </div>
                    )}
                    {followUpLabel && (
                      <div
                        style={{
                          fontSize: 11.5,
                          fontWeight: 600,
                          color: "#b45309",
                          marginTop: 2,
                        }}
                      >
                        Follow-up: {followUpLabel}
                      </div>
                    )}
                  </td>
                  <td>
                    <strong style={{ color: "#0f172a" }}>
                      {hidePhone ? maskPhone(lead.phone) : lead.phone || "—"}
                    </strong>
                  </td>
                  <td>{amountVal !== "" ? String(amountVal) : "—"}</td>
                  <td>{remarkVal ? String(remarkVal) : "—"}</td>
                  <td>{serialVal ? <code>{String(serialVal)}</code> : "—"}</td>
                  <td>
                    {assignee ? (
                      <span>
                        {assignee.full_name || assignee.email}
                        {assignee.user_id ? ` (${assignee.user_id})` : ""}
                      </span>
                    ) : (
                      <span style={{ color: "#64748b" }}>Unassigned</span>
                    )}
                  </td>
                  <td>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "2px 8px",
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 700,
                        ...badgeStyle,
                      }}
                    >
                      {lead.status || "new"}
                    </span>
                  </td>
                  <td>
                    <div>{lead.disposition || "—"}</div>
                    {secDispVal && (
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
                        {secDispVal}
                      </div>
                    )}
                  </td>
                  <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                    <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                      <button
                        type="button"
                        onClick={() => openEditView(lead)}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          background: "#f8fafc",
                          color: "#0f172a",
                          fontWeight: 600,
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        Edit
                      </button>

                      {canCall && (
                        <button
                          type="button"
                          onClick={() => handleCallRowClick(lead)}
                          style={{
                            padding: "5px 11px",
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
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {visibleLeads.length === 0 && (
              <tr>
                <td
                  colSpan={isAgent ? "9" : "10"}
                  style={{ color: "#64748b", padding: 18, textAlign: "center" }}
                >
                  {isAgent
                    ? "No prospects are currently allocated to you in this campaign."
                    : "No prospects match the active filters."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!showAllRows && totalPages > 1 && (
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            alignItems: "center",
            gap: 8,
            fontSize: 12,
          }}
        >
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            style={{ padding: "5px 10px", borderRadius: 6, cursor: "pointer" }}
          >
            ← Prev
          </button>
          <span>
            Page <strong>{currentPage}</strong> of <strong>{totalPages}</strong>
          </span>
          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            style={{ padding: "5px 10px", borderRadius: 6, cursor: "pointer" }}
          >
            Next →
          </button>
        </div>
      )}

      {!isAgent && (
        <form
          onSubmit={handleExecuteBulkAction}
          style={{
            padding: "12px 16px",
            border: hasSelection
              ? isDeleteBulk
                ? "1px solid #fca5a5"
                : "1px solid #93c5fd"
              : "1px solid #cbd5e1",
            borderRadius: 10,
            background: hasSelection ? (isDeleteBulk ? "#fef2f2" : "#eff6ff") : "#f8fafc",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
              fontSize: 13,
            }}
          >
            <span
              style={{
                padding: "3px 9px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 700,
                background: hasSelection ? "#1d4ed8" : "#e2e8f0",
                color: hasSelection ? "#ffffff" : "#334155",
              }}
            >
              Selected: {selectedIds.length}
            </span>

            <select
              value={bulkAction}
              onChange={(e) => setBulkAction(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
                fontWeight: 600,
              }}
            >
              {canTransfer && (
                <option value="assign">Transfer / Assign Handler</option>
              )}
              <option value="disposition">Update Disposition</option>
              <option value="delete">Delete Selected (Permanent)</option>
            </select>

            {bulkAction === "assign" && canTransfer && (
              <select
                value={bulkAssigneeId}
                onChange={(e) => setBulkAssigneeId(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 12.5,
                }}
              >
                <option value="">-- Unassign --</option>
                {allocationUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name || u.email} {u.user_id ? `(${u.user_id})` : ""}
                  </option>
                ))}
              </select>
            )}

            {bulkAction === "disposition" && (
              <select
                value={bulkDisposition}
                onChange={(e) => setBulkDisposition(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 12.5,
                }}
              >
                <option value="">-- Select Disposition --</option>
                {campaignDispositions.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}

            {hasSelection && (
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                style={{
                  padding: "5px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  color: "#475569",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Clear Selection
              </button>
            )}

            {bulkAction === "assign" && canTransfer && allocationUsers.length === 0 && (
              <span style={{ fontSize: 12, color: "#b45309" }}>
                Add users in the <strong>Members</strong> tab first to allocate leads.
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={bulkSubmitting || !hasSelection}
            style={{
              padding: "7px 15px",
              borderRadius: 7,
              border: isDeleteBulk ? "1px solid #b91c1c" : "1px solid #1d4ed8",
              background: isDeleteBulk ? "#dc2626" : "#2563eb",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12,
              cursor: !hasSelection ? "not-allowed" : "pointer",
              opacity: !hasSelection ? 0.6 : 1,
            }}
          >
            {bulkSubmitting
              ? "Working..."
              : isDeleteBulk
              ? "Delete Permanently"
              : "Apply"}
          </button>
        </form>
      )}
    </section>
  );
}
