import { describe, expect, it } from 'vitest';

import { beforeMigration, isMissingSchema } from './schema-guard';

describe('beforeMigration', () => {
  it('returns the read when the schema is there', async () => {
    await expect(
      beforeMigration(
        async () => 'new',
        () => 'old'
      )
    ).resolves.toBe('new');
  });

  it('falls back when a table, view, or column is missing', async () => {
    for (const code of ['P2021', 'P2022']) {
      await expect(
        beforeMigration(
          async () => {
            throw Object.assign(new Error('missing'), { code });
          },
          () => 'old'
        )
      ).resolves.toBe('old');
    }
  });

  it('rethrows any other error', async () => {
    await expect(
      beforeMigration(
        async () => {
          throw Object.assign(new Error('down'), { code: 'P1001' });
        },
        () => 'old'
      )
    ).rejects.toThrow('down');
    expect(isMissingSchema(null)).toBe(false);
  });
});
