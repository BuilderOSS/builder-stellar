import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_EXTEND_BATCH, MAX_STAGE_BATCH, NQG_ERR, chunks, errorCode, extend, fetchTribes, isMissingFunction, isTransient, keepAll, nqgAdapters, parseArgs, pruneEpoch, recentCheckpoints, sync, tribesUrl, variant } from './nqg-keeper.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTER = `C${'A'.repeat(55)}`;
const TOKEN = `C${'B'.repeat(55)}`;

test('error codes and batch caps match the contract', () => {
  const rs = readFileSync(join(root, 'contracts/nqg-votes/src/error.rs'), 'utf8');
  for (const [name, code] of Object.entries(NQG_ERR)) {
    assert.match(rs, new RegExp(`\\b${name} = ${code},`), `${name} = ${code}`);
  }
  const contract = readFileSync(join(root, 'contracts/nqg-votes/src/contract.rs'), 'utf8');
  assert.match(contract, new RegExp(`MAX_STAGE_BATCH: u32 = ${MAX_STAGE_BATCH};`));
  assert.match(contract, new RegExp(`MAX_EXTEND_BATCH: u32 = ${MAX_EXTEND_BATCH};`));
});

test('arguments: commands, adapter, network and batch are checked', () => {
  const ok = parseArgs(['sync', '--adapter', ADAPTER, '--source', 'k', '--batch', '10', '--no-wait']);
  assert.equal(ok.batch, 10);
  assert.equal(ok.wait, false);
  assert.equal(ok.network, 'testnet');
  assert.throws(() => parseArgs(['sync', '--adapter', ADAPTER, '--source', 'k', '--network', 'mainnet']), /mainnet is refused/);
  assert.throws(() => parseArgs(['sync', '--adapter', ADAPTER, '--source', 'k', '--batch', '41']), /--batch/);
  assert.throws(() => parseArgs(['sync', '--adapter', 'nope', '--source', 'k']), /--adapter/);
  assert.throws(() => parseArgs(['wat']), /Usage/);
});

test('helpers', () => {
  assert.equal(errorCode('HostError: Error(Contract, #7909)'), 7909);
  assert.equal(errorCode('no code'), null);
  assert.equal(variant('Open'), 'Open');
  assert.equal(variant(['Staged']), 'Staged');
  assert.equal(variant({ Active: null }), 'Active');
  assert.deepEqual(chunks([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

/**
 * A fake adapter: one NQG round of `entries` entries, an activation delay passed after `waits` polls, and an
 * optional recalculation that makes the first epoch's stage fail with SourceChanged.
 */
function fakeAdapter({ entries = 5, round = 2, lastRound = 1, waits = 0, recalcOnce = false, maxBatch = MAX_STAGE_BATCH, members = 1 } = {}) {
  const st = { pending: null, epochs: {}, next: 1, waits, recalc: recalcOnce, log: [], lastRound };
  const fail = (code) => ({ ok: false, code, text: `Error(Contract, #${code})` });
  const ok = (value) => ({ ok: true, code: null, value });
  const run = (method, p, send) => {
    if (send) st.log.push(method);
    if (method === 'open_epoch') {
      if (round <= st.lastRound) return fail(NQG_ERR.RoundNotNewer);
      if (!send) return ok(st.next);
      st.epochs[st.next] = { state: 'Open', cursor: 0, staged_at: 100 };
      st.pending = st.next++;
      return ok(st.pending);
    }
    const ep = st.epochs[p.epoch];
    if (p.epoch !== st.pending) return fail(NQG_ERR.EpochNotPending);
    if (method === 'stage') {
      if (p.max > maxBatch) return { ok: false, code: null, text: 'resource limit exceeded' };
      if (st.recalc) return fail(NQG_ERR.SourceChanged);
      if (!send) return ok(0);
      ep.cursor = Math.min(entries, ep.cursor + p.max);
      if (ep.cursor === entries) ep.state = 'Staged';
      return ok(entries - ep.cursor);
    }
    if (method === 'activate') {
      if (st.waits > 0) { if (!send) st.waits -= 1; return fail(NQG_ERR.ActivationTooEarly); }
      if (members === 0) return fail(NQG_ERR.EmptyEpoch);
      if (!send) return ok(null);
      ep.state = 'Active';
      st.pending = null;
      st.lastRound = round;
      return ok(null);
    }
    if (method === 'abandon_epoch') {
      ep.state = 'Abandoned';
      st.pending = null;
      st.recalc = false;
      return ok(null);
    }
    throw new Error(`unexpected ${method}`);
  };
  const call = {
    view(_id, method, p) {
      if (method === 'pending_epoch') return st.pending;
      if (method === 'epoch') return st.epochs[p.id];
      if (method === 'config') return { activation_delay: 60 };
      throw new Error(`unexpected view ${method}`);
    },
    sim: (_id, method, p) => run(method, p, false),
    send(_id, method, p) {
      const r = run(method, p, true);
      if (!r.ok) throw Object.assign(new Error(`${method} failed`), { code: r.code });
      return { value: r.value, txHash: null };
    }
  };
  return { call, st };
}

const quiet = () => {};

test('sync opens, stages in batches and activates', async () => {
  const { call, st } = fakeAdapter({ entries: 90 });
  const out = await sync({ call, adapter: ADAPTER, log: quiet });
  assert.equal(out.status, 'activated');
  assert.equal(out.epoch, 1);
  assert.deepEqual(st.log, ['open_epoch', 'stage', 'stage', 'stage', 'activate']);
});

test('sync has nothing to do when NQG has no newer round', async () => {
  const { call, st } = fakeAdapter({ round: 1, lastRound: 1 });
  assert.equal((await sync({ call, adapter: ADAPTER, log: quiet })).status, 'up-to-date');
  assert.deepEqual(st.log, []);
});

test('sync halves a batch the network refuses', async () => {
  const { call, st } = fakeAdapter({ entries: 30, maxBatch: 10 });
  const out = await sync({ call, adapter: ADAPTER, log: quiet });
  assert.equal(out.status, 'activated');
  assert.deepEqual(st.log, ['open_epoch', 'stage', 'stage', 'stage', 'activate']);
});

test('sync abandons and reopens after NQG recalculates', async () => {
  const { call, st } = fakeAdapter({ recalcOnce: true });
  const out = await sync({ call, adapter: ADAPTER, log: quiet });
  assert.equal(out.status, 'activated');
  assert.equal(out.epoch, 2);
  assert.deepEqual(st.log, ['open_epoch', 'abandon_epoch', 'open_epoch', 'stage', 'activate']);
});

test('sync waits out the activation delay, or reports it with --no-wait', async () => {
  const waiting = fakeAdapter({ waits: 2 });
  const later = await sync({ call: waiting.call, adapter: ADAPTER, wait: false, log: quiet });
  assert.equal(later.status, 'waiting');
  assert.equal(later.activatesAt, 160);
  const out = await sync({ call: waiting.call, adapter: ADAPTER, pollMs: 0, log: quiet });
  assert.equal(out.status, 'activated');
});

test('sync stops cleanly when someone else activates the epoch it is waiting on', async () => {
  const { call, st } = fakeAdapter({ waits: 5 });
  // The founder finishes from the app while the keeper waits.
  const log = (line) => {
    if (!line.includes('waiting to activate')) return;
    st.epochs[1].state = 'Active';
    st.pending = null;
  };
  const out = await sync({ call, adapter: ADAPTER, pollMs: 0, log });
  assert.equal(out.status, 'up-to-date');
  assert.deepEqual(st.log, ['open_epoch', 'stage']);
});

test('sync starts again when the epoch it is waiting on is abandoned', async () => {
  const { call, st } = fakeAdapter({ waits: 1 });
  let dropped = false;
  const log = (line) => {
    if (dropped || !line.includes('waiting to activate')) return;
    dropped = true;
    st.epochs[1].state = 'Abandoned';
    st.pending = null;
  };
  const out = await sync({ call, adapter: ADAPTER, pollMs: 0, log });
  assert.equal(out.status, 'activated');
  assert.equal(out.epoch, 2);
});

test('sync abandons an epoch that staged with no member', async () => {
  const { call, st } = fakeAdapter({ members: 0 });
  const out = await sync({ call, adapter: ADAPTER, log: quiet });
  assert.equal(out.status, 'empty-epoch');
  assert.deepEqual(st.log, ['open_epoch', 'stage', 'abandon_epoch']);
  assert.equal(st.pending, null);
});

test('extend covers every holder for the last two epochs', () => {
  const holders = Array.from({ length: 100 }, (_, i) => `G${String(i).padStart(55, 'A')}`);
  const sends = [];
  const call = {
    view(id, method, p) {
      if (method === 'checkpoint_count') return 3;
      if (method === 'checkpoint') return [{ epoch: 1 }, { epoch: 2 }, { epoch: 3 }][p.index];
      if (method === 'membership_token') return TOKEN;
      if (id === TOKEN && method === 'minted') return 110;
      if (id === TOKEN && method === 'owner_of') return holders[p.token_id % 100];
      throw new Error(`unexpected view ${method}`);
    },
    send(_id, method, p) {
      sends.push([method, p.epoch, p.accounts?.length]);
      return { value: p.accounts ? p.accounts.length : null, txHash: null };
    }
  };
  const out = extend({ call, adapter: ADAPTER, log: quiet });
  assert.equal(out.holders, 100);
  assert.deepEqual(out.epochs, [2, 3]);
  assert.equal(out.extended, 200);
  assert.deepEqual(sends, [
    ['extend_storage', undefined, undefined],
    ['extend_powers', 2, 80], ['extend_powers', 2, 20],
    ['extend_powers', 3, 80], ['extend_powers', 3, 20]
  ]);
});

test('a send lost in transit is resumed from the adapter state, not resent', async () => {
  assert.equal(isTransient('❌ error: client error (SendRequest)'), true);
  assert.equal(isTransient('Signing transaction: ab\n🌎 Sending transaction…\nSuccess - Event: epoch_activated'), true);
  assert.equal(isTransient('HostError: Error(Contract, #7909)'), false);
  const { call, st } = fakeAdapter({ entries: 5 });
  // The activate transaction lands, but its reply is lost.
  const send = call.send;
  let lost = false;
  call.send = (id, method, p) => {
    const r = send(id, method, p);
    if (method === 'activate' && !lost) { lost = true; throw Object.assign(new Error('activate failed'), { transient: true }); }
    return r;
  };
  const out = await sync({ call, adapter: ADAPTER, pollMs: 0, log: quiet });
  assert.equal(out.status, 'up-to-date');
  assert.deepEqual(st.log, ['open_epoch', 'stage', 'activate']);
});

test('recentCheckpoints falls back to checkpoints() on adapters deployed before checkpoint_count', () => {
  const call = {
    view(_id, method) {
      if (method === 'checkpoint_count') throw new Error('no such function');
      if (method === 'checkpoints') return [{ epoch: 1 }, { epoch: 2 }, { epoch: 3 }];
      throw new Error(`unexpected view ${method}`);
    }
  };
  assert.deepEqual(recentCheckpoints({ call, adapter: ADAPTER }), [{ epoch: 2 }, { epoch: 3 }]);
});

test('pruneEpoch sends only batches that remove someone', () => {
  const member = `G${'M'.padStart(55, 'A')}`;
  const outsiders = Array.from({ length: 45 }, (_, i) => `G${String(i).padStart(55, 'B')}`);
  const sends = [];
  const call = {
    view(id, method) {
      if (method === 'config') return { membership_token: TOKEN, source: 'CNQG' };
      if (id === TOKEN && method === 'minted') return 1;
      if (id === TOKEN && method === 'owner_of') return member;
      if (id === 'CNQG' && method === 'get_voting_powers') return Object.fromEntries([member, ...outsiders].map((a) => [a, '1']));
      throw new Error(`unexpected view ${method}`);
    },
    sim: (_id, _method, p) => ({ ok: true, value: p.accounts.length > 40 ? 0 : p.accounts.length === 40 ? 0 : p.accounts.length }),
    send(_id, method, p) {
      sends.push([method, p.accounts.length]);
      return { value: p.accounts.length, txHash: null };
    }
  };
  const out = pruneEpoch({ call, adapter: ADAPTER, epoch: 2, log: quiet });
  assert.deepEqual(sends, [['prune', 5]]);
  assert.equal(out.pruned, 5);
});

/** A caller for pruneEpoch whose `prune` simulations answer with `probe` (one member, one outsider). */
function pruneCaller(probe) {
  const member = `G${'M'.padStart(55, 'A')}`;
  const outsider = `G${'X'.padStart(55, 'B')}`;
  const sends = [];
  const call = {
    view(id, method) {
      if (method === 'config') return { membership_token: TOKEN, source: 'CNQG' };
      if (id === TOKEN && method === 'minted') return 1;
      if (id === TOKEN && method === 'owner_of') return member;
      if (id === 'CNQG' && method === 'get_voting_powers') return { [member]: '1', [outsider]: '1' };
      throw new Error(`unexpected view ${method}`);
    },
    sim: (_id, _method, p) => probe(p),
    send(_id, method, p) {
      sends.push([method, p.accounts.length]);
      return { value: p.accounts.length, txHash: null };
    }
  };
  return { call, sends };
}

test('missing-function errors are told apart from contract and network errors', () => {
  assert.equal(isMissingFunction("error: unrecognized subcommand 'prune'"), true);
  assert.equal(isMissingFunction('HostError: Error(WasmVm, MissingValue) trying to invoke non-existent contract function'), true);
  assert.equal(isMissingFunction('FunctionNotFoundInContractSpec { function: "prune" }'), true);
  assert.equal(isMissingFunction('HostError: Error(Contract, #7906)'), false);
  assert.equal(isMissingFunction('HostError: Error(Storage, MissingValue)'), false);
  assert.equal(isMissingFunction('client error (SendRequest)'), false);
});

test('pruneEpoch skips only an adapter without prune', () => {
  const { call, sends } = pruneCaller(() => ({ ok: false, code: null, text: "error: unrecognized subcommand 'prune'" }));
  assert.deepEqual(pruneEpoch({ call, adapter: ADAPTER, epoch: 2, log: quiet }), { pruned: 0, txs: [] });
  assert.deepEqual(sends, []);
});

test('pruneEpoch stops quietly when the epoch moved on meanwhile', () => {
  const { call, sends } = pruneCaller(() => ({ ok: false, code: NQG_ERR.WrongEpochState, text: `Error(Contract, #${NQG_ERR.WrongEpochState})` }));
  assert.deepEqual(pruneEpoch({ call, adapter: ADAPTER, epoch: 2, log: quiet }), { pruned: 0, txs: [] });
  assert.deepEqual(sends, []);
});

test('pruneEpoch raises a contract error or an RPC failure instead of skipping', () => {
  const contractError = pruneCaller(() => ({ ok: false, code: NQG_ERR.InvalidBatch, text: `Error(Contract, #${NQG_ERR.InvalidBatch})` }));
  assert.throws(() => pruneEpoch({ call: contractError.call, adapter: ADAPTER, epoch: 2, log: quiet }), (e) => e.code === NQG_ERR.InvalidBatch && /prune would fail/.test(e.message));
  const rpc = pruneCaller(() => ({ ok: false, code: null, text: 'client error (SendRequest): connection reset' }));
  assert.throws(() => pruneEpoch({ call: rpc.call, adapter: ADAPTER, epoch: 2, log: quiet }), (e) => e.transient === true);
  // The empty probe passes, then a batch fails: raised too, not skipped.
  const batchError = pruneCaller((p) => (p.accounts.length ? { ok: false, code: 7999, text: 'Error(Contract, #7999)' } : { ok: true, value: 0 }));
  assert.throws(() => pruneEpoch({ call: batchError.call, adapter: ADAPTER, epoch: 2, log: quiet }), /prune would fail/);
  assert.deepEqual(batchError.sends, []);
});

test('sync prunes again just before activating, so members who left during the delay are removed', async () => {
  const { call, st } = fakeAdapter({ waits: 1 });
  const member = `G${'M'.padStart(55, 'A')}`;
  const leaver = `G${'L'.padStart(55, 'A')}`;
  const outsider = `G${'X'.padStart(55, 'B')}`;
  // Powers copied at staging: both members; the outsider held no token then.
  const powered = new Set([member, leaver]);
  let owners = [member, leaver];
  const view = call.view;
  call.view = (id, method, p) => {
    if (method === 'config') return { activation_delay: 60, membership_token: TOKEN, source: 'CNQG' };
    if (id === TOKEN && method === 'minted') return owners.length;
    if (id === TOKEN && method === 'owner_of') return owners[p.token_id];
    if (id === 'CNQG' && method === 'get_voting_powers') return { [member]: '1', [leaver]: '1', [outsider]: '1' };
    return view(id, method, p);
  };
  const removable = (accounts) => accounts.filter((a) => powered.has(a) && !owners.includes(a));
  const sim = call.sim;
  call.sim = (id, method, p) => {
    if (method === 'prune') return { ok: true, code: null, value: removable(p.accounts).length };
    const r = sim(id, method, p);
    // The leaver's token moves to the member while the activation delay runs.
    if (method === 'activate' && r.code === NQG_ERR.ActivationTooEarly) owners = [member, member];
    return r;
  };
  const send = call.send;
  call.send = (id, method, p) => {
    if (method !== 'prune') return send(id, method, p);
    st.log.push('prune');
    const gone = removable(p.accounts);
    for (const a of gone) powered.delete(a);
    return { value: gone.length, txHash: null };
  };
  const out = await sync({ call, adapter: ADAPTER, prune: true, pollMs: 0, log: quiet });
  assert.equal(out.status, 'activated');
  // Nothing to prune right after staging; the leaver is pruned once the delay has passed, before activate.
  assert.deepEqual(st.log, ['open_epoch', 'stage', 'prune', 'activate']);
  assert.equal(powered.has(leaver), false);
});

test('pruneEpoch halves a batch too large for one transaction and stops quietly when the epoch moved', () => {
  const member = `G${'M'.padStart(55, 'A')}`;
  const outsiders = Array.from({ length: 40 }, (_, i) => `G${String(i).padStart(55, 'C')}`);
  const sizes = [];
  let sends = 0;
  const call = {
    view(id, method) {
      if (method === 'config') return { membership_token: TOKEN, source: 'CNQG' };
      if (id === TOKEN && method === 'minted') return 1;
      if (id === TOKEN && method === 'owner_of') return member;
      if (id === 'CNQG' && method === 'get_voting_powers') return Object.fromEntries([member, ...outsiders].map((a) => [a, '1']));
      throw new Error(`unexpected view ${method}`);
    },
    sim: (_id, _m, p) => {
      if (p.accounts.length > 20) return { ok: false, code: null, text: 'resource limit exceeded' };
      sizes.push(p.accounts.length);
      return { ok: true, value: p.accounts.length };
    },
    send() {
      sends += 1;
      if (sends === 2) throw Object.assign(new Error('prune failed'), { code: NQG_ERR.EpochNotPending });
      return { value: 20, txHash: null };
    }
  };
  const out = pruneEpoch({ call, adapter: ADAPTER, epoch: 2, log: quiet });
  assert.deepEqual(sizes, [0, 20, 20]); // the empty probe that checks the adapter has prune, then two halves
  assert.equal(out.pruned, 20);
});

// ---------------------------------------------------------------------------
// The scheduled run (`all`)
// ---------------------------------------------------------------------------

const contractId = (c) => `C${c.repeat(55)}`;

test('arguments: all takes --tribes or repeated --adapter, and the others take one adapter', () => {
  const two = parseArgs(['all', '--source', 'k', '--adapter', contractId('A'), '--adapter', contractId('C'), '--extend']);
  assert.deepEqual(two.adapters, [contractId('A'), contractId('C')]);
  assert.equal(two.extend, true);
  const indexed = parseArgs(['all', '--source', 'k', '--tribes', 'https://dev.tribes.build']);
  assert.equal(indexed.tribesUrl, 'https://dev.tribes.build/api/platform/tribes');
  assert.throws(() => parseArgs(['all', '--source', 'k']), /--tribes <app origin> or one or more --adapter/);
  assert.throws(() => parseArgs(['all', '--source', 'k', '--tribes', 'http://tribes.example']), /https/);
  assert.throws(() => parseArgs(['all', '--source', 'k', '--tribes', 'nope']), /app origin/);
  assert.throws(() => parseArgs(['all', '--source', 'k', '--adapter', 'nope']), /--adapter/);
  assert.throws(() => parseArgs(['sync', '--source', 'k', '--adapter', contractId('A'), '--adapter', contractId('C')]), /given once/);
  assert.throws(() => parseArgs(['extend', '--source', 'k', '--adapter', contractId('A'), '--extend']), /for the all command/);
});

test('tribesUrl accepts an origin or the full index URL, and local http for a dev server', () => {
  assert.equal(tribesUrl('https://tribes.build/'), 'https://tribes.build/api/platform/tribes');
  assert.equal(tribesUrl('https://tribes.build/api/platform/tribes'), 'https://tribes.build/api/platform/tribes');
  assert.equal(tribesUrl('http://localhost:4242'), 'http://localhost:4242/api/platform/tribes');
});

test('fetchTribes reads the index and refuses an error or a malformed answer', async () => {
  const answer = (status, body) => async () => ({ ok: status === 200, status, json: async () => body });
  assert.deepEqual(await fetchTribes('https://x/api/platform/tribes', answer(200, { tribes: [{ daoId: 'a' }] })), [{ daoId: 'a' }]);
  await assert.rejects(fetchTribes('https://x/api/platform/tribes', answer(503, {})), /answered 503/);
  await assert.rejects(fetchTribes('https://x/api/platform/tribes', answer(200, { message: 'x' })), /no tribe list/);
});

test('nqgAdapters keeps only launched tribes voting through their own NQG adapter, read from chain', () => {
  const T = (c) => contractId(c);
  const tribe = (id, status, token, governor) => ({ daoId: id, status, contracts: { token, governor } });
  const tribes = [
    tribe('nqg', 'operational', T('D'), T('E')),
    tribe('setup', 'pending', T('F'), T('G')),
    tribe('token-votes', 'operational', T('H'), T('I')),
    tribe('old-governor', 'operational', T('J'), T('K')),
    tribe('other-adapter', 'operational', T('L'), T('M')),
    tribe('foreign-nqg', 'operational', T('N'), T('O')),
    tribe('rpc-down', 'operational', T('P'), T('Q'))
  ];
  const sources = { [T('E')]: T('2'), [T('I')]: T('H'), [T('M')]: T('3'), [T('O')]: T('4') };
  const configs = {
    [T('2')]: { source: T('5'), membership_token: T('D'), activation_delay: 86_400 },
    [T('4')]: { source: T('5'), membership_token: T('Z'), activation_delay: 86_400 }
  };
  const viewed = [];
  const call = {
    view(id, method) {
      viewed.push(`${method}@${id}`);
      if (method === 'vote_source') {
        if (id === T('K')) throw new Error('vote_source failed: error: function vote_source not found');
        if (id === T('Q')) throw new Error('vote_source failed: client error (SendRequest)');
        return sources[id];
      }
      if (method === 'config') {
        if (!configs[id]) throw new Error('config failed: Error(WasmVm, MissingValue)');
        return configs[id];
      }
      throw new Error(`unexpected ${method}`);
    }
  };
  const { adapters, skipped } = nqgAdapters({ call, tribes, log: quiet });
  assert.deepEqual(adapters, [{ tribe: 'nqg', adapter: T('2') }]);
  assert.deepEqual(
    skipped.map((s) => [s.tribe, s.failed ? 'failed' : s.why]),
    [
      ['setup', 'still in setup'],
      ['token-votes', 'token-weighted'],
      ['old-governor', 'token-weighted'],
      ['other-adapter', 'votes through an adapter that is not NQG'],
      ['foreign-nqg', "votes through an adapter that is not this tribe's NQG adapter"],
      ['rpc-down', 'failed']
    ]
  );
  // A tribe in setup is never read: its founder brings in the first scores.
  assert.ok(!viewed.some((v) => v.endsWith(`@${T('G')}`)));
});

test('keepAll syncs each adapter without waiting, records failures and goes on', async () => {
  const [A, B, C] = [contractId('A'), contractId('C'), contractId('D')];
  const fresh = fakeAdapter({ entries: 50 });
  const waiting = fakeAdapter({ waits: 1 });
  const noPrune = (call) => ({
    ...call,
    sim: (id, method, p) =>
      method === 'prune' ? { ok: false, code: null, text: 'error: function prune not found' } : call.sim(id, method, p)
  });
  const byId = { [A]: noPrune(fresh.call), [B]: noPrune(waiting.call) };
  const call = {
    view: (id, ...rest) => {
      if (id === C) throw new Error('pending_epoch failed: connection reset');
      return byId[id].view(id, ...rest);
    },
    sim: (id, ...rest) => byId[id].sim(id, ...rest),
    send: (id, ...rest) => byId[id].send(id, ...rest)
  };
  const results = await keepAll({
    call,
    adapters: [
      { tribe: 'one', adapter: A },
      { tribe: 'broken', adapter: C },
      { tribe: 'two', adapter: B }
    ],
    pollMs: 0,
    log: quiet
  });
  assert.equal(results[0].sync, 'activated');
  assert.match(results[1].error, /connection reset/);
  assert.equal(results[2].sync, 'waiting');
  assert.equal(results[2].activatesAt, 160);
  // Staged and left for the next run: activate only once the delay has passed.
  assert.deepEqual(waiting.st.log, ['open_epoch', 'stage']);
  const next = await keepAll({ call: { ...call, view: (id, ...r) => byId[id].view(id, ...r) }, adapters: [{ tribe: 'two', adapter: B }], pollMs: 0, log: quiet });
  assert.equal(next[0].sync, 'activated');
  assert.deepEqual(waiting.st.log, ['open_epoch', 'stage', 'activate']);
});
