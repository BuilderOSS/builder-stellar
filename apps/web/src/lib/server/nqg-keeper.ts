import 'server-only';

import { isMissingFunction, type Probe, type SyncResult } from '@/lib/nqg-sync';

import { KeeperOutOfTime, redactSecrets } from './keeper-signer';

/**
 * The scheduled NQG keeper (`/api/cron/nqg-keeper`): `scripts/nqg-keeper.mjs all --tribes`, run from the
 * app's own index. It finds every launched tribe that votes through its own NQG adapter and brings NQG's
 * current round in without waiting, so a new round is opened, staged and pruned on one run and activated on
 * the first run after its activation delay. Chain access is passed in, so tests run it against fakes.
 */

/** No tribe starts after this many seconds of a run (the route's `maxDuration` is 300), so the last one can finish. */
export const START_BY_SECONDS = 180;
/** No transaction is signed after this many seconds; a sync cut short resumes on the next run. */
export const SEND_BY_SECONDS = 240;

/** A tribe as the index lists it (`PlatformTribe`), with only what the keeper reads. */
export type KeeperTribe = {
  daoId: string;
  status?: string | null;
  contracts?: { token?: string | null; governor?: string | null } | null;
};

export type KeeperChain = {
  /** The Governor's `vote_source`, simulated. */
  voteSource(governor: string): Promise<Probe>;
  /** The vote source's `config`, simulated. */
  adapterConfig(adapter: string): Promise<Probe>;
  /** Bring NQG's round into the adapter (`syncNqg`, never waiting, never restaging). */
  sync(target: { adapter: string; token: string; nqgSource: string }): Promise<SyncResult>;
};

export type TribeOutcome = {
  tribe: string;
  adapter?: string;
  outcome: 'synced' | 'skipped' | 'failed' | 'out-of-time' | 'not-reached';
  /** `syncNqg`'s status for a synced tribe. */
  status?: SyncResult['status'];
  epoch?: number;
  activatesAt?: number;
  reason?: string;
};

export type KeeperRun = { results: TribeOutcome[]; failed: number };

type Target = { tribe: string; adapter: string; token: string; nqgSource: string };

const failureText = (error: unknown) =>
  redactSecrets(String(error instanceof Error ? error.message : error)).slice(0, 300);

/** A Governor from before vote sources: the function is missing, so the tribe votes with its token. */
const voteSourceMissing = (probe: Probe) => isMissingFunction(probe) || (!probe.ok && /MissingValue/.test(probe.text));

/**
 * Whether `tribe` votes through its own NQG adapter, checked on chain as the script's `nqgAdapters` does:
 * launched, a Governor whose `vote_source` is not the Token, and that source answers `config` as an NQG
 * adapter gated by this tribe's Token. Tribes still in setup are skipped: their founder brings in the
 * first scores, and an epoch left pending would stop them copying again.
 */
export async function selectTribe(chain: KeeperChain, tribe: KeeperTribe): Promise<Target | TribeOutcome> {
  const name = tribe.daoId ?? tribe.contracts?.token ?? 'unknown';
  const token = tribe.contracts?.token;
  const governor = tribe.contracts?.governor;
  const skip = (reason: string): TribeOutcome => ({ tribe: name, outcome: 'skipped', reason });
  if (!token || !governor) return skip('no governor in the index');
  if (tribe.status && tribe.status !== 'operational') return skip('still in setup');
  const source = await chain.voteSource(governor);
  if (!source.ok) {
    if (voteSourceMissing(source)) return skip('token-weighted');
    return {
      tribe: name,
      outcome: 'failed',
      reason: `vote_source failed: ${redactSecrets(source.text).slice(0, 200)}`
    };
  }
  const adapter = typeof source.value === 'string' ? source.value : '';
  if (!adapter || adapter === token) return skip('token-weighted');
  const config = await chain.adapterConfig(adapter);
  if (!config.ok) return { ...skip('votes through an adapter that is not NQG'), adapter };
  const value = config.value as { source?: unknown; activation_delay?: unknown; membership_token?: unknown } | null;
  if (!value?.source || value.activation_delay === undefined || value.membership_token !== token) {
    return { ...skip("votes through an adapter that is not this tribe's NQG adapter"), adapter };
  }
  return { tribe: name, adapter, token, nqgSource: String(value.source) };
}

/**
 * Run the keeper over `tribes`. Each tribe is isolated: a failure is recorded and the next goes on. No new
 * tribe starts after `startBy` (ms); those left are `not-reached`, and a sync cut short by the send cut-off
 * is `out-of-time`. Neither is a failure: the sync resumes from the adapter's state on the next run.
 */
export async function runKeeper({
  tribes,
  chain,
  startBy,
  now = Date.now,
  log = (line: string) => console.info(line)
}: {
  tribes: KeeperTribe[];
  chain: KeeperChain;
  startBy: number;
  now?: () => number;
  log?: (line: string) => void;
}): Promise<KeeperRun> {
  const results: TribeOutcome[] = [];
  const record = (result: TribeOutcome) => {
    results.push(result);
    log(keeperLine(result));
  };
  for (const tribe of tribes) {
    const name = tribe.daoId ?? tribe.contracts?.token ?? 'unknown';
    if (now() > startBy) {
      record({ tribe: name, outcome: 'not-reached', reason: 'out of time; the next run continues' });
      continue;
    }
    let target: Target | TribeOutcome;
    try {
      target = await selectTribe(chain, tribe);
    } catch (error) {
      record({ tribe: name, outcome: 'failed', reason: failureText(error) });
      continue;
    }
    if ('outcome' in target) {
      record(target);
      continue;
    }
    try {
      const synced = await chain.sync(target);
      record({
        tribe: target.tribe,
        adapter: target.adapter,
        outcome: 'synced',
        status: synced.status,
        ...('epoch' in synced ? { epoch: synced.epoch } : {}),
        ...('activatesAt' in synced ? { activatesAt: synced.activatesAt } : {})
      });
    } catch (error) {
      record(
        error instanceof KeeperOutOfTime
          ? { tribe: target.tribe, adapter: target.adapter, outcome: 'out-of-time', reason: error.message }
          : { tribe: target.tribe, adapter: target.adapter, outcome: 'failed', reason: failureText(error) }
      );
    }
  }
  return { results, failed: results.filter((r) => r.outcome === 'failed').length };
}

/** The log line for one tribe: public addresses and statuses only. */
export function keeperLine(result: TribeOutcome): string {
  const where = `[nqg-keeper] ${result.tribe}${result.adapter ? ` (adapter ${result.adapter})` : ''}`;
  if (result.outcome === 'synced') {
    const when = result.activatesAt ? `; activates at ${new Date(result.activatesAt * 1000).toISOString()}` : '';
    return `${where}: ${result.status}${result.epoch !== undefined ? ` (epoch ${result.epoch})` : ''}${when}`;
  }
  return `${where}: ${result.outcome}${result.reason ? `: ${result.reason}` : ''}`;
}
