/**
 * Erinnerungs-Abgleich — bringt den lokalen Plan (`reminder-store.ts`) dorthin,
 * wo er zur fälligen Zeit abgearbeitet wird.
 *
 * Zwei Ziele, streng getrennt:
 *  1. **Auf das Gerät**, in unsere eigene App-Hülle: die native Android-Hülle
 *     bekommt den Plan MIT Titel und stellt daraus ihre eigenen Wecker
 *     (`ReminderAlarms.kt`). Das läuft ohne Netz — auch im Flugmodus, auch bei
 *     ganz geschlossener App. Kein Server ist daran beteiligt.
 *  2. **An den Server** — nur noch dort, wo das Gerät sich nicht selbst wecken
 *     kann (Browser/PWA): { id: hash(eventId), fireAt }, ein undurchsichtiger
 *     SHA-256-Hash plus Zeitpunkt, kein Termin-Inhalt. Der Server schickt dann
 *     ein inhaltsfreies Wecksignal, der Service Worker rendert die Meldung aus
 *     dem lokalen Speicher (src/sw.ts).
 *
 * Meldet die Hülle „ich plane selbst", geht an den Server ein LEERER Satz — er
 * räumt damit seine Zeitpunkt-Liste für dieses Gerät und behält nichts mehr.
 * Genauso, wenn das Gerät gar nicht per Push geweckt werden kann (PC-App): dann
 * war die Liste dort ohnehin nur eine Spur ohne Wirkung.
 *
 * Voll-Satz-Sync: der Client schickt jeweils die komplette aktuelle Liste; der
 * Server ersetzt damit den gespeicherten Satz dieses Geräts (idempotent). Der
 * Aufruf passiert beim App-Start und (debounced) bei jeder Reminder-Änderung
 * über das `aregoland:reminders-changed`-Event (usePushRouting).
 *
 * Was nichts Neues sagt, geht nicht raus (1243): Der Abgleich merkt sich den
 * zuletzt bestätigt gesendeten Satz. Ist der nächste Zeichen für Zeichen
 * derselbe, bleibt das Netz aus — der Server weiß es ja schon. Der ERSTE Satz
 * geht dagegen immer, auch der leere: Bliebe ein Räum-Satz („Push aus") einmal
 * im Gedächtnis hängen, weckte der Server weiter. Ein fehlgeschlagenes Senden
 * wird nicht gemerkt (also beim nächsten Anlass wiederholt), und nach
 * {@link RESEND_UNCHANGED_AFTER_MS} geht der Satz auch unverändert wieder raus:
 * Das Gedächtnis ist eine Abkürzung, kein Beweis über den Server-Zustand.
 */

import { signData, type SigningKey } from '@/app/auth/crypto';
import { PUSH_SIG_V2, pushSignedStringV2 } from '@/app/lib/signal/push-wakeup';
import { defaultPushEnabled, loadNotifSettings } from '@/app/lib/notif-settings';
import { logDiag } from '@/app/lib/diagnostics';
import { hasTauriAndroidShell, nativeSetReminders, nativeSetDayWidgetData } from '@/app/lib/native/bridge';
import { targetFromReminderId, encodeNotificationTarget } from '@/app/lib/notification-target';
import {
  readAllReminders,
  prunePastReminders,
  clearAllReminders,
  closeReminderDb,
  deferReminders,
  type StoredReminder,
} from '@/app/lib/reminder-store';
import { armedQuietWindows } from '@/app/lib/quiet-hours';
import { quietEndAt, type QuietWindowLite } from '@/app/lib/reminder-quiet';
import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { isDeviceLocked } from '@/app/auth/device-lock';
import { signalingBaseUrl } from '@/app/lib/signal/base-url';
import { isWebPushSupported } from '@/app/lib/web-push';

const SIGNALING_BASE_URL = signalingBaseUrl();

const NOTIF_KEY = 'aregoland_notifications';

// Wie weit voraus Feuer-Zeitpunkte gemeldet werden — deckt den längsten
// Reminder-Horizont (60-Tage-Serien) mit Puffer ab. Server kappt zusätzlich.
const SYNC_HORIZON_MS = 90 * 24 * 60 * 60_000;
// Knapp vergangene Reminder noch mitnehmen (Tick-Latenz/Uhr-Drift-Puffer).
const PAST_GRACE_MS = 60_000;
// Obergrenze gegen Überlauf — der Server kappt ebenfalls bei 500.
const MAX_REMINDERS = 500;
// Abgelaufene Einträge im lokalen Plan wegräumen, sobald sie älter als ein Tag
// sind (der Wecker/Läufer hat sie dann längst abgearbeitet).
const PRUNE_AFTER_MS = 24 * 60 * 60_000;
// 1243: Mindestpause zwischen zwei SOFORTIGEN (nicht entprellten) Abgleichen —
// die Untergrenze, die dem Weg beim Verstecken bisher fehlte.
export const MIN_IMMEDIATE_SYNC_INTERVAL_MS = 5_000;
// 1243: Nach dieser Zeit geht ein Satz auch unverändert wieder raus, damit ein
// auseinandergelaufener Server-Stand von selbst wieder zusammenkommt.
export const RESEND_UNCHANGED_AFTER_MS = 6 * 60 * 60_000;

/** Master-Push-Schalter aus den Benachrichtigungs-Einstellungen (Default an). */
function isMasterPushOn(): boolean {
  try {
    return JSON.parse(localStorage.getItem(NOTIF_KEY) ?? '{}').push ?? defaultPushEnabled();
  } catch {
    return defaultPushEnabled();
  }
}

/** SHA-256(eventId) → base64url, auf 22 Zeichen gekürzt — undurchsichtige ID. */
async function hashReminderId(eventId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(eventId));
  const bytes = new Uint8Array(digest);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 22);
}

/**
 * Ein Eintrag des Plans, wie ihn die native Hülle bekommt.
 *
 * Datenschutz: Das geht NICHT ans Netz. Der Eintrag wandert vom lokalen
 * IndexedDB in den app-privaten Speicher derselben App auf demselben Gerät —
 * dieselbe Vertrauensstufe. An den Server geht nie ein Titel.
 */
export interface NativeReminderEntry {
  id: string;
  title: string;
  body: string;
  target: string;
  fireAt: number;
}

/**
 * Was von den Erinnerungen in die Hülle gespiegelt wird — als reine Funktion,
 * damit die Entscheidung prüfbar ist statt nur behauptet.
 *
 * Gespiegelt wird IMMER der ganze Plan: Aus ihm stellt die Hülle ihre Wecker,
 * und ein Wecker ohne Eintrag kann nicht klingeln. (Früher war die Liste bei
 * ausgeschaltetem Titel-Schalter leer — das ging, solange der Server weckte und
 * die Hülle nur den Namen nachschlug. Jetzt hinge daran die Erinnerung selbst.)
 *
 * `showTitles` aus → Eintrag OHNE Titel/Text. Wer den Schalter aus hat, bekommt
 * keinen Termin-Namen auf den Sperrbildschirm; die Hülle meldet dann das
 * generische „Erinnerung" — sie klingelt aber pünktlich.
 */
export function buildNativeReminderPayload(
  upcoming: StoredReminder[],
  showTitles: boolean,
): NativeReminderEntry[] {
  // Die NÄCHSTEN zuerst: greift die Obergrenze, sind die bald fälligen drin —
  // die, für die als nächstes ein Wecker gestellt wird.
  return [...upcoming]
    .sort((a, b) => a.fireAt - b.fireAt)
    .slice(0, MAX_REMINDERS)
    .map((r) => ({
      id: r.eventId,
      title: showTitles ? r.title : '',
      body: showTitles ? r.body : '',
      // Sprung-Ziel gleich hier auflösen: Die Kennungs-Schemata
      // (`<evId>:<datum>:r<i>`, `birthday:…`, `task:…`) kennt diese Seite
      // ohnehin — so muss die Hülle sie nicht ein zweites Mal in Kotlin
      // auseinandernehmen und trägt das Ziel nur durch. Hängt NICHT am
      // Schalter: Der regelt, was LESBAR ist; wohin ein Tipper führt, sieht auf
      // dem Sperrbildschirm niemand.
      target: encodeNotificationTarget(targetFromReminderId(r.eventId)),
      fireAt: r.fireAt,
    }));
}

/**
 * Plan in die eigene App-Hülle spiegeln.
 *
 * @returns true, wenn die Hülle bestätigt, dass sie daraus SELBST weckt (eigene
 *   Wecker, ohne Netz). Nur dann darf der Server-Eintrag entfallen. Eine ältere
 *   Hülle antwortet ohne diese Zusage → false, und der Server-Weg bleibt ihr
 *   Sicherheitsnetz (ein neues Web-Bundle läuft über eine alte Hülle, die noch
 *   keine Wecker stellen kann).
 */
async function syncReminderTitlesToNative(upcoming: StoredReminder[]): Promise<boolean> {
  try {
    const payload = buildNativeReminderPayload(upcoming, loadNotifSettings().reminderTitle);
    return await nativeSetReminders(JSON.stringify(payload));
  } catch {
    /* keine native Hülle — im Browser macht das der Service Worker */
    return false;
  }
}

/**
 * Braucht dieses Gerät noch den Server, um zur Zeit geweckt zu werden?
 *
 * Rein, damit die Entscheidung prüfbar ist — an ihr hängt, ob beim Server eine
 * Zeitpunkt-Liste liegt oder nicht.
 *
 * - `nativeLocal`: die eigene Hülle stellt die Wecker selbst → nein, nichts
 *   beim Server hinterlegen. Der gewünschte Normalfall.
 * - `androidShell` ohne Zusage: alte Hülle, die nur per Wecksignal aufwacht →
 *   ja, sonst verlöre sie ihre Erinnerungen ganz.
 * - `webPush`: Browser/PWA — der einzige Weg, eine geschlossene Seite zu
 *   wecken → ja.
 * - sonst (PC-App): kein Push-Empfang, also könnte der Server hier ohnehin
 *   niemanden wecken → nein. Die Liste wäre eine Spur ohne Wirkung.
 */
export function needsServerSchedule(opts: {
  nativeLocal: boolean;
  androidShell: boolean;
  webPush: boolean;
}): boolean {
  if (opts.nativeLocal) return false;
  if (opts.androidShell) return true;
  return opts.webPush;
}

/**
 * Muss dieser Satz überhaupt raus? (1243)
 *
 * Rein, damit die Entscheidung prüfbar ist — an ihr hängt, ob ein Sturm von
 * Sichtbarkeits-Wechseln zu einem Sturm von Server-Anfragen wird. Im Mitschnitt
 * zu Support #108 standen dutzende `POST /push/reminders` in 35 Sekunden, fast
 * alle mit 429 abgewiesen: unser eigener Server wehrte sich gegen unsere App.
 *
 * - noch nie etwas gesendet → ja. Deckt auch den leeren Räum-Satz ab: Er ist
 *   der erste seiner Art und darf nie in einem Gedächtnis hängenbleiben, sonst
 *   weckt der Server weiter, obwohl Push aus ist.
 * - echte Änderung → ja, sofort. Genau dafür gibt es den nicht entprellten Weg.
 * - derselbe Satz, Auffrisch-Frist noch nicht um → nein, kein Netz.
 * - derselbe Satz, Frist um → ja. Wären die beiden Seiten je auseinander-
 *   gelaufen, kommen sie so von selbst wieder zusammen.
 */
export function shouldPostReminders(opts: {
  next: string;
  lastSent: string | null;
  lastSentAt: number;
  now: number;
}): boolean {
  if (opts.lastSent === null) return true;
  if (opts.lastSent !== opts.next) return true;
  return opts.now - opts.lastSentAt >= RESEND_UNCHANGED_AFTER_MS;
}

/**
 * Wann darf der SOFORTIGE (nicht entprellte) Abgleich laufen? (1243)
 *
 * Beim Verstecken wird mit Absicht ohne Entprellung abgeglichen — der Tab kann
 * im nächsten Moment weg sein, ein entprellter Aufruf käme dann nie an. Ohne
 * Untergrenze wird daraus aber ein Sturm, sobald die Sichtbarkeit flattert:
 * Berechtigungs-Dialog für Kamera/Mikrofon, Teilen-Blatt, Bildschirm an/aus —
 * oder ein Fehler wie in 1185, der sie fünfmal pro Sekunde umschlagen ließ.
 *
 * Darum: der erste Wechsel sofort, jeder weitere innerhalb der Mindestpause
 * EINMALIG ans Ende der Pause gehängt statt verworfen. Es geht also nichts
 * verloren — und die Begründung fürs sofortige Senden trifft beim Flattern
 * gerade nicht zu: Wer einen zweiten Wechsel schickt, ist beweisbar noch da.
 *
 * @returns `0` → jetzt abgleichen. `> 0` → in so vielen ms nachholen. `null` →
 *   nichts tun, der Nachlauf ist schon gebucht (kein Neu-Aufziehen: ein
 *   dauernd zurückgesetzter Zeitgeber liefe beim Flattern nie ab).
 */
export function planImmediateSync(opts: {
  now: number;
  lastSyncAt: number;
  trailingPending: boolean;
}): number | null {
  const since = opts.now - opts.lastSyncAt;
  if (since >= MIN_IMMEDIATE_SYNC_INTERVAL_MS) return 0;
  if (opts.trailingPending) return null;
  // Uhr-Sprung rückwärts (`since` negativ) darf den Nachlauf nicht ins Weite
  // schieben — länger als die Pause selbst wartet er nie.
  return Math.min(MIN_IMMEDIATE_SYNC_INTERVAL_MS - since, MIN_IMMEDIATE_SYNC_INTERVAL_MS);
}

/**
 * Der Sende-Stempel eines Satzes (2944d #21): streng steigend je Gerät.
 *
 * Der Server nimmt einen Satz nur an, wenn sein (signierter) Zeitstempel jünger
 * ist als der zuletzt angenommene — so überholt kein älterer Parallel-Abgleich
 * und kein Replay den neueren Stand. Dafür muss der Stempel hier wirklich
 * steigen: zwei Abgleiche in derselben Millisekunde oder eine kurz
 * zurückgestellte Uhr bekämen sonst denselben bzw. einen kleineren.
 *
 * Vergeben wird er, BEVOR der Plan gelesen wird: der Satz, der den jüngeren
 * Stand trägt, bekommt so auch den jüngeren Stempel — auch wenn er (langsames
 * Hashen) als zweiter beim Server ankommt.
 */
export function nextReminderStamp(now: number, last: number): number {
  return now > last ? now : last + 1;
}

/**
 * Der zuletzt vergebene Sende-Stempel — gemerkt über den Neustart hinaus: der
 * Server kennt ihn ja auch, und nach einem Neustart mit kurz nachgehender Uhr
 * wiese er sonst jeden Satz als überholt ab (409), bis die Uhr aufgeholt hat.
 * Je Profil (die Geräte-Kennung ist es auch), darum mit dem Profil umgezogen.
 */
export const REMINDER_SYNC_STAMP_KEY = localKey('aregoland_reminder_sync_stamp', {
  stays: 'device',
  why: 'Zuletzt an den Server gemeldeter Zeitstempel des Erinnerungs-Satzes dieses Geräts — er muss je Gerät streng steigen.',
});

function loadLastStamp(): number {
  const n = Number(readLocal(REMINDER_SYNC_STAMP_KEY));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Den nächsten Stempel vergeben und merken. */
function takeStamp(): number {
  const stamp = nextReminderStamp(Date.now(), loadLastStamp());
  writeLocal(REMINDER_SYNC_STAMP_KEY, String(stamp));
  return stamp;
}

/**
 * Fällige Einträge, deren Zeitpunkt in eine NOCH LAUFENDE Ruhezeit fiel —
 * mit dem Ende dieser Ruhezeit (2944d #10). Rein, damit prüfbar.
 *
 * Sie dürfen beim Abgleich nicht als „vergangen" aus dem Spiegel fallen: die
 * Hülle hält sie bis zum Ende der Ruhezeit zurück und zeigt sie dann. Darum
 * bekommen sie hier ihren neuen Zeitpunkt (das Ende), bevor gespiegelt wird —
 * dann sieht auch der Server die Verschiebung.
 */
export function selectQuietDeferrals(
  all: readonly StoredReminder[],
  windows: readonly QuietWindowLite[],
  now: number,
  catchUpMs = PRUNE_AFTER_MS,
): { entry: StoredReminder; until: number }[] {
  const out: { entry: StoredReminder; until: number }[] = [];
  if (windows.length === 0) return out;
  for (const r of all) {
    if (typeof r?.fireAt !== 'number' || r.fireAt > now || r.fireAt < now - catchUpMs) continue;
    const end = quietEndAt(windows, r.fireAt);
    if (end !== null && end > now) out.push({ entry: r, until: end });
  }
  return out;
}

/** Die Verschiebung schreiben — gruppiert nach Ende (meist eins). */
async function applyQuietDeferrals(now: number): Promise<void> {
  const picks = selectQuietDeferrals(await readAllReminders(), armedQuietWindows(), now);
  const byEnd = new Map<number, StoredReminder[]>();
  for (const p of picks) byEnd.set(p.until, [...(byEnd.get(p.until) ?? []), p.entry]);
  for (const [until, entries] of byEnd) await deferReminders(entries, until);
}

/** Antwort des Servers auf einen Satz, so weit sie hier zählt. */
type PostOutcome = 'ok' | 'stale' | 'expired' | 'tooLarge' | 'failed';

async function postReminders(
  deviceId: string,
  signingKey: SigningKey,
  reminders: { id: string; fireAt: number }[],
  stamp: number,
  publicKeyJwk?: JsonWebKey,
): Promise<PostOutcome> {
  const remindersJson = JSON.stringify(reminders);
  const timestamp = new Date(stamp).toISOString();
  // 2955ch: the v2 string names the route (see push-wakeup.ts).
  const signature = await signData(signingKey, pushSignedStringV2('push-reminders', [deviceId, timestamp, remindersJson]));
  const resp = await fetch(`${SIGNALING_BASE_URL}/push/reminders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device_id: deviceId,
      reminders: remindersJson,
      signature,
      timestamp,
      sig_v: PUSH_SIG_V2,
      // Selbst-zertifizierend: so prüft der Server auch ohne offene WS-Leitung
      // (vorher 403, wenn der Abgleich vor der Anmeldung lief).
      ...(publicKeyJwk ? { public_key_jwk: publicKeyJwk } : {}),
    }),
  });
  if (resp.ok) return 'ok';
  // 409 stale_sync: dort liegt ein Satz mit jüngerem Stempel (Uhr zurück-
  // gestellt, anderer Tab). 400 timestamp_expired: der Stempel liegt außerhalb
  // des Server-Fensters (Uhr weit daneben). 413: Satz zu groß.
  let error = '';
  try { error = String(((await resp.json()) as { error?: unknown })?.error ?? ''); } catch { /* kein JSON */ }
  if (resp.status === 409) return 'stale';
  if (resp.status === 400 && error === 'timestamp_expired') return 'expired';
  if (resp.status === 413) return 'tooLarge';
  return 'failed';
}

/**
 * Senden mit den Antworten des Servers umgehen (2944d #21):
 *  - 409: dort liegt ein Satz mit jüngerem Stempel — meist von einem anderen
 *    Tab, der den Plan NACH diesem gelesen hat. Dieselbe (ältere) Liste mit
 *    neuem Stempel nachzuschieben, überschriebe den jüngeren Satz (2944ab).
 *    Darum `'stale'` zurück: der Abgleich liest den Plan EINMAL neu, mit einem
 *    Stempel von nach dem Lesen (`syncOnce`).
 *  - 413: mit der halben Liste (die nächsten Zeitpunkte zuerst) erneut — ein
 *    unvollständiger Satz weckt die nächsten Erinnerungen, ein abgewiesener gar
 *    keine.
 *  - 400 timestamp_expired: liegt nur der GEMERKTE Stempel weit vor der Uhr,
 *    einmal auf die Uhr zurücksetzen und nachsenden; steht die Geräte-Uhr
 *    selbst daneben, hilft kein Nachsenden — Diagnose, beim nächsten Anlass
 *    erneut.
 */
async function postWithRetry(
  deviceId: string,
  signingKey: SigningKey,
  reminders: { id: string; fireAt: number }[],
  stamp: number,
  publicKeyJwk?: JsonWebKey,
): Promise<boolean | 'stale'> {
  let list = reminders;
  let ts = stamp;
  let expiredRetried = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const outcome = await postReminders(deviceId, signingKey, list, ts, publicKeyJwk);
    if (outcome === 'ok') return true;
    if (outcome === 'stale') return 'stale';
    // Der gemerkte Stempel liegt weit vor der Uhr (die Uhr ging einmal vor und
    // wurde zurückgestellt) → jeder weitere Stempel wäre „abgelaufen". Einmal
    // auf die jetzige Uhr zurücksetzen und erneut.
    if (outcome === 'expired' && !expiredRetried && ts > Date.now() + 60_000) {
      expiredRetried = true;
      writeLocal(REMINDER_SYNC_STAMP_KEY, String(Date.now() - 1));
      ts = takeStamp();
      continue;
    }
    if (outcome === 'tooLarge' && list.length > 1) {
      list = [...list].sort((a, b) => a.fireAt - b.fireAt).slice(0, Math.ceil(list.length / 2));
      ts = takeStamp();
      continue;
    }
    logDiag('day', 'reminder times → server abgewiesen', `grund=${outcome}`);
    return false;
  }
  return false;
}

// Gedächtnis für den zuletzt bestätigt gesendeten Satz (1243). Bewusst nur im
// Arbeitsspeicher: Ein Neuladen gleicht wieder von Null ab — genau die
// Selbstheilung, die man will, falls die beiden Seiten je auseinanderliefen.
// An die Geräte-Kennung gebunden, damit ein Konto-Wechsel nichts erbt.
let lastSentDeviceId: string | null = null;
let lastSentSet: string | null = null;
let lastSentAt = 0;

/**
 * Satz an den Server bringen — aber nur, wenn er dort nicht ohnehin schon so
 * liegt. Schreibt die Diagnose-Zeile so, wie es wirklich lief: `unveraendert`
 * heißt, dass NICHTS ans Netz ging.
 */
async function sendReminderSet(
  deviceId: string,
  signingKey: SigningKey,
  reminders: { id: string; fireAt: number }[],
  note: string,
  stamp: number,
  publicKeyJwk?: JsonWebKey,
): Promise<boolean | 'stale'> {
  const next = JSON.stringify(reminders);
  const now = Date.now();
  const lastSent = lastSentDeviceId === deviceId ? lastSentSet : null;
  const line = `count=${reminders.length}${note ? ` ${note}` : ''}`;
  if (!shouldPostReminders({ next, lastSent, lastSentAt, now })) {
    logDiag('day', 'reminder times → server', `${line} unveraendert`);
    return true;
  }
  logDiag('day', 'reminder times → server', line);
  // Erst merken, dann senden: Zwei überlappende Abgleiche mit demselben Satz
  // sollen nicht beide ans Netz. Bleibt das Senden aus (Fehler, 429, Absturz),
  // wird das Gedächtnis sofort wieder gelöscht — ein Räum-Satz darf nie einmal
  // verloren gehen, und ein abgewiesener Satz muss beim nächsten Anlass erneut
  // versucht werden.
  lastSentDeviceId = deviceId;
  lastSentSet = next;
  lastSentAt = now;
  let sent = false;
  try {
    const outcome = await postWithRetry(deviceId, signingKey, reminders, stamp, publicKeyJwk);
    sent = outcome === true;
    return outcome;
  } finally {
    if (!sent) {
      lastSentDeviceId = null;
      lastSentSet = null;
      lastSentAt = 0;
    }
  }
}

/**
 * Bringt den lokalen Erinnerungs-Plan an seine Ziele: zuerst in die eigene
 * App-Hülle (die daraus ihre Wecker stellt), danach — nur wenn dieses Gerät
 * sich nicht selbst wecken kann — als reine Zeitpunkt-Liste an den Server.
 *
 * Bei ausgeschaltetem Master-Push wird überall geräumt. Best-effort — Fehler
 * werden geschluckt. Abgleiche laufen nacheinander, nie überlappend (2944d #21).
 */
export function syncReminderSchedule(
  deviceId: string,
  signingKey: SigningKey,
  publicKeyJwk?: JsonWebKey,
): Promise<boolean> {
  const run = syncChain.then(() => syncOnce(deviceId, signingKey, publicKeyJwk));
  syncChain = run.catch(() => false);
  return run;
}

let syncChain: Promise<unknown> = Promise.resolve();

async function syncOnce(deviceId: string, signingKey: SigningKey, publicKeyJwk?: JsonWebKey): Promise<boolean> {
  // 2944ab: 409 → den Plan EINMAL neu lesen statt die alte Liste nachzuschieben.
  const first = await syncPass(deviceId, signingKey, publicKeyJwk);
  if (first !== 'stale') return first;
  const second = await syncPass(deviceId, signingKey, publicKeyJwk);
  if (second === 'stale') logDiag('day', 'reminder times → server abgewiesen', 'grund=stale');
  return second === true;
}

async function syncPass(deviceId: string, signingKey: SigningKey, publicKeyJwk?: JsonWebKey): Promise<boolean | 'stale'> {
  try {
    if (typeof indexedDB === 'undefined') return false;
    // 2944d #4: Gesperrtes Gerät → die Hülle bekommt einen LEEREN Plan, egal
    // was lokal liegt. Die Sperre räumt die Wecker einmal (device-lock.ts);
    // ohne diese Schranke stellte der nächste Abgleich (Fokus, Plan-Änderung)
    // sie wieder scharf. Der Plan selbst bleibt liegen — nach dem Aufsperren
    // spiegelt der nächste Abgleich ihn wieder. Ans Netz geht nichts (der
    // Netz-Riegel der Sperre ließe es ohnehin nicht durch).
    if (isDeviceLocked()) {
      await syncReminderTitlesToNative([]);
      return false;
    }
    // Der Stempel wird vergeben, BEVOR der Plan gelesen wird (siehe
    // `nextReminderStamp`).
    const stamp = takeStamp();
    if (!isMasterPushOn()) {
      // Push aus → beide Ziele räumen: der Server soll nicht mehr wecken, und
      // die Hülle braucht keinen Plan mehr vorzuhalten.
      await syncReminderTitlesToNative([]);
      return await sendReminderSet(deviceId, signingKey, [], 'push=off', stamp, publicKeyJwk);
    }
    const now = Date.now();
    // Abgelaufenes wegräumen, bevor gelesen wird — in den eigenen Apps löscht
    // kein Service Worker mehr hinter dem Feuern her.
    await prunePastReminders(now - PRUNE_AFTER_MS);
    // In eine noch laufende Ruhezeit gefallene Erinnerungen ans Ende schieben,
    // bevor gespiegelt wird — sonst fielen sie als „vergangen" heraus.
    await applyQuietDeferrals(now);
    const all = await readAllReminders();
    const upcoming = all.filter(
      (r) => typeof r.fireAt === 'number' && r.fireAt >= now - PAST_GRACE_MS && r.fireAt <= now + SYNC_HORIZON_MS,
    );

    // 1. AUF DAS GERÄT (eigene Hülle): der ganze Plan, mit Titel wenn erlaubt.
    //    Zuerst und ohne Netz — daraus stellt die Hülle ihre Wecker, und ein
    //    Server-Ausfall darf die lokale Erinnerung nie mit runterziehen.
    const nativeLocal = await syncReminderTitlesToNative(upcoming);

    // 2. AN DEN SERVER: nur, wenn dieses Gerät sonst gar nicht geweckt würde.
    //    Sonst geht ein LEERER Satz raus — der Server räumt seine Liste damit.
    const wantServer = needsServerSchedule({
      nativeLocal,
      androidShell: hasTauriAndroidShell(),
      webPush: isWebPushSupported(),
    });
    if (!wantServer) {
      return await sendReminderSet(deviceId, signingKey, [], `lokal=${nativeLocal ? 'huelle' : 'geraet'}`, stamp, publicKeyJwk);
    }

    const seen = new Set<string>();
    const out: { id: string; fireAt: number }[] = [];
    for (const r of upcoming) {
      const id = await hashReminderId(r.eventId);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, fireAt: r.fireAt });
      if (out.length >= MAX_REMINDERS) break;
    }
    return await sendReminderSet(deviceId, signingKey, out, '', stamp, publicKeyJwk);
  } catch {
    return false;
  }
}

/**
 * Konto weg (Löschen / „Lokal löschen"): alles räumen, was AUSSERHALB der
 * WebView-Speicher von Erinnerungen und Alltag weiß (2944d #3).
 *
 * Die Hülle hält eine Abschrift des Plans (mit Titeln) samt gestelltem Wecker
 * und den Widget-Schnappschuss (mit Titeln) in ihren eigenen Ablagen — die
 * räumt kein `localStorage.clear()` und kein `deleteDatabase`. Ohne diesen Schritt
 * klingelten die Termine des gelöschten Kontos weiter, und das Widget zeigte
 * sie. Danach die eigene IndexedDB-Verbindung schließen, damit das Löschen der
 * Datenbank nicht an ihr hängenbleibt. Best-effort, wirft nie.
 */
export async function wipeDeviceReminderMirrors(): Promise<void> {
  try { await nativeSetReminders('[]'); } catch { /* keine Hülle */ }
  try { await nativeSetDayWidgetData(''); } catch { /* keine Hülle */ }
  try { await clearAllReminders(); } catch { /* kein IndexedDB */ }
  try { await closeReminderDb(); } catch { /* schon zu */ }
  lastSentDeviceId = null;
  lastSentSet = null;
  lastSentAt = 0;
}
