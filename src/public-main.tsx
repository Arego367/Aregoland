import { createRoot } from "react-dom/client";
import PublicSpace from "./app/components/PublicSpace";
import "./styles/public.css";
import { fehlerseiteHolen, hausFehlt, pagePath, rootSpaceSlug, seitenZiel } from "./public-root";
import EchtheitSeite from "./app/components/EchtheitSeite";
import { SchreibUnsSeite } from "./app/components/SchreibUns";
import { AregolandFusszeile } from "./app/components/PublicSpace";
import { aregolandApiBase } from "./app/lib/page-report-net";

/** 3400: die Prüfseite. */
const ECHTHEIT_PFAD = "echtheit";
/**
 * 3480 (card 2.3.10): „Schreib uns“ ohne App — unser eigenes Haus mit dem
 * Formular oben offen. Beide Namen sind reserviert (`RESERVED_URL_SLUGS`).
 */
const SCHREIB_UNS_PFADE = new Set(["support", "hilfe"]);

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

// Entschieden wird in `public-root.ts`, hier wird nur noch gerendert. Das
// Ergebnis geht als Ganzes weiter (`{...ziel}`) — so kann `vonWurzel` auf dem
// Weg nicht verlorengehen, und die Entscheidung hängt an EINEM Prüflauf.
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
  return true;
}

// 3400 (card 0.1.104 ⑥): `aregoland.eu/echtheit` — die Prüfseite für eine
// gespeicherte Meldung. Ein reservierter Name (`RESERVED_URL_SLUGS` in
// signaling-server/server.js), kein Haus; darum vor der Frage nach dem Haus.
// 3480: „Schreib uns“ gehört auf UNSERE Adressen — die Wurzel eines anderen
// Hauses (seine eigene Domain, sein Knoten) fragt `/public-root` genauso.
const unsereAdresse = aregolandApiBase() === "";

if (normalizedPath().toLowerCase() === ECHTHEIT_PFAD) {
  createRoot(document.getElementById("root")!).render(<EchtheitSeite />);
} else if (unsereAdresse && SCHREIB_UNS_PFADE.has(normalizedPath().toLowerCase())) {
  // Ohne Haus auf der Wurzel steht das Formular allein — eine Nachricht geht trotzdem.
  rootSpaceSlug().then((wurzel) => {
    createRoot(document.getElementById("root")!).render(
      wurzel
        ? <PublicSpace slug={wurzel} vonWurzel schreibUns="offen" />
        : <SchreibUnsSeite fusszeile={<AregolandFusszeile />} />,
    );
  });
} else seitenZiel(normalizedPath()).then(async (ziel) => {
  if (!ziel) {
    window.location.replace("/index.html");
    return;
  }
  if (!ziel.vonWurzel && (await hausFehlt(ziel.slug)) && (await zeigeFehlerseite())) return;
  createRoot(document.getElementById("root")!).render(
    <PublicSpace {...ziel} schreibUns={ziel.vonWurzel && unsereAdresse ? "kachel" : undefined} />,
  );
});
