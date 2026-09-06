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
 *      kein einziges App-Modul angefasst.
 *   2. Dann die erfundenen Inhalte in den abgetrennten Speicher
 *      (`demo-data`, wird darum ebenfalls erst hier geladen).
 *   3. Erst danach lädt `main.tsx` den App-Rumpf.
 *
 * Geht Schritt 1 oder 2 schief, startet die App GAR NICHT. Eine halb
 * abgetrennte Demo wäre der einzige Fall, in dem dieses Deckblatt echten
 * Schaden anrichten kann — sie schriebe erfundene Daten in Aras' Konto. Im
 * Zweifel bleibt der sichere Zustand stehen (**P16**).
 */

import { installDemoIsolation } from "./demo-isolation";
import { startDemoStelleMeldung } from "./demo-stelle";

/** Der Parameter, an dem der Einstieg die Demo erkennt. */
export const DEMO_MARKER = "demo";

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
    // DIE SPRACHE ZUERST, und zwar vor dem ersten App-Modul — nicht aus
    // Ordnungsliebe, sondern weil `src/i18n/i18n.ts` seine Sprache beim
    // MODUL-IMPORT festlegt (`i18n.init({ lng: resolveInitialLanguage() })`).
    // Steht dann noch nichts im Speicher, startet der Wortschatz als
    // „unentschieden" und bleibt es die ganze Sitzung: die App sähe deutsch
    // aus, aber jeder Text, den diese Notfassung nicht kennt, käme als
    // eingedeutschter Schlüssel heraus („Title" statt „Kreis").
    //
    // Gemessen genau so passiert: kaum zog `demo-data` über die Kreis-Inhalte
    // ein App-Modul herein, das seinerseits den Wortschatz anfasst, stand im
    // Kreis „Title", „Children title", „Children summary". Der Speicher war
    // dabei tadellos gefüllt — sichtbar wurde es nur auf dem Schirm.
    const { writeLocal } = await import("@/app/lib/local-store");
    writeLocal("aregoland_language", "de");

    const { seedDemoAccount } = await import("./demo-data");
    await seedDemoAccount();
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
