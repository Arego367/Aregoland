/**
 * A long chat draws only its newest messages (4433e, card 0 App Module 0.1.118).
 *
 * Holds: of 300 messages only the newest 100 are drawn and the chat opens at
 * the newest; scrolled to the top, the next 100 are drawn and the message the
 * person was looking at stays exactly where it was (the place is held by
 * hand — WebKit has no scroll anchoring); a new message while reading
 * further up is added at the bottom and drops nothing at the top (the
 * window is anchored to its oldest drawn message); `reveal` draws down to an old
 * message that was not drawn; another chat starts with its newest 100 again;
 * a chat of 60 is drawn whole.
 *
 * Runs as:  npx playwright test tests/tail-window.spec.ts
 */
import { test, expect, type Page } from '@playwright/test';

type Mount = {
  mount: (n?: number, room?: string) => Promise<void>;
  render: (n: number, room: string) => Promise<void>;
  settle: () => Promise<void>;
  drawn: () => string[];
  topVisible: () => { id: string; offset: number } | null;
  scrollTo: (px: number) => void;
  reveal: (id: string) => boolean;
};

const call = <R,>(page: Page, fn: (m: Mount, arg: never) => R | Promise<R>, arg?: unknown) =>
  page.evaluate(async ({ src, arg }) => {
    const m = (await import('/tests/tail-window.mount.ts')) as never as Mount;
    // eslint-disable-next-line no-new-func
    return (new Function('m', 'arg', `return (${src})(m, arg)`))(m, arg);
  }, { src: fn.toString(), arg }) as Promise<R>;

test('tail window: newest 100, more on the way up without a jump, reveal, reset, short chat whole', async ({ page }) => {
  await page.goto('/');
  await call(page, (m) => m.mount(300, 'r1'));
  const first = await call(page, (m) => m.drawn());
  expect(first.length).toBe(100);
  expect(first[0]).toBe('r1-m200');
  expect(first[99]).toBe('r1-m299');

  // Scroll to 200 px from the top of the drawn part: the sentinel (one screen
  // ahead) brings the next 100; what stood at the top edge stays there.
  const before = await call(page, async (m) => { m.scrollTo(200); await new Promise((r) => requestAnimationFrame(() => r(null))); return m.topVisible(); });
  await call(page, (m) => m.settle());
  const after = await call(page, (m) => m.topVisible());
  const grown = await call(page, (m) => m.drawn());
  expect(grown.length).toBeGreaterThanOrEqual(200);
  expect(after).toEqual(before);

  // A new message arrives while the person reads further up: it is added at
  // the bottom, the oldest drawn one stays drawn, nothing moves.
  const oldestBefore = grown[0];
  const placeBefore = await call(page, (m) => m.topVisible());
  await call(page, (m) => m.render(301, 'r1'));
  const withNew = await call(page, (m) => m.drawn());
  expect(withNew[0]).toBe(oldestBefore);
  expect(withNew[withNew.length - 1]).toBe('r1-m300');
  expect(await call(page, (m) => m.topVisible())).toEqual(placeBefore);

  // A jump to a message that is not drawn yet.
  const hidden = await call(page, (m) => m.reveal('r1-m3'));
  expect(hidden).toBe(true);
  await call(page, (m) => m.settle());
  expect(await call(page, (m) => m.drawn())).toContain('r1-m3');
  expect(await call(page, (m) => m.reveal('r1-m3'))).toBe(false);

  // Another chat: its newest 100 again.
  await call(page, (m) => m.render(250, 'r2'));
  const other = await call(page, (m) => m.drawn());
  expect(other.length).toBe(100);
  expect(other[0]).toBe('r2-m150');

  // A short chat is drawn whole.
  await call(page, (m) => m.render(60, 'r3'));
  expect((await call(page, (m) => m.drawn())).length).toBe(60);
});
