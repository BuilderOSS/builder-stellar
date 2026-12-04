import type { NetworkName } from '@/config/networks';
import type { CommentItem } from '@/lib/comments';
import type { SaleGateKind } from '@/lib/sale-gates/gate';

/** `pool`: a quick-buy pool of newly minted tokens (id = pool id); `secondary`: a resale (id = token id). */
export type ListingKind = 'pool' | 'secondary';
export type ListingStatus =
  | 'open'
  | 'purchased'
  | 'cancelled'
  | 'expired'
  | 'awaiting-expiry'
  /** A pool governance closed (its stock goes to the Treasury when swept). */
  | 'closed'
  /** An open pool that sold its whole size. */
  | 'sold-out';
/** A pool's terms and running totals; the token a buyer gets is picked from its stock at purchase. */
export interface PoolTerms {
  size: number;
  stocked: number;
  sold: number;
  inStock: number;
  maxPerBuyer: number;
  maxSoldPerPeriod: number;
  periodSecs: number;
}
export type Capability = 'marketplace' | 'auction' | 'metadata';
export interface MarketplaceCommunity {
  deploymentId: string;
  daoId: string;
  name: string;
  symbol: string;
  description: string;
  marketplaceContract: string | null;
  tokenContract: string;
  treasuryContract: string | null;
  status: string;
  capabilities: Capability[];
}
export interface MarketplaceListing {
  deploymentId: string;
  daoId: string;
  contractId: string;
  eventId: string;
  kind: ListingKind;
  /** Pool id OR secondary token id, always interpreted with kind. */
  id: string;
  tokenId: string | null;
  price: string;
  paymentAsset: string;
  feeBps: number;
  seller: string | null;
  buyer: string | null;
  expiresAt: string;
  status: ListingStatus;
  createdAt: string | null;
  closedAt: string | null;
  transactionHash: string;
  /** Set for pools only. */
  pool?: PoolTerms;
  /** Who may buy a pool (indexed; the purchase rechecks the live gate). Unset for resales. */
  gate?: SaleGateKind;
}
export interface MarketplaceSale {
  eventId: string;
  kind: ListingKind;
  poolId: string | null;
  tokenId: string;
  price: string;
  fee: string | null;
  paymentAsset: string;
  buyer: string;
  seller: string | null;
  at: string | null;
  transactionHash: string;
}
export interface MarketplaceConfig {
  paymentAsset: string;
  feeBps: number;
  paused: boolean;
  treasury: string;
  token: string;
}
export interface MarketplaceDirectory {
  deploymentId: string;
  network: NetworkName;
  /** `forSale`: how many pools and resales it has open to buy right now. */
  communities: (MarketplaceCommunity & { forSale: number })[];
  hasMore: boolean;
}
export interface MarketplaceOffers {
  deploymentId: string;
  listings: MarketplaceListing[];
  communities: MarketplaceCommunity[];
  hasMore: boolean;
}
export interface DaoMarketplace extends MarketplaceOffers {
  network: NetworkName;
  community: MarketplaceCommunity;
  launched: boolean;
  openedAtLaunch: boolean | null;
  config: MarketplaceConfig | null;
  configError: string | null;
  sales: MarketplaceSale[];
  salesHasMore: boolean;
}
export type MarketplaceAction =
  | { action: 'buy' | 'cancel' | 'expire'; kind: ListingKind; id: string; eventId: string }
  | { action: 'restock'; kind: 'pool'; id: string; eventId: string }
  | {
      action: 'list';
      tokenId: string;
      price: string;
      expiresAt: string;
      paymentAsset: string;
      feeBps: number;
    }
  /** `approve` lets the market move this one token (about 1 hour); `revoke` removes that permission. */
  | { action: 'approve'; tokenId: string }
  | { action: 'revoke'; tokenId: string }
  | { action: 'trustline'; paymentAsset: string }
  | { action: 'comment'; kind: 'secondary'; id: string; body: string };
export interface MarketplaceComments {
  deploymentId: string;
  daoId: string;
  items: CommentItem[];
}
export interface MarketplacePrepared {
  deploymentId: string;
  daoId: string;
  address: string;
  network: NetworkName;
  networkPassphrase: string;
  rpcUrl: string;
  xdr: string;
  summary: string;
  fee: string;
}
export interface MarketplaceAccountReadiness {
  address: string;
  paymentAsset: string;
  assetCode: string;
  balance: string;
  available: string;
  nativeAvailable: string;
  /** Remaining authorized credit trustline capacity; native XLM has no trustline limit. */
  receivable: string | null;
  trustline: boolean;
  authorized: boolean;
  issues: string[];
  canAddTrustline: boolean;
}
export interface MarketplaceReadiness extends MarketplaceAccountReadiness {
  deploymentId: string;
  daoId: string;
}
export interface MarketplaceInventory {
  deploymentId: string;
  daoId: string;
  address: string;
  tokenIds: string[];
  hasMore: boolean;
}
/** Whether the market may move a token right now (a live single-token or all-token approval). */
export interface MarketplaceApproval {
  deploymentId: string;
  daoId: string;
  address: string;
  tokenId: string;
  approved: boolean;
}
