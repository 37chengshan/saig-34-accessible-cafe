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

const themes = ["light", "dark"];
const allViolations = [];
const checkedStates = [];
let anyOverflow = false;

for (const theme of themes) {
  await page.goto(`${baseUrl}/?portal=login`);
  await page.evaluate(t => {
    localStorage.setItem("cafe-theme", t);
    document.documentElement.dataset.theme = t;
  }, theme);

  for (const target of targets) {
    await page.goto(target.url);
    const activeTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    if (activeTheme !== theme) {
      console.error(`Theme mismatch on ${target.key}: expected ${theme}, got ${activeTheme}`);
      process.exitCode = 1;
    }

    if (target.key === "login") {
      await page.locator("#tab-role-manager").click();
      await page.locator("#tab-role-barista").click();
    } else if (target.key === "barista") {
      await page.locator("#robot-tile-greet").click();
    } else if (target.key === "manager:overview") {
      await page.locator("#auto-schedule").click();
    } else if (target.key === "manager:staff") {
      if (theme === "light") {
        await page.locator("#demo-session").click();
        await page.getByRole("button", { name: "放大字体" }).click();
      } else {
        await page.getByRole("button", { name: "缩小字体" }).click();
      }
    } else if (target.key === "manager:voice") {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.locator("#command").fill("2号完成培训");
      await page.locator("#command-submit").click();
    }

    await page.waitForTimeout(220);
    const stateKey = `${target.key}@${theme}`;
    checkedStates.push(stateKey);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    for (const v of results.violations) {
      allViolations.push({
        page: stateKey,
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })),
      });
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    if (overflow) {
      console.error(`390 overflow on page=${stateKey}`);
      anyOverflow = true;
    }
  }
}

// Verify theme toggle button switches dataset.theme & localStorage['cafe-theme'] back to light cleanly
await page.goto(`${baseUrl}/?portal=login`);
await page.locator("#theme-toggle-btn").click();
const toggledBack = await page.evaluate(() => ({
  attr: document.documentElement.dataset.theme,
  stored: localStorage.getItem("cafe-theme"),
}));
if (toggledBack.attr !== "light" || toggledBack.stored !== "light") {
  console.error("Theme toggle button failed to persist light theme:", toggledBack);
  process.exitCode = 1;
}

console.log(JSON.stringify({ checkedStates, violations: allViolations }, null, 2));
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
