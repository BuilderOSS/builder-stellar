# Presets

A preset is a starting point for a new tribe and its white-label site: a tribe configuration and a
site template that fit together. See
[docs/WHITE_LABEL_SITES.md](../docs/WHITE_LABEL_SITES.md#start-from-a-preset) for how to use one.

| Preset | The tribe | Token settings | The site |
| --- | --- | --- | --- |
| `market-public/` | Marketplace (quick-buy pools), plus claim lists for founders | Only members can be delegates | Proposals, Market, Claims, Treasury, and Members |
| `auctions-public/` | Auction, plus the market for resale | All off | Proposals, Auction, Market, Treasury, and Members |
| `invite-only/` | Claim lists (free, by invitation) | Transfers locked, only members can be delegates, recovery by vote | Members-only; Proposals, Join (claims), Treasury, and Members |

Each folder holds:

- `dao.json`: the tribe, in the `configs/*.json` format that `pnpm deploy:dao` reads
  ([docs/DAO_DEPLOYMENT.md](../docs/DAO_DEPLOYMENT.md)). Its values are the testnet showcase
  tribe's. Change the deployer, launch admin, nonce, slug, name, metadata, founders, payment
  assets, and (for `auctions-public`) the auction terms before creating a tribe from it. Check it with `pnpm deploy:dao --validate-only <file>`.
- `site/site.json`: the site, in the `sites/*/site.json` format. Copy the folder to `sites/<id>/` and
  set `id`, `name`, `hosts`, `devHosts`, and `daoId` (the new tribe's Token address).

The site tests (`apps/web/src/lib/site-config/registry.test.ts`) check every preset's site template.
The showcase sites in `sites/` (`market`, `auctions`, and `club`) were made from these presets.
