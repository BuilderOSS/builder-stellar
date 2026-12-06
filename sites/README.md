# Sites

Each folder here is one white-label site: a tribe on its own host, at clean paths. A folder holds
`site.json`, and optionally `theme.json` (colours and the default appearance) and `assets/` (logo,
tab icon, and iOS icon). See [docs/WHITE_LABEL_SITES.md](../docs/WHITE_LABEL_SITES.md) for the
fields, how hosts and `SITE_ID` select a site, the contrast check every theme must pass,
members-only sites, custom domains and their origins (`pnpm sites:walletconnect-origins`), and
how to try one locally.

The four showcase sites run on testnet tribes of the builder Manager, one per preset in
[presets/](../presets/README.md):

| Folder | Tribe | Preset | Dev host |
| --- | --- | --- | --- |
| `market/` | Builder Market, with a green theme that opens in light, and its own logo and icons | `market-public` | `http://market.localhost:<port>/` |
| `auctions/` | Builder Auctions, with a copper theme that opens in dark, and its own logo and icons | `auctions-public` | `http://auctions.localhost:<port>/` |
| `club/` | Builder Claims (members-only), with a plum theme that follows the device's setting, and its own logo and icons | `invite-only` | `http://club.localhost:<port>/` |
| `nqg/` | Builder NQG, which votes with NQG scores, with an indigo theme that opens in dark, and its own logo and icons | `nqg` | `http://nqg.localhost:<port>/` |

Their public hosts are `<folder>.showcase.tribes.build`. After a testnet reset, `pnpm deploy:showcase` recreates the market, auctions, and club tribes and
rewrites each `daoId` (the NQG tribe is recreated by hand) ([docs/WHITE_LABEL_SITES.md](../docs/WHITE_LABEL_SITES.md#after-a-testnet-reset)). To start a new site, copy a preset's
`site/` folder here rather than one of these.
