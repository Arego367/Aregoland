import { matchDeviceLanguage } from "@/i18n/device-language";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import PublicSpace from "./app/components/PublicSpace";
import "./styles/public.css";
import { fehlerseiteHolen, hausFehlt, pagePath, rootSpaceSlug, seitenZiel } from "./public-root";
import EchtheitSeite from "./app/components/EchtheitSeite";
import { SchreibUnsSeite } from "./app/components/SchreibUns";
import { AregolandFusszeile } from "./app/components/PublicSpace";
import { aregolandApiBase } from "./app/lib/page-report-net";
import { loadPageWords, pageDirection } from "./public-page/words";

/** 3400: die Prüfseite. */
const ECHTHEIT_PFAD = "echtheit";
/**
 * 3480 (card 2.3.10): „Schreib uns“ ohne App — unser eigenes Haus mit dem
 * Formular oben offen. nginx gibt beide Pfade unserem eigenen Haus.
 */
const SCHREIB_UNS_PFADE = new Set(["support", "hilfe"]);
/** 7240 (card 2.3.13): the wishes for Aregoland, the list and one of them. */
const WISHES_PATH = /^wishes(\/\d+)?$/i;

// Self-Unregister: Hauptseite darf keinen SW haben. Wenn ein alter SW
// (z.B. von einer früheren App-Variante auf dieser Domain) noch läuft,
// abmelden und alle Caches löschen — sonst liefert er weiter App-Shells.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => {
    for (const reg of regs) reg.unregister();
  });
}
if (typeof caches !== "undefined") {
  caches.keys().then((keys) => {
    for (const key of keys) caches.delete(key);
  });
}

/**
 * Routing für die Hauptseite:
 *   /<kürzel>        → PublicSpace (Haus mit freigeschalteter Adresse)
 *   /                → das Haus, das auf der Wurzel steht (siehe unten)
 *   /datenschutz, /konto-loeschen, /assets/* → static (von nginx vor uns geroutet)
 *
 * Kürzel-Format: 3–40 Zeichen, Kleinbuchstaben/Zahlen/`_`/`-`, beginnt+endet mit
 * alphanumerisch (`SLUG_FORMAT`). Reservierte Kürzel (`app`, `datenschutz`, …)
 * fängt nginx und der Antrag-Validator schon vorher ab — hier nur Format-Check.
 *
 * Die Wurzel (1420): dort steht das Haus, dessen Kürzel in nginx eingetragen
 * ist — dieselbe Seite wie `/<kürzel>`, nur ohne dass sich die Adresse bewegt.
 * Steht dort keins, liefert nginx diese Seite auf der Wurzel gar nicht erst aus
 * (302 in die App). Hierher kommt die Wurzel also nur MIT Eintrag; die Absage
 * unten ist der Fall, dass er ins Leere zeigt — dann geht es weiter wie
 * vorher. Welches Haus und ob es trägt: `public-root.ts`.
 *
 * `/index.html` statt einer festen Adresse, weil nginx genau diesen Pfad auf
 * `aregoland.eu` schon auf `app.aregoland.eu` umleitet (Schaufenster-Härtung)
 * — und beim Entwickeln liegt dort die App-Hülle desselben Bau-Ordners.
 */
function normalizedPath(): string {
  return pagePath(window.location.pathname);
}

// Entschieden wird in `public-root.ts`, hier wird nur noch gerendert;
// `vonWurzel` entscheidet über die 404-Frage und den „Schreib uns“-Bereich.
//
// 2961h: Ein Kürzel ohne Haus bekommt die 404-Seite (`public/404.html`), dieselbe,
// die nginx jeder unbekannten Adresse gibt — unter der Adresse, die der Besucher
// getippt hat. Die Seite holt sie als Text (`fehlerseiteHolen`) und schreibt sie
// anstelle dieser hier. Der HTTP-Status der Kürzel-Adresse selbst bleibt 200:
// ob es das Haus gibt, weiß nginx nicht.
// Klappt das Holen nicht, bleibt es bei `PublicSpace` und seinem „Diese Seite
// existiert nicht" — dort steht dieselbe Aussage.
async function zeigeFehlerseite(): Promise<boolean> {
  const text = await fehlerseiteHolen();
  if (!text) return false;
  document.open();
  document.write(text);
  document.close();
  fehlerseiteUebersetzen(text);
  return true;
}

/**
 * 6785ab: hier gilt weiter die CSP von `public.html` (kein Skript IN der Seite,
 * public-csp.conf), das Skript der 404-Seite läuft also nicht. Darum setzt das
 * Bündel ihre Worte ein — aus derselben Tabelle, die in der Seite steht.
 */
function fehlerseiteUebersetzen(text: string): void {
  const tabelle = /\/\*WORDS\*\/([\s\S]*?)\/\*END\*\//.exec(text)?.[1];
  if (!tabelle) return;
  const worteJeSprache = JSON.parse(tabelle) as Record<string, Record<string, string>>;
  const sprache = matchDeviceLanguage((code) => code === "de" || code in worteJeSprache);
  const meine = worteJeSprache[sprache];
  if (!meine) return; // Deutsch steht schon da.
  document.documentElement.lang = sprache;
  document.documentElement.dir = sprache === "ar" ? "rtl" : "ltr";
  document.title = meine.title;
  for (const teil of document.querySelectorAll<HTMLElement>("[data-t]")) teil.textContent = meine[teil.dataset.t!] ?? teil.textContent;
}

// 3400 (card 0.1.104 ⑥): `aregoland.eu/echtheit` — die Prüfseite für eine
// gespeicherte Meldung. Kein Haus (nginx liefert den Pfad mit der Seite aus);
// darum vor der Frage nach dem Haus.
// 3480: „Schreib uns“ gehört auf UNSERE Adressen — die Wurzel eines anderen
// Hauses (seine eigene Domain, sein Knoten) fragt `/public-root` genauso.
const unsereAdresse = aregolandApiBase() === "";

/**
 * 6785: die Seite spricht die Sprache des Besuchers. Ihre Worte sind da, bevor
 * etwas gezeichnet wird, und `lang`/`dir` sagen, was wirklich dasteht — auch
 * wenn die Sprachdatei nicht kam und Englisch steht.
 */
const worte = loadPageWords();
async function zeige(seite: ReactElement): Promise<void> {
  const sprache = await worte;
  document.documentElement.lang = sprache;
  document.documentElement.dir = pageDirection();
  createRoot(document.getElementById("root")!).render(seite);
}

if (normalizedPath().toLowerCase() === ECHTHEIT_PFAD) {
  void zeige(<EchtheitSeite />);
} else if (unsereAdresse && WISHES_PATH.test(normalizedPath())) {
  // Its own file: whoever opens a house's page does not load it.
  void import("./app/components/WishesPage").then(({ default: WishesPage }) => zeige(<WishesPage />));
} else if (unsereAdresse && SCHREIB_UNS_PFADE.has(normalizedPath().toLowerCase())) {
  // Ohne Haus auf der Wurzel steht das Formular allein — eine Nachricht geht trotzdem.
  rootSpaceSlug().then((wurzel) => {
    void zeige(
      wurzel
        ? <PublicSpace slug={wurzel} schreibUns="offen" />
        : <SchreibUnsSeite fusszeile={<AregolandFusszeile />} />,
    );
  });
} else seitenZiel(normalizedPath()).then(async (ziel) => {
  if (!ziel) {
    window.location.replace("/index.html");
    return;
  }
  if (!ziel.vonWurzel && (await hausFehlt(ziel.slug)) && (await zeigeFehlerseite())) return;
  void zeige(
    <PublicSpace slug={ziel.slug} schreibUns={ziel.vonWurzel && unsereAdresse ? "kachel" : undefined} />,
  );
});
