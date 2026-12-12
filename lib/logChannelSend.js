"use client";
import { supabase } from "@/lib/supabaseClient";

// Fire-and-forget: record that an agent opened SMS / WhatsApp / Email to a lead.
// Never throws and never blocks the send.
export function logChannelSend({ channel, leadId, projectId, templateId, source } = {}) {
  const ch = String(channel || "").toLowerCase();
  if (!["sms", "whatsapp", "email"].includes(ch)) return;
  (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) return;
      await fetch("/api/channel-sends", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          channel: ch,
          lead_id: leadId || undefined,
          project_id: projectId || undefined,
          template_id: templateId || undefined,
          source: source || undefined,
        }),
        keepalive: true,
      });
    } catch {
      /* tracking must never break sending */
    }
  })();
}
