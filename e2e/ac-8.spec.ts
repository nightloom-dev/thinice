import { expect, test } from "@playwright/test";
import { mockApi, WALLET } from "./mocks";

test("AC-8: wallet shows the paper value, the cash value and a diagnosis with the cost of each mistake", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/w/${WALLET}`);
  // No wallet is connected, so it is someone else's: "This wallet", not "Your wallet".
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toContainText("This wallet shows $5,000");
  await expect(heading).toContainText("$3,100 back");
  await expect(page.getByText("no exit market")).toBeVisible();
  await page.getByRole("link", { name: "How it trades" }).click();
  await expect(page.getByRole("region", { name: "Mistakes" }).getByRole("listitem").first()).toContainText("$420");
});
