/**
 * Geräte-Verzeichnis — „was weiß ich über Geräte-ID X?" (Aufgabe 941).
 *
 * EINE Anlaufstelle für alle Geräte-Listen der App (eigene Geräte in Mein Konto,
 * Geräte des Kindes in der Verwalter-Sicht, Wolke → Geräte & Sicherung). Führt
 * die drei Quellen zusammen:
 *
 *  1. Steckbrief aus der eigenen Konto-Geräte-Liste ({@link account-devices}),
 *  2. Steckbrief aus den geteilten Listen der Kontakte/Verwalter-Linie
 *     ({@link contact-device-rosters}),
 *  3. „zuletzt gesehen" aus dem lokalen Merkbuch ({@link device-last-seen}).
 *
 * Alles rein lokal — der Server wird nichts davon gefragt und speichert nichts
 * davon.
 */

import i18n from "@/i18n/i18n";
import { provenAttestedIds } from "@/app/lib/contact-device-rosters";
import { getDeviceLastSeen } from "@/app/lib/device-last-seen";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import {
  deviceArtLabel,
  hasDeviceProfile,
  resolveDeviceLabels,
  type DeviceKind,
  type DeviceProfile,
} from "@/app/lib/device-profile";

/** Was eine Geräte-Zeile zum Anzeigen braucht. */
export interface DeviceCard {
  deviceId: string;
  /** Anzeige-Name — nie die rohe Geräte-ID; ohne Steckbrief „Gerät 1", „Gerät 2", … */
  label: string;
  /** Art als Wort („Android-Handy (App)") oder null, solange kein Steckbrief da ist. */
  art: string | null;
  /** Art als Wert — die Listen wählen daraus ihr Symbol. */
  kind: DeviceKind | null;
  /** Version, die auf jenem Gerät läuft, oder null. */
  appVersion: string | null;
  /** Wann DIESES Gerät jenes zuletzt live gesehen hat (ISO) oder null. */
  lastSeenAt: string | null;
  /** Trägt das Gerät schon einen echten Steckbrief? */
  hasProfile: boolean;
}

/**
 * Den Steckbrief zu einer Geräte-ID heraussuchen — erst in der eigenen
 * Konto-Liste, dann in allen geteilten Listen (2943: nur, was die Liste BELEGT
 * oder der Kontakt für sich selbst sagt; der frischere Stand gewinnt), und ein
 * hier vergebener Name, wenn er neuer ist (941 C). Null, wenn keine Quelle das
 * Gerät kennt (dann bleibt es bei der neutralen Bezeichnung).
 *
 * 4455b: the rule runs in the core's account card (part `deviceNotes`,
 * `core/src/cards/account/device_notes.rs`); the proven attestations are this
 * run's memory and go in with the question.
 */
export function getDeviceProfile(deviceId: string): DeviceProfile | null { // test seam (2943l)
  if (!deviceId) return null;
  const text = queryCard<string | null>(CoreCard.Account, { deviceNotes: { q: "profile", device: deviceId, attested: provenAttestedIds() } });
  return text === null ? null : JSON.parse(text) as DeviceProfile;
}

/**
 * Geräte-Zeilen für eine Liste bauen. Die Reihenfolge der Eingabe bleibt
 * erhalten (die Aufrufer sortieren selbst, z.B. Hauptgerät zuerst); die
 * Nummerierung der neutralen Bezeichnungen ist davon unabhängig und auf jedem
 * Gerät gleich.
 */
export function buildDeviceCards(deviceIds: string[]): DeviceCard[] {
  const withProfiles = deviceIds.map((deviceId) => ({ deviceId, profile: getDeviceProfile(deviceId) }));
  const labels = resolveDeviceLabels(withProfiles);

  return withProfiles.map(({ deviceId, profile }) => ({
    deviceId,
    label: labels.get(deviceId) ?? i18n.t("settings.deviceFallbackUnknown"),
    art: deviceArtLabel(profile),
    kind: profile?.kind ?? null,
    appVersion: profile?.appVersion ?? null,
    lastSeenAt: getDeviceLastSeen(deviceId),
    hasProfile: hasDeviceProfile(profile),
  }));
}
