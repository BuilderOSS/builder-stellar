import { describe, expect, it } from 'vitest';

import { SAFE_TEXT_MESSAGE } from './contract-text';
import { sectionSchemas } from './create-dao-schema';

const tokenName = sectionSchemas.basicInfo.shape.tokenName;

describe('the tribe name rule', () => {
  it('accepts names the token accepts, accents and emoji included', () => {
    for (const name of ['Lantern Club', "Lantern's Café", 'Owls 🦉'])
      expect(tokenName.safeParse(name).success).toBe(true);
  });

  it('refuses what the token refuses with InvalidName (common::is_safe_text)', () => {
    for (const name of [
      'The "Club"',
      'Back\\slash',
      'Two\nlines',
      'Del\u007f',
      'C1\u0085name',
      'abc‮cba',
      'Iso⁦late'
    ]) {
      const result = tokenName.safeParse(name);
      expect(result.success, JSON.stringify(name)).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(SAFE_TEXT_MESSAGE);
    }
  });
});
