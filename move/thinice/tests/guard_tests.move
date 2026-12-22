#[test_only]
module thinice::guard_tests;

use sui::clock;
use sui::coin;
use sui::event;
use sui::sui::SUI;
use thinice::guard::{Self, GuardPassed};

const MIN_OUT: u64 = 100;
const MAX_FEE: u64 = 10_000;
const DEADLINE: u64 = 60_000;

/// Полный маршрут из двух пулов с комиссиями `fee`, выходом `amount` в момент `now`.
fun swap(fee: u64, amount: u64, now: u64) {
    let mut ctx = tx_context::dummy();
    let mut clock = clock::create_for_testing(&mut ctx);
    clock.set_for_testing(now);

    let mut t = guard::open<SUI>(MIN_OUT, MAX_FEE, 2, DEADLINE);
    guard::check_fee(&mut t, fee);
    guard::check_fee(&mut t, fee);
    let out = guard::close(t, coin::mint_for_testing<SUI>(amount, &mut ctx), &clock, &ctx);

    assert!(out.burn_for_testing() == amount);
    clock.destroy_for_testing();
}

#[test]
fun passes_and_emits_event() {
    swap(500, 150, 1_000);
    assert!(
        event::events_by_type<GuardPassed>()
            == vector[guard::new_guard_passed<SUI>(@0x0, 150, MIN_OUT)],
    );
}

#[test]
fun passes_on_exact_limits() {
    swap(MAX_FEE, MIN_OUT, DEADLINE);
}

#[test, expected_failure(abort_code = guard::EZeroMinOut, location = thinice::guard)]
fun zero_min_out_aborts() {
    let _t = guard::open<SUI>(0, MAX_FEE, 1, DEADLINE);
    abort
}

#[test, expected_failure(abort_code = guard::EFeeTooHigh, location = thinice::guard)]
fun fee_above_limit_aborts() {
    swap(MAX_FEE + 1, MIN_OUT, 0);
}

#[test, expected_failure(abort_code = guard::EFeeNotChecked, location = thinice::guard)]
fun unchecked_pool_aborts() {
    let mut ctx = tx_context::dummy();
    let clock = clock::create_for_testing(&mut ctx);

    let mut t = guard::open<SUI>(MIN_OUT, MAX_FEE, 2, DEADLINE);
    guard::check_fee(&mut t, 0);
    let _out = guard::close(t, coin::mint_for_testing<SUI>(MIN_OUT, &mut ctx), &clock, &ctx);
    abort
}

#[test, expected_failure(arithmetic_error, location = thinice::guard)]
fun extra_fee_check_aborts() {
    let mut t = guard::open<SUI>(MIN_OUT, MAX_FEE, 1, DEADLINE);
    guard::check_fee(&mut t, 0);
    guard::check_fee(&mut t, 0);
    abort
}

#[test, expected_failure(abort_code = guard::ETooLittleOut, location = thinice::guard)]
fun output_below_min_aborts() {
    swap(0, MIN_OUT - 1, 0);
}

#[test, expected_failure(abort_code = guard::EExpired, location = thinice::guard)]
fun past_deadline_aborts() {
    swap(0, MIN_OUT, DEADLINE + 1);
}
