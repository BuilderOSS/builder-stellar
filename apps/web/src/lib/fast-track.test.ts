import { describe, expect, it } from 'vitest';

import { callsFastTrackGate, supermajorityActionNote } from './fast-track';

describe('supermajorityActionNote', () => {
  const fast = { thresholdBps: 7500 };

  it('explains a veto and a vetoer nomination with the tribe’s threshold', () => {
    expect(supermajorityActionNote({ type: 'veto-proposal' }, fast)).toBe(
      'Vetoing needs 75% of all votes For while the fast track is on.'
    );
    expect(supermajorityActionNote({ type: 'set-vetoer', mode: 'name' }, { thresholdBps: 6667 })).toBe(
      'Naming a vetoer needs 66.67% of all votes For while the fast track is on.'
    );
  });

  it('says nothing for removing a vetoer, other actions, or with the fast track off', () => {
    expect(supermajorityActionNote({ type: 'set-vetoer', mode: 'remove' }, fast)).toBeNull();
    expect(supermajorityActionNote({ type: 'transfer-xlm' }, fast)).toBeNull();
    expect(supermajorityActionNote({ type: 'veto-proposal' }, null)).toBeNull();
  });
});

describe('callsFastTrackGate', () => {
  const GOVERNOR = `C${'G'.repeat(55)}`;
  const VETOER = `G${'A'.repeat(55)}`;
  const call = (fn: string, args: unknown[], target = GOVERNOR) => ({
    targets: [target],
    functions: [fn],
    args: [args]
  });

  it('finds a veto or a vetoer nomination on the Governor', () => {
    expect(callsFastTrackGate(call('veto', ['ab', 'CTREASURY']), GOVERNOR)).toBe(true);
    expect(callsFastTrackGate(call('set_vetoer', [VETOER, 2_000_000_000]), GOVERNOR)).toBe(true);
  });

  it('ignores removing the vetoer, other calls, and other contracts', () => {
    expect(callsFastTrackGate(call('set_vetoer', [null, null]), GOVERNOR)).toBe(false);
    expect(callsFastTrackGate(call('set_quorum_bps', [1000]), GOVERNOR)).toBe(false);
    expect(callsFastTrackGate(call('veto', ['ab']), GOVERNOR.replace('G', 'H'))).toBe(false);
    expect(callsFastTrackGate(call('veto', ['ab']), undefined)).toBe(false);
  });
});
