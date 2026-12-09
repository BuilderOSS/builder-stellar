import { MAX_GOVERNANCE_TIMING_SECONDS, MIN_GOVERNANCE_TIMING_SECONDS } from '@/lib/governance-limits';

/**
 * The Governor's supermajority fast track (docs/designs/supermajority-fast-track.md): a proposal
 * whose For votes reach `thresholdBps` of the voting supply passes early, and an urgent proposal
 * (`propose_urgent`) runs on shorter timings and passes only at that threshold. Off by default.
 */
export type FastTrackConfig = {
  /** For votes needed, in basis points of the voting supply at the proposal's snapshot. */
  thresholdBps: number;
  /** Wait before an urgent proposal's vote opens, in seconds. */
  votingDelay: number;
  /** Length of an urgent proposal's vote, in seconds. */
  votingPeriod: number;
  /** Safety delay for a proposal that reached the threshold, in seconds. */
  queueDelay: number;
  /** Whether a normal proposal that reaches the threshold also passes at once (closing its vote). */
  earlyDecision: boolean;
};

/** `common::fast_track::FAST_TRACK_MIN_BPS`: above half, so no later votes can reverse the result. */
export const FAST_TRACK_MIN_BPS = 5_001;
export const FAST_TRACK_MAX_BPS = 10_000;
/** `common::fast_track::FAST_QUEUE_DELAY_MIN`: members always get at least an hour (or the normal delay, if shorter). */
export const FAST_QUEUE_DELAY_MIN_SECONDS = 3_600;
/** The app warns below two thirds (design §11, decision 1). */
export const FAST_TRACK_WARN_BELOW_BPS = 6_667;

/** The app's defaults when a tribe turns the fast track on (not the contract's): 75%, 1h notice, 6h vote, 1h delay. */
export const DEFAULT_FAST_TRACK: FastTrackConfig = {
  thresholdBps: 7_500,
  votingDelay: 3_600,
  votingPeriod: 21_600,
  queueDelay: 3_600,
  earlyDecision: false
};

/** Why the Governor would refuse a fast track (`InvalidFastTrackBps` 7527, `InvalidFastTrackTiming` 7528), by field. */
export function fastTrackErrors(config: FastTrackConfig): Partial<Record<keyof FastTrackConfig, string>> {
  const errors: Partial<Record<keyof FastTrackConfig, string>> = {};
  const { thresholdBps, votingDelay, votingPeriod, queueDelay } = config;
  if (!Number.isInteger(thresholdBps) || thresholdBps < FAST_TRACK_MIN_BPS || thresholdBps > FAST_TRACK_MAX_BPS)
    errors.thresholdBps = 'Choose more than 50% and at most 100% of all votes.';
  const timing = (seconds: number, min: number) =>
    Number.isInteger(seconds) && seconds >= min && seconds <= MAX_GOVERNANCE_TIMING_SECONDS;
  if (!timing(votingDelay, MIN_GOVERNANCE_TIMING_SECONDS)) errors.votingDelay = 'Choose between 5 minutes and 30 days.';
  if (!timing(votingPeriod, MIN_GOVERNANCE_TIMING_SECONDS))
    errors.votingPeriod = 'Choose between 5 minutes and 30 days.';
  if (!timing(queueDelay, FAST_QUEUE_DELAY_MIN_SECONDS)) errors.queueDelay = 'Choose between 1 hour and 30 days.';
  return errors;
}

/** The normal timings the fast ones are capped at (`fast_track_effective`). */
export type NormalTimings = { votingDelay: number; votingPeriod: number; queueDelay: number };

/** The fast track as proposals made now use it: each timing capped at its normal one, so fast is never slower. */
export function effectiveFastTrack(config: FastTrackConfig, normal: NormalTimings | undefined): FastTrackConfig {
  if (!normal) return config;
  return {
    ...config,
    votingDelay: Math.min(config.votingDelay, normal.votingDelay),
    votingPeriod: Math.min(config.votingPeriod, normal.votingPeriod),
    queueDelay: Math.min(config.queueDelay, normal.queueDelay)
  };
}

/** "75%" or "66.67%": basis points as a percentage of all votes. */
export function percentOfVotes(bps: number) {
  const percent = bps / 100;
  return `${Number.isInteger(percent) ? percent : percent.toFixed(2).replace(/0+$/, '')}%`;
}

/** The contract's encoding (`common::fast_track::FastTrack`). */
export function toContractFastTrack(config: FastTrackConfig) {
  return {
    threshold_bps: config.thresholdBps,
    voting_delay: config.votingDelay,
    voting_period: config.votingPeriod,
    queue_delay: config.queueDelay,
    early_decision: config.earlyDecision
  };
}

type ContractFastTrack = ReturnType<typeof toContractFastTrack>;

export function fromContractFastTrack(value: ContractFastTrack): FastTrackConfig {
  return {
    thresholdBps: Number(value.threshold_bps),
    votingDelay: Number(value.voting_delay),
    votingPeriod: Number(value.voting_period),
    queueDelay: Number(value.queue_delay),
    earlyDecision: Boolean(value.early_decision)
  };
}

/**
 * Whether a change to the fast track deserves a second look in proposal review (design §7): it
 * turns the fast track on, lowers the threshold, or shortens a timing. Turning it off, or a change
 * from an unknown current value, is judged on the new value alone (on is sensitive).
 */
export function isSensitiveFastTrackChange(next: FastTrackConfig | null, current: FastTrackConfig | null | undefined) {
  if (!next) return false;
  if (!current) return true;
  return (
    next.thresholdBps < current.thresholdBps ||
    next.votingDelay < current.votingDelay ||
    next.votingPeriod < current.votingPeriod ||
    next.queueDelay < current.queueDelay ||
    (next.earlyDecision && !current.earlyDecision)
  );
}

export type FastTrackState = {
  /** The fast track as set, or null when it is off. */
  config: FastTrackConfig | null;
  /** As proposals made now use it (timings capped at the normal ones); null when off. */
  effective: FastTrackConfig | null;
};

/** A proposal's fast-track record as the read model shows it (migration 0021). */
export type ProposalFastTrackInfo = {
  /** For votes it needs to pass early (or, if urgent, to pass at all), in vote-source units. */
  fastVotes: string;
  urgent: boolean;
  /** Unix seconds of the vote that passed it early; null if it has not. */
  reachedAt: number | null;
};

/**
 * The turnout hint (design §7, Manage): the highest share of the voting supply that voted For on
 * any of the given proposals, in basis points, beside the threshold. The chain keeps no past
 * supply, so it is measured against today's: an estimate. Null with no proposals or no supply.
 */
export function highestForShareBps(forVotes: Array<string | bigint>, supply: bigint): number | null {
  if (supply <= 0n || !forVotes.length) return null;
  let best = 0n;
  for (const raw of forVotes) {
    let votes: bigint;
    try {
      votes = BigInt(raw);
    } catch {
      continue;
    }
    if (votes > best) best = votes;
  }
  const bps = (best * 10_000n) / supply;
  return Number(bps > 10_000n ? 10_000n : bps);
}

/**
 * Why a queued action makes its proposal urgent while the fast track is on, in one line with the
 * tribe's threshold: vetoing another proposal and naming a vetoer run only if they reach it (the
 * Governor's fast-track gate). Null for every other action, or when the fast track is off.
 */
export function supermajorityActionNote(
  action: { type: string; mode?: unknown },
  fast: Pick<FastTrackConfig, 'thresholdBps'> | null | undefined
): string | null {
  if (!fast) return null;
  const share = `${percentOfVotes(fast.thresholdBps)} of all votes For while the fast track is on`;
  if (action.type === 'veto-proposal') return `Vetoing needs ${share}.`;
  if (action.type === 'set-vetoer' && action.mode !== 'remove') return `Naming a vetoer needs ${share}.`;
  return null;
}

/** "3 Mar 2027, 14:00 UTC": one date format for the vetoer's end date wherever it shows. */
export function utcDate(seconds: number) {
  const formatted = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC'
  }).format(new Date(seconds * 1000));
  return `${formatted} UTC`;
}

/** What members can always do without a vetoer, said the same way wherever the veto is described. */
export const VETO_BY_VOTE =
  'Members can veto a proposal by vote. With the fast track on, that vote needs the fast-track threshold.';

const ACCOUNT_OR_CONTRACT = /^[GC][A-Z2-7]{55}$/;

/**
 * Whether a proposal's calls veto a proposal or name a vetoer on `governor`: the actions the fast-track
 * gate checks when the proposal runs. Removing the vetoer (`set_vetoer(None)`) stays a normal proposal.
 */
export function callsFastTrackGate(
  calls: { targets: string[]; functions: string[]; args: unknown[][] },
  governor: string | undefined
) {
  if (!governor) return false;
  return calls.functions.some(
    (fn, index) =>
      calls.targets[index] === governor &&
      (fn === 'veto' ||
        (fn === 'set_vetoer' &&
          typeof calls.args[index]?.[0] === 'string' &&
          ACCOUNT_OR_CONTRACT.test(calls.args[index][0] as string)))
  );
}
