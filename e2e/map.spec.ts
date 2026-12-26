// Карта кошельков /t/[coinType]/map: своего сценария в ACCEPTANCE.md нет, поведение — DESIGN.md «Map».
import { expect, test, type Page, type Request } from "@playwright/test";
import { LOFI, mapUrl, mockApi, tokenUrl } from "./mocks";

const REPORTS = ["/api/clusters", "/api/curve", "/api/token"];
// Кошелёк Slush из dapp-kit на любой странице сам спрашивает свой сервер: к карте этот запрос не относится.
const asked = (requests: Request[]) => requests.map((r) => new URL(r.url())).filter(({ host }) => host !== "api.slush.app");
const paths = (requests: Request[]) => asked(requests).map(({ pathname }) => pathname).sort();
const phrase = (page: Page) => page.getByRole("heading", { level: 1 });
const wallets = (page: Page) => page.getByRole("button", { name: /one of 3 wallets/ });
// Карта открывается с вычеркнутой крупнейшей группой — тот же ответ, что на экране токена.
const OPENED = /3 linked wallets sell first,\s*\$852 back/;

test("карта: три отчёта по одному разу, пока кошельков нет — «ищем», потом сумма", async ({ page }) => {
  const requests = await mockApi(page);
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route(/\/api\/clusters/, async (route) => { await held; await route.fallback(); });
  await page.goto(mapUrl());
  await expect(phrase(page)).toContainText("looking for links between them");
  await expect(wallets(page)).toHaveCount(0);
  answer();
  await expect(phrase(page)).toContainText(OPENED);
  await expect(page.getByRole("main")).toContainText("of your $1,000");
  await expect(wallets(page)).toHaveCount(3);
  expect(paths(requests)).toEqual(REPORTS);
  expect(asked(requests).map(({ searchParams }) => searchParams.get("type"))).toEqual([LOFI, LOFI, LOFI]);
});

test("карта: нажатый кошелёк продаёт раньше, сумма меняется без новых запросов", async ({ page }) => {
  const requests = await mockApi(page);
  await page.clock.install();
  await page.goto(mapUrl());
  await expect(phrase(page)).toContainText(OPENED);
  // Нажата вся группа — это её строка в списке, с той же суммой.
  const group = page.getByRole("group", { name: "Who sells before you" }).getByRole("button", { name: /^3 linked wallets/ });
  await expect(group).toHaveAttribute("aria-pressed", "true");
  await expect(group).toContainText("$852");

  await page.getByRole("button", { name: "Nobody" }).click();
  await expect(phrase(page)).toContainText(/You sell first,\s*\$967 back/);
  await expect(group).toHaveAttribute("aria-pressed", "false");
  await wallets(page).first().click();
  await expect(wallets(page).first()).toHaveAttribute("aria-pressed", "true");
  await expect(phrase(page)).toContainText(/1 of 3 linked wallets sells first,\s*\$924 back/);
  await page.clock.runFor(1_000);   // отложенный запрос, как у ползунка, успел бы уйти

  await wallets(page).nth(1).click();
  await wallets(page).nth(2).click();
  await expect(phrase(page)).toContainText(OPENED);
  await expect(group).toHaveAttribute("aria-pressed", "true");
  await expect(group).toContainText("$852");
  await page.clock.runFor(1_000);

  await page.getByRole("button", { name: "Nobody" }).click();
  await expect(phrase(page)).toContainText(/You sell first,\s*\$967 back/);
  expect(paths(requests)).toEqual(REPORTS);
});

test("карта: после отказа «Try again» спрашивает все три отчёта заново", async ({ page }) => {
  const requests = await mockApi(page);
  // Два отказа: первый /api/clusters экран повторяет сам.
  await page.route(/\/api\/clusters/, (route) => route.fulfill({
    status: 503, json: { error: { code: "UPSTREAM_UNAVAILABLE", message: "Data source is unavailable" } },
  }), { times: 2 });
  await page.goto(mapUrl());
  await expect(phrase(page)).toContainText(/Linked wallets,\s*not checked/);
  await expect(page.getByRole("main")).toContainText("Data source is unavailable");
  await expect(wallets(page)).toHaveCount(0);
  requests.length = 0;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(phrase(page)).toContainText(OPENED);
  await expect(wallets(page)).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  expect(paths(requests)).toEqual(REPORTS);
});

test("карта: на 375 px нет горизонтальной прокрутки, и с нажатым кошельком и открытыми адресами", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockApi(page);
  await page.goto(mapUrl(20_000));
  const width = () => page.evaluate(() => document.fonts.ready.then(() => document.documentElement.scrollWidth));
  await expect(phrase(page)).toContainText(/3 linked wallets sell first,\s*\$10,690 back/);
  expect(await width()).toBeLessThanOrEqual(375);
  await wallets(page).first().click();
  await expect(phrase(page)).toContainText(/2 of 3 linked wallets sell first,\s*\$11,066 back/);
  await page.getByText("Addresses (3)").click();
  await expect(page.getByRole("link", { name: /^0xd1d1/ })).toBeVisible();
  expect(await width(), "нажатый кошелёк, открытые адреса").toBeLessThanOrEqual(375);
});

test("карта: «Open the map» на экране токена открывает её с той же суммой", async ({ page }) => {
  await mockApi(page);
  await page.goto(tokenUrl(2_500));
  await page.getByRole("button", { name: /^Holders/ }).click();
  await page.getByRole("link", { name: "Open the map" }).click();
  await expect(page).toHaveURL(/\/map\?amount=2500$/);
  await expect(phrase(page)).toContainText(/3 linked wallets sell first,\s*\$2,027 back/);
  await expect(page.getByRole("main")).toContainText("of your $2,500");
});
