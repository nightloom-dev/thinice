import { expect, test } from "@playwright/test";
import { mockApi, tokenUrl } from "./mocks";

test("AC-7: без Claude API цифры и вердикт те же, текст из шаблона", async ({ page }) => {
  const read = async (by: "ai" | "template", label: string) => {
    await page.unrouteAll();
    await mockApi(page, { ai: by });
    await page.goto(tokenUrl());
    await page.getByRole("button", { name: /^Explanation/ }).click();
    await expect(page.getByRole("region", { name: "Explanation" })).toContainText(label);
    return [
      await page.getByRole("status", { name: "Verdict" }).innerText(),
      await page.getByRole("group", { name: "Outcomes" }).getByRole("button", { name: /You sell first/ }).innerText(),
    ];
  };
  expect(await read("template", "template")).toEqual(await read("ai", "written by AI"));
});
