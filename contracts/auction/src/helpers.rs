use common::clients::NftClient;
use soroban_sdk::token::TokenClient;
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    panic_with_error, Address, Env, Executable, IntoVal, String, Symbol,
};
use stellar_contract_utils::pausable;

use crate::{
    error::AuctionError,
    events::{
        emit_auction_created, emit_auction_settled, emit_bid_placed, emit_bid_refunded,
        emit_refund_deferred,
    },
    storage::{
        add_pending_refund, get_auction, get_config, set_auction, AuctionConfig, AuctionState,
        PERCENT_DENOMINATOR,
    },
};

/// Refuse a payment token that is not a Stellar Asset Contract
/// (`NotStellarAsset`).
///
/// Bids, refunds, and proceeds all go through the asset's `transfer`. A
/// custom contract could fake a payment, refuse chosen refunds, or use up
/// the whole budget inside the refund's `try_transfer` (an exhausted budget
/// cannot be caught), so that no one could outbid its holder.
pub(crate) fn require_stellar_asset(e: &Env, asset: &Address) {
    if !matches!(asset.executable(), Some(Executable::StellarAsset)) {
        panic_with_error!(e, AuctionError::NotStellarAsset);
    }
}

/// After a settlement: start the next auction, or pause when the Token will
/// not let this contract mint (its allowance is 0, because a proposal lowered
/// it or the last mint of a finite allowance spent it).
///
/// Without the check the next auction's mint would fail and revert the
/// settlement with it, leaving the winner's token and bid held here until a
/// second proposal paused the Auction. The admin's `unpause` starts the next
/// auction once an allowance is granted again.
pub(crate) fn start_next_or_pause(e: &Env) {
    let config = get_config(e);
    let allowance =
        NftClient::new(e, &config.token_contract).mint_allowance(&e.current_contract_address());
    if allowance == 0 {
        pausable::pause(e);
    } else {
        create_auction(e);
    }
}

/// Mint the next token to this contract and open an auction for it, ending
/// `duration` seconds from now. Emits `AuctionCreated`.
pub(crate) fn create_auction(e: &Env) {
    let config = get_config(e);

    // Mint new token - authorize auction contract to call mint
    let mint_symbol = Symbol::new(e, "mint");
    let auction_address = e.current_contract_address();
    let mint_args = soroban_sdk::vec![e, auction_address.to_val(), auction_address.to_val()];

    // Authorize auction contract to call token.mint()
    e.authorize_as_current_contract(soroban_sdk::vec![
        e,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: config.token_contract.clone(),
                fn_name: mint_symbol.clone(),
                args: mint_args,
            },
            sub_invocations: soroban_sdk::vec![e],
        }),
    ]);

    // SECURITY: Call the mint function - it returns the token ID as u32
    // u32 always fits in u128, so this conversion is safe
    let token_id_u32: u32 =
        NftClient::new(e, &config.token_contract).mint(&auction_address, &auction_address);
    let token_id: u128 = token_id_u32 as u128;

    let now = e.ledger().timestamp();

    // SECURITY: Use checked arithmetic for duration calculation
    let end_time = now
        .checked_add(config.duration)
        .unwrap_or_else(|| panic_with_error!(e, AuctionError::ArithmeticOverflow));

    let auction = AuctionState {
        token_id,
        highest_bid: 0,
        highest_bidder: None,
        start_time: now,
        end_time,
        settled: false,
        extension_count: 0,
    };

    set_auction(e, &auction);
    emit_auction_created(
        e,
        token_id,
        now,
        end_time,
        config.reserve_price,
        &config.payment_token,
    );
}

/// Reject `amount` unless it meets the reserve (first bid) or the previous
/// bid plus the minimum increment. Called before any payment moves.
pub(crate) fn validate_bid_amount(
    e: &Env,
    auction: &AuctionState,
    config: &AuctionConfig,
    amount: i128,
) {
    if amount <= 0 {
        panic_with_error!(e, AuctionError::InvalidBid);
    }
    if auction.highest_bidder.is_none() {
        if amount < config.reserve_price {
            panic_with_error!(e, AuctionError::ReservePriceNotMet);
        }
        return;
    }
    // min_bid = last_bid + last_bid * percent / PERCENT_DENOMINATOR
    let increment = auction
        .highest_bid
        .checked_mul(config.min_bid_increment_percent as i128)
        .and_then(|v| v.checked_div(PERCENT_DENOMINATOR))
        .unwrap_or_else(|| panic_with_error!(e, AuctionError::ArithmeticOverflow));
    let min_bid = auction
        .highest_bid
        .checked_add(increment)
        .unwrap_or_else(|| panic_with_error!(e, AuctionError::ArithmeticOverflow));
    if amount < min_bid {
        panic_with_error!(e, AuctionError::MinBidNotMet);
    }
}

/// Record an already validated and paid bid: update the leader, extend the
/// end time inside the anti-snipe buffer, and refund the previous leader.
pub(crate) fn process_bid(
    e: &Env,
    auction: &mut AuctionState,
    config: &AuctionConfig,
    bidder: &Address,
    amount: i128,
    comment: &String,
) {
    let last_bidder = auction.highest_bidder.clone();
    let last_bid = auction.highest_bid;

    // Update auction state BEFORE refund (CEI pattern)
    auction.highest_bid = amount;
    auction.highest_bidder = Some(bidder.clone());

    // Anti-sniping: a bid with less than the buffer left always moves the
    // end to `now + time_buffer`, with no cap, so the last bid can always be
    // answered. Each extension needs a higher bid, which bounds how long an
    // auction can run by how long people keep outbidding each other.
    let now = e.ledger().timestamp();
    let remaining = auction.end_time.saturating_sub(now);
    let extended = remaining < config.time_buffer;

    if extended {
        // SECURITY: Use checked arithmetic for time extension
        auction.end_time = now
            .checked_add(config.time_buffer)
            .unwrap_or_else(|| panic_with_error!(e, AuctionError::ArithmeticOverflow));

        // Informational count only; it never limits extensions.
        auction.extension_count = auction.extension_count.saturating_add(1);
    }

    // Save state
    set_auction(e, auction);

    // Refund previous bidder AFTER state update (CEI pattern)
    if let Some(prev_bidder) = last_bidder {
        refund_bid(
            e,
            auction.token_id,
            &prev_bidder,
            last_bid,
            &config.payment_token,
        );
    }

    emit_bid_placed(
        e,
        auction.token_id,
        bidder,
        amount,
        extended,
        auction.end_time,
        comment,
    );
}

/// Settle the ended auction: the token to the highest bidder and the bid to
/// the Treasury, or the token to the Treasury when nobody bid. Refuses a
/// settled (`AuctionSettled`), unstarted (`AuctionNotStarted`) or running
/// (`AuctionActive`) auction. Emits `AuctionSettled`.
pub(crate) fn settle_auction_internal(e: &Env) {
    let mut auction = get_auction(e);

    // Ensure not already settled
    if auction.settled {
        panic_with_error!(e, AuctionError::AuctionSettled);
    }

    // Ensure auction has started
    if auction.start_time == 0 {
        panic_with_error!(e, AuctionError::AuctionNotStarted);
    }

    // Never settle a running auction, on either path: a pause (needed for any
    // config change) must not let the current leader end the auction early.
    // `cancel_auction` (the admin, while paused) is the exit for a running
    // auction, and for an ended one that cannot settle (for example, a frozen
    // Treasury trustline), until someone settles it.
    if e.ledger().timestamp() < auction.end_time {
        panic_with_error!(e, AuctionError::AuctionActive);
    }

    // Mark as settled BEFORE transfers (CEI pattern)
    auction.settled = true;
    set_auction(e, &auction);

    let config = get_config(e);

    if let Some(winner) = &auction.highest_bidder {
        // Transfer NFT token to winner - authorize the transfer
        let transfer_symbol = Symbol::new(e, "transfer");
        let nft_transfer_args = soroban_sdk::vec![
            e,
            e.current_contract_address().to_val(),
            winner.to_val(),
            (auction.token_id as u32).into_val(e)
        ];

        e.authorize_as_current_contract(soroban_sdk::vec![
            e,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: config.token_contract.clone(),
                    fn_name: transfer_symbol.clone(),
                    args: nft_transfer_args.clone(),
                },
                sub_invocations: soroban_sdk::vec![e],
            }),
        ]);

        NftClient::new(e, &config.token_contract).transfer(
            &e.current_contract_address(),
            winner,
            &(auction.token_id as u32),
        );

        // Transfer proceeds to treasury. A leader always bid a positive
        // amount (`validate_bid_amount`), so there is always a payment.
        // SECURITY: Only SAC tokens supported for payments
        let payment_transfer_args = soroban_sdk::vec![
            e,
            e.current_contract_address().to_val(),
            config.treasury.to_val(),
            auction.highest_bid.into_val(e)
        ];

        e.authorize_as_current_contract(soroban_sdk::vec![
            e,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: config.payment_token.clone(),
                    fn_name: transfer_symbol.clone(),
                    args: payment_transfer_args.clone(),
                },
                sub_invocations: soroban_sdk::vec![e],
            }),
        ]);

        TokenClient::new(e, &config.payment_token).transfer(
            &e.current_contract_address(),
            &config.treasury,
            &auction.highest_bid,
        );

        emit_auction_settled(
            e,
            auction.token_id,
            &Some(winner.clone()),
            auction.highest_bid,
        );
    } else {
        // No bids: the token goes to the Treasury, which can distribute it by
        // proposal. Treasury-held tokens carry no votes (see the token), so
        // unsold tokens never raise the quorum.
        let transfer_symbol = Symbol::new(e, "transfer");
        let nft_transfer_args = soroban_sdk::vec![
            e,
            e.current_contract_address().to_val(),
            config.treasury.to_val(),
            (auction.token_id as u32).into_val(e)
        ];

        e.authorize_as_current_contract(soroban_sdk::vec![
            e,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: config.token_contract.clone(),
                    fn_name: transfer_symbol.clone(),
                    args: nft_transfer_args.clone(),
                },
                sub_invocations: soroban_sdk::vec![e],
            }),
        ]);

        NftClient::new(e, &config.token_contract).transfer(
            &e.current_contract_address(),
            &config.treasury,
            &(auction.token_id as u32),
        );

        emit_auction_settled(e, auction.token_id, &None, 0);
    }
}

/// Return `amount` to `bidder`: pushed at once, or credited to
/// `PendingRefund` when the push fails (`BidRefunded` or `RefundDeferred`).
/// Only called for a leader's bid, which is always positive.
pub(crate) fn refund_bid(
    e: &Env,
    token_id: u128,
    bidder: &Address,
    amount: i128,
    payment_token: &Address,
) {
    // SECURITY: Only SAC tokens supported for payments
    let transfer_symbol = Symbol::new(e, "transfer");
    let refund_args = soroban_sdk::vec![
        e,
        e.current_contract_address().to_val(),
        bidder.to_val(),
        amount.into_val(e)
    ];

    e.authorize_as_current_contract(soroban_sdk::vec![
        e,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: payment_token.clone(),
                fn_name: transfer_symbol.clone(),
                args: refund_args.clone(),
            },
            sub_invocations: soroban_sdk::vec![e],
        }),
    ]);

    // Push the refund, but never let a recipient that cannot receive (removed
    // trustline, revoked SAC authorization) block the auction: on failure the
    // amount is credited to PendingRefund and pulled later via withdraw_refund.
    // A failed sub-call rolls back its own writes, so no tokens moved.
    let result = TokenClient::new(e, payment_token).try_transfer(
        &e.current_contract_address(),
        bidder,
        &amount,
    );

    match result {
        Ok(Ok(_)) => emit_bid_refunded(e, token_id, bidder, amount),
        _ => {
            add_pending_refund(e, bidder, amount);
            emit_refund_deferred(e, token_id, bidder, amount);
        }
    }
}
