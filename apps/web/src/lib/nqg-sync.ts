/**
 * Bringing an NQG round into a tribe's `nqg-votes` adapter from the app: the same steps as the keeper
 * (`scripts/nqg-keeper.mjs sync`), but never waiting. Each call goes as far as it can now (open, stage
 * in batches, activate) and reports where it stopped, so the founder can come back when the activation
 * delay has passed. Every step re-reads the adapter, so a call after a lost reply resumes, not repeats.
 * The adapter's sync calls are permissionless: the founder's wallet only pays the fees.
 */

/** The adapter's error codes this flow acts on (`contracts/nqg-votes/src/error.rs`). */
export const NQG_ERR = {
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

export type Probe = { ok: true; value: unknown } | { ok: false; code: number | null; text: string };
export type EpochView = { state: string; staged_at: bigint | number | null };

/** The adapter, as the sync needs it. `send` signs with the founder's wallet and waits for confirmation. */
export type SyncApi = {
  pendingEpoch(): Promise<number | null>;
  epoch(id: number): Promise<EpochView>;
  activationDelay(): Promise<number>;
  probe(method: 'open_epoch' | 'stage' | 'activate', args: Record<string, unknown>): Promise<Probe>;
  send(method: 'open_epoch' | 'stage' | 'activate' | 'abandon_epoch', args: Record<string, unknown>): Promise<unknown>;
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

/** Copy NQG's current round into the adapter as far as it can go now. */
export async function syncNqg(api: SyncApi, onStep: (step: SyncStep) => void = () => {}): Promise<SyncResult> {
  for (let restarts = 0; restarts < 3; restarts++) {
    let id = await api.pendingEpoch();
    if (id === null) {
      const probe = await api.probe('open_epoch', { restage: false });
      if (!probe.ok) {
        if (probe.code === NQG_ERR.RoundNotNewer) return { status: 'up-to-date' };
        if (probe.code === NQG_ERR.SourceUnavailable) return { status: 'source-unavailable' };
        if (probe.code === NQG_ERR.EmptyRound) return { status: 'empty-round' };
        throw failure('open', probe);
      }
      onStep({ method: 'open_epoch' });
      id = Number(await api.send('open_epoch', { restage: false }));
    }
    let ep = await api.epoch(id);
    const abandon = async () => {
      onStep({ method: 'abandon_epoch', epoch: id! });
      await api.send('abandon_epoch', { epoch: id });
    };

    let size = MAX_STAGE_BATCH;
    let restart = false;
    while (variant(ep.state) === 'Open') {
      const probe = await api.probe('stage', { epoch: id, max: size });
      if (!probe.ok) {
        if (probe.code === NQG_ERR.SourceChanged) {
          await abandon();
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
      onStep({ method: 'stage', epoch: id, remaining: Number(probe.value) });
      await api.send('stage', { epoch: id, max: size });
      ep = await api.epoch(id);
    }
    if (restart) continue;

    if (variant(ep.state) === 'Staged') {
      const probe = await api.probe('activate', { epoch: id });
      if (probe.ok) {
        onStep({ method: 'activate', epoch: id });
        await api.send('activate', { epoch: id });
        return { status: 'activated', epoch: id };
      }
      if (probe.code === NQG_ERR.SourceChanged) {
        await abandon();
        continue;
      }
      if (probe.code === NQG_ERR.EmptyEpoch) return { status: 'empty-epoch', epoch: id };
      if (probe.code === NQG_ERR.ActivationTooEarly || probe.code === NQG_ERR.ActivatedThisLedger) {
        const activatesAt = Number(ep.staged_at ?? 0) + (await api.activationDelay());
        return { status: 'waiting', epoch: id, activatesAt };
      }
      throw failure('count', probe);
    }
    return { status: 'up-to-date' };
  }
  throw new NqgSyncError('NQG kept changing its scores while they were being copied. Try again later.');
}

function failure(step: 'open' | 'copy' | 'count', probe: Extract<Probe, { ok: false }>): NqgSyncError {
  if (probe.code === NQG_ERR.MembershipUnlocked)
    return new NqgSyncError('Memberships can be sold freely, so scores can’t be copied. Lock memberships first.');
  const what = step === 'open' ? 'start copying scores' : step === 'copy' ? 'copy the scores' : 'make the scores count';
  return new NqgSyncError(
    `The network refused to ${what}${probe.code ? ` (error ${probe.code})` : ''}. Try again in a moment.`
  );
}

/**
 * Whether any current member has a positive NQG score. Copying a round no member is scored in leaves an
 * epoch that can never count, and only the tribe's treasury can drop it, so the app checks first.
 */
export function anyMemberScored(holders: Iterable<string>, scores: Map<string, bigint>): boolean {
  for (const holder of holders) if ((scores.get(holder) ?? 0n) > 0n) return true;
  return false;
}
