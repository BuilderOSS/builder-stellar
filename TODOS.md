# TODOS

## Membership

### Vote delay for pool purchases

**What:** Tokens bought from a Marketplace quick-buy pool start voting only T days after purchase, so a buyer who drains a pool can't swing a proposal right away.

**Why:** Per-buyer caps can be dodged with extra wallets; the pool-wide sales rate only slows a funded buyer. A vote delay is the one defence that holds against a buyer splitting purchases across wallets. Deferred in the membership-models design (Open Question 1; owner chose caps, sales rate, and size warning, D4, 2026-10-13).

**Pros:** Closes the remaining takeover path for open sales; pools can then be larger.

**Context:**
- Trigger: a testnet pool drained by one wallet cluster, or a planned mainnet pool larger than 10% of voting supply. Start from `docs/designs/membership-models.md` §4.
- Today `buy_from_pool` (`contracts/marketplace/src/contract.rs`) transfers the token to the buyer in the same call, and the Token's `move_token` moves its voting unit at once, so it counts at the next proposal snapshot. Either contract has to change.
- **Option 1, delay in the Token:** tokens from the Marketplace arrive without their voting unit, and an `activate(token_id)` call after T moves it (checkpoints change only when a transaction runs). Touches checkpoints, delegation (transfer or re-delegation during the delay) and the balance = voting units invariant, in the contract every tribe's vote depends on. Effort L.
- **Option 2, the Marketplace holds the token for T days (preferred starting point):** `buy_from_pool` takes payment and records a pending claim (token, buyer, claimable after T) instead of transferring; a new `claim(token_id)` transfers it after T, and only then does the voting unit move. The Marketplace is already a `non_voting` module, so the Token, checkpoints and delegation are unchanged. Costs:
  - the buyer can't see or transfer the token for T days, and someone must call `claim` (a "Claim your token" button, or anyone on the buyer's behalf);
  - `close_pool` and `sweep_pool` must leave pending claims alone;
  - per-buyer caps and the sales rate count at purchase, not claim;
  - the web needs a pending-tokens view and the indexer a claim event;
  - live tribes upgrade the Marketplace by proposal.

  Effort M.
- Either way, holder views must explain "votes from <date>" (Option 1) or "yours from <date>" (Option 2).

**Effort:** M (Option 2) or L (Option 1)
**Priority:** P3
**Depends on:** quick-buy pools (docs/designs/membership-models.md §4), shipped on testnet in 0.4.0

### Clean-up steps for listings and stray tokens when removing a market or auction

**What:** In Manage → Membership → Remove, offer two more clean-up steps for the same proposal: "Return a listing" (`marketplace.return_listing(token_id)`, one per open listing, after "Pause the market") and "Recover a token sent to the module" (`marketplace.recover_token` or `auction.recover_token`, to the Treasury). Add both to the proposal-action catalogue.

**Why:** The Token now refuses to unregister a non-voting module that holds any token (`ModuleHoldsTokens`, 7222). The Remove sheet adds close-and-sweep for pools (enough sweeps for each pool's largest possible stock) and pause-and-cancel for a running auction, and its chain check passes when those steps empty the module. A market with open listings, or a module someone sent a token to directly, can only be emptied with these two calls, which the app doesn't offer, so for those the sheet shows the 7222 message and can't add the removal.

**Context:**
- `apps/web/src/lib/modules/plans.ts` (`buildDetachPlan`), `readiness.ts` (`planEmptiesModule` decides whether the chosen steps empty the module), `use-module-reads.ts` (`checkDetach` skips simulating the removal alone when they do).
- The listings to return come from the market index; stray tokens are tokens the module holds that no listing, pool page, or running auction records.
- Both calls need the module paused first; `recover_token` on the market also needs every pool swept (`PoolOpen`).
- The Token refuses a token sent to a module by anyone but the module (`ModuleCustodyClosed`, 7224), so a stray token is one sent before that rule. A listing made after drafting still makes the proposal fail (`return_listing` skips one cancelled meanwhile); the sheet can only check what the module holds now, so it could suggest pausing the market in an earlier proposal.

**Effort:** M
**Priority:** P2
**Depends on:** nothing. Contracts 0.6.0 added `return_listing` and `recover_token`; tribes.build has them since release 2 (4 December 2026), for tribes that upgrade the module

### Opening a pool on a market older than private sales

**What:** The web encodes `open_pool` with the pool's gate, so a tribe whose Marketplace still runs a release without sale gates can't open a pool from the app until it upgrades the market.

**Why:** Proposal arguments are encoded against the current bindings' spec (`encodeSupportedCall`). Pre-mainnet every testnet tribe is upgraded or redeployed, so this was left out of the private-sales change (docs/designs/private-sales.md, implementation notes).

**Context:** buying and bidding on older modules already work (the web builds those calls from the contract's on-chain spec). The fix is the same for `open_pool`, or an "upgrade the market first" notice in the pool form, read from `pool_gate` being missing.

**Effort:** S
**Priority:** P3
**Depends on:** private sales

## Token

### Verify `data:` token URIs in Stellar wallets

**What:** On the redeployed testnet, check that Freighter and the wallets/marketplaces that matter render the on-chain `data:application/json;base64` `token_uri`. First check that each shows NFTs from a custom contract at all; if it doesn't, no URI format helps. If one that matters needs an HTTPS `token_uri`, build the optional HTTPS mode below.

**Why:** SEP-50 says `token_uri` "returns an url"; no public evidence either way was found (two searches, 2026-10-12). Settles `docs/STORAGE_DIET.md` open question 1 (§ 12) before mainnet.

**Context:**
- Needs a minted token on the redeployed testnet.
- There is no fallback today. `renderer_base` fills only the JSON's `image` field; Metadata's `token_uri` (`contracts/metadata/src/contract.rs`) always returns the `data:` document, so changing `renderer_base` changes where the picture loads from, not the URI format.
- HTTPS mode, if needed:
  - **Metadata:** an optional `uri_base` in the settings, with an admin-only setter so each tribe opts in by proposal. When set, `token_uri` returns `<uri_base>/<token>/<id>`; when unset, the `data:` document as now. Adding the field likely needs a `STORAGE_VERSION` bump and migration.
  - **Token:** unchanged; its `token_uri` forwards to Metadata.
  - **Web:** a route (e.g. `/api/token/[contract]/[id]`) that simulates the on-chain `token_uri` and returns the decoded JSON, so HTTPS can't drift from the chain. Short cache: names can change after an artwork reset.
  - **Rollout:** testnet redeploys; live tribes pass one proposal that upgrades Metadata and sets `uri_base`.

**Effort:** S to verify; S–M for HTTPS mode
**Priority:** P2
**Depends on:** a minted token on testnet and a wallet to check with

## Indexer

### Index proposal call arguments with their types

**What:** Carry every proposal call argument from the chain to the API in its typed form (the `ScVal`, not just its value), so the proposal page re-encodes any call exactly and checks the proposal ID without knowing the callee's signature. Then remove the web-side type recovery.

**Why:** The decoder (`packages/goldsky/src/decoded-events.script.js` `native`) drops each value's type: an `i128` and a `u32` both read as numbers or digit strings, `Vec<Val>` contents lose their types, bytes and strings look alike. The page can only rebuild a call when it already knows the callee's signature: the DAO's own contracts (bindings specs) and a treasury asset's `transfer` (`authorizedCallTypes` in `apps/web/src/lib/proposal-supported-calls.ts`, added for treasury purchases). A valid proposal that calls an external contract, or authorizes a call to one, can't be verified, so the page disables vote, queue and execute for it.

**Context:**
- The typed form already reaches the database: `chain.raw_events.data` holds Goldsky's XDR-JSON for each `proposal_created` event, including `args`. A view or column can expose it per proposal (for example `args_typed` on `governance.proposals` and `app.proposal_detail`) without changing the decoder, so no replay would be needed. Storing typed args in the decoder instead needs a full replay (Redeploy checklist in `packages/goldsky/README.md`).
- XDR-JSON strings are escape-bytes encoded; unescape them as the decoder does.
- On the web side:
  - the API route `app/api/dao/[daoId]/proposals/[proposalId]` serves the typed args;
  - the proposal page (`encodingError`, `verifiedCallPayload`) builds `ScVal`s from them directly;
  - drop `typeAuthNodes`, `authorizedCallTypes`, the untagging in `normalizeProposalCallArgs`, and the "Unsupported external call" refusal for re-encoding.
- What the composer may submit stays a separate allowlist.
- Converting XDR-JSON to `ScVal` in JS needs either `@stellar/stellar-xdr-json` (WASM) or a small converter for the `ScVal` cases contracts emit.
- Test with a proposal whose calls cover `Vec<Val>`, an external contract, `u64`/`i128`/`u32`, bytes and an option. Assert that the page's recomputed ID matches the chain.

**Effort:** M
**Priority:** P2
**Depends on:** the indexer's string fix (#66) and the treasury-purchase re-encode (#67), which this replaces

## Legal

### MIDAO and DAObox review of the legal entity export

**What:** Get MIDAO, and DAObox, to confirm the export bundle (`docs/LEGAL_EXPORT.md`) is useful for their intake, then fold their answers into the next schema version. Schema v3 (2026-12-04) follows both providers' published forms: MIDAO's Certificate of Formation, operating agreement template, BOIR and Form 1, and DAObox's formation checklist. Neither publishes an API or import format. The open questions for each are in `docs/LEGAL_EXPORT.md`.

**Why:** The SCF Tranche 2 sign-off reads "DAO registrar exports a bundle that is confirmed by MIDAO as useful for their intake process".

**Effort:** S (code), external (review)
**Priority:** P1
**Depends on:** our MIDAO contact sharing a sample bundle; a first contact with DAObox

## Governance

### NQG: proposals to the adapter, and the keeper's cron

**What:** what's left for NQG tribes after release 2:
- Prepare proposals to the adapter, starting with copying the current round again (`open_epoch(true)`) from the note on membership proposals, then switching the NQG contract, changing the wait, and dropping or restoring a round. After launch these need the Treasury, and the composer has no vote-source actions yet.
- Show the NQG contract's admin before signing. SCF's contract has no admin view; show it if NQG adds one.
- Install the scheduled keeper's cron for tribes.build and dev.tribes.build (`docs/MONITORING.md`). It pays with `testnet-renewer`, which doesn't exist yet (Operations). Until then, run `nqg-keeper.mjs sync` by hand for each new round.

**Why:** this is the rest of the Tranche 2 NQG deliverable.

**Effort:** M
**Priority:** P1 (SCF Tranche 2)
**Depends on:** nothing. SDF's own scores still need a maintained SDF NQG contract (nqg-compatibility.md §8, Q1).

## Savings Circle

### Automatic dues collection (`collect`)

**What:** `circle.collect(member)`, callable by anyone, pulls a member's dues for the current cycle from a SEP-41 allowance the member granted the Circle; the web offers "Approve six months" with the allowance's expiry date shown and a reminder before it lapses.

**Why:** Members who forget to pay miss stamps. Deferred from v1 in the CEO review (RD-1, 2026-10-13) because allowances expire silently (`expiration_ledger`) and overwrite on re-approve, which needs UI, reminders and tests.

**Context:** `docs/designs/savings-circle.md` (Premise 5, entry points, CEO Review RD-1). Allowance semantics: SEP-41 `approve` overwrites; an expired allowance reads as 0.

**Effort:** M
**Priority:** P2
**Depends on:** Circle v1 (`pay_dues`) on testnet

### Guarantor pledges

**What:** `pledge(guarantor, borrower, stamps)` / `withdraw_pledge`, per-member `pledges_in` / `locks_out` lists (at most 8, tagged with their period), locked stamps added to the borrower's cap, and guarantor forfeit when the borrower defaults.

**Why:** Lets a new member with few stamps borrow more with a neighbour's backing, the social collateral real circles use. Deferred from v1 in the CEO review (RD-2, 2026-10-13): the most intricate rules in the design (two lock lists, expiry, guarantor forfeit).

**Context:** `docs/designs/savings-circle.md`, decision RD-2 (guarantor pledges, deferred from v1). v1 cap is `k x own open-period stamps x dues - outstanding`.

**Effort:** M
**Priority:** P2
**Depends on:** Circle v1 on testnet with the forfeit path tested

## White-label sites

### Recreate the showcase tribes after a testnet reset

**What:** A script that recreates the three showcase tribes (Builder Market, Builder Auctions, and Builder Claims) from `presets/*/dao.json` after a testnet reset, and rewrites `daoId` in `sites/market`, `sites/auctions`, and `sites/club` to the new Token addresses.

**Why:** A testnet reset removes every contract, so the showcase sites (`*.showcase.tribes.build`) would point at Token addresses that no longer exist, and the W18 to W20 walkthroughs would fail. Today recreating them is three manual `pnpm deploy:dao` runs (create, checklist, launch) and three hand edits.

**Context:**
- `scripts/deploy-dao.mjs` creates and launches a tribe from a config and writes `deploys/<network>-dao-<n>.json`; the script reads the new Token address from that file.
- The configs need a fresh `nonce` and the builder testnet Manager (`deploys/builder-testnet-manager.json`), which itself may need redeploying first (`docs/MANAGER_DEPLOYMENT.md`).
- After rewriting the sites, run `pnpm --dir apps/web codegen` and the sites walkthroughs (`docs/qa/WALKTHROUGHS.md`).

**Effort:** S
**Priority:** P3
**Depends on:** the showcase sites (presets PR)

### NQG showcase site

**What:** A fourth showcase site, `nqg.showcase.tribes.build`, for a tribe that votes with NQG scores, made from the `presets/nqg/` preset (done: `dao.json` with `governance.nqg`, a site template, an indigo theme, and a logo), and a walkthrough, W21, like W18 to W20. The steps are phase 7 of `docs/plans/release-main-2.md`.

**Why:** The user chose the three built showcase sites plus NQG (2026-12-04), each themed differently from Tribe Builder and from each other, and each covered by the walkthroughs. The site must name a real tribe on the production Manager, which can create NQG tribes since release 2 (`docs/plans/release-main-2.md`).

**Context:**
- The NQG contract that supplies scores comes from `scripts/nqg-demo.mjs` (SCF's governance contract, seeded with SCF's example scores). It is one testnet contract, usable by tribes on either Manager.
- The tribe needs locked transfers (`VoteSourceNeedsLockedToken`), founders minted before the first score copy, an activation delay of at least voting delay + voting period + queue delay + 1 day, and its scores brought in before it can launch (the keeper script or the launch checklist; see the [vote sources guide](apps/docs/content/concepts/vote-sources.mdx)).
- Site: public, sections Proposals, Join (claims), Treasury, and Members; an indigo theme that opens in dark (market is light, auctions dark, club system). `theme.test.ts` requires every showcase site to differ from Warm Ink and from each other, and to have its own logo.
- No showcase tribe on the dev Manager: it waits for production (the user, 2026-12-04). The NQG tribe of phase 6 of the 0.6.1 dev plan, with the same NQG source, rehearses creating, scoring, and launching; scoring new founders in a new round isn't rehearsed.
- Then add the public host to the Vercel project and WalletConnect, as for the other showcase sites.

**Effort:** M
**Priority:** P2
**Depends on:** release 2 live on tribes.build: the factory reopens once the new web app is deployed (phase 6)

### Custom-domain origins: images on other hosts, and the WalletConnect allowlist

**What:** Two steps remain for sites on a customer's own domain. (1) Decide how tribe and token images on other `https:` hosts are handled. (2) When the first custom domain is added, add its origin to the WalletConnect (Reown) project's allowed domains in the WalletConnect dashboard (an ops step).

**Why:** The build-time part is done (see Completed, 2026-12-04): codegen derives the page policy's extra origins and the image optimiser's hosts from `sites/*/site.json`, and `pnpm sites:walletconnect-origins` lists the origins WalletConnect must allow. The allowlist itself lives in WalletConnect's dashboard, so a person has to add each origin, or mobile wallets flag the site as unverified.

**Context:**
- How to add a custom domain: `docs/WHITE_LABEL_SITES.md`, "Custom domains and origins".
- Decision needed: tribe and token images on other `https:` hosts. Today the page CSP blocks an image on a host it does not list, so it does not show (`docs/SECURITY_MODEL.md`, the page policy). Options: keep blocking; allow `img-src https:` for tribe and token images only; or ask tribes to use IPFS. A site can already list its own image hosts in `imageOrigins`; the question is images on hosts no site lists.

**Effort:** S
**Priority:** P2
**Depends on:** the first site on a customer's own domain (for the WalletConnect step)

### Rebuild invitation links for an open list

**What:** On Manage → Claim lists, a **Download invitation links** for each open or proposed list, built from its published tree (`treeUri`), not only right after the list is built.

**Why:** Personal invitation links (`/claims?proof=…`, `apps/web/src/lib/minter/invite.ts`) are offered once, from the tree in the browser's memory. A reload, or leaving the page before downloading, loses them; for a list in a proposal, the links are needed only after the vote. The list link (`/claims?list=…`) keeps working, so invitees can still claim while the published list loads.

**Context:** The server already fetches and checks the tree (`lib/minter/claim-list.ts`); a route or client fetch can return every entry's proof for the manager. `inviteLinksCsv` builds the file.

**Effort:** S
**Priority:** P3
**Depends on:** invitation links (presets PR)

### Members-only check when the indexer is behind or the tribe votes through an adapter

**What:** Decide what a members-only site shows when the membership lookup fails, when a member has just claimed and the indexer hasn't caught up, and for tribes whose votes come from another source.

**Why:** `siteAccess()` (`apps/web/src/lib/site-config/access.ts`) uses `useDaoMembership().isMember`, which reads the indexed token count and voting power. A lookup error or lag shows a member the landing page ("The connected wallet doesn't hold a membership") until it refreshes, and a tribe with a custom vote source counts token holders only. It is a landing page, not data protection, so nothing leaks; the cost is a confusing page for a real member.

**Context:** Options: show a retry on a lookup error, refresh the member query after a claim confirms, or read the token balance on chain for the check.

**Effort:** S
**Priority:** P3
**Depends on:** members-only sites (presets PR)

## App server

### A shared store for upload budget, rate limits, replay, and session revocation

**What:** Keep the upload limits, a deployment-wide upload budget, the API and sign-in rate limits, the challenge replay set, and a session revocation list in one store that every server instance shares.

**Why:** Today each server instance keeps this state in its own memory, so a limit of N per window is N per instance, a consumed challenge is unknown to other instances until it expires, there is no deployment-wide upload budget, and a single session cannot be revoked ([THREAT_MODEL §2](docs/audit/THREAT_MODEL.md#2-the-cost-of-uploads), [§5](docs/audit/THREAT_MODEL.md#5-replay-and-rate-limit-state-per-instance), and §1 "Lifetime").

**Context:**
- Trigger: mainnet, or abuse spread across several instances.
- The stores to move are listed in THREAT_MODEL §5 (`lib/auth/server.ts`, `lib/auth/rate-limit.ts`, `lib/api-rate-limit.ts`, `lib/upload-access.ts`).

**Effort:** M
**Priority:** P2
**Depends on:** the trigger above

## Operations

- Separate the dev and production Manager admins ([KEY_CUSTODY](docs/KEY_CUSTODY.md#separate-dev-and-production-admins)).
- Make the production Manager admin a multisig ([KEY_CUSTODY](docs/KEY_CUSTODY.md#a-multisig-admin)).
- Create and fund a renewal payer key (`<network>-renewer`) for each network ([KEY_CUSTODY](docs/KEY_CUSTODY.md#renewal-payer)). The NQG keeper's cron pays with it too.
- Give dev its own Pinata key and gateway ([DEV_DEPLOYMENT](docs/DEV_DEPLOYMENT.md#pinata-keys)).
- Check the Preview environment variables of the Vercel projects (`builder-stellar-web`, `builder-stellar-dev`) against the preview-secrets rule ([KEY_CUSTODY](docs/KEY_CUSTODY.md#rules-for-every-secret)).

## Build and dependencies

### Move to OpenZeppelin `v0.8.0` with soroban-sdk 28

**What:** Replace the `fbfde38` pin of OpenZeppelin `stellar-contracts` with the `v0.8.0` release, together with the soroban-sdk 28 upgrade it requires.

**Why:** `fbfde38` is an untagged commit. `v0.8.0` contains it and is a tagged, audited release (`docs/OPENZEPPELIN_PIN.md`).

**Context:**
- `v0.8.0` renames `Base::sequential_mint` (the Token's mint call) and renumbers the Governor error codes from 5000–5023 to 4200–4223; the Governor tests, the governor bindings, and the error ranges in `contracts/common/src/error.rs` follow.
- Every contract hash changes, so it ships as a contract release with new `releases/hashes.json` (`docs/REPRODUCIBLE_BUILDS.md`). The same release can take the Rust dependency updates held back for that reason (`docs/DEPENDENCIES.md`).

**Effort:** M
**Priority:** P2
**Depends on:** the external audit, unless the audit is rescoped to `v0.8.0`

## Completed

### Custom-domain origins from the site registry, at build (2026-12-04)

Codegen (`scripts/generate-site-registry.mjs`) derives the origins sites add from `sites/*/site.json` and writes them to `apps/web/src/config/site-origins.generated.mjs`: each custom domain's own origin (from its host; hosts on `tribes.build` add nothing), and the new optional `connectOrigins` and `imageOrigins` fields, checked as plain https origins with at most one leading `*.`. The page policy adds them to `connect-src` and `img-src` (`lib/content-security-policy.ts`), and `next.config.mjs` adds them to `images.remotePatterns`. `pnpm sites:walletconnect-origins` prints the origins to add to the WalletConnect project's allowlist. Every site today is on `*.showcase.tribes.build`, so the lists are empty and the policy is unchanged. How to add a custom domain is in `docs/WHITE_LABEL_SITES.md`; the image-host decision and the WalletConnect dashboard step stay open.

### NQG tribes stay current without a hand-run keeper (2026-12-04)

The DAO renewal sweep (`lib/chain-reads/renewal.ts`, so Manage → Storage renewal and `renew-dao.mjs`) renews members' NQG power as a **Voting power** class: each Token owner's `Power` entry in the active epoch, and in the previous one while a live proposal snapshotted before the latest activation still reads it. It already renewed the adapter's instance, two latest checkpoints, and their epochs, so `extend` is now only for tribes nobody renews. `nqg-keeper.mjs all` is the scheduled run for new rounds: it lists tribes from the app's public index (or takes `--adapter`), reads each one's vote source from chain, skips tribes in setup, and runs `sync` without waiting, so an epoch is staged and pruned on one run and activated on the first run after its delay. Failures are per tribe and make the run exit 1. The cron lines are in `docs/MONITORING.md`; costs are in `docs/TTL_ECONOMICS.md`.

### NQG on tribes.build, and which round counts (2026-12-04)

Release 2 registered `NqgVotes` 0.6.1 on the production Manager, so new tribes on tribes.build can vote with NQG scores (`docs/plans/release-main-2.md`). The app says which NQG round counts, how long ago it was copied in, and when a copy in progress can count, on the tribe page, member profiles, the launch checklist, and Voting rules. Membership proposals in NQG tribes carry a note to bring the scores in again, and the 7900 error block has plain messages.

### Bringing in new NQG rounds after launch (2026-12-03)

Manage → Voting rules' "How votes are counted" card has **Bring in new scores** for NQG tribes, the same sync as the launch checklist. It reads whether NQG has a newer round (`open_epoch` simulates to RoundNotNewer when not) and disables the button with "Up to date" when it hasn't. The member pre-check is skipped above 200 tokens, where it would read every owner.

### Bringing in NQG scores from the app (2026-12-03)

The launch checklist's "Bring in voting power" step has a **Bring in scores** action for NQG tribes. It runs the keeper's sync (`open_epoch`, `stage` in batches, `activate`) from the connected wallet, stops at the activation delay with the time it can finish, and resumes from the adapter's state. Before opening an epoch it checks that some member has a positive NQG score, since an epoch with none could never activate.

### NQG in the create flow (2026-12-03)

The Voting step offers Neural Quorum Governance when the Manager has a current `NqgVotes` implementation and memberships are locked. The founder names the NQG contract, sees its round and how many accounts it scored, and sets the wait before new scores count; `create_dao` gets `VoteSource::Nqg` with 9 decimals. The launch checklist adds a "Bring in voting power" step while the vote source reports none, and Manage → Voting rules shows the NQG contract and wait.

### The Manager deploys NQG adapters (2026-12-03)

`GovernanceConfig.vote_source` is now an enum: `Token`, `Approved(address)`, or `Nqg { source, decimals, activation_delay }`. For `Nqg`, `create_dao` deploys the tribe's adapter from the current `NqgVotes` implementation (`set_current_nqg_votes`), wired to the new Token and Treasury, and launch accepts it by its code, so no per-tribe approval is needed (governance-adapter.md §4a). `scripts/nqg-demo.mjs` runs this path on testnet.

### NQG vote adapter contract (2026-12-02)

`contracts/nqg-votes` implements the vote source over an NQG governance contract, as in nqg-compatibility.md §4. It copies each NQG round into a ledger-keyed epoch (`open_epoch`, `stage`, `activate`), clamps and scales scores, keeps only holders of the tribe's locked Token, and re-checks NQG's round and hash at every step. The Manager requires a source that gates by membership to name the tribe's own Token with locked transfers, at create and at launch (7149, 7150). Unit, Manager, and e2e tests cover it; the differences from the design are in nqg-compatibility.md §10.

### Vitest 4 in the web, docs, and walkthrough packages (2026-11-25)

`apps/web`, `apps/docs`, and `apps/e2e` run Vitest 4.1.12, which clears the Vitest 3, `@vitest/mocker`, and `tinypool` advisories (`docs/DEPENDENCIES.md`). The web config gained a `styled-system` alias, as the docs config already had, and the `/api/health` test clears its mocks' calls itself, since `vi.restoreAllMocks()` no longer does.

### Governance adapter: vote source interface and configuration (2026-11-18)

The Governor reads all voting power through `common::clients::VoteSourceApi` on its permanent OZ token-contract slot. It is the DAO's token by default, or an adapter the Manager admin approved. The Manager's allowlist is checked at create and at launch, and a mock adapter crate drives Governor, Manager and e2e tests. The create flow asks how votes are counted (Token-weighted, or NQG shown as coming), and the governance page and every voting-power view follow the source. See `docs/designs/governance-adapter.md`.

### Legal entity export (2026-11-18)

Manage → Legal entity export is a four-step flow (entity, people, review, export) that downloads a JSON bundle and a Markdown summary for a DAO registrar's intake. Since 2026-12-04 (schema v3) it serves MIDAO or DAObox, chosen in the first step. It combines the founders' answers with the tribe's contracts, voting rules, treasury, and MIDAO's 25% beneficial-ownership test. It stays in the browser and is explicitly not legal advice ([docs/LEGAL_EXPORT.md](docs/LEGAL_EXPORT.md)).

### `/platform` admin dashboard (2026-11-09)

The operator's page at `/platform`: shared storage renewal (quote before signing), every tribe's storage health worst first, the implementation registry (register by hash, approve upgrade paths, set latest, choose what new tribes get, revoke), the factory switch and the Manager's upgrade notice. Anyone can read it; actions and the You-sheet link appear only for the live Manager admin. "Last sweep" per tribe is not observable (renewals emit no event), so the earliest expiry stands in for it. Admin handover stays in the scripts.
