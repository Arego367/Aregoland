import { createRoot } from "react-dom/client";
import PublicOfficialSpace from "./app/components/PublicOfficialSpace";
import PublicSpace from "./app/components/PublicSpace";
// i18n initialisieren: die geteilten Panels (DownloadPanel, PrivacyPolicy) nutzen
// useTranslation. Ohne diese Init lieferte t() rohe Schlüssel statt Text. Auf der
// öffentlichen Seite gibt es keine Sprach-Umschaltung, also greift die Standard-
// Sprache (Deutsch).
import { i18nReady } from "./i18n/i18n";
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
function normalizedPath(): string {
  return window.location.pathname.replace(/^\//, "").replace(/\/$/, "");
}

function extractSlug(path: string): string | null {
  if (!path) return null;
  if (!/^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/.test(path)) return null;
  return path;
}

const path = normalizedPath();
const slug = extractSlug(path);

// Card 0.30: Die Sprache wird nachgeladen — erst danach malen, sonst zeigt die
// Seite für einen Moment rohe Schlüssel statt Text.
void (async () => {
  await i18nReady.catch(() => {});
  const root = createRoot(document.getElementById("root")!);
  root.render(slug ? <PublicSpace slug={slug} /> : <PublicOfficialSpace />);
})();
