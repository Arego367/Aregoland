// Wächter: Auf dem BROWSER-Weg klingelt kein Fremder (Deckblatt 1654).
//
// Wer anrufen DARF, entscheidet das Empfänger-Gerät — der Push-Vermittler gatet
// bewusst nicht nach Beziehung (er kennt keine Kontakte, **S2**). Am Handy hielt
// diese Hälfte seit 550q (CallContactsStore/AregolandFcmService); im Browser
// hielt sie NIEMAND: der `_t:'call'`-Zweig in `src/sw.ts` las nur `data.room`
// und den eigenen Anruf-Schalter des Nutzers.
//
// Der gemessene Schaden (Tester 1652c/1654d, echter Service Worker, echte
// RFC-8291-Nutzlast): ein Unbeteiligter, der nur die Arego-ID kannte, erreichte
// ohne jede Behauptung „Eingehender Anruf" mit `requireInteraction` auf dem
// GESPERRTEN Bildschirm (**S16**) — Zeichen für Zeichen dieselbe Meldung wie ein
// echter Kontakt, beim Erwachsenen wie beim Kind-Konto mit FSK 0 — und die App
// zog die Leitung zu ihm hoch. Aras' Regel „ohne Kontakte gibt es keinen Anruf"
// (550n/550q) war auf diesem Weg gebrochen.
//
// Die Asymmetrie, die es so lange verdeckt hat: der SCHWERERE Weg gatete. Über
// Google geht die Raum-ID nur verschleiert (`rn`/`rt`) und wurde trotzdem gegen
// den gespiegelten Satz aufgelöst und geprüft; der Web-Push trägt sie im
// Klartext und wurde gar nicht geprüft.
//
// Läuft als:  npx tsx tests/call-stranger-gate.smoke.mjs

import { readFileSync } from 'fs';
import { stripText } from './harness/source-reader.mjs';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

/**
 * Kommentare raus, bevor über CODE geurteilt wird. Wer eine Stelle erklärt,
 * nennt dabei fast immer den Namen, um den es geht — die Erklärung „hier steht
 * KEIN notifyOpenClients" enthält das Wort und macht die Prüfung darunter still
 * falsch. Zeichenketten bleiben stehen: sie sind hier der gemessene Gegenstand
 * (Meldungstexte, Nachrichten-Typen).
 */
// 2373: read the way the compiler reads, not by regex — a `//` in a URL is no
// comment, and neither is a `/* … */` inside a string.
const nurCode = (t) => stripText(t);

// ── localStorage-Attrappe, BEVOR die App-Module geladen werden ───────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

const { callRoomAllowed, allowedCallRooms, computeCallContactsPayload } =
  await import('../src/app/lib/native-call-gate.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');

const ME = 'aaaa1111';
const FREUND = 'bbbb2222';
const FREMD = 'cccc3333';
const ERLAUBT = deriveRoomId(ME, FREUND);
const FREMDRAUM = deriveRoomId(ME, FREMD);

function welt({ fsk, calls, requests } = {}) {
  store.clear();
  // 2943bv: from 12 strangers are off until the person switches them on — an
  // opened account is one that did. 4936o: for calls that is „Anrufe von
  // Unbekannten" (`aregoland_unknown_call_policy`), no longer „Anfragen erlauben".
  if (calls) store.set('aregoland_unknown_call_policy', calls);
  if (requests) store.set('aregoland_contact_request_policy', requests);
  store.set('aregoland_identity', JSON.stringify({ deviceId: ME, publicKey: 'x' }));
  store.set('aregoland_contacts', JSON.stringify([
    { id: FREUND, name: 'Freund', categories: [], avatar: '', deviceId: FREUND },
  ]));
  if (fsk) store.set('aregoland_fsk', JSON.stringify(fsk));
}

// ── 1. Die Rechnung selbst — echt gefahren, nicht am Text abgelesen ──────────
{
  welt();
  // Positiv-Kontrolle zuerst: ohne sie ist „der Fremde kommt nicht durch" nicht
  // von „ich messe gar nichts" zu unterscheiden. Ein leerer Erlaubnis-Satz macht
  // JEDE Abweisung darunter trivial wahr.
  const rooms = allowedCallRooms();
  ok(rooms.includes(ERLAUBT), `Aufbau trägt: der Kontakt-Raum steht im Satz (${rooms.length} Raum/Räume)`);

  ok(callRoomAllowed(ERLAUBT) === true, 'Kontakt darf klingeln');
  ok(callRoomAllowed(FREMDRAUM) === false, 'Unbeteiligter darf NICHT klingeln');
  ok(callRoomAllowed('') === false, 'leerer Raum darf nicht klingeln');
  // Der Raum ist die ganze Eingabe des Angreifers: er darf sich nicht durch eine
  // andere Schreibweise desselben Paares hineinrechnen.
  ok(callRoomAllowed(`${ME}:${FREMD}`) === false, 'auch die andere Reihenfolge des Fremd-Paars nicht');
}

// ── 2. Das ZWEITE Feld: wer sich für Fremde geöffnet hat, klingelt weiter ────
// `allowStrangers` (`strangerCallsAllowed`) ist lebendig — FSK 16+ mit
// bestätigtem Alter, `SELF_UNLOCK_TESTPHASE = true` im Kern. Wer nur den
// Raum-Satz prüft, macht diesen Nutzer ohne Grund und ohne Hinweis taub
// (**P14** / **P16**), und zwar STILL: nichts wird rot, es klingelt bloß nicht mehr.
{
  // 2943bv: the same account WITHOUT switching on — strangers stay off by default.
  welt({ fsk: { level: 16, verified: true, method: 'eudi' } });
  ok(JSON.parse(computeCallContactsPayload()).allowStrangers === false, 'default (2943bv): never switched on, strangers stay off');
  ok(callRoomAllowed(FREMDRAUM) === false, 'default (2943bv): the stranger does not ring');

  // 4936o: the request switch alone no longer opens calls.
  welt({ fsk: { level: 16, verified: true, method: 'eudi' }, requests: 'allow' });
  ok(JSON.parse(computeCallContactsPayload()).allowStrangers === false, '4936o: „Anfragen erlauben" alone does not open calls');

  welt({ fsk: { level: 16, verified: true, method: 'eudi' }, calls: 'allow' });
  const p = JSON.parse(computeCallContactsPayload());
  ok(p.allowStrangers === true, 'Aufbau trägt: die Fremd-Erreichbarkeit ist offen');
  ok(callRoomAllowed(FREMDRAUM) === true, 'geöffnetes Konto: der Fremde klingelt weiter');

  // Gegenprobe, damit das Grün nicht bloß „die Prüfung fragt nichts" heißt:
  // dieselbe Stufe OHNE bestätigtes Alter schließt wieder zu.
  welt({ fsk: { level: 16, verified: false } });
  ok(JSON.parse(computeCallContactsPayload()).allowStrangers === false, 'ohne EUDI-Beleg wieder zu');
  ok(callRoomAllowed(FREMDRAUM) === false, 'ohne EUDI-Beleg klingelt der Fremde nicht');
}

// ── Gate-Namen ABLEITEN statt eintippen ─────────────────────────────────────
// Ein Wächter, der auf Namen zeigt, wird bei einer sauberen Umbenennung rot,
// obwohl nichts kaputt ist — und ein Eintrag, der bei fremden Umbauten falsch rot
// wird, wird irgendwann weggeklickt statt gelesen. Der Vertrag ist hier das
// gespiegelte Feld: die Funktion, die es liest UND die der Anruf-Zweig ruft, IST
// das Gate. (Gegenprobe: zwei konsequente Umbenennungen halten diesen Wächter
// grün, siehe Card 0.55.)
const swQuelle = read('src/sw.ts');
const swCode = nurCode(swQuelle);
const anrufZweigRoh = swCode.slice(swCode.indexOf('data._t === "call"'));
const anrufZweig = anrufZweigRoh.slice(0, anrufZweigRoh.indexOf('\n    if (data.kind === "deliver")'));
const swFunktionen = [...swCode.matchAll(/\n(?:async )?function (\w+)\(/g)]
  .map((m, i, all) => [m[1], m.index, all[i + 1]?.index ?? swCode.length]);
const [gateName, gateVon, gateBis] =
  swFunktionen.find(([n, a, b]) => swCode.slice(a, b).includes('allowStrangers') && anrufZweig.includes(n)) ?? [];
const gateKoerper = gateName ? swCode.slice(gateVon, gateBis) : '';

// ── 3. Die Naht zum Service Worker: EIN Satz, zwei Empfänger ────────────────
// Der Worker sieht den localStorage nicht und bekommt den Satz gespiegelt. Die
// Nutzlast ist dieselbe wie für die native Hülle — baut sich eine Seite ihren
// eigenen Satz, muss jede Verengung von `allowedCallRooms` (zuletzt 1650)
// zweimal nachgezogen werden, und die zweite vergisst man.
{
  welt();
  const gate = read('src/app/lib/native-call-gate.ts');
  const sw = read('src/sw.ts');

  const felder = Object.keys(JSON.parse(computeCallContactsPayload())).sort();
  // 3509p: dazu die Gruppen-Räume — sie lassen nur ein Gruppen-Klingeln durch.
  ok(felder.join(',') === 'allowStrangers,groupRooms,rooms', `Nutzlast trägt genau die drei Felder (${felder.join(',')})`);
  // Die Empfänger-Seite muss BEIDE lesen — und zwar IM GATE, nicht irgendwo in
  // der Datei: `rooms` ist ein Allerweltswort, das in `src/sw.ts` auch sonst
  // vorkommt. Eine Suche über die ganze Datei bleibt darum grün, während das
  // Gate das Feld gar nicht mehr befragt und jeden Raum durchlässt (gemessen als
  // Mutant M9 — er überlebte die Datei-weite Fassung dieser Zeile).
  warnPoint(!!gateKoerper, `Gate im Worker gefunden (${gateName ?? '-'})`);
  for (const f of felder) warnPoint(gateKoerper.includes(f), `das Gate im Worker liest \`${f}\``);
  // Und es muss sie BENUTZEN, nicht bloß erwähnen. Das Feld `rooms` steht auch in
  // der Form-Prüfung („ist überhaupt eine Liste da"), die Zeile darüber bleibt
  // also grün, wenn die Entscheidung selbst nur noch `!!room` fragt und jeden
  // Raum durchlässt — genau so gemessen (Mutant M9). Gefragt ist deshalb die
  // BEZIEHUNG: eine Mitgliedschafts-Prüfung des Raums im gespiegelten Satz.
  warnPoint(/rooms(\.includes|\.indexOf|\.some)\(/.test(gateKoerper) || /new Set\([^)]*rooms/.test(gateKoerper),
    'und entscheidet über die Mitgliedschaft des Raums im gespiegelten Satz');
  // Dasselbe fürs zweite Feld: es muss die Antwort ändern können.
  warnPoint(/allowStrangers[^\n]*(===|!==|\?|\)\s*return|&&|\|\|)/.test(gateKoerper),
    'und das Fremd-Flag darf die Antwort umdrehen');

  // EINE Quelle: was an die Hülle geht, geht auch an den Worker — derselbe Wert,
  // nicht zwei Aufrufe, die auseinanderlaufen können.
  const sync = gate.slice(gate.indexOf('export function syncCallContactsToNative'));
  const koerper = sync.slice(0, sync.indexOf('\n}\n'));
  warnPoint((koerper.match(/computeCallContactsPayload\(\)/g) ?? []).length === 1,
    'die Nutzlast wird EINMAL berechnet');
  warnPoint(/postMessage\(\{[^}]*type: "SET_CALL_CONTACTS"/.test(koerper) && /nativeSetCallContacts\(/.test(koerper),
    'und an beide Empfänger gereicht — Hülle und Service Worker');
}

// ── 4. Im Worker: das Gate steht VOR beiden Mündern ─────────────────────────
// Es gibt zwei: die Meldung, und der `push-call` an die Seite, der dort die
// Leitung zu diesem Raum hochzieht. Ein Gate, das nur die Meldung abfängt,
// lässt die Leitung stehen — und die ist die stillere Hälfte.
{
  const sw = read('src/sw.ts');
  const zweig = sw.slice(sw.indexOf('data._t === "call"'));
  const koerper = nurCode(zweig.slice(0, zweig.indexOf('\n    // 956:')));
  warnPoint(koerper.length > 200 && koerper.length < 4000, `Anruf-Zweig geschnitten (${koerper.length} Zeichen Code)`);
  // Gegenprobe aufs Instrument: der Schnitt hat wirklich den Anruf-Zweig erwischt
  // und nicht irgendein Stück Datei — sonst wäre jede Abwesenheit darunter trivial.
  warnPoint(/showNotification/.test(koerper) && /data\.callType/.test(koerper), 'und trägt den Anruf-Zweig');

  // Den Namen des Gates NICHT eintippen, sondern aus dem Vertrag ableiten: die
  // Funktion, die das gespiegelte `allowStrangers` liest, IST das Gate. Sonst
  // wird dieser Wächter bei einer sauberen Umbenennung rot, an der nichts kaputt
  // ist — und ein Eintrag, der bei fremden Umbauten falsch rot wird, wird
  // irgendwann weggeklickt statt gelesen.
  warnPoint(!!gateName, `das Gate ist über das gespiegelte Feld auffindbar (${gateName ?? '-'})`);
  const iGate = koerper.indexOf(gateName ?? '\u0000');
  const iMund = koerper.indexOf('type: "push-call"');
  const iMeldung = koerper.indexOf('call_incoming_title');
  warnPoint(iGate > 0, 'der Anruf-Zweig fragt die Erlaubnis');
  warnPoint(iGate > 0 && iGate < iMund, 'die Erlaubnis wird vor dem Anstoß an die Seite gefragt');
  warnPoint(iGate > 0 && iGate < iMeldung, 'die Erlaubnis wird vor der Anruf-Meldung gefragt');

  // Die Abfuhr darf sich von der eines abgeschalteten Anruf-Schalters nicht
  // unterscheiden — sonst ist die Meldung selbst die Auskunft „du stehst nicht
  // in ihrer Liste". Zwei Textblöcke driften beim nächsten Anfassen auseinander;
  // deshalb steht im ganzen Zweig genau EIN eigener showNotification-Aufruf (der
  // klingelnde), alles Abweisende geht durch dieselbe Stelle.
  const eigene = (koerper.match(/self\.registration\.showNotification\(/g) ?? []).length;
  warnPoint(eigene === 1, `nur der klingelnde Fall baut seine Meldung selbst (${eigene})`);

  const abfuhr = koerper.slice(iGate, koerper.indexOf('const visible'));
  warnPoint(!/notifyOpenClients/.test(abfuhr), 'die Abfuhr stößt die Seite NICHT an');
  // userVisibleOnly: irgendetwas Sichtbares muss der Push zeigen, sonst entzieht
  // der Browser die Berechtigung. Ein stilles `return` wäre der Rückfall.
  // Auch das ohne Namen: die Abfuhr muss DIESELBE Stelle rufen wie der
  // abgeschaltete Anruf-Schalter. Damit ist die Ununterscheidbarkeit die
  // gemessene Eigenschaft und nicht ein Wortlaut, den eine Umbenennung kippt —
  // und ein stilles `return` ohne jede Meldung (userVisibleOnly!) fällt mit.
  // 2958: the quiet notice takes the worker's texts — `await showQuietWakeup(texts)`.
  const gerufen = (t) => [...t.matchAll(/await (\w+)\((?:texts)?\)/g)].map((m) => m[1]);
  const schalterAus = koerper.slice(koerper.indexOf('!prefs.calls'));
  const gemeinsam = gerufen(abfuhr).filter((n) => gerufen(schalterAus.slice(0, schalterAus.indexOf('return'))).includes(n));
  warnPoint(gemeinsam.length === 1,
    `die Abfuhr zeigt WORTGLEICH die Meldung des abgeschalteten Schalters (${gemeinsam.join(', ') || 'keine gemeinsame Stelle'})`);
}

// ── 4g. Driven: the REAL worker branch with the REAL gate (2373) ────────────
// Everything in 3 and 4 reads the worker as text. That did not hold: a
// `return true;` in front of the last line of `isCallRoomAllowed` let every
// room ring, the wording stayed, and this run stayed green (1352h). So the
// `push` listener is CUT out of `src/sw.ts` and DRIVEN: with the real
// `isCallRoomAllowed` over the real `openNpDB`/`saveCallContacts` on a
// rebuilt IndexedDB, mirrored with the real payload
// (`computeCallContactsPayload`). Measured is what goes out: a call
// notification and a `push-call` to the page — or the quiet notice.
{
  const R = await import('./harness/source-reader.mjs');
  const { NOTIF_TEXT_DEFAULTS } = await import('../src/app/lib/notif-text-table.ts');
  const { makeIndexedDB } = await import('./harness/fake-indexeddb.mjs');
  const SW = 'src/sw.ts';
  const konst = Object.fromEntries(['NP_DB_NAME', 'NP_STORE', 'CALL_CONTACTS_STORE_KEY'].map((n) => [n, R.topConst(SW, n)]));
  const bauen = (name, scope) => {
    const c = R.cut(SW, name);
    ok(!!c.node, `stage: ${name} cut out of the worker`);
    return c.node ? R.drive(c.text, scope, { strict: true, name: SW }).value : null;
  };
  let idb = makeIndexedDB();
  const dbScope = { ...konst, get indexedDB() { return idb.indexedDB; } };
  dbScope.openNpDB = bauen('openNpDB', dbScope);
  // 5444: the lookup itself is the worker's adapter over the core's rule (src/sw-call-gate.ts).
  dbScope.callRoomAllowed = (await import('../src/sw-call-gate.ts')).callRoomAllowed;
  const saveCallContacts = bauen('saveCallContacts', dbScope);
  const isCallRoomAllowed = bauen('isCallRoomAllowed', dbScope);

  const zuhoerer = R.cut(SW, (n) => R.ts.isCallExpression(n) && R.calleeText(n) === 'self.addEventListener'
    && R.ts.isStringLiteral(n.arguments[0]) && n.arguments[0].text === 'push');
  const fn = zuhoerer.node?.arguments[1];
  ok(!!fn, 'stage: the worker\'s push listener is cut out');
  const raus = [];
  const workerScope = {
    isCallRoomAllowed,
    isDeviceLocked: async () => false,
    hasVisibleClient: async () => false,
    notifyOpenClients: async (m) => { raus.push({ seite: m }); return false; },
    pokeOpenClients: async (m) => { raus.push({ seite: m }); return false; },
    showQuietWakeup: async () => { raus.push({ still: true }); },
    loadNotifPrefs: async () => ({ calls: true, sounds: true, push: true }),
    // 2958: nothing pushed from a page — the German defaults.
    loadNotifTexts: async () => ({ ...NOTIF_TEXT_DEFAULTS }),
    self: { registration: {
      showNotification: async (titel, opts) => { raus.push({ meldung: titel, opts }); },
      getNotifications: async () => [],
    } },
  };
  const push = fn ? R.drive(fn.getText(), workerScope, { name: SW }).value : null;
  const klingel = async (room, group = false) => {
    raus.length = 0;
    let lauf = Promise.resolve();
    push?.({ data: { json: () => ({ _t: 'call', room, callType: 'audio', ...(group ? { group: true } : {}) }) }, waitUntil: (p) => { lauf = p; } });
    await lauf;
    return {
      klingelt: raus.some((r) => /Eingehender/.test(r.meldung ?? '')),
      zurSeite: raus.some((r) => r.seite?.type === 'push-call'),
      still: raus.some((r) => r.still),
    };
  };

  welt();
  await saveCallContacts(JSON.parse(computeCallContactsPayload()));
  const freund = await klingel(ERLAUBT);
  ok(freund.klingelt && freund.zurSeite, 'driven: the contact rings, and the page is poked');
  const fremd = await klingel(FREMDRAUM);
  ok(!fremd.klingelt, 'driven: the stranger gets NO call notification');
  ok(!fremd.zurSeite, 'driven: …and the page raises no line to him (no push-call)');
  ok(fremd.still, 'driven: …all that is visible is the quiet notice (userVisibleOnly)');
  ok(!(await klingel('')).klingelt, 'driven: an empty room does not ring');

  // 3509p: the sleeping browser — a co-member of a group a contact made rings
  // for the GROUP ring only; his direct call and a stranger's group ring stay out.
  {
    const { upsertGroupMirror, saveGroupMeta } = await import('../src/app/lib/menschen-group-members.ts');
    const MIT = 'dddd4444';
    const G = 'group-' + '78'.repeat(12);
    saveGroupMeta({ id: G, name: 'G', avatar: '', createdAt: new Date().toISOString() });
    upsertGroupMirror({
      groupId: G,
      members: [{ deviceId: FREUND, displayName: 'O', role: 'owner' }, { deviceId: MIT, displayName: 'M', role: 'member' }],
      verdict: { kind: 'unbound' }, me: { deviceId: ME, displayName: 'Ich' }, isSenderEntry: (d) => d === FREUND,
    });
    const payload = JSON.parse(computeCallContactsPayload());
    const MITRAUM = deriveRoomId(ME, MIT);
    ok(payload.groupRooms?.includes(MITRAUM) && !payload.rooms.includes(MITRAUM), 'group rooms: the co-member stands in groupRooms, not in rooms');
    await saveCallContacts(payload);
    const gruppe = await klingel(MITRAUM, true);
    ok(gruppe.klingelt && gruppe.zurSeite, 'driven: a co-member\'s GROUP ring rings, and the page is poked');
    ok(raus.some((r) => r.seite?.type === 'push-call' && r.seite.group === true), 'driven: …the page gets the group flag to re-ask its own gate');
    ok(!(await klingel(MITRAUM)).klingelt, 'driven: the same co-member\'s DIRECT call does not ring');
    ok(!(await klingel(FREMDRAUM, true)).klingelt, 'driven: a stranger\'s group ring does not ring');
    ok(callRoomAllowed(MITRAUM, true) === true && callRoomAllowed(MITRAUM) === false, 'page gate: group ring yes, direct call no');
  }

  welt({ fsk: { level: 16, verified: true, method: 'eudi' }, calls: 'allow' });
  await saveCallContacts(JSON.parse(computeCallContactsPayload()));
  ok((await klingel(FREMDRAUM)).klingelt, 'driven: whoever opened up for strangers, the stranger rings there');

  idb = makeIndexedDB();
  ok((await klingel(FREMDRAUM)).klingelt, 'driven: never mirrored → fail-open like the native shell (documented at the gate)');
}

// ── 5. In der App: beide Wege zur Leitung sind gegated ──────────────────────
// Der Worker weist seit 1654 selbst ab — aber er lebt getrennt von der Seite und
// kann einen Ladevorgang ÄLTER sein als sie. Ein noch nicht erneuerter Worker
// schickt weiter jeden `push-call` herein und lässt seine Anruf-Meldung stehen;
// ein Klick darauf ist der dritte Mund (Fund des Testers, 1654d).
{
  const h = nurCode(read('src/app/hooks/use-p2p-handlers.ts'));
  // Auch hier der Name aus dem Vorhandenen statt aus dem Gedächtnis: was aus der
  // gemeinsamen Quelle importiert wird, ist der Satz zulässiger Riegel. Damit
  // hält der Wächter jede Umbenennung aus und fällt trotzdem, wenn jemand den
  // Riegel entfernt oder sich einen eigenen zusammenbaut.
  const imp = (h.match(/import \{([^}]*)\} from "@\/app\/lib\/native-call-gate"/) ?? [])[1] ?? '';
  const riegel = imp.split(',').map((x) => x.trim()).filter(Boolean);
  warnPoint(riegel.length > 0, `Riegel aus der gemeinsamen Quelle importiert (${riegel.join(', ') || '-'})`);
  const gegated = (t) => riegel.some((r) => new RegExp(`\\b${r}\\(`).test(t));

  const swZweig = h.slice(h.indexOf("data.type === 'push-call'"));
  const bisLeitung = swZweig.slice(0, swZweig.indexOf('ensureFreshConnection'));
  warnPoint(gegated(bisLeitung), 'push-call zieht die Leitung erst nach der Erlaubnis hoch');

  const klick = h.slice(h.indexOf("data.type === 'notification-click'"));
  const bisKlick = klick.slice(0, klick.indexOf('ensureFreshConnection'));
  warnPoint(gegated(bisKlick), 'auch der Klick auf die Anruf-Meldung fragt die Erlaubnis');
}

// ── 6. Das Gruppen-Klingeln: Mit-Mitglied einer ECHTEN Gruppe, nur für sie ──
// Der Gruppen-Klingel-Weg hatte sein EIGENES Gate und lief an 1650/1654 vorbei:
// „Kontakt ODER Mit-Mitglied irgendeiner Gruppe". Den Gruppen-Spiegel füllt aber
// die erste Gruppen-Nachricht des Absenders selbst — ein Fremder gründete eine
// echte Gruppe, schrieb mich hinein und klingelte an der offenen App (Tester
// 1781d, Deckblatt 1785). 3509g/3509l (Aras 3509F/3509K): im Gruppen-Anruf
// klingelt jedes Mitglied wie ein Kontakt — gefragt an der Gruppe, die das
// Klingeln NENNT, und nur für eine Gruppe, die wirklich meine ist (ich habe sie
// gegründet, oder ihre Gründerin ist mein Kontakt). Der direkte 1:1-Anruf
// derselben Person bleibt am Kontakt-Gate.
{
  welt();
  const { upsertGroupMirror, isMemberOfAnyGroup, saveGroupMeta } = await import('../src/app/lib/menschen-group-members.ts');
  const { shouldDropIncomingFrom } = await import('../src/app/lib/menschen-unknown.ts');
  const { groupRingAllowedFrom } = await import('../src/app/lib/group-call-ring-gate.ts');
  const MITGLIED = 'dddd4444';
  const FREMDGRUPPE = 'group-' + 'ab'.repeat(12);
  const FREUNDGRUPPE = 'group-' + 'cd'.repeat(12);
  const MEINEGRUPPE = 'group-' + 'ef'.repeat(12);
  // So, wie der Empfangs-Weg sie schreibt: Meta + Spiegel, die Gründerin als owner.
  const gruppe = (groupId, owner, andere) => {
    saveGroupMeta({ id: groupId, name: 'G', avatar: '', createdAt: new Date().toISOString() });
    upsertGroupMirror({
      groupId,
      members: [{ deviceId: owner, displayName: 'O', role: 'owner' }, ...andere.map((d) => ({ deviceId: d, displayName: 'M', role: 'member' }))],
      verdict: { kind: 'unbound' },
      me: { deviceId: ME, displayName: 'Ich' },
      isSenderEntry: (d) => d === owner,
    });
  };
  gruppe(FREMDGRUPPE, FREMD, [ME]);
  gruppe(FREUNDGRUPPE, FREUND, [ME, MITGLIED]);
  gruppe(MEINEGRUPPE, ME, [FREMD]);
  // Positiv-Kontrolle auf die Vorbedingung: ohne sie hieße „klingelt nicht" nur,
  // dass der Angriff gar nicht aufgebaut war.
  ok(isMemberOfAnyGroup(FREMD) === true, 'Aufbau trägt: der Fremde steht im Gruppen-Spiegel');
  ok(groupRingAllowedFrom(FREMDGRUPPE, FREMD, ME) === false, 'die eigene Gruppe eines Fremden lässt ihn nicht klingeln');
  ok(shouldDropIncomingFrom(FREMD) === true, 'Gruppen-Fremder wird vom 1:1-Anruf-Gate abgewiesen');
  ok(groupRingAllowedFrom(FREUNDGRUPPE, MITGLIED, ME) === true, 'Mit-Mitglied in der Gruppe eines Kontakts klingelt im Gruppen-Anruf');
  ok(shouldDropIncomingFrom(MITGLIED) === true, 'derselbe Mensch bleibt im direkten 1:1-Anruf draußen');
  ok(groupRingAllowedFrom(MEINEGRUPPE, FREMD, ME) === true, 'in meiner eigenen Gruppe klingelt jedes Mitglied');
  ok(groupRingAllowedFrom(FREUNDGRUPPE, FREMD, ME) === false, 'nur für die Gruppe, in der er Mitglied ist');
  ok(groupRingAllowedFrom(FREMDGRUPPE, MITGLIED, ME) === false, 'eine fremde Gruppe zu nennen hilft nicht');
  ok(groupRingAllowedFrom(undefined, MITGLIED, ME) === false, 'ohne Gruppe im Klingeln nur das Kontakt-Gate');
  ok(groupRingAllowedFrom('group-' + '12'.repeat(12), MITGLIED, ME) === false, 'eine Gruppe, die hier nicht steht, zählt nicht');
  // 3509s (CEO, Option A + Eintrag): wer mich hineinbrachte, steht einmal beim
  // Entstehen in der Meta und bleibt — eine Übergabe an einen Nicht-Kontakt
  // lässt die Gruppe weiter klingeln, die eigene Gruppe eines Fremden nicht.
  const { loadGroupMeta, groupArrival } = await import('../src/app/lib/menschen-group-members.ts');
  const UEBERGABE = 'group-' + '34'.repeat(12);
  const NEU_OWNER = 'eeee5555';
  const mitAnkunft = (groupId, owner, andere, arrival) => {
    saveGroupMeta({ id: groupId, name: 'G', avatar: '', createdAt: new Date().toISOString(), arrival });
    upsertGroupMirror({
      groupId,
      members: [{ deviceId: owner, displayName: 'O', role: 'owner' }, ...andere.map((d) => ({ deviceId: d, displayName: 'M', role: 'member' }))],
      verdict: { kind: 'unbound' },
      me: { deviceId: ME, displayName: 'Ich' },
      isSenderEntry: (d) => d === owner,
    });
  };
  // Die Gruppe kam von FREUND; die Gründer-Rolle ist inzwischen bei NEU_OWNER, keinem Kontakt.
  mitAnkunft(UEBERGABE, NEU_OWNER, [ME, MITGLIED], groupArrival(FREUND, true));
  ok(groupRingAllowedFrom(UEBERGABE, MITGLIED, ME) === true, 'Übergabe an einen Nicht-Kontakt: die Gruppe klingelt weiter');
  ok(groupRingAllowedFrom(UEBERGABE, NEU_OWNER, ME) === true, '…auch der neue Gründer selbst');
  // Ein späterer Schreiber ohne das Feld (Neuaufbau vom Draht) und einer mit
  // einem anderen nehmen den Eintrag nicht weg.
  saveGroupMeta({ id: UEBERGABE, name: 'G2', avatar: '', createdAt: new Date().toISOString() });
  saveGroupMeta({ id: UEBERGABE, name: 'G3', avatar: '', createdAt: new Date().toISOString(), arrival: groupArrival(FREMD, false) });
  ok(loadGroupMeta(UEBERGABE)?.arrival?.by === FREUND && loadGroupMeta(UEBERGABE)?.arrival?.byContact === true, 'der Eintrag wird einmal geschrieben und bleibt');
  ok(groupRingAllowedFrom(UEBERGABE, MITGLIED, ME) === true, '…und die Gruppe klingelt danach weiter');
  // Die eigene Gruppe eines Fremden, von ihm selbst gebracht: kein Kontakt im Eintrag.
  const FREMD2GRUPPE = 'group-' + '56'.repeat(12);
  mitAnkunft(FREMD2GRUPPE, FREMD, [ME, MITGLIED], groupArrival(FREMD, false));
  ok(groupRingAllowedFrom(FREMD2GRUPPE, FREMD, ME) === false, 'die Gruppe eines Fremden bleibt mit Eintrag draußen');
  ok(groupRingAllowedFrom(FREMD2GRUPPE, MITGLIED, ME) === false, '…auch für ihre anderen Mitglieder');
  // 3509ae (Geräte-Lauf): VOR dem Klingel-Gate sitzt der Rahmen-Filter des
  // Empfängers — ein Nicht-Kontakt kommt dort (Vorgabe `block`) nur mit
  // Gruppen-Verkehr durch. Ring, Rücknahme und Anruf-Schlüssel standen nicht
  // auf der Liste: C klingelte nie, obwohl das Gate ja gesagt hätte.
  const { isGroupTraffic } = await import('../src/app/lib/menschen-group-members.ts');
  for (const t of ['group_call_ring', 'group_call_cancel', 'group_call_key']) {
    ok(isGroupTraffic(JSON.stringify({ _t: t })) === true, `Rahmen-Filter: ${t} gilt als Gruppen-Verkehr`);
  }
  ok(isGroupTraffic(JSON.stringify({ _t: 'msg' })) === false, 'Rahmen-Filter: eine 1:1-Nachricht bleibt draußen');
  ok(isGroupTraffic(JSON.stringify({ t: 'call', action: 'offer' })) === false, 'Rahmen-Filter: ein 1:1-Anruf-Signal bleibt draußen');
  store.set('aregoland_blocked', JSON.stringify([MITGLIED]));
  ok(groupRingAllowedFrom(FREUNDGRUPPE, MITGLIED, ME) === false, 'ein blockiertes Mit-Mitglied klingelt nicht');
  store.delete('aregoland_blocked');
  ok(shouldDropIncomingFrom(FREUND) === false, 'der Kontakt kommt durch');
  ok(callRoomAllowed(FREMDRAUM) === false, 'Gleichstand: auch das schlafende Gerät lässt den Gruppen-Fremden nicht durch');
  store.set('aregoland_blocked', JSON.stringify([FREUND]));
  ok(shouldDropIncomingFrom(FREUND) === true, 'ein blockierter Kontakt klingelt nicht');
  store.delete('aregoland_blocked');
  // Wer sich für Fremde geöffnet hat, bleibt erreichbar (**P16**).
  store.set('aregoland_fsk', JSON.stringify({ level: 16, verified: true, method: 'eudi' }));
  ok(shouldDropIncomingFrom(FREMD) === true, 'default (2943bv): at 16 without switching on, the stranger stays out');
  store.set('aregoland_unknown_call_policy', 'allow');
  ok(shouldDropIncomingFrom(FREMD) === false, 'geöffnetes Konto: der Fremde kommt weiter durch');
  // 4936o: the messages rule does not decide a call — blocked messages, allowed calls.
  store.set('aregoland_unknown_policy', 'block');
  ok(shouldDropIncomingFrom(FREMD) === false, '4936o: messages blocked, calls allowed — the stranger still rings');
  store.set('aregoland_unknown_policy', 'allow');
  store.set('aregoland_unknown_call_policy', 'block');
  ok(shouldDropIncomingFrom(FREMD) === true, '4936o: messages allowed, calls blocked — the stranger does not ring');
}
{
  const h = nurCode(read('src/app/hooks/use-p2p-handlers.ts'));
  const von = h.indexOf('manager.onGroupCallRing(');
  const ring = von < 0 ? '' : h.slice(von, h.indexOf('manager.onGroupCallCancel(', von));
  warnPoint(ring.length > 200 && /setIncomingCall\(/.test(ring), `Klingel-Handler geschnitten (${ring.length} Zeichen Code)`);
  // Das Gate NICHT eintippen: es ist die Funktion, mit der der 1:1-Anruf-Dispatch
  // den Peer prüft. Dann misst die Zeile die Eigenschaft „dasselbe Gate", und
  // eine saubere Umbenennung lässt sie grün.
  const pm = nurCode(read('src/app/lib/p2p-manager.ts'));
  const dVon = pm.indexOf('private dispatchCallSignal(');
  const dispatch = pm.slice(dVon, pm.indexOf("signal.action === 'offer'", dVon));
  const gates = [...new Set([...dispatch.matchAll(/(\w+)\(peerId\b/g)].map((m) => m[1]))];
  warnPoint(gates.length > 0, `Gate des 1:1-Anrufs gefunden (${gates.join(', ') || '-'})`);
  warnPoint(!/groupRing(AllowedFrom|Refusal)/.test(dispatch), 'der 1:1-Anruf fragt die Gruppen-Ausnahme NICHT');
  const iSet = ring.indexOf('setIncomingCall(');
  const iGate = Math.max(-1, ...gates.map((g) => ring.search(new RegExp(`\\b${g}\\(`))));
  warnPoint(iGate > 0 && iGate < iSet, 'das Gruppen-Klingeln fragt das Kontakt-Gate, bevor es klingelt');
  const iGruppe = ring.search(/\bgroupRingRefusal\(/);
  warnPoint(iGruppe > 0 && iGruppe < iSet, 'und die Gruppen-Ausnahme an der genannten Gruppe');
  warnPoint(/houseGuest\s*\?\s*'haus-gast'\s*:\s*groupRingRefusal\(/.test(ring), 'ein Haus-Gast-Klingeln bekommt die Gruppen-Ausnahme nicht');
  warnPoint(!/\bisMemberOfAnyGroup\(/.test(ring), 'und nicht mehr den selbst gefüllten Gruppen-Spiegel');
  warnPoint(/isChatMuted\(msg\.groupId\)/.test(ring), 'eine stummgeschaltete Gruppe klingelt still');
  // 3509d: der Anrufer: kein Gerät zum Anklingeln ist ein Grund, kein stilles „läuft".
  const app = nurCode(read('src/app/App.tsx'));
  warnPoint(/ziele\.length === 0\)\s*\{\s*klingelFanout\.close\(\);\s*return i18n\.t\("groupCall\.noTargets"\)/.test(app), 'ohne Ziel sagt der Gruppen-Anruf den Grund');
  warnPoint(/groupId: args\.groupId/.test(app), 'das Klingeln nennt seine Gruppe');
}

console.log(failed === 0 ? '\nAlle Prüfungen bestanden.' : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
