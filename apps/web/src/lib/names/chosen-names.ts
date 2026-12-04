import { appdataEnabled, query } from '@/lib/appdata/db';

/**
 * Which name an account chose to show, when it owns several (appdata.chosen_names). Only the name
 * NFT's token is kept: the name itself is read from chain each time, so a choice can't go stale,
 * only stop holding, and `owned-names.ts` then ignores it.
 */

/** The token the account chose, or null when it chose none or app data is not set up. */
export async function chosenToken(address: string): Promise<number | null> {
  if (!appdataEnabled() || !address.startsWith('G')) return null;
  const [row] = await query<{ token_id: number }>('SELECT token_id FROM appdata.chosen_names WHERE address = $1', [
    address
  ]);
  return row ? row.token_id : null;
}

/** Record the account's choice, replacing any earlier one. The caller checks the token first. */
export async function chooseToken(address: string, tokenId: number): Promise<void> {
  await query(
    `INSERT INTO appdata.chosen_names (address, token_id) VALUES ($1, $2)
     ON CONFLICT (address) DO UPDATE SET token_id = EXCLUDED.token_id, chosen_at = now()`,
    [address, tokenId]
  );
}
