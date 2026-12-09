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

Token, Auction, Treasury, Marketplace, and ClaimMinter need no fixture: at release 0.5.0 production ran exactly the
release commit's build of them. `release_build_matches_production_and_dev` checks that hash by hash on that commit,
together with the three 0.5.0 hashes. Bytes depend on the compiler and the build platform, so that test is ignored by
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

## dev.tribes.build, release 0.6.1

Release 0.6.0 as dev.tribes.build runs it since 2026-12-04, for `src/release_0_6_1.rs`, which upgrades them in
place the way `docs/plans/release-dev-contracts-0.6.1.md` does on the dev Manager (`CDZOPJBW…26RTYY`). Copied
from the pinned container build of `da46bbc0` (tag `contracts-0.6.0`), whose hashes are the ones registered on
the dev Manager (`deploys/dev-release-0.6.0/post-release-state.json`). `fixtures_are_dev_0_6_0_code` checks each
file against its hash.

| File | Contract | Version | Hash (sha256 = Soroban wasm hash) |
| --- | --- | --- | --- |
| `manager-0.6.0-76937cc1.wasm` | Manager | 0.6.0 | `76937cc1129cf550b586e12e835435f5d7c2fdeec2115a0159a4d37db655fe5a` |
| `token-0.6.0-72ac91a5.wasm` | Token | 0.6.0 | `72ac91a5d085eab8d60f572fae6458d6caf982aaa075613b73d473247e230764` |
| `metadata-0.6.0-a4c31285.wasm` | Metadata | 0.6.0 | `a4c31285cb7515eb32eaa3dfe09e5a4f487b963247952639085cf1abb5f0f0be` |
| `auction-0.6.0-47ddb3c6.wasm` | Auction | 0.6.0 | `47ddb3c6d0f39a3be7ec749371564abd095d529174272b9a945dd8a47d2d5c23` |
| `governor-0.6.0-4e9764a2.wasm` | Governor | 0.6.0 | `4e9764a2b36b31e74b2f7920128c18df1bb66a05e664016c192bf1d4aa907c86` |
| `treasury-0.6.0-82311b3d.wasm` | Treasury | 0.6.0 | `82311b3d8ded93da1ab6433fb8fece9a4e986e770c1c5be926abcf6286453330` |
| `marketplace-0.6.0-2cd443ff.wasm` | Marketplace | 0.6.0 | `2cd443ffe6346f01ba81868c78f8bdfee0f9a0d565199e07a0057bf690a63c1c` |
| `minter-0.6.0-fe90c5a5.wasm` | ClaimMinter | 0.6.0 | `fe90c5a51fa89eb03859fcd3d6a5bdb512de5d98a8fd23083a76353bb60e3a6d` |
| `nqg_votes-0.6.0-d4c94eef.wasm` | NqgVotes | 0.6.0 | `d4c94eef15c537a937aa51427b528f4450509973e38bf0e73291e8df735d077c` |

## dev.tribes.build and tribes.build, release 0.6.1

Fetched from testnet on 4 December 2026 for `src/release_0_7_0.rs`, which upgrades them in place the way
`docs/plans/release-dev-contracts-0.7.0.md` does. `src/fast_track.rs` also upgrades the 0.6.1 Governor to turn the fast track on. Both Managers run exactly this code since release 2: the
container build of `contracts-0.6.1`, the hashes in `releases/hashes.json` at that tag.
`fixtures_are_0_6_1_code` checks each file against its hash.

| File | Module | Version | Hash (sha256 = Soroban wasm hash) |
| --- | --- | --- | --- |
| `manager-0.6.1-13fa94e6.wasm` | Manager | 0.6.1 | `13fa94e61265905515d3ff536caa8948e12a58c752d56e3c25b7a5dc2aef12ed` |
| `token-0.6.1-ca37741e.wasm` | Token | 0.6.1 | `ca37741e20ed324d68d33558a5ac44e5bc6b2567568f054f47b27ef7dcd70709` |
| `metadata-0.6.1-0880ffb2.wasm` | Metadata | 0.6.1 | `0880ffb206db9691190d4dce32df8d25be2802c09ba4ac64ba57f63cdc6cfba4` |
| `auction-0.6.1-548fadae.wasm` | Auction | 0.6.1 | `548fadaef25c6253aa81a30bcf84e5afed5559a70cbbce8852bd0cb13ab949af` |
| `governor-0.6.1-0772f78c.wasm` | Governor | 0.6.1 | `0772f78cf8487408abffde6b219426d2b21b8afbdcdbd152352f355780c1412e` |
| `treasury-0.6.1-6397f978.wasm` | Treasury | 0.6.1 | `6397f9785489058ee247c42185d5b5e0c1665f4494ef30173f187bf157e543b1` |
| `marketplace-0.6.1-3894b40a.wasm` | Marketplace | 0.6.1 | `3894b40a522dfef9c28eba4768f8884aba0e2e8a69395a6a9cb72372516b1670` |
| `minter-0.6.1-08a4d295.wasm` | ClaimMinter | 0.6.1 | `08a4d295eb73aee547c03d9ad4f6e192307aa8bb168f7d97b58b3e386cbb30e1` |
| `nqg_votes-0.6.1-51183a4e.wasm` | NqgVotes | 0.6.1 | `51183a4e2ddaedf336deb5fd53aaa48852cdd4223146931513a27b8dbcd19795` |

## dev.tribes.build, release 0.7.0

Fetched from testnet for `src/release_0_8_0.rs`, which upgrades them in place the way
`docs/plans/release-dev-contracts-0.8.0.md` does on the dev Manager (`CDZOPJBW…26RTYY`). The dev Manager runs
exactly this code since release 0.7.0: the container build of `contracts-0.7.0`, the hashes in
`releases/hashes.json` at that tag. Release 0.8.0 changes only the Manager, the Governor, and NqgVotes; the
other six modules keep this code. `fixtures_are_0_7_0_code` checks each file against its hash.

| File | Module | Version | Hash (sha256 = Soroban wasm hash) |
| --- | --- | --- | --- |
| `manager-0.7.0-71213cf3.wasm` | Manager | 0.7.0 | `71213cf34f7b4827619af6e17a59cba1f3d49f810ce5a8d0fdee04f09e967cd0` |
| `token-0.7.0-8e322954.wasm` | Token | 0.7.0 | `8e3229542125fea9a4378b04496712a7a4beb792072bb55f335b2dc58f10a380` |
| `metadata-0.7.0-48c3c1f9.wasm` | Metadata | 0.7.0 | `48c3c1f9a09106c5c2fc686621e65dddb36012580ad8b88ff1c1623c9c747117` |
| `auction-0.7.0-11c369e7.wasm` | Auction | 0.7.0 | `11c369e7f90c1e10f81629f9155cf0551f704c536dfe7848771dc8eb742a4627` |
| `governor-0.7.0-d59ccab1.wasm` | Governor | 0.7.0 | `d59ccab1f593385dcaaca4976d23071d0fd3e54fbd550eb70643ea858a4263d9` |
| `treasury-0.7.0-af69ea96.wasm` | Treasury | 0.7.0 | `af69ea96c2f6d72c7d399d31f1802517a4b3430dc657603598fd7fcfeb7df920` |
| `marketplace-0.7.0-59ca48fc.wasm` | Marketplace | 0.7.0 | `59ca48fc620d1665550bdf261397bfd766556f6f1cf9966ef5b8371539d5fcaa` |
| `minter-0.7.0-727f8ddf.wasm` | ClaimMinter | 0.7.0 | `727f8ddf7569998319553109415569c369d761b025eed213c69db3b20e169534` |
| `nqg_votes-0.7.0-60a0c929.wasm` | NqgVotes | 0.7.0 | `60a0c9298b065a57f57bf02c4a2681b9e1e058a95c9bf61bd101931f3f3d4998` |

## Governor 0.8.0 from older builds

`src/release_0_8_0_paths.rs` reuses the 0.4.0, 0.6.0, and 0.6.1 fixtures above, with no new files, to prove the
Governor upgrades in place to 0.8.0 from each earlier build, not only from 0.7.0. Each test creates a tribe on the
Manager and seven modules of one release (for `governor-0.4.0-41ad48e8.wasm`, production's Manager
`manager-0.4.0-f5b32ab1.wasm` and Metadata `metadata-0.4.0-44a0c4b6.wasm` with the dev Manager's other 0.4.0 modules,
which production ran byte for byte), then upgrades its Manager through each later Manager fixture in turn to this
checkout's build, with a short notice. `nqg_votes-0.6.1-51183a4e.wasm` is the adapter of the NQG tribe created on
0.6.1. `path_fixtures_are_the_released_code` checks the Managers, Governors, and adapter it adds against their
hashes.

## Recovery releases (test-only, never deployed)

Built from `fix/governance-hardening` (the recovery-path change on top of `3b7130c`) for
`src/governance.rs`, which upgrades a live tribe to a release whose migration always fails and then
recovers by proposal. Each is that branch's Governor or Treasury with `STORAGE_VERSION = 2`; the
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
