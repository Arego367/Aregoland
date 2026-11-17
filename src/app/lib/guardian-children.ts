/**
 * Guardian-Children-Helper (1158f).
 *
 * Lokaler Cache der vom Server beim `auth_ok` mitgelieferten
 * `linked_children`-Liste. Quelle der Wahrheit bleibt der Server
 * (`/whoami`, `auth_ok`); dieser Cache erlaubt offline-Lookup für die
 * Eltern-Sicht über Kind-RoomTasks (DayView-Sub-Sektion, Räume-Tab,
 * Kalender-Bridge).
 *
 * Storage: `aregoland_linked_children` → {@link CachedLinkedChild}[]
 *
 * Schreibpfad: App.tsx beim `auth_ok` (mit `msg.linked_children`).
 * Lesepfad: read-only Helfer in Aggregator + UI-Komponenten.
 */

import { childDeviceAliases, rememberChildAliases, type ChildAliasHint } from '@/app/lib/child-device-aliases';
import { getLearnedIdentityKey } from '@/app/lib/learned-identity-keys';
import { loadContacts } from '@/app/auth/contacts';
import { loadSharedContactProfiles } from '@/app/lib/shared-contact-profiles';
import { loadIdentity } from '@/app/auth/identity';
import i18n from '@/i18n/i18n';
import { readLocal, localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const LINKED_CHILDREN_KEY = localKey("aregoland_linked_children", {
  travels: "server",
  how: "Zwischenspeicher der Kind-Liste; der Server liefert sie jedem Gerät beim auth_ok selbst.",
});
// The core names the keys itself (3882z); declared here for the door list.
void LINKED_CHILDREN_KEY;

/**
 * 368i: Schon vorhandener Verwalter-seitiger Kind-Profil-Speicher (2.5.7,
 * `FamilyTab` / `use-child-actions`). Map `childId → ChildProfileEntry`
 * (Name, Avatar, Adressen, … + `updatedAt`). Ab 368i wird dieser Speicher über
 * Device-Sync (`child-profile-sync.ts`) zwischen den eigenen Geräten des
 * Verwalters abgeglichen und ist damit die DAUERHAFTE Namensquelle — unabhängig
 * vom Server (der ab A3/368j keine Kind-Namen mehr im Klartext hält).
 * Konfliktauflösung: Last-Write-Wins via `updatedAt`. Überlebt Reinstall,
 * sobald ein anderes eigenes Gerät online ist.
 */
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const CHILD_PROFILES_KEY = localKey("aregoland_child_profiles", { travels: "pot", pot: "child_profile" });

/**
 * Verwalter-seitiges Kind-Profil. Loses Schema (zusätzlich zu den Namensfeldern
 * trägt es Avatar, Adressen, Soziale Links, Kontaktdaten — siehe 2.5.7), darum
 * der offene Index. `updatedAt` ist Pflicht-Anker für den LWW-Merge.
 */
export interface ChildProfileEntry {
  firstName?: string;
  lastName?: string;
  nickname?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

/** Im Cache abgelegtes Subset des Server-`linked_children`-Eintrags. */
export interface CachedLinkedChild {
  childId: string;
  /** Anzeige-Name; fällt auf nickname/firstName/lastName/al_id/childId zurück. */
  displayName: string;
  firstName?: string;
  lastName?: string;
  nickname?: string;
  /**
   * Öffentliche AL-ID des Kindes (Format „AL-…", Aufgabe 417). Anzeige-Fallback
   * vor der internen Geräte-ID (`childId`), wenn kein Name vorliegt.
   */
  alId?: string | null;
  /**
   * 437i: FSK-Stufe des Kindes (vom Server beim auth_ok mitgeliefert). Steuert
   * auf der Verwalter-Seite, ob „Beim Kind einfügen" angeboten wird: nur für
   * Kinder unter FSK 12 (gelockt). Ab FSK 12 bestimmt das Kind selbst — dort
   * teilt der Verwalter den Kontakt stattdessen ganz normal („Teilen"). Fehlt
   * der Wert (Alt-Cache), gilt das Kind als unter 12 (Default 0), bis der
   * nächste auth_ok ihn nachträgt.
   */
  fsk_stufe?: number;
  /**
   * 503c: Gruppen-Kennung des Kind-MENSCHEN — die `child_id` seines ältesten
   * Geräts. Mehrere Geräte desselben Kindes tragen dieselbe `groupId` und
   * erscheinen als EINE Karte. Gebraucht außerhalb der Kind-Detailseite, um zu
   * einem Kind alle seine Geräte zu finden (876p, Nachliefern nach Geräte-Ersatz).
   * Fehlt der Wert (Alt-Cache), gilt das Gerät als eigene Gruppe.
   */
  groupId?: string | null;
}

interface RawLinkedChild {
  child_id?: string;
  firstName?: string;
  lastName?: string;
  nickname?: string;
  displayName?: string;
  al_id?: string | null;
  fsk_stufe?: number;
  group_id?: string | null;
}

/** My device id, as the contacts the rules read need it. */
function me(): string | null {
  return loadIdentity()?.deviceId ?? null;
}

/** The shared profiles (card 4 4.21, not in the core yet) as the core reads them. */
function sharedText(): string {
  return JSON.stringify(loadSharedContactProfiles()) ?? "null";
}

/**
 * The name the child gave itself — what it shares through `profile_share`, or
 * what its contact entry holds from linking. The guardian's Menschen list shows
 * this name; without it the family screens fell back to the AL-ID whenever the
 * guardian had set no name of their own for the child (the server sends none).
 * Searched under every device of the child; never an AL-ID or a device ID.
 * 3882z: the core's (card 4, `core/src/cards/people/family.rs`).
 */
export function childOwnName(childId: string, hint?: ChildAliasHint): string {
  return peopleAsk<string>("family", {
    q: "ownName", id: childId, aliases: JSON.stringify(childDeviceAliases(childId, hint)), shared: sharedText(), me: me(),
    ...(typeof hint?.alId === "string" ? { alId: hint.alId } : {}),
  });
}

// ── Dauerhafter Kind-Profil-Speicher (Device-Sync-Quelle, 368i) ──────────────

/** Lädt die Verwalter-seitigen Kind-Profile als Map childId → Eintrag (2950f: through the door). */
export function loadChildProfiles(): Record<string, ChildProfileEntry> {
  return JSON.parse(peopleAsk<string>("family", { q: "profiles" })) as Record<string, ChildProfileEntry>;
}

/**
 * 2950f: `true` = held (store or shelf), `false` = nowhere — the core writes,
 * and a refused write counts as held when the shelf holds exactly that text
 * (`placeLocal`'s question, which only this side can answer).
 */
function held(r: { stored?: boolean; text?: string }): boolean {
  return !!r.stored || (r.text !== undefined && readLocal(CHILD_PROFILES_KEY) === r.text);
}

/**
 * Dauerhaft gespeichertes Kind-Profil oder `undefined`.
 *
 * 1347a: Gesucht wird unter ALLEN Geräte-Kennungen dieses Kindes
 * ({@link childDeviceAliases}), nicht nur unter der gefragten; bei mehreren
 * Treffern gewinnt der jüngste Stand (`updatedAt`). Die Regel ist die des Kerns.
 */
export function getChildProfile(childId: string, hint?: ChildAliasHint): ChildProfileEntry | undefined {
  const t = peopleAsk<string | null>("family", { q: "profile", id: childId, aliases: JSON.stringify(childDeviceAliases(childId, hint)) });
  return t === null ? undefined : (JSON.parse(t) as ChildProfileEntry);
}

/**
 * Lokale Verwalter-Aktion: schreibt einen Kind-Profil-Eintrag (mergt über den
 * bestehenden), stempelt `updatedAt` und gibt den gespeicherten Eintrag zurück
 * — `null`, wenn er nirgends liegt (2950f: nichts wird an die eigenen Geräte
 * verteilt, als läge es da). Broadcast + Cache-Anreicherung übernimmt
 * `child-profile-sync.ts` (`persistChildProfile`).
 */
export function writeChildProfileEntry(
  childId: string,
  patch: ChildProfileEntry,
): ChildProfileEntry | null {
  const r = peopleAct<{ merged: string | null; stored?: boolean; text?: string }>("family", {
    op: "writeProfile", id: childId ?? "", patch: JSON.stringify(patch), keys: Object.keys(patch), now: Date.now(),
  });
  if (r.merged === null || !held(r)) return null;
  return JSON.parse(r.merged) as ChildProfileEntry;
}

/** Empfangs-Merge (LWW via `updatedAt`, ein älterer/gleicher Stand wird ignoriert). `true` = geändert und gehalten. */
export function mergeIncomingChildProfile(childId: string, entry: ChildProfileEntry): boolean {
  const r = peopleAct<{ changed: boolean; stored?: boolean; text?: string }>("family", { op: "mergeProfile", id: childId ?? "", entry: JSON.stringify(entry) ?? "null" });
  return r.changed && held(r);
}

/** Lokales Entfernen eines Kind-Profils (z.B. bei FSK-18-Loslösung). */
export function removeChildProfileLocal(childId: string): boolean {
  const r = peopleAct<{ changed: boolean; stored?: boolean; text?: string }>("family", { op: "removeProfile", id: childId });
  return r.changed && held(r);
}

function childrenUpdated(): void {
  window.dispatchEvent(new Event('aregoland-linked-children-updated'));
}

/**
 * Reichert den `linked_children`-Cache mit den dauerhaften Profilen an (über
 * alle Geräte-Kennungen eines Kindes, 1347a) — ein Profil mit Namen ist die
 * dauerhafte Quelle; Felder werden nur ergänzt, nie geleert. Feuert das
 * Update-Event, wenn sich etwas ändert.
 */
export function reapplyChildProfilesToCache(): void {
  if (peopleAct<boolean>("family", { op: "reapplyProfiles", aliases: JSON.stringify(childAliasMap(loadLinkedChildren())) })) childrenUpdated();
}

/**
 * The child's own name arrived after the list was cached: fill it in where the
 * cache still carries only the AL-ID or nothing. A name the guardian set, or
 * any other real name, is never replaced. Fires the update event on a change.
 */
export function reapplyChildOwnNamesToCache(): void {
  const changed = peopleAct<boolean>("family", {
    op: "reapplyOwn", aliases: JSON.stringify(childAliasMap(loadLinkedChildren())), shared: sharedText(), me: me(),
  });
  if (changed) childrenUpdated();
}

/**
 * Persistiert die `linked_children`-Liste aus dem `auth_ok`-Paket. Die
 * Verknüpfung (welche Kinder) bleibt Server-autoritär; NAMEN, die der Server
 * nicht mehr liefert (A3), kommen aus Profil, eigenem Namen des Kindes, altem
 * echtem Namen, AL-ID — nie die Geräte-ID (368i/448bd/1042a/1101a/1347a; die
 * Regel ist die des Kerns). Danach das Gedächtnis der Kind-Geräte (1347h) mit
 * der VOLLSTÄNDIGEN neuen Liste.
 */
export function saveLinkedChildrenFromServer(rawList: unknown): void {
  const r = peopleAct<{ cleaned: string | null }>("family", {
    op: "saveServer", raw: JSON.stringify(rawList) ?? "null",
    aliases: JSON.stringify(childAliasMap(rawChildRows(rawList))), shared: sharedText(), me: me(),
  });
  if (r.cleaned === null) return;
  rememberChildAliases(JSON.parse(r.cleaned) as CachedLinkedChild[]);
  childrenUpdated();
}

/**
 * Aufgabe 417k: Entfernt ein einzelnes Kind aus dem lokalen Cache (beim
 * `child_unlinked`-Push), mit demselben Aufräumen des Gedächtnisses (1347h).
 */
export function removeLinkedChildFromCache(childId: string): void {
  if (!childId) return;
  const next = peopleAct<string>("family", { op: "removeChild", id: childId });
  rememberChildAliases(JSON.parse(next) as CachedLinkedChild[]);
  childrenUpdated();
}

/**
 * 3882z: what the core is handed for the children rules — card 11's alias
 * lists ({@link childDeviceAliases}, keyed by the child id; with the row's
 * hint or, `plain`, without one).
 */
export function childAliasMap(
  rows: ReadonlyArray<{ childId: string; groupId?: string | null; alId?: string | null }>,
  plain = false,
): Record<string, string[]> {
  // 4456bu: the map and the raw rows are the core's (card 2, part `childAliases`).
  return JSON.parse(queryCard<string>(CoreCard.Account, { childAliases: { q: "aliasMap", rows: [...rows], plain } })) as Record<string, string[]>;
}

/** The server rows as {@link childAliasMap} takes them (`child_id`, `group_id`, `al_id`). */
export function rawChildRows(rawList: unknown): Array<{ childId: string; groupId?: string | null; alId?: string | null }> {
  return JSON.parse(queryCard<string>(CoreCard.Account, { childAliases: { q: "rawRows", raw: rawList ?? null } })) as Array<{ childId: string; groupId?: string | null; alId?: string | null }>;
}

/** Cached `linked_children`-Liste (roh gelesen). Leer wenn nichts gecacht oder Kind-Konto. */
export function loadLinkedChildren(): CachedLinkedChild[] {
  return JSON.parse(peopleAsk<string>("family", { q: "children" })) as CachedLinkedChild[];
}

/**
 * Ein Kind als MENSCH — alle seine Geräte zu einem Eintrag zusammengefasst
 * (Aufgabe 941, Befund F). Jede Liste von KINDERN nimmt
 * {@link loadLinkedChildPersons}; wer Geräte meint, `loadLinkedChildren()`.
 */
export interface LinkedChildPerson extends CachedLinkedChild {
  /** Alle Geräte-IDs dieses Kindes, das Repräsentanten-Gerät zuerst. */
  deviceIds: string[];
}

/**
 * Die verknüpften Kinder als MENSCHEN — ein Eintrag je Kind (über `groupId`),
 * Name, AL-ID und FSK über die ganze Gruppe zusammengesucht (ein echter Name
 * vor der AL-ID, die höchste FSK — sie ist kontoweit). Die Regel ist die des Kerns.
 */
export function loadLinkedChildPersons(): LinkedChildPerson[] {
  return JSON.parse(peopleAsk<string>("family", { q: "persons" })) as LinkedChildPerson[];
}

/** True, wenn `childId` zur eigenen Verwalter-Liste gehört. */
export function isMyChild(childId: string): boolean {
  if (!childId) return false;
  return peopleAsk<boolean>("family", { q: "isMine", id: childId });
}

/**
 * 3023: Ist dieses Kind nach dem, was dieses Verwalter-Gerät weiß, ab 12 —
 * also eigenständig? Die höchste Stufe über alle Geräte desselben Kindes
 * zählt; fehlt sie, gilt das Kind als unter 12. Der Riegel sitzt am
 * KIND-Gerät (`guardianNotifyTier`); dies ist nur der Rückhalt.
 */
export function isLinkedChildSelfDetermined(childId: string): boolean {
  return peopleAsk<boolean>("family", { q: "selfDetermined", id: childId });
}

/**
 * 3329as — the name I gave my own child, when `deviceId` is one of my
 * children's devices; null otherwise, and null when only an identifier stands
 * there. Within the family the name the guardian gave is the right one.
 */
export function ownChildGivenName(deviceId: string): string | null {
  if (!deviceId) return null;
  return peopleAsk<string | null>("family", { q: "givenName", id: deviceId, aliases: JSON.stringify(childAliasMap(loadLinkedChildren(), true)) });
}

/**
 * Anzeige-Name für ein verknüpftes Kind. Fällt auf die AL-ID zurück, dann auf
 * den Platzhalter — nie auf die Geräte-ID (1101a).
 */
export function getChildDisplayName(childId: string): string {
  return peopleAsk<string | null>("family", { q: "displayName", id: childId }) || i18n.t('menschen.unknownLabel');
}

/**
 * Identitäts-Public-Key eines verknüpften Kindes — Quelle für die Ende-zu-Ende-
 * Verschlüsselung von Verwalter-Freigaben (Kontakt-/Raum-Name, Kind-Profil,
 * Einstellungen).
 *
 * 374: Der Server liefert KEINEN Kind-Schlüssel mehr mit (kein Anker, kein
 * Schlüssel-Vorrat). Der Verwalter lernt den self-zertifizierenden P-256-Schlüssel
 * des Kindes live, sobald beide gleichzeitig online sind: der Verwalter beobachtet
 * das Kind (Familien-Kontakt), der Schlüssel reist im Anwesenheits-Signal mit und
 * landet im learned-identity-keys-Speicher. Reihenfolge der Quellen:
 *   1) Kontakt-Eintrag des Kindes (beim Verknüpfen per contact_reverse mit echtem
 *      Schlüssel angelegt — der Normalfall direkt nach dem Verknüpfen),
 *   2) live gelernter Schlüssel aus dem Anwesenheits-Signal (374, Reinstall/Sync).
 * Beide Quellen sind beim Anlegen fingerabdruck-geprüft (`isKeySelfCertifying`:
 * Arego-ID == Fingerabdruck des Schlüssels, Muster 454r/454af) — von hier kommt
 * also nie ein Schlüssel zurück, den der Server bestimmt hat. Der frühere
 * `linked_children`-Cache-Zweig ist RAUS: dort landete der Schlüssel ungeprüft aus
 * der Server-Antwort und stand VOR den geprüften Quellen. Ein bösartiger Server
 * hätte darüber seinen eigenen Schlüssel unterschieben und die E2E-verschlüsselten
 * Verwalter-Freigaben (368c, Kontakt-/Raum-Name) mitlesen können. Der Server
 * liefert das Feld seit 374 ohnehin nicht mehr; ein Alt-Bestand im Cache wird beim
 * nächsten auth_ok verworfen.
 * `null`, wenn das Kind noch nie gemeinsam online war — dann wartet die Eltern→
 * Kind-Verschlüsselung, bis das Kind einmal erreichbar ist (konsistent mit der
 * P2P-Grundregel „irgendwann beide online").
 */
export function getChildPublicKey(childId: string): JsonWebKey | null {
  const contact = loadContacts().find((x) => x.deviceId === childId);
  return childKeyPick(contact?.publicKeyJwk ?? null, getLearnedIdentityKey(childId));
}

/** A child's key: the contact's when it holds one, else the learned one. */
export function childKeyPick(contactKey: JsonWebKey | null, learnedKey: JsonWebKey | null): JsonWebKey | null {
  const out = queryCard<string | null>(CoreCard.Account, {
    guardianNotes: { q: "childKey", ...(contactKey ? { contact: JSON.stringify(contactKey) } : {}), ...(learnedKey ? { learned: JSON.stringify(learnedKey) } : {}) },
  });
  return out === null ? null : (JSON.parse(out) as JsonWebKey);
}
