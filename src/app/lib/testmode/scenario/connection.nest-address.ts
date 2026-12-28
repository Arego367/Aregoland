import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { openPairAddr, readNestHomeAddr } from '@/app/lib/nest-pairing';
import { cleanEndpoints } from '@/app/lib/nest/nest-endpoints-sync';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6264 (card 10 10.61, 10.88): the Nest's address is stored by the app, not
 * typed. `open`: the address a Nest seals into its pairing ack (daemon
 * `sealPairAddr`: HKDF-SHA-256 over the ack number, AES-GCM) opens with that
 * number and with no other. `form`: only a home-network name, a private
 * IPv4 and a port count as an address (a public IP alone or no port: none).
 * `clean`: an own Nest's internet address („Adresse im Internet“) survives
 * the list's cleaning on the way to a sister device; on a guest place or
 * without http(s) it is dropped. `own`: with an own Nest entered, its entry
 * carries the Nest's id (what the line needs); skipped without one.
 */
export default scenarioOf({
  id: 'connection.nest-address',
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const seal = async (nonce: Uint8Array, addr: unknown) => {
      const ikm = await crypto.subtle.importKey('raw', nonce as BufferSource, 'HKDF', false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode('aregoland/nest-pair-addr/v1') },
        ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt'],
      );
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(addr))));
      const out = new Uint8Array(12 + ct.length);
      out.set(iv, 0);
      out.set(ct, 12);
      return b64url(out);
    };
    await ctx.step('open', async () => {
      const nonce = crypto.getRandomValues(new Uint8Array(32));
      const sealed = await seal(nonce, { name: 'al-nest-2.local', ip: '192.168.1.20', port: 8765 });
      const got = await openPairAddr(b64url(nonce), sealed);
      if (!got || got.name !== 'al-nest-2.local' || got.ip !== '192.168.1.20' || got.port !== 8765) throw new Error('die versiegelte Adresse öffnete nicht genau so, wie das Nest sie schickte');
      if (await openPairAddr(b64url(crypto.getRandomValues(new Uint8Array(32))), sealed)) throw new Error('die Adresse öffnete mit einer fremden Zahl');
    });
    await ctx.step('form', async () => {
      if (readNestHomeAddr({ name: null, ip: '8.8.8.8', port: 8765 })) throw new Error('eine öffentliche IP allein galt als Heimnetz-Adresse');
      if (readNestHomeAddr({ name: 'al-nest.local', ip: null, port: 0 })) throw new Error('eine Adresse ohne Port galt');
      if (readNestHomeAddr({ name: 'al-nest.local', ip: null, port: 8765 })?.name !== 'al-nest.local') throw new Error('der Heimnetz-Name galt nicht');
    });
    await ctx.step('clean', async () => {
      const list = cleanEndpoints([
        { url: 'http://al-nest.local:8765', deviceId: 'testlauf-a', netUrl: 'https://nest.example.com' },
        { url: 'https://gast.example.com', deviceId: 'testlauf-b', guest: true, placeId: 'p1', ownerName: 'Testlauf', netUrl: 'https://x.example.com' },
        { url: 'http://192.168.1.30:8765', deviceId: 'testlauf-c', netUrl: 'ftp://nest.example.com' },
      ]);
      if (!list || list.length !== 3) throw new Error('die Liste kam nicht ganz durch');
      if (list[0].netUrl !== 'https://nest.example.com') throw new Error('die Adresse im Internet ging auf dem Weg verloren');
      if (list[1].netUrl !== undefined) throw new Error('ein Gast-Platz behielt eine Adresse im Internet');
      if (list[2].netUrl !== undefined) throw new Error('eine Adresse ohne http(s) blieb stehen');
    });
    const transport = getNestByteTransport();
    const own = transport.getEndpoints().filter((e) => !e.guest);
    if (!own.length) {
      ctx.skip('own', 'no own Nest entered on this device');
      return;
    }
    // 6264x: an own entry stays without its Nest id until that Nest answers its
    // settings (bindUnboundEndpoints binds it then) — an entry whose Nest does
    // not answer or does not let this device in is unbound by right. So ask
    // each unbound one first: red only when it answers and still stays unbound.
    const unbound = own.filter((e) => !e.deviceId);
    const states: string[] = [];
    for (const e of unbound) {
      const r = await transport.fetchNestSettingsState(e.url, { force: true });
      states.push(r.kind);
    }
    const stillUnbound = () => transport.getEndpoints().filter((e) => !e.guest && !e.deviceId && unbound.some((u) => u.url === e.url));
    if (unbound.length && states.every((k) => k !== 'ok')) {
      ctx.skip('own', `own Nest entry without id whose Nest does not answer here (${states.join(', ')})`);
      return;
    }
    await ctx.step('own', async () => {
      const left = stillUnbound().filter((e) => states[unbound.findIndex((u) => u.url === e.url)] === 'ok');
      if (left.length) throw new Error('ein eigenes Nest antwortet, bleibt aber ohne seine Kennung in der Liste');
    });
  },
});
