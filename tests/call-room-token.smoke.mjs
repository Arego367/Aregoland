// Wächter für die verschleierte Anruf-Raum-Kennung (Deckblatt 905 Schritt A).
//
// Der Anruf-Weckruf über den Google-Push trug die Anruf-Raum-ID im Klartext —
// und die Raum-ID IST die Beziehung (beide Arego-IDs, sortiert). FCM-Datenfelder
// sind nicht Ende-zu-Ende verschlüsselt, Google las also bei jedem Anruf mit,
// wer wen anruft. Seitdem gehen statt `room` nur `rn`/`rt` raus.
//
// Das Verfahren gibt es DREIMAL — im Vermittler (`blindCallRoom`,
// signaling-server/server.js), in der App (call-room-token.ts) und in der
// nativen Hülle (CallGateLogic.kt, 3509p — vorher CallRoomToken.kt) und im
// iPhone (VoipCalls.swift). Läuft eins davon aus dem Tritt, klingelt
// kein Handy mehr, ohne dass ein Test rot wird. Genau das fängt diese Datei ab.
//
// Läuft als:  npx tsx tests/call-room-token.smoke.mjs

import { readFileSync } from 'fs';
import { randomBytes as nodeRandomBytes, createHash as nodeCreateHash } from 'crypto';
import {
  blindCallRoom,
  callRoomTag,
  resolveCallRoomToken,
  groupRingTag,
  resolveGroupRingToken,
  GROUP_RING_LABEL,
  noteCallRoom,
  recentCallRooms,
} from '../src/app/lib/signal/call-room-token.ts';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const SERVER = 'signaling-server/server.js';
const KOTLIN = 'desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/CallGateLogic.kt';
const SWIFT = 'native/ios/AregolandShell/VoipCalls.swift';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const serverSrc = read(SERVER);
const kotlinSrc = read(KOTLIN);
const swiftSrc = read(SWIFT);

const ROOM = 'aaaa1111:bbbb2222';
const OTHER = 'aaaa1111:cccc3333';

// ── 1. App-Seite: auflösen geht auf, aber nur für den richtigen Raum ──────────
{
  const { rn, rt } = await blindCallRoom(ROOM);
  ok(await resolveCallRoomToken(rn, rt, [OTHER, ROOM]) === ROOM, 'richtiger Raum wird gefunden');
  ok(await resolveCallRoomToken(rn, rt, [OTHER]) === null, 'fremder Raum passt nicht');
  ok(await resolveCallRoomToken(rn, rt, []) === null, 'ohne Kandidaten kein Treffer');
  ok(await resolveCallRoomToken('', rt, [ROOM]) === null, 'ohne Nonce kein Treffer');
  ok(await resolveCallRoomToken(rn, '', [ROOM]) === null, 'ohne Kennung kein Treffer');
}

// ── 2. Die Kennung verrät den Raum nicht ─────────────────────────────────────
{
  const { rn, rt } = await blindCallRoom(ROOM);
  const wire = rn + rt;
  ok(!wire.includes('aaaa1111') && !wire.includes('bbbb2222') && !wire.includes(':'),
    'keine Arego-ID und kein Raum-Trenner in der Kennung');

  // Zwei Pushes desselben Raums dürfen NICHT verkettbar sein — sonst sähe der
  // Vermittler zwar nicht WER, aber sehr wohl „dieselben zwei schon wieder".
  const a = await blindCallRoom(ROOM);
  const b = await blindCallRoom(ROOM);
  ok(a.rn !== b.rn && a.rt !== b.rt, 'zwei Pushes desselben Raums sehen unverwandt aus');

  // Genug Zufall, um nicht durchprobierbar zu sein (96 bzw. 128 Bit).
  ok(rn.length === 16, `Nonce ist 12 Byte / 16 Zeichen (ist ${rn.length})`);
  ok(rt.length === 22, `Kennung ist 16 Byte / 22 Zeichen (ist ${rt.length})`);
  ok(/^[A-Za-z0-9_-]+$/.test(wire), 'Kennung ist base64url (FCM-Datenfelder sind Zeichenketten)');
}

// ── 3. Vermittler-Seite: dieselbe Rechnung wie die App ───────────────────────
// Die echte Funktion aus server.js ausschneiden und ausführen — nicht nachbauen,
// sonst prüft der Test seine eigene Kopie statt des ausgelieferten Codes.
{
  const start = serverSrc.indexOf('function blindCallRoom(room, groupRing = false) {');
  ok(start > 0, 'blindCallRoom in server.js gefunden');
  const end = serverSrc.indexOf('\n}', start);
  const src = serverSrc.slice(start, end + 2);
  const label = /const GROUP_RING_LABEL = '([^']+)';/.exec(serverSrc)?.[1];
  ok(label === GROUP_RING_LABEL, `Vermittler und App nennen dasselbe Gruppen-Etikett (${label})`);
  const blindOnServer = new Function('nodeRandomBytes', 'nodeCreateHash', 'GROUP_RING_LABEL', `${src}; return blindCallRoom;`)(
    nodeRandomBytes, nodeCreateHash, label,
  );
  // 3509p: ein Gruppen-Klingeln — gleiche Gestalt, anderes Etikett.
  {
    const g = blindOnServer(ROOM, true);
    ok(await groupRingTag(g.rn, ROOM) === g.rt, 'Gruppen-Klingeln: Vermittler und App rechnen dieselbe Kennung');
    ok(await resolveCallRoomToken(g.rn, g.rt, [ROOM]) === null, 'eine Gruppen-Kennung geht NICHT als gewöhnlicher Anruf auf');
    ok(await resolveGroupRingToken(g.rn, g.rt, [OTHER, ROOM]) === ROOM, 'die App löst die Gruppen-Kennung gegen ihre Räume auf');
    const p = blindOnServer(ROOM);
    ok(await resolveGroupRingToken(p.rn, p.rt, [ROOM]) === null, 'ein direkter Anruf geht NICHT als Gruppen-Klingeln auf');
    ok(g.rn.length === p.rn.length && g.rt.length === p.rt.length, 'für den Vermittler sehen beide gleich aus');
  }

  const { rn, rt } = blindOnServer(ROOM);
  ok(await callRoomTag(rn, ROOM) === rt, 'Vermittler und App rechnen dieselbe Kennung');
  ok(await resolveCallRoomToken(rn, rt, [OTHER, ROOM]) === ROOM, 'App löst eine echte Server-Kennung auf');
  ok(await callRoomTag(rn, OTHER) !== rt, 'Vermittler-Kennung passt nicht auf einen fremden Raum');
}

// ── 4. Im Push steht kein Klartext-Raum mehr ────────────────────────────────
// Der eigentliche Zweck der ganzen Aufgabe: `sendFcmCall` darf `room` nicht
// mehr in die FCM-Nutzlast schreiben — bei KEINEM der vier Anruf-Wege.
{
  const start = serverSrc.indexOf('async function sendFcmCall(');
  warnPoint(start > 0, 'sendFcmCall in server.js gefunden');
  const body = serverSrc.slice(start, serverSrc.indexOf('\n  let resp;', start));
  warnPoint(!/\broom:/.test(body), 'sendFcmCall schreibt kein `room` in die Push-Nutzlast');
  for (const t of ['call', 'callcancel', 'callreject', 'callaccept']) {
    const m = new RegExp(`_t: '${t}', rn, rt`).test(body);
    warnPoint(m, `_t:'${t}' geht mit rn/rt statt room raus`);
  }
}

// ── 5. Native Hüllen rechnen nachweislich dasselbe ──────────────────────────
// Kotlin und Swift lassen sich hier nicht ausführen — darum die in ihren Quellen
// dokumentierten Referenz-Vektoren (gewöhnlich UND Gruppe) gegen die App, und
// die Zutaten der Rechnung. Kotlin läuft zusätzlich echt im Release-Bau
// (`pruefeAnrufTor`, CallGateLogicCheck.kt).
{
  const vec = (src) => /nonce `([^`]+)`, room `([^`]+)` →\s*(?:[*/]*\s*)?plain `([^`]+)`, group `([^`]+)`/.exec(src);
  for (const [name, src] of [['CallGateLogic.kt', kotlinSrc], ['VoipCalls.swift', swiftSrc]]) {
    const m = vec(src);
    ok(!!m, `Referenz-Vektoren in ${name} gefunden`);
    if (m) {
      const [, nonce, room, plain, group] = m;
      ok(await callRoomTag(nonce, room) === plain, `${name}: gewöhnlicher Vektor stimmt mit der App (${plain})`);
      ok(await groupRingTag(nonce, room) === group, `${name}: Gruppen-Vektor stimmt mit der App (${group})`);
    }
  }
  warnPoint(kotlinSrc.includes('"$nonce\\u0000$room"'), 'Kotlin trennt Nonce und Raum mit dem Null-Byte');
  warnPoint(kotlinSrc.includes('"$GROUP_RING_LABEL\\u0000$room"') && kotlinSrc.includes(`GROUP_RING_LABEL = "${GROUP_RING_LABEL}"`), 'Kotlin setzt das Gruppen-Etikett davor');
  warnPoint(kotlinSrc.includes('MessageDigest.getInstance("SHA-256")'), 'Kotlin nutzt SHA-256');
  warnPoint(/copyOf\(TAG_BYTES\)/.test(kotlinSrc) && /TAG_BYTES = 16/.test(kotlinSrc), 'Kotlin kürzt auf 16 Byte');
  warnPoint(swiftSrc.includes(`groupRingLabel = "${GROUP_RING_LABEL}"`), 'Swift nennt dasselbe Gruppen-Etikett');
}

// ── 6. Gemerkte Anruf-Räume ─────────────────────────────────────────────────
// Ohne diesen Merker fände der Anrufer die Absage (`callreject`) nicht mehr
// zu, wenn der Angerufene in keinem Kontakt steht.
{
  noteCallRoom(ROOM);
  ok(recentCallRooms().includes(ROOM), 'ein laufender Anruf-Raum steht als Kandidat bereit');
  noteCallRoom('');
  ok(!recentCallRooms().includes(''), 'ein leerer Raum wird nicht gemerkt');
  const { rn, rt } = await blindCallRoom(ROOM);
  ok(await resolveCallRoomToken(rn, rt, recentCallRooms()) === ROOM,
    'Absage lässt sich allein über den gemerkten Anruf-Raum auflösen');
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(failed ? 1 : 0);
