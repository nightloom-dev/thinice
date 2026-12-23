# Дизайн экранов

Источник вида и структуры — макет владельца «THINICE mock-up» (22.12). Решение — ADR-0027. Стили макета целиком —
`docs/design/styles.css`: переноси оттуда правила по именам классов, не придумывай свои. Числа, токены и адреса в
разметке ниже — примеры, в продукте они приходят из маршрутов.

## Общие правила

- Нет данных — `unknown` с причиной, загрузка — `loading`, отказ источника — `error`: блок `Notice` на месте содержимого.
  Один отказ не прячет остальной экран. Не проверено — никогда не Safe.
- Цвет всегда с иконкой и словом. Иконки льда: `solid` целый шестиугольник, `crack` с трещиной, `broken` расколотый.
- Источник и время — у каждого блока чисел: строка `.fine` «Cetus · 14:05 UTC» под ним.
- Тексты: «If price returns to where it was before you bought», «linked wallets», «largest among analysed wallets»,
  «if price recovers between steps». Нельзя «right away», «scam», «insiders».
- Кнопки и метки — от 44 px. Спорит `styles.css` с этим файлом (там `.seg button` 34 px) — прав этот файл. Ширина 375 px без горизонтальной прокрутки. `prefers-reduced-motion` выключает анимацию.
- Числа, которые решают (пороги, периоды), — из `lib/thresholds.ts`. Размеры рисунка — строчными константами в блоке.

## Основа (`app/globals.css`)

- Токены `:root` из `styles.css`, пары через `light-dark()`: фон `--bg`, текст `--ink`, приглушённый `--mute`, линия
  `--line`, подложка `--wash`, тёмная вода `--water` с текстом `--foam`/`--haze`, лёд `--firm`/`--crack`/`--break`,
  текст статусов `--good`/`--warn`/`--bad`, свечи `--up`/`--down`, «что если» `--ahead`/`--next-*`, продавец `--seller`.
  `--unknown` макет не знает: добавь серый, отличимый от `--good`.
- Цвета — только в `:root` и только hex или `rgba()` внутри `light-dark()`. Тест контраста (`tests/web/ui.test.tsx`)
  разбирает обе темы.
- `color-scheme: light dark`: тема системы, переключателя нет.
- Шрифт: `/fonts/geologica.woff2`, `font-weight: 400 800`, `font-display: swap`; заголовки —
  `font-variation-settings: "SHRP" 100`, вес 700–800. Запасной — `system-ui`.
- Кнопки: `.fill` главная, `.ghost` с рамкой, `.quiet` текстом, `.sm` мелкая. Переключатель — `.seg` с `aria-pressed`.
- Точки перелома: 1200, 1079, 820, 640 px.

## Верхняя панель и подвал

```html
<header class="top">
  <a class="logo" href="/" aria-label="THINICE, home"><svg/><b>THINICE</b></a>
  <form class="find" role="search">…умная строка: input + .hint со списком вариантов…</form>
  <nav><a href="/agents">For agents</a><button class="ghost">Connect wallet</button></nav>
</header>
```

Логотип: `<path d="M13 1l10.4 6v12L13 25 2.6 19V7z" fill="currentColor"/>` и трещина
`<path d="M13 1l-2.2 7.2 4 3.4-4.6 4.8L13 25" fill="none" stroke="var(--bg)" stroke-width="2"/>`, viewBox 26×26.
На `/` строки в панели нет (`<TopBar search={false}/>`): на странице ровно один `textbox`. `app/layout.tsx` не трогаем.
Подвал `.foot`: «Not an official Lofi product. Not financial advice.» и ссылка на Privacy.

## Старт `/`

`.hello`: `h1` «How much comes back if you buy now?», `form.find.big` (textarea в одну строку + кнопка `.fill` «Check» +
`.hint`), `p.tries` «Try:» и примеры-ссылки. Ниже `a.canvas.demo` — сцена-пример из снимка настоящих данных с датой в
подписи («Example, data from 22 Dec 2026»); нет снимка — блока нет.

## Экран токена `/t/[coinType]`

```html
<section class="desk">              <!-- .fixing — открыт план: справа колонка 392 px -->
  <div class="sheet">
    <div id="lead">…пост, если пришли из X…</div>
    <div class="say"><h1>…фраза…</h1><div class="side"><span class="badge ok">Can be sold</span><button class="ghost">Share</button></div></div>
    <div class="canvas">
      <div class="then">…ответ и причины…</div>
      <div class="now">…период и цена…</div>
      <div class="ways" role="group" aria-label="Outcomes">…исходы плитками: телефон…</div>
      <div class="plot"><svg/></div>
      <div class="weight">…ползунок…</div>
      <div class="who">…сценарий…</div>
      <div class="act">…«Fix this trade» внизу экрана: телефон…</div>
    </div>
    <div class="proof">…строки доказательств…</div>
  </div>
  <aside class="fix">…план покупки…</aside>
</section>
```

Сетка `.canvas` (в `styles.css`): от 1000 px `"then then" "ways ways" "plot plot" "weight who"`; до 640 px
`"then" "plot" "ways" "now" "who" "list" "weight" "do"`.

### Фраза

```html
Buying <span class="pick"><b>LOFI</b>…</span> for <span class="pick sum"><b>$2,000</b><input inputmode="numeric" aria-label="Amount in dollars"></span>
```

Сумма правится на месте и связана с ползунком. Тикер — ссылка на ввод другого токена. Слово «Buying»
переключается на «Holding» (уже держу): сумма — в монетах на руках, ответ — сколько дадут за них сейчас, плана покупки
нет, потеря — от середины между ценой покупки и продажи (A-46). Значок `Can be sold` / `Can’t be sold` — по правам и
наличию рынка; не проверено — `Not checked`. Полный адрес монеты — `code` в строке «What the creator can do».

### Ответ и причины (`.then`)

```html
<div class="answer">
  <div class="verdict broken" role="status" aria-label="Verdict">
    <p class="state"><svg class="ic broken"/>Danger</p>
    <p class="big"><b>$704</b><span class="beside"><span>comes back <strong>−65%</strong></span>
      <button class="worst">worst case <b>$264</b></button></span></p>
    <p class="why">If price returns to where it was before you bought and linked wallets sell first, …</p>
  </div>
  <div class="do"><button class="fill">Fix this trade</button><button class="quiet">How it’s calculated</button></div>
</div>
<div class="risks"><h2>Why it’s risky</h2>
  <ul><li class="bad"><button><svg class="ic"/><span><b>5 linked wallets hold 6.7%</b> and can sell before you</span></button></li>…</ul>
</div>
```

- Сумма — выбранный исход. Сначала это «Linked wallets dump first», нет группы — «You sell first». `worst case` —
  наименьший из посчитанных исходов, кнопка выбирает его; если выбран он сам или суммы на экране равны — `<small class="worst">this is the worst case</small>`.
- Слова: `solid` Safe, `cracking` Thin ice, `broken` Danger, нельзя продать или нет рынка — No way out. Уровень даёт
  `decide()` по начальному исходу и не меняется от сценария. Главная причина `verdict.reason` — в `.why`.
- Заголовок причин: No way out — «Why it’s a trap»; есть `bad` — «Why it’s risky»; есть `warn` или `unknown` — «What to
  watch»; иначе «Why it looks safe».
- До пяти причин, сначала худшие, из настоящих проверок: связанные группы (`clusters`), глубина
  («Only $X holds a 10% drop», `depthUsd(c, 10)`), LP и объём (`lp`, `volume`), момент входа (`entry`), права
  (`rights`), комиссия пула. Нажатие открывает свою строку доказательств.
- «How it’s calculated» — `dialog`: формулы словами, источники, время.

### График (`.plot`)

Чистый SVG без библиотек: `(данные, ширина, высота) → разметка`. Классы — в `styles.css`: `grid tick wick up down vol
level tag today ahead nx fan lead end pill cash name order shield mark letter said strong dim`.

- Слева до линии `Now` — свечи `LiquidityReport.candles` за 48 часов (`CHART_SHORT_HOURS`) или 7 дней (`WEEK_HOURS`),
  переключатель `.seg` в `.now`. Внизу объём `volumeUsd`, подпись «Volume». Соседние часы склеиваются, чтобы свеча
  была не уже 3 px. Нет свечей — `unknown` слева, правая половина работает в процентах.
- Справа на подложке `.ahead` заголовок «What if» и **четыре шага вместо часов**: `You buy`, `Price returns`,
  `They sell`, `You sell`. Свеча шага `.nx.up`/`.nx.down` — от цены до шага к цене после:

  | Шаг | Цена после, от `P0` = close последней свечи |
  | --- | --- |
  | You buy | `P0 × (1 + priceRisePct(c, a)/100)` |
  | Price returns | `P0` |
  | They sell, X токенов | `P0 × (1 − priceDropPct(c, X)/100)` |
  | You sell, Q = B(a) | `P0 × (1 − priceDropPct(c, X + Q)/100)` |

  У «You sell first» шага `They sell` нет. `priceDropPct` = `null` (за сеткой) — линия обрывается.
  `priceRisePct` = `null` (плоский хвост `B`) — нет только свечи `You buy`, линия идёт дальше от `Price returns`.
  Сумма `unknown` — только если `null` у самой `returnedUsd` или `queueUsd`.
- Четыре линии исходов `path.fan`, выбранная `.on` толстая и цвета своего уровня; от конца — пунктир к сумме
  (`.end > .pill + .cash + .name`). Сумма — кнопка: выбирает исход. Метки B и S — `.mark.me`, продавцы — `.mark.them`.
- У правого края «Orders in the pool, money at each price»: полосы `priceBands(c, PRICE_BAND_PCT)`, растут справа
  налево; те, что съедят продавцы выбранного исхода, — `.order.hit`.
- План открыт — линия `.shield` «shield −1%»: `slippagePct` плана.
- `svg` — `role="group"` с текстовым пересказом (`.sr` таблица: шаг, цена, сумма). Движение ползунка перерисовывает
  график из кривых без единого запроса (AC-4).

### Исходы

| Имя | Сумма |
| --- | --- |
| You sell first | `returnedUsd(c, a)` |
| Linked wallets dump first | `queueUsd(c, a, X крупнейшей группы linked)` |
| Largest holder dumps first | `queueUsd(c, a, X крупнейшего держателя)`; он же в группе — исхода нет |
| All of them dump first | `queueUsd(c, a, все группы, creator тоже, + держатель вне их)`; продавец один — исхода нет |

После остановки ползунка точные котировки `/api/stress` заменяют числа кривой: `returnedUsd` — у «You sell first», `queueUsd`
— у исхода с источником из `QueueSource`. Для «You sell first» `x` — следующий источник из SPEC §6.3 (держатель, иначе 1%
выпуска): `returnedUsd` от него не зависит. У «All of them dump first» точной котировки нет, рядом с суммой — `estimate`.
На телефоне исходы — плитки `.ways` 2×2: `<button aria-pressed><span>имя</span><b>$704</b></button>`.

### Ползунок (`.weight`)

```html
<div class="kg"><label for="slide">Amount</label><input id="slide" type="range" style="--track:linear-gradient(…)">
  <div class="marks"><button style="left:…%">$100</button>… $500 $2K $5K $20K<i class="notch" style="left:…%"></i></div></div>
<p>Safe up to <b>$300</b>, and yours is 6.6× that.</p>
```

Дорожка окрашена уровнем собственной потери на каждой сумме, без чужих продаж. Безопасной суммы нет (`noSafeAmount`:
«No amount is safe here», «no amount is called safe») — зелёное становится `--crack`, остальные цвета не меняются;
продать нельзя или рынка нет — вся дорожка `--break`.
Засечка — `iceHoldsUsd`; `null` — «No amount is safe here». Один `slider` на экране, `aria-valuetext` — сумма и уровень. Запросы — через 300 мс после остановки.

### Сценарий (`.who`)

Кнопка `.ghost` «Customize scenario» открывает `.mix`: «Who sells» — переключатели: связанные кошельки, крупнейший
держатель, все, 0.2%, 0.5%, 1% of supply (`QUEUE_PRESETS_PCT`). Настроек рынка нет.

### Доказательства (`.proof`)

```html
<section class="row bad"><button class="ask" aria-expanded="false" aria-controls="p-holders"><svg class="ic"/>
  <span class="q">Who can sell before you</span><span class="a">Linked wallets hold 6.7%. If they sell first, $704 comes back</span><svg class="chev"/></button>
  <div class="body" id="p-holders" hidden>…</div></section>
```

| Строка | Внутри |
| --- | --- |
| Who can sell before you | список `.who` продавцов с суммой «если первыми», справа граф связей (`ClusterGraph`) и основания. Сначала имя продавца, потом сумма. Группы без монет (доля 0) — одной строкой «N more groups hold nothing now», не карточками |
| How much money holds the price | полосы `.bars`: «Shown by trackers» `tvlUsd`, «Holds a 2% drop», «Holds a 10% drop»; пулы `.pools`; LP, объём, момент входа |
| What the creator can do | `.rights`: допечатка, заморозка, обновление, регион «Token rights» |
| Check against live network state | симуляция: кнопка и регион «Live simulation» |
| Explanation | текст, кем написан, время цен |

Пост: блок `.tweet` над сценой, под сценой `.claims` — «2 of 3 claims don’t match the chain», строка: цитата, слово
(`supported`, `contradicted`, `not checkable`), пояснение. Регион «Claims in the post».

## План покупки (`aside.fix`)

Заголовок «Buy plan», крестик. Колонка 392 px, липкая; уже 1080 px — лист снизу. Фокус уходит на заголовок и
возвращается на кнопку, `Escape` закрывает.

- `.plans` — radio: `Your size $2,000`, `Safe size $300` (`iceHoldsUsd`; безопасной суммы нет — `Smaller size`),
  `Three buys of $667` (`splitPlan`, «if price recovers between steps»); справа `em` «−$1,296 at risk».
- `.guards` — «Shield»: `Price can move at most 1%` (`slippagePct`), `Pool fee can be at most 1%` (`maxPoolFeePct`),
  каждый — ползунок (`SLIPPAGE_RANGE_PCT`, `MAX_POOL_FEE_RANGE_PCT`), в начале 1% и 1%. Значения уходят в
  `/api/swap` после остановки, как сумма (AC-4).
- Котировка, только с кошельком: «Cancels if you’d get less than N LOFI» (`minOut`) прямо над кнопкой покупки.
- `.route` — пул и маршрут; `.fill` — «Connect wallet» или «Buy for $300 with a shield». Без кошелька кнопки подписи нет.
- `.fine` — «The shield works at the moment you buy. It won’t protect you from people who sell later.»
- Итог: «Trade went through» с digest или «The shield held» — что вышло за предел и сколько было. Только по ответу сети.

## Кошелёк `/w/[address]`

- `.pocket` (тёмная полоса): `h1.addr`, `.gap` из трёх сумм «Your wallet shows», «You’d get right now», «Out of reach».
- `.coins`: строка — ссылка на экран токена: `b.tk`, `span.money > i.full(width: paper/max) > i(width: hand/paper)`,
  `span.nums > b $hand + small of $paper`, `span.risk` иконка и слово. Нет рынка — «no exit market», сумма $0 (SPEC §11.1).
- `.habits`: «Mistakes cost $46 in 7 days», `.seg` 7 / 30 дней (`WALLET_PERIODS_DAYS`, по дате сделки), карточки `.hab`
  по видам ошибок — фильтр с `aria-pressed`, `.tape` — сделки со ссылкой на разбор, без мини-свечей.
- Проверено не всё (`pricesMissing`) — говорим сколько, не «No mistakes». Есть тильт с `costUsd: null` — рядом с суммой
  ошибок строка, что его цена не посчитана (ADR-0028).
- Обязательное из SPEC §11.1: метка «This wallet is the market» вместо красного слова, отдельный список монет без цены (в
  суммы не входят), под итогом строка про LP, стейкинг и лендинг.

## Разбор сделки

`.desk.receipt`: фраза «Bought LOFI for $500», слева ответ «$430 came back −14%», справа «What went wrong». Ниже
`.act2`: текст ошибки, «The mistake cost $46» и таблица `.pair` «As it went / With THINICE». Чего отчёт не знает, того
в таблице нет.

## Для агентов `/agents`

`.bots`: слева `h1` «A safety check for bots and agents», форма токен + сумма, «How to connect» — `POST /api/v1/check` и
инструмент MCP `check_token` на `/api/mcp`; справа `.code` — настоящий запрос и настоящий ответ. Поля — только из
`contracts/api.md`. Ответ живой, по кнопке.

## Карточка `/v/[id]`

Картинка 1200×675, фон `#04252d`: слева тикер, слово вердикта, сумма, «comes back from $2,000», причина; справа три цифры —
графика нет, в `CardSnapshot` нет кривой. Внизу дата, номер чекпоинта, логотип и адрес сайта. Шрифт картинки — статический
TTF Geologica в `public/fonts/`. На странице — «Post on X», «Save image» и «Check again» (SPEC §11.3).

## Чего нет и почему

«Pool pulled», «SUI −10%», «Hype», «Ordinary day», ось часов, перетаскивание B и S, «Big holders dump first» в кошельке,
мини-свечи сделок, строка «Demo tokens», «Demo: what happens as you send», оценки вида 74/100: нет данных, а
выдуманное в продукте не показываем.
