# Модуль verdict

- Владелец: naezo (см. OWNERS)
- Пути: `lib/verdict.ts`, `tests/verdict/`
- Контракты: `contracts/verdict.md`, `contracts/common.md`
- Связанные ADR: ADR-0007, ADR-0027 (слова на экране), ADR-0031 (жесты пера), ADR-0037 (сумма как предел)
- Для карточки: `read: docs/spec/SPEC.md#10. Правила, docs/spec/SPEC.md#1.5, docs/architecture/contracts/common.md#Контракт, docs/spec/ACCEPTANCE.md#AC-13`

## Назначение

Уровень вердикта и одна главная причина в долларах.

## Публичный API

`decide(input, atMost?)` → уровень, причина, признак «предварительный»; `atMost` — какие суммы известны только как предел сверху. Чистая функция, работает и в браузере.

## Зависит от

`src/contracts/`, `lib/thresholds.ts`.

## Заметки для воркера

- Срабатывает самый строгий уровень.
- `unknown` в правах или продаваемости — не лучше `cracking`. Про кластеры и кривую — A-17.
- Переключатели 0.2 / 0.5 / 1% на уровень не влияют: это гипотеза. Группа «creator» и крупнейший держатель — A-25.
- Границы: ровно 3% — ещё `solid` (A-16), ровно 15% — `broken`, ровно 50% очереди — `broken`. На каждую — тест.
- Общего балла нет.
- Слова Safe, Thin ice, Danger, No way out пишет `web`; здесь и в API — только `solid`, `cracking`, `broken`. «No way out» экран показывает при `sellable: danger` или без рынка.
- `lib/thresholds.ts` — файл лида. Не хватает порога — задача `decision`, не константа рядом.
