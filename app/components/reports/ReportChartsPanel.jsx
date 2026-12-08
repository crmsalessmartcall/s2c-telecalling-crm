"use client";

import { useMemo, useState } from "react";

function HorizontalBarChart({ title, subtitle, items = [], maxValue = 1, unit = "" }) {
  const safeMax = Math.max(1, Number(maxValue || 1));
  const chartHeight = Math.max(74, items.length * 34 + 28);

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
            const width = Math.max(4, Math.round((val / safeMax) * 340));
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
                <rect
                  x="156"
                  y={y}
                  width={width}
                  height="17"
                  rx="4"
                  fill={item.color || "#2563eb"}
                />
                <text
                  x={164 + width}
                  y={y + 13}
                  fontSize="11.5"
                  fontWeight="700"
                  fill="#0f172a"
                >
                  {val}
                  {unit}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

function polarToCartesian(cx, cy, radius, angleInDegrees) {
  const angleInRadians = ((angleInDegrees - 90) * Math.PI) / 180.0;
  return {
    x: cx + radius * Math.cos(angleInRadians),
    y: cy + radius * Math.sin(angleInRadians),
  };
}

function describeDonutSlice(cx, cy, outerRadius, innerRadius, startAngle, endAngle) {
  const sweep = endAngle - startAngle;
  if (sweep >= 359.99) {
    return [
      `M ${cx} ${cy - outerRadius}`,
      `A ${outerRadius} ${outerRadius} 0 1 0 ${cx} ${cy + outerRadius}`,
      `A ${outerRadius} ${outerRadius} 0 1 0 ${cx} ${cy - outerRadius}`,
      `M ${cx} ${cy - innerRadius}`,
      `A ${innerRadius} ${innerRadius} 0 1 1 ${cx} ${cy + innerRadius}`,
      `A ${innerRadius} ${innerRadius} 0 1 1 ${cx} ${cy - innerRadius}`,
      "Z",
    ].join(" ");
  }

  const outerStart = polarToCartesian(cx, cy, outerRadius, startAngle);
  const outerEnd = polarToCartesian(cx, cy, outerRadius, endAngle);
  const innerEnd = polarToCartesian(cx, cy, innerRadius, endAngle);
  const innerStart = polarToCartesian(cx, cy, innerRadius, startAngle);
  const largeArcFlag = sweep > 180 ? 1 : 0;

  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArcFlag} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArcFlag} 0 ${innerStart.x} ${innerStart.y}`,
    "Z",
  ].join(" ");
}

function DonutChart({ title, subtitle, items = [], centerLabel = "Total" }) {
  const positiveItems = useMemo(
    () => (items || []).filter((item) => Number(item.value || 0) > 0),
    [items]
  );
  const totalValue = useMemo(
    () => positiveItems.reduce((sum, item) => sum + Number(item.value || 0), 0),
    [positiveItems]
  );

  const slices = useMemo(() => {
    if (totalValue <= 0) return [];
    let currentAngle = 0;
    return positiveItems.map((item, idx) => {
      const val = Number(item.value || 0);
      const angle = (val / totalValue) * 360;
      const startAngle = currentAngle;
      const endAngle = currentAngle + angle;
      currentAngle = endAngle;
      return {
        ...item,
        index: idx,
        value: val,
        pct: Math.round((val / totalValue) * 100),
        path: describeDonutSlice(75, 75, 62, 36, startAngle, endAngle),
      };
    });
  }, [positiveItems, totalValue]);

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
        <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2, marginBottom: 10 }}>
          {subtitle}
        </div>
      )}

      {slices.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b", padding: "16px 0" }}>
          No data available for current filters.
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          <svg
            viewBox="0 0 150 150"
            role="img"
            aria-label={title}
            style={{ width: 150, height: 150, flexShrink: 0 }}
          >
            {slices.map((slice) => (
              <path
                key={`${slice.label}-${slice.index}`}
                d={slice.path}
                fill={slice.color || "#2563eb"}
                stroke="#ffffff"
                strokeWidth="1.5"
                fillRule="evenodd"
              />
            ))}
            <text
              x="75"
              y="71"
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="600"
              fill="#64748b"
            >
              {centerLabel}
            </text>
            <text
              x="75"
              y="87"
              textAnchor="middle"
              fontSize="16"
              fontWeight="700"
              fill="#0f172a"
            >
              {totalValue}
            </text>
          </svg>

          <div style={{ display: "grid", gap: 6, flex: 1, minWidth: 150 }}>
            {slices.map((slice) => (
              <div
                key={`legend-${slice.label}-${slice.index}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 12,
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7, color: "#334155" }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      background: slice.color || "#2563eb",
                      display: "inline-block",
                      flexShrink: 0,
                    }}
                  />
                  <span>{slice.label}</span>
                </span>
                <strong style={{ color: "#0f172a" }}>
                  {slice.value} ({slice.pct}%)
                </strong>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function ReportChartsPanel({
  summary = {},
  dispositionBreakdown = [],
  campaignBreakdown = [],
  sourceBreakdown = [],
}) {
  const [chartStyle, setChartStyle] = useState("all");

  const callConnectDonutItems = useMemo(() => {
    const connected = Number(summary.connected_calls || 0);
    const notConnected = Number(summary.not_connected_calls || 0);
    return [
      { label: "Connected Calls", value: connected, color: "#16a34a" },
      { label: "Not Connected", value: notConnected, color: "#dc2626" },
    ];
  }, [summary]);

  const funnelDonutItems = useMemo(
    () => [
      { label: "Open Leads", value: Number(summary.open_leads || 0), color: "#2563eb" },
      { label: "Pending / Follow-Up", value: Number(summary.pending_leads || 0), color: "#d97706" },
      { label: "Completed / Closed", value: Number(summary.completed_leads || 0), color: "#16a34a" },
      { label: "Unassigned Leads", value: Number(summary.unassigned_leads || 0), color: "#64748b" },
    ],
    [summary]
  );

  const callOutcomeBars = useMemo(() => {
    const total = Number(summary.total_calls || 0);
    const connected = Number(summary.connected_calls || 0);
    const notConnected = Number(summary.not_connected_calls || 0);
    return [
      { label: "Total Calls", value: total, color: "#1d4ed8" },
      { label: "Connected Calls", value: connected, color: "#16a34a" },
      { label: "Not Connected", value: notConnected, color: "#dc2626" },
    ];
  }, [summary]);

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

  const callMax = Math.max(1, ...callOutcomeBars.map((i) => i.value));
  const funnelMax = Math.max(1, ...funnelBars.map((i) => i.value));
  const dispMax = Math.max(1, ...dispositionBars.map((i) => i.value));
  const campMax = Math.max(1, ...campaignBars.map((i) => i.value));
  const sourceMax = Math.max(1, ...sourceBars.map((i) => i.value));

  const showDonuts = chartStyle === "all" || chartStyle === "donut";
  const showBars = chartStyle === "all" || chartStyle === "bar";

  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        {[
          { id: "all", label: "All Charts (Donut + Bar)" },
          { id: "donut", label: "Pie / Donut Charts" },
          { id: "bar", label: "Bar Charts" },
        ].map((mode) => (
          <button
            key={mode.id}
            type="button"
            onClick={() => setChartStyle(mode.id)}
            style={{
              padding: "5px 11px",
              borderRadius: 7,
              border: chartStyle === mode.id ? "1px solid #1d4ed8" : "1px solid #cbd5e1",
              background: chartStyle === mode.id ? "#2563eb" : "#ffffff",
              color: chartStyle === mode.id ? "#ffffff" : "#334155",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {mode.label}
          </button>
        ))}
      </div>

      {showDonuts && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
            gap: 14,
            marginBottom: showBars ? 14 : 0,
          }}
        >
          <DonutChart
            title="🍩 Call Connect Share (Donut)"
            subtitle={`Connected vs not-connected ratio (${summary.connect_rate || 0}% connect rate)`}
            items={callConnectDonutItems}
            centerLabel="Calls"
          />
          <DonutChart
            title="🥧 Lead Funnel Share (Donut)"
            subtitle="Share of open, pending follow-up, closed, and unassigned leads"
            items={funnelDonutItems}
            centerLabel="Leads"
          />
        </div>
      )}

      {showBars && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
            gap: 14,
          }}
        >
          <HorizontalBarChart
            title="📞 Calling & Connect Chart"
            subtitle={`Total vs connected vs not-connected calls (${summary.connect_rate || 0}% connect rate)`}
            items={callOutcomeBars}
            maxValue={callMax}
          />
          <HorizontalBarChart
            title="🗂️ Lead Funnel & Workload Chart"
            subtitle="Breakdown of open, follow-up pending, closed, and unassigned leads"
            items={funnelBars}
            maxValue={funnelMax}
          />
          <HorizontalBarChart
            title="🏷️ Top Dispositions Chart"
            subtitle="Call count across top call outcomes"
            items={dispositionBars}
            maxValue={dispMax}
          />
          <HorizontalBarChart
            title="📊 Campaign Activity Chart"
            subtitle="Call / lead volume across top campaigns"
            items={campaignBars}
            maxValue={campMax}
          />
          <HorizontalBarChart
            title="📥 Source Lead Intake Chart"
            subtitle="Leads by acquisition source in current 1-month window"
            items={sourceBars}
            maxValue={sourceMax}
          />
        </div>
      )}
    </div>
  );
}
