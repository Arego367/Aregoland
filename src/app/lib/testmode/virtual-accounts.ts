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

import type { TestRoleName } from '@/app/lib/testmode/roles-api';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { pushSignedStringV2, PUSH_SIG_V2 } from '@/app/lib/signal/push-wakeup';
import { createSpaceId } from '@/app/lib/space-id';
import { createFrameKey } from '@/app/lib/server-frame-proof';
import { socketCensus } from '@/app/lib/socket-census';

/** The device that keeps the scenario accounts and runs their scenarios. */
export const VIRTUAL_HOST_ROLE: TestRoleName = 'elternteil';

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

/** 6660: an account made for one run, kept nowhere. */
export async function freshAccount(): Promise<VirtualAccount> {
  return fromStored(await freshStored());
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

/** 3786: one plain GET of the server's health, for the report of a line that did not open. */
export async function httpProbe(server: VirtualServer, ms = 5_000): Promise<string> {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false ? ', Gerät meldet offline' : '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string>((resolve) => { timer = setTimeout(() => resolve(`keine Antwort (${Math.round(ms / 1000)} s)`), ms); });
  const asked = fetch(server.url('/api/health'), { cache: 'no-store' })
    .then((r) => `HTTP ${r.status}`, (e: unknown) => `Fehler ${e instanceof Error ? e.message : String(e)}`);
  try {
    return `Server per HTTP: ${await Promise.race([asked, late])}${offline}`;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 4635: the pause before a bare line is tried a second time. The elternteil
 * iPhone's house heartbeat went red once on a line that did not open in 10 s
 * while plain HTTP answered 200 and the page's own two lines stood — the next
 * scenarios, a page start later, opened theirs at once. As a POST without any
 * answer (4485), one line that never opened says nothing about the section;
 * a line that stays shut twice still goes red, with both tries named.
 */
export const LINE_RETRY_PAUSE_MS = 1_500;

/** One try: the socket open within 10 s, or the reason it is not (the socket is closed then). */
async function tryLine(server: VirtualServer, signal?: AbortSignal): Promise<WebSocket> {
  const ws = new WebSocket(server.wsUrl());
  const onAbort = () => { try { ws.close(); } catch { /* never opened */ } };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('die Leitung zum Server ging nicht auf (10 s)')), 10_000);
      ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('die Leitung zum Server ging nicht auf')); }, { once: true });
    });
    return ws;
  } catch (err) {
    // 3786: a line still connecting is closed here, or it may open late and
    // stay on the server unproven.
    signal?.removeEventListener('abort', onAbort);
    try { ws.close(); } catch { /* never opened */ }
    throw err;
  }
}

/**
 * A line of its own to `server`, open or refused within 10 s, tried twice
 * (4635); a refusal carries what plain HTTP reached meanwhile (3786, 3807).
 * The caller closes it.
 */
export async function openLine(server: VirtualServer, signal?: AbortSignal, pauseMs = LINE_RETRY_PAUSE_MS): Promise<WebSocket> {
  let first: Error;
  try {
    return await tryLine(server, signal);
  } catch (err) {
    first = err as Error;
  }
  if (!signal?.aborted) {
    await new Promise((r) => setTimeout(r, pauseMs));
    if (!signal?.aborted) {
      try {
        return await tryLine(server, signal);
      } catch (err) {
        const why = (err as Error).message.replace(/^die Leitung zum Server ging nicht auf ?/, '');
        first = new Error(`${first.message}, auch nicht beim zweiten Versuch${why ? ` ${why}` : ''}`);
      }
    }
  }
  // The probe tells a device without any network from one whose line alone
  // does not come up. 4247: and how many lines this page holds, by who opened
  // them — the iPhone had hours of no new line that a page restart ended.
  throw new Error(`${first.message}; ${await httpProbe(server)}; ${socketCensus()}`);
}

/**
 * A proven line for `acc` (the line-bound session proof `auth_v 3`, the same
 * two signatures as `getLineProof`). The caller closes it.
 *
 * 7101: `ear` — `inbox` (default) is the app's inbox line: it logs in with a
 * frame key and confirms every contact frame; `frozen` is the same line of an
 * app that no longer runs behind it; `side` is a house room's line, which hears
 * nothing of the inbox.
 */
export async function goOnline(server: VirtualServer, acc: VirtualAccount, sealCert?: unknown, ear: 'inbox' | 'frozen' | 'side' = 'inbox'): Promise<VirtualLine> {
  const ws = await openLine(server);
  const frameKey = ear === 'side' ? '' : createFrameKey();
  if (ear === 'inbox') {
    ws.addEventListener('message', (ev) => {
      let hand: unknown;
      try { hand = (JSON.parse(String(ev.data)) as { hand?: unknown }).hand; } catch { return; }
      if (typeof hand === 'string') ws.send(JSON.stringify({ type: 'inbox_taken', hand }));
    });
  }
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
      new TextEncoder().encode(`aregoland/ws-bind/v1|${acc.id}|${nonce}|auth|${frameKey}`)));
    const ok = nextFrame(ws, 'auth_ok', 10_000);
    ws.send(JSON.stringify({
      type: 'auth', deviceId: acc.id, publicKeyJwk: acc.jwk, signature, timestamp,
      auth_v: 3, session_jwk: sessionJwk, binding, hideOnlineStatus: true, watchIds: [],
      ...(sealCert ? { sealCert } : {}),
      ...(frameKey ? { frame_key: frameKey, takes: true } : {}),
    }));
    const msg = await ok;
    if (msg.proven !== true) throw new Error('der Server nahm den Nachweis nicht an');
    return { ws, token: typeof msg.session_token === 'string' ? msg.session_token : null };
  } catch (err) {
    ws.close();
    throw err;
  }
}

/** How often a kept line is asked for a sign of life, and how long the answer may take. */
const KEPT_BEAT_MS = 3_000;
const KEPT_PONG_MS = 5_000;

/** The inbox line of a made-up account, kept alive as an app keeps its own ({@link keepOnline}). */
export interface KeptLine {
  /** The line open now. */
  readonly ws: WebSocket;
  /** How often it was dead and opened anew. */
  readonly lost: number;
  close(): void;
}

/**
 * 7157: `acc` online as an app is — its line is asked for a sign of life and
 * opened anew when none comes. A line now and then dies while it still reads
 * open (5346, 6674: no close event, nothing comes and nothing goes); the app
 * notices on its own lines and the sender's app sends again. A made-up account
 * without that check stayed deaf for the whole run: `connection.group-contact`
 * was red on kind2 (and most likely on elternteil) over a pairing the server had taken. Asked
 * more often than the app asks, a run does not wait half a minute for it.
 *
 * `onFrame` gets every frame but the pongs, from whichever line is open;
 * `rooms` are joined on each. What the server handed only to the dead line is
 * gone, as for an app: the sender has to send again.
 */
export async function keepOnline(
  server: VirtualServer, acc: VirtualAccount, onFrame: (frame: Record<string, unknown>) => void,
  { sealCert, rooms = [] }: { sealCert?: unknown; rooms?: readonly string[] } = {},
): Promise<KeptLine> {
  let ended = false;
  let lost = 0;
  let current: WebSocket;
  let heardAt = 0;
  let askedAt = 0;
  let opening = false;
  const open = async () => {
    const { ws } = await goOnline(server, acc, sealCert);
    if (ended) { ws.close(); return; }
    current = ws;
    heardAt = Date.now();
    askedAt = 0;
    ws.addEventListener('message', (ev) => {
      if (current !== ws) return;
      heardAt = Date.now();
      let frame: Record<string, unknown>;
      try { frame = JSON.parse(String(ev.data)) as Record<string, unknown>; } catch { return; }
      if (frame.type !== 'pong') onFrame(frame);
    });
    for (const roomId of rooms) ws.send(JSON.stringify({ type: 'join', roomId }));
  };
  await open();
  const beat = setInterval(() => {
    if (opening) return;
    const silent = askedAt > heardAt && Date.now() - askedAt >= KEPT_PONG_MS;
    if (current.readyState === WebSocket.OPEN && !silent) {
      if (askedAt > heardAt) return;
      askedAt = Date.now();
      current.send(JSON.stringify({ type: 'ping' }));
      return;
    }
    lost++;
    opening = true;
    current.close();
    // One that does not open is tried again at the next beat.
    void open().catch(() => { lost--; }).finally(() => { opening = false; });
  }, KEPT_BEAT_MS);
  return {
    get ws() { return current; },
    get lost() { return lost; },
    close() { ended = true; clearInterval(beat); current.close(); },
  };
}

/**
 * 4485: the pauses before a POST is sent again after a short network gap.
 * The iPhone's guardian approve went red once on a bare „Load failed" — no
 * HTTP answer at all, and the next round green on the same build. A request
 * that never got an answer says nothing about the section, as the reads of
 * the catalogue already hold it (3632, 3873, 3941).
 */
export const POST_RESEND_PAUSES_MS: readonly number[] = [1500, 4000];

/**
 * A POST as a scenario account. `body` is best a builder: each send signs
 * afresh — a new timestamp, a new ticket — so a server's replay anchor
 * (child-link, 1375c) does not refuse the resend of a request that arrived
 * after all. Only a send without any HTTP answer (a `TypeError` of `fetch`)
 * goes again; an answer of any status counts at once. Without an answer after
 * the last pause the red names the path and what plain HTTP reaches.
 */
export async function postJson(
  server: VirtualServer, path: string, body: unknown | (() => Promise<unknown>), headers: Record<string, string> = {},
  pausesMs: readonly number[] = POST_RESEND_PAUSES_MS,
): Promise<{ status: number; json: Record<string, unknown> | null }> {
  for (let attempt = 0; ; attempt++) {
    const made = typeof body === 'function' ? await (body as () => Promise<unknown>)() : body;
    let r: Response;
    try {
      r = await fetch(server.url(path), {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(made),
      });
    } catch (e: unknown) {
      if (!(e instanceof TypeError)) throw e;
      if (attempt >= pausesMs.length) {
        throw new Error(`${path.split('?')[0]}: keine Antwort (${attempt + 1}× Netzfehler: ${e.message}); ${await httpProbe(server, 3_000)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, pausesMs[attempt]));
      continue;
    }
    return { status: r.status, json: (await r.json().catch(() => null)) as Record<string, unknown> | null };
  }
}

/**
 * 4397: how long a braked `/whoami` is waited out. The server's brake counts
 * per caller address (120 a minute, `REGISTRATION_BRAKES.whoami`), and every
 * test device and browser role behind the same home connection shares that
 * one pot — a full pot says nothing about the scenario. One minute frees it.
 */
export const WHOAMI_BRAKE_WAIT_MS = 61_000;

/**
 * 6660be: waits the server's brake on `/contact-request` and `/sym-pairing` out
 * (60 a minute per caller address). All test devices stand behind one home
 * connection and run a new build's scenarios at the same moment, so the pot is
 * full for some minutes; a braked try takes nothing out of it. `ask` runs again
 * after a pause of its own length per device until it is no longer `braked`;
 * past `budgetMs` (over all calls of one run) the red names the brake.
 */
export function brakeWaiter(signal: AbortSignal, budgetMs = 190_000): <T>(ask: () => Promise<T>, braked: (answer: T) => boolean) => Promise<T> {
  const until = Date.now() + budgetMs;
  return async (ask, braked) => {
    for (;;) {
      const answer = await ask();
      if (!braked(answer)) return answer;
      const pause = 8_000 + Math.random() * 8_000;
      if (signal.aborted || Date.now() + pause > until) {
        throw new Error('der Server bremst Kontakt-Anfragen von dieser Adresse (429, alle Geräte dahinter zusammen, 60 pro Minute) — nicht geprüft');
      }
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  };
}

/** `/whoami` with the owner's proof (as `buildWhoamiUrl`); it also gives the account its AL-ID. */
export async function whoamiOf(server: VirtualServer, acc: VirtualAccount): Promise<Record<string, unknown>> {
  const ask = () => postJson(server, `/whoami/${encodeURIComponent(acc.id)}`, async () => {
    const ts = Date.now().toString();
    return { sig: await signAs(acc, `${acc.id}whoami${ts}`), ts, pubkey: acc.jwk };
  });
  let r = await ask();
  if (r.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, WHOAMI_BRAKE_WAIT_MS));
    r = await ask();
    if (r.status === 429) {
      throw new Error('/whoami antwortete 429 auch nach einer Minute — der Server bremst die Adresse dieses Geräts (alle Geräte dahinter zusammen, 120 pro Minute), nicht geprüft');
    }
  }
  if (r.status !== 200 || !r.json) throw new Error(`/whoami antwortete ${r.status}`);
  return r.json;
}

/** `known`: the account's `/whoami` answer just read — then it is not asked again (4397). */
export async function ensureLevel(server: VirtualServer, acc: VirtualAccount, level: number, known?: Record<string, unknown>): Promise<void> {
  if ((known ?? await whoamiOf(server, acc)).fsk_stufe === level) return;
  const r = await postJson(server, '/fsk/self-set', async () => {
    const timestamp = new Date().toISOString();
    return {
      device_id: acc.id, fsk_level: level, timestamp, public_key_jwk: acc.jwk,
      signature: await signAs(acc, `${acc.id}fsk_self_set${level}${timestamp}`),
    };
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
  const r = await postJson(server, '/child-link', async () => {
    const timestamp = new Date().toISOString();
    const ticket = linkTicket();
    const guardianTs = new Date().toISOString();
    return {
      child_id: child.id, parent_id: guardian.id, child_public_key_jwk: child.jwk, timestamp, link_ticket: ticket,
      signature: await signAs(child, `${child.id}child_link${guardian.id}${timestamp}.${ticket}`),
      guardian_signature: await signAs(guardian, `${guardian.id}child_link_confirm${child.id}${timestamp}${guardianTs}`),
      guardian_timestamp: guardianTs,
      guardian_public_key_jwk: guardian.jwk,
    };
  });
  if (r.status !== 200) throw new Error(`Kind nicht verknüpft (${r.status} ${String(r.json?.error ?? '')})`);
}

export interface OnlineWorld extends VirtualWorld {
  /** The founder's session — the directory answers only a proven session (2945ag). */
  founderToken: string | null;
  /** 3511: each account's session — an invite code is looked up only by a proven caller (2945t). */
  tokens: Record<keyof typeof VIRTUAL_ROLES, string | null>;
  /**
   * 3908: `acc` online — its line up, the one before down. A signer is online
   * while it signs, as its app would be (the server checks a signature against
   * the live key of its line); a stranger too, or its refusal would prove
   * only a missing key.
   */
  online(acc: VirtualAccount): Promise<void>;
  /** The line still open goes. */
  close(): void;
}

/**
 * All three in their state: each holds its role, guardian and founder stand
 * on 18 (a fresh account is 0, the development phase lets it choose, 2.4.13),
 * and the child is linked to the guardian. Each step only when it is not
 * already so — after the first round this only goes online.
 *
 * 3908: one line of the world at a time, the signer's (`online`). With all
 * three open beside the app's own, the elternteil iPhone left the next one
 * unopened (10 s, while plain HTTP answered) — the first one or two took
 * their roles, the third never came up.
 */
export async function bringOnline(server: VirtualServer, world: VirtualWorld): Promise<OnlineWorld> {
  let held: { id: string; line: VirtualLine } | null = null;
  const close = () => {
    if (held) { try { held.line.ws.close(); } catch { /* closed */ } }
    held = null;
  };
  const online = async (acc: VirtualAccount): Promise<VirtualLine> => {
    if (held?.id === acc.id) return held.line;
    const before = held?.line.ws;
    close();
    // The next one opens once this one is gone (its close frame back, at most 2 s).
    if (before && before.readyState !== WebSocket.CLOSED) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 2_000);
        before.addEventListener('close', () => { clearTimeout(t); resolve(); }, { once: true });
      });
    }
    const line = await goOnline(server, acc);
    held = { id: acc.id, line };
    return line;
  };
  const tokens: OnlineWorld['tokens'] = { guardian: null, child: null, founder: null };
  // 4397: one `/whoami` per account and run — its answer serves the level and
  // the link below too (six asks were three too many against the shared brake).
  const known: Partial<Record<keyof typeof VIRTUAL_ROLES, Record<string, unknown>>> = {};
  try {
    for (const [key, role] of Object.entries(VIRTUAL_ROLES) as Array<[keyof typeof VIRTUAL_ROLES, string]>) {
      const line = await online(world[key]);
      tokens[key] = line.token;
      known[key] = await whoamiOf(server, world[key]);
      await holdRole(server, line, role);
    }
    await online(world.guardian);
    await ensureLevel(server, world.guardian, 18, known.guardian);
    const linked = known.guardian?.linked_children;
    if (!Array.isArray(linked) || !linked.some((c) => (c as { child_id?: unknown })?.child_id === world.child.id)) {
      await linkChild(server, world.child, world.guardian);
    }
    await online(world.founder);
    await ensureLevel(server, world.founder, 18, known.founder);
    return { ...world, founderToken: tokens.founder, tokens, online: async (acc) => { await online(acc); }, close };
  } catch (err) {
    close();
    throw err;
  }
}

/** POST /call/guardian-targets as `asker` for `target` (card 4.57). */
export async function askGuardianTargets(server: VirtualServer, asker: VirtualAccount, target: string) {
  return postJson(server, '/call/guardian-targets', async () => {
    const timestamp = new Date().toISOString();
    return {
      device_id: asker.id, target_device_id: target, timestamp, sig_v: PUSH_SIG_V2, public_key_jwk: asker.jwk,
      signature: await signAs(asker, pushSignedStringV2('call-guardian-targets', [asker.id, target, timestamp])),
    };
  });
}

/** POST /child-settings/approve-contact as `parent` (card 4.26, as `approveContactForChild`). */
export async function approveContact(server: VirtualServer, parent: VirtualAccount, childId: string, contactId: string) {
  return postJson(server, '/child-settings/approve-contact', async () => {
    const timestamp = new Date().toISOString();
    return {
      parent_id: parent.id, child_id: childId, contact_device_id: contactId, display_name_encrypted: '',
      parent_public_key_jwk: parent.jwk, timestamp,
      signature: await signAs(parent, `${childId}approve_contact${contactId}${timestamp}`),
    };
  });
}

/** The public heartbeat: POST /spaces signed as `gruender` (card 6.22, as `registerPublicSpace`). */
export async function houseHeartbeat(server: VirtualServer, signer: VirtualAccount, spaceId: string, gruenderId = signer.id) {
  return postJson(server, '/spaces', async () => {
    const timestamp = Date.now();
    return {
      space_id: spaceId, name: VIRTUAL_HOUSE_NAME,
      beschreibung: 'Ein Haus der Testwelt für die Prüfläufe der Testgeräte.',
      sprache: 'de', tags: [], mitgliederzahl: 1, gruender_id: gruenderId, fsk: 18,
      timestamp, gruender_public_key_jwk: signer.jwk,
      signature: await signAs(signer, `register-space|${spaceId}|${gruenderId}|${timestamp}`),
    };
  });
}

/** The FSK sign of life: POST /fsk/heartbeat (card 6.22, as `sendFskHeartbeat`). */
export async function fskHeartbeat(server: VirtualServer, founder: VirtualAccount, spaceId: string) {
  return postJson(server, '/fsk/heartbeat', async () => {
    const timestamp = Date.now();
    return {
      space_id: spaceId, gruender_id: founder.id, timestamp, gruender_public_key_jwk: founder.jwk,
      signature: await signAs(founder, `fsk-heartbeat|${spaceId}|${founder.id}|${timestamp}`),
    };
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
  await w.online(w.guardian);
  const r = await askGuardianTargets(server, w.guardian, w.child.id);
  if (r.status !== 200) throw new Error(`der Verwalter bekam keine Geräte des Kindes (${said(r)})`);
  const targets = Array.isArray(r.json?.targets) ? (r.json.targets as unknown[]) : [];
  if (!targets.includes(w.child.id)) throw new Error('das Gerät des Kindes fehlt in der Antwort');
}

/** 4.57: someone outside the pair gets nothing about the child. */
export async function checkStrangerTargets(server: VirtualServer, w: OnlineWorld): Promise<void> {
  await w.online(w.founder);
  const r = await askGuardianTargets(server, w.founder, w.child.id);
  if (r.status !== 403) throw new Error(`ein Fremder bekam eine Antwort zu den Geräten des Kindes (${said(r)})`);
}

/** 4.26: the guardian inserts a contact at the child (the founder, a standing account). */
export async function checkApprove(server: VirtualServer, w: OnlineWorld): Promise<void> {
  await w.online(w.guardian);
  const r = await approveContact(server, w.guardian, w.child.id, w.founder.id);
  if (r.status !== 200) throw new Error(`der Verwalter konnte keinen Kontakt beim Kind einfügen (${said(r)})`);
}

/** 4.26: nobody else inserts at the child. */
export async function checkStrangerApprove(server: VirtualServer, w: OnlineWorld): Promise<void> {
  await w.online(w.founder);
  const r = await approveContact(server, w.founder, w.child.id, w.guardian.id);
  if (r.status !== 403) throw new Error(`ein Fremder konnte beim Kind einen Kontakt einfügen (${said(r)})`);
}

/**
 * POST /contact-share/<target> as `sender` (card 4.29 „Teilen", as
 * `sendContactShare`): the server-visible payload carries only the sender's id
 * and key, the card itself travels in `sealed`. `signer` signs — the sender
 * itself, or another account claiming to be it.
 */
export async function shareContactAs(
  server: VirtualServer, sender: VirtualAccount, targetId: string, sealed: string, signer: VirtualAccount = sender,
) {
  return postJson(server, `/contact-share/${encodeURIComponent(targetId)}`, async () => {
    const timestamp = Date.now();
    const payload = btoa(JSON.stringify({ deviceId: sender.id, publicKeyJwk: sender.jwk, displayName: '' }));
    return { payload, sealed, timestamp, signature: await signAs(signer, `contact-share|${sender.id}|${targetId}|${timestamp}`) };
  });
}

/** 4.29: the guardian recommends a contact to the founder; the server takes the sealed card. */
export async function checkContactShare(server: VirtualServer, w: OnlineWorld, sealed: string): Promise<void> {
  await w.online(w.guardian);
  const r = await shareContactAs(server, w.guardian, w.founder.id, sealed);
  if (r.status !== 202) throw new Error(`die versiegelte Empfehlung wurde nicht angenommen (${said(r)})`);
}

/** 4.29: a recommendation signed by someone else in the guardian's name is refused. */
export async function checkForgedContactShare(server: VirtualServer, w: OnlineWorld, sealed: string): Promise<void> {
  await w.online(w.founder);
  const r = await shareContactAs(server, w.guardian, w.child.id, sealed, w.founder);
  if (r.status !== 401) throw new Error(`eine Empfehlung in fremdem Namen wurde nicht abgelehnt (${said(r)})`);
}

/** 6.22: the founder's public heartbeat is taken and the house stands active in the directory. */
export async function checkHouseHeartbeat(server: VirtualServer, w: OnlineWorld): Promise<void> {
  await w.online(w.founder);
  const since = Date.now();
  const r = await houseHeartbeat(server, w.founder, w.spaceId);
  if (r.status !== 200) throw new Error(`das Lebenszeichen des Gründers wurde abgelehnt (${said(r)})`);
  if (!(await listedSince(server, w.spaceId, since, w.founderToken))) throw new Error('das Haus steht nicht frisch im Verzeichnis');
}

/** 6.22: someone else's signature does not keep the founder's house alive. */
export async function checkStrangerHeartbeat(server: VirtualServer, w: OnlineWorld): Promise<void> {
  await w.online(w.guardian);
  const r = await houseHeartbeat(server, w.guardian, w.spaceId);
  if (r.status !== 403) throw new Error(`ein Fremder hielt das Haus am Leben (${said(r)})`);
}

/** 6.22: a sign of life makes no FSK approval — the house has none, so it is refused. */
export async function checkFskHeartbeat(server: VirtualServer, w: OnlineWorld): Promise<void> {
  await w.online(w.founder);
  const r = await fskHeartbeat(server, w.founder, w.spaceId);
  if (r.status !== 404 || r.json?.error !== 'not_approved') throw new Error(`das FSK-Lebenszeichen eines Hauses ohne Freigabe kam durch (${said(r)})`);
}

/**
 * 6.15: another adult finds the standing test house in the public search
 * („Häuser entdecken", `GET /spaces?q=`) — fresh after the founder's heartbeat,
 * named with its founder and an age level.
 */
export async function checkDiscoverListed(server: VirtualServer, w: OnlineWorld): Promise<void> {
  await w.online(w.founder);
  const since = Date.now();
  const beat = await houseHeartbeat(server, w.founder, w.spaceId);
  if (beat.status !== 200) throw new Error(`das Lebenszeichen des Gründers wurde abgelehnt (${said(beat)})`);
  await w.online(w.guardian);
  const r = await fetch(server.url(`/spaces?q=${encodeURIComponent(VIRTUAL_HOUSE_NAME)}`), {
    cache: 'no-store', headers: w.tokens.guardian ? { 'x-session-token': w.tokens.guardian } : {},
  });
  if (!r.ok) throw new Error(`die Haus-Suche antwortete ${r.status}`);
  const body = (await r.json()) as unknown;
  const list = Array.isArray(body) ? body : ((body as { spaces?: unknown })?.spaces ?? []);
  const hit = (list as Array<Record<string, unknown>>).find((x) => x.space_id === w.spaceId);
  if (!hit) throw new Error('das Prüfhaus fehlt in der Haus-Suche eines anderen Erwachsenen');
  if (hit.gruender_id !== w.founder.id) throw new Error('die Haus-Suche nennt einen anderen Gründer');
  if (![0, 6, 12, 16, 18].includes(Number(hit.fsk))) throw new Error(`die Haus-Suche nennt keine Altersstufe (${String(hit.fsk)})`);
  const at = Date.parse(String(hit.letzte_aktivitaet ?? ''));
  if (!Number.isFinite(at) || at < since - 1_000) throw new Error('das Prüfhaus steht nicht frisch in der Haus-Suche');
}

/**
 * 6.15 (6007): right before a join from the search, the read of what the
 * house asks hands the founder's public key — and it is the founder's own
 * (its fingerprint is his id), so the joiner can seal name and AL-ID for him.
 * The founder's line is closed by then: the key comes from the server's
 * memory of his last proven login, not from a live line.
 */
export async function checkDiscoverFounderKey(server: VirtualServer, w: OnlineWorld): Promise<void> {
  await w.online(w.guardian);
  const r = await fetch(server.url(`/spaces/join-identity/${encodeURIComponent(w.spaceId)}`), {
    cache: 'no-store', headers: w.tokens.guardian ? { 'x-session-token': w.tokens.guardian } : {},
  });
  if (!r.ok) throw new Error(`die Beitritts-Abfrage antwortete ${r.status}`);
  const j = (await r.json()) as { joinIdentity?: unknown; founderId?: unknown; founderKey?: { kty?: unknown; crv?: unknown; x?: unknown; y?: unknown } };
  if (j.founderId !== w.founder.id) throw new Error('die Beitritts-Abfrage nennt den Gründer nicht — die Anfrage ginge ohne Namen');
  const k = j.founderKey;
  if (!k || k.kty !== 'EC' || k.crv !== 'P-256' || typeof k.x !== 'string' || typeof k.y !== 'string') {
    throw new Error('die Beitritts-Abfrage bringt keinen Schlüssel des Gründers — die Anfrage ginge ohne Namen');
  }
  const derived = await deriveDeviceIdFromJwk({ kty: 'EC', crv: 'P-256', x: k.x, y: k.y });
  if (derived !== w.founder.id) throw new Error('der mitgelieferte Schlüssel gehört nicht zum Gründer');
}

// ── 3511: a house of one of our devices, and the family that comes in ──────
//
// The device founds the house in its app (house-actions.ts) and answers as its
// founder through the app (`approveJoinRequestFromStore`); the scenario
// accounts are the parent (the guardian) and his child knocking at it, and the
// standing founder of the test house is the stranger who must not answer for
// somebody else's house. What runs here is the SERVER half of their side —
// the same requests their app would send (cards 6.7, 6.14, 6.91).

/** Who signs as a house's founder: a device identity in the app, an account here. */
export interface HouseSigner {
  id: string;
  jwk: JsonWebKey;
  sign(text: string): Promise<string>;
}

export function signerOf(acc: VirtualAccount): HouseSigner {
  return { id: acc.id, jwk: acc.jwk, sign: (text) => signAs(acc, text) };
}

/** `GET /invite/:code` as a proven caller (`lookupHouseInvite`). */
export async function lookupCode(server: VirtualServer, token: string | null, code: string): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const r = await fetch(server.url(`/invite/${encodeURIComponent(code)}`), { cache: 'no-store', headers: token ? { 'x-session-token': token } : {} });
  return { status: r.status, json: (await r.json().catch(() => null)) as Record<string, unknown> | null };
}

/** `POST /join-request` as `acc` (as `sendJoinRequest`, nameless). */
export async function joinAs(server: VirtualServer, acc: VirtualAccount, token: string | null, spaceId: string, founderId: string, code: string) {
  return postJson(server, '/join-request', async () => {
    const timestamp = Date.now();
    return {
      user_id: acc.id, space_id: spaceId, gruender_id: founderId, user_name: '', name_kind: 'none', name_verification: 'self',
      signature: await signAs(acc, `join-request|${acc.id}|${spaceId}|${founderId}|${timestamp}`),
      timestamp, user_public_key_jwk: acc.jwk, invite_code: code,
    };
  }, token ? { 'x-session-token': token } : {});
}

/** `POST /child-settings/approve-space-join` — the guardian's yes (as `approveSpaceJoinForChild`, without names). */
export async function consentAs(server: VirtualServer, guardian: VirtualAccount, childId: string, spaceId: string, founderId: string) {
  return postJson(server, '/child-settings/approve-space-join', async () => {
    const timestamp = new Date().toISOString();
    return {
      parent_id: guardian.id, child_id: childId, space_id: spaceId, gruender_id: founderId, sealed: '', space_name_encrypted: '',
      parent_public_key_jwk: guardian.jwk, timestamp,
      signature: await signAs(guardian, `${childId}approve_space_join${spaceId}${founderId}${timestamp}`),
    };
  });
}

/** `POST /join-request/respond` signed by `signer` as founder (as `respondJoinRequest`, nameless). */
export async function respondAs(server: VirtualServer, signer: HouseSigner, userId: string, spaceId: string, action: 'approve' | 'reject') {
  return postJson(server, '/join-request/respond', async () => {
    const timestamp = Date.now();
    return {
      user_id: userId, space_id: spaceId, gruender_id: signer.id, action, timestamp, gruender_public_key_jwk: signer.jwk,
      signature: await signer.sign(`join-respond|${signer.id}|${userId}|${spaceId}|${action}|${timestamp}`),
      ...(action === 'approve' ? { space_name: '', space_description: '', gruender_name: '' } : {}),
    };
  });
}

/** The founder's open requests for `spaceId` (`GET /join-requests/:id`, as `fetchJoinRequests`). */
export async function pendingFor(server: VirtualServer, signer: HouseSigner, spaceId: string): Promise<Array<Record<string, unknown>>> {
  const ts = Date.now();
  const r = await fetch(server.url(`/join-requests/${encodeURIComponent(signer.id)}`), {
    cache: 'no-store',
    headers: {
      'x-aregoland-signature': await signer.sign(`join-requests|${signer.id}|${ts}`),
      'x-aregoland-timestamp': String(ts),
      'x-aregoland-pubkey': JSON.stringify(signer.jwk),
    },
  });
  if (!r.ok) throw new Error(`die offenen Anfragen des Gründers kamen nicht (${r.status})`);
  const rows = ((await r.json()) as { requests?: unknown }).requests;
  return (Array.isArray(rows) ? rows as Array<Record<string, unknown>> : []).filter((x) => x.space_id === spaceId && x.status === 'pending');
}

/**
 * 6527: what the founder sees of `userId`'s open request at the house —
 * `leaks` when the row says a guardian asked (R4, 6.91). Asked on the founder's
 * own device, or of it (`house.guardian-join`, guardian-join-partner.ts).
 */
export type FounderSight = 'open' | 'none' | 'leaks';
export type FounderSees = (userId: string) => Promise<FounderSight>;

/** {@link FounderSees} read from the server with the founder's own signature — the raw row, not the app's reading of it. */
export function founderSees(server: VirtualServer, signer: HouseSigner, spaceId: string): FounderSees {
  return async (userId) => {
    const row = (await pendingFor(server, signer, spaceId)).find((x) => x.user_id === userId);
    if (!row) return 'none';
    return 'via_guardian' in row || row.guardian_path === true ? 'leaks' : 'open';
  };
}

/** What the server holds as the answer to `acc`'s request (`GET /join-requests/mine`, as `fetchOwnJoinRequests`). */
export async function answerFor(server: VirtualServer, acc: VirtualAccount, spaceId: string): Promise<'approve' | 'reject' | 'open' | null> {
  const ts = Date.now();
  const r = await fetch(server.url(`/join-requests/mine/${encodeURIComponent(acc.id)}`), {
    cache: 'no-store',
    headers: {
      'x-aregoland-signature': await signAs(acc, `join-requests-mine|${acc.id}|${ts}`),
      'x-aregoland-timestamp': String(ts),
      'x-aregoland-pubkey': JSON.stringify(acc.jwk),
    },
  });
  if (!r.ok) throw new Error(`der eigene Anfrage-Stand kam nicht (${r.status})`);
  const body = (await r.json()) as { space_ids?: unknown; responses?: unknown };
  const answered = (Array.isArray(body.responses) ? body.responses as Array<{ space_id?: unknown; action?: unknown }> : []).find((x) => x.space_id === spaceId);
  if (answered?.action === 'approve' || answered?.action === 'reject') return answered.action;
  return Array.isArray(body.space_ids) && body.space_ids.includes(spaceId) ? 'open' : null;
}

/** `POST /join-request/ack` — the answer is taken, the row goes (as `ackJoinResponse`). */
export async function ackAs(server: VirtualServer, acc: VirtualAccount, spaceId: string) {
  return postJson(server, '/join-request/ack', async () => {
    const timestamp = Date.now();
    return {
      user_id: acc.id, space_id: spaceId, timestamp, user_public_key_jwk: acc.jwk,
      signature: await signAs(acc, `join-request-ack|${acc.id}|${spaceId}|${timestamp}`),
    };
  });
}

/** The house a code opens, the way the joining app reads it. */
export interface CodedHouse { spaceId: string; founderId: string; code: string }

/** 6.14/6.7: the parent (an adult) looks the code up — the house, no guardian — and knocks; the server takes it. */
export async function checkParentKnocks(server: VirtualServer, w: OnlineWorld, h: CodedHouse): Promise<void> {
  await w.online(w.guardian);
  const look = await lookupCode(server, w.tokens.guardian, h.code);
  if (look.status !== 200) throw new Error(`der Code öffnete dem Elternteil nichts (${said(look)})`);
  if (look.json?.spaceId !== h.spaceId || look.json?.founderId !== h.founderId) throw new Error('der Code nannte ein anderes Haus oder einen anderen Gründer');
  if (look.json?.needsGuardian === true) throw new Error('einem Erwachsenen sagte der Code „über den Verwalter"');
  const r = await joinAs(server, w.guardian, w.tokens.guardian, h.spaceId, h.founderId, h.code);
  if (r.status !== 200) throw new Error(`die Beitrittsanfrage des Elternteils wurde abgelehnt (${said(r)})`);
}

/** 6.7: someone who is not the founder cannot answer a request at this house; it stays open for the founder. */
export async function checkStrangerAnswers(server: VirtualServer, w: OnlineWorld, h: CodedHouse, sees: FounderSees): Promise<void> {
  await w.online(w.founder);
  const r = await respondAs(server, signerOf(w.founder), w.guardian.id, h.spaceId, 'approve');
  if (r.status === 200) throw new Error('ein Fremder hat eine Beitrittsanfrage an ein fremdes Haus angenommen');
  if ((await sees(w.guardian.id)) === 'none') {
    throw new Error('nach dem Versuch des Fremden liegt die Anfrage nicht mehr offen beim Gründer');
  }
  await w.online(w.guardian);
  if ((await answerFor(server, w.guardian, h.spaceId)) !== 'open') throw new Error('nach dem Versuch des Fremden gilt die Anfrage nicht mehr als offen');
}

/** 6.91: the child (below 12, with its confirmed guardian) gets the house shown „over the guardian" and cannot knock alone — nothing reaches the founder. */
export async function checkChildAlone(server: VirtualServer, w: OnlineWorld, h: CodedHouse, sees: FounderSees): Promise<void> {
  await w.online(w.child);
  const look = await lookupCode(server, w.tokens.child, h.code);
  if (look.status !== 200) throw new Error(`der Code öffnete dem Kind nichts, obwohl es einen Verwalter hat (${said(look)})`);
  if (look.json?.needsGuardian !== true) throw new Error('der Code sagte dem Kind nicht „über den Verwalter"');
  const r = await joinAs(server, w.child, w.tokens.child, h.spaceId, h.founderId, h.code);
  if (r.status !== 403 || r.json?.error !== 'join_needs_guardian') throw new Error(`das Kind kam allein durch oder mit falschem Grund (${said(r)})`);
  if ((await sees(w.child.id)) !== 'none') throw new Error('die Anfrage des Kindes liegt ohne Verwalter beim Gründer');
}

/** 6.91: the guardian says yes; only then the founder has the child's request — and nothing in it says a guardian asked (R4). */
export async function checkGuardianConsents(server: VirtualServer, w: OnlineWorld, h: CodedHouse, sees: FounderSees): Promise<void> {
  await w.online(w.guardian);
  const r = await consentAs(server, w.guardian, w.child.id, h.spaceId, h.founderId);
  if (r.status !== 200) throw new Error(`die Zustimmung des Verwalters wurde abgelehnt (${said(r)})`);
  const sight = await sees(w.child.id);
  if (sight === 'none') throw new Error('nach der Zustimmung liegt beim Gründer keine Anfrage des Kindes');
  if (sight === 'leaks') throw new Error('der Gründer erfährt, dass ein Verwalter zugestimmt hat');
}

/** 6.7: the founder's yes is what the joiner's own question reads; taking it removes the row. */
export async function checkAdmitted(server: VirtualServer, w: OnlineWorld, acc: VirtualAccount, spaceId: string, who: string): Promise<void> {
  await w.online(acc);
  const answer = await answerFor(server, acc, spaceId);
  if (answer !== 'approve') throw new Error(`${who}: der Server führt als Antwort ${answer ?? 'nichts'} statt der Zusage`);
  const ack = await ackAs(server, acc, spaceId);
  if (ack.status !== 200) throw new Error(`${who}: die Quittung wurde abgelehnt (${said(ack)})`);
  if ((await answerFor(server, acc, spaceId)) !== null) throw new Error(`${who}: nach der Quittung liegt die Antwort noch beim Server`);
}

/** 6.87/6.7: a closed house's code opens nothing any more (asked until `waitMs` — the teardown runs behind the close). */
export async function checkCodeDead(server: VirtualServer, w: OnlineWorld, h: CodedHouse, waitMs = 30_000): Promise<void> {
  const end = Date.now() + waitMs;
  for (;;) {
    const look = await lookupCode(server, w.tokens.guardian, h.code);
    if (look.status === 404) return;
    if (Date.now() > end) throw new Error(`der Code des geschlossenen Hauses öffnet noch etwas (${said(look)}, ${Math.round(waitMs / 1000)} s gewartet)`);
    await new Promise((r) => setTimeout(r, 2_000));
  }
}
