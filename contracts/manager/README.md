# Manager contract

Platform implementation registry and deterministic DAO factory: four core contracts plus the modules each DAO asks for ([design §2](../../docs/designs/membership-models.md)). It keeps a permanent registry of claimed slugs but is otherwise not an on-chain DAO directory, and it holds no authority over a DAO after launch.

## Factory

`predict_addresses(creator, nonce)` returns the Token, Metadata, Governor and Treasury addresses and the address each module kind would get. `create_dao(params)` accepts deployer, `u64` nonce, launch admin, and initial Token/Metadata/Governance configuration with the requested `slug` and `modules: Vec<ModuleSpec>` (`Auction(AuctionConfig)`, `Marketplace(MarketplaceConfig)`, `Claims(ClaimsConfig { payment_asset })`). Every module is optional and each kind appears at most once (`InvalidModules`). `token_settings` sets the Token's membership switches, and `transfer_agents` names kinds from `modules` whose module becomes a transfer agent at creation (`UnknownAgentKind`, 7143, for a kind not created or named twice; [design](../../docs/designs/locked-tokens.md)). Deployer and launch admin both authorize (one auth when identical).

Creation validates the factory state (`FactoryPaused`), current implementations and configuration (shared bounds from `common`; quorum at most 50%, `InvalidQuorumBps`; auction time buffer one minute to one day, `InvalidTimeBuffer`, which `create_module` also checks; an NQG adapter's activation delay at least one day more than the Governor's voting delay, voting period and queue delay together, and at most 30 days, `InvalidNqgConfig`; marketplace fee at most 25%, `InvalidFee`; every module's payment asset a Stellar Asset Contract, `InvalidPaymentAsset`, 7146, which `create_module` also checks), deploys the core contracts and each module (wired through constructors), registers every module on the Token (Auction and Marketplace non-voting), emits `DaoCreated` with addresses (a module the DAO lacks is `None`), hashes and the requested slug, and stores `PendingDao` with each module's creation payment asset. `get_pending_dao(token_address)` supports recovery; launch deletes it.

`create_module(token, spec, expected_n)` deploys another module for a DAO this Manager created (`DaoNotFound`), with the token admin's authorization, at `predict_module_address(token, kind, n)` where `n = module_count(token, kind)`; a different `expected_n` fails (`StaleModuleIndex`), so a proposal deploys exactly the module its later actions target. In Setup the module is registered on the Token and recorded in `PendingDao`; once Live it is launched at once (Treasury admin, not opened) and the proposal registers and funds it. Emits `ModuleCreated { token, kind, n, address }`.

`launch_dao(token_address, launch_config)` checks, in order: launch-admin auth, factory not paused (`FactoryPaused`), the code of the core contracts and every registered module (read from the host with `address.executable()`, not from the contract's own `wasm_hash()`, and checked before any call into the contract) registered and not revoked (`PendingDaoUsesRevokedImplementation`, 7121), the drive's state (`AssuranceFailed`, `AssuranceNotMet`) or, without a drive, that the launch admin is still the token admin (`LaunchAdminNotOwner`), slug still free unless the DAO's drive reserved it (`SlugTaken`), nonzero voting supply (`LaunchSupplyZero`), a vote source other than the Token still approved or this DAO's NQG adapter (`VoteSourceNotApproved`), gating by this DAO's locked Token if it gates by membership (`VoteSourceWrongToken`, `VoteSourceNeedsLockedToken`), and reporting a nonzero total supply (`LaunchSupplyZero`, or `InvalidVoteSource` if it does not answer), and each module's `payment_asset()` against its creation asset (`PaymentAssetMismatch`, 7132). `LaunchConfig` has `launch_auction` and `launch_marketplace`. The Token launches with an unlimited allowance for a started Auction (the Marketplace's comes per pool, by proposal; the ClaimMinter keeps what the launch admin granted); then the Governor and Treasury, every registered module through `DaoModule::launch`, and the Metadata go Live with the Treasury as admin, atomically. The slug is claimed (`SlugClaimed`) and `DaoLaunched` emitted with the launch-time registry. There is no platform Minter (7108 and 7110 are retired).

**Assurance launch** ([design §2](../../docs/designs/membership-models.md)). `open_assurance(token, list, launch_config)` (launch admin) opens a paid claim drive before launch: it opens the list on the DAO's ClaimMinter (`NoClaimMinter`) in the asset recorded at its creation (a Stellar Asset Contract, `InvalidPaymentAsset`), grants the ClaimMinter `total` allowance, records the drive (`get_assurance`) and reserves the slug (`SlugClaimed`), then hands every contract's admin to the Treasury without going Live (`handoff` on the core four and `DaoModule::handoff` on every module), which freezes the DAO until launch (mints too: the Treasury cannot mint before launch, and the ClaimMinter stops free lists from minting during the drive). Since the freeze makes the configuration unfixable, the drive opens only if the DAO could launch as configured: the vote-source, gate and payment-asset checks of `launch_dao` run first (`VoteSourceNotApproved`, `VoteSourceWrongToken`, `VoteSourceNeedsLockedToken`, `PaymentAssetMismatch`). The supply checks do not, since claims add members and an NQG adapter has no power before its first sync. One drive per DAO (`AssuranceExists`); the deadline is at most `MAX_ASSURANCE_WINDOW`, 90 days, away (`DeadlineTooFar`); `update_pending_slug` refuses during a drive (`AssuranceOpen`). Emits `AssuranceOpened`.

A drive has failed once its deadline passed and the Token is not Live; the Manager applies this rule itself and never asks the ClaimMinter. Every launch path, `launch_when_ready(token)` (anyone) and the launch admin's `launch_dao`, then requires the list to be `Met` (`AssuranceNotMet`) and not failed (`AssuranceFailed`), and uses the stored launch config. The ClaimMinter releases the escrow to the Treasury in the launch transaction. After a failure, anyone may `release_slug(token)` (`SlugReleased`), and the launch admin may `recover_claims(token, from, to)` to upgrade only that DAO's ClaimMinter to a registry-approved hash registered as `ClaimMinter` (`InvalidImplementationName`); the Manager checks the approval itself, since the ClaimMinter cannot call it back (`InvalidUpgradePath`, `AssuranceNotFailed`), and emits `ClaimsRecovered { token_address, claim_minter, from_hash, to_hash }`. The target must be the announced latest for its name (`UpgradeNotLatest`), and the upgrade notice must have passed since the approval and the announcement (never less than `MIN_RECOVERY_NOTICE_LEDGERS`, 7 days of ledgers) and, in seconds at `SECONDS_PER_LEDGER` (5) and never less than `MIN_RECOVERY_REFUND_WINDOW` (7 days), since the deadline (`UpgradeDelayNotElapsed`), so members have at least that long to take their refunds first. `open_assurance` checks the code every contract runs before a drive opens, as launch does, and requires the ClaimMinter to run the current `claims` implementation or the hash announced as the latest `ClaimMinter` at least `upgrade_delay()` ledgers ago (`DriveCodeNotAllowed`, 7148).

## Slugs

A slug is 4-63 characters of `[a-z0-9-]`, no leading, trailing or doubled hyphen (`InvalidSlug`).

- `create_dao` only records the request (several pending DAOs may request the same slug) and rejects a slug claimed by a launched DAO.
- `launch_dao` claims it: unique, permanent. If another DAO launched with it first, `launch_dao` fails with `SlugTaken`.
- `update_pending_slug(token_address, slug)` (launch admin) renames a pending DAO's request.
- `open_assurance` reserves the slug when a drive opens: it writes both `SlugToDao` and `DaoSlug`; `release_slug` removes both after a failed drive.
- `get_dao_by_slug(slug)` / `get_slug(token_address)` resolve launched DAOs and DAOs whose drive reserved a slug (`SlugNotFound` otherwise); another pending request is in `get_pending_dao`. Neither read extends the slug entries' TTL.
- The slug pair (`SlugToDao`, `DaoSlug`) is renewed by the DAO's renewal sweep (docs/STORAGE_DIET.md § 7).
- There is no create fee; a slug costs only the rent of the DAO it names. TODO before production: decide on slug pricing (`TODO(pricing)` in `validate_slug`).

## Registry/admin

- `register_implementation(name, version, hash)` (write-once; does not move "latest"); `set_latest_implementation(name, hash)` selects the latest active hash for a name; `revoke_implementation` (permanent; a DAO frozen by a drive cannot upgrade away from a revoked hash, so it cannot launch and its drive ends in refunds); `set_current_implementations(CurrentImplementations)` selects the seven factory hashes (the four core contracts, Auction, Marketplace and ClaimMinter).
- Vote sources ([governance adapter](../../docs/designs/governance-adapter.md)): `approve_vote_source(source, approved, name)` keeps the allowlist for `VoteSource::Approved` (approving probes the source and needs a name; withdrawing does neither). `set_current_nqg_votes(hash)` selects the `NqgVotes` implementation that `create_dao` deploys for `VoteSource::Nqg`, at `predict_vote_adapter(deployer, nonce)`; launch accepts that adapter by its code.
- `approve_upgrade(from, to)`: both hashes share the registered name; target must be active; `from` and `to` differ (`InvalidUpgradePath`); a revoked source can migrate away.
- `revoke_upgrade(from, to)` (admin) withdraws an approval (`UpgradeApprovalNotFound`, 7153, if there is none) and emits `UpgradeApprovalRevoked { from_hash, to_hash, ledger }`. Module upgrades, `upgrade_manager` and `recover_claims` on that path are refused; approving it again records a new approval ledger, so the notice starts over. Gated like `approve_upgrade` during a pending migration.
- `get_implementation`, `get_latest_implementation` (`None` once that hash is revoked), `is_upgrade_approved`, `get_implementation_version`.
- `pause_factory` / `unpause_factory` (blocks `create_dao`, `create_module`, `open_assurance`, `launch_dao`, `launch_when_ready` and `change_slug`).
- `propose_admin`, `accept_admin`, `cancel_pending_admin`, `get_admin`, `get_pending_admin`.
- `upgrade_manager(from_hash, to_hash)` requires admin, matching source, and an approved, active Manager destination.
- `storage_version()` (1 for a Manager deployed before versions were recorded) and `migrate()` (anyone). While the stored layout differs from the code's `STORAGE_VERSION`, every entry point that changes state fails `StorageVersionMismatch` (7147), except `migrate`, `upgrade_manager`, and `register_implementation` / `set_latest_implementation` / `approve_upgrade` for the `Manager` name, so a failed migration is fixed by upgrading again. The views stay open.

Ledger-number fields in events end in `_ledger` (`published_ledger`, `approved_ledger`, `revoked_ledger`, ...). Errors: block 7100.

## Source and tests

[Contract](src/contract.rs), [structs/storage](src/storage.rs), [events](src/events.rs), [errors](src/error.rs). `cargo test -p manager`. [Deployment](../../docs/MANAGER_DEPLOYMENT.md) and [security](../../docs/SECURITY_MODEL.md).

## Upgrade notice

`upgrade_manager(from, to)` requires an `approve_upgrade(from, to)` record at least `upgrade_delay()` ledgers old
(constructor argument `upgrade_delay`; `UpgradeDelayNotElapsed`, 7130, before that). The notice is at most
`common::upgrade::MAX_UPGRADE_DELAY` (30 days of ledgers) and, on the public network, at least
`RECOMMENDED_UPGRADE_DELAY` (7 days); the constructor and `set_upgrade_delay` refuse anything else
(`InvalidUpgradeDelay`, 7152), so a mistaken or hostile value cannot block every later upgrade and recovery for good.
Re-approving keeps the first
approval's ledger. `set_upgrade_delay(ledgers)` (admin) lengthens the notice at once; a reduction takes effect only
after the notice in force has passed; either emits `UpgradeDelayChanged` (`from_ledgers`, `to_ledgers`,
`effective_ledger`). `upgrade_approved_ledger(from, to)` and `current_implementations()` are
read-only views for the platform renewal and upgrade scripts. `upgrade_manager` also requires `to` to be the
hash announced as latest for `Manager` (`latest_pointer(name)`: hash and announcement ledger; `UpgradeNotLatest`,
7131), and the notice counts from the later of the approval and the announcement (D42). Re-announcing the same
hash keeps its ledger. The same latest-only rule and notice gate `recover_claims`, which also measures the notice
from the drive's deadline (see Assurance launch above).
