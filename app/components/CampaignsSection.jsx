"use client";

import { useEffect, useMemo, useState } from "react";
import { safeJsonFetch } from "@/lib/crmHelpers";
import CampaignMembersTab from "@/app/components/campaign/CampaignMembersTab";
import CampaignProspectsTab from "@/app/components/campaign/CampaignProspectsTab";
import CampaignPendingCallsTab from "@/app/components/campaign/CampaignPendingCallsTab";
import ProspectBrowseSection from "@/app/components/ProspectBrowseSection";

const ARCHIVED_STATUSES = ["inactive", "archived", "closed", "completed", "disabled"];
const DELETE_PROJECT_ROLES = new Set(["super_admin", "tenant_admin"]);
const PAGE_SIZE = 5;

function getAuthToken(session) {
  if (session?.access_token) return session.access_token;
  if (typeof window === "undefined") return "";
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.includes("auth-token")) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed?.access_token) return parsed.access_token;
      if (parsed?.currentSession?.access_token) return parsed.currentSession.access_token;
    }
  } catch {
    // ignore storage parse errors
  }
  return "";
}

function isArchivedStatus(status) {
  return ARCHIVED_STATUSES.includes(String(status || "active").toLowerCase());
}

function hasFutureFollowUp(lead, nowMs = Date.now()) {
  if (!lead?.follow_up_at) return false;
  const ms = new Date(lead.follow_up_at).getTime();
  return !Number.isNaN(ms) && ms > nowMs;
}

function isLeadCompletedOrClosed(lead, nowMs = Date.now()) {
  if (hasFutureFollowUp(lead, nowMs)) return false;
  if (lead?.is_closed === true) return true;
  const st = String(lead?.status || "").toLowerCase();
  if (["closed", "converted", "completed", "won", "lost"].includes(st)) {
    return true;
  }
  const disp = String(lead?.disposition || "").trim().toLowerCase();
  if (disp === "close" || disp === "closed") {
    return true;
  }
  return false;
}

function isFollowUpCandidate(lead) {
  const st = String(lead?.status || "").toLowerCase();
  const disp = String(lead?.disposition || "").toLowerCase();
  return Boolean(lead?.follow_up_at) || st === "follow_up" || disp.includes("call back");
}

function isFreshCandidate(lead) {
  if (isFollowUpCandidate(lead)) return false;
  const st = String(lead?.status || "new").toLowerCase();
  return !lead?.last_called_at && !lead?.disposition && st === "new";
}

function isPendingCallQueueItem(lead) {
  if (isLeadCompletedOrClosed(lead)) return false;
  return isFollowUpCandidate(lead) || isFreshCandidate(lead);
}

function getSortTimestamp(item) {
  const raw = item?.updated_at || item?.created_at || 0;
  const ms = new Date(raw).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function getMemberCampaignId(member) {
  return member?.project_id || member?.campaign_id || "";
}

function getItemProjectId(item) {
  return item?.project_id || item?.campaign_id || item?.projectId || "";
}

function CampaignSettingsPanel({
  session,
  profile,
  selectedTenantScope,
  campaign,
  dispositions = [],
  forms = [],
  callFields = [],
  assignedMemberCount = 0,
  canManageCampaign,
  isProvisioningView,
  onPatchCampaign,
  onAddDisposition,
  onDeleteDisposition,
  onSaveForm,
  onDeleteForm,
  onReloadAll,
  onNotify,
}) {
  const [hidePhones, setHidePhones] = useState(Boolean(campaign?.hide_phone_numbers));
  const [savingHidePhone, setSavingHidePhone] = useState(false);

  const [newDispName, setNewDispName] = useState("");
  const [newDispSecondary, setNewDispSecondary] = useState("");
  const [newDispRequiresFollowup, setNewDispRequiresFollowup] = useState(false);

  const [editingFormId, setEditingFormId] = useState(null);
  const [formName, setFormName] = useState("");
  const [linkedDispositions, setLinkedDispositions] = useState([]);
  const [formFieldsDraft, setFormFieldsDraft] = useState([
    { key: "notes", label: "Remark", field_type: "text", options: [] },
  ]);

  useEffect(() => {
    setHidePhones(Boolean(campaign?.hide_phone_numbers));
  }, [campaign?.id, campaign?.hide_phone_numbers]);

  async function handleSaveHidePhoneSetting(nextVal) {
    if (!campaign?.id) return;
    const targetVal = Boolean(nextVal);
    setHidePhones(targetVal);
    onPatchCampaign?.({ hide_phone_numbers: targetVal });
    setSavingHidePhone(true);
    try {
      const token = getAuthToken(session);
      if (!token) {
        onNotify?.("Missing session token: please sign in again to save campaign settings.");
        return;
      }
      const res = await safeJsonFetch("/api/projects", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: campaign.id,
          project_id: campaign.id,
          hide_phone_numbers: targetVal,
          tenant_id:
            profile?.role === "super_admin" || isProvisioningView
              ? selectedTenantScope || undefined
              : undefined,
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save hide phone number setting.");
        return;
      }
      onNotify?.(
        `Hide phone number ${targetVal ? "enabled" : "disabled"} for "${campaign.name}".`
      );
      await onReloadAll?.();
    } finally {
      setSavingHidePhone(false);
    }
  }

  async function handleCreateDispositionSubmit(e) {
    e.preventDefault();
    const trimmed = newDispName.trim();
    if (!trimmed) return;
    const secondaryList = newDispSecondary
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    await onAddDisposition?.({
      id: `disp-${Date.now()}`,
      name: trimmed,
      secondary_options: secondaryList,
      requires_followup: newDispRequiresFollowup,
    });

    setNewDispName("");
    setNewDispSecondary("");
    setNewDispRequiresFollowup(false);
  }

  function startEditForm(fm) {
    setEditingFormId(fm.id);
    setFormName(fm.name || "");
    setLinkedDispositions(Array.isArray(fm.linked_dispositions) ? [...fm.linked_dispositions] : []);
    const existingFields = Array.isArray(fm.fields) && fm.fields.length > 0 ? fm.fields : [];
    setFormFieldsDraft(
      existingFields.map((ff, idx) => ({
        key: ff.key || ff.name || `field_${idx + 1}`,
        label: ff.label || ff.key || `Field ${idx + 1}`,
        field_type: ff.field_type || "text",
        options: Array.isArray(ff.options) ? ff.options : [],
      }))
    );
  }

  function resetFormEditor() {
    setEditingFormId(null);
    setFormName("");
    setLinkedDispositions([]);
    setFormFieldsDraft([{ key: "notes", label: "Remark", field_type: "text", options: [] }]);
  }

  function toggleLinkedDisposition(dispName) {
    setLinkedDispositions((prev) =>
      prev.includes(dispName) ? prev.filter((d) => d !== dispName) : [...prev, dispName]
    );
  }

  function handleAddFormFieldRow() {
    setFormFieldsDraft((prev) => [
      ...prev,
      {
        key: `field_${prev.length + 1}`,
        label: "",
        field_type: "text",
        options: [],
      },
    ]);
  }

  function handleRemoveFormFieldRow(idx) {
    setFormFieldsDraft((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleSaveFormSubmit(e) {
    e.preventDefault();
    const cleanName = formName.trim();
    if (!cleanName) return;

    const cleanedFields = formFieldsDraft
      .map((ff, i) => {
        const cleanLabel = String(ff.label || ff.key || `Field ${i + 1}`).trim();
        const cleanKey = String(
          ff.key ||
            cleanLabel
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "_")
              .replace(/^_|_$/g, "") ||
            `field_${i + 1}`
        ).trim();
        const opts = Array.isArray(ff.options)
          ? ff.options
          : String(ff.options || "")
              .split(",")
              .map((o) => o.trim())
              .filter(Boolean);
        return {
          key: cleanKey,
          label: cleanLabel,
          field_type: ff.field_type || "text",
          options: opts,
        };
      })
      .filter((ff) => Boolean(ff.label));

    const isEdit = Boolean(editingFormId);
    await onSaveForm?.(
      {
        id: editingFormId || `form-${Date.now()}`,
        name: cleanName,
        linked_dispositions: linkedDispositions,
        fields: cleanedFields,
      },
      isEdit
    );
    resetFormEditor();
  }

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <div
        style={{
          padding: 16,
          border: "1px solid #e2e8f0",
          borderRadius: 10,
          background: "#f8fafc",
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: 12,
        }}
      >
        <div>
          <div style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>Campaign Status</div>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
            {String(campaign?.status || "active").toUpperCase()}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>Assigned Members</div>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
            {assignedMemberCount}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>Dispositions</div>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
            {dispositions.length}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>Fields / Forms</div>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
            {callFields.length} fields · {forms.length} forms
          </div>
        </div>
      </div>

      <div
        style={{
          padding: 16,
          border: "1px solid #e2e8f0",
          borderRadius: 10,
          background: "#ffffff",
          display: "grid",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div>
            <strong style={{ fontSize: 14, color: "#0f172a" }}>Campaign &amp; Dialer Privacy Setting</strong>
            <div style={{ fontSize: 12, color: "#64748b" }}>
              Masks phone numbers across campaign views, pending calls, and the dialer queue.
            </div>
          </div>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              fontSize: 13,
              fontWeight: 700,
              color: "#0f172a",
              cursor: canManageCampaign ? "pointer" : "not-allowed",
            }}
          >
            <input
              type="checkbox"
              disabled={!canManageCampaign || savingHidePhone}
              checked={hidePhones}
              onChange={(e) => handleSaveHidePhoneSetting(e.target.checked)}
            />
            <span>Hide Phone Number {savingHidePhone ? "(Saving...)" : ""}</span>
          </label>
        </div>
      </div>

      <div
        style={{
          padding: 16,
          border: "1px solid #e2e8f0",
          borderRadius: 10,
          background: "#ffffff",
          display: "grid",
          gap: 12,
        }}
      >
        <strong style={{ fontSize: 14, color: "#0f172a" }}>
          Dispositions ({dispositions.length})
        </strong>

        {canManageCampaign && (
          <form
            onSubmit={handleCreateDispositionSubmit}
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
          >
            <input
              type="text"
              placeholder="New disposition name *"
              value={newDispName}
              onChange={(e) => setNewDispName(e.target.value)}
              required
              style={{
                padding: "7px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                fontSize: 12.5,
                minWidth: 180,
              }}
            />
            <input
              type="text"
              placeholder="Secondary options (comma separated)"
              value={newDispSecondary}
              onChange={(e) => setNewDispSecondary(e.target.value)}
              style={{
                padding: "7px 10px",
                borderRadius: 7,
                border: "1px solid #cbd5e1",
                fontSize: 12.5,
                minWidth: 220,
              }}
            />
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={newDispRequiresFollowup}
                onChange={(e) => setNewDispRequiresFollowup(e.target.checked)}
              />
              <span>Requires Follow-Up</span>
            </label>
            <button
              type="submit"
              style={{
                padding: "7px 13px",
                borderRadius: 7,
                border: "1px solid #047857",
                background: "#059669",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              + Add Disposition
            </button>
          </form>
        )}

        <div style={{ display: "grid", gap: 6 }}>
          {dispositions.map((disp) => {
            const dispKey = disp.id || disp.name;
            return (
              <div
                key={dispKey}
                style={{
                  padding: "8px 12px",
                  borderRadius: 7,
                  border: "1px solid #e2e8f0",
                  background: "#f8fafc",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 13, color: "#0f172a" }}>
                  <strong>{disp.name}</strong>
                  {Array.isArray(disp.secondary_options) && disp.secondary_options.length > 0 && (
                    <span style={{ color: "#64748b", marginLeft: 8, fontSize: 12 }}>
                      ({disp.secondary_options.join(", ")})
                    </span>
                  )}
                </div>
                {canManageCampaign && (
                  <button
                    type="button"
                    onClick={() => onDeleteDisposition?.(disp.id || disp.name)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      border: "1px solid #fecaca",
                      background: "#fef2f2",
                      color: "#b91c1c",
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Delete
                  </button>
                )}
              </div>
            );
          })}
          {dispositions.length === 0 && (
            <div style={{ fontSize: 12.5, color: "#64748b" }}>No dispositions configured yet.</div>
          )}
        </div>
      </div>

      <div
        style={{
          padding: 16,
          border: "1px solid #e2e8f0",
          borderRadius: 10,
          background: "#ffffff",
          display: "grid",
          gap: 12,
        }}
      >
        <strong style={{ fontSize: 14, color: "#0f172a" }}>
          Disposition Forms ({forms.length})
        </strong>

        {canManageCampaign && (
          <form
            onSubmit={handleSaveFormSubmit}
            style={{
              padding: 12,
              borderRadius: 8,
              border: "1px solid #e2e8f0",
              background: "#f8fafc",
              display: "grid",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                type="text"
                placeholder={editingFormId ? "Edit form name *" : "New form name *"}
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                required
                style={{
                  padding: "7px 10px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: 12.5,
                  minWidth: 220,
                }}
              />
              <button
                type="submit"
                style={{
                  padding: "7px 13px",
                  borderRadius: 7,
                  border: "1px solid #047857",
                  background: "#059669",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 12.5,
                  cursor: "pointer",
                }}
              >
                {editingFormId ? "Update Form" : "+ Create Form"}
              </button>
              {editingFormId && (
                <button
                  type="button"
                  onClick={resetFormEditor}
                  style={{
                    padding: "7px 11px",
                    borderRadius: 7,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    color: "#334155",
                    fontWeight: 600,
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  Cancel Edit
                </button>
              )}
            </div>

            {dispositions.length > 0 && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  Link Dispositions:
                </span>
                {dispositions.map((disp) => {
                  const checked = linkedDispositions.includes(disp.name);
                  return (
                    <label
                      key={disp.id || disp.name}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleLinkedDisposition(disp.name)}
                      />
                      <span>{disp.name}</span>
                    </label>
                  );
                })}
              </div>
            )}

            <div style={{ display: "grid", gap: 6 }}>
              {formFieldsDraft.map((ff, idx) => (
                <div key={idx} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <input
                    type="text"
                    placeholder="Field label"
                    value={ff.label}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormFieldsDraft((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, label: val } : row))
                      );
                    }}
                    style={{
                      padding: "6px 9px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      fontSize: 12,
                    }}
                  />
                  <select
                    value={ff.field_type}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFormFieldsDraft((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, field_type: val } : row))
                      );
                    }}
                    style={{
                      padding: "6px 9px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      fontSize: 12,
                    }}
                  >
                    <option value="text">Text</option>
                    <option value="number">Number</option>
                    <option value="date">Date</option>
                    <option value="select">Dropdown</option>
                  </select>
                  {ff.field_type === "select" && (
                    <input
                      type="text"
                      placeholder="Options (comma separated)"
                      value={Array.isArray(ff.options) ? ff.options.join(", ") : ff.options || ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormFieldsDraft((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? {
                                  ...row,
                                  options: val
                                    .split(",")
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                }
                              : row
                          )
                        );
                      }}
                      style={{
                        padding: "6px 9px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                        background: "#ffffff",
                        fontSize: 12,
                        minWidth: 180,
                      }}
                    />
                  )}
                  {formFieldsDraft.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveFormFieldRow(idx)}
                      style={{
                        padding: "5px 9px",
                        borderRadius: 6,
                        border: "1px solid #fecaca",
                        background: "#fef2f2",
                        color: "#b91c1c",
                        fontSize: 11.5,
                        cursor: "pointer",
                      }}
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
              <div>
                <button
                  type="button"
                  onClick={handleAddFormFieldRow}
                  style={{
                    padding: "4px 10px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: 11.5,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  + Add Field
                </button>
              </div>
            </div>
          </form>
        )}

        <div style={{ display: "grid", gap: 6 }}>
          {forms.map((fm) => (
            <div
              key={fm.id || fm.name}
              style={{
                padding: "8px 12px",
                borderRadius: 7,
                border: "1px solid #e2e8f0",
                background: "#f8fafc",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <div style={{ fontSize: 13, color: "#0f172a" }}>
                <strong>{fm.name}</strong>
                {Array.isArray(fm.linked_dispositions) && fm.linked_dispositions.length > 0 && (
                  <span style={{ color: "#64748b", marginLeft: 8, fontSize: 12 }}>
                    → {fm.linked_dispositions.join(", ")}
                  </span>
                )}
              </div>
              {canManageCampaign && (
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => startEditForm(fm)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      color: "#0f172a",
                      fontWeight: 600,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteForm?.(fm.id)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      border: "1px solid #fecaca",
                      background: "#fef2f2",
                      color: "#b91c1c",
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    Delete
                  </button>
                </div>
              )}
            </div>
          ))}
          {forms.length === 0 && (
            <div style={{ fontSize: 12.5, color: "#64748b" }}>No forms configured yet.</div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function CampaignsSection({
  session,
  profile,
  tenants = [],
  teamUsers = [],
  campaignMembers = [],
  canDeleteProject: canDeleteProjectProp,
  selectedTenantScope,
  onChangeTenantScope,
  activeProjects = [],
  allProjects = [],
  selectedProjectId,
  onSelectProject,
  projectsCountAll = 0,
  callFields = [],
  dispositions = [],
  forms = [],
  leads = [],
  callLogs = [],
  initialCallLead = null,
  onClearInitialCallLead,
  onReloadAll,
  onNotify,
  onDialLead,
  downloadLeadCsvSample,
  buildIngestCurlSample,
}) {
  const isAgent = profile?.role === "agent";
  const isProvisioning = profile?.role === "provisioning";
  const canSelectTenant =
    profile?.role === "super_admin" ||
    isProvisioning ||
    Boolean(profile?.permissions?.manage_tenants);

  const canManageCampaign = [
    "super_admin",
    "admin",
    "manager",
    "tenant_admin",
    "supervisor",
    "team_leader",
  ].includes(profile?.role);

  const canDeleteProject =
    typeof canDeleteProjectProp === "boolean"
      ? canDeleteProjectProp
      : DELETE_PROJECT_ROLES.has(profile?.role);

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [isWorkspaceOpen, setIsWorkspaceOpen] = useState(false);
  const [activeCampaignTab, setActiveCampaignTab] = useState(
    isAgent ? "pending_calls" : "setting"
  );
  const [prospectsSubView, setProspectsSubView] = useState("browse");

  const [listTab, setListTab] = useState("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const [projectForm, setProjectForm] = useState({ name: "", description: "" });
  const [creatingCampaign, setCreatingCampaign] = useState(false);
  const [busyProjectId, setBusyProjectId] = useState(null);

  const [localStatusById, setLocalStatusById] = useState({});
  const [localCampaignPatches, setLocalCampaignPatches] = useState({});
  const [localDeletedIds, setLocalDeletedIds] = useState([]);
  const [localClonedCampaigns, setLocalClonedCampaigns] = useState([]);
  const [localMemberMap, setLocalMemberMap] = useState({});
  const [campaignConfigsById, setCampaignConfigsById] = useState({});
  const [deletedFormIdsByProject, setDeletedFormIdsByProject] = useState({});
  const [formOverridesByProject, setFormOverridesByProject] = useState({});
  const [localLeadPatches, setLocalLeadPatches] = useState({});
  const [localDeletedLeadIds, setLocalDeletedLeadIds] = useState([]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (isAgent) {
      setActiveCampaignTab((prev) =>
        ["prospects", "pending_calls"].includes(prev) ? prev : "pending_calls"
      );
    } else if (isProvisioning) {
      setActiveCampaignTab("setting");
    }
  }, [isAgent, isProvisioning]);

  useEffect(() => {
    if (!initialCallLead?.id || isProvisioning) return;
    const leadProjId = initialCallLead.project_id || initialCallLead.campaign_id;
    if (leadProjId && String(leadProjId) !== String(selectedProjectId)) {
      onSelectProject?.(leadProjId);
    }
    setProspectsSubView("browse");
    setActiveCampaignTab("prospects");
    setIsWorkspaceOpen(true);
  }, [initialCallLead, selectedProjectId, onSelectProject, isProvisioning]);

  useEffect(() => {
    setCurrentPage(1);
  }, [listTab, searchQuery, selectedTenantScope]);

  useEffect(() => {
    const serverById = new Map();
    for (const p of allProjects || []) {
      if (p?.id) serverById.set(String(p.id), p);
    }
    for (const p of activeProjects || []) {
      if (p?.id) {
        serverById.set(String(p.id), { ...(serverById.get(String(p.id)) || {}), ...p });
      }
    }

    setLocalCampaignPatches((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [pid, patch] of Object.entries(next)) {
        const srv = serverById.get(String(pid));
        if (!srv) continue;
        if (
          patch.hide_phone_numbers !== undefined &&
          Boolean(srv.hide_phone_numbers) === Boolean(patch.hide_phone_numbers)
        ) {
          const { hide_phone_numbers: _drop, ...rest } = next[pid];
          next[pid] = rest;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [allProjects, activeProjects]);

  const effectiveAllLeads = useMemo(() => {
    if (isProvisioning) return [];
    const deletedSet = new Set(localDeletedLeadIds);
    return (leads || [])
      .filter((l) => l && !l.is_deleted && !deletedSet.has(l.id))
      .map((l) => ({
        ...l,
        ...(localLeadPatches[l.id] || {}),
      }));
  }, [isProvisioning, leads, localLeadPatches, localDeletedLeadIds]);

  const pendingCountByProjectId = useMemo(() => {
    if (isProvisioning) return {};
    const counts = {};
    for (const lead of effectiveAllLeads) {
      const pidRaw = lead?.project_id || lead?.campaign_id;
      if (!pidRaw) continue;
      if (!isPendingCallQueueItem(lead) || hasFutureFollowUp(lead, nowTick)) continue;
      if (isAgent && profile?.id && lead.assigned_to !== profile.id) continue;
      const pid = String(pidRaw);
      counts[pid] = (counts[pid] || 0) + 1;
    }
    return counts;
  }, [isProvisioning, effectiveAllLeads, nowTick, isAgent, profile?.id]);

  const agentAllowedCampaignIds = useMemo(() => {
    if (!isAgent || !profile?.id) return null;
    const ids = new Set();
    for (const m of campaignMembers || []) {
      const cid = getMemberCampaignId(m);
      if (m.user_id === profile.id && cid) {
        ids.add(cid);
      }
    }
    for (const [cid, overrides] of Object.entries(localMemberMap)) {
      if (overrides?.[profile.id] === true) ids.add(cid);
      if (overrides?.[profile.id] === false) ids.delete(cid);
    }
    for (const l of effectiveAllLeads) {
      const pid = l.project_id || l.campaign_id;
      if (l.assigned_to === profile.id && pid) {
        ids.add(pid);
      }
    }
    return ids;
  }, [isAgent, profile?.id, campaignMembers, localMemberMap, effectiveAllLeads]);

  const combinedProjects = useMemo(() => {
    const deletedSet = new Set(localDeletedIds);
    const map = new Map();

    for (const p of allProjects || []) {
      if (!p?.id || deletedSet.has(p.id)) continue;
      map.set(p.id, { ...p });
    }
    for (const p of activeProjects || []) {
      if (!p?.id || deletedSet.has(p.id)) continue;
      map.set(p.id, { ...(map.get(p.id) || {}), ...p });
    }
    for (const clone of localClonedCampaigns || []) {
      if (!clone?.id || deletedSet.has(clone.id)) continue;
      map.set(clone.id, { ...(map.get(clone.id) || {}), ...clone });
    }

    let list = Array.from(map.values()).map((p) => {
      const patch = localCampaignPatches[p.id] || {};
      const status =
        localStatusById[p.id] !== undefined
          ? localStatusById[p.id]
          : patch.status !== undefined
          ? patch.status
          : p.status || "active";
      const hidePhone =
        patch.hide_phone_numbers !== undefined
          ? Boolean(patch.hide_phone_numbers)
          : Boolean(p.hide_phone_numbers);

      return {
        ...p,
        ...patch,
        status,
        hide_phone_numbers: hidePhone,
      };
    });

    if (isAgent && agentAllowedCampaignIds) {
      list = list.filter((p) => agentAllowedCampaignIds.has(p.id));
    }

    return list;
  }, [
    allProjects,
    activeProjects,
    localClonedCampaigns,
    localCampaignPatches,
    localStatusById,
    localDeletedIds,
    isAgent,
    agentAllowedCampaignIds,
  ]);

  const activeList = useMemo(
    () =>
      combinedProjects
        .filter((p) => !isArchivedStatus(p.status))
        .sort((a, b) => getSortTimestamp(b) - getSortTimestamp(a)),
    [combinedProjects]
  );

  const archivedList = useMemo(
    () =>
      combinedProjects
        .filter((p) => isArchivedStatus(p.status))
        .sort((a, b) => getSortTimestamp(b) - getSortTimestamp(a)),
    [combinedProjects]
  );

  const visiblePool = useMemo(() => {
    const source = listTab === "archived" ? archivedList : activeList;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (p) =>
        String(p.name || "").toLowerCase().includes(q) ||
        String(p.description || "").toLowerCase().includes(q)
    );
  }, [listTab, activeList, archivedList, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(visiblePool.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedCampaigns = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return visiblePool.slice(start, start + PAGE_SIZE);
  }, [visiblePool, safePage]);

  const activeCampaign = useMemo(
    () => combinedProjects.find((p) => p.id === selectedProjectId) || null,
    [combinedProjects, selectedProjectId]
  );

  const effectiveCampaignConfig = useMemo(() => {
    if (!selectedProjectId) {
      return {
        fields: callFields || [],
        dispositions: dispositions || [],
        forms: forms || [],
      };
    }
    const stored = campaignConfigsById[selectedProjectId];
    const baseFields =
      stored?.fields !== undefined
        ? stored.fields
        : (callFields || []).filter(
            (f) => !getItemProjectId(f) || String(getItemProjectId(f)) === String(selectedProjectId)
          );
    const baseDisps =
      stored?.dispositions !== undefined
        ? stored.dispositions
        : (dispositions || []).filter(
            (d) => !getItemProjectId(d) || String(getItemProjectId(d)) === String(selectedProjectId)
          );

    const rawForms =
      stored?.forms !== undefined
        ? stored.forms
        : (forms || []).filter(
            (fm) => !getItemProjectId(fm) || String(getItemProjectId(fm)) === String(selectedProjectId)
          );

    const deletedFormSet = new Set(
      (deletedFormIdsByProject[String(selectedProjectId)] || []).map(String)
    );
    const overridesList = formOverridesByProject[String(selectedProjectId)] || [];
    const overrideById = new Map(overridesList.map((f) => [String(f.id), f]));

    const mergedFormsMap = new Map();
    for (const fm of rawForms) {
      if (!fm?.id || deletedFormSet.has(String(fm.id))) continue;
      mergedFormsMap.set(String(fm.id), overrideById.get(String(fm.id)) || fm);
    }
    for (const ov of overridesList) {
      if (!ov?.id || deletedFormSet.has(String(ov.id))) continue;
      mergedFormsMap.set(String(ov.id), ov);
    }

    return {
      fields: baseFields,
      dispositions: baseDisps,
      forms: Array.from(mergedFormsMap.values()),
    };
  }, [
    selectedProjectId,
    callFields,
    dispositions,
    forms,
    campaignConfigsById,
    deletedFormIdsByProject,
    formOverridesByProject,
  ]);

  const campaignLeads = useMemo(() => {
    if (isProvisioning || !selectedProjectId) return [];
    return effectiveAllLeads.filter(
      (l) => String(l.project_id || l.campaign_id || "") === String(selectedProjectId)
    );
  }, [isProvisioning, effectiveAllLeads, selectedProjectId]);

  const agentAllocatedLeads = useMemo(() => {
    if (!isAgent || !profile?.id) return campaignLeads;
    return campaignLeads.filter((l) => l.assigned_to === profile.id);
  }, [campaignLeads, isAgent, profile?.id]);

  const pendingCallLeads = useMemo(() => {
    if (isProvisioning) return [];
    const openCandidates = campaignLeads.filter(
      (l) => isPendingCallQueueItem(l) && !hasFutureFollowUp(l, nowTick)
    );
    if (!isAgent || !profile?.id) return openCandidates;
    return openCandidates.filter((l) => l.assigned_to === profile.id);
  }, [isProvisioning, campaignLeads, isAgent, profile?.id, nowTick]);

  const unassignedOpenLeads = useMemo(() => {
    if (isProvisioning) return [];
    return campaignLeads.filter((l) => isPendingCallQueueItem(l) && !l.assigned_to);
  }, [isProvisioning, campaignLeads]);

  const assignedMemberIds = useMemo(() => {
    const set = new Set(
      (campaignMembers || [])
        .filter((m) => String(getMemberCampaignId(m)) === String(selectedProjectId))
        .map((m) => m.user_id)
    );
    const overrides = localMemberMap[selectedProjectId] || {};
    for (const [uid, isMember] of Object.entries(overrides)) {
      if (isMember) set.add(uid);
      else set.delete(uid);
    }
    return set;
  }, [campaignMembers, selectedProjectId, localMemberMap]);

  const campaignMemberUsers = useMemo(
    () => (teamUsers || []).filter((u) => assignedMemberIds.has(u.id)),
    [teamUsers, assignedMemberIds]
  );

  function openCampaign(projectId) {
    onSelectProject?.(projectId);
    setIsWorkspaceOpen(true);
    setActiveCampaignTab(isAgent ? "pending_calls" : "setting");
  }

  function backToCampaignList() {
    onClearInitialCallLead?.();
    setIsWorkspaceOpen(false);
  }

  function patchCampaignLocal(projectId, patch) {
    if (!projectId) return;
    setLocalCampaignPatches((prev) => ({
      ...prev,
      [projectId]: {
        ...(prev[projectId] || {}),
        ...patch,
        updated_at: new Date().toISOString(),
      },
    }));
  }

  function patchLeadsLocal(leadIds, patch) {
    if (isProvisioning) return;
    const ids = Array.isArray(leadIds) ? leadIds : [leadIds];
    setLocalLeadPatches((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        if (!id) continue;
        next[id] = { ...(next[id] || {}), ...patch };
      }
      return next;
    });
  }

  function deleteLeadsLocal(leadIds) {
    if (isProvisioning) return;
    const ids = Array.isArray(leadIds) ? leadIds : [leadIds];
    setLocalDeletedLeadIds((prev) => Array.from(new Set([...prev, ...ids])));
  }

  async function allocateNextUnassignedLeadToCurrentUser() {
    if (!profile?.id || isProvisioning) return null;
    const nextUnassigned = unassignedOpenLeads[0];
    if (!nextUnassigned) return null;

    const assignedLead = { ...nextUnassigned, assigned_to: profile.id };
    patchLeadsLocal([nextUnassigned.id], { assigned_to: profile.id });

    const token = getAuthToken(session);
    if (token) {
      await safeJsonFetch("/api/leads", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          lead_ids: [nextUnassigned.id],
          assigned_to: profile.id,
        }),
      });
    }

    onNotify?.(
      `Unassigned lead "${nextUnassigned.name || nextUnassigned.phone}" has been allocated to you.`
    );
    await onReloadAll?.();
    return assignedLead;
  }

  async function handleDialWithAutoAssign(lead) {
    if (!lead || isProvisioning) return;
    let targetLead = lead;

    if (isAgent && profile?.id && !lead.assigned_to) {
      targetLead = { ...lead, assigned_to: profile.id };
      patchLeadsLocal([lead.id], { assigned_to: profile.id });

      const token = getAuthToken(session);
      if (token) {
        await safeJsonFetch("/api/leads", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            lead_ids: [lead.id],
            assigned_to: profile.id,
          }),
        });
      }
      onNotify?.(
        `Lead "${lead.name || lead.phone}" allocated to you (${profile.full_name || profile.email}).`
      );
      onReloadAll?.();
    }

    onDialLead?.(targetLead);
  }

  async function handleCreateCampaign(e) {
    e.preventDefault();
    const token = getAuthToken(session);
    if (!token || !projectForm.name.trim()) return;
    setCreatingCampaign(true);
    try {
      const payload = {
        name: projectForm.name.trim(),
        description: projectForm.description.trim(),
        status: "active",
        tenant_id: canSelectTenant ? selectedTenantScope || undefined : undefined,
      };
      const res = await safeJsonFetch("/api/projects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const createdObj = res.data?.project || {
        id: `local-proj-${Date.now()}`,
        name: payload.name,
        description: payload.description,
        status: "active",
        hide_phone_numbers: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      if (!res.ok && !res.data?.project) {
        setLocalClonedCampaigns((prev) => [createdObj, ...prev]);
      }

      setProjectForm({ name: "", description: "" });
      setListTab("active");
      setCurrentPage(1);
      onNotify?.(`Created campaign "${createdObj.name}".`);
      await onReloadAll?.();
    } finally {
      setCreatingCampaign(false);
    }
  }

  async function handleSetCampaignStatus(project, nextStatus) {
    if (!project?.id) return false;
    setBusyProjectId(project.id);
    try {
      const token = getAuthToken(session);
      if (token) {
        const res = await safeJsonFetch("/api/projects", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            id: project.id,
            project_id: project.id,
            status: nextStatus,
            tenant_id: canSelectTenant ? selectedTenantScope || undefined : undefined,
          }),
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Failed to update campaign status.");
          return false;
        }
      }

      setLocalStatusById((prev) => ({ ...prev, [project.id]: nextStatus }));
      if (nextStatus === "archived") {
        setListTab("archived");
        if (selectedProjectId === project.id) setIsWorkspaceOpen(false);
      } else {
        setListTab("active");
      }
      onNotify?.(
        nextStatus === "archived"
          ? `Archived campaign "${project.name}".`
          : `Restored campaign "${project.name}" to Active.`
      );
      await onReloadAll?.();
      return true;
    } finally {
      setBusyProjectId(null);
    }
  }

  async function handleDeleteCampaign(project) {
    if (!project?.id || !canDeleteProject) return;
    setBusyProjectId(project.id);
    try {
      const token = getAuthToken(session);
      if (token) {
        const params = new URLSearchParams({ id: project.id, project_id: project.id });
        if (canSelectTenant && selectedTenantScope) {
          params.set("tenant_id", selectedTenantScope);
        }
        const res = await safeJsonFetch(`/api/projects?${params.toString()}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          onNotify?.(res.data?.error || "Only Tenant Admin can delete campaigns.");
          return;
        }
      }

      setLocalDeletedIds((prev) => (prev.includes(project.id) ? prev : [...prev, project.id]));
      if (selectedProjectId === project.id) {
        onSelectProject?.("");
        setIsWorkspaceOpen(false);
      }
      onNotify?.(`Deleted campaign "${project.name}".`);
      await onReloadAll?.();
    } finally {
      setBusyProjectId(null);
    }
  }

  async function handleDeepCopyCampaign(sourceProject) {
    if (!sourceProject) return;
    setBusyProjectId(sourceProject.id);
    try {
      const sourceConfig = campaignConfigsById[sourceProject.id] || {};
      const sourceFields =
        sourceConfig.fields !== undefined
          ? sourceConfig.fields
          : (callFields || []).filter(
              (f) => !getItemProjectId(f) || String(getItemProjectId(f)) === String(sourceProject.id)
            );
      const sourceDisps =
        sourceConfig.dispositions !== undefined
          ? sourceConfig.dispositions
          : (dispositions || []).filter(
              (d) => !getItemProjectId(d) || String(getItemProjectId(d)) === String(sourceProject.id)
            );
      const sourceForms =
        sourceConfig.forms !== undefined
          ? sourceConfig.forms
          : (forms || []).filter(
              (fm) => !getItemProjectId(fm) || String(getItemProjectId(fm)) === String(sourceProject.id)
            );

      let newCampaignId = `copy-${Date.now()}`;
      let createdCampaignRecord = {
        ...sourceProject,
        id: newCampaignId,
        name: `${sourceProject.name} (Copy)`,
        status: "active",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const token = getAuthToken(session);
      if (token) {
        const res = await safeJsonFetch("/api/projects", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            name: `${sourceProject.name} (Copy)`,
            description: sourceProject.description || "",
            hide_phone_numbers: Boolean(sourceProject.hide_phone_numbers),
            auto_dial: Boolean(sourceProject.auto_dial),
            status: "active",
            tenant_id: canSelectTenant ? selectedTenantScope || undefined : undefined,
          }),
        });
        if (res.ok && res.data?.project?.id) {
          newCampaignId = res.data.project.id;
          createdCampaignRecord = { ...createdCampaignRecord, ...res.data.project };
        }
      }

      const clonedFields = sourceFields.map((f, i) => ({
        ...f,
        id: `${f.id || "fld"}-copy-${Date.now()}-${i}`,
        project_id: newCampaignId,
        options: Array.isArray(f.options) ? [...f.options] : [],
        is_editable: f.is_editable !== false,
        is_displayed: f.is_displayed !== false,
      }));

      const clonedDisps = sourceDisps.map((d, i) => ({
        ...d,
        id: `${d.id || "disp"}-copy-${Date.now()}-${i}`,
        project_id: newCampaignId,
        secondary_options: Array.isArray(d.secondary_options) ? [...d.secondary_options] : [],
      }));

      const clonedForms = sourceForms.map((fm, i) => ({
        ...fm,
        id: `form-copy-${Date.now()}-${i}`,
        project_id: newCampaignId,
        linked_dispositions: Array.isArray(fm.linked_dispositions)
          ? [...fm.linked_dispositions]
          : [],
        fields: Array.isArray(fm.fields)
          ? fm.fields.map((ff) => ({
              ...ff,
              options: Array.isArray(ff.options) ? [...ff.options] : [],
            }))
          : [],
      }));

      setLocalClonedCampaigns((prev) => [createdCampaignRecord, ...prev]);
      setCampaignConfigsById((prev) => ({
        ...prev,
        [newCampaignId]: {
          fields: clonedFields,
          dispositions: clonedDisps,
          forms: clonedForms,
        },
      }));

      setListTab("active");
      setCurrentPage(1);
      onNotify?.(
        `Copied "${sourceProject.name}" with ${clonedDisps.length} disposition(s), ${clonedFields.length} field(s), and ${clonedForms.length} form(s) (leads excluded).`
      );
      await onReloadAll?.();
    } finally {
      setBusyProjectId(null);
    }
  }

  function updateCampaignConfigState(projectId, updater) {
    if (!projectId) return;
    setCampaignConfigsById((prev) => {
      const current = prev[projectId] || {
        fields: (callFields || []).filter(
          (f) => !getItemProjectId(f) || String(getItemProjectId(f)) === String(projectId)
        ),
        dispositions: (dispositions || []).filter(
          (d) => !getItemProjectId(d) || String(getItemProjectId(d)) === String(projectId)
        ),
        forms: (forms || []).filter(
          (fm) => !getItemProjectId(fm) || String(getItemProjectId(fm)) === String(projectId)
        ),
      };
      const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
      return { ...prev, [projectId]: next };
    });
  }

  async function handleAddDispositionConfig(projectId, newDisp) {
    if (!projectId || !newDisp?.name) return;
    const normalizedDisp = {
      ...newDisp,
      id: newDisp.id || `disp-${Date.now()}`,
      project_id: projectId,
    };

    updateCampaignConfigState(projectId, (curr) => ({
      ...curr,
      dispositions: [...(curr.dispositions || []), normalizedDisp],
    }));

    const token = getAuthToken(session);
    if (token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          type: "disposition",
          project_id: projectId,
          campaign_id: projectId,
          tenant_id: canSelectTenant ? selectedTenantScope || undefined : undefined,
          disposition: normalizedDisp,
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save disposition on server.");
        return;
      }
    }
    onNotify?.(`Added disposition "${normalizedDisp.name}".`);
    await onReloadAll?.();
  }

  async function handleDeleteDispositionConfig(projectId, dispIdOrName) {
    if (!projectId || !dispIdOrName) return;
    updateCampaignConfigState(projectId, (curr) => ({
      ...curr,
      dispositions: (curr.dispositions || []).filter(
        (d) => String(d?.id) !== String(dispIdOrName) && String(d?.name) !== String(dispIdOrName)
      ),
    }));
    const token = getAuthToken(session);
    if (token) {
      const params = new URLSearchParams({
        project_id: String(projectId),
        campaign_id: String(projectId),
        type: "disposition",
        id: String(dispIdOrName),
      });
      if (canSelectTenant && selectedTenantScope) {
        params.set("tenant_id", selectedTenantScope);
      }
      const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to delete disposition on server.");
        return;
      }
    }
    onNotify?.("Disposition deleted.");
    await onReloadAll?.();
  }

  async function handleSaveFormConfig(projectId, formPayload, isEdit = false) {
    if (!projectId || !formPayload) return;
    const normalizedForm = {
      ...formPayload,
      id: formPayload.id || `form-${Date.now()}`,
      project_id: projectId,
      campaign_id: projectId,
      linked_dispositions: Array.isArray(formPayload.linked_dispositions)
        ? formPayload.linked_dispositions
        : [],
      fields: Array.isArray(formPayload.fields) ? formPayload.fields : [],
    };

    const pidKey = String(projectId);
    setDeletedFormIdsByProject((prev) => ({
      ...prev,
      [pidKey]: (prev[pidKey] || []).filter((id) => String(id) !== String(normalizedForm.id)),
    }));
    setFormOverridesByProject((prev) => {
      const existingList = prev[pidKey] || [];
      const exists = existingList.some((fm) => String(fm?.id) === String(normalizedForm.id));
      const nextList = exists
        ? existingList.map((fm) =>
            String(fm?.id) === String(normalizedForm.id) ? normalizedForm : fm
          )
        : [...existingList, normalizedForm];
      return { ...prev, [pidKey]: nextList };
    });

    const token = getAuthToken(session);
    if (token) {
      const res = await safeJsonFetch("/api/call-config", {
        method: isEdit ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          type: "form",
          id: normalizedForm.id,
          form_id: normalizedForm.id,
          name: normalizedForm.name,
          linked_dispositions: normalizedForm.linked_dispositions,
          fields: normalizedForm.fields,
          project_id: projectId,
          campaign_id: projectId,
          tenant_id: canSelectTenant ? selectedTenantScope || undefined : undefined,
          form: normalizedForm,
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to save form on server.");
        return;
      }
    }
    onNotify?.(isEdit ? "Form updated." : "Form created.");
    await onReloadAll?.();
  }

  async function handleDeleteFormConfig(projectId, formId) {
    if (!projectId || !formId) return;
    const pidKey = String(projectId);
    const idStr = String(formId);

    setDeletedFormIdsByProject((prev) => ({
      ...prev,
      [pidKey]: Array.from(new Set([...(prev[pidKey] || []), idStr])),
    }));
    setFormOverridesByProject((prev) => ({
      ...prev,
      [pidKey]: (prev[pidKey] || []).filter((fm) => String(fm?.id) !== idStr),
    }));
    updateCampaignConfigState(projectId, (curr) => ({
      ...curr,
      forms: (curr.forms || []).filter((fm) => String(fm?.id) !== idStr),
    }));

    const token = getAuthToken(session);
    if (token) {
      const params = new URLSearchParams({
        project_id: pidKey,
        campaign_id: pidKey,
        type: "form",
        id: idStr,
        form_id: idStr,
      });
      if (canSelectTenant && selectedTenantScope) {
        params.set("tenant_id", selectedTenantScope);
      }
      const res = await safeJsonFetch(`/api/call-config?${params.toString()}`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          type: "form",
          id: idStr,
          form_id: idStr,
          project_id: projectId,
          campaign_id: projectId,
          is_active: false,
          deleted: true,
        }),
      });
      if (!res.ok) {
        onNotify?.(res.data?.error || "Failed to delete form on server.");
        return;
      }
    }
    onNotify?.("Form deleted.");
    await onReloadAll?.();
  }

  function updateLocalMemberState(projectId, userId, isMember) {
    if (!projectId || !userId) return;
    setLocalMemberMap((prev) => ({
      ...prev,
      [projectId]: {
        ...(prev[projectId] || {}),
        [userId]: isMember,
      },
    }));
  }

  if (!isWorkspaceOpen || !activeCampaign) {
    const totalCount = isAgent
      ? combinedProjects.length
      : projectsCountAll || combinedProjects.length;
    return (
      <section style={{ display: "grid", gap: 14 }}>
        <div
          style={{
            display: "flex",
            gap: 12,
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#0f172a" }}>
            Campaigns ({activeList.length} active / {totalCount} total)
          </h3>

          {canSelectTenant && (tenants || []).length > 0 && (
            <label style={{ fontSize: 13, color: "#334155", fontWeight: 600 }}>
              Tenant:{" "}
              <select
                value={selectedTenantScope}
                onChange={(e) => {
                  setIsWorkspaceOpen(false);
                  onChangeTenantScope?.(e.target.value);
                }}
                style={{
                  padding: "6px 10px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                }}
              >
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.numeric_id ? `#${t.numeric_id} ` : ""}
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {canManageCampaign && (
          <div
            style={{
              padding: 14,
              border: "1px solid #e2e8f0",
              borderRadius: 10,
              background: "#ffffff",
            }}
          >
            <form
              onSubmit={handleCreateCampaign}
              style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}
            >
              <input
                placeholder="New campaign name *"
                value={projectForm.name}
                onChange={(e) => setProjectForm((f) => ({ ...f, name: e.target.value }))}
                required
                style={{
                  padding: "8px 12px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  minWidth: 220,
                  fontSize: 13,
                }}
              />
              <input
                placeholder="Description / note (optional)"
                value={projectForm.description}
                onChange={(e) =>
                  setProjectForm((f) => ({ ...f, description: e.target.value }))
                }
                style={{
                  padding: "8px 12px",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  minWidth: 240,
                  fontSize: 13,
                }}
              />
              <button
                type="submit"
                disabled={creatingCampaign}
                style={{
                  padding: "8px 16px",
                  borderRadius: 8,
                  border: "1px solid #047857",
                  background: "#059669",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                {creatingCampaign ? "Creating..." : "+ New Campaign"}
              </button>
            </form>
          </div>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            borderBottom: "1px solid #e2e8f0",
            paddingBottom: 10,
          }}
        >
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={() => setListTab("active")}
              style={{
                padding: "7px 14px",
                borderRadius: 8,
                border: "1px solid",
                borderColor: listTab === "active" ? "#059669" : "#cbd5e1",
                background: listTab === "active" ? "#ecfdf5" : "#ffffff",
                color: listTab === "active" ? "#047857" : "#475569",
                fontWeight: 700,
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              Active ({activeList.length})
            </button>
            {!isAgent && (
              <button
                type="button"
                onClick={() => setListTab("archived")}
                style={{
                  padding: "7px 14px",
                  borderRadius: 8,
                  border: "1px solid",
                  borderColor: listTab === "archived" ? "#475569" : "#cbd5e1",
                  background: listTab === "archived" ? "#f1f5f9" : "#ffffff",
                  color: listTab === "archived" ? "#0f172a" : "#475569",
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                Archived ({archivedList.length})
              </button>
            )}
          </div>

          <input
            placeholder="Search campaigns..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              padding: "7px 12px",
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              minWidth: 210,
              fontSize: 13,
              background: "#ffffff",
            }}
          />
        </div>

        <div style={{ fontSize: 13, color: "#475569" }}>
          Displaying <strong>{visiblePool.length}</strong>{" "}
          {listTab === "archived" ? "archived" : "active"}{" "}
          {visiblePool.length === 1 ? "campaign" : "campaigns"}
        </div>

        <div
          style={{
            border: "1px solid #e2e8f0",
            borderRadius: 10,
            background: "#ffffff",
            overflow: "hidden",
          }}
        >
          {paginatedCampaigns.map((proj, idx) => {
            const isArchivedView = listTab === "archived";
            const isBusy = busyProjectId === proj.id;
            const pendingCount = isProvisioning
              ? 0
              : pendingCountByProjectId[String(proj.id)] || 0;

            return (
              <div
                key={proj.id}
                style={{
                  padding: "14px 18px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  flexWrap: "wrap",
                  borderBottom:
                    idx < paginatedCampaigns.length - 1 ? "1px solid #f1f5f9" : "none",
                }}
              >
                <div style={{ display: "grid", gap: 3 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <span
                      style={{
                        fontSize: 15,
                        fontWeight: 700,
                        color: isArchivedView ? "#475569" : "#047857",
                      }}
                    >
                      {proj.name}
                    </span>
                    {!isProvisioning && !isArchivedView && pendingCount > 0 && (
                      <span
                        title="Pending calls available for you in this campaign"
                        style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          background: "#fef2f2",
                          color: "#b91c1c",
                          border: "1px solid #fecaca",
                        }}
                      >
                        {pendingCount} pending
                      </span>
                    )}
                  </div>
                  {proj.description && (
                    <span style={{ fontSize: 12, color: "#64748b" }}>{proj.description}</span>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {!isArchivedView ? (
                    <>
                      {canManageCampaign && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeepCopyCampaign(proj)}
                            style={{
                              padding: "6px 10px",
                              borderRadius: 7,
                              border: "1px solid #fcd34d",
                              background: "#fffbeb",
                              color: "#b45309",
                              fontWeight: 600,
                              fontSize: 12,
                              cursor: "pointer",
                            }}
                          >
                            {isBusy ? "Copying..." : "Copy"}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSetCampaignStatus(proj, "archived")}
                            style={{
                              padding: "6px 10px",
                              borderRadius: 7,
                              border: "1px solid #cbd5e1",
                              background: "#ffffff",
                              color: "#475569",
                              fontWeight: 600,
                              fontSize: 12,
                              cursor: "pointer",
                            }}
                          >
                            Archive
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => openCampaign(proj.id)}
                        style={{
                          padding: "6px 12px",
                          borderRadius: 7,
                          border: "1px solid #cbd5e1",
                          background: "#f8fafc",
                          color: "#0f172a",
                          fontWeight: 600,
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        Open →
                      </button>
                    </>
                  ) : (
                    <>
                      {canManageCampaign && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleSetCampaignStatus(proj, "active")}
                          style={{
                            padding: "6px 11px",
                            borderRadius: 7,
                            border: "1px solid #a7f3d0",
                            background: "#ecfdf5",
                            color: "#047857",
                            fontWeight: 600,
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          {isBusy ? "Working..." : "Restore"}
                        </button>
                      )}
                      {canDeleteProject && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDeleteCampaign(proj)}
                          style={{
                            padding: "6px 11px",
                            borderRadius: 7,
                            border: "1px solid #fecaca",
                            background: "#fef2f2",
                            color: "#b91c1c",
                            fontWeight: 700,
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          {isBusy ? "Deleting..." : "Delete"}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}

          {paginatedCampaigns.length === 0 && (
            <div style={{ padding: 20, fontSize: 13, color: "#64748b", textAlign: "center" }}>
              {isAgent
                ? "No campaigns have been allocated to you yet."
                : `No ${listTab} campaigns match your view.`}
            </div>
          )}
        </div>

        {visiblePool.length > PAGE_SIZE && (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
              fontSize: 13,
              color: "#334155",
            }}
          >
            <span>
              Showing {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, visiblePool.length)} of {visiblePool.length}
            </span>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  cursor: safePage <= 1 ? "not-allowed" : "pointer",
                }}
              >
                ← Prev
              </button>
              <span style={{ padding: "0 6px" }}>
                Page <strong>{safePage}</strong> of <strong>{totalPages}</strong>
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  cursor: safePage >= totalPages ? "not-allowed" : "pointer",
                }}
              >
                Next →
              </button>
            </div>
          </div>
        )}
      </section>
    );
  }

  const prospectTabCount = isAgent ? agentAllocatedLeads.length : campaignLeads.length;
  const tabs = isAgent
    ? [
        { id: "prospects", label: "Prospects", count: prospectTabCount },
        { id: "pending_calls", label: "Pending Calls", count: pendingCallLeads.length, badge: true },
      ]
    : isProvisioning
    ? [{ id: "setting", label: "Setting & Exposure" }]
    : [
        { id: "setting", label: "Setting" },
        { id: "members", label: "Members", count: assignedMemberIds.size },
        { id: "prospects", label: "Prospects", count: prospectTabCount },
        { id: "pending_calls", label: "Pending Calls", count: pendingCallLeads.length, badge: true },
      ];

  return (
    <section>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 10,
        }}
      >
        <button
          type="button"
          onClick={backToCampaignList}
          style={{
            padding: "6px 11px",
            borderRadius: 7,
            border: "1px solid #cbd5e1",
            background: "#ffffff",
            color: "#334155",
            fontWeight: 600,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          ← Campaigns
        </button>
        <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: "#0f172a" }}>
          {activeCampaign.name}
        </h2>
      </div>

      <div
        role="tablist"
        style={{
          display: "flex",
          gap: 4,
          borderBottom: "1px solid #cbd5e1",
          marginBottom: 16,
          flexWrap: "wrap",
        }}
      >
        {tabs.map((tab) => {
          const isSelected = activeCampaignTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveCampaignTab(tab.id)}
              style={{
                padding: "9px 14px",
                borderTopLeftRadius: 8,
                borderTopRightRadius: 8,
                border: "1px solid",
                borderColor: isSelected ? "#cbd5e1 #cbd5e1 #ffffff" : "transparent",
                background: isSelected ? "#ffffff" : "transparent",
                color: isSelected ? "#047857" : "#334155",
                fontWeight: isSelected ? 700 : 500,
                fontSize: 13,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                marginBottom: -1,
              }}
            >
              <span>{tab.label}</span>
              {typeof tab.count === "number" && (
                <span
                  style={{
                    padding: "1px 7px",
                    borderRadius: 999,
                    fontSize: 11,
                    fontWeight: 700,
                    background: tab.badge ? "#dc2626" : "#e2e8f0",
                    color: tab.badge ? "#ffffff" : "#1e293b",
                  }}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeCampaignTab === "setting" && !isAgent && (
        <CampaignSettingsPanel
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          campaign={activeCampaign}
          dispositions={effectiveCampaignConfig.dispositions}
          forms={effectiveCampaignConfig.forms}
          callFields={effectiveCampaignConfig.fields}
          assignedMemberCount={assignedMemberIds.size}
          canManageCampaign={canManageCampaign}
          isProvisioningView={isProvisioning}
          onPatchCampaign={(patch) => patchCampaignLocal(activeCampaign.id, patch)}
          onAddDisposition={(newDisp) => handleAddDispositionConfig(activeCampaign.id, newDisp)}
          onDeleteDisposition={(dispIdOrName) =>
            handleDeleteDispositionConfig(activeCampaign.id, dispIdOrName)
          }
          onSaveForm={(formPayload, isEdit) =>
            handleSaveFormConfig(activeCampaign.id, formPayload, isEdit)
          }
          onDeleteForm={(formId) => handleDeleteFormConfig(activeCampaign.id, formId)}
          onReloadAll={onReloadAll}
          onNotify={onNotify}
        />
      )}

      {activeCampaignTab === "members" && !isAgent && !isProvisioning && (
        <CampaignMembersTab
          session={session}
          profile={profile}
          selectedTenantScope={selectedTenantScope}
          campaign={activeCampaign}
          teamUsers={teamUsers}
          assignedMemberIds={assignedMemberIds}
          campaignLeads={campaignLeads}
          pendingCallLeads={pendingCallLeads}
          canManageCampaign={canManageCampaign}
          onReloadAll={onReloadAll}
          onNotify={onNotify}
          onLocalMemberChange={(userId, isMember) =>
            updateLocalMemberState(activeCampaign.id, userId, isMember)
          }
          onPatchLeads={patchLeadsLocal}
        />
      )}

      {activeCampaignTab === "prospects" && !isProvisioning && (
        <div style={{ display: "grid", gap: 12 }}>
          {!isAgent && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => setProspectsSubView("browse")}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid",
                  borderColor: prospectsSubView === "browse" ? "#047857" : "#cbd5e1",
                  background: prospectsSubView === "browse" ? "#ecfdf5" : "#ffffff",
                  color: prospectsSubView === "browse" ? "#047857" : "#334155",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Prospect Browse (Filter &amp; Bulk)
              </button>
              <button
                type="button"
                onClick={() => setProspectsSubView("manage")}
                style={{
                  padding: "6px 12px",
                  borderRadius: 7,
                  border: "1px solid",
                  borderColor: prospectsSubView === "manage" ? "#047857" : "#cbd5e1",
                  background: prospectsSubView === "manage" ? "#ecfdf5" : "#ffffff",
                  color: prospectsSubView === "manage" ? "#047857" : "#334155",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Upload / Lead Actions
              </button>
            </div>
          )}

          {isAgent || prospectsSubView === "browse" ? (
            <ProspectBrowseSection
              session={session}
              profile={profile}
              selectedTenantScope={selectedTenantScope}
              activeProjects={[activeCampaign]}
              teamUsers={teamUsers}
              eligibleAssignees={campaignMemberUsers}
              leads={isAgent ? agentAllocatedLeads : campaignLeads}
              dispositions={effectiveCampaignConfig.dispositions}
              forms={effectiveCampaignConfig.forms}
              callFields={effectiveCampaignConfig.fields}
              initialCallLead={initialCallLead}
              onClearInitialCallLead={onClearInitialCallLead}
              onReload={onReloadAll}
              onNotify={onNotify}
              onDialLead={handleDialWithAutoAssign}
              onPatchLeads={patchLeadsLocal}
              onDeleteLeads={deleteLeadsLocal}
            />
          ) : (
            <CampaignProspectsTab
              session={session}
              profile={profile}
              selectedTenantScope={selectedTenantScope}
              campaign={activeCampaign}
              teamUsers={campaignMemberUsers}
              callFields={effectiveCampaignConfig.fields}
              dispositions={effectiveCampaignConfig.dispositions}
              forms={effectiveCampaignConfig.forms}
              campaignLeads={campaignLeads}
              callLogs={callLogs}
              isAgent={isAgent}
              canManageCampaign={canManageCampaign}
              onReloadAll={onReloadAll}
              onNotify={onNotify}
              onDialLead={handleDialWithAutoAssign}
              onPatchLeads={patchLeadsLocal}
              onDeleteLeads={deleteLeadsLocal}
              downloadLeadCsvSample={downloadLeadCsvSample}
              buildIngestCurlSample={buildIngestCurlSample}
            />
          )}
        </div>
      )}

      {activeCampaignTab === "pending_calls" && !isProvisioning && (
        <CampaignPendingCallsTab
          session={session}
          profile={profile}
          campaign={activeCampaign}
          callFields={effectiveCampaignConfig.fields}
          dispositions={effectiveCampaignConfig.dispositions}
          forms={effectiveCampaignConfig.forms}
          pendingCallLeads={pendingCallLeads}
          unassignedOpenLeads={unassignedOpenLeads}
          onAllocateNextUnassignedLead={allocateNextUnassignedLeadToCurrentUser}
          isAgent={isAgent}
          onReloadAll={onReloadAll}
          onNotify={onNotify}
          onDialLead={async (lead) => {
            setProspectsSubView("browse");
            setActiveCampaignTab("prospects");
            await handleDialWithAutoAssign(lead);
          }}
        />
      )}
    </section>
  );
}
