# Сценарий видео (AC-24)

Черновик лида под новые экраны (`docs/design/DESIGN.md`, 25.12). Снимает и озвучивает Артём, правки присылает предложением;
сверка подписей и чисел (A-19) — 29.12. Цель — 4:00, допустимо 3–5 минут: речь около 3:00, действия идут под неё. Голос
английский, экран — живой сайт. `[…]` — цифры и ссылки: вписываем в день съёмки с того же экрана, который в кадре (SPEC §15).

Перед съёмкой:

- демо-токен — `$LOFI` (MILESTONES M1). Замер 2026-12-25: 390 связанных кошельков держат 6.66%; из $2,000 остаётся $20, из
  $5,000 — $47, если они продадут раньше. В день съёмки замерить заново;
- сумма на экране и сумма симуляции разные: экран считает выход через все пулы, симуляция — через один пул Cetus (замер
  2026-12-23 на $1,000: $10 и $5.11). Сравниваем только строки «Our formula, same pool» и «The network»;
- «Buy anyway, with limits» есть, только если лёд держит хотя бы малый вход: нет ссылки — размеров и пределов в кадре не будет;
- текст поста — свой, с суммой «5k», обещанием без допечатки и обещанием роста: тогда на экране есть «supported» и «not
  checkable». Без имени автора и аватара;
- два digest, открыты в эксплорере: отменённый https://suiscan.xyz/mainnet/tx/7YqZGLL7gP8CJqgnhj8GqyF4ErGLCwowc55twcC9HdgZ
  и успешный https://suiscan.xyz/mainnet/tx/3nQaDZBjAZ9ZaKf5cVjEtohPdUb6pgMYenau8b9aV5Lz;
- кошелёк из MILESTONES M4 — без имени владельца. Сделка от 25.11 ($11, «Too big») после 25.12 выходит из списка за 30 дней:
  её открываем по адресу `/w/tx/<digest>` (digest — в MILESTONES M7);
- кэш прогрет: каждый экран открыт один раз за минуту до записи. Ручка пишет ответ один раз, поэтому для дубля страницу
  перезагружаем;
- окно не уже 1100 px, масштаб браузера 100 %, настройка системы «меньше движения» выключена: иначе ручка не рисует.

| Время | В кадре | Голос |
| --- | --- | --- |
| 0:00–0:20 | Пост с призывом купить `$LOFI`, копируем текст. Затем первый экран сайта: «Buy now, bye `[$1,981]`», линия падает | You see a post: buy this coin, five thousand dollars, right now. The chart looks great. But the chart doesn't tell you what your own five thousand will be worth once you're in. THINICE does. |
| 0:20–0:55 | «Check a trade» → `/check`, вставляем текст поста. Экран «X post»: ручка по очереди отвечает на каждое обещание, потом сверху появляется «Follow it with $5,000 and `[$47]` comes back.» Кошелёк не подключён. Лучший кадр ролика — не обрезать | Paste the post, a ticker, a coin address, a wallet or a transaction. No wallet connection. AI only reads the text: it finds the coin and picks out the claims. "Mint is renounced" is supported by the chain. "Easy twenty x" is something nobody can check. Every number you'll see is computed by code from live Sui data. |
| 0:55–1:35 | «Check this trade» → «Buying LOFI for $5,000», зачёркнуто, «`[$47]` back», слово «Danger». График: свечи, затем линия ручкой. Справа нажимаем «You sell first», потом «Linked wallets sell `[6.66%]`». Чёрную метку на линейке ведём от $5,000 вниз | The verdict is Danger. In print are real candles. In pen is what happens to your money: you buy, the price returns to where it was, linked wallets sell, and you sell last. Of five thousand, `[$Y]` comes back. Even if you sell first, your own buy has moved the price, and you keep `[$X]`. Drag the mark down: a smaller buy costs you less, but with these wallets ahead of you no amount is safe. |
| 1:35–2:15 | «Show the 390 linked wallets» → карта: кружки обводит ручка. «Check the trade» → строка «Simulation» → «Check against live network state»: «Our formula, same pool», «The network», «Checkpoint» | These wallets are linked: many bought within the same minutes, and they sent this coin directly to each other. Together they hold `[P]` percent. And this isn't an estimate. We simulate one transaction on live chain state, in one Cetus pool: you buy, they sell their real coins, then you sell. The network leaves `[$S]`, and our formula for the same pool says `[$C]`. Here is the checkpoint number. |
| 2:15–2:55 | «Fix this trade» → панель «Order»: крест и «don’t buy it». «Buy anyway, with limits»: «Five buys of $1,000», «At risk», «Price can move» и «Fee at most» с кнопками − и +. Затем эксплорер: отменённый и успешный digest | Fix this trade opens the order, and here it says: don't buy it. If you still want in, you can split it into `[five]` smaller buys, see the money at risk, and set your limits. The shield is our Move package, thinice guard. It checks the minimum output, the pool fee and the deadline on chain. This swap broke its limit, so the whole transaction was cancelled, and only gas was spent. This one met every limit and went through. Guard can't promise the token won't fall later. It does make sure you never get less than you agreed to. |
| 2:55–3:30 | Кошелёк: «This wallet shows `[$15,501]`» зачёркнуто, «`[$11,403]` back», таблица «On paper» и «In hand». Затем сделка `/w/tx/<digest>`: «`[$11]` lost to its size», «Too big». На экране монеты «Share» → карточка, «Copy picture» | Now a real wallet. It shows `[$15,501]`. Sold coin by coin through today's liquidity, it gives `[$11,403]`. The rest only exists on the screen. THINICE also explains past trades: this buy was too big for its pool, and that cost `[$11]`. Share the card, and friends see the same check. |
| 3:30–4:00 | Строка «Contract»: «nothing dangerous». Страница «For agents», «Check token», живой ответ с пометками ручкой. Затем первый экран сайта с адресом и ссылкой на репозиторий | To be fair to LOFI, its rights check is clean: `[no mint, no freeze]`. The risk here is the exit, not the contract. When FrostFi publishes its package, the same guard is ready to connect. Trading agents can call the same check over an API or MCP. THINICE: see what your trade is really worth before you make it. |

Если группа к съёмке всё продаст, в сцене 1:35 показываем крупнейшего известного держателя: «This is the largest holder we can
see, with `[P]` percent. If they sell before you, you keep `[$Y]`.» Дальше — со слов «And this isn't an estimate».

Чего не говорим (SPEC §2): «immediate exit», «guaranteed», «works with FrostFi», «top 10 holders», «snipers» и
«scam» о конкретных кошельках и токенах.
