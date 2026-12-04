# OpenZeppelin Stellar Contracts pin

The contracts use OpenZeppelin's [`stellar-contracts`](https://github.com/OpenZeppelin/stellar-contracts)
at the tagged release `v0.8.0`, commit `ddc327eb92d63709436da3a8455f641c2d5476c5` (`tag = "v0.8.0"` in
[`Cargo.toml`](../Cargo.toml); `Cargo.lock` records the full commit), with soroban-sdk 28.0.0, which
`v0.8.0` requires. Contracts 0.7.0 are the first built with it
([dev release plan](plans/release-dev-contracts-0.7.0.md)). Contracts up to 0.6.1, which both networks
ran on 4 December 2026, were built at the untagged commit `fbfde38` with soroban-sdk 27.0.6.

This page records what the contracts use, how `v0.8.0` differs from `fbfde38`, which OpenZeppelin audits
cover it, and why it is outside the audit scope. The comparison of `fbfde38` with the earlier tags was
checked on 25 November 2026, and the move to `v0.8.0` on 4 December 2026, by reading the diffs.

## What the contracts use

| Crate | Module | Used by | What is used |
| --- | --- | --- | --- |
| `stellar-governance` | `governor` | Governor | `ProposalState`, `GovernorError` codes, `MAX_DESCRIPTION_LENGTH`, `GovernorStorageKey::ProposalVote`, and the module's storage functions |
| `stellar-governance` | `votes` | Token | `delegate`, `transfer_voting_units`, `get_delegate`, `emit_delegate_changed`, the `Votes` trait, `VotesStorageKey`, and the checkpoint functions (`get_voting_units` only in tests) |
| `stellar-tokens` | `non_fungible` | Token | `Base::name`, `Base::symbol`, `Base::mint` (`Base::sequential_mint` before `v0.8.0`), `Base::approve_for_all`, `NFTStorageKey::Owner`, `MAX_NAME_LEN`, `NonFungibleTokenError::NonExistentToken` |
| `stellar-contract-utils` | `pausable` | Auction | `Pausable` |
| `stellar-macros` | `when_paused`, `when_not_paused` | Auction | the two attribute macros |
| `stellar-access` | none | none | Declared in `contracts/manager/Cargo.toml` but not used by its source |

## Where `fbfde38` sat

`fbfde38` ("fix error doc links (#831)", 14 August 2026) has workspace version 0.7.1 and requires
soroban-sdk 27.0.2 with `experimental_spec_shaking_v2`. Contracts up to 0.6.1 used soroban-sdk 27.0.6.

| Tag | Commit | soroban-sdk | Relation to `fbfde38` | Modules the contracts use, compared with `fbfde38` |
| --- | --- | --- | --- | --- |
| `v0.7.1` | `3f81125` | ^25.3.0 | Ancestor | `governor`: change A. `non_fungible`: change B. `votes`: one word of a doc comment. `pausable` and macros: identical |
| `v0.7.2` | `a9c4216` | ^26.1.0 | Release branch | As `v0.7.1` |
| `v0.7.3` | `252b35f` | ^26.1.0 | Release branch; its 5 extra commits change only `accounts` | As `v0.7.1` |
| `v0.8.0-rc.3` | `4114bb8` | ^26.1.0 | Ancestor, 37 commits earlier | `governor`: change A. `votes`: one doc line. `non_fungible`: docs and tests only. `pausable` and macros: identical |
| `v0.8.0` | `ddc327e` | 28.0.0 | Contains `fbfde38`, 49 commits later | `governor`: every `GovernorError` code renumbered from 5000–5023 to 4200–4223; logic and storage keys unchanged. `non_fungible`: `Base::sequential_mint` renamed `Base::mint`, the old `Base::mint` renamed `mint_with_id`, `get_approved` panics for a missing token, and new composition types; storage keys, events and error codes unchanged. `votes`: one doc line. `pausable` and macros: identical |

**Change A**, commit `5eeff6a` ("fix 0 voting period (#835)"). At `fbfde38`, `set_voting_period`
rejects 0 with `GovernorError::InvalidVotingPeriod` (5023). The earlier tags have neither the check
nor the variant. The Governor here checks the voting period itself (at least 300 seconds, error 7505)
before every call, so behaviour on chain is the same; the contract spec and the generated bindings
would lose variant 5023.

**Change B**, commit `8609475` ("apply fix for approve_for_all (#695)"). At `fbfde38`,
`Base::approve_for_all` rejects a `live_until_ledger` above the network's maximum with
`InvalidLiveUntilLedger`. The `v0.7.x` tags do not. The Token passes the value straight through, so
this is a behaviour difference.

Other differences are in modules the contracts do not use: `access` (tests and comments), the
`confidential` token, the `non_fungible` extensions, and development dependencies.

The crates are on crates.io at 0.7.1 (soroban-sdk ^25.3.0), 0.7.2 and 0.7.3 (^26.1.0), and 0.8.0
(^28.0.0). No release requires soroban-sdk 27, and no release candidate is published.

## Decision: move to `v0.8.0` (contracts 0.7.0)

Until 0.6.1 the pin stayed at `fbfde38`: no tag both worked with soroban-sdk 27 and matched `fbfde38` in
the modules used. `v0.8.0` is the first tag that contains `fbfde38`, so moving to it drops nothing the
contracts relied on, and it is tagged and audited. It needs soroban-sdk 28, so contracts 0.7.0 move both
together. What changed for the contracts:

- **Token:** mints with `Base::mint` (the renamed `Base::sequential_mint`; same storage, events and
  errors). `get_approved` now panics for a missing token itself; the Token already checked the owner first.
- **Governor:** the library's `GovernorError` codes are 4200–4223, not 5000–5023. The Governor tests, the
  generated bindings, the code ranges in `contracts/common/src/error.rs`, and the error tables follow. The
  web shows the same message for either code, because a tribe keeps the old numbering until it upgrades
  its Governor. Codes 5000–5006 are now OpenZeppelin's `fee-abstraction` module, which the contracts do not
  use.
- **soroban-sdk 28:** spec shaking is always on (the `experimental_spec_shaking_v2` feature is gone);
  `deploy_contract` and `update_current_contract` replace `deploy_v2` and `update_current_contract_wasm`;
  an event field that is `None` is left out of the event's data, so `AuctionSettled` and `ListOpened` opt
  out with `sparse = false`, and OpenZeppelin's `DelegateChanged` leaves out `from_delegate` on a first
  delegation; a `contracttype` struct tolerates missing `Option` fields and extra fields when read; and
  each natively registered test contract has its own code hash.
- **Storage keys:** unchanged in every module the contracts use (`NFTStorageKey`,
  `NFTSequentialStorageKey`, `VotesStorageKey`, `GovernorStorageKey`, and the pausable key), so a 0.6.1
  module upgrades in place with no migration. `contracts/e2e/src/release_0_7_0.rs` replays the upgrade.

The move changes every contract hash, so it ships as contract release 0.7.0 with new
`releases/hashes.json`.

## Audit coverage

OpenZeppelin publishes its audits in the repository's `audits/` folder. Checked on 25 November 2026
by reading the reports and `git diff` over the folders of the modules the contracts use (`governor`,
`votes`, `non_fungible`, `pausable`, and the macros).

- **v0.7.0 audit** (`audits/Stellar Contracts Library v0.7.0 Audit.pdf`): a diff audit of HEAD
  `239a2a7` (`v0.7.0-rc.1`) against base `82f9711` (`v0.6.0`). The report adds that the fixes for its
  findings were all merged at commit `d55dd37`, and names the pull request for each fix. `239a2a7` and
  `d55dd37` are both ancestors of `fbfde38`.
- **v0.8.0 audit** (`audits/Stellar Contracts Library v0.8.0 Audit.pdf`, added in `v0.8.0`): a diff
  audit of the changes "between base snapshot fbfde38 and target snapshot a5bd8cb", and a second range
  from `9c5e279` to `2128f11`. It reviews changes made after `fbfde38`; the governor and
  `non_fungible` storage files are in its scope.

### Changes the reports do not name

From `239a2a7` to `d55dd37`, the modules the contracts use change in the fix pull requests the
v0.7.0 report names (the governor's dynamic quorum, queueing, the `vote_snapshot` rename, and the
quorum fixes), and in four other commits:

- `684bb89` re-exports the governor's storage functions from its module. No behaviour changes.
- `20981b1` reformats one `match` arm in `votes`. No behaviour changes.
- `b20a206` adds `#[contracttrait]` to the `Pausable` trait. The Auction's
  `#[contractimpl(contracttrait)] impl Pausable` relies on it to export the trait's functions.
- `96a2152` hashes a proposal description with `to_bytes` instead of `to_xdr`, in the governor's
  `propose` and `cancel` and in the trait's default `get_proposal_id`. The Governor here overrides
  `propose` and `cancel` and hashes descriptions with `to_bytes` itself; it uses the default
  `get_proposal_id`.

From `d55dd37` to `fbfde38`, leaving out doc comments, tests, READMEs, and Cargo metadata, the only
source changes in those modules are change A and change B above. Both make the module reject more
inputs. `votes`, `pausable`, and the macros have no code change in that range. The `non_fungible`
extensions that changed (burnable, consecutive, royalties) are not used.

### From `fbfde38` to `v0.8.0`

The v0.8.0 report's ranges end at `a5bd8cb` and `2128f11`. After them, the modules the contracts use change
in `5ffda91` (#911, the mint rename) and `256943c` (#944, `get_approved`), which the report names as fixes
for its findings; in `d88d5ed` (#938), which `9cfddbb` (#948) reverts; in `6127315` (#932, documentation,
also named); and in `d075db5` (#928), which renumbers the error codes across packages and which the report
does not name. #928 changes only the numbers. The internal audit of contracts 0.7.0 diffed the modules the contracts use between `fbfde38` and `ddc327e` again and found the same ([report](audit/AUDIT_0.7.0.md#checks-after-the-dependency-move)).

## Decision: the OpenZeppelin modules are out of the audit scope

The audit package in [`docs/audit/`](audit/README.md), which the project would hand an audit firm, targets
contracts 0.7.0, not `contracts-0.6.0` (decided 5 December 2026), but only once every fix from the internal
audit of 0.7.0 is merged into `dev` and `releases/hashes.json` and `docs/audit/SCOPE.md` are rebuilt after
them. No firm is engaged yet. OpenZeppelin `v0.8.0` and soroban-sdk 28 stay outside the scope as libraries:
`v0.8.0` is OpenZeppelin's own tagged and audited release, and the project relies on OpenZeppelin's
published audits for the modules' own code. What is in scope is this repository's contracts at 0.7.0,
including how they use those modules and the SDK: how the Governor, Token, and Auction call the modules and
the checks they add around them, such as the Governor's own voting-period check, and how the contracts
handle the soroban-sdk 28 behaviour changes (struct unpacking, event packing, the `deploy_contract` and
`update_current_contract` calls, and protocol 28's executable references;
[internal audit 0.7.0](audit/AUDIT_0.7.0.md#checks-after-the-dependency-move)).

Freeze blockers: every finding the [internal audit 0.7.0](audit/AUDIT_0.7.0.md) marks to be fixed in the
code, until its fix is merged into `dev`:

- NQG-01 (Medium), [pull request 210](https://github.com/BuilderOSS/builder-stellar/pull/210);
- GOV-01 and MKT-01 (Low), GOV-02, TOK-01 and SDK-02 (Informational),
  [pull request 212](https://github.com/BuilderOSS/builder-stellar/pull/212);
- any follow-up those pull requests' reviews raise.

The other findings are accepted and documented, so they block nothing.

The freeze itself (`audit-<n>-freeze`) is tagged only when a firm is engaged, at the commit current then
([audit package](audit/README.md#for-the-project-team)). The changes listed above are the ones the published reports do not name.
