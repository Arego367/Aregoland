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

import { registerJsonArrayPot, syncUpsert, syncRemove } from "@/app/lib/sync-engine";

const STORAGE_KEY = "aregoland_suspended_devices";
const POT_SUSPENDED_DEVICE = "suspended_device";

/** Feuert nach jeder Änderung (lokal wie über den Abgleich) — die Liste hängt daran. */
export const SUSPENDED_DEVICES_CHANGED_EVENT = "aregoland-suspended-devices-changed";

/**
 * Wie lange die Notiz stehen bleibt — dieselben zwei Wochen wie bei den
 * entfernten Geräten. Sie ist eine Nachricht an den Nutzer, kein Verlauf: eine
 * Liste alter Stilllegungen wäre genau das Protokoll, das wir nirgends führen
 * (R6).
 */
const KEEP_MS = 14 * 24 * 60 * 60_000;

export interface SuspendedDeviceNote {
  /** Kennung des stillgelegten Geräts. */
  id: string;
  /** Zuletzt bekannter Anzeigename — sonst stünde da nur eine Hex-Kennung. */
  name: string;
  /** Wann stillgelegt (ISO). Zugleich das Feld, an dem der Abgleich ordnet. */
  updatedAt: string;
}

function readAll(): SuspendedDeviceNote[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SuspendedDeviceNote[]) : [];
  } catch {
    return [];
  }
}

function writeAll(list: SuspendedDeviceNote[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Quota o.ä. — die Notiz ist eine Anzeige-Hilfe, kein Zustand, an dem etwas hängt.
  }
  emitChanged();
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
 * weggeräumt — kein eigener Aufräum-Takt für so etwas Kleines.
 */
export function getSuspendedDeviceNotes(): SuspendedDeviceNote[] {
  const cutoff = Date.now() - KEEP_MS;
  const all = readAll();
  const fresh = all.filter((n) => {
    const at = Date.parse(n?.updatedAt ?? "");
    return Number.isFinite(at) && at >= cutoff;
  });
  if (fresh.length !== all.length) {
    // Nur lokal wegräumen, NICHT über den Abgleich löschen: jedes Gerät rechnet
    // dieselbe Frist selbst aus.
    writeAll(fresh);
  }
  return [...fresh].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

/** Notiz anlegen und an die eigenen weiteren Geräte verteilen. */
export function noteDeviceSuspended(deviceId: string, name: string): void {
  if (!deviceId) return;
  const note: SuspendedDeviceNote = {
    id: deviceId,
    name: name || "",
    updatedAt: new Date().toISOString(),
  };
  writeAll([note, ...readAll().filter((n) => n.id !== deviceId)]);
  syncUpsert(POT_SUSPENDED_DEVICE, note);
}

/**
 * Notiz wegklicken („verstanden"). Läuft über den Abgleich, damit sie nicht auf
 * dem nächsten Gerät wieder aufpoppt, nachdem sie hier weg ist.
 */
export function dismissSuspendedDeviceNote(deviceId: string): void {
  writeAll(readAll().filter((n) => n.id !== deviceId));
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
