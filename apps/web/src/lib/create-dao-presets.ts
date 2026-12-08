import { configuredCreationNetwork, type DraftConfiguration } from './create-dao-schema';

type Auction = DraftConfiguration['auction'];
type Marketplace = DraftConfiguration['marketplace'];
type TokenSettings = DraftConfiguration['tokenSettings'];
/** The voting timings a pace sets; the vote source is chosen apart from the pace. */
type Governance = Omit<
  DraftConfiguration['governance'],
  | 'voteSource'
  | 'voteSourceDecimals'
  | 'nqgEnabled'
  | 'nqgSource'
  | 'nqgActivationDelay'
  | 'vetoerEnabled'
  | 'vetoer'
  | 'vetoerUntil'
  | 'fastTrackEnabled'
  | 'fastTrack'
>;

/**
 * How people join a community. A type decides which modules the community is created with:
 * the auction, the marketplace (resale and quick-buy pools) and, for invites, a claims module.
 */
export const MEMBERSHIP_TYPES = [
  {
    id: 'auction',
    title: 'Daily auction',
    description:
      'The tribe auctions one new token at a time, and the next auction starts when one ends. Every sale funds the treasury.',
    recommended: true,
    auction: true,
    marketplace: false,
    claims: false
  },
  {
    id: 'auction-resale',
    title: 'Auction + resale',
    description: 'Auctions one token at a time, and members can resell their tokens to others.',
    recommended: false,
    auction: true,
    marketplace: true,
    claims: false
  },
  {
    id: 'fixed-price',
    title: 'Fixed-price sales',
    description: 'The tribe sells tokens at a set price from quick-buy pools it opens by vote.',
    recommended: false,
    auction: false,
    marketplace: true,
    claims: false
  },
  {
    id: 'invite',
    title: 'Invite only',
    description: 'No sales. Members claim their tokens from invite lists the tribe publishes.',
    recommended: false,
    auction: false,
    marketplace: false,
    claims: true
  }
] as const;

export type MembershipTypeId = (typeof MEMBERSHIP_TYPES)[number]['id'];

export function membershipTypeOf(auction: Pick<Auction, 'enabled'>, marketplace: Pick<Marketplace, 'enabled'>) {
  return MEMBERSHIP_TYPES.find((type) => type.auction === auction.enabled && type.marketplace === marketplace.enabled)!;
}

/**
 * Who may hold a membership (docs/designs/locked-tokens.md, Web create flow): one simple choice,
 * with the three switches under Advanced. Every switch can change later by vote.
 */
export const MEMBERSHIP_RULES = [
  {
    id: 'open',
    title: 'Open membership',
    description: 'Members can sell, give or delegate their tokens freely.',
    settings: { transfersLocked: false, membersOnlyDelegation: false, daoRecovery: false }
  },
  {
    id: 'club',
    title: 'Members-only club',
    description:
      'Memberships change hands only with the tribe’s approval, votes stay among members, and the tribe can move any membership by vote, for example to recover one from a lost key.',
    settings: { transfersLocked: true, membersOnlyDelegation: true, daoRecovery: true }
  }
] as const;

export type MembershipRulesId = (typeof MEMBERSHIP_RULES)[number]['id'];

/** The preset these switches match, or null for a custom mix set in Advanced. */
export function membershipRulesOf(settings: TokenSettings) {
  return (
    MEMBERSHIP_RULES.find((rules) =>
      (Object.keys(rules.settings) as (keyof TokenSettings)[]).every((key) => rules.settings[key] === settings[key])
    ) ?? null
  );
}

/**
 * Who can join (docs/designs/private-sales.md): anyone, or only approved wallets. Private locks
 * memberships too (D7), since an unlocked token can be passed to anyone outside the tribe.
 */
export const ACCESS_CHOICES = [
  {
    id: 'anyone',
    title: 'Anyone can join',
    description: 'Anyone with a Stellar wallet can bid or buy.'
  },
  {
    id: 'private',
    title: 'Approved wallets only',
    description:
      'Only wallets you approve can bid or buy: members only, or a published invite list you choose in Setup. Memberships are locked, so they can’t be passed on outside the tribe.'
  }
] as const;

export type AccessChoiceId = (typeof ACCESS_CHOICES)[number]['id'];

/**
 * The membership switches after a "Who can join?" choice. Approved wallets only locks memberships
 * (D7). Going back to Anyone undoes that lock, unless the creator chose a members-only club, whose
 * other switches show the lock is theirs.
 */
export function settingsForAccess(id: AccessChoiceId, settings: TokenSettings): TokenSettings {
  if (id === 'private') return { ...settings, transfersLocked: true };
  if (settings.membersOnlyDelegation || settings.daoRecovery) return settings;
  return { ...settings, transfersLocked: false };
}

/** Advanced: each switch in plain words. */
export const MEMBERSHIP_SWITCHES: Array<{ key: keyof TokenSettings; label: string }> = [
  { key: 'transfersLocked', label: 'Membership changes hands only with the tribe’s approval' },
  { key: 'membersOnlyDelegation', label: 'Members can hand their vote only to fellow members' },
  {
    key: 'daoRecovery',
    label:
      'The tribe can recover a membership for a member who loses their keys (it can then move any membership by vote)'
  }
];

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86400;

type Pace = {
  id: string;
  title: string;
  description: string;
  recommended: boolean;
  testnetOnly: boolean;
  governance: Governance;
};

const ALL_PACES: Pace[] = [
  {
    id: 'super-fast',
    title: 'Super fast',
    description: 'Votes and auctions take minutes. For trying things out on testnet.',
    recommended: false,
    testnetOnly: true,
    governance: {
      votingDelay: 5 * MINUTE,
      votingPeriod: 10 * MINUTE,
      queueDelay: 5 * MINUTE,
      quorumBps: 100,
      proposalThreshold: 1
    }
  },
  {
    id: 'fast',
    title: 'Fast',
    description: 'Votes open in 5 minutes and run an hour. For small, active groups.',
    recommended: false,
    testnetOnly: false,
    governance: {
      votingDelay: 5 * MINUTE,
      votingPeriod: HOUR,
      queueDelay: 10 * MINUTE,
      quorumBps: 500,
      proposalThreshold: 1
    }
  },
  {
    id: 'balanced',
    title: 'Balanced',
    description: 'Votes open after a day and run 3 days. A good start for most tribes.',
    recommended: true,
    testnetOnly: false,
    governance: { votingDelay: DAY, votingPeriod: 3 * DAY, queueDelay: HOUR, quorumBps: 1000, proposalThreshold: 1 }
  },
  {
    id: 'deliberate',
    title: 'Deliberate',
    description: 'Votes open after 2 days and run a week. For bigger decisions and bigger groups.',
    recommended: false,
    testnetOnly: false,
    governance: { votingDelay: 2 * DAY, votingPeriod: 7 * DAY, queueDelay: DAY, quorumBps: 2000, proposalThreshold: 2 }
  }
];

/** Voting paces offered on this network; Super fast is testnet only. */
export function votingPaces(network = configuredCreationNetwork()) {
  return ALL_PACES.filter((pace) => !pace.testnetOnly || network === 'testnet');
}

export function votingPaceOf(governance: Governance, network = configuredCreationNetwork()) {
  return (
    votingPaces(network).find((pace) =>
      (Object.keys(pace.governance) as (keyof Governance)[]).every((key) => pace.governance[key] === governance[key])
    ) ?? null
  );
}

/**
 * The pace a live Governor's settings match. The Governor has no getter for its queue delay, so a
 * chain read leaves it out; it is compared only when known (the index has it). BUG-W03-2.
 */
export function votingPaceOfSettings(
  settings: Omit<Governance, 'queueDelay'> & { queueDelay?: number | null },
  network = configuredCreationNetwork()
) {
  return (
    votingPaces(network).find((pace) =>
      (Object.keys(pace.governance) as (keyof Governance)[]).every((key) =>
        key === 'queueDelay' && (settings.queueDelay === undefined || settings.queueDelay === null)
          ? true
          : pace.governance[key] === settings[key]
      )
    ) ?? null
  );
}

/** Super fast also makes auctions take minutes, so testers can go round the whole loop quickly. */
const QUICK_AUCTION = { duration: 5 * MINUTE, timeBuffer: MINUTE };
const STANDARD_AUCTION = { duration: DAY, timeBuffer: 15 * MINUTE };

/**
 * The patch for picking a pace: its governance values, plus quick auctions for Super fast.
 * Leaving Super fast restores standard auctions only if they are still the quick values,
 * so anything set by hand in Advanced is kept.
 */
export function applyVotingPace(pace: Pace, auction: Pick<Auction, 'duration' | 'timeBuffer'>) {
  const quick = auction.duration === QUICK_AUCTION.duration && auction.timeBuffer === QUICK_AUCTION.timeBuffer;
  return {
    governance: { ...pace.governance },
    auction: pace.id === 'super-fast' ? { ...QUICK_AUCTION } : quick ? { ...STANDARD_AUCTION } : null
  };
}
