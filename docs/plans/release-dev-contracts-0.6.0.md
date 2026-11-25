# Release plan: contracts 0.6.0 on dev.tribes.build

Status: **in preparation.** Every step marked **(approval)** is outward-facing and waits for an explicit
go-ahead at the time it runs. The `testnet-admin` key signs only those steps. This release goes to the dev
Manager only (`CDZOPJBW…26RTYY`, `deploys/dev-testnet-manager.json`). tribes.build is unchanged until a later
`dev` → `main` promotion.

## What ships

Everything merged into `dev` from #118 to #131. All eight contracts change, so all eight are rebuilt.
Shared rustdoc in `common` is part of every contract's spec, so every hash moves even where the code
change is small.

| Contract | dev today | Main changes |
| --- | --- | --- |
| Manager | `ab1d0d17…` (0.4.0) | Payment-asset checks in `create_dao`, `create_module` and `open_assurance`. Launch checks each contract's code with `executable()`. Recovery upgrades wait out the upgrade notice. New error 7146 |
| Governor | `8bc3a922…` (0.4.0) | Proposal threshold capped at the voting supply, and `votes_needed_to_propose()`. Proposal lifetime covers the queue window. `consume` refused as an action. Mint-event estimate at `propose`. Storage-layout gate with recovery proposals |
| Treasury | `597a9e04…` (0.4.0) | Storage-layout gate with recovery proposals. `consume` refused |
| Token | `3f36abc9…` (0.4.0) | A non-voting module can't be unregistered while it holds tokens (7222) |
| Auction | `8130c851…` (0.4.0) | Stellar Asset Contract check. Settles and pauses when its allowance is cut. `recover_token` |
| Marketplace | `f28ebc99…` (0.4.0) | Stellar Asset Contract check. `recover_token`, `return_listing` |
| ClaimMinter | `e1c18db9…` (0.4.0) | `close_list` and `ListClosed`. Assurance threshold checked against the list total |
| Metadata | `a378c228…` (0.4.0) | Rustdoc and property tests only (no behaviour change) |

**No storage layout changes:** every module stays on storage version 1, so there is no `migrate()` step.
**No Manager argument-type changes:** only error 7146 is new, so creating a tribe keeps working across the
Manager upgrade.

Already live on `dev`: the web app with fallbacks for the 0.4.0 contracts, and migrations 0012 to 0015 on
the Neon `dev` branch.

## Decisions

1. **Versions:** all eight contracts 0.6.0 in `releases/contracts.json`. Versions are registry labels.
   The dev Manager records today's hashes as 0.4.0, and records are write-once.
2. **Timing:** release what is merged now. The contract follow-ups in progress (the storage gate for the
   other modules, the code check for a drive's ClaimMinter, the module-unregister rule) go in the next release.
3. **Announce every contract as latest**, so each dev tribe sees the upgrades in Manage → Contract upgrades.
   Set all eight as current for new tribes.
4. **Proof tribe:** upgrade one launched dev tribe we run ourselves, by proposal, as the first proof.
5. **Leave out the `e2e-w16` fixture**, which runs Metadata 0.4.1 on storage version 2. The new Metadata is
   on storage version 1, so no path from `d243d792…` is approved.

## Phase 1: prepare on `dev` (a normal PR, docs in the same PR)

1. All eight contracts set to 0.6.0 in `releases/contracts.json`. Release notes for members in
   `apps/web/src/lib/release-notes.ts`.
2. The dev Manager's deployed WASM fetched by hash into `contracts/e2e/fixtures/` (read-only), and recorded
   in its README.
3. `contracts/e2e/src/release_0_6_0.rs` replays the release against the deployed code:
   - the Manager upgrade, refused before its 720-ledger notice and done after it;
   - stored tribes and slugs still read;
   - all seven modules registered, approved and made current;
   - a tribe in setup upgrades directly, then launches;
   - a live tribe upgrades every module but the Treasury in one proposal, then the Treasury in a second one;
   - the new behaviour works afterwards (for example, `votes_needed_to_propose`);
   - a new tribe is created on the new code.
4. The release built in the pinned container: `node scripts/build-wasm.mjs --write-hashes`. Then
   `releases/hashes.json` committed.
5. Docs: the changelog (contracts 0.6.0 on dev.tribes.build), the upgrades concept page if it changes, and
   `TODOS.md`.

## Phase 2: tag (approval)

Merge the phase 1 PR, then push the tag `contracts-0.6.0` on the merge commit. The Contract release build
workflow rebuilds the tag twice and fails unless both builds match `releases/hashes.json`.
`scripts/upgrade-contract.mjs` refuses to upload from anything but a pushed release tag.

## Phase 3: record the dev Manager's state (read-only)

`current_implementations`, the latest pointers, `upgrade_delay`, and every dev tribe's module hashes
(`manager.module_versions`), saved to `deploys/dev-release-0.6.0/pre-release-state.json` as the rollback
reference.

## Phase 4: indexer (approval)

Apply the dev pipeline in place, from `packages/goldsky`:
`GOLDSKY_ENV_FILE=dev.env ./scripts/deploy.sh deploy`. It adds `ListClosed`, so no replay is needed.

## Phase 5: contracts on the dev Manager (testnet-admin, each step an **approval**)

All runs from the `contracts-0.6.0` tag, with `WASM_DIR=target/wasm-build/<built-commit>/wasm`.

1. Manager 0.6.0, run twice, the second time after 720 ledgers (the first run prints the ledger):
   `LEGACY_MANAGER_VERSION=0.4.0 DEPLOY_IDENTITY=testnet-admin node scripts/upgrade-contract.mjs manager configs/testnet-dev-manager.json ab1d0d172f65f47cdcb2e11391e34745a65ec9635f735df9e9a06289ffb7d853`
2. Each module, with a launched dev tribe's config, from its current hash. The script uploads, registers and
   approves, and writes a proposal payload, but sends nothing to the tribe.
3. `set_latest_implementation` for all eight names, then `set_current_implementations` with the seven
   module hashes.
4. Verify, read-only: the Manager's `version` and `wasm_hash`, the latest pointers, `current_implementations`,
   and `get_dao_by_slug` for a few dev tribes.

## Phase 6: prove it on dev.tribes.build

1. Manage → Contract upgrades on a dev tribe lists the 0.6.0 upgrades with their release notes.
2. The proof tribe upgrades by proposal: every module but the Treasury in one proposal, then the Treasury
   alone. After that, the new behaviour works: votes needed to propose, close a claim list, and the payment
   asset check.
3. Create one tribe on dev with the new code, and launch it.

## Rollback

| Failure | Response |
| --- | --- |
| Manager upgrade fails before `upgrade_manager` | Nothing has changed on chain. Fix, then retry |
| Manager misbehaves after the upgrade | Approve the reverse path to `ab1d0d17…` and upgrade back (no storage change) |
| A bad module release | `set_latest_implementation` back to the 0.4.0 hash, then `revoke_implementation` the 0.6.0 hash. Tribes already on it upgrade back by proposal (no storage change) |
| Indexer problem | Reapply the previous pipeline from `dev`'s history |
