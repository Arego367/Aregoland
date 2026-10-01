import { test, expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * Gemeinsamer Ablauf des UI-Standard-Pruefers (Doku 0.1.8).
 *
 * WARUM ES DIESEN PRUEFER GIBT: Die DOM-Messungen der Modul-Durchgaenge 911 bis
 * 918 haengten ihren Suchlauf an den Einhaeng-Punkt der App. Dialoge, Blaetter
 * und Menues haengen dort aber nicht — sie haengen per Portal am Dokument-Rumpf.
 * Die Messungen liefen also ueber einen Baum, in dem der geoeffnete Dialog gar
 * nicht vorkam, und meldeten „sauber", ohne ihn je angefasst zu haben.
 * Aufgefallen ist das bei 915: nach der Korrektur fielen allein in den beiden
 * Welt-Editoren sofort zwei echte Fehler heraus (zu kleine Tap-Ziele, eine
 * Pille ausserhalb des Fensters).
 *
 * DIESELBE LUECKE EINE EBENE HOEHER: eine gewoehnliche ANSICHT — eine Liste, ein
 * Schirm — hat gar keine Portal-Ebene. Ein Fall dafuer fiel mit „Ebenen 0,
 * Bedienelemente 0" durch, und damit war jede Liste und jeder Schirm der App
 * ungemessen. Darum kennt jeder Fall seit 1172 einen MODUS: `portal` misst die
 * offene Ebene (Standard), `ansicht` misst den Einhaeng-Punkt selbst. Beide
 * Sorten liegen in DERSELBEN Bereichs-Datei — getrennt wird nach Modul, nicht
 * nach Messart.
 *
 * Gemessen wird beides mit demselben Satz Zusicherungen (`ui-standard-audit.ts`),
 * je in Hell UND Dunkel auf Handy-Breite (390 px):
 *   - Kontrast WCAG-AA (4,5:1 normal, 3:1 gross)   → WCAG 1.4.3
 *   - Tap-Ziel >= 44 x 44 px                        → EAA
 *   - Screenreader-Name an jedem Bedienelement      → WCAG 4.1.2
 *   - kein waagerechter Ueberlauf                   → WCAG 1.4.10
 *
 * EIN BEREICH, EINE DATEI. Die Faelle liegen nach Modul-Bereichen getrennt
 * (`ui-standard-audit.<bereich>.mount.ts` + `.spec.ts`). Zwei Gruende, beide
 * wiegen schwer:
 *   - Playwright verteilt TEST-DATEIEN auf seine Arbeiter. Alles in einer Datei
 *     hiess: ein Arbeiter, alles hintereinander — der Durchgang lief in die
 *     15-Minuten-Grenze, noch bevor die grossen Schirme drin waren.
 *   - Wer am Haus misst und wer am Chat misst, fasst nie dieselbe Datei an.
 *
 * Ein neuer Bereich ist ein neues DATEI-PAAR, sonst nichts: Playwright findet
 * die Spec von selbst, hier ist nichts nachzutragen.
 *
 * Der Pruefer ist bewusst NICHT in der kuratierten Gate-Liste
 * (`tests/core-flows-gate.sh`): er ist ein Mess-Werkzeug fuer den Durchgang, und
 * ein Befund darin soll den Deploy nicht blockieren, sondern eine Aufgabe am
 * betroffenen Modul-Deckblatt werden.
 *
 * Laeuft ueber die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

/** Einhaeng-Punkt der gemessenen Faelle (siehe `ui-standard-audit.base.ts`). */
const MOUNT_HOST = 'ui-standard-audit-host';

/**
 * Der Pruefer selbst, als Adresse beim Dev-Server. Absichtlich ueber eine
 * Konstante statt als Zeichenkette direkt im `import()`: der Pfad gilt im
 * BROWSER, TypeScript wuerde ihn hier vergeblich auf der Platte suchen.
 */
const AUDIT_MODUL = '/tests/ui-standard-audit.ts';

/** Handy-Breite. Auf schmaleren Fenstern misst `diary-narrow.spec.ts` gesondert. */
const VIEWPORT = { width: 390, height: 844 };

/**
 * Frist je Durchgang (Hell bzw. Dunkel) EINES Bereichs.
 *
 * Die 30 s aus playwright.config reichen nicht — sie sind auf einen einzelnen
 * Handgriff gerechnet, nicht auf ein paar Dutzend hintereinander. 10 Minuten
 * sind fuer einen Bereich reichlich (ein Fall braucht rund zwei Sekunden) und
 * zugleich das Warnsignal: reisst ein Bereich die Frist, ist er zu gross
 * geworden und gehoert selbst geteilt.
 */
const DURCHGANG_FRIST = 600_000;

interface Finding {
  kind: string;
  label: string;
  path: string;
  detail: string;
}

interface Measurement {
  layers: number;
  interactives: number;
  theme: string;
  findings: Finding[];
}

/**
 * Ein Schritt auf dem Weg zum Dialog — Auswahl-Pfad zum Druecken, ein Feld mit
 * dem Text, der hineingehoert, oder etwas, das lange gehalten werden muss
 * (Spiegel von `AuditStep` in `ui-standard-audit.base.ts`).
 */
type AuditStep = string | { fill: string; text: string } | { hold: string };

/** Spiegel von `AuditModus` in `ui-standard-audit.ts`. */
type AuditModus = 'portal' | 'ansicht';

/**
 * Wie lange ein Finger liegen bleibt, bis das Halte-Menue aufgeht.
 *
 * Das Menue-Primitiv wartet 700 ms; die 100 ms Zugabe sind der Puffer, damit
 * ein langsamer Lauf nicht knapp darunter landet und der Fall stumm leer bleibt.
 */
const HALTE_DAUER = 800;

/**
 * Lange DRUECKEN — der Ausloeser des Halte-Menues (0.1.33), z.B. an einer
 * Chat-Nachricht.
 *
 * Warum nicht einfach klicken: das Menue horcht auf `pointerdown` und startet
 * dort eine Stoppuhr; erst wenn der Zeiger 700 ms LIEGEN BLEIBT, geht es auf.
 * Ein Klick ist beides in einem Wimpernschlag, die Stoppuhr wird beim `pointerup`
 * wieder geloescht — das Menue geht nie auf.
 *
 * Und `pointerType: 'touch'` ist nicht Beiwerk, sondern die Bedingung: das
 * Primitiv startet die Stoppuhr AUSDRUECKLICH nur fuer Finger und Stift
 * (`whenTouchOrPen`). Eine gehaltene Maustaste laesst es kalt — mit der Maus
 * oeffnet man dasselbe Menue per Rechtsklick. Playwrights `mouse.down()` meldet
 * sich als Maus und faellt darum durch; die Ereignisse gehen hier von Hand raus.
 *
 * Die Koordinaten sind echt (Mitte des Elements), nicht 0/0: das Menue haengt
 * sich an den Druckpunkt, und aus der Ecke heraus haette es einen Platz, den es
 * im echten Gebrauch nie hat — der Ueberlauf-Befund waere frei erfunden.
 */
async function halten(page: Page, selektor: string): Promise<void> {
  const ziel = page.locator(`#${MOUNT_HOST} ${selektor}`).first();
  let box: { x: number; y: number; width: number; height: number } | null = null;
  try {
    await ziel.scrollIntoViewIfNeeded({ timeout: 8_000 });
    box = await ziel.boundingBox({ timeout: 8_000 });
  } catch {
    return; // wie beim Klick: den Fall aufgeben, nicht den Durchgang
  }
  if (!box) return;

  const finger = {
    pointerId: 1,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    clientX: Math.round(box.x + box.width / 2),
    clientY: Math.round(box.y + box.height / 2),
  };
  await ziel.dispatchEvent('pointerdown', { ...finger, buttons: 1 });
  await page.waitForTimeout(HALTE_DAUER);
  // Loslassen gehoert dazu: ein Finger, der nie hochgeht, laesst das Primitiv in
  // einem halben Zustand zurueck, und der naechste Fall erbt ihn.
  await ziel.dispatchEvent('pointerup', { ...finger, buttons: 0 });
}

/** Was eine Bereichs-Datei (`*.mount.ts`) im Browser bereitstellt. */
interface MountModule {
  mountCase: (caseId: string, dark: boolean) => Promise<void>;
  caseTrigger: (caseId: string) => AuditStep[];
  caseModus: (caseId: string) => AuditModus;
  caseIds: () => string[];
  unmountCase: () => Promise<void>;
}

interface AuditModule {
  settle: (modus: AuditModus) => Promise<void>;
  audit: (modus: AuditModus) => Measurement;
}

/** Nur diese Faelle nach `caseIds()` fragen — eine Quelle, keine zweite Liste. */
async function allCaseIds(page: Page, modul: string): Promise<string[]> {
  await page.goto('/');
  const ids = await page.evaluate(async (pfad) => {
    const m = (await import(pfad)) as MountModule;
    return m.caseIds();
  }, modul);
  // Diese Seite gibt die App wieder frei (2729k). Seit 1902z laeuft je
  // Browser-Profil EINE App (`claimAppInstance`, ein Web Lock): solange diese
  // Seite auf `/` steht, haelt sie ihn, und jede frische Mess-Seite (`measure`)
  // wartet auf „Hier verwenden" — ihr App-Rumpf laedt nie, mit ihm fehlen das
  // Stylesheet und der Geraete-Tresor. Gemessen wurde dann ungestylter Text
  // (h1 in 32 px, Schwarz auf dem dunklen Boot-Grund = 1,23:1 ueberall) und die
  // Groessen des ungestylten Baums. Ein Lock faellt beim Verlassen der Seite.
  await page.goto('about:blank');
  return ids;
}

async function measure(
  ctx: BrowserContext,
  modul: string,
  caseId: string,
  dark: boolean,
): Promise<Measurement> {
  // Jeder Fall bekommt eine frische Seite. Ohne das faerben die Faelle
  // aufeinander ab: das Dialog-Primitiv haengt waehrend eines offenen Dialogs
  // Zustand an den Dokument-Rumpf, und wer den Baum im offenen Zustand abbaut,
  // laesst davon etwas stehen. Einzeln lief dann jeder Fall, im Durchgang
  // gingen die spaeteren nicht mehr auf — der teuerste Irrweg dieser Messung.
  //
  // WIRKLICH eine frische Seite, nicht nur ein `goto` auf derselben (1472).
  // Ein erneutes `goto` raeumt den Renderer NICHT ab, und im Dev-Betrieb laedt
  // jeder Seitenaufbau ~500 einzelne Quell-Module (Vite liefert jede Datei
  // einzeln aus; gemessen: 2014 Modul-Anfragen gegen 57 uebrige). Nach dem
  // VIERTEN `goto` auf derselben Seite ist der Renderer am Ende und der
  // naechste dynamische Import stirbt mit
  //   `TypeError: Failed to fetch dynamically imported module`,
  // davor eine Flut `net::ERR_INSUFFICIENT_RESOURCES`. Gemessen exakt im
  // Zyklus 4, in drei Laeufen gleich — der Bereich `kreis` (10 Faelle) fiel
  // darum IMMER, auch auf einer ruhigen Maschine.
  //
  // Die Grenze haengt am Kopfstand der Maschine, nicht am Code: dieselbe Sache
  // traf `space-text-color.spec.ts` (genau 4 Aufbauten, also direkt auf der
  // Kante) nur sporadisch — auf dem Bau-Server mit 16 GB gruen, auf der
  // geteilten 8-GB-Maschine rot. Ein reines Dev-Thema: gebaut liefert die App
  // eine Handvoll Buendel statt 500 Module.
  //
  // Gegenprobe: dieselben 10 Faelle auf EINER Seite -> rot bei Fall 4/10; jeder
  // Fall mit eigener Seite -> 10/10 gruen. Den Service-Worker abzuschalten
  // aenderte nichts (auch rot bei 4/10) — es ist die Seite, nicht der Cache.
  const page = await ctx.newPage();
  try {
    return await messeAufSeite(page, modul, caseId, dark);
  } finally {
    // Zumachen gehoert dazu: sonst sammeln sich die Renderer statt der
    // Anfragen, und die Grenze kaeme nur an anderer Stelle wieder.
    await page.close();
  }
}

async function messeAufSeite(
  page: Page,
  modul: string,
  caseId: string,
  dark: boolean,
): Promise<Measurement> {
  await page.goto('/');
  const { trigger, modus } = await page.evaluate(
    async ({ modul: pfad, caseId: id, dark: isDark }) => {
      const mount = (await import(pfad)) as MountModule;
      await mount.mountCase(id, isDark);
      return { trigger: mount.caseTrigger(id), modus: mount.caseModus(id) };
    },
    { modul, caseId, dark },
  );

  // Den Weg zum Dialog abklappern: meist ein Knopf, manchmal erst die Karte
  // aufklappen und dann der Knopf darin. Die Klicks muessen ECHTE sein — das
  // Menue-Primitiv horcht auf `pointerdown`, ein `element.click()` aus dem
  // Seiten-Kontext laesst es zu.
  // Erst zur Ruhe kommen lassen. Mehrere Schirme rendern nach dem Mounten noch
  // ein paarmal nach (sie fragen beim Start Daten ab); ein Klick mitten hinein
  // findet den Knopf zwar, verliert ihn aber wieder, bevor er landet.
  // Auch OHNE Handgriff warten, wenn eine Ansicht gemessen wird: ein Schirm
  // rendert nach dem Mounten noch ein paarmal nach (er fragt beim Start Daten
  // ab, blendet Listen ein). Wer sofort misst, misst den halben Aufbau — und
  // ein Knopf, den es dann noch gar nicht gibt, faellt nirgends auf.
  if (trigger.length > 0 || modus === 'ansicht') await page.waitForTimeout(1_000);

  for (const step of trigger) {
    // Ein Feld FUELLEN statt druecken. Noetig, wo der Knopf davor gesperrt
    // bleibt, bis etwas eingetippt ist („Kanal anlegen" tut ohne Namen gar
    // nichts) — der Dialog dahinter waere sonst unerreichbar, ohne dass es an
    // ihm laege.
    if (typeof step !== 'string' && 'hold' in step) {
      await halten(page, step.hold);
      await page.waitForTimeout(500);
      continue;
    }
    if (typeof step !== 'string') {
      // Erst IM Fall suchen, dann im ganzen Dokument — GENAU wie beim Klick
      // darunter. Der Rueckfall ist keine Kosmetik: ein Feld in einem Dialog
      // haengt per Portal am Dokument-Rumpf und liegt damit AUSSERHALB des
      // Mount-Punkts. Ohne ihn fand das Fuellen im Buchungs-Assistenten sein
      // Feld nicht, die beiden „Weiter" danach liefen ins Leere — und der Fall
      // blieb trotzdem GRUEN, weil Schritt 1 des Assistenten ja eine Ebene mit
      // Bedienelementen ist. Er mass still die falsche Seite.
      const imFall = page.locator(`#${MOUNT_HOST} ${step.fill}`);
      const feld = (await imFall.count()) > 0 ? imFall.first() : page.locator(step.fill).first();
      try {
        await feld.fill(step.text, { timeout: 8_000 });
      } catch {
        break; // wie beim Klick: den Fall aufgeben, nicht den Durchgang
      }
      await page.waitForTimeout(300);
      continue;
    }
    // Erst IM Fall suchen, dann erst im ganzen Dokument.
    //
    // Die echte App laeuft im ausgeblendeten `#root` weiter und hat ihren
    // EIGENEN Kopf mit einem „Menue"-Knopf. Der steht im Dokument VOR dem
    // Mount-Punkt, also griff `.first()` ihn statt den des gemessenen
    // Schirms — die Faelle gingen nicht mehr auf. (Vorher fiel das nicht auf,
    // weil die App ohne echten Schluessel gar nicht so weit kam.)
    //
    // Der Rueckfall aufs ganze Dokument bleibt noetig: Menue-Eintraege haengen
    // per Portal am Dokument-Rumpf, also AUSSERHALB des Mount-Punkts.
    const inCase = page.locator(`#${MOUNT_HOST} ${step}`);
    const target = (await inCase.count()) > 0 ? inCase.first() : page.locator(step).first();
    try {
      // Normaler Weg: wartet auf sichtbar, bedienbar, in Ruhe.
      await target.click({ timeout: 12_000 });
    } catch {
      try {
        // Manche Schirme animieren dauernd (ui/motion an den Listen-
        // Eintraegen); auf einen „stabilen" Knopf zu warten wuerde nie enden.
        await target.click({ force: true, timeout: 4_000 });
      } catch {
        try {
          // Letzter Ausweg fuer einen Knopf, der staendig neu gerendert wird:
          // das Klick-Ereignis direkt zustellen. Reicht fuer normale Knoepfe,
          // NICHT fuer Menues — die horchen auf `pointerdown`.
          await target.dispatchEvent('click', {}, { timeout: 4_000 });
        } catch {
          // Ausloeser gar nicht erreichbar. NICHT werfen: sonst reisst ein
          // einzelner unerreichbarer Knopf den ganzen Durchgang ab, statt als
          // ein Fall gemeldet zu werden. Es geht dann keine Portal-Ebene auf,
          // und genau das klagt die Leer-Pruefung unten ein.
          break;
        }
      }
    }
    // Zwischen zwei Schritten muss der Schirm nachziehen koennen: ein Reiter-
    // Wechsel oder eine aufklappende Karte rendert neu, und der naechste Knopf
    // steht erst danach da.
    await page.waitForTimeout(500);
  }

  return page.evaluate(async ({ modul: pfad, audit: auditPfad, modus: m }) => {
    const mount = (await import(pfad)) as MountModule;
    const audit = (await import(auditPfad)) as AuditModule;
    // Erst messen, wenn die Einblendung wirklich durch ist — sonst misst der
    // Lauf die halb eingeblendete Karte (95 % Groesse, halbe Deckkraft) und
    // meldet 42 statt 44 px plus Kontrast-Werte nahe 1:1.
    await audit.settle(m);
    const result = audit.audit(m);
    await mount.unmountCase();
    return result;
  }, { modul, audit: AUDIT_MODUL, modus });
}

/**
 * Die beiden Durchgaenge (Hell, Dunkel) EINES Modul-Bereichs anlegen.
 *
 * Jede `ui-standard-audit.<bereich>.spec.ts` besteht nur aus dem Aufruf hier
 * plus ihrer eigenen Liste bekannter Befunde.
 *
 * `bekannteBefunde` ist KEINE Ausnahme-Regel, sondern ein Stand: jede Zeile ist
 * ein echter, von Hand gegengesehener Befund, fuer den eine eigene Aufgabe
 * laeuft. Sie steht da, damit der Pruefer NEUE Fehler rot faerbt, statt wegen
 * der alten dauerhaft rot zu sein und darum von niemandem mehr gelesen zu
 * werden. Zwei Richtungen, beide fuehren zu Rot:
 *   - ein Befund, der NICHT in der Liste steht  → neu hereingekommen
 *   - eine Zeile, zu der es keinen Befund mehr gibt → behoben, Zeile streichen
 *
 * Schluessel ist `Fall · Art · Beschriftung` — ohne den Messwert, damit ein
 * paar Pixel Verschiebung die Zeile nicht umwirft.
 */
export function pruefeBereich(opts: {
  /** Praefix der Fall-Kennungen, zugleich Namensteil der beiden Dateien. */
  bereich: string;
  bekannteBefunde?: Record<string, string>;
}): void {
  const { bereich } = opts;
  const bekannt = opts.bekannteBefunde ?? {};
  const modul = `/tests/ui-standard-audit.${bereich}.mount.ts`;

  test.describe(`UI-Standard — ${bereich}`, () => {
    test.use({ viewport: VIEWPORT });
    test.describe.configure({ timeout: DURCHGANG_FRIST });

    for (const dark of [false, true]) {
      test(`Kontrast, Tap-Ziele, Namen und Ueberlauf — ${dark ? 'Dunkel' : 'Hell'}`, async ({ page }) => {
        const ids = await allCaseIds(page, modul);
        expect(ids.length, `Faelle im Bereich ${bereich}`).toBeGreaterThan(0);
        // Ein Fall gehoert in die Datei SEINES Bereichs — sonst faengt genau die
        // Ueberschneidung wieder an, die die Aufteilung verhindern soll.
        expect(
          ids.filter((id) => !id.startsWith(`${bereich}/`)),
          `Faelle in der falschen Bereichs-Datei (gehoeren nach ihrem Praefix woanders hin)`,
        ).toEqual([]);

        const leer: string[] = [];
        const report: string[] = [];
        const getroffen = new Set<string>();

        for (const id of ids) {
          const seen = await measure(page.context(), modul, id, dark);
          // Erst beweisen, dass wirklich die gemeinte Seite gemessen wurde —
          // sonst stehen hier Kontrast-Werte des anderen Erscheinungsbildes.
          expect(seen.theme, `Erscheinungsbild bei ${id}`).toBe(dark ? 'dark' : 'light');
          // Ohne diese Untergrenze waere „keine Befunde" auf einer Ebene, die
          // gar nicht aufging, trivial erfuellt — der Durchgang koennte nicht
          // durchfallen. Sie laeuft in BEIDEN Erscheinungsbildern mit: ein Fall,
          // der nur in Dunkel nicht aufgeht, waere sonst still gruen.
          //
          // Im Ansichts-Modus heisst dasselbe Paar etwas anderes: `layers 0` ist
          // dort ein Schirm, der GAR NICHTS gerendert hat (er bricht beim Aufbau
          // ab, weil ihm im Bestand etwas fehlt — der haeufigste Fall ist ein
          // Bestand ohne privaten Schluessel). Darum steht der Modus im Text.
          if (seen.layers === 0 || seen.interactives === 0) {
            const was = seen.layers === 0 ? 'Wurzeln' : 'Bedienelemente';
            leer.push(
              `${id} (Wurzeln ${seen.layers}, Bedienelemente ${seen.interactives}` +
                ` — keine ${was} gefunden)`,
            );
          }
          for (const f of seen.findings) {
            const key = `${id} · ${f.kind} · ${f.label}`;
            if (key in bekannt) {
              getroffen.add(key);
              continue;
            }
            report.push(`NEU: ${key} · ${f.detail} · ${f.path}`);
          }
        }

        // Eine Zeile ohne Befund heisst: behoben. Dann gehoert sie raus, sonst
        // waechst die Liste zu einer Sammlung von Halbwahrheiten.
        for (const key of Object.keys(bekannt)) {
          if (!getroffen.has(key)) {
            report.push(`BEHOBEN (Zeile aus BEKANNTE_BEFUNDE streichen): ${key}`);
          }
        }

        // Weich, damit beide Listen im selben Lauf herauskommen: ein Fall, der
        // nicht aufging, wuerde sonst die Befunde der uebrigen verdecken.
        expect.soft(
          leer,
          'Faelle ohne Inhalt (Dialog ging nicht auf bzw. Ansicht rendert nichts) — Messung dort wertlos',
        ).toEqual([]);
        // Der volle Bericht kommt in die Fehlermeldung, nicht nur die Anzahl —
        // sonst muss man den Lauf wiederholen, um zu sehen, was gefunden wurde.
        expect(report.join('\n'), `Befunde in ${dark ? 'Dunkel' : 'Hell'}`).toBe('');
      });
    }
  });
}
