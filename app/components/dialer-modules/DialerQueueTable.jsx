"use client";

import { Fragment } from "react";
import { WhatsAppActionButton } from "@/lib/whatsappHelper";
import {
  getCustomFields,
  getLeadEmail,
  isOverdueOrDueFollowUp,
  maskPhone,
} from "./dialerHelpers";
import {
  EmailComposerBox,
  SmsComposerBox,
  WhatsAppComposerBox,
} from "./DialerTemplateComposers";

export default function DialerQueueTable({
  paginatedQueueLeads = [],
  projectById = {},
  nowTick,
  isAgent = false,
  agentDisplayName = "",
  smsTemplates = [],
  emailTemplates = [],
  callFields = [],
  forms = [],
  activeSmsTarget = null,
  activeEmailTarget = null,
  activeWhatsAppTarget = null,
  onSetActiveSmsTarget,
  onSetActiveEmailTarget,
  onSetActiveWhatsAppTarget,
  whatsappTemplates = [],
  onRowDirectCall,
  onNotify,
}) {
  return (
    <div
      style={{
        border: "1px solid #e2e8f0",
        borderRadius: 10,
        background: "#ffffff",
        overflow: "hidden",
      }}
    >
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr
            style={{
              background: "#f8fafc",
              borderBottom: "1px solid #e2e8f0",
              textAlign: "left",
            }}
          >
            <th style={{ padding: "10px 14px" }}>Prospect</th>
            <th style={{ padding: "10px 14px" }}>Campaign</th>
            <th style={{ padding: "10px 14px" }}>Phone</th>
            <th style={{ padding: "10px 14px" }}>Type / Follow-Up</th>
            <th style={{ padding: "10px 14px" }}>Created</th>
            <th style={{ padding: "10px 14px", textAlign: "right" }}>Action</th>
          </tr>
        </thead>
        <tbody>
          {paginatedQueueLeads.map((lead, idx) => {
            const isFu = isOverdueOrDueFollowUp(lead, nowTick);
            const rowProj = projectById[lead.project_id || lead.campaign_id] || null;
            const projName = rowProj?.name || "—";
            const rowHidePhone = Boolean(rowProj?.hide_phone_numbers);
            const rowKey = `row-${lead.id || idx}`;
            const emailAddr = getLeadEmail(lead);
            const displayName = lead?.name || "Customer";
            const rowTokens = {
              customer_name: displayName,
              customer: displayName,
              name: displayName,
              phone: lead?.phone || "",
              mobile: lead?.phone || "",
              email: emailAddr,
              customer_email: emailAddr,
              campaign_name: projName,
              campaign: projName,
              agent_name: agentDisplayName || "Agent",
              ...getCustomFields(lead),
            };

            return (
              <Fragment key={lead.id || idx}>
                <tr
                  style={{
                    borderBottom:
                      idx < paginatedQueueLeads.length - 1
                        ? "1px solid #f1f5f9"
                        : "none",
                  }}
                >
                  <td style={{ padding: "10px 14px", fontWeight: 600, color: "#0f172a" }}>
                    {lead.name || "Unnamed Prospect"}
                    {isAgent && !lead.assigned_to && (
                      <span
                        style={{
                          marginLeft: 8,
                          padding: "1px 6px",
                          borderRadius: 999,
                          fontSize: 10.5,
                          fontWeight: 700,
                          background: "#fef3c7",
                          color: "#92400e",
                        }}
                      >
                        Unassigned
                      </span>
                    )}
                  </td>
                  <td style={{ padding: "10px 14px", color: "#334155" }}>{projName}</td>
                  <td style={{ padding: "10px 14px", color: "#0f172a" }}>
                    {rowHidePhone ? maskPhone(lead.phone) : lead.phone || "—"}
                  </td>
                  <td style={{ padding: "10px 14px", color: "#334155", fontSize: 12 }}>
                    {isFu ? (
                      <span>
                        Follow-Up (Due)
                        {lead.follow_up_at
                          ? ` · ${new Date(lead.follow_up_at).toLocaleString()}`
                          : ""}
                      </span>
                    ) : (
                      <span>Fresh</span>
                    )}
                  </td>
                  <td style={{ padding: "10px 14px", color: "#64748b", fontSize: 12 }}>
                    {lead.created_at
                      ? new Date(lead.created_at).toLocaleDateString()
                      : "—"}
                  </td>
                  <td style={{ padding: "10px 14px", textAlign: "right" }}>
                    <div
                      style={{
                        display: "inline-flex",
                        gap: 6,
                        alignItems: "center",
                        flexWrap: "wrap",
                        justifyContent: "flex-end",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => onRowDirectCall?.(lead, rowHidePhone)}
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

                      {lead.phone && (
                        <WhatsAppActionButton
                          phone={lead.phone}
                          lead={lead}
                          campaign={rowProj}
                          agentName={agentDisplayName}
                          disposition={lead.disposition || ""}
                          secondaryDisposition={
                            lead.secondary_disposition || lead.sub_disposition || ""
                          }
                          followUpAt={lead.follow_up_at || ""}
                          remark={lead.notes || ""}
                          templates={rowProj?.whatsapp_templates || []}
                          callFields={callFields}
                          forms={forms}
                          variableDefaults={
                            rowProj?.whatsapp_variable_defaults || {}
                          }
                          hidePhoneNumbers={rowHidePhone}
                          onNotify={onNotify}
                          compact
                        />
                      )}

                      {lead.phone && (
                        <button
                          type="button"
                          onClick={() => {
                            onSetActiveSmsTarget?.(null);
                            onSetActiveEmailTarget?.(null);
                            onSetActiveWhatsAppTarget?.((prev) =>
                              prev?.key === rowKey
                                ? null
                                : {
                                    key: rowKey,
                                    phone: lead.phone,
                                    hidePhone: rowHidePhone,
                                    mergeTokens: rowTokens,
                                    templates:
                                      Array.isArray(rowProj?.whatsapp_templates) &&
                                      rowProj.whatsapp_templates.length > 0
                                        ? rowProj.whatsapp_templates
                                        : whatsappTemplates,
                                  }
                            );
                          }}
                          style={{
                            padding: "5px 8px",
                            borderRadius: 6,
                            border: "1px solid #86efac",
                            background:
                              activeWhatsAppTarget?.key === rowKey
                                ? "#15803d"
                                : "#f0fdf4",
                            color:
                              activeWhatsAppTarget?.key === rowKey
                                ? "#ffffff"
                                : "#166534",
                            fontWeight: 700,
                            fontSize: 11.5,
                            cursor: "pointer",
                          }}
                        >
                          WA Tpl
                        </button>
                      )}

                      {lead.phone && (
                        <button
                          type="button"
                          onClick={() => {
                            onSetActiveEmailTarget?.(null);
                            onSetActiveSmsTarget?.((prev) =>
                              prev?.key === rowKey
                                ? null
                                : {
                                    key: rowKey,
                                    phone: lead.phone,
                                    hidePhone: rowHidePhone,
                                    mergeTokens: rowTokens,
                                  }
                            );
                          }}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 6,
                            border: "1px solid #93c5fd",
                            background:
                              activeSmsTarget?.key === rowKey ? "#2563eb" : "#eff6ff",
                            color:
                              activeSmsTarget?.key === rowKey ? "#ffffff" : "#1e40af",
                            fontWeight: 700,
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          SMS
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          onSetActiveSmsTarget?.(null);
                          onSetActiveEmailTarget?.((prev) =>
                            prev?.key === rowKey
                              ? null
                              : {
                                  key: rowKey,
                                  email: emailAddr,
                                  customerName: displayName,
                                  mergeTokens: rowTokens,
                                }
                          );
                        }}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 6,
                          border: "1px solid #c4b5fd",
                          background:
                            activeEmailTarget?.key === rowKey ? "#7c3aed" : "#f5f3ff",
                          color:
                            activeEmailTarget?.key === rowKey ? "#ffffff" : "#5b21b6",
                          fontWeight: 700,
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        Email
                      </button>
                    </div>

                    {activeWhatsAppTarget?.key === rowKey && lead.phone && (
                      <WhatsAppComposerBox
                        phone={activeWhatsAppTarget.phone}
                        hidePhone={activeWhatsAppTarget.hidePhone}
                        templates={activeWhatsAppTarget.templates || whatsappTemplates}
                        mergeTokens={activeWhatsAppTarget.mergeTokens}
                        onClose={() => onSetActiveWhatsAppTarget?.(null)}
                        onNotify={onNotify}
                      />
                    )}

                    {activeSmsTarget?.key === rowKey && lead.phone && (
                      <SmsComposerBox
                        phone={activeSmsTarget.phone}
                        hidePhone={activeSmsTarget.hidePhone}
                        templates={smsTemplates}
                        mergeTokens={activeSmsTarget.mergeTokens}
                        onClose={() => onSetActiveSmsTarget?.(null)}
                        onNotify={onNotify}
                      />
                    )}

                    {activeEmailTarget?.key === rowKey && (
                      <EmailComposerBox
                        initialEmail={activeEmailTarget.email}
                        customerName={activeEmailTarget.customerName}
                        templates={emailTemplates}
                        mergeTokens={activeEmailTarget.mergeTokens}
                        onClose={() => onSetActiveEmailTarget?.(null)}
                        onNotify={onNotify}
                      />
                    )}
                  </td>
                </tr>
              </Fragment>
            );
          })}
          {paginatedQueueLeads.length === 0 && (
            <tr>
              <td
                colSpan="6"
                style={{ padding: 20, textAlign: "center", color: "#64748b" }}
              >
                No pending calls match the selected campaigns and filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
