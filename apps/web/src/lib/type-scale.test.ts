import { recipes, textStyles } from '@builder-stellar/design-tokens';
import { describe, expect, it } from 'vitest';

// DESIGN.md, Typography: 12 / 13 / 15 / 17 / 20 / 24 / 32 / 40 / 48, in rem. ESLint keeps apps/web on
// this scale; this test does the same for the shared preset, which every primitive is styled from.
const SCALE = new Set([
  '0.75rem',
  '0.8125rem',
  '0.9375rem',
  '1.0625rem',
  '1.25rem',
  '1.5rem',
  '2rem',
  '2.5rem',
  '3rem'
]);

function onScale(size: string): boolean {
  // A fluid size (the display style) must start and end on the scale.
  const fluid = /^clamp\(([^,]+),[^,]+,([^)]+)\)$/.exec(size);
  if (fluid) return SCALE.has(fluid[1].trim()) && SCALE.has(fluid[2].trim());
  return SCALE.has(size);
}

function fontSizes(value: unknown, path: string, found: [string, string][] = []): [string, string][] {
  if (!value || typeof value !== 'object') return found;
  for (const [key, child] of Object.entries(value)) {
    if (key === 'fontSize' && typeof child === 'string') found.push([`${path}.${key}`, child]);
    else fontSizes(child, `${path}.${key}`, found);
  }
  return found;
}

describe('the shared preset keeps to the type scale', () => {
  it.each(Object.entries(recipes))('the %s recipe', (name, recipe) => {
    const offScale = fontSizes(recipe, name).filter(([, size]) => !onScale(size));
    expect(offScale).toEqual([]);
  });

  it('every textStyle', () => {
    const sizes = fontSizes(textStyles, 'textStyles');
    expect(sizes.length).toBeGreaterThan(0);
    expect(sizes.filter(([, size]) => !onScale(size))).toEqual([]);
  });
});
