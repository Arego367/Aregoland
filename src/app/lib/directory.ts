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
import { writeLocal } from "@/app/lib/local-store";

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
  // Schreiben über `writeLocal` (1445c): ein abgelehnter Schreibvorgang wird
  // gemeldet und nachgeholt, statt still verschluckt zu werden.
  writeLocal(DISCOVERABLE_FIELDS_KEY, JSON.stringify(fields));
  // Das Ereignis feuert AUCH, wenn der Schreibvorgang abgelehnt wurde — und
  // gerade dann ist es richtig: die Einstellungs-Seite setzt den Schalter
  // vorgreifend um und liest hier neu aus dem Speicher. Ging nichts hinein,
  // springt die Anzeige auf den echten Stand zurück, statt eine Wahl zu zeigen,
  // die es nicht gibt (**P16**). Der Verteiler liest ebenfalls den Speicher
  // (`spec.read()`), schickt also nur weiter, was wirklich dasteht. Zwei
  // Empfänger also: die Einstellungs-Seite (der Schalter zeigt auf JEDEM Gerät
  // den Konto-Zustand) und der Daten-Verteiler, der die Änderung an die eigenen
  // Geräte schickt (`settings-sync.ts` meldet den Topf an).
  try { window.dispatchEvent(new Event(DISCOVERABLE_FIELDS_CHANGED_EVENT)); } catch { /* ignore */ }
}

// ── Kontoweite Feld-Freigabe (1253) ─────────────────────────────────────────
//
// Die Schalter oben lagen bis 1253 je GERÄT im lokalen Speicher. Der Schalter
// spricht aber von „dir", nicht von „diesem Gerät": wer den Spitznamen abschaltet,
// meint sein Verzeichnis, nicht eine Kopie davon. Solange die Suche eine Zeile je
// Gerät lieferte, fiel das kaum auf — beide Zeilen standen ja da. Seit die Suche
// je Konto nur noch EINE Zeile ausliefert (Card 2.4.6), entscheidet allein das
// kanonische Gerät, was sichtbar ist, und welches das ist, sagt dem Menschen
// niemand: ein abgeschaltetes Feld konnte über das andere Gerät weiter sichtbar
// bleiben. Ein Versprechen ohne Deckung (S7).
//
// Darum reist das Feld-Set jetzt zwischen den eigenen Geräten (`settings-sync.ts`,
// Topf `setting_discoverable_fields`) — dieselbe Mechanik, mit der das Profil
// selbst schon seit 483 reist (`own-profile-sync.ts`). Im Normalbetrieb gilt
// Last-Write-Wins wie bei jeder Einstellung: die zuletzt getroffene Wahl gilt
// kontoweit.

/** Das Feld-Set hat sich geändert (lokal oder von einem eigenen Gerät). */
export const DISCOVERABLE_FIELDS_CHANGED_EVENT = "aregoland-discoverable-fields-changed";

/**
 * LWW-Stempel des Feld-Sets. Steht hier statt in `settings-sync.ts`, weil die
 * Erst-Übernahme unten wissen muss, ob dieses Gerät schon einmal abgeglichen hat.
 */
export const DISCOVERABLE_FIELDS_SYNC_AT_KEY = "aregoland_app_setting_at_discoverable_fields";

const DISCOVERABLE_FIELD_NAMES: DiscoverableField[] = ["alId", "firstName", "lastName", "nickname"];

function anyFieldOn(fields: DiscoverableFields): boolean {
  return DISCOVERABLE_FIELD_NAMES.some((k) => fields[k]);
}

/**
 * Fremden Wert in die eigene Form bringen. `null`, wenn er KEIN Feld anlässt —
 * so einer wird nicht übernommen, sondern liegen gelassen.
 *
 * Zwei Rückfälle, beide bewusst nach unten statt nach oben:
 *   * NICHT über {@link loadDiscoverableFields} normalisiert — dessen Rückfall auf
 *     „alles an" ist für einen kaputten lokalen Speicher gedacht und wäre hier die
 *     falsche Richtung: ein leerer Fern-Wert schaltete alle Felder EIN.
 *   * Ein Feld, zu dem der Fern-Wert nichts sagt (fehlt oder ist kein Ja/Nein),
 *     behält den LOKALEN Stand statt der Voreinstellung. Wer nichts sagt, lockert
 *     nichts — und ein Gerät mit älterer App, das ein später hinzugekommenes Feld
 *     noch nicht kennt, schaltet es damit nicht versehentlich frei.
 */
function readIncomingFields(value: unknown): DiscoverableFields | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const fields = { ...loadDiscoverableFields() };
  for (const k of DISCOVERABLE_FIELD_NAMES) {
    if (typeof raw[k] === "boolean") fields[k] = raw[k] as boolean;
  }
  return anyFieldOn(fields) ? fields : null;
}

/** „Wenige Felder an" zuerst; bei Gleichstand die feste Feld-Reihenfolge. */
function restrictiveness(fields: DiscoverableFields): string {
  const on = DISCOVERABLE_FIELD_NAMES.map((k) => (fields[k] ? "1" : "0")).join("");
  const count = DISCOVERABLE_FIELD_NAMES.filter((k) => fields[k]).length;
  return `${count}${on}`;
}

/**
 * Zusammenführen beim ERSTEN Abgleich zweier Geräte, die ihre Schalter bisher je
 * für sich hielten: die schützendere Einstellung gewinnt feldweise. Wer ein Feld
 * auf einem seiner Geräte abgeschaltet hat, meinte es — diese Regel zeigt nie mehr
 * als vorher, nur weniger, und lockern kann der Mensch mit dem Schalter selbst.
 *
 * Sonderfall, der genau hier entsteht: Auf Gerät A ist nur die AL-ID an, auf B nur
 * der Spitzname — feldweise bliebe NICHTS an. Das darf nicht das Ergebnis sein
 * (die Oberfläche verlangt mindestens ein Feld, und `loadDiscoverableFields`
 * machte daraus beim nächsten Lesen wieder „alles an", also das Gegenteil von
 * schützend). Dann gewinnt der restriktivere der beiden Stände — nach einer
 * Regel, die BEIDE Geräte gleich ausrechnen, sonst tauschten sie ihre Stände
 * immer weiter hin und her, statt sich zu einigen.
 */
export function mergeDiscoverableFields(a: DiscoverableFields, b: DiscoverableFields): DiscoverableFields {
  const both = { ...DISCOVERABLE_FIELDS_DEFAULT };
  for (const k of DISCOVERABLE_FIELD_NAMES) both[k] = a[k] && b[k];
  if (anyFieldOn(both)) return both;
  return restrictiveness(a) <= restrictiveness(b) ? a : b;
}

/**
 * Empfangsseite des Topfes. Die Engine hat die LWW-Frage schon entschieden; hier
 * steht nur, WIE der Wert lokal ankommt.
 *
 * Beim allerersten Abgleich dieses Geräts (noch kein Stempel — die Engine setzt
 * ihn erst NACH diesem Aufruf) wird schützend zusammengeführt statt überschrieben.
 * Danach zählt der Fern-Wert wie jede andere Einstellung.
 */
export function internalApplyDiscoverableFields(value: unknown): void {
  const incoming = readIncomingFields(value);
  if (!incoming) return;
  let everSynced = false;
  try { everSynced = !!localStorage.getItem(DISCOVERABLE_FIELDS_SYNC_AT_KEY); } catch { /* ignore */ }
  saveDiscoverableFields(everSynced ? incoming : mergeDiscoverableFields(loadDiscoverableFields(), incoming));
}

/**
 * Nach einer Fern-Änderung den eigenen Verzeichnis-Eintrag neu schreiben, damit
 * das neue Feld-Set auch serverseitig gilt — sonst hielte der Server bis zum
 * nächsten Heartbeat (2 Tage) den alten Stand. Nur, wenn dieses Gerät überhaupt
 * im Verzeichnis steht.
 */
export async function republishDirectoryIfDiscoverable(): Promise<void> {
  if (localStorage.getItem(DISCOVERABLE_KEY) !== "true") return;
  const identity = loadIdentity();
  if (!identity?.deviceId) return;
  await directoryRegister(identity.deviceId, identity.displayName ?? "");
}

export async function directoryRegister(deviceId: string, displayName: string): Promise<boolean> {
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
        deviceId,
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
      writeLocal(HEARTBEAT_KEY, new Date().toISOString());
      // Aufgabe 359: POST /directory liefert die eigene AL-ID zurück — lokal spiegeln.
      try { saveAlId((await res.json())?.al_id); } catch { /* ignore */ }
    }
    return res.ok;
  } catch { return false; }
}

export async function directoryRemove(deviceId: string): Promise<boolean> {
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
      body: JSON.stringify({ deviceId, signature, timestamp, publicKeyJwk: identity.publicKeyJwk ?? null }),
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
    if (!identity?.deviceId) return;
    await directoryRegister(identity.deviceId, identity.displayName ?? "");
  } catch { /* ignore */ }
}
