/**
 * Namen, die ich für FREMDE Geräte vergebe (Aufgabe 941, Schritt C).
 *
 * Ein Verwalter benennt die Geräte seines Kindes um. Diese Namen kann er nicht
 * in den Steckbrief des Kind-Geräts schreiben — der gehört dem Kind und kommt
 * über dessen geteilte Geräte-Liste ({@link contact-device-rosters}), die bei
 * jedem Empfang komplett ersetzt wird. Darum liegen sie in einem EIGENEN Topf:
 *
 *  1. Er überlagert die Anzeige sofort, ohne die empfangene Liste anzufassen
 *     ({@link device-directory}).
 *  2. Er reist als `peerProfiles`-Abschnitt auf der ohnehin verschickten
 *     Geräte-Liste zum Kind ({@link device-roster-share}), das ihn in den
 *     Steckbrief seines eigenen Geräts übernimmt — von dort verteilt es ihn
 *     wie jeden anderen Steckbrief weiter.
 *
 * Konfliktauflösung wie überall beim Geräte-Abgleich: der neuere
 * Änderungs-Stempel gewinnt. Benennt der Besitzer sein Gerät selbst später um,
 * setzt sich seine Änderung durch — und umgekehrt.
 *
 * EISERNE REGEL: rein lokal + P2P. Der Server erfährt keinen dieser Namen.
 */

import { sanitizeDeviceProfile } from "@/app/lib/device-profile";
import { writeLocal, localKey } from "@/app/lib/local-store";

export const STORE_KEY = localKey("aregoland_peer_device_names", {
  stays: "unserved",
  why: "Namen für Kind-Geräte reisen zum Kind, aber nicht zu den anderen Geräten des Verwalters.",
});

/** Ein für ein fremdes Gerät vergebener Name mit seinem Änderungs-Stempel. */
export interface PeerDeviceName {
  deviceId: string;
  name: string;
  /** ISO — derselbe Stempel-Begriff wie `profileAt` im Steckbrief. */
  profileAt: string;
}

type Store = Record<string, PeerDeviceName>;

function loadStore(): Store {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

function saveStore(store: Store): void {
  writeLocal(STORE_KEY, JSON.stringify(store));
}

/**
 * Einen Namen für ein fremdes Gerät vergeben. Gibt den Eintrag zurück (bzw. null,
 * wenn der Name leer oder unbrauchbar ist). Der Aufrufer teilt ihn danach über
 * die Geräte-Liste mit — hier wird nichts verschickt.
 */
export function setPeerDeviceName(deviceId: string, name: string): PeerDeviceName | null {
  if (!deviceId) return null;
  const at = new Date().toISOString();
  // Über dieselbe Säuberung wie ein empfangener Steckbrief — gleiche Längen,
  // gleiche Zeichen-Regeln, damit der Name unterwegs nicht noch beschnitten wird.
  const clean = sanitizeDeviceProfile({ name, profileAt: at }).name;
  if (!clean) return null;

  const store = loadStore();
  const entry: PeerDeviceName = { deviceId, name: clean, profileAt: at };
  store[deviceId] = entry;
  saveStore(store);
  return entry;
}

/** Der selbst vergebene Name für ein fremdes Gerät (oder null). */
export function getPeerDeviceName(deviceId: string): PeerDeviceName | null {
  if (!deviceId) return null;
  const entry = loadStore()[deviceId];
  if (!entry || typeof entry.name !== "string" || !entry.name) return null;
  if (typeof entry.profileAt !== "string" || Number.isNaN(Date.parse(entry.profileAt))) return null;
  return entry;
}

/** Alle selbst vergebenen Namen — zum Mitschicken auf der Geräte-Liste. */
export function getAllPeerDeviceNames(): PeerDeviceName[] {
  return Object.values(loadStore()).filter((e): e is PeerDeviceName =>
    !!e && typeof e.name === "string" && !!e.name
    && typeof e.deviceId === "string" && !!e.deviceId
    && typeof e.profileAt === "string" && !Number.isNaN(Date.parse(e.profileAt)));
}

/**
 * Einen selbst vergebenen Namen fallen lassen, sobald der Besitzer sein Gerät
 * NEUER benannt hat — sonst würde mein alter Name ihn bei jedem Verbinden
 * wieder überschreiben (Ping-Pong zwischen Verwalter und Kind).
 */
export function dropPeerDeviceNameIfOlder(deviceId: string, otherProfileAt: string | undefined): boolean {
  const mine = getPeerDeviceName(deviceId);
  if (!mine || !otherProfileAt) return false;
  const theirs = Date.parse(otherProfileAt);
  if (Number.isNaN(theirs) || theirs <= Date.parse(mine.profileAt)) return false;
  const store = loadStore();
  delete store[deviceId];
  saveStore(store);
  return true;
}

/** 2943: Die Namen dieser Geräte vergessen — wenn ihr Mensch getilgt wird (`person-purge.ts`). */
export function forgetPeerDeviceNames(deviceIds: Iterable<string>): void {
  const store = loadStore();
  let changed = false;
  for (const id of deviceIds) {
    if (id in store) { delete store[id]; changed = true; }
  }
  if (changed) saveStore(store);
}
