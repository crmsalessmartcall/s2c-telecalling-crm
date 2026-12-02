"use client";

import { useMemo } from "react";
import CampaignSettingsTab from "@/app/components/campaign/CampaignSettingsTab";

export default function CampaignWorkspace({
  session,
  profile,
  selectedTenantScope,
  campaign,
  teamUsers = [],
  campaignMembers = [],
  callFields = [],
  dispositions = [],
  forms = [],
  canManageCampaign,
  onReloadAll,
  onNotify,
  onPatchCampaign,
  onUpdateCampaignConfig,
}) {
  const campaignUsers = useMemo(() => {
    const byId = new Map();
    for (const u of teamUsers || []) {
      if (u?.id) byId.set(String(u.id), u);
      if (u?.user_id) byId.set(String(u.user_id), u);
    }

    const rawList =
      Array.isArray(campaignMembers) && campaignMembers.length > 0
        ? campaignMembers
        : Array.isArray(campaign?.members)
        ? campaign.members
        : [];

    const resolved = [];
    for (const entry of rawList) {
      if (!entry) continue;
      if (typeof entry === "string" || typeof entry === "number") {
        const matched = byId.get(String(entry));
        resolved.push(matched || { id: String(entry) });
      } else if (typeof entry === "object") {
        const key = String(entry.user_id || entry.profile_id || entry.id || "");
        const matched = key ? byId.get(key) : null;
        resolved.push(matched ? { ...matched, ...entry, id: matched.id || entry.id } : entry);
      }
    }
    return resolved;
  }, [campaignMembers, campaign?.members, teamUsers]);

  return (
    <CampaignSettingsTab
      session={session}
      profile={profile}
      selectedTenantScope={selectedTenantScope}
      campaign={campaign}
      teamUsers={teamUsers}
      campaignUsers={campaignUsers}
      callFields={callFields}
      dispositions={dispositions}
      forms={forms}
      canManageCampaign={canManageCampaign}
      onReloadAll={onReloadAll}
      onNotify={onNotify}
      onPatchCampaign={onPatchCampaign}
      onUpdateCampaignConfig={onUpdateCampaignConfig}
    />
  );
}
