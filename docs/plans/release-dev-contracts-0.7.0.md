# Release plan: contracts 0.7.0 on dev.tribes.build

Status: **phases 1 to 5 done on 5 December 2026: the dev Manager runs 0.7.0, with every module path approved and NqgVotes 0.7.0 current. Phase 6 (proving it on dev.tribes.build) is next.** Contracts 0.7.0 move OpenZeppelin
`stellar-contracts` from the untagged commit `fbfde38` to the tagged, audited `v0.8.0` (`ddc327e`), and
soroban-sdk from 27.0.6 to 28.0.0, which `v0.8.0` requires ([OpenZeppelin pin](../OPENZEPPELIN_PIN.md)).
dev.tribes.build and tribes.build both run 0.6.1 since 4 December 2026
(`docs/plans/release-dev-contracts-0.6.1.md`, `docs/plans/release-main-2.md`), byte for byte the same code.
tribes.build gets 0.7.0 with a later release promotion, from 0.6.1, with its own plan. Every step marked
**(approval)** is outward-facing and waits for an explicit go-ahead at the time it runs.

## The audit (decided 5 December 2026)

`TODOS.md` made this move depend on the external audit, unless the audit was rescoped to `v0.8.0`. The user
decided on 5 December 2026: **the audit package targets 0.7.0, not 0.6.0, but only once every fix from the
internal 0.7.0 audit is merged.** No audit firm is engaged; `docs/audit/` is the package the project would hand
one. OpenZeppelin `v0.8.0` and soroban-sdk 28 stay out of its scope as libraries, since `v0.8.0` is
OpenZeppelin's own tagged and audited release. In scope are this repository's contracts at 0.7.0, including
how they use the library and the soroban-sdk 28 behaviour changes
([OpenZeppelin pin](../OPENZEPPELIN_PIN.md#decision-the-openzeppelin-modules-are-out-of-the-audit-scope)).

Freeze blockers: every finding the [internal audit 0.7.0](../audit/AUDIT_0.7.0.md) marks to be fixed in the
code, until its fix is merged into `dev`:

- NQG-01 (Medium), [pull request 210](https://github.com/BuilderOSS/builder-stellar/pull/210);
- GOV-01 and MKT-01 (Low), GOV-02, TOK-01 and SDK-02 (Informational),
  [pull request 212](https://github.com/BuilderOSS/builder-stellar/pull/212);
- any follow-up those pull requests' reviews raise.

The other findings are accepted and documented, so they block nothing.

The order:

1. Merge the internal audit's fixes (the blockers above).
2. Rebuild `releases/hashes.json` and `docs/audit/SCOPE.md` in the container on the merged `dev`, after the
   fixes, and run the suite. Done on `5b8d86bf` (the hashes below).
3. Tag that commit `contracts-0.7.0` (phase 2, **approval**).
4. Then phases 3 to 6 on chain, each step with the user's go-ahead.

The audit freeze (`audit-<n>-freeze`, [audit package](../audit/README.md#for-the-project-team)) is not a step of
this release: it is tagged only when a firm is engaged, at the commit current then.

### The internal audit (5 December 2026)

An internal audit of this release ran before the tag ([report](../audit/AUDIT_0.7.0.md)): no Critical or High finding, one Medium and five Low, none from the dependency move itself. The fixes change the Governor, Token, Marketplace, and NqgVotes hashes, so they land before the tag:

1. Merge [pull request 210](https://github.com/BuilderOSS/builder-stellar/pull/210) (NqgVotes, NQG-01) and [pull request 212](https://github.com/BuilderOSS/builder-stellar/pull/212) (Governor, Token, Marketplace).
2. Rebuild in the container on the merged `dev` (`node scripts/build-wasm.mjs --write-hashes`), commit `releases/hashes.json`, and update the hashes in "What ships" below and in `apps/web` and `contracts/e2e` wherever they are quoted. Regenerate `docs/audit/SCOPE.md` on the same commit (`node scripts/audit-scope.mjs`; it still describes 0.6.1). The fix pull requests leave both files alone so they do not conflict.
3. Run the full suite on that commit, then tag (phase 2).


## What ships

Every contract changes hash, because every one is rebuilt with soroban-sdk 28. From the 0.6.1 code
(`releases/hashes.json` at `contracts-0.6.1`):

| Contract    | dev and production today (0.6.1) | Changes                                                                                                                                                                       |
| ----------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manager     | `13fa94e6…`                      | soroban-sdk 28: deploys modules and adapters with `deploy_contract` and upgrades itself with `update_current_contract` (the same host functions as before)                     |
| Governor    | `0772f78c…`                      | OpenZeppelin's `GovernorError` codes move from 5000–5023 to 4200–4223. Logic and storage keys are unchanged                                                                 |
| Token       | `ca37741e…`                      | Mints with OpenZeppelin's `Base::mint` (renamed from `Base::sequential_mint`; same storage, events and errors). `DelegateChanged` omits `from_delegate` when there was none |
| Auction     | `548fadae…`                      | soroban-sdk 28. `AuctionSettled` keeps publishing `winner` when it is empty (`sparse = false`)                                                                              |
| Treasury    | `6397f978…`                      | soroban-sdk 28                                                                                                                                                                |
| Marketplace | `3894b40a…`                      | soroban-sdk 28                                                                                                                                                                |
| ClaimMinter | `08a4d295…`                      | soroban-sdk 28. `ListOpened` keeps publishing `assurance` when it is empty (`sparse = false`)                                                                               |
| Metadata    | `0880ffb2…`                      | soroban-sdk 28                                                                                                                                                                |
| NqgVotes    | `51183a4e…`                      | soroban-sdk 28                                                                                                                                                                |

The container build of `dev` with the internal audit's fixes (`5b8d86bf`, `releases/hashes.json`) gives:

| Contract    | 0.7.0 (container build)                                            | Bytes  |
| ----------- | ------------------------------------------------------------------ | ------ |
| Manager     | `71213cf34f7b4827619af6e17a59cba1f3d49f810ce5a8d0fdee04f09e967cd0` | 93,570 |
| Governor    | `d59ccab1f593385dcaaca4976d23071d0fd3e54fbd550eb70643ea858a4263d9` | 52,746 |
| Token       | `8e3229542125fea9a4378b04496712a7a4beb792072bb55f335b2dc58f10a380` | 60,751 |
| Auction     | `11c369e7f90c1e10f81629f9155cf0551f704c536dfe7848771dc8eb742a4627` | 45,800 |
| Treasury    | `af69ea96c2f6d72c7d399d31f1802517a4b3430dc657603598fd7fcfeb7df920` | 18,961 |
| Marketplace | `59ca48fc620d1665550bdf261397bfd766556f6f1cf9966ef5b8371539d5fcaa` | 55,037 |
| ClaimMinter | `727f8ddf7569998319553109415569c369d761b025eed213c69db3b20e169534` | 41,249 |
| Metadata    | `48c3c1f9a09106c5c2fc686621e65dddb36012580ad8b88ff1c1623c9c747117` | 43,496 |
| NqgVotes    | `60a0c9298b065a57f57bf02c4a2681b9e1e058a95c9bf61bd101931f3f3d4998` | 30,910 |

Before the audit fixes the build gave Governor `8073ec5f…`, Token `8976f78b…`, Marketplace `41b4efc3…`, and
NqgVotes `588d43bb…`; the other five are unchanged.

**No storage layout changes:** every module stays on storage version 1, so there is no `migrate()` step.
**No Manager argument change:** `create_dao` takes the same arguments as 0.6.1. The contract interfaces
(function names and argument types) are unchanged; only the Governor's library error codes move.

**soroban-sdk 28 behaviour to know** (its migration guide, `soroban-sdk` `_migrating`, v27 to v28):

- An event field that is empty (`None`) is left out of the event's data instead of being written as void.
  Our two events with optional fields opt out (`sparse = false`), so their data is unchanged. OpenZeppelin's
  `DelegateChanged` leaves out `from_delegate` on a first delegation; the indexer and the activity feed
  already read a missing field as empty (`pick`, `->>` in the views).
- A `contracttype` struct read from storage or an argument tolerates missing `Option` fields and ignores
  extra fields. Every struct the contracts store is written by the same release that reads it.
- Each natively registered test contract has its own code hash. Only tests change (the Manager's tests
  register each mock's code).

**The app on `dev`** shows the same message for a Governor library error in either numbering, so tribes
still on a 0.6.1 Governor and tribes on 0.7.0 read the same text. The bindings carry the new codes.

**NQG tribes already created** keep their 0.6.1 adapter, which can't be upgraded. New NQG tribes get 0.7.0.

## Decisions

1. **Version 0.7.0** for all nine contracts in `releases/contracts.json`: a dependency release with an error
   code change, no storage or Manager argument change.
2. **Announce every module as latest and set all seven current**, and NqgVotes current for new NQG tribes.
3. **Proof tribe:** upgrade a launched dev tribe already on 0.6.1, by proposal.
4. **One approved path per module, from 0.6.1.** Tribes still on 0.4.0 or 0.6.0 upgrade to 0.6.1 first, or
   the operator approves their direct path in phase 5 (`scripts/upgrade-contract.mjs` with the older hash).

## Phase 1: prepare (this PR)

1. OpenZeppelin `v0.8.0` and soroban-sdk 28 in `Cargo.toml` and `Cargo.lock`, the code and tests that follow,
   and the Governor bindings and the web's error messages for the new codes.
2. All nine contracts set to 0.7.0 in `releases/contracts.json`. Members' release notes in
   `apps/web/src/lib/release-notes.ts`, and the changelog.
3. The 0.6.1 WASM both networks run in `contracts/e2e/fixtures/`, and `contracts/e2e/src/release_0_7_0.rs`
   replaying the release against it: the Manager upgrade after its notice, all seven modules approved from
   their 0.6.1 hashes, a tribe in setup upgrading and minting on the new Token, a live tribe upgrading by
   proposal (the Treasury alone first, then every other module) with a proposal made on 0.6.1 queued and run
   after the Governor's upgrade, the new error numbering, a 0.6.1 NQG tribe keeping its adapter, and a new
   token-weighted and NQG tribe on 0.7.0.
4. The release built in the pinned container (`node scripts/build-wasm.mjs --write-hashes`), and
   `releases/hashes.json` committed.

## Phase 2: tag (approval)

Only after every freeze blocker in [the audit](#the-audit-decided-5-december-2026) is merged and the hashes and
`SCOPE.md` are rebuilt after them: push `contracts-0.7.0` on that commit once it is reviewed and green. The Contract release build workflow must rebuild it to `releases/hashes.json`.

### Phase 2 record (2026-12-05)

| Step | Result |
|---|---|
| Freeze blockers | NQG-01 (#210), GOV-01, MKT-01, GOV-02, TOK-01, and SDK-02 (#212) merged into `dev`, and the report (#213) |
| Hashes and scope | #215: `releases/hashes.json` from a container build, and `docs/audit/SCOPE.md` regenerated, with `--check` passing |
| Tag | `contracts-0.7.0` (annotated, `86b4a2d3…`) on `08a505b1`, #215's merge commit, with the user's go-ahead |
| Release build | [Contract release build](https://github.com/BuilderOSS/builder-stellar/actions/runs/47459303839): the native and pinned-container rebuilds both match `releases/hashes.json` |

## Phase 3: record the dev Manager's state (read-only)

Before any upgrade: `version`, `wasm_hash`, `current_implementations`, the latest pointers,
`current_nqg_votes`, `upgrade_delay`, and every dev tribe's module versions, saved to
`deploys/dev-release-0.7.0/pre-release-state.json`.

## Phase 4: indexer

No new events and no decoder change: nothing to apply. Check after phase 6 that a first delegation on a
0.7.0 Token shows in the activity feed (its `DelegateChanged` has no `from_delegate`).

## Phase 5: contracts on the dev Manager (testnet-admin, each step an **approval**)

All runs from the `contracts-0.7.0` tag, with `WASM_DIR=target/wasm-build/<built-commit>/wasm`.

1. Manager 0.7.0, first run: uploads, registers, approves and announces, and prints the ledger the notice
   ends (720 ledgers):
   `DEPLOY_IDENTITY=testnet-admin node scripts/upgrade-contract.mjs manager configs/testnet-dev-manager.json 13fa94e61265905515d3ff536caa8948e12a58c752d56e3c25b7a5dc2aef12ed`
2. After the notice, the second run (the same command) upgrades the Manager. Tribe creation keeps working
   throughout.
3. Each module from its 0.6.1 hash, using a launched dev tribe's config; the script uploads, registers and
   approves, and writes a proposal payload, but sends nothing to the tribe. For tribes still on 0.4.0 or
   0.6.0 (`pre-release-state.json`), approve those paths too, as release 0.6.1 did.
4. `set_latest_implementation` for all seven, then `set_current_implementations` with the seven 0.7.0 hashes.
5. NqgVotes: `DEPLOY_IDENTITY=testnet-admin node scripts/register-nqg-votes.mjs configs/testnet-dev-manager.json`.
6. Verify read-only and record `deploys/dev-release-0.7.0/post-release-state.json`.

### Phase 3 and 5 record (2026-12-05)

| Step | Result |
|---|---|
| Phase 3 | `deploys/dev-release-0.7.0/pre-release-state.json`: Manager 0.6.1 `13fa94e6…`; 62 tribes, with 295 modules on 0.4.0, 1 on 0.4.1 (e2e-w16's Metadata, no path), and 21 on 0.6.1 |
| Build | `node scripts/build-wasm.mjs contracts-0.7.0` in the pinned container: all nine hashes match `releases/hashes.json`. `WASM_DIR` is its `wasm/` folder |
| Manager | First run approved at ledger 6082015, notice to 6082736. Second run at about 02:22 UTC: `version` `0.7.0`, `wasm_hash` `71213cf3…`, storage version 1; tribes still resolve by slug. The script needs `LEGACY_MANAGER_VERSION` (here 0.6.1) on every Manager run: it registers the running hash under it, and skips that when it is registered |
| Module paths | 14 approved. From 0.6.1: Token, Metadata, Auction, Governor, Treasury, and Marketplace through e2e-w09 (all on 0.6.1), and the ClaimMinter by a direct `approve_upgrade` (`08a4d295…` → `727f8ddf…`, ledger 6082813), since no dev tribe has a 0.6.1 ClaimMinter. From 0.4.0: all seven, with `MODULE_ADDRESS` set to a module that runs it. Payloads in `deploys/dev-release-0.7.0/` |
| Pointers | `latest_pointer` for the seven modules and `current_implementations` are the 0.7.0 hashes |
| NqgVotes | 0.7.0 `60a0c929…` registered and current |
| Record | `deploys/dev-release-0.7.0/post-release-state.json`. Tribes keep their code until they vote to upgrade |
| Cost | About 1,250 testnet XLM in total, nearly all for extending the newly uploaded code for 170 days |

## Phase 6: prove it on dev.tribes.build

1. Manage → Contract upgrades on a dev tribe lists the 0.7.0 upgrades with their release notes.
2. The proof tribe upgrades by proposal: the Treasury alone first, then every other module.
3. Afterwards: a second vote on a proposal fails with 4216, and the app shows "You have already voted on
   this proposal. (code 4216)". A membership mints (a claim or an auction settlement).
4. Create one token-weighted tribe and one NQG tribe on 0.7.0.

## Rollback

| Failure                                        | Response                                                                                                                                       |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Manager upgrade fails before `upgrade_manager` | Nothing changed on chain. Fix, then retry                                                                                                      |
| Manager misbehaves after the upgrade           | Approve the reverse path to `13fa94e6…` and upgrade back (no storage change)                                                                   |
| A bad module release                           | `set_latest_implementation` back to the 0.6.1 hash, then `revoke_implementation` the 0.7.0 hash. Tribes already on it upgrade back by proposal |
| A bad NqgVotes release                         | `set_current_nqg_votes` back to `51183a4e…` and `revoke_implementation` the 0.7.0 hash                                                         |
