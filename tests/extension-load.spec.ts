import { test, expect, chromium, type BrowserContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * The browser extension (597au) as Chromium loads it: the build packs, the
 * service worker starts as a module, the window shows the unpaired state and
 * the background answers only the extension's own pages.
 *
 * Needs the full Chromium (`channel: "chromium"`) — the headless shell cannot
 * load extensions. Where it is not installed, the test says so and is skipped.
 */

const ROOT = resolve(import.meta.dirname, "..");
let ctx: BrowserContext | null = null;
let profile = "";
let extId = "";
let skipReason = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  execFileSync(process.execPath, [join(ROOT, "node_modules/tsx/dist/cli.mjs"), "scripts/build-extension.ts"], { cwd: ROOT, stdio: "pipe" });
  profile = mkdtempSync(join(tmpdir(), "aregoland-ext-"));
  const ext = join(ROOT, "dist-extension/chromium");
  try {
    ctx = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    });
  } catch (err) {
    skipReason = `full Chromium not available: ${String(err).split("\n")[0]}`;
    return;
  }
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15_000 });
  extId = new URL(sw.url()).host;
});

test.afterAll(async () => {
  await ctx?.close();
  if (profile) rmSync(profile, { recursive: true, force: true });
});

test("the window shows the unpaired state and the pairing code", async () => {
  test.skip(!!skipReason, skipReason);
  const page = await ctx!.newPage();
  await page.goto(`chrome-extension://${extId}/popup.html`);
  await expect(page.locator("header .chip")).toHaveText("noch nicht verbunden");
  await expect(page.getByRole("heading", { name: "Mit Aregoland verbinden" })).toBeVisible();
  await expect(page.locator("code.long")).toHaveText(/^AG1v:/);
  const state = await page.evaluate(() => chrome.runtime.sendMessage({ kind: "state" }));
  expect(state).toMatchObject({ lock: "unpaired", waitMs: 0, quickCredential: null, removed: false });
});

test("a foreign page cannot talk to the background", async () => {
  test.skip(!!skipReason, skipReason);
  const page = await ctx!.newPage();
  await page.goto("about:blank");
  // A web page has no `chrome.runtime.sendMessage` to an extension that did not
  // declare `externally_connectable` — the only way in is the extension's own pages.
  const reachable = await page.evaluate((id) => {
    const rt = (globalThis as { chrome?: { runtime?: { sendMessage?: unknown } } }).chrome?.runtime;
    return typeof rt?.sendMessage === "function" ? id : null;
  }, extId);
  expect(reachable).toBeNull();
});
