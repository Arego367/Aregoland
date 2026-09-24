import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Sprachwahl beim allerersten Start (Card 0.31).
 *
 * Seit die App keine Sprache mehr vorab bündelt (Card 0.30), ist dieser
 * Bildschirm die Stelle, an der überhaupt entschieden wird, was geladen wird —
 * und die einzige der App mit fest eingebautem Text (`boot-strings.ts`). Bricht
 * hier etwas, kommt ein neues Gerät gar nicht erst in die App: entweder ohne
 * Sprache oder ohne Weg zu einer.
 *
 * 1056aa: Der Text ist NICHT mehr englisch, sondern liegt in allen 27 Sprachen
 * fest im Bündel — der Bildschirm spricht sofort die Sprache des Geräts und
 * schaltet beim Antippen einer anderen mit um. Aras hatte seinen Browser auf
 * Deutsch, Deutsch war vorausgewählt, und trotzdem stand alles auf Englisch:
 * „Dass einer, der kein Englisch kann, sofort verstehen kann was da steht."
 * Dazu: die Gerätesprache steht ganz oben (abgesetzt), der Rest alphabetisch,
 * die Kürzel-Kacheln sind alle gleich groß, und der frühere Hinweis unter der
 * Überschrift ist ersatzlos weg.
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
async function openFirstStart(page: Page, ueberschrift = 'Choose your language'): Promise<void> {
  // Einmal wegräumen, nicht bei jeder Navigation (ein Init-Skript würde auch den
  // ZWEITEN Start wieder zum ersten machen — genau das prüft einer der Fälle).
  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('aregoland_language'));
  await page.reload();
  // 1056aa: Die Überschrift steht in der Sprache des Geräts — welche das ist,
  // sagt der jeweilige Testfall.
  await page.getByRole('heading', { name: ueberschrift }).waitFor();
}

const gewaehlteSprache = (page: Page) =>
  page.evaluate(() => localStorage.getItem('aregoland_language'));

/**
 * Reads across a restart: a read the navigation tore down answers `undefined`
 * („not yet") instead of throwing — `expect.poll` would fail on the throw at
 * once rather than ask again (2209). Only that one error is swallowed; anything
 * else still fails the test.
 */
async function acrossRestart<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (e) {
    if (/Execution context was destroyed|navigating and changing the content/.test(String(e))) return undefined;
    throw e;
  }
}

test('Erststart fragt die Sprache — mit echter Größe an jedem Eintrag', async ({ page }) => {
  await openFirstStart(page);

  // 1056aa: Die Einträge liegen in ZWEI Listen — oben die Gerätesprache allein,
  // darunter alle übrigen. Zusammen sind es weiter 27.
  await expect(page.getByRole('radio')).toHaveCount(27);
  await expect(page.getByRole('radiogroup', { name: 'Choose your language' }).getByRole('radio')).toHaveCount(1);
  await expect(page.getByRole('radiogroup', { name: 'All languages' }).getByRole('radio')).toHaveCount(26);

  // Die Größe steht VOR dem Laden da (Aras: „er sollte informiert werden, dass
  // dies heruntergeladen wird und wie viel Platz es benötigt") und ist die
  // echte, beim Bauen gemessene — darum wird sie hier gegen die Bau-Liste
  // geprüft und nicht gegen eine im Test eingetippte Zahl.
  const italienisch = page.getByRole('radio').filter({ hasText: 'Italiano' });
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
  await openFirstStart(page, 'Scegli la tua lingua');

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
  await openFirstStart(page, 'Velg språket ditt');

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

test('Der Bildschirm spricht die Sprache des Geräts — und schaltet beim Antippen um (1056aa)', async ({ browser }) => {
  // Aras' Befund: Browser auf Deutsch, Deutsch vorausgewählt — und trotzdem
  // stand alles auf Englisch. „Dass einer, der kein Englisch kann, sofort
  // verstehen kann was da steht."
  const context = await browser.newContext({ locale: 'de-DE' });
  const page = await context.newPage();
  await openFirstStart(page, 'Wähle deine Sprache');
  await expect(page.getByRole('button', { name: 'Weiter' })).toBeVisible();
  // Und das Dokument meldet die Sprache mit — sonst läse die Sprachausgabe
  // deutschen Text mit englischer Stimme (R5).
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('de');

  // Und beim Antippen einer anderen Sprache schaltet er SOFORT um — ohne auf
  // den Download zu warten. Genau dafür liegt der Wortschatz fest im Bündel.
  await page.getByRole('radio').filter({ hasText: 'Italiano' }).click();
  await expect(page.getByRole('heading', { name: 'Scegli la tua lingua' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continua' })).toBeVisible();
  // Nichts geladen, nichts gemerkt — nur die Beschriftung hat gewechselt.
  expect(await gewaehlteSprache(page)).toBeNull();
  await context.close();
});

test('Gerätesprache oben, der Rest alphabetisch (1056aa)', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'de-DE' });
  const page = await context.newPage();
  await openFirstStart(page, 'Wähle deine Sprache');

  // Ganz oben und in einer eigenen Liste — sichtbar abgesetzt vom Rest.
  const oben = page.getByRole('radiogroup', { name: 'Wähle deine Sprache' }).getByRole('radio');
  await expect(oben).toHaveCount(1);
  await expect(oben).toContainText('Deutsch');

  // Der Rest alphabetisch nach dem ANGEZEIGTEN Eigennamen — nur darin kann man
  // suchen. Bewusst keine Rangliste nach Sprecherzahl (CEO in 1056ab).
  const namen = await page
    .getByRole('radiogroup', { name: 'Alle Sprachen' })
    .getByRole('radio')
    .evaluateAll((els) => els.map((el) => el.querySelector('div > div')?.textContent?.trim() ?? ''));
  expect(namen.length).toBe(26);
  expect(namen).not.toContain('Deutsch');
  const sortiert = [...namen].sort(new Intl.Collator(undefined, { sensitivity: 'base' }).compare);
  expect(namen, 'die übrigen Sprachen stehen nicht alphabetisch').toEqual(sortiert);
  await context.close();
});

test('Die Kürzel-Kacheln sind alle gleich groß (1056aa)', async ({ page }) => {
  // Aras: „die sollten alle genau die gleiche Größe haben und sein Inhalt nur
  // zentriert." Vorher richtete sich die Kachel nach ihrem Inhalt — das Zeichen
  // ist mal eine Flagge, mal zwei Buchstaben („SA", „BG", „DK"), und die fielen
  // verschieden breit aus.
  await openFirstStart(page);
  const kacheln = await page
    .getByRole('radio')
    .evaluateAll((els) =>
      els
        .map((el) => el.querySelector('span[aria-hidden="true"]'))
        .filter((n): n is Element => !!n)
        .map((n) => {
          const r = n.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height) };
        }),
    );
  expect(kacheln.length).toBe(27);
  const breiten = new Set(kacheln.map((k) => k.w));
  const hoehen = new Set(kacheln.map((k) => k.h));
  expect([...breiten], `Kacheln unterschiedlich breit: ${[...breiten].join(', ')}`).toHaveLength(1);
  expect([...hoehen], `Kacheln unterschiedlich hoch: ${[...hoehen].join(', ')}`).toHaveLength(1);
  // Und quadratisch — „genau die gleiche Größe", nicht nur gleich breit.
  expect([...breiten][0]).toBe([...hoehen][0]);
});

test('Der Erklär-Hinweis unter der Überschrift ist weg (1056aa)', async ({ page }) => {
  // Aras: „Keiner denkt sofort, omg wenn ich jetzt falsch auswähle, dann kann
  // ich nie wieder es ändern… Dass es noch offline arbeitet, viele werden es
  // nicht mal begreifen was es ist." Die Größe je Eintrag bleibt — die
  // beantwortet seine ursprüngliche Frage nach dem Platz.
  await openFirstStart(page);
  const rumpf = await page.locator('body').innerText();
  expect(rumpf).not.toContain('works offline');
  expect(rumpf).not.toContain('change it later');
  expect(rumpf).toContain('Size');
});

test('Nach der Wahl startet die App in dieser Sprache — und nur sie liegt da', async ({ page }) => {
  await openFirstStart(page);

  await page.getByRole('radio').filter({ hasText: 'Italiano' }).click();
  // 1056aa: Mit der Wahl wechselt auch die Beschriftung — der Knopf heißt jetzt
  // italienisch. Genau das ist der Punkt: der Bildschirm spricht die Sprache,
  // die gerade angetippt ist.
  await page.getByRole('button', { name: 'Continua' }).click();

  // Die Wahl ist gemerkt, die App läuft, das Dokument nennt die Sprache (EAA).
  await expect.poll(() => gewaehlteSprache(page)).toBe('it');
  await expect(page.getByRole('heading', { name: 'Scegli la tua lingua' })).toHaveCount(0);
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
  await expect(page.getByRole('heading', { name: 'Scegli la tua lingua' })).toHaveCount(0);
});

test('Ohne Netz: sichtbarer Hinweis, keine stille Ersatz-Sprache', async ({ page }) => {
  await openFirstStart(page);
  await page.route('**/locales/it.json*', (route) => route.abort('failed'));

  await page.getByRole('radio').filter({ hasText: 'Italiano' }).click();
  await page.getByRole('button', { name: 'Continua' }).click();

  // Der Hinweis sagt, was zu tun ist — kein stilles Scheitern, kein Sprung auf
  // eine andere Sprache, und gemerkt wird die Wahl auch nicht. 1056aa: er steht
  // in der angetippten Sprache, nicht auf Englisch.
  await expect(page.getByText('deve essere scaricata una volta')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Scegli la tua lingua' })).toBeVisible();
  expect(await gewaehlteSprache(page)).toBeNull();
  await expect(page.getByRole('radio', { checked: true })).toContainText('Italiano');

  // Der zweite Anlauf braucht einen frischen Start — der Browser merkt sich
  // einen gescheiterten dynamischen Import und liefert in derselben Sitzung
  // IMMER denselben Fehler, auch mit Netz (genau darum steht hier ein eigener
  // Prüfpunkt: ohne ihn wäre „Nochmal versuchen" ein Knopf, der nie etwas tut).
  // Die Wahl reist über den Neustart mit und wird dabei eingelöst.
  await page.unroute('**/locales/it.json*');
  // 2209: „Riprova" reloads two animation frames after the click, so a poll
  // tick can land in the middle of that navigation. `expect.poll` does not
  // retry a callback that throws — one tick hitting the dying document failed
  // the whole test (captured at 2209c: „Execution context was destroyed").
  // So: first wait for the fresh start itself (no fresh start is a finding,
  // not a flake), then read with `acrossRestart`, which counts a document torn
  // down mid-read as „not yet" and lets every other error through.
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('button', { name: 'Riprova' }).click(),
  ]);
  await expect.poll(() => acrossRestart(() => gewaehlteSprache(page)), { timeout: 15000 }).toBe('it');
  await expect
    .poll(() => acrossRestart(() => page.evaluate(() => document.documentElement.lang)))
    .toBe('it');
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
