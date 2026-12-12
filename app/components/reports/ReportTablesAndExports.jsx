"use client";

import ReportChartsPanel from "@/app/components/reports/ReportChartsPanel";
import { exportRowsToCsv, formatDuration } from "@/app/components/reports/reportHelpers";

export default function ReportTablesAndExports({
  activeReportTab,
  isAgentRole,
  dateStamp,
  maxDateYmd = "",
  summary,
  dispositions,
  leadStatuses,
  recentCalls,
  campaignBreakdown,
  agentBreakdown,
  sourceBreakdown,
  dispositionBreakdown,
  hourlyReportRows = [],
  hourlyReportDate = "",
  setHourlyReportDate = () => {},
  handleDownloadHourlyCsv = () => {},
  transactionRows,
  filteredCallLogsForTab,
  callSearch,
  setCallSearch,
  userById,
  projectNameById,
  handleDownloadTransactionsAndFormCsv,
  schedules,
  scheduleName,
  setScheduleName,
  scheduleFrequency,
  setScheduleFrequency,
  scheduleTimeIst,
  setScheduleTimeIst,
  scheduleFormat,
  setScheduleFormat,
  scheduleNotice,
  handleAddSchedule,
  handleRunScheduleNow,
  handleToggleSchedule,
  handleDeleteSchedule,
  canEditLeadStatus = false,
  statusOptionsForProject = () => [],
  onChangeLeadStatus = () => {},
  savingStatusRowId = "",
  statusEditError = "",
}) {
  if (activeReportTab === "hourly_report") {
    const totalHourlyCalls = hourlyReportRows.reduce(
      (sum, r) => sum + Number(r.calls_made || 0),
      0
    );
    const peakLoggedInAgents = hourlyReportRows.reduce(
      (max, r) => Math.max(max, Number(r.logged_in_agents || 0)),
      0
    );

    return (
      <div style={{ marginBottom: 20 }}>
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
              🕒 Hourly Calls &amp; Logged-In Agents Report (12-Hour AM/PM)
            </h4>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              Date: <strong>{hourlyReportDate || dateStamp}</strong> · Total Calls in Day:{" "}
              <strong>{totalHourlyCalls}</strong> · Peak Logged-In Agents in an Hour:{" "}
              <strong>{peakLoggedInAgents}</strong>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
              Select Date:
            </label>
            <input
              type="date"
              max={maxDateYmd || undefined}
              value={hourlyReportDate}
              onChange={(e) => setHourlyReportDate(e.target.value)}
              style={{
                padding: "5px 8px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                background: "#ffffff",
                fontSize: 12.5,
              }}
            />

            <button
              type="button"
              onClick={handleDownloadHourlyCsv}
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
              ⬇️ Download Hourly CSV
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
                <th>Hour Slot (12-Hr AM/PM)</th>
                <th>Calls Made</th>
                <th>Connected Calls</th>
                <th>Logged-In Agents</th>
                <th>Logged-In Agent Names</th>
              </tr>
            </thead>
            <tbody>
              {hourlyReportRows.map((slot) => (
                <tr key={slot.hour24}>
                  <td>
                    <strong>{slot.slot_label}</strong>
                  </td>
                  <td>
                    <strong>{slot.calls_made}</strong>
                  </td>
                  <td>{slot.connected_calls}</td>
                  <td>
                    <strong>{slot.logged_in_agents}</strong>
                  </td>
                  <td>
                    {slot.agent_names && slot.agent_names.length > 0
                      ? slot.agent_names.join(", ")
                      : "-"}
                  </td>
                </tr>
              ))}
              {hourlyReportRows.length === 0 && (
                <tr>
                  <td colSpan="5">No hourly records available for this date.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (activeReportTab === "graphical_charts") {
    return (
      <div style={{ marginBottom: 22 }}>
        <h4 style={{ marginTop: 0, marginBottom: 10 }}>
          📊 Graphical Performance &amp; Pipeline Charts
        </h4>
        <ReportChartsPanel
          summary={summary}
          dispositionBreakdown={dispositionBreakdown}
          campaignBreakdown={campaignBreakdown}
          sourceBreakdown={sourceBreakdown}
        />
      </div>
    );
  }

  if (activeReportTab === "scheduled_exports") {
    return (
      <div style={{ marginBottom: 20 }}>
        <h4 style={{ marginTop: 0 }}>⏰ Scheduled &amp; Multi-Sheet Report Exports</h4>
        <p style={{ fontSize: 12.5, color: "#64748b", marginTop: 0 }}>
          Save recurring export schedules (capturing your current 1-month max filter view) or run an immediate Multi-Sheet (.xls) / Transaction + Form CSV export.
        </p>

        <form
          onSubmit={handleAddSchedule}
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
            padding: 12,
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            background: "#f8fafc",
            marginBottom: 14,
          }}
        >
          <input
            type="text"
            placeholder="Schedule name (e.g. Daily SV/TL/Agent Pack)"
            value={scheduleName}
            onChange={(e) => setScheduleName(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
              minWidth: 220,
            }}
          />

          <select
            value={scheduleFrequency}
            onChange={(e) => setScheduleFrequency(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
            }}
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly (Max 1-Month Window)</option>
          </select>

          <input
            type="time"
            value={scheduleTimeIst}
            onChange={(e) => setScheduleTimeIst(e.target.value)}
            style={{
              padding: "5px 8px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
            }}
          />

          <select
            value={scheduleFormat}
            onChange={(e) => setScheduleFormat(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: 7,
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              fontSize: 12.5,
            }}
          >
            <option value="multisheet_xls">Multi-Sheet Workbook (.xls)</option>
            <option value="csv_transactions_form">Transactions + Custom Form (.csv)</option>
          </select>

          <button
            type="submit"
            style={{
              padding: "6px 14px",
              borderRadius: 7,
              border: "1px solid #1d4ed8",
              background: "#2563eb",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            + Save Schedule
          </button>
        </form>

        {scheduleNotice && (
          <div
            style={{
              padding: "8px 12px",
              borderRadius: 7,
              background: "#ecfdf5",
              border: "1px solid #a7f3d0",
              color: "#065f46",
              fontSize: 12.5,
              fontWeight: 600,
              marginBottom: 12,
            }}
          >
            {scheduleNotice}
          </div>
        )}

        <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f1f5f9" }}>
              <th>Schedule Name</th>
              <th>Frequency</th>
              <th>Time (IST)</th>
              <th>Format</th>
              <th>Status</th>
              <th>Last Exported</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {schedules.map((s) => (
              <tr key={s.id}>
                <td><strong>{s.name}</strong></td>
                <td style={{ textTransform: "capitalize" }}>{s.frequency}</td>
                <td>{s.timeIst}</td>
                <td>
                  {s.format === "csv_transactions_form"
                    ? "Transactions + Form CSV"
                    : "Multi-Sheet (.xls)"}
                </td>
                <td>{s.active ? "Active" : "Paused"}</td>
                <td>{s.lastRunAt || "Never"}</td>
                <td>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() => handleRunScheduleNow(s)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 6,
                        border: "1px solid #0f766e",
                        background: "#0d9488",
                        color: "#ffffff",
                        fontWeight: 700,
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      Run &amp; Download
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleSchedule(s.id)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        background: "#ffffff",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      {s.active ? "Pause" : "Resume"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSchedule(s.id)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 6,
                        border: "1px solid #fecaca",
                        background: "#fef2f2",
                        color: "#b91c1c",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {schedules.length === 0 && (
              <tr>
                <td colSpan="7">No scheduled exports configured yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  if (activeReportTab === "transactions") {
    return (
      <div style={{ marginBottom: 20 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            marginBottom: 8,
          }}
        >
          <div>
            <h4 style={{ margin: 0 }}>
              🧾 Call Transaction, Disposition &amp; Custom Form Detail ({transactionRows.length})
            </h4>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              Each row preserves an individual call transaction with its disposition outcome and captured custom form fields.
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleDownloadTransactionsAndFormCsv(transactionRows)}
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
            ⬇️ Export All Transactions + Form Fields CSV
          </button>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f1f5f9" }}>
                <th>Transaction ID</th>
                <th>Call Time</th>
                <th>Lead</th>
                <th>Phone</th>
                <th>Campaign</th>
                <th>User</th>
                <th>Disposition Outcome</th>
                <th>Duration</th>
                <th>Custom Form Fields &amp; Notes</th>
              </tr>
            </thead>
            <tbody>
              {transactionRows.slice(0, 100).map((row) => {
                const formEntries = Object.entries(row.custom_form_data || {});
                return (
                  <tr key={row.transaction_id}>
                    <td>{row.transaction_id}</td>
                    <td>{row.call_time}</td>
                    <td>{row.lead_name}</td>
                    <td><strong>{row.phone}</strong></td>
                    <td>{row.campaign_name}</td>
                    <td>{row.user_name}</td>
                    <td><strong>{row.disposition_outcome}</strong></td>
                    <td>{row.duration_seconds}s</td>
                    <td>
                      {formEntries.length > 0 ? (
                        <div>
                          {formEntries.map(([k, v]) => (
                            <div key={k}>
                              <strong>{k}:</strong> {v}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span>-</span>
                      )}
                      {row.notes && row.notes !== "-" && (
                        <div style={{ color: "#475569", marginTop: 4 }}>
                          <strong>Notes:</strong> {row.notes}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {transactionRows.length === 0 && (
                <tr>
                  <td colSpan="9">No call transactions available for the selected filters.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (activeReportTab === "campaign") {
    return (
      <div style={{ marginBottom: 20 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
          }}
        >
          <h4 style={{ margin: 0 }}>📊 Campaign-Wise Performance Report</h4>
          <button
            type="button"
            onClick={() =>
              exportRowsToCsv(
                `campaign-report-${dateStamp}.csv`,
                [
                  "Campaign",
                  "Total Leads",
                  "Today Added",
                  "Yesterday Added",
                  "Assigned",
                  "Unassigned",
                  "Open",
                  "Pending",
                  "Completed",
                  "Total Calls",
                  "Connected Calls",
                ],
                campaignBreakdown.map((r) => [
                  r.campaign_name,
                  r.total_leads,
                  r.today_added,
                  r.yesterday_added,
                  r.assigned_leads,
                  r.unassigned_leads,
                  r.open_leads,
                  r.pending_leads,
                  r.completed_leads,
                  r.total_calls,
                  r.connected_calls,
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
            ⬇️ Export Campaign CSV
          </button>
        </div>
        <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f1f5f9" }}>
              <th>Campaign</th>
              <th>Total Leads</th>
              <th>Today Added</th>
              <th>Yesterday Added</th>
              <th>Assigned</th>
              <th>Unassigned</th>
              <th>Open</th>
              <th>Pending</th>
              <th>Completed</th>
              <th>Calls</th>
              <th>Connected</th>
            </tr>
          </thead>
          <tbody>
            {campaignBreakdown.map((row) => (
              <tr key={row.project_id}>
                <td><strong>{row.campaign_name}</strong></td>
                <td><strong>{row.total_leads}</strong></td>
                <td>{row.today_added}</td>
                <td>{row.yesterday_added}</td>
                <td>{row.assigned_leads}</td>
                <td>{row.unassigned_leads}</td>
                <td>{row.open_leads}</td>
                <td>{row.pending_leads}</td>
                <td>{row.completed_leads}</td>
                <td>{row.total_calls}</td>
                <td>{row.connected_calls}</td>
              </tr>
            ))}
            {campaignBreakdown.length === 0 && (
              <tr>
                <td colSpan="11">No campaign report data available yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  if (activeReportTab === "agent") {
    return (
      <div style={{ marginBottom: 20 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
          }}
        >
          <h4 style={{ margin: 0 }}>
            {isAgentRole
              ? "🧑‍💼 My Performance & Calling Summary"
              : "🧑‍💼 Hierarchy Productivity & Calling Detail"}
          </h4>
          <button
            type="button"
            onClick={() =>
              exportRowsToCsv(
                `hierarchy-performance-${dateStamp}.csv`,
                [
                  "User ID",
                  "Name",
                  "Role",
                  "Assigned Leads",
                  "Open",
                  "Pending",
                  "Completed",
                  "Total Calls",
                  "Unique Calls",
                  "Connected Calls",
                  "Connect Rate %",
                  "Total Talk Time (s)",
                  "Avg Duration (s)",
                ],
                agentBreakdown.map((r) => [
                  r.user_code,
                  r.name,
                  r.role,
                  r.assigned_leads,
                  r.open_leads,
                  r.pending_leads,
                  r.completed_leads,
                  r.total_calls,
                  r.unique_calls ?? r.total_calls,
                  r.connected_calls,
                  `${r.connect_rate}%`,
                  r.total_duration,
                  r.avg_duration,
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
            ⬇️ Export Performance CSV
          </button>
        </div>
        <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f1f5f9" }}>
              <th>User ID</th>
              <th>Name</th>
              <th>Role</th>
              <th>Assigned Leads</th>
              <th>Open</th>
              <th>Pending</th>
              <th>Completed</th>
              <th>Total Calls</th>
              <th>Unique Calls</th>
              <th>Connected</th>
              <th>Connect %</th>
              <th>Talk Time</th>
              <th>Avg Duration</th>
            </tr>
          </thead>
          <tbody>
            {agentBreakdown.map((row) => (
              <tr key={row.user_id}>
                <td>{row.user_code}</td>
                <td><strong>{row.name}</strong></td>
                <td>{row.role}</td>
                <td><strong>{row.assigned_leads}</strong></td>
                <td>{row.open_leads}</td>
                <td>{row.pending_leads}</td>
                <td>{row.completed_leads}</td>
                <td><strong>{row.total_calls}</strong></td>
                <td><strong>{row.unique_calls ?? row.total_calls}</strong></td>
                <td>{row.connected_calls}</td>
                <td>{row.connect_rate}%</td>
                <td>{formatDuration(row.total_duration)}</td>
                <td>{row.avg_duration}s</td>
              </tr>
            ))}
            {agentBreakdown.length === 0 && (
              <tr>
                <td colSpan="13">No performance data available in your hierarchy scope.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  if (activeReportTab === "source") {
    return (
      <div style={{ marginBottom: 20 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
          }}
        >
          <h4 style={{ margin: 0 }}>📥 Source-Wise Lead Intake Report</h4>
          <button
            type="button"
            onClick={() =>
              exportRowsToCsv(
                `source-intake-report-${dateStamp}.csv`,
                [
                  "Source",
                  "Today Added",
                  "Yesterday Added",
                  "Previous Day",
                  "Selected Period",
                  "Total Leads",
                  "Assigned",
                  "Unassigned",
                  "Open",
                  "Pending",
                  "Completed",
                ],
                sourceBreakdown.map((r) => [
                  r.source,
                  r.today_added,
                  r.yesterday_added,
                  r.previous_day_added,
                  r.filtered_leads,
                  r.total_leads,
                  r.assigned_leads,
                  r.unassigned_leads,
                  r.open_leads,
                  r.pending_leads,
                  r.completed_leads,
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
            ⬇️ Export Source CSV
          </button>
        </div>
        <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f1f5f9" }}>
              <th>Source</th>
              <th>Today Added</th>
              <th>Yesterday Added</th>
              <th>Previous Day</th>
              <th>Selected Period</th>
              <th>Total Leads</th>
              <th>Assigned</th>
              <th>Unassigned</th>
              <th>Open</th>
              <th>Pending</th>
              <th>Completed</th>
            </tr>
          </thead>
          <tbody>
            {sourceBreakdown.map((row) => (
              <tr key={row.source}>
                <td><strong>{row.source}</strong></td>
                <td>{row.today_added}</td>
                <td>{row.yesterday_added}</td>
                <td>{row.previous_day_added}</td>
                <td>{row.filtered_leads}</td>
                <td><strong>{row.total_leads}</strong></td>
                <td>{row.assigned_leads}</td>
                <td>{row.unassigned_leads}</td>
                <td>{row.open_leads}</td>
                <td>{row.pending_leads}</td>
                <td>{row.completed_leads}</td>
              </tr>
            ))}
            {sourceBreakdown.length === 0 && (
              <tr>
                <td colSpan="11">No source-wise lead data available yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  if (activeReportTab === "disposition") {
    return (
      <div style={{ marginBottom: 20 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
          }}
        >
          <h4 style={{ margin: 0 }}>🏷️ Full Disposition &amp; Outcome Report</h4>
          <button
            type="button"
            onClick={() =>
              exportRowsToCsv(
                `disposition-report-${dateStamp}.csv`,
                [
                  "Disposition",
                  "Total Calls",
                  "Share %",
                  "Connected Calls",
                  "Not Connected Calls",
                  "Avg Duration (s)",
                ],
                dispositionBreakdown.map((r) => [
                  r.disposition,
                  r.total_calls,
                  `${r.share_pct}%`,
                  r.connected_calls,
                  r.not_connected_calls,
                  r.avg_duration,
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
            ⬇️ Export Disposition CSV
          </button>
        </div>
        <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f1f5f9" }}>
              <th>Disposition</th>
              <th>Total Calls</th>
              <th>Share %</th>
              <th>Connected</th>
              <th>Not Connected</th>
              <th>Avg Duration</th>
            </tr>
          </thead>
          <tbody>
            {dispositionBreakdown.map((row) => (
              <tr key={row.disposition}>
                <td><strong>{row.disposition}</strong></td>
                <td><strong>{row.total_calls}</strong></td>
                <td>{row.share_pct}%</td>
                <td>{row.connected_calls}</td>
                <td>{row.not_connected_calls}</td>
                <td>{row.avg_duration}s</td>
              </tr>
            ))}
            {dispositionBreakdown.length === 0 && (
              <tr>
                <td colSpan="6">No disposition records available yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  if (activeReportTab === "call_logs") {
    return (
      <div style={{ marginBottom: 20 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            marginBottom: 8,
          }}
        >
          <h4 style={{ margin: 0 }}>📋 Detailed Call Logs ({filteredCallLogsForTab.length})</h4>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="text"
              placeholder="Search phone, lead, disposition, user..."
              value={callSearch}
              onChange={(e) => setCallSearch(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                fontSize: 12.5,
                minWidth: 230,
              }}
            />
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  `call-logs-${dateStamp}.csv`,
                  [
                    "Time",
                    "Lead Name",
                    "Phone",
                    "Campaign",
                    "Source",
                    "User",
                    "Provider",
                    "Status",
                    "Lead Status",
                    "Disposition",
                    "Duration (s)",
                    "Notes",
                  ],
                  filteredCallLogsForTab.map((c) => {
                    const u = c.user_id ? userById[c.user_id] : null;
                    return [
                      c.created_at ? new Date(c.created_at).toLocaleString() : "-",
                      c.lead_name || "-",
                      c.phone || "-",
                      c.project_id ? projectNameById[c.project_id] || c.project_id : "-",
                      c.source || "-",
                      u ? u.full_name || u.user_id || u.email : "-",
                      c.provider || "smartcall",
                      c.status || "-",
                      c.lead_status || "-",
                      c.disposition || "-",
                      c.duration_seconds || 0,
                      c.notes || "-",
                    ];
                  })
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
              ⬇️ Export Call Logs CSV
            </button>
          </div>
        </div>
        {statusEditError && (
          <div
            style={{
              padding: "8px 12px",
              borderRadius: 7,
              background: "#fef2f2",
              border: "1px solid #fecaca",
              color: "#991b1b",
              fontSize: 12.5,
              marginBottom: 10,
            }}
          >
            {statusEditError}
          </div>
        )}
        <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f1f5f9" }}>
              <th>Time</th>
              <th>Lead</th>
              <th>Phone</th>
              <th>Campaign</th>
              <th>Source</th>
              <th>User</th>
              <th>Status</th>
              <th>Lead Status</th>
              <th>Disposition</th>
              <th>Duration</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {filteredCallLogsForTab.slice(0, 100).map((c) => {
              const u = c.user_id ? userById[c.user_id] : null;
              return (
                <tr key={c.id}>
                  <td>{c.created_at ? new Date(c.created_at).toLocaleString() : "-"}</td>
                  <td>{c.lead_name || "-"}</td>
                  <td><strong>{c.phone}</strong></td>
                  <td>{c.project_id ? projectNameById[c.project_id] || "-" : "-"}</td>
                  <td>{c.source || "-"}</td>
                  <td>{u ? u.full_name || u.user_id || u.email : "-"}</td>
                  <td>{c.status}</td>
                  <td>
                    {canEditLeadStatus && c.lead_id ? (
                      <select
                        value={c.lead_status || ""}
                        disabled={String(savingStatusRowId) === String(c.id)}
                        onChange={(e) => onChangeLeadStatus(c, e.target.value)}
                        style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12.5 }}
                      >
                        {!c.lead_status && <option value="">-</option>}
                        {statusOptionsForProject(c.project_id, c.lead_status).map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      c.lead_status || "-"
                    )}
                  </td>
                  <td>{c.disposition || "-"}</td>
                  <td>{c.duration_seconds || 0}s</td>
                  <td>{c.notes || "-"}</td>
                </tr>
              );
            })}
            {filteredCallLogsForTab.length === 0 && (
              <tr>
                <td colSpan="11">No call records match the current filters.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  if (activeReportTab === "workload") {
    return (
      <div style={{ marginBottom: 20 }}>
        <h4>🗂️ Lead Workload &amp; Funnel Summary</h4>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
            gap: 12,
            marginBottom: 14,
          }}
        >
          {[
            { label: "Total Leads Added", val: summary.total_leads },
            { label: "Assigned Leads", val: summary.assigned_leads },
            { label: "Unassigned Leads", val: summary.unassigned_leads },
            { label: "Open Leads", val: summary.open_leads },
            { label: "Pending / Follow-Up", val: summary.pending_leads },
            { label: "Completed / Closed", val: summary.completed_leads },
          ].map((item) => (
            <div
              key={item.label}
              style={{
                padding: 12,
                border: "1px solid #cbd5e1",
                borderRadius: 8,
                background: "#ffffff",
              }}
            >
              <div style={{ fontSize: 12, color: "#64748b" }}>{item.label}</div>
              <strong style={{ fontSize: 20, color: "#0f172a" }}>{item.val}</strong>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <ReportChartsPanel
        summary={summary}
        dispositionBreakdown={dispositionBreakdown}
        campaignBreakdown={campaignBreakdown}
        sourceBreakdown={sourceBreakdown}
      />

      <div style={{ marginBottom: 20 }}>
        <h4>📥 Source-Wise Lead Intake Report</h4>
        <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: "#f1f5f9" }}>
              <th>Source</th>
              <th>Today Added</th>
              <th>Yesterday Added</th>
              <th>Previous Day</th>
              <th>Selected Period</th>
              <th>Total Leads</th>
              <th>Assigned</th>
              <th>Unassigned</th>
              <th>Completed</th>
            </tr>
          </thead>
          <tbody>
            {sourceBreakdown.map((row) => (
              <tr key={row.source}>
                <td><strong>{row.source}</strong></td>
                <td>{row.today_added}</td>
                <td>{row.yesterday_added}</td>
                <td>{row.previous_day_added}</td>
                <td>{row.filtered_leads}</td>
                <td><strong>{row.total_leads}</strong></td>
                <td>{row.assigned_leads}</td>
                <td>{row.unassigned_leads}</td>
                <td>{row.completed_leads}</td>
              </tr>
            ))}
            {sourceBreakdown.length === 0 && (
              <tr>
                <td colSpan="9">No source-wise lead data available yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 12,
          marginBottom: 20,
        }}
      >
        <div style={{ padding: 14, border: "1px solid #cbd5e1", borderRadius: 10, background: "#ffffff" }}>
          <h4 style={{ marginTop: 0 }}>🏷️ Calls by Disposition</h4>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {Object.entries(dispositions).map(([k, v]) => (
              <li key={k}>
                {k}: <strong>{v}</strong>
              </li>
            ))}
            {Object.keys(dispositions).length === 0 && <li>No disposition data yet.</li>}
          </ul>
        </div>

        <div style={{ padding: 14, border: "1px solid #cbd5e1", borderRadius: 10, background: "#ffffff" }}>
          <h4 style={{ marginTop: 0 }}>📌 Leads by Status</h4>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {Object.entries(leadStatuses).map(([k, v]) => (
              <li key={k}>
                {k}: <strong>{v}</strong>
              </li>
            ))}
            {Object.keys(leadStatuses).length === 0 && <li>No lead status data yet.</li>}
          </ul>
        </div>
      </div>

      <h4>🕘 Recent Call Activity</h4>
      <table border="1" cellPadding="8" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ background: "#f1f5f9" }}>
            <th>Time</th>
            <th>Phone</th>
            <th>User</th>
            <th>Provider</th>
            <th>Status</th>
            <th>Disposition</th>
            <th>Duration</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {recentCalls.slice(0, 25).map((c) => {
            const u = c.user_id ? userById[c.user_id] : null;
            return (
              <tr key={c.id}>
                <td>{c.created_at ? new Date(c.created_at).toLocaleString() : "-"}</td>
                <td><strong>{c.phone}</strong></td>
                <td>{u ? u.full_name || u.user_id || u.email : "-"}</td>
                <td>{c.provider || "smartcall"}</td>
                <td>{c.status}</td>
                <td>{c.disposition || "-"}</td>
                <td>{c.duration_seconds || 0}s</td>
                <td>{c.notes || "-"}</td>
              </tr>
            );
          })}
          {recentCalls.length === 0 && (
            <tr>
              <td colSpan="8">No call records available yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}
