# Сценарий видео (AC-24)

Текст человека от 26.12, черновик 6 (Артём собрал ролик по нему, 26.12 16:59Z). Одна история: пост, монета HIPPO, одна
сумма. Голос английский, дословно; субтитров нет. Экран — живой сайт. Числа ниже сняты 26.12 15:24Z с версии `5aa36be`,
перед финальным рендером Артём снимает их заново (SPEC §15). Правки к голосу — предложением Артёму.

Длина — 3–5 минут (AC-24). Черновик 6 идёт ровно 3:00, это нижняя граница: готовый файл не короче 3:00.

- HIPPO: `0x8993129d72e733985f7f1a00396cbd055bad6f817fee36576ce483c8bbb8b87b::sudeng::SUDENG`
- Сделка из сцены 5: `/w/tx/Gob6GBobsjoonmPJj5ATFXZ7in9xmwqRJ3R4qTRpWKey`; адрес кошелька — за кадром
- Отменённый своп: https://suiscan.xyz/mainnet/tx/7YqZGLL7gP8CJqgnhj8GqyF4ErGLCwowc55twcC9HdgZ
- Успешный своп: https://suiscan.xyz/mainnet/tx/3nQaDZBjAZ9ZaKf5cVjEtohPdUb6pgMYenau8b9aV5Lz

| Время | В кадре | Голос |
| --- | --- | --- |
| 1. 0:00–0:08, вопрос | «@lofitheyeti asked, 6 December», «we did», логотип. Источник — `docs/spec/sources/HACKATHON.md` | On December sixth, Lofi asked for a bad trade detector. Who's building it? We did. This is Thin Ice. |
| 2. 0:08–0:18, пост | «$HIPPO has no insider wallets. No one can mint more. You can always sell later. 20x easy, aping $5k», подпись «Our own example of a post» | Bad trades often start like this. A post. A big number. And a feeling that you're late. So let's check it, before we buy. |
| 3. 0:18–0:52, проверка, главная сцена | `/post`: три «supported», одно «not checkable»; $5,000 → $3,543 (−$1,457). Условие «if the price returns to where it was before you bought» — в кадре | No wallet. No sign-up. Print is what they tell you. Pen is what the chain says. No insider wallets? True. No one can mint more? True. You can sell later? True. Twenty x? Nobody can check that. So the post is honest. Now follow it with five thousand dollars. If the price just slides back to where it was, three thousand five hundred comes back. |
| 4. 0:52–1:18, почему | `/t/<HIPPO>?amount=5000`: $217K у трекеров; продажа около $2.7K роняет цену на 20%; −$1,457; чтобы выйти в ноль, +41%. График — рисунок с подписью «Drawing. Only your own buy and sale move the price here» | How? Nobody stole anything. Trackers show over two hundred thousand in this pool. Look closer. The pool is thin, so your own buy pushes the price up. When it slides back, more than fourteen hundred dollars are gone. Just to break even, the price has to rise forty-one percent. The coin passes. The trade doesn't. |
| 5. 1:18–1:36, настоящая сделка | Сделка из списка выше: 20 October 14:40 UTC, $3,027, цена ушла на 10.6%, потеряно $149 | This already happened. On October twentieth, a real wallet bought three thousand dollars of the same coin. Its own buy moved the price more than ten percent. A hundred and forty-nine dollars, lost to size alone. |
| 6. 1:36–1:55, размер | `/t/<HIPPO>?amount=` 5000, 4000, 1000, 298: $3,543, $3,020 (Danger), $920 (Thin ice), $289 (Safe); лёд держит до $307; $9 против $1,457 | Now watch the size. Same coin. Same minute. Four thousand? Danger. One thousand? Better, but still thin ice. Three hundred? Safe. Nine dollars at risk, instead of fourteen hundred. |
| 7. 1:55–2:08, покупка с пределами | Панель «Order» на `?amount=298`: Pay $298, At risk $9, Price can move 1%, Fee at most 1%, 60 секунд. Самой покупки на $298 нет | So buy that much. And set your limits. If the price slips more than one percent, if the pool fee is too high, or if a minute passes, the whole trade is cancelled. |
| 8. 2:08–2:15, контракт | `guard::open`, `cetus::swap`, `guard::close`, «one transaction» | And it's not our site that stops it. It's a contract, inside the same transaction. |
| 9. 2:15–2:36, щит | Отменённый своп: Aborted в `guard::close`, код 3, просили минимум 303.7 LOFI, а $1 стоил 202.5; газ 0.000101822 SUI. Успешный, через 12 секунд: минимум 200.4, пришло 202.5 LOFI. Пакет `0x561c…4157`, ключ обновления удалён | This is our own one dollar test, with a limit the pool couldn't meet. The network cancelled all of it. We only paid for gas. Then we set a fair limit. Same dollar, and it went through. The contract is on mainnet, and nobody can change it. Not even us. |
| 10. 2:36–2:52, LOFI | `/t/<LOFI>?amount=5000`: «Contract» — «nothing dangerous», Minting OK, Freezing OK; $5,000 → $46. Условие внизу кадра: «If the price returns to where it was and the linked wallets sell their 6.66% first» | We checked Lofi too. No favors. The contract is clean. Fixed supply, and nobody can freeze your coins. But the way out is thin. Five thousand goes in, forty-six comes back. |
| 11. 2:52–3:00, финал | Поле ввода, логотип, адрес thinice-nine.vercel.app, «Print is what they tell you, pen is what is true» | Next time a post tells you to buy, paste it here first. |

## Сверка 29.12 (A-19)

Голос привязан к числам: «three thousand five hundred», «more than fourteen hundred», «forty-one percent», «over two hundred
thousand», «Four thousand? Danger», «One thousand? … thin ice», «Three hundred? Safe», «Nine dollars», «forty-six». Сдвинулось —
пишем Артёму, эти строки он перезаписывает. Сцены 5 и 9 — прошлые сделки, их числа не меняются.

Чего не говорим (SPEC §2, §5.3): «immediate exit», «guaranteed», «works with FrostFi», «top 10 holders», «snipers» и
«scam» о конкретных кошельках и токенах; «insider» — только как цитата из поста.
