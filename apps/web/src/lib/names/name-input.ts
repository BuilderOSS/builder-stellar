import { StrKey } from '@stellar/stellar-sdk';

/**
 * What a recipient field holds: a Stellar address, a Soroban Domains name (`alice.xlm`,
 * `pay.alice.xlm`), a federation address (`alice*example.com`, SEP-0002), or something else.
 * Pure, so the client can decide whether to look a name up and the server can check it again.
 */
export type NameInput =
  | { kind: 'address'; address: string }
  | { kind: 'xlm'; name: string }
  | { kind: 'federation'; name: string; domain: string }
  | { kind: 'other' };

/** Soroban Domains labels: lowercase a–z, 1 to 15 characters (the registry contract's own rule). */
const XLM_NAME = /^[a-z]{1,15}(\.[a-z]{1,15}){0,2}\.xlm$/;
/** SEP-0002: `<username>*<domain>`; the username may hold `@` and `.`, never `*` or spaces. */
const FEDERATION_NAME = /^[^*\s<>]{1,64}\*((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/;

export function parseNameInput(raw: string): NameInput {
  const value = raw.trim();
  if (StrKey.isValidEd25519PublicKey(value) || StrKey.isValidContract(value)) {
    return { kind: 'address', address: value };
  }
  const lower = value.toLowerCase();
  if (XLM_NAME.test(lower)) return { kind: 'xlm', name: lower };
  // The username part is case-sensitive under SEP-0002; only the domain is lowercased.
  const star = value.lastIndexOf('*');
  if (star > 0) {
    const name = `${value.slice(0, star)}*${value.slice(star + 1).toLowerCase()}`;
    const match = FEDERATION_NAME.exec(name);
    if (match) return { kind: 'federation', name, domain: match[1] };
  }
  return { kind: 'other' };
}

/** True when the field holds a name worth looking up. */
export function isLookupName(raw: string): boolean {
  const kind = parseNameInput(raw).kind;
  return kind === 'xlm' || kind === 'federation';
}

/** The result of looking a name up, as the names API returns it. */
export type NameLookup =
  | { status: 'found'; name: string; address: string; source: 'soroban-domains' | 'federation' }
  | { status: 'not-found'; name: string }
  | { status: 'expired'; name: string }
  /** The name exists but can't be used here; `reason` is shown to the user as is. */
  | { status: 'unusable'; name: string; reason: string }
  | { status: 'unavailable'; name: string };
