"use client";

import { useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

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

function downloadFilteredCsv(rows, userById, projectById) {
  const headers = [
    "Name",
    "Phone",
    "Email",
    "Campaign",
    "Assigned To",
    "Status",
    "Disposition",
    "Source",
    "Upload Type",
    "Serial Number",
    "Amount",
    "Remark",
    "Created At",
  ];
  const escapeCell = (val) => {
    const str = val === undefined || val === null ? "" : String(val);
    if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const lines = [headers.join(",")];
  for (const l of rows || []) {
    const assignee = userById[l.assigned_to];
    const assigneeLabel = assignee
      ? `${assignee.full_name || assignee.email}${assignee.user_id ? ` (${assignee.user_id})` : ""}`
      : "Unassigned";
    const campaignName = projectById[l.project_id]?.name || "";
    lines.push(
      [
        l.name || "",
        l.phone || "",
        l.email || "",
        campaignName,
        assigneeLabel,
        l.status || "new",
        l.disposition || "",
        l.source || "",
        getUploadTypeLabel(l),
        getLeadFieldValue(l, "serial_number"),
        getLeadFieldValue(l, "amount"),
        getLeadFieldValue(l, "remark") || l.notes || "",
        l.created_at || "",
      ]
        .map(escapeCell)
        .join(",")
    );
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `prospects-export-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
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

export default function ProspectBrowseSection({
  session,
  profile,
  selectedTenantScope,
  activeProjects = [],
  teamUsers = [],
  eligibleAssignees = null,
  leads = [],
  dispositions = [],
  callFields = [],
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

  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState({
    basic: true,
    dates: true,
    callState: true,
    otherData: true,
  });

  const emptyFilters = useMemo(
    () => ({
      search: "",
      contact: "",
      source: "",
      project_id: "",
      assignee: "all",
      status: "all",
      disposition: "all",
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

  const [bulkAction, setBulkAction] = useState("assign");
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
    amount: "",
    remark: "",
    serial_number: "",
    customFields: {},
  });
  const [savingEdit, setSavingEdit] = useState(false);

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
    if (Array.isArray(eligibleAssignees)) {
      return eligibleAssignees;
    }
    return teamUsers || [];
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

  function openEditView(lead) {
    if (!lead) return;
    const cf = getCustomFields(lead);
    const mappedCustom = {};
    for (const item of callFields || []) {
      if (item?.field_key) {
        mappedCustom[item.field_key] = getLeadFieldValue(lead, item.field_key);
      }
    }
    setEditingLead(lead);
    setEditForm({
      name: lead.name || "",
      phone: lead.phone || "",
      email: lead.email || "",
      source: lead.source || "",
      status: lead.status || "new",
      disposition: lead.disposition || "",
      amount: String(getLeadFieldValue(lead, "amount") || ""),
      remark: String(getLeadFieldValue(lead, "remark") || lead.notes || ""),
      serial_number: String(getLeadFieldValue(lead, "serial_number") || ""),
      customFields: { ...cf, ...mappedCustom },
    });
  }

  async function handleSaveEditedLead(e) {
    e.preventDefault();
    if (!editingLead?.id) return;
    setSavingEdit(true);
    try {
      const mergedCustom = {
        ...getCustomFields(editingLead),
        ...editForm.customFields,
        ...(editForm.amount !== "" ? { amount: editForm.amount } : {}),
        ...(editForm.remark !== "" ? { remark: editForm.remark } : {}),
        ...(editForm.serial_number !== "" ? { serial_number: editForm.serial_number } : {}),
      };

      const patchPayload = {
        name: editForm.name.trim() || editingLead.name,
        phone: editForm.phone.trim() || editingLead.phone,
        email: editForm.email.trim() || null,
        source: editForm.source.trim() || null,
        status: editForm.status || "new",
        disposition: editForm.disposition || null,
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
      onNotify?.(`Updated details for ${patchPayload.name || patchPayload.phone}.`);
      setEditingLead(null);
      await onReload?.();
    } finally {
      setSavingEdit(false);
    }
  }

  function handleCallRowClick(lead) {
    if (!lead) return;
    if (typeof onStartProspectCall === "function") {
      onStartProspectCall(lead);
      return;
    }
    if (typeof onDialLead === "function") {
      onDialLead(lead);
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
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleLeads.map((l) => l.id)])));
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
            status: "contacted",
          });
          if (!res.ok) {
            onNotify?.(res.data?.error || "Failed to update disposition.");
            return;
          }
          onPatchLeads?.(selectedIds, {
            disposition: bulkDisposition,
            status: "contacted",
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
    downloadFilteredCsv(filteredLeads, userById, projectById);
    onNotify?.(`Downloaded CSV for ${filteredLeads.length} prospect(s).`);
  }

  if (editingLead) {
    const editableCustomFields = (callFields || []).filter(
      (cf) => !["amount", "remark", "serial_number"].includes(cf?.field_key)
    );
    const fixedUploadType = getUploadTypeLabel(editingLead);
    const fixedCreatedAt = formatCreatedDateTime(editingLead);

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
              Edit Prospect — {editingLead.name || editingLead.phone}
            </h3>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              Update prospect fields below and save to return to Prospects Browse.
            </div>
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
                onChange={(e) => setEditForm((f) => ({ ...f, disposition: e.target.value }))}
                style={filterInputStyle}
              >
                <option value="">-- None --</option>
                {(dispositions || []).map((d) => (
                  <option key={d.id || d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>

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
                      onChange={(e) => setDraftFilters((f) => ({ ...f, assignee: e.target.value }))}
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
                      onChange={(e) => setDraftFilters((f) => ({ ...f, project_id: e.target.value }))}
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
                    onChange={(e) => setDraftFilters((f) => ({ ...f, createdFrom: e.target.value }))}
                    style={filterInputStyle}
                  />
                </label>

                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Created To
                  <input
                    type="date"
                    value={draftFilters.createdTo}
                    onChange={(e) => setDraftFilters((f) => ({ ...f, createdTo: e.target.value }))}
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
                      {(dispositions || []).map((d) => (
                        <option key={d.id || d.name} value={d.name}>
                          {d.name}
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
                  <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={draftFilters.onlyFreshCalls}
                      onChange={(e) =>
                        setDraftFilters((f) => ({ ...f, onlyFreshCalls: e.target.checked }))
                      }
                    />
                    Only Fresh Leads (Uncalled)
                  </label>

                  <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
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
            <tr style={{ background: "#f8fafc", textAlign: "left", color: "#0f172a" }}>
              {!isAgent && (
                <th style={{ width: 38, textAlign: "center" }}>
                  <input
                    type="checkbox"
                    aria-label="Select all visible prospects"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    style={{ cursor: "pointer" }}
                  />
                </th>
              )}
              <th>Customer</th>
              <th>Phone</th>
              <th>Amount</th>
              <th>Remark</th>
              <th>Serial</th>
              <th>Assigned To</th>
              <th>Status</th>
              <th>Disposition</th>
              <th style={{ textAlign: "center" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleLeads.map((lead) => {
              const hidePhone = Boolean(projectById[lead.project_id]?.hide_phone_numbers);
              const assignee = userById[lead.assigned_to];
              const amountVal = getLeadFieldValue(lead, "amount");
              const remarkVal = getLeadFieldValue(lead, "remark") || lead.notes;
              const serialVal = getLeadFieldValue(lead, "serial_number");
              const isSelected = selectedIds.includes(lead.id);
              const badgeStyle = getStatusBadgeStyle(lead.status);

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
                  <td>{lead.disposition || "—"}</td>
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
              <option value="assign">Assign / Change Handler</option>
              <option value="disposition">Update Disposition</option>
              <option value="delete">Delete Selected (Permanent)</option>
            </select>

            {bulkAction === "assign" && (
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
                {(dispositions || []).map((d) => (
                  <option key={d.id || d.name} value={d.name}>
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

            {bulkAction === "assign" && allocationUsers.length === 0 && (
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
