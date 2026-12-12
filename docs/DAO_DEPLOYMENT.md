# How to create, configure, and launch a DAO

Creation deploys the four core contracts (Token, Metadata, Governor, Treasury) and the modules the config asks for (Auction, Marketplace, ClaimMinter) in **Setup**. Launch is a separate transaction that hands every contract's admin to the Treasury. This guide describes repository tooling; it is not a record of a live rehearsal.

## Prerequisites

- A deployed Manager and its `deploys/<label>-<network>-manager.json` artifact; see [Manager deployment](MANAGER_DEPLOYMENT.md).
- Node.js, pnpm, a compatible Stellar CLI, and a funded CLI identity on the target network.
- A DAO config matching the target network and identity. The CLI wrapper supports `deployer == launchAdmin`; the contract supports distinct addresses only when both authorise creation.

## CLI workflow

Run from the repository root. Use [testnet-builder-dao.json](../configs/testnet-builder-dao.json) for the shape of the configuration, not as an anonymised account template. Set your own deployer, launch admin, founders, unique nonce, URLs, and payment SAC addresses.

```bash
# Validation only: no network calls or artifact writes.
pnpm deploy:dao --validate-only configs/testnet-builder-dao.json

# The following phases submit transactions and update deployment artifacts.
pnpm deploy:dao create_dao configs/testnet-builder-dao.json configs/testnet-manager.json
pnpm deploy:dao admin_checklist configs/testnet-builder-dao.json configs/testnet-manager.json
pnpm deploy:dao launch_dao configs/testnet-builder-dao.json configs/testnet-manager.json
```

The default signing identity is `<network>-admin`; `DEPLOY_IDENTITY` overrides it. The source account must match the configured deployer and launch admin. DAO artifacts use `deploys/<network-config.label>-<network>-dao-<nonce>.json`.

### Configuration reference

| Section | Fields and meaning |
| --- | --- |
| Identity | `deployer`, `launchAdmin`, nonnegative `nonce`; `token.name` and `token.symbol` (valid UTF-8 with no quotes, backslashes, control or text-direction characters: the token JSON copies the name, `InvalidName` 7207). There is no token URI: `token_uri` is built on-chain |
| Slug | top-level `slug`: unique DAO identifier (4 to 63 characters of `[a-z0-9-]`, no leading, trailing or double hyphen). `create_dao` only **requests** it (rejecting a slug a launched DAO holds; several pending DAOs may request the same one); `launch_dao` **claims** it, and the first launch wins (`SlugTaken`, 7123; rename with `manager.update_pending_slug(token, slug)` and retry). After launch it changes only by vote: `manager.change_slug(token, new_slug)` from the Treasury (Manager 0.2.0+), which frees the old slug at once. Its two storage entries renew with the DAO's storage sweep (`scripts/renew-dao.mjs` or Manage → Storage renewal). **Before production:** decide on slug pricing (ENS-style rent tiered by length, or a brand reserve); see `TODO(pricing)` in `validate_slug` |
| Metadata | `profile`: `{ description, links: [{ label, url }], image }`, serialised to JSON of at most 4,096 bytes (a Markdown description and up to 8 links); it is emitted in a `ProfileUpdated` event and only its hash is stored. `rendererBase` (at most 256 bytes, `StringTooLong` 7312; must start with `https://` or `http://`, `InvalidName` 7313) is the image compositor `token_uri` points at, normally `<web origin>/api/render`. Artwork: `properties` (names of safe text, at most 64 bytes), and `ipfs.baseUri` (must start with `ipfs://`) and `extension` |
| Auction (optional section) | `duration` (300–2,592,000 seconds), `reservePrice` (integer base units, at least 1,000), `timeBuffer` (60–86,400 seconds), `paymentAsset` (contract address). Violations: `InvalidConfig` (7408, duration), `InvalidBid` (7412, reserve price), or `InvalidTimeBuffer` (7417) from the Auction, or the Manager's `InvalidConfig`. Omit the section (or set `enabled: false`) for a DAO without an auction |
| Marketplace (optional section) | `paymentAsset` (defaults to the auction's asset in the CLI), `secondaryFeeBps` (0–2,500 = at most 25%, `InvalidFee` 7125; CLI default 250). Quick-buy pools open later, by proposal |
| Claims (optional section) | `paymentAsset` (defaults to the auction's, then the marketplace's): the asset Setup claim lists and a launch drive are priced in. Lists open after creation |
| Membership | `tokenSettings`: `transfersLocked`, `membersOnlyDelegation`, `daoRecovery` (all `false` by default: an open DAO; see [locked tokens](designs/locked-tokens.md)). `transferAgents`: module kinds this config creates that may move memberships with the member's signature |
| Governance | `votingDelay`, `votingPeriod`, `queueDelay` (each 300–2,592,000 seconds), `quorumBps` (1–5,000, at most 50%), `proposalThreshold` (absolute votes, not basis points; at most the voting supply, or in the vote source's units). Optional, and exclusive: `voteSource`, an approved vote source's `C…` address ([governance adapter](designs/governance-adapter.md)), or `nqg: { source, decimals, activationDelay }` to vote with Neural Quorum Governance scores through an adapter the Manager deploys. `nqg` needs `tokenSettings.transfersLocked`, `decimals` 0–18, and `activationDelay` from `votingDelay` + `votingPeriod` + `queueDelay` + 86,400 up to 2,592,000 seconds (so those three timings add up to at most 29 days). The artifact then records the adapter as `addresses.voteAdapter`. Optional: `vetoer` (a `G…` or `C…` address) with `vetoerUntil` (required with it: unix seconds in the future, at most 365 days ahead). Omitted means no vetoer, the default, and every preset leaves it out. `admin_checklist` names the vetoer with `governor.set_vetoer` and, when the vetoer is the launch admin, accepts it; otherwise the vetoer calls `accept_vetoer` (or accepts in Manage → Voting rules). Before December 2026 the script passed the address to the CLI without JSON quotes and `admin_checklist` stopped at `set_vetoer` ("Invalid JSON in argument 'vetoer'"); run `admin_checklist` again with the current script. The vetoer must accept before `launch_dao`: launch clears a nomination that has not been accepted, and `launch_dao` notes one but does not wait. A Governor from before the vetoer is launched as before. Optional: `fastTrack`, `{ thresholdBps (5,001–10,000), votingDelay, votingPeriod (each 300–2,592,000), queueDelay (3,600–2,592,000), earlyDecision (default false) }`, passed to `create_dao` so the tribe starts with the fast track on ([security](SECURITY_MODEL.md#supermajority-fast-track)). Omitted means off, the default, and every preset leaves it out |
| Founders | Array of `{ "address": "<funded account>", "amount": 1 }`; the CLI requires a positive supply and a proposal threshold no greater than the founder total |
| Launch | `launchAuction`, `launchMarketplace`: whether a deployed Auction starts and a deployed Marketplace opens at launch |

Prefer decimal strings for large base-unit amounts. For the native SAC, `10000000` base units is 1 XLM; `1000000000` is 100 XLM. The CLI requires a SAC contract address, not the literal string `native`. The repository's [e2e template](../configs/e2e-testnet-dao.json) documents native-SAC resolution.

Each `batch_mint` call must fit the token's event budget (`common::batch_mint_fits`; see [batch minting](SECURITY_MODEL.md#batch-minting)). The CLI packs founders into calls that fit; total founder supply is not capped by the contracts. Artwork calls contain at most 30 items and up to 16 properties overall. Configuration validation does not prove that accounts are funded or assets usable; the contract remains authoritative.

### Web origin: tribes.build and the old host

The web app is Tribe Builder at **https://tribes.build**. New configs and web drafts use it for the profile image (`https://tribes.build/images/dao-logo.png`), the website link and `rendererBase` (`https://tribes.build/api/render`). The web derives these defaults from `NEXT_PUBLIC_SITE_URL`, which defaults to `https://tribes.build` (`apps/web/src/lib/site.ts`). Unsubmitted browser drafts that still name the old host move to the site URL when they load. Submitted drafts keep their values, because recovery checks them against the signed transaction.

The `deploys/*.json` artifacts record what is already on-chain, so they are not rewritten. The testnet tribes created before the rename keep `https://builder-stellar-web.vercel.app` in their on-chain `rendererBase` (and so in every `token_uri`) and in their profile image. That host must keep serving `/api/*` (the renderer and token JSON), `/images/*`, `/assets/*` and the other public files until those tribes are redeployed (pre-mainnet testnet is redeployed fresh) or changed by a governance proposal (Update the tribe profile; a new renderer through Manage → Artwork). `apps/web/next.config.mjs` permanently redirects only that exact host's page routes to tribes.build and leaves those paths alone. Preview `*.vercel.app` deployments are not redirected. A redirect in Vercel's dashboard would also move `/api` and `/images` and break existing token art, so the redirect lives in the app.

### Phase 1: create

The Manager validates the current implementation hashes and the initial bounds, and predicts deterministic addresses from the creator and nonce. It deploys Token, Metadata, Treasury, and Governor, then deploys each module in `modules: Vec<ModuleSpec>` and registers it on the Token, and applies `token_settings` and `transfer_agents`. Core wiring is constructor-only; modules are found through the Token's registry. The launch admin is already every contract's `admin()`; there is no acceptance step. `create_module` adds a module later (the Token admin authorises it: the launch admin in Setup, a proposal once Live).

The Manager writes `PendingDao` with the addresses, the launch admin, and each module's payment asset. `DaoCreated` records the creation WASM hashes for review (null for a module kind the DAO didn't create). Changing Manager defaults later does not rewrite those deployed contracts.

### Phase 2: setup

The script first appends the artwork in bounded batches, then mints founders with Token `batch_mint(minter, recipients, amounts)`, then checks that every founder token has traits and calls `metadata.regenerate(token_id)` for any that do not. **Artwork must exist before minting:** the Metadata hook seeds traits at mint time and seeds nothing while no properties exist; the contracts cannot block such a mint. Resume progress comes from the IPFS-group count and token ownership (`owner_of`); the script stops for manual reconciliation when state does not match the planned batches. Keep configuration stable while resuming.

During Setup, admin setters, the membership switches, module allowances (`increase_mint_allowance`), free claim lists (`open_list` on the ClaimMinter, after the allowance), and approved upgrades are available. Proposals, votes, queue and execution, Auction unpause, quick-buy pools, marketplace sales and listings, `dao_transfer` and `agent_transfer` require Live state (`NotLive`). The web setup flow also adds artwork before founder minting and warns before minting without it.

Instead of launching directly, the launch admin can open a **launch drive**: `manager.open_assurance(token, list, launch_config)` opens an assurance claim list on the ClaimMinter (price, distinct claimers needed, a deadline at most 90 days out; for a tribe that votes through an NQG adapter with no voting power yet, later than now plus the adapter's activation delay plus one day, `NqgDriveTooShort` 7154), reserves the slug and hands every admin to the Treasury at once, freezing Setup. Once enough people have claimed, anyone calls `launch_when_ready(token)`; if the deadline passes first, claimers take their payments back with `refund` and `release_slug` frees the slug. The web does this from Manage → Claim lists; see the [security model](SECURITY_MODEL.md#assurance-launch).

### Phase 3: launch

`launch_dao(token_address, LaunchConfig)` requires:

- Pending launch-admin authorisation; the factory not paused (`FactoryPaused`, 7111); the requested slug still free (`SlugTaken`, 7123); the launch admin still the Token admin (`LaunchAdminNotOwner`, 7126).
- Nonzero **voting** supply (`LaunchSupplyZero`, 7120): founders minted only to the Treasury or a non-voting module do not count.
- Every core contract's and registered module's current hash registered and not revoked.
- Each module's payment asset matching creation (`PaymentAssetMismatch`).

The Manager launches Token → Governor → Treasury → each registered module → Metadata. Every contract becomes Live with the Treasury as admin (`AdminChanged`). A started Auction gets an unlimited mint allowance; the Marketplace mints only pool stock, granted by the proposal that opens each pool; the ClaimMinter keeps what the launch admin granted; the Treasury mints as admin without one. The slug is claimed (`SlugClaimed`), `DaoLaunched` records the module registry, and `PendingDao` is deleted.

A failed launch reverts that transaction and leaves the DAO pending. It does not undo earlier setup transactions. A second Manager launch has no pending record to consume.

## Web workflow

At `/create`, save Identity (image, name and symbol), Membership (how people join: auction, market or claims; and the membership rules: open or a members-only club, with the three switches under Advanced), Governance, and Review. There is no separate purpose step. Guest drafts can be prepared locally; creation requires an authenticated wallet that matches the draft's deployment and network scope.

Creation freezes the normalised, reviewed configuration and its fingerprint, with the
nonce and predicted addresses. The signed envelope, hash and expiry are saved as `signed`,
not `submitted`; RPC acceptance (PENDING or DUPLICATE) changes that state. When acceptance
or confirmation is unknown, check the saved transaction and the actual Manager state.
An explicit rebroadcast reuses the exact signed bytes while they are valid, not another
signature, nonce, fee, or sequence. A chain failure or expiry is reconciled before a
rebuild, which keeps the frozen creation nonce and configuration. Launch also freezes the
reviewed choices. Creation ends in Setup, not launch. The checklist covers artwork, founder
minting, live readiness, and explicit module choices. See [web recovery](../apps/web/README.md).

## Verify and troubleshoot

Use the saved transaction hash and artifact first. Indexed visibility is separate from confirmation, and indexing has no fixed latency.

```sql
SELECT dao_id, token_name, status, marketplace_contract, launched_at
FROM manager.daos
WHERE deployment_id = 'manager:<Manager contract address>'
  AND dao_id = '<Token contract address>';
```

SQL names are `launched_*`; frontend DTO aliases may be `finalized_*`. `GET /api/dao/<Token contract address>` returns lookup status. For missing rows, inspect the selected artifact and start ledger, and the pipeline status from `packages/goldsky`; see [indexer setup](GOLDSKY_SETUP.md). Do not manually change the view's lifecycle status.

Launch errors include `LaunchSupplyZero` (7120), `SlugTaken` (7123), `LaunchAdminNotOwner` (7126), `FactoryPaused` (7111), `PendingDaoUsesRevokedImplementation` (7121), and the module payment-asset mismatch `PaymentAssetMismatch` (7132). (7108 and 7110 were retired with the shared Minter.) A revoked pending module can be upgraded along an approved transition before retrying launch. Error codes are unique across contracts ([error codes](SECURITY_MODEL.md#error-codes)).

## Storage renewal

A DAO's state stays on the ledger for as long as its rent is paid. Anyone can renew everything the DAO owns in one transaction:

```bash
node scripts/renew-dao.mjs --network testnet --token <Token contract address> --days 90 --source <identity> [--dry-run]
```

Without `--source`, the payer is `RENEW_IDENTITY`, else `<network>-renewer`, a low-value key that is not the
Manager admin ([key custody](KEY_CUSTODY.md#renewal-payer)). The stellar CLI signs, so no seed is loaded into Node.

The web app offers the same under Manage → Storage renewal, with expiry dates and a simulated price. Shared contract code is the platform's to renew. Costs and the full key list are in [TTL_ECONOMICS](TTL_ECONOMICS.md).

## Tests and testnet rehearsal

`pnpm contracts:test` runs the in-memory suites. `node --test scripts/e2e-testnet.test.mjs scripts/e2e-membership.test.mjs scripts/e2e-governance.test.mjs scripts/nqg-demo.test.mjs scripts/nqg-keeper.test.mjs` tests the rehearsal helpers offline.

`node scripts/e2e-testnet.mjs all` is a **network-mutating, testnet-only** rehearsal. It uses existing funded identities and saves resumable `.e2e` state and reports. Read [the driver](../scripts/e2e-testnet.mjs) before running it; do not confuse it with Cargo integration tests. No live rehearsal is implied by this guide.

`node scripts/e2e-membership.mjs all` is the same kind of rehearsal for the membership flows of Manager / ClaimMinter / Token 0.4.0: a failed assurance drive (refund, slug release), a launched drive (escrow to the Treasury, claims after launch) and the token switches (`transfers_locked`, `members_only_delegation`, `dao_recovery`) turned on and off by proposal. It deploys two throwaway DAOs on an existing testnet Manager (default `deploys/builder-testnet-manager.json`; the DAO artifacts land in the gitignored `deploys/e2e-*`), takes about 30 minutes (mostly governance waiting periods) and signs with `testnet-admin`, `alice` and `testnet-dev`, so never run it at the same time as another script that uses those keys. `node scripts/e2e-membership.mjs preflight` sends nothing. The usage header of the script lists the phases, identities and timing overrides.

`node scripts/e2e-governance.mjs all` is the same kind of rehearsal for the vetoer and the supermajority fast track (Governor 0.8.0). It deploys its own throwaway Manager from this checkout, never a shared one, and creates a tribe with the fast track on (6,000 bp, 300-second timings, early decision on) and `testnet-dev` as the vetoer. It then checks a vetoer's veto, a members' veto by an urgent proposal that cancels a proposal which passed its vote, an urgent proposal and a normal one with early decision that each pass the moment they reach the threshold, and the fast queue delay. It takes about 30 minutes, signs with `testnet-admin`, `testnet-dev`, and `alice` (never run it next to another script that uses those keys), and writes `.e2e/governance-report.json`; the tribe's artifacts land in the gitignored `deploys/e2e-*`. `node scripts/e2e-governance.mjs preflight` sends nothing.

`node scripts/nqg-demo.mjs all` is the testnet demonstration of Neural Quorum Governance ([NQG compatibility](designs/nqg-compatibility.md)). It builds SCF's own NQG governance contract from `stellar-community-fund-contracts` at `c9db8e8` (into `target/scf-nqg`), deploys it, and seeds it with SCF's example neuron outputs. Each example user becomes a demo account: four are tribe members, and the one with the highest score is not. It deploys a throwaway Manager from this checkout and registers the `nqg-votes` WASM on it as the current `NqgVotes` implementation. It then creates a tribe with a locked Token and `governance.nqg`, so the Manager deploys the tribe's adapter. The keeper syncs round 1, which counts after the activation delay, and the tribe launches. NQG then publishes round 2, which would let the other member defeat a proposal, and the keeper copies it. Shortly before round 2 can count, a member proposes that the Treasury change the adapter's activation delay. The keeper activates round 2 before the vote opens, and the proposal still passes on round 1, the epoch it snapshotted. The activation delay must be at least the voting delay, voting period, and safety delay plus one day (87,300 seconds with the demo's 300-second timings), so a run takes about two days. It signs with `testnet-admin`, `testnet-dev`, and `alice` (the other three accounts are addresses only), and writes `.e2e/nqg-demo-report.json`. Its artifacts land in the gitignored `deploys/e2e-*`. `node scripts/nqg-demo.mjs preflight` sends nothing.

`node scripts/nqg-keeper.mjs sync|extend|status --adapter C... --source <key>` is the keeper for any NQG adapter, on testnet or a local network (it refuses mainnet until the adapter is audited). `sync` copies NQG's current round into the adapter: open, stage in batches, wait for the activation delay, and activate, abandoning and reopening if NQG changes mid-copy. `extend` keeps the adapter's storage alive for the active and previous epochs, over every holder of the membership token (the DAO sweep renews the same, so `extend` is for a tribe nobody renews). `all --tribes <app origin>` (or `--adapter C...`, repeatable) is the scheduled run: `sync` without waiting on every launched NQG tribe. The web app runs the same as a Vercel Cron job, `/api/cron/nqg-keeper`, and `all` is the manual and backup route; see [monitoring](MONITORING.md#maintenance-and-investigation). Every call is permissionless; `--source` only pays fees.
