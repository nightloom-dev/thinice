import { expect, test } from "@playwright/test";
import { cleanWallet, detailedTrade, LOFI, mockApi, tokenUrl, TRADE_DIGEST, WALLET } from "./mocks";

test("AC-10: на 375 px без кошелька доступно всё, кроме отправки свопа", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockApi(page);
  for (const url of ["/", "/check", tokenUrl(), `/w/${WALLET}`, "/agents"]) {
    await page.goto(url);
    await expect(page.getByRole("main")).toBeVisible();
    // Подвал — на лендинге, на экранах проверки его нет.
    await expect(page.getByText("Not an official Lofi product. Not financial advice.")).toHaveCount(url === "/" ? 1 : 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), url).toBeLessThanOrEqual(375);
  }
  await page.goto(tokenUrl(20_000));
  await expect(page.getByRole("slider")).toBeVisible();
  // Тела строк с фактами закрыты и в замер выше не попали. Открыта всегда одна: меряем каждую из четырёх.
  const facts = page.getByRole("region", { name: "What we checked" });
  const inside = {
    Holders: facts.getByRole("heading", { name: "3 linked wallets: what links them" }),
    Pool: facts.getByRole("region", { name: "Pool list" }),
    Contract: facts.getByRole("region", { name: "Token rights" }),
    Simulation: facts.getByRole("region", { name: "Live simulation" }),
  };
  await expect(facts.locator("button[aria-expanded]")).toHaveCount(4);
  for (const [row, body] of Object.entries(inside)) {
    await facts.getByRole("button", { name: new RegExp(`^${row}`) }).click();
    await expect(body).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), row).toBeLessThanOrEqual(375);
  }
  await expect(page.getByRole("button", { name: "Share" })).toBeEnabled();
  await page.getByRole("button", { name: "Fix this trade" }).click();
  await expect(page.getByText("if price recovers between steps")).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Connect wallet" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Sign|Buy)/ })).toHaveCount(0);
});

for (const width of [375, 1200]) {
  test(`AC-10: на ${width} px открытая панель «Order» не шире экрана — и план, и «don’t buy it»`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const order = page.getByRole("complementary", { name: "Order" });
    const fits = async (state: string) =>
      expect(await page.evaluate(() => document.fonts.ready.then(() => document.documentElement.scrollWidth)), state).toBeLessThanOrEqual(width);
    // Самые длинные строки — у разбиения: рядом с зачёркнутой суммой стоит «5 x $4,000».
    const split = async (state: string) => {
      await order.getByRole("button", { name: "Five buys of $4,000" }).click();
      await expect(order).toContainText(/Pay\s*\$20,000\s*5 x \$4,000\s*At risk\s*\$[\d,]+/);
      await fits(state);
    };

    await mockApi(page);
    await page.goto(tokenUrl(20_000));
    await page.getByRole("button", { name: "Fix this trade" }).click();
    await expect(order).toContainText(/Pay\s*\$20,000\s*\$928\s*At risk\s*\$[\d,]+/);
    await fits("план: безопасная сумма");
    await split("план: пять частей");

    await mockApi(page, { mint: "danger" });
    await page.goto(tokenUrl(20_000));
    await page.getByRole("button", { name: "Fix this trade" }).click();
    await expect(order).toContainText(/Comes back\s*\$[\d,]+\s*don’t buy it/);
    await fits("don’t buy it");
    // Здесь в ряду размеров на одну кнопку больше.
    await order.getByRole("button", { name: "Buy anyway, with limits" }).click();
    await split("план после «Buy anyway»");
  });
}

test("AC-10: /agents шлёт POST /api/v1/check только по кнопке и один раз", async ({ page }) => {
  const requests = await mockApi(page);
  const checks = () => requests.filter((r) => new URL(r.url()).pathname === "/api/v1/check").map((r) => r.method());
  await page.goto("/agents");
  // Адрес сайта в примере появляется только после гидрации: эффекты открытия уже выполнены.
  await expect(page.getByText(/^POST http\S+\/api\/v1\/check/).first()).toBeVisible();
  expect(checks()).toEqual([]);
  await page.getByRole("button", { name: "Check token" }).click();
  // Мока ответа нет: экрану достаточно показать, что запрос вернулся.
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Error: no mock");
  expect(checks()).toEqual(["POST"]);
});

test("AC-10: на 375 px разбор сделки идёт одной колонкой, а не по букве в столбик", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockApi(page);
  await page.goto(`/w/tx/${TRADE_DIGEST}`);
  const receipt = page.getByRole("region", { name: "Trade" });
  const amount = receipt.getByRole("heading", { level: 1 }).getByText("$10,000");
  await expect(amount).toBeVisible();
  expect((await amount.boundingBox())!.height).toBeLessThan(100);
  await expect(receipt.getByRole("region", { name: "Mistakes" })).toContainText("$335 lost");
  const rows = [receipt.getByRole("heading", { level: 1 }), receipt.getByRole("table"), receipt.getByRole("link", { name: "View transaction" }),
    receipt.getByRole("heading", { name: "what we see" })];
  const left = await Promise.all(rows.map(async (row) => Math.round((await row.boundingBox())!.x)));
  expect(new Set(left).size, String(left)).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("AC-10: на 375 px сделка со свечами — график с кольцом и таблица «As it went» не шире экрана", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockApi(page, { trade: detailedTrade });
  await page.goto(`/w/tx/${TRADE_DIGEST}`);
  const receipt = page.getByRole("region", { name: "Trade" });
  const chart = receipt.getByRole("img", { name: /^LOFI by the hour, .* bought, \$10,000, 2026-12-21 12:00 UTC$/ });
  await expect(chart).toBeVisible();
  const ring = chart.locator(".ti-stroke-ring");
  await expect(ring).toBeVisible();
  const { x, width } = (await ring.boundingBox())!;
  expect(x).toBeGreaterThanOrEqual(0);
  expect(x + width).toBeLessThanOrEqual(375);

  // Шапка таблицы с «As it went» на телефоне скрыта: таблицу узнаём по строкам.
  const table = receipt.getByRole("table");
  await expect(table).toBeVisible();
  const rows = [/It paid\s*\$10,000/, /Its buy moved the price\s*36\.1%/, /Pool fee\s*1%\s*another takes less/, /24 hours later.*\$9,429\s*\$571 less/];
  await expect(table.locator("tbody tr")).toHaveCount(rows.length);
  await expect(table.locator("tbody tr")).toContainText(rows);

  const line = [receipt.getByRole("heading", { level: 1 }), table, receipt.getByRole("heading", { name: "what we see" })];
  const left = await Promise.all(line.map(async (row) => Math.round((await row.boundingBox())!.x)));
  expect(new Set(left).size, String(left)).toBe(1);
  expect(await page.evaluate(() => document.fonts.ready.then(() => document.documentElement.scrollWidth))).toBeLessThanOrEqual(375);
});

test("AC-10: на 375 px вкладка «How it trades» не шире экрана — и пока отчёт в пути, и у кошелька без ошибок", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockApi(page, { wallet: cleanWallet });
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route(/\/api\/wallet/, async (route) => { await held; await route.fallback(); });
  const width = () => page.evaluate(() => document.fonts.ready.then(() => document.documentElement.scrollWidth));
  const mistakes = page.getByRole("region", { name: "Mistakes" });
  // У каждой ошибки своя строка: название и что это. Без переноса она шире экрана. Ответ у всех четырёх один — над ними.
  const names = mistakes.getByRole("definition");
  const four = ["Too big", "FOMO", "Tilt", "Overpaid pool"].map((name) => new RegExp(`^${name}\\. [A-Z].*\\.$`));

  await page.goto(`/w/${WALLET}?tab=trades`);
  await expect(mistakes.getByRole("heading", { level: 1 })).toContainText("reading the trades");
  await expect(names).toHaveText(four);
  expect(await width(), "отчёт в пути").toBeLessThanOrEqual(375);

  answer();
  await expect(mistakes.getByRole("heading", { level: 1 })).toContainText("no mistakes found");
  await expect(names).toHaveText(four);
  await expect(mistakes.getByRole("term")).toHaveText(["None found:"]);
  await expect(page.getByRole("region", { name: "All trades" })).toContainText("Bought LOFI");
  expect(await width(), "кошелёк без ошибок").toBeLessThanOrEqual(375);
});

test("AC-10: на 375 px разбор поста с длинной цитатой и суммой от $10,000 не шире экрана", async ({ page }) => {
  const quote = "the team locked the liquidity pool for a whole year https://example.com/" + "lock".repeat(20);
  await page.setViewportSize({ width: 375, height: 812 });
  await mockApi(page, { resolve: { kind: "post", coinType: LOFI, amountUsd: 20_000, claims: [{ quote, type: "liquidity" }], truncated: false } });
  await page.goto("/post");
  await page.getByRole("textbox", { name: "Text of an X post" }).fill(`$LOFI ${quote}. Aping $20000`);
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("link", { name: "Check this trade" })).toBeVisible();
  // Сумма назад — у фразы поста, под разбором — доля и безубыток.
  await expect(page.getByRole("listitem").filter({ hasText: "Aping $20000" })).toContainText(/\$[\d,]+ back/);
  // Только видимое: то же самое есть в копии, которая держит место.
  await expect(page.getByRole("region", { name: "What comes back" })).toContainText("To break even", { useInnerText: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
