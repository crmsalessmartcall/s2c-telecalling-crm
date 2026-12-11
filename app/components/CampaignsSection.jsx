"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { normalizeChannelTemplateRow } from "@/lib/commChannelHelper";
import CampaignSettingsTab from "@/app/components/campaign/CampaignSettingsTab";
import CampaignMembersTab from "@/app/components/campaign/CampaignMembersTab";
import CampaignProspectsTab from "@/app/components/campaign/CampaignProspectsTab";
import CampaignPendingCallsTab from "@/app/components/campaign/CampaignPendingCallsTab";
import ProspectBrowseSection from "@/app/components/prospects/ProspectBrowseSection";

const ARCHIVED_STATUSES = ["inactive", "archived", "closed", "completed", "disabled"];
const DELETE_PROJECT_ROLES = new Set(["super_admin", "tenant_admin"]);
const PAGE_SIZE = 5;

function getAuthToken(session) {
  if (session?.access_token) return session.access_token;
  if (typeof window === "undefined") return "";
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.includes("auth-token")) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed?.access_token) return parsed.access_token;
      if (parsed?.currentSession?.access_token) return parsed.currentSession.access_token;
    }
  } catch {
    // ignore storage parse errors
  }
  return "";
}

function isArchivedStatus(status) {
  return ARCHIVED_STATUSES.includes(String(status || "active").trim().toLowerCase());
}

function hasFutureFollowUp(lead, nowMs = Date.now()) {
  if (!lead?.follow_up_at) return false;
  const ms = new Date(lead.follow_up_at).getTime();
  return !Number.isNaN(ms) && ms > nowMs;
}

function isLeadCompletedOrClosed(lead, nowMs = Date.now()) {
  if (hasFutureFollowUp(lead, nowMs)) return false;
  if (lead?.is_closed === true) return true;
  const st = String(lead?.status || "").toLowerCase();
  if (["closed", "converted", "completed", "won", "lost"].includes(st)) {
    return true;
  }
  const disp = String(lead?.disposition || "").trim().toLowerCase();
  if (disp === "close" || disp === "closed") {
    return true;
  }
  return false;
}

function isFollowUpCandidate(lead) {
  const st = String(lead?.status || "").toLowerCase();
  const disp = String(lead?.disposition || "").toLowerCase();
  return Boolean(lead?.follow_up_at) || st === "follow_up" || disp.includes("call back");
}

function isFreshCandidate(lead) {
  if (isFollowUpCandidate(lead)) return false;
  const st = String(lead?.status || "new").toLowerCase();
  return !lead?.last_called_at && !lead?.disposition && st === "new";
}

function isPendingCallQueueItem(lead) {
  if (isLeadCompletedOrClosed(lead)) return false;
  return isFollowUpCandidate(lead) || isFreshCandidate(lead);
}

function getSortTimestamp(item) {
  const raw = item?.updated_at || item?.created_at || 0;
  const ms = new Date(raw).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function getMemberCampaignId(member) {
  return member?.project_id || member?.campaign_id || "";
}

function getItemProjectId(item) {
  return item?.project_id || item?.campaign_id || item?.projectId || "";
}

function mergeByIdPreservingExisting(existingArr = [], incomingArr = [], projectId = "") {
  const map = new Map();
  for (const item of Array.isArray(existingArr) ? existingArr : []) {
    if (!item) continue;
    const key = String(item.id || item.name || item.key || map.size);
    map.set(key, item);
  }
  for (const item of Array.isArray(incomingArr) ? incomingArr : []) {
    if (!item) continue;
    const itemProj = getItemProjectId(item);
    if (projectId && itemProj && String(itemProj) !== String(projectId)) {
      continue;
    }
    const key = String(item.id || item.name || item.key || map.size);
    const prev = map.get(key) || {};
    map.set(key, { ...prev, ...item });
  }
  return Array.from(map.values());
}

export default function CampaignsSection({
  session,
  profile,
  tenants = [],
  teamUsers = [],
  eligibleAssignees = [],
  campaignMembers = [],
  canDeleteProject: canDeleteProjectProp,
  selectedTenantScope,
  onChangeTenantScope,
  activeProjects = [],
  allProjects = [],
  selectedProjectId,
  onSelectProject,
  projectsCountAll = 0,
  callFields = [],
  dispositions = [],
  forms = [],
  whatsappTemplates = [],
  smsTemplates = [],
  emailTemplates = [],
  leads = [],
  callLogs = [],
  initialCallLead = null,
  onClearInitialCallLead,
  onReloadAll,
  onNotify,
  onDialLead,
  onPatchProject,
  onDeleteProjectLocal,
  onPatchLeads: onPatchLeadsProp,
  onDeleteLeads: onDeleteLeadsProp,
  downloadLeadCsvSample,
  buildIngestCurlSample,
}) {
  const normalizedRole = String(profile?.role || "").trim().toLowerCase();
  const isAgent = normalizedRole === "agent";
  const isProvisioning = normalizedRole === "provisioning";
  const canSelectTenant =
    normalizedRole === "super_admin" ||
    isProvisioning ||
    Boolean(profile?.permissions?.manage_tenants);

  const canManageCampaign = [
    "super_admin",
    "admin",
    "manager",
    "tenant_admin",
    "supervisor",
    "team_leader",
    "team_lead",
  ].includes(normalizedRole);

  const canDeleteProject =
    typeof canDeleteProjectProp === "boolean"
      ? canDeleteProjectProp
      : DELETE_PROJECT_ROLES.has(normalizedRole);

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [isWorkspaceOpen, setIsWorkspaceOpen] = useState(false);
  const [activeCampaignTab, setActiveCampaignTab] = useState(
    isAgent ? "pending_calls" : "setting"
  );
  const [prospectsSubView, setProspectsSubView] = useState("browse");

  const [listTab, setListTab] = useState("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const [projectForm, setProjectForm] = useState({ name: "", description: "" });
  const [creatingCampaign, setCreatingCampaign] = useState(false);
  const [busyProjectId, setBusyProjectId] = useState(null);

  const [localStatusById, setLocalStatusById] = useState({});
  const [localCampaignPatches, setLocalCampaignPatches] = useState({});
  const [localDeletedIds, setLocalDeletedIds] = useState([]);
  const [localClonedCampaigns, setLocalClonedCampaigns] = useState([]);
  const [localMemberMap, setLocalMemberMap] = useState({});
  const [campaignConfigsById, setCampaignConfigsById] = useState({});
  const [localWhatsappTemplates, setLocalWhatsappTemplates] = useState(
    Array.isArray(whatsappTemplates) ? whatsappTemplates : []
  );
  const [localSmsTemplates, setLocalSmsTemplates] = useState(
    Array.isArray(smsTemplates) ? smsTemplates : []
  );
  const [localEmailTemplates, setLocalEmailTemplates] = useState(
    Array.isArray(emailTemplates) ? emailTemplates : []
  );
  const [localLeadPatches, setLocalLeadPatches] = useState({});
  const [localDeletedLeadIds, setLocalDeletedLeadIds] = useState([]);

  useEffect(() => {
    setLocalWhatsappTemplates((prev) =>
      mergeByIdPreservingExisting(prev, whatsappTemplates)
    );
  }, [whatsappTemplates]);

  useEffect(() => {
    setLocalSmsTemplates((prev) =>
      mergeByIdPreservingExisting(prev, smsTemplates)
    );
  }, [smsTemplates]);

  useEffect(() => {
    setLocalEmailTemplates((prev) =>
      mergeByIdPreservingExisting(prev, emailTemplates)
    );
  }, [emailTemplates]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (isAgent) {
      setActiveCampaignTab((prev) =>
        ["prospects", "pending_calls"].includes(prev) ? prev : "pending_calls"
      );
    } else if (isProvisioning) {
      setActiveCampaignTab("setting");
    } else if (["sms", "email"].includes(activeCampaignTab)) {
      setActiveCampaignTab("setting");
    }
  }, [isAgent, isProvisioning, activeCampaignTab]);

  useEffect(() => {
    if (!initialCallLead?.id || isProvisioning) return;
    const leadProjId = initialCallLead.project_id || initialCallLead.campaign_id;
    if (leadProjId && String(leadProjId) !== String(selectedProjectId)) {
      onSelectProject?.(leadProjId);
    }
    setProspectsSubView("browse");
    setActiveCampaignTab("prospects");
    setIsWorkspaceOpen(true);
  }, [initialCallLead, selectedProjectId, onSelectProject, isProvisioning]);

  useEffect(() => {
    setCurrentPage(1);
  }, [listTab, searchQuery, selectedTenantScope]);

  const updateLocalMemberState = useCallback((projectId, userId, isMember) => {
    if (!projectId || !userId) return;
    setLocalMemberMap((prev) => ({
      ...prev,
      [projectId]: {
        ...(prev[projectId] || {}),
        [userId]: isMember,
      },
    }));
  }, []);

  const fetchCampaignExistingData = useCallback(
    async (projectId) => {
      if (!projectId) return;
      const token = getAuthToken(session);
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const qs = `project_id=${encodeURIComponent(projectId)}&campaign_id=${encodeURIComponent(projectId)}`;

      try {
        const [cfgRes, waRes, smsRes, emailRes] = await Promise.all([
          safeJsonFetch(`/api/call-config?${qs}`, { headers }),
          safeJsonFetch(`/api/whatsapp-templates?${qs}`, { headers }),
          safeJsonFetch(`/api/sms-templates?${qs}`, { headers }),
          safeJsonFetch(`/api/email-templates?${qs}`, { headers }),
        ]);

        const cfgData = cfgRes?.ok ? cfgRes.data || {} : {};
        const fetchedFields = Array.isArray(cfgData.call_fields)
          ? cfgData.call_fields
          : Array.isArray(cfgData.fields)
          ? cfgData.fields
          : [];
        const fetchedDisps = Array.isArray(cfgData.dispositions)
          ? cfgData.dispositions
          : [];
        const fetchedForms = Array.isArray(cfgData.forms) ? cfgData.forms : [];

        setCampaignConfigsById((prev) => {
          const existing = prev[projectId] || {
            fields: (callFields || []).filter(
              (f) => !getItemProjectId(f) || String(getItemProjectId(f)) === String(projectId)
            ),
            dispositions: (dispositions || []).filter(
              (d) => !getItemProjectId(d) || String(getItemProjectId(d)) === String(projectId)
            ),
            forms: (forms || []).filter(
              (fm) => !getItemProjectId(fm) || String(getItemProjectId(fm)) === String(projectId)
            ),
          };
          return {
            ...prev,
            [projectId]: {
              fields: mergeByIdPreservingExisting(existing.fields, fetchedFields, projectId),
              dispositions: mergeByIdPreservingExisting(
                existing.dispositions,
                fetchedDisps,
                projectId
              ),
              forms: mergeByIdPreservingExisting(existing.forms, fetchedForms, projectId),
            },
          };
        });

        const rawWa = [
          ...(Array.isArray(cfgData.whatsapp_templates) ? cfgData.whatsapp_templates : []),
          ...(waRes?.ok && Array.isArray(waRes.data?.whatsapp_templates)
            ? waRes.data.whatsapp_templates
            : waRes?.ok && Array.isArray(waRes.data?.templates)
            ? waRes.data.templates
            : []),
        ].map((r) => normalizeChannelTemplateRow(r, "whatsapp"));

        const rawSms = [
          ...(Array.isArray(cfgData.sms_templates) ? cfgData.sms_templates : []),
          ...(smsRes?.ok && Array.isArray(smsRes.data?.sms_templates)
            ? smsRes.data.sms_templates
            : smsRes?.ok && Array.isArray(smsRes.data?.templates)
            ? smsRes.data.templates
            : []),
        ].map((r) => normalizeChannelTemplateRow(r, "sms"));

        const rawEmail = [
          ...(Array.isArray(cfgData.email_templates) ? cfgData.email_templates : []),
          ...(emailRes?.ok && Array.isArray(emailRes.data?.email_templates)
            ? emailRes.data.email_templates
            : emailRes?.ok && Array.isArray(emailRes.data?.templates)
            ? emailRes.data.templates
            : []),
        ].map((r) => normalizeChannelTemplateRow(r, "email"));

        if (rawWa.length > 0) {
          setLocalWhatsappTemplates((prev) =>
            mergeByIdPreservingExisting(prev, rawWa, projectId)
          );
        }
        if (rawSms.length > 0) {
          setLocalSmsTemplates((prev) =>
            mergeByIdPreservingExisting(prev, rawSms, projectId)
          );
        }
        if (rawEmail.length > 0) {
          setLocalEmailTemplates((prev) =>
            mergeByIdPreservingExisting(prev, rawEmail, projectId)
          );
        }
      } catch {
        // Keep any existing loaded items intact if background refresh fails
      }
    },
    [session, callFields, dispositions, forms]
  );

  useEffect(() => {
    if (isWorkspaceOpen && selectedProjectId) {
      fetchCampaignExistingData(selectedProjectId);
    }
  }, [isWorkspaceOpen, selectedProjectId, fetchCampaignExistingData]);

  useEffect(() => {
    const serverById = new Map();
    for (const p of allProjects || []) {
      if (p?.id) serverById.set(String(p.id), p);
    }
    for (const p of activeProjects || []) {
      if (p?.id) {
        serverById.set(String(p.id), { ...(serverById.get(String(p.id)) || {}), ...p });
      }
    }

    setLocalCampaignPatches((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [pid, patch] of Object.entries(next)) {
        const srv = serverById.get(String(pid));
        if (!srv) continue;
        if (
          patch.hide_phone_numbers !== undefined &&
          Boolean(srv.hide_phone_numbers) === Boolean(patch.hide_phone_numbers)
        ) {
          const { hide_phone_numbers: _drop, ...rest } = next[pid];
          next[pid] = rest;
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    setLocalStatusById((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [pid, st] of Object.entries(next)) {
        const srv = serverById.get(String(pid));
        if (srv?.status && String(srv.status).toLowerCase() === String(st).toLowerCase()) {
          delete next[pid];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [allProjects, activeProjects]);

  const effectiveAllLeads = useMemo(() => {
    if (isProvisioning) return [];
    const deletedSet = new Set(localDeletedLeadIds);
    return (leads || [])
      .filter((l) => l && !l.is_deleted && !deletedSet.has(l.id))
      .map((l) => ({
        ...l,
        ...(localLeadPatches[l.id] || {}),
      }));
  }, [isProvisioning, leads, localLeadPatches, localDeletedLeadIds]);

  const pendingCountByProjectId = useMemo(() => {
    if (isProvisioning) return {};
    const counts = {};
    for (const lead of effectiveAllLeads) {
      const pidRaw = lead?.project_id || lead?.campaign_id;
      if (!pidRaw) continue;
      if (!isPendingCallQueueItem(lead) || hasFutureFollowUp(lead, nowTick)) continue;
      if (isAgent && profile?.id && lead.assigned_to && lead.assigned_to !== profile.id) {
        continue;
      }
      const pid = String(pidRaw);
      counts[pid] = (counts[pid] || 0) + 1;
    }
    return counts;
  }, [isProvisioning, effectiveAllLeads, nowTick, isAgent, profile?.id]);

  const agentAllowedCampaignIds = useMemo(() => {
    if (!isAgent || !profile?.id) return null;
    const ids = new Set();
    for (const m of campaignMembers || []) {
      const cid = getMemberCampaignId(m);
      if (m.user_id === profile.id && cid) {
        ids.add(String(cid));
      }
    }
    for (const [cid, overrides] of Object.entries(localMemberMap)) {
      if (overrides?.[profile.id] === true) ids.add(String(cid));
      if (overrides?.[profile.id] === false) ids.delete(String(cid));
    }
    for (const l of effectiveAllLeads) {
      const pid = l.project_id || l.campaign_id;
      if (l.assigned_to === profile.id && pid) {
        ids.add(String(pid));
      }
    }
    return ids;
  }, [isAgent, profile?.id, campaignMembers, localMemberMap, effectiveAllLeads]);

  const combinedProjects = useMemo(() => {
    const deletedSet = new Set(localDeletedIds);
    const map = new Map();

    for (const p of allProjects || []) {
      if (!p?.id || deletedSet.has(p.id)) continue;
      map.set(p.id, { ...p });
    }
    for (const p of activeProjects || []) {
      if (!p?.id || deletedSet.has(p.id)) continue;
      map.set(p.id, { ...(map.get(p.id) || {}), ...p });
    }
    for (const clone of localClonedCampaigns || []) {
      if (!clone?.id || deletedSet.has(clone.id)) continue;
      map.set(clone.id, { ...(map.get(clone.id) || {}), ...clone });
    }

    let list = Array.from(map.values()).map((p) => {
      const patch = localCampaignPatches[p.id] || {};
      const status =
        localStatusById[p.id] !== undefined
          ? localStatusById[p.id]
          : patch.status !== undefined
          ? patch.status
          : p.status || "active";
      const hidePhone =
        patch.hide_phone_numbers !== undefined
          ? Boolean(patch.hide_phone_numbers)
          : Boolean(p.hide_phone_numbers);

      return {
        ...p,
        ...patch,
        status,
        hide_phone_numbers: hidePhone,
      };
    });

    if (isAgent && agentAllowedCampaignIds) {
      list = list.filter((p) => agentAllowedCampaignIds.has(String(p.id)));
    }

    return list;
  }, [
    allProjects,
    activeProjects,
    localClonedCampaigns,
    localCampaignPatches,
    localStatusById,
    localDeletedIds,
    isAgent,
    agentAllowedCampaignIds,
  ]);

  const activeList = useMemo(
    () =>
      combinedProjects
        .filter((p) => !isArchivedStatus(p.status))
        .sort((a, b) => getSortTimestamp(b) - getSortTimestamp(a)),
    [combinedProjects]
  );

  const archivedList = useMemo(
    () =>
      combinedProjects
        .filter((p) => isArchivedStatus(p.status))
        .sort((a, b) => getSortTimestamp(b) - getSortTimestamp(a)),
    [combinedProjects]
  );

  const visiblePool = useMemo(() => {
    const source = listTab === "archived" ? archivedList : activeList;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (p) =>
        String(p.name || "").toLowerCase().includes(q) ||
        String(p.description || "").toLowerCase().includes(q)
    );
  }, [listTab, activeList, archivedList, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(visiblePool.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedCampaigns = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return visiblePool.slice(start, start + PAGE_SIZE);
  }, [visiblePool, safePage]);

  const activeCampaign = useMemo(
    () => combinedProjects.find((p) => p.id === selectedProjectId) || null,
    [combinedProjects, selectedProjectId]
  );

  const effectiveCampaignConfig = useMemo(() => {
    if (!selectedProjectId) {
      return {
        fields: callFields || [],
        dispositions: dispositions || [],
        forms: forms || [],
      };
    }
    const stored = campaignConfigsById[selectedProjectId];
    const baseFields =
      stored?.fields !== undefined
        ? stored.fields
        : (callFields || []).filter(
            (f) => !getItemProjectId(f) || String(getItemProjectId(f)) === String(selectedProjectId)
          );
    const baseDisps =
      stored?.dispositions !== undefined
        ? stored.dispositions
        : (dispositions || []).filter(
            (d) => !getItemProjectId(d) || String(getItemProjectId(d)) === String(selectedProjectId)
          );
    const baseForms =
      stored?.forms !== undefined
        ? stored.forms
        : (forms || []).filter(
            (fm) => !getItemProjectId(fm) || String(getItemProjectId(fm)) === String(selectedProjectId)
          );

    return {
      fields: baseFields,
      dispositions: baseDisps,
      forms: baseForms,
    };
  }, [selectedProjectId, callFields, dispositions, forms, campaignConfigsById]);

  const campaignLeads = useMemo(() => {
    if (isProvisioning || !selectedProjectId) return [];
    return effectiveAllLeads.filter(
      (l) => String(l.project_id || l.campaign_id || "") === String(selectedProjectId)
    );
  }, [isProvisioning, effectiveAllLeads, selectedProjectId]);

  const agentAllocatedLeads = useMemo(() => {
    if (!isAgent || !profile?.id) return campaignLeads;
    return campaignLeads.filter((l) => l.assigned_to === profile.id);
  }, [campaignLeads, isAgent, profile?.id]);

  const pendingCallLeads = useMemo(() => {
    if (isProvisioning) return [];
    const openCandidates = campaignLeads.filter(
      (l) => isPendingCallQueueItem(l) && !hasFutureFollowUp(l, nowTick)
    );
    if (!isAgent || !profile?.id) return openCandidates;
    return openCandidates.filter(
      (l) => !l.assigned_to || String(l.assigned_to) === String(profile.id)
    );
  }, [isProvisioning, campaignLeads, isAgent, profile?.id, nowTick]);

  const unassignedOpenLeads = useMemo(() => {
    if (isProvisioning) return [];
    return campaignLeads.filter(
      (l) => isPendingCallQueueItem(l) && !hasFutureFollowUp(l, nowTick) && !l.assigned_to
    );
  }, [isProvisioning, campaignLeads, nowTick]);

  const assignedMemberIds = useMemo(() => {
    const set = new Set(
      (campaignMembers || [])
        .filter((m) => String(getMemberCampaignId(m)) === String(selectedProjectId))
        .map((m) => m.user_id)
        .filter(Boolean)
    );

    if (
      activeCampaign?.created_by &&
      String(activeCampaign.created_by) === String(profile?.id)
    ) {
      set.add(profile.id);
    }

    const overrides = localMemberMap[selectedProjectId] || {};
    for (const [uid, isMember] of Object.entries(overrides)) {
      if (isMember) set.add(uid);
      else set.delete(uid);
    }
    return set;
  }, [campaignMembers, selectedProjectId, localMemberMap, activeCampaign?.created_by, profile?.id]);

  const campaignMemberUsers = useMemo(() => {
    const list = (teamUsers || []).filter((u) => assignedMemberIds.has(u.id));
    if (
      profile?.id &&
      assignedMemberIds.has(profile.id) &&
      !list.some((u) => String(u.id) === String(profile.id))
    ) {
      return [profile, ...list];
    }
    return list;
  }, [teamUsers, assignedMemberIds, profile]);

  const effectiveAssigneesPool = useMemo(() => {
    if (Array.isArray(eligibleAssignees) && eligibleAssignees.length > 0) {
      return eligibleAssignees;
    }
    return teamUsers || [];
  }, [eligibleAssignees, teamUsers]);

  function openCampaign(projectId) {
    onSelectProject?.(projectId);
    setIsWorkspaceOpen(true);
    setActiveCampaignTab(isAgent ? "pending_calls" : "setting");
    if (projectId) {
      fetchCampaignExistingData(projectId);
    }
  }

  function backToCampaignList() {
    onClearInitialCallLead?.();
    setIsWorkspaceOpen(false);
  }

  function patchCampaignLocal(projectId, patch) {
    if (!projectId) return;
    setLocalCampaignPatches((prev) => ({
      ...prev,
      [projectId]: {
        ...(prev[projectId] || {}),
        ...patch,
        updated_at: new Date().toISOString(),
      },
    }));
    onPatchProject?.(projectId, patch);
  }

  function updateCampaignConfigState(projectId, updater) {
    if (!projectId) return;
    setCampaignConfigsById((prev) => {
      const current = prev[projectId] || {
        fields: (callFields || []).filter(
          (f) => !getItemProjectId(f) || String(getItemProjectId(f)) === String(projectId)
        ),
        dispositions: (dispositions || []).filter(
          (d) => !getItemProjectId(d) || String(getItemProjectId(d)) === String(projectId)
        ),
        forms: (forms || []).filter(
          (fm) => !getItemProjectId(fm) || String(getItemProjectId(fm)) === String(projectId)
        ),
      };
      const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
      return { ...prev, [projectId]: next };
    });
  }

  function patchLeadsLocal(leadIds, patch) {
    if (isProvisioning) return;
    const ids = Array.isArray(leadIds) ? leadIds : [leadIds];
    setLocalLeadPatches((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        if (!id) continue;
        next[id] = { ...(next[id] || {}), ...patch };
      }
      return next;
    });
    onPatchLeadsProp?.(ids, patch);
  }

  function deleteLeadsLocal(leadIds) {
    if (isProvisioning) return;
    const ids = Array.isArray(leadIds) ? leadIds : [leadIds];
    setLocalDeletedLeadIds((prev) => Array.from(new Set([...prev, ...ids])));
    onDeleteLeadsProp?.(ids);
  }

  async function allocateLeadToCurrentUser(lead, { silentReload = false } = {}) {
    if (!lead?.id || !profile?.id || isProvisioning) return lead;
    if (lead.assigned_to && String(lead.assigned_to) === String(profile.id)) {
      return lead;
    }

    const assignedLead = { ...lead, assigned_to: profile.id };
    patchLeadsLocal([lead.id], { assigned_to: profile.id });

    const token = getAuthToken(session);
    if (token) {
      await safeJsonFetch("/api/leads", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: lead.id,
          lead_ids: [lead.id],
          assigned_to: profile.id,
          ...(profile?.role === "super_admin" && selectedTenantScope
            ? { tenant_id: selectedTenantScope }
            : {}),
        }),
      });
    }

    onNotify?.(
      `Lead "${lead.name || lead.phone}" allocated to you (${profile.full_name || profile.email}).`
    );
    if (!silentReload) {
      await onReloadAll?.();
    }
    return assignedLead;
  }

  async function allocateNextUnassignedLeadToCurrentUser() {
    if (!profile?.id || isProvisioning) return null;
    const nextUnassigned = unassignedOpenLeads[0];
    if (!nextUnassigned) return null;
    return allocateLeadToCurrentUser(nextUnassigned);
  }

  async function handleDialWithAutoAssign(lead) {
    if (!lead || isProvisioning) return;
    let targetLead = lead;

    if (isAgent && profile?.id && !lead.assigned_to) {
      targetLead = await allocateLeadToCurrentUser(lead, { silentReload: true });
      onReloadAll?.();
    }

    onDialLead?.(targetLead);
  }

  async function handleCreateCampaign(e) {
    e.preventDefault();
    if (!canManageCampaign) {
      onNotify?.("You are not allowed to create campaigns.");
      return;
    }
    const trimmedName = projectForm.name.trim();
    if (!trimmedName) return;

    const token = getAuthToken(session);
    setCreatingCampaign(true);
    try {
      const payload = {
        name: trimmedName,
        description: projectForm.description.trim(),
        status: "active",
        tenant_id: canSelectTenant ? selectedTenantScope || undefined : undefined,
      };
      const res = await safeJsonFetch("/api/projects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok || !res.data?.project) {
        onNotify?.(res.data?.error || "Failed to create campaign.");
        return;
      }

      const createdObj = {
        ...res.data.project,
        status: String(res.data.project.status || "active").toLowerCase(),
        hide_phone_numbers: Boolean(res.data.project.hide_phone_numbers),
      };

      if (profile?.id && createdObj.id) {
        updateLocalMemberState(createdObj.id, profile.id, true);
      }

      setProjectForm({ name: "", description: "" });
      setListTab("active");
      setCurrentPage(1);
      onNotify?.(`Created campaign "${createdObj.name}".`);
      if (createdObj.id) {
        await fetchCampaignExistingData(createdObj.id);
      }
      await onReloadAll?.();
    } finally {
      setCreatingCampaign(false);
    }
  }

  async function handleSetCampaignStatus(project, nextStatus) {
    if (!project?.id) return false;
    setBusyProjectId(project.id);
    try {
      const token = getAuthToken(session);
      let serverStatus = nextStatus;

      if (token) {
        const res = await safeJsonFetch("/api/projects", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            id: project.id,
            project_id: project.id,
            status: nextStatus,
            tenant_id: canSelectTenant ? selectedTenantScope || undefined : undefined,
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to update campaign status.");
          return false;
        }
        if (res.data?.project?.status) {
          serverStatus = String(res.data.project.status).toLowerCase();
        }
      }

      setLocalStatusById((prev) => ({ ...prev, [project.id]: serverStatus }));
      patchCampaignLocal(project.id, { status: serverStatus });

      if (isArchivedStatus(serverStatus)) {
        setListTab("archived");
        if (selectedProjectId === project.id) setIsWorkspaceOpen(false);
      } else {
        setListTab("active");
      }
      setCurrentPage(1);

      onNotify?.(
        isArchivedStatus(serverStatus)
          ? `Archived campaign "${project.name}".`
          : `Restored campaign "${project.name}" to Active.`
      );
      await onReloadAll?.();
      return true;
    } finally {
      setBusyProjectId(null);
    }
  }

  async function handleDeleteCampaign(project) {
    if (!project?.id || !canDeleteProject) return;
    setBusyProjectId(project.id);
    try {
      const token = getAuthToken(session);
      if (token) {
        const params = new URLSearchParams({ id: project.id, project_id: project.id });
        if (canSelectTenant && selectedTenantScope) {
          params.set("tenant_id", selectedTenantScope);
        }
        const res = await safeJsonFetch(`/api/projects?${params.toString()}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Only Tenant Admin can delete campaigns.");
          return;
        }
      }

      setLocalDeletedIds((prev) => (prev.includes(project.id) ? prev : [...prev, project.id]));
      setLocalStatusById((prev) => {
        const next = { ...prev };
        delete next[project.id];
        return next;
      });
      onDeleteProjectLocal?.(project.id);
      if (selectedProjectId === project.id) {
        onSelectProject?.("");
        setIsWorkspaceOpen(false);
      }
      onNotify?.(`Deleted campaign "${project.name}".`);
      await onReloadAll?.();
    } finally {
      setBusyProjectId(null);
    }
  }

  async function handleDeepCopyCampaign(sourceProject) {
    if (!sourceProject) return;
    setBusyProjectId(sourceProject.id);
    try {
      const sourceConfig = campaignConfigsById[sourceProject.id] || {};
      const sourceFields =
        sourceConfig.fields !== undefined
          ? sourceConfig.fields
          : (callFields || []).filter(
              (f) => !getItemProjectId(f) || String(getItemProjectId(f)) === String(sourceProject.id)
            );
      const sourceDisps =
        sourceConfig.dispositions !== undefined
          ? sourceConfig.dispositions
          : (dispositions || []).filter(
              (d) => !getItemProjectId(d) || String(getItemProjectId(d)) === String(sourceProject.id)
            );
      const sourceForms =
        sourceConfig.forms !== undefined
          ? sourceConfig.forms
          : (forms || []).filter(
              (fm) => !getItemProjectId(fm) || String(getItemProjectId(fm)) === String(sourceProject.id)
            );

      let newCampaignId = `copy-${Date.now()}`;
      let createdCampaignRecord = {
        ...sourceProject,
        id: newCampaignId,
        name: `${sourceProject.name} (Copy)`,
        status: "active",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const token = getAuthToken(session);
      if (token) {
        const res = await safeJsonFetch("/api/projects", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            name: `${sourceProject.name} (Copy)`,
            description: sourceProject.description || "",
            hide_phone_numbers: Boolean(sourceProject.hide_phone_numbers),
            auto_dial: Boolean(sourceProject.auto_dial),
            status: "active",
            is_copy: true,
            copy_from_project_id: sourceProject.id,
            tenant_id: canSelectTenant ? selectedTenantScope || undefined : undefined,
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to copy campaign.");
          return;
        }
        if (res.data?.project?.id) {
          newCampaignId = res.data.project.id;
          createdCampaignRecord = { ...createdCampaignRecord, ...res.data.project };
        }
      }

      const clonedFields = sourceFields.map((f, i) => ({
        ...f,
        id: `${f.id || "fld"}-copy-${Date.now()}-${i}`,
        project_id: newCampaignId,
        options: Array.isArray(f.options) ? [...f.options] : [],
        is_editable: f.is_editable !== false,
        is_displayed: f.is_displayed !== false,
      }));

      const clonedDisps = sourceDisps.map((d, i) => ({
        ...d,
        id: `${d.id || "disp"}-copy-${Date.now()}-${i}`,
        project_id: newCampaignId,
        secondary_options: Array.isArray(d.secondary_options) ? [...d.secondary_options] : [],
      }));

      const clonedForms = sourceForms.map((fm, i) => ({
        ...fm,
        id: `form-copy-${Date.now()}-${i}`,
        project_id: newCampaignId,
        linked_dispositions: Array.isArray(fm.linked_dispositions)
          ? [...fm.linked_dispositions]
          : [],
        fields: Array.isArray(fm.fields)
          ? fm.fields.map((ff) => ({
              ...ff,
              options: Array.isArray(ff.options) ? [...ff.options] : [],
            }))
          : [],
      }));

      setLocalClonedCampaigns((prev) => [createdCampaignRecord, ...prev]);
      setCampaignConfigsById((prev) => ({
        ...prev,
        [newCampaignId]: {
          fields: clonedFields,
          dispositions: clonedDisps,
          forms: clonedForms,
        },
      }));

      setListTab("active");
      setCurrentPage(1);
      onNotify?.(
        `Copied "${sourceProject.name}" with ${clonedDisps.length} disposition(s), ${clonedFields.length} field(s), and ${clonedForms.length} form(s) (leads excluded).`
      );
      await onReloadAll?.();
    } finally {
      setBusyProjectId(null);
    }
  }

  if (!isWorkspaceOpen || !activeCampaign) {
    const totalCount = isAgent
      ? combinedProjects.length
      : Math.max(projectsCountAll || 0, combinedProjects.length);
    return (
      <section style={{ display: "grid", gap: 14 }}>
        <div
          style={{
            display: "flex",
            gap: 12,
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#0f172a" }}>
            Campaigns ({activeList.length} active / {totalCount} total)
          </h3>

          {canSelectTenant && (tenants || []).length > 0 && (
            <label style={{ fontSize: 13, color: "#334155", fontWeight: 600 }}>
              Tenant:{" "}
              <select
                value={selectedTenantScope}
                onChange={(e) => {
                  setIsWorkspaceOpen(false);
                  onChangeTenantScope?.(e.target.value);
                }}
                style={{
                  padding: "6px 10px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                }}
              >
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.numeric_id ? `#${t.numeric_id} ` : ""}
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {canManageCampaign && (
          <div
            style={{
              padding: 14,
              border: "1px solid #e2e8f0",
              borderRadius: 10,
              background: "#ffffff",
            }}
          >
            <form
              onSubmit={handleCreateCampaign}
              style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}
            >
              <input
                placeholder="New campaign name *"
                value={projectForm.name}
                onChange={(e) => setProjectForm((f) => ({ ...f, name: e.target.value }))}
                required
                style={{
                  padding: "8px 12px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  minWidth: 220,
                  fontSize: 13,
                }}
              />
              <input
                placeholder="Description / note (optional)"
                value={projectForm.description}
                onChange={(e) =>
                  setProjectForm((f) => ({ ...f, description: e.target.value }))
                }
                style={{
                  padding: "8px 12px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  minWidth: 240,
                  fontSize: 13,
                }}
              />
              <button
                type="submit"
                disabled={creatingCampaign}
                style={{
                  padding: "8px 16px",
                  borderRadius: 8,
                  border: "1px solid #047857",
                  background: "#059669",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                {creatingCampaign ? "Creating..." : "+ New Campaign"}
              </button>
            </form>
          </div>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            borderBottom: "1px solid #e2e8f0",
            paddingBottom: 10,
          }}
        >
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={() => setListTab("active")}
              style={{
                padding: "7px 14px",
                borderRadius: 8,
                border: "1px solid",
                borderColor: listTab === "active" ? "#059669" : "#cbd5e1",
                background: listTab === "active" ? "#ecfdf5" : "#ffffff",
                color: listTab === "active" ? "#047857" : "#475569",
                fontWeight: 700,
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              Active ({activeList.length})
            </button>
            {!isAgent && (
              <button
                type="button"
                onClick={() => setListTab("archived")}
                style={{
                  padding: "7px 14px",
                  borderRadius: 8,
                  border: "1px solid",
                  borderColor: listTab === "archived" ? "#475569" : "#cbd5e1",
                  background: listTab === "archived" ? "#f1f5f9" : "#ffffff",
                  color: listTab === "archived" ? "#0f172a" : "#475569",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                Archived ({archivedList.length})
              </button>
            )}
          </div>

          <input
            placeholder="Search campaigns..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              padding: "7px 12px",
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              minWidth: 210,
              fontSize: 13,
              background: "#ffffff",
            }}
          />
        </div>

        <div style={{ fontSize: 13, color: "#475569" }}>
          Displaying <strong>{visiblePool.length}</strong>{" "}
          {listTab === "archived" ? "archived" : "active"}{" "}
          {visiblePool.length === 1 ? "campaign" : "campaigns"}
        </div>

        <div
          style={{
            border: "1px solid #e2e8f0",
            borderRadius: 10,
            background: "#ffffff",
            overflow: "hidden",
          }}
        >
          {paginatedCampaigns.map((proj, idx) => {
            const isArchivedView = listTab === "archived";
            const isBusy = busyProjectId === proj.id;
            const pendingCount = isProvisioning
              ? 0
              : pendingCountByProjectId[String(proj.id)] || 0;

            return (
              <div
                key={proj.id}
                style={{
                  padding: "14px 18px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  flexWrap: "wrap",
                  borderBottom:
                    idx < paginatedCampaigns.length - 1 ? "1px solid #f1f5f9" : "none",
                }}
              >
                <div style={{ display: "grid", gap: 3 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <span
                      style={{
                        fontSize: 15,
                        fontWeight: 700,
                        color: isArchivedView ? "#475569" : "#047857",
                      }}
                    >
                      {proj.name}
                    </span>
                    {!isProvisioning && !isArchivedView && pendingCount > 0 && (
                      <span
                        title="Pending calls available for you in this campaign"
                        style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background: "#fef2f2",
                          color: "#b91c1c",
                          border: "1px solid #fecaca",
                        }}
                      >
                        {pendingCount} pending
                      </span>
                    )}
                  </div>
                  {proj.description && (
                    <span style={{ fontSize: 12, color: "#64748b" }}>{proj.description}</span>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {!isArchivedView ? (
                    <>
                      {canManageCampaign && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeepCopyCampaign(proj)}
                            style={{
                              padding: "6px 10px",
                              borderRadius: 7,
                              border: "1px solid #fcd34d",
                              background: "#fffbeb",
                              color: "#b45309",
                              fontWeight: 600,
                              fontSize: 12,
                              cursor: "pointer",
                            }}
                          >
                            {isBusy ? "Copying..." : "Copy"}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSetCampaignStatus(proj, "archived")}
                            style={{
                              padding: "6px 10px",
                              borderRadius: 7,
                              border: "1px solid #cbd5e1",
                              background: "#ffffff",
                              color: "#475569",
                              fontWeight: 600,
                              fontSize: 12,
                              cursor: "pointer",
                            }}
                          >
                            Archive
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => openCampaign(proj.id)}
                        style={{
                          padding: "6px 12px",
                          borderRadius: 7,
                          border: "1px solid #cbd5e1",
                          background: "#f8fafc",
                          color: "#0f172a",
                          fontWeight: 600,
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        Open →
                      </button>
                    </>
                  ) : (
                    <>
                      {canManageCampaign && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleSetCampaignStatus(proj, "active")}
                          style={{
                            padding: "6px 11px",
                            borderRadius: 7,
                            border: "1px solid #a7f3d0",
                            background: "#ecfdf5",
                            color: "#047857",
                            fontWeight: 600,
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          {isBusy ? "Working..." : "Restore"}
                        </button>
                      )}
                      {canDeleteProject && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDeleteCampaign(proj)}
                          style={{
                            padding: "6px 11px",
                            borderRadius: 7,
                            border: "1px solid #fecaca",
                            background: "#fef2f2",
                            color: "#b91c1c",
                            fontWeight: 700,
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          {isBusy ? "Deleting..." : "Delete"}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}

          {paginatedCampaigns.length === 0 && (
            <div style={{ padding: 20, fontSize: 13, color: "#64748b", textAlign: "center" }}>
              {isAgent
                ? "No campaigns have been allocated to you yet."
                : `No ${listTab} campaigns match your view.`}
            </div>
          )}
        </div>

        {visiblePool.length > PAGE_SIZE && (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
              fontSize: 13,
              color: "#334155",
            }}
          >
            <span>
              Showing {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, visiblePool.length)} of {visiblePool.length}
            </span>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  cursor: safePage <= 1 ? "not-allowed" : "pointer",
                }}
              >
                ← Prev
              </button>
              <span style={{ padding: "0 6px" }}>
                Page <strong>{safePage}</strong> of <strong>{totalPages}</strong>
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  cursor: safePage >= totalPages ? "not-allowed" : "pointer",
                }}
              >
                Next →
              </button>
            </div>
          </div>
        )}
      </section>
    );
  }

  const prospectTabCount = isAgent ? agentAllocatedLeads.length : campaignLeads.length;
  const tabs = isAgent
    ? [
        { id: "prospects", label: "Prospects", count: prospectTabCount },
        { id: "pending_calls", label: "Pending Calls", count: pendingCallLeads.length, badge: true },
      ]
    : isProvisioning
    ? [{ id: "setting", label: "Setting & Exposure" }]
    : [
        { id: "setting", label: "Setting" },
        { id: "members", label: "Members", count: assignedMemberIds.size },
        { id: "prospects", label: "Prospects", count: prospectTabCount },
        { id: "pending_calls", label: "Pending Calls", count: pendingCallLeads.length, badge: true },
      ];

  return (
    <section>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 10,
        }}
      >
        <button
          type="button"
          onClick={backToCampaignList}
          style={{
            padding: "6px 11px",
            borderRadius: 7,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#334155",
            fontWeight: 600,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          ← Campaigns
        </button>
        <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: "#0f172a" }}>
          {activeCampaign.name}
        </h2>
      </div>

      <div
        role="tablist"
        style={{
          display: "flex",
          gap: 4,
          borderBottom: "1px solid #cbd5e1",
          marginBottom: 16,
          flexWrap: "wrap",
        }}
      >
        {tabs.map((tab) => {
          const isSelected = activeCampaignTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveCampaignTab(tab.id)}
              style={{
                padding: "9px 14px",
                borderTopLeftRadius: 8,
                borderTopRightRadius: 8,
                border: "1px solid",
                borderColor: isSelected ? "#cbd5e1 #cbd5e1 #ffffff" : "transparent",
                background: isSelected ? "#ffffff" : "transparent",
                color: isSelected ? "#047857" : "#334155",
                fontWeight: isSelected ? 700 : 500,
                fontSize: 13,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                marginBottom: -1,
              }}
            >
              <span>{tab.label}</span>
              {typeof tab.count === "number" && (
                <span
                  style={{
                    padding: "1px 7px",
                    borderRadius: 999,
                    fontSize: 11,
                    fontWeight: 700,
                    background: tab.badge ? "#dc2626" : "#e2e8f0",
                    color: tab.badge ? "#ffffff" : "#1e293b",
                  }}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeCampaignTab === "setting" && !isAgent && (
        <CampaignSettingsTab
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          campaign={activeCampaign}
          teamUsers={teamUsers}
          campaignUsers={campaignMemberUsers}
          callFields={effectiveCampaignConfig.fields}
          dispositions={effectiveCampaignConfig.dispositions}
          forms={effectiveCampaignConfig.forms}
          whatsappTemplates={localWhatsappTemplates}
          smsTemplates={localSmsTemplates}
          emailTemplates={localEmailTemplates}
          canManageCampaign={canManageCampaign}
          onReloadAll={async () => {
            if (selectedProjectId) {
              await fetchCampaignExistingData(selectedProjectId);
            }
            return await onReloadAll?.();
          }}
          onNotify={onNotify}
          onPatchCampaign={(patch) => patchCampaignLocal(activeCampaign.id, patch)}
          onUpdateCampaignConfig={(updater) =>
            updateCampaignConfigState(activeCampaign.id, updater)
          }
          onWhatsappTemplatesChange={setLocalWhatsappTemplates}
          onSmsTemplatesChange={setLocalSmsTemplates}
          onEmailTemplatesChange={setLocalEmailTemplates}
        />
      )}

      {activeCampaignTab === "members" && !isAgent && !isProvisioning && (
        <CampaignMembersTab
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          campaign={activeCampaign}
          teamUsers={effectiveAssigneesPool}
          assignedMemberIds={assignedMemberIds}
          campaignLeads={campaignLeads}
          pendingCallLeads={pendingCallLeads}
          canManageCampaign={canManageCampaign}
          onReloadAll={onReloadAll}
          onNotify={onNotify}
          onLocalMemberChange={(userId, isMember) =>
            updateLocalMemberState(activeCampaign.id, userId, isMember)
          }
          onPatchLeads={patchLeadsLocal}
        />
      )}

      {activeCampaignTab === "prospects" && !isProvisioning && (
        <div style={{ display: "grid", gap: 12 }}>
          {!isAgent && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => setProspectsSubView("browse")}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid",
                  borderColor: prospectsSubView === "browse" ? "#047857" : "#cbd5e1",
                  background: prospectsSubView === "browse" ? "#ecfdf5" : "#ffffff",
                  color: prospectsSubView === "browse" ? "#047857" : "#334155",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Prospect Browse (Filter &amp; Bulk)
              </button>
              <button
                type="button"
                onClick={() => setProspectsSubView("manage")}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid",
                  borderColor: prospectsSubView === "manage" ? "#047857" : "#cbd5e1",
                  background: prospectsSubView === "manage" ? "#ecfdf5" : "#ffffff",
                  color: prospectsSubView === "manage" ? "#047857" : "#334155",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Upload / Lead Actions
              </button>
            </div>
          )}

          {isAgent || prospectsSubView === "browse" ? (
            <ProspectBrowseSection
              session={session}
              profile={profile}
              selectedTenantScope={selectedTenantScope}
              activeProjects={[activeCampaign]}
              teamUsers={teamUsers}
              eligibleAssignees={campaignMemberUsers}
              leads={isAgent ? agentAllocatedLeads : campaignLeads}
              dispositions={effectiveCampaignConfig.dispositions}
              forms={effectiveCampaignConfig.forms}
              callFields={effectiveCampaignConfig.fields}
              initialCallLead={initialCallLead}
              onClearInitialCallLead={onClearInitialCallLead}
              onReload={onReloadAll}
              onNotify={onNotify}
              onDialLead={handleDialWithAutoAssign}
              onPatchLeads={patchLeadsLocal}
              onDeleteLeads={deleteLeadsLocal}
            />
          ) : (
            <CampaignProspectsTab
              session={session}
              profile={profile}
              selectedTenantScope={selectedTenantScope}
              campaign={activeCampaign}
              teamUsers={campaignMemberUsers}
              callFields={effectiveCampaignConfig.fields}
              dispositions={effectiveCampaignConfig.dispositions}
              forms={effectiveCampaignConfig.forms}
              campaignLeads={campaignLeads}
              callLogs={callLogs}
              isAgent={isAgent}
              canManageCampaign={canManageCampaign}
              onReloadAll={onReloadAll}
              onNotify={onNotify}
              onDialLead={handleDialWithAutoAssign}
              onPatchLeads={patchLeadsLocal}
              onDeleteLeads={deleteLeadsLocal}
              downloadLeadCsvSample={downloadLeadCsvSample}
              buildIngestCurlSample={buildIngestCurlSample}
            />
          )}
        </div>
      )}

      {activeCampaignTab === "pending_calls" && !isProvisioning && (
        <CampaignPendingCallsTab
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          campaign={activeCampaign}
          teamUsers={teamUsers}
          callFields={effectiveCampaignConfig.fields}
          dispositions={effectiveCampaignConfig.dispositions}
          forms={effectiveCampaignConfig.forms}
          campaignLeads={pendingCallLeads}
          pendingCallLeads={pendingCallLeads}
          unassignedOpenLeads={unassignedOpenLeads}
          onAllocateLeadToUser={allocateLeadToCurrentUser}
          onAllocateNextUnassignedLead={allocateNextUnassignedLeadToCurrentUser}
          isAgent={isAgent}
          hidePhoneNumbers={Boolean(activeCampaign?.hide_phone_numbers)}
          onReloadAll={onReloadAll}
          onNotify={onNotify}
          onPatchLeads={patchLeadsLocal}
          onDialLead={handleDialWithAutoAssign}
        />
      )}
    </section>
  );
}
{activeCampaignTab === "pending_calls" && !isProvisioning && (
        <CampaignPendingCallsTab
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          campaign={activeCampaign}
          teamUsers={teamUsers}
          callFields={effectiveCampaignConfig.fields}
          dispositions={effectiveCampaignConfig.dispositions}
          forms={effectiveCampaignConfig.forms}
          campaignLeads={pendingCallLeads}
          pendingCallLeads={pendingCallLeads}
          unassignedOpenLeads={unassignedOpenLeads}
          onAllocateLeadToUser={allocateLeadToCurrentUser}
          onAllocateNextUnassignedLead={allocateNextUnassignedLeadToCurrentUser}
          isAgent={isAgent}
          hidePhoneNumbers={Boolean(activeCampaign?.hide_phone_numbers)}
          onReloadAll={onReloadAll}
          onNotify={onNotify}
          onPatchLeads={patchLeadsLocal}
          onDialLead={handleDialWithAutoAssign}
        />
      )}
    </section>
  );
}
