// Wächter: Ein ANRUF hängt nicht am Benachrichtigungs-Schalter.
//
// Aras' Entscheidung (Deckblatt 905): „das ist ein Anruf und nicht
// Benachrichtigung, das dürfe sowieso auf gar kein Fall zusammen gekoppelt
// werden." Wer Meldungen abschaltet, bleibt telefonisch erreichbar.
//
// Der reale Schaden vorher: Bei Kind-Konten ist der Master-Schalter ab Werk
// aus. Weil die Anruf-Anzeige zusätzlich an ihm hing, klingelte ein gesperrtes
// Kind-Handy NIE — auch nicht für den eigenen Verwalter. Nichts wurde rot,
// der Anruf verschwand still.
//
// Dazu der zweite Riegel aus derselben Runde: In der nativen Hülle darf die
// WEB-Notification-Erlaubnis den Push-Schalter weder sperren noch auf „aus"
// zwingen — die WebView bekommt sie dort nie, meldet also dauerhaft „denied".
// Solange das galt, ließ sich der Schalter am Handy gar nicht einschalten und
// sagte auch nicht, warum.
//
// Läuft als:  npx tsx tests/call-not-notification.smoke.mjs
//
// WHAT IS DRIVEN, NOT READ (2373b). The checks used to be exact strings in a
// sliced window of raw text, so a re-coupling to the master switch in other
// words or just outside the window kept the test green (1352h). Now:
//   * 2 web: the `push` listener of `src/sw.ts` is cut out and driven with the
//     notification settings under the test's control — with the master
//     switch OFF and calls ON a call must still ring; with calls OFF it must
//     not (counter-probe).
//   * 1 native: Kotlin has no parser here, so the shell is read with its
//     comments removed (`kotlinCode`, local) and the WHOLE path from the top of
//     `onMessageReceived` to each call notification must not read
//     `pushEnabled(` — not just a window around the gate.
//   * 3 capability: `notifCapability` is cut out and driven: in the native
//     shell a web permission of "denied" must not count; the tab is read with
//     comments removed.
// Measured mutants (each red twice): in sw.ts `if ((await
// loadNotifPrefs()).push === false) { await showQuietWakeup(); return; }`
// before `const prefs = await loadNotifPrefs();`, and `if (!prefs.calls ||
// prefs.push === false)` -> 2; in AregolandFcmService.kt `if
// (!NotifPrefsStore.pushEnabled(applicationContext)) return` at the top of
// the `call` branch or of the `callcancel` branch -> 1; in notifCapability
// `if (false)` before `if (shell) {` -> 3.

import { readFileSync } from 'fs';
import { ts, code, cut, drive } from './harness/source-reader.mjs';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

/**
 * Kotlin source with its comments blanked (`//` to the end of the line, and
 * block comments, which nest in Kotlin); string literals and their `${…}`
 * templates stay as they are, so a `//` inside a string is not a comment.
 * Local to this test (2373b): the shared reader only knows TS/JS.
 */
function kotlinCode(text) {
  const out = text.split('');
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  // The end of the string literal opened at `i` (a `${…}` template inside
  // may hold strings of its own, e.g. `"${data["_t"]}"`).
  const stringEnd = (i) => {
    const q = text[i];
    let k = i + 1;
    while (k < text.length && text[k] !== q && text[k] !== '\n') {
      if (text[k] === '\\') { k += 2; continue; }
      if (q === '"' && text.startsWith('${', k)) {
        let depth = 1; k += 2;
        while (k < text.length && depth > 0) {
          if (text[k] === '"' || text[k] === "'") { k = stringEnd(k); continue; }
          if (text[k] === '{') depth++;
          else if (text[k] === '}') depth--;
          k++;
        }
        continue;
      }
      k++;
    }
    return k + 1;
  };
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('"""', i)) { const e = text.indexOf('"""', i + 3); i = e < 0 ? text.length : e + 3; continue; }
    const c = text[i];
    if (c === '"' || c === "'") { i = stringEnd(i); continue; }
    if (text.startsWith('//', i)) { const e = text.indexOf('\n', i); const end = e < 0 ? text.length : e; blank(i, end); i = end; continue; }
    if (text.startsWith('/*', i)) {
      let depth = 0; let k = i;
      do {
        if (text.startsWith('/*', k)) { depth++; k += 2; } else if (text.startsWith('*/', k)) { depth--; k += 2; } else k++;
      } while (depth > 0 && k < text.length);
      blank(i, k); i = k; continue;
    }
    i++;
  }
  return out.join('');
}

const fcm = kotlinCode(read('desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandFcmService.kt'));
const sw = code('src/sw.ts');
const tab = code('src/app/components/settings/NotificationsTab.tsx');
const cap = code('src/app/lib/notif-capability.ts');

// ── 1. Native Hülle: Anruf + verpasster Anruf ohne Master-Schalter ───────────
{
  // Der `call`-Zweig: vom Gate bis zum Anzeigen der Anruf-Benachrichtigung.
  const i = fcm.indexOf('IncomingCallNotifier.show(applicationContext, room, callType)');
  warnPoint(i > 0, 'Anruf-Anzeige in der Hülle gefunden');
  const gate = fcm.slice(fcm.lastIndexOf('if (!AppVisibility.visible.get()', i), i);
  warnPoint(/callsEnabled\(/.test(gate), 'Anruf prüft weiterhin den Anruf-Schalter');
  warnPoint(!/pushEnabled\(/.test(gate), 'Anruf hängt NICHT mehr am Master-Schalter push');

  // Der verpasste Anruf (callcancel) — dieselbe Regel.
  const j = fcm.indexOf('MissedCallNotifier.show(');
  warnPoint(j > 0, 'Verpasster-Anruf-Anzeige gefunden');
  const gate2 = fcm.slice(fcm.lastIndexOf('if (wasRinging', j), j);
  warnPoint(/callsEnabled\(/.test(gate2), 'verpasster Anruf prüft den Anruf-Schalter');
  warnPoint(!/pushEnabled\(/.test(gate2), 'verpasster Anruf hängt NICHT mehr am Master-Schalter');

  // Not just the window around the gate: on the WHOLE way from the top of
  // onMessageReceived to each call notification, nothing may read the master
  // switch (a `return` on it anywhere before would silence the call just the
  // same, in other words).
  const start = fcm.indexOf('override fun onMessageReceived(');
  warnPoint(start > 0, 'onMessageReceived in der Hülle gefunden');
  const wegAnruf = start > 0 && i > start ? fcm.slice(start, i) : '';
  const wegVerpasst = start > 0 && j > start ? fcm.slice(start, j) : '';
  warnPoint(wegAnruf.includes('callsEnabled('), 'counter-probe: the way to the call notification is read (it holds the calls switch)');
  warnPoint(wegAnruf && !/pushEnabled\(/.test(wegAnruf),
    'on the whole way to the call notification nothing reads the master switch push');
  warnPoint(wegVerpasst && !/pushEnabled\(/.test(wegVerpasst),
    'on the whole way to the missed-call notification nothing reads the master switch push');

  // Gegenprobe: Für NACHRICHTEN muss der Master weiterhin gelten — sonst hätte
  // der Fix zu viel abgeräumt.
  warnPoint(/kind != null && kind != "sync"[\s\S]{0,200}pushEnabled\(/.test(fcm),
    'Nachrichten-Meldungen hängen weiterhin am Master-Schalter');
}

// ── 2. Web/PWA: dieselbe Trennung ───────────────────────────────────────────
{
  const i = sw.indexOf('const prefs = await loadNotifPrefs();', sw.indexOf('data._t === "call"'));
  warnPoint(i > 0, 'Anruf-Gate im Service Worker gefunden');
  const gate = sw.slice(i, i + 220);
  warnPoint(/if \(!prefs\.calls\)/.test(gate), 'Service Worker prüft den Anruf-Schalter');
  warnPoint(!/!prefs\.push \|\| !prefs\.calls/.test(gate), 'Service Worker koppelt Anruf NICHT mehr an push');

  // Driven: the real `push` listener, with the settings handed in by the test.
  // What goes out is the measurement: a call notification, or the quiet one.
  const zuhoerer = cut('src/sw.ts', (n) => ts.isCallExpression(n) && n.expression.getText().replace(/\s+/g, '') === 'self.addEventListener'
    && ts.isStringLiteral(n.arguments[0]) && n.arguments[0].text === 'push');
  const fn = zuhoerer.node?.arguments[1];
  ok(!!fn, 'der push-Zuhörer des Service Workers ist geschnitten');
  if (fn) {
    const raus = [];
    let prefs = null;
    const push = drive(fn.getText(), {
      isDeviceLocked: async () => false,
      isCallRoomAllowed: async () => true,
      hasVisibleClient: async () => false,
      notifyOpenClients: async (m) => { raus.push({ seite: m }); return false; },
      pokeOpenClients: async (m) => { raus.push({ seite: m }); return false; },
      showQuietWakeup: async () => { raus.push({ still: true }); },
      loadNotifPrefs: async () => ({ ...prefs }),
      // 2958: nothing pushed from a page — the German defaults.
      loadNotifTexts: async () => ({ ...(await import('../src/app/lib/notif-text-table.ts')).NOTIF_TEXT_DEFAULTS }),
      self: { registration: {
        showNotification: async (titel, opts) => { raus.push({ meldung: titel, opts }); },
        getNotifications: async () => [],
      } },
    }, { strict: true, name: 'src/sw.ts' }).value;
    const anruf = async (p) => {
      prefs = p;
      raus.length = 0;
      let lauf = Promise.resolve();
      push({ data: { json: () => ({ _t: 'call', room: 'room-a', callType: 'audio' }) }, waitUntil: (w) => { lauf = w; } });
      await lauf;
      return {
        klingelt: raus.some((r) => r.opts?.data?.type === 'call' && r.opts?.requireInteraction === true),
        still: raus.some((r) => r.still),
      };
    };
    const normal = await anruf({ push: true, calls: true, sounds: true });
    ok(normal.klingelt, 'counter-probe: driven, a call rings with push and calls on');
    const ohneMeldungen = await anruf({ push: false, calls: true, sounds: true });
    ok(ohneMeldungen.klingelt && !ohneMeldungen.still,
      'driven: with the master switch push OFF and calls ON the call still rings — a call is not a notification');
    const ohneAnrufe = await anruf({ push: true, calls: false, sounds: true });
    ok(!ohneAnrufe.klingelt && ohneAnrufe.still, 'counter-probe: with calls OFF the call does not ring (only the quiet notification)');
  }
}

// ── 3. Der Push-Schalter lässt sich in der nativen Hülle umlegen ────────────
{
  warnPoint(/key === "push" && !notif\.push && !isNativeShell\(\)/.test(tab),
    'Umschalten: Browser-Riegel greift nur außerhalb der nativen Hülle');
  warnPoint(/const pushBlocked = !isNativeShell\(\)/.test(tab),
    'Anzeige: „blockiert" gilt nur außerhalb der nativen Hülle');
  // 1336: Der Hinweis steht nicht mehr IN der Karte „Grundeinstellungen",
  // sondern ganz oben auf der Seite — dort stand er hinter einer zugeklappten
  // Karte und erreichte niemanden (siehe 2.4.9). Die Eigenschaft, die dieser
  // Wächter schützt, ist unverändert: Er darf seine Bedingung NICHT selbst
  // zusammenbauen, sondern kommt aus EINER abgeleiteten Stelle. Baut sie jemand
  // erneut aus `Notification.permission` zusammen, taucht der Kasten in der
  // nativen Hülle auf — dort ist die Web-Erlaubnis bedeutungslos und meldet
  // dauerhaft „denied", also sähe JEDER Android-Nutzer „Meldungen sind
  // blockiert", während sein Handy tadellos meldet.
  warnPoint(/const cap = notifCapability\(\)/.test(tab),
    'die Bedingung stammt aus notifCapability() — einer Stelle');
  warnPoint(/const deadText =[\s\S]{0,600}notifDead/.test(tab),
    'der Hinweis-Text wird daraus EINMAL abgeleitet (deadText)');
  warnPoint(/\{deadText && \(/.test(tab),
    'der Hinweis hängt an genau diesem Wert (nicht an einer zweiten Kopie)');
  // Und die Quelle selbst muss die native Hülle abfangen, BEVOR die
  // Web-Erlaubnis überhaupt gelesen wird. Genau diese Reihenfolge ist der
  // Schutz — steht sie andersherum, greift der Riegel wieder am Handy.
  // Über Positionen statt über einen Abstands-Regex: Der Abstand wächst mit
  // jedem Kommentar dazwischen, und ein zu enges Fenster ließe den Wächter
  // eines Tages rot werden, ohne dass sich die Reihenfolge geändert hat.
  const capFn = cap.slice(cap.indexOf('export function notifCapability('));
  const shellAt = capFn.indexOf('getShellInfo()');
  const permAt = capFn.indexOf('browserPermission()');
  warnPoint(shellAt >= 0 && permAt >= 0 && shellAt < permAt,
    'notifCapability fragt die native Hülle ab, BEVOR die Web-Erlaubnis zählt');
  // Und der Hüllen-Zweig muss dort auch wirklich AUSSTEIGEN (eigenes return),
  // sonst liefe die Erlaubnis-Prüfung darunter trotzdem noch mit.
  warnPoint(/if \(shell\) \{\s*return \{/.test(capFn),
    'und steigt in diesem Zweig sofort aus (eigenes return)');

  // Driven: the real notifCapability, with the shell and the web permission
  // handed in. In the native shell the WebView reports "denied" for good —
  // that must not count there.
  const capCut = cut('src/app/lib/notif-capability.ts', 'notifCapability');
  const permCut = cut('src/app/lib/notif-capability.ts', 'browserPermission');
  ok(!!capCut.text && !!permCut.text, 'notifCapability and browserPermission cut out of notif-capability.ts');
  if (capCut.text && permCut.text) {
    const lage = { shell: null, perm: 'denied', tauri: false };
    const browserPermission = drive(permCut.text, { Notification: { get permission() { return lage.perm; } } }, { strict: true }).value;
    const notifCapability = drive(capCut.text, {
      getShellInfo: () => lage.shell,
      isTauri: () => lage.tauri,
      browserPermission,
      // 3547: the shell's own permission, not measured here (null = as before 3547).
      shellPermission: null,
      navigator: {},
      window: {},
    }, { strict: true }).value;
    lage.shell = null; lage.perm = 'denied';
    ok(notifCapability().reason === 'permission-denied', 'counter-probe: in the browser a denied permission blocks (permission-denied)');
    // 5018: in the PC app (Tauri) the web view refuses by itself — no browser
    // settings to send the person to; the gap is ours.
    lage.tauri = true;
    const pc = notifCapability();
    ok(pc.reason === 'app-blocked' && pc.resolvableBy === 'us' && pc.systemNotifications === false,
      `driven: a denied permission in the PC app is app-blocked, ours to fix (reason ${pc.reason})`);
    lage.perm = 'default';
    ok(notifCapability().reason === 'permission-default', 'driven: an unasked PC app still offers to ask (permission-default)');
    lage.tauri = false; lage.perm = 'denied';
    lage.shell = { fcmAvailable: true };
    const nativ = notifCapability();
    ok(nativ.reason === 'ok' && nativ.systemNotifications === true && nativ.channel === 'fcm',
      `driven: in the native shell the denied web permission does not count (reason ${nativ.reason})`);
  }
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(failed ? 1 : 0);
