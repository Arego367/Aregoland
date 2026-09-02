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
 * trägt, steht als {@link StoredRoster.attested} neben der Liste. Eine Liste
 * ohne Beweis wird unverändert angenommen und benutzt — sie trägt nur keine
 * Berechtigung.
 */

import { deriveDeviceIdFromJwk } from "@/app/auth/crypto";
import { verifyRosterAttestation } from "@/app/lib/roster-attestation";
import type { DeviceRosterMessage } from "@/app/lib/p2p-manager";
import { sanitizeDeviceProfile } from "@/app/lib/device-profile";
import type { AccountDevice } from "@/app/lib/account-devices";
import { writeLocal } from "@/app/lib/local-store";

const STORE_KEY = "aregoland_contact_device_rosters";

interface StoredRoster {
  devices: AccountDevice[];
  updatedAt: string; // ISO — LWW gegen ältere Empfänge
  /**
   * 1500: Die Geräte-Kennungen, die diese Liste BELEGT statt nur behauptet —
   * geprüft in `roster-attestation::verifyRosterAttestation`. Fehlt das Feld
   * oder ist es leer, ist die Liste eine Behauptung: sie gilt weiter für
   * Anzeige, Anruf und Chat, aber sie trägt keine Berechtigung
   * ({@link person-identity} `provenOnly`).
   *
   * Eine TEILMENGE der Geräte, nicht ein Ja/Nein für die ganze Liste: ein
   * einzelnes Geschwister ohne Konto-Beglaubigung soll den Beweis für die
   * übrigen nicht kosten.
   */
  attested?: string[];
}

type RosterStore = Record<string, StoredRoster>;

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
 * ({@link StoredRoster.attested}) — die Fassung für eine Empfänger-Liste.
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
  const attested = Array.isArray(entry.attested) ? entry.attested : [];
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
    if (entry.devices.some((d) => d.deviceId === deviceId)) return contactDeviceId;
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
    // 1500: leer = die Liste behauptet nur. Bestand ohne das Feld liest sich
    // damit genau wie eine unbeglaubigte Liste — kein Formatwechsel (S15).
    attestedIds: Array.isArray(entry.attested) ? entry.attested : [],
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
      if (await deriveDeviceIdFromJwk(d.publicKeyJwk) === d.deviceId) {
        out.push({
          deviceId: d.deviceId,
          publicKeyJwk: d.publicKeyJwk,
          isMain: d.isMain === true,
          updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : updatedAtFallback(),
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
  const store = loadStore();
  const existing = store[contactDeviceId];
  if (existing && Date.parse(existing.updatedAt) >= Date.parse(updatedAt)) {
    return upgradeAttestation(store, contactDeviceId, existing, updatedAt, attestedIds);
  }

  const verified = await keepSelfCertified(devices, withProfiles);
  if (!verified.length) return false;
  const known = new Set(verified.map((d) => d.deviceId));
  store[contactDeviceId] = {
    devices: keepNewerProfiles(verified, existing?.devices ?? []),
    updatedAt,
    // Nur Kennungen, die auch wirklich in der abgelegten Liste stehen — sonst
    // stünde im Beweis ein Gerät, das die Selbst-Zertifizierung nicht bestanden
    // hat.
    ...(attestedIds.length ? { attested: attestedIds.filter((id) => known.has(id)) } : {}),
  };
  saveStore(store);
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
): boolean {
  if (!attestedIds.length) return false;
  if (Date.parse(existing.updatedAt) !== Date.parse(updatedAt)) return false;
  const known = new Set(existing.devices.map((d) => d.deviceId));
  const next = attestedIds.filter((id) => known.has(id));
  if (!next.length) return false;
  const before = existing.attested ?? [];
  if (before.length === next.length && next.every((id) => before.includes(id))) return false;
  store[contactDeviceId] = { ...existing, attested: next };
  saveStore(store);
  return true;
}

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

/** Entfernt die geteilte Liste EINES Kontakts — mit dem Kontakt zu entfernen. */
export function removeContactRoster(contactDeviceId: string): void {
  if (!contactDeviceId) return;
  const store = loadStore();
  if (!(contactDeviceId in store)) return;
  delete store[contactDeviceId];
  saveStore(store);
}

/** Löscht alle geteilten Kontakt-Geräte-Listen — beim vollständigen Account-Reset. */
export function deleteContactDeviceRosters(): void {
  localStorage.removeItem(STORE_KEY);
}
