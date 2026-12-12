"use client";
import { useEffect, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";

const th = { padding: "8px 10px", border: "1px solid #0f172a", background: "#f1f5f9", fontSize: 12.5, textAlign: "left" };
const td = { padding: "7px 10px", border: "1px solid #0f172a", fontSize: 12.5 };

// Small counts report: SMS / WhatsApp / Email sends in the selected report range.
export default function ChannelSendsReport({ session, rangeStart, rangeEnd, userById = {} }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const fromIso = rangeStart ? new Date(rangeStart).toISOString() : "";
  const toIso = rangeEnd ? new Date(rangeEnd).toISOString() : "";

  useEffect(() => {
    if (!session?.access_token) return;
    let off = false;
    (async () => {
      const qs = new URLSearchParams();
      if (fromIso) qs.set("from", fromIso);
      if (toIso) qs.set("to", toIso);
      const res = await safeJsonFetch(`/api/channel-sends?${qs}`, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${session.access_token}` },
      }).catch(() => null);
      if (off) return;
      if (!res?.ok) return setErr(res?.data?.error || "Failed to load send counts.");
      setErr("");
      setData(res.data);
    })();
    return () => { off = true; };
  }, [session?.access_token, fromIso, toIso]);

  const t = data?.totals || {};
  const rows = (data?.by_user || []).slice().sort((a, b) => b.total - a.total);
  return (
    <div>
      <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>💬 SMS / WhatsApp / Email Sends</h3>
      <p style={{ margin: "0 0 10px", fontSize: 12, color: "#64748b" }}>
        Counts of times an agent opened SMS, WhatsApp or Email to a prospect, in the selected report date range.
      </p>
      {err && <div style={{ color: "#b91c1c", fontSize: 12.5 }}>{err}</div>}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        {[["SMS", t.sms], ["WhatsApp", t.whatsapp], ["Email", t.email], ["Total", t.total]].map(([l, v]) => (
          <div key={l} style={{ border: "1px solid #cbd5e1", borderRadius: 8, padding: "8px 14px", minWidth: 110, background: "#f8fafc" }}>
            <div style={{ fontSize: 11.5, color: "#475569" }}>{l}</div>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{v ?? 0}</div>
          </div>
        ))}
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ borderCollapse: "collapse", width: "100%" }}>
          <thead>
            <tr><th style={th}>User</th><th style={th}>Role</th><th style={th}>SMS</th><th style={th}>WhatsApp</th><th style={th}>Email</th><th style={th}>Total</th></tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td style={td} colSpan={6}>No sends recorded in this range.</td></tr>}
            {rows.map((r) => {
              const u = userById[r.user_id];
              return (
                <tr key={r.user_id}>
                  <td style={td}>{u?.full_name || u?.email || r.user_id}</td>
                  <td style={td}>{u?.role || "-"}</td>
                  <td style={td}>{r.sms}</td><td style={td}>{r.whatsapp}</td><td style={td}>{r.email}</td>
                  <td style={{ ...td, fontWeight: 700 }}>{r.total}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
