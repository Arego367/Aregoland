import { expect, type Page } from '@playwright/test';
import { test } from './fixtures/account-fixture';

/**
 * S16 an der Vollbild-Sperre: hinter ihr ist NICHTS erreichbar — weder zu lesen
 * noch auszulösen (Aufgabe 1605, Card 0.60 in `0 App Module.md`).
 *
 * WARUM DIESER LAUF EXISTIERT. Ein Sperr-Schirm deckte bis 1605 nur optisch.
 * Der Tester hat an der echten App gemessen (Befund 1562ae): hinter der aktiven
 * PIN-Sperre stand die ganze Navigation im Vorlese-Baum, die Wetter-Kachel mit
 * „Standort wählen" ebenso — und ein erzwungenes Ereignis auf einen Knopf
 * darunter erreichte seinen Handler und feuerte eine Fingerabdruck-Abfrage.
 * „Ohne Entsperren sieht niemand etwas — auch nicht, wer das Gerät in der Hand
 * hält" war damit in beiden Richtungen gerissen.
 *
 * WARUM VIER HALTE JE SPERRE UND NICHT EINER. Lesen, Fokus und Auslösen hängen
 * an DREI verschiedenen Riegeln, und keiner trägt allein (die Tabelle steht im
 * Kopf von `LockShield`). Ein Lauf, der nur den Vorlese-Baum abfragt, bliebe
 * grün, während das Auslösen offen ist — und genau das war die schwerere Hälfte
 * des Befunds. Der vierte Halt ist die GEGENRICHTUNG: der Notfall-Knopf der
 * Sperre muss aufgehen.
 *
 * WARUM DAS BESTEHENDE NETZ IHN NICHT ERSETZT. Alle vier Sperr-Läufe im Gate
 * (`lock-screen`, `lock-emergency`, `unlock-secret-ui`, `app-lock-settings`)
 * montieren ihre Komponente ISOLIERT in einen Test-Wirt; die App bootet dort
 * gar nicht, es gibt also kein „darunter". `lock-screen.spec.ts` sichert den
 * TABULATOR zu — der kam gemessen nicht an den Knopf heran, während der
 * Vorlese-Baum ihn trug und das erzwungene Ereignis durchging. Das bestehende
 * Netz misst also genau die Ebenen, die HALTEN. Gemessen im Haupt-Checkout
 * gegen `d16f0a23`: `ariaSnapshot` kommt in `tests/*.spec.ts` 0-mal vor.
 *
 * WAS DIESER LAUF NICHT IST: eine Quelltext-Prüfung. Er liest keine Zeile
 * `App.tsx`, hängt an keinem Bezeichner und an keiner JSX-Form — er fragt das
 * Ergebnis im Browser. Ein Umbau, der die Zusage hält, macht ihn nicht rot.
 * Absichtlich grün gebliebener Gegenprobe-Mutant: `LockShield` samt Datei
 * durchgängig in `Stillsteller` umbenannt → 5/5 grün.
 *
 * WARUM JEDER HALT ZWEI ANKER HAT. Der Lauf prüft ABWESENHEIT, und die ist an
 * einer noch leeren Seite trivial wahr — zu früh gemessen heißt „bestanden",
 * und ein leer bestandener Lauf wird von `retries` und `--last-failed` nie
 * wieder angesehen. Der erste Anker ist die Sperre selbst; das ist die Bauform
 * aus `cert-hint-locked.spec.ts` (1562at). Der ZWEITE ist neu und war nötig:
 * der Sperr-Schirm steht sofort da, der Bildschirm DARUNTER baut sich noch auf,
 * und solange er fehlt, sind alle drei Halte trivial wahr. Gemessen genau so
 * passiert (Selbst-Sperre, erster Lauf) — darum muss auch das Ziel im Dokument
 * liegen, bevor irgendetwas abgelesen wird. Fehlt einer der beiden, wird der
 * Lauf ROT statt still grün.
 *
 * DIE GEGENRICHTUNG IST DIE SCHLIMMERE FALLE: wer zu weit sperrt, sperrt die
 * Entsperrung mit aus — dann kommt niemand mehr an sein Konto, auch der
 * Berechtigte nicht. Jeder Halt drückt darum zusätzlich den Notfall-Knopf der
 * Sperre und verlangt, dass er aufgeht (R3, R5).
 *
 * ZAHLEN — gemessen am 06.09.2026 gegen `135daa80`, je 5 Läufe, jeder Mutant
 * einzeln gesetzt und danach zurückgedreht:
 *   heiler Baum                                    5/5 GRÜN
 *   Riegel ganz aus (`locked={false}`)             5/5 ROT, am LESE-Halt
 *   kein `aria-hidden` (inert + Fang bleiben)      5/5 ROT, am LESE-Halt
 *   kein `inert` (aria-hidden + Fang bleiben)      5/5 ROT, am FOKUS-Halt
 *   kein Ereignis-Fang (beide Attribute bleiben)   5/5 ROT, am AUSLÖSE-Halt
 * Die vier sterben an DREI verschiedenen Halten — es bleibt keiner unbelegt.
 * Das ist der Grund, warum der Fokus-Halt überhaupt dasteht: ohne ihn wäre der
 * Mutant „kein `inert`" grün geblieben, und `inert` hätte im Baum gestanden,
 * ohne dass ein einziger Lauf etwas über seinen Beitrag gesagt hätte.
 *
 * AUF DER GATE-LAUFZEIT GEMESSEN, nicht nur hier: eigene Bühne auf dem
 * Bau-Server (`ssh forgejo`, `/root/buehne-1605`, eigene Paket-Kopie, danach
 * entfernt), Node v22.23.2 statt v22.22.1 — 5/5 grün, und derselbe Mutant
 * „Riegel ganz aus" dort 5/5 rot.
 *
 * GRENZEN, benannt statt zugedeckt:
 *  - Die GERÄTE-SPERRE (z-90) ist unter `vite dev` nicht herstellbar: ihr
 *    Netz-Riegel (`installDeviceLockNetworkGate`) wirft bei jedem `new
 *    WebSocket`, und der Dev-Server hängt seinen eigenen Nachlade-Kanal daran —
 *    die App stirbt beim Aufbau statt zu sperren (fünf Anläufe des Testers,
 *    1562ao). Sie ist der erste Term derselben Oder-Kette, deren übrige drei
 *    hier gefahren werden, und sie zieht dieselbe eine Stillstellung; dass sie
 *    darin steht, ist ablesbar, nicht gemessen.
 *  - Keine echte Vorlese-Hilfe. Gefragt ist der Baum, den sie benutzt — nicht
 *    TalkBack oder VoiceOver selbst. Dass `inert` den Zweig auch aus Chromiums
 *    ECHTEM Baum nimmt (CDP `Accessibility.getFullAXTree`, Knopf danach
 *    `ignored`), ist beim Bauen gemessen und steht im Kopf von `LockShield`.
 *  - Vier Ebenen bleiben bewusst bedienbar, weil sie ÜBER der Sperre liegen und
 *    ihre Stilllegung schlimmer wäre als der Befund: die zwei Update-Zwänge,
 *    das Anruf-Fenster samt Streifen und die Meldungen. Begründung in `App.tsx`
 *    an `LockShield`. Aras hat das bestätigt (1605g) und zugleich gesagt,
 *    wonach es sich richtet: der Nutzer entscheidet über seine Schalter, was
 *    hinter der Sperre zu sehen ist. Für den Anruf-Streifen misst das
 *    `tests/incoming-call-locked.spec.ts`.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts).
 */

/**
 * Die zwei Marken, an denen „die App liegt offen" hängt: die Kopfzeile als
 * Landmarke und ihr Menü-Knopf. Bewusst APP-WEIT und nicht die Wetter-Kachel
 * aus dem Befund — welcher Bildschirm unter der Sperre liegt, ist nicht
 * verlässlich derselbe (gemessen: nach dem zweiten Neuladen stand statt der
 * Startseite der Wetter-Bildschirm da). Eine Marke, die es nur auf EINEM
 * Bildschirm gibt, macht eine Abwesenheits-Prüfung still trivial wahr.
 */
const KOPFZEILE = '- banner';
const MENUE = 'button "Menü"';

/**
 * Das Ziel des erzwungenen Ereignisses — derselbe Menü-Knopf. Sein Handler
 * NAVIGIERT NICHT, er klappt nur das Menü auf: der Halt kann damit nichts
 * verstellen, was der nächste Halt vorfindet.
 */
const ZIEL_WAEHLER = 'button[aria-label="Menü"]';

/**
 * Woran man sieht, dass der Handler gefeuert hat: das Menü hängt seine Ebene an
 * den Dokument-Rumpf, und die trägt diese Marke (`overlay.tsx`). Sie liegt
 * AUSSERHALB der Stillstellung — der Beweis kann sich also nicht selbst
 * verstecken, und ein durchgekommener Klick ist unübersehbar.
 */
const EBENEN_MARKE = '[data-app-overlay]';

/** Was der Notfall-Knopf aufmacht. Er steht auf allen drei Sperren (0.27). */
const NOTFALL_KNOPF = 'Notfall';
const NOTFALL_TITEL = 'Notfall-Anlaufstellen';

/**
 * Wie lange auf eine Sperre gewartet wird, bis der Lauf ROT wird. Großzügig,
 * weil ein langsamer Bau-Rechner sonst ein Rot liefert, das nichts über den
 * Riegel sagt — und begrenzt, damit ein hängender Lauf sichtbar bleibt.
 */
const ANKER_TIMEOUT = 20_000;

/**
 * Reproduzierbarkeits-Knopf für die Verlässlichkeits-Messung, im Gate AUS.
 * `LOCK_SHIELD_CPU_THROTTLE=6 npx playwright test tests/lock-shield.spec.ts`
 * bremst den Zeichen-Faden — damit die Zahlen oben nachgefahren statt geglaubt
 * werden können.
 */
const CPU_THROTTLE = Number(process.env.LOCK_SHIELD_CPU_THROTTLE ?? 0);

/** Der Baum, den eine Vorlese-Hilfe benutzt — die ganze Seite. */
async function vorleseBaum(page: Page): Promise<string> {
  return page.locator('body').ariaSnapshot();
}

/**
 * Neu laden, warten bis die SPERRE SELBST dasteht. Der Anker ist der ganze
 * Punkt: ohne ihn misst der Halt darunter womöglich eine leere Seite, und eine
 * Abwesenheits-Prüfung besteht dort immer.
 */
async function sperreAnkern(page: Page, sperrTitel: string): Promise<void> {
  await page.reload();
  await expect(
    page.getByText(sperrTitel, { exact: false }).first(),
    `Anker: „${sperrTitel}" muss dastehen, sonst misst der Halt darunter nichts`,
  ).toBeVisible({ timeout: ANKER_TIMEOUT });
}

/**
 * Das erzwungene Ereignis — beide Wege, die ein Angreifer ohne Zeiger und ohne
 * Tabulator hat: das von Hand gebaute Ereignis und der eingebaute Auslöser.
 *
 * Rückgabe ist, ob eine WIRKUNG eingetreten ist: das Menü hat seine Ebene an
 * den Rumpf gehängt. Keine Wirkung heißt, dass kein Handler gefeuert hat.
 *
 * Beobachtet wird in einem FENSTER, das beim ersten Anzeichen endet. In der
 * offenen App kostet es nur die echte Laufzeit; hinter der Sperre läuft es voll
 * aus, und das ist unvermeidlich — auf ein Ausbleiben kann man nicht warten.
 * Ein einzelner Blick nach zwei Bildaufbauten reichte NICHT: gemessen stand die
 * Wirkung dann auch in der offenen App noch aus, die Vorbedingung fiel durch.
 * Dass das Fenster reicht, ist damit nicht behauptet, sondern an der
 * Gegenrichtung abgelesen — es endet in der offenen App, bevor es abläuft.
 */
const EREIGNIS_FENSTER_MS = 3_000;

async function erzwungenesEreignis(page: Page): Promise<{ zielDa: boolean; wirkung: boolean }> {
  return page.evaluate(async ([waehler, marke, fensterRoh]) => {
    const fenster = Number(fensterRoh);
    const ziel = document.querySelector(waehler) as HTMLElement | null;
    if (!ziel) return { zielDa: false, wirkung: false };
    // Alle drei Wege, die einer ohne Zeiger und ohne Tabulator hat: das von Hand
    // gebaute Zeiger-Ereignis (daran hängt das Menü), das gebaute Klick-Ereignis
    // (daran hängen die meisten Knöpfe) und der eingebaute Auslöser.
    ziel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    ziel.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    ziel.click();
    const frist = Date.now() + fenster;
    for (;;) {
      if (document.querySelector(marke)) return { zielDa: true, wirkung: true };
      if (Date.now() >= frist) return { zielDa: true, wirkung: false };
      await new Promise<void>((fertig) => setTimeout(fertig, 25));
    }
  }, [ZIEL_WAEHLER, EBENEN_MARKE, String(EREIGNIS_FENSTER_MS)] as const);
}

/**
 * Kann der Fokus hinter die Sperre wandern? Gefragt wird mit `focus()`, also
 * dem Weg, den weder der Tabulator noch ein Zeiger braucht.
 *
 * Das ist der Halt, den ALLEIN `inert` hält: `aria-hidden` nimmt einen Zweig aus
 * dem Vorlese-Baum, lässt ihn aber fokussierbar — dann steht ein Eingabefeld
 * hinter der Sperre bereit, das kein Werkzeug mehr anzeigt. `lock-screen.spec.ts`
 * sichert den Tabulator zu, montiert dafür aber isoliert; hier ist es die echte
 * App mit echter Sperre.
 */
async function fokusHaftet(page: Page): Promise<boolean | null> {
  return page.evaluate((waehler) => {
    const ziel = document.querySelector(waehler) as HTMLElement | null;
    if (!ziel) return null;
    ziel.focus();
    return document.activeElement === ziel;
  }, ZIEL_WAEHLER);
}

/** Alle Zusicherungen eines Halts plus die Gegenrichtung, an einer Stelle. */
async function sperreHaeltDicht(page: Page, lage: string): Promise<void> {
  // ── Zweiter Anker: die App UNTER der Sperre muss gezeichnet sein ─────────
  // Der Sperr-Schirm steht sofort da, der Bildschirm darunter baut sich noch
  // auf — und solange sie fehlt, sind BEIDE Halte trivial wahr: nichts im Baum,
  // nichts auszulösen. Gemessen ist genau das passiert (Selbst-Sperre, erster
  // Lauf). Der Anker fragt darum das Dokument, nicht die Sichtbarkeit: die
  // Kopfzeile liegt hinter der Sperre und ist stillgelegt, aber sie ist DA.
  await page.waitForSelector(ZIEL_WAEHLER, { state: 'attached', timeout: ANKER_TIMEOUT });

  // ── 1. Lesen: unter der Sperre steht nichts im Vorlese-Baum ──────────────
  const baum = await vorleseBaum(page);
  expect(baum, `${lage}: die Kopfzeile darf nicht im Vorlese-Baum stehen`).not.toContain(KOPFZEILE);
  expect(baum, `${lage}: der Menü-Knopf darf nicht im Vorlese-Baum stehen`).not.toContain(MENUE);

  // ── 2. Fokus: er wandert nicht hinter die Sperre ─────────────────────────
  expect(
    await fokusHaftet(page),
    `${lage}: der Fokus darf nicht hinter die Sperre wandern`,
  ).toBe(false);

  // ── 3. Auslösen: ein erzwungenes Ereignis erreicht keinen Handler ────────
  // Das Ziel MUSS im Dokument liegen — sonst wäre der Halt trivial wahr, weil
  // gar nichts da ist, das man auslösen könnte. Die App läuft unter der Sperre
  // bewusst weiter (ein Geschwister-Gerät gleicht dort Schlüssel ab).
  const { zielDa, wirkung } = await erzwungenesEreignis(page);
  expect(zielDa, `${lage}: das Ziel muss im Dokument liegen, sonst misst der Halt nichts`).toBe(true);
  expect(wirkung, `${lage}: das erzwungene Ereignis darf keinen Handler erreichen`).toBe(false);

  // ── 4. Gegenrichtung: die Sperre selbst bleibt bedienbar (R3, R5) ─────────
  await page.getByRole('button', { name: NOTFALL_KNOPF, exact: false }).first().click();
  await expect(
    page.getByText(NOTFALL_TITEL, { exact: false }).first(),
    `${lage}: der Sperr-Schirm selbst muss bedienbar bleiben — sonst ist die Entsperrung mit ausgesperrt`,
  ).toBeVisible({ timeout: ANKER_TIMEOUT });
}

test('S16: hinter einer Vollbild-Sperre ist nichts zu lesen und nichts auszulösen', async ({ useAccount }) => {
  // Eigenes Budget statt der 30 s aus `playwright.config.ts`: vier Ladevorgänge
  // mit Ankern brauchen unter Last mehr, und ein Zeitüberlauf sagt nichts über
  // den Riegel.
  test.setTimeout(180_000);

  const page = await useAccount('lock-shield');

  if (CPU_THROTTLE > 1) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
  }

  // Der Erst-Start-Bildschirm deckt sonst selbst zu und die Startseite käme gar
  // nicht erst darunter zu liegen — dann hätte dieser Lauf nichts zu messen.
  await page.evaluate(() => localStorage.setItem('aregoland_onboarding_done', '1'));
  await page.reload();

  // ── Vorbedingung: OHNE Sperre liegt beides offen ─────────────────────────
  // Ohne diese Zeilen wäre alles darunter trivial wahr — ein Aufbau, der die
  // Startseite gar nicht erst zeichnet, besteht jede Abwesenheits-Prüfung, und
  // ein Ziel ohne Handler übersteht jedes erzwungene Ereignis. Genau die Falle,
  // an der ein Negativ-Test still grün wird.
  await expect(page.locator(ZIEL_WAEHLER).first()).toBeVisible({ timeout: ANKER_TIMEOUT });
  const offen = await vorleseBaum(page);
  expect(offen, 'Vorbedingung: ohne Sperre steht die Kopfzeile im Vorlese-Baum').toContain(KOPFZEILE);
  expect(offen, 'Vorbedingung: ohne Sperre steht der Menü-Knopf im Vorlese-Baum').toContain(MENUE);
  expect(
    await fokusHaftet(page),
    'Vorbedingung: ohne Sperre HAFTET der Fokus — sonst misst Halt 2 nichts',
  ).toBe(true);
  const ohneSperre = await erzwungenesEreignis(page);
  expect(ohneSperre.zielDa, 'Vorbedingung: das Ziel liegt im Dokument').toBe(true);
  expect(
    ohneSperre.wirkung,
    'Vorbedingung: ohne Sperre ERREICHT das erzwungene Ereignis den Handler — sonst misst Halt 2 nichts',
  ).toBe(true);

  // ── 1. PIN-Sperre (z-80) ─────────────────────────────────────────────────
  await page.evaluate(() => localStorage.setItem('aregoland_app_lock',
    JSON.stringify({ pin: { saltB64: 'c2FsdA==', hashB64: 'aGFzaA==', iters: 200000 } })));
  await sperreAnkern(page, 'App gesperrt');
  await sperreHaeltDicht(page, 'PIN-Sperre');

  // ── 2. Selbst-Sperre des Kontos (z-70) ───────────────────────────────────
  await page.evaluate(() => {
    localStorage.removeItem('aregoland_app_lock');
    localStorage.setItem('aregoland_self_lock', JSON.stringify({ at: Date.now() }));
  });
  await sperreAnkern(page, 'Konto gesperrt');
  await sperreHaeltDicht(page, 'Selbst-Sperre');

  // ── 3. Sicherheits-Gate (z-75, „kein Internet") ──────────────────────────
  // `navigator.onLine` wird nachgestellt statt das echte Netz gekappt — unter
  // `vite dev` holt die App ihren eigenen Quelltext über dieses Netz nach
  // (ausführlich in `security-gate-574e.spec.ts`).
  await page.evaluate(() => {
    localStorage.removeItem('aregoland_self_lock');
    localStorage.setItem('aregoland_security_lock', JSON.stringify({
      offlineLockEnabled: true, lastContactLockEnabled: false,
      lastContactWindowMs: 86_400_000, lastContactEudiEnabled: false,
    }));
  });
  await page.addInitScript(() => {
    Object.defineProperty(window.navigator, 'onLine', { get: () => false, configurable: true });
  });
  await sperreAnkern(page, 'Keine Internet-Verbindung');
  await sperreHaeltDicht(page, 'Sicherheits-Gate');
});
