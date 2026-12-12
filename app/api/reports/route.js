import { NextResponse } from "next/server";
import { deriveIdleEnd, getRealEnd } from "@/lib/sessionIdle";
import { createClient } from "@supabase/supabase-js";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import { HIERARCHY_ADMIN_ROLES, getDescendantUserIds } from "@/lib/hierarchy";
import { fetchAllRows } from "@/lib/fetchAllRows";

export const dynamic = "force-dynamic";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function extractCookieToken(req) {
  const cookieHeader = req.headers.get("cookie") || "";
  if (!cookieHeader) return "";
  const parts = cookieHeader.split(";").map((p) => p.trim());
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (name.includes("auth-token")) {
      try {
        const decoded = decodeURIComponent(rawVal);
        if (decoded.startsWith("[")) {
          const parsed = JSON.parse(decoded);
          if (Array.isArray(parsed) && typeof parsed[0] === "string") return parsed[0];
        }
        if (decoded.startsWith("{")) {
          const parsed = JSON.parse(decoded);
          if (parsed?.access_token) return parsed.access_token;
        }
        return decoded;
      } catch {
        return rawVal;
      }
    }
  }
  return "";
}

async function resolveCaller(req, supabase) {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  if (authHeader.trim().toLowerCase().startsWith("bearer ")) {
    return getCallerProfile(req, supabase);
  }

  const cookieToken = extractCookieToken(req);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (cookieToken && url && anonKey) {
    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userErr } = await authClient.auth.getUser(cookieToken);
    if (!userErr && userData?.user) {
      const { data: profile, error: profErr } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userData.user.id)
        .maybeSingle();

      if (!profErr && profile && profile.is_active !== false) {
        return { profile, user: userData.user };
      }
    }
  }

  return getCallerProfile(req, supabase);
}

function toIstDayStartUtc(dateInput) {
  const base = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(base.getTime())) return null;
  const istShifted = new Date(base.getTime() + IST_OFFSET_MS);
  const istMidnightUtcMs = Date.UTC(
    istShifted.getUTCFullYear(),
    istShifted.getUTCMonth(),
    istShifted.getUTCDate(),
    0,
    0,
    0,
    0
  );
  return new Date(istMidnightUtcMs - IST_OFFSET_MS);
}

function parseYmdToIstDayStartUtc(ymd) {
  if (!ymd || typeof ymd !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return toIstDayStartUtc(ymd);
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS);
}

function getDateWindow(searchParams) {
  const preset = String(searchParams.get("date_preset") || "all_time").trim().toLowerCase();
  const now = new Date();
  const todayStart = toIstDayStartUtc(now);
  const yesterdayStart = new Date(todayStart.getTime() - DAY_MS);

  const prevDayParam = searchParams.get("previous_day");
  const prevDayStart =
    parseYmdToIstDayStartUtc(prevDayParam) || new Date(todayStart.getTime() - 2 * DAY_MS);
  const prevDayEnd = new Date(prevDayStart.getTime() + DAY_MS - 1);

  let start = null;
  let end = null;

  if (preset === "today") {
    start = todayStart;
    end = new Date(todayStart.getTime() + DAY_MS - 1);
  } else if (preset === "yesterday") {
    start = yesterdayStart;
    end = new Date(todayStart.getTime() - 1);
  } else if (preset === "previous_day") {
    start = prevDayStart;
    end = prevDayEnd;
  } else if (preset === "last_7_days") {
    start = new Date(todayStart.getTime() - 6 * DAY_MS);
    end = now;
  } else if (preset === "last_30_days") {
    start = new Date(todayStart.getTime() - 29 * DAY_MS);
    end = now;
  } else if (preset === "this_month") {
    const istNow = new Date(now.getTime() + IST_OFFSET_MS);
    start = new Date(
      Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), 1, 0, 0, 0, 0) - IST_OFFSET_MS
    );
    end = now;
  } else if (preset === "custom") {
    const s = parseYmdToIstDayStartUtc(searchParams.get("start_date"));
    const eStart = parseYmdToIstDayStartUtc(searchParams.get("end_date"));
    start = s;
    end = eStart ? new Date(eStart.getTime() + DAY_MS - 1) : null;
  }

  return {
    preset,
    start,
    end,
    todayStart,
    yesterdayStart,
    prevDayStart,
    prevDayEnd,
  };
}

function isInRange(isoOrDate, start, end) {
  if (!start && !end) return true;
  if (!isoOrDate) return false;
  const t = new Date(isoOrDate).getTime();
  if (Number.isNaN(t)) return false;
  if (start && t < start.getTime()) return false;
  if (end && t > end.getTime()) return false;
  return true;
}

function isConnectedCall(callRow) {
  const status = String(callRow?.status || "").trim().toLowerCase();
  if (["connected", "completed", "answered"].includes(status)) return true;
  if (Number(callRow?.duration_seconds || 0) > 0) return true;
  const disp = String(callRow?.disposition || "").trim().toLowerCase();
  return (
    Boolean(disp) &&
    disp !== "unassigned" &&
    !["rnr", "not reachable", "busy", "switched off", "no answer", "failed", "voicemail"].includes(disp)
  );
}

function getUniqueCustomerKey(callRow) {
  if (callRow?.lead_id) {
    return `lead:${String(callRow.lead_id).trim()}`;
  }
  const digits = String(callRow?.phone || "").replace(/\D/g, "");
  if (digits) {
    const normalizedPhone = digits.length >= 10 ? digits.slice(-10) : digits;
    return `phone:${normalizedPhone}`;
  }
  return `call:${String(callRow?.id || "")}`;
}

function resolveAllowedReportUserIds(profiles = [], callerProfile = null) {
  if (!callerProfile?.id) return new Set();
  const myId = String(callerProfile.id);
  const role = String(callerProfile.role || "").trim().toLowerCase();

  if (role === "agent") {
    return new Set([myId]);
  }

  const descendants = getDescendantUserIds(profiles || [], myId);
  descendants.add(myId);

  if (role === "supervisor") {
    const byId = new Map((profiles || []).map((p) => [String(p.id), p]));
    return new Set(
      Array.from(descendants).filter((uid) => {
        if (uid === myId) return true;
        const uRole = String(byId.get(uid)?.role || "").trim().toLowerCase();
        return uRole !== "agent";
      })
    );
  }

  if (role === "team_leader" || role === "team_lead") {
    const byId = new Map((profiles || []).map((p) => [String(p.id), p]));
    return new Set(
      Array.from(descendants).filter((uid) => {
        if (uid === myId) return true;
        const uRole = String(byId.get(uid)?.role || "").trim().toLowerCase();
        return uRole === "agent" || uRole === "telecaller";
      })
    );
  }

  return descendants;
}

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    if (!supabase) {
      return NextResponse.json({ error: "Supabase server client not configured." }, { status: 500 });
    }

    const caller = await resolveCaller(req, supabase);
    if (caller.error || !caller.profile) {
      return NextResponse.json({ error: caller.error || "Unauthorized" }, { status: caller.status || 401 });
    }

    const { searchParams } = new URL(req.url);
    const projectId = searchParams.get("project_id") || searchParams.get("project");
    const sourceFilter = String(searchParams.get("source") || "").trim().toLowerCase();
    const userIdFilter = searchParams.get("user_id");
    const dateWindow = getDateWindow(searchParams);
    const callerRole = String(caller.profile.role || "").trim().toLowerCase();

    const tenantId =
      callerRole === "super_admin"
        ? String(searchParams.get("tenant_id") || caller.profile.tenant_id || "").trim()
        : String(caller.profile.tenant_id || "").trim();

    if (!tenantId) {
      return NextResponse.json(
        {
          error:
            callerRole === "super_admin"
              ? "tenant_id is required to generate tenant-scoped reports."
              : "No tenant assigned to user.",
        },
        { status: 400 }
      );
    }

    const buildCallsQuery = () => {
      let q = supabase
        .from("call_logs")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true });
      if (projectId && projectId !== "all") {
        q = q.eq("project_id", projectId);
      }
      if (dateWindow.start) {
        q = q.gte("created_at", dateWindow.start.toISOString());
      }
      if (dateWindow.end) {
        q = q.lte("created_at", dateWindow.end.toISOString());
      }
      return q;
    };

    const buildLeadsQuery = () => {
      let q = supabase
        .from("leads")
        .select(
          "id, project_id, assigned_to, status, disposition, follow_up_at, source, created_at, last_called_at"
        )
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true });
      if (projectId && projectId !== "all") {
        q = q.eq("project_id", projectId);
      }
      return q;
    };

    let sessionsQuery = supabase
      .from("user_session_logs")
      .select("*")
      .eq("tenant_id", tenantId)
      .gte("logged_in_at", new Date(Date.now() - 35 * 86400000).toISOString())
      .order("logged_in_at", { ascending: false })
      .limit(3000);

    const [
      { data: calls, error: cErr },
      { data: leads, error: lErr },
      { data: rawSessions },
    ] = await Promise.all([
      fetchAllRows((from, to) => buildCallsQuery().range(from, to)),
      fetchAllRows((from, to) => buildLeadsQuery().range(from, to)),
      sessionsQuery.then((res) => (res.error ? { data: [] } : res)),
    ]);

    if (cErr) return NextResponse.json({ error: cErr.message }, { status: 400 });
    if (lErr) return NextResponse.json({ error: lErr.message }, { status: 400 });

    let callList = calls || [];
    let leadList = leads || [];
    let sessionList = Array.isArray(rawSessions) ? rawSessions : [];
    const isFullAdmin =
      HIERARCHY_ADMIN_ROLES.has(caller.profile.role) || callerRole === "super_admin";

    if (!isFullAdmin) {
      let profileRows = [caller.profile];
      if (callerRole !== "agent") {
        const { data: teamProfiles } = await supabase
          .from("profiles")
          .select("id, role, reports_to")
          .eq("tenant_id", tenantId);
        if (Array.isArray(teamProfiles) && teamProfiles.length > 0) {
          profileRows = teamProfiles;
        }
      }

      const allowedUserIds = resolveAllowedReportUserIds(profileRows, caller.profile);

      sessionList = sessionList.filter(
        (s) => s?.user_id && allowedUserIds.has(String(s.user_id))
      );

      if (callerRole === "agent") {
        leadList = leadList.filter(
          (l) => l?.assigned_to && allowedUserIds.has(String(l.assigned_to))
        );
        callList = callList.filter((c) => {
          const actorId = c?.agent_id || c?.user_id || c?.created_by;
          return actorId && allowedUserIds.has(String(actorId));
        });
      } else {
        const { data: members } = await supabase
          .from("campaign_members")
          .select("project_id, user_id");

        const allowedProjectIds = new Set(
          (members || [])
            .filter(
              (m) => m?.project_id && m?.user_id && allowedUserIds.has(String(m.user_id))
            )
            .map((m) => String(m.project_id))
        );

        for (const l of leadList) {
          if (l?.project_id && l?.assigned_to && allowedUserIds.has(String(l.assigned_to))) {
            allowedProjectIds.add(String(l.project_id));
          }
        }

        leadList = leadList.filter(
          (l) =>
            (l?.assigned_to && allowedUserIds.has(String(l.assigned_to))) ||
            (!l?.assigned_to && l?.project_id && allowedProjectIds.has(String(l.project_id)))
        );

        callList = callList.filter((c) => {
          const actorId = c?.agent_id || c?.user_id || c?.created_by;
          if (actorId && allowedUserIds.has(String(actorId))) return true;
          if (c?.project_id && allowedProjectIds.has(String(c.project_id))) return true;
          return false;
        });
      }
    }

    const availableSources = Array.from(
      new Set(
        [...leadList.map((l) => l.source), ...callList.map((c) => c.source || c.provider)]
          .map((s) => String(s || "").trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));

    if (userIdFilter && userIdFilter !== "all") {
      if (userIdFilter === "__unassigned__") {
        if (isFullAdmin) {
          leadList = leadList.filter((l) => !l.assigned_to);
          callList = [];
        } else {
          leadList = [];
          callList = [];
        }
      } else {
        leadList = leadList.filter((l) => String(l.assigned_to || "") === String(userIdFilter));
        callList = callList.filter((c) => {
          const actorId = c?.agent_id || c?.user_id || c?.created_by;
          return String(actorId || "") === String(userIdFilter);
        });
        sessionList = sessionList.filter((s) => String(s?.user_id || "") === String(userIdFilter));
      }
    }

    const sourceFilteredLeads =
      sourceFilter && sourceFilter !== "all"
        ? leadList.filter(
            (l) => String(l.source || "Direct / Unknown").trim().toLowerCase() === sourceFilter
          )
        : leadList;

    const sourceFilteredCalls =
      sourceFilter && sourceFilter !== "all"
        ? callList.filter(
            (c) =>
              String(c.source || c.provider || "Direct / Unknown").trim().toLowerCase() === sourceFilter
          )
        : callList;

    const filteredLeads = sourceFilteredLeads.filter((l) =>
      isInRange(l.created_at || l.last_called_at, dateWindow.start, dateWindow.end)
    );
    const filteredCalls = sourceFilteredCalls.filter((c) =>
      isInRange(c.created_at, dateWindow.start, dateWindow.end)
    );

    const totalCalls = filteredCalls.length;
    const uniqueCalls = new Set(filteredCalls.map(getUniqueCustomerKey)).size;
    const connectedCalls = filteredCalls.filter(isConnectedCall).length;
    const notConnectedCalls = Math.max(0, totalCalls - connectedCalls);
    const connectRate = totalCalls > 0 ? Math.round((connectedCalls / totalCalls) * 100) : 0;
    const totalDuration = filteredCalls.reduce((acc, c) => acc + Number(c.duration_seconds || 0), 0);
    const avgDurationSeconds = totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0;

    const todayEnd = new Date(dateWindow.todayStart.getTime() + DAY_MS - 1);
    const yesterdayEnd = new Date(dateWindow.todayStart.getTime() - 1);

    const todayAddedLeads = sourceFilteredLeads.filter((l) =>
      isInRange(l.created_at, dateWindow.todayStart, todayEnd)
    ).length;
    const yesterdayAddedLeads = sourceFilteredLeads.filter((l) =>
      isInRange(l.created_at, dateWindow.yesterdayStart, yesterdayEnd)
    ).length;
    const previousDayAddedLeads = sourceFilteredLeads.filter((l) =>
      isInRange(l.created_at, dateWindow.prevDayStart, dateWindow.prevDayEnd)
    ).length;

    const dispositionCounts = {};
    for (const c of filteredCalls) {
      const key = c.disposition || "Unassigned";
      dispositionCounts[key] = (dispositionCounts[key] || 0) + 1;
    }

    const leadStatusCounts = {};
    for (const l of filteredLeads) {
      const key = l.status || "new";
      leadStatusCounts[key] = (leadStatusCounts[key] || 0) + 1;
    }

    const sourceMap = new Map();
    for (const l of leadList) {
      const srcLabel = String(l.source || "").trim() || "Direct / Unknown";
      if (!sourceMap.has(srcLabel)) {
        sourceMap.set(srcLabel, {
          source: srcLabel,
          total_leads: 0,
          filtered_leads: 0,
          today_added: 0,
          yesterday_added: 0,
          previous_day_added: 0,
          assigned_leads: 0,
          unassigned_leads: 0,
          completed_leads: 0,
        });
      }
      const item = sourceMap.get(srcLabel);
      item.total_leads += 1;
      if (isInRange(l.created_at || l.last_called_at, dateWindow.start, dateWindow.end)) {
        item.filtered_leads += 1;
      }
      if (isInRange(l.created_at, dateWindow.todayStart, todayEnd)) {
        item.today_added += 1;
      }
      if (isInRange(l.created_at, dateWindow.yesterdayStart, yesterdayEnd)) {
        item.yesterday_added += 1;
      }
      if (isInRange(l.created_at, dateWindow.prevDayStart, dateWindow.prevDayEnd)) {
        item.previous_day_added += 1;
      }
      if (l.assigned_to) {
        item.assigned_leads += 1;
      } else {
        item.unassigned_leads += 1;
      }
      if (
        ["closed", "completed", "converted", "won"].includes(
          String(l.status || "").toLowerCase()
        )
      ) {
        item.completed_leads += 1;
      }
    }

    const sourceBreakdown = Array.from(sourceMap.values()).sort(
      (a, b) => b.filtered_leads - a.filtered_leads || b.total_leads - a.total_leads
    );

    const nowMsSess = Date.now();
    const formattedSessions = sessionList.map((s) => {
      const idleEnd = deriveIdleEnd(s, nowMsSess);
      return {
        id: s.id,
        user_id: s.user_id,
        role: s.role,
        login_at: s.logged_in_at || s.created_at || "",
        logout_at: getRealEnd(s, nowMsSess) || s.ended_at || "",
        last_seen_at: s.last_seen_at || "",
        status: idleEnd
          ? "inactivity_logout"
          : s.status || (s.ended_at ? "logged_out" : "active"),
        device_info: s.device_info || s.ip_address || "-",
      };
    });

    return NextResponse.json({
      filters: {
        date_preset: dateWindow.preset,
        start_date: dateWindow.start ? dateWindow.start.toISOString() : null,
        end_date: dateWindow.end ? dateWindow.end.toISOString() : null,
        source: sourceFilter || "all",
        user_id: userIdFilter || "all",
        project_id: projectId || "all",
        available_sources: availableSources,
      },
      summary: {
        total_calls: totalCalls,
        unique_calls: uniqueCalls,
        connected_calls: connectedCalls,
        not_connected_calls: notConnectedCalls,
        connect_rate: connectRate,
        avg_duration_seconds: avgDurationSeconds,
        total_leads: filteredLeads.length,
        today_added_leads: todayAddedLeads,
        yesterday_added_leads: yesterdayAddedLeads,
        previous_day_added_leads: previousDayAddedLeads,
        scheduled_followups: filteredLeads.filter((l) => Boolean(l.follow_up_at)).length,
      },
      dispositions: dispositionCounts,
      lead_statuses: leadStatusCounts,
      source_breakdown: sourceBreakdown,
      session_logs: formattedSessions,
      recent_calls: filteredCalls.slice(0, 25),
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
