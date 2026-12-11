"use client";

import { Fragment } from "react";
import { WhatsAppActionButton } from "@/lib/whatsappHelper";
import {
  formatDurationClock,
  getLeadFieldValue,
  getStatusBadgeStyle,
  maskPhone,
} from "./dialerHelpers";
import {
  EmailComposerBox,
  SmsComposerBox,
  WhatsAppComposerBox,
} from "./DialerTemplateComposers";

export default function DialerActiveCallCard({
  currentLead,
  queueLeads = [],
  queueIndex = 0,
  campaignNameForLead = "",
  campaignObjForLead = null,
  isAgent = false,
  canEditPrimaryPhone = false,
  hidePhone = false,
  loadingConfig = false,
  liveSeconds = 0,
  prospectDetailsOpen = false,
  onToggleProspectDetails,
  leadNameVal = "",
  editingName = false,
  onLeadNameChange,
  onSetEditingName,
  primaryPhoneVal = "",
  editingPrimaryPhone = false,
  onPrimaryPhoneChange,
  onSetEditingPrimaryPhone,
  extraNumbers = [],
  addingPhone = false,
  newExtraPhoneVal = "",
  onToggleAddingPhone,
  onNewExtraPhoneChange,
  onAddExtraPhone,
  callPlacedLocal = false,
  customFieldEdits = {},
  editingFieldKeys = {},
  displayedCustomFields = [],
  onCustomFieldChange,
  onToggleEditingField,
  leadHistory = [],
  expandedHistoryIds = {},
  onToggleHistoryItem,
  enrichedCurrentLeadForWhatsApp,
  agentDisplayName = "",
  activeMergeTokens = {},
  smsTemplates = [],
  emailTemplates = [],
  callFields = [],
  forms = [],
  activeSmsTarget = null,
  activeEmailTarget = null,
  onSetActiveSmsTarget,
  onSetActiveEmailTarget,
  activeWhatsAppTarget = null,
  onSetActiveWhatsAppTarget,
  whatsappTemplates = [],
  onLocalCallClick,
  campaignDispositions = [],
  secondaryDispositionOptions = [],
  selectedSecondaryDisposition = "",
  onSecondaryDispositionChange,
  showFollowUpInput = false,
  minFollowUpInput = "",
  onQuickFollowUpOffset,
  matchedForms = [],
  dynamicFormValues = {},
  onDynamicFormValueChange,
  form,
  onDispositionChange,
  onFollowUpChange,
  onNotesChange,
  validationError = "",
  savingCall = false,
  onSaveCall,
  onCancelWorkspace,
  onNotify,
}) {
  if (!currentLead) return null;

  const badge = getStatusBadgeStyle(currentLead?.status || form.status);
  const currentEmail =
    activeMergeTokens?.email || currentLead?.email || "";
  const effectiveWaTemplates =
    Array.isArray(whatsappTemplates) && whatsappTemplates.length > 0
      ? whatsappTemplates
      : Array.isArray(campaignObjForLead?.whatsapp_templates)
      ? campaignObjForLead.whatsapp_templates
      : [];

  return (
    <section style={{ display: "grid", gap: 14 }}>
      <div
        style={{
          padding: "10px 14px",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#f8fafc",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            fontSize: 13,
          }}
        >
          <strong>
            Active Calling Session · Lead {Math.min(queueIndex + 1, queueLeads.length)}{" "}
            of {queueLeads.length}
          </strong>
          {campaignNameForLead && (
            <span style={{ color: "#475569" }}>Campaign: {campaignNameForLead}</span>
          )}
          <span
            style={{
              padding: "2px 9px",
              borderRadius: 999,
              fontSize: 11.5,
              fontWeight: 700,
              background: badge.bg,
              color: badge.color,
              border: `1px solid ${badge.border}`,
            }}
          >
            {badge.label}
          </span>
          {isAgent && !currentLead.assigned_to && (
            <span
              style={{
                padding: "2px 9px",
                borderRadius: 999,
                fontSize: 11.5,
                fontWeight: 700,
                background: "#fef3c7",
                color: "#92400e",
                border: "1px solid #fcd34d",
              }}
            >
              Unassigned (Allocates on Save)
            </span>
          )}
          {form.callStartedAt && (
            <span
              style={{
                padding: "2px 9px",
                borderRadius: 999,
                fontSize: 11.5,
                fontWeight: 700,
                background: "#dcfce7",
                color: "#166534",
                border: "1px solid #4ade80",
              }}
            >
              ● {formatDurationClock(liveSeconds)}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onCancelWorkspace}
          style={{
            padding: "6px 12px",
            borderRadius: 7,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#0f172a",
            fontWeight: 600,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          Back to Queue
        </button>
      </div>

      <div
        style={{
          padding: 18,
          border: "1px solid #cbd5e1",
          borderRadius: 12,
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
          <h3 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#0f172a" }}>
            {leadNameVal || currentLead.name || "Prospect"}
          </h3>

          <button
            type="button"
            onClick={onToggleProspectDetails}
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
            {prospectDetailsOpen
              ? "Hide Prospect Details ▲"
              : "Show Prospect Details ▼"}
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
                      onChange={(e) => onLeadNameChange?.(e.target.value)}
                      style={{
                        padding: "5px 8px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        minWidth: 200,
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => onSetEditingName?.(false)}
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
                    <span>{leadNameVal || currentLead.name || "—"}</span>
                    <button
                      type="button"
                      onClick={() => onSetEditingName?.(true)}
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
                <strong style={{ color: "#334155" }}>Campaign</strong>
                <span>{campaignNameForLead || "—"}</span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                <strong style={{ color: "#334155" }}>Source</strong>
                <span>
                  {currentLead.source ||
                    getLeadFieldValue(currentLead, "source") ||
                    "manual"}
                </span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                <strong style={{ color: "#334155" }}>Upload Type</strong>
                <span>
                  {currentLead.upload_type ||
                    getLeadFieldValue(currentLead, "upload_type") ||
                    "Manual"}
                </span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
                <strong style={{ color: "#334155" }}>Created At</strong>
                <span>
                  {currentLead.created_at
                    ? new Date(currentLead.created_at).toLocaleString()
                    : "—"}
                </span>
              </div>

              {displayedCustomFields.length > 0 && (
                <>
                  <div
                    style={{
                      borderTop: "1px solid #e2e8f0",
                      paddingTop: 8,
                      fontWeight: 700,
                      color: "#334155",
                      fontSize: 12.5,
                    }}
                  >
                    Custom Fields
                  </div>
                  {displayedCustomFields.map((cf) => {
                    const key = cf.field_key;
                    const editable = cf.is_editable !== false;
                    const isEditingThis = Boolean(editable && editingFieldKeys[key]);
                    const currentVal =
                      key in customFieldEdits
                        ? customFieldEdits[key]
                        : getLeadFieldValue(currentLead, key);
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
                        {isEditingThis && !(hidePhone && isPhoneField) ? (
                          <div
                            style={{
                              display: "flex",
                              gap: 8,
                              alignItems: "center",
                              flexWrap: "wrap",
                            }}
                          >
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
                                onCustomFieldChange?.(key, e.target.value)
                              }
                              style={{
                                padding: "5px 8px",
                                borderRadius: 6,
                                border: "1px solid #cbd5e1",
                                minWidth: 180,
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => onToggleEditingField?.(key, false)}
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
                                ? hidePhone && isPhoneField
                                  ? maskPhone(currentVal)
                                  : String(currentVal)
                                : "N/A"}
                            </span>
                            {editable && !(hidePhone && isPhoneField) && (
                              <button
                                type="button"
                                onClick={() => onToggleEditingField?.(key, true)}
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
                </>
              )}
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
            <strong style={{ fontSize: 13.5, color: "#0f172a" }}>History</strong>
            <span style={{ fontSize: 12, color: "#64748b" }}>
              {leadHistory.length} total interaction(s) · showing latest{" "}
              {Math.min(leadHistory.length, 5)} (click to expand)
            </span>
          </div>

          {leadHistory.length > 0 ? (
            <div style={{ display: "grid", gap: 6 }}>
              {leadHistory.slice(0, 5).map((item) => {
                const isOpen = Boolean(expandedHistoryIds[item.id]);
                const tsLabel = item.timestamp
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
                      onClick={() => onToggleHistoryItem?.(item.id)}
                      style={{
                        width: "100%",
                        padding: "8px 12px",
                        background: "transparent",
                        border: "none",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        color: "#0369a1",
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      <span>
                        {tsLabel} · <strong>{item.disposition}</strong>
                        {item.secondaryDisposition
                          ? ` (${item.secondaryDisposition})`
                          : ""}
                      </span>
                      <span>{isOpen ? "Hide ▲" : "Details ▼"}</span>
                    </button>
                    {isOpen && (
                      <div
                        style={{
                          padding: "8px 12px",
                          borderTop: "1px solid #bae6fd",
                          background: "#ffffff",
                          fontSize: 12,
                          color: "#334155",
                        }}
                      >
                        <strong>Disposition:</strong> {item.disposition || "—"}
                        {item.secondaryDisposition
                          ? ` (${item.secondaryDisposition})`
                          : ""}{" "}
                        | <strong>Remark:</strong> {item.comment || "—"} |{" "}
                        <strong>Duration:</strong> {item.duration || "—"}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              style={{
                padding: "10px 14px",
                borderRadius: 7,
                border: "1px solid #bae6fd",
                background: "#f0f9ff",
                color: "#0369a1",
                fontSize: 12.5,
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
            <strong style={{ fontSize: 13.5, color: "#0f172a" }}>
              Call, WhatsApp, SMS &amp; Email
            </strong>
            <button
              type="button"
              onClick={onToggleAddingPhone}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                color: "#0f172a",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              + Add Another Number
            </button>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            {canEditPrimaryPhone && editingPrimaryPhone ? (
              <>
                <input
                  type="tel"
                  value={primaryPhoneVal}
                  onChange={(e) => onPrimaryPhoneChange?.(e.target.value)}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                  }}
                />
                <button
                  type="button"
                  onClick={() => onSetEditingPrimaryPhone?.(false)}
                  style={{
                    padding: "5px 10px",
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
                <span style={{ fontSize: 13.5, fontWeight: 600, color: "#0f172a" }}>
                  {hidePhone ? maskPhone(primaryPhoneVal) : primaryPhoneVal}
                </span>
                {primaryPhoneVal && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => onLocalCallClick?.(primaryPhoneVal, e)}
                      style={{
                        padding: "6px 12px",
                        borderRadius: 7,
                        border: "1px solid #15803d",
                        background: "#16a34a",
                        color: "#ffffff",
                        fontWeight: 700,
                        fontSize: 12.5,
                        cursor: "pointer",
                      }}
                    >
                      Call{" "}
                      {hidePhone ? maskPhone(primaryPhoneVal) : primaryPhoneVal}
                    </button>
                    <WhatsAppActionButton
                      phone={primaryPhoneVal}
                      lead={enrichedCurrentLeadForWhatsApp}
                      campaign={campaignObjForLead}
                      agentName={agentDisplayName}
                      disposition={form.disposition}
                      secondaryDisposition={selectedSecondaryDisposition}
                      followUpAt={form.follow_up_at}
                      remark={form.notes}
                      templates={campaignObjForLead?.whatsapp_templates || []}
                      callFields={callFields}
                      forms={forms}
                      variableDefaults={
                        campaignObjForLead?.whatsapp_variable_defaults || {}
                      }
                      hidePhoneNumbers={hidePhone}
                      onNotify={onNotify}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        onSetActiveSmsTarget?.(null);
                        onSetActiveEmailTarget?.(null);
                        onSetActiveWhatsAppTarget?.((prev) =>
                          prev?.key === "primary"
                            ? null
                            : {
                                key: "primary",
                                phone: primaryPhoneVal,
                                hidePhone,
                                mergeTokens: {
                                  ...activeMergeTokens,
                                  phone: primaryPhoneVal,
                                  mobile: primaryPhoneVal,
                                  phone_number: primaryPhoneVal,
                                },
                              }
                        );
                      }}
                      style={{
                        padding: "6px 10px",
                        borderRadius: 7,
                        border: "1px solid #86efac",
                        background:
                          activeWhatsAppTarget?.key === "primary"
                            ? "#15803d"
                            : "#f0fdf4",
                        color:
                          activeWhatsAppTarget?.key === "primary"
                            ? "#ffffff"
                            : "#166534",
                        fontWeight: 700,
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      WA Template
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSetActiveEmailTarget?.(null);
                        onSetActiveSmsTarget?.((prev) =>
                          prev?.key === "primary"
                            ? null
                            : {
                                key: "primary",
                                phone: primaryPhoneVal,
                                hidePhone,
                                mergeTokens: {
                                  ...activeMergeTokens,
                                  phone: primaryPhoneVal,
                                  mobile: primaryPhoneVal,
                                  phone_number: primaryPhoneVal,
                                },
                              }
                        );
                      }}
                      style={{
                        padding: "6px 12px",
                        borderRadius: 7,
                        border: "1px solid #93c5fd",
                        background:
                          activeSmsTarget?.key === "primary"
                            ? "#2563eb"
                            : "#eff6ff",
                        color:
                          activeSmsTarget?.key === "primary"
                            ? "#ffffff"
                            : "#1e40af",
                        fontWeight: 700,
                        fontSize: 12.5,
                        cursor: "pointer",
                      }}
                    >
                      SMS
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onSetActiveSmsTarget?.(null);
                    onSetActiveEmailTarget?.((prev) =>
                      prev?.key === "primary"
                        ? null
                        : {
                            key: "primary",
                            email: currentEmail,
                            customerName:
                              leadNameVal || currentLead?.name || "Customer",
                            mergeTokens: activeMergeTokens,
                          }
                    );
                  }}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 7,
                    border: "1px solid #c4b5fd",
                    background:
                      activeEmailTarget?.key === "primary"
                        ? "#7c3aed"
                        : "#f5f3ff",
                    color:
                      activeEmailTarget?.key === "primary"
                        ? "#ffffff"
                        : "#5b21b6",
                    fontWeight: 700,
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  Email
                </button>

                {canEditPrimaryPhone && (
                  <button
                    type="button"
                    onClick={() => onSetEditingPrimaryPhone?.(true)}
                    style={{
                      padding: "4px 9px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#f8fafc",
                      color: "#0f766e",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    edit number
                  </button>
                )}
              </>
            )}
          </div>

          {activeWhatsAppTarget?.key === "primary" && primaryPhoneVal && (
            <WhatsAppComposerBox
              phone={activeWhatsAppTarget.phone}
              hidePhone={activeWhatsAppTarget.hidePhone}
              templates={effectiveWaTemplates}
              mergeTokens={activeWhatsAppTarget.mergeTokens}
              onClose={() => onSetActiveWhatsAppTarget?.(null)}
              onNotify={onNotify}
            />
          )}

          {activeSmsTarget?.key === "primary" && primaryPhoneVal && (
            <SmsComposerBox
              phone={activeSmsTarget.phone}
              hidePhone={activeSmsTarget.hidePhone}
              templates={smsTemplates}
              mergeTokens={activeSmsTarget.mergeTokens}
              onClose={() => onSetActiveSmsTarget?.(null)}
              onNotify={onNotify}
            />
          )}

          {activeEmailTarget?.key === "primary" && (
            <EmailComposerBox
              initialEmail={activeEmailTarget.email}
              customerName={activeEmailTarget.customerName}
              templates={emailTemplates}
              mergeTokens={activeEmailTarget.mergeTokens}
              onClose={() => onSetActiveEmailTarget?.(null)}
              onNotify={onNotify}
            />
          )}

          {extraNumbers.map((altPhone, altIdx) => (
            <Fragment key={altPhone}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <span style={{ fontSize: 13, color: "#334155" }}>
                  {hidePhone ? maskPhone(altPhone) : altPhone}
                </span>
                <button
                  type="button"
                  onClick={(e) => onLocalCallClick?.(altPhone, e)}
                  style={{
                    padding: "5px 11px",
                    borderRadius: 7,
                    border: "1px solid #15803d",
                    background: "#16a34a",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Call {hidePhone ? maskPhone(altPhone) : altPhone}
                </button>
                <WhatsAppActionButton
                  phone={altPhone}
                  lead={enrichedCurrentLeadForWhatsApp}
                  campaign={campaignObjForLead}
                  agentName={agentDisplayName}
                  disposition={form.disposition}
                  secondaryDisposition={selectedSecondaryDisposition}
                  followUpAt={form.follow_up_at}
                  remark={form.notes}
                  templates={campaignObjForLead?.whatsapp_templates || []}
                  callFields={callFields}
                  forms={forms}
                  variableDefaults={
                    campaignObjForLead?.whatsapp_variable_defaults || {}
                  }
                  hidePhoneNumbers={hidePhone}
                  onNotify={onNotify}
                  compact
                />
                <button
                  type="button"
                  onClick={() => {
                    onSetActiveEmailTarget?.(null);
                    onSetActiveSmsTarget?.((prev) =>
                      prev?.key === `alt-${altIdx}`
                        ? null
                        : {
                            key: `alt-${altIdx}`,
                            phone: altPhone,
                            hidePhone,
                            mergeTokens: {
                              ...activeMergeTokens,
                              phone: altPhone,
                              mobile: altPhone,
                              phone_number: altPhone,
                            },
                          }
                    );
                  }}
                  style={{
                    padding: "5px 10px",
                    borderRadius: 7,
                    border: "1px solid #93c5fd",
                    background:
                      activeSmsTarget?.key === `alt-${altIdx}`
                        ? "#2563eb"
                        : "#eff6ff",
                    color:
                      activeSmsTarget?.key === `alt-${altIdx}`
                        ? "#ffffff"
                        : "#1e40af",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  SMS
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSetActiveSmsTarget?.(null);
                    onSetActiveEmailTarget?.((prev) =>
                      prev?.key === `alt-${altIdx}`
                        ? null
                        : {
                            key: `alt-${altIdx}`,
                            email: currentEmail,
                            customerName:
                              leadNameVal || currentLead?.name || "Customer",
                            mergeTokens: activeMergeTokens,
                          }
                    );
                  }}
                  style={{
                    padding: "5px 10px",
                    borderRadius: 7,
                    border: "1px solid #c4b5fd",
                    background:
                      activeEmailTarget?.key === `alt-${altIdx}`
                        ? "#7c3aed"
                        : "#f5f3ff",
                    color:
                      activeEmailTarget?.key === `alt-${altIdx}`
                        ? "#ffffff"
                        : "#5b21b6",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Email
                </button>
              </div>

              {activeSmsTarget?.key === `alt-${altIdx}` && (
                <SmsComposerBox
                  phone={activeSmsTarget.phone}
                  hidePhone={activeSmsTarget.hidePhone}
                  templates={smsTemplates}
                  mergeTokens={activeSmsTarget.mergeTokens}
                  onClose={() => onSetActiveSmsTarget?.(null)}
                  onNotify={onNotify}
                />
              )}

              {activeEmailTarget?.key === `alt-${altIdx}` && (
                <EmailComposerBox
                  initialEmail={activeEmailTarget.email}
                  customerName={activeEmailTarget.customerName}
                  templates={emailTemplates}
                  mergeTokens={activeEmailTarget.mergeTokens}
                  onClose={() => onSetActiveEmailTarget?.(null)}
                  onNotify={onNotify}
                />
              )}
            </Fragment>
          ))}

          {addingPhone && (
            <div
              style={{
                display: "flex",
                gap: 8,
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <input
                type="tel"
                placeholder="Enter additional phone number"
                value={newExtraPhoneVal}
                onChange={(e) => onNewExtraPhoneChange?.(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                }}
              />
              <button
                type="button"
                onClick={onAddExtraPhone}
                style={{
                  padding: "6px 12px",
                  borderRadius: 6,
                  border: "1px solid #047857",
                  background: "#059669",
                  color: "#ffffff",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Add
              </button>
            </div>
          )}

          {callPlacedLocal && (
            <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
              Dialing {hidePhone ? maskPhone(form.phone) : form.phone} (
              {formatDurationClock(liveSeconds)})
            </div>
          )}
        </div>

        <div style={{ display: "grid", gap: 8 }}>
          <strong style={{ fontSize: 13.5, color: "#0f172a" }}>
            Disposition ({campaignNameForLead || "Campaign"})
          </strong>
          {loadingConfig && campaignDispositions.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "#64748b" }}>
              Loading dispositions for {campaignNameForLead || "campaign"}...
            </div>
          ) : campaignDispositions.length > 0 ? (
            <div style={{ display: "grid", gap: 6 }}>
              {campaignDispositions.map((disp) => {
                const isChecked = form.disposition === disp.name;
                return (
                  <label
                    key={disp.id || disp.name}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8,
                      fontSize: 13,
                      color: "#0f172a",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="radio"
                      name="dialer_disposition_choice"
                      checked={isChecked}
                      onChange={() => onDispositionChange?.(disp.name)}
                    />
                    <span>{disp.name}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <div style={{ fontSize: 12.5, color: "#64748b" }}>
              No dispositions configured for {campaignNameForLead || "campaign"}.
            </div>
          )}

          {secondaryDispositionOptions.length > 0 && (
            <label
              style={{
                marginTop: 4,
                maxWidth: 320,
                fontSize: 12.5,
                fontWeight: 700,
                color: "#334155",
                display: "grid",
                gap: 4,
              }}
            >
              <span>Secondary Disposition ({form.disposition})</span>
              <select
                value={selectedSecondaryDisposition}
                onChange={(e) => onSecondaryDispositionChange?.(e.target.value)}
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

        {showFollowUpInput && (
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              border: "1px solid #fcd34d",
              background: "#fffbeb",
              display: "grid",
              gap: 8,
              maxWidth: 420,
            }}
          >
            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#92400e" }}>
              Future Follow-Up Date &amp; Time *
              <input
                type="datetime-local"
                min={minFollowUpInput}
                value={form.follow_up_at}
                onChange={(e) => onFollowUpChange?.(e.target.value)}
                style={{
                  display: "block",
                  width: "100%",
                  marginTop: 5,
                  padding: "7px 9px",
                  borderRadius: 6,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                }}
              />
            </label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {[1, 3, 24].map((hrs) => (
                <button
                  key={hrs}
                  type="button"
                  onClick={() => onQuickFollowUpOffset?.(hrs)}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 5,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 11.5,
                    cursor: "pointer",
                  }}
                >
                  +{hrs}h
                </button>
              ))}
            </div>
          </div>
        )}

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
                <div
                  style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}
                >
                  {fm.name}
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                    gap: 10,
                  }}
                >
                  {(fm.fields || []).map((ff) => {
                    const fieldKey = ff.key || ff.name || ff.label;
                    const val = dynamicFormValues[fieldKey] ?? "";
                    if (ff.field_type === "select") {
                      return (
                        <label
                          key={fieldKey}
                          style={{ fontSize: 12, fontWeight: 600 }}
                        >
                          {ff.label || fieldKey}
                          <select
                            value={val}
                            onChange={(e) =>
                              onDynamicFormValueChange?.(fieldKey, e.target.value)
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
                        <div
                          key={fieldKey}
                          style={{ fontSize: 12, fontWeight: 600 }}
                        >
                          <div>{ff.label || fieldKey}</div>
                          <div
                            style={{
                              display: "flex",
                              gap: 10,
                              flexWrap: "wrap",
                              marginTop: 4,
                            }}
                          >
                            {(ff.options || []).map((opt) => (
                              <label
                                key={opt}
                                style={{ fontWeight: 400, cursor: "pointer" }}
                              >
                                <input
                                  type="radio"
                                  name={`dialer_form_${fm.id}_${fieldKey}`}
                                  checked={val === opt}
                                  onChange={() =>
                                    onDynamicFormValueChange?.(fieldKey, opt)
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
                      <label
                        key={fieldKey}
                        style={{ fontSize: 12, fontWeight: 600 }}
                      >
                        {ff.label || fieldKey}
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
                            onDynamicFormValueChange?.(fieldKey, e.target.value)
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

        <div style={{ display: "grid", gap: 6 }}>
          <strong style={{ fontSize: 13.5, color: "#0f172a" }}>Remark</strong>
          <input
            type="text"
            placeholder="Enter call remark..."
            value={form.notes}
            onChange={(e) => onNotesChange?.(e.target.value)}
            style={{
              width: "100%",
              padding: "8px 11px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              fontSize: 13,
            }}
          />
        </div>

        {validationError && (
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
            {validationError}
          </div>
        )}

        <div
          style={{
            display: "flex",
            gap: 10,
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <button
            type="button"
            disabled={savingCall}
            onClick={() => onSaveCall?.({ moveToNext: true })}
            style={{
              padding: "8px 14px",
              borderRadius: 7,
              border: "1px solid #15803d",
              background: "#16a34a",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: savingCall ? "not-allowed" : "pointer",
            }}
          >
            {savingCall ? "Saving..." : "Save & Next Call"}
          </button>

          <button
            type="button"
            disabled={savingCall}
            onClick={() => onSaveCall?.({ moveToNext: false })}
            style={{
              padding: "8px 14px",
              borderRadius: 7,
              border: "1px solid #0284c7",
              background: "#0ea5e9",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: savingCall ? "not-allowed" : "pointer",
            }}
          >
            Save &amp; Stop
          </button>

          <button
            type="button"
            onClick={onCancelWorkspace}
            style={{
              padding: "8px 14px",
              borderRadius: 7,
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
