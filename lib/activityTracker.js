import { getServiceSupabase } from "@/lib/supabaseServer";

export async function recordAdminActivity({
  supabaseClient = null,
  tenantId = null,
  actor = null,
  category = "general",
  action = "activity",
  entityType = null,
  entityId = null,
  entityName = null,
  details = {},
}) {
  try {
    const supabase = supabaseClient || getServiceSupabase();
    if (!supabase) return { ok: false, error: "Supabase client unavailable" };

    let resolvedTenantId = tenantId || actor?.tenant_id || null;

    if (!resolvedTenantId && actor?.id) {
      const { data: actorProf } = await supabase
        .from("profiles")
        .select("tenant_id, full_name, email, role")
        .eq("id", actor.id)
        .maybeSingle();
      if (actorProf?.tenant_id) {
        resolvedTenantId = actorProf.tenant_id;
      }
    }

    const row = {
      tenant_id: resolvedTenantId,
      actor_id: actor?.id || null,
      actor_name:
        actor?.full_name || actor?.user_id || actor?.email || "System",
      actor_email: actor?.email || null,
      actor_role: actor?.role || null,
      category: String(category || "general").trim().toLowerCase(),
      action: String(action || "activity").trim().toLowerCase(),
      entity_type: entityType || null,
      entity_id: entityId ? String(entityId) : null,
      entity_name: entityName ? String(entityName) : null,
      details: details && typeof details === "object" ? details : {},
    };

    const { error } = await supabase.from("admin_activity_logs").insert(row);
    if (error) {
      console.error("[recordAdminActivity] insert error:", error.message, row);
      return { ok: false, error: error.message };
    }

    return { ok: true };
  } catch (err) {
    console.error("[recordAdminActivity] unexpected error:", err?.message || err);
    return { ok: false, error: err?.message || "Unexpected error" };
  }
}
