import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DaoNetworkConfig } from '@/lib/dao-config';
import { SITE_ROUTE_ID } from '@/lib/dao-routes';

import { DaoProvider, useDaoContext } from './dao-context';
import { SiteProvider } from './site-context';

const DAO = `C${'A'.repeat(55)}`;
const OTHER_DAO = `C${'B'.repeat(55)}`;

function RouteId() {
  return <span>{useDaoContext().routeId}</span>;
}

function render(site: { daoId: string } | null, tokenContractId: string) {
  const config = { tokenContractId, slug: 'lantern' } as DaoNetworkConfig;
  return renderToStaticMarkup(
    <SiteProvider site={site ? { id: 'lantern', name: 'Lantern Club', sections: {}, access: 'public', ...site } : null}>
      <DaoProvider daoId={tokenContractId} daoConfig={config}>
        <RouteId />
      </DaoProvider>
    </SiteProvider>
  );
}

describe('DaoProvider routeId', () => {
  beforeEach(() => vi.stubGlobal('React', React));

  it('is the site route id for the site’s own tribe, so its links have no /dao/ prefix', () => {
    expect(render({ daoId: DAO }, DAO)).toBe(`<span>${SITE_ROUTE_ID}</span>`);
  });

  it('is the slug for any other tribe, and on tribes.build', () => {
    expect(render({ daoId: DAO }, OTHER_DAO)).toBe('<span>lantern</span>');
    expect(render(null, DAO)).toBe('<span>lantern</span>');
  });
});
