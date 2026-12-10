import { activeNetworkName } from '@/lib/active-network';
import { getTreasuryAssets } from '@/lib/assets-config';
import { formatStroops } from '@/lib/auction-values';
import { toOneLine } from '@/lib/comments';
import { daoPathLabel, daoRoute, SITE_ROUTE_ID } from '@/lib/dao-routes';
import { formatDate } from '@/lib/dates';
import { percentOfVotes } from '@/lib/fast-track';
import type { DashboardFeedItem, GoldskyActivityItem } from '@/lib/goldsky-queries';
import { markdownToText } from '@/lib/markdown-text';
import { parseProposalMetadata } from '@/lib/proposal-metadata';
import { LEDGERS_PER_DAY } from '@/lib/ttl-expiry';

/** Stellar closes a ledger about every 5 seconds. */
const SECONDS_PER_LEDGER = 86_400 / LEDGERS_PER_DAY;

type ActivityItem =
  | Pick<
      GoldskyActivityItem,
      'event_name' | 'topics' | 'args' | 'token_id' | 'amount' | 'summary' | 'title' | 'payment_asset'
    >
  | Pick<
      DashboardFeedItem,
      'event_name' | 'topics' | 'args' | 'token_id' | 'amount' | 'summary' | 'title' | 'payment_asset'
    >;
type LinkableItem = ActivityItem & { proposal_id?: string | null };

export type ActivityCategory = 'Governance' | 'Auction' | 'Market' | 'Membership' | 'DAO';

/** A feed row written for people: what happened, to what, by whom. */
export type FormattedActivity = {
  category: ActivityCategory;
  /** One plain sentence, e.g. "Bid 120 on #30". */
  title: string;
  /** Optional second line with the supporting detail. */
  detail?: string;
  /** Path inside the DAO (proposal, auction, marketplace) when one applies. */
  href?: string;
};

function parseObject(value: string | null) {
  if (!value) return {} as Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {} as Record<string, unknown>;
  }
}

function firstValue(...values: unknown[]) {
  const value = values.find((candidate) => candidate !== null && candidate !== undefined && candidate !== '');
  return value === undefined ? undefined : String(value);
}

/** `GCLG…U6CO`: enough to recognise an account without a 56-character wall. */
export function shortAddress(value: string | undefined) {
  if (!value) return 'someone';
  return /^[GC][A-Z2-7]{55}$/.test(value) ? `${value.slice(0, 4)}…${value.slice(-4)}` : value;
}

/** Payment amounts are SAC base units with 7 decimals (XLM, USDC), shown with the asset's code when known. */
function amount(value: string | undefined, paymentAsset?: string | null) {
  if (!value || !/^\d+$/.test(value)) return undefined;
  try {
    const formatted = formatStroops(value);
    const code = paymentAsset
      ? getTreasuryAssets(activeNetworkName()).find((asset) => asset.contractId === paymentAsset)?.code
      : undefined;
    return code ? `${formatted} ${code}` : formatted;
  } catch {
    return undefined;
  }
}

const VOTES = ['Against', 'For', 'Abstain'];

/** Who a sale gate admits, as the auction and market pages say it. */
const GATE_AUDIENCE: Record<string, string> = {
  open: 'everyone',
  holders: 'members',
  allowlist: 'invited wallets'
};

/** The tribe's own modules by registry kind; any other kind is a custom module. */
const MODULE_NAMES: Record<string, string> = {
  token: 'Token',
  governor: 'Governor',
  treasury: 'Treasury',
  auction: 'Auction',
  marketplace: 'Marketplace',
  metadata: 'Metadata',
  claims: 'Claims',
  circle: 'Circle'
};

const isTrue = (value: unknown) => String(value) === 'true';

/** "1 token", "3 tokens". */
function countOf(value: string | undefined, noun: string) {
  return value === undefined ? undefined : `${value} ${noun}${value === '1' ? '' : 's'}`;
}

/** A decoded struct (a fast track), or null when the field is empty or not an object. */
function struct(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Unix seconds as "3 March 2026", or undefined. */
function dateOf(seconds: string | undefined) {
  const value = Number(seconds);
  return seconds && Number.isFinite(value) && value > 0 ? formatDate(new Date(value * 1000)) : undefined;
}

function moduleName(kind: string | undefined) {
  if (!kind) return 'A module';
  return MODULE_NAMES[kind] ? `The ${MODULE_NAMES[kind]} module` : `The custom module ${kind.replace(/^custom_/, '')}`;
}

const eventOf = (item: LinkableItem) => (item.event_name ?? '').toLowerCase().replace(/_/g, '');
const proposalOf = (item: LinkableItem) => firstValue(item.proposal_id, parseObject(item.topics).proposal_id);

/**
 * A veto emits OpenZeppelin's ProposalCancelled and then ProposalVetoed: one row tells it, so the
 * cancellation row of a proposal that has a veto row in the same list is left out.
 */
export function withoutVetoedCancellations<T extends LinkableItem>(items: readonly T[]): T[] {
  const vetoed = new Set(items.filter((item) => eventOf(item) === 'proposalvetoed').map(proposalOf));
  if (!vetoed.size) return [...items];
  return items.filter((item) => !(eventOf(item) === 'proposalcancelled' && vetoed.has(proposalOf(item))));
}

export function formatActivity(item: LinkableItem, daoId?: string): FormattedActivity {
  const topics = parseObject(item.topics);
  const args = parseObject(item.args);
  const event = (item.event_name ?? '').toLowerCase().replace(/_/g, '');
  const token = firstValue(item.token_id, topics.token_id, args.token_id);
  const tokenLabel = token === undefined ? 'a token' : `#${token}`;
  const value = amount(firstValue(item.amount, args.amount, args.price), item.payment_asset);
  const proposalId = firstValue(item.proposal_id, topics.proposal_id);
  const proposalHref = daoId && proposalId ? daoRoute(daoId, `proposals/${proposalId}`) : undefined;
  const auctionHref = daoId ? daoRoute(daoId, 'auctions') : undefined;
  const marketHref = daoId ? daoRoute(daoId, 'marketplace') : undefined;
  const claimsHref = daoId ? daoRoute(daoId, 'claims') : undefined;

  switch (event) {
    case 'proposalcreated': {
      const title = parseProposalMetadata(firstValue(args.description) ?? '').title;
      return {
        category: 'Governance',
        title: `New proposal: ${title}`,
        detail: `Proposed by ${shortAddress(firstValue(topics.proposer))}`,
        href: proposalHref
      };
    }
    case 'votecast': {
      const support = VOTES[Number(firstValue(args.vote_type, args.support))] ?? 'on';
      const weight = firstValue(args.weight);
      const reason = firstValue(args.reason);
      return {
        category: 'Governance',
        title: `${shortAddress(firstValue(topics.voter))} voted ${support}${weight ? ` with ${weight} vote${weight === '1' ? '' : 's'}` : ''}`,
        detail: reason ? `“${reason}”` : undefined,
        href: proposalHref
      };
    }
    case 'proposalcommented':
      return {
        category: 'Governance',
        title: `${shortAddress(firstValue(topics.author))} commented on a proposal`,
        detail: firstValue(args.body) ? `“${markdownToText(firstValue(args.body)!, 160)}”` : undefined,
        href: proposalHref
      };
    case 'proposalqueued':
      return { category: 'Governance', title: 'Proposal passed and queued for execution', href: proposalHref };
    case 'proposalexecuted':
      return { category: 'Governance', title: 'Proposal executed', href: proposalHref };
    case 'proposalcancelled':
      return { category: 'Governance', title: 'Proposal cancelled', href: proposalHref };
    case 'proposalvetoed':
      return {
        category: 'Governance',
        title:
          firstValue(args.by_tribe) === 'true'
            ? 'Proposal vetoed by the tribe’s vote'
            : `Proposal vetoed by ${shortAddress(firstValue(args.vetoed_by))}, the tribe’s vetoer`,
        href: proposalHref
      };
    case 'vetoerchanged': {
      const next = firstValue(args.new_vetoer);
      return {
        category: 'Governance',
        title: next ? `${shortAddress(next)} is now the tribe’s vetoer` : 'The tribe has no vetoer now'
      };
    }
    case 'vetoernominated':
      return {
        category: 'Governance',
        title: `${shortAddress(firstValue(args.pending))} was nominated as the tribe’s vetoer`,
        detail: 'They become the vetoer when they accept.'
      };
    case 'vetoernominationcleared':
      return {
        category: 'Governance',
        title: `${shortAddress(firstValue(args.vetoer))} is no longer nominated as the tribe’s vetoer`
      };
    case 'fasttrackchanged': {
      const next = struct(args.new);
      const bps = Number(next?.threshold_bps);
      return {
        category: 'Governance',
        title: !next
          ? 'The fast track was turned off'
          : struct(args.old)
            ? 'The fast track changed'
            : 'The fast track was turned on',
        detail:
          next && Number.isFinite(bps) ? `Urgent proposals need ${percentOfVotes(bps)} of all votes For.` : undefined
      };
    }
    case 'proposalfasttracked': {
      const urgent = isTrue(args.urgent);
      const needed = countOf(firstValue(args.fast_votes), 'For vote');
      return {
        category: 'Governance',
        title: urgent ? 'Urgent proposal created' : 'Proposal can pass early',
        detail: needed ? `It needs ${needed} to pass${urgent ? '' : ' early'}.` : undefined,
        href: proposalHref
      };
    }
    case 'fasttrackreached': {
      const votes = countOf(firstValue(args.for_votes), 'For vote');
      return {
        category: 'Governance',
        title: 'Proposal passed early',
        detail: votes ? `It reached ${votes}, so voting closed.` : 'Voting closed.',
        href: proposalHref
      };
    }
    case 'delegatechanged':
      return {
        category: 'Governance',
        title: `${shortAddress(firstValue(topics.delegator))} delegated votes to ${shortAddress(firstValue(args.to_delegate))}`
      };
    case 'auctioncreated':
      return { category: 'Auction', title: `Auction started for ${tokenLabel}`, href: auctionHref };
    case 'bidplaced': {
      const comment = firstValue(args.comment);
      return {
        category: 'Auction',
        title: `${shortAddress(firstValue(topics.bidder))} bid ${value ?? 'on'}${value ? ` on ${tokenLabel}` : ` ${tokenLabel}`}`,
        detail: comment ? `“${toOneLine(comment)}”` : undefined,
        href: auctionHref
      };
    }
    case 'auctionsettled': {
      const winner = firstValue(topics.winner, args.winner);
      return {
        category: 'Auction',
        title: winner
          ? `${tokenLabel} won by ${shortAddress(winner)}${value ? ` for ${value}` : ''}`
          : `${tokenLabel} closed with no bids; it went to the treasury`,
        href: auctionHref
      };
    }
    case 'auctioncancelled':
      return { category: 'Auction', title: `Auction for ${tokenLabel} cancelled`, href: auctionHref };
    case 'bidgatechanged':
      return {
        category: 'Auction',
        title: `Bidding is now open to ${GATE_AUDIENCE[firstValue(args.kind) ?? ''] ?? 'a new group'}`,
        href: auctionHref
      };
    case 'primarylistingcreated':
      return { category: 'Market', title: `New token offered for ${value ?? 'sale'}`, href: marketHref };
    case 'primarylistingpurchased':
      return {
        category: 'Market',
        title: `${shortAddress(firstValue(topics.buyer))} bought new token ${tokenLabel}${value ? ` for ${value}` : ''}`,
        href: marketHref
      };
    case 'secondarylistingcreated':
      return { category: 'Market', title: `${tokenLabel} listed${value ? ` for ${value}` : ''}`, href: marketHref };
    case 'listingpurchased':
      return {
        category: 'Market',
        title: `${shortAddress(firstValue(topics.buyer))} bought ${tokenLabel}${value ? ` for ${value}` : ''}`,
        href: marketHref
      };
    case 'listingcancelled':
      return { category: 'Market', title: `Listing for ${tokenLabel} cancelled`, href: marketHref };
    case 'listingexpired':
      return { category: 'Market', title: `Listing for ${tokenLabel} ended without a sale`, href: marketHref };
    case 'poolopened': {
      const size = countOf(firstValue(args.size), 'new token');
      const price = amount(firstValue(args.price), firstValue(args.asset));
      const until = dateOf(firstValue(args.expires_at));
      return {
        category: 'Market',
        title: `Quick-buy pool opened${size ? ` with ${size}` : ''}${price ? ` at ${price} each` : ''}`,
        detail: until ? `Open until ${until}.` : undefined,
        href: marketHref
      };
    }
    case 'poolpurchased': {
      const price = amount(firstValue(args.price), firstValue(args.asset));
      return {
        category: 'Market',
        title: `${shortAddress(firstValue(topics.buyer))} bought ${tokenLabel} from a quick-buy pool${price ? ` for ${price}` : ''}`,
        href: marketHref
      };
    }
    case 'poolclosed':
      return {
        category: 'Market',
        title: 'Quick-buy pool closed',
        detail: 'It sells no more tokens.',
        href: marketHref
      };
    case 'poolgatechanged':
      return {
        category: 'Market',
        title: `A quick-buy pool is now open to ${GATE_AUDIENCE[firstValue(args.kind) ?? ''] ?? 'a new group'}`,
        href: marketHref
      };
    case 'resalegatechanged':
      return {
        category: 'Market',
        title: `Resales are now open to ${GATE_AUDIENCE[firstValue(args.kind) ?? ''] ?? 'a new group'}`,
        href: marketHref
      };
    case 'primarylistingcommented':
    case 'listingcommented': {
      const listingId = firstValue(topics.listing_id);
      return {
        category: 'Market',
        title: `${shortAddress(firstValue(topics.author))} commented on ${event === 'listingcommented' ? tokenLabel : `new token listing ${listingId ?? ''}`.trim()}`,
        detail: firstValue(args.body) ? `“${toOneLine(firstValue(args.body)!)}”` : undefined,
        href: marketHref
      };
    }
    case 'listopened': {
      const total = countOf(firstValue(args.total), 'token');
      const rawPrice = firstValue(args.price);
      const price = rawPrice === '0' ? 'free' : amount(rawPrice, firstValue(args.asset));
      return {
        category: 'Membership',
        title: args.assurance ? 'Launch drive claim list opened' : 'Claim list opened',
        detail:
          [total, price === 'free' ? 'free' : price ? `${price} each` : undefined].filter(Boolean).join(', ') ||
          undefined,
        href: claimsHref
      };
    }
    case 'claimed': {
      const tokens = countOf(firstValue(args.amount), 'token');
      const paid = firstValue(args.paid);
      return {
        category: 'Membership',
        title: `${shortAddress(firstValue(topics.claimer))} claimed ${tokens ?? 'tokens'}`,
        detail:
          paid && paid !== '0' && amount(paid, item.payment_asset)
            ? `Paid ${amount(paid, item.payment_asset)}`
            : undefined,
        href: claimsHref
      };
    }
    case 'listclosed': {
      const minted = firstValue(args.minted);
      const total = firstValue(args.total);
      return {
        category: 'Membership',
        title: 'Claim list closed',
        detail:
          minted !== undefined && total !== undefined
            ? `${minted} of ${countOf(total, 'token')} were claimed.`
            : undefined,
        href: claimsHref
      };
    }
    case 'escrowreleased':
      return {
        category: 'Membership',
        title: 'Launch drive payments moved to the treasury',
        detail: value ? `${value} in total` : undefined
      };
    case 'refunded':
      return {
        category: 'Membership',
        title: `${shortAddress(firstValue(topics.claimer))} was refunded`,
        detail: value ? `${value} back from a launch drive that ended without a launch` : undefined,
        href: claimsHref
      };
    case 'assuranceopened': {
      const until = dateOf(firstValue(args.deadline));
      return {
        category: 'Membership',
        title: 'Launch drive opened',
        detail: until ? `Open until ${until}` : undefined,
        href: claimsHref
      };
    }
    case 'transferslockchanged':
      return isTrue(args.locked)
        ? {
            category: 'Membership',
            title: 'Memberships are now locked',
            detail: 'Tokens move only by a sale from the tribe, by being given back to the tribe, or by a vote.'
          }
        : {
            category: 'Membership',
            title: 'Memberships are now unlocked',
            detail: 'Members can transfer and sell their tokens.'
          };
    case 'membersonlydelegationchanged':
      return isTrue(args.enabled)
        ? {
            category: 'Membership',
            title: 'Members-only delegation turned on',
            detail: 'Members can delegate their votes only to themselves or another member.'
          }
        : {
            category: 'Membership',
            title: 'Members-only delegation turned off',
            detail: 'Members can delegate their votes to anyone.'
          };
    case 'daorecoverychanged':
      return isTrue(args.enabled)
        ? {
            category: 'Membership',
            title: 'DAO recovery turned on',
            detail: 'A proposal can move any membership to a new wallet, for example after a lost key.'
          }
        : {
            category: 'Membership',
            title: 'DAO recovery turned off',
            detail: 'Only a member can move their own token.'
          };
    case 'transferagentchanged': {
      const agent = shortAddress(firstValue(topics.module));
      return {
        category: 'Membership',
        title: isTrue(args.enabled)
          ? `${agent} can now move memberships with the member’s signature`
          : `${agent} can no longer move memberships`
      };
    }
    case 'daotransfer':
      return {
        category: 'Membership',
        title: `${tokenLabel} moved from ${shortAddress(firstValue(topics.from))} to ${shortAddress(firstValue(topics.to))} by a tribe vote`
      };
    case 'moduleregistered':
      return {
        category: 'DAO',
        title: `${moduleName(firstValue(topics.kind))} was added`,
        detail: isTrue(args.non_voting) ? 'Tokens it holds don’t vote.' : undefined
      };
    case 'moduleunregistered':
      return { category: 'DAO', title: `${moduleName(firstValue(topics.kind))} was removed` };
    case 'mintbatchwithminter': {
      const count = Number(firstValue(args.count));
      const first = Number(firstValue(args.first_token_id));
      const range =
        Number.isFinite(count) && Number.isFinite(first) && count > 0
          ? count === 1
            ? `#${first}`
            : `#${first}–#${first + count - 1}`
          : undefined;
      return {
        category: 'Membership',
        title: `${Number.isFinite(count) && count > 0 ? count : 'Several'} tokens allocated`,
        detail: range ? `Tokens ${range}` : undefined
      };
    }
    case 'merkleclaimevent':
      return {
        category: 'Membership',
        title: `${shortAddress(firstValue(topics.recipient, args.recipient))} claimed ${firstValue(item.amount, args.amount) ?? 'their'} token${firstValue(item.amount, args.amount) === '1' ? '' : 's'}`
      };
    case 'mintbatchevent':
      return {
        category: 'Membership',
        title: `${firstValue(args.total_amount, item.amount) ?? 'Tokens'} tokens allocated to ${firstValue(args.recipient_count) ?? 'several'} members`
      };
    case 'daolaunched':
      return { category: 'DAO', title: 'The tribe launched' };
    case 'upgraded': {
      // The indexer's title names the module ("Auction upgraded", "Minter upgraded").
      const version = firstValue(args.version);
      return { category: 'DAO', title: version ? `${item.title} to version ${version}` : item.title };
    }
    case 'upgradedelaychanged': {
      // A shorter platform notice narrows the window members have to react to an upgrade.
      const from = Number(firstValue(args.from_ledgers));
      const to = Number(firstValue(args.to_ledgers));
      const shorter = Number.isFinite(from) && Number.isFinite(to) && to < from;
      const days = (ledgers: number) => {
        const count = Math.max(1, Math.round(ledgers / LEDGERS_PER_DAY));
        return `${count} ${count === 1 ? 'day' : 'days'}`;
      };
      // A shorter notice takes effect once the old notice has passed (`effective_ledger` is the
      // change's ledger plus `from_ledgers`): the date is estimated from the event's time.
      const at = eventTime((item as { timestamp?: string | number | null }).timestamp);
      const inForce = shorter && at ? formatDate(new Date(at.getTime() + from * SECONDS_PER_LEDGER * 1000)) : '';
      return {
        category: 'DAO',
        title: item.title,
        detail:
          Number.isFinite(from) && Number.isFinite(to)
            ? `${shorter ? 'Shortened' : 'Lengthened'} from ${days(from)} to ${days(to)}${inForce ? `, from ${inForce}` : ''}.`
            : item.summary
      };
    }
    case 'metadataupdated': {
      const name = firstValue(args.name);
      const symbol = firstValue(args.symbol);
      return { category: 'DAO', title: name ? `Renamed to ${name}${symbol ? ` (${symbol})` : ''}` : item.title };
    }
    case 'slugchanged': {
      const next = firstValue(topics.new_slug, args.new_slug);
      const previous = firstValue(args.old_slug);
      return {
        category: 'DAO',
        title: next ? `Tribe link is now ${daoPathLabel(next)}` : item.title,
        detail: previous ? `Was ${daoPathLabel(previous)}` : undefined,
        // On the tribe's own site the tribe has no slug in its links: stay on the site.
        href: next ? (daoId === SITE_ROUTE_ID ? daoRoute(SITE_ROUTE_ID) : daoRoute(next)) : undefined
      };
    }
    case 'merklerootsetevent': {
      const round = firstValue(topics.round, args.round);
      return {
        category: 'Membership',
        title: `Claim round ${round ?? ''} opened`.replace('  ', ' '),
        detail: 'Members on the list can claim their tokens',
        href: claimsHref
      };
    }
    case 'slugreleased': {
      const slug = firstValue(topics.slug, args.slug);
      return {
        category: 'DAO',
        title: slug ? `The link ${daoPathLabel(slug)} was released` : 'The tribe’s reserved link was released',
        detail: 'The launch drive ended without a launch, so the link is free again.'
      };
    }
    case 'managerupgraded': {
      const version = firstValue(args.to_version);
      return {
        category: 'DAO',
        title: version ? `Manager upgraded to version ${version}` : 'Manager upgraded',
        detail: 'The Manager is the platform contract that creates tribes and approves upgrades.'
      };
    }
    case 'implementationrevoked':
      return {
        category: 'DAO',
        title: 'The platform revoked a contract release',
        detail: 'No contract can upgrade to it now. Contracts already running it keep running.'
      };
    case 'claimsrecovered':
      return {
        category: 'DAO',
        title: 'The launch drive’s claims contract moved to new code',
        detail: 'This follows a launch drive that ended without a launch.'
      };
    case 'profileupdated':
      return { category: 'DAO', title: 'Tribe profile updated' };
    default:
      return { category: 'DAO', title: item.title, detail: item.summary };
  }
}

/** Backwards-compatible one-line summary. */
export function formatActivitySummary(item: LinkableItem) {
  const formatted = formatActivity(item);
  return formatted.detail ? `${formatted.title} · ${formatted.detail}` : formatted.title;
}

/** "just now", "12m ago", "3h ago", "2d ago", then a date. */
/** An indexed timestamp (seconds, milliseconds, or ISO text) as a Date, or null. */
export function eventTime(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  const date = Number.isFinite(numeric)
    ? new Date(numeric > 1_000_000_000_000 ? numeric : numeric * 1000)
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function relativeTime(value: string | number | null, now = Date.now()) {
  const date = eventTime(value);
  if (!date) return '';
  const time = date.getTime();
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 7 * 86_400) return `${Math.floor(seconds / 86_400)}d ago`;
  return formatDate(date);
}
