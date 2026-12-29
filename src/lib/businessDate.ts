/** YYYY-MM-DD in Denmark, the calendar that invoice due dates are written in. */
export function copenhagenDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Whole days from the due date to today in Denmark: positive means past due. */
export function daysSinceDue(dueDate: string, now: Date): number {
  const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
  // A plain date is taken as written; a timestamp is read in Danish time.
  const due = dueDate.length === 10 ? dueDate : copenhagenDate(new Date(dueDate));
  return Math.round((utc(copenhagenDate(now)) - utc(due)) / 86_400_000);
}
