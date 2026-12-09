"use client";
 
import { useMemo, useState } from "react";

export default function TemplateVariablesPicker({
  variables = [],
  defaultPlaceholders = {},
  onChangeDefaultPlaceholder,
  onInsertToken,
  title = "Allowed Template Variables & Default Placeholders",
  subtitle = "Click + Insert to insert a variable into your template. If a lead's value is blank, its default placeholder is used (or left empty if no default is set).",
}) {
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return variables;
    return (variables || []).filter(
      (v) =>
        v.token.toLowerCase().includes(q) ||
        v.label.toLowerCase().includes(q) ||
        v.source.toLowerCase().includes(q) ||
        String(defaultPlaceholders[v.key] ?? "")
          .toLowerCase()
          .includes(q)
    );
  }, [variables, search, defaultPlaceholders]);

  return (
    <div
      style={{
        border: "1px solid #cbd5e1",
        borderRadius: 8,
        background: "#ffffff",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          padding: "10px 12px",
          background: "#f8fafc",
          borderBottom: "1px solid #e2e8f0",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>{title}</div>
          <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>{subtitle}</div>
        </div>
        <input
          type="text"
          placeholder="Search variables..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            padding: "6px 10px",
            borderRadius: 6,
            border: "1px solid #cbd5e1",
            fontSize: 12,
            minWidth: 190,
            background: "#ffffff",
          }}
        />
      </div>

      <div style={{ maxHeight: 260, overflowY: "auto" }}>
        <table
          cellPadding="7"
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: 12,
          }}
        >
          <thead>
            <tr
              style={{
                background: "#f1f5f9",
                textAlign: "left",
                color: "#334155",
                position: "sticky",
                top: 0,
                zIndex: 1,
              }}
            >
              <th style={{ borderBottom: "1px solid #e2e8f0" }}>Variable</th>
              <th style={{ borderBottom: "1px solid #e2e8f0" }}>Field / Source</th>
              <th style={{ borderBottom: "1px solid #e2e8f0" }}>Default Placeholder (If Blank)</th>
              <th style={{ borderBottom: "1px solid #e2e8f0", textAlign: "right" }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((item) => {
              const placeholderVal = Object.prototype.hasOwnProperty.call(
                defaultPlaceholders,
                item.key
              )
                ? defaultPlaceholders[item.key]
                : item.defaultPlaceholder || "";

              return (
                <tr key={item.key} style={{ borderBottom: "1px solid #f1f5f9" }}>
                  <td>
                    <code
                      style={{
                        color: "#0f766e",
                        background: "#f0fdfa",
                        padding: "2px 6px",
                        borderRadius: 4,
                        fontWeight: 600,
                      }}
                    >
                      {item.token}
                    </code>
                  </td>
                  <td>
                    <div style={{ fontWeight: 600, color: "#1e293b" }}>{item.label}</div>
                    <div style={{ fontSize: 11, color: "#64748b" }}>{item.source}</div>
                  </td>
                  <td>
                    <input
                      type="text"
                      placeholder="Leave blank if none"
                      value={placeholderVal}
                      onChange={(e) => onChangeDefaultPlaceholder?.(item.key, e.target.value)}
                      style={{
                        width: "100%",
                        maxWidth: 220,
                        padding: "4px 8px",
                        borderRadius: 5,
                        border: "1px solid #cbd5e1",
                        fontSize: 12,
                        boxSizing: "border-box",
                      }}
                    />
                  </td>
                  <td style={{ textAlign: "right" }}>
                    <button
                      type="button"
                      onClick={() => onInsertToken?.(item.token, item.key)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 5,
                        border: "1px solid #047857",
                        background: "#059669",
                        color: "#ffffff",
                        fontWeight: 700,
                        fontSize: 11.5,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      + Insert
                    </button>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={4} style={{ textAlign: "center", color: "#64748b", padding: 14 }}>
                  No matching variables found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
