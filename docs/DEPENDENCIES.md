# Dependencies and advisories

How dependencies are pinned and updated, and where each known advisory stands. The advisory status
below was checked on 7 December 2026 with `pnpm audit` and `cargo audit`, and the npm part again on
28 December 2026 (OSV-Scanner last ran on
25 November 2026 with `pnpm audit` and OSV-Scanner 2.6.0 over `pnpm-lock.yaml`
and `Cargo.lock`). Rerun them before relying on it:

```bash
pnpm audit
docker run --rm -v "$PWD:/src:ro" ghcr.io/google/osv-scanner:v2.6.0 scan source --lockfile /src/Cargo.lock --lockfile /src/pnpm-lock.yaml
```

## How updates arrive

- **Dependabot** ([`.github/dependabot.yml`](../.github/dependabot.yml)) opens weekly pull requests
  against `dev` for Cargo, npm, and GitHub Actions, with minor and patch updates grouped per ecosystem.
  It leaves out soroban-sdk and the OpenZeppelin crates (they move together, by hand:
  [OpenZeppelin pin](OPENZEPPELIN_PIN.md)), Next major versions, and the contract build image
  ([reproducible builds](REPRODUCIBLE_BUILDS.md)). Dependabot security updates, a repository setting,
  ignore this file: when enabled, they open against `main` and apply none of these exclusions.
- **Contract dependencies.** Any `Cargo.lock` change in the contracts' dependency graph changes every
  contract's hash, even for a crate used only at compile time. Merging one is fine; the change reaches
  a network only with the next contract release, which publishes new hashes.
- **A day's wait.** pnpm installs no package version until it is a day old (`minimumReleaseAge` in
  [`pnpm-workspace.yaml`](../pnpm-workspace.yaml)), so a hijacked release that is pulled within hours
  never reaches an install. An update to a version published today fails to install until tomorrow. For
  an urgent fix, list the package under `minimumReleaseAgeExclude` and remove it once the version is a
  day old. CI and local installs apply the wait. Vercel picks its pnpm version from the lockfile
  format rather than `packageManager`, so its builds may run pnpm 10 and skip it.
- **No install scripts or agent skills.** `allowBuilds` in [`pnpm-workspace.yaml`](../pnpm-workspace.yaml)
  names each package with an install script and allows none, and `permissions` denies the agent skills a
  package ships (pnpm 12 would link them into the repository's agent folders). When an install reports a
  package awaiting approval, run `pnpm approve '!<package>'` to deny it, which writes the entry, and commit it.
- **Overrides.** [`pnpm-workspace.yaml`](../pnpm-workspace.yaml) forces patched versions where a
  parent package pins a version with an advisory. Each override names a lower bound, so it stays within the same major version.
  Remove an override once its parent ships the fix itself.

## Updated on 28 December 2026

One pull request in place of Dependabot's #283 and #288:

| Package | From | To | How |
| --- | --- | --- | --- |
| `next`, `@next/mdx`, `eslint-config-next` | 16.5.1 | 16.5.3 | Specifiers. 16.5.2 fixes eight advisories in Next, five of them high: GHSA-4f2j-f7g9-g3gf, GHSA-rq6j-fh97-5944, GHSA-88fg-wmqf-r2vf, GHSA-8887-pcm3-cj28, GHSA-7v27-pfr2-q832, GHSA-v7pf-f7p7-pj9g, GHSA-v3w4-h9c5-whmh, and GHSA-ccxq-p9j9-rxm5 |
| `axios` (through `@stellar/stellar-sdk`) | 1.20.0 | 1.23.0 | Override: the SDK pins 1.20.0. Fixes the two advisories closed in 1.21.0 and 1.22.0 |
| `@pandacss/dev`, `@pandacss/preset-base`, `@pandacss/preset-panda` | 2.6.0 | 2.8.0 | Exact specifiers |
| `@typescript-eslint/*`, `typescript-eslint` | 8.74.0 | 8.77.0 | Specifiers, and the copy under `eslint-config-next` with them: ESLint refuses two versions of the plugin, which is why #288 failed |
| `lefthook`, `@ark-ui/react`, `lucide-react`, `@types/node`, `@types/react`, `eslint`, `playwright-core`, `@playwright/test`, `prettier`, `@noble/hashes`, `zustand`, and `eslint-config-prettier` | | Latest within their ranges | Specifiers (#288) |
| `github/codeql-action` | v4.39.5 | v4.39.6 | Pinned commit (#283) |

Held back: `serde_json` 1.0.157 (#284), which changes every contract hash and waits for the next
contract release.

## Updated on 7 December 2026

Every minor and patch update outside the contracts in one pull request, then each major update in its own:

| Package | From | To | How |
| --- | --- | --- | --- |
| pnpm (`packageManager`) | 10.12.4 | 10.34.9 | `package.json`. The lockfile format is unchanged |
| `actions/setup-node` | v7.1.0 | v7.2.0 | Pinned commit in `ci.yml` and `contracts-release.yml` |
| `@stellar/stellar-sdk` (web, e2e, and the generated bindings) | 17.4.0 | 17.5.0 | Specifiers |
| `@pandacss/dev`, `@pandacss/preset-panda` (web, docs, design tokens) | 1.11.5 | 1.12.3 | Exact specifiers. Brings `@ts-morph/common` 0.29.1, which moves `minimatch` to 11 and fixes GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 |
| `cross-spawn` (through the Panda CSS MCP server) | 7.0.6 | 7.1.2 | Override. Fixes GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, and GHSA-w3gc-668g-rf8f (Windows only) |
| `prisma`, `@prisma/client`, with the new `@prisma/adapter-pg` | 6.19.3 | 7.10.1 | Specifiers. The client comes from the `prisma-client` generator into `apps/web/src/generated/prisma`, the URL from `apps/web/prisma.config.ts`, and the connection from the node-postgres adapter. Clears `deepmerge-ts` (GHSA-ggr8-5vv4-36mx). Prisma 7 pins `effect` 3.20.0 (GHSA-7589-6fvf-x4pw), so the `effect` override stays |
| `dotenv` (Goldsky) | 17.4.2 | 18.0.10 | Specifier. Goldsky uses only `parse`, which is unchanged |
| `undici` (web, server-side fetches) | 6.29.2 | 8.14.1 | Specifier. Needs Node 22.19 or later. `safe-remote-fetch.ts` keeps its address-pinned `Agent` and manual redirects unchanged |
| `vitest` (web, docs, and walkthrough tests), `vite-node` (web) | 4.1.12, 3.2.4 | 5.1.2, 6.0.0 | Specifiers. Vitest 5 runs on Vite 8, which compiles with oxc and follows Next's `jsx: preserve`, so `apps/web/vitest.config.ts` sets the automatic JSX runtime |
| `iron-session` (web sign-in cookie) | 8.0.4 | 9.1.1 | Specifier. v9 opens v8 cookies and v8 opens v9 cookies, so a deploy or a rollback signs no one out. The session holds only strings and numbers, and nothing writes to it after `destroy()` |
| `eslint` (web, docs) | 9.39.5 | 10.16.0 | Specifiers. `eslint-plugin-react`, `eslint-plugin-import`, and `eslint-plugin-jsx-a11y` (through `eslint-config-next`) still declare ESLint 9 as their peer, so pnpm warns, but their rules run and report as before |
| `@pandacss/dev`, `@pandacss/preset-panda`, and the new `@pandacss/preset-base` (web, docs, design tokens) | 1.12.3 | 2.6.0 | Exact specifiers. Panda 2 adds no preset on its own, so both configs list `preset-base` first. It also orders one recipe variant's rules against another's differently, so the button's `link` and `iconOnly` overrides of `size` are compound variants, and the `sm` breakpoint is `30rem` (480px) because Panda 2 asks for one unit. Computed styles on `/design`, `/`, and `/create`, in both themes at 390 and 1280 pixels, match Panda 1 |
| `next`, `@next/mdx`, `eslint-config-next` (web, docs, design tokens) | 15.5.29, 15.5.29, 16.5.0 | 16.5.1 | Specifiers. Next 16 builds with Turbopack: the docs app's `styled-system` alias moves from a `webpack()` hook to `turbopack.resolveAlias`. `src/middleware.ts` is `src/proxy.ts`, exporting `proxy`, as Next 16 renamed the convention. `Metadata.metadataBase` is typed `string \| URL`, which two tests now read with `String()`. Next 16 sets the tsconfig's `jsx` to `react-jsx`, so the web Vitest config no longer overrides the JSX runtime |
| `typescript` (every package) | 5.9.3 | 6.0.3 | Specifiers. TypeScript 6 deprecates `baseUrl`, so the web and docs tsconfigs drop it and web lists `styled-system/*` in `paths`, as docs already did. The bindings packages set `rootDir`, which TypeScript 6 needs to emit, and `scripts/generate-bindings.mjs` now writes it, TypeScript 6, and `@stellar/stellar-sdk` `^17.5.0` (it still wrote `^17.4.0`). TypeScript 7 waits for `typescript-eslint` |
| Node (`.nvmrc`, CI), `@types/node` (web, docs, walkthrough) | 24, 24.19.4 | 26, 26.6.11 | `.nvmrc` and specifiers. The Vercel projects already build on Node 26.x, so CI and local development now match them |
| `postcss`, `browserslist`, `postcss-selector-parser` overrides | | Removed | Next 16 pins `postcss` 8.5.23 and Panda CSS 2 no longer depends on these, so the tree resolves to `postcss` 8.5.23 and 8.5.34 and `browserslist` 4.29.6 without them, and `postcss-selector-parser` is gone. No installed version changes, and `pnpm audit` is unchanged |
| pnpm (`packageManager`) | 10.34.9 | 12.26.0 | `package.json`, skipping 11. The lockfile stays format 9.0, with a first section that pins pnpm itself by checksum; pnpm 10 and 11 still read it, which matters for Vercel. pnpm waits a day before installing a new version (see How updates arrive), and fails an install whose packages want install scripts it hasn't been told about, so `allowBuilds` in `pnpm-workspace.yaml` names the nine and allows none, as pnpm 10 ran none |
| `@playwright/test`, `playwright-core`, `prettier`, `@noble/hashes`, `eslint-config-next`, `lefthook`, `lucide-react`, `swr`, and other direct dependencies | | Latest within their major version | Specifiers, with `pnpm update -r` |

No `Cargo.lock` change: `cargo update` would move 70 crates in the contracts' dependency graph and
so change every contract hash. Those wait for the next contract release.

Held back, each needing its own change (checked on 8 December 2026):

- **TypeScript 7.** `typescript-eslint` and `eslint-config-next` accept TypeScript below 6.1, and
  TypeScript 7 has no JavaScript API for their type-aware rules. Take it when they support it.
- **Prisma 8.** Only release candidates so far; take 8.0.0 when it ships.
- **`soroban-sdk` 30, stellar-cli 30, and Rust 1.100.** Stellar lists `soroban-sdk` 30.0.0 and
  stellar-cli 30.0.1 for Protocol 30, which runs on testnet (3 November 2026) and mainnet
  (23 November 2026). Contracts built with `soroban-sdk` 28 still upload and run on Protocol 30; only
  an SDK newer than the network's protocol is refused. Version 30 adds Protocol 30's muxed contract
  addresses and ML-DSA signature checks, which the contracts don't use, smaller specs, and fixes to
  `contractimport!` events and to test auth after a panic. It is blocked on OpenZeppelin: `v0.8.0`
  and `v0.9.0-rc.1` both depend on `soroban-sdk` 28, and one contract can't mix the two
  ([OpenZeppelin pin](OPENZEPPELIN_PIN.md)). It also needs stellar-cli 30 to build, so the
  [reproducible build](REPRODUCIBLE_BUILDS.md) image changes, and it renames all but one of any types
  that share a name in a contract's spec (`DataKey2`), which can change the generated bindings: diff
  the specs when upgrading. Stellar asks for Rust 1.84 or newer and both SDKs for 1.91, so the pinned
  1.95.0 is supported; a newer compiler adds nothing the contracts need and changes every hash. Take
  all of these, with `cargo update`, in one contract release once OpenZeppelin moves to version 30.
- **The Goldsky `stellar_testnet.events` dataset 3.0.0.** The Goldsky CLI offers 3.0.0, but Goldsky's
  documentation lists only 1.2.0 for the Stellar datasets, with no notes for 3.0.0. Its schema is
  1.2.0's without `transaction_index`, which both pipelines in `packages/goldsky/pipelines` use to
  order events in a ledger. Stay on 1.2.0 unless Goldsky documents 3.0.0 or retires 1.2.0, and find
  another ordering before moving.

## Updated on 4 December 2026 (contracts 0.7.0)

Held back until a contract release, because each changes every contract hash
([reproducible builds](REPRODUCIBLE_BUILDS.md)):

| Package | From | To | How |
| --- | --- | --- | --- |
| `soroban-sdk` (and `soroban-env-*`, `soroban-spec*`, `stellar-xdr`) | 27.0.6 | 28.0.0 | `Cargo.toml`, with the OpenZeppelin move ([OpenZeppelin pin](OPENZEPPELIN_PIN.md)) |
| OpenZeppelin `stellar-contracts` crates | `fbfde38` (0.7.1) | `v0.8.0` | `Cargo.toml` |
| `serde_with` | 3.20.0 | 3.25.0 | `cargo update -p serde_with`. Fixes GHSA-7gcf-g7xr-8hxj |
| `serde_json` | 1.0.150 | 1.0.154 | `cargo update -p serde_json`, from Dependabot's grouped Cargo update (#186) |

## Updated on 5 December 2026

One pull request in place of Dependabot's #189, #194, and #209:

| Package | From | To | How |
| --- | --- | --- | --- |
| The npm minor and patch group: `lefthook`, `@ark-ui/react`, `lucide-react`, `react`, `react-dom`, `@types/react`, `@axe-core/playwright`, `pagefind`, `playwright-core`, `@playwright/test`, `prettier`, `@creit.tech/stellar-wallets-kit`, `sharp`, `zustand`, `@typescript-eslint/*`, `eslint-config-next`, `eslint-config-prettier`, and `eslint-plugin-prettier` | | Latest within their ranges | Specifiers (#189) |
| `eslint-plugin-simple-import-sort` (web) | 12.1.1 | 14.0.0 | Specifier (#194) |
| `proptest` (contract tests only) | 1.6.0 | 1.12.0 | `Cargo.lock` (#209). Its generator changed, so `audit_properties.rs` uses a new default seed (1) that meets every coverage floor; the floors are unchanged. No contract hash changes |

Held back: ESLint 10 (#191) and Panda CSS 2 (#193), which fail the type checks and need their own
change, and `@next/mdx` 16 (#190), which moves with Next's major version.

## Updated on 25 November 2026

| Package | From | To | How |
| --- | --- | --- | --- |
| `next` (web, docs, design tokens) | 15.5.25 | 15.5.29 | Specifiers raised to `^15.5.29` |
| `prisma`, `@prisma/client` | 6.19.0 | 6.19.3 | Specifiers |
| `effect` (through `@prisma/config`) | 3.18.4 | 3.22.5 | Override |
| `sharp` | 0.35.4 | 0.35.5 | Specifier |
| `undici` | 6.28.1 | 6.29.1 | Specifier |
| `vitest`, `@vitest/mocker` (web, docs, and walkthrough tests) | 3.2.7 | 4.1.12 | Specifiers raised to `^4.1.12`. Fixes GHSA-82fw-gwwq-j7x9 and GHSA-qxg6-89mg-rqv8; Vitest 4 no longer uses `tinypool` (GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr) |
| `postcss` (through Next and Panda CSS) | 8.4.31, 8.5.14 | 8.5.33 | Override |
| `browserslist`, `postcss-selector-parser` (through Panda CSS) | 4.28.1, 7.1.1 | 4.29.6, 7.2.1 | Override |
| `smol-toml`, `source-map-js`, `follow-redirects`, `vite`, `zod` 4, and the Panda CSS MCP server's `@modelcontextprotocol/sdk`, `hono`, `@hono/node-server`, `body-parser`, `qs`, `ip-address`, and `fast-uri` | | Latest within their ranges | `pnpm update` |

## Open advisories

None of these has a fix within the version range its parent allows. Where the fix is a new major
version, the parent package has to adopt it, or the update needs its own change and testing.

### npm

| Package | Advisory | Fixed in | Comes from | Where it runs |
| --- | --- | --- | --- | --- |
| `elliptic` 6.6.1 | GHSA-848j-6mx2-7j84 | No fixed version | Stellar Wallets Kit → `@hot-wallet/sdk` → `@near-js/crypto` → `secp256k1` | Browser, NEAR key handling inside a wallet library. Tribe Builder signs with Stellar ed25519 keys, which do not use it |
| `uuid` 8.3.2 | GHSA-w5hq-g745-h8pq | 11.1.1 | Wallets Kit → `@solana/web3.js` → `jayson` | Browser. The advisory affects the `buf` argument of v3, v5, and v6; `jayson` calls `v4` only |
| `stream-json` 1.9.1 | GHSA-528h-pc64-c93x, GHSA-hqr4-qq8f-hg3x, GHSA-mjw6-4jj6-33hc | 3.5.0, 3.6.0 | Wallets Kit → `@solana/web3.js` → `jayson` | `jayson`'s JSON stream parser. Reachability not assessed further |
| `zod` 3.22.4 | GHSA-mrhx-c7xc-m3w5 | 4.6.6 | Wallets Kit → `@reown/appkit` packages | Browser, inside the WalletConnect and Coinbase wallet libraries |
| `es-toolkit` 1.39.3, 1.44.0 | GHSA-mc5p-3gj7-h877 | 1.53.1 | Wallets Kit → `@walletconnect/core` and `@walletconnect/universal-provider`, which pin it | Browser, inside the WalletConnect library. Their built files don't import it by name |
| `semver` 7.7.1 | GHSA-rfgr-cjwv-66j6 | 7.8.6 | Wallets Kit → `@stellar/freighter-api`, which pins it | Browser, inside the Varial (formerly Freighter) wallet library |


### Rust

| Crate | Advisory | Fixed in | Comes from | In the contract WASM |
| --- | --- | --- | --- | --- |
| `heapless` 0.8.0 | RUSTSEC-2026-0574 to RUSTSEC-2026-0582 | 0.9.4 | `soroban-sdk` → `stellar-strkey` | Yes. `stellar-strkey` uses `heapless::String` and `heapless::Vec`; eight of the nine advisories name other types (`FindMutView`, `Spsc`, `IndexMap`, `SortedLinkedList`, `Deque`, and the Treiber stack). RUSTSEC-2026-0577 (a panicking `Drop` implementation) is not assessed here. The fix needs a `stellar-strkey` release that soroban-sdk adopts |
| `curve25519-dalek` 4.1.3 | RUSTSEC-2026-0620 | 5.1.0 | `soroban-env-host` → `ed25519-dalek` | No: the native test host only. The bug is in the AVX-512 backend, which a WASM build cannot use |
| `crypto-bigint` 0.5.5 | RUSTSEC-2026-0387 | 0.7.6 | `soroban-env-host` → `elliptic-curve` | No: the native test host only |
| `paste` 1.0.15 | RUSTSEC-2024-0436 (unmaintained) | None | Procedural macro used by `wasmi` and `ark-ff` in the test host | No |
| `chrono` 0.4.44 | RUSTSEC-2026-0543 (unmaintained) | None | Listed in `Cargo.lock`; `cargo tree` finds no workspace crate that builds it | No |
