# Экраны: печать и перо

Решение — ADR-0031. Чего пока не делаем — `docs/design/LATER.md`. Исходники (дизайн-система и макет владельца) в репо не
лежат: нужный кусок лид вставляет в карточку строкой `read:`, там он сжат (`h` = `createElement`, `F` = `Fragment`).
**Макет — это вид и поведение. Все его токены, числа, кошельки и сделки выдуманы**: в код, тесты и подписи они не идут.

## Принцип

**Печать — то, что говорят. Перо — то, что есть на самом деле.**

- Печать: Besley, чёрная (`--ink`). Слова трекера и поста, сумма пользователя, кнопки, ссылки, подписи.
- Перо: Nanum Pen Script, синее (`--pen`). Только то, что мы посчитали или проверили. Пером не пишут кнопки, ссылки, рамки,
  фокус и фон. Одна крупная надпись пером на экран.
- Одна светлая тема: бумага, чёрная линия, второстепенный текст `--ink-soft`. Нет серых плашек, теней, градиентов,
  скруглений, красного, жёлтого и зелёного. Движется только перо, правила — `docs/design/MOTION.md`.
- Жест по потере, `iceState(amount, back, blocked)` из `components/ink/pen.ts`: `holds` (не больше 3 %) — подчёркнуто и
  галочка, `cracks` — одна черта, `through` (15 % и больше) — зачёркано. Кольцо — «смотри сюда» или «выбрано», крест —
  «ушло» или «нельзя».
- **Галочка только при вердикте `solid`.** Вердикт хуже (право выпуска, непроверенная заморозка) — `blocked`: даже при малой
  потере сумма перечёркнута одной чертой, а причина написана рядом. Нет суммы назад — жеста нет, стоит «Not checked».
- Жест показывает потерю показанного исхода по тем же порогам, что и вердикт. «Продаёшь первым» — 3 и 15 %, `lossLevel`;
  сначала продают другие — 15 и 50 %, `queueLevel(amount, back, свой уровень)`. Второй случай рисуй так:
  `<Struck state={iceOf(level, verdict.level !== 'solid')}>`.
- Зачёркнутая сумма всегда стоит рядом с новой, и обе — текст. Штрихи `aria-hidden`. Смысл не держится на одном жесте.

## Слова

- Английский, коротко, доллары: «$707 back», а не «65% price impact». Называй, кто что делает: «6 linked wallets sell first».
- Печать — с заглавной и с точкой в предложениях. Перо — со строчной, без точки, до 5 слов.
- Перо не знает `−`, `–`, `—`, `…`: текст пером проходит через `penText`. Кириллицы нет в обоих шрифтах.
- «Linked wallets», «one owner» — только если есть доказательство связи. Нельзя: scam, insider, snipers, risky, баллы, проценты
  риска. «Largest among analysed wallets» остаётся как есть.
- Потеря: «If price returns to where it was before you bought» (SPEC §2). Никогда «right away», «immediately».
- Чужой кошелёк: «This wallet», «it bought». Свой: «Your wallet», «you bought».
- Нет данных — «Not checked» и кнопка «Try again». Не ноль, не прочерк, не пустое место.
- Рядом с суммой назад — безубыток: «To break even, the price has to rise 18%».
- Подвал: «Not an official Lofi product. Not financial advice.» и Privacy.

## Файлы

| Что | Где |
| --- | --- |
| Токены, `@font-face`, `print-*`, `pen-*` | `components/ink/tokens.css` |
| Части системы, классы `ti-*` | `components/ink/system.css` |
| Раскладка экранов: `check`, `facts`, `slip`, `coins`, `receipt`… | `components/ink/screens.css` |
| Вход | `components/ink/ink.css` — его импортирует `app/layout.tsx`, страницы — нет |
| Штрихи: `Struck`, `Pen`, `Tick`, `Over`, `Wordmark`, измерение ширины | `components/ink/marks.tsx` |
| Чистое, годится и серверу: `iceState`, `iceOf`, `lossLevel`, `queueLevel`, `usd`, `pct`, `penText`, `STROKE`, `ringAt`, `crossAt`, `curvePath` | `components/ink/pen.ts` |
| Анимация пера: обёртка `Writing` и её CSS | `components/ink/writing.tsx`, `components/ink/motion.css` |
| Остальные части | `components/ink/<text, forms, ruler, time, chart, lists, wallets, mistake>.tsx` |

- Классы бери из трёх файлов выше. Правила, которого там нет, дописывай в конец раздела своего экрана в `screens.css`.
- У части бывают две версии: `.ti-pick` в `system.css` и `.pick` в `screens.css` (так же `tabs`, `text`, `tag`, `own-row`, `fact`,
  `log`, `strip`). Части `components/ink/` берут `ti-*`. Версию без `ti-` берёт экран, если в макете на этом месте стоит она.
  Чего не взял никто, удалит последняя задача.
- Части рисуют штрихи по измеренной ширине. Первый рендер идёт на сервере: размер по умолчанию, без `document` и `window`
  вне эффектов. Каждый `.tsx` в `components/ink/` — `'use client'`.
- Числовые константы рисунка — строчными именами. Продуктовый порог — только `lib/thresholds.ts` (INV-12).
- Файл из `components/ink/` импортируется напрямую, общего `index` нет.

## Рамка всех страниц

Панель `components/top-bar`: логотип, разделы **Trade** `/check`, **Wallet** `/w`, **X post** `/post`, **For agents** `/agents`,
строка поиска, кнопка «Connect wallet» или короткий адрес. Текущий раздел — жирный на чёрной линии, `aria-current="page"`.
Поиск «Token, wallet, trade or X post»: пустой — примеры, со словом — одна распознанная строка, Enter ведёт на экран.
Разбор — наш `/api/resolve` (`components/smart-input`). На телефоне: логотип и кнопка, ниже поиск, ниже разделы; при
прокрутке остаются только разделы. На `/check` поля в панели нет: на странице ровно один `textbox`. Логотип ведёт на `/`.
У лендинга `/` панели нет, у него своя шапка.

## Экраны и откуда данные

### Лендинг `/`

Макет владельца от 23.12, переносится целиком. Код — `components/landing/`, стили там же, каждое правило внутри `.land`.
Числа не из макета: это снимок ответов наших маршрутов (`components/demo/snapshot.json`), посчитанный тем же `model()`, что
и экран токена. Страница в сеть не ходит.

| Часть | Что показывает | Источник |
| --- | --- | --- |
| Шапка | Логотип и две ссылки «Demo» и «Code» (`nav` «For judges»), без поиска и кошелька | Demo — `/t/<LOFI>?amount=2000`, Code — репозиторий |
| Первый экран | Печатью «Buy now», пером «bye $1,981»; «Bad-trade detector for Sui», кнопка «Check a trade» на `/check` | сумма минус `answer.sumUsd` у LOFI на $2,000 |
| Падение | Последний штрих «$» идёт вниз по странице и становится ценой: один доллар — всегда одно число пикселей, линия рисуется прокруткой. Точки — сколько кошельков группы уже продали, на конце линии висит остаток. Рядом шесть чужих фраз, каждая перечёркивается на следующем сливе | настоящая группа LOFI, `queueUsd` |
| Проверка | «Crash-test it before you buy»: линейка суммы и четыре монеты — штрих по `iceState`, пером сколько вернётся, справа причина | LOFI, NAVX, US, DEEP из снимка |
| Кто делает | Цитата @lofitheyeti от 6 декабря, вопрос обведён, ответ — логотип | `docs/spec/sources/HACKATHON.md` |
| Последняя строка | «Real sums from <дата снимка>: LOFI, $2,000» ссылкой на проверку, кнопка «Check a trade» | дата из `stamp.at` |

- **Порядок продаж** — от меньшего остатка к большему, и так подписано: «if 112 linked wallets sell, smallest first». Если
  первым продаёт крупнейший, всё падение — один обрыв; итог от порядка не зависит.
- **Шесть точек** выбирает код, чтобы ступени были ближе всего к равным. В группе до шести кошельков точка — один кошелёк.
- **Фразы** — чужие слова, а не данные. Число только в двух правках: «HODL» → «87 of 112 sold» и «100x» → «0.01x» (остаток к
  сумме), обе считает код. Слова «snipers» нет: это не доказано, пишем «linked wallets».
- **Монета в заголовке не названа.** LOFI названа мелко внизу, там же, где сумму можно проверить.
- **Причина в строке списка:** продаёт группа и её доля потери больше собственной — «112 linked wallets»; право создателя
  «danger» — «Can mint more»; своя потеря — «Thin pool»; кошельки не проверены — «Linked wallets not checked»; иначе «No linked
  wallets». Галочка — только при вердикте `solid`, как на всех экранах.

### Start `/check`

Вопрос «How much comes back if you buy now?» печатью, большое поле, примеры-ссылки, ниже снимок настоящих проверок с датой
(`components/demo`): сумма зачёркнута, рядом пером — сколько вернётся.

### Trade `/t/[coinType]?amount=`

Сетка `.check`: слева `.main` (фраза), справа `.outs` (исходы), ниже во всю ширину график, `.tools` (линейка и кнопки), факты.

| Блок | Что показывает | Источник |
| --- | --- | --- |
| Фраза | «Buying ▾ LOFI ▾ for $2,000», пером «$707 back»; ниже причина и безубыток. Сумма правится на месте, «2k» понимает | `model()` в `components/token-screen/model.ts`: `answer`, `verdict` |
| «Holding» | «Holding LOFI worth $…», потеря от середины цен (A-46). «You paid» — только если покупка сделана в этом браузере | то же |
| Исходы | `ScenarioList`: You sell first, linked wallets, largest holder, everyone, 1 % выпуска; ещё «SUI falls 10%», «The creator mints 1%», «The creator blocks sales» | `outcomes` из `model()`, `rights.checks` |
| Свой сценарий | «Before you sell»: галочка на продавца и час; Done возвращает к исходам | `sellers()`; порядок → одна сумма |
| График | свечи за 2 или 7 дней, «сейчас», путь пером по сценарию, выноски у событий, глубина пула | `liquidity.candles`, `lib/curve` |
| Линейка суммы | $100–$20,000, логарифм, штриховка выше `iceHoldsUsd`. Один `input type=range` | `/api/curve`; без сети при движении (AC-4) |
| Кнопки | «Fix this trade» (или «Buy safely», если держит), «Share» | `components/swap`, карточка |
| Факты | «A tracker says / we checked», строки раскрываются | ниже |

Нельзя продать: «Sales blocked», назад $0, вместо покупки — что делать. График: правее «сейчас» цену двигают только продажи
из сценария, это написано под ним. Час события меняет порядок, а не размер потери.

**Факты.** Слева печать (что видно в трекере), справа перо (что нашли):

| Строка | Печать | Перо | Внутри |
| --- | --- | --- | --- |
| Holders | столько-то кошельков среди проверенных | «one owner, 6.7%» или «no links found» | «What comes back if they sell first», почему это один владелец, ссылка на карту |
| Pool | объявленный TVL | «about $2.6K moves it 20%» | лесенка глубины 10, 20, 50 %, таблица пулов, LP, объём |
| Contract | короткий адрес контракта | «can mint more» или «nothing dangerous» | Minting, Freezing, Upgrades с доказательствами и ссылками |
| Simulation | «Our formula says $X» | «the network says $Y» | котировка, разница, чекпоинт, кнопка «Check against live network state» |

Под фактами — абзац Explanation с пометкой «template» или «written by AI».

**Состояния.** Ждём: печать сразу, пером «reading the pool», суммы исходов пусты. Пул не ответил: «the pool didn’t
answer», «So we can’t say how much comes back. No number is better than a wrong one.», Try again. Старше
`SCREEN_STALE_MS`: полоса «Checked 14 minutes ago» и «Check again» вместо покупки. Часть проверок упала — «Not checked» в строке.

### Order — правая колонка `.slip` на экране токена

План: сумма или шаги, что выйдет, минимум (`minOut`), комиссия пула, допуск; «If it goes wrong» — что сделает guard.
Подпись только кнопкой. Отмена: «not sent», «Nothing was sent, so nothing is lost.», ожидали столько-то, вышло бы столько-то.
Логика `components/swap` прежняя: сначала симуляция, потом подпись.

### Map `/t/[coinType]/map`

Кошельки кругами: площадь — остаток, слева направо — когда купил («launch», «+2 min»), кому монету переслали — кучкой справа
(«got it by transfer»); по вертикали место ничего не значит. Связанные обведены пером, подпись говорит, за сколько купили
(«all in 40 seconds»). Нет `Cluster.members` — круги без шкалы. Нажатие заставляет кошелёк продать раньше тебя, сумма во фразе
пересчитывается из кривых. Списки: «If they sell before you», «Why N wallets are one owner» (`links[].type`), «What they are
doing now» (`netChange24h`). Оси «почём» нет: цены покупки в ответе нет (LATER L-1).

### Wallet `/w`, `/w/[address]`

Вкладки: **In hand now**, **How it trades**, у своего кошелька ещё **Watching**. `/w` без кошелька — «needs your wallet» и поле адреса.

- In hand now: «Your wallet shows $X», пером «$Y back»; таблица Coin, On paper, In hand, Why; непроверенные — «Not checked».
- How it trades: 7 или 30 дней, пером — сумма ошибок, четыре ошибки с иконками (`Mistake`), журнал сделок с ошибками.
  «No mistakes found» — если ничего нет; «not measured» — если тонкий лёд не посчитан.
- Watching: монеты из `localStorage` этого браузера, снимок против новой проверки; кошелёк не нужен. Сравнить не с чем —
  «Could not compare», а не «all quiet». Изменилось — ещё и строка новости под шапкой любой страницы.
  Купили здесь — сравниваем с первой проверкой после покупки: сама покупка сдвигает цену. До неё — «Not checked since you
  bought». Под суммой — «Counts every buy made here, not what you hold now», рядом ссылка «Forget this purchase».

### Past trade `/w/tx/[digest]`

Сверху вкладки кошелька этой сделки. Есть `TradeReport.detail` — график `TradeChart` (часы за сутки до и после, час сделки в
кольце, меньше двух свечей — без графика) и таблица `.log.is-receipt`: «You paid», «Your buy moved the price», «The pool took»,
«24 hours later» — те же токены по цене через сутки, пером разница с заплаченным. Нет — чек «As it went». Ниже «What we see»:
ошибки с ценой и пункты `unchecked`. Сколько вернулось и «что если» — L-10.

### X post `/post`

Слева текст поста с зачёркнутыми неверными словами, справа пером — что нашли. Поле для вставки текста. Статусы supported,
contradicted, not checkable остаются словами. Фраза без обещания — своей строкой и без статуса, у суммы из поста — «$… back».
Дальше — сумма назад, ссылка на экран токена и его график в том же исходе, без вкладок, меток и столбца пула.

### For agents `/agents`

Запрос, ответ, пометки пером у полей. Пример — настоящий ответ `/api/v1/check` со снимком даты.

### Card for X

`<dialog>`: картинка 1200×675, текст ответа, Copy text, Copy picture, Save PNG, «Hide the address» для кошелька, ссылка на
пост в X. Карточка токена сохраняет ссылку `/v/[id]` и картинку `next/og`; под разбором поста — та же карточка, для монеты и
суммы из поста. Окно берёт готовый PNG с сервера: второго рисования в браузере нет. Другие карточки макета — L-15.

## Обязательно

- Кнопки и цели от 44 px, фокус — чёрная рамка, контраст от 4.5:1. Всё, что тянут мышью, двигают и стрелки.
- 375 px без горизонтальной прокрутки. На телефоне прячутся глубина, старые свечи и вторые подписи, но не деньги и разделы.
- Данные из сети — через `components/safe.ts` и `components/load.ts`, ссылки только на проверенные адреса.
- График и карта имеют текстовое описание (`role="img"`, `aria-label`) с теми же числами.

## Имена, на которых стоят e2e

Меняешь имя — правь `e2e/` в той же задаче и пиши об этом в причине закрытия. Новое имя должно проверять то же самое.

- `region`: Token rights (Minting, Freezing, Upgrades; «OK», «Danger»; «UpgradeCap is held by the creator»), Live simulation,
  Explanation («template», «written by AI»), Claims in the post (supported, contradicted, not checkable), Mistakes
- `status` «Verdict» со словом solid, cracking или broken; `group` «You keep if price returns»; один `slider` с `aria-valuetext`
- Кнопки: «Check against live network state», «Share», «Fix this trade», «Connect wallet»; без кошелька нет «Sign…»
- Тексты: «if price recovers between steps», «On paper», «In hand», «no exit market», подвал
- Ползунок не ходит в сеть; через `EXACT_QUOTE_DELAY_MS` после остановки — один `/api/stress`
- `/check` — один `textbox`; `/` — без поля, кнопка «Check a trade»; 375 px — нет горизонтальной прокрутки
