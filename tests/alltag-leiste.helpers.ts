import type { Page } from '@playwright/test';

/**
 * Helfer für die Alltag-Leiste seit 4111 (Blatt Alltag-Einzeile-4111): EINE
 * Zeile mit Symbol-Reitern · „Heute" · Datum (‹ › nur, wo sie passen, 4927o). Geblättert
 * wird mit dem Wisch über den Inhalt (5.68) — hier als echte Touch-Kette
 * (`touchstart` → `touchmove` → `touchend`), denselben Weg, den der Finger
 * nimmt; `SwipeArea` hört auf nichts anderes.
 */

/** Das Datum in der Leiste — seit 4927 die längste Stufe, die passt („Mittwoch, 18. November 2026" … „18.11."). */
export async function leistenDatum(page: Page): Promise<string> {
  return ((await page.locator('[data-bar-date]').first().innerText()) ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Ein Wisch über die Inhaltsfläche: `1` = vor (nach links streichen), `-1` =
 * zurück. Aufgesetzt wird 160 px unter der Leiste, in der Mitte der Breite.
 */
export async function wischen(page: Page, dir: -1 | 1): Promise<void> {
  const vorher = await leistenDatum(page);
  await page.evaluate((dir) => {
    const bar = document.querySelector('[data-bar-date]')!.closest('div:has(> [role="tablist"])')!;
    const r = bar.getBoundingClientRect();
    const y = r.bottom + 160;
    const x0 = window.innerWidth / 2 + dir * 90;
    const x1 = window.innerWidth / 2 - dir * 90;
    const target = document.elementFromPoint(window.innerWidth / 2, y)!;
    const touch = (x: number) => new Touch({ identifier: 7, target, clientX: x, clientY: y });
    const fire = (type: string, x: number, on: EventTarget) => {
      const t = touch(x);
      const ended = type === 'touchend';
      on.dispatchEvent(new TouchEvent(type, {
        bubbles: true, cancelable: true,
        touches: ended ? [] : [t], targetTouches: ended ? [] : [t], changedTouches: [t],
      }));
    };
    fire('touchstart', x0, target);
    for (let i = 1; i <= 6; i++) fire('touchmove', x0 + ((x1 - x0) * i) / 6, target);
    fire('touchend', x1, target);
  }, dir);
  // Der Schritt ist ein React-Render — warten, bis die Leiste ihn zeigt.
  await page.waitForFunction(
    (vorher) => (document.querySelector('[data-bar-date]')?.textContent ?? '').replace(/\s+/g, ' ').trim() !== vorher,
    vorher,
    { timeout: 5_000 },
  ).catch(() => { /* der Aufrufer prüft selbst, ob sich etwas bewegt hat */ });
}
