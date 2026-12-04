import { keccak_256 } from '@noble/hashes/sha3.js';
import { Account, Address, Contract, rpc, scValToNative, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

import { SOROBAN_DOMAINS } from '@/config/names';

import type { NameLookup } from './name-input';

// Soroban Domains: `.xlm` names kept in a registry contract. Where it lives (mainnet, for every
// deployment) is set once, in `config/names.ts`. Forward lookup only: the reverse registrar still
// points at the retired V1 registry and returns nothing for V2 names.
//
// This reads the contracts directly instead of using `@creit-tech/sorobandomains-sdk`, which pins
// an older `@stellar/stellar-sdk` and hashes with WASM. The node hashing below matches the SDK's
// `generateNode`.

/** Any well-formed account serves as the simulation source; the SDK uses this one. */
const SIMULATION_ACCOUNT = 'GALAXYVOIDAOPZTDLHILAJQKCVVFMD4IKLXLSZV5YHO7VY74IWZILUTO';

/** Registry error codes (`registry-v2` contract). */
const RECORD_DOESNT_EXIST = 307;
const RECORD_IS_EXPIRED = 308;

const encoder = new TextEncoder();
const hash = (value: string | Uint8Array) => keccak_256(typeof value === 'string' ? encoder.encode(value) : value);

function concat(a: Uint8Array, b: Uint8Array) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/**
 * The registry key of a name: for `c.b.a.xlm`, node = H(H(H(xlm) ‖ H(a))) ‖ H(b)) and so on,
 * with H = keccak-256. Returns the node and whether it names a subdomain.
 */
export function domainNode(name: string): { node: Uint8Array; isSubDomain: boolean } {
  const [tld, root, ...subs] = name.split('.').reverse();
  if (!tld || !root) throw new Error(`Not a full domain: ${name}`);
  let node = hash(concat(hash(tld), hash(root)));
  for (const sub of subs) node = hash(concat(hash(node), hash(sub)));
  return { node, isSubDomain: subs.length > 0 };
}

/** The contract error code in a failed simulation's text (`Error(Contract, #307)`), if any. */
export function contractErrorCode(error: string): number | null {
  const match = /Error\(Contract, #(\d+)\)/.exec(error);
  return match ? Number(match[1]) : null;
}

type Simulator = Pick<rpc.Server, 'simulateTransaction'>;

export async function lookupSorobanDomain(name: string, server?: Simulator): Promise<NameLookup> {
  const { node, isSubDomain } = domainNode(name);
  const tx = new TransactionBuilder(new Account(SIMULATION_ACCOUNT, '0'), {
    fee: '0',
    networkPassphrase: SOROBAN_DOMAINS.network.networkPassphrase
  })
    .setTimeout(0)
    .addOperation(
      new Contract(SOROBAN_DOMAINS.registry).call(
        'record',
        xdr.ScVal.scvVec([
          xdr.ScVal.scvSymbol(isSubDomain ? 'SubDomain' : 'Domain'),
          xdr.ScVal.scvBytes(Buffer.from(node))
        ])
      )
    )
    .build();

  const simulation = await (server ?? new rpc.Server(SOROBAN_DOMAINS.network.rpcUrl)).simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simulation)) {
    const code = contractErrorCode(simulation.error);
    if (code === RECORD_DOESNT_EXIST) return { status: 'not-found', name };
    if (code === RECORD_IS_EXPIRED) return { status: 'expired', name };
    throw new Error(`Soroban Domains lookup failed: ${simulation.error.split('\n')[0]}`);
  }
  if (!rpc.Api.isSimulationSuccess(simulation) || !simulation.result) {
    throw new Error('Soroban Domains lookup returned no result');
  }

  // record() returns (Domain, Option<SubDomain>). A subdomain resolves to its own address only,
  // never its parent's.
  const [domain, subDomain] = scValToNative(simulation.result.retval) as [
    { address?: unknown } | null | undefined,
    { address?: unknown } | null | undefined
  ];
  const address = isSubDomain ? subDomain?.address : domain?.address;
  if (typeof address !== 'string') throw new Error('Soroban Domains record has no address');
  return { status: 'found', name, address, source: 'soroban-domains' };
}

/**
 * Whether `address` owns at least one name (its name NFT balance). Owning a name is not the same
 * as a name pointing here: an owner can point their name at another address.
 */
export async function ownsSorobanDomain(address: string, server?: Simulator): Promise<boolean> {
  const tx = new TransactionBuilder(new Account(SIMULATION_ACCOUNT, '0'), {
    fee: '0',
    networkPassphrase: SOROBAN_DOMAINS.network.networkPassphrase
  })
    .setTimeout(0)
    .addOperation(new Contract(SOROBAN_DOMAINS.nameNft).call('balance', new Address(address).toScVal()))
    .build();
  const simulation = await (server ?? new rpc.Server(SOROBAN_DOMAINS.network.rpcUrl)).simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(simulation) || !simulation.result) {
    throw new Error('Soroban Domains ownership check failed');
  }
  return Number(scValToNative(simulation.result.retval)) > 0;
}
