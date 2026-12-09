import type { UpgradeModule } from '@/lib/admin-module-versions';

/**
 * What each release changes, in members' words. The Manager's registry only stores a version and a
 * hash, so this is what voters read before approving an upgrade. Add an entry with every release in
 * releases/contracts.json (see docs/CONTRACT_UPGRADES.md).
 */
export const RELEASE_NOTES: Partial<Record<UpgradeModule, Record<string, string>>> = {
  governor: {
    '0.8.0':
      'Adds two optional safeguards, both off until the tribe turns them on by vote. A vetoer: one address, with an end date at most a year away, that can stop any proposal before it runs once it has accepted the role. A fast track: an urgent proposal, or with early decision on any proposal, passes as soon as its For votes reach a threshold above 50% of all votes, and waits a shorter safety delay. Members can always stop a proposal by vote with Veto a proposal; while the fast track is on, that vote and naming a vetoer need the threshold. A vote now counts the lower of the voter’s power when the proposal was made and just before the vote, so power borrowed for a moment no longer counts. Proposals, votes and settings stay as they are, and a proposal made before the upgrade can still be voted on, queued and run.',
    '0.7.0':
      'Built on a newer, audited release of the shared governance library and the Stellar SDK. The shared library’s error codes move from the 5000s to the 4200s; the app shows the same messages for both. A proposal that changes the proposal threshold can no longer be stopped from running by members moving their tokens to the market or the treasury first. Vote records are kept a week longer, so they last the whole voting period on any network speed. Proposals, votes and settings stay as they are, and a proposal made before the upgrade can still be voted on, queued and run.',
    '0.6.1':
      'A proposal is refused when it is made if the treasury could never run one of its actions, once the treasury is on 0.6.1 too. A proposer can no longer cancel a proposal after anyone has voted on it. The app ends each proposal’s description with its proposer’s address, and a proposal whose description names someone else is refused, so nobody can submit the same proposal first. The treasury can’t propose or vote. Quorum is at most 50%: a tribe with a higher quorum keeps it, but a proposal that changes quorum must set 50% or less. Votes are kept for the whole voting period. Proposals, votes and settings stay as they are.',
    '0.6.0':
      'A proposal needs at most the votes members hold, so a threshold set higher than that no longer stops new proposals. A queued proposal stays available until its time to run has ended. A proposal is refused when it is made if it would mint more tokens than one run can record, or if it would mark another proposal as run. If a later release changes how this contract stores its data, only upgrade proposals run until that change is complete. Proposals, votes and settings stay as they are.',
    '0.5.0':
      'The Governor reads voting power from the tribe’s vote source, which is its own tokens, as before. Nothing changes for members: proposals, votes and settings stay as they are.',
    '0.2.0':
      'Members can comment on proposals, for discussion and updates. Comments are public and permanent, and anyone can post one. Vote reasons are now capped at about 1,350 words. Proposals and votes stay as they are.'
  },
  treasury: {
    '0.7.0': 'Maintenance: built with a newer Stellar SDK. Funds and assets stay as they are.',
    '0.6.1':
      'The treasury can tell the governor, when a proposal is made, whether it could run each of the proposal’s actions, so a proposal it could never run is refused before anyone votes. Funds and assets stay as they are.',
    '0.6.0':
      'A proposal can’t include an action that marks another proposal as run. If a later release changes how the treasury stores its data, it runs only upgrade proposals until that change is complete. Funds and assets stay as they are.'
  },
  auction: {
    '0.7.0':
      'Maintenance: built with a newer, audited release of the shared library and the Stellar SDK. The current auction and its bids carry over.',
    '0.6.1':
      'Late bids extend the auction every time, with no cap on the number of extensions, so the last bid always leaves time to respond. The late-bid window is at least 1 minute: a tribe with a shorter one keeps it, but a proposal that changes it must set at least 1 minute. A winner the tribe has since added as a module still receives the token. The current auction and its bids carry over.',
    '0.6.0':
      'The auction’s payment asset must be a Stellar asset (a Stellar Asset Contract). If the auction can no longer mint tokens, it settles the current auction and pauses instead of starting a new one. While the auction is paused, the tribe can return a token sent to it by mistake to the treasury, by proposal. The tribe can choose who may bid: anyone, members only, or wallets on an approved list. If a later release changes how this contract stores its data, it refuses changes until that change is complete. The current auction and its bids carry over.',
    '0.2.0':
      'Bidders can add a short comment to a bid, shown with it on the auction page. The current auction and its bids carry over.'
  },
  marketplace: {
    '0.7.0':
      'Built with a newer Stellar SDK. Returning a closed pool’s unsold tokens to the treasury always makes progress, however many of the pool’s pages sold out, so a large pool can always be emptied. Listings and sales stay as they are.',
    '0.6.1':
      'A new listing lasts at most 180 days. Listings made before the upgrade keep their end date. A seller the tribe has since added as a module still receives their token back. Listings and sales stay as they are.',
    '0.6.0':
      'Listings and pools must be priced in a Stellar asset (a Stellar Asset Contract). While the market is paused, the tribe can return a listed token to its seller, and return a token sent to the market by mistake to the treasury, by proposal. The tribe can choose who may buy from each pool and who may buy resales: anyone, members only, or wallets on an approved list. If a later release changes how this contract stores its data, it refuses changes until that change is complete. Listings and sales stay as they are.',
    '0.2.0':
      'Anyone can comment on a listing. A resale token keeps its comments across listings. Listings and sales stay as they are.'
  },
  metadata: {
    '0.7.0':
      'Maintenance: built with a newer Stellar SDK. Artwork, the profile and every token image stay as they are.',
    '0.6.1':
      'Artwork text must be valid text, with no hidden characters that change the direction of text. The renderer address must start with http:// or https://, and the artwork folder with ipfs://. Artwork, the profile and every token image stay as they are.',
    '0.6.0':
      'If a later release changes how this contract stores its data, it refuses changes until that change is complete. Artwork, the profile and every token image stay as they are.',
    '0.5.0': 'Maintenance only. Artwork, the profile and every token image stay exactly as they are.'
  },
  token: {
    '0.7.0':
      'Built on a newer, audited release of the shared token library and the Stellar SDK. Minting, transfers and votes work as before. While a launch drive is open, nobody can change which modules may move members’ tokens, as with adding or removing modules. Tokens, votes and owners stay as they are.',
    '0.6.1':
      'The tribe’s modules can’t be added or removed while a launch drive is open. Nobody can delegate votes to the treasury, or to a module that holds memberships without voting, and the treasury can’t be added as a module. A new name or symbol must be valid text, with no hidden characters that change the direction of text. A token can move from one module to another, so a winner or seller the tribe has added as a module still receives it. Tokens, votes and owners stay as they are.',
    '0.6.0':
      'A module that holds membership tokens, such as the auction or the market, can’t be removed until those tokens are returned. If a later release changes how this contract stores its data, it refuses changes until that change is complete. Tokens, votes and owners stay as they are.',
    '0.2.0':
      'Renaming the tribe (name or symbol) now appears everywhere in the app. Nothing else changes: tokens, votes and owners stay as they are.'
  },
  claims: {
    '0.7.0': 'Maintenance: built with a newer Stellar SDK. Lists and claims stay as they are.',
    '0.6.1':
      'A launch drive’s payments can no longer be moved by a platform upgrade while the drive is open or has met its goal. The claims contract checks for itself that the drive failed, and that 7 days have passed for refunds, before its code can be replaced. Free claim lists are paused while a drive is open, so they can’t use the drive’s tokens. Lists and claims stay as they are.',
    '0.6.0':
      'The tribe can close a claim list early by proposal, so its unclaimed tokens can no longer be claimed. Before launch, the launch admin can close a free list directly. A launch drive can’t need more people than its list has tokens. If a later release changes how this contract stores its data, it refuses changes until that change is complete. Anyone can complete that change, so refunds never wait for a proposal. Lists and claims stay as they are.'
  }
};

export function releaseNote(module: UpgradeModule, version: string) {
  return RELEASE_NOTES[module]?.[version] ?? null;
}

/** Compares dotted numeric versions ("0.6.1" > "0.6.0"); missing parts count as 0. */
function compareVersions(a: string, b: string) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * The notes of every release an upgrade from `from` to `to` brings, oldest first, so a tribe that
 * skips a release (0.4.0 straight to 0.6.1) still reads what each one changes. With no known `from`,
 * only `to`'s note. Empty when no release in the range has a note.
 */
export function releaseNotesBetween(module: UpgradeModule, from: string | null | undefined, to: string) {
  const notes = RELEASE_NOTES[module] ?? {};
  if (!from) {
    const note = notes[to];
    return note ? [{ version: to, note }] : [];
  }
  return Object.keys(notes)
    .filter((version) => compareVersions(version, from) > 0 && compareVersions(version, to) <= 0)
    .sort(compareVersions)
    .map((version) => ({ version, note: notes[version] }));
}

/** `releaseNotesBetween` as one text: a single note as it is, several each led by its version. */
export function releaseNotesText(module: UpgradeModule, from: string | null | undefined, to: string) {
  const notes = releaseNotesBetween(module, from, to);
  if (notes.length === 0) return null;
  if (notes.length === 1) return notes[0].note;
  return notes.map(({ version, note }) => `${version}: ${note}`).join('\n\n');
}
