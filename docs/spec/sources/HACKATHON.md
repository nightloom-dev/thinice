# CLAY Hackathon III (Lofi × Sui): всё, что известно

Собрано 22 декабря 2026. Пометки: **[сайт]** – официальная страница, **[X]** – посты организаторов (читал через зеркала), **[вывод]** – моя интерпретация, а не слова организаторов.

## Коротко

| | |
|---|---|
| Что | Code Like A Yeti (CLAY), третий раунд, онлайн |
| Организатор | Lofi the Yeti / Lofi Foundation, мем-бренд и токен $LOFI на Sui |
| Старт | 16 ноября 2026 [X] |
| Дедлайн | **31 декабря 2026** [X]. Час и часовой пояс не указаны |
| Призы | $1,500 / $700 / $250 за 1, 2 и 3 место, всего $2,450 [X] |
| Треки | Мини-игра с Lofi, AI-продукт, Free entry (что угодно) [X] |
| Участие | Соло или команда, опыт не важен, вайбкодинг прямо приветствуется [сайт] |
| Подача | Форма на https://hackathon.lofitheyeti.com/, раздел Submit |
| Контакты | gm@lofitheyeti.com, https://t.me/lofitheyeti, @lofitheyeti и @eyezenhour в X |

На самом сайте нет ни дат, ни призов, ни треков: поле дедлайна в коде страницы пустое. Всё это только в анонсе от 16 ноября и посте от 6 декабря.

## Треки

Дословно из анонса:

- 🎮 Build a mini-game featuring Lofi
- 🤖 Ship an AI product
- 💡 Free entry: build whatever you want!

Призовых мест в анонсе три, отдельных призов по трекам не названо. Похоже, все треки соревнуются за одни и те же места [вывод].

## Что сдавать

| Поле | Обязательно | Ограничения |
|---|---|---|
| Имя команды или лида | да | |
| Email | да | сюда придёт подтверждение |
| Контакт | да | Telegram, Discord или X |
| Название проекта | да | |
| Описание | да | **50–1000 символов** |
| Логотип | да | JPG или PNG, до **5 MB**, желательно 1:1 |
| GitHub | да | публичный репозиторий |
| Демо-видео | да | **3–5 минут максимум**, лучше YouTube |
| Сайт | нет | «highly recommended» |
| Документация | нет | GitBook, README и т. п. |
| Package ID | нет | если есть деплой в сети |

Форма из 4 шагов: команда, проект, ссылки, проверка и отправка. В конце капча Cloudflare Turnstile. Лимиты взяты из кода формы, на странице они видны не все.

Поле «How did you hear about us?» в коде скрыто от людей: это ловушка для ботов. Если форму заполняет скрипт или агент, его надо оставить пустым.

## Технические требования

- Идея хакатона: строить на Sui, учить Move, пробовать DeFi. Названы Sui Network, Walrus, DeepBook «и другие платформы Sui Stack» [сайт].
- Деплой в сети формально **не обязателен**: Package ID опционален. Требования к mainnet тоже нет, многие участники сдают testnet или devnet.
- Без Sui проект формально примут, но хакатон про Sui, так что on-chain часть лучше иметь [вывод].

## Чего организаторы не опубликовали

- Критерии оценки и состав жюри. Сказано только «The Lofi team reviews every submission».
- Когда объявят победителей.
- В чём платят (USDC, SUI или $LOFI) и нужен ли KYC.
- Точное время дедлайна.
- Можно ли сдавать проект, начатый до 16 ноября.
- Победители прошлых раундов: публичного списка не нашёл. X без логина не открывается, поиск на зеркале закрыт капчей.

По нескольким заявкам есть косвенный ответ: автор [lofi-meme-studio](https://github.com/archerxyzv1/lofi-meme-studio) пишет, что вторую заявку подал с письменного разрешения команды Lofi (email, 27 ноября). Значит, перед второй заявкой надо спросить.

## Бренд Lofi

[Terms of Service](https://lofitheyeti.com/terms-of-service.html) запрещают использовать имя, логотип и графику Lofi без разрешения. При этом игровой трек требует персонажа Lofi, а отдельного разрешения для участников я не нашёл. Многие участники рисуют своего йети с нуля и пишут «not an official Lofi product». Самое безопасное: своя графика или вопрос в Telegram.

## Что нравится организаторам

Прямые подсказки из постов [X]:

- 6 декабря: «A bad trade detector might be exactly what CT needs right now... Who's building it?» CT – crypto twitter. Единственная конкретная идея от организаторов.
- 4 декабря: «Imagine an entire arcade built by the $SUI community».
- 10 декабря: «Get creative, bring your favorite characters to life».
- 19 ноября, @eyezenhour, основатель Lofi, о крипте вообще: блокчейн уходит на задний план, «As a dev or builder, just maximize for UX now».

Контекст бренда:

- Благотворительность – ядро Lofi: чистая вода и очистка океана. Фонд заявляет $230K+ сборов, 12 колодцев, 2.5M убранных бутылок.
- Свой DEX на финальных аудитах, цель – Q4 2026 (пост от 16 ноября).
- Есть NFT-коллекция Mystic Yetis и программа амбассадоров.
- Партнёр хакатона – [Alpha City](https://alphacity.tech/) ($CITY): AI-инструменты для трейдинга на Sui, алерты по китам и волатильности.
- $LOFI: `0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI`

## Конкуренты в раунде III

Нашёл 25 публичных репозиториев. Это нижняя граница: только те, кого видно в поиске. Уже 18 ноября организаторы говорили о почти 10 заявках.

**Игры: 19.** Раннеры, аркады, гонки, 3D-экшены, целые аркадные сборники.

- С серверной проверкой результатов: [yeti-jump](https://github.com/StarsandStonesSui/yeti-jump) (mainnet), [yeti-arena](https://github.com/BernardOnuh/yeti-arena)
- 3D, мультиплеер, арена: [flurry-town](https://github.com/Ipramking/flurry-town), [lofi-snow-rally](https://github.com/Prie2st/lofi-snow-rally), [lofi-flurry-rush](https://github.com/roamfilm/lofi-flurry-rush), [whiteout](https://github.com/ezedike-evan/whiteout), [thawandbuild](https://github.com/Savage27z/thawandbuild), [loop-lofi](https://github.com/klepi21/loop-lofi), [flurry-frenzy](https://github.com/triattqp/flurry-frenzy-clay-hackathon)
- Раннеры и платформеры: [lofi-yeti-slide](https://github.com/Richway17/lofi-yeti-slide), [lofi-dash](https://github.com/onchaindc/lofi-dash), [lofi-snow-run](https://github.com/aryayusril/lofi-snow-run), [lofi-snow-rush](https://github.com/Maman19358/lofi-snow-rush), [lofi-flurry-dash](https://github.com/dzulqarnainfaisal/lofi-flurry-dash), [Lofi-Flurry-Dash](https://github.com/Tozcode/Lofi-Flurry-Dash)
- Сборники и прочее: [mysticgames](https://github.com/mysticgames-lofi/mysticgames-lofi-mysticgames), [lofi-games](https://github.com/archerxyzv1/lofi-games) (раунд определил по косвенным признакам), [coldcall](https://github.com/klepi21/coldcall) (шахматы, нарды), [yeti-hustle](https://github.com/Doncurrent1/yeti-hustle) (симулятор с уроками про скам)

**AI: 2**

- [lofridef](https://github.com/webski101/Lofridef): AI-гид для новичков, помогает купить $LOFI или пожертвовать на воду
- [Alloca](https://github.com/Daveboss123/Alloca): бронирование товаров агентами с ограниченными правами, есть MCP (трек сами не называют)

**Прочее: 4**

- [Floe](https://github.com/Dominion116/Floe): отправка денег ссылкой, вход через Google, без газа
- [yetisplit](https://github.com/Prie2st/yetisplit): общие расходы и призы, чеки на Walrus + Seal
- [lofi-meme-studio](https://github.com/archerxyzv1/lofi-meme-studio): редактор мемов с минтом
- [lofi-pfp-generator](https://github.com/phoenixseiya17/lofi-pfp-generator): генератор аватарок

Детектора плохих сделок среди найденных нет.

## Прошлые раунды

| Раунд | Когда | Призы | Найденные проекты |
|---|---|---|---|
| I | январь–февраль 2026 | не нашёл | Yeti Crossing (раннер, каждый ход – транзакция) |
| II | 19 мая – 30 июня 2026 | $1,500 / $750 / $250 | [sentinel-clay](https://github.com/Manuel-dev01/sentinel-clay) (AI-агент предлагает сделки, Move-политика разрешает), [cairn](https://github.com/Enoch208/cairn) (проверяемая память агентов), [yeti-wells](https://github.com/OoJae/yeti-wells) (пожертвования с эскроу и TEE), [frostvault](https://github.com/G-ojies/frostvault) (займы под BTC), [stakemate](https://github.com/kizitochidubem/stakemate) (ставки на AI-шахматы), [petlofi](https://github.com/hien-p/petlofi-clay-hackathon) (питомец + SuiNS) |

## Выводы для выбора идеи [вывод]

1. Игры переполнены: 19 из 25. Ещё один раннер с таблицей рекордов потеряется.
2. AI-трек почти пустой, и подсказка про bad trade detector ложится как раз в него.
3. Планка по входу высокая: у сильных работ живой сайт, вход через Google (zkLogin), оплаченный газ, демо без кошелька.
4. Жюри – команда мем-бренда, а не инженеры протокола. Понятный за 30 секунд продукт с характером Lofi, скорее всего, сработает лучше сложной архитектуры.
5. До дедлайна 9 дней, часть уйдёт на видео и деплой. Пояс не указан, поэтому сдавать лучше до 30 декабря включительно.

## Sui Stack: что под рукой

| Компонент | Зачем |
|---|---|
| zkLogin + Enoki | вход через Google, оплата газа за пользователя |
| Walrus | хранение файлов и картинок |
| Seal | шифрование с правами доступа on-chain |
| DeepBook (Spot, Margin, Predict) | стакан ордеров, маржа, рынки предсказаний |
| Nautilus | проверяемые вычисления в TEE |
| On-chain randomness, Clock | случайность и время в контрактах |
| SuiNS, Messaging SDK, MVR | имена, сообщения, реестр пакетов |

- Обзор: https://docs.sui.io/sui-stack
- Документация для AI-агентов: https://docs.sui.io/skills и https://docs.sui.io/llms.txt
- TypeScript SDK: https://sdk.mystenlabs.com/sui (`npm i @mysten/sui`, примеры уже на `SuiGrpcClient`)
- CLI: `suiup install sui@testnet`, тестовые монеты: https://faucet.sui.io
- Публичные ноды Mysten ограничены примерно 100 запросами за 30 секунд

## Чеклист подачи

- [ ] Публичный репозиторий с README
- [ ] Живой сайт, который открывается без кошелька
- [ ] Move-пакет в testnet или mainnet, записан Package ID
- [ ] Видео 3–5 минут на YouTube
- [ ] Логотип 1:1, PNG или JPG, до 5 MB
- [ ] Описание 50–1000 символов
- [ ] Форма отправлена, письмо-подтверждение пришло

## Источники

- https://hackathon.lofitheyeti.com/ (и код страницы)
- https://nitter.gq/lofitheyeti – анонс от 16 ноября, посты за декабрь
- https://xitter.gq/eyezenhour – посты основателя
- https://coindar.org/en/event/lofi-to-hold-hackathon-on-december-31-157766 – дедлайн раунда III
- https://coindar.org/en/event/lofi-to-hold-hackathon-on-june-30th-147626 – раунд II
- https://lofitheyeti.com/, https://www.lofifoundation.com/, https://alphacity.tech/
- GitHub-поиск по «CLAY hackathon»
