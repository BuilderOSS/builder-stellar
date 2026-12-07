import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { ProposalThresholdSettingForm, SettingValuesContext } from './setting-forms';

// The components use the automatic JSX runtime; this server render uses the classic one.
vi.stubGlobal('React', React);

function render(voteDecimals: number | undefined, value = '2000000000') {
  return renderToStaticMarkup(
    <SettingValuesContext.Provider value={{ voteDecimals }}>
      <ProposalThresholdSettingForm value={{ value }} onChange={vi.fn()} disabled={false} />
    </SettingValuesContext.Provider>
  );
}

describe('the votes needed to propose form', () => {
  it('waits for the vote source before it takes a number', () => {
    const html = render(undefined);
    expect(html).toMatch(/<input[^>]*disabled/);
    expect(html).toContain('Checking how this tribe counts votes');
    expect(html).not.toContain('2000000000');
  });

  it('edits an NQG tribe’s threshold in whole votes once the decimals are known', () => {
    const html = render(9);
    expect(html).toContain('value="2"');
    expect(html).not.toMatch(/<input[^>]*disabled/);
  });

  it('edits token votes as they are', () => {
    expect(render(0, '3')).toContain('value="3"');
  });
});
