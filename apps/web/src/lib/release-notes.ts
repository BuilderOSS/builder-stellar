import type { UpgradeModule } from '@/lib/admin-module-versions';

/**
 * What each release changes, in members' words. The Manager's registry only stores a version and a
 * hash, so this is what voters read before approving an upgrade. Add an entry with every release in
 * releases/contracts.json (see docs/CONTRACT_UPGRADES.md).
 */
export const RELEASE_NOTES: Partial<Record<UpgradeModule, Record<string, string>>> = {
  governor: {
    '0.6.0':
      'A proposal needs at most the votes members hold, so a threshold set higher than that no longer stops new proposals. A queued proposal stays available until its time to run has ended. A proposal is refused when it is made if it would mint more tokens than one run can record, or if it would mark another proposal as run. If a later release changes how this contract stores its data, only upgrade proposals run until that change is complete. Proposals, votes and settings stay as they are.',
    '0.5.0':
      'The Governor reads voting power from the tribe’s vote source, which is its own tokens, as before. Nothing changes for members: proposals, votes and settings stay as they are.',
    '0.2.0':
      'Members can comment on proposals, for discussion and updates. Comments are public and permanent, and anyone can post one. Vote reasons are now capped at about 1,350 words. Proposals and votes stay as they are.'
  },
  treasury: {
    '0.6.0':
      'A proposal can’t include an action that marks another proposal as run. If a later release changes how the treasury stores its data, it runs only upgrade proposals until that change is complete. Funds and assets stay as they are.'
  },
  auction: {
    '0.6.0':
      'The auction’s payment asset must be a Stellar asset (a Stellar Asset Contract). If the auction can no longer mint tokens, it settles the current auction and pauses instead of starting a new one. While the auction is paused, the tribe can return a token sent to it by mistake to the treasury, by proposal. The tribe can choose who may bid: anyone, members only, or wallets on an approved list. If a later release changes how this contract stores its data, it refuses changes until that change is complete. The current auction and its bids carry over.',
    '0.2.0':
      'Bidders can add a short comment to a bid, shown with it on the auction page. The current auction and its bids carry over.'
  },
  marketplace: {
    '0.6.0':
      'Listings and pools must be priced in a Stellar asset (a Stellar Asset Contract). While the market is paused, the tribe can return a listed token to its seller, and return a token sent to the market by mistake to the treasury, by proposal. The tribe can choose who may buy from each pool and who may buy resales: anyone, members only, or wallets on an approved list. If a later release changes how this contract stores its data, it refuses changes until that change is complete. Listings and sales stay as they are.',
    '0.2.0':
      'Anyone can comment on a listing. A resale token keeps its comments across listings. Listings and sales stay as they are.'
  },
  metadata: {
    '0.6.0':
      'If a later release changes how this contract stores its data, it refuses changes until that change is complete. Artwork, the profile and every token image stay as they are.',
    '0.5.0': 'Maintenance only. Artwork, the profile and every token image stay exactly as they are.'
  },
  token: {
    '0.6.0':
      'A module that holds membership tokens, such as the auction or the market, can’t be removed until those tokens are returned. If a later release changes how this contract stores its data, it refuses changes until that change is complete. Tokens, votes and owners stay as they are.',
    '0.2.0':
      'Renaming the tribe (name or symbol) now appears everywhere in the app. Nothing else changes: tokens, votes and owners stay as they are.'
  },
  claims: {
    '0.6.0':
      'The tribe can close a claim list early by proposal, so its unclaimed tokens can no longer be claimed. Before launch, the launch admin can close a free list directly. A launch drive can’t need more people than its list has tokens. If a later release changes how this contract stores its data, it refuses changes until that change is complete. Anyone can complete that change, so refunds never wait for a proposal. Lists and claims stay as they are.'
  }
};

export function releaseNote(module: UpgradeModule, version: string) {
  return RELEASE_NOTES[module]?.[version] ?? null;
}
