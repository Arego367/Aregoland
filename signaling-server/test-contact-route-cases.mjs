// 2943 (B, smoke-test gaps): the cases /contact-request, /contact-share and
// /sym-pairing share, run against one route each from its own smoke test:
//
//   A. Anchor: a clean sender reaches the online target (the frame arrives; at
//      /sym-pairing with `request_allowed: true`). Without it every "nothing
//      arrived" below would hold trivially.
//   B. Banned sender: the answer is the uniform one and nothing is delivered
//      (at /sym-pairing the pairing still goes, but without `request_allowed` —
//      the target's app then shows no request).
//   C. Stranger switch off (`accept_unknown_requests = 0`): a sender without a
//      reason gets the SAME answer as the banned one (no ban-status leak), and
//      nothing is delivered (at /sym-pairing: no `request_allowed`).
//   D. A forged relay of the server-only frame type over `inbox:<target>` from
//      an anonymous line is dropped; an ordinary relay frame sent right after it
//      arrives (anchor), so the absence is measured, not assumed.
//   E. A malformed percent-encoding in the path (`%E0%A4%A`) answers 400 and
//      the server stays alive (the catch-all around every route).
//   F. Aras 2943s: a target WITHOUT a guardian gets the frame unmarked (case A
//      asserts no `guarded`); a target WITH a guardian gets it marked
//      `guarded: true` (its app hands it to the guardians), and a frame from
//      its own guardian stays unmarked. Aras 2943af: once the guardian has set
//      the child to 12, a stranger's frame arrives unmarked — from 12 the child
//      decides itself.
//
// Not a smoke test of its own — imported by contact-request-auth,
// contact-share-auth and sym-pairing-auth.

import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, makeChildIdentity, signChildLink, online, signFskSelfSet } from './test-child-identity.mjs';

const { subtle } = webcrypto;
const sign = async (priv, text) => Buffer.from(await subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text),
)).toString('base64');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Aras 2943af: case F's guardian has to be FSK-18-verified at server start
// (`AREGOLAND_ACCOUNT_FSK`) — only such a guardian may set the child to 12.
// Every smoke that runs these cases spreads ROUTE_CASES_ENV into its spawn env.
const caseGuardian = await makeIdentity();
export const ROUTE_CASES_ENV = { AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [caseGuardian.id]: 18 }) };

const FRAME_TYPE = { 'contact-request': 'contact_request', 'contact-share': 'contact_share', 'sym-pairing': 'sym_pairing' };

function sharePayload(identity) {
  return Buffer.from(JSON.stringify({
    v: 1, deviceId: identity.id, displayName: 'Smoke 2943', publicKeyJwk: identity.jwk,
    exp: Date.now() + 86_400_000, n: `n-${Math.random().toString(36).slice(2)}`,
  })).toString('base64');
}

/** A proven line for `identity` that listens on its own inbox; collects every frame. */
async function listener(port, identity) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws-signal`);
  const frames = [];
  ws.on('message', (m) => { try { frames.push(JSON.parse(m.toString())); } catch {} });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const ts = Date.now().toString();
  ws.send(JSON.stringify({
    type: 'auth', deviceId: identity.id, publicKeyJwk: identity.jwk,
    signature: await sign(identity.priv, identity.id + 'auth' + ts), timestamp: ts,
    hideOnlineStatus: true, watchIds: [],
  }));
  ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${identity.id}` }));
  const until = async (pred, label, ms = 3000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const hit = frames.find(pred);
      if (hit) return hit;
      await wait(20);
    }
    throw new Error(`timeout: ${label}`);
  };
  await until((m) => m.type === 'auth_ok', 'auth_ok');
  await until((m) => m.type === 'joined' && m.room === `inbox:${identity.id}`, 'joined inbox');
  return { ws, frames, until };
}

export async function runContactRouteCases({ base, port, route, check, assertEq, assertTrue }) {
  const frameType = FRAME_TYPE[route];
  const target = await makeIdentity();
  const clean = await makeIdentity();
  const banned = await makeIdentity();
  const stranger = await makeIdentity();
  const lines = [];

  const send = async (sender, to = target) => {
    const ts = Date.now();
    const body = {
      payload: sharePayload(sender), timestamp: ts,
      signature: await sign(sender.priv, `${route}|${sender.id}|${to.id}|${ts}`),
    };
    if (route === 'contact-share') body.recommended = { deviceId: 'AC-REC-2943', displayName: 'Rec 2943' };
    const res = await fetch(`${base}/${route}/${encodeURIComponent(to.id)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.text() };
  };
  const framesFrom = (t, sender) => t.frames.filter((m) => {
    if (m.type !== frameType || typeof m.payload !== 'string') return false;
    try { return JSON.parse(Buffer.from(m.payload, 'base64').toString('utf8')).deviceId === sender.id; } catch { return false; }
  });

  try {
    const t = await listener(port, target);
    lines.push(t.ws);

    await check(`${route} 2943 A: anchor — a clean sender reaches the online target`, async () => {
      const r = await send(clean);
      assertEq(r.status, 202, 'status');
      const f = await t.until((m) => framesFrom({ frames: [m] }, clean).length > 0, `${frameType} from the clean sender`);
      if (route === 'sym-pairing') assertEq(f.request_allowed, true, 'request_allowed for a clean sender');
      assertEq(f.guarded, undefined, 'F: a target without a guardian gets the frame unmarked');
    });

    let bannedAnswer = null;
    await check(`${route} 2943 B: banned sender — uniform answer, nothing delivered`, async () => {
      const ts = Date.now();
      const ban = await fetch(`${base}/contact-ban`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': target.id },
        body: JSON.stringify({
          target_id: banned.id, timestamp: ts, blocker_public_key_jwk: target.jwk,
          signature: await sign(target.priv, `contact-ban-set|${target.id}|${banned.id}|${ts}`),
        }),
      });
      assertEq(ban.status, 200, 'setup: ban set');
      bannedAnswer = await send(banned);
      await wait(300);
      if (route === 'contact-request') {
        // 3404o: a refused request answers like a delivered one — 202, no
        // refusal word; only the target's line shows that nothing came.
        assertEq(bannedAnswer.status, 202, 'status');
        assertEq(JSON.parse(bannedAnswer.body).error, undefined, 'no refusal word');
        assertEq(JSON.parse(bannedAnswer.body).buffered, false, 'buffered');
      } else {
        assertEq(bannedAnswer.status, 202, 'status');
        assertEq(JSON.parse(bannedAnswer.body).delivered, null, 'delivered: no answer');
      }
      const got = framesFrom(t, banned);
      if (route === 'sym-pairing') {
        assertTrue(got.length > 0, 'the pairing itself still goes');
        assertTrue(got.every((m) => m.request_allowed === undefined), 'no request_allowed for a banned sender');
      } else {
        assertEq(got.length, 0, `${frameType} frames from the banned sender`);
      }
    });

    await check(`${route} 2943 C: stranger switch off — same answer as the ban, nothing delivered`, async () => {
      const ts = Date.now();
      const pol = await fetch(`${base}/contact-request-policy`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: target.id, accept: false, timestamp: ts, publicKeyJwk: target.jwk,
          signature: await sign(target.priv, `contact-request-policy|${target.id}|0|${ts}`),
        }),
      });
      assertEq(pol.status, 200, 'setup: switch off');
      const r = await send(stranger);
      await wait(300);
      assertTrue(bannedAnswer !== null, 'setup: case B ran');
      assertEq(r.status, bannedAnswer.status, 'status equal to the banned answer');
      assertEq(r.body, bannedAnswer.body, 'body equal to the banned answer');
      const got = framesFrom(t, stranger);
      if (route === 'sym-pairing') {
        assertTrue(got.length > 0, 'the pairing itself still goes');
        assertTrue(got.every((m) => m.request_allowed === undefined), 'no request_allowed with the switch off');
      } else {
        assertEq(got.length, 0, `${frameType} frames from the stranger`);
      }
    });

    await check(`${route} 2943 D: forged ${frameType} relayed over inbox: is dropped (anchor: the next frame arrives)`, async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws-signal`);
      lines.push(ws);
      const own = [];
      ws.on('message', (m) => { try { own.push(JSON.parse(m.toString())); } catch {} });
      await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
      ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${target.id}` }));
      const deadline = Date.now() + 3000;
      while (!own.some((m) => m.type === 'joined') && Date.now() < deadline) await wait(20);
      assertTrue(own.some((m) => m.type === 'joined'), 'setup: forger joined the inbox');
      const forger = await makeIdentity();
      const probe = `probe-2943-${route}`;
      ws.send(JSON.stringify({ type: frameType, payload: sharePayload(forger), request_allowed: true }));
      ws.send(JSON.stringify({ type: 'child_pull_contact_revokes', child_id: 'AC-KIND-2943', probe }));
      await t.until((m) => m.type === 'child_pull_contact_revokes' && m.probe === probe, 'anchor relay frame');
      await wait(200);
      assertEq(framesFrom(t, forger).length, 0, `forged ${frameType} frames at the target`);
    });

    await check(`${route} 2943 F: target with a guardian below 12 — frame marked guarded, own guardian and 12+ unmarked`, async () => {
      const guardian = caseGuardian;
      const child = await makeChildIdentity();
      const link = await fetch(`${base}/child-link`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(await signChildLink(child, guardian)),
      });
      assertEq(link.status, 200, 'setup: child linked to its guardian');
      const c = await listener(port, child);
      lines.push(c.ws);
      const fromStranger = await makeIdentity();
      const r = await send(fromStranger, child);
      assertEq(r.status, 202, 'status for the stranger (unchanged — the sender learns nothing)');
      const f = await c.until((m) => framesFrom({ frames: [m] }, fromStranger).length > 0, `${frameType} from the stranger`);
      assertEq(f.guarded, true, 'guarded: true for a target with a guardian');
      if (route === 'sym-pairing') assertEq(f.request_allowed, true, 'request_allowed still says the gates passed');
      const g = await send(guardian, child);
      assertEq(g.status, 202, 'status for the own guardian');
      const fg = await c.until((m) => framesFrom({ frames: [m] }, guardian).length > 0, `${frameType} from the own guardian`);
      assertEq(fg.guarded, undefined, 'the own guardian is no stranger — unmarked');

      // Aras 2943af: from 12 on the request goes straight to the child.
      // 2990: a guardian sets only 0/6 — a supervised child chooses 12+ itself.
      const up = await fetch(`${base}/fsk/self-set`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(await signFskSelfSet(child, 12)),
      });
      assertEq(up.status, 200, 'setup: the child chooses 12 itself (2990)');
      // 2943bv (Aras): from 12 strangers are off until the person switches
      // „Anfragen erlauben" on — the child at 12 does so itself here.
      const ts = Date.now();
      const sig = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, child.priv,
        new TextEncoder().encode(`contact-request-policy|${child.id}|1|${ts}`));
      const on = await fetch(`${base}/contact-request-policy`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: child.id, accept: true, signature: Buffer.from(sig).toString('base64'), timestamp: ts, publicKeyJwk: child.jwk }),
      });
      assertEq(on.status, 200, 'setup: the child at 12 switches „Anfragen erlauben" on (2943bv)');
      const fromStranger12 = await makeIdentity();
      const r12 = await send(fromStranger12, child);
      assertEq(r12.status, 202, 'status for the stranger at 12');
      const f12 = await c.until((m) => framesFrom({ frames: [m] }, fromStranger12).length > 0, `${frameType} from the stranger at 12`);
      assertEq(f12.guarded, undefined, 'from 12 the child decides itself — unmarked');
    });

    await check(`${route} 2943 E: malformed percent-encoding in the path → 400, server alive`, async () => {
      const res = await fetch(`${base}/${route}/%E0%A4%A`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      assertEq(res.status, 400, 'status');
      const health = await fetch(`${base}/api/health`);
      assertEq(health.status, 200, 'health after the malformed path');
    });
  } finally {
    for (const ws of lines) { try { ws.close(); } catch {} }
  }
}
