import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ poolGate: vi.fn() }));
vi.mock('@builder-stellar/marketplace-bindings', () => ({
  Client: class {
    pool_gate = mocks.poolGate;
  }
}));

import { marketHasSaleGates } from './client';

const options = { contractId: 'CMARKET', rpcUrl: 'https://rpc.example', networkPassphrase: 'Test SDF Network' };

describe('whether the market has sale gates', () => {
  it('is true when pool_gate answers', async () => {
    mocks.poolGate.mockResolvedValueOnce({ result: { tag: 'Open', values: undefined } });
    await expect(marketHasSaleGates(options)).resolves.toBe(true);
    expect(mocks.poolGate).toHaveBeenLastCalledWith({ pool_id: 0 });
  });

  it('is false for a release before private sales (no pool_gate)', async () => {
    mocks.poolGate.mockRejectedValueOnce(
      new Error(
        'Transaction simulation failed: "HostError: Error(WasmVm, MissingValue)\n\nEvent log: trying to invoke non-existent contract function"'
      )
    );
    await expect(marketHasSaleGates(options)).resolves.toBe(false);
  });

  it('fails rather than guessing when the RPC cannot answer', async () => {
    mocks.poolGate.mockRejectedValueOnce(new Error('fetch failed'));
    await expect(marketHasSaleGates(options)).rejects.toThrow('fetch failed');
  });
});
