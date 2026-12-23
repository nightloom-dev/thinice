import { expect, test } from "@playwright/test";
import { mockApi, WALLET } from "./mocks";

test("AC-8: кошелёк — на бумаге, на руки и диагноз с ценой ошибки", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/w/${WALLET}`);
  // Кошелёк не подключён, значит чужой: «This wallet», а не «Your wallet».
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toContainText("This wallet shows $5,000");
  await expect(heading).toContainText("$3,100 back");
  await expect(page.getByText("no exit market")).toBeVisible();
  await page.getByRole("link", { name: "How it trades" }).click();
  await expect(page.getByRole("region", { name: "Mistakes" }).getByRole("listitem").first()).toContainText("$420");
});
