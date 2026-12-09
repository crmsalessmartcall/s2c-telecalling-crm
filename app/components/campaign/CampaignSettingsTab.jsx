"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { canUserManageCampaignSettings } from "@/lib/hierarchy";
import CampaignWhatsAppTemplatesTab from "@/app/components/whatsapp/CampaignWhatsAppTemplatesTab";

function toKey(raw) {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (cleaned === "to_field") return "to";
  return cleaned;
}

function getTemplateProjectId(tpl) {
  return tpl?.project_id || tpl?.campaign_id || tpl?.projectId || "";
}

function normalizeSecondaryList(disp) {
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

function normalizeOptionsList(raw) {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s || "").trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeFormFields(fields = []) {
  return (Array.isArray(fields) ? fields : []).map((f, idx) => {
    const label = String(f?.label || f?.name || f?.key || `Field ${idx + 1}`).trim();
    const fieldType = String(f?.field_type || f?.type || "text").toLowerCase();
    const options = normalizeOptionsList(f?.options);
    return {
      key: String(f?.key || f?.field_key || toKey(label) || `field_${idx + 1}`),
      label,
      field_type: ["text", "number", "date", "select", "radio"].includes(fieldType)
        ? fieldType
        : "text",
      options,
    };
  });
}

function renderTemplatePreview(text, contextMap = {}) {
  const raw = String(text || "");
  return raw.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, token) => {
    const key = String(token || "").trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(contextMap, key)) {
      return String(contextMap[key] ?? "");
    }
    return match;
  });
}

const SETTINGS_SECTIONS = [
  { id: "all", label: "All Settings" },
  { id: "disposition", label: "Disposition" },
  { id: "fields", label: "Campaign Field" },
  { id: "forms", label: "Create Form" },
  { id: "whatsapp", label: "WhatsApp Templates" },
  { id: "sms", label: "SMS Templates" },
  { id: "email", label: "Email Templates" },
];

export default function CampaignSettingsTab({
  session,
  profile,
  selectedTenantScope,
  campaign,
  project,
  teamUsers = [],
  campaignUsers = [],
  callFields = [],
  customFields = [],
  dispositions = [],
  forms = [],
  smsTemplates = [],
  emailTemplates = [],
  whatsappTemplatesCount,
  canManageCampaign,
  onReloadAll,
  onNotify,
  onPatchCampaign,
  onUpdateCampaignConfig,
  onSmsTemplatesChange,
  onEmailTemplatesChange,
}) {
  const currentCampaign = campaign || project || null;
  const incomingFields =
    Array.isArray(callFields) && callFields.length > 0 ? callFields : customFields;

  const effectiveCanManage = useMemo(
    () =>
      canUserManageCampaignSettings({
        profile,
        campaign: currentCampaign,
        teamUsers,
        campaignUsers,
        fallbackCanManage: canManageCampaign,
      }),
    [profile, currentCampaign, teamUsers, campaignUsers, canManageCampaign]
  );

  const [activeSection, setActiveSection] = useState("all");
  const [savingHidePhone, setSavingHidePhone] = useState(false);
  const [whatsappCount, setWhatsappCount] = useState(
    typeof whatsappTemplatesCount === "number" ? whatsappTemplatesCount : 0
  );

  useEffect(() => {
    if (typeof whatsappTemplatesCount === "number") {
      setWhatsappCount(whatsappTemplatesCount);
    }
  }, [whatsappTemplatesCount]);

  const fetchedCallFieldsCampaignRef = useRef("");
  const [fetchedCallFields, setFetchedCallFields] = useState([]);
  const resolvedCallFields = useMemo(() => {
    if (Array.isArray(incomingFields) && incomingFields.length > 0) return incomingFields;
    return fetchedCallFields;
  }, [incomingFields, fetchedCallFields]);

  useEffect(() => {
    let cancelled = false;
    const cid = currentCampaign?.id ? String(currentCampaign.id) : "";
    if (!cid || !session?.access_token) return;
    if (Array.isArray(incomingFields) && incomingFields.length > 0) return;
    if (fetchedCallFieldsCampaignRef.current === cid) return;

    fetchedCallFieldsCampaignRef.current = cid;

    async function syncMissingCallFields() {
      const params = new URLSearchParams({
        campaign_id: cid,
        project_id: cid,
      });
      if (profile?.role === "super_admin" && selectedTenantScope) {
        params.set("tenant_id", selectedTenantScope);
      }
      const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (cancelled || !res.ok) return;
      const list = Array.isArray(res.data?.call_fields)
        ? res.data.call_fields
        : Array.isArray(res.data?.fields)
        ? res.data.fields
        : [];
      setFetchedCallFields(list);
      if (list.length > 0) {
        onUpdateCampaignConfig?.((cur) => ({
          ...cur,
          fields: list,
          call_fields: list,
        }));
      }
    }
    syncMissingCallFields();
    return () => {
      cancelled = true;
    };
  }, [
    currentCampaign?.id,
    session?.access_token,
    profile?.role,
    selectedTenantScope,
    incomingFields,
    onUpdateCampaignConfig,
  ]);

  // Dispositions state
  const [primaryDispName, setPrimaryDispName] = useState("");
  const [secondaryDispInput, setSecondaryDispInput] = useState("");
  const [requiresFollowup, setRequiresFollowup] = useState(false);
  const [editingDispId, setEditingDispId] = useState(null);
  const [editingDispForm, setEditingDispForm] = useState({
    name: "",
    secondaryText: "",
    requires_followup: false,
  });

  // Campaign custom fields state
  const [fieldForm, setFieldForm] = useState({
    label: "",
    field_key: "",
    field_type: "text",
    optionsText: "",
    is_editable: true,
    is_displayed: true,
  });
  const [fieldDraftFlags, setFieldDraftFlags] = useState({});
  const [editingFieldId, setEditingFieldId] = useState(null);
  const [editingFieldForm, setEditingFieldForm] = useState({
    label: "",
    field_key: "",
    field_type: "text",
    optionsText: "",
    is_editable: true,
    is_displayed: true,
  });

  // Create Form state
  const [formName, setFormName] = useState("");
  const [linkedDispositions, setLinkedDispositions] = useState([]);
  const [newFormField, setNewFormField] = useState({
    label: "",
    field_type: "text",
    optionsText: "",
  });
  const [draftFormFields, setDraftFormFields] = useState([]);

  // Edit Existing Form state
  const [editingFormId, setEditingFormId] = useState(null);
  const [editFormName, setEditFormName] = useState("");
  const [editFormLinkedDisps, setEditFormLinkedDisps] = useState([]);
  const [editFormFields, setEditFormFields] = useState([]);
  const [editAddField, setEditAddField] = useState({
    label: "",
    field_type: "text",
    optionsText: "",
  });

  const [selectedTestDisposition, setSelectedTestDisposition] = useState("");
  const [formValues, setFormValues] = useState({
    customer_name: "",
    phone: "",
    dynamic: {},
  });

  // SMS Templates state
  const [localSmsTemplates, setLocalSmsTemplates] = useState(() =>
    Array.isArray(smsTemplates) ? smsTemplates : []
  );
  const [smsForm, setSmsForm] = useState({
    name: "",
    sender_id: "",
    dlt_template_id: "",
    body: "",
    is_active: true,
  });
  const [editingSmsId, setEditingSmsId] = useState(null);
  const [editingSmsForm, setEditingSmsForm] = useState({
    name: "",
    sender_id: "",
    dlt_template_id: "",
    body: "",
    is_active: true,
  });
  const [savingSms, setSavingSms] = useState(false);

  // Email Templates state
  const [localEmailTemplates, setLocalEmailTemplates] = useState(() =>
    Array.isArray(emailTemplates) ? emailTemplates : []
  );
  const [emailForm, setEmailForm] = useState({
    name: "",
    subject: "",
    body: "",
    is_active: true,
  });
  const [editingEmailId, setEditingEmailId] = useState(null);
  const [editingEmailForm, setEditingEmailForm] = useState({
    name: "",
    subject: "",
    body: "",
    is_active: true,
  });
  const [savingEmail, setSavingEmail] = useState(false);

  useEffect(() => {
    if (!Array.isArray(smsTemplates)) return;
    setLocalSmsTemplates((prev) => {
      if (smsTemplates.length === 0 && prev.length > 0) return prev;
      const incomingIds = new Set(smsTemplates.map((t) => String(t?.id)));
      const preservedLocal = prev.filter(
        (t) => t?.id && !incomingIds.has(String(t.id)) && String(t.id).startsWith("sms-")
      );
      return [...preservedLocal, ...smsTemplates];
    });
  }, [smsTemplates]);

  useEffect(() => {
    if (!Array.isArray(emailTemplates)) return;
    setLocalEmailTemplates((prev) => {
      if (emailTemplates.length === 0 && prev.length > 0) return prev;
      const incomingIds = new Set(emailTemplates.map((t) => String(t?.id)));
      const preservedLocal = prev.filter(
        (t) => t?.id && !incomingIds.has(String(t.id)) && String(t.id).startsWith("email-")
      );
      return [...preservedLocal, ...emailTemplates];
    });
  }, [emailTemplates]);

  useEffect(() => {
    const nextFlags = {};
    for (const cf of resolvedCallFields || []) {
      nextFlags[cf.id] = {
        is_editable: cf.is_editable !== false,
        is_displayed: cf.is_displayed !== false,
      };
    }
    setFieldDraftFlags(nextFlags);
  }, [resolvedCallFields]);

  const hasToFieldInCampaign = useMemo(() => {
    return (resolvedCallFields || []).some(
      (cf) =>
        String(cf?.field_key || "").trim().toLowerCase() === "to" ||
        String(cf?.label || "").trim().toLowerCase() === "to"
    );
  }, [resolvedCallFields]);

  const campaignSmsTemplates = useMemo(() => {
    const list = Array.isArray(localSmsTemplates) ? localSmsTemplates : [];
    if (!currentCampaign?.id) return list;
    return list.filter((t) => {
      const pid = getTemplateProjectId(t);
      return !pid || String(pid) === String(currentCampaign.id);
    });
  }, [localSmsTemplates, currentCampaign?.id]);

  const campaignEmailTemplates = useMemo(() => {
    const list = Array.isArray(localEmailTemplates) ? localEmailTemplates : [];
    if (!currentCampaign?.id) return list;
    return list.filter((t) => {
      const pid = getTemplateProjectId(t);
      return !pid || String(pid) === String(currentCampaign.id);
    });
  }, [localEmailTemplates, currentCampaign?.id]);

  const mergeSampleMap = useMemo(() => {
    const map = {
      name: "Rahul Sharma",
      customer_name: "Rahul Sharma",
      phone: "9876543210",
      email: "rahul@example.com",
      campaign: currentCampaign?.name || "Campaign",
      campaign_name: currentCampaign?.name || "Campaign",
      agent_name: profile?.full_name || profile?.email || "Agent",
    };
    for (const cf of resolvedCallFields || []) {
      const k = toKey(cf?.field_key || cf?.label);
      if (k && !Object.prototype.hasOwnProperty.call(map, k)) {
        map[k] = `[${cf.label || k}]`;
      }
    }
    return map;
  }, [currentCampaign?.name, profile?.full_name, profile?.email, resolvedCallFields]);

  const sectionCounts = {
    disposition: dispositions.length,
    fields: resolvedCallFields.length,
    forms: forms.length,
    whatsapp: whatsappCount,
    sms: campaignSmsTemplates.length,
    email: campaignEmailTemplates.length,
  };

  const visibleFormsForDisposition = (forms || []).filter((fm) => {
    if (!selectedTestDisposition) return false;
    const linked = Array.isArray(fm.linked_dispositions) ? fm.linked_dispositions : [];
    return linked.some(
      (item) => String(item || "").trim().toLowerCase() === selectedTestDisposition.toLowerCase()
    );
  });

  function buildAuthHeaders() {
    return {
      "Content-Type": "application/json",
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    };
  }

  function buildTemplateAuthHeaders() {
    const effectiveTenantId =
      profile?.role === "super_admin" && selectedTenantScope
        ? selectedTenantScope
        : profile?.tenant_id || currentCampaign?.tenant_id || "";
    return {
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
      ...(effectiveTenantId ? { "x-tenant-id": effectiveTenantId } : {}),
      ...(profile?.id ? { "x-user-id": profile.id } : {}),
    };
  }

  function tenantPayloadExtra() {
    const effectiveTenantId =
      profile?.role === "super_admin" && selectedTenantScope
        ? selectedTenantScope
        : profile?.tenant_id || currentCampaign?.tenant_id || "";
    return effectiveTenantId ? { tenant_id: effectiveTenantId } : {};
  }

  function syncSmsTemplatesState(nextList) {
    setLocalSmsTemplates(nextList);
    onSmsTemplatesChange?.(nextList);
  }

  function syncEmailTemplatesState(nextList) {
    setLocalEmailTemplates(nextList);
    onEmailTemplatesChange?.(nextList);
  }

  async function handleToggleHidePhone(nextChecked) {
    if (!currentCampaign?.id || !effectiveCanManage) return;
    setSavingHidePhone(true);
    try {
      const checkedVal = Boolean(nextChecked);
      const previousVal = Boolean(currentCampaign?.hide_phone_numbers);
      onPatchCampaign?.({ hide_phone_numbers: checkedVal });

      if (session?.access_token) {
        const res = await safeJsonFetch("/api/projects", {
          method: "PATCH",
          headers: buildAuthHeaders(),
          body: JSON.stringify({
            id: currentCampaign.id,
            campaign_id: currentCampaign.id,
            project_id: currentCampaign.id,
            hide_phone_numbers: checkedVal,
            ...tenantPayloadExtra(),
          }),
        });
        if (!res.ok) {
          onPatchCampaign?.({ hide_phone_numbers: previousVal });
          onNotify?.(res.data?.error || "Failed to update phone visibility setting.");
          return;
        }
      }

      onNotify?.(`Hide phone number ${checkedVal ? "Enabled" : "Disabled"}.`);
      await onReloadAll?.();
    } finally {
      setSavingHidePhone(false);
    }
  }

  // --- Dispositions CRUD ---
  async function handleAddDisposition(e) {
    e.preventDefault();
    if (!effectiveCanManage || !primaryDispName.trim() || !currentCampaign?.id) return;
    const cleanPrimary = primaryDispName.trim();
    const secondaryList = secondaryDispInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    let savedDisp = {
      id: `disp-${Date.now()}`,
      name: cleanPrimary,
      secondary_options: secondaryList,
      sub_dispositions: secondaryList,
      requires_followup: requiresFollowup,
      campaign_id: currentCampaign.id,
      project_id: currentCampaign.id,
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "POST",
        headers: buildAuthHeaders(),
        body: JSON.stringify({
          kind: "disposition",
          name: cleanPrimary,
          secondary_options: secondaryList,
          sub_dispositions: secondaryList,
          requires_followup: requiresFollowup,
          campaign_id: currentCampaign.id,
          project_id: currentCampaign.id,
          ...tenantPayloadExtra(),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save disposition.");
        return;
      }
      if (res.data?.disposition) {
        const list = normalizeSecondaryList(res.data.disposition);
        savedDisp = {
          ...res.data.disposition,
          secondary_options: list,
          sub_dispositions: list,
        };
      }
    }

    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      dispositions: [...(cur.dispositions || dispositions || []), savedDisp],
    }));
    setPrimaryDispName("");
    setSecondaryDispInput("");
    setRequiresFollowup(false);
    onNotify?.(`Added primary disposition "${cleanPrimary}".`);
    await onReloadAll?.();
  }

  async function handleSaveDispositionEdit(e, disp) {
    e.preventDefault();
    if (!effectiveCanManage || !disp?.id || !editingDispForm.name.trim() || !currentCampaign?.id)
      return;
    const updatedName = editingDispForm.name.trim();
    const updatedSecondary = editingDispForm.secondaryText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "PATCH",
        headers: buildAuthHeaders(),
        body: JSON.stringify({
          kind: "disposition",
          id: disp.id,
          name: updatedName,
          secondary_options: updatedSecondary,
          sub_dispositions: updatedSecondary,
          requires_followup: editingDispForm.requires_followup,
          campaign_id: currentCampaign.id,
          project_id: currentCampaign.id,
          ...tenantPayloadExtra(),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to update disposition.");
        return;
      }
    }

    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      dispositions: (cur.dispositions || dispositions || []).map((item) =>
        item.id === disp.id
          ? {
              ...item,
              name: updatedName,
              secondary_options: updatedSecondary,
              sub_dispositions: updatedSecondary,
              requires_followup: editingDispForm.requires_followup,
            }
          : item
      ),
    }));
    setEditingDispId(null);
    onNotify?.("Disposition updated.");
    await onReloadAll?.();
  }

  async function handleDeleteDisposition(disp) {
    if (!effectiveCanManage || !disp?.id || !currentCampaign?.id) return;
    const confirmed =
      typeof window === "undefined"
        ? true
        : window.confirm(`Delete disposition "${disp.name}"?`);
    if (!confirmed) return;

    if (session?.access_token) {
      const params = new URLSearchParams({
        kind: "disposition",
        id: disp.id,
        campaign_id: currentCampaign.id,
        project_id: currentCampaign.id,
      });
      if (profile?.role === "super_admin" && selectedTenantScope) {
        params.set("tenant_id", selectedTenantScope);
      }
      const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to delete disposition.");
        return;
      }
    }

    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      dispositions: (cur.dispositions || dispositions || []).filter((item) => item.id !== disp.id),
    }));
    if (editingDispId === disp.id) setEditingDispId(null);
    onNotify?.(`Deleted disposition "${disp.name}".`);
    await onReloadAll?.();
  }

  // --- Campaign Custom Fields CRUD + "To" field helper ---
  async function createCampaignFieldRecord({
    label,
    fieldKey,
    fieldType = "text",
    options = [],
    isEditable = true,
    isDisplayed = true,
  }) {
    const cleanLabel = String(label || "").trim();
    if (!cleanLabel || !currentCampaign?.id) return;
    const cleanKey = toKey(fieldKey || cleanLabel) || `field_${Date.now()}`;
    const parsedOptions = normalizeOptionsList(options);

    let createdField = {
      id: `fld-${Date.now()}`,
      label: cleanLabel,
      field_key: cleanKey,
      field_type: fieldType,
      options: ["select", "radio"].includes(fieldType) ? parsedOptions : [],
      is_editable: Boolean(isEditable),
      is_displayed: Boolean(isDisplayed),
      campaign_id: currentCampaign.id,
      project_id: currentCampaign.id,
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "POST",
        headers: buildAuthHeaders(),
        body: JSON.stringify({
          kind: "field",
          label: cleanLabel,
          field_key: cleanKey,
          field_type: fieldType,
          options: createdField.options,
          is_editable: createdField.is_editable,
          is_displayed: createdField.is_displayed,
          campaign_id: currentCampaign.id,
          project_id: currentCampaign.id,
          ...tenantPayloadExtra(),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to add campaign field.");
        return;
      }
      if (res.data?.call_field || res.data?.field) {
        createdField = {
          ...(res.data.call_field || res.data.field),
          options: normalizeOptionsList(
            (res.data.call_field || res.data.field)?.options || createdField.options
          ),
        };
      }
    }

    const nextList = [...(resolvedCallFields || []), createdField];
    setFetchedCallFields(nextList);
    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      fields: nextList,
      call_fields: nextList,
    }));
    onNotify?.(`Added campaign field "${cleanLabel}".`);
    await onReloadAll?.();
  }

  async function handleAddCampaignField(e) {
    e.preventDefault();
    if (!effectiveCanManage || !fieldForm.label.trim()) return;
    await createCampaignFieldRecord({
      label: fieldForm.label.trim(),
      fieldKey: fieldForm.field_key || fieldForm.label.trim(),
      fieldType: fieldForm.field_type,
      options: fieldForm.optionsText,
      isEditable: fieldForm.is_editable,
      isDisplayed: fieldForm.is_displayed,
    });
    setFieldForm({
      label: "",
      field_key: "",
      field_type: "text",
      optionsText: "",
      is_editable: true,
      is_displayed: true,
    });
  }

  async function handleQuickAddToField() {
    if (!effectiveCanManage) return;
    if (hasToFieldInCampaign) {
      onNotify?.('"To" field already exists in this campaign.');
      return;
    }
    await createCampaignFieldRecord({
      label: "To",
      fieldKey: "to",
      fieldType: "text",
      options: [],
      isEditable: true,
      isDisplayed: true,
    });
  }

  function startEditCampaignField(cf) {
    setEditingFieldId(cf.id);
    setEditingFieldForm({
      label: cf.label || "",
      field_key: cf.field_key || toKey(cf.label || ""),
      field_type: cf.field_type || "text",
      optionsText: normalizeOptionsList(cf.options).join(", "),
      is_editable: cf.is_editable !== false,
      is_displayed: cf.is_displayed !== false,
    });
  }

  async function handleSaveCampaignFieldEdit(e, cf) {
    e.preventDefault();
    if (!effectiveCanManage || !cf?.id || !editingFieldForm.label.trim() || !currentCampaign?.id)
      return;
    const cleanLabel = editingFieldForm.label.trim();
    const cleanKey = toKey(editingFieldForm.field_key || cleanLabel) || cf.field_key;
    const parsedOptions = ["select", "radio"].includes(editingFieldForm.field_type)
      ? normalizeOptionsList(editingFieldForm.optionsText)
      : [];

    const patchPayload = {
      kind: "field",
      id: cf.id,
      label: cleanLabel,
      field_key: cleanKey,
      field_type: editingFieldForm.field_type,
      options: parsedOptions,
      is_editable: Boolean(editingFieldForm.is_editable),
      is_displayed: Boolean(editingFieldForm.is_displayed),
      campaign_id: currentCampaign.id,
      project_id: currentCampaign.id,
      ...tenantPayloadExtra(),
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "PATCH",
        headers: buildAuthHeaders(),
        body: JSON.stringify(patchPayload),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to update campaign field.");
        return;
      }
    }

    const nextList = (resolvedCallFields || []).map((item) =>
      item.id === cf.id
        ? {
            ...item,
            label: cleanLabel,
            field_key: cleanKey,
            field_type: editingFieldForm.field_type,
            options: parsedOptions,
            is_editable: Boolean(editingFieldForm.is_editable),
            is_displayed: Boolean(editingFieldForm.is_displayed),
          }
        : item
    );
    setFetchedCallFields(nextList);
    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      fields: nextList,
      call_fields: nextList,
    }));
    setEditingFieldId(null);
    onNotify?.(`Updated campaign field "${cleanLabel}".`);
    await onReloadAll?.();
  }

  async function handleApplyFieldFlags() {
    if (!effectiveCanManage || !currentCampaign?.id) return;
    const updatedFields = (resolvedCallFields || []).map((cf) => {
      const draft = fieldDraftFlags[cf.id] || {
        is_editable: cf.is_editable !== false,
        is_displayed: cf.is_displayed !== false,
      };
      return {
        ...cf,
        is_editable: Boolean(draft.is_editable),
        is_displayed: Boolean(draft.is_displayed),
      };
    });

    setFetchedCallFields(updatedFields);
    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      fields: updatedFields,
      call_fields: updatedFields,
    }));

    if (session?.access_token) {
      for (const uf of updatedFields) {
        const res = await safeJsonFetch("/api/call-config", {
          method: "PATCH",
          headers: buildAuthHeaders(),
          body: JSON.stringify({
            kind: "field",
            id: uf.id,
            is_editable: uf.is_editable,
            is_displayed: uf.is_displayed,
            campaign_id: currentCampaign.id,
            project_id: currentCampaign.id,
            ...tenantPayloadExtra(),
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || `Failed to save flags for "${uf.label}".`);
          return;
        }
      }
    }

    onNotify?.("Applied Editable & Display field settings.");
  }

  async function handleDeleteCampaignField(field) {
    if (!effectiveCanManage || !field?.id || !currentCampaign?.id) return;
    const confirmed =
      typeof window === "undefined"
        ? true
        : window.confirm(`Delete campaign field "${field.label}"?`);
    if (!confirmed) return;

    if (session?.access_token) {
      const params = new URLSearchParams({
        kind: "field",
        id: field.id,
        campaign_id: currentCampaign.id,
        project_id: currentCampaign.id,
      });
      if (profile?.role === "super_admin" && selectedTenantScope) {
        params.set("tenant_id", selectedTenantScope);
      }
      const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to delete field.");
        return;
      }
    }
    const nextList = (resolvedCallFields || []).filter((f) => f.id !== field.id);
    setFetchedCallFields(nextList);
    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      fields: nextList,
      call_fields: nextList,
    }));
    if (editingFieldId === field.id) setEditingFieldId(null);
    onNotify?.(`Deleted field "${field.label}".`);
    await onReloadAll?.();
  }

  // --- Create Form & Edit Form ---
  function buildFormFieldFromInput(input, fallbackIndex = 0) {
    const label = String(input?.label || "").trim();
    if (!label) return null;
    const key = toKey(label) || `form_field_${fallbackIndex + 1}`;
    const opts = normalizeOptionsList(input?.optionsText);
    return {
      key,
      label,
      field_type: input?.field_type || "text",
      options: ["select", "radio"].includes(input?.field_type) ? opts : [],
    };
  }

  function handleAddFieldToFormDraft(e) {
    e.preventDefault();
    const built = buildFormFieldFromInput(newFormField, draftFormFields.length);
    if (!built) return;
    setDraftFormFields((prev) => [...prev, built]);
    setNewFormField({
      label: "",
      field_type: "text",
      optionsText: "",
    });
  }

  function handleQuickAddToIntoDraftForm() {
    setDraftFormFields((prev) => [
      ...prev,
      { key: "to", label: "To", field_type: "text", options: [] },
    ]);
  }

  function handleRemoveFieldFromDraftForm(idx) {
    setDraftFormFields((prev) => prev.filter((_, i) => i !== idx));
  }

  function toggleLinkedDisposition(dispName) {
    setLinkedDispositions((prev) =>
      prev.includes(dispName) ? prev.filter((d) => d !== dispName) : [...prev, dispName]
    );
  }

  async function handleSaveCreatedForm(e) {
    e.preventDefault();
    if (!effectiveCanManage || !formName.trim() || !currentCampaign?.id) return;

    const extraDraft = buildFormFieldFromInput(newFormField, draftFormFields.length);
    const finalFields = extraDraft ? [...draftFormFields, extraDraft] : [...draftFormFields];

    let createdForm = {
      id: `form-${Date.now()}`,
      name: formName.trim(),
      linked_dispositions: [...linkedDispositions],
      fields: finalFields,
      campaign_id: currentCampaign.id,
      project_id: currentCampaign.id,
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "POST",
        headers: buildAuthHeaders(),
        body: JSON.stringify({
          kind: "form",
          name: createdForm.name,
          linked_dispositions: createdForm.linked_dispositions,
          fields: createdForm.fields,
          campaign_id: currentCampaign.id,
          project_id: currentCampaign.id,
          ...tenantPayloadExtra(),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save form.");
        return;
      }
      if (res.data?.form) {
        createdForm = res.data.form;
      }
    }

    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      forms: [...(cur.forms || forms || []), createdForm],
    }));

    setFormName("");
    setLinkedDispositions([]);
    setDraftFormFields([]);
    setNewFormField({ label: "", field_type: "text", optionsText: "" });
    onNotify?.(`Saved form "${createdForm.name}" with ${createdForm.fields.length} field(s).`);
    await onReloadAll?.();
  }

  function startEditForm(fm) {
    setEditingFormId(fm.id);
    setEditFormName(fm.name || "");
    setEditFormLinkedDisps(
      Array.isArray(fm.linked_dispositions) ? [...fm.linked_dispositions] : []
    );
    setEditFormFields(normalizeFormFields(fm.fields));
    setEditAddField({ label: "", field_type: "text", optionsText: "" });
  }

  function toggleEditFormLinkedDisp(dispName) {
    setEditFormLinkedDisps((prev) =>
      prev.includes(dispName) ? prev.filter((d) => d !== dispName) : [...prev, dispName]
    );
  }

  function handleUpdateEditFormField(idx, patch) {
    setEditFormFields((prev) =>
      prev.map((f, i) => {
        if (i !== idx) return f;
        const next = { ...f, ...patch };
        if (patch.label !== undefined) {
          next.key = toKey(patch.label) || f.key || `field_${i + 1}`;
        }
        return next;
      })
    );
  }

  function handleRemoveEditFormField(idx) {
    setEditFormFields((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleAddFieldIntoEditedForm() {
    const built = buildFormFieldFromInput(editAddField, editFormFields.length);
    if (!built) return;
    setEditFormFields((prev) => [...prev, built]);
    setEditAddField({ label: "", field_type: "text", optionsText: "" });
  }

  function handleQuickAddToIntoEditedForm() {
    setEditFormFields((prev) => [
      ...prev,
      { key: "to", label: "To", field_type: "text", options: [] },
    ]);
  }

  async function handleSaveEditedForm(e, fm) {
    e.preventDefault();
    if (!effectiveCanManage || !fm?.id || !editFormName.trim() || !currentCampaign?.id) return;

    const extraField = buildFormFieldFromInput(editAddField, editFormFields.length);
    const mergedFields = normalizeFormFields(
      extraField ? [...editFormFields, extraField] : editFormFields
    );

    const updatedPayload = {
      kind: "form",
      id: fm.id,
      name: editFormName.trim(),
      linked_dispositions: [...editFormLinkedDisps],
      fields: mergedFields,
      campaign_id: currentCampaign.id,
      project_id: currentCampaign.id,
      ...tenantPayloadExtra(),
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "PATCH",
        headers: buildAuthHeaders(),
        body: JSON.stringify(updatedPayload),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to update form.");
        return;
      }
    }

    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      forms: (cur.forms || forms || []).map((item) =>
        item.id === fm.id
          ? {
              ...item,
              name: updatedPayload.name,
              linked_dispositions: updatedPayload.linked_dispositions,
              fields: updatedPayload.fields,
            }
          : item
      ),
    }));

    setEditingFormId(null);
    setEditAddField({ label: "", field_type: "text", optionsText: "" });
    onNotify?.(`Updated form "${updatedPayload.name}".`);
    await onReloadAll?.();
  }

  async function handleDeleteForm(fm) {
    if (!effectiveCanManage || !fm?.id || !currentCampaign?.id) return;
    const confirmed =
      typeof window === "undefined"
        ? true
        : window.confirm(`Delete form "${fm.name}"?`);
    if (!confirmed) return;

    if (session?.access_token) {
      const params = new URLSearchParams({
        kind: "form",
        id: fm.id,
        campaign_id: currentCampaign.id,
        project_id: currentCampaign.id,
      });
      if (profile?.role === "super_admin" && selectedTenantScope) {
        params.set("tenant_id", selectedTenantScope);
      }
      const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to delete form.");
        return;
      }
    }

    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      forms: (cur.forms || forms || []).filter((item) => item.id !== fm.id),
    }));
    if (editingFormId === fm.id) setEditingFormId(null);
    onNotify?.(`Deleted form "${fm.name}".`);
    await onReloadAll?.();
  }

  async function handleSubmitLinkedForm(e, activeForm) {
    e.preventDefault();
    if (!currentCampaign?.id) return;

    const cleanedDynamic = Object.fromEntries(
      Object.entries(formValues.dynamic || {}).filter(
        ([k, v]) => Boolean(k) && v !== undefined && v !== null && String(v).trim() !== ""
      )
    );

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/leads", {
        method: "POST",
        headers: buildAuthHeaders(),
        body: JSON.stringify({
          name: formValues.customer_name,
          phone: formValues.phone,
          disposition: selectedTestDisposition || null,
          custom_fields: {
            form_name: activeForm.name,
            call_form_data: cleanedDynamic,
            form_responses: cleanedDynamic,
            ...cleanedDynamic,
          },
          source: "linked_campaign_form",
          campaign_id: currentCampaign.id,
          project_id: currentCampaign.id,
          ...tenantPayloadExtra(),
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || `Failed to submit "${activeForm.name}".`);
        return;
      }
    }

    setFormValues({ customer_name: "", phone: "", dynamic: {} });
    onNotify?.(
      `Saved "${activeForm.name}" submission under disposition "${selectedTestDisposition}".`
    );
    await onReloadAll?.();
  }

  // --- SMS Templates CRUD (in Settings tab) ---
  async function handleAddSmsTemplate(e) {
    e.preventDefault();
    if (!effectiveCanManage || !smsForm.name.trim() || !smsForm.body.trim() || !currentCampaign?.id)
      return;
    setSavingSms(true);
    try {
      const cleanName = smsForm.name.trim();
      const cleanSenderId = smsForm.sender_id.trim();
      const cleanDltId = smsForm.dlt_template_id.trim();
      const cleanBody = smsForm.body.trim();

      const res = await safeJsonFetch("/api/sms-templates", {
        method: "POST",
        headers: {
          ...buildAuthHeaders(),
          ...buildTemplateAuthHeaders(),
        },
        body: JSON.stringify({
          name: cleanName,
          sender_id: cleanSenderId || null,
          dlt_template_id: cleanDltId || null,
          body: cleanBody,
          is_active: Boolean(smsForm.is_active),
          campaign_id: currentCampaign.id,
          project_id: currentCampaign.id,
          ...tenantPayloadExtra(),
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save SMS template to database.");
        return;
      }

      const srvTpl = res.data?.template || res.data?.sms_template || res.data?.data;
      const created = {
        id: srvTpl?.id || `sms-${Date.now()}`,
        name: cleanName,
        sender_id: cleanSenderId,
        dlt_template_id: cleanDltId,
        body: cleanBody,
        is_active: Boolean(smsForm.is_active),
        campaign_id: currentCampaign.id,
        project_id: currentCampaign.id,
        created_at: new Date().toISOString(),
        ...(srvTpl || {}),
      };

      syncSmsTemplatesState([created, ...(localSmsTemplates || [])]);
      setSmsForm({
        name: "",
        sender_id: "",
        dlt_template_id: "",
        body: "",
        is_active: true,
      });
      onNotify?.(`Saved SMS template "${cleanName}".`);
    } finally {
      setSavingSms(false);
    }
  }

  function startEditSmsTemplate(tpl) {
    setEditingSmsId(tpl.id);
    setEditingSmsForm({
      name: tpl.name || "",
      sender_id: tpl.sender_id || tpl.senderId || "",
      dlt_template_id: tpl.dlt_template_id || tpl.dltTemplateId || "",
      body: tpl.body || tpl.message || tpl.content || "",
      is_active: tpl.is_active !== false,
    });
  }

  async function handleSaveSmsEdit(e, tpl) {
    e.preventDefault();
    if (!effectiveCanManage || !tpl?.id || !editingSmsForm.name.trim() || !editingSmsForm.body.trim())
      return;
    setSavingSms(true);
    try {
      const updatedFields = {
        name: editingSmsForm.name.trim(),
        sender_id: editingSmsForm.sender_id.trim(),
        dlt_template_id: editingSmsForm.dlt_template_id.trim(),
        body: editingSmsForm.body.trim(),
        is_active: Boolean(editingSmsForm.is_active),
      };

      const res = await safeJsonFetch("/api/sms-templates", {
        method: "PATCH",
        headers: {
          ...buildAuthHeaders(),
          ...buildTemplateAuthHeaders(),
        },
        body: JSON.stringify({
          id: tpl.id,
          ...updatedFields,
          campaign_id: currentCampaign?.id,
          project_id: currentCampaign?.id,
          ...tenantPayloadExtra(),
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to update SMS template in database.");
        return;
      }

      const srvTpl = res.data?.template || res.data?.sms_template || res.data?.data || {};
      const nextList = (localSmsTemplates || []).map((item) =>
        item.id === tpl.id ? { ...item, ...updatedFields, ...srvTpl } : item
      );
      syncSmsTemplatesState(nextList);
      setEditingSmsId(null);
      onNotify?.(`Updated SMS template "${updatedFields.name}".`);
    } finally {
      setSavingSms(false);
    }
  }

  async function handleDeleteSmsTemplate(tpl) {
    if (!effectiveCanManage || !tpl?.id) return;
    const confirmed =
      typeof window === "undefined"
        ? true
        : window.confirm(`Delete SMS template "${tpl.name}"?`);
    if (!confirmed) return;

    const params = new URLSearchParams({ id: tpl.id });
    if (currentCampaign?.id) params.set("project_id", currentCampaign.id);
    if (profile?.role === "super_admin" && selectedTenantScope) {
      params.set("tenant_id", selectedTenantScope);
    }
    const res = await safeJsonFetch(`/api/sms-templates?${params.toString()}`, {
      method: "DELETE",
      headers: buildTemplateAuthHeaders(),
    });

    if (!res.ok) {
      onNotify?.(res.data?.error || "Failed to delete SMS template from database.");
      return;
    }

    const nextList = (localSmsTemplates || []).filter((item) => item.id !== tpl.id);
    syncSmsTemplatesState(nextList);
    if (editingSmsId === tpl.id) setEditingSmsId(null);
    onNotify?.(`Deleted SMS template "${tpl.name}".`);
  }

  // --- Email Templates CRUD (in Settings tab) ---
  async function handleAddEmailTemplate(e) {
    e.preventDefault();
    if (
      !effectiveCanManage ||
      !emailForm.name.trim() ||
      !emailForm.subject.trim() ||
      !emailForm.body.trim() ||
      !currentCampaign?.id
    ) {
      return;
    }
    setSavingEmail(true);
    try {
      const cleanName = emailForm.name.trim();
      const cleanSubject = emailForm.subject.trim();
      const cleanBody = emailForm.body.trim();

      const res = await safeJsonFetch("/api/email-templates", {
        method: "POST",
        headers: {
          ...buildAuthHeaders(),
          ...buildTemplateAuthHeaders(),
        },
        body: JSON.stringify({
          name: cleanName,
          subject: cleanSubject,
          body: cleanBody,
          is_active: Boolean(emailForm.is_active),
          campaign_id: currentCampaign.id,
          project_id: currentCampaign.id,
          ...tenantPayloadExtra(),
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save Email template to database.");
        return;
      }

      const srvTpl = res.data?.template || res.data?.email_template || res.data?.data;
      const created = {
        id: srvTpl?.id || `email-${Date.now()}`,
        name: cleanName,
        subject: cleanSubject,
        body: cleanBody,
        is_active: Boolean(emailForm.is_active),
        campaign_id: currentCampaign.id,
        project_id: currentCampaign.id,
        created_at: new Date().toISOString(),
        ...(srvTpl || {}),
      };

      syncEmailTemplatesState([created, ...(localEmailTemplates || [])]);
      setEmailForm({
        name: "",
        subject: "",
        body: "",
        is_active: true,
      });
      onNotify?.(`Saved Email template "${cleanName}".`);
    } finally {
      setSavingEmail(false);
    }
  }

  function startEditEmailTemplate(tpl) {
    setEditingEmailId(tpl.id);
    setEditingEmailForm({
      name: tpl.name || "",
      subject: tpl.subject || "",
      body: tpl.body || tpl.html || tpl.content || "",
      is_active: tpl.is_active !== false,
    });
  }

  async function handleSaveEmailEdit(e, tpl) {
    e.preventDefault();
    if (
      !effectiveCanManage ||
      !tpl?.id ||
      !editingEmailForm.name.trim() ||
      !editingEmailForm.subject.trim() ||
      !editingEmailForm.body.trim()
    ) {
      return;
    }
    setSavingEmail(true);
    try {
      const updatedFields = {
        name: editingEmailForm.name.trim(),
        subject: editingEmailForm.subject.trim(),
        body: editingEmailForm.body.trim(),
        is_active: Boolean(editingEmailForm.is_active),
      };

      const res = await safeJsonFetch("/api/email-templates", {
        method: "PATCH",
        headers: {
          ...buildAuthHeaders(),
          ...buildTemplateAuthHeaders(),
        },
        body: JSON.stringify({
          id: tpl.id,
          ...updatedFields,
          campaign_id: currentCampaign?.id,
          project_id: currentCampaign?.id,
          ...tenantPayloadExtra(),
        }),
      });

      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to update Email template in database.");
        return;
      }

      const srvTpl = res.data?.template || res.data?.email_template || res.data?.data || {};
      const nextList = (localEmailTemplates || []).map((item) =>
        item.id === tpl.id ? { ...item, ...updatedFields, ...srvTpl } : item
      );
      syncEmailTemplatesState(nextList);
      setEditingEmailId(null);
      onNotify?.(`Updated Email template "${updatedFields.name}".`);
    } finally {
      setSavingEmail(false);
    }
  }

  async function handleDeleteEmailTemplate(tpl) {
    if (!effectiveCanManage || !tpl?.id) return;
    const confirmed =
      typeof window === "undefined"
        ? true
        : window.confirm(`Delete Email template "${tpl.name}"?`);
    if (!confirmed) return;

    const params = new URLSearchParams({ id: tpl.id });
    if (currentCampaign?.id) params.set("project_id", currentCampaign.id);
    if (profile?.role === "super_admin" && selectedTenantScope) {
      params.set("tenant_id", selectedTenantScope);
    }
    const res = await safeJsonFetch(`/api/email-templates?${params.toString()}`, {
      method: "DELETE",
      headers: buildTemplateAuthHeaders(),
    });

    if (!res.ok) {
      onNotify?.(res.data?.error || "Failed to delete Email template from database.");
      return;
    }

    const nextList = (localEmailTemplates || []).filter((item) => item.id !== tpl.id);
    syncEmailTemplatesState(nextList);
    if (editingEmailId === tpl.id) setEditingEmailId(null);
    onNotify?.(`Deleted Email template "${tpl.name}".`);
  }

  const showDispositions = activeSection === "all" || activeSection === "disposition";
  const showFields = activeSection === "all" || activeSection === "fields";
  const showForms = activeSection === "all" || activeSection === "forms";
  const showWhatsApp = activeSection === "all" || activeSection === "whatsapp";
  const showSms = activeSection === "all" || activeSection === "sms";
  const showEmail = activeSection === "all" || activeSection === "email";

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {/* Single Hide Phone Number Toggle Bar */}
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
          gap: 12,
        }}
      >
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            fontSize: 13.5,
            fontWeight: 700,
            color: "#0f172a",
            cursor: effectiveCanManage && !savingHidePhone ? "pointer" : "default",
          }}
        >
          <input
            type="checkbox"
            disabled={!effectiveCanManage || savingHidePhone}
            checked={Boolean(currentCampaign?.hide_phone_numbers)}
            onChange={(e) => handleToggleHidePhone(e.target.checked)}
          />
          <span>Hide phone number</span>
        </label>
        <span style={{ fontSize: 12.5, fontWeight: 600, color: "#475569" }}>
          {currentCampaign?.hide_phone_numbers ? "Enabled" : "Disabled"}
          {savingHidePhone ? " (Saving...)" : ""}
        </span>
      </div>

      {/* Section Filter Tabs */}
      <div
        role="tablist"
        aria-label="Campaign Settings Sections"
        style={{
          display: "flex",
          justifyContent: "flex-start",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
          padding: 10,
          borderRadius: 10,
          border: "1px solid #e2e8f0",
          background: "#f8fafc",
        }}
      >
        {SETTINGS_SECTIONS.map((sec) => {
          const isActive = activeSection === sec.id;
          const count = sectionCounts[sec.id];
          return (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveSection(sec.id)}
              style={{
                padding: "8px 14px",
                borderRadius: 8,
                border: isActive ? "1px solid #047857" : "1px solid #cbd5e1",
                background: isActive ? "#ecfdf5" : "#ffffff",
                color: isActive ? "#047857" : "#334155",
                fontWeight: isActive ? 700 : 600,
                fontSize: 13,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <span>{sec.label}</span>
              {typeof count === "number" && (
                <span
                  style={{
                    padding: "1px 7px",
                    borderRadius: 999,
                    fontSize: 11,
                    fontWeight: 700,
                    background: isActive ? "#d1fae5" : "#e2e8f0",
                    color: isActive ? "#065f46" : "#334155",
                  }}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* DISPOSITIONS SECTION */}
      {showDispositions && (
        <div
          style={{
            padding: 18,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#ffffff",
          }}
        >
          <h4 style={{ marginTop: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
            Disposition (Primary &amp; Secondary — {dispositions.length})
          </h4>

          {effectiveCanManage && (
            <form
              onSubmit={handleAddDisposition}
              style={{
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                alignItems: "center",
                marginBottom: 14,
              }}
            >
              <input
                placeholder="Primary disposition (e.g. Interested)"
                value={primaryDispName}
                onChange={(e) => setPrimaryDispName(e.target.value)}
                required
                style={{
                  padding: "7px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  minWidth: 190,
                  fontSize: 13,
                }}
              />
              <input
                placeholder="Secondary dispositions (comma separated)"
                value={secondaryDispInput}
                onChange={(e) => setSecondaryDispInput(e.target.value)}
                style={{
                  padding: "7px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  minWidth: 230,
                  fontSize: 13,
                }}
              />
              <label style={{ fontSize: 12.5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={requiresFollowup}
                  onChange={(e) => setRequiresFollowup(e.target.checked)}
                />{" "}
                Follow-Up
              </label>
              <button
                type="submit"
                style={{
                  padding: "7px 14px",
                  borderRadius: 7,
                  border: "1px solid #1d4ed8",
                  background: "#2563eb",
                  color: "#ffffff",
                  fontWeight: 600,
                  fontSize: 12.5,
                  cursor: "pointer",
                }}
              >
                + Add Disposition
              </button>
            </form>
          )}

          <table
            border="1"
            cellPadding="8"
            style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
          >
            <thead>
              <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                <th>Primary Disposition</th>
                <th>Secondary Dispositions</th>
                <th>Follow-Up</th>
                {effectiveCanManage && <th>Modify</th>}
              </tr>
            </thead>
            <tbody>
              {(dispositions || []).map((d) => {
                const isEditing = editingDispId === d.id;
                const secList = normalizeSecondaryList(d);
                return (
                  <tr key={d.id}>
                    <td>
                      {isEditing ? (
                        <input
                          value={editingDispForm.name}
                          onChange={(e) =>
                            setEditingDispForm((f) => ({ ...f, name: e.target.value }))
                          }
                          style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                        />
                      ) : (
                        <strong>{d.name}</strong>
                      )}
                    </td>
                    <td>
                      {isEditing ? (
                        <input
                          placeholder="Sub1, Sub2"
                          value={editingDispForm.secondaryText}
                          onChange={(e) =>
                            setEditingDispForm((f) => ({ ...f, secondaryText: e.target.value }))
                          }
                          style={{
                            padding: "5px 8px",
                            borderRadius: 6,
                            border: "1px solid #cbd5e1",
                            width: "100%",
                            boxSizing: "border-box",
                          }}
                        />
                      ) : secList.length > 0 ? (
                        secList.join(", ")
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {isEditing ? (
                        <label style={{ fontSize: 12, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={editingDispForm.requires_followup}
                            onChange={(e) =>
                              setEditingDispForm((f) => ({
                                ...f,
                                requires_followup: e.target.checked,
                              }))
                            }
                          />{" "}
                          Follow-Up
                        </label>
                      ) : d.requires_followup ? (
                        "Required"
                      ) : (
                        "Standard"
                      )}
                    </td>
                    {effectiveCanManage && (
                      <td>
                        {isEditing ? (
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              onClick={(e) => handleSaveDispositionEdit(e, d)}
                              style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingDispId(null)}
                              style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDispId(d.id);
                                setEditingDispForm({
                                  name: d.name || "",
                                  secondaryText: secList.join(", "),
                                  requires_followup: Boolean(d.requires_followup),
                                });
                              }}
                              style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteDisposition(d)}
                              style={{
                                padding: "4px 9px",
                                borderRadius: 6,
                                border: "1px solid #fecaca",
                                background: "#fef2f2",
                                color: "#991b1b",
                                cursor: "pointer",
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {(dispositions || []).length === 0 && (
                <tr>
                  <td colSpan={effectiveCanManage ? 4 : 3} style={{ color: "#64748b" }}>
                    No dispositions added yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* CAMPAIGN CUSTOM FIELDS SECTION */}
      {showFields && (
        <div
          style={{
            padding: 18,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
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
              gap: 8,
            }}
          >
            <div>
              <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
                Campaign Field — Custom Call Capture ({resolvedCallFields.length})
              </h4>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                Custom fields displayed while talking on a call to capture customer details.
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {effectiveCanManage && !hasToFieldInCampaign && (
                <button
                  type="button"
                  onClick={handleQuickAddToField}
                  style={{
                    padding: "7px 12px",
                    borderRadius: 7,
                    border: "1px solid #047857",
                    background: "#ecfdf5",
                    color: "#065f46",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  + Add &ldquo;To&rdquo; Field
                </button>
              )}
              {effectiveCanManage && (resolvedCallFields || []).length > 0 && (
                <button
                  type="button"
                  onClick={handleApplyFieldFlags}
                  style={{
                    padding: "7px 14px",
                    borderRadius: 7,
                    border: "1px solid #1d4ed8",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Apply Field Settings
                </button>
              )}
            </div>
          </div>

          {effectiveCanManage && (
            <form
              onSubmit={handleAddCampaignField}
              style={{
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <input
                placeholder="Field label (e.g. To, City, Budget)"
                value={fieldForm.label}
                onChange={(e) => setFieldForm((f) => ({ ...f, label: e.target.value }))}
                required
                style={{
                  padding: "7px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  minWidth: 190,
                  fontSize: 13,
                }}
              />
              <select
                value={fieldForm.field_type}
                onChange={(e) => setFieldForm((f) => ({ ...f, field_type: e.target.value }))}
                style={{ padding: "7px 9px", borderRadius: 7, border: "1px solid #cbd5e1" }}
              >
                <option value="text">Text</option>
                <option value="number">Number</option>
                <option value="select">Dropdown</option>
                <option value="radio">Radio</option>
                <option value="date">Date</option>
              </select>
              {["select", "radio"].includes(fieldForm.field_type) && (
                <input
                  placeholder="Options (comma separated)"
                  value={fieldForm.optionsText}
                  onChange={(e) => setFieldForm((f) => ({ ...f, optionsText: e.target.value }))}
                  style={{
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    minWidth: 200,
                    fontSize: 13,
                  }}
                />
              )}
              <label style={{ fontSize: 12.5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={fieldForm.is_editable}
                  onChange={(e) => setFieldForm((f) => ({ ...f, is_editable: e.target.checked }))}
                />{" "}
                Editable
              </label>
              <label style={{ fontSize: 12.5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={fieldForm.is_displayed}
                  onChange={(e) => setFieldForm((f) => ({ ...f, is_displayed: e.target.checked }))}
                />{" "}
                Display
              </label>
              <button
                type="submit"
                style={{
                  padding: "7px 14px",
                  borderRadius: 7,
                  border: "1px solid #1d4ed8",
                  background: "#2563eb",
                  color: "#ffffff",
                  fontWeight: 600,
                  fontSize: 12.5,
                  cursor: "pointer",
                }}
              >
                + Add Field
              </button>
            </form>
          )}

          <table
            border="1"
            cellPadding="8"
            style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
          >
            <thead>
              <tr style={{ background: "#f8fafc", textAlign: "left" }}>
                <th>Field Label</th>
                <th>Type</th>
                <th>Editable</th>
                <th>Display</th>
                {effectiveCanManage && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {(resolvedCallFields || []).map((cf) => {
                const isEditingThis = editingFieldId === cf.id;
                const draft = fieldDraftFlags[cf.id] || {
                  is_editable: cf.is_editable !== false,
                  is_displayed: cf.is_displayed !== false,
                };
                return (
                  <tr key={cf.id}>
                    <td>
                      {isEditingThis ? (
                        <input
                          value={editingFieldForm.label}
                          onChange={(e) =>
                            setEditingFieldForm((f) => ({ ...f, label: e.target.value }))
                          }
                          style={{
                            padding: "5px 8px",
                            borderRadius: 6,
                            border: "1px solid #cbd5e1",
                          }}
                        />
                      ) : (
                        <>
                          <strong>{cf.label}</strong>{" "}
                          {cf.field_key && (
                            <span style={{ fontSize: 11, color: "#64748b" }}>
                              ({cf.field_key})
                            </span>
                          )}
                        </>
                      )}
                    </td>
                    <td>
                      {isEditingThis ? (
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <select
                            value={editingFieldForm.field_type}
                            onChange={(e) =>
                              setEditingFieldForm((f) => ({ ...f, field_type: e.target.value }))
                            }
                            style={{ padding: "5px 7px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          >
                            <option value="text">Text</option>
                            <option value="number">Number</option>
                            <option value="select">Dropdown</option>
                            <option value="radio">Radio</option>
                            <option value="date">Date</option>
                          </select>
                          {["select", "radio"].includes(editingFieldForm.field_type) && (
                            <input
                              placeholder="Options (comma separated)"
                              value={editingFieldForm.optionsText}
                              onChange={(e) =>
                                setEditingFieldForm((f) => ({
                                  ...f,
                                  optionsText: e.target.value,
                                }))
                              }
                              style={{
                                padding: "5px 8px",
                                borderRadius: 6,
                                border: "1px solid #cbd5e1",
                              }}
                            />
                          )}
                        </div>
                      ) : (
                        <code>{cf.field_type || "text"}</code>
                      )}
                    </td>
                    <td>
                      <label style={{ fontSize: 12, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          disabled={!effectiveCanManage}
                          checked={
                            isEditingThis
                              ? Boolean(editingFieldForm.is_editable)
                              : Boolean(draft.is_editable)
                          }
                          onChange={(e) => {
                            if (isEditingThis) {
                              setEditingFieldForm((f) => ({
                                ...f,
                                is_editable: e.target.checked,
                              }));
                            } else {
                              setFieldDraftFlags((prev) => ({
                                ...prev,
                                [cf.id]: { ...draft, is_editable: e.target.checked },
                              }));
                            }
                          }}
                        />{" "}
                        {(isEditingThis ? editingFieldForm.is_editable : draft.is_editable)
                          ? "Editable"
                          : "Read-Only"}
                      </label>
                    </td>
                    <td>
                      <label style={{ fontSize: 12, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          disabled={!effectiveCanManage}
                          checked={
                            isEditingThis
                              ? Boolean(editingFieldForm.is_displayed)
                              : Boolean(draft.is_displayed)
                          }
                          onChange={(e) => {
                            if (isEditingThis) {
                              setEditingFieldForm((f) => ({
                                ...f,
                                is_displayed: e.target.checked,
                              }));
                            } else {
                              setFieldDraftFlags((prev) => ({
                                ...prev,
                                [cf.id]: { ...draft, is_displayed: e.target.checked },
                              }));
                            }
                          }}
                        />{" "}
                        {(isEditingThis ? editingFieldForm.is_displayed : draft.is_displayed)
                          ? "Display"
                          : "Hidden"}
                      </label>
                    </td>
                    {effectiveCanManage && (
                      <td>
                        {isEditingThis ? (
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              onClick={(e) => handleSaveCampaignFieldEdit(e, cf)}
                              style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingFieldId(null)}
                              style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              onClick={() => startEditCampaignField(cf)}
                              style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCampaignField(cf)}
                              style={{
                                padding: "4px 9px",
                                borderRadius: 6,
                                border: "1px solid #fecaca",
                                background: "#fef2f2",
                                color: "#991b1b",
                                cursor: "pointer",
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {(resolvedCallFields || []).length === 0 && (
                <tr>
                  <td colSpan={effectiveCanManage ? 5 : 4} style={{ color: "#64748b" }}>
                    No campaign fields added yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* DISPOSITION FORMS SECTION */}
      {showForms && (
        <div
          style={{
            padding: 18,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#ffffff",
            display: "grid",
            gap: 14,
          }}
        >
          <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
            Disposition Forms ({forms.length})
          </h4>

          {effectiveCanManage && (
            <form onSubmit={handleSaveCreatedForm} style={{ display: "grid", gap: 12 }}>
              <label style={{ fontSize: 12, fontWeight: 700, maxWidth: 360, color: "#334155" }}>
                Form Name *
                <input
                  required
                  placeholder="e.g. Customer info"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    marginTop: 4,
                    boxSizing: "border-box",
                  }}
                />
              </label>

              <div style={{ display: "grid", gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
                  Link Form to Disposition(s):
                </span>
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 12.5 }}>
                  {(dispositions || []).map((d) => (
                    <label
                      key={d.id}
                      style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}
                    >
                      <input
                        type="checkbox"
                        checked={linkedDispositions.includes(d.name)}
                        onChange={() => toggleLinkedDisposition(d.name)}
                      />
                      {d.name}
                    </label>
                  ))}
                </div>
              </div>

              <div
                style={{
                  padding: 12,
                  borderRadius: 8,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  display: "grid",
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <strong style={{ fontSize: 12 }}>
                    Add Field to &ldquo;{formName || "Form"}&rdquo;
                  </strong>
                  <button
                    type="button"
                    onClick={handleQuickAddToIntoDraftForm}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      border: "1px solid #86efac",
                      background: "#f0fdf4",
                      color: "#166534",
                      fontWeight: 700,
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    + Add &ldquo;To&rdquo; Field
                  </button>
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <input
                    placeholder="Field label (e.g. To, Remark, City)"
                    value={newFormField.label}
                    onChange={(e) =>
                      setNewFormField((f) => ({ ...f, label: e.target.value }))
                    }
                    style={{
                      padding: "6px 9px",
                      borderRadius: 7,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                    }}
                  />
                  <select
                    value={newFormField.field_type}
                    onChange={(e) =>
                      setNewFormField((f) => ({ ...f, field_type: e.target.value }))
                    }
                    style={{
                      padding: "6px 9px",
                      borderRadius: 7,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                    }}
                  >
                    <option value="text">Text</option>
                    <option value="number">Number</option>
                    <option value="select">Dropdown</option>
                    <option value="radio">Radio</option>
                    <option value="date">Date</option>
                  </select>
                  {["select", "radio"].includes(newFormField.field_type) && (
                    <input
                      placeholder="Options (comma separated)"
                      value={newFormField.optionsText}
                      onChange={(e) =>
                        setNewFormField((f) => ({ ...f, optionsText: e.target.value }))
                      }
                      style={{
                        padding: "6px 9px",
                        borderRadius: 7,
                        border: "1px solid #cbd5e1",
                        background: "#ffffff",
                        minWidth: 220,
                      }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={handleAddFieldToFormDraft}
                    style={{
                      padding: "6px 11px",
                      borderRadius: 7,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      fontWeight: 600,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    + Add Field
                  </button>
                </div>

                {draftFormFields.length > 0 && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
                    {draftFormFields.map((df, i) => (
                      <span
                        key={`${df.key}-${i}`}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          padding: "3px 8px",
                          borderRadius: 6,
                          background: "#ffffff",
                          border: "1px solid #cbd5e1",
                        }}
                      >
                        <strong>{df.label}</strong> ({df.field_type}
                        {df.options?.length ? `: ${df.options.join(", ")}` : ""})
                        <button
                          type="button"
                          onClick={() => handleRemoveFieldFromDraftForm(i)}
                          style={{
                            border: "none",
                            background: "transparent",
                            color: "#dc2626",
                            fontWeight: 700,
                            cursor: "pointer",
                            padding: 0,
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <button
                  type="submit"
                  style={{
                    padding: "7px 14px",
                    borderRadius: 7,
                    border: "1px solid #15803d",
                    background: "#16a34a",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  Save Form
                </button>
              </div>
            </form>
          )}

          {/* Existing Forms List with Full Edit & Delete */}
          <div style={{ display: "grid", gap: 10 }}>
            {(forms || []).map((fm) => {
              const isEditingThisForm = editingFormId === fm.id;
              const linkedList = Array.isArray(fm.linked_dispositions)
                ? fm.linked_dispositions
                : [];
              const fieldsList = normalizeFormFields(fm.fields);

              return (
                <div
                  key={fm.id}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                  }}
                >
                  {isEditingThisForm ? (
                    <form
                      onSubmit={(e) => handleSaveEditedForm(e, fm)}
                      style={{ display: "grid", gap: 10 }}
                    >
                      <label
                        style={{ fontSize: 12, fontWeight: 700, color: "#334155", maxWidth: 340 }}
                      >
                        Form Name *
                        <input
                          required
                          value={editFormName}
                          onChange={(e) => setEditFormName(e.target.value)}
                          style={{
                            width: "100%",
                            padding: "6px 9px",
                            borderRadius: 6,
                            border: "1px solid #cbd5e1",
                            marginTop: 4,
                            boxSizing: "border-box",
                          }}
                        />
                      </label>

                      <div
                        style={{
                          display: "flex",
                          gap: 10,
                          flexWrap: "wrap",
                          alignItems: "center",
                          fontSize: 12.5,
                        }}
                      >
                        <strong style={{ color: "#334155" }}>Linked Dispositions:</strong>
                        {(dispositions || []).map((d) => (
                          <label
                            key={d.id}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                              cursor: "pointer",
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={editFormLinkedDisps.includes(d.name)}
                              onChange={() => toggleEditFormLinkedDisp(d.name)}
                            />
                            {d.name}
                          </label>
                        ))}
                      </div>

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
                          <strong style={{ fontSize: 12.5, color: "#334155" }}>
                            Form Fields ({editFormFields.length})
                          </strong>
                          <button
                            type="button"
                            onClick={handleQuickAddToIntoEditedForm}
                            style={{
                              padding: "4px 9px",
                              borderRadius: 6,
                              border: "1px solid #86efac",
                              background: "#f0fdf4",
                              color: "#166534",
                              fontWeight: 700,
                              fontSize: 11.5,
                              cursor: "pointer",
                            }}
                          >
                            + Add &ldquo;To&rdquo; Field
                          </button>
                        </div>

                        {editFormFields.map((ff, idx) => (
                          <div
                            key={`${ff.key}-${idx}`}
                            style={{
                              display: "flex",
                              gap: 8,
                              flexWrap: "wrap",
                              alignItems: "center",
                              padding: 8,
                              borderRadius: 6,
                              background: "#f8fafc",
                              border: "1px solid #e2e8f0",
                            }}
                          >
                            <input
                              value={ff.label}
                              onChange={(e) =>
                                handleUpdateEditFormField(idx, { label: e.target.value })
                              }
                              placeholder="Field label"
                              style={{
                                padding: "5px 8px",
                                borderRadius: 6,
                                border: "1px solid #cbd5e1",
                              }}
                            />
                            <select
                              value={ff.field_type}
                              onChange={(e) =>
                                handleUpdateEditFormField(idx, { field_type: e.target.value })
                              }
                              style={{
                                padding: "5px 8px",
                                borderRadius: 6,
                                border: "1px solid #cbd5e1",
                              }}
                            >
                              <option value="text">Text</option>
                              <option value="number">Number</option>
                              <option value="select">Dropdown</option>
                              <option value="radio">Radio</option>
                              <option value="date">Date</option>
                            </select>
                            {["select", "radio"].includes(ff.field_type) && (
                              <input
                                value={(ff.options || []).join(", ")}
                                onChange={(e) =>
                                  handleUpdateEditFormField(idx, {
                                    options: normalizeOptionsList(e.target.value),
                                  })
                                }
                                placeholder="Options (comma separated)"
                                style={{
                                  padding: "5px 8px",
                                  borderRadius: 6,
                                  border: "1px solid #cbd5e1",
                                }}
                              />
                            )}
                            <button
                              type="button"
                              onClick={() => handleRemoveEditFormField(idx)}
                              style={{
                                padding: "4px 9px",
                                borderRadius: 6,
                                border: "1px solid #fecaca",
                                background: "#fef2f2",
                                color: "#991b1b",
                                cursor: "pointer",
                                fontSize: 12,
                              }}
                            >
                              Remove
                            </button>
                          </div>
                        ))}

                        <div
                          style={{
                            display: "flex",
                            gap: 8,
                            flexWrap: "wrap",
                            alignItems: "center",
                            marginTop: 4,
                          }}
                        >
                          <input
                            placeholder="New field label..."
                            value={editAddField.label}
                            onChange={(e) =>
                              setEditAddField((f) => ({ ...f, label: e.target.value }))
                            }
                            style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          />
                          <select
                            value={editAddField.field_type}
                            onChange={(e) =>
                              setEditAddField((f) => ({ ...f, field_type: e.target.value }))
                            }
                            style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                          >
                            <option value="text">Text</option>
                            <option value="number">Number</option>
                            <option value="select">Dropdown</option>
                            <option value="radio">Radio</option>
                            <option value="date">Date</option>
                          </select>
                          {["select", "radio"].includes(editAddField.field_type) && (
                            <input
                              placeholder="Options (comma separated)"
                              value={editAddField.optionsText}
                              onChange={(e) =>
                                setEditAddField((f) => ({ ...f, optionsText: e.target.value }))
                              }
                              style={{
                                padding: "5px 8px",
                                borderRadius: 6,
                                border: "1px solid #cbd5e1",
                              }}
                            />
                          )}
                          <button
                            type="button"
                            onClick={handleAddFieldIntoEditedForm}
                            style={{
                              padding: "5px 10px",
                              borderRadius: 6,
                              border: "1px solid #cbd5e1",
                              background: "#f8fafc",
                              fontWeight: 600,
                              fontSize: 12,
                              cursor: "pointer",
                            }}
                          >
                            + Add Field
                          </button>
                        </div>
                      </div>

                      <div style={{ display: "flex", gap: 8 }}>
                        <button
                          type="submit"
                          style={{
                            padding: "6px 13px",
                            borderRadius: 6,
                            border: "1px solid #15803d",
                            background: "#16a34a",
                            color: "#ffffff",
                            fontWeight: 700,
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          Save Form
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingFormId(null)}
                          style={{
                            padding: "6px 12px",
                            borderRadius: 6,
                            border: "1px solid #cbd5e1",
                            background: "#ffffff",
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "grid", gap: 4 }}>
                        <div
                          style={{
                            display: "flex",
                            gap: 8,
                            alignItems: "center",
                            flexWrap: "wrap",
                          }}
                        >
                          <strong style={{ fontSize: 13.5, color: "#0f172a" }}>{fm.name}</strong>
                          {linkedList.length > 0 && (
                            <span style={{ fontSize: 12, color: "#64748b" }}>
                              → {linkedList.join(", ")}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 12, color: "#475569" }}>
                          Fields:{" "}
                          {fieldsList.length > 0
                            ? fieldsList.map((f) => `${f.label} (${f.field_type})`).join(", ")
                            : "None"}
                        </div>
                      </div>

                      {effectiveCanManage && (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => startEditForm(fm)}
                            style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteForm(fm)}
                            style={{
                              padding: "4px 9px",
                              borderRadius: 6,
                              border: "1px solid #fecaca",
                              background: "#fef2f2",
                              color: "#991b1b",
                              cursor: "pointer",
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Preview / Fill Linked Form */}
          <div
            style={{
              paddingTop: 12,
              borderTop: "1px solid #e2e8f0",
              display: "grid",
              gap: 10,
            }}
          >
            <label style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
              Select Disposition to Fill Linked Form:{" "}
              <select
                value={selectedTestDisposition}
                onChange={(e) => setSelectedTestDisposition(e.target.value)}
                style={{ padding: "6px 10px", borderRadius: 7, border: "1px solid #cbd5e1" }}
              >
                <option value="">-- Choose Disposition --</option>
                {(dispositions || []).map((d) => (
                  <option key={d.id} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>

            {visibleFormsForDisposition.map((activeForm) => (
              <form
                key={activeForm.id}
                onSubmit={(e) => handleSubmitLinkedForm(e, activeForm)}
                style={{
                  padding: 12,
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                  gap: 10,
                }}
              >
                <div style={{ gridColumn: "1 / -1", fontWeight: 700, fontSize: 13 }}>
                  Form: {activeForm.name} (Disposition: {selectedTestDisposition})
                </div>
                <input
                  required
                  placeholder="Customer Name *"
                  value={formValues.customer_name}
                  onChange={(e) =>
                    setFormValues((f) => ({ ...f, customer_name: e.target.value }))
                  }
                  style={{ padding: "6px 9px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                <input
                  required
                  placeholder="Phone *"
                  value={formValues.phone}
                  onChange={(e) => setFormValues((f) => ({ ...f, phone: e.target.value }))}
                  style={{ padding: "6px 9px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                />
                {(activeForm.fields || []).map((ff) => {
                  const val = formValues.dynamic[ff.key] ?? "";
                  if (ff.field_type === "select") {
                    return (
                      <select
                        key={ff.key}
                        value={val}
                        onChange={(e) =>
                          setFormValues((f) => ({
                            ...f,
                            dynamic: { ...f.dynamic, [ff.key]: e.target.value },
                          }))
                        }
                        style={{ padding: "6px 9px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                      >
                        <option value="">-- {ff.label} --</option>
                        {(ff.options || []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    );
                  }
                  if (ff.field_type === "radio") {
                    return (
                      <div
                        key={ff.key}
                        style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}
                      >
                        <strong>{ff.label}:</strong>
                        {(ff.options || []).map((opt) => (
                          <label key={opt} style={{ cursor: "pointer" }}>
                            <input
                              type="radio"
                              name={`dyn_${activeForm.id}_${ff.key}`}
                              checked={val === opt}
                              onChange={() =>
                                setFormValues((f) => ({
                                  ...f,
                                  dynamic: { ...f.dynamic, [ff.key]: opt },
                                }))
                              }
                            />{" "}
                            {opt}
                          </label>
                        ))}
                      </div>
                    );
                  }
                  return (
                    <input
                      key={ff.key}
                      type={
                        ff.field_type === "number"
                          ? "number"
                          : ff.field_type === "date"
                          ? "date"
                          : "text"
                      }
                      placeholder={ff.label}
                      value={val}
                      onChange={(e) =>
                        setFormValues((f) => ({
                          ...f,
                          dynamic: { ...f.dynamic, [ff.key]: e.target.value },
                        }))
                      }
                      style={{ padding: "6px 9px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                    />
                  );
                })}
                <button
                  type="submit"
                  style={{
                    padding: "7px 12px",
                    borderRadius: 6,
                    border: "1px solid #15803d",
                    background: "#16a34a",
                    color: "#ffffff",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Submit {activeForm.name}
                </button>
              </form>
            ))}
          </div>
        </div>
      )}

      {/* WHATSAPP TEMPLATES SECTION */}
      {showWhatsApp && currentCampaign?.id && (
        <div
          style={{
            padding: 18,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#ffffff",
          }}
        >
          <CampaignWhatsAppTemplatesTab
            projectId={currentCampaign.id}
            customFields={resolvedCallFields}
            authHeaders={buildTemplateAuthHeaders()}
            onTemplatesChange={(list) => {
              if (Array.isArray(list)) setWhatsappCount(list.length);
            }}
            onTemplatesCountChange={(cnt) => {
              if (typeof cnt === "number") setWhatsappCount(cnt);
            }}
          />
        </div>
      )}

      {/* SMS TEMPLATES SECTION */}
      {showSms && currentCampaign?.id && (
        <div
          style={{
            padding: 18,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#ffffff",
            display: "grid",
            gap: 14,
          }}
        >
          <div>
            <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
              SMS Templates ({campaignSmsTemplates.length})
            </h4>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              Use placeholders like {"{{customer_name}}"}, {"{{phone}}"}, or {"{{campaign_name}}"}.
            </div>
          </div>

          {effectiveCanManage && (
            <form onSubmit={handleAddSmsTemplate} style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  required
                  placeholder="Template name *"
                  value={smsForm.name}
                  onChange={(e) => setSmsForm((f) => ({ ...f, name: e.target.value }))}
                  style={{
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    minWidth: 180,
                    fontSize: 13,
                  }}
                />
                <input
                  placeholder="Sender ID (optional)"
                  value={smsForm.sender_id}
                  onChange={(e) => setSmsForm((f) => ({ ...f, sender_id: e.target.value }))}
                  style={{
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    minWidth: 150,
                    fontSize: 13,
                  }}
                />
                <input
                  placeholder="DLT Template ID (optional)"
                  value={smsForm.dlt_template_id}
                  onChange={(e) =>
                    setSmsForm((f) => ({ ...f, dlt_template_id: e.target.value }))
                  }
                  style={{
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    minWidth: 180,
                    fontSize: 13,
                  }}
                />
                <label style={{ fontSize: 12.5, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={smsForm.is_active}
                    onChange={(e) => setSmsForm((f) => ({ ...f, is_active: e.target.checked }))}
                  />{" "}
                  Active
                </label>
              </div>

              <textarea
                required
                rows={3}
                placeholder="SMS message body (e.g. Hi {{customer_name}}, thanks for speaking with us regarding {{campaign_name}}.) *"
                value={smsForm.body}
                onChange={(e) => setSmsForm((f) => ({ ...f, body: e.target.value }))}
                style={{
                  width: "100%",
                  padding: "8px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                  boxSizing: "border-box",
                }}
              />

              {smsForm.body.trim() && (
                <div
                  style={{
                    padding: "8px 12px",
                    borderRadius: 7,
                    background: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    fontSize: 12,
                    color: "#334155",
                  }}
                >
                  <strong>Sample Preview:</strong>{" "}
                  {renderTemplatePreview(smsForm.body, mergeSampleMap)}
                </div>
              )}

              <div>
                <button
                  type="submit"
                  disabled={savingSms}
                  style={{
                    padding: "7px 14px",
                    borderRadius: 7,
                    border: "1px solid #1d4ed8",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontWeight: 600,
                    fontSize: 12.5,
                    cursor: savingSms ? "not-allowed" : "pointer",
                  }}
                >
                  {savingSms ? "Saving..." : "+ Save SMS Template"}
                </button>
              </div>
            </form>
          )}

          <div style={{ display: "grid", gap: 10 }}>
            {campaignSmsTemplates.map((tpl) => {
              const isEditingThis = editingSmsId === tpl.id;
              const bodyText = tpl.body || tpl.message || tpl.content || "";
              return (
                <div
                  key={tpl.id}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: "1px solid #cbd5e1",
                    background: "#f8fafc",
                  }}
                >
                  {isEditingThis ? (
                    <form onSubmit={(e) => handleSaveSmsEdit(e, tpl)} style={{ display: "grid", gap: 8 }}>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                        <input
                          required
                          value={editingSmsForm.name}
                          onChange={(e) =>
                            setEditingSmsForm((f) => ({ ...f, name: e.target.value }))
                          }
                          placeholder="Template name *"
                          style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                        />
                        <input
                          value={editingSmsForm.sender_id}
                          onChange={(e) =>
                            setEditingSmsForm((f) => ({ ...f, sender_id: e.target.value }))
                          }
                          placeholder="Sender ID"
                          style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                        />
                        <input
                          value={editingSmsForm.dlt_template_id}
                          onChange={(e) =>
                            setEditingSmsForm((f) => ({ ...f, dlt_template_id: e.target.value }))
                          }
                          placeholder="DLT Template ID"
                          style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                        />
                        <label style={{ fontSize: 12, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={editingSmsForm.is_active}
                            onChange={(e) =>
                              setEditingSmsForm((f) => ({ ...f, is_active: e.target.checked }))
                            }
                          />{" "}
                          Active
                        </label>
                      </div>
                      <textarea
                        required
                        rows={3}
                        value={editingSmsForm.body}
                        onChange={(e) =>
                          setEditingSmsForm((f) => ({ ...f, body: e.target.value }))
                        }
                        style={{
                          width: "100%",
                          padding: "6px 9px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          boxSizing: "border-box",
                        }}
                      />
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="submit"
                          disabled={savingSms}
                          style={{ padding: "4px 10px", borderRadius: 6, cursor: "pointer" }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSmsId(null)}
                          style={{ padding: "4px 10px", borderRadius: 6, cursor: "pointer" }}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "grid", gap: 4 }}>
                        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                          <strong style={{ fontSize: 13.5, color: "#0f172a" }}>{tpl.name}</strong>
                          <span style={{ fontSize: 11.5, color: "#475569" }}>
                            {tpl.is_active === false ? "Inactive" : "Active"}
                          </span>
                          {(tpl.sender_id || tpl.dlt_template_id) && (
                            <span style={{ fontSize: 11.5, color: "#64748b" }}>
                              {tpl.sender_id ? `Sender: ${tpl.sender_id}` : ""}
                              {tpl.sender_id && tpl.dlt_template_id ? " • " : ""}
                              {tpl.dlt_template_id ? `DLT: ${tpl.dlt_template_id}` : ""}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 12.5, color: "#334155", whiteSpace: "pre-wrap" }}>
                          {bodyText}
                        </div>
                      </div>
                      {effectiveCanManage && (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => startEditSmsTemplate(tpl)}
                            style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSmsTemplate(tpl)}
                            style={{
                              padding: "4px 9px",
                              borderRadius: 6,
                              border: "1px solid #fecaca",
                              background: "#fef2f2",
                              color: "#991b1b",
                              cursor: "pointer",
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {campaignSmsTemplates.length === 0 && (
              <div style={{ fontSize: 12.5, color: "#64748b" }}>
                No SMS templates configured for this campaign yet.
              </div>
            )}
          </div>
        </div>
      )}

      {/* EMAIL TEMPLATES SECTION */}
      {showEmail && currentCampaign?.id && (
        <div
          style={{
            padding: 18,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#ffffff",
            display: "grid",
            gap: 14,
          }}
        >
          <div>
            <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
              Email Templates ({campaignEmailTemplates.length})
            </h4>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              Use placeholders like {"{{customer_name}}"}, {"{{email}}"}, or {"{{campaign_name}}"}.
            </div>
          </div>

          {effectiveCanManage && (
            <form onSubmit={handleAddEmailTemplate} style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  required
                  placeholder="Template name *"
                  value={emailForm.name}
                  onChange={(e) => setEmailForm((f) => ({ ...f, name: e.target.value }))}
                  style={{
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    minWidth: 180,
                    fontSize: 13,
                  }}
                />
                <input
                  required
                  placeholder="Email subject *"
                  value={emailForm.subject}
                  onChange={(e) => setEmailForm((f) => ({ ...f, subject: e.target.value }))}
                  style={{
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    minWidth: 260,
                    fontSize: 13,
                  }}
                />
                <label style={{ fontSize: 12.5, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={emailForm.is_active}
                    onChange={(e) => setEmailForm((f) => ({ ...f, is_active: e.target.checked }))}
                  />{" "}
                  Active
                </label>
              </div>

              <textarea
                required
                rows={4}
                placeholder="Email body *"
                value={emailForm.body}
                onChange={(e) => setEmailForm((f) => ({ ...f, body: e.target.value }))}
                style={{
                  width: "100%",
                  padding: "8px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  fontSize: 13,
                  boxSizing: "border-box",
                }}
              />

              {(emailForm.subject.trim() || emailForm.body.trim()) && (
                <div
                  style={{
                    padding: "8px 12px",
                    borderRadius: 7,
                    background: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    fontSize: 12,
                    color: "#334155",
                    display: "grid",
                    gap: 4,
                  }}
                >
                  <div>
                    <strong>Subject Preview:</strong>{" "}
                    {renderTemplatePreview(emailForm.subject, mergeSampleMap)}
                  </div>
                  <div>
                    <strong>Body Preview:</strong>{" "}
                    {renderTemplatePreview(emailForm.body, mergeSampleMap)}
                  </div>
                </div>
              )}

              <div>
                <button
                  type="submit"
                  disabled={savingEmail}
                  style={{
                    padding: "7px 14px",
                    borderRadius: 7,
                    border: "1px solid #1d4ed8",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontWeight: 600,
                    fontSize: 12.5,
                    cursor: savingEmail ? "not-allowed" : "pointer",
                  }}
                >
                  {savingEmail ? "Saving..." : "+ Save Email Template"}
                </button>
              </div>
            </form>
          )}

          <div style={{ display: "grid", gap: 10 }}>
            {campaignEmailTemplates.map((tpl) => {
              const isEditingThis = editingEmailId === tpl.id;
              const bodyText = tpl.body || tpl.html || tpl.content || "";
              return (
                <div
                  key={tpl.id}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: "1px solid #cbd5e1",
                    background: "#f8fafc",
                  }}
                >
                  {isEditingThis ? (
                    <form
                      onSubmit={(e) => handleSaveEmailEdit(e, tpl)}
                      style={{ display: "grid", gap: 8 }}
                    >
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                        <input
                          required
                          value={editingEmailForm.name}
                          onChange={(e) =>
                            setEditingEmailForm((f) => ({ ...f, name: e.target.value }))
                          }
                          placeholder="Template name *"
                          style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #cbd5e1" }}
                        />
                        <input
                          required
                          value={editingEmailForm.subject}
                          onChange={(e) =>
                            setEditingEmailForm((f) => ({ ...f, subject: e.target.value }))
                          }
                          placeholder="Subject *"
                          style={{
                            padding: "5px 8px",
                            borderRadius: 6,
                            border: "1px solid #cbd5e1",
                            minWidth: 240,
                          }}
                        />
                        <label style={{ fontSize: 12, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={editingEmailForm.is_active}
                            onChange={(e) =>
                              setEditingEmailForm((f) => ({ ...f, is_active: e.target.checked }))
                            }
                          />{" "}
                          Active
                        </label>
                      </div>
                      <textarea
                        required
                        rows={4}
                        value={editingEmailForm.body}
                        onChange={(e) =>
                          setEditingEmailForm((f) => ({ ...f, body: e.target.value }))
                        }
                        style={{
                          width: "100%",
                          padding: "6px 9px",
                          borderRadius: 6,
                          border: "1px solid #cbd5e1",
                          boxSizing: "border-box",
                        }}
                      />
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="submit"
                          disabled={savingEmail}
                          style={{ padding: "4px 10px", borderRadius: 6, cursor: "pointer" }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingEmailId(null)}
                          style={{ padding: "4px 10px", borderRadius: 6, cursor: "pointer" }}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "grid", gap: 4 }}>
                        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                          <strong style={{ fontSize: 13.5, color: "#0f172a" }}>{tpl.name}</strong>
                          <span style={{ fontSize: 11.5, color: "#475569" }}>
                            {tpl.is_active === false ? "Inactive" : "Active"}
                          </span>
                        </div>
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>
                          Subject: {tpl.subject}
                        </div>
                        <div style={{ fontSize: 12.5, color: "#334155", whiteSpace: "pre-wrap" }}>
                          {bodyText}
                        </div>
                      </div>
                      {effectiveCanManage && (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => startEditEmailTemplate(tpl)}
                            style={{ padding: "4px 9px", borderRadius: 6, cursor: "pointer" }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteEmailTemplate(tpl)}
                            style={{
                              padding: "4px 9px",
                              borderRadius: 6,
                              border: "1px solid #fecaca",
                              background: "#fef2f2",
                              color: "#991b1b",
                              cursor: "pointer",
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {campaignEmailTemplates.length === 0 && (
              <div style={{ fontSize: 12.5, color: "#64748b" }}>
                No Email templates configured for this campaign yet.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
