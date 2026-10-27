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

import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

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

/**
 * 3906p: the store and its rules run in the core's account card (part
 * `rosters`, start module, `core/src/cards/account/rosters.rs`).
 */
function rostersAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { rosters: action });
}
function rostersAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { rosters: question });
}

/**
 * 941 (Schritt C): Einen Namen für ein Gerät eines Kontakts vergeben —
 * gesäubert (wie ein Steckbrief-Name) und mit frischem Stempel. `null`, wenn
 * Gerät oder Name unbrauchbar sind.
 */
export function setPeerDeviceName(deviceId: string, name: string): PeerDeviceName | null {
  const entry = rostersAct<string | null>({ op: "setPeerName", deviceId, name });
  return entry === null ? null : JSON.parse(entry) as PeerDeviceName;
}

/** Der hier vergebene Name für dieses Gerät — oder `null`. */
export function getPeerDeviceName(deviceId: string): PeerDeviceName | null {
  const entry = rostersAsk<string | null>({ q: "peerName", deviceId });
  return entry === null ? null : JSON.parse(entry) as PeerDeviceName;
}

/** Alle hier vergebenen Namen (lesbare Einträge). */
export function getAllPeerDeviceNames(): PeerDeviceName[] {
  return JSON.parse(rostersAsk<string>({ q: "peerNames" })) as PeerDeviceName[];
}

/**
 * Den eigenen Namen verwerfen, wenn das Gerät selbst einen NEUEREN führt — der
 * Name des Geräts selbst gewinnt dann. `true`, wenn verworfen.
 */
export function dropPeerDeviceNameIfOlder(deviceId: string, otherProfileAt: string | undefined): boolean {
  return rostersAct<boolean>({ op: "dropPeerName", deviceId, ...(otherProfileAt === undefined ? {} : { other: otherProfileAt }) });
}

/** Namen von Geräten vergessen (z. B. wenn das Kind getrennt wurde). */
export function forgetPeerDeviceNames(deviceIds: Iterable<string>): void {
  rostersAct({ op: "forgetPeerNames", ids: Array.from(deviceIds) });
}
