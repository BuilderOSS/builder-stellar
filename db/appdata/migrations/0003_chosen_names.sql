-- =============================================================================
-- APP DATA: CHOSEN NAMES
--
-- Which of its .xlm names (Soroban Domains) an account has chosen to show in
-- place of its address, when it owns more than one. The account chooses it
-- itself, signed in; nothing else writes it.
--
-- Only the name NFT's token is kept, never the name: the name, its owner and
-- the address it points to are read from chain each time, and a choice that no
-- longer holds (the name was sold, pointed elsewhere, or expired) is ignored,
-- so the oldest name shows instead (apps/web/src/lib/names/owned-names.ts).
-- =============================================================================

CREATE TABLE appdata.chosen_names (
  address    text PRIMARY KEY CHECK (appdata.is_account(address)),
  token_id   integer NOT NULL CHECK (token_id >= 0),
  chosen_at  timestamptz NOT NULL DEFAULT now()
);
