import { test, expect, type Page } from '@playwright/test';

/**
 * Der Bewegungs-Baustein (`ui/motion.tsx`, Eigenbau seit 991b — löst das
 * `motion`-Paket ab).
 *
 * Warum es diesen Test gibt: Bewegung ist die eine Sache, die man am Quelltext
 * NICHT sieht. Ob ein Element wirklich erst nach seiner Ausblend-Bewegung
 * verschwindet, ob es zwischendurch zurück auf seinen Ruhewert springt, ob eine
 * Höhe von 0 nach „so hoch wie der Inhalt" fährt — das entscheidet sich im
 * echten Browser, Bild für Bild. Ein grüner Typcheck sagt darüber nichts.
 *
 * Der wichtigste Fall steht als eigener Test drin: ein Kind, das BLEIBT und nur
 * seinen Inhalt ändert. Genau das war beim Bauen kaputt (AnimatePresence hielt
 * die alte Fassung fest, weil der Schlüssel gleich blieb) — im Anruf-Overlay
 * blieb der Mikrofon-Knopf danach auf seiner alten Beschriftung stehen. Nichts
 * daran ist eine Bewegung; auffallen konnte es trotzdem nur hier.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#motion-test-host';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/motion.mount.ts');
    await m.mountMotion();
  });
  await page.locator(HOST).waitFor();
}

async function call(page: Page, fn: string, arg?: unknown): Promise<void> {
  await page.evaluate(
    async ([name, value]) => {
      const m = (await import('/tests/motion.mount.ts')) as Record<string, (v?: unknown) => void>;
      m[name as string](value);
    },
    [fn, arg] as const,
  );
}

/** Deckkraft und senkrechte Verschiebung, wie sie GERADE gezeichnet werden. */
async function drawnAt(page: Page, testId: string): Promise<{ opacity: number; y: number }> {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!el) return { opacity: -1, y: 0 };
    const style = getComputedStyle(el);
    const matrix = new DOMMatrixReadOnly(style.transform === 'none' ? '' : style.transform);
    return { opacity: Number(style.opacity), y: matrix.m42 };
  }, testId);
}

test.describe('Bewegungen (Eigenbau, ui/motion)', () => {
  test('Einblenden: startet auf dem Anfangswert und landet auf dem Ruhewert', async ({ page }) => {
    await mount(page);
    // Kurz nach dem Aufbau ist die Bewegung noch unterwegs: nicht voll da,
    // und noch nach oben versetzt (initial y: -80).
    await call(page, 'showFade', false);
    await call(page, 'showFade', true);
    await page.waitForTimeout(60);
    const unterwegs = await drawnAt(page, 'fade');
    expect(unterwegs.opacity).toBeLessThan(1);
    expect(unterwegs.y).toBeLessThan(-1);

    // Und danach steht es auf dem Ruhewert.
    await expect
      .poll(async () => (await drawnAt(page, 'fade')).opacity, { timeout: 3000 })
      .toBe(1);
    expect(Math.abs((await drawnAt(page, 'fade')).y)).toBeLessThan(1);
  });

  test('Ausblenden: das Element bleibt stehen, bis seine Bewegung durch ist', async ({ page }) => {
    await mount(page);
    await expect(page.getByTestId('fade')).toBeVisible();

    await call(page, 'showFade', false);
    // Mitten im Ausblenden ist es NOCH da — das ist der ganze Sinn von
    // AnimatePresence. Ohne die Wartelogik wäre es sofort aus dem DOM.
    await page.waitForTimeout(120);
    await expect(page.getByTestId('fade')).toBeVisible();
    const unterwegs = await drawnAt(page, 'fade');
    expect(unterwegs.opacity).toBeLessThan(1);

    // Danach ist es wirklich weg (nicht nur unsichtbar).
    await expect(page.getByTestId('fade')).toHaveCount(0, { timeout: 3000 });
  });

  test('Aufklappen: die Höhe fährt von 0 auf die gemessene Inhaltshöhe', async ({ page }) => {
    await mount(page);
    await call(page, 'showPanel', true);
    await page.waitForTimeout(80);
    const unterwegs = await page.getByTestId('panel').boundingBox();
    expect(unterwegs!.height).toBeGreaterThan(0);
    expect(unterwegs!.height).toBeLessThan(120);

    // Am Ende steht die volle Inhaltshöhe da — und zwar als „auto", damit ein
    // wachsender Inhalt nicht an einer eingefrorenen Zahl abgeschnitten wird.
    await expect
      .poll(async () => Math.round((await page.getByTestId('panel').boundingBox())!.height), {
        timeout: 3000,
      })
      .toBe(120);
    const inlineHoehe = await page
      .getByTestId('panel')
      .evaluate((el) => (el as HTMLElement).style.height);
    expect(inlineHoehe).toBe('');
  });

  test('Umschalten mit „wait": das Neue kommt erst, wenn das Alte durch ist', async ({ page }) => {
    await mount(page);
    await expect(page.getByTestId('seite-eins')).toBeVisible();

    await call(page, 'swapTo', 'zwei');
    await page.waitForTimeout(120);
    // Solange die alte Seite ausblendet, ist die neue noch nicht aufgebaut.
    await expect(page.getByTestId('seite-eins')).toBeVisible();
    await expect(page.getByTestId('seite-zwei')).toHaveCount(0);

    await expect(page.getByTestId('seite-zwei')).toBeVisible({ timeout: 3000 });
    await expect(page.getByTestId('seite-eins')).toHaveCount(0);
  });

  test('ein Kind, das bleibt, zeigt seinen frischen Inhalt', async ({ page }) => {
    await mount(page);
    await expect(page.getByTestId('live').getByRole('button')).toHaveText('erster Text');

    await call(page, 'setLiveLabel', 'zweiter Text');
    // Kein Warten auf eine Bewegung: hier bewegt sich nichts, der Text muss
    // sofort stehen. Genau das ging beim Bauen verloren.
    await expect(page.getByTestId('live').getByRole('button')).toHaveText('zweiter Text');
    await expect(page.getByTestId('live').getByLabel('zweiter Text')).toBeVisible();
  });

  test('ein Kind, das geht, blendet mit seinem LETZTEN Inhalt aus', async ({ page }) => {
    // 2958im (4:P43): the hiding call control bar faded out showing the
    // buttons it had when the overlay opened (incoming call), not the in-call
    // buttons it showed a moment before.
    await mount(page);
    await expect(page.getByTestId('labelled').getByRole('button')).toHaveText('erster Text');
    await call(page, 'setLiveLabel', 'zweiter Text');
    await expect(page.getByTestId('labelled').getByRole('button')).toHaveText('zweiter Text');

    await call(page, 'showLabelled', false);
    await page.waitForTimeout(100);
    // Mid fade-out: still there, and still the latest text.
    await expect(page.getByTestId('labelled')).toHaveCount(1);
    expect(await page.getByTestId('labelled').getByRole('button').textContent()).toBe('zweiter Text');
    await expect(page.getByTestId('labelled')).toHaveCount(0, { timeout: 3000 });
  });

  test('Anfassen drückt den Knopf und löst trotzdem aus', async ({ page }) => {
    await mount(page);
    await expect
      .poll(async () => (await drawnAt(page, 'tap')).opacity, { timeout: 3000 })
      .toBe(1);

    await page.getByTestId('tap').click();
    expect(
      await page.evaluate(async () => {
        const m = await import('/tests/motion.mount.ts');
        return m.readFired();
      }),
    ).toEqual(['getippt']);
  });

  test('„weniger Bewegung": kein Verschieben, kein Zoomen — der Wert steht sofort', async ({
    page,
  }) => {
    await mount(page);
    await call(page, 'setReducedMotion', true);
    await expect(page.getByTestId('reduced')).toHaveText('ja');

    await call(page, 'showFade', false);
    await expect(page.getByTestId('fade')).toHaveCount(0, { timeout: 3000 });
    await call(page, 'showFade', true);

    // Sofort nach dem Aufbau: nicht verschoben (y bleibt 0), obwohl `initial`
    // ein y: -80 vorgibt. Die Deckkraft darf weiter überblenden — sie löst
    // keine Schwindel-Reize aus, das Verschieben schon.
    await page.waitForTimeout(60);
    const gezeichnet = await drawnAt(page, 'fade');
    expect(Math.abs(gezeichnet.y)).toBeLessThan(1);
  });

  test('der Schalter der App wirkt auch ohne System-Einstellung', async ({ page }) => {
    await mount(page);
    // Das System sagt hier nichts (kein reduce-Medium) — trotzdem greift der
    // eigene Schalter der App. Eine reine matchMedia-Abfrage sähe das nicht.
    await expect(page.getByTestId('reduced')).toHaveText('nein');
    await call(page, 'setReducedMotion', true);
    await expect(page.getByTestId('reduced')).toHaveText('ja');
    await call(page, 'setReducedMotion', false);
    await expect(page.getByTestId('reduced')).toHaveText('nein');
  });
});
