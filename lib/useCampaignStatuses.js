"use client";

import { useCallback, useEffect, useState } from "react";
import { DEFAULT_STATUSES } from "@/lib/dispositionConfig";

// Loads the configured statuses of one campaign. Falls back to the built-in
// list when none are configured (or the table is not created yet), so every
// screen keeps working before and after the migration.
export default function useCampaignStatuses(accessToken, campaignId) {
  const [configured, setConfigured] = useState([]);
  const [tableMissing, setTableMissing] = useState(false);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!accessToken || !campaignId) {
      setConfigured([]);
      return [];
    }
    setLoading(true);
    try {
      const res = await fetch(
        `/api/campaign-statuses?project_id=${encodeURIComponent(campaignId)}`,
        { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" }
      );
      const data = await res.json().catch(() => ({}));
      const list = Array.isArray(data?.statuses) ? data.statuses : [];
      setConfigured(list);
      setTableMissing(Boolean(data?.table_missing));
      return list;
    } catch {
      return [];
    } finally {
      setLoading(false);
    }
  }, [accessToken, campaignId]);

  useEffect(() => {
    reload();
  }, [reload]);

  return {
    statuses: configured.length > 0 ? configured : DEFAULT_STATUSES,
    configuredStatuses: configured,
    usingDefaults: configured.length === 0,
    tableMissing,
    loading,
    reload,
  };
}
