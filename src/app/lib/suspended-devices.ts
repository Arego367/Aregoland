/**
 * Stillgelegte Geräte — die sichtbare Spur (Aufgabe 1159, S6).
 *
 * Wer aus der Ferne ein Gerät stilllegt, tut das oft in Eile und selten am
 * Gerät, an dem er morgen sitzt. Ohne Notiz wäre es ein stiller Zustandswechsel:
 * Das stillgelegte Gerät steht weiter in der Liste (es ist ja im Konto), sieht
 * dort aus wie jedes andere — und auf einem dritten Gerät weiß niemand, dass es
 * gerade nichts tut. Genau das schließt S6 aus.
 *
 * Aufbau bewusst wie `removed-devices.ts` (Aufgabe 1029): dieselbe Frist,
 * dieselbe Sync-Mechanik, dasselbe Wegklicken. Aber ein EIGENER Topf, kein
 * `kind`-Feld am bestehenden: ein Gerät, das den neuen Wert noch nicht kennt,
 * läse eine Stilllegungs-Notiz sonst als „entfernt" vor — also als etwas
 * Endgültiges, das nicht passiert ist. Einen unbekannten Topf ignoriert es
 * dagegen einfach.
 *
 * Was NICHT drinsteht, und warum: ob das Gerät noch stillgelegt IST.
 * Aufgesperrt wird ausschließlich vor Ort, ohne Netz und ohne Server — dieses
 * Gerät hier erfährt davon nichts und darf es darum auch nicht behaupten (S7).
 * Die Notiz sagt, was passiert ist, nicht was gerade gilt; der Text daneben
 * benennt das.
 *
 * Speicher (localStorage): aregoland_suspended_devices
 */

import { registerJsonArrayPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard } from "@/app/lib/core/app-core";

const STORAGE_KEY = localKey("aregoland_suspended_devices", { travels: "pot", pot: "suspended_device" });
const POT_SUSPENDED_DEVICE = definePot<SuspendedDeviceNote>("suspended_device");

/** Feuert nach jeder Änderung (lokal wie über den Abgleich) — die Liste hängt daran. */
export const SUSPENDED_DEVICES_CHANGED_EVENT = "aregoland-suspended-devices-changed";

export interface SuspendedDeviceNote {
  /** Kennung des stillgelegten Geräts. */
  id: string;
  /** Zuletzt bekannter Anzeigename — sonst stünde da nur eine Hex-Kennung. */
  name: string;
  /** Wann stillgelegt (ISO). Zugleich das Feld, an dem der Abgleich ordnet. */
  updatedAt: string;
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
    window.dispatchEvent(new CustomEvent(SUSPENDED_DEVICES_CHANGED_EVENT));
  } catch {
    // kein window (SSR/Test) — egal.
  }
}

/**
 * Die noch gültigen Notizen, jüngste zuerst. Abgelaufene werden beim Lesen
 * weggeräumt — nur lokal, NICHT über den Abgleich: jedes Gerät rechnet
 * dieselbe Frist selbst aus.
 */
export function getSuspendedDeviceNotes(): SuspendedDeviceNote[] {
  const out = notesAct<{ notes: string; swept: boolean }>({ op: "read", list: "suspended" });
  if (out.swept) emitChanged();
  return JSON.parse(out.notes) as SuspendedDeviceNote[];
}

/** Notiz anlegen und an die eigenen weiteren Geräte verteilen. */
export function noteDeviceSuspended(deviceId: string, name: string): void {
  if (!deviceId) return;
  // Erst ablegen, dann an die eigenen Geraete spiegeln (1409f): nicht abgelegt
  // ⇒ nichts hinaus. Das Ereignis feuert trotzdem — seine Hoerer lesen nach.
  const out = notesAct<{ note: string | null; stored: boolean }>({ op: "note", list: "suspended", device: deviceId, name });
  emitChanged();
  if (!out.stored || out.note === null) return;
  syncUpsert(POT_SUSPENDED_DEVICE, JSON.parse(out.note) as SuspendedDeviceNote);
}

/**
 * Notiz wegklicken („verstanden"). Läuft über den Abgleich, damit sie nicht auf
 * dem nächsten Gerät wieder aufpoppt, nachdem sie hier weg ist.
 */
export function dismissSuspendedDeviceNote(deviceId: string): void {
  // Nicht abgelegt ⇒ die Notiz steht noch: dann darf auch keine Loesch-Notiz
  // hinausgehen, sonst waere sie hier da und ueberall sonst weg (1409f).
  const out = notesAct<{ stored: boolean }>({ op: "dismiss", list: "suspended", device: deviceId });
  emitChanged();
  if (!out.stored) return;
  syncRemove(POT_SUSPENDED_DEVICE, deviceId);
}

/**
 * Am gemeinsamen Daten-Verteiler registrieren, damit die Notiz P2P zu den
 * eigenen weiteren Geräten reist. Idempotent; einmal beim App-Start aufgerufen.
 */
export function initSuspendedDeviceSync(): void {
  registerJsonArrayPot<SuspendedDeviceNote>({
    pot: POT_SUSPENDED_DEVICE,
    storageKey: STORAGE_KEY,
    changeEvents: [SUSPENDED_DEVICES_CHANGED_EVENT],
  });
}
