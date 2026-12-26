# Video script (AC-24)

Draft 6 of 26 December, the video was edited from it. One story: a post, the HIPPO coin, one amount. The voice is in
English, word for word; there are no subtitles. The screen is the live site. The numbers below were taken on 26 December
at 15:24Z, they are taken again before the final render (SPEC §15).

Length: 3–5 minutes (AC-24). Draft 6 is exactly 3:00, which is the lower bound: the finished file must not be shorter
than 3:00.

- HIPPO: `0x8993129d72e733985f7f1a00396cbd055bad6f817fee36576ce483c8bbb8b87b::sudeng::SUDENG`
- The trade from scene 5: `/w/tx/Gob6GBobsjoonmPJj5ATFXZ7in9xmwqRJ3R4qTRpWKey`; the wallet address is out of frame
- Cancelled swap: https://suiscan.xyz/mainnet/tx/7YqZGLL7gP8CJqgnhj8GqyF4ErGLCwowc55twcC9HdgZ
- Successful swap: https://suiscan.xyz/mainnet/tx/3nQaDZBjAZ9ZaKf5cVjEtohPdUb6pgMYenau8b9aV5Lz

| Time | In frame | Voice |
| --- | --- | --- |
| 1. 0:00–0:08, the question | "@lofitheyeti asked, 6 December", "we did", the logo. The source is the @lofitheyeti post of 6 December | On December sixth, Lofi asked for a bad trade detector. Who's building it? We did. This is Thin Ice. |
| 2. 0:08–0:18, the post | "$HIPPO has no insider wallets. No one can mint more. You can always sell later. 20x easy, aping $5k", caption "Our own example of a post" | Bad trades often start like this. A post. A big number. And a feeling that you're late. So let's check it, before we buy. |
| 3. 0:18–0:52, the check, the main scene | `/post`: three "supported", one "not checkable"; $5,000 → $3,543 (−$1,457). The condition "if the price returns to where it was before you bought" is in frame | No wallet. No sign-up. Print is what they tell you. Pen is what the chain says. No insider wallets? True. No one can mint more? True. You can sell later? True. Twenty x? Nobody can check that. So the post is honest. Now follow it with five thousand dollars. If the price just slides back to where it was, three thousand five hundred comes back. |
| 4. 0:52–1:18, why | `/t/<HIPPO>?amount=5000`: $217K on trackers; a sale of about $2.7K drops the price by 20%; −$1,457; +41% to break even. The chart is a drawing with the caption "Drawing. Only your own buy and sale move the price here" | How? Nobody stole anything. Trackers show over two hundred thousand in this pool. Look closer. The pool is thin, so your own buy pushes the price up. When it slides back, more than fourteen hundred dollars are gone. Just to break even, the price has to rise forty-one percent. The coin passes. The trade doesn't. |
| 5. 1:18–1:36, a real trade | The trade from the list above: 20 October 14:40 UTC, $3,027, the price moved by 10.6%, $149 lost | This already happened. On October twentieth, a real wallet bought three thousand dollars of the same coin. Its own buy moved the price more than ten percent. A hundred and forty-nine dollars, lost to size alone. |
| 6. 1:36–1:55, the size | `/t/<HIPPO>?amount=` 5000, 4000, 1000, 298: $3,543, $3,020 (Danger), $920 (Thin ice), $289 (Safe); the ice holds up to $307; $9 against $1,457 | Now watch the size. Same coin. Same minute. Four thousand? Danger. One thousand? Better, but still thin ice. Three hundred? Safe. Nine dollars at risk, instead of fourteen hundred. |
| 7. 1:55–2:08, a purchase with limits | The "Order" panel at `?amount=298`: Pay $298, At risk $9, Price can move 1%, Fee at most 1%, 60 seconds. There is no actual $298 purchase | So buy that much. And set your limits. If the price slips more than one percent, if the pool fee is too high, or if a minute passes, the whole trade is cancelled. |
| 8. 2:08–2:15, the contract | `guard::open`, `cetus::swap`, `guard::close`, "one transaction" | And it's not our site that stops it. It's a contract, inside the same transaction. |
| 9. 2:15–2:36, the shield | The cancelled swap: Aborted in `guard::close`, code 3, a minimum of 303.7 LOFI was asked while $1 was worth 202.5; gas 0.000101822 SUI. The successful one, 12 seconds later: a minimum of 200.4, 202.5 LOFI arrived. Package `0x561c…4157`, the upgrade key is destroyed | This is our own one dollar test, with a limit the pool couldn't meet. The network cancelled all of it. We only paid for gas. Then we set a fair limit. Same dollar, and it went through. The contract is on mainnet, and nobody can change it. Not even us. |
| 10. 2:36–2:52, LOFI | `/t/<LOFI>?amount=5000`: "Contract" is "nothing dangerous", Minting OK, Freezing OK; $5,000 → $46. The condition at the bottom of the frame: "If the price returns to where it was and the linked wallets sell their 6.66% first" | We checked Lofi too. No favors. The contract is clean. Fixed supply, and nobody can freeze your coins. But the way out is thin. Five thousand goes in, forty-six comes back. |
| 11. 2:52–3:00, the ending | The input field, the logo, the address thinice-nine.vercel.app, "Print is what they tell you, pen is what is true" | Next time a post tells you to buy, paste it here first. |

## Re-check on 29 December (A-19)

The voice is tied to numbers: "three thousand five hundred", "more than fourteen hundred", "forty-one percent", "over
two hundred thousand", "Four thousand? Danger", "One thousand? … thin ice", "Three hundred? Safe", "Nine dollars",
"forty-six". If they moved, these lines are recorded again. Scenes 5 and 9 are past trades, their numbers do not change.

What we do not say (SPEC §2, §5.3): "immediate exit", "guaranteed", "works with FrostFi", "top 10 holders", "snipers",
and "scam" about specific wallets and tokens; "insider" only as a quote from the post.
