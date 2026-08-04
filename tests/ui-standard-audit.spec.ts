import { test, expect, type Page } from '@playwright/test';

/**
 * Dialoge, Blaetter und Menues nachmessen (Aufgabe 919c).
 *
 * WARUM ES DIESEN TEST GIBT: Die DOM-Messungen der Modul-Durchgaenge 911 bis 918
 * haengten ihren Suchlauf an den Einhaeng-Punkt der App. Dialoge, Blaetter und
 * Menues haengen dort aber nicht — sie haengen per Portal am Dokument-Rumpf. Die
 * Messungen liefen also ueber einen Baum, in dem der geoeffnete Dialog gar nicht
 * vorkam, und meldeten „sauber", ohne ihn je angefasst zu haben. Aufgefallen ist
 * das bei 915: nach der Korrektur fielen allein in den beiden Welt-Editoren
 * sofort zwei echte Fehler heraus (zu kleine Tap-Ziele, eine Pille ausserhalb
 * des Fensters).
 *
 * Gemessen wird darum ausdruecklich die Portal-Ebene (`ui-standard-audit.ts`),
 * je in Hell UND Dunkel auf Handy-Breite (390 px):
 *   - Kontrast WCAG-AA (4,5:1 normal, 3:1 gross)   → WCAG 1.4.3
 *   - Tap-Ziel >= 44 x 44 px                        → EAA
 *   - Screenreader-Name an jedem Bedienelement      → WCAG 4.1.2
 *   - kein waagerechter Ueberlauf                   → WCAG 1.4.10
 *
 * Der Test ist bewusst NICHT in der kuratierten Gate-Liste
 * (`tests/core-flows-gate.sh`): er ist ein Mess-Werkzeug fuer den Durchgang, und
 * ein Befund darin soll den Deploy nicht blockieren, sondern eine Aufgabe am
 * betroffenen Modul-Deckblatt werden.
 *
 * Laeuft ueber die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

/** Handy-Breite. Auf schmaleren Fenstern misst `diary-narrow.spec.ts` gesondert. */
const VIEWPORT = { width: 390, height: 844 };

/**
 * Was beim ersten Durchgang herausfiel und noch nicht behoben ist.
 *
 * Die Liste ist KEINE Ausnahme-Regel, sondern ein Stand: jede Zeile ist ein
 * echter, von Hand gegengesehener Befund, fuer den eine eigene Aufgabe laeuft.
 * Sie steht hier, damit der Test ab sofort NEUE Fehler rot faerbt, statt wegen
 * der alten dauerhaft rot zu sein und darum von niemandem mehr gelesen zu
 * werden.
 *
 * Zwei Richtungen, beide fuehren zu Rot:
 *   - ein Befund, der NICHT in der Liste steht  → neu hereingekommen
 *   - eine Zeile, zu der es keinen Befund mehr gibt → behoben, Zeile streichen
 *
 * Schluessel ist `Fall · Art · Beschriftung` — ohne den Messwert, damit ein
 * paar Pixel Verschiebung die Zeile nicht umwirft.
 */
const BEKANNTE_BEFUNDE: Record<string, string> = {
  // ── Alltag (Deckblatt 912 war schon zu → Folge-Schritt an 919) ──────────
  'alltag/aufgaben-editor · overflow · Speichern':
    'Fuss-Zeile Loeschen/Abbrechen/Speichern bricht nicht um — Haupt-Aktion abgeschnitten',
  'alltag/listen-editor · overflow · Speichern': 'dieselbe Fuss-Zeile wie im Aufgaben-Editor',
  'alltag/listen-editor · tap · Schließen': 'das x am Mitglieder-Schildchen misst 12 px',
  'alltag/listen-editor · tap · Einladen': 'Einladen-Knopf 28 px hoch',
  'alltag/kalender-ausfuhr · tap · Persönliche Termine': 'Auswahl-Zeile 40 px hoch',
  'alltag/kalender-ausfuhr · tap · Termine': 'Auswahl-Zeile 40 px hoch',
  'alltag/kalender-ausfuhr · tap · Geburtstage': 'Auswahl-Zeile 40 px hoch',
  'alltag/kalender-ausfuhr · tap · Zeitblöcke': 'Auswahl-Zeile 40 px hoch',
  'alltag/termin-anfrage · overflow · <input>': 'zweites Uhrzeit-Feld ragt aus dem Fenster',
  'alltag/termin-anfrage · overflow · Uhrzeit wählen': 'dessen Uhr-Knopf steht ganz ausserhalb',
  'alltag/termin-anfrage · tap · Schließen': 'x im Kopf misst 30 px',
  'alltag/termin-anfrage · tap · Gesendete Anfragen1': 'Zeile 42 px hoch',
  'alltag/termin-anfrage · tap · Slot hinzufügen': 'Text-Knopf 16 px hoch',
  'alltag/termin-auswahl · tap · Schließen': 'x im Kopf misst 30 px (gleiche Stelle wie die Anfrage)',

  // ── Menschen (Deckblatt 913 ist offen → Folge-Schritt dort) ─────────────
  'menschen/reiter-editor · tap · Schließen': 'x im Kopf misst 22 px',
  'menschen/reiter-editor · tap · Freunde': 'seiten-eigene Auswahl-Pille 30 px hoch',
  'menschen/reiter-editor · tap · Familie Wilkat': 'seiten-eigene Auswahl-Pille 30 px hoch',

  // ── Wolke (Deckblatt 916 war schon zu → Folge-Schritt an 919) ───────────
  'wolke/schildchen-blatt · tap · Schließen': 'Schliess-Knopf schrumpft neben dem langen Datei-Namen',
  'wolke/versionen-blatt · tap · Schließen': 'Schliess-Knopf schrumpft neben dem langen Datei-Namen',
  'wolke/anbieter-kette · overflow · NextCloudKonto wählen':
    'vier Symbol-Knoepfe lassen dem Anbieter-Namen 53 px — aus dem Namen wird „Next…"',
};

/** Nur diese Faelle nach `caseIds()` fragen — eine Quelle, keine zweite Liste. */
async function allCaseIds(page: Page): Promise<string[]> {
  await page.goto('/');
  return page.evaluate(async () => {
    const m = await import('/tests/ui-standard-audit.mount.ts');
    return m.caseIds();
  });
}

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

async function measure(page: Page, caseId: string, dark: boolean): Promise<Measurement> {
  const trigger = await page.evaluate(
    async ({ caseId: id, dark: isDark }) => {
      const mount = await import('/tests/ui-standard-audit.mount.ts');
      await mount.mountCase(id, isDark);
      return mount.caseTrigger(id);
    },
    { caseId, dark },
  );

  // Ein Menue haengt erst aufgeklappt am Dokument-Rumpf. Der Klick muss ein
  // ECHTER sein — das Menue-Primitiv horcht auf `pointerdown`, ein
  // `element.click()` aus dem Seiten-Kontext laesst es zu.
  if (trigger) await page.click(trigger);

  return page.evaluate(async () => {
    const mount = await import('/tests/ui-standard-audit.mount.ts');
    const audit = await import('/tests/ui-standard-audit.ts');
    // Erst messen, wenn die Einblendung wirklich durch ist — sonst misst der
    // Lauf die halb eingeblendete Karte (95 % Groesse, halbe Deckkraft) und
    // meldet 42 statt 44 px plus Kontrast-Werte nahe 1:1.
    await audit.settle();
    const result = audit.auditPortals();
    await mount.unmountCase();
    return result;
  });
}

test.describe('Portal-Ebenen der Modul-Durchgaenge 911 bis 918', () => {
  test.use({ viewport: VIEWPORT });

  test('jeder Fall geht wirklich auf und traegt Bedienelemente', async ({ page }) => {
    const ids = await allCaseIds(page);
    expect(ids.length, 'Faelle vorhanden').toBeGreaterThan(10);

    const leer: string[] = [];
    for (const id of ids) {
      const { layers, interactives } = await measure(page, id, false);
      // Ohne diese Untergrenze waere „keine Befunde" auf einer Ebene, die gar
      // nicht aufging, trivial erfuellt — der Test koennte nicht durchfallen.
      if (layers === 0 || interactives === 0) leer.push(`${id} (Ebenen ${layers}, Bedienelemente ${interactives})`);
    }
    expect(leer, 'Faelle, die nicht aufgingen — Messung dort wertlos').toEqual([]);
  });

  for (const dark of [false, true]) {
    test(`Kontrast, Tap-Ziele, Namen und Ueberlauf — ${dark ? 'Dunkel' : 'Hell'}`, async ({ page }) => {
      const ids = await allCaseIds(page);
      const report: string[] = [];

      const getroffen = new Set<string>();

      for (const id of ids) {
        const seen = await measure(page, id, dark);
        // Erst beweisen, dass wirklich die gemeinte Seite gemessen wurde —
        // sonst stehen hier Kontrast-Werte des anderen Erscheinungsbildes.
        expect(seen.theme, `Erscheinungsbild bei ${id}`).toBe(dark ? 'dark' : 'light');
        for (const f of seen.findings) {
          const key = `${id} · ${f.kind} · ${f.label}`;
          if (key in BEKANNTE_BEFUNDE) {
            getroffen.add(key);
            continue;
          }
          report.push(`NEU: ${key} · ${f.detail} · ${f.path}`);
        }
      }

      // Eine Zeile ohne Befund heisst: behoben. Dann gehoert sie raus, sonst
      // waechst die Liste zu einer Sammlung von Halbwahrheiten.
      for (const key of Object.keys(BEKANNTE_BEFUNDE)) {
        if (!getroffen.has(key)) {
          report.push(`BEHOBEN (Zeile aus BEKANNTE_BEFUNDE streichen): ${key}`);
        }
      }

      // Der volle Bericht kommt in die Fehlermeldung, nicht nur die Anzahl —
      // sonst muss man den Lauf wiederholen, um zu sehen, was gefunden wurde.
      expect(report.join('\n'), `Befunde in ${dark ? 'Dunkel' : 'Hell'}`).toBe('');
    });
  }
});
