/**
 * Voting power as people read it. A tribe that votes with NQG scores counts in the vote source's
 * units (9 decimal places), so a score of 126.2 is stored as 126200000000; token votes have none.
 * Pure functions, safe on the server and the client.
 */

/**
 * Voting power for counts and tallies: like `formatVotes`, with the whole part grouped for the
 * reader's locale ("359.2", "1,250", "12,000.5"). Token votes have no decimals.
 */
export function formatVoteCount(units: bigint | number | string, decimals: number): string {
  let value: bigint;
  try {
    value = typeof units === 'bigint' ? units : BigInt(typeof units === 'number' ? Math.trunc(units) : units);
  } catch {
    return String(units);
  }
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const scale = decimals > 0 ? 10n ** BigInt(decimals) : 1n;
  const whole = new Intl.NumberFormat().format(magnitude / scale);
  const fraction =
    decimals > 0 ? (magnitude % scale).toString().padStart(decimals, '0').slice(0, 4).replace(/0+$/, '') : '';
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** "vote" or "votes" for a count already formatted by `formatVoteCount`. */
export function votesWord(formatted: string): string {
  return formatted === '1' ? 'vote' : 'votes';
}

/**
 * Whole votes as typed in a form ("2") in the vote source's units ("2000000000" with 9 decimals),
 * so a setting stored in units edits in votes. Anything that isn't a whole number passes through
 * unchanged for the form's own check to reject.
 */
export function wholeVotesToUnits(text: string, decimals: number): string {
  const trimmed = text.trim();
  if (decimals <= 0 || !/^\d+$/.test(trimmed)) return text;
  return (BigInt(trimmed) * 10n ** BigInt(decimals)).toString();
}

/** The reverse of `wholeVotesToUnits`, for showing a stored value in the form: units in votes. */
export function unitsToVotesText(units: string, decimals: number): string {
  const trimmed = units.trim();
  if (decimals <= 0 || !/^\d+$/.test(trimmed)) return units;
  const value = BigInt(trimmed);
  const scale = 10n ** BigInt(decimals);
  const fraction = (value % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${value / scale}.${fraction}` : `${value / scale}`;
}
