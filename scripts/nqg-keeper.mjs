#!/usr/bin/env node
/**
 * Keeper for an NQG vote adapter (contracts/nqg-votes; docs/designs/nqg-compatibility.md §4-5).
 *
 * Usage:
 *   node scripts/nqg-keeper.mjs sync   --adapter C... --source <stellar key name> [--network testnet|local]
 *                                      [--batch 40] [--no-wait] [--poll-s 15] [--timeout-s 7200]
 *   node scripts/nqg-keeper.mjs extend --adapter C... --source <key> [--network testnet|local]
 *   node scripts/nqg-keeper.mjs status --adapter C... --source <key> [--network testnet|local]
 *   node scripts/nqg-keeper.mjs all    --source <key> (--tribes <app origin> | --adapter C... ...) [--network testnet|local]
 *                                      [--extend] [--batch 40]
 *
 * sync    Copies NQG's current round into the adapter: open_epoch, stage in batches, then activate once the
 *         activation delay has passed (waits for it unless --no-wait). Resumes a pending epoch, and follows
 *         along when someone else stages, activates or abandons it meanwhile. If NQG recalculated or moved on
 *         mid-copy (SourceChanged), abandons the epoch, which anyone may do then, and starts again. An epoch
 *         that staged with no member's power (EmptyEpoch) is abandoned too, so a later sync can copy again. Exits 0 with nothing to do when NQG has no newer round. Each step is simulated before it
 *         is sent, and a batch the network refuses is halved.
 * extend  Keeps the adapter's storage alive: extend_storage, then extend_powers for the active and previous
 *         epochs over every holder of the membership token (only holders can have power). Members who vote
 *         keep their own entries alive; this covers the rest.
 * status  Prints the adapter's config, active and pending epochs, and NQG's current round. Sends nothing.
 * all     The scheduled run (docs/MONITORING.md): finds every launched tribe that votes through an NQG adapter
 *         and runs `sync --no-wait` on each, so a new round is opened, staged and pruned on one run and activated
 *         on the first run after its activation delay. `--tribes` lists tribes from an app's public index
 *         (`<origin>/api/platform/tribes`) and checks each one's vote source on chain; `--adapter` (repeatable)
 *         names adapters directly, with no index. Tribes still in setup are skipped: their founder brings in the
 *         first scores, and an epoch left pending would stop them re-staging. `--extend` also runs `extend` on each,
 *         for a tribe nobody renews from Manage -> Storage renewal (the DAO sweep renews members' power too).
 *         One tribe's failure doesn't stop the rest; the exit code is 1 if any failed.
 *
 * Every call is permissionless: --source only pays fees. Refuses mainnet until the adapter has been audited.
 * Only public addresses are read or printed; secrets stay in the stellar CLI's key store.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runQuiet } from './lib.mjs';

/** NqgVotesError codes (contracts/nqg-votes/src/error.rs); nqg-keeper.test.mjs checks them against the enum. */
export const NQG_ERR = {
  EpochPending: 7904,
  EpochNotPending: 7905,
  WrongEpochState: 7906,
  RoundNotNewer: 7907,
  SourceUnavailable: 7908,
  SourceChanged: 7909,
  EmptyRound: 7910,
  InvalidBatch: 7911,
  MembershipUnlocked: 7912,
  ActivationTooEarly: 7914,
  EmptyEpoch: 7915,
  ActivatedThisLedger: 7918
};
/** contracts/nqg-votes MAX_STAGE_BATCH and MAX_EXTEND_BATCH. */
export const MAX_STAGE_BATCH = 40;
export const MAX_EXTEND_BATCH = 80;
export const NETWORKS = ['testnet', 'local'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A send whose outcome is unknown: a network failure, a timeout, or any failure after the CLI reported
 * "Sending transaction" (the transaction may have landed and only its reply was lost). Re-read state, never assume.
 */
export function isTransient(text) {
  const t = String(text ?? '');
  return /Sending transaction/i.test(t) ||
    /client error \(SendRequest\)|timed out|ETIMEDOUT|ECONNRESET|503 Service|502 Bad Gateway|TRY_AGAIN_LATER/i.test(t);
}

/**
 * A failure that says the contract has no such function: the CLI finds no function of that name in the
 * contract's spec, or the host refuses to invoke a non-existent function (Error(WasmVm, MissingValue)).
 * Only this means "an adapter deployed before that function existed"; any other failure is real.
 */
export function isMissingFunction(text) {
  return /FunctionNotFound|function\b.{0,60}\bnot found|non-existent contract function|unrecognized subcommand|Error\(WasmVm,\s*MissingValue\)/i.test(
    String(text ?? '')
  );
}

export function errorCode(text) {
  const match = String(text ?? '').match(/Error\(Contract,\s*#(\d+)\)/);
  return match ? Number(match[1]) : null;
}

/** A contract enum as the CLI prints it ("Open", ["Open"], {"Open": ...}) to its variant name. */
export function variant(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return variant(value[0]);
  if (value && typeof value === 'object') return Object.keys(value)[0];
  return undefined;
}

export function parseCliValue(output) {
  const text = String(output ?? '').replace(/\x1b\[[0-9;]*m/g, '').trim();
  if (!text) return undefined;
  try { return JSON.parse(text); } catch { /* fall through */ }
  const last = text.split('\n').pop().trim();
  try { return JSON.parse(last); } catch { return text; }
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!['sync', 'extend', 'status', 'all'].includes(command)) throw new Error('Usage: node scripts/nqg-keeper.mjs <sync|extend|status|all> --adapter C... --source <key> [options]');
  const out = { command, network: 'testnet', batch: MAX_STAGE_BATCH, wait: true, pollS: 15, timeoutS: 7200, adapters: [], extend: false };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const next = () => {
      const v = rest[++i];
      if (v === undefined) throw new Error(`${flag} needs a value`);
      return v;
    };
    if (flag === '--adapter') out.adapters.push(next());
    else if (flag === '--tribes') out.tribes = next();
    else if (flag === '--extend') out.extend = true;
    else if (flag === '--source') out.source = next();
    else if (flag === '--network') out.network = next();
    else if (flag === '--batch') out.batch = Number(next());
    else if (flag === '--no-wait') out.wait = false;
    else if (flag === '--poll-s') out.pollS = Number(next());
    else if (flag === '--timeout-s') out.timeoutS = Number(next());
    else throw new Error(`unknown argument ${flag}`);
  }
  for (const adapter of out.adapters) if (!/^C[A-Z2-7]{55}$/.test(adapter)) throw new Error('--adapter must be a contract address (C...)');
  if (command === 'all') {
    if (!out.tribes && !out.adapters.length) throw new Error('all needs --tribes <app origin> or one or more --adapter C...');
    if (out.tribes) out.tribesUrl = tribesUrl(out.tribes);
  } else {
    if (out.adapters.length !== 1) throw new Error('--adapter must be a contract address (C...), given once');
    if (out.tribes || out.extend) throw new Error('--tribes and --extend are for the all command');
  }
  out.adapter = out.adapters[0];
  if (!out.source) throw new Error('--source names the stellar key that pays fees');
  if (!NETWORKS.includes(out.network)) throw new Error(`--network must be one of ${NETWORKS.join(', ')} (mainnet is refused until the adapter is audited)`);
  if (!Number.isInteger(out.batch) || out.batch < 1 || out.batch > MAX_STAGE_BATCH) throw new Error(`--batch must be 1..${MAX_STAGE_BATCH}`);
  return out;
}

/** Flatten params into `--name value`; arrays and objects as JSON. */
export function paramArgs(params = {}) {
  return Object.entries(params).flatMap(([name, value]) => [
    `--${name}`,
    typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value)
  ]);
}

/**
 * Contract access through the stellar CLI. `view` and `sim` simulate only; `send` submits. Each returns
 * plain values so the sync and extend logic can run against a fake in tests.
 */
export function cliCaller({ source, network, run = runQuiet }) {
  const invoke = (id, method, params, send) => {
    const args = ['contract', 'invoke', '--id', id, '--source-account', source, '--network', network,
      ...(send ? [] : ['--send', 'no']), '--', method, ...paramArgs(params)];
    const r = run('stellar', args, { env: { ...process.env, STELLAR_NO_CACHE: 'true' }, timeout: 180_000 });
    const text = `${r.stderr}\n${r.stdout}`;
    return {
      ok: r.ok,
      code: r.ok ? null : errorCode(text),
      value: r.ok ? parseCliValue(r.stdout) : undefined,
      txHash: text.match(/Signing transaction:\s*([a-f0-9]{64})/i)?.[1] ?? null,
      text: text.replace(/\bS[A-Z2-7]{55}\b/g, '<redacted-secret>')
    };
  };
  return {
    view(id, method, params) {
      const r = invoke(id, method, params, false);
      if (!r.ok) throw new Error(`${method} failed: ${r.text.slice(0, 500)}`);
      return r.value;
    },
    sim: (id, method, params) => invoke(id, method, params, false),
    send(id, method, params) {
      const r = invoke(id, method, params, true);
      if (!r.ok) throw Object.assign(new Error(`${method} failed: ${r.text.slice(0, 500)}`), { code: r.code, transient: r.code === null && isTransient(r.text) });
      return { value: r.value, txHash: r.txHash };
    }
  };
}

/**
 * Bring the adapter up to NQG's current round. Returns { status, epoch?, txs } where status is one of
 * up-to-date, source-unavailable, empty-round, empty-epoch, waiting (with activatesAt), activated.
 */
export async function sync(opts) {
  const { pollMs = 15_000, log = console.log } = opts;
  // A send that failed in transit may have landed: wait, then resume from the adapter's state (every step
  // re-reads it), rather than resending blindly.
  for (let attempt = 0; ; attempt++) {
    try {
      return await syncOnce(opts);
    } catch (error) {
      if (!error?.transient || attempt >= 4) throw error;
      log(`  network error while sending; re-reading the adapter's state (${attempt + 1}/4)`);
      await sleep(pollMs);
    }
  }
}

async function syncOnce({ call, adapter, batch = MAX_STAGE_BATCH, wait = true, prune = false, pollMs = 15_000, timeoutMs = 7_200_000, log = console.log }) {
  const txs = [];
  const started = Date.now();
  const sent = (label, r) => { txs.push({ step: label, txHash: r.txHash }); log(`  ${label}${r.txHash ? ` (tx ${r.txHash})` : ''}`); return r; };
  for (let restarts = 0; restarts < 3; restarts++) {
    let id = call.view(adapter, 'pending_epoch', {});
    if (id === null || id === undefined) {
      const probe = call.sim(adapter, 'open_epoch', { restage: false });
      if (!probe.ok) {
        if (probe.code === NQG_ERR.RoundNotNewer) return { status: 'up-to-date', txs };
        if (probe.code === NQG_ERR.SourceUnavailable) return { status: 'source-unavailable', txs };
        if (probe.code === NQG_ERR.EmptyRound) return { status: 'empty-round', txs };
        throw new Error(`open_epoch would fail: ${probe.text?.slice(0, 400)}`);
      }
      id = Number(sent(`open_epoch -> epoch ${probe.value}`, call.send(adapter, 'open_epoch', { restage: false })).value);
    }
    id = Number(id);
    let ep = call.view(adapter, 'epoch', { id });
    const abandon = (why = 'NQG changed under it') => { sent(`abandon_epoch ${id} (${why})`, call.send(adapter, 'abandon_epoch', { epoch: id })); };
    // Someone else (the app, another keeper) moved the epoch on between our read and our call: re-read it.
    const moved = (code) => code === NQG_ERR.EpochNotPending || code === NQG_ERR.WrongEpochState;
    const reread = () => { ep = call.view(adapter, 'epoch', { id }); };
    const trySend = (label, method, params) => {
      try {
        return sent(label, call.send(adapter, method, params));
      } catch (error) {
        if (!moved(error?.code)) throw error;
        log(`  epoch ${id} moved on meanwhile; re-reading it`);
        reread();
        return null;
      }
    };

    let size = batch;
    let restart = false;
    while (variant(ep.state) === 'Open') {
      const probe = call.sim(adapter, 'stage', { epoch: id, max: size });
      if (!probe.ok) {
        if (probe.code === NQG_ERR.SourceChanged) { abandon(); restart = true; break; }
        if (probe.code === NQG_ERR.MembershipUnlocked) throw new Error('the membership token has transfers unlocked: the adapter refuses to stage (MembershipUnlocked)');
        if (probe.code === null && size > 1) { size = Math.max(1, Math.floor(size / 2)); log(`  stage batch too large for one transaction; retrying with ${size}`); continue; }
        if (moved(probe.code)) { reread(); continue; }
        throw new Error(`stage would fail: ${probe.text?.slice(0, 400)}`);
      }
      const r = trySend(`stage epoch ${id} (batch ${size})`, 'stage', { epoch: id, max: size });
      if (!r) continue;
      log(`    ${Number(r.value)} entries left`);
      reread();
    }
    if (restart) continue;

    // Before it activates, drop the power of scored accounts that hold no membership now (a token moved
    // between stage batches would otherwise count for two accounts). Adapters older than `prune` skip this.
    if (prune && variant(ep.state) === 'Staged') {
      const removed = pruneEpoch({ call, adapter, epoch: id, log });
      for (const tx of removed.txs) txs.push(tx);
      reread();
    }

    let prunedBeforeActivate = false;
    while (variant(ep.state) === 'Staged') {
      const probe = call.sim(adapter, 'activate', { epoch: id });
      if (probe.ok) {
        // Members may have left during the activation delay: prune once more just before the scores count.
        if (prune && !prunedBeforeActivate) {
          prunedBeforeActivate = true;
          const removed = pruneEpoch({ call, adapter, epoch: id, log });
          for (const tx of removed.txs) txs.push(tx);
          if (removed.txs.length) { reread(); continue; }
        }
        if (!trySend(`activate epoch ${id}`, 'activate', { epoch: id })) continue;
        return { status: 'activated', epoch: id, txs };
      }
      if (moved(probe.code)) { reread(); continue; }
      if (probe.code === NQG_ERR.SourceChanged) { abandon(); restart = true; break; }
      if (probe.code === NQG_ERR.EmptyEpoch) {
        // It can never count, and anyone may drop it: clear the way for a sync once members are scored.
        abandon('no member has a score');
        return { status: 'empty-epoch', epoch: id, txs };
      }
      if (probe.code === NQG_ERR.MembershipUnlocked) throw new Error('the membership token has transfers unlocked: the adapter refuses to activate (MembershipUnlocked)');
      if (probe.code !== NQG_ERR.ActivationTooEarly && probe.code !== NQG_ERR.ActivatedThisLedger) {
        throw new Error(`activate would fail: ${probe.text?.slice(0, 400)}`);
      }
      // Recorded on the epoch at staging by current adapters; older ones use the delay in force now.
      const activatesAt =
        ep.activates_at !== undefined && ep.activates_at !== null
          ? Number(ep.activates_at)
          : Number(ep.staged_at) + Number(call.view(adapter, 'config', {}).activation_delay);
      if (!wait) return { status: 'waiting', epoch: id, activatesAt, txs };
      if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting to activate epoch ${id} (activates at ${activatesAt})`);
      log(`  waiting to activate epoch ${id} (activation delay ends at ${new Date(activatesAt * 1000).toISOString()})`);
      await sleep(pollMs);
      reread();
    }
    if (restart) continue;
    // Abandoned meanwhile (by the admin, or because NQG changed): start again from NQG's current round. A round the
    // admin abandoned is refused (RoundNotNewer, from adapters 0.7.0), which ends the sync as up to date.
    if (variant(ep.state) === 'Abandoned') continue;
    return { status: variant(ep.state) === 'Active' ? 'up-to-date' : `epoch-${variant(ep.state)}`, epoch: id, txs };
  }
  throw new Error('NQG kept changing during the sync (abandoned three epochs in a row); try again later');
}

/** The most accounts one `prune` call takes (`MAX_PRUNE_BATCH` in contracts/nqg-votes). */
export const MAX_PRUNE_BATCH = 40;

/** The accounts of an NQG voting-power map, whether the CLI prints it as an object or as pairs. */
export function scoredAccounts(map) {
  if (!map) return [];
  if (Array.isArray(map)) return map.map((entry) => (Array.isArray(entry) ? entry[0] : entry?.key)).filter(Boolean);
  return Object.keys(map);
}

/**
 * `prune` a Staged epoch: send, in batches of `MAX_PRUNE_BATCH`, the scored accounts that hold no membership
 * now, and only the batches that would remove someone. Skipped only for adapters without `prune` (the
 * function is missing); stops when the epoch moved on meanwhile (the caller re-reads it). Any other
 * contract error or RPC failure is raised.
 */
export function pruneEpoch({ call, adapter, epoch, log = console.log }) {
  const txs = [];
  const refused = (probe) => {
    const moved = probe.code === NQG_ERR.EpochNotPending || probe.code === NQG_ERR.WrongEpochState;
    if (moved) return 'moved';
    if (probe.code === null && isMissingFunction(probe.text)) return 'missing';
    throw Object.assign(new Error(`prune would fail: ${String(probe.text ?? '').slice(0, 400)}`), {
      code: probe.code,
      transient: probe.code === null && isTransient(probe.text)
    });
  };
  const first = call.sim(adapter, 'prune', { epoch, accounts: [] });
  if (!first.ok) {
    const why = refused(first);
    if (why === 'missing') log('  this adapter has no prune; skipping it');
    return { pruned: 0, txs };
  }
  const config = call.view(adapter, 'config', {});
  const holders = new Set(tokenHolders({ call, token: config.membership_token }));
  const candidates = scoredAccounts(call.view(config.source, 'get_voting_powers', {})).filter((a) => !holders.has(a));
  let pruned = 0;
  const moved = (code) => code === NQG_ERR.EpochNotPending || code === NQG_ERR.WrongEpochState;
  // Like staging, a batch too large for one transaction is halved and retried rather than failing the sync.
  const queue = chunks(candidates, MAX_PRUNE_BATCH);
  while (queue.length) {
    const part = queue.shift();
    const probe = call.sim(adapter, 'prune', { epoch, accounts: part });
    if (!probe.ok) {
      if (probe.code === null && part.length > 1 && !isMissingFunction(probe.text) && !isTransient(probe.text)) {
        const half = Math.ceil(part.length / 2);
        log(`  prune batch too large for one transaction; retrying with ${half}`);
        queue.unshift(part.slice(0, half), part.slice(half));
        continue;
      }
      refused(probe);
      break;
    }
    if (Number(probe.value ?? 0) === 0) continue;
    let r;
    try {
      r = call.send(adapter, 'prune', { epoch, accounts: part });
    } catch (error) {
      // Another keeper or the app activated or abandoned the epoch between the simulation and the send.
      if (moved(error?.code)) return { pruned, txs };
      throw error;
    }
    pruned += Number(r.value ?? 0);
    txs.push({ step: `prune epoch ${epoch}`, txHash: r.txHash });
    log(`  prune epoch ${epoch}: ${r.value} account(s) without a membership${r.txHash ? ` (tx ${r.txHash})` : ''}`);
  }
  return { pruned, txs };
}

/**
 * The epochs of the last two checkpoints. Current adapters keep one entry per checkpoint
 * (`checkpoint_count`, `checkpoint`); adapters deployed before that return them all from `checkpoints`.
 */
export function recentCheckpoints({ call, adapter }) {
  let count;
  try {
    count = call.view(adapter, 'checkpoint_count', {});
  } catch {
    return (call.view(adapter, 'checkpoints', {}) ?? []).slice(-2);
  }
  const out = [];
  for (let i = Math.max(0, Number(count) - 2); i < Number(count); i++) {
    const point = call.view(adapter, 'checkpoint', { index: i });
    if (point) out.push(point);
  }
  return out;
}

/** Split `items` into chunks of at most `size`. */
export function chunks(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Every distinct holder of the token (ids run 0..minted-1 and are never burned). */
export function tokenHolders({ call, token }) {
  const minted = Number(call.view(token, 'minted', {}));
  const holders = new Set();
  for (let id = 0; id < minted; id++) holders.add(call.view(token, 'owner_of', { token_id: id }));
  return [...holders];
}

/** extend_storage, then extend_powers over the token's holders for the active and previous epochs. */
export function extend({ call, adapter, log = console.log }) {
  const txs = [];
  const r = call.send(adapter, 'extend_storage', {});
  txs.push({ step: 'extend_storage', txHash: r.txHash });
  log(`  extend_storage${r.txHash ? ` (tx ${r.txHash})` : ''}`);
  const points = recentCheckpoints({ call, adapter });
  const epochs = [...new Set(points.map((p) => Number(p.epoch)))];
  if (!epochs.length) return { holders: 0, epochs, extended: 0, txs };
  const holders = tokenHolders({ call, token: call.view(adapter, 'membership_token', {}) });
  let extended = 0;
  for (const epoch of epochs) {
    for (const part of chunks(holders, MAX_EXTEND_BATCH)) {
      const res = call.send(adapter, 'extend_powers', { epoch, accounts: part });
      extended += Number(res.value ?? 0);
      txs.push({ step: `extend_powers epoch ${epoch}`, txHash: res.txHash });
      log(`  extend_powers epoch ${epoch}: ${res.value} of ${part.length} holders${res.txHash ? ` (tx ${res.txHash})` : ''}`);
    }
  }
  return { holders: holders.length, epochs, extended, txs };
}

export function status({ call, adapter }) {
  const config = call.view(adapter, 'config', {});
  const active = call.view(adapter, 'active_epoch', {});
  const pending = call.view(adapter, 'pending_epoch', {});
  return {
    config,
    nqgRound: call.view(config.source, 'get_current_round', {}),
    active: active === null || active === undefined ? null : call.view(adapter, 'epoch', { id: active }),
    pending: pending === null || pending === undefined ? null : call.view(adapter, 'epoch', { id: pending }),
    checkpoints: recentCheckpoints({ call, adapter })
  };
}

/** The public tribe index of an app (`https://dev.tribes.build` or its full `/api/platform/tribes` URL). */
export function tribesUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('--tribes must be an app origin such as https://dev.tribes.build'); }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('--tribes must use https');
  if (!url.pathname.endsWith('/api/platform/tribes')) url.pathname = `${url.pathname.replace(/\/+$/, '')}/api/platform/tribes`;
  return url.toString();
}

/** The tribes an app's index lists: `{ daoId, status, contracts: { token, governor } }` each. */
export async function fetchTribes(url, fetchImpl = fetch) {
  const res = await fetchImpl(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`the tribe index at ${url} answered ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body?.tribes)) throw new Error(`the tribe index at ${url} returned no tribe list`);
  return body.tribes;
}

/**
 * The NQG adapters of `tribes`, checked on chain: a launched tribe whose Governor's `vote_source` is not its Token
 * and answers `config` as an NQG adapter gated by that Token. The index says which tribes exist and which are still
 * in setup; what each one votes with is read from chain.
 */
export function nqgAdapters({ call, tribes, log = console.log }) {
  const out = [];
  const skipped = [];
  for (const tribe of tribes) {
    const name = tribe.daoId ?? tribe.contracts?.token;
    const token = tribe.contracts?.token;
    const governor = tribe.contracts?.governor;
    if (!token || !governor) { skipped.push({ tribe: name, why: 'no governor in the index' }); continue; }
    if (tribe.status && tribe.status !== 'operational') { skipped.push({ tribe: name, why: 'still in setup' }); continue; }
    let source;
    try {
      source = call.view(governor, 'vote_source', {});
    } catch (error) {
      // A Governor from before vote sources counts token votes; anything else is reported.
      if (isMissingFunction(error?.message)) { skipped.push({ tribe: name, why: 'token-weighted' }); continue; }
      skipped.push({ tribe: name, why: `vote_source failed: ${String(error?.message ?? error).slice(0, 200)}`, failed: true });
      continue;
    }
    if (!source || source === token) { skipped.push({ tribe: name, why: 'token-weighted' }); continue; }
    let config;
    try {
      config = call.view(source, 'config', {});
    } catch {
      skipped.push({ tribe: name, why: 'votes through an adapter that is not NQG' });
      continue;
    }
    if (!config?.source || config.activation_delay === undefined || config.membership_token !== token) {
      skipped.push({ tribe: name, why: 'votes through an adapter that is not this tribe\'s NQG adapter' });
      continue;
    }
    out.push({ tribe: name, adapter: source });
  }
  for (const s of skipped) log(`  skip ${s.tribe}: ${s.why}`);
  return { adapters: out, skipped };
}

/**
 * The scheduled run over `adapters` ({ tribe, adapter }): `sync` without waiting for the activation delay, and
 * `extend` when asked. A failure is recorded and the next tribe goes on.
 */
export async function keepAll({ call, adapters, batch = MAX_STAGE_BATCH, extend: alsoExtend = false, pollMs = 15_000, log = console.log }) {
  const results = [];
  for (const { tribe, adapter } of adapters) {
    log(`${tribe ?? adapter} (adapter ${adapter})`);
    const result = { tribe, adapter };
    try {
      const synced = await sync({ call, adapter, batch, wait: false, prune: true, pollMs, log });
      result.sync = synced.status;
      if (synced.activatesAt) result.activatesAt = synced.activatesAt;
      if (alsoExtend) result.extended = extend({ call, adapter, log }).extended;
    } catch (error) {
      result.error = String(error?.message ?? error).replace(/\bS[A-Z2-7]{55}\b/g, '<redacted-secret>').slice(0, 500);
    }
    log(`  ${result.error ? `failed: ${result.error}` : `sync: ${result.sync}${result.activatesAt ? `; activates at ${new Date(result.activatesAt * 1000).toISOString()}` : ''}${result.extended !== undefined ? `; extended ${result.extended} power entries` : ''}`}`);
    results.push(result);
  }
  return results;
}

export async function main(argv) {
  const opts = parseArgs(argv);
  const call = cliCaller({ source: opts.source, network: opts.network });
  if (opts.command === 'all') {
    const adapters = opts.adapters.map((adapter) => ({ tribe: null, adapter }));
    let skippedFailures = 0;
    if (opts.tribesUrl) {
      const found = nqgAdapters({ call, tribes: await fetchTribes(opts.tribesUrl) });
      skippedFailures = found.skipped.filter((s) => s.failed).length;
      for (const a of found.adapters) if (!adapters.some((b) => b.adapter === a.adapter)) adapters.push(a);
    }
    const results = await keepAll({ call, adapters, batch: opts.batch, extend: opts.extend, pollMs: opts.pollS * 1000 });
    const failed = results.filter((r) => r.error).length + skippedFailures;
    console.log(`all: ${results.length} NQG tribe(s), ${failed} failed`);
    return failed ? 1 : 0;
  }
  if (opts.command === 'status') {
    console.log(JSON.stringify(status({ call, adapter: opts.adapter }), null, 2));
    return 0;
  }
  if (opts.command === 'extend') {
    const out = extend({ call, adapter: opts.adapter });
    console.log(`extended ${out.extended} power entries over ${out.holders} holders in epochs [${out.epochs.join(', ')}]`);
    return 0;
  }
  const out = await sync({ call, adapter: opts.adapter, batch: opts.batch, wait: opts.wait, prune: true, pollMs: opts.pollS * 1000, timeoutMs: opts.timeoutS * 1000 });
  console.log(`sync: ${out.status}${out.epoch ? ` (epoch ${out.epoch})` : ''}${out.activatesAt ? `; activates at ${new Date(out.activatesAt * 1000).toISOString()}` : ''}`);
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    console.error(String(error instanceof Error ? error.message : error).replace(/\bS[A-Z2-7]{55}\b/g, '<redacted-secret>'));
    process.exit(2);
  });
}

