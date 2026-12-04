import { namesFromAnotherNetwork, SOROBAN_DOMAINS } from '@/config/names';
import { activeNetworkName } from '@/lib/active-network';
import { cached } from '@/lib/server-cache';

import { chosenToken } from './chosen-names';
import { lookupFederationName } from './federation';
import { type NameLookup, parseNameInput } from './name-input';
import { type AddressName, nameForAddress } from './owned-names';
import { lookupSorobanDomain } from './soroban-domains';

/**
 * How long a lookup is reused. Short, because a name can lapse or be pointed elsewhere; the
 * address a form keeps is the one the user saw, so a later change never alters a draft.
 */
export const NAME_CACHE_MS = 2 * 60_000;
const LOOKUP_TIMEOUT_MS = 6_000;

/**
 * Resolve a `.xlm` or federation name to an address usable on this deployment's network.
 * Returns null when the input is not a name. Throws only when a service could not be reached
 * (the caller reports `unavailable`; failures are not cached).
 */
export async function resolveName(raw: string): Promise<NameLookup | null> {
  const input = parseNameInput(raw);
  if (input.kind === 'xlm') {
    return cached(`names:xlm:${input.name}`, NAME_CACHE_MS, async () =>
      forThisNetwork(await lookupSorobanDomain(input.name))
    );
  }
  if (input.kind === 'federation') {
    return cached(`names:fed:${input.name}`, NAME_CACHE_MS, () =>
      lookupFederationName(input.name, input.domain, AbortSignal.timeout(LOOKUP_TIMEOUT_MS))
    );
  }
  return null;
}

/**
 * Names come from the network `config/names.ts` names. An account (G…) is the same key on every
 * network, so it serves anywhere; a contract (C…) exists only on the network it was deployed to.
 */
export function forThisNetwork(lookup: NameLookup, network = activeNetworkName()): NameLookup {
  if (lookup.status !== 'found' || !namesFromAnotherNetwork(network) || !lookup.address.startsWith('C')) return lookup;
  return {
    status: 'unusable',
    name: lookup.name,
    reason: `This name points to a ${SOROBAN_DOMAINS.network.label.toLowerCase()} contract, which does not exist on this network.`
  };
}

/** How long the name shown for an address is reused before it is checked again. */
export const ADDRESS_NAME_CACHE_MS = NAME_CACHE_MS;

/** The prefix of every cached name for `address`; dropped when the account chooses another name. */
export const addressNameCachePrefix = (address: string) => `names:address:${address}:`;

/**
 * The `.xlm` name to show for `address`, or null. The account's chosen name is tried first, then
 * `tokenId` (the name shown last time in this browser), then the oldest (see `owned-names.ts`).
 * A contract address is a different contract off the network names come from, so it never has a
 * name there. Throws when the contracts could not be read; a choice that can't be read is skipped.
 */
export function addressName(
  address: string,
  tokenId?: number,
  network = activeNetworkName()
): Promise<AddressName | null> {
  if (address.startsWith('C') && namesFromAnotherNetwork(network)) return Promise.resolve(null);
  return cached(`${addressNameCachePrefix(address)}${tokenId ?? ''}`, ADDRESS_NAME_CACHE_MS, async () => {
    const chosen = await chosenToken(address).catch((error: unknown) => {
      console.warn('[names] chosen name could not be read', error instanceof Error ? error.message : error);
      return null;
    });
    return nameForAddress(
      address,
      [chosen, tokenId].filter((id): id is number => id !== null && id !== undefined)
    );
  });
}
