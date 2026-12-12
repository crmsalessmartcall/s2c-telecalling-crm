"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { safeJsonFetch } from "@/lib/crmHelpers";
import {
  canRoleBeAllocatedLeads,
  canRoleMakeCalls,
  canRoleSeeFollowUpAlerts,
  getDescendantUserIds,
  isTenantAdminRole,
} from "@/lib/hierarchy";
import {
  GLOBAL_STAFF_ROLES,
  hasPermission,
  isGlobalStaffProfile,
} from "@/lib/accessControl";
import {
  downloadLeadCsvSample,
  buildIngestCurlSample,
} from "@/lib/leadSampleHelpers";
import PortalHeader from "@/app/components/PortalHeader";
import FollowUpAlertsBanner from "@/app/components/FollowUpAlertsBanner";
import AccountSetupSection from "@/app/components/AccountSetupSection";
import CampaignsSection from "@/app/components/CampaignsSection";
import ProspectBrowseSection from "@/app/components/prospects/ProspectBrowseSection";
import FollowUpsSection from "@/app/components/FollowUpsSection";
import DialerSection from "@/app/components/DialerSection";
import ReportsSection from "@/app/components/ReportsSection";
import { registerCampaignStatuses } from "@/lib/dispositionConfig";
import ProfileSection from "@/app/components/ProfileSection";

export const ALL_WORKSPACE_TABS = [
  "Account Setup",
  "Reports",
  "Campaigns",
  "Prospects",
  "Follow-Ups",
  "Dialer",
  "Profile",
];

export const ROLE_DEFAULT_TABS = {
  super_admin: [
    "Account Setup",
    "Reports",
    "Campaigns",
    "Prospects",
    "Follow-Ups",
    "Dialer",
    "Profile",
  ],
  admin: [
    "Account Setup",
    "Reports",
    "Campaigns",
    "Prospects",
    "Follow-Ups",
    "Profile",
  ],
  tenant_admin: [
    "Account Setup",
    "Reports",
    "Campaigns",
    "Prospects",
    "Follow-Ups",
    "Profile",
  ],
  billing: ["Account Setup", "Reports", "Profile"],
  support: ["Reports", "Campaigns", "Prospects", "Profile"],
  noc: ["Reports", "Campaigns", "Prospects", "Profile"],
  provisioning: ["Account Setup", "Campaigns", "Profile"],
  manager: ["Reports", "Campaigns", "Prospects", "Follow-Ups", "Profile"],
  platform_ops: ["Account Setup", "Reports", "Profile"],
  supervisor: [
    "Reports",
    "Campaigns",
    "Prospects",
    "Follow-Ups",
    "Dialer",
    "Profile",
  ],
  team_leader: [
    "Reports",
    "Campaigns",
    "Prospects",
    "Follow-Ups",
    "Dialer",
    "Profile",
  ],
  agent: ["Reports", "Campaigns", "Prospects", "Dialer", "Follow-Ups", "Profile"],
};

const DEFAULT_LANDING_TAB = {
  super_admin: "Account Setup",
  admin: "Account Setup",
  tenant_admin: "Reports",
  billing: "Account Setup",
  support: "Reports",
  noc: "Reports",
  provisioning: "Account Setup",
  manager: "Reports",
  platform_ops: "Account Setup",
  supervisor: "Reports",
  team_leader: "Reports",
  agent: "Campaigns",
};

const ADMIN_ROLES = new Set([
  "super_admin",
  "admin",
  "tenant_admin",
  "billing",
  "support",
  "noc",
  "provisioning",
  "platform_ops",
]);

const REPORTING_ROLES = new Set([
  "super_admin",
  "admin",
  "tenant_admin",
  "supervisor",
  "team_leader",
  "team_lead",
  "agent",
  "manager",
  "billing",
  "support",
  "noc",
  "platform_ops",
]);

const SINGLE_SESSION_ROLES = new Set([
  "agent",
  "supervisor",
  "team_lead",
  "team_leader",
  "tl",
]);

const SESSION_TOKEN_KEY = "s2c_active_session_token";
const LAST_ACTIVITY_KEY = "s2c_last_user_activity_ms";
const DELETE_PROJECT_ROLES = new Set(["super_admin", "tenant_admin"]);
const ARCHIVED_STATUSES = [
  "inactive",
  "archived",
  "closed",
  "completed",
  "disabled",
];

function isSingleSessionRole(role) {
  return SINGLE_SESSION_ROLES.has(String(role || "").trim().toLowerCase());
}

function isDocumentHidden() {
  return typeof document !== "undefined" && Boolean(document.hidden);
}

function getDeviceSummary() {
  if (typeof navigator === "undefined") return "Browser";
  const ua = navigator.userAgent || "";
  const isMobile = /Android|iPhone|iPad|Mobile/i.test(ua);
  const browser = /Edg/i.test(ua)
    ? "Edge"
    : /Chrome/i.test(ua)
    ? "Chrome"
    : /Firefox/i.test(ua)
    ? "Firefox"
    : /Safari/i.test(ua)
    ? "Safari"
    : "Browser";
  return `${isMobile ? "Mobile" : "Desktop"} (${browser})`;
}

// The /api/auth/session route verifies WHO is calling from the login token, so
// every call to it must carry "Authorization: Bearer <access_token>".
async function getAuthHeaders() {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

async function registerUserSession(userId, role) {
  if (!userId) return null;
  const res = await safeJsonFetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
    body: JSON.stringify({
      action: "register",
      user_id: userId,
      device_info: getDeviceSummary(),
    }),
  });
  const data = res?.data || {};
  if (data?.session_token && typeof window !== "undefined") {
    window.sessionStorage.setItem(SESSION_TOKEN_KEY, data.session_token);
    window.localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
  }
  if (isSingleSessionRole(role)) {
    await supabase.auth.signOut({ scope: "others" }).catch(() => {});
  }
  return data;
}

async function notifySessionLogout(userId, reason = "manual") {
  if (typeof window === "undefined") return;
  const token = window.sessionStorage.getItem(SESSION_TOKEN_KEY);
  window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
  window.localStorage.removeItem(LAST_ACTIVITY_KEY);
  if (!userId) return;
  const authHeaders = await getAuthHeaders();
  await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    keepalive: true,
    body: JSON.stringify({
      action: "logout",
      user_id: userId,
      session_token: token || "",
      logout_reason: reason,
      status: reason === "inactivity" ? "inactivity_logout" : "logged_out",
    }),
  }).catch(() => {});
}

class SectionErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { errorMessage: "" };
  }

  static getDerivedStateFromError(error) {
    return { errorMessage: error?.message || "Failed to render section." };
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div
          style={{
            padding: 16,
            borderRadius: 10,
            border: "1px solid #fecaca",
            background: "#fef2f2",
            color: "#991b1b",
            fontSize: 13,
          }}
        >
          <strong>Section Render Error:</strong> {this.state.errorMessage}
        </div>
      );
    }
    return this.props.children;
  }
}

export function resolveVisibleTabsForProfile(prof) {
  if (!prof?.role) {
    return ["Reports", "Campaigns", "Prospects", "Dialer", "Follow-Ups", "Profile"];
  }
  const normalizedRole = String(prof.role || "").trim().toLowerCase();
  const baseTabs = ROLE_DEFAULT_TABS[normalizedRole] || [
    "Reports",
    "Campaigns",
    "Prospects",
    "Dialer",
    "Follow-Ups",
    "Profile",
  ];

  const customVisible = Array.isArray(prof?.visible_tabs)
    ? prof.visible_tabs
    : Array.isArray(prof?.permissions?.visible_tabs)
    ? prof.permissions.visible_tabs
    : null;

  const customHidden = Array.isArray(prof?.hidden_tabs)
    ? new Set(prof.hidden_tabs)
    : Array.isArray(prof?.permissions?.hidden_tabs)
    ? new Set(prof.permissions.hidden_tabs)
    : new Set();

  let resolved = customVisible
    ? ALL_WORKSPACE_TABS.filter((t) => customVisible.includes(t))
    : [...baseTabs];

  if (
    normalizedRole === "agent" &&
    !resolved.includes("Reports") &&
    !customHidden.has("Reports")
  ) {
    resolved.unshift("Reports");
  }

  if (customHidden.size > 0) {
    resolved = resolved.filter((t) => !customHidden.has(t));
  }

  if (isTenantAdminRole(normalizedRole)) {
    resolved = resolved.filter((t) => t !== "Dialer");
  }

  if (normalizedRole === "super_admin" && !resolved.includes("Account Setup")) {
    resolved.unshift("Account Setup");
  }

  return resolved.length > 0 ? resolved : ["Profile"];
}

function isArchivedStatus(status) {
  return ARCHIVED_STATUSES.includes(
    String(status || "active").trim().toLowerCase()
  );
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

function computeBillableUsedSeats(users = [], fallbackUsed = 0) {
  const list = Array.isArray(users) ? users : [];
  if (list.length === 0) return Math.max(0, Number(fallbackUsed || 0));
  return list.filter(
    (u) =>
      (u.status || "active") === "active" &&
      String(u.role || "").toLowerCase() !== "tenant_admin" &&
      String(u.role || "").toLowerCase() !== "super_admin"
  ).length;
}

async function getBearerToken(explicitToken, fallbackSessionToken = "") {
  if (explicitToken) return explicitToken;
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token || fallbackSessionToken || "";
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
  const [followUpSingleLeadRequest, setFollowUpSingleLeadRequest] =
    useState(null);

  const [dismissedExpiryAlert, setDismissedExpiryAlert] = useState(false);
  const [accountSetupSubTabRequest, setAccountSetupSubTabRequest] =
    useState("");

  const [tenantInactivityMinutes, setTenantInactivityMinutes] = useState(15);
  const [reportsWallboardMode, setReportsWallboardMode] = useState(false);
  const [idleWarningSecondsLeft, setIdleWarningSecondsLeft] = useState(null);

  const [tenants, setTenants] = useState([]);
  const [selectedTenantScope, setSelectedTenantScope] = useState("");

  const [teamUsers, setTeamUsers] = useState([]);
  const [globalStaffUsers, setGlobalStaffUsers] = useState([]);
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
  const [smsTemplates, setSmsTemplates] = useState([]);
  const [leads, setLeads] = useState([]);
  const [allCampaignStatuses, setAllCampaignStatuses] = useState([]);
  const [callLogs, setCallLogs] = useState([]);

  const [reportData, setReportData] = useState({
    summary: {
      total_calls: 0,
      unique_calls: 0,
      connected_calls: 0,
      avg_duration_seconds: 0,
      total_leads: 0,
      scheduled_followups: 0,
    },
    dispositions: {},
    lead_statuses: {},
    source_breakdown: [],
    session_logs: [],
    recent_calls: [],
  });

  const sessionRef = useRef(null);
  const profileRef = useRef(null);
  const selectedTenantScopeRef = useRef("");
  const selectedProjectIdRef = useRef("");
  const hydratedOnceRef = useRef(false);
  const lastActivityMsRef = useRef(Date.now());
  const loggingOutDueToIdleRef = useRef(false);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  useEffect(() => {
    selectedTenantScopeRef.current = selectedTenantScope;
  }, [selectedTenantScope]);

  useEffect(() => {
    selectedProjectIdRef.current = selectedProjectId;
  }, [selectedProjectId]);

  const effectiveInactivityMinutes = useMemo(() => {
    const userOverride = Number(profile?.inactivity_timeout_minutes || 0);
    if (userOverride >= 1) return userOverride;
    const tenantDefault = Number(tenantInactivityMinutes || 0);
    if (tenantDefault >= 1) return tenantDefault;
    return 15;
  }, [profile?.inactivity_timeout_minutes, tenantInactivityMinutes]);

  const isWallboardKeepAliveActive =
    activeTab === "Reports" && reportsWallboardMode;

  useEffect(() => {
    if (activeTab !== "Reports" && reportsWallboardMode) {
      setReportsWallboardMode(false);
    }
  }, [activeTab, reportsWallboardMode]);

  const recordUserActivity = useCallback(() => {
    const now = Date.now();
    lastActivityMsRef.current = now;
    setIdleWarningSecondsLeft((prev) => (prev !== null ? null : prev));
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
    }
  }, []);

  const performIdleAutoLogout = useCallback(async (timeoutMins) => {
    if (loggingOutDueToIdleRef.current) return;
    loggingOutDueToIdleRef.current = true;
    const uid = profileRef.current?.id || sessionRef.current?.user?.id;
    try {
      await notifySessionLogout(uid, "inactivity");
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
    } finally {
      hydratedOnceRef.current = false;
      sessionRef.current = null;
      profileRef.current = null;
      selectedProjectIdRef.current = "";
      setSelectedProjectId("");
      setFollowUpSingleLeadRequest(null);
      setDialLeadRequest(null);
      setReportsWallboardMode(false);
      setIdleWarningSecondsLeft(null);
      setSmsTemplates([]);
      setSession(null);
      setProfile(null);
      setActiveTab("");
      setAuthError(
        `You were automatically logged out after ${timeoutMins} minute(s) of inactivity.`
      );
      loggingOutDueToIdleRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!session?.user || !profile?.id) return;

    const timeoutMs = effectiveInactivityMinutes * 60 * 1000;
    const warningWindowMs = Math.min(60 * 1000, Math.floor(timeoutMs / 3));

    const activityEvents = [
      "mousedown",
      "mousemove",
      "keydown",
      "scroll",
      "touchstart",
      "click",
    ];

    let lastThrottleMs = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - lastThrottleMs < 2000) return;
      lastThrottleMs = now;
      recordUserActivity();
    };

    for (const ev of activityEvents) {
      window.addEventListener(ev, onActivity, { passive: true });
    }

    const onStorageSync = (e) => {
      if (e.key === LAST_ACTIVITY_KEY && e.newValue) {
        const parsed = Number(e.newValue);
        if (!Number.isNaN(parsed) && parsed > lastActivityMsRef.current) {
          lastActivityMsRef.current = parsed;
          setIdleWarningSecondsLeft(null);
        }
      }
    };
    window.addEventListener("storage", onStorageSync);

    const idleInterval = window.setInterval(() => {
      if (isDocumentHidden() && !isWallboardKeepAliveActive) {
        return;
      }

      if (isWallboardKeepAliveActive) {
        lastActivityMsRef.current = Date.now();
        setIdleWarningSecondsLeft(null);
        return;
      }

      const stored =
        typeof window !== "undefined"
          ? Number(window.localStorage.getItem(LAST_ACTIVITY_KEY) || 0)
          : 0;
      const latestActivity = Math.max(lastActivityMsRef.current, stored || 0);
      const idleMs = Date.now() - latestActivity;
      const remainingMs = timeoutMs - idleMs;

      if (remainingMs <= 0) {
        window.clearInterval(idleInterval);
        performIdleAutoLogout(effectiveInactivityMinutes);
      } else if (remainingMs <= warningWindowMs) {
        setIdleWarningSecondsLeft(Math.max(1, Math.ceil(remainingMs / 1000)));
      } else {
        setIdleWarningSecondsLeft(null);
      }
    }, 1000);

    const heartbeatInterval = window.setInterval(() => {
      if (isDocumentHidden() && !isWallboardKeepAliveActive) return;
      const uid = profileRef.current?.id;
      const token =
        typeof window !== "undefined"
          ? window.sessionStorage.getItem(SESSION_TOKEN_KEY)
          : "";
      if (!uid || !token) return;
      const idleMs = Date.now() - lastActivityMsRef.current;
      if (isWallboardKeepAliveActive || idleMs < timeoutMs) {
        getAuthHeaders()
          .then((authHeaders) =>
            fetch("/api/auth/session", {
              method: "POST",
              headers: { "Content-Type": "application/json", ...authHeaders },
              body: JSON.stringify({
                action: "heartbeat",
                user_id: uid,
                session_token: token,
              }),
            })
          )
          .catch(() => {});
      }
    }, 45000);

    return () => {
      for (const ev of activityEvents) {
        window.removeEventListener(ev, onActivity);
      }
      window.removeEventListener("storage", onStorageSync);
      window.clearInterval(idleInterval);
      window.clearInterval(heartbeatInterval);
    };
  }, [
    session?.user,
    profile?.id,
    effectiveInactivityMinutes,
    isWallboardKeepAliveActive,
    recordUserActivity,
    performIdleAutoLogout,
  ]);

  const isGlobalStaff = useMemo(() => isGlobalStaffProfile(profile), [profile]);
  const isSuperAdmin = profile?.role === "super_admin";
  const isProvisioning = profile?.role === "provisioning";
  const isTenantAdmin = isTenantAdminRole(profile?.role);
  const userCanMakeCalls = useMemo(
    () => canRoleMakeCalls(profile?.role),
    [profile?.role]
  );
  const userCanSeeFollowUpAlerts = useMemo(
    () => canRoleSeeFollowUpAlerts(profile?.role),
    [profile?.role]
  );

  const canInspectAllTenants =
    isSuperAdmin ||
    isProvisioning ||
    profile?.role === "platform_ops" ||
    Boolean(profile?.permissions?.manage_tenants);

  const baseAllowedTabs = useMemo(
    () => resolveVisibleTabsForProfile(profile),
    [profile]
  );

  const hasZeroLicenseForTenantAdmin = useMemo(() => {
    if (profile?.role !== "tenant_admin") return false;
    return Number(licenseInfo?.max ?? 0) <= 0;
  }, [profile?.role, licenseInfo?.max]);

  const allowedTabs = useMemo(() => {
    if (hasZeroLicenseForTenantAdmin) {
      return ["Account Setup"];
    }
    return baseAllowedTabs;
  }, [hasZeroLicenseForTenantAdmin, baseAllowedTabs]);

  const greyedOutTabs = useMemo(() => {
    if (!hasZeroLicenseForTenantAdmin) return [];
    return baseAllowedTabs.filter((t) => t !== "Account Setup");
  }, [hasZeroLicenseForTenantAdmin, baseAllowedTabs]);

  useEffect(() => {
    if (!profile?.id) return;
    if (hasZeroLicenseForTenantAdmin) {
      setAccountSetupSubTabRequest("payment");
      if (activeTab !== "Account Setup") {
        setActiveTab("Account Setup");
      }
    }
  }, [profile?.id, hasZeroLicenseForTenantAdmin, activeTab]);

  useEffect(() => {
    if (isTenantAdmin && activeTab === "Dialer") {
      const fallbackTab = allowedTabs.includes("Campaigns")
        ? "Campaigns"
        : allowedTabs.includes("Prospects")
        ? "Prospects"
        : allowedTabs[0] || "Reports";
      setActiveTab(fallbackTab);
    }
  }, [isTenantAdmin, activeTab, allowedTabs]);

  useEffect(() => {
    if (!profile?.id) return;
    if (!isSingleSessionRole(profile.role)) return;

    let cancelled = false;

    async function validateSession() {
      if (cancelled || typeof window === "undefined" || isDocumentHidden())
        return;
      const token = window.sessionStorage.getItem(SESSION_TOKEN_KEY);

      if (!token) {
        const reg = await registerUserSession(profile.id, profile.role);
        if (!cancelled && reg?.previous_session_terminated && reg?.message) {
          setStatusMessage(reg.message);
        }
        return;
      }

      const res = await safeJsonFetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
        body: JSON.stringify({
          action: "validate",
          user_id: profile.id,
          session_token: token,
        }),
      });

      if (!cancelled && res?.ok && res?.data?.valid === false) {
        window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
        await supabase.auth.signOut({ scope: "local" }).catch(() => {});
        hydratedOnceRef.current = false;
        sessionRef.current = null;
        profileRef.current = null;
        setSession(null);
        setProfile(null);
        setActiveTab("");
        setAuthError(
          res.data?.message ||
            "You have been logged out because a new session was initiated on another device or tab."
        );
      }
    }

    validateSession();
    const interval = window.setInterval(validateSession, 15000);
    const onFocus = () => validateSession();
    window.addEventListener("focus", onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [profile?.id, profile?.role]);

  const eligibleAllocationUsers = useMemo(() => {
    return (teamUsers || []).filter((u) => canRoleBeAllocatedLeads(u?.role));
  }, [teamUsers]);

  const hierarchyUserIds = useMemo(() => {
    if (!profile?.id) return new Set();
    return getDescendantUserIds(teamUsers || [], profile.id);
  }, [profile?.id, teamUsers]);

  const hierarchyOnlyTeamUsers = useMemo(() => {
    if (!profile?.id) return [];
    if (ADMIN_ROLES.has(String(profile.role || "").toLowerCase())) {
      return teamUsers || [];
    }
    return (teamUsers || []).filter((u) =>
      hierarchyUserIds.has(String(u.id))
    );
  }, [profile, teamUsers, hierarchyUserIds]);

  const memberCampaignIdsForUser = useMemo(() => {
    if (
      !profile?.id ||
      ADMIN_ROLES.has(String(profile.role || "").toLowerCase())
    ) {
      return null;
    }
    const allowedUserIds = new Set([
      String(profile.id),
      ...Array.from(hierarchyUserIds || []).map(String),
    ]);

    const ids = new Set(
      (campaignMembers || [])
        .filter((m) => allowedUserIds.has(String(m.user_id)))
        .map((m) => String(m.project_id || m.campaign_id))
        .filter(Boolean)
    );

    for (const l of leads || []) {
      if (
        l.assigned_to &&
        allowedUserIds.has(String(l.assigned_to)) &&
        l.project_id
      ) {
        ids.add(String(l.project_id));
      }
    }

    return ids;
  }, [profile, campaignMembers, leads, hierarchyUserIds]);

  const visibleAllProjects = useMemo(() => {
    const base = dedupeById(allProjects || []).map((p) => ({
      ...p,
      status: String(p?.status || "active").trim().toLowerCase(),
      hide_phone_numbers: Boolean(p?.hide_phone_numbers),
    }));
    if (!profile?.id) return [];
    if (ADMIN_ROLES.has(String(profile.role || "").toLowerCase())) {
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
    const pool =
      activeProjects.length > 0 ? activeProjects : visibleAllProjects;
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

  const scopedLeads = useMemo(() => {
    if (isProvisioning) return [];
    const uniqueLeads = dedupeById(leads || []);
    if (
      !profile?.id ||
      ADMIN_ROLES.has(String(profile.role || "").toLowerCase())
    ) {
      return uniqueLeads;
    }
    if (String(profile.role || "").trim().toLowerCase() === "agent") {
      // Agent sees: leads assigned to them PLUS the unassigned pool of the
      // campaigns they work on (needed for Pending Calls: "10 assigned + 5
      // unassigned"). Leads assigned to anyone else stay hidden.
      return uniqueLeads.filter((l) => {
        if (l.assigned_to) return String(l.assigned_to) === String(profile.id);
        return Boolean(
          l.project_id &&
            memberCampaignIdsForUser &&
            memberCampaignIdsForUser.has(String(l.project_id))
        );
      });
    }
    const allowedIds = memberCampaignIdsForUser;
    return uniqueLeads.filter((l) => {
      if (l.assigned_to && hierarchyUserIds.has(String(l.assigned_to)))
        return true;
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
  }, [isProvisioning, leads, profile, memberCampaignIdsForUser, hierarchyUserIds]);

  const scopedCallLogs = useMemo(
    () => (isProvisioning ? [] : dedupeById(callLogs || [])),
    [isProvisioning, callLogs]
  );

  const licenseSummaryForSection = useMemo(
    () => ({
      total_seats: licenseInfo.max,
      used_seats: licenseInfo.used,
      available_seats: licenseInfo.remaining,
      over_capacity: licenseInfo.overCapacity,
    }),
    [licenseInfo]
  );

  const expiringLicenseAlert = useMemo(() => {
    if (profile?.role !== "tenant_admin" || dismissedExpiryAlert) return null;
    const now = Date.now();
    const dayMs = 1000 * 60 * 60 * 24;

    const activePeriods = (tenantLicenseHistory || []).filter((lp) => {
      if (!lp?.ends_at) return false;
      const endMs = new Date(lp.ends_at).getTime();
      if (Number.isNaN(endMs)) return false;
      const startMs = lp?.starts_at ? new Date(lp.starts_at).getTime() : 0;
      return endMs > now && (!startMs || startMs <= now);
    });

    if (activePeriods.length === 0) return null;

    let minDaysLeft = Infinity;
    for (const lp of activePeriods) {
      const daysLeft = Math.ceil(
        (new Date(lp.ends_at).getTime() - now) / dayMs
      );
      if (daysLeft < minDaysLeft) {
        minDaysLeft = daysLeft;
      }
    }

    if (minDaysLeft >= 1 && minDaysLeft <= 5) {
      return {
        daysLeft: minDaysLeft,
        label: `${minDaysLeft} ${minDaysLeft === 1 ? "day" : "days"} left`,
      };
    }

    return null;
  }, [profile?.role, tenantLicenseHistory, dismissedExpiryAlert]);

  const patchLocalLeads = useCallback((ids = [], patch = {}) => {
    const idSet = new Set((ids || []).map(String));
    if (idSet.size === 0) return;
    setLeads((prev) =>
      (prev || []).map((item) =>
        idSet.has(String(item.id))
          ? {
              ...item,
              ...patch,
              custom_fields: patch.custom_fields
                ? { ...(item.custom_fields || {}), ...patch.custom_fields }
                : item.custom_fields,
            }
          : item
      )
    );
  }, []);

  const deleteLocalLeads = useCallback((ids = []) => {
    const idSet = new Set((ids || []).map(String));
    if (idSet.size === 0) return;
    setLeads((prev) =>
      (prev || []).filter((item) => !idSet.has(String(item.id)))
    );
  }, []);

  const handlePatchProject = useCallback((projectId, patch = {}) => {
    if (!projectId) return;
    setAllProjects((prev) =>
      (prev || []).map((p) =>
        String(p.id) === String(projectId)
          ? {
              ...p,
              ...patch,
              status: patch.status
                ? String(patch.status).trim().toLowerCase()
                : String(p.status || "active").trim().toLowerCase(),
            }
          : p
      )
    );
  }, []);

  const handleDeleteProjectLocal = useCallback((projectId) => {
    if (!projectId) return;
    setAllProjects((prev) =>
      (prev || []).filter((p) => String(p.id) !== String(projectId))
    );
    setProjectsCountAll((prev) => Math.max(0, Number(prev || 0) - 1));
    if (String(selectedProjectIdRef.current) === String(projectId)) {
      selectedProjectIdRef.current = "";
      setSelectedProjectId("");
    }
  }, []);

  const syncProfileAndTeam = useCallback(async (token) => {
    let activeToken = await getBearerToken(
      token,
      sessionRef.current?.access_token
    );
    if (!activeToken) {
      const { data } = await supabase.auth.getSession();
      if (data?.session) {
        sessionRef.current = data.session;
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
      const nextProf = { ...profRes.data.profile };
      profileRef.current = nextProf;
      setProfile(nextProf);
    }
    if (usersRes.ok) {
      const allReturned = dedupeById(usersRes.data?.users || []);
      const filteredTenantTeam = allReturned.filter(
        (u) => !GLOBAL_STAFF_ROLES.has(u.role) && u.role !== "super_admin"
      );
      setGlobalStaffUsers(
        allReturned.filter((u) => GLOBAL_STAFF_ROLES.has(u.role))
      );
      setTeamUsers(filteredTenantTeam);
      setTenantLicenseHistory(
        dedupeById(usersRes.data?.license_periods || [])
      );
      if (usersRes.data?.tenant?.inactivity_timeout_minutes) {
        setTenantInactivityMinutes(
          Number(usersRes.data.tenant.inactivity_timeout_minutes)
        );
      }
      const activeSeats = Number(
        usersRes.data?.active_seats ?? usersRes.data?.tenant?.max_licenses ?? 0
      );
      const used = computeBillableUsedSeats(
        filteredTenantTeam,
        usersRes.data?.used_licenses ?? 0
      );
      setLicenseInfo({
        used,
        max: activeSeats,
        remaining: Math.max(0, activeSeats - used),
        overCapacity: Math.max(0, used - activeSeats),
      });
    }
  }, []);

  const loadCampaignMembers = useCallback(
    async (token, currentProfile, tenantScope = "") => {
      const activeToken = await getBearerToken(
        token,
        sessionRef.current?.access_token
      );
      if (!activeToken) return;
      const prof = currentProfile || profileRef.current;
      try {
        const params = new URLSearchParams();
        const targetTenant =
          prof?.role === "super_admin" ||
          prof?.role === "provisioning" ||
          isGlobalStaffProfile(prof)
            ? tenantScope
            : prof?.tenant_id;
        if (targetTenant) params.set("tenant_id", targetTenant);
        const qs = params.toString() ? `?${params.toString()}` : "";

        const res = await safeJsonFetch(`/api/campaigns/members${qs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${activeToken}` },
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

  const loadReportsData = useCallback(
    async (
      token,
      currentProfile,
      projectId = "",
      tenantScope = "",
      extraParams = {}
    ) => {
      const activeToken = await getBearerToken(
        token,
        sessionRef.current?.access_token
      );
      const prof = currentProfile || profileRef.current;
      if (!activeToken || prof?.role === "provisioning") return;

      const hasGlobalView =
        prof?.role === "super_admin" ||
        prof?.role === "provisioning" ||
        isGlobalStaffProfile(prof);

      const repParams = new URLSearchParams();
      if (projectId && projectId !== "all") {
        repParams.set("project_id", projectId);
      }
      if (hasGlobalView && tenantScope) {
        repParams.set("tenant_id", tenantScope);
      }
      for (const [k, v] of Object.entries(extraParams || {})) {
        if (v !== undefined && v !== null && v !== "" && v !== "all") {
          repParams.set(k, String(v));
        }
      }
      const repQs = repParams.toString() ? `?${repParams.toString()}` : "";

      const repRes = await safeJsonFetch(`/api/reports${repQs}`, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${activeToken}` },
      });

      if (repRes.ok) {
        setReportData((prev) => ({
          summary: repRes.data?.summary || prev.summary,
          dispositions: repRes.data?.dispositions || {},
          lead_statuses: repRes.data?.lead_statuses || {},
          source_breakdown: Array.isArray(repRes.data?.source_breakdown)
            ? repRes.data.source_breakdown
            : prev.source_breakdown || [],
          session_logs: Array.isArray(repRes.data?.session_logs)
            ? repRes.data.session_logs
            : prev.session_logs || [],
          recent_calls: dedupeById(repRes.data?.recent_calls || []),
        }));
      }
    },
    []
  );

  const loadCampaignAndLeadsData = useCallback(
    async (token, currentProfile, projectId = "", tenantScope = "") => {
      const activeToken = await getBearerToken(
        token,
        sessionRef.current?.access_token
      );
      const prof = currentProfile || profileRef.current;
      if (!activeToken) return;

      const hasGlobalView =
        prof?.role === "super_admin" ||
        prof?.role === "provisioning" ||
        isGlobalStaffProfile(prof);
      const isProv = prof?.role === "provisioning";

      const configParams = new URLSearchParams();
      if (projectId) configParams.set("project_id", projectId);
      if (hasGlobalView && tenantScope) {
        configParams.set("tenant_id", tenantScope);
      }
      const cfgQs = configParams.toString() ? `?${configParams.toString()}` : "";

      const leadsParams = new URLSearchParams();
      if (hasGlobalView && tenantScope) {
        leadsParams.set("tenant_id", tenantScope);
      }
      const leadsQs = leadsParams.toString() ? `?${leadsParams.toString()}` : "";

      const repParams = new URLSearchParams();
      if (projectId && projectId !== "all") {
        repParams.set("project_id", projectId);
      }
      if (hasGlobalView && tenantScope) {
        repParams.set("tenant_id", tenantScope);
      }
      const repQs = repParams.toString() ? `?${repParams.toString()}` : "";

      const requests = [
        safeJsonFetch(`/api/call-config${cfgQs}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${activeToken}` },
        }),
      ];

      if (!isProv) {
        requests.push(
          safeJsonFetch(`/api/leads${leadsQs}`, {
            cache: "no-store",
            headers: { Authorization: `Bearer ${activeToken}` },
          }),
          safeJsonFetch(`/api/calls${leadsQs}`, {
            cache: "no-store",
            headers: { Authorization: `Bearer ${activeToken}` },
          }),
          safeJsonFetch(`/api/reports${repQs}`, {
            cache: "no-store",
            headers: { Authorization: `Bearer ${activeToken}` },
          })
        );
      }

      // Configured statuses for every campaign (closed / follow-up types).
      const statusReqIndex = requests.length;
      const statusParams = new URLSearchParams({ scope: "all" });
      if (hasGlobalView && tenantScope) statusParams.set("tenant_id", tenantScope);
      requests.push(
        safeJsonFetch(`/api/campaign-statuses?${statusParams.toString()}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${activeToken}` },
        }).catch(() => null)
      );

      const results = await Promise.all(requests);
      const cfgRes = results[0];

      const statusesRes = results[statusReqIndex];
      if (statusesRes?.ok) {
        const list = Array.isArray(statusesRes.data?.statuses)
          ? statusesRes.data.statuses
          : [];
        registerCampaignStatuses(list);
        setAllCampaignStatuses(list);
      }

      if (cfgRes?.ok) {
        setCallFields(dedupeById(cfgRes.data?.call_fields || []));
        setDispositions(dedupeById(cfgRes.data?.dispositions || []));
        setForms(dedupeById(cfgRes.data?.forms || []));
        setSmsTemplates(
          dedupeById(
            cfgRes.data?.sms_templates || cfgRes.data?.smsTemplates || []
          )
        );
      }

      if (isProv) {
        setLeads([]);
        setCallLogs([]);
        return;
      }

      const [, leadsRes, callsRes, repRes] = results.slice(0, 4);

      if (leadsRes?.ok) setLeads(dedupeById(leadsRes.data?.leads || []));
      if (callsRes?.ok) setCallLogs(dedupeById(callsRes.data?.calls || []));
      if (repRes?.ok) {
        setReportData((prev) => ({
          summary: repRes.data?.summary || prev.summary,
          dispositions: repRes.data?.dispositions || {},
          lead_statuses: repRes.data?.lead_statuses || {},
          source_breakdown: Array.isArray(repRes.data?.source_breakdown)
            ? repRes.data.source_breakdown
            : prev.source_breakdown || [],
          session_logs: Array.isArray(repRes.data?.session_logs)
            ? repRes.data.session_logs
            : prev.session_logs || [],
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
      const token = await getBearerToken(
        currentSession?.access_token,
        sessionRef.current?.access_token
      );
      const prof = currentProfile || profileRef.current;
      if (!token || !prof?.role) return;
      const role = prof.role;
      const globalUser = isGlobalStaffProfile(prof);
      const isProv = role === "provisioning";

      let tenantScope =
        overrideTenantScope !== null
          ? overrideTenantScope
          : selectedTenantScopeRef.current;

      const tabs = resolveVisibleTabsForProfile(prof);
      const landingTab =
        DEFAULT_LANDING_TAB[role] && tabs.includes(DEFAULT_LANDING_TAB[role])
          ? DEFAULT_LANDING_TAB[role]
          : tabs[0];
      setActiveTab((prev) =>
        !forceLandingTab && prev && tabs.includes(prev) ? prev : landingTab
      );

      let loadedTenants = [];
      if (
        globalUser ||
        ["super_admin", "platform_ops", "provisioning"].includes(role)
      ) {
        const tRes = await safeJsonFetch("/api/admin/tenants", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (tRes.ok) {
          loadedTenants = dedupeById(tRes.data?.tenants || []);
          setTenants(loadedTenants);
          if (
            (role === "super_admin" || role === "provisioning") &&
            !tenantScope &&
            loadedTenants[0]?.id
          ) {
            tenantScope = loadedTenants[0].id;
            selectedTenantScopeRef.current = tenantScope;
            setSelectedTenantScope(tenantScope);
          }
        }
      }

      const effectiveScope =
        tenantScope ||
        (role === "super_admin" || isProv ? loadedTenants[0]?.id || "" : "");

      const usersUrl = globalUser
        ? "/api/tenant/users?scope=global"
        : "/api/tenant/users";

      const pParams = new URLSearchParams();
      pParams.set("include_archived", "1");
      if ((role === "super_admin" || isProv || globalUser) && effectiveScope) {
        pParams.set("tenant_id", effectiveScope);
      }

      const [uRes, pRes] = await Promise.all([
        safeJsonFetch(usersUrl, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        }),
        role !== "platform_ops"
          ? safeJsonFetch(`/api/projects?${pParams.toString()}`, {
              cache: "no-store",
              headers: { Authorization: `Bearer ${token}` },
            })
          : Promise.resolve(null),
      ]);

      let activeSeatsForTenant = 0;
      if (uRes?.ok) {
        const allReturned = dedupeById(uRes.data?.users || []);
        const filteredTenantTeam = allReturned.filter(
          (u) => !GLOBAL_STAFF_ROLES.has(u.role) && u.role !== "super_admin"
        );
        setGlobalStaffUsers(
          allReturned.filter((u) => GLOBAL_STAFF_ROLES.has(u.role))
        );
        setTeamUsers(filteredTenantTeam);
        setTenantLicenseHistory(
          dedupeById(uRes.data?.license_periods || [])
        );
        if (uRes.data?.tenant?.inactivity_timeout_minutes) {
          setTenantInactivityMinutes(
            Number(uRes.data.tenant.inactivity_timeout_minutes)
          );
        }

        if (!globalUser && prof.tenant_id) {
          const activeSeats =
            uRes.data?.active_seats ?? uRes.data?.tenant?.max_licenses ?? 0;
          activeSeatsForTenant = Number(activeSeats || 0);
          const used = computeBillableUsedSeats(
            filteredTenantTeam,
            uRes.data?.used_licenses ?? 0
          );
          setLicenseInfo({
            used,
            max: activeSeatsForTenant,
            remaining: Math.max(0, activeSeatsForTenant - used),
            overCapacity: Math.max(0, used - activeSeatsForTenant),
          });
        }

        const refreshedSelf = allReturned.find((u) => u.id === prof.id);
        if (refreshedSelf) {
          const merged = { ...(profileRef.current || prof), ...refreshedSelf };
          profileRef.current = merged;
          setProfile(merged);
        }
      }

      if (role === "tenant_admin" && activeSeatsForTenant <= 0) {
        setActiveTab("Account Setup");
        setAccountSetupSubTabRequest("payment");
        await loadReportsData(
          token,
          profileRef.current || prof,
          "",
          globalUser ? tenantScope : ""
        );
        return;
      }

      if (role !== "platform_ops" && pRes?.ok) {
        const allProj = dedupeById(pRes.data?.projects || []).map((p) => ({
          ...p,
          status: String(p?.status || "active").trim().toLowerCase(),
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
          profileRef.current || prof,
          activeProj,
          role === "super_admin" || isProv || globalUser ? effectiveScope : ""
        );
      } else {
        await loadReportsData(token, profileRef.current || prof, "", tenantScope);
      }
    },
    [loadCampaignAndLeadsData, loadReportsData]
  );

  useEffect(() => {
    const token = sessionRef.current?.access_token || session?.access_token;
    if (!token || !profile?.id || activeTab !== "Reports") return;

    let cancelled = false;
    async function refreshLiveReports() {
      if (cancelled || isDocumentHidden()) return;
      const activeToken = await getBearerToken(
        null,
        sessionRef.current?.access_token
      );
      const prof = profileRef.current || profile;
      if (!activeToken || !prof?.id) return;
      const hasGlobalView =
        prof?.role === "super_admin" ||
        prof?.role === "provisioning" ||
        isGlobalStaffProfile(prof);

      await Promise.all([
        loadReportsData(
          activeToken,
          prof,
          selectedProjectIdRef.current,
          hasGlobalView ? selectedTenantScopeRef.current : ""
        ),
        safeJsonFetch(
          isGlobalStaffProfile(prof)
            ? "/api/tenant/users?scope=global"
            : "/api/tenant/users",
          {
            cache: "no-store",
            headers: { Authorization: `Bearer ${activeToken}` },
          }
        ).then((uRes) => {
          if (cancelled || !uRes.ok) return;
          const allReturned = dedupeById(uRes.data?.users || []);
          const filteredTenantTeam = allReturned.filter(
            (u) => !GLOBAL_STAFF_ROLES.has(u.role) && u.role !== "super_admin"
          );
          setTeamUsers(filteredTenantTeam);
        }),
      ]);
    }

    const timer = window.setInterval(refreshLiveReports, 30000);
    const onFocus = () => refreshLiveReports();
    window.addEventListener("focus", onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [activeTab, profile, session?.access_token, loadReportsData]);

  useEffect(() => {
    if (
      session?.access_token &&
      profile?.id &&
      ["Campaigns", "Prospects"].includes(activeTab)
    ) {
      loadCampaignMembers(
        session.access_token,
        profile,
        selectedTenantScopeRef.current
      );
    }
  }, [activeTab, session?.access_token, profile, loadCampaignMembers]);

  const hydrateSession = useCallback(
    async (forceLandingTab = false, registerOnLogin = false) => {
      setLoading(true);
      setDismissedExpiryAlert(false);
      try {
        const { data } = await supabase.auth.getSession();
        const currentSession = data?.session || null;
        if (!currentSession?.user) {
          sessionRef.current = null;
          profileRef.current = null;
          setSession(null);
          setProfile(null);
          return;
        }

        const [profRes, seatCheck] = await Promise.all([
          supabase
            .from("profiles")
            .select("*")
            .eq("id", currentSession.user.id)
            .maybeSingle(),
          safeJsonFetch("/api/auth/check-seat", {
            headers: { Authorization: `Bearer ${currentSession.access_token}` },
          }),
        ]);

        const prof = profRes?.data;
        if (profRes?.error || !prof) {
          sessionRef.current = null;
          profileRef.current = null;
          setSession(null);
          setProfile(null);
          setStatusMessage(profRes?.error?.message || "Profile not found.");
          return;
        }

        if (!seatCheck.ok || seatCheck.data?.allowed === false) {
          await supabase.auth.signOut();
          sessionRef.current = null;
          profileRef.current = null;
          setSession(null);
          setProfile(null);
          setAuthError(
            seatCheck.data?.error ||
              "Login blocked: please verify your email or check your account status."
          );
          return;
        }

        let sessionReg = null;
        if (registerOnLogin) {
          sessionReg = await registerUserSession(
            currentSession.user.id,
            prof.role
          );
        }

        recordUserActivity();

        if (
          registerOnLogin &&
          sessionReg?.previous_session_terminated &&
          sessionReg?.message
        ) {
          setStatusMessage(sessionReg.message);
        } else if (registerOnLogin) {
          setStatusMessage("");
        }

        sessionRef.current = currentSession;
        profileRef.current = prof;
        setSession(currentSession);
        setProfile(prof);
        await loadRoleData(currentSession, prof, null, forceLandingTab);
      } catch (err) {
        setStatusMessage(err?.message || "Failed to load session");
      } finally {
        setLoading(false);
      }
    },
    [loadRoleData, recordUserActivity]
  );

  useEffect(() => {
    if (!hydratedOnceRef.current) {
      hydratedOnceRef.current = true;
      hydrateSession(true, false);
    }

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        if (nextSession?.user) {
          sessionRef.current = nextSession;
          setSession(nextSession);
        } else {
          hydratedOnceRef.current = false;
          sessionRef.current = null;
          profileRef.current = null;
          setDismissedExpiryAlert(false);
          setAccountSetupSubTabRequest("");
          setSmsTemplates([]);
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
      recordUserActivity();
      const prof = profileRef.current || profile;
      if (
        !lead ||
        hasZeroLicenseForTenantAdmin ||
        isProvisioning ||
        !canRoleMakeCalls(prof?.role)
      ) {
        return;
      }
      let targetLead = lead;

      if (prof?.role === "agent" && prof?.id && !lead.assigned_to) {
        targetLead = { ...lead, assigned_to: prof.id };
        patchLocalLeads([lead.id], { assigned_to: prof.id });

        const token = await getBearerToken(
          null,
          sessionRef.current?.access_token
        );
        if (token) {
          await safeJsonFetch("/api/leads", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              lead_ids: [lead.id],
              assigned_to: prof.id,
            }),
          });
        }
        setStatusMessage(
          `Lead "${lead.name || lead.phone}" allocated to you (${
            prof.full_name || prof.email
          }).`
        );
      }

      setDialLeadRequest(targetLead);
      setActiveTab("Dialer");
    },
    [
      profile,
      hasZeroLicenseForTenantAdmin,
      isProvisioning,
      patchLocalLeads,
      recordUserActivity,
    ]
  );

  const handleOpenFollowUpLead = useCallback(
    async (lead) => {
      recordUserActivity();
      const prof = profileRef.current || profile;
      if (!lead || hasZeroLicenseForTenantAdmin || isProvisioning) return;
      let targetLead = lead;

      if (prof?.role === "agent" && prof?.id && !lead.assigned_to) {
        targetLead = { ...lead, assigned_to: prof.id };
        patchLocalLeads([lead.id], { assigned_to: prof.id });

        const token = await getBearerToken(
          null,
          sessionRef.current?.access_token
        );
        if (token) {
          await safeJsonFetch("/api/leads", {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              lead_ids: [lead.id],
              assigned_to: prof.id,
            }),
          });
        }
      }

      if (
        targetLead.project_id &&
        String(targetLead.project_id) !== String(selectedProjectIdRef.current)
      ) {
        const token = await getBearerToken(
          null,
          sessionRef.current?.access_token
        );
        if (token) {
          selectedProjectIdRef.current = targetLead.project_id;
          setSelectedProjectId(targetLead.project_id);
          await loadCampaignAndLeadsData(
            token,
            prof,
            targetLead.project_id,
            canInspectAllTenants ? selectedTenantScopeRef.current : ""
          );
        }
      }

      setFollowUpSingleLeadRequest(targetLead);
      if (allowedTabs.includes("Prospects")) {
        setActiveTab("Prospects");
      } else if (allowedTabs.includes("Campaigns")) {
        setActiveTab("Campaigns");
      } else if (allowedTabs.includes("Follow-Ups")) {
        setActiveTab("Follow-Ups");
      }
    },
    [
      allowedTabs,
      loadCampaignAndLeadsData,
      profile,
      hasZeroLicenseForTenantAdmin,
      canInspectAllTenants,
      isProvisioning,
      patchLocalLeads,
      recordUserActivity,
    ]
  );

  async function handleLogin(e) {
    e.preventDefault();
    if (submittingLogin) return;
    setAuthError("");
    setStatusMessage("");
    setDismissedExpiryAlert(false);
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
      await hydrateSession(true, true);
    } finally {
      setSubmittingLogin(false);
    }
  }

  if (loading) {
    return (
      <div
        style={{
          padding: 24,
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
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
        <h2 style={{ marginTop: 0, marginBottom: 4 }}>📞 S2C Telecalling CRM</h2>
        <p
          style={{
            marginTop: 0,
            marginBottom: 16,
            fontSize: 13,
            color: "#64748b",
          }}
        >
          Sign in to access your calling workspace.
        </p>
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
              cursor: submittingLogin ? "not-allowed" : "pointer",
              opacity: submittingLogin ? 0.75 : 1,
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

  const effectiveActiveTab = hasZeroLicenseForTenantAdmin
    ? "Account Setup"
    : activeTab;
  const isCampaignTab = effectiveActiveTab === "Campaigns";
  const isProspectsTab = effectiveActiveTab === "Prospects";
  const isDialerTab = effectiveActiveTab === "Dialer" && userCanMakeCalls;
  const canDeleteProject = DELETE_PROJECT_ROLES.has(profile.role);
  const canViewProspectBrowse =
    !isProvisioning &&
    (isSuperAdmin ||
      hasPermission(profile, "prospect_browse") ||
      !isGlobalStaff ||
      ["support", "noc"].includes(String(profile.role || "").toLowerCase()));
  const normalizedRole = String(profile?.role || "").trim().toLowerCase();
  const explicitlyDeniedReports = profile?.permissions?.view_reports === false;
  const canViewReports =
    !isProvisioning &&
    !explicitlyDeniedReports &&
    (isSuperAdmin ||
      hasPermission(profile, "view_reports") ||
      REPORTING_ROLES.has(normalizedRole));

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
        tabs={baseAllowedTabs}
        disabledTabs={greyedOutTabs}
        activeTab={effectiveActiveTab}
        onSelectTab={async (tab) => {
          recordUserActivity();
          if (hasZeroLicenseForTenantAdmin && tab !== "Account Setup") {
            setAccountSetupSubTabRequest("payment");
            setActiveTab("Account Setup");
            setStatusMessage(
              "You currently have 0 active licenses. Complete your license payment in Account Setup to unlock other tabs."
            );
            return;
          }

          if (tab === "Dialer" && !canRoleMakeCalls(profile?.role)) {
            setStatusMessage(
              "Tenant Admin does not have calling or dialer access."
            );
            return;
          }

          setStatusMessage("");
          if (tab !== "Account Setup") {
            setAccountSetupSubTabRequest("");
          }
          setActiveTab(tab);

          const token = await getBearerToken(
            null,
            sessionRef.current?.access_token
          );

          if (tab === "Profile" || tab === "Account Setup") {
            await syncProfileAndTeam(token);
          }

          if (tab === "Reports" && token && profile?.id) {
            await loadReportsData(
              token,
              profile,
              selectedProjectIdRef.current,
              canInspectAllTenants ? selectedTenantScopeRef.current : ""
            );
          }

          if (
            token &&
            profile?.id &&
            ["Campaigns", "Prospects", "Dialer", "Follow-Ups"].includes(tab)
          ) {
            await Promise.all([
              loadCampaignMembers(
                token,
                profile,
                selectedTenantScopeRef.current
              ),
              loadCampaignAndLeadsData(
                token,
                profile,
                selectedProjectIdRef.current,
                canInspectAllTenants ? selectedTenantScopeRef.current : ""
              ),
            ]);
          }
        }}
        onBeforeSignOut={async () => {
          await notifySessionLogout(
            profileRef.current?.id || sessionRef.current?.user?.id,
            "manual"
          );
        }}
        onSignedOut={async () => {
          hydratedOnceRef.current = false;
          sessionRef.current = null;
          profileRef.current = null;
          selectedProjectIdRef.current = "";
          setSelectedProjectId("");
          setFollowUpSingleLeadRequest(null);
          setDialLeadRequest(null);
          setReportsWallboardMode(false);
          setIdleWarningSecondsLeft(null);
          setDismissedExpiryAlert(false);
          setAccountSetupSubTabRequest("");
          setForms([]);
          setSmsTemplates([]);
          setSession(null);
          setProfile(null);
          setActiveTab("");
        }}
      />

      {idleWarningSecondsLeft !== null && !isWallboardKeepAliveActive && (
        <div
          style={{
            padding: "12px 16px",
            marginBottom: 16,
            borderRadius: 10,
            border: "1px solid #ef4444",
            background: "#fef2f2",
            color: "#991b1b",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
            fontSize: 13,
            fontWeight: 700,
          }}
        >
          <span>
            ⏳ Inactivity Alert: You will be logged out automatically in{" "}
            <strong>{idleWarningSecondsLeft}s</strong> (Idle limit:{" "}
            {effectiveInactivityMinutes} min).
          </span>
          <button
            type="button"
            onClick={recordUserActivity}
            style={{
              padding: "6px 14px",
              borderRadius: 7,
              border: "1px solid #991b1b",
              background: "#dc2626",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Stay Signed In
          </button>
        </div>
      )}

      {hasZeroLicenseForTenantAdmin && (
        <div
          style={{
            padding: "12px 16px",
            marginBottom: 16,
            borderRadius: 10,
            border: "1px solid #f59e0b",
            background: "#fffbeb",
            color: "#92400e",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          <span>
            🔒 You currently have <strong>0 active licenses</strong>. Only{" "}
            <strong>Account Setup</strong> (Payment) is available—other tabs are
            greyed out until your license is active.
          </span>
          <button
            type="button"
            onClick={() => {
              setAccountSetupSubTabRequest("payment");
              setActiveTab("Account Setup");
            }}
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border: "1px solid #1d4ed8",
              background: "#2563eb",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            Go to Payment
          </button>
        </div>
      )}

      {!hasZeroLicenseForTenantAdmin && expiringLicenseAlert && (
        <div
          style={{
            padding: "12px 16px",
            marginBottom: 16,
            borderRadius: 10,
            border: "1px solid #f59e0b",
            background: "#fffbeb",
            color: "#92400e",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          <span>
            ⚠️ License Expiring Soon: <strong>{expiringLicenseAlert.label}</strong>{" "}
            remaining on your license. Renew now to avoid interruption.
          </span>

          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={async () => {
                setAccountSetupSubTabRequest("payment");
                setActiveTab("Account Setup");
                const token = await getBearerToken(
                  null,
                  sessionRef.current?.access_token
                );
                await syncProfileAndTeam(token);
              }}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #1d4ed8",
                background: "#2563eb",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Renew
            </button>

            <button
              type="button"
              onClick={() => setDismissedExpiryAlert(true)}
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                color: "#334155",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Ignore
            </button>
          </div>
        </div>
      )}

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

      {!hasZeroLicenseForTenantAdmin &&
        userCanSeeFollowUpAlerts &&
        !isGlobalStaff &&
        profile.role !== "platform_ops" &&
        !["billing", "support", "noc", "provisioning"].includes(
          profile.role
        ) && (
          <div style={{ marginBottom: 16 }}>
            <FollowUpAlertsBanner
              profile={profile}
              leads={scopedLeads}
              teamUsers={hierarchyOnlyTeamUsers}
              activeProjects={visibleAllProjects}
              selectedProjectId={
                effectiveActiveTab === "Follow-Ups" ? "" : selectedProjectId
              }
              onOpenFollowUpLead={handleOpenFollowUpLead}
            />
          </div>
        )}

      {effectiveActiveTab === "Account Setup" &&
        ADMIN_ROLES.has(profile.role) &&
        allowedTabs.includes("Account Setup") && (
          <AccountSetupSection
            session={session}
            profile={profile}
            initialSubTab={accountSetupSubTabRequest}
            tenants={tenants}
            selectedTenantScope={selectedTenantScope}
            onChangeTenantScope={async (nextTenant) => {
              selectedTenantScopeRef.current = nextTenant;
              setSelectedTenantScope(nextTenant);
              await loadRoleData(
                sessionRef.current || session,
                profileRef.current || profile,
                nextTenant
              );
            }}
            teamUsers={teamUsers}
            globalStaffUsers={globalStaffUsers}
            licenseSummary={licenseSummaryForSection}
            licenseHistory={tenantLicenseHistory}
            onReload={() =>
              loadRoleData(
                sessionRef.current || session,
                profileRef.current || profile
              )
            }
            onNotify={setStatusMessage}
          />
        )}

      {isCampaignTab &&
        (!isGlobalStaff || isProvisioning || canViewProspectBrowse) && (
          <CampaignsSection
            session={session}
            profile={profile}
            tenants={tenants}
            teamUsers={hierarchyOnlyTeamUsers}
            eligibleAssignees={eligibleAllocationUsers}
            campaignMembers={campaignMembers}
            canDeleteProject={canDeleteProject}
            selectedTenantScope={selectedTenantScope}
            onChangeTenantScope={async (nextTenant) => {
              selectedTenantScopeRef.current = nextTenant;
              setSelectedTenantScope(nextTenant);
              await loadRoleData(
                sessionRef.current || session,
                profileRef.current || profile,
                nextTenant
              );
            }}
            activeProjects={activeProjects}
            allProjects={visibleAllProjects}
            selectedProjectId={selectedProjectId}
            onSelectProject={async (nextProj) => {
              selectedProjectIdRef.current = nextProj;
              setSelectedProjectId(nextProj);
              const token = await getBearerToken(
                null,
                sessionRef.current?.access_token
              );
              await loadCampaignAndLeadsData(
                token,
                profileRef.current || profile,
                nextProj,
                canInspectAllTenants ? selectedTenantScopeRef.current : ""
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
            smsTemplates={smsTemplates}
            leads={scopedLeads}
            callLogs={scopedCallLogs}
            initialCallLead={followUpSingleLeadRequest}
            onClearInitialCallLead={() => setFollowUpSingleLeadRequest(null)}
            onReloadAll={() =>
              loadRoleData(
                sessionRef.current || session,
                profileRef.current || profile
              )
            }
            onNotify={setStatusMessage}
            onDialLead={handleDialLeadWithAutoAssign}
            onPatchProject={handlePatchProject}
            onDeleteProjectLocal={handleDeleteProjectLocal}
            onPatchLeads={patchLocalLeads}
            onDeleteLeads={deleteLocalLeads}
            downloadLeadCsvSample={downloadLeadCsvSample}
            buildIngestCurlSample={buildIngestCurlSample}
          />
        )}

      {isProspectsTab && canViewProspectBrowse && (
        <SectionErrorBoundary>
          <ProspectBrowseSection
            session={session}
            profile={profile}
            selectedTenantScope={selectedTenantScope}
            activeProjects={activeProjects}
            teamUsers={hierarchyOnlyTeamUsers}
            eligibleAssignees={eligibleAllocationUsers}
            leads={scopedLeads}
            dispositions={dispositions}
            forms={forms}
            callFields={callFields}
            initialCallLead={followUpSingleLeadRequest}
            onClearInitialCallLead={() => setFollowUpSingleLeadRequest(null)}
            onReload={() =>
              loadRoleData(
                sessionRef.current || session,
                profileRef.current || profile
              )
            }
            onNotify={setStatusMessage}
            onDialLead={handleDialLeadWithAutoAssign}
            onPatchLeads={patchLocalLeads}
            onDeleteLeads={deleteLocalLeads}
          />
        </SectionErrorBoundary>
      )}

      {effectiveActiveTab === "Follow-Ups" && !isProvisioning && (
        <FollowUpsSection
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          activeProjects={visibleAllProjects}
          teamUsers={hierarchyOnlyTeamUsers}
          eligibleAssignees={eligibleAllocationUsers}
          leads={scopedLeads}
          dispositions={dispositions}
          forms={forms}
          callFields={callFields}
          onReload={() =>
            loadRoleData(
              sessionRef.current || session,
              profileRef.current || profile
            )
          }
          onNotify={setStatusMessage}
          onDialLead={handleDialLeadWithAutoAssign}
          onPatchLeads={patchLocalLeads}
          onDeleteLeads={deleteLocalLeads}
        />
      )}

      {isDialerTab && !isProvisioning && (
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
          onReload={() =>
            loadRoleData(
              sessionRef.current || session,
              profileRef.current || profile
            )
          }
          onNotify={setStatusMessage}
          onPatchLeads={patchLocalLeads}
          onDeleteLeads={deleteLocalLeads}
        />
      )}

      {effectiveActiveTab === "Reports" && canViewReports && (
        <SectionErrorBoundary>
          <ReportsSection
            reportData={reportData}
            profile={profile}
            leads={scopedLeads}
            callLogs={scopedCallLogs}
            teamUsers={hierarchyOnlyTeamUsers}
            activeProjects={visibleAllProjects}
            session={session}
            campaignStatuses={allCampaignStatuses}
            onLeadPatched={(leadId, patch) =>
              setLeads((prev) =>
                prev.map((l) => (l.id === leadId ? { ...l, ...patch } : l))
              )
            }
            wallboardMode={reportsWallboardMode}
            onToggleWallboardMode={() =>
              setReportsWallboardMode((prev) => !prev)
            }
            inactivityTimeoutMinutes={effectiveInactivityMinutes}
          />
        </SectionErrorBoundary>
      )}

      {effectiveActiveTab === "Profile" && (
        <ProfileSection
          key={`${profile.id}-${profile.full_name || ""}-${
            profile.email || ""
          }-${profile.phone_number || ""}-${profile.telephony_type || ""}`}
          session={session}
          profile={profile}
          teamUsers={teamUsers}
          onSaved={() => syncProfileAndTeam(sessionRef.current?.access_token)}
          onNotify={setStatusMessage}
        />
      )}
    </div>
  );
}
