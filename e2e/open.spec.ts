import { expect, test, type Page } from "@playwright/test";
import { COIN, detailedTrade, LOFI, mapUrl, mockApi, tokenUrl, TRADE_DIGEST, WALLET } from "./mocks";

const phrase = (page: Page) => page.getByRole("heading", { level: 1 });
const field = (page: Page) => page.getByRole("textbox", { name: "Token, wallet, trade or X post" });
/** Holds back the requests that match until the returned function is called. */
async function hold(page: Page, url: (url: URL) => boolean) {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(url, async (route) => { await held; await route.fallback(); });
  return () => release();
}
const holdPage = (page: Page, path: string) => hold(page, ({ pathname, searchParams }) => searchParams.has("_rsc") && pathname.startsWith(path));

test("a check opens before the server has sent its page, and asks for everything once", async ({ page }) => {
  const requests = await mockApi(page, { resolve: { kind: "token", coinType: COIN, amountUsd: 1_000 } });
  const release = await holdPage(page, "/t/");
  await page.goto("/check");
  await field(page).fill("$LOFI 1000");
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(phrase(page).last()).toContainText(/LOFI\s*for \$1,000\s*\$852 back/);
  expect(new URL(page.url()).pathname).toBe("/check");

  release();
  await page.waitForURL(`**${tokenUrl()}`);
  await expect(phrase(page)).toHaveCount(1);
  await expect(phrase(page)).toContainText("$852 back");
  const reports = requests.map((request) => new URL(request.url()).pathname).filter((path) => /token|curve|clusters/.test(path));
  expect(reports.sort()).toEqual(["/api/clusters", "/api/curve", "/api/token"]);

  await page.goBack();
  await expect(phrase(page)).toHaveText("How much comes back if you buy now?");
  await expect(phrase(page)).toHaveCount(1);
});

test("a wallet too; a page that the reader has scrolled stays where it was", async ({ page }) => {
  const requests = await mockApi(page, { resolve: { kind: "wallet", address: WALLET } });
  const release = await holdPage(page, "/w/");
  await page.goto("/check");
  await field(page).fill(WALLET);
  await field(page).press("Enter");
  const sheet = page.locator(".ti-early");
  await expect(sheet.getByRole("row").nth(1)).toBeVisible();
  const at = await sheet.evaluate((el) => { el.scrollTop = 90; return el.scrollTop; });
  expect(at).toBeGreaterThan(50);
  release();
  await page.waitForURL(`**/w/${WALLET}`);
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(at);
  expect(requests.filter((request) => new URL(request.url()).pathname === "/api/wallet")).toHaveLength(1);
});

test("a trade that was pasted, and the map of a coin: they do not wait for the server's page either", async ({ page }) => {
  await mockApi(page, { resolve: { kind: "trade", digest: TRADE_DIGEST }, trade: detailedTrade });
  const release = await holdPage(page, "/");
  await page.goto("/check");
  await field(page).fill(TRADE_DIGEST);
  await field(page).press("Enter");
  await expect(phrase(page).last()).toContainText(/Bought LOFI\s*for \$10,000/);
  expect(new URL(page.url()).pathname).toBe("/check");
  release();
  await page.waitForURL(`**/w/tx/${TRADE_DIGEST}`);
  await expect(phrase(page)).toHaveCount(1);

  await page.goto(tokenUrl(1_000, LOFI));
  await page.getByRole("link", { name: "Show the 3 linked wallets" }).waitFor();
  const releaseMap = await holdPage(page, "/t/");
  await page.getByRole("link", { name: "Show the 3 linked wallets" }).click();
  await expect(phrase(page).last()).toContainText(/3 linked wallets sell first,\s*\$852 back/);
  expect(new URL(page.url()).pathname).not.toContain("/map");
  releaseMap();
  await page.waitForURL(`**${mapUrl()}`);
  await expect(phrase(page)).toHaveCount(1);
});

test("a coin that was not found can be asked for again with another amount: the router alone would stay on 'not found'", async ({ page }) => {
  let amountUsd = 1_000;
  await mockApi(page);
  await page.route("**/api/resolve", (route) => route.fulfill({ json: { kind: "token", coinType: COIN, amountUsd } }));
  await page.route("**/api/token?*", (route) => (amountUsd === 500 ? route.fallback()
    : route.fulfill({ status: 404, json: { error: { code: "TOKEN_NOT_FOUND", message: "No such token" } } })));
  await page.goto("/check");
  await field(page).fill(COIN);
  await field(page).press("Enter");
  await page.waitForURL(`**${tokenUrl()}`);
  await expect(phrase(page).last()).toContainText("not found");
  await expect(phrase(page)).toHaveCount(1);

  amountUsd = 500;
  await field(page).fill(`${COIN} 500`);
  await field(page).press("Enter");
  await page.waitForURL(`**${tokenUrl(500)}`);
  await expect(phrase(page).last()).toContainText(/for \$500\s*\$\d+ back/);
  await expect(phrase(page)).toHaveCount(1);
  await page.goBack();
  await page.waitForURL(`**${tokenUrl()}`);
});

test("while the question is asked, the pen underlines it: no popup, and the button does not fade", async ({ page }) => {
  await mockApi(page, { resolve: { kind: "unclear" } });
  const release = await hold(page, ({ pathname }) => pathname === "/api/resolve");
  await page.goto("/check");
  const go = page.getByRole("button", { name: "Check", exact: true });
  await field(page).fill("hello there");
  await field(page).press("Enter");
  const line = page.locator(".ti-asked .ti-progress"), popup = page.locator(".hint");
  await expect(line).toBeVisible();
  await expect(go).toHaveCSS("background-color", "rgb(20, 20, 20)");
  await expect(popup).toHaveCount(0);
  // Under what is typed, not under the whole field.
  const [under, whole] = [(await line.boundingBox())!, (await field(page).boundingBox())!];
  expect(under.width).toBeLessThan(whole.width / 2);
  expect(under.y).toBeGreaterThan(whole.y);

  release();
  await expect(popup).toContainText("We could not tell what this is");
  await expect(line).toHaveAttribute("data-got", "all");
});
