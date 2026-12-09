import { keccak_256 } from '@noble/hashes/sha3.js';
import { nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';

import { knownAssetCode } from '@/lib/assets-config';
import { artworkAdditionTitle, mintTitle } from '@/lib/contract-call-labels';
import { parseProfile, plainSummary } from '@/lib/dao-profile';
import { formatDuration } from '@/lib/duration';
import { percentOfVotes } from '@/lib/fast-track';
import { MODULE_LABELS, moduleLabelInSentence } from '@/lib/module-updates';
import { isModuleKind, MODULE_COPY } from '@/lib/modules/kinds';
import { fastTrackDraftFrom } from '@/lib/proposal-actions/fast-track-actions';
import { gateText } from '@/lib/proposal-actions/gate-actions';
import { getActionHandler } from '@/lib/proposal-actions/registry';
import type {
  BuildContext,
  ProposalQueuedAction as RegisteredProposalQueuedAction
} from '@/lib/proposal-actions/types';
import { encodeSupportedCall, type ProposalEncodingContext } from '@/lib/proposal-supported-calls';
import { describeAuthNodes } from '@/lib/treasury-authorize';
import { formatVoteCount, votesWord } from '@/lib/vote-format';
import { typedProposalCallArgs } from '@/lib/xdr-json-scval';

export type ProposalCallArg = string | number | boolean | null | ProposalCallArg[] | { [key: string]: ProposalCallArg };

export type ProposalCallArgs = ProposalCallArg[][];
export type EncodedProposalCallArgs = xdr.ScVal[][];

export type ProposalActionType = RegisteredProposalQueuedAction['type'];
export type ProposalQueuedAction = RegisteredProposalQueuedAction;

export type ProposalCallVectors = {
  targets: string[];
  functions: string[];
  args: ProposalCallArgs;
};

// The fallback before migration 0019 (encodeIndexedProposalCallArgs): reads tagged indexed values.
// Delete with that fallback once 0019 is applied on every environment.
function unwrapScValLike(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => unwrapScValLike(item));
  }

  if (!value || typeof value !== 'object') {
    return value;
  }

  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length !== 1) {
    return Object.fromEntries(entries.map(([key, inner]) => [key, unwrapScValLike(inner)]));
  }

  const [key, inner] = entries[0];
  if (key === 'string' || key === 'symbol' || key === 'address' || key === 'bytes' || key === 'binary') {
    return unwrapScValLike(inner);
  }

  if (key === 'vec') {
    return unwrapScValLike(inner);
  }
  if (key === 'map') {
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) return unwrapScValLike(inner);
    if (!Array.isArray(inner)) throw new Error('Invalid indexed map.');
    const pairs = inner.map((entry) => {
      const pair = Array.isArray(entry) ? entry : [entry?.key, entry?.val ?? entry?.value];
      if (pair.length !== 2) throw new Error('Invalid indexed map entry.');
      const name = unwrapScValLike(pair[0]);
      if (typeof name !== 'string') throw new Error('Expected a string/symbol struct key.');
      return [name, unwrapScValLike(pair[1])] as const;
    });
    if (new Set(pairs.map(([name]) => name)).size !== pairs.length) throw new Error('Duplicate indexed map key.');
    return Object.fromEntries(pairs);
  }

  if (key === 'bool') {
    if (typeof inner !== 'boolean') throw new Error('Invalid indexed boolean.');
    return inner;
  }

  if (key === 'u32' || key === 'i32' || key === 'u64' || key === 'i64' || key === 'u128' || key === 'i128') {
    if (typeof inner === 'number' && !Number.isSafeInteger(inner)) throw new Error('Unsafe indexed integer.');
    return key === 'u32' || key === 'i32' ? Number(inner) : String(inner);
  }

  return { [key]: unwrapScValLike(inner) };
}

export function normalizeProposalCallArgs(value: ProposalCallArgs | unknown): ProposalCallArgs {
  const raw = Array.isArray(value) ? value : [];
  return raw.map((item) => {
    const decoded =
      typeof item === 'string'
        ? (() => {
            const trimmed = item.trim();
            if (
              (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
              (trimmed.startsWith('{') && trimmed.endsWith('}'))
            ) {
              try {
                return JSON.parse(trimmed) as unknown;
              } catch {
                return item;
              }
            }
            return item;
          })()
        : item;

    return Array.isArray(decoded)
      ? (unwrapScValLike(decoded) as ProposalCallArg[])
      : [unwrapScValLike(decoded) as ProposalCallArg];
  });
}

export function encodeProposalCallArgs(
  targets: string[],
  functions: string[],
  args: ProposalCallArgs | unknown,
  config: ProposalEncodingContext
): EncodedProposalCallArgs {
  const normalized = normalizeProposalCallArgs(args);
  if (!targets.length || targets.length !== functions.length || targets.length !== normalized.length)
    throw new Error('Invalid proposal call vector lengths.');
  return normalized.map((callArgs, i) => encodeSupportedCall(targets[i]!, functions[i]!, callArgs, config));
}

/**
 * An indexed proposal's calls as the chain hashed them. With the typed arguments (migration 0019)
 * every call is rebuilt exactly from them, whatever its callee. Without them (a database not yet
 * migrated) the previous path runs unchanged: the indexer's untyped values, untagged by
 * normalizeProposalCallArgs and typed from the callees' signatures (typeAuthNodes,
 * authorizedCallTypes in proposal-supported-calls.ts). That fallback, the untagging and the type
 * recovery can be deleted once 0019 is applied on every environment.
 */
export function encodeIndexedProposalCallArgs(
  detail: { targets: string[]; functions: string[]; args: ProposalCallArgs | unknown; argsTyped?: unknown },
  config: ProposalEncodingContext
): EncodedProposalCallArgs {
  if (detail.argsTyped === null || detail.argsTyped === undefined)
    return encodeProposalCallArgs(detail.targets, detail.functions, detail.args, config);
  if (!detail.targets.length || detail.targets.length !== detail.functions.length)
    throw new Error('Invalid proposal call vector lengths.');
  return typedProposalCallArgs(detail.argsTyped, detail.targets.length);
}

/** stellar_governance::governor::hash_proposal: three XDR values then raw description hash. */
export function proposalCallId(
  targets: string[],
  functions: string[],
  args: EncodedProposalCallArgs,
  descriptionHash: Uint8Array
): string {
  if (descriptionHash.length !== 32) throw new Error('Expected a 32-byte description hash.');
  const values = [
    nativeToScVal(targets, { type: 'address' }),
    nativeToScVal(functions, { type: 'symbol' }),
    xdr.ScVal.scvVec(args.map((call) => xdr.ScVal.scvVec(call)))
  ];
  return Buffer.from(
    keccak_256(Buffer.concat([...values.map((value) => Buffer.from(value.toXDR())), Buffer.from(descriptionHash)]))
  ).toString('hex');
}

export function buildMintProposalCall(
  recipient: string,
  tokenContractId: string,
  treasuryContractId: string
): {
  targets: string[];
  functions: string[];
  args: ProposalCallArgs;
} {
  return {
    targets: [tokenContractId],
    functions: ['mint'],
    args: [[treasuryContractId, recipient]]
  };
}

/** The action's name in the picker, composer queue and draft previews: its handler's label. */
export function getProposalActionLabel(type: ProposalActionType) {
  return getActionHandler(type).label;
}

function moduleLabel(module: unknown) {
  const key = String(module);
  return key in MODULE_LABELS ? moduleLabelInSentence(key as keyof typeof MODULE_LABELS) : key;
}

function moduleNoun(kind: unknown) {
  return isModuleKind(kind) ? MODULE_COPY[kind].noun : 'a module';
}

function profileSummary(raw: string) {
  const profile = parseProfile(raw);
  const parts = [profile.description ? `“${plainSummary(profile.description, 80)}”` : 'no description'];
  if (profile.links.length) parts.push(`${profile.links.length} ${profile.links.length === 1 ? 'link' : 'links'}`);
  if (profile.image) parts.push('an image');
  return parts.join(', ');
}

/** "1 day 2 hours" for a whole number of seconds; anything else as typed. */
function seconds(value: unknown) {
  const text = String(value ?? '');
  return /^\d+$/.test(text) ? formatDuration(Number(text), { style: 'long', maxUnits: 4 }) : `${text} seconds`;
}

/** The latest time a JavaScript Date can hold, in milliseconds (about the year 275760). */
const MAX_DATE_MS = 8.64e15;

/**
 * "4 Dec 2026, 12:30 UTC" for a unix time in seconds. Summaries can go into a proposal's text, which
 * every voter reads, so they use one fixed form rather than the reader's locale and time zone.
 * Null for a time a Date cannot hold: the contracts take any future u64, and such an end is no end
 * in practice, so the sentence says so instead of "Invalid Date".
 */
function utcDateTime(unixSeconds: unknown): string | null {
  const text = String(unixSeconds ?? '');
  if (!/^\d+$/.test(text)) return text;
  const ms = Number(text) * 1000;
  if (!Number.isFinite(ms) || ms > MAX_DATE_MS) return null;
  const formatted = new Date(ms).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC'
  });
  return `${formatted} UTC`;
}

/** "closing 4 Dec 2026, 12:30 UTC", or "with no closing date" for an end a Date cannot hold. */
function closingText(unixSeconds: unknown) {
  const date = utcDateTime(unixSeconds);
  return date === null ? 'with no closing date' : `closing ${date}`;
}

/** "GCLG…U6CO": enough to recognise a contract or account in a sentence. */
function shortId(value: unknown) {
  const text = String(value ?? '');
  return /^[GC][A-Z2-7]{55}$/.test(text) ? `${text.slice(0, 4)}…${text.slice(-4)}` : text;
}

/** "12.5%" for basis points; anything else as typed. */
function percentFromBps(value: unknown) {
  const text = String(value ?? '');
  return /^\d+$/.test(text) ? `${Number(text) / 100}%` : `${text} bps`;
}

export function getProposalActionSummary(action: ProposalQueuedAction) {
  if (action.type === 'set-token-metadata') return `Rename to ${action.name} (${action.symbol})`;
  if (action.type === 'change-dao-slug')
    return `Change link${action.previousSlug ? ` from /dao/${action.previousSlug}` : ''} to /dao/${action.slug}. The old link is freed immediately and keeps leading here only until another tribe takes it. If /dao/${action.slug} is taken before this runs, the proposal fails.`;
  if (action.type === 'transfer-dao-token')
    return `Give token #${action.tokenId} from the treasury to ${shortId(action.recipient)}`;
  if (action.type === 'open-claim-list')
    return `Open a claim list of ${action.total} tokens at ${action.price} base units each, ${closingText(action.expiresAt)}; the full list is at ${action.treeUri}`;
  if (action.type === 'change-mint-allowance')
    // Named when the step was made for a known module (a pool's grant names "the market").
    return `${action.direction === 'decrease' ? 'Lower' : 'Raise'} the mint allowance of ${action.moduleName || shortId(action.module || action.recipient)} by ${action.amount} tokens`;
  if (action.type === 'set-transfers-locked')
    return action.enabled
      ? 'Lock memberships: tokens move only by a sale from the tribe, by being given back to the tribe, or by a vote'
      : 'Unlock memberships: members can transfer and sell their tokens';
  if (action.type === 'set-members-only-delegation')
    return action.enabled ? 'Allow delegating votes to members only' : 'Allow delegating votes to anyone';
  if (action.type === 'set-dao-recovery')
    return action.enabled ? 'Turn DAO recovery on: a vote can move any membership' : 'Turn DAO recovery off';
  if (action.type === 'set-transfer-agent')
    return `${action.enabled === false ? 'Stop' : 'Let'} ${action.module || action.recipient} ${action.enabled === false ? 'moving' : 'move'} memberships with the member’s signature`;
  if (action.type === 'dao-transfer')
    return `Move token #${action.tokenId} to ${action.to || action.recipient} by DAO recovery`;
  if (action.type === 'approved-transfer')
    return `Move token #${action.tokenId} from ${action.from} to ${action.to || action.recipient} with the member’s approval`;
  if (action.type === 'add-artwork-properties')
    return `${artworkAdditionTitle(Array.isArray(action.names) ? action.names.length : 0, Array.isArray(action.items) ? action.items.length : 0)} (${action.ipfsGroup?.base_uri ?? 'IPFS directory unavailable'})`;
  if (action.type === 'upgrade-dao-module')
    return `Upgrade ${moduleLabel(action.module)} from release ${action.fromHash} to ${action.toHash}`;
  if (action.type === 'migrate-dao-module')
    return `Update storage for ${moduleLabel(action.module)} to the new release`;
  if (action.type === 'create-module')
    return `Deploy ${moduleNoun(action.kind)} as module number ${action.moduleNumber}, at ${action.address}`;
  if (action.type === 'register-module')
    return `Register ${moduleNoun(action.kind)} (${action.address}) with the membership token${action.nonVoting === false ? '' : '; it holds memberships without votes'}`;
  if (action.type === 'unregister-module')
    return `Remove ${moduleNoun(action.kind)} (${action.address}) from the tribe. Its mint allowance is cleared with it.`;
  if (action.type === 'return-listing')
    return `Return listed membership #${action.tokenId} to its seller, ending the listing (market ${action.address})`;
  if (action.type === 'recover-token')
    return `Send membership #${action.tokenId}, which ${moduleNoun(action.kind)} (${action.address}) holds but no sale records, to the treasury`;
  if (action.type === 'open-module')
    return action.kind === 'auction'
      ? `Start the first auction of ${action.address}`
      : `Open the market ${action.address}`;
  if (action.type === 'regenerate-token-traits') return `Seed traits for token #${action.tokenId}`;
  if (action.type === 'treasury-authorize')
    return `Authorise the next action: ${Array.isArray(action.nodes) ? describeAuthNodes(action.nodes).join('; ') : 'no nodes'}`;
  if (action.type === 'treasury-buy-listing')
    return `The treasury buys listed token #${action.tokenId} for at most ${action.maxPrice} base units`;
  if (action.type === 'set-artwork-renderer') return `${getProposalActionLabel(action.type)} to ${action.value}`;
  if (action.type === 'update-dao-profile')
    return `Replace the tribe profile (revision ${action.expectedSeq}) with: ${profileSummary(String(action.profile ?? ''))}`;
  if (action.type === 'set-voting-delay' || action.type === 'set-voting-period' || action.type === 'set-queue-delay')
    return `${getProposalActionLabel(action.type)} to ${seconds(action.value || action.amount)}`;
  if (action.type === 'veto-proposal')
    return `Veto ${action.title || `proposal ${shortId(action.proposalId)}`} (ID ${action.proposalId}), so it never runs`;
  if (action.type === 'set-fast-track') {
    if (action.mode === 'off') return 'Turn the fast track off: every proposal takes the full voting and queue times';
    const draft = fastTrackDraftFrom(action);
    return `Turn the fast track on: urgent proposals need ${percentOfVotes(draft.thresholdBps)} of all votes For to pass; voting opens ${seconds(draft.votingDelay)} after one is made and stays open ${seconds(draft.votingPeriod)}, and a passed one waits ${seconds(draft.queueDelay)} before it can run${draft.earlyDecision ? `; normal proposals that reach ${percentOfVotes(draft.thresholdBps)} pass early too` : ''}`;
  }
  if (action.type === 'set-vetoer') {
    if (action.mode === 'remove') return 'Remove the vetoer';
    const until = utcDateTime(action.until);
    return `Name ${action.vetoer || action.recipient} as the vetoer, ${until ? `able to veto until ${until}` : 'with no end date'}. It must accept the role`;
  }
  if (action.type === 'set-proposal-threshold') {
    // The value is in the vote source's units; an NQG tribe's draft carries its decimals to read in votes.
    const raw = String(action.value || action.amount);
    const decimals = typeof action.voteDecimals === 'number' ? action.voteDecimals : 0;
    const votes = /^\d+$/.test(raw) ? formatVoteCount(BigInt(raw), decimals) : raw;
    return `Require ${votes} ${votesWord(votes)} to make a proposal`;
  }
  if (action.type === 'set-quorum-bps' || action.type === 'set-marketplace-secondary-fee')
    return `${getProposalActionLabel(action.type)} to ${percentFromBps(action.value || action.amount)}`;
  if (
    action.type === 'pause-auction' ||
    action.type === 'unpause-auction' ||
    action.type === 'pause-marketplace' ||
    action.type === 'unpause-marketplace' ||
    action.type === 'cancel-auction'
  ) {
    return getProposalActionLabel(action.type);
  }
  if (action.type === 'set-auction-reserve-price') {
    const unit = action.assetCode ? ` ${action.assetCode}` : '';
    return `${getProposalActionLabel(action.type)} to ${action.reservePrice || action.amount}${unit}`;
  }
  if (action.type === 'set-auction-duration')
    return `${getProposalActionLabel(action.type)} to ${seconds(action.value || action.amount)}`;
  // "Change how much time a late bid adds to 5 minutes" reads two ways.
  if (action.type === 'set-auction-time-buffer') return `Make a late bid add ${seconds(action.value || action.amount)}`;
  if (action.type === 'set-auction-payment-token' || action.type === 'set-marketplace-payment-token') {
    // BUG-W09-1: "to USDC", not the asset's contract id, when the asset is a known one.
    const asset = action.paymentToken || action.recipient;
    return `${getProposalActionLabel(action.type)} to ${knownAssetCode(asset) ?? asset}`;
  }
  if (action.type === 'set-auction-min-bid-increment')
    return `${getProposalActionLabel(action.type)} to ${action.value || action.amount}%`;
  if (action.type === 'open-pool') {
    // The price with its asset and the sales limit too: members vote on all of it (BUG-W11-4).
    const code = knownAssetCode(action.asset);
    const price = code ? `${action.price} ${code}` : `${action.price} of asset ${action.asset}`;
    return `${getProposalActionLabel(action.type)}: ${action.size} tokens at ${price} each, at most ${action.maxPerBuyer} per wallet and ${action.maxSoldPerPeriod} sold every ${action.periodHours}h, ${closingText(action.expiresAt)}${action.gateKind && action.gateKind !== 'open' ? `, open to ${gateText(action)}` : ''}`;
  }
  if (action.type === 'close-pool') return `Close pool #${action.poolId}`;
  if (action.type === 'set-bid-gate') return `Let ${gateText(action)} bid in the auction`;
  if (action.type === 'set-pool-gate') return `Let ${gateText(action)} buy from pool #${action.poolId}`;
  if (action.type === 'set-resale-gate') return `Let ${gateText(action)} buy resales`;
  if (action.type === 'close-claim-list') {
    const id = String(action.listId ?? '');
    const name = /^\d+$/.test(id) ? `claim list ${Number(id) + 1} (list ID ${id})` : `claim list ${id}`;
    return `Close ${name} now: claims on it stop, and its unclaimed tokens can no longer be minted from it`;
  }
  if (action.type === 'restage-nqg-round')
    return 'Copy NQG’s current round again, dropping any copy in progress. It counts once it is brought in and its wait has passed';
  if (action.type === 'set-nqg-source')
    return `Copy later NQG rounds from ${shortId(action.source)}, dropping any copy in progress`;
  if (action.type === 'set-nqg-activation-delay')
    return `Make new NQG scores count ${seconds(action.value || action.amount)} after they are copied`;
  if (action.type === 'abandon-nqg-round') return `Drop copy ${action.epoch} of NQG scores before it counts`;
  if (action.type === 'reinstate-nqg-round')
    return `Make copy ${action.epoch} of NQG scores count again, for proposals made from then on`;
  if (action.type === 'sweep-pool') return `Move pool #${action.poolId}’s unsold tokens to the treasury`;
  if (action.type === 'batch-mint-governance-token') {
    if (Array.isArray(action.allocations) && action.allocations.length) {
      const complete = action.allocations.every(
        (row) =>
          typeof row?.recipient === 'string' &&
          row.recipient.trim().length > 0 &&
          typeof row?.amount === 'string' &&
          /^\d+$/.test(row.amount.trim()) &&
          BigInt(row.amount) > 0n
      );
      if (!complete) return 'Mint membership tokens (check recipients and amounts)';
      return mintTitle(
        action.allocations.map((row: { recipient: string; amount: string }) => ({
          recipient: row.recipient,
          amount: BigInt(row.amount)
        }))
      );
    }
    return /^\d+$/.test(String(action.amount))
      ? mintTitle([{ recipient: action.recipient, amount: BigInt(action.amount) }], shortId)
      : `Mint ${action.amount} membership tokens to ${shortId(action.recipient)}`;
  }
  if (action.type === 'mint-governance-token') return mintTitle([{ recipient: action.recipient, amount: 1n }], shortId);
  if (action.type === 'transfer-sac-token') {
    return `Send ${action.amount} ${action.assetCode || 'tokens'} to ${shortId(action.recipient)}`;
  }
  return `${getProposalActionLabel(action.type)} to ${action.recipient}`;
}

export function buildProposalCallVectors(
  actions: ProposalQueuedAction[],
  tokenContractId: string,
  treasuryContractId: string,
  config?: BuildContext['config']
): ProposalCallVectors {
  const buildContext: BuildContext = {
    config: config ?? ({} as BuildContext['config']),
    governorContractId: config?.governorContractId ?? '',
    tokenContractId,
    treasuryAddress: treasuryContractId
  };

  const calls = actions.map((action) => {
    const handler = getActionHandler(action.type as RegisteredProposalQueuedAction['type']);
    return handler.buildCallVector(handler.deserialize(action), buildContext);
  });

  return {
    targets: calls.map((call) => call.target),
    functions: calls.map((call) => call.function),
    args: calls.map((call) => call.args)
  };
}
