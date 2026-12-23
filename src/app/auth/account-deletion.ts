// Aufgabe 1137a: endgültige Konto-Löschung — Server-Cleanup + Lokal-Wipe.
//
// Wird sowohl vom manuellen Reset (Settings → Gefahrenzone) als auch vom
// Auto-Reset-Pfad (Server-Antwort 410 / WS account_deleted / auth_error
// account_deleted) genutzt. Der Server-Cleanup ist Voraussetzung für den
// manuellen Reset; beim Auto-Reset hat der Server schon gelöscht, dort wird
// nur noch lokal gewipt.

import { loadIdentity, getSigningKey } from '@/app/auth/identity';
import { LOCALE_DB_NAME } from "@/i18n/locale-store";
import { signData } from '@/app/auth/crypto';
import { wipeCloudMasterKey } from '@/app/lib/cloud-crypto';
import { clearStorageMirror } from '@/app/lib/native/storage-mirror';
import { clearIdbMirror } from '@/app/lib/native/idb-mirror';
import { clearHandover } from '@/app/lib/native/handover';
import { writeLocal, movedLocalKey } from "@/app/lib/local-store";
import { askAccountTruth } from '@/app/lib/account-truth';
import { nativeSetWeatherWidgetLocation } from '@/app/lib/native/bridge';

// 3274: `scope` — what the server deleted. From a separated profile only that
// profile (`'profile'`); from the main profile the whole account with all its
// profiles (`'account'`).
export type DeleteAccountScope = 'account' | 'profile';

export type DeleteAccountResult =
  | { ok: true; deletedCount: number; scope: DeleteAccountScope }
  | { ok: false; error: string };

// 2941f: Riegel „eine Löschung, die die Person gedrückt hat, läuft". Der Server
// schickt `account_deleted` an die eigenen Sockets, BEVOR seine HTTP-Antwort
// hier ankommt; der Weckruf führt über `askAccountTruth` (410) zu
// `endAccountSession` (App.tsx), und dessen Merker landete womöglich NACH
// `wipeLocalAccount` im frisch geleerten Speicher — das neue Konto startete dann
// in den Konto-Ende-Hinweis. Gesetzt VOR der Anfrage, nur im Speicher (der
// Reload am Ende nimmt ihn mit), gelöst, wenn die Anfrage scheitert.
let accountWipeInProgress = false;

/** Läuft gerade eine selbst ausgelöste Konto-Löschung? (`endAccountSession` hält dann still.) */
export function isAccountWipeInProgress(): boolean {
  return accountWipeInProgress;
}

// 2943 (E MED 10a): did the server's `account_deleted` push arrive while our own
// deletion ran (and `endAccountSession` stood down for it)? Then the account IS
// gone server-side, whatever our own HTTP request says afterwards — a lost answer
// must not leave the person on a deleted account with the session end suppressed.
let pushSeenDuringOwnWipe = false;

/**
 * 2943 (E MED 10a): `endAccountSession` (App.tsx) calls this when the server
 * announced the end of the account. True = our own deletion is running, the
 * caller stands down; {@link deleteAccountOnServer} then reports success even if
 * its own answer got lost, so the deletion path (farewell + wipe) finishes.
 */
export function noteAccountDeletedPushDuringOwnWipe(): boolean {
  if (accountWipeInProgress) pushSeenDuringOwnWipe = true;
  return accountWipeInProgress;
}

// Signiert mit dem privaten Schlüssel der eigenen Aregoland-ID und ruft
// POST /account/delete auf. Der Server räumt dann alle Aregoland-IDs unter
// dem gemeinsamen EUDI-Hash (oder nur die eine ID, wenn kein EUDI verknüpft).
// 3274: aus einem abgespaltenen Profil nur dieses Profil — `scope` sagt es.
//
// 2941bj: `beforeSend` (the farewell) runs only once the deletion is as
// certain as it can be before the request leaves: signed (a cancelled
// fingerprint/passkey stops here) AND the server answers. `/account/delete`
// closes this device's sockets, so the farewell cannot wait for its answer;
// but announcing „deleted" to contacts and houses for an account that then
// lives on is a false statement nobody can take back (space-farewell.ts).
// The window left is a server error between the probe and the request.
export async function deleteAccountOnServer(
  opts: { beforeSend?: () => Promise<void> } = {},
): Promise<DeleteAccountResult> {
  const identity = loadIdentity();
  if (!identity) return { ok: false, error: 'no_identity' };
  const timestamp = new Date().toISOString();
  const dataToSign = identity.deviceId + 'delete-account' + timestamp;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), dataToSign);
  } catch (err) {
    return { ok: false, error: `sign_failed:${(err as Error).message}` };
  }
  if (opts.beforeSend) {
    if (!(await serverAnswers())) return { ok: false, error: 'network:server_unreachable' };
    // The farewell is capped (FAREWELL_TIMEOUT_MS, 6 s); the signed timestamp
    // stays valid for 5 minutes on the server.
    await opts.beforeSend();
  }
  accountWipeInProgress = true;
  pushSeenDuringOwnWipe = false;
  // 3301 (H5f): the page is always the main identity (one view) — the
  // fallback when the server's answer does not name the scope is the account.
  const localScope: DeleteAccountScope = 'account';
  const result = await postAccountDelete(identity.deviceId, signature, timestamp, localScope);
  if (result.ok) return result;
  if (await deletedAfterAll(result.error)) return { ok: true, deletedCount: 0, scope: localScope };
  accountWipeInProgress = false;
  return result;
}

/**
 * 2943 (E MED 10a): the request failed, but the account may be gone anyway —
 * the server's push came in meanwhile, or the answer of a deletion that went
 * through was lost (a retry then meets `invalid_signature`: the server no longer
 * knows the id). Ask once; only a clear "deleted" counts.
 */
async function deletedAfterAll(error: string): Promise<boolean> {
  if (pushSeenDuringOwnWipe) return true;
  if (error !== 'invalid_signature' && !error.startsWith('network:')) return false;
  const identity = loadIdentity();
  if (!identity) return false;
  const truth = await askAccountTruth(identity).catch(() => null);
  return truth?.status === 'deleted' || pushSeenDuringOwnWipe;
}

/** 2941bj: does our server answer at all right now? (`/api/health`, never throws) */
async function serverAnswers(): Promise<boolean> {
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    return r.ok;
  } catch {
    return false;
  }
}

async function postAccountDelete(deviceId: string, signature: string, timestamp: string, localScope: DeleteAccountScope): Promise<DeleteAccountResult> {
  // 379e: Kein Pre-Key-Bundle mehr auf dem Server (der Server hält keinen
  // Schlüssel-Vorrat) — nichts vorab zu löschen. Der lokale Wipe entfernt das
  // gelernte Bundle und die eigene Signal-Identität ohnehin.
  try {
    const resp = await fetch('/account/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: deviceId,
        signature,
        timestamp,
      }),
    });
    if (!resp.ok) {
      let error = `http_${resp.status}`;
      try { const data = await resp.json(); if (data?.error) error = data.error; } catch {}
      return { ok: false, error };
    }
    const data = await resp.json();
    const scope: DeleteAccountScope = data?.scope === 'profile' || data?.scope === 'account' ? data.scope : localScope;
    return { ok: true, deletedCount: data?.deleted_count ?? 0, scope };
  } catch (err) {
    return { ok: false, error: `network:${(err as Error).message}` };
  }
}

/**
 * 2941f: IndexedDB-Datenbanken löschen und AUF JEDE WARTEN. Vorher fiel
 * `deleteDatabase` nur an — der Aufrufer lud sofort neu, und ob die Datenbank
 * dann schon weg war, entschied der Zufall. Ein blockiertes Löschen (eine noch
 * offene Verbindung) hält nicht ewig auf: die Anfrage bleibt beim Browser
 * stehen und läuft, sobald die Seite weg ist.
 */
async function deleteDatabasesExcept(keep: ReadonlySet<string>): Promise<void> {
  try {
    if (!indexedDB.databases) return;
    const dbs = await indexedDB.databases();
    await Promise.all(dbs.map((db) => new Promise<void>((resolve) => {
      if (!db.name || keep.has(db.name)) { resolve(); return; }
      try {
        const req = indexedDB.deleteDatabase(db.name);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      } catch { resolve(); }
    })));
  } catch {}
}

/**
 * Präfix des Workbox-Precache (`precacheAndRoute` in sw.ts, Standard-Name
 * `workbox-precache-v2-<scope>`). 2941f: Er hält die App selbst — HTML, Skripte,
 * Übersetzungen des Builds —, keine Zeile Konto-Daten. Mitgelöscht startete die
 * App danach ohne Netz nicht mehr (der Navigations-Rückfall in sw.ts findet kein
 * `index.html`), bis eine neue Version den Worker neu installiert.
 */
const APP_SHELL_CACHE_PREFIX = 'workbox-precache';

/** Alle Caches außer der App-Hülle löschen (awaited). */
async function deleteCachesKeepingAppShell(): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const names = await caches.keys();
    for (const name of names) {
      if (name.startsWith(APP_SHELL_CACHE_PREFIX)) continue;
      try { await caches.delete(name); } catch {}
    }
  } catch {}
}

// Vollständiger lokaler Wipe: alle aregoland_*-localStorage-Keys (inkl.
// Multi-Profil-Namespaces), sessionStorage, IndexedDB-Datenbanken und
// Service-Worker-Caches.
//
// 2099b: DIE EINE STELLE, an der ein Konto lokal verschwindet — und seit jetzt
// ruft JEDER Wipe-Pfad sie auf. Hier stand „Identisch mit dem heutigen
// onResetAccount-Handler in App.tsx, jetzt zentralisiert für Wiederverwendung":
// das war bei 1137a wahr und wurde danach falsch, weil der Handler nie
// umgestellt wurde und die Abschrift stehenblieb, während diese Funktion
// weiterging (**A22** — eine Kopie stimmt nur bis zur ersten Änderung, und wer
// nur die Kopie liest, merkt davon nichts). Ihm fehlten die beiden
// Spiegel-Räumungen unten, und damit kam das gelöschte Konto auf den nativen
// Hüllen beim nächsten Start zurück. Der Satz ist jetzt keine Behauptung über
// eine zweite Stelle mehr, sondern eine über diese: wer einen neuen Wipe-Pfad
// baut, ruft hier auf, statt abzuschreiben.
//
// 2949 (J F5): `false` = a native mirror file stayed (the clears list again
// after deleting). The local wipe still runs, but the next start of the shell
// would restore the account from those leftovers — whoever wipes must not
// report „gone" then. Browser/PWA: always `true`.
export async function wipeLocalAccount(): Promise<boolean> {
  // Speicher-Umbau: ZUERST die nativen Spiegel räumen (awaited, verstummt sie
  // auch) — sonst spielte die Boot-Rückholung das bewusst gelöschte Konto beim
  // nächsten Start aus dem Spiegel zurück. Browser/PWA: No-Op.
  accountWipeInProgress = true;
  const mirrorsCleared = await clearNativeMirrors();
  // 2944d #3: Erinnerungs-Plan + Wecker und Widget-Schnappschuss der Hülle
  // (beide mit Titeln) räumen — sonst klingelt/zeigt das gelöschte Konto weiter.
  try { await (await import('@/app/lib/reminder-sync')).wipeDeviceReminderMirrors(); } catch {}
  // 597j/597cw: the autofill service's and the passkey provider's sealed copies lie outside the WebView storage too.
  try { await (await import('@/app/lib/passwords/autofill-sync')).wipeAutofillCopy(); } catch {}
  try { await (await import('@/app/lib/passwords/passkey-sync')).wipePasskeyCopy(); } catch {}
  // The weather widget's own copy of the location (native prefs) goes too —
  // otherwise it keeps the city and polls Open-Meteo for it.
  try { nativeSetWeatherWidgetLocation(''); } catch {}
  try { localStorage.clear(); } catch {}
  try { sessionStorage.clear(); } catch {}
  // Cloud-Master-Key explizit + awaited vernichten — der generische
  // databases()-Sweep unten ist nicht überall verfügbar.
  try { await wipeCloudMasterKey(); } catch {}
  await deleteDatabasesExcept(new Set());
  await deleteCachesKeepingAppShell();
  return mirrorsCleared || clearNativeMirrors();
}

/**
 * Both native mirrors (storage + IndexedDB); `true` only if both are empty.
 * A wipe calls it FIRST (it also silences the mirrors) and, if a file stayed,
 * once more at its end: a file held a moment ago (a flush finishing, a scanner
 * on the desktop) is often free by then.
 */
async function clearNativeMirrors(): Promise<boolean> {
  const kv = await clearStorageMirror().catch(() => false);
  const idb = await clearIdbMirror().catch(() => false);
  // N4 (3501): the handover file holds all of it — it goes too.
  const handover = await clearHandover().catch(() => false);
  return kv && idb && handover;
}

// 1347l: Was hier verschwindet, kann NIEMAND für den Nutzer zurückholen — der
// Server hält nichts davon (**S2**). Ein Verwalter verliert dabei auch die Namen
// und Kassenbücher seiner Kinder: die liegen nur auf seinen Geräten (368i/11.14).
// Hat er ein zweites eigenes Gerät, bringt der Abgleich das meiste zurück; hat er
// keines, ist es weg. Der Bestätigungs-Dialog sagt das jetzt vorher
// (`settings.localDeleteConfirmDesc`) — vorher stand dort nur, was BLEIBT, plus
// die für ein Ein-Geräte-Konto schlicht falsche Zusage „beim nächsten Start
// kannst du die Daten wiederherstellen". Wer diese Liste unten ändert, ändert
// den Text mit.
//
// Aufgabe 1137b: „Lokal löschen" — leert App-Cache und alle Konto-Daten,
// behält aber Auth-Material (Aregoland-ID + Schlüssel + EUDI-Hash) und
// UI-Settings (Sprache, Dunkelmodus). Nach `location.reload()` startet die
// App direkt ins Dashboard (Identity-Guard hat eine intakte Identity vor sich)
// und die normalen Sync-Pfade (Heartbeat, /whoami, Device-Sync,
// Contact-Sync, Calendar-Sync, Tasks-Sync, Auto-Backup-Pull) füllen die
// leere App wieder — wie nach einer längeren Offline-Phase. Bewusst kein
// Welcome-Override-Schritt (CEO 1137b Variante A): „nur Cache leeren"-User
// erwartet sein Dashboard, kein Wiederherstellungs-Dialog.
//
// Push-Subscription bleibt unverändert: das Web-Push-Abo (350a, VAPID) lebt im
// Service Worker (pushManager), nicht in localStorage/IndexedDB — der Cache-Wipe
// lässt SW + Abo intakt. Beim nächsten Start registriert
// `ensureWebPushSubscription` das bestehende Abo erneut beim Server.
const LOCAL_DELETE_PRESERVED_KEYS = [
  'aregoland_identity',
  'aregoland_eudi_hash',
  'aregoland_pending_attestation',
  // 1056m: Der Merker „das Onboarding ist durch" (auth/fsk.ts). Er gehört zur
  // Identität, die hier stehenbleibt — fiele er weg, landete ein FSK-0-Konto nach
  // dem Cache-Leeren wieder in der Tür-Auswahl und würde ein zweites Mal angelegt.
  'aregoland_onboarding_done',
  // 635 (Schicht 2): der Konto-Schlüssel ist Identitäts-Material der Person (wie die
  // Geräte-Identität) — er muss „Lokal löschen" überleben, sonst entstünde ein neuer
  // Anker und konto-gebundene Kontakte würden bis zur Konvergenz-Wiederherstellung
  // über den Geräte-Sync ihre Geräte-Listen nicht mehr annehmen.
  'aregoland_account_key',
  // 2943 — die vier Begleiter des Konto-Schlüssels, je nach ihrem Zweck entschieden:
  //  • `_retired`: die privaten Teile abgelöster eigener Schlüssel. Einziger Zweck:
  //    gekaufte Downloads öffnen, die noch auf sie ausgestellt sind (**P15**). Sie
  //    reisen nie (stays: secret) — fielen sie hier weg, kämen sie nie zurück.
  //  • `_lineage`: welche Konto-Schlüssel dieses Gerät als abgelöst KENNT. Das ist
  //    ein Schutz-Gedächtnis wie der Verwalter-Merker unten: ginge es verloren,
  //    nähme dieses Gerät den abgelösten Schlüssel eines entfernten Geräts
  //    wieder an, bis die Kette erneut vorbeikommt.
  //  • `_cert`: die Beglaubigung des (behaltenen) Konto-Schlüssels durch den
  //    (behaltenen) Geräte-Schlüssel. Bleibt gültig; neu bilden kostet auf einem
  //    Fingerabdruck-Konto einen Touch, bis dahin reiste der Koppel-Code ohne Anker.
  //  • `account_device_binding`: die Gegenrichtung — ebenfalls an beide behaltenen
  //    Schlüssel gebunden; neu gebildet würde sie still, aber erst nach dem Start.
  'aregoland_account_key_retired',
  'aregoland_account_key_lineage',
  'aregoland_account_key_cert',
  'aregoland_account_device_binding',
  // 662: das Konto-Geheimnis (Seed für Sync-/Cloud-Schlüssel, account-secret.ts)
  // ist ebenso Identitäts-Material — ginge es beim „Lokal löschen" verloren,
  // würde dieses Gerät ein neues (falsches) erzeugen und könnte den Geräte-
  // Abgleich und die Cloud-Sicherung des Kontos nicht mehr entschlüsseln.
  'aregoland_account_secret',
  // 685: Rotations-Begleiter des Konto-Geheimnisses — Lese-Gnadenfrist,
  // LWW-Zeitstempel und die offene Zustell-Liste einer laufenden Rotation
  // gehören zum selben Identitäts-Material und überleben „Lokal löschen" mit.
  'aregoland_account_secret_prev',
  // 1531: lokaler Ablauf-Stempel der Lese-Gnadenfrist — gehört zu `_prev` und
  // muss mit ihm zusammen überleben, sonst begänne die Frist nach „Lokal löschen"
  // von vorn.
  'aregoland_account_secret_prev_at',
  'aregoland_account_secret_rotated_at',
  'aregoland_account_secret_rotation_pending',
  // 1061: das Entsperr-Geheimnis (auth/unlock-secret.ts) samt LWW-Stempel. Es ist
  // der Wert, gegen den dieses Gerät aufsperrt — fiele er beim „Lokal löschen"
  // weg, stünde das Gerät wieder auf dem alten Server-Anker, obwohl der Mensch
  // längst den neuen Wert aufgeschrieben hat. Bei einem Einzel-Gerät käme er
  // mangels Abgleich-Partner auch nie zurück.
  'aregoland_unlock_secret',
  'aregoland_unlock_secret_at',
  // 2941cq: the account's proof fingerprint and its stamp. Gone after „Lokal
  // löschen", this device would accept any suspension again, and the first
  // record the sync brought would stand — whoever sent it.
  'aregoland_account_proof_fp',
  'aregoland_account_proof_fp_at',
  // 5356ah: a new recovery key waiting its 7 days, its stop, and when this
  // device first saw it — gone after „Lokal löschen", a stop would be lost
  // and the 7 days would start again.
  'aregoland_account_proof_pending',
  'aregoland_account_proof_pending_at',
  'aregoland_account_proof_pending_seen',
  // 835: Replay-Schutz-Merker der Verwalter-Freigaben/-Widerrufe (High-Water pro
  // Kontakt, guardian-grant-ledger.ts). Muss „Lokal löschen" überleben —
  // sonst stünde der Stand nach dem Cache-Leeren wieder leer und der Server könnte
  // eine längst widerrufene, echt signierte Freigabe erneut einspielen (der Kontakt
  // käme zurück). Wie Identitäts-Material behalten; der Voll-Reset (wipeLocalAccount)
  // räumt ihn über localStorage.clear bewusst mit ab (neues Konto = frischer Stand).
  'aregoland_guardian_grant_ledger',
  // 2941br (CEO): the privacy consent stays. The person on this device consented,
  // the account stays, and there is nothing new to consent to. Cleared, it was
  // never asked again (the only gate sits in onboarding, which stays done), and
  // the notification request waited for it forever (BackgroundPiece, 2942).
  'aregoland_privacy_consent',
  'aregoland_language',
  'aregoland_boot_language',
  'aregoland_dark_mode',
] as const;

// Schlüssel-Präfixe, deren komplette Familie erhalten bleibt — UI-Vorlieben mit
// pro-Identität-Suffix, die es nur lokal gibt (kein Server-Sync). Die
// Wetter-Ansicht-Konfiguration (`aregoland.weather.view.v1.<id>`) zählt wie
// Sprache/Dunkelmodus zu den bewusst behaltenen UI-Einstellungen — ginge sie
// beim „Lokal löschen" verloren, käme sie mangels Sync nie zurück (Audit
// 109/3.12).
const LOCAL_DELETE_PRESERVED_PREFIXES = [
  'aregoland.weather.view.v1.',
  // Anzahl der Stunden-Vorschau im Dashboard-Kopf (Aufgabe 438) — gleiche
  // bewusst behaltene UI-Einstellung wie die View-Konfiguration.
  'aregoland.weather.headerHours.v1.',
] as const;

/** `false` = a native mirror file stayed, as with {@link wipeLocalAccount}. */
export async function wipeLocalCacheKeepIdentity(): Promise<boolean> {
  // 2941f: die nativen Spiegel ZUERST, wie bei `wipeLocalAccount`. Sonst spielte
  // die Boot-Rückholung (storage-mirror-boot.ts, `restoreIdbIfWiped`) die eben
  // gelöschten Signal- und MLS-Bestände beim nächsten Start der Hülle aus dem
  // Spiegel zurück — im Browser blieben sie weg, in der Hülle kamen sie wieder.
  // Die behaltenen Schlüssel unten spiegelt der nächste Start neu.
  const mirrorsCleared = await clearNativeMirrors();
  // 2944d #3: wie beim Voll-Reset — die Abschriften in der Hülle gehen mit.
  try { await (await import('@/app/lib/reminder-sync')).wipeDeviceReminderMirrors(); } catch {}
  // 597j/597cw: the autofill service's and the passkey provider's sealed copies lie outside the WebView storage too.
  try { await (await import('@/app/lib/passwords/autofill-sync')).wipeAutofillCopy(); } catch {}
  try { await (await import('@/app/lib/passwords/passkey-sync')).wipePasskeyCopy(); } catch {}
  // The home-screen widget keeps its own copy of the active weather location
  // (native prefs) and would go on fetching for it — the list goes below.
  try { nativeSetWeatherWidgetLocation(''); } catch {}
  try {
    const preserved: Record<string, string> = {};
    for (const k of LOCAL_DELETE_PRESERVED_KEYS) {
      const v = localStorage.getItem(k);
      if (v !== null) preserved[k] = v;
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && LOCAL_DELETE_PRESERVED_PREFIXES.some((p) => k.startsWith(p))) {
        const v = localStorage.getItem(k);
        if (v !== null) preserved[k] = v;
      }
    }
    localStorage.clear();
    for (const [k, v] of Object.entries(preserved)) {
      // Ein Umzug über das Leeren hinweg, kein eigener Schlüssel (1685): der Wert
      // war eben noch da und kommt unverändert zurück.
      writeLocal(movedLocalKey(k), v);
    }
  } catch {}
  try { sessionStorage.clear(); } catch {}
  // Parität zum alten localStorage-Stand: „Lokal löschen" nahm den Cloud-
  // Master-Key immer mit — jetzt lebt er in IndexedDB, darum explizit.
  try { await wipeCloudMasterKey(); } catch {}
  // Die Sprach-Ablage bleibt (Card 0.30). Oben wird `aregoland_language`
  // bewusst behalten — die zugehörigen Texte mitzulöschen hieße, die App
  // käme nach dem Neuladen nur mit Netz wieder in ihrer Sprache hoch.
  // Konto-Daten stehen da nicht drin, nur Übersetzungen.
  await deleteDatabasesExcept(new Set([LOCALE_DB_NAME]));
  await deleteCachesKeepingAppShell();
  return mirrorsCleared || clearNativeMirrors();
}
