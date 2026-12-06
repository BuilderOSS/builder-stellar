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

### Remove the proposal page's pre-0019 fallback

**What:** Once migration 0019 is applied on dev and production, delete the fallback in `encodeIndexedProposalCallArgs` (`apps/web/src/lib/proposal-call.ts`) with `typeAuthNodes`, `authorizedCallTypes` (`proposal-supported-calls.ts`), and the untagging in `normalizeProposalCallArgs`, and the tests that cover them.

**Priority:** P3
**Depends on:** 0019 on every environment

## Legal

### MIDAO and DAObox review of the legal entity export

**What:** Get MIDAO, and DAObox, to confirm the export bundle (`docs/LEGAL_EXPORT.md`) is useful for their intake, then fold their answers into the next schema version. Schema v3 (2026-12-04) follows both providers' published forms: MIDAO's Certificate of Formation, operating agreement template, BOIR and Form 1, and DAObox's formation checklist. Neither publishes an API or import format. The open questions for each are in `docs/LEGAL_EXPORT.md`.

**Why:** the export helps only if a registrar can take it in, so MIDAO confirming that the bundle suits their intake is the test.

**Effort:** S (code), external (review)
**Priority:** P1
**Depends on:** our MIDAO contact sharing a sample bundle; a first contact with DAObox

## Governance

### NQG: the NQG contract's admin before signing

**What:** what's left for NQG tribes after release 2:
- Show the NQG contract's admin before signing. SCF's contract has no admin view; show it if NQG adds one.

**Why:** this finishes NQG support in the app.

**Effort:** M
**Priority:** P1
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

### NQG showcase site

**What:** A fourth showcase site, `nqg.showcase.tribes.build`, for a tribe that votes with NQG scores. Done: the tribe on the production Manager (Builder NQG, `CAAWHM43…APDJ`, NqgVotes 0.7.0), `sites/nqg`, and walkthrough W21. The public host is in the Vercel project and WalletConnect (2026-12-06). Left: the tribe's launch once its first copied round counts (2026-12-07 06:01 UTC). The steps are phase 7 of `docs/plans/release-main-3.md`.

**Why:** The user chose the three built showcase sites plus NQG (2026-12-04), each themed differently from Tribe Builder and from each other, and each covered by the walkthroughs. The site must name a real tribe on the production Manager, which can create NQG tribes since release 2 (`docs/plans/release-main-2.md`).

**Context:**
- The NQG contract that supplies scores comes from `scripts/nqg-demo.mjs` (SCF's governance contract, seeded with SCF's example scores). It is one testnet contract, usable by tribes on either Manager.
- The tribe needs locked transfers (`VoteSourceNeedsLockedToken`), founders minted before the first score copy, an activation delay of at least voting delay + voting period + queue delay + 1 day, and its scores brought in before it can launch (the keeper script or the launch checklist; see the [vote sources guide](apps/docs/content/concepts/vote-sources.mdx)).
- Site: public, sections Proposals, Join (claims), Treasury, and Members; an indigo theme that opens in dark (market is light, auctions dark, club system). `theme.test.ts` requires every showcase site to differ from Warm Ink and from each other, and to have its own logo.
- No showcase tribe on the dev Manager: it waits for production (the user, 2026-12-04). The NQG tribe of phase 6 of the 0.6.1 dev plan, with the same NQG source, rehearses creating, scoring, and launching; scoring new founders in a new round isn't rehearsed.
- Then add the public host to the Vercel project and WalletConnect, as for the other showcase sites.

**Effort:** M
**Priority:** P2
**Depends on:** NqgVotes 0.7.0 on the production Manager (release 3, `docs/plans/release-main-3.md` phase 5). The user chose to wait for it (2026-12-05): the internal audit's NQG-01 fix reaches only adapters created on 0.7.0, and adapters can't be upgraded. The steps are release 3's phase 7

### Custom-domain origins: images on other hosts, and the WalletConnect allowlist

**What:** Two steps remain for sites on a customer's own domain. (1) Decide how tribe and token images on other `https:` hosts are handled. (2) When the first custom domain is added, add its origin to the WalletConnect (Reown) project's allowed domains in the WalletConnect dashboard (an ops step).

**Why:** The build-time part is done (see Completed, 2026-12-04): codegen derives the page policy's extra origins and the image optimiser's hosts from `sites/*/site.json`, and `pnpm sites:walletconnect-origins` lists the origins WalletConnect must allow. The allowlist itself lives in WalletConnect's dashboard, so a person has to add each origin, or mobile wallets flag the site as unverified.

**Context:**
- How to add a custom domain: `docs/WHITE_LABEL_SITES.md`, "Custom domains and origins".
- Decision needed: tribe and token images on other `https:` hosts. Today the page CSP blocks an image on a host it does not list, so it does not show (`docs/SECURITY_MODEL.md`, the page policy). Options: keep blocking; allow `img-src https:` for tribe and token images only; or ask tribes to use IPFS. A site can already list its own image hosts in `imageOrigins`; the question is images on hosts no site lists.

**Effort:** S
**Priority:** P2
**Depends on:** the first site on a customer's own domain (for the WalletConnect step)

## Operations

- Separate the dev and production Manager admins ([KEY_CUSTODY](docs/KEY_CUSTODY.md#separate-dev-and-production-admins)).
- Make the production Manager admin a multisig ([KEY_CUSTODY](docs/KEY_CUSTODY.md#a-multisig-admin)).
- Create and fund a renewal payer key (`<network>-renewer`) for each network ([KEY_CUSTODY](docs/KEY_CUSTODY.md#renewal-payer)). The NQG keeper's cron pays with it too.
- Turn on the scheduled jobs: set `CRON_SECRET` and `KEEPER_SECRET_KEY` (the `testnet-renewer` secret) on `builder-stellar-web` and `builder-stellar-dev`, Production only, and redeploy ([MONITORING](docs/MONITORING.md#maintenance-and-investigation)). Until then the cron routes answer 503 and new NQG rounds need `nqg-keeper.mjs all` by hand.
- Give dev its own Pinata key and gateway ([DEV_DEPLOYMENT](docs/DEV_DEPLOYMENT.md#pinata-keys)).
- Check the Preview environment variables of the Vercel projects (`builder-stellar-web`, `builder-stellar-dev`) against the preview-secrets rule ([KEY_CUSTODY](docs/KEY_CUSTODY.md#rules-for-every-secret)).

## Completed

### The NQG keeper runs on Vercel Cron (2026-12-05)

Each web project runs the keeper itself: `apps/web/vercel.json` schedules `/api/cron/nqg-keeper` every 6 hours and `/api/cron/code-ttl` on Mondays at 09:00 UTC, on `builder-stellar-web` and `builder-stellar-dev` alike, each against its own Manager. The keeper route does what `nqg-keeper.mjs all --tribes` does: it lists the deployment's tribes from its own index, keeps launched tribes whose vote source is an NQG adapter for their own token, and runs `syncNqg` on each without waiting or restaging, signed on the server by `KEEPER_SECRET_KEY` (`lib/server/keeper-signer.ts`, server-only). It refuses mainnet, isolates failures per tribe, answers 500 if any failed, and stops starting tribes before its 300-second limit; the next run resumes. The code-TTL route is a read-only check that answers 500 when any shared code hash is under 60 days. Both routes accept only Vercel Cron's bearer and answer 503 until `CRON_SECRET` (and, for the keeper, `KEEPER_SECRET_KEY`) is set (Operations). The CLI keeper stays as the manual and backup route. Setup is in `docs/MONITORING.md`.

### Recreate the showcase tribes after a testnet reset (2026-12-04)

`pnpm deploy:showcase` (`scripts/recreate-showcase.mjs`) recreates Builder Market, Builder Auctions, and Builder Claims from their presets on the Manager that the network config names, and sets `daoId` in `sites/market`, `sites/auctions`, and `sites/club` (and in any preset site template that named an old tribe). It writes each config with a fresh nonce, runs `deploy-dao.mjs` create, checklist, and launch, reads the Token address from the `deploys/` artifact, resumes a tribe already on the current Manager, and never deploys the Manager itself. `--dry-run` prints the plan and validates the configs without a network call. The steps are in `docs/WHITE_LABEL_SITES.md` (After a testnet reset); a fourth showcase, such as NQG, is one more entry in `SHOWCASES`.

### Members-only check when the indexer is behind or the tribe votes through an adapter (2026-12-04)

A members-only site no longer shows a real member the landing page because the index is behind or failed. When the index doesn't count the signed-in wallet, the tribe shell reads the Token's `balance` on chain (`useChainMembership`), and shows the landing page only when the wallet holds no token. Holding a token is the membership, so this also covers tribes that vote through an adapter such as NQG. If the chain can't be read either, the shell says it couldn't check the membership and offers **Try again**. A confirmed claim refreshes both the member lookup and the on-chain check (`lib/minter/refresh.ts`). The decision is `siteAccess()` and `chainCheckNeeded()` in `apps/web/src/lib/site-config/access.ts`, with tests.

### Download invitation links again for an open or proposed list (2026-12-04)

**Download invitation links** is no longer offered only once, from the tree in the browser's memory. Each open or paused list's card in Manage → Claim lists has it, and so does the proposal page under an **Open a claim list** action, unless the proposal was defeated, cancelled, or expired. The button asks `GET /api/dao/[daoId]/claims/invites` with the list's root and published tree (from the list on chain, or the proposal's `open_list` call). The server loads and checks the tree as the claims page does (`claimListInvites` in `lib/minter/claim-list.ts`: this tribe's token and network, and the root), and `inviteLinksCsv` builds the file.

### Opening a pool on a market older than private sales (2026-12-04)

Proposals are encoded synchronously against the current bindings, and re-encoded from indexed arguments on the proposal page to queue and execute, so building `open_pool` from a market's on-chain spec would have meant async spec reads in every encoder and a queued draft that breaks if the same proposal upgrades the market. The app follows the `close_list` precedent instead: `useMarketHasSaleGates` (`lib/sale-gates/client.ts`) simulates `pool_gate(0)`, and a market without it is a known earlier release. Manage → Market then shows **Upgrade the market first** with a link to Contract upgrades and refuses to add the pool, and the composer refuses **Open a quick-buy pool**, **Change who can buy from a pool**, and **Change who can buy resales** with the same reason (`marketSaleGatesPrecondition`, `actionAvailability`). A pending or failed read never blocks.

### Custom-domain origins from the site registry, at build (2026-12-04)

Codegen (`scripts/generate-site-registry.mjs`) derives the origins sites add from `sites/*/site.json` and writes them to `apps/web/src/config/site-origins.generated.mjs`: each custom domain's own origin (from its host; hosts on `tribes.build` add nothing), and the new optional `connectOrigins` and `imageOrigins` fields, checked as plain https origins with at most one leading `*.`. The page policy adds them to `connect-src` and `img-src` (`lib/content-security-policy.ts`), and `next.config.mjs` adds them to `images.remotePatterns`. `pnpm sites:walletconnect-origins` prints the origins to add to the WalletConnect project's allowlist. Every site today is on `*.showcase.tribes.build`, so the lists are empty and the policy is unchanged. How to add a custom domain is in `docs/WHITE_LABEL_SITES.md`; the image-host decision and the WalletConnect dashboard step stay open.

### OpenZeppelin `v0.8.0` with soroban-sdk 28 (2026-12-04)

The contracts build on OpenZeppelin `stellar-contracts` `v0.8.0` (tagged and audited) and soroban-sdk 28.0.0, as contract release 0.7.0 (`docs/OPENZEPPELIN_PIN.md`). The Token mints with the renamed `Base::mint`; the Governor library's error codes are 4200–4223, and the web and the error reference show the same message for the old 5000s codes. `contracts/e2e/src/release_0_7_0.rs` upgrades the 0.6.1 code both networks run. Releasing it waits on the audit decision in `docs/plans/release-dev-contracts-0.7.0.md`.

### Clean-up steps for listings and stray tokens when removing a market or auction (2026-12-04)

Manage → Membership → Remove now offers two more clean-up steps in the same proposal: "Return a listing" (`marketplace.return_listing`, one per open listing, after "Pause the market") and "Recover a token sent to the module" (`recover_token` on the auction or the market, to the Treasury), both in the proposal-action catalogue as Membership actions made elsewhere. The sheet takes listings from the market index and stray tokens from the token index (what the module holds that no listing, pool, or running auction records), and checks each on chain (`owner_of`, `get_listing`). `buildDetachPlan` pauses auctions only when they aren't paused already, closes a pool past its closing time before sweeping it, and sweeps every pool before a market recovery (`PoolOpen`). `planEmptiesModule` counts the new steps. While the market is open, the sheet says a listing made before the proposal runs still makes the removal fail, and suggests pausing the market in an earlier proposal.

### A shared store for upload budget, rate limits, replay, and session revocation (2026-12-04)

The API and sign-in rate limits, the challenge replay set, the upload limits, a new deployment-wide upload budget (`UPLOAD_BUDGET_PER_HOUR`, off by default), and a session revocation list now sit behind one store (`apps/web/src/lib/shared-store`): each instance's memory by default, or three tables in the appdata database that every instance shares. Each check is one statement, and expired rows are reused or swept. Sign-in puts a session id in the cookie, logout revokes it, and `pnpm sessions` revokes a session or every session of an account. When the database fails, rate limits count in memory, sign-in and uploads refuse with 503, and a revocation check counts as not revoked ([THREAT_MODEL §5](docs/audit/THREAT_MODEL.md#5-replay-and-rate-limit-state-per-instance)). An instance switches to the shared store only once appdata migration 0002 and its grants are applied with `APP_WRITER_DATABASE_URL` set; the migration still has to be applied per environment ([DEV_DEPLOYMENT](docs/DEV_DEPLOYMENT.md)).

### Proposal call arguments with their types (2026-12-04)

Migration 0019 adds `args_typed` to `app.proposal_detail`: each action's arguments as XDR-JSON `ScVal`s, read from the `proposal_created` event's raw row (`chain.raw_events.data`), so no decoder change or replay. The API serves them, and the proposal page rebuilds every call with `apps/web/src/lib/xdr-json-scval.ts` and checks the proposal ID, so proposals that call external contracts, or authorize calls to them, can be voted on, queued, and executed. The composer's allowlist is unchanged. Before 0019 runs, the page takes the previous path unchanged (`typeAuthNodes`, `authorizedCallTypes`, and the untagging in `normalizeProposalCallArgs`), so treasury purchases still verify and nothing regresses. Apply 0019 on dev and production on deploy (`docs/DEV_DEPLOYMENT.md`). Tests rebuild a real testnet proposal's ID from its Goldsky XDR-JSON, a proposal with `Vec<Val>`, an external contract, `u64`, `i128`, `u32`, bytes, and options, and a treasury purchase with and without typed arguments.

### NQG settings by proposal (2026-12-04)

The proposal composer prepares proposals to a tribe's NQG adapter, under **Change a setting · Rules**, offered only when the Governor's vote source answers as an `nqg-votes` adapter: copy the current round again (`open_epoch(true)`), switch the NQG contract (`set_source`), change the wait (`set_activation_delay`, 1 to 30 days, with a warning below the Governor's cycle plus a day), drop the copy in progress (`abandon_epoch`), and restore an earlier copy that counted (`reinstate_epoch`). The note on membership proposals in NQG tribes has **Propose copying the round again**. The adapter has no bindings package, so `proposal-supported-calls.ts` encodes these five calls by their contract.rs types, and only to the address the browser read (`nqgAdapterContractId`, via `useWithNqgAdapter` in the composer, `useProposeAction`, and the proposal page). Tests in `contract-spec.test.ts` and `catalog.test.ts`.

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
