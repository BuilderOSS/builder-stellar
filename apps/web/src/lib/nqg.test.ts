import { beforeEach, describe, expect, it, vi } from 'vitest';

const chain = vi.hoisted(() => ({ methods: {} as Record<string, () => Promise<{ result: unknown }>> }));
vi.mock('@stellar/stellar-sdk', () => ({ contract: { Client: { from: async () => chain.methods } } }));
vi.mock('@builder-stellar/manager-bindings', () => ({ Client: class {} }));

const { nqgWaitPhrase, readNqgAdapter, readNqgSource, readVoteSourceSupply } = await import('./nqg');
const options = { rpcUrl: 'https://rpc.test', networkPassphrase: 'test', allowHttp: false };
const answer = (result: unknown) => async () => ({ result });

beforeEach(() => {
  chain.methods = {};
});

describe('NQG reads', () => {
  it('reads an NQG contract’s round and counts its scores', async () => {
    chain.methods = {
      get_current_round: answer(4),
      get_voting_powers: answer({
        unwrap: () =>
          new Map([
            ['GA', 1n],
            ['GB', 2n]
          ])
      })
    };
    expect(await readNqgSource(options, 'C1')).toEqual({ round: 4, scored: 2 });
  });

  it('reports unpublished scores as null, and refuses a contract that isn’t NQG', async () => {
    chain.methods = {
      get_current_round: answer(5),
      get_voting_powers: answer({
        unwrap: () => {
          throw new Error('Error(Contract, #3)');
        }
      })
    };
    expect(await readNqgSource(options, 'C1')).toEqual({ round: 5, scored: null });
    chain.methods = { total_supply: answer(1n) };
    await expect(readNqgSource(options, 'C1')).rejects.toThrow('not an NQG governance contract');
  });

  it('reads an NQG adapter’s settings, and null for another vote source', async () => {
    chain.methods = {
      config: answer({ source: 'CNQG', activation_delay: 3600n }),
      active_epoch: answer(undefined)
    };
    expect(await readNqgAdapter(options, 'CA')).toEqual({ source: 'CNQG', activationDelay: 3600, activeEpoch: null });
    chain.methods.active_epoch = answer(2);
    expect((await readNqgAdapter(options, 'CA'))?.activeEpoch).toBe(2);
    chain.methods = { get_total_supply: answer(9n) };
    expect(await readNqgAdapter(options, 'CA')).toBeNull();
    expect(await readVoteSourceSupply(options, 'CA')).toBe(9n);
  });

  it('words the wait before a round counts', () => {
    const format = (seconds: number) => `${seconds / 3600} hours`;
    expect(nqgWaitPhrase(7200, format)).toBe('2 hours after it is copied');
    expect(nqgWaitPhrase(0, format)).toBe('as soon as it is copied');
  });
});
