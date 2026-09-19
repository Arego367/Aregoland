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
}

// ── 6. Der Rück-Weckruf geht an den richtigen Gegenüber ──────────────────────
{
  resetDeliveryWakeStateForTests();
  sent.length = 0;
  requestDeliveryFrom(ROOM);
  await settle();
  ok(sent.length === 1, `genau ein Weckruf raus (waren ${sent.length})`);
  const req = sent[0] ?? { url: '', body: {} };
  ok(req.url.endsWith('/push/wakeup'), 'geht an den Weckruf-Eingang des Vermittlers');
  ok(req.body.target_device_id === PEER, 'Ziel ist der Absender, nicht wir selbst');
  ok(req.body.device_id === ME, 'Absender des Rück-Rufs sind wir');
  ok(req.body.kind === 'deliver', 'Typ ist der stille Rück-Weckruf');
  // Inhaltsfreiheit: nichts über die Sache selbst darf mitreisen.
  const felder = Object.keys(req.body).sort().join(',');
  ok(felder === 'device_id,kind,public_key_jwk,signature,target_device_id,timestamp',
    `nur Routing-Felder im Rück-Weckruf (ist: ${felder})`);
}

// ── 7. Sperrzeit: kein Wecken im Dauerlauf ───────────────────────────────────
{
  sent.length = 0;
  requestDeliveryFrom(ROOM);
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
  await settle();
  ok(sent.length === 0, 'Leitung steht → kein Rück-Weckruf');

  // Und die Sperre wurde wieder freigegeben, damit ein späterer echter Bedarf
  // nicht an einem nie gesendeten Ruf hängen bleibt.
  sent.length = 0;
  requestDeliveryFrom(SECOND_ROOM, { delayMs: 20, alreadyReached: () => false });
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
  ok(await waitFor(() => sent.length >= 2, 2000),
    `der abgewiesene Rück-Weckruf wird wiederholt (kamen ${sent.length})`);
  ok(sent[1]?.body.target_device_id === PEER, 'die Wiederholung geht an denselben Gegenüber');
  ok(sent[1]?.body.kind === 'deliver', 'und ist wieder der stille Rück-Weckruf');

  // Angekommen heißt fertig: kein Dauerlauf hinter dem 200 her.
  await pause(200);
  ok(sent.length === 2, `nach dem angenommenen Ruf ist Schluss (waren ${sent.length})`);

  // Und die Sperre steht jetzt, wo sie etwas sperrt: ein echter Ruf ging raus.
  clearMessageWakeupThrottle(PEER);
  requestDeliveryFrom(ROOM);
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
  await waitFor(() => sent.length >= 1, 500);
  await pause(60);              // Sperre (10 ms) ist längst abgelaufen …
  requestDeliveryFrom(ROOM);    // … der Ruf liegt aber noch in der Schlange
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
  await waitFor(() => sent.length >= 6, 3000);
  await pause(200);
  ok(sent.length === 6, `nach 6 Versuchen hört die Wiederholung auf (waren ${sent.length})`);

  // Aufgegeben heißt nicht gesperrt: die Sperre darf nicht dort stehen bleiben,
  // wo nie ein Ruf rausging — ein späterer echter Bedarf muss wieder durch.
  clearMessageWakeupThrottle(PEER);
  setzeAntworten(() => 200);
  requestDeliveryFrom(ROOM);
  await waitFor(() => sent.length >= 7, 1000);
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
  ok(await waitFor(() => sent.length >= 4, 3000),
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
  ok(await waitFor(() => sent.length >= 2, 2000),
    `eine Anfrage ohne Antwort hält die Schlange nicht auf (kamen ${sent.length})`);

  // Und das Versuchen endet trotzdem — der Deckel greift auch hier.
  await waitFor(() => sent.length >= 6, 3000);
  await pause(300);
  ok(sent.length === 6, `auch ohne Antwort ist nach 6 Versuchen Schluss (waren ${sent.length})`);

  // Aufgegeben heißt nicht gesperrt: der Gegenüber ist wieder erreichbar.
  setzeAntworten(() => 200);
  clearMessageWakeupThrottle(PEER);
  requestDeliveryFrom(ROOM);
  ok(await waitFor(() => sent.length >= 7, 1000),
    'nach dem Aufgeben friert der Gegenüber nicht für die App-Sitzung ein');
}

// ── 16. Eine späte Antwort gilt nicht für den laufenden Versuch ─────────────
// Sobald die Schlange ohne Antwort weitergeht, kann die alte Antwort noch
// kommen. Sie darf den Versuch, der gerade läuft, nicht beenden — sonst stünde
// ein „200" von einem Aufruf, den niemand mehr zählt, für einen anderen.
{
  resetDeliveryWakeStateForTests();
  setWakeBackPaceForTests(5, 5, 10, 40);
  clearMessageWakeupThrottle(PEER);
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
  await waitFor(() => sent.length >= 2, 2000);   // Versuch 1 abgelaufen, Versuch 2 läuft
  ersteAntwort();                                 // jetzt erst antwortet Versuch 1
  await pause(200);
  ok(sent.length > 2, `die späte 200 beendet den laufenden Versuch nicht (waren ${sent.length})`);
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
  await waitFor(() => sent.length >= 1, 1000);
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
  ok(await waitFor(() => sent.length >= 2, 2000),
    `eine abgelaufene Frist wird wiederholt statt verschluckt (kamen ${sent.length})`);
}

// ── 19. Empfangs-Handler: die Verdrahtung stimmt ────────────────────────────
{
  const handler = read('src/app/hooks/use-p2p-handlers.ts');
  ok(/if \(!shouldWakeBack\(routing\)\) return;/.test(handler),
    'der Handler fragt vor dem Zurückwecken, ob dieser Typ überhaupt zurückweckt');
  ok(/alreadyReached: \(\) => manager\.isConnected\(room\)/.test(handler),
    'der Handler lässt den Rück-Ruf entfallen, wenn die Leitung inzwischen steht');
  ok(/delayMs: wakeBackGraceMs\(routing\)/.test(handler),
    'der Handler wartet erst die Gnadenfrist ab');
  ok(/handleWakeupRouting\(detail\)/.test(handler),
    'der native Weckruf stößt die Absender-Auflösung an');
  // Der Rück-Weckruf darf nicht 15 s an der allgemeinen Drossel hängen — aber
  // auch nicht ungebremst durch (sonst erzwingt ein Fremder mit 5 Pushes/Minute
  // ebenso viele Voll-Durchläufe).
  ok(/lastDeliverKindWakeMs/.test(handler) && /3_000/.test(handler),
    'der Rück-Weckruf hat einen eigenen, kurzen Takt statt eines Freifahrtscheins');
}

// ── 20. Vermittler: Kennung + stiller Typ ───────────────────────────────────
{
  const server = read('signaling-server/server.js');
  ok(/const pairRoom = device_id === target_device_id[\s\S]{0,200}\[device_id, target_device_id\]\.sort\(\)\.join\(':'\)/.test(server),
    'Vermittler leitet den Paar-Raum genau wie die App ab (deriveRoomId)');
  ok(/sendFcmWakeup\(token, wakeKind, null, isTest, pairRoom \? blindCallRoom\(pairRoom\) : null, quiet\)/.test(server),
    'Google-Push bekommt die VERSCHLEIERTE Kennung, nie den Raum im Klartext');
  ok(/if \(blind && blind\.rn && blind\.rt\) \{ data\.rn = blind\.rn; data\.rt = blind\.rt; \}/.test(server),
    'rn/rt landen in der Push-Nutzlast');
  ok(/'guardian', 'revoke', 'deliver'/.test(server), "'deliver' ist ein erlaubter Weck-Typ");
  ok(/room: pairRoom/.test(server),
    'Web-Push trägt den Raum im Klartext (Nutzlast dort nach RFC 8291 unlesbar)');
  ok(/device_id === target_device_id\s*\n\s*\? null/.test(server),
    'Selbst-Test bekommt keine Paar-Raum-Kennung');
}

// ── 21. Stille: der Rück-Weckruf zeigt NIRGENDS eine falsche Meldung ────────
{
  const sw = read('src/sw.ts');
  ok(/data\.kind === "deliver"/.test(sw), 'Service Worker behandelt den Rück-Weckruf eigens');
  // „gibt es ein Fenster", NICHT „ist eins sichtbar": sonst sähe der ABSENDER
  // bei fast jedem Rück-Weckruf eine Meldung für seine EIGENE Nachricht.
  ok(/pokeOpenClients\(\{ type: "push-wakeup", kind: "deliver", room: data\.room \}\)/.test(sw),
    'Service Worker stößt jedes offene Fenster an, auch ein verdecktes');
  ok(/return clients\.length > 0;/.test(sw),
    'die Anstoß-Antwort hängt an „Fenster da", nicht an „Fenster sichtbar"');
  ok(!/Es liegt etwas für dich an[\s\S]{0,400}kind === "sync"/.test(sw.split('data.kind === "deliver"')[1] ?? ''),
    'der Rück-Weckruf erbt nicht den Text „Es liegt etwas für dich an"');
  ok(/notifyOpenClients\(\{ type: "push-wakeup", kind: data\.kind, room: data\.room \}\)/.test(sw),
    'auch der normale Weckruf reicht Typ und Raum an die App weiter');

  const fcm = read('desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandFcmService.kt');
  ok(/kind != "sync" && kind != "deliver"/.test(fcm),
    'native Hülle zeigt für den Rück-Weckruf keine Meldung');
}

// ── 22. Native Hülle: aufgehobene Weckrufe gehen nicht verloren ─────────────
{
  const fcm = read('desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandFcmService.kt');
  // Das Aufheben muss VOR dem Meldungs-Block stehen: wirft der (fehlende
  // Berechtigung, fehlender Kanal), bräche onMessageReceived ab und der Weckruf
  // wäre auch aus dem Speicher weg — genau dort, wo er gebraucht wird.
  const iStore = fcm.indexOf('PendingWakeStore.add');
  const iNotif = fcm.indexOf('WakeupNotifier.show(applicationContext');
  ok(iStore > 0 && iNotif > 0 && iStore < iNotif,
    'der Weckruf wird aufgehoben, BEVOR die Meldung gebaut wird');

  const storeKt = read('desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/PendingWakeStore.kt');
  ok(/fun readJson\(/.test(storeKt) && !/fun takeAll\(/.test(storeKt),
    'der Speicher wird beim ersten Abruf NICHT geleert (der läuft vor dem Mount der Hörer)');
  ok(/MAX_READS/.test(storeKt) && /reads < MAX_READS/.test(storeKt),
    'nach ein paar Ausgaben ist Schluss — sonst weckte jeder Neustart erneut');
  ok(/TTL_MS/.test(storeKt) && /prune\(/.test(storeKt),
    'Überholtes fällt über eine Frist raus, statt ewig zu wecken');
  ok(!/\.apply\(\)/.test(storeKt) && /\.commit\(\)/.test(storeKt),
    'geschrieben wird mit commit(): der FCM-Dienst darf direkt danach sterben');

  const plugin = read('desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandNativePlugin.kt');
  ok(/PendingWakeStore\.readJson\(activity\.applicationContext\)/.test(plugin),
    'die Hülle reicht aufgehobene Weckrufe beim „bin bereit" nach');
  ok(/trigger\("pushWakeup", it\)/.test(plugin),
    'sie gehen denselben Weg wie ein frisch eingetroffener Weckruf');
  ok(/put\("replayed", true\)/.test(plugin),
    'ein nachgereichter Ruf ist als solcher markiert (er wartet kürzer)');
}

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
