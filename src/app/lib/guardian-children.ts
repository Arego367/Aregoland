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
import { isDeviceId } from '@/app/auth/crypto';
import { getSharedContactProfile } from '@/app/lib/shared-contact-profiles';
import i18n from '@/i18n/i18n';
import { writeLocal, placeLocal, readLocal, localKey } from "@/app/lib/local-store";
import { SELF_DETERMINATION_FSK } from "@/app/lib/child-lock";

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const LINKED_CHILDREN_KEY = localKey("aregoland_linked_children", {
  travels: "server",
  how: "Zwischenspeicher der Kind-Liste; der Server liefert sie jedem Gerät beim auth_ok selbst.",
});
const STORAGE_KEY = LINKED_CHILDREN_KEY;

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

/** Server-gelieferter Name, falls vorhanden (sonst leer). */
function resolveServerName(c: RawLinkedChild): string {
  const full = [c.firstName, c.lastName].filter(Boolean).join(' ').trim();
  return c.nickname?.trim() || full || c.displayName?.trim() || '';
}

/**
 * The name the child gave itself — what it shares through `profile_share`, or
 * what its contact entry holds from linking. The guardian's Menschen list shows
 * this name; without it the family screens fell back to the AL-ID whenever the
 * guardian had set no name of their own for the child (the server sends none).
 * Searched under every device of the child; never an AL-ID or a device ID.
 */
export function childOwnName(childId: string, hint?: ChildAliasHint): string {
  const contacts = loadContacts();
  for (const id of childDeviceAliases(childId, hint)) {
    const shared = getSharedContactProfile(id);
    const candidates = [
      shared?.displayName,
      shared?.nickname,
      contacts.find((c) => c.deviceId === id)?.displayName,
    ];
    for (const raw of candidates) {
      const name = raw?.trim() ?? '';
      if (name && !isDeviceId(name) && name !== hint?.alId?.trim()) return name;
    }
  }
  return '';
}

// ── Dauerhafter Kind-Profil-Speicher (Device-Sync-Quelle, 368i) ──────────────

/** Lädt die Verwalter-seitigen Kind-Profile als Map childId → Eintrag. */
export function loadChildProfiles(): Record<string, ChildProfileEntry> {
  try {
    // 2950f: through the door — a profile the shelf caught is the one meant.
    const raw = readLocal(CHILD_PROFILES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, ChildProfileEntry>;
  } catch {
    return {};
  }
}

/** `true` = held (store or shelf); `false` = nowhere, the old state stands (2950f). */
function saveChildProfilesMap(map: Record<string, ChildProfileEntry>): boolean {
  return placeLocal(CHILD_PROFILES_KEY, JSON.stringify(map)) !== "nowhere";
}

/** Anzeige-Name aus einem Kind-Profil-Eintrag (nickname › Vor+Nachname). */
function deriveProfileName(p: ChildProfileEntry): string {
  const full = [p.firstName, p.lastName].filter(Boolean).join(' ').trim();
  return (p.nickname?.trim() || full || '').trim();
}

/**
 * Dauerhaft gespeichertes Kind-Profil oder `undefined`.
 *
 * 1347a: Gesucht wird unter ALLEN Geräte-Kennungen dieses Kindes
 * ({@link childDeviceAliases}), nicht nur unter der gefragten — sonst stünde
 * die Kind-Karte ohne Namen und ohne Avatar da, sobald der Vertreter der
 * Geräte-Gruppe wechselt (altes Gerät weg, neues dazu). Bei mehreren Treffern
 * gewinnt der jüngste Stand (`updatedAt`), gleiche Regel wie beim
 * Geräte-Abgleich. `hint` reicht Gruppen-Kennung/AL-ID durch, wenn das Gerät
 * noch in keiner zwischengespeicherten Zeile steht.
 */
export function getChildProfile(childId: string, hint?: ChildAliasHint): ChildProfileEntry | undefined {
  const map = loadChildProfiles();
  const direct = map[childId];
  if (direct) return direct;
  let best: ChildProfileEntry | undefined;
  for (const alias of childDeviceAliases(childId, hint)) {
    const entry = map[alias];
    if (!entry) continue;
    if (!best || (entry.updatedAt ?? '') > (best.updatedAt ?? '')) best = entry;
  }
  return best;
}

/**
 * Lokale Verwalter-Aktion: schreibt einen Kind-Profil-Eintrag (mergt über den
 * bestehenden), stempelt `updatedAt` und gibt den gespeicherten Eintrag zurück.
 * Wird IMMER angenommen (frische Nutzer-Aktion) — der LWW-Vergleich greift nur
 * auf der Empfangsseite ({@link mergeIncomingChildProfile}). Broadcast + Cache-
 * Anreicherung übernimmt `child-profile-sync.ts` (`persistChildProfile`), um den
 * Import-Zyklus zu vermeiden.
 */
export function writeChildProfileEntry(
  childId: string,
  patch: ChildProfileEntry,
): ChildProfileEntry | null {
  if (!childId) return null;
  const map = loadChildProfiles();
  const merged: ChildProfileEntry = {
    ...map[childId],
    ...patch,
    updatedAt: patch.updatedAt ?? new Date().toISOString(),
  };
  map[childId] = merged;
  // 2950f: not held → nothing is spread to the own devices as if it were.
  if (!saveChildProfilesMap(map)) return null;
  return merged;
}

/**
 * Empfangs-Merge eines geräte-synchron eingetroffenen Kind-Profils. LWW via
 * `updatedAt`: ein älterer/gleicher Stand wird ignoriert. Gibt `true` zurück,
 * wenn etwas geändert wurde.
 */
export function mergeIncomingChildProfile(childId: string, entry: ChildProfileEntry): boolean {
  if (!childId || !entry || typeof entry !== 'object') return false;
  const map = loadChildProfiles();
  const existing = map[childId];
  const incomingTs = entry.updatedAt ?? '';
  if (existing && (existing.updatedAt ?? '') >= incomingTs) return false;
  map[childId] = entry;
  return saveChildProfilesMap(map);
}

/** Lokales Entfernen eines Kind-Profils (z.B. bei FSK-18-Loslösung). */
export function removeChildProfileLocal(childId: string): boolean {
  const map = loadChildProfiles();
  if (!(childId in map)) return false;
  delete map[childId];
  return saveChildProfilesMap(map);
}

/**
 * Reichert den `linked_children`-Cache mit den dauerhaften Profilen an: für jedes
 * Kind, dessen Cache-Name auf die `childId` zurückgefallen ist (also der Server
 * keinen Namen lieferte — ab A3 der Normalfall), wird der geräte-synchron
 * abgeglichene Name eingesetzt. Feuert das Update-Event, wenn sich etwas ändert.
 */
export function reapplyChildProfilesToCache(): void {
  const list = loadLinkedChildren();
  let changed = false;
  for (const c of list) {
    // 1347a: über alle Geräte-Kennungen dieses Kindes suchen — ein frisch
    // gekoppeltes Zweitgerät hat noch kein eigenes Profil, der Name des Kindes
    // steht aber schon am Geschwister-Gerät.
    const p = getChildProfile(c.childId, { groupId: c.groupId, alId: c.alId });
    if (!p) continue;
    const name = deriveProfileName(p);
    // Existiert ein (geräte-synchron gepflegtes) Profil mit Namen, ist es die
    // dauerhafte Quelle: bei Abweichung den Cache-Namen aktualisieren. So greift
    // sowohl der Reinstall-/Erstbefüll-Fall (Cache-Name == childId) als auch eine
    // spätere Namens-Änderung (post-A3 liefert der Server keinen Namen mehr).
    // Pre-A3 sind Server- und Profil-Name deckungsgleich (FamilyTab POSTet beide)
    // → no-op. Felder werden nur ergänzt, nie geleert.
    if (name && c.displayName !== name) {
      c.displayName = name;
      c.firstName = p.firstName ?? c.firstName;
      c.lastName = p.lastName ?? c.lastName;
      c.nickname = p.nickname ?? c.nickname;
      changed = true;
    }
  }
  if (changed) {
    writeLocal(STORAGE_KEY, JSON.stringify(list));
    window.dispatchEvent(new Event('aregoland-linked-children-updated'));
  }
}

/**
 * The child's own name arrived after the list was cached (its contact entry
 * from the family `contact_reverse`, which lands a moment AFTER the guardian's
 * „Bestätigen" and after the list was fetched): fill it in where the cache still
 * carries only the AL-ID or nothing. A name the guardian set, or any other real
 * name, is never replaced. Fires the update event when something changed.
 */
export function reapplyChildOwnNamesToCache(): void {
  const list = loadLinkedChildren();
  let changed = false;
  for (const c of list) {
    const current = c.displayName?.trim() ?? '';
    if (current && current !== c.alId && current !== c.childId) continue;
    const own = childOwnName(c.childId, { groupId: c.groupId, alId: c.alId });
    if (own && own !== current) {
      c.displayName = own;
      changed = true;
    }
  }
  if (changed) {
    writeLocal(STORAGE_KEY, JSON.stringify(list));
    window.dispatchEvent(new Event('aregoland-linked-children-updated'));
  }
}

/**
 * Persistiert die `linked_children`-Liste aus dem `auth_ok`-Paket. Wird mit
 * leerem Array aufgerufen, wenn der Server keine Kinder mehr meldet (z.B.
 * nach FSK-18-Loslösung).
 *
 * 368i: Liefert der Server keinen Namen mehr (ab A3/368j), fällt die Anzeige auf
 * den dauerhaft geräte-synchron gepflegten Kind-Profil-Speicher zurück — die
 * Verknüpfung (welche Kinder) bleibt Server-autoritär, nur der NAME kommt dann
 * aus Device-Sync.
 */
export function saveLinkedChildrenFromServer(rawList: unknown): void {
  if (!Array.isArray(rawList)) {
    writeLocal(STORAGE_KEY, '[]');
    return;
  }
  // 448bd: bisher gecachte Kinder, um einen zuvor bekannten echten Namen / eine
  // bekannte AL-ID NICHT zurückzustufen, wenn der Server sie (A3-Privacy) nicht
  // mehr liefert und der lokale Profil-Cache gerade leer ist (z.B. nach
  // Konto-Reset oder auf einem Zweitgerät). Der Kind-Schlüssel gehört bewusst
  // NICHT mehr dazu — er kommt nur noch aus fingerabdruck-geprüften Quellen
  // (siehe getChildPublicKey).
  const previous = loadLinkedChildren();
  const cleaned: CachedLinkedChild[] = [];
  for (const raw of rawList as RawLinkedChild[]) {
    if (!raw || typeof raw.child_id !== 'string' || !raw.child_id) continue;
    const childId = raw.child_id;
    // 1347a: Der Zwischenspeicher ist geräte-, das Kind aber personen-gebunden.
    // Zeigt die Zeile auf ein GERÄT, das dieses Kind neu bekommen hat (Speicher
    // geleert und neu ans Konto gehängt, Gerät ersetzt), gibt es zu ihr weder
    // einen alten Stand noch ein Profil. Beides steht am Geschwister-Gerät —
    // also über die Kennungen desselben Kindes suchen statt nur über diese eine.
    // Ohne das erschien das Kind nach so einem Vorgang namenlos, obwohl der
    // Verwalter seinen Namen nie angefasst hatte.
    const hint: ChildAliasHint = { groupId: raw.group_id, alId: raw.al_id };
    const aliases = childDeviceAliases(childId, hint);
    const prev = previous.find((c) => c.childId === childId);
    const geschwister = aliases
      .filter((id) => id !== childId)
      .map((id) => previous.find((c) => c.childId === id))
      .filter((c): c is CachedLinkedChild => !!c);
    const serverName = resolveServerName(raw);
    const profile = getChildProfile(childId, hint);
    const profileName = profile ? deriveProfileName(profile) : '';
    // 1042a: „Echt" heißt: KEIN Rückfall-Wert. Bisher zählte nur die Geräte-ID
    // nicht als Name — die AL-ID schon, obwohl sie in der Zeile darunter selbst
    // nur der Rückfall ist. Hatte das Kind keinen Namen, wurde seine damalige
    // AL-ID einmal als `displayName` gecacht und schlug von da an jede neue:
    // löste das Kind einen AL-ID-Gutschein ein (2.1.17), hieß es beim Verwalter
    // für immer weiter wie vorher. Ein wirklich gesetzter Name gewinnt
    // unverändert (der Sinn von 448bd).
    const echterName = (c: CachedLinkedChild | undefined): string =>
      c?.displayName?.trim() && c.displayName !== c.childId && c.displayName !== c.alId
        ? c.displayName : '';
    const prevRealName = echterName(prev) || geschwister.map(echterName).find(Boolean) || '';
    const geschwisterAlId = geschwister.map((c) => c.alId).find(Boolean) ?? null;
    // 417: ohne Name fällt die Anzeige auf die öffentliche AL-ID. 448bd: ein
    // vorher gesetzter echter Name gewinnt vor dem AL-ID-Fallback.
    // 1101a: Die interne Geräte-ID (`childId`) stand hier als LETZTER Rückfall —
    // von hier reiste sie als „Name" in jede Anzeige (Kalender-Pille,
    // Verwalter-Meldungen, „Beim Kind einfügen"). Sie ist ersatzlos weg: kennt
    // niemand einen Namen und ist noch keine AL-ID da, bleibt das Feld leer und
    // die Anzeige setzt ihren eigenen Platzhalter (`getChildDisplayName`).
    // The child's own name (shared profile, contact entry) comes after the
    // guardian's and before an older cached one: it is the name the guardian's
    // Menschen list shows, and the fresher of the two.
    const ownName = childOwnName(childId, hint);
    const fallbackName = serverName || profileName || ownName || prevRealName || raw.al_id || prev?.alId || geschwisterAlId || '';
    cleaned.push({
      childId,
      displayName: fallbackName,
      firstName: raw.firstName ?? profile?.firstName ?? prev?.firstName,
      lastName: raw.lastName ?? profile?.lastName ?? prev?.lastName,
      nickname: raw.nickname ?? profile?.nickname ?? prev?.nickname,
      alId: raw.al_id ?? prev?.alId ?? geschwisterAlId ?? null,
      fsk_stufe: typeof raw.fsk_stufe === 'number' ? raw.fsk_stufe : prev?.fsk_stufe,
      groupId: raw.group_id ?? prev?.groupId ?? null,
    });
  }
  writeLocal(STORAGE_KEY, JSON.stringify(cleaned));
  // 1347h: NACH der Auflösung oben (die liest noch den vorigen Stand) und mit
  // der VOLLSTÄNDIGEN neuen Liste — das Gedächtnis hält die Brücke zu Geräten,
  // die gerade aus der Server-Liste gefallen sind, und räumt im selben Zug die
  // Kinder weg, die gar nicht mehr verknüpft sind.
  rememberChildAliases(cleaned);
  window.dispatchEvent(new Event('aregoland-linked-children-updated'));
}

/**
 * Aufgabe 417k: Entfernt ein einzelnes Kind aus dem lokalen Cache (Gegenstück
 * zum Sammel-Schreiber {@link saveLinkedChildrenFromServer}). Wird beim
 * `child_unlinked`-Push aufgerufen, damit die Verwalter-Liste sofort ohne das
 * gelöste Kind erscheint, bevor der nächste `/whoami`-Abgleich greift.
 */
export function removeLinkedChildFromCache(childId: string): void {
  if (!childId) return;
  const next = loadLinkedChildren().filter((c) => c.childId !== childId);
  writeLocal(STORAGE_KEY, JSON.stringify(next));
  // 1347h: gleiches Aufräumen wie beim Server-Stand — ein gelöstes Kind soll
  // seine Geräte-Zuordnung nicht überleben (R6), ein bloß entferntes Gerät
  // bleibt über die Kette seiner Geschwister erreichbar.
  rememberChildAliases(next);
  window.dispatchEvent(new Event('aregoland-linked-children-updated'));
}

/** Cached `linked_children`-Liste. Leer wenn nichts gecacht oder Kind-Konto. */
export function loadLinkedChildren(): CachedLinkedChild[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is CachedLinkedChild =>
        !!c && typeof c.childId === 'string' && typeof c.displayName === 'string',
    );
  } catch {
    return [];
  }
}

/**
 * Ein Kind als MENSCH — alle seine Geräte zu einem Eintrag zusammengefasst
 * (Aufgabe 941, Befund F).
 *
 * `loadLinkedChildren()` liefert eine Zeile pro GERÄT. Wer daraus direkt eine
 * Liste zeichnet, zeigt ein Kind mit zwei Geräten als ZWEI Kinder — beide mit
 * derselben AL-ID, weil die AL-ID der Person gehört und der zweiten Zeile meist
 * ein Name fehlt. Genau das war Aras' Befund („Emmas zweites Gerät … eigentlich
 * als drittes Kind … teilen sogar die gleiche AL-ID").
 *
 * Jede Liste von KINDERN nimmt darum diese Funktion. Wer Geräte meint, nimmt
 * weiter `loadLinkedChildren()`.
 */
export interface LinkedChildPerson extends CachedLinkedChild {
  /** Alle Geräte-IDs dieses Kindes, das Repräsentanten-Gerät zuerst. */
  deviceIds: string[];
}

/** Erster nicht-leerer, echter Wert aus den Zeilen einer Gruppe. */
function firstFilled(rows: CachedLinkedChild[], pick: (c: CachedLinkedChild) => string | null | undefined): string | undefined {
  for (const r of rows) {
    const v = pick(r)?.trim();
    if (v) return v;
  }
  return undefined;
}

/**
 * Die verknüpften Kinder als MENSCHEN — ein Eintrag je Kind, nicht je Gerät.
 *
 * Gruppiert über `groupId` (die `childId` des ältesten Geräts; fehlt sie, ist
 * das Gerät seine eigene Gruppe). Repräsentant ist das Gerät, dessen `childId`
 * die `groupId` ist — sonst das erste. Name, AL-ID und FSK werden über die ganze
 * Gruppe hinweg zusammengesucht: trägt nur EIN Gerät einen echten Namen, gilt er
 * für das Kind; bei der FSK-Stufe zählt die höchste (sie ist kontoweit).
 */
export function loadLinkedChildPersons(): LinkedChildPerson[] {
  const groups = new Map<string, CachedLinkedChild[]>();
  for (const c of loadLinkedChildren()) {
    if (!c.childId) continue;
    const key = c.groupId ?? c.childId;
    const arr = groups.get(key);
    if (arr) arr.push(c); else groups.set(key, [c]);
  }

  const out: LinkedChildPerson[] = [];
  for (const [groupId, rows] of groups) {
    const rep = rows.find((c) => c.childId === groupId) ?? rows[0];
    // Über die ganze Gruppe suchen, nicht nur am Repräsentanten: ein frisch
    // gekoppeltes Zweitgerät trägt oft nur die AL-ID, den Namen hat das ältere.
    // `hasRealName` sortiert dabei die reinen AL-ID-/Geräte-ID-Zeilen aus, sonst
    // gewönne je nach Speicher-Reihenfolge die AL-ID über den echten Namen.
    const alId = firstFilled(rows, (c) => c.alId) ?? null;
    const displayName = firstFilled(rows, (c) => (hasRealName(c) ? c.displayName : ""))
      ?? alId ?? rep.displayName;
    out.push({
      ...rep,
      displayName,
      firstName: firstFilled(rows, (c) => c.firstName),
      lastName: firstFilled(rows, (c) => c.lastName),
      nickname: firstFilled(rows, (c) => c.nickname),
      alId,
      fsk_stufe: Math.max(0, ...rows.map((c) => c.fsk_stufe ?? 0)),
      groupId,
      deviceIds: [rep.childId, ...rows.map((c) => c.childId).filter((id) => id !== rep.childId)],
    });
  }
  return out;
}

/** Trägt die Zeile einen echten Namen — also nicht bloß AL-ID oder Geräte-ID? */
function hasRealName(c: CachedLinkedChild): boolean {
  const n = c.displayName?.trim();
  if (!n) return false;
  return n !== c.childId && n !== (c.alId ?? "").trim();
}

/** True, wenn `childId` zur eigenen Verwalter-Liste gehört. */
export function isMyChild(childId: string): boolean {
  if (!childId) return false;
  return loadLinkedChildren().some((c) => c.childId === childId);
}

/**
 * 3023: Ist dieses Kind nach dem, was dieses Verwalter-Gerät weiß, ab 12 —
 * also eigenständig? Die Stufe ist kontoweit, darum zählt die höchste über alle
 * Geräte desselben Kindes (wie {@link loadLinkedChildPersons}). Fehlt sie
 * (Alt-Cache), gilt das Kind als unter 12 — derselbe Default wie bei
 * `fsk_stufe` oben.
 *
 * Der Riegel gegen Hinweise über ein Kind ab 12 sitzt am KIND-Gerät
 * (`guardianNotifyTier`); dies ist nur der Rückhalt für einen Hinweis, den eine
 * ältere Kind-App noch schickt.
 */
export function isLinkedChildSelfDetermined(childId: string): boolean {
  const rows = loadLinkedChildren();
  const row = rows.find((c) => c.childId === childId);
  if (!row) return false;
  const group = row.groupId ?? row.childId;
  return rows.some((c) => (c.groupId ?? c.childId) === group && (c.fsk_stufe ?? 0) >= SELF_DETERMINATION_FSK);
}

/**
 * Anzeige-Name für ein verknüpftes Kind. Fällt auf die AL-ID zurück, dann auf
 * den Platzhalter.
 *
 * 1101a: NICHT mehr auf `childId` — die interne Geräte-ID steht nirgends mehr
 * in der Oberfläche, und alle Aufrufer hier sind reine Anzeige (Toast-Texte,
 * Kalender-Pille). Ein Kind ohne Namen und ohne AL-ID (Konto war nie online)
 * heißt „Unbekannt", nicht „a3f9…".
 */
/**
 * 3329as — the name I gave my own child (its child profile, as the child list
 * holds it), when `deviceId` is one of my children's devices; null otherwise,
 * and null when only an identifier stands there (the list falls back to the
 * AL-ID). Aras put his children in as contacts of each other and they saw only
 * AL-IDs: „Beim Kind einfügen" sent the contact's SHARED profile name, and a
 * child's own profile name is usually not shared. Within the family the name
 * the guardian gave is the right one — it is the child's name in the family,
 * not a private nickname (732 keeps those local).
 */
export function ownChildGivenName(deviceId: string): string | null {
  if (!deviceId) return null;
  const c = loadLinkedChildren().find((x) => x.childId === deviceId || childDeviceAliases(x.childId).includes(deviceId));
  if (!c) return null;
  const n = (c.displayName ?? '').trim();
  if (!n || n === c.alId || n === c.childId || isDeviceId(n) || /^AL-/i.test(n)) return null;
  return n;
}

export function getChildDisplayName(childId: string): string {
  const c = loadLinkedChildren().find((x) => x.childId === childId);
  return c?.displayName || c?.alId || i18n.t('menschen.unknownLabel');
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
  if (contact?.publicKeyJwk) return contact.publicKeyJwk;
  return getLearnedIdentityKey(childId);
}
