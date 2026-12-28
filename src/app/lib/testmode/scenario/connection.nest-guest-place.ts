import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { nestFetch } from '@/app/lib/nest/nest-auth';
import { getAccountSecret } from '@/app/auth/account-secret';
import { deriveNestByteMaterial } from '@/app/lib/nest/nest-byte-crypto';
import { deriveDeviceIdFromJwk, verifyAnyIdentitySignature } from '@/app/auth/crypto';
import { getEudiHash, loadIdentity, requiresTouchToSign, signStorageVoucher } from '@/app/auth/identity';
import { sameDeviceId, contactNests } from '@/app/lib/nest/nest-card';
import { claimOverContactLine } from '@/app/lib/nest/nest-contact-line';

/**
 * 5672 (card 10 10.79): the Nest pads every kept mail row and body to a size
 * bucket (1, 4, 16, 64 KiB, then multiples of 64 KiB) so its host learns no
 * exact size; this device must read them as before. In memory only — no Nest.
 * `row`: a row sealed to a mail key with the Nest's padding (spaces after the
 * JSON, the sealed text exactly 1 KiB) opens with this device's own opener to
 * exactly the item. `plan`: the core's fetch plan of a body whose file lies
 * padded asks only the sealed bytes the row names, not the bucket. `open`: the
 * padded body cut at its sealed end opens to the very bytes; read to the end
 * of the file it does not open (so reading only that far is what holds).
 */
/**
 * 5670 (card 10 10.77, 10.75): a guest place on a Nest. `voucher`: this
 * device's voucher for a storage link (5670b) — signed over
 * `<this id>identity_link_storage<place id><hash><ts>`, it holds for that place
 * id and no other (in memory; a key that asks for a touch signs nothing here).
 * `open`: on a Nest entered here and reachable now (1.48 or newer), the owner's
 * door opens a place — the answer opens only with this account's byte key and
 * names a tag, a one-time claim and the place's OWN device id that its key
 * makes. `withdraw`: the invitation, not claimed, is withdrawn at once (gone:
 * a second withdraw finds nothing). No Nest, an older one, or one with no
 * room for a guest now: only `voucher`.
 * `line` (6267, 10.77 „Claiming over the owner's Nest line"): a claim handed
 * over a contact's Nest line (the card this device holds) under a tag no
 * invitation carries comes back over the line as the claim door's 401 — so
 * the head reached the Nest's claim (Nest 1.95+), not its mailbox. A contact
 * Nest whose line does not open, or one before 1.95 (it refuses the head as a
 * mail), is passed over; no contact Nest with a line: nothing to check.
 */
export default scenarioOf({
  id: 'connection.nest-guest-place',
  texts: {
    title: 'Gast-Platz im Nest öffnen und zurückziehen',
    steps: {
      voucher: 'Gutschein für den Speicher-Link gilt nur für diesen Platz',
      line: 'Anspruch über die Nest-Leitung eines Kontakts erreicht die Platz-Tür',
      open: 'Nest öffnet einen Platz mit eigener Identität',
      withdraw: 'Einladung zurückgezogen, Platz ist weg',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    const self = loadIdentity();
    const eudiHash = getEudiHash();
    await ctx.step('voucher', async () => {
      if (!self || !eudiHash) throw new Error('dieses Gerät hat keine Identität oder keinen Konto-Anker');
      if (requiresTouchToSign(self)) return;
      const placeKey = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
      const placeId = await deriveDeviceIdFromJwk(await crypto.subtle.exportKey('jwk', placeKey.publicKey));
      const v = await signStorageVoucher(self, placeId, eudiHash);
      if (v.device_id !== self.deviceId) throw new Error(`der Gutschein nennt ${v.device_id} statt dieses Geräts`);
      const said = (id: string) => self.deviceId + 'identity_link_storage' + id + eudiHash + v.timestamp;
      if (!(await verifyAnyIdentitySignature(v.public_key_jwk, v.signature, said(placeId)))) throw new Error('der Gutschein prüft nicht gegen den eigenen Schlüssel');
      if (await verifyAnyIdentitySignature(v.public_key_jwk, v.signature, said(`${placeId}X`))) throw new Error('der Gutschein gilt auch für ein anderes Gerät');
    });
    await ctx.step('line', async () => {
      const nests = contactNests().map(([, n]) => n).filter((n) => !!n.line).slice(0, 2);
      const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      // 6267f: the outcome as figures — proved (1) or passed over, and why — so a
      // green row tells a proof from „nothing to check".
      const seen = { lineNests: nests.length, lineProved: 0, lineNotOpen: 0, lineRefused: 0, lineNoAnswer: 0 };
      try {
        for (const n of nests) {
          // A tag of the Nest's form that no invitation carries, a body no claim key opens.
          const tag = b64u(crypto.getRandomValues(new Uint8Array(18)));
          let why = '';
          const got = await claimOverContactLine(n.nestId, tag, crypto.getRandomValues(new Uint8Array(64)), { openWaitMs: 20_000, why: (w) => { why = w; } });
          if (!got) {
            // no-line/timeout = the line did not open; another reason = the Nest refused the head (before 1.95: a mail).
            if (why === 'no-line' || why === 'timeout') seen.lineNotOpen += 1;
            else if (why === 'no-claim-answer') seen.lineNoAnswer += 1;
            else seen.lineRefused += 1;
            continue;
          }
          let answer: { error?: unknown } | null = null;
          try { answer = JSON.parse(new TextDecoder().decode(got.body)) as { error?: unknown }; } catch { answer = null; }
          if (got.status !== 401 || answer?.error !== 'unauthorized') throw new Error(`eine fremde Marke über die Leitung bekommt ${got.status} ${JSON.stringify(answer)} statt 401`);
          seen.lineProved = 1;
          return;
        }
      } finally {
        ctx.figures?.(seen);
      }
    });
    const secret = getAccountSecret();
    const endpoints = getNestByteTransport().getEndpoints();
    if (!secret || !eudiHash || !endpoints.length) return;
    const mat = await deriveNestByteMaterial(eudiHash, secret);
    // 6116bo: a body (and the place's answer) through the piece option — plain
    // inside the envelope v2; a Nest without the byte key (1.96) takes no other.
    const call = (url: string, method: string, body: unknown = null) => nestFetch(url, {
      method,
      headers: body == null ? {} : { 'Content-Type': 'application/octet-stream' },
      body: body == null ? undefined : new TextEncoder().encode(JSON.stringify(body)) as BodyInit,
      signal: AbortSignal.timeout(15_000),
    }, mat.authToken, body == null ? {} : { plain: true });
    let opened: { base: string; id: string } | null = null;
    await ctx.step('open', async () => {
      for (const ep of endpoints) {
        const base = ep.url.replace(/\/+$/, '');
        let res: Response;
        try { res = await call(`${base}/nest/places`, 'POST', { name: 'Testlauf' }); } catch { continue; } // not reachable now
        if (res.status === 404 || res.status === 405) continue; // a Nest before 1.48
        if (res.status === 403 || res.status === 409) {
          const e = await res.json().catch(() => null) as { error?: string } | null;
          // 6600 (10.81): a guest place of mine (a stand-in since 6590) opens no place — leaving or not.
          if (e?.error === 'owner_only' || e?.error === 'place_leaving') continue;
          if (e?.error === 'full' || e?.error === 'over_limit' || e?.error === 'no_limit' || e?.error === 'no_own_disk') continue; // no room for a guest now (6221: over_limit = the shares already given out leave too little)
          throw new Error(`das Nest verweigert den Platz: ${e?.error ?? res.status}`);
        }
        if (!res.ok) throw new Error(`das Nest antwortet ${res.status} auf „Platz öffnen" (${base})`);
        const plain = new Uint8Array(await res.arrayBuffer());
        const p = (JSON.parse(new TextDecoder().decode(plain)) as { place?: { id?: string; tag?: string; claim?: string; deviceId?: string; publicKeyJwk?: JsonWebKey; until?: number } }).place;
        if (!p?.id) throw new Error('die Antwort nennt keinen Platz');
        opened = { base, id: p.id };
        if (!/^[A-Za-z0-9_-]{24}$/.test(p.tag ?? '')) throw new Error(`die Marke des Platzes sieht falsch aus: ${p.tag}`);
        if (!/^[A-Za-z0-9_-]{43}$/.test(p.claim ?? '')) throw new Error('das Einmal-Geheimnis sieht falsch aus');
        // The Nest writes the id as `AC-XXXX-…`, the app as bare hex: one id in two forms.
        if (!p.publicKeyJwk || !p.deviceId || !sameDeviceId(await deriveDeviceIdFromJwk(p.publicKeyJwk), p.deviceId)) throw new Error('die Geräte-ID des Platzes kommt nicht aus seinem Schlüssel');
        if (ep.deviceId && sameDeviceId(p.deviceId, ep.deviceId)) throw new Error('der Platz trägt die Identität des Nests selbst');
        const left = (p.until ?? 0) - Date.now();
        // 5736: 7 days from Nest 1.58; a Nest not yet updated still answers 24 h.
        const near = (h: number) => Math.abs(left - h * 3600_000) <= 3600_000;
        if (!near(7 * 24) && !near(24)) throw new Error(`die Einladung gilt ${Math.round(left / 60_000)} min statt 7 Tagen`);
        return;
      }
    });
    if (!opened) return;
    const { base, id } = opened;
    await ctx.step('withdraw', async () => {
      const first = await call(`${base}/nest/places/${encodeURIComponent(id)}`, 'DELETE');
      if (first.status !== 200) throw new Error(`Zurückziehen antwortet ${first.status}`);
      const again = await call(`${base}/nest/places/${encodeURIComponent(id)}`, 'DELETE');
      if (again.status !== 404) throw new Error(`der Platz steht nach dem Zurückziehen noch (${again.status})`);
    });
  },
});
