/**
 * Whether a contract call failed because the contract has no such function (an older version).
 * Plain module, safe on the server and the client: `vote-source.ts` is a client module, so a server
 * route that imports this from there gets a client reference that throws when called.
 */
export function isMissingFunction(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /non-existent contract function|MissingValue/i.test(message);
}
