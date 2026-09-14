/**
 * Der Start-Bildschirm: welche Kachel die App beim Öffnen zeigt.
 *
 * Eigene Datei, weil drei Stellen ihn schreiben (Einstellungs-Seite, App-Start,
 * Verwalter-Einstellung beim Kind) und ein Schlüssel genau EINE Antwort auf
 * „reist das?" hat — hier steht sie.
 */

import { localKey } from "@/app/lib/local-store";

export const START_SCREEN_KEY = localKey("aregoland_start_screen", {
  stays: "unserved",
  why: "Die eigene Wahl des Start-Bildschirms reist zu keinem anderen eigenen Gerät; beim Kind setzt sie der Verwalter-Kanal je Gerät.",
});
