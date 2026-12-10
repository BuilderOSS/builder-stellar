import { describe, expect, it } from 'vitest';

import { formatActivity, relativeTime, shortAddress, withoutVetoedCancellations } from '@/lib/activity-feed';
import { SITE_ROUTE_ID } from '@/lib/dao-routes';

const ALICE = 'GCLGEIQB4RCG63LSIBSHQ6T67YICWKTHSORNHVXHFVVGXISZU3MQU6CO';
function item(overrides: Partial<Parameters<typeof formatActivity>[0]> = {}) {
  return {
    event_name: 'bid_placed',
    topics: '{}',
    args: '{}',
    token_id: null,
    amount: null,
    title: 'Bid placed',
    summary: 'Bid placed',
    proposal_id: null,
    ...overrides
  };
}

describe('activity feed rows', () => {
  it('writes bids as people and amounts, with a link to the auction', () => {
    expect(
      formatActivity(item({ token_id: '30', amount: '1200000000', topics: JSON.stringify({ bidder: ALICE }) }), 'dao')
    ).toEqual({ category: 'Auction', title: 'GCLG…U6CO bid 120 on #30', href: '/dao/dao/auctions' });
  });

  it('names the payment asset when the feed knows it', () => {
    const testnetXlm = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
    expect(
      formatActivity(
        item({
          token_id: '31',
          amount: '100000000',
          topics: JSON.stringify({ bidder: ALICE }),
          payment_asset: testnetXlm
        }),
        'dao'
      ).title
    ).toBe('GCLG…U6CO bid 10 XLM on #31');
  });

  it('names the proposal and links votes to it', () => {
    const created = formatActivity(
      item({
        event_name: 'proposal_created',
        proposal_id: 'abc',
        topics: JSON.stringify({ proposer: ALICE }),
        args: JSON.stringify({ description: JSON.stringify({ title: 'Fund the art program' }) })
      }),
      'dao'
    );
    expect(created.title).toBe('New proposal: Fund the art program');
    expect(created.href).toBe('/dao/dao/proposals/abc');
    const vote = formatActivity(
      item({
        event_name: 'vote_cast',
        proposal_id: 'abc',
        topics: JSON.stringify({ voter: ALICE }),
        args: JSON.stringify({ vote_type: 1, weight: '10', reason: 'Yes' })
      }),
      'dao'
    );
    expect(vote).toMatchObject({ title: 'GCLG…U6CO voted For with 10 votes', detail: '“Yes”' });
  });

  it('quotes comments on proposals, bids and listings', () => {
    expect(
      formatActivity(
        item({
          event_name: 'proposal_commented',
          proposal_id: 'abc',
          topics: JSON.stringify({ proposal_id: 'abc', author: ALICE }),
          args: JSON.stringify({ body: 'Shipped the first batch' })
        }),
        'dao'
      )
    ).toEqual({
      category: 'Governance',
      title: 'GCLG…U6CO commented on a proposal',
      detail: '“Shipped the first batch”',
      href: '/dao/dao/proposals/abc'
    });
    expect(
      formatActivity(
        item({
          token_id: '30',
          amount: '1200000000',
          topics: JSON.stringify({ bidder: ALICE }),
          args: JSON.stringify({ comment: 'gm' })
        })
      ).detail
    ).toBe('“gm”');
    expect(
      formatActivity(
        item({ event_name: 'listing_commented', token_id: '7', topics: JSON.stringify({ author: ALICE }) })
      ).title
    ).toBe('GCLG…U6CO commented on #7');
    expect(
      formatActivity(
        item({ event_name: 'primary_listing_commented', topics: JSON.stringify({ listing_id: 2, author: ALICE }) })
      ).title
    ).toBe('GCLG…U6CO commented on new token listing 2');
  });

  it('summarises an allocation once instead of a row per token', () => {
    expect(
      formatActivity(
        item({ event_name: 'mint_batch_with_minter', args: JSON.stringify({ count: 30, first_token_id: 0 }) })
      )
    ).toMatchObject({ category: 'Membership', title: '30 tokens allocated', detail: 'Tokens #0–#29' });
  });

  it('names the module in an upgrade and says what a notice change means', () => {
    expect(
      formatActivity(
        item({ event_name: 'upgraded', title: 'Auction upgraded', args: JSON.stringify({ version: '0.3.0' }) })
      ).title
    ).toBe('Auction upgraded to version 0.3.0');
    expect(
      formatActivity(
        item({
          event_name: 'upgrade_delay_changed',
          title: 'Minter upgrade notice changed',
          args: JSON.stringify({ from_ledgers: 120960, to_ledgers: 17280, effective_ledger: 5000 }),
          // Noon on 1 March 2027 (UTC): the shorter notice is in force 7 days later.
          timestamp: Date.UTC(2027, 2, 1, 12) / 1000
        } as never)
      )
    ).toMatchObject({
      category: 'DAO',
      title: 'Minter upgrade notice changed',
      detail: 'Shortened from 7 days to 1 day, from 8 March 2027.'
    });
  });

  it('writes renames, link changes, claim rounds and profile updates as sentences', () => {
    expect(
      formatActivity(
        item({ event_name: 'metadata_updated', args: JSON.stringify({ name: 'Lantern Club', symbol: 'LC' }) })
      ).title
    ).toBe('Renamed to Lantern Club (LC)');
    expect(
      formatActivity(
        item({
          event_name: 'slug_changed',
          topics: JSON.stringify({ new_slug: 'alpha-club' }),
          args: JSON.stringify({ old_slug: 'dao-uno' })
        }),
        'dao-uno'
      )
    ).toMatchObject({
      title: 'Tribe link is now /dao/alpha-club',
      detail: 'Was /dao/dao-uno',
      href: '/dao/alpha-club'
    });
    // On the tribe's own white-label site the link stays on the site, at clean paths.
    expect(
      formatActivity(
        item({ event_name: 'slug_changed', topics: JSON.stringify({ new_slug: 'alpha-club' }) }),
        SITE_ROUTE_ID
      )
    ).toMatchObject({ title: 'Tribe link is now /dao/alpha-club', href: '/' });
    expect(
      formatActivity(item({ event_name: 'merkle_root_set_event', topics: JSON.stringify({ round: 2 }) }), SITE_ROUTE_ID)
        .href
    ).toBe('/claims');
    expect(
      formatActivity(item({ event_name: 'merkle_root_set_event', topics: JSON.stringify({ round: 2 }) }), 'alpha-club')
    ).toMatchObject({
      category: 'Membership',
      title: 'Claim round 2 opened',
      href: '/dao/alpha-club/claims'
    });
    expect(formatActivity(item({ event_name: 'profile_updated', args: JSON.stringify({ seq: 3 }) })).title).toBe(
      'Tribe profile updated'
    );
  });

  it('explains an unsold auction', () => {
    expect(formatActivity(item({ event_name: 'auction_settled', token_id: '9' })).title).toBe(
      '#9 closed with no bids; it went to the treasury'
    );
  });

  it('shortens addresses and formats relative time', () => {
    expect(shortAddress(ALICE)).toBe('GCLG…U6CO');
    const now = Date.parse('2026-10-10T12:00:00Z');
    expect(relativeTime(Math.floor(now / 1000) - 30, now)).toBe('just now');
    expect(relativeTime(Math.floor(now / 1000) - 720, now)).toBe('12m ago');
    expect(relativeTime(Math.floor(now / 1000) - 3 * 3600, now)).toBe('3h ago');
  });
});

describe('vetoed proposals in the feed', () => {
  it('tells a veto in one row, and names who vetoed', () => {
    const cancelled = item({ event_name: 'proposal_cancelled', proposal_id: 'p1' });
    const vetoed = item({
      event_name: 'proposal_vetoed',
      proposal_id: 'p1',
      args: JSON.stringify({ vetoed_by: ALICE, by_tribe: false })
    });
    const other = item({ event_name: 'proposal_cancelled', proposal_id: 'p2' });
    expect(withoutVetoedCancellations([vetoed, cancelled, other])).toEqual([vetoed, other]);
    expect(formatActivity(vetoed).title).toContain('the tribe’s vetoer');
    expect(
      formatActivity(item({ event_name: 'proposal_vetoed', args: JSON.stringify({ by_tribe: true }) })).title
    ).toBe('Proposal vetoed by the tribe’s vote');
  });
});

describe('every public indexed event reads as a sentence', () => {
  const BOB = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';
  const MODULE = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
  const row = (
    event_name: string,
    fields: { topics?: object; args?: object; token_id?: string; payment_asset?: string } = {}
  ) =>
    formatActivity(
      item({
        event_name,
        title: 'raw indexer title',
        summary: 'raw indexer summary',
        topics: JSON.stringify(fields.topics ?? {}),
        args: JSON.stringify(fields.args ?? {}),
        token_id: fields.token_id ?? null,
        payment_asset: fields.payment_asset ?? null,
        proposal_id: 'p1'
      }),
      'dao'
    );
  const fastTrack = {
    threshold_bps: 7500,
    voting_delay: 0,
    voting_period: 3600,
    queue_delay: 3600,
    early_decision: false
  };

  it('writes vetoer nominations and the fast track', () => {
    expect(row('vetoer_nominated', { topics: { changed_by: BOB }, args: { pending: ALICE } })).toEqual({
      category: 'Governance',
      title: 'GCLG…U6CO was nominated as the tribe’s vetoer',
      detail: 'They become the vetoer when they accept.'
    });
    expect(row('vetoer_nomination_cleared', { args: { vetoer: ALICE } }).title).toBe(
      'GCLG…U6CO is no longer nominated as the tribe’s vetoer'
    );
    expect(row('fast_track_changed', { args: { old: null, new: fastTrack } })).toMatchObject({
      title: 'The fast track was turned on',
      detail: 'Urgent proposals need 75% of all votes For.'
    });
    expect(row('fast_track_changed', { args: { old: fastTrack, new: fastTrack } }).title).toBe(
      'The fast track changed'
    );
    expect(row('fast_track_changed', { args: { old: fastTrack, new: null } })).toMatchObject({
      title: 'The fast track was turned off',
      detail: undefined
    });
    expect(row('proposal_fast_tracked', { args: { fast_votes: '7', urgent: true } })).toEqual({
      category: 'Governance',
      title: 'Urgent proposal created',
      detail: 'It needs 7 For votes to pass.',
      href: '/dao/dao/proposals/p1'
    });
    expect(row('proposal_fast_tracked', { args: { fast_votes: '1', urgent: false } })).toMatchObject({
      title: 'Proposal can pass early',
      detail: 'It needs 1 For vote to pass early.'
    });
    expect(row('fast_track_reached', { args: { for_votes: '8', at: 1 } })).toMatchObject({
      title: 'Proposal passed early',
      detail: 'It reached 8 For votes, so voting closed.',
      href: '/dao/dao/proposals/p1'
    });
  });

  it('writes sale gates for bids, pools, and resales', () => {
    expect(row('bid_gate_changed', { args: { kind: 'holders' } })).toEqual({
      category: 'Auction',
      title: 'Bidding is now open to members',
      href: '/dao/dao/auctions'
    });
    expect(row('pool_gate_changed', { topics: { pool_id: 1 }, args: { kind: 'allowlist' } })).toMatchObject({
      category: 'Market',
      title: 'A quick-buy pool is now open to invited wallets'
    });
    expect(row('resale_gate_changed', { args: { kind: 'open' } }).title).toBe('Resales are now open to everyone');
  });

  it('writes listings that end and quick-buy pools', () => {
    expect(row('listing_cancelled', { token_id: '4' })).toEqual({
      category: 'Market',
      title: 'Listing for #4 cancelled',
      href: '/dao/dao/marketplace'
    });
    expect(row('listing_expired', { token_id: '4' }).title).toBe('Listing for #4 ended without a sale');
    expect(
      row('pool_opened', {
        topics: { pool_id: 1 },
        args: { size: 10, price: '500000000', asset: 'CUNKNOWN', expires_at: Date.UTC(2027, 2, 3, 12) / 1000 }
      })
    ).toMatchObject({
      title: 'Quick-buy pool opened with 10 new tokens at 50 each',
      detail: 'Open until 3 March 2027.'
    });
    expect(
      row('pool_purchased', { topics: { pool_id: 1, buyer: ALICE }, token_id: '12', args: { price: '500000000' } })
        .title
    ).toBe('GCLG…U6CO bought #12 from a quick-buy pool for 50');
    expect(row('pool_closed', { topics: { pool_id: 1 }, args: { released: 3 } })).toMatchObject({
      title: 'Quick-buy pool closed',
      detail: 'It sells no more tokens.'
    });
  });

  it('writes claim lists and launch drives', () => {
    expect(row('list_opened', { topics: { list_id: 0 }, args: { total: 20, price: '0', assurance: null } })).toEqual({
      category: 'Membership',
      title: 'Claim list opened',
      detail: '20 tokens, free',
      href: '/dao/dao/claims'
    });
    expect(row('list_opened', { args: { total: 5, price: '100000000', assurance: { min_claims: 3 } } })).toMatchObject({
      title: 'Launch drive claim list opened',
      detail: '5 tokens, 10 each'
    });
    expect(
      row('claimed', { topics: { list_id: 0, claimer: ALICE }, args: { amount: 2, paid: '200000000' } })
    ).toMatchObject({ title: 'GCLG…U6CO claimed 2 tokens', detail: 'Paid 20' });
    expect(row('claimed', { topics: { claimer: ALICE }, args: { amount: 1, paid: '0' } })).toMatchObject({
      title: 'GCLG…U6CO claimed 1 token',
      detail: undefined
    });
    // The feed fills the claim list's asset in, so a payment names its currency.
    expect(
      row('claimed', {
        topics: { list_id: 0, claimer: ALICE },
        args: { amount: 2, paid: '200000000' },
        payment_asset: MODULE
      }).detail
    ).toBe('Paid 20 XLM');
    expect(row('escrow_released', { args: { amount: '1000000000' }, payment_asset: MODULE }).detail).toBe(
      '100 XLM in total'
    );
    expect(
      row('refunded', { topics: { list_id: 0, claimer: ALICE }, args: { amount: '50000000' }, payment_asset: MODULE })
    ).toEqual({
      category: 'Membership',
      title: 'GCLG…U6CO was refunded',
      detail: '5 XLM back from a launch drive that ended without a launch',
      href: '/dao/dao/claims'
    });
    expect(row('list_closed', { args: { minted: 3, total: 10 } }).detail).toBe('3 of 10 tokens were claimed.');
    expect(row('escrow_released', { args: { amount: '1000000000' } })).toEqual({
      category: 'Membership',
      title: 'Launch drive payments moved to the treasury',
      detail: '100 in total'
    });
    expect(row('assurance_opened', { args: { deadline: Date.UTC(2027, 2, 3, 12) / 1000 } })).toMatchObject({
      title: 'Launch drive opened',
      detail: 'Open until 3 March 2027'
    });
    expect(row('slug_released', { topics: { slug: 'lantern-club' } })).toEqual({
      category: 'DAO',
      title: 'The link /dao/lantern-club was released',
      detail: 'The launch drive ended without a launch, so the link is free again.'
    });
    expect(row('claims_recovered').title).toBe('The launch drive’s claims contract moved to new code');
  });

  it('writes the membership switches and moves by vote', () => {
    expect(row('transfers_lock_changed', { args: { locked: true } }).title).toBe('Memberships are now locked');
    expect(row('transfers_lock_changed', { args: { locked: false } })).toMatchObject({
      title: 'Memberships are now unlocked',
      detail: 'Members can transfer and sell their tokens.'
    });
    expect(row('members_only_delegation_changed', { args: { enabled: true } }).title).toBe(
      'Members-only delegation turned on'
    );
    expect(row('members_only_delegation_changed', { args: { enabled: false } }).title).toBe(
      'Members-only delegation turned off'
    );
    expect(row('dao_recovery_changed', { args: { enabled: true } }).title).toBe('DAO recovery turned on');
    expect(row('dao_recovery_changed', { args: { enabled: false } }).title).toBe('DAO recovery turned off');
    expect(row('transfer_agent_changed', { topics: { module: MODULE }, args: { enabled: true } }).title).toBe(
      'CDLZ…CYSC can now move memberships with the member’s signature'
    );
    expect(row('transfer_agent_changed', { topics: { module: MODULE }, args: { enabled: false } }).title).toBe(
      'CDLZ…CYSC can no longer move memberships'
    );
    expect(row('dao_transfer', { topics: { from: ALICE, to: BOB }, token_id: '5' })).toEqual({
      category: 'Membership',
      title: '#5 moved from GCLG…U6CO to GBRP…OX2H by a tribe vote'
    });
  });

  it('writes modules and platform changes', () => {
    expect(row('module_registered', { topics: { kind: 'auction' }, args: { non_voting: true } })).toEqual({
      category: 'DAO',
      title: 'The Auction module was added',
      detail: 'Tokens it holds don’t vote.'
    });
    expect(row('module_registered', { topics: { kind: 'custom_raffle' }, args: { non_voting: false } }).title).toBe(
      'The custom module raffle was added'
    );
    expect(row('module_unregistered', { topics: { kind: 'claims' } }).title).toBe('The Claims module was removed');
    expect(row('manager_upgraded', { args: { to_version: '0.8.0' } }).title).toBe('Manager upgraded to version 0.8.0');
    expect(row('implementation_revoked', { topics: { wasm_hash: 'ab' } }).title).toBe(
      'The platform revoked a contract release'
    );
  });

  it('never falls back to the indexer’s raw text for a public event', () => {
    const publicEvents = [
      'vetoer_nominated',
      'vetoer_nomination_cleared',
      'fast_track_changed',
      'proposal_fast_tracked',
      'fast_track_reached',
      'bid_gate_changed',
      'pool_gate_changed',
      'resale_gate_changed',
      'listing_cancelled',
      'listing_expired',
      'pool_opened',
      'pool_purchased',
      'pool_closed',
      'list_opened',
      'claimed',
      'list_closed',
      'escrow_released',
      'assurance_opened',
      'slug_released',
      'claims_recovered',
      'transfers_lock_changed',
      'members_only_delegation_changed',
      'dao_recovery_changed',
      'transfer_agent_changed',
      'dao_transfer',
      'module_registered',
      'module_unregistered',
      'manager_upgraded',
      'implementation_revoked'
    ];
    for (const event of publicEvents) {
      const formatted = row(event);
      expect(formatted.title, event).not.toBe('raw indexer title');
      expect(formatted.detail, event).not.toBe('raw indexer summary');
    }
  });
});
