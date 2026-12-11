// Supabase/PostgREST returns at most 1000 rows per request by default.
// fetchAllRows pages through the result with .range() so callers get every row.
//
// Usage:
//   const { data, error } = await fetchAllRows((from, to) =>
//     supabase.from("leads").select("*").eq("tenant_id", t)
//       .order("created_at", { ascending: false })
//       .order("id", { ascending: true })      // stable order across pages
//       .range(from, to)
//   );
export const PAGE_SIZE = 1000;
export const HARD_CAP = 100000; // safety stop so one request can't run forever

export async function fetchAllRows(buildPage, { pageSize = PAGE_SIZE, cap = HARD_CAP } = {}) {
  const all = [];
  for (let from = 0; from < cap; from += pageSize) {
    const to = from + pageSize - 1;
    const { data, error } = await buildPage(from, to);
    if (error) return { data: all, error };
    const rows = data || [];
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return { data: all, error: null, truncated: all.length >= cap };
}
