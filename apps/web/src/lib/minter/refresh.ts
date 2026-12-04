/**
 * The cached reads a confirmed claim changes: the claims module's state, the member directory and
 * token holder views (SWR array keys), and the signed-in wallet's member lookup
 * (`/api/dao/<token>/members?address=…`, from `useGoldskyMember`), which a members-only site's gate
 * reads. Without the last one, a new member keeps seeing the landing page until a reload.
 */
export function isClaimRefreshKey(key: unknown, deploymentId: string, tokenContractId: string): boolean {
  if (Array.isArray(key))
    return (
      ['minter', 'member-directory', 'token-holder'].includes(key[0]) &&
      key[1] === deploymentId &&
      key[2] === tokenContractId
    );
  return typeof key === 'string' && key.startsWith(`/api/dao/${encodeURIComponent(tokenContractId)}/members?address=`);
}
