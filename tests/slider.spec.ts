import { test, expect, type Page, type Locator } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Der Regler aus `0 App Module.md` 0.1.45 — der EINE Schieber der App
 * (`src/app/components/Slider.tsx`).
 *
 * Warum es diesen Test gibt: Der Baustein ersetzt das native
 * `<input type="range">`, und damit übernimmt er alles, was der Browser sonst
 * mitbrachte — Tastatur, Rasten, Screenreader-Ansage, Antipp-Größe. Am Code
 * sieht man nicht, ob das im echten DOM auch greift.
 *
 * Geprüft wird am gerenderten Baustein:
 *   - KEIN natives `<input type="range">`                                   → 0.1.45
 *   - Tastatur: Pfeile eine Raste, Bild-auf/-ab ein Zehntel, Pos1/Ende ans
 *     Spannen-Ende — und die Werte rasten wirklich                          → WCAG 2.1.1
 *   - fortlaufend melden, aber erst am Ende festschreiben (Taste gehalten =
 *     ein Festschreiben, ein Zug = ein Festschreiben)
 *   - Antippen der Spur springt dorthin, Ziehen folgt dem Zeiger
 *   - der Wert steht sichtbar daneben UND als `aria-valuetext` — derselbe Text  → 0.3
 *   - Name aus sichtbarer Beschriftung bzw. `ariaLabel`                      → WCAG 4.1.2
 *   - Greif-Zeile ≥ 44×44 px, Fokus sichtbar                                → EAA
 *   - gesperrt: `aria-disabled`, und es passiert wirklich nichts
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#slider-test-host';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/slider.mount.ts');
    await m.mountSlider();
  });
  await page.locator(HOST).getByRole('slider', { name: 'Tempo' }).waitFor();
}

async function fired(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/slider.mount.ts');
    return m.readFired();
  });
}

async function clearFired(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const m = await import('/tests/slider.mount.ts');
    m.clearFired();
  });
}

const tempo = (page: Page) => page.locator(HOST).getByRole('slider', { name: 'Tempo' });

/** Die sichtbare Spur im Regler — sie, nicht die Greif-Zeile, trägt die Rechnung. */
const track = (slider: Locator) => slider.locator('div').first();

/** Wert an einem Anteil der Spur antippen (0 = Anfang, 1 = Ende). */
async function tapTrack(page: Page, slider: Locator, ratio: number): Promise<void> {
  const box = await track(slider).boundingBox();
  if (!box) throw new Error('Spur nicht messbar');
  await page.mouse.click(box.x + box.width * ratio, box.y + box.height / 2);
}

test.describe('Regler (0.1.45)', () => {
  test('kein natives Range-Feld — der Baustein baut selbst', async ({ page }) => {
    await mount(page);
    await expect(page.locator(`${HOST} input[type="range"]`)).toHaveCount(0);
    // Und er ist trotzdem als Regler ansprechbar.
    await expect(page.locator(HOST).getByRole('slider')).toHaveCount(3);
  });

  test('Tastatur bewegt in Rasten, großen Schritten und ans Spannen-Ende', async ({ page }) => {
    await mount(page);
    const s = tempo(page);
    await s.focus();

    await page.keyboard.press('ArrowRight');
    await expect(s).toHaveAttribute('aria-valuenow', '25'); // 20 + Raste 5
    await page.keyboard.press('ArrowUp');
    await expect(s).toHaveAttribute('aria-valuenow', '30');
    await page.keyboard.press('ArrowLeft');
    await expect(s).toHaveAttribute('aria-valuenow', '25');
    await page.keyboard.press('ArrowDown');
    await expect(s).toHaveAttribute('aria-valuenow', '20');

    await page.keyboard.press('PageUp');
    await expect(s).toHaveAttribute('aria-valuenow', '30'); // ein Zehntel der Spanne
    await page.keyboard.press('PageDown');
    await expect(s).toHaveAttribute('aria-valuenow', '20');

    await page.keyboard.press('End');
    await expect(s).toHaveAttribute('aria-valuenow', '100');
    // Am Ende bleibt er stehen, statt über die Spanne hinauszulaufen.
    await page.keyboard.press('ArrowRight');
    await expect(s).toHaveAttribute('aria-valuenow', '100');

    await page.keyboard.press('Home');
    await expect(s).toHaveAttribute('aria-valuenow', '0');
    await page.keyboard.press('ArrowLeft');
    await expect(s).toHaveAttribute('aria-valuenow', '0');
  });

  test('gehaltene Taste meldet fortlaufend, schreibt aber erst beim Loslassen fest', async ({
    page,
  }) => {
    await mount(page);
    const s = tempo(page);
    await s.focus();
    await clearFired(page);

    await page.keyboard.down('ArrowRight');
    await expect(s).toHaveAttribute('aria-valuenow', '25');
    // Solange die Taste unten ist: gemeldet ja, festgeschrieben nein.
    expect(await fired(page)).toEqual(['wert:25']);

    await page.keyboard.up('ArrowRight');
    expect(await fired(page)).toEqual(['wert:25', 'fest:25']);

    // Ohne Änderung wird auch nichts festgeschrieben (Ende ist schon Ende).
    await page.keyboard.press('End');
    await clearFired(page);
    await page.keyboard.press('End');
    expect(await fired(page)).toEqual([]);
  });

  test('Antippen der Spur springt dorthin und rastet', async ({ page }) => {
    await mount(page);
    const s = tempo(page);

    await tapTrack(page, s, 0.5);
    await expect(s).toHaveAttribute('aria-valuenow', '50');

    // Zwischen zwei Rasten getippt → auf die nächste gezogen (nicht stufenlos).
    await tapTrack(page, s, 0.72);
    await expect(s).toHaveAttribute('aria-valuenow', '70');

    await tapTrack(page, s, 0);
    await expect(s).toHaveAttribute('aria-valuenow', '0');
    await tapTrack(page, s, 1);
    await expect(s).toHaveAttribute('aria-valuenow', '100');
  });

  test('Ziehen folgt dem Zeiger und schreibt genau einmal fest', async ({ page }) => {
    await mount(page);
    const s = tempo(page);
    const box = await track(s).boundingBox();
    if (!box) throw new Error('Spur nicht messbar');
    const y = box.y + box.height / 2;
    await clearFired(page);

    await page.mouse.move(box.x + box.width * 0.2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, y, { steps: 8 });
    await expect(s).toHaveAttribute('aria-valuenow', '80');

    const waehrendZug = await fired(page);
    expect(waehrendZug.filter((e) => e.startsWith('wert:')).length).toBeGreaterThan(1);
    expect(waehrendZug.filter((e) => e.startsWith('fest:'))).toEqual([]);

    await page.mouse.up();
    expect((await fired(page)).filter((e) => e.startsWith('fest:'))).toEqual(['fest:80']);
  });

  test('der Wert steht sichtbar daneben und in der Sprachausgabe — derselbe Text', async ({
    page,
  }) => {
    await mount(page);
    const s = tempo(page);
    await expect(s).toHaveAttribute('aria-valuetext', '20 MB pro Sekunde');
    await expect(page.locator(HOST)).toContainText('20 MB pro Sekunde');

    // Das benannte Ende steht ausgeschrieben da, nicht nur als Griff-Position.
    await s.focus();
    await page.keyboard.press('End');
    await expect(s).toHaveAttribute('aria-valuetext', 'Unbegrenzt');
    await expect(page.locator(HOST)).toContainText('Unbegrenzt');

    // Spanne und Stand sind maschinenlesbar.
    await expect(s).toHaveAttribute('aria-valuemin', '0');
    await expect(s).toHaveAttribute('aria-valuemax', '100');
  });

  test('Name: sichtbare Beschriftung oder ariaLabel', async ({ page }) => {
    await mount(page);
    await expect(page.locator(HOST).getByRole('slider', { name: 'Tempo' })).toHaveCount(1);
    await expect(page.locator(HOST).getByRole('slider', { name: 'Lautstärke' })).toHaveCount(1);
  });

  test('Greif-Zeile ist ≥ 44×44 px und der Fokus sichtbar', async ({ page }) => {
    await mount(page);
    const s = tempo(page);

    const box = await stableBoundingBox(s);
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.width).toBeGreaterThanOrEqual(44);

    const ringVorher = await s.evaluate((el) => getComputedStyle(el).boxShadow);
    await s.focus();
    const ringNachher = await s.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(ringNachher).not.toBe(ringVorher);
  });

  test('gesperrt: angesagt und wirklich unbeweglich', async ({ page }) => {
    await mount(page);
    const s = page.locator(HOST).getByRole('slider', { name: 'Gesperrt' });
    await expect(s).toHaveAttribute('aria-disabled', 'true');
    await clearFired(page);

    await tapTrack(page, s, 0.9);
    await s.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('End');

    await expect(s).toHaveAttribute('aria-valuenow', '3');
    expect(await fired(page)).toEqual([]);
  });
});
