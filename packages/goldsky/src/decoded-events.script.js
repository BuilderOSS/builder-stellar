function invoke(data) {
  try {
    if (!data) return null;

    function toCanonical(name) {
      return name.charAt(0).toUpperCase() + name.slice(1).replace(/_([a-z])/g, function (_, c) { return c.toUpperCase(); });
    }

    // PostgreSQL jsonb refuses U+0000, and a profile, comment or description is
    // free text no contract filters, so one NUL would make every view that reads
    // the row raise. Replace it with U+FFFD before the text reaches the sink.
    function text(value) {
      return String(value).replace(/\u0000/g, '\uFFFD');
    }

    // XDR-JSON writes a contract String with escape-bytes (stellar-xdr StringM): printable ASCII
    // as is, a backslash as \\, the bytes 0, 9, 10 and 13 as \0 \t \n \r, and every other byte as
    // \xNN, so each byte of a non-ASCII character is escaped on its own. Read it back to the
    // exact text the contract stored: a proposal's ID hashes its description, and a description
    // indexed with its backslashes doubled no longer reproduces it.
    function unescapeBytes(value) {
      var s = String(value);
      if (s.indexOf('\\') === -1) return s;
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        // Escaped text is printable ASCII only; anything else was never escaped, so leave it.
        if (c < 0x20 || c > 0x7e) return s;
        if (c !== 0x5c) { bytes.push(c); continue; }
        var next = s.charAt(i + 1);
        if (next === 'x') {
          var hex = s.substr(i + 2, 2);
          if (!/^[0-9a-fA-F]{2}$/.test(hex)) return s;
          bytes.push(parseInt(hex, 16));
          i += 3;
        } else {
          var simple = { '\\': 0x5c, '0': 0, 't': 9, 'n': 10, 'r': 13 }[next];
          if (simple === undefined) return s;
          bytes.push(simple);
          i += 1;
        }
      }
      return utf8(bytes);
    }

    // UTF-8 bytes to text; a malformed sequence reads as U+FFFD, as TextDecoder would.
    function utf8(bytes) {
      var out = '';
      var i = 0;
      while (i < bytes.length) {
        var b = bytes[i];
        var extra = b < 0x80 ? 0 : b >= 0xc2 && b <= 0xdf ? 1 : b >= 0xe0 && b <= 0xef ? 2 : b >= 0xf0 && b <= 0xf4 ? 3 : -1;
        var code = extra === 0 ? b : extra === 1 ? b & 0x1f : extra === 2 ? b & 0x0f : b & 0x07;
        var ok = extra >= 0 && i + extra < bytes.length;
        for (var k = 1; ok && k <= extra; k += 1) {
          var cont = bytes[i + k];
          if ((cont & 0xc0) !== 0x80) ok = false;
          else code = (code << 6) | (cont & 0x3f);
        }
        var min = [0, 0x80, 0x800, 0x10000][extra];
        if (!ok || code < min || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
          out += '\uFFFD';
          i += 1;
          continue;
        }
        if (code > 0xffff) {
          code -= 0x10000;
          out += String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff));
        } else out += String.fromCharCode(code);
        i += extra + 1;
      }
      return out;
    }

    function native(value) {
      if (value === null || value === undefined || value === 'void') return null;
      if (typeof value === 'string') return text(value);
      if (typeof value !== 'object') return value;
      if (value.symbol !== undefined) return text(value.symbol);
      if (value.address !== undefined) return String(value.address);
      if (value.string !== undefined) return text(unescapeBytes(value.string));
      var scalar = ['u32', 'i32', 'u64', 'i64', 'u128', 'i128', 'u256', 'i256', 'bytes', 'bool'];
      for (var i = 0; i < scalar.length; i += 1) {
        if (value[scalar[i]] !== undefined) return scalar[i].match(/^[ui](64|128|256)$/) ? String(value[scalar[i]]) : value[scalar[i]];
      }
      if (Array.isArray(value.vec)) return value.vec.map(native);
      if (Array.isArray(value.map)) {
        var out = {};
        value.map.forEach(function (entry) { if (entry && entry.key !== undefined) out[String(native(entry.key))] = native(entry.val); });
        return out;
      }
      return value;
    }

    function json(value) {
      if (typeof value !== 'string') return value;
      try { return JSON.parse(value); } catch (e) {
        console.error('JSON parse error:', e.message, 'value:', String(value).substring(0, 100));
        return null;
      }
    }

    var rawTopics = json(data.topics);
    var rawData = json(data.data);
    if (!Array.isArray(rawTopics) || rawTopics.length === 0) {
      console.error('Invalid topics for event:', data.event_id);
      return null;
    }

  var values = rawTopics.map(native);
  var eventName = String(values[0]);
  var topicValues = values.slice(1);
  // Topic names mirror the on-chain topic order after the event-name symbol.
  // They are generated from contracts/*/src/events.rs plus the OpenZeppelin
  // library events our contracts emit; test/contract-alignment.test.mjs fails
  // if this map drifts. An event this map does not name (an external module's
  // own events) is decoded positionally: topic_0.., and arg_0.. for vec data.
  var topicNames = {
    // Manager
    ManagerInitialized: ['admin'], ImplementationRegistered: ['wasm_hash'], UpgradeApproved: ['from_hash', 'to_hash'],
    ImplementationRevoked: ['wasm_hash'], DaoCreated: ['token_address', 'deployer', 'launch_admin'], FactoryPaused: [], FactoryUnpaused: [],
    DaoLaunched: ['token_address'], CurrentImplementationsUpdated: [], ManagerUpgraded: ['from_hash', 'to_hash'],
    // An approved upgrade path withdrawn (revoke_upgrade), and a failed drive's ClaimMinter recovered.
    UpgradeApprovalRevoked: ['from_hash', 'to_hash'], ClaimsRecovered: ['token_address'],
    // Membership models: a module deployed into a pending DAO, an assurance drive opened (its
    // slug reserved) and a failed drive's slug released.
    ModuleCreated: ['token_address', 'kind'], AssuranceOpened: ['token_address'], SlugReleased: ['token_address', 'slug'],
    // A vote source approved (or withdrawn) for new DAOs (docs/designs/governance-adapter.md).
    VoteSourceApproved: ['source'],
    // NQG: the Manager deploys a tribe's NQG adapter at create_dao, from the code it set current.
    NqgVotesDeployed: ['token_address'], CurrentNqgVotesUpdated: [],
    // NQG vote adapter (contracts/nqg-votes): one per NQG tribe, copying NQG rounds in epochs.
    EpochOpened: ['epoch'], EpochStaged: ['epoch'], EpochActivated: ['epoch'], EpochReinstated: ['epoch'],
    EpochAbandoned: ['epoch'], EpochPruned: ['epoch'], SourceSet: [], ActivationDelaySet: [],
    // AdminChanged is emitted by the Manager (its own admin handover) and, with the same shape,
    // by every DAO module at launch (contracts/common/src/admin.rs: launch admin -> Treasury).
    AdminProposed: ['current_admin', 'proposed_admin'], AdminProposalCancelled: ['current_admin', 'cancelled_admin'], AdminChanged: ['old_admin', 'new_admin'],
    LatestImplementationSet: ['name', 'wasm_hash'], PendingSlugUpdated: ['token_address'], SlugClaimed: ['token_address', 'slug'],
    // Manager 0.2.0+: a launched DAO moved to new_slug by vote; old_slug (data) is released.
    SlugChanged: ['token_address', 'new_slug'],
    // contracts/common/src/upgrade.rs: the platform upgrade notice changed (the Manager emits it).
    UpgradeDelayChanged: [],
    // Each module's launch handoff (topic `treasury`).
    TokenLaunched: ['treasury'], GovernorLaunched: ['treasury'], TreasuryLaunched: ['treasury'],
    AuctionLaunched: ['treasury'], MarketplaceLaunched: ['treasury'], MetadataLaunched: ['treasury'],
    ClaimMinterLaunched: ['treasury'],
    // contracts/common/src/upgrade.rs: emitted by every DAO module, the ClaimMinter included;
    // the emitting contract is identified by contract_id/contract_role.
    // version() is read from the Manager registry since 0.3.0 (no sync event).
    Upgraded: ['from_hash', 'to_hash'], Migrated: [],
    // Token (custom + OpenZeppelin non-fungible/votes)
    // MetadataUpdated (token 0.2.0+): rename; all data, no topics.
    TokenInitialized: ['admin'], MetadataUpdated: [], MetadataHookFailed: [], MintAllowanceChanged: ['module'], ModuleRegistered: ['kind'], ModuleUnregistered: ['kind'], MintWithMinter: ['minter', 'to'], MintBatchWithMinter: ['minter'],
    Mint: ['to'], Transfer: ['from', 'to'], Approve: ['approver', 'token_id'], ApproveForAll: ['owner'],
    DelegateChanged: ['delegator'], DelegateVotesChanged: ['delegate'],
    // Membership switches (docs/designs/locked-tokens.md): all data, no topics.
    TransfersLockChanged: [], MembersOnlyDelegationChanged: [], DaoRecoveryChanged: [],
    TransferAgentChanged: ['module'], AgentTransfer: ['agent'], DaoTransfer: ['from', 'to'],
    // OpenZeppelin pausable: only the Auction uses it (paused at construction, unpaused at launch).
    Paused: [], Unpaused: [],
    // Governor (custom + OpenZeppelin governor)
    GovernorInitialized: ['admin'], ProposalCreated: ['proposal_id', 'proposer'], ProposalScheduled: ['proposal_id'],
    VoteCast: ['voter', 'proposal_id'],
    // Governor 0.2.0+: event-only proposal comment (body in data).
    ProposalCommented: ['proposal_id', 'author'],
    ProposalQueued: ['proposal_id'], ProposalExecuted: ['proposal_id'], ProposalCancelled: ['proposal_id'],
    QueueDelayChanged: ['changed_by'], VotingDelayChanged: ['changed_by'], VotingPeriodChanged: ['changed_by'],
    ProposalThresholdChanged: ['changed_by'], QuorumBpsChanged: ['changed_by'], QuorumChanged: [],
    // Governor vetoer (docs/SECURITY_MODEL.md): the veto, and the two-step handover.
    ProposalVetoed: ['proposal_id'], VetoerNominated: ['changed_by'], VetoerChanged: [], VetoerNominationCleared: [],
    // Governor supermajority fast track (docs/designs/supermajority-fast-track.md).
    FastTrackChanged: ['changed_by'], ProposalFastTracked: ['proposal_id'], FastTrackReached: ['proposal_id'],
    // Treasury
    TreasuryInitialized: ['admin'], Execute: ['governor', 'target', 'proposal_id'],
    // Auction
    AuctionInitialized: ['admin'], AuctionCreated: ['token_id'], BidPlaced: ['token_id', 'bidder'], AuctionSettled: ['token_id'],
    BidRefunded: ['token_id', 'bidder'], AuctionCancelled: ['token_id'], DurationUpdated: [], ReservePriceUpdated: [],
    MinBidIncrementUpdated: [], TimeBufferUpdated: [], PaymentTokenUpdated: [],
    // Private sales: who may bid (docs/designs/private-sales.md).
    BidGateChanged: [],
    RefundDeferred: ['token_id', 'bidder'], RefundWithdrawn: ['bidder'],
    // Metadata
    MetadataInitialized: ['token'], PropertyAdded: ['property_id'], SeedGenerated: ['token_id'], SeedsGenerated: ['first_token_id'], PropertiesReset: [],
    // ProfileUpdated (0.3.0+): the profile JSON is event-only; Metadata stores its hash and seq.
    ProfileUpdated: ['seq'], RendererBaseUpdated: [],
    // ClaimMinter (role claims): merkle claim lists, paid or free, with an optional assurance escrow.
    ListOpened: ['list_id'], ListClosed: ['list_id'], Claimed: ['list_id', 'claimer'], EscrowReleased: ['list_id'], Refunded: ['list_id', 'claimer'],
    // Marketplace
    MarketplaceInitialized: ['token', 'admin'], SecondaryListingCreated: ['token_id'],
    ListingPurchased: ['token_id', 'buyer'], ListingCancelled: ['token_id'], ListingExpired: ['token_id'],
    // Quick-buy pools: stock minted into Marketplace custody, sold at a fixed price.
    PoolOpened: ['pool_id'], PoolRestocked: ['pool_id'], PoolPurchased: ['pool_id', 'buyer'], PoolClosed: ['pool_id'], PoolSwept: ['pool_id'],
    // Private sales: who may buy from a pool or buy a resale.
    PoolGateChanged: ['pool_id'], ResaleGateChanged: [],
    // Marketplace 0.2.0+: event-only comments (body in data).
    ListingCommented: ['token_id', 'author'],
    PaymentAssetUpdated: ['changed_by'], SecondaryFeeUpdated: ['changed_by'],
    MarketplacePaused: ['changed_by'], MarketplaceUnpaused: ['changed_by']
  };
  var names = topicNames[eventName] || topicNames[toCanonical(eventName)];
  var known = Boolean(names);
  var topics = {};
  if (known) names.forEach(function (name, index) { if (topicValues[index] !== undefined) topics[name] = topicValues[index]; });
  else topicValues.forEach(function (value, index) { topics['topic_' + index] = value; });
  var args = native(rawData);
  if (Array.isArray(args) && !known) {
    var positional = {};
    args.forEach(function (value, index) { positional['arg_' + index] = value; });
    args = positional;
  } else if (!args || typeof args !== 'object' || Array.isArray(args)) args = { value: args };

  // Type-safe helpers to ensure consistent Arrow table types
  // CRITICAL: For Arrow serialization, all rows must have same type in each column
  // Never mix null with values - use empty string for missing strings, null for missing numbers
  function toStringOrEmpty(value) {
    if (value === null || value === undefined) return '';
    return String(value);
  }
  function normalizeTimestamp(value) {
    var timestamp = toStringOrEmpty(value).trim();
    if (!timestamp || /^[-+]?\d+(\.\d+)?$/.test(timestamp) || /(?:Z|[+-]\d\d:?\d\d|\sUTC)$/i.test(timestamp)) return timestamp;
    return timestamp + ' UTC';
  }
  function toNumber(value) {
    if (value === null || value === undefined) return null;
    var n = Number(value);
    return isFinite(n) ? n : null;
  }
  function toBoolean(value) {
    if (value === null || value === undefined) return null;
    return Boolean(value);
  }

  var result = {
    event_id: toStringOrEmpty(data.event_id || data.id),
    deployment_id: toStringOrEmpty(data.deployment_id),
    contract_id: toStringOrEmpty(data.contract_id),
    contract_role: String(
      data.contract_role && data.contract_role !== 'unknown'
        ? data.contract_role
        : roleForEvent(eventName)
    ),
    event_name: toStringOrEmpty(eventName),
    topic_0: toStringOrEmpty(topicValues[0]),
    topic_1: toStringOrEmpty(topicValues[1]),
    topic_2: toStringOrEmpty(topicValues[2]),
    topic_3: toStringOrEmpty(topicValues[3]),
    topics: JSON.stringify(topics),
    args: JSON.stringify(args),
    // Not in the sink schema (chain.decoded_events has topics and args); kept for local
    // fixtures and the activity script's pick(), which reads it when present.
    payload: JSON.stringify(Object.assign({}, topics, args)),
    transaction_hash: toStringOrEmpty(data.transaction_hash),
    transaction_successful: toBoolean(data.transaction_successful),
    ledger_sequence: toNumber(data.ledger_sequence),
    ledger_hash: toStringOrEmpty(data.ledger_hash),
    ledger_closed_at: normalizeTimestamp(data.ledger_closed_at),
    transaction_index: toNumber(data.transaction_index),
    operation_index: toNumber(data.operation_index),
    event_index: toNumber(data.event_index),
    operation_type: toStringOrEmpty(data.operation_type),
    _gs_op: toStringOrEmpty(data._gs_op),
    decoder_version: 'v3'
  };
    return result;

    // Fallback only: the pipeline assigns contract_role from the DAO module
    // allowlists before decoding, and the common events (Upgraded, Migrated,
    // AdminChanged, UpgradeDelayChanged) cannot be resolved by name at all.
    function roleForEvent(name) {
      var canonical = toCanonical(name);
      if (/^(MintBatchWithMinter|MetadataUpdated|MetadataHookFailed|DaoRecoveryChanged|DaoTransfer|TransfersLockChanged|MembersOnlyDelegationChanged|TransferAgentChanged|AgentTransfer)$/.test(canonical)) return 'token';
      if (/^(Manager|Implementation|CurrentImplementations|LatestImplementation|UpgradeApproved|UpgradeApprovalRevoked|ClaimsRecovered|Dao|Factory|Admin|PendingSlug|Slug|ModuleCreated|AssuranceOpened)/.test(canonical)) return 'manager';
      if (/^(NqgVotesDeployed|CurrentNqgVotesUpdated)$/.test(canonical)) return 'manager';
      if (/^(Epoch(Opened|Staged|Pruned|Activated|Reinstated|Abandoned)|SourceSet|ActivationDelaySet)$/.test(canonical)) return 'nqg_votes';
      if (/^(ListOpened|ListClosed|Claimed|EscrowReleased|Refunded|ClaimMinter)/.test(canonical)) return 'claims';
      if (/^(Marketplace|Listing|Secondary|PaymentAsset|Pool|ResaleGate)/.test(canonical)) return 'marketplace';
      if (/^(Proposal|Vote|Governor|Quorum|Voting|Queue)/.test(canonical)) return 'governor';
      if (/^(Auction|Bid|ReservePrice|MinBid|TimeBuffer|DurationUpdated|PaymentToken|Refund)/.test(canonical)) return 'auction';
      if (/^(Execute|Treasury)/.test(canonical)) return 'treasury';
      if (/^(Metadata|Property|Properties|Seed|Profile|RendererBase)/.test(canonical)) return 'metadata';
      if (/^(Transfer|Mint|Delegate|Approve|Token|Module)/.test(canonical)) return 'token';
      return 'unknown';
    }
  } catch (e) {
    console.error('Decoder error:', e.message, 'event_id:', data?.event_id);
    return null;
  }
}
