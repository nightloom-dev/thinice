# Отложено из макета

Части макета от 23.12, для которых у нас нет данных или логики (ADR-0031). Всё остальное переносится сразу. Берём сверху
вниз; с 29.12 новых функций нет. Сделал — удали строку и допиши `DESIGN.md`. Смена контракта — через ADR и approve artem.

| № | Что в макете | Где | Чего не хватает | Как сделать | Чьё |
| --- | --- | --- | --- | --- | --- |
| L-1 | Карта с осями «когда купил» и «почём», мини-полоса держателей в строке Holders, кольцо «linked wallets bought here» на графике | Map, Holders, график | В `ClusterReport` нет времени и цены покупки по адресам | Поле `Cluster.members[]{address, tokens, boughtAt, paidUsd}`: первые покупки `clusters` уже читает. Дальше вид `HolderStrip` | contracts, clusters, web |
| L-2 | Продажа через guard: «Sell safely», «Sell with these limits», «Keep $X, sell the rest» | Order в режиме «Holding» | Своп строит только покупку за USDC | `side: 'sell'` в `SwapInput`, маршрут токен → USDC, `min_out` в USDC; Move менять не нужно | contracts, swap, api, web |
| L-3 | Исход «Big holders dump first» для всего кошелька | Wallet, In hand now | `/api/wallet` считает только «продаёшь первым» | На каждую позицию — кластеры и очередь; дорого, до 30 монет. Начать с трёх крупнейших | api, wallet |
| L-4 | «Over 34 days» и «it is the market»: выход крупного держателя по 5 % объёма в день | Wallet | В позиции нет доли выпуска и объёма за сутки | Добавить `supplyPct`, `volume24hUsd` в позицию; дни — деление | contracts, wallet, web |
| L-5 | «The pool is pulled»: владелец ликвидности забирает её | Исходы, график, After | Нет доли LP у одного владельца числом и кривой с частью ликвидности | `lp` отдаёт долю; `curve` считает пул с меньшей ликвидностью. CLMM: брать позиции по тикам | liquidity, curve, web |
| L-6 | Журнал «Since you bought»: когда какой кошелёк продал | After you buy | Нужна история группы, у нас — изменение за сутки | Дописывать снимки группы в Redis по расписанию или читать историю переводов адресов группы | clusters, api |
| L-7 | Наблюдение в фоне, уведомление на экран блокировки, Pro, «Alert me» | Watching, Alert | Нет сервера задач, входа, доставки и оплаты | Vercel Cron, подписки в Redis, Telegram или web push | api, web |
| L-8 | Настроения рынка: «Ordinary day», «Market is falling» с ходом цены по часам | Свой сценарий | Модели нет; выдумывать путь цены нельзя | Только явные числа: «SUI falls 10%» уже есть. Дальше — разброс часовых изменений самого пула | curve, web |
| L-9 | Полный журнал сделок за месяц, «22 trades», свечи у каждой ошибки; «They turned +$X into +$Y» — итог сделок с ошибками и без них | How it trades | `WalletReport` отдаёт только сделки с ошибками, прибыли по каждой сделке в нём нет | Число разобранных сделок и список `{digest, at, symbol, side, usd}`; свечи — запрос на пул, лимит GeckoTerminal | contracts, wallet, web |
| L-10 | Свечи прошлого дня, «Try other times», «Better sell time»; «Came back», «Result», «Your buy moved the price», «The pool took», выбор «As it went / With $X / Through <пул>» | Past trade | `TradeReport` без цен вокруг сделки, без суммы назад, сдвига цены и комиссии пула | Свечи пула за окно сделки; пересчёт входа и выхода по цене часа | contracts, wallet, api, web |
| L-11 | Объём по источникам: настоящие покупатели, один владелец, боты | Pool | Есть проверка объёма словами, суммы по источникам нет | Отдать суммы из разобранных сделок в `volume` | contracts, market, web |
| L-12 | Числа трекера: всего держателей, «Verified» | Факты, левая колонка | Такого источника нет без платного ключа (Q-6) | BlockVision (`thinice-8nj.15`) или готовый обход `holders:` | clusters |
| L-13 | «The price moved −6%» в полосе «Checked 14 minutes ago» | Устаревший экран | Нужен свежий запрос цены до повторной проверки | Лёгкий запрос цены главного пула раз в минуту на открытом экране | api, web |
| L-14 | Публикация по API: «post it for me», ответ прямо в X | X post, Card for X | Нет доступа к X API | Сейчас — готовый текст и `x.com/intent/post` | web |
