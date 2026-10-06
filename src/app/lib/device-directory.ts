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

import { getAccountRoster } from "@/app/lib/account-devices";
import { getAllContactRosters } from "@/app/lib/contact-device-rosters";
import { getDeviceLastSeen } from "@/app/lib/device-last-seen";
import { getPeerDeviceName } from "@/app/lib/peer-device-names";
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
 * Konto-Liste, dann in allen geteilten Listen. Null, wenn keine Quelle das Gerät
 * kennt (dann bleibt es bei der neutralen Bezeichnung).
 */
export function getDeviceProfile(deviceId: string): DeviceProfile | null { // test seam (2943l)
  if (!deviceId) return null;

  let best: DeviceProfile | null = null;
  const own = getAccountRoster().find((d) => d.deviceId === deviceId);
  if (own && hasDeviceProfile(own)) best = pickProfile(own);

  if (!best) {
    for (const roster of getAllContactRosters()) {
      for (const d of roster.devices) {
        if (d.deviceId !== deviceId || !hasDeviceProfile(d)) continue;
        // 2943: nur Steckbriefe, die die Liste BELEGT (oder der Kontakt für sich
        // selbst) — sonst gäbe jeder Kontakt fremden Geräten Namen.
        if (d.deviceId !== roster.knownDeviceId && !roster.attestedIds.includes(d.deviceId)) continue;
        // Mehrere Kontakte können dasselbe Gerät kennen — der frischere Stand gewinnt.
        if (!best || stampOf(d.profileAt) > stampOf(best.profileAt)) best = pickProfile(d);
      }
    }
  }

  // 941 (Schritt C): Habe ich dem Gerät selbst einen Namen gegeben (Verwalter →
  // Kind-Gerät) und ist der neuer als der mitgeteilte, gilt meiner. Der Rest des
  // Steckbriefs (Art, Version) bleibt in jedem Fall der des Geräts — den kann
  // nur es selbst kennen.
  const mine = getPeerDeviceName(deviceId);
  if (mine && stampOf(mine.profileAt) > stampOf(best?.profileAt)) {
    return { ...(best ?? {}), name: mine.name, profileAt: mine.profileAt };
  }
  return best;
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
    label: labels.get(deviceId) ?? "Gerät",
    art: deviceArtLabel(profile),
    kind: profile?.kind ?? null,
    appVersion: profile?.appVersion ?? null,
    lastSeenAt: getDeviceLastSeen(deviceId),
    hasProfile: hasDeviceProfile(profile),
  }));
}

function pickProfile(d: DeviceProfile): DeviceProfile {
  return { name: d.name, kind: d.kind, shell: d.shell, appVersion: d.appVersion, profileAt: d.profileAt };
}

function stampOf(iso: string | undefined): number {
  const n = Date.parse(iso ?? "");
  return Number.isNaN(n) ? 0 : n;
}
