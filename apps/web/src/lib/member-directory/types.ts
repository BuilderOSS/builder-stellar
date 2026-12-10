export type DirectoryMember = {
  address: string;
  owned_token_count: string;
  voting_power: string;
  delegated_to: string | null;
  last_activity_ledger: number | null;
};
export type DirectoryScope = { deploymentId: string; daoId: string };
export type DirectoryPage<T> = DirectoryScope & {
  items: T[];
  /** Every row. On member pages, members only: the tribe's own Treasury, Auction, and Market are left out. */
  total: number;
  /** Members only. Set on member pages, where it equals `total`; not on token pages. */
  memberCount?: number;
  /** Member pages, first page only: what the tribe's own contracts hold, listed apart from members. */
  tribeHolders?: DirectoryMember[];
  limit: number;
  offset: number;
  hasMore: boolean;
  generatedAt: string;
};
export type DirectoryProfile = DirectoryScope & { item: DirectoryMember | null };
export type OwnedToken = {
  tokenId: number;
  owner: string;
  ledger: number;
  timestamp: number;
  txHash: string;
  contractId: string;
};
