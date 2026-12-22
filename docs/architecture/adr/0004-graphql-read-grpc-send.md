# ADR-0004: Чтение через GraphQL, отправка через gRPC

- Статус: accepted
- Дата: 2026-12-22
- Машина/автор: naezo, решение принято в ТЗ (SPEC §1.3)

## Контекст

Публичные ноды Sui отвечают `Method not found. JSON-RPC on public fullnodes has been deprecated` **[проверено]**.
Примеры и SDK на `SuiClient` и `SuiJsonRpcClient` не работают.

## Варианты

1. JSON-RPC — отключён на публичных нодах.
2. GraphQL для чтения и симуляции, gRPC для отправки.

## Решение

- Чтение, история и симуляция — Sui GraphQL, через модуль `sui`. Адрес — `SUI_GRAPHQL_URL`.
- Отправка транзакций — gRPC, `SuiGrpcClient`.
- JSON-RPC не используем нигде: ни в приложении, ни в `tools/`, ни в тестах.
- Публичные ноды держат около 100 запросов за 30 секунд (SPEC §13): запросы группируем псевдонимами и кэшируем.

## Последствия

- Инварианты: INV-10.
- Зависимости: `@mysten/sui` (ADR-0005).
- Готовый пример из интернета на `SuiClient` переписывается на GraphQL, а не подключается.
- Открыто: адрес gRPC в браузере (ASSUMPTIONS A-14), платный RPC (Q-6).
- Затронуты: `sui`, `simulate`, `wallet`, `clusters`, `rights`, `swap`, `web`, `tools`.
