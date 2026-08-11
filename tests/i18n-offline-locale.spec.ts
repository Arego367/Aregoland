import { test, expect, type Page } from '@playwright/test';

/**
 * „Einmal geladen, dann für immer" — die Zusage hinter Card 0.30.
 *
 * Seit die App nur noch EINE Sprache lädt, liegen die Sprach-Stücke bewusst
 * NICHT im Vorrat des Service Workers (sonst lüde jeder Nutzer wieder alle 27
 * vorab). Ein nachgeladenes Stück ist ohne Netz aber nicht da. Damit die App
 * trotzdem in ihrer Sprache startet, legt der Lader die geladene Sprache in
 * einer eigenen IndexedDB ab (`aregoland-i18n`) und nimmt sie beim nächsten
 * Start von dort.
 *
 * Das ist die Stelle, an der der ganze Umbau kippen könnte: fällt das Ablegen
 * weg, merkt es niemand, solange Netz da ist — und ohne Netz stünde die App
 * dann in rohen Schlüsselnamen da. Genau dieser Fall wird hier nachgestellt.
 *
 * Kein `context.setOffline`, sondern die Sprachdatei gezielt abgeschnitten: Im
 * Dev-Server gibt es keinen Vorrat, „ganz offline" käme also gar nicht erst bis
 * zum App-Code. Abgeschnitten wird darum genau das eine, worum es geht.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

/** Startseite öffnen und warten, bis wirklich gerendert ist. */
async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('button', { state: 'visible' });
}

/** Sprachcodes, die gerade auf dem Gerät liegen. */
async function storedLanguages(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const req = indexedDB.open('aregoland-i18n', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        };
        req.onsuccess = () => {
          const keys = req.result.transaction('kv', 'readonly').objectStore('kv').getAllKeys();
          keys.onsuccess = () => resolve(keys.result.map(String).sort());
          keys.onerror = () => resolve([]);
        };
        req.onerror = () => resolve([]);
      }),
  );
}

test('Die geladene Sprache bleibt auf dem Gerät — und nur sie', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aregoland_language', 'it'));
  await openApp(page);

  await expect.poll(() => storedLanguages(page)).toEqual(['it']);

  // Umstellen: die vorherige Sprache muss weg — sonst sammeln sich über die
  // Jahre 27 Sprachen an, und der gesparte Platz wäre wieder verspielt.
  await page.evaluate(async () => {
    const mod = await import('/src/i18n/i18n.ts');
    await mod.setLanguage('fr');
  });
  await expect.poll(() => storedLanguages(page)).toEqual(['fr']);
});

test('Der zweite Start holt die Sprache gar nicht mehr', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aregoland_language', 'it'));
  await openApp(page);
  await expect.poll(() => storedLanguages(page)).toEqual(['it']);

  // Ab jetzt mitzählen: passt der abgelegte Stand zum laufenden Bau, darf gar
  // kein Aufruf mehr rausgehen — das ist der Start ohne Netz und ohne Warten.
  let aufrufe = 0;
  await page.route('**/locales/it.json*', (route) => {
    aufrufe += 1;
    return route.continue();
  });
  await openApp(page);

  const text = await page.evaluate(async () => (await import('/src/i18n/i18n.ts')).default.t('settings.appSettings'));
  expect(text).toBe('Impostazioni app');
  expect(aufrufe).toBe(0);
});

test('Ohne Netz startet die App in ihrer Sprache — aus dem, was da liegt', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aregoland_language', 'it'));
  await openApp(page);
  await expect.poll(() => storedLanguages(page)).toEqual(['it']);

  const italienisch = await page.evaluate(async () => {
    const mod = await import('/src/i18n/i18n.ts');
    return mod.default.t('settings.appSettings');
  });
  expect(italienisch).toBe('Impostazioni app');

  // Den abgelegten Stand auf einen ALTEN Bau umstempeln. Das ist der Fall nach
  // einem App-Update: die Texte von gestern liegen noch da, die frischen müssten
  // geholt werden — und genau dabei ist kein Netz.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const req = indexedDB.open('aregoland-i18n', 1);
        req.onsuccess = () => {
          const store = req.result.transaction('kv', 'readwrite').objectStore('kv');
          const get = store.get('it');
          get.onsuccess = () => {
            store.put({ ...get.result, build: 'ein-alter-bau' }, 'it');
            resolve();
          };
          get.onerror = () => resolve();
        };
        req.onerror = () => resolve();
      }),
  );

  // Und jetzt die Sprachdatei abschneiden.
  let versuche = 0;
  await page.route('**/locales/it.json*', (route) => {
    versuche += 1;
    return route.abort('failed');
  });
  await openApp(page);

  const nachAbschnitt = await page.evaluate(async () => {
    const mod = await import('/src/i18n/i18n.ts');
    return {
      text: mod.default.t('settings.appSettings'),
      gescheitert: mod.languageLoadFailed('it'),
      sprache: document.documentElement.lang,
    };
  });
  expect(versuche).toBeGreaterThan(0); // der Versuch ging wirklich raus und scheiterte
  expect(nachAbschnitt.text).toBe('Impostazioni app');
  expect(nachAbschnitt.gescheitert).toBe(false);
  expect(nachAbschnitt.sprache).toBe('it');
});

test('Eine nie geladene Sprache ohne Netz: die App bleibt, wo sie war', async ({ page }) => {
  // Der bewusst in Kauf genommene Fall (888b): wer ohne Netz auf eine Sprache
  // wechselt, die noch nie auf dem Gerät war, bekommt sie nicht. Die App muss
  // dann in der ALTEN Sprache stehenbleiben — die gescheiterte trägt nur den
  // Erst-Start-Wortschatz, die Oberfläche stünde sonst in Platzhaltern da
  // (Card 0.31). Und nie ein roher Schlüssel: die Sprachausgabe läse ihn vor (R5).
  await page.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await openApp(page);
  await page.route('**/locales/pt.json*', (route) => route.abort('failed'));

  const ergebnis = await page.evaluate(async () => {
    const mod = await import('/src/i18n/i18n.ts');
    let fehler = '';
    try {
      await mod.setLanguage('pt');
    } catch (err) {
      fehler = String((err as Error).message);
    }
    return {
      fehler,
      gescheitert: mod.languageLoadFailed('pt'),
      sprache: mod.default.language,
      text: mod.default.t('settings.appSettings'),
      erstStart: mod.default.t('boot.needsInternet'),
      dokument: document.documentElement.lang,
    };
  });

  expect(ergebnis.gescheitert).toBe(true);
  expect(ergebnis.fehler).toContain('pt');
  // Die App steht wieder auf Deutsch — Sprache, Text und Dokument.
  expect(ergebnis.sprache).toBe('de');
  expect(ergebnis.dokument).toBe('de');
  expect(ergebnis.text).toBe('App Einstellungen');
  // Und der Erst-Start-Wortschatz steht bereit, damit die Oberfläche sagen kann,
  // was los ist — seit 1056aa in der Sprache der App (hier Deutsch) statt
  // pauschal englisch. Sonst stünde der Hinweis dem Menschen in einer fremden
  // Sprache da, und die Sprachausgabe läse ihn mit falscher Stimme vor (R5).
  expect(ergebnis.erstStart).toContain('Verbinde dich mit dem Internet');
  expect(ergebnis.erstStart).not.toContain('connect to the internet');

  // Gegenprobe zum Notbehelf: ein Schlüssel, den es NIRGENDS gibt, kommt als
  // lesbarer Text zurück und nie als roher Name (R5).
  const notbehelf = await page.evaluate(async () =>
    (await import('/src/i18n/i18n.ts')).default.t('spaces.chatSendXyz'),
  );
  expect(notbehelf).not.toContain('spaces.');
  expect(notbehelf).toBe('Chat send xyz');
});
