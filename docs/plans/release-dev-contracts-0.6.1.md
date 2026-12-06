# Release plan: contracts 0.6.1 on dev.tribes.build

Status: **phases 1 to 6 done: 1 to 5 on 2026-12-04, and the NQG tribe's launch and vote on 2026-12-05.** The Manager runs 0.6.1, the seven modules and NqgVotes 0.6.1 are current, and every dev tribe has an approved path from 0.4.0 and 0.6.0 (`deploys/dev-release-0.6.1/post-release-state.json`). The one 0.4.1 module (e2e-w16's Metadata) has none. Contracts 0.6.1 are the fixes from the security audit of `contracts-0.6.0`
(#168, merged into `dev` on 2026-12-04; `docs/audit/README.md` "Audit 0.6.0 fixes"). dev.tribes.build runs 0.6.0 since 2026-12-04
(`docs/plans/release-dev-contracts-0.6.0.md`). tribes.build gets 0.6.1 with release 2
(`docs/plans/release-main-2.md`), straight from 0.5.0, so 0.6.0 is never registered there. Every step marked
**(approval)** is outward-facing and waits for an explicit go-ahead at the time it runs.

## What ships

Every contract changes, from dev's 0.6.0 code (`deploys/dev-release-0.6.0/post-release-state.json`):

| Contract    | dev today (0.6.0) | Main changes                                                                                                                                                                                                                                                                                                                                                       |
| ----------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Manager     | `76937cc1…`       | `open_assurance` runs the launch checks. The upgrade notice is at most 30 days, and at least 7 on the public network. `revoke_upgrade` withdraws an upgrade approval. Recovering a failed drive's ClaimMinter emits `ClaimsRecovered`. An NQG tribe's drive must end more than a day after the NQG wait while no scores are active (7154). New errors 7152 to 7154 |
| Governor    | `4e9764a2…`       | `propose` asks the Treasury to check each action (`check_actions`). No cancel after a vote. A description ending in `#proposer=` must name the proposer (7519). The Treasury can't vote or propose. Quorum at most 50%. `HasVoted` lives for the whole voting period                                                                                               |
| Treasury    | `82311b3d…`       | `check_actions`. A Governor on 0.6.1 skips the check until the Treasury is upgraded (KI-30)                                                                                                                                                                                                                                                                        |
| Token       | `72ac91a5…`       | Modules frozen while a drive is open (7225). The Treasury can't be a module (7226) or a delegate, nor can a non-voting custody module. Custody-to-custody transfers. Safe text for name and symbol. `MetadataHookFailed`                                                                                                                                           |
| Auction     | `47ddb3c6…`       | No cap on late-bid extensions. Time buffer at least 60 seconds                                                                                                                                                                                                                                                                                                     |
| Marketplace | `2cd443ff…`       | Listings at most 180 days. The Manager under its own key                                                                                                                                                                                                                                                                                                           |
| ClaimMinter | `fe90c5a5…`       | Checks for itself that a drive failed, and that 7 days passed for refunds, before a recovery upgrade (7832, 7833). Free lists frozen during a drive (7834). The Manager and the assurance deadline under their own keys. Open-list expiries tracked for the renewal sweep                                                                                          |
| Metadata    | `a4c31285…`       | Safe text, `http(s)` renderer and `ipfs://` artwork folder                                                                                                                                                                                                                                                                                                         |
| NqgVotes    | `d4c94eef…`       | Activation delay bounds, source switch always possible, vote reads gated by membership, `prune`, pre-launch restaging, one storage entry per checkpoint (`checkpoint`, `checkpoint_count` replace `checkpoints`)                                                                                                                                                   |

**No storage layout changes:** every module stays on storage version 1, so there is no `migrate()` step. The
new instance keys (the Manager, the assurance deadline, the list expiries) fall back to the stored config when
absent. **No Manager argument change:** `create_dao` takes the same arguments as 0.6.0.

**Stricter limits.** Stored values above the new limits (quorum, the auction time buffer, an NQG delay) stay
as they are; a proposal that changes one must fit the new bounds. Listings made before the upgrade keep their
end date.

**The app is already on `dev`** (#168) and works with 0.6.0 contracts and with tribes that stay on 0.6.0 modules:
it detects the new NQG functions and skips them on a 0.6.0 adapter, and applies the stricter limits in its
forms. Two differences: Manage hides "Cancel proposal" once anyone has voted, even on a 0.6.0 Governor; and the
platform page's "Withdraw approval" (`revoke_upgrade`) fails until the Manager runs 0.6.1 (dev after phase 5,
production after release 2).

**NQG tribes already created** keep their 0.6.0 adapter, which can't be upgraded. New NQG tribes get 0.6.1.

## Decisions

1. **Version 0.6.1** for all nine contracts in `releases/contracts.json`: a fix release with no storage or
   Manager argument change (decided 2026-12-04).
2. **Announce every module as latest and set all seven current**, and NqgVotes current for new NQG tribes.
3. **Proof tribe:** upgrade a launched dev tribe already on 0.6.0, by proposal.

## Phase 1: prepare (this PR)

1. All nine contracts set to 0.6.1 in `releases/contracts.json`. Members' release notes in
   `apps/web/src/lib/release-notes.ts`, and the changelog.
2. dev's deployed 0.6.0 WASM in `contracts/e2e/fixtures/`, and `contracts/e2e/src/release_0_6_1.rs` replaying
   the release against it: the Manager upgrade after its notice, all seven modules approved from their 0.6.0
   hashes, a live tribe upgrading by proposal (the Treasury alone first, then every other module), the new
   checks working afterwards, and a new token-weighted and NQG tribe on 0.6.1.
3. The release built in the pinned container (`node scripts/build-wasm.mjs --write-hashes`), and
   `releases/hashes.json` committed.

## Phase 2: tag (approval)

Push `contracts-0.6.1` on this PR's head commit once it and the audit PR are reviewed and green. The Contract
release build workflow must rebuild it to `releases/hashes.json`.

## Phase 3: record the dev Manager's state (read-only)

Before any upgrade: `version`, `wasm_hash`, `current_implementations`, the latest pointers,
`current_nqg_votes`, `upgrade_delay`, and every dev tribe's module versions, saved to
`deploys/dev-release-0.6.1/pre-release-state.json`.

## Phase 4: indexer (approval)

Regenerate and apply the dev pipeline in place for the new events (`UpgradeApprovalRevoked`,
`ClaimsRecovered`, `EpochPruned`, `MetadataHookFailed`), from `packages/goldsky`:
`GOLDSKY_ENV_FILE=dev.env ./scripts/deploy.sh deploy`. No database migration.

## Phase 5: contracts on the dev Manager (testnet-admin, each step an **approval**)

All runs from the `contracts-0.6.1` tag, with `WASM_DIR=target/wasm-build/<built-commit>/wasm`.

1. Manager 0.6.1, first run: uploads, registers, approves and announces, and prints the ledger the notice
   ends (720 ledgers, the 0.6.0 Manager's notice):
   `LEGACY_MANAGER_VERSION=0.6.0 DEPLOY_IDENTITY=testnet-admin node scripts/upgrade-contract.mjs manager configs/testnet-dev-manager.json 76937cc1129cf550b586e12e835435f5d7c2fdeec2115a0159a4d37db655fe5a`
2. After the notice, the second run (the same command) upgrades the Manager. This PR merges into `dev`
   before or after; it adds only release notes, docs and the rehearsal. Tribe creation keeps working throughout.
3. Each module from its 0.6.0 hash, and again from its 0.4.0 hash: every dev tribe still runs 0.4.0
   (`pre-release-state.json`), since no tribe upgraded to 0.6.0, so both paths are approved. Each run uses a
   launched dev tribe's config; the script uploads, registers and approves, and writes a proposal payload, but
   sends nothing to the tribe. `release_0_6_0.rs` rehearses 0.4.0 to this code, `release_0_6_1.rs` 0.6.0 to it.
4. `set_latest_implementation` for all seven, then `set_current_implementations` with the seven 0.6.1 hashes.
5. NqgVotes: `DEPLOY_IDENTITY=testnet-admin node scripts/register-nqg-votes.mjs configs/testnet-dev-manager.json`.
6. Verify read-only and record `deploys/dev-release-0.6.1/post-release-state.json`.

## Phase 6: prove it on dev.tribes.build

1. Manage → Contract upgrades on a dev tribe lists the 0.6.1 upgrades with their release notes.
2. The proof tribe upgrades by proposal: the Treasury alone first, then every other module, so the Governor's
   new proposal check applies from its upgrade on (`docs/CONTRACT_UPGRADES.md`, "Treasury before Governor").
3. Afterwards: a proposal the Treasury can't run is refused at `propose`; a quorum above 50% is refused.
4. Create one token-weighted tribe and one NQG tribe on 0.6.1.

## Phase 6 record (2026-12-04)

| Step | Result |
| --- | --- |
| 1 | Manage → Contract upgrades on `e2e-w09-2` lists six upgrades, each 0.4.0 → 0.6.1, with every release note in between (0.5.0 where there is one, 0.6.0 and 0.6.1) |
| 2 | `e2e-w09` (signed by `e2e-w09-founder`, with the payloads in `deploys/dev-release-0.6.1/`). The Treasury alone, proposal `239f2f9e…`: propose [`ea0ee4d7`](https://stellar.expert/explorer/testnet/tx/ea0ee4d78b09337f5df4efd7066af1b231b8cc0d2f7acdb4ed69e82674886d9a), vote [`5bf583ae`](https://stellar.expert/explorer/testnet/tx/5bf583aeffc067ef6e1ad38d442b40ee87d81adac5b1c6486df0171d0b6cbb72), queue [`4764e2b8`](https://stellar.expert/explorer/testnet/tx/4764e2b8855cabbc74091e6049e2f5307176516321f64c03059daad1af3582f9), execute [`802c2354`](https://stellar.expert/explorer/testnet/tx/802c2354e32a2c74c5d7a5417353cc909650ad782400b9c6c9d6e5b4e689f0ff). Then the token, Governor, auction, market, and metadata in one proposal, `f8c6837c…`: propose [`47df51be`](https://stellar.expert/explorer/testnet/tx/47df51bea9508a1992f3a6faffd61eb1901af14c1d24c0590bb18c60ca3fe6ff), vote [`84961926`](https://stellar.expert/explorer/testnet/tx/84961926bebb075d83822509090ab8afbe3151e46d0cff3b521d072ede23276a), queue [`db5ef7d3`](https://stellar.expert/explorer/testnet/tx/db5ef7d352c0db0cce075ae88a3ffe0c735611981cbd46e29079680ad14132e7), execute [`29d30bb6`](https://stellar.expert/explorer/testnet/tx/29d30bb68751d5f98930301030d19b775257f1a4c08a7477da1b803fb52570ff). All six modules report 0.6.1 and storage version 1. `e2e-w09` has no claims module: the claims payload targets `e2e-w03-drive-ready-301`'s |
| 3 | Simulated as `e2e-w09-founder`, nothing sent. A proposal for the Treasury's `transfer_ownership` is refused at `propose` with 7602 (`UnknownSelfCall`) and the proposal count stays at 33. `set_quorum_bps` 5001 fails with 7503 (`InvalidQuorumBps`); 5000 succeeds |
| 4 | `release-061-token` (`configs/release-0.6.1-token-dao.json`, `deploys/dev-testnet-dao-61001.json`), by `testnet-dev`: create [`07909991`](https://stellar.expert/explorer/testnet/tx/07909991a8da91a4cde5b1ae3c9c4fdd98909a49dff107486d24e5ea78dccaf6), launch [`7e5d3022`](https://stellar.expert/explorer/testnet/tx/7e5d30229fe9c6ffffa393e26f21efe526921696913001f67e46eb75c84ec858). Every module reports 0.6.1 and the slug resolves. `release-061-nqg` (`configs/release-0.6.1-nqg-dao.json`, `deploys/dev-testnet-dao-61002.json`), by `testnet-dev` with the NQG demo's four members and source `CBRY35HK…`: create [`e3c1eb73`](https://stellar.expert/explorer/testnet/tx/e3c1eb733c44580c614ec41a0fef5ce9ad55f446cc88d2bc14c7e334491304ee), with the release hashes for its modules and NqgVotes 0.6.1 (`51183a4e…`) for adapter `CDPSZHVS…UFPGB`. The keeper opened and staged epoch 1 ([`ea5e5ea3`](https://stellar.expert/explorer/testnet/tx/ea5e5ea394c7e2d9e554fb9556935ac8c9170d23901b00ec670219482b46b257), [`2e8054f0`](https://stellar.expert/explorer/testnet/tx/2e8054f00657bb67a0d4094b956090f2af3712ad886d7c3700d5beedad10d45d)); it activates at 2026-12-05 09:32 UTC |
| NQG tribe | 2026-12-05: epoch 1 (NQG round 2, 4 members, 481.2 in total) activated [`18ee3c96…`](https://stellar.expert/explorer/testnet/tx/18ee3c960e9aa949ffa81eb23d05ae0913e1c985eaad6795c94aeb94f507a0df); `release-061-nqg` launched [`290a5c60…`](https://stellar.expert/explorer/testnet/tx/290a5c6085fa76dfd0bbb9193cd026192f58005bf9df62b4243981f7a078e1d6). Proposal `0d230d94…` (voting delay to its current 300, no change): proposed [`8eb01bbb…`](https://stellar.expert/explorer/testnet/tx/8eb01bbb7582d22e43e43e01d0899c029a0f0fb8e9850a78f589e23af2389413) with quorum 48.12 (10% of the NQG total); testnet-dev voted for with weight 233.0 [`dbef1b35…`](https://stellar.expert/explorer/testnet/tx/dbef1b35da2c59c5f2760da1820321c23384ce02f8d0cfccf1c20048053eb0d3) and alice with 126.2 [`dfc3b844…`](https://stellar.expert/explorer/testnet/tx/dfc3b844f02fb829f9e1aeb0cd085013521fd71f5f7baf6968b2ba67fce1cae7), each their NQG score; queued [`b21a4032…`](https://stellar.expert/explorer/testnet/tx/b21a4032d25da955e2db84b637153a0a5ef8a959dc53aa8c37b6d7cb2d9b789f) and executed [`4f785b01…`](https://stellar.expert/explorer/testnet/tx/4f785b01ea7b6b09db7de93332b2f0f7ffdae69c2d59a894ffba59d10b59af89) at 11:32 UTC. An earlier proposal (`bae78406…`) was defeated with no votes when the script misread its state; it changed nothing. In the app (#183): Voting rules shows "Voting power comes from NQG round 2, copied in 1 day ago." and "Up to date", and member profiles show the same note. The home page's membership card shows it once a wallet is connected, not to a visitor without one |

## Rollback

| Failure                                        | Response                                                                                                                                       |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Manager upgrade fails before `upgrade_manager` | Nothing changed on chain. Fix, then retry                                                                                                      |
| Manager misbehaves after the upgrade           | Approve the reverse path to `76937cc1…` and upgrade back (no storage change)                                                                   |
| A bad module release                           | `set_latest_implementation` back to the 0.6.0 hash, then `revoke_implementation` the 0.6.1 hash. Tribes already on it upgrade back by proposal |
| A bad NqgVotes release                         | `set_current_nqg_votes` back to `d4c94eef…` and `revoke_implementation` the 0.6.1 hash                                                         |
| Indexer problem                                | Reapply the previous pipeline from `dev`'s history                                                                                             |
