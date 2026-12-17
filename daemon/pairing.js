// Pairing a house node with proof both ways (3510al, card 6.73) — the Nest's
// way (`nest/account-pairing.js`), for a house instead of an account.
//
// Before 3510al the node printed a long token, the founder pasted it into the
// app, and the server bound the node to whatever house the app named. Nobody
// proved anything to the node: whoever read the token off its console could
// bind it to a house of their own, and the node never knew which house it
// served. Now there is a short code in EACH direction:
//
//  1. The node announces its key and a token to the server
//     (`/space-node/announce`, signed — unchanged) and puts its public key
//     plus a sealed info block on a one-time rendezvous (`/code`, 5 min): the
//     token, its kind, name and host travel sealed with Code S, the server
//     sees only the key. The terminal shows CODE S — 12 characters, the second
//     half derived from the node's key (`nestKeyHalf`), so the app notices a
//     code someone registered again with a key of their own.
//  2. The founder (or an admin) types Code S in the app: house settings →
//     „Knoten" → „Hinzufügen". The app shows what wants to connect, the
//     founder names it and picks the rooms, and the app PROPOSES the house
//     (`/space-node/claim` — no node yet). It shows CODE A and sends it, with
//     the house, sealed to the node's key (inbox relay, `node_pair_anchor`).
//  3. The owner types Code A at the node. Only an anchor whose Code A matches
//     counts (many may arrive — a stranger with Code S can send his own). The
//     node then confirms the proposal for exactly that house, signed with its
//     key (`/space-node/confirm`); only now does the node exist.
//
// Who has only Code S cannot take the node: he lacks the terminal for Code A.
// Who has only the terminal cannot pick the house: the house comes from the
// app of the founder who proposed it, and the server checks that one may.

import { hostname, type as osType, release as osRelease } from 'os';
import { generatePairingToken, importPrivateKey, signWithKey } from './identity.js';
import {
  deriveDeviceIdFromJwk,
  generateNestShortCode,
  sealInfoWithCode,
  nestKeyHalf,
  openSealedJson,
} from './nest/account-crypto.js';
import { collectAnchors, confirmCodeA, normCode, terminalSafeName } from './nest/account-pairing.js';

const TOKEN_TTL_MS = 10 * 60 * 1000;

/** Version of the server-visible rendezvous payload — not the Nest's `nest1`, so a Nest code is no node code. */
export const NODE_RENDEZVOUS_VERSION = 'node1';
/** Inbox relay type of the sealed anchor the app sends (`src/app/lib/node-pairing.ts`). */
export const NODE_PAIR_ANCHOR_TYPE = 'node_pair_anchor';
const NODE_ANCHOR_VERSION = 1;

/** The anchor's content, checked: Code A and the house it came with. */
export function readNodePairAnchor(obj) {
  if (!obj || obj.v !== NODE_ANCHOR_VERSION || typeof obj.code_a !== 'string' || !obj.code_a
    || typeof obj.space_id !== 'string' || !obj.space_id || obj.space_id.length > 200) {
    throw new Error('node_pair_bad_anchor');
  }
  return {
    codeA: obj.code_a,
    spaceId: obj.space_id,
    scannerName: typeof obj.name === 'string' ? obj.name : null,
  };
}

/** What the app shows before the founder accepts — and the token, which only travels sealed. */
function nodeInfo({ token, kind, proposedLabel, houseLine = null }) {
  return {
    // 5527d: the house line's address and its outside check (pairing-reach.js),
    // so the app can warn before the founder connects (Aras Q756).
    ...(houseLine?.url ? { house_line: houseLine.url, reach: houseLine.reach ?? null } : {}),
    kind: 'house-node',
    node_kind: kind === 'traffic' ? 'traffic' : 'main',
    name: proposedLabel || null,
    host: hostname(),
    os: `${osType()} ${osRelease()}`.trim(),
    ts: new Date().toISOString(),
    token,
  };
}

async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { ok: res.ok, status: res.status, json, text };
}

async function registerRendezvous({ serverUrl, deviceId, publicKeyJwk, info, log }) {
  const { kty, crv, x, y } = publicKeyJwk;
  const payload = Buffer.from(JSON.stringify({ v: NODE_RENDEZVOUS_VERSION, deviceId, publicKeyJwk: { kty, crv, x, y } }), 'utf8').toString('base64');
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateNestShortCode();
    const sealed = await sealInfoWithCode(code, JSON.stringify(info));
    const res = await postJson(`${serverUrl}/code`, { code, payload, sealed });
    if (res.status === 409) continue; // collision → another code
    if (!res.ok) throw new Error(`Code-Hinterlegung fehlgeschlagen (HTTP ${res.status}): ${res.json?.error ?? res.text}`);
    log('[pairing] Code S hinterlegt (gültig 5 Min).');
    return typeof res.json?.code === 'string' ? res.json.code : code;
  }
  throw new Error('Kurzcode konnte nicht vergeben werden (mehrfach kollidiert)');
}

function printCodeS(code, keyHalf, codeAFile, log) {
  log('');
  log('═══════════════════════════════════════════════════════════════════════');
  log('  Knoten mit dem Haus verbinden — Schritt 1 von 2');
  log('');
  log('  Gib diesen Code in der App ein:');
  log('    Haus → Einstellungen → Knoten → Hinzufügen → Code eingeben');
  log('');
  log(`      ${code.split('').join(' ')} – ${keyHalf.split('').join(' ')}`);
  log('');
  log('  Danach zeigt die App einen zweiten Code (Code A).');
  if (codeAFile) {
    log('  Den schreibst du hier in diese Datei:');
    log(`    echo <Code A> > ${codeAFile}`);
    log('  (läuft der Knoten in Docker:  docker compose exec daemon sh -c \'echo <Code A> > ' + codeAFile + '\')');
  } else {
    log('  Den tippst du gleich HIER ein.');
  }
  log('  (Der Code gilt 5 Minuten. Abgelaufen? Den Knoten neu starten.)');
  log('═══════════════════════════════════════════════════════════════════════');
  log('');
}

/**
 * Runs the whole pairing and returns the node the server created, or throws.
 * `codeAFile`: where Code A is read from when there is no terminal (a
 * container) — see `confirmCodeA` in nest/account-pairing.js.
 */
export async function runPairing({
  serverUrl, wsUrl, publicKeyJwk, privateKeyJwk, proposedLabel, kind = 'main', pollMs, codeAFile = null, houseLine = null, log,
}) {
  const token = generatePairingToken();
  // Auth (Aufgabe 1220b): Signatur über `announce|<token>|<timestamp>` mit dem
  // Daemon-Identity-Key — der Server prüft, dass der Pubkey im Body wirklich
  // zum Antragsteller gehört. Skew ±60 s.
  const privateKey = await importPrivateKey(privateKeyJwk);
  const timestamp = Date.now();
  const announce = await postJson(`${serverUrl}/space-node/announce`, {
    token,
    public_key: publicKeyJwk,
    label: proposedLabel,
    signature: await signWithKey(privateKey, `announce|${token}|${timestamp}`),
    timestamp,
  });
  if (!announce.ok) throw new Error(`announce fehlgeschlagen (HTTP ${announce.status}): ${announce.text}`);

  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  const code = await registerRendezvous({
    serverUrl, deviceId, publicKeyJwk, info: nodeInfo({ token, kind, proposedLabel, houseLine }), log,
  });
  printCodeS(code, await nestKeyHalf(publicKeyJwk, code), codeAFile, log);

  const collector = collectAnchors({
    wsUrl, deviceId, publicKeyJwk, privateKeyJwk, reconnectMs: pollMs, log,
    anchorType: NODE_PAIR_ANCHOR_TYPE,
    openAnchor: async (sealed) => readNodePairAnchor(await openSealedJson(privateKeyJwk, deviceId, sealed)),
    tag: '[pairing]',
  });
  let timer;
  const first = await Promise.race([
    collector.first,
    new Promise((resolve) => { timer = setTimeout(() => resolve(null), TOKEN_TTL_MS); }),
  ]);
  clearTimeout(timer);
  if (!first) {
    collector.close();
    throw new Error('Niemand hat den Code in der App eingegeben — den Knoten neu starten');
  }

  let chosen = null;
  const confirmed = await confirmCodeA({
    expected: (typed) => {
      chosen = collector.anchors.find((a) => normCode(a.codeA) === typed) ?? null;
      return !!chosen;
    },
    scannerName: first.scannerName,
    log,
    codeAFile,
    title: 'Knoten mit dem Haus verbinden',
  });
  collector.close();
  if (!confirmed || !chosen) throw new Error('Kein gültiger Code A — den Knoten neu starten');

  const ts = Date.now();
  const res = await postJson(`${serverUrl}/space-node/confirm`, {
    token,
    space_id: chosen.spaceId,
    signature: await signWithKey(privateKey, `confirm|${token}|${chosen.spaceId}|${ts}`),
    timestamp: ts,
    // 3400fh: the node is born with its kind, not 'main' until its first node_auth.
    kind: kind === 'traffic' ? 'traffic' : 'main',
  });
  if (!res.ok || !res.json?.node) {
    throw new Error(`Bestätigen fehlgeschlagen (HTTP ${res.status}): ${res.json?.error ?? res.text}`);
  }
  const node = res.json.node;
  if (node.space_id !== chosen.spaceId) throw new Error('Der Server nennt ein anderes Haus als die App — abgebrochen');
  log(`[pairing] Knoten verbunden: ${node.id}${chosen.scannerName ? ` (angenommen von ${terminalSafeName(chosen.scannerName)})` : ''}`);
  return node;
}
