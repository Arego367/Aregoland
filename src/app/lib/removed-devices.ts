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
import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard } from "@/app/lib/core/app-core";
import { loadIdentity, requiresTouchToSign } from "@/app/auth/identity";
import { getDeviceTrust } from "@/app/auth/device-trust";
import { reportDeviceRevoked, type LockFiling } from "@/app/auth/device-revocation";

const STORAGE_KEY = localKey("aregoland_removed_devices", { travels: "pot", pot: "removed_device" });
const POT_REMOVED_DEVICE = definePot<RemovedDeviceNote>("removed_device");

/** Feuert nach jeder Änderung (lokal wie über den Abgleich) — die Liste hängt daran. */
export const REMOVED_DEVICES_CHANGED_EVENT = "aregoland-removed-devices-changed";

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
   * 6931: fehlt das Feld, kennt das Gerät keine Sperre (ein Nest).
   */
  lockSignalSent?: boolean;
  /**
   * 1843r: Lief beim Entfernen auch der Wechsel des Konto-Schlüssels? Nur dann
   * sagt die Notiz, dass sich das Gerät nicht mehr als das Konto ausweisen kann
   * (**S7**). Fehlt das Feld (anderer Weg, ältere Fassung), sagt sie es nicht.
   */
  keyRotated?: boolean;
}

/**
 * 4455b: the list and its rules (14 days, newest first, the sweep on reading,
 * the shelf of a refused write) run in the core's account card (part
 * `deviceNotes`, start module, `core/src/cards/account/device_notes.rs`).
 * Here: the change event and the spreading to the own devices.
 */
function notesAct<R>(action: Record<string, unknown>): R {
  return actCard<R>(CoreCard.Account, { deviceNotes: action });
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
 * weggeräumt — nur lokal, NICHT über den Abgleich: jedes Gerät rechnet
 * dieselbe Frist selbst aus.
 */
export function getRemovedDeviceNotes(): RemovedDeviceNote[] {
  const out = notesAct<{ notes: string; swept: boolean }>({ op: "read", list: "removed" });
  if (out.swept) emitChanged();
  return JSON.parse(out.notes) as RemovedDeviceNote[];
}

/** Notiz anlegen und an die eigenen weiteren Geräte verteilen. */
export function noteDeviceRemoved(deviceId: string, name: string, lockSignalSent: boolean | undefined, keyRotated = false): void {
  if (!deviceId) return;
  // Erst ablegen, dann an die eigenen Geraete spiegeln (1409f): nicht abgelegt
  // ⇒ nichts hinaus. Das Ereignis feuert trotzdem — seine Hoerer lesen nach.
  const out = notesAct<{ note: string | null; stored: boolean }>({ op: "note", list: "removed", device: deviceId, name, lock: lockSignalSent, rotated: keyRotated });
  emitChanged();
  if (!out.stored || out.note === null) return;
  syncUpsert(POT_REMOVED_DEVICE, JSON.parse(out.note) as RemovedDeviceNote);
}

/** How this device signs — confirmed at all, and with a fingerprint each time? */
export interface LockSigner { trusted: boolean; touch: boolean }

function ownSigner(): LockSigner {
  const me = loadIdentity();
  return { trusted: getDeviceTrust() && !!me?.publicKeyJwk, touch: requiresTouchToSign(me) };
}

/**
 * How a missing lock still gets to the server from this device: `self` — filed
 * without asking (`storeOpenLocks`); `touch` — by the button, with one
 * fingerprint (6931e); `null` — not from here, or none is missing.
 */
export type LockWay = "self" | "touch" | null;
export function lockWayOf(note: Pick<RemovedDeviceNote, "id" | "lockSignalSent">, signer: LockSigner = ownSigner()): LockWay {
  if (note.lockSignalSent !== false || !signer.trusted || refusedLocks.has(note.id)) return null;
  return signer.touch ? "touch" : "self";
}

/** 6931: the sentence of a note about the lock. */
export function removedNoteLockKey(note: Pick<RemovedDeviceNote, "lockSignalSent">, way: LockWay): string {
  if (note.lockSignalSent === undefined) return "settings.deviceRemovedNoteNoLock";
  if (note.lockSignalSent) return "settings.deviceRemovedNoteDesc";
  return way === "self" ? "settings.deviceRemovedNoteLockPending"
    : way === "touch" ? "settings.deviceRemovedNoteLockTouch"
      : "settings.deviceRemovedNoteLockMissing";
}

const OPEN_LOCK_GAP_MS = 60_000;
let openLocksAt = 0;
/** Refused for good in this run of the app — asking again changes nothing. */
const refusedLocks = new Set<string>();

/**
 * Files the missing lock of one note and puts the note right by the answer. A
 * note dismissed or settled by another own device meanwhile is left as it is.
 */
export async function fileOpenLock(deviceId: string, file: (id: string) => Promise<LockFiling> = reportDeviceRevoked): Promise<LockFiling> {
  const filed = await file(deviceId);
  if (filed === "stored" || filed === "foreign") {
    const open = getRemovedDeviceNotes().find((x) => x.id === deviceId && x.lockSignalSent === false);
    if (open) noteDeviceRemoved(open.id, open.name, filed === "stored" ? true : undefined, open.keyRotated);
  } else if (filed === "refused") {
    refusedLocks.add(deviceId);
    emitChanged(); // the note no longer says that the lock still comes
  }
  return filed;
}

/**
 * 6931: files the locks still missing. The removal could not hand the lock to
 * the server; the device has left the list by then, so nobody can remove it
 * again. The server takes the lock up to 14 days after the unlink, as long as
 * the note stands. Runs at the contact moments of `use-device-revocation-watch`,
 * on every own device that signs without a touch. A note the server knows no
 * removed device for is about a Nest (before 6931 noted as „lock missing").
 */
export async function storeOpenLocks(opts: { force?: boolean } = {}): Promise<void> {
  if (!opts.force && Date.now() - openLocksAt < OPEN_LOCK_GAP_MS) return;
  const signer = ownSigner();
  if (!signer.trusted || signer.touch) return;
  const open = getRemovedDeviceNotes().filter((n) => lockWayOf(n, signer) === "self");
  if (!open.length) return;
  openLocksAt = Date.now();
  for (const n of open) {
    const filed = await fileOpenLock(n.id);
    if (filed === "offline" || filed === "unsigned") return;
  }
}

/**
 * Notiz wegklicken („verstanden"). Läuft über den Abgleich, damit sie nicht auf
 * dem nächsten Gerät wieder aufpoppt, nachdem sie hier weg ist.
 */
export function dismissRemovedDeviceNote(deviceId: string): void {
  // Nicht abgelegt ⇒ die Notiz steht noch: dann darf auch keine Loesch-Notiz
  // hinausgehen, sonst waere sie hier da und ueberall sonst weg (1409f).
  const out = notesAct<{ stored: boolean }>({ op: "dismiss", list: "removed", device: deviceId });
  emitChanged();
  if (!out.stored) return;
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
