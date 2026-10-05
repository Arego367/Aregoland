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
import { loadIdentity, signDirectoryRegistration, signDirectoryRemoval, saveAlId, requiresTouchToSign } from "@/app/auth/identity";
import { isDeviceId } from "@/app/auth/crypto";
import { writeLocal, readLocal, dropLocal, localKey } from "@/app/lib/local-store";

/**
 * Der Hauptschalter „Öffentlich auffindbar".
 *
 * **Er reist zwischen den eigenen Geräten (1685).** Bis dahin lag er je Gerät,
 * und die Suche liefert je Konto EINE Zeile: wer auf dem Handy „nicht
 * auffindbar" wählte, blieb über die Verzeichnis-Zeile des Tablets weiter zu
 * finden, das auf dem alten Stand stand. Ein Schutz, der nur auf einem Gerät
 * gilt, ist keiner — und stehen bliebe dabei der freiere Zustand (**P16**).
 * Der Topf `setting_discoverable` steht in `settings-sync.ts`; wie ein
 * Fern-Wert ankommt, steht unten bei {@link internalApplyDiscoverable}.
 */
export const DISCOVERABLE_KEY = localKey("aregoland_discoverable", { travels: "pot", pot: "setting_discoverable" });

/** Der Hauptschalter hat sich geändert (lokal oder von einem eigenen Gerät). */
export const DISCOVERABLE_CHANGED_EVENT = "aregoland-discoverable-changed";

/** Änderungs-Stempel des Hauptschalters; zeigt zugleich, ob dieses Gerät schon abgeglichen hat. */
export const DISCOVERABLE_SYNC_AT_KEY = localKey("aregoland_app_setting_at_discoverable", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/** Der Schalter, wie er hier liegt — `null`: auf diesem Gerät nie gesetzt. */
export function readDiscoverableSetting(): boolean | null {
  const raw = readLocal(DISCOVERABLE_KEY);
  return raw === "true" ? true : raw === "false" ? false : null;
}

/**
 * Den Schalter ablegen und es sagen. Das Ereignis ist zugleich der Auslöser für
 * den Verteiler — ohne es bliebe die Änderung auf diesem Gerät.
 */
export function setDiscoverableLocal(on: boolean): boolean {
  const ok = writeLocal(DISCOVERABLE_KEY, String(on));
  try { window.dispatchEvent(new Event(DISCOVERABLE_CHANGED_EVENT)); } catch { /* SSR */ }
  return ok;
}

/**
 * Empfangsseite des Topfes `setting_discoverable`.
 *
 * Beim ERSTEN Abgleich dieses Geräts (noch kein Stempel) gewinnt der schützende
 * Stand: war der Schalter auf irgendeinem der beiden Geräte aus, bleibt er aus.
 * Beide Geräte hielten ihn bis hierher je für sich, und keiner der beiden Stände
 * ist „neuer" — ohne diese Regel tauschten sie beim ersten Treffen ihre Werte,
 * und wer ihn aus hatte, stünde plötzlich im Verzeichnis. Danach gilt der
 * zuletzt gesetzte Wert wie bei jeder Einstellung. Dieselbe Regel wie beim
 * Feld-Set darunter ({@link internalApplyDiscoverableFields}).
 *
 * Und „auffindbar" gibt es nur zusammen mit „Anfragen erlaubt" (470): steht
 * hier die Sperre, bleibt der Schalter aus, statt einen Zustand herzustellen,
 * den die Einstellungs-Seite nie zuließe.
 */
export function internalApplyDiscoverable(value: unknown): void {
  if (typeof value !== "boolean") return;
  const everSynced = !!readLocal(DISCOVERABLE_SYNC_AT_KEY);
  const local = readDiscoverableSetting();
  let next = everSynced ? value : (local === false ? false : value);
  if (next && readLocal(CONTACT_REQUEST_POLICY_KEY_NAME) === "block") next = false;
  if (next === local) return;
  setDiscoverableLocal(next);
}

/**
 * Die eigene Verzeichnis-Zeile DIESES Geräts an den Schalter angleichen — nach
 * einer Fern-Änderung. Ist er aus, geht die Zeile weg; ist er an, wird sie
 * geschrieben. Scheitert das Entfernen (kein Netz), holt es der nächste
 * {@link maybeDirectoryHeartbeat} nach.
 */
export async function reconcileDirectoryWithSwitch(): Promise<void> {
  const identity = loadIdentity();
  if (!identity?.deviceId) return;
  if (readDiscoverableSetting() === true) await directoryRegister(identity.deviceId);
  else await directoryRemove(identity.deviceId);
}

/**
 * Name des Schlüssels der Anfragen-Sperre, als Text. Bewusst kein Import aus
 * `contact-request-policy.ts`: die Datei zieht diese hier (die Sperre schaltet
 * „auffindbar" mit ab), und ein Kreis-Import wäre die teurere Lösung für einen
 * Lesezugriff.
 */
const CONTACT_REQUEST_POLICY_KEY_NAME = "aregoland_contact_request_policy";
const HEARTBEAT_KEY = localKey("aregoland_directory_last_heartbeat", {
  stays: "transport",
  why: "Wann DIESES Gerät seine Verzeichnis-Zeile zuletzt aufgefrischt hat.",
});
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
export const DISCOVERABLE_FIELDS_KEY = localKey("aregoland_discoverable_fields", { travels: "pot", pot: "setting_discoverable_fields" });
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
export const DISCOVERABLE_FIELDS_SYNC_AT_KEY = localKey("aregoland_app_setting_at_discoverable_fields", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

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
  await directoryRegister(identity.deviceId);
}

/**
 * 2941d: Die Namen, die die Verzeichnis-Zeile trägt — NUR aus freigegebenen
 * Feldern. Bis hierher ging `displayName` (der volle „Vorname Nachname" aus der
 * Identität) IMMER mit, auch wenn Vor- und Nachname abgeschaltet waren: der
 * Server legte ihn in `display_name` ab, die Suche fand und lieferte ihn, und
 * `/directory/name` gab ihn jedem, der die Kennung kannte. Ein Schalter, der
 * nur die halbe Wahrheit abschaltet, ist keiner (**S7**).
 *
 * Woher Vor-/Nachname kommen, wenn das Profil sie noch nie gespeichert hat: aus
 * dem Anzeigenamen der Identität, genau so geteilt, wie die Profil-Seite ihn
 * anzeigt (`ProfileScreen` → `defaultProfile`). Sonst wäre, wer seinen Namen nur
 * beim Einstieg eingetippt hat, in der Suche plötzlich namenlos. Ein im Profil
 * gespeicherter Wert (auch ein leerer) gilt dagegen immer — wer seinen Namen
 * gelöscht hat, meinte es.
 *
 * `displayName` ist Vor- und Nachname, soweit freigegeben — der Spitzname kommt
 * NICHT hinein, der steht in seinem eigenen Feld.
 */
export function directoryNameFields(
  profile: unknown,
  identityDisplayName: string,
  fields: DiscoverableFields,
): { displayName: string; firstName: string; lastName: string; nickname: string } {
  const p = (profile && typeof profile === "object" ? profile : {}) as Record<string, unknown>;
  const rawName = (identityDisplayName ?? "").trim();
  const parts = rawName && !isDeviceId(rawName) ? rawName.split(" ") : [];
  const first = typeof p.firstName === "string" ? p.firstName : (parts[0] ?? "");
  const last = typeof p.lastName === "string" ? p.lastName : parts.slice(1).join(" ");
  const nick = typeof p.nickname === "string" ? p.nickname : "";
  const firstName = fields.firstName ? first.trim() : "";
  const lastName = fields.lastName ? last.trim() : "";
  const nickname = fields.nickname ? nick.trim() : "";
  return { displayName: [firstName, lastName].filter(Boolean).join(" "), firstName, lastName, nickname };
}

/**
 * 2941d: Die Verzeichnis-Zeile DIESES Geräts hängt hinter dem lokalen Stand —
 * ein Schreiben (neue Feld-Freigabe, neuer Name) kam nicht an. Bis hierher war
 * das stumm: die Wahl stand lokal, der Server zeigte das alte Feld bis zum
 * nächsten Heartbeat weiter (bis zu 2 Tage). Jetzt holt der nächste Online-,
 * Fokus- oder Verbindungs-Moment es nach ({@link retryPendingDirectorySync},
 * {@link maybeDirectoryHeartbeat}). Gesetzt nur bei einem Fehler, den ein
 * zweiter Versuch heilen kann (kein Netz, Server-Fehler, Bremse).
 */
const DIRECTORY_PUSH_PENDING_KEY = localKey("aregoland_directory_push_pending", {
  stays: "transport",
  why: "Die Verzeichnis-Zeile dieses Geräts zeigt noch einen älteren Stand und wird erneut geschickt.",
});

/** Ob noch etwas für die Verzeichnis-Zeile aussteht, hat sich geändert. */
export const DIRECTORY_PENDING_CHANGED_EVENT = "aregoland-directory-pending-changed";

function announcePending(): void {
  try { window.dispatchEvent(new Event(DIRECTORY_PENDING_CHANGED_EVENT)); } catch { /* SSR */ }
}

function setPushPending(on: boolean): void {
  if (on === !!readLocal(DIRECTORY_PUSH_PENDING_KEY)) return;
  if (on) writeLocal(DIRECTORY_PUSH_PENDING_KEY, "1");
  else dropLocal(DIRECTORY_PUSH_PENDING_KEY);
  announcePending();
}

/**
 * Steht für die Verzeichnis-Zeile dieses Geräts noch etwas aus? Ist der
 * Schalter an: ein Schreiben, das nicht ankam. Ist er aus: ein Entfernen, das
 * nicht ankam (der Heartbeat-Merker fällt erst mit einem gelungenen Entfernen).
 */
export function isDirectorySyncPending(): boolean {
  if (readDiscoverableSetting() === true) return !!readLocal(DIRECTORY_PUSH_PENDING_KEY);
  return !!readLocal(HEARTBEAT_KEY);
}

export async function directoryRegister(deviceId: string): Promise<boolean> {
  try {
    const profile = JSON.parse(localStorage.getItem("aregoland_profile") ?? "{}");
    const identity = loadIdentity();
    if (!identity) return false;
    // Aufgabe 282: Eintrag mit Eigentümer-Nachweis signieren — der Server lehnt
    // unsignierte/fremde Verzeichnis-Einträge sonst ab (Identitäts-Übernahme).
    const { signature, timestamp } = await signDirectoryRegistration(identity);
    // 367e: Pro-Feld-Freigabe — nur die freigegebenen Felder gehen an den
    // Server, der Anzeigename eingeschlossen (2941d).
    const fields = loadDiscoverableFields();
    const names = directoryNameFields(profile, identity.displayName ?? "", fields);
    let res: Response;
    try {
      res = await fetch("/directory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId,
          displayName: names.displayName,
          firstName: names.firstName,
          lastName: names.lastName,
          nickname: names.nickname,
          showAlId: fields.alId,
          publicKeyJwk: identity.publicKeyJwk ?? null,
          signature,
          timestamp,
        }),
      });
    } catch {
      // Kein Netz: der nächste Online-/Fokus-Moment versucht es wieder.
      setPushPending(true);
      return false;
    }
    if (res.ok) {
      writeLocal(HEARTBEAT_KEY, new Date().toISOString());
      setPushPending(false);
      // Aufgabe 359: POST /directory liefert die eigene AL-ID zurück — lokal spiegeln.
      try { saveAlId((await res.json())?.al_id); } catch { /* ignore */ }
    } else {
      // Server-Fehler oder Bremse: nochmal. Ein Nein zur Sache (Nachweis,
      // Altersstufe, gelöschtes Konto) heilt kein zweiter Versuch — der Merker
      // fällt, statt endlos „wird nachgeholt" zu behaupten.
      setPushPending(res.status >= 500 || res.status === 429);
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
    if (res.ok) {
      dropLocal(HEARTBEAT_KEY);
      setPushPending(false);
      announcePending();
    }
    return res.ok;
  } catch { return false; }
}

// Frischt den Verzeichnis-Eintrag auf, solange „Öffentlich auffindbar" an ist und
// die letzte Auffrischung älter als das Intervall ist. No-op, wenn der Schalter
// aus ist oder erst kürzlich aufgefrischt wurde. Wird periodisch vom Inbox-
// Listener aufgerufen.
export async function maybeDirectoryHeartbeat(): Promise<void> {
  try {
    if (localStorage.getItem(DISCOVERABLE_KEY) !== "true") {
      // Aus, aber dieses Gerät hat seine Zeile noch (der Merker fällt erst mit
      // einem gelungenen Entfernen): das Entfernen war gescheitert, etwa weil der
      // Schalter von einem anderen eigenen Gerät kam, während hier kein Netz war
      // (1685). Nachholen — sonst bliebe man bis zum Server-Ablauf auffindbar.
      if (localStorage.getItem(HEARTBEAT_KEY)) {
        const identity = loadIdentity();
        if (identity?.deviceId) await directoryRemove(identity.deviceId);
      }
      return;
    }
    // 2941d: hängt ein Schreiben (Feld-Freigabe, Name), gleich nachholen statt
    // erst nach dem Intervall.
    const last = localStorage.getItem(HEARTBEAT_KEY);
    const pending = !!readLocal(DIRECTORY_PUSH_PENDING_KEY);
    if (!pending && last && Date.now() - new Date(last).getTime() < HEARTBEAT_INTERVAL_MS) return;
    const identity = loadIdentity();
    if (!identity?.deviceId) return;
    await directoryRegister(identity.deviceId);
  } catch { /* ignore */ }
}

// Gegen ein Fokus-Gewitter ohne Netz: höchstens ein Nachhol-Versuch je Minute.
const PENDING_RETRY_MIN_GAP_MS = 60_000;
let pendingRetryAt = 0;
let pendingRetryRunning = false;

/**
 * 2941d: An den „wieder online / wieder vorn"-Momenten (`useDeviceRevocationWatch`)
 * nachholen, was für die Verzeichnis-Zeile aussteht — ein Schreiben bei
 * angeschaltetem Schalter, ein Entfernen bei ausgeschaltetem. Ohne Ausstand
 * kein Netz-Verkehr.
 *
 * Konten, die zum Signieren einen Finger brauchen (Passkey, Android-Keystore),
 * werden hier NICHT gefragt — ein Fingerabdruck-Dialog beim bloßen Zurückkehren
 * in die App wäre ein Rätsel (371c). Bei ihnen holt es der Verbindungsaufbau nach
 * (`maybeDirectoryHeartbeat` im Inbox-Listener), wo ohnehin signiert wird.
 */
export async function retryPendingDirectorySync(): Promise<void> {
  if (!isDirectorySyncPending()) return;
  if (pendingRetryRunning || Date.now() - pendingRetryAt < PENDING_RETRY_MIN_GAP_MS) return;
  if (requiresTouchToSign(loadIdentity())) return;
  pendingRetryRunning = true;
  pendingRetryAt = Date.now();
  try { await maybeDirectoryHeartbeat(); } finally { pendingRetryRunning = false; }
}
