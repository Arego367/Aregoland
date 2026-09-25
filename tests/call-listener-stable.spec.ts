import { test, expect } from '@playwright/test';

/**
 * The native call listeners in `App.tsx` are registered once per real change,
 * not once per render (2077, `0 App Module.md` 0.7).
 *
 * The effect that registers `aregolandnative:call-accepted` depends on
 * `acceptIncomingCall`. While that callback closed over a plain function
 * (`openChat`), it got a new identity on every render, and the effect tore its
 * listeners down and put them up again on every render. The "frontend is
 * ready" call to the native shell once sat in that same effect — that is how a
 * flapping line turned into Support #129's notification storm (2037). ESLint
 * named the mistake (`react-hooks/exhaustive-deps`, „makes the dependencies …
 * change on every render"); this test measures the consequence.
 *
 * Counted from outside the app, before any app code runs: every
 * `addEventListener` for the event. Then the app is made to render several
 * times (each open-notifications event switches the screen) and the count
 * must not move. Measured against the unfixed code: red, one registration
 * per render.
 */

const EVENT = 'aregolandnative:call-accepted';

test('Renders do not re-register the native call listener', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript((ev) => {
    const w = window as unknown as { __callListenerAdds?: number };
    w.__callListenerAdds = 0;
    const add = window.addEventListener.bind(window);
    window.addEventListener = ((type: string, ...rest: unknown[]) => {
      if (type === ev) w.__callListenerAdds = (w.__callListenerAdds ?? 0) + 1;
      return (add as (...a: unknown[]) => void)(type, ...rest);
    }) as typeof window.addEventListener;
  }, EVENT);

  await page.goto('/');
  const adds = () => page.evaluate(() => (window as unknown as { __callListenerAdds?: number }).__callListenerAdds ?? 0);
  // The mount has registered it (StrictMode may do it twice in dev).
  await expect.poll(adds, { timeout: 60_000 }).toBeGreaterThan(0);
  // Let the start settle: the count has to stand still for two seconds (the
  // start itself renders a lot and legitimately re-registers while `manager`
  // and the call state come up).
  let settled = -1;
  await expect.poll(async () => {
    const before = await adds();
    await page.waitForTimeout(2000);
    settled = await adds();
    return settled === before;
  }, { timeout: 60_000, intervals: [0] }).toBe(true);

  // Five renders on purpose: each open-notifications event sets a fresh
  // settings deep link (`nonce: Date.now()`), so every one is a new state.
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.dispatchEvent(new Event('aregoland-open-notifications')));
    await page.waitForTimeout(200);
  }
  // Proof that they rendered: the event opens the settings screen.
  await expect(page.getByText('Benachrichtigungen').first()).toBeVisible();
  await page.waitForTimeout(500);

  expect(await adds(), 'call listener registered again by a plain render').toBe(settled);
});
