import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Ziehen & Ablegen aus Eigenbau (`src/app/components/ui/DragDrop.tsx`).
 *
 * Der Baustein löst `@dnd-kit` ab (Eigenbau-Regel). Weil er die Reihenfolge der
 * Startseiten-Kacheln, der Haus-Kacheln, der Wetter-Werte, der Zeitblöcke und
 * der Kalender-Rangfolge trägt, wird hier das VERHALTEN eingeklagt, nicht der
 * Aufbau — an einer Miniatur-Liste mit festen Maßen (`drag-drop.mount.ts`).
 *
 * Geprüft wird:
 *   - Tastatur (EAA / WCAG 2.1.1): Griff fokussieren, Leertaste greift,
 *     Pfeiltasten verschieben, Leertaste legt ab — die Reihenfolge ändert sich
 *     wirklich. Escape bricht ab und lässt sie stehen.
 *   - Zeiger: ein Zug über eine Zeile hinweg sortiert um; ein Zug unter der
 *     Aktivierungs-Schwelle tut es NICHT (sonst wäre jeder Klick ein Zug).
 *   - Der Klick nach einem Zug wird verschluckt (die Kacheln sind selbst
 *     Knöpfe — ohne das würde jedes Verschieben die Kachel auch öffnen), ein
 *     reiner Klick ohne Zug kommt aber durch.
 *   - Freies Ziehen: das Ablege-Feld unter dem Chip wird gemeldet, die
 *     Hervorhebung sitzt am richtigen Feld, Escape bricht ab.
 *   - Screenreader-Zusagen am Griff: Rollen-Beschreibung + Bedien-Hinweis.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const ROW_HEIGHT = 60;

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    let m: typeof import('./drag-drop.mount');
    try {
      m = await import('/tests/drag-drop.mount.ts');
    } catch {
      m = await import('/tests/drag-drop.mount');
    }
    await m.mountDragDrop();
  });
  await page.waitForSelector('[data-testid="order"]');
}

const order = (page: Page) => page.getByTestId('order').innerText();
const clicks = (page: Page) => page.getByTestId('clicks').innerText();
/** Ansage-Region der ERSTEN Liste (der Aufbau hat zwei). */
const liveRegion = (page: Page) => page.locator('span[aria-live="assertive"]').first();

/** Mitte eines Elements im Fenster. */
async function centerOf(page: Page, testId: string): Promise<{ x: number; y: number }> {
  const box = await page.getByTestId(testId).boundingBox();
  if (!box) throw new Error(`kein Kasten für ${testId}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Zieht ein Element um `dy` px nach unten — in Schritten, wie ein echter Zeiger. */
async function dragBy(page: Page, testId: string, dy: number, opts: { release?: boolean } = {}): Promise<void> {
  const from = await centerOf(page, testId);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const steps = Math.max(4, Math.ceil(Math.abs(dy) / 10));
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(from.x, from.y + (dy * i) / steps);
  }
  if (opts.release !== false) await page.mouse.up();
}

test.describe('Ziehen & Ablegen (Eigenbau)', () => {
  test('Tastatur: greifen, verschieben, ablegen ändert die Reihenfolge', async ({ page }) => {
    await mount(page);
    expect(await order(page)).toBe('a,b,c,d');

    await page.getByTestId('grip-a').focus();
    await page.keyboard.press('Space');
    // Ansage der Live-Region muss die Ausgangs-Position nennen.
    await expect(liveRegion(page)).toContainText('Platz 1 von 4');

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(liveRegion(page)).toContainText('Platz 3 von 4');

    await page.keyboard.press('Space');
    expect(await order(page)).toBe('b,c,a,d');
    await expect(liveRegion(page)).toContainText('Abgelegt auf Platz 3 von 4');
  });

  test('Tastatur: Escape bricht ab, die Reihenfolge bleibt', async ({ page }) => {
    await mount(page);
    await page.getByTestId('grip-d').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    expect(await order(page)).toBe('a,b,c,d');
    await expect(liveRegion(page)).toContainText('abgebrochen');
  });

  test('Tastatur: über den Rand hinaus verschiebt nicht weiter', async ({ page }) => {
    await mount(page);
    await page.getByTestId('grip-a').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Space');
    expect(await order(page)).toBe('a,b,c,d');
  });

  test('Zeiger: Zug über zwei Zeilen sortiert um', async ({ page }) => {
    await mount(page);
    await dragBy(page, 'grip-a', ROW_HEIGHT * 2);
    expect(await order(page)).toBe('b,c,a,d');
  });

  test('Zeiger: Zug nach oben sortiert um', async ({ page }) => {
    await mount(page);
    await dragBy(page, 'grip-d', -ROW_HEIGHT * 3);
    expect(await order(page)).toBe('d,a,b,c');
  });

  test('Zeiger: unter der Aktivierungs-Schwelle passiert nichts', async ({ page }) => {
    await mount(page);
    await dragBy(page, 'grip-a', 4);
    expect(await order(page)).toBe('a,b,c,d');
  });

  test('Kachel: reiner Klick kommt durch, ein Zug verschluckt ihn', async ({ page }) => {
    await mount(page);
    // Die ganze Kachel ist der Griff und enthält selbst einen Knopf — so sind
    // die Haus-Kacheln gebaut. Ein reiner Klick muss den Knopf auslösen …
    await page.getByTestId('tileopen-b').click();
    expect(await clicks(page)).toBe('b');

    // … ein Zug darf ihn NICHT auslösen, sondern nur umsortieren.
    await dragBy(page, 'tileopen-a', ROW_HEIGHT * 2);
    expect(await page.getByTestId('tileorder').innerText()).toBe('b,c,a,d');
    expect(await clicks(page)).toBe('b');
  });

  test('Kachel: Tastatur greift nur am Griff, nicht am Knopf darin', async ({ page }) => {
    await mount(page);
    // Leertaste auf dem Knopf INNERHALB der Kachel löst den Knopf aus und
    // startet KEINEN Zug (sonst liefe beides gleichzeitig).
    await page.getByTestId('tileopen-c').focus();
    await page.keyboard.press('Space');
    expect(await clicks(page)).toBe('c');
    expect(await page.getByTestId('tileorder').innerText()).toBe('a,b,c,d');

    // Auf der Kachel selbst greift sie sehr wohl.
    await page.getByTestId('tile-a').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');
    expect(await page.getByTestId('tileorder').innerText()).toBe('b,a,c,d');
    expect(await clicks(page)).toBe('c');
  });

  test('Freies Ziehen: das Feld unter dem Chip wird gemeldet', async ({ page }) => {
    await mount(page);
    const zone = await centerOf(page, 'zone-2');
    const chip = await centerOf(page, 'chip');
    await page.mouse.move(chip.x, chip.y);
    await page.mouse.down();
    await page.mouse.move(chip.x + 20, chip.y + 10);
    await page.mouse.move(zone.x, zone.y, { steps: 8 });
    await expect(page.getByTestId('zone-2')).toHaveAttribute('data-over', 'yes');
    await expect(page.getByTestId('preview')).toBeVisible();
    await page.mouse.up();
    await expect(page.getByTestId('lastdrop')).toHaveText('chip->2');
  });

  test('Freies Ziehen: Escape bricht ab', async ({ page }) => {
    await mount(page);
    const zone = await centerOf(page, 'zone-1');
    const chip = await centerOf(page, 'chip');
    await page.mouse.move(chip.x, chip.y);
    await page.mouse.down();
    await page.mouse.move(zone.x, zone.y, { steps: 8 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('lastdrop')).toHaveText('abgebrochen');
    await page.mouse.up();
  });

  test('Griff trägt die Screenreader-Zusagen', async ({ page }) => {
    await mount(page);
    const grip = page.getByTestId('grip-a');
    await expect(grip).toHaveAttribute('aria-roledescription', 'verschiebbar');
    const describedBy = await grip.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    // `React.useId()` liefert IDs mit Doppelpunkten — als CSS-Selektor nicht
    // brauchbar, darum über das Attribut greifen.
    await expect(page.locator(`[id="${describedBy}"]`)).toContainText('Pfeiltasten');
    // EAA: Griff mindestens 44×44 px.
    const box = await stableBoundingBox(grip);
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  });
});
