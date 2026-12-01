import { NextResponse } from "next/server";
import { getServiceSupabase, getCallerProfile } from "@/lib/supabaseServer";
import { computeActiveSeats, getLicensePeriodState } from "@/app/api/admin/tenants/route";
import {
  isOfficialEmail,
  normalizeTelephonyType,
  validateTelephonyAndPhone,
  validateReportingTarget,
} from "@/lib/hierarchy";

const VALID_TEAM_ROLES = new Set(["supervisor", "team_leader", "agent"]);
const GLOBAL_INTERNAL_ROLES = new Set(["billing", "support", "knock", "provisioning"]);
const ALL_MANAGEABLE_ROLES = new Set([
  "supervisor",
  "team_leader",
  "agent",
  "billing",
  "support",
  "knock",
  "provisioning",
]);

function normalizeUserId(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}

function validateUserIdFormat(uid) {
  if (!uid) return "User ID is required.";
  if (uid.length > 20) return "User ID must be at most 20 characters.";
  if (!/^[a-z0-9._-]+$/.test(uid)) {
    return "User ID can only contain lowercase letters, numbers, dots (.), underscores (_), or hyphens (-).";
  }
  return null;
}

async function suggestNextUserId(supabase, desiredId) {
  const base = desiredId.replace(/\d+$/, "") || desiredId.slice(0, 17) || "user";
  const { data: similar } = await supabase
    .from("profiles")
    .select("user_id")
    .ilike("user_id", `${base}%`);

  const taken = new Set(
    (similar || []).map((r) => String(r.user_id || "").trim().toLowerCase())
  );

  if (!taken.has(desiredId)) return desiredId;

  for (let i = 1; i <= 9999; i += 1) {
    const suffix = String(i);
    const candidate = `${base.slice(0, 20 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base.slice(0, 15)}${Date.now().toString().slice(-5)}`;
}

async function insertProfileWithFallback(supabase, payload) {
  const currentPayload = { ...payload };
  const optionalCols = [
    "visible_tabs",
    "hidden_tabs",
    "permissions",
    "created_by_super_admin",
  ];

  for (let attempt = 0; attempt <= optionalCols.length; attempt += 1) {
    const { data, error } = await supabase
      .from("profiles")
      .insert(currentPayload)
      .select()
      .single();

    if (!error) return { data, error: null };

    const badCol = optionalCols.find(
      (col) =>
        col in currentPayload &&
        new RegExp(`\\b${col}\\b|column`, "i").test(String(error.message || ""))
    );
    if (!badCol) {
      return { data: null, error };
    }
    delete currentPayload[badCol];
  }

  return { data: null, error: new Error("Failed to insert profile") };
}

async function updateProfileWithFallback(supabase, profileRowId, updates, tenantId = null) {
  const currentUpdates = { ...updates };
  const optionalCols = [
    "visible_tabs",
    "hidden_tabs",
    "permissions",
    "created_by_super_admin",
  ];

  for (let attempt = 0; attempt <= optionalCols.length; attempt += 1) {
    if (Object.keys(currentUpdates).length === 0) {
      let fetchQ = supabase.from("profiles").select().eq("id", profileRowId);
      if (tenantId) fetchQ = fetchQ.eq("tenant_id", tenantId);
      return fetchQ.single();
    }

    let q = supabase.from("profiles").update(currentUpdates).eq("id", profileRowId);
    if (tenantId) q = q.eq("tenant_id", tenantId);
    const { data, error } = await q.select().single();

    if (!error) return { data, error: null };

    const badCol = optionalCols.find(
      (col) =>
        col in currentUpdates &&
        new RegExp(`\\b${col}\\b|column`, "i").test(String(error.message || ""))
    );
    if (!badCol) {
      return { data: null, error };
    }
    delete currentUpdates[badCol];
  }

  return { data: null, error: new Error("Failed to update profile") };
}

export async function GET(req) {
  try {
    const supabase = getServiceSupabase();
    const caller = await getCallerProfile(req, supabase);
    if (caller.error) {
      return NextResponse.json({ error: caller.error }, { status: caller.status });
    }

    const isSuperAdmin = caller.profile.role === "super_admin";
    const isGlobalStaff =
      GLOBAL_INTERNAL_ROLES.has(caller.profile.role) && !caller.profile.tenant_id;
    const reqTenantId = new URL(req.url).searchParams.get("tenant_id");
    const tenantId = isSuperAdmin || isGlobalStaff
      ? reqTenantId || caller.profile.tenant_id || null
      : caller.profile.tenant_id;

    if (!tenantId && !isSuperAdmin && !isGlobalStaff) {
      return NextResponse.json({ error: "No tenant assigned to caller" }, { status: 400 });
    }

    if ((isSuperAdmin || isGlobalStaff) && !tenantId) {
      const [{ data: users, error: uErr }, { data: periods, error: lpErr }] =
        await Promise.all([
          supabase
            .from("profiles")
            .select("*")
            .in("role", [
              "billing",
              "support",
              "knock",
              "provisioning",
              "super_admin",
              "tenant_admin",
              "agent",
              "team_leader",
              "supervisor",
            ])
            .order("created_at", { ascending: true }),
          supabase
            .from("license_periods")
            .select("id, tenant_id, seat_count, starts_at, ends_at, reason, created_at")
            .order("starts_at", { ascending: false })
            .limit(100),
        ]);

      if (uErr) return NextResponse.json({ error: uErr.message }, { status: 400 });

      const list = (users || []).map((u) => ({
        ...u,
        telephony_type: normalizeTelephonyType(u.telephony_type),
      }));
      const nowMs = Date.now();
      const licenseHistory = lpErr
        ? []
        : (periods || []).map((p) => {
            const statusInfo = getLicensePeriodState(p, nowMs);
            return {
              ...p,
              period_state: statusInfo.state,
              period_label: statusInfo.label,
              is_active_now: statusInfo.isActiveNow,
            };
          });

      return NextResponse.json({
        tenant: null,
        active_seats: 0,
        used_licenses: 0,
        remaining_licenses: 0,
        over_capacity: 0,
        license_periods: licenseHistory,
        users: list,
      });
    }

    const [{ data: tenant }, { data: users, error: uErr }, { data: periods, error: lpErr }] =
      await Promise.all([
        supabase.from("tenants").select("*").eq("id", tenantId).maybeSingle(),
        supabase
          .from("profiles")
          .select("*")
          .or(
            isSuperAdmin || isGlobalStaff
              ? `tenant_id.eq.${tenantId},role.in.(billing,support,knock,provisioning)`
              : `tenant_id.eq.${tenantId}`
          )
          .order("created_at", { ascending: true }),
        supabase
          .from("license_periods")
          .select("id, tenant_id, seat_count, starts_at, ends_at, reason, created_at")
          .eq("tenant_id", tenantId)
          .order("starts_at", { ascending: false }),
      ]);

    if (uErr) return NextResponse.json({ error: uErr.message }, { status: 400 });

    const activeSeats = await computeActiveSeats(supabase, tenantId);
    const list = (users || []).map((u) => ({
      ...u,
      telephony_type: normalizeTelephonyType(u.telephony_type),
    }));
    const usedLicenses = list.filter(
      (u) =>
        u.is_active &&
        u.tenant_id === tenantId &&
        !GLOBAL_INTERNAL_ROLES.has(u.role) &&
        u.role !== "super_admin"
    ).length;
    const nowMs = Date.now();

    const licenseHistory = lpErr
      ? []
      : (periods || []).map((p) => {
          const statusInfo = getLicensePeriodState(p, nowMs);
          return {
            ...p,
            period_state: statusInfo.state,
            period_label: statusInfo.label,
            is_active_now: statusInfo.isActiveNow,
          };
        });

    return NextResponse.json({
      tenant: tenant ? { ...tenant, max_licenses: activeSeats } : null,
      active_seats: activeSeats,
      used_licenses: usedLicenses,
      remaining_licenses: Math.max(0, activeSeats - usedLicenses),
      over_capacity: Math.max(0, usedLicenses - activeSeats),
      license_periods: licenseHistory,
      users: list,
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const supabase = getServiceSupabase();
    const caller = await getCallerProfile(req, supabase);
    if (caller.error) {
      return NextResponse.json({ error: caller.error }, { status: caller.status });
    }

    const isSuperAdmin = caller.profile.role === "super_admin";
    const isTenantAdmin = caller.profile.role === "tenant_admin";

    if (!isSuperAdmin && !isTenantAdmin) {
      return NextResponse.json(
        { error: "Only tenant_admin or super_admin can add users" },
        { status: 403 }
      );
    }

    if (isTenantAdmin && !caller.profile.tenant_id) {
      return NextResponse.json({ error: "No tenant assigned to caller" }, { status: 400 });
    }

    const body = await req.json();
    const fullName = String(body.full_name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const role = String(body.role || "agent").trim();
    const humanUserId = normalizeUserId(body.user_id || body.username);

    if (!fullName || !email || !password || !humanUserId) {
      return NextResponse.json(
        { error: "user_id, full_name, email, and password are required" },
        { status: 400 }
      );
    }

    const idFormatErr = validateUserIdFormat(humanUserId);
    if (idFormatErr) {
      return NextResponse.json({ error: idFormatErr }, { status: 400 });
    }

    if (password.length < 6) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters" },
        { status: 400 }
      );
    }

    const isGlobalInternal = GLOBAL_INTERNAL_ROLES.has(role);
    if (isGlobalInternal && !isSuperAdmin) {
      return NextResponse.json(
        { error: "Only super_admin can create billing, support, knock, or provisioning users" },
        { status: 403 }
      );
    }

    if (!isSuperAdmin && !VALID_TEAM_ROLES.has(role)) {
      return NextResponse.json(
        { error: "Invalid user role. Allowed roles: supervisor, team_leader, agent" },
        { status: 400 }
      );
    }

    if (isSuperAdmin && !ALL_MANAGEABLE_ROLES.has(role)) {
      return NextResponse.json({ error: "Invalid user role specified" }, { status: 400 });
    }

    const telCheck = validateTelephonyAndPhone(body.telephony_type, body.phone_number);
    if (!telCheck.valid) {
      return NextResponse.json({ error: telCheck.error }, { status: 400 });
    }

    // Global staff created by Super Admin have no tenant_id and no seat license restriction.
    // Tenant Admin must stay within active tenant seat capacity.
    const tenantId = isGlobalInternal
      ? null
      : isSuperAdmin
      ? body.tenant_id || caller.profile.tenant_id || null
      : caller.profile.tenant_id;

    let mgrReportsTo = null;
    if (!isGlobalInternal && tenantId) {
      const { data: tenantProfiles } = await supabase
        .from("profiles")
        .select("id, role, is_active")
        .eq("tenant_id", tenantId);

      const profilesById = new Map((tenantProfiles || []).map((p) => [String(p.id), p]));
      const defaultReportsTo =
        body.reports_to !== undefined && body.reports_to !== ""
          ? body.reports_to
          : isTenantAdmin
          ? caller.profile.id
          : null;

      const mgrCheck = validateReportingTarget(role, defaultReportsTo, profilesById, null);
      if (!mgrCheck.valid) {
        return NextResponse.json({ error: mgrCheck.error }, { status: 400 });
      }
      mgrReportsTo = mgrCheck.reports_to;

      if (!isSuperAdmin) {
        const activeSeats = await computeActiveSeats(supabase, tenantId);
        const activeUsersCount = (tenantProfiles || []).filter(
          (u) => u.is_active && !GLOBAL_INTERNAL_ROLES.has(u.role)
        ).length;
        if (activeUsersCount >= activeSeats) {
          return NextResponse.json(
            {
              error: `Seat limit reached (${activeUsersCount}/${activeSeats} active seats). Disable or remove an active user, or add a license block.`,
            },
            { status: 409 }
          );
        }
      }
    }

    const { data: dupUserId } = await supabase
      .from("profiles")
      .select("id")
      .ilike("user_id", humanUserId)
      .maybeSingle();

    if (dupUserId) {
      const suggestion = await suggestNextUserId(supabase, humanUserId);
      return NextResponse.json(
        {
          error: `User ID "${humanUserId}" is already in use. Suggested available User ID: "${suggestion}".`,
          suggestion,
        },
        { status: 409 }
      );
    }

    const { data: dupEmail } = await supabase
      .from("profiles")
      .select("id")
      .ilike("email", email)
      .maybeSingle();

    if (dupEmail) {
      return NextResponse.json(
        { error: "Email already exists. Please use a unique email ID." },
        { status: 409 }
      );
    }

    const { data: authUser, error: authErr } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

    if (authErr) {
      return NextResponse.json({ error: authErr.message }, { status: 400 });
    }

    const profilePayload = {
      id: authUser.user.id,
      tenant_id: tenantId,
      user_id: humanUserId,
      full_name: fullName,
      email,
      role,
      reports_to: mgrReportsTo,
      telephony_type: telCheck.telephony_type,
      phone_number: telCheck.phone_number,
      is_active: true,
      ...(isSuperAdmin ? { created_by_super_admin: true } : {}),
      ...(Array.isArray(body.visible_tabs) ? { visible_tabs: body.visible_tabs } : {}),
      ...(Array.isArray(body.hidden_tabs) ? { hidden_tabs: body.hidden_tabs } : {}),
      ...(body.permissions && typeof body.permissions === "object"
        ? { permissions: body.permissions }
        : {}),
    };

    const { data: created, error: insErr } = await insertProfileWithFallback(
      supabase,
      profilePayload
    );

    if (insErr) {
      await supabase.auth.admin.deleteUser(authUser.user.id).catch(() => {});
      return NextResponse.json({ error: insErr.message }, { status: 400 });
    }

    return NextResponse.json({ user: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(req) {
  try {
    const supabase = getServiceSupabase();
    const caller = await getCallerProfile(req, supabase);
    if (caller.error) {
      return NextResponse.json({ error: caller.error }, { status: caller.status });
    }

    const isSuperAdmin = caller.profile.role === "super_admin";
    const isTenantAdmin = caller.profile.role === "tenant_admin";

    if (!isSuperAdmin && !isTenantAdmin) {
      return NextResponse.json(
        { error: "Only tenant_admin or super_admin can update users" },
        { status: 403 }
      );
    }

    if (isTenantAdmin && !caller.profile.tenant_id) {
      return NextResponse.json({ error: "No tenant assigned to caller" }, { status: 400 });
    }

    const body = await req.json();
    const profileRowId =
      body.id ||
      body.profile_id ||
      body.user_id_pk ||
      (typeof body.is_active === "boolean" || body.action === "reset_password"
        ? body.user_id
        : null);

    if (!profileRowId) {
      return NextResponse.json({ error: "Profile id is required" }, { status: 400 });
    }

    const tenantId = isSuperAdmin
      ? body.tenant_id || caller.profile.tenant_id || null
      : caller.profile.tenant_id;

    let targetQuery = supabase
      .from("profiles")
      .select(
        "id, tenant_id, user_id, full_name, email, is_active, role, reports_to, telephony_type, phone_number"
      )
      .eq("id", profileRowId);

    if (isTenantAdmin && tenantId) {
      targetQuery = targetQuery.eq("tenant_id", tenantId);
    }

    const { data: target } = await targetQuery.maybeSingle();

    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (body.action === "reset_password" || (typeof body.password === "string" && body.password)) {
      const nextPassword = String(body.password || "");
      if (nextPassword.length < 6) {
        return NextResponse.json(
          { error: "New password must be at least 6 characters" },
          { status: 400 }
        );
      }

      const { error: pwErr } = await supabase.auth.admin.updateUserById(profileRowId, {
        password: nextPassword,
      });
      if (pwErr) {
        return NextResponse.json({ error: pwErr.message }, { status: 400 });
      }
    }

    if (typeof body.is_active === "boolean" && Object.keys(body).length <= 3) {
      if (
        !isSuperAdmin &&
        body.is_active &&
        !target.is_active &&
        target.tenant_id &&
        !GLOBAL_INTERNAL_ROLES.has(target.role)
      ) {
        const activeSeats = await computeActiveSeats(supabase, target.tenant_id);
        const { data: members } = await supabase
          .from("profiles")
          .select("id, is_active, role")
          .eq("tenant_id", target.tenant_id);
        const activeUsersCount = (members || []).filter(
          (m) => m.is_active && !GLOBAL_INTERNAL_ROLES.has(m.role)
        ).length;

        if (activeUsersCount >= activeSeats) {
          return NextResponse.json(
            {
              error: `Cannot activate user: all ${activeSeats} active seat(s) are currently in use. Disable another user first or request more seats.`,
            },
            { status: 409 }
          );
        }
      }

      const { data: updated, error: updErr } = await updateProfileWithFallback(
        supabase,
        profileRowId,
        { is_active: body.is_active },
        isTenantAdmin ? tenantId : null
      );

      if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 });
      return NextResponse.json({ user: updated });
    }

    const updates = {};

    if (typeof body.user_id === "string" && body.user_id.trim()) {
      const nextUserId = normalizeUserId(body.user_id);
      const formatErr = validateUserIdFormat(nextUserId);
      if (formatErr) return NextResponse.json({ error: formatErr }, { status: 400 });

      const { data: conflict } = await supabase
        .from("profiles")
        .select("id")
        .ilike("user_id", nextUserId)
        .neq("id", profileRowId)
        .maybeSingle();

      if (conflict) {
        const suggestion = await suggestNextUserId(supabase, nextUserId);
        return NextResponse.json(
          {
            error: `User ID "${nextUserId}" is already in use. Suggested available User ID: "${suggestion}".`,
            suggestion,
          },
          { status: 409 }
        );
      }
      updates.user_id = nextUserId;
    }

    if (typeof body.full_name === "string" && body.full_name.trim()) {
      updates.full_name = body.full_name.trim();
    }

    if (typeof body.email === "string" && body.email.trim()) {
      const cleanEmail = body.email.trim().toLowerCase();
      const nextRoleForCheck = body.role || target.role;
      if (nextRoleForCheck === "tenant_admin") {
        const officialCheck = isOfficialEmail(cleanEmail);
        if (!officialCheck.valid) {
          return NextResponse.json({ error: officialCheck.reason }, { status: 400 });
        }
      }
      if (cleanEmail !== String(target.email || "").toLowerCase()) {
        const { error: authEmailErr } = await supabase.auth.admin.updateUserById(profileRowId, {
          email: cleanEmail,
          email_confirm: true,
        });
        if (authEmailErr) {
          return NextResponse.json({ error: authEmailErr.message }, { status: 400 });
        }
      }
      updates.email = cleanEmail;
    }

    const nextRole =
      typeof body.role === "string" && body.role.trim() ? body.role.trim() : target.role;
    if (nextRole !== target.role) {
      if (GLOBAL_INTERNAL_ROLES.has(nextRole) && !isSuperAdmin) {
        return NextResponse.json(
          { error: "Only super_admin can assign billing, support, knock, or provisioning roles" },
          { status: 403 }
        );
      }
      const allowedRoles = isSuperAdmin
        ? [
            "tenant_admin",
            "supervisor",
            "team_leader",
            "agent",
            "billing",
            "support",
            "knock",
            "provisioning",
          ]
        : ["tenant_admin", "supervisor", "team_leader", "agent"];
      if (!allowedRoles.includes(nextRole)) {
        return NextResponse.json({ error: "Invalid role specified" }, { status: 400 });
      }
      updates.role = nextRole;
    }

    if (isSuperAdmin && "tenant_id" in body) {
      updates.tenant_id = GLOBAL_INTERNAL_ROLES.has(nextRole) ? null : body.tenant_id || null;
    }

    if ("reports_to" in body) {
      const scopeTenant = target.tenant_id || tenantId;
      if (scopeTenant && !GLOBAL_INTERNAL_ROLES.has(nextRole)) {
        const { data: tenantProfiles } = await supabase
          .from("profiles")
          .select("id, role")
          .eq("tenant_id", scopeTenant);
        const profilesById = new Map((tenantProfiles || []).map((p) => [String(p.id), p]));
        const mgrCheck = validateReportingTarget(
          nextRole,
          body.reports_to || null,
          profilesById,
          profileRowId
        );
        if (!mgrCheck.valid) {
          return NextResponse.json({ error: mgrCheck.error }, { status: 400 });
        }
        updates.reports_to = mgrCheck.reports_to;
      } else {
        updates.reports_to = null;
      }
    }

    if ("telephony_type" in body || "phone_number" in body) {
      const rawTelType =
        "telephony_type" in body ? body.telephony_type : target.telephony_type;
      const rawPhone =
        "phone_number" in body ? body.phone_number : target.phone_number;
      const telCheck = validateTelephonyAndPhone(rawTelType, rawPhone);
      if (!telCheck.valid) {
        return NextResponse.json({ error: telCheck.error }, { status: 400 });
      }
      updates.telephony_type = telCheck.telephony_type;
      updates.phone_number = telCheck.phone_number;
    }

    if (typeof body.is_active === "boolean") {
      updates.is_active = body.is_active;
    }

    if (Array.isArray(body.visible_tabs)) {
      updates.visible_tabs = body.visible_tabs;
    }
    if (Array.isArray(body.hidden_tabs)) {
      updates.hidden_tabs = body.hidden_tabs;
    }
    if (body.permissions && typeof body.permissions === "object") {
      updates.permissions = body.permissions;
    }

    if (Object.keys(updates).length === 0 && body.action === "reset_password") {
      return NextResponse.json({ ok: true, password_reset: true, id: profileRowId });
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No valid update fields provided" }, { status: 400 });
    }

    const { data: updatedUser, error: updErr } = await updateProfileWithFallback(
      supabase,
      profileRowId,
      updates,
      isTenantAdmin ? tenantId : null
    );

    if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 });

    return NextResponse.json({ ok: true, user: updatedUser });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(req) {
  try {
    const supabase = getServiceSupabase();
    const caller = await getCallerProfile(req, supabase);
    if (caller.error) {
      return NextResponse.json({ error: caller.error }, { status: caller.status });
    }

    const isSuperAdmin = caller.profile.role === "super_admin";
    const isTenantAdmin = caller.profile.role === "tenant_admin";

    if (!isSuperAdmin && !isTenantAdmin) {
      return NextResponse.json(
        { error: "Only tenant_admin or super_admin can delete users" },
        { status: 403 }
      );
    }

    if (isTenantAdmin && !caller.profile.tenant_id) {
      return NextResponse.json({ error: "No tenant assigned to caller" }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const profileRowId =
      body.id ||
      body.user_id ||
      new URL(req.url).searchParams.get("id") ||
      new URL(req.url).searchParams.get("user_id");

    if (!profileRowId) {
      return NextResponse.json({ error: "User id is required" }, { status: 400 });
    }
    if (profileRowId === caller.profile.id) {
      return NextResponse.json({ error: "You cannot delete your own admin account" }, { status: 400 });
    }

    const tenantId = isSuperAdmin
      ? body.tenant_id ||
        new URL(req.url).searchParams.get("tenant_id") ||
        caller.profile.tenant_id ||
        null
      : caller.profile.tenant_id;

    let targetQuery = supabase
      .from("profiles")
      .select("id, tenant_id")
      .eq("id", profileRowId);

    if (isTenantAdmin && tenantId) {
      targetQuery = targetQuery.eq("tenant_id", tenantId);
    }

    const { data: target } = await targetQuery.maybeSingle();

    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    let delQuery = supabase.from("profiles").delete().eq("id", profileRowId);
    if (isTenantAdmin && tenantId) {
      delQuery = delQuery.eq("tenant_id", tenantId);
    }
    await delQuery;
    await supabase.auth.admin.deleteUser(profileRowId).catch(() => {});

    return NextResponse.json({ ok: true, deleted_id: profileRowId });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
