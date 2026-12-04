import {Address, xdr} from '@stellar/stellar-sdk';

    /**
 * Treasury errors (block `common::error::codes::TREASURY`).
 */
export const TreasuryError = {
  /**
   * `launch` treasury is not this contract
   */
  7601 : { message: "TreasuryMismatch" },
  /**
   * A proposal action targets the Treasury with a function outside the allowlist
   */
  7602 : { message: "UnknownSelfCall" },
  /**
   * Wrong number or type of arguments for an allowlisted self call
   */
  7603 : { message: "InvalidSelfCallArgs" },
  /**
   * `targets`, `functions` and `args` lengths differ (`check_actions`; in
   * `execute` the Governor's `consume` refuses such vectors first)
   */
  7604 : { message: "InvalidProposalLength" },
  /**
   * An `authorize` action is malformed, too large, or not followed by an
   * external call it can apply to
   */
  7605 : { message: "InvalidAuthorization" },
  /**
   * A proposal action, or an authorization tree, calls the Governor's
   * `consume`. Only `execute` consumes a proposal, and only the one it runs
   */
  7606 : { message: "CannotConsume" },
  /**
   * The stored data layout differs from the one this code expects: a
   * migration is due (anyone may call `migrate`), or the code is older
   * than the data
   */
  7607 : { message: "StorageVersionMismatch" }
}

/**
 * Emitted by `execute` after each proposal action runs, including self
 * calls and `authorize` actions, in order. All of a proposal's `Execute`
 * events share one transaction with the Governor's `ProposalExecuted`; if
 * any action fails, none of them is published.
 */
export interface ExecuteEvent {
  name: "Execute";
  data: {
    governor: string;
    target: string;
    proposal_id: Uint8Array;
    function?: string;
    /**
     * Position of the call within the proposal.
     */
    index?: number;
  };
}

/**
 * Emitted once when the Manager launches the treasury (Setup -> Live).
 */
export interface TreasuryLaunchedEvent {
  name: "TreasuryLaunched";
  data: {
    treasury: string;
  };
}

/**
 * Emitted once, by the constructor: the setup-phase admin and the Governor
 * whose proposals this Treasury executes (fixed).
 */
export interface TreasuryInitializedEvent {
  name: "TreasuryInitialized";
  data: {
    admin: string;
    governor?: string;
  };
}

/**
 * One contract invocation the Treasury pre-authorizes, with the invocations
 * below it that also need the Treasury's authorization.
 *
 * A proposal action aimed at the Treasury itself with function `authorize`
 * and a single `Vec<AuthNode>` argument adds these trees to the Treasury's
 * authorization for the *next* action. Use it when the next call reaches a
 * contract that requires the Treasury's auth deeper in the call stack (for
 * example a token `transfer` from the Treasury made by a marketplace or an
 * AMM). Because it is an ordinary action, the trees are part of the proposal
 * id and voters approve them with the rest of the proposal.
 */
export interface AuthNode {
  /**
   * The exact arguments of the call; any other arguments are not authorized.
   */
  args: Array<any>;
  /**
   * The contract the authorized call is made to.
   */
  contract: string;
  /**
   * The function called; it may not be the Governor's `consume`.
   */
  fn_name: string;
  /**
   * Calls made below this one that also need the Treasury's authorization.
   */
  sub: Array<AuthNode>;
}

/**
 * Emitted by [`handoff`]. The emitting contract address is the event's contract id.
 *
 * Same shape as the Manager's own `AdminChanged`, so indexers decode both
 * with one schema.
 */
export interface AdminChangedEvent {
  name: "AdminChanged";
  data: {
    /**
     * The admin before the handoff (the launch admin).
     */
    old_admin: string;
    /**
     * The admin after it (the Treasury).
     */
    new_admin: string;
  };
}

/**
 * Errors shared by all module contracts (block `codes::COMMON`).
 */
export const CommonError = {
  /**
   * Operation requires the module to be live (launched).
   */
  7001 : { message: "NotLive" },
  /**
   * Operation is only valid during setup; the module is already live.
   */
  7002 : { message: "AlreadyLive" },
  /**
   * Manager address missing from storage.
   */
  7003 : { message: "ManagerNotSet" },
  /**
   * `CurrentHash` missing from storage.
   */
  7004 : { message: "CurrentHashNotSet" },
  /**
   * `from_hash` does not equal the stored `CurrentHash`.
   */
  7005 : { message: "HashMismatch" },
  /**
   * Manager did not approve this upgrade path.
   */
  7006 : { message: "UpgradeNotApproved" },
  /**
   * Manager has no registry entry for the requested hash.
   */
  7007 : { message: "ImplementationNotFound" },
  /**
   * Module admin missing from storage.
   */
  7008 : { message: "AdminNotSet" },
  /**
   * The Manager's own `CurrentManagerVersion` missing from storage.
   */
  7009 : { message: "VersionNotSet" },
  /**
   * Treasury address missing from storage.
   */
  7010 : { message: "TreasuryNotSet" },
  /**
   * Governor address missing from storage.
   */
  7011 : { message: "GovernorNotSet" },
  /**
   * `migrate` called while the stored layout is already current.
   */
  7012 : { message: "NothingToMigrate" },
  /**
   * `StorageVersion` missing from storage.
   */
  7013 : { message: "StorageVersionNotSet" },
  /**
   * `migrate` called on a stored layout older than the running code can
   * migrate from (more than one step back for `upgrade::migrate`).
   */
  7014 : { message: "MigrationUnsupported" }
}

/**
 * Emitted by [`migrate`] when the stored layout moves forward. The emitting
 * contract address is the event's contract id.
 */
export interface MigratedEvent {
  name: "Migrated";
  data: {
    /**
     * The layout version before the migration.
     */
    from_storage_version?: number;
    /**
     * The layout version after it (the code's `STORAGE_VERSION`).
     */
    to_storage_version?: number;
  };
}

/**
 * Emitted by `apply`. The emitting contract address is the event's contract id.
 */
export interface UpgradedEvent {
  name: "Upgraded";
  data: {
    /**
     * The code hash before the upgrade.
     */
    from_hash: Uint8Array;
    /**
     * The code hash after it.
     */
    to_hash: Uint8Array;
    /**
     * The registry's release version for `to_hash`.
     */
    version?: string;
  };
}
    export type ContractEvent = ExecuteEvent | TreasuryLaunchedEvent | TreasuryInitializedEvent | AdminChangedEvent | MigratedEvent | UpgradedEvent;
    