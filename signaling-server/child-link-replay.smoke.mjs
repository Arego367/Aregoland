// Sicherheits-Regression 1353j — eine gelöste Verknüpfung lässt sich nicht
// mit derselben Bitte nachbauen.
//
// Der Riss (gemessen in 1353i): Seit 1353d wartet die unterschriebene Bitte des
// Kindes beim Verwalter, darum gilt sie 24 h statt 5 Minuten. Wer eine Kopie
// aufhob, konnte sie in diesem Fenster ein ZWEITES Mal einreichen: Kind ab Stufe
// 12 löst seinen Verwalter, der Verwalter hängt sich mit derselben Bitte und
// frischer eigener Unterschrift wieder ein, das Kind löst wieder — die Schleife
// endete nicht. Das Recht aus 987/987k (**R12**) war in diesem Fenster nur noch
// ein Vorschlag, und ein Schutz, der davon lebt, dass die Gegenseite ihre Kopie
// wegwirft, ist keiner (**S12**).
//
// Der Riegel hängt seit 1375c an einem EIGENEN Anker: `user_auth.link_request_cutoff`
// — ein Wert je Konto-Zeile, die Millisekunde des letzten Lösens. Eine Bitte, die
// älter ist, ist verbraucht (`isChildLinkRequestSpent`).
//
// Bis 1375c hing er am Verwalter-Verlauf (`guardian_audit_log`), begründet mit
// „kein neuer Speicher, gelesen wird was ohnehin dasteht" (**S2**). Das trug
// nicht: der Verlauf ist Nutzerdaten und darf weg, der Riegel ist ein Beweis und
// muss bleiben. Gemessen in 1375: Kind ab 12 löst (Replay korrekt abgewiesen),
// übt danach SELBST sein Löschrecht aus (`DELETE /child-settings/data/:child_id`)
// — Verlauf leer, derselbe Antrag → 200, der Ex-Verwalter stand wieder im Konto.
// Wer sein Recht ausübt, nahm sich seinen eigenen Schutz weg (**S12**). Nach der
// 90-Tage-Frist des Verlaufs wäre dasselbe von allein passiert. Das ist Fall 8.
//
// 1375j/n: Diese Tabelle gibt es inzwischen nicht mehr, und mit ihr ist der
// Lösch-Endpunkt entfallen (er löschte nichts anderes). Fall 8 misst darum nicht
// mehr einen einzelnen Endpunkt, sondern die Eigenschaft dahinter: dass KEIN
// Nutzer-Weg den Anker leert. Wer je wieder eine Stelle baut, die ihn auf NULL
// setzt, wird hier rot — auch wenn er einen ganz neuen Endpunkt dafür nimmt.
//
// Geprüft wird:
//   1. Kind ab 12 löst selbst → dieselbe Bitte erneut → 403 link_request_spent,
//      und es steht danach WIRKLICH kein Verwalter da.
//   2. Der normale Fall bleibt heil: eine Bitte von vor Stunden (innerhalb der
//      24 h) trägt weiter, solange nichts gelöst wurde.
//   3. Kein Dauerbann: mit einer FRISCHEN Bitte des Kindes geht das Verknüpfen
//      nach dem Lösen wieder.
//   4. Der zweite Löse-Weg zählt auch: `/child-unlink` (der Verwalter nimmt sich
//      selbst heraus) verbraucht die Bitte genauso.
//   5. Bewusst streng: eine gleichzeitig wartende Bitte an einen ANDEREN
//      Verwalter verfällt mit — `removed_by_child` sagt nicht, wer ging, also
//      gilt jedes Lösen am Konto (**R1**: strenger ja, weicher nie).
//   6. KONTOWEIT (1046): Kind mit zwei Geräten — gescannt hat Gerät 1, gelöst
//      wird von Gerät 2. Die Bitte von Gerät 1 muss trotzdem verbraucht sein.
//      Fragte der Riegel nur die eigene Zeile, ginge genau hier der Replay
//      wieder auf.
//   7. 1353l: Die Schreibweise des Zeitstempels darf nichts entscheiden. Eine
//      Bitte mit kleinem `t` (`…t02:53:08.667Z`) meint denselben Augenblick,
//      sortiert als TEXT aber über jedem großen `T` — solange der Riegel Text
//      verglich, griff er bei so einer Bitte nie. Unsere App schreibt das nie,
//      ein verändertes Programm auf dem Kind-Gerät schon (**S12**).
//   8. DER ANLASS von 1375c, in der Form von 1375n: Der Anker hängt an KEINEM
//      Speicher, den jemand leeren kann. Früher lag der Riegel im
//      Verwalter-Verlauf, und das Kind räumte ihn mit seinem eigenen Löschrecht
//      weg — danach trug der alte Antrag wieder (gemessen: 200 statt 403). Der
//      Endpunkt dafür ist mit 1375n weg; geprüft wird jetzt, dass es ihn nicht
//      mehr gibt UND dass im ganzen Server genau EINE Stelle den Anker leert:
//      die 24-Stunden-Frist im Wartungslauf. Ein Endpunkt allein sagte nichts
//      über den nächsten, den jemand baut.
//   9. 1375c — Form des Ankers (**S2**, **R6**): Zweimal lösen am selben Konto
//      hinterlässt weiterhin nur EINEN Anker-Wert je Konto-Zeile, und der ist
//      nie gesunken. Ein Zustand, kein Verlauf. Fällt das um, ist aus dem Anker
//      unbemerkt wieder ein Ereignis-Verlauf geworden — genau die Bauform, die
//      mit `guardian_audit_log` verschwunden ist.
//
// Gegenprobe (dass der Test nicht bloß mitläuft): in `isChildLinkRequestSpent`
// `return false` an den Anfang setzen → 1, 4, 5 und 8 werden rot.
// `markChildLinkRequestsSpent` im Kind-Weg (`/child-settings/remove-guardian`)
// auskommentieren → 1 und 8 rot. Irgendeinem Endpunkt eine Zeile geben, die
// `link_request_cutoff` auf NULL setzt → 8 rot (zwei Stellen statt einer), alles
// andere bliebe grün — genau dafür gibt es 8. In `markChildLinkRequestsSpent`
// statt `UPDATE` ein `INSERT` bauen → 9 rot.
//
// Lauf: node signaling-server/child-link-replay.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, signChildUnlink, signRemoveGuardian, whoamiOwnerRequest, signIdentityLink, online, makeChildLinkTicket } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-link-replay-smoke.db');
// 1254: Der Port wird vergeben, nicht ausgedacht — ein selbst gewählter kollidiert
// früher oder später mit einem der über 110 festen Ports und hält dann den Deploy
// für alle auf.
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Die Identitäten entstehen VOR dem Start — ihre Kennungen müssen in die
// Hand-Freischalt-Liste, die der Server beim Start einliest. Das Kind steht auf
// 12: erst ab da darf es seinen Verwalter selbst entfernen (987k), und genau
// diese Schleife ist der Anlass. Verwalter stehen auf 18 (1346).
const kind = await makeIdentity();
const verwalter = await makeIdentity();
const verwalter2 = await makeIdentity();
// 1375c (Fall 8): eigenes Kind auf 12 — es muss BEIDES selbst dürfen, seinen
// Verwalter entfernen (987k) und sein Löschrecht ausüben (`isSelf` verlangt 12).
const kind6 = await makeIdentity();

const childOutput = [];
let childExit = null;
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [kind.id]: 12, [kind6.id]: 12, [verwalter.id]: 18, [verwalter2.id]: 18 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoami(id, signer) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}`, await whoamiOwnerRequest(signer));
  return { status: r.status, json: await r.json().catch(() => null) };
}
/** 1375c: Das Löschrecht (DSGVO Art. 17) — signiert über `<child_id>delete<ts>`. */
async function loeschrechtAusueben(requester, subjectId) {
  const timestamp = new Date().toISOString();
  const r = await fetch(`${BASE}/child-settings/data/${encodeURIComponent(subjectId)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requester_id: requester.id,
      signature: await sign(requester, subjectId + 'delete' + timestamp),
      timestamp,
    }),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
/**
 * 1375c: Direkt in die Datenbank sehen. Fall 8 und 9 messen, WORAN der Riegel
 * hängt — das ist über die Endpunkte allein nicht zu unterscheiden.
 */
function mitDb(fn) {
  const s = new Database(TEST_DB);
  s.pragma('journal_mode = WAL');
  try { return fn(s); } finally { s.close(); }
}
const ankerWerte = (childId) =>
  mitDb((s) => s.prepare(`SELECT link_request_cutoff FROM user_auth WHERE device_id = ?`).all(childId)
    .map((r) => r.link_request_cutoff));
const sign = async (ident, data) =>
  Buffer.from(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data)))
    .toString('base64');

/**
 * Die unterschriebene BITTE des Kindes — der Teil, den ein Verwalter aufheben und
 * erneut einreichen könnte. `alterMs` schiebt sie in die Vergangenheit, um den
 * echten Ablauf nachzustellen (die Bitte wartet beim Verwalter).
 */
async function bitte(childIdent, parentId, { alterMs = 0, ticket = makeChildLinkTicket(), schreibweise = null } = {}) {
  const kanonisch = new Date(Date.now() - alterMs).toISOString();
  // 1353l: `schreibweise` biegt NUR die Form des Zeitstempels um, nicht den
  // Augenblick — so misst Fall 7 wirklich den Vergleich und nicht nebenbei eine
  // andere Uhrzeit.
  const timestamp = schreibweise ? schreibweise(kanonisch) : kanonisch;
  return {
    child_id: childIdent.id,
    parent_id: parentId,
    child_public_key_jwk: childIdent.jwk,
    // 1357: Der Einmal-Teil steckt im unterschriebenen String. Für diesen
    // Prüflauf ist er nur Beiwerk — was hier gemessen wird, ist der
    // Replay-Riegel aus 1353j, und der hängt am Verlauf, nicht am Teil.
    signature: await sign(childIdent, childIdent.id + 'child_link' + parentId + timestamp + '.' + ticket),
    timestamp,
    link_ticket: ticket,
  };
}

/** Die Bestätigung des Verwalters — immer frisch, wie beim echten Tippen. */
async function bestaetigt(bitteBody, guardianIdent) {
  const guardian_timestamp = new Date().toISOString();
  return {
    ...bitteBody,
    guardian_signature: await sign(
      guardianIdent,
      guardianIdent.id + 'child_link_confirm' + bitteBody.child_id + bitteBody.timestamp + guardian_timestamp,
    ),
    guardian_timestamp,
    guardian_public_key_jwk: guardianIdent.jwk,
  };
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');
  sockets.push(await online(TEST_PORT, kind));
  sockets.push(await online(TEST_PORT, verwalter));
  sockets.push(await online(TEST_PORT, verwalter2));
  assertEq((await whoami(kind.id, kind)).json?.fsk_stufe, 12, '0 Ausgangslage: Kind steht auf 12');

  // ── 1) Der gemessene Fall: lösen, dann dieselbe Bitte erneut ──────────────
  const bitte1 = await bitte(kind, verwalter.id);
  assertEq((await post('/child-link', await bestaetigt(bitte1, verwalter))).status, 200, '1a Verknüpfung entsteht');
  assertEq((await whoami(kind.id, kind)).json?.guardian_1, verwalter.id, '1b Verwalter steht');
  assertEq((await post('/child-settings/remove-guardian', await signRemoveGuardian(kind, verwalter.id))).status,
    200, '1c Kind ab 12 löst selbst');
  assertEq((await whoami(kind.id, kind)).json?.guardian_1, null, '1d Verwalter ist weg');

  const replay = await post('/child-link', await bestaetigt(bitte1, verwalter));
  assertEq(replay.status, 403, '1e derselbe Antrag noch einmal → abgewiesen');
  assertEq(replay.json?.error, 'link_request_spent', '1f Fehlercode link_request_spent');
  assertEq((await whoami(kind.id, kind)).json?.guardian_1, null, '1g und es steht weiterhin KEIN Verwalter da');

  // ── 3) Kein Dauerbann: mit frischer Zustimmung geht es wieder ─────────────
  const frisch = await bitte(kind, verwalter.id);
  assertEq((await post('/child-link', await bestaetigt(frisch, verwalter))).status, 200,
    '3a frische Bitte des Kindes → Verknüpfung entsteht wieder');
  assertEq((await whoami(kind.id, kind)).json?.guardian_1, verwalter.id, '3b Verwalter steht wieder');
  assertEq((await whoami(kind.id, kind)).json?.fsk_stufe, 12, '3c Stufe bleibt 12 (1353c hält mit)');

  // ── 4) Der zweite Löse-Weg zählt genauso ─────────────────────────────────
  assertEq((await post('/child-unlink', await signChildUnlink(verwalter, kind.id))).status, 200,
    '4a Verwalter nimmt sich selbst heraus');
  const replay2 = await post('/child-link', await bestaetigt(frisch, verwalter));
  assertEq(replay2.status, 403, '4b seine eigene alte Bitte trägt auch nicht mehr');
  assertEq(replay2.json?.error, 'link_request_spent', '4c Fehlercode link_request_spent');
  assertEq((await whoami(kind.id, kind)).json?.guardian_1, null, '4d kein Verwalter eingetragen');

  // ── 2) Der normale Fall bleibt heil ──────────────────────────────────────
  // Eine Bitte von vor sechs Stunden, ohne Lösen dazwischen: der Verwalter
  // bestätigt sie jetzt, und sie trägt. Genau dafür gibt es die 24 h.
  const kind2 = await makeIdentity();
  sockets.push(await online(TEST_PORT, kind2));
  const alt = await bitte(kind2, verwalter.id, { alterMs: 6 * 60 * 60 * 1000 });
  assertEq((await post('/child-link', await bestaetigt(alt, verwalter))).status, 200,
    '2a sechs Stunden alte Bitte trägt weiter (die 24 h sind unangetastet)');
  assertEq((await whoami(kind2.id, kind2)).json?.guardian_1, verwalter.id, '2b Verwalter steht');

  // ── 5) Bewusst streng: jedes Lösen am Konto zählt ────────────────────────
  // Kind3 hat Verwalter 1 und lässt gleichzeitig eine Bitte an Verwalter 2
  // warten. Löst es Verwalter 1, verfällt auch die wartende Bitte an Verwalter 2
  // — `removed_by_child` sagt nicht, WER ging. Ein erneuter Scan kostet nichts,
  // die andere Lesart wäre die weichere (**R1**).
  const kind3 = await makeIdentity();
  sockets.push(await online(TEST_PORT, kind3));
  const anV1 = await bitte(kind3, verwalter.id);
  const anV2 = await bitte(kind3, verwalter2.id);
  assertEq((await post('/child-link', await bestaetigt(anV1, verwalter))).status, 200, '5a Verwalter 1 verknüpft');
  assertEq((await post('/child-unlink', await signChildUnlink(verwalter, kind3.id))).status, 200, '5b Verwalter 1 löst');
  const zweite = await post('/child-link', await bestaetigt(anV2, verwalter2));
  assertEq(zweite.status, 403, '5c die wartende Bitte an Verwalter 2 verfällt mit');
  assertEq(zweite.json?.error, 'link_request_spent', '5d Fehlercode link_request_spent');
  const frischAnV2 = await bitte(kind3, verwalter2.id);
  assertEq((await post('/child-link', await bestaetigt(frischAnV2, verwalter2))).status, 200,
    '5e mit frischer Bitte geht Verwalter 2 sofort');

  // ── 6) Kontoweit: gescannt auf Gerät 1, gelöst von Gerät 2 ───────────────
  // Beide Geräte hängen über denselben Konto-Anker zusammen (/identity/link).
  // Die Löse-Zeile trägt dann die Kennung von Gerät 2, die Bitte die von
  // Gerät 1 — nur die eigene Zeile zu fragen ließe den Replay durch.
  const kind4a = await makeIdentity();
  const kind4b = await makeIdentity();
  const EUDI_KIND4 = 'e4'.repeat(32);
  sockets.push(await online(TEST_PORT, kind4a));
  sockets.push(await online(TEST_PORT, kind4b));
  assertEq((await post('/identity/link', await signIdentityLink(kind4a, EUDI_KIND4, { device_name: 'Kind Gerät 1' }))).status,
    200, '6a Gerät 1 am Konto-Anker');
  assertEq((await post('/identity/link', await signIdentityLink(kind4b, EUDI_KIND4, { device_name: 'Kind Gerät 2' }))).status,
    200, '6b Gerät 2 am Konto-Anker');
  const bitteVonG1 = await bitte(kind4a, verwalter.id);
  assertEq((await post('/child-link', await bestaetigt(bitteVonG1, verwalter))).status, 200,
    '6c Gerät 1 verknüpft das Konto');
  assertEq((await post('/child-unlink', await signChildUnlink(verwalter, kind4b.id))).status, 200,
    '6d gelöst über Gerät 2 (andere Kennung als in der Bitte)');
  const replay3 = await post('/child-link', await bestaetigt(bitteVonG1, verwalter));
  assertEq(replay3.status, 403, '6e die Bitte von Gerät 1 ist trotzdem verbraucht');
  assertEq(replay3.json?.error, 'link_request_spent', '6f Fehlercode link_request_spent');
  assertEq((await whoami(kind4a.id, kind4a)).json?.guardian_1, null, '6g kein Verwalter am Konto');

  // ── 7) Die Schreibweise des Zeitstempels entscheidet nichts ──────────────
  // Gemessen in 1353l: kleines `t` statt großem — derselbe Augenblick, andere
  // Sortierung. Solange der Riegel Text verglich, war so eine Bitte nie „älter"
  // als ein Löse-Eintrag, und der Replay ging durch.
  const kind5 = await makeIdentity();
  sockets.push(await online(TEST_PORT, kind5));
  const kleinT = await bitte(kind5, verwalter.id, {
    alterMs: 2 * 60 * 60 * 1000,
    schreibweise: (iso) => iso.replace('T', 't'),
  });
  assertEq(kleinT.timestamp.includes('t'), true, '7a Vorprobe: die Bitte trägt wirklich das kleine `t`');
  assertEq(new Date(kleinT.timestamp).getTime(), Date.parse(kleinT.timestamp.replace('t', 'T')),
    '7b Vorprobe: sie meint denselben Augenblick wie mit großem `T`');
  assertEq((await post('/child-link', await bestaetigt(kleinT, verwalter))).status, 200,
    '7c so eine Bitte verknüpft ganz normal');
  assertEq((await post('/child-unlink', await signChildUnlink(verwalter, kind5.id))).status, 200, '7d gelöst');
  const replay4 = await post('/child-link', await bestaetigt(kleinT, verwalter));
  assertEq(replay4.status, 403, '7e und ist danach verbraucht — die Schreibweise hilft nicht');
  assertEq(replay4.json?.error, 'link_request_spent', '7f Fehlercode link_request_spent');
  assertEq((await whoami(kind5.id, kind5)).json?.guardian_1, null, '7g kein Verwalter eingetragen');

  // ── 8) Der Anker hängt an keinem Speicher, den jemand leeren kann ────────
  //
  // Das war der Anlass für 1375c: Der Riegel lag im Verwalter-Verlauf, und den
  // konnte das Kind mit seinem eigenen Löschrecht wegräumen — danach trug der
  // alte Antrag des Ex-Verwalters wieder (gemessen, 200 statt 403).
  //
  // 1375n: Der Endpunkt, mit dem das ging, ist weg — er löschte nur den
  // Verwalter-Verlauf, und den hält der Server seit 1375j nicht mehr. Damit
  // fehlt diesem Fall sein alter Hebel. Ersetzt wird er NICHT durch nichts: Was
  // hier bewacht wird, ist nicht ein Endpunkt, sondern die Eigenschaft, dass es
  // KEINEN Nutzer-Weg gibt, der den Anker leert. Genau das steht jetzt hier —
  // einmal am laufenden Server, einmal am Quelltext.
  sockets.push(await online(TEST_PORT, kind6));
  assertEq((await whoami(kind6.id, kind6)).json?.fsk_stufe, 12, '8a Vorprobe: Kind6 steht auf 12');
  const bitte6 = await bitte(kind6, verwalter.id);
  assertEq((await post('/child-link', await bestaetigt(bitte6, verwalter))).status, 200, '8b Verknüpfung entsteht');
  assertEq((await post('/child-settings/remove-guardian', await signRemoveGuardian(kind6, verwalter.id))).status,
    200, '8c Kind löst selbst');
  assertEq(Number.isInteger(ankerWerte(kind6.id)[0]), true, '8d der Anker steht');

  // Der Weg, über den der Riegel früher fiel, existiert nicht mehr.
  assertEq((await loeschrechtAusueben(kind6, kind6.id)).status, 404,
    '8e DELETE /child-settings/data gibt es nicht mehr (1375n)');
  assertEq(Number.isInteger(ankerWerte(kind6.id)[0]), true, '8f und der Anker steht unverändert');

  // Und der eigentliche Ersatz-Hebel: Im ganzen Server darf es GENAU EINE
  // Stelle geben, die den Anker leert — die 24-Stunden-Frist im
  // `runMaintenanceTick`. Ein Endpunkt allein zu prüfen sagte nichts über den
  // nächsten, den jemand baut; diese Zeile schon. Sie ist zugleich die
  // Selbst-Prüfung: findet sie gar nichts, ist das Lesen kaputt und der Fall
  // wird rot, statt still grün zu bleiben.
  const serverQuelle = readFileSync(resolve(__dirname, 'server.js'), 'utf8');
  const leerStellen = [...serverQuelle.matchAll(/link_request_cutoff\s*=\s*NULL/g)];
  assertEq(leerStellen.length, 1, '8g genau eine Stelle im Server leert den Anker');
  // Liegt sie WIRKLICH im Wartungslauf? Gemessen an den Grenzen der Funktion,
  // nicht an einem Fenster davor — `runMaintenanceTick` ist lang, und ein
  // Fenster fester Größe misst je nach Zeilenzahl mal so und mal so.
  const tickStart = serverQuelle.indexOf('function runMaintenanceTick');
  assertEq(tickStart !== -1, true, '8h Vorprobe: runMaintenanceTick im Quelltext gefunden');
  const naechsteFunktion = serverQuelle.indexOf('\nfunction ', tickStart + 10);
  const tickEnde = naechsteFunktion === -1 ? serverQuelle.length : naechsteFunktion;
  assertEq(leerStellen[0].index > tickStart && leerStellen[0].index < tickEnde, true,
    '8i und sie steht im Wartungslauf, nicht in einem Endpunkt');

  const nachAllem = await post('/child-link', await bestaetigt(bitte6, verwalter));
  assertEq(nachAllem.status, 403, '8j die alte Bitte bleibt verbraucht');
  assertEq(nachAllem.json?.error, 'link_request_spent', '8k Fehlercode link_request_spent');
  assertEq((await whoami(kind6.id, kind6)).json?.guardian_1, null, '8l und es steht KEIN Verwalter da');

  // ── 9) 1375c: Der Anker ist ein Zustand, kein Verlauf ────────────────────
  // Zweimal lösen am selben Konto. Der Verlauf wächst (zwei Zeilen), der Anker
  // nicht: eine Zeile, ein Wert, überschrieben statt angehängt (**S2**, **R6**).
  const kind7 = await makeIdentity();
  sockets.push(await online(TEST_PORT, kind7));
  const erste7 = await bitte(kind7, verwalter.id);
  assertEq((await post('/child-link', await bestaetigt(erste7, verwalter))).status, 200, '9a erste Verknüpfung');
  assertEq((await post('/child-unlink', await signChildUnlink(verwalter, kind7.id))).status, 200, '9b erstes Lösen');
  const ankerNachErstem = ankerWerte(kind7.id);
  assertEq(ankerNachErstem.length, 1, '9c genau eine Konto-Zeile trägt den Anker');
  assertEq(Number.isInteger(ankerNachErstem[0]), true, '9d der Anker ist eine Zahl, kein Text (1353l kann sich nicht wiederholen)');

  const zweite7 = await bitte(kind7, verwalter.id);
  assertEq((await post('/child-link', await bestaetigt(zweite7, verwalter))).status, 200, '9e zweite Verknüpfung');
  assertEq((await post('/child-unlink', await signChildUnlink(verwalter, kind7.id))).status, 200, '9f zweites Lösen');

  const ankerNachZweitem = ankerWerte(kind7.id);
  assertEq(ankerNachZweitem.length, 1, '9h der Anker hat weiterhin genau EINEN Wert');
  // Nicht „größer": zwei Aufrufe können in dieselbe Millisekunde fallen, und ein
  // gleicher Wert ist richtig. Was nie passieren darf, ist ein Rückschritt — ein
  // Riegel, der sich wieder öffnet, ist keiner.
  assertEq(ankerNachZweitem[0] >= ankerNachErstem[0], true, '9i und er ist nicht gesunken');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
