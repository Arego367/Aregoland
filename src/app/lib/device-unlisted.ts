/**
 * „Dieses Gerät steht nicht in der Geräte-Liste des Kontos" (Aufgabe 1131b, S6).
 *
 * Ein aus dem Konto entferntes Gerät merkte davon bisher nichts. Die sichtbare
 * Spur (`removed-devices.ts`) entsteht ausdrücklich nur auf den VERBLEIBENDEN
 * Geräten, und das signierte Widerruf-Flag → `lockDevice("removed")` greift in
 * zwei Fällen nicht: es kam nicht durch (das Hinterlegen ist seit 1029 „Bemühen,
 * keine Bedingung"), oder der Aussteller steht nicht im Roster des Ziels
 * (`device-revocation.ts`; das ist richtig so und bleibt). Das Gerät fiel also
 * aus dem Konto und sagte es niemandem — genau das verbietet S6.
 *
 * **Kein Riegel.** Die Registry-Antwort ist nicht signiert und nicht gegen das
 * Roster prüfbar; aus ihr folgt hier NIE eine Sperre — sonst wäre der Server
 * genau die Waffe, die ihm 2.7.11 ausdrücklich nicht gibt (S9, S10). Die App
 * läuft normal weiter, die Notfall-Hilfe bleibt erreichbar (R3). `lockDevice`
 * hängt unverändert allein am signierten Flag; von hier führt kein Weg dorthin.
 *
 * **Zustand, nicht Nachricht.** Was hier steht, ist reine Beweislage: der
 * Hinweis wird daraus abgeleitet und endet von selbst, sobald das eigene Gerät
 * wieder in einer Antwort steht. Kein Wegklicken, keine Frist — anders als die
 * Notiz in `removed-devices.ts`, die eine Nachricht über ein ANDERES Gerät ist
 * und darum verfällt.
 *
 * Speicher (localStorage): `aregoland_device_unlisted` — profil-gebunden wie
 * jeder `aregoland_*`-Schlüssel (profiles.ts swappt ihn beim Profil-Wechsel mit).
 */

import type { OwnRegistryEntryState } from "@/app/auth/identity";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

localKey("aregoland_device_unlisted", {
  stays: "device",
  why: "Beweislage, dass DIESES Gerät nicht in der Geräte-Liste des Kontos steht.",
});

/** Feuert, wenn der abgeleitete Hinweis erscheint oder verschwindet. */
export const DEVICE_UNLISTED_EVENT = "aregoland-device-unlisted-changed";

/*
 * Die Entprellung (4455b: die Regel läuft im Kern, Karte 2, Teil
 * `deviceNotes`, `core/src/cards/account/device_notes.rs`). Ein Fehlalarm sagt
 * einem Nutzer, sein Gerät gehöre nicht mehr zum Konto, und bewegt ihn zum
 * Neu-Koppeln oder lokalen Löschen — ein Schaden, den wir selbst ausgelöst
 * hätten. Darum gehen erst drei Bestätigungen mit je einer Stunde Abstand über
 * einen Tag Spanne auf; jeder Abstand zählt höchstens einen halben Tag (1131m:
 * ein Uhr-Sprung nach vorn füllt die Spanne nicht allein), und läuft die Uhr
 * zurück, wird die Beweislage verworfen und baut sich neu auf — lieber einmal
 * von vorn als ein Hinweis, den eine schiefe Uhr aufgehen lässt.
 */

/** Steht dieses Gerät nach mehreren unabhängigen Abrufen nicht in der Liste? */
export function isDeviceUnlisted(): boolean {
  return queryCard<boolean>(CoreCard.Account, { deviceNotes: { q: "unlisted" } });
}

/**
 * Eine Registry-Antwort verbuchen — gefüttert aus dem Geräte-Abgleich
 * (`seedKnownDevices`), der die Liste ohnehin regelmäßig holt.
 *
 * * `listed` — das eigene Gerät steht drin: die Beweislage ist hinfällig und
 *   wird gelöscht. Damit endet der Hinweis von selbst, ohne Zutun des Nutzers.
 * * `unanswered` — keine brauchbare Antwort (Funkloch, Registry weg, leere
 *   Liste). Bestätigt nichts und widerlegt nichts: die Beweislage bleibt
 *   unangetastet stehen, es wird aber auch nichts hinzugezählt (S10).
 * * `missing` — es kam eine Antwort ohne das eigene Gerät. Zählt, aber nur mit
 *   Mindest-Abstand zum letzten Mal.
 */
export function noteOwnRegistryEntry(state: OwnRegistryEntryState): void {
  const out = actCard<{ changed: boolean }>(CoreCard.Account, { deviceNotes: { op: "registry", state } });
  if (out.changed) notifyChanged();
}

function notifyChanged(): void {
  try { window.dispatchEvent(new Event(DEVICE_UNLISTED_EVENT)); } catch { /* SSR/Tests */ }
}
