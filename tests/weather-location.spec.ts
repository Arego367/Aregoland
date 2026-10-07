import { test, expect, devices, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * Standort im Wetter wechseln — am echt gerenderten `WeatherScreen`
 * (Support-Ticket #108, Deckblatt 1185).
 *
 * Was das Ticket meldete: „Ich kann im Wetter teil nicht mein Standort ändern."
 * Der Weg war nicht kaputt, er war weg: die drei großen Knöpfe (Heimat / Stadt /
 * GPS) stehen NUR im Leer-Zustand. Sobald ein Ort gespeichert ist — und das ist
 * nach dem ersten Mal immer der Fall — verschwanden sie, und der einzige
 * verbliebene Weg lag im Menü hinter dem Konto-Avatar. Ein Weg, den man dort
 * vermutet, ist für die meisten keiner.
 *
 * Darum misst dieser Lauf genau den Zustand, in dem der Nutzer stand: EIN Ort
 * ist schon da. Und er misst mit dem Finger (`hasTouch`), nicht mit der Maus —
 * gemeldet wurde es von der Android-Hülle.
 *
 * Zwei weitere Sachen aus demselben Bildschirm hängen mit dran, beide P14
 * („ein ‚geht nicht' ohne Grund ist keine Antwort"):
 *   - Bricht die Ortssuche weg, sagte die Anzeige „Ort nicht gefunden" — eine
 *     falsche Auskunft, der Ort existiert ja. Jetzt steht dort der Grund.
 *   - Bricht der Wetter-Abruf weg, stand der rohe englische Netz-Fehler
 *     („Failed to fetch") in der roten Box. Jetzt ein deutscher Satz.
 */

// Schmales Handy MIT Finger — der Fall aus dem Ticket. Auf 320 px muss die
// Kachel stehenbleiben, auch wenn die Reiter-Leiste schon scrollt.
test.use({ ...devices['Galaxy S9+'], hasTouch: true, isMobile: true });

const GEO_TREFFER = {
  results: [
    {
      id: 1,
      name: 'Hamburg',
      latitude: 53.55,
      longitude: 9.99,
      country: 'Deutschland',
      admin1: 'HH',
      timezone: 'Europe/Berlin',
    },
  ],
};

/** Wie sich Open-Meteo in diesem Lauf verhält. */
interface Netz {
  /** Ortssuche: Treffer, leere Liste oder gar keine Verbindung. */
  geocoding?: 'treffer' | 'leer' | 'weg';
  /** Wetter-Abruf: hier immer weg — echte Wetterdaten misst dieser Lauf nicht. */
  /** Was der Standort-Sensor antwortet (Browser-Weg). */
  gps?: 'abgelehnt' | 'zu-spaet';
}

async function mount(page: Page, netz: Netz = {}): Promise<void> {
  const geo = netz.geocoding ?? 'treffer';
  if (netz.gps) {
    // Der Sensor antwortet mit einem echten Fehlercode. Gemessen wird nicht der
    // Sensor, sondern was davon beim Nutzer ankommt: der GRUND (P14).
    const code = netz.gps === 'abgelehnt' ? 1 : 3;
    await page.addInitScript((c: number) => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (_ok: unknown, fail: (e: unknown) => void) => {
            fail({ code: c, message: 'stub', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
          },
          watchPosition: () => 0,
          clearWatch: () => {},
        },
      });
    }, code);
  }
  // 3025n: the weather goes through our server (`/weather/<endpoint>`).
  await page.route('**/weather/geocoding?**', (route) => {
    if (geo === 'weg') return route.abort();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(geo === 'treffer' ? GEO_TREFFER : { results: [] }),
    });
  });
  // Forecast/Luft/Marine bleiben bewusst tot: dieser Lauf misst den Weg zum
  // Standort, nicht die Wetterdaten. Ein Nebeneffekt davon wird mitgeprüft —
  // was in der Fehler-Box landet, wenn der Abruf nicht durchkommt.
  for (const endpoint of ['forecast', 'air-quality', 'marine']) {
    await page.route(`**/weather/${endpoint}?**`, (route) => route.abort());
  }
  await page.goto('/');
  await page.evaluate(async () => {
    let m: typeof import('./weather-location.mount');
    try {
      m = await import('/tests/weather-location.mount.ts');
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountWeather({});
  });
  await waitForAppCss(page);
}

const host = (page: Page) => page.locator('#weather-host');
const kachel = (page: Page) => host(page).getByRole('button', { name: 'Hinzufügen' });

test('Mit gespeichertem Ort steht ein sichtbarer Weg zum Wechseln da', async ({ page }) => {
  await mount(page);

  // Der Ort ist da — also ist der Leer-Zustand weg, und mit ihm die drei großen
  // Knöpfe. Genau ab hier stand der Nutzer vor nichts.
  await expect(host(page).getByRole('button', { name: /Berlin/ })).toBeVisible();
  await expect(host(page).getByRole('button', { name: 'Heimat auswählen' })).toHaveCount(0);

  const box = await kachel(page).boundingBox();
  expect(box, 'die Kachel ist im Bild').not.toBeNull();
  expect(box!.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
  expect(box!.width, 'EAA-Tap-Ziel mindestens 44 px breit').toBeGreaterThanOrEqual(44);

  // Und sie bietet alle drei Wege an — dieselben wie im Leer-Zustand.
  await kachel(page).tap();
  const menu = page.locator('[role="menu"]');
  await expect(menu).toBeVisible();
  for (const eintrag of ['Heimat auswählen', 'Stadt eingeben', 'Aktueller Standort (GPS)']) {
    await expect(page.getByRole('menuitem', { name: eintrag })).toBeVisible();
  }
});

test('Über die Kachel kommt eine zweite Stadt dazu und wird aktiv', async ({ page }) => {
  await mount(page);

  await kachel(page).tap();
  await page.getByRole('menuitem', { name: 'Stadt eingeben' }).tap();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  await dialog.locator('input').first().fill('Hamburg');
  await dialog.getByText('HH, Deutschland').click();

  // Der neue Ort steht als Reiter da UND ist der aktive — sonst hätte der
  // Nutzer ihn zwar angelegt, sähe aber weiter das alte Wetter.
  await expect(host(page).getByRole('button', { name: /Hamburg/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('aregoland_weather_active_id')))
    .not.toBe('home');

  // Zwei Orte, schmaler Schirm: die Leiste scrollt jetzt — die Kachel darf
  // trotzdem nicht mit weggeschoben werden.
  await expect(kachel(page)).toBeInViewport();
});

test('Bricht die Ortssuche weg, steht der Grund da — nicht „nicht gefunden"', async ({ page }) => {
  await mount(page, { geocoding: 'weg' });

  await kachel(page).tap();
  await page.getByRole('menuitem', { name: 'Stadt eingeben' }).tap();
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('input').first().fill('Hamburg');

  const meldung = dialog.locator('[role="alert"]:not(:empty)');
  await expect(meldung).toBeVisible();
  await expect(meldung).toContainText('nicht erreichbar');
  // Die Falschaussage von früher darf nicht daneben stehen.
  await expect(dialog.getByText('Ort nicht gefunden.')).toHaveCount(0);
});

test('Findet die Suche wirklich nichts, bleibt es bei „nicht gefunden"', async ({ page }) => {
  await mount(page, { geocoding: 'leer' });

  await kachel(page).tap();
  await page.getByRole('menuitem', { name: 'Stadt eingeben' }).tap();
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('input').first().fill('Xyzzz');

  await expect(dialog.getByText(/Ort nicht gefunden/)).toBeVisible();
  await expect(dialog.locator('[role="alert"]:not(:empty)')).toHaveCount(0);
});

test('Kommt das Wetter nicht durch, steht kein englischer Technik-Satz da', async ({ page }) => {
  await mount(page);

  const box = host(page).locator('[role="alert"]:not(:empty)').first();
  await expect(box).toBeVisible();
  const text = await box.innerText();
  expect(text, 'kein roher fetch-Fehler auf dem Schirm').not.toContain('fetch');
  expect(text).toContain('Verbindung');
});

test('Sagt der Sensor „nicht erlaubt", steht genau das da — nicht der Sammel-Satz', async ({ page }) => {
  await mount(page, { gps: 'abgelehnt' });

  await kachel(page).tap();
  await page.getByRole('menuitem', { name: 'Aktueller Standort (GPS)' }).tap();

  // P14: der Grund sagt, WER es auflösen kann — hier der Mensch, in seinen
  // Geräte-Einstellungen. Der alte Sammel-Satz („Standort konnte nicht
  // ermittelt werden") liess ihn raten.
  await expect(host(page).getByText(/darf nicht auf deinen Standort zugreifen/i)).toBeVisible();
});

test('Kommt der Standort zu spät, steht das da — und nicht „nicht erlaubt"', async ({ page }) => {
  await mount(page, { gps: 'zu-spaet' });

  await kachel(page).tap();
  await page.getByRole('menuitem', { name: 'Aktueller Standort (GPS)' }).tap();

  // Zwei verschiedene Ursachen dürfen nie denselben Satz bekommen: beim einen
  // muss der Nutzer etwas umstellen, beim anderen reicht ein zweiter Versuch.
  await expect(host(page).getByText(/nicht rechtzeitig/i)).toBeVisible();
  await expect(host(page).getByText(/darf nicht auf deinen Standort zugreifen/i)).toHaveCount(0);
});
