/**
 * Bringing an NQG round into a tribe's `nqg-votes` adapter from the app: the same steps as the keeper
 * (`scripts/nqg-keeper.mjs sync`), but never waiting. Each call goes as far as it can now (open, stage
 * in batches, activate) and reports where it stopped, so the founder can come back when the activation
 * delay has passed. Every step re-reads the adapter, so a call after a lost reply resumes, not repeats.
 * The adapter's sync calls are permissionless: the founder's wallet only pays the fees.
 */

/** The adapter's error codes this flow acts on (`contracts/nqg-votes/src/error.rs`). */
export const NQG_ERR = {
  EpochPending: 7904,
  EpochNotPending: 7905,
  WrongEpochState: 7906,
  RoundNotNewer: 7907,
  SourceUnavailable: 7908,
  SourceChanged: 7909,
  EmptyRound: 7910,
  MembershipUnlocked: 7912,
  ActivationTooEarly: 7914,
  EmptyEpoch: 7915,
  ActivatedThisLedger: 7918
} as const;
/** Entries one `stage` copies at most (`MAX_STAGE_BATCH` in the adapter). */
export const MAX_STAGE_BATCH = 40;
/** Accounts one `prune` checks at most (`MAX_PRUNE_BATCH` in the adapter). */
export const MAX_PRUNE_BATCH = 40;

export type Probe = { ok: true; value: unknown } | { ok: false; code: number | null; text: string };
/**
 * An epoch as the sync reads it. `activates_at` is recorded when staging ends; adapters deployed before it
 * existed don't have it, and their epochs activate `activation_delay` after `staged_at`.
 */
export type EpochView = { state: string; staged_at: bigint | number | null; activates_at?: bigint | number | null };

/**
 * A probe that failed because the adapter has no such function: the spec client has no method of that name,
 * or the host refused to invoke a non-existent function (Error(WasmVm, MissingValue)). Only this means an
 * adapter deployed before the function existed; a contract error or a network failure is a real failure.
 */
export function isMissingFunction(probe: Probe): boolean {
  return (
    !probe.ok &&
    probe.code === null &&
    /function\b.{0,60}\bnot found|non-existent contract function|Error\(WasmVm,\s*MissingValue\)/i.test(probe.text)
  );
}

/** When a staged epoch can activate: its recorded time, or for an older adapter staging end plus the delay. */
export async function epochActivatesAt(epoch: EpochView, activationDelay: () => Promise<number>): Promise<number> {
  const recorded = Number(epoch.activates_at ?? 0);
  return recorded > 0 ? recorded : Number(epoch.staged_at ?? 0) + (await activationDelay());
}

type SyncMethod = 'open_epoch' | 'stage' | 'prune' | 'activate' | 'abandon_epoch';

/** The adapter, as the sync needs it. `send` signs with the founder's wallet and waits for confirmation. */
export type SyncApi = {
  pendingEpoch(): Promise<number | null>;
  epoch(id: number): Promise<EpochView>;
  activationDelay(): Promise<number>;
  probe(method: SyncMethod, args: Record<string, unknown>): Promise<Probe>;
  send(method: SyncMethod, args: Record<string, unknown>): Promise<unknown>;
};

export type SyncOptions = {
  /**
   * Copy NQG's current round again even though it already counts (`open_epoch(true)`), so members minted
   * since the last copy get voting power. Before launch anyone may do this while no copy is in progress;
   * after launch it takes a proposal, so the app offers it only in setup.
   */
  restage?: boolean;
  /**
   * Accounts that may have voting power in the copy but no membership now (scored by NQG, not holding a
   * token). Once the copy is complete they are pruned, so the total that sets quorum counts only members.
   */
  pruneCandidates?: () => Promise<string[]>;
};

export type SyncResult =
  | { status: 'activated'; epoch: number }
  | { status: 'waiting'; epoch: number; activatesAt: number }
  | { status: 'up-to-date' }
  | { status: 'source-unavailable' }
  | { status: 'empty-round' }
  | { status: 'empty-epoch'; epoch: number };

/** A step about to be signed, for the progress line ("Copying scores, 40 left…"). */
export type SyncStep = { method: string; epoch?: number; remaining?: number };

/** A contract enum read through a spec client: 'Open', ['Open'] or { Open: … }. */
export function variant(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return String(value[0]);
  if (value && typeof value === 'object') {
    const tag = (value as { tag?: unknown }).tag;
    return typeof tag === 'string' ? tag : (Object.keys(value)[0] ?? '');
  }
  return '';
}

export class NqgSyncError extends Error {}

/** Most passes one call makes: NQG recalculating, or others bringing the same round in at once. */
const MAX_PASSES = 6;
/** Most times one call abandons an epoch because NQG changed under it. */
const MAX_ABANDONS = 3;

/**
 * Copy NQG's current round into the adapter as far as it can go now. Anyone may run the same steps at
 * the same time (a keeper, another member), so when a step finds the epoch already moved on, or a
 * send fails because someone else's step landed first, it re-reads the adapter and carries on.
 */
export async function syncNqg(
  api: SyncApi,
  onStep: (step: SyncStep) => void = () => {},
  options: SyncOptions = {}
): Promise<SyncResult> {
  let abandons = 0;
  // Kept for every open in this call: a copy abandoned because NQG recalculated is reopened the same way.
  const restage = Boolean(options.restage);
  /** Epochs already pruned in this call. */
  const pruned = new Set<number>();
  /** The epoch another step moved on: it is no longer pending, or no longer in `state`. */
  const movedOn = async (id: number, state: string) =>
    (await api.pendingEpoch()) !== id || variant((await api.epoch(id)).state) !== state;
  /** Send a step; false when it failed because the epoch moved on meanwhile (re-read and carry on). */
  const sendStep = async (
    method: 'stage' | 'prune' | 'activate' | 'abandon_epoch',
    args: { epoch: number; max?: number; accounts?: string[] },
    state: string
  ) => {
    try {
      await api.send(method, args);
      return true;
    } catch (error) {
      if (await movedOn(args.epoch, state)) return false;
      throw error;
    }
  };
  const moved = (probe: Extract<Probe, { ok: false }>) =>
    probe.code === NQG_ERR.EpochNotPending || probe.code === NQG_ERR.WrongEpochState;
  /**
   * Remove the power of `accounts` that no longer hold a membership from the staged epoch, a batch at a
   * time, sending only batches that would remove someone. Only an adapter without `prune` (deployed before
   * it existed) is skipped; any other refusal, from the contract or the network, stops the sync.
   */
  const prune = async (epoch: number, accounts: string[]): Promise<'done' | 'moved'> => {
    const queue: string[][] = [];
    for (let start = 0; start < accounts.length; start += MAX_PRUNE_BATCH) {
      queue.push(accounts.slice(start, start + MAX_PRUNE_BATCH));
    }
    while (queue.length) {
      const batch = queue.shift() as string[];
      const probe = await api.probe('prune', { epoch, accounts: batch });
      if (!probe.ok) {
        if (moved(probe)) return 'moved';
        if (isMissingFunction(probe)) return 'done';
        // A batch too large for one transaction (no contract code) is halved and retried, as staging is.
        if (probe.code === null && batch.length > 1) {
          const half = Math.ceil(batch.length / 2);
          queue.unshift(batch.slice(0, half), batch.slice(half));
          continue;
        }
        throw failure('prune', probe);
      }
      if (Number(probe.value) === 0) continue;
      onStep({ method: 'prune', epoch, remaining: Number(probe.value) });
      if (!(await sendStep('prune', { epoch, accounts: batch }, 'Staged'))) return 'moved';
    }
    return 'done';
  };

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    if (abandons >= MAX_ABANDONS) break;
    let id = await api.pendingEpoch();
    if (id === null) {
      const probe = await api.probe('open_epoch', { restage });
      if (!probe.ok) {
        if (probe.code === NQG_ERR.RoundNotNewer) return { status: 'up-to-date' };
        if (probe.code === NQG_ERR.SourceUnavailable) return { status: 'source-unavailable' };
        if (probe.code === NQG_ERR.EmptyRound) return { status: 'empty-round' };
        if (probe.code === NQG_ERR.EpochPending) continue; // someone opened one meanwhile: resume it
        throw failure('open', probe);
      }
      onStep({ method: 'open_epoch' });
      try {
        id = Number(await api.send('open_epoch', { restage }));
      } catch (error) {
        if ((await api.pendingEpoch()) === null) throw error;
        continue; // an epoch is open now (someone else's, or ours with a lost reply): resume it
      }
    }
    const epochId = id;
    let ep = await api.epoch(epochId);
    const abandon = async () => {
      abandons++;
      onStep({ method: 'abandon_epoch', epoch: epochId });
      await sendStep('abandon_epoch', { epoch: epochId }, variant(ep.state));
    };

    let size = MAX_STAGE_BATCH;
    let restart = false;
    while (variant(ep.state) === 'Open') {
      const probe = await api.probe('stage', { epoch: epochId, max: size });
      if (!probe.ok) {
        if (probe.code === NQG_ERR.SourceChanged) {
          await abandon();
          restart = true;
          break;
        }
        if (moved(probe)) {
          restart = true;
          break;
        }
        // A batch too large for one transaction fails in simulation without a contract error.
        if (probe.code === null && size > 1) {
          size = Math.max(1, Math.floor(size / 2));
          continue;
        }
        throw failure('copy', probe);
      }
      onStep({ method: 'stage', epoch: epochId, remaining: Number(probe.value) });
      if (!(await sendStep('stage', { epoch: epochId, max: size }, 'Open'))) {
        restart = true;
        break;
      }
      ep = await api.epoch(epochId);
    }
    if (restart) continue;

    if (variant(ep.state) === 'Staged') {
      if (options.pruneCandidates && !pruned.has(epochId)) {
        pruned.add(epochId);
        const result = await prune(epochId, await options.pruneCandidates());
        if (result === 'moved') continue;
      }
      const probe = await api.probe('activate', { epoch: epochId });
      if (probe.ok) {
        onStep({ method: 'activate', epoch: epochId });
        if (!(await sendStep('activate', { epoch: epochId }, 'Staged'))) continue;
        return { status: 'activated', epoch: epochId };
      }
      if (moved(probe)) continue;
      if (probe.code === NQG_ERR.SourceChanged) {
        await abandon();
        continue;
      }
      if (probe.code === NQG_ERR.EmptyEpoch) {
        // It can never count. Anyone may drop it (adapters that allow it), clearing the way for a copy
        // once members are scored; an older adapter leaves that to the tribe.
        if ((await api.probe('abandon_epoch', { epoch: epochId })).ok) {
          onStep({ method: 'abandon_epoch', epoch: epochId });
          await sendStep('abandon_epoch', { epoch: epochId }, 'Staged');
        }
        return { status: 'empty-epoch', epoch: epochId };
      }
      if (probe.code === NQG_ERR.ActivationTooEarly || probe.code === NQG_ERR.ActivatedThisLedger) {
        const activatesAt = await epochActivatesAt(ep, () => api.activationDelay());
        return { status: 'waiting', epoch: epochId, activatesAt };
      }
      throw failure('count', probe);
    }
    // Abandoned meanwhile: start again from NQG's current round. Active: someone else finished it.
    if (variant(ep.state) === 'Abandoned') continue;
    return { status: 'up-to-date' };
  }
  throw new NqgSyncError(
    abandons >= MAX_ABANDONS
      ? 'NQG kept changing its scores while they were being copied. Try again later.'
      : 'Others were bringing in the same scores at the same time. Try again in a moment.'
  );
}

const FAILED_STEP = {
  open: 'start copying scores',
  copy: 'copy the scores',
  prune: 'remove the scores of accounts without a membership',
  count: 'make the scores count'
} as const;

function failure(step: keyof typeof FAILED_STEP, probe: Extract<Probe, { ok: false }>): NqgSyncError {
  if (probe.code === NQG_ERR.MembershipUnlocked)
    return new NqgSyncError('Memberships can be sold freely, so scores can’t be copied. Lock memberships first.');
  const what = FAILED_STEP[step];
  return new NqgSyncError(
    `The network refused to ${what}${probe.code ? ` (error ${probe.code})` : ''}. Try again in a moment.`
  );
}

/**
 * Whether any current member has a positive NQG score. Copying a round no member is scored in leaves an
 * epoch that can never count, so the app checks first rather than spend the founder's fees on it.
 */
export function anyMemberScored(holders: Iterable<string>, scores: Map<string, bigint>): boolean {
  for (const holder of holders) if ((scores.get(holder) ?? 0n) > 0n) return true;
  return false;
}

/**
 * Scored accounts that hold no membership now: the candidates for `prune`. A copy gives them power only if
 * they held a membership when their batch was copied (a token moved between batches, or a member removed
 * during the copy), and pruning removes it before the scores count.
 */
export function scoredNonMembers(holders: Set<string>, scores: Map<string, bigint>): string[] {
  return [...scores].filter(([account, score]) => score > 0n && !holders.has(account)).map(([account]) => account);
}
