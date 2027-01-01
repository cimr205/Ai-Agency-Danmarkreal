// Reading Meta's insight rows. No URL imports: the tests load this file directly.

type Action = { action_type?: string; value?: unknown };

/** "lead" and "purchase" are Meta's own de-duplicated totals; their sub-types would count twice. */
export function conversionCount(actions: unknown): number {
  if (!Array.isArray(actions)) return 0;
  return (actions as Action[])
    .filter((a) => a.action_type === "lead" || a.action_type === "purchase")
    .reduce((sum, a) => sum + (Number(a.value) || 0), 0);
}
