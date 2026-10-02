/**
 * Die Demo sagt dem Fenster, das sie eingebettet hat, WO sie gerade steht
 * (Deckblatt 1703, Schritt Z).
 *
 * Aras (1703x): „Designer sieht nicht den Bild, sondern den Code, also sollte
 * er sagen welche Seite da geöffnet ist … Dann designer kann genau nach dieser
 * stelle suchen … nicht das er es selber suchen muss."
 *
 * ── WARUM ÜBERHAUPT EINE MELDUNG ───────────────────────────────────────────
 *
 * AL und die App liegen auf verschiedenen Ursprüngen (`aregoland.de/al` gegen
 * `app.aregoland.eu`). Von außen ist an einem eingebetteten Fenster nichts
 * abzulesen — der Browser lässt das nicht zu, und das ist richtig so. Die
 * Auskunft kann darum nur von innen kommen.
 *
 * ── WAS GEMELDET WIRD: DER ORT, NIE DER INHALT ─────────────────────────────
 *
 * Genau EIN Wert verlässt dieses Modul: der Name des Bildschirms
 * (`kreis`, `menschen`, `settings` …). Nichts von dem, was auf dem Schirm
 * steht — kein Name, kein Termin, kein Gesprächspartner.
 *
 * Dass die Inhalte hier erfunden sind, ist dabei ausdrücklich NICHT der Grund.
 * Die Grenze hängt an der Bauform und nicht daran, dass gerade eine Demo läuft:
 * Woher der Wert kommt, kann gar keinen Inhalt tragen (siehe unten), also gibt
 * es die Frage „ist dieser Inhalt harmlos?" hier nie.
 *
 * Der naheliegende Weg wäre der gemerkte Ort aus `@/app/lib/ui-restore` — und
 * der ist genau deshalb nicht genommen: In demselben Objekt stehen der offene
 * Chat samt Namen des Gegenübers und die Kennung des offenen Hauses. Wer
 * daraus meldet, entscheidet bei jedem Feld neu, was Ort und was Inhalt ist.
 * Der zweite Grund steht in `App.tsx` bei `data-screen`: jener Merker
 * beantwortet eine andere Frage und löscht sich für einen Bildschirm, der kein
 * Rückkehr-Ziel ist.
 *
 * ── KEINE ZWEITE TABELLE ───────────────────────────────────────────────────
 *
 * Eine von Hand gepflegte Zuordnung Bildschirm → Datei liefe mit der Zeit vom
 * Code weg (derselbe Grund wie bei der Geräteliste, 1703m). Darum steht hier
 * keine. Der Name kommt aus dem laufenden Aufbau (`data-screen`), und die zwei
 * Fundstellen im Text sind aus ihm GEBAUT statt nachgeschlagen:
 *
 *   `currentScreen === "beispiel"`   → genau die Zeile in App.tsx, die ihn zeigt
 *   `SCREEN_CHUNKS.beispiel`         → der Eintrag, der auf das Modul zeigt
 *
 * Das Beispiel trägt bewusst einen Namen, den es NICHT gibt. Stand hier ein
 * echter (`kreis`), war dieser Absatz selbst ein zweiter Suchtreffer für genau
 * den Bildschirm, den er erklärt — und die Suche, die er beschreibt, fand für
 * einen von 18 Bildschirmen zwei Zeilen statt einer. Folgenlos, aber es hebelt
 * den Zweck an: der Designer soll nicht suchen müssen (Befund des Testers).
 *
 * Ob es den zweiten überhaupt gibt, wird nicht behauptet, sondern an
 * `SCREEN_CHUNKS` selbst nachgesehen — dem Verzeichnis, aus dem die App ihre
 * Bildschirme lädt. Der Startbildschirm steht dort bewusst nicht drin.
 */
import { SCREEN_CHUNKS } from "@/app/screen-chunks";
import { MENSCHEN, SICHT_NEU, voll } from "./demo-menschen";
import { STADT_MENSCHEN, stadtFreigegeben } from "./demo-stadt";

/** Woran das einbettende Fenster diese Nachricht erkennt. */
export const STELLE_TYP = "aregoland-demo-stelle";

/** Zählt hoch, wenn sich die FORM der Nachricht ändert — nicht ihr Inhalt. */
export const STELLE_FASSUNG = 1;

/** Woran das einbettende Fenster die Liste der Sichten erkennt (1703aq). */
export const SICHTEN_TYP = "aregoland-demo-sichten";

/** Eigene Fassung, weil es eine eigene Nachricht ist. */
export const SICHTEN_FASSUNG = 1;

/** Das Attribut, unter dem die App ihren Ort an die Wurzel schreibt. */
const ORT_ATTRIBUT = "data-screen";

/**
 * Das Attribut, unter dem die App einen VOLLBILD-Zustand meldet (1703ay).
 *
 * Es steht nur da, wenn wirklich etwas den ganzen Schirm überdeckt — Sperre,
 * Willkommen-Weg oder Profilwahl. Sein Wert ist der Name der Bedingung in
 * `App.tsx`, also selbst schon die Fundstelle.
 */
const VOLLBILD_ATTRIBUT = "data-vollbild";

export interface StelleNachricht {
  typ: typeof STELLE_TYP;
  fassung: number;
  /** Der Name des Bildschirms, wie ihn `currentScreen` in App.tsx trägt. */
  bildschirm: string;
  /** Fertiger Text für den Menschen — derselbe Ort, nur ausgeschrieben. */
  text: string;
}

export interface SichtenNachricht {
  typ: typeof SICHTEN_TYP;
  fassung: number;
  /**
   * Alle Sichten, aus denen die Demo starten kann.
   *
   * `name` ist `null`, wo es keinen Menschen gibt — heute nur beim frischen
   * Gerät. Die BESCHRIFTUNG dafür gehört dem Fenster, das die Auswahl zeigt:
   * „noch kein Konto" ist keine Angabe aus dem Datenblatt, sondern ein Wort
   * für einen Zustand, und die App spricht 27 Sprachen, AL eine.
   */
  sichten: { id: string; name: string | null }[];
}

/**
 * Der Ursprung, an den gemeldet wird.
 *
 * `document.referrer` ist in einem eingebetteten Fenster die Adresse dessen,
 * der es eingebettet hat. Ohne diese Angabe wird NICHT gemeldet: `"*"` schickte
 * die Nachricht an jeden, der die Demo einbettet, und auch wenn nur ein
 * Bildschirmname darin steht, ist „an alle" die falsche Voreinstellung. Im
 * Zweifel bleibt der stille Zustand stehen (**P16**) — der Knopf in AL sagt
 * dann, dass keine Meldung vorliegt (**P14**).
 */
function zielUrsprung(): string | null {
  try {
    const ref = document.referrer;
    if (!ref) return null;
    const ursprung = new URL(ref).origin;
    return ursprung === "null" ? null : ursprung;
  } catch {
    return null;
  }
}

/**
 * Aus dem Bildschirm-Namen und dem Vollbild-Zustand den Text bauen, den ein
 * Mensch liest.
 *
 * ÜBERDECKT SCHLÄGT ROUTE. Liegt ein Vollbild-Zustand darüber, steht ER oben —
 * denn er ist das, was auf dem Schirm ist. Die Route bleibt darunter stehen,
 * weil sie stimmt und weil der Zustand ohne sie in der Luft hinge.
 *
 * WARUM DAS EINE ZEILE MEHR IM TEXT IST UND KEIN FELD MEHR IN DER NACHRICHT:
 * Die Fassung 1 ist beim Empfänger bekannt. Wer eine bekannte Fassung um ein
 * Feld erweitert, macht aus „ich verstehe dich" eine Halbwahrheit — der
 * Empfänger nimmt sie an und sieht das neue Feld nicht; wer stattdessen
 * hochzählt, bekommt bis zu dessen Neubau gar nichts mehr. Der Text ist das,
 * was ohnehin eingefügt wird, und er darf wachsen.
 */
export function stelleText(bildschirm: string, vollbild: string | null): string {
  const imVerzeichnis = Object.prototype.hasOwnProperty.call(SCREEN_CHUNKS, bildschirm);
  const modul = imVerzeichnis
    ? `Modul: SCREEN_CHUNKS.${bildschirm} in src/app/screen-chunks.ts`
    : "Modul: kein Eintrag in src/app/screen-chunks.ts — dieser Bildschirm liegt fest im Start-Stück";
  if (vollbild) {
    return [
      `Demo · Vollbild „${vollbild}" über Bildschirm „${bildschirm}"`,
      `App.tsx: const ${vollbild}`,
      `Darunter: currentScreen === "${bildschirm}"`,
      modul,
    ].join("\n");
  }
  return [
    `Demo · Bildschirm „${bildschirm}"`,
    `App.tsx: currentScreen === "${bildschirm}"`,
    modul,
  ].join("\n");
}

/**
 * Melden anfangen. Tut nichts, wenn die Demo nicht eingebettet läuft oder der
 * Einbetter unbekannt ist.
 *
 * Gehorcht wird dem Attribut statt in einem Takt nachzusehen: Der Beobachter
 * feuert genau beim Wechsel, also gibt es weder eine Verzögerung noch einen
 * Wecker, der die ganze Sitzung über läuft.
 */
export function startDemoStelleMeldung(): void {
  if (window.parent === window) return;
  const ziel = zielUrsprung();
  if (!ziel) return;

  /*
   * ZUERST die Liste der Sichten, EINMAL. Sie ändert sich während einer
   * Sitzung nicht — anders als die Stelle, die bei jedem Wechsel kommt.
   *
   * WARUM SIE ÜBERHAUPT HINAUSGEHT: Das einbettende Fenster soll sie nicht
   * abschreiben müssen. Eine von Hand geführte Liste dort stünde beim nächsten
   * Menschen im Datenblatt still daneben, und niemandem fiele es auf — dieselbe
   * Sorte Drift wie bei einer zweiten Fassung der Adresse. Hier ist sie aus
   * `MENSCHEN` gebaut, also aus derselben Quelle, aus der die Demo startet.
   *
   * EIGENE NACHRICHT MIT EIGENER FASSUNG, nicht ein Feld mehr an der Stelle:
   * Wer eine bekannte Fassung um ein Feld erweitert, macht aus „ich verstehe
   * dich" eine Halbwahrheit — der Empfänger nimmt sie an und sieht das neue
   * Feld nicht. Zwei Nachrichten können unabhängig voneinander wachsen.
   */
  const sichten: SichtenNachricht = {
    typ: SICHTEN_TYP,
    fassung: SICHTEN_FASSUNG,
    sichten: [
      ...MENSCHEN.map((m) => ({ id: m.id as string, name: voll(m) })),
      // Die Leute auf dev (2736an) — nur, wo es sie gibt; sonst nennte die
      // Liste Sichten, die beim Aufruf bei Aras landen.
      ...(stadtFreigegeben() ? STADT_MENSCHEN.map((m) => ({ id: m.id, name: voll(m) })) : []),
      { id: SICHT_NEU, name: null },
    ],
  };
  window.parent.postMessage(sichten, ziel);

  let zuletzt: string | null = null;
  const melden = (): void => {
    const wurzel = document.documentElement;
    const bildschirm = wurzel.getAttribute(ORT_ATTRIBUT);
    // Vor dem ersten Aufbau der Oberfläche steht dort nichts. Dann wird auch
    // nichts gemeldet — ein geratener „dashboard" wäre eine Behauptung.
    if (!bildschirm) return;
    const vollbild = wurzel.getAttribute(VOLLBILD_ATTRIBUT);
    // Der Vergleich zählt BEIDES: legt sich ein Vollbild über denselben
    // Bildschirm, ist das ein Wechsel — sonst bliebe die alte Meldung stehen
    // und zeigte auf die Zeile darunter statt auf das, was zu sehen ist.
    const jetzt = `${bildschirm}|${vollbild ?? ""}`;
    if (jetzt === zuletzt) return;
    zuletzt = jetzt;
    const nachricht: StelleNachricht = {
      typ: STELLE_TYP,
      fassung: STELLE_FASSUNG,
      bildschirm,
      text: stelleText(bildschirm, vollbild),
    };
    window.parent.postMessage(nachricht, ziel);
  };

  new MutationObserver(melden).observe(document.documentElement, {
    attributes: true,
    attributeFilter: [ORT_ATTRIBUT, VOLLBILD_ATTRIBUT],
  });
  // Das Attribut kann schon stehen, wenn dieses Modul dran ist — der
  // Beobachter sähe dann nie einen Wechsel.
  melden();
}
