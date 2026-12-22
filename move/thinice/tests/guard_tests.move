#[test_only]
module thinice::guard_tests;

use thinice::guard;

#[test]
fun one_percent_is_ten_thousand_ppm() {
    assert!(guard::ppm() / 100 == 10_000);
}
