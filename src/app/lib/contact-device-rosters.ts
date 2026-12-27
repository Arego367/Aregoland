/**
 * Geteilte Geräte-Listen der Kontakte — Multi-Device Phase 2 (Aufgabe 506).
 *
 * Gegenstück zu {@link account-devices} auf der Empfangsseite: Was ein Kontakt
 * über den P2P-`device_roster`-Kanal an uns teilt — die Liste ALLER seiner Geräte
 * (deviceId + Public-Key + Hauptgerät-Marker) — landet hier, getrennt pro Kontakt.
 * Grundlage dafür, einen Anruf/Chat an alle Geräte des Kontakts zu richten und pro
 * Gerät E2E zu verschlüsseln (Phase 3/4).
 *
 * Schlüssel pro Kontakt ist dessen BEKANNTE Geräte-ID (die `deviceId`, über die der
 * P2P-Kanal authentifiziert ist) — also genau die ID, unter der der Kontakt in
 * `contacts` steht. Die Bindung „diese Liste gehört zu Kontakt X" stammt aus dem
 * bereits Ende-zu-Ende authentifizierten 1:1-Kanal (wie beim `profile_share`).
 *
 * Echtheit jedes EINZELNEN Geräte-Eintrags: selbst-zertifizierend — übernommen
 * wird nur, wenn `deviceId` der Fingerabdruck von `publicKeyJwk` ist. So kann kein
 * Eintrag mit fremdem Schlüssel untergeschoben werden. LWW über `updatedAt`.
 *
 * 1500: Selbst-zertifizierend heißt „der Eintrag hält den Schlüssel, den er
 * beansprucht" — es heißt NICHT „das Gerät gehört zu diesem Konto" und erst
 * recht nicht „diese Liste gehört dem, der sie schickt". Beides sagt seit 1500
 * der Beweis, den `roster-attestation::verifyRosterAttestation` prüft; was er
 * trägt, steht seit 1606m im flüchtigen {@link provenAttested}, nicht mehr
 * auf der Platte ({@link StoredRoster.attestation} hält nur das Material). Eine Liste
 * ohne Beweis wird unverändert angenommen und benutzt — sie trägt nur keine
 * Berechtigung.
 */

import { isKeySelfCertifying, learnSealCert } from "@/app/lib/learned-identity-keys";
import { verifyRosterAttestation } from "@/app/lib/roster-attestation";
import type { DeviceRosterMessage } from "@/app/lib/p2p-manager";
import type { AccountDevice } from "@/app/lib/account-devices";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { ACCOUNT_KEY_LINEAGE_CHANGED_EVENT } from "@/app/lib/account-key-lineage";

// The store key's door declaration (its reads and writes are the core's).
localKey("aregoland_contact_device_rosters", {
  travels: "sender",
  how: "Geräte-Listen, die ein Kontakt über die Leitung an jedes meiner Geräte teilt.",
});

export interface StoredRoster {
  devices: AccountDevice[];
  updatedAt: string; // ISO — LWW gegen ältere Empfänge
  /**
   * 1606m: DER BELEG, nicht sein Schluss.
   *
   * Bis dahin lag hier `attested?: string[]` — die fertige Liste der belegten
   * Kennungen. Geprüft wurde sie beim Ablegen, und danach stand nur noch das
   * ERGEBNIS auf der Platte. Ein Modul, das den Speicher-Schlüssel schreibt,
   * musste den Beweis also gar nicht führen: es schrieb den Schluss hin
   * (gemessen vom Tester, 1606i — ein Fremder in allen fünf Sende-Mengen, ohne
   * eine einzige Unterschrift).
   *
   * Der Unterschied zu den zwei Nachbar-Eingängen war genau das: die sind
   * FLÜCHTIG und werden jede Sitzung aus ihren geprüften Wegen neu gebaut, also
   * überlebt dort kein Schluss seinen Beweis. Der Roster ist dauerhaft — und
   * darum liegt hier jetzt das Beweismaterial, während der Schluss flüchtig
   * daneben entsteht ({@link provenAttested}).
   *
   * Fehlt das Feld, ist die Liste eine Behauptung: sie gilt weiter für Anzeige,
   * Anruf und Chat, aber sie trägt keine Berechtigung ({@link person-identity}
   * `provenOnly`).
   */
  attestation?: {
    /** Die Konto-Unterschrift über die kanonische Form (`rosterAttestation`). */
    sig: string;
    /** Der Konto-Schlüssel, der sie geleistet hat. */
    accountKeyJwk: JsonWebKey;
    /**
     * 1843s: Die Nachfolge-Kette, mit der sie ankam. Einem Nachfolger folgen
     * darf die Prüfung nur mit nachgerechneten Aussagen — beim App-Start liegen
     * sie genau hier, neben dem Beleg, den sie tragen.
     */
    lineage?: DeviceRosterMessage["accountKeyLineage"];
  };
  /**
   * NUR ALT-BESTAND (vor 1606m) — der fertige SCHLUSS ohne sein Beweismaterial.
   *
   * Er wird nirgends mehr gelesen, um zu entscheiden: er ist genau das, was ein
   * Fremder hätte hinschreiben können. Er steht hier trotzdem im Typ, weil er
   * das MERKMAL dieses Alt-Bestands ist — daran erkennt {@link legacyRosterAnchors}
   * die Einträge, die aus eigener Kraft nie wieder beglaubigt werden können
   * (**S15**, 1650). Sobald ein Beleg ankommt, fällt das Feld weg.
   */
  attested?: string[];
}

/**
 * 1606m: Die belegten Kennungen je Kontakt — FLÜCHTIG, nur Laufzeit.
 *
 * Genau wie der Familien-Verbund und die belegte Zugehörigkeit: es gibt keinen
 * Setzer, und nach einem Neustart ist der Topf leer, bis die Prüfung ihn füllt.
 * Gefüllt wird er an zwei Stellen, und beide RECHNEN:
 *  - {@link saveContactRoster}, direkt hinter der Prüfung des Eingangs,
 *  - {@link verifyStoredAttestations}, das den Beleg aus dem Speicher noch
 *    einmal durchrechnet (App-Start).
 *
 * Damit überlebt der Schluss seinen Beweis nicht mehr. Wer den Speicher-
 * Schlüssel von außen schreibt, gewinnt nichts: `attested` wird dort nicht mehr
 * gelesen, und ein `attestation`-Feld muss die Prüfung bestehen.
 */
const provenAttested = new Map<string, string[]>();

/** 2943: Zähler je Kontakt, wie oft seine Liste entfernt wurde (nur Laufzeit) — siehe {@link removeContactRoster}. */
const rosterRemovals = new Map<string, number>();

/**
 * 3906p: the store and its rules run in the core's account card (part
 * `rosters`, start module, `core/src/cards/account/rosters.rs`) — judged past
 * the shelf, saved on top of it (6916). The session's proven ids and removal counter stay
 * here and come in. Values cross as JSON text.
 */
function rostersAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { rosters: action });
}
function rostersAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { rosters: question });
}


/**
 * Die geteilten Geräte eines Kontakts (über seine bekannte Geräte-ID). Leeres
 * Array, wenn der Kontakt (noch) keine Liste geteilt hat.
 */
export function getContactDevices(contactDeviceId: string): AccountDevice[] {
  return JSON.parse(rostersAsk<string>({ q: "devices", contact: contactDeviceId })) as AccountDevice[];
}

/**
 * Dieselbe Liste, aber nur die Geräte, die ihren BEWEIS mitbringen
 * ({@link provenAttested} — der Schluss dieser Sitzung, nicht die Platte) —
 * die Fassung für eine Empfänger-Liste.
 *
 * Warum es die als eigene Zeile braucht und der Beweis-Modus des Personen-Index
 * dafür nicht reicht: der Index ist gar nicht die einzige Tür zu einer
 * Geräte-Auffächerung. `resolveCallTargets` las bis 1561 die rohe Liste
 * DANEBEN (`getContactDevices`), und die trug in jeder Verfassung, was ihr
 * jemand hineingeschrieben hatte. Gemessen vom Tester (1561e): ein ganz
 * normales Konto, kein Kind, kein Verwalter — Mallory schreibt die Kennung
 * eines UNBETEILIGTEN ohne jedes Zertifikat in seine eigene Liste, und der
 * Unbeteiligte stand danach in den Anruf-Zielen. `provenOnly` am Index änderte
 * daran nichts, weil diese Zeile den Index nicht anfasst. Ein Riegel, der nur
 * am Index sitzt, lässt sie offen.
 *
 * Für Anzeige bleibt {@link getContactDevices} richtig — dort ist eine falsche
 * Liste ärgerlich, nicht gefährlich.
 */
export function getAttestedContactDevices(contactDeviceId: string): AccountDevice[] {
  const ids = provenAttested.get(contactDeviceId) ?? [];
  return JSON.parse(rostersAsk<string>({ q: "attested", contact: contactDeviceId, ids })) as AccountDevice[];
}

/**
 * Findet den Kontakt-Schlüssel (bekannte Geräte-ID), zu dessen geteilter Liste die
 * gegebene Geräte-ID gehört. Für die Empfangsseite in Phase 4: ein eingehender
 * Absender mit einer NICHT als Kontakt bekannten Geräte-ID wird so einem bekannten
 * Kontakt zugeordnet (es ist eines seiner weiteren Geräte). Gibt null zurück, wenn
 * keine geteilte Liste die ID enthält.
 */
export function findContactByDevice(deviceId: string): string | null {
  return rostersAsk<string | null>({ q: "find", deviceId, proven: JSON.stringify(Object.fromEntries(provenAttested)) });
}

/**
 * 4455b: the proven attestations of this run ({@link provenAttested}) as a
 * plain record — the input the core's device directory reads them from
 * (`device-directory.ts`). A copy; nothing here feeds the index.
 */
export function provenAttestedIds(): Record<string, string[]> {
  return Object.fromEntries([...provenAttested].map(([k, ids]) => [k, [...ids]]));
}

/**
 * Alle gespeicherten Kontakt-Geräte-Listen — je Eintrag die bekannte Geräte-ID des
 * Kontakts (Schlüssel) plus die von ihm geteilte Geräte-Liste. Grundlage für die
 * Personen-Gruppierung ({@link person-identity}, Aufgabe 538): so lassen sich alle
 * Geräte EINER Person über alle Listen hinweg zu EINER Person zusammenführen.
 */
export function getAllContactRosters(): Array<{ knownDeviceId: string; devices: AccountDevice[]; attestedIds: string[] }> {
  const rows = JSON.parse(rostersAsk<string>({ q: "all" })) as Array<{ knownDeviceId: string; devices: AccountDevice[] }>;
  return rows.map(({ knownDeviceId, devices }) => ({ knownDeviceId, devices, attestedIds: provenAttested.get(knownDeviceId) ?? [] }));
}

/**
 * Selbst-zertifizierte Geräte-Einträge herausfiltern (ID == Fingerabdruck).
 *
 * 941: Der Steckbrief (Name, Art, App-Version) wird gesäubert mitgenommen —
 * aber NUR, wenn `withProfiles` gesetzt ist. Der Aufrufer setzt das erst, wenn
 * die Steckbrief-Signatur aufgegangen ist ({@link device-roster-share}); sonst
 * fällt der Steckbrief weg und die Liste zeigt die neutrale Bezeichnung.
 */
async function keepSelfCertified(devices: AccountDevice[], withProfiles: boolean): Promise<string[]> {
  const out: string[] = [];
  for (const d of devices) {
    if (!d) continue;
    // The entry as it is kept is the core's; the key check and the seal
    // certificate are WebCrypto's.
    const kept = rostersAsk<string | null>({ q: "kept", device: JSON.stringify(d), withProfiles });
    if (kept === null) continue;
    try {
      if (await isKeySelfCertifying(d.deviceId, d.publicKeyJwk)) {
        if (d.sealCert) await learnSealCert(d.deviceId, d.publicKeyJwk, d.sealCert).catch(() => false);
        out.push(kept);
      }
    } catch { /* ungültiger Schlüssel → verwerfen */ }
  }
  return out;
}


/**
 * Speichert die von einem Kontakt geteilte Geräte-Liste per LWW. Jeder Eintrag wird
 * selbst-zertifizierend geprüft; ungültige Einträge fallen raus. Gibt `true` zurück,
 * wenn geschrieben wurde (neuer als der vorhandene Stand und mind. ein gültiges Gerät).
 *
 * 941: Der Steckbrief hat eine eigene Bahn mit eigenem Stempel (`profileAt`).
 * Bringt die neue Liste für ein Gerät keinen (oder nur einen älteren) Steckbrief
 * mit, bleibt der schon bekannte stehen — ein Alt-Gerät oder eine einmal
 * fehlgeschlagene Steckbrief-Signatur soll die Namen nicht wegräumen.
 */
export async function saveContactRoster(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
  withProfiles = false,
): Promise<boolean> {
  // The gate (a contact, a stamp that reads and is not far ahead, a list of at
  // most 32 devices) is the core's.
  if (!msg || !rostersAsk<boolean>({ q: "gate", contact: contactDeviceId, msg: JSON.stringify(msg) })) return false;
  const removalsBefore = rosterRemovals.get(contactDeviceId) ?? 0;
  // 1606: DER BEWEIS WIRD HIER GERECHNET, NICHT ENTGEGENGENOMMEN.
  //
  // Bis dahin kam er als fertige Kennungs-Liste (`attestedIds`) vom Aufrufer, und
  // die Funktion glaubte sie — geprüft wurde eine Zeile weiter oben, in
  // {@link device-roster-share}. Das war dieselbe Bauform wie die zwei Setzer im
  // Beweis-Index: eine Zusicherung über den Aufrufer statt über den Aufruf.
  // Gemessen (1606): `saveContactRoster(…, [verwalter, fremd])` ohne eine
  // einzige Unterschrift stellte den Fremden in Klingel- und Abbruch-Ziele, und
  // `isSenderAccountProven` sagte ja.
  //
  // Jetzt entscheidet über `attested` allein {@link verifyRosterAttestation} —
  // dieselbe Prüfung, dieselben vier Glieder, nur an der Stelle, an der
  // geschrieben wird. Wer die Liste ablegen will, muss die Unterschriften
  // mitbringen; wer keine hat, legt eine Behauptung ab (das war immer erlaubt und
  // bleibt es, **P16**: nichts fällt still durch, es trägt nur keine
  // Berechtigung).
  const attestedIds = await verifyRosterAttestation(contactDeviceId, msg);
  return saveVerifiedContactRoster(contactDeviceId, msg, withProfiles, attestedIds, removalsBefore);
}

/**
 * The part of {@link saveContactRoster} after the attestation was checked:
 * `attestedIds` are the devices the attestation proved (empty: none), and
 * `removalsBefore` the removal count seen before the check began.
 */
async function saveVerifiedContactRoster(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
  withProfiles: boolean,
  attestedIds: string[],
  removalsBefore: number,
): Promise<boolean> {
  const wire = JSON.stringify(msg);
  // Same version or older than the stored one: at most the attestation is
  // upgraded (the list stays).
  if (rostersAsk<boolean>({ q: "stale", contact: contactDeviceId, updatedAt: JSON.stringify(msg.updatedAt ?? null) })) {
    const ids = rostersAct<string[] | null>({
      op: "upgrade", contact: contactDeviceId, msg: wire, attested: attestedIds, before: provenAttested.get(contactDeviceId) ?? [],
    });
    if (!ids) return false;
    noteProven(contactDeviceId, ids);
    return true;
  }
  const verified = await keepSelfCertified(msg.devices, withProfiles);
  if (!verified.length) return false;
  // Removed while the check ran: the removal wins.
  if ((rosterRemovals.get(contactDeviceId) ?? 0) !== removalsBefore) return false;
  // Read again in the core: a list that became as new or newer meanwhile wins.
  const ids = rostersAct<string[] | null>({ op: "save", contact: contactDeviceId, msg: wire, kept: verified, attested: attestedIds });
  if (ids === null) return false;
  noteProven(contactDeviceId, ids);
  return true;
}

/**
 * 1500: Der NACHTRÄGLICHE Beweis zum schon abgelegten Stand.
 *
 * Warum es diesen Weg braucht: Ein Fingerabdruck-Konto legt seine
 * Konto-Beglaubigung erst an einem interaktiven Einrichtungs-Moment an. Bis
 * dahin geht seine Liste OHNE Beweis raus und liegt beim Empfänger als
 * Behauptung. Danach teilt es neu — aber der Versions-Stempel der Liste hat sich
 * dabei nicht zwingend geändert (`getShareUpdatedAt` steigt nur bei einer
 * INHALTS-Änderung). Die LWW hätte den beglaubigten Nachschlag also still
 * verworfen, und der Beweis wäre nie angekommen: ein „geht nicht" ohne Grund,
 * das niemand je gesehen hätte (**P14**).
 *
 * Angehoben wird darum GENAU EINS: der Beweis, und nur bei GLEICHEM Stempel.
 * Die Geräte-Liste selbst bleibt unangetastet — ein älterer oder gleich alter
 * Stand darf sie weiterhin nicht überschreiben (Replay-Schutz). Und beglaubigt
 * gilt nur, was auch in der abgelegten Liste steht.
 */

/**
 * **S15 (1650): der Weg für die alten Daten.**
 *
 * Ein vor 1606m abgelegter Eintrag trägt nur den alten `attested`-Schluss und
 * kein `attestation`. {@link verifyStoredAttestations} übergeht ihn (gemessen vom
 * Tester, 1650h: `geprueft=0`) — aus eigener Kraft wird er nie wieder beglaubigt.
 * Solange er das nicht ist, kommen die ZUSATZ-Geräte dieses Kontakts durch keine
 * der drei verengten Türen mehr (Weckruf, Anruf-Eingang, gesperrter Bildschirm).
 * Der Kontakt selbst bleibt erreichbar — der Anker fällt nie.
 *
 * Diese Zeile liefert die ANKER solcher Einträge, damit der Umbau seinen Weg
 * mitbringt statt still auf Glück zu warten: der Aufrufer zieht einmal je Sitzung
 * die Leitung zum Anker hoch, und dessen `connected` schickt die Liste samt Beleg
 * neu (`flushDeviceRoster`, {@link use-p2p-handlers}). Danach hebt
 * {@link upgradeAttestation} den Beleg auch bei GLEICHEM Zeitstempel an, und das
 * Alt-Merkmal fällt weg — der Eintrag kommt hier nie wieder vor.
 *
 * Es sind ausdrücklich NUR die Alt-Einträge. Ein Kontakt, der noch nie eine
 * beglaubigte Liste geschickt hat, trägt weder `attested` noch `attestation` und
 * steht hier nicht: bei ihm ist nichts zu heilen, und ein Anstoß bei jedem Start
 * wäre ein Dauer-Verbrauch ohne Gegenwert. Die Menge kann darum nur schrumpfen.
 *
 * Gibt die bekannten Geräte-IDs (Anker) zurück — keine behauptete Kennung tritt
 * heraus, sie sind die Schlüssel des eigenen Speichers.
 */
export function legacyRosterAnchors(): string[] {
  return rostersAsk<string[]>({ q: "legacy" });
}

/**
 * Den geprüften Schluss verbuchen. MODUL-PRIVAT und mit Absicht: das ist die
 * einzige Zeile, die den Beweis-Index füttert, und sie wird nur von den zwei
 * Stellen gerufen, die vorher gerechnet haben.
 */
function noteProven(contactDeviceId: string, ids: readonly string[]): void {
  const before = provenAttested.get(contactDeviceId) ?? [];
  if (ids.length) provenAttested.set(contactDeviceId, [...ids]);
  else provenAttested.delete(contactDeviceId);
  // 2952: tell the running app which devices of this contact became PROVEN just
  // now — live (a list arrived) as well as at start (`verifyStoredAttestations`).
  // The app joins their pair rooms (`use-p2p-handlers`): nothing else ever
  // does, and a contact's new device would otherwise wait with its message
  // until a wakeup or a reload brought this device into that room. Only proven
  // devices are announced; a claimed one never makes this device join a room.
  // Which ids are new (never the contact's own known id) is the core's (5461).
  const added = rostersAsk<string[]>({ q: "added", contact: contactDeviceId, before, ids: [...ids] });
  if (!added.length) return;
  try {
    window.dispatchEvent(new CustomEvent<ContactDevicesProvenDetail>(CONTACT_DEVICES_PROVEN_EVENT, {
      detail: { contactDeviceId, added },
    }));
  } catch { /* SSR/Tests ohne window */ }
}

/** 2952: fired by {@link noteProven} when devices of a contact become proven. */
export const CONTACT_DEVICES_PROVEN_EVENT = "aregoland-contact-devices-proven";

export interface ContactDevicesProvenDetail {
  /** The contact's known device id (the roster's key). */
  contactDeviceId: string;
  /** Device ids that are proven now and were not before. */
  added: string[];
}

/**
 * 1606m: Den abgelegten Beleg noch einmal durchrechnen — einmal je Sitzung.
 *
 * Der flüchtige Topf ist nach einem Neustart leer; bis diese Funktion gelaufen
 * ist, trägt KEINE Liste eine Berechtigung. Das ist die richtige Richtung
 * (**P16**: im Zweifel bleibt der sichere Zustand stehen) und dieselbe Lage wie
 * bei den zwei Nachbar-Eingängen, die sich ebenfalls erst im Lauf der Sitzung
 * füllen.
 *
 * **S15 — Bestand ohne Beweismaterial.** Einträge von vor 1606m tragen nur den
 * alten `attested`-Schluss und kein `attestation`. Der zählt nicht mehr: er ist
 * genau das, was ein Fremder hätte hinschreiben können. Verloren ist er
 * trotzdem nicht — die Gegenseite liefert ihre Liste bei JEDER Verbindung neu
 * aus (`flushDeviceRoster` in {@link use-p2p-handlers}, nicht nur bei
 * Änderung), und mit ihr kommt der Beweis. Die Heilung fällt also mit dem
 * Moment zusammen, in dem der Beweis gebraucht wird: man sendet an jemanden,
 * mit dem man gerade verbunden ist.
 *
 * Gibt zurück, wie viele Einträge geprüft wurden und wie viele davon tragen —
 * für den Aufrufer, der es messen will, nicht für eine Anzeige.
 */
export async function verifyStoredAttestations(): Promise<{ geprueft: number; belegt: number }> {
  const stored = rostersAsk<Array<{ contact: string; msg: string; known: string; sig: unknown }>>({ q: "stored" });
  let geprueft = 0;
  let belegt = 0;
  for (const entry of stored) {
    geprueft++;
    const ids = await verifyRosterAttestation(entry.contact, JSON.parse(entry.msg) as DeviceRosterMessage);
    // 5461: only what the stored list knew counts, and nothing when the stored
    // signature changed while the check ran — the core's (`rosters.rs`, `recheck`).
    const next = rostersAsk<string[] | null>({ q: "recheck", contact: entry.contact, ids, known: entry.known, sig: JSON.stringify(entry.sig ?? null) });
    if (next === null) continue;
    if (next.length) { belegt++; noteProven(entry.contact, next); }
    else noteProven(entry.contact, []);
  }
  return { geprueft, belegt };
}

/**
 * 1843: Wird eine Ablösung bekannt, gilt kein gemerkter Schluss mehr ungeprüft —
 * jeder abgelegte Beleg wird noch einmal durchgerechnet. Sonst trüge eine Liste,
 * die ein entferntes Gerät vor dem Bekanntwerden eingeliefert hat, bis zum
 * nächsten App-Start weiter eine Berechtigung.
 */
try {
  window.addEventListener(ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, () => { void verifyStoredAttestations(); });
} catch { /* SSR/Tests ohne window */ }

/** Bekannte Steckbriefe übernehmen, wo die neue Liste keinen neueren mitbringt. */

/** Die belegten Kennungen vergessen — test seam (2943l). */
export function clearProvenAttestations(): void {
  provenAttested.clear();
}

/**
 * 3977: Die Steckbriefe (Name, Art, Hülle, App-Version, ihr Stempel) aus den
 * gespeicherten Listen DIESER Kontakte streichen. Schlüssel, Hauptgerät-Marke
 * und Beleg bleiben — Anruf, Chat und Berechtigung hängen nur daran. `true`,
 * wenn etwas wegfiel.
 */
export function dropContactProfiles(contactDeviceIds: string[]): boolean {
  const contacts = contactDeviceIds.filter((id) => typeof id === "string" && id);
  if (!contacts.length) return false;
  return rostersAct<boolean>({ op: "dropProfiles", contacts });
}

export function removeContactRoster(contactDeviceId: string): void {
  if (!contactDeviceId) return;
  rosterRemovals.set(contactDeviceId, (rosterRemovals.get(contactDeviceId) ?? 0) + 1);
  if (!rostersAct<boolean>({ op: "remove", contact: contactDeviceId })) return;
  provenAttested.delete(contactDeviceId); // 1606m: der Schluss geht mit dem Beleg
}
