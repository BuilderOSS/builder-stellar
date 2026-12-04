# White-label sites

A white-label site is one tribe on its own host, such as `tribe.example.org`. The tribe lives at the root (`/`, `/proposals`, `/treasury`), with none of the platform's pages around it: no Discover, no Create, no other tribes. Every site runs the same app as tribes.build; a site is a configuration file, not a fork.

This page covers routing, links, sign-in, and a site's look: its colours, name, icons, and share cards. Presets and members-only pages follow in a later change.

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

The root layout adds the overrides to every page as one `<style>` (with the request's CSP nonce) that sets the token variables under `[data-theme=light]` and `[data-theme=dark]`. Components don't change: they already use tokens. Hex values belong in `theme.json` only, never in components. Browser chrome (`theme-color`) and the web manifest follow the site's `canvas`.

**Contrast.** `src/lib/site-config/theme.test.ts` checks every site's colours, merged over Warm Ink, in both appearances: `ink` and `ink.muted` on `canvas`, `surface` and `raised`; `ink` on `hover`; `signal` on `canvas` and `surface`; and `primary.fg` on `primary` and `primary.hover`. Each must reach WCAG AA (4.5:1). A palette that misses fails CI, naming the pair and its ratio.

**Appearance choice.** On tribes.build the visitor's choice is a `tribes-theme` cookie shared with the docs across `.tribes.build`. A site keeps its own: a host-only `tribes-site-theme` cookie, so a site on a tribes.build subdomain neither reads nor changes the platform's choice. With nothing stored, the site's `defaultMode` applies.

### Name, icons and share cards

On a site host:

- Page titles read `<page> · <site name>`, and the site's name is the app name and the share `siteName`. Share links and images use the site's own origin: the host the visitor used when it is one of the site's hosts (with the scheme of `APP_URL`, and never a port from the request; dev hosts keep theirs), else `APP_URL`.
- The tab icon, iOS icon and `/manifest.webmanifest` use the site's `assets/`; a kind the site doesn't supply keeps the platform's. Codegen copies them to `apps/web/public/site-assets/<id>/` (not committed) and adds a content version to each URL, so a new logo isn't served from a stale cache. It accepts only real files of at most 1 MB, never links. Middleware serves `/site-assets/` as it is, with a sandboxing Content-Security-Policy (`security-headers.mjs`), so an SVG opened on its own can't run script. The manifest is chosen by the Host header, because middleware doesn't run for it.
- Share images keep their `/dao/<id>/…opengraph-image` paths. Their header shows the site's name and host instead of Tribe Builder's mark, and their fallback card names the site. A site host serves only its own tribe's images: another tribe's (or a slug's) image path there is a 404, so no one can dress another tribe in the site's name.
- The rail's home link shows the site's logo (else the tribe's art) and name, and shell copy names the site instead of Tribe Builder. Wallets that connect through WalletConnect see the site's name and logo.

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
