import { describe, expect, it } from 'vitest';

import {
  validateAuctionTimeBuffer,
  validateProposalActionCount,
  validateProposalThreshold,
  validateQuorumBps,
  validateVotingDelay,
  validateVotingPeriod
} from './governance-limits';

describe('governance limits', () => {
  it('bounds voting timings to 300..=2_592_000 seconds', () => {
    expect(validateVotingDelay(299)).not.toBeNull();
    expect(validateVotingDelay(300)).toBeNull();
    expect(validateVotingPeriod(2_592_000)).toBeNull();
    expect(validateVotingPeriod(2_592_001)).not.toBeNull();
    expect(validateVotingPeriod(1.5)).not.toBeNull();
  });

  it('bounds the auction time buffer to 60..=86_400', () => {
    expect(validateAuctionTimeBuffer(0)).not.toBeNull();
    expect(validateAuctionTimeBuffer(1)).not.toBeNull();
    expect(validateAuctionTimeBuffer(59)).not.toBeNull();
    expect(validateAuctionTimeBuffer(60)).toBeNull();
    expect(validateAuctionTimeBuffer(86_400)).toBeNull();
    expect(validateAuctionTimeBuffer(86_401)).not.toBeNull();
  });

  it('bounds quorum to 1..=5_000 bps (common::MAX_QUORUM_BPS)', () => {
    expect(validateQuorumBps(0)).not.toBeNull();
    expect(validateQuorumBps(1)).toBeNull();
    expect(validateQuorumBps(5_000)).toBeNull();
    expect(validateQuorumBps(5_001)).not.toBeNull();
    expect(validateQuorumBps(10_000)).not.toBeNull();
  });

  it('requires an absolute proposal threshold of at least 1 vote', () => {
    expect(validateProposalThreshold(0)).not.toBeNull();
    expect(validateProposalThreshold(0n)).not.toBeNull();
    expect(validateProposalThreshold(1n)).toBeNull();
    expect(validateProposalThreshold(5000)).toBeNull();
  });

  it('caps proposals at 20 actions', () => {
    expect(validateProposalActionCount(20)).toBeNull();
    expect(validateProposalActionCount(21)).not.toBeNull();
  });
});
