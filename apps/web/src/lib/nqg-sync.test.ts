import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  anyMemberScored,
  epochActivatesAt,
  isMissingFunction,
  MAX_PRUNE_BATCH,
  MAX_STAGE_BATCH,
  NQG_ERR,
  NqgSyncError,
  type Probe,
  scoredNonMembers,
  type SyncApi,
  syncNqg
} from './nqg-sync';

const repo = join(__dirname, '../../../..');

/**
 * A fake adapter: one NQG round of `entries` entries, an activation delay that has passed or not, an
 * optional recalculation that makes the first stage fail with SourceChanged, and a batch limit.
 */
function fakeAdapter({
  entries = 5,
  round = 2,
  lastRound = 1,
  delayPassed = true,
  recalcOnce = false,
  maxBatch = MAX_STAGE_BATCH,
  members = 3,
  /** Accounts in the copy that no longer hold a membership (removed by `prune`). */
  formerMembers = 0,
  /** An adapter deployed before `prune` existed. */
  noPrune = false,
  /** How a `prune` simulation fails, if it does: a contract error code, or a network failure. */
  pruneFails = undefined as undefined | Probe,
  /** Runs before each send: someone else's step landing first. */
  beforeSend = (_method: string, _st: unknown) => {}
} = {}) {
  const st = {
    pending: null as number | null,
    epochs: {} as Record<number, { state: string; cursor: number; staged_at: number }>,
    next: 1,
    recalc: recalcOnce,
    lastRound,
    delayPassed,
    formerMembers,
    log: [] as string[]
  };
  const fail = (code: number | null): Probe => ({ ok: false, code, text: `Error(Contract, #${code})` });
  const run = (method: string, args: Record<string, unknown>, send: boolean): Probe => {
    if (send) st.log.push(method);
    if (method === 'open_epoch') {
      if (args.restage ? round < st.lastRound : round <= st.lastRound) return fail(NQG_ERR.RoundNotNewer);
      if (!send) return { ok: true, value: st.next };
      st.epochs[st.next] = { state: 'Open', cursor: 0, staged_at: 100 };
      st.pending = st.next++;
      return { ok: true, value: st.pending };
    }
    const ep = st.epochs[Number(args.epoch)]!;
    if (Number(args.epoch) !== st.pending) return fail(NQG_ERR.EpochNotPending);
    if (method === 'stage') {
      if (ep.state !== 'Open') return fail(NQG_ERR.WrongEpochState);
      if (Number(args.max) > maxBatch) return { ok: false, code: null, text: 'resource limit exceeded' };
      if (st.recalc) return fail(NQG_ERR.SourceChanged);
      const after = Math.min(entries, ep.cursor + Number(args.max));
      if (!send) return { ok: true, value: entries - after };
      ep.cursor = after;
      if (ep.cursor === entries) ep.state = 'Staged';
      return { ok: true, value: entries - after };
    }
    if (method === 'prune') {
      if (noPrune) return { ok: false, code: null, text: 'non-existent contract function' };
      if (pruneFails) return pruneFails;
      if (ep.state !== 'Staged') return fail(NQG_ERR.WrongEpochState);
      const removed = Math.min(st.formerMembers, (args.accounts as string[]).length);
      if (send) st.formerMembers -= removed;
      return { ok: true, value: removed };
    }
    if (method === 'activate') {
      if (ep.state !== 'Staged') return fail(NQG_ERR.WrongEpochState);
      if (!st.delayPassed) return fail(NQG_ERR.ActivationTooEarly);
      if (members === 0) return fail(NQG_ERR.EmptyEpoch);
      if (!send) return { ok: true, value: null };
      ep.state = 'Active';
      st.pending = null;
      st.lastRound = round;
      return { ok: true, value: null };
    }
    if (method === 'abandon_epoch') {
      if (!send) return { ok: true, value: null };
      ep.state = 'Abandoned';
      st.pending = null;
      st.recalc = false;
      return { ok: true, value: null };
    }
    throw new Error(`unexpected ${method}`);
  };
  const api: SyncApi = {
    pendingEpoch: async () => st.pending,
    epoch: async (id) => ({ state: st.epochs[id]!.state, staged_at: st.epochs[id]!.staged_at }),
    activationDelay: async () => 60,
    probe: async (method, args) => run(method, args, false),
    send: async (method, args) => {
      beforeSend(method, st);
      const r = run(method, args, true);
      if (!r.ok) throw new Error(`${method} failed`);
      return r.value;
    }
  };
  return { api, st };
}

describe('syncNqg', () => {
  it('matches the adapter’s error codes and batch cap', () => {
    const errors = readFileSync(join(repo, 'contracts/nqg-votes/src/error.rs'), 'utf8');
    for (const [name, code] of Object.entries(NQG_ERR)) expect(errors).toMatch(new RegExp(`\\b${name} = ${code},`));
    const contract = readFileSync(join(repo, 'contracts/nqg-votes/src/contract.rs'), 'utf8');
    expect(contract).toContain(`MAX_STAGE_BATCH: u32 = ${MAX_STAGE_BATCH};`);
    expect(contract).toContain(`MAX_PRUNE_BATCH: u32 = ${MAX_PRUNE_BATCH};`);
  });

  it('opens, stages in batches and activates, reporting each step', async () => {
    const { api, st } = fakeAdapter({ entries: 90 });
    const steps: string[] = [];
    expect(await syncNqg(api, (step) => steps.push(`${step.method}:${step.remaining ?? ''}`))).toEqual({
      status: 'activated',
      epoch: 1
    });
    expect(st.log).toEqual(['open_epoch', 'stage', 'stage', 'stage', 'activate']);
    expect(steps).toEqual(['open_epoch:', 'stage:50', 'stage:10', 'stage:0', 'activate:']);
  });

  it('stops at the activation delay, and a later call finishes without copying again', async () => {
    const { api, st } = fakeAdapter({ delayPassed: false });
    expect(await syncNqg(api)).toEqual({ status: 'waiting', epoch: 1, activatesAt: 160 });
    expect(st.log).toEqual(['open_epoch', 'stage']);
    st.delayPassed = true;
    st.log = [];
    expect(await syncNqg(api)).toEqual({ status: 'activated', epoch: 1 });
    expect(st.log).toEqual(['activate']);
  });

  it('has nothing to do when NQG has no newer round', async () => {
    const { api, st } = fakeAdapter({ round: 1, lastRound: 1 });
    expect(await syncNqg(api)).toEqual({ status: 'up-to-date' });
    expect(st.log).toEqual([]);
  });

  it('halves a batch the network refuses', async () => {
    const { api, st } = fakeAdapter({ entries: 30, maxBatch: 10 });
    expect((await syncNqg(api)).status).toBe('activated');
    expect(st.log).toEqual(['open_epoch', 'stage', 'stage', 'stage', 'activate']);
  });

  it('abandons and reopens after NQG recalculates mid-copy', async () => {
    const { api, st } = fakeAdapter({ recalcOnce: true });
    expect(await syncNqg(api)).toEqual({ status: 'activated', epoch: 2 });
    expect(st.log).toEqual(['open_epoch', 'abandon_epoch', 'open_epoch', 'stage', 'activate']);
  });

  it('reports an epoch no member is scored in, and drops it so a later copy can start', async () => {
    const { api, st } = fakeAdapter({ members: 0 });
    expect(await syncNqg(api)).toEqual({ status: 'empty-epoch', epoch: 1 });
    expect(st.log).toEqual(['open_epoch', 'stage', 'abandon_epoch']);
    expect(st.pending).toBeNull();
  });

  it('leaves an empty epoch to the tribe when the adapter won’t let anyone drop it', async () => {
    const { api, st } = fakeAdapter({ members: 0 });
    const probe = api.probe;
    api.probe = async (method, args) =>
      method === 'abandon_epoch' ? { ok: false, code: null, text: 'auth' } : probe(method, args);
    expect(await syncNqg(api)).toEqual({ status: 'empty-epoch', epoch: 1 });
    expect(st.log).toEqual(['open_epoch', 'stage']);
  });

  it('carries on when someone else finishes copying first', async () => {
    const { api, st } = fakeAdapter({
      entries: 60,
      beforeSend: (method, state) => {
        // A keeper stages the rest just before the founder's second batch lands.
        const s = state as typeof st;
        if (method === 'stage' && s.epochs[1]!.cursor === 40)
          Object.assign(s.epochs[1]!, { cursor: 60, state: 'Staged' });
      }
    });
    expect(await syncNqg(api)).toEqual({ status: 'activated', epoch: 1 });
    expect(st.log).toEqual(['open_epoch', 'stage', 'stage', 'activate']);
  });

  it('reports up to date when someone else makes the scores count first', async () => {
    const { api, st } = fakeAdapter({
      beforeSend: (method, state) => {
        const s = state as typeof st;
        if (method !== 'activate' || s.pending === null) return;
        Object.assign(s.epochs[1]!, { state: 'Active' });
        Object.assign(s, { pending: null, lastRound: 2 });
      }
    });
    expect(await syncNqg(api)).toEqual({ status: 'up-to-date' });
    expect(st.log).toEqual(['open_epoch', 'stage', 'activate']);
  });

  it('still reports a failure that isn’t someone else’s step', async () => {
    const { api } = fakeAdapter();
    const send = api.send;
    api.send = async (method, args) => {
      if (method === 'stage') throw new Error('User declined');
      return send(method, args);
    };
    await expect(syncNqg(api)).rejects.toThrow('User declined');
  });

  it('prunes accounts without a membership before the scores count, in batches', async () => {
    const { api, st } = fakeAdapter({ formerMembers: 2 });
    const candidates = Array.from({ length: MAX_PRUNE_BATCH + 5 }, (_, i) => `G${i}`);
    const steps: string[] = [];
    expect(await syncNqg(api, (step) => steps.push(step.method), { pruneCandidates: async () => candidates })).toEqual({
      status: 'activated',
      epoch: 1
    });
    // The first batch removes both; the second would remove no one, so it isn't sent.
    expect(st.log).toEqual(['open_epoch', 'stage', 'prune', 'activate']);
    expect(steps).toContain('prune');
    expect(st.formerMembers).toBe(0);
  });

  it('skips pruning on an adapter without it, and when no one would be removed', async () => {
    const old = fakeAdapter({ formerMembers: 2, noPrune: true });
    expect((await syncNqg(old.api, undefined, { pruneCandidates: async () => ['GA'] })).status).toBe('activated');
    expect(old.st.log).toEqual(['open_epoch', 'stage', 'activate']);
    const clean = fakeAdapter();
    expect((await syncNqg(clean.api, undefined, { pruneCandidates: async () => ['GA'] })).status).toBe('activated');
    expect(clean.st.log).toEqual(['open_epoch', 'stage', 'activate']);
  });

  it('stops on a prune the contract or the network refuses, instead of skipping it', async () => {
    const contractError = fakeAdapter({
      formerMembers: 2,
      pruneFails: { ok: false, code: 7911, text: 'Error(Contract, #7911)' }
    });
    await expect(syncNqg(contractError.api, undefined, { pruneCandidates: async () => ['GA'] })).rejects.toThrow(
      'The network refused to remove the scores of accounts without a membership (error 7911).'
    );
    expect(contractError.st.log).toEqual(['open_epoch', 'stage']);
    const rpc = fakeAdapter({
      formerMembers: 2,
      pruneFails: { ok: false, code: null, text: 'Failed to fetch' }
    });
    await expect(syncNqg(rpc.api, undefined, { pruneCandidates: async () => ['GA'] })).rejects.toBeInstanceOf(
      NqgSyncError
    );
    expect(rpc.st.log).toEqual(['open_epoch', 'stage']);
  });

  it('treats only a missing function as an adapter without prune', () => {
    expect(isMissingFunction({ ok: false, code: null, text: 'function prune not found in the contract spec' })).toBe(
      true
    );
    expect(
      isMissingFunction({
        ok: false,
        code: null,
        text: 'HostError: Error(WasmVm, MissingValue) trying to invoke non-existent contract function'
      })
    ).toBe(true);
    expect(isMissingFunction({ ok: false, code: 7906, text: 'Error(Contract, #7906)' })).toBe(false);
    expect(isMissingFunction({ ok: false, code: null, text: 'HostError: Error(Storage, MissingValue)' })).toBe(false);
    expect(isMissingFunction({ ok: false, code: null, text: 'Failed to fetch' })).toBe(false);
    expect(isMissingFunction({ ok: true, value: 0 })).toBe(false);
  });

  it('copies the round that already counts again when asked to restage', async () => {
    const { api, st } = fakeAdapter({ round: 2, lastRound: 2 });
    expect(await syncNqg(api)).toEqual({ status: 'up-to-date' });
    expect(await syncNqg(api, undefined, { restage: true })).toEqual({ status: 'activated', epoch: 1 });
    expect(st.log).toEqual(['open_epoch', 'stage', 'activate']);
  });

  it('waits until the time recorded on the epoch, or staging end plus the delay on an older adapter', async () => {
    const delay = async () => 60;
    expect(await epochActivatesAt({ state: 'Staged', staged_at: 100n, activates_at: 400n }, delay)).toBe(400);
    expect(await epochActivatesAt({ state: 'Staged', staged_at: 100n, activates_at: 0n }, delay)).toBe(160);
    expect(await epochActivatesAt({ state: 'Staged', staged_at: 100 }, delay)).toBe(160);
  });

  it('explains unlocked memberships and other refusals in plain words', async () => {
    const { api } = fakeAdapter();
    api.probe = async () => ({ ok: false, code: NQG_ERR.MembershipUnlocked, text: '' });
    await expect(syncNqg(api)).rejects.toThrow(
      new NqgSyncError('Memberships can be sold freely, so scores can’t be copied. Lock memberships first.')
    );
    api.probe = async () => ({ ok: false, code: 1, text: '' });
    await expect(syncNqg(api)).rejects.toThrow('The network refused to start copying scores (error 1).');
  });
});

describe('scoredNonMembers', () => {
  it('lists accounts with a positive score and no membership', () => {
    const scores = new Map([
      ['GA', 5n],
      ['GB', 5n],
      ['GC', 0n],
      ['GD', -1n]
    ]);
    expect(scoredNonMembers(new Set(['GA']), scores)).toEqual(['GB']);
  });
});

describe('anyMemberScored', () => {
  it('needs a holder with a positive score', () => {
    const scores = new Map([
      ['GA', 0n],
      ['GB', 5n],
      ['GC', -3n]
    ]);
    expect(anyMemberScored(['GA', 'GC'], scores)).toBe(false);
    expect(anyMemberScored(['GA', 'GB'], scores)).toBe(true);
    expect(anyMemberScored([], scores)).toBe(false);
  });
});
