import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { OVER_MODALS, OverModalsLink } from './over-modals';

describe('over modals', () => {
  it('links nothing for a page without the element (everyone but testers, and the server)', () => {
    vi.stubGlobal('React', React);
    expect(renderToStaticMarkup(<OverModalsLink />)).toBe('');
  });

  it('gives modals no persistent element without a document', () => {
    expect(OVER_MODALS.map((get) => get())).toEqual([null]);
  });
});
