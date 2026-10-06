/**
 * Über welche Kalender eines Kindes sein Verwalter bestimmt (Deckblatt 1774):
 * nur über Häuser, in denen BEIDE sind.
 *
 * DER BEFUND. Der Verwalter wählte aus seinen EIGENEN Häusern, und das Kind
 * filterte seine Häuser durch genau diese Liste. Ein Haus, in dem nur das Kind
 * ist — Schulklasse, Verein —, stand darin nie, fiel also beim ersten Anfassen
 * aus dem Kalender des Kindes, und niemand konnte es zurückholen.
 *
 * DIE REGEL. Ein Haus, in dem kein Verwalter Mitglied ist, bleibt dem Kind
 * immer sichtbar, egal was in der Liste steht. Beide Seiten rechnen das aus dem,
 * was sie ohnehin haben — der Mitglieder-Liste des Hauses:
 *  - das Kind sieht, ob einer seiner Verwalter in seinem Haus ist;
 *  - der Verwalter sieht, ob das Kind in seinem Haus ist.
 * Es geht dafür nichts neu über die Leitung. Insbesondere meldet das Kind dem
 * Verwalter NICHT, in welchen Häusern es ist (**R2**).
 *
 * Eine Liste von vor dieser Regel heilt damit von selbst: ihre fremden
 * Kennungen treffen kein Haus des Kindes, und die Häuser ohne Verwalter kommen
 * ohne jedes Zutun zurück.
 *
 * Kennt eine Seite eine Mitgliedschaft noch nicht, gilt das Haus als nicht
 * geteilt — beim Kind heißt das sichtbar, beim Verwalter nicht angeboten.
 */

import { getVerwalter } from "@/app/auth/identity";
import { getAttestedContactDevices } from "@/app/lib/contact-device-rosters";

/** Die Teile eines Haus-Eintrags, die hier gelesen werden. */
export interface ScopeMember {
  deviceId?: string;
  memberDevices?: { devices?: { deviceId?: string }[] };
}
export interface ScopeSpace {
  id: string;
  name?: string;
  members?: ScopeMember[];
}

/**
 * Ist eines dieser Geräte Mitglied des Hauses — als Mitglieds-Kennung oder als
 * belegtes Geschwister-Gerät? Dieselbe Regel wie `memberHasDevice`
 * (`spaces-domain.ts`); hier nachgebaut, weil das Modul dort die ganze
 * Haus-Anzeige mitlädt und dieser Filter an jeder Kalender-Fläche hängt.
 */
function spaceHasAnyDevice(space: ScopeSpace, deviceIds: ReadonlySet<string>): boolean {
  if (deviceIds.size === 0) return false;
  for (const member of space.members ?? []) {
    if (member?.deviceId && deviceIds.has(member.deviceId)) return true;
    for (const device of member?.memberDevices?.devices ?? []) {
      if (device?.deviceId && deviceIds.has(device.deviceId)) return true;
    }
  }
  return false;
}

/**
 * Kind-Seite: die Geräte der eigenen Verwalter — die verankerten Kennungen und
 * die BELEGTEN weiteren Geräte. Eine unbelegte Geräte-Liste zählt nicht: mit ihr
 * könnte jemand ein fremdes Haus zum „geteilten" machen und es damit unter die
 * Liste bringen.
 */
export function guardianDeviceIds(): Set<string> {
  const out = new Set<string>();
  for (const guardianId of getVerwalter()) {
    if (!guardianId) continue;
    out.add(guardianId);
    for (const device of getAttestedContactDevices(guardianId)) {
      if (device?.deviceId) out.add(device.deviceId);
    }
  }
  return out;
}

/**
 * Die Liste, wie sie beim Kind WIRKT: was der Verwalter freigegeben hat, plus
 * jedes Haus, in dem kein Verwalter ist. `null` bleibt `null` (kein Filter).
 */
export function scopeGuardianSpaceFilter( // test seam (2943l)
  list: readonly string[] | null,
  spaces: readonly ScopeSpace[],
  guardianIds: ReadonlySet<string>,
): string[] | null {
  if (list === null) return null;
  const out = new Set(list);
  for (const space of spaces) {
    if (space?.id && !spaceHasAnyDevice(space, guardianIds)) out.add(space.id);
  }
  return [...out];
}

/**
 * Die Häuser, die beim Kind gerade WIRKLICH fehlen: ein Verwalter ist Mitglied,
 * und das Haus steht nicht in der Liste. Genau das nennt der Hinweis beim Kind
 * (**P14**) — ein Haus ohne Verwalter fehlt nie, eine Liste ohne Wirkung ist
 * keine Einschränkung.
 */
export function hiddenGuardianSpaces(
  list: readonly string[] | null,
  spaces: readonly ScopeSpace[],
  guardianIds: ReadonlySet<string>,
): { id: string; name: string }[] {
  if (list === null) return [];
  const allowed = new Set(list);
  return spaces
    .filter((space) => space?.id && !allowed.has(space.id) && spaceHasAnyDevice(space, guardianIds))
    .map((space) => ({ id: space.id, name: typeof space.name === "string" ? space.name : "" }));
}

/** Die Häuser dieses Geräts, roh gelesen. Unlesbar → keine. */
export function loadScopeSpaces(): ScopeSpace[] {
  try {
    const parsed = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((s) => s && typeof s.id === "string") : [];
  } catch {
    return [];
  }
}

/** Kind-Seite: {@link scopeGuardianSpaceFilter} gegen die Häuser und Verwalter dieses Geräts. */
export function loadScopedGuardianSpaceFilter(list: readonly string[] | null): string[] | null {
  if (list === null) return null;
  return scopeGuardianSpaceFilter(list, loadScopeSpaces(), guardianDeviceIds());
}

/** Verwalter-Seite: die eigenen Häuser, in denen eines der Geräte des Kindes Mitglied ist. */
export function spacesSharedWithChild<T extends ScopeSpace>(spaces: readonly T[], childDeviceIds: readonly string[]): T[] {
  const ids = new Set(childDeviceIds.filter(Boolean));
  return spaces.filter((space) => spaceHasAnyDevice(space, ids));
}
