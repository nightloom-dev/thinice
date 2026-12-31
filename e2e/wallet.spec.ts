import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import type { WalletLine } from "../src/contracts";
import { mockApi, wallet, WALLET } from "./mocks";

const phrase = (page: Page) => page.getByRole("heading", { level: 1 });
const row = (page: Page, name: string) => page.getByRole("row").filter({ hasText: name });
/** The places of what is printed from the start. Whatever comes later, they stay. */
const places = async (page: Page) => {
  await page.evaluate(() => document.fonts.ready);
  const all = [phrase(page), page.locator(".print-lead"), page.getByText("Each coin is priced"), page.getByRole("table"), page.getByRole("search")];
  return Promise.all(all.map(async (el) => { const { x, y, width } = (await el.boundingBox())!; return [x, y, width].map(Math.round); }));
};

let close = () => {};
test.afterEach(() => close());
/** The answer comes from a real server: a mocked one would come in one piece. */
async function answerInParts(page: Page) {
  let answer!: ServerResponse;
  const asked = new Promise<void>((resolve) => {
    const server = createServer((_, response) => {
      answer = response.writeHead(200, { "content-type": "application/x-ndjson" });
      resolve();
    }).listen(0, () => page.route("**/api/wallet?*", (route) => route.continue({ url: `http://localhost:${(server.address() as AddressInfo).port}/` })));
    close = () => { answer?.end(); server.close(); };
  });
  return async (...lines: WalletLine[]) => {
    await asked;
    for (const line of lines) answer.write(`${JSON.stringify(line)}\n`);
  };
}

const { positions, unpriced, address, paperUsd, handUsd, stamp } = wallet;
const coins = positions.map(({ coinType, symbol, amount, paperUsd }) => ({ coinType, symbol, amount, paperUsd }));

test("a wallet is a form: the coins are printed, then the pen fills in what comes back, and nothing moves", async ({ page }) => {
  await mockApi(page);
  const say = await answerInParts(page);
  await page.goto(`/w/${WALLET}`);
  await expect(phrase(page)).toContainText("This wallet shows");
  await expect(phrase(page)).toContainText("reading the coins");
  await expect(page.getByRole("row", { includeHidden: true })).toHaveCount(6);
  await expect(page.getByRole("row")).toHaveCount(1);   // empty lines are not read out loud
  const start = await places(page);

  await say({ coins, unpriced });
  await expect(phrase(page)).toContainText("$5,000");
  const rows = await Promise.all((await page.getByRole("row").all()).map((one) => one.boundingBox()));
  expect(await places(page)).toEqual(start);

  await say({ position: positions[1]! });
  await expect(row(page, "DEAD")).toContainText("no exit market");
  await expect(row(page, "LOFI")).not.toContainText("$3,100");
  await expect(phrase(page)).toContainText("reading the coins");

  // The sums do not wait for the trades.
  await say({ position: positions[0]! }, { hand: { address, paperUsd, handUsd, positions, unpriced, stamp } });
  await expect(row(page, "LOFI")).toContainText("$3,100");
  await expect(phrase(page)).toContainText("$3,100 back");
  await expect(phrase(page)).not.toContainText("reading");
  await expect(page.getByRole("button", { name: "Share" })).toHaveCount(0);
  expect(await places(page)).toEqual(start);
  expect(await Promise.all((await page.getByRole("row").all()).map((one) => one.boundingBox()))).toEqual(rows);

  await say({ report: wallet });
  await expect(page.getByRole("button", { name: "Share" })).toBeVisible();
  expect(await places(page)).toEqual(start);
});

/** A wallet extension that was connected here before. It gives the account after `afterMs`. */
const connected = (page: Page, afterMs = 0) => page.addInitScript(([address, afterMs]) => {
  localStorage.setItem("mysten-dapp-kit:selected-wallet-and-address", `Lab:${address}:sui:signTransaction`);
  const account = { address, publicKey: new Uint8Array(32), chains: ["sui:mainnet"], features: ["sui:signTransaction"] };
  const extension = {
    version: "1.0.0", name: "Lab", icon: "data:image/svg+xml;base64,PHN2Zy8+", chains: ["sui:mainnet"], accounts: [],
    features: {
      "standard:connect": { version: "1.0.0", connect: () => new Promise((done) => setTimeout(() => done({ accounts: [account] }), afterMs)) },
      "standard:events": { version: "1.0.0", on: () => () => {} },
      "sui:signTransaction": { version: "2.0.0", signTransaction: () => Promise.reject(new Error("not used")) },
    },
  };
  window.addEventListener("wallet-standard:app-ready", (event) => (event as CustomEvent<{ register: (wallet: object) => void }>).detail.register(extension));
}, [WALLET, afterMs] as const);

test("your own wallet: the right page is there before any script has loaded", async ({ page }) => {
  await page.route("**/_next/static/**/*.js", (route) => route.abort());
  await page.goto("/w");
  await expect(phrase(page)).toContainText("needs your wallet");
  await connected(page);
  await page.reload();
  await expect(phrase(page)).toContainText("Your wallet shows");
});

test("your own wallet: nothing moves while the browser restores the connection", async ({ page }) => {
  await mockApi(page);
  await connected(page, 700);
  await page.goto("/w");
  await expect(phrase(page)).toContainText("reading the coins");
  const start = await places(page);
  await expect(page.getByRole("main")).toContainText("Wallet 0xa1a1…a1a1");
  await expect(phrase(page)).toContainText("$3,100 back");
  expect(await places(page)).toEqual(start);
});
