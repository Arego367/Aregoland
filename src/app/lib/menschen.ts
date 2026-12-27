/** Menschen-Aktivitätsmodell — vereinte Liste aus Chats, Anruf-Log und Kontakten (siehe Aufgabe 1021a). */

import { loadIdentity } from "@/app/auth/identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import { looksLikeInternalControlText } from "@/app/lib/internal-control-types";
import { loadCallLog, getCallsSeenAt, type CallLogEntry } from "@/app/lib/calls";
import type { SpaceTextColor } from "@/app/lib/space-text-color";
import { filterEntriesForChildLock } from "@/app/lib/child-lock";
import { loadFloatingRoomEntries } from "@/app/lib/menschen-rooms";
import { loadSharedContactProfiles, loadDeletedAccountContacts } from "@/app/lib/shared-contact-profiles";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { resolveContactRequestName, resolveSenderDisplayName, resolvePeerLabel } from "@/app/lib/app-helpers";
import { loadPendingShares } from "@/app/lib/share-consent";
import { gatherPersonInputs, type PersonGathered } from "@/app/lib/person-identity";
import { peopleAsk } from "@/app/lib/core/people-core";
import i18n from "@/i18n/i18n";
import { sortByMode } from "@/app/lib/menschen-tabs";

// 2943: no "group" — groups have not been rows of this list for a long time
// (no builder ever made one); the kind only kept dead branches alive.
export type MenschenKind = "person" | "room";

export interface MenschenLastActivity {
  type: "message" | "call";
  timestamp: number;
  preview?: string;
  callKind?: "audio" | "video";
  callDuration?: number | null;
  missed?: boolean;
}

export interface MenschenEntry {
  id: string;
  kind: MenschenKind;
  avatar: string;
  name: string;
  lastActivity?: MenschenLastActivity;
  unreadCount: number;
  missedCallCount: number;
  /** Kategorien aus aregoland_contact_categories (nur bei kind === 'person'). */
  categories?: string[];
  /** Timestamp des letzten Anrufs (egal welche Richtung). 0 wenn nie angerufen. */
  lastCallAt: number;
  /** roomId wenn kind === 'room' */
  roomId?: string;
  /** Bei kind="room": Channel-Id der letzten Aktivität (zur Navigation). */
  roomChannelId?: string;
  /** Bei kind="room": Avatar-Farb-Klassen (Tailwind gradient) für Fallback. */
  roomColor?: string;
  /**
   * Bei kind="room": vom Haus gewählte Schriftfarbe auf seiner Farb-Fläche
   * (0.1.42). Fehlt sie, bleibt der Avatar bei Weiß wie bisher.
   */
  roomTextColor?: SpaceTextColor;
  /** 3301 (U4): the own further identity this conversation is under (its row id ends `@<identity>`). */
  identityId?: string;
  /** 343a: Eintrag ist eine eingehende Kontakt-Anfrage (noch nicht beantwortet). */
  contactRequest?: boolean;
  /** 7091: the entry id of that request — a folded row may carry another device's id. */
  requestId?: string;
  /** 343b: Eintrag ist eine eingehende Kontakt-Empfehlung („Teilen", noch offen). */
  contactShare?: boolean;
  /** 7091: the recommended id that recommendation is stored under. */
  shareId?: string;
  /** 864: Absender hat ≥1 offene Freigabe an dich (Liste/Aufgabe/… — noch nicht angenommen). */
  pendingShare?: boolean;
  /**
   * 2758 (0.1.74): the row stands for a child's contact-scan Bitte to its
   * guardians — the person has no row otherwise. Built by the screen from
   * `guardian-bitten.ts` ({@link guardianBitteEntry}), never by this file's
   * list, so the child-lock filter does not take it away.
   */
  guardianBitte?: boolean;
  /**
   * 3641g: the person deleted their account („Gelöschtes Konto"). Such a row
   * offers „Entfernen" instead of „Blockieren" — nobody is left to block.
   */
  deletedAccount?: boolean;
}

/**
 * 2758 (0.1.74 → 0.1.73): the Menschen row of a child's contact-scan Bitte.
 * It sorts by the moment the child asked, like any activity.
 */
export function guardianBitteEntry(b: { deviceId: string; displayName: string; askedAt: number }): MenschenEntry {
  // 4458ac: the row is the core's (`listOrder`, `bitte`); the peer label is the platform's.
  return JSON.parse(peopleAsk<string>("listOrder", {
    q: "bitte", deviceId: b.deviceId, name: resolvePeerLabel(b.deviceId, b.displayName), askedAt: b.askedAt ?? null,
  })) as MenschenEntry;
}

/**
 * The name of a row the core could not name itself (445). 4938n (P87): a group
 * member who is no contact and shares an appointment stood here as
 * „Unbekannt" while the share sheet named them — the sheet goes through
 * `resolvePeerLabel`, which knows the shared group's member list (2837e). The
 * row now takes that list's name too, only where it would otherwise read
 * „Unbekannt"; every other name stays as before.
 */
function menschenRowName(id: string): string {
  // 4458ac: which name the row takes is the core's (`listOrder`, `rowName`).
  return peopleAsk<string>("listOrder", { q: "rowName", named: resolveSenderDisplayName(id), unknown: i18n.t("menschen.unknownLabel"), peer: resolvePeerLabel(id) });
}

/**
 * 6328: a recommendation row's preview names the recommender with the label
 * the recommendation's dialog uses (`resolvePeerLabel`), never the raw profile
 * name — a recommender without one read „Von  empfohlen".
 */
export function contactSharePreview(from: { deviceId: string; displayName?: string }): string {
  return i18n.t("menschen.contactSharePreview", { name: resolvePeerLabel(from.deviceId, from.displayName) });
}

/** Baut die unsortierte Liste aller bekannten Menschen-Einträge. */
export function buildMenschenEntries(): MenschenEntry[] {
  const entries = buildMenschenFrom(gatherMenschen(), {
    name: menschenRowName,
    requestName: resolveContactRequestName,
    sharePreview: contactSharePreview,
    hidden: (id) => isHiddenConversation({ id }),
  });
  // 539a: Eine vor dem Empfangs-Fix als roher Chat-Text durchgeschlagene interne
  // Steuer-Nachricht (z.B. `{"_t":"device_roster",…}`) nie als Vorschau zeigen.
  // Nur die Vorschau wird geleert — ein echter Kontakt bleibt in der Liste.
  // (Nach dem Falten: das Falten übernimmt `lastActivity` nur nach seiner Zeit.)
  // 4458ac: which previews are emptied is the core's (`listOrder`, `guard`); the control-packet test is the receive path's.
  const clear = peopleAsk<number[]>("listOrder", {
    q: "guard",
    types: entries.map((e) => e.lastActivity?.type ?? null),
    control: entries.map((e) => looksLikeInternalControlText(e.lastActivity?.preview)),
  });
  for (const i of clear) entries[i].lastActivity = { ...entries[i].lastActivity!, preview: undefined };
  return entries;
}

/** What the list is built from besides the card's own stores — the other cards' answers. */
export interface MenschenGathered {
  calls: CallLogEntry[];
  /** `getCallsSeenAt` per contact (the calls' own store). */
  seen: Record<string, number>;
  shared: ReturnType<typeof loadSharedContactProfiles>;
  deleted: string[];
  children: ReturnType<typeof loadLinkedChildren>;
  pending: ReturnType<typeof loadPendingShares>;
  /** My account's devices and this device. */
  own: string[];
  /** The houses floating in the list (card 6's store). */
  rooms: MenschenEntry[];
  texts: { deletedAccount: string; contactRequestPreview: string; pendingSharePreview: string };
  persons: PersonGathered;
}

/** What only the web can answer while the list is built: names, a preview, hidden identities. */
export interface MenschenAsk {
  name(id: string): string;
  requestName(req: { deviceId: string; displayName?: string; alId?: string }): string;
  sharePreview(from: { deviceId: string; displayName?: string }): string;
  hidden(id: string): boolean;
}

export function gatherMenschen(): MenschenGathered {
  const calls = loadCallLog();
  const seen: Record<string, number> = {};
  for (const c of calls) seen[c.contactId] = getCallsSeenAt(c.contactId);
  const own = getAccountRoster().map((d) => d.deviceId);
  const meId = loadIdentity()?.deviceId;
  if (meId) own.push(meId);
  return {
    calls,
    seen,
    shared: loadSharedContactProfiles(),
    deleted: loadDeletedAccountContacts(),
    children: loadLinkedChildren(),
    pending: loadPendingShares(),
    own,
    rooms: loadFloatingRoomEntries(),
    texts: {
      deletedAccount: i18n.t("menschen.deletedAccount"),
      contactRequestPreview: i18n.t("menschen.contactRequestPreview"),
      pendingSharePreview: i18n.t("menschen.pendingSharePreview"),
    },
    persons: gatherPersonInputs(),
  };
}

/**
 * The list's rules over the gathered inputs — since 3882x in the core (card 4,
 * `core/src/cards/people/menschen_list.rs`); this is its adapter.
 * The order of the sources, each overlay winning over the one
 * before (1021a, 1039e, 1201, 63a/711, 417u, 732, 74, 343a/b, 864, 1021h, 445,
 * 293, 539a, 3301 H5b), stands at the head of that file. The core asks back
 * what only this side knows while it builds: the names of the request rows
 * (363z) and of the safety net (445), a recommendation's preview text, which
 * rows are a hidden identity's.
 *
 * 538o: Führt alle Person-Einträge, deren Geräte-IDs laut {@link person-identity}
 * zur selben Person gehören, zu EINEM Eintrag zusammen. Gruppen, Räume und Einzel-
 * Personen (genau ein Gerät bekannt) bleiben unverändert — keine Regression für den
 * Ein-Geräte-Pfad. Der zusammengeführte Eintrag erbt die ID des Vertreter-Geräts
 * (Hauptgerät, sonst kleinste ID) — diese ID stammt aus einem echten vorhandenen
 * Eintrag der Gruppe, bleibt also navigierbar (öffnet einen vorhandenen Chat).
 *
 * 1650 — HIER STAND DER VOLLE INDEX, MIT DEM SATZ „reine Anzeige — eine falsche
 * Faltung ist ärgerlich, nicht gefährlich". Der Satz stimmte wörtlich und war
 * trotzdem falsch: eine fremde behauptete Kennung erreicht die Ausgabe wirklich
 * nicht (der Vertreter kommt immer aus einem echten Eintrag) — aber die Faltung
 * entscheidet, WELCHER von zwei echten Kontakten die Zeile ist, und an der
 * Zeilen-Kennung hängt die HANDLUNG: `handleMenschenOpenChat` nimmt `entry.id`,
 * `handleMenschenStartCall` läuft durch denselben Handler (`App.tsx`). Die
 * Ausgabe dieser Funktion IST das Handlungs-Ziel; darum fallen Anzeige und
 * Zustellung hier zusammen, anders als bei der Kreis-Karte (1500/1648g).
 *
 * GEMESSEN (Tester, 1650, Verfassung V1'): Mallory schreibt Beas stilles
 * Zweitgerät in seine EIGENE Liste. Danach wird aus zwei Zeilen eine — Beas Zeile
 * ist weg, ohne dass etwas sagt warum (**P14**) —, und die verbleibende trägt
 * Beas Ungelesen-Zähler und Beas Vorschau bei MALLORYS Kennung. Wer sie antippt,
 * um Beas Nachricht zu lesen, landet bei Mallory und schreibt dorthin. Steuerbar,
 * nicht Zufall: der Vertreter geht nach `isMain`, dann nach der kleineren
 * Kennung — ein Schlüssel-Fingerabdruck, den ein Angreifer würfeln kann, bis er
 * kleiner ist (2 von 2 Läufen). Mallorys eigener NAME blieb dabei stehen; der
 * Köder ist der Zähler und die Vorschau, nicht ein falscher Name.
 *
 * Gefaltet wird darum nur noch auf BELEGTER Zugehörigkeit. Kein Rückfall auf die
 * Behauptung, wenn der Beweis leer ausgeht (**S12**) — auch nicht im
 * Startfenster, bevor `verifyStoredAttestations()` gelaufen ist; dort ist die
 * ungefaltete Liste die richtige Antwort (**P16**), und der Nachzug hängt an
 * `aregoland-contacts-changed` (`App.tsx`).
 *
 * WAS DAS KOSTET (**P14**): ein EHRLICHES Zweitgerät ohne beglaubigte Liste
 * faltet nicht mehr — dieselbe Person erscheint dann als ZWEI Zeilen. Beide sind
 * echt, beide navigierbar, beide tragen ihre eigene Aktivität; es verschwindet
 * nichts und es wird nichts umgeleitet. Mit fällt der Konto-Schlüssel-Hebel (693)
 * weg, den nur der volle Index kennt: er glättete eine selbst-heilende
 * Rest-Kante (zwei Geräte derselben Person beide als direkter Kontakt, geteilte
 * Liste per LWW veraltet), die jetzt bis zum nächsten beglaubigten
 * Listen-Empfang sichtbar bleibt. Zwei ehrliche Zeilen sind der hinnehmbare
 * Preis; eine still verschwundene wäre es nicht. Der Familien-Fall bleibt
 * unberührt — er faltet über den server-autoritativen Verbund (726), und der
 * steht im Beweis-Modus.
 */
export function buildMenschenFrom(g: MenschenGathered, ask: MenschenAsk): MenschenEntry[] {
  const base = { q: "build", g: JSON.stringify(g), me: loadIdentity()?.deviceId ?? null };
  const answers = { names: [] as [string, string][], requests: [] as [string, string][], previews: [] as [string, string][], hidden: undefined as string[] | undefined };
  for (let round = 0; round < 6; round++) {
    const r = peopleAsk<string | { need: ListNeed }>("list", {
      ...base,
      names: JSON.stringify(answers.names),
      requests: JSON.stringify(answers.requests),
      previews: JSON.stringify(answers.previews),
      ...(answers.hidden ? { hidden: JSON.stringify(answers.hidden) } : {}),
    });
    if (typeof r === "string") return JSON.parse(r) as MenschenEntry[];
    for (const id of r.need.names) answers.names.push([id, ask.name(id)]);
    for (const q of r.need.requests) answers.requests.push([q, ask.requestName(JSON.parse(q) as { deviceId: string; displayName?: string; alId?: string })]);
    for (const q of r.need.previews) answers.previews.push([q, ask.sharePreview(JSON.parse(q) as { deviceId: string; displayName?: string })]);
    if (r.need.hidden.length) answers.hidden = r.need.hidden.filter((id) => ask.hidden(id));
  }
  throw new Error("menschen list: the core kept asking");
}

/** What the core still needs while it builds the list. */
interface ListNeed { names: string[]; requests: string[]; previews: string[]; hidden: string[] }

/**
 * Smart-Sortierung: verpasste Anrufe + ungelesene Nachrichten oben, dann Recency.
 * 2943 (K LOW 9): one rule, not two copies — this is the tab mode `activity`.
 */
export function sortMenschenEntries(entries: MenschenEntry[]): MenschenEntry[] {
  return sortByMode(entries, "activity");
}

/** Lädt alle Einträge und sortiert sie smart. Wendet FSK-Hardlock-Filter für Kinder-Konten an. */
export function loadMenschenEntries(): MenschenEntry[] {
  return sortMenschenEntries(filterEntriesForChildLock(buildMenschenEntries()));
}
