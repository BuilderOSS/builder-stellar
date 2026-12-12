# Token contract

NFT governance token with one voting unit per token, delegation/checkpoints, and Metadata mint hooks.

## Voting supply

Tokens held by the DAO's Treasury and by every registered module marked `non_voting` (the Auction and Marketplace, which the Manager registers at `create_dao`) carry no votes. Moving a token into one of them burns its voting unit (it leaves the votes `TotalSupply` checkpoint); moving it out mints the unit for the receiver's delegate. Registering a non-voting module moves the votes of whatever it already holds out of the supply the same way, and unregistering one is refused while it holds tokens (`ModuleHoldsTokens`), so voting units always equal balances and the account checkpoints add up to `TotalSupply` ([design](../../docs/designs/membership-models.md) §1). So:

- `total_supply()` / `get_total_supply()` return the voting-capable supply, which the Governor's quorum and proposal threshold use, not the number of tokens minted (`minted()`). Unsold auction tokens and escrowed listings never raise the quorum.
- System holders are never auto-delegated, and their own tokens carry no votes, even if they call `delegate`. A delegation a member made to an address before it became custody still counts for that address until the member changes it.
- Nobody delegates to DAO custody (the Treasury or a non-voting module), whatever the switches: `delegate` fails `DelegateNotMember` (7221) unless the delegatee is the account itself. Votes delegated there would count toward quorum but could be cast only by proposal, or never. A delegation made before its delegatee became custody stays until the holder changes it.
- A listed token's vote leaves its holder's delegate until the token returns or is bought; the holder's delegation is unchanged.

## Module custody

Only a non-voting module brings tokens into its own custody. A `transfer`, `transfer_from`, `agent_transfer`, `mint` or `batch_mint` to one fails `ModuleCustodyClosed` (7224) unless the module itself is the call's minter, spender or transfer agent (or already owns the token). The Auction mints each lot to itself, and the Marketplace pulls a listed token with `transfer_from` and mints pool stock to itself, so both work as before; a token anyone else sends to them, the Treasury included, is refused. One exception: the built-in Auction or Marketplace (a registered non-voting module of kind `auction` or `marketplace`) may `transfer` a token straight to another non-voting module, so an auction settles, and a listing is cancelled, expires or is returned, when the winner or the seller became a custody module after it bid or listed. The token stays in DAO custody and no vote moves; `transfer_from`, `agent_transfer`, `mint` and `batch_mint` keep the rule, and a custom non-voting module gets no exception, so it cannot push a token into the Auction, the Marketplace, or another module. A non-voting module therefore gains tokens only through its own entry points or from the Auction or Marketplace, so once a proposal has paused it and emptied it, nothing a member sends meanwhile can keep it registered. The Treasury is not a module and takes tokens from anyone; a voting module takes them like any member. A contract wallet registered as non-voting custody receives tokens only by pulling them with an approval.

## Minting

```text
mint(minter: Address, to: Address) -> u32
batch_mint(minter: Address, recipients: Vec<Address>, amounts: Vec<u128>) -> Vec<u32>
mint_allowance(module: Address) -> u32
increase_mint_allowance(module: Address, amount: u32)   // admin; registered modules only
decrease_mint_allowance(module: Address, amount: u32)   // admin; saturates at 0
release_mint_allowance(module: Address, amount: u32)    // the module itself
register_module(kind: Symbol, address: Address, non_voting: bool)
unregister_module(address: Address)
modules() -> Vec<ModuleEntry>; module(kind: Symbol) -> Option<Address>
```

The admin (the launch admin in Setup, the Treasury once live) mints without limit. A registered module mints against its `MintAllowance` (a persistent per-module entry; `AllowanceExceeded`); `u32::MAX` is unlimited and never spent. An increase, or a launch grant added to an existing allowance, saturates at `u32::MAX`, so an increase that reaches the cap makes the allowance unlimited; any non-zero decrease makes it finite again. Before launch only the `claims` module may use its allowance, so the Auction's allowance is inert until launch. `launch` raises the allowance of each registered module in its grants.

Modules: in Setup only the Manager registers them; once live only the admin (a proposal). Between the Manager's `open_assurance` handoff and launch the token is frozen (Setup, with the Treasury as admin), and `register_module` and `unregister_module` fail `Frozen` (7225) for everyone. A module must be a deployed Wasm contract (`NotAContract`: account wallets, Stellar Asset Contracts, and predicted addresses are refused; a smart-contract wallet is a Wasm contract, so a proposal can register a member's contract wallet, and as `non_voting` custody its tokens stop counting as votes) and never the Treasury (`TreasuryIsNotAModule`, 7226), its kind a built-in kind (`auction`, `marketplace`, `claims`, `circle`) or `custom_<name>` (`InvalidKind`), unique (`KindTaken`), at most 16 modules (`TooManyModules`). `auction` and `marketplace` hold tokens for others and register only as `non_voting` (`InvalidKind` otherwise). `increase_mint_allowance` refuses unregistered addresses (`NotAModule`); `unregister_module` zeroes the allowance and revokes any transfer-agent right. A `non_voting` module must hold no tokens (`ModuleHoldsTokens`): once unregistered it would no longer be custody, so a locked DAO's tokens in it could never move out. Empty it first (Auction: `cancel_auction` or `settle_auction`; Marketplace: `return_listing`, `close_pool` and `sweep_pool`; on either, `recover_token` for a token sent to it before the custody rule above existed). A voting module may be unregistered while holding tokens, which keep counting as votes for its delegate. Events: `ModuleRegistered`, `ModuleUnregistered`, `MintAllowanceChanged`.

`batch_mint` must fit the per-call event budget (`common::batch_mint_fits`, `BatchTooLarge`): `300 × tokens + 450 × recipients ≤ 13,500`, i.e. up to 43 tokens to one recipient (`common::MAX_BATCH_MINT`) or 18 recipients with one token each (`common::MAX_BATCH_RECIPIENTS`), because a transaction may publish 16 KiB of events. It emits OpenZeppelin `Mint` per token and one `MintBatchWithMinter { minter, first_token_id, count }` for the range; single `mint` emits `MintWithMinter` per token. Spending a mint allowance emits no event; read the rest with `mint_allowance`. If the Metadata hook (`on_minted` / `on_minted_batch`) fails, the mint still stands and the Token emits `MetadataHookFailed { first_token_id, count }` for the ids left without an attributes page until the Metadata contract's `regenerate` seeds them; the event is about 100 bytes and replaces the hook's own `SeedsGenerated`, so the budget above still holds. Mint larger founder allocations in several calls.

Ownership entries: `batch_mint` extends each new `Owner` entry with OpenZeppelin's own owner TTL (renewed below 29 days, to 30 days, as `owner_of` does) for a voting recipient, and with the long persistent policy (`common::ttl::extend_persistent`) when the recipient is DAO custody. `mint` leaves a voting recipient's entry as OpenZeppelin writes it and gives a token minted into custody (an auction lot, pool stock, a Treasury mint) the long policy. Amounts must be positive with matching vector lengths (`InvalidInput`). Balance, delegation and checkpoint work is done once per recipient entry. Configure artwork before founder minting when initial traits matter.

A first-time recipient without a delegate is self-delegated. Transfers move voting units between delegates and preserve an existing recipient delegation.

## Admin, transfers and reads

```text
transfer(from, to, token_id)
transfer_from(spender, from, to, token_id)
approve(owner, spender, token_id, expiration_ledger); get_approved(token_id)
approve_for_all(owner, operator, live_until_ledger); is_approved_for_all(owner, operator)
balance(account); owner_of(token_id); token_uri(token_id)
delegate(account, delegatee); get_delegate(account)
get_votes(account); get_votes_at_checkpoint(account, ledger)
total_supply(); get_total_supply(); get_total_supply_at_checkpoint(ledger)
voting_supply_at_previous_ledger(); minted()
num_checkpoints(account); metadata(); set_metadata(name, symbol)
admin(); manager(); is_live(); launch(treasury, grants: Vec<MintGrant>); handoff(treasury)
upgrade(from_hash, to_hash); migrate(); version(); wasm_hash(); storage_version()
```

The constructor takes only core wiring plus the membership switches: the admin (launch admin), Treasury, collection metadata, Metadata contract, Manager, current hash and `TokenSettings`. The Manager registers each module right after deploying it. `launch` is Manager-only and one-shot: it checks the wired Treasury, hands the admin to the Treasury (`AdminChanged`), writes each grant (registered modules only, `NotAModule`), and emits `TokenLaunched { treasury, grants }`. There is no ownership transfer or renounce.

The collection name and symbol must be safe text (`common::is_safe_text`: valid UTF-8, no `"` or `\`, no C0, DEL or C1 control, no bidirectional override or isolate), at the constructor and in `set_metadata` (`InvalidName`).

Errors: block 7200 (`MintAuthorityNotAllowed` 7201, `InvalidInput` 7202, `TreasuryMismatch` 7203, `BatchTooLarge` 7205, `InvalidName` 7207, `MetadataNotSet` 7208, `NotAModule` 7209, `NotAContract` 7210, `InvalidKind` 7211, `KindTaken` 7212, `ModuleAlreadyRegistered` 7213, `TooManyModules` 7214, `AllowanceExceeded` 7215, `TransfersLocked` 7216, `SettingUnchanged` 7217, `RecoveryOff` 7218, `NotTransferAgent` 7219, `ModuleCustody` 7220, `DelegateNotMember` 7221, `ModuleHoldsTokens` 7222, `StorageVersionMismatch` 7223, `ModuleCustodyClosed` 7224, `Frozen` 7225, `TreasuryIsNotAModule` 7226; 7204 and 7206 retired). While the stored layout differs from the code's `STORAGE_VERSION`, every entry point that changes state fails `StorageVersionMismatch` (7223); `upgrade`, `migrate` and the views stay open ([upgrade path](../../docs/SECURITY_MODEL.md#upgrade-path-and-migrations)). `migrate` is admin-only and runs by proposal; the vote reads the Governor uses are views, so a DAO can still vote while it is due.

## Membership switches ([design](../../docs/designs/locked-tokens.md))

```text
settings() -> TokenSettings { transfers_locked, members_only_delegation, dao_recovery }
set_transfers_locked(bool); set_members_only_delegation(bool); set_dao_recovery(bool)
dao_transfer(token_id, to)
transfer_agents() -> Vec<Address>; set_transfer_agent(module, bool)
agent_transfer(agent, from, to, token_id)
```

Three on/off switches, chosen at creation and changeable by the admin (the launch admin in Setup, the Treasury by proposal once Live; `SettingUnchanged` for the current value). All off reproduces an open DAO exactly.

- **Locked transfers.** A token moves only along a DAO-controlled path: out of DAO custody (the Treasury or a non-voting module), back to the Treasury, by the Treasury as an approved spender (a DAO-approved transfer), by `dao_transfer`, or by a transfer agent. Everything else fails with `TransfersLocked`. A holder's token can be approved only to the Treasury (the rule reads the token's owner, not the approver; revoking always works); custody may approve anyone. Locking moves no token but removes members' exit by sale.
- **Members-only delegation.** `delegate` to anyone but oneself requires a delegatee holding a token (`DelegateNotMember`); existing delegations stay when it changes. With the switch off or on, custody is never a delegatee (see Voting supply).
- **DAO recovery.** While on, `dao_transfer` (admin, Live) moves a token from its current owner, never from or into a module (`ModuleCustody`; `RecoveryOff` when off). One proposal may turn recovery on and use it.
- **Transfer agents.** `set_transfer_agent` follows `register_module`'s authority (the Manager in Setup, for the kinds `create_dao` names; the Treasury once Live). `agent_transfer` (Live) needs the agent's and `from`'s authorisation, moves a token only from its owner (OpenZeppelin `IncorrectOwner` otherwise), and works locked or not; unregistering a module removes it as an agent.

Events: `TransfersLockChanged`, `MembersOnlyDelegationChanged`, `DaoRecoveryChanged`, `TransferAgentChanged`, `AgentTransfer`, `DaoTransfer`; `TokenInitialized` carries `settings`. Every movement emits OpenZeppelin `Transfer` and moves votes as a transfer does.

## Tests and related

`cargo test -p token` (includes `voting_supply` and `delegation_security` suites). [Source](src/contract.rs), [Metadata](../metadata/README.md), [ClaimMinter](../minter/README.md), [deployment](../../docs/DAO_DEPLOYMENT.md).
