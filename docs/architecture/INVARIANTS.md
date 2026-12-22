# Инварианты

Формат: `- **INV-N** <правило>. check: <проверка>`, где проверка — `verify:<имя>` (встроена в scripts/verify),
`depcruise:<правило>` (.dependency-cruiser.cjs) или `test:<путь>`. `verify` краснеет на правиле без проверки.

## Действуют

- **INV-1** Ветка воркера не меняет пути модулей чужой машины (OWNERS). check: verify:owners
- **INV-2** Ветка воркера не меняет SPEC, ACCEPTANCE, e2e, verify, ADR, deps.allow, контракты, CI. check: verify:protected-paths
- **INV-3** Каждая зависимость в манифестах есть в deps.allow со ссылкой на существующий ADR. check: verify:deps-allowlist
- **INV-4** AGENTS.md ≤150 строк, доки в лимитах символов `[limits]`. check: verify:size-limits
- **INV-5** Число тестов не падает относительно main. check: verify:test-count
- **INV-6** Модуль импортирует другой модуль только через src/contracts. check: depcruise:no-cross-module
- **INV-7** Контракты не зависят от модулей. check: depcruise:contracts-are-leaves
- **INV-8** Нет циклических зависимостей. check: depcruise:no-circular
- **INV-9** Прод-код не импортирует тесты. check: depcruise:no-test-imports-in-src
- **INV-10** JSON-RPC не используем: ни `SuiClient`, ни `SuiJsonRpcClient`. check: depcruise:no-jsonrpc
- **INV-11** Одна копия `@mysten/sui`, 3.2.0. check: test:tests/arch/single-sui.test.ts
- **INV-12** Пороги — только в `lib/thresholds.ts`. check: test:tests/arch/thresholds.test.ts
- **INV-13** Ключи только на сервере: `NEXT_PUBLIC_` лишь у `GUARD_PACKAGE_ID`. check: test:tests/arch/env.test.ts
- **INV-20** `web` не импортирует серверные модули. check: depcruise:web-no-server

## Обязательны сразу, проверка появится с кодом

Нарушать нельзя уже сейчас, ревьюер отклоняет. Появился файл проверки — лид переносит строку выше в формате `check:`.

- INV-14 (M2) `unknown` никогда не зелёный: `unknown` в правах или продаваемости не даёт `solid`. Проверка: `tests/verdict/unknown.test.ts`
- INV-15 (M5) Числа считает код: цифра вне метки в ответе AI — ответ отброшен; без AI вердикт тот же. Проверка: `tests/ai/no-digits.test.ts`
- INV-16 (M2) Имя, символ, иконка токена и текст поста — недоверенный ввод: выводим как текст, иконки через прокси, в AI — отдельным блоком данных. Проверка: `tests/web/untrusted.test.ts`, `tests/ai/untrusted.test.ts`
- INV-17 (M2) Каждый вход маршрута проверен `zod`. Проверка: `tests/api/validation.test.ts`
- INV-18 (M5) Числа карточки считает сервер, от клиента не принимает. Проверка: `tests/api/card.test.ts`
- INV-19 (M3) Подпись не запрашиваем, если симуляция с `checksEnabled: true` не прошла. Проверка: `tests/swap/simulate-first.test.ts`
