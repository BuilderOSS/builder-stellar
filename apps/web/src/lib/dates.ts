/**
 * Dates as DESIGN.md asks: unambiguous, day before month, the month in words ("3 March 2026"),
 * whatever the viewer's locale. Times are the viewer's own, with the zone named.
 */
const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };

const valid = (date: Date) => !Number.isNaN(date.getTime());

/** "3 March 2026". */
export function formatDate(date: Date): string {
  return valid(date) ? new Intl.DateTimeFormat('en-GB', DATE).format(date) : '';
}

/** "3 March 2026 at 14:05 GMT+1", in the viewer's time zone. */
export function formatDateTime(date: Date): string {
  if (!valid(date)) return '';
  return new Intl.DateTimeFormat('en-GB', {
    ...DATE,
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(date);
}
