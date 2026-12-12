"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { canUserManageCampaignSettings } from "@/lib/hierarchy";
import CampaignWhatsAppTemplatesTab from "@/app/components/whatsapp/CampaignWhatsAppTemplatesTab";
import DispositionsSection from "./settings/DispositionsSection";
import StatusesSection from "./settings/StatusesSection";
import useCampaignStatuses from "@/lib/useCampaignStatuses";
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
  { id: "status", label: "Lead Status" },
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

function mergePreserveExisting(existing = [], incoming = [], projectId = "") {
  const map = new Map();
  (Array.isArray(existing) ? existing : []).forEach((item, idx) => {
    if (!item) return;
    const key =
      item.id !== undefined && item.id !== null && String(item.id).trim() !== ""
        ? `id:${String(item.id)}`
        : `idx:${String(item.name || item.label || item.field_key || item.key || idx)}`;
    map.set(key, item);
  });

  (Array.isArray(incoming) ? incoming : []).forEach((item, idx) => {
    if (!item) return;
    if (projectId) {
      const pid =
        item.project_id || item.campaign_id || item.projectId || item.campaignId || "";
      if (pid && String(pid) !== String(projectId)) return;
    }
    const idKey =
      item.id !== undefined && item.id !== null && String(item.id).trim() !== ""
        ? `id:${String(item.id)}`
        : null;
    const nameKey = `name:${String(
      item.name || item.label || item.field_key || item.key || ""
    )
      .trim()
      .toLowerCase()}::${String(item.subject || "").trim().toLowerCase()}`;

    if (idKey && map.has(idKey)) {
      map.set(idKey, { ...map.get(idKey), ...item });
      return;
    }

    let matchedExistingKey = null;
    if (nameKey !== "name::") {
      for (const [k, existingItem] of map.entries()) {
        const existingNameKey = `name:${String(
          existingItem?.name ||
            existingItem?.label ||
            existingItem?.field_key ||
            existingItem?.key ||
            ""
        )
          .trim()
          .toLowerCase()}::${String(existingItem?.subject || "").trim().toLowerCase()}`;
        if (existingNameKey === nameKey) {
          matchedExistingKey = k;
          break;
        }
      }
    }

    if (matchedExistingKey) {
      const prevItem = map.get(matchedExistingKey);
      const merged = { ...prevItem, ...item };
      if (prevItem?.id && !item?.id) merged.id = prevItem.id;
      map.delete(matchedExistingKey);
      map.set(idKey || matchedExistingKey, merged);
    } else {
      map.set(idKey || `${nameKey}::${idx}`, item);
    }
  });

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
  const {
    statuses: campaignStatuses,
    usingDefaults: statusesUsingDefaults,
    tableMissing: statusesTableMissing,
    reload: reloadStatuses,
  } = useCampaignStatuses(session?.access_token || "", campaignId);
  const effectiveTenantId = String(
    selectedTenantScope ||
      currentCampaign?.tenant_id ||
      profile?.tenant_id ||
      ""
  ).trim();

  const latestPropsRef = useRef({
    session,
    profile,
    selectedTenantScope,
    currentCampaign,
    effectiveTenantId,
    onUpdateCampaignConfig,
    onSmsTemplatesChange,
    onEmailTemplatesChange,
  });
  latestPropsRef.current = {
    session,
    profile,
    selectedTenantScope,
    currentCampaign,
    effectiveTenantId,
    onUpdateCampaignConfig,
    onSmsTemplatesChange,
    onEmailTemplatesChange,
  };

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

  const [fetchedDispositions, setFetchedDispositions] = useState([]);
  const [fetchedCallFields, setFetchedCallFields] = useState([]);
  const [fetchedForms, setFetchedForms] = useState([]);
  const [loadingCampaignData, setLoadingCampaignData] = useState(false);

  const [localSmsTemplates, setLocalSmsTemplates] = useState(() =>
    Array.isArray(smsTemplates) ? smsTemplates : []
  );
  const [localEmailTemplates, setLocalEmailTemplates] = useState(() =>
    Array.isArray(emailTemplates) ? emailTemplates : []
  );

  const loadedForCampaignRef = useRef("");

  useEffect(() => {
    setFetchedDispositions([]);
    setFetchedCallFields([]);
    setFetchedForms([]);
    setLocalSmsTemplates(Array.isArray(smsTemplates) ? smsTemplates : []);
    setLocalEmailTemplates(Array.isArray(emailTemplates) ? emailTemplates : []);
    loadedForCampaignRef.current = "";
  }, [campaignId]);

  useEffect(() => {
    if (Array.isArray(smsTemplates) && smsTemplates.length > 0) {
      setLocalSmsTemplates((prev) =>
        mergePreserveExisting(prev, smsTemplates, campaignId)
      );
    }
  }, [smsTemplates, campaignId]);

  useEffect(() => {
    if (Array.isArray(emailTemplates) && emailTemplates.length > 0) {
      setLocalEmailTemplates((prev) =>
        mergePreserveExisting(prev, emailTemplates, campaignId)
      );
    }
  }, [emailTemplates, campaignId]);

  const syncAllCampaignConfigFromApi = useCallback(
    async ({ force = false } = {}) => {
      if (!campaignId) return;
      const snap = latestPropsRef.current;
      setLoadingCampaignData(true);
      try {
        const params = new URLSearchParams({
          project_id: campaignId,
          campaign_id: campaignId,
        });
        if (snap.effectiveTenantId) {
          params.set("tenant_id", snap.effectiveTenantId);
        }

        const headers = buildTemplateAuthHeaders({
          session: snap.session,
          profile: snap.profile,
          selectedTenantScope: snap.selectedTenantScope,
          campaign: snap.currentCampaign,
        });

        const [cfgRes, smsRes, emailRes] = await Promise.all([
          safeJsonFetch(`/api/call-config?${params.toString()}`, {
            method: "GET",
            headers,
            cache: "no-store",
          }),
          safeJsonFetch(`/api/sms-templates?${params.toString()}`, {
            method: "GET",
            headers,
            cache: "no-store",
          }),
          safeJsonFetch(`/api/email-templates?${params.toString()}`, {
            method: "GET",
            headers,
            cache: "no-store",
          }),
        ]);

        if (cfgRes?.ok && cfgRes.data) {
          const nextDisps = Array.isArray(cfgRes.data.dispositions)
            ? cfgRes.data.dispositions
            : [];
          const nextFields = Array.isArray(cfgRes.data.call_fields)
            ? cfgRes.data.call_fields
            : Array.isArray(cfgRes.data.fields)
            ? cfgRes.data.fields
            : [];
          const nextForms = Array.isArray(cfgRes.data.forms)
            ? cfgRes.data.forms
            : [];

          if (nextDisps.length > 0 || force) {
            setFetchedDispositions((prev) =>
              mergePreserveExisting(prev, nextDisps, campaignId)
            );
          }
          if (nextFields.length > 0 || force) {
            setFetchedCallFields((prev) =>
              mergePreserveExisting(prev, nextFields, campaignId)
            );
          }
          if (nextForms.length > 0 || force) {
            setFetchedForms((prev) =>
              mergePreserveExisting(prev, nextForms, campaignId)
            );
          }

          if (
            nextDisps.length > 0 ||
            nextFields.length > 0 ||
            nextForms.length > 0
          ) {
            snap.onUpdateCampaignConfig?.((cur) => ({
              ...cur,
              ...(nextDisps.length > 0
                ? {
                    dispositions: mergePreserveExisting(
                      cur?.dispositions || [],
                      nextDisps,
                      campaignId
                    ),
                  }
                : {}),
              ...(nextFields.length > 0
                ? {
                    fields: mergePreserveExisting(
                      cur?.fields || cur?.call_fields || [],
                      nextFields,
                      campaignId
                    ),
                    call_fields: mergePreserveExisting(
                      cur?.call_fields || cur?.fields || [],
                      nextFields,
                      campaignId
                    ),
                  }
                : {}),
              ...(nextForms.length > 0
                ? {
                    forms: mergePreserveExisting(
                      cur?.forms || [],
                      nextForms,
                      campaignId
                    ),
                  }
                : {}),
            }));
          }

          if (Array.isArray(cfgRes.data.whatsapp_templates)) {
            setWhatsappCount(cfgRes.data.whatsapp_templates.length);
          }
        }

        if (smsRes?.ok && smsRes.data) {
          const smsList = Array.isArray(smsRes.data.sms_templates)
            ? smsRes.data.sms_templates
            : Array.isArray(smsRes.data.templates)
            ? smsRes.data.templates
            : Array.isArray(smsRes.data.data)
            ? smsRes.data.data
            : [];
          if (smsList.length > 0 || force) {
            setLocalSmsTemplates((prev) => {
              const merged = mergePreserveExisting(prev, smsList, campaignId);
              snap.onSmsTemplatesChange?.(merged);
              return merged;
            });
          }
        }

        if (emailRes?.ok && emailRes.data) {
          const emailList = Array.isArray(emailRes.data.email_templates)
            ? emailRes.data.email_templates
            : Array.isArray(emailRes.data.templates)
            ? emailRes.data.templates
            : Array.isArray(emailRes.data.data)
            ? emailRes.data.data
            : [];
          if (emailList.length > 0 || force) {
            setLocalEmailTemplates((prev) => {
              const merged = mergePreserveExisting(prev, emailList, campaignId);
              snap.onEmailTemplatesChange?.(merged);
              return merged;
            });
          }
        }
      } finally {
        setLoadingCampaignData(false);
      }
    },
    [campaignId]
  );

  useEffect(() => {
    if (!campaignId) return;
    if (loadedForCampaignRef.current === campaignId) return;
    loadedForCampaignRef.current = campaignId;
    syncAllCampaignConfigFromApi();
  }, [campaignId, syncAllCampaignConfigFromApi]);

  const resolvedDispositions = useMemo(
    () =>
      mergePreserveExisting(
        Array.isArray(dispositions) ? dispositions : [],
        fetchedDispositions,
        campaignId
      ),
    [dispositions, fetchedDispositions, campaignId]
  );

  const resolvedCallFields = useMemo(
    () =>
      mergePreserveExisting(
        Array.isArray(incomingFields) ? incomingFields : [],
        fetchedCallFields,
        campaignId
      ),
    [incomingFields, fetchedCallFields, campaignId]
  );

  const resolvedForms = useMemo(
    () =>
      mergePreserveExisting(
        Array.isArray(forms) ? forms : [],
        fetchedForms,
        campaignId
      ),
    [forms, fetchedForms, campaignId]
  );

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
    () =>
      buildTemplateVariables({
        callFields: resolvedCallFields,
        forms: resolvedForms,
      }),
    [resolvedCallFields, resolvedForms]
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
    status: campaignStatuses.length,
    disposition: resolvedDispositions.length,
    fields: resolvedCallFields.length,
    forms: resolvedForms.length,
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
              onClick={() => setActiveSection(sec.id)}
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
        {loadingCampaignData && (
          <span style={{ fontSize: 11.5, color: "#64748b", paddingLeft: 4 }}>
            Syncing campaign data...
          </span>
        )}
      </div>

      {(activeSection === "all" || activeSection === "status") && campaignId && (
        <StatusesSection
          key={`status-${campaignId}`}
          session={session}
          campaign={currentCampaign}
          effectiveCanManage={effectiveCanManage}
          statuses={campaignStatuses}
          usingDefaults={statusesUsingDefaults}
          tableMissing={statusesTableMissing}
          onReload={reloadStatuses}
          onNotify={onNotify}
        />
      )}

      {(activeSection === "all" || activeSection === "disposition") &&
        campaignId && (
          <DispositionsSection
            key={`disp-${campaignId}`}
            session={session}
            profile={profile}
            selectedTenantScope={selectedTenantScope}
            campaign={currentCampaign}
            effectiveCanManage={effectiveCanManage}
            dispositions={resolvedDispositions}
            statuses={campaignStatuses}
            onDispositionsChange={(nextList) => {
              setFetchedDispositions(nextList);
              onUpdateCampaignConfig?.((cur) => ({
                ...cur,
                dispositions: nextList,
              }));
            }}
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
          dispositions={resolvedDispositions}
          forms={resolvedForms}
          onFormsChange={(nextList) => {
            setFetchedForms(nextList);
            onUpdateCampaignConfig?.((cur) => ({ ...cur, forms: nextList }));
          }}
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
