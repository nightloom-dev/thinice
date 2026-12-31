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

test("hand: an amount that is refined while it is being written is erased stroke by stroke, right where it stands", async ({ page }) => {
  await mockApi(page);
  await page.addInitScript(() => {
    const frames: { says: string; strokes: number; gap: number }[] = [], ask = window.fetch;
    let send = () => {};
    const begun = new Promise<void>((resolve) => { send = resolve; });
    Object.assign(window, { frames });
    // The linked wallets are known in the very moment in which the pen has begun the word after the first amount.
    window.fetch = async (...asked) => {
      const answer = await ask(...asked);
      if (String(asked[0]).includes("/api/clusters")) await begun;
      return answer;
    };
    const drawn = (start: Element) => [...start.querySelectorAll("path")].filter((path) => parseFloat(getComputedStyle(path).strokeDashoffset) < 1).map((path) => path.getBoundingClientRect());
    const look = () => {
      const [amount, back] = [...document.querySelectorAll("h1 .ti-answer .ti-hand")].map(drawn);
      if (amount && back) {
        const gap = Math.min(...back.map(({ left }) => left)) - Math.max(...amount.map(({ right }) => right));
        frames.push({ says: document.querySelector("h1 .ti-answer")!.textContent!, strokes: amount.length, gap: back.length ? gap : 1 });
        if (back.length) send();
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto(tokenUrl(1_100));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("$935 back");
  await expect(page.locator("h1 .ti-hand")).toHaveCount(0);
  const frames = await page.evaluate(() => (window as unknown as { frames: { says: string; strokes: number; gap: number }[] }).frames);
  // Without the linked wallets it was more, a longer amount: "back" stood further to the right.
  expect(frames[0]!.says).toBe("$1,060 back");
  expect(frames.find(({ says }) => says === "$935 back")!.strokes).toBeGreaterThan(3);
  expect(Math.min(...frames.map(({ gap }) => gap))).toBeGreaterThan(0);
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
