import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  auctionAuction: { findMany: vi.fn() },
  claimsList: { findMany: vi.fn() }
}));
vi.mock('@/lib/prisma', () => ({ prisma: db }));
vi.mock('@/lib/dao-db', () => ({ getDeploymentNetwork: vi.fn(), verifyRows: vi.fn() }));

const { feedPaymentAssets } = await import('./goldsky');

const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const feedRow = (contractRole: string, topics: object, args: object = {}, contractId = 'claims-a') => ({
  daoId: 'dao-a',
  contractId,
  contractRole,
  tokenId: null,
  topics: JSON.stringify(topics),
  args: JSON.stringify(args)
});

describe('feed payment assets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.auctionAuction.findMany.mockResolvedValue([]);
    db.claimsList.findMany.mockResolvedValue([
      { contractId: 'claims-a', listId: 0n, asset: USDC },
      { contractId: 'claims-a', listId: 1n, asset: XLM }
    ]);
  });

  it('takes a claim or launch-drive payment’s asset from its claim list', async () => {
    const assets = await feedPaymentAssets('deployment-a', [
      feedRow('claims', { list_id: 0, claimer: 'G' }, { paid: '10' }),
      feedRow('claims', { list_id: 1 }, { amount: '10' }),
      feedRow('claims', { list_id: 7 }),
      feedRow('claims', {}, {}),
      feedRow('marketplace', {}, { payment_asset: XLM }, 'market-a')
    ]);
    expect(assets).toEqual([USDC, XLM, null, null, XLM]);
    expect(db.claimsList.findMany).toHaveBeenCalledWith({
      where: { deploymentId: 'deployment-a', contractId: { in: ['claims-a'] }, listId: { in: [0n, 1n, 7n] } },
      select: { contractId: true, listId: true, asset: true }
    });
  });

  it('reads no claim lists when the page has no claims rows', async () => {
    await feedPaymentAssets('deployment-a', [feedRow('marketplace', {}, {}, 'market-a')]);
    expect(db.claimsList.findMany).not.toHaveBeenCalled();
  });
});
