import { describe, expect, it } from 'vitest';

import { UsageError } from './feedback.mjs';
import { revocationFor } from './sessions.mjs';

describe('pnpm sessions', () => {
  const account = `G${'A'.repeat(55)}`;

  it('revokes an account or one session id, and nothing else', () => {
    expect(revocationFor('revoke-account', account)).toEqual({ kind: 'account', subject: account });
    expect(revocationFor('revoke-session', '7C9E6679-7425-40DE-944B-E07FC1F90AE7')).toEqual({
      kind: 'session',
      subject: '7c9e6679-7425-40de-944b-e07fc1f90ae7'
    });
    expect(() => revocationFor('revoke-account', 'G123')).toThrow(UsageError);
    expect(() => revocationFor('revoke-session', "x'; drop table")).toThrow(UsageError);
    expect(() => revocationFor('revoke-everything', account)).toThrow(UsageError);
  });
});
