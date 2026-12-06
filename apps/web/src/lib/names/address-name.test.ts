import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = `G${'A'.repeat(55)}`;
const CONTRACT = 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526';

const mocks = vi.hoisted(() => ({ chosen: vi.fn(), nameFor: vi.fn() }));
vi.mock('./chosen-names', () => ({ chosenToken: mocks.chosen }));
vi.mock('./owned-names', () => ({ nameForAddress: mocks.nameFor }));

import { clearServerCache } from '@/lib/server-cache';

import { addressName } from './resolve-name';

beforeEach(() => {
  vi.clearAllMocks();
  clearServerCache();
  mocks.nameFor.mockResolvedValue({ name: 'shown.xlm', tokenId: 5 });
});

describe('addressName', () => {
  it('tries the account’s chosen name before the one this browser showed last time', async () => {
    mocks.chosen.mockResolvedValue(5);
    await addressName(ME, 3, 'testnet');
    expect(mocks.nameFor).toHaveBeenCalledWith(ME, [5, 3]);
  });

  it('uses the hint alone when the account chose nothing', async () => {
    mocks.chosen.mockResolvedValue(null);
    await addressName(ME, 3, 'testnet');
    expect(mocks.nameFor).toHaveBeenCalledWith(ME, [3]);
  });

  it('still shows a name when the choice cannot be read', async () => {
    mocks.chosen.mockRejectedValue(new Error('database down'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(addressName(ME, undefined, 'testnet')).resolves.toEqual({ name: 'shown.xlm', tokenId: 5 });
    expect(mocks.nameFor).toHaveBeenCalledWith(ME, []);
    warn.mockRestore();
  });

  it('never looks up a contract address off mainnet', async () => {
    await expect(addressName(CONTRACT, undefined, 'testnet')).resolves.toBeNull();
    expect(mocks.chosen).not.toHaveBeenCalled();
    expect(mocks.nameFor).not.toHaveBeenCalled();
  });
});
