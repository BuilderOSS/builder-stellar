import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { PercentageInput, percentInputError } from './percentage-input';

vi.stubGlobal('React', React);

describe('PercentageInput', () => {
  it('refuses typed text out of range with a message instead of dropping it', () => {
    expect(percentInputError(null, 50.01, 100)).toBeUndefined();
    expect(percentInputError('75', 50.01, 100)).toBeUndefined();
    expect(percentInputError('5', 50.01, 100, 'Enter more than 50% and at most 100%.')).toBe(
      'Enter more than 50% and at most 100%.'
    );
    expect(percentInputError('120', 0.01, 50)).toBe('Enter from 0.01% to 50%.');
    expect(percentInputError('', 0, 100)).toBe('Enter a percentage.');
  });

  it('marks the field invalid and points it at the error, so the form can focus it', () => {
    const html = renderToStaticMarkup(
      <PercentageInput id="threshold" label="For votes needed" value="4000" onChange={() => {}} error="Too low." />
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="threshold-error"');
    expect(html).toContain('id="threshold-error"');
  });

  it('says the share in plain words, not basis points', () => {
    const html = renderToStaticMarkup(<PercentageInput id="quorum" label="Quorum" value="1000" onChange={() => {}} />);
    expect(html).toContain('10% of all votes');
    expect(html).not.toContain('basis points');
  });
});
