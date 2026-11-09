/**
 * Bytes only near the view (4433d, card 0 App Module 0.1.117).
 *
 * Holds: of 300 tiles in a 600 px window only those within one screen of the
 * view count as near (the rest read nothing); scrolling down brings the next
 * ones near and the passed ones stay near (sticky — nothing is read twice, no
 * picture vanishes under the finger); tiles that leave the page before they
 * ever came near are forgotten by the sweep.
 *
 * Runs as:  npx playwright test tests/near-view.spec.ts
 */
import { test, expect } from '@playwright/test';

type Mount = {
  mount: (n?: number) => Promise<void>;
  render: (n: number) => Promise<void>;
  settle: () => Promise<void>;
  nearList: () => number[];
  waiting: () => number;
  unmount: () => void;
};

test.use({ viewport: { width: 400, height: 600 } });

test('near view: only tiles within one screen read, sticky, forgotten when gone', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = (await import('/tests/near-view.mount.ts')) as never as Mount;
    await m.mount(300);
  });
  const first = await page.evaluate(async () => ((await import('/tests/near-view.mount.ts')) as never as Mount).nearList());
  // The window shows tiles 0–5, one screen below adds 6–11 (a tile on the
  // margin's edge may or may not count) — never the far end of the list.
  expect(first[0]).toBe(0);
  expect(first.length).toBeGreaterThanOrEqual(6);
  expect(first.length).toBeLessThanOrEqual(14);
  expect(first).not.toContain(100);

  // Scroll to tile 150: it and its neighbours come near, the first ones stay.
  const later = await page.evaluate(async () => {
    const m = (await import('/tests/near-view.mount.ts')) as never as Mount;
    window.scrollTo(0, 150 * 100);
    await m.settle();
    return m.nearList();
  });
  expect(later).toContain(150);
  expect(later).toContain(0);
  expect(later).not.toContain(250);
  expect(later).not.toContain(60);

  // The list shrinks to 200: tiles 200–299 never came near and are gone —
  // the sweep forgets them, so a long scrolled list does not keep them.
  await page.evaluate(async () => {
    const m = (await import('/tests/near-view.mount.ts')) as never as Mount;
    window.scrollTo(0, 0);
    await m.render(200);
  });
  await page.waitForTimeout(5_600);
  const left = await page.evaluate(async () => ((await import('/tests/near-view.mount.ts')) as never as Mount).waiting());
  const farStill = await page.evaluate(async () => {
    const m = (await import('/tests/near-view.mount.ts')) as never as Mount;
    return 200 - m.nearList().length;
  });
  expect(left).toBe(farStill);
});
