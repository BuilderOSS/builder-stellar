import { Keypair } from '@stellar/stellar-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Chosen names against a real database, connected as app_writer, so these also prove its grants
 * are enough. db/test-migrations.sh runs them with TEST_APPDATA_DATABASE_URL set to its scratch
 * database (pnpm db:test); without it they are skipped.
 */
const url = process.env.TEST_APPDATA_DATABASE_URL;

describe.skipIf(!url)('chosen names store (app_writer)', () => {
  let store: typeof import('./chosen-names');

  beforeAll(async () => {
    process.env.APP_WRITER_DATABASE_URL = url;
    store = await import('./chosen-names');
  });

  afterAll(async () => {
    const pool = (globalThis as unknown as { appdataPool?: { end(): Promise<void> } }).appdataPool;
    await pool?.end();
  });

  it('has no choice for a new account', async () => {
    await expect(store.chosenToken(Keypair.random().publicKey())).resolves.toBeNull();
  });

  it('saves a choice and replaces it with the next one', async () => {
    const account = Keypair.random().publicKey();
    await store.chooseToken(account, 3);
    await expect(store.chosenToken(account)).resolves.toBe(3);
    await store.chooseToken(account, 5);
    await expect(store.chosenToken(account)).resolves.toBe(5);
  });

  it('refuses an address that is not an account', async () => {
    await expect(store.chooseToken('not-an-account', 1)).rejects.toThrow();
  });
});
