/**
 * Der Einstieg in den Demo-Modus (Deckblatt 1703).
 *
 * Aufgerufen wird er aus `src/main.tsx`, wenn in der Adresse `?demo=1` steht —
 * und zwar über einen NACHGELADENEN Import. Das ist kein Stilmittel, sondern
 * die Bedingung, dass der normale Start davon nichts merkt (**P10**): Der
 * Wächter im Bau zählt nur, was über STATISCHE Importe am Einstieg hängt
 * (`startPayloadGuardPlugin`), und der Vorrat des Service Workers nimmt genau
 * diese Dateien (`nurStartStueckeVorabladen`). Ein nachgeladenes Stück steht in
 * beiden Rechnungen nicht — wer die App normal öffnet, lädt es nie und hat es
 * auch nicht auf dem Gerät liegen.
 *
 * Die Reihenfolge ist die ganze Sicherheit:
 *
 *   1. Erst die Trennung (`demo-isolation`) — solange sie nicht steht, wird
 *      kein einziges App-Modul angefasst (bis auf `demo-run`: no imports,
 *      nothing at load — the flag the isolation sets when it stands).
 *   2. Dann die erfundenen Inhalte in den abgetrennten Speicher
 *      (`demo-data`, wird darum ebenfalls erst hier geladen).
 *   3. Erst danach lädt `main.tsx` den App-Rumpf.
 *
 * Geht Schritt 1 oder 2 schief, startet die App GAR NICHT. Eine halb
 * abgetrennte Demo wäre der einzige Fall, in dem dieses Deckblatt echten
 * Schaden anrichten kann — sie schriebe erfundene Daten in Aras' Konto. Im
 * Zweifel bleibt der sichere Zustand stehen (**P16**).
 */

// What this file imports statically evaluates BEFORE the isolation stands, so
// it is kept to modules without app imports (3193, P5-2: `demo-stelle` and
// `demo-stadt` used to sit here and pulled 147 app modules in ahead of the
// isolation). Today that is `demo-isolation` with the side-effect-free leaf
// `@/app/lib/demo-run`, and `demo-menschen` — nothing else. Everything else
// comes in through `import()` behind `installDemoIsolation`.
import { installDemoIsolation } from "./demo-isolation";
import { MENSCHEN, SICHT_NEU, type SichtId } from "./demo-menschen";

/** Der Parameter, an dem der Einstieg die Demo erkennt. */
export const DEMO_MARKER = "demo";

/**
 * Aus wessen Sicht die Demo läuft — der WERT des Demo-Parameters (1703ap).
 *
 * `?demo=karin` startet als Karin, `?demo=neu` als frisches Gerät. Der Wert
 * trägt die Sicht, weil der Parameter ohnehin schon da ist: Der Einstieg fragt
 * `params.has("demo")`, nicht seinen Inhalt — jede bestehende Adresse
 * (`?demo=1`) läuft also unverändert weiter und landet bei Aras.
 *
 * Ein unbekannter Wert wird NICHT geraten und nicht abgewiesen, sondern fällt
 * auf Aras zurück: Der Parameter kommt aus einer Adresszeile, und wer sich
 * vertippt, soll die Demo sehen und nicht einen Fehler. Welche Sichten es gibt,
 * steht in `demo-menschen.ts` — hier wird nichts aufgezählt.
 *
 * DIE LEUTE AUF DEV (2736an, `demo-stadt.ts`) sind eine zweite Welt mit eigenen
 * Kennungen: `?demo=jonas` startet als Jonas Brandt — aber nur, wo es diese
 * Welt gibt (`stadtFreigegeben`). Auf der echten App ist `jonas` ein
 * unbekannter Wert wie jeder andere und landet bei Aras.
 *
 * `stadtMensch` is passed in, `null` where the world is not released: the
 * caller loads `demo-stadt` behind the isolation (see the imports above).
 */
export type StadtSicht = `stadt:${string}`;

export function sichtAus(
  suche: string,
  stadtMensch: ((id: string) => unknown) | null,
): SichtId | typeof SICHT_NEU | StadtSicht {
  const wert = (new URLSearchParams(suche).get(DEMO_MARKER) ?? "").toLowerCase();
  if (wert === SICHT_NEU) return SICHT_NEU;
  const wilkat = MENSCHEN.find((m) => m.id === wert)?.id;
  if (wilkat) return wilkat;
  if (stadtMensch?.(wert)) return `stadt:${wert}`;
  return "aras";
}

/**
 * Der Abbruch-Bildschirm.
 *
 * Bewusst reines HTML und bewusst fest auf Deutsch: An dieser Stelle ist
 * absichtlich noch kein App-Modul geladen — der Wortschatz käme mit dem
 * App-Rumpf, und genau den wollen wir hier ja nicht starten. Es ist eine
 * Sackgasse, die nur erscheint, wenn die Trennung nicht steht; sie sagt, was
 * los ist, und macht nicht weiter (**P14**: der Grund steht dort, wo es nicht
 * ging).
 */
function showAbort(reason: unknown): void {
  document.getElementById("boot-splash")?.remove();
  const root = document.getElementById("root");
  if (!root) return;
  const box = document.createElement("div");
  box.setAttribute(
    "style",
    "max-width:34rem;margin:4rem auto;padding:1.5rem;font:16px/1.6 system-ui,sans-serif;color:#e2e8f0",
  );
  const headline = document.createElement("h1");
  headline.setAttribute("style", "font-size:1.25rem;margin:0 0 .75rem");
  headline.textContent = "Die Demo ist nicht gestartet.";
  const text = document.createElement("p");
  text.setAttribute("style", "margin:0 0 .75rem");
  text.textContent =
    "Sie konnte sich auf diesem Gerät nicht sauber vom echten Konto trennen. " +
    "Damit dem echten Konto nichts passiert, wurde gar nichts geladen.";
  const detail = document.createElement("p");
  detail.setAttribute("style", "margin:0;opacity:.7;font-size:.875rem");
  detail.textContent = String(reason);
  box.append(headline, text, detail);
  root.replaceChildren(box);
}

/**
 * Die Zurück-Geste bleibt in der Demo.
 *
 * DER GEMESSENE FALL (Befund des Testers, 1703r): Stand das echte Konto vorher
 * im selben Tab, führte EIN Schritt zurück aus der Demo heraus — ohne
 * Zwischenhalt, direkt in Aras' echtes Konto mit echten Kontakten, echten Chats
 * und echter AL-ID. Der Grund ist kein Fehler in der Navigation, sondern ihr
 * Fehlen: Die App legt für ihre Bildschirm-Wechsel gar keinen Verlaufs-Eintrag
 * an (in ganz `src/` steht kein `pushState` für Navigation und kein
 * `popstate`-Empfänger). Zurück hat in der App darum überhaupt keine Bedeutung
 * — es verlässt sie. Auf dem Handy ist Zurück eine Wischgeste und die häufigste
 * überhaupt, und in genau dem Moment läuft die Aufnahme: echte Nutzerdaten in
 * einem Video, das nach außen geht.
 *
 * DER GRIFF: Beim Start kommt ein zweiter Verlaufs-Eintrag auf DIESELBE Adresse
 * dazu. Zurück springt damit auf den ersten — das ist eine Bewegung INNERHALB
 * desselben Dokuments, also fällt sie hier als `popstate` an, und der Eintrag
 * wird sofort wieder angelegt. Sichtbar passiert nichts.
 *
 * Ohne diesen zweiten Eintrag ginge es gar nicht: Der Sprung von `/?demo=1` auf
 * `/` wechselt das Dokument, und dabei ist diese Seite schon abgeräumt, ehe ein
 * Empfänger von uns liefe. Aufhalten lässt sich ein Sprung nur, solange er im
 * eigenen Dokument bleibt.
 *
 * WAS ER NICHT FÄNGT, und das gehört dazu: das Verlaufs-MENÜ (langer Druck auf
 * Zurück, „Verlauf" im Browser). Wer dort einen Eintrag von vor der Demo
 * auswählt, überspringt beide Demo-Einträge auf einmal und wechselt das
 * Dokument — dagegen hilft von hier aus nichts. Das ist eine ausgesuchte
 * Bewegung und keine Wischgeste; den gemessenen Fall trifft sie nicht.
 *
 * SEIT 3501aa geht Zurück dabei den Weg der App (wie `browser-back.ts`): der
 * Riegel legt den Eintrag neu an UND drückt den sichtbaren Zurück-Pfeil. Auf
 * der Startseite gibt es keinen, die Demo bleibt einfach stehen.
 *
 * Um die Demo-Kennung in der Adresse kümmert sich der Riegel hier NICHT, obwohl
 * es naheliegt: `keepDemoMarkerInUrl` in `demo-isolation.ts` hängt sie bei jedem
 * `pushState` von selbst wieder an. Gemessen — ein Eintrag, der die Kennung
 * ausdrücklich streicht, kommt trotzdem mit `?demo=1` heraus. Sie hier ein
 * zweites Mal zu setzen wäre also nicht doppelt gesichert, sondern dieselbe
 * Sache an zwei Stellen, die auseinanderlaufen können.
 */
function installDemoBackTrap(): void {
  // Dieselbe Adresse, neuer Eintrag — der Vorrat, aus dem die erste Geste geht.
  window.history.pushState({ aregolandDemo: true }, "", window.location.href);
  window.addEventListener("popstate", () => {
    window.history.pushState({ aregolandDemo: true }, "", window.location.href);
    // 3501aa: back inside the demo is the in-app back, as in the real app
    // (browser-back.ts, left out in the demo): the page presses its visible
    // back arrow. Before, the trap only held the page where it stood — from
    // the Alltag opened by a group's „weitere Einträge" back did nothing. On
    // the start page the router answers false and the demo simply stays: it
    // still never leaves. The hook is the router App installs
    // (`installDeviceBack`), so this file keeps its no-app-imports rule.
    try { window.__aregolandDeviceBack?.(); } catch { /* the page stays */ }
  });
}

/**
 * Demo-Modus vorbereiten. `true` heißt: der Aufrufer darf jetzt den App-Rumpf
 * laden. `false` heißt: es steht schon eine Erklärung auf dem Schirm, und es
 * wird nichts mehr geladen.
 */
export async function startDemoMode(): Promise<boolean> {
  try {
    await installDemoIsolation(DEMO_MARKER);
  } catch (reason) {
    showAbort(reason);
    return false;
  }
  try {
    // ── DIE SPRACHE: UMSTELLEN, NICHT HINSCHREIBEN ───────────────────────
    //
    // Hier stand `writeLocal("aregoland_language", "de")` — und das kam im
    // GEBAUTEN Bündel immer zu spät. `src/i18n/i18n.ts` legt seine Sprache beim
    // MODUL-IMPORT fest (`i18n.init({ lng: resolveInitialLanguage() })`), und
    // dieses Modul liegt im Stück `unterbau`, das der Einstieg STATISCH zieht:
    // es läuft, bevor `main.tsx` seine erste eigene Zeile ausführt. Kein
    // Schreibvorgang in dieser Datei kann früh genug sein — gleich welche
    // Schnittstelle er benutzt und gleich, an welcher Stelle er steht.
    //
    // Die Folge war nicht etwa halbes Deutsch, sondern ein Wortschatz, der die
    // ganze Sitzung „unentschieden" blieb: auf dem Schirm eingedeutschte
    // Schlüssel („Weather teaser title" statt „Wetter"), im Dokument
    // `lang="en"`, und kein einziges Sprach-Stück geladen.
    //
    // IM DEV-SERVER PASSIERT DAS NICHT. Dort ist jedes Modul für sich, und der
    // Wortschatz kommt erst mit dem App-Rumpf. Genau deshalb ist der Fehler
    // durch sechs grüne Prüffälle gelaufen: die messen den Dev-Server, gefilmt
    // wird das Bündel.
    //
    // ES BRAUCHT BEIDE HÄLFTEN, und jede fällt in einer anderen Umgebung aus:
    //
    //   (1) Der Schlüssel im Speicher. Ohne ihn ist `hasChosenLanguage()`
    //       falsch, und die App zeigt die SPRACHWAHL statt sich selbst
    //       (Card 0.31). Gemessen im Dev-Server: `aregoland_language` blieb
    //       leer und auf dem Schirm stand „Choose your language".
    //   (2) Die Umstellung des laufenden Wortschatzes. Ohne sie die rohen
    //       Schlüssel von oben. Gemessen am gebauten Bündel.
    //
    // Dass (1) überflüssig sei, war eine Fehlmessung von mir: `setLanguage`
    // schreibt den Schlüssel zwar selbst — aber nur, wenn es überhaupt läuft.
    // Im Dev-Server steht der Wortschatz schon auf `de` (er hat die ECHTE
    // Ablage gelesen, bevor die Trennung stand), die Umstellung entfällt also,
    // und dann schreibt niemand. Gemessen war nur das Bündel, und dort läuft
    // sie immer. Eine Zahl gilt für die Menge, in der sie erhoben wurde.
    //
    // `setLanguage` lädt das Sprach-Stück per dynamischem Import nach — kein
    // Netz-Aufruf, der Riegel der Trennung greift also nicht. Scheitert es
    // doch, bricht der Start ab und sagt warum; eine Demo, die still in rohen
    // Schlüsseln dasteht, ist genau der Zustand, den dieser Griff beendet.
    //
    // Dass das echte Konto nichts abbekommt, hängt an der Reihenfolge eine
    // Ebene höher: `installDemoIsolation` hat Speicher und Datenbanken längst
    // ersetzt. Diese Zeilen VOR die Trennung zu ziehen wäre der eine Fall, in
    // dem die Demo ins echte Konto schriebe.
    //
    // Geschrieben wird über den ehrlichen Weg (1409), nicht mit einem direkten
    // `setItem`: Diese Stelle muss nicht blind bleiben. Der direkte Griff war
    // hier ein Versehen — an der Zeitfrage oben ändert die Schnittstelle
    // nichts, das sagt der Absatz darüber selbst. Also gilt der Riegel aus
    // `eslint.config.js` wie überall, und die Ausnahme-Liste bleibt kurz.
    //
    // Der Rückgabewert wird gelesen, weil er hier etwas Sichtbares bedeutet:
    // ohne den Schlüssel ist `hasChosenLanguage()` falsch, und statt der Demo
    // steht die Sprachwahl da — Fall (1) von oben. Nach **P16** gilt, was
    // nicht abgelegt wurde, als nicht geschehen; also Abbruch mit Erklärung
    // statt einer Demo, die aussieht wie eine kaputte App.
    //
    // Beides steht in `demo-sprache.ts`, das HIER nachgeladen wird: erst mit
    // diesem Import kommen Speicher und Wortschatz in Reichweite, und er steht
    // hinter der Trennung. Warum eine eigene Datei statt zwei `import()` auf
    // die App-Module, steht in ihrem Kopf.
    const { stelleDemoSpracheUm } = await import("./demo-sprache");
    await stelleDemoSpracheUm();

    const stadt = await import("./demo-stadt");
    const sicht = sichtAus(window.location.search, stadt.stadtFreigegeben() ? stadt.stadtMensch : null);
    // „Noch kein Konto" heißt: NICHTS anlegen. Genau das will Aras sehen
    // (1703ao: „das Knopf sollte mich quasi auf eine Frische Konto leiten") —
    // ohne `aregoland_identity` legt `App.tsx` still ein neues Konto an und
    // zeigt den Willkommen-Weg. Das ist die gefährliche Verfassung, nicht die
    // harmlose: Sie darf NUR im abgetrennten Speicher passieren, und der steht
    // seit `installDemoIsolation` weiter oben.
    //
    // Die Sprache bleibt trotzdem gesetzt (gleich darüber). Sonst käme zuerst
    // die SPRACHWAHL — die gehört zwar auch zum ersten Start, ist aber nicht
    // das, wonach gefragt wurde, und ohne sie stünde die Demo in rohen
    // Textschlüsseln da.
    if (sicht.startsWith("stadt:")) {
      const { seedStadt } = await import("./demo-stadt-seed");
      await seedStadt(sicht.slice("stadt:".length));
    } else if (sicht !== SICHT_NEU) {
      const { seedDemoAccount } = await import("./demo-data");
      await seedDemoAccount(sicht as SichtId);
    }
  } catch (reason) {
    // Hier kann nichts mehr nach außen gehen — die Trennung steht ja. Trotzdem
    // Abbruch: Eine Demo ohne ihre Inhalte wäre ein leeres Konto, und ein
    // leeres Konto sähe im Bildschirmfoto aus wie eine kaputte App.
    showAbort(reason);
    return false;
  }
  // ERST HIER, nicht früher: Solange einer der Schritte oben schiefgehen kann,
  // steht am Ende der Abbruch-Bildschirm — und aus einer Sackgasse muss Zurück
  // hinausführen. Festgehalten wird nur eine LAUFENDE Demo.
  try {
    installDemoBackTrap();
    const { startDemoStelleMeldung } = await import("./demo-stelle");
    // 1703z: Meldet dem einbettenden Fenster den offenen Bildschirm. Steht
    // hier neben dem Zurück-Riegel, weil beides dasselbe ist: Zubehör für den
    // Rahmen, in dem die Demo gezeigt wird. Und aus demselben Grund erst NACH
    // Trennung und Inhalten — vorher gibt es nichts zu melden, und ein
    // Abbruch-Bildschirm hat keinen Ort.
    startDemoStelleMeldung();
  } catch {
    // Kein Grund, die Demo deswegen nicht zu starten: Ohne den Riegel ist sie
    // vollständig und ungefährlich, sie steht dann nur wieder so da wie vor
    // 1703t. Der Schaden wäre ein hässliches Bild, kein verlorenes Konto.
    // Dasselbe gilt für die Stellen-Meldung: ohne sie sagt der Knopf in AL,
    // dass keine vorliegt (**P14**) — die Demo selbst ist vollständig.
  }
  return true;
}
