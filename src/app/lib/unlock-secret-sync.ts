/**
 * Entsperr-Geheimnis — Geräteabgleich-Seite (Aufgabe 1061).
 *
 * Getrennt von der Lese-/Prüf-Seite ({@link @/app/auth/unlock-secret}), weil hier
 * die P2P-Abgleich-Maschinerie (sync-engine → device-sync) hängt, die am
 * Modul-Rand `window` zieht. Der Sperrbildschirm liegt in der Boot-Kette und
 * prüft nur — der soll die Abgleich-Schicht NICHT mitziehen. Gleiche Aufteilung
 * wie `allow-links-sync.ts` neben `allow-links.ts`.
 *
 * WARUM ES ÜBERHAUPT REIST: Ein Konto, ein aufgeschriebener Wert. Sonst hätte
 * jedes Gerät seinen eigenen Zettel, und ein frisch gekoppeltes Gerät hätte gar
 * keinen — es fiele auf den alten Server-Anker zurück, und genau den soll 1061
 * loswerden. Der Kanal ist P2P und E2E mit dem Konto-Geheimnis verschlossen
 * (`account-secret.ts`); der Server kann ihn nicht öffnen. Nicht zirkulär: der
 * Kanal-Schlüssel kommt aus dem Konto-Geheimnis, nicht aus diesem Wert — anders
 * als beim Konto-Geheimnis selbst, das darum nie hier reisen darf.
 *
 * Er landet damit auch auf dem eigenen Nest (der Abgleich-Speicher dort hält die
 * Töpfe; gedrückt werden nur Menschen/Alltag bei `only-this`). Das gibt niemandem
 * etwas Neues: das Nest hält ohnehin das Konto-Geheimnis, wer daran kommt, kommt
 * an alles. Es ist die eigene Hardware, nicht unser Server.
 *
 * LWW (Standard-Merge): Würfeln zwei Geräte unabhängig voneinander eins (nur
 * möglich, solange sie sich noch nie abgeglichen haben), gewinnt das jüngere auf
 * allen Geräten. Das kostet niemanden den Zugang: die Einstellungs-Karte zeigt
 * auf JEDEM eigenen Gerät den geltenden Wert — wer vor einem gesperrten Gerät
 * steht, liest ihn am Nachbargerät ab. Ein Einzel-Gerät hat den Fall gar nicht.
 */

import { registerSyncedValue, defineValuePot } from "@/app/lib/sync-engine";
import {
  UNLOCK_SECRET_AT_KEY,
  UNLOCK_SECRET_EVENT,
  setUnlockSecret,
  getUnlockSecret,
} from "@/app/auth/unlock-secret";

/** Topf-Name am gemeinsamen Daten-Verteiler (sync-engine.ts). */
const POT_UNLOCK_SECRET = defineValuePot("unlock_secret");

let unlockSecretSyncWired = false;

/**
 * Meldet das Entsperr-Geheimnis am gemeinsamen Geräteabgleich an. Einmal in der
 * Startkette (App.tsx, vor initSyncEngine).
 */
export function initUnlockSecretSync(): void {
  if (unlockSecretSyncWired) return;
  unlockSecretSyncWired = true;

  registerSyncedValue({
    pot: POT_UNLOCK_SECRET,
    atKey: UNLOCK_SECRET_AT_KEY,
    // Jede lokale Änderung (Erst-Anlage, Neu-Vergabe) meldet sich über dieses
    // Ereignis; die Engine holt sich den Wert dann selbst und verteilt ihn.
    changeEvents: [UNLOCK_SECRET_EVENT],
    read: () => getUnlockSecret(),
    apply: setUnlockSecret,
  });
}
