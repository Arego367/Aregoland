import { createRoot } from "react-dom/client";
import PublicSpace from "./app/components/PublicSpace";
import "./styles/public.css";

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
