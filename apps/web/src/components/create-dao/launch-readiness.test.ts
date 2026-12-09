import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DaoNetworkConfig } from '@/lib/dao-config';

import {
  type LaunchReadiness,
  launchReadinessIssues,
  readLaunchReadiness,
  vetoIntentOf,
  vetoSetupOf
} from './launch-readiness';

const mocks = vi.hoisted(() => ({
  pending: vi.fn(),
  supply: vi.fn(),
  admin: vi.fn(),
  live: vi.fn(),
  assurance: vi.fn(),
  claims: vi.fn(),
  auction: vi.fn(),
  marketplace: vi.fn(),
  threshold: vi.fn(),
  voteSource: vi.fn(),
  sourceSupply: vi.fn()
}));
vi.mock('@/lib/nqg', () => ({ readVoteSourceSupply: mocks.sourceSupply }));
vi.mock('@builder-stellar/manager-bindings', () => ({
  Client: class {
    get_pending_dao = mocks.pending;
    get_assurance = mocks.assurance;
    get_dao_by_slug = async () => ({ result: { isOk: () => false, unwrap: () => '' } });
  }
}));
vi.mock('@builder-stellar/token-bindings', () => ({
  Client: class {
    total_supply = mocks.supply;
    admin = mocks.admin;
    is_live = mocks.live;
  }
}));
vi.mock('@builder-stellar/governor-bindings', () => ({
  Client: class {
    proposal_threshold = mocks.threshold;
    vote_source = mocks.voteSource;
  }
}));
vi.mock('@builder-stellar/auction-bindings', () => ({
  Client: class {
    get_config = mocks.auction;
  }
}));
vi.mock('@builder-stellar/marketplace-bindings', () => ({
  Client: class {
    get_config = mocks.marketplace;
  }
}));
vi.mock('@builder-stellar/claim-minter-bindings', () => ({
  Client: class {
    payment_asset = mocks.claims;
  }
}));
vi.mock('@/lib/deployment-config', () => ({
  getDeploymentConfig: () => ({ name: 'testnet', managerAddress: 'manager-A' })
}));
const addresses = {
  token: 'dao-A',
  auction: 'auction-A',
  marketplace: 'market-A',
  governor: 'gov-A',
  treasury: 'treasury-A',
  metadata: 'metadata-A',
  claims: 'claims-A'
};
const ready = (): LaunchReadiness => ({
  pending: {
    addresses,
    launch_admin: 'wallet-A',
    auction_payment_asset: 'xlm',
    marketplace_payment_asset: 'usdc',
    claims_payment_asset: 'xlm',
    slug: 'test-dao'
  },
  supply: 1n,
  proposalThreshold: 1n,
  voteSourceSupply: null,
  voteSource: null,
  voteSourceUnread: false,
  admin: 'wallet-A',
  live: false,
  paymentAssetsMatch: true,
  assurance: null,
  slugTaken: false
});
const config = { name: 'testnet', rpcUrl: 'https://rpc.test', passphrase: 'test' } as DaoNetworkConfig;
beforeEach(() => {
  mocks.pending.mockResolvedValue({ result: ready().pending });
  mocks.supply.mockResolvedValue({ result: 1n });
  mocks.admin.mockResolvedValue({ result: 'wallet-A' });
  mocks.live.mockResolvedValue({ result: false });
  mocks.assurance.mockResolvedValue({ result: null });
  mocks.claims.mockResolvedValue({ result: 'xlm' });
  mocks.auction.mockResolvedValue({ result: { payment_token: 'xlm' } });
  mocks.marketplace.mockResolvedValue({ result: { payment_asset: 'usdc' } });
  mocks.threshold.mockResolvedValue({ result: 2n });
  mocks.voteSource.mockResolvedValue({ result: 'dao-A' });
  mocks.sourceSupply.mockResolvedValue(5n);
});
describe('live launch readiness', () => {
  it('does not require indexed auctionEnabled (null in Setup); an assurance drive launches by itself', async () => {
    const result = await readLaunchReadiness('dao-A', { ...config, auctionEnabled: null });
    expect(launchReadinessIssues(result, 'wallet-A')).toEqual([]);
    const drive = {
      claim_minter: 'claims-A',
      deadline: 1n,
      list_id: 0,
      launch_config: { launch_auction: false, launch_marketplace: true }
    };
    expect(launchReadinessIssues({ ...result, assurance: drive }, 'wallet-A')).toEqual([
      'This tribe is in a launch drive. Once enough people have claimed, anyone can launch it from the claims page.'
    ]);
    expect(mocks.supply).toHaveBeenCalled();
  });
  it('checks only the modules the DAO has', async () => {
    mocks.pending.mockResolvedValue({
      result: { ...ready().pending, addresses: { ...addresses, auction: null, marketplace: null, claims: null } }
    });
    mocks.auction.mockClear().mockResolvedValue({ result: { payment_token: 'changed' } });
    expect((await readLaunchReadiness('dao-A', config)).paymentAssetsMatch).toBe(true);
    expect(mocks.auction).not.toHaveBeenCalled();
  });
  it('requires nonzero actual supply, even with auction launch selected', () => {
    expect(launchReadinessIssues({ ...ready(), supply: 0n }, 'wallet-A')).toContain(
      'Mint at least one founder token to a member (not the treasury) before launch.'
    );
  });
  it('reads the voting supply (total_supply leaves out treasury and module holdings) and the proposal threshold', async () => {
    mocks.supply.mockResolvedValue({ result: 1n });
    const result = await readLaunchReadiness('dao-A', config);
    expect(result).toMatchObject({ supply: 1n, proposalThreshold: 2n });
    // Below the threshold is a warning for the plan, never a launch blocker.
    expect(launchReadinessIssues(result, 'wallet-A')).toEqual([]);
  });
  it('drops the threshold when the tribe votes through another source, or it cannot be read', async () => {
    mocks.voteSource.mockResolvedValueOnce({ result: 'adapter-A' });
    expect((await readLaunchReadiness('dao-A', config)).proposalThreshold).toBeNull();
    mocks.threshold.mockRejectedValueOnce(new Error('RPC unavailable'));
    expect((await readLaunchReadiness('dao-A', config)).proposalThreshold).toBeNull();
    // Governor 0.4.0 has no vote_source: it votes with the token.
    mocks.voteSource.mockRejectedValueOnce(
      new Error('HostError: Error(WasmVm, MissingValue) trying to invoke non-existent contract function')
    );
    expect((await readLaunchReadiness('dao-A', config)).proposalThreshold).toBe(2n);
  });
  it('keeps launch blocked when the vote source cannot be read, rather than treating the tribe as token-weighted', async () => {
    mocks.voteSource.mockRejectedValueOnce(new Error('RPC unavailable'));
    const result = await readLaunchReadiness('dao-A', config);
    expect(result.voteSourceUnread).toBe(true);
    expect(result.proposalThreshold).toBeNull();
  });
  it('blocks launch while a separate vote source, such as NQG before its first round, has no voting power', async () => {
    mocks.voteSource.mockResolvedValue({ result: 'adapter-A' });
    mocks.sourceSupply.mockResolvedValueOnce(0n);
    const empty = await readLaunchReadiness('dao-A', config);
    expect(mocks.sourceSupply).toHaveBeenCalledWith(expect.anything(), 'adapter-A');
    expect(empty.voteSourceSupply).toBe(0n);
    expect(empty.voteSource).toBe('adapter-A');
    expect(launchReadinessIssues(empty, 'wallet-A')).toEqual([
      'No one has voting power from the vote source yet. For NQG, mint founder tokens, then bring in its scores and wait for them to count.'
    ]);
    const synced = await readLaunchReadiness('dao-A', config);
    expect(synced.voteSourceSupply).toBe(5n);
    expect(launchReadinessIssues(synced, 'wallet-A')).toEqual([]);
    expect(synced.voteSourceUnread).toBe(false);
    // An unreadable source is marked, so the checklist keeps launch blocked until it can be read.
    mocks.sourceSupply.mockRejectedValueOnce(new Error('RPC unavailable'));
    const unread = await readLaunchReadiness('dao-A', config);
    expect([unread.voteSourceSupply, unread.voteSourceUnread]).toEqual([null, true]);
  });
  it('requires every module’s payment asset to match, even one not launched', async () => {
    mocks.marketplace.mockResolvedValue({ result: { payment_asset: 'changed' } });
    expect((await readLaunchReadiness('dao-A', config)).paymentAssetsMatch).toBe(false);
    mocks.marketplace.mockResolvedValue({ result: { payment_asset: 'usdc' } });
    mocks.claims.mockResolvedValue({ result: 'changed' });
    expect((await readLaunchReadiness('dao-A', config)).paymentAssetsMatch).toBe(false);
  });
  it('fails closed if any live read fails', async () => {
    mocks.supply.mockRejectedValueOnce(new Error('RPC unavailable'));
    await expect(readLaunchReadiness('dao-A', config)).rejects.toThrow('RPC unavailable');
  });
  it('rejects cross-network and cross-DAO Manager state', async () => {
    await expect(readLaunchReadiness('dao-A', { ...config, name: 'public' })).rejects.toThrow('network');
    mocks.pending.mockResolvedValueOnce({
      result: { ...ready().pending, addresses: { ...addresses, token: 'dao-B' } }
    });
    await expect(readLaunchReadiness('dao-A', config)).rejects.toThrow('identity');
  });
  it('rejects a lost admin and never calls an already-live DAO ready', () => {
    expect(launchReadinessIssues({ ...ready(), admin: 'other-wallet', pending: null }, 'wallet-A')).toHaveLength(2);
    expect(launchReadinessIssues({ ...ready(), live: true }, 'wallet-A')).toEqual([
      'This tribe is already live. Refresh the overview.'
    ]);
  });
});

describe('slug claimed by another DAO', () => {
  it('blocks launch with a rename hint', () => {
    const issues = launchReadinessIssues({ ...ready(), slugTaken: true }, 'wallet-A');
    expect(issues.join(' ')).toMatch(/launched first with \/dao\/test-dao/);
  });
});

describe('the veto on the launch checklist', () => {
  const VETOER = 'GVETOER0000000000000000000000000000000000000000000000000';
  const ADMIN = 'GADMIN00000000000000000000000000000000000000000000000000';
  const none = { vetoer: null, until: null, pending: null };

  it('treats no vetoer as complete, and says members can still veto by vote', () => {
    expect(vetoSetupOf(none, null, ADMIN, 0)).toMatchObject({ status: 'done', next: null });
    expect(vetoSetupOf(none, null, ADMIN, 0).detail).toMatch(
      /^No vetoer\. Members can veto a proposal by vote\. With the fast track on, that vote needs the fast-track threshold\./
    );
    expect(vetoSetupOf(null, null, ADMIN, 0)).toMatchObject({ status: 'done' });
    expect(vetoSetupOf(undefined, null, ADMIN, 0)).toMatchObject({ status: 'loading' });
  });

  it('offers to name the vetoer chosen at creation', () => {
    // Thirty days before the chosen end date: in the future and within a year.
    const step = vetoSetupOf(
      none,
      { vetoer: VETOER, until: 2_000_000_000 },
      ADMIN,
      (2_000_000_000 - 30 * 86_400) * 1000
    );
    expect(step).toMatchObject({ status: 'todo', next: 'name' });
    expect(step.detail).toContain('GVET…0000');
  });

  it('does not offer to name a vetoer whose chosen end date has passed', () => {
    const step = vetoSetupOf(none, { vetoer: VETOER, until: 2_000 }, ADMIN, 2_000_000);
    expect(step).toMatchObject({ status: 'todo', kind: 'none', next: null });
    expect(step.detail).toContain('can’t be used now');
    // Saved with no end date, or more than a year away: the Governor would refuse both (7523).
    expect(vetoSetupOf(none, { vetoer: VETOER, until: null }, ADMIN, 2_000_000)).toMatchObject({ next: null });
    expect(vetoSetupOf(none, { vetoer: VETOER, until: 2_000 + 400 * 86_400 }, ADMIN, 2_000_000)).toMatchObject({
      next: null
    });
  });

  it('shows a lapsed nomination, a successor beside an active vetoer, and a failed read', () => {
    const lapsed = vetoSetupOf({ ...none, pending: { vetoer: VETOER, until: 1_000 } }, null, VETOER, 2_000_000);
    expect(lapsed).toMatchObject({ kind: 'none', next: null });
    expect(lapsed.detail).toContain('lapsed');
    const both = vetoSetupOf(
      { vetoer: ADMIN, until: 9_000_000, pending: { vetoer: VETOER, until: 9_000_000 } },
      null,
      VETOER,
      2_000_000
    );
    expect(both).toMatchObject({ status: 'todo', kind: 'active', next: 'accept' });
    expect(both.detail).toContain('must accept before launch');
    expect(vetoSetupOf(undefined, null, ADMIN, 0, true)).toMatchObject({ status: 'todo', next: null });
  });

  it('shows a named vetoer as waiting, and only the vetoer can accept', () => {
    const chain = { ...none, pending: { vetoer: VETOER, until: null } };
    expect(vetoSetupOf(chain, null, ADMIN, 0)).toMatchObject({ status: 'todo', next: null });
    expect(vetoSetupOf(chain, null, VETOER, 0)).toMatchObject({ status: 'todo', next: 'accept' });
    expect(vetoSetupOf(chain, null, ADMIN, 0).detail).toMatch(/Waiting for .* to accept/);
  });

  it('shows an accepted vetoer, and no vetoer once its end date passes', () => {
    const chain = { vetoer: VETOER, until: 2_000, pending: null };
    expect(vetoSetupOf(chain, null, ADMIN, 1_000_000).detail).toMatch(/^Vetoer:/);
    expect(vetoSetupOf(chain, null, ADMIN, 2_000_000).detail).toMatch(/^No vetoer:.*veto a proposal by vote/);
  });

  it('never blocks launch', () => {
    // The veto is not part of the readiness launch is checked against: a ready tribe has no issues
    // whatever its vetoer.
    expect(Object.keys(ready())).not.toContain('veto');
    expect(launchReadinessIssues(ready(), 'wallet-A')).toEqual([]);
  });

  it('reads the choice from the creation record only when the veto was turned on', () => {
    const record = (governance: object) => ({
      deployment: { addresses: { token: 'CTOKEN' }, configuration: { governance } }
    });
    expect(vetoIntentOf([record({ vetoerEnabled: false, vetoer: VETOER })], 'CTOKEN')).toBeNull();
    expect(vetoIntentOf([record({ vetoerEnabled: true, vetoer: VETOER, vetoerUntil: 5 })], 'CTOKEN')).toEqual({
      vetoer: VETOER,
      until: 5
    });
    expect(vetoIntentOf([record({ vetoerEnabled: true, vetoer: VETOER })], 'COTHER')).toBeNull();
  });
});

describe('the veto row beside an active vetoer', () => {
  const VETOER = 'GVETOER0000000000000000000000000000000000000000000000000';
  const OTHER = 'GOTHER00000000000000000000000000000000000000000000000000';

  it('mentions a nomination that lapsed before it accepted', () => {
    const step = vetoSetupOf(
      { vetoer: VETOER, until: 9_000_000, pending: { vetoer: OTHER, until: 1_000 } },
      null,
      VETOER,
      2_000_000_000
    );
    expect(step).toMatchObject({ kind: 'active', status: 'done' });
    expect(step.detail).toContain('The nomination of GOTH…0000 lapsed before it accepted.');
  });

  it('says where a named vetoer accepts', () => {
    const step = vetoSetupOf({ vetoer: null, until: null, pending: { vetoer: OTHER, until: null } }, null, VETOER, 0);
    expect(step.detail).toContain('Manage → Voting rules');
  });
});
