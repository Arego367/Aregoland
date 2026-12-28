import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { nestFetch, nestSignature2 } from '@/app/lib/nest/nest-auth';
import { forgetSeal2, keepSeal2StandIn, noteSeal2, openV2Answer, sealV2, type Seal2Key } from '@/app/lib/nest/nest-seal2';
import { openStandInRequest, sealStandInAnswer, standInNest, type StandInNest } from '@/app/lib/testmode/nest-v2-standin';
import { getAccountSecret } from '@/app/auth/account-secret';
import { deriveNestByteMaterial } from '@/app/lib/nest/nest-byte-crypto';
import { getEudiHash } from '@/app/auth/identity';
import { heldV3Matches } from '@/app/lib/nest/nest-piece-client';
import { emergencyHashBody, newEmergencyCode } from '@/app/lib/nest/nest-emergency-code';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 5124 (card 10 10.34, 10.63): the sign-in to the own Nest on the wire, against
 * a stand-in Nest at an address this device never met before (a `.invalid`
 * origin; only calls to it are answered here, every other call goes out as
 * usual, and `fetch` is put back at the end). `sign`: its health says nothing
 * of `sig` — as a spoofed answer on the home network would — and still no
 * request carries the account token, only a signature or the sealed envelope.
 * `seal`: a second stand-in says `sig: 1, seal: 1`; the request goes as
 * `POST /nest/sealed` with no route and no `Authorization` line. `kept`: the
 * same Nest now answers its health without `seal` — the request still goes
 * sealed (remembered for good; the health is not even asked).
 * `sign2` (6116d, 10.90): the request also carries the v2 line
 * `X-Nest-Sig2: Nest-Sig2 t=<ms>,s=<128 hex>` (inside the envelope's head,
 * opened here with the stand-in's own v2 key, 6116co: each stand-in has a key
 * pair kept for its `.invalid` address only while the scenario runs), its time now, another path a different
 * signature. `verified`: the own Nest (Nest 1.78 or newer, reachable
 * now) takes a request inside the envelope v2 that carries ONLY the v2 line,
 * and refuses one whose v2 line comes from another token (6116bo: v2, as a
 * Nest 1.96 opens no v1). No own Nest, an older one or none reachable:
 * `verified` is left out.
 * `sealed2` (6116ao, 10.93): the own Nest (Nest 1.78 or newer) names in its
 * health a key that its device id certifies and this account lists as its
 * Nest; a request sealed to it as envelope v2 (only the v2 line inside)
 * answers 200 under the answer key, one sealed to a stranger's key gets 401.
 * `plain2` (6116ba, 10.93): the own Nest (1.81 or newer) says `plain: 1`; its
 * object list asked inside v2 with head `plain: 1` comes as plain JSON;
 * without it never open — 426 from a Nest without the byte key (1.96), the
 * sealed list from one before (6116bo).
 * `power` (6116br, 10.94): „Neu starten" asks the stand-in's power door once,
 * signed, as POST and is taken (202); „Ausschalten" there finds no updater (409).
 * `emergency` (6116i, 10.95): a fresh emergency code reaches the stand-in's
 * door only as a salted PBKDF2 hash (≥ 100 000 rounds) that fits the code;
 * the code itself is nowhere in what went out.
 * `material` (6116bn/6116cb, 10.93): the own Nest (1.86 or newer) names
 * `material` 0|1 in its health; a v2 request without `plain: 1` to a route
 * that never had the byte-key layer (GET /nest/settings) gets 200 either way;
 * to one that has it (GET /nest/objects): gone (0) → 426, there (1) → 200;
 * with `plain: 1` → 200.
 * `refs2` (6116bp, 10.96): the own Nest (1.87 or newer) moves a key asked
 * under a v1 ref to a v2 ref (`v: 2`, `moves`) unchanged; the v1 ref is gone.
 * `held3` (6116bg, 10.93): the own Nest (1.82 or newer) proves holding its
 * smallest sealed object with v3 — the proof verifies against its seal2 key
 * over the hash of the sealed bytes, not over a changed hash.
 */
export default scenarioOf({
  id: 'connection.nest-sign-in',
  texts: {
    title: 'Anmeldung beim Nest ohne Konto-Token',
    steps: {
      sign: 'Fremde Adresse ohne Unterschrift-Angabe: kein Token',
      seal: 'Nest, das versiegelt: nur der Umschlag geht hinaus',
      kept: 'Spätere Antwort ohne Versiegeln: bleibt versiegelt',
      sign2: 'Anfrage trägt die neue Unterschrift (v2), je Weg eine andere',
      power: 'Neu starten fragt die Tür des Nests einmal unterschrieben, Ausschalten ohne Updater wird genannt',
      emergency: 'Notfall-Code: ans Nest geht nur sein Hash mit Salz, nie der Code',
      verified: 'Eigenes Nest nimmt im Umschlag v2 die v2-Unterschrift allein an, eine fremde nicht',
      sealed2: 'Umschlag an den eigenen Schlüssel des Nests: geht durch, an einen fremden nicht',
      plain2: 'Im Umschlag v2 mit plain: 1 kommt die Antwort offen, ohne es nie offen',
      held3: 'Beweis des Haltens v3 passt zum Schlüssel des Nests, zu einem geänderten Hash nicht',
      material: 'Zustand nennt, ob Byte-Schlüssel und Token noch da sind; ohne sie lehnt das Nest nur ab, was den Byte-Schlüssel braucht',
      refs2: 'Ein Kontakt-Schlüssel zieht auf einen Ref v2 um und bleibt gleich; der alte Ref ist weg',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const run = Math.random().toString(36).slice(2, 10);
    const token = `testlauf-token-${run}`;
    const plainNest = `https://nest-testlauf-${run}.invalid`;
    // The sealing one is fixed: remembered for good, it must not grow the list each round.
    const sealNest = 'https://nest-testlauf-sealed.invalid';
    type Seen = { url: string; method: string; auth: string; sig2: string; body: string; raw: Uint8Array | null };
    const seen: Seen[] = [];
    // 6116co: every inner request the stand-ins opened (sign2 reads its v2 line there).
    const inners: Seen[] = [];
    const doors = new Map<string, StandInNest>([
      [plainNest, await standInNest('AC-STANDIN-PLAIN')],
      [sealNest, await standInNest('AC-STANDIN-SEALED')],
    ]);
    for (const [origin, d] of doors) {
      if (!keepSeal2StandIn(origin, d.key)) throw new Error(`der Platzhalter ${origin} nimmt keinen Schlüssel`);
    }
    let sealHealth = '{"ok":true,"sig":1,"seal":1}';
    const realFetch = globalThis.fetch;
    // 6116br: the power door — a restart is taken, a shutdown finds no updater.
    // 6116i: the emergency-code door keeps the hash an hour.
    const doorAnswer = (path: string): { status: number; body: string } | null => {
      if (path === '/nest/power/restart') return { status: 202, body: '{"ok":true,"action":"restart"}' };
      if (path === '/nest/power/shutdown') return { status: 409, body: '{"ok":false,"error":"no_updater"}' };
      if (path === '/nest/emergency-code') return { status: 200, body: JSON.stringify({ ok: true, until: new Date(Date.now() + 3_600_000).toISOString() }) };
      return null;
    };
    // The account's own token (power and emergency go with it), known before those steps.
    let ownToken: string | null = null;
    const standIn: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const origin = (() => { try { return new URL(url).origin; } catch { return ''; } })();
      if (origin !== plainNest && origin !== sealNest) return realFetch(input, init);
      const headers = new Headers(init?.headers);
      const raw = init?.body;
      const body = typeof raw === 'string' ? raw : raw instanceof Uint8Array ? new TextDecoder('latin1').decode(raw) : '';
      seen.push({ url, method: (init?.method ?? 'GET').toUpperCase(), auth: headers.get('authorization') ?? '', sig2: headers.get('x-nest-sig2') ?? '', body, raw: raw instanceof Uint8Array ? raw : null });
      if (url.endsWith('/nest/health')) return new Response(origin === sealNest ? sealHealth : '{"ok":true}', { status: 200 });
      // 6208: since 5130 the power and emergency doors are asked inside the
      // envelope too — opened here (test token or the account's), noted as
      // the inner request and answered sealed back like the Nest does.
      // 6116co: the stand-in opens the envelope v2 with its own key, as a Nest 1.96 does.
      const door2 = doors.get(origin);
      const inner = door2 && url.endsWith('/nest/sealed') && raw instanceof Uint8Array ? await openStandInRequest(door2, raw) : null;
      if (inner) {
        const path = typeof inner.head.path === 'string' ? inner.head.path : '';
        const h = (inner.head.headers ?? {}) as Record<string, unknown>;
        const text = (k: string) => (typeof h[k] === 'string' ? h[k] as string : '');
        const one: Seen = { url: `${origin}${path}`, method: String(inner.head.method ?? 'GET').toUpperCase(), auth: text('authorization'), sig2: text('x-nest-sig2'), body: new TextDecoder('latin1').decode(inner.body), raw: inner.body };
        inners.push(one);
        const door = doorAnswer(path);
        if (door) seen.push(one);
        const out = door ?? { status: 200, body: '{}' };
        const answer = await sealStandInAnswer(inner.answerKey, { id: inner.head.id, status: out.status, headers: { 'content-type': 'application/json' } }, new TextEncoder().encode(out.body));
        return new Response(answer as BlobPart as BodyInit, { status: 200 });
      }
      // 401 without a known error: no clock repeat, no hand-over — the answer is enough.
      if (url.endsWith('/nest/sealed')) return new Response('{}', { status: 401 });
      const door = doorAnswer(new URL(url).pathname);
      if (door) return new Response(door.body, { status: door.status });
      return new Response('{}', { status: 200 });
    };
    const leaks = (list: Seen[]) => list.filter((c) => c.auth.includes(token) || c.auth.startsWith('Bearer') || c.url.includes(token) || c.body.includes(token));
    globalThis.fetch = standIn;
    try {
      await ctx.step('sign', async () => {
        seen.length = 0;
        await nestFetch(`${plainNest}/nest/settings`, {}, token);
        const asked = seen.filter((c) => !c.url.endsWith('/nest/health'));
        if (asked.length === 0) throw new Error('die Anfrage ging nicht hinaus');
        if (leaks(seen).length > 0) throw new Error(`das Konto-Token ging hinaus: ${JSON.stringify(leaks(seen).map((c) => c.url))}`);
        for (const c of asked) {
          if (!c.url.endsWith('/nest/sealed') && !c.auth.startsWith('Nest-Sig ')) throw new Error(`weder unterschrieben noch versiegelt: ${c.url} (${c.auth || 'ohne Anmeldung'})`);
        }
      });
      const sealedOnly = (label: string) => {
        const asked = seen.filter((c) => !c.url.endsWith('/nest/health'));
        if (asked.length === 0) throw new Error(`${label}: die Anfrage ging nicht hinaus`);
        if (leaks(seen).length > 0) throw new Error(`${label}: das Konto-Token ging hinaus`);
        for (const c of asked) {
          if (!c.url.endsWith('/nest/sealed') || c.method !== 'POST') throw new Error(`${label}: offen gesendet: ${c.method} ${c.url}`);
          if (c.auth) throw new Error(`${label}: der Umschlag trägt eine Anmeldung`);
          if (c.body.includes('/nest/settings')) throw new Error(`${label}: der Weg steht lesbar im Umschlag`);
        }
      };
      await ctx.step('seal', async () => {
        seen.length = 0;
        await nestFetch(`${sealNest}/nest/settings`, {}, token);
        sealedOnly('versiegeln');
      });
      await ctx.step('kept', async () => {
        seen.length = 0;
        sealHealth = '{"ok":true}';
        await nestFetch(`${sealNest}/nest/settings`, {}, token);
        sealedOnly('später ohne seal');
      });
      await ctx.step('sign2', async () => {
        // 6151: since 5130 every request goes sealed — the v2 line rides in the envelope's head.
        const sigOf = async (path: string) => {
          seen.length = 0;
          inners.length = 0;
          await nestFetch(`${plainNest}${path}`, {}, token);
          for (const c of [...seen, ...inners]) {
            if (c.url.endsWith(path)) return c.sig2;
          }
          throw new Error(`die Anfrage ${path} ging nicht hinaus`);
        };
        const a = await sigOf('/nest/settings');
        const m = /^Nest-Sig2 t=(\d+),s=([0-9a-f]{128})$/.exec(a);
        if (!m) throw new Error(`keine v2-Unterschrift: „${a}“`);
        if (Math.abs(Number(m[1]) - Date.now()) > 60_000) throw new Error(`die v2-Zeit ${m[1]} ist nicht jetzt`);
        const b = await sigOf('/nest/places');
        if (b.split('s=')[1] === m[2]) throw new Error('ein anderer Weg trägt dieselbe v2-Unterschrift');
      });
      // 6116br (10.94): „Neu starten" / „Ausschalten" ask the Nest's power door,
      // signed, as POST — here a stand-in, nothing reboots. Needs the account's Nest material.
      if (getAccountSecret() && getEudiHash()) {
        ownToken = (await deriveNestByteMaterial(getEudiHash()!, getAccountSecret()!)).authToken;
        await ctx.step('power', async () => {
          seen.length = 0;
          const restart = await getNestByteTransport().requestNestPower(plainNest, 'restart');
          if (restart !== 'ok') throw new Error(`Neu starten kam nicht an (${restart})`);
          const asked = seen.filter((c) => c.url.endsWith('/nest/power/restart'));
          if (asked.length !== 1 || asked[0].method !== 'POST') throw new Error(`die Tür wurde nicht genau einmal per POST gefragt (${JSON.stringify(seen.map((c) => `${c.method} ${c.url}`))})`);
          if (!asked[0].auth.startsWith('Nest-Sig ') && !asked[0].sig2) throw new Error('die Anfrage war nicht unterschrieben');
          if (seen.some((c) => c.auth.startsWith('Bearer'))) throw new Error('ein Bearer ging hinaus');
          const shutdown = await getNestByteTransport().requestNestPower(plainNest, 'shutdown');
          if (shutdown !== 'no_updater') throw new Error(`Ausschalten ohne Updater hieß nicht no_updater (${shutdown})`);
        });
        // 6116i (10.95): the emergency code — only its salted hash goes to the Nest, never the code.
        await ctx.step('emergency', async () => {
          seen.length = 0;
          const code = newEmergencyCode();
          if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{8}$/.test(code)) throw new Error(`der Code hat nicht die Form (${code})`);
          const r = await getNestByteTransport().requestNestEmergencyCode(plainNest, await emergencyHashBody(code));
          if (typeof r !== 'object') throw new Error(`der Code kam nicht an (${r})`);
          const asked = seen.filter((c) => c.url.endsWith('/nest/emergency-code'));
          if (asked.length !== 1 || asked[0].method !== 'POST') throw new Error('die Tür wurde nicht genau einmal per POST gefragt');
          if (seen.some((c) => c.url.includes(code) || c.body.includes(code))) throw new Error('der Code selbst ging hinaus');
          // 6116co: plain inside the envelope v2 (head plain: 1) — the envelope alone hides it.
          const opened = asked[0].raw;
          const body = (() => { try { return opened ? JSON.parse(new TextDecoder().decode(opened)) as { salt?: string; hash?: string; iterations?: number } : null; } catch { return null; } })();
          if (!body?.salt || !body.hash || !body.iterations) throw new Error('im Umschlag stand kein Hash mit Salz');
          if (body.iterations < 100_000) throw new Error(`zu wenige Runden (${body.iterations})`);
          if (JSON.stringify(body).includes(code)) throw new Error('der Code stand im Umschlag');
          const salt = Uint8Array.from(atob(body.salt.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (body.salt.length % 4)) % 4)), (ch) => ch.charCodeAt(0));
          const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(code) as BufferSource, 'PBKDF2', false, ['deriveBits']);
          const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: body.iterations }, key, 256);
          const want = Array.from(new Uint8Array(bits), (x) => x.toString(16).padStart(2, '0')).join('');
          if (want !== body.hash) throw new Error('der Hash passt nicht zum Code');
        });
      }
    } finally {
      if (globalThis.fetch === standIn) globalThis.fetch = realFetch;
      for (const origin of doors.keys()) forgetSeal2(origin);
    }
    // 10.90: the own Nest takes the v2 line alone.
    const secret = getAccountSecret();
    const eudiHash = getEudiHash();
    const own = getNestByteTransport().getEndpoints().filter((e) => !e.guest);
    if (!secret || !eudiHash || !own.length) return;
    const mat = await deriveNestByteMaterial(eudiHash, secret);
    // 6116bo: inside the envelope v2 (the Nest 1.96 opens no v1), sealed to the
    // own Nest's checked key — the inner request carries only the v2 line.
    const inner = async (base: string, nest2: Seal2Key, sig2: string): Promise<number | null> => {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
      const v2 = await sealV2(nest2, { v: 2, id, method: 'GET', path: '/nest/settings', headers: { 'x-nest-sig2': sig2 } }, new Uint8Array(0));
      let res: Response;
      try {
        res = await fetch(`${base}/nest/sealed`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: v2.sealed as BlobPart as BodyInit, signal: AbortSignal.timeout(15_000) });
      } catch { return null; }
      if (res.status !== 200) throw new Error(`der Umschlag öffnete nicht (${res.status})`);
      const opened = await openV2Answer(v2.answerKey, new Uint8Array(await res.arrayBuffer()));
      if (!opened) throw new Error('die Antwort des Nests öffnet nicht');
      return Number(opened.head.status);
    };
    let base = '';
    let baseHealth: { version?: string; seal2?: unknown } | null = null;
    const atLeast = (v: string | undefined, want: number) => {
      const [maj, min] = String(v ?? '').split('.').map(Number);
      return maj > 1 || (maj === 1 && min >= want);
    };
    for (const ep of own) {
      const b = ep.url.replace(/\/+$/, '');
      const health = await fetch(`${b}/nest/health`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json() as Promise<{ version?: string; seal2?: unknown }>).catch(() => null);
      if (atLeast(health?.version, 78)) { base = b; baseHealth = health; break; }
    }
    if (!base) return;
    await ctx.step('verified', async () => {
      const nest2 = await noteSeal2(new URL(base).origin, baseHealth);
      if (!nest2) throw new Error('das Nest nennt keinen passenden Schlüssel');
      const good = await inner(base, nest2, await nestSignature2(mat.authToken, 'GET', `${base}/nest/settings`));
      if (good === null) throw new Error('das eigene Nest ist nicht erreichbar');
      if (good !== 200) throw new Error(`das Nest nahm die v2-Unterschrift allein nicht an (${good})`);
      const bad = await inner(base, nest2, await nestSignature2(`${mat.authToken}-fremd`, 'GET', `${base}/nest/settings`));
      if (bad !== 401) throw new Error(`eine v2-Unterschrift unter fremdem Token kam durch (${bad})`);
    });
    // 10.93: the envelope v2, sealed to the own Nest's key (Nest 1.78 or newer).
    await ctx.step('sealed2', async () => {
      const nest2 = await noteSeal2(new URL(base).origin, baseHealth);
      if (!nest2) throw new Error(`das Nest nennt keinen Schlüssel, der zu seiner Geräte-ID und dieser Geräteliste passt (${JSON.stringify(baseHealth?.seal2 ?? null)})`);
      const send = async (to: Seal2Key) => {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
        const sig2 = await nestSignature2(mat.authToken, 'GET', `${base}/nest/settings`);
        const v2 = await sealV2(to, { v: 2, id, method: 'GET', path: '/nest/settings', headers: { 'x-nest-sig2': sig2 } }, new Uint8Array(0));
        const res = await fetch(`${base}/nest/sealed`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: v2.sealed as BlobPart as BodyInit, signal: AbortSignal.timeout(15_000) });
        return { res, answerKey: v2.answerKey, id };
      };
      const good = await send(nest2);
      if (good.res.status !== 200) throw new Error(`das Nest öffnete den Umschlag v2 nicht (${good.res.status})`);
      const opened = await openV2Answer(good.answerKey, new Uint8Array(await good.res.arrayBuffer()));
      if (!opened) throw new Error('die Antwort auf den Umschlag v2 öffnet nicht');
      if (opened.head.id !== good.id || Number(opened.head.status) !== 200) throw new Error(`die Antwort v2 sagt ${String(opened.head.status)} statt 200`);
      const stranger = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])).publicKey);
      const bad = await send({ deviceId: nest2.deviceId, x: String(stranger.x), y: String(stranger.y) });
      if (bad.res.status !== 401) throw new Error(`ein Umschlag an einen fremden Schlüssel kam durch (${bad.res.status})`);
    });
    // 6116ak/ba (10.93): bodies plain inside v2 (Nest 1.81 or newer).
    if (!atLeast(baseHealth?.version, 81)) return;
    await ctx.step('plain2', async () => {
      const nest2 = await noteSeal2(new URL(base).origin, baseHealth);
      if (!nest2) throw new Error('das Nest nennt keinen passenden Schlüssel');
      if (nest2.plain !== 1) throw new Error('das Nest sagt in seinem Zustand nicht plain: 1');
      const ask = async (plain: boolean): Promise<{ status: number; body: Uint8Array }> => {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
        const sig2 = await nestSignature2(mat.authToken, 'GET', `${base}/nest/objects`);
        const head = { v: 2, ...(plain ? { plain: 1 } : {}), id, method: 'GET', path: '/nest/objects', headers: { 'x-nest-sig2': sig2 } };
        const v2 = await sealV2(nest2, head, new Uint8Array(0));
        const res = await fetch(`${base}/nest/sealed`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: v2.sealed as BlobPart as BodyInit, signal: AbortSignal.timeout(15_000) });
        if (res.status !== 200) throw new Error(`das Nest öffnete den Umschlag v2 nicht (${res.status})`);
        const opened = await openV2Answer(v2.answerKey, new Uint8Array(await res.arrayBuffer()));
        if (!opened) throw new Error('die Antwort auf den Umschlag v2 öffnet nicht');
        return { status: Number(opened.head.status), body: opened.body };
      };
      const listOf = (bytes: Uint8Array | null): unknown => {
        try { return bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as { objects?: unknown }).objects : undefined; } catch { return undefined; }
      };
      const open = await ask(true);
      if (open.status !== 200 || !Array.isArray(listOf(open.body))) throw new Error(`mit plain: 1 kam die Liste nicht offen im Umschlag (${open.status})`);
      // 6116bo: without `plain: 1` the list never comes open — a Nest without
      // the byte key (1.96, or once its material went) says 426; one from
      // before that still holds it seals the list under it.
      const old = await ask(false);
      if (old.status === 200 && Array.isArray(listOf(old.body))) throw new Error('ohne plain: 1 kam die Liste offen');
      if (old.status !== 200 && old.status !== 426) throw new Error(`ohne plain: 1 kam ${old.status}, weder 426 noch die versiegelte Liste`);
    });
    // 6116al/bg (10.93): held proof v3, signed with the Nest's own key (Nest 1.82 or newer).
    if (!atLeast(baseHealth?.version, 82)) return;
    await ctx.step('held3', async () => {
      const nest2 = await noteSeal2(new URL(base).origin, baseHealth);
      if (!nest2) throw new Error('das Nest nennt keinen passenden Schlüssel');
      const listRes = await nestFetch(`${base}/nest/objects`, { signal: AbortSignal.timeout(15_000) }, mat.authToken, { plain: true });
      const objects = listRes.ok ? ((await listRes.json().catch(() => null)) as { objects?: Array<{ addr?: string; sizeBytes?: number; legacy?: number }> } | null)?.objects ?? [] : [];
      const small = objects.filter((o) => !o.legacy && typeof o.addr === 'string' && /^[0-9a-f]{64}$/.test(o.addr) && Number(o.sizeBytes) > 0 && Number(o.sizeBytes) <= 2_000_000)
        .sort((a, b) => Number(a.sizeBytes) - Number(b.sizeBytes))[0];
      const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
      if (!small) {
        // No sealed object on this Nest: an unknown address answers „not held“, with no proof.
        const res = await nestFetch(`${base}/nest/held/${'0'.repeat(64)}?n=${nonce}&v=3`, { signal: AbortSignal.timeout(15_000) }, mat.authToken);
        const body = res.ok ? ((await res.json().catch(() => null)) as { held?: unknown; proof?: unknown } | null) : null;
        if (!body || body.held !== false || body.proof !== undefined) throw new Error(`die Frage v3 nach einer unbekannten Adresse kam nicht als „nicht gehalten“ (${res.status})`);
        return;
      }
      const res = await nestFetch(`${base}/nest/held/${small.addr}?n=${nonce}&v=3`, { signal: AbortSignal.timeout(15_000) }, mat.authToken);
      if (!res.ok) throw new Error(`das Nest kennt die Frage v3 nicht (${res.status})`);
      const body = (await res.json().catch(() => null)) as { held?: unknown; proof?: unknown } | null;
      if (body?.held !== true || typeof body.proof !== 'string') throw new Error('das Nest nennt das Objekt aus seiner Liste nicht als gehalten');
      const bytes = await nestFetch(`${base}/nest/object/${small.addr}?offset=0&length=${Number(small.sizeBytes)}`, { signal: AbortSignal.timeout(30_000) }, mat.authToken, { plain: true });
      if (!bytes.ok) throw new Error(`die versiegelten Bytes kamen nicht (${bytes.status})`);
      const ctHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await bytes.arrayBuffer())), (x) => x.toString(16).padStart(2, '0')).join('');
      if (!(await heldV3Matches(nest2, small.addr!, ctHash, nonce, body.proof))) throw new Error('der Beweis v3 passt nicht zum Schlüssel des Nests');
      if (await heldV3Matches(nest2, small.addr!, `${ctHash.slice(0, -1)}${ctHash.endsWith('0') ? '1' : '0'}`, nonce, body.proof)) throw new Error('der Beweis v3 passt auch zu einem geänderten Hash');
    });
    // 6116bn (10.93): the material gate (Nest 1.86 or newer) — the health says
    // whether byte key and token are still on the disk; once gone, only a v2
    // request that wants the byte-key layer (no `plain: 1` on a route that has
    // it) is turned away (426) — every other request goes through (6116cb).
    if (!atLeast(baseHealth?.version, 86)) return;
    await ctx.step('material', async () => {
      const health = await fetch(`${base}/nest/health`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json() as Promise<{ material?: unknown }>).catch(() => null);
      if (health?.material !== 0 && health?.material !== 1) throw new Error(`der Zustand nennt material nicht (${JSON.stringify(health?.material ?? null)})`);
      const nest2 = await noteSeal2(new URL(base).origin, baseHealth);
      if (!nest2) throw new Error('das Nest nennt keinen passenden Schlüssel');
      const ask = async (plain: boolean, path = '/nest/settings'): Promise<number> => {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
        const sig2 = await nestSignature2(mat.authToken, 'GET', `${base}${path}`);
        const head = { v: 2, ...(plain ? { plain: 1 } : {}), id, method: 'GET', path, headers: { 'x-nest-sig2': sig2 } };
        const v2 = await sealV2(nest2, head, new Uint8Array(0));
        const res = await fetch(`${base}/nest/sealed`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: v2.sealed as BlobPart as BodyInit, signal: AbortSignal.timeout(15_000) });
        if (res.status !== 200) throw new Error(`das Nest öffnete den Umschlag v2 nicht (${res.status})`);
        const opened = await openV2Answer(v2.answerKey, new Uint8Array(await res.arrayBuffer()));
        return Number(opened?.head.status ?? 0);
      };
      const plainStatus = await ask(true);
      if (plainStatus !== 200) throw new Error(`mit plain: 1 kam ${plainStatus}, nicht 200`);
      // A route without the byte-key layer answers whether the material is there or not.
      const noLayer = await ask(false);
      if (noLayer !== 200) throw new Error(`/nest/settings ohne plain: 1 kam ${noLayer}, nicht 200`);
      const plainObjects = await ask(true, '/nest/objects');
      if (plainObjects !== 200) throw new Error(`/nest/objects mit plain: 1 kam ${plainObjects}, nicht 200`);
      const oldWay = await ask(false, '/nest/objects');
      if (health.material === 0 && oldWay !== 426) throw new Error(`Material weg, aber /nest/objects ohne plain: 1 kam ${oldWay}, nicht 426`);
      if (health.material === 1 && oldWay !== 200) throw new Error(`Material da, aber /nest/objects ohne plain: 1 kam ${oldWay}, nicht 200`);
    });
    // 6116bp (10.96): v2 refs (Nest 1.87 or newer) — a key asked under a v1
    // ref moves with `v: 2` + `moves` to a v2 ref unchanged; the v1 ref is gone.
    if (!atLeast(baseHealth?.version, 87)) return;
    await ctx.step('refs2', async () => {
      const nest2 = await noteSeal2(new URL(base).origin, baseHealth);
      if (!nest2) throw new Error('das Nest nennt keinen passenden Schlüssel');
      const post = async (path: string, payload: unknown): Promise<{ status: number; body: Record<string, unknown> | null }> => {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
        const sig2 = await nestSignature2(mat.authToken, 'POST', `${base}${path}`);
        const head = { v: 2, plain: 1, id, method: 'POST', path, headers: { 'x-nest-sig2': sig2, 'content-type': 'application/octet-stream' } };
        const v2 = await sealV2(nest2, head, new TextEncoder().encode(JSON.stringify(payload)));
        const res = await fetch(`${base}/nest/sealed`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: v2.sealed as BlobPart as BodyInit, signal: AbortSignal.timeout(15_000) });
        if (res.status !== 200) throw new Error(`das Nest öffnete den Umschlag v2 nicht (${res.status})`);
        const opened = await openV2Answer(v2.answerKey, new Uint8Array(await res.arrayBuffer()));
        let body: Record<string, unknown> | null = null;
        try { body = opened ? JSON.parse(new TextDecoder().decode(opened.body)) as Record<string, unknown> : null; } catch { body = null; }
        return { status: Number(opened?.head.status ?? 0), body };
      };
      const ref = (): string => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const v1 = ref();
      const v2 = ref();
      const keyOf = (r: { body: Record<string, unknown> | null }, at: string): unknown => (r.body?.keys as Record<string, unknown> | undefined)?.[at];
      const first = await post('/nest/line/keys', { refs: [v1] });
      const k1 = keyOf(first, v1);
      if (first.status !== 200 || typeof k1 !== 'string') throw new Error(`unter dem Test-Ref v1 kam kein Schlüssel (${first.status})`);
      try {
        const moved = await post('/nest/line/keys', { v: 2, refs: [v2], moves: { [v2]: v1 } });
        if (moved.status !== 200) throw new Error(`der Umzug auf den Ref v2 kam mit ${moved.status}`);
        if (keyOf(moved, v2) !== k1) throw new Error('unter dem Ref v2 steht ein anderer Schlüssel — der Umzug nahm ihn nicht mit');
        const old = await post('/nest/line/drop', { refs: [v1] });
        if (old.status !== 200 || old.body?.dropped !== 0) throw new Error(`der Ref v1 steht nach dem Umzug noch da (${JSON.stringify(old.body?.dropped ?? null)})`);
      } finally {
        // The test refs go again, whatever happened.
        await post('/nest/line/drop', { refs: [v1, v2] }).catch(() => null);
      }
    });
  },
});
