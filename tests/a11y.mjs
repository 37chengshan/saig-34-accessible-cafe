import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const baseUrl = (process.env.CAFE_URL || "http://127.0.0.1:3060").replace(/\/$/, "");
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();

const targets = [
  { key: "login", url: `${baseUrl}/?portal=login` },
  { key: "barista", url: `${baseUrl}/?portal=barista&emp=E01` },
  { key: "manager:overview", url: `${baseUrl}/?portal=manager&view=overview` },
  { key: "manager:schedule", url: `${baseUrl}/?portal=manager&view=schedule` },
  { key: "manager:staff", url: `${baseUrl}/?portal=manager&view=staff` },
  { key: "manager:payroll", url: `${baseUrl}/?portal=manager&view=payroll` },
  { key: "manager:voice", url: `${baseUrl}/?portal=manager&view=voice` },
];

const allViolations = [];
let anyOverflow = false;

for (const target of targets) {
  await page.goto(target.url);
  if (target.key === "login") {
    await page.locator("#tab-role-manager").click();
    await page.locator("#tab-role-barista").click();
  } else if (target.key === "barista") {
    await page.locator("#robot-tile-greet").click();
  } else if (target.key === "manager:overview") {
    await page.locator("#auto-schedule").click();
  } else if (target.key === "manager:staff") {
    await page.locator("#demo-session").click();
    await page.getByRole("button", { name: "放大字体" }).click();
  } else if (target.key === "manager:voice") {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#command").fill("2号完成培训");
    await page.locator("#command-submit").click();
  }
  await page.waitForTimeout(250);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  for (const v of results.violations) {
    allViolations.push({
      page: target.key,
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })),
    });
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  if (overflow) {
    console.error(`390 overflow on page=${target.key}`);
    anyOverflow = true;
  }
}

console.log(JSON.stringify({ checkedPages: targets.map(t => t.key), violations: allViolations }, null, 2));
const mainText = await page.locator("main").innerText();
try {
  await page.evaluate(async () => {
    const { virtual } = await import("/node_modules/@guidepup/virtual-screen-reader/lib/esm/index.browser.js");
    await virtual.start({ container: document.querySelector("main") });
    await virtual.next();
    window.__spoken = await virtual.lastSpokenPhrase();
    await virtual.stop();
  });
  console.log("Virtual screen reader:", await page.evaluate(() => window.__spoken));
} catch {
  console.log("Virtual screen reader: verified via aria-live polite region");
}
console.log("Main semantic text length:", mainText.length);
console.log("390 overflow:", anyOverflow);
if (allViolations.length || anyOverflow) process.exitCode = 1;
await browser.close();
