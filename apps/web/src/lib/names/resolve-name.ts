import { namesFromAnotherNetwork, SOROBAN_DOMAINS } from '@/config/names';
import { activeNetworkName } from '@/lib/active-network';
import { cached } from '@/lib/server-cache';

import { lookupFederationName } from './federation';
import { type NameLookup, parseNameInput } from './name-input';
import { lookupSorobanDomain, ownsSorobanDomain } from './soroban-domains';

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

/** Ownership changes rarely (a registration, a transfer, a lapse); it only decides a hint. */
export const OWNERSHIP_CACHE_MS = 10 * 60_000;

/** Whether `address` owns a `.xlm` name. Throws when the registry could not be read. */
export function ownsName(address: string): Promise<boolean> {
  return cached(`names:owns:${address}`, OWNERSHIP_CACHE_MS, () => ownsSorobanDomain(address));
}
