# Модуль web

- Владелец: artem (см. OWNERS)
- Пути: `app/page.tsx`, `app/globals.css` (старый вид, уйдёт), `app/t/`, `app/w/`, `app/post/`, `app/v/`, `app/agents/`, `app/privacy/`, `components/`, `tests/web/`
- Контракты: своего нет, потребляет `contracts/api.md`
- Связанные ADR: ADR-0003, ADR-0004, ADR-0005, ADR-0012, ADR-0015, ADR-0016, ADR-0017, ADR-0018, ADR-0019, ADR-0023, ADR-0025, ADR-0026, ADR-0028, ADR-0029, ADR-0031
- Для карточки: `read: docs/spec/SPEC.md#12. Интерфейс, docs/spec/SPEC.md#2. Уточнения, docs/architecture/contracts/api.md#Контракт, docs/architecture/contracts/common.md#Контракт, docs/spec/sources/PRODUCT.md#Главная визуальная метафора`

## Назначение

Экраны: строка ввода, токен, кошелёк, карточка, страница для агентов; подпись и отправка свопа. Интерфейс на английском.

## Публичный API

Страницы `/`, `/t/[coinType]`, `/t/[coinType]/map`, `/w`, `/w/[address]`, `/w/tx/[digest]`, `/v/[id]`, `/post`, `/agents` и картинки 1200×675: карточки `/v/[id]/opengraph-image`, кошелька `/w/[address]/card` (`?hide` — без адреса).

## Зависит от

`curve` и `verdict` (чистые функции), `readCard`, `lib/thresholds.ts`, `src/contracts/`, `@mysten/dapp-kit-react`, `@mysten/sui` (gRPC-клиент, транзакция, утилиты). Данные — маршруты `api`.

## Заметки для воркера

- Каждый блок экрана — свой каталог в `components/` и своя задача. Структура и вид — `docs/design/DESIGN.md` (ADR-0031), части и CSS — `components/ink/`, отложенное — `docs/design/LATER.md`. Верхнюю панель (`top-bar`) ставит каждая страница, не `app/layout.tsx`. Новая страница импортирует `components/ink/ink.css` и кладёт панель и `main` в `div.ti-page.frame`; на старой панель стоит прямо в `body`, её вид — `components/top-bar/old.css` (уйдёт с `app/globals.css`).
- Экран токена (`token-screen/view.tsx`) сверху вниз: фраза с суммой и вердиктом, рядом исходы (`ScenarioList`), график `WhatIfChart`, линейка `AmountRuler` с кнопками, пост и обещания — `claims`, факты — `facts`. Исход и событие мира — одно и то же: набор id событий до продажи, их считает `runScenario`. План покупки, пределы и отправка — панель «Order», `swap`: открыта — исходы и линейка прячутся, график уходит под фразу. «sending» пишется, когда подпись уже есть (`onSending`); пока кошелёк спрашивает, слова нет.
- Раздел X post — `components/post/`: `index.tsx` спрашивает маршруты, `view.tsx` раскладывает текст по цитатам и показывает статусы. Слово трогаем, только если `claims[].quote` дословно есть в тексте. Сумма — `model()`, та же, с которой откроется экран токена. Пока статусов нет, `Writing` получает `answer={null}` и не пишет.
- Доказательства — `components/facts/`: строки Holders, Pool, Contract, Simulation на `FactList` (открыта одна) и Explanation под ними. Данные и открытая строка приходят аргументом, id продавцов — как у `events()`.
- Карта кошельков — `components/map/`: `model.ts` — продавцы (те же, что у `events()`) и сколько монет продадут нажатые, `index.tsx` — экран. Отчёты грузит общий с экраном токена `token-screen/reports.ts`, сумма — из кривой, без сети. Долей по адресам в `ClusterReport` нет: часть группы — поровну. Фраза считает по уже вычеркнутым (`onDone` у `Writing`): сумма меняется один раз, когда перо дописало.
- «Безопасной суммы нет» решает одна функция — `noSafeAmount` из `components/safe.ts`: ползунок, план и `/api/explain`. Файл без React: его читает маршрут. Причина есть — «Order» открывается на «Don’t buy», котировка и подпись только после «Buy anyway».
- Продать нельзя — «No way out»: сумм выхода нет нигде на экране. Не проверено — не «Safe».
- Экран токена — `components/token-screen/`: `index.tsx` загружает, `model.ts` собирает данные блоков без сети и React, `scenario.ts` — свой сценарий: события, цена по шагам и сумма (`quoted` из `model()`: есть точная котировка за этим набором продавцов — сумма из неё, как у готового исхода, нет — из кривой), `view.tsx` рисует. Запрос к маршруту с разбором ошибки — `load` из `components/load.ts`.
- Ползунок в сеть не ходит: считает `curve` в браузере, точные котировки — через 300 мс после остановки (AC-4).
- Подпись главной цифры — «If price returns to where it was before you bought». «Immediate exit» не писать.
- Цвет всегда вместе со словом и иконкой. Ползунок с клавиатуры, контраст от 4.5:1, `prefers-reduced-motion`, ширина от 375 px.
- У каждого блока свои состояния: загрузка, `unknown` с причиной, ошибка источника. Рядом с цифрой источник и время.
- Имена и символы — только как текст, никакого `dangerouslySetInnerHTML`. Иконки — через прокси (A-32). Адрес монеты виден всегда.
- Без кошелька работает всё, кроме отправки. Адрес gRPC в браузере — A-14.
- Кошелёк может сам заблокировать сделку, которая отменится: демонстрацию отмены делает `tools` (SPEC §7.4).
- Пример на старте — `components/demo/`: считает `model()` по `snapshot.json`. Снимок обновляет `node components/demo/record.mjs <адрес сайта>`, руками числа не правим.
- Карточка — `components/snapshot/`: `index.tsx` — страница `/v/[id]`, `dialog.tsx` — окно «Card for X» (`TokenCard` — кнопка Share и под постом, `WalletCard` — кошелёк), `image.tsx` — один рисунок на всё для `next/og`: только flex и inline-стили, цвета из `components/ink/tokens.css`, шрифты — TTF из `public/fonts/`. Окно ничего не рисует и не считает: PNG и текст поста (заголовок `x-card-text`) берёт с адреса картинки. Новая карточка — ещё одна функция, которая возвращает `Drawing`.
- Логотип и персонажа Lofi не использовать. Подвал: «Not an official Lofi product. Not financial advice.» и политика приватности (SPEC §8).
- Карту кошельков урезаем третьей: строка Holders должна работать без неё.
