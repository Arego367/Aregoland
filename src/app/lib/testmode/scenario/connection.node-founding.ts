import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { nestKeyHalf } from '@/app/lib/nest-pairing';
import { nodeReachWarns, redeemNodePairCode, waitForPairedNode } from '@/app/lib/node-pairing';
import { checkReachBoxes } from '@/app/lib/testmode/node-reach-boxes';
import { dropPendingHouse, keepPendingHouse, markPendingAnchored, pendingHouse } from '@/app/lib/pending-houses';
import { claimSpaceNode, readSpaceNodes } from '@/app/lib/space-nodes';
import { getSigningKey, requiresTouchToSign } from '@/app/auth/identity';
import { newHouseRecord, tryOwnerAuth } from '@/app/lib/house-actions';
import { getTemplate, loadSpaces } from '@/app/lib/spaces-domain';
import { initSpaceSubscription, purgeSpaceOnServer } from '@/app/lib/spaces-api';
import { newNonce } from '@/app/lib/testmode/peer';
import { serverFsk, fetchUntilAnswered, registerNodeCode } from '@/app/lib/testmode/scenario-shared';

/**
 * 5527h (card 6.53 „A house is founded on its server", 6.73 „The pairing says
 * how the node is reached"): the new way of founding, end to end, with this
 * device playing BOTH halves — the founder's app and a node (a throwaway key
 * as in `connection.node-pairing-code`; the node's own acts are the daemon's,
 * `daemon/pairing.js`: announce, Code S, confirm). Nothing is added to this
 * device's house list (CEO 5527u: the screen's way is the checklist's, P364):
 *  - `register`: the node announces itself and lays Code S with a house line
 *    whose outside check came back not reached (port closed);
 *  - `reach`: the app redeems it, reads the house line and the check, and
 *    warns (`nodeReachWarns`); a reached line with a valid certificate does
 *    not warn, a main node without a line does, a traffic node never; and the
 *    box of „Server prüfen" itself, drawn off the page, names every cause
 *    (6791dq: no node on dev is without a house line since 5530jr, so no
 *    hand can bring that page up any more);
 *  - `waiting`: the house is only the unfinished house of this device
 *    (`pending-houses.ts`) — not in the house list;
 *  - `claim`: the founder anchor at our server, then the proposal to the node
 *    (house-wide) — the warning did not stop it (Aras Q756); the node is not
 *    in the house's list yet;
 *  - `confirm`: the node confirms exactly this house, signed with its key;
 *  - `founded`: the house's list names the node (`waitForPairedNode`) — only
 *    now is the house founded, and the unfinished house goes;
 *  - `gone`: the test house is taken off our server again (`purgeSpaceOnServer`).
 */
export default scenarioOf({
  id: 'connection.node-founding',
  timeoutMs: 120_000,
  async run(ctx) {
    const steps = ['register', 'reach', 'waiting', 'claim', 'confirm', 'founded', 'gone'];
    const { identity } = getTestBridge();
    if (requiresTouchToSign(identity)) {
      for (const n of steps) ctx.skip(n, 'this identity signs only with a touch — no house without one');
      return;
    }
    if ((await serverFsk(identity)) < 16) {
      for (const n of steps) ctx.skip(n, 'founding a house needs level 16 (space:create)');
      return;
    }
    const auth = tryOwnerAuth(identity);
    if (!auth) throw new Error('this device cannot sign');
    const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const jwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
    const key = { jwk, deviceId: await deriveDeviceIdFromJwk(jwk) };
    const nodeSign = async (text: string) => b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode(text)));
    const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const line = `wss://testlauf-${newNonce().slice(0, 8).toLowerCase()}.example:8443`;
    const post = async (path: string, body: unknown) => {
      const res = await fetchUntilAnswered(apiUrl(path), path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, ctx.signal);
      return { ok: res.ok, status: res.status, json: await res.json().catch(() => null) as Record<string, unknown> | null };
    };
    const code = await ctx.step('register', async () => {
      const ts = Date.now();
      const a = await post('/space-node/announce', { token, public_key: jwk, label: 'Testlauf', signature: await nodeSign(`announce|${token}|${ts}`), timestamp: ts });
      if (!a.ok) throw new Error(`announce HTTP ${a.status}`);
      return registerNodeCode(key, token, ctx.signal, { house_line: line, reach: { reachable: false, reason: 'closed', at: new Date().toISOString() } });
    });
    const info = await ctx.step('reach', async () => {
      const r = await redeemNodePairCode(code + await nestKeyHalf(jwk, code));
      if (r.kind !== 'ok') throw new Error(`redeem answered ${r.kind}`);
      if (r.info.token !== token) throw new Error('the code came back with another node');
      if (r.info.houseLine !== line) throw new Error(`house line read as ${String(r.info.houseLine)}`);
      if (r.info.reach?.reachable !== false || r.info.reach?.reason !== 'closed') throw new Error(`reach read as ${JSON.stringify(r.info.reach)}`);
      if (!nodeReachWarns(r.info)) throw new Error('a line not reached from outside did not warn');
      if (nodeReachWarns({ nodeKind: 'main', houseLine: line, reach: { reachable: true, tls: 'valid' } })) throw new Error('a reached line with a valid certificate warned');
      if (!nodeReachWarns({ nodeKind: 'main' })) throw new Error('a main node without a house line did not warn');
      if (nodeReachWarns({ nodeKind: 'traffic' })) throw new Error('a traffic node warned');
      checkReachBoxes(ctx.signal, r.info);
      return r.info;
    });
    const tmpl = getTemplate('community');
    const sp = await ctx.step('waiting', async () => {
      const house = await newHouseRecord({
        founderId: identity.deviceId, name: 'Testlauf Knoten-Haus', description: '', template: 'community',
        color: tmpl.gradient, tags: [], features: { ...tmpl.defaultFeatures, publicVisibility: false },
      });
      if (!keepPendingHouse({ space: house, startedAt: Date.now() })) throw new Error('the unfinished house was not kept');
      try {
        if (!pendingHouse(house.id)) throw new Error('the unfinished house does not read back');
        if (loadSpaces().some((x) => x.id === house.id)) throw new Error('the house stands in the house list before its server confirmed');
      } catch (e) {
        dropPendingHouse(house.id);
        throw e;
      }
      return house;
    });
    let anchoredHere = false;
    try {
      await ctx.step('claim', async () => {
        const anchored = await initSpaceSubscription(sp.id, identity.deviceId, auth, sp.name, { anchoredBefore: false });
        if (!anchored.ok) throw new Error(`our server took no founder anchor (${anchored.reason})`);
        anchoredHere = true;
        markPendingAnchored(sp.id);
        const c = await claimSpaceNode({ token: info.token, space_id: sp.id, claimed_by: identity.deviceId, signingKey: getSigningKey(identity), scoped_rooms: [], label: 'Testlauf' });
        if (!c.ok) throw new Error(`the proposal was refused (${c.error ?? 'no reason'})`);
        const list = await readSpaceNodes(sp.id, identity.deviceId, getSigningKey(identity), identity.publicKeyJwk);
        if (list?.some((n) => n.status === 'active')) throw new Error('a node stands in the house before it confirmed');
      });
      await ctx.step('confirm', async () => {
        const ts = Date.now();
        const c = await post('/space-node/confirm', { token, space_id: sp.id, signature: await nodeSign(`confirm|${token}|${sp.id}|${ts}`), timestamp: ts, kind: 'main' });
        const node = c.json?.node as { space_id?: string } | undefined;
        if (!c.ok || !node) throw new Error(`confirm HTTP ${c.status} ${String(c.json?.error ?? '')}`);
        if (node.space_id !== sp.id) throw new Error('our server named another house');
      });
      await ctx.step('founded', async () => {
        const node = await waitForPairedNode(
          () => readSpaceNodes(sp.id, identity.deviceId, getSigningKey(identity), identity.publicKeyJwk),
          jwk, { timeoutMs: 30_000 },
        );
        if (!node) throw new Error('the house list never named the confirmed node');
        if (node.scoped_rooms.length) throw new Error('the node came back with rooms — a founding node is house-wide');
        dropPendingHouse(sp.id);
        if (pendingHouse(sp.id)) throw new Error('the unfinished house stayed after the founding');
      });
    } finally {
      dropPendingHouse(sp.id);
      if (!anchoredHere) ctx.skip('gone', 'the test house never stood at our server');
      else await ctx.step('gone', async () => {
        const out = await purgeSpaceOnServer(sp.id, identity.deviceId, auth);
        if (out !== 'done') throw new Error(`our server did not take the test house off (${out})`);
      });
    }
  },
});
