'use client';

import { Client as AuctionClient } from '@builder-stellar/auction-bindings';
import { Client as ClaimMinterClient } from '@builder-stellar/claim-minter-bindings';
import { Client as ManagerClient } from '@builder-stellar/manager-bindings';
import { Client as MarketplaceClient } from '@builder-stellar/marketplace-bindings';
import { Client as TokenClient } from '@builder-stellar/token-bindings';
import { rpc } from '@stellar/stellar-sdk';
import useSWR from 'swr';

import { adminReadOptions } from '@/lib/admin-surfaces';
import { describeContractError } from '@/lib/contract-errors';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { marketplaceFetch } from '@/lib/marketplace/hooks';
import type { DaoMarketplace } from '@/lib/marketplace/types';
import { directoryFetch } from '@/lib/member-directory/hooks';
import type { DirectoryPage, OwnedToken } from '@/lib/member-directory/types';

import { MAX_MODULES, type ModuleConfigs, type ModuleKind, specValue } from './kinds';
import type { PoolState } from './plans';
import type { ModuleFacts } from './readiness';

export type CheckResult = { state: 'ok'; detail?: string } | { state: 'fail'; message: string };

/** What a simulated call says went wrong, in words; null when it simulated fine. */
async function simulatedProblem(
  run: () => Promise<{ simulation?: unknown }>,
  contract: Parameters<typeof describeContractError>[1]
): Promise<string | null> {
  try {
    const tx = await run();
    const sim = tx.simulation as rpc.Api.SimulateTransactionResponse | undefined;
    if (sim && rpc.Api.isSimulationError(sim))
      return describeContractError(new Error(sim.error), contract) ?? 'The chain refused it when checked.';
    return null;
  } catch (error) {
    return describeContractError(error, contract) ?? (error instanceof Error ? error.message : 'Could not be checked.');
  }
}

/** The number and address the Manager gives the next module of a kind, and what the Token holds now. */
export type AttachReads = {
  /** How many modules of this kind the Manager has deployed so far: the number the next one gets. */
  moduleNumber: number;
  /** `predict_module_address` for that number. Never computed locally. */
  predicted: string;
  /** Modules registered with the Token now, of any kind. */
  registered: number;
  /** The tribe's current module of this kind, if any. */
  present: string | null;
};

export async function readAttach(
  config: DaoNetworkConfig,
  kind: ModuleKind,
  address?: string | null
): Promise<AttachReads> {
  const manager = new ManagerClient(adminReadOptions(config, getDeploymentConfig().managerAddress, address));
  const token = new TokenClient(adminReadOptions(config, config.tokenContractId, address));
  const [count, modules, present] = await Promise.all([
    manager.module_count({ token: config.tokenContractId, kind }),
    token.modules(),
    token.module({ kind })
  ]);
  const moduleNumber = count.result;
  const predicted = (await manager.predict_module_address({ token: config.tokenContractId, kind, n: moduleNumber }))
    .result;
  return { moduleNumber, predicted, registered: modules.result.length, present: present.result ?? null };
}

export function useAttachReads(config: DaoNetworkConfig, kind: ModuleKind | null, address?: string | null) {
  return useSWR(
    kind && config.tokenContractId ? ['module-attach', config.tokenContractId, config.rpcUrl, kind] : null,
    () => readAttach(config, kind!, address),
    { revalidateOnFocus: false, refreshInterval: 0 }
  );
}

/**
 * The check behind the Add sheet. It runs the one step that touches the chain on its own (the
 * Manager's `create_module`) and checks the rest against what the chain says now: later steps depend
 * on earlier ones inside the same execution, so they cannot be simulated alone.
 */
export async function checkAttach<K extends ModuleKind>({
  config,
  address,
  kind,
  moduleConfig,
  reads
}: {
  config: DaoNetworkConfig;
  address?: string | null;
  kind: K;
  moduleConfig: ModuleConfigs[K];
  reads: AttachReads;
}): Promise<CheckResult> {
  const now = await readAttach(config, kind, address);
  if (now.present)
    return { state: 'fail', message: 'This tribe already has one of these. Remove it first to replace it.' };
  if (now.registered >= MAX_MODULES)
    return { state: 'fail', message: 'This tribe already has the most modules it can hold.' };
  if (now.moduleNumber !== reads.moduleNumber || now.predicted !== reads.predicted)
    return {
      state: 'fail',
      message: 'Another module was added while you were drafting. Reload this list, then add it again.'
    };
  const manager = new ManagerClient(adminReadOptions(config, getDeploymentConfig().managerAddress, address));
  const problem = await simulatedProblem(
    () =>
      manager.create_module({
        token: config.tokenContractId,
        spec: specValue(kind, moduleConfig) as never,
        expected_n: reads.moduleNumber
      }),
    'manager'
  );
  return problem ? { state: 'fail', message: problem } : { state: 'ok' };
}

/**
 * The check behind the Remove sheet: the removal itself is the one call that can be run alone. The Token
 * refuses to remove a module without votes while it holds any token (7222), so when the planned clean-up
 * empties it (`emptiedByPlan`), the removal alone is expected to fail now and is not simulated.
 */
export async function checkDetach({
  config,
  address,
  module,
  emptiedByPlan = false
}: {
  config: DaoNetworkConfig;
  address?: string | null;
  module: string;
  emptiedByPlan?: boolean;
}): Promise<CheckResult> {
  const token = new TokenClient(adminReadOptions(config, config.tokenContractId, address));
  const entry = (await token.modules()).result.find((candidate) => candidate.address === module);
  if (!entry) return { state: 'fail', message: 'This module has already been removed. Reload this list.' };
  if (entry.non_voting && emptiedByPlan && (await token.balance({ account: module })).result > 0)
    return {
      state: 'ok',
      detail:
        'It holds memberships now, so the removal can only run after the clean-up steps have emptied it. They run first, in order, when it passes.'
    };
  const problem = await simulatedProblem(() => token.unregister_module({ address: module }), 'token');
  return problem ? { state: 'fail', message: problem } : { state: 'ok' };
}

const num = (value: bigint | number) => Number(value);

/** What the chain says about a module, and the tokens its own records account for. */
export type ChainFacts = Omit<ModuleFacts, 'listedTokens' | 'strayTokens'> & {
  /** Token ids a pool's stock or the running auction records: never listings or strays. */
  recorded: number[];
};

/** What the Remove sheet reads about one module: its holdings, pools, auction, lists and pause. */
export async function readModuleFacts(
  config: DaoNetworkConfig,
  module: { kind: ModuleKind; address: string; allowance: number; transferAgent: boolean },
  address?: string | null
): Promise<ChainFacts> {
  const token = new TokenClient(adminReadOptions(config, config.tokenContractId, address));
  const [balance, votes] = await Promise.all([
    token.balance({ account: module.address }),
    token.get_votes({ account: module.address })
  ]);
  const facts: ChainFacts = {
    kind: module.kind,
    allowance: module.allowance,
    balance: balance.result,
    votes: votes.result,
    transferAgent: module.transferAgent,
    pools: [] as PoolState[],
    paused: false,
    auctionRunning: false,
    openLists: null as number | null,
    recorded: []
  };
  if (module.kind === 'marketplace') {
    const market = new MarketplaceClient(adminReadOptions(config, module.address, address));
    const [slots, marketConfig] = await Promise.all([market.open_pools(), market.get_config()]);
    facts.paused = marketConfig.result.paused;
    const now = BigInt(Math.floor(Date.now() / 1000));
    facts.pools = await Promise.all(
      slots.result.map(async (slot): Promise<PoolState> => {
        const [pool, ...pages] = await Promise.all([
          market.get_pool({ pool_id: slot.pool_id }),
          ...Array.from({ length: slot.pages }, (_, page) => market.pool_stock({ pool_id: slot.pool_id, page }))
        ]);
        const live = pool.result;
        const closed = Boolean(live?.closed);
        const open = Boolean(live && !closed && live.expires_at > now);
        const stock = pages.flatMap((page) => page.result);
        facts.recorded.push(...stock);
        const inStock = stock.length;
        return {
          id: String(slot.pool_id),
          open,
          closed,
          inStock,
          // Anyone may restock an open pool until the proposal closes it.
          maxStock: open && live ? Math.max(inStock, live.size - live.sold) : inStock
        };
      })
    );
  }
  if (module.kind === 'auction') {
    const auction = new AuctionClient(adminReadOptions(config, module.address, address));
    const [state, paused] = await Promise.all([auction.get_auction(), auction.paused()]);
    facts.paused = paused.result;
    facts.auctionRunning = !state.result.settled && num(state.result.end_time) > 0;
    if (facts.auctionRunning) facts.recorded.push(num(state.result.token_id));
  }
  if (module.kind === 'claims') {
    const claims = new ClaimMinterClient(adminReadOptions(config, module.address, address));
    const next = (await claims.next_list_id()).result;
    const now = BigInt(Math.floor(Date.now() / 1000));
    const lists = await Promise.all(Array.from({ length: next }, (_, id) => claims.get_list({ list_id: id })));
    facts.openLists = lists.filter(
      (l) => l.result && l.result.expires_at > now && l.result.minted < l.result.total
    ).length;
  }
  return facts;
}

/** Pages read from the index before giving up: far more than a market or auction holds. */
const MAX_PAGES = 50;

/** Token ids of the tribe's open resale listings, every page, from the index. */
async function indexedListings(daoId: string): Promise<number[]> {
  const ids: number[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const read = await marketplaceFetch<DaoMarketplace>(
      `/api/dao/${encodeURIComponent(daoId)}/marketplace?kind=secondary&status=open&page=${page}`
    );
    for (const listing of read.listings)
      if (listing.kind === 'secondary' && listing.tokenId !== null) ids.push(Number(listing.tokenId));
    if (!read.hasMore) return ids;
  }
  throw new Error('There are too many listings to read.');
}

/** Token ids the index says `owner` holds, every page. */
async function indexedHoldings(daoId: string, owner: string): Promise<number[]> {
  const ids: number[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const read = await directoryFetch<DirectoryPage<OwnedToken>>(
      `/api/dao/${encodeURIComponent(daoId)}/tokens?owner=${encodeURIComponent(owner)}&limit=100&offset=${page * 100}`
    );
    ids.push(...read.items.map((item) => item.tokenId));
    if (!read.hasMore || read.items.length === 0) return ids;
  }
  throw new Error('This module holds too many tokens to read.');
}

/**
 * The listings to return and the stray tokens to recover. Candidates come from the index (open
 * listings, and what it says the module holds); each is then checked on the chain, since the index can
 * lag: the module must hold it, and the market's own listing record decides listing or stray.
 */
export async function readHoldings(
  config: DaoNetworkConfig,
  daoId: string,
  module: { kind: ModuleKind; address: string },
  chain: ChainFacts,
  address?: string | null
): Promise<Pick<ModuleFacts, 'listedTokens' | 'strayTokens'>> {
  if (module.kind === 'claims') return { listedTokens: [], strayTokens: [] };
  const recorded = new Set(chain.recorded);
  // Everything it holds is pool stock or the running auction's token: nothing else to read.
  if (chain.balance <= recorded.size) return { listedTokens: [], strayTokens: [] };
  const [listed, held] = await Promise.all([
    module.kind === 'marketplace' ? indexedListings(daoId) : Promise.resolve([]),
    indexedHoldings(daoId, module.address)
  ]);
  const candidates = [...new Set([...listed, ...held])].filter((id) => !recorded.has(id)).sort((a, b) => a - b);
  const token = new TokenClient(adminReadOptions(config, config.tokenContractId, address));
  const market =
    module.kind === 'marketplace' ? new MarketplaceClient(adminReadOptions(config, module.address, address)) : null;
  const read = await Promise.all(
    candidates.map(async (id) => {
      try {
        if ((await token.owner_of({ token_id: id })).result !== module.address) return null;
      } catch {
        return null;
      }
      const listing = market ? (await market.get_listing({ token_id: id })).result : null;
      return { id, listed: Boolean(listing) };
    })
  );
  const confirmed = read.filter((entry): entry is { id: number; listed: boolean } => entry !== null);
  return {
    listedTokens:
      module.kind === 'marketplace' ? confirmed.filter((entry) => entry.listed).map((entry) => entry.id) : [],
    strayTokens: confirmed.filter((entry) => !entry.listed).map((entry) => entry.id)
  };
}

/** Facts for the Remove sheet: the chain's, with the listings and stray tokens checked against it. */
export function useModuleFacts(
  config: DaoNetworkConfig,
  daoId: string,
  module: { kind: ModuleKind; address: string; allowance: number; transferAgent: boolean } | null,
  address?: string | null
) {
  const chain = useSWR(
    module ? ['module-facts', config.tokenContractId, config.rpcUrl, module.address] : null,
    () => readModuleFacts(config, module!, address),
    { revalidateOnFocus: false }
  );
  const holdings = useSWR(
    module && chain.data
      ? ['module-holdings', config.tokenContractId, config.rpcUrl, daoId, module.address, chain.data.balance]
      : null,
    () => readHoldings(config, daoId, module!, chain.data!, address),
    { shouldRetryOnError: false, revalidateOnFocus: false }
  );
  // When the index or a check fails, `null` says the listings and strays are unknown.
  const read = holdings.error ? { listedTokens: null, strayTokens: null } : holdings.data;
  return {
    isLoading: chain.isLoading || (Boolean(chain.data) && !read),
    error: chain.error as Error | undefined,
    facts: chain.data && read ? ({ ...withoutRecorded(chain.data), ...read } satisfies ModuleFacts) : undefined,
    mutate: async () => {
      await chain.mutate();
      await holdings.mutate();
    }
  };
}

function withoutRecorded({
  recorded: _recorded,
  ...facts
}: ChainFacts): Omit<ModuleFacts, 'listedTokens' | 'strayTokens'> {
  return facts;
}
