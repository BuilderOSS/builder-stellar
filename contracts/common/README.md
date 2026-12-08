# common

Library-only crate shared by the DAO module contracts, the Manager, and the NQG vote adapter. It exports no `#[contract]` in normal builds.

| Module | Purpose |
| --- | --- |
| `admin` | The single admin model: `init`, `admin`, `require_admin`, `handoff`, and `handoff_once`. The admin is the launch admin during setup and the Treasury after `launch`; `handoff` emits `AdminChanged { old_admin, new_admin }`, and `handoff_once` moves nothing when the Treasury is already the admin (an assurance drive hands off before `launch`). There is no transfer, two-step handover, or renounce. |
| `lifecycle` | The `Live` instance flag: `is_live`, `require_live` (`NotLive`), `require_setup`, and `mark_live` (`AlreadyLive` on a second call). |
| `upgrade` | `init` records `CurrentHash` and `StorageVersion`. `version(manager)` looks `CurrentHash` up in the Manager registry on every read; nothing is stored or synced. `apply` checks the current hash and Manager approval, emits `Upgraded` with the registry version, and swaps the WASM. `migrate(code_storage_version)` moves the layout one step (`NothingToMigrate` unless older, `MigrationUnsupported` if more than one step older) and emits `Migrated`; `migrate_steps` runs one rewrite per step for code that supports several older layouts. `is_current_layout` backs the storage-layout gate (see [Migrations](#migrations)). The Manager's upgrade notice is here too (`delay`, `set_delay`, and `notice_passed`): `MAX_UPGRADE_DELAY`, `RECOMMENDED_UPGRADE_DELAY`, `min_delay`, and `is_valid_delay` bound it ([upgrade path](../../docs/SECURITY_MODEL.md#upgrade-path-and-migrations)); a longer notice applies at once, a shorter one only after the notice in force has passed (`UpgradeDelayChanged`). `apply_checked_by_manager` performs the ClaimMinter's recovery upgrade. |
| `ttl` | Shared TTL policy: `extend_instance` (the instance to 170 days below 60, and the contract code to 4 days below 2), `extend_persistent` (to the network cap below 30 days), and `extend_persistent_for` (explicit values). See [TTL maintenance](../../docs/TTL_ECONOMICS.md). |
| `modules` | The Token's module registry types (`ModuleEntry`, `MintGrant`, `TokenSettings`, `AssuranceTerms`, `AssuranceState`, and `RenewalPage`), the built-in kinds (`auction`, `marketplace`, `claims`, `circle`, and `custom_<name>`), and `MAX_MODULES` (16). |
| `clients` | Typed `#[contractclient]` traits for cross-contract calls (no linked exports). |
| `merkle` | The `builder-stellar-merkle-v1` rules shared by the ClaimMinter's claim lists and the sale gates: `leaf_hash`, `node_hash`, `verify` (at most `MAX_PROOF_LEN`, 32, siblings), and `is_valid_tree_uri` (`ipfs://`, at most 256 bytes). An allowlist leaf is `(address, 1)` (`ALLOWLIST_LEAF_AMOUNT`). [`test-vectors/merkle-v1.json`](../minter/test-vectors/merkle-v1.json) pins the format. |
| `gate` | `SaleGate` (`Open`, `Holders`, `Allowlist { root, tree_uri }`): who may bid in an Auction, buy from a pool, or buy a resale. `check` returns `NotAHolder` or `NotOnAllowlist`; each contract maps them to its own error codes ([private sales](../../docs/designs/private-sales.md)). |
| `fast_track` | The supermajority fast track's shared type and bounds, used by the Manager at creation and the Governor at every change ([design](../../docs/designs/supermajority-fast-track.md)): `FastTrack { threshold_bps, voting_delay, voting_period, queue_delay, early_decision }`, `FAST_TRACK_MIN_BPS` (5,001), `FAST_QUEUE_DELAY_MIN` (3,600 s), and `check`, which returns a `FastTrackFault` (`Threshold` or `Timing`) when the threshold is outside 5,001–10,000 bps, the voting delay or period is outside the governance timing bounds, or the queue delay is outside `FAST_QUEUE_DELAY_MIN` to 30 days. |
| `error` | `CommonError` (block 7000) and `error::codes`, the error-code block of every crate. |

The crate root also holds the parameter bounds the Manager and each module validate against: governance timing (300 s ..= 30 days), auction duration and time buffer, `MIN_RESERVE_PRICE`, `BPS_DENOMINATOR`, `MAX_FEE_BPS` (2,500 = 25%), `MAX_QUORUM_BPS`, `MIN_NQG_ACTIVATION_DELAY` and `MAX_NQG_ACTIVATION_DELAY`, `MAX_STRING_LENGTH` (256), `MIN_RECOVERY_REFUND_WINDOW` (7 days in seconds, the refund time after a failed drive's deadline before a recovery upgrade; the Manager and the ClaimMinter re-export it under the same name), and the `batch_mint` event budget: `batch_mint_fits(tokens, recipients)` checks `BATCH_MINT_BYTES_PER_TOKEN` (300) × tokens + `BATCH_MINT_BYTES_PER_RECIPIENT` (450) × recipients ≤ `BATCH_MINT_EVENT_BUDGET` (13,500), about 82% of the 16 KiB per-transaction event limit; `MAX_BATCH_MINT` (43, one recipient) and `MAX_BATCH_RECIPIENTS` (18, one token each) are derived from it.

A proposal runs all its actions in one `treasury.execute`, under the same event limit. `EXECUTION_EVENT_BUDGET` (15,500) bounds that whole execution: the Governor's `propose` estimates it with `execution_event_bytes` and refuses a proposal above it.

`ns` wraps every storage key the protocol owns as `("builder", key)`, so a module key cannot address the same slot as an OpenZeppelin key with the same variant name.

## Migrations

Each module declares `STORAGE_VERSION` (1 today) and records it at construction. A release that changes a storage layout bumps the constant and performs its data rewrite in the module's `migrate`, after calling `upgrade::migrate`. `migrate` is admin-gated in every module except the Governor, the Treasury, the ClaimMinter, and the Manager, where anyone may call it. A governance upgrade proposal runs `upgrade` then `migrate` as consecutive actions. The Treasury is the exception: it runs a proposal on the code it started with, so its `migrate` is a separate call after the upgrade proposal has executed.

Every module and the Manager check `is_current_layout` and refuse state changes with their own `StorageVersionMismatch` while the stored layout differs from the code's. `upgrade`, `migrate`, and the views stay outside that gate. The Governor and the Treasury also still run a recovery proposal (only `upgrade` and `migrate` calls on the Governor or its Treasury), so a release whose migration fails can be replaced by fixed code.

## Error codes

Every project error code is unique across contracts. `error::codes` assigns each crate a block of 100, outside every OpenZeppelin range; the blocks are listed in [SECURITY_MODEL.md § Error codes](../../docs/SECURITY_MODEL.md#error-codes). This crate's block is 7000.

Each crate numbers from `block + 1`. A `common` unit test and the e2e test `error_codes_are_unique_per_crate_block` enforce the blocks.

Run `cargo test -p common` from the repository root.

## `testutils` feature

`testutils` exports `MockManager`, a `#[contract]`, plus test helpers (TTL and ledger helpers, `empty_wasm`, and storage-key shape checks). Enable it only through `[dev-dependencies]`:

```toml
[dev-dependencies]
common = { path = "../common", features = ["testutils"] }
```

Never enable it in `[dependencies]`, or the mock contract's exports end up in a deployable WASM.

## `testdata/empty.wasm`

A minimal valid Soroban module: the 8-byte wasm header (`\0asm\1\0\0\0`) followed by a single custom section `contractenvmetav0` copied byte-for-byte from a built contract. `upload_contract_wasm` in the test host rejects modules without that section. To regenerate after an SDK bump, extract the `contractenvmetav0` custom section from `target/wasm32v1-none/release/treasury.wasm` and write header + `0x00` + `<section length>` + section payload.
