/**
 * The scenario accounts of the test world (2955iz, CEO 2955iw/2955iz).
 *
 * Three accounts no device runs as an app: a guardian, its linked child and a
 * house founder with one standing public house. The scenarios that need a
 * guardian pair or a house (cards 4.57, 4.26, 6.22) talk to the server as them
 * directly — signed HTTP and a proven line of their own — so the five shared
 * roles (kind, kind2, elternteil, freund, grosseltern) and their contacts stay
 * as they are. What this runs is the SERVER half of those sections only; the
 * app half (4.9 the child's contact list, 4.47 the receiving app's gate)
 * needs an app running as the child and has no scenario.
 *
 * Each account holds a hidden role on the server (`TEST_SCENARIO_ROLES` in
 * signaling-server/testgeraete.js): the sweep keeps it and its house, the
 * role picker and the partner list never show it. The keys live in the test
 * storage of the one device that runs these scenarios (role `elternteil`).
 *
 * Environment-neutral on purpose — `fetch`, `WebSocket` and WebCrypto from
 * the platform, the server and the storage handed in — so
 * tests/testmode-virtual-accounts.smoke.mjs runs exactly this against a
 * local server.
 */

import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { pushSignedStringV2, PUSH_SIG_V2 } from '@/app/lib/signal/push-wakeup';
import { createSpaceId } from '@/app/lib/space-id';

/** The device that keeps the scenario accounts and runs their scenarios. */
export const VIRTUAL_HOST_ROLE = 'elternteil';

/** The hidden roles, name for name as `TEST_SCENARIO_ROLES` on the server. */
export const VIRTUAL_ROLES = {
  guardian: 'szenario-verwalter',
  child: 'szenario-kind',
  founder: 'szenario-haus',
} as const;

/** The standing house's name in the directory. */
export const VIRTUAL_HOUSE_NAME = 'Testwelt Prüfhaus';

export interface VirtualServer {
  /** An absolute address for a server path (`apiUrl`). */
  url(path: string): string;
  /** The signaling line's address (`signalingWsUrl`). */
  wsUrl(): string;
}

export interface VirtualStore {
  read(): string | null;
  write(value: string): void;
}

export interface VirtualAccount {
  id: string;
  jwk: JsonWebKey;
  priv: CryptoKey;
}

interface StoredAccount { pub: JsonWebKey; priv: JsonWebKey }
interface StoredWorld { v: 1; guardian: StoredAccount; child: StoredAccount; founder: StoredAccount; spaceId: string }

export interface VirtualWorld {
  guardian: VirtualAccount;
  child: VirtualAccount;
  founder: VirtualAccount;
  spaceId: string;
}

const ALGO = { name: 'ECDSA', namedCurve: 'P-256' } as const;

function base64(bytes: ArrayBuffer): string {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin);
}

async function fromStored(s: StoredAccount): Promise<VirtualAccount> {
  const priv = await crypto.subtle.importKey('jwk', s.priv, ALGO, false, ['sign']);
  return { id: await deriveDeviceIdFromJwk(s.pub), jwk: s.pub, priv };
}

async function freshStored(): Promise<StoredAccount> {
  const kp = await crypto.subtle.generateKey(ALGO, true, ['sign', 'verify']);
  const full = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return { pub: { kty: full.kty, crv: full.crv, x: full.x, y: full.y }, priv: await crypto.subtle.exportKey('jwk', kp.privateKey) };
}

export async function signAs(acc: VirtualAccount, text: string): Promise<string> {
  return base64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, acc.priv, new TextEncoder().encode(text)));
}

/** The stored world, or a new one written to the store first (keys before any server call). */
export async function loadVirtualWorld(store: VirtualStore): Promise<VirtualWorld> {
  let stored: StoredWorld | null = null;
  try {
    const raw = store.read();
    const parsed = raw ? (JSON.parse(raw) as StoredWorld) : null;
    if (parsed?.v === 1 && parsed.guardian && parsed.child && parsed.founder && parsed.spaceId) stored = parsed;
  } catch { /* unreadable: a new world */ }
  if (!stored) {
    const founder = await freshStored();
    stored = {
      v: 1, guardian: await freshStored(), child: await freshStored(), founder,
      spaceId: await createSpaceId(await deriveDeviceIdFromJwk(founder.pub)),
    };
    store.write(JSON.stringify(stored));
  }
  return {
    guardian: await fromStored(stored.guardian),
    child: await fromStored(stored.child),
    founder: await fromStored(stored.founder),
    spaceId: stored.spaceId,
  };
}

export interface VirtualLine { ws: WebSocket; token: string | null }

function nextFrame(ws: WebSocket, type: string, ms: number): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { ws.removeEventListener('message', on); reject(new Error(`kein ${type} vom Server (${Math.round(ms / 1000)} s)`)); }, ms);
    function on(ev: MessageEvent) {
      let msg: Record<string, unknown>;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg?.type !== type) return;
      clearTimeout(t);
      ws.removeEventListener('message', on);
      resolve(msg);
    }
    ws.addEventListener('message', on);
  });
}

/**
 * A proven line for `acc` (the line-bound session proof `auth_v 3`, the same
 * two signatures as `getLineProof`). The caller closes it.
 */
export async function goOnline(server: VirtualServer, acc: VirtualAccount): Promise<VirtualLine> {
  const ws = new WebSocket(server.wsUrl());
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('die Leitung zum Server ging nicht auf (10 s)')), 10_000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('die Leitung zum Server ging nicht auf')); }, { once: true });
  });
  try {
    const challenge = nextFrame(ws, 'auth_challenge', 10_000);
    ws.send(JSON.stringify({ type: 'auth_challenge_request' }));
    const nonce = String((await challenge).nonce ?? '');
    const session = await crypto.subtle.generateKey(ALGO, true, ['sign', 'verify']);
    const full = await crypto.subtle.exportKey('jwk', session.publicKey);
    const sessionJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
    const timestamp = Date.now().toString();
    const signature = await signAs(acc, `aregoland/ws-session/v1|${acc.id}|${sessionJwk.x}|${sessionJwk.y}|${timestamp}`);
    const binding = base64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, session.privateKey,
      new TextEncoder().encode(`aregoland/ws-bind/v1|${acc.id}|${nonce}|auth|`)));
    const ok = nextFrame(ws, 'auth_ok', 10_000);
    ws.send(JSON.stringify({
      type: 'auth', deviceId: acc.id, publicKeyJwk: acc.jwk, signature, timestamp,
      auth_v: 3, session_jwk: sessionJwk, binding, hideOnlineStatus: true, watchIds: [],
    }));
    const msg = await ok;
    if (msg.proven !== true) throw new Error('der Server nahm den Nachweis nicht an');
    return { ws, token: typeof msg.session_token === 'string' ? msg.session_token : null };
  } catch (err) {
    ws.close();
    throw err;
  }
}

export async function postJson(server: VirtualServer, path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const r = await fetch(server.url(path), {
    method: 'POST', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: (await r.json().catch(() => null)) as Record<string, unknown> | null };
}

/** `/whoami` with the owner's proof (as `buildWhoamiUrl`); it also gives the account its AL-ID. */
export async function whoamiOf(server: VirtualServer, acc: VirtualAccount): Promise<Record<string, unknown>> {
  const ts = Date.now().toString();
  const r = await postJson(server, `/whoami/${encodeURIComponent(acc.id)}`, { sig: await signAs(acc, `${acc.id}whoami${ts}`), ts, pubkey: acc.jwk });
  if (r.status !== 200 || !r.json) throw new Error(`/whoami antwortete ${r.status}`);
  return r.json;
}

async function ensureLevel(server: VirtualServer, acc: VirtualAccount, level: number): Promise<void> {
  if ((await whoamiOf(server, acc)).fsk_stufe === level) return;
  const timestamp = new Date().toISOString();
  const r = await postJson(server, '/fsk/self-set', {
    device_id: acc.id, fsk_level: level, timestamp, public_key_jwk: acc.jwk,
    signature: await signAs(acc, `${acc.id}fsk_self_set${level}${timestamp}`),
  });
  if (r.status !== 200) throw new Error(`Stufe ${level} nicht gesetzt (${r.status} ${String(r.json?.error ?? '')})`);
}

async function holdRole(server: VirtualServer, line: VirtualLine, role: string): Promise<void> {
  if (!line.token) throw new Error(`keine Sitzung für die Rolle ${role}`);
  const r = await postJson(server, '/testgeraete/rolle', { role, deviceLabel: `Szenario-Konto (${VIRTUAL_HOST_ROLE})` }, { 'x-session-token': line.token });
  if (r.status === 200) return;
  if (r.json?.error === 'role_taken') {
    throw new Error(`die Rolle ${role} hält ein anderes Konto (alte Schlüssel?) — im KZ freigeben: dev-testrolle freigeben ${role}`);
  }
  throw new Error(`Rolle ${role}: ${r.status} ${String(r.json?.error ?? '')}`);
}

function linkTicket(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The child-link request with the guardian's confirmation (as `signChildLink`, card 4.5). */
async function linkChild(server: VirtualServer, child: VirtualAccount, guardian: VirtualAccount): Promise<void> {
  const timestamp = new Date().toISOString();
  const ticket = linkTicket();
  const guardianTs = new Date().toISOString();
  const r = await postJson(server, '/child-link', {
    child_id: child.id, parent_id: guardian.id, child_public_key_jwk: child.jwk, timestamp, link_ticket: ticket,
    signature: await signAs(child, `${child.id}child_link${guardian.id}${timestamp}.${ticket}`),
    guardian_signature: await signAs(guardian, `${guardian.id}child_link_confirm${child.id}${timestamp}${guardianTs}`),
    guardian_timestamp: guardianTs,
    guardian_public_key_jwk: guardian.jwk,
  });
  if (r.status !== 200) throw new Error(`Kind nicht verknüpft (${r.status} ${String(r.json?.error ?? '')})`);
}

export interface OnlineWorld extends VirtualWorld {
  /** The founder's session — the directory answers only a proven session (2945ag). */
  founderToken: string | null;
  close(): void;
}

/**
 * All three online and in their state: each holds its role, guardian and
 * founder stand on 18 (a fresh account is 0, the development phase lets it
 * choose, 2.4.13), and the child is linked to the guardian. Each step only
 * when it is not already so — after the first round this only goes online.
 */
export async function bringOnline(server: VirtualServer, world: VirtualWorld): Promise<OnlineWorld> {
  const lines: VirtualLine[] = [];
  const close = () => { for (const l of lines) { try { l.ws.close(); } catch { /* closed */ } } };
  let founderToken: string | null = null;
  try {
    for (const [key, role] of Object.entries(VIRTUAL_ROLES) as Array<[keyof typeof VIRTUAL_ROLES, string]>) {
      const line = await goOnline(server, world[key]);
      lines.push(line);
      if (key === 'founder') founderToken = line.token;
      await whoamiOf(server, world[key]);
      await holdRole(server, line, role);
    }
    await ensureLevel(server, world.guardian, 18);
    await ensureLevel(server, world.founder, 18);
    const linked = (await whoamiOf(server, world.guardian)).linked_children;
    if (!Array.isArray(linked) || !linked.some((c) => (c as { child_id?: unknown })?.child_id === world.child.id)) {
      await linkChild(server, world.child, world.guardian);
    }
    return { ...world, founderToken, close };
  } catch (err) {
    close();
    throw err;
  }
}

/** POST /call/guardian-targets as `asker` for `target` (card 4.57). */
export async function askGuardianTargets(server: VirtualServer, asker: VirtualAccount, target: string) {
  const timestamp = new Date().toISOString();
  return postJson(server, '/call/guardian-targets', {
    device_id: asker.id, target_device_id: target, timestamp, sig_v: PUSH_SIG_V2, public_key_jwk: asker.jwk,
    signature: await signAs(asker, pushSignedStringV2('call-guardian-targets', [asker.id, target, timestamp])),
  });
}

/** POST /child-settings/approve-contact as `parent` (card 4.26, as `approveContactForChild`). */
export async function approveContact(server: VirtualServer, parent: VirtualAccount, childId: string, contactId: string) {
  const timestamp = new Date().toISOString();
  return postJson(server, '/child-settings/approve-contact', {
    parent_id: parent.id, child_id: childId, contact_device_id: contactId, display_name_encrypted: '',
    parent_public_key_jwk: parent.jwk, timestamp,
    signature: await signAs(parent, `${childId}approve_contact${contactId}${timestamp}`),
  });
}

/** The public heartbeat: POST /spaces signed as `gruender` (card 6.22, as `registerPublicSpace`). */
export async function houseHeartbeat(server: VirtualServer, signer: VirtualAccount, spaceId: string, gruenderId = signer.id) {
  const timestamp = Date.now();
  return postJson(server, '/spaces', {
    space_id: spaceId, name: VIRTUAL_HOUSE_NAME,
    beschreibung: 'Ein Haus der Testwelt für die Prüfläufe der Testgeräte.',
    sprache: 'de', tags: [], mitgliederzahl: 1, gruender_id: gruenderId, fsk: 18,
    timestamp, gruender_public_key_jwk: signer.jwk,
    signature: await signAs(signer, `register-space|${spaceId}|${gruenderId}|${timestamp}`),
  });
}

/** The FSK sign of life: POST /fsk/heartbeat (card 6.22, as `sendFskHeartbeat`). */
export async function fskHeartbeat(server: VirtualServer, founder: VirtualAccount, spaceId: string) {
  const timestamp = Date.now();
  return postJson(server, '/fsk/heartbeat', {
    space_id: spaceId, gruender_id: founder.id, timestamp, gruender_public_key_jwk: founder.jwk,
    signature: await signAs(founder, `fsk-heartbeat|${spaceId}|${founder.id}|${timestamp}`),
  });
}

/** Is `spaceId` in the public directory, active since `since` (ms)? */
export async function listedSince(server: VirtualServer, spaceId: string, since: number, token: string | null): Promise<boolean> {
  const r = await fetch(server.url(`/spaces?q=${encodeURIComponent(VIRTUAL_HOUSE_NAME)}`), {
    cache: 'no-store', headers: token ? { 'x-session-token': token } : {},
  });
  if (!r.ok) throw new Error(`Verzeichnis antwortete ${r.status}`);
  const body = (await r.json()) as unknown;
  const list = Array.isArray(body) ? body : ((body as { spaces?: unknown })?.spaces ?? []);
  const hit = (list as Array<{ space_id?: unknown; letzte_aktivitaet?: unknown }>).find((s) => s.space_id === spaceId);
  if (!hit) return false;
  const at = Date.parse(String(hit.letzte_aktivitaet ?? ''));
  return Number.isFinite(at) && at >= since - 1_000;
}

// ── The checks, as the scenarios run them (and the smoke against a local server) ──

function said(r: { status: number; json: Record<string, unknown> | null }): string {
  return `${r.status}${r.json?.error ? ` ${String(r.json.error)}` : ''}`;
}

/** 4.57: the guardian gets the child's live device; the server resolved it, not the app. */
export async function checkGuardianTargets(server: VirtualServer, w: OnlineWorld): Promise<void> {
  const r = await askGuardianTargets(server, w.guardian, w.child.id);
  if (r.status !== 200) throw new Error(`der Verwalter bekam keine Geräte des Kindes (${said(r)})`);
  const targets = Array.isArray(r.json?.targets) ? (r.json.targets as unknown[]) : [];
  if (!targets.includes(w.child.id)) throw new Error('das Gerät des Kindes fehlt in der Antwort');
}

/** 4.57: someone outside the pair gets nothing about the child. */
export async function checkStrangerTargets(server: VirtualServer, w: OnlineWorld): Promise<void> {
  const r = await askGuardianTargets(server, w.founder, w.child.id);
  if (r.status !== 403) throw new Error(`ein Fremder bekam eine Antwort zu den Geräten des Kindes (${said(r)})`);
}

/** 4.26: the guardian inserts a contact at the child (the founder, a standing account). */
export async function checkApprove(server: VirtualServer, w: OnlineWorld): Promise<void> {
  const r = await approveContact(server, w.guardian, w.child.id, w.founder.id);
  if (r.status !== 200) throw new Error(`der Verwalter konnte keinen Kontakt beim Kind einfügen (${said(r)})`);
}

/** 4.26: nobody else inserts at the child. */
export async function checkStrangerApprove(server: VirtualServer, w: OnlineWorld): Promise<void> {
  const r = await approveContact(server, w.founder, w.child.id, w.guardian.id);
  if (r.status !== 403) throw new Error(`ein Fremder konnte beim Kind einen Kontakt einfügen (${said(r)})`);
}

/** 6.22: the founder's public heartbeat is taken and the house stands active in the directory. */
export async function checkHouseHeartbeat(server: VirtualServer, w: OnlineWorld): Promise<void> {
  const since = Date.now();
  const r = await houseHeartbeat(server, w.founder, w.spaceId);
  if (r.status !== 200) throw new Error(`das Lebenszeichen des Gründers wurde abgelehnt (${said(r)})`);
  if (!(await listedSince(server, w.spaceId, since, w.founderToken))) throw new Error('das Haus steht nicht frisch im Verzeichnis');
}

/** 6.22: someone else's signature does not keep the founder's house alive. */
export async function checkStrangerHeartbeat(server: VirtualServer, w: OnlineWorld): Promise<void> {
  const r = await houseHeartbeat(server, w.guardian, w.spaceId);
  if (r.status !== 403) throw new Error(`ein Fremder hielt das Haus am Leben (${said(r)})`);
}

/** 6.22: a sign of life makes no FSK approval — the house has none, so it is refused. */
export async function checkFskHeartbeat(server: VirtualServer, w: OnlineWorld): Promise<void> {
  const r = await fskHeartbeat(server, w.founder, w.spaceId);
  if (r.status !== 404 || r.json?.error !== 'not_approved') throw new Error(`das FSK-Lebenszeichen eines Hauses ohne Freigabe kam durch (${said(r)})`);
}
