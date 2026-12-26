# Модуль web

- Владелец: artem (см. OWNERS)
- Пути: `app/page.tsx`, `app/check/`, `app/t/`, `app/w/`, `app/post/`, `app/v/`, `app/agents/`, `app/privacy/`, `app/{error,not-found}.tsx`, `components/`, `tests/web/`
- Контракты: своего нет, потребляет `contracts/api.md`
- Связанные ADR: ADR-0003, ADR-0004, ADR-0005, ADR-0012, ADR-0015, ADR-0016, ADR-0017, ADR-0018, ADR-0019, ADR-0023, ADR-0025, ADR-0026, ADR-0028, ADR-0029, ADR-0031, ADR-0032, ADR-0033, ADR-0034, ADR-0035
- Для карточки: `read: docs/spec/SPEC.md#12. Интерфейс, docs/spec/SPEC.md#2. Уточнения, docs/architecture/contracts/api.md#Контракт, docs/architecture/contracts/common.md#Контракт, docs/spec/sources/PRODUCT.md#Главная визуальная метафора`

## Назначение

Экраны: строка ввода, токен, кошелёк, карточка, страница для агентов; подпись и отправка свопа. Интерфейс на английском.

## Публичный API

Страницы `/` (лендинг), `/check`, `/t/[coinType]`, `/t/[coinType]/map`, `/w`, `/w/[address]`, `/w/tx/[digest]`, `/v/[id]`, `/post`, `/agents`, `/privacy`, «не найдено» (`components/lost/`), `app/error.tsx` и картинка карточки 1200×675 `/v/[id]/opengraph-image`.

## Зависит от

`curve` и `verdict` (чистые функции), `readCard`, `lib/thresholds.ts`, `src/contracts/`, `@mysten/dapp-kit-react`, `@mysten/sui` (gRPC-клиент, транзакция, утилиты). Данные — маршруты `api`.

## Заметки для воркера

- Каждый блок экрана — свой каталог в `components/` и своя задача. Структура и вид — `docs/design/DESIGN.md` (ADR-0031), части и CSS — `components/ink/`, отложенное — `docs/design/LATER.md`. Верхнюю панель (`top-bar`) ставит каждая страница, не `app/layout.tsx`. Кошелёк в ней — `dynamic`: `error.tsx` и `not-found.tsx` Next грузит и на лендинге. Страница кладёт панель и `main` в `div.ti-page.frame`; весь CSS (`components/ink/ink.css`) подключает `app/layout.tsx`.
- Экран токена (`token-screen/view.tsx`) сверху вниз: фраза с суммой и вердиктом, исходы (`ScenarioList`), график `WhatIfChart`, линейка `AmountRuler` с кнопками, `claims`, `facts`. Исход — набор id событий до продажи, его считает `runScenario`. «Make your own» ставит на место исходов `EventList`, под график — чёрные метки. Панель «Order» — `swap`: при ней исходы и линейка скрыты; по сценарию фразы (`PlanScenario`) считаются только «At risk» и «Comes back».
- Перо на экране токена — три `Writing` рядом: фраза, исходы, график. Ключ ответа — монета, сумма и сценарий, у фразы ещё и сколько вернётся. Тянут линейку или метку — `still` до остановки. Ждём ответ — `answer={null}`, черту под «reading the pool» двигает только число пришедших ответов (`done` у `Verdict`). Штрих, который появляется вместе с линией графика, помечают `data-ink-on` (доля линии, 0–1).
- Лендинг `/` — `components/landing/`: без `TopBar`, стили только внутри `.land` (`landing.css`, `fall.css`, `crash.css`), падение — `fall.tsx`, его геометрия — `layout.ts`, числа — `model.ts` из снимка `components/demo/snapshot.json`, без сети. Перо пишет ещё HTML сервера: время штрихов стоит в CSS (`--ink-at`, `--ink-for`), `Writing` знает только их сумму (`cssMs`). Поменял время в CSS — поменяй и `cssMs`.
- Раздел X post — `components/post/`: `index.tsx` — запросы, `view.tsx` — текст по цитатам и статусы. Слово трогаем, только если `claims[].quote` дословно есть в тексте. Сумма — `model()`, как на экране токена; она же — у суммы из поста (`splitPost`) и в первой строке, место держит невидимая `.held`. Нет статусов или суммы — `Writing` получает `answer={null}` и не пишет.
- Доказательства — `components/facts/`: строки Holders, Pool, Contract, Simulation на `FactList` (открыта одна) и Explanation под ними. Id продавцов — как у `events()`. Ждём ответ заново — место в раскрытой строке держит `useHeld` (`parts.tsx`).
- Карта кошельков — `components/map/`: `model.ts` — продавцы (те же, что у `events()`) и сколько монет продадут нажатые, `index.tsx` — экран. Отчёты грузит `token-screen/reports.ts`, сумма — из кривой, без сети. Доли и время покупки — из `Cluster.members` (ADR-0032); нет поля (старый кэш) — часть группы поровну и раскладка без шкалы времени. Сумма меняется один раз, когда перо дописало (`onDone` у `Writing`). `sold = null` — ещё не выбирали: вычеркнута крупнейшая связанная группа.
- «Безопасной суммы нет» решает `noSafeAmount` из `components/safe.ts`: ползунок, план, `/api/explain` и `/api/verdict` (ADR-0035). Там же предел (ADR-0037): `exitOf`. Без React: его читает маршрут. Причина есть — «Order» открывается на «Don’t buy», котировка и подпись только после «Buy anyway».
- Продать нельзя — «No way out»: сумм выхода нет нигде на экране. Не проверено — не «Safe».
- Экран токена — `components/token-screen/`: `index.tsx` загружает (`load` из `components/load.ts`), `model.ts` собирает данные блоков без сети и React, `scenario.ts` считает свой сценарий: по точной котировке за этим набором продавцов (`quoted`), нет её — по кривой. Свой сценарий — `Plan`: событие → шаг 0…11 и шаг своей продажи; `index.tsx` пишет его в адрес (`?own=…`, с суммой) без запроса, раз после остановки. Уходим ссылкой или через `usePush`: запись поверх начатого перехода отменяет его. Адрес главнее `initialAmountUsd`; сменился не нами — экран открывается заново (`reopen`). Id из адреса принимаем, только если событие есть в списке монеты.
- Watching — `components/watch/`: `store.ts` — монеты в `localStorage` (чужое и испорченное отбрасываем, отказ записи — `false`), `checks.ts` — снимок, «было — стало», проверка по одной монете, `index.tsx` — кнопка, вкладка, «Since you bought» и строка новости (её ставит `TopBar`). Пока человек тянет или печатает (`busy.ts`), строка новости ждёт. Новая проверка монеты — любой полный ответ `useReports`. `was: null` — точки отсчёта ещё нет: её ставит `addCheck` первой проверкой после покупки. Минутный предел сервера держит `room` из `components/load.ts`.
- Ползунок считает `curve`, без сети; котировки — через 300 мс после остановки (AC-4), открыли вне кривой — сразу.
- Подпись главной цифры — «If price returns to where it was before you bought», не «Immediate exit».
- Жест пера — всегда рядом со словами, тема одна, светлая. Ползунок с клавиатуры, контраст от 4.5:1, `prefers-reduced-motion`, ширина от 375 px.
- У каждого блока свои состояния: загрузка, `unknown` с причиной, ошибка источника. Источник и время не пишем (A-49).
- Состояния экрана сделки (`tests/web/states.test.tsx`): слова ожидания — по тому, чей ответ ещё не пришёл; `/api/curve` отказал — ни сумм, даже точных, ни вердикта, графика и линейки; рынка нет — «No way out» без графика и линейки; кошельки `unknown` (`partial`) — «linked» и «all» без суммы; старше `SCREEN_STALE_MS` — «Check again» вместо покупки, начатую сделку не трогаем. Монеты или кошелька нет — `notFound()`.
- Имена и символы — только как текст, никакого `dangerouslySetInnerHTML`. Иконок монет нет (A-32). Адрес монеты виден всегда.
- Без кошелька работает всё, кроме отправки. Адрес gRPC в браузере — A-14.
- Кошелёк может сам заблокировать сделку, которая отменится: демонстрацию отмены делает `tools` (SPEC §7.4).
- Снимок четырёх монет — `components/demo/snapshot.json`, пишет его `node components/demo/record.mjs <адрес>`, не руками. По нему считают пример на `/check` и `landing/model.ts`.
- Карточка — `components/snapshot/`: `index.tsx` — страница `/v/[id]`, `dialog.tsx` — окно «Card for X» (`TokenCard` — кнопка Share и под постом, `WalletCard` — кошелёк), `image.tsx` — один рисунок на всё для `next/og`: только flex и inline-стили, цвета из `components/ink/tokens.css`, шрифты — TTF из `public/fonts/`. PNG и текст поста (заголовок `x-card-text`) окно берёт с адреса картинки: `/v/[id]/opengraph-image` или `/api/wallet/card` (ADR-0033). Новая карточка — ещё одна функция, которая возвращает `Drawing`. Порог льда — по полю `safe` снимка (ADR-0035), не по вердикту.
- Логотип и персонажа Lofi не использовать. Подвал: «Not an official Lofi product. Not financial advice.» и политика приватности (SPEC §8).
- Карту кошельков урезаем третьей: строка Holders должна работать без неё.
