import { test, expect, type Page } from '@playwright/test';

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
 * Sie stand auf 4 px statt 16 — der grösste Versatz der App —, und die
 * Begründung war Platz: mit der „Heute"-Pille brauchte sie 377 px und war auf
 * 16 px erst ab 406 px Fensterbreite einzeilig, also auf keinem gängigen Handy.
 * „Heute" ist darum ins Profil-Menü gewandert (0.1.1); übrig bleiben Reiter
 * (169) + Datums-Gruppe (bis 151) = 320 px.
 *
 * Damit steht sie ab 360 px in einer Zeile. Auf **320 px** (Altgerät) bleibt sie
 * zweizeilig: dort sind nur 288 px zu haben, und die 32 px Differenz wären nur
 * über die Reiter selbst zu holen — die stehen aber schon fast auf ihrem
 * 44-px-Tap-Ziel (0.3). Das ist bewusst so und keine Lücke: eine Leiste, die
 * umbricht, ist bedienbar; eine mit zu kleinen Tap-Zielen nicht.
 */
const CALENDAR_BAR_SINGLE_LINE_FROM = 360;

/** Höhe der Leiste in einer Zeile; zwei Zeilen sind 96. */
const CALENDAR_BAR_ONE_LINE_MAX_H = 72;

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
   * Sie war es — mit der „Heute"-Pille. Ohne sie passt sie, und dieser Test hält
   * beides fest: der Rand ist der normale (das prüft schon der Kalender-Fall
   * oben), UND sie bleibt dabei einzeilig. Ohne die zweite Hälfte könnte jemand
   * die Pille zurückholen: der Rand bliebe grün, die Leiste bräche um, und die
   * nächste Runde endete wieder bei „dann eben eine Ausnahme".
   */
  test(`Kalender-Werkzeugleiste bleibt ab ${CALENDAR_BAR_SINGLE_LINE_FROM} px einzeilig`, async ({ page }) => {
    await openApp(page);
    await page.getByTestId('dashboard-tile-calendar').click();
    await page.waitForSelector('header button[aria-label]', { state: 'visible' });

    // Alltag ist die breiteste der drei Ansichten (Wochentag im Datum).
    await page.getByRole('tab', { name: 'Alltag' }).click();
    await page.setViewportSize({ width: CALENDAR_BAR_SINGLE_LINE_FROM, height: 800 });

    const height = await page.evaluate(() => {
      const bar = [...document.querySelectorAll('div')].find(
        (d) =>
          d.className.includes('flex-wrap') &&
          d.className.includes('justify-between') &&
          d.querySelector('[role="tablist"]'),
      );
      return bar ? Math.round(bar.getBoundingClientRect().height) : null;
    });

    expect(height, 'Kalender-Werkzeugleiste nicht gefunden — dann prüft dieser Test nichts').not.toBeNull();
    expect(
      height!,
      `Die Kalender-Werkzeugleiste ist auf ${CALENDAR_BAR_SINGLE_LINE_FROM} px umgebrochen (${height} px hoch). ` +
        `Sie steht auf dem normalen Seitenrand (0.1.50) und muss dort einzeilig bleiben — ` +
        `wer ihr etwas hinzufügt, nimmt dafür etwas anderes heraus.`,
    ).toBeLessThanOrEqual(CALENDAR_BAR_ONE_LINE_MAX_H);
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
