import { expect, test } from "@playwright/test";
import { mockApi, tokenUrl } from "./mocks";

test("AC-7: without the Claude API the numbers and the verdict are the same and the text comes from the template", async ({ page }) => {
  const read = async (by: "ai" | "template", label: string) => {
    await page.unrouteAll();
    await mockApi(page, { ai: by });
    await page.goto(tokenUrl());
    await expect(page.getByRole("region", { name: "Explanation" })).toContainText(label);
    return [
      await page.getByRole("status", { name: "Verdict" }).innerText(),
      await page.getByRole("group", { name: "Outcomes" }).getByRole("button", { name: /You sell first/ }).innerText(),
    ];
  };
  expect(await read("template", "written by rules")).toEqual(await read("ai", "written by AI"));
});
