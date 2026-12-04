import { claimAmount, hashBytes } from './proof';

/**
 * Invitation links: a link to the tribe's claims page that opens ready to claim.
 *
 *   /claims?list=2                      the list to claim from
 *   /claims?proof=5.<hex>.<hex>…        one invitee's allocation and proof, for when the published
 *                                       list can't be loaded
 *
 * Nothing is stored: the proof is public by design (it only works for the wallet it was made for, and
 * the claims page checks it against the list on chain before anything is signed). A list link is all
 * most invitees need, because the claims page finds their allocation in the published list itself.
 */

export type InviteEntry = { amount: string; proof: string[] };
export type Invite = { listId: number | null; entry: InviteEntry | null; error: string | null };

const MAX_PROOF_DEPTH = 32;

/** `5.<hex>.<hex>`: the amount, then each sibling hash. */
export function encodeInviteProof(entry: InviteEntry): string {
  claimAmount(entry.amount);
  if (entry.proof.length > MAX_PROOF_DEPTH) throw new Error('Proof depth exceeds 32.');
  return [entry.amount, ...entry.proof.map((hash) => hashBytes(hash).toString('hex'))].join('.');
}

export function decodeInviteProof(value: string): InviteEntry {
  const [amount = '', ...proof] = value.trim().split('.');
  claimAmount(amount);
  if (proof.length > MAX_PROOF_DEPTH) throw new Error('Proof depth exceeds 32.');
  return { amount, proof: proof.map((hash) => hashBytes(hash).toString('hex')) };
}

/** The invitation link to `claimsPath` (from `daoRoute(routeId, 'claims')`): its path and query. */
export function inviteHref(claimsPath: string, invite: { listId?: number; entry?: InviteEntry }): string {
  const params = new URLSearchParams();
  if (invite.listId !== undefined) params.set('list', String(invite.listId));
  if (invite.entry) params.set('proof', encodeInviteProof(invite.entry));
  const search = params.toString();
  return search ? `${claimsPath}?${search}` : claimsPath;
}

/** Reads an invitation from the claims page's query. A bad proof is reported, never thrown. */
export function readInvite(params: Pick<URLSearchParams, 'get'> | null): Invite | null {
  const list = params?.get('list') ?? null;
  const proof = params?.get('proof') ?? null;
  if (list === null && proof === null) return null;
  const listId = list !== null && /^\d{1,9}$/.test(list) ? Number(list) : null;
  if (proof === null) return { listId, entry: null, error: null };
  try {
    return { listId, entry: decodeInviteProof(proof), error: null };
  } catch {
    return { listId, entry: null, error: 'The proof in this invitation link is incomplete. Ask for the link again.' };
  }
}

/** One row per invitee: their address, allocation, and personal link (with proof) to the claims page. */
export function inviteLinksCsv(origin: string, claimsPath: string, claims: Record<string, InviteEntry>): string {
  const rows = Object.entries(claims).map(
    ([address, entry]) => `${address},${entry.amount},${origin}${inviteHref(claimsPath, { entry })}`
  );
  return ['address,amount,invitation link', ...rows].join('\n') + '\n';
}
