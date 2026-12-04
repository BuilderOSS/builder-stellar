import { Client as ManagerClient } from '@builder-stellar/manager-bindings';
import { Networks, StrKey } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { getProposalActionResourceKey, isHighRiskProposalAction } from '@/lib/proposal-action-identity';
import { ACTION_SOURCES } from '@/lib/proposal-actions/action-request';
import { getActionHandler } from '@/lib/proposal-actions/registry';
import { buildProposalCallVectors, encodeProposalCallArgs, getProposalActionSummary } from '@/lib/proposal-call';
import { encodeSupportedCall } from '@/lib/proposal-supported-calls';

import {
  attachAvailability,
  holdsWithoutVotes,
  kindFromSpecTag,
  type ModuleKind,
  specArg,
  specValue,
  UNLIMITED_ALLOWANCE,
  validateModuleConfig
} from './kinds';
import { actionCount, buildAttachPlan, buildDetachPlan, type PlanStep, sweepsFor } from './plans';
import { type ModuleFacts, moduleReadiness, planEmptiesModule } from './readiness';
import { planActions } from './requests';

const contract = (byte: number) => StrKey.encodeContract(new Uint8Array(32).fill(byte));
const ASSET = contract(9);
const PREDICTED = contract(10);
const config = {
  name: 'testnet',
  slug: 'lantern-club',
  rpcUrl: 'https://rpc.test',
  passphrase: Networks.TESTNET,
  tokenContractId: contract(1),
  governorContractId: contract(2),
  treasuryContractId: contract(3),
  adminAddress: contract(3),
  auctionContractId: '',
  marketplaceContractId: '',
  metadataContractId: contract(6),
  claimsContractId: contract(7)
} as DaoNetworkConfig;
const manager = getDeploymentConfig().managerAddress;
const market = { paymentAsset: ASSET, feeBps: '250' };
const auction = { paymentAsset: ASSET, reservePrice: '10000000', duration: '86400', timeBuffer: '300' };
const claims = { paymentAsset: ASSET };

/** Run a plan the way the composer and the proposal page do: handlers, then call vectors, then encoding. */
function run(steps: PlanStep[], pending?: Record<string, ModuleKind>, tribe: DaoNetworkConfig = config) {
  const form = { config: tribe, session: { address: null, kit: null } };
  const actions = steps.map((step) => {
    const handler = getActionHandler(step.type);
    const check = handler.validate(step.values, form as never);
    if (!check.valid) throw new Error(`${step.type}: ${check.message}`);
    return handler.serialize(step.values, form as never);
  });
  const vectors = buildProposalCallVectors(actions, tribe.tokenContractId, tribe.treasuryContractId, tribe);
  const encoded = encodeProposalCallArgs(vectors.targets, vectors.functions, vectors.args, {
    ...tribe,
    ...(pending ? { pendingModules: pending } : {})
  });
  return { actions, vectors, encoded };
}

describe('module configs', () => {
  it('holds the contract bounds', () => {
    expect(validateModuleConfig('marketplace', market)).toBeNull();
    expect(validateModuleConfig('marketplace', { ...market, feeBps: '2501' })).toMatch(/at most 25%/);
    expect(validateModuleConfig('auction', auction)).toBeNull();
    expect(validateModuleConfig('auction', { ...auction, duration: '299' })).toMatch(/between 5 minutes and 30 days/);
    expect(validateModuleConfig('auction', { ...auction, timeBuffer: '0' })).toMatch(/late-bid extension/);
    expect(validateModuleConfig('auction', { ...auction, reservePrice: '10' })).toMatch(/too low/);
    expect(validateModuleConfig('claims', { paymentAsset: 'not an asset' })).toMatch(/asset/);
  });

  it('names the union the way the contract does, and follows its non-voting rule', () => {
    expect(kindFromSpecTag('Marketplace')).toBe('marketplace');
    expect(kindFromSpecTag('Circle')).toBeNull();
    expect(holdsWithoutVotes('auction')).toBe(true);
    expect(holdsWithoutVotes('marketplace')).toBe(true);
    expect(holdsWithoutVotes('claims')).toBe(false);
    expect(specArg('marketplace', market)).toEqual(['Marketplace', { payment_asset: ASSET, secondary_fee_bps: 250 }]);
    expect(specValue('claims', claims)).toEqual({ tag: 'Claims', values: [{ payment_asset: ASSET }] });
  });
});

describe('what the Add sheet can offer', () => {
  it('turns a kind off with its reason, and everything off at the registry limit', () => {
    const present = new Set<ModuleKind>(['claims']);
    expect(attachAvailability('auction', present, 3)).toBeNull();
    expect(attachAvailability('claims', present, 3)).toBe('This tribe already has one. Remove it first to replace it.');
    expect(attachAvailability('auction', present, 16)).toMatch(/most modules it can hold/);
  });
});

describe('attach plans', () => {
  it('lists the steps of each kind in the order the contracts need', () => {
    const types = (kind: ModuleKind, cfg: never, open: boolean) =>
      buildAttachPlan({ kind, config: cfg, moduleNumber: 0, predicted: PREDICTED, open }).map((s) => s.type);
    expect(types('marketplace', market as never, true)).toEqual(['create-module', 'register-module', 'open-module']);
    expect(types('marketplace', market as never, false)).toEqual(['create-module', 'register-module']);
    expect(types('auction', auction as never, true)).toEqual([
      'create-module',
      'register-module',
      'change-mint-allowance',
      'open-module'
    ]);
    // An auction still gets its allowance when it is left closed, so a later vote only has to open it.
    expect(types('auction', auction as never, false)).toEqual([
      'create-module',
      'register-module',
      'change-mint-allowance'
    ]);
    // A claims module never opens by itself: lists open from Manage → Claims.
    expect(types('claims', claims as never, true)).toEqual(['create-module', 'register-module']);
  });

  it('shows the address first and counts actions in words', () => {
    const steps = buildAttachPlan({
      kind: 'marketplace',
      config: market,
      moduleNumber: 3,
      predicted: PREDICTED,
      open: true
    });
    expect(steps[0]).toMatchObject({ detail: 'Its address will be', address: PREDICTED });
    expect(steps[0]!.values).toMatchObject({ moduleNumber: '3', address: PREDICTED });
    expect(actionCount(steps)).toBe('3 actions');
    expect(actionCount(steps.slice(0, 1))).toBe('1 action');
  });

  it('registers claims with votes counted and the auction and market without', () => {
    const register = (kind: ModuleKind, cfg: never) =>
      buildAttachPlan({ kind, config: cfg, moduleNumber: 0, predicted: PREDICTED, open: false }).find(
        (s) => s.type === 'register-module'
      )!.values.nonVoting;
    expect(register('claims', claims as never)).toBe(false);
    expect(register('marketplace', market as never)).toBe(true);
    expect(register('auction', auction as never)).toBe(true);
  });

  it('gives the auction an allowance that never runs out', () => {
    const step = buildAttachPlan({
      kind: 'auction',
      config: auction,
      moduleNumber: 0,
      predicted: PREDICTED,
      open: true
    }).find((s) => s.type === 'change-mint-allowance')!;
    expect(step.values).toEqual({ module: PREDICTED, amount: String(UNLIMITED_ALLOWANCE), direction: 'increase' });
  });
});

describe('detach plans', () => {
  it('closes and sweeps only the pools that need it, then removes the module', () => {
    const steps = buildDetachPlan({
      kind: 'marketplace',
      address: PREDICTED,
      pools: [
        { id: '0', open: true, inStock: 3 },
        { id: '1', open: false, inStock: 2 },
        { id: '2', open: false, inStock: 0 }
      ]
    });
    expect(steps.map((s) => `${s.type}${s.values.poolId ? `:${s.values.poolId}` : ''}`)).toEqual([
      'close-pool:0',
      'sweep-pool:0',
      'sweep-pool:1',
      'unregister-module'
    ]);
  });

  it('sweeps as often as the largest stock needs, since one sweep returns at most 25', () => {
    expect(sweepsFor({ id: '0', open: false, inStock: 0 })).toBe(1);
    expect(sweepsFor({ id: '0', open: false, inStock: 25 })).toBe(1);
    expect(sweepsFor({ id: '0', open: false, inStock: 26 })).toBe(2);
    // An open pool can be restocked before the proposal runs.
    expect(sweepsFor({ id: '0', open: true, inStock: 10, maxStock: 100 })).toBe(4);
    const steps = buildDetachPlan({
      kind: 'marketplace',
      address: PREDICTED,
      pools: [{ id: '3', open: false, inStock: 42 }]
    });
    expect(steps.map((s) => s.type)).toEqual(['sweep-pool', 'sweep-pool', 'unregister-module']);
    expect(steps[1]!.title).toBe('Sweep pool 3 (2 of 2)');
  });

  it('closes a pool past its closing time before sweeping it', () => {
    const steps = buildDetachPlan({
      kind: 'marketplace',
      address: PREDICTED,
      pools: [{ id: '4', open: false, closed: false, inStock: 1 }]
    });
    expect(steps.map((s) => s.type)).toEqual(['close-pool', 'sweep-pool', 'unregister-module']);
  });

  it('pauses the market, returns each listing, sweeps every pool, then recovers strays', () => {
    const steps = buildDetachPlan({
      kind: 'marketplace',
      address: PREDICTED,
      pools: [
        { id: '0', open: true, inStock: 1 },
        { id: '1', open: false, inStock: 0 }
      ],
      listings: [4, 9],
      strays: [2]
    });
    expect(steps.map((s) => `${s.type}${s.values.poolId ?? s.values.tokenId ?? ''}`)).toEqual([
      'pause-marketplace',
      'return-listing4',
      'return-listing9',
      'close-pool0',
      'sweep-pool0',
      // recover_token refuses while any pool is not swept, so even an empty closed one is swept.
      'sweep-pool1',
      'recover-token2',
      'unregister-module'
    ]);
    expect(steps[1]).toMatchObject({
      values: { address: PREDICTED, tokenId: '4' },
      title: 'Return membership #4 to its seller'
    });
    expect(steps[6]).toMatchObject({
      values: { kind: 'marketplace', address: PREDICTED, tokenId: '2' },
      title: 'Send membership #2 to the treasury'
    });
  });

  it('adds no pause to a market with only pools to clean up', () => {
    const steps = buildDetachPlan({
      kind: 'marketplace',
      address: PREDICTED,
      pools: [{ id: '1', open: false, inStock: 0 }]
    });
    expect(steps.map((s) => s.type)).toEqual(['unregister-module']);
  });

  it('pauses auctions once before cancelling and recovering, and not when they are paused already', () => {
    expect(
      buildDetachPlan({ kind: 'auction', address: PREDICTED, cancelAuction: true, strays: [3, 5] }).map(
        (s) => `${s.type}${s.values.tokenId ?? ''}`
      )
    ).toEqual(['pause-auction', 'cancel-auction', 'recover-token3', 'recover-token5', 'unregister-module']);
    expect(
      buildDetachPlan({ kind: 'auction', address: PREDICTED, strays: [3], paused: true }).map((s) => s.type)
    ).toEqual(['recover-token', 'unregister-module']);
    expect(
      buildDetachPlan({ kind: 'auction', address: PREDICTED, cancelAuction: true, paused: true }).map((s) => s.type)
    ).toEqual(['cancel-auction', 'unregister-module']);
    // A claims module holds no tokens to recover.
    expect(buildDetachPlan({ kind: 'claims', address: PREDICTED, strays: [3] }).map((s) => s.type)).toEqual([
      'unregister-module'
    ]);
  });

  it('pauses before cancelling a running auction, and only when asked', () => {
    expect(buildDetachPlan({ kind: 'auction', address: PREDICTED, cancelAuction: true }).map((s) => s.type)).toEqual([
      'pause-auction',
      'cancel-auction',
      'unregister-module'
    ]);
    expect(buildDetachPlan({ kind: 'auction', address: PREDICTED }).map((s) => s.type)).toEqual(['unregister-module']);
    expect(buildDetachPlan({ kind: 'claims', address: PREDICTED, cancelAuction: true }).map((s) => s.type)).toEqual([
      'unregister-module'
    ]);
  });
});

describe('removal checklist', () => {
  const base: ModuleFacts = {
    kind: 'claims',
    allowance: 2,
    balance: 0,
    votes: 0n,
    transferAgent: false,
    pools: [],
    listedTokens: [],
    strayTokens: [],
    paused: false,
    auctionRunning: false,
    openLists: 0
  };

  it('is two green rows when nothing is in the way', () => {
    const rows = moduleReadiness(base);
    expect(rows.map((r) => [r.id, r.tone])).toEqual([
      ['allowance', 'ok'],
      ['agent', 'ok']
    ]);
  });

  it('warns about what a market leaves behind, and offers the pool clean-up', () => {
    const rows = moduleReadiness({
      ...base,
      kind: 'marketplace',
      pools: [{ id: '0', open: true, inStock: 3 }],
      listedTokens: [4, 9],
      transferAgent: true
    });
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId.holds).toMatchObject({ tone: 'warn', cleanup: 'pools' });
    expect(byId.holds!.title).toBe('Holds 3 memberships in 1 pool');
    expect(byId.listings!.title).toBe('2 resale listings are open');
    // A market must be empty to be removed (the Token's ModuleHoldsTokens).
    expect(byId.holds!.detail).toMatch(/removal fails/);
    expect(byId.listings!.detail).toMatch(/removal fails/);
    expect(byId.listings!.cleanup).toBe('listings');
    // The sheet sees only what the market holds now, so an open market says a new listing can still fail it.
    expect(byId.unpaused!.detail).toMatch(/earlier proposal/);
    expect(byId.agent!.title).toBe('Can move memberships');
  });

  it('offers to cancel a running auction, and says what open claim lists mean', () => {
    expect(
      moduleReadiness({ ...base, kind: 'auction', auctionRunning: true }).find((r) => r.id === 'auction')
    ).toMatchObject({
      tone: 'warn',
      cleanup: 'auction'
    });
    const lists = moduleReadiness({ ...base, openLists: 1 }).find((r) => r.id === 'lists')!;
    expect(lists.title).toBe('1 claim list is open');
    expect(lists.cleanup).toBeUndefined();
  });

  it('knows when the chosen clean-up empties a module without votes', () => {
    const all = { pools: true, auction: true, listings: true, strays: true };
    const auction = { ...base, kind: 'auction' as const, auctionRunning: true, balance: 1 };
    expect(planEmptiesModule(auction, all)).toBe(true);
    expect(planEmptiesModule(auction, { ...all, auction: false })).toBe(false);
    // A second token the reads did not account for keeps the auction from emptying.
    expect(planEmptiesModule({ ...auction, balance: 2 }, all)).toBe(false);
    const market = {
      ...base,
      kind: 'marketplace' as const,
      balance: 3,
      pools: [{ id: '0', open: true, inStock: 3 }]
    };
    expect(planEmptiesModule(market, all)).toBe(true);
    expect(planEmptiesModule(market, { ...all, pools: false })).toBe(false);
    // An open listing the reads did not find keeps the market from emptying.
    expect(planEmptiesModule({ ...market, balance: 4 }, all)).toBe(false);
    expect(planEmptiesModule({ ...market, listedTokens: null }, all)).toBe(false);
    // Empty already, or a voting module: nothing to wait for.
    expect(planEmptiesModule({ ...market, balance: 0, pools: [] }, all)).toBe(true);
    expect(planEmptiesModule({ ...base, balance: 5 }, all)).toBe(true);
  });

  it('counts returned listings and recovered tokens toward emptying a market', () => {
    const all = { pools: true, auction: true, listings: true, strays: true };
    const market: ModuleFacts = {
      ...base,
      kind: 'marketplace',
      balance: 6,
      pools: [{ id: '0', open: false, inStock: 2 }],
      listedTokens: [4, 9],
      strayTokens: [1, 2]
    };
    expect(planEmptiesModule(market, all)).toBe(true);
    expect(planEmptiesModule(market, { ...all, listings: false })).toBe(false);
    expect(planEmptiesModule(market, { ...all, strays: false })).toBe(false);
    // `recover_token` refuses while a pool is not swept (PoolOpen), even an empty one.
    const emptyPool = { ...market, balance: 4, pools: [{ id: '0', open: false, closed: false, inStock: 0 }] };
    expect(planEmptiesModule(emptyPool, all)).toBe(true);
    expect(planEmptiesModule(emptyPool, { ...all, pools: false })).toBe(false);
    expect(planEmptiesModule({ ...market, pools: [], balance: 4 }, { ...all, pools: false })).toBe(true);
    // Listings that could not be read leave the answer unknown, so false.
    expect(planEmptiesModule({ ...market, listedTokens: null }, all)).toBe(false);
  });

  it('counts recovered tokens toward emptying an auction, with or without a running auction', () => {
    const all = { pools: true, auction: true, listings: true, strays: true };
    const auction: ModuleFacts = { ...base, kind: 'auction', balance: 2, auctionRunning: true, strayTokens: [7] };
    expect(planEmptiesModule(auction, all)).toBe(true);
    expect(planEmptiesModule(auction, { ...all, strays: false })).toBe(false);
    expect(planEmptiesModule({ ...auction, auctionRunning: false, balance: 1 }, { ...all, auction: false })).toBe(true);
    // Unread strays count as none, so a balance they would explain keeps the answer false.
    expect(planEmptiesModule({ ...auction, strayTokens: null }, all)).toBe(false);
  });

  it('offers to recover stray tokens, and only from a module without votes', () => {
    const strays = moduleReadiness({ ...base, kind: 'auction', balance: 1, strayTokens: [7] }).find(
      (r) => r.id === 'strays'
    )!;
    expect(strays).toMatchObject({ tone: 'warn', cleanup: 'strays', title: '1 membership was sent to it directly' });
    expect(moduleReadiness({ ...base, balance: 1, strayTokens: [7] }).some((r) => r.id === 'strays')).toBe(false);
    // A paused market takes no new listings, so it needs no warning about them.
    expect(moduleReadiness({ ...base, kind: 'marketplace', paused: true }).some((r) => r.id === 'unpaused')).toBe(
      false
    );
  });

  it('says a voting module keeps what it holds', () => {
    const held = moduleReadiness({ ...base, balance: 2 }).find((r) => r.id === 'holds')!;
    expect(held.detail).toMatch(/votes belong to it/);
  });

  it('never invents a warning for facts it could not read', () => {
    const rows = moduleReadiness({ ...base, kind: 'marketplace', listedTokens: null, strayTokens: null });
    expect(rows.some((r) => r.id === 'listings' || r.id === 'strays')).toBe(false);
  });

  it('says "no limit" for an auction allowance', () => {
    expect(moduleReadiness({ ...base, kind: 'auction', allowance: UNLIMITED_ALLOWANCE })[0]!.detail).toMatch(
      /no limit/
    );
  });
});

describe('the attach batch as a proposal', () => {
  const steps = buildAttachPlan({
    kind: 'marketplace',
    config: market,
    moduleNumber: 0,
    predicted: PREDICTED,
    open: true
  });

  it('builds the calls in order, against the Manager, the Token, then the new module', () => {
    const { vectors } = run(steps, { [PREDICTED]: 'marketplace' });
    expect(vectors.targets).toEqual([manager, config.tokenContractId, PREDICTED]);
    expect(vectors.functions).toEqual(['create_module', 'register_module', 'unpause']);
    expect(vectors.args[0]).toEqual([
      config.tokenContractId,
      ['Marketplace', { payment_asset: ASSET, secondary_fee_bps: 250 }],
      0
    ]);
    expect(vectors.args[1]).toEqual(['marketplace', PREDICTED, true]);
  });

  it('encodes create_module exactly as the Manager spec encodes it', () => {
    const { encoded } = run(steps, { [PREDICTED]: 'marketplace' });
    const spec = new ManagerClient({ contractId: manager, rpcUrl: config.rpcUrl, networkPassphrase: config.passphrase })
      .spec;
    const expected = spec.funcArgsToScVals('create_module', {
      token: config.tokenContractId,
      spec: specValue('marketplace', market),
      expected_n: 0
    });
    expect(encoded[0]!.map((a) => a.toXDR('base64'))).toEqual(expected.map((a) => a.toXDR('base64')));
  });

  it('reads the union back from the indexer’s array form and from { tag, values }', () => {
    const viaArray = encodeSupportedCall(
      manager,
      'create_module',
      [
        config.tokenContractId,
        ['Auction', { duration: '86400', reserve_price: '10000000', time_buffer: '300', payment_asset: ASSET }],
        1
      ],
      config
    );
    const viaObject = encodeSupportedCall(
      manager,
      'create_module',
      [
        config.tokenContractId,
        {
          tag: 'Auction',
          values: [{ duration: '86400', reserve_price: '10000000', time_buffer: '300', payment_asset: ASSET }]
        },
        1
      ],
      config
    );
    expect(viaArray.map((a) => a.toXDR('base64'))).toEqual(viaObject.map((a) => a.toXDR('base64')));
  });

  it('refuses a module call unless this proposal creates that module', () => {
    expect(() => run(steps)).toThrow(/Unsupported external call/);
    // A different address than the one the proposal predicted is refused too.
    expect(() => run(steps, { [contract(11)]: 'marketplace' })).toThrow(/Unsupported external call/);
  });

  it('refuses a module added to some other DAO, and an unknown union case', () => {
    expect(() =>
      encodeSupportedCall(manager, 'create_module', [contract(99), ['Claims', { payment_asset: ASSET }], 0], config)
    ).toThrow(/this DAO/);
    expect(() =>
      encodeSupportedCall(manager, 'create_module', [config.tokenContractId, ['Circle', {}], 0], config)
    ).toThrow(/Unknown ModuleSpec case/);
  });

  it('refuses a second module of a kind the tribe already has', () => {
    const handler = getActionHandler('create-module');
    const result = handler.validate(
      {
        kind: 'claims',
        moduleNumber: '1',
        address: PREDICTED,
        paymentAsset: ASSET,
        reservePrice: '',
        duration: '',
        timeBuffer: '',
        feeBps: ''
      },
      { config, session: { address: null, kit: null } } as never
    );
    expect(result).toMatchObject({ valid: false });
  });

  it('encodes the whole detach batch too, with no pending module needed', () => {
    const detach = buildDetachPlan({ kind: 'claims', address: contract(7) });
    const { vectors, encoded } = run(detach);
    expect(vectors.functions).toEqual(['unregister_module']);
    expect(encoded).toHaveLength(1);
  });

  it('encodes the clean-up calls against the market and the auction being removed', () => {
    const tribe = { ...config, auctionContractId: contract(4), marketplaceContractId: contract(5) } as DaoNetworkConfig;
    const marketRemoval = run(
      buildDetachPlan({ kind: 'marketplace', address: contract(5), listings: [4], strays: [2] }),
      undefined,
      tribe
    );
    expect(marketRemoval.vectors.functions).toEqual(['pause', 'return_listing', 'recover_token', 'unregister_module']);
    expect(marketRemoval.vectors.targets).toEqual([contract(5), contract(5), contract(5), config.tokenContractId]);
    expect(marketRemoval.vectors.args.slice(1, 3)).toEqual([[4], [2]]);
    expect(marketRemoval.encoded).toHaveLength(4);
    expect(getProposalActionSummary(marketRemoval.actions[1]!)).toMatch(/^Return listed membership #4 to its seller/);
    expect(getProposalActionSummary(marketRemoval.actions[2]!)).toMatch(/^Send membership #2, which the market/);
    // Moving one token by any path is one resource, so two moves of it in one proposal conflict.
    expect(getProposalActionResourceKey(marketRemoval.actions[1]!)).toBe('token:transfer:4');

    const auctionRemoval = run(
      buildDetachPlan({ kind: 'auction', address: contract(4), strays: [3] }),
      undefined,
      tribe
    );
    expect(auctionRemoval.vectors.functions).toEqual(['pause', 'recover_token', 'unregister_module']);
    expect(auctionRemoval.vectors.targets.slice(0, 2)).toEqual([contract(4), contract(4)]);
    expect(auctionRemoval.encoded).toHaveLength(3);
  });

  it('flags the actions as high risk and reads them back in plain words', () => {
    const { actions } = run(steps, { [PREDICTED]: 'marketplace' });
    expect(getProposalActionResourceKey(actions[0]!)).toBe('manager:module:marketplace:0');
    expect(actions.every((a) => isHighRiskProposalAction(a))).toBe(true);
    expect(getProposalActionSummary(actions[0]!)).toMatch(/^Deploy the market as module number 0, at /);
    expect(getProposalActionSummary(actions[1]!)).toMatch(/holds memberships without votes/);
    expect(getProposalActionSummary(actions[2]!)).toMatch(/^Open the market/);
    const removal = run(buildDetachPlan({ kind: 'claims', address: contract(7) })).actions[0]!;
    expect(getProposalActionSummary(removal)).toMatch(/mint allowance is cleared/);
    // Registering and removing one contract in one proposal is a conflict.
    expect(getProposalActionResourceKey(removal)).toBe(`token:module:${contract(7)}`);
    expect(isHighRiskProposalAction(removal)).toBe(true);
  });
});

describe('module plans as one change', () => {
  it('adds an attach plan as one bundle from Manage → Membership, in plan order', () => {
    const steps = buildAttachPlan({
      kind: 'marketplace',
      config: market as never,
      moduleNumber: 2,
      predicted: PREDICTED,
      open: true
    });
    const request = planActions({ steps, config, address: null, title: 'Add a market', note: 'Adds a market.' });
    expect(request.actions.map((action) => action.type)).toEqual(steps.map((step) => step.type));
    expect(request.bundle?.label).toBe(`Add a market: ${steps.length} steps`);
    expect(request.source).toEqual(ACTION_SOURCES.membership);
    expect(request.note).toBe('Adds a market.');
  });

  it('adds a one-step detach on its own, without a bundle', () => {
    const steps = buildDetachPlan({ kind: 'claims', address: config.claimsContractId });
    const request = planActions({ steps, config, address: null, title: 'Remove claims', note: 'Removes it.' });
    expect(request.actions.map((action) => action.type)).toEqual(['unregister-module']);
    expect(request.bundle).toBeUndefined();
  });
});
