import { describe, expect, it } from 'vitest';

import { executionWarning, ready } from './proposal-execute-panel';

describe('the warning before Execute', () => {
  it('says nothing while the check runs, or when it passed', () => {
    expect(executionWarning(undefined, 2)).toBeNull();
    expect(executionWarning({ ok: true }, 2)).toBeNull();
  });

  it('names the failing action and why, and that the fee is still paid', () => {
    expect(
      executionWarning({ ok: false, actionIndex: 1, code: 7217, reason: 'That setting already has this value.' }, 3)
    ).toEqual({
      title: 'Action 2 of 3 would fail if it were executed now.',
      description:
        'That setting already has this value. (code 7217) Executing runs every action in one transaction, so nothing would change and your wallet would still pay the network fee.'
    });
    expect(executionWarning({ ok: false, actionIndex: 0, code: null }, 1)?.title).toBe(
      'Its action would fail if it were executed now.'
    );
    expect(executionWarning({ ok: false, actionIndex: null, code: null }, 2)).toEqual({
      title: 'This proposal would fail if it were executed now.',
      description:
        'The network refused it in a test run. Executing runs every action in one transaction, so nothing would change and your wallet would still pay the network fee.'
    });
  });

  it('runs only between the end of the safety delay and the end of the window', () => {
    expect(ready(100, 200, 99_000)).toBe(false);
    expect(ready(100, 200, 100_000)).toBe(true);
    expect(ready(100, 200, 200_000)).toBe(false);
    expect(ready(100, null, 150_000)).toBe(false);
  });
});
