import { expect, test } from "@playwright/test";
import { cleanWallet, detailedTrade, LOFI, mockApi, tokenUrl, TRADE_DIGEST, WALLET } from "./mocks";

test("AC-10: at 375 px without a wallet everything works except sending the swap", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockApi(page);
  for (const url of ["/", "/check", tokenUrl(), `/w/${WALLET}`, "/agents"]) {
    await page.goto(url);
    await expect(page.getByRole("main")).toBeVisible();
    // The footer belongs to the landing page, check screens do not have it.
    await expect(page.getByText("Not an official Lofi product. Not financial advice.")).toHaveCount(url === "/" ? 1 : 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), url).toBeLessThanOrEqual(375);
  }
  await page.goto(tokenUrl(20_000));
  await expect(page.getByRole("slider")).toBeVisible();
  // Fact row bodies are closed and were not measured above. Only one is open at a time, so measure each of the four.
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
  test(`AC-10: at ${width} px the open 'Order' panel is no wider than the screen, for both the plan and 'don’t buy it'`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const order = page.getByRole("complementary", { name: "Order" });
    const fits = async (state: string) =>
      expect(await page.evaluate(() => document.fonts.ready.then(() => document.documentElement.scrollWidth)), state).toBeLessThanOrEqual(width);
    // The split has the longest rows: "5 x $4,000" next to the struck-out amount.
    const split = async (state: string) => {
      await order.getByRole("button", { name: "Five buys of $4,000" }).click();
      await expect(order).toContainText(/Pay\s*\$20,000\s*5 x \$4,000\s*At risk\s*\$[\d,]+/);
      await fits(state);
    };

    await mockApi(page);
    await page.goto(tokenUrl(20_000));
    await page.getByRole("button", { name: "Fix this trade" }).click();
    await expect(order).toContainText(/Pay\s*\$20,000\s*\$928\s*At risk\s*\$[\d,]+/);
    await fits("plan: safe amount");
    await split("plan: five parts");

    await mockApi(page, { mint: "danger" });
    await page.goto(tokenUrl(20_000));
    await page.getByRole("button", { name: "Fix this trade" }).click();
    await expect(order).toContainText(/Comes back\s*\$[\d,]+\s*don’t buy it/);
    await fits("don’t buy it");
    await order.getByRole("button", { name: "Buy anyway, with limits" }).click();
    await split("plan after 'Buy anyway'");
  });
}

test("AC-10: /agents sends POST /api/v1/check only on the button and only once", async ({ page }) => {
  const requests = await mockApi(page);
  const checks = () => requests.filter((r) => new URL(r.url()).pathname === "/api/v1/check").map((r) => r.method());
  await page.goto("/agents");
  // The site address appears in the example only after hydration, so the mount effects have already run.
  await expect(page.getByText(/^POST http\S+\/api\/v1\/check/).first()).toBeVisible();
  expect(checks()).toEqual([]);
  await page.getByRole("button", { name: "Check token" }).click();
  // No mocked response: it is enough that the screen shows the request came back.
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Error: no mock");
  expect(checks()).toEqual(["POST"]);
});

test("AC-10: at 375 px the trade breakdown is one column, not one letter per line", async ({ page }) => {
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

test("AC-10: at 375 px a trade with candles fits the screen: the chart with the ring and the 'As it went' table", async ({ page }) => {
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

  // The 'As it went' table header is hidden on phones, so find the table by its rows.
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

test("AC-10: at 375 px the 'How it trades' tab is no wider than the screen, while the report loads and for a wallet with no mistakes", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockApi(page, { wallet: cleanWallet });
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route(/\/api\/wallet/, async (route) => { await held; await route.fallback(); });
  const width = () => page.evaluate(() => document.fonts.ready.then(() => document.documentElement.scrollWidth));
  const mistakes = page.getByRole("region", { name: "Mistakes" });
  const names = mistakes.getByRole("definition");
  const four = ["Too big", "FOMO", "Tilt", "Overpaid pool"].map((name) => new RegExp(`^${name}\\. [A-Z].*\\.$`));

  await page.goto(`/w/${WALLET}?tab=trades`);
  await expect(mistakes.getByRole("heading", { level: 1 })).toContainText("reading the trades");
  await expect(mistakes.getByRole("status")).toContainText("We look for four mistakes: a buy too large for its pool,");
  await expect(names).toHaveCount(0);
  expect(await width(), "report loading").toBeLessThanOrEqual(375);

  answer();
  await expect(mistakes.getByRole("heading", { level: 1 })).toContainText("no mistakes found");
  await expect(names).toHaveText(four);
  await expect(mistakes.getByRole("term")).toHaveText(["None found:"]);
  await expect(page.getByRole("region", { name: "All trades" })).toContainText("Bought LOFI");
  expect(await width(), "wallet with no mistakes").toBeLessThanOrEqual(375);
});

test("AC-10: at 375 px a post breakdown with a long quote and an amount from $10,000 is no wider than the screen", async ({ page }) => {
  const quote = "the team locked the liquidity pool for a whole year https://example.com/" + "lock".repeat(20);
  await page.setViewportSize({ width: 375, height: 812 });
  await mockApi(page, { resolve: { kind: "post", coinType: LOFI, amountUsd: 20_000, claims: [{ quote, type: "liquidity" }], truncated: false } });
  await page.goto("/post");
  await page.getByRole("textbox", { name: "Text of an X post" }).fill(`$LOFI ${quote}. Aping $20000`);
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("link", { name: "Check this trade" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Aping $20000" })).toContainText(/\$[\d,]+ back/);
  // Visible only: a copy that reserves the space holds the same text.
  await expect(page.getByRole("region", { name: "What comes back" })).toContainText("To break even", { useInnerText: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
