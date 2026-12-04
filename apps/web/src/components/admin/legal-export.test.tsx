import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { EntityDraft } from '@/lib/legal-export/bundle';

const state = vi.hoisted(() => ({ draft: {} as Partial<EntityDraft> }));

// The first step renders from the initial draft, so each case starts from its own answers.
vi.mock('@/lib/legal-export/bundle', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/legal-export/bundle')>();
  return {
    ...actual,
    emptyDraft: (name: string, description: string) => ({ ...actual.emptyDraft(name, description), ...state.draft })
  };
});
vi.mock('@/lib/legal-export/facts', () => ({
  contractList: () => [],
  useLegalFacts: () => ({
    loading: false,
    problems: [],
    snapshot: () => null,
    votingSupply: null,
    totalSupply: null,
    holders: null
  })
}));

vi.stubGlobal('React', React);
const { LegalExport } = await import('./legal-export');
const config = {
  name: 'testnet',
  label: 'Lantern Club',
  tokenName: 'Lantern',
  tokenSymbol: 'LNT',
  profile: { description: 'A neighbourhood tribe that funds street lights.', links: [] },
  tokenSettings: { transfersLocked: false, membersOnlyDelegation: false, daoRecovery: false }
} as never;

const render = (draft: Partial<EntityDraft>) => {
  state.draft = draft;
  return renderToStaticMarkup(<LegalExport config={config} daoId="CTOKEN" />);
};

describe('LegalExport', () => {
  it('asks who receives the export, and shows the DAO LLC questions for MIDAO', () => {
    const html = render({});
    expect(html).toContain('Who will you send this to?');
    expect(html).toContain('MIDAO');
    expect(html).toContain('DAObox');
    expect(html).toContain('Entity type');
    expect(html).toContain('Algorithmically managed');
    expect(html).not.toContain('Legal form');
    expect(html).not.toContain('formation checklist');
  });

  it('offers DAObox a legal form and its checklist, and drops the DAO LLC questions outside the Marshall Islands', () => {
    const daoLlc = render({ recipient: 'daobox' });
    expect(daoLlc).toContain('Legal form');
    expect(daoLlc).toContain('Wyoming DUNA');
    expect(daoLlc).toContain('For DAObox&#x27;s formation checklist (optional)');
    expect(daoLlc).toContain('Entity type');

    const cayman = render({ recipient: 'daobox', jurisdiction: 'cayman-foundation' });
    expect(cayman).not.toContain('Entity type');
    expect(cayman).not.toContain('Algorithmically managed');
    expect(cayman).toContain('DAObox checks it against the rules of the legal form');
  });
});
