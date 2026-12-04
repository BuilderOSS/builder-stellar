import { beforeEach, describe, expect, it, vi } from 'vitest';

const chain = vi.hoisted(() => ({
  methods: {} as Record<string, (args?: Record<string, unknown>) => Promise<{ result: unknown }>>
}));
vi.mock('@stellar/stellar-sdk', () => ({ contract: { Client: { from: async () => chain.methods } } }));
vi.mock('@builder-stellar/manager-bindings', () => ({ Client: class {} }));

const {
  membershipChange,
  nqgDriveTooShort,
  nqgEpochLines,
  nqgWaitPhrase,
  readNqgAdapter,
  readNqgEpochs,
  readNqgSource,
  readVoteSourceSupply
} = await import('./nqg');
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

// The Manager refuses a launch drive for an NQG tribe with no active scores unless it ends after the
// adapter's activation delay (`NqgDriveTooShort`, 7154).
describe('the launch drive length for an NQG tribe', () => {
  const format = (seconds: number) => `${seconds / 3_600} hours`;
  const now = 1_000;

  it('refuses a drive that ends no later than the wait plus a day', () => {
    for (const deadline of [now + 3_600, now + 86_400, now + 172_800]) {
      expect(nqgDriveTooShort(deadline, now, 86_400, format)).toContain('count only 24 hours after they are copied');
    }
  });

  it('accepts a drive one second longer than the wait plus a day', () => {
    expect(nqgDriveTooShort(now + 172_801, now, 86_400, format)).toBeNull();
  });

  it('does not apply without NQG or once scores are active', () => {
    expect(nqgDriveTooShort(now + 1, now, null, format)).toBeNull();
  });
});

describe('the age of the NQG round that counts', () => {
  /** An adapter whose epochs are `epochs`, with `active` and `pending` ids. */
  const adapter = (active: number | undefined, pending: number | undefined, epochs: Record<number, unknown>) => ({
    active_epoch: answer(active),
    pending_epoch: answer(pending),
    epoch: async (args?: Record<string, unknown>) => ({ result: epochs[Number(args?.id)] }),
    config: answer({ source: 'CNQG', activation_delay: 7_200n })
  });

  it('reads the active round and a staged copy with its recorded activation time', async () => {
    chain.methods = adapter(2, 3, {
      2: { nqg_round: 7, state: ['Active'], staged_at: 1_000n, activates_at: 2_000n },
      3: { nqg_round: 8, state: ['Staged'], staged_at: 5_000n, activates_at: 9_000n }
    });
    expect(await readNqgEpochs(options, 'CA')).toEqual({
      active: { id: 2, round: 7, copiedAt: 1_000 },
      pending: { id: 3, round: 8, activatesAt: 9_000 }
    });
  });

  it('works out an older adapter’s activation time from the delay, and leaves a copy still open without one', async () => {
    chain.methods = adapter(undefined, 1, { 1: { nqg_round: 4, state: { tag: 'Staged' }, staged_at: 5_000n } });
    expect(await readNqgEpochs(options, 'CA')).toEqual({
      active: null,
      pending: { id: 1, round: 4, activatesAt: 12_200 }
    });
    chain.methods = adapter(undefined, 1, { 1: { nqg_round: 4, state: ['Open'], staged_at: 0n, activates_at: 0n } });
    expect((await readNqgEpochs(options, 'CA'))?.pending).toEqual({ id: 1, round: 4, activatesAt: null });
  });

  it('is null for another vote source', async () => {
    chain.methods = { get_total_supply: answer(9n) };
    expect(await readNqgEpochs(options, 'CA')).toBeNull();
  });

  const days = (seconds: number) => `${Math.floor(seconds / 86_400)} days`;
  const date = (seconds: number) => `day ${seconds}`;
  const now = 10 * 86_400;

  it('says which round counts and how long ago it was copied in', () => {
    const active = { id: 2, round: 7, copiedAt: now - 3 * 86_400 };
    expect(nqgEpochLines({ active, pending: null }, now, days, date)).toEqual([
      'Voting power comes from NQG round 7, copied in 3 days ago.'
    ]);
    expect(nqgEpochLines({ active: { ...active, copiedAt: now - 20 }, pending: null }, now, days, date)[0]).toContain(
      'copied in less than a minute ago'
    );
  });

  it('says when no round counts yet', () => {
    expect(nqgEpochLines({ active: null, pending: null }, now, days, date)).toEqual([
      'No NQG scores count yet, so no member has voting power.'
    ]);
  });

  it('says when a copy in progress can count', () => {
    const active = { id: 2, round: 7, copiedAt: now - 86_400 };
    const copying = { id: 3, round: 8, activatesAt: null };
    expect(nqgEpochLines({ active, pending: copying }, now, days, date)[1]).toBe(
      'A copy of NQG round 8 is in progress.'
    );
    expect(nqgEpochLines({ active, pending: { ...copying, activatesAt: now + 60 } }, now, days, date)[1]).toBe(
      `A copy of NQG round 8 is complete. It can count from day ${now + 60}, once someone finishes bringing it in.`
    );
    expect(nqgEpochLines({ active, pending: { ...copying, activatesAt: now } }, now, days, date)[1]).toBe(
      'A copy of NQG round 8 is complete and its wait has passed. It counts once someone finishes bringing it in.'
    );
    expect(nqgEpochLines({ active, pending: { ...copying, round: 7 } }, now, days, date)[1]).toBe(
      'A copy of NQG round 7 again is in progress.'
    );
  });
});

describe('proposals that change who holds a membership', () => {
  const config = { tokenContractId: 'CTOKEN', claimsContractId: 'CCLAIMS', marketplaceContractId: 'CMARKET' };

  it('finds mints, transfers, recalls and market purchases', () => {
    for (const fn of ['mint', 'batch_mint', 'transfer', 'transfer_from', 'dao_transfer'])
      expect(membershipChange(['CTOKEN'], [fn], config)).toBe('now');
    expect(membershipChange(['CMARKET'], ['buy'], config)).toBe('now');
  });

  it('finds claim lists and sale pools, which let people join later', () => {
    expect(membershipChange(['CTOKEN', 'CCLAIMS'], ['increase_mint_allowance', 'open_list'], config)).toBe('later');
    expect(membershipChange(['CMARKET'], ['open_pool'], config)).toBe('later');
    expect(membershipChange(['CCLAIMS', 'CTOKEN'], ['open_list', 'mint'], config)).toBe('now');
  });

  it('ignores other calls, and the same names on other contracts', () => {
    expect(membershipChange(['CTOKEN'], ['set_metadata'], config)).toBeNull();
    expect(membershipChange(['CELSEWHERE'], ['mint'], config)).toBeNull();
    expect(membershipChange([], [], config)).toBeNull();
  });
});
