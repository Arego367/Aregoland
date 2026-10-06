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
import { sanitizeDeviceProfile, FUTURE_STAMP_SLACK_MS } from "@/app/lib/device-profile";
import type { AccountDevice } from "@/app/lib/account-devices";
import { writeLocal, localKey } from "@/app/lib/local-store";
import { ACCOUNT_KEY_LINEAGE_CHANGED_EVENT } from "@/app/lib/account-key-lineage";

const STORE_KEY = localKey("aregoland_contact_device_rosters", {
  travels: "sender",
  how: "Geräte-Listen, die ein Kontakt über die Leitung an jedes meiner Geräte teilt.",
});

interface StoredRoster {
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

type RosterStore = Record<string, StoredRoster>;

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
/** 2943: So viele Geräte nimmt eine geteilte Liste höchstens an — ein Konto hat eine Handvoll. */
const MAX_ROSTER_DEVICES = 32;

function loadStore(): RosterStore {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as RosterStore) : {};
  } catch {
    return {};
  }
}

function saveStore(store: RosterStore): void {
  writeLocal(STORE_KEY, JSON.stringify(store));
}

/**
 * Die geteilten Geräte eines Kontakts (über seine bekannte Geräte-ID). Leeres
 * Array, wenn der Kontakt (noch) keine Liste geteilt hat.
 */
export function getContactDevices(contactDeviceId: string): AccountDevice[] {
  if (!contactDeviceId) return [];
  return loadStore()[contactDeviceId]?.devices ?? [];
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
  if (!contactDeviceId) return [];
  const entry = loadStore()[contactDeviceId];
  if (!entry) return [];
  const attested = provenAttested.get(contactDeviceId) ?? [];
  if (attested.length === 0) return [];
  return (entry.devices ?? []).filter((d) => !!d?.deviceId && attested.includes(d.deviceId));
}

/**
 * Findet den Kontakt-Schlüssel (bekannte Geräte-ID), zu dessen geteilter Liste die
 * gegebene Geräte-ID gehört. Für die Empfangsseite in Phase 4: ein eingehender
 * Absender mit einer NICHT als Kontakt bekannten Geräte-ID wird so einem bekannten
 * Kontakt zugeordnet (es ist eines seiner weiteren Geräte). Gibt null zurück, wenn
 * keine geteilte Liste die ID enthält.
 */
export function findContactByDevice(deviceId: string): string | null {
  if (!deviceId) return null;
  const store = loadStore();
  for (const [contactDeviceId, entry] of Object.entries(store)) {
    // 2943 (H LOW 10e): only devices that carry their PROOF in this session
    // ({@link provenAttested}). The raw list is what the contact wrote into it:
    // contact M listing Z's device id would otherwise file Z's messages, names
    // and history-restore rights under M. Before `verifyStoredAttestations()`
    // has run (start window) a second device simply maps to nobody — the
    // callers then keep the transport room / ask the direct contact lists.
    const attested = provenAttested.get(contactDeviceId);
    if (!attested?.includes(deviceId)) continue;
    if ((entry.devices ?? []).some((d) => d?.deviceId === deviceId)) return contactDeviceId;
  }
  return null;
}

/**
 * Alle gespeicherten Kontakt-Geräte-Listen — je Eintrag die bekannte Geräte-ID des
 * Kontakts (Schlüssel) plus die von ihm geteilte Geräte-Liste. Grundlage für die
 * Personen-Gruppierung ({@link person-identity}, Aufgabe 538): so lassen sich alle
 * Geräte EINER Person über alle Listen hinweg zu EINER Person zusammenführen.
 */
export function getAllContactRosters(): Array<{ knownDeviceId: string; devices: AccountDevice[]; attestedIds: string[] }> {
  return Object.entries(loadStore()).map(([knownDeviceId, entry]) => ({
    knownDeviceId,
    devices: entry.devices,
    // 1606m: aus dem FLÜCHTIGEN Topf, nicht von der Platte. Was dort steht, hat
    // die Prüfung in dieser Sitzung bestanden — ein Schluss, den jemand in den
    // Speicher geschrieben hat, kommt hier nicht mehr an.
    attestedIds: provenAttested.get(knownDeviceId) ?? [],
  }));
}

/**
 * Selbst-zertifizierte Geräte-Einträge herausfiltern (ID == Fingerabdruck).
 *
 * 941: Der Steckbrief (Name, Art, App-Version) wird gesäubert mitgenommen —
 * aber NUR, wenn `withProfiles` gesetzt ist. Der Aufrufer setzt das erst, wenn
 * die Steckbrief-Signatur aufgegangen ist ({@link device-roster-share}); sonst
 * fällt der Steckbrief weg und die Liste zeigt die neutrale Bezeichnung.
 */
async function keepSelfCertified(devices: AccountDevice[], withProfiles: boolean): Promise<AccountDevice[]> {
  const out: AccountDevice[] = [];
  for (const d of devices) {
    if (!d || !d.deviceId || !d.publicKeyJwk) continue;
    try {
      // 1949: the canonical answer, not a raw comparison of the derived string.
      if (await isKeySelfCertifying(d.deviceId, d.publicKeyJwk)) {
        if (d.sealCert) await learnSealCert(d.deviceId, d.publicKeyJwk, d.sealCert).catch(() => false);
        out.push({
          deviceId: d.deviceId,
          publicKeyJwk: d.publicKeyJwk,
          isMain: d.isMain === true,
          updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : updatedAtFallback(),
          // 1606m: Die Konto-Beglaubigung des Geräts bleibt liegen. Sie ist ein
          // Teil des Beweismaterials — ohne sie ließe sich die kanonische Form
          // beim nächsten Start nicht mehr bilden, und der Beleg wäre nicht
          // nachrechenbar. Sie ist ohnehin öffentlich (sie reist in jeder
          // geteilten Liste mit) und wird opak durchgereicht.
          ...(d.accountKeyCert ? { accountKeyCert: d.accountKeyCert } : {}),
          // 2952: opak mitgeführt, geprüft und gelernt in `learnSealCert`.
          ...(d.sealCert ? { sealCert: d.sealCert } : {}),
          ...(withProfiles ? sanitizeDeviceProfile(d) : {}),
        });
      }
    } catch { /* ungültiger Schlüssel → verwerfen */ }
  }
  return out;
}

function updatedAtFallback(): string {
  return new Date(0).toISOString();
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
  const devices = msg?.devices;
  const updatedAt = msg?.updatedAt;
  if (!contactDeviceId || !updatedAt || !Array.isArray(devices)) return false;
  // 2943: Ein Stempel weit in der Zukunft gewönne jede spätere LWW-Runde und
  // fröre die Liste ein; eine Liste mit hunderten Einträgen ist kein Konto.
  const stamp = Date.parse(updatedAt);
  if (!Number.isFinite(stamp) || stamp > Date.now() + FUTURE_STAMP_SLACK_MS) return false;
  if (devices.length > MAX_ROSTER_DEVICES) return false;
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
  // 1606m: Der Beleg selbst, damit er den Neustart überlebt — der SCHLUSS
  // dagegen wandert in den flüchtigen Topf und wird beim nächsten Start neu
  // gerechnet. Nur ein Beleg, der gerade aufgegangen ist, wird abgelegt: sonst
  // stünde Material auf der Platte, das nichts trägt.
  const attestation = attestedIds.length && msg.rosterAttestation && msg.accountKeyJwk
    ? {
      sig: msg.rosterAttestation,
      accountKeyJwk: msg.accountKeyJwk,
      ...(Array.isArray(msg.accountKeyLineage) && msg.accountKeyLineage.length ? { lineage: msg.accountKeyLineage.slice(-16) } : {}),
    }
    : undefined;
  const store = loadStore();
  const existing = store[contactDeviceId];
  if (existing && Date.parse(existing.updatedAt) >= Date.parse(updatedAt)) {
    return upgradeAttestation(store, contactDeviceId, existing, updatedAt, attestedIds, attestation);
  }

  const verified = await keepSelfCertified(devices, withProfiles);
  if (!verified.length) return false;
  // 2943: Nach dem `await` frisch lesen — ein paralleles Speichern (oder das
  // Entfernen des Kontakts) in der Zwischenzeit ginge sonst verloren bzw.
  // würde von einem älteren Stand überschrieben.
  if ((rosterRemovals.get(contactDeviceId) ?? 0) !== removalsBefore) return false;
  const freshStore = loadStore();
  const current = freshStore[contactDeviceId];
  if (current && Date.parse(current.updatedAt) >= Date.parse(updatedAt)) return false;
  const known = new Set(verified.map((d) => d.deviceId));
  freshStore[contactDeviceId] = {
    devices: keepNewerProfiles(verified, current?.devices ?? []),
    updatedAt,
    ...(attestation ? { attestation } : {}),
  };
  saveStore(freshStore);
  // Nur Kennungen, die auch wirklich in der abgelegten Liste stehen — sonst
  // stünde im Beweis ein Gerät, das die Selbst-Zertifizierung nicht bestanden
  // hat.
  noteProven(contactDeviceId, attestedIds.filter((id) => known.has(id)));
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
function upgradeAttestation(
  store: RosterStore,
  contactDeviceId: string,
  existing: StoredRoster,
  updatedAt: string,
  attestedIds: readonly string[],
  attestation: StoredRoster["attestation"],
): boolean {
  if (!attestedIds.length || !attestation) return false;
  if (Date.parse(existing.updatedAt) !== Date.parse(updatedAt)) return false;
  const known = new Set(existing.devices.map((d) => d.deviceId));
  const next = attestedIds.filter((id) => known.has(id));
  if (!next.length) return false;
  const before = provenAttested.get(contactDeviceId) ?? [];
  // 1843: Derselbe Stempel, dieselben Geräte — aber ein ANDERER Konto-Schlüssel
  // (der Kontakt hat gewechselt, seine Liste nicht). Der abgelegte Beleg lautet
  // dann auf den abgelösten Schlüssel und trüge nach dem nächsten Start nichts
  // mehr; der neue muss an seine Stelle.
  const sameKey = JSON.stringify(existing.attestation?.accountKeyJwk ?? null) === JSON.stringify(attestation.accountKeyJwk);
  if (sameKey && before.length === next.length && next.every((id) => before.includes(id))) return false;
  store[contactDeviceId] = { ...existing, attestation };
  saveStore(store);
  noteProven(contactDeviceId, next);
  return true;
}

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
  const out: string[] = [];
  for (const [contactDeviceId, entry] of Object.entries(loadStore())) {
    // Das AUSSCHLUSS-Kriterium ist der Beleg, nicht das Verschwinden des alten
    // Merkmals. Hier stand kurz eine Zeile, die `attested` beim Anheben des
    // Belegs mit wegraeumte — sie war nicht falsch, sie aenderte nur nichts:
    // gemessen (Mutant, 1650) blieb der Lauf ohne sie 3 von 3 gruen, weil ein
    // Eintrag MIT Beleg ohnehin schon hier heraus faellt. Eine Zeile, deren
    // Schaden sich nicht benennen laesst, gehoert weg.
    if (!contactDeviceId || entry?.attestation) continue;
    if (!Array.isArray(entry?.attested) || entry.attested.length === 0) continue;
    if (!entry.devices?.length) continue;
    out.push(contactDeviceId);
  }
  return out;
}

/**
 * Den geprüften Schluss verbuchen. MODUL-PRIVAT und mit Absicht: das ist die
 * einzige Zeile, die den Beweis-Index füttert, und sie wird nur von den zwei
 * Stellen gerufen, die vorher gerechnet haben.
 */
function noteProven(contactDeviceId: string, ids: readonly string[]): void {
  const before = new Set(provenAttested.get(contactDeviceId) ?? []);
  if (ids.length) provenAttested.set(contactDeviceId, [...ids]);
  else provenAttested.delete(contactDeviceId);
  // 2952: tell the running app which devices of this contact became PROVEN just
  // now — live (a list arrived) as well as at start (`verifyStoredAttestations`).
  // The app joins their pair rooms (`use-p2p-handlers`): nothing else ever
  // does, and a contact's new device would otherwise wait with its message
  // until a wakeup or a reload brought this device into that room. Only proven
  // devices are announced; a claimed one never makes this device join a room.
  const added = ids.filter((id) => !before.has(id) && id !== contactDeviceId);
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
  const store = loadStore();
  let geprueft = 0;
  let belegt = 0;
  for (const [contactDeviceId, entry] of Object.entries(store)) {
    if (!entry?.attestation) continue;
    geprueft++;
    const ids = await verifyRosterAttestation(contactDeviceId, {
      devices: entry.devices,
      updatedAt: entry.updatedAt,
      rosterAttestation: entry.attestation.sig,
      accountKeyJwk: entry.attestation.accountKeyJwk,
      ...(entry.attestation.lineage ? { accountKeyLineage: entry.attestation.lineage } : {}),
    } as DeviceRosterMessage);
    const known = new Set(entry.devices.map((d) => d.deviceId));
    const next = ids.filter((id) => known.has(id));
    // 1843: Das Nachrechnen ist asynchron. Liegt inzwischen ein ANDERER Beleg
    // unter dieser Kennung (eine neue Liste kam an, während hier gerechnet
    // wurde), hat dessen Ablage ihren Schluss selbst gezogen — der hier geprüfte
    // alte darf ihn nicht überschreiben.
    if (loadStore()[contactDeviceId]?.attestation?.sig !== entry.attestation.sig) continue;
    // 1843: Läuft das auch MITTEN in der Sitzung (eine Ablösung wurde bekannt),
    // muss ein Beleg, der nicht mehr trägt, seinen Schluss auch verlieren — beim
    // App-Start ist der Topf ohnehin leer, dort ändert die Zeile nichts.
    if (next.length) { belegt++; noteProven(contactDeviceId, next); }
    else noteProven(contactDeviceId, []);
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
function keepNewerProfiles(next: AccountDevice[], previous: AccountDevice[]): AccountDevice[] {
  if (!previous.length) return next;
  const before = new Map(previous.map((d) => [d.deviceId, d]));
  return next.map((d) => {
    const old = before.get(d.deviceId);
    if (!old?.profileAt) return d;
    const incoming = Date.parse(d.profileAt ?? "");
    if (!Number.isNaN(incoming) && incoming >= Date.parse(old.profileAt)) return d;
    return {
      deviceId: d.deviceId,
      publicKeyJwk: d.publicKeyJwk,
      isMain: d.isMain,
      updatedAt: d.updatedAt,
      ...sanitizeDeviceProfile(old),
    };
  });
}

/** Die belegten Kennungen vergessen — test seam (2943l). */
export function clearProvenAttestations(): void {
  provenAttested.clear();
}

export function removeContactRoster(contactDeviceId: string): void {
  if (!contactDeviceId) return;
  // 2943: ein gerade laufendes Speichern für diesen Kontakt darf danach nichts
  // mehr ablegen — sonst stünde nach dem Entfernen eine Geister-Liste da.
  rosterRemovals.set(contactDeviceId, (rosterRemovals.get(contactDeviceId) ?? 0) + 1);
  const store = loadStore();
  if (!(contactDeviceId in store)) return;
  delete store[contactDeviceId];
  saveStore(store);
  provenAttested.delete(contactDeviceId); // 1606m: der Schluss geht mit dem Beleg
}
