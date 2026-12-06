import { Client as ManagerClient } from '@builder-stellar/manager-bindings';
import { contract } from '@stellar/stellar-sdk';

import { type ContractRole, contractRole } from '@/lib/contract-call-labels';
import { epochActivatesAt, variant } from '@/lib/nqg-sync';

/**
 * Neural Quorum Governance in the create flow (docs/designs/governance-adapter.md §4a): the Manager
 * deploys a tribe's own `nqg-votes` adapter at `create_dao`, reading scores from an NQG contract the
 * founder names. These match `common::NQG_DECIMALS`, `MIN_NQG_ACTIVATION_DELAY` and
 * `MAX_NQG_ACTIVATION_DELAY` in the contracts.
 */
/** Decimal places of one NQG vote. 9 keeps four decimals of an 18-decimal score with plenty of room. */
export const NQG_VOTE_DECIMALS = 9;
/** The longest wait the adapter accepts between copying a round and counting it (30 days). */
export const MAX_NQG_ACTIVATION_DELAY = 2_592_000;
/** The shortest wait the adapter accepts (one day): long enough for members to check a new round. */
export const MIN_NQG_ACTIVATION_DELAY = 86_400;
/**
 * The wait a draft saved before the NQG settings existed opens with. It is NQG-off there; switching
 * NQG on asks for at least `minNqgActivationDelay` of the draft's timings.
 */
export const DEFAULT_NQG_ACTIVATION_DELAY = MIN_NQG_ACTIVATION_DELAY;

/** The Governor timings the shortest NQG wait depends on, in seconds. */
export type GovernorCycle = { votingDelay: number; votingPeriod: number; queueDelay: number };

/**
 * The shortest wait the Manager accepts at `create_dao` (`InvalidNqgConfig`, 7151): the wait before
 * voting opens, the voting period and the safety delay together, plus one day. Members then have time
 * to pass a proposal that drops a bad round before it counts.
 */
export function minNqgActivationDelay(cycle: GovernorCycle): number {
  return cycle.votingDelay + cycle.votingPeriod + cycle.queueDelay + MIN_NQG_ACTIVATION_DELAY;
}

/**
 * Shown instead of an impossible range when the Governor's cycle leaves no room for the wait: the
 * cycle plus one day must fit within `MAX_NQG_ACTIVATION_DELAY`, so the cycle is at most 29 days.
 */
export const NQG_CYCLE_TOO_LONG =
  'NQG needs the voting delay, voting period, and safety delay to add up to at most 29 days. Shorten them to use NQG.';

/** True when no wait the adapter accepts is long enough for these timings. */
export function nqgCycleTooLong(cycle: GovernorCycle): boolean {
  return minNqgActivationDelay(cycle) > MAX_NQG_ACTIVATION_DELAY;
}

/**
 * The NQG wait to keep when the Governor timings change in the create flow, or null to leave it. A
 * wait at the old minimum follows the new minimum (up or down), and a wait now too short rises to
 * it, so a new pace never leaves the founder a wait the Manager refuses (`InvalidNqgConfig`, 7151).
 * Null too when no wait fits the new timings (the form says to shorten them instead).
 */
export function nqgDelayForTimings(delay: number, before: GovernorCycle, after: GovernorCycle): number | null {
  const next = minNqgActivationDelay(after);
  if (next > MAX_NQG_ACTIVATION_DELAY) return null;
  if (delay === minNqgActivationDelay(before) || !Number.isFinite(delay) || delay < next) return next;
  return null;
}

/** When a copied round starts to count, in words: "as soon as it is copied" or "1 day after it is copied". */
export function nqgWaitPhrase(seconds: number, format: (seconds: number) => string): string {
  return seconds > 0 ? `${format(seconds)} after it is copied` : 'as soon as it is copied';
}

/**
 * Why a launch drive ending at `deadline` can't open for a tribe that votes with NQG scores and has
 * none active yet, or null when it can. The Manager refuses a deadline no later than now plus the
 * adapter's activation delay (`NqgDriveTooShort`, 7154): the first scores count only after that
 * wait, and the tribe needs voting power to launch before the drive ends. `wait` is that delay, or
 * null when the tribe does not vote with NQG or already has active scores.
 */
/** The margin the Manager adds to the activation delay for a drive (`MIN_NQG_ACTIVATION_DELAY`, one day). */
export const NQG_DRIVE_MARGIN_SECONDS = 86_400;

export function nqgDriveTooShort(
  deadline: number,
  now: number,
  wait: number | null,
  format: (seconds: number) => string
): string | null {
  // The contract adds a day's margin for copying the scores in and sending the activation and the launch.
  const needed = wait === null ? 0 : wait + NQG_DRIVE_MARGIN_SECONDS;
  if (wait === null || deadline > now + needed) return null;
  return `Your tribe's NQG scores count only ${format(wait)} after they are copied, and it needs them to launch. Make the drive at least a day longer than that, or activate the first scores before you open the drive.`;
}

type RpcOptions = { rpcUrl: string; networkPassphrase: string; allowHttp: boolean };
type Called = { result: unknown };
type AnyClient = Record<string, (args?: Record<string, unknown>) => Promise<Called>>;

/** `readNqgSource`'s error for a contract without NQG's views, as against a failed read. */
export const NOT_NQG_CONTRACT = 'This contract is not an NQG governance contract.';

/** What the founder sees about the NQG contract they named, before they sign. */
export type NqgSourceInfo = {
  /** NQG's current round. */
  round: number;
  /** How many accounts have a score this round; null when NQG hasn't published scores for it yet. */
  scored: number | null;
};

/** The settings of a tribe's NQG vote source, or null when the address is not an NQG adapter. */
export type NqgAdapterInfo = {
  source: string;
  activationDelay: number;
  /** The epoch votes are counted with now; null until the first round is synced. */
  activeEpoch: number | null;
};

/** A spec-derived client: these contracts have no bindings package here, so the spec is read from chain. */
async function clientFor(options: RpcOptions, contractId: string) {
  return (await contract.Client.from({ ...options, contractId })) as unknown as AnyClient;
}

/** A contract `Result`'s value; throws on `Err`. Plain values pass through. */
function unwrap(value: unknown): unknown {
  const result = value as { unwrap?: () => unknown };
  return typeof result?.unwrap === 'function' ? result.unwrap() : value;
}

function sizeOf(value: unknown): number {
  if (value instanceof Map) return value.size;
  if (Array.isArray(value)) return value.length;
  return value && typeof value === 'object' ? Object.keys(value).length : 0;
}

/**
 * Reads an NQG contract the way the Manager checks it (`get_current_round` must answer) and counts
 * this round's scores. Throws when the address doesn't answer as an NQG contract.
 */
export async function readNqgSource(options: RpcOptions, address: string): Promise<NqgSourceInfo> {
  const nqg = await clientFor(options, address);
  if (typeof nqg.get_current_round !== 'function' || typeof nqg.get_voting_powers !== 'function')
    throw new Error(NOT_NQG_CONTRACT);
  const round = Number((await nqg.get_current_round()).result);
  let scored: number | null = null;
  try {
    scored = sizeOf(unwrap((await nqg.get_voting_powers()).result));
  } catch {
    // NQG errors until the round's scores are calculated; the tribe can still be created.
  }
  return { round, scored };
}

/** Whether the Manager can deploy NQG vote sources: the platform registered the adapter code. */
export async function isNqgAvailable(options: RpcOptions, manager: string): Promise<boolean> {
  try {
    const client = new ManagerClient({ ...options, contractId: manager });
    return (await client.current_nqg_votes()).result != null;
  } catch {
    // A Manager from before NQG has no current_nqg_votes.
    return false;
  }
}

/** A tribe's NQG vote source settings, or null when `address` is another kind of vote source. */
export async function readNqgAdapter(options: RpcOptions, address: string): Promise<NqgAdapterInfo | null> {
  const adapter = await clientFor(options, address);
  if (typeof adapter.config !== 'function' || typeof adapter.active_epoch !== 'function') return null;
  const config = (await adapter.config()).result as { source?: unknown; activation_delay?: unknown };
  if (typeof config?.source !== 'string' || config.activation_delay === undefined) return null;
  const active = (await adapter.active_epoch()).result;
  return {
    source: config.source,
    activationDelay: Number(config.activation_delay),
    activeEpoch: active == null ? null : Number(active)
  };
}

/**
 * A vote source's total voting power now (`get_total_supply`). The Manager refuses to launch a tribe
 * whose source has none: for NQG, until a round is copied in and its wait has passed.
 */
export async function readVoteSourceSupply(options: RpcOptions, address: string): Promise<bigint> {
  const source = await clientFor(options, address);
  return BigInt((await source.get_total_supply()).result as bigint | number | string);
}

/** Where a tribe's NQG scores stand: the round that counts now, and a copy in progress. */
export type NqgEpochs = {
  /** The copy votes are counted with now: its NQG round and when copying it finished (seconds). */
  active: { id: number; round: number; copiedAt: number } | null;
  /** A copy in progress: its NQG round, and when it can count (null while it is still being copied). */
  pending: { id: number; round: number; activatesAt: number | null } | null;
};

type EpochRead = { nqg_round?: unknown; state?: unknown; staged_at?: unknown; activates_at?: unknown };

/**
 * The adapter's active and pending epochs, from the same views the sync reads (`active_epoch`,
 * `pending_epoch`, `epoch`, and `config` for an adapter whose epochs predate `activates_at`). Null
 * when `address` is not an NQG adapter.
 */
export async function readNqgEpochs(options: RpcOptions, address: string): Promise<NqgEpochs | null> {
  const adapter = await clientFor(options, address);
  if (typeof adapter.active_epoch !== 'function' || typeof adapter.pending_epoch !== 'function') return null;
  if (typeof adapter.epoch !== 'function') return null;
  const [activeId, pendingId] = await Promise.all([
    adapter.active_epoch().then((tx) => tx.result),
    adapter.pending_epoch().then((tx) => tx.result)
  ]);
  const epoch = async (id: number) => ((await adapter.epoch({ id })).result ?? null) as EpochRead | null;
  const [active, pending] = await Promise.all([
    activeId == null ? null : epoch(Number(activeId)),
    pendingId == null ? null : epoch(Number(pendingId))
  ]);
  let activatesAt: number | null = null;
  if (pending && variant(pending.state) === 'Staged') {
    activatesAt = await epochActivatesAt(
      {
        state: 'Staged',
        staged_at: pending.staged_at as bigint | number | null,
        activates_at: pending.activates_at as bigint | number | null
      },
      async () => Number(((await adapter.config()).result as { activation_delay: bigint }).activation_delay)
    );
  }
  return {
    active: active
      ? { id: Number(activeId), round: Number(active.nqg_round), copiedAt: Number(active.staged_at ?? 0) }
      : null,
    pending: pending ? { id: Number(pendingId), round: Number(pending.nqg_round), activatesAt } : null
  };
}

/** An earlier copy that counted, which a proposal can restore (`reinstate_epoch`). */
export type NqgCountedEpoch = { id: number; round: number; copiedAt: number };

/** How many copies before the active one the restore form offers. */
export const NQG_RESTORE_LOOKBACK = 12;

/**
 * The copies before `activeId` that counted once and could count again, newest first, from the
 * adapter's `epoch` view: a copy that activated keeps the Active state after a later one replaces
 * it, and dropped copies never had it. At most `NQG_RESTORE_LOOKBACK` ids are read.
 */
export async function readNqgCountedEpochs(
  options: RpcOptions,
  address: string,
  activeId: number
): Promise<NqgCountedEpoch[]> {
  const adapter = await clientFor(options, address);
  if (typeof adapter.epoch !== 'function') return [];
  const ids: number[] = [];
  for (let id = activeId - 1; id >= 1 && ids.length < NQG_RESTORE_LOOKBACK; id -= 1) ids.push(id);
  const epochs = await Promise.all(
    ids.map(async (id) => ({ id, epoch: ((await adapter.epoch({ id })).result ?? null) as EpochRead | null }))
  );
  return epochs
    .filter(({ epoch }) => epoch && variant(epoch.state) === 'Active')
    .map(({ id, epoch }) => ({ id, round: Number(epoch!.nqg_round), copiedAt: Number(epoch!.staged_at ?? 0) }));
}

/**
 * How old the scores that count are, and when a copy in progress counts, in sentences. `format`
 * spells a length of time ("3 days"); `date` a moment ("4 Dec 2026, 14:05").
 */
export function nqgEpochLines(
  epochs: NqgEpochs,
  now: number,
  format: (seconds: number) => string,
  date: (seconds: number) => string | null
): string[] {
  const lines: string[] = [];
  const { active, pending } = epochs;
  if (active) {
    const age = Math.max(0, Math.floor(now - active.copiedAt));
    lines.push(
      active.copiedAt > 0
        ? `Voting power comes from NQG round ${active.round}, copied in ${age < 60 ? 'less than a minute' : format(age)} ago.`
        : `Voting power comes from NQG round ${active.round}.`
    );
  } else {
    lines.push('No NQG scores count yet, so no member has voting power.');
  }
  if (pending) {
    const round =
      active && pending.round === active.round ? `NQG round ${pending.round} again` : `NQG round ${pending.round}`;
    if (pending.activatesAt === null) lines.push(`A copy of ${round} is in progress.`);
    else if (pending.activatesAt > now)
      lines.push(
        `A copy of ${round} is complete. It can count from ${date(pending.activatesAt) ?? 'a later date'}, once someone finishes bringing it in.`
      );
    else
      lines.push(
        `A copy of ${round} is complete and its wait has passed. It counts once someone finishes bringing it in.`
      );
  }
  return lines;
}

/** Calls that change who holds a membership when they run: a mint, a transfer, a recall, or a market purchase. */
const MEMBERSHIP_NOW: Partial<Record<ContractRole, readonly string[]>> = {
  token: ['mint', 'batch_mint', 'transfer', 'transfer_from', 'dao_transfer'],
  marketplace: ['buy']
};
/** Calls that let people take memberships afterwards: a claim list or a sale pool. */
const MEMBERSHIP_LATER: Partial<Record<ContractRole, readonly string[]>> = {
  claims: ['open_list'],
  marketplace: ['open_pool']
};

/**
 * Whether a proposal changes who holds a membership: 'now' when an action does it as the proposal
 * runs, 'later' when it only opens a way to join (a claim list, a sale), null otherwise. An NQG tribe
 * gives a new member voting power only from the next copy of scores, so the proposal page says so.
 */
export function membershipChange(
  targets: readonly string[],
  functions: readonly string[],
  config: Parameters<typeof contractRole>[1]
): 'now' | 'later' | null {
  let later = false;
  for (const [index, name] of functions.entries()) {
    const role = contractRole(targets[index] ?? '', config);
    if (!role) continue;
    if (MEMBERSHIP_NOW[role]?.includes(name)) return 'now';
    if (MEMBERSHIP_LATER[role]?.includes(name)) later = true;
  }
  return later ? 'later' : null;
}
