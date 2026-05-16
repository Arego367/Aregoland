import { createRoot } from "react-dom/client";
import PublicOfficialSpace from "./app/components/PublicOfficialSpace";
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

/**
 * Aufgabe 1178b — Routing für die Hauptseite:
 *   /                → PublicOfficialSpace (Aregoland Official, hardcoded)
 *   /<slug>          → PublicSpace (Render eines Aras-aktivierten Raum-Slugs)
 *   /datenschutz, /konto-loeschen, /assets/* → static (von nginx vor uns geroutet)
 *
 * Slug-Format: 3–40 Zeichen, Kleinbuchstaben/Zahlen/`_`/`-`, beginnt+endet mit
 * alphanumerisch. Reservierte Slugs (`app`, `datenschutz`, …) fängt nginx und der
 * Antrag-Validator schon vorher ab — hier nur Format-Check, sonst Official.
 */
function extractSlug(): string | null {
  const path = window.location.pathname.replace(/^\//, "").replace(/\/$/, "");
  if (!path) return null;
  if (!/^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/.test(path)) return null;
  return path;
}

const slug = extractSlug();
createRoot(document.getElementById("root")!).render(
  slug ? <PublicSpace slug={slug} /> : <PublicOfficialSpace />
);
