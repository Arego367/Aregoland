import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Seitenrand — die senkrechte Kante (0.1.50).
 *
 * Klagt ein, was 0.1.50 verspricht: Kopf, Leiste darunter und Inhalt stehen auf
 * DERSELBEN senkrechten Linie. Ein Versatz von 4 px ist auf dem Handy sofort zu
 * sehen, weil er dreifach übereinander steht — genau so ist die Regel entstanden
 * (die Such-Leisten in Menschen und Einstellungen standen auf 12 zwischen einem
 * Kopf auf 16 und einer Liste auf 16).
 *
 * **Gemessen wird die gezeichnete Kante, nicht der Klassenname.** Gelesen wird
 * `padding-inline-*` aus `getComputedStyle`, also der aufgelöste Pixelwert. Das
 * ist der Unterschied, auf den es hier ankommt:
 *   - `p-4` und `px-4` sind zwei Schreibweisen für denselben Rand. Ein Zähler
 *     über Klassennamen meldet das als Unterschied — ein Treffer, der keiner ist.
 *   - Umgekehrt ergibt `px-4` in einem Elternteil mit eigener Polsterung eine
 *     ANDERE Kante als im nächsten. Der Klassenname sieht gleich aus, die Linie
 *     nicht.
 *   - `padding-inline` löst zudem RTL mit auf: gemessen wird „Anfang/Ende", nicht
 *     „links/rechts" (0.3).
 *
 * **Was NICHT gemessen wird und warum:** nur die direkten Kinder des Seiten-
 * Rumpfs — Kopf, Leisten, Seiten-Körper. Das ist die Ebene, die 0.1.50 „die
 * Kante" nennt. Tiefer im Inhalt gilt die Innen-Stufe (12 px in einer Karte),
 * und die hängt davon ab, worin ein Element sitzt; sie hier mitzuprüfen hiesse
 * raten und würde falsche Treffer erzeugen.
 */

/** Stufe „Rand" aus 0.1.50 bei normaler Dichte. */
const EDGE_PX = 16;

/**
 * Wieviel Abweichung durchgeht. Nicht 0, weil der Browser Sub-Pixel rechnet
 * (`calc(var(--spacing)*4)`); aber deutlich unter 4 px, denn 4 px ist genau der
 * Versatz, der diese Regel ausgelöst hat.
 */
const TOLERANCE_PX = 0.5;

/**
 * Die benannten Ausnahmen aus 0.1.50 — mit Namen und Grund, nicht als stille
 * Lücke. Wer hier etwas einträgt, trägt es auch in 0.1.50 ein.
 */
const NAMED_EXCEPTIONS: { screen: string; edgePx: number; why: string }[] = [
  {
    screen: 'calendar',
    edgePx: 8,
    why: 'Monatsgitter: sieben Spalten müssen nebeneinander passen, 16 px machten jede gut 4 px schmaler (0.1.50).',
  },
];

/**
 * Die schmalste Fensterbreite, auf der die Kalender-Werkzeugleiste einzeilig
 * bleiben muss.
 *
 * **Diese Zahl ist mit Absicht schlechter als früher.** Sie stand auf 360 px,
 * solange „Heute" im Profil-Menü lag. Aras hat den Knopf zurück in die Leiste
 * verlangt (Support #118, 1388: „Ne das muss zurück auf jeden fall") — mit
 * ausgesprochenem Preis, und der Preis ist genau diese Schwelle. Sie wird hier
 * nicht heimlich gesenkt, sondern auf die neue Wirklichkeit gestellt:
 *
 *   Reiter 152 + Lücke 4 + rechte Gruppe 207 (Heute 48 + Lücke 2 + Datums-
 *   Gruppe 157) = 363 px am heutigen Tag, **372 px am breitesten Tag des
 *   Jahres**. Kopf innen = Fensterbreite − 32, also einzeilig ab **404 px**.
 *
 * Festgenagelt ist hier **412 px** (Pixel-Breite, ein echtes Gerät statt einer
 * ausgedachten Zahl): 380 px Platz gegen 372 px Bedarf = **8 px Reserve**. Das
 * ist derselbe Schnitt wie vorher, als 6 px Reserve auf 360 px standen — wer
 * der Leiste noch etwas hinzufügt, verbraucht sie und wird rot. Die Schwelle
 * wandert dann nach oben; zurückgeholt wird sie nicht.
 *
 * **Was der Rückbau NICHT anfasst: den Rand.** Der krumme 4-px-Seitenrand, auf
 * dem die Leiste bis zum 06.08.2026 stand, kommt nicht zurück — den prüft der
 * Kalender-Fall oben weiter streng gegen 16 px. Das ist der Prüfstein aus
 * 0.1.50: sieben Wochentage sind sieben, daran ist nichts zu gestalten, also
 * weicht dort die Kante; ein Knopf in einer Leiste ist gestaltbarer Inhalt und
 * macht die Kante NICHT krumm. Geändert hat sich nur, welche Antwort wir auf
 * „passt nicht in eine Zeile" geben: früher den Knopf herausnehmen, jetzt den
 * Umbruch hinnehmen.
 *
 * Unter 404 px ist die Leiste also **zweizeilig** — auf 360 px (häufigste
 * Android-Breite), auf 390/393 px (iPhone 14/15, Pixel 7) und auf 320 px
 * (Altgerät). Das ist die bewusste Antwort und keine Lücke: eine Leiste, die
 * umbricht, ist bedienbar; eine mit zu kleinen Tap-Zielen nicht.
 */
const CALENDAR_BAR_SINGLE_LINE_FROM = 412;

/**
 * Die schmalste Breite, auf der die Leiste überhaupt noch bedient wird — dort
 * ist der Druck, an den Trefferflächen zu sparen, am grössten.
 *
 * Getrennt von der Schwelle darüber, seit die beiden auseinanderfallen (1388).
 * Vorher waren sie dieselbe Zahl, und der Tap-Ziel-Lauf hätte sich mit ihr
 * stillschweigend auf eine bequemere Breite verschoben: geprüft würde dann
 * genau dort nicht mehr, wo es eng wird.
 */
const CALENDAR_BAR_NARROWEST = 360;

/** Höhe der Leiste in einer Zeile; zwei Zeilen sind 96. */
const CALENDAR_BAR_ONE_LINE_MAX_H = 72;

/**
 * Gemessen wird in der GEBÜNDELTEN Schrift, nicht in der des Rechners.
 *
 * Die Leiste wird an ihrer Textbreite gemessen — und Textbreite hängt an der
 * Schrift, die wirklich zeichnet. Die Standard-Einstellung („system") ist dafür
 * unbrauchbar: sie ist eine Wunschliste (`ui-sans-serif, system-ui, …`), und
 * welche Schrift daraus wird, entscheidet der Rechner. Dieselbe Leiste, derselbe
 * Code, zwei Ergebnisse:
 *
 *   - Bau-Server (`fc-match system-ui` → WenQuanYi Zen Hei): Reiter 137 px,
 *     Datums-Gruppe bis 149 px → 290 von 328 px. Passt jeden Tag im Jahr.
 *   - Entwickler-Rechner mit DejaVu Sans: Reiter 169 px, Datums-Gruppe bis
 *     166 px → 339 von 328 px. Bricht um.
 *
 * Der Test war damit kein Test, sondern eine Ortsangabe: grün im Gate, rot beim
 * Entwickler, und keiner von beiden misst etwas über die Leiste (1047).
 *
 * „legible" (Atkinson Hyperlegible) ist die Antwort darauf: eine ECHTE
 * Einstellung der App, deren Datei im Bündel liegt (`styles/fonts.css`,
 * `/public/fonts`). Gleiche Bytes auf jedem Rechner, also gleiche Breite. Sie
 * ist zudem breiter als die schmalen Handy-Schriften (Roboto, SF) — wer hier
 * besteht, besteht dort erst recht.
 *
 * NICHT geprüft wird „dyslexic" (OpenDyslexic): die braucht **451 px** und ist
 * damit auch auf 412 px zweizeilig, egal was in der Leiste steht (gemessen mit
 * dem zurückgeholten „Heute"-Knopf, 1388; ohne ihn waren es 392). Das ist
 * bewusst so — dieselbe Abwägung wie bei 320 px weiter oben: eine umbrechende
 * Leiste ist bedienbar, eine gequetschte Legasthenie-Schrift wäre es nicht.
 */
const CALENDAR_BAR_FONT = 'legible';
const CALENDAR_BAR_FONT_FAMILY = 'Atkinson Hyperlegible';

/**
 * Randbündig (Stufe 0) ist erlaubt und gewollt — aber nur, wenn der Rand eine
 * Ebene tiefer wandert. Ein Container auf 0, in dem auch die Zeile auf 0 steht,
 * ist keine randbündige Liste, sondern eine vergessene Polsterung. Genau diese
 * Unterscheidung prüft `assertFlushCarriesEdge` unten.
 *
 * Nicht geprüft wird der Fall „Container auf 0 in einer schon gepolsterten
 * Fläche" (die beiden Wolke-Ordnerlisten): die sitzen in einem Dialog, und
 * Dialoge sind nicht Teil dieser Messung.
 */
const FLUSH_PX = 0;

interface EdgeBox {
  /** Kurzbeschreibung für die Fehlermeldung — Tag + erste Klassen. */
  label: string;
  start: number;
  end: number;
  /** Kante des ersten Nachfahren, der überhaupt einen Rand trägt (für Stufe 0). */
  innerStart: number | null;
}

interface ScreenEdges {
  header: EdgeBox | null;
  children: EdgeBox[];
}

/**
 * Identität anlegen und die App hochfahren.
 *
 * Die ECHTE `createIdentity` der App statt eines erfundenen localStorage-Objekts
 * — ein selbstgebautes hält der Bootstrap für ungültig und legt still eine
 * frische Identität an; geprüft wäre dann ein anderer Zustand als gedacht
 * (gleiche Begründung wie in `console-errors.spec.ts`).
 */
async function openApp(page: Page): Promise<void> {
  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server. Ohne diese
  // beiden Attrappen hängt das Anlegen am Netz bzw. läuft in einen 404.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  // 1159: Die Fern-Stilllegung fragt an denselben Kontakt-Momenten ihren eigenen
  // Briefkasten ab. Ohne Attrappe daneben laeuft sie in denselben 404 wie der
  // Widerruf darueber — den Endpunkt gibt es (POST /identity/suspension-check),
  // nur nicht vor dem Dev-Server. Wer hier eine Attrappe braucht, braucht immer
  // beide.
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );

  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Rand Tester');
    // Ohne diese beiden liegt die Willkommen-Fläche als `fixed inset-0` ÜBER dem
    // Dashboard: die Kacheln sind messbar, aber nicht klickbar — gemessen würde
    // still der Bildschirm dahinter. Wieder die echten Funktionen der App statt
    // von Hand geschriebener Einträge (die Fassungs-Nummer der Erklärung steckt
    // in `recordPrivacyConsent`).
    //
    // Die Willkommen-Fläche hängt an `fsk.verified`, nicht an der Zustimmung —
    // die Zustimmung ist nur ihr erster Schritt. Beides ist also nötig.
    //
    // TESTPHASE: die Stufe ist heute freie Selbstauskunft, `method: "self"` ist
    // der normale Weg und kein umgangener Schutz (siehe „KZ Inhalt" → EUDI).
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' });
  });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });

  // Wirklich frei? Eine Vollbild-Fläche über dem Dashboard würde jeden Klick
  // schlucken, und gemessen würde still der Bildschirm dahinter.
  await expect(page.getByRole('heading', { name: /Willkommen bei Aregoland/i })).toHaveCount(0);
}

/**
 * Die Kanten des gerade sichtbaren Bildschirms messen.
 *
 * Der Seiten-Rumpf wird über den sichtbaren `<header>` gefunden, der NICHT in
 * einem Dialog sitzt: Blätter und Dialoge bringen eigene Köpfe mit (0.1.8) und
 * haben ihre eigene Stufen-Wahl — sie hier mitzumessen verwechselte zwei
 * Regeln. Gemessen werden der Kopf selbst und seine sichtbaren Geschwister.
 */
async function measureScreen(page: Page): Promise<ScreenEdges> {
  return page.evaluate(() => {
    const visible = (el: Element): boolean => {
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };

    const describe = (el: Element): string => {
      const cls = (el.getAttribute('class') ?? '')
        .split(/\s+/)
        .filter((c) => /^(p|px|ps|pe)-|overflow-|flex-1|border-b/.test(c))
        .slice(0, 4)
        .join(' ');
      return `<${el.tagName.toLowerCase()}${cls ? ` class="${cls}…"` : ''}>`;
    };

    const edgeOf = (el: Element) => {
      const cs = getComputedStyle(el);
      return {
        start: parseFloat(cs.paddingInlineStart) || 0,
        end: parseFloat(cs.paddingInlineEnd) || 0,
      };
    };

    /**
     * Die Kante „der Zeile" in einem randbündigen Container.
     *
     * Gesucht wird eine WIEDERHOLTE Zeile: mindestens zwei Geschwister mit
     * demselben Rand. Das ist der Unterschied zwischen einer Liste und allem
     * anderen — und er ist nötig, damit die Prüfung keine Treffer meldet, die
     * keine sind. Der erste Anlauf nahm einfach den ersten Nachfahren mit Rand
     * und schlug prompt in Menschen an: bei leerem Konto steht dort die
     * Leer-Ansicht (ein einzelner, mittig gesetzter Block auf 32 px). Die ist
     * kein Zeilen-Rand, sondern eine Karte — genau die Verwechslung, vor der
     * 0.1.50 bei den Spaltenbreiten warnt.
     *
     * Findet sich keine wiederholte Zeile (leere Liste, andere Struktur), gibt
     * es hier NICHTS zu sagen — lieber schweigen als raten.
     */
    const rowEdgeOf = (root: Element, maxDepth = 4): number | null => {
      let level: Element[] = [root];
      for (let d = 0; d < maxDepth && level.length; d++) {
        const next: Element[] = [];
        for (const parent of level) {
          const counts = new Map<number, number>();
          for (const el of parent.children) {
            if (!visible(el)) continue;
            next.push(el);
            const { start } = edgeOf(el);
            if (start > 0) counts.set(start, (counts.get(start) ?? 0) + 1);
          }
          for (const [px, n] of counts) if (n >= 2) return px;
        }
        level = next;
      }
      return null;
    };

    const headers = [...document.querySelectorAll('header')].filter(
      (h) => visible(h) && !h.closest('[role="dialog"]') && !h.closest('[role="alertdialog"]'),
    );
    const header = headers[0] ?? null;
    if (!header || !header.parentElement) return { header: null, children: [] };

    const box = (el: Element) => {
      const { start, end } = edgeOf(el);
      return { label: describe(el), start, end, innerStart: start === 0 ? rowEdgeOf(el) : null };
    };

    const root = header.parentElement;
    const children = [...root.children]
      .filter((el): el is Element => el !== header && visible(el))
      // `sr-only`-Meldebereiche und ähnliche Hilfs-Knoten tragen keine Kante.
      .filter((el) => !el.classList.contains('sr-only'))
      .map(box);

    return { header: box(header), children };
  });
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= TOLERANCE_PX;

/**
 * Alle Kanten eines Bildschirms gegen die Regel prüfen.
 *
 * Gesammelt wird ALLES, was abweicht, und erst am Ende einmal behauptet — sonst
 * meldet der Lauf den ersten Treffer und verschweigt die anderen vier. Wer eine
 * Regel app-weit zieht, will die ganze Liste sehen, nicht eine Fundstelle pro
 * Durchgang.
 */
async function expectEdgesAligned(page: Page, screen: string): Promise<void> {
  const allowed = NAMED_EXCEPTIONS.filter((e) => e.screen === screen);
  const { header, children } = await measureScreen(page);

  expect(header, `${screen}: kein Seiten-Kopf gefunden — der Bildschirm ist nicht hochgekommen`).not.toBeNull();
  const head = header!;

  const problems: string[] = [];

  // Der Kopf ist die Bezugskante, an der alles gemessen wird (0.1.50). Steht er
  // selbst falsch, sagt der Vergleich der Geschwister nichts mehr aus.
  if (!near(head.start, EDGE_PX)) {
    problems.push(
      `Der Kopf steht auf ${head.start} px statt ${EDGE_PX} — er ist die Bezugskante für alles andere.`,
    );
  }
  if (!near(head.start, head.end)) {
    problems.push(`Der Kopf ist links und rechts verschieden (${head.start} / ${head.end} px).`);
  }

  expect(
    children.length,
    `${screen}: unter dem Kopf steht nichts Messbares — dann prüft dieser Test nichts`,
  ).toBeGreaterThan(0);

  for (const b of children) {
    if (b.start === FLUSH_PX) {
      // Randbündig ist erlaubt (Stufe 0) — aber nur, wenn der Rand eine Ebene
      // tiefer wandert. Ohne gefundene Zeile gibt es nichts zu sagen.
      if (b.innerStart !== null && !near(b.innerStart, EDGE_PX)) {
        problems.push(
          `${b.label} ist randbündig (Stufe 0, erlaubt) — aber dann trägt die ZEILE den Rand, ` +
            `und die steht auf ${b.innerStart} px statt ${EDGE_PX}. So ist der Versatz nur eine Ebene tiefer versteckt.`,
        );
      }
      continue;
    }

    const exception = allowed.find((e) => near(b.start, e.edgePx));
    if (!exception && !near(b.start, EDGE_PX)) {
      problems.push(
        `${b.label} steht auf ${b.start} px, der Kopf auf ${head.start}. ` +
          `Kopf, Leiste und Inhalt gehören auf DIESELBE senkrechte Linie. ` +
          `Ist das gewollt, gehört es als benannte Ausnahme nach 0.1.50 UND in NAMED_EXCEPTIONS — nicht als stille Lücke.`,
      );
    }
    if (!near(b.start, b.end)) {
      problems.push(`${b.label} ist links und rechts verschieden (${b.start} / ${b.end} px).`);
    }
  }

  expect(problems, `Seitenrand „${screen}" (0.1.50):\n  - ${problems.join('\n  - ')}`).toEqual([]);
}

test.describe('Seitenrand (0.1.50)', () => {
  test('Startseite: Kopf und Inhalt stehen auf derselben Kante', async ({ page }) => {
    await openApp(page);
    await expectEdgesAligned(page, 'dashboard');
  });

  /**
   * Die Modul-Bildschirme über die Start-Kacheln. Angeklickt wird die stabile
   * Kachel-ID, nicht die deutsche Beschriftung — eine Umbenennung darf diesen
   * Test nicht rot färben (dieselbe Härtung wie in 0.1.1 / DashboardScreen).
   */
  for (const tile of ['menschen', 'calendar', 'kreis', 'diary', 'community', 'world', 'discover', 'cloud'] as const) {
    test(`Modul „${tile}": Kopf, Leiste und Inhalt stehen auf derselben Kante`, async ({ page }) => {
      await openApp(page);
      await page.getByTestId(`dashboard-tile-${tile}`).click();

      // Erst wenn ein Zurück-Pfeil da ist, sind wir wirklich weg von der
      // Startseite. Ohne diese Schranke misst eine gesperrte Kachel (Hinweis
      // statt Wechsel) einfach die Startseite ein zweites Mal — der Test wäre
      // grün, ohne den Bildschirm je gesehen zu haben.
      await page.waitForSelector('header button[aria-label]', { state: 'visible' });
      await expect(page.getByTestId(`dashboard-tile-${tile}`)).toHaveCount(0);

      await expectEdgesAligned(page, tile);
    });
  }

  /**
   * Die beiden Such-Leisten sind der Fall, an dem die Regel entstanden ist: sie
   * standen auf 12 zwischen einem Kopf auf 16 und einer Liste auf 16.
   *
   * Sie werden nur gerendert, wenn die Suche offen ist. Ohne das Aufklappen
   * misst der Test sie GAR NICHT — er wäre grün und der Fall, der das alles
   * ausgelöst hat, käme unbemerkt zurück. Darum hier ausdrücklich aufgeklappt
   * und danach geprüft, dass die Leiste auch wirklich da ist.
   */
  test('Menschen: die aufgeklappte Such-Leiste steht auf der Kante', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('dashboard-tile-menschen').click();
    await page.getByRole('button', { name: 'Menü' }).click();
    await page.getByRole('menuitem', { name: 'Suchen' }).click();

    const search = page.getByRole('searchbox', { name: 'Menschen, Nachrichten und Anrufe durchsuchen' });
    await expect(search, 'Such-Leiste nicht aufgeklappt — dann prüft dieser Test sie nicht').toBeVisible();
    await expectEdgesAligned(page, 'menschen');
  });

  /**
   * Der Gegenbeweis zur Ausrede „die Leiste ist zu breit für den Rand".
   *
   * Der Rand ist der normale — das prüft schon der Kalender-Fall oben. Dieser
   * Test hält die andere Hälfte fest: wie breit die Leiste dabei werden darf.
   *
   * Er ist nicht dazu da, den Umbruch zu verbieten (den hat Aras mit dem
   * „Heute"-Knopf ausdrücklich in Kauf genommen, 1388), sondern die Schwelle
   * festzunageln, ab der er passiert. Ohne ihn wäre sie ein Wert, den niemand
   * kennt: jede weitere Kleinigkeit in der Leiste schöbe sie ein Stück höher,
   * und irgendwann bräche die Leiste auf JEDEM Gerät um — ohne dass je eine
   * Entscheidung dazu gefallen wäre. Genau das soll hier auffallen.
   */
  test(`Kalender-Werkzeugleiste bleibt ab ${CALENDAR_BAR_SINGLE_LINE_FROM} px einzeilig`, async ({ page }) => {
    // Schrift VOR dem Hochfahren setzen, damit die App sie über ihren eigenen
    // Weg anwendet (loadTheme → applyTheme → `--app-font`). Von Hand gesetzt
    // wäre es ein Wettlauf gegen genau diesen Ablauf.
    await page.addInitScript((font) => {
      localStorage.setItem('aregoland_theme', JSON.stringify({ font }));
    }, CALENDAR_BAR_FONT);

    await openApp(page);
    await page.getByTestId('dashboard-tile-calendar').click();
    await page.waitForSelector('header button[aria-label]', { state: 'visible' });

    // Alltag ist die breiteste der drei Ansichten (Wochentag im Datum).
    await page.getByRole('tab', { name: 'Alltag' }).click();
    await page.setViewportSize({ width: CALENDAR_BAR_SINGLE_LINE_FROM, height: 800 });

    // `font-display: swap` heißt: der erste Anstrich steht in der Ersatz-Schrift
    // und wird erst getauscht, wenn die Datei da ist. Wer davor misst, misst
    // wieder die Schrift des Rechners — also den Fehler, den dieser Test
    // loswerden soll.
    await page.evaluate(async (family) => {
      await Promise.all([
        document.fonts.load(`700 12px "${family}"`),
        document.fonts.load(`600 14px "${family}"`),
      ]);
      await document.fonts.ready;
    }, CALENDAR_BAR_FONT_FAMILY);

    const m = await page.evaluate((family) => {
      const bar = [...document.querySelectorAll('div')].find(
        (d) =>
          d.className.includes('flex-wrap') &&
          d.className.includes('justify-between') &&
          d.querySelector('[role="tablist"]'),
      );
      if (!bar) return null;

      const cs = getComputedStyle(bar);
      const kids = [...bar.children] as HTMLElement[];
      const gap = parseFloat(cs.columnGap) || 0;
      // Alles aus dem DOM ableiten statt Zahlen festzuschreiben: kommt eine
      // dritte Gruppe in die Leiste, rechnet der Test sie von selbst mit.
      const verfuegbar =
        bar.clientWidth -
        (parseFloat(cs.paddingInlineStart) || 0) -
        (parseFloat(cs.paddingInlineEnd) || 0);
      const bedarf =
        kids.reduce((s, k) => s + k.getBoundingClientRect().width, 0) +
        gap * Math.max(0, kids.length - 1);

      // Die Datums-Beschriftung ist der einzige Teil, der sich TÄGLICH ändert:
      // in der Referenz-Schrift liegen zwischen „Fr, 5. Mai" (53 px) und
      // „Mo, 25. Sept." (74 px) volle 21 px. Ohne diesen Teil misst der Test nur
      // den heutigen Tag und ist an anderen Tagen ohne Codeänderung rot (1047).
      // Darum: den breitesten Tag des Jahres dazurechnen, statt ihn abzuwarten.
      //
      // Die Formatierung ist die aus `CalendarScreen.tsx` (Ansicht „alltag") —
      // wer sie dort ändert, ändert sie hier mit.
      const lang = document.documentElement.lang || 'de';
      const datumsText = (d: Date): string => {
        const wd = d.toLocaleDateString(lang, { weekday: 'short' }).replace(/\.$/, '');
        const dm = d.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
        return `${wd}, ${dm}`;
      };

      // Die Beschriftung wird über ihren INHALT gesucht, nicht über ihre Stelle
      // im Baum. „das erste span ausserhalb der Reiter" griff daneben, sobald
      // irgendwo ein weiteres span dazukam — und der Test rechnete dann still
      // mit Breite 0 weiter. Findet sich nichts, sagt der Test das lieber, als
      // eine Zahl zu erfinden.
      const heuteText = datumsText(new Date());
      const label = [...bar.querySelectorAll('span')].find(
        (s) => s.textContent?.trim() === heuteText,
      );
      if (!label) {
        return {
          hoehe: Math.round(bar.getBoundingClientRect().height),
          verfuegbar: Math.round(verfuegbar * 10) / 10,
          bedarf: Math.round(bedarf * 10) / 10,
          bedarfSchlimmsterTag: null as number | null,
          schlimmsterTag: '',
          heuteText,
          schriftAktiv: document.fonts.check(`700 12px "${family}"`),
          gezeichneteSchrift: getComputedStyle(bar).fontFamily.split(',')[0],
        };
      }

      const ls = getComputedStyle(label);
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = `${ls.fontWeight} ${ls.fontSize} ${ls.fontFamily}`;
      let breitestesDatum = { text: '', w: 0 };
      // Ein volles Jahr in einem Schaltjahr — 29. Februar ist mit drin.
      for (let mo = 0; mo < 12; mo++) {
        for (let day = 1; day <= 31; day++) {
          const d = new Date(2028, mo, day);
          if (d.getMonth() !== mo) continue;
          const t = datumsText(d);
          const w = ctx.measureText(t).width;
          if (w > breitestesDatum.w) breitestesDatum = { text: t, w };
        }
      }
      const heute = ctx.measureText(heuteText).width;

      return {
        hoehe: Math.round(bar.getBoundingClientRect().height),
        verfuegbar: Math.round(verfuegbar * 10) / 10,
        bedarf: Math.round(bedarf * 10) / 10,
        bedarfSchlimmsterTag:
          Math.round((bedarf + Math.max(0, breitestesDatum.w - heute)) * 10) / 10,
        schlimmsterTag: breitestesDatum.text,
        heuteText,
        // Beweis, dass die gebündelte Schrift wirklich zeichnet.
        schriftAktiv: document.fonts.check(`700 12px "${family}"`),
        gezeichneteSchrift: ls.fontFamily.split(',')[0],
      };
    }, CALENDAR_BAR_FONT_FAMILY);

    expect(m, 'Kalender-Werkzeugleiste nicht gefunden — dann prüft dieser Test nichts').not.toBeNull();

    // Ohne diese Schranke fällt der Test still auf die Schrift des Rechners
    // zurück und misst wieder etwas anderes als im Gate.
    expect(
      m!.schriftAktiv && m!.gezeichneteSchrift.includes(CALENDAR_BAR_FONT_FAMILY),
      `Gemessen wurde in „${m!.gezeichneteSchrift}" statt in der gebündelten „${CALENDAR_BAR_FONT_FAMILY}" — ` +
        `dann hängt das Ergebnis wieder am Rechner und sagt nichts über die Leiste.`,
    ).toBe(true);

    expect(
      m!.hoehe,
      `Die Kalender-Werkzeugleiste ist auf ${CALENDAR_BAR_SINGLE_LINE_FROM} px umgebrochen (${m!.hoehe} px hoch, ` +
        `braucht ${m!.bedarf} von ${m!.verfuegbar} px). ` +
        `Sie steht auf dem normalen Seitenrand (0.1.50) und muss dort einzeilig bleiben — ` +
        `wer ihr etwas hinzufügt, nimmt dafür etwas anderes heraus.`,
    ).toBeLessThanOrEqual(CALENDAR_BAR_ONE_LINE_MAX_H);

    expect(
      m!.bedarfSchlimmsterTag,
      `Die Datums-Beschriftung „${m!.heuteText}" steht nicht in der Leiste — dann ist die Formatierung ` +
        `in CalendarScreen.tsx (Ansicht „alltag") eine andere als hier, und der Teil über den ` +
        `breitesten Tag des Jahres prüft nichts mehr. Beide Stellen wieder gleichziehen.`,
    ).not.toBeNull();

    expect(
      m!.bedarfSchlimmsterTag!,
      `Heute passt die Leiste, am breitesten Tag des Jahres („${m!.schlimmsterTag}") nicht: ` +
        `${m!.bedarfSchlimmsterTag} von ${m!.verfuegbar} px. Dann bricht sie ohne jede Codeänderung um, ` +
        `nur weil ein anderes Datum im Kalender steht — der Platz muss für JEDEN Tag reichen.`,
    ).toBeLessThanOrEqual(m!.verfuegbar);
  });

  /**
   * Die andere Hälfte derselben Rechnung — und ohne sie ist die erste eine
   * geladene Waffe.
   *
   * Der Test darüber belohnt jedes Pixel, das aus der Leiste verschwindet, und
   * das billigste Pixel ist immer das der Trefferfläche. Genau so waren die
   * beiden Datums-Pfeile bei **36 × 44 px** gelandet: die Höhe stand als
   * `min-h-[44px]` da, die Breite als `w-9` — die einzige Stelle der App mit
   * halbem Tap-Ziel, und der Ein-Zeilen-Test wurde davon grüner statt röter
   * (1050).
   *
   * 0.3 sagt, was schrumpfen darf: der leere Raum, nie die Schrift und nie die
   * Trefferfläche. Wo es damit nicht reicht, bricht die Leiste um — das ist die
   * Antwort, nicht ein kleinerer Knopf.
   *
   * Gemessen wird in allen drei Ansichten: die Pfeile teilen sich heute eine
   * Klasse (`NAV_ARROW_CLS`), aber genau das darf der Test nicht voraussetzen —
   * sonst deckt er die Ansicht nicht ab, die morgen ihr eigenes Markup bekommt.
   *
   * **„Heute" gehört seit 1388 mit dazu.** Der Knopf ist zurück in der Leiste
   * und damit das nächste billige Pixel: er trägt seine 44 × 44 px als eigener
   * Knopf, während die sichtbare Pille darin flacher bleibt (0.3 — die 44 px
   * sind die Trefferfläche, nicht die Zeichnung). Wer die Leiste schmaler haben
   * will, nimmt den Platz auch hier nicht.
   */
  test('Kalender-Werkzeugleiste: Datums-Pfeile und „Heute" halten 44 × 44 px', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('dashboard-tile-calendar').click();
    await page.waitForSelector('header button[aria-label]', { state: 'visible' });
    // Auf der schmalsten Breite, auf der die Leiste überhaupt bedient wird —
    // dort ist der Druck, die Knöpfe zu stauchen, am größten. NICHT die
    // Ein-Zeilen-Schwelle: die liegt seit 1388 höher, und dort wäre es bequem.
    await page.setViewportSize({ width: CALENDAR_BAR_NARROWEST, height: 800 });

    // Dieselbe Leiste wie oben (`flex-wrap` + `justify-between` + Reiter darin),
    // damit gleichnamige Knöpfe anderswo auf dem Schirm nicht mitgemessen werden.
    const leiste = page.locator('div.flex-wrap.justify-between:has([role="tablist"])').first();

    for (const ansicht of ['Monat', 'Tage', 'Alltag']) {
      await page.getByRole('tab', { name: ansicht }).click();
      for (const knopf of ['Vorheriger', 'Weiter', 'Heute']) {
        const box = await stableBoundingBox(
          leiste.getByRole('button', { name: knopf, exact: true }),
        );
        // 43.5 statt 44: dieselbe Schranke wie im UI-Standard-Prüfer — ein
        // halbes Pixel aus der Layout-Rundung ist kein zu kleines Tap-Ziel.
        expect(
          box.width,
          `Knopf „${knopf}" in der Ansicht „${ansicht}" ist ${Math.round(box.width)} px breit ` +
            `statt 44 (0.3). Wer Platz in der Leiste braucht, nimmt ihn nicht hier — ` +
            `dann bricht sie eben um.`,
        ).toBeGreaterThanOrEqual(43.5);
        expect(
          box.height,
          `Knopf „${knopf}" in der Ansicht „${ansicht}" ist ${Math.round(box.height)} px hoch statt 44 (0.3).`,
        ).toBeGreaterThanOrEqual(43.5);
      }
    }
  });

  test('Einstellungen: die aufgeklappte Such-Leiste steht auf der Kante', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Menü' }).click();
    await page.getByRole('menuitem', { name: /Einstellungen/i }).click();
    await page.waitForSelector('header', { state: 'visible' });
    await expectEdgesAligned(page, 'settings');

    await page.getByRole('button', { name: 'Menü' }).click();
    await page.getByRole('menuitem', { name: 'Einstellungen durchsuchen' }).click();

    const search = page.getByRole('searchbox', { name: 'Suchen …' });
    await expect(search, 'Such-Leiste nicht aufgeklappt — dann prüft dieser Test sie nicht').toBeVisible();
    await expectEdgesAligned(page, 'settings');
  });
});
