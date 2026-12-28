import { decryptFromSender } from '@/app/lib/cross-owner-crypto';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { signData } from '@/app/auth/crypto';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { nestMailSignedData } from '@/app/lib/nest/nest-mail-send';
import { httpProbe } from '@/app/lib/testmode/virtual-accounts';
import { newNonce } from '@/app/lib/testmode/peer';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 6595 (card 4 4.132, 4.68; Aras 6583o): the relay mailbox for people without
 * a Nest, played against the real relay with this device as its own
 * recipient — a made-up item, signed like a relay mail for this device, laid
 * sealed (`depositRelayMail`), named by HEAD, opened with this device's proof,
 * taken, opened and its signature checked (a changed one refused), a wrong
 * proof refused, and the box empty again after the delete. 6826: several small
 * parcels one after the other, together above the 64 KiB a browser allows
 * `keepalive` sends in flight (`many`), and one whose requests fail at first is
 * laid again by the app itself (`again`). `restart`: a parcel whose deposit
 * failed is on the device after this run forgot it, as after a closed app, and
 * the start's way lays it; one whose message no longer waits in the queue is
 * deleted there and never laid. Nothing is filed
 * into a chat; the parcel is gone at the end. The two-device half (a sender
 * whose app ends right after sending, the recipient's named notice and its
 * tap) is the checklist's P358.
 */
export default scenarioOf({
  id: 'connection.relay-mailbox',
  texts: {
    title: 'Das Relay-Postfach hält eine Sendung für Menschen ohne Nest',
    steps: {
      deposit: 'Eine versiegelte Sendung liegt im Postfach dieses Geräts auf dem Relay',
      many: 'Mehrere Sendungen kurz nacheinander, zusammen über 64 KB, liegen alle im Postfach',
      again: 'Eine Ablage, deren Anfrage scheitert, wird von selbst wiederholt und liegt dann im Postfach',
      restart: 'Nach einem Neustart wird eine gescheiterte Ablage nachgeholt, solange ihre Nachricht noch wartet; sonst wird sie verworfen',
      refuse: 'Ein falscher Nachweis öffnet das Postfach nicht',
      take: 'Der eigene Nachweis öffnet es, die Sendung kommt, öffnet sich und ihre Unterschrift hält; eine veränderte nicht',
      empty: 'Nach dem Löschen ist das Postfach leer',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    const rm = await import('@/app/lib/relay-mailbox');
    const { getOpeningKey, getOwnSealingKey } = await import('@/app/lib/device-seal-key');
    const { nestMailItemHolds } = await import('@/app/lib/nest/nest-mail-take');
    const identity = loadIdentity();
    if (!identity?.deviceId) throw new Error('no identity on this device');
    const me = identity.deviceId;
    const opening = getOpeningKey(identity);
    const seal = await getOwnSealingKey(identity);
    if (!opening?.d || !seal?.x || !seal?.y) throw new Error('this device has no opening key');
    const box = await rm.relayBoxOf(seal);
    /** One made-up send, signed like a relay mail for this device; `pad` = extra payload characters. */
    const mailOf = async (pad = 0) => {
      const mailId = `testlauf-${newNonce()}`;
      const id = await rm.relayParcelIdOf(mailId);
      const inner = JSON.stringify({ tag: 'testlauf:relay-mailbox', payload: mailId + 'x'.repeat(pad) });
      const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(inner))), (b) => b.toString(16).padStart(2, '0')).join('');
      const sig = await signData(getSigningKey(identity), nestMailSignedData(me, me, mailId, sha));
      const { kty, crv, x, y } = identity.publicKeyJwk;
      const item = { id: mailId, from: me, jwk: { kty, crv, x, y }, inner, sig, to: me, kind: 'testlauf:relay-mailbox', at: new Date().toISOString() };
      return { mailId, id, inner, item };
    };
    const { mailId, id, inner, item } = await mailOf();
    const boxUrl = (parcel: string) => `${rm.RELAY_MAILBOX_URL}/box/${box}/${parcel}`;
    const isThere = async (parcel: string) => (await fetch(boxUrl(parcel), { method: 'HEAD', cache: 'no-store' })).status;
    /** Lays one; a red names the browser's error and whether this device reaches its server at all. */
    const lay = async (m: { mailId: string; item: typeof item }) => {
      const r = await rm.depositRelayMail({ peerId: me, peerJwk: seal, mailId: m.mailId, item: m.item });
      if (r.result !== 'stored') throw new Error(`the relay answered ${r.result}, not stored (${r.why}); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
    };
    const extra: string[] = [];
    /** Lays one while its requests fail, as without a network. */
    const layBroken = async (m: { mailId: string; id: string; item: typeof item }, receipts?: string[]) => {
      const url = boxUrl(m.id);
      const real = window.fetch;
      let refused = 0;
      const broken: typeof window.fetch = (input, init) => {
        if (init?.method === 'PUT' && String(input) === url) { refused++; return Promise.reject(new TypeError('test: no network')); }
        return real.call(window, input, init);
      };
      window.fetch = broken;
      try {
        const r = await rm.depositRelayMail({ peerId: me, peerJwk: seal, mailId: m.mailId, item: m.item, receipts });
        if (!refused || r.result !== 'error') throw new Error(`the deposit was to fail, it answered ${r.result} (${refused} requests refused)`);
      } finally {
        if (window.fetch === broken) window.fetch = real;
      }
    };
    const parcelUrl = `${rm.RELAY_MAILBOX_URL}/parcel/${id}`;
    const open = async (at: number, proof?: string) => fetch(`${rm.RELAY_MAILBOX_URL}/open`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
      body: JSON.stringify({ box, key: { x: seal.x, y: seal.y }, at, proof: proof ?? await rm.relayOpenProof(opening, box, at) }),
    });
    let token = '';
    try {
      await ctx.step('deposit', async () => {
        await lay({ mailId, item });
        const head = await isThere(id);
        if (head !== 200) throw new Error(`the laid parcel is not there (HEAD ${head})`);
      });
      await ctx.step('many', async () => {
        for (let n = 1; n <= 3; n++) {
          const m = await mailOf(30_000);
          extra.push(m.id);
          try { await lay(m); } catch (e) { throw new Error(`parcel ${n} of 3: ${e instanceof Error ? e.message : String(e)}`); }
        }
      });
      await ctx.step('again', async () => {
        const m = await mailOf();
        extra.push(m.id);
        await layBroken(m);
        // The core's first retry comes after 5 s.
        const until = Date.now() + 25_000;
        while ((await isThere(m.id).catch(() => 0)) !== 200) {
          if (ctx.signal.aborted) throw new Error('aborted');
          if (Date.now() > until) throw new Error(`the failed deposit was not laid again by itself (25 s waited); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
          await new Promise((done) => setTimeout(done, 1_000));
        }
      });
      await ctx.step('restart', async () => {
        const { heldDeposits } = await import('@/app/lib/relay-deposit-store');
        const [stays, gone] = [await mailOf(), await mailOf()];
        extra.push(stays.id, gone.id);
        for (const m of [stays, gone]) {
          await layBroken(m, [m.mailId]);
          rm.forgetDepositInMemory(`${box}|${m.id}`);
        }
        // No age limit: a shorter keep time than the app's would delete this device's own waiting parcels.
        const held = async () => (await heldDeposits(me, Infinity)).map((d) => d.key);
        const before = await held();
        if (![stays, gone].every((m) => before.includes(`${box}|${m.id}`))) throw new Error('a failed deposit is not kept on this device');
        // The scenario's sends are in no queue: only these two are answered here, every other parcel is asked for as at start.
        await rm.layHeldDeposits(async (d) => {
          if (d.key === `${box}|${stays.id}`) return true;
          return rm.depositStillWaits(d);
        });
        const status = await isThere(stays.id);
        if (status !== 200) throw new Error(`the kept deposit was not laid after the restart (HEAD ${status}); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
        if ((await isThere(gone.id)) === 200) throw new Error('a deposit whose message no longer waits was laid');
        const after = await held();
        if ([stays, gone].some((m) => after.includes(`${box}|${m.id}`))) throw new Error('a settled deposit still lies on this device');
      });
      await ctx.step('refuse', async () => {
        const at = Date.now();
        const wrong = await rm.relayOpenProof(opening, box, at + 1);
        const r = await open(at, wrong);
        if (r.status !== 403) throw new Error(`a wrong proof opened the box (${r.status})`);
      });
      await ctx.step('take', async () => {
        const r = await open(Date.now());
        if (!r.ok) throw new Error(`the own proof did not open the box (${r.status})`);
        const body = (await r.json()) as { token: string; parcels: Array<{ id: string }> };
        token = body.token;
        if (!body.parcels.some((p) => p.id === id)) throw new Error('the laid parcel is not listed');
        const got = await fetch(parcelUrl, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (!got.ok) throw new Error(`the parcel did not come (${got.status})`);
        const plain = await decryptFromSender(opening, me, new Blob([await got.arrayBuffer()]));
        const back = JSON.parse(new TextDecoder().decode(plain)) as typeof item;
        if (back.inner !== inner) throw new Error('the opened parcel is not the one laid');
        if (!(await nestMailItemHolds({ ...back, seq: 0 }, me))) throw new Error('the sender signature does not hold for this device');
        if (await nestMailItemHolds({ ...back, seq: 0, inner: `${inner} ` }, me)) throw new Error('a changed parcel still holds');
      });
      await ctx.step('empty', async () => {
        const d = await fetch(parcelUrl, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (d.status !== 204) throw new Error(`the delete answered ${d.status}`);
        const r = await open(Date.now());
        const body = (await r.json()) as { parcels: Array<{ id: string }> };
        if (body.parcels.some((p) => p.id === id)) throw new Error('the parcel is still on the relay after its delete');
      });
    } finally {
      if (!token && extra.length) token = await open(Date.now()).then(async (r) => (r.ok ? ((await r.json()) as { token: string }).token : ''), () => '');
      if (token) {
        for (const parcel of [id, ...extra]) {
          await fetch(`${rm.RELAY_MAILBOX_URL}/parcel/${parcel}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }).catch(() => null);
        }
      }
    }
  },
});
