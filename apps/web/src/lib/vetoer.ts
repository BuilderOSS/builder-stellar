/**
 * The Governor's optional vetoer (docs/SECURITY_MODEL.md, "Vetoer"): one address that may cancel
 * any proposal that has not run, until its end date (`vetoer_until`). The tribe names it by
 * proposal (the launch admin during setup), and the named address must accept the role.
 *
 * Plain data and checks only, so server code can import it: the reading hook is in use-vetoer.ts.
 */
export type VetoerState = {
  /** The vetoer, or null when the tribe has none. */
  vetoer: string | null;
  /** Unix seconds from which the vetoer can no longer veto; null for no end date. */
  until: number | null;
  /** A vetoer the tribe named that has not accepted yet. */
  pending: { vetoer: string; until: number | null } | null;
};

/**
 * A simulation of a function the contract doesn't have (a Governor from before the vetoer). Only
 * the VM's missing-function error counts: a storage `MissingValue` (an archived or wrong Governor
 * instance) is a read failure, shown as an error, never as "no veto". Stricter than the shared
 * `isMissingFunction` in vote-source.ts on purpose.
 */
export function isMissingVetoerFunction(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  return /non-existent contract function|WasmVm, MissingValue/i.test(text);
}

/** The Governor's settings that decide how long after proposing a proposal can run. */
export function proposalRunDelaySeconds(
  governor: { votingDelay: number; votingPeriod: number; queueDelay?: number } | undefined
) {
  return governor ? governor.votingDelay + governor.votingPeriod + (governor.queueDelay ?? 0) : undefined;
}

/** Whether the vetoer's end date has passed at `nowMs`. No end date never passes. */
export function vetoerExpired(state: Pick<VetoerState, 'until'>, nowMs: number) {
  return state.until !== null && nowMs >= state.until * 1000;
}

/** Whether `address` can veto now: it is the vetoer and the end date has not passed. */
export function canVeto(state: VetoerState | null | undefined, address: string | undefined, nowMs: number) {
  return Boolean(state?.vetoer && address && state.vetoer === address && !vetoerExpired(state, nowMs));
}
