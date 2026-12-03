import { describe, expect, it } from 'vitest';

import { check, confirmationFor, parseArgs, UsageError } from './feedback.mjs';

describe('pnpm feedback', () => {
  it('reads words and --name value options', () => {
    expect(parseArgs(['resolve', 'abc', '--status', 'fixed', '--note', 'Thanks'])).toEqual({
      words: ['resolve', 'abc'],
      options: { status: 'fixed', note: 'Thanks' }
    });
    expect(() => parseArgs(['list', '--status'])).toThrow(UsageError);
  });

  it('asks for confirmation only off this machine, by the first label of the host', () => {
    expect(confirmationFor('postgres://u:p@localhost:55432/db')).toBeNull();
    expect(confirmationFor('postgres://u:p@127.0.0.1/db')).toBeNull();
    expect(confirmationFor('postgres://u:p@ep-cool-name-123-pooler.eu-central-1.aws.neon.tech/neondb')).toBe(
      'ep-cool-name-123-pooler'
    );
  });

  it('takes only known statuses, kinds, accounts and ids', () => {
    expect(check('status', 'fixed')).toBe('fixed');
    expect(() => check('status', 'done')).toThrow(UsageError);
    expect(() => check('kind', 'rant')).toThrow(UsageError);
    expect(() => check('account', 'G123')).toThrow(UsageError);
    expect(() => check('id', "1'; drop table")).toThrow(UsageError);
    expect(check('id', '7c9e6679-7425-40de-944b-e07fc1f90ae7')).toBe('7c9e6679-7425-40de-944b-e07fc1f90ae7');
  });
});
