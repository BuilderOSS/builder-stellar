import { StrKey } from '@stellar/stellar-sdk';

import { fetchPublicUrl, readCapped } from '@/lib/safe-remote-fetch';

import type { NameLookup } from './name-input';

/**
 * SEP-0002 federation: `alice*example.com` resolves through the federation server that
 * example.com names in its stellar.toml. Wallets such as LOBSTR give their users these names.
 *
 * The domain is whatever the user typed, so both requests go through `fetchPublicUrl`: HTTPS
 * only, never a private address, connection pinned to the checked address. The stellar-sdk
 * `Federation.Server` is not used because it fetches with no such guard.
 */
const TOML_MAX_BYTES = 100 * 1024;
const RESPONSE_MAX_BYTES = 16 * 1024;

/** FEDERATION_SERVER from the top level of a stellar.toml (before the first table), or null. */
export function federationServerFromToml(toml: string): string | null {
  const topLevel = toml.split(/^\s*\[/m)[0] ?? '';
  const match = /^\s*FEDERATION_SERVER\s*=\s*(?:"([^"\n]+)"|'([^'\n]+)')\s*(?:#.*)?$/m.exec(topLevel);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

type FederationRecord = { account_id?: unknown; memo_type?: unknown; memo?: unknown };

/** Turn a federation server's answer into a lookup result. */
export function federationResult(name: string, record: FederationRecord): NameLookup {
  const address = record.account_id;
  if (typeof address !== 'string' || !StrKey.isValidEd25519PublicKey(address)) {
    throw new Error('Federation server returned no valid account');
  }
  // An exchange's federation name pays a shared account and tells deposits apart by memo. A
  // contract call carries no memo, so a payment there would not reach this person.
  if (record.memo !== undefined && record.memo !== null && record.memo !== '') {
    return {
      status: 'unusable',
      name,
      reason: 'This name needs a memo, which tribe actions cannot include. Use the account address instead.'
    };
  }
  return { status: 'found', name, address, source: 'federation' };
}

export async function lookupFederationName(name: string, domain: string, signal: AbortSignal): Promise<NameLookup> {
  const toml = await fetchPublicUrl(`https://${domain}/.well-known/stellar.toml`, signal, async (response) => {
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`stellar.toml request failed: ${response.status}`);
    return (await readCapped(response, TOML_MAX_BYTES, 'stellar.toml is too large')).toString('utf8');
  });
  const server = toml ? federationServerFromToml(toml) : null;
  if (!server) return { status: 'not-found', name };

  const url = new URL(server);
  url.searchParams.set('q', name);
  url.searchParams.set('type', 'name');
  const record = await fetchPublicUrl(url.toString(), signal, async (response) => {
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Federation request failed: ${response.status}`);
    const body = await readCapped(response, RESPONSE_MAX_BYTES, 'Federation response is too large');
    return JSON.parse(body.toString('utf8')) as FederationRecord;
  });
  if (!record) return { status: 'not-found', name };
  return federationResult(name, record);
}
