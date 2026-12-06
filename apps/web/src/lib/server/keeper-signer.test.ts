import { Keypair, Networks } from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ from: vi.fn(), confirm: vi.fn() }));
vi.mock('@stellar/stellar-sdk', async (importOriginal) => {
  const original = await importOriginal<typeof import('@stellar/stellar-sdk')>();
  return { ...original, contract: { ...original.contract, Client: { from: mocks.from } } };
});
vi.mock('@/lib/transaction-confirmation', () => ({ waitForConfirmation: mocks.confirm }));

import { KeeperKeyError, KeeperOutOfTime, keeperSigner, keeperSyncApi, redactSecrets } from './keeper-signer';

const config = { name: 'testnet' as const, rpcUrl: 'https://rpc.example', passphrase: Networks.TESTNET };
const ADAPTER = 'CADAPTER';

/** An assembled call whose simulation returned `value`, and which records being signed and sent. */
function assembled(value: unknown) {
  return {
    result: { unwrap: () => value },
    signAndSend: vi.fn(async () => ({ sendTransactionResponse: { hash: 'ab'.repeat(32) } }))
  };
}

function fakeClient() {
  const calls: Array<[string, unknown]> = [];
  const made: Record<string, ReturnType<typeof assembled>> = {};
  const method = (name: string, value: unknown) =>
    vi.fn(async (args?: unknown) => {
      calls.push([name, args]);
      made[name] = assembled(value);
      return made[name];
    });
  return {
    calls,
    made,
    client: {
      spec: { errorCases: () => [] },
      pending_epoch: method('pending_epoch', 3),
      epoch: method('epoch', { state: { tag: 'Open' }, staged_at: null }),
      config: method('config', { activation_delay: 86_400n }),
      open_epoch: method('open_epoch', 4),
      stage: method('stage', 0),
      prune: method('prune', 0),
      activate: method('activate', undefined),
      abandon_epoch: method('abandon_epoch', undefined),
      checkpoint_count: method('checkpoint_count', 1)
    }
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('keeperSigner', () => {
  it('signs with the key and exposes only its public key', () => {
    const keypair = Keypair.random();
    const signer = keeperSigner(keypair.secret(), Networks.TESTNET);
    expect(signer.publicKey).toBe(keypair.publicKey());
    expect(JSON.stringify(signer)).not.toContain(keypair.secret());
  });

  it('refuses a malformed key without quoting it', () => {
    const bad = 'SNOTAREALKEY';
    expect(() => keeperSigner(bad, Networks.TESTNET)).toThrow(KeeperKeyError);
    try {
      keeperSigner(bad, Networks.TESTNET);
    } catch (error) {
      expect(String((error as Error).message)).not.toContain(bad);
    }
  });

  it('redacts anything shaped like a secret key', () => {
    const secret = Keypair.random().secret();
    expect(redactSecrets(`failed for ${secret}`)).toBe('failed for <redacted-secret>');
  });
});

describe('keeperSyncApi', () => {
  it('builds the spec client with the keeper as signer, and signs, sends and confirms a call', async () => {
    const { client, calls, made } = fakeClient();
    mocks.from.mockResolvedValue(client);
    const signer = keeperSigner(Keypair.random().secret(), Networks.TESTNET);
    const api = await keeperSyncApi(config, signer, ADAPTER);

    const options = mocks.from.mock.calls[0]![0];
    expect(options).toMatchObject({
      contractId: ADAPTER,
      rpcUrl: config.rpcUrl,
      networkPassphrase: Networks.TESTNET,
      publicKey: signer.publicKey,
      restore: true
    });
    expect(options.signTransaction).toBe(signer.signTransaction);
    expect(api.restages).toBe(true);

    expect(await api.pendingEpoch()).toBe(3);
    expect(await api.activationDelay()).toBe(86_400);
    expect(await api.send('open_epoch', { restage: false })).toBe(4);
    expect(calls).toContainEqual(['open_epoch', { restage: false }]);
    expect(made.open_epoch!.signAndSend).toHaveBeenCalledTimes(1);
    expect(mocks.confirm).toHaveBeenCalledWith('ab'.repeat(32), config.rpcUrl);
    // Reads only simulate.
    expect(made.pending_epoch!.signAndSend).not.toHaveBeenCalled();
  });

  it('never signs a call the contract refuses in simulation', async () => {
    const { client } = fakeClient();
    const refused = {
      result: {
        unwrap: () => {
          throw new Error('Error(Contract, #7907)');
        }
      },
      signAndSend: vi.fn()
    };
    client.open_epoch = vi.fn(async () => refused) as unknown as typeof client.open_epoch;
    mocks.from.mockResolvedValue(client);
    const api = await keeperSyncApi(config, keeperSigner(Keypair.random().secret(), Networks.TESTNET), ADAPTER);
    await expect(api.send('open_epoch', { restage: false })).rejects.toThrow('7907');
    expect(refused.signAndSend).not.toHaveBeenCalled();
  });

  it('refuses to sign after the send cut-off', async () => {
    const { client, made } = fakeClient();
    mocks.from.mockResolvedValue(client);
    let clock = 0;
    const api = await keeperSyncApi(
      config,
      keeperSigner(Keypair.random().secret(), Networks.TESTNET),
      ADAPTER,
      1_000,
      () => clock
    );
    clock = 1_001;
    await expect(api.send('stage', { epoch: 3, max: 40 })).rejects.toBeInstanceOf(KeeperOutOfTime);
    expect(made.stage!.signAndSend).not.toHaveBeenCalled();
  });
});
