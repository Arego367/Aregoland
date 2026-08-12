import { test, expect, type Page } from '@playwright/test';

/**
 * Der Emoji-Waehler holt nichts mehr von einem fremden Server (Deckblatt 1063).
 *
 * Warum es diesen Test gibt: `emoji-mart` bekam `locale="de"`, aber keine
 * `i18n`-Texte. Genau dann laedt die Bibliothek die Beschriftungen selbst nach —
 * aus dem Code der Bibliothek (emoji-mart 5.6.0, dist/module.js):
 *
 *     i18n = props.i18n || (locale == "en" ? <eingebaut>
 *          : await fetchJSON(`https://cdn.jsdelivr.net/npm/@emoji-mart/data@latest/i18n/${locale}.json`))
 *
 * Beim Antippen des Smiley-Knopfes ging also eine Anfrage an einen fremden
 * Server hinaus, die der Nutzer nicht veranlasst hat: der CDN-Betreiber sah IP
 * und Zeitpunkt und wusste, dass dort jemand Aregoland benutzt (R7). Ohne Netz
 * schlug sie fehl und der Waehler stand auf Englisch da, obwohl sonst alles
 * offline geht. Und `@latest` in der Adresse heisst: was geladen wird, kann sich
 * jederzeit aendern, ohne dass wir etwas tun (S8).
 *
 * Am Code sieht man den Fehler nicht — die App laeuft ja, der Waehler ist
 * deutsch. Nur am echten Verkehr faellt auf, woher die Texte kommen. Darum
 * dieser Test.
 *
 * Geprueft wird am gerenderten Waehler:
 *   - beim Oeffnen geht KEINE Anfrage aus der App heraus (kein jsdelivr, kein
 *     fremder Host ueberhaupt)
 *   - die Beschriftungen sind trotzdem deutsch — sie kommen also aus dem
 *     mitgelieferten Paket, nicht aus einer geglueckten Nachladung
 *   - beides gilt auch dann noch, wenn nach draussen gar nichts durchkaeme
 *     (jede fremde Anfrage wird geblockt): der Waehler ist offline vollstaendig
 *
 * Die beiden Haelften gehoeren zusammen. „Keine Anfrage" allein wuerde auch ein
 * kaputter Waehler bestehen, der gar nichts anzeigt; „deutsche Texte" allein
 * bestuende auch der alte Zustand, solange das Netz da ist. Erst zusammen
 * belegen sie: die Texte sind da UND sie kamen von uns.
 *
 * Laeuft ueber die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

/** Beschriftungen aus `@emoji-mart/data/i18n/de.json` — und was statt ihrer */
/** dastuende, wenn die Nachladung fehlschluege (emoji-mart faellt auf Englisch */
/** zurueck, weil nur `en` eingebaut ist). */
const DEUTSCH = {
  suche: 'Suchen',
  kategorie: 'Tiere & Natur',
};
const ENGLISCH = {
  suche: 'Search',
  kategorie: 'Animals & Nature',
};

interface Mitschnitt {
  /** Jede Anfrage an einen fremden Host — die geblockten eingeschlossen. */
  fremd: string[];
}

/**
 * Oeffnet den Waehler mit dichter Tuer nach draussen: alles, was nicht zum
 * Dev-Server dieses Arbeitsordners gehoert, wird mitgeschrieben UND geblockt.
 *
 * Das Blocken ist der eigentliche Kern. Wuerde der Test die Anfrage nur zaehlen
 * und durchlassen, liefe er auf einem Rechner mit Netz gruen durch, sobald
 * jemand die Zaehlung lockert. So kommt nichts durch, und ein Rueckfall faellt
 * doppelt auf: die Anfrage steht im Mitschnitt und die Texte sind englisch.
 */
async function oeffneWaehler(page: Page): Promise<Mitschnitt> {
  const mitschnitt: Mitschnitt = { fremd: [] };

  await page.goto('/');
  const eigenerUrsprung = new URL(page.url()).origin;

  await page.route(
    (url) => url.origin !== eigenerUrsprung,
    async (route) => {
      mitschnitt.fremd.push(route.request().url());
      await route.abort();
    },
  );

  await page.evaluate(async () => {
    const m = await import('/tests/emoji-picker-offline.mount.ts');
    await m.mountEmojiPicker();
  });

  return mitschnitt;
}

/** Der Waehler steckt in einem Shadow-DOM; Playwright-Locators sehen hinein. */
const HOST = '#emoji-picker-test-host';

test('Emoji-Waehler: deutsche Beschriftungen ohne jede Anfrage nach draussen', async ({ page }) => {
  const mitschnitt = await oeffneWaehler(page);

  // 1. Der Waehler steht wirklich da — und zwar auf Deutsch. Kaeme er nicht
  //    hoch, waere die Anfrage-Zaehlung unten wertlos.
  const host = page.locator(HOST);
  await expect(host.getByPlaceholder(DEUTSCH.suche)).toBeVisible();
  await expect(host.getByText(DEUTSCH.kategorie, { exact: false }).first()).toBeVisible();
  // Auch die Kategorie-Reiter — ein anderer Render-Weg als die Ueberschrift
  // oben, und der einzige, den ein Screenreader vorliest (R5). Blieben die
  // englisch, waere die Bedienung fuer Blinde in der falschen Sprache.
  await expect(host.locator(`button[aria-label="${DEUTSCH.kategorie}"]`)).toBeVisible();

  // 2. Kein Rueckfall auf die eingebaute englische Fassung. Genau das sah man
  //    im alten Zustand ohne Netz.
  await expect(host.getByPlaceholder(ENGLISCH.suche)).toHaveCount(0);
  await expect(host.getByText(ENGLISCH.kategorie, { exact: true })).toHaveCount(0);

  // 3. Und dafuer ging nichts nach draussen. Erst zusammen mit 1. ist das ein
  //    Beleg: die Texte sind da, obwohl die Tuer zu war.
  expect(
    mitschnitt.fremd.filter((u) => u.includes('jsdelivr')),
    `Anfrage an jsdelivr — der Waehler laedt wieder vom fremden Server:\n${mitschnitt.fremd.join('\n')}`,
  ).toEqual([]);
  expect(
    mitschnitt.fremd,
    `Anfrage(n) an fremde Hosts beim Oeffnen des Waehlers:\n${mitschnitt.fremd.join('\n')}`,
  ).toEqual([]);
});

test('Emoji-Waehler: Suchen und Auswaehlen gehen weiter', async ({ page }) => {
  // Der Waehler soll nicht nur deutsch dastehen, er soll auch bedienbar
  // bleiben. `data` und `i18n` sind ZWEI verschiedene Dateien aus demselben
  // Paket; wer sie vertauscht, bekommt einen Waehler, der zwar hochkommt, aber
  // keine Emojis mehr findet. Das faellt nur auf, wenn wirklich getippt wird.
  await oeffneWaehler(page);
  const host = page.locator(HOST);
  await expect(host.getByPlaceholder(DEUTSCH.suche)).toBeVisible();

  // Gesucht wird auf Englisch: `i18n` uebersetzt nur die Bedienoberflaeche, die
  // Emoji-Datenbank selbst ist englisch verschlagwortet. Genau darum sind es
  // zwei getrennte Dateien.
  await host.getByPlaceholder(DEUTSCH.suche).fill('heart');
  // Die Treffer sind die einzigen Knoepfe mit `aria-selected`; die Kategorie-
  // Reiter darueber haben keins.
  const treffer = host.locator('button[aria-selected]').first();
  await expect(treffer).toBeVisible();
  await treffer.click();

  const gewaehlt = await page.evaluate(async () => {
    const m = await import('/tests/emoji-picker-offline.mount.ts');
    return m.readPicked();
  });
  expect(gewaehlt.length, 'Auswahl kam nicht beim Aufrufer an').toBeGreaterThan(0);
});
