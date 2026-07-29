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
 */

import { signData, type SigningKey } from '@/app/auth/crypto';
import { defaultPushEnabled, loadNotifSettings } from '@/app/lib/notif-settings';
import { logDiag } from '@/app/lib/diagnostics';
import { hasTauriAndroidShell, nativeSetReminders } from '@/app/lib/native/bridge';
import { targetFromReminderId, encodeNotificationTarget } from '@/app/lib/notification-target';
import { readAllReminders, prunePastReminders, type StoredReminder } from '@/app/lib/reminder-store';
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

async function postReminders(
  deviceId: string,
  signingKey: SigningKey,
  reminders: { id: string; fireAt: number }[],
): Promise<boolean> {
  const remindersJson = JSON.stringify(reminders);
  const timestamp = new Date().toISOString();
  const signature = await signData(signingKey, deviceId + remindersJson + timestamp);
  const resp = await fetch(`${SIGNALING_BASE_URL}/push/reminders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: deviceId, reminders: remindersJson, signature, timestamp }),
  });
  return resp.ok;
}

/**
 * Bringt den lokalen Erinnerungs-Plan an seine Ziele: zuerst in die eigene
 * App-Hülle (die daraus ihre Wecker stellt), danach — nur wenn dieses Gerät
 * sich nicht selbst wecken kann — als reine Zeitpunkt-Liste an den Server.
 *
 * Bei ausgeschaltetem Master-Push wird überall geräumt. Best-effort — Fehler
 * werden geschluckt.
 */
export async function syncReminderSchedule(deviceId: string, signingKey: SigningKey): Promise<boolean> {
  try {
    if (typeof indexedDB === 'undefined') return false;
    if (!isMasterPushOn()) {
      // Push aus → beide Ziele räumen: der Server soll nicht mehr wecken, und
      // die Hülle braucht keinen Plan mehr vorzuhalten.
      await syncReminderTitlesToNative([]);
      logDiag("day", "reminder times → server", "count=0 push=off");
      return await postReminders(deviceId, signingKey, []);
    }
    const now = Date.now();
    // Abgelaufenes wegräumen, bevor gelesen wird — in den eigenen Apps löscht
    // kein Service Worker mehr hinter dem Feuern her.
    await prunePastReminders(now - PRUNE_AFTER_MS);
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
      logDiag("day", "reminder times → server", `count=0 lokal=${nativeLocal ? 'huelle' : 'geraet'}`);
      return await postReminders(deviceId, signingKey, []);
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
    logDiag("day", "reminder times → server", `count=${out.length}`);
    return await postReminders(deviceId, signingKey, out);
  } catch {
    return false;
  }
}
