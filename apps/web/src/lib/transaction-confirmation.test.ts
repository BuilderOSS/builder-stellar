import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => ({ getTransaction: vi.fn() }));
vi.mock('@stellar/stellar-sdk/rpc', () => ({
  Server: class {
    getTransaction = rpc.getTransaction;
  }
}));
import { ConfirmationUnknownError, isConfirmationUnknown, waitForConfirmation } from './transaction-confirmation';

describe('transaction confirmation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    rpc.getTransaction.mockReset();
  });
  afterEach(() => vi.useRealTimers());
  it('surfaces terminal FAILED immediately, not as a later timeout', async () => {
    rpc.getTransaction.mockResolvedValue({ status: 'FAILED' });
    await expect(waitForConfirmation('hash', 'https://rpc.test')).rejects.toThrow('failed on the network');
    expect(rpc.getTransaction).toHaveBeenCalledTimes(1);
  });
  it('retries transport errors/NOT_FOUND then returns a successful receipt', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    rpc.getTransaction
      .mockRejectedValueOnce(new Error('RPC unavailable'))
      .mockResolvedValueOnce({ status: 'NOT_FOUND' })
      .mockResolvedValue({ status: 'SUCCESS', txHash: 'hash', ledger: 20 });
    const result = waitForConfirmation('hash', 'http://localhost:8000/rpc', { pollInterval: 10 });
    await vi.runAllTimersAsync();
    await expect(result).resolves.toMatchObject({ status: 'SUCCESS', ledger: 20 });
  });
  it('times out only for unresolved transactions, and requires a hash', async () => {
    rpc.getTransaction.mockResolvedValue({ status: 'NOT_FOUND' });
    const result = expect(
      waitForConfirmation('hash', 'https://rpc.test', { timeout: 20, pollInterval: 10 })
    ).rejects.toThrow('isn’t confirmed yet');
    await vi.runAllTimersAsync();
    await result;
    await expect(waitForConfirmation('', 'https://rpc.test')).rejects.toThrow('hash is required');
  });
  it('reports a timeout as an unknown confirmation that keeps the hash, never as a failure', async () => {
    rpc.getTransaction.mockResolvedValue({ status: 'NOT_FOUND' });
    const result = waitForConfirmation('abc', 'https://rpc.test', { timeout: 20, pollInterval: 10 }).catch(
      (error: unknown) => error
    );
    await vi.runAllTimersAsync();
    const error = await result;
    expect(error).toBeInstanceOf(ConfirmationUnknownError);
    expect(isConfirmationUnknown(error)).toBe(true);
    expect((error as ConfirmationUnknownError).hash).toBe('abc');
    // Members see the message as is: no raw hash, no milliseconds.
    expect((error as Error).message).toBe(
      'This transaction was sent but isn’t confirmed yet. Check it before you try again.'
    );
    rpc.getTransaction.mockResolvedValue({ status: 'FAILED' });
    const failed = await waitForConfirmation('abc', 'https://rpc.test').catch((e: unknown) => e);
    expect(isConfirmationUnknown(failed)).toBe(false);
  });
});
