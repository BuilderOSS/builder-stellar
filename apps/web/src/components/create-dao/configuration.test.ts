import { Asset, Keypair, StrKey } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';

import {
  creationConfigurationFingerprint,
  normalizedCreationConfiguration
} from '@/components/create-dao/deployment-transaction';
import { getNetworkConfig } from '@/config/networks';
import {
  createDaoSchema,
  creationAssets,
  draftConfigurationSchema,
  MAX_VETOER_TERM_SECONDS,
  sectionSchemas,
  vetoerTermIssues
} from '@/lib/create-dao-schema';
import { formDataToCreationParams, generateNonce } from '@/lib/dao-creation-params';
import { defaultConfiguration } from '@/stores/create-dao-store';

const wallet = Keypair.random().publicKey();
const valid = () => {
  const config = defaultConfiguration('testnet');
  config.basicInfo.tokenName = 'Builders';
  config.basicInfo.tokenSymbol = 'BUILD';
  config.basicInfo.slug = 'builders';
  config.basicInfo.description = 'A community of builders.';
  return { ...config, launchAdmin: wallet };
};
describe('one current creation configuration', () => {
  it('identity needs only name, symbol, and a durable image, not description or a wallet', () => {
    const config = defaultConfiguration();
    config.basicInfo.tokenName = 'Builders';
    config.basicInfo.tokenSymbol = 'BUILD';
    config.basicInfo.slug = 'builders';
    expect(sectionSchemas.basicInfo.safeParse(config.basicInfo).success).toBe(true);
    expect(draftConfigurationSchema.safeParse(config).success).toBe(false);
    expect(createDaoSchema.safeParse(config).success).toBe(false);
    expect('purpose' in createDaoSchema.shape).toBe(false);
  });
  it('guest drafts validate without an administrator', () =>
    expect(draftConfigurationSchema.safeParse(valid()).success).toBe(true));
  it('never accepts a local preview as deployed metadata', () => {
    const config = valid();
    config.basicInfo.contractImage = 'data:image/png;base64,AAAA';
    expect(createDaoSchema.safeParse(config).success).toBe(false);
  });
  it('creates only the modules the membership type needs, with the membership rules', () => {
    const config = valid();
    config.auction.enabled = true;
    config.marketplace.enabled = false;
    const auctionOnly = formDataToCreationParams(config, wallet, 12n, 'testnet').initial_config;
    expect(auctionOnly.modules.map((spec) => spec.tag)).toEqual(['Auction']);
    const auction = auctionOnly.modules[0]!;
    expect(auction.tag === 'Auction' && auction.values[0].reserve_price).toBe(10_000_000n);
    expect(auction.tag === 'Auction' && auction.values[0].duration).toBe(86400n);
    expect(auctionOnly.token_settings).toEqual({
      transfers_locked: false,
      members_only_delegation: false,
      dao_recovery: false
    });
    expect(auctionOnly.transfer_agents).toEqual([]);

    config.auction.enabled = false;
    config.claims.enabled = true;
    config.tokenSettings = { transfersLocked: true, membersOnlyDelegation: true, daoRecovery: true };
    const invite = formDataToCreationParams(config, wallet, 12n, 'testnet').initial_config;
    // Claims are priced in the auction's asset even without an auction.
    expect(invite.modules).toEqual([{ tag: 'Claims', values: [{ payment_asset: config.auction.paymentAsset }] }]);
    expect(invite.token_settings).toEqual({
      transfers_locked: true,
      members_only_delegation: true,
      dao_recovery: true
    });
  });
  it('makes a private market the tribe’s transfer agent, and only a private one', () => {
    const config = valid();
    config.marketplace.enabled = true;
    config.tokenSettings = { transfersLocked: true, membersOnlyDelegation: false, daoRecovery: false };
    expect(formDataToCreationParams(config, wallet, 12n, 'testnet').initial_config.transfer_agents).toEqual([]);
    config.marketplace.private = true;
    expect(formDataToCreationParams(config, wallet, 12n, 'testnet').initial_config.transfer_agents).toEqual([
      'marketplace'
    ]);
    // An older draft has no access choice: anyone can join.
    const older = valid() as unknown as Record<string, Record<string, unknown>>;
    delete older.auction!.private;
    delete older.marketplace!.private;
    const parsed = draftConfigurationSchema.parse(older);
    expect(parsed.auction.private).toBe(false);
    expect(parsed.marketplace.private).toBe(false);
  });
  it('opens an older draft without claims or membership rules as an open community', () => {
    const config = valid() as Record<string, unknown>;
    delete config.claims;
    delete config.tokenSettings;
    const parsed = draftConfigurationSchema.parse(config);
    expect(parsed.claims).toEqual({ enabled: false });
    expect(parsed.tokenSettings).toEqual({ transfersLocked: false, membersOnlyDelegation: false, daoRecovery: false });
  });
  it('uses exact decimal integers beyond floating-point precision', () => {
    const config = valid();
    config.auction.reservePrice = '9007199254740993.1234567';
    const [auction] = formDataToCreationParams(config, wallet, 1n).initial_config.modules;
    expect(auction?.tag === 'Auction' && auction.values[0].reserve_price).toBe(90071992547409931234567n);
  });
  it.each(['0', '0.0000001', '1e2', '1.00000001', '-1', '170141183460469231731687303715884.105728'])(
    'rejects invalid reserve %s even if auctions are disabled',
    (price) => {
      const config = valid();
      config.auction.enabled = false;
      config.auction.reservePrice = price;
      expect(createDaoSchema.safeParse(config).success).toBe(false);
    }
  );
  it.each([299, 2_592_001, 1.5, NaN])('enforces queueDelay bounds (%s)', (queueDelay) => {
    const config = valid();
    config.governance.queueDelay = queueDelay;
    expect(createDaoSchema.safeParse(config).success).toBe(false);
  });
  it('passes absolute threshold and exact queue delay to the Manager', () => {
    const config = valid();
    config.governance.proposalThreshold = 7;
    config.governance.queueDelay = 300;
    expect(formDataToCreationParams(config, wallet, 1n).initial_config.governance).toMatchObject({
      proposal_threshold: 7n,
      queue_delay: 300
    });
  });
  it('is token-weighted unless an approved vote source is chosen', () => {
    const config = valid();
    expect(formDataToCreationParams(config, wallet, 1n).initial_config.governance.vote_source).toEqual({
      tag: 'Token',
      values: undefined
    });
    const adapter = StrKey.encodeContract(Buffer.alloc(32, 1));
    config.governance.voteSource = adapter;
    expect(createDaoSchema.safeParse(config).success).toBe(true);
    expect(formDataToCreationParams(config, wallet, 1n).initial_config.governance.vote_source).toEqual({
      tag: 'Approved',
      values: [adapter]
    });
  });
  it('scales the threshold, entered in whole votes, by the vote source decimals', () => {
    const config = valid();
    config.governance.proposalThreshold = 2;
    config.governance.voteSourceDecimals = 9;
    expect(formDataToCreationParams(config, wallet, 1n).initial_config.governance.proposal_threshold).toBe(2n);
    config.governance.voteSource = StrKey.encodeContract(Buffer.alloc(32, 1));
    expect(formDataToCreationParams(config, wallet, 1n).initial_config.governance.proposal_threshold).toBe(
      2_000_000_000n
    );
  });
  it.each(['not-an-address', wallet, `C${'A'.repeat(54)}`])('rejects vote source %s', (voteSource) => {
    const config = valid();
    config.governance.voteSource = voteSource;
    expect(createDaoSchema.safeParse(config).success).toBe(false);
  });
  it('opens a draft saved before vote sources as token-weighted', () => {
    const config = valid() as Record<string, any>;
    delete config.governance.voteSource;
    expect(draftConfigurationSchema.parse(config).governance.voteSource).toBe('');
  });
  it('asks the Manager to deploy an NQG vote source, in 9 decimals, for a locked tribe', () => {
    const config = valid();
    const nqg = StrKey.encodeContract(Buffer.alloc(32, 2));
    config.tokenSettings = { ...config.tokenSettings, transfersLocked: true };
    config.governance = { ...config.governance, nqgEnabled: true, nqgSource: nqg, nqgActivationDelay: 435_600 };
    config.governance.proposalThreshold = 2;
    const { governance } = formDataToCreationParams(config, wallet, 1n).initial_config;
    expect(governance.vote_source).toEqual({
      tag: 'Nqg',
      values: [{ source: nqg, decimals: 9, activation_delay: 435_600n }]
    });
    expect(governance.proposal_threshold).toBe(2_000_000_000n);
    // Switched off, the address is kept for the draft but not used.
    config.governance.nqgEnabled = false;
    expect(formDataToCreationParams(config, wallet, 1n).initial_config.governance.vote_source.tag).toBe('Token');
  });
  it('has no vetoer by default, and checks a vetoer only once chosen', () => {
    const config = valid();
    expect(config.governance.vetoerEnabled ?? false).toBe(false);
    expect(createDaoSchema.safeParse(config).success).toBe(true);
    const issue = () => createDaoSchema.safeParse(config).error?.issues[0];
    // A stray address while no vetoer is chosen is ignored.
    config.governance = { ...config.governance, vetoer: 'not-an-address' };
    expect(createDaoSchema.safeParse(config).success).toBe(true);
    config.governance = { ...config.governance, vetoerEnabled: true };
    expect(issue()).toMatchObject({ path: ['governance', 'vetoer'] });
    config.governance = { ...config.governance, vetoer: wallet, vetoerUntil: null };
    expect(createDaoSchema.safeParse(config).success).toBe(true);
    // create_dao never carries it: Setup names the vetoer.
    expect(
      JSON.stringify(formDataToCreationParams(config, wallet, 1n), (_k, v) => (typeof v === 'bigint' ? String(v) : v))
    ).not.toContain('veto');
  });
  it('checks the vetoer end date against the clock outside the schema: required, future, a year at most', () => {
    const now = Date.UTC(2027, 0, 1);
    const seconds = now / 1000;
    const on = { vetoerEnabled: true };
    expect(vetoerTermIssues({ vetoerEnabled: false, vetoerUntil: null }, now)).toEqual([]);
    expect(vetoerTermIssues({ ...on, vetoerUntil: null }, now)[0]?.message).toMatch(/at most a year/);
    expect(vetoerTermIssues({ ...on, vetoerUntil: seconds }, now)[0]?.message).toMatch(/in the future/);
    expect(vetoerTermIssues({ ...on, vetoerUntil: seconds + MAX_VETOER_TERM_SECONDS }, now)).toEqual([]);
    expect(vetoerTermIssues({ ...on, vetoerUntil: seconds + MAX_VETOER_TERM_SECONDS + 1 }, now)).toHaveLength(1);
  });
  it('keeps a frozen creation record recoverable after its vetoer end date passes, and its fingerprint stable', () => {
    const config = valid();
    const before = creationConfigurationFingerprint(config);
    // A record from before the vetoer existed has no vetoer fields at all.
    const { vetoerEnabled: _e, vetoer: _v, vetoerUntil: _u, ...legacyGovernance } = config.governance;
    expect(creationConfigurationFingerprint({ ...config, governance: legacyGovernance })).toBe(before);
    // A vetoer chosen with an end date already past still parses and fingerprints like no vetoer.
    const past = {
      ...config,
      governance: { ...config.governance, vetoerEnabled: true, vetoer: wallet, vetoerUntil: 1000 }
    };
    expect(() => normalizedCreationConfiguration(past)).not.toThrow();
    expect(creationConfigurationFingerprint(past)).toBe(before);
  });
  it('creates the fast track off by default and on with its values, checking their bounds', () => {
    const config = valid();
    const params = () => formDataToCreationParams(config, wallet, 12n, 'testnet').initial_config.governance;
    expect(params().fast_track).toEqual({ tag: 'Off', values: undefined });
    config.governance = { ...config.governance, fastTrackEnabled: true };
    expect(createDaoSchema.safeParse(config).success).toBe(true);
    expect(params().fast_track).toEqual({
      tag: 'On',
      values: [
        { threshold_bps: 7500, voting_delay: 3600, voting_period: 21600, queue_delay: 3600, early_decision: false }
      ]
    });
    config.governance.fastTrack = { ...config.governance.fastTrack, thresholdBps: 5000, queueDelay: 60 };
    const paths = createDaoSchema.safeParse(config).error?.issues.map((issue) => issue.path.join('.'));
    expect(paths).toEqual(
      expect.arrayContaining(['governance.fastTrack.thresholdBps', 'governance.fastTrack.queueDelay'])
    );
    // Off, bad values are not checked: they are never sent.
    config.governance.fastTrackEnabled = false;
    expect(createDaoSchema.safeParse(config).success).toBe(true);
  });
  it('keeps the fingerprint of a record frozen before the fast track, and changes it when the fast track is on', () => {
    const config = valid();
    const before = creationConfigurationFingerprint(config);
    const { fastTrackEnabled: _e, fastTrack: _f, ...legacyGovernance } = config.governance;
    expect(creationConfigurationFingerprint({ ...config, governance: legacyGovernance })).toBe(before);
    expect(
      creationConfigurationFingerprint({ ...config, governance: { ...config.governance, fastTrackEnabled: true } })
    ).not.toBe(before);
  });
  it('refuses NQG without locked memberships, a valid contract, or alongside an approved source', () => {
    const config = valid();
    const nqg = StrKey.encodeContract(Buffer.alloc(32, 2));
    config.governance = { ...config.governance, nqgEnabled: true, nqgSource: nqg };
    const issue = () => createDaoSchema.safeParse(config).error?.issues[0];
    expect(issue()).toMatchObject({ path: ['governance', 'nqgSource'] });
    expect(issue()?.message).toContain('Membership step');
    config.tokenSettings = { ...config.tokenSettings, transfersLocked: true };
    expect(createDaoSchema.safeParse(config).success).toBe(true);
    config.governance.voteSource = StrKey.encodeContract(Buffer.alloc(32, 1));
    expect(issue()?.message).toBe('Choose NQG or an approved vote source, not both.');
    config.governance.voteSource = '';
    for (const bad of ['', wallet, 'C123']) {
      config.governance.nqgSource = bad;
      expect(issue()?.message).toBe('Enter the NQG contract address (C…)');
    }
    config.governance.nqgSource = nqg;
    config.governance.nqgActivationDelay = 2_592_001;
    expect(createDaoSchema.safeParse(config).success).toBe(false);
  });
  it('opens a draft saved before NQG as token-weighted, with a one-day wait', () => {
    const config = valid() as Record<string, any>;
    delete config.governance.nqgEnabled;
    delete config.governance.nqgSource;
    delete config.governance.nqgActivationDelay;
    const { governance } = draftConfigurationSchema.parse(config);
    expect([governance.nqgEnabled, governance.nqgSource, governance.nqgActivationDelay]).toEqual([false, '', 86_400]);
  });
  it('rejects unsafe numeric vote counts and non-registry payment assets', () => {
    const config = valid();
    config.governance.proposalThreshold = Number.MAX_SAFE_INTEGER + 1;
    expect(createDaoSchema.safeParse(config).success).toBe(false);
    config.governance.proposalThreshold = 1;
    config.auction.paymentAsset = creationAssets('public')[0].contractId!;
    expect(() => formDataToCreationParams(config, wallet, 1n, 'testnet')).toThrow('registry');
  });
  it('uses only XLM/USDC and derives local XLM for the actual local passphrase', () => {
    expect(creationAssets('testnet').map((a) => a.code)).toEqual(['XLM', 'USDC']);
    expect(creationAssets('local')[0].contractId).toBe(
      Asset.native().contractId(getNetworkConfig('local').networkPassphrase)
    );
  });
  it('pins both independently selected assets and rejects another launch admin', () => {
    const config = valid();
    config.auction.enabled = true;
    config.marketplace.enabled = true;
    config.marketplace.paymentAsset = creationAssets('testnet')[1].contractId!;
    const [auction, market] = formDataToCreationParams(config, wallet, 1n).initial_config.modules;
    expect(auction?.tag === 'Auction' && auction.values[0].payment_asset).not.toBe(
      market?.tag === 'Marketplace' && market.values[0].payment_asset
    );
    expect(() => formDataToCreationParams(config, Keypair.random().publicKey(), 1n)).toThrow('deployer');
  });
  it('generates u64 nonces and rejects out-of-range nonces', () => {
    expect(generateNonce()).toBeGreaterThanOrEqual(0n);
    expect(generateNonce()).toBeLessThan(1n << 64n);
    expect(() => formDataToCreationParams(valid(), wallet, 1n << 64n)).toThrow('u64');
  });
  it('checks the profile byte budget and token-name characters before preparing a nonce', () => {
    const config = valid();
    // 300 UTF-8 bytes used to be the cap; the whole profile now has 4 KB.
    config.basicInfo.description = '界'.repeat(100);
    expect(createDaoSchema.safeParse(config).success).toBe(true);
    config.basicInfo.description = '界'.repeat(1400);
    expect(createDaoSchema.safeParse(config).success).toBe(false);
    config.basicInfo.description = 'A community of builders.';
    config.basicInfo.tokenName = 'The "Quoted" Club';
    expect(createDaoSchema.safeParse(config).success).toBe(false);
  });
});
