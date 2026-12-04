# Upgrade fixtures

Released module code, byte for byte, for e2e tests that upgrade *from* what is actually deployed
rather than from a local rebuild.

The 0.1.0 fixtures were removed with the storage-diet release (`docs/STORAGE_DIET.md`), which shipped
as one fresh testnet redeploy: the old token and Manager no longer match the current launch
interface, and no deployed DAO runs them. Before an in-place upgrade, capture the deployed code
here:

```sh
stellar contract fetch --wasm-hash <hash> --network testnet --out-file contracts/e2e/fixtures/<module>-<version>.wasm
shasum -a 256 contracts/e2e/fixtures/<module>-<version>.wasm   # must equal <hash>
```

Record each file in a table below with its module, version, hash, and source.

## Production (tribes.build), release 0.5.0

Fetched from testnet on 21 November 2026 for `src/release_0_5_0.rs`, which upgrades them in place the way
`docs/plans/release-main-1.md` does on the production Manager (`CCLBJAC5…EK72ZD`).

| File | Module | Version | Hash (sha256 = Soroban wasm hash) | Source |
| --- | --- | --- | --- | --- |
| `manager-0.4.0-f5b32ab1.wasm` | Manager | 0.4.0 | `f5b32ab19f0817a563606c9a88ab290da05871a8bf21e006fb408406659e69c1` | `deploys/builder-testnet-manager.json`, commit `c20c822` |
| `governor-0.4.0-41ad48e8.wasm` | Governor | 0.4.0 | `41ad48e8fdbe4a4229ce7821fd207c1c7d06033a24e6bfa09efeb74a02b054dd` | same |
| `metadata-0.4.0-44a0c4b6.wasm` | Metadata | 0.4.0 | `44a0c4b673638b70ce8d8e9554db7903c208d00047c5e732db015b9942e62efb` | same |

Token, Auction, Treasury, Marketplace, and ClaimMinter need no fixture: production runs exactly this
checkout's build of them. `release_build_matches_production_and_dev` checks that hash by hash, together
with the three 0.5.0 hashes. Bytes depend on the compiler and the build platform, so that test is ignored by
default: run it with `--include-ignored` on a native build on macOS on Apple silicon with rustc 1.95.0 and
stellar-cli 28.0.0, the platform and toolchain release 0.5.0 was built with
([reproducible builds](../../../docs/REPRODUCIBLE_BUILDS.md#the-deployed-code-release-050)).

## dev.tribes.build, release 0.6.0

Fetched from testnet on 2026-11-25 for `src/release_0_6_0.rs`, which upgrades them in place the way
`docs/plans/release-dev-contracts-0.6.0.md` does on the dev Manager (`CDZOPJBW…26RTYY`). The dev Manager
records every one of them as 0.4.0. `fixtures_are_dev_code` checks each file against its hash.

| File | Module | Version | Hash (sha256 = Soroban wasm hash) | Source |
| --- | --- | --- | --- | --- |
| `manager-0.4.0-ab1d0d17.wasm` | Manager | 0.4.0 | `ab1d0d172f65f47cdcb2e11391e34745a65ec9635f735df9e9a06289ffb7d853` | `deploys/dev-testnet-manager.json`, commit `185983e` |
| `token-0.4.0-3f36abc9.wasm` | Token | 0.4.0 | `3f36abc90cf93a136549ecbf63d90f1665e2db85e1dad3191d7d030fb90f4f2d` | same |
| `metadata-0.4.0-a378c228.wasm` | Metadata | 0.4.0 | `a378c2282e883327a3a919e70280033cc87e0279b6be5c924ccbd035a57370da` | same |
| `auction-0.4.0-8130c851.wasm` | Auction | 0.4.0 | `8130c8518553071a4d2798a9a7eef99dd334638349917719429452ea0bc0b7ff` | same |
| `governor-0.4.0-8bc3a922.wasm` | Governor | 0.4.0 | `8bc3a9223bb083f4d91bd342becd89f9b35acec40da76e7def89deac44465807` | same |
| `treasury-0.4.0-597a9e04.wasm` | Treasury | 0.4.0 | `597a9e042d3ddc0d42ef3b5b4434711696e52426b2dab60822cd9c5acf13903d` | same |
| `marketplace-0.4.0-f28ebc99.wasm` | Marketplace | 0.4.0 | `f28ebc99593a7ccfdce250a3ed49013b5feeb9917de931a3d89db4f34e2e4bb4` | same |
| `minter-0.4.0-e1c18db9.wasm` | ClaimMinter | 0.4.0 | `e1c18db983f8f9d1fcddf05ec1aeb142690fd576533aa532d4b179eb7c6079aa` | same |

These are also the hashes of release 0.5.0 on tribes.build: it registers this Manager, Governor and
Metadata under the label 0.5.0, and production already ran the other five (`src/release_0_5_0.rs`).
Release 0.6.0 is built in the pinned container, so its hashes come from `releases/hashes.json`, not
from a native build ([reproducible builds](../../../docs/REPRODUCIBLE_BUILDS.md)).

## Recovery releases (test-only, never deployed)

Built from `fix/governance-hardening` (the recovery-path change on top of `3b7130c`) for
`src/governance.rs`, which upgrades a live tribe to a release whose migration always fails and then
recovers by proposal. Each is this checkout's Governor or Treasury with `STORAGE_VERSION = 2`; the
"broken" ones also panic at the end of `migrate` (Treasury: `do_migrate`):

```rust
common::upgrade::migrate(e, STORAGE_VERSION);
panic!("recovery fixture: this migration always fails");
```

Build: apply the change above to `contracts/{governor,treasury}/src`, then
`stellar contract build --package <module> --out-dir <dir>`, and revert the change.

| File | Module | Storage version | `migrate` | Hash (sha256) |
| --- | --- | --- | --- | --- |
| `governor-recovery-broken.wasm` | Governor | 2 | always fails | `22984b7b6be498724fbf1959b65434628934e3c2f8178581512ddc98a8afe599` |
| `governor-recovery-fixed.wasm` | Governor | 2 | works | `0bdd3267bef65efcc3281953bb75e04d2a2396cece9d5ea078bd4ae3169406de` |
| `treasury-recovery-broken.wasm` | Treasury | 2 | always fails | `a2b9ca357bf8c1f63b62119eeac8bfedffa0c0630d5227b4f10d333fb01a7d0c` |
| `treasury-recovery-fixed.wasm` | Treasury | 2 | works | `afba127044fb89efb342b2e6b8c635d1d72bba5469f8fa1dad3e0c66e914dc22` |

Rebuild them when the recovery path or the layout gates change in either contract (`is_recovery`, and
the checks in `propose`, `cast_vote`, `queue`, `consume`, and `execute`): the stuck module runs the fixture's
code, not this checkout's.
