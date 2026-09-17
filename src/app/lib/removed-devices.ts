/**
 * Entfernte Geräte — die sichtbare Spur (Aufgabe 1029, S6).
 *
 * Wird ein Gerät aus dem Konto entfernt, verschwindet es aus der Liste. Das
 * allein ist ein stiller Zustandswechsel: Wer auf einem ANDEREN Gerät sitzt,
 * sieht nur, dass etwas nicht mehr da ist — nicht, dass jemand es entfernt hat.
 * Nichts still herabstufen (S6): Darum bleibt hier eine kurze Notiz stehen, und
 * zwar auf ALLEN verbleibenden Geräten, nicht nur auf dem, an dem gerade jemand
 * stand.
 *
 * Der Satz reist über den bestehenden Geräte-Abgleich P2P zu den eigenen
 * weiteren Geräten (`sync-engine`, `registerJsonArrayPot`) — kein Server ist
 * daran beteiligt.
 *
 * Was drinsteht: Kennung, der zuletzt bekannte Anzeigename, der Zeitpunkt und
 * ob das Sperr-Signal beim Server ankam. Der Name steht schon in der
 * Geräte-Liste, hier kommt nichts Neues dazu — nach dem Entfernen gibt es ihn
 * nur eben nirgends mehr, und „Gerät 3f9a…" wäre keine Auskunft.
 *
 * Speicher (localStorage): aregoland_removed_devices
 */

import { registerJsonArrayPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { readLocalList, writeLocal, localKey } from "@/app/lib/local-store";

const STORAGE_KEY = localKey("aregoland_removed_devices", { travels: "pot", pot: "removed_device" });
const POT_REMOVED_DEVICE = definePot<RemovedDeviceNote>("removed_device");

/** Feuert nach jeder Änderung (lokal wie über den Abgleich) — die Liste hängt daran. */
export const REMOVED_DEVICES_CHANGED_EVENT = "aregoland-removed-devices-changed";

/**
 * Wie lange die Notiz stehen bleibt. Sie ist eine Nachricht an den Nutzer, kein
 * Verlauf: Nach zwei Wochen hat jeder sie gesehen, und eine Liste alter
 * Entfernungen wäre genau das Protokoll, das wir nirgends führen (R6).
 */
const KEEP_MS = 14 * 24 * 60 * 60_000;

export interface RemovedDeviceNote {
  /** Kennung des entfernten Geräts. */
  id: string;
  /** Zuletzt bekannter Anzeigename — sonst stünde da nur eine Hex-Kennung. */
  name: string;
  /** Wann entfernt (ISO). Zugleich das Feld, an dem der Abgleich ordnet. */
  updatedAt: string;
  /**
   * Kam das Sperr-Signal beim Server an? `false` heißt: entfernt ist es, aber
   * die Sperre auf dem Gerät steht noch aus. Das gehört sichtbar dahin, statt
   * einen Zustand zu behaupten, den es nicht gibt (S6/S7).
   */
  lockSignalSent: boolean;
  /**
   * 1843r: Lief beim Entfernen auch der Wechsel des Konto-Schlüssels? Nur dann
   * sagt die Notiz, dass sich das Gerät nicht mehr als das Konto ausweisen kann
   * (**S7**). Fehlt das Feld (anderer Weg, ältere Fassung), sagt sie es nicht.
   */
  keyRotated?: boolean;
}

function readAll(): RemovedDeviceNote[] {
  // Ueber `readLocalList` (1409n) — dieselbe Sicht wie `readState` im Verteiler.
  return readLocalList<RemovedDeviceNote>(STORAGE_KEY);
}

/**
 * Ablegen — `false` heisst, die Notizen liegen NICHT so da (1409f).
 *
 * `emitChanged()` feuert trotzdem: seine Hoerer lesen mit `readAll()` nach und
 * sehen damit den wahren Bestand.
 */
function writeAll(list: RemovedDeviceNote[]): boolean {
  const written = writeLocal(STORAGE_KEY, JSON.stringify(list));
  emitChanged();
  return written;
}

function emitChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(REMOVED_DEVICES_CHANGED_EVENT));
  } catch {
    // kein window (SSR/Test) — egal.
  }
}

/**
 * Die noch gültigen Notizen, jüngste zuerst. Abgelaufene werden beim Lesen
 * weggeräumt — kein eigener Aufräum-Takt für so etwas Kleines.
 */
export function getRemovedDeviceNotes(): RemovedDeviceNote[] {
  const cutoff = Date.now() - KEEP_MS;
  const all = readAll();
  const fresh = all.filter((n) => {
    const at = Date.parse(n?.updatedAt ?? "");
    return Number.isFinite(at) && at >= cutoff;
  });
  if (fresh.length !== all.length) {
    // Nur lokal wegräumen, NICHT über den Abgleich löschen: jedes Gerät rechnet
    // dieselbe Frist selbst aus. Ein synchronisiertes Löschen würde nur eine
    // Lösch-Notiz durch die Gegend schicken, die überall ohnehin fällig ist.
    writeAll(fresh);
  }
  return [...fresh].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

/** Notiz anlegen und an die eigenen weiteren Geräte verteilen. */
export function noteDeviceRemoved(deviceId: string, name: string, lockSignalSent: boolean, keyRotated = false): void {
  if (!deviceId) return;
  const note: RemovedDeviceNote = {
    id: deviceId,
    name: name || "",
    updatedAt: new Date().toISOString(),
    lockSignalSent,
    ...(keyRotated ? { keyRotated: true } : {}),
  };
  // Erst ablegen, dann an die eigenen Geraete spiegeln (1409f).
  if (!writeAll([note, ...readAll().filter((n) => n.id !== deviceId)])) return;
  syncUpsert(POT_REMOVED_DEVICE, note);
}

/**
 * Notiz wegklicken („verstanden"). Läuft über den Abgleich, damit sie nicht auf
 * dem nächsten Gerät wieder aufpoppt, nachdem sie hier weg ist.
 */
export function dismissRemovedDeviceNote(deviceId: string): void {
  // Nicht abgelegt ⇒ die Notiz steht noch: dann darf auch keine Loesch-Notiz
  // hinausgehen, sonst waere sie hier da und ueberall sonst weg (1409f).
  if (!writeAll(readAll().filter((n) => n.id !== deviceId))) return;
  syncRemove(POT_REMOVED_DEVICE, deviceId);
}

/**
 * Am gemeinsamen Daten-Verteiler registrieren, damit die Notiz P2P zu den
 * eigenen weiteren Geräten reist (Resurrection-Schutz + Last-Write-Wins zentral
 * in `sync-engine`). Idempotent; einmal beim App-Start aufgerufen.
 */
export function initRemovedDeviceSync(): void {
  registerJsonArrayPot<RemovedDeviceNote>({
    pot: POT_REMOVED_DEVICE,
    storageKey: STORAGE_KEY,
    changeEvents: [REMOVED_DEVICES_CHANGED_EVENT],
  });
}
