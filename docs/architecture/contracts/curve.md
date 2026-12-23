# Контракт: curve

Поставщик `curve`. Потребители: `web` (в браузере), `api`, `tools`. SPEC §1.1, §6.1, §6.2, §7.1.

## Данные

~~~ts
interface Curves {
  coinType: string;
  buy: { usd: number; tokens: number }[];     // B, 12 точек, $50 … $20,000
  sell: { tokens: number; usd: number }[];    // S, 12 точек, до B(20000) + X_max
  feePct: number;
  stamp: Stamp;
}
function buildCurves(q: Quoter, coin: { type: string; decimals: number },
                     xMaxTokens: number): Promise<Curves | null>;   // null — рынка нет
~~~

## Чистые функции

Без сети: выполняются и в браузере. `a` — сумма входа, `x` — сколько продают раньше.

~~~ts
buy(c, usd): number | null;          // B
sell(c, tokens): number | null;      // S
bestUsd(c, a): number;               // лучший случай
returnedUsd(c, a): number | null;    // главная цифра: S(Q)
breakevenPct(c, a): number | null;
iceHoldsUsd(c): number | null;       // null — «Ice doesn't hold»
queueUsd(c, a, x): number | null;    // очередь, главная цифра
queueBestUsd(c, a, x): number | null;// null и при x < Q
depthUsd(c, dropPct: 2 | 10): number | null;  // SPEC §5.5, A-30; 0 — меньше $50, null — глубже сетки (ADR-0012)
splitPlan(c, a): { steps: number; stepUsd: number; savingUsd: number } | null;  // SPEC §7.1
// График «что если», ADR-0027. Процент от цены до сделки, положительный.
priceDropPct(c, tokens): number | null;   // на сколько упала цена, когда продали tokens; 0 токенов — 0
priceRisePct(c, usd): number | null;      // на сколько выросла цена после покупки на usd
priceBands(c, stepPct): { fromPct: number; toPct: number; usd: number }[];  // сколько $ примет пул, пока цена падает с fromPct до toPct
~~~

`priceDropPct` — та же цена, что у `depthUsd`: наклон хорды `S` в её середине, между серединами — линейно, до первой
середины — цена первой точки. На последней точке сетки цена `p² / p_left`: `p` — наклон последней хорды, `p_left` — цена на
её левом краю; так внутри диапазона ликвидности средняя цена равна `√(p0·p1)` (SPEC §11.2). От последней середины до
последней точки — тоже линейно. Плоский хвост `S` (A-43: больше монет, а денег столько же) — цена 0, падение 100%.
`null` — только за последней точкой. `priceRisePct` считается так же по `B`: цена — доллары на монету, край — та же
формула. Плоский хвост `B` (за больше долларов монет столько же) цены не имеет: после последней середины с ценой —
`null`. `NaN` и `Infinity` не бывает. `depthUsd` считается через `priceDropPct`, а не вторым обходом сетки; `priceBands`
кончается на последней точке.

Формулы — SPEC §6.2 и §7.1, здесь не повторяем. За пределами сетки не экстраполируем: функция
возвращает `null`, экран показывает «нужна точная котировка».
