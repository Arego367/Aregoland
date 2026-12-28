import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { SESSION_TOKEN_CHANGED_EVENT } from '@/app/auth/session-token';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { nestRotateFetch, nestSignature2 } from '@/app/lib/nest/nest-auth';
import { openV2Answer, sealV2, type Seal2Key } from '@/app/lib/nest/nest-seal2';
import { getAccountSecret } from '@/app/auth/account-secret';
import { deriveNestByteMaterial } from '@/app/lib/nest/nest-byte-crypto';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { getEudiHash } from '@/app/auth/identity';
import { sameDeviceId } from '@/app/lib/nest/nest-card';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6266 (card 10 10.27, 10.72): the secret hand-over after a device removal
 * reaches a Nest that answers only over its line. Both calls go through the
 * app's own door (`nestRotateFetch`, way `line`, frame `nr` of Nest 1.94).
 * `get`: the Nest's door answers over the line with its identity key — the
 * key certifies the Nest's id in this device's list, `mat: 1`. `post`: a
 * hand-over without seal or signature goes over the line and the door
 * refuses it (400) — nothing on the Nest changes. `stale` (6604): a Nest that
 * missed a rotation must SAY so over its line — a request under another
 * account token gets the inner 401 `unauthorized` that starts the hand-over,
 * never silence (Aras' Nest kept the old secret for 17 days behind a silent
 * line); the same request under the own token gets 200. Sent past `nestFetch`,
 * whose 401 would start a real hand-over. `get` first proves (6803) that a new
 * session token makes the Nest transport ask for the device list at once — a
 * start has no token yet, and without that the line came up a minute late.
 * Skipped without an own Nest bound by
 * id, with a Nest before 1.94, or with no line to it now.
 */
export default scenarioOf({
  id: 'connection.nest-rotate-line',
  texts: {
    title: 'Nest bekommt den neuen Schlüssel auch über die Leitung',
    steps: {
      get: 'Nest nennt über die Leitung seinen Schlüssel',
      post: 'Übergabe ohne Siegel und Unterschrift wird abgelehnt',
      stale: 'Nest mit anderem Schlüssel lehnt über die Leitung ab, statt zu schweigen',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    await whenCards();
    const steps = ['get', 'post', 'stale'];
    const skipAll = (why: string) => { for (const s of steps) ctx.skip(s, why); };
    const t = getNestByteTransport();
    const ep = t.getEndpoints().find((e) => !e.guest && !!e.deviceId);
    if (!ep?.deviceId) { skipAll('no own Nest bound by id on this device'); return; }
    const st = await t.fetchNestSettingsState(ep.url, { force: true });
    const version = st.kind === 'ok' ? st.settings.version ?? null : null;
    const parts = (version ?? '').split('.').map((n) => Number(n));
    const atLeast = parts.length >= 2 && (parts[0] > 1 || (parts[0] === 1 && parts[1] >= 94));
    if (!atLeast) { skipAll(st.kind === 'ok' ? `own Nest runs ${version ?? 'an unknown version'}, the line door needs 1.94` : `own Nest settings ${st.kind}`); return; }
    if (!t.reachableHolders([ep.deviceId]).length) { skipAll('no line to the own Nest right now'); return; }
    const nestId = ep.deviceId;
    let nestKey: Seal2Key | null = null;
    await ctx.step('get', async () => {
      const seededAt = t.peersSetAt;
      await new Promise((r) => setTimeout(r, 5));
      window.dispatchEvent(new CustomEvent(SESSION_TOKEN_CHANGED_EVENT));
      for (const until = Date.now() + 10_000; t.peersSetAt === seededAt && Date.now() < until;) await new Promise((r) => setTimeout(r, 100));
      if (t.peersSetAt === seededAt) throw new Error('nach einem neuen Sitzungs-Token holte der Nest-Transport die Geräteliste nicht (10 s)');
      const { res, way } = await nestRotateFetch(ep.url, 'GET', null, 15_000, 'line');
      if (way !== 'line') throw new Error('der Weg war nicht die Leitung');
      if (res.status !== 200) throw new Error(`die Tür des Nests antwortete über die Leitung mit ${res.status}`);
      const info = await res.json().catch(() => null) as { deviceId?: unknown; publicKeyJwk?: { x?: unknown; y?: unknown }; mat?: unknown } | null;
      if (!info || typeof info.deviceId !== 'string' || !sameDeviceId(info.deviceId, nestId)) throw new Error('die Antwort nennt nicht das eigene Nest');
      const k = info.publicKeyJwk;
      if (!k || typeof k.x !== 'string' || typeof k.y !== 'string') throw new Error('die Antwort trägt keinen Schlüssel');
      if (!sameDeviceId(await deriveDeviceIdFromJwk({ kty: 'EC', crv: 'P-256', x: k.x, y: k.y }), nestId)) throw new Error('der Schlüssel gehört nicht zur Kennung des Nests');
      if (info.mat !== 1) throw new Error('das Nest sagt nicht mat: 1');
      nestKey = { deviceId: info.deviceId, x: k.x, y: k.y };
    });
    await ctx.step('post', async () => {
      const { res, way } = await nestRotateFetch(ep.url, 'POST', JSON.stringify({ v: 2, issuer: 'testlauf' }), 15_000, 'line');
      if (way !== 'line') throw new Error('der Weg war nicht die Leitung');
      if (res.status !== 400) throw new Error(`eine Übergabe ohne Siegel und Unterschrift bekam ${res.status} statt 400`);
    });
    const secret = getAccountSecret();
    const eudiHash = getEudiHash();
    if (!secret || !eudiHash) { ctx.skip('stale', 'no account secret on this device'); return; }
    await ctx.step('stale', async () => {
      const key = nestKey;
      if (!key) throw new Error('der Schlüssel des Nests fehlt');
      const token = (await deriveNestByteMaterial(eudiHash, secret)).authToken;
      const url = `${new URL(ep.url).origin}/nest/settings`;
      const ask = async (authToken: string): Promise<{ status: number; error: unknown }> => {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
        const v2 = await sealV2(key, { v: 2, id, method: 'GET', path: '/nest/settings', headers: { 'x-nest-sig2': await nestSignature2(authToken, 'GET', url) } }, new Uint8Array(0));
        const r = await Promise.race([t.sealedOverLine(url, v2.sealed), new Promise<null>((done) => { setTimeout(() => done(null), 20_000); })]);
        if (!r) throw new Error('das Nest schwieg über die Leitung');
        if (r.status !== 200) throw new Error(`der Umschlag öffnete über die Leitung nicht (${r.status})`);
        const opened = await openV2Answer(v2.answerKey, r.body);
        if (!opened || opened.head.id !== id) throw new Error('die Antwort des Nests öffnet nicht');
        let error: unknown = null;
        try { error = (JSON.parse(new TextDecoder().decode(opened.body)) as { error?: unknown } | null)?.error ?? null; } catch { /* no plain JSON body */ }
        return { status: Number(opened.head.status), error };
      };
      const foreign = await ask(`${token}-fremd`);
      if (foreign.status !== 401 || foreign.error !== 'unauthorized') throw new Error(`ein fremdes Token bekam über die Leitung ${foreign.status} (${String(foreign.error)}) statt 401 unauthorized`);
      const own = await ask(token);
      if (own.status !== 200) throw new Error(`das eigene Token bekam über die Leitung ${own.status} statt 200`);
    });
  },
});
