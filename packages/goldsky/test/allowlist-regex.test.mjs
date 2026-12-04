/**
 * The dynamic-table allowlists are the only way a contract's events enter the
 * pipeline and get a contract_role (docs/designs/membership-models.md § 7):
 *   - the core four come from DaoCreated, keyed on the core DaoAddresses fields;
 *   - each known module kind (common::modules::KIND_*) has a table filled only from the
 *     Manager's own DaoCreated.modules.<kind> and ModuleCreated: a known role means the
 *     Manager deployed the code;
 *   - a catch-all takes every ModuleRegistered a known DAO Token emitted, so a contract a DAO
 *     registers by vote is indexed under role `module`, whatever kind it was registered as.
 *   - the NQG vote adapter, which is no registry module, comes from the Manager's
 *     NqgVotesDeployed into `dao_vote_adapters` (role `nqg_votes`).
 * They key on contract field and kind names with a regexp over raw event data;
 * nothing else ties the two together, so this test does.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from '../src/contract-events.mjs';

const template = readFileSync(new URL('../templates/builder-stellar-events.yaml.mustache', import.meta.url), 'utf8');
const storage = readFileSync(join(repoRoot, 'contracts/manager/src/storage.rs'), 'utf8');
const modulesRs = readFileSync(join(repoRoot, 'contracts/common/src/modules.rs'), 'utf8');
const tokenEvents = readFileSync(join(repoRoot, 'contracts/token/src/events.rs'), 'utf8');
const managerEvents = readFileSync(join(repoRoot, 'contracts/manager/src/events.rs'), 'utf8');

// DaoAddresses: the core four are plain Address fields; modules are Option<Address>.
const daoAddressFields = [...storage.match(/pub struct DaoAddresses \{([\s\S]*?)\n\}/)[1].matchAll(/pub (\w+): ([\w<>]+),/g)];
const coreFields = daoAddressFields.filter((m) => m[2] === 'Address').map((m) => m[1]);
const moduleFields = daoAddressFields.filter((m) => m[2] === 'Option<Address>').map((m) => m[1]);
// Known registry kinds and the role each yields.
const kinds = [...modulesRs.matchAll(/pub const KIND_\w+: &str = "(\w+)";/g)].map((m) => m[1]);

// Each dynamic table block: its name, every regexp that fills it and its SQL.
const tables = [...template.matchAll(/^  (dao_\w+):\n    type: dynamic_table\n([\s\S]*?)\n\n/gm)].map((m) => ({
  name: m[1],
  sql: m[2],
  patterns: [...m[2].matchAll(/regexp_extract\(data, '([^']+)', 1\)/g)].map((p) => p[1]),
  kind: m[2].match(/topics LIKE '%"(\w+)"%'/)?.[1] ?? null
}));
const keyOf = (pattern) => pattern.match(/"symbol"\\s\*:\\s\*"(\w+)"/)[1];
const isKindTable = (t) => t.sql.includes("topics LIKE '%module_created%'");
const isRegistryTable = (t) => t.sql.includes("topics LIKE '%module_registered%'");
const isAdapterTable = (t) => t.sql.includes("topics LIKE '%nqg_votes_deployed%'");
const core = tables.filter((t) => !isKindTable(t) && !isRegistryTable(t) && !isAdapterTable(t));
const adapters = tables.filter(isAdapterTable);
const perKind = tables.filter(isKindTable);
const catchAll = tables.filter(isRegistryTable);
const caseBlock = template.match(/CASE\n([\s\S]*?)END AS contract_role/)[1];
const streamFilter = template.match(/AND \(\n\s+contract_id = '\{\{MANAGER_CONTRACT_ID\}\}'\n([\s\S]*?)\n\s+\)\n/)[1];

test('the core four DaoAddresses fields each have a DaoCreated table, and the role CASE covers each', () => {
  assert.deepEqual(coreFields.sort(), ['governor', 'metadata', 'token', 'treasury']);
  assert.deepEqual(core.map((t) => keyOf(t.patterns[0])).sort(), [...coreFields].sort());
  for (const { name, patterns, sql } of core) {
    const field = keyOf(patterns[0]);
    assert.match(sql, /topics LIKE '%dao_created%'/);
    assert.match(caseBlock, new RegExp(`dynamic_table_check\\('${name}', contract_id\\) THEN '${field}'`), `${name} -> ${field}`);
    assert.match(streamFilter, new RegExp(`OR dynamic_table_check\\('${name}', contract_id\\)`), `${name} in the stream filter`);
  }
});

test('each known module kind has a table, in the role CASE before the catch-all and in the stream filter', () => {
  // Every optional DaoAddresses module field is a known kind.
  for (const field of moduleFields) assert.ok(kinds.includes(field), `${field} is a KIND_* constant`);
  assert.deepEqual(perKind.map((t) => t.kind).sort(), [...kinds].sort());
  const order = [...caseBlock.matchAll(/dynamic_table_check\('(\w+)'/g)].map((m) => m[1]);
  for (const { name, kind } of perKind) {
    assert.match(caseBlock, new RegExp(`dynamic_table_check\\('${name}', contract_id\\) THEN '${kind}'`), `${name} -> ${kind}`);
    assert.ok(order.indexOf(name) < order.indexOf('dao_modules'), `${name} before dao_modules`);
    // A module of a known kind must not depend on the catch-all to enter the stream.
    assert.match(streamFilter, new RegExp(`OR dynamic_table_check\\('${name}', contract_id\\)`), `${name} in the stream filter`);
  }
});

test('a known role means the Manager deployed the module: kind tables read only Manager events', () => {
  // create_dao registers modules before it emits DaoCreated, and create_module emits ModuleCreated,
  // so every module the Manager deploys reaches its kind table from the Manager's own events.
  const managerSource = readFileSync(join(repoRoot, 'contracts/manager/src/contract.rs'), 'utf8');
  const start = managerSource.indexOf('pub fn create_dao');
  const emit = managerSource.indexOf('emit_dao_created(', start);
  assert.ok(start > 0 && emit > start, 'create_dao and its DaoCreated emit found');
  assert.ok(managerSource.slice(start, emit).includes('register_module('), 'create_dao registers modules before DaoCreated');
  for (const table of perKind) {
    assert.match(table.sql, /WHERE contract_id = '\{\{MANAGER_CONTRACT_ID\}\}'/, `${table.name}: Manager events only`);
    assert.doesNotMatch(table.sql, /module_registered/, `${table.name}: never from the Token registry`);
    assert.match(table.sql, new RegExp(`topics LIKE '%module_created%' AND topics LIKE '%"${table.kind}"%'`), `${table.name}: ModuleCreated branch`);
    if (moduleFields.includes(table.kind)) {
      assert.match(table.sql, /topics LIKE '%dao_created%'/, `${table.name}: DaoCreated branch`);
      assert.deepEqual(table.patterns.slice(0, 2).map(keyOf), [table.kind, 'address'], `${table.name}: DaoCreated key, then the created address`);
    } else {
      assert.doesNotMatch(table.sql, /dao_created/, `${table.name}: a kind create_dao does not deploy reads ModuleCreated only`);
      assert.deepEqual(table.patterns.map(keyOf), ['address', 'address']);
    }
  }
  assert.match(managerEvents, /pub struct ModuleCreated \{[\s\S]*?#\[topic\]\s*pub kind: Symbol,[\s\S]*?pub address: Address,/);
});

test('every module table drops a row whose address did not extract', () => {
  // A DaoCreated without a kind has `"val":"void"` there, which the pattern doesn't match;
  // regexp_extract then gives '' or NULL, and `<expr> <> ''` drops both.
  for (const table of [...perKind, ...catchAll, ...adapters]) {
    const select = table.sql.match(/SELECT ([\s\S]*?) AS contract_id/)[1];
    assert.ok(table.sql.includes(`AND ${select} <> ''`), `${table.name} guards its own expression`);
  }
});

test('the catch-all reads only registrations a known DAO Token emitted', () => {
  assert.equal(catchAll.length, 1);
  assert.equal(catchAll[0].name, 'dao_modules');
  assert.match(caseBlock, /dynamic_table_check\('dao_modules', contract_id\) THEN 'module'/);
  assert.match(streamFilter, /OR dynamic_table_check\('dao_modules', contract_id\)/);
  assert.match(catchAll[0].sql, /AND dynamic_table_check\('dao_tokens', contract_id\)/, 'gated on known DAO Tokens');
  for (const table of [...perKind, ...catchAll]) assert.match(table.sql, /AND in_successful_contract_call/, `${table.name} skips failed calls`);
  const event = tokenEvents.match(/pub struct ModuleRegistered \{([\s\S]*?)\n\}/)[1];
  assert.match(event, /#\[topic\]\s*pub kind: Symbol/);
  assert.match(event, /pub address: Address/);
});

test('each pattern extracts its address from its event and skips the same key elsewhere', () => {
  // DaoCreated, in the Goldsky XDR-JSON shape: modules hold the core four plus the Option module
  // addresses (void when absent); wasm_hashes repeats the keys with bytes.
  const created = (present) => JSON.stringify({ map: [
    { key: { symbol: 'created_ledger' }, val: { u64: '1' } },
    { key: { symbol: 'modules' }, val: { map: [
      ...coreFields.map((k) => ({ key: { symbol: k }, val: { address: `C${k.toUpperCase()}` } })),
      ...moduleFields.map((k) => ({ key: { symbol: k }, val: present ? { address: `C${k.toUpperCase()}` } : 'void' }))
    ] } },
    { key: { symbol: 'slug' }, val: { string: 'token' } },
    { key: { symbol: 'wasm_hashes' }, val: { map: [...coreFields, ...moduleFields].map((k) => ({ key: { symbol: k }, val: { bytes: 'aa' } })) } }
  ] });
  for (const { patterns } of core) {
    const key = keyOf(patterns[0]);
    assert.equal(created(true).match(new RegExp(patterns[0]))?.[1], `C${key.toUpperCase()}`, key);
  }
  for (const table of perKind.filter((t) => moduleFields.includes(t.kind))) {
    const [fromCreated] = table.patterns;
    assert.equal(created(true).match(new RegExp(fromCreated))?.[1], `C${table.kind.toUpperCase()}`, `${table.name} from DaoCreated`);
    assert.equal(created(false).match(new RegExp(fromCreated)), null, `${table.name}: no module of the kind, no address`);
  }
  // ModuleCreated (data { n, address }) fills its kind's table; ModuleRegistered (data { address,
  // non_voting }) fills only the catch-all. The kind is a topic of both.
  for (const kind of [...kinds, 'custom_vault']) {
    const topics = JSON.stringify([{ symbol: 'module_created' }, { address: 'CTOKEN' }, { symbol: kind }]);
    const data = JSON.stringify({ map: [{ key: { symbol: 'n' }, val: { u32: 0 } }, { key: { symbol: 'address' }, val: { address: `CMOD${kind.toUpperCase()}` } }] });
    for (const table of perKind) {
      const admitted = topics.includes(`"${table.kind}"`);
      assert.equal(admitted, table.kind === kind, `${table.name} admits ${kind}`);
      if (admitted) assert.equal(data.match(new RegExp(table.patterns[1]))?.[1], `CMOD${kind.toUpperCase()}`, `${table.name} ${kind}`);
    }
    const registered = JSON.stringify({ map: [{ key: { symbol: 'address' }, val: { address: `CREG${kind.toUpperCase()}` } }, { key: { symbol: 'non_voting' }, val: { bool: true } }] });
    assert.equal(registered.match(new RegExp(catchAll[0].patterns[0]))?.[1], `CREG${kind.toUpperCase()}`, `dao_modules ${kind}`);
  }
});

test('NQG vote adapters come from the Manager\'s NqgVotesDeployed, as role nqg_votes', () => {
  assert.deepEqual(adapters.map((t) => t.name), ['dao_vote_adapters']);
  const [table] = adapters;
  assert.match(table.sql, /WHERE contract_id = '\{\{MANAGER_CONTRACT_ID\}\}'/, 'Manager events only');
  assert.match(table.sql, /AND in_successful_contract_call/);
  assert.deepEqual(table.patterns.map(keyOf), ['adapter', 'adapter']);
  const order = [...caseBlock.matchAll(/dynamic_table_check\('(\w+)'/g)].map((m) => m[1]);
  assert.match(caseBlock, /dynamic_table_check\('dao_vote_adapters', contract_id\) THEN 'nqg_votes'/);
  assert.ok(order.indexOf('dao_vote_adapters') < order.indexOf('dao_modules'), 'before the catch-all');
  assert.match(streamFilter, /OR dynamic_table_check\('dao_vote_adapters', contract_id\)/);
  // NqgVotesDeployed: topic token_address; data { adapter, source, wasm_hash }, all named here.
  const event = managerEvents.match(/pub struct NqgVotesDeployed \{([\s\S]*?)\n\}/)[1];
  assert.match(event, /#\[topic\]\s*pub token_address: Address/);
  assert.match(event, /pub adapter: Address/);
  assert.match(event, /pub source: Address/);
  // The pattern takes the adapter, never the NQG source next to it.
  const data = JSON.stringify({ map: [
    { key: { symbol: 'adapter' }, val: { address: 'CADAPTER' } },
    { key: { symbol: 'source' }, val: { address: 'CNQG' } },
    { key: { symbol: 'wasm_hash' }, val: { bytes: 'aa' } }
  ] });
  assert.equal(data.match(new RegExp(table.patterns[0]))?.[1], 'CADAPTER');
  assert.equal(JSON.stringify({ map: [{ key: { symbol: 'source' }, val: { address: 'CNQG' } }] }).match(new RegExp(table.patterns[0])), null);
});
