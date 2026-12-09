/**
 * Vom-Kontakt-geteilte Profildaten (Aufgabe 63a).
 *
 * GETRENNTER Speicher: Was ein Kontakt über den `profile_share`-P2P-Kanal an
 * uns teilt — sein aktueller Name/Bild/Status — landet hier, pro Kontakt-Arego-ID
 * und NICHT im lokalen Notiz-Speicher (`aregoland_profile` bzw. die manuell
 * gepflegten Contact-Notizfelder). So bleibt „was der Kontakt von sich teilt"
 * sauber getrennt von „was ich mir zu dem Kontakt notiere".
 *
 * LWW (Last-Write-Wins) über `updatedAt`: ein älteres Profil überschreibt nie
 * ein neueres (z.B. beim Catch-up nach Offline-Phasen).
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { normalizeAlId } from "@/app/auth/identity";
import {
  reduceBirthday,
  readBirthdayParts,
  readAgeUnits,
  sanitizeSharedBirthday,
  type SharedBirthday,
} from "@/app/lib/birthday";
import { writeLocal, localKey } from "@/app/lib/local-store";
import { isBlocked } from "@/app/auth/contacts";
import { loadContactCategories } from "@/app/lib/contact-categories";
import { todayLocal } from "@/app/lib/calendar-grid";
import {
  absencesForRecipient,
  readOwnAbsences,
  sanitizeSharedAbsences,
  type SharedAbsence,
} from "@/app/lib/contact-absence";
import { getAccountRoster } from "@/app/lib/account-devices";
import {
  isFieldVisibleTo,
  loadPrivacyVisibility,
  NEW_CONTACT_CATEGORIES,
  PROFILE_VIS_FIELDS,
  type ProfileVisField,
} from "@/app/lib/privacy-visibility";

export const SHARED_KEY = localKey("aregoland_shared_contact_profiles", {
  travels: "sender",
  how: "Kontakte teilen ihr Profil mit jedem meiner Geräte.",
});
export const MY_UPDATED_AT_KEY = localKey("aregoland_profile_updated_at", {
  stays: "transport",
  why: "Stempel fürs Teilen des eigenen Profils an Kontakte.",
});
const MY_DELETED_AT_KEY = localKey("aregoland_profile_deleted_at", {
  stays: "transport",
  why: "Stempel für das Versenden der eigenen Profil-Löschung an Kontakte.",
});
const PROFILE_KEY = 'aregoland_profile';
// 74: Aregoland-IDs von Kontakten, deren KONTO (nicht nur Profil) gelöscht wurde.
// Anders als die reine Profil-Löschung (69a) ist die Person dauerhaft weg — die
// Anzeige zeigt „Gelöschtes Konto" ohne Bild, der Chatverlauf bleibt lesbar.
const DELETED_ACCOUNTS_KEY = localKey("aregoland_deleted_account_contacts", {
  travels: "sender",
  how: "Die Meldung „Konto gelöscht“ kommt vom Kontakt auf jedes meiner Geräte.",
});
const AL_ID_KEY = 'aregoland_al_id';

/**
 * Bild inline im `profile_share` teilen, nur wenn es zusammen mit Name/Status
 * sicher in EINE DataChannel-Nachricht passt. Maßgeblich ist dieselbe
 * Obergrenze wie beim Foto-Versand (`sendFile`, 14 KB Base64 → ~19 KB
 * verschlüsselt): größere Nachrichten überschreiten auf der WebView-Strecke die
 * SCTP-`maxMessageSize` bzw. fluten den Sendepuffer und reißen den gemeinsamen
 * Kanal ab — was den Foto-Versand mitgerissen hat (Regression 75). Alles
 * darüber geht stückweise (`chunkAvatar`).
 */
export const AVATAR_SHARE_MAX = 14_000;

/**
 * Größe eines Avatar-Segments (Base64-Zeichen) bei der stückweisen Übertragung
 * über den `profile_share`-Kanal (Aufgabe 69b). Gleicher DataChannel-sicherer
 * Wert wie der Foto-Chunk in `sendFile` (14 KB) — pro Segment eine eigene,
 * gedrosselte `profile_share`-Nachricht.
 */
export const AVATAR_CHUNK_SIZE = 14_000;

/** Fired after a contact's shared profile was stored or removed (birthdays in Alltag read it live). */
export const SHARED_PROFILES_CHANGED_EVENT = "aregoland-shared-profiles-changed";

function notifySharedProfilesChanged(): void {
  try { window.dispatchEvent(new Event(SHARED_PROFILES_CHANGED_EVENT)); } catch { /* kein window */ }
}

export interface SharedProfileData {
  displayName?: string;
  firstName?: string;
  lastName?: string;
  nickname?: string;
  status?: string;
  /**
   * 1187f: Die öffentliche AL-ID des Absenders. Sie war bisher nur beim
   * HINZUFÜGEN bekannt (Koppel-Payload, Feld `al_id`) — kam sie dort nicht mit,
   * blieb sie für immer leer, und die Namens-Kaskade endete bei „Unbekannt",
   * obwohl jeder Mensch eine AL-ID hat (Aras: „Wie kann AL ID unbekannt sein?
   * Das dürfte nicht gehen."). Den Server fragen wir NICHT: „welche AL-ID hat
   * diese Geräte-ID?" verriete ihm, wer sich für wen interessiert (S2, Card
   * 1101a) — also reist sie P2P mit, so wie im Haus-Roster (6.88).
   *
   * Kein eigener Kanal, kein eigener Auslöser: das geteilte Profil geht bei
   * JEDEM (Wieder-)Verbinden raus (`flushProfileShare`), füllt sich also von
   * selbst nach. Der Absender sagt hier etwas über SICH — dieselbe Vertrauens-
   * stufe wie der Name daneben und wie der Koppel-Payload. Dass er dabei
   * wirklich der Kontakt ist, prüft der Empfang an der Leitung, nicht am Feld.
   */
  alId?: string;
  // Support #74: reduzierter Geburtstag (nur die freigegebenen Teile plus die
  // gewählten Alters-Einheiten — ohne Jahr kein Alter). Fehlt das Feld, teilt der Absender es nicht
  // (oder hat die Freigabe zurückgenommen) → Empfänger löscht es (Snapshot-
  // Ersetzung in `saveSharedContactProfile`, das ist der Withdraw-Flow).
  birthday?: SharedBirthday;
  avatarBase64?: string | null;
  /**
   * 2943 (Audit K MED 2): Feld-Gruppen der Profil-Sichtbarkeit, die der
   * Absender DIESEM Empfänger nicht (mehr) zeigt. Ein fehlendes Feld allein
   * räumt beim Empfänger nur den geteilten Schnappschuss — Kontakt-Name und
   * Chat-Bild blieben stehen. `withheld: ['personal']` sagt ausdrücklich
   * „zurückgezogen": der Empfänger leert Name und Bild auch dort.
   */
  withheld?: ProfileVisField[];
  /**
   * 1827: the sender's absences this recipient may see (building block
   * 0.1.110) — dates and text, never the audience. Missing = none for him;
   * the snapshot replacement clears what he had (`saveSharedContactProfile`).
   */
  absences?: SharedAbsence[];
  /**
   * 6053: the sender's first phone number (type phone or mobile, profile
   * order) and first e-mail address — group „contact" of Profil-Sichtbarkeit,
   * only to whom may see it. Missing = not shared (or withdrawn); the snapshot
   * replacement clears what the recipient had.
   */
  phone?: string;
  email?: string;
  /** 6053: the sender's first address as one line — group „address". */
  address?: string;
}

/** 6053: the plain text fields of a shared profile that the „Über …" card fills from. */
const SHARED_TEXT_FIELDS = ['phone', 'email', 'address'] as const;
/** Longest phone, e-mail or address line taken from a contact (a line, not a letter). */
const SHARED_TEXT_MAX = 200;

function sanitizeSharedText(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim().slice(0, SHARED_TEXT_MAX);
  return t || null;
}

export interface StoredSharedProfile extends SharedProfileData {
  updatedAt: string; // ISO — LWW gegen ältere Empfänge
}

type SharedProfileMap = Record<string, StoredSharedProfile>;

export function loadSharedContactProfiles(): SharedProfileMap {
  try { return JSON.parse(localStorage.getItem(SHARED_KEY) ?? '{}'); } catch { return {}; }
}

export function getSharedContactProfile(deviceId: string): StoredSharedProfile | null {
  return loadSharedContactProfiles()[deviceId] ?? null;
}

/**
 * Schreibt ein eingehendes geteiltes Profil per LWW. Gibt `true` zurück, wenn
 * tatsächlich gespeichert wurde (neuer als der vorhandene Stand). Die Kerndaten
 * werden zuerst OHNE Avatar geschrieben — ein zu großes Avatar-Base64 darf bei
 * Quota-Knappheit nicht Name/Status mitreißen (gleiche Härtung wie child_profile_sync).
 */
export function saveSharedContactProfile(
  deviceId: string,
  profile: SharedProfileData,
  updatedAt: string,
): boolean {
  if (!deviceId || !updatedAt) return false;
  const all = loadSharedContactProfiles();
  const existing = all[deviceId];
  if (existing && Date.parse(existing.updatedAt) >= Date.parse(updatedAt)) return false;

  const { avatarBase64, ...core } = profile;
  // Der Geburtstag kommt roh vom Gerät der Gegenseite. Vor dem Speichern prüfen:
  // ungeprüft liefe `{month: 99}` beim Formatieren still in einen falschen Monat
  // über und eine kaputte Einheiten-Liste bis in die Anzeige. Bleibt nichts
  // Brauchbares übrig, fällt das Feld weg — der Withdraw-Flow räumt es beim
  // nächsten Austausch ohnehin so ab.
  if (core.birthday !== undefined) {
    const clean = sanitizeSharedBirthday(core.birthday);
    if (clean) core.birthday = clean;
    else delete core.birthday;
  }
  // 1827: the absences come raw from the other device as well.
  if (core.absences !== undefined) {
    const clean = sanitizeSharedAbsences(core.absences);
    if (clean) core.absences = clean;
    else delete core.absences;
  }
  // 6053: phone, e-mail and address come raw from the other device too —
  // text only, trimmed, bounded; anything else is dropped.
  for (const k of SHARED_TEXT_FIELDS) {
    if (core[k] === undefined) continue;
    const clean = sanitizeSharedText(core[k]);
    if (clean) core[k] = clean;
    else delete core[k];
  }
  all[deviceId] = { ...core, updatedAt };
  // 1445: Der ehrliche Schreibweg meldet die Ablehnung selbst — der frühere
  // `try/catch` fing sie nur zufällig mit ab.
  if (!writeLocal(SHARED_KEY, JSON.stringify(all))) return false;

  if (avatarBase64 !== undefined) {
    all[deviceId] = { ...all[deviceId], avatarBase64 };
    writeLocal(SHARED_KEY, JSON.stringify(all));
  }
  notifySharedProfilesChanged();
  return true;
}

/**
 * Schreibt ein stückweise übertragenes Avatar-Bild (Aufgabe 69b) an den bereits
 * gespeicherten geteilten Profil-Eintrag. Das Bild gehört zum Profil-Stand
 * `updatedAt`; es wird nur angewendet, wenn es nicht älter ist als der
 * gespeicherte Stand (gleicher Stand = das zum Profil gehörende Bild). Gibt
 * `true` zurück, wenn das Bild geschrieben wurde.
 */
export function saveSharedContactAvatar(
  deviceId: string,
  avatarBase64: string,
  updatedAt: string,
): boolean {
  if (!deviceId || !updatedAt) return false;
  const all = loadSharedContactProfiles();
  const existing = all[deviceId];
  if (existing && Date.parse(existing.updatedAt) > Date.parse(updatedAt)) return false;
  all[deviceId] = {
    ...(existing ?? {}),
    avatarBase64,
    updatedAt: existing?.updatedAt ?? updatedAt,
  };
  return writeLocal(SHARED_KEY, JSON.stringify(all));
}

/**
 * 74: Liste der Kontakt-Aregoland-IDs, deren Konto vollständig gelöscht wurde
 * (über `profile_share` mit `reason: 'account_deleted'`). Quelle der Wahrheit
 * für die „Gelöschtes Konto"-Anzeige; ein gelöschtes Konto kommt nie zurück
 * (neue Identität = neue ID), daher gibt es keinen Aufhebe-Weg.
 */
export function loadDeletedAccountContacts(): string[] {
  try { return JSON.parse(localStorage.getItem(DELETED_ACCOUNTS_KEY) ?? '[]'); }
  catch { return []; }
}

export function isDeletedAccountContact(deviceId: string): boolean {
  if (!deviceId) return false;
  return loadDeletedAccountContacts().includes(deviceId);
}

/** Markiert einen Kontakt als „Konto gelöscht" (Aufgabe 74). Idempotent. */
export function markContactAccountDeleted(deviceId: string): void {
  if (!deviceId) return;
  const all = loadDeletedAccountContacts();
  if (all.includes(deviceId)) return;
  all.push(deviceId);
  writeLocal(DELETED_ACCOUNTS_KEY, JSON.stringify(all));
}

/**
 * Entfernt den geteilten Profil-Eintrag EINES Kontakts vollständig (Name, Bild,
 * Status). Aufgerufen, wenn ein Kontakt über den `profile_share`-Kanal das
 * Löschen seines Profils meldet (Aufgabe 69a). Gibt `true` zurück, wenn ein
 * Eintrag entfernt wurde.
 */
export function removeSharedContactProfile(deviceId: string): boolean {
  if (!deviceId) return false;
  const all = loadSharedContactProfiles();
  if (!(deviceId in all)) return false;
  delete all[deviceId];
  if (!writeLocal(SHARED_KEY, JSON.stringify(all))) return false;
  notifySharedProfilesChanged();
  return true;
}

/**
 * 2943 (Audit K MED 2): An wen das eigene Profil geht. `contact` = ein
 * bestehender Kontakt (seine Kategorien entscheiden, blockiert = nichts),
 * `new` = ein Mensch, der gerade erst Kontakt wird (QR, Teilen-Link,
 * Kurzcode) — er zählt wie ein Kontakt ohne Zuordnung
 * ({@link NEW_CONTACT_CATEGORIES}). Eigene Geräte laufen NICHT hierüber: sie
 * bekommen das ganze Profil über den Topf (`own-profile-sync.ts`).
 */
export type ProfileShareRecipient = { kind: 'contact'; deviceId: string } | { kind: 'new' };

/** Die Feld-Gruppen, die dieser Empfänger von mir sehen darf. */
export function profileFieldsVisibleTo(recipient: ProfileShareRecipient): Set<ProfileVisField> {
  if (recipient.kind === 'contact' && (!recipient.deviceId || isBlocked(recipient.deviceId))) return new Set();
  const stored = recipient.kind === 'contact' ? loadContactCategories()[recipient.deviceId] : undefined;
  const categories = Array.isArray(stored) ? stored : NEW_CONTACT_CATEGORIES;
  const vis = loadPrivacyVisibility();
  return new Set(PROFILE_VIS_FIELDS.filter((f) => isFieldVisibleTo(f, categories, vis)));
}

/**
 * The identity's name as a shared profile carries it: text that is no device
 * id, else "". 711 (Forgejo #59): `identity.displayName` fiel bei namenloser
 * Konto-Erstellung auf die rohe deviceId zurück — die darf NIE als geteilter
 * Name rausgehen (sonst sieht der Kontakt die Geräte-ID statt Spitzname/AL-ID).
 */
export function ownShareDisplayName(): string {
  // 3906a: the rule runs in the core's account card (part `identity`).
  return queryCard<string>(CoreCard.Account, { identity: { q: 'shareName' } });
}

/** This device's id, read raw like {@link buildMyProfileShare} reads the identity. */
export function ownRosterDeviceId(): string {
  return queryCard<string | null>(CoreCard.Account, { identity: { q: 'deviceIdRaw' } }) ?? '';
}

/**
 * 2943 (Aras 2943t #2): may MY name stand in a member list (group, house) that
 * reaches every listed member in the same packet? A list cannot be filtered
 * per recipient, so the strictest member decides: only if EVERY other member
 * may see „Persönliche Daten" (a blocked one never may). Otherwise my entry
 * carries no name and each member resolves me from what I shared with HIM
 * (the per-recipient `profile_share`), else id / initials.
 * My own devices are not recipients in this sense and do not count.
 */
export function memberListMayCarryMyName(memberIds: readonly string[]): boolean {
  const own = ownRosterDeviceIds();
  return memberIds.every(
    (id) => !id || own.has(id) || profileFieldsVisibleTo({ kind: 'contact', deviceId: id }).has('personal'),
  );
}

/** This device and the other devices of my account (the roster). */
export function ownRosterDeviceIds(): Set<string> {
  const own = new Set<string>([ownRosterDeviceId()]);
  try { for (const d of getAccountRoster()) if (d?.deviceId) own.add(d.deviceId); } catch { /* no roster */ }
  own.delete('');
  return own;
}

/**
 * Fingerabdruck „wer sieht welche Feld-Gruppe" über alle Kontakte — ändert er
 * sich (Sichtbarkeit, Kategorie, Block), geht das Profil neu raus
 * (`useProfileBroadcast`), damit Zurückgezogenes beim Empfänger verschwindet.
 */
export function profileAudienceSignature(contactIds: readonly string[]): string {
  // 1827: which absences each contact gets belongs to „who sees what" as well —
  // a list change that takes one away must reach him.
  const own = loadOwnAbsencesRaw();
  const today = todayLocal();
  return JSON.stringify(
    [...contactIds].sort().map((id) => [
      id,
      [...profileFieldsVisibleTo({ kind: 'contact', deviceId: id })].sort(),
      absencesFor({ kind: 'contact', deviceId: id }, own, today).map((a) => a.id).sort(),
    ]),
  );
}

function loadOwnAbsencesRaw(): ReturnType<typeof readOwnAbsences> {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '{}') as { absences?: unknown };
    return readOwnAbsences(p?.absences);
  } catch { return []; }
}

/**
 * 1827: the absences this recipient gets — none for a blocked one, the
 * audience decides for everyone else (building block 0.1.110). Independent of
 * „Persönliche Daten": who sees it is the absence's own question.
 */
function absencesFor(
  recipient: ProfileShareRecipient,
  own: ReturnType<typeof readOwnAbsences>,
  today: string,
): SharedAbsence[] {
  if (own.length === 0) return [];
  if (recipient.kind === 'contact' && (!recipient.deviceId || isBlocked(recipient.deviceId))) return [];
  const stored = recipient.kind === 'contact' ? loadContactCategories()[recipient.deviceId] : undefined;
  const categories = Array.isArray(stored) ? stored : NEW_CONTACT_CATEGORIES;
  return absencesForRecipient(own, recipient.kind === 'contact' ? recipient.deviceId : '', categories, today);
}

/**
 * Baut die eigenen, an Kontakte teilbaren Profildaten aus dem lokalen Profil +
 * Identität. Der Name kommt aus der Identität (`displayName`), sonst aus Vor-/
 * Nachname. Das Bild wird nur mitgegeben, wenn es klein genug für eine einzelne
 * verschlüsselte DataChannel-Nachricht ist (sonst nur Name/Status).
 *
 * 2943 (Audit K MED 2): JE EMPFÄNGER gefiltert. Name, Spitzname, Status, Bild,
 * AL-ID und Geburtstag gehören zur Gruppe „Persönliche Daten"; sieht der
 * Empfänger sie nicht (oder ist er blockiert), verlässt keines dieser Felder das
 * Gerät, und `withheld` + `avatarBase64: null` räumen den alten Stand bei ihm.
 * 6053: Telefon und E-Mail (Gruppe „contact") und die Adresse (Gruppe
 * „address") reisen je nach ihrer eigenen Gruppe mit ({@link ownReachFields});
 * Social Media trägt das geteilte Profil nicht.
 */
export function buildMyProfileShare(recipient: ProfileShareRecipient): SharedProfileData {
  // 1827: the absences ride along in both forms — whoever may see one gets it
  // whether or not he sees the name.
  const absences = absencesFor(recipient, loadOwnAbsencesRaw(), todayLocal());
  const visible = profileFieldsVisibleTo(recipient);
  let p: Record<string, unknown> = {};
  try { p = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '{}'); } catch { p = {}; }
  // 6053: phone, e-mail („contact") and address („address") each by their own
  // group, independent of „personal" — a group not visible sends nothing.
  const reach = ownReachFields(p, visible);
  if (!visible.has('personal')) {
    return { withheld: ['personal'], avatarBase64: null, ...reach, ...(absences.length ? { absences } : {}) };
  }

  let displayName = ownShareDisplayName();
  if (!displayName) {
    displayName = [p.firstName, p.lastName].filter((x): x is string => typeof x === 'string' && !!x).join(' ');
  }
  // 711: Ohne Vor-/Nachname den Spitznamen als geteilten Anzeige-Namen nehmen —
  // so trägt schon der displayName einen echten Namen (nickname reist zusätzlich
  // im eigenen Feld für die empfängerseitige Auflösung).
  if (!displayName && typeof p.nickname === 'string') displayName = p.nickname;

  const out: SharedProfileData = {};
  if (displayName) out.displayName = displayName;
  if (typeof p.firstName === 'string') out.firstName = p.firstName;
  if (typeof p.lastName === 'string') out.lastName = p.lastName;
  if (typeof p.nickname === 'string') out.nickname = p.nickname;
  if (typeof p.status === 'string') out.status = p.status;
  // Support #74: Geburtstag NUR mitgeben, wenn die Sichtbarkeit ihn freigibt
  // (public/contacts). Bei `none` (oder ohne Datum) bleibt das Feld weg — der
  // Empfänger löscht dann seinen Stand beim nächsten Austausch (Withdraw-Flow).
  // Abgewählte Teile reisen gar nicht erst mit (Daten-Sparsamkeit): ist das Jahr
  // aus, verlässt es das Gerät nicht — der Empfänger blendet es nicht etwa aus.
  // Dasselbe gilt, wenn alle drei Teile aus sind: `reduceBirthday` gibt `null`,
  // das Feld fehlt, der Withdraw-Flow räumt beim Empfänger auf.
  const visibility = typeof p.birthdayVisibility === 'string' ? p.birthdayVisibility : 'none';
  if (typeof p.birthday === 'string' && p.birthday && visibility !== 'none') {
    const reduced = reduceBirthday(p.birthday, readBirthdayParts(p), readAgeUnits(p));
    if (reduced) out.birthday = reduced;
  }
  if (typeof p.avatarBase64 === 'string' && p.avatarBase64.length <= AVATAR_SHARE_MAX) {
    out.avatarBase64 = p.avatarBase64;
  }
  // 1187f: die eigene AL-ID mitgeben — roh aus dem Speicher gelesen wie die
  // Identität darüber, geprüft mit der EINEN Formprüfung. Fehlt sie noch (Konto
  // ohne Server-Kontakt seit dem Deploy), bleibt das Feld weg; der nächste
  // Austausch bringt sie nach.
  const myAlId = normalizeAlId(localStorage.getItem(AL_ID_KEY));
  if (myAlId) out.alId = myAlId;
  if (absences.length) out.absences = absences;
  Object.assign(out, reach);
  return out;
}

/**
 * 6053 (Aras Q1472): what of my reach a contact's „Über …" card fills from —
 * the first phone (type phone or mobile) and the first e-mail of my contact
 * entries in profile order (group „contact"), the first address as one line
 * (group „address"). Fax, „other" and social links stay unsent.
 */
function ownReachFields(p: Record<string, unknown>, visible: Set<ProfileVisField>): Pick<SharedProfileData, 'phone' | 'email' | 'address'> {
  const out: Pick<SharedProfileData, 'phone' | 'email' | 'address'> = {};
  if (visible.has('contact') && Array.isArray(p.contactEntries)) {
    const entries = p.contactEntries.filter(
      (e): e is { type: string; value: string } =>
        !!e && typeof e === 'object' && typeof (e as { type?: unknown }).type === 'string'
        && typeof (e as { value?: unknown }).value === 'string' && !!(e as { value: string }).value.trim(),
    );
    const phone = entries.find((e) => e.type === 'phone' || e.type === 'mobile');
    const email = entries.find((e) => e.type === 'email');
    if (phone) out.phone = phone.value.trim();
    if (email) out.email = email.value.trim();
  }
  if (visible.has('address') && Array.isArray(p.addresses)) {
    for (const a of p.addresses) {
      const line = addressLine(a);
      if (line) { out.address = line; break; }
    }
  }
  return out;
}

/** One address as one line: „Straße 12, 12345 Stadt, Land" — empty parts left out. */
function addressLine(a: unknown): string {
  if (!a || typeof a !== 'object') return '';
  const r = a as Record<string, unknown>;
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).trim() : '');
  return [
    [s('street'), s('houseNumber')].filter(Boolean).join(' '),
    [s('zipCode'), s('city')].filter(Boolean).join(' '),
    s('country'),
  ].filter(Boolean).join(', ');
}

/**
 * Das eigene Avatar-Bild in voller Größe (ohne `AVATAR_SHARE_MAX`-Deckel) —
 * Grundlage für die stückweise Übertragung großer Bilder (Aufgabe 69b).
 * `null`, wenn kein Bild gesetzt ist.
 */
export function getMyAvatarBase64(recipient: ProfileShareRecipient): string | null {
  // 2943: das Bild gehört zu „Persönliche Daten" — auch stückweise nur an wen
  // es sehen darf.
  if (!profileFieldsVisibleTo(recipient).has('personal')) return null;
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '{}');
    return typeof p.avatarBase64 === 'string' ? p.avatarBase64 : null;
  } catch { return null; }
}

/** Ein Avatar-Segment der stückweisen Übertragung (Aufgabe 69b). */
export interface AvatarChunk {
  /** Transfer-Kennung, gleich für alle Segmente eines Bildes. */
  id: string;
  /** 0-basierter Index dieses Segments. */
  index: number;
  /** Gesamtzahl der Segmente. */
  total: number;
  /** Gesamtlänge (Base64-Zeichen) des zusammengesetzten Bildes — zur Prüfung. */
  totalBytes: number;
  /** Base64-Ausschnitt. */
  data: string;
}

/**
 * Zerlegt ein großes Avatar-Bild in `AVATAR_CHUNK_SIZE`-Segmente für die
 * stückweise Übertragung über den `profile_share`-Kanal (Aufgabe 69b). Die
 * Transfer-Kennung bindet die Segmente an den Profil-Stand `updatedAt`.
 */
export function chunkAvatar(
  senderDeviceId: string,
  updatedAt: string,
  avatar: string,
): AvatarChunk[] {
  const id = `${senderDeviceId}:${updatedAt}`;
  const total = Math.ceil(avatar.length / AVATAR_CHUNK_SIZE);
  const parts: AvatarChunk[] = [];
  for (let index = 0; index < total; index++) {
    parts.push({
      id,
      index,
      total,
      totalBytes: avatar.length,
      data: avatar.slice(index * AVATAR_CHUNK_SIZE, (index + 1) * AVATAR_CHUNK_SIZE),
    });
  }
  return parts;
}

/**
 * Zeitstempel der letzten eigenen Profil-Änderung — Grundlage für die LWW-
 * Auflösung beim Empfänger. Fehlt er (Bestandsnutzer), wird er einmalig auf
 * „jetzt" gesetzt, damit der erste Versand greift.
 */
export function getMyProfileUpdatedAt(): string {
  let ts = localStorage.getItem(MY_UPDATED_AT_KEY);
  if (!ts) { ts = new Date().toISOString(); writeLocal(MY_UPDATED_AT_KEY, ts); }
  return ts;
}

/** Setzt den eigenen Profil-Zeitstempel auf „jetzt" (bei jeder Profil-Änderung). */
export function bumpMyProfileUpdatedAt(): string {
  const ts = new Date().toISOString();
  writeLocal(MY_UPDATED_AT_KEY, ts);
  // Eine echte Profil-Änderung hebt einen früheren Lösch-Tombstone auf.
  localStorage.removeItem(MY_DELETED_AT_KEY);
  return ts;
}

/**
 * Markiert das eigene Profil als gelöscht (Aufgabe 69a). Setzt einen Tombstone
 * und bringt den Profil-Zeitstempel auf „jetzt", damit die Lösch-Meldung beim
 * Empfänger per LWW gegen ältere geteilte Profile gewinnt. Der eigentliche
 * Versand läuft über den `profile_share`-Kanal (useProfileBroadcast /
 * flushProfileShare). Der Aufrufer entfernt zusätzlich `aregoland_profile`.
 */
export function markMyProfileDeleted(): string {
  const ts = new Date().toISOString();
  writeLocal(MY_DELETED_AT_KEY, ts);
  writeLocal(MY_UPDATED_AT_KEY, ts);
  return ts;
}

/**
 * True, wenn das eigene Profil gelöscht wurde und (noch) nicht wieder angelegt
 * ist. Sobald wieder ein `aregoland_profile` existiert, gilt es als nicht
 * gelöscht — ein veralteter Tombstone wird ignoriert.
 */
export function isMyProfileDeleted(): boolean {
  if (localStorage.getItem(PROFILE_KEY)) return false;
  return localStorage.getItem(MY_DELETED_AT_KEY) != null;
}
