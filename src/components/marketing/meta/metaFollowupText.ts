/** Below this many leads in a group, a win rate says nothing. */
export const MIN_LEADS = 30;

export function winRate(won: number, leads: number): string | null {
  return leads >= MIN_LEADS ? `${Math.round((won / leads) * 100)} % (${won}/${leads})` : null;
}

export function duration(seconds: number | null, units: { seconds: string; minutes: string }): string {
  if (seconds === null) return '—';
  return seconds < 120 ? `${Math.round(seconds)} ${units.seconds}` : `${Math.round(seconds / 60)} ${units.minutes}`;
}

const REASONS = [
  'suppressed_unsubscribe', 'no_gmail_connected', 'gmail_reconnect', 'no_sms_number',
  'daily_limit', 'too_late', 'invalid_email', 'invalid_phone',
];

export function reasonKey(status: string, reason: string | null): string {
  if (status === 'unknown') return 'unknown';
  return reason && REASONS.includes(reason) ? reason : 'other';
}
