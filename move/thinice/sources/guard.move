/// Защита свопа: минимум на выходе, потолок комиссии пула, срок. Контракт: docs/architecture/contracts/guard.md.
module thinice::guard;

/// Комиссии пулов считаем в миллионных долях: 10_000 — это 1%.
const PPM: u64 = 1_000_000;

public fun ppm(): u64 { PPM }
