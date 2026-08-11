import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Sprachwahl beim allerersten Start (Card 0.31).
 *
 * Seit die App keine Sprache mehr vorab bündelt (Card 0.30), ist dieser
 * Bildschirm die Stelle, an der überhaupt entschieden wird, was geladen wird —
 * und die einzige der App mit fest eingebautem, englischem Text
 * (`boot-strings.ts`). Bricht hier etwas, kommt ein neues Gerät gar nicht erst
 * in die App: entweder ohne Sprache oder ohne Weg zu einer.
 *
 * Geprüft wird, was Aras vorgegeben hat (888b): eine Sprache wird gewählt, die
 * Größe steht VOR dem Laden da, danach ist Schluss mit Sprachen-Herunterladen.
 * Dazu die Vorauswahl aus der Geräte-Sprache und der bewusst in Kauf genommene
 * Fall „ohne Netz noch nie geladen" — der muss sichtbar erklärt sein und darf
 * nicht still auf eine andere Sprache springen.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

/**
 * Erststart: kein `aregoland_language` im Speicher → die Wahl muss kommen.
 *
 * Der Lauf startet sonst mit gemerkter Wahl (playwright.config.ts), damit die
 * übrigen Prüfungen die laufende App messen und nicht die Erst-Einrichtung —
 * hier wird der Schlüssel darum ausdrücklich weggeräumt, VOR dem Seiten-Skript.
 */
async function openFirstStart(page: Page): Promise<void> {
  // Einmal wegräumen, nicht bei jeder Navigation (ein Init-Skript würde auch den
  // ZWEITEN Start wieder zum ersten machen — genau das prüft einer der Fälle).
  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('aregoland_language'));
  await page.reload();
  await page.getByRole('heading', { name: 'Choose your language' }).waitFor();
}

const gewaehlteSprache = (page: Page) =>
  page.evaluate(() => localStorage.getItem('aregoland_language'));

test('Erststart fragt die Sprache — mit echter Größe an jedem Eintrag', async ({ page }) => {
  await openFirstStart(page);

  const gruppe = page.getByRole('radiogroup', { name: 'Choose your language' });
  await expect(gruppe.getByRole('radio')).toHaveCount(27);

  // Die Größe steht VOR dem Laden da (Aras: „er sollte informiert werden, dass
  // dies heruntergeladen wird und wie viel Platz es benötigt") und ist die
  // echte, beim Bauen gemessene — darum wird sie hier gegen die Bau-Liste
  // geprüft und nicht gegen eine im Test eingetippte Zahl.
  const italienisch = gruppe.getByRole('radio').filter({ hasText: 'Italiano' });
  const erwartet = await page.evaluate(async () => {
    const mod = await import('/src/i18n/i18n.ts');
    const info = mod.localeSize('it')!;
    const { formatBytes } = await import('/src/app/lib/storage-limit.ts');
    return formatBytes(info.gzipBytes);
  });
  await expect(italienisch).toContainText(erwartet);
  await expect(italienisch).toContainText('Size');

  // Noch ist nichts entschieden und nichts geladen.
  expect(await gewaehlteSprache(page)).toBeNull();
});

test('Vorausgewählt ist die Sprache des Geräts', async ({ browser }) => {
  // Das Gerät meldet Italienisch — kein Server, keine Ortung: die App liest die
  // Browser-/Hüllen-Einstellung.
  const context = await browser.newContext({ locale: 'it-IT' });
  const page = await context.newPage();
  await openFirstStart(page);

  const gewaehlt = page.getByRole('radio', { checked: true });
  await expect(gewaehlt).toHaveCount(1);
  await expect(gewaehlt).toContainText('Italiano');
  await context.close();
});

test('Norwegisch meldet sich als „nb" und trifft trotzdem', async ({ browser }) => {
  // Der Fall, der ohne Zuordnung still danebenginge: Geräte melden Norwegisch
  // als `nb`/`nn` (Bokmål/Nynorsk), unsere Datei heißt `no`. Ohne die Zuordnung
  // stünde auf jedem norwegischen Gerät Englisch vorne — und niemand merkt es,
  // weil Englisch ja ein plausibler Vorschlag ist.
  const context = await browser.newContext({ locale: 'nb-NO' });
  const page = await context.newPage();
  await openFirstStart(page);

  await expect(page.getByRole('radio', { checked: true })).toContainText('Norsk');
  await context.close();
});

test('Eine Geräte-Sprache, die wir nicht haben, landet auf Englisch', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'ja-JP' });
  const page = await context.newPage();
  await openFirstStart(page);

  await expect(page.getByRole('radio', { checked: true })).toContainText('English');
  await context.close();
});

test('Nach der Wahl startet die App in dieser Sprache — und nur sie liegt da', async ({ page }) => {
  await openFirstStart(page);

  await page.getByRole('radio').filter({ hasText: 'Italiano' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();

  // Die Wahl ist gemerkt, die App läuft, das Dokument nennt die Sprache (EAA).
  await expect.poll(() => gewaehlteSprache(page)).toBe('it');
  await expect(page.getByRole('heading', { name: 'Choose your language' })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('it');

  // „Das wars dann mit den Sprachen herunterladen": genau eine liegt auf dem Gerät.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<string[]>((resolve) => {
            const req = indexedDB.open('aregoland-i18n', 1);
            req.onsuccess = () => {
              const keys = req.result.transaction('kv', 'readonly').objectStore('kv').getAllKeys();
              keys.onsuccess = () => resolve(keys.result.map(String));
              keys.onerror = () => resolve([]);
            };
            req.onerror = () => resolve([]);
          }),
      ),
    )
    .toEqual(['it']);

  // Zweiter Start: keine Frage mehr.
  await page.goto('/');
  await page.waitForSelector('button', { state: 'visible' });
  await expect(page.getByRole('heading', { name: 'Choose your language' })).toHaveCount(0);
});

test('Ohne Netz: sichtbarer Hinweis, keine stille Ersatz-Sprache', async ({ page }) => {
  await openFirstStart(page);
  await page.route('**/locales/it.json*', (route) => route.abort('failed'));

  await page.getByRole('radio').filter({ hasText: 'Italiano' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();

  // Der Hinweis sagt, was zu tun ist — kein stilles Scheitern, kein Sprung auf
  // eine andere Sprache, und gemerkt wird die Wahl auch nicht.
  await expect(page.getByText('has to be downloaded once')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Choose your language' })).toBeVisible();
  expect(await gewaehlteSprache(page)).toBeNull();
  await expect(page.getByRole('radio', { checked: true })).toContainText('Italiano');

  // Der zweite Anlauf braucht einen frischen Start — der Browser merkt sich
  // einen gescheiterten dynamischen Import und liefert in derselben Sitzung
  // IMMER denselben Fehler, auch mit Netz (genau darum steht hier ein eigener
  // Prüfpunkt: ohne ihn wäre „Nochmal versuchen" ein Knopf, der nie etwas tut).
  // Die Wahl reist über den Neustart mit und wird dabei eingelöst.
  await page.unroute('**/locales/it.json*');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => gewaehlteSprache(page), { timeout: 15000 }).toBe('it');
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('it');
});

test('Bedienbar für alle: Name, Antipp-Größe, sichtbarer Fokus (R5)', async ({ page }) => {
  // Der erste Bildschirm überhaupt — wer ihn nicht bedienen kann, kommt nie in
  // die App. Und er ist ein Sonderfall: seine Texte kommen NICHT aus der
  // Sprachdatei, sondern fest aus dem Bündel; ein fehlender Name fiele darum
  // keiner Sprach-Prüfung auf.
  await openFirstStart(page);

  const bedienelemente = page.locator('[role="radio"], button');
  const anzahl = await bedienelemente.count();
  expect(anzahl).toBeGreaterThan(27); // 27 Sprachen + Weiter-Knopf

  for (const el of await bedienelemente.all()) {
    const name = (await el.getAttribute('aria-label')) ?? (await el.innerText());
    expect(name.trim().length, 'jedes Bedienelement hat einen vorlesbaren Namen').toBeGreaterThan(0);
  }

  // Antipp-Ziele: die Sprach-Karten und der Knopf. Über `stableBoundingBox`,
  // sonst misst der Lauf eine laufende Animation oder eine Seite ohne CSS.
  for (const el of [
    page.getByRole('radio').first(),
    page.getByRole('button', { name: 'Continue' }),
  ]) {
    const box = await stableBoundingBox(el);
    expect(box!.height, 'Antipp-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
  }

  // Fokus sichtbar: die Tastatur muss den Weg zeigen.
  await page.keyboard.press('Tab');
  const ring = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return '';
    const stil = getComputedStyle(el);
    return `${stil.outlineWidth} ${stil.boxShadow}`;
  });
  expect(ring.replace(/0px|none/g, '').trim().length, 'das fokussierte Element zeigt einen Ring').toBeGreaterThan(0);
});

test('Der gescheiterte Ladeversuch bleibt in dieser Sitzung gescheitert', async ({ page }) => {
  // Die Annahme, auf der der Neustart-Weg steht. Ginge derselbe Versuch später
  // doch durch, wäre der Umweg unnötig — und fiele er weg, ohne dass jemand es
  // merkt, säße der Nutzer vor einem Knopf ohne Wirkung.
  await openFirstStart(page);
  await page.route('**/locales/pt.json*', (route) => route.abort('failed'));

  const ergebnis = await page.evaluate(async () => {
    const versuch = async () => {
      try {
        await import('/src/i18n/locales/pt.json');
        return 'ok';
      } catch {
        return 'fehler';
      }
    };
    const erster = await versuch();
    return { erster, zweiter: await versuch() };
  });
  expect(ergebnis.erster).toBe('fehler');

  await page.unroute('**/locales/pt.json*');
  const nachNetz = await page.evaluate(async () => {
    try {
      await import('/src/i18n/locales/pt.json');
      return 'ok';
    } catch {
      return 'fehler';
    }
  });
  expect(nachNetz).toBe('fehler');
});
