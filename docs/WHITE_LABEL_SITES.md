# White-label sites

A white-label site is one tribe on its own host, such as `tribe.example.org`. The tribe lives at the root (`/`, `/proposals`, `/treasury`), with none of the platform's pages around it: no Discover, no Create, no other tribes. Every site runs the same app as tribes.build; a site is a configuration file, not a fork.

This page covers routing, links, and sign-in. Theming, per-site metadata, presets, and members-only pages follow in later changes.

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

A section appears in the menu only if the site enables it **and** the tribe has the module for it on chain. A site can hide a section; it can't show one the tribe doesn't have. For now `sections` controls the menu only: a hidden section's pages still open from a direct link. Home, Setup (before launch), and Manage (for people who can manage) are always available.

`pnpm --dir apps/web codegen` checks every `site.json` and collects them into `apps/web/src/config/sites.generated.ts` (`scripts/generate-site-registry.mjs`, using `parseSiteSources()` in `src/lib/site-config/schema.ts`). A bad file stops codegen, so it fails the build before it can reach a request; `src/lib/site-config/registry.test.ts` checks the sites again in CI. Ids and hosts must be unique, no site may claim the platform's own host, and under `tribes.build` sites may use only `*.showcase.tribes.build` names (other subdomains, such as `dev.tribes.build`, belong to the platform).

To try a site locally, add a dev host, run codegen, start the app and open `http://<dev host>:<port>/`. Browsers resolve every `*.localhost` name to this computer.

## Deploy

There are two ways to serve sites, from the same code:

- **One deployment, many hosts.** With `SITE_ID` unset, the app serves tribes.build on every host not listed in `sites/`, and each listed host as its site. Add the host to the deployment (for example as a Vercel domain), to the site's `hosts`, and to the WalletConnect (Reown) project's allowed domains, or mobile wallets will flag the site as unverified. This is how the showcase runs.
- **One deployment per site.** With `SITE_ID` set, the app serves that one site on every host. Set `APP_URL` and `NEXT_PUBLIC_SITE_URL` to the site's origin. An unknown `SITE_ID` fails every page, so a wrong value can't quietly show the platform.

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
                                            (/discover, /create … become tribe paths that don't exist: 404)
```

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
