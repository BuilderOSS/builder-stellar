/**
 * The "before you remove it" checklist (apps/docs/content/concepts/modules.mdx, "Removing a module"). Warnings never block
 * the sheet. The Token refuses to remove a module that holds memberships without votes while it holds
 * any (7222, ModuleHoldsTokens), so those rows say the removal fails until the module is empty. Rows
 * are plain data so the rules can be tested without the chain.
 */
import { holdsWithoutVotes, type ModuleKind, UNLIMITED_ALLOWANCE } from './kinds';
import { poolNeedsCleanup, type PoolState } from './plans';

export type ModuleFacts = {
  kind: ModuleKind;
  /** `token.mint_allowance(module)`. */
  allowance: number;
  /** `token.balance(module)`: memberships it holds right now. */
  balance: number;
  /** `token.get_votes(module)`: votes it holds, its own and delegated to it. */
  votes: bigint;
  transferAgent: boolean;
  /** The market's pools; empty for other kinds. */
  pools: PoolState[];
  /** Token ids of the market's open resale listings; null when they could not be read. */
  listedTokens: number[] | null;
  /**
   * Token ids the module holds that no listing, pool, or running auction records: sent to it directly
   * before the Token refused that (7224). Null when they could not be read.
   */
  strayTokens: number[] | null;
  /** The auction or market is paused now. */
  paused: boolean;
  /** An auction exists and has not settled. */
  auctionRunning: boolean;
  /** Claim lists still open for claims; null when they could not be read. */
  openLists: number | null;
};

export type ReadinessRow = {
  id: 'allowance' | 'holds' | 'votes' | 'listings' | 'unpaused' | 'strays' | 'auction' | 'lists' | 'agent';
  tone: 'ok' | 'warn';
  title: string;
  detail: string;
  /** The clean-up the plan can add for this row. */
  cleanup?: Cleanup;
};

export type Cleanup = 'pools' | 'auction' | 'listings' | 'strays';

/** Which clean-up steps the person chose; a step the module doesn't need may be either. */
export type CleanupChoices = Record<Cleanup, boolean>;

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * Whether the chosen clean-up leaves the module holding nothing, which the Token requires before it
 * removes a module without votes. Every token must be one the plan moves out: pool stock it sweeps, the
 * running auction's token it cancels, a listing it returns, or a stray token it recovers. Listings or
 * strays that could not be read make the answer false.
 */
export function planEmptiesModule(facts: ModuleFacts, choices: CleanupChoices): boolean {
  if (!holdsWithoutVotes(facts.kind)) return true;
  if (facts.balance === 0) return true;
  const strays = facts.strayTokens?.length ?? 0;
  if (strays && !choices.strays) return false;
  if (facts.kind === 'auction') {
    const lot = facts.auctionRunning ? 1 : 0;
    if (lot && !choices.auction) return false;
    return facts.balance === lot + strays;
  }
  if (facts.kind === 'marketplace') {
    if (facts.listedTokens === null) return false;
    const listed = facts.listedTokens.length;
    if (listed && !choices.listings) return false;
    const pooled = facts.pools.reduce((sum, pool) => sum + pool.inStock, 0);
    // `recover_token` refuses while any pool is not swept empty (PoolOpen).
    if ((pooled || (strays && facts.pools.length)) && !choices.pools) return false;
    return facts.balance === pooled + listed + strays;
  }
  return false;
}

export function moduleReadiness(facts: ModuleFacts): ReadinessRow[] {
  const rows: ReadinessRow[] = [];
  rows.push({
    id: 'allowance',
    tone: 'ok',
    title: 'Mint allowance goes to zero',
    detail:
      facts.allowance >= UNLIMITED_ALLOWANCE
        ? 'It has no limit now. Removing it clears this for you.'
        : `It has ${facts.allowance.toLocaleString()} left. Removing it clears this for you.`
  });

  const poolsToClean = facts.pools.filter(poolNeedsCleanup);
  // A module without votes must be empty to be removed; a voting module keeps what it holds.
  const heldDetail = holdsWithoutVotes(facts.kind)
    ? 'The removal fails while it holds any. Add the clean-up steps first.'
    : 'If they stay with the contract, their votes belong to it and no one can cast them. They still count toward quorum.';
  if (facts.kind === 'marketplace' && poolsToClean.length)
    rows.push({
      id: 'holds',
      tone: 'warn',
      title: `Holds ${plural(
        poolsToClean.reduce((sum, pool) => sum + pool.inStock, 0),
        'membership',
        'memberships'
      )} in ${plural(poolsToClean.length, 'pool', 'pools')}`,
      detail: heldDetail,
      cleanup: 'pools'
    });
  else if (facts.balance > 0)
    rows.push({
      id: 'holds',
      tone: 'warn',
      title: `Holds ${plural(facts.balance, 'membership', 'memberships')}`,
      detail: heldDetail
    });

  if (facts.kind === 'marketplace' && facts.listedTokens?.length)
    rows.push({
      id: 'listings',
      tone: 'warn',
      title: `${plural(facts.listedTokens.length, 'resale listing is', 'resale listings are')} open`,
      detail:
        'The removal fails while the market holds a listed token. Returning a listing gives the token back to its seller, and no payment moves.',
      cleanup: 'listings'
    });

  // The sheet sees only what the market holds now. A listing made before the proposal's pause runs
  // still makes the removal fail (`return_listing` skips only listings that are gone).
  if (facts.kind === 'marketplace' && !facts.paused)
    rows.push({
      id: 'unpaused',
      tone: 'warn',
      title: 'Members can still list memberships',
      detail:
        'A listing made before this proposal runs makes the removal fail, because this sheet can only check what the market holds now. To be sure, pause the market in an earlier proposal, then remove it.'
    });

  if (holdsWithoutVotes(facts.kind) && facts.strayTokens?.length)
    rows.push({
      id: 'strays',
      tone: 'warn',
      title: `${plural(facts.strayTokens.length, 'membership was', 'memberships were')} sent to it directly`,
      detail:
        'No listing, pool, or auction records them. They were sent before your tribe’s token refused this, and the removal fails while it holds them.',
      cleanup: 'strays'
    });

  if (facts.kind === 'auction' && facts.auctionRunning)
    rows.push({
      id: 'auction',
      tone: 'warn',
      title: 'An auction is running',
      detail:
        'The removal fails while the auction holds its token. Cancelling refunds the top bid and sends the token to the treasury.',
      cleanup: 'auction'
    });

  if (facts.kind === 'claims' && facts.openLists !== null && facts.openLists > 0)
    rows.push({
      id: 'lists',
      tone: 'warn',
      title: `${plural(facts.openLists, 'claim list is', 'claim lists are')} open`,
      detail: 'Unclaimed allocations stop being claimable.'
    });

  if (facts.votes > 0n && facts.balance === 0)
    rows.push({
      id: 'votes',
      tone: 'warn',
      title: `Holds ${facts.votes.toString()} ${facts.votes === 1n ? 'vote' : 'votes'}`,
      detail: 'Votes delegated to this contract stay with it.'
    });

  rows.push({
    id: 'agent',
    tone: 'ok',
    title: facts.transferAgent ? 'Can move memberships' : 'Not a transfer agent',
    detail: facts.transferAgent ? 'Removing it turns this off for you.' : 'Nothing else to turn off.'
  });
  return rows;
}
