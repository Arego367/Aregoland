/** Lokaler Kontaktspeicher — lokal in localStorage, P2P-gespiegelt über den Daten-Verteiler (sync-engine.ts). */

import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { loadIdentity } from "@/app/auth/identity";
import { isDeviceId } from "@/app/auth/crypto";
import { getAccountRoster } from "@/app/lib/account-devices";
import { removeContactRoster } from "@/app/lib/contact-device-rosters";
import { forgetTarget, isCircleOrder } from "@/app/lib/delivery-queue";
import { clearGuardianTarget } from "@/app/lib/signal/guardian-targets";
import { deleteContactNote } from "@/app/lib/contact-notes";
import { registerContactBan, revokeContactBan } from "@/app/lib/contact-bans";
import { removeCallGrantsForContact, notifyContactRevoked } from "@/app/lib/contact-grants";
import {
  clearTombstone,
  tombstonedAt,
  isResurrection,
} from "@/app/lib/device-sync-tombstones";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { logDiag } from "@/app/lib/diagnostics";
import { isAccountKeyRetiredSync } from "@/app/lib/account-key-lineage";
import { wireName, type ShareableName } from "@/app/lib/shareable-name";

// Topf-Namen (zugleich Lösch-Notiz-Töpfe): Kontakte bzw. Blockliste.
const POT_CONTACT = definePot<StoredContact>("contact");
const POT_BLOCKED = definePot<BlockedItem>("blocked");

/** Block-Eintrag auf der Wire — trägt den Block-Zeitpunkt für die LWW-Auflösung. */
interface BlockedItem {
  deviceId: string;
  /** ISO-Zeitpunkt des Blocks; ''/fehlend (Bestand) verliert gegen eine Aufheb-Notiz. */
  blockedAt: string;
  /** Name and AL-ID the blocked person showed when blocked (optional, see {@link BlockedLabel}). */
  displayName?: ShareableName;
  alId?: string;
}

/**
 * What the blocked person was called when they were blocked. A blocked
 * stranger (e.g. from a contact request) is in no other store, so without this
 * the blocked list could only say „Unbekannt". Display only — never a key.
 */
export interface BlockedLabel {
  displayName?: ShareableName;
  alId?: string;
}

export interface StoredContact {
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  addedAt: string;
  /**
   * Aufgabe 359: öffentliche AL-ID des Kontakts (Format „AL-…"), falls beim
   * Hinzufügen bekannt (aus dem Share-Payload / Verzeichnis). Anzeige fällt auf
   * den Fingerabdruck zurück, wenn nicht gesetzt. Rein additiv — Bestands-
   * kontakte ohne Feld bleiben gültig.
   */
  alId?: string;
  /**
   * Aufgabe 635 (Schicht 2): öffentlicher KONTO-Schlüssel des Kontakts (ECDSA-P-256
   * JWK), Trust-on-first-use beim Erst-Koppeln (authentisch im Koppel-Payload). Er
   * ist der STABILE Identitäts-Anker der Person: ab dann prüft jede vom Kontakt
   * geteilte Geräte-Liste ihre Signatur gegen diesen Schlüssel und aktualisiert die
   * Geräte lokal — der Kontakt friert nie wieder auf eine tote Geräte-ID ein.
   * Optional — Bestandskontakte ohne Feld bleiben gültig (TOFU lernt ihn beim
   * nächsten signierten Geräte-Listen-Empfang nach).
   */
  accountKeyJwk?: JsonWebKey;
  /**
   * 1559: die Beglaubigung zu {@link accountKeyJwk} — die Unterschrift des
   * GERÄTE-Schlüssels dieses Kontakts über genau diesen Konto-Schlüssel (834).
   *
   * SIE IST DIE BEDINGUNG, UNTER DER DER ANKER ÜBERHAUPT HIER LIEGT. Bis 1559
   * wurde der Konto-Schlüssel beim Erst-Koppeln ungeprüft aus dem Payload
   * übernommen — ein Feld, das die Gegenseite frei setzt (**S17**) — und der
   * Personen-Hebel 693 führte zwei Kontakte mit demselben Anker als EINE Person
   * zusammen. Seitdem gilt: `accountKeyJwk` liegt hier NUR zusammen mit der
   * Beglaubigung, die es gebunden hat ({@link withProvenAnchor} räumt jedes
   * Paar ohne sie beim Lesen UND beim Speichern weg — auch das, was der
   * Geräte-Abgleich von einem anderen eigenen Gerät hereinreicht).
   *
   * Damit ist ihr Dasein für den (synchronen) Personen-Index die Antwort auf
   * „ist dieser Anker bewiesen?", ohne dass er Krypto rechnen müsste — und weil
   * sie der Beweis SELBST ist und nicht ein Merker darüber, kann jeder sie
   * nachrechnen (`verifyAccountKeyCertificate`).
   *
   * Optional — Bestandskontakte von vor 1559 tragen sie nicht; ihr Anker fällt
   * damit weg und wird beim nächsten geprüften Geräte-Listen-Empfang bzw. beim
   * nächsten Koppeln neu gebunden (**S15**, benannte Restfläche in
   * {@link provenAccountAnchor}).
   */
  accountKeyCert?: string;
}

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const CONTACTS_KEY = localKey("aregoland_contacts", { travels: "pot", pot: "contact" });
const NONCES_KEY = localKey("aregoland_used_nonces", {
  stays: "transport",
  why: "Schon verbrauchte Einmal-Nonces dieses Geräts als Schutz gegen Wiederholung.",
});

/**
 * 1187 (Forgejo #110): Der Anzeigename eines Kontakts ist NIE eine Geräte-
 * Kennung. Sie ist eine interne Routing-Adresse und steht nirgends in der
 * Oberfläche (1101a); die sichtbare Kennung eines Menschen ist die AL-ID.
 *
 * Der Wert kommt von außen — jeder Anlege-Weg (Kurzcode, QR, Kontakt-Link,
 * Sym-Pairing, contact_reverse, Familien-Sync, Verwalter-Freigabe, Anwesenheit,
 * Geräte-Abgleich) übernimmt `displayName` roh aus dem Paket der Gegenseite. Ein
 * Konto ohne gesetzten Namen trug vor 961 seine eigene Geräte-ID in genau diesem
 * Feld und schickte sie so mit; eine Gegenseite auf altem Stand tut das bis
 * heute. Statt jeden dieser Wege einzeln zu prüfen, wird die Kennung an der EINEN
 * Stelle abgeräumt, durch die alle laufen.
 *
 * Ergebnis ist der leere Name — NICHT die AL-ID: die liegt in ihrem eigenen Feld
 * (`alId`) und wird von der Anzeige-Kaskade als Notlösung ohnehin gezogen. Stünde
 * sie im Namensfeld, schlüge sie später einen echten Namen aus dem geteilten
 * Profil.
 */
function displayableContactName(deviceId: string, displayName: string | undefined, alId?: string): string {
  const name = displayName?.trim() ?? '';
  if (!name || name === deviceId || isDeviceId(name)) return '';
  // 3336: Mehrere Anlege-Wege (Familien-Sync, contact_reverse) legen mangels
  // Namen die AL-ID ins Namensfeld. Genau davor warnt der Absatz oben: dort
  // schlug sie den echten Namen aus dem geteilten Profil — der Termin zeigte
  // alle Kontakte nur als AL-ID. Die AL-ID ist kein Name; die Kaskade zieht sie
  // als Notlösung aus ihrem eigenen Feld.
  if (alId && name === alId.trim()) return '';
  return name;
}

/** Wie {@link displayableContactName}, aber auf dem ganzen Kontakt. */
function withDisplayableName(contact: StoredContact): StoredContact {
  const name = displayableContactName(contact.deviceId, contact.displayName, contact.alId);
  return name === contact.displayName ? contact : { ...contact, displayName: name };
}

/**
 * 1559: Ein Konto-Anker OHNE seine Beglaubigung ist keiner — er fliegt raus.
 *
 * Die eine Stelle, an der die Zusicherung aus {@link StoredContact.accountKeyCert}
 * durchgesetzt wird, und sie steht bewusst an der Tür des Speichers und nicht an
 * den acht Wegen davor: den Anker schreiben QR, Kurzcode, Teilen-Link,
 * Kontakt-Anfrage, Sym-Pairing, zwei contact_reverse-Zweige und der
 * Geräte-Listen-Empfang — dazu der Geräte-Abgleich, der einen fertigen
 * Kontakt-Satz von einem anderen eigenen Gerät hereinreicht und dabei durch
 * KEINEN dieser acht läuft. Wer nur die Wege absichert, sichert die, die er
 * gezählt hat.
 *
 * UND ES IST EINE ZEHNTE DABEI, die durch KEINE der neun geht: das Rückspielen
 * einer Cloud-Sicherung. `applyCategory` in `cloud-backup-engine.ts` schreibt
 * `aregoland_contacts` als Rohschlüssel direkt in den Speicher (`store.setItem`);
 * `saveContact` kommt in der ganzen Datei nicht vor. Ein Sicherungsstand von vor
 * 1559 landet damit unverändert im Rohspeicher, Anker ohne Beleg und alles.
 * Befund des Testers, 1559ag — und ein gutes Beispiel für den Satz darüber: die
 * Aufzählung war beim Schreiben vollständig gemeint und zählte trotzdem eine
 * Tür zu wenig. Genau deshalb steht der Riegel hier und nicht an den Wegen.
 *
 * Greift in beide Richtungen: beim Lesen ({@link loadContacts}) räumt sie den
 * Bestand von vor 1559 aus dem Weg (**S15**) — der Eintrag bleibt, nur sein
 * unbelegter Anker zählt nicht mehr —, beim Speichern hält sie ihn draußen. Der
 * gelesene Stand wird beim nächsten Schreiben ohnehin festgeschrieben, dann ist
 * er auch aus dem Rohspeicher weg. Das Cloud-Rückspiel passiert nur die
 * LESE-Hälfte; gemessen (1559ag) reicht sie: der zurückgespielte Anker
 * vereinigt nicht und ist beim nächsten Lesen weg.
 *
 * WORAUF DER SCHUTZ WIRKLICH STEHT — der Beleg wird hier wie im Personen-Index
 * nur auf ANWESENHEIT geprüft, nicht nachgerechnet (Grund in
 * `person-identity.ts`: der Index ist synchron und kann keine Krypto). Ein von
 * Hand in den Rohspeicher gelegtes Paar aus fremdem Schlüssel und irgendeinem
 * nicht-leeren Beleg-String WÜRDE also vereinigen (gemessen, 1559ag). Dass das
 * niemanden trifft, hängt daran, dass kein Schreiber ein solches Paar erzeugt:
 * `provenAccountAnchor` bindet bei fehlgeschlagener Kette weder Anker noch
 * Beleg, `learnAccountKeyFromRoster` nur den Beleg, unter dem sie aufging.
 * Damit ist die Vollzähligkeit der Liste oben keine Fleißarbeit, sondern die
 * Grundlage — wer einen elften Schreiber anlegt, muss ihn hier eintragen.
 *
 * Der Personen-Index liest den Rohspeicher direkt (bewusst, `person-identity.ts`)
 * und trägt darum dieselbe Bedingung noch einmal — er hängt nicht davon ab, ob
 * hier schon jemand aufgeräumt hat.
 */
function withProvenAnchor(contact: StoredContact): StoredContact {
  if (!contact.accountKeyJwk || contact.accountKeyCert) return contact;
  const { accountKeyJwk: _drop, ...rest } = contact;
  return rest;
}

/**
 * 1187 (S15): Bestandskontakte, die die Kennung schon als Namen gespeichert
 * haben, beim ersten Lesen einmalig heilen. Ohne das würde nur ein NEU
 * angelegter Kontakt vom Fix profitieren und die vorhandene Liste zeigte die
 * Kennung weiter — genau der gemeldete Fall.
 *
 * Bewusst ohne `persistContacts`: kein Änderungs-Ereignis (das Ergebnis dieses
 * Aufrufs ist bereits geheilt, ein Ereignis mitten im Rendern würde nur Schleifen
 * anstoßen) und kein Geräte-Abgleich-Broadcast — jedes eigene Gerät heilt seinen
 * eigenen Speicher über denselben Weg, und ein Broadcast müsste am `addedAt`
 * drehen, an dem die Konflikt-Auflösung hängt. Nach dem einen Schreibvorgang
 * greift die Bedingung nie wieder.
 */
function healDeviceIdNames(all: StoredContact[]): StoredContact[] {
  let changed = false;
  const healed = all.map((c) => {
    const name = displayableContactName(c.deviceId, c.displayName, c.alId);
    if (name === c.displayName) return c;
    changed = true;
    return { ...c, displayName: name };
  });
  if (changed) {
    writeLocal(CONTACTS_KEY, JSON.stringify(healed));
  }
  return healed;
}

export function loadContacts(): StoredContact[] {
  try {
    const raw: StoredContact[] = JSON.parse(readLocal(CONTACTS_KEY) ?? '[]');
    // 1559: unbelegte Konto-Anker beim Lesen abräumen (S15-Übergang) — siehe
    // {@link withProvenAnchor}.
    const all = healDeviceIdNames(Array.isArray(raw) ? raw : []).map(withProvenAnchor);
    // 428 (Forgejo #21): Bestands-Selbsteinträge defensiv ausblenden — so
    // verschwindet ein bereits gespeicherter eigener Kontakt sofort, ohne
    // Migration. Neuanlage verhindert der Guard in internalSaveContact.
    const myDeviceId = loadIdentity()?.deviceId;
    return myDeviceId ? all.filter((c) => c.deviceId !== myDeviceId) : all;
  } catch {
    return [];
  }
}

function persistContacts(list: StoredContact[]): void {
  writeLocal(CONTACTS_KEY, JSON.stringify(list));
  notifyContactsChanged();
}

function notifyContactsChanged(): void {
  window.dispatchEvent(new CustomEvent('aregoland-contacts-changed'));
}

function nowIso(): string { return new Date().toISOString(); }

/**
 * 2955gc: the contact store's refusals and removals, in the guardian diagnose
 * probe (off unless switched on). A guardian's release was logged `applied` on
 * the child while the contact never stood in its list — nothing said why.
 */
function noteContactStore(ev: string, reason: string, deviceId: string): void {
  logDiag("guardian", `contact ${ev}`, `${reason} · ${deviceId.slice(0, 6)}`);
}

/** Saves a contact; `false` = the store refused it (own device, own account, tombstone, older). */
export function saveContact(contact: StoredContact): boolean {
  // 1187: gereinigt speichern UND gereinigt abgleichen — sonst trüge das eigene
  // Zweitgerät die Kennung als Namen weiter.
  const clean = withDisplayableName(contact);
  const stored = internalSaveContact(clean);
  syncUpsert(POT_CONTACT, clean);
  return stored;
}

function internalSaveContact(incoming: StoredContact): boolean {
  // 1187: EINE Stelle für alle Wege — auch der Geräte-Abgleich läuft hier durch
  // (`applyUpsert` weiter unten), nicht nur die App-seitigen Anlege-Pfade.
  const contact = withProvenAnchor(withDisplayableName(incoming));
  // 428 (Forgejo #21): Niemals sich selbst als Kontakt speichern. Zentraler
  // Guard für alle Pfade (QR/Kurzcode-Scan des eigenen Codes, reflektiertes
  // Sym-Pairing, Anfrage von sich selbst, Device-Sync-Echo). Eine eigene ID
  // als Kontakt ist immer ein Fehler.
  const myDeviceId = loadIdentity()?.deviceId;
  if (myDeviceId && contact.deviceId === myDeviceId) { noteContactStore('refused', 'self', contact.deviceId); return false; }
  // 539a: Auch ein SCHWESTERGERÄT des eigenen Kontos (gleicher EUDI-Hash, andere
  // deviceId) ist kein Kontakt — die eigenen Geräte gleichen sich still über
  // device-sync ab und teilen ihre `device_roster` untereinander NICHT als
  // Kontakt-Verkehr. Ohne diesen Guard landet ein eigenes Zweitgerät als
  // „Kontakt" in der Menschen-Liste (eigenes Konto erscheint doppelt) und sein
  // Geräte-Abgleich-Paket kann als roher Chat-Text durchschlagen.
  if (getAccountRoster().some((d) => d.deviceId === contact.deviceId)) { noteContactStore('refused', 'own_account', contact.deviceId); return false; }

  const tsMs = Date.parse(contact.addedAt) || 0;
  // 370: Lösch-Notiz verdeckt einen älteren/gleichalten Eintrag → keine Wiederbelebung
  // (zusätzlich lokale Alt-Kopie wegräumen, falls sie noch liegt).
  if (isResurrection(POT_CONTACT, contact.deviceId, tsMs)) {
    noteContactStore('refused', 'tombstone', contact.deviceId);
    internalRemoveContact(contact.deviceId, 'tombstone');
    return false;
  }
  const all = loadContacts();
  const idx = all.findIndex((c) => c.deviceId === contact.deviceId);
  if (idx >= 0) {
    // Last-Write-Wins via addedAt (Sync-Konflikte zwischen Geräten auflösen)
    if (Date.parse(all[idx].addedAt) >= Date.parse(contact.addedAt)) return false;
    // 635 (Schicht 2): Konto-Schlüssel per Trust-on-first-use halten — ein einmal
    // gebundener Anker wird durch ein neueres Update NICHT überschrieben oder
    // verworfen; ein abweichender neuer Schlüssel zählt nicht (Schutz vor
    // Unterschieben). Nur wenn noch keiner gebunden war, übernimmt der neue.
    //
    // 1559: Anker und Beglaubigung reisen als PAAR — beide Seiten sind hier
    // schon durch {@link withProvenAnchor} gegangen, ein Anker ohne Beleg
    // existiert also gar nicht mehr. Zerrisse man das Paar (alter Schlüssel,
    // neue Beglaubigung), stünde ein Beleg über einem Schlüssel, den er nicht
    // beglaubigt — und der Personen-Index hielte das für einen Beweis.
    // 1843: …außer der gebundene ist ABGELÖST und der neue nicht. Genau das ist
    // der Weg heraus aus einer mehrdeutigen Nachfolge: neu koppeln bindet an den
    // Schlüssel, den das Gegenüber JETZT vorzeigt (der Anker aus dem Koppeln ist
    // seit 1559 belegt). Ein Unterschieben ist das nicht — ein nicht abgelöster
    // gebundener Anker bleibt unverändert stehen.
    const oldRetired = !!all[idx].accountKeyJwk && isAccountKeyRetiredSync(all[idx].accountKeyJwk);
    const newUsable = !!contact.accountKeyJwk && !isAccountKeyRetiredSync(contact.accountKeyJwk);
    const kept = all[idx].accountKeyJwk && !(oldRetired && newUsable) ? all[idx] : contact;
    all[idx] = kept.accountKeyJwk
      ? { ...contact, accountKeyJwk: kept.accountKeyJwk, accountKeyCert: kept.accountKeyCert }
      : contact;
  } else {
    all.push(contact);
  }
  // Legitimes (jüngeres) Wieder-Anlegen überholt die alte Lösch-Notiz.
  clearTombstone(POT_CONTACT, contact.deviceId);
  persistContacts(all);
  return true;
}

/** 2943: die Liste der verbrauchten Nonces — ein kaputter Stand zählt als leer, statt zu werfen. */
function readUsedNonces(): string[] {
  try {
    const parsed = JSON.parse(readLocal(NONCES_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function isNonceUsed(nonce: string): boolean {
  return readUsedNonces().includes(nonce);
}

/** Entfernt einen einzelnen Kontakt */
export function removeContact(deviceId: string, via: ContactRemovalPath = 'local'): void {
  // 2955hc: `via` only names the path in the guardian diagnose probe.
  internalRemoveContact(deviceId, via);
  // syncRemove hinterlässt die Lösch-Notiz (auch wenn lokal nichts mehr lag).
  syncRemove(POT_CONTACT, deviceId);
}

/**
 * 1875: what still waits for a person outside the delivery pot — handed in by
 * the app (`App.tsx`, module scope), NOT imported here.
 *
 * WHY HANDED IN: the queues live in modules that import this file themselves
 * (the restore flow, the calendar re-sync, the chat store). Importing them here
 * closed a load cycle, measured: seven modules threw „cannot access before
 * initialization" whenever one of them was the first to load, none without it.
 * App.tsx sits above all of them and wires it before anything renders; the
 * guard in `tests/person-queues-forget.smoke.mjs` reads that it does.
 */
let personQueueForgetter: ((deviceId: string) => unknown) | null = null;
let personQueueWarned = false;

export function wirePersonQueues(forget: (deviceId: string) => unknown): void {
  personQueueForgetter = forget;
}

function forgetPersonQueues(deviceId: string): void {
  if (!personQueueForgetter) {
    if (!personQueueWarned) {
      personQueueWarned = true;
      console.warn("[1875] wirePersonQueues was never called — queues outside the delivery pot are not cleared on removal");
    }
    return;
  }
  void personQueueForgetter(deviceId);
}

export type ContactRemovalPath = 'local' | 'sync' | 'tombstone' | 'revoke' | 'sweep' | 'purge' | 'space';

function internalRemoveContact(deviceId: string, via: ContactRemovalPath = 'local'): boolean {
  // 454i: Die Anruf-Freigaben dieses Kontakts gehen mit dem Kontakt — auf dem
  // Verwalter-Gerät wird danach kein Erlaubnis-Schein mehr erneuert. Läuft vor
  // dem Früh-Return, damit es auch greift, wenn der Kontakt-Schnappschuss hier
  // schon weg ist (z.B. device-sync-Reihenfolge).
  // 454cx (Hold-und-Pull): Der Widerruf wird auf dem Verwalter-Gerät gehalten und
  // dem Kind beim Online-Gehen zugestellt (kein Server-Speicher). Kind entfernt den
  // Kontakt, Anrufer löscht den Schein; der Schein läuft als Backstop ≤14 Tage aus.
  const removedGrants = removeCallGrantsForContact(deviceId);
  if (removedGrants.length) {
    void notifyContactRevoked(removedGrants);
  }
  // 1817p: Die Vorstell-Notiz („der hat unsere beglaubigte Liste") samt allem,
  // was noch für ihn im Topf wartet. Zwei Gründe, und der zweite ist der
  // härtere: die Tatsache VERALTET (er vergisst unsere Liste, unsere Notiz
  // behauptete weiter, er könne uns zuordnen — das Tor für die Schwestergeräte
  // stünde auf einer Tatsache offen, die es nicht mehr gibt), und ohne das hier
  // entstünde eine Liste jeder Kennung, der wir uns je vorgestellt haben, ohne
  // Frist, auf allen eigenen Geräten (**R6**). Wer einen Menschen entfernt,
  // schickt ihm nichts mehr.
  // 1875: und dasselbe für die Warteschlangen, die nie in den Topf umgezogen
  // sind (`person-queues.ts`). Beides VOR dem Früh-Return: die weiteren Geräte
  // eines Menschen werden über ihre Kennung entfernt, sind aber nie eigene
  // Kontakt-Zeilen — was an sie wartet, bliebe sonst liegen.
  // 1875e: Die KREIS-Aufträge bleiben. Wer einen Kontakt entfernt, beendet die
  // 1:1-Beziehung, nicht einen gemeinsamen Kreis — der schickt weiter an seine
  // Mitglieder (`buildGroupRecipients` liest die Mitglieder-Liste, nicht die
  // Kontakte). Eine Warteschlange endet mit der Beziehung, der sie dient.
  forgetTarget(deviceId, isCircleOrder);
  forgetPersonQueues(deviceId);
  // 3534f: and the 1:1 sessions with that device (Olm) — what it still sends on
  // its old session is not read any more. Lazy: no WebAssembly, no cycle.
  void import('@/app/lib/olm/sessions').then((m) => m.dropOlmPeer(deviceId)).catch(() => {});
  const all = loadContacts();
  const filtered = all.filter((c) => c.deviceId !== deviceId);
  if (filtered.length === all.length) return false;
  // 63b: eigene lokale Notizen zum Kontakt gehen mit dem Kontakt.
  deleteContactNote(deviceId);
  // 506: die vom Kontakt geteilte Geräte-Liste geht mit dem Kontakt.
  removeContactRoster(deviceId);
  // 635 (Schicht 1): flüchtige Verwalter-Geräte-Auflösung dieses Kontakts vergessen.
  clearGuardianTarget(deviceId);
  persistContacts(filtered);
  noteContactStore('removed', via, deviceId);
  return true;
}

/**
 * Aktualisiert NUR den Anzeigenamen-Schnappschuss eines bestehenden Kontakts
 * (Aufgabe 63a — eingefrorenen Namen entschärfen). Quelle ist der `profile_share`-
 * Kanal bzw. der `senderName`-Fallback aus eingehenden Nachrichten. Kein
 * device-sync-Broadcast: jedes eigene Gerät führt den Namen über seinen eigenen
 * Empfangskanal nach, ein Re-Broadcast würde nur Schleifen erzeugen.
 */
export function updateContactDisplayName(deviceId: string, displayName: string): boolean {
  // 1187: Auch der Nachtrage-Weg nimmt keine Kennung als Namen an — ein leerer
  // Name wäre hier kein Nachtrag, sondern ein Löschen des vorhandenen.
  if (!deviceId) return false;
  const all = loadContacts();
  const idx = all.findIndex((c) => c.deviceId === deviceId);
  const name = displayableContactName(deviceId, displayName, idx < 0 ? undefined : all[idx].alId);
  if (!name) return false;
  if (idx < 0 || all[idx].displayName === name) return false;
  all[idx] = { ...all[idx], displayName: name };
  persistContacts(all);
  return true;
}

/**
 * 2822i (4.24): Leert den Anzeigenamen-Schnappschuss, wenn der Kontakt sein
 * Profil gelöscht hat. Der Name kam über `profile_share` hierher — bliebe er
 * stehen, sähe man ihn nach der Löschung weiter. Danach löst die Namens-Kaskade
 * auf (eigener Spitzname › AL-ID › „Unbekannt"). Kein Broadcast, wie oben.
 */
export function clearContactDisplayName(deviceId: string): boolean {
  if (!deviceId) return false;
  const all = loadContacts();
  const idx = all.findIndex((c) => c.deviceId === deviceId);
  if (idx < 0 || !all[idx].displayName) return false;
  all[idx] = { ...all[idx], displayName: '' };
  persistContacts(all);
  return true;
}

/**
 * Aufgabe 442 (Forgejo #24): Trägt die öffentliche AL-ID eines bestehenden
 * Kontakts nach. Bestandskontakte vor 359 haben keine AL-ID gespeichert — ohne
 * sie zeigte das Kontakt-Profil die interne Geräte-ID als „Name". Quelle ist
 * `GET /whoami/:deviceId` (Feld `al_id`). Kein device-sync-Broadcast: jedes
 * eigene Gerät füllt seinen Kontakt-Schnappschuss über denselben /whoami-Weg.
 */
export function updateContactAlId(deviceId: string, alId: string): boolean {
  if (!deviceId || !alId) return false;
  const all = loadContacts();
  const idx = all.findIndex((c) => c.deviceId === deviceId);
  if (idx < 0 || all[idx].alId === alId) return false;
  all[idx] = { ...all[idx], alId };
  persistContacts(all);
  return true;
}

/**
 * Aufgabe 635 (Schicht 2): Bindet einen Kontakt per Trust-on-first-use an seinen
 * öffentlichen KONTO-Schlüssel. Speichert ihn NUR, wenn noch keiner gebunden ist
 * (erster Kontakt = Vertrauensanker). Ist schon einer gebunden, bleibt er
 * unverändert — ein ABWEICHENDER Schlüssel wird NICHT übernommen (Schutz vor
 * Unterschieben). Gibt `true` zurück, wenn neu gebunden wurde. Kein device-sync-
 * Broadcast: jedes eigene Gerät lernt den Konto-Schlüssel über seinen eigenen
 * Koppel-/Geräte-Listen-Empfang.
 */
export function bindContactAccountKey(
  deviceId: string,
  accountKeyJwk: JsonWebKey,
  accountKeyCert: string,
): boolean {
  // 1559: OHNE Beglaubigung wird nichts mehr gebunden. Der Aufrufer hat die
  // Kette Kennung → Geräte-Schlüssel → Konto-Schlüssel geprüft und reicht den
  // Beleg mit, unter dem sie aufging; er wird mitgespeichert, damit ihn jeder
  // nachrechnen kann (siehe {@link StoredContact.accountKeyCert}).
  if (!deviceId || !accountKeyJwk || !accountKeyCert) return false;
  const all = loadContacts();
  const idx = all.findIndex((c) => c.deviceId === deviceId);
  if (idx < 0 || all[idx].accountKeyJwk) return false; // unbekannt oder schon gebunden (TOFU)
  all[idx] = { ...all[idx], accountKeyJwk, accountKeyCert };
  persistContacts(all);
  return true;
}

// ── Blocklist ──

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const BLOCKED_KEY = localKey("aregoland_blocked", { travels: "pot", pot: "blocked" });

export function loadBlocked(): string[] {
  try { return JSON.parse(readLocal(BLOCKED_KEY) ?? '[]'); }
  catch { return []; }
}

/** Names of blocked people, keyed by device id; travels with the `blocked` pot. */
export const BLOCKED_LABELS_KEY = localKey("aregoland_blocked_labels", { travels: "pot", pot: "blocked" });

function loadBlockedLabels(): Record<string, BlockedLabel> {
  try {
    const raw: unknown = JSON.parse(readLocal(BLOCKED_LABELS_KEY) ?? '{}');
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, BlockedLabel> : {};
  } catch { return {}; }
}

/** Name/AL-ID kept with a block, or null when none was known at block time. */
export function loadBlockedLabel(deviceId: string): BlockedLabel | null {
  return loadBlockedLabels()[deviceId] ?? null;
}

/** Keeps only plausible display strings (wire input is untrusted). */
function cleanBlockedLabel(label?: BlockedLabel | null): BlockedLabel | null {
  if (!label) return null;
  const pick = (v: unknown): string | undefined => (typeof v === "string" && v.trim() && v.length <= 200 && !isDeviceId(v.trim()) ? v.trim() : undefined);
  // The name is the person's own snapshot from the wire, never my local nickname.
  const name = pick(label.displayName);
  const displayName = name ? wireName(name) : undefined;
  const alId = pick(label.alId);
  return displayName || alId ? { ...(displayName ? { displayName } : {}), ...(alId ? { alId } : {}) } : null;
}

function setBlockedLabel(deviceId: string, label: BlockedLabel | null): void {
  const all = loadBlockedLabels();
  if (label) all[deviceId] = label;
  else if (deviceId in all) delete all[deviceId];
  else return;
  writeLocal(BLOCKED_LABELS_KEY, JSON.stringify(all));
}

function persistBlocked(list: string[]): void {
  writeLocal(BLOCKED_KEY, JSON.stringify(list));
  notifyContactsChanged();
}

/**
 * `label` is what the person showed where they were blocked (name, AL-ID) —
 * pass it when they are no contact, so the blocked list can still name them.
 */
export function blockContact(deviceId: string, label?: BlockedLabel): void {
  const clean = cleanBlockedLabel(label);
  if (internalBlockContact(deviceId, Date.now(), clean)) {
    syncUpsert(POT_BLOCKED, { deviceId, blockedAt: nowIso(), ...(clean ?? {}) } satisfies BlockedItem);
  }
  // 418b: Block server-seitig auf EUDI-Hash spiegeln, damit auch ein neues/
  // abgespaltenes Profil derselben Person nicht mehr durchkommt. Best-effort im
  // Hintergrund — der lokale Block greift sofort, unabhängig vom Netz.
  // 2943 (H LOW 10): scheitert die Spiegelung, bleibt sie in contact-bans.ts
  // vorgemerkt und wird erneut versucht (Start, online, nächster Block).
  void registerContactBan(deviceId);
}

/**
 * Setzt einen Block. `blockTsMs` = Zeitpunkt der Block-Aktion (lokal oder aus dem
 * Event-`ts`); fehlt er (Schnappschuss-Merge ohne Pro-Eintrag-Stempel), gilt der
 * Block nur, wenn KEINE Aufheb-Notiz vorliegt — so wird ein aufgehobener Block
 * nicht aus dem Stand eines Gegen-Geräts wiederbelebt (370).
 */
function internalBlockContact(deviceId: string, blockTsMs?: number, label?: BlockedLabel | null): boolean {
  const tomb = tombstonedAt(POT_BLOCKED, deviceId);
  if (tomb > 0) {
    if (blockTsMs !== undefined && blockTsMs >= tomb) {
      clearTombstone(POT_BLOCKED, deviceId); // frischer Block überholt die Aufhebung
    } else {
      return false; // Aufhebung gewinnt → nicht erneut blocken
    }
  }
  const list = loadBlocked();
  if (list.includes(deviceId)) return false;
  if (label) setBlockedLabel(deviceId, label);
  list.push(deviceId);
  persistBlocked(list);
  // 454i: Blockieren nimmt auch die Anruf-Freigabe(n) dieses Kontakts mit — ein
  // blockierter Kontakt soll ein Kind nicht weiter anrufen/wecken dürfen.
  // 454cx (Hold-und-Pull): Widerruf wird gehalten und dem Kind beim Online-Gehen
  // zugestellt (kein Server-Speicher); Schein läuft als Backstop ≤14 Tage aus.
  const blockedGrants = removeCallGrantsForContact(deviceId);
  if (blockedGrants.length) {
    void notifyContactRevoked(blockedGrants);
  }
  return true;
}

export function unblockContact(deviceId: string): void {
  internalUnblockContact(deviceId);
  // syncRemove hinterlässt die Aufheb-Notiz (gegen Wiederbelebung des Blocks).
  syncRemove(POT_BLOCKED, deviceId);
  // 418b: server-seitigen EUDI-Block ebenfalls aufheben (best-effort).
  void revokeContactBan(deviceId);
}

function internalUnblockContact(deviceId: string): boolean {
  const list = loadBlocked();
  if (!list.includes(deviceId)) return false;
  setBlockedLabel(deviceId, null);
  persistBlocked(list.filter(id => id !== deviceId));
  return true;
}

export function isBlocked(deviceId: string): boolean {
  return loadBlocked().includes(deviceId);
}

export function markNonceUsed(nonce: string): void {
  const used = readUsedNonces();
  used.push(nonce);
  // Max 200 Nonces lokal speichern
  if (used.length > 200) used.splice(0, used.length - 200);
  writeLocal(NONCES_KEY, JSON.stringify(used));
}

// ── Registrierung am Verteiler ─────────────────────────────────────────────────

let contactSyncWired = false;

/**
 * Registriert die Töpfe `contact` + `blocked` am gemeinsamen Daten-Verteiler.
 * Idempotent — App.tsx ruft das einmal nach startDeviceSync() auf. Fern-Änderungen
 * landen in den internal*-Funktionen (kein Re-Broadcast, sonst Loop) und triggern
 * die UI über das `aregoland-contacts-changed`-Event.
 */
export function initContactSync(): void {
  if (contactSyncWired) return;
  contactSyncWired = true;

  registerSyncPot<StoredContact>({
    pot: POT_CONTACT,
    idOf: (c) => c.deviceId,
    updatedAtOf: (c) => c.addedAt ?? "",
    applyUpsert: internalSaveContact,
    applyRemove: (id: string) => internalRemoveContact(id, 'sync'),
    readState: loadContacts,
  });

  registerSyncPot<BlockedItem>({
    pot: POT_BLOCKED,
    idOf: (b) => b.deviceId,
    // Bestands-Blocks ohne Zeitpunkt zählen als Epoche → eine Aufheb-Notiz gewinnt.
    updatedAtOf: (b) => b.blockedAt ?? "",
    applyUpsert: (b) => {
      const tsMs = b.blockedAt ? Date.parse(b.blockedAt) || undefined : undefined;
      return internalBlockContact(b.deviceId, tsMs, cleanBlockedLabel(b));
    },
    applyRemove: internalUnblockContact,
    readState: () =>
      // Der lokale Speicher hält keine Block-Zeitpunkte (Bestand) — Epoche.
      loadBlocked().map((deviceId) => ({ deviceId, blockedAt: "", ...(loadBlockedLabel(deviceId) ?? {}) })),
  });
}
