let sequence = 0;

/**
 * supabase.channel(name) hands back an existing channel with the same name, and
 * adding listeners to an already subscribed (or still leaving) channel fails —
 * so live updates died on the second subscriber or on re-subscribe.
 */
export function uniqueChannel(name: string): string {
  sequence += 1;
  return `${name}:${sequence}`;
}
