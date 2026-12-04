/**
 * Sale gates on the Marketplace (docs/designs/private-sales.md): who may buy from a pool or buy
 * a resale, and the locked-tribe listing path through `agent_transfer`.
 */
import type { Client as MarketplaceClient } from '@builder-stellar/marketplace-bindings';
import { contract } from '@stellar/stellar-sdk';
import type { AssembledTransaction } from '@stellar/stellar-sdk/contract';
import { Buffer } from 'buffer';

import { getDeploymentConfig } from '@/lib/deployment-config';
import type { ChainSaleGate } from '@/lib/sale-gates/gate';
import { type GateAdmission, gateAdmission, readLiveGate } from '@/lib/sale-gates/server';

import { MarketplaceError } from './query';

type TokenReads = {
  balance: (args: { account: string }) => Promise<{ result: number }>;
  transfers_locked: () => Promise<{ result: boolean }>;
  transfer_agents: () => Promise<{ result: string[] }>;
};

type Scope = { token: string; address: string };

function admissionScope(token: string) {
  return { network: getDeploymentConfig().networkPassphrase, token };
}

/** Whether `address` may buy from pool `poolId`, with its proof. */
export async function poolAdmission(
  client: MarketplaceClient,
  token: TokenReads,
  poolId: number,
  { token: tokenId, address }: Scope
): Promise<GateAdmission> {
  const read = await readLiveGate(
    () => client.pool_gate({ pool_id: poolId }) as unknown as Promise<{ result: ChainSaleGate }>
  );
  return gateAdmission(read, 'pool', admissionScope(tokenId), address, async (account) =>
    Number((await token.balance({ account })).result)
  );
}

/** Whether `address` may buy a resale, with its proof. */
export async function resaleAdmission(
  client: MarketplaceClient,
  token: TokenReads,
  { token: tokenId, address }: Scope
): Promise<GateAdmission> {
  const read = await readLiveGate(() => client.resale_gate() as unknown as Promise<{ result: ChainSaleGate }>);
  return gateAdmission(read, 'resale', admissionScope(tokenId), address, async (account) =>
    Number((await token.balance({ account })).result)
  );
}

/** Refuse before simulating, with the gate's own line, when the wallet is not admitted. */
export function requireAdmitted(admission: GateAdmission) {
  if (!admission.admitted) throw new MarketplaceError(admission.reason ?? 'This wallet cannot buy here.', 403);
}

/** The proof as the bindings take it. */
export function proofBytes(proof: string[]): Buffer[] {
  return proof.map((hex) => Buffer.from(hex, 'hex'));
}

/**
 * Whether `list` escrows through the Token's `agent_transfer`: the tribe is locked, the
 * Marketplace is one of its transfer agents, and the resale gate is not Open (the contract's
 * `lists_as_agent`). Then a member lists with their own signature and no approval step.
 */
export async function listsAsAgent(client: MarketplaceClient, token: TokenReads, market: string) {
  if (!(await token.transfers_locked()).result) return false;
  const read = await readLiveGate(() => client.resale_gate() as unknown as Promise<{ result: ChainSaleGate }>);
  if (read.legacy || read.gate.kind === 'open') return false;
  return (await token.transfer_agents()).result.includes(market);
}

type LegacyMarket = {
  buy_from_pool: (args: Record<string, unknown>, options?: unknown) => Promise<AssembledTransaction<void>>;
  buy: (args: Record<string, unknown>, options?: unknown) => Promise<AssembledTransaction<void>>;
};

/**
 * A Marketplace on code older than sale gates: its `buy` and `buy_from_pool` take no proof, so
 * the call is built from the contract's own on-chain spec instead of these bindings.
 */
export async function legacyMarketplace(contractId: string, publicKey: string): Promise<LegacyMarket> {
  const network = getDeploymentConfig();
  return (await contract.Client.from({
    contractId,
    rpcUrl: network.rpcUrl,
    networkPassphrase: network.networkPassphrase,
    publicKey,
    allowHttp: network.name === 'local'
  })) as unknown as LegacyMarket;
}
