# Сценарий видео (AC-24)

Экраны — по макету (ADR-0027), правка по A-19 — 29.12. Цель — 4:00, допустимо 3–5 минут: речь около 3:00, действия идут под неё. Голос английский, экран — живой сайт.
`[…]` — цифры и ссылки: вписываем в день съёмки с того же экрана, который в кадре (SPEC §15).

Перед съёмкой:

- демо-токен — `$LOFI` (MILESTONES M1). Замер 2026-12-22: 390 связанных кошельков держат 6.69%; если они продадут раньше, от входа
  1813.6 SUI (~$1000) остаётся 1.16 SUI, симуляция сходится с кривой до 0.002%. В день съёмки замерить заново;
- сумма на экране и сумма симуляции разные: экран считает выход через все пулы, симуляция — через один пул Cetus (замер
  2026-12-23 на $1,000: $10 и $5.11). Сравниваем симуляцию только со строкой «Curve of the same pool»;
- «Buy anyway, with limits» есть, только если лёд держит хотя бы малый вход: нет кнопки — размеров и пределов в кадре не будет;
- текст поста — свой, с суммой «5k», утверждением о допечатке и обещанием роста: тогда на экране есть «supported» и «not checkable»;
- вариант Б сцены 3 — запасной: только если группа к съёмке всё продаст;
- два digest из `thinice-cv3.8`: отменённый и успешный своп, открыты в эксплорере;
- кошелёк из MILESTONES M4 — без имени владельца;
- чужой пост в кадре — без имени автора и аватара, либо свой текст;
- кэш прогрет: каждый экран открыт один раз за минуту до записи.

| Время | В кадре | Голос |
| --- | --- | --- |
| 0:00–0:25 | Пост с призывом купить `$LOFI`, копируем текст | You see a post: buy this coin, five thousand dollars, right now. The chart looks great. But the chart doesn't tell you what your own five thousand will be worth once you're in. THINICE does. |
| 0:25–0:50 | Главная, вставляем текст поста, открывается экран монеты: пост сверху, утверждения подчёркнуты. Кошелёк не подключён | Paste the post, a ticker, a coin address, a wallet or a transaction. No wallet connection. AI only reads the text: it finds the coin and picks out the claims. "Mint is renounced" is supported by the chain. "Easy twenty x" is something nobody can check. Every number you'll see is computed by code from live Sui data. |
| 0:50–1:35 | «Danger», крупная сумма, график «What if» по шагам, плитки «You sell first» и «Linked wallets sell first», ползунок от $5,000 вниз | The verdict is Danger. On the left of the chart are real candles. On the right is what happens to your money, step by step: you buy, the price returns to where it was, linked wallets sell, and you sell last. Of five thousand, `[$Y]` comes back. Even if you sell first, your own buy has moved the price, and you keep `[$X]`. Move the slider down: a smaller buy costs you less, but with these wallets ahead of you no amount is safe. |
| 1:35–2:15 | А: строка «Who can sell before you» с графом, затем «Check against live network state»: «Simulation», «Curve of the same pool», номер чекпоинта | These wallets are linked: they were early buyers, and they sent this coin directly to each other. Together they hold `[P]` percent. And this isn't an estimate. We simulate one transaction on live chain state, in one Cetus pool: you buy, they sell their real coins, then you sell. The simulation leaves `[$S]`, and our curve for the same pool says `[$C]`. Here is the checkpoint number. |
| | Б, запасной: то же для крупнейшего известного держателя | This is the largest holder we can see, with `[P]` percent. If they sell before you, you keep `[$Y]`. (дальше как в А, со слов «This isn't an estimate») |
| 2:15–2:55 | «Fix this trade», панель «Order»: «Don’t buy», «Buy anyway, with limits», размеры, «Price can move» и «Fee at most» с кнопками − и +, затем эксплорер: отменённый и успешный digest | Fix this trade opens the order, and here it says: don't buy. If you still want in, you see a smaller size, or several smaller buys, each with the money at risk, and you set your limits. The shield is our Move package, thinice guard. It checks the minimum output, the pool fee and the deadline on chain. This swap broke its limit, so the whole transaction was cancelled, and only gas was spent. This one met every limit and went through. Guard can't promise the token won't fall later. It does make sure you never get less than you agreed to. |
| 2:55–3:30 | Кошелёк: «Your wallet shows», «You'd get right now», «Out of reach»; затем разбор одной сделки и карточка для X | Now a real wallet. It shows `[$14,276]`. Sold coin by coin through today's liquidity, it gives `[$10,697]`. The rest is out of reach. THINICE also explains past trades: this buy was too large for its pool, and the mistake cost `[$11]`. Share the card, and friends see the same check. |
| 3:30–4:00 | Права `$LOFI`, страница `/agents` с живым ответом, затем главная с адресом сайта и ссылкой на репозиторий | To be fair to LOFI, its rights check is clean: `[no mint, no freeze]`. The risk here is the exit, not the contract. When FrostFi publishes its package, the same guard is ready to connect. Trading agents can call the same check over an API or MCP. THINICE: see what your trade is really worth before you make it. |

Чего не говорим (SPEC §2): «immediate exit», «guaranteed», «works with FrostFi», «top 10 holders», «snipers» и
«scam» о конкретных кошельках и токенах.
