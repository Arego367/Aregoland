import { createRoot } from "react-dom/client";
import PublicSpace from "./app/components/PublicSpace";
import "./styles/index.css";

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

// Diese Seite spricht nur Deutsch — ihre Texte stehen hart in `PublicSpace`, es
// gibt keine Sprach-Umschaltung. `public.html` sagt das auch (`lang="de"`), aber
// der Wortschatz der App liegt im geteilten Bau-Stück und meldet beim Start die
// GERÄTE-Sprache ans Dokument — auf einem englischen Gerät stand hier also
// `lang="en"` über deutschem Text, und die Sprachausgabe las ihn mit englischer
// Stimme vor (R5 / WCAG 3.1.1). Wir schreiben Deutsch darum fest und halten es:
// die Meldung des Wortschatzes kommt erst, wenn seine Sprache geladen ist, also
// nach diesem Aufruf. Der Vergleich vor dem Setzen bricht die Rückkopplung
// (Setzen ist selbst wieder eine Änderung).
function keepGerman(): void {
  const html = document.documentElement;
  if (html.lang !== "de") html.lang = "de";
  if (html.dir !== "ltr") html.dir = "ltr";
}
keepGerman();
new MutationObserver(keepGerman).observe(document.documentElement, {
  attributeFilter: ["lang", "dir"],
});

/**
 * Routing für die Hauptseite:
 *   /<kürzel>        → PublicSpace (Haus mit freigeschalteter Adresse)
 *   /                → App (die Sonder-Ansicht ist ausgebaut, siehe unten)
 *   /datenschutz, /konto-loeschen, /assets/* → static (von nginx vor uns geroutet)
 *
 * Kürzel-Format: 3–40 Zeichen, Kleinbuchstaben/Zahlen/`_`/`-`, beginnt+endet mit
 * alphanumerisch. Reservierte Kürzel (`app`, `datenschutz`, …) fängt nginx und der
 * Antrag-Validator schon vorher ab — hier nur Format-Check.
 *
 * Die Sonder-Ansicht ohne Kürzel (`PublicOfficialSpace`, Schaufenster mit
 * Neuigkeiten/Download/Über/Datenschutz) gibt es nicht mehr: das Aregoland-Haus
 * entsteht als Haus wie jedes andere und bekommt dann eine Adresse wie jedes
 * andere. Ohne Kürzel geht es darum in die App. `/index.html` statt einer festen
 * Adresse, weil nginx genau diesen Pfad auf `aregoland.eu` schon auf
 * `app.aregoland.eu` umleitet (Schaufenster-Härtung) — und beim Entwickeln liegt
 * dort die App-Hülle desselben Bau-Ordners.
 */
function normalizedPath(): string {
  return window.location.pathname.replace(/^\//, "").replace(/\/$/, "");
}

function extractSlug(path: string): string | null {
  if (!path) return null;
  if (!/^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/.test(path)) return null;
  return path;
}

const slug = extractSlug(normalizedPath());

if (slug) {
  createRoot(document.getElementById("root")!).render(<PublicSpace slug={slug} />);
} else {
  window.location.replace("/index.html");
}
