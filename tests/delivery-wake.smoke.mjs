// Wächter für den Rück-Weckruf „ich bin wach, schick jetzt" (Deckblatt 956).
//
// WORUM ES GEHT: Eine Nachricht liegt IMMER beim Absender und fließt nur P2P.
// Erreicht er den Empfänger nicht, weckt er ihn — aber das weckt nur EINE Seite.
// Am gesperrten Handy hat Android die App des Empfängers längst beendet; er sieht
// die Meldung, tippt sie an, seine App startet — und GENAU DANN schläft der
// Absender. Niemand stößt ihn an, also blieb die Nachricht liegen („es kommt
// später erst irgendwann an", Aras' Befund).
//
// Seit 956 trägt der Weckruf zusätzlich die VERSCHLEIERTE Kennung des Paar-Raums
// (`rn`/`rt`, gleiches Verfahren wie beim Anruf). Das geweckte Gerät weiß damit,
// WER es erreichen will — der Push-Vermittler weiterhin nicht — und weckt den
// Absender zurück (`kind:'deliver'`), der daraufhin losschickt.
//
// Die Kette hat vier Glieder (Vermittler, Web-App, Service Worker, native Hülle).
// Fällt eines aus, kommt die Nachricht wieder erst „irgendwann" — ohne dass etwas
// rot würde. Genau das fängt diese Datei ab. Dazu die Riegel, die ein Rück-Weckruf
// zwingend braucht: keine Endlos-Schleife, kein Weck-Schwall, kein Wecken eines
// Blockierten und keine lautlose „bist du wach?"-Sonde.
//
// Läuft als:  npx tsx tests/delivery-wake.smoke.mjs

import { readFileSync } from 'fs';

// ── Umgebung: localStorage + window, wie die anderen Smokes ───────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.dispatchEvent = () => true;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.error('FAIL:', m); } };

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const settle = () => new Promise((r) => setTimeout(r, 60));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// Wartet auf einen Zustand statt auf eine Frist — ein Test, der erst misst,
// wenn das Ziel schon erreicht ist, misst den Fehler aus sich heraus.
const body_ziel = (init) => JSON.parse(init?.body ?? '{}').target_device_id;
// Budgets on the gate's loaded machine are a deadline, not a clock: until 2585
// these calls had 0.5-3 s, and a presence check lost when the clock did.
const WAIT_LIMIT = 10_000;
const waitFor = async (cond, ms) => {
  const bis = Date.now() + ms;
  while (Date.now() < bis) { if (cond()) return true; await pause(5); }
  return cond();
};

// Antwort-Reihe des Vermittlers für einen Abschnitt setzen. `ergebnisse` ist
// eine Funktion (Ziel-Gerät) → HTTP-Status; jede Anfrage wird mitgeschrieben.
//
// Bei 429 behält `push-wakeup.ts` seinen 20-s-Platz je Ziel BEWUSST stehen
// (876v) — in echt wartet die Wiederholung die 20,5 s ab. Hier wird der Platz
// an genau dieser Stelle freigegeben, statt den Test 20 s stillstehen zu lassen;
// gemessen wird die Wiederholung, nicht die Uhr der fremden Drossel.
const setzeAntworten = (ergebnisse) => {
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init?.body ?? '{}');
    sent.push({ url: String(url), body, at: Date.now() });
    const status = ergebnisse(body.target_device_id);
    if (status === 429) clearMessageWakeupThrottle(body.target_device_id);
    return { ok: status < 400, status, json: async () => (status < 400 ? { ok: true } : { error: 'nope' }) };
  };
};

const ME = 'aaaa1111';
const PEER = 'bbbb2222';
const SECOND = 'cccc3333';
const BLOCKED = 'dddd4444';
// Paar-Raum = beide Arego-IDs sortiert (deriveRoomId) — dieselbe Ableitung, die
// der Vermittler für die Kennung nutzt.
const room = (peer) => [ME, peer].sort().join(':');
const ROOM = room(PEER);
const SECOND_ROOM = room(SECOND);
const BLOCKED_ROOM = room(BLOCKED);

// Identität mit echtem Software-Schlüssel: sendWakeup signiert wirklich.
{
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: ME,
    keyType: 'jwk',
    privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
    publicKeyJwk: await crypto.subtle.exportKey('jwk', pair.publicKey),
  }));
  // Mehrere Gegenüber, damit sich die Prüfungen nicht gegenseitig verdecken: die
  // allgemeine Weckruf-Drossel in `push-wakeup.ts` sperrt 20 s JE ZIEL — ein
  // zweiter Test am selben Gegenüber liefe ins Leere und wäre still blind.
  localStorage.setItem('aregoland_chats', JSON.stringify([
    { id: PEER, name: 'Erster', roomId: ROOM },
    { id: SECOND, name: 'Zweiter', roomId: SECOND_ROOM },
    // Blockiert, aber die Unterhaltung bleibt stehen — genau die Lage, in der
    // ein Rück-Weckruf den Block durchbrechen würde.
    { id: BLOCKED, name: 'Blockierter', roomId: BLOCKED_ROOM },
  ]));
  localStorage.setItem('aregoland_blocked', JSON.stringify([BLOCKED]));
}

// Jeden Weckruf abfangen, der rausgehen will (kein Netz im Test).
const sent = [];
globalThis.fetch = async (url, init) => {
  sent.push({ url: String(url), body: JSON.parse(init?.body ?? '{}') });
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const { blindCallRoom } = await import('../src/app/lib/signal/call-room-token.ts');
const { clearMessageWakeupThrottle } = await import('../src/app/lib/signal/push-wakeup.ts');
// Sections 15, 16 and 18 never answer and give the queue a 40 ms answer grace.
// push-wakeup reserves the target's 20-s slot BEFORE it signs; freeing it only
// in the fetch stand-in loses to a slow signature under gate load (2585f: the
// next attempts came back 'gedrosselt' and only one reached the wire). So the
// slot is freed the moment the attempt signs, whatever the signing costs.
const subtleSign = crypto.subtle.sign.bind(crypto.subtle);
const freeSlotWhileSigning = (target) => {
  crypto.subtle.sign = (...args) => { clearMessageWakeupThrottle(target); return subtleSign(...args); };
};
const restoreSign = () => { crypto.subtle.sign = subtleSign; };
const {
  isDeliveryWake,
  requestDeliveryFrom,
  resolveWakeupRoom,
  shouldWakeBack,
  wakeBackGraceMs,
  resetDeliveryWakeStateForTests,
  setWakeBackPaceForTests,
} = await import('../src/app/lib/delivery-wake.ts');


// ── 1. Der Weckruf sagt, WER uns erreichen will ───────────────────────────────
{
  const { rn, rt } = await blindCallRoom(ROOM);
  ok(await resolveWakeupRoom({ kind: 'message', rn, rt }) === ROOM,
    'verschleierte Kennung wird auf den eigenen Paar-Raum aufgelöst');

  const fremd = await blindCallRoom('eeee5555:ffff6666');
  ok(await resolveWakeupRoom({ kind: 'message', rn: fremd.rn, rt: fremd.rt }) === '',
    'Kennung eines fremden Raums bleibt unaufgelöst (nichts anzustoßen)');

  ok(await resolveWakeupRoom({ kind: 'message' }) === '',
    'Weckruf ohne Kennung (alter Vermittler) läuft ins Leere statt zu werfen');
}

// ── 2. Der Klartext-Weg (Web-Push) wird GENAUSO geprüft ──────────────────────
// Dort steht der Raum in der Nutzlast statt als Kennung. Würde er ungeprüft
// durchgereicht, umginge dieser Weg alles, was der verschleierte Weg von Natur
// aus leistet: Ein Fremder könnte einen beliebigen Raum hineinschreiben.
{
  ok(await resolveWakeupRoom({ kind: 'message', room: SECOND_ROOM }) === SECOND_ROOM,
    'bekannter Klartext-Raum wird durchgereicht');
  ok(await resolveWakeupRoom({ kind: 'message', room: 'eeee5555:ffff6666' }) === '',
    'unbekannter Klartext-Raum wird verworfen');
  ok(await resolveWakeupRoom({ kind: 'message', room: BLOCKED_ROOM }) === '',
    'Raum eines BLOCKIERTEN wird verworfen (kein Block-Durchbruch über den Web-Weg)');
}

// ── 3. Blockierte werden nie zurückgeweckt ───────────────────────────────────
// Blockieren löscht die Unterhaltung nicht — der Raum steht also weiter in der
// Liste. Käme er durch, wüsste der Blockierte „das Gerät ist wach und kennt mich
// noch", und er hätte eine Leitung zurück.
{
  const b = await blindCallRoom(BLOCKED_ROOM);
  ok(await resolveWakeupRoom({ kind: 'message', rn: b.rn, rt: b.rt }) === '',
    'Kennung eines blockierten Gegenübers bleibt unaufgelöst');

  resetDeliveryWakeStateForTests();
  sent.length = 0;
  requestDeliveryFrom(BLOCKED_ROOM);
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await settle();
  ok(sent.length === 0, 'auch direkt aufgerufen geht an einen Blockierten kein Rück-Weckruf');
}

// ── 4. Ein gescheitertes Auflösen verbrennt den Ruf NICHT ───────────────────
// Beim Kaltstart kann die Kontaktliste noch fehlen. Würde die Kennung trotzdem
// als „behandelt" abgehakt, wäre der nachgereichte Ruf endgültig tot — obwohl der
// Nachhol-Speicher genau dafür gebaut ist.
{
  const saved = localStorage.getItem('aregoland_chats');
  const { rn, rt } = await blindCallRoom(SECOND_ROOM);
  localStorage.setItem('aregoland_chats', '[]');
  ok(await resolveWakeupRoom({ kind: 'message', rn, rt }) === '', 'ohne Kontakte kein Treffer');
  localStorage.setItem('aregoland_chats', saved);
  ok(await resolveWakeupRoom({ kind: 'message', rn, rt }) === SECOND_ROOM,
    'derselbe Ruf greift beim nächsten Anlauf noch');
}

// ── 5. Ein nachgereichter Weckruf wird nur EINMAL behandelt ──────────────────
// Die Hülle gibt denselben Ruf mehrfach heraus (der erste Abruf läuft vor dem
// Mount der Hörer). Ohne Entdopplung weckte jeder Durchgang erneut.
{
  const { rn, rt } = await blindCallRoom(ROOM);
  ok(await resolveWakeupRoom({ kind: 'message', rn, rt }) === ROOM, 'erste Zustellung greift');
  ok(await resolveWakeupRoom({ kind: 'message', rn, rt }) === '', 'zweite Zustellung desselben Rufs ist folgenlos');
  // 3536h (#106): the second burst arrives while the first copy still resolves.
  const second = await blindCallRoom(ROOM);
  const copies = await Promise.all([1, 2, 3].map(() => resolveWakeupRoom({ kind: 'message', rn: second.rn, rt: second.rt })));
  ok(copies.filter((r) => r === ROOM).length === 1 && copies.filter((r) => r === '').length === 2,
    `gleichzeitige Kopien desselben Rufs: genau eine greift (${JSON.stringify(copies)})`);
}

// ── 6. Der Rück-Weckruf geht an den richtigen Gegenüber ──────────────────────
{
  resetDeliveryWakeStateForTests();
  sent.length = 0;
  requestDeliveryFrom(ROOM);
  // Waits on the call on the wire, not a fixed 60 ms: under gate load the clock lost (2585).
  await waitFor(() => sent.length >= 1, WAIT_LIMIT);
  // Fixed wait on purpose: absence check — no second call may follow.
  await settle();
  ok(sent.length === 1, `genau ein Weckruf raus (waren ${sent.length})`);
  const req = sent[0] ?? { url: '', body: {} };
  ok(req.url.endsWith('/push/wakeup'), 'geht an den Weckruf-Eingang des Vermittlers');
  ok(req.body.target_device_id === PEER, 'Ziel ist der Absender, nicht wir selbst');
  ok(req.body.device_id === ME, 'Absender des Rück-Rufs sind wir');
  ok(req.body.kind === 'deliver', 'Typ ist der stille Rück-Weckruf');
  // Inhaltsfreiheit: nichts über die Sache selbst darf mitreisen.
  const felder = Object.keys(req.body).sort().join(',');
  ok(felder === 'device_id,kind,public_key_jwk,sig_v,signature,target_device_id,timestamp',
    `nur Routing-Felder im Rück-Weckruf (ist: ${felder})`);
}

// ── 7. Sperrzeit: kein Wecken im Dauerlauf ───────────────────────────────────
{
  sent.length = 0;
  requestDeliveryFrom(ROOM);
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await settle();
  ok(sent.length === 0, 'zweiter Rück-Weckruf an denselben Gegenüber wird zurückgehalten');

  // Und zwar von der EIGENEN Sperre: Die allgemeine Weckruf-Drossel (20 s je
  // Ziel) wird zurückgesetzt, sobald die Leitung steht (`clearMessageWakeup-
  // Throttle` beim Status 'connected') — genau der Moment, der auf einen
  // Rück-Weckruf folgt. Ohne eigene Sperre stünde danach sofort der nächste an,
  // und ein kurz aufflackerndes Auf-und-Ab weckte das fremde Handy im Dauerlauf.
  clearMessageWakeupThrottle(PEER);
  sent.length = 0;
  requestDeliveryFrom(ROOM);
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await settle();
  ok(sent.length === 0, 'auch nach dem Verbinden bleibt der Rück-Weckruf gesperrt');
}

// ── 8. Steht die Leitung schon, entfällt der Rück-Weckruf ───────────────────
// Jeder Push ist eine Spur beim Vermittler. Ist der Absender ohnehin noch wach —
// der Regelfall, er hat ja gerade gesendet — kommt P2P von allein zustande und
// der zusätzliche Push ist überflüssig.
{
  resetDeliveryWakeStateForTests();
  clearMessageWakeupThrottle(SECOND);
  sent.length = 0;
  requestDeliveryFrom(SECOND_ROOM, { delayMs: 20, alreadyReached: () => true });
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await settle();
  ok(sent.length === 0, 'Leitung steht → kein Rück-Weckruf');

  // Und die Sperre wurde wieder freigegeben, damit ein späterer echter Bedarf
  // nicht an einem nie gesendeten Ruf hängen bleibt.
  sent.length = 0;
  requestDeliveryFrom(SECOND_ROOM, { delayMs: 20, alreadyReached: () => false });
  // Waits on the call on the wire, not a fixed 60 ms: under gate load the clock lost (2585).
  await waitFor(() => sent.length >= 1, WAIT_LIMIT);
  // Fixed wait on purpose: absence check — no second call may follow.
  await settle();
  ok(sent.length === 1, 'Leitung steht NICHT → Rück-Weckruf geht raus');
}

// ── 9. Wartezeit: nachgereicht schnell, live erst nach kurzer Gnadenfrist ────
{
  ok(wakeBackGraceMs({ kind: 'message', replayed: true }) < wakeBackGraceMs({ kind: 'message' }),
    'ein nachgereichter Ruf wartet kürzer als ein live eingetroffener');
  ok(wakeBackGraceMs({ kind: 'message' }) > 0,
    'ein live eingetroffener Ruf bekommt überhaupt eine Gnadenfrist');
}

// ── 10. Keine Endlos-Schleife, keine lautlose Sonde ─────────────────────────
{
  ok(isDeliveryWake({ kind: 'deliver' }) === true, 'Rück-Weckruf wird als solcher erkannt');
  ok(shouldWakeBack({ kind: 'deliver' }) === false, 'auf einen Rück-Weckruf folgt kein weiterer');
  ok(shouldWakeBack({ kind: 'message' }) === true, 'eine Nachricht weckt zurück');
  ok(shouldWakeBack({ kind: 'file' }) === true, 'eine Datei weckt zurück');
  // 'revoke' ist der einzige Typ, der beim Empfänger KEINE Meldung zeigt. Würde
  // er zurückwecken, hätte jeder Kontakt eine lautlose „bist du wach?"-Sonde.
  ok(shouldWakeBack({ kind: 'revoke' }) === false, 'ein stiller Rückzug weckt NICHT zurück (keine lautlose Sonde)');
  ok(shouldWakeBack({ kind: 'sync' }) === false, 'der Geräte-Abgleich weckt nicht zurück');

  // Derselbe Ablauf wie im Empfangs-Handler, nur hier nachgespielt — am ZWEITEN
  // Gegenüber, damit keine Sperre aus einem früheren Abschnitt darüber liegt.
  resetDeliveryWakeStateForTests();
  clearMessageWakeupThrottle(SECOND);
  sent.length = 0;
  {
    const d = await blindCallRoom(SECOND_ROOM);
    const routing = { kind: 'deliver', rn: d.rn, rt: d.rt };
    const r = await resolveWakeupRoom(routing);
    ok(r === SECOND_ROOM, 'auch der Rück-Weckruf wird aufgelöst (Leitung hochziehen)');
    if (shouldWakeBack(routing)) requestDeliveryFrom(r);
    // Fixed wait on purpose: absence check — nothing may go out in this window.
    await settle();
    ok(sent.length === 0, 'auf einen Rück-Weckruf geht KEIN weiterer raus');
  }
}

// ── 11. Ein abgewiesener Rück-Weckruf gilt als nicht geschehen (1897) ───────
// Der Rück-Weckruf fällt unter dieselbe Server-Grenze wie jeder andere Weckruf:
// 5 je Minute und Absender-Adresse. Am echten Server gemessen (1890d): ein
// geweckte s Gerät wollte 40 Gegenüber zurückwecken — 5 angenommen, 35 mit 429
// abgewiesen, und die 35 wurden verschluckt. Jetzt wird die Antwort gelesen.
{
  resetDeliveryWakeStateForTests();
  setWakeBackPaceForTests(20, 5);
  clearMessageWakeupThrottle(PEER);
  sent.length = 0;
  let erste = true;
  setzeAntworten(() => { const s = erste ? 429 : 200; erste = false; return s; });

  requestDeliveryFrom(ROOM);
  ok(await waitFor(() => sent.length >= 2, WAIT_LIMIT),
    `der abgewiesene Rück-Weckruf wird wiederholt (kamen ${sent.length})`);
  ok(sent[1]?.body.target_device_id === PEER, 'die Wiederholung geht an denselben Gegenüber');
  ok(sent[1]?.body.kind === 'deliver', 'und ist wieder der stille Rück-Weckruf');

  // Angekommen heißt fertig: kein Dauerlauf hinter dem 200 her.
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await pause(200);
  ok(sent.length === 2, `nach dem angenommenen Ruf ist Schluss (waren ${sent.length})`);

  // Und die Sperre steht jetzt, wo sie etwas sperrt: ein echter Ruf ging raus.
  clearMessageWakeupThrottle(PEER);
  requestDeliveryFrom(ROOM);
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await settle();
  ok(sent.length === 2, 'nach dem angekommenen Ruf hält die 60-s-Sperre wieder');
}

// ── 12. Ein angenommener Ruf wird NICHT wiederholt ──────────────────────────
// Die Gegenprobe nach unten: die neue Wiederholung darf aus einem geglückten
// Rück-Weckruf keine zwei machen.
{
  resetDeliveryWakeStateForTests();
  setWakeBackPaceForTests(20, 5);
  clearMessageWakeupThrottle(SECOND);
  sent.length = 0;
  setzeAntworten(() => 200);

  requestDeliveryFrom(SECOND_ROOM);
  // Waits on the call on the wire, not a fixed 300 ms: under gate load the clock lost (2585).
  await waitFor(() => sent.length >= 1, WAIT_LIMIT);
  // Fixed wait on purpose: absence check — no repetition may follow.
  await pause(300);
  ok(sent.length === 1, `genau ein Ruf, keine Wiederholung (waren ${sent.length})`);

  // Und solange einer in der Schlange liegt, plant ein WEITERER Weckruf desselben
  // Gegenübers keinen zweiten Rück-Ruf daneben. Die 60-s-Sperre reicht dafür
  // nicht: die Schlange läuft bei 40 Gegenüber über acht Minuten, die Sperre ist
  // nach einer Minute abgelaufen — ein zweiter Ruf fräße genau das Minuten-
  // Budget, das die Wiederholung braucht.
  resetDeliveryWakeStateForTests();
  setWakeBackPaceForTests(400, 5, 10);
  clearMessageWakeupThrottle(PEER);
  sent.length = 0;
  setzeAntworten(() => 429);

  requestDeliveryFrom(ROOM);
  await waitFor(() => sent.length >= 1, WAIT_LIMIT);
  await pause(60);              // Sperre (10 ms) ist längst abgelaufen …
  requestDeliveryFrom(ROOM);    // … der Ruf liegt aber noch in der Schlange
  // Fixed wait on purpose: absence check — nothing may go out in this window.
  await pause(60);              // und der Takt (400 ms) ist noch nicht dran
  ok(sent.length === 1, `neben der Schlange geht kein zweiter Rück-Ruf raus (waren ${sent.length})`);
}

// ── 13. Dauerhaft abgewiesen: das Versuchen endet, nichts verschwindet ──────
// P16 — was nicht wirklich abgeschickt wurde, bleibt liegen, bis es ankommt
// oder das Versuchen endet. Aus der Wiederholung darf kein Dauerlauf werden.
{
  resetDeliveryWakeStateForTests();
  setWakeBackPaceForTests(5, 2);
  clearMessageWakeupThrottle(PEER);
  sent.length = 0;
  setzeAntworten(() => 429);

  requestDeliveryFrom(ROOM);
  await waitFor(() => sent.length >= 6, WAIT_LIMIT);
  // Fixed wait on purpose: absence check — no seventh attempt may follow.
  await pause(200);
  ok(sent.length === 6, `nach 6 Versuchen hört die Wiederholung auf (waren ${sent.length})`);

  // Aufgegeben heißt nicht gesperrt: die Sperre darf nicht dort stehen bleiben,
  // wo nie ein Ruf rausging — ein späterer echter Bedarf muss wieder durch.
  clearMessageWakeupThrottle(PEER);
  setzeAntworten(() => 200);
  requestDeliveryFrom(ROOM);
  await waitFor(() => sent.length >= 7, WAIT_LIMIT);
  ok(sent.length === 7, 'nach dem Aufgeben sperrt kein nie gesendeter Ruf mehr');

  // Und die Sendung selbst? Sie liegt beim ABSENDER und wurde hier nie angefasst
  // — diese Datei kennt keine Warteschlange, es gibt hier nichts zu verlieren.
  const src = read('src/app/lib/delivery-wake.ts');
  ok(!/flushAllPending|pendingMessages|outbox|clearPending/i.test(src),
    'der Rück-Weckruf fasst die wartende Sendung nirgends an');
}

// ── 14. Ein 403 wird nicht wiederholt, der Takt wird eingehalten ────────────
{
  resetDeliveryWakeStateForTests();
  setWakeBackPaceForTests(20, 5);
  clearMessageWakeupThrottle(SECOND);
  sent.length = 0;
  setzeAntworten(() => 403);

  requestDeliveryFrom(SECOND_ROOM);
  // Waits on the call on the wire, not a fixed 300 ms: under gate load the clock lost (2585).
  await waitFor(() => sent.length >= 1, WAIT_LIMIT);
  // Fixed wait on purpose: absence check — no repetition may follow.
  await pause(300);
  ok(sent.length === 1, `ein 403 wird nicht wiederholt — dieselben Bytes würden gleich abgewiesen (waren ${sent.length})`);

  // Takt: zwei Gegenüber, beide einmal abgewiesen. Beide kommen durch, und die
  // Wiederholungen gehen NACHEINANDER raus statt im Schwall — sonst erzeugte die
  // Wiederholung nur die nächsten 429.
  resetDeliveryWakeStateForTests();
  setWakeBackPaceForTests(150, 5);
  clearMessageWakeupThrottle(PEER);
  clearMessageWakeupThrottle(SECOND);
  sent.length = 0;
  const schonAbgewiesen = new Set();
  setzeAntworten((ziel) => {
    if (schonAbgewiesen.has(ziel)) return 200;
    schonAbgewiesen.add(ziel);
    return 429;
  });

  requestDeliveryFrom(ROOM);
  requestDeliveryFrom(SECOND_ROOM);
  ok(await waitFor(() => sent.length >= 4, WAIT_LIMIT),
    `beide Gegenüber kommen durch, keiner wird verschluckt (kamen ${sent.length})`);
  const abstand = (sent[3]?.at ?? 0) - (sent[2]?.at ?? 0);
  ok(abstand >= 100, `die Wiederholungen halten den Takt ein statt im Schwall zu gehen (${abstand} ms)`);
  const ziele = sent.slice(2, 4).map((r) => r.body.target_device_id).sort().join(',');
  ok(ziele === [PEER, SECOND].sort().join(','), 'jeder der beiden wird genau einmal wiederholt');
}

// ── 15. Eine Anfrage ohne Antwort friert den Gegenüber NICHT ein (1897e) ────
// Gemessen vom Tester am echten Client-Code gegen einen Socket, der ANNIMMT und
// nie antwortet: der Rück-Weckruf ging einmal raus (0,9 s) — und dann nichts
// mehr, bei 65,9 s und 130,9 s kein Ruf und keine Zeile, obwohl die 60-s-Sperre
// längst abgelaufen war. Alles, was einen Eintrag wieder aus der Schlange holt,
// hing an der Antwort auf genau diesen einen Aufruf.
{
  resetDeliveryWakeStateForTests();
  // Antwort-Frist kurz, Takt kurz — gemessen wird, DASS die Schlange ohne
  // Antwort weitergeht, nicht wie lange sie wartet.
  setWakeBackPaceForTests(5, 5, 10, 40);
  clearMessageWakeupThrottle(PEER);
  freeSlotWhileSigning(PEER);
  sent.length = 0;
  // Nie erfüllt, und der AbortSignal wird bewusst ignoriert: hier steht die
  // Schlange für sich allein: sie darf sich nicht darauf verlassen, dass die
  // Frist aus `push-wakeup.ts` greift.
  globalThis.fetch = (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init?.body ?? '{}'), at: Date.now() });
    // Die 20-s-Drossel je Ziel aus `push-wakeup.ts` freigeben, sonst käme der
    // nächste Versuch gar nicht bis zur Anfrage und der Abschnitt misst die
    // fremde Drossel statt die Schlange.
    clearMessageWakeupThrottle(body_ziel(init));
    return new Promise(() => {});
  };

  requestDeliveryFrom(ROOM);
  ok(await waitFor(() => sent.length >= 2, WAIT_LIMIT),
    `eine Anfrage ohne Antwort hält die Schlange nicht auf (kamen ${sent.length})`);

  // Und das Versuchen endet trotzdem — der Deckel greift auch hier.
  await waitFor(() => sent.length >= 6, WAIT_LIMIT);
  // Fixed wait on purpose: absence check — no seventh attempt may follow.
  await pause(300);
  ok(sent.length === 6, `auch ohne Antwort ist nach 6 Versuchen Schluss (waren ${sent.length})`);

  // Aufgegeben heißt nicht gesperrt: der Gegenüber ist wieder erreichbar.
  setzeAntworten(() => 200);
  clearMessageWakeupThrottle(PEER);
  requestDeliveryFrom(ROOM);
  ok(await waitFor(() => sent.length >= 7, WAIT_LIMIT),
    'nach dem Aufgeben friert der Gegenüber nicht für die App-Sitzung ein');
  restoreSign();
}

// ── 16. Eine späte Antwort gilt nicht für den laufenden Versuch ─────────────
// Sobald die Schlange ohne Antwort weitergeht, kann die alte Antwort noch
// kommen. Sie darf den Versuch, der gerade läuft, nicht beenden — sonst stünde
// ein „200" von einem Aufruf, den niemand mehr zählt, für einen anderen.
{
  resetDeliveryWakeStateForTests();
  setWakeBackPaceForTests(5, 5, 10, 40);
  clearMessageWakeupThrottle(PEER);
  freeSlotWhileSigning(PEER);
  sent.length = 0;
  let ersteAntwort = null;
  globalThis.fetch = (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init?.body ?? '{}'), at: Date.now() });
    clearMessageWakeupThrottle(body_ziel(init));
    if (!ersteAntwort) {
      return new Promise((r) => { ersteAntwort = () => r({ ok: true, status: 200, json: async () => ({ ok: true }) }); });
    }
    return new Promise(() => {});
  };

  requestDeliveryFrom(ROOM);
  await waitFor(() => sent.length >= 2, WAIT_LIMIT);   // Versuch 1 abgelaufen, Versuch 2 läuft
  ersteAntwort();                                 // jetzt erst antwortet Versuch 1
  // Auf den dritten Versuch WARTEN statt eine feste Zeit (2467bg): unter der
  // Last des Riegels (sechs Läufe nebeneinander) reichten 200 ms nicht — der
  // Lauf war dreimal von Hand grün und im Riegel rot. Beendete die späte 200
  // den Versuch, käme der dritte nie, und die Frist läuft ab.
  await waitFor(() => sent.length > 2, WAIT_LIMIT);
  ok(sent.length > 2, `die späte 200 beendet den laufenden Versuch nicht (waren ${sent.length})`);
  restoreSign();
}

// ── 17. Der Weck-Ruf selbst bekommt eine Frist mit ──────────────────────────
// Die Schlange oben trägt sich selbst — aber die Wurzel sitzt eine Schicht
// tiefer: `sendWakeup` gab seiner `fetch` gar keine Frist mit, also konnte das
// Versprechen sich nie auflösen. Beides gehört zusammen, keines ersetzt das
// andere: die Frist beendet den AUFRUF, die Schlange beendet das VERSUCHEN.
{
  resetDeliveryWakeStateForTests();
  clearMessageWakeupThrottle(SECOND);
  sent.length = 0;
  let gesehen = null;
  globalThis.fetch = async (url, init) => {
    gesehen = init?.signal ?? null;
    sent.push({ url: String(url), body: JSON.parse(init?.body ?? '{}'), at: Date.now() });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  requestDeliveryFrom(SECOND_ROOM);
  await waitFor(() => sent.length >= 1, WAIT_LIMIT);
  ok(gesehen instanceof AbortSignal, 'die Weckruf-Anfrage trägt eine Abbruch-Frist');
  ok(gesehen?.aborted === false, 'und sie läuft noch, ist also eine Frist und kein toter Schalter');
}

// ── 18. Eine abgelaufene Frist zählt wie ein Netzfehler ────────────────────
// Die Folge der Frist, an der Stelle gemessen, die sie liest: der Aufruf gilt
// als nicht geschehen und wird wiederholt (P16), statt verschluckt zu werden.
{
  resetDeliveryWakeStateForTests();
  setWakeBackPaceForTests(5, 5, 10, 40);
  clearMessageWakeupThrottle(PEER);
  freeSlotWhileSigning(PEER);
  sent.length = 0;
  let erste = true;
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init?.body ?? '{}'), at: Date.now() });
    if (erste) {
      erste = false;
      // Genau das, was der Browser bei abgelaufener Frist wirft.
      throw new DOMException('The operation was aborted due to timeout.', 'TimeoutError');
    }
    clearMessageWakeupThrottle(body_ziel(init));
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  requestDeliveryFrom(ROOM);
  ok(await waitFor(() => sent.length >= 2, WAIT_LIMIT),
    `eine abgelaufene Frist wird wiederholt statt verschluckt (kamen ${sent.length})`);
  restoreSign();
}

// ── 19-22: the other three links, DRIVEN (2373b) ────────────────────────────
// Up to 2373 these four sections read the relay, the hook, the service worker
// and the native shell as source TEXT. Measured at 1352h: a local
// `const blindCallRoom = () => null;` in the relay's /push/wakeup handler (the
// FCM wakeup never carries rn/rt again), or a commented-out
// `if (!shouldWakeBack(routing)) return;` in the hook (the wake-back wakes
// back on a wake-back — the endless loop), both left this run green.
// Now the relay route, sendFcmWakeup, the hook's handleWakeupRouting /
// wakeForIncomingDelivery / onNativePushWakeup / onSwMessage and the service
// worker's push listener are cut out of their files and RUN
// (tests/harness/source-reader.mjs); what they hand on is the measurement, and
// every drive has a counter-probe that shows the path really ran. The Kotlin
// files cannot run here: they are read as code with comments blanked
// (`kotlinCode`, local to this file), so a commented-out line is gone.
// Measured mutants, each red at its own check:
//   server.js  `const blindCallRoom = () => null;` before `const deliver`      -> 20a
//   server.js  `if (blind && blind.rn && blind.rt) { … }` commented out        -> 20c
//   server.js  'deliver' dropped from WAKEUP_KINDS                              -> 20b
//   use-p2p-handlers.ts `if (!shouldWakeBack(routing)) return;` commented out   -> 19b
//   use-p2p-handlers.ts `void handleWakeupRouting(detail);` commented out       -> 19e
//   sw.ts  `pokeOpenClients` replaced by `notifyOpenClients` in the deliver arm -> 21b
//   AregolandFcmService.kt `&& kind != "deliver"` commented onto its own line   -> 21e
const reader = await import('./harness/source-reader.mjs');
const { cut, drive, importsFor, ts, calleeText } = reader;
const settleAll = reader.settle;
const HOOK = 'src/app/hooks/use-p2p-handlers.ts';
const SERVER = 'signaling-server/server.js';
const SW = 'src/sw.ts';
const NATIVE = 'desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge';

/** Kotlin source with every comment blanked (strings kept; line breaks kept). */
const kotlinCode = (text) => {
  const out = text.split('');
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' '; };
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('"""', i)) { const e = text.indexOf('"""', i + 3); i = e < 0 ? text.length : e + 3; }
    else if (text[i] === '"' || text[i] === "'") {
      const q = text[i]; i++;
      while (i < text.length && text[i] !== q && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      i++;
    } else if (text.startsWith('//', i)) { const e = text.indexOf('\n', i); const s = e < 0 ? text.length : e; blank(i, s); i = s; }
    else if (text.startsWith('/*', i)) {
      let d = 0, j = i;
      do { if (text.startsWith('/*', j)) { d++; j += 2; } else if (text.startsWith('*/', j)) { d--; j += 2; } else j++; } while (d > 0 && j < text.length);
      blank(i, j); i = j;
    } else i++;
  }
  return out.join('');
};

// ── 19. Receiving hook: the wiring, driven ──────────────────────────────────
{
  const log = [];
  const calls = (name) => log.filter((e) => e.call && e.name === name);
  const requested = [];
  const signsOfLife = [];
  const manager = {
    ensureFreshConnection: (room, urgent) => log.push({ name: 'ensureFreshConnection', call: true, args: [room, urgent] }),
    isConnected: (room) => { log.push({ name: 'isConnected', call: true, args: [room] }); return false; },
  };
  const routing = cut(HOOK, 'handleWakeupRouting');
  ok(!!routing.node, 'stage: handleWakeupRouting is cut out of the hook');
  const run = routing.node ? drive(routing.text, {
    ...(await importsFor(HOOK, ['resolveWakeupRoom', 'shouldWakeBack', 'wakeBackGraceMs', 'getPeerIdFromRoomId', 'loadIdentity', 'ownIdentityForRoom'])),
    requestDeliveryFrom: (room, opts) => { requested.push({ room, opts }); },
    // 1924: whoever wakes us is awake — a sign of life that resets the easing.
    clearMessageWakeupThrottle: (id) => signsOfLife.push(id),
    manager,
  }, { strict: true, name: HOOK, log }).value : async () => {};

  const { rn, rt } = await blindCallRoom(ROOM);
  await run({ kind: 'message', rn, rt });
  ok(calls('ensureFreshConnection').some((c) => c.args[0] === ROOM),
    '19a counter-probe: a message wakeup resolves the blinded id and pulls up exactly that line');
  ok(requested.length === 1 && requested[0].room === ROOM,
    `19a the handler wakes the sender of a message wakeup back (${requested.length} wake-back(s))`);
  ok(signsOfLife.length === 1 && signsOfLife[0] === PEER,
    '19a an incoming wakeup is a sign of life of its sender: the wakeup easing towards him resets (1924)');
  ok(requested[0]?.opts?.delayMs === wakeBackGraceMs({ kind: 'message', rn, rt }),
    '19a the handler first waits out the grace period (delayMs from wakeBackGraceMs)');
  log.length = 0;
  const reached = requested[0]?.opts?.alreadyReached?.();
  ok(reached === false && calls('isConnected').some((c) => c.args[0] === ROOM),
    '19a the wake-back is dropped when the line is up by then (alreadyReached asks manager.isConnected(room))');

  for (const kind of ['deliver', 'sync', 'revoke']) {
    requested.length = 0; log.length = 0;
    await run({ kind, room: ROOM });
    ok(calls('ensureFreshConnection').length === 1,
      `19b counter-probe: a '${kind}' wakeup still reaches the handler and pulls up the line`);
    ok(requested.length === 0,
      `19b a '${kind}' wakeup never wakes back — no endless loop, no silent probe (${requested.length} wake-back(s))`);
  }

  // 19c: the wake-back has its own short pace — driven on a fake clock.
  const wake = cut(HOOK, 'wakeForIncomingDelivery');
  ok(!!wake.node, 'stage: wakeForIncomingDelivery is cut out of the hook');
  let now = 1_000_000;
  const flushed = [];
  const wakeScope = {
    lastDeliveryWakeMs: 0,
    lastDeliverKindWakeMs: 0,
    Date: { now: () => now },
    logDiag: () => {},
    getSignalingMux: () => ({ wake: () => {} }),
    flushAllPending: (why) => flushed.push(why),
    // 4892ag: the wake the scenario chat.background-fetch reads
    noteWakeDelivery: (kind) => noted.push(kind),
  };
  const noted = [];
  const wakeRun = wake.node ? drive(wake.text, wakeScope, { strict: true, name: HOOK }).value : () => {};
  wakeRun('native', 'deliver'); now += 1_000;
  wakeRun('native', 'deliver');
  const inPace = flushed.length;
  now += 2_500;
  wakeRun('native', 'deliver');
  const afterPace = flushed.length;
  wakeRun('native', 'message'); now += 5_000;
  wakeRun('native', 'message');
  ok(inPace === 1, `19c a second wake-back within 3 s is held back (${inPace} flush(es))`);
  ok(afterPace === 2, `19c the wake-back has its own short pace: after 3 s it runs again (${afterPace})`);
  ok(flushed.length === 3,
    `19c the ordinary wakeup keeps its own, longer pace and is not used up by the wake-back (${flushed.length})`);
  ok(noted.join(',') === 'deliver,deliver,message',
    `19c only a wake that passes its pace is noted for the scenario (4892ag: ${noted.join(',')})`);

  // 19d/e: both entry doors hand the routing on.
  const handedOn = [];
  const doorScope = {
    handleWakeupRouting: async (r) => { handedOn.push(r); },
    wakeForIncomingDelivery: () => {},
  };
  const nativeDoor = cut(HOOK, 'onNativePushWakeup');
  ok(!!nativeDoor.node, 'stage: onNativePushWakeup is cut out of the hook');
  const nativeRun = nativeDoor.node ? drive(nativeDoor.text, { ...doorScope, resolvePushCallRoom: async () => '', onNativeCallPush: () => {} },
    { name: HOOK }).value : () => {};
  const detail = { _t: 'wakeup', kind: 'message', rn, rt };
  nativeRun({ detail });
  await settleAll();
  ok(handedOn.length === 1 && handedOn[0] === detail, '19e the native wakeup starts the sender resolution (handleWakeupRouting(detail))');
  handedOn.length = 0;
  nativeRun({ detail: { _t: 'callcancel' } });
  await settleAll();
  ok(handedOn.length === 0, '19e counter-probe: a call push does not go the wakeup route');

  const swDoor = cut(HOOK, 'onSwMessage');
  ok(!!swDoor.node, 'stage: onSwMessage is cut out of the hook');
  const swRun = swDoor.node ? drive(swDoor.text, { ...doorScope, callRoomAllowed: () => false }, { name: HOOK }).value : () => {};
  handedOn.length = 0;
  swRun({ data: { type: 'push-wakeup', kind: 'message', room: ROOM } });
  await settleAll();
  ok(handedOn.length === 1 && handedOn[0].kind === 'message' && handedOn[0].room === ROOM,
    '19d the service-worker wakeup hands kind and room on to handleWakeupRouting');
}

// ── 20. Relay: blinded id + silent kind, driven ─────────────────────────────
{
  const sf = reader.parse(SERVER);
  const route = reader.findAll(sf, (n) => ts.isIfStatement(n) && /req\.url === '\/push\/wakeup'/.test(n.expression.getText(sf)))[0];
  ok(!!route, "stage: the relay's /push/wakeup route is cut out of server.js");
  const fcm = [];
  const web = [];
  const answers = [];
  const rows = [['fcm-token', 'fcm'], ['{"endpoint":"x"}', 'webpush']];
  const rateSlot = cut(SERVER, 'takeRateSlot');
  const blindReal = cut(SERVER, 'blindCallRoom');
  const serverScope = {
    ...(await importsFor(SERVER, ['nodeRandomBytes', 'nodeCreateHash'])),
    readBody: async (req) => req.body,
    verifyIdentityOwnership: async () => true,
    // 2955: the route checks the v2 signed string (kind/test/delay_ms honoured only when signed).
    PUSH_SIG_V2: 2,
    verifyPushRequest: async () => true,
    pushWakeupRateLimit: new Map(),
    pushTestWakeupRateLimit: new Map(),
    pushSilentWakeupRateLimit: new Map(), // 3536c
    pushWakeupIpRateLimit: new Map(),
    wakeupAudibleByTarget: new Map(),
    callerIp: () => '127.0.0.1',
    isContactBanned: () => false,
    isWakeupGuardianBond: () => false,
    WAKEUP_SOUND_POT: {},
    WAKEUP_BOND_AUDIBLE_PER_PAIR: 10,
    WAKEUP_AUDIBLE_PER_TARGET: 3,
    WAKEUP_AUDIBLE_WINDOW_MS: 60_000,
    db: { exec: () => [{ values: rows }], run: () => {} },
    sendFcmWakeup: async (token, kind, test, blind, quiet) => { fcm.push({ token, kind, test, blind, quiet }); return { ok: true }; },
    sendWebPush: async (sub, payload) => { web.push(payload); return { ok: true }; },
    isApnsProvider: (p) => p === 'apns' || p === 'apns-dev',
    vapidKeys: {},
    // 3495cd: the chat tags of a wake-up (tests/muted-wake.smoke.mjs) — none here.
    wakeChatTags: () => null,
  };
  serverScope.takeRateSlot = drive(rateSlot.text, serverScope, { name: 'server.ts' }).value;
  serverScope.blindCallRoom = drive(blindReal.text, serverScope, { name: 'server.ts' }).value;
  // 2912v: the route checks the stamp through the shared freshness helper.
  serverScope.SIGNED_REQUEST_MAX_AGE_MS = 5 * 60 * 1000;
  serverScope.isTimestampFresh = drive(cut(SERVER, 'isTimestampFresh').text, serverScope, { name: 'server.ts' }).value;
  // 5207h: the route ends in the shared pushWakeupAfterProof (also behind the
  // push_wakeup frame) and names its kinds through PUSH_WAKEUP_KINDS — both real.
  serverScope.PUSH_WAKEUP_KINDS = reader.topConst(SERVER, 'PUSH_WAKEUP_KINDS');
  Object.assign(serverScope, {
    knockPairRoom: () => {},
    acceptsUnknownRequests: () => true,
    getLinkedDeviceIds: () => new Set(),
    sendApnsWake: async () => ({ ok: true }),
  });
  serverScope.pushWakeupAfterProof = drive(cut(SERVER, 'pushWakeupAfterProof').text, serverScope, { name: 'server.ts' }).value;
  const handle = route
    ? drive(`async (req, res) => { ${route.getText(sf)} }`, serverScope, { name: 'server.ts', strict: true }).value
    : async () => {};
  const post = async (body) => {
    fcm.length = 0; web.length = 0; answers.length = 0;
    const res = { headersSent: false, writeHead: (s) => { answers.push(s); res.headersSent = true; }, end: () => {} };
    await handle({ method: 'POST', url: '/push/wakeup', body: JSON.stringify(body), headers: {}, socket: {} }, res);
  };
  const stamp = () => new Date().toISOString();

  await post({ device_id: PEER, target_device_id: ME, signature: 's', sig_v: 2, timestamp: stamp(), kind: 'message' });
  ok(fcm.length === 1 && web.length === 1,
    `20 counter-probe: the driven route reaches both push ways (fcm ${fcm.length}, web ${web.length}, answers ${answers.join(',')})`);
  const blind = fcm[0]?.blind;
  ok(!!blind?.rn && !!blind?.rt,
    '20a the Google push gets the BLINDED id (rn/rt)');
  ok(!!blind && !JSON.stringify(fcm[0]).includes(ROOM) && !JSON.stringify(fcm[0]).includes(PEER),
    '20a …and never the room or an id in clear text');
  ok(!!blind && (await resolveWakeupRoom({ kind: 'message', rn: blind.rn, rt: blind.rt })) === ROOM,
    '20a the relay derives the pair room exactly like the app (the app resolves its rn/rt to its own pair room)');
  ok(web[0]?.room === ROOM,
    '20a Web Push carries the room in clear (that payload is unreadable to the relay, RFC 8291)');

  await post({ device_id: PEER, target_device_id: ME, signature: 's', sig_v: 2, timestamp: stamp(), kind: 'deliver' });
  ok(fcm.length === 1 && fcm[0].kind === 'deliver' && web[0]?.kind === 'deliver',
    `20b 'deliver' is an allowed wakeup kind (reached the pushes as '${fcm[0]?.kind}')`);

  await post({ device_id: ME, target_device_id: ME, signature: 's', sig_v: 2, timestamp: stamp(), kind: 'message', test: true });
  ok(fcm.length === 1, '20 counter-probe: the self-test reaches the push');
  ok(fcm[0]?.blind == null && !('room' in (web[0] ?? {})),
    '20 the self-test carries no pair-room id');

  // 20c: rn/rt land in the FCM payload — sendFcmWakeup itself, driven.
  const send = cut(SERVER, 'sendFcmWakeup');
  ok(!!send.node, 'stage: sendFcmWakeup is cut out of server.js');
  const bodies = [];
  const sendRun = send.node ? drive(send.text, {
    fcmServiceAccount: { project_id: 'p' },
    fetchFcmAccessToken: async () => 'token',
    fetch: async (url, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200 }; },
    fcmAccessToken: null,
    PUSH_FETCH_TIMEOUT_MS: 5000,
    AbortSignal,
    // 3407: an install without a wake key — the legacy clear form (the sealed
    // form has its own run, tests/push-kind-sealed.smoke.mjs).
    pushWakeKey: () => null,
    wakeupData: (_key, kind) => (kind ? { _t: 'wakeup', kind } : { _t: 'wakeup' }),
  }, { name: 'server.ts', strict: true }).value : async () => {};
  await sendRun('tok', 'message', false, { rn: 'RN', rt: 'RT' }, false);
  ok(bodies.length === 1, '20c counter-probe: the driven sendFcmWakeup posts one message');
  ok(bodies[0]?.message?.data?.rn === 'RN' && bodies[0]?.message?.data?.rt === 'RT',
    '20c rn/rt land in the FCM data payload');
  bodies.length = 0;
  await sendRun('tok', 'message', false, null, false);
  ok(bodies.length === 1 && !('rn' in (bodies[0]?.message?.data ?? {})),
    '20c without a pair room nothing like rn/rt is sent');
}

// ── 21. Silence: the wake-back shows NO wrong notification anywhere ─────────
{
  const sf = reader.parse(SW);
  const listener = reader.findAll(sf, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
    && calleeText(n.parent) === 'self.addEventListener' && n.parent.arguments[0]?.getText(sf) === '"push"')[0];
  ok(!!listener, 'stage: the service worker push listener is cut out of sw.ts');
  let windows = [];
  const shown = [];
  const swScope = {
    ...(await importsFor(SW, ['targetForWakeupKind', 'NOTIF_TEXT_DEFAULTS', 'fillNotifText'])),
    self: {
      clients: { matchAll: async () => windows },
      registration: { showNotification: async (title, opts) => { shown.push({ title, ...opts }); }, getNotifications: async () => [] },
    },
    isDeviceLocked: async () => false,
    fireDueReminders: async () => 0,
    loadNotifPrefs: async () => ({ push: true, sounds: true, calls: true }),
    notifTypeOn: () => true,
    isQuietNow: async () => false,
    // 3495cd: the muted-chat check (tests/muted-wake.smoke.mjs) — nothing muted here.
    wakeIsMutedOnly: async () => false,
  };
  // 2958: the worker reads its texts from IndexedDB; here nothing was pushed — German.
  swScope.loadNotifTexts = async () => ({ ...swScope.NOTIF_TEXT_DEFAULTS });
  for (const fn of ['notifyOpenClients', 'pokeOpenClients', 'wakeupKindBody', 'testKindBody', 'showQuietWakeup', 'hasVisibleClient']) {
    const c = cut(SW, fn);
    if (c.node) swScope[fn] = drive(c.text, swScope, { name: SW, strict: true }).value;
  }
  const onPush = listener ? drive(listener.getText(sf), swScope, { name: SW, strict: true }).value : () => {};
  const push = async (payload, wins) => {
    windows = wins; shown.length = 0;
    let done = Promise.resolve();
    onPush({ data: { json: () => payload }, waitUntil: (p) => { done = p; } });
    await done;
  };
  const hiddenWindow = () => { const posted = []; return { visibilityState: 'hidden', posted, postMessage: (m) => posted.push(m) }; };

  let w = hiddenWindow();
  await push({ _t: 'wakeup', kind: 'deliver', room: ROOM }, [w]);
  ok(w.posted.length === 1 && w.posted[0].type === 'push-wakeup' && w.posted[0].kind === 'deliver' && w.posted[0].room === ROOM,
    '21a the service worker hands the wake-back on (the hidden window gets kind deliver + room)');
  ok(shown.length === 0,
    `21b a hidden window counts as reached: the wake-back shows nothing then (${shown.length} notification(s))`);

  await push({ _t: 'wakeup', kind: 'deliver', room: ROOM }, []);
  ok(shown.length === 1 && shown[0].silent === true,
    '21c no window: one silent notification (userVisibleOnly), nothing more');
  ok(shown.length === 1 && shown[0].body !== 'Es liegt etwas für dich an.' && shown[0].body !== wakeupBodyFor('message'),
    '21c the wake-back does not inherit the text "Es liegt etwas für dich an" nor the message text');

  w = hiddenWindow();
  await push({ _t: 'wakeup', kind: 'message', room: ROOM }, [w]);
  ok(w.posted.length === 1 && w.posted[0].kind === 'message' && w.posted[0].room === ROOM,
    '21d the ordinary wakeup also hands kind and room on to the app');
  ok(shown.length === 1, '21d counter-probe: the ordinary wakeup with only a hidden window does notify');

  function wakeupBodyFor(kind) { return swScope.wakeupKindBody?.(kind, swScope.NOTIF_TEXT_DEFAULTS); }

  const fcm = kotlinCode(read(`${NATIVE}/AregolandFcmService.kt`));
  ok(/if \(kind != null && kind != "sync" && kind != "deliver"(?: && kind != "seen")?\s*\n(?:\s*&& !mutedOnly\s*\n)?\s*&& !AppVisibility\.visible\.get\(\)/.test(fcm),
    '21e the native shell shows no notification for the wake-back (the condition, read without comments)');
}

// ── 22. Native shell: saved wakeups are not lost ────────────────────────────
// Kotlin: read as code, comments blanked (a commented-out line no longer counts).
{
  const fcm = kotlinCode(read(`${NATIVE}/AregolandFcmService.kt`));
  // Das Aufheben muss VOR dem Meldungs-Block stehen: wirft der (fehlende
  // Berechtigung, fehlender Kanal), bräche onMessageReceived ab und der Weckruf
  // wäre auch aus dem Speicher weg — genau dort, wo er gebraucht wird.
  const iStore = fcm.search(/if \(!rn\.isNullOrEmpty\(\) && !rt\.isNullOrEmpty\(\)\) \{\s*\n\s*PendingWakeStore\.add\(applicationContext, rn, rt, data\["kind"\]\)/);
  const iNotif = fcm.indexOf('WakeupNotifier.show(applicationContext');
  ok(iStore > 0 && iNotif > 0 && iStore < iNotif,
    'der Weckruf wird aufgehoben, BEVOR die Meldung gebaut wird');

  const storeKt = kotlinCode(read(`${NATIVE}/PendingWakeStore.kt`));
  ok(/fun readJson\(/.test(storeKt) && !/fun takeAll\(/.test(storeKt),
    'der Speicher wird beim ersten Abruf NICHT geleert (der läuft vor dem Mount der Hörer)');
  ok(/MAX_READS/.test(storeKt) && /reads < MAX_READS/.test(storeKt),
    'nach ein paar Ausgaben ist Schluss — sonst weckte jeder Neustart erneut');
  ok(/TTL_MS/.test(storeKt) && /prune\(/.test(storeKt),
    'Überholtes fällt über eine Frist raus, statt ewig zu wecken');
  ok(!/\.apply\(\)/.test(storeKt) && /\.commit\(\)/.test(storeKt),
    'geschrieben wird mit commit(): der FCM-Dienst darf direkt danach sterben');

  const plugin = kotlinCode(read(`${NATIVE}/AregolandNativePlugin.kt`));
  ok(/PendingWakeStore\.readJson\(activity\.applicationContext\)/.test(plugin),
    'die Hülle reicht aufgehobene Weckrufe beim „bin bereit" nach');
  ok(/trigger\("pushWakeup", it\)/.test(plugin),
    'sie gehen denselben Weg wie ein frisch eingetroffener Weckruf');
  ok(/put\("replayed", true\)/.test(plugin),
    'ein nachgereichter Ruf ist als solcher markiert (er wartet kürzer)');
}

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
