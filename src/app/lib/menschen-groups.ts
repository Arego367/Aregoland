/** Pro-Gruppe Einstellungen für die Menschen-Liste (Aufgabe 1021t).
 *
 * Aktuell nur `hideCallButtons`: Anruf+Video-Knöpfe in Listen-Ansichten
 * (Menschen-Liste, ChatScreen-Header) werden für die Gruppe verborgen,
 * sodass Anrufen nur noch über den Detail-Bildschirm der Gruppe geht.
 */

import { writeLocal, type LocalKey, localKey } from "@/app/lib/local-store";
const GROUP_SETTINGS_KEY = localKey("aregoland_group_settings", {
  stays: "unserved",
  why: "Die Einstellung je Gruppe gehört dem Menschen, kein Topf trägt sie.",
});

export interface GroupSettings {
  hideCallButtons: boolean;
}

export const DEFAULT_GROUP_SETTINGS: GroupSettings = {
  hideCallButtons: false,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: LocalKey, value: unknown): void {
  writeLocal(key, JSON.stringify(value));
}

function loadAll(): Record<string, GroupSettings> {
  return readJson<Record<string, GroupSettings>>(GROUP_SETTINGS_KEY, {});
}

export function getGroupSettings(groupId: string): GroupSettings {
  const all = loadAll();
  const stored = all[groupId];
  if (!stored) return { ...DEFAULT_GROUP_SETTINGS };
  return {
    hideCallButtons: !!stored.hideCallButtons,
  };
}

export function setGroupSettings(
  groupId: string,
  patch: Partial<GroupSettings>,
): GroupSettings {
  const all = loadAll();
  const current = all[groupId] ?? { ...DEFAULT_GROUP_SETTINGS };
  const next: GroupSettings = {
    hideCallButtons: patch.hideCallButtons ?? current.hideCallButtons ?? DEFAULT_GROUP_SETTINGS.hideCallButtons,
  };
  all[groupId] = next;
  writeJson(GROUP_SETTINGS_KEY, all);
  return next;
}

/** Liefert die Gruppen-IDs, deren Anruf+Video-Knöpfe in Listen verborgen werden sollen. */
export function loadHiddenCallingGroupIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  const result = new Set<string>();
  const all = loadAll();
  for (const [groupId, settings] of Object.entries(all)) {
    if (settings.hideCallButtons) result.add(groupId);
  }
  return result;
}

/** Die Einstellungen einer Gruppe wegwerfen (Aufräumen beim Austritt, 11.26). */
export function removeGroupSettings(groupId: string): void {
  const all = loadAll();
  if (!(groupId in all)) return;
  delete all[groupId];
  writeJson(GROUP_SETTINGS_KEY, all);
}

/**
 * Die Einstellungen einer Gruppe auf eine NEUE Kennung umschreiben (Umzug,
 * 1414). Gegenstück zu {@link removeGroupSettings}. Liefert true, wenn etwas
 * umgezogen ist.
 */
export function moveGroupSettings(from: string, to: string): boolean {
  if (!from || !to || from === to) return false;
  const all = loadAll();
  if (!(from in all)) return false;
  all[to] = all[from];
  delete all[from];
  writeJson(GROUP_SETTINGS_KEY, all);
  return true;
}
