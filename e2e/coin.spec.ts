import { expect, test, type Page } from "@playwright/test";
import { mockApi, tokenUrl } from "./mocks";

/** The places of what is printed from the start. Whatever comes later, they stay. */
const places = async (page: Page) => {
  await page.evaluate(() => document.fonts.ready);
  const all = [page.getByRole("heading", { level: 1 }), page.locator(".print-lead"), page.getByLabel("Outcomes"), page.locator(".ti-chart")];
  return Promise.all(all.map(async (el) => { const { x, y, width } = (await el.first().boundingBox())!; return [x, y, width].map(Math.round); }));
};

// On a wide screen the pen writes less than $1,000 bigger than more: the last amount of the first check is the wider one.
for (const [width, amount, first, last] of [[1_440, 1_100, "$1,060", "$935"], [1_340, 20_000, "$11,938", "$10,690"], [345, 20_000, "$11,938", "$10,690"]] as const) {
  test(`a coin is a form: at ${width} px, for $${amount}, no answer moves anything`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockApi(page);
    const send = new Map<string, () => void>();
    for (const report of ["curve", "clusters"]) {
      const wanted = new Promise<void>((resolve) => { send.set(report, resolve); });
      await page.route(`**/api/${report}**`, async (route) => {
        await wanted;
        await route.fallback();
      });
    }
    await page.goto(tokenUrl(amount));
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toContainText("reading the pool");
    const start = await places(page);
    send.get("curve")!();
    await expect(heading).toContainText(`${first} back`);
    expect(await places(page)).toEqual(start);
    send.get("clusters")!();
    await expect(heading).toContainText(`${last} back`);
    expect(await places(page)).toEqual(start);
  });
}
