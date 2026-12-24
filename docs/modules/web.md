# Модуль web

- Владелец: artem (см. OWNERS)
- Пути: `app/page.tsx`, `app/check/`, `app/t/`, `app/w/`, `app/post/`, `app/v/`, `app/agents/`, `app/privacy/`, `components/`, `tests/web/`
- Контракты: своего нет, потребляет `contracts/api.md`
- Связанные ADR: ADR-0003, ADR-0004, ADR-0005, ADR-0012, ADR-0015, ADR-0016, ADR-0017, ADR-0018, ADR-0019, ADR-0023, ADR-0025, ADR-0026, ADR-0028, ADR-0029, ADR-0031, ADR-0033
- Для карточки: `read: docs/spec/SPEC.md#12. Интерфейс, docs/spec/SPEC.md#2. Уточнения, docs/architecture/contracts/api.md#Контракт, docs/architecture/contracts/common.md#Контракт, docs/spec/sources/PRODUCT.md#Главная визуальная метафора`

## Назначение

Экраны: строка ввода, токен, кошелёк, карточка, страница для агентов; подпись и отправка свопа. Интерфейс на английском.

## Публичный API

Страницы `/` (лендинг), `/check`, `/t/[coinType]`, `/t/[coinType]/map`, `/w`, `/w/[address]`, `/w/tx/[digest]`, `/v/[id]`, `/post`, `/agents`, `app/not-found.tsx` (`components/lost/`), `app/error.tsx` и картинка карточки 1200×675 `/v/[id]/opengraph-image`.

## Зависит от

`curve` и `verdict` (чистые функции), `readCard`, `lib/thresholds.ts`, `src/contracts/`, `@mysten/dapp-kit-react`, `@mysten/sui` (gRPC-клиент, транзакция, утилиты). Данные — маршруты `api`.

## Заметки для воркера

- Каждый блок экрана — свой каталог в `components/` и своя задача. Структура и вид — `docs/design/DESIGN.md` (ADR-0031), части и CSS — `components/ink/`, отложенное — `docs/design/LATER.md`. Верхнюю панель (`top-bar`) ставит каждая страница, не `app/layout.tsx`. Кошелёк в ней — `dynamic`: `error.tsx` и `not-found.tsx` Next грузит и на лендинге. Страница кладёт панель и `main` в `div.ti-page.frame`; весь CSS (`components/ink/ink.css`) подключает `app/layout.tsx`.
- Экран токена (`token-screen/view.tsx`) сверху вниз: фраза с суммой и вердиктом, рядом исходы (`ScenarioList`), график `WhatIfChart`, линейка `AmountRuler` с кнопками, пост и обещания — `claims`, факты — `facts`. Исход — набор id событий до продажи, его считает `runScenario`. «Make your own» ставит на место исходов список событий (`EventList`), под график — чёрные метки. План, пределы и отправка — панель «Order», `swap`: при ней исходы и линейка скрыты. По сценарию фразы (`PlanScenario`) считаются только «At risk» и «Comes back». «sending» — когда подпись уже есть (`onSending`).
- Перо на экране токена — три `Writing` рядом: фраза, исходы, график. Ключ ответа — монета, сумма и сценарий, у фразы ещё и сколько вернётся. Тянут линейку или метку — `still` до остановки. Ждём ответ — `answer={null}`, черту под «reading the pool» двигает только число пришедших ответов (`done` у `Verdict`). Штрих, который появляется вместе с линией графика, помечают `data-ink-on` (доля линии, 0–1).
- Лендинг `/` — `components/landing/`: без `TopBar`, стили только внутри `.land` (`landing.css`), числа — `model.ts` из снимка `components/demo/snapshot.json`, без сети. Перо пишет ещё HTML сервера: время штрихов стоит в CSS (`--ink-at`, `--ink-for`), `Writing` знает только их сумму (`cssMs`). Поменял время в CSS — поменяй и `cssMs`.
- Раздел X post — `components/post/`: `index.tsx` спрашивает маршруты, `view.tsx` раскладывает текст по цитатам и показывает статусы. Слово трогаем, только если `claims[].quote` дословно есть в тексте. Сумма — `model()`, та же, что на экране токена; она же — у суммы из поста (`splitPost`). Пока нет статусов или этой суммы, `Writing` получает `answer={null}` и не пишет.
- Доказательства — `components/facts/`: строки Holders, Pool, Contract, Simulation на `FactList` (открыта одна) и Explanation под ними. Id продавцов — как у `events()`.
- Карта кошельков — `components/map/`: `model.ts` — продавцы (те же, что у `events()`) и сколько монет продадут нажатые, `index.tsx` — экран. Отчёты грузит `token-screen/reports.ts`, сумма — из кривой, без сети. Доли и время покупки — из `Cluster.members` (ADR-0032); нет поля (старый кэш) — часть группы поровну и раскладка без шкалы времени. Сумма меняется один раз, когда перо дописало (`onDone` у `Writing`).
- «Безопасной суммы нет» решает одна функция — `noSafeAmount` из `components/safe.ts`: ползунок, план и `/api/explain`. Файл без React: его читает маршрут. Причина есть — «Order» открывается на «Don’t buy», котировка и подпись только после «Buy anyway».
- Продать нельзя — «No way out»: сумм выхода нет нигде на экране. Не проверено — не «Safe».
- Экран токена — `components/token-screen/`: `index.tsx` загружает, `model.ts` собирает данные блоков без сети и React, `scenario.ts` — свой сценарий: события, цена по шагам и сумма (есть точная котировка за этим набором продавцов — из неё, `quoted` из `model()`; нет — из кривой), `view.tsx` рисует. Свой сценарий — `Plan`: событие → шаг 0…11 и шаг своей продажи; держит его `index.tsx`, он же пишет в адрес (`?own=…`, с суммой) через `history.replaceState`, без запроса, раз после остановки (лимит Safari); уходим ссылкой или через `usePush`: запись поверх начатого перехода отменяет его. Адрес главнее `initialAmountUsd`: сервер о такой смене не знает, а сменился адрес не нами (ссылка на ту же монету, «Назад») — экран открывается заново (`reopen`). Id из адреса принимаем, только если такое событие есть в списке этой монеты. Отчёт, который о нём знает, отказал — суммы нет, фраза называет причину. Запрос к маршруту с разбором ошибки — `load` из `components/load.ts`.
- Watching — `components/watch/`: `store.ts` — монеты в `localStorage` (чужое и испорченное отбрасываем, отказ записи — `false`), `checks.ts` — снимок, «было — стало», проверка по одной монете, `index.tsx` — кнопка, вкладка, «Since you bought» и строка новости (её ставит `TopBar`). Пока человек тянет или печатает (`busy.ts`), строка новости ждёт. Новая проверка монеты — любой полный ответ `useReports`. `was: null` — точки отсчёта ещё нет: её ставит `addCheck` первой проверкой после покупки. Минутный предел сервера держит `room` из `components/load.ts`.
- Ползунок в сеть не ходит: считает `curve` в браузере, точные котировки — через 300 мс после остановки (AC-4).
- Подпись главной цифры — «If price returns to where it was before you bought», не «Immediate exit».
- Цвет всегда вместе со словом и иконкой. Ползунок с клавиатуры, контраст от 4.5:1, `prefers-reduced-motion`, ширина от 375 px.
- У каждого блока свои состояния: загрузка, `unknown` с причиной, ошибка источника. Рядом с цифрой источник и время.
- Состояния экрана сделки (`tests/web/states.test.tsx`): слова ожидания — по тому, чей ответ ещё не пришёл; `/api/curve` отказал — ни одной суммы, даже точной; старше `SCREEN_STALE_MS` — «Check again» вместо покупки и в «Order», начатую сделку не трогаем. Монеты или кошелька нет — `notFound()`: по виду адреса на сервере, по ответу `/api/token` в `reports.ts`.
- Имена и символы — только как текст, никакого `dangerouslySetInnerHTML`. Иконки — через прокси (A-32). Адрес монеты виден всегда.
- Без кошелька работает всё, кроме отправки. Адрес gRPC в браузере — A-14.
- Кошелёк может сам заблокировать сделку, которая отменится: демонстрацию отмены делает `tools` (SPEC §7.4).
- Снимок четырёх монет — `components/demo/snapshot.json`, пишет его `node components/demo/record.mjs <адрес>`, не руками. По нему считают пример на старте (LOFI) и `components/landing/model.ts`.
- Карточка — `components/snapshot/`: `index.tsx` — страница `/v/[id]`, `dialog.tsx` — окно «Card for X» (`TokenCard` — кнопка Share и под постом, `WalletCard` — кошелёк), `image.tsx` — один рисунок на всё для `next/og`: только flex и inline-стили, цвета из `components/ink/tokens.css`, шрифты — TTF из `public/fonts/`. PNG и текст поста (заголовок `x-card-text`) окно берёт с адреса картинки: `/v/[id]/opengraph-image` или `/api/wallet/card` (ADR-0033). Новая карточка — ещё одна функция, которая возвращает `Drawing`.
- Логотип и персонажа Lofi не использовать. Подвал: «Not an official Lofi product. Not financial advice.» и политика приватности (SPEC §8).
- Карту кошельков урезаем третьей: строка Holders должна работать без неё.
