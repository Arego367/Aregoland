import { test, expect, type Page } from '@playwright/test';

/**
 * „Aufgabe erstellen" (bis 4390 „Speichern") im Aufgaben-Editor bleibt unter
 * einer Banner-Zeile erreichbar (3576al, card 5 P103).
 *
 * Seit 3694 ist der Editor eine eigene Seite, „Speichern" steht in der festen
 * Leiste unten, AUSSERHALB der Rollfläche: zwischen dem Knopf und dem Fenster
 * liegt keine Rollfläche mehr, und er steht ohne Rollen ganz im Fenster,
 * unter dem Banner.
 *
 * Im Test-App stand das Banner „Testumgebung · Kind" über dem Blatt, und der
 * Editor trug in sich eine zweite Rollfläche mit festen 90vh — ohne Banner und
 * Tastatur abzuziehen, wie es der Deckel des Blatts tut. „Speichern" lag unter
 * dem Rand, und ein Wischen am Galaxy brachte es nicht herauf. Gemessen wird:
 * zwischen „Speichern" und dem Blatt gibt es genau EINE Rollfläche, und an
 * deren Ende steht der Knopf ganz im Fenster.
 *
 * Fälle: `task-color-none.mount.ts` (der echte Editor, neue Aufgabe).
 */

const MOUNT = '/tests/task-color-none.mount.ts';

test.use({ viewport: { width: 384, height: 832 }, hasTouch: true, isMobile: true });

async function mount(page: Page, banner: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ({ modul, b }) => {
    document.documentElement.style.setProperty('--banner-row-bottom', b);
    const m = (await import(modul)) as { mountCase: (id: string, dark: boolean) => Promise<void> };
    await m.mountCase('neu', false);
  }, { modul: MOUNT, b: banner });
  await expect(page.getByRole('button', { name: 'Aufgabe erstellen' })).toBeAttached({ timeout: 10_000 });
  await page.waitForTimeout(300);
}

/** Scroll areas from „Speichern" up, each rolled to its end; the button's place then. */
function measure(page: Page) {
  return page.evaluate(() => {
    const save = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Aufgabe erstellen')!;
    let scrollers = 0;
    for (let el = save.parentElement; el; el = el.parentElement) {
      const y = getComputedStyle(el).overflowY;
      if ((y === 'auto' || y === 'scroll') && el !== document.documentElement && el !== document.body) {
        scrollers++;
        el.scrollTop = el.scrollHeight;
      }
    }
    const r = save.getBoundingClientRect();
    return { scrollers, top: r.top, bottom: r.bottom, height: window.innerHeight };
  });
}

for (const banner of ['0px', '213px']) {
  test(`Aufgabe erstellen reachable with a ${banner} banner row`, async ({ page }) => {
    await mount(page, banner);
    const m = await measure(page);
    expect(m.scrollers).toBe(0);
    expect(m.top).toBeGreaterThanOrEqual(Number.parseInt(banner, 10));
    expect(m.bottom).toBeLessThanOrEqual(m.height);
  });
}
