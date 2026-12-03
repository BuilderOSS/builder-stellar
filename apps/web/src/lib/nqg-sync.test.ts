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
  members = 3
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
    if (method === 'stage') {
      if (Number(args.max) > maxBatch) return { ok: false, code: null, text: 'resource limit exceeded' };
      if (st.recalc) return fail(NQG_ERR.SourceChanged);
      const after = Math.min(entries, ep.cursor + Number(args.max));
      if (!send) return { ok: true, value: entries - after };
      ep.cursor = after;
      if (ep.cursor === entries) ep.state = 'Staged';
      return { ok: true, value: entries - after };
    }
    if (method === 'activate') {
      if (!st.delayPassed) return fail(NQG_ERR.ActivationTooEarly);
      if (members === 0) return fail(NQG_ERR.EmptyEpoch);
      if (!send) return { ok: true, value: null };
      ep.state = 'Active';
      st.pending = null;
      st.lastRound = round;
      return { ok: true, value: null };
    }
    if (method === 'abandon_epoch') {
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

  it('reports an epoch no member is scored in', async () => {
    const { api } = fakeAdapter({ members: 0 });
    expect(await syncNqg(api)).toEqual({ status: 'empty-epoch', epoch: 1 });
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
