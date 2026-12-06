import { describe, expect, it } from 'vitest';

import { sectionSchemas } from '@/lib/create-dao-schema';
import {
  MAX_NQG_ACTIVATION_DELAY,
  MIN_NQG_ACTIVATION_DELAY,
  minNqgActivationDelay,
  NQG_CYCLE_TOO_LONG,
  nqgDelayForTimings
} from '@/lib/nqg';
import { defaultConfiguration } from '@/stores/create-dao-store';

// The Manager refuses an NQG adapter whose wait is shorter than the Governor's cycle plus a day
// (`InvalidNqgConfig`, 7151), so members can vote to drop a bad round before it counts.
describe('the NQG activation delay', () => {
  it('is at least the wait before voting opens, the voting period, and the safety delay, plus a day', () => {
    expect(MIN_NQG_ACTIVATION_DELAY).toBe(86_400);
    expect(minNqgActivationDelay({ votingDelay: 300, votingPeriod: 300, queueDelay: 300 })).toBe(87_300);
  });

  it('starts a new draft at the shortest wait its timings allow', () => {
    const { governance } = defaultConfiguration('testnet');
    expect(governance.nqgActivationDelay).toBe(minNqgActivationDelay(governance));
    expect(governance.nqgActivationDelay).toBe(86_400 + 259_200 + 3_600 + 86_400);
  });

  it('refuses a shorter wait on the Voting step with NQG on, and ignores it with NQG off', () => {
    const governance = { ...defaultConfiguration('testnet').governance, nqgEnabled: true };
    expect(sectionSchemas.governance.safeParse(governance).success).toBe(true);

    const short = { ...governance, nqgActivationDelay: minNqgActivationDelay(governance) - 1 };
    const result = sectionSchemas.governance.safeParse(short);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['nqgActivationDelay'],
      message: expect.stringContaining('At least 5 days 1 hour')
    });
    expect(sectionSchemas.governance.safeParse({ ...short, nqgEnabled: false }).success).toBe(true);

    // A slower pace needs a longer wait.
    const slower = { ...governance, votingPeriod: governance.votingPeriod + 3_600 };
    expect(sectionSchemas.governance.safeParse(slower).success).toBe(false);
    expect(
      sectionSchemas.governance.safeParse({ ...slower, nqgActivationDelay: minNqgActivationDelay(slower) }).success
    ).toBe(true);
  });

  it('asks for shorter timings when no wait fits under the 30-day cap', () => {
    const governance = { ...defaultConfiguration('testnet').governance, nqgEnabled: true };
    // 29 days of cycle plus the 1-day floor is exactly the cap: still possible.
    const fits = { ...governance, votingDelay: 2_505_600 - governance.votingPeriod - governance.queueDelay };
    expect(minNqgActivationDelay(fits)).toBe(MAX_NQG_ACTIVATION_DELAY);
    expect(sectionSchemas.governance.safeParse({ ...fits, nqgActivationDelay: MAX_NQG_ACTIVATION_DELAY }).success).toBe(
      true
    );

    const tooLong = { ...fits, votingDelay: fits.votingDelay + 1, nqgActivationDelay: MAX_NQG_ACTIVATION_DELAY };
    const result = sectionSchemas.governance.safeParse(tooLong);
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['nqgActivationDelay'], message: NQG_CYCLE_TOO_LONG })
    ]);
    expect(sectionSchemas.governance.safeParse({ ...tooLong, nqgEnabled: false }).success).toBe(true);
  });
});

describe('the NQG wait when the voting pace changes', () => {
  const day = 86_400;
  const balanced = { votingDelay: day, votingPeriod: 3 * day, queueDelay: day };
  const deliberate = { votingDelay: 2 * day, votingPeriod: 7 * day, queueDelay: day };

  it('follows the minimum when the wait was at it, up and down', () => {
    expect(nqgDelayForTimings(minNqgActivationDelay(balanced), balanced, deliberate)).toBe(
      minNqgActivationDelay(deliberate)
    );
    expect(nqgDelayForTimings(minNqgActivationDelay(deliberate), deliberate, balanced)).toBe(
      minNqgActivationDelay(balanced)
    );
  });

  it('raises a chosen wait that is now too short, and keeps one that still fits', () => {
    expect(nqgDelayForTimings(7 * day, balanced, deliberate)).toBe(minNqgActivationDelay(deliberate));
    expect(nqgDelayForTimings(20 * day, balanced, deliberate)).toBeNull();
  });

  it('leaves the wait when no wait fits the new timings', () => {
    const long = { votingDelay: 10 * day, votingPeriod: 15 * day, queueDelay: 10 * day };
    expect(nqgDelayForTimings(minNqgActivationDelay(balanced), balanced, long)).toBeNull();
    expect(MAX_NQG_ACTIVATION_DELAY).toBe(30 * day);
  });
});
