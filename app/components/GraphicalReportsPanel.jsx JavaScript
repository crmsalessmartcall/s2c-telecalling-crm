"use client";

import { useMemo } from "react";

function HorizontalBarChart({ title, subtitle, items = [], maxValue = 1 }) {
  const safeMax = Math.max(1, Number(maxValue || 1));
  const chartHeight = Math.max(70, items.length * 34 + 28);

  return (
    <div
      style={{
        padding: 14,
        borderRadius: 10,
        border: "1px solid #cbd5e1",
        background: "#ffffff",
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>{title}</div>
      {subtitle && (
        <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2, marginBottom: 8 }}>
          {subtitle}
        </div>
      )}

      {items.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b", padding: "12px 0" }}>
          No data available for current filters.
        </div>
      ) : (
        <svg
          viewBox={`0 0 600 ${chartHeight}`}
          role="img"
          aria-label={title}
          style={{ width: "100%", height: "auto", display: "block" }}
        >
          <line
            x1="150"
            y1="10"
            x2="150"
            y2={chartHeight - 12}
            stroke="#cbd5e1"
            strokeWidth="1.5"
          />
          <line
            x1="150"
            y1={chartHeight - 12}
            x2="585"
            y2={chartHeight - 12}
            stroke="#cbd5e1"
            strokeWidth="1.5"
          />
          {items.map((item, index) => {
            const y = 16 + index * 32;
            const val = Number(item.value || 0);
            const width = Math.max(4, Math.round((val / safeMax) * 350));
            return (
              <g key={`${item.label}-${index}`}>
                <text
                  x="140"
                  y={y + 13}
                  textAnchor="end"
                  fontSize="11.5"
                  fontWeight="600"
                  fill="#334155"
                >
                  {String(item.label).slice(0, 22)}
                </text>
                <rect x="156" y={y} width={width} height="17" rx="4" fill={item.color || "#2563eb"} />
                <text
                  x={164 + width}
                  y={y + 13}
                  fontSize="11.5"
                  fontWeight="700"
                  fill="#0f172a"
                >
                  {val}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

export default function GraphicalReportsPanel({
  summary = {},
  dispositionBreakdown = [],
  campaignBreakdown = [],
  sourceBreakdown = [],
}) {
  const funnelBars = useMemo(
    () => [
      { label: "Open Leads", value: summary.open_leads || 0, color: "#2563eb" },
      { label: "Pending / Follow-Up", value: summary.pending_leads || 0, color: "#d97706" },
      { label: "Completed / Closed", value: summary.completed_leads || 0, color: "#16a34a" },
      { label: "Unassigned Leads", value: summary.unassigned_leads || 0, color: "#64748b" },
    ],
    [summary]
  );

  const dispositionBars = useMemo(
    () =>
      (dispositionBreakdown || []).slice(0, 6).map((d, idx) => ({
        label: d.disposition,
        value: d.total_calls || 0,
        color: ["#0d9488", "#2563eb", "#7c3aed", "#ea580c", "#16a34a", "#dc2626"][idx % 6],
      })),
    [dispositionBreakdown]
  );

  const campaignBars = useMemo(
    () =>
      (campaignBreakdown || []).slice(0, 6).map((c) => ({
        label: c.campaign_name,
        value: c.total_calls || c.total_leads || 0,
        color: "#1d4ed8",
      })),
    [campaignBreakdown]
  );

  const sourceBars = useMemo(
    () =>
      (sourceBreakdown || []).slice(0, 6).map((s) => ({
        label: s.source,
        value: s.filtered_leads ?? s.total_leads ?? 0,
        color: "#0f766e",
      })),
    [sourceBreakdown]
  );

  const funnelMax = Math.max(1, ...funnelBars.map((i) => i.value));
  const dispMax = Math.max(1, ...dispositionBars.map((i) => i.value));
  const campMax = Math.max(1, ...campaignBars.map((i) => i.value));
  const sourceMax = Math.max(1, ...sourceBars.map((i) => i.value));

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
        gap: 14,
        marginBottom: 20,
      }}
    >
      <HorizontalBarChart
        title="🗂️ Lead Funnel & Workload Graph"
        subtitle="Breakdown of open, follow-up pending, closed, and unassigned leads"
        items={funnelBars}
        maxValue={funnelMax}
      />
      <HorizontalBarChart
        title="🏷️ Top Dispositions Graph"
        subtitle="Call count across top call outcomes"
        items={dispositionBars}
        maxValue={dispMax}
      />
      <HorizontalBarChart
        title="📊 Campaign Activity Graph"
        subtitle="Call / lead volume across top campaigns"
        items={campaignBars}
        maxValue={campMax}
      />
      <HorizontalBarChart
        title="📥 Source Lead Intake Graph"
        subtitle="Leads by acquisition source in current scope"
        items={sourceBars}
        maxValue={sourceMax}
      />
    </div>
  );
}
