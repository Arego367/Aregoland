// Deckblatt 1535 Schritte K und L — der Ausgesperrte hämmert nicht mehr.
//
// ── DER ANLASS ─────────────────────────────────────────────────────────────
//
// 1535 hat den Zutritt zur MLS- und zur Meta-Leitung an die Zugehörigkeit
// gehängt. Wer nicht (mehr) dazugehört, bekommt am Beitritt einen `4001`-Rahmen
// — bewusst denselben wie eine nie angemeldete Leitung und wie ein Haus, das es
// gar nicht gibt. Der Rahmen ist dabei der RÜCKWEG: der MLS-Empfänger hängt
// seinen Wiederaufbau daran, sonst bliebe die Leitung eines frisch aufgenommenen
// Mitglieds offen und tot.
//
// Die Kehrseite stand danach im Empfänger: ein FESTER Takt von 3 s, ohne Ende.
// Ein dauerhaft Ausgeschlossener mit offener App klopfte damit zwanzigmal je
// Minute an — und traf genau den Menschen, für den der Riegel gebaut ist.
//
// ── WAS DIESER LAUF FESTNAGELT ─────────────────────────────────────────────
//
//   H1  Eine abgewiesene Leitung stirbt in Millisekunden. Das ist die Zahl, auf
//       der die ganze Unterscheidung ruht (siehe H4) — sie steht hier als
//       gemessener Wert und nicht als Annahme.
//   H2  Der ALTE Takt hämmert wirklich: fester Abstand, 20 Versuche je Minute,
//       und der zwanzigste ist so eng wie der erste.
//   H3  Der NEUE Takt lässt nach, ohne aufzugeben: er wächst, überschreitet den
//       Deckel nie, und es kommt nie ein „nie wieder" heraus.
//   H4  Eine Leitung, die WIRKLICH gearbeitet hat, setzt den Abstand zurück —
//       sonst schleppte ein Gerät mit wackligem Netz seinen Abstand über
//       Stunden mit, obwohl es willkommen ist.
//   H5  Das Fenster schließt sich: wird die Anwesenheits-Liste mitten in der
//       Versuchsreihe publiziert, kommt der nächste Versuch durch und die Reihe
//       hört auf. Das ist der Fall, den ein reiner Zähler („nach N aufgeben")
//       verlöre.
//
// Jeder Halt hat unten seinen eigenen Mutanten, und jeder stirbt an einem
// anderen — ein Mutant belegt nur die Zusicherungen bis zu der, an der er fällt.
//
// ── WARUM DAS HIER GEHT UND NICHT IM BROWSER ───────────────────────────────
//
// Der Wiederaufbau lag bis 1535k als drei Zeilen im `close`-Ereignis des
// React-Hakens `use-mls-commit-receiver.ts`. Dort war er nicht messbar: der
// Haken liest seine Räume aus der IndexedDB, ein Prüflauf hätte einen Browser
// samt vorbereitetem MLS-Stand gebraucht, um drei Zeilen Zeitrechnung zu sehen.
// Er liegt jetzt in `subscribeMlsBroadcastPersistent`
// (`src/app/lib/mls/commit-broadcast.ts`) — ein gewöhnliches Modul, das hier
// gegen einen ECHTEN Signaling-Server fährt.
//
// WAS DAMIT NICHT GEMESSEN IST, und das gehört dazu: dass der Haken diese
// Funktion aufruft. Das ist eine einzige Aufruf-Zeile, und wenn sie falsch ist,
// kommt gar keine Leitung zustande — laut, nicht still.
//
// ── DIE ZEIT LÄUFT VIRTUELL, DIE LEITUNGEN SIND ECHT ───────────────────────
//
// Gewartet wird nicht: der Zeitgeber wird eingehängt und feuert sofort. Gezählt
// wird, welchen Abstand der Plan VERLANGT hat. Die WebSocket-Verbindungen und
// ihre Abweisungen sind dabei echt — gemessen wird also der Takt, den ein echter
// Server einem echten Aufbau aufzwingt, nur ohne die Wartezeit dazwischen
// abzusitzen. Für H1 läuft die Uhr dagegen echt; das ist ja die Messung.
//
// WO DIESER LAUF LÄUFT: kuratiert in Phase 1 des Deploy-Gates. Der Glob aus 1b
// greift nicht — der sammelt nur `signaling-server/*.smoke.mjs`, und dieser Lauf
// muss App-Code laden, also über `tsx` starten.
//
// Lauf:  npx tsx tests/mls-wiederverbinden.smoke.mjs

import { spawn } from 'node:child_process';
import { unlinkSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { webcrypto } from 'node:crypto';
import { smokePort } from '../signaling-server/test-port.mjs';
import { smokeDbPath } from '../signaling-server/test-db.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ── Browser-Umgebung, die der App-Code beim Laden erwartet ─────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;

const TEST_DB = smokeDbPath('mls-wiederverbinden-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// `signalingWsUrl()` baut die Adresse aus `window.location` — der Ladeort IST
// das Backend (server-base.ts). Ohne diesen Vorgeber zeigte der App-Code ins
// Leere, und der Lauf wäre rot aus einem Grund, der mit seinem Gegenstand
// nichts zu tun hat. Bewusst der ECHTE Test-Port, damit die Leitungen unten
// wirklich an unserem Server landen und nicht an einem Vorgetäuschten.
globalThis.location = {
  protocol: 'http:',
  host: `127.0.0.1:${TEST_PORT}`,
  hostname: '127.0.0.1',
  origin: `http://127.0.0.1:${TEST_PORT}`,
  href: `http://127.0.0.1:${TEST_PORT}/`,
};

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const { subscribeMlsBroadcastPersistent } = await import('../src/app/lib/mls/commit-broadcast.ts');
const { erzeugeWiederverbindePlan, reconnectNumbers }
  = await import('../src/app/lib/reconnect-plan.ts');
const { baseMs: WIEDERVERBINDEN_BASIS_MS, capMs: WIEDERVERBINDEN_DECKEL_MS, stableMs: WIEDERVERBINDEN_STABIL_MS } = reconnectNumbers();
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const { saeAnkerZeile, publiziereAnwesenheitsListe, signiere } = await import('../signaling-server/test-space-anchor.mjs');

let ok = 0, bad = 0;
const check = (name, cond) => { if (cond) { ok++; console.log(`✓ ${name}`); } else { bad++; console.error(`✗ ${name}`); } };
// Eine Vorbedingung, die nicht hält, macht jede Zeile dahinter bedeutungslos —
// „er kommt nicht durch" ist an einem Server, der gar nicht läuft, trivial wahr.
const aufbau = (name, cond) => {
  check(`AUFBAU ${name}`, cond);
  if (!cond) { console.log(`\n${ok} ok, ${bad} fehlgeschlagen (Aufbau gescheitert — Abbruch)`); process.exit(1); }
};
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

async function makeIdentity() {
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await webcrypto.subtle.exportKey('jwk', kp.publicKey);
  const publicKeyJwk = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
  const privateKeyJwk = await webcrypto.subtle.exportKey('jwk', kp.privateKey);
  return {
    deviceId: await deriveDeviceIdFromJwk(publicKeyJwk),
    displayName: 'Prüfling',
    publicKeyJwk, privateKeyJwk, priv: kp.privateKey,
    keyType: 'jwk',
    createdAt: new Date().toISOString(),
  };
}

// Der Prüfling ist ein angemeldetes Konto, das NICHT zum Haus gehört — genau
// die Lage, in der das Beitritts-Gate aus 1535 abweist. Das Haus gehört einem
// anderen; sein Anker wird VOR dem Server-Start gesät (danach hält
// `pragma user_version` den Server davon ab, die Tabellen zu verwerfen).
const pruefling = await makeIdentity();
const gruender = await makeIdentity();
const HAUS = 'space-1535kl-haus';
saeAnkerZeile(TEST_DB, HAUS, gruender.deviceId);
localStorage.setItem('aregoland_identity', JSON.stringify(pruefling));

const child = spawn(process.execPath, [resolve(REPO, 'signaling-server/server.js')], {
  // 2945o: the anchored house is gated by its level ({18}) — the candidate
  // needs a level, or the room cuts him for his age instead of for the
  // membership rule measured here.
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [pruefling.deviceId]: 18, [gruender.deviceId]: 18 }) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

/**
 * Fährt das Dauer-Abonnement mit einem gegebenen Plan, bis `versuche` Aufbauten
 * gezählt sind — oder bis eine Leitung STEHT (dann kommt kein weiterer Versuch,
 * und die Frist bricht ab). Liefert die Abstände, die der Plan verlangt hat.
 */
function taktMessen({ plan, versuche = Infinity, spaceId = HAUS, vorVersuch = null,
                     budgetMs = Infinity, stehtNachMs = 0, fristMs = 15_000, warteAuf = null }) {
  return new Promise((fertig) => {
    const abstaende = [];
    let sub = null, fertigGemeldet = false, virtuell = 0, stehtTimer = null;
    const schluss = (grund) => {
      if (fertigGemeldet) return; fertigGemeldet = true;
      clearTimeout(frist); if (stehtTimer !== null) clearTimeout(stehtTimer);
      try { sub?.close(); } catch {}
      fertig({ abstaende, versuche: abstaende.length + 1, grund, virtuellMs: virtuell });
    };
    const frist = setTimeout(() => schluss('frist'), fristMs);
    sub = subscribeMlsBroadcastPersistent({
      spaceId,
      onMessage: () => {},
      plan,
      onVersuch: (nr, wartezeit) => {
        if (nr > 1) abstaende.push(wartezeit);
        if (stehtTimer !== null) { clearTimeout(stehtTimer); stehtTimer = null; }
        vorVersuch?.(nr);
        if (nr >= versuche) { schluss('genug'); return; }
        // Kommt binnen `stehtNachMs` KEIN weiterer Versuch, hat die Leitung
        // gehalten. Echte Zeit, echte Leitung — das ist die einzige Stelle, an
        // der wirklich gewartet wird, und sie misst genau das Ereignis, das der
        // Riegel erlaubt: der Prüfling ist drin.
        if (stehtNachMs > 0) stehtTimer = setTimeout(() => schluss('steht'), stehtNachMs);
      },
      // ── Virtuelle Uhr mit BUDGET ─────────────────────────────────────────
      //
      // Der Zeitgeber feuert sofort, gezählt wird der VERLANGTE Abstand — sonst
      // liefe H2 allein 60 s und H3 über eine Stunde.
      //
      // Das Budget ist dabei nicht Bequemlichkeit, sondern der Riegel gegen
      // einen Mutanten, den ein „feuert immer"-Zeitgeber NICHT fängt: wer
      // „aufgeben" als sehr großen (oder unendlichen) Abstand ausdrückt, käme
      // sonst durch, weil die verlangte Zahl weggeworfen wird. Mit Budget hört
      // die Reihe da auf, wo sie in Wirklichkeit auch aufhörte.
      setTimer: (fn, ms) => {
        if (!Number.isFinite(ms) || ms < 0) { schluss('kein-versuch-mehr'); return null; }
        virtuell += ms;
        if (virtuell > budgetMs) { schluss('budget'); return null; }
        // The next attempt fires only once `warteAuf` has settled, not at once:
        // the virtual clock outran the real HTTP publication in H5 (2585).
        const offen = warteAuf?.();
        if (offen) {
          const h = { t: null, weg: false };
          offen.catch(() => {}).then(() => { if (!h.weg) h.t = setTimeout(fn, 0); });
          return h;
        }
        return setTimeout(fn, 0);
      },
      clearTimer: (h) => {
        if (h === null) return;
        if (typeof h === 'object' && 'weg' in h) { h.weg = true; if (h.t !== null) clearTimeout(h.t); return; }
        clearTimeout(h);
      },
    });
  });
}

/** Versuche, die in die ersten `fensterMs` fallen — der erste zählt mit. */
function versucheImFenster(abstaende, fensterMs) {
  let t = 0, n = 1;
  for (const a of abstaende) { t += a; if (t <= fensterMs) n++; else break; }
  return n;
}

try {
  let ready = false;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  aufbau('der Signaling-Server läuft', ready);

  // ══ H1 — wie schnell stirbt eine abgewiesene Leitung? ═══════════════════
  //
  // Auf dieser Zahl ruht die einzige Unterscheidung, die der Plan treffen kann
  // (H4). Hier läuft die Uhr echt.
  const lebensdauern = [];
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    await new Promise((r) => {
      let fertig = false;
      const s = subscribeMlsBroadcastPersistent({
        spaceId: HAUS,
        onMessage: () => {},
        plan: erzeugeWiederverbindePlan({ basisMs: 60_000 }),
        onVersuch: (nr) => {
          if (nr === 2 && !fertig) { fertig = true; lebensdauern.push(Date.now() - t0); s.close(); r(); }
        },
        setTimer: (fn) => setTimeout(fn, 0),
        clearTimer: (h) => clearTimeout(h),
      });
      setTimeout(() => { if (!fertig) { fertig = true; s.close(); r(); } }, 5000);
    });
  }
  const langsamste = Math.max(...lebensdauern);
  check(`H1 eine abgewiesene Leitung stirbt binnen ${langsamste} ms — weit unter der Schwelle von ${WIEDERVERBINDEN_STABIL_MS} ms`,
    lebensdauern.length === 5 && langsamste < WIEDERVERBINDEN_STABIL_MS / 2);

  // ══ H2 — der ALTE Takt: fest, und er hört nicht auf ═════════════════════
  //
  // Nachgebaut als Plan mit Basis = Deckel = 3000 und ohne Streuung: genau die
  // Regel, die bis 1535k im `close`-Ereignis des Hakens stand.
  const altPlan = erzeugeWiederverbindePlan({ basisMs: 3_000, deckelMs: 3_000, zufall: () => 1 });
  const alt = await taktMessen({ plan: altPlan, versuche: 21 });
  aufbau('H2: der Ausgesperrte kommt in 21 Anläufen kein einziges Mal durch', alt.abstaende.length === 20);
  const altSumme = alt.abstaende.reduce((a, b) => a + b, 0);
  check(`H2 fester Takt: alle 20 Abstände sind 3000 ms (Summe ${altSumme} ms = ${(altSumme / 1000).toFixed(0)} s)`,
    alt.abstaende.every((x) => x === 3_000));
  check('H2 der zwanzigste Versuch liegt so eng wie der erste — es wird nie nachgelassen',
    alt.abstaende[19] === alt.abstaende[0]);

  // ══ H3 — der NEUE Takt: nachlassen, ohne aufzugeben ════════════════════
  const neuPlan = erzeugeWiederverbindePlan({ zufall: () => 1 });
  const neu = await taktMessen({ plan: neuPlan, versuche: 21 });
  aufbau('H3: auch hier kommt der Ausgesperrte in 21 Anläufen nicht durch', neu.abstaende.length === 20);
  const neuSumme = neu.abstaende.reduce((a, b) => a + b, 0);
  check(`H3 der Abstand wächst (${neu.abstaende.slice(0, 6).join('/')} … ms)`,
    neu.abstaende[0] < neu.abstaende[1] && neu.abstaende[1] < neu.abstaende[2] && neu.abstaende[2] < neu.abstaende[3]);
  check(`H3 der Deckel hält: kein Abstand über ${WIEDERVERBINDEN_DECKEL_MS} ms (größter ${Math.max(...neu.abstaende)})`,
    neu.abstaende.every((x) => x <= WIEDERVERBINDEN_DECKEL_MS));
  check('H3 aufgegeben wird nie: jeder Abstand ist eine endliche, positive Zahl',
    neu.abstaende.every((x) => Number.isFinite(x) && x > 0));
  // Die Aussage, um die es geht — als VERHÄLTNIS, nicht als Vorkommen: dieselbe
  // Zahl Versuche kostet den neuen Takt ein Vielfaches an Zeit.
  check(`H3 dieselben 20 Versuche dauern jetzt ${(neuSumme / altSumme).toFixed(0)}-mal so lange (${(neuSumme / 60000).toFixed(0)} min statt ${(altSumme / 60000).toFixed(0)} min)`,
    neuSumme > altSumme * 20);
  // Beide Seiten mit DERSELBEN Zählweise, sonst vergleicht die Zeile zwei
  // verschiedene Fragen: Versuche im Fenster, der erste zählt mit.
  const neuInMinute = versucheImFenster(neu.abstaende, 60_000);
  const altInMinute = versucheImFenster(alt.abstaende, 60_000);
  check(`H3 und trotzdem bleibt der Anfang eng: ${neuInMinute} Versuche in der ersten Minute statt ${altInMinute}`,
    neuInMinute >= 4 && neuInMinute <= 6 && altInMinute >= 20);

  // ══ H4 — eine Leitung, die gearbeitet hat, setzt zurück ════════════════
  //
  // Am Plan selbst gemessen: die Lebensdauer ist das Einzige, was der Aufrufer
  // ihm über die gefallene Leitung sagt.
  {
    const p = erzeugeWiederverbindePlan({ zufall: () => 1 });
    const kurz = [p.nachAbbruch(20), p.nachAbbruch(20), p.nachAbbruch(20), p.nachAbbruch(20)];
    aufbau('H4: vier kurze Leitungen haben den Abstand hochgetrieben', kurz[3] > kurz[0]);
    const nachLang = p.nachAbbruch(WIEDERVERBINDEN_STABIL_MS);
    check(`H4 nach einer Leitung, die ${WIEDERVERBINDEN_STABIL_MS} ms gestanden hat, geht es wieder bei ${WIEDERVERBINDEN_BASIS_MS} ms los (gemessen ${nachLang})`,
      nachLang === WIEDERVERBINDEN_BASIS_MS);
    const knappDrunter = erzeugeWiederverbindePlan({ zufall: () => 1 });
    knappDrunter.nachAbbruch(20); knappDrunter.nachAbbruch(20);
    check('H4 knapp UNTER der Schwelle wird NICHT zurückgesetzt — sonst genügte eine zähe Abweisung, um den Deckel zu umgehen',
      knappDrunter.nachAbbruch(WIEDERVERBINDEN_STABIL_MS - 1) > WIEDERVERBINDEN_BASIS_MS);
  }

  // ══ H5 — das Fenster schließt sich ═════════════════════════════════════
  //
  // Der Fall, den ein reiner Zähler verlöre: der Prüfling wird MITTEN in der
  // Versuchsreihe aufgenommen. Der nächste Versuch muss durchkommen — und zwar
  // innerhalb eines Zeitbudgets, sonst wäre „nach zwei Stunden schon" auch ein
  // Bestehen.
  {
    let publikation = null;
    const p = erzeugeWiederverbindePlan({ zufall: () => 1 });
    const lauf = await taktMessen({
      plan: p,
      budgetMs: 120_000,   // zwei Minuten virtuelle Zeit
      stehtNachMs: 1_200,  // so lange muss die Leitung wirklich stehen
      // Waits on the publication, not on a race against it: in real time the
      // next attempt is seconds away; with the instant clock it came first (2585).
      warteAuf: () => publikation,
      vorVersuch: (nr) => {
        if (nr === 4 && publikation === null) {
          publikation = publiziereAnwesenheitsListe(BASE, HAUS, gruender.deviceId,
            { privateKey: gruender.priv, publicKeyJwk: gruender.publicKeyJwk },
            [pruefling.deviceId]);
        }
      },
    });
    // Erst die Vorbedingung: hat die Aufnahme überhaupt stattgefunden? Ohne sie
    // sagt ein „er kam nicht durch" nichts, und ein „er kam durch" wäre ein
    // anderer Befund als der gemeinte.
    let publiziert = false;
    try { await publikation; publiziert = true; } catch (err) { console.error('   Publikation:', err?.message ?? err); }
    aufbau('H5: die Anwesenheits-Liste wurde mitten in der Reihe wirklich publiziert', publiziert === true);

    check(`H5 der frisch Aufgenommene kommt durch, ohne dass jemand die App anfasst `
      + `(${lauf.versuche} Versuche, ${(lauf.virtuellMs / 1000).toFixed(0)} s virtuelle Wartezeit, Ende: ${lauf.grund})`,
      lauf.grund === 'steht');
    check(`H5 und zwar binnen zwei Minuten — ein Zähler, der vorher aufgäbe, verlöre genau diesen Menschen`,
      lauf.virtuellMs <= 120_000 && lauf.versuche >= 4);
  }
  // ══ H6 — ein gescheiterter AUFBAU tötet das Abonnement nicht ═══════════
  //
  // Es gibt eine Lage, in der gar keine Leitung entsteht — dann kommt auch kein
  // `close`, an dem der Wiederaufbau sonst hängt. Ohne Klammer stürbe das
  // Abonnement genau dort, still und für immer: die Klasse, gegen die dieser
  // ganze Umbau gebaut ist.
  //
  // Hergestellt wird der Schaden echt, nicht nachgestellt: `signalingWsUrl()`
  // liest `window.location`; ohne sie wirft der Aufbau sofort. Wer den Fall nur
  // beschriebe, statt ihn herzustellen, hätte eine Zeile ohne Beleg.
  {
    const echteLocation = globalThis.location;
    delete globalThis.location;
    let wiederDa = false;
    const p = erzeugeWiederverbindePlan({ zufall: () => 1 });
    const lauf = await taktMessen({
      plan: p,
      budgetMs: 60_000,
      stehtNachMs: 1_200,
      vorVersuch: (nr) => {
        // Nach zwei gescheiterten Aufbauten ist die Adresse wieder da. Der
        // Prüfling gehört seit H5 zum Haus, die Leitung muss also stehen.
        if (nr === 3 && !wiederDa) { wiederDa = true; globalThis.location = echteLocation; }
      },
    });
    globalThis.location = echteLocation;
    aufbau('H6: die ersten beiden Aufbauten sind wirklich gescheitert', lauf.versuche >= 3);
    check(`H6 ein gescheiterter Aufbau wird wiederholt statt still zu sterben `
      + `(${lauf.versuche} Versuche, Ende: ${lauf.grund})`,
      lauf.grund === 'steht');
  }
  // ══ H7 — a full house room says so, and the house keeps saying it ════════
  //
  // 2107b. Up to 2107 a full `space-mls:` answered with a bare `1008`, the line
  // retried for ever, missed every commit — and the person learned nothing.
  // The server now sends `join_rejected` with `reason: 'full'` first (only to a
  // proven member, after the membership gate). Filling the real server's room
  // takes 5001 distinct proven devices, 3+ minutes — driven once for 2107 in a
  // rig, not here. So this half talks to a stand-in built on the server's own
  // `WebSocketServer`, speaking the real frames in the real order: the line's
  // nonce (`auth_challenge`, 2955), `auth_ok` with `proven`, then `join_rejected` + `close 1008` for the first two
  // joins, then `joined`. What is measured is the app code, not the stand-in.
  {
    const { createServer } = await import('node:http');
    const { WebSocketServer } = await import('../signaling-server/websocket-server.js');
    const { isMlsLineFull, subscribeMlsLineFull } = await import('../src/app/lib/mls/line-refusal.ts');
    const { publishMlsBroadcast, MlsRoomFullError, MlsRelayBusyError } = await import('../src/app/lib/mls/commit-broadcast.ts');
    const VOLL_HAUS = 'space-2107b-haus';
    let abweisen = 2, joins = 0;
    // 2298: how the stand-in answers a frame that asks (`ack`) — like the real
    // relay: 'accept' → `relay_accepted`, 'refuse' → `relay_refused` busy,
    // 'silent' → nothing (a server that never answers).
    let relayAntwort = 'accept';
    const http = createServer();
    const wss = new WebSocketServer({ server: http });
    wss.on('connection', (ws) => {
      ws.on('message', (roh) => {
        let m; try { m = JSON.parse(roh.toString()); } catch { return; }
        // 2955: the real server answers the line's nonce request first; the
        // house line binds its proof to it (`getLineProof`) and sends no
        // `auth` without it — a stand-in that stays silent here gets no
        // `auth` and no `join` at all (H7 red after 2955bs, 2955df).
        if (m.type === 'auth_challenge_request') { ws.send(JSON.stringify({ type: 'auth_challenge', nonce: 'h7-stand-in-nonce' })); return; }
        if (m.type === 'auth') { ws.send(JSON.stringify({ type: 'auth_ok', proven: true })); return; }
        if (m.type === 'join') {
          joins++;
          if (abweisen > 0) {
            abweisen--;
            ws.send(JSON.stringify({ type: 'join_rejected', room: m.roomId, reason: 'full' }));
            ws.close(1008, 'Room full');
          } else {
            ws.send(JSON.stringify({ type: 'joined', room: m.roomId }));
          }
          return;
        }
        if (typeof m.ack === 'string' && relayAntwort !== 'silent') {
          ws.send(JSON.stringify(relayAntwort === 'accept'
            ? { type: 'relay_accepted', room: m.room ?? null, ack: m.ack }
            : { type: 'relay_refused', room: m.room ?? null, reason: 'busy', ack: m.ack }));
        }
      });
    });
    const vollPort = await smokePort();
    await new Promise((r) => http.listen(vollPort, '127.0.0.1', r));
    const echteLocation = globalThis.location;
    globalThis.location = { ...echteLocation, host: `127.0.0.1:${vollPort}`, origin: `http://127.0.0.1:${vollPort}`, href: `http://127.0.0.1:${vollPort}/` };
    try {
      const stand = [];
      const aus = subscribeMlsLineFull(() => stand.push(isMlsLineFull(VOLL_HAUS)));
      aufbau('H7: before anything the house is not marked', isMlsLineFull(VOLL_HAUS) === false);
      const versuche = [];
      const sub = subscribeMlsBroadcastPersistent({
        spaceId: VOLL_HAUS,
        onMessage: () => {},
        plan: { nachAbbruch: () => 150 },
        onVersuch: (nr) => versuche.push({ nr, voll: isMlsLineFull(VOLL_HAUS) }),
      });
      // Waits on the first mark change, not a fixed 120 ms: under gate load the clock lost (2585).
      let bis = Date.now() + 10_000;
      while (stand.length < 1 && Date.now() < bis) await warte(10);
      check('H7 the refusal reaches the house: after the first „full" it is marked',
        isMlsLineFull(VOLL_HAUS) === true);
      // Waits on the clearing after `joined`, not a fixed 900 ms: under gate load the clock lost (2585).
      bis = Date.now() + 10_000;
      while (stand.length < 2 && Date.now() < bis) await warte(10);
      // Fixed wait on purpose: absence check — no further flicker may arrive in this window.
      await warte(300);
      aufbau(`H7: the stand-in refused twice and then took the line (joins ${joins})`, joins >= 3 && abweisen === 0);
      check('H7 it stays standing across the next attempt — the second attempt started with the house still marked',
        versuche.some((v) => v.nr === 2 && v.voll === true));
      check('H7 and it ends where the room takes the line: after `joined` the house is no longer marked',
        isMlsLineFull(VOLL_HAUS) === false);
      check(`H7 no flicker: marked once, cleared once (changes ${JSON.stringify(stand)})`,
        stand.length === 2 && stand[0] === true && stand[1] === false);
      sub.close();
      aus();

      // P16: a commit into a full room is not „sent". Anchor: into an open room it is.
      abweisen = 1;
      let fehler = null;
      try {
        await publishMlsBroadcast({ spaceId: VOLL_HAUS, message: { algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'AAAA', epoch: 2, senderRegistrationId: 1, senderDeviceId: pruefling.deviceId } });
      } catch (err) { fehler = err; }
      check(`H7 a commit into a full room rejects with the reason (got ${fehler?.name ?? 'resolve'})`,
        fehler instanceof MlsRoomFullError);
      check('H7 and the sending device shows it too', isMlsLineFull(VOLL_HAUS) === true);
      let offenFehler = 'none';
      try {
        await publishMlsBroadcast({ spaceId: VOLL_HAUS, message: { algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'AAAA', epoch: 3, senderRegistrationId: 1, senderDeviceId: pruefling.deviceId } });
      } catch (err) { offenFehler = err?.name ?? String(err); }
      check(`H7 ANCHOR: into a room with space the same commit goes out (error: ${offenFehler})`, offenFehler === 'none');

      // 2298: the relay at its limit refuses the frame — not „sent" either (P16).
      relayAntwort = 'refuse';
      let busyFehler = null;
      try {
        await publishMlsBroadcast({ spaceId: VOLL_HAUS, message: { algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'AAAA', epoch: 4, senderRegistrationId: 1, senderDeviceId: pruefling.deviceId } });
      } catch (err) { busyFehler = err; }
      check(`H8 a commit the relay refuses rejects with the reason (got ${busyFehler?.name ?? 'resolve'})`,
        busyFehler instanceof MlsRelayBusyError);
      // … and a server that never answers is a no, after the deadline (S10).
      relayAntwort = 'silent';
      let stillFehler = null;
      const t0 = Date.now();
      try {
        await publishMlsBroadcast({ answerMs: 300, spaceId: VOLL_HAUS, message: { algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'AAAA', epoch: 5, senderRegistrationId: 1, senderDeviceId: pruefling.deviceId } });
      } catch (err) { stillFehler = err; }
      check(`H8 no answer is a no: it rejects after its deadline (${stillFehler ? 'rejected' : 'resolved'} after ${Date.now() - t0} ms)`,
        stillFehler instanceof Error && Date.now() - t0 >= 300);
      relayAntwort = 'accept';
    } finally {
      globalThis.location = echteLocation;
      http.close();
    }
  }
} catch (err) {
  // Ein Abbruch soll als ROT mit Grund enden, nicht als nackter Stapel ohne
  // Zusammenfassung: sonst liest sich ein wirklich gefundener Fehler wie ein
  // kaputter Prüflauf, und die Zeile „n ok, m fehlgeschlagen" fehlt dem, der
  // das Protokoll überfliegt.
  bad++;
  console.error(`✗ LAUF ABGEBROCHEN: ${err?.stack ?? err}`);
} finally {
  child.kill('SIGTERM');
  await warte(200);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(`\n${ok} ok, ${bad} fehlgeschlagen`);

// ── VERLÄSSLICHKEIT — gemessen, nicht geschätzt ────────────────────────────
//
// Gemessen am 06.09.2026, gegen `696cd32f` plus den Umbau dieses Schritts.
//
//   * Gegen den HEILEN Stand: 5 von 5 Läufen grün (17 Prüfungen), 0 falsch rot,
//     langsamster Lauf 7 s.
//   * Gegen den KAPUTTEN Stand: 7 Mutanten, jeder vor dem Lauf im Baum
//     nachgewiesen, je 3 Läufe, jedes Mal dieselbe Zahl. Jeder stirbt an einem
//     ANDEREN Halt — ein Mutant belegt nur die Zusicherungen BIS zu der, an der
//     er fällt:
//
//       Mutant                                  rot  stirbt an
//       ────────────────────────────────────────────────────────────────────
//       Deckel weg                               5   H2 „fester Takt" / H3 Deckel
//       Wachstum weg (immer Basis)               4   H3 Wachstum
//       Zurücksetzen weg                         1   H4
//       Aufgeben nach 5 Versuchen                1   AUFBAU H2
//       Wiederaufbau ganz weg                    2   H1 + AUFBAU H2
//       Stabil-Schwelle auf 50 ms                1   H1
//       Wiederaufbau am FALSCHEN Raum            2   H5
//       nur UMBENANNT (3 Namen)                  0   — muss GRÜN bleiben
//
//     Der vorletzte ist der wichtigste und kam erst im zweiten Anlauf dazu:
//     ohne ihn hatte H5 GAR KEINEN eigenen Mutanten. „Aufgeben nach 5
//     Versuchen" sah aus wie einer — er stirbt aber schon an H2, weil die
//     Reihe dort 21 Versuche braucht. H5 wäre damit unbelegt geblieben, und
//     zwar unsichtbar: die Zahl „1 rot" stand ja da.
//
//     Der letzte muss GRÜN bleiben und tut es (3 von 3): dieser Lauf misst über
//     die Leitung und über verlangte Abstände, nicht über Namen. Wer die drei
//     Funktionen umbenennt, hält damit keinen Deploy auf.
//
//   * Kein Netz nach außen: eigener Server auf freiem Port, Wegwerf-Datenbank.
//     Die einzige echte Wartezeit ist die Frage „steht die Leitung jetzt?"
//     (1,2 s in H5) — sie misst genau das Ereignis, das der Riegel erlaubt.
//     Jede Zeile, die eine ABWESENHEIT behauptet, hat einen ANKER daneben: H5
//     prüft erst, ob die Aufnahme überhaupt stattgefunden hat, bevor sie
//     daraus etwas schließt.
//
// ── H7 (2107b) — measured 24.09.2026 against `46a8f306` + step 2107b ─────────
//
//   * Whole: 3 of 3 runs green, 28 checks (H1–H6 unchanged, 9 new in H7).
//   * Mutants in `commit-broadcast.ts`, each proven in the tree, reset checked
//     with `diff`, 3 runs each, the same count every time:
//       - the `join_rejected: full` branch swallowed (the finding)   → 3 red
//       - reason read, but the house not marked                      → 3 red
//       - marking cleared when the socket OPENS instead of `joined`  → 1 red
//         (the „no flicker" line — a refused line opens too)
//       - never cleared                                               → 2 red
//       - `publishMlsBroadcast` ignoring the refusal                  → 2 red
//   * NOT measured here: that the server sends the frame, and only after the
//     membership gate. That is the server's half; it needs a full room of
//     5001 distinct proven devices and was driven in a rig for 2107b against
//     the real join path, capacity lowered to 10 in a copy only — numbers in
//     `Doku/6 Spaces Module.md` 6.119. And not the notice on the screen: the
//     two `NoticeBox` lines in `SpacesScreen.tsx` read `isMlsLineFull` and
//     nothing else.
//
// ── H8 (2298) — measured 24.09.2026 against `0148dafe` + cover sheet 2298 ──────
//
//   * Whole: 3 of 3 runs green, 30 checks (2 new in H8; the H7 stand-in now
//     answers a frame that asks with `relay_accepted`, like the real relay).
//   * Mutants in `commit-broadcast.ts`, reset checked with `diff`, 2 runs each:
//       - `relay_refused` ignored                                     → 1 red
//       - resolving 50 ms after sending again (the old behaviour)     → 1 red
//   * The server half — that the real relay answers `relay_accepted` /
//     `relay_refused` with the sender's own `ack` — is measured against the
//     real server in `signaling-server/relay-fan-out-budget.smoke.mjs`.
process.exit(bad === 0 ? 0 : 1);
