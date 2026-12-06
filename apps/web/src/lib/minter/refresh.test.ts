import { describe, expect, it } from 'vitest';

import { isClaimRefreshKey } from './refresh';

const TOKEN = `C${'A'.repeat(55)}`;
const OTHER = `C${'B'.repeat(55)}`;

describe('isClaimRefreshKey', () => {
  it('refreshes the claims, member directory and token holder reads for this tribe', () => {
    for (const kind of ['minter', 'member-directory', 'token-holder'])
      expect(isClaimRefreshKey([kind, 'dep', TOKEN], 'dep', TOKEN)).toBe(true);
  });

  it("refreshes the wallet's member lookup, so a members-only site lets a new member in", () => {
    expect(isClaimRefreshKey(`/api/dao/${TOKEN}/members?address=GALICE`, 'dep', TOKEN)).toBe(true);
  });

  it("refreshes the wallet's on-chain membership check for this tribe only", () => {
    expect(isClaimRefreshKey(['chain-membership', TOKEN, 'rpc', 'net', 'GALICE'], 'dep', TOKEN)).toBe(true);
    expect(isClaimRefreshKey(['chain-membership', OTHER, 'rpc', 'net', 'GALICE'], 'dep', TOKEN)).toBe(false);
  });

  it('leaves other tribes, deployments and reads alone', () => {
    expect(isClaimRefreshKey(['minter', 'dep', OTHER], 'dep', TOKEN)).toBe(false);
    expect(isClaimRefreshKey(['minter', 'other', TOKEN], 'dep', TOKEN)).toBe(false);
    expect(isClaimRefreshKey(['proposals', 'dep', TOKEN], 'dep', TOKEN)).toBe(false);
    expect(isClaimRefreshKey(`/api/dao/${OTHER}/members?address=GALICE`, 'dep', TOKEN)).toBe(false);
    expect(isClaimRefreshKey(`/api/dao/${TOKEN}/members?limit=100&offset=0`, 'dep', TOKEN)).toBe(false);
    expect(isClaimRefreshKey(null, 'dep', TOKEN)).toBe(false);
  });
});
