// The video calendar is planned in Danish time, whatever zone the device is in.
const fmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Copenhagen',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

/** ISO timestamp → "YYYY-MM-DDTHH:mm" in Danish time (for datetime-local inputs). */
export function toCopenhagenInput(iso: string): string {
  return fmt.format(new Date(iso)).replace(' ', 'T');
}

/** "YYYY-MM-DDTHH:mm" in Danish time → ISO timestamp, or null if unreadable. */
export function fromCopenhagenInput(value: string): string | null {
  const wall = Date.parse(`${value}:00Z`);
  if (Number.isNaN(wall)) return null;
  const offset = (at: number) => Date.parse(`${toCopenhagenInput(new Date(at).toISOString())}:00Z`) - at;
  // Two passes so the offset is the one in force at the result, not at the guess (DST).
  const first = wall - offset(wall);
  return new Date(wall - offset(first)).toISOString();
}
