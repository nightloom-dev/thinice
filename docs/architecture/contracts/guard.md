# Контракт: guard

Поставщик `guard` (Move). Потребители: `swap`, `tools`. Сигнатуры, ошибки и функции комиссии DEX — дословно
SPEC §7.3, здесь — как этим пользоваться.

## Порядок вызовов

1. `guard::open<Out>(min_out, max_fee_ppm, pools, deadline_ms)` → `Ticket<Out>`.
2. Для каждого пула маршрута: функция комиссии DEX → `guard::check_fee<Out>(&mut ticket, fee_ppm)`.
3. Своп, `routerSwap` → `Coin<Out>`.
4. `guard::close<Out>(ticket, out, clock, ctx)` → `Coin<Out>`, событие `GuardPassed`.
5. Перевод монеты пользователю.

## Правила для вызывающего

- `pools` = число пулов в маршруте. Меньше проверок — `EFeeNotChecked`.
- `max_fee_ppm`: 1% = `10000`. У Cetus комиссия уже в миллионных долях.
- `deadline_ms` — абсолютное время часов Sui, мс: сейчас + 60 000.
- `clock` — общий объект `0x6`.
- Адрес пакета — `NEXT_PUBLIC_GUARD_PACKAGE_ID`.
- По коду отказа экран показывает причину: `EFeeTooHigh`, `ETooLittleOut`, `EExpired`. `EZeroMinOut` и
  `EFeeNotChecked` — наша ошибка сборки, пользователь их видеть не должен.
