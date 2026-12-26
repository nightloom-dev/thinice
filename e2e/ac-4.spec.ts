import { expect, test } from "@playwright/test";
import { mockApi, tokenUrl } from "./mocks";

test("AC-4: the slider calculates offline, exact quotes are requested once after it stops", async ({ page }) => {
  const requests = await mockApi(page);
  await page.clock.install();
  await page.goto(tokenUrl(100));
  const verdict = page.getByRole("status", { name: "Verdict" });
  const kept = page.getByRole("group", { name: "Outcomes" }).getByRole("button", { name: /You sell first/ });
  await expect(verdict).toContainText(/safe/i);
  await page.clock.runFor(1_000);
  await page.waitForLoadState("networkidle");
  const before = await kept.innerText();
  const loaded = requests.length;

  await page.clock.pauseAt(Date.now() + 60_000);
  const slider = page.getByRole("slider");
  await slider.press("ArrowRight");
  await slider.press("ArrowRight");
  await slider.press("End");
  await expect(slider).toHaveAttribute("aria-valuetext", /20,000/);
  await expect(verdict).toContainText(/danger/i);
  await expect(kept).not.toHaveText(before);
  expect(requests.length).toBe(loaded);

  await page.clock.runFor(299);
  expect(requests.length).toBe(loaded);
  await page.clock.runFor(1_000);
  await expect.poll(() => requests.length).toBe(loaded + 1);
  expect(requests.at(-1)?.url()).toContain("/api/stress");
  expect(requests.at(-1)?.postDataJSON()).toMatchObject({ amountUsd: 20_000 });
});
