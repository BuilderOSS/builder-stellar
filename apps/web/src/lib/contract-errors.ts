/**
 * Contract error code -> user message mapping.
 *
 * Every project contract error code is unique: each crate owns a block of 100 codes in
 * 7000-7999 (common 7000, manager 7100, token 7200, metadata 7300, auction 7400, governor 7500,
 * treasury 7600, marketplace 7700, minter 7800: the ClaimMinter, nqg-votes 7900: a tribe's NQG vote source),
 * outside every OpenZeppelin range. A code
 * therefore identifies its contract on its own, even when it surfaces through a cross-contract
 * call. The OpenZeppelin codes users commonly hit (governor lifecycle, pausable) are included.
 * Source of truth: contracts/*\/src/{error,errors}.rs and contracts/common/src/error.rs.
 */
export type ContractName =
  'manager' | 'token' | 'governor' | 'treasury' | 'auction' | 'marketplace' | 'metadata' | 'minter' | 'nqgVotes';

/** Error-code block owned by each contract (common errors live in 7000-7099). */
export const ERROR_CODE_BLOCKS: Record<ContractName | 'common', number> = {
  common: 7000,
  manager: 7100,
  token: 7200,
  metadata: 7300,
  auction: 7400,
  governor: 7500,
  treasury: 7600,
  marketplace: 7700,
  minter: 7800,
  nqgVotes: 7900
};

/**
 * OpenZeppelin governor library messages, by offset from the library's first code: 4200 since
 * OpenZeppelin v0.8.0 (Governor 0.7.0), 5000 before it. A tribe keeps the older numbering until
 * it upgrades its Governor, so both are listed.
 */
function governorLibraryErrors(base: number): Record<number, string> {
  const messages: Record<number, string> = {
    0: 'Proposal not found.',
    1: 'An identical proposal already exists. Change the title or description, or open the existing one.',
    2: 'You don’t have enough votes to make a proposal.',
    // The composer prevents these; they stay as a fallback.
    3: 'A proposal needs at least one action, and each action needs a contract, a function and its arguments.',
    4: 'A proposal needs at least one action, and each action needs a contract, a function and its arguments.',
    5: 'Voting is not open for this proposal. It may have closed early when For reached the fast-track threshold.',
    // Governor.queue raises it both for a proposal that didn't pass and for one already queued.
    6: 'This proposal can’t be queued: it didn’t pass, or it’s already queued. Refresh to see where it stands.',
    7: 'This proposal is not queued (or it expired).',
    8: 'This proposal has already been executed.',
    9: 'Only the person who made a proposal can cancel it, and only before voting closes and before anyone has voted.',
    16: 'You have already voted on this proposal.',
    17: 'That vote type isn’t valid.',
    21: 'The proposal description is too long.'
  };
  return Object.fromEntries(Object.entries(messages).map(([offset, message]) => [base + Number(offset), message]));
}

const ERRORS: Record<number, string> = {
  // common
  7001: 'The tribe has not launched yet.',
  7002: 'This module has already been launched.',
  7003: 'Manager is not set on this contract.',
  7004: 'Current implementation hash is not set.',
  7005: 'Implementation hash mismatch.',
  7006: 'This upgrade has not been approved by the manager.',
  7007: 'Implementation not found.',
  7008: 'The module admin is not set.',
  7009: 'The Manager version is not set.',
  7010: 'Treasury is not set on this contract.',
  7011: 'Governor is not set on this contract.',
  7012: 'The contract storage is already up to date.',
  7013: 'Storage version is not set.',
  7014: 'This contract’s stored data is too old for the code to migrate in one step; upgrade through each release in turn.',
  // manager
  7101: 'The implementation is registered under a different module name, or a recovery target is not a ClaimMinter release.',
  7102: 'Invalid manager version or hash.',
  7103: 'Implementation not found or revoked.',
  7104: 'Implementation already revoked.',
  7105: 'This upgrade path is not allowed (it must stay within one module, move to an active version, and change the code).',
  7106: 'Manager admin is not set.',
  7107: 'There is no pending admin transfer.',
  7109: 'An implementation is already registered for this WASM hash.',
  7111: 'Creating tribes and modules, opening launch drives, launching, and changing links are paused on this platform.',
  7112: 'The auction reserve price is too low.',
  7113: 'Quorum must be between 0.01% and 50%.',
  7114: 'Auction duration must be between 5 minutes and 30 days.',
  7115: 'Auction time buffer must be between 60 and 86,400 seconds (1 minute to 1 day).',
  7116: 'A text field is too long (at most 256 bytes; accented letters and emoji count as more than one byte).',
  7117: 'A required text field is empty.',
  7118: 'Voting delay, voting period and queue delay must each be between 300 and 2,592,000 seconds.',
  7119: 'Proposal threshold must be at least 1 vote.',
  7120: 'Nothing can vote yet: mint founder tokens to holders (not the Treasury), or bring in voting power for the vote source, before launching.',
  7121: 'A module runs a revoked or unregistered implementation; upgrade it before launching.',
  7122: 'Links use 4-63 lowercase letters, numbers or single hyphens, not at the start or end.',
  7123: 'Another tribe has this link, or a launch drive has reserved it. Choose another.',
  7124: 'The factory has no current implementations configured.',
  7125: 'The market fee can be at most 25%.',
  7126: 'The launch admin no longer administers the token.',
  7127: 'This tribe can’t be found, or it has already launched.',
  7128: 'No tribe holds this link, or it was already freed.',
  7129: 'This is already your link.',
  7130: 'The upgrade notice has not passed yet.',
  7131: 'An upgrade can only move to the announced latest implementation.',
  7132: 'A module’s payment asset changed since the tribe was created; change it back before launching.',
  7133: 'Each module kind can be created at most once.',
  7134: 'A module of this kind was created since this was prepared; review and try again.',
  7135: 'This tribe has no claims module.',
  7136: 'This tribe already ran an assurance drive.',
  7137: 'An assurance deadline can be at most 90 days away.',
  7138: 'This tribe is in an assurance drive: its link is reserved and fixed.',
  7139: 'This tribe has no assurance drive.',
  7140: 'The assurance drive has not reached its number of members yet.',
  7141: 'The assurance drive passed its deadline without launching: it ends in refunds.',
  7142: 'The assurance drive has not failed.',
  7143: 'A transfer agent must be a module this tribe is created with.',
  7144: 'That vote source is not one the platform has approved, or its approval was withdrawn.',
  7145: 'That contract does not answer as a vote source.',
  7146: 'A payment asset must be a Stellar asset contract.',
  7147: 'The platform is finishing an upgrade. Try again shortly.',
  7148: 'The claims module runs code the platform does not deploy now, so the drive can’t open. Upgrade it to the current release first.',
  7149: 'That vote source gives votes only to members of a different tribe’s token.',
  7150: 'That vote source needs a membership token with transfers locked. Turn on locked transfers first.',
  7151: 'The NQG settings are out of range: the wait must be at least the voting delay, voting period and safety delay together plus 1 day, and at most 30 days; or the NQG contract did not answer.',
  7152: 'The upgrade notice must be at most 30 days, and at least 7 days on the public network.',
  7153: 'This upgrade path is not approved, so there is no approval to withdraw.',
  7154: 'The drive would end before the NQG scores could take effect, so the tribe could never launch. Make the drive more than a day longer than the NQG activation delay, or activate the first scores first.',
  7155: 'The fast track settings are out of range: a threshold above 50% and at most 100%, notice and voting 5 minutes to 30 days, safety delay 1 hour to 30 days.',
  7201: 'This module may not mint.',
  7202: 'Invalid token input.',
  7203: 'The treasury given isn’t this tribe’s treasury.',
  // 7204 and 7206 were retired with the shared Minter (contracts/token/src/error.rs); never reused.
  7205: 'Batch too large for one transaction: mint at most 43 tokens to one recipient, fewer when spread over several (18 recipients with one token each).',
  7207: 'Names and symbols may not contain quotes, backslashes, control characters, or text-direction characters.',
  7208: 'The token has no metadata contract address.',
  7209: 'That address is not one of this tribe’s modules.',
  7210: 'Only deployed contracts can be modules.',
  7211: 'A module kind is auction, marketplace, claims, circle or custom_<name>, and an auction or market must hold memberships without votes.',
  7212: 'Another module already has this kind.',
  7213: 'This module is already registered.',
  7214: 'This tribe already has the most modules allowed.',
  7215: 'This module has used its whole mint allowance.',
  7216: 'Memberships are locked: tokens move only by sale, by being given to the tribe, or by a vote.',
  7217: 'That setting already has this value.',
  7218: 'DAO recovery is off: turn it on in the same proposal first.',
  7219: 'This module is not a transfer agent.',
  7220: 'A DAO transfer cannot move tokens held by a module.',
  7221: 'Votes can be delegated only to members of this tribe, never to the Treasury or a module that holds memberships without votes.',
  7222: 'This module still holds memberships, so it can’t be removed yet: empty it first.',
  7223: 'The tribe’s membership token is finishing an upgrade. Until it is done, only an upgrade proposal can change it.',
  7224: 'This module takes memberships only through its own actions, such as a listing on the market, or from the auction or the market. List the membership or send it to the tribe instead.',
  7225: 'Modules can’t be added or removed while a launch drive is open; they can change again after launch.',
  7226: 'The tribe Treasury can’t be registered as a module.',
  // metadata
  7301: 'Metadata is not initialised.',
  7302: 'The treasury given isn’t this tribe’s treasury.',
  7303: 'At least one property and item is required.',
  7304: 'A property has no items.',
  7305: 'Too many properties (at most 16).',
  7306: 'Invalid property selected.',
  7307: 'No properties have been added.',
  7308: 'Too many items in one call: add at most 30 items per transaction.',
  7309: 'Page limit too high: request at most 50 items per page.',
  7310: 'That token has not been minted.',
  7311: 'Artwork for this token is already seeded.',
  7312: 'Text is too long: names are at most 64 bytes and other settings at most 256 bytes.',
  7313: 'A name or address has a character the contract does not accept (quotes, backslashes, control or text-direction characters), the renderer does not start with https:// or http://, or the artwork directory does not start with ipfs://.',
  7314: 'Too many image folders: at most 64 per collection.',
  7315: 'This property has reached its item limit.',
  7316: 'The profile must be 1 to 4,096 bytes.',
  7317: 'The profile changed since this was prepared: another update landed first. Review the current profile and propose again.',
  7318: 'This token’s description is too long to build onchain.',
  7319: 'This token has no artwork traits yet; the tribe can seed it from Manage → Artwork.',
  7320: 'The tribe’s artwork and profile contract is finishing an upgrade. Until it is done, only an upgrade proposal can change it.',
  // auction
  7401: 'That token isn’t the one in this auction. Refresh the auction and try again.',
  7402: 'The auction is over.',
  7403: 'The auction has not started.',
  7404: 'The auction is still active.',
  7405: 'The auction is already settled.',
  7406: 'The bid is below the reserve price.',
  7407: 'The bid is below the minimum next bid.',
  7408: 'Invalid auction configuration.',
  7409: 'The auction has not been launched.',
  7410: 'This bid can’t be placed. Refresh the auction and try again.',
  7411: 'This bid can’t be placed. Refresh the auction and try again.',
  7412: 'This bid can’t be placed. Refresh the auction and try again.',
  7413: 'The auction is not initialised.',
  7414: 'The treasury given isn’t this tribe’s treasury.',
  // 7415 (PaymentTokenMismatch) is retired: the Manager checks payment assets at launch (7132).
  7416: 'There is no pending refund for this address.',
  7417: 'Auction time buffer must be between 60 and 86,400 seconds.',
  7418: 'A bid comment can be at most 1,024 bytes.',
  7419: 'The auction’s payment asset must be a Stellar asset contract.',
  7420: 'That token is in the running auction: settle or cancel the auction first.',
  7421: 'The tribe’s auction is finishing an upgrade. Until it is done, only an upgrade proposal can change it.',
  7422: 'Bidding is open to members only, and this wallet holds no membership.',
  7423: 'Bidding is open to invited wallets, and this wallet is not on the list.',
  7424: 'The invite list needs a root and an ipfs:// link to the published list.',
  // governor
  7501: 'Queue delay must be at least 300 seconds.',
  7502: 'Proposal threshold must be at least 1 vote and cannot exceed the current voting supply.',
  7503: 'Quorum must be between 0.01% and 50%.',
  7504: 'Voting delay must be at least 300 seconds.',
  7505: 'Voting period must be at least 300 seconds.',
  7506: 'The treasury given isn’t this tribe’s treasury.',
  7507: 'Proposals are executed through the Treasury, not the Governor.',
  7508: 'A proposal can have at most 20 actions.',
  7509: 'Voting delay cannot exceed 30 days.',
  7510: 'Voting period cannot exceed 30 days.',
  7511: 'The safety delay cannot be more than 30 days.',
  7512: 'You had no votes when this proposal was made, or no longer hold them, so you can’t vote on it. The Treasury cannot vote.',
  7513: 'This proposal is queued but its execution time has not arrived yet.',
  7514: 'A comment cannot be empty.',
  7515: 'A comment can be at most 8,192 bytes.',
  7516: 'A proposal action cannot call the Governor’s consume.',
  7517: 'The proposal mints more than one execution can record. Split the mints over several proposals.',
  7518: 'The tribe is finishing an upgrade. Until it is done, only upgrade proposals can be made or run.',
  7519: 'This proposal’s description ends with #proposer= and another address. Only that address can submit it.',
  7520: 'This tribe has no vetoer.',
  7521: 'The vetoer’s end date has passed, so it can no longer veto.',
  7522: 'This proposal can no longer be vetoed: it has already run, did not pass, expired, or was cancelled.',
  7523: 'The vetoer’s end date is required, must be in the future, and at most a year away.',
  7524: 'No vetoer is waiting to accept the role.',
  7525: 'Only the vetoer, or the tribe by vote, can veto a proposal.',
  7526: 'The tribe’s fast track is off, so this proposal can’t be urgent. Refresh, then submit it as a normal proposal.',
  7527: 'The fast-track threshold must be more than 50% and at most 100% of all votes.',
  7528: 'A fast-track timing is out of range: notice and voting 5 minutes to 30 days, safety delay 1 hour to 30 days.',
  7529: 'This proposal can’t run: it vetoes a proposal or names a vetoer, and it was made as a normal proposal while the fast track was on. It will expire. To try again, make a new urgent proposal.',
  7530: 'This proposal can’t run: while the fast track is on, vetoing a proposal or naming a vetoer needs the fast-track threshold, and this proposal didn’t reach it. It will expire. To try again, make a new urgent proposal.',
  7531: 'An urgent proposal must end with #proposer= and your address. The app adds it for you.',
  // treasury
  7601: 'The treasury given isn’t this tribe’s treasury.',
  7602: 'A proposal can call the Treasury itself only to upgrade or migrate it.',
  7603: 'Invalid arguments for a Treasury self-call.',
  7604: 'This proposal’s actions are malformed: each needs a contract, a function and its arguments.',
  7605: 'An authorise action is malformed, too large, repeated, or not followed by the call it applies to.',
  7606: 'A proposal action or authorise action cannot call the Governor’s consume.',
  7607: 'The tribe is finishing an upgrade. Until it is done, only upgrade proposals can be made or run.',
  // marketplace
  7701: 'The market is not set up yet.',
  7702: 'Invalid price.',
  7703: 'The end time must be in the future, and a listing can run for at most 180 days.',
  7704: 'A listing already exists.',
  7705: 'Listing not found.',
  7706: 'This listing has ended.',
  7707: 'Listing is still active.',
  7708: 'Only the seller can do this.',
  7709: 'The fee can be at most 25%.',
  7710: 'The amount is too large to record.',
  7711: 'The treasury given isn’t this tribe’s treasury.',
  7712: 'The payment asset changed; review the listing terms and try again.',
  7713: 'The market is paused.',
  7714: 'The market fee increased above what you approved; review and try again.',
  7715: 'The price is higher than the maximum you approved.',
  7716: 'A comment cannot be empty.',
  7717: 'A listing comment can be at most 1,024 bytes.',
  7718: 'Grant the market a mint allowance for the pool size first.',
  7719: 'Pool not found.',
  7720: 'This pool is closed or expired.',
  7721: 'You bought the most this pool allows per buyer.',
  7722: 'This pool sold its limit for now; try again later.',
  7723: 'That token is no longer in this pool; pick another.',
  7724: 'Too many pools are open: close and sweep one first.',
  7725: 'Close the pool before sweeping it, and sweep every pool before recovering a token.',
  7726: 'Pool size, buyer cap, sales rate and period must all be above zero.',
  7727: 'This pool is fully stocked.',
  7728: 'The market’s payment asset must be a Stellar asset contract.',
  7729: 'Pause the market first.',
  7730: 'The tribe’s market is finishing an upgrade. Until it is done, only an upgrade proposal can change it.',
  7731: 'This sale is open to members only, and this wallet holds no membership.',
  7732: 'This sale is open to invited wallets, and this wallet is not on the list.',
  7733: 'The invite list needs a root and an ipfs:// link to the published list.',
  // minter
  7801: 'Claim at least one token, and lists hold at least one.',
  7803: 'One claim mints at most 43 tokens; claim the rest in another transaction.',
  7807: 'You already claimed your whole allocation on this list.',
  7808: 'This proof does not match your address, amount and the list.',
  7809: 'The price overflows.',
  7810: 'The token has not been launched yet.',
  7812: 'The claim list address must be an ipfs:// link of at most 256 bytes.',
  7815: 'This claim list does not exist.',
  7816: 'This claim list has expired.',
  7817: 'This claim list is sold out.',
  7818: 'The list price is above the price you agreed to.',
  7819: 'This assurance drive failed: it only refunds now.',
  7820: 'This list is not an assurance drive, or the claims module has no launch drive to recover.',
  7821: 'Assurance drives open before launch only.',
  7822: 'This tribe already has its assurance drive.',
  7823: 'Refunds, and a recovery of the claims code, open only once the assurance drive has failed.',
  7824: 'Nothing of yours is in escrow on this list.',
  7825: 'The assurance threshold must be from 1 to the list total, and its deadline after now and before the list expires.',
  7826: 'Add the artwork before opening a claim list before launch.',
  7827: 'A list opened before launch must use the claims payment asset.',
  7828: 'A price cannot be negative.',
  7829: 'A list must expire in the future.',
  7830: 'The treasury given isn’t this tribe’s treasury.',
  7831: 'The tribe’s claims module is finishing an upgrade. Until it is done, only an upgrade proposal can change it.',
  7832: 'The claims code can be replaced only once a failed drive’s deadline is more than 7 days past, so members have time to take their payments back.',
  7833: 'The launch drive has not met its goal before its deadline, so the tribe can’t launch and the held payments stay with the claims module.',
  7834: 'This claim list is paused during the launch drive. Claim once the tribe launches.',
  7835: 'A claim list needs a real list root, not all zeros.',
  7836: 'A claim list with a price must use a Stellar asset.',
  // nqg-votes (a tribe's NQG vote source)
  7901: 'A vote count was read for the current or a future ledger.',
  7902: 'The NQG vote source allows at most 18 decimal places.',
  7903: 'The wait before new scores count must be between 1 day and 30 days.',
  7904: 'A copy of scores is already in progress. Continue it, or finish or drop it before copying another round.',
  7905: 'That copy is not the one in progress: it may have counted already, or been dropped. Refresh and try again.',
  7906: 'That step doesn’t fit where the copy stands. Refresh to continue from the right step.',
  7907: 'NQG’s current round is not newer than the round that counts now, so the tribe is up to date.',
  7908: 'NQG hasn’t published scores for its current round, or didn’t answer. Try again once the round is calculated.',
  7909: 'NQG changed its round or its scores while they were being copied. Drop this copy and start again.',
  7910: 'NQG’s current round has no scores. Try again once NQG publishes a round with scores.',
  7911: 'A step holds too many accounts, or none. Use smaller batches.',
  7912: 'Memberships are not locked, so scores cannot be copied, made to count, or restored. Lock memberships by a vote first.',
  7913: 'An NQG score or the total of scores is too large to record.',
  7914: 'The wait before these scores count hasn’t passed yet. Come back at the time shown.',
  7915: 'No member has voting power in this copy, so it can never count. Drop it, mint memberships to scored accounts, and copy again.',
  7916: 'Only the tribe can drop a copy while NQG still matches it.',
  7917: 'Votes cannot be delegated in a tribe that votes with NQG scores. Each member votes with their own score.',
  7918: 'Other scores already started to count in this ledger. Try again a few seconds later.',
  7919: 'That round cannot be restored: it never counted, or it counts now.',
  // OpenZeppelin (shared library codes)
  1000: 'This contract is paused.',
  1001: 'This contract is not paused.',
  ...governorLibraryErrors(4200),
  // Governors before 0.7.0 run OpenZeppelin before v0.8.0, which numbered these from 5000.
  ...governorLibraryErrors(5000)
};

/** Contract that owns `code`, or undefined for OpenZeppelin and unknown codes. */
export function contractForErrorCode(code: number): ContractName | 'common' | undefined {
  for (const [name, block] of Object.entries(ERROR_CODE_BLOCKS)) {
    if (code > block && code < block + 100) return name as ContractName | 'common';
  }
  return undefined;
}

/**
 * Message for `code`. Codes are unique across contracts, so the code alone names the error; `contract`
 * (the contract the app called) is kept for callers but never filters. A call often fails inside
 * another contract: `treasury.execute` runs a proposal's actions, so its failures carry the Token's,
 * the Auction's, or the Governor's codes (7529 and 7530 only ever arrive that way).
 */
export function getContractErrorMessage(_contract: ContractName | undefined, code: number): string | undefined {
  return ERRORS[code];
}

/** Extracts N from "Error(Contract, #N)" (Soroban host error text), or null. */
export function parseContractErrorCode(error: unknown): number | null {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const match = text.match(/Error\(Contract,\s*#(\d+)\)/);
  return match ? Number(match[1]) : null;
}

/**
 * Human-readable message for a failed contract call. Returns undefined when the error is not a
 * recognised contract error.
 */
export function describeContractError(error: unknown, contract?: ContractName): string | undefined {
  const code = parseContractErrorCode(error);
  if (code === null) return undefined;
  const message = getContractErrorMessage(contract, code);
  return message ? `${message} (code ${code})` : undefined;
}
