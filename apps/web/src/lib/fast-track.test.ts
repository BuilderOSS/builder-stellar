import { describe, expect, it } from 'vitest';

import { supermajorityActionNote } from './fast-track';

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
