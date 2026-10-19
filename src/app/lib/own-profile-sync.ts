/**
 * Eigenes Profil — Device-Sync (Aufgabe 483).
 *
 * Verteilt das Profil des Konto-Inhabers (Name, Avatar, Status, Spitzname,
 * Adressen, Kontaktdaten, soziale Links — `aregoland_profile` plus `displayName`
 * aus `aregoland_identity`) Ende-zu-Ende zwischen den eigenen verknüpften Geräten
 * desselben EUDI-Hash über den `device-sync.ts`-Kanal. Vorher lag das Profil NUR
 * lokal: eine Namens-/Bild-Änderung auf dem PC landete nie auf dem Handy, obwohl
 * die Geräte verknüpft sind (Bug-Befund Aras).
 *
 * Konfliktauflösung: Last-Write-Wins über einen EIGENEN Zeitstempel
 * (`aregoland_own_profile_sync_at`), bewusst getrennt vom Kontakt-Teilen-
 * Zeitstempel (`aregoland_profile_updated_at`, shared-contact-profiles.ts): das
 * Anwenden eines empfangenen Profils feuert `aregoland-profile-updated`, was den
 * Kontakt-Zeitstempel anhebt — würde derselbe Schlüssel die Device-Sync-LWW
 * tragen, ginge der empfangene Stand-Zeitpunkt verloren. Der Zeitstempel ist
 * der echte ÄNDERUNGS-Zeitpunkt (wann zuletzt wirklich geändert), nie der
 * Abgleich-/Initialisierungs-Zeitpunkt; fehlt er auf einem unveränderten
 * Bestandsgerät, gilt Epoche, damit die echte Änderung gewinnt (siehe
 * {@link readSyncAt}).
 *
 * Schreibseite: {@link broadcastOwnProfile} — aufgerufen aus
 * ProfileScreen.handleSave NACH dem lokalen Speichern. Hebt den Zeitstempel auf
 * „jetzt" und broadcastet.
 *
 * Empfangsseite: der Verteiler merged per LWW, schreibt lokal und feuert
 * `aregoland-profile-updated` (UI-Refresh + Kontakt-Fan-out). KEIN Re-Broadcast
 * → keine Schleife.
 */

import { registerSyncedValue, syncValueChanged, defineValuePot } from "@/app/lib/sync-engine";
import {
  readBirthdayParts,
  readAgeUnits,
  legacyPrecisionFor,
  type BirthdayParts,
  type AgeUnit,
} from "@/app/lib/birthday";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { IDENTITY_STORAGE_KEY as IDENTITY_KEY } from "@/app/auth/identity";
import { markMyProfileDeleted, isMyProfileDeleted } from "@/app/lib/shared-contact-profiles";
import { isDeviceId } from "@/app/auth/crypto";
import { readOwnAbsences, type OwnAbsence } from "@/app/lib/contact-absence";

export const PROFILE_KEY = localKey("aregoland_profile", { travels: "pot", pot: "own_profile" });
/**
 * LWW-Stempel-Schlüssel = wann das Profil ZULETZT WIRKLICH GEÄNDERT wurde, NICHT
 * wann zuletzt abgeglichen/initialisiert wurde (Aufgabe 483, Ursache B — „wann
 * geändert, nicht wann aktualisiert"). Die Engine verwaltet ihn über `atKey`;
 * der bestehende Schlüssel bleibt, damit kein Stempel verloren geht.
 */
const SYNC_AT_KEY = localKey("aregoland_own_profile_sync_at", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_OWN_PROFILE = defineValuePot("own_profile");

/**
 * Eigenes Profil (Konto-Inhaber) auf der Wire — die Felder aus
 * `aregoland_profile` plus der `displayName` aus `aregoland_identity` (wirkt
 * auf QR-Code und Kontaktkarte). Vollständig inklusive Avatar — verknüpfte
 * Geräte sind „derselbe Mensch" und bekommen das ganze Profil.
 */
export interface OwnProfileSync {
  firstName: string;
  lastName: string;
  nickname: string;
  status: string;
  // Support #74: Geburtstag + Sichtbarkeit + beide Auswahlen reisen zwischen den
  // eigenen Geräten mit (derselbe Mensch bekommt das ganze Profil, ungefiltert).
  birthday: string;
  birthdayVisibility: string;
  birthdayParts: BirthdayParts;
  birthdayAgeUnits: AgeUnit[];
  // Die abgelöste feste Stufe reist weiter mit — NUR für Geräte, die die freie
  // Auswahl noch nicht kennen. Sie lesen ausschließlich dieses Feld; fehlte es,
  // fielen sie auf ihre Voreinstellung `full` zurück und teilten das Jahr, das
  // der Nutzer verborgen hat. Neue Geräte ignorieren es (`readBirthdayParts`
  // zieht `birthdayParts` vor). Fällt weg, sobald keine alte App mehr läuft.
  birthdayPrecision: string;
  socialLinks: { platform: string; username: string }[];
  addresses: { label: string; street: string; houseNumber: string; zipCode: string; city: string; country: string }[];
  contactEntries: { type: string; label: string; value: string }[];
  avatarBase64: string | null;
  displayName: string;
  /** 1827: my absences with their audiences — mine, so they travel whole to my own devices. */
  absences: OwnAbsence[];
}

/** Baut den vollständigen Profil-Payload aus dem lokalen Speicher. */
function loadOwnProfile(): OwnProfileSync | null {
  let p: Record<string, unknown> | null;
  try { p = JSON.parse(readLocal(PROFILE_KEY) ?? "null"); } catch { p = null; }
  if (!p || typeof p !== "object") return null;

  let displayName = "";
  try {
    const id = JSON.parse(readLocal(IDENTITY_KEY) ?? "{}");
    if (typeof id.displayName === "string") displayName = id.displayName;
  } catch { /* ignore */ }

  const parts = readBirthdayParts(p);
  return {
    firstName: typeof p.firstName === "string" ? p.firstName : "",
    lastName: typeof p.lastName === "string" ? p.lastName : "",
    nickname: typeof p.nickname === "string" ? p.nickname : "",
    status: typeof p.status === "string" ? p.status : "",
    birthday: typeof p.birthday === "string" ? p.birthday : "",
    birthdayVisibility: typeof p.birthdayVisibility === "string" ? p.birthdayVisibility : "none",
    // Übersetzt unterwegs auch eine alte `birthdayPrecision` mit — so kommt beim
    // anderen Gerät die neue Form an, egal welchen Stand dieses hier liegen hat.
    birthdayParts: parts,
    birthdayAgeUnits: readAgeUnits(p),
    // …und zurück in die alte Form, damit ein Gerät mit älterer App die
    // Einstellung nicht auf `full` zurückfallen lässt (siehe legacyPrecisionFor).
    birthdayPrecision: legacyPrecisionFor(parts),
    socialLinks: Array.isArray(p.socialLinks) ? (p.socialLinks as OwnProfileSync["socialLinks"]) : [],
    addresses: Array.isArray(p.addresses) ? (p.addresses as OwnProfileSync["addresses"]) : [],
    contactEntries: Array.isArray(p.contactEntries) ? (p.contactEntries as OwnProfileSync["contactEntries"]) : [],
    avatarBase64: typeof p.avatarBase64 === "string" ? p.avatarBase64 : null,
    displayName,
    absences: readOwnAbsences(p.absences),
  };
}

/**
 * Übernimmt ein empfangenes Profil lokal (LWW entscheidet die Engine über den
 * `atKey`-Stempel). Kerndaten zuerst OHNE Avatar — ein zu großes Avatar-Base64
 * darf bei Quota-Knappheit nicht Name/Status mitreißen (gleiche Härtung wie
 * saveSharedContactProfile).
 */
function applyProfile(value: unknown): void {
  // „Profildaten löschen" on another own device: the value pot carries the
  // emptied value as `null` with its stamp (the engine's own way of clearing
  // a value), and LWW has already decided that it is newer than ours.
  if (value === null) { clearOwnProfileLocally(); return; }
  const profile = value as OwnProfileSync | null;
  if (!profile || typeof profile !== "object") return;

  const { avatarBase64, displayName, ...core } = profile;
  // 2943: `writeLocal` wirft nicht, es meldet `false` — der alte `catch` griff
  // nie, und bei vollem Speicher stand danach das Profil OHNE Bild da. Jetzt
  // tragen die Kerndaten zunächst das BISHERIGE Bild; das neue ersetzt es nur,
  // wenn es abgelegt werden konnte.
  let previousAvatar: string | null = null;
  try {
    const prev = JSON.parse(readLocal(PROFILE_KEY) ?? "{}");
    if (prev && typeof prev.avatarBase64 === "string") previousAvatar = prev.avatarBase64;
  } catch { /* defekt → ohne Bild */ }
  // Entfernt die Gegenseite ihr Bild (null), gilt das sofort.
  writeLocal(PROFILE_KEY, JSON.stringify({ ...core, avatarBase64: avatarBase64 ? previousAvatar : null }));
  if (avatarBase64 && avatarBase64 !== previousAvatar) {
    writeLocal(PROFILE_KEY, JSON.stringify({ ...core, avatarBase64 }));
  }

  // displayName in der Identität nachziehen (wirkt auf QR-Code + Kontaktkarte).
  //
  // 2941d: Auch ein geleerter Name kommt an — aber nur, wenn das Profil selbst
  // keinen Vor- und Nachnamen mehr trägt. Dann hat das andere Gerät den Namen
  // gelöscht (ProfileScreen leert seit 2941d auch die Identität), und hier
  // bliebe sonst der alte volle Name an QR-Code und Kontaktkarte stehen. Ein
  // leerer Name NEBEN einem Profil-Namen ist dagegen kein Löschen, sondern ein
  // Gerät, das ihn noch nie gesetzt hatte — der bleibt liegen wie bisher.
  const namesCleared = typeof displayName === "string" && displayName === ""
    && !String(core.firstName ?? "").trim() && !String(core.lastName ?? "").trim();
  if (displayName || namesCleared) {
    try {
      const id = JSON.parse(readLocal(IDENTITY_KEY) ?? "{}");
      if (id && typeof id === "object" && id.displayName !== displayName) {
        writeLocal(IDENTITY_KEY, JSON.stringify({ ...id, displayName }));
      }
    } catch { /* ignore */ }
  }

  window.dispatchEvent(new Event("aregoland-profile-updated"));
}

// ── Schreibseite (lokale Profil-Änderung → verteilen) ────────────────────────

/**
 * Verteilt das aktuelle eigene Profil an die eigenen verknüpften Geräte.
 * Aufgerufen aus ProfileScreen.handleSave NACH dem lokalen Speichern.
 */
export function broadcastOwnProfile(): void {
  syncValueChanged(POT_OWN_PROFILE);
}

/**
 * „Profildaten löschen" (Wolke → Daten löschen): the own profile goes from this
 * device and from the person's other own devices, and the contacts get the
 * withdrawal.
 *
 * The other own devices learn it through the profile pot itself: with the
 * profile gone, the pot's value reads `null`, and `syncValueChanged` stamps and
 * sends exactly that — no extra message kind. The receiving device runs the
 * same local deletion ({@link applyProfile}). A later save on any device stamps
 * a newer value and brings the profile back everywhere (last writer wins).
 * Writing an empty profile instead would lift the withdrawal again
 * (`isMyProfileDeleted` is false as soon as a profile is stored).
 */
export function deleteOwnProfileData(): void {
  clearOwnProfileLocally();
  syncValueChanged(POT_OWN_PROFILE);
}

/**
 * The local half of the deletion, on the deleting device and on every own
 * device that receives it.
 *
 * The profile goes, and the contacts get the withdrawal (`markMyProfileDeleted`,
 * sent by the `profile_share` channel on `aregoland-profile-updated`, and again
 * on every reconnect while the profile stays deleted). Each own device keeps its
 * own contact connections, so each one must know the withdrawal — but only once:
 * a device that already withdrew (the deletion coming in again, by delta and by
 * full state) neither moves the withdrawal time nor sends it again.
 *
 * The name in the identity goes too. The profile form falls back to it when no
 * profile is stored, so before this the form still showed the first name right
 * after the deletion — and QR code and contact card went on carrying it. The same rule as saving with emptied names (2941d): the
 * placeholder of a nameless account (device fingerprint) already is no name.
 */
function clearOwnProfileLocally(): void {
  const alreadyWithdrawn = isMyProfileDeleted();
  try { localStorage.removeItem(PROFILE_KEY); } catch { /* storage locked */ }
  let nameCleared = false;
  try {
    const id = JSON.parse(readLocal(IDENTITY_KEY) ?? "null");
    if (id && typeof id === "object" && typeof id.displayName === "string"
      && id.displayName !== "" && !isDeviceId(id.displayName)) {
      writeLocal(IDENTITY_KEY, JSON.stringify({ ...id, displayName: "" }));
      nameCleared = true;
    }
  } catch { /* unreadable identity: nothing to clear */ }
  if (alreadyWithdrawn && !nameCleared) return;
  if (!alreadyWithdrawn) markMyProfileDeleted();
  window.dispatchEvent(new Event("aregoland-profile-updated"));
}

// ── Registrierung am Verteiler ────────────────────────────────────────────────

let ownProfileSyncWired = false;

export function initOwnProfileSync(): void {
  if (ownProfileSyncWired) return;
  ownProfileSyncWired = true;

  registerSyncedValue({
    pot: POT_OWN_PROFILE,
    atKey: SYNC_AT_KEY,
    read: () => loadOwnProfile(),
    apply: applyProfile,
  });
}
