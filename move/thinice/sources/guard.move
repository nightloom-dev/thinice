/// Protects against market changes between signing and execution, not against a tampered site: whoever
/// builds the transaction sets the parameters.
module thinice::guard;

use std::type_name::{Self, TypeName};
use sui::clock::Clock;
use sui::coin::Coin;
use sui::event;

const EZeroMinOut: u64 = 0;
const EFeeTooHigh: u64 = 1;
const EFeeNotChecked: u64 = 2;
const ETooLittleOut: u64 = 3;
const EExpired: u64 = 4;

/// No abilities: the transaction can't finish until the ticket is closed.
public struct Ticket<phantom Out> {
    min_out: u64,
    max_fee_ppm: u64,
    fee_checks_left: u64,
    deadline_ms: u64,
}

public struct GuardPassed has copy, drop {
    sender: address,
    out_type: TypeName,
    amount_out: u64,
    min_out: u64,
}

/// `max_fee_ppm` is in parts per million (10_000 = 1%).
public fun open<Out>(min_out: u64, max_fee_ppm: u64, pools: u64, deadline_ms: u64): Ticket<Out> {
    assert!(min_out > 0, EZeroMinOut);
    Ticket { min_out, max_fee_ppm, fee_checks_left: pools, deadline_ms }
}

public fun check_fee<Out>(t: &mut Ticket<Out>, fee_ppm: u64) {
    assert!(fee_ppm <= t.max_fee_ppm, EFeeTooHigh);
    // A check beyond `pools` aborts here by going below zero.
    t.fee_checks_left = t.fee_checks_left - 1;
}

public fun close<Out>(t: Ticket<Out>, out: Coin<Out>, clock: &Clock, ctx: &TxContext): Coin<Out> {
    let Ticket { min_out, max_fee_ppm: _, fee_checks_left, deadline_ms } = t;
    assert!(fee_checks_left == 0, EFeeNotChecked);
    let amount_out = out.value();
    assert!(amount_out >= min_out, ETooLittleOut);
    assert!(clock.timestamp_ms() <= deadline_ms, EExpired);
    event::emit(GuardPassed {
        sender: ctx.sender(),
        out_type: type_name::with_defining_ids<Out>(),
        amount_out,
        min_out,
    });
    out
}

#[test_only]
public fun new_guard_passed<Out>(sender: address, amount_out: u64, min_out: u64): GuardPassed {
    GuardPassed { sender, out_type: type_name::with_defining_ids<Out>(), amount_out, min_out }
}
