import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import useSWR from 'swr';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import { MAX_GOVERNANCE_TIMING_SECONDS, MIN_GOVERNANCE_TIMING_SECONDS } from '@/lib/governance-limits';
import { isMissingVetoerFunction } from '@/lib/vetoer';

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

type FastTrackKey = readonly ['governor-fast-track', string, string, string];

/**
 * Reads the fast track and its effective values. Null when the Governor predates the fast track (it
 * has no `fast_track` function): the tribe needs a Governor upgrade first. Any other failure is
 * thrown, so it shows as an error, not as "off".
 */
async function fetchFastTrack([, contractId, rpcUrl, passphrase]: FastTrackKey): Promise<FastTrackState | null> {
  const governor = new GovernorClient({
    contractId,
    rpcUrl,
    networkPassphrase: passphrase,
    allowHttp: rpcUrl.startsWith('http://')
  });
  const [config, effective] = await Promise.allSettled([governor.fast_track(), governor.fast_track_effective()]);
  if (config.status === 'rejected') {
    if (isMissingVetoerFunction(config.reason)) return null;
    throw config.reason;
  }
  if (effective.status === 'rejected') throw effective.reason;
  const set = config.value.result;
  const now = effective.value.result;
  return {
    config: set ? fromContractFastTrack(set) : null,
    effective: now ? fromContractFastTrack(now) : null
  };
}

/** The fast track does not depend on who is viewing, so every viewer shares one cache entry. */
export function useFastTrack(config: DaoNetworkConfig) {
  const key = config.governorContractId
    ? ([
        'governor-fast-track',
        config.governorContractId,
        config.rpcUrl,
        config.passphrase
      ] as const satisfies FastTrackKey)
    : null;
  return useSWR(key, fetchFastTrack, { keepPreviousData: true });
}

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
