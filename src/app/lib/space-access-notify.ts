// Aufgabe 187l — Empfänger-seitige Erkennung von Rollen-/Sichtbarkeits-Änderungen.
//
// Wenn ein Voll-Sync (space_sync) ankommt, vergleicht der Empfänger seinen alten
// mit dem neuen Stand und leitet daraus die Hinweise ab, die der BETROFFENEN
// Person (= dem Empfänger selbst) angezeigt werden: welche Rolle sie dazu-/
// verloren hat und welcher Raum dadurch für sie sichtbar/unsichtbar wurde.
//
// Reine Funktion ohne Seiteneffekte, damit sie unabhängig vom Inbox-Listener
// getestet werden kann (siehe tests/space-access-notify.smoke.mjs).

//
// 2945: Die Texte kommen aus der Sprachdatei (`spaces.accessNotice.*`), nicht
// mehr fest auf Deutsch aus diesem Modul. Der Übersetzer ist ein Parameter
// (Vorgabe: die App-Sprache), damit die Funktion rein und testbar bleibt.

import { canAccessRoom, type RoomWithPrivacy, type MemberWithRoles } from "./room-membership";
import { houseRoles, houseText } from "@/app/lib/core/house-core";
import i18n from "@/i18n/i18n";

/** Der Übersetzer, den diese Hinweise brauchen: Schlüssel + Werte → Text. */
export type AccessNoticeT = (key: string, values?: Record<string, unknown>) => string;

const appT: AccessNoticeT = (key, values) => i18n.t(key, values ?? {}) as string;

const BUILTIN_ROLES = new Set(["founder", "admin", "guest"]);

/** Anzeige-Label einer Rolle: Built-in übersetzt, Custom = ihr Name. */
export function roleLabel(roleId: string, t: AccessNoticeT = appT): string {
  return BUILTIN_ROLES.has(roleId) ? t(`spaces.role_${roleId}`) : roleId;
}

/**
 * Die Kopfzeile für Toast/Benachrichtigung: ein Hinweis allein, oder der erste
 * mit „(+n weitere)". Gehört hierher, damit auch dieser Zusatz übersetzt ist.
 */
export function accessNoticeHeadline(notices: readonly string[], t: AccessNoticeT = appT): string {
  if (notices.length <= 1) return notices[0] ?? "";
  return t("spaces.accessNotice.more", { first: notices[0], n: notices.length - 1 });
}

/** 4012h: one notice as the core chooses it (`core/src/cards/house/rollback_notices.rs`). */
type Notice = { key: string; values?: Record<string, unknown> };

interface RoomSnapshot extends RoomWithPrivacy {
  name?: string;
}

interface SpaceSnapshot {
  members?: MemberWithRoles[];
  rooms?: RoomSnapshot[];
  subrooms?: RoomSnapshot[];
}

/**
 * Hinweise für den Empfänger `myId` aus dem Vorher/Nachher-Vergleich eines Hauses.
 *
 * Leeres Ergebnis, wenn kein alter Stand existiert (`oldSpace` undefined) — der
 * Erst-Sync eines Hauses soll nicht jede Bestands-Rolle/jeden Raum als „neu"
 * melden. Räume werden nur gemeldet, wenn sie in beiden Ständen existieren
 * (echter Wechsel verborgen↔sichtbar); ein brandneuer Raum ist Raum-Erstellung,
 * keine Sichtbarkeits-Änderung.
 */
export function computeAccessChangeNotices(
  oldSpace: SpaceSnapshot | undefined,
  newSpace: SpaceSnapshot,
  myId: string,
  t: AccessNoticeT = appT,
  // 4012h: the room module's question, handed in so the vector writer can record it.
  canAccess: typeof canAccessRoom = canAccessRoom,
): string[] {
  return houseRoles<Notice[]>("computeAccessChangeNotices", {
    oldSpace: houseText(oldSpace), newSpace: houseText(newSpace), myId: houseText(myId),
  }, {
    canAccessRoom: (rooms: RoomSnapshot[], room: RoomSnapshot, id: string, members?: MemberWithRoles[]) => canAccess(rooms, room, id, members),
  }).map((n) => {
    // A value the translator owns comes as `{t: key}` (a built-in role's label, the room fallback).
    const values: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(n.values ?? {})) values[k] = v && typeof v === "object" && "t" in v ? t((v as { t: string }).t) : v;
    return t(n.key, values);
  });
}
