"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import ProspectFilterDrawer from "./ProspectFilterDrawer";
import ProspectCallWorkspace from "./ProspectCallWorkspace";
import ProspectEditForm from "./ProspectEditForm";

const emptyFilters = {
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
};

const stickyThStyle = {
  position: "sticky",
  top: 0,
  zIndex: 2,
  background: "#f1f5f9",
  color: "#0f172a",
  fontWeight: 700,
  fontSize: 12.5,
  borderBottom: "2px solid #cbd5e1",
  whiteSpace: "nowrap",
};

const ALLOCATABLE_ROLES = new Set([
  "agent",
  "telecaller",
  "executive",
  "supervisor",
  "sv",
  "team_lead",
  "team_leader",
  "tl",
]);

// Who a user may transfer leads to (a calling user may always keep a lead for
// themself):
//   Tenant Admin / Super Admin -> Supervisor, Team Leader, Agent
//   Supervisor                 -> Team Leader, Agent (+ themself)
//   Team Leader                -> Agent (+ themself)
function canonicalTransferRole(role) {
  const r = String(role || "").trim().toLowerCase();
  if (r === "sv") return "supervisor";
  if (r === "team_lead" || r === "tl") return "team_leader";
  if (r === "telecaller" || r === "executive") return "agent";
  if (r === "admin") return "tenant_admin";
  return r;
}
const TRANSFER_TARGETS_BY_ROLE = {
  tenant_admin: ["supervisor", "team_leader", "agent"],
  super_admin: ["supervisor", "team_leader", "agent"],
  supervisor: ["team_leader", "agent"],
  team_leader: ["agent"],
  agent: [],
};
const CALLING_TRANSFER_ROLES = new Set(["supervisor", "team_leader", "agent"]);

const BASE_CSV_EXCLUDE_KEYS = new Set([
  "name",
  "phone",
  "email",
  "source",
  "status",
  "disposition",
  "secondary_disposition",
  "sub_disposition",
  "follow_up_at",
  "last_called_at",
  "amount",
  "remark",
  "serial_number",
]);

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

function isTenantAdminRole(role) {
  return String(role || "").toLowerCase() === "tenant_admin";
}

function canRoleBeAllocatedLeads(role) {
  return ALLOCATABLE_ROLES.has(String(role || "").toLowerCase());
}

function getStatusBadgeStyle(status) {
  const s = String(status || "new").toLowerCase();
  if (s === "closed") {
    return {
      background: "#dcfce7",
      color: "#166534",
      border: "1px solid #86efac",
    };
  }
  if (s === "follow_up") {
    return {
      background: "#fef3c7",
      color: "#92400e",
      border: "1px solid #fcd34d",
    };
  }
  if (s === "contacted") {
    return {
      background: "#e0f2fe",
      color: "#075985",
      border: "1px solid #7dd3fc",
    };
  }
  return {
    background: "#f1f5f9",
    color: "#334155",
    border: "1px solid #cbd5e1",
  };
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

function csvEscape(v) {
  const raw = v === null || v === undefined ? "" : String(v);
  // Prevent CSV formula injection in spreadsheet tools
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadFilteredCsv(rows, extraFields = []) {
  const baseHeaders = [
    "Name",
    "Phone",
    "Email",
    "Source",
    "Status",
    "Disposition",
    "Secondary Disposition",
    "Follow Up At",
    "Last Called At",
    "Amount",
    "Remark",
    "Serial Number",
  ];
  const extraKeys = [];
  const seenExtra = new Set();
  for (const f of extraFields || []) {
    const k = f?.field_key;
    if (k && !BASE_CSV_EXCLUDE_KEYS.has(k) && !seenExtra.has(k)) {
      seenExtra.add(k);
      extraKeys.push(k);
    }
  }
  const headers = [...baseHeaders, ...extraKeys];
  const lines = [headers.map(csvEscape).join(",")];

  for (const lead of rows || []) {
    const rowVals = [
      lead.name || "",
      lead.phone || "",
      lead.email || "",
      lead.source || "",
      lead.status || "new",
      lead.disposition || "",
      getSecondaryDisposition(lead),
      lead.follow_up_at || "",
      lead.last_called_at || "",
      getLeadFieldValue(lead, "amount"),
      getLeadFieldValue(lead, "remark") || lead.notes || "",
      getLeadFieldValue(lead, "serial_number"),
      ...extraKeys.map((k) => getLeadFieldValue(lead, k)),
    ];
    lines.push(rowVals.map(csvEscape).join(","));
  }

  const blob = new Blob([lines.join("\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `prospects-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function ProspectBrowseSection({
  session,
  profile,
  selectedTenantScope,
  leads = [],
  activeProjects = [],
  teamUsers = [],
  eligibleAssignees,
  dispositions = [],
  forms = [],
  callFields = [],
  onStartProspectCall,
  initialCallLead = null,
  onClearInitialCallLead,
  onDialLead,
  onPatchLeads,
  onDeleteLeads,
  onBulkAssign,
  onBulkUpdateDisposition,
  onBulkDelete,
  onDownloadCsv,
  onReload,
  onNotify,
}) {
  const normalizedRole = String(profile?.role || "").trim().toLowerCase();
  const isAgent = normalizedRole === "agent";
  const isSuperAdmin = normalizedRole === "super_admin";
  const canCall = !isTenantAdminRole(normalizedRole);
  // Tenant Admin can transfer and unassign too (but cannot make calls and can
  // never receive leads - see allocationUsers).
  const canTransfer = !isAgent;

  const [draftFilters, setDraftFilters] = useState(emptyFilters);
  const [appliedFilters, setAppliedFilters] = useState(emptyFilters);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);

  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [showAllRows, setShowAllRows] = useState(false);

  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkAction, setBulkAction] = useState(
    canTransfer ? "assign" : "disposition"
  );
  const [bulkAssigneeId, setBulkAssigneeId] = useState("");
  const [bulkDisposition, setBulkDisposition] = useState("");
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  const [callingLeadId, setCallingLeadId] = useState(null);
  const [editingLead, setEditingLead] = useState(null);

  const [leadCampaignDispositions, setLeadCampaignDispositions] = useState([]);
  const [leadCampaignForms, setLeadCampaignForms] = useState([]);
  const [leadCampaignCallFields, setLeadCampaignCallFields] = useState([]);

  const [minAllowedFollowUpInput, setMinAllowedFollowUpInput] = useState(() =>
    toLocalDateTimeInputValue(Date.now())
  );

  const fetchedConfigProjectsRef = useRef(new Set());
  const inFlightConfigProjectsRef = useRef(new Set());

  useEffect(() => {
    const timer = setInterval(() => {
      setMinAllowedFollowUpInput(toLocalDateTimeInputValue(Date.now()));
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  // Opened from a follow-up reminder / Follow-Ups "Call": jump straight into
  // the call workspace for that lead.
  useEffect(() => {
    if (!initialCallLead?.id || !canCall) return;
    setEditingLead(null);
    setCallingLeadId(initialCallLead.id);
    onClearInitialCallLead?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCallLead?.id, canCall]);

  useEffect(() => {
    if (!canTransfer && bulkAction === "assign") {
      setBulkAction("disposition");
    }
  }, [canTransfer, bulkAction]);

  const activeCallingLead = useMemo(() => {
    if (!callingLeadId) return null;
    return (leads || []).find((l) => l.id === callingLeadId) || null;
  }, [callingLeadId, leads]);

  const activeCallProjectId =
    activeCallingLead?.project_id || activeCallingLead?.campaign_id || "";

  useEffect(() => {
    if (!activeCallProjectId) {
      setLeadCampaignDispositions([]);
      setLeadCampaignForms([]);
      setLeadCampaignCallFields([]);
      return;
    }

    const projKey = String(activeCallProjectId);
    if (
      fetchedConfigProjectsRef.current.has(projKey) ||
      inFlightConfigProjectsRef.current.has(projKey)
    ) {
      return;
    }

    inFlightConfigProjectsRef.current.add(projKey);
    let cancelled = false;

    (async () => {
      try {
        const headers = session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {};
        const params = new URLSearchParams({ project_id: projKey });
        if (isSuperAdmin && selectedTenantScope) {
          params.set("tenant_id", String(selectedTenantScope));
        }
        const res = await safeJsonFetch(
          `/api/call-config?${params.toString()}`,
          {
            method: "GET",
            headers,
            cache: "no-store",
          }
        );
        if (cancelled) return;
        if (res.ok) {
          const data = res.data || {};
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
          fetchedConfigProjectsRef.current.add(projKey);
          setLeadCampaignDispositions(dispList);
          setLeadCampaignForms(formList);
          setLeadCampaignCallFields(cfList);
        }
      } catch {
        if (!cancelled) {
          setLeadCampaignDispositions([]);
          setLeadCampaignForms([]);
          setLeadCampaignCallFields([]);
        }
      } finally {
        inFlightConfigProjectsRef.current.delete(projKey);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeCallProjectId,
    session?.access_token,
    isSuperAdmin,
    selectedTenantScope,
  ]);

  const effectiveDispositions = useMemo(() => {
    if (
      activeCallProjectId &&
      Array.isArray(leadCampaignDispositions) &&
      leadCampaignDispositions.length > 0
    ) {
      return leadCampaignDispositions;
    }
    return dispositions || [];
  }, [activeCallProjectId, leadCampaignDispositions, dispositions]);

  const effectiveForms = useMemo(() => {
    if (Array.isArray(forms) && forms.length > 0) return forms;
    return leadCampaignForms;
  }, [forms, leadCampaignForms]);

  const effectiveCallFields = useMemo(() => {
    if (Array.isArray(callFields) && callFields.length > 0) return callFields;
    return leadCampaignCallFields;
  }, [callFields, leadCampaignCallFields]);

  const campaignDispositions = useMemo(() => {
    const list = [];
    const seen = new Set();
    for (const d of effectiveDispositions || []) {
      const name =
        typeof d === "string"
          ? d.trim()
          : String(d?.name || d?.label || d?.disposition || "").trim();
      const pid = d?.project_id || d?.campaign_id || "";
      const dedupeKey = `${pid}:${name.toLowerCase()}`;
      if (name && !seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        list.push({
          ...(typeof d === "object" && d !== null ? d : {}),
          name,
          requires_followup: Boolean(d?.requires_followup),
          secondary_options: extractSecondaryOptions(d),
        });
      }
    }
    return list;
  }, [effectiveDispositions]);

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

  const allocationUsers = useMemo(() => {
    const sourceList = Array.isArray(eligibleAssignees)
      ? eligibleAssignees
      : teamUsers || [];
    const callerRole = canonicalTransferRole(normalizedRole);
    const targets = new Set(TRANSFER_TARGETS_BY_ROLE[callerRole] || []);
    const list = sourceList.filter((u) => {
      if (isTenantAdminRole(u?.role) || !canRoleBeAllocatedLeads(u?.role)) {
        return false;
      }
      if (profile?.id && String(u?.id) === String(profile.id)) {
        return CALLING_TRANSFER_ROLES.has(callerRole);
      }
      return targets.has(canonicalTransferRole(u?.role));
    });
    // Supervisors and Team Leaders can always transfer to their own name.
    if (
      profile?.id &&
      CALLING_TRANSFER_ROLES.has(callerRole) &&
      callerRole !== "agent" &&
      !list.some((u) => String(u?.id) === String(profile.id))
    ) {
      list.unshift({
        id: profile.id,
        full_name: profile.full_name,
        email: profile.email,
        user_id: profile.user_id,
        role: profile.role,
      });
    }
    return list;
  }, [eligibleAssignees, teamUsers, normalizedRole, profile]);

  const otherFieldOptions = useMemo(() => {
    const base = [
      { key: "serial_number", label: "Serial Number (serial_number)" },
      { key: "amount", label: "Amount (amount)" },
      { key: "remark", label: "Remark (remark)" },
      { key: "city", label: "City (city)" },
    ];
    const seen = new Set(base.map((b) => b.key));
    for (const cf of effectiveCallFields || []) {
      if (cf?.field_key && !seen.has(cf.field_key)) {
        seen.add(cf.field_key);
        base.push({
          key: cf.field_key,
          label: `${cf.label || cf.field_key} (${cf.field_key})`,
        });
      }
    }
    return base;
  }, [effectiveCallFields]);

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
    const searchNeedle = appliedFilters.search.trim().toLowerCase();
    const contactNeedle = appliedFilters.contact.trim().toLowerCase();
    const sourceNeedle = appliedFilters.source.trim().toLowerCase();
    const otherNeedle =
      appliedFilters.otherKey && appliedFilters.otherValue.trim()
        ? appliedFilters.otherValue.trim().toLowerCase()
        : "";
    const createdStart = toStartOfDayMs(appliedFilters.createdFrom);
    const createdEnd = toEndOfDayMs(appliedFilters.createdTo);
    const calledStart = toStartOfDayMs(appliedFilters.lastCalledFrom);
    const calledEnd = toEndOfDayMs(appliedFilters.lastCalledTo);
    const dueDateFilter = appliedFilters.dueDate || "";

    return (leads || []).filter((lead) => {
      if (!lead || lead.is_deleted) return false;
      if (isAgent && profile?.id && lead.assigned_to !== profile.id) {
        return false;
      }
      if (
        appliedFilters.project_id &&
        lead.project_id !== appliedFilters.project_id
      ) {
        return false;
      }
      if (searchNeedle) {
        const nameMatch = String(lead.name || "")
          .toLowerCase()
          .includes(searchNeedle);
        const phoneMatch = String(lead.phone || "")
          .toLowerCase()
          .includes(searchNeedle);
        const emailMatch = String(lead.email || "")
          .toLowerCase()
          .includes(searchNeedle);
        const serialMatch = String(getLeadFieldValue(lead, "serial_number"))
          .toLowerCase()
          .includes(searchNeedle);
        if (!nameMatch && !phoneMatch && !emailMatch && !serialMatch) return false;
      }
      if (contactNeedle) {
        const hit =
          String(lead.phone || "").toLowerCase().includes(contactNeedle) ||
          String(lead.email || "").toLowerCase().includes(contactNeedle);
        if (!hit) return false;
      }
      if (sourceNeedle) {
        if (!String(lead.source || "").toLowerCase().includes(sourceNeedle))
          return false;
      }
      if (appliedFilters.assignee !== "all") {
        if (appliedFilters.assignee === "__unassigned__" && lead.assigned_to) {
          return false;
        }
        if (
          appliedFilters.assignee !== "__unassigned__" &&
          lead.assigned_to !== appliedFilters.assignee
        ) {
          return false;
        }
      }
      const st = String(lead.status || "new").toLowerCase();
      if (
        appliedFilters.status !== "all" &&
        (lead.status || "new") !== appliedFilters.status
      ) {
        return false;
      }
      if (appliedFilters.disposition !== "all") {
        if (appliedFilters.disposition === "__none__" && lead.disposition) {
          return false;
        }
        if (
          appliedFilters.disposition !== "__none__" &&
          (lead.disposition || "") !== appliedFilters.disposition
        ) {
          return false;
        }
      }
      const secDispVal = String(getSecondaryDisposition(lead) || "");
      if (appliedFilters.secondaryDisposition !== "all") {
        if (appliedFilters.secondaryDisposition === "__none__" && secDispVal) {
          return false;
        }
        if (
          appliedFilters.secondaryDisposition !== "__none__" &&
          secDispVal !== appliedFilters.secondaryDisposition
        ) {
          return false;
        }
      }
      if (dueDateFilter) {
        if (!lead.follow_up_at) return false;
        const fuDate = new Date(lead.follow_up_at).toISOString().slice(0, 10);
        if (fuDate !== dueDateFilter) return false;
      }
      if (createdStart !== null || createdEnd !== null) {
        const cMs = lead.created_at ? new Date(lead.created_at).getTime() : NaN;
        if (Number.isNaN(cMs)) return false;
        if (createdStart !== null && cMs < createdStart) return false;
        if (createdEnd !== null && cMs > createdEnd) return false;
      }
      if (calledStart !== null || calledEnd !== null) {
        const lcMs = lead.last_called_at
          ? new Date(lead.last_called_at).getTime()
          : NaN;
        if (Number.isNaN(lcMs)) return false;
        if (calledStart !== null && lcMs < calledStart) return false;
        if (calledEnd !== null && lcMs > calledEnd) return false;
      }
      const hasFollowUp = Boolean(lead.follow_up_at);
      const wasCalled = Boolean(lead.last_called_at) || st !== "new";
      if (appliedFilters.onlyFreshCalls && (hasFollowUp || wasCalled)) return false;
      if (appliedFilters.onlyFollowUps && !hasFollowUp && st !== "follow_up") {
        return false;
      }
      if (otherNeedle) {
        const val = getLeadFieldValue(lead, appliedFilters.otherKey);
        if (!String(val).toLowerCase().includes(otherNeedle)) return false;
      }
      return true;
    });
  }, [leads, appliedFilters, isAgent, profile?.id]);

  const effectiveLimit = showAllRows
    ? Math.max(1, filteredLeads.length)
    : Number(pageSize) || 10;
  const totalPages = Math.max(
    1,
    Math.ceil(filteredLeads.length / effectiveLimit)
  );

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

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const visibleIdSet = useMemo(
    () => new Set(visibleLeads.map((l) => l.id)),
    [visibleLeads]
  );
  const allVisibleSelected =
    visibleLeads.length > 0 &&
    visibleLeads.every((l) => selectedIdSet.has(l.id));

  const hasSelection = selectedIds.length > 0;
  const isDeleteBulk = bulkAction === "delete";

  const handleOpenCallWorkspace = useCallback(
    (lead) => {
      if (!lead || !canCall) return;
      setEditingLead(null);
      setCallingLeadId(lead.id);
      if (typeof onStartProspectCall === "function") {
        onStartProspectCall(lead);
      }
    },
    [canCall, onStartProspectCall]
  );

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
        ...(isSuperAdmin && selectedTenantScope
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
        ...(isSuperAdmin && selectedTenantScope
          ? { tenant_id: selectedTenantScope }
          : {}),
      }),
    });
    if (res.ok) return res;

    for (const id of idsToDelete) {
      const params = new URLSearchParams({ id: String(id) });
      if (isSuperAdmin && selectedTenantScope) {
        params.set("tenant_id", String(selectedTenantScope));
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
    if (bulkSubmitting) return;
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
        if (
          bulkAssigneeId &&
          !allocationUsers.some((u) => String(u.id) === String(bulkAssigneeId))
        ) {
          onNotify?.("You are not allowed to transfer leads to this user.");
          return;
        }
        if (onBulkAssign) {
          await onBulkAssign(selectedIds, bulkAssigneeId || null);
        } else {
          const res = await runBulkPatchApi({
            assigned_to: bulkAssigneeId || null,
          });
          if (!res.ok) {
            onNotify?.(
              res.data?.error || "Failed to assign selected prospects."
            );
            return;
          }
          onPatchLeads?.(selectedIds, { assigned_to: bulkAssigneeId || null });
        }
        onNotify?.(
          `Updated assignment for ${selectedIds.length} prospect(s).`
        );
      } else if (bulkAction === "disposition") {
        if (!bulkDisposition) {
          onNotify?.("Choose a disposition before applying.");
          return;
        }
        const bulkDispObj = (campaignDispositions || []).find(
          (d) =>
            String(d?.name || "").toLowerCase() ===
            String(bulkDisposition).trim().toLowerCase()
        );
        // Status linked to the disposition wins; otherwise the old rule.
        const nextStatus =
          String(bulkDispObj?.linked_status || "").trim() ||
          (String(bulkDisposition).trim().toLowerCase() === "close"
            ? "closed"
            : "contacted");
        if (onBulkUpdateDisposition) {
          await onBulkUpdateDisposition(selectedIds, bulkDisposition);
        } else {
          const res = await runBulkPatchApi({
            disposition: bulkDisposition,
            status: nextStatus,
          });
          if (!res.ok) {
            onNotify?.(res.data?.error || "Failed to update disposition.");
            return;
          }
          onPatchLeads?.(selectedIds, {
            disposition: bulkDisposition,
            status: nextStatus,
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
            onNotify?.(
              res.data?.error || "Failed to delete selected prospects."
            );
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
    downloadFilteredCsv(filteredLeads, effectiveCallFields);
    onNotify?.(`Downloaded CSV for ${filteredLeads.length} prospect(s).`);
  }

  if (activeCallingLead && canCall) {
    const campaignObj =
      projectById[activeCallingLead.project_id || activeCallingLead.campaign_id] ||
      null;
    const activeCallingHidePhone = Boolean(campaignObj?.hide_phone_numbers);
    return (
      <ProspectCallWorkspace
        session={session}
        profile={profile}
        selectedTenantScope={selectedTenantScope}
        lead={activeCallingLead}
        campaign={campaignObj}
        hidePhoneNumbers={activeCallingHidePhone}
        dispositions={campaignDispositions}
        forms={effectiveForms}
        callFields={effectiveCallFields}
        onClose={() => setCallingLeadId(null)}
        onDialLead={onDialLead}
        onPatchLeads={onPatchLeads}
        onReload={onReload}
        onNotify={onNotify}
      />
    );
  }

  if (editingLead) {
    const editingHidePhone = Boolean(
      projectById[editingLead.project_id || editingLead.campaign_id]
        ?.hide_phone_numbers
    );
    return (
      <ProspectEditForm
        session={session}
        profile={profile}
        selectedTenantScope={selectedTenantScope}
        lead={editingLead}
        hidePhoneNumbers={editingHidePhone}
        callFields={effectiveCallFields}
        campaignDispositions={campaignDispositions}
        allSecondaryDispositionChoices={allSecondaryDispositionChoices}
        minAllowedFollowUpInput={minAllowedFollowUpInput}
        onClose={() => setEditingLead(null)}
        onPatchLeads={onPatchLeads}
        onReload={onReload}
        onNotify={onNotify}
      />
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
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <h3
            style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}
          >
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
              border: filterDrawerOpen
                ? "1px solid #2563eb"
                : "1px solid #cbd5e1",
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
        <ProspectFilterDrawer
          draftFilters={draftFilters}
          setDraftFilters={setDraftFilters}
          isAgent={isAgent}
          allocationUsers={allocationUsers}
          activeProjects={activeProjects}
          campaignDispositions={campaignDispositions}
          allSecondaryDispositionChoices={allSecondaryDispositionChoices}
          otherFieldOptions={otherFieldOptions}
          onApply={handleApplyFilters}
          onClear={handleClearFilters}
        />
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
            <span
              style={{ marginLeft: 10, color: "#1d4ed8", fontWeight: 700 }}
            >
              · {selectedIds.length} selected
            </span>
          )}
        </div>

        <div
          style={{
            display: "flex",
            gap: 8,
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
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
              const rowCampaign =
                projectById[lead.project_id || lead.campaign_id] || null;
              const hidePhone = Boolean(rowCampaign?.hide_phone_numbers);
              const assignee = userById[lead.assigned_to];
              const amountVal = getLeadFieldValue(lead, "amount");
              const remarkVal =
                getLeadFieldValue(lead, "remark") || lead.notes;
              const serialVal = getLeadFieldValue(lead, "serial_number");
              const secDispVal = getSecondaryDisposition(lead);
              const isSelected = selectedIdSet.has(lead.id);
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
                    <strong style={{ color: "#0f172a" }}>
                      {lead.name || "—"}
                    </strong>
                    {lead.email && (
                      <div
                        style={{
                          fontSize: 11.5,
                          color: "#64748b",
                          marginTop: 1,
                        }}
                      >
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
                  <td>
                    {serialVal ? <code>{String(serialVal)}</code> : "—"}
                  </td>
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
                    <div
                      style={{
                        display: "inline-flex",
                        gap: 6,
                        alignItems: "center",
                        flexWrap: "wrap",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCallingLeadId(null);
                          setEditingLead(lead);
                        }}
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
                          onClick={() => handleOpenCallWorkspace(lead)}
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
                  style={{
                    color: "#64748b",
                    padding: 18,
                    textAlign: "center",
                  }}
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
            background: hasSelection
              ? isDeleteBulk
                ? "#fef2f2"
                : "#eff6ff"
              : "#f8fafc",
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
                    {u.full_name || u.email}{" "}
                    {u.user_id ? `(${u.user_id})` : ""}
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

            {bulkAction === "assign" &&
              canTransfer &&
              allocationUsers.length === 0 && (
                <span style={{ fontSize: 12, color: "#b45309" }}>
                  Add users in the <strong>Members</strong> tab first to
                  allocate leads.
                </span>
              )}
          </div>

          <button
            type="submit"
            disabled={bulkSubmitting || !hasSelection}
            style={{
              padding: "7px 15px",
              borderRadius: 7,
              border: isDeleteBulk
                ? "1px solid #b91c1c"
                : "1px solid #1d4ed8",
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
