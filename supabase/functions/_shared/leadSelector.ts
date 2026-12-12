/**
 * Guard for lead bulk actions in smart-assistant (add_tags_to_leads,
 * update_lead_status, move_leads_to_folder, delete_leads).
 *
 * Each of those tools builds a query scoped only to company_id + record_type
 * when no explicit lead_ids are given, then applies optional filters. If a
 * caller supplies neither lead_ids nor any filter, the query matches EVERY
 * lead in the tenant — so a single un-targeted call would tag/move/relabel or
 * permanently delete up to the per-tool limit (500 for delete) of leads.
 *
 * Callers pass only the selectors they actually apply to the query, so an
 * ignored, non-applied filter can never satisfy the guard. The tool must
 * refuse when this returns false. Pure and side-effect free so it is unit
 * tested in Node and runs unchanged in Deno.
 */
export interface LeadSelector {
  lead_ids?: unknown[] | null;
  filter_industry?: unknown;
  filter_status?: unknown;
  filter_search?: unknown;
  filter_tags?: unknown[] | null;
  filter_folder_name?: unknown;
}

export function hasLeadSelector(s: LeadSelector): boolean {
  return Boolean(
    (Array.isArray(s.lead_ids) && s.lead_ids.length) ||
      s.filter_industry ||
      s.filter_status ||
      s.filter_search ||
      (Array.isArray(s.filter_tags) && s.filter_tags.length) ||
      s.filter_folder_name,
  );
}
