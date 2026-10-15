import { test, expect, type Page } from '@playwright/test';

/**
 * Der Weg zurück (2757, `0 App Module.md` 0.1.72, Entwurf `Weg-zurueck-1927.html`)
 * an der echt gerenderten Oberfläche.
 *
 * Warum es diesen Test gibt: bis hierher hieß der einzige Weg zurück „Code dieses
 * Geräts zeigen" und brauchte ein zweites Gerät zum Scannen (gemessen 1708p).
 * Die Karte muss sagen, was festgehalten wird, und „Holen" muss dieselbe Frage
 * öffnen — mit genau den drei Unterschieden der Karte 0.1.72.
 *
 * Geprüft wird:
 *   - die Karte steht nur, solange die Wahl etwas festhält
 *   - je Zeile ihr Zustand: ganz / ab einem Alter / wird geholt — keine Mengen
 *   - am Fuß, welche Geschwister sich gerade melden; „Holen" nie gesperrt
 *   - der zweite Eingang: wegtippbar, Abbrechen ändert nichts, nur festgehaltene
 *     Zeilen, keine Stufe enger als die geltende
 *   - Holen ersetzt die Wahl, die Zeile wechselt auf „wird geholt" und die Karte
 *     räumt sich selbst auf, sobald es angekommen ist
 */

type MountOptions = Parameters<typeof import('./held-back-card.mount')['mountHeldBack']>[0];

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    const m = await import('/tests/held-back-card.mount.ts');
    await m.mountHeldBack(o);
  }, opts);
}

async function state(page: Page) {
  return page.evaluate(async () => (await import('/tests/held-back-card.mount.ts')).readState());
}

const host = (page: Page) => page.locator('#held-back-host');

test.describe('Was beim Verbinden draußen blieb', () => {
  test('die Karte sagt, was festgehalten wird, und wer sich meldet', async ({ page }) => {
    await mount(page, { siblings: ['Altes Handy', 'Tablet Küche'] });
    const card = host(page);
    await expect(card.getByText('Beim Verbinden zurückgelassen')).toBeVisible();
    // Kalender blieb angehakt, mit 30 Tagen — der Rest stand ganz draußen.
    await expect(card.locator('li', { hasText: 'Kalender' })).toContainText('älter als 30 Tage');
    await expect(card.locator('li', { hasText: 'Tagebuch' })).toContainText('alles von vorher');
    await expect(card.locator('li', { hasText: 'Kreise' })).toContainText('alles von vorher');
    // Keine Mengen.
    await expect(card.getByText(/Einträge/)).toHaveCount(0);
    await expect(card.getByText('Altes Handy und Tablet Küche melden sich')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Holen' })).toBeEnabled();
  });

  test('niemand meldet sich: Holen bleibt offen', async ({ page }) => {
    await mount(page, { siblings: [] });
    await expect(host(page).getByText('Gerade meldet sich kein Gerät')).toBeVisible();
    await expect(host(page).getByRole('button', { name: 'Holen' })).toBeEnabled();
  });

  test('hält die Wahl nichts fest, steht keine Karte', async ({ page }) => {
    await mount(page, {
      siblings: ['Altes Handy'],
      groups: ['people', 'chats', 'calendar', 'tasks', 'diary', 'passwords', 'money', 'cloud', 'world', 'circles', 'other'],
      days: null,
    });
    await expect(host(page).getByText('Beim Verbinden zurückgelassen')).toHaveCount(0);
  });

  test('zweiter Eingang: wegtippbar, Abbrechen ändert nichts', async ({ page }) => {
    await mount(page, { siblings: ['Altes Handy'] });
    const before = await state(page);
    await host(page).getByRole('button', { name: 'Holen' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Was soll noch kommen?' })).toBeVisible();
    await expect(dialog.getByText('1 anderes Gerät hat Daten für dich.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await state(page)).toEqual(before);

    await host(page).getByRole('button', { name: 'Holen' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await state(page)).toEqual(before);
  });

  test('zweiter Eingang: nur Festgehaltenes, keine engere Stufe', async ({ page }) => {
    await mount(page, { siblings: ['Altes Handy'], groups: ['people', 'chats', 'calendar', 'tasks', 'money', 'cloud', 'world', 'other'] });
    await host(page).getByRole('button', { name: 'Holen' }).click();
    const dialog = page.getByRole('dialog');
    // Mit 30 Tagen in Kraft hält jede Zeile etwas fest; Grundlagen stehen nie da.
    await expect(dialog.getByRole('switch', { name: 'Tagebuch' })).toBeVisible();
    await expect(dialog.getByRole('switch', { name: 'Kreise', exact: true })).toBeVisible();
    await expect(dialog.getByRole('radio', { name: '7 Tage' })).toHaveCount(0);
    await expect(dialog.getByRole('radio', { name: '30 Tage' })).toBeChecked();
    await expect(dialog.getByRole('radio', { name: 'Alles' })).toBeVisible();
    await expect(dialog.getByText(/kommen immer mit/)).toHaveCount(0);
    await expect(dialog.getByText(/Einträge/)).toHaveCount(0);
  });

  test('„Alles" in Kraft: die Zeitraum-Reihe fällt samt Überschrift weg', async ({ page }) => {
    await mount(page, { siblings: [], groups: ['people', 'chats'], days: null });
    await expect(host(page).locator('li')).toHaveCount(9);
    await host(page).getByRole('button', { name: 'Holen' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Wie weit zurück?')).toHaveCount(0);
    await expect(dialog.getByRole('radio')).toHaveCount(0);
    // Menschen und Chats liegen ganz hier — sie gehören nicht in die Frage.
    await expect(dialog.getByRole('switch', { name: 'Menschen' })).toHaveCount(0);
  });

  test('Holen: die Zeile ist unterwegs, danach räumt die Karte sich auf', async ({ page }) => {
    await mount(page, { siblings: ['Altes Handy'], groups: ['people', 'chats', 'calendar', 'tasks', 'passwords', 'money', 'cloud', 'world', 'circles', 'other'], days: null });
    // Nur das Tagebuch blieb draußen.
    await expect(host(page).locator('li')).toHaveCount(1);
    await host(page).getByRole('button', { name: 'Holen' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Zurückholen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await expect(host(page).locator('li', { hasText: 'Tagebuch' })).toContainText('wird geholt');
    const s = await state(page);
    expect(s.phase).toBe('chosen');
    expect(s.groups).toContain('diary');
    expect(s.fetching).toEqual(['diary']);
    // Jedes Geschwister wird wieder „seit nie" gefragt — auch eines, das gerade fehlt.
    expect(s.peerSeq).toBeNull();

    await page.evaluate(async () => (await import('/tests/held-back-card.mount.ts')).answerArrives());
    await expect(host(page).getByText('Beim Verbinden zurückgelassen')).toHaveCount(0);
  });

  test('0.1.71 auf der Teilmenge: kein Ton doppelt nebeneinander, wo es anders geht', async ({ page }) => {
    // Übrig: Menschen (pink), Tagebuch (pink), Taschengeld (grün) — in der
    // Reihenfolge der Frage stünden die beiden pinken nebeneinander.
    await mount(page, { siblings: [], groups: ['chats', 'calendar', 'tasks', 'passwords', 'cloud', 'world', 'circles', 'other'], days: null });
    const titles = await host(page).locator('li .text-sm').allTextContents();
    expect(titles).toEqual(['Menschen', 'Taschengeld', 'Tagebuch']);
  });

  test('EAA: Tap-Ziele und Zeilenhöhe', async ({ page }) => {
    await mount(page, { siblings: ['Altes Handy'] });
    const problems = await page.evaluate(() => {
      const out: string[] = [];
      const card = document.getElementById('held-back-host')!;
      for (const el of Array.from(card.querySelectorAll('button'))) {
        const r = el.getBoundingClientRect();
        if (r.width < 44 || r.height < 44) out.push(`Knopf zu klein: ${el.textContent}`);
      }
      for (const li of Array.from(card.querySelectorAll('li'))) {
        if (li.getBoundingClientRect().height < 44) out.push(`Zeile zu niedrig: ${li.textContent}`);
      }
      return out;
    });
    expect(problems).toEqual([]);
  });
});
