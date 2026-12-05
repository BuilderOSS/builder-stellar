import 'server-only';

import { Client as ManagerClient } from '@builder-stellar/manager-bindings';
import { xdr } from '@stellar/stellar-sdk';
import { Server } from '@stellar/stellar-sdk/rpc';
import { Buffer } from 'buffer';

import { CODE_WARN_DAYS, type LedgerRead, rpcLedgerRead } from '@/lib/chain-reads/renewal';
import type { DeploymentConfig } from '@/lib/deployment-config';
import { CURRENT_SLOTS, IMPLEMENTATION_NAMES } from '@/lib/platform/config';
import { indexedRegistry } from '@/lib/platform/indexed';
import { LEDGERS_PER_DAY } from '@/lib/ttl-expiry';

/**
 * The weekly shared-code check (`/api/cron/code-ttl`): `scripts/renew-code-ttl.mjs --dry-run` for the code
 * hashes only. It reads the hashes the platform keeps alive (the Manager's own, what new tribes get, each
 * name's latest, and every hash a tribe runs) and how long each code entry lives. It sends nothing.
 */

export type CodeTtlRow = { hash: string; label: string; daysLeft: number | null };
export type CodeTtlReport = { latestLedger: number; rows: CodeTtlRow[]; errors: string[] };

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const codeKey = (hash: string) =>
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, 'hex') }));

/** The hashes to check, labelled by why, from what the Manager and the index say. */
export async function platformCodeHashes(
  config: Pick<DeploymentConfig, 'rpcUrl' | 'networkPassphrase' | 'managerAddress'>
): Promise<{ hashes: Map<string, string>; errors: string[] }> {
  const manager = new ManagerClient({
    contractId: config.managerAddress,
    rpcUrl: config.rpcUrl,
    networkPassphrase: config.networkPassphrase,
    allowHttp: config.rpcUrl.startsWith('http://')
  });
  const errors: string[] = [];
  const attempt = async <T>(label: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (error) {
      errors.push(`${label}: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`);
      return null;
    }
  };
  const [own, current, indexed, ...pointers] = await Promise.all([
    attempt('wasm_hash', async () => (await manager.wasm_hash()).result),
    attempt('current_implementations', async () => (await manager.current_implementations()).result),
    attempt('registry index', indexedRegistry),
    ...IMPLEMENTATION_NAMES.map((name) =>
      attempt(`latest_pointer(${name})`, async () => (await manager.latest_pointer({ name })).result)
    )
  ]);
  const hashes = new Map<string, string>();
  const add = (hash: string | null | undefined, label: string) => {
    if (hash && /^[0-9a-f]{64}$/i.test(hash) && !hashes.has(hash)) hashes.set(hash, label);
  };
  if (own) add(hex(own), 'Manager (running)');
  if (current) {
    for (const slot of Object.keys(CURRENT_SLOTS) as Array<keyof typeof CURRENT_SLOTS>) {
      add(hex(current[slot]), `${slot} (new tribes)`);
    }
  }
  IMPLEMENTATION_NAMES.forEach((name, i) => {
    const pointer = pointers[i];
    if (pointer) add(hex(pointer.wasm_hash), `${name} (latest)`);
  });
  for (const hash of indexed?.runningHashes ?? []) add(hash, 'run by a tribe');
  return { hashes, errors };
}

/** Days left on each hash's code entry; null when the entry is archived or missing. */
export async function codeTtlReport(hashes: Map<string, string>, read: LedgerRead): Promise<CodeTtlReport> {
  const list = [...hashes];
  const { latestLedger, entries } = await read(list.map(([hash]) => codeKey(hash)));
  const rows = list.map(([hash, label]) => {
    const entry = entries.get(codeKey(hash).toXDR('base64'));
    const left = entry && entry.liveUntil >= latestLedger ? (entry.liveUntil - latestLedger) / LEDGERS_PER_DAY : null;
    return { hash, label, daysLeft: left === null ? null : Math.floor(left) };
  });
  return { latestLedger, rows, errors: [] };
}

/** Rows that need a renewal now: archived, or under `CODE_WARN_DAYS` (60). */
export function codeNeedingRenewal(report: CodeTtlReport): CodeTtlRow[] {
  return report.rows.filter((row) => row.daysLeft === null || row.daysLeft < CODE_WARN_DAYS);
}

export async function checkPlatformCode(config: DeploymentConfig): Promise<CodeTtlReport> {
  const { hashes, errors } = await platformCodeHashes(config);
  const rpc = new Server(config.rpcUrl, { allowHttp: config.rpcUrl.startsWith('http://') });
  const report = hashes.size ? await codeTtlReport(hashes, rpcLedgerRead(rpc)) : { latestLedger: 0, rows: [] };
  return { ...report, errors };
}
