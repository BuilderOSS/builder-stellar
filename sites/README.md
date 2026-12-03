# Sites

Each folder here is one white-label site: a tribe on its own host, at clean paths. A folder holds
`site.json`, and optionally `theme.json` (colours and the default appearance) and `assets/` (logo,
tab icon and iOS icon). See [docs/WHITE_LABEL_SITES.md](../docs/WHITE_LABEL_SITES.md) for the
fields, how hosts and `SITE_ID` select a site, the contrast check every theme must pass, and how to
try one locally.

`example/` serves the testnet tribe Builder Market as Example Market at
`http://example.localhost:<port>/` in development, with a green theme that opens in light, and its
own logo and icons. It has no public host.
