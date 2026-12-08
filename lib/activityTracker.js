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
    if (!supabase) return;

    const row = {
      tenant_id: tenantId || actor?.tenant_id || null,
      actor_id: actor?.id || null,
      actor_name: actor?.full_name || actor?.user_id || actor?.email || "System",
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
      console.error("[recordAdminActivity] insert error:", error.message);
    }
  } catch (err) {
    console.error("[recordAdminActivity] unexpected error:", err?.message || err);
  }
}
