import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 5582 (card 6.73 „The house line address list"): a member takes a node's
 * house line address only when the node key the house's grant names signed
 * exactly it. There is no test node rig (Aras 3299at), so this device plays
 * the node with a throwaway key: its own account key grants that key for a
 * made-up house in memory (never stored, never sent), the throwaway key signs
 * `canonicalNodeHouseLineString(node, url)` as daemon/ws-client.js does, and
 * the core's `verifyNodeHouseLines` must give back exactly that address. The
 * same signature under a swapped address, and the address signed by another
 * key, must give no line. Nothing leaves the device.
 */
export default scenarioOf({
  id: 'connection.house-line-check',
  timeoutMs: 20_000,
  async run(ctx) {
    const { createNodeGrant } = await import('@/app/lib/node-grant');
    const { canonicalNodeHouseLineString, verifyNodeHouseLines } = await import('@/app/lib/node-olm-bundle');
    const me = loadIdentity();
    if (!me?.deviceId) throw new Error('this device has no identity');
    if (requiresTouchToSign(me)) {
      for (const name of ['sign', 'check', 'forged']) ctx.skip(name, 'this identity signs only with a touch — no grant without one');
      return;
    }
    const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
    const nodeKey = async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
      return { jwk: { kty: full.kty, crv: full.crv, x: full.x, y: full.y }, privateKey: pair.privateKey };
    };
    const signWith = async (key: CryptoKey, data: string) => {
      const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
      return btoa(String.fromCharCode(...new Uint8Array(sig)));
    };
    const spaceId = `testlauf-hauslinie-${newNonce()}`;
    const nodeId = `node-${hex(12)}`;
    const url = `wss://testlauf-${hex(6)}.example:8443`;
    const node = await nodeKey();
    const { space, sig } = await ctx.step('sign', async () => {
      const grant = await createNodeGrant({ spaceId, founderId: me.deviceId, nodeId, nodeKeyJwk: node.jwk, active: true, allowTouch: false });
      if (!grant) throw new Error('this device signed no house grant for the node key (no account key or certificate?)');
      if (grant.node_id !== nodeId || grant.node_key_jwk.x !== node.jwk.x) throw new Error('the grant names another node or key');
      return { space: { id: spaceId, founderId: me.deviceId, nodeGrants: [grant] }, sig: await signWith(node.privateKey, canonicalNodeHouseLineString(nodeId, url)) };
    });
    await ctx.step('check', async () => {
      const lines = verifyNodeHouseLines(space, [{ id: nodeId, house_line: { url, sig } }]);
      if (lines.length !== 1 || lines[0].nodeId !== nodeId || lines[0].url !== url) throw new Error(`the signed address gave ${JSON.stringify(lines)}`);
    });
    await ctx.step('forged', async () => {
      const swapped = verifyNodeHouseLines(space, [{ id: nodeId, house_line: { url: `wss://testlauf-${hex(6)}.example:8443`, sig } }]);
      if (swapped.length) throw new Error(`a swapped address under the node's signature was taken: ${JSON.stringify(swapped)}`);
      const other = await nodeKey();
      const foreign = verifyNodeHouseLines(space, [{ id: nodeId, house_line: { url, sig: await signWith(other.privateKey, canonicalNodeHouseLineString(nodeId, url)) } }]);
      if (foreign.length) throw new Error(`an address signed by another key was taken: ${JSON.stringify(foreign)}`);
    });
  },
});
