/**
 * Geräte-Sperre (Aufgabe 1029; zweiter Grund seit 1159).
 *
 * Zwei Wege legen ein Gerät hier still: es wurde aus dem Konto **entfernt**
 * (`device-revocation.ts`), oder ein anderes eigenes Gerät hat es aus der Ferne
 * **stillgelegt** (`device-suspension.ts`). Der Riegel selbst ist derselbe, nur
 * die Tür zurück unterscheidet sich — siehe `DeviceLockReason`.
 *
 * Wird ein Gerät aus dem Konto entfernt, wird es **gesperrt — nicht gelöscht**.
 * Aras (1018n): „einer geht in sein Profil und entfernt das Gerät aus seiner
 * Liste. Sofort wird EUDI Sperre auf dieses Gerät gesendet." Und zur Sperre
 * selbst (1018b): „solange die App per EUDI gesperrt ist, macht sie gar nichts …
 * also gar keine Verbindung mit Internet oder Funktionen."
 *
 * ── Warum sperren und nicht löschen (S9) ─────────────────────────────────────
 * Ein Fern-Löschbefehl ist eine Waffe: Was der Server auslösen kann, kann auch
 * ein übernommener Server auslösen. Darum trägt der Weg von außen (ein anderes
 * Konto-Gerät entfernt dieses hier) nur noch eine Sperre. Geleert wird ein Gerät
 * ausschließlich AUF ihm selbst, nach ausdrücklicher Bestätigung (S10) — siehe
 * `CloudDeviceBackupTab`.
 *
 * ── Was die Sperre wirklich leistet (S7, ehrlich) ────────────────────────────
 * Sie hält jeden auf, der die App benutzt: keine Verbindung, keine Erinnerung,
 * keine Funktion, nur der Aufsperr-Bildschirm. Sie hält NIEMANDEN auf, der den
 * Gerätespeicher direkt ausliest — der Aufsperr-Vergleich läuft gegen den lokal
 * liegenden EUDI-Hash. Genau das steht auch im Sperrbildschirm, statt mehr zu
 * versprechen.
 *
 * ── Der Riegel liegt im Speicher, nicht im Arbeitsspeicher ───────────────────
 * Sonst wäre ein Neustart der Weg daran vorbei. Gleiche Bauart wie der Riegel
 * der eskalierten Tage-Sperre (`security-lock.ts`).
 *
 * Speicher (localStorage):
 *   aregoland_device_lock = { reason, at, issuedAt? }
 *   aregoland_device_revocation_lifted = ISO-Zeit des zuletzt aufgesperrten
 *   Widerrufs (2941e)
 */

import { nativeSetReminders } from "@/app/lib/native/bridge";
import { writeLocal, localKey } from "@/app/lib/local-store";
import { noteSocket } from "@/app/lib/socket-census";
import type { Argon2Record } from "@/app/lib/crypto/argon2";

export const DEVICE_LOCK_KEY = localKey("aregoland_device_lock", {
  stays: "device",
  why: "Der Riegel „dieses Gerät ist entfernt oder stillgelegt“ beschreibt nur dieses Gerät.",
});

/**
 * Warum das Gerät gesperrt ist. Der Sperrbildschirm liest es, statt zu raten —
 * die beiden Gründe führen zu verschiedenen Texten UND zu verschiedenen Türen.
 *
 *  • `removed`   — aus dem Konto entfernt (`device-revocation.ts`). Aufgesperrt
 *    mit dem [[2.7.7]] Entsperr-Geheimnis; das Gerät ist danach zwar offen, aber
 *    nicht mehr im Konto.
 *  • `suspended` — aus der Ferne stillgelegt (`device-suspension.ts`, 1159). Das
 *    Gerät bleibt im Konto; aufgesperrt wird NUR mit dem EUDI-Nachweis, den der
 *    Aussteller im selben Moment angezeigt bekam (Aras 1108h: „nur mit EUDI, das
 *    wars dann"). Das Entsperr-Geheimnis öffnet diese Sperre nicht.
 */
export type DeviceLockReason = "removed" | "suspended";

/** 5356o: the shape of a stored Argon2id record (the core checks the set). */
function isKdfRecord(v: unknown): v is Argon2Record {
  const r = v as Partial<Argon2Record> | null;
  return !!r && typeof r === "object" && r.alg === "argon2id" && typeof r.v === "number" && typeof r.m === "number"
    && typeof r.t === "number" && typeof r.p === "number" && typeof r.salt === "string";
}

const KNOWN_REASONS: readonly DeviceLockReason[] = ["removed", "suspended"];

export interface DeviceLockState {
  reason: DeviceLockReason;
  /** Wann die Sperre eingelegt wurde (ISO). */
  at: string;
  /**
   * Nur bei `suspended`: Fingerabdruck des EUDI-Nachweises, der wieder
   * aufsperrt. Er kommt aus dem signierten Flag mit und liegt hier, WEIL der
   * Weg zurück ohne Netz funktionieren muss — geprüft wird rein lokal gegen
   * diesen Wert (`device-suspension.ts` erklärt, warum er nicht auf dem Ziel
   * liegen kann). Aus ihm lässt sich der Nachweis nicht zurückrechnen.
   */
  proofFingerprint?: string;
  /**
   * 5356o: only with a recovery key (account record v:2) — the Argon2id
   * record the key behind `proofFingerprint` is derived under. Unlocking
   * derives the key pair from what is typed under it and compares the
   * fingerprint; without it the typed value is a written-down proof (v:1).
   */
  kdf?: Argon2Record;
  /**
   * Ausstellungs-Zeit des Flags, das diese Sperre eingelegt hat (Stilllegung
   * seit 1159, Widerruf seit 2941e). Beim Aufsperren wird genau dieser Stand
   * als erledigt gemerkt — sonst liefe das Gerät beim nächsten Kontakt in
   * dasselbe, noch im Briefkasten liegende Flag.
   */
  issuedAt?: string;
}

/** Feuert, wenn die Sperre einrastet oder aufgeht — die Oberfläche hängt daran. */
export const DEVICE_LOCK_CHANGED_EVENT = "aregoland-device-lock-changed";

/**
 * Der Riegel wird beim ersten Lesen in ein Modul-Feld gespiegelt und danach bei
 * jedem Setzen/Lösen nachgeführt. Grund: der Netz-Riegel unten sitzt in
 * `window.fetch` und im WebSocket-Konstruktor — dort darf kein `localStorage`-
 * Lesevorgang pro Aufruf hängen (das läuft auf JEDEM Netz-Aufruf der App).
 */
let cachedLocked: boolean | null = null;

export function getDeviceLock(): DeviceLockState | null {
  try {
    const raw = localStorage.getItem(DEVICE_LOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DeviceLockState>;
    // Nur bekannte Gründe akzeptieren: ein unlesbarer/fremder Wert darf niemanden
    // aussperren, sonst wäre ein kaputter Speicher-Eintrag eine Dauersperre.
    const reason = parsed.reason as DeviceLockReason | undefined;
    if (!reason || !KNOWN_REASONS.includes(reason)) return null;
    // 1159: Eine Stilllegung OHNE Fingerabdruck hätte keinen Weg zurück — das
    // wäre keine Sperre mehr, sondern ein Ziegelstein. Ein solcher Eintrag gilt
    // darum als NICHT gesperrt, dieselbe sichere Richtung wie oben.
    if (reason === "suspended" && !(typeof parsed.proofFingerprint === "string" && parsed.proofFingerprint.trim())) {
      return null;
    }
    return {
      reason,
      at: typeof parsed.at === "string" ? parsed.at : "",
      issuedAt: typeof parsed.issuedAt === "string" ? parsed.issuedAt : "",
      ...(reason === "suspended" ? { proofFingerprint: parsed.proofFingerprint } : {}),
      ...(reason === "suspended" && isKdfRecord(parsed.kdf) ? { kdf: parsed.kdf } : {}),
    };
  } catch {
    return null;
  }
}

/** Ist dieses Gerät gesperrt? Heiß gelesen — darum der Modul-Spiegel. */
export function isDeviceLocked(): boolean {
  if (cachedLocked === null) cachedLocked = getDeviceLock() !== null;
  return cachedLocked;
}

/**
 * Sperre einlegen — der eine Weg dorthin.
 *
 * Reihenfolge mit Absicht:
 *  1. Wecker räumen, SOLANGE noch alles läuft. Die eigene Hülle stellt ihre
 *     Android-Wecker aus dem gespiegelten Plan (`reminder-sync.ts`); ein leerer
 *     Plan löscht sie. Das muss VOR dem Riegel passieren — danach ist die
 *     Brücke zwar noch da, aber wir wollen den Zustand nicht davon abhängig
 *     machen, in welcher Reihenfolge die Hülle antwortet.
 *  2. Riegel setzen (überlebt den Neustart).
 *  3. Dem Service Worker Bescheid geben — er feuert Erinnerungen auch bei
 *     zugemachter Seite und liest den Riegel nicht aus dem localStorage.
 *  4. Neu laden. Das ist der ehrlichste Weg, ALLE offenen Leitungen (WebRTC,
 *     Signaling-WS, Inbox) zu kappen: nach dem Neustart steht der Netz-Riegel
 *     von der ersten Zeile an, und es baut sich gar nichts erst auf.
 *
 * Der Plan selbst bleibt liegen — beim Aufsperren stellt der normale Abgleich
 * die Wecker wieder. Gesperrt heißt gesperrt, nicht vergessen.
 */
export async function lockDevice(
  reason: DeviceLockReason,
  extra?: { proofFingerprint?: string; issuedAt?: string; kdf?: Argon2Record },
): Promise<void> {
  try {
    await clearLocalReminderAlarms();
  } catch {
    // Keine Hülle / kein Plan — dann gibt es auch nichts zu räumen.
  }
  try {
    writeLocal(
      DEVICE_LOCK_KEY,
      JSON.stringify({
        reason,
        at: new Date().toISOString(),
        issuedAt: extra?.issuedAt,
        ...(reason === "suspended" ? { proofFingerprint: extra?.proofFingerprint } : {}),
        ...(reason === "suspended" && extra?.kdf ? { kdf: extra.kdf } : {}),
      } satisfies DeviceLockState),
    );
  } catch {
    // Quota o.ä. — dann greift wenigstens die Sperre dieser Sitzung.
  }
  cachedLocked = true;
  notifyServiceWorker(true);
  mirrorToNativeShell();
  emitChanged();
  try {
    window.location.reload();
  } catch {
    // kein window (SSR/Test) — der Riegel liegt, das genügt hier.
  }
}

// ── Aufgesperrter Widerruf (2941e) ───────────────────────────────────────────

/**
 * Bis zu welchem Stand ein Widerruf hier schon aufgesperrt wurde.
 *
 * Das Gegenstück zu `aregoland_device_suspension_seen` (1159). Der Server hält
 * das Widerruf-Flag weiter (es geht erst mit dem Konto), und `maybeCheckRevocation`
 * holt es bei jedem Kontakt neu: Signatur gültig, Aussteller im Roster — ohne
 * diesen Merker legte sich das Gerät nach dem Aufsperren beim nächsten Kontakt
 * sofort wieder still, und das Entsperr-Geheimnis öffnete nichts (2941e).
 *
 * Er liegt HIER und nicht in `device-revocation.ts`, weil `clearDeviceLock` ihn
 * setzt und dieses Modul in der Boot-Kette nichts Schweres ziehen darf.
 */
export const REVOCATION_LIFTED_KEY = localKey("aregoland_device_revocation_lifted", {
  stays: "device",
  why: "Merkt, dass DIESES Gerät die Entfernungs-Sperre schon aufgesperrt hat.",
});

/** Zeitstempel als Zahl — unlesbare Werte gelten als „unendlich alt". */
function stampMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Wurde dieser Widerruf hier schon aufgesperrt? Alles bis einschließlich des
 * gemerkten Stands ist erledigt; ein SPÄTERER Widerruf greift wieder.
 */
export function isRevocationLifted(issuedAt: string): boolean {
  try {
    const seen = localStorage.getItem(REVOCATION_LIFTED_KEY);
    if (!seen) return false;
    return stampMs(issuedAt) <= stampMs(seen);
  } catch {
    return false;
  }
}

/**
 * Merkt den aufgesperrten Stand. Nie zurückdrehen: ein älterer Stempel würde ein
 * schon erledigtes Flag wieder scharf machen. Ein unlesbarer Stempel taugt nicht
 * als Merker — `clearDeviceLock` reicht darum für eine Sperre ohne gemerkte
 * Ausstellungs-Zeit (vor 2941e eingelegt) die Uhrzeit des Aufsperrens herein:
 * das Flag, das sie eingelegt hat, ist älter.
 */
function markRevocationLifted(issuedAt: string): void {
  if (!stampMs(issuedAt)) return;
  try {
    const prev = localStorage.getItem(REVOCATION_LIFTED_KEY) ?? "";
    if (stampMs(issuedAt) >= stampMs(prev)) writeLocal(REVOCATION_LIFTED_KEY, issuedAt);
  } catch {
    // Quota o.ä. — dann legt sich das Gerät beim nächsten Kontakt erneut still.
    // Unangenehm, aber nicht unsicher.
  }
}

/**
 * Sperre aufheben. Ruft NUR der Sperrbildschirm auf, und nur nach bestandenem
 * lokalem Vergleich (`AccountLockedModal`): bei `removed` gegen das
 * Entsperr-Geheimnis, bei `suspended` gegen den Fingerabdruck des
 * EUDI-Nachweises aus dem Riegel. Es gibt keinen Server-Weg hier hinein —
 * niemand kann für den Nutzer aufsperren, wir auch nicht (S4, S11).
 */
export function clearDeviceLock(): void {
  // 2941e: Ein aufgesperrter Widerruf wird ZUERST als erledigt gemerkt, dann
  // fällt der Riegel. Andersherum liefe das Gerät beim nächsten Kontakt in
  // dasselbe, noch im Briefkasten liegende Flag und schlösse sich wieder zu —
  // genau so lief es bis 2941e. Hier und nicht beim Aufrufer: jeder Weg, der
  // eine Entfernungs-Sperre aufmacht, muss den Merker setzen, also setzt ihn
  // die eine Tür, durch die alle gehen.
  const lock = getDeviceLock();
  if (lock?.reason === "removed") markRevocationLifted(lock.issuedAt || new Date().toISOString());
  try {
    localStorage.removeItem(DEVICE_LOCK_KEY);
  } catch {
    // nichts zu tun
  }
  cachedLocked = false;
  notifyServiceWorker(false);
  mirrorToNativeShell();
  emitChanged();
}

/**
 * Riegel-Stand in die eigene Android-Hülle spiegeln. Ihr FCM-Dienst zeigt sonst
 * am gesperrten Gerät weiter Anrufe und Nachrichten an — er lebt außerhalb der
 * WebView und weiß von sich aus nichts von der Sperre.
 *
 * Der Stand reist im selben gespiegelten Satz wie die Benachrichtigungs-Schalter
 * (`notif-settings.ts`). Der Import läuft absichtlich zur Laufzeit: `notif-settings`
 * liest von hier den Sperr-Zustand, ein fester Import ginge also im Kreis.
 */
function mirrorToNativeShell(): void {
  void import("@/app/lib/notif-settings")
    .then((m) => m.syncNotifSettingsToBackground())
    .catch(() => {});
}

function emitChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(DEVICE_LOCK_CHANGED_EVENT));
  } catch {
    // kein window (SSR/Test) — egal.
  }
}

/**
 * Alle lokal gestellten Wecker löschen (Erinnerungen an Termine und Aufgaben).
 *
 * Für die eigene Android-Hülle ist das ein leerer Plan — sie räumt daraufhin
 * ihre Wecker. Ohne Netz, ohne Server. Der Service-Worker-Weg (Browser) hängt
 * nicht am Plan, sondern am Riegel selbst: der SW fragt vor jedem Feuern nach
 * (`notifyServiceWorker`).
 */
async function clearLocalReminderAlarms(): Promise<void> {
  await nativeSetReminders("[]");
}

/**
 * Riegel-Stand an den Service Worker melden. Er lebt getrennt von der Seite,
 * sieht den localStorage nicht und feuert Erinnerungen auch bei zugemachtem Tab
 * — ohne diese Nachricht klingelte eine gesperrte App weiter.
 *
 * Best-effort und idempotent: Bei jedem Start wird der Stand erneut geschickt
 * (`syncDeviceLockToServiceWorker`), damit ein frisch installierter oder neu
 * gestarteter Worker nicht mit einem veralteten Bild dasteht.
 */
function notifyServiceWorker(locked: boolean): void {
  const msg = { type: "SET_DEVICE_LOCK", locked };
  try {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    if (sw.controller) {
      sw.controller.postMessage(msg);
      return;
    }
    // Beim Start ist der Controller oft noch nicht gesetzt (erster Besuch, harter
    // Neuladen). Dann über die Registrierung nachreichen. In unseren eigenen
    // Hüllen löst `ready` NIE auf (dort gibt es bewusst keinen Service Worker) —
    // der Rückruf feuert dann einfach nicht, was richtig ist: dort feuert auch
    // kein Service Worker Erinnerungen.
    void sw.ready.then((reg) => reg.active?.postMessage(msg)).catch(() => {});
  } catch {
    // Kein Service Worker verfügbar — dort feuert er auch nichts.
  }
}

/**
 * Beim App-Start den Riegel-Stand in die Hintergrund-Pfade durchreichen —
 * Service Worker (Browser) und eigene Hülle (Android). Beide leben getrennt von
 * der Seite und würden sonst mit einem veralteten Bild dastehen, etwa nach einer
 * Neuinstallation des Workers oder wenn die Hülle ihre Ablage verloren hat.
 */
export function syncDeviceLockToServiceWorker(): void {
  notifyServiceWorker(isDeviceLocked());
  mirrorToNativeShell();
}

// ── Netz-Riegel ──────────────────────────────────────────────────────────────

let gateInstalled = false;

/**
 * „Gar keine Verbindung mit Internet" (1018b) — an EINER Stelle durchgesetzt,
 * nicht in ~145 Aufrufstellen einzeln.
 *
 * Zwei Türen führen aus der App hinaus, beide werden hier zugehalten:
 *  • `window.fetch` — jeder HTTP-Aufruf (Identität, Push, Wolke, Version …).
 *  • `window.WebSocket` — Signaling, Inbox, Anruf-Leitungen. Über sie läuft
 *    auch das WebRTC-Signaling; ohne sie kommt keine P2P-Verbindung zustande.
 *
 * Warum das die Anzeige nicht kaputt macht: Die Oberfläche selbst lädt NICHT
 * über `window.fetch`. Gebündeltes JS/CSS holt der Browser (bzw. die Hülle aus
 * dem eingebetteten Bundle), Nachlade-Stücke laufen über `import()`, Bilder und
 * Schriften über Element-Ladevorgänge. Der Sperrbildschirm zeichnet sich also
 * auch bei komplett dichtem Riegel.
 *
 * Was bewusst WEITER geht: die Notfall-Hilfe (0.27). Sie braucht kein Netz — die
 * Anlaufstellen liegen lokal, gewählt wird über einen `tel:`-Link. Der Riegel
 * kann sie darum gar nicht treffen.
 *
 * Wird VOR dem ersten Netz-Aufruf installiert (`main-app.tsx`). Er sitzt außen
 * um den Bundle-Integritäts-Wrapper: ist gesperrt, wird nicht einmal mehr ein
 * Kopfzeilen-Wert gebaut.
 */
export function installDeviceLockNetworkGate(): void {
  if (gateInstalled) return;
  gateInstalled = true;
  // Einmal warmlaufen, damit der erste Netz-Aufruf nicht auf den localStorage wartet.
  isDeviceLocked();

  const origFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (isDeviceLocked()) return Promise.reject(new Error("Aregoland: Gerät gesperrt"));
    return origFetch(input as RequestInfo, init);
  }) as typeof window.fetch;

  const OrigWebSocket = window.WebSocket;
  function GatedWebSocket(this: unknown, url: string | URL, protocols?: string | string[]) {
    // 2941ct: NOT throwing. A socket is also built from effects of the
    // background piece; a throw there landed in AppErrorBoundary and the removed
    // device saw a stack trace instead of its lock screen. A dead socket holds
    // the line just as shut and breaks no caller.
    if (isDeviceLocked()) return deadWebSocket(OrigWebSocket, url);
    const ws = new OrigWebSocket(url, protocols);
    // 4247: the page's count of its lines, and who opened them (socket-census.ts).
    noteSocket(ws);
    return ws;
  }
  // Prototyp teilen, damit `instanceof WebSocket` und die Zustands-Konstanten
  // (CONNECTING/OPEN/…) unverändert gelten — der Riegel darf nichts umbauen,
  // nur zuhalten.
  GatedWebSocket.prototype = OrigWebSocket.prototype;
  Object.defineProperties(GatedWebSocket, {
    CONNECTING: { value: OrigWebSocket.CONNECTING },
    OPEN: { value: OrigWebSocket.OPEN },
    CLOSING: { value: OrigWebSocket.CLOSING },
    CLOSED: { value: OrigWebSocket.CLOSED },
  });
  window.WebSocket = GatedWebSocket as unknown as typeof WebSocket;
}

/**
 * The socket a locked device gets instead of a connection (2941ct): it never
 * opens, never fires and sends nothing — `readyState` is CLOSED from the start.
 * It is an `instanceof WebSocket` (shared prototype), but every member a caller
 * touches is its own, because the prototype's getters only work on a real
 * socket. No events on purpose: a `close` would wake every reconnect loop, and
 * on a locked device nothing should run until the reload after unlocking.
 */
function deadWebSocket(Orig: typeof WebSocket, url: string | URL): WebSocket {
  const events = new EventTarget();
  const sock = Object.create(Orig.prototype) as WebSocket;
  Object.defineProperties(sock, {
    url: { value: String(url) },
    readyState: { value: Orig.CLOSED },
    protocol: { value: "" },
    extensions: { value: "" },
    bufferedAmount: { value: 0 },
    binaryType: { value: "blob", writable: true },
    onopen: { value: null, writable: true },
    onmessage: { value: null, writable: true },
    onerror: { value: null, writable: true },
    onclose: { value: null, writable: true },
    send: { value: () => {} },
    close: { value: () => {} },
    addEventListener: { value: events.addEventListener.bind(events) },
    removeEventListener: { value: events.removeEventListener.bind(events) },
    dispatchEvent: { value: () => false },
  });
  return sock;
}
