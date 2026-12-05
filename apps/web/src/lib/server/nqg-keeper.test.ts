import { describe, expect, it, vi } from 'vitest';

import type { Probe, SyncResult } from '@/lib/nqg-sync';

import { KeeperOutOfTime } from './keeper-signer';
import { type KeeperChain, type KeeperTribe, runKeeper, selectTribe } from './nqg-keeper';

const TOKEN = 'CTOKEN';
const NQG = 'CNQGSOURCE';
const ok = (value: unknown): Probe => ({ ok: true, value });
const fail = (text: string, code: number | null = null): Probe => ({ ok: false, code, text });

const tribe = (daoId: string, extra: Partial<KeeperTribe> = {}): KeeperTribe => ({
  daoId,
  status: 'operational',
  contracts: { token: `${TOKEN}-${daoId}`, governor: `CGOV-${daoId}` },
  ...extra
});

/** A chain where each tribe's Governor points at `CADAPTER-<daoId>`, an NQG adapter for its own token. */
function fakeChain(overrides: Partial<KeeperChain> = {}): KeeperChain & { synced: string[] } {
  const synced: string[] = [];
  return {
    synced,
    voteSource: vi.fn(async (governor: string) => ok(governor.replace('CGOV-', 'CADAPTER-'))),
    adapterConfig: vi.fn(async (adapter: string) =>
      ok({ source: NQG, activation_delay: 86_400n, membership_token: adapter.replace('CADAPTER-', `${TOKEN}-`) })
    ),
    sync: vi.fn(async ({ adapter }): Promise<SyncResult> => {
      synced.push(adapter);
      return { status: 'up-to-date' };
    }),
    ...overrides
  };
}

const quiet = () => undefined;

describe('selectTribe mirrors the script’s nqgAdapters', () => {
  it('keeps a launched tribe that votes through its own NQG adapter', async () => {
    expect(await selectTribe(fakeChain(), tribe('a'))).toEqual({
      tribe: 'a',
      adapter: 'CADAPTER-a',
      token: `${TOKEN}-a`,
      nqgSource: NQG
    });
  });

  it('skips a tribe still in setup without reading the chain', async () => {
    const chain = fakeChain();
    expect(await selectTribe(chain, tribe('a', { status: 'pending' }))).toMatchObject({
      outcome: 'skipped',
      reason: 'still in setup'
    });
    expect(chain.voteSource).not.toHaveBeenCalled();
  });

  it('skips a token-weighted tribe', async () => {
    const chain = fakeChain({ voteSource: async () => ok(`${TOKEN}-a`) });
    expect(await selectTribe(chain, tribe('a'))).toMatchObject({ outcome: 'skipped', reason: 'token-weighted' });
  });

  it('treats a Governor from before vote sources as token-weighted', async () => {
    const chain = fakeChain({
      voteSource: async () => fail('HostError: Error(WasmVm, MissingValue) non-existent contract function')
    });
    expect(await selectTribe(chain, tribe('a'))).toMatchObject({ outcome: 'skipped', reason: 'token-weighted' });
  });

  it('reports any other vote_source failure as a failure', async () => {
    const chain = fakeChain({ voteSource: async () => fail('RPC timed out') });
    expect(await selectTribe(chain, tribe('a'))).toMatchObject({ outcome: 'failed' });
  });

  it('skips an adapter gated by another tribe’s token', async () => {
    const chain = fakeChain({
      adapterConfig: async () => ok({ source: NQG, activation_delay: 1n, membership_token: 'CFOREIGN' })
    });
    expect(await selectTribe(chain, tribe('a'))).toMatchObject({
      outcome: 'skipped',
      adapter: 'CADAPTER-a',
      reason: "votes through an adapter that is not this tribe's NQG adapter"
    });
  });

  it('skips a vote source that is not an NQG adapter', async () => {
    const chain = fakeChain({ adapterConfig: async () => fail('function config not found in the contract spec') });
    expect(await selectTribe(chain, tribe('a'))).toMatchObject({
      outcome: 'skipped',
      reason: 'votes through an adapter that is not NQG'
    });
  });

  it('skips a tribe with no governor in the index', async () => {
    expect(await selectTribe(fakeChain(), tribe('a', { contracts: { token: TOKEN } }))).toMatchObject({
      outcome: 'skipped',
      reason: 'no governor in the index'
    });
  });
});

describe('runKeeper', () => {
  it('syncs only the NQG tribes and logs one line per tribe', async () => {
    const chain = fakeChain({
      voteSource: async (governor) => ok(governor === 'CGOV-b' ? `${TOKEN}-b` : governor.replace('CGOV-', 'CADAPTER-'))
    });
    const log = vi.fn();
    const run = await runKeeper({
      tribes: [tribe('a'), tribe('b'), tribe('c', { status: 'pending' })],
      chain,
      startBy: Number.POSITIVE_INFINITY,
      log
    });
    expect(chain.synced).toEqual(['CADAPTER-a']);
    expect(run.results.map((r) => [r.tribe, r.outcome])).toEqual([
      ['a', 'synced'],
      ['b', 'skipped'],
      ['c', 'skipped']
    ]);
    expect(run.failed).toBe(0);
    expect(log).toHaveBeenCalledTimes(3);
    expect(log.mock.calls[0]![0]).toBe('[nqg-keeper] a (adapter CADAPTER-a): up-to-date');
  });

  it('carries on past a failing tribe and counts the failure', async () => {
    const chain = fakeChain({
      sync: vi.fn(async ({ adapter }) => {
        if (adapter === 'CADAPTER-a')
          throw new Error('stage failed for SABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW');
        return { status: 'waiting', epoch: 4, activatesAt: 1_800_000_000 } as SyncResult;
      })
    });
    const run = await runKeeper({ tribes: [tribe('a'), tribe('b')], chain, startBy: Infinity, log: quiet });
    expect(run.failed).toBe(1);
    expect(run.results[0]).toMatchObject({ tribe: 'a', outcome: 'failed' });
    expect(run.results[0]!.reason).toContain('<redacted-secret>');
    expect(run.results[0]!.reason).not.toMatch(/\bS[A-Z2-7]{55}\b/);
    expect(run.results[1]).toMatchObject({ tribe: 'b', outcome: 'synced', status: 'waiting', epoch: 4 });
  });

  it('isolates a tribe whose chain read throws', async () => {
    const chain = fakeChain({
      voteSource: vi.fn(async (governor: string) => {
        if (governor === 'CGOV-a') throw new Error('socket hang up');
        return ok(governor.replace('CGOV-', 'CADAPTER-'));
      })
    });
    const run = await runKeeper({ tribes: [tribe('a'), tribe('b')], chain, startBy: Infinity, log: quiet });
    expect(run.results.map((r) => r.outcome)).toEqual(['failed', 'synced']);
  });

  it('starts no tribe after the time budget, without counting a failure', async () => {
    let clock = 0;
    const chain = fakeChain({
      sync: vi.fn(async ({ adapter }) => {
        clock += 100; // each sync takes 100 ms of the run
        chain.synced.push(adapter);
        return { status: 'up-to-date' } as SyncResult;
      })
    });
    const run = await runKeeper({
      tribes: [tribe('a'), tribe('b'), tribe('c')],
      chain,
      startBy: 150,
      now: () => clock,
      log: quiet
    });
    expect(chain.synced).toEqual(['CADAPTER-a', 'CADAPTER-b']);
    expect(run.results.map((r) => r.outcome)).toEqual(['synced', 'synced', 'not-reached']);
    expect(run.failed).toBe(0);
  });

  it('records a sync cut short by the send cut-off as out of time, not failed', async () => {
    const chain = fakeChain({
      sync: async () => {
        throw new KeeperOutOfTime();
      }
    });
    const run = await runKeeper({ tribes: [tribe('a')], chain, startBy: Infinity, log: quiet });
    expect(run.results[0]).toMatchObject({ outcome: 'out-of-time' });
    expect(run.failed).toBe(0);
  });
});
