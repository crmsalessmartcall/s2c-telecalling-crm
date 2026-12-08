"use client";

import {
  exportRowsToCsv,
  formatClock,
  formatDateTimeAmPm,
  formatHhMmSs,
} from "@/app/components/reports/reportHelpers";

function StatusIndicator({ active, activeLabel = "Active", inactiveLabel = "Inactive" }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 9px",
        borderRadius: 999,
        fontSize: 11.5,
        fontWeight: 700,
        background: active ? "#dcfce7" : "#fee2e2",
        color: active ? "#166534" : "#991b1b",
        border: `1px solid ${active ? "#86efac" : "#fca5a5"}`,
      }}
    >
      <span
        style={{
          width: 9,
          height: 9,
          borderRadius: "50%",
          background: active ? "#16a34a" : "#dc2626",
          display: "inline-block",
        }}
      />
      {active ? activeLabel : inactiveLabel}
    </span>
  );
}

function SessionStatusBadge({ status }) {
  const normalized = String(status || "active").toLowerCase();
  const isActive = normalized === "active" || normalized === "online";
  const isTakeover =
    normalized.includes("kick") ||
    normalized.includes("terminat") ||
    normalized.includes("replaced") ||
    normalized.includes("superseded");

  const bg = isActive ? "#dcfce7" : isTakeover ? "#fef3c7" : "#f1f5f9";
  const color = isActive ? "#166534" : isTakeover ? "#92400e" : "#334155";
  const border = isActive ? "#86efac" : isTakeover ? "#fcd34d" : "#cbd5e1";

  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 8px",
        borderRadius: 999,
        fontSize: 11.5,
        fontWeight: 700,
        background: bg,
        color,
        border: `1px solid ${border}`,
        textTransform: "capitalize",
      }}
    >
      {status || "Logged Out"}
    </span>
  );
}

export default function AgentTrackingTab({
  agentTrackingReport,
  filteredTrackingRows,
  trackingFilter,
  setTrackingFilter,
  trackingSearch,
  setTrackingSearch,
  sessionRows = [],
  sessionDateYmd = "",
  setSessionDateYmd = () => {},
  maxDateYmd = "",
  sessionSearch = "",
  setSessionSearch = () => {},
  dateStamp,
}) {
  const trackingChartSeries = [
    { label: "Logged In Today", count: agentTrackingReport.loggedInCount, color: "#2563eb" },
    { label: "Active (15m)", count: agentTrackingReport.active15Count, color: "#16a34a" },
    { label: "Active (1h)", count: agentTrackingReport.active1hCount, color: "#0d9488" },
    { label: "Inactive (1h)", count: agentTrackingReport.inactive1hCount, color: "#dc2626" },
    { label: "Not Logged In", count: agentTrackingReport.notLoggedInCount, color: "#64748b" },
  ];
  const trackingMax = Math.max(1, agentTrackingReport.totalCount);

  return (
    <div style={{ marginBottom: 22 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          marginBottom: 12,
        }}
      >
        <div>
          <h4 style={{ margin: 0 }}>
            📊 Graphical Agent Tracking &amp; Daily Calling Activity Report (12-Hour AM/PM)
          </h4>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            Agents logged in today: <strong>{agentTrackingReport.loggedInCount}</strong> of{" "}
            <strong>{agentTrackingReport.totalCount}</strong> · Green = active within window · Red = inactive / not active
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="text"
            placeholder="Search agent name or email..."
            value={trackingSearch}
            onChange={(e) => setTrackingSearch(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              fontSize: 12,
              minWidth: 190,
            }}
          />
          <button
            type="button"
            onClick={() =>
              exportRowsToCsv(
                `agent-tracking-${dateStamp}.csv`,
                [
                  "User ID",
                  "Name",
                  "Email",
                  "Role",
                  "Logged In Today",
                  "Last 15 Mins",
                  "Last 1 Hour",
                  "First Call Time",
                  "Last Call Time",
                  "Connected Calls",
                  "Not Connected Calls",
                  "Total Talktime",
                ],
                filteredTrackingRows.map((r) => [
                  r.user_code,
                  r.name,
                  r.email,
                  r.role,
                  r.loggedInToday ? "Yes" : "No",
                  r.active15Min ? "Green" : "Red",
                  r.active1Hour ? "Green" : "Red",
                  r.firstCallAt ? formatClock(r.firstCallAt) : "-",
                  r.lastCallAt ? formatClock(r.lastCallAt) : "-",
                  r.connectedCalls,
                  r.notConnectedCalls,
                  formatHhMmSs(r.totalTalktime),
                ])
              )
            }
            style={{
              padding: "6px 12px",
              borderRadius: 7,
              border: "1px solid #0f766e",
              background: "#0d9488",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            ⬇️ Export Tracking CSV
          </button>
        </div>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
        {[
          { id: "all", label: `Displaying all ${agentTrackingReport.totalCount} users` },
          { id: "logged_in", label: `Logged In Today (${agentTrackingReport.loggedInCount})` },
          { id: "active_15m", label: `Active Last 15m (${agentTrackingReport.active15Count})` },
          { id: "active_1h", label: `Active Last 1h (${agentTrackingReport.active1hCount})` },
          { id: "inactive", label: `Not Active 1h (${agentTrackingReport.inactive1hCount})` },
          { id: "not_logged_in", label: `Not Logged In (${agentTrackingReport.notLoggedInCount})` },
        ].map((chip) => (
          <button
            key={chip.id}
            type="button"
            onClick={() => setTrackingFilter(chip.id)}
            style={{
              padding: "5px 10px",
              borderRadius: 7,
              border: trackingFilter === chip.id ? "1px solid #1d4ed8" : "1px solid #cbd5e1",
              background: trackingFilter === chip.id ? "#2563eb" : "#ffffff",
              color: trackingFilter === chip.id ? "#ffffff" : "#334155",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div
        style={{
          padding: 14,
          borderRadius: 10,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
          marginBottom: 16,
        }}
      >
        <div style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a", marginBottom: 6 }}>
          Agent Login &amp; Activity Summary Graph ({agentTrackingReport.loggedInCount} /{" "}
          {agentTrackingReport.totalCount} Logged In Today)
        </div>
        <svg
          viewBox="0 0 620 210"
          role="img"
          aria-label="Graphical agent login and activity report"
          style={{ width: "100%", maxWidth: 720, height: "auto", display: "block" }}
        >
          <line x1="145" y1="14" x2="145" y2="188" stroke="#cbd5e1" strokeWidth="1.5" />
          <line x1="145" y1="188" x2="590" y2="188" stroke="#cbd5e1" strokeWidth="1.5" />
          {trackingChartSeries.map((item, index) => {
            const y = 20 + index * 34;
            const width = Math.max(4, Math.round((item.count / trackingMax) * 365));
            return (
              <g key={item.label}>
                <text
                  x="135"
                  y={y + 13}
                  textAnchor="end"
                  fontSize="12"
                  fontWeight="600"
                  fill="#334155"
                >
                  {item.label}
                </text>
                <rect x="152" y={y} width={width} height="18" rx="4" fill={item.color} />
                <text
                  x={160 + width}
                  y={y + 13}
                  fontSize="12"
                  fontWeight="700"
                  fill="#0f172a"
                >
                  {item.count} / {agentTrackingReport.totalCount}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div style={{ overflowX: "auto", marginBottom: 24 }}>
        <table
          border="1"
          cellPadding="8"
          style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
        >
          <thead>
            <tr style={{ background: "#f1f5f9" }}>
              <th>User / Email</th>
              <th>Role</th>
              <th>Today Login</th>
              <th>Call Activity in Last 15 Mins</th>
              <th>Call Activity in Last 1 Hour</th>
              <th>First Call Time</th>
              <th>Last Call Time</th>
              <th>Connected Calls</th>
              <th>Not-Connected Calls</th>
              <th>Total Talktime</th>
            </tr>
          </thead>
          <tbody>
            {filteredTrackingRows.map((row) => (
              <tr key={row.user_id}>
                <td>
                  <div>
                    <strong>{row.name}</strong>
                  </div>
                  <div style={{ fontSize: 11.5, color: "#64748b" }}>{row.email}</div>
                </td>
                <td>{row.role}</td>
                <td>
                  <StatusIndicator
                    active={row.loggedInToday}
                    activeLabel="Logged In"
                    inactiveLabel="Not Logged In"
                  />
                </td>
                <td>
                  <StatusIndicator
                    active={row.active15Min}
                    activeLabel="Active (15m)"
                    inactiveLabel="Inactive"
                  />
                </td>
                <td>
                  <StatusIndicator
                    active={row.active1Hour}
                    activeLabel="Active (1h)"
                    inactiveLabel="Inactive"
                  />
                </td>
                <td>{formatClock(row.firstCallAt)}</td>
                <td>{formatClock(row.lastCallAt)}</td>
                <td>{row.connectedCalls}</td>
                <td>{row.notConnectedCalls}</td>
                <td>{formatHhMmSs(row.totalTalktime)}</td>
              </tr>
            ))}
            {filteredTrackingRows.length === 0 && (
              <tr>
                <td colSpan="10">No users match the selected tracking filter.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Dedicated Agent Login / Logout Session Report */}
      <div
        style={{
          padding: 14,
          borderRadius: 10,
          border: "1px solid #cbd5e1",
          background: "#ffffff",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            marginBottom: 10,
          }}
        >
          <div>
            <h4 style={{ margin: 0 }}>
              🔐 Agent Login &amp; Logout Session Report ({sessionRows.length})
            </h4>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              Tracks when each agent logged in and logged out on the portal for the selected date.
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              type="date"
              max={maxDateYmd || undefined}
              value={sessionDateYmd}
              onChange={(e) => setSessionDateYmd(e.target.value)}
              style={{
                padding: "5px 8px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12,
              }}
            />
            <input
              type="text"
              placeholder="Filter agent, status, device..."
              value={sessionSearch}
              onChange={(e) => setSessionSearch(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                fontSize: 12,
                minWidth: 190,
              }}
            />
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  `agent-login-logout-sessions-${sessionDateYmd || dateStamp}.csv`,
                  [
                    "User ID",
                    "Agent Name",
                    "Email",
                    "Role",
                    "Login Time",
                    "Logout Time",
                    "Session Duration",
                    "Status",
                    "Device / Info",
                  ],
                  sessionRows.map((s) => [
                    s.user_code,
                    s.user_name,
                    s.email,
                    s.role,
                    s.login_at ? formatDateTimeAmPm(s.login_at) : "-",
                    s.logout_at ? formatDateTimeAmPm(s.logout_at) : "Still Logged In",
                    s.duration_label,
                    s.status,
                    s.device_info,
                  ])
                )
              }
              style={{
                padding: "6px 12px",
                borderRadius: 7,
                border: "1px solid #0f766e",
                background: "#0d9488",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              ⬇️ Download Session CSV
            </button>
          </div>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table
            border="1"
            cellPadding="8"
            style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}
          >
            <thead>
              <tr style={{ background: "#f1f5f9" }}>
                <th>Agent / Email</th>
                <th>Role</th>
                <th>Logged In At</th>
                <th>Logged Out At</th>
                <th>Session Duration</th>
                <th>Status</th>
                <th>Device / Details</th>
              </tr>
            </thead>
            <tbody>
              {sessionRows.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div>
                      <strong>{s.user_name}</strong>
                    </div>
                    <div style={{ fontSize: 11.5, color: "#64748b" }}>{s.email}</div>
                  </td>
                  <td>{s.role}</td>
                  <td>{s.login_at ? formatDateTimeAmPm(s.login_at) : "-"}</td>
                  <td>
                    {s.logout_at ? (
                      formatDateTimeAmPm(s.logout_at)
                    ) : (
                      <span style={{ color: "#15803d", fontWeight: 600 }}>Still Logged In</span>
                    )}
                  </td>
                  <td>{s.duration_label}</td>
                  <td>
                    <SessionStatusBadge status={s.status} />
                  </td>
                  <td>{s.device_info || "-"}</td>
                </tr>
              ))}
              {sessionRows.length === 0 && (
                <tr>
                  <td colSpan="7">No login/logout session records found for the selected date.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
