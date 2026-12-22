import { expect, test } from "@playwright/test";
import { mockApi, WALLET } from "./mocks";

test.fixme("AC-8: кошелёк — на бумаге, на руки и диагноз с ценой ошибки", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/w/${WALLET}`);
  await expect(page.getByRole("group", { name: "On paper" })).toContainText("$5,000");
  await expect(page.getByRole("group", { name: "In hand" })).toContainText("$3,100");
  await expect(page.getByText("no exit market")).toBeVisible();
  await expect(page.getByRole("region", { name: "Mistakes" }).getByRole("listitem").first()).toContainText("$420");
});
