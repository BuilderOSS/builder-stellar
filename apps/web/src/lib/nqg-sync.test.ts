import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { anyMemberScored, MAX_STAGE_BATCH, NQG_ERR, NqgSyncError, type Probe, type SyncApi, syncNqg } from './nqg-sync';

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
    log: [] as string[]
  };
  const fail = (code: number | null): Probe => ({ ok: false, code, text: `Error(Contract, #${code})` });
  const run = (method: string, args: Record<string, unknown>, send: boolean): Probe => {
    if (send) st.log.push(method);
    if (method === 'open_epoch') {
      if (round <= st.lastRound) return fail(NQG_ERR.RoundNotNewer);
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
