import { test, expect, type Page } from '@playwright/test';

/**
 * Der Verwalter bestimmt nur über gemeinsame Häuser (Deckblatt 1774).
 *
 * Gemessen hatte der Prüfer: der Familien-Reiter bot die EIGENEN Häuser des
 * Verwalters an, ihre Kennungen gingen ans Kind, und das Kind filterte seine
 * Häuser dadurch — Schulklasse und Verein, in denen nur das Kind ist, fielen
 * beim ersten Tipp aus seinem Kalender. „Alle auswählen" schickte wieder die
 * Liste statt „keine Auswahl".
 *
 * Hier am echt gerenderten Bauteil:
 *  1. Der Reiter bietet nur das Haus an, in dem beide sind, und sagt, dass es
 *     ein Ausschnitt ist; ohne gemeinsames Haus sagt er genau das.
 *  2. Alles ausgewählt → keine Liste im Spiegel; eins weg → Liste.
 *  3. Der Kalender des Kindes in der Verfassung der Messung zeigt beide Termine
 *     wieder; die Gegenprobe mit der Verwalterin in der Schulklasse blendet
 *     genau diesen aus.
 *  4. Der Grund steht dort, wo Termine fehlen (P14): im Kalender nennt der
 *     Hinweis das ausgeblendete Haus und wer es wieder einblenden kann — und
 *     fehlt, wenn nichts fehlt. In den Einstellungen behauptet eine leere Liste
 *     nicht mehr „Keine Haus-Termine", wenn nur der Filter sie leert.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const MOUNT = '/tests/kalender-verwalter-ausschnitt.mount.ts';
const HOST = '#kalender-ausschnitt-host';

type Mod = Record<string, (...a: unknown[]) => unknown>;

async function call(page: Page, name: string, ...args: unknown[]): Promise<unknown> {
  return page.evaluate(
    async ({ path, name, args }) => {
      let m: Mod;
      try {
        m = (await import(path)) as unknown as Mod;
      } catch (e) {
        throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
      }
      return await m[name](...args);
    },
    { path: MOUNT, name, args },
  );
}

async function openCalendarSection(page: Page): Promise<void> {
  await page.waitForSelector(`${HOST} [role="tab"]`, { state: 'visible' });
  await page.locator(`${HOST} [role="tab"]`, { hasText: 'Einstellungen' }).click();
  await page.locator(HOST).getByRole('button', { name: /Kalender aus gemeinsamen Häusern/ }).click();
}

test('Verwalter: nur das gemeinsame Haus steht zur Wahl, alles gewählt heißt keine Liste', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountGuardian', { held: ['fussballverein'] });
  await openCalendarSection(page);
  const host = page.locator(HOST);

  await expect(host.getByText('Hier stehen nur Häuser, in denen du und Mia Wilkat beide seid.', { exact: false })).toBeVisible();
  const familie = host.getByRole('checkbox', { name: 'Familie Wilkat' });
  await expect(familie).toBeVisible();
  await expect(host.getByRole('checkbox', { name: 'Fussballverein' })).toHaveCount(0);
  // Die alte Liste trägt nur ein Haus ohne Mia — im Ausschnitt ist nichts gewählt.
  await expect(familie).toHaveAttribute('aria-checked', 'false');
  await expect(host.getByText('0 von 1 Kalendern')).toBeVisible();

  // Das einzige angebotene Haus gewählt = alles gewählt → keine Liste.
  await familie.click();
  await expect(familie).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => call(page, 'readMirror')).toBeNull();

  // Wieder abgewählt → eine (leere) Liste.
  await familie.click();
  await expect(familie).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => call(page, 'readMirror')).toEqual([]);

  // „Alle auswählen" → wieder keine Liste.
  await host.getByRole('switch', { name: 'Alle auswählen' }).click();
  await expect(familie).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => call(page, 'readMirror')).toBeNull();
});

test('Verwalter ohne gemeinsames Haus: der Reiter sagt es, statt fremde Häuser anzubieten', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountGuardian', { shared: false });
  await openCalendarSection(page);
  const host = page.locator(HOST);
  await expect(host.getByText('Du und Mia Wilkat seid in keinem gemeinsamen Haus.', { exact: false })).toBeVisible();
  await expect(host.getByRole('checkbox')).toHaveCount(0);
});

async function openDays(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Woche', exact: true }).click();
}

test('Kind: Verfassung der Messung — beide eigenen Häuser stehen wieder im Kalender', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountChild', { list: ['sp-1'] });
  await openDays(page);
  await expect(page.getByText('Wandertag').first()).toBeVisible();
  await expect(page.getByText('Training').first()).toBeVisible();
});

test('Kind, Gegenprobe: ist die Verwalterin in der Schulklasse, wirkt ihre Liste dort', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountChild', { list: ['sp-1'], guardianInSchool: true });
  await openDays(page);
  await expect(page.getByText('Training').first()).toBeVisible();
  await expect(page.getByText('Wandertag')).toHaveCount(0);
});

const GRUND_SCHULE = 'Termine aus dem Haus „Schulklasse 4b“ sind für dich ausgeblendet. Wieder einblenden kann nur dein Verwalter. Eingestellt von Mama.';

test('Kind: der Grund steht im Kalender, mit Haus und Verwalterin', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountChild', { list: ['sp-1'], guardianInSchool: true });
  await expect(page.locator(HOST).getByRole('status').filter({ hasText: GRUND_SCHULE })).toBeVisible();
});

test('Kind, Gegenprobe: fehlt nichts, steht kein Grund im Kalender', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountChild', { list: ['sp-1'] });
  await openDays(page);
  await expect(page.getByText('Wandertag').first()).toBeVisible();
  await expect(page.getByText('sind für dich ausgeblendet', { exact: false })).toHaveCount(0);
});

test('Kind, Einstellungen: alles ausgeblendet → Grund statt „Keine Haus-Termine“', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountChild', { list: [], guardianEverywhere: true, settings: true });
  await page.locator(HOST).getByRole('button', { name: /Haus-Termine im Alltag/ }).click();
  await expect(page.getByText('Termine aus den Häusern „Schulklasse 4b“, „Fussball Jugend“ sind für dich ausgeblendet.', { exact: false })).toBeVisible();
  await expect(page.getByText('Keine Haus-Termine', { exact: false })).toHaveCount(0);
});

test('Kind, Einstellungen, Gegenprobe: wirklich keine Häuser → „Keine Haus-Termine“ bleibt', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountChild', { list: null, settings: true });
  await page.evaluate(() => {
    localStorage.setItem('aregoland_spaces', '[]');
    localStorage.setItem('aregoland_calendar_layers', '[]');
    window.dispatchEvent(new Event('aregoland-calendar-layers-changed'));
  });
  await page.locator(HOST).getByRole('button', { name: /Haus-Termine im Alltag/ }).click();
  await expect(page.getByText('Keine Haus-Termine', { exact: false })).toBeVisible();
  await expect(page.getByText('sind für dich ausgeblendet', { exact: false })).toHaveCount(0);
});
