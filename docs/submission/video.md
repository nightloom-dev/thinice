# Сценарий видео (AC-24)

Черновик, правка по A-19. Цель — 4:00, допустимо 3–5 минут: речь около 2:30, остальное — действия в кадре. Голос английский, экран — живой сайт.
`[…]` — цифры и ссылки: вписываем в день съёмки с того же экрана, который в кадре (SPEC §15).

Перед съёмкой:

- демо-токен — `$LOFI` (MILESTONES M1). Замер 2026-12-22: 390 связанных кошельков держат 6.69%; если они продадут раньше, от входа
  1813.6 SUI (~$1000) остаётся 1.16 SUI, симуляция сходится с кривой до 0.002%. В день съёмки замерить заново;
- вариант Б сцены 3 — запасной: только если группа к съёмке всё продаст;
- два digest из `thinice-cv3.8`: отменённый и успешный своп, открыты в эксплорере;
- кошелёк из MILESTONES M4 — без имени владельца;
- чужой пост в кадре — без имени автора и аватара, либо свой текст;
- кэш прогрет: каждый экран открыт один раз за минуту до записи.

| Время | В кадре | Голос |
| --- | --- | --- |
| 0:00–0:25 | Пост с призывом купить `$LOFI`, копируем текст | You see a post: buy this coin, five thousand dollars, right now. The chart looks great. But the chart doesn't tell you what your own five thousand will be worth once you're in. THINICE does. |
| 0:25–0:50 | Главная, вставляем текст поста, открывается экран токена. Кошелёк не подключён | Paste the post, a ticker, a coin address or a wallet. No wallet connection. AI only reads the text and finds the token. Every number you'll see is computed by code from live Sui data. |
| 0:50–1:35 | Вердикт, три цифры, ползунок от $5,000 вниз, лёд трескается и крепнет | Here is the verdict and the main reason, in dollars. The ice holds up to `[$N]`. At five thousand, your own buy moves the price. If price returns to where it was before you bought, you keep `[$X]` of five thousand. Move the slider down, and at `[$N]` the ice is solid again. |
| 1:35–2:15 | А: граф связанных кошельков, «You keep if linked wallets exit first», кнопка проверки на состоянии сети, номер чекпоинта | These wallets are linked: they were early buyers, and they sent this coin directly to each other. Together they hold `[P]` percent. If they sell before you, you keep `[$Y]`. This isn't an estimate. We simulate one transaction on live chain state: you buy, they sell their real coins, then you sell. Here is the checkpoint number. |
| | Б, запасной: то же для крупнейшего известного держателя | This is the largest holder we can see, with `[P]` percent. If they sell before you, you keep `[$Y]`. (дальше как в А, со слов «This isn't an estimate») |
| 2:15–2:55 | «Fix this trade», безопасный размер, затем эксплорер: отменённый и успешный digest | One click suggests a safer size and builds a protected swap. Our Move package, thinice guard, checks the minimum output, the pool fee and the deadline on chain. This swap broke its limit, so the whole transaction was cancelled, and only gas was spent. This one met every limit and went through. Guard can't promise the token won't fall later. It does make sure you never get less than you agreed to. |
| 2:55–3:30 | Кошелёк: «On paper» и «In hand», диагнозы, карточка для X | Now a real wallet. On paper it shows `[$14,810]`. Selling everything through today's liquidity gives `[$11,058]`. THINICE also explains past trades: `[diagnosis 1]`, `[diagnosis 2]`, each with its cost in dollars. Share the card, and friends see the same check. |
| 3:30–4:00 | Права `$LOFI`, затем главная с адресом сайта и ссылкой на репозиторий | To be fair to LOFI, its rights check is clean: `[no mint, no freeze]`. The risk here is the exit, not the contract. When FrostFi publishes its package, the same guard is ready to connect. Trading agents can call the same check over an API. THINICE: see what your trade is really worth before you make it. |

Чего не говорим (SPEC §2): «immediate exit», «guaranteed», «works with FrostFi», «top 10 holders», «snipers» и
«scam» о конкретных кошельках и токенах.
