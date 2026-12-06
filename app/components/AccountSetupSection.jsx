"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import {
  ALL_WORKSPACE_TABS,
  ROLE_DEFAULT_TABS,
  resolveVisibleTabsForProfile,
} from "@/app/page";
import {
  GLOBAL_STAFF_ROLES,
  GRANULAR_PERMISSIONS,
  hasPermission,
  isGlobalStaffProfile,
  resolveGranularPermissions,
} from "@/lib/accessControl";
import TeamLicensesSection from "@/app/components/TeamLicensesSection";
import TransactionSection from "@/app/components/TransactionSection";
import TenantsSection from "@/app/components/TenantsSection";

const ADMIN_ROLES = new Set([
  "super_admin",
  "tenant_admin",
  "admin",
  "billing",
  "billing_admin",
  "support",
  "noc",
  "provisioning",
  "platform_ops",
]);

const INTERNAL_PROFILES = [
  {
    role: "billing",
    label: "Billing User (Global All-Tenant Billing)",
    description:
      "Global access across all tenants. Configure payment validation/approval, reports, or other pages/options.",
    defaultTabs: ["Account Setup", "Reports", "Profile"],
  },
  {
    role: "noc",
    label: "NOC (Support Team) (Global All-Tenant Support & Reports)",
    description:
      "Global access across all tenants. Grant or restrict reports, prospect browse, or specific pages/settings.",
    defaultTabs: ["Reports", "Campaigns", "Profile"],
  },
  {
    role: "provisioning",
    label: "Provisioning User (Global All-Tenant Setup)",
    description:
      "Global access across all tenants. Grant or restrict setup, prospect/campaign settings, or tabs.",
    defaultTabs: ["Account Setup", "Campaigns", "Profile"],
  },
];

const DEFAULT_GLOBAL_SETTINGS = {
  dispositions: [
    {
      name: "Connected",
      requires_followup: false,
      secondary_options: ["Interested", "Callback Requested"],
    },
    {
      name: "Follow Up",
      requires_followup: true,
      secondary_options: ["Morning", "Evening"],
    },
    {
      name: "Not Reachable",
      requires_followup: false,
      secondary_options: ["Switched Off", "No Answer"],
    },
    {
      name: "Close",
      requires_followup: false,
      secondary_options: ["Converted", "Not Interested"],
    },
  ],
  forms: [
    {
      id: "global-form-default",
      name: "Call Outcome Form",
      linked_dispositions: ["Connected", "Follow Up"],
      fields: [
        {
          key: "reason_or_notes",
          label: "Reason / Call Summary",
          field_type: "text",
          options: [],
        },
      ],
    },
  ],
  whatsapp_templates: [
    {
      id: "global-wa-default",
      name: "Standard Follow-Up Template",
      body: "Hello {{name}}, following up regarding your inquiry with {{campaign_name}}. Please let us know a convenient time to connect.",
    },
  ],
  call_fields: [
    {
      field_key: "city",
      label: "City",
      field_type: "text",
      options: [],
      is_editable: true,
      is_displayed: true,
    },
    {
      field_key: "remark",
      label: "Remark",
      field_type: "text",
      options: [],
      is_editable: true,
      is_displayed: true,
    },
  ],
};

function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString();
}

function getLicenseValidityStatus(period) {
  const now = Date.now();
  const start = period?.starts_at ? new Date(period.starts_at).getTime() : 0;
  const end = period?.ends_at ? new Date(period.ends_at).getTime() : 0;
  if (end && end < now) return { label: "Expired", tone: "expired" };
  if (start && start > now) return { label: "Scheduled", tone: "scheduled" };
  return { label: "Active", tone: "active" };
}

function getRemainingDays(endsAt) {
  if (!endsAt) return "—";
  const diffMs = new Date(endsAt).getTime() - Date.now();
  if (diffMs <= 0) return "0 days";
  return `${Math.ceil(diffMs / (1000 * 60 * 60 * 24))} days left`;
}

function resolveTenantNameFromRecord(item, tenants = []) {
  if (item?.tenant_name) return item.tenant_name;
  const matched = (tenants || []).find(
    (t) => String(t.id) === String(item?.tenant_id)
  );
  if (matched?.name) return matched.name;
  const reasonStr = String(item?.reason || "");
  const parenMatch = reasonStr.match(/\(([^()]+)\)/);
  if (parenMatch?.[1]) return parenMatch[1];
  if (
    String(item?.tenant_id || "").toLowerCase() ===
    "1d6f9b9e-5a55-4352-a8c2-f5b51c74827e"
  ) {
    return "Simple2call";
  }
  return item?.tenant_id
    ? `Tenant (${String(item.tenant_id).slice(0, 8)})`
    : "Global / Unassigned";
}

function resolveApproverDisplay(item, { isCustomerView = false } = {}) {
  const explicitDisplay = String(item?.approved_by_display || "").trim();
  const approverName = String(
    item?.approved_by_name || item?.approved_by_email || ""
  ).trim();
  const approverUserId = String(item?.approved_by_user_id || "").trim();
  const approverRole = String(
    item?.approved_by_role || item?.approver_role || ""
  )
    .trim()
    .toLowerCase();
  const approverId = String(
    item?.approved_by_id ||
      item?.approved_by ||
      item?.changed_by_id ||
      item?.changed_by ||
      ""
  ).trim();
  const reason = String(item?.reason || "");

  const isBillingApprover =
    approverRole === "billing" ||
    approverRole === "billing_admin" ||
    /billing/i.test(explicitDisplay) ||
    /billing/i.test(reason);

  const isSuperAdminApprover =
    approverRole === "super_admin" ||
    /super\s*admin/i.test(explicitDisplay) ||
    /super\s*admin/i.test(reason);

  if (isCustomerView) {
    if (isBillingApprover) return "Approved by Billing Admin";
    if (isSuperAdminApprover) return "Approved by Super Admin";
    if (/noc|support/i.test(reason)) return "Approved by NOC (Support Team)";
    if (/trial/i.test(reason)) return "System Trial";
    return explicitDisplay || approverName || "—";
  }

  const roleTitle = isBillingApprover
    ? "Billing"
    : isSuperAdminApprover
    ? "Super Admin"
    : approverRole || (explicitDisplay ? "Admin" : "");

  const idPart = approverUserId || approverId;
  if (roleTitle && approverName && idPart) {
    return `${roleTitle} — ${approverName} (ID: ${idPart})`;
  }
  if (roleTitle && idPart) {
    return `${roleTitle} (ID: ${idPart})`;
  }
  if (explicitDisplay) {
    return idPart && !explicitDisplay.includes(idPart)
      ? `${explicitDisplay} (ID: ${idPart})`
      : explicitDisplay;
  }
  if (approverName && idPart) {
    return `${approverName} (ID: ${idPart})`;
  }
  if (idPart) return `ID: ${idPart}`;
  if (roleTitle) return roleTitle;
  if (/trial/i.test(reason)) return "System Trial";
  return "—";
}

function formatKycApproverCell(item, viewerIsPrivileged) {
  const statusVal = String(item?.status || "").toLowerCase();
  if (!["approved", "verified"].includes(statusVal)) {
    return statusVal === "rejected" ? "Rejected" : "Pending approval";
  }

  const roleRaw = String(item?.approved_by_role || "").toLowerCase();
  const deptLabel =
    item?.approved_by_department ||
    (roleRaw === "super_admin"
      ? "Super Admin"
      : roleRaw === "billing" || roleRaw === "billing_admin"
      ? "Billing"
      : item?.approved_by_role || "Billing");

  if (!viewerIsPrivileged) {
    return deptLabel;
  }

  const name = item?.approved_by_name || "Approved";
  const userId = item?.approved_by_user_id || item?.approved_by || "—";
  return `${name} · ID: ${userId} · ${deptLabel}`;
}

export default function AccountSetupSection({
  session,
  profile,
  initialSubTab = "",
  tenants = [],
  selectedTenantScope = "",
  onChangeTenantScope,
  teamUsers = [],
  globalStaffUsers = [],
  licenseSummary = { total_seats: 0, used_seats: 0, available_seats: 0 },
  licenseHistory = [],
  onReload,
  onNotify,
}) {
  const isAdmin = ADMIN_ROLES.has(profile?.role);
  const isSuperAdmin = profile?.role === "super_admin";
  const isGlobalStaff = isGlobalStaffProfile(profile);
  const isAuditViewer = isSuperAdmin || isGlobalStaff;
  const isCustomerView = !isAuditViewer;

  const canViewTenants = isSuperAdmin || hasPermission(profile, "manage_tenants");
  const canViewLicenses = isSuperAdmin || hasPermission(profile, "manage_licenses");
  const canApprovePayments =
    isSuperAdmin || hasPermission(profile, "approve_payments");

  const visibleSubTabs = useMemo(() => {
    if (isSuperAdmin) {
      return [
        { id: "tenants_licenses", label: "Tenants & Licenses" },
        { id: "global_settings", label: "Global Settings (New Campaigns)" },
        { id: "internal_access", label: "Global Staff & Access Control" },
        { id: "user_config", label: "Tenant User Configuration" },
        { id: "license_history", label: "License History" },
        { id: "payment", label: "Payment" },
        { id: "kyc", label: "KYC" },
      ];
    }

    if (isGlobalStaff) {
      const tabs = [];
      if (canViewTenants) {
        tabs.push({ id: "tenants_licenses", label: "Tenants & Licenses" });
      }
      if (canViewLicenses) {
        tabs.push({ id: "license_history", label: "License History" });
      }
      if (canApprovePayments || profile?.role === "billing") {
        tabs.push({ id: "payment", label: "Payment (All Tenants)" });
      }
      tabs.push({ id: "kyc", label: "KYC" });
      return tabs;
    }

    return [
      { id: "user_config", label: "User Configuration" },
      { id: "license_history", label: "License History" },
      { id: "payment", label: "Payment" },
      { id: "kyc", label: "KYC" },
    ];
  }, [
    isSuperAdmin,
    isGlobalStaff,
    canViewTenants,
    canViewLicenses,
    canApprovePayments,
    profile?.role,
  ]);

  const [activeSubTab, setActiveSubTab] = useState(
    initialSubTab && visibleSubTabs.some((t) => t.id === initialSubTab)
      ? initialSubTab
      : visibleSubTabs[0]?.id || "user_config"
  );
  const [historySearch, setHistorySearch] = useState("");
  const [historyFilter, setHistoryFilter] = useState("all");
  const [historyTenantFilter, setHistoryTenantFilter] = useState("all");

  const [pendingPaymentCount, setPendingPaymentCount] = useState(0);

  // Super Admin Global Campaign Defaults (applies to newly created campaigns only)
  const [globalSection, setGlobalSection] = useState("dispositions");
  const [globalDispositions, setGlobalDispositions] = useState(
    DEFAULT_GLOBAL_SETTINGS.dispositions
  );
  const [newDispName, setNewDispName] = useState("");
  const [newDispFollowUp, setNewDispFollowUp] = useState(false);
  const [newDispSecondary, setNewDispSecondary] = useState("");
  const [editingDispIndex, setEditingDispIndex] = useState(null);

  const [globalForms, setGlobalForms] = useState(DEFAULT_GLOBAL_SETTINGS.forms);
  const [newFormName, setNewFormName] = useState("");
  const [newFormReasons, setNewFormReasons] = useState("");
  const [newFormFieldLabel, setNewFormFieldLabel] = useState("");
  const [newFormFieldType, setNewFormFieldType] = useState("text");
  const [editingFormIndex, setEditingFormIndex] = useState(null);

  const [globalWaTemplates, setGlobalWaTemplates] = useState(
    DEFAULT_GLOBAL_SETTINGS.whatsapp_templates
  );
  const [newWaName, setNewWaName] = useState("");
  const [newWaBody, setNewWaBody] = useState("");
  const [editingWaIndex, setEditingWaIndex] = useState(null);

  const [globalCallFields, setGlobalCallFields] = useState(
    DEFAULT_GLOBAL_SETTINGS.call_fields
  );
  const [newCfLabel, setNewCfLabel] = useState("");
  const [newCfKey, setNewCfKey] = useState("");
  const [newCfType, setNewCfType] = useState("text");
  const [editingCfIndex, setEditingCfIndex] = useState(null);
  const [savingGlobalDefaults, setSavingGlobalDefaults] = useState(false);

  // Super Admin global staff & granular access state
  const [selectedStaffId, setSelectedStaffId] = useState("");
  const [staffForm, setStaffForm] = useState({
    user_id: "",
    full_name: "",
    email: "",
    password: "",
    role: "billing",
    visible_tabs: [
      ...(ROLE_DEFAULT_TABS.billing || ["Account Setup", "Reports", "Profile"]),
    ],
    capabilities: resolveGranularPermissions({ role: "billing" }),
  });
  const [savingStaff, setSavingStaff] = useState(false);

  // KYC state
  const [kycTenantSearch, setKycTenantSearch] = useState("");
  const [kycTenantId, setKycTenantId] = useState(
    selectedTenantScope || profile?.tenant_id || ""
  );
  const [legalName, setLegalName] = useState("");
  const [panNumber, setPanNumber] = useState("");
  const [gstin, setGstin] = useState("");
  const [kycFile, setKycFile] = useState(null);
  const [kycRecord, setKycRecord] = useState(null);
  const [kycSubmissions, setKycSubmissions] = useState([]);
  const [kycStatusFilter, setKycStatusFilter] = useState("all");
  const [kycSearchQuery, setKycSearchQuery] = useState("");
  const [kycLoading, setKycLoading] = useState(false);
  const [kycSaving, setKycSaving] = useState(false);
  const [kycActionId, setKycActionId] = useState("");
  const [kycError, setKycError] = useState("");

  useEffect(() => {
    if (initialSubTab && visibleSubTabs.some((t) => t.id === initialSubTab)) {
      setActiveSubTab(initialSubTab);
    }
  }, [initialSubTab, visibleSubTabs]);

  useEffect(() => {
    if (!visibleSubTabs.some((t) => t.id === activeSubTab)) {
      setActiveSubTab(visibleSubTabs[0]?.id || "user_config");
    }
  }, [visibleSubTabs, activeSubTab]);

  useEffect(() => {
    if (!isGlobalStaff && selectedTenantScope) {
      setKycTenantId(selectedTenantScope);
    } else if (!isGlobalStaff && profile?.tenant_id && !kycTenantId) {
      setKycTenantId(profile.tenant_id);
    }
  }, [isGlobalStaff, selectedTenantScope, profile?.tenant_id, kycTenantId]);

  const loadGlobalDefaults = useCallback(async () => {
    if (!isSuperAdmin) return;
    if (typeof window !== "undefined") {
      try {
        const cached = window.localStorage.getItem("s2c_global_campaign_defaults");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed.dispositions)) setGlobalDispositions(parsed.dispositions);
          if (Array.isArray(parsed.forms)) setGlobalForms(parsed.forms);
          if (Array.isArray(parsed.whatsapp_templates))
            setGlobalWaTemplates(parsed.whatsapp_templates);
          if (Array.isArray(parsed.call_fields)) setGlobalCallFields(parsed.call_fields);
        }
      } catch {
        // ignore storage parse error
      }
    }

    if (!session?.access_token) return;
    const res = await safeJsonFetch("/api/call-config?scope=global_defaults", {
      cache: "no-store",
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    if (res.ok && res.data?.global_defaults) {
      const gd = res.data.global_defaults;
      if (Array.isArray(gd.dispositions) && gd.dispositions.length > 0) {
        setGlobalDispositions(gd.dispositions);
      }
      if (Array.isArray(gd.forms) && gd.forms.length > 0) {
        setGlobalForms(gd.forms);
      }
      if (Array.isArray(gd.whatsapp_templates) && gd.whatsapp_templates.length > 0) {
        setGlobalWaTemplates(gd.whatsapp_templates);
      }
      if (Array.isArray(gd.call_fields) && gd.call_fields.length > 0) {
        setGlobalCallFields(gd.call_fields);
      }
    }
  }, [isSuperAdmin, session?.access_token]);

  useEffect(() => {
    if (isSuperAdmin && activeSubTab === "global_settings") {
      loadGlobalDefaults();
    }
  }, [isSuperAdmin, activeSubTab, loadGlobalDefaults]);

  async function handleSaveGlobalDefaults(e) {
    e?.preventDefault?.();
    if (!isSuperAdmin) return;
    setSavingGlobalDefaults(true);
    try {
      setEditingDispIndex(null);
      setEditingFormIndex(null);
      setEditingWaIndex(null);
      setEditingCfIndex(null);

      const payload = {
        scope: "global_defaults",
        dispositions: globalDispositions,
        forms: globalForms,
        whatsapp_templates: globalWaTemplates,
        call_fields: globalCallFields,
      };

      if (typeof window !== "undefined") {
        window.localStorage.setItem(
          "s2c_global_campaign_defaults",
          JSON.stringify(payload)
        );
      }

      if (session?.access_token) {
        const res = await safeJsonFetch("/api/call-config", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          onNotify?.(
            res.data?.error || "Failed to save Global Campaign Settings."
          );
          return;
        }
      }

      onNotify?.(
        "Saved Global Campaign Settings. Newly created campaigns across tenants will inherit these defaults; existing and copied campaigns remain unchanged."
      );
    } finally {
      setSavingGlobalDefaults(false);
    }
  }

  function handleAddGlobalDisposition(e) {
    e.preventDefault();
    const name = newDispName.trim();
    if (!name) return;
    const secondaryOptions = newDispSecondary
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    setGlobalDispositions((prev) => [
      ...prev,
      {
        name,
        requires_followup: Boolean(newDispFollowUp),
        secondary_options: secondaryOptions,
      },
    ]);
    setNewDispName("");
    setNewDispFollowUp(false);
    setNewDispSecondary("");
  }

  function handleAddGlobalForm(e) {
    e.preventDefault();
    const name = newFormName.trim();
    const fieldLabel = newFormFieldLabel.trim() || "Notes / Reason";
    if (!name) return;
    const linked = newFormReasons
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const fieldKey = fieldLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
    setGlobalForms((prev) => [
      ...prev,
      {
        id: `global-form-${Date.now()}`,
        name,
        linked_dispositions: linked,
        fields: [
          {
            key: fieldKey || "custom_note",
            label: fieldLabel,
            field_type: newFormFieldType,
            options: [],
          },
        ],
      },
    ]);
    setNewFormName("");
    setNewFormReasons("");
    setNewFormFieldLabel("");
    setNewFormFieldType("text");
  }

  function handleAddGlobalWaTemplate(e) {
    e.preventDefault();
    const name = newWaName.trim();
    const body = newWaBody.trim();
    if (!name || !body) return;
    setGlobalWaTemplates((prev) => [
      ...prev,
      { id: `global-wa-${Date.now()}`, name, body },
    ]);
    setNewWaName("");
    setNewWaBody("");
  }

  function handleAddGlobalCallField(e) {
    e.preventDefault();
    const label = newCfLabel.trim();
    if (!label) return;
    const key = (
      newCfKey.trim() ||
      label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "")
    );
    setGlobalCallFields((prev) => [
      ...prev,
      {
        field_key: key || `field_${Date.now()}`,
        label,
        field_type: newCfType,
        options: [],
        is_editable: true,
        is_displayed: true,
      },
    ]);
    setNewCfLabel("");
    setNewCfKey("");
    setNewCfType("text");
  }

  const matchingTenantsForKyc = useMemo(() => {
    const q = kycTenantSearch.trim().toLowerCase();
    const list = Array.isArray(tenants) ? tenants : [];
    if (!q) return list;
    return list.filter((t) => {
      const name = String(t.name || "").toLowerCase();
      const id = String(t.id || "").toLowerCase();
      const pan = String(t.pan_number || "").toLowerCase();
      return name.includes(q) || id.includes(q) || pan.includes(q);
    });
  }, [tenants, kycTenantSearch]);

  const globalStaffList = useMemo(() => {
    const source =
      Array.isArray(globalStaffUsers) && globalStaffUsers.length > 0
        ? globalStaffUsers
        : teamUsers || [];
    return source.filter((u) => GLOBAL_STAFF_ROLES.has(u.role));
  }, [globalStaffUsers, teamUsers]);

  const pendingKycCount = useMemo(() => {
    return (kycSubmissions || []).filter((item) =>
      ["pending", "submitted"].includes(
        String(item?.status || "").toLowerCase()
      )
    ).length;
  }, [kycSubmissions]);

  const filteredKycSubmissions = useMemo(() => {
    const q = kycSearchQuery.trim().toLowerCase();
    return (kycSubmissions || []).filter((item) => {
      const st = String(item?.status || "pending").toLowerCase();
      if (
        kycStatusFilter === "pending" &&
        !["pending", "submitted"].includes(st)
      ) {
        return false;
      }
      if (
        kycStatusFilter === "approved" &&
        !["approved", "verified"].includes(st)
      ) {
        return false;
      }
      if (kycStatusFilter === "rejected" && st !== "rejected") {
        return false;
      }
      if (!q) return true;
      const tenantName = resolveTenantNameFromRecord(item, tenants);
      return [
        tenantName,
        item?.legal_name,
        item?.pan_number,
        item?.gstin,
        item?.approved_by_name,
        item?.approved_by_user_id,
        item?.approved_by_department,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [kycSubmissions, kycStatusFilter, kycSearchQuery, tenants]);

  function handleSelectProfileTemplate(roleKey) {
    const defaults =
      ROLE_DEFAULT_TABS[roleKey] ||
      (roleKey === "noc" || roleKey === "support"
        ? ["Reports", "Campaigns", "Profile"]
        : ["Account Setup", "Reports", "Profile"]);
    setStaffForm((prev) => ({
      ...prev,
      role: roleKey,
      visible_tabs: [...defaults],
      capabilities: resolveGranularPermissions({ role: roleKey }),
    }));
  }

  function handleLoadExistingStaff(userId) {
    setSelectedStaffId(userId);
    if (!userId) {
      handleSelectProfileTemplate("billing");
      setStaffForm((prev) => ({
        ...prev,
        user_id: "",
        full_name: "",
        email: "",
        password: "",
      }));
      return;
    }
    const found = globalStaffList.find((u) => String(u.id) === String(userId));
    if (!found) return;
    const resolvedTabs = resolveVisibleTabsForProfile(found);
    setStaffForm({
      user_id: found.user_id || "",
      full_name: found.full_name || "",
      email: found.email || "",
      password: "",
      role: GLOBAL_STAFF_ROLES.has(found.role) ? found.role : "billing",
      visible_tabs: resolvedTabs,
      capabilities: resolveGranularPermissions(found),
    });
  }

  async function handleSaveGlobalStaff(e) {
    e.preventDefault();
    if (!session?.access_token || !isSuperAdmin) return;
    setSavingStaff(true);
    try {
      const hiddenTabs = ALL_WORKSPACE_TABS.filter(
        (t) => !staffForm.visible_tabs.includes(t)
      );
      const permissionsPayload = {
        visible_tabs: staffForm.visible_tabs,
        hidden_tabs: hiddenTabs,
        global_scope: true,
        capabilities: { ...staffForm.capabilities },
      };

      if (selectedStaffId) {
        const res = await safeJsonFetch("/api/tenant/users", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: selectedStaffId,
            full_name: staffForm.full_name.trim(),
            role: staffForm.role,
            tenant_id: null,
            visible_tabs: staffForm.visible_tabs,
            hidden_tabs: hiddenTabs,
            permissions: permissionsPayload,
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to update global staff access.");
          return;
        }
        onNotify?.(
          `Updated global ${staffForm.role} access for ${
            staffForm.full_name || staffForm.email
          }.`
        );
      } else {
        const res = await safeJsonFetch("/api/tenant/users", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            user_id: staffForm.user_id.trim(),
            full_name: staffForm.full_name.trim(),
            email: staffForm.email.trim().toLowerCase(),
            password: staffForm.password,
            role: staffForm.role,
            tenant_id: null,
            telephony_type: "mobile",
            phone_number: "",
            visible_tabs: staffForm.visible_tabs,
            hidden_tabs: hiddenTabs,
            permissions: permissionsPayload,
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to create global staff user.");
          return;
        }
        setStaffForm({
          user_id: "",
          full_name: "",
          email: "",
          password: "",
          role: staffForm.role,
          visible_tabs: [...staffForm.visible_tabs],
          capabilities: { ...staffForm.capabilities },
        });
        onNotify?.(
          `Created global ${staffForm.role} user with all-tenant scope and selected access.`
        );
      }
      await onReload?.();
    } finally {
      setSavingStaff(false);
    }
  }

  const loadKyc = useCallback(async () => {
    if (!session?.access_token || !isAdmin) return;
    setKycLoading(true);
    setKycError("");
    try {
      const params = new URLSearchParams();
      if (isAuditViewer) {
        params.set("scope", "global");
      }
      if (kycTenantId) {
        params.set("tenant_id", kycTenantId);
      }
      const qs = params.toString() ? `?${params.toString()}` : "";
      const res = await safeJsonFetch(`/api/kyc${qs}`, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        setKycError(res.data?.error || "Failed to load KYC details.");
        return;
      }
      const record = res.data?.kyc || null;
      setKycRecord(record);
      setKycSubmissions(
        Array.isArray(res.data?.kyc_list)
          ? res.data.kyc_list
          : Array.isArray(res.data?.submissions)
          ? res.data.submissions
          : record
          ? [record]
          : []
      );
      if (!isGlobalStaff || kycTenantId) {
        setLegalName(record?.legal_name || res.data?.tenant_name || "");
        setPanNumber(record?.pan_number || "");
        setGstin(record?.gstin || "");
      }
    } finally {
      setKycLoading(false);
    }
  }, [session?.access_token, isAdmin, isAuditViewer, isGlobalStaff, kycTenantId]);

  const loadBillingAlerts = useCallback(async () => {
    if (!session?.access_token || !isAuditViewer) return;
    const res = await safeJsonFetch("/api/transactions?scope=global", {
      cache: "no-store",
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    if (res.ok && Array.isArray(res.data?.transactions)) {
      const count = res.data.transactions.filter(
        (t) => String(t?.status || "").toLowerCase() === "pending"
      ).length;
      setPendingPaymentCount(count);
    }
  }, [session?.access_token, isAuditViewer]);

  useEffect(() => {
    if (activeSubTab === "kyc" || isAuditViewer) {
      loadKyc();
    }
    if (isAuditViewer) {
      loadBillingAlerts();
    }
  }, [activeSubTab, isAuditViewer, loadKyc, loadBillingAlerts]);

  async function handleKycDecision(kycItem, decision) {
    if (!session?.access_token || !kycItem) return;
    const targetId = kycItem.id || kycItem.tenant_id;
    setKycActionId(targetId);
    setKycError("");
    try {
      const res = await safeJsonFetch("/api/kyc", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: kycItem.id,
          tenant_id: kycItem.tenant_id,
          status: decision === "approve" ? "approved" : "rejected",
          action: decision,
          notify_tenant: true,
        }),
      });
      if (!res.ok) {
        const msg = res.data?.error || `Failed to ${decision} KYC.`;
        setKycError(msg);
        onNotify?.(msg);
        return;
      }
      const tenantLabel = resolveTenantNameFromRecord(kycItem, tenants);
      onNotify?.(
        `KYC ${
          decision === "approve" ? "approved" : "rejected"
        } for ${tenantLabel}. Tenant user will be notified.`
      );
      await loadKyc();
      await onReload?.();
    } finally {
      setKycActionId("");
    }
  }

  const historyTenantOptions = useMemo(() => {
    const map = new Map();
    for (const item of Array.isArray(licenseHistory) ? licenseHistory : []) {
      const label = resolveTenantNameFromRecord(item, tenants);
      const key = String(item.tenant_id || label);
      map.set(key, label);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [licenseHistory, tenants]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return (Array.isArray(licenseHistory) ? licenseHistory : []).filter(
      (item) => {
        const status = getLicenseValidityStatus(item);
        if (historyFilter !== "all" && status.tone !== historyFilter) {
          return false;
        }
        const tenantName = resolveTenantNameFromRecord(item, tenants);
        const tenantKey = String(item.tenant_id || tenantName);
        if (
          historyTenantFilter !== "all" &&
          tenantKey !== historyTenantFilter
        ) {
          return false;
        }
        if (!q) return true;
        const approverText = resolveApproverDisplay(item, {
          isCustomerView,
        });
        const hay = [
          tenantName,
          approverText,
          item.reason,
          item.id,
          item.tenant_id,
          item.seat_count,
        ]
          .filter((v) => v !== undefined && v !== null)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      }
    );
  }, [
    licenseHistory,
    historySearch,
    historyFilter,
    historyTenantFilter,
    tenants,
    isCustomerView,
  ]);

  async function handleSaveKyc(e) {
    e.preventDefault();
    if (!session?.access_token) return;
    const effectiveTenantId = isGlobalStaff
      ? kycTenantId
      : kycTenantId || profile?.tenant_id || "";
    if (!effectiveTenantId) {
      setKycError("Please select or search a tenant before saving KYC details.");
      return;
    }

    setKycSaving(true);
    setKycError("");
    try {
      const fd = new FormData();
      fd.append("tenant_id", effectiveTenantId);
      fd.append("legal_name", legalName.trim());
      fd.append("pan_number", panNumber.trim().toUpperCase());
      fd.append("gstin", gstin.trim().toUpperCase());
      if (isGlobalStaff) {
        fd.append("entry_mode", "manual_reference_by_billing");
      }
      if (kycFile) {
        fd.append("file", kycFile);
      }

      const res = await fetch("/api/kyc", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error || "Failed to save KYC details.";
        setKycError(msg);
        onNotify?.(msg);
        return;
      }

      setKycFile(null);
      setKycRecord(data.kyc || null);
      if (isGlobalStaff) {
        setKycTenantId("");
        setKycTenantSearch("");
        setLegalName("");
        setPanNumber("");
        setGstin("");
      }
      onNotify?.(
        isGlobalStaff
          ? "Manual reference KYC saved for the selected tenant."
          : "KYC details and PAN document saved."
      );
      await loadKyc();
      await onReload?.();
    } catch (err) {
      const msg = err?.message || "Failed to save KYC details.";
      setKycError(msg);
      onNotify?.(msg);
    } finally {
      setKycSaving(false);
    }
  }

  if (!isAdmin) {
    return (
      <div
        style={{
          padding: 20,
          borderRadius: 10,
          border: "1px solid #fecaca",
          background: "#fef2f2",
          color: "#991b1b",
          fontSize: 13,
          fontWeight: 600,
        }}
      >
        Account Setup is available to administrators only.
      </div>
    );
  }

  return (
    <section style={{ display: "grid", gap: 16 }}>
      {isAuditViewer && (pendingPaymentCount > 0 || pendingKycCount > 0) && (
        <div
          style={{
            padding: "12px 16px",
            borderRadius: 10,
            background: "#fffbeb",
            border: "1.5px solid #f59e0b",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            fontSize: 13,
          }}
        >
          <div
            style={{
              display: "flex",
              gap: 14,
              flexWrap: "wrap",
              alignItems: "center",
              color: "#92400e",
              fontWeight: 700,
            }}
          >
            {pendingPaymentCount > 0 && (
              <span>
                Payment Pending Alert: {pendingPaymentCount} payment request(s)
                awaiting verification.
              </span>
            )}
            {pendingKycCount > 0 && (
              <span>
                KYC Pending Alert: {pendingKycCount} KYC submission(s) awaiting
                approval.
              </span>
            )}
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {pendingPaymentCount > 0 &&
              visibleSubTabs.some((t) => t.id === "payment") && (
                <button
                  type="button"
                  onClick={() => setActiveSubTab("payment")}
                  style={{
                    padding: "5px 11px",
                    borderRadius: 6,
                    border: "1px solid #d97706",
                    background: "#ffffff",
                    color: "#92400e",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Review Payments ({pendingPaymentCount})
                </button>
              )}
            {pendingKycCount > 0 &&
              visibleSubTabs.some((t) => t.id === "kyc") && (
                <button
                  type="button"
                  onClick={() => {
                    setKycStatusFilter("pending");
                    setActiveSubTab("kyc");
                  }}
                  style={{
                    padding: "5px 11px",
                    borderRadius: 6,
                    border: "1px solid #d97706",
                    background: "#ffffff",
                    color: "#92400e",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Review KYC ({pendingKycCount})
                </button>
              )}
          </div>
        </div>
      )}

      <div
        style={{
          padding: "16px 20px",
          borderRadius: 12,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          display: "grid",
          gap: 14,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 18, color: "#0f172a" }}>
              Account Setup
            </h2>
            <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
              {isSuperAdmin
                ? "Super Admin — Tenants & Licenses, Global Settings (New Campaigns), Global Staff & Access Control, Tenant User Configuration, License History, Payment, and KYC."
                : isGlobalStaff
                ? `Global ${
                    profile?.role === "noc"
                      ? "NOC (Support Team)"
                      : profile?.role?.toUpperCase()
                  } — All-tenant global scope with configured page & capability access.`
                : "Tenant Admin — User Configuration, License History, Payment, and KYC."}
            </p>
          </div>

          {!isGlobalStaff && (
            <div
              style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12 }}
            >
              <span
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "#f1f5f9",
                  border: "1px solid #cbd5e1",
                  fontWeight: 700,
                }}
              >
                Total Seats: {licenseSummary.total_seats ?? 0}
              </span>
              <span
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "#eff6ff",
                  border: "1px solid #bfdbfe",
                  color: "#1d4ed8",
                  fontWeight: 700,
                }}
              >
                Used: {licenseSummary.used_seats ?? 0}
              </span>
              <span
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "#f0fdf4",
                  border: "1px solid #bbf7d0",
                  color: "#15803d",
                  fontWeight: 700,
                }}
              >
                Available: {licenseSummary.available_seats ?? 0}
              </span>
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {visibleSubTabs.map((tab) => {
            const active = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id)}
                style={{
                  padding: "8px 14px",
                  borderRadius: 8,
                  border: active ? "1px solid #1d4ed8" : "1px solid #cbd5e1",
                  background: active ? "#1d4ed8" : "#f8fafc",
                  color: active ? "#ffffff" : "#334155",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Global Settings for New Campaigns — Super Admin only */}
      {activeSubTab === "global_settings" && isSuperAdmin && (
        <div
          style={{
            padding: 20,
            borderRadius: 12,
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
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: 16, color: "#0f172a" }}>
                Global Campaign Defaults (Applies to Newly Created Campaigns Only)
              </h3>
              <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
                Edit any disposition, form, WhatsApp template, or custom field and click Save Global Settings. Newly created campaigns immediately get these defaults; existing and copied campaigns remain untouched.
              </p>
            </div>

            <button
              type="button"
              disabled={savingGlobalDefaults}
              onClick={handleSaveGlobalDefaults}
              style={{
                padding: "8px 16px",
                borderRadius: 8,
                border: "1px solid #15803d",
                background: "#16a34a",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              {savingGlobalDefaults ? "Saving..." : "Save Global Settings"}
            </button>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {[
              { id: "dispositions", label: `Dispositions (${globalDispositions.length})` },
              { id: "forms", label: `Forms (${globalForms.length})` },
              {
                id: "whatsapp_templates",
                label: `WhatsApp Templates (${globalWaTemplates.length})`,
              },
              { id: "call_fields", label: `Custom Fields (${globalCallFields.length})` },
            ].map((sub) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => setGlobalSection(sub.id)}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: globalSection === sub.id ? "1px solid #0f172a" : "1px solid #cbd5e1",
                  background: globalSection === sub.id ? "#0f172a" : "#f8fafc",
                  color: globalSection === sub.id ? "#ffffff" : "#334155",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                {sub.label}
              </button>
            ))}
          </div>

          {globalSection === "dispositions" && (
            <div style={{ display: "grid", gap: 12 }}>
              <form
                onSubmit={handleAddGlobalDisposition}
                style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
              >
                <input
                  placeholder="Disposition name (e.g. Call Back)"
                  value={newDispName}
                  onChange={(e) => setNewDispName(e.target.value)}
                  required
                  style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                <input
                  placeholder="Secondary options (comma separated)"
                  value={newDispSecondary}
                  onChange={(e) => setNewDispSecondary(e.target.value)}
                  style={{
                    padding: "7px 10px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    minWidth: 220,
                  }}
                />
                <label style={{ fontSize: 12, fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={newDispFollowUp}
                    onChange={(e) => setNewDispFollowUp(e.target.checked)}
                  />{" "}
                  Requires Follow-Up
                </label>
                <button
                  type="submit"
                  style={{
                    padding: "7px 13px",
                    borderRadius: 6,
                    border: "1px solid #1d4ed8",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  + Add Disposition
                </button>
              </form>

              <div style={{ display: "grid", gap: 8 }}>
                {globalDispositions.map((d, idx) => {
                  const isEditing = editingDispIndex === idx;
                  return (
                    <div
                      key={`${d.name}-${idx}`}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 7,
                        border: "1px solid #e2e8f0",
                        background: "#f8fafc",
                        display: "grid",
                        gap: 8,
                        fontSize: 12.5,
                      }}
                    >
                      {isEditing ? (
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                          <input
                            value={d.name}
                            onChange={(e) =>
                              setGlobalDispositions((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, name: e.target.value } : row
                                )
                              )
                            }
                            style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          />
                          <input
                            value={(d.secondary_options || []).join(", ")}
                            onChange={(e) =>
                              setGlobalDispositions((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        secondary_options: e.target.value
                                          .split(",")
                                          .map((s) => s.trim())
                                          .filter(Boolean),
                                      }
                                    : row
                                )
                              )
                            }
                            placeholder="Secondary options (comma separated)"
                            style={{
                              padding: "6px 8px",
                              borderRadius: 6,
                              border: "1px solid #cbd5e1",
                              minWidth: 220,
                            }}
                          />
                          <label style={{ fontSize: 12, fontWeight: 600 }}>
                            <input
                              type="checkbox"
                              checked={Boolean(d.requires_followup)}
                              onChange={(e) =>
                                setGlobalDispositions((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, requires_followup: e.target.checked }
                                      : row
                                  )
                                )
                              }
                            />{" "}
                            Requires Follow-Up
                          </label>
                          <button
                            type="button"
                            onClick={() => setEditingDispIndex(null)}
                            style={{
                              padding: "4px 10px",
                              borderRadius: 5,
                              border: "1px solid #15803d",
                              background: "#16a34a",
                              color: "#ffffff",
                              fontSize: 11.5,
                              fontWeight: 700,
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
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 10,
                          }}
                        >
                          <div>
                            <strong>{d.name}</strong>
                            {d.requires_followup ? " · Follow-up required" : ""}
                            {(d.secondary_options || []).length > 0
                              ? ` · Sub: ${d.secondary_options.join(", ")}`
                              : ""}
                          </div>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              onClick={() => setEditingDispIndex(idx)}
                              style={{
                                padding: "3px 8px",
                                borderRadius: 5,
                                border: "1px solid #cbd5e1",
                                background: "#ffffff",
                                color: "#0f172a",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setGlobalDispositions((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                              style={{
                                padding: "3px 8px",
                                borderRadius: 5,
                                border: "1px solid #fecaca",
                                background: "#fef2f2",
                                color: "#b91c1c",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {globalSection === "forms" && (
            <div style={{ display: "grid", gap: 12 }}>
              <form
                onSubmit={handleAddGlobalForm}
                style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
              >
                <input
                  placeholder="Form name (e.g. Follow-Up Reason Form)"
                  value={newFormName}
                  onChange={(e) => setNewFormName(e.target.value)}
                  required
                  style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                <input
                  placeholder="Trigger dispositions/reasons (comma separated)"
                  value={newFormReasons}
                  onChange={(e) => setNewFormReasons(e.target.value)}
                  style={{
                    padding: "7px 10px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    minWidth: 230,
                  }}
                />
                <input
                  placeholder="Field label (e.g. Reason)"
                  value={newFormFieldLabel}
                  onChange={(e) => setNewFormFieldLabel(e.target.value)}
                  style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                <select
                  value={newFormFieldType}
                  onChange={(e) => setNewFormFieldType(e.target.value)}
                  style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                >
                  <option value="text">Text</option>
                  <option value="number">Number</option>
                  <option value="date">Date</option>
                </select>
                <button
                  type="submit"
                  style={{
                    padding: "7px 13px",
                    borderRadius: 6,
                    border: "1px solid #1d4ed8",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  + Add Form
                </button>
              </form>

              <div style={{ display: "grid", gap: 8 }}>
                {globalForms.map((fm, idx) => {
                  const isEditing = editingFormIndex === idx;
                  const firstField = fm.fields?.[0] || {
                    key: "reason_or_notes",
                    label: "Reason / Call Summary",
                    field_type: "text",
                    options: [],
                  };
                  return (
                    <div
                      key={fm.id || idx}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 7,
                        border: "1px solid #e2e8f0",
                        background: "#f8fafc",
                        display: "grid",
                        gap: 8,
                        fontSize: 12.5,
                      }}
                    >
                      {isEditing ? (
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                          <input
                            value={fm.name}
                            onChange={(e) =>
                              setGlobalForms((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, name: e.target.value } : row
                                )
                              )
                            }
                            style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          />
                          <input
                            value={(fm.linked_dispositions || []).join(", ")}
                            onChange={(e) =>
                              setGlobalForms((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        linked_dispositions: e.target.value
                                          .split(",")
                                          .map((s) => s.trim())
                                          .filter(Boolean),
                                      }
                                    : row
                                )
                              )
                            }
                            placeholder="Dispositions/reasons (comma separated)"
                            style={{
                              padding: "6px 8px",
                              borderRadius: 6,
                              border: "1px solid #cbd5e1",
                              minWidth: 220,
                            }}
                          />
                          <input
                            value={firstField.label}
                            onChange={(e) =>
                              setGlobalForms((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        fields: [
                                          { ...firstField, label: e.target.value },
                                          ...(row.fields || []).slice(1),
                                        ],
                                      }
                                    : row
                                )
                              )
                            }
                            placeholder="Field label"
                            style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          />
                          <select
                            value={firstField.field_type || "text"}
                            onChange={(e) =>
                              setGlobalForms((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        fields: [
                                          { ...firstField, field_type: e.target.value },
                                          ...(row.fields || []).slice(1),
                                        ],
                                      }
                                    : row
                                )
                              )
                            }
                            style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          >
                            <option value="text">Text</option>
                            <option value="number">Number</option>
                            <option value="date">Date</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => setEditingFormIndex(null)}
                            style={{
                              padding: "4px 10px",
                              borderRadius: 5,
                              border: "1px solid #15803d",
                              background: "#16a34a",
                              color: "#ffffff",
                              fontSize: 11.5,
                              fontWeight: 700,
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
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 10,
                          }}
                        >
                          <div>
                            <strong>{fm.name}</strong>
                            {(fm.linked_dispositions || []).length > 0
                              ? ` · For: ${fm.linked_dispositions.join(", ")}`
                              : " · All dispositions"}
                            {" · "}
                            Fields: {(fm.fields || []).map((f) => f.label).join(", ")}
                          </div>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              onClick={() => setEditingFormIndex(idx)}
                              style={{
                                padding: "3px 8px",
                                borderRadius: 5,
                                border: "1px solid #cbd5e1",
                                background: "#ffffff",
                                color: "#0f172a",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setGlobalForms((prev) => prev.filter((_, i) => i !== idx))
                              }
                              style={{
                                padding: "3px 8px",
                                borderRadius: 5,
                                border: "1px solid #fecaca",
                                background: "#fef2f2",
                                color: "#b91c1c",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {globalSection === "whatsapp_templates" && (
            <div style={{ display: "grid", gap: 12 }}>
              <form
                onSubmit={handleAddGlobalWaTemplate}
                style={{ display: "grid", gap: 8, maxWidth: 640 }}
              >
                <input
                  placeholder="Template name (e.g. Common Welcome Template)"
                  value={newWaName}
                  onChange={(e) => setNewWaName(e.target.value)}
                  required
                  style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                <textarea
                  rows={3}
                  placeholder="Template message body..."
                  value={newWaBody}
                  onChange={(e) => setNewWaBody(e.target.value)}
                  required
                  style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                <div>
                  <button
                    type="submit"
                    style={{
                      padding: "7px 13px",
                      borderRadius: 6,
                      border: "1px solid #1d4ed8",
                      background: "#2563eb",
                      color: "#ffffff",
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    + Add WhatsApp Template
                  </button>
                </div>
              </form>

              <div style={{ display: "grid", gap: 8 }}>
                {globalWaTemplates.map((tpl, idx) => {
                  const isEditing = editingWaIndex === idx;
                  return (
                    <div
                      key={tpl.id || idx}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 7,
                        border: "1px solid #e2e8f0",
                        background: "#f8fafc",
                        display: "grid",
                        gap: 8,
                        fontSize: 12.5,
                      }}
                    >
                      {isEditing ? (
                        <div style={{ display: "grid", gap: 8, maxWidth: 640 }}>
                          <input
                            value={tpl.name}
                            onChange={(e) =>
                              setGlobalWaTemplates((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, name: e.target.value } : row
                                )
                              )
                            }
                            style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          />
                          <textarea
                            rows={3}
                            value={tpl.body}
                            onChange={(e) =>
                              setGlobalWaTemplates((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, body: e.target.value } : row
                                )
                              )
                            }
                            style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          />
                          <div>
                            <button
                              type="button"
                              onClick={() => setEditingWaIndex(null)}
                              style={{
                                padding: "4px 10px",
                                borderRadius: 5,
                                border: "1px solid #15803d",
                                background: "#16a34a",
                                color: "#ffffff",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              Done
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "flex-start",
                            gap: 10,
                          }}
                        >
                          <div style={{ display: "grid", gap: 3 }}>
                            <strong>{tpl.name}</strong>
                            <span style={{ color: "#475569" }}>{tpl.body}</span>
                          </div>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              onClick={() => setEditingWaIndex(idx)}
                              style={{
                                padding: "3px 8px",
                                borderRadius: 5,
                                border: "1px solid #cbd5e1",
                                background: "#ffffff",
                                color: "#0f172a",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setGlobalWaTemplates((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                              style={{
                                padding: "3px 8px",
                                borderRadius: 5,
                                border: "1px solid #fecaca",
                                background: "#fef2f2",
                                color: "#b91c1c",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {globalSection === "call_fields" && (
            <div style={{ display: "grid", gap: 12 }}>
              <form
                onSubmit={handleAddGlobalCallField}
                style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
              >
                <input
                  placeholder="Field label (e.g. Company Name)"
                  value={newCfLabel}
                  onChange={(e) => setNewCfLabel(e.target.value)}
                  required
                  style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                <input
                  placeholder="Field key (optional)"
                  value={newCfKey}
                  onChange={(e) => setNewCfKey(e.target.value)}
                  style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                <select
                  value={newCfType}
                  onChange={(e) => setNewCfType(e.target.value)}
                  style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                >
                  <option value="text">Text</option>
                  <option value="number">Number</option>
                  <option value="date">Date</option>
                </select>
                <button
                  type="submit"
                  style={{
                    padding: "7px 13px",
                    borderRadius: 6,
                    border: "1px solid #1d4ed8",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  + Add Custom Field
                </button>
              </form>

              <div style={{ display: "grid", gap: 8 }}>
                {globalCallFields.map((cf, idx) => {
                  const isEditing = editingCfIndex === idx;
                  return (
                    <div
                      key={`${cf.field_key}-${idx}`}
                      style={{
                        padding: "10px 12px",
                        borderRadius: 7,
                        border: "1px solid #e2e8f0",
                        background: "#f8fafc",
                        display: "grid",
                        gap: 8,
                        fontSize: 12.5,
                      }}
                    >
                      {isEditing ? (
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                          <input
                            value={cf.label}
                            onChange={(e) =>
                              setGlobalCallFields((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, label: e.target.value } : row
                                )
                              )
                            }
                            style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          />
                          <input
                            value={cf.field_key || ""}
                            onChange={(e) =>
                              setGlobalCallFields((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, field_key: e.target.value } : row
                                )
                              )
                            }
                            style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          />
                          <select
                            value={cf.field_type || "text"}
                            onChange={(e) =>
                              setGlobalCallFields((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, field_type: e.target.value } : row
                                )
                              )
                            }
                            style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          >
                            <option value="text">Text</option>
                            <option value="number">Number</option>
                            <option value="date">Date</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => setEditingCfIndex(null)}
                            style={{
                              padding: "4px 10px",
                              borderRadius: 5,
                              border: "1px solid #15803d",
                              background: "#16a34a",
                              color: "#ffffff",
                              fontSize: 11.5,
                              fontWeight: 700,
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
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 10,
                          }}
                        >
                          <div>
                            <strong>{cf.label}</strong> <code>({cf.field_key})</code> ·{" "}
                            {cf.field_type}
                          </div>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              onClick={() => setEditingCfIndex(idx)}
                              style={{
                                padding: "3px 8px",
                                borderRadius: 5,
                                border: "1px solid #cbd5e1",
                                background: "#ffffff",
                                color: "#0f172a",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setGlobalCallFields((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                              style={{
                                padding: "3px 8px",
                                borderRadius: 5,
                                border: "1px solid #fecaca",
                                background: "#fef2f2",
                                color: "#b91c1c",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tenants & Licenses */}
      {activeSubTab === "tenants_licenses" && canViewTenants && (
        <TenantsSection
          session={session}
          profile={profile}
          tenants={tenants}
          selectedTenantScope={selectedTenantScope}
          onChangeTenantScope={onChangeTenantScope}
          onReload={onReload}
          onNotify={onNotify}
        />
      )}

      {/* Tenant User Configuration */}
      {activeSubTab === "user_config" && (
        <TeamLicensesSection
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          teamUsers={teamUsers.filter(
            (u) => !GLOBAL_STAFF_ROLES.has(u.role) && u.role !== "super_admin"
          )}
          licenseSummary={licenseSummary}
          licenseHistory={licenseHistory}
          onReload={onReload}
          onNotify={onNotify}
        />
      )}

      {/* License History & Validity */}
      {activeSubTab === "license_history" && (
        <div
          style={{
            padding: 20,
            borderRadius: 12,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            display: "grid",
            gap: 14,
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
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>
                License History &amp; Validity ({filteredHistory.length})
              </h3>
              <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
                {isAuditViewer
                  ? "Inspect tenant name, seat allocations, validity dates, approver details (ID, name & role), and receipt/tracking IDs."
                  : "Inspect your tenant seat allocations, validity dates, approval status, and receipt/tracking IDs."}
              </p>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {isAuditViewer && historyTenantOptions.length > 0 && (
                <select
                  value={historyTenantFilter}
                  onChange={(e) => setHistoryTenantFilter(e.target.value)}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    fontSize: 12,
                  }}
                >
                  <option value="all">All Tenants</option>
                  {historyTenantOptions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                name="license_history_search"
                autoComplete="off"
                placeholder="Search tenant, approver, receipt ID..."
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                  minWidth: 210,
                }}
              />
              <select
                value={historyFilter}
                onChange={(e) => setHistoryFilter(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                }}
              >
                <option value="all">All Validity States</option>
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="scheduled">Scheduled</option>
              </select>
            </div>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 13,
              }}
            >
              <thead>
                <tr
                  style={{
                    borderBottom: "1px solid #e2e8f0",
                    textAlign: "left",
                  }}
                >
                  <th style={{ padding: "8px 10px" }}>Tenant</th>
                  <th style={{ padding: "8px 10px" }}>Seats</th>
                  <th style={{ padding: "8px 10px" }}>Validity Status</th>
                  <th style={{ padding: "8px 10px" }}>Valid From</th>
                  <th style={{ padding: "8px 10px" }}>Valid Till</th>
                  <th style={{ padding: "8px 10px" }}>Remaining</th>
                  <th style={{ padding: "8px 10px" }}>
                    {isAuditViewer ? "Approved By (ID, Name & Role)" : "Approval"}
                  </th>
                  <th style={{ padding: "8px 10px" }}>License / Receipt Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ padding: 14, color: "#64748b" }}>
                      No license history entries match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map((item, idx) => {
                    const status = getLicenseValidityStatus(item);
                    const seats = Number(
                      item.seat_count ?? item.seats_added ?? 0
                    );
                    const tenantName = resolveTenantNameFromRecord(
                      item,
                      tenants
                    );
                    const approverLabel = resolveApproverDisplay(item, {
                      isCustomerView,
                    });
                    return (
                      <tr
                        key={item.id || idx}
                        style={{ borderBottom: "1px solid #f1f5f9" }}
                      >
                        <td style={{ padding: "8px 10px", fontWeight: 700 }}>
                          {tenantName}
                        </td>
                        <td style={{ padding: "8px 10px", fontWeight: 700 }}>
                          {seats >= 0 ? `+${seats}` : seats} seats
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          <span
                            style={{
                              padding: "2px 8px",
                              borderRadius: 999,
                              fontSize: 11,
                              fontWeight: 700,
                              background:
                                status.tone === "active"
                                  ? "#dcfce7"
                                  : status.tone === "expired"
                                  ? "#fee2e2"
                                  : "#fef9c3",
                              color:
                                status.tone === "active"
                                  ? "#166534"
                                  : status.tone === "expired"
                                  ? "#991b1b"
                                  : "#854d0e",
                            }}
                          >
                            {status.label}
                          </span>
                        </td>
                        <td style={{ padding: "8px 10px", fontSize: 12 }}>
                          {formatDateTime(item.starts_at)}
                        </td>
                        <td style={{ padding: "8px 10px", fontSize: 12 }}>
                          {formatDateTime(item.ends_at)}
                        </td>
                        <td
                          style={{
                            padding: "8px 10px",
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          {status.tone === "expired"
                            ? "Expired"
                            : getRemainingDays(item.ends_at)}
                        </td>
                        <td
                          style={{
                            padding: "8px 10px",
                            fontSize: 12,
                            fontWeight: 600,
                            color: "#0f172a",
                          }}
                        >
                          {approverLabel}
                        </td>
                        <td
                          style={{
                            padding: "8px 10px",
                            fontSize: 12,
                            color: "#334155",
                          }}
                        >
                          {item.reason || "License allocation"}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Payment Tab */}
      {activeSubTab === "payment" && (
        <TransactionSection
          session={session}
          profile={profile}
          tenants={tenants}
          isGlobalApprovalScope={isAuditViewer}
          canApprovePayments={canApprovePayments}
          selectedTenantScope={selectedTenantScope}
          licenseSummary={licenseSummary}
          licenseHistory={licenseHistory}
          onReloadWorkspace={onReload}
          onNotify={onNotify}
        />
      )}

      {/* KYC Tab */}
      {activeSubTab === "kyc" && (
        <div
          style={{
            padding: 20,
            borderRadius: 12,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            display: "grid",
            gap: 18,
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
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>
                KYC &amp; PAN Verification
              </h3>
              <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
                {isAuditViewer
                  ? "Review all-tenant KYC submissions, inspect uploaded PAN/documents, and approve or reject to notify the tenant user."
                  : "Upload PAN card and billing KYC details for account compliance and receipts."}
              </p>
            </div>

            {!isAuditViewer && kycRecord?.status && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span
                  style={{
                    padding: "4px 10px",
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 700,
                    background:
                      kycRecord.status === "verified" ||
                      kycRecord.status === "approved"
                        ? "#dcfce7"
                        : kycRecord.status === "rejected"
                        ? "#fee2e2"
                        : "#eff6ff",
                    color:
                      kycRecord.status === "verified" ||
                      kycRecord.status === "approved"
                        ? "#166534"
                        : kycRecord.status === "rejected"
                        ? "#991b1b"
                        : "#1d4ed8",
                  }}
                >
                  KYC Status: {kycRecord.status}
                </span>
                {["approved", "verified"].includes(
                  String(kycRecord.status || "").toLowerCase()
                ) && (
                  <span style={{ fontSize: 12, fontWeight: 600, color: "#15803d" }}>
                    ({formatKycApproverCell(kycRecord, false)})
                  </span>
                )}
              </div>
            )}
          </div>

          {isAuditViewer && (
            <div style={{ display: "grid", gap: 10 }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <strong style={{ fontSize: 14, color: "#0f172a" }}>
                  Tenant KYC Requests ({filteredKycSubmissions.length} of{" "}
                  {kycSubmissions.length})
                </strong>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder="Search tenant, PAN, approver..."
                    value={kycSearchQuery}
                    onChange={(e) => setKycSearchQuery(e.target.value)}
                    style={{
                      padding: "6px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      fontSize: 12,
                      minWidth: 190,
                    }}
                  />
                  <select
                    value={kycStatusFilter}
                    onChange={(e) => setKycStatusFilter(e.target.value)}
                    style={{
                      padding: "6px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      fontSize: 12,
                    }}
                  >
                    <option value="all">All ({kycSubmissions.length})</option>
                    <option value="pending">Pending ({pendingKycCount})</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              </div>

              <div style={{ overflowX: "auto" }}>
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    fontSize: 13,
                  }}
                >
                  <thead>
                    <tr
                      style={{
                        borderBottom: "1px solid #e2e8f0",
                        textAlign: "left",
                      }}
                    >
                      <th style={{ padding: "8px 10px" }}>Tenant</th>
                      <th style={{ padding: "8px 10px" }}>Legal Name</th>
                      <th style={{ padding: "8px 10px" }}>PAN / GSTIN</th>
                      <th style={{ padding: "8px 10px" }}>Document</th>
                      <th style={{ padding: "8px 10px" }}>Status</th>
                      <th style={{ padding: "8px 10px" }}>
                        Approved By (Name, User ID &amp; Role)
                      </th>
                      <th style={{ padding: "8px 10px" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredKycSubmissions.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ padding: 12, color: "#64748b" }}>
                          No matching tenant KYC submissions found.
                        </td>
                      </tr>
                    ) : (
                      filteredKycSubmissions.map((item, i) => {
                        const statusVal = String(
                          item.status || "pending"
                        ).toLowerCase();
                        const isApproved =
                          statusVal === "approved" || statusVal === "verified";
                        const isRejected = statusVal === "rejected";
                        const rowKey = item.id || item.tenant_id || i;
                        const isBusy =
                          kycActionId === (item.id || item.tenant_id);
                        return (
                          <tr
                            key={rowKey}
                            style={{ borderBottom: "1px solid #f1f5f9" }}
                          >
                            <td style={{ padding: "8px 10px", fontWeight: 700 }}>
                              {resolveTenantNameFromRecord(item, tenants)}
                            </td>
                            <td style={{ padding: "8px 10px" }}>
                              {item.legal_name || "—"}
                            </td>
                            <td style={{ padding: "8px 10px", fontSize: 12 }}>
                              <div>PAN: {item.pan_number || "—"}</div>
                              {item.gstin && <div>GSTIN: {item.gstin}</div>}
                            </td>
                            <td style={{ padding: "8px 10px", fontSize: 12 }}>
                              {item.document_url ? (
                                <a
                                  href={item.document_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{
                                    color: "#0369a1",
                                    fontWeight: 700,
                                    textDecoration: "none",
                                  }}
                                >
                                  {item.document_name || "View Document"}
                                </a>
                              ) : (
                                item.document_name || "No document"
                              )}
                            </td>
                            <td style={{ padding: "8px 10px" }}>
                              <span
                                style={{
                                  padding: "2px 8px",
                                  borderRadius: 999,
                                  fontSize: 11,
                                  fontWeight: 700,
                                  background: isApproved
                                    ? "#dcfce7"
                                    : isRejected
                                    ? "#fee2e2"
                                    : "#fef9c3",
                                  color: isApproved
                                    ? "#166534"
                                    : isRejected
                                    ? "#991b1b"
                                    : "#854d0e",
                                }}
                              >
                                {statusVal}
                              </span>
                            </td>
                            <td
                              style={{
                                padding: "8px 10px",
                                fontSize: 12,
                                fontWeight: 600,
                                color: "#0f172a",
                              }}
                            >
                              {formatKycApproverCell(item, true)}
                            </td>
                            <td style={{ padding: "8px 10px" }}>
                              <div style={{ display: "flex", gap: 6 }}>
                                <button
                                  type="button"
                                  disabled={isBusy || isApproved}
                                  onClick={() =>
                                    handleKycDecision(item, "approve")
                                  }
                                  style={{
                                    padding: "4px 10px",
                                    borderRadius: 6,
                                    border: "1px solid #15803d",
                                    background: isApproved
                                      ? "#bbf7d0"
                                      : "#16a34a",
                                    color: isApproved ? "#166534" : "#ffffff",
                                    fontWeight: 700,
                                    fontSize: 12,
                                    cursor: isApproved ? "default" : "pointer",
                                  }}
                                >
                                  {isApproved ? "Approved" : "Approve"}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy || isRejected}
                                  onClick={() =>
                                    handleKycDecision(item, "reject")
                                  }
                                  style={{
                                    padding: "4px 10px",
                                    borderRadius: 6,
                                    border: "1px solid #dc2626",
                                    background: "#ffffff",
                                    color: "#dc2626",
                                    fontWeight: 700,
                                    fontSize: 12,
                                    cursor: isRejected ? "default" : "pointer",
                                  }}
                                >
                                  Reject
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {!isSuperAdmin && (
            <form
              onSubmit={handleSaveKyc}
              style={{
                display: "grid",
                gap: 14,
                ...(isGlobalStaff
                  ? {
                      paddingTop: 14,
                      borderTop: "1px solid #e2e8f0",
                    }
                  : {}),
              }}
            >
              {isGlobalStaff && (
                <div>
                  <strong style={{ fontSize: 14, color: "#0f172a" }}>
                    Manual KYC Reference Entry (Customer-Provided Details)
                  </strong>
                  <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>
                    Search and pick a specific tenant only when adding customer-shared KYC details for reference.
                  </p>
                </div>
              )}

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                  gap: 12,
                }}
              >
                {isGlobalStaff && (
                  <>
                    <label
                      style={{
                        display: "grid",
                        gap: 4,
                        fontSize: 13,
                        fontWeight: 600,
                      }}
                    >
                      Search Tenant
                      <input
                        type="text"
                        name="kyc_tenant_search"
                        autoComplete="off"
                        placeholder="Search tenant name or ID..."
                        value={kycTenantSearch}
                        onChange={(e) => setKycTenantSearch(e.target.value)}
                        style={{
                          padding: "8px 10px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          fontSize: 12,
                        }}
                      />
                    </label>

                    <label
                      style={{
                        display: "grid",
                        gap: 4,
                        fontSize: 13,
                        fontWeight: 600,
                      }}
                    >
                      Select Tenant *
                      <select
                        value={kycTenantId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setKycTenantId(nextId);
                          const foundTenant = (tenants || []).find(
                            (t) => String(t.id) === String(nextId)
                          );
                          if (foundTenant?.name && !legalName) {
                            setLegalName(foundTenant.name);
                          }
                        }}
                        required
                        style={{
                          padding: "8px 10px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          fontSize: 12,
                          background: "#ffffff",
                        }}
                      >
                        <option value="">
                          {matchingTenantsForKyc.length > 0
                            ? "Select matching tenant"
                            : "No matching tenant"}
                        </option>
                        {matchingTenantsForKyc.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name || t.id}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}

                <label
                  style={{
                    display: "grid",
                    gap: 4,
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  Account / Legal Name
                  <input
                    type="text"
                    placeholder="Enter legal or business name"
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                    }}
                  />
                </label>

                <label
                  style={{
                    display: "grid",
                    gap: 4,
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  PAN Card Number *
                  <input
                    type="text"
                    placeholder="e.g. ABCDE1234F"
                    value={panNumber}
                    onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                    required
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                    }}
                  />
                </label>

                <label
                  style={{
                    display: "grid",
                    gap: 4,
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  GSTIN (Optional)
                  <input
                    type="text"
                    placeholder="e.g. 27ABCDE1234F1Z5"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                    }}
                  />
                </label>

                <label
                  style={{
                    display: "grid",
                    gap: 4,
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  PAN Card / KYC Document (Image or PDF)
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => setKycFile(e.target.files?.[0] || null)}
                    style={{
                      padding: "6px 8px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      fontSize: 12,
                    }}
                  />
                </label>
              </div>

              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <button
                  type="submit"
                  disabled={kycSaving || kycLoading}
                  style={{
                    padding: "9px 16px",
                    borderRadius: 7,
                    border: "1px solid #1d4ed8",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {kycSaving
                    ? "Saving KYC..."
                    : isGlobalStaff
                    ? "Add Reference KYC"
                    : "Save KYC Details"}
                </button>

                {!isGlobalStaff && kycRecord?.document_url && (
                  <a
                    href={kycRecord.document_url}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: "#0369a1",
                      textDecoration: "none",
                    }}
                  >
                    View Uploaded Document (
                    {kycRecord.document_name || "PAN File"})
                  </a>
                )}
              </div>
            </form>
          )}

          {kycError && (
            <div
              style={{
                padding: "8px 12px",
                borderRadius: 6,
                background: "#fef2f2",
                border: "1px solid #fecaca",
                color: "#b91c1c",
                fontSize: 13,
              }}
            >
              {kycError}
            </div>
          )}
        </div>
      )}

      {/* Global Staff Profiles & Granular Access Control — Super Admin only */}
      {activeSubTab === "internal_access" && isSuperAdmin && (
        <div
          style={{
            padding: 20,
            borderRadius: 12,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            display: "grid",
            gap: 16,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>
              Global Staff &amp; Granular Access Control (All Tenants, No License
              Limit)
            </h3>
            <p style={{ margin: "3px 0 0", fontSize: 12, color: "#64748b" }}>
              Users created here are global staff (Billing, NOC (Support Team),
              Provisioning) with access across all tenants and no seat license
              restrictions. Decide page visibility and individual capability access
              (Given / Not Given).
            </p>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 10,
            }}
          >
            {INTERNAL_PROFILES.map((item) => {
              const active = !selectedStaffId && staffForm.role === item.role;
              return (
                <button
                  key={item.role}
                  type="button"
                  onClick={() => {
                    setSelectedStaffId("");
                    handleSelectProfileTemplate(item.role);
                  }}
                  style={{
                    textAlign: "left",
                    padding: 12,
                    borderRadius: 8,
                    border: active ? "2px solid #1d4ed8" : "1px solid #cbd5e1",
                    background: active ? "#eff6ff" : "#f8fafc",
                    cursor: "pointer",
                    display: "grid",
                    gap: 4,
                  }}
                >
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    {item.label}
                  </strong>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    {item.description}
                  </span>
                </button>
              );
            })}
          </div>

          <form
            onSubmit={handleSaveGlobalStaff}
            style={{ display: "grid", gap: 14 }}
          >
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                gap: 12,
              }}
            >
              <label
                style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
              >
                Edit Global Staff User (Optional)
                <select
                  value={selectedStaffId}
                  onChange={(e) => handleLoadExistingStaff(e.target.value)}
                  style={{
                    padding: "7px 9px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#fff",
                  }}
                >
                  <option value="">+ Create New Global Staff User</option>
                  {globalStaffList.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name || u.email} (
                      {u.role === "noc" ? "NOC (Support Team)" : u.role})
                    </option>
                  ))}
                </select>
              </label>

              <label
                style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}
              >
                Global Role *
                <select
                  value={staffForm.role}
                  onChange={(e) => handleSelectProfileTemplate(e.target.value)}
                  style={{
                    padding: "7px 9px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#fff",
                  }}
                >
                  <option value="billing">billing (Global Billing)</option>
                  <option value="noc">noc (NOC (Support Team))</option>
                  <option value="provisioning">
                    provisioning (Global Provisioning)
                  </option>
                </select>
              </label>

              {!selectedStaffId && (
                <>
                  <label
                    style={{
                      display: "grid",
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    User ID *
                    <input
                      type="text"
                      placeholder="e.g. billing_global_1"
                      value={staffForm.user_id}
                      onChange={(e) =>
                        setStaffForm((f) => ({ ...f, user_id: e.target.value }))
                      }
                      required
                      style={{
                        padding: "7px 9px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </label>

                  <label
                    style={{
                      display: "grid",
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    Full Name *
                    <input
                      type="text"
                      placeholder="Full name"
                      value={staffForm.full_name}
                      onChange={(e) =>
                        setStaffForm((f) => ({
                          ...f,
                          full_name: e.target.value,
                        }))
                      }
                      required
                      style={{
                        padding: "7px 9px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </label>

                  <label
                    style={{
                      display: "grid",
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    Email *
                    <input
                      type="email"
                      placeholder="staff@company.com"
                      value={staffForm.email}
                      onChange={(e) =>
                        setStaffForm((f) => ({ ...f, email: e.target.value }))
                      }
                      required
                      style={{
                        padding: "7px 9px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </label>

                  <label
                    style={{
                      display: "grid",
                      gap: 4,
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    Password *
                    <input
                      type="password"
                      placeholder="Min 6 chars"
                      value={staffForm.password}
                      onChange={(e) =>
                        setStaffForm((f) => ({
                          ...f,
                          password: e.target.value,
                        }))
                      }
                      minLength={6}
                      required
                      style={{
                        padding: "7px 9px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </label>
                </>
              )}
            </div>

            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "#f8fafc",
                border: "1px solid #cbd5e1",
                display: "grid",
                gap: 10,
              }}
            >
              <strong style={{ fontSize: 13 }}>
                Page Access (Access Given / Not Given):
              </strong>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                  gap: 8,
                }}
              >
                {ALL_WORKSPACE_TABS.map((tabName) => {
                  const isGiven = staffForm.visible_tabs.includes(tabName);
                  return (
                    <label
                      key={tabName}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 10px",
                        borderRadius: 6,
                        background: "#ffffff",
                        border: "1px solid #e2e8f0",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      <span>{tabName}</span>
                      <select
                        value={isGiven ? "given" : "not_given"}
                        onChange={(e) => {
                          const wantGiven = e.target.value === "given";
                          setStaffForm((prev) => {
                            const next = wantGiven
                              ? Array.from(
                                  new Set([...prev.visible_tabs, tabName])
                                )
                              : prev.visible_tabs.filter((t) => t !== tabName);
                            return { ...prev, visible_tabs: next };
                          });
                        }}
                        style={{
                          padding: "3px 6px",
                          borderRadius: 5,
                          border: "1px solid #cbd5e1",
                          fontSize: 11,
                          fontWeight: 700,
                          color: isGiven ? "#166534" : "#991b1b",
                          background: isGiven ? "#dcfce7" : "#fee2e2",
                        }}
                      >
                        <option value="given">Access Given</option>
                        <option value="not_given">Not Given</option>
                      </select>
                    </label>
                  );
                })}
              </div>
            </div>

            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "#f8fafc",
                border: "1px solid #cbd5e1",
                display: "grid",
                gap: 10,
              }}
            >
              <strong style={{ fontSize: 13 }}>
                Global Capabilities &amp; Options (All Tenants):
              </strong>
              <div style={{ display: "grid", gap: 8 }}>
                {GRANULAR_PERMISSIONS.map((perm) => {
                  const isGiven = Boolean(staffForm.capabilities?.[perm.key]);
                  return (
                    <div
                      key={perm.key}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 12,
                        flexWrap: "wrap",
                        padding: "10px 12px",
                        borderRadius: 6,
                        background: "#ffffff",
                        border: "1px solid #e2e8f0",
                      }}
                    >
                      <div style={{ display: "grid", gap: 2 }}>
                        <span style={{ fontSize: 12, fontWeight: 700 }}>
                          {perm.label}
                        </span>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          {perm.description}
                        </span>
                      </div>

                      <select
                        value={isGiven ? "given" : "not_given"}
                        onChange={(e) => {
                          const wantGiven = e.target.value === "given";
                          setStaffForm((prev) => ({
                            ...prev,
                            capabilities: {
                              ...prev.capabilities,
                              [perm.key]: wantGiven,
                            },
                          }));
                        }}
                        style={{
                          padding: "4px 8px",
                          borderRadius: 5,
                          border: "1px solid #cbd5e1",
                          fontSize: 11,
                          fontWeight: 700,
                          color: isGiven ? "#166534" : "#991b1b",
                          background: isGiven ? "#dcfce7" : "#fee2e2",
                        }}
                      >
                        <option value="given">Access Given</option>
                        <option value="not_given">Not Given</option>
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <button
                type="submit"
                disabled={savingStaff}
                style={{
                  padding: "9px 16px",
                  borderRadius: 7,
                  border: "1px solid #15803d",
                  background: "#16a34a",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                {savingStaff
                  ? "Saving..."
                  : selectedStaffId
                  ? "Save Global Staff Access"
                  : `Create Global ${
                      staffForm.role === "noc"
                        ? "NOC (Support Team)"
                        : staffForm.role.toUpperCase()
                    } User`}
              </button>
            </div>
          </form>

          <div style={{ display: "grid", gap: 8 }}>
            <strong style={{ fontSize: 13 }}>
              Global Staff Users ({globalStaffList.length})
            </strong>
            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: 12,
                }}
              >
                <thead>
                  <tr
                    style={{
                      borderBottom: "1px solid #e2e8f0",
                      textAlign: "left",
                    }}
                  >
                    <th style={{ padding: "8px 10px" }}>Name</th>
                    <th style={{ padding: "8px 10px" }}>Email</th>
                    <th style={{ padding: "8px 10px" }}>Role</th>
                    <th style={{ padding: "8px 10px" }}>Scope</th>
                    <th style={{ padding: "8px 10px" }}>Pages Given</th>
                    <th style={{ padding: "8px 10px" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {globalStaffList.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ padding: 12, color: "#64748b" }}>
                        No global staff users created yet.
                      </td>
                    </tr>
                  ) : (
                    globalStaffList.map((staff) => (
                      <tr
                        key={staff.id}
                        style={{ borderBottom: "1px solid #f1f5f9" }}
                      >
                        <td style={{ padding: "8px 10px", fontWeight: 700 }}>
                          {staff.full_name || staff.user_id || "—"}
                        </td>
                        <td style={{ padding: "8px 10px" }}>{staff.email}</td>
                        <td style={{ padding: "8px 10px", fontWeight: 700 }}>
                          {staff.role === "noc"
                            ? "NOC (Support Team)"
                            : staff.role}
                        </td>
                        <td
                          style={{
                            padding: "8px 10px",
                            color: "#15803d",
                            fontWeight: 600,
                          }}
                        >
                          Global (All Tenants, Unlimited)
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          {resolveVisibleTabsForProfile(staff).join(", ") ||
                            "None"}
                        </td>
                        <td style={{ padding: "8px 10px" }}>
                          <button
                            type="button"
                            onClick={() => handleLoadExistingStaff(staff.id)}
                            style={{
                              padding: "4px 10px",
                              borderRadius: 6,
                              border: "1px solid #cbd5e1",
                              background: "#f8fafc",
                              fontWeight: 700,
                              fontSize: 11,
                              cursor: "pointer",
                            }}
                          >
                            Edit Access
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
