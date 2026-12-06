import { test, expect, type Page } from '@playwright/test';

/**
 * The multi-tap counter's way back (0 App Module.md 0.1.83) — on the real
 * rendered day view, not on its classes.
 *
 * What is held down here, each because it once failed in exactly this row:
 *  - both halves own 44 × 44 px, the number no less than the minus (the pill
 *    used to be one target of 27,42 × 16 px, 2151k);
 *  - every point inside each target's own box hits that target and not a
 *    neighbour painted over it (the tick box lost 7 px to the title, 2151j;
 *    since 3300c the task is a card without a tick box, the pill stands at
 *    the title);
 *  - the way back is reachable without a gesture: a named button, and arrow
 *    down on the number (no keyboard path existed, 2146a);
 *  - the done row is not dimmed (`opacity-70` read every contrast through 30 %).
 */

test.use({ viewport: { width: 390, height: 800 } });

const DAY = new Date().toISOString().slice(0, 10);
const NAME = 'Wie oft heute erledigt';
const MINUS = 'Eins weniger';

async function mount(page: Page, count: number, dark = false): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ d, c, k }) => {
      const m = await import('/tests/multi-tap-counter.mount.ts');
      await m.mountCounter(d, c, k);
    },
    { d: DAY, c: count, k: dark },
  );
  await page.getByRole('spinbutton', { name: NAME }).waitFor();
}

test('both halves are 44 × 44 and own every point of their box', async ({ page }) => {
  await mount(page, 3);
  const row = page.getByRole('spinbutton', { name: NAME }).locator('xpath=../..');
  const targets = row.locator(':scope > button, :scope > span > button');
  const n = await targets.count();
  expect(n, 'title, number, minus').toBe(3);
  const report = await targets.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      const misses: string[] = [];
      for (const fx of [0.02, 0.25, 0.5, 0.75, 0.98]) {
        for (const fy of [0.02, 0.5, 0.98]) {
          const x = r.left + r.width * fx;
          const y = r.top + r.height * fy;
          const hit = document.elementFromPoint(x, y);
          if (!hit || !el.contains(hit)) misses.push(`${x.toFixed(1)},${y.toFixed(1)}`);
        }
      }
      return { name: el.getAttribute('aria-label'), w: r.width, h: r.height, misses };
    }),
  );
  for (const t of report.slice(1, 3)) {
    expect(t.w, `${t.name} width`).toBeGreaterThanOrEqual(43.5);
    expect(t.h, `${t.name} height`).toBeGreaterThanOrEqual(43.5);
  }
  for (const t of report) expect(t.misses, `${t.name} loses points to a neighbour`).toEqual([]);
});

test('the way back: the named minus, and arrow down on the number', async ({ page }) => {
  await mount(page, 3);
  const num = page.getByRole('spinbutton', { name: NAME });
  await expect(num).toHaveAttribute('aria-valuenow', '3');

  await num.click();
  await expect(num).toHaveAttribute('aria-valuenow', '4');

  await page.getByRole('button', { name: MINUS }).click();
  await expect(num).toHaveAttribute('aria-valuenow', '3');

  await num.focus();
  const scrollBefore = await page.evaluate(() => document.getElementById('multi-tap-counter-host')!.scrollTop);
  await page.keyboard.press('ArrowUp');
  await expect(num).toHaveAttribute('aria-valuenow', '4');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(num).toHaveAttribute('aria-valuenow', '2');
  const scrollAfter = await page.evaluate(() => document.getElementById('multi-tap-counter-host')!.scrollTop);
  expect(scrollAfter).toBe(scrollBefore);

  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: MINUS })).toBeFocused();
});

test('a done row is not dimmed', async ({ page }) => {
  await mount(page, 1);
  const opacities = await page
    .getByRole('spinbutton', { name: NAME })
    .evaluate((el) => {
      const out: string[] = [];
      for (let n: Element | null = el; n; n = n.parentElement) {
        const o = getComputedStyle(n).opacity;
        if (o !== '1') out.push(`${n.className}: ${o}`);
      }
      return out;
    });
  expect(opacities).toEqual([]);
});

/**
 * 2786f — a long press or a right click on the counter opens no menu. Since
 * 3300c the card has no hold menu at all; snoozing is its „Verschieben"
 * button. The counter-check opens that menu, so a menu that never opens
 * cannot make this green.
 */
test('a long press on the minus or the number opens no menu', async ({ page }) => {
  await mount(page, 3);
  const menuItem = page.getByRole('menuitem').first();
  // The handle is taken first: an open menu hides the rest of the page from
  // role queries, and the finding must read as „the menu opened", not as a
  // button that cannot be found.
  const hold = async (name: string, role: 'button' | 'spinbutton') => {
    const target = await page.getByRole(role, { name }).elementHandle();
    await target!.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true });
    await page.waitForTimeout(900);
    await target!.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true, bubbles: true });
  };

  await hold(MINUS, 'button');
  await expect(menuItem, 'long press on the minus opened the row menu').toHaveCount(0);
  await page.getByRole('button', { name: MINUS }).click({ button: 'right' });
  await expect(menuItem, 'right click on the minus opened the row menu').toHaveCount(0);
  await hold(NAME, 'spinbutton');
  await expect(menuItem, 'long press on the number opened the row menu').toHaveCount(0);
  await expect(page.getByRole('spinbutton', { name: NAME })).toHaveAttribute('aria-valuenow', '3');

  await page.getByRole('button', { name: 'Ein Glas Wasser, jedes Mal wenn ich aufstehe: Verschieben' }).click();
  // 5812ar (0.1.124): „Verschieben" opens its page.
  await expect(page.locator('[data-snooze-page]').getByRole('button', { name: 'Auf morgen' }), 'counter-check: „Verschieben" opens the snooze page').toBeVisible();
});

// 5267v (card 5 5.49): with „Wie oft am Tag" the card counts on until the
// count, then the day is done and the card leaves „Aufgaben".
test('with „Wie oft am Tag" 3 the card stays at 2 and is done at 3', async ({ page }) => {
  for (const [count, onCard] of [[2, true], [3, false]] as const) {
    await page.goto('/');
    await page.evaluate(
      async ({ d, c }) => {
        const m = await import('/tests/multi-tap-counter.mount.ts');
        await m.mountCounter(d, c, false, { timesPerDay: 3 });
      },
      { d: DAY, c: count },
    );
    const counter = page.getByRole('spinbutton', { name: NAME });
    if (onCard) await expect(counter).toBeVisible();
    else await expect(counter).toHaveCount(0);
  }
});

// 5267w (card 5 5.36): a task with „Muss bis zu einer Uhrzeit erledigt sein"
// whose day + „Bis" passed undone shows its creator the warning line — the
// card stays with its buttons; nothing ends by itself.
test('„Muss bis …" passed undone: the creator sees „Nicht bis 08:00 erledigt"', async ({ page }) => {
  const yesterday = new Date(Date.now() - 86_400_000);
  const day = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  for (const [status, shown] of [['open', true], ['done', false]] as const) {
    await page.goto('/');
    await page.evaluate(
      async ({ d, s }) => {
        const m = await import('/tests/multi-tap-counter.mount.ts');
        const today = new Date();
        const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        await m.mountCounter(iso, 0, false, { recurrence: undefined, allowMultiTap: false, dueDate: d, dueTime: '08:00', status: s, completedDates: undefined });
      },
      { d: day, s: status },
    );
    const line = page.getByText('Nicht bis 08:00 erledigt');
    if (shown) await expect(line).toBeVisible();
    else await expect(line).toHaveCount(0);
  }
});
