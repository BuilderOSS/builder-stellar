# Presets

A preset is a starting point for a new tribe and its white-label site: a tribe configuration and a
site template that fit together. See
[docs/WHITE_LABEL_SITES.md](../docs/WHITE_LABEL_SITES.md#start-from-a-preset) for how to use one.

| Preset | The tribe | Token settings | The site |
| --- | --- | --- | --- |
| `market-public/` | Marketplace (quick-buy pools), plus claim lists for founders | Only members can be delegates | Proposals, Market, Claims, Treasury, and Members |
| `auctions-public/` | Auction, plus the market for resale | All off | Proposals, Auction, Market, Treasury, and Members |
| `invite-only/` | Claim lists (free, by invitation) | Transfers locked, only members can be delegates, recovery by vote | Members-only; Proposals, Join (claims), Treasury, and Members |
| `nqg/` | Votes are NQG scores (`governance.nqg`); claim lists by invitation | Transfers locked (NQG needs it), only members can be delegates | Proposals, Join (claims), Treasury, and Members, with an indigo theme and logo |

Each folder holds:

- `dao.json`: the tribe, in the `configs/*.json` format that `pnpm deploy:dao` reads
  ([docs/DAO_DEPLOYMENT.md](../docs/DAO_DEPLOYMENT.md)). Its values are the testnet showcase
  tribe's. Change the deployer, launch admin, nonce, slug, name, metadata, founders, payment
  assets, and (for `auctions-public`) the auction terms before creating a tribe from it. Check it with `pnpm deploy:dao --validate-only <file>`.
- `site/site.json`: the site, in the `sites/*/site.json` format. Copy the folder to `sites/<id>/` and
  set `id`, `name`, `hosts`, `devHosts`, and `daoId` (the new tribe's Token address).

The `nqg` preset differs in three ways. Its site template also has a `theme.json` and `assets/`. Its
`daoId` names the Builder NQG showcase tribe, as the other templates name their own showcase tribes. And its `dao.json` names the NQG contract that supplies
scores (`governance.nqg.source`): the founders need scores in that contract's current round before the
first copy, and the tribe launches only once a copied round counts
([docs/DAO_DEPLOYMENT.md](../docs/DAO_DEPLOYMENT.md)).

No preset names a vetoer: a tribe has none unless it chooses one (members can always veto by vote). To start with a vetoer, add
`governance.vetoer` and `governance.vetoerUntil` (unix seconds, required, at most 365 days ahead) to the copied `dao.json`
([docs/DAO_DEPLOYMENT.md](../docs/DAO_DEPLOYMENT.md)); `scripts/presets.test.mjs` checks that the presets name none.

No preset turns on the fast track. To start with one, add `governance.fastTrack`: `thresholdBps` (5,001 to 10,000),
`votingDelay` and `votingPeriod` (300 to 2,592,000 seconds), `queueDelay` (3,600 to 2,592,000 seconds), and
`earlyDecision` (optional, `false` by default) ([docs/designs/supermajority-fast-track.md](../docs/designs/supermajority-fast-track.md)).

The site tests (`apps/web/src/lib/site-config/registry.test.ts`) check every preset's site template.
The showcase sites in `sites/` (`market`, `auctions`, `club`, and `nqg`) were made from these presets.
