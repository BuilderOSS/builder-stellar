# Contract upgrades: step-by-step runbook

How to ship a change to a DAO module (token, metadata, auction, governor, treasury, marketplace, ClaimMinter) to DAOs
that already exist, **without redeploying**. The rules behind each step (who may upgrade, approvals,
migrations, revocation) are in [SECURITY_MODEL.md § Upgrade path and migrations](SECURITY_MODEL.md#upgrade-path-and-migrations)
and [MANAGER_DEPLOYMENT.md § Registry and upgrades](MANAGER_DEPLOYMENT.md#registry-and-upgrades). This page is the
operator's order of operations.

Worked example throughout (from the 0.2.0 rollout, kept as an illustration): **token 0.1.0 → 0.2.0**
(`set_metadata` emits `MetadataUpdated`), testnet, from `3e44c300…b9311` to `c5a5c738…4067c`.

## How an upgrade works (one paragraph)

A module swaps its code with `upgrade(from_hash, to_hash)`, called by its **admin**: the launch admin during
setup, the **Treasury** after launch (so, by proposal). The module checks `from_hash` is the code it runs
(`HashMismatch`, 7005), asks the Manager `is_upgrade_approved(from, to)` (`UpgradeNotApproved`, 7006, also false
when `to` is revoked), takes the version from the registry, emits `Upgraded`, and swaps the WASM. Storage is
kept. If the release changes a storage layout, `migrate()` runs next, in the same proposal, except for the
Treasury, which migrates in a second step (§1). Every module refuses to change state while its stored layout
differs from its code's (`StorageVersionMismatch`: Manager 7147, Token 7223, Metadata 7320, Auction 7421,
Governor 7518, Treasury 7607, Marketplace 7730, ClaimMinter 7831); `upgrade`, `migrate` and the views stay open.
Anyone can call `migrate()` on the Governor, the Treasury, the ClaimMinter and the Manager; the Token, Metadata,
Auction and Marketplace migrate by proposal, with their upgrade. The
Manager can approve a path but can never force a DAO to take it.

## 0. Decide: upgrade or redeploy

Upgrade (this page) for any change to an existing module. Redeploy only for a fresh environment
(see [MANAGER_DEPLOYMENT.md](MANAGER_DEPLOYMENT.md) and [DAO_DEPLOYMENT.md](DAO_DEPLOYMENT.md)). Pre-mainnet, breaking changes are allowed, but existing
DAOs keep their addresses and history only through upgrades.

## 1. Prepare the release

1. Make the contract change. Decide whether it changes **storage layout**:
   - No (e.g. a new event, new logic over existing keys): no `migrate` step.
   - Yes: bump that module's `STORAGE_VERSION` by one and do the data rewrite in its `migrate()` after
     `common::upgrade::migrate`. Every proposal for this release then runs `upgrade` **then** `migrate`.
     `common::upgrade::migrate` moves exactly one layout step (`STORAGE_VERSION - 1` to `STORAGE_VERSION`) and
     refuses a layout more than one step older (`MigrationUnsupported`, 7014), so the rewrite never runs on data
     two layouts back. A release that must migrate from several older layouts calls
     `common::upgrade::migrate_steps(e, STORAGE_VERSION, oldest_supported, step)` instead, which runs one rewrite
     per step, in order, and refuses anything older than `oldest_supported`.
   - Yes, for the **Treasury**: the proposal runs `upgrade` alone. The Treasury runs a proposal on the code it
     started with, so a `migrate` action in the same proposal still runs the old code, fails `NothingToMigrate`
     (7012) and reverts the upgrade with it. After the upgrade proposal executes, anyone calls
     `treasury.migrate()` (no authorisation needed); until then `treasury.execute` runs only recovery
     proposals (`StorageVersionMismatch`, 7607, for any other). See e2e
     `the_treasury_upgrades_then_migrates_in_two_steps`.
   - Rehearse every migration on a copy of production (§2) before proposing the upgrade, and keep each module's
     `upgrade` and `migrate` (other than the Treasury's) in one proposal, so a failing `migrate` reverts the
     upgrade. A proposal that upgrades the Token, Metadata, Auction or Marketplace without its `migrate` leaves
     that module refusing every state change until a later proposal migrates it; the DAO can still vote, because
     the Governor and the Treasury never call those entry points and the Token's vote reads are views. A token
     minted while the Metadata migration is due has no artwork until `regenerate`.
   - A **Manager** release that changes its layout: `upgrade_manager` swaps the code at the end of its own call, so
     anyone then calls `manager.migrate()` in a second transaction. Until then no DAO can be created or launched and
     no drive can open, launch or recover, so run it straight after the upgrade. If it fails, the admin registers,
     announces and approves a fixed `Manager` release (`register_implementation`, `set_latest_implementation`,
     `approve_upgrade`, and `revoke_upgrade` stay open for the `Manager` name) and
     upgrades again after the notice. See `a_skipped_migration_halts_the_manager_except_its_own_upgrade`.
   - If a migration fails anyway, the module stays on that release with its migration due, and accepts only a
     **recovery proposal**: every action `upgrade` or `migrate` on the DAO's own Governor or Treasury. Build a
     fixed release, register it and approve `broken -> fixed`, then propose `upgrade(broken, fixed)` and
     `migrate()` for the Governor, or `upgrade(broken, fixed)` for the Treasury followed by a direct
     `treasury.migrate()`. A release must keep the storage the recovery path reads unchanged
     ([SECURITY_MODEL.md § Upgrade path and migrations](SECURITY_MODEL.md#upgrade-path-and-migrations)). See e2e
     `a_governor_whose_migration_fails_recovers_by_proposal` and `a_treasury_whose_migration_fails_recovers_by_proposal`.
2. Bump the module in [`releases/contracts.json`](../releases/contracts.json) (e.g. `"token": "0.2.0"`). This is the
   version registered for the new hash. **Registry records are write-once**: a wrong version can never be fixed.
   The version is only a registry label: `version()` reads it from the Manager, so bumping it doesn't change the
   build or the hash. Each Manager keeps its own records, so the same hash can carry different labels on two
   Managers (release 0.5.0 registers on tribes.build the hashes dev.tribes.build records as 0.4.0).
3. Commit the change and the version bump, then build the release in the pinned container and publish its
   hashes ([reproducible builds](REPRODUCIBLE_BUILDS.md)):
   ```sh
   node scripts/build-wasm.mjs --write-hashes   # prints each module's new hash
   git add releases/hashes.json && git commit -m "release: contract hashes" && git tag release-<n>
   ```
   The WASM files are in `target/wasm-build/<built-commit>/wasm/`. Upload those, not a `pnpm contracts:build`
   output: the bytes depend on the build platform, and the published hashes are the container's `linux/amd64`
   build.
   Pushing the tag (with sign-off) runs the Contract release build workflow, which rebuilds the tag twice and
   fails unless both builds match `releases/hashes.json`.
4. Know exactly what ships: the new code is everything since the deployed build, not only your change.
   ```sh
   C=$(jq -r .sourceCommit deploys/<label>-<network>-manager.json)
   git diff --stat $C -- contracts/<module> contracts/common Cargo.lock
   ```
5. Find the deployed hash (the `from`) and confirm a DAO really runs it (read-only):
   ```sh
   jq -r .implementations.<module> deploys/<label>-<network>-manager.json
   stellar contract invoke --id <module-address> --network <network> --source-account <any> --send no -- wasm_hash
   ```

## 2. Test the upgrade against the deployed code

1. Unit tests for the change in the module crate (`cargo test -p <module>`).
2. Fetch the **deployed** WASM as a fixture (read-only) and check its hash; record it in
   [`contracts/e2e/fixtures/README.md`](../contracts/e2e/fixtures/README.md):
   ```sh
   stellar contract fetch --wasm-hash <from-hash> --network <network> --out-file contracts/e2e/fixtures/<module>-<version>.wasm
   shasum -a 256 contracts/e2e/fixtures/<module>-<version>.wasm   # must equal <from-hash>
   ```
3. Add e2e upgrade tests that start from the fixture. For a release that also upgrades the Manager, follow
   `contracts/e2e/src/release_0_5_0.rs`, `release_0_6_0.rs` or `release_0_6_1.rs`: each instantiates the deployed Manager from its
   fixture (`contractimport!`, so the old argument types are used before the upgrade) and replays the whole
   rollout. `release_0_6_0.rs` also starts every module from its deployed code, and upgrades a tribe in setup
   directly and a live tribe by two proposals (every module but the Treasury, then the Treasury). `release_0_6_1.rs`
   upgrades the Treasury first, then every other module ("Treasury before Governor").
   Cover at least:
   - setup-window upgrade by the launch admin: state kept (balances, owners, votes, settings), `version()` and
     `wasm_hash()` moved, the new behaviour works, launch still succeeds;
   - live upgrade by proposal through `treasury.execute` with `e.set_auths(&[])` (Treasury's own auth only),
     including a call that needs the new code **in the same proposal** if the UI will offer that;
   - rejections: unapproved target, stale `from`, revoked target;
   - with a storage change: `migrate()` in the same proposal (for the Treasury, a separate `migrate()` call after
     the proposal) and `storage_version()` after.
4. `cargo fmt --all && cargo test --workspace && cargo clippy --workspace --all-targets`.

## 3. Bindings and app

1. `pnpm contracts:bindings`, then rebuild **every** bindings package (the script clears all `dist/` folders):
   ```sh
   for p in $(ls packages | grep bindings); do pnpm --filter "@builder-stellar/$p" build; done
   ```
2. New callable functions: add them to `apps/web/src/lib/proposal-supported-calls.ts` (fail-closed encoder) and,
   if members propose them, a handler in `apps/web/src/lib/proposal-actions` (+ registry, labels, identity/risk).
3. Add a release note in members' words to `apps/web/src/lib/release-notes.ts`
   (`RELEASE_NOTES[module][version]`). Manage → Contract upgrades, the setup checklist and the proposal
   description show it; the registry itself only stores a version and a hash.
4. Features that need the new release must **check the version** and explain the upgrade instead of silently
   misbehaving on old modules: read the module's `version()`, lock the feature below the release, and link to
   Manage → Contract upgrades. (Token 0.2.0 renames and the 0.2.0 comments did this.) Once every deployed
   community runs the release, **delete the check and any old-call fallback** (§6), so the app only carries
   code for releases that are actually live.

## 4. Indexer and read model (if events or views change)

1. New `#[contractevent]` structs are picked up from `contracts/*/src/events.rs` automatically. Also:
   - add the event's topic names to `packages/goldsky/src/decoded-events.script.js` (`test/contract-alignment.test.mjs`
     fails on a struct the decoder does not name, and `test/every-event.test.mjs` runs every struct through the
     decoder and the feed transform);
   - if members should see it, map it in `src/activity-feed.script.js` (kind, title, summary, visibility);
   - `pnpm --filter @builder-stellar/goldsky generate && node --test packages/goldsky/test/*.test.mjs`.
2. View changes: a **new** append-only migration in `db/migrations/` (never edit an applied one; the ledger
   checksums them) plus `db/rollback/<NNNN>_<name>_rollback.sql`. Keep column names and order when replacing a
   view so dependent views survive (`CREATE OR REPLACE VIEW`). Extend
   `packages/goldsky/test/read-model.integration.test.mjs` with a scenario for the new events.
3. Run the full database cycle on a **throwaway local** database (migrate → rollback → migrate + integration):
   ```sh
   createdb -h localhost builder_migration_test
   TEST_DATABASE_URL="postgres://$(whoami)@localhost:5432/builder_migration_test" ./db/test-migrations.sh
   dropdb -h localhost builder_migration_test
   ```
   The role in the URL must be a superuser: the run creates roles and the writer's event trigger
   ([db operations](../db/README.md#verifying-changes)).

Commit all of the above before touching the network.

## 5. Roll out (outward-facing: get sign-off first)

Order matters: indexer first, so the first event from upgraded code is decoded and shown; then the registry;
then each DAO.

1. **Database**: apply the migration and refresh grants.
   ```sh
   DATABASE_URL="$ADMIN_DATABASE_URL" ./db/migrate.sh
   DATABASE_URL="$ADMIN_DATABASE_URL" ./db/grant-permissions.sh
   ```
2. **Goldsky pipeline** (testnet is the Turbo pipeline `builder-stellar-testnet`, the name `pnpm generate`
   writes into `packages/goldsky/pipelines/builder-stellar-events.yaml`): apply it **in place**
   (`cd packages/goldsky && ./scripts/deploy.sh deploy`, i.e. `goldsky turbo apply`).
   No delete or replay is needed when the change only adds events.
3. **Registry** (Manager admin key, `DEPLOY_IDENTITY`, default `<network>-admin`):
   1. Upload, register and approve the path:
      ```sh
      node scripts/upgrade-contract.mjs <module> configs/<network>-<label>-dao.json configs/<network>-manager.json <from-hash>
      ```
      Run it from the pushed release tag with `WASM_DIR=target/wasm-build/<built-commit>/wasm` (default
      `target/wasm32v1-none/release`). Before it sends anything, it refuses a checkout without a release tag
      that `origin` has, uncommitted changes to the build inputs (`contracts/`, `Cargo.*`,
      `rust-toolchain.toml`, `.cargo/`, `docker/wasm-build/`, and `releases/`), contract changes made after
      `releases/hashes.json` was written, and a WASM whose sha256 is not the one that file publishes for the
      module ([reproducible builds](REPRODUCIBLE_BUILDS.md#what-the-upload-script-checks)).
      Argument order for DAO modules is **DAO config, then network config**. The DAO config's `nonce` must
      have an artifact (`deploys/<label>-<network>-dao-<nonce>.json`; each artifact's `.config` is the config
      it was deployed with). For a platform release, pass a **launched** DAO: a DAO still in setup is
      upgraded directly with `DEPLOY_IDENTITY`. It uploads the WASM,
      `register_implementation(<Name>, <release version>, <to-hash>)` (skipped if already registered),
      `approve_upgrade(<from>, <to>)`, then upgrades the DAO named in the DAO config: directly if it is in setup,
      or, if live, writes `deploys/<label>-<network>-dao-<nonce>-<module>-upgrade.json` and prints the
      propose → vote → queue → execute commands (it never submits to the Governor).
   2. Point the app at the release. Manage → Contract upgrades offers `get_latest_implementation(<Name>)`,
      which registration does **not** move:
      ```sh
      stellar contract invoke --id <manager> --network <network> --source-account <admin> -- \
        set_latest_implementation --name <Name> --wasm_hash <to-hash>
      ```
   3. New DAOs: set the factory's current hashes (all seven, unchanged ones repeated; read them with
      `current_implementations` on the Manager or from the deploy record). `claims` is the ClaimMinter's hash:
      ```sh
      stellar contract invoke --id <manager> --network <network> --source-account <admin> -- \
        set_current_implementations --current '{"token":"<h>","metadata":"<h>","auction":"<h>","governor":"<h>","treasury":"<h>","marketplace":"<h>","claims":"<h>"}'
      ```
   4. Every other existing DAO also needs the path from **its** current hash approved (usually the same `from`).
   5. NQG tribes (Manager 0.6.0+): register the NQG vote adapter code and make it the code `create_dao` deploys
      for a tribe that chooses NQG. Run from the same release tag and `WASM_DIR`; it makes the same provenance
      checks, and every step is skipped when already done:
      ```sh
      node scripts/register-nqg-votes.mjs configs/<network>-manager.json
      ```
      The create flow offers NQG once `current_nqg_votes` is set. Each NQG tribe's adapter is deployed with it
      and can't be upgraded: a later NqgVotes release reaches new NQG tribes only.
4. **Each DAO**: once steps 3.1–3.2 are done, communities see the upgrade by themselves: Manage →
   Contract upgrades, a notice on the Manage overview and (for members of launched communities) on Home,
   and in setup the launch checklist. A withdrawn version becomes a required step that blocks launch.
   - In setup: the launch admin clicks **Apply N upgrades** (direct `upgrade` calls, one signature each), or
     uses the script.
   - Live: Manage → Contract upgrades → add the upgrade to the proposal draft (plus any follow-up action that
     needs the new code, e.g. a rename), then propose, vote, queue after `voting_period`, and execute through the
     **Treasury** after `queue_delay` (Governor.execute fails with `UseTreasuryExecute`). A succeeded proposal
     that isn't queued expires 14 days after voting ends; a queued one 14 days after its ETA.
   - The Treasury upgrades itself through its self-call allowlist (`upgrade`, `migrate`); the Governor through an
     ordinary action that calls `governor.upgrade`. Nothing needs syncing afterwards: every module's `version()` looks its current hash up in the Manager
     registry on each read.
   - Manage puts every module upgrade in **one** proposal except the Treasury's, which goes alone: the Treasury
     runs the proposal, so later calls in the same run would still use its old code. The Governor batches safely
     (it has finished with the proposal before the Treasury makes the calls); see
     `comment_modules_upgrade_by_proposal_keeps_live_state` in `contracts/e2e/src/test.rs`.
   - **Turning on the fast track with the Governor upgrade.** A Governor upgrade followed by
     `set_fast_track(Some(...))` works in one proposal: the new code runs from the next call, and the Governor's
     `STORAGE_VERSION` does not change, so no migration is due. A proposal already in flight keeps the normal
     rules. See `one_proposal_upgrades_a_0_6_1_governor_and_turns_the_fast_track_on` in
     `contracts/e2e/src/fast_track.rs`. The app offers the **Change the fast track** action only once the Governor has
     `fast_track`, so from the app it takes two proposals: the upgrade, then the setting. To do it in one, build the
     proposal from the CLI or the bindings.

## 6. Verify

```sh
stellar contract invoke --id <module-address> --network <network> --source-account <any> --send no -- version    # new version
stellar contract invoke --id <module-address> --network <network> --source-account <any> --send no -- wasm_hash  # <to-hash>
```

- Anyone can rebuild the release and compare it with the hash the proposal names:
  `node scripts/verify-wasm.mjs <tag>` ([reproducible builds](REPRODUCIBLE_BUILDS.md#verify-a-release)).
- Read model: `manager.module_versions` shows the new hash/version and `upgrade_count`; the activity feed shows
  "Contract upgraded to version …".
- Exercise the new behaviour once on the upgraded DAO (e.g. rename) and confirm it reaches the app after indexing.
- When every community is on the release, remove the version checks and old-call fallbacks from the app
  (see §3.4) and record each DAO's proposal transactions in the deploy record.
- Report every transaction hash.

## Rolling back

- **Code**: there is no downgrade button. To go back, the Manager admin approves the reverse path
  (`approve_upgrade(<new>, <old>)`; the old hash must not be revoked) and each DAO upgrades again (by proposal
  when live). If storage was migrated, the old code must still read the new layout; otherwise don't roll back.
  Never roll any module back across a layout change. Code with a lower `STORAGE_VERSION` than the stored one
  refuses every state change and has nothing to migrate. The Governor and the Treasury then accept only recovery
  proposals, if they have the recovery path; releases before it (all on `STORAGE_VERSION` 1) have none, and the
  module could no longer run proposals. Any other module stays halted until the DAO upgrades it again by proposal,
  and a ClaimMinter during a drive cannot be upgraded at all until a recovery.
- **Stop further adoption** of a bad release: `revoke_implementation(<to-hash>)`. Revocation blocks new upgrades
  and launches of pending DAOs on that hash; it does not change DAOs already on it. A DAO frozen by an
  assurance drive cannot upgrade away, so revoking a hash it runs ends its drive in refunds, even a `Met` one:
  check the open drives first ([KNOWN_ISSUES KI-25](audit/KNOWN_ISSUES.md#ki-25-revoking-code-a-drive-frozen-dao-runs-ends-the-drive-in-refunds)).
- **Withdraw one path**: `revoke_upgrade(<from>, <to>)` (Manager admin) removes an approval
  (`UpgradeApprovalNotFound`, 7153, if there is none) and emits `UpgradeApprovalRevoked`. Module upgrades,
  `upgrade_manager` and `recover_claims` on that path are then refused. Approving it again records a new approval
  ledger, so the Manager's notice starts over. Use it for a path approved by mistake, such as a rollback to code
  without later fixes.
- **Rolling back to a release before 0.6** also drops the sale gates (`Gate`, `ResaleGate`, `PoolGate`), which
  older code does not read: every gated sale becomes open. Do not approve such a path for a DAO that gates sales.
- **Rolling a Governor back to code without the fast track** removes the gate on cancelling by vote and on
  naming a vetoer: on such code a simple-majority proposal can name a vetoer and, where the code has the veto,
  cancel another proposal. Never approve a
  path from a Governor with the fast track to one without it ([security](SECURITY_MODEL.md#supermajority-fast-track)).
- **Database**: `./db/rollback.sh --steps 1` runs the matching rollback file, after you type the database name.
- Registry records cannot be edited or deleted; a mistaken version string needs a new build (new hash).

## Manager upgrades

`node scripts/upgrade-contract.mjs manager configs/<network>-manager.json <from-hash>` with
`LEGACY_MANAGER_VERSION=<active release>`: registers the old Manager hash if needed, registers and approves the
new one, then calls `upgrade_manager` (Manager admin). The Manager's own upgrade waits out its notice
(`manager.upgrade_delay()` ledgers after the approval, D39): on the first run the script approves and prints the
ledger from which the upgrade may run; rerun it then. The notice has bounds ([SECURITY_MODEL.md § Upgrade path
and migrations](SECURITY_MODEL.md#upgrade-path-and-migrations)); the constructor (`upgradeDelayLedgers`) and
`set_upgrade_delay` refuse anything outside them (`InvalidUpgradeDelay`, 7152). The same latest-only rule applies
(`UpgradeNotLatest`, 7131): the script announces the hash as latest for `Manager` first. Upgrade the Manager **before** modules whenever
module upgrades rely on new Manager reads (the script checks `get_implementation_version` exists).

A Manager release that changes a `create_dao` argument type (for example `GovernanceConfig.vote_source`,
`docs/designs/governance-adapter.md` §9) breaks old web clients against the new Manager and the reverse. Pause the
factory (`pause_factory`) across the Manager upgrade and the matching web deploy, then unpause.

**Treasury before Governor.** From the release that adds the Treasury's `check_actions`, the Governor calls it
at `propose`, so a proposal the Treasury would always refuse fails before the vote. A Governor on that release
skips the check while the Treasury still runs an older release (the call fails with a host error, which the
Governor ignores), so such a proposal can still pass and then fail at `execute`, as before. Upgrade the Treasury
first, in its own proposal, then the Governor with the other modules, so the check applies from the Governor's
upgrade on. The other order is safe, with no check until the Treasury proposal executes.

## Module upgrades (Auction, Marketplace, ClaimMinter)

Modules are per DAO, so they upgrade exactly like the core contracts: the Manager admin registers and approves
the path, and each DAO upgrades its own module, directly in setup or by proposal once live. There is no shared
contract whose upgrade reaches every DAO (the shared Minter was removed by
[membership-models](designs/membership-models.md)). The ClaimMinter's implementation name is `ClaimMinter` and
its crate is `contracts/minter`; the script's module name is `claims`:

```sh
node scripts/upgrade-contract.mjs claims configs/<network>-<label>-dao.json configs/<network>-manager.json <from-hash>
```

A module added after creation (`create_module`) is not in the DAO artifact; pass its address in
`MODULE_ADDRESS`.

The Marketplace and the ClaimMinter keep the Manager under their own instance key (`Manager`, written by the
constructor). `upgrade`, `migrate` (Marketplace), `recovery_upgrade` (ClaimMinter) and `version` read that key and
the admin, never the whole config, so a later release that changes the config layout can still be upgraded to
and away from. A contract deployed before the key falls back to its config; a release that changes the config
layout must keep the old config readable for those, or add the key in its `migrate`. A module registered from outside the Manager upgrades however its own code allows; the
registry only vouches for Manager-approved hashes.

**Failed assurance drives.** An open drive freezes its DAO's upgrades (every admin is the Treasury, which can't
act before launch). If a drive fails and the ClaimMinter's refund code is broken, the launch admin recorded in
`PendingDao` runs `manager.recover_claims(token, from_hash, to_hash)` to move that DAO's ClaimMinter to a hash
registered as `ClaimMinter` (`InvalidImplementationName` otherwise). It works only once the drive has failed and
never on a live module, and emits `ClaimsRecovered`. The ClaimMinter's `recovery_upgrade` checks the same rule
itself (an assurance list, a passed deadline with the Token not Live, and more than seven days since the
deadline: `NotAssurance`, `NotFailed`, `RecoveryTooEarly`, 7832), whatever the Manager's code. The Manager admin
registers the fix, approves the path from the running hash and announces the fix as latest for `ClaimMinter`
(`set_latest_implementation`; otherwise `UpgradeNotLatest`, 7131). The upgrade then waits out the Manager's notice
after the later of the approval and the announcement (`upgrade_delay()` ledgers, never less than seven days of
ledgers), and the same notice in seconds (five per ledger, never less than seven days) after the drive's deadline
(`UpgradeDelayNotElapsed`, 7130 until then). Announcing the fix as
latest also offers it to every DAO's ClaimMinter, so release it as an ordinary ClaimMinter version
(SECURITY_MODEL, Assurance launch). A recovery to a release with a newer layout is followed by anyone calling
the ClaimMinter's `migrate()` (no authorisation needed); refunds wait for it.

**Opening a drive.** `open_assurance` refuses a ClaimMinter that runs anything other than the current `claims`
implementation (`set_current_implementations`) or the hash announced as latest for `ClaimMinter` at least
`upgrade_delay()` ledgers ago (`DriveCodeNotAllowed`, 7148). A pending DAO whose launch admin upgraded the
ClaimMinter in Setup to another release must move it to one of those before the drive. When a ClaimMinter release
is published, set it current with the other hashes, or announce it as latest a notice before any drive needs it.

**Module custody (Token).** From the Token release that adds `ModuleCustodyClosed` (7224), a token reaches a
non-voting module only when the module makes the call: the Auction's own mint, the Marketplace's `list` pull and
pool `restock`. The Auction and Marketplace need no upgrade for it. Upgrading a DAO's Token does not move tokens
someone sent to a module directly before the upgrade: a removal still needs `recover_token` for those. A module
from outside the Manager that expects tokens sent to it, such as a vault or a contract wallet registered as
non-voting custody, must pull them with `transfer_from` after the upgrade. Proposals and scripts that send a
Treasury token straight to a module fail; list it through the Marketplace instead.

**Removing the Marketplace.** From the Marketplace release in which `return_listing` skips a token with no listing,
a seller who cancels a listing that a removal proposal names can no longer make it fail. On an older Marketplace
the proposal still reverts with `ListingNotFound` (7705) there, so upgrade the Marketplace before removing it, or
draft the removal again without that listing. Either way, pause the market in an earlier proposal when members
may still list: a listing made before the removal's own `pause` runs is not among those it returns.

## Approving upgrade paths for DAO modules

DAO modules keep directional approvals (`approve_upgrade(from, to)`) and no latest-only rule, because a DAO's
own proposal is its notice and a migration may have to pass through intermediate versions. The rule for the
Manager admin: **approve only the paths the `migrate` code supports.** Approve v1 → v2 and v2 → v3 when v3's
`migrate` assumes the v2 layout; approve v1 → v3 directly only when v3's `migrate` handles the v1 layout. A DAO
two releases behind then chains the steps: one proposal can carry `upgrade(v1, v2)`, `migrate()`,
`upgrade(v2, v3)`, `migrate()` for any module except the Treasury, whose own upgrade goes alone, one step per
proposal, each followed by a separate `treasury.migrate()` call (e2e
`dao_module_chains_two_upgrades_in_one_proposal`). Never approve a Governor or Treasury path to a lower
`STORAGE_VERSION` (see Rolling back). `migrate()` refuses a no-op (`NothingToMigrate`), so include
it only for steps that change the storage version. Do not leave one out between two layout-changing upgrades: the
stored layout is then two steps behind, and the second `migrate()` refuses it (`MigrationUnsupported`, 7014)
unless that release uses `migrate_steps`. `approve_upgrade` refuses a path from a hash to itself
(`InvalidUpgradePath`), and an approval can be withdrawn with `revoke_upgrade`.
