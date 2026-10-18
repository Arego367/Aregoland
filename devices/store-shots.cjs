// App Store pictures (cover sheet 3375w): the app bundle in WebKit — the engine
// of the Apple app — at the sizes Apple demands, which the iPhone SE at the Mac
// cannot make (6.9" iPhone 1320×2868, 13" iPad 2064×2752; the Mac 2880×1800). Content: the
// fictional demo family on dev (`?demo=jonas`, card 0.59), never a real person;
// the dev playground notice is closed with its own button first.
// node store-shots.cjs <result-dir> <scene,scene,…>
const { webkit } = require('playwright');
const [out, scenesArg] = process.argv.slice(2);
const SIZES = { iphone: { width: 440, height: 956, dpr: 3, mobile: true }, ipad: { width: 1032, height: 1376, dpr: 2, mobile: false },
  mac: { width: 1440, height: 900, dpr: 2, mobile: false } };
const scenes = (scenesArg || 'start').split(',');

async function open(page) {
  await page.goto('https://dev.aregoland.de/?demo=jonas', { waitUntil: 'networkidle', timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(4000);
  const close = page.getByRole('button', { name: 'Hinweis schließen' });
  if (await close.count()) await close.first().click().catch(() => {});
  // The Apple app has no Geld tile (3375cj, tile-gate isAppleApp) — taken out
  // of the grid the same way, so the picture shows what the Apple app shows.
  await page.addStyleTag({ content: '[data-testid=dashboard-tile-money]{display:none!important}' });
  await page.waitForTimeout(800);
}

(async () => {
  const browser = await webkit.launch();
  for (const [name, s] of Object.entries(SIZES)) {
    const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: s.dpr,
      isMobile: s.mobile, hasTouch: true, locale: 'de-DE', colorScheme: 'dark' });
    const page = await ctx.newPage();
    await open(page);
    for (const scene of scenes) {
      // `tile:Text`: open the tile, then tap the row with that text (a chat, a group)
      const [tile, rowRaw] = scene.split(':');
      const row = rowRaw && rowRaw.replace(/_/g, ' '); // _ = space (the device door passes words apart)
      if (tile !== 'start') {
        await page.locator(`[data-testid=dashboard-tile-${tile}]`).first().click().catch(() => {});
        await page.waitForTimeout(2500);
      }
      if (row) {
        await page.getByText(row, { exact: true }).first().click().catch(() => {});
        await page.waitForTimeout(2500);
      }
      await page.screenshot({ path: `${out}/${name}-${scene.replace(/[^a-z0-9]+/gi, '-')}.png` });
      console.log(`${name}-${scene}: ${(await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 160)}`);
      if (scene !== 'start') { await open(page); }
    }
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
