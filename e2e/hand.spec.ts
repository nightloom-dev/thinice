import { expect, test, type Page } from "@playwright/test";
import { mockApi, tokenUrl } from "./mocks";

/** Collects, from the first moment of the page, how every handwritten word starts: how many strokes are still to be drawn. */
const watch = (page: Page) => page.addInitScript(() => {
  const seen = new Map<string, { hand: string; ahead: number }>();
  Object.assign(window, { seen });
  new MutationObserver((changes) => {
    for (const { target } of changes) {
      const el = target as HTMLElement, hand = el.dataset?.hand;
      // The strokes are put in right after the attribute, before the next frame.
      if (hand) requestAnimationFrame(() => el.dataset.hand && seen.set(el.textContent!.trim(), { hand, ahead: [...el.querySelectorAll(".ti-hand svg > path")].filter((path) => parseFloat(getComputedStyle(path).strokeDashoffset) > 1).length }));
    }
  }).observe(document, { subtree: true, attributeFilter: ["data-hand"] });
});
const seen = (page: Page) => page.evaluate(() => [...(window as unknown as { seen: Map<string, { hand: string; ahead: number }> }).seen].map(([says, how]) => ({ says, ...how })));

test("hand: the amount is written with strokes, the text stays the same, nothing is left afterwards", async ({ page }) => {
  await mockApi(page);
  await watch(page);
  await page.goto(tokenUrl());
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toContainText("$852 back");
  await expect(page.locator("[data-writing]")).toHaveCount(await page.locator("[data-writing='wait']").count());
  // Found by its text: the strokes add nothing to it.
  const back = (await seen(page)).find(({ says }) => says === "$852 back")!;
  expect(back.hand).toBe("on");
  // "$" and "k" alone take more than one stroke each, and at most one is begun.
  expect(back.ahead).toBeGreaterThan("$852back".length);
  await expect(heading.locator(".ti-hand, [data-hand]")).toHaveCount(0);
  expect(await heading.locator("[data-ink='word']", { hasText: "back" }).evaluate((el) => getComputedStyle(el).webkitTextFillColor)).toBe("rgb(35, 80, 208)");
});

test("hand: a press puts everything in its place at once", async ({ page }) => {
  await mockApi(page);
  await page.goto(tokenUrl());
  // The answer, not the phrase before it: its strokes are in the HTML from the server.
  await expect(page.getByRole("heading", { level: 1 })).toContainText("$852 back");
  await expect(page.locator("h1 .ti-hand").first()).toBeAttached();
  await page.keyboard.press("Shift");
  expect(await page.locator("h1 .ti-hand").count()).toBe(0);
});

test("hand: the strokes lie on the letters of the text", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  const gaps = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.querySelectorAll(".bye [data-hand='set'] .ti-hand")].map((start) => {
      const text = start.nextSibling!, range = document.createRange();
      range.selectNodeContents(text);
      const [word, em] = [range.getBoundingClientRect(), parseFloat(getComputedStyle(start).fontSize)];
      const letters = [...start.querySelectorAll<SVGPathElement>("svg > path")].map((letter) => (letter.getScreenCTM()!.e - word.left) / em);
      return { first: letters[0]!, inside: letters.every((x) => x >= -0.01 && x * em < word.width) };
    });
  });
  expect(gaps.length).toBeGreaterThanOrEqual(2);
  for (const { first, inside } of gaps) expect([Math.abs(first) < 0.01, inside]).toEqual([true, true]);
});

test("hand: with reduced motion there are no strokes and the text is visible at once", async ({ page }) => {
  await mockApi(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await watch(page);
  await page.goto(tokenUrl());
  await expect(page.getByRole("heading", { level: 1 })).toContainText("$852 back");
  expect((await seen(page)).filter(({ hand }) => hand === "on")).toEqual([]);
  await expect(page.locator("main .ti-hand")).toHaveCount(0);
});
