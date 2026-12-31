/** Floating-Logik für Räume in der Menschen-Liste (siehe Aufgabe 1021h) und Pro-Raum-Anruf-Verbergen (1021i).
 *
 * 3882x: the per-house settings run in the core (card 4,
 * `core/src/cards/people/menschen.rs`: the store, the 873i reading of an old
 * „all"). Here: the house rows and the hidden call buttons — they read card 6's
 * house store and its FSK rule, and the previews come from the language files.
 */

import type { MenschenEntry } from "@/app/lib/menschen";
import { countUnseenChannels } from "@/app/lib/space-chat-unread";
import { refusedHouses } from "@/app/lib/house-refused";
import {
  loadSpaceTextColor,
  mayWake,
  type SpaceWakeClass,
  type SpaceWakePref,
} from "@/app/lib/spaces-domain";
import { readLocal, localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import i18n from "@/i18n/i18n";
import { type SpaceFskLevel } from "@/app/auth/fsk";
import { ownFskLevel, storedSpaceFailsOwnFsk } from "@/app/lib/space-fsk-rule";
import { loadIdentity } from "@/app/auth/identity";

const ROOM_FLOATING_KEY = localKey("aregoland_room_floating", {
  stays: "unserved",
  why: "Die Einstellungen je Haus in Menschen gehören dem Menschen; nur der Benachrichtigungs-Modus wird gespiegelt.",
});
const SPACES_KEY = "aregoland_spaces";
const SPACE_CHATS_KEY = "aregoland_space_chats";

/**
 * 4.6 / 873i: Pro-Haus-Benachrichtigungs-Modus.
 * "all" = alles meldet/weckt (auch normaler Chat) und zählt als ungelesen;
 * "mentions" = nur Wichtiges meldet/weckt (@Erwähnung, News/Ankündigung,
 * Moderator-Ereignisse); normaler Chat bleibt still (nur Ungelesen-Punkt);
 * "muted" = nichts meldet/weckt und keine Ungelesen-Zahl.
 * Default ist "mentions" (Aras 873o) — kein Chat-Weck-Sturm bei großen Häusern.
 *
 * 880: Nur noch ein Alias auf {@link SpaceWakePref}. Der Modus reist seit 880 im
 * Roster mit (der ABSENDER eines Haus-Ereignisses muss ihn kennen, weil der
 * inhaltsfreie Weck-Ruf am gesperrten Handy nicht mehr gefiltert werden kann) —
 * damit ist er ein Wire-Typ und gehört ins Datenmodell, nicht in die Oberfläche.
 * Zwei getrennte Listen derselben Werte waren genau der Grund, warum „Alle" so
 * lange nichts tat: die Oberfläche kannte einen Modus, den niemand abfragte.
 */
export type RoomNotificationsMode = SpaceWakePref;

export interface RoomFloatingSettings {
  showInMenschen: boolean;
  notifications: RoomNotificationsMode;
  /** 1021i: Anruf+Video-Knöpfe in Mitglieder-Listen verbergen (nur Detail-Bildschirm). */
  hideCallButtons: boolean;
  /**
   * 873i: Stammt `notifications` aus einer bewussten Wahl unter der HEUTIGEN
   * Bedeutung (steuert Benachrichtigungen)? Früher regelte das Feld nur die
   * Hervorhebung in der Menschen-Liste — und der alte Speicher-Pfad schrieb bei
   * JEDER Änderung (auch nur „in Hauptliste zeigen") ein `notifications: "all"`
   * mit. Ohne diesen Merker wäre ein solches Alt-„all" nicht von einer echten
   * Wahl zu unterscheiden und würde plötzlich jeden Haus-Chat melden.
   */
  modeChosen?: boolean;
}

/*
 * Standard-Einstellungen eines Hauses in der Menschen-Liste — 873i (Aras
 * 873o): „Nur Erwähnungen", a normal house chat wakes NOT every member, the
 * important does. Since 3882x the core's (`DEFAULT_WAKE`, the value of card 6's
 * `DEFAULT_SPACE_WAKE_PREF`). Nothing here may read that constant while the
 * module loads: `spaces-domain` and this file hang in an import ring
 * (`spaces-domain` → `app-helpers` → `contacts` → `sync-engine` →
 * `diagnostics` → hierher), and a read at load time crashes with „Cannot
 * access before initialization".
 */
void ROOM_FLOATING_KEY;

/**
 * 873i: Welche Art Haus-Ereignis ist das? Entscheidet zusammen mit dem
 * pro-Haus-Modus, ob gemeldet/geweckt wird.
 *  - "chat"      = normale Chat-Nachricht im Haus (die Masse).
 *  - "important" = @Erwähnung, News/Ankündigung, Moderator-Ereignisse
 *                  (Beitritt, neues Mitglied, Meldung) — das Wichtige.
 *
 * 880: Alias auf {@link SpaceWakeClass} — dieselbe Einteilung entscheidet über
 * die In-App-Meldung HIER und über den Weck-Ruf beim Absender (`space-wake.ts`).
 */
export type SpaceEventClass = SpaceWakeClass;

/**
 * 873i: Darf dieses Haus-Ereignis melden/wecken? Reine Modus-Regel (der
 * globale `spaces`-Schalter und Ruhezeiten kommen zusätzlich über decideNotif).
 *
 * 880: Die Regel selbst steht in {@link mayWake} — dieselbe Funktion entscheidet
 * beim Absender, wen er wecken darf. Zwei Kopien derselben Regel würden früher
 * oder später auseinanderlaufen, und dann meldete die App etwas anderes, als sie
 * weckt. Hier kommt nur der LOKALE Modus dazu (was dieses Gerät für dieses Haus
 * eingestellt hat); der Absender nimmt stattdessen den veröffentlichten Wunsch
 * des Empfängers.
 */
export function spaceEventAllowed(spaceId: string, cls: SpaceEventClass): boolean {
  return mayWake(getRoomFloatingSettings(spaceId).notifications, cls);
}

interface MinimalChannel {
  id: string;
  unreadCount?: number;
  /** 873u: mit-gesyncter Kanal-Stand — Grundlage der Ungelesen-Marke. */
  lastMessageTime?: string;
}

interface MinimalMember {
  deviceId: string;
  memberDevices?: { devices?: { deviceId?: string }[] };
}

interface MinimalSpace {
  id: string;
  name: string;
  color?: string;
  fsk?: SpaceFskLevel;
  fskLevels?: SpaceFskLevel[];
  channels?: MinimalChannel[];
  // TODO: Kompat-Pfad entfernen wenn a4 durch — alte Datensätze haben noch `subrooms`.
  rooms?: { channels?: MinimalChannel[] }[];
  subrooms?: { channels?: MinimalChannel[] }[];
  members?: MinimalMember[];
  visibility?: "public" | "private";
}

/**
 * A house's list settings. 873i: an unknown or missing mode is the default
 * („mentions"), never „all"; an „all" WITHOUT the mark of a choice comes from
 * the old meaning (list highlight only, written along with every other change)
 * and reads as the default; „muted" is never raised. The core's.
 */
export function getRoomFloatingSettings(spaceId: string): RoomFloatingSettings {
  return JSON.parse(peopleAsk<string>("menschen", { q: "room", id: spaceId })) as RoomFloatingSettings;
}

/** Writing another member never turns an old „all" into a choice; only setting the mode is one (873i). */
export function setRoomFloatingSettings(
  spaceId: string,
  patch: Partial<RoomFloatingSettings>,
): RoomFloatingSettings {
  return JSON.parse(peopleAct<string>("menschen", { op: "setRoom", id: spaceId, patch: JSON.stringify(patch) })) as RoomFloatingSettings;
}

/**
 * 4458ab: the house rows and the hidden callers are the core's (card 4, part
 * `houseRows`, `core/src/cards/people/house_rows.rs`): which houses get a row
 * (the Spaces screen's age rule before any message is read, 2943ae; shown in
 * Menschen), the unread count (873u: nothing counted but a channel unseen → 1;
 * muted → 0), the newest message and its preview words. Here: the stored
 * texts, and per stored house what other cards answer — the age-level
 * verdict, the unseen count of its channels, its text colour — and the words.
 */
function storedHouses(raw: string | null): unknown[] {
  try {
    const v = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function houseChannels(space: MinimalSpace): MinimalChannel[] {
  return [...(space.channels ?? []), ...(space.rooms ?? space.subrooms ?? []).flatMap((sr) => sr.channels ?? [])];
}

/** Liefert MenschenEntries für alle Räume mit aktiviertem Floating. */
export function loadFloatingRoomEntries(): MenschenEntry[] {
  if (typeof window === "undefined") return [];
  const spaces = readLocal(SPACES_KEY);
  const houses = storedHouses(spaces);
  if (!houses.length) return [];
  const myId = loadIdentity()?.deviceId;
  const myLevel = ownFskLevel();
  const isHouse = (s: unknown): s is MinimalSpace => !!s && typeof (s as MinimalSpace).id === "string";
  const refused = refusedHouses(); // 5530ip: nothing new comes from there
  return JSON.parse(peopleAsk<string>("houseRows", {
    q: "rows",
    spaces,
    chats: readLocal(SPACE_CHATS_KEY),
    fails: houses.map((s) => (isHouse(s) ? storedSpaceFailsOwnFsk(s, myId, myLevel) : null)),
    unseen: houses.map((s) => (isHouse(s) && !refused.has(s.id) ? countUnseenChannels(houseChannels(s)) : null)),
    textColor: houses.map((s) => (isHouse(s) ? loadSpaceTextColor(s.id) ?? null : null)),
    // 2943: the words come from the language files, not hard-coded German.
    words: { image: i18n.t("chat.messageText.image"), voice: i18n.t("chat.messageText.voice"), file: i18n.t("chat.file.fallbackName") },
  })) as MenschenEntry[];
}

/**
 * 1021i: Liefert die AregolandIDs aller Personen, deren 1:1-Anruf-Knöpfe in Listen-
 * Ansichten (Menschen-Liste, Mitglieder-Anzeige) verborgen werden sollen — weil
 * sie Mitglieder eines Raums mit aktiviertem hideCallButtons-Setting sind.
 */
export function loadHiddenCallingMemberIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  return new Set(peopleAsk<string[]>("houseRows", { q: "hidden", spaces: readLocal(SPACES_KEY) }));
}
