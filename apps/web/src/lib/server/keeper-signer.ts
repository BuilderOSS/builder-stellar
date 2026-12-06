import 'server-only';

import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import { contract, Keypair } from '@stellar/stellar-sdk';

import { type SyncApi } from '@/lib/nqg-sync';
import { adapterSyncApi, type ChainConfig, probeCall, readOptions, type SpecClient } from '@/lib/nqg-sync-api';
import { waitForConfirmation } from '@/lib/transaction-confirmation';

/**
 * The keeper's signing key on the server: the renewal payer (docs/KEY_CUSTODY.md#renewal-payer), set as
 * `KEEPER_SECRET_KEY`. It only pays fees for permissionless calls and holds no admin rights anywhere.
 * This module is server-only (`server-only` fails a client build that imports it, and an ESLint rule keeps
 * it out of components). The secret is never logged or returned: only the public key leaves this module.
 */
export type KeeperSigner = {
  publicKey: string;
  signTransaction: ReturnType<typeof contract.basicNodeSigner>['signTransaction'];
};

export class KeeperKeyError extends Error {}

/** The signer for `secret` on `passphrase`. Throws `KeeperKeyError`, which never quotes the secret. */
export function keeperSigner(secret: string, passphrase: string): KeeperSigner {
  let keypair: Keypair;
  try {
    keypair = Keypair.fromSecret(secret.trim());
  } catch {
    throw new KeeperKeyError('KEEPER_SECRET_KEY is not a valid Stellar secret key.');
  }
  const { signTransaction } = contract.basicNodeSigner(keypair, passphrase);
  return { publicKey: keypair.publicKey(), signTransaction };
}

/** Remove anything shaped like a Stellar secret key from text that may be logged or returned. */
export function redactSecrets(text: string): string {
  return text.replace(/\bS[A-Z2-7]{55}\b/g, '<redacted-secret>');
}

/** Raised by a send once the run's time is up. The sync resumes from the adapter's state on the next run. */
export class KeeperOutOfTime extends Error {
  constructor() {
    super('The run ran out of time; the next run continues from here.');
  }
}

/**
 * An adapter's sync calls signed by the keeper: the same spec client and confirmation as the founder's
 * `nqgSyncApi`, with the keeper's key in place of the wallet. A send after `sendBy` (ms) is refused with
 * `KeeperOutOfTime` before it is signed.
 */
export async function keeperSyncApi(
  config: ChainConfig,
  signer: KeeperSigner,
  adapter: string,
  sendBy: number = Number.POSITIVE_INFINITY,
  now: () => number = Date.now
): Promise<SyncApi & { restages: boolean }> {
  const client = (await contract.Client.from({
    ...readOptions(config),
    contractId: adapter,
    publicKey: signer.publicKey,
    signTransaction: signer.signTransaction,
    // As the browser does: archived state the call touches is restored first, paid by the keeper.
    restore: true
  } as contract.ClientOptions)) as SpecClient;
  return adapterSyncApi(client, async (assembled) => {
    if (now() > sendBy) throw new KeeperOutOfTime();
    const sent = await assembled.signAndSend();
    const hash = sent.sendTransactionResponse?.hash ?? '';
    await waitForConfirmation(hash, config.rpcUrl);
    return hash;
  });
}

/** A Governor's `vote_source`, simulated without a signer. */
export async function readVoteSource(config: ChainConfig, governor: string) {
  const client = new GovernorClient({ ...readOptions(config), contractId: governor });
  return probeCall(client as unknown as SpecClient, 'vote_source');
}

/** A contract's `config`, simulated without a signer; a failure to load its spec is a failed probe. */
export async function readAdapterConfig(config: ChainConfig, adapter: string) {
  try {
    const client = (await contract.Client.from({ ...readOptions(config), contractId: adapter })) as SpecClient;
    return await probeCall(client, 'config');
  } catch (error) {
    return { ok: false as const, code: null, text: error instanceof Error ? error.message : String(error) };
  }
}
