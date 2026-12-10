"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { canUserManageCampaignSettings } from "@/lib/hierarchy";
import CampaignWhatsAppTemplatesTab from "@/app/components/whatsapp/CampaignWhatsAppTemplatesTab";
import DispositionsSection from "./settings/DispositionsSection";
import CampaignFieldsSection from "./settings/CampaignFieldsSection";
import DispositionFormsSection from "./settings/DispositionFormsSection";
import SmsTemplatesSection from "./settings/SmsTemplatesSection";
import EmailTemplatesSection from "./settings/EmailTemplatesSection";
import {
  buildAuthHeaders,
  buildTemplateAuthHeaders,
  buildTemplateVariables,
  getTemplateProjectId,
  tenantPayloadExtra,
  toKey,
} from "./settings/settingsHelpers";

const SETTINGS_SECTIONS = [
  { id: "all", label: "All Settings" },
  { id: "disposition", label: "Disposition" },
  { id: "fields", label: "Campaign Field" },
  { id: "forms", label: "Create Form" },
  { id: "whatsapp", label: "WhatsApp Templates" },
  { id: "sms", label: "SMS Templates" },
  { id: "email", label: "Email Templates" },
];

function resolveCampaignDescription(campaignObj) {
  if (!campaignObj || typeof campaignObj !== "object") return "";
  const raw =
    campaignObj.description ??
    campaignObj.notes ??
    campaignObj.note ??
    campaignObj.campaign_description ??
    "";
  return typeof raw === "string" ? raw : "";
}

function mergeTemplateLists(existing = [], incoming = []) {
  const map = new Map();
  for (const item of Array.isArray(incoming) ? incoming : []) {
    if (!item) continue;
    const key = item.id || `${item.name || ""}::${item.subject || ""}`;
    map.set(key, item);
  }
  for (const item of Array.isArray(existing) ? existing : []) {
    if (!item) continue;
    const key = item.id || `${item.name || ""}::${item.subject || ""}`;
    if (!map.has(key)) {
      map.set(key, item);
    }
  }
  return Array.from(map.values());
}

export default function CampaignSettingsTab(props) {
  const {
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
  } = props;

  const currentCampaign = campaign || project || null;
  const campaignId = currentCampaign?.id ? String(currentCampaign.id) : "";
  const effectiveTenantId = String(
    selectedTenantScope ||
      currentCampaign?.tenant_id ||
      profile?.tenant_id ||
      ""
  ).trim();

  const incomingFields =
    Array.isArray(callFields) && callFields.length > 0
      ? callFields
      : customFields;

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

  const persistedDescription = useMemo(
    () => resolveCampaignDescription(currentCampaign),
    [currentCampaign]
  );
  const [descriptionDraft, setDescriptionDraft] = useState(() =>
    resolveCampaignDescription(campaign || project || null)
  );
  const [editingDescription, setEditingDescription] = useState(false);
  const [savingDescription, setSavingDescription] = useState(false);

  useEffect(() => {
    setDescriptionDraft(persistedDescription);
    setEditingDescription(false);
  }, [campaignId, persistedDescription]);

  const [whatsappCount, setWhatsappCount] = useState(
    typeof whatsappTemplatesCount === "number" ? whatsappTemplatesCount : 0
  );

  useEffect(() => {
    setWhatsappCount(
      typeof whatsappTemplatesCount === "number" ? whatsappTemplatesCount : 0
    );
  }, [whatsappTemplatesCount, campaignId]);

  const fetchedCallFieldsCampaignRef = useRef("");
  const [fetchedCallFields, setFetchedCallFields] = useState([]);

  useEffect(() => {
    setFetchedCallFields([]);
    fetchedCallFieldsCampaignRef.current = "";
  }, [campaignId]);

  const resolvedCallFields = useMemo(() => {
    if (Array.isArray(incomingFields) && incomingFields.length > 0) {
      return incomingFields;
    }
    return fetchedCallFields;
  }, [incomingFields, fetchedCallFields]);

  useEffect(() => {
    let cancelled = false;
    if (!campaignId || !session?.access_token) return;
    if (Array.isArray(incomingFields) && incomingFields.length > 0) return;
    if (fetchedCallFieldsCampaignRef.current === campaignId) return;

    fetchedCallFieldsCampaignRef.current = campaignId;
    async function syncMissingCallFields() {
      const params = new URLSearchParams({
        campaign_id: campaignId,
        project_id: campaignId,
      });
      if (profile?.role === "super_admin" && selectedTenantScope) {
        params.set("tenant_id", selectedTenantScope);
      }
      const res = await safeJsonFetch(
        `/api/call-config?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${session.access_token}` },
        }
      );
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
    campaignId,
    session?.access_token,
    profile?.role,
    selectedTenantScope,
    incomingFields,
    onUpdateCampaignConfig,
  ]);

  const [localSmsTemplates, setLocalSmsTemplates] = useState(() =>
    Array.isArray(smsTemplates) ? smsTemplates : []
  );
  const [localEmailTemplates, setLocalEmailTemplates] = useState(() =>
    Array.isArray(emailTemplates) ? emailTemplates : []
  );

  const prevCampaignIdRef = useRef(campaignId);
  useEffect(() => {
    if (prevCampaignIdRef.current !== campaignId) {
      prevCampaignIdRef.current = campaignId;
      setLocalSmsTemplates(Array.isArray(smsTemplates) ? smsTemplates : []);
      setLocalEmailTemplates(Array.isArray(emailTemplates) ? emailTemplates : []);
    }
  }, [campaignId, smsTemplates, emailTemplates]);

  useEffect(() => {
    if (Array.isArray(smsTemplates) && smsTemplates.length > 0) {
      setLocalSmsTemplates((prev) => mergeTemplateLists(prev, smsTemplates));
    }
  }, [smsTemplates]);

  useEffect(() => {
    if (Array.isArray(emailTemplates) && emailTemplates.length > 0) {
      setLocalEmailTemplates((prev) => mergeTemplateLists(prev, emailTemplates));
    }
  }, [emailTemplates]);

  const syncEmailTemplatesFromApi = useCallback(
    async ({ signal = null, force = false } = {}) => {
      if (!campaignId && !effectiveTenantId) return;
      const params = new URLSearchParams();
      if (campaignId) {
        params.set("project_id", campaignId);
        params.set("campaign_id", campaignId);
      }
      if (effectiveTenantId) {
        params.set("tenant_id", effectiveTenantId);
      }

      const headers = buildTemplateAuthHeaders({
        session,
        profile,
        selectedTenantScope,
        campaign: currentCampaign,
      });

      const res = await safeJsonFetch(
        `/api/email-templates?${params.toString()}`,
        {
          method: "GET",
          headers,
          cache: "no-store",
          signal: signal || undefined,
        }
      );
      if (signal?.aborted || !res?.ok) return;

      const list = Array.isArray(res.data?.templates)
        ? res.data.templates
        : Array.isArray(res.data?.email_templates)
        ? res.data.email_templates
        : Array.isArray(res.data?.data)
        ? res.data.data
        : [];

      if (list.length > 0 || force) {
        setLocalEmailTemplates(list);
        onEmailTemplatesChange?.(list);
      }
    },
    [
      campaignId,
      effectiveTenantId,
      session?.access_token,
      profile?.id,
      profile?.tenant_id,
      profile?.role,
      selectedTenantScope,
      currentCampaign?.id,
      currentCampaign?.tenant_id,
      onEmailTemplatesChange,
    ]
  );

  useEffect(() => {
    if (!campaignId) {
      setLocalEmailTemplates([]);
      return;
    }
    const controller = new AbortController();
    syncEmailTemplatesFromApi({ signal: controller.signal });
    return () => controller.abort();
  }, [campaignId, effectiveTenantId, syncEmailTemplatesFromApi]);

  const campaignSmsTemplates = useMemo(() => {
    const list = Array.isArray(localSmsTemplates) ? localSmsTemplates : [];
    if (!campaignId) return list;
    return list.filter((t) => {
      const pid = getTemplateProjectId(t) || t?.projectId || t?.campaignId || "";
      return !pid || String(pid) === campaignId;
    });
  }, [localSmsTemplates, campaignId]);

  const campaignEmailTemplates = useMemo(() => {
    const list = Array.isArray(localEmailTemplates) ? localEmailTemplates : [];
    if (!campaignId) return list;
    return list.filter((t) => {
      const pid = getTemplateProjectId(t) || t?.projectId || t?.campaignId || "";
      return !pid || String(pid) === campaignId;
    });
  }, [localEmailTemplates, campaignId]);

  const templateVariables = useMemo(
    () => buildTemplateVariables({ callFields: resolvedCallFields, forms }),
    [resolvedCallFields, forms]
  );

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
  }, [
    currentCampaign?.name,
    profile?.full_name,
    profile?.email,
    resolvedCallFields,
  ]);

  const sectionCounts = {
    disposition: dispositions.length,
    fields: resolvedCallFields.length,
    forms: forms.length,
    whatsapp: whatsappCount,
    sms: campaignSmsTemplates.length,
    email: campaignEmailTemplates.length,
  };

  async function handleToggleHidePhone(nextChecked) {
    if (!campaignId || !effectiveCanManage) return;
    setSavingHidePhone(true);
    try {
      const checkedVal = Boolean(nextChecked);
      const previousVal = Boolean(currentCampaign?.hide_phone_numbers);
      onPatchCampaign?.({ hide_phone_numbers: checkedVal });

      if (session?.access_token) {
        const res = await safeJsonFetch("/api/projects", {
          method: "PATCH",
          headers: buildAuthHeaders(session),
          body: JSON.stringify({
            id: campaignId,
            campaign_id: campaignId,
            project_id: campaignId,
            hide_phone_numbers: checkedVal,
            ...tenantPayloadExtra({
              profile,
              selectedTenantScope,
              campaign: currentCampaign,
            }),
          }),
        });
        if (!res.ok) {
          onPatchCampaign?.({ hide_phone_numbers: previousVal });
          onNotify?.(
            res.data?.error || "Failed to update phone visibility setting."
          );
          return;
        }
      }
      onNotify?.(`Hide phone number ${checkedVal ? "Enabled" : "Disabled"}.`);
      await onReloadAll?.();
    } finally {
      setSavingHidePhone(false);
    }
  }

  async function handleSaveDescription(e) {
    e?.preventDefault?.();
    if (!campaignId || !effectiveCanManage || savingDescription) return;
    setSavingDescription(true);
    const trimmed = String(descriptionDraft || "").trim();
    const previousDesc = persistedDescription;
    const patchObj = { description: trimmed, notes: trimmed };

    try {
      onPatchCampaign?.(patchObj);

      if (session?.access_token) {
        const res = await safeJsonFetch("/api/projects", {
          method: "PATCH",
          headers: buildAuthHeaders(session),
          body: JSON.stringify({
            id: campaignId,
            campaign_id: campaignId,
            project_id: campaignId,
            description: trimmed,
            notes: trimmed,
            ...tenantPayloadExtra({
              profile,
              selectedTenantScope,
              campaign: currentCampaign,
            }),
          }),
        });
        if (!res.ok) {
          onPatchCampaign?.({
            description: previousDesc,
            notes: previousDesc,
          });
          onNotify?.(
            res.data?.error || "Failed to save campaign description."
          );
          return;
        }
        const srvProj =
          res.data?.project || res.data?.campaign || res.data?.data;
        if (srvProj && typeof srvProj === "object") {
          const confirmedDesc = resolveCampaignDescription(srvProj);
          onPatchCampaign?.({
            ...srvProj,
            description: confirmedDesc,
            notes: confirmedDesc,
          });
          setDescriptionDraft(confirmedDesc);
        } else {
          setDescriptionDraft(trimmed);
        }
      } else {
        setDescriptionDraft(trimmed);
      }

      setEditingDescription(false);
      onNotify?.(
        trimmed
          ? "Campaign description saved."
          : "Campaign description cleared."
      );
      await onReloadAll?.();
    } finally {
      setSavingDescription(false);
    }
  }

  function handleCancelDescriptionEdit() {
    setDescriptionDraft(persistedDescription);
    setEditingDescription(false);
  }

  const hasDescription = Boolean(persistedDescription.trim());

  return (
    <div
      style={{ display: "grid", gap: 14, width: "100%", boxSizing: "border-box" }}
    >
      <div
        style={{
          padding: "14px 16px",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
          display: "grid",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "grid", gap: 2 }}>
            <span
              style={{ fontSize: 13.5, fontWeight: 700, color: "#0f172a" }}
            >
              Campaign Description
            </span>
            <span style={{ fontSize: 11.5, color: "#64748b" }}>
              {hasDescription
                ? "Current campaign description / note"
                : "No description set yet — showing default placeholder until added"}
            </span>
          </div>

          {effectiveCanManage && !editingDescription && (
            <button
              type="button"
              disabled={savingDescription}
              onClick={() => {
                setDescriptionDraft(persistedDescription);
                setEditingDescription(true);
              }}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                color: "#0f172a",
                fontWeight: 600,
                fontSize: 12,
                cursor: savingDescription ? "not-allowed" : "pointer",
              }}
            >
              {hasDescription ? "Edit Description" : "+ Add Description"}
            </button>
          )}
        </div>

        {editingDescription && effectiveCanManage ? (
          <form
            onSubmit={handleSaveDescription}
            style={{ display: "grid", gap: 10 }}
          >
            <textarea
              rows={3}
              value={descriptionDraft}
              onChange={(e) => setDescriptionDraft(e.target.value)}
              placeholder={`Default description for ${
                currentCampaign?.name || "this campaign"
              } (e.g., Outbound follow-up & qualification)...`}
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                fontSize: 13,
                lineHeight: 1.45,
                boxSizing: "border-box",
                color: "#0f172a",
              }}
            />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="submit"
                disabled={savingDescription}
                style={{
                  padding: "6px 14px",
                  borderRadius: 7,
                  border: "1px solid #047857",
                  background: "#059669",
                  color: "#ffffff",
                  fontWeight: 600,
                  fontSize: 12,
                  cursor: savingDescription ? "not-allowed" : "pointer",
                }}
              >
                {savingDescription ? "Saving..." : "Save Description"}
              </button>
              <button
                type="button"
                disabled={savingDescription}
                onClick={handleCancelDescriptionEdit}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  color: "#334155",
                  fontWeight: 600,
                  fontSize: 12,
                  cursor: savingDescription ? "not-allowed" : "pointer",
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div
            style={{
              padding: "8px 12px",
              borderRadius: 7,
              background: "#f8fafc",
              border: "1px solid #e2e8f0",
              fontSize: 13,
              color: hasDescription ? "#1e293b" : "#64748b",
              fontStyle: hasDescription ? "normal" : "italic",
              whiteSpace: "pre-wrap",
            }}
          >
            {hasDescription
              ? persistedDescription
              : `Default: ${
                  currentCampaign?.name || "Campaign"
                } calling & lead follow-up (click "+ Add Description" to customize).`}
          </div>
        )}
      </div>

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
            cursor:
              effectiveCanManage && !savingHidePhone ? "pointer" : "default",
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
              onClick={() => {
                setActiveSection(sec.id);
                if (sec.id === "email") {
                  syncEmailTemplatesFromApi();
                }
              }}
              style={{
                padding: "8px 13px",
                borderRadius: 8,
                border: isActive
                  ? "1px solid #047857"
                  : "1px solid #cbd5e1",
                background: isActive ? "#ecfdf5" : "#ffffff",
                color: isActive ? "#047857" : "#334155",
                fontWeight: isActive ? 700 : 600,
                fontSize: 12.5,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                whiteSpace: "nowrap",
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

      {(activeSection === "all" || activeSection === "disposition") &&
        campaignId && (
          <DispositionsSection
            key={`disp-${campaignId}`}
            session={session}
            profile={profile}
            selectedTenantScope={selectedTenantScope}
            campaign={currentCampaign}
            effectiveCanManage={effectiveCanManage}
            dispositions={dispositions}
            onDispositionsChange={(nextList) =>
              onUpdateCampaignConfig?.((cur) => ({
                ...cur,
                dispositions: nextList,
              }))
            }
            onReloadAll={onReloadAll}
            onNotify={onNotify}
          />
        )}

      {(activeSection === "all" || activeSection === "fields") && campaignId && (
        <CampaignFieldsSection
          key={`fields-${campaignId}`}
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          campaign={currentCampaign}
          effectiveCanManage={effectiveCanManage}
          callFields={resolvedCallFields}
          onFieldsChange={(nextList) => {
            setFetchedCallFields(nextList);
            onUpdateCampaignConfig?.((cur) => ({
              ...cur,
              fields: nextList,
              call_fields: nextList,
            }));
          }}
          onReloadAll={onReloadAll}
          onNotify={onNotify}
        />
      )}

      {(activeSection === "all" || activeSection === "forms") && campaignId && (
        <DispositionFormsSection
          key={`forms-${campaignId}`}
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          campaign={currentCampaign}
          effectiveCanManage={effectiveCanManage}
          dispositions={dispositions}
          forms={forms}
          onFormsChange={(nextList) =>
            onUpdateCampaignConfig?.((cur) => ({ ...cur, forms: nextList }))
          }
          onReloadAll={onReloadAll}
          onNotify={onNotify}
        />
      )}

      {(activeSection === "all" || activeSection === "whatsapp") &&
        campaignId && (
          <div
            key={`wa-${campaignId}`}
            style={{
              padding: 18,
              border: "1px solid #cbd5e1",
              borderRadius: 10,
              background: "#ffffff",
              width: "100%",
              boxSizing: "border-box",
            }}
          >
            <style>{`
            .wa-settings-shell textarea {
              width: 100% !important;
              max-width: 100% !important;
              min-height: 92px;
              display: block;
              margin-top: 8px;
              box-sizing: border-box;
              border-radius: 7px;
              border: 1px solid #cbd5e1;
              padding: 8px 10px;
              font-size: 13px;
            }
            .wa-settings-shell input[type="text"],
            .wa-settings-shell select {
              border-radius: 7px;
              border: 1px solid #cbd5e1;
              padding: 6px 10px;
              font-size: 13px;
            }
          `}</style>
            <div className="wa-settings-shell">
              <CampaignWhatsAppTemplatesTab
                projectId={campaignId}
                customFields={resolvedCallFields}
                authHeaders={buildTemplateAuthHeaders({
                  session,
                  profile,
                  selectedTenantScope,
                  campaign: currentCampaign,
                })}
                onTemplatesChange={(list) => {
                  if (Array.isArray(list)) setWhatsappCount(list.length);
                }}
                onTemplatesCountChange={(cnt) => {
                  if (typeof cnt === "number") setWhatsappCount(cnt);
                }}
              />
            </div>
          </div>
        )}

      {(activeSection === "all" || activeSection === "sms") && campaignId && (
        <SmsTemplatesSection
          key={`sms-${campaignId}`}
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          campaign={currentCampaign}
          effectiveCanManage={effectiveCanManage}
          templates={campaignSmsTemplates}
          templateVariables={templateVariables}
          mergeSampleMap={mergeSampleMap}
          onTemplatesChange={(next) => {
            setLocalSmsTemplates(next);
            onSmsTemplatesChange?.(next);
          }}
          onNotify={onNotify}
        />
      )}

      {(activeSection === "all" || activeSection === "email") && campaignId && (
        <EmailTemplatesSection
          key={`email-${campaignId}`}
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          campaign={currentCampaign}
          effectiveCanManage={effectiveCanManage}
          templates={campaignEmailTemplates}
          templateVariables={templateVariables}
          mergeSampleMap={mergeSampleMap}
          onTemplatesChange={(next) => {
            setLocalEmailTemplates(next);
            onEmailTemplatesChange?.(next);
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
