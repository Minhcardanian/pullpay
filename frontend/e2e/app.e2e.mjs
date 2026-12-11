// Browser end-to-end: two burner-wallet sessions (merchant, subscriber) drive
// the app on a local devnet through launch → checkout → subscribe → collect →
// top up → cancel. Needs the devnet and a devnet build served at APP_URL.
import { chromium } from "playwright";

const APP_URL = process.env.APP_URL ?? "http://localhost:4173/";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const errors = [];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function session(name) {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  return page;
}

async function connect(page) {
  await page.click("text=Use a funded burner wallet", { timeout: 60_000 });
  await page.locator("text=Burner wallet ·").or(page.locator(".error")).first().waitFor({ timeout: 240_000 });
  const err = await page.$(".error");
  if (err) throw new Error(`connect: ${await err.textContent()}`);
}

async function confirmed(page, label) {
  await page.waitForSelector(".ok, .error", { timeout: 240_000 });
  const err = await page.$(".error");
  if (err) throw new Error(`${label}: ${await err.textContent()}`);
  log(label);
}

const rowText = async (page) => (await page.textContent("tbody tr")).replace(/\s+/g, " ");

try {
  const merchant = await session("merchant");
  await merchant.goto(APP_URL);
  await connect(merchant);
  await merchant.click("nav >> text=Merchant");
  await merchant.click("text=Launch merchant profile");
  await confirmed(merchant, "merchant launched");
  await merchant.fill("label:has-text('Free trial') input", "20");
  await merchant.click("text=Create checkout link");
  const link = await merchant.getAttribute(".link a", "href");

  const subscriber = await session("subscriber");
  await subscriber.goto(link);
  await connect(subscriber);
  await subscriber.fill("label:has-text('Deposit') input", "20");
  await subscriber.click("button:has-text('Subscribe')");
  await confirmed(subscriber, "subscribed");
  await subscriber.click("nav >> text=My subscriptions");
  await subscriber.waitForSelector("tbody tr", { timeout: 60_000 });
  if (!(await rowText(subscriber)).includes("₳ 20")) throw new Error("deposit not shown");

  const deadline = Date.now() + 240_000;
  for (;;) {
    if (Date.now() > deadline) throw new Error("payment never became due");
    await merchant.click("button:has-text('Refresh')");
    await merchant.waitForTimeout(3000);
    const collect = await merchant.$("button:has-text('Collect 1 due payment')");
    if (collect && (await collect.isEnabled())) {
      await collect.click();
      await confirmed(merchant, "collected");
      break;
    }
    await merchant.waitForTimeout(5000);
  }

  await subscriber.click("button:has-text('Refresh')");
  await subscriber.waitForTimeout(4000);
  if (!(await rowText(subscriber)).includes("₳ 15")) throw new Error("charge not reflected for the subscriber");
  await subscriber.click("button:has-text('Top up')");
  await confirmed(subscriber, "topped up");
  await subscriber.click("button:has-text('Cancel')");
  await confirmed(subscriber, "cancelled");
  await subscriber.waitForSelector("text=No subscriptions yet", { timeout: 60_000 });
  if (errors.length) throw new Error(`page errors:\n${errors.join("\n")}`);
  log("app e2e passed");
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
