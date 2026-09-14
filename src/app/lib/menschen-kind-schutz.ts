/**
 * Kind-in-Raum-Schutz — siehe Aufgabe 1021l.
 *
 * Wenn ein Kind (FSK 6/12) Mitglied eines Raums ist:
 *   - andere Raum-Mitglieder können das Kind NICHT antippen → DM
 *   - Klick auf den Kind-Eintrag führt nur in den Raum-Kanal
 *   - für privaten Kontakt müssen sie den Verwalter ansprechen (Verwalter-Bridge)
 *
 * Aktivierung:
 *   - automatisch über das Konto selbst: ist es FSK 6/12 bzw. hat einen Verwalter
 *     verknüpft, propagiert der Server `is_child` in den Raum-Membership-Daten
 *   - explizit über den Raum-Manager: markiert ein Mitglied von Hand als Kind
 *     (Shield-Toggle in der Mitglieder-Liste) → registerKindInRoom
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
const STORAGE_KEY = localKey("aregoland_child_in_space", {
  stays: "unserved",
  why: "Die Kind-Markierung des Raum-Managers liegt nur auf dem Gerät, auf dem sie gesetzt wurde.",
});

export interface KindInRoomEntry {
  /** AregolandID des Kind-Mitglieds. */
  childId: string;
  /** AregolandID des Verwalters (Eltern), der das Kind hier markiert hat. */
  parentId: string;
  /** Anzeigename des Verwalters (Snapshot zum Zeitpunkt der Eintragung). */
  parentName?: string;
  /** Anzeigename des Kindes (Snapshot). */
  childName?: string;
  /** Wann eingetragen — Unix-ms. */
  registeredAt: number;
}

type KindInRoomMap = Record<string, KindInRoomEntry[]>;

function readMap(): KindInRoomMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as KindInRoomMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeMap(map: KindInRoomMap): void {
  writeLocal(STORAGE_KEY, JSON.stringify(map));
}

/** Liefert alle in einem Raum als Kind markierten Mitglieder. */
export function getKindEntriesInRoom(spaceId: string): KindInRoomEntry[] {
  const map = readMap();
  return map[spaceId] ?? [];
}

/** Markiert ein Kind als in diesem Raum anwesend (von Eltern aufgerufen). */
export function registerKindInRoom(spaceId: string, entry: KindInRoomEntry): void {
  const map = readMap();
  const list = map[spaceId] ?? [];
  const idx = list.findIndex(e => e.childId === entry.childId);
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);
  map[spaceId] = list;
  writeMap(map);
}

/** Entfernt die Markierung. */
export function unregisterKindInRoom(spaceId: string, childId: string): void {
  const map = readMap();
  const list = map[spaceId] ?? [];
  const next = list.filter(e => e.childId !== childId);
  if (next.length === 0) delete map[spaceId];
  else map[spaceId] = next;
  writeMap(map);
}

/**
 * True, wenn der Mitglied-Eintrag im Raum als Kind geschützt ist.
 *
 * `memberIsChild` ist der Server-propagierte Flag aus 4.11
 * (`SpaceMember.is_child`): bei `true` sofortiger Treffer ohne Storage-
 * Lookup. Wenn `undefined` oder `false`, Fallback auf die Eltern-Markierung
 * aus 4.10. Logik ist ODER — beide Quellen sind gleichberechtigt.
 */
export function isProtectedChildInRoom(
  spaceId: string,
  memberDeviceId: string,
  memberIsChild?: boolean,
): boolean {
  if (memberIsChild === true) return true;
  const list = getKindEntriesInRoom(spaceId);
  return list.some(e => e.childId === memberDeviceId);
}

/** Liefert den Verwalter-Eintrag eines Kindes in einem Raum, oder null. */
export function getVerwalterForKindInRoom(
  spaceId: string,
  childDeviceId: string,
): KindInRoomEntry | null {
  const list = getKindEntriesInRoom(spaceId);
  return list.find(e => e.childId === childDeviceId) ?? null;
}
