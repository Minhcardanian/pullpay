// Browser end-to-end: two burner-wallet sessions (merchant, customer) drive the
// app on a local devnet through account setup → plan → checkout → collection →
// top up → cancel. Needs the devnet and a devnet build served at APP_URL.
import { chromium } from "playwright";

const APP_URL = (process.env.APP_URL ?? "http://localhost:4173/").replace(/#.*$/, "");
const SHOTS = process.env.SHOTS_DIR;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const errors = [];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function session(name) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  return page;
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function connect(page, trigger) {
  await page.click(trigger, { timeout: 60_000 });
  await page.click(".wallet-option:has-text('Burner wallet')");
  await page.locator(".wallet-chip").or(page.locator(".modal .error")).first().waitFor({ timeout: 240_000 });
  const err = await page.$(".modal .error");
  if (err) throw new Error(`connect: ${await err.textContent()}`);
}

/** Wait for the toast titled `title` to succeed (fails on an error toast). */
async function confirmed(page, title) {
  const ok = page.locator(`.toast.success:has-text("${title}")`);
  const bad = page.locator(".toast.error");
  await ok.or(bad).first().waitFor({ timeout: 240_000 });
  if (await bad.count()) throw new Error(`${title}: ${await bad.first().textContent()}`);
  log(`${title} ✓`);
}

async function waitText(page, selector, text, timeout = 90_000) {
  await page.locator(selector, { hasText: text }).first().waitFor({ timeout });
}

try {
  const merchant = await session("merchant");
  await merchant.goto(APP_URL);
  await shot(merchant, "1-home");
  if (SHOTS) {
    const mobile = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    await mobile.goto(APP_URL);
    await mobile.screenshot({ path: `${SHOTS}/1b-home-mobile.png`, fullPage: true });
  }
  await merchant.goto(`${APP_URL}#/merchant`);
  await connect(merchant, ".center-card >> text=Connect wallet");
  await merchant.click("[data-testid=launch-merchant]");
  await confirmed(merchant, "Creating your merchant account");
  await merchant.click("[data-testid=nav-plans]");
  await merchant.selectOption("#plan-trial", "20000");
  await merchant.click("[data-testid=create-plan]");
  const link = await merchant.getAttribute("[data-testid=plan-link]", "href");
  await shot(merchant, "2-plans");

  const customer = await session("customer");
  await customer.goto(link);
  await connect(customer, "text=Connect wallet to subscribe");
  await shot(customer, "3-checkout");
  await customer.click("[data-testid=subscribe]");
  await confirmed(customer, "Subscribing to");
  await customer.waitForSelector("[data-testid=checkout-success]");
  await shot(customer, "4-subscribed");
  await customer.goto(`${APP_URL}#/portal`);
  await waitText(customer, "[data-testid=balance]", "₳ 17");

  await merchant.click("[data-testid=nav-overview]");
  await merchant.locator("[data-testid=collect-all]:not([disabled])").waitFor({ timeout: 240_000 });
  await shot(merchant, "5-overview-due");
  await merchant.click("[data-testid=collect-all]");
  await confirmed(merchant, "Collecting");
  await merchant.click("[data-testid=nav-subscribers]");
  await waitText(merchant, "[data-testid=row-balance]", "₳ 12");
  await shot(merchant, "6-subscribers");

  await waitText(customer, "[data-testid=balance]", "₳ 12");
  await customer.click("summary:has-text('Activity')");
  await customer.locator("[data-testid=activity-charge]").first().waitFor({ timeout: 90_000 });
  await merchant.click("[data-testid=nav-overview]");
  await waitText(merchant, "[data-testid=kpi-collected]", "₳ 5");
  await shot(merchant, "6b-overview-collected");
  await customer.click("text=Top up");
  await customer.click("[data-testid=confirm-topup]");
  await confirmed(customer, "Topping up");
  await waitText(customer, "[data-testid=balance]", "₳ 27");
  await shot(customer, "7-portal");
  await customer.click("text=Cancel subscription");
  await customer.click("text=Cancel and refund");
  await confirmed(customer, "Cancelling");
  await customer.waitForSelector("text=No subscriptions yet", { timeout: 90_000 });
  if (errors.length) throw new Error(`page errors:\n${errors.join("\n")}`);
  log("app e2e passed");
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
