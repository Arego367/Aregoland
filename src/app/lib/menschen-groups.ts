/** Pro-Gruppe Einstellungen für die Menschen-Liste (Aufgabe 1021t).
 *
 * Aktuell nur `hideCallButtons`: Anruf+Video-Knöpfe in Listen-Ansichten
 * (Menschen-Liste, ChatScreen-Header) werden für die Gruppe verborgen,
 * sodass Anrufen nur noch über den Detail-Bildschirm der Gruppe geht.
 *
 * 3882x: the store runs in the core (card 4, `core/src/cards/people/menschen.rs`;
 * read past the shelf, as this file did).
 */

import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
const GROUP_SETTINGS_KEY = localKey("aregoland_group_settings", {
  stays: "unserved",
  why: "Die Einstellung je Gruppe gehört dem Menschen, kein Topf trägt sie.",
});

export interface GroupSettings {
  hideCallButtons: boolean;
}

// 4458af: the default (`hideCallButtons: false`) is the core's (`menschen.rs`); its unread copy went.

// Declared here for the door list (card 0.78); the core names the key itself.
void GROUP_SETTINGS_KEY;

export function getGroupSettings(groupId: string): GroupSettings {
  return JSON.parse(peopleAsk<string>("menschen", { q: "group", id: groupId })) as GroupSettings;
}

export function setGroupSettings(
  groupId: string,
  patch: Partial<GroupSettings>,
): GroupSettings {
  return JSON.parse(peopleAct<string>("menschen", { op: "setGroup", id: groupId, patch: JSON.stringify(patch) })) as GroupSettings;
}

/** Die Einstellungen einer Gruppe wegwerfen (Aufräumen beim Austritt, 11.26). */
export function removeGroupSettings(groupId: string): void {
  peopleAct("menschen", { op: "removeGroup", id: groupId });
}

/**
 * Die Einstellungen einer Gruppe auf eine NEUE Kennung umschreiben (Umzug,
 * 1414). Gegenstück zu {@link removeGroupSettings}. Liefert true, wenn etwas
 * umgezogen ist.
 */
export function moveGroupSettings(from: string, to: string): boolean {
  return peopleAct<boolean>("menschen", { op: "moveGroup", from, to });
}
