// Verzeichnis-Registrierung („Öffentlich auffindbar") — gemeinsam genutzt von
// der Menschen-Einstellungsseite (MenschenSettingsTab) und dem Heartbeat im
// Inbox-Listener.
//
// Aufgabe 358g: Der Server löscht Verzeichnis-Einträge nach 3 Tagen Inaktivität
// (server.js, directoryCutoff). Bisher wurde der Eintrag NUR beim Umlegen des
// Schalters geschrieben und nie aufgefrischt — nach 3 Tagen war man wieder
// unsichtbar, obwohl der Schalter lokal noch auf „an" stand. Darum re-registriert
// `maybeDirectoryHeartbeat` solange der Schalter an ist, vor dem Cutoff erneut
// (analog zum Invite-Heartbeat in use-inbox-listener).
import { loadIdentity, signDirectoryRegistration, signDirectoryRemoval, saveAlId } from "@/app/auth/identity";

export const DISCOVERABLE_KEY = "aregoland_discoverable";
const HEARTBEAT_KEY = "aregoland_directory_last_heartbeat";
// 2 Tage — sicher vor dem 3-Tage-Cutoff des Servers.
const HEARTBEAT_INTERVAL_MS = 2 * 24 * 60 * 60 * 1000;

// 367b/367e: Auffindbarkeit pro Feld. Der Nutzer gibt jedes Feld einzeln frei;
// der Server hält nur, was hier auf `true` steht (Grundsatz „Server nur, was
// nötig"). Regel: mindestens EIN Feld muss an sein — wer gar nicht auffindbar
// sein will, nutzt den Master-Schalter DISCOVERABLE_KEY (= DELETE /directory).
//   - firstName/lastName/nickname: aus = leerer Wert an POST /directory, der
//     Server speichert nichts und die Suche liefert das Feld nicht.
//   - alId (367d, Variante A): aus = nur die kurze öffentliche AL-ID wird in der
//     Suche ausgeblendet (showAlId=false → GET /directory liefert al_id=null).
//     Die lange Aregoland-ID (Adresse) läuft weiter, man bleibt über „Anfrage"
//     erreichbar.
export const DISCOVERABLE_FIELDS_KEY = "aregoland_discoverable_fields";
export type DiscoverableField = "alId" | "firstName" | "lastName" | "nickname";
export interface DiscoverableFields {
  alId: boolean;
  firstName: boolean;
  lastName: boolean;
  nickname: boolean;
}
const DISCOVERABLE_FIELDS_DEFAULT: DiscoverableFields = { alId: true, firstName: true, lastName: true, nickname: true };

export function loadDiscoverableFields(): DiscoverableFields {
  try {
    const raw = JSON.parse(localStorage.getItem(DISCOVERABLE_FIELDS_KEY) ?? "{}");
    const merged = { ...DISCOVERABLE_FIELDS_DEFAULT, ...raw };
    // Regel absichern: nie alle aus (z.B. manipulierter Storage) — sonst wäre der
    // Eintrag leer. Fällt auf den Default zurück, wenn nichts an ist.
    if (!merged.alId && !merged.firstName && !merged.lastName && !merged.nickname) return DISCOVERABLE_FIELDS_DEFAULT;
    return merged;
  } catch {
    return DISCOVERABLE_FIELDS_DEFAULT;
  }
}

export function saveDiscoverableFields(fields: DiscoverableFields): void {
  try { localStorage.setItem(DISCOVERABLE_FIELDS_KEY, JSON.stringify(fields)); } catch { /* ignore */ }
}

export async function directoryRegister(aregolandId: string, displayName: string): Promise<boolean> {
  try {
    const profile = JSON.parse(localStorage.getItem("aregoland_profile") ?? "{}");
    const identity = loadIdentity();
    if (!identity) return false;
    // Aufgabe 282: Eintrag mit Eigentümer-Nachweis signieren — der Server lehnt
    // unsignierte/fremde Verzeichnis-Einträge sonst ab (Identitäts-Übernahme).
    const { signature, timestamp } = await signDirectoryRegistration(identity);
    // 367e: Pro-Feld-Freigabe — nur die freigegebenen Felder gehen an den Server.
    const fields = loadDiscoverableFields();
    const res = await fetch("/directory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aregolandId,
        displayName,
        firstName: fields.firstName ? (profile.firstName ?? "") : "",
        lastName: fields.lastName ? (profile.lastName ?? "") : "",
        nickname: fields.nickname ? (profile.nickname ?? "") : "",
        showAlId: fields.alId,
        publicKeyJwk: identity.publicKeyJwk ?? null,
        signature,
        timestamp,
      }),
    });
    if (res.ok) {
      localStorage.setItem(HEARTBEAT_KEY, new Date().toISOString());
      // Aufgabe 359: POST /directory liefert die eigene AL-ID zurück — lokal spiegeln.
      try { saveAlId((await res.json())?.al_id); } catch { /* ignore */ }
    }
    return res.ok;
  } catch { return false; }
}

export async function directoryRemove(aregolandId: string): Promise<boolean> {
  try {
    // Aufgabe 366l: Löschung mit Eigentümer-Nachweis signieren — der Server lehnt
    // unsignierte/fremde DELETE /directory sonst ab (sonst könnte jeder einen
    // fremden Eintrag aus dem Verzeichnis löschen).
    const identity = loadIdentity();
    if (!identity) return false;
    const { signature, timestamp } = await signDirectoryRemoval(identity);
    const res = await fetch("/directory", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aregolandId, signature, timestamp, publicKeyJwk: identity.publicKeyJwk ?? null }),
    });
    if (res.ok) localStorage.removeItem(HEARTBEAT_KEY);
    return res.ok;
  } catch { return false; }
}

// Frischt den Verzeichnis-Eintrag auf, solange „Öffentlich auffindbar" an ist und
// die letzte Auffrischung älter als das Intervall ist. No-op, wenn der Schalter
// aus ist oder erst kürzlich aufgefrischt wurde. Wird periodisch vom Inbox-
// Listener aufgerufen.
export async function maybeDirectoryHeartbeat(): Promise<void> {
  try {
    if (localStorage.getItem(DISCOVERABLE_KEY) !== "true") return;
    const last = localStorage.getItem(HEARTBEAT_KEY);
    if (last && Date.now() - new Date(last).getTime() < HEARTBEAT_INTERVAL_MS) return;
    const identity = loadIdentity();
    if (!identity?.aregolandId) return;
    await directoryRegister(identity.aregolandId, identity.displayName ?? "");
  } catch { /* ignore */ }
}
