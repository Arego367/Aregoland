import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { BOOT_WAIT_MS, LOAD_TITLE, PIECE, seed } from './banner-row-helpers';

/**
 * 1979f: Wie viele Zustände es gibt, steht an EINER Stelle — der Reihenfolge
 * selbst. Aus der Quelle gelesen statt importiert, weil diese Datei in Node
 * läuft und `BannerRow.tsx` React mitbrächte.
 */
const BANNER_ORDER: string[] = (() => {
  const src = readFileSync(new URL('../src/app/components/BannerRow.tsx', import.meta.url), 'utf8');
  const block = src.match(/export const BANNER_ORDER = \[([\s\S]*?)\] as const;/);
  if (!block) throw new Error('BannerRow.tsx: no BANNER_ORDER — this run measures nothing');
  const ids = [...block[1].matchAll(/^\s*"([a-z-]+)",$/gm)].map((m) => m[1]);
  if (ids.length < 2) throw new Error(`BANNER_ORDER read as ${ids.length} ids — the shape moved`);
  return ids;
})();

/**
 * Every standing state in the banner row is findable — at any count and at any
 * window size (Deckblatt 1966, finding 1966au, card 0.1.79).
 *
 * THE FALL. The row carried every standing banner one under the other, bounded
 * to 40 % of the window. Measured with three standing: at 1280 × 720 the third
 * was 0 % visible, at 320 × 256 already the second — and nothing pointed to
 * them. No reserved scrollbar width, no counter, and the row carried
 * `role=null`, `aria-label=null`, `tabIndex=-1`, so a keyboard-only person could
 * not even scroll it. One of the invisible ones was the missing ownership proof
 * (S6). „In the DOM behind a scroll" is not visible.
 *
 * THE FORM (0.1.79): ONE state stands open, and if more stand, one line sits
 * pinned under it — outside the scroll area, a real button, at least 44 px,
 * focusable — saying how many and opening a full-screen surface with every
 * standing state in full.
 *
 * WHAT IS MEASURED HERE, for one, two and all six states, at 1280 × 720, at a
 * phone viewport and at 320 × 256 (400 % zoom):
 *   1. the bound holds and the screen area keeps the rest (1966an);
 *   2. the open state is visible and nothing lies over it;
 *   3. every OTHER standing state is reachable: the line is visible and at least
 *      44 px, its accessible name names them, the keyboard reaches it, and
 *      opening it shows each of their titles in the window;
 *   4. with exactly one state there is no line — the common case is untouched;
 *   5. nothing moves on its own (P13): the row stands still without input.
 *
 * WHERE THE STATES COME FROM. The count must not depend on what a browser can
 * raise, so they come from `banner-row.mount.ts` — the real row with the real
 * ids of `BANNER_ORDER`. The last case then drives the REAL app with two real
 * states (the shut latch and the missing ownership proof), so the mount cannot
 * be green while the app is not.
 */

const SIZES = [
  { name: '1280 × 720', width: 1280, height: 720 },
  { name: 'phone 390 × 844', width: 390, height: 844 },
  { name: '400 % zoom 320 × 256', width: 320, height: 256 },
];

/** The share of the window the row may take — from the class, the one place it stands. */
const MAX_SHARE = (() => {
  const src = readFileSync(new URL('../src/app/components/BannerRow.tsx', import.meta.url), 'utf8');
  const m = src.match(/max-h-\[(\d+)%\]/);
  if (!m) throw new Error('BannerRow.tsx: no `max-h-[N%]` — the bound moved, this run measures nothing');
  return Number(m[1]) / 100;
})();

/** The titles the mount uses, read from it — one place, no second copy here. */
const TITLES: string[] = (() => {
  const src = readFileSync(new URL('./banner-row.mount.ts', import.meta.url), 'utf8');
  return [...src.matchAll(/^\s{4}title: '([^']+)',$/gm)].map((m) => m[1]);
})();

async function mount(page: Page, count: number, opts: { longLabel?: boolean } = {}): Promise<void> {
  // An empty page of the dev server, not the app: the row is measured on its
  // own, and the app's own boot cannot pull the ground away (its one reload
  // after a missing chunk would take the mounted row with it).
  await page.route('**/e2e-blank', (r) =>
    r.fulfill({
      contentType: 'text/html',
      // The dev server's React preamble belongs in the page, otherwise the
      // plugin refuses every module with JSX („can't detect preamble").
      body: `<!doctype html><html><head><script type="module">
        import RefreshRuntime from "/@react-refresh";
        RefreshRuntime.injectIntoGlobalHook(window);
        window.$RefreshReg$ = () => {};
        window.$RefreshSig$ = () => (type) => type;
        window.__vite_plugin_react_preamble_installed__ = true;
      </script></head><body></body></html>`,
    }));
  await page.goto('/e2e-blank');
  await page.evaluate(async (o) => {
    const m = await import('/tests/banner-row.mount.ts');
    await m.mountBannerRow({ count: o.count, language: 'de', longLabel: o.longLabel });
  }, { count, longLabel: opts.longLabel === true });
  // Die leere Zeile ist 0 px hoch, also „hidden" für Playwright — darum auf ihr
  // Dasein warten, nicht auf ihre Sichtbarkeit.
  await page.waitForSelector(count > 0 ? '[data-banner-row] [data-banner-entry]' : '[data-banner-row]',
    { state: count > 0 ? 'visible' : 'attached' });
}

interface Shell { window: number; row: number; screen: number }

async function shell(page: Page): Promise<Shell> {
  return page.evaluate(() => {
    const row = document.querySelector<HTMLElement>('[data-banner-row]');
    if (!row) throw new Error('no banner row');
    const screen = document.querySelector<HTMLElement>('[data-fake-screen], [data-banner-row] + div');
    return {
      window: window.innerHeight,
      row: row.getBoundingClientRect().height,
      screen: screen ? screen.getBoundingClientRect().height : 0,
    };
  });
}

/**
 * The open state, as the person meets it: how much of its title is really in the
 * window, whether that part is in front and not under something else, and — if
 * its own text is longer than the bound — whether the rest is reachable by
 * keyboard. At 320 × 256 with more than one state standing only a strip of the
 * open state is left; that is the measured price of the bound (0.1.79), and the
 * strip has to be a strip of the RIGHT state, on top, with the rest reachable.
 */
async function openState(page: Page, text: string) {
  return page.evaluate((needle) => {
    const area = document.querySelector<HTMLElement>('[data-banner-scroll]');
    if (area) area.scrollTop = 0;
    const el = Array.from(document.querySelectorAll<HTMLElement>('[data-banner-row] *'))
      .filter((n) => n.children.length === 0 && n.textContent?.trim() === needle)
      .pop();
    if (!el) return { visiblePx: 0, onTop: false, cut: false, keyboard: false, what: 'not in the row at all' };
    const r = el.getBoundingClientRect();
    // Clipped by its own region, not only by the window: the card cuts what does
    // not fit the bound, and a point in the cut part is not visible to anybody.
    const clip = area ? area.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const top = Math.max(r.top, clip.top, 0);
    const bottom = Math.min(r.bottom, clip.bottom, window.innerHeight);
    const visiblePx = Math.max(0, bottom - top);
    const hit = visiblePx > 0
      ? document.elementFromPoint(r.left + Math.min(r.width / 2, 40), (top + bottom) / 2)
      : null;
    const cut = !!area && area.scrollHeight > area.clientHeight + 1;
    // Der untere Kartenrand ist das Zeichen „hier ist es zu Ende": er steht
    // genau dann, wenn nichts vom offenen Zustand verborgen ist (0.1.79).
    const card = area?.parentElement ?? null;
    const border = card ? getComputedStyle(card).borderBottomWidth : '';
    return {
      border,
      visiblePx,
      onTop: !!hit && (el === hit || el.contains(hit) || hit.contains(el)),
      cut,
      // A cut state must be a named, focusable scroll region — otherwise the
      // rest of ITS text cannot be reached by keyboard (0.1.29).
      keyboard: !!area && area.tabIndex === 0 && !!area.getAttribute('aria-label'),
      what: `${Math.round(r.top)}–${Math.round(r.bottom)} of ${window.innerHeight}`,
    };
  }, text);
}

/** What the open state has to hold, at every size and every count. */
function expectOpenFindable(open: Awaited<ReturnType<typeof openState>>, label: string): void {
  expect(open.visiblePx, `${label}: nothing of the open state is in the window (${open.what})`).toBeGreaterThan(8);
  expect(open.onTop, `${label}: something lies over the open state`).toBe(true);
  if (open.cut) {
    expect(open.keyboard, `${label}: the cut open state is no named, focusable region — the rest is out of reach`).toBe(true);
    expect(open.border, `${label}: the card keeps its lower border although its text is cut off — the sign says „finished" and it is not`).toBe('0px');
  } else {
    expect(open.border, `${label}: the card has no lower border although nothing is hidden`).not.toBe('0px');
  }
}

/** The pinned line: there, big enough, named after the hidden states, keyboard-reachable. */
async function line(page: Page) {
  return page.evaluate(() => {
    const row = document.querySelector<HTMLElement>('[data-banner-row]');
    const button = row?.querySelector<HTMLButtonElement>('[data-banner-more]');
    if (!button) return null;
    const r = button.getBoundingClientRect();
    button.focus();
    return {
      text: button.textContent?.trim() ?? '',
      label: button.getAttribute('aria-label') ?? '',
      height: r.height,
      inWindow: r.top >= 0 && r.bottom <= window.innerHeight,
      focusable: document.activeElement === button,
      // Outside the scrolling area of the open state — it can never scroll away.
      outsideScroll: !button.closest('[data-banner-scroll]'),
    };
  });
}

for (const size of SIZES) {
  test(`${size.name}: one state — no line, the row as it always was`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await mount(page, 1);

    const s = await shell(page);
    expect(s.row, 'the row takes more than its share').toBeLessThanOrEqual(s.window * MAX_SHARE + 1);
    expect(s.screen, 'nothing is left for the screen').toBeGreaterThanOrEqual(s.window * (1 - MAX_SHARE) - 2);

    expectOpenFindable(await openState(page, TITLES[0]), 'one state');
    expect(await line(page), 'a line stands although only one state is standing').toBeNull();
  });

  // 1979f: die Zahl kommt aus `BANNER_ORDER`, nicht aus der Hand. Als feste 6
  // deckte sie „alle" ab, bis ein siebter Zustand dazukam — danach hätte sie
  // stillschweigend einen ausgelassen und wäre dabei grün geblieben.
  for (const count of [2, BANNER_ORDER.length]) {
    test(`${size.name}: ${count} states — each one is findable`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await mount(page, count);

      // 1. The bound holds, whatever stands.
      const s = await shell(page);
      expect(s.row, 'the row takes more than its share').toBeLessThanOrEqual(s.window * MAX_SHARE + 1);
      expect(s.screen, 'nothing is left for the screen').toBeGreaterThanOrEqual(s.window * (1 - MAX_SHARE) - 2);

      // 2. The open state stands open — whole where there is room, a strip of
      //    itself where there is not, and reachable either way.
      expectOpenFindable(await openState(page, TITLES[0]), `${count} states`);

      // 3. The others are behind a line that is visible, big enough, named and focusable.
      const l = await line(page);
      expect(l, 'no line although more than one state stands — the others would be unfindable').not.toBeNull();
      expect(l!.inWindow, `the line itself is out of the window (${JSON.stringify(l)})`).toBe(true);
      expect(l!.height, 'the line is below the 44 px tap target (R5)').toBeGreaterThanOrEqual(44);
      expect(l!.outsideScroll, 'the line sits inside the scroll area — it could scroll away').toBe(true);
      expect(l!.focusable, 'the line cannot take focus — a keyboard-only person cannot reach the others').toBe(true);
      expect(l!.text, 'the line does not say how many stand').toContain(String(count - 1));
      for (const title of TITLES.slice(1, count)) {
        expect(l!.label, `the line does not name „${title}"`).toContain(title);
      }

      // 5. Nothing moves on its own (P13) — the row stands still without input.
      const before = await shell(page);
      await page.waitForTimeout(900);
      const after = await shell(page);
      expect(after.row, 'the row moved on its own').toBe(before.row);

      // 4. Opening the line shows every other state in full.
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5000 });
      for (const title of TITLES.slice(1, count)) {
        const inDialog = page.getByRole('dialog').getByText(title, { exact: true });
        await expect(inDialog, `„${title}" is not in the list behind the line`).toHaveCount(1);
        await inDialog.scrollIntoViewIfNeeded();
        await expect(inDialog, `„${title}" cannot be brought into the window`).toBeInViewport();
      }
    });
  }
}

test('no state — the row is really empty: 0 px, no padding, no edge, and it writes 0', async ({ page }) => {
  // Der eine Fall, der schlimmer wäre als der alte Stand: bliebe Polsterung,
  // ein Kartenrand oder der Haarstrich stehen, während nichts steht, schöbe die
  // Zeile jeden Bildschirm der App dauerhaft nach unten und verstellte jede
  // fest am Fenster hängende Fläche (0.1.79, „Empty means empty").
  await page.setViewportSize({ width: 1280, height: 720 });
  await mount(page, 0);
  const empty = await page.evaluate(() => {
    const row = document.querySelector<HTMLElement>('[data-banner-row]');
    if (!row) throw new Error('no banner row');
    const cs = getComputedStyle(row);
    const screen = document.querySelector<HTMLElement>('[data-fake-screen]');
    return {
      height: row.getBoundingClientRect().height,
      padding: [cs.paddingTop, cs.paddingBottom, cs.paddingLeft, cs.paddingRight],
      borderBottom: cs.borderBottomWidth,
      entries: document.querySelectorAll('[data-banner-entry]').length,
      more: document.querySelectorAll('[data-banner-more]').length,
      screen: screen ? screen.getBoundingClientRect().height : 0,
      variable: getComputedStyle(document.documentElement).getPropertyValue('--banner-row-bottom').trim(),
    };
  });
  expect(empty.height, 'the empty row takes height').toBe(0);
  expect(empty.padding, 'the empty row keeps padding').toEqual(['0px', '0px', '0px', '0px']);
  expect(empty.borderBottom, 'the empty row keeps its hairline').toBe('0px');
  expect(empty.entries + empty.more, 'something stands in the empty row').toBe(0);
  expect(empty.screen, 'the screen does not get the whole window').toBe(720);
  expect(empty.variable, 'the empty row still reports an edge — every fixed surface would move').toBe('');
});

test('the real app: two real states — the second one is findable through the line', async ({ page }) => {
  test.setTimeout(120_000);
  await seed(page);
  // 1. The shut latch — the background piece cannot be loaded.
  await page.route(PIECE, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByText(LOAD_TITLE, { exact: true })).toBeVisible({ timeout: BOOT_WAIT_MS });
  expect(await line(page), 'a line stands although only the latch notice is standing').toBeNull();

  // 2. The inbox connection runs without an ownership proof (S6) — the state the
  //    tester found hidden at 1280 × 720.
  const proofTitle = await page.evaluate(async () => {
    const state = await import('/src/app/lib/identity-proof-state.ts');
    state.noteAuthProven(false);
    const i18n = (await import('/src/i18n/i18n.ts')).default;
    return i18n.t('settings.proofMissingTitle') as string;
  });

  const l = await line(page);
  expect(l, 'the second real state raised no line — it would be unfindable').not.toBeNull();
  expect(l!.label, 'the line does not name the state behind it').toContain(proofTitle);
  expect(l!.focusable, 'the line cannot take focus').toBe(true);

  await page.keyboard.press('Enter');
  const inDialog = page.getByRole('dialog').getByText(proofTitle, { exact: true });
  await expect(inDialog, 'the hidden state is not in the list behind the line').toHaveCount(1);
  await expect(inDialog).toBeInViewport();
});

test('400 % zoom: the cut open state is announced as a named region, and the keyboard scrolls it', async ({ page }) => {
  // 1966bb: Vorher trug dieselbe Stelle nur `tabindex` und einen Namen. Im
  // Zugänglichkeits-Baum war das `role: generic` mit Namen — und ein Name an
  // `generic` wird nicht weitergegeben: die Sprachausgabe sagte weder, dass hier
  // ein Rollbereich ist, noch wie er heißt. Gemessen wird darum der BAUM, nicht
  // das Attribut im DOM.
  await page.setViewportSize({ width: 320, height: 256 });
  await mount(page, 1);

  const snapshot = await page.locator('[data-banner-row]').ariaSnapshot();
  expect(snapshot, `the scrollable strip is no named region — a screen reader learns nothing about it:\n${snapshot}`)
    .toMatch(/region "Nachrichten kommen gerade nicht an"/);
  // Der Text selbst bleibt EINMAL angesagt (die Ansage des Banners), nicht zweimal.
  expect((snapshot.match(/status/g) ?? []).length, 'a second live region announces the same text').toBeLessThanOrEqual(2);

  // Und die Tastatur-Hälfte, die vorher schon hielt, hält weiter: der Bereich ist
  // das erste anfahrbare Element, und er rollt bis an sein Ende.
  await page.keyboard.press('Tab');
  const focusedIsRegion = await page.evaluate(() =>
    document.activeElement === document.querySelector('[data-banner-scroll]'));
  expect(focusedIsRegion, 'the strip is not the first focusable element any more').toBe(true);
  const scrolled = await page.evaluate(() => {
    const area = document.querySelector<HTMLElement>('[data-banner-scroll]')!;
    return { start: area.scrollTop, max: area.scrollHeight - area.clientHeight };
  });
  expect(scrolled.start).toBe(0);
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => page.evaluate(() => document.querySelector<HTMLElement>('[data-banner-scroll]')!.scrollTop),
    { message: 'the arrow key does not scroll the strip' }).toBeGreaterThan(0);
  await page.keyboard.press('End');
  // Gerollt wird weich (`scroll-behavior`), also auf den Endstand warten statt
  // ihn im selben Augenblick abzulesen — sonst misst der Lauf die Animation.
  await expect.poll(async () => page.evaluate(() => document.querySelector<HTMLElement>('[data-banner-scroll]')!.scrollTop),
    { message: 'the keyboard does not scroll the strip to its end' }).toBeGreaterThanOrEqual(scrolled.max - 1);
});

for (const size of [{ name: '320 CSS px', width: 320, height: 640 }, { name: '1280 × 720', width: 1280, height: 720 }]) {
  test(`${size.name}: a label longer than the column breaks instead of overflowing`, async ({ page }) => {
    // 1966az: Die Form darf nicht am Wortlaut hängen. Die Aufschrift hier ist
    // länger als die Spalte breit ist — sie muss brechen, nicht überstehen und
    // nichts verschieben.
    await page.setViewportSize({ width: size.width, height: size.height });
    await mount(page, 1, { longLabel: true });

    const measured = await page.evaluate(() => {
      const entry = document.querySelector<HTMLElement>('[data-banner-entry]')!;
      const button = entry.querySelector<HTMLButtonElement>('button')!;
      const column = button.parentElement!.parentElement!;
      const b = button.getBoundingClientRect();
      const c = column.getBoundingClientRect();
      return {
        overflowsItself: button.scrollWidth > button.clientWidth + 1,
        widerThanColumn: b.width > c.width + 1,
        outsideColumn: b.right > c.right + 1 || b.left < c.left - 1,
        height: b.height,
        document: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(measured.overflowsItself, 'the label overflows its own button').toBe(false);
    expect(measured.widerThanColumn, 'the button is wider than the text column').toBe(false);
    expect(measured.outsideColumn, 'the button stands outside the text column').toBe(false);
    expect(measured.document, 'the row pushes the document wider than the window').toBeLessThanOrEqual(0);
    if (size.width === 320) {
      // Bei 320 px ist die Aufschrift länger als die Spalte: sie MUSS gebrochen
      // sein, sonst misst dieser Lauf nichts.
      expect(measured.height, 'the label did not break — the case is not reached').toBeGreaterThan(44);
    }
  });
}

test('an ordinary label is untouched — one line, 44 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await mount(page, 1);
  const height = await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-banner-entry] button')!.getBoundingClientRect().height);
  expect(Math.round(height), 'the ordinary label no longer looks as it did').toBe(44);
});
