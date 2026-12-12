"use client";

import { useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import useCampaignStatuses from "@/lib/useCampaignStatuses";
import { resolveLinkedStatus } from "@/lib/dispositionConfig";
import {
  extractSecondaryOptions,
  formatCreatedDateTime,
  formatFollowUpLabel,
  getCustomFields,
  getLeadFieldValue,
  getSecondaryDisposition,
  getUploadTypeLabel,
  maskPhone,
  toLocalDateTimeInputValue,
} from "@/lib/prospectHelpers";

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

export default function ProspectEditForm({
  session,
  profile,
  selectedTenantScope,
  lead,
  hidePhoneNumbers = false,
  callFields = [],
  campaignDispositions = [],
  allSecondaryDispositionChoices = [],
  minAllowedFollowUpInput,
  onClose,
  onPatchLeads,
  onReload,
  onNotify,
}) {
  const initialCustom = useMemo(() => {
    const cf = getCustomFields(lead);
    const mappedCustom = {};
    for (const item of callFields || []) {
      if (item?.field_key) {
        mappedCustom[item.field_key] = getLeadFieldValue(lead, item.field_key);
      }
    }
    return { ...cf, ...mappedCustom };
  }, [lead, callFields]);

  const [editForm, setEditForm] = useState(() => ({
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
    customFields: initialCustom,
  }));
  const [editValidationError, setEditValidationError] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Statuses configured for this lead's campaign (built-in list if none).
  const { statuses: campaignStatuses } = useCampaignStatuses(
    session?.access_token || "",
    String(lead?.project_id || lead?.campaign_id || "")
  );
  const statusChoices = useMemo(() => {
    const names = campaignStatuses.map((st) => st.name);
    const current = String(editForm.status || "").trim();
    return current && !names.some((n) => n.toLowerCase() === current.toLowerCase())
      ? [...names, current]
      : names;
  }, [campaignStatuses, editForm.status]);

  // Picking a disposition / secondary applies its linked status (still editable).
  function linkedStatusFor(dispName, secName) {
    const obj = campaignDispositions.find(
      (d) => d.name.toLowerCase() === String(dispName || "").toLowerCase()
    );
    return obj ? resolveLinkedStatus(obj, secName) : "";
  }

  const editSecondaryOptions = useMemo(() => {
    const matched = campaignDispositions.find(
      (d) =>
        d.name.toLowerCase() === String(editForm.disposition || "").toLowerCase()
    );
    return extractSecondaryOptions(matched);
  }, [campaignDispositions, editForm.disposition]);

  const editableCustomFields = useMemo(
    () =>
      (callFields || []).filter(
        (cf) => !["amount", "remark", "serial_number"].includes(cf?.field_key)
      ),
    [callFields]
  );

  const fixedUploadType = getUploadTypeLabel(lead);
  const fixedCreatedAt = formatCreatedDateTime(lead);
  const currentFollowUpDisplay = editForm.follow_up_at
    ? new Date(editForm.follow_up_at).toLocaleString()
    : formatFollowUpLabel(lead);

  async function handleSaveEditedLead(e) {
    e.preventDefault();
    if (!lead?.id) return;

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
        ...getCustomFields(lead),
        ...editForm.customFields,
        secondary_disposition: cleanSecDisp,
        sub_disposition: cleanSecDisp,
        ...(editForm.amount !== "" ? { amount: editForm.amount } : {}),
        ...(editForm.remark !== "" ? { remark: editForm.remark } : {}),
        ...(editForm.serial_number !== ""
          ? { serial_number: editForm.serial_number }
          : {}),
      };

      // A follow-up date only forces "follow_up" on the plain built-in statuses;
      // a status the user (or a disposition link) chose explicitly is kept.
      const lowerStatus = String(editForm.status || "").trim().toLowerCase();
      const nextStatus = nextFollowUpIso
        ? ["", "new", "contacted"].includes(lowerStatus)
          ? "follow_up"
          : editForm.status
        : lowerStatus === "follow_up"
        ? "contacted"
        : editForm.status || "new";

      const patchPayload = {
        name: editForm.name.trim() || lead.name,
        phone: hidePhoneNumbers
          ? lead.phone
          : editForm.phone.trim() || lead.phone,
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
            ...(profile?.role === "super_admin" && selectedTenantScope
              ? { tenant_id: selectedTenantScope }
              : {}),
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to update prospect details.");
          return;
        }
      }

      onPatchLeads?.([lead.id], patchPayload);
      onNotify?.(
        `Updated details for ${
          patchPayload.name ||
          (hidePhoneNumbers ? maskPhone(patchPayload.phone) : patchPayload.phone)
        }.`
      );
      onClose?.();
      await onReload?.();
    } finally {
      setSavingEdit(false);
    }
  }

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
            {lead.name || (hidePhoneNumbers ? maskPhone(lead.phone) : lead.phone)}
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
          onClick={onClose}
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

          {hidePhoneNumbers ? (
            <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>
              <div>Phone Number (Hidden)</div>
              <div style={readOnlyInfoStyle}>{maskPhone(lead.phone)}</div>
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
              onChange={(e) =>
                setEditForm((f) => ({ ...f, serial_number: e.target.value }))
              }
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
              {statusChoices.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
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
                setEditForm((f) => {
                  const nextSec = secOpts.includes(f.secondary_disposition)
                    ? f.secondary_disposition
                    : secOpts[0] || "";
                  const linked = linkedStatusFor(nextDisp, nextSec);
                  return {
                    ...f,
                    disposition: nextDisp,
                    secondary_disposition: nextSec,
                    ...(linked ? { status: linked } : {}),
                  };
                });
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
              onChange={(e) => {
                const nextSec = e.target.value;
                setEditForm((f) => {
                  const linked = linkedStatusFor(f.disposition, nextSec);
                  return {
                    ...f,
                    secondary_disposition: nextSec,
                    ...(linked ? { status: linked } : {}),
                  };
                });
              }}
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
                  ...(picked &&
                  ["", "new", "contacted"].includes(
                    String(f.status || "").trim().toLowerCase()
                  )
                    ? { status: "follow_up" }
                    : {}),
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
            onClick={onClose}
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
