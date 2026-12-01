"use client";

import { useEffect, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

function toKey(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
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

const SETTINGS_SECTIONS = [
  { id: "details", label: "Details" },
  { id: "disposition", label: "Disposition" },
  { id: "fields", label: "Campaign Field" },
  { id: "forms", label: "Create Form" },
];

export default function CampaignSettingsTab({
  session,
  profile,
  selectedTenantScope,
  campaign,
  callFields = [],
  dispositions = [],
  forms = [],
  canManageCampaign,
  onReloadAll,
  onNotify,
  onPatchCampaign,
  onUpdateCampaignConfig,
}) {
  const [activeSection, setActiveSection] = useState("details");

  const [editingDetails, setEditingDetails] = useState(false);
  const [detailsForm, setDetailsForm] = useState({
    name: campaign?.name || "",
    description: campaign?.description || "",
    hide_phone_numbers: Boolean(campaign?.hide_phone_numbers),
    auto_dial: Boolean(campaign?.auto_dial),
  });
  const [savingDetails, setSavingDetails] = useState(false);

  const [primaryDispName, setPrimaryDispName] = useState("");
  const [secondaryDispInput, setSecondaryDispInput] = useState("");
  const [requiresFollowup, setRequiresFollowup] = useState(false);
  const [editingDispId, setEditingDispId] = useState(null);
  const [editingDispForm, setEditingDispForm] = useState({
    name: "",
    secondaryText: "",
    requires_followup: false,
  });

  const [fieldForm, setFieldForm] = useState({
    label: "",
    field_type: "text",
    optionsText: "",
    is_editable: true,
    is_displayed: true,
  });
  const [fieldDraftFlags, setFieldDraftFlags] = useState({});

  const [formName, setFormName] = useState("");
  const [linkedDispositions, setLinkedDispositions] = useState([]);
  const [newFormField, setNewFormField] = useState({
    label: "",
    field_type: "number",
    optionsText: "Mumbai, Pune, Bangalore",
  });
  const [draftFormFields, setDraftFormFields] = useState([]);

  const [selectedTestDisposition, setSelectedTestDisposition] = useState("");
  const [formValues, setFormValues] = useState({
    customer_name: "",
    phone: "",
    dynamic: {},
  });

  const isProvisioning = profile?.role === "provisioning";
  const isSuperAdmin = profile?.role === "super_admin";
  const canModifyConfig = canManageCampaign && !isProvisioning;

  useEffect(() => {
    setDetailsForm({
      name: campaign?.name || "",
      description: campaign?.description || "",
      hide_phone_numbers: Boolean(campaign?.hide_phone_numbers),
      auto_dial: Boolean(campaign?.auto_dial),
    });
    setEditingDetails(false);
  }, [
    campaign?.id,
    campaign?.name,
    campaign?.description,
    campaign?.hide_phone_numbers,
    campaign?.auto_dial,
  ]);

  useEffect(() => {
    const nextFlags = {};
    for (const cf of callFields || []) {
      nextFlags[cf.id] = {
        is_editable: cf.is_editable !== false,
        is_displayed: cf.is_displayed !== false,
      };
    }
    setFieldDraftFlags(nextFlags);
  }, [callFields]);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const ingestEndpoint = campaign?.id ? `${origin}/api/campaigns/${campaign.id}/ingest` : "—";

  const sectionCounts = {
    disposition: dispositions.length,
    fields: callFields.length,
    forms: forms.length,
  };

  const visibleFormsForDisposition = (forms || []).filter((fm) => {
    if (!selectedTestDisposition) return false;
    const linked = Array.isArray(fm.linked_dispositions) ? fm.linked_dispositions : [];
    return linked.some(
      (item) => String(item || "").trim().toLowerCase() === selectedTestDisposition.toLowerCase()
    );
  });

  async function handleSaveDetails(e) {
    e.preventDefault();
    if (!campaign?.id || isProvisioning) return;
    setSavingDetails(true);
    try {
      const nextPatch = {
        name: detailsForm.name.trim() || campaign.name,
        description: detailsForm.description,
        hide_phone_numbers: Boolean(detailsForm.hide_phone_numbers),
        auto_dial: Boolean(detailsForm.auto_dial),
      };

      onPatchCampaign?.(nextPatch);

      if (session?.access_token) {
        await safeJsonFetch("/api/projects", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: campaign.id,
            campaign_id: campaign.id,
            project_id: campaign.id,
            ...nextPatch,
            tenant_id:
              isSuperAdmin ? selectedTenantScope || undefined : undefined,
          }),
        });
      }

      setEditingDetails(false);
      onNotify?.(
        `Updated campaign settings (Hide phone numbers: ${
          nextPatch.hide_phone_numbers ? "Enabled" : "Disabled"
        }).`
      );
      await onReloadAll?.();
    } finally {
      setSavingDetails(false);
    }
  }

  async function handleAddDisposition(e) {
    e.preventDefault();
    if (!primaryDispName.trim() || isProvisioning) return;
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
      campaign_id: campaign.id,
      project_id: campaign.id,
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          kind: "disposition",
          name: cleanPrimary,
          secondary_options: secondaryList,
          sub_dispositions: secondaryList,
          requires_followup: requiresFollowup,
          campaign_id: campaign.id,
          project_id: campaign.id,
          tenant_id:
            isSuperAdmin ? selectedTenantScope || undefined : undefined,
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
    setActiveSection("disposition");
    onNotify?.(`Added primary disposition "${cleanPrimary}".`);
    await onReloadAll?.();
  }

  async function handleSaveDispositionEdit(e, disp) {
    e.preventDefault();
    if (!disp?.id || !editingDispForm.name.trim() || isProvisioning) return;
    const updatedName = editingDispForm.name.trim();
    const updatedSecondary = editingDispForm.secondaryText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          kind: "disposition",
          id: disp.id,
          name: updatedName,
          secondary_options: updatedSecondary,
          sub_dispositions: updatedSecondary,
          requires_followup: editingDispForm.requires_followup,
          campaign_id: campaign.id,
          project_id: campaign.id,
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
    setActiveSection("disposition");
    onNotify?.("Disposition updated.");
    await onReloadAll?.();
  }

  async function handleAddCampaignField(e) {
    e.preventDefault();
    if (!fieldForm.label.trim() || isProvisioning) return;
    const label = fieldForm.label.trim();
    const fieldKey = toKey(label) || `field_${Date.now()}`;
    const parsedOptions = fieldForm.optionsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    let createdField = {
      id: `fld-${Date.now()}`,
      label,
      field_key: fieldKey,
      field_type: fieldForm.field_type,
      options: parsedOptions,
      is_editable: Boolean(fieldForm.is_editable),
      is_displayed: Boolean(fieldForm.is_displayed),
      campaign_id: campaign.id,
      project_id: campaign.id,
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          kind: "field",
          label,
          field_key: fieldKey,
          field_type: fieldForm.field_type,
          options: parsedOptions,
          is_editable: createdField.is_editable,
          is_displayed: createdField.is_displayed,
          campaign_id: campaign.id,
          project_id: campaign.id,
          tenant_id:
            isSuperAdmin ? selectedTenantScope || undefined : undefined,
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to add campaign field.");
        return;
      }
      if (res.data?.call_field || res.data?.field) {
        createdField = res.data.call_field || res.data.field;
      }
    }

    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      fields: [...(cur.fields || callFields || []), createdField],
    }));
    setFieldForm({
      label: "",
      field_type: "text",
      optionsText: "",
      is_editable: true,
      is_displayed: true,
    });
    setActiveSection("fields");
    onNotify?.(`Added campaign field "${label}".`);
    await onReloadAll?.();
  }

  async function handleApplyFieldFlags() {
    if (isProvisioning) return;
    const updatedFields = (callFields || []).map((cf) => {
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

    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      fields: updatedFields,
    }));

    if (session?.access_token) {
      for (const uf of updatedFields) {
        await safeJsonFetch("/api/call-config", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            kind: "field",
            id: uf.id,
            is_editable: uf.is_editable,
            is_displayed: uf.is_displayed,
            campaign_id: campaign.id,
            project_id: campaign.id,
          }),
        });
      }
    }

    setActiveSection("fields");
    onNotify?.("Applied Editable & Display field settings.");
  }

  async function handleDeleteCampaignField(field) {
    if (!field?.id || isProvisioning) return;
    if (session?.access_token) {
      await safeJsonFetch(
        `/api/call-config?kind=field&id=${encodeURIComponent(
          field.id
        )}&campaign_id=${encodeURIComponent(campaign.id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${session.access_token}` },
        }
      );
    }
    onUpdateCampaignConfig?.((cur) => ({
      ...cur,
      fields: (cur.fields || callFields || []).filter((f) => f.id !== field.id),
    }));
    setActiveSection("fields");
    onNotify?.(`Deleted field "${field.label}".`);
  }

  function handleAddFieldToFormDraft(e) {
    e.preventDefault();
    if (!newFormField.label.trim() || isProvisioning) return;
    const label = newFormField.label.trim();
    const key = toKey(label) || `form_field_${Date.now()}`;
    const opts = newFormField.optionsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    setDraftFormFields((prev) => [
      ...prev,
      {
        key,
        label,
        field_type: newFormField.field_type,
        options: ["select", "radio"].includes(newFormField.field_type) ? opts : [],
      },
    ]);
    setNewFormField({
      label: "",
      field_type: "select",
      optionsText: "Mumbai, Pune, Bangalore",
    });
  }

  function toggleLinkedDisposition(dispName) {
    if (isProvisioning) return;
    setLinkedDispositions((prev) =>
      prev.includes(dispName) ? prev.filter((d) => d !== dispName) : [...prev, dispName]
    );
  }

  async function handleSaveCreatedForm(e) {
    e.preventDefault();
    if (!formName.trim() || isProvisioning) return;

    let createdForm = {
      id: `form-${Date.now()}`,
      name: formName.trim(),
      linked_dispositions: [...linkedDispositions],
      fields: [...draftFormFields],
      campaign_id: campaign.id,
      project_id: campaign.id,
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          kind: "form",
          name: createdForm.name,
          linked_dispositions: createdForm.linked_dispositions,
          fields: createdForm.fields,
          campaign_id: campaign.id,
          project_id: campaign.id,
          tenant_id:
            isSuperAdmin ? selectedTenantScope || undefined : undefined,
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
    setActiveSection("forms");
    onNotify?.(`Saved form "${createdForm.name}" with ${createdForm.fields.length} field(s).`);
    await onReloadAll?.();
  }

  async function handleSubmitLinkedForm(e, activeForm) {
    e.preventDefault();
    if (!campaign?.id || isProvisioning) return;

    const cleanedDynamic = Object.fromEntries(
      Object.entries(formValues.dynamic || {}).filter(
        ([k, v]) => Boolean(k) && v !== undefined && v !== null && String(v).trim() !== ""
      )
    );

    if (session?.access_token) {
      await safeJsonFetch("/api/leads", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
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
          campaign_id: campaign.id,
          project_id: campaign.id,
          tenant_id:
            isSuperAdmin ? selectedTenantScope || undefined : undefined,
        }),
      });
    }

    setFormValues({ customer_name: "", phone: "", dynamic: {} });
    setActiveSection("forms");
    onNotify?.(
      `Saved "${activeForm.name}" submission under disposition "${selectedTestDisposition}".`
    );
    await onReloadAll?.();
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {isProvisioning && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: 8,
            background: "#eff6ff",
            border: "1px solid #bfdbfe",
            color: "#1e40af",
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          Provisioning Role Active: Viewing campaign settings, configuration, and cross-tenant exposure in read-only mode. Customer data (leads/call logs) and KYC are restricted.
        </div>
      )}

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

      {activeSection === "details" && (
        <div
          style={{
            padding: 18,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            background: "#ffffff",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
              marginBottom: 14,
              paddingBottom: 10,
              borderBottom: "1px solid #f1f5f9",
            }}
          >
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>Details</h3>
            {canModifyConfig && !editingDetails && (
              <button
                type="button"
                onClick={() => {
                  setDetailsForm({
                    name: campaign?.name || "",
                    description: campaign?.description || "",
                    hide_phone_numbers: Boolean(campaign?.hide_phone_numbers),
                    auto_dial: Boolean(campaign?.auto_dial),
                  });
                  setEditingDetails(true);
                }}
                style={{
                  padding: "7px 14px",
                  borderRadius: 7,
                  border: "1px solid #047857",
                  background: "#059669",
                  color: "#ffffff",
                  fontWeight: 600,
                  fontSize: 12.5,
                  cursor: "pointer",
                }}
              >
                Edit
              </button>
            )}
          </div>

          {!editingDetails ? (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "180px 1fr",
                rowGap: 12,
                columnGap: 16,
                fontSize: 13,
              }}
            >
              <div style={{ fontWeight: 700, textAlign: "right", color: "#334155" }}>
                Tenant Scope / Exposure
              </div>
              <div>
                <strong>{selectedTenantScope ? `Tenant ID: ${selectedTenantScope}` : (isProvisioning ? "All Tenants (Global Exposure)" : "Current Tenant")}</strong>
              </div>

              <div style={{ fontWeight: 700, textAlign: "right", color: "#334155" }}>
                Hide phone numbers
              </div>
              <div>
                <strong>{campaign?.hide_phone_numbers ? "Enabled" : "Disabled"}</strong>
              </div>

              <div style={{ fontWeight: 700, textAlign: "right", color: "#334155" }}>
                API Endpoint
              </div>
              <div>
                <code>{ingestEndpoint}</code>
              </div>

              <div style={{ fontWeight: 700, textAlign: "right", color: "#334155" }}>Auto Dial</div>
              <div>{campaign?.auto_dial ? "Enabled" : "Disabled"}</div>

              <div style={{ fontWeight: 700, textAlign: "right", color: "#334155" }}>Started At</div>
              <div>
                {campaign?.created_at
                  ? new Date(campaign.created_at).toLocaleString()
                  : "Active Campaign"}
              </div>
            </div>
          ) : (
            <form onSubmit={handleSaveDetails} style={{ display: "grid", gap: 12, maxWidth: 540 }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
                Campaign Name
                <input
                  value={detailsForm.name}
                  onChange={(e) => setDetailsForm((f) => ({ ...f, name: e.target.value }))}
                  required
                  style={{
                    width: "100%",
                    padding: "8px 10px",
                    marginTop: 4,
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    boxSizing: "border-box",
                  }}
                />
              </label>
              <label style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
                Description
                <input
                  value={detailsForm.description}
                  onChange={(e) => setDetailsForm((f) => ({ ...f, description: e.target.value }))}
                  style={{
                    width: "100%",
                    padding: "8px 10px",
                    marginTop: 4,
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    boxSizing: "border-box",
                  }}
                />
              </label>
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13 }}>
                <label style={{ fontWeight: 600, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={Boolean(detailsForm.hide_phone_numbers)}
                    onChange={(e) =>
                      setDetailsForm((f) => ({ ...f, hide_phone_numbers: e.target.checked }))
                    }
                  />{" "}
                  Hide phone numbers (mask customer numbers)
                </label>
                <label style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={Boolean(detailsForm.auto_dial)}
                    onChange={(e) =>
                      setDetailsForm((f) => ({ ...f, auto_dial: e.target.checked }))
                    }
                  />{" "}
                  Auto Dial
                </label>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="submit"
                  disabled={savingDetails}
                  style={{
                    padding: "7px 14px",
                    borderRadius: 7,
                    border: "1px solid #1d4ed8",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  {savingDetails ? "Saving..." : "Save Details"}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingDetails(false)}
                  style={{
                    padding: "7px 12px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {activeSection === "disposition" && (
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

          {canModifyConfig && (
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
                {canModifyConfig && <th>Modify</th>}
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
                    {canModifyConfig && (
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
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {(dispositions || []).length === 0 && (
                <tr>
                  <td colSpan={canModifyConfig ? 4 : 3} style={{ color: "#64748b" }}>
                    No dispositions added yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {activeSection === "fields" && (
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
            <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
              Campaign Field ({callFields.length})
            </h4>
            {canModifyConfig && (callFields || []).length > 0 && (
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

          {canModifyConfig && (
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
                placeholder="Field label"
                value={fieldForm.label}
                onChange={(e) => setFieldForm((f) => ({ ...f, label: e.target.value }))}
                required
                style={{
                  padding: "7px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  minWidth: 180,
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
                {canModifyConfig && <th>Delete</th>}
              </tr>
            </thead>
            <tbody>
              {(callFields || []).map((cf) => {
                const draft = fieldDraftFlags[cf.id] || {
                  is_editable: cf.is_editable !== false,
                  is_displayed: cf.is_displayed !== false,
                };
                return (
                  <tr key={cf.id}>
                    <td>
                      <strong>{cf.label}</strong>
                    </td>
                    <td>
                      <code>{cf.field_type || "text"}</code>
                    </td>
                    <td>
                      <label style={{ fontSize: 12, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          disabled={!canModifyConfig}
                          checked={Boolean(draft.is_editable)}
                          onChange={(e) =>
                            setFieldDraftFlags((prev) => ({
                              ...prev,
                              [cf.id]: { ...draft, is_editable: e.target.checked },
                            }))
                          }
                        />{" "}
                        {draft.is_editable ? "Editable" : "Read-Only"}
                      </label>
                    </td>
                    <td>
                      <label style={{ fontSize: 12, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          disabled={!canModifyConfig}
                          checked={Boolean(draft.is_displayed)}
                          onChange={(e) =>
                            setFieldDraftFlags((prev) => ({
                              ...prev,
                              [cf.id]: { ...draft, is_displayed: e.target.checked },
                            }))
                          }
                        />{" "}
                        {draft.is_displayed ? "Display" : "Hidden"}
                      </label>
                    </td>
                    {canModifyConfig && (
                      <td>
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
                      </td>
                    )}
                  </tr>
                );
              })}
              {(callFields || []).length === 0 && (
                <tr>
                  <td colSpan={canModifyConfig ? 5 : 4} style={{ color: "#64748b" }}>
                    No campaign fields added yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {activeSection === "forms" && (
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
            Create Form ({forms.length})
          </h4>

          {canModifyConfig && (
            <form onSubmit={handleSaveCreatedForm} style={{ display: "grid", gap: 12 }}>
              <label style={{ fontSize: 12, fontWeight: 700, maxWidth: 360, color: "#334155" }}>
                Form Name *
                <input
                  required
                  placeholder="e.g. Inventory Detail"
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
                  Link Form to Disposition(s) (form shows only when a linked disposition is selected):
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
                  {(dispositions || []).length === 0 && (
                    <span style={{ color: "#64748b" }}>
                      Add dispositions first to link them to this form.
                    </span>
                  )}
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
                <strong style={{ fontSize: 12 }}>
                  Add Field to &ldquo;{formName || "Form"}&rdquo;
                </strong>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <input
                    placeholder="Field label (e.g. Quantity, City)"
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
                    <option value="number">Number</option>
                    <option value="select">Dropdown</option>
                    <option value="radio">Radio</option>
                    <option value="text">Text</option>
                    <option value="date">Date</option>
                  </select>
                  {["select", "radio"].includes(newFormField.field_type) && (
                    <input
                      placeholder="Options (e.g. Mumbai, Pune, Bangalore)"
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
                    + Add Form Field
                  </button>
                </div>

                {draftFormFields.length > 0 && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
                    {draftFormFields.map((df, i) => (
                      <span
                        key={`${df.key}-${i}`}
                        style={{
                          padding: "3px 8px",
                          borderRadius: 6,
                          background: "#ffffff",
                          border: "1px solid #cbd5e1",
                        }}
                      >
                        <strong>{df.label}</strong> ({df.field_type}
                        {df.options?.length ? `: ${df.options.join(", ")}` : ""})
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

            {!isProvisioning && visibleFormsForDisposition.map((activeForm) => (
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
                  onChange={(e) =>
                    setFormValues((f) => ({ ...f, phone: e.target.value }))
                  }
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
    </div>
  );
}
