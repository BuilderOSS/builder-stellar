import { describe, expect, it } from 'vitest';

import { getActionHandler, getAllActionHandlers } from '@/lib/proposal-actions/registry';
import type { ProposalActionType } from '@/lib/proposal-actions/types';

import {
  ACTION_CATALOG,
  actionAvailability,
  getActionMeta,
  isOffered,
  isPickable,
  pickerEntries,
  settingForm,
  type SettingValues,
  unchangedSwitchMessage,
  valuesAfterDraft
} from './catalog';
import { config } from './test-fixtures';

const values: SettingValues = {
  voteDecimals: 0,
  fastTrack: {
    config: { thresholdBps: 7500, votingDelay: 3600, votingPeriod: 21600, queueDelay: 3600, earlyDecision: false },
    effective: { thresholdBps: 7500, votingDelay: 3600, votingPeriod: 21600, queueDelay: 3600, earlyDecision: false }
  },
  governor: {
    votingDelay: 86_400,
    votingPeriod: 259_200,
    proposalThreshold: 2n,
    quorumBps: 1000,
    queueDelay: 3600,
    latestLedger: 0,
    source: 'chain'
  },
  auction: {
    status: 'active',
    paused: false,
    auction: null,
    assetCode: 'XLM',
    config: {
      duration: 86_400,
      reserve_price: '10000000',
      time_buffer: 900,
      payment_token: config.tokenContractId,
      min_bid_increment_percent: 10
    }
  },
  membership: {
    admin: config.treasuryContractId,
    live: true,
    settings: { transfersLocked: false, membersOnlyDelegation: true, daoRecovery: false },
    modules: []
  },
  marketplace: { paymentAsset: config.tokenContractId, feeBps: 250, paused: false } as SettingValues['marketplace'],
  nqg: {
    address: config.nqgAdapterContractId!,
    source: config.claimsContractId,
    activationDelay: 432_000,
    activeEpoch: 3,
    epochs: { active: { id: 3, round: 41, copiedAt: 1 }, pending: { id: 4, round: 42, activatesAt: null } }
  }
};
const context = { config, session: { address: null, kit: null } };
const call = (type: ProposalActionType, draft: unknown) =>
  getActionHandler(type).buildCallVector(draft, {
    config,
    governorContractId: config.governorContractId,
    tokenContractId: config.tokenContractId,
    treasuryAddress: config.treasuryContractId
  });

describe('action catalog', () => {
  it('places every registered action in the picker or on its own page', () => {
    for (const handler of getAllActionHandlers()) expect(ACTION_CATALOG[handler.type], handler.type).toBeDefined();
  });

  it('never offers actions that are prepared on another page', () => {
    const pickable = pickerEntries().map((entry) => entry.handler.type);
    for (const type of [
      'migrate-dao-module',
      'add-artwork-properties',
      'update-dao-profile',
      'open-claim-list',
      'treasury-authorize',
      'treasury-buy-listing',
      'create-module'
    ] as ProposalActionType[])
      expect(pickable).not.toContain(type);
    expect(pickable).toEqual(expect.arrayContaining(['transfer-sac-token', 'set-quorum-bps', 'set-auction-duration']));
    expect(isPickable({ ...getActionHandler('set-quorum-bps'), pickable: false })).toBe(false);
  });

  it('says why an action is unavailable for this tribe and where to fix it', () => {
    const noAuction = { ...config, auctionContractId: '' };
    expect(actionAvailability('set-auction-duration', noAuction, {})).toMatchObject({
      available: false,
      fixHref: 'admin/owner'
    });
    expect(actionAvailability('dao-transfer', config, values)).toMatchObject({ available: false });
    expect(actionAvailability('dao-transfer', config, {})).toEqual({ available: true });
    expect(actionAvailability('unpause-auction', config, values)).toMatchObject({ available: false });
    expect(actionAvailability('pause-auction', config, values)).toEqual({ available: true });
  });

  it('asks for a market upgrade before a pool or market gate when the market has no sale gates', () => {
    for (const type of ['open-pool', 'set-pool-gate', 'set-resale-gate'] as const) {
      expect(actionAvailability(type, config, { marketHasSaleGates: false })).toMatchObject({
        available: false,
        fixHref: 'admin/upgrades'
      });
      expect(actionAvailability(type, config, { marketHasSaleGates: true })).toEqual({ available: true });
      expect(actionAvailability(type, config, {})).toEqual({ available: true });
    }
    expect(actionAvailability('close-pool', config, { marketHasSaleGates: false })).toEqual({ available: true });
  });

  it('asks for a Governor upgrade before the vetoer actions when the Governor has no veto', () => {
    for (const type of ['set-vetoer', 'veto-proposal'] as const) {
      expect(actionAvailability(type, config, { governorHasVeto: false })).toMatchObject({
        available: false,
        fixHref: 'admin/upgrades'
      });
      expect(actionAvailability(type, config, { governorHasVeto: true })).toEqual({ available: true });
      expect(actionAvailability(type, config, {})).toEqual({ available: true });
    }
  });

  it('asks for a Governor upgrade before the fast track, and starts an edit from the current one', () => {
    expect(actionAvailability('set-fast-track', config, { fastTrack: null })).toMatchObject({
      available: false,
      fixHref: 'admin/upgrades'
    });
    expect(actionAvailability('set-fast-track', config, values)).toEqual({ available: true });
    const current = getActionMeta('set-fast-track').currentValue!;
    expect(current(values)?.text).toBe('On, 75% of all votes');
    // Off: the edit starts from the app's defaults, turned on.
    expect(current({ fastTrack: { config: null, effective: null } })).toMatchObject({
      text: 'Off',
      draft: { mode: 'on', thresholdBps: 7500 }
    });
    expect(current({})).toBeNull();
  });

  it('refuses a switch set to the value it will already have, which could never run (BUG-080-16)', () => {
    const live = values.membership!.settings.daoRecovery;
    expect(unchangedSwitchMessage('set-dao-recovery', 'DAO recovery', live, values, [])).toBe(
      `DAO recovery is already ${live ? 'on' : 'off'}. Switch it ${live ? 'off' : 'on'} to propose a change.`
    );
    expect(unchangedSwitchMessage('set-dao-recovery', 'DAO recovery', !live, values, [])).toBeNull();
    // An earlier step in the draft changes it first: the same value is now a change back, or no change.
    const earlier = [{ type: 'set-dao-recovery' as const, enabled: !live }];
    expect(unchangedSwitchMessage('set-dao-recovery', 'DAO recovery', live, values, earlier)).toBeNull();
    expect(unchangedSwitchMessage('set-dao-recovery', 'DAO recovery', !live, values, earlier)).toBe(
      `DAO recovery is already ${!live ? 'on' : 'off'} by this point in the proposal. Switch it ${!live ? 'off' : 'on'} to propose a change.`
    );
    expect(unchangedSwitchMessage('pause-auction', 'Pause auctions', true, values, [])).toBeNull();
  });

  it('counts what the draft already does before the action is added (BUG-W09-3)', () => {
    const recoveryOn = valuesAfterDraft(values, [{ type: 'set-dao-recovery', enabled: true }]);
    expect(actionAvailability('dao-transfer', config, recoveryOn)).toEqual({ available: true });
    const pausedFirst = valuesAfterDraft(values, [{ type: 'pause-auction' }, { type: 'pause-marketplace' }]);
    expect(actionAvailability('unpause-auction', config, pausedFirst)).toEqual({ available: true });
    expect(actionAvailability('unpause-marketplace', config, pausedFirst)).toEqual({ available: true });
    expect(actionAvailability('pause-auction', config, pausedFirst)).toMatchObject({ available: false });
    // On, then off again: the last step wins, and the live values are left alone.
    const onThenOff = valuesAfterDraft(values, [
      { type: 'set-dao-recovery', enabled: true },
      { type: 'set-dao-recovery', enabled: false }
    ]);
    expect(actionAvailability('dao-transfer', config, onThenOff)).toMatchObject({ available: false });
    expect(values.membership?.settings.daoRecovery).toBe(false);
    expect(valuesAfterDraft(values, [])).toBe(values);
  });

  it('offers the NQG vote source actions only to tribes that vote with NQG scores', () => {
    const nqgTypes: ProposalActionType[] = [
      'restage-nqg-round',
      'set-nqg-source',
      'set-nqg-activation-delay',
      'abandon-nqg-round',
      'reinstate-nqg-round'
    ];
    for (const type of nqgTypes) {
      expect(isOffered(type, values), type).toBe(true);
      expect(isOffered(type, { ...values, nqg: null }), type).toBe(false);
      // Unknown while the vote source is read: not listed yet.
      expect(isOffered(type, { ...values, nqg: undefined }), type).toBe(false);
      expect(actionAvailability(type, config, { ...values, nqg: null })).toMatchObject({ available: false });
      expect(actionAvailability(type, config, values), type).toEqual({ available: true });
    }
    expect(isOffered('set-quorum-bps', { nqg: null })).toBe(true);
    const idle = { ...values, nqg: { ...values.nqg!, epochs: { active: values.nqg!.epochs!.active, pending: null } } };
    expect(actionAvailability('abandon-nqg-round', config, idle)).toEqual({
      available: false,
      reason: 'No copy of NQG scores is in progress.'
    });
    const first = {
      ...values,
      nqg: { ...values.nqg!, epochs: { active: { id: 1, round: 41, copiedAt: 1 }, pending: null } }
    };
    expect(actionAvailability('reinstate-nqg-round', config, first)).toMatchObject({ available: false });
    // The drop starts from the copy in progress.
    expect(getActionMeta('abandon-nqg-round').currentValue!(values)?.draft).toEqual({ epoch: '4' });
    expect(getActionMeta('set-nqg-activation-delay').currentValue!(values)?.text).toBe('5 days');
  });

  it('shows the votes needed to propose in score units on an NQG tribe', () => {
    const threshold = getActionMeta('set-proposal-threshold').currentValue!;
    // Nothing until the vote source answers: units would otherwise read as whole votes.
    expect(threshold({ ...values, voteDecimals: undefined })).toBeNull();
    expect(threshold(values)).toEqual({ draft: { value: '2' }, text: '2 votes' });
    const nqg = { ...values, governor: { ...values.governor!, proposalThreshold: 1_000_000_000n }, voteDecimals: 9 };
    // The draft stays in units, as the Governor takes it; the decimals let its summary read in votes.
    expect(threshold(nqg)).toEqual({ draft: { value: '1000000000', voteDecimals: 9 }, text: '1 vote' });
  });

  it('names a known market asset by its code, not its contract id (BUG-W09-1)', () => {
    const market = { ...values.marketplace!, assetCode: 'XLM' };
    expect(getActionMeta('set-marketplace-payment-token').currentValue!({ marketplace: market })?.text).toBe('XLM');
    expect(getActionMeta('set-marketplace-payment-token').currentValue!(values)?.text).toBe(
      values.marketplace!.paymentAsset
    );
  });
});

describe('one form per setting', () => {
  const settings = (Object.keys(ACTION_CATALOG) as ProposalActionType[]).filter(
    (type) => ACTION_CATALOG[type].currentValue
  );

  it('reads a current value for every setting that has one', () => {
    for (const type of settings) expect(getActionMeta(type).currentValue!(values), type).not.toBeNull();
    expect(getActionMeta('set-quorum-bps').currentValue!(values)?.text).toBe('10%');
    expect(getActionMeta('set-voting-period').currentValue!(values)?.text).toBe('3 days');
    expect(getActionMeta('set-auction-reserve-price').currentValue!(values)).toEqual({
      draft: { reservePrice: '1', assetCode: 'XLM' },
      text: '1 XLM'
    });
    expect(getActionMeta('set-transfers-locked').currentValue!(values)).toEqual({
      draft: { enabled: true },
      text: 'Off'
    });
  });

  it('encodes a value edited on Manage exactly as the composer does', () => {
    for (const type of settings) {
      const handler = getActionHandler(type);
      const draft = getActionMeta(type).currentValue!(values)!.draft;
      // Manage and the composer render settingForm(type) and serialize through the same handler.
      expect(settingForm(type), type).toBeDefined();
      if (!handler.validate(draft, context).valid) continue;
      const fromManage = handler.serialize(draft, context);
      const fromComposer = handler.serialize(handler.deserialize(fromManage), context);
      const { id: _a, ...manage } = fromManage;
      const { id: _b, ...composer } = fromComposer;
      expect(composer, type).toEqual(manage);
      expect(call(type, handler.deserialize(fromComposer)), type).toEqual(call(type, draft));
    }
  });
});
