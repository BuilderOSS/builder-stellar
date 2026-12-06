# White-label sites

A white-label site is one tribe on its own host, such as `tribe.example.org`. The tribe lives at the root (`/`, `/proposals`, `/treasury`), with none of the platform's pages around it: no Discover, no Create, no other tribes. Every site runs the same app as tribes.build; a site is a configuration file, not a fork.

This page covers routing, links, sign-in, a site's look (its colours, name, icons, and share cards), presets, members-only sites, invitation links, and custom domains.

## Configure a site

Each site is one folder under `sites/` at the repository root:

```json
// sites/lantern/site.json
{
  "id": "lantern",
  "name": "Lantern Club",
  "network": "testnet",
  "daoId": "C…",
  "hosts": ["lantern.example.org"],
  "devHosts": ["lantern.localhost"],
  "sections": {
    "enabled": ["vote", "market", "treasury", "members"],
    "labels": { "vote": "Decisions" }
  }
}
```

| Field | Meaning |
| --- | --- |
| `id` | The folder name, and the value of `SITE_ID` for a deployment that serves only this site. |
| `name` | The site's name. |
| `network` | `testnet`, `public`, or `local`, as `NEXT_PUBLIC_NETWORK` names them. A deployment serves only the sites on its own network; `SITE_ID` naming a site on another network fails. |
| `daoId` | The tribe's Token contract address. Never its slug: a tribe can change its slug by vote, and the site keeps working. |
| `hosts` | Public host names that serve the site. Bare names: no scheme, port, or path; at most 59 characters (wallet sign-in writes `<host> auth` into a 64-byte field); never the platform's own host, and under `tribes.build` only `*.showcase.tribes.build`. |
| `devHosts` | Local names under `.localhost`, for development and browser walkthroughs. |
| `sections.enabled` | The sections the site shows: `vote`, `auction`, `market`, `treasury`, `members`, `claims`. Unset shows every section. |
| `sections.labels` | Menu labels to use instead of the defaults. |
| `access` | `public` (the default) or `members-only`. See [Members-only sites](#members-only-sites). |
| `connectOrigins` | Optional. Extra origins the site's pages call, such as `https://api.example.org`. See [Custom domains and origins](#custom-domains-and-origins). |
| `imageOrigins` | Optional. Extra origins the tribe's images load from, such as `https://images.example.org`. See [Custom domains and origins](#custom-domains-and-origins). |

A section appears in the menu only if the site enables it **and** the tribe has the module for it on chain. A site can hide a section; it can't show one the tribe doesn't have. Home, Setup (before launch), and Manage (for people who can manage) are always available.

A section the site turns off is gone from the site, not only from the menu. Its pages (for example `/auctions` and `/auctions/12` when `auction` is off) show "Page not found" with a link home, even when the activity feed or a card links there. The tribe shell decides this (`siteHidesPath()` in `apps/web/src/lib/site-config/access.ts`), using the same paths as the menu: `proposals` is `vote`, `auctions` is `auction`, `marketplace` is `market`, and `treasury`, `members`, and `claims` are themselves. Token pages and member profiles (`/members/<address>`) belong to no section and stay. Like members-only, this hides pages, not data: the API and the chain still answer.

A site folder can also hold a theme and images; see [Look and feel](#look-and-feel).

`pnpm --dir apps/web codegen` checks every `site.json` (and any `theme.json` and `assets/`) and collects them into `apps/web/src/config/sites.generated.ts` (`scripts/generate-site-registry.mjs`, using `parseSiteSources()` in `src/lib/site-config/schema.ts`). A bad file stops codegen, so it fails the build before it can reach a request; `src/lib/site-config/registry.test.ts` checks the sites again in CI. Ids and hosts must be unique, no site may claim the platform's own host, and under `tribes.build` sites may use only `*.showcase.tribes.build` names (other subdomains, such as `dev.tribes.build`, belong to the platform).

To try a site locally, add a dev host, run codegen, start the app and open `http://<dev host>:<port>/`. Browsers resolve every `*.localhost` name to this computer.

## Look and feel

A site looks like its tribe, not like tribes.build. Everything here is optional: a site with no theme or images uses Warm Ink and the platform's icons, with its own name.

```text
sites/lantern/
  site.json
  theme.json          optional: colours and the default appearance
  assets/             optional
    logo.svg          the site's logo (logo.png or logo.webp also work), square works best
    icon.svg          the browser tab icon (or icon.png), also the app icon
    apple-icon.png    the iOS home-screen icon, 180 × 180
```

### Colours

`theme.json` overrides colour tokens, separately for the light and dark appearances:

```json
{
  "defaultMode": "light",
  "light": { "canvas": "#EEF4F1", "ink.muted": "#3F5A4F", "primary": "#0B6E4F" },
  "dark": { "canvas": "#0E1714", "signal": "#3DCB98" }
}
```

| Field | Meaning |
| --- | --- |
| `defaultMode` | `light`, `dark` or `system`: the appearance a first visit gets. Unset, it is dark, as on tribes.build. |
| `light`, `dark` | Colours by token name, as hex: `#RRGGBB`, or `#RRGGBBAA` for the translucent tokens only (washes, edges, `scrim`, `skeleton`, `imageEdge`). Any token not listed keeps its Warm Ink value. |

The keys are the semantic colour tokens in `DESIGN.md` and `packages/design-tokens/src/colors.ts`: `canvas`, `surface`, `raised`, `hover`, `rule`, `rule.strong`, `ink`, `ink.muted`, `ink.faint`, `signal` (and `.wash`, `.edge`), `primary` (and `.hover`, `.fg`), `brass`, `success`, `warning`, `danger` (each with `.wash`, `.edge`), `scrim`, `skeleton`, and `imageEdge`. The schema takes them from the design-tokens package, so an unknown name fails, and a new token is allowed as soon as it exists.

The root layout adds the overrides to every page as one `<style>` (with the request's CSP nonce) that sets the token variables under `[data-theme=light]` and `[data-theme=dark]`. Components don't change: they already use tokens. Hex values belong in `theme.json` only, never in components. Browser chrome (`theme-color`) follows the site's `canvas` in each appearance by the device's setting, not the visitor's stored choice or the site's `defaultMode`; the web manifest uses the canvas of the appearance the site opens in (dark unless `defaultMode` is `light`).

**Contrast.** `src/lib/site-config/theme.test.ts` checks every site's colours, merged over Warm Ink, in both appearances: `ink` and `ink.muted` on `canvas`, `surface` and `raised`; `ink` on `hover`; `signal` on `canvas` and `surface`; and `primary.fg` on `primary` and `primary.hover`. Each must reach WCAG AA (4.5:1). A filled button (`primary`) must also reach 3:1 on `canvas`, a house rule after WCAG's non-text contrast. A palette that misses fails CI, naming the pair and its ratio.

**Appearance choice.** On tribes.build the visitor's choice is a `tribes-theme` cookie shared with the docs across `.tribes.build`. A site keeps its own: a host-only `tribes-site-theme` cookie, so a site on a tribes.build subdomain neither reads nor changes the platform's choice. With nothing stored, the site's `defaultMode` applies.

### Name, icons and share cards

On a site host:

- Page titles read `<page> · <site name>`, and the site's name is the app name and the share `siteName`. Share links and images use the site's own origin: the host the visitor used when it is one of the site's hosts (with the scheme of `APP_URL`, and never a port from the request; dev hosts keep theirs), else `APP_URL`.
- The tab icon, iOS icon and `/manifest.webmanifest` use the site's `assets/`; a kind the site doesn't supply keeps the platform's. Codegen copies them to `apps/web/public/site-assets/<id>/` (not committed) and adds a content version to each URL, so a new logo isn't served from a stale cache. It accepts only real files of at most 1 MB, never links. Middleware serves `/site-assets/` as it is, with a sandboxing Content-Security-Policy (`security-headers.mjs`), so an SVG opened on its own can't run script. The manifest is chosen by the Host header, because middleware doesn't run for it.
- Share images keep their `/dao/<id>/…opengraph-image` paths. Their header shows the site's name and host instead of Tribe Builder's mark, and their fallback card names the site. A site host serves only its own tribe's images: another tribe's (or a slug's) image path there is a 404, so no one can dress another tribe in the site's name.
- The rail's home link shows the site's logo (else the tribe's art) and name; the logo shows as soon as the page arrives, not after its scripts load, and shell copy names the site instead of Tribe Builder. Wallets that connect through WalletConnect see the site's name and logo.

## Start from a preset

A preset is a tribe configuration and a site template that fit together. Each one is a folder under `presets/` at the repository root, with a `dao.json` in the `configs/*.json` format that `pnpm deploy:dao` reads, and a `site/site.json`:

| Preset | The tribe | The site |
| --- | --- | --- |
| `market-public` | New memberships sell from quick-buy pools; founders can hand out claim lists. Only members can be delegates. | Proposals, Market, Claims, Treasury, and Members. |
| `auctions-public` | A new membership is auctioned every period and the proceeds go to the treasury. Members can resell on the market. | Proposals, Auction, Market, Treasury, and Members. |
| `invite-only` | Memberships are claimed from free lists by invitation. Transfers are locked, only members can be delegates, and the tribe can recover a membership by vote. | Members-only, with Proposals, Join (claims), Treasury, and Members. |
| `nqg` | Votes are NQG scores, copied into an adapter the Manager deploys. Memberships are claimed by invitation, and transfers are locked. | Proposals, Join (claims), Treasury, and Members, in an indigo theme that opens in dark. |

To start a site from a preset:

1. Copy `presets/<preset>/dao.json` to `configs/`, change the deployer, launch admin, nonce, slug, name, metadata, founders, and payment assets, and create and launch the tribe ([DAO deployment](DAO_DEPLOYMENT.md)).
2. Copy `presets/<preset>/site/` to `sites/<id>/`, set `id`, `name`, `hosts`, and `devHosts`, and set `daoId` to the new tribe's Token address.
3. Run `pnpm --dir apps/web codegen` and open the dev host.

See [presets/README.md](../presets/README.md).

## Showcase sites

Four sites in `sites/` show the presets on testnet, each on one tribe of the builder testnet Manager:

| Site | Tribe | Preset | Public host | Dev host |
| --- | --- | --- | --- | --- |
| `market` | Builder Market, with a green theme that opens in light, and its own logo and icons | `market-public` | `market.showcase.tribes.build` | `market.localhost` |
| `auctions` | Builder Auctions, with a copper theme that opens in dark, and its own logo and icons | `auctions-public` | `auctions.showcase.tribes.build` | `auctions.localhost` |
| `club` | Builder Claims, with a plum theme that follows the device's setting, and its own logo and icons | `invite-only` | `club.showcase.tribes.build` | `club.localhost` |
| `nqg` | Builder NQG, which votes with NQG scores, with an indigo theme that opens in dark, and its own logo and icons | `nqg` | `nqg.showcase.tribes.build` | `nqg.localhost` |

Each showcase site looks like itself: its own canvas and primary colours (different from Warm Ink's and from each other's), its own logo and icons, and between them every default appearance. `src/lib/site-config/theme.test.ts` keeps it that way. The NQG tribe was created on 0.7.0 contracts in release 3 (`docs/plans/release-main-3.md`, phase 7), so its vote adapter has the NQG-01 fix.

The public hosts need DNS records and Vercel domains on the shared deployment before they answer. A testnet reset removes the tribes; recreate them as in [After a testnet reset](#after-a-testnet-reset). The local read model has these tribes only when it indexes the builder Manager: `MANAGER_DEPLOYMENT_FILE=deploys/builder-testnet-manager.json pnpm --dir apps/web codegen`.

The walkthroughs W18 to W21 open each site by its dev host ([docs/qa/WALKTHROUGHS.md](qa/WALKTHROUGHS.md)).

### After a testnet reset

A testnet reset removes every contract, so the showcase sites would name Token addresses that no longer exist. `pnpm deploy:showcase` (`scripts/recreate-showcase.mjs`) recreates the market, auctions, and club tribes and points the sites at them. The NQG tribe is recreated by hand, because its founders first need scores in a new NQG round: follow phase 7 of `docs/plans/release-main-3.md`.

1. If the reset removed the builder Manager, redeploy it first ([Manager deployment](MANAGER_DEPLOYMENT.md)). The script never deploys a Manager; it uses the one that the network config names (`--network-config`, default `configs/testnet-manager.json`, so `deploys/builder-testnet-manager.json`).
2. Check the plan without sending anything:

   ```bash
   pnpm deploy:showcase --dry-run
   ```

   It prints, for each site, the preset, the config it would write, the nonce, the `deploys/` artifact, and the phases left, and checks each config with `pnpm deploy:dao --validate-only`. It makes no network call and writes no files.
3. Run it as the presets' deployer and launch admin (`DEPLOY_IDENTITY`, default `testnet-admin`):

   ```bash
   pnpm deploy:showcase
   ```

   For each site it writes `configs/testnet-builder-<name>-dao.json` from the preset's `dao.json` with a fresh nonce (one above every nonce in `deploys/` and `presets/`), runs `pnpm deploy:dao` create, checklist, and launch, reads the new Token address from `deploys/builder-testnet-dao-<nonce>.json`, and sets `daoId` in `sites/<site>/site.json`. A preset site template that named an old showcase tribe (including the `nqg` template, which names Builder Auctions) gets the new address too.
4. Run `MANAGER_DEPLOYMENT_FILE=deploys/builder-testnet-manager.json pnpm --dir apps/web codegen` and the walkthroughs W18 to W20, then commit the configs, artifacts, and site files. The script prints these steps when it finishes.

`--only market,club` recreates some of the sites, and `--nonce <n>` sets the first fresh nonce. If a run stops part way, run it again: a tribe whose artifact belongs to the current Manager keeps its nonce and runs only the phases left, and a launched one is skipped.

## Members-only sites

With `"access": "members-only"`, a visitor who doesn't hold a membership of the tribe sees a short landing page instead of the tribe's pages: the tribe's name, how to get an invitation, and a button to connect a wallet. Members see the whole site.

- The claims page (`/claims`) stays open to everyone, so an invitation still works. The menu follows the visitor, not the page: on `/claims` a visitor still sees only Home and Join.
- Connecting a wallet stays open. A member who connects sees the site at once; nothing reloads.
- The launch admin of a tribe in Setup sees the whole site, so they can finish setting it up.
- Holding a token is what makes a member, also for a tribe that votes through an adapter (NQG). The shell asks the index first. When the index doesn't count the signed-in wallet, or the lookup fails, it reads the Token's `balance` on chain (`useChainMembership` in `apps/web/src/hooks/use-chain-membership.ts`) and shows the landing page only when the wallet holds no token. A member the index hasn't caught up with yet sees the site.
- If the chain can't be read either, the shell shows "We couldn't check your membership" with **Try again**, never the landing page.
- A confirmed claim refreshes the member lookup and the on-chain check (`apps/web/src/lib/minter/refresh.ts`), so a new member sees the site without a reload.

**This is a landing page, not data protection.** The check runs in the browser, in the tribe shell (`DaoShell`, using `siteAccess()` in `apps/web/src/lib/site-config/access.ts`), after the page has loaded. The API routes stay open, and everything on chain (proposals, votes, the treasury, and who holds memberships) is public: anyone can read it through the API, an indexer, or tribes.build. Use members-only for a calmer front door, never to keep something secret.

## Invitation links

An invitation link opens the tribe's claims page ready to claim. There are two kinds, and neither needs storage:

- **A list link**, `/claims?list=<id>`. On the Manage claims page, each open list has **Copy invitation link**. The claims page finds the invitee's allocation in the published list once they connect their wallet.
- **A personal link**, `/claims?proof=<amount>.<hash>.<hash>…`. **Download invitation links** saves a CSV with one link per wallet: right after a list is opened or added to a proposal, then on the open list's card in Manage → Claim lists or under the proposal's **Open a claim list** action, rebuilt from the published list (`/api/dao/[daoId]/claims/invites`). The link carries that wallet's allocation and proof, so the invitee can claim even if the published list doesn't load. The proof only works for the wallet it was made for, and the claims page checks it against the list on chain before anything is signed, so the link is not a secret.

The links are built and read in `apps/web/src/lib/minter/invite.ts`. On a site they use the site's own host and clean paths; on tribes.build they use `/dao/<slug>/claims`.

## Deploy

There are two ways to serve sites, from the same code:

- **One deployment, many hosts.** With `SITE_ID` unset, the app serves tribes.build on every host not listed in `sites/`, and each listed host as its site. Add the host to the deployment (for example as a Vercel domain), to the site's `hosts`, and, for a custom domain, to the WalletConnect (Reown) project's allowed domains, or mobile wallets will flag the site as unverified (see [Custom domains and origins](#custom-domains-and-origins)). This is how the showcase runs.
- **One deployment per site.** With `SITE_ID` set, the app serves that one site on every host. Set `APP_URL` and `NEXT_PUBLIC_SITE_URL` to the site's origin. An unknown `SITE_ID` fails every page, so a wrong value can't quietly show the platform.

## Custom domains and origins

A site on `*.showcase.tribes.build` shares the platform's origins, so it needs nothing extra. A site on a customer's own domain (`tribe.example.org`) is a new origin. Codegen derives what the build needs from every `site.json`, on every network, and writes it to `apps/web/src/config/site-origins.generated.mjs` (not committed), next to `sites.generated.ts`:

| Origin | Where it goes |
| --- | --- |
| Each custom domain in `hosts`, as `https://<host>` | The page policy's `img-src`, and the image optimiser's `images.remotePatterns` for `/images/**` and `/api/render/**` on that host, as for the platform's own site. A host on `tribes.build` (or the old host) adds nothing. |
| `connectOrigins` | The page policy's `connect-src`. |
| `imageOrigins` | The page policy's `img-src`, and `images.remotePatterns` for any path on that host. |

`connectOrigins` and `imageOrigins` take https origins only: a scheme and host, with no path, port, or trailing slash, lowercased. One leading `*.` is allowed (`https://*.cdn.example.org` covers its subdomains), and the host needs at least two labels, so `https://*.org` fails. Anything else fails codegen, naming the file. The lists apply on every page of the deployment, not only the site's own, because the tribe's images also show on tribes.build. Keep them short: each entry widens the page policy (see [the security model](SECURITY_MODEL.md), "Response headers").

To add a custom domain:

1. Add the host to the site's `hosts`, and any services or image hosts its pages need to `connectOrigins` and `imageOrigins`.
2. Run `pnpm --dir apps/web codegen` and check the new origins in `apps/web/src/config/site-origins.generated.mjs`.
3. Run `pnpm sites:walletconnect-origins`. It prints each custom domain's origin, one per line (or says there are none), and writes nothing. Add each one to the WalletConnect (Reown) project's allowed domains in its dashboard; the build can't, because the allowlist lives there.
4. Add the domain to the deployment (for example as a Vercel domain), with its DNS records.

`siteOrigins()` in `src/lib/site-config/schema.ts` derives the lists; `src/lib/site-config/registry.test.ts` checks that the generated file matches `sites/`.

## How a request is served

```text
request ──▶ middleware.ts
             │  remove any x-site-path the visitor sent
             │  site = SITE_ID ? that site : the site listing this Host, else none
             │
             ├─ no site ─────────────▶ platform, unchanged
             │
             └─ site ─▶ set x-site-path (what the visitor asked for)
                        │
                        ├─ /api, /_next, public files, /terms, /privacy, /disclaimer ─▶ served as they are
                        ├─ /dao/…  ─▶ tribe layout: this site's tribe → 308 to the clean path
                        │                           any other tribe   → 404
                        └─ anything else ─▶ rewritten to /dao/<daoId>/<path>
                                            (/discover, /create, /platform … become tribe paths that don't
                                             exist: 404)
```

An unknown path answers HTTP 404 with the app's "Page not found" (`app/not-found.tsx`), which on a site shows the site's logo and a link back to the tribe. It sits outside the tribe's header and menu on purpose: the tribe's loading screen starts the response early, and a page under it could only answer 200. `/admin` is the tribe's Manage page on a site; only on the platform does middleware send `/admin` to `/platform`. That redirect lives in middleware, not `next.config.mjs`, because config redirects run before middleware on every host.

Platform pages are not part of a site. Where the shell offers one to the platform admin, it links to the platform's host (`siteHref()`): the You sheet's **Flag it inbox** opens `/platform/feedback` on tribes.build, where the admin signs in again because sessions are per host. A deployment serving only one site (`SITE_ID`) has no platform pages, so the row isn't shown there.

Prefetches are rewritten too, so the router never caches a platform page for a site path. Share images keep their `/dao/<id>/…opengraph-image` paths, because that is where Next links them from the page metadata.

The root layout works out the site from the same Host (`currentSite()`), never from a request header a visitor could send, and passes it to the browser (`SiteProvider`).

## Links

Every tribe link is built by `daoRoute()` in `apps/web/src/lib/dao-routes.ts`. On the tribe's own site, `DaoProvider` hands out `SITE_ROUTE_ID` as the tribe's `routeId`, and `daoRoute(SITE_ROUTE_ID, 'proposals')` is `/proposals`; on tribes.build the same call gives `/dao/<slug>/proposals`. So pages build links the same way everywhere, and nothing reads the host while rendering a link.

- Use `daoRoute()` (or `daoAdminRoute()`, `tokenDelegateRoute()`, `sellHref()`) for links, with the `routeId` from `useDaoContext()`.
- Use `daoPathLabel()` to show a tribe's tribes.build link in copy.
- Keep `daoId` (the Token address) for data and API calls.

`src/lib/dao-routes.guard.test.ts` fails on a `/dao/` path written by hand anywhere else.

## Sign-in and transactions

Sign-in and the routes that prepare transactions accept requests only from one origin. On a site host listed in `sites/` that is the site's own origin; everywhere else it is `APP_URL`. SEP-10's home and web-auth domains follow the same rule. See [the security model](SECURITY_MODEL.md) and [the threat model](audit/THREAT_MODEL.md). The session cookie is host-only and the session records the host it signed in on, so a visitor signs in on each site separately, and a cookie from one site never works on another or on the platform.

## What a site hides

On a site host the platform shell is not drawn: the tribe's own shell is the whole app. The tribe switcher becomes the tribe's name, linking home. The platform's guides, Discord, and admin links are hidden.

Platform legal pages (`/terms`, `/privacy`, `/disclaimer`) are served on every host until sites link their own.
