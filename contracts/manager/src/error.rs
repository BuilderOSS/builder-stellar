//! Error types for the Manager contract.

use soroban_sdk::contracterror;

/// Manager errors (block `common::error::codes::MANAGER`).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum ManagerError {
    // Implementation registry
    /// Implementation name is wrong for the slot it is used in
    InvalidImplementationName = 7101,
    /// Manager hash/version missing, or `from_hash` is not the current hash
    InvalidVersion = 7102,
    /// Implementation not registered (or revoked where an active one is required)
    ImplementationNotFound = 7103,
    /// Implementation already revoked
    ImplementationAlreadyRevoked = 7104,
    /// Upgrade target revoked, names differ, or the path is not approved
    InvalidUpgradePath = 7105,
    /// Admin not set
    AdminNotSet = 7106,
    /// No admin handover is pending
    NoPendingAdmin = 7107,
    // 7108 (PlatformMinterNotSet) and 7110 (PlatformMinterMismatch) are
    // retired with the shared Minter.
    /// An implementation is already registered for this WASM hash
    ImplementationAlreadyRegistered = 7109,

    // Factory
    /// Factory is paused: `create_dao`, `create_module`, `open_assurance`,
    /// `launch_dao`, `launch_when_ready` and `change_slug` refuse until the
    /// admin unpauses it
    FactoryPaused = 7111,
    /// Auction reserve price below `common::MIN_RESERVE_PRICE`
    InvalidParamBounds = 7112,
    /// Quorum basis points outside 1..=`common::MAX_QUORUM_BPS` (5000, 50%)
    InvalidQuorumBps = 7113,
    /// Auction duration outside 5 minutes ..= 30 days
    InvalidDuration = 7114,
    /// Auction time buffer outside `common::MIN_AUCTION_TIME_BUFFER` ..=
    /// `common::MAX_AUCTION_TIME_BUFFER` (60 ..= 86400 seconds)
    InvalidTimeBuffer = 7115,
    /// String longer than `common::MAX_STRING_LENGTH`
    StringTooLong = 7116,
    /// String empty
    StringEmpty = 7117,
    /// Governance timing out of range: each of voting delay, voting period and
    /// queue delay must be within 300 seconds ..= 30 days (2_592_000 seconds)
    InvalidGovernanceTiming = 7118,
    /// Proposal threshold must be at least 1
    InvalidProposalThreshold = 7119,
    /// Nothing can vote at launch: no voting-capable token exists (mint at
    /// least one token to a holder other than the Treasury or a non-voting
    /// module), or the DAO's vote source reports a total supply of zero
    LaunchSupplyZero = 7120,
    /// A module of the pending DAO currently runs a revoked or unregistered
    /// WASM hash; upgrade it (admin `upgrade` to an approved, non-revoked hash)
    /// before launching
    PendingDaoUsesRevokedImplementation = 7121,
    /// Slug is not 4-63 chars of `[a-z0-9-]` without a leading, trailing or
    /// doubled hyphen
    InvalidSlug = 7122,
    /// Slug is already held by another DAO: a launched DAO, or a pending
    /// DAO whose assurance drive reserved it
    SlugTaken = 7123,
    /// Current implementations not set
    CurrentImplementationsNotSet = 7124,
    /// Secondary-sale fee above `common::MAX_FEE_BPS`
    InvalidFee = 7125,
    /// The launch admin is no longer the token admin
    LaunchAdminNotOwner = 7126,

    // Registry
    /// No pending DAO for this token address
    DaoNotFound = 7127,
    /// No DAO holds this slug (`get_dao_by_slug`), no slug is recorded for
    /// this DAO (`change_slug`), or a failed drive's slug was already
    /// released (`release_slug`)
    SlugNotFound = 7128,
    /// `change_slug` to the slug the DAO already has
    SlugUnchanged = 7129,
    /// The upgrade notice has not passed: `upgrade_manager` less than
    /// `upgrade_delay()` ledgers after the approval or the announcement, or
    /// `recover_claims` before that notice has also passed since the drive's
    /// deadline
    UpgradeDelayNotElapsed = 7130,
    /// `upgrade_manager` or `recover_claims` to a hash that is not the one
    /// announced as latest for its name (`latest_pointer`)
    UpgradeNotLatest = 7131,
    /// A module's payment asset differs from the one recorded when it was
    /// created (the launch admin changed it in Setup); change it back first
    PaymentAssetMismatch = 7132,
    /// `modules` lists a kind twice
    InvalidModules = 7133,
    /// `create_module`'s `expected_n` is not `module_count(token, kind)`: a
    /// module of this kind was created since the proposal was drafted
    StaleModuleIndex = 7134,

    // Assurance launch (docs/designs/membership-models.md §2)
    /// The DAO has no ClaimMinter registered (or no claims payment asset)
    NoClaimMinter = 7135,
    /// An assurance drive is already recorded for this DAO
    AssuranceExists = 7136,
    /// The assurance deadline is more than `MAX_ASSURANCE_WINDOW` (90 days) out
    DeadlineTooFar = 7137,
    /// The pending DAO is in an assurance drive: its slug is reserved and
    /// fixed
    AssuranceOpen = 7138,
    /// No assurance drive is recorded for this DAO
    NoAssurance = 7139,
    /// The assurance list has not reached its threshold of claimers
    AssuranceNotMet = 7140,
    /// The deadline passed without a launch: the drive ends in refunds
    AssuranceFailed = 7141,
    /// `release_slug` / `recover_claims` before the drive has failed
    AssuranceNotFailed = 7142,
    /// `transfer_agents` names a kind (or names it twice) that `modules`
    /// does not create exactly once
    UnknownAgentKind = 7143,
    /// The vote source is not one the Manager admin approved
    VoteSourceNotApproved = 7144,
    /// The address does not answer the vote source interface
    /// (`common::clients::VoteSourceApi`)
    InvalidVoteSource = 7145,
    /// A payment asset is not a Stellar Asset Contract (`create_dao`,
    /// `create_module`, `open_assurance`)
    InvalidPaymentAsset = 7146,
    /// The stored data layout is not the one this code expects: an
    /// `upgrade_manager` whose `migrate` has not run yet, or an upgrade to
    /// code with an older layout. Every entry point that changes state
    /// refuses, apart from `migrate`, `upgrade_manager` and the registry
    /// steps for the Manager's own upgrade
    StorageVersionMismatch = 7147,
    /// `open_assurance`: the DAO's ClaimMinter runs neither the current
    /// ClaimMinter implementation (what `create_dao` deploys now) nor the
    /// hash announced as the latest ClaimMinter at least `upgrade_delay()`
    /// ledgers ago
    DriveCodeNotAllowed = 7148,
    /// The vote source gives power only to holders of a membership token
    /// (`GatedVoteSourceApi`), and that token is not this DAO's Token
    VoteSourceWrongToken = 7149,
    /// The vote source gates by membership, and the DAO's Token does not
    /// lock transfers, so a membership could be bought to gain its score
    VoteSourceNeedsLockedToken = 7150,
    /// `VoteSource::Nqg` with `decimals` above 18, an `activation_delay`
    /// above 30 days, below `common::MIN_NQG_ACTIVATION_DELAY` (one day), or
    /// below the Governor's voting delay, voting period and queue delay plus
    /// that day, or a `source` that does not answer `get_current_round`
    InvalidNqgConfig = 7151,
    /// The upgrade notice is outside `common::upgrade::is_valid_delay`: 0 to
    /// 30 days of ledgers on a test network, 7 to 30 days on the public
    /// network (constructor and `set_upgrade_delay`)
    InvalidUpgradeDelay = 7152,
    /// `revoke_upgrade` for a path that is not approved
    UpgradeApprovalNotFound = 7153,
    /// `open_assurance` for a DAO that votes through an NQG adapter with no
    /// voting power yet, with a deadline no later than now plus the
    /// adapter's `activation_delay`: no scores could activate before the
    /// deadline, so a Met drive could never launch
    NqgDriveTooShort = 7154,
    /// `governance.fast_track` is out of bounds (`common::fast_track::check`):
    /// a threshold outside 5,001 to 10,000 basis points, or a timing outside
    /// its bounds
    InvalidFastTrack = 7155,
}
