"use client";
import {
  downloadLeadCsvSample,
  buildIngestCurlSample,
} from "@/lib/leadSampleHelpers";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { getDescendantUserIds } from "@/lib/hierarchy";
import PortalHeader from "@/app/components/PortalHeader";
import FollowUpAlertsBanner from "@/app/components/FollowUpAlertsBanner";
import TenantsSection from "@/app/components/TenantsSection";
import CampaignsSection from "@/app/components/CampaignsSection";
import FollowUpsSection from "@/app/components/FollowUpsSection";
import DialerSection from "@/app/components/DialerSection";
import ReportsSection from "@/app/components/ReportsSection";
import TeamLicensesSection from "@/app/components/TeamLicensesSection";
import ProfileSection from "@/app/components/ProfileSection";
import TransactionSection from "@/app/components/TransactionSection";

const ROLE_ACCESS = {
  super_admin: [
    "Tenants & Licenses",
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Transaction",
    "Dialer",
    "Profile",
  ],
  admin: [
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Transaction",
    "Team & Licenses",
    "Profile",
  ],
  manager: [
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Profile",
  ],
  platform_ops: ["Tenants & Licenses", "Reports", "Profile"],
  tenant_admin: [
    "Team & Licenses",
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Transaction",
    "Dialer",
    "Profile",
  ],
  supervisor: [
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Dialer",
    "Profile",
  ],
  team_leader: [
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Dialer",
    "Profile",
  ],
  agent: ["Campaigns", "Dialer", "Follow-Ups", "Profile"],
};

const DEFAULT_LANDING_TAB = {
  super_admin: "Tenants & Licenses",
  admin: "Reports",
  manager: "Reports",
  platform_ops: "Tenants & Licenses",
  tenant_admin: "Team & Licenses",
  supervisor: "Reports",
  team_leader: "Reports",
  agent: "Campaigns",
};

const ADMIN_ROLES = new Set(["super_admin", "admin", "tenant_admin"]);
const DELETE_PROJECT_ROLES = new Set(["super_admin", "tenant_admin"]);
const ARCHIVED_STATUSES = ["inactive", "archived", "closed", "completed", "disabled"];

function isArchivedStatus(status) {
  return ARCHIVED_STATUSES.includes(String(status || "active").toLowerCase());
}

function dedupeById(items = []) {
  const seen = new Set();
  const out = [];
  for (const item of items || []) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export default function HomePage() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [submittingLogin, setSubmittingLogin] = useState(false);

  const [activeTab, setActiveTab] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [dialLeadRequest, setDialLeadRequest] = useState(null);
  const [followUpSingleLeadRequest, setFollowUpSingleLeadRequest] = useState(null);

  const [tenants, setTenants] = useState([]);
  const [selectedTenantScope, setSelectedTenantScope] = useState("");

  const [teamUsers, setTeamUsers] = useState([]);
  const [tenantLicenseHistory, setTenantLicenseHistory] = useState([]);
  const [licenseInfo, setLicenseInfo] = useState({
    used: 0,
    max: 0,
    remaining: 0,
    overCapacity: 0,
  });

  const [allProjects, setAllProjects] = useState([]);
  const [projectsCountAll, setProjectsCountAll] = useState(0);
  const [campaignMembers, setCampaignMembers] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [callFields, setCallFields] = useState([]);
  const [dispositions, setDispositions] = useState([]);
  const [forms, setForms] = useState([]);
  const [leads, setLeads] = useState([]);
  const [callLogs, setCallLogs] = useState([]);

  const [reportData, setReportData] = useState({
    summary: {
      total_calls: 0,
      connected_calls: 0,
      avg_duration_seconds: 0,
      total_leads: 0,
      scheduled_followups: 0,
    },
    dispositions: {},
    lead_statuses: {},
    recent_calls: [],
  });

  const selectedTenantScopeRef = useRef("");
  const selectedProjectIdRef = useRef("");
  const hydratedOnceRef = useRef(false);

  useEffect(() => {
    selectedTenantScopeRef.current = selectedTenantScope;
  }, [selectedTenantScope]);

  useEffect(() => {
    selectedProjectIdRef.current = selectedProjectId;
  }, [selectedProjectId]);

  const allowedTabs = useMemo(
    () =>
      profile?.role
        ? ROLE_ACCESS[profile.role] || ["Campaigns", "Dialer", "Follow-Ups", "Profile"]
        : [],
    [profile?.role]
  );

  // Recursive downline IDs (self + direct/indirect reports_to)
  const hierarchyUserIds = useMemo(() => {
    if (!profile?.id) return new Set();
    return getDescendantUserIds(teamUsers || [], profile.id);
  }, [profile?.id, teamUsers]);

  // Self + direct/indirect subordinates only (excludes uplines like Admin/SV and other teams' agents)
  const hierarchyOnlyTeamUsers = useMemo(() => {
    if (!profile?.id) return [];
    if (ADMIN_ROLES.has(profile.role)) return teamUsers || [];
    return (teamUsers || []).filter((u) => hierarchyUserIds.has(String(u.id)));
  }, [profile, teamUsers, hierarchyUserIds]);

  // Campaigns where caller or anyone in their reporting downline is mapped in campaign_members
  const memberCampaignIdsForUser = useMemo(() => {
    if (!profile?.id || ADMIN_ROLES.has(profile.role)) return null;
    const ids = new Set(
      (campaignMembers || [])
        .filter((m) => hierarchyUserIds.has(String(m.user_id)))
        .map((m) => String(m.project_id || m.campaign_id))
        .filter(Boolean)
    );
    for (const l of leads || []) {
      if (l.assigned_to && hierarchyUserIds.has(String(l.assigned_to)) && l.project_id) {
        ids.add(String(l.project_id));
      }
    }
    return ids;
  }, [profile, campaignMembers, leads, hierarchyUserIds]);

  const visibleAllProjects = useMemo(() => {
    const base = dedupeById(allProjects || []).map((p) => ({
      ...p,
      hide_phone_numbers: Boolean(p?.hide_phone_numbers),
    }));
    if (!profile?.id) return [];
    if (ADMIN_ROLES.has(profile.role)) {
      return base;
    }
    if (!memberCampaignIdsForUser || memberCampaignIdsForUser.size === 0) {
      return [];
    }
    return base.filter((p) => memberCampaignIdsForUser.has(String(p.id)));
  }, [allProjects, profile, memberCampaignIdsForUser]);

  const activeProjects = useMemo(
    () => visibleAllProjects.filter((p) => !isArchivedStatus(p.status)),
    [visibleAllProjects]
  );

  useEffect(() => {
    if (!profile?.id) return;
    const pool = activeProjects.length > 0 ? activeProjects : visibleAllProjects;
    if (pool.length === 0) {
      if (selectedProjectIdRef.current) {
        selectedProjectIdRef.current = "";
        setSelectedProjectId("");
      }
      return;
    }
    const stillValid = pool.some(
      (p) => String(p.id) === String(selectedProjectIdRef.current)
    );
    if (!stillValid) {
      const nextId = pool[0].id;
      selectedProjectIdRef.current = nextId;
      setSelectedProjectId(nextId);
    }
  }, [profile?.id, activeProjects, visibleAllProjects]);

  // Includes leads assigned to downline + unassigned leads in campaigns where caller/downline is a campaign member
  const scopedLeads = useMemo(() => {
    const uniqueLeads = dedupeById(leads || []);
    if (!profile?.id || ADMIN_ROLES.has(profile.role)) return uniqueLeads;
    const allowedIds = memberCampaignIdsForUser;
    return uniqueLeads.filter((l) => {
      if (l.assigned_to && hierarchyUserIds.has(String(l.assigned_to))) return true;
      if (
        !l.assigned_to &&
        allowedIds &&
        allowedIds.size > 0 &&
        l.project_id &&
        allowedIds.has(String(l.project_id))
      ) {
        return true;
      }
      return false;
    });
  }, [leads, profile, memberCampaignIdsForUser, hierarchyUserIds]);

  const scopedCallLogs = useMemo(() => dedupeById(callLogs || []), [callLogs]);

  const licenseSummaryForSection = useMemo(
    () => ({
      total_seats: licenseInfo.max,
      used_seats: licenseInfo.used,
      available_seats: licenseInfo.remaining,
      over_capacity: licenseInfo.overCapacity,
    }),
    [licenseInfo]
  );

  const syncProfileAndTeam = useCallback(
    async (token) => {
      let activeToken = token || session?.access_token;
      if (!activeToken) {
        const { data } = await supabase.auth.getSession();
        if (data?.session) {
          setSession(data.session);
          activeToken = data.session.access_token;
        }
      }
      if (!activeToken) return;

      const [profRes, usersRes] = await Promise.all([
        safeJsonFetch("/api/profile", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${activeToken}` },
        }),
        safeJsonFetch("/api/tenant/users", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${activeToken}` },
        }),
      ]);

      if (profRes.ok && profRes.data?.profile) {
        setProfile({ ...profRes.data.profile });
      }
      if (usersRes.ok) {
        const usersList = dedupeById(usersRes.data?.users || []);
        setTeamUsers(usersList);
        setTenantLicenseHistory(dedupeById(usersRes.data?.license_periods || []));
        const activeSeats =
          usersRes.data?.active_seats ?? usersRes.data?.tenant?.max_licenses ?? 0;
        const used = usersRes.data?.used_licenses ?? 0;
        setLicenseInfo({
          used,
          max: activeSeats,
          remaining: Math.max(0, activeSeats - used),
          overCapacity: Math.max(0, used - activeSeats),
        });
      }
    },
    [session?.access_token]
  );

  const loadCampaignMembers = useCallback(
    async (token, currentProfile, tenantScope = "") => {
      if (!token) return;
      try {
        const params = new URLSearchParams();
        const targetTenant =
          currentProfile?.role === "super_admin"
            ? tenantScope
            : currentProfile?.tenant_id;
        if (targetTenant) params.set("tenant_id", targetTenant);
        const qs = params.toString() ? `?${params.toString()}` : "";

        const res = await safeJsonFetch(`/api/campaigns/members${qs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok && Array.isArray(res.data?.members)) {
          setCampaignMembers(dedupeById(res.data.members));
        }
      } catch {
        // Ignore if optional campaign_members endpoint is not present
      }
    },
    []
  );

  const loadCampaignAndLeadsData = useCallback(
    async (token, currentProfile, projectId = "", tenantScope = "") => {
      const configParams = new URLSearchParams();
      if (projectId) configParams.set("project_id", projectId);
      if (currentProfile.role === "super_admin" && tenantScope) {
        configParams.set("tenant_id", tenantScope);
      }
      const cfgQs = configParams.toString() ? `?${configParams.toString()}` : "";

      const leadsParams = new URLSearchParams();
      if (currentProfile.role === "super_admin" && tenantScope) {
        leadsParams.set("tenant_id", tenantScope);
      }
      const leadsQs = leadsParams.toString() ? `?${leadsParams.toString()}` : "";

      const [cfgRes, leadsRes, callsRes, repRes] = await Promise.all([
        safeJsonFetch(`/api/call-config${cfgQs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }),
        safeJsonFetch(`/api/leads${leadsQs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }),
        safeJsonFetch(`/api/calls${leadsQs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }),
        safeJsonFetch(`/api/reports${cfgQs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      if (cfgRes.ok) {
        setCallFields(dedupeById(cfgRes.data?.call_fields || []));
        setDispositions(dedupeById(cfgRes.data?.dispositions || []));
        setForms(dedupeById(cfgRes.data?.forms || []));
      }
      if (leadsRes.ok) setLeads(dedupeById(leadsRes.data?.leads || []));
      if (callsRes.ok) setCallLogs(dedupeById(callsRes.data?.calls || []));
      if (repRes.ok) {
        setReportData((prev) => ({
          summary: repRes.data?.summary || prev.summary,
          dispositions: repRes.data?.dispositions || {},
          lead_statuses: repRes.data?.lead_statuses || {},
          recent_calls: dedupeById(repRes.data?.recent_calls || []),
        }));
      }
    },
    []
  );

  const loadRoleData = useCallback(
    async (
      currentSession,
      currentProfile,
      overrideTenantScope = null,
      forceLandingTab = false
    ) => {
      if (!currentSession?.access_token || !currentProfile?.role) return;
      const token = currentSession.access_token;
      const role = currentProfile.role;

      let tenantScope =
        overrideTenantScope !== null
          ? overrideTenantScope
          : selectedTenantScopeRef.current;

      const tabs = ROLE_ACCESS[role] || ["Campaigns", "Dialer", "Follow-Ups", "Profile"];
      const landingTab = DEFAULT_LANDING_TAB[role] || tabs[0];
      setActiveTab((prev) =>
        !forceLandingTab && prev && tabs.includes(prev) ? prev : landingTab
      );

      let loadedTenants = [];
      if (["super_admin", "platform_ops"].includes(role)) {
        const tRes = await safeJsonFetch("/api/admin/tenants", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (tRes.ok) {
          loadedTenants = dedupeById(tRes.data?.tenants || []);
          setTenants(loadedTenants);
          if (role === "super_admin" && !tenantScope && loadedTenants[0]?.id) {
            tenantScope = loadedTenants[0].id;
            selectedTenantScopeRef.current = tenantScope;
            setSelectedTenantScope(tenantScope);
          }
        }
      }

      await loadCampaignMembers(token, currentProfile, tenantScope);

      if (currentProfile.tenant_id) {
        const uRes = await safeJsonFetch("/api/tenant/users", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (uRes.ok) {
          const activeSeats =
            uRes.data?.active_seats ?? uRes.data?.tenant?.max_licenses ?? 0;
          const used = uRes.data?.used_licenses ?? 0;
          const usersList = dedupeById(uRes.data?.users || []);
          setTeamUsers(usersList);
          setTenantLicenseHistory(dedupeById(uRes.data?.license_periods || []));
          setLicenseInfo({
            used,
            max: activeSeats,
            remaining: Math.max(0, activeSeats - used),
            overCapacity: Math.max(0, used - activeSeats),
          });
          const refreshedSelf = usersList.find((u) => u.id === currentProfile.id);
          if (refreshedSelf) {
            setProfile((prev) => ({ ...(prev || {}), ...refreshedSelf }));
          }
        }
      }

      if (role !== "platform_ops") {
        const effectiveScope =
          tenantScope ||
          (role === "super_admin" ? loadedTenants[0]?.id || "" : "");
        const pUrl =
          role === "super_admin" && effectiveScope
            ? `/api/projects?tenant_id=${encodeURIComponent(effectiveScope)}`
            : "/api/projects";
        const pRes = await safeJsonFetch(pUrl, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (pRes.ok) {
          const allProj = dedupeById(pRes.data?.projects || []).map((p) => ({
            ...p,
            hide_phone_numbers: Boolean(p?.hide_phone_numbers),
          }));
          setProjectsCountAll(allProj.length);
          setAllProjects(allProj);

          const onlyActive = allProj.filter((p) => !isArchivedStatus(p.status));
          const currentProj = selectedProjectIdRef.current;
          const activeProj =
            currentProj && allProj.some((p) => p.id === currentProj)
              ? currentProj
              : onlyActive[0]?.id || allProj[0]?.id || "";
          selectedProjectIdRef.current = activeProj;
          setSelectedProjectId(activeProj);

          await loadCampaignAndLeadsData(
            token,
            currentProfile,
            activeProj,
            role === "super_admin" ? effectiveScope : ""
          );
        }
      } else {
        const repRes = await safeJsonFetch("/api/reports", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (repRes.ok) {
          setReportData((prev) => ({
            summary: repRes.data?.summary || prev.summary,
            dispositions: repRes.data?.dispositions || {},
            lead_statuses: repRes.data?.lead_statuses || {},
            recent_calls: dedupeById(repRes.data?.recent_calls || []),
          }));
        }
      }
    },
    [loadCampaignAndLeadsData, loadCampaignMembers]
  );

  useEffect(() => {
    if (session?.access_token && profile?.id && activeTab === "Campaigns") {
      loadCampaignMembers(
        session.access_token,
        profile,
        selectedTenantScopeRef.current
      );
    }
  }, [activeTab, session?.access_token, profile, loadCampaignMembers]);

  const hydrateSession = useCallback(
    async (forceLandingTab = false) => {
      setLoading(true);
      setStatusMessage("");
      try {
        const { data } = await supabase.auth.getSession();
        const currentSession = data?.session || null;
        if (!currentSession?.user) {
          setSession(null);
          setProfile(null);
          return;
        }

        const { data: prof, error } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", currentSession.user.id)
          .maybeSingle();

        if (error || !prof) {
          setSession(null);
          setProfile(null);
          setStatusMessage(error?.message || "Profile not found.");
          return;
        }

        const seatCheck = await safeJsonFetch("/api/auth/check-seat", {
          headers: { Authorization: `Bearer ${currentSession.access_token}` },
        });

        if (!seatCheck.ok || seatCheck.data?.allowed === false) {
          await supabase.auth.signOut();
          setSession(null);
          setProfile(null);
          setAuthError(
            seatCheck.data?.error ||
              "Login blocked: please verify your email or check your active seat license."
          );
          return;
        }

        setSession(currentSession);
        setProfile(prof);
        await loadRoleData(currentSession, prof, null, forceLandingTab);
      } catch (err) {
        setStatusMessage(err?.message || "Failed to load session");
      } finally {
        setLoading(false);
      }
    },
    [loadRoleData]
  );

  useEffect(() => {
    if (!hydratedOnceRef.current) {
      hydratedOnceRef.current = true;
      hydrateSession(true);
    }

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        if (nextSession?.user) {
          setSession(nextSession);
        } else {
          hydratedOnceRef.current = false;
          setSession(null);
          setProfile(null);
          setActiveTab("");
          setLoading(false);
        }
      }
    );
    return () => listener?.subscription?.unsubscribe();
  }, [hydrateSession]);

  const handleDialLeadWithAutoAssign = useCallback(
    async (lead) => {
      if (!lead) return;
      let targetLead = lead;

      if (profile?.role === "agent" && profile?.id && !lead.assigned_to) {
        targetLead = { ...lead, assigned_to: profile.id };
        setLeads((prev) =>
          (prev || []).map((item) =>
            item.id === lead.id ? { ...item, assigned_to: profile.id } : item
          )
        );

        if (session?.access_token) {
          await safeJsonFetch("/api/leads", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              lead_ids: [lead.id],
              assigned_to: profile.id,
            }),
          });
        }
        setStatusMessage(
          `Lead "${lead.name || lead.phone}" allocated to you (${
            profile.full_name || profile.email
          }).`
        );
      }

      setDialLeadRequest(targetLead);
      setActiveTab("Dialer");
    },
    [profile, session?.access_token]
  );

  const handleOpenFollowUpLead = useCallback(
    async (lead) => {
      if (!lead) return;
      let targetLead = lead;

      if (profile?.role === "agent" && profile?.id && !lead.assigned_to) {
        targetLead = { ...lead, assigned_to: profile.id };
        setLeads((prev) =>
          (prev || []).map((item) =>
            item.id === lead.id ? { ...item, assigned_to: profile.id } : item
          )
        );

        if (session?.access_token) {
          await safeJsonFetch("/api/leads", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              lead_ids: [lead.id],
              assigned_to: profile.id,
            }),
          });
        }
      }

      if (
        targetLead.project_id &&
        String(targetLead.project_id) !== String(selectedProjectIdRef.current) &&
        session?.access_token
      ) {
        selectedProjectIdRef.current = targetLead.project_id;
        setSelectedProjectId(targetLead.project_id);
        await loadCampaignAndLeadsData(
          session.access_token,
          profile,
          targetLead.project_id,
          profile?.role === "super_admin" ? selectedTenantScopeRef.current : ""
        );
      }

      setFollowUpSingleLeadRequest(targetLead);
      if (allowedTabs.includes("Campaigns")) {
        setActiveTab("Campaigns");
      } else if (allowedTabs.includes("Follow-Ups")) {
        setActiveTab("Follow-Ups");
      }
    },
    [allowedTabs, loadCampaignAndLeadsData, profile, session?.access_token]
  );

  async function handleLogin(e) {
    e.preventDefault();
    setAuthError("");
    setStatusMessage("");
    setSubmittingLogin(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        setAuthError(error.message);
        return;
      }
      hydratedOnceRef.current = true;
      await hydrateSession(true);
    } finally {
      setSubmittingLogin(false);
    }
  }

  if (loading) {
    return (
      <div
        style={{ padding: 24, fontFamily: "system-ui, -apple-system, sans-serif" }}
      >
        Loading workspace...
      </div>
    );
  }

  if (!session || !profile) {
    return (
      <div
        style={{
          maxWidth: 400,
          margin: "64px auto",
          padding: 24,
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        <h2 style={{ marginTop: 0 }}>📞 S2C Telecalling CRM</h2>
        <form onSubmit={handleLogin} style={{ display: "grid", gap: 12 }}>
          <input
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
            }}
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
            }}
          />
          <button
            type="submit"
            disabled={submittingLogin}
            style={{
              padding: "9px 14px",
              borderRadius: 6,
              border: "1px solid #1d4ed8",
              background: "#2563eb",
              color: "#ffffff",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {submittingLogin ? "Signing In..." : "Sign In"}
          </button>
        </form>
        {authError && (
          <p style={{ color: "#b91c1c", marginTop: 12, fontSize: 13 }}>
            {authError}
          </p>
        )}
        {statusMessage && (
          <p style={{ color: "#b91c1c", marginTop: 12, fontSize: 13 }}>
            {statusMessage}
          </p>
        )}
      </div>
    );
  }

  const isCampaignTab = activeTab === "Campaigns";
  const isDialerTab = activeTab === "Dialer";
  const canDeleteProject = DELETE_PROJECT_ROLES.has(profile.role);

  return (
    <div
      style={{
        maxWidth: 1240,
        margin: "24px auto",
        padding: 16,
        fontFamily: "system-ui, -apple-system, sans-serif",
        color: "#0f172a",
      }}
    >
      <PortalHeader
        profile={profile}
        tabs={allowedTabs}
        activeTab={activeTab}
        onSelectTab={async (tab) => {
          setStatusMessage("");
          setActiveTab(tab);

          if (tab === "Profile" || tab === "Team & Licenses" || tab === "Transaction") {
            await syncProfileAndTeam(session?.access_token);
          }

          if (
            session?.access_token &&
            profile?.id &&
            ["Campaigns", "Dialer", "Follow-Ups"].includes(tab)
          ) {
            await loadCampaignMembers(
              session.access_token,
              profile,
              selectedTenantScopeRef.current
            );
            await loadCampaignAndLeadsData(
              session.access_token,
              profile,
              selectedProjectIdRef.current,
              profile.role === "super_admin" ? selectedTenantScopeRef.current : ""
            );
          }
        }}
        onSignedOut={() => {
          hydratedOnceRef.current = false;
          selectedProjectIdRef.current = "";
          setSelectedProjectId("");
          setForms([]);
          setSession(null);
          setProfile(null);
          setActiveTab("");
        }}
      />

      {statusMessage && (
        <div
          style={{
            padding: "10px 14px",
            marginBottom: 16,
            borderRadius: 8,
            background: "#f1f5f9",
            border: "1px solid #cbd5e1",
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          {statusMessage}
        </div>
      )}

      {profile.role !== "platform_ops" && (
        <div style={{ marginBottom: 16 }}>
          <FollowUpAlertsBanner
            profile={profile}
            leads={scopedLeads}
            teamUsers={hierarchyOnlyTeamUsers}
            activeProjects={visibleAllProjects}
            selectedProjectId={
              activeTab === "Follow-Ups" ? "" : selectedProjectId
            }
            onOpenFollowUpLead={handleOpenFollowUpLead}
          />
        </div>
      )}

      {activeTab === "Tenants & Licenses" &&
        ["super_admin", "platform_ops"].includes(profile.role) && (
          <TenantsSection
            session={session}
            profile={profile}
            tenants={tenants}
            onReload={() => loadRoleData(session, profile)}
            onNotify={setStatusMessage}
          />
        )}

      {activeTab === "Team & Licenses" &&
        ["admin", "tenant_admin"].includes(profile.role) && (
          <TeamLicensesSection
            session={session}
            profile={profile}
            selectedTenantScope={selectedTenantScope}
            teamUsers={teamUsers}
            licenseSummary={licenseSummaryForSection}
            licenseHistory={tenantLicenseHistory}
            onReload={() => loadRoleData(session, profile)}
            onNotify={setStatusMessage}
          />
        )}

      {isCampaignTab && (
        <CampaignsSection
          session={session}
          profile={profile}
          tenants={tenants}
          teamUsers={hierarchyOnlyTeamUsers}
          campaignMembers={campaignMembers}
          canDeleteProject={canDeleteProject}
          selectedTenantScope={selectedTenantScope}
          onChangeTenantScope={async (nextTenant) => {
            selectedTenantScopeRef.current = nextTenant;
            setSelectedTenantScope(nextTenant);
            await loadRoleData(session, profile, nextTenant);
          }}
          activeProjects={activeProjects}
          allProjects={visibleAllProjects}
          selectedProjectId={selectedProjectId}
          onSelectProject={async (nextProj) => {
            selectedProjectIdRef.current = nextProj;
            setSelectedProjectId(nextProj);
            await loadCampaignAndLeadsData(
              session.access_token,
              profile,
              nextProj,
              profile.role === "super_admin"
                ? selectedTenantScopeRef.current
                : ""
            );
          }}
          projectsCountAll={
            ADMIN_ROLES.has(profile.role)
              ? projectsCountAll
              : visibleAllProjects.length
          }
          callFields={callFields}
          dispositions={dispositions}
          forms={forms}
          leads={scopedLeads}
          callLogs={scopedCallLogs}
          initialCallLead={followUpSingleLeadRequest}
          onClearInitialCallLead={() => setFollowUpSingleLeadRequest(null)}
          onReloadAll={() => loadRoleData(session, profile)}
          onNotify={setStatusMessage}
          onDialLead={handleDialLeadWithAutoAssign}
          downloadLeadCsvSample={downloadLeadCsvSample}
          buildIngestCurlSample={buildIngestCurlSample}
        />
      )}

      {activeTab === "Follow-Ups" && (
        <FollowUpsSection
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          activeProjects={visibleAllProjects}
          teamUsers={hierarchyOnlyTeamUsers}
          leads={scopedLeads}
          dispositions={dispositions}
          forms={forms}
          callFields={callFields}
          onReload={() => loadRoleData(session, profile)}
          onNotify={setStatusMessage}
          onDialLead={handleDialLeadWithAutoAssign}
        />
      )}

      {isDialerTab && (
        <DialerSection
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          activeProjects={activeProjects}
          selectedProjectId={selectedProjectId}
          teamUsers={hierarchyOnlyTeamUsers}
          leads={scopedLeads}
          callFields={callFields}
          dispositions={dispositions}
          forms={forms}
          callLogs={scopedCallLogs}
          initialDialLead={dialLeadRequest}
          onClearInitialDialLead={() => setDialLeadRequest(null)}
          onReload={() => loadRoleData(session, profile)}
          onNotify={setStatusMessage}
        />
      )}

      {activeTab === "Reports" && <ReportsSection reportData={reportData} />}

      {activeTab === "Transaction" && ADMIN_ROLES.has(profile.role) && (
        <TransactionSection
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          licenseSummary={licenseSummaryForSection}
          licenseHistory={tenantLicenseHistory}
          onReloadWorkspace={() => loadRoleData(session, profile)}
          onNotify={setStatusMessage}
        />
      )}

      {activeTab === "Profile" && (
        <ProfileSection
          key={`${profile.id}-${profile.full_name || ""}-${profile.email || ""}-${profile.phone_number || ""}-${profile.telephony_type || ""}`}
          session={session}
          profile={profile}
          teamUsers={teamUsers}
          onSaved={() => syncProfileAndTeam(session?.access_token)}
          onNotify={setStatusMessage}
        />
      )}
    </div>
  );
}"use client";
import {
  downloadLeadCsvSample,
  buildIngestCurlSample,
} from "@/lib/leadSampleHelpers";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { safeJsonFetch } from "@/lib/crmHelpers";
import { getDescendantUserIds } from "@/lib/hierarchy";
import PortalHeader from "@/app/components/PortalHeader";
import FollowUpAlertsBanner from "@/app/components/FollowUpAlertsBanner";
import TenantsSection from "@/app/components/TenantsSection";
import CampaignsSection from "@/app/components/CampaignsSection";
import FollowUpsSection from "@/app/components/FollowUpsSection";
import DialerSection from "@/app/components/DialerSection";
import ReportsSection from "@/app/components/ReportsSection";
import TeamLicensesSection from "@/app/components/TeamLicensesSection";
import ProfileSection from "@/app/components/ProfileSection";
import TransactionSection from "@/app/components/TransactionSection";

const ROLE_ACCESS = {
  super_admin: [
    "Tenants & Licenses",
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Transaction",
    "Dialer",
    "Profile",
  ],
  admin: [
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Transaction",
    "Team & Licenses",
    "Profile",
  ],
  manager: [
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Transaction",
    "Profile",
  ],
  platform_ops: ["Tenants & Licenses", "Reports", "Profile"],
  tenant_admin: [
    "Team & Licenses",
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Transaction",
    "Dialer",
    "Profile",
  ],
  supervisor: [
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Transaction",
    "Dialer",
    "Profile",
  ],
  team_leader: [
    "Reports",
    "Campaigns",
    "Follow-Ups",
    "Transaction",
    "Dialer",
    "Profile",
  ],
  agent: ["Campaigns", "Dialer", "Follow-Ups", "Profile"],
};

const DEFAULT_LANDING_TAB = {
  super_admin: "Tenants & Licenses",
  admin: "Reports",
  manager: "Reports",
  platform_ops: "Tenants & Licenses",
  tenant_admin: "Team & Licenses",
  supervisor: "Reports",
  team_leader: "Reports",
  agent: "Campaigns",
};

const ADMIN_ROLES = new Set(["super_admin", "admin", "tenant_admin"]);
const DELETE_PROJECT_ROLES = new Set(["super_admin", "tenant_admin"]);
const ARCHIVED_STATUSES = ["inactive", "archived", "closed", "completed", "disabled"];

function isArchivedStatus(status) {
  return ARCHIVED_STATUSES.includes(String(status || "active").toLowerCase());
}

function dedupeById(items = []) {
  const seen = new Set();
  const out = [];
  for (const item of items || []) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export default function HomePage() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [submittingLogin, setSubmittingLogin] = useState(false);

  const [activeTab, setActiveTab] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [dialLeadRequest, setDialLeadRequest] = useState(null);
  const [followUpSingleLeadRequest, setFollowUpSingleLeadRequest] = useState(null);

  const [tenants, setTenants] = useState([]);
  const [selectedTenantScope, setSelectedTenantScope] = useState("");

  const [teamUsers, setTeamUsers] = useState([]);
  const [tenantLicenseHistory, setTenantLicenseHistory] = useState([]);
  const [licenseInfo, setLicenseInfo] = useState({
    used: 0,
    max: 0,
    remaining: 0,
    overCapacity: 0,
  });

  const [allProjects, setAllProjects] = useState([]);
  const [projectsCountAll, setProjectsCountAll] = useState(0);
  const [campaignMembers, setCampaignMembers] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [callFields, setCallFields] = useState([]);
  const [dispositions, setDispositions] = useState([]);
  const [forms, setForms] = useState([]);
  const [leads, setLeads] = useState([]);
  const [callLogs, setCallLogs] = useState([]);

  const [reportData, setReportData] = useState({
    summary: {
      total_calls: 0,
      connected_calls: 0,
      avg_duration_seconds: 0,
      total_leads: 0,
      scheduled_followups: 0,
    },
    dispositions: {},
    lead_statuses: {},
    recent_calls: [],
  });

  const selectedTenantScopeRef = useRef("");
  const selectedProjectIdRef = useRef("");
  const hydratedOnceRef = useRef(false);

  useEffect(() => {
    selectedTenantScopeRef.current = selectedTenantScope;
  }, [selectedTenantScope]);

  useEffect(() => {
    selectedProjectIdRef.current = selectedProjectId;
  }, [selectedProjectId]);

  const allowedTabs = useMemo(
    () =>
      profile?.role
        ? ROLE_ACCESS[profile.role] || ["Campaigns", "Dialer", "Follow-Ups", "Profile"]
        : [],
    [profile?.role]
  );

  // Recursive downline IDs (self + direct/indirect reports_to)
  const hierarchyUserIds = useMemo(() => {
    if (!profile?.id) return new Set();
    return getDescendantUserIds(teamUsers || [], profile.id);
  }, [profile?.id, teamUsers]);

  // Self + direct/indirect subordinates only (excludes uplines like Admin/SV and other teams' agents)
  const hierarchyOnlyTeamUsers = useMemo(() => {
    if (!profile?.id) return [];
    if (ADMIN_ROLES.has(profile.role)) return teamUsers || [];
    return (teamUsers || []).filter((u) => hierarchyUserIds.has(String(u.id)));
  }, [profile, teamUsers, hierarchyUserIds]);

  // Campaigns where caller or anyone in their reporting downline is mapped in campaign_members
  const memberCampaignIdsForUser = useMemo(() => {
    if (!profile?.id || ADMIN_ROLES.has(profile.role)) return null;
    const ids = new Set(
      (campaignMembers || [])
        .filter((m) => hierarchyUserIds.has(String(m.user_id)))
        .map((m) => String(m.project_id || m.campaign_id))
        .filter(Boolean)
    );
    for (const l of leads || []) {
      if (l.assigned_to && hierarchyUserIds.has(String(l.assigned_to)) && l.project_id) {
        ids.add(String(l.project_id));
      }
    }
    return ids;
  }, [profile, campaignMembers, leads, hierarchyUserIds]);

  const visibleAllProjects = useMemo(() => {
    const base = dedupeById(allProjects || []).map((p) => ({
      ...p,
      hide_phone_numbers: Boolean(p?.hide_phone_numbers),
    }));
    if (!profile?.id) return [];
    if (ADMIN_ROLES.has(profile.role)) {
      return base;
    }
    if (!memberCampaignIdsForUser || memberCampaignIdsForUser.size === 0) {
      return [];
    }
    return base.filter((p) => memberCampaignIdsForUser.has(String(p.id)));
  }, [allProjects, profile, memberCampaignIdsForUser]);

  const activeProjects = useMemo(
    () => visibleAllProjects.filter((p) => !isArchivedStatus(p.status)),
    [visibleAllProjects]
  );

  useEffect(() => {
    if (!profile?.id) return;
    const pool = activeProjects.length > 0 ? activeProjects : visibleAllProjects;
    if (pool.length === 0) {
      if (selectedProjectIdRef.current) {
        selectedProjectIdRef.current = "";
        setSelectedProjectId("");
      }
      return;
    }
    const stillValid = pool.some(
      (p) => String(p.id) === String(selectedProjectIdRef.current)
    );
    if (!stillValid) {
      const nextId = pool[0].id;
      selectedProjectIdRef.current = nextId;
      setSelectedProjectId(nextId);
    }
  }, [profile?.id, activeProjects, visibleAllProjects]);

  // Includes leads assigned to downline + unassigned leads in campaigns where caller/downline is a campaign member
  const scopedLeads = useMemo(() => {
    const uniqueLeads = dedupeById(leads || []);
    if (!profile?.id || ADMIN_ROLES.has(profile.role)) return uniqueLeads;
    const allowedIds = memberCampaignIdsForUser;
    return uniqueLeads.filter((l) => {
      if (l.assigned_to && hierarchyUserIds.has(String(l.assigned_to))) return true;
      if (
        !l.assigned_to &&
        allowedIds &&
        allowedIds.size > 0 &&
        l.project_id &&
        allowedIds.has(String(l.project_id))
      ) {
        return true;
      }
      return false;
    });
  }, [leads, profile, memberCampaignIdsForUser, hierarchyUserIds]);

  const scopedCallLogs = useMemo(() => dedupeById(callLogs || []), [callLogs]);

  const licenseSummaryForSection = useMemo(
    () => ({
      total_seats: licenseInfo.max,
      used_seats: licenseInfo.used,
      available_seats: licenseInfo.remaining,
      over_capacity: licenseInfo.overCapacity,
    }),
    [licenseInfo]
  );

  const syncProfileAndTeam = useCallback(
    async (token) => {
      let activeToken = token || session?.access_token;
      if (!activeToken) {
        const { data } = await supabase.auth.getSession();
        if (data?.session) {
          setSession(data.session);
          activeToken = data.session.access_token;
        }
      }
      if (!activeToken) return;

      const [profRes, usersRes] = await Promise.all([
        safeJsonFetch("/api/profile", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${activeToken}` },
        }),
        safeJsonFetch("/api/tenant/users", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${activeToken}` },
        }),
      ]);

      if (profRes.ok && profRes.data?.profile) {
        setProfile({ ...profRes.data.profile });
      }
      if (usersRes.ok) {
        const usersList = dedupeById(usersRes.data?.users || []);
        setTeamUsers(usersList);
        const activeSeats =
          usersRes.data?.active_seats ?? usersRes.data?.tenant?.max_licenses ?? 0;
        const used = usersRes.data?.used_licenses ?? 0;
        setLicenseInfo({
          used,
          max: activeSeats,
          remaining: Math.max(0, activeSeats - used),
          overCapacity: Math.max(0, used - activeSeats),
        });
      }
    },
    [session?.access_token]
  );

  const loadCampaignMembers = useCallback(
    async (token, currentProfile, tenantScope = "") => {
      if (!token) return;
      try {
        const params = new URLSearchParams();
        const targetTenant =
          currentProfile?.role === "super_admin"
            ? tenantScope
            : currentProfile?.tenant_id;
        if (targetTenant) params.set("tenant_id", targetTenant);
        const qs = params.toString() ? `?${params.toString()}` : "";

        const res = await safeJsonFetch(`/api/campaigns/members${qs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok && Array.isArray(res.data?.members)) {
          setCampaignMembers(dedupeById(res.data.members));
        }
      } catch {
        // Ignore if optional campaign_members endpoint is not present
      }
    },
    []
  );

  const loadCampaignAndLeadsData = useCallback(
    async (token, currentProfile, projectId = "", tenantScope = "") => {
      const configParams = new URLSearchParams();
      if (projectId) configParams.set("project_id", projectId);
      if (currentProfile.role === "super_admin" && tenantScope) {
        configParams.set("tenant_id", tenantScope);
      }
      const cfgQs = configParams.toString() ? `?${configParams.toString()}` : "";

      const leadsParams = new URLSearchParams();
      if (currentProfile.role === "super_admin" && tenantScope) {
        leadsParams.set("tenant_id", tenantScope);
      }
      const leadsQs = leadsParams.toString() ? `?${leadsParams.toString()}` : "";

      const [cfgRes, leadsRes, callsRes, repRes] = await Promise.all([
        safeJsonFetch(`/api/call-config${cfgQs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }),
        safeJsonFetch(`/api/leads${leadsQs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }),
        safeJsonFetch(`/api/calls${leadsQs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }),
        safeJsonFetch(`/api/reports${cfgQs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      if (cfgRes.ok) {
        setCallFields(dedupeById(cfgRes.data?.call_fields || []));
        setDispositions(dedupeById(cfgRes.data?.dispositions || []));
        setForms(dedupeById(cfgRes.data?.forms || []));
      }
      if (leadsRes.ok) setLeads(dedupeById(leadsRes.data?.leads || []));
      if (callsRes.ok) setCallLogs(dedupeById(callsRes.data?.calls || []));
      if (repRes.ok) {
        setReportData((prev) => ({
          summary: repRes.data?.summary || prev.summary,
          dispositions: repRes.data?.dispositions || {},
          lead_statuses: repRes.data?.lead_statuses || {},
          recent_calls: dedupeById(repRes.data?.recent_calls || []),
        }));
      }
    },
    []
  );

  const loadRoleData = useCallback(
    async (
      currentSession,
      currentProfile,
      overrideTenantScope = null,
      forceLandingTab = false
    ) => {
      if (!currentSession?.access_token || !currentProfile?.role) return;
      const token = currentSession.access_token;
      const role = currentProfile.role;

      let tenantScope =
        overrideTenantScope !== null
          ? overrideTenantScope
          : selectedTenantScopeRef.current;

      const tabs = ROLE_ACCESS[role] || ["Campaigns", "Dialer", "Follow-Ups", "Profile"];
      const landingTab = DEFAULT_LANDING_TAB[role] || tabs[0];
      setActiveTab((prev) =>
        !forceLandingTab && prev && tabs.includes(prev) ? prev : landingTab
      );

      let loadedTenants = [];
      if (["super_admin", "platform_ops"].includes(role)) {
        const tRes = await safeJsonFetch("/api/admin/tenants", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (tRes.ok) {
          loadedTenants = dedupeById(tRes.data?.tenants || []);
          setTenants(loadedTenants);
          if (role === "super_admin" && !tenantScope && loadedTenants[0]?.id) {
            tenantScope = loadedTenants[0].id;
            selectedTenantScopeRef.current = tenantScope;
            setSelectedTenantScope(tenantScope);
          }
        }
      }

      await loadCampaignMembers(token, currentProfile, tenantScope);

      if (currentProfile.tenant_id) {
        const uRes = await safeJsonFetch("/api/tenant/users", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (uRes.ok) {
          const activeSeats =
            uRes.data?.active_seats ?? uRes.data?.tenant?.max_licenses ?? 0;
          const used = uRes.data?.used_licenses ?? 0;
          const usersList = dedupeById(uRes.data?.users || []);
          setTeamUsers(usersList);
          setTenantLicenseHistory(dedupeById(uRes.data?.license_periods || []));
          setLicenseInfo({
            used,
            max: activeSeats,
            remaining: Math.max(0, activeSeats - used),
            overCapacity: Math.max(0, used - activeSeats),
          });
          const refreshedSelf = usersList.find((u) => u.id === currentProfile.id);
          if (refreshedSelf) {
            setProfile((prev) => ({ ...(prev || {}), ...refreshedSelf }));
          }
        }
      }

      if (role !== "platform_ops") {
        const effectiveScope =
          tenantScope ||
          (role === "super_admin" ? loadedTenants[0]?.id || "" : "");
        const pUrl =
          role === "super_admin" && effectiveScope
            ? `/api/projects?tenant_id=${encodeURIComponent(effectiveScope)}`
            : "/api/projects";
        const pRes = await safeJsonFetch(pUrl, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (pRes.ok) {
          const allProj = dedupeById(pRes.data?.projects || []).map((p) => ({
            ...p,
            hide_phone_numbers: Boolean(p?.hide_phone_numbers),
          }));
          setProjectsCountAll(allProj.length);
          setAllProjects(allProj);

          const onlyActive = allProj.filter((p) => !isArchivedStatus(p.status));
          const currentProj = selectedProjectIdRef.current;
          const activeProj =
            currentProj && allProj.some((p) => p.id === currentProj)
              ? currentProj
              : onlyActive[0]?.id || allProj[0]?.id || "";
          selectedProjectIdRef.current = activeProj;
          setSelectedProjectId(activeProj);

          await loadCampaignAndLeadsData(
            token,
            currentProfile,
            activeProj,
            role === "super_admin" ? effectiveScope : ""
          );
        }
      } else {
        const repRes = await safeJsonFetch("/api/reports", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (repRes.ok) {
          setReportData((prev) => ({
            summary: repRes.data?.summary || prev.summary,
            dispositions: repRes.data?.dispositions || {},
            lead_statuses: repRes.data?.lead_statuses || {},
            recent_calls: dedupeById(repRes.data?.recent_calls || []),
          }));
        }
      }
    },
    [loadCampaignAndLeadsData, loadCampaignMembers]
  );

  useEffect(() => {
    if (session?.access_token && profile?.id && activeTab === "Campaigns") {
      loadCampaignMembers(
        session.access_token,
        profile,
        selectedTenantScopeRef.current
      );
    }
  }, [activeTab, session?.access_token, profile, loadCampaignMembers]);

  const hydrateSession = useCallback(
    async (forceLandingTab = false) => {
      setLoading(true);
      setStatusMessage("");
      try {
        const { data } = await supabase.auth.getSession();
        const currentSession = data?.session || null;
        if (!currentSession?.user) {
          setSession(null);
          setProfile(null);
          return;
        }

        const { data: prof, error } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", currentSession.user.id)
          .maybeSingle();

        if (error || !prof) {
          setSession(null);
          setProfile(null);
          setStatusMessage(error?.message || "Profile not found.");
          return;
        }

        const seatCheck = await safeJsonFetch("/api/auth/check-seat", {
          headers: { Authorization: `Bearer ${currentSession.access_token}` },
        });

        if (!seatCheck.ok || seatCheck.data?.allowed === false) {
          await supabase.auth.signOut();
          setSession(null);
          setProfile(null);
          setAuthError(
            seatCheck.data?.error ||
              "Login blocked: please verify your email or check your active seat license."
          );
          return;
        }

        setSession(currentSession);
        setProfile(prof);
        await loadRoleData(currentSession, prof, null, forceLandingTab);
      } catch (err) {
        setStatusMessage(err?.message || "Failed to load session");
      } finally {
        setLoading(false);
      }
    },
    [loadRoleData]
  );

  useEffect(() => {
    if (!hydratedOnceRef.current) {
      hydratedOnceRef.current = true;
      hydrateSession(true);
    }

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        if (nextSession?.user) {
          setSession(nextSession);
        } else {
          hydratedOnceRef.current = false;
          setSession(null);
          setProfile(null);
          setActiveTab("");
          setLoading(false);
        }
      }
    );
    return () => listener?.subscription?.unsubscribe();
  }, [hydrateSession]);

  const handleDialLeadWithAutoAssign = useCallback(
    async (lead) => {
      if (!lead) return;
      let targetLead = lead;

      if (profile?.role === "agent" && profile?.id && !lead.assigned_to) {
        targetLead = { ...lead, assigned_to: profile.id };
        setLeads((prev) =>
          (prev || []).map((item) =>
            item.id === lead.id ? { ...item, assigned_to: profile.id } : item
          )
        );

        if (session?.access_token) {
          await safeJsonFetch("/api/leads", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              lead_ids: [lead.id],
              assigned_to: profile.id,
            }),
          });
        }
        setStatusMessage(
          `Lead "${lead.name || lead.phone}" allocated to you (${
            profile.full_name || profile.email
          }).`
        );
      }

      setDialLeadRequest(targetLead);
      setActiveTab("Dialer");
    },
    [profile, session?.access_token]
  );

  const handleOpenFollowUpLead = useCallback(
    async (lead) => {
      if (!lead) return;
      let targetLead = lead;

      if (profile?.role === "agent" && profile?.id && !lead.assigned_to) {
        targetLead = { ...lead, assigned_to: profile.id };
        setLeads((prev) =>
          (prev || []).map((item) =>
            item.id === lead.id ? { ...item, assigned_to: profile.id } : item
          )
        );

        if (session?.access_token) {
          await safeJsonFetch("/api/leads", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              lead_ids: [lead.id],
              assigned_to: profile.id,
            }),
          });
        }
      }

      if (
        targetLead.project_id &&
        String(targetLead.project_id) !== String(selectedProjectIdRef.current) &&
        session?.access_token
      ) {
        selectedProjectIdRef.current = targetLead.project_id;
        setSelectedProjectId(targetLead.project_id);
        await loadCampaignAndLeadsData(
          session.access_token,
          profile,
          targetLead.project_id,
          profile?.role === "super_admin" ? selectedTenantScopeRef.current : ""
        );
      }

      setFollowUpSingleLeadRequest(targetLead);
      if (allowedTabs.includes("Campaigns")) {
        setActiveTab("Campaigns");
      } else if (allowedTabs.includes("Follow-Ups")) {
        setActiveTab("Follow-Ups");
      }
    },
    [allowedTabs, loadCampaignAndLeadsData, profile, session?.access_token]
  );

  async function handleLogin(e) {
    e.preventDefault();
    setAuthError("");
    setStatusMessage("");
    setSubmittingLogin(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        setAuthError(error.message);
        return;
      }
      hydratedOnceRef.current = true;
      await hydrateSession(true);
    } finally {
      setSubmittingLogin(false);
    }
  }

  if (loading) {
    return (
      <div
        style={{ padding: 24, fontFamily: "system-ui, -apple-system, sans-serif" }}
      >
        Loading workspace...
      </div>
    );
  }

  if (!session || !profile) {
    return (
      <div
        style={{
          maxWidth: 400,
          margin: "64px auto",
          padding: 24,
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          background: "#ffffff",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        <h2 style={{ marginTop: 0 }}>📞 S2C Telecalling CRM</h2>
        <form onSubmit={handleLogin} style={{ display: "grid", gap: 12 }}>
          <input
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
            }}
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              border: "1px solid #cbd5e1",
            }}
          />
          <button
            type="submit"
            disabled={submittingLogin}
            style={{
              padding: "9px 14px",
              borderRadius: 6,
              border: "1px solid #1d4ed8",
              background: "#2563eb",
              color: "#ffffff",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {submittingLogin ? "Signing In..." : "Sign In"}
          </button>
        </form>
        {authError && (
          <p style={{ color: "#b91c1c", marginTop: 12, fontSize: 13 }}>
            {authError}
          </p>
        )}
        {statusMessage && (
          <p style={{ color: "#b91c1c", marginTop: 12, fontSize: 13 }}>
            {statusMessage}
          </p>
        )}
      </div>
    );
  }

  const isCampaignTab = ["Campaigns", "Settings / Rules"].includes(activeTab);
  const isDialerTab = activeTab === "Dialer";
  const canDeleteProject = DELETE_PROJECT_ROLES.has(profile.role);

  return (
    <div
      style={{
        maxWidth: 1240,
        margin: "24px auto",
        padding: 16,
        fontFamily: "system-ui, -apple-system, sans-serif",
        color: "#0f172a",
      }}
    >
      <PortalHeader
        profile={profile}
        tabs={allowedTabs}
        activeTab={activeTab}
        onSelectTab={async (tab) => {
          setStatusMessage("");
          setActiveTab(tab);

          if (tab === "Profile" || tab === "Team & Licenses") {
            await syncProfileAndTeam(session?.access_token);
          }

          if (
            session?.access_token &&
            profile?.id &&
            ["Campaigns", "Dialer", "Follow-Ups"].includes(tab)
          ) {
            await loadCampaignMembers(
              session.access_token,
              profile,
              selectedTenantScopeRef.current
            );
            await loadCampaignAndLeadsData(
              session.access_token,
              profile,
              selectedProjectIdRef.current,
              profile.role === "super_admin" ? selectedTenantScopeRef.current : ""
            );
          }
        }}
        onSignedOut={() => {
          hydratedOnceRef.current = false;
          selectedProjectIdRef.current = "";
          setSelectedProjectId("");
          setForms([]);
          setSession(null);
          setProfile(null);
          setActiveTab("");
        }}
      />

      {statusMessage && (
        <div
          style={{
            padding: "10px 14px",
            marginBottom: 16,
            borderRadius: 8,
            background: "#f1f5f9",
            border: "1px solid #cbd5e1",
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          {statusMessage}
        </div>
      )}

      {profile.role !== "platform_ops" && (
        <div style={{ marginBottom: 16 }}>
          <FollowUpAlertsBanner
            profile={profile}
            leads={scopedLeads}
            teamUsers={hierarchyOnlyTeamUsers}
            activeProjects={visibleAllProjects}
            selectedProjectId={
              activeTab === "Follow-Ups" ? "" : selectedProjectId
            }
            onOpenFollowUpLead={handleOpenFollowUpLead}
          />
        </div>
      )}

      {activeTab === "Tenants & Licenses" &&
        ["super_admin", "platform_ops"].includes(profile.role) && (
          <TenantsSection
            session={session}
            profile={profile}
            tenants={tenants}
            onReload={() => loadRoleData(session, profile)}
            onNotify={setStatusMessage}
          />
        )}

      {activeTab === "Team & Licenses" &&
        ["admin", "tenant_admin"].includes(profile.role) && (
          <TeamLicensesSection
            session={session}
            profile={profile}
            selectedTenantScope={selectedTenantScope}
            teamUsers={teamUsers}
            licenseSummary={licenseSummaryForSection}
            licenseHistory={tenantLicenseHistory}
            onReload={() => loadRoleData(session, profile)}
            onNotify={setStatusMessage}
          />
        )}

      {isCampaignTab && (
        <CampaignsSection
          session={session}
          profile={profile}
          tenants={tenants}
          teamUsers={hierarchyOnlyTeamUsers}
          campaignMembers={campaignMembers}
          canDeleteProject={canDeleteProject}
          selectedTenantScope={selectedTenantScope}
          onChangeTenantScope={async (nextTenant) => {
            selectedTenantScopeRef.current = nextTenant;
            setSelectedTenantScope(nextTenant);
            await loadRoleData(session, profile, nextTenant);
          }}
          activeProjects={activeProjects}
          allProjects={visibleAllProjects}
          selectedProjectId={selectedProjectId}
          onSelectProject={async (nextProj) => {
            selectedProjectIdRef.current = nextProj;
            setSelectedProjectId(nextProj);
            await loadCampaignAndLeadsData(
              session.access_token,
              profile,
              nextProj,
              profile.role === "super_admin"
                ? selectedTenantScopeRef.current
                : ""
            );
          }}
          projectsCountAll={
            ADMIN_ROLES.has(profile.role)
              ? projectsCountAll
              : visibleAllProjects.length
          }
          callFields={callFields}
          dispositions={dispositions}
          forms={forms}
          leads={scopedLeads}
          callLogs={scopedCallLogs}
          initialCallLead={followUpSingleLeadRequest}
          onClearInitialCallLead={() => setFollowUpSingleLeadRequest(null)}
          onReloadAll={() => loadRoleData(session, profile)}
          onNotify={setStatusMessage}
          onDialLead={handleDialLeadWithAutoAssign}
          downloadLeadCsvSample={downloadLeadCsvSample}
          buildIngestCurlSample={buildIngestCurlSample}
        />
      )}

      {activeTab === "Follow-Ups" && (
        <FollowUpsSection
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          activeProjects={visibleAllProjects}
          teamUsers={hierarchyOnlyTeamUsers}
          leads={scopedLeads}
          dispositions={dispositions}
          forms={forms}
          callFields={callFields}
          onReload={() => loadRoleData(session, profile)}
          onNotify={setStatusMessage}
          onDialLead={handleDialLeadWithAutoAssign}
        />
      )}

      {isDialerTab && (
        <DialerSection
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          activeProjects={activeProjects}
          selectedProjectId={selectedProjectId}
          teamUsers={hierarchyOnlyTeamUsers}
          leads={scopedLeads}
          callFields={callFields}
          dispositions={dispositions}
          forms={forms}
          callLogs={scopedCallLogs}
          initialDialLead={dialLeadRequest}
          onClearInitialDialLead={() => setDialLeadRequest(null)}
          onReload={() => loadRoleData(session, profile)}
          onNotify={setStatusMessage}
        />
      )}

      {activeTab === "Reports" && <ReportsSection reportData={reportData} />}

      {activeTab === "Profile" && (
        <ProfileSection
          key={`${profile.id}-${profile.full_name || ""}-${profile.email || ""}-${profile.phone_number || ""}-${profile.telephony_type || ""}`}
          session={session}
          profile={profile}
          teamUsers={teamUsers}
          onSaved={() => syncProfileAndTeam(session?.access_token)}
          onNotify={setStatusMessage}
        />
      )}
    </div>
  );
}
