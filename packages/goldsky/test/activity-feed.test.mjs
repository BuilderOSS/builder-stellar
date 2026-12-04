import assert from 'assert';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Read the transform script
const scriptContent = readFileSync(join(__dirname, '../src/activity-feed.script.js'), 'utf-8');

// Extract and execute the function
const invoke = eval(`(${scriptContent})`);

// Test helpers
function testTypeConsistency(obj, fieldName, expectedType) {
  const value = obj[fieldName];
  const actualType = typeof value;
  assert.strictEqual(
    actualType,
    expectedType,
    `Field "${fieldName}" should be ${expectedType} but is ${actualType}. Value: ${JSON.stringify(value)}`
  );
}

function testNoNull(obj, fieldName) {
  const value = obj[fieldName];
  assert.notStrictEqual(
    value,
    null,
    `Field "${fieldName}" should never be null. Value: ${JSON.stringify(value)}`
  );
  assert.notStrictEqual(
    value,
    undefined,
    `Field "${fieldName}" should never be undefined. Value: ${JSON.stringify(value)}`
  );
}

function testAllFieldsPresent(obj, requiredFields) {
  for (const field of requiredFields) {
    assert.ok(
      field in obj,
      `Required field "${field}" is missing from result object`
    );
  }
}

const requiredFields = [
  'activity_id', 'deployment_id', 'contract_id', 'contract_role',
  'kind', 'title', 'summary', 'event_name', 'topics', 'args',
  'visibility', 'proposal_id', 'token_id', 'amount', 'actor',
  'addresses', 'ledger_sequence', 'transaction_index', 'operation_index',
  'event_index', 'ledger_closed_at', 'transaction_hash'
];

// Test Suite
console.log('🧪 Running activity-feed transform tests...\n');

// Test 1: Null input handling
console.log('Test 1: Null input handling');
assert.strictEqual(invoke(null), null, 'Should return null for null input');
assert.strictEqual(invoke(undefined), null, 'Should return null for undefined input');
console.log('✅ Passed\n');

// Test 2: Missing event_name handling
console.log('Test 2: Missing event_name handling');
assert.strictEqual(invoke({ deployment_id: 'test', contract_id: 'test' }), null, 'Should return null when event_name missing');
console.log('✅ Passed\n');

// Test 3: Minimal valid input - all fields initialized
console.log('Test 3: Minimal valid input with all required fields');
const minimalInput = {
  event_id: 'event-123',
  event_name: 'Transfer',
  deployment_id: 'manager:ABC123',
  contract_id: 'CONTRACT123'
};
const minimalResult = invoke(minimalInput);
assert.ok(minimalResult, 'Should return an object for valid input');
testAllFieldsPresent(minimalResult, requiredFields);
console.log('✅ Passed\n');

// Test 4: Type consistency - all string fields
console.log('Test 4: Type consistency for string fields');
const stringFields = [
  'activity_id', 'deployment_id', 'contract_id', 'contract_role',
  'kind', 'title', 'summary', 'event_name', 'topics', 'args',
  'visibility', 'proposal_id', 'token_id', 'amount', 'actor',
  'addresses', 'ledger_closed_at', 'transaction_hash'
];
for (const field of stringFields) {
  testTypeConsistency(minimalResult, field, 'string');
  testNoNull(minimalResult, field);
}
console.log('✅ Passed\n');

// Test 5: Type consistency - all numeric fields
console.log('Test 5: Type consistency for numeric fields');
// ledger_sequence is always a number; the position columns are NULL when the source left
// them NULL (the database trigger fills them from the event id) and numbers otherwise.
testTypeConsistency(minimalResult, 'ledger_sequence', 'number');
testNoNull(minimalResult, 'ledger_sequence');
for (const field of ['transaction_index', 'operation_index', 'event_index']) {
  assert.ok(minimalResult[field] === null || Number.isFinite(minimalResult[field]), `Field "${field}" should be null or a finite number`);
}
console.log('✅ Passed\n');

// Test 6: Null/undefined fields default correctly
console.log('Test 6: Null/undefined fields default correctly');
const withNulls = {
  event_id: null,
  event_name: 'Transfer',
  deployment_id: null,
  contract_id: undefined,
  topics: null,
  args: undefined,
  ledger_sequence: null,
  transaction_index: undefined
};
const withNullsResult = invoke(withNulls);
assert.strictEqual(withNullsResult.activity_id, '', 'Null event_id should default to empty string');
assert.strictEqual(withNullsResult.deployment_id, '', 'Null deployment_id should default to empty string');
assert.strictEqual(withNullsResult.contract_id, '', 'Undefined contract_id should default to empty string');
assert.strictEqual(withNullsResult.topics, '{}', 'Null topics should default to "{}"');
assert.strictEqual(withNullsResult.args, '{}', 'Undefined args should default to "{}"');
assert.strictEqual(withNullsResult.ledger_sequence, 0, 'Null ledger_sequence should default to 0');
assert.strictEqual(withNullsResult.transaction_index, null, 'Undefined transaction_index stays NULL for the database trigger');
console.log('✅ Passed\n');

// Test 7: JSON fields are valid JSON strings
console.log('Test 7: JSON fields are valid JSON strings');
const jsonFields = ['topics', 'args', 'addresses'];
for (const field of jsonFields) {
  const value = minimalResult[field];
  assert.strictEqual(typeof value, 'string', `${field} should be a string`);
  try {
    JSON.parse(value);
  } catch (e) {
    throw new Error(`${field} contains invalid JSON: ${value}`);
  }
}
console.log('✅ Passed\n');

// Test 8: Summary generation with various event types
console.log('Test 8: Summary generation with various event types');
const eventTests = [
  {
    name: 'ProposalQueued',
    input: { event_id: '1', event_name: 'ProposalQueued', deployment_id: 'test', contract_id: 'test', proposal_id: '42' },
    expectedSummary: 'Proposal 42 queued'
  },
  {
    name: 'Mint',
    input: { event_id: '2', event_name: 'Mint', deployment_id: 'test', contract_id: 'test', token_id: '100', to: 'ALICE' },
    expectedSummary: 'Minted token 100 to ALICE'
  },
  {
    name: 'BidPlaced',
    input: { event_id: '3', event_name: 'BidPlaced', deployment_id: 'test', contract_id: 'test', amount: '1000', token_id: '5' },
    expectedSummary: 'Bid of 1000 placed on token 5'
  },
  {
    name: 'UnknownEvent',
    input: { event_id: '4', event_name: 'SomeUnknownEvent', deployment_id: 'test', contract_id: 'test' },
    expectedSummary: 'SomeUnknownEvent'  // Unknown events get their name with underscores replaced by spaces
  }
];

for (const test of eventTests) {
  const result = invoke(test.input);
  assert.strictEqual(
    result.summary,
    test.expectedSummary,
    `Event ${test.name}: expected summary "${test.expectedSummary}" but got "${result.summary}"`
  );
}
console.log('✅ Passed\n');

// Test 9: Structured fields are extracted from decoded topic and argument JSON
console.log('Test 9: Structured event fields are extracted from topics and args');
const structuredResult = invoke({
  event_id: 'structured-1',
  event_name: 'bid_placed',
  deployment_id: 'test',
  contract_id: 'test',
  topics: JSON.stringify({ token_id: '33', bidder: 'BIDDER' }),
  args: JSON.stringify({ amount: '1000000000' })
});
assert.strictEqual(structuredResult.token_id, '33');
assert.strictEqual(structuredResult.amount, '1000000000');
assert.strictEqual(structuredResult.summary, 'Bid of 1000000000 placed on token 33');
console.log('✅ Passed\n');

// Test 10: Topic values survive the decoded_events schema boundary
console.log('Test 10: Topic-only token IDs are included in summaries');
const topicOnlyEvents = [
  {
    event_name: 'AuctionCreated',
    topics: JSON.stringify({ token_id: '30' }),
    args: '{}',
    expectedSummary: 'Auction created for token 30'
  },
  {
    event_name: 'SeedGenerated',
    topics: JSON.stringify({ token_id: '30' }),
    args: '{}',
    expectedSummary: 'Seed generated for token 30'
  }
];

// Batch events produce one feed row for the whole range.
const batchMint = invoke({
  event_id: 'batch', event_name: 'MintBatchWithMinter', deployment_id: 'test', contract_id: 'test',
  topics: JSON.stringify({ minter: 'GMINTER' }), args: JSON.stringify({ first_token_id: 30, count: 5 })
});
assert.strictEqual(batchMint.kind, 'token.batch_mint');
// The ClaimMinter's own Claimed row in the same call is the public one.
assert.strictEqual(batchMint.visibility, 'admin');
assert.strictEqual(batchMint.summary, 'Minted 5 tokens (30-34) by GMINTER');
const seeds = invoke({
  event_id: 'seeds', event_name: 'SeedsGenerated', deployment_id: 'test', contract_id: 'test',
  topics: JSON.stringify({ first_token_id: 30 }), args: JSON.stringify({ count: 1, num_properties: 2, selections: [[2, 0, 1]] })
});
assert.strictEqual(seeds.kind, 'metadata.seeds_generated');
assert.strictEqual(seeds.summary, 'Seeds generated for 1 token (30)');

for (const event of topicOnlyEvents) {
  const result = invoke({
    event_id: event.event_name,
    deployment_id: 'test',
    contract_id: 'test',
    ...event
  });
  assert.strictEqual(result.token_id, '30');
  assert.strictEqual(result.summary, event.expectedSummary);
}
console.log('✅ Passed\n');

// Test 11: Kind mapping
console.log('Test 11: Kind mapping for known events');
const result = invoke({
  event_id: '5',
  event_name: 'Transfer',
  deployment_id: 'test',
  contract_id: 'test'
});
assert.strictEqual(result.kind, 'token.transfer', 'Transfer event should map to token.transfer kind');
console.log('✅ Passed\n');

// Test 12: Visibility assignment
console.log('Test 12: Visibility assignment based on event type');
const governanceResult = invoke({
  event_id: '6',
  event_name: 'VoteCast',
  deployment_id: 'test',
  contract_id: 'test'
});
assert.strictEqual(governanceResult.visibility, 'governance', 'VoteCast should have governance visibility');

const tokenResult = invoke({
  event_id: '7',
  event_name: 'Mint',
  deployment_id: 'test',
  contract_id: 'test'
});
assert.strictEqual(tokenResult.visibility, 'admin', 'Per-token Mint stays off the public feed');

const adminResult = invoke({
  event_id: '8',
  event_name: 'MintAllowanceChanged',
  deployment_id: 'test',
  contract_id: 'test',
  topics: JSON.stringify({ module: 'CAUCTION' }),
  args: JSON.stringify({ old_allowance: 0, allowance: 3, changed_by: 'GADMIN' })
});
assert.strictEqual(adminResult.visibility, 'admin', 'MintAllowanceChanged should have admin visibility');
assert.strictEqual(adminResult.actor, 'GADMIN', 'the caller is the actor, not the granted authority');
assert.deepStrictEqual(JSON.parse(adminResult.addresses), ['CAUCTION', 'GADMIN', 'test']);

// The actor is the account that acted: admin before the module contracts an init event names,
// and no actor for DaoLaunched (it names only the token and its modules).
const auctionInit = invoke({
  event_id: '8a', event_name: 'auction_initialized', contract_role: 'auction', deployment_id: 'test', contract_id: 'CAUCTION',
  topics: JSON.stringify({ admin: 'GADMIN' }),
  args: JSON.stringify({ token_contract: 'CTOKEN', treasury: 'CTREASURY', duration: '86400', reserve_price: '1', min_bid_increment_percent: 5, time_buffer: '300', payment_token: 'CXLM' })
});
assert.strictEqual(auctionInit.actor, 'GADMIN');
assert.deepStrictEqual(JSON.parse(auctionInit.addresses), ['GADMIN', 'CTREASURY', 'CTOKEN', 'CXLM', 'CAUCTION']);
const marketInit = invoke({
  event_id: '8b', event_name: 'marketplace_initialized', contract_role: 'marketplace', deployment_id: 'test', contract_id: 'CMARKET',
  topics: JSON.stringify({ token: 'CTOKEN', admin: 'GADMIN' }),
  args: JSON.stringify({ treasury: 'CTREASURY', payment_asset: 'CXLM', default_secondary_fee_bps: 250 })
});
assert.strictEqual(marketInit.actor, 'GADMIN');
assert.deepStrictEqual(JSON.parse(marketInit.addresses), ['GADMIN', 'CTREASURY', 'CTOKEN', 'CXLM', 'CMARKET']);
const treasuryInit = invoke({
  event_id: '8c', event_name: 'treasury_initialized', contract_role: 'treasury', deployment_id: 'test', contract_id: 'CTREASURY',
  topics: JSON.stringify({ admin: 'GADMIN' }), args: JSON.stringify({ governor: 'CGOV' })
});
assert.strictEqual(treasuryInit.actor, 'GADMIN');
const launched = invoke({
  event_id: '8d', event_name: 'dao_launched', contract_role: 'manager', deployment_id: 'test', contract_id: 'CMANAGER',
  topics: JSON.stringify({ token_address: 'CTOKEN' }),
  args: JSON.stringify({ launched_ledger: '5', modules: { token: 'CTOKEN' }, launch_auction: true, launch_marketplace: false, registry: [] })
});
assert.strictEqual(launched.actor, '');
assert.deepStrictEqual(JSON.parse(launched.addresses), ['CTOKEN', 'CMANAGER']);
console.log('✅ Passed\n');

// Test 13: Addresses array handling
console.log('Test 13: Addresses array handling');
const addressesResult = invoke({
  event_id: '9',
  event_name: 'Transfer',
  deployment_id: 'test',
  contract_id: 'test',
  owner: 'BOB',
  actor: 'CHARLIE',
  proposer: 'ALICE'
});
const addresses = JSON.parse(addressesResult.addresses);
assert.ok(Array.isArray(addresses), 'addresses should be a JSON array');
assert.ok(addresses.includes('CHARLIE'), 'addresses should contain actor address');
assert.ok(addresses.includes('BOB'), 'addresses should contain owner address');
assert.ok(addresses.includes('ALICE'), 'addresses should contain proposer address');
console.log('✅ Passed\n');

// Test 14: Multiple rows consistency (Arrow type inference test)
console.log('Test 14: Type consistency across multiple rows (Arrow simulation)');
const rows = [
  { event_id: '1', event_name: 'Mint', deployment_id: 'test', contract_id: 'test', topics: '{}', ledger_sequence: 100 },
  { event_id: '2', event_name: 'Transfer', deployment_id: 'test', contract_id: 'test', topics: null, ledger_sequence: 101 },
  { event_id: '3', event_name: 'Approve', deployment_id: 'test', contract_id: 'test', topics: undefined, ledger_sequence: 102 },
  { event_id: '4', event_name: 'Burn', deployment_id: 'test', contract_id: 'test', topics: { key: 'value' }, ledger_sequence: null }
];

const results = rows.map(row => invoke(row));
const typeMap = {};

for (const result of results) {
  for (const field of requiredFields) {
    const currentType = typeof result[field];
    if (!typeMap[field]) {
      typeMap[field] = currentType;
    } else if (typeMap[field] !== currentType) {
      throw new Error(`Type inconsistency for field "${field}": expected ${typeMap[field]} but got ${currentType}`);
    }
  }
}
console.log('✅ Passed - All rows have consistent types\n');

// Test 15: Empty/edge case values
console.log('Test 15: Empty/edge case values');
const edgeCaseResult = invoke({
  event_id: '',
  event_name: 'Transfer',
  deployment_id: '',
  contract_id: '',
  topics: '',
  args: '   ',
  proposal_id: '',
  token_id: null,
  actor: undefined
});
assert.strictEqual(edgeCaseResult.event_name, 'Transfer', 'event_name should be preserved');
assert.strictEqual(edgeCaseResult.topics, '{}', 'Empty topics should default to {}');
assert.strictEqual(edgeCaseResult.token_id, '', 'Null token_id should default to empty string');
assert.strictEqual(edgeCaseResult.actor, '', 'Undefined actor should default to empty string');
console.log('✅ Passed\n');

// Test 16: hardened-contract events map to kinds, titles and visibility
console.log('Test 16: New and changed event kinds, titles and visibility');
const newEventCases = [
  ['PoolOpened', 'marketplace', 'marketplace.pool_opened', 'Quick-buy pool opened', 'public'],
  ['PoolPurchased', 'marketplace', 'marketplace.pool_purchased', 'Pool sale', 'public'],
  ['PoolClosed', 'marketplace', 'marketplace.pool_closed', 'Pool closed', 'public'],
  ['PoolRestocked', 'marketplace', 'marketplace.pool_restocked', 'Pool restocked', 'admin'],
  ['ListOpened', 'claims', 'claims.list_opened', 'Claim list opened', 'public'],
  ['ListClosed', 'claims', 'claims.list_closed', 'Claim list closed', 'public'],
  ['Claimed', 'claims', 'claims.claimed', 'Tokens claimed', 'public'],
  ['Refunded', 'claims', 'claims.refunded', 'Claim refunded', 'admin'],
  ['ClaimMinterLaunched', 'claims', 'claims.launched', 'Claim minter launched', 'admin'],
  ['AdminChanged', 'claims', 'claims.admin_changed', 'Claim minter admin handed to the Treasury', 'admin'],
  ['AssuranceOpened', 'manager', 'manager.assurance_opened', 'Assurance drive opened', 'public'],
  ['ClaimsRecovered', 'manager', 'manager.claims_recovered', 'Claim minter recovered', 'public'],
  ['UpgradeApprovalRevoked', 'manager', 'manager.upgrade_approval_revoked', 'Upgrade approval withdrawn', 'admin'],
  ['DaoTransfer', 'token', 'token.dao_transfer', 'Membership moved by the DAO', 'public'],
  ['ListingCancelled', 'marketplace', 'marketplace.listing_cancelled', 'Listing cancelled', 'public'],
  ['ListingExpired', 'marketplace', 'marketplace.listing_expired', 'Listing expired', 'public'],
  ['MintBatchWithMinter', 'token', 'token.batch_mint', 'Tokens batch minted', 'admin'],
  ['RefundDeferred', 'auction', 'auction.refund_deferred', 'Bid refund deferred', 'admin'],
  ['RefundWithdrawn', 'auction', 'auction.refund_withdrawn', 'Bid refund withdrawn', 'admin'],
  ['AdminProposed', 'manager', 'manager.admin_proposed', 'Manager admin proposed', 'admin'],
  ['AdminChanged', 'manager', 'manager.admin_changed', 'Manager admin changed', 'admin'],
  ['TokenLaunched', 'token', 'token.launched', 'Token launched', 'admin'],
  ['AuctionLaunched', 'auction', 'auction.launched', 'Auction launched', 'admin'],
  ['MarketplaceLaunched', 'marketplace', 'marketplace.launched', 'Marketplace launched', 'admin'],
  ['AdminChanged', 'token', 'token.admin_changed', 'Token admin handed to the Treasury', 'admin'],
  ['AdminChanged', 'treasury', 'treasury.admin_changed', 'Treasury admin handed to the Treasury', 'admin'],
  ['Migrated', 'governor', 'governance.migrated', 'Governor storage migrated', 'admin'],
  ['Migrated', 'claims', 'claims.migrated', 'Claim minter storage migrated', 'admin'],
  ['ProposalScheduled', 'governor', 'governance.proposal_scheduled', 'Proposal voting scheduled', 'admin'],
  ['SlugClaimed', 'manager', 'manager.slug_claimed', 'Slug claimed', 'admin'],
  ['SlugChanged', 'manager', 'manager.slug_changed', 'Community link changed', 'public'],
  ['PendingSlugUpdated', 'manager', 'manager.pending_slug_updated', 'Requested slug changed', 'admin'],
  ['LatestImplementationSet', 'manager', 'manager.latest_implementation_set', 'Latest implementation set', 'admin'],
  ['UpgradeDelayChanged', 'manager', 'manager.upgrade_delay_changed', 'Manager upgrade notice changed', 'public'],
  ['MarketplacePaused', 'marketplace', 'marketplace.paused', 'Marketplace paused', 'admin'],
  ['AdminProposalCancelled', 'manager', 'manager.admin_proposal_cancelled', 'Manager admin proposal cancelled', 'admin'],
  ['Upgraded', 'token', 'token.upgraded', 'Token upgraded', 'public'],
  ['Upgraded', 'governor', 'governance.upgraded', 'Governor upgraded', 'public'],
  ['Upgraded', 'claims', 'claims.upgraded', 'Claim minter upgraded', 'public'],
  ['Upgraded', 'module', 'module.upgraded', 'Module upgraded', 'admin'],
  ['SeatAssigned', 'module', 'module.seatassigned', 'Module event', 'admin'],
  ['Upgraded', 'treasury', 'treasury.upgraded', 'Treasury upgraded', 'public'],
  ['Upgraded', 'auction', 'auction.upgraded', 'Auction upgraded', 'public'],
  ['Upgraded', 'marketplace', 'marketplace.upgraded', 'Marketplace upgraded', 'public'],
  ['Upgraded', 'metadata', 'metadata.upgraded', 'Metadata upgraded', 'public'],
  ['Upgraded', '', 'module.upgraded', 'Module upgraded', 'public'],
  ['ProfileUpdated', 'metadata', 'metadata.profile_updated', 'Community profile updated', 'public'],
  // The NQG adapter is role `nqg_votes` (dao_vote_adapters); its events keep their kinds when the role
  // is missing too.
  ['EpochPruned', 'nqg_votes', 'nqg-votes.epoch_pruned', 'NQG scores pruned', 'admin'],
  ['EpochPruned', 'unknown', 'nqg-votes.epoch_pruned', 'NQG scores pruned', 'admin'],
  ['MetadataHookFailed', 'token', 'token.metadata_hook_failed', 'Artwork traits not set at mint', 'admin']
];
for (const [eventName, role, kind, title, visibility] of newEventCases) {
  const row = invoke({ event_id: 'n', event_name: eventName, contract_role: role, deployment_id: 'test', contract_id: 'test' });
  assert.strictEqual(row.kind, kind, `${eventName}/${role} kind`);
  assert.strictEqual(row.title, title, `${eventName}/${role} title`);
  assert.strictEqual(row.visibility, visibility, `${eventName}/${role} visibility`);
}
const prunedRow = invoke({
  event_id: 'p', event_name: 'EpochPruned', contract_role: 'nqg_votes', deployment_id: 'test', contract_id: 'NQG',
  args: JSON.stringify({ epoch: '3', pruned: '2' })
});
assert.strictEqual(prunedRow.summary, 'Epoch 3: 2 accounts without a membership removed');
const hookFailedRow = invoke({
  event_id: 'h', event_name: 'MetadataHookFailed', contract_role: 'token', deployment_id: 'test', contract_id: 'TOK',
  args: JSON.stringify({ first_token_id: '5', count: '1' })
});
assert.strictEqual(hookFailedRow.summary, 'Traits not set for 1 token from #5; seed them from Manage → Artwork');
for (const removed of ['MarketplaceUpgraded', 'TreasuryChanged', 'TokenContractChanged', 'GovernorAuthorityChanged', 'GovernorChanged', 'TreasuryUpdated', 'VersionSynced', 'AllowlistSetEvent', 'DescriptionUpdated',
  'PlatformMinterSet', 'MerkleRootSetEvent', 'MerkleClaimEvent', 'PrimaryListingCreated', 'PrimaryListingPurchased', 'PrimaryListingCommented']) {
  assert.strictEqual(invoke({ event_id: 'r', event_name: removed, deployment_id: 'test', contract_id: 'test' }).kind, 'contract.' + removed.toLowerCase(), `${removed} must be unmapped`);
}
console.log('✅ Passed\n');

// Test 16b: Upgraded summaries; identifiers live in topics while args may be {}
console.log('Test 16b: Upgraded summaries');
const upgradedRow = invoke({
  event_id: 'u', event_name: 'Upgraded', contract_role: 'auction', deployment_id: 'test', contract_id: 'AUC',
  topics: JSON.stringify({ from_hash: 'aaaaaaaa11112222', to_hash: 'bbbbbbbb33334444' }), args: JSON.stringify({ version: '1.2.0' })
});
assert.strictEqual(upgradedRow.summary, 'Contract upgraded to version 1.2.0 (aaaaaaaa -> bbbbbbbb)');
assert.strictEqual(upgradedRow.visibility, 'public');
const upgradedNoArgs = invoke({
  event_id: 'u2', event_name: 'Upgraded', contract_role: 'token', deployment_id: 'test', contract_id: 'TOK',
  topics: JSON.stringify({ from_hash: 'aaaaaaaa11112222', to_hash: 'bbbbbbbb33334444' }), args: '{}'
});
assert.strictEqual(upgradedNoArgs.summary, 'Contract upgraded to version unknown (aaaaaaaa -> bbbbbbbb)');
const cancelRow = invoke({
  event_id: 'c', event_name: 'AdminProposalCancelled', contract_role: 'manager', deployment_id: 'test', contract_id: 'MGR',
  topics: JSON.stringify({ current_admin: 'CUR', cancelled_admin: 'CAN' }), args: '{}'
});
assert.strictEqual(cancelRow.actor, 'CUR');
assert.deepStrictEqual(JSON.parse(cancelRow.addresses), ['CUR', 'CAN', 'MGR']);
console.log('✅ Passed\n');

// Test 17: Execute carries proposal_id from the topics payload and the call index from args
console.log('Test 17: Execute summary uses topics proposal_id and args index');
const executeRow = invoke({
  event_id: 'x', event_name: 'Execute', deployment_id: 'test', contract_id: 'TRE', contract_role: 'treasury',
  topics: JSON.stringify({ governor: 'GOV', target: 'TGT', proposal_id: 'abc' }), args: JSON.stringify({ function: 'mint', index: 3 })
});
assert.strictEqual(executeRow.proposal_id, 'abc');
assert.strictEqual(executeRow.summary, 'Executed mint on TGT (call 4 of proposal abc)');
console.log('✅ Passed\n');

// Test 18: Comments carry their author and text into the feed
console.log('Test 18: Proposal, listing and bid comments');
const proposalComment = invoke({
  event_id: 'c1', event_name: 'ProposalCommented', deployment_id: 'test', contract_id: 'GOV', contract_role: 'governor',
  topics: JSON.stringify({ proposal_id: 'abc', author: 'GAUTHOR' }), args: JSON.stringify({ body: 'Shipping   update\nnext week' })
});
assert.strictEqual(proposalComment.kind, 'governance.proposal_commented');
assert.strictEqual(proposalComment.visibility, 'governance');
assert.strictEqual(proposalComment.actor, 'GAUTHOR');
assert.strictEqual(proposalComment.proposal_id, 'abc');
assert.strictEqual(proposalComment.summary, 'Comment on proposal: "Shipping update next week"');
assert.ok(JSON.parse(proposalComment.addresses).includes('GAUTHOR'));

const listingComment = invoke({
  event_id: 'c2', event_name: 'ListingCommented', deployment_id: 'test', contract_id: 'MKT', contract_role: 'marketplace',
  topics: JSON.stringify({ token_id: 7, author: 'GAUTHOR' }), args: JSON.stringify({ body: 'x'.repeat(200) })
});
assert.strictEqual(listingComment.kind, 'marketplace.listing_commented');
assert.strictEqual(listingComment.visibility, 'public');
assert.strictEqual(listingComment.token_id, '7');
assert.strictEqual(listingComment.summary, 'Comment on token 7: "' + 'x'.repeat(117) + '..."');

const bidWithComment = invoke({
  event_id: 'c4', event_name: 'BidPlaced', deployment_id: 'test', contract_id: 'AUC', contract_role: 'auction',
  topics: JSON.stringify({ token_id: 3, bidder: 'GBID' }), args: JSON.stringify({ amount: '100', comment: 'gm' })
});
assert.strictEqual(bidWithComment.summary, 'Bid of 100 placed on token 3: "gm"');
const bidWithoutComment = invoke({
  event_id: 'c5', event_name: 'BidPlaced', deployment_id: 'test', contract_id: 'AUC', contract_role: 'auction',
  topics: JSON.stringify({ token_id: 3, bidder: 'GBID' }), args: JSON.stringify({ amount: '100', comment: '' })
});
assert.strictEqual(bidWithoutComment.summary, 'Bid of 100 placed on token 3');
console.log('✅ Passed\n');

// Summary
console.log('═══════════════════════════════════════');
console.log('✅ All 18 tests passed!');
console.log('═══════════════════════════════════════');
console.log('\n📊 Test Coverage:');
console.log('  • Null/undefined input handling');
console.log('  • Field type consistency across rows');
console.log('  • Default value initialization');
console.log('  • JSON field validation');
console.log('  • Summary generation logic');
console.log('  • Event kind and visibility mapping');
console.log('  • Address array construction');
console.log('  • Arrow type inference simulation');
console.log('  • Edge case handling\n');
