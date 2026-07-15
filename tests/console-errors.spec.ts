import { test, expect, type Page, type ConsoleMessage } from '@playwright/test';

/**
 * Konsolen-Fehler auf den ersten Schirmen — ECHT geprueft.
 *
 * Vorgeschichte: Diese Datei sammelte Fehler ein und schrieb sie nur per
 * console.log heraus („Total: 3 errors, 1 warnings"). Zusicherung: keine. Bei 50
 * Seitenfehlern waere sie gruen gewesen — niemand haette es gemerkt, denn ein
 * gruener Haken sagt „geprueft". Ein dritter Test (btoa/atob) ist raus: er baute
 * die Unicode-base64-Logik aus auth/share.ts im Test NACH und prueste seinen
 * eigenen Nachbau — die echten encodePayload/decodePayload klagt
 * app-runtime.spec.ts ein (und die steht im Gate).
 *
 * Jetzt gilt: ein unbehandelter Fehler auf Start- oder Dashboard-Schirm macht rot.
 * Das ist genau die „leise kaputt"-Klasse — ein Absturz beim Hochfahren faellt
 * sonst erst auf, wenn eine Handy-Version draussen ist.
 *
 * REICHWEITE — was hier ankommt und was nicht. Ein `console.error(...)` aus dem
 * APP-Quelltext erreicht diese Tests NIE: vite.config.ts setzt
 * `esbuild: { drop: ['console'] }`, und diese Option wirkt auf JEDE TS/TSX-
 * Umwandlung — auch auf dem Dev-Server, gegen den hier gemessen wird. (Der
 * Kommentar dort behauptet „Dev-Server unangetastet"; nachgemessen stimmt das
 * nicht — im ausgelieferten /src/main.tsx fehlt ein eingebautes console.error
 * spurlos. Eigenes Deckblatt, aufgefallen bei 784.) Geprueft ist darum:
 * unbehandelte Ausnahmen (`pageerror` — die kann kein Drop wegnehmen) und
 * Konsolen-Fehler, die der BROWSER selbst schreibt (404er, gescheiterte
 * Registrierungen, CSP). Belegt per Gegenprobe, nicht vermutet: ein `throw` beim
 * Start macht die beiden Tests unten rot, ein `console.error` an derselben Stelle
 * nicht. Wer den Drop fuer den Dev-Server abstellt, muss hier erneut gegenpruefen
 * — dann koennen 277 bisher stumme console-Aufrufe aus dem App-Code sichtbar
 * werden und diese Tests zu Recht oder zu Unrecht rot faerben.
 *
 * STEHT (noch) NICHT IM GATE. Bewusst so gelassen, nicht vergessen: die Datei
 * stand vorher nicht drin, und wer die Liste erweitert, vergroessert die Flaeche,
 * die einen Deploy blockieren kann. Der Kandidat waere sie: ~7 s, deterministisch,
 * lokal gruen verifiziert, und sie hat beim Bau sofort einen echten Fund gemacht
 * (404 auf /identity/revocation-check → jetzt per Attrappe bedient). Dagegen
 * spricht die Abhaengigkeit von KNOWN_DEV_NOISE unten: taucht neues Dev-Server-
 * Rauschen auf, waere das Gate falsch rot. Entscheidung gehoert an die KZ, nicht
 * in einen Nebensatz hier.
 */

/**
 * Bekanntes Rauschen des DEV-Servers, kein App-Fehler: der Service Worker wird
 * erst beim echten Build erzeugt. Im Dev antwortet Vite auf /sw.js mit dem
 * index.html-Fallback (MIME text/html) → die Registrierung scheitert. In der
 * gebauten App gibt es die Datei; dort tritt das nicht auf.
 *
 * Bewusst eng gefasst und je Eintrag begruendet: eine breite Regel (etwa alle
 * 404er) wuerde echte Fehler mitverschlucken — dann waere der Test wieder nur
 * Deko.
 */
const KNOWN_DEV_NOISE: { pattern: RegExp; grund: string }[] = [
  { pattern: /Failed to register a ServiceWorker/i, grund: 'Dev-Server liefert kein /sw.js' },
  { pattern: /unsupported MIME type \('text\/html'\)/i, grund: 'Folge desselben /sw.js-Fallbacks' },
];

interface Collected {
  text: string;
  url: string;
}

function isNoise(e: Collected): boolean {
  if (KNOWN_DEV_NOISE.some((n) => n.pattern.test(e.text))) return true;
  // Der begleitende Lade-Fehler traegt die URL, nicht den Grund im Text
  // („Failed to load resource: …404"). Nur fuer genau /sw.js durchlassen.
  return /\/sw\.js(\?|$)/.test(e.url);
}

/** Sammelt Konsolen-Fehler UND unbehandelte Ausnahmen ab sofort. */
function collectErrors(page: Page): Collected[] {
  const errors: Collected[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() === 'error') errors.push({ text: msg.text(), url: msg.location().url });
  });
  page.on('pageerror', (err) => {
    errors.push({ text: `PAGE ERROR: ${err.message}`, url: '' });
  });
  return errors;
}

/** Fehler ohne das bekannte Dev-Rauschen — das, was wirklich zaehlt. */
function realErrors(errors: Collected[]): string[] {
  return errors.filter((e) => !isNoise(e)).map((e) => `${e.text}${e.url ? ` @ ${e.url}` : ''}`);
}

test('Die Sammlung sieht ueberhaupt Fehler', async ({ page }) => {
  // Kontrolle der Messsonde, kein Selbstzweck: sie belegt, dass die Zuhoerer
  // wirklich haengen. Ohne sie waeren die beiden Tests unten auch dann gruen,
  // wenn gar nichts mehr ankommt — und wuerden nichts mehr pruefen. Genau daran
  // krankte die alte Fassung: sie mass, ohne je zu belegen, dass sie misst.
  const errors = collectErrors(page);
  await page.goto('/');

  await page.evaluate(() => {
    console.error('PRUEFSONDE: absichtlicher Konsolen-Fehler');
    setTimeout(() => {
      throw new Error('PRUEFSONDE: absichtliche Ausnahme');
    }, 0);
  });

  await expect
    .poll(() => errors.filter((e) => e.text.includes('PRUEFSONDE')).length, { timeout: 5000 })
    .toBe(2);

  // Und die Sonden-Fehler sind KEIN Rauschen — sonst wuerde der Filter unten
  // alles wegwerfen und die Tests waeren wieder blind.
  expect(realErrors(errors).filter((e) => e.includes('PRUEFSONDE'))).toHaveLength(2);
});

test('Startseite kommt ohne Fehler hoch', async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto('/');
  // Auf echten Inhalt warten, nicht auf eine feste Zeit: erst wenn ein Knopf
  // steht, hat React gerendert — vorher haette der Test nichts zu sehen.
  await page.waitForSelector('button', { state: 'visible' });

  expect(realErrors(errors), 'Fehler beim Hochfahren der Startseite').toEqual([]);
});

test('Nach dem Anlegen einer Identitaet kommt das Dashboard ohne Fehler hoch', async ({ page }) => {
  // ID-Kollisionspruefung deterministisch auf „frei" — sonst haengt createIdentity
  // am Netz. Gleiches Muster wie call-2ctx-e2e.spec.ts.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server — die Abfrage
  // liefe sonst in einen 404 (Chromium schreibt den in die Konsole). Die Antwort
  // eines echten Servers fuer ein nicht gesperrtes Geraet ist genau das hier.
  // Bewusst als Attrappe statt als Ausnahme in KNOWN_DEV_NOISE: eine Ausnahme
  // muesste ALLE 404er durchlassen und wuerde echte Fehler mitverschlucken.
  // KEIN echter Fehler, der hier stummgeschaltet wird: den Endpunkt gibt es
  // (signaling-server/server.js, POST /identity/revocation-check), und die App
  // behandelt seinen Ausfall sicher — src/app/auth/device-revocation.ts:150
  // `if (!resp.ok) return; // Server-Fehler → niemals löschen`, dazu ein `catch`,
  // das ebenso aussteigt. Der Konsolen-Eintrag bleibt trotzdem stehen.
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );

  await page.goto('/');
  // Die ECHTE Identitaets-Erzeugung der App nutzen statt ein Seed von Hand: ein
  // frei erfundenes localStorage-Objekt (so lief die alte Fassung) haelt der
  // Bootstrap fuer ungueltig und legt still eine frische Identitaet an — geprueft
  // waere dann ein anderer Zustand als gedacht.
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Konsolen Tester');
  });

  // Erst NACH dem Anlegen zuhoeren: gemessen wird das Hochfahren MIT Identitaet.
  const errors = collectErrors(page);
  await page.goto('/');
  await page.waitForSelector('button', { state: 'visible' });

  expect(realErrors(errors), 'Fehler beim Hochfahren mit Identitaet').toEqual([]);
});
