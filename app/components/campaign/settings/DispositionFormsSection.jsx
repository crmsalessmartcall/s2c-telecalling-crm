"use client";

import { useEffect, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import {
  buildAuthHeaders,
  normalizeFormFields,
  normalizeOptionsList,
  tenantPayloadExtra,
  toKey,
} from "./settingsHelpers";

export default function DispositionFormsSection({
  session,
  profile,
  selectedTenantScope,
  campaign,
  effectiveCanManage,
  dispositions = [],
  forms = [],
  onFormsChange,
  onReloadAll,
  onNotify,
}) {
  const [formName, setFormName] = useState("");
  const [linkedDispositions, setLinkedDispositions] = useState([]);
  const [newFormField, setNewFormField] = useState({
    label: "",
    field_type: "text",
    optionsText: "",
  });
  const [draftFormFields, setDraftFormFields] = useState([]);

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

  useEffect(() => {
    setFormName("");
    setLinkedDispositions([]);
    setDraftFormFields([]);
    setEditingFormId(null);
    setSelectedTestDisposition("");
    setFormValues({ customer_name: "", phone: "", dynamic: {} });
  }, [campaign?.id]);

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
    setNewFormField({ label: "", field_type: "text", optionsText: "" });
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
    if (!effectiveCanManage || !formName.trim() || !campaign?.id) return;

    const extraDraft = buildFormFieldFromInput(newFormField, draftFormFields.length);
    const finalFields = extraDraft ? [...draftFormFields, extraDraft] : [...draftFormFields];

    let createdForm = {
      id: `form-${Date.now()}`,
      name: formName.trim(),
      linked_dispositions: [...linkedDispositions],
      fields: finalFields,
      campaign_id: campaign.id,
      project_id: campaign.id,
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "POST",
        headers: buildAuthHeaders(session),
        body: JSON.stringify({
          kind: "form",
          name: createdForm.name,
          linked_dispositions: createdForm.linked_dispositions,
          fields: createdForm.fields,
          campaign_id: campaign.id,
          project_id: campaign.id,
          ...tenantPayloadExtra({ profile, selectedTenantScope, campaign }),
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

    onFormsChange?.([...(forms || []), createdForm]);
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
    if (!effectiveCanManage || !fm?.id || !editFormName.trim() || !campaign?.id) return;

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
      campaign_id: campaign.id,
      project_id: campaign.id,
      ...tenantPayloadExtra({ profile, selectedTenantScope, campaign }),
    };

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "PATCH",
        headers: buildAuthHeaders(session),
        body: JSON.stringify(updatedPayload),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to update form.");
        return;
      }
    }

    onFormsChange?.(
      (forms || []).map((item) =>
        item.id === fm.id
          ? {
              ...item,
              name: updatedPayload.name,
              linked_dispositions: updatedPayload.linked_dispositions,
              fields: updatedPayload.fields,
            }
          : item
      )
    );

    setEditingFormId(null);
    setEditAddField({ label: "", field_type: "text", optionsText: "" });
    onNotify?.(`Updated form "${updatedPayload.name}".`);
    await onReloadAll?.();
  }

  async function handleDeleteForm(fm) {
    if (!effectiveCanManage || !fm?.id || !campaign?.id) return;
    const confirmed =
      typeof window === "undefined" ? true : window.confirm(`Delete form "${fm.name}"?`);
    if (!confirmed) return;

    if (session?.access_token) {
      const params = new URLSearchParams({
        kind: "form",
        id: fm.id,
        campaign_id: campaign.id,
        project_id: campaign.id,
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

    onFormsChange?.((forms || []).filter((item) => item.id !== fm.id));
    if (editingFormId === fm.id) setEditingFormId(null);
    onNotify?.(`Deleted form "${fm.name}".`);
    await onReloadAll?.();
  }

  async function handleSubmitLinkedForm(e, activeForm) {
    e.preventDefault();
    if (!campaign?.id) return;

    const cleanedDynamic = Object.fromEntries(
      Object.entries(formValues.dynamic || {}).filter(
        ([k, v]) => Boolean(k) && v !== undefined && v !== null && String(v).trim() !== ""
      )
    );

    if (session?.access_token) {
      const res = await safeJsonFetch("/api/leads", {
        method: "POST",
        headers: buildAuthHeaders(session),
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
          ...tenantPayloadExtra({ profile, selectedTenantScope, campaign }),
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

  const visibleFormsForDisposition = (forms || []).filter((fm) => {
    if (!selectedTestDisposition) return false;
    const linked = Array.isArray(fm.linked_dispositions) ? fm.linked_dispositions : [];
    return linked.some(
      (item) => String(item || "").trim().toLowerCase() === selectedTestDisposition.toLowerCase()
    );
  });

  return (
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
                onChange={(e) => setNewFormField((f) => ({ ...f, label: e.target.value }))}
                style={{
                  padding: "6px 9px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                }}
              />
              <select
                value={newFormField.field_type}
                onChange={(e) => setNewFormField((f) => ({ ...f, field_type: e.target.value }))}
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

      <div style={{ display: "grid", gap: 10 }}>
        {(forms || []).map((fm) => {
          const isEditingThisForm = editingFormId === fm.id;
          const linkedList = Array.isArray(fm.linked_dispositions) ? fm.linked_dispositions : [];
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
              onChange={(e) => setFormValues((f) => ({ ...f, customer_name: e.target.value }))}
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
  );
}
