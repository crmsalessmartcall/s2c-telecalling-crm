"use client";

import QueueTemplateComposerPanel from "./QueueTemplateComposerPanel";
import { formatCallClock } from "@/lib/useCallTimer";
import {
  extractSecondaryOptions,
  formatCreatedDateTime,
  formatFollowUpLabel,
  getCustomFields,
  getInteractionHistory,
  getSavedFormDataMap,
  getUploadTypeLabel,
  maskPhone,
} from "./queueSelectors";

export default function ActiveCallingWorkspace({
  activeCallLead,
  currentIndex,
  totalFilteredCount,
  counts,
  isManagerRole,
  canEditPrimaryPhone,
  hidePhoneNumbers,
  displayedCustomFields,
  campaignDispositions,
  matchedForms,
  campaignName,
  queueMergeTokens,
  waTemplateList,
  smsTemplateList,
  emailTemplateList,
  queueComposerState,
  setQueueComposerState,
  prospectDetailsOpen,
  setProspectDetailsOpen,
  leadNameVal,
  setLeadNameVal,
  editingName,
  setEditingName,
  primaryPhoneVal,
  setPrimaryPhoneVal,
  editingPrimaryPhone,
  setEditingPrimaryPhone,
  secondaryNumbers,
  addingSecondaryPhone,
  setAddingSecondaryPhone,
  newSecondaryPhoneInput,
  setNewSecondaryPhoneInput,
  callTargetPhone,
  callPlacedForLead,
  liveSeconds = 0,
  customFieldEdits,
  setCustomFieldEdits,
  editingFieldKeys,
  setEditingFieldKeys,
  expandedHistoryIds,
  setExpandedHistoryIds,
  selectedDisposition,
  setSelectedDisposition,
  selectedSecondaryDisposition,
  setSelectedSecondaryDisposition,
  showFollowUpField,
  followUpDateTime,
  setFollowUpDateTime,
  minAllowedFollowUpInput,
  toLocalDateTimeInputValue,
  dispositionNeedsFollowUp,
  remark,
  setRemark,
  dynamicFormValues,
  setDynamicFormValues,
  validationError,
  setValidationError,
  savingCall,
  onExitCallingSession,
  onPlaceCall,
  onAddSecondaryPhone,
  onApplyQuickFollowUpOffset,
  onSaveOrSkip,
  onNotify,
}) {
  const positionLabel =
    currentIndex >= 0
      ? `Lead ${currentIndex + 1} of ${totalFilteredCount}`
      : "Active Lead";
  const existingCustom = getCustomFields(activeCallLead);
  const savedFormData = getSavedFormDataMap(activeCallLead);
  const allHistory = getInteractionHistory(activeCallLead);
  const latestThreeHistory = allHistory.slice(0, 3);
  const uploadTypeText = getUploadTypeLabel(activeCallLead);
  const createdAtText = formatCreatedDateTime(activeCallLead);
  const activeFollowUpLabel = formatFollowUpLabel(activeCallLead);

  const selectedDispositionObj =
    campaignDispositions.find(
      (d) =>
        d.name.toLowerCase() === String(selectedDisposition || "").toLowerCase()
    ) || null;
  const secondaryDispositionOptions = extractSecondaryOptions(
    selectedDispositionObj
  );

  function toggleQueueChannelComposer(channel, phoneForRow, rowKey) {
    setQueueComposerState((prev) =>
      prev && prev.channel === channel && prev.key === rowKey
        ? null
        : { channel, phone: phoneForRow, key: rowKey }
    );
  }

  function renderQueueTemplateButtons(phoneForRow, rowKey) {
    const buttons = [
      {
        channel: "whatsapp",
        label: "WhatsApp",
        bg: "#f0fdf4",
        border: "#86efac",
        color: "#166534",
      },
      {
        channel: "sms",
        label: "SMS",
        bg: "#eff6ff",
        border: "#93c5fd",
        color: "#1e40af",
      },
      {
        channel: "email",
        label: "Email",
        bg: "#f5f3ff",
        border: "#c4b5fd",
        color: "#5b21b6",
      },
    ];

    const activeForRow =
      queueComposerState && queueComposerState.key === rowKey
        ? queueComposerState
        : null;
    const templatesForActive =
      activeForRow?.channel === "whatsapp"
        ? waTemplateList
        : activeForRow?.channel === "sms"
        ? smsTemplateList
        : emailTemplateList;

    return (
      <div style={{ display: "grid", gap: 6 }}>
        <div
          style={{
            display: "inline-flex",
            gap: 6,
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          {buttons.map((b) => {
            const isSelected = activeForRow?.channel === b.channel;
            return (
              <button
                key={b.channel}
                type="button"
                onClick={() =>
                  toggleQueueChannelComposer(b.channel, phoneForRow, rowKey)
                }
                style={{
                  padding: "4px 9px",
                  borderRadius: 6,
                  border: `1px solid ${isSelected ? b.color : b.border}`,
                  background: isSelected ? b.color : b.bg,
                  color: isSelected ? "#ffffff" : b.color,
                  fontWeight: 700,
                  fontSize: 11.5,
                  cursor: "pointer",
                }}
              >
                {b.label}
              </button>
            );
          })}
        </div>

        {activeForRow && (
          <QueueTemplateComposerPanel
            channel={activeForRow.channel}
            targetPhone={activeForRow.phone}
            targetEmail={activeCallLead?.email || ""}
            templates={templatesForActive}
            mergeTokens={{
              ...queueMergeTokens,
              phone: activeForRow.phone || queueMergeTokens.phone,
              mobile: activeForRow.phone || queueMergeTokens.mobile,
              phone_number: activeForRow.phone || queueMergeTokens.phone_number,
            }}
            campaignName={campaignName}
            hidePhoneNumbers={hidePhoneNumbers}
            onClose={() => setQueueComposerState(null)}
            onNotify={onNotify}
          />
        )}
      </div>
    );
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
          gap: 8,
          fontSize: 12.5,
        }}
      >
        <div>
          Continuous Preview Calling · <strong>{positionLabel}</strong> (
          {totalFilteredCount} pending
          {` · ${counts.assignedToMe} assigned + ${counts.unassigned} unassigned`}
          )
        </div>
        <button
          type="button"
          onClick={onExitCallingSession}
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
          ← Back to Pending Calls List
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
            <h3
              style={{
                margin: 0,
                fontSize: 20,
                fontWeight: 700,
                color: "#0f172a",
              }}
            >
              {leadNameVal || activeCallLead.name || "Unnamed Prospect"}
            </h3>
            {activeFollowUpLabel && (
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "#b45309",
                }}
              >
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

            <div
              style={{
                padding: 14,
                display: "grid",
                gap: 10,
                fontSize: 13,
              }}
            >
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

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "150px 1fr",
                  gap: 10,
                }}
              >
                <strong style={{ color: "#334155" }}>Source</strong>
                <span>{activeCallLead.source || "—"}</span>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "150px 1fr",
                  gap: 10,
                }}
              >
                <strong style={{ color: "#334155" }}>Upload Type</strong>
                <span style={{ color: "#0f172a", fontWeight: 600 }}>
                  {uploadTypeText}
                </span>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "150px 1fr",
                  gap: 10,
                }}
              >
                <strong style={{ color: "#334155" }}>Created At</strong>
                <span>{createdAtText}</span>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "150px 1fr",
                  gap: 10,
                }}
              >
                <strong style={{ color: "#334155" }}>Follow-Up Detail</strong>
                <span
                  style={{
                    color: activeFollowUpLabel ? "#b45309" : "#64748b",
                    fontWeight: activeFollowUpLabel ? 700 : 400,
                  }}
                >
                  {activeFollowUpLabel
                    ? `Follow-up on ${activeFollowUpLabel}`
                    : "No follow-up set"}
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
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: "#475569",
                  }}
                >
                  Custom Fields
                </div>

                {displayedCustomFields.map((cf, cfIdx) => {
                  const key = cf.field_key || cf.key || `custom_${cfIdx}`;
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
                      <strong style={{ color: "#334155" }}>
                        {cf.label || key}
                      </strong>

                      {isEditingThis && !(hidePhoneNumbers && isPhoneField) ? (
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
                              setEditingFieldKeys((prev) => ({
                                ...prev,
                                [key]: false,
                              }))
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
                              ? hidePhoneNumbers && isPhoneField
                                ? maskPhone(currentVal)
                                : String(currentVal)
                              : "N/A"}
                          </span>
                          {editable && !(hidePhoneNumbers && isPhoneField) && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingFieldKeys((prev) => ({
                                  ...prev,
                                  [key]: true,
                                }))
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
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: "#0f766e",
                      }}
                    >
                      Saved Form Data
                      {existingCustom.form_name
                        ? ` (${existingCustom.form_name})`
                        : ""}
                    </div>
                    {Object.entries(savedFormData).map(([fk, fv]) => (
                      <div
                        key={fk}
                        style={{
                          display: "grid",
                          gridTemplateColumns: "150px 1fr",
                          gap: 10,
                        }}
                      >
                        <strong style={{ color: "#334155" }}>{fk}</strong>
                        <span>
                          {hidePhoneNumbers &&
                          fk.toLowerCase().includes("phone")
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
                        {item.secondaryDisposition
                          ? ` (${item.secondaryDisposition})`
                          : ""}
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
                          <strong>Disposition:</strong>{" "}
                          {item.disposition || "—"}
                        </div>
                        {item.secondaryDisposition && (
                          <div>
                            <strong>Secondary Disposition:</strong>{" "}
                            {item.secondaryDisposition}
                          </div>
                        )}
                        <div>
                          <strong>Comment / Remark:</strong>{" "}
                          {item.comment || "—"}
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
              {addingSecondaryPhone
                ? "Close Secondary Number"
                : "+ Add Another Number"}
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
                  onChange={(e) => setPrimaryPhoneVal(e.target.value)}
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
                <strong>
                  {primaryPhoneVal
                    ? hidePhoneNumbers
                      ? maskPhone(primaryPhoneVal)
                      : primaryPhoneVal
                    : "No primary number"}
                </strong>
                {primaryPhoneVal && (
                  <>
                    <button
                      type="button"
                      onClick={() => onPlaceCall(primaryPhoneVal)}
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
                            hidePhoneNumbers
                              ? maskPhone(primaryPhoneVal)
                              : primaryPhoneVal
                          } (${formatCallClock(liveSeconds)})`
                        : `Call ${
                            hidePhoneNumbers
                              ? maskPhone(primaryPhoneVal)
                              : primaryPhoneVal
                          }`}
                    </button>

                    {renderQueueTemplateButtons(primaryPhoneVal, "primary")}
                  </>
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
                <strong>{hidePhoneNumbers ? maskPhone(secNum) : secNum}</strong>{" "}
                <span style={{ fontSize: 11.5, color: "#64748b" }}>
                  (Secondary)
                </span>
              </span>
              <button
                type="button"
                onClick={() => onPlaceCall(secNum)}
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
                      hidePhoneNumbers ? maskPhone(secNum) : secNum
                    } (${formatCallClock(liveSeconds)})`
                  : `Call ${hidePhoneNumbers ? maskPhone(secNum) : secNum}`}
              </button>
              {renderQueueTemplateButtons(secNum, `secondary-${idx}`)}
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
                onClick={onAddSecondaryPhone}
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
          <strong style={{ fontSize: 13, color: "#0f172a" }}>
            Disposition
          </strong>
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
                    name="queue_disposition"
                    value={disp.name}
                    checked={selectedDisposition === disp.name}
                    onChange={(e) => {
                      const nextDisp = e.target.value;
                      setSelectedDisposition(nextDisp);
                      const nextObj = campaignDispositions.find(
                        (d) =>
                          d.name.toLowerCase() === nextDisp.toLowerCase()
                      );
                      const nextSecList = extractSecondaryOptions(nextObj);
                      setSelectedSecondaryDisposition(nextSecList[0] || "");
                      setValidationError("");
                      if (
                        dispositionNeedsFollowUp(nextObj, nextDisp, nextSecList[0] || "")
                      ) {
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
                onChange={(e) => {
                  const nextSec = e.target.value;
                  setSelectedSecondaryDisposition(nextSec);
                  setValidationError("");
                  const curObj = campaignDispositions.find(
                    (d) =>
                      d.name.toLowerCase() ===
                      String(selectedDisposition || "").toLowerCase()
                  );
                  if (dispositionNeedsFollowUp(curObj, selectedDisposition, nextSec)) {
                    const nowStr = toLocalDateTimeInputValue(Date.now());
                    setFollowUpDateTime((prev) =>
                      prev && prev >= nowStr ? prev : nowStr
                    );
                  }
                }}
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
                <div
                  style={{
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: "#334155",
                  }}
                >
                  {fm.name}
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns:
                      "repeat(auto-fit, minmax(190px, 1fr))",
                    gap: 10,
                  }}
                >
                  {(fm.fields || []).map((ff) => {
                    const val = dynamicFormValues[ff.key] ?? "";
                    if (ff.field_type === "select") {
                      return (
                        <label
                          key={ff.key}
                          style={{ fontSize: 12, fontWeight: 600 }}
                        >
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
                        <div
                          key={ff.key}
                          style={{ fontSize: 12, fontWeight: 600 }}
                        >
                          <div>{ff.label}</div>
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
                                  name={`queue_form_${fm.id}_${ff.key}`}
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
                      <label
                        key={ff.key}
                        style={{ fontSize: 12, fontWeight: 600 }}
                      >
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
                border: validationError
                  ? "1px solid #dc2626"
                  : "1px solid #fde68a",
                background: "#fffbeb",
                display: "grid",
                gap: 6,
              }}
            >
              <label
                style={{
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "#334155",
                }}
              >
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
                      setValidationError(
                        "Cannot pick a past date/time. Reset to current time."
                      );
                      return;
                    }
                    setFollowUpDateTime(picked);
                    setValidationError("");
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
                  { label: "+5m", hours: 5 / 60 },
                  { label: "+15m", hours: 15 / 60 },
                  { label: "+1h", hours: 1 },
                  { label: "+3h", hours: 3 },
                  { label: "+1d", hours: 24 },
                  { label: "+2d", hours: 48 },
                  { label: "+3d", hours: 72 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => onApplyQuickFollowUpOffset(preset.hours)}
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

          <label
            style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}
          >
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
            onClick={() => onSaveOrSkip(activeCallLead, "save", false)}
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
            {savingCall ? "Saving..." : "Save & Next"}
          </button>

          <button
            type="button"
            disabled={savingCall}
            onClick={() => onSaveOrSkip(activeCallLead, "save", true)}
            style={{
              padding: "7px 14px",
              borderRadius: 6,
              border: "1px solid #0f766e",
              background: "#f0fdfa",
              color: "#0f766e",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            Save &amp; Stop
          </button>

          <button
            type="button"
            disabled={savingCall}
            onClick={() => onSaveOrSkip(activeCallLead, "skip", false)}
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
            Skip
          </button>

          <button
            type="button"
            disabled={savingCall}
            onClick={onExitCallingSession}
            style={{
              padding: "7px 14px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#475569",
              fontWeight: 600,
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
