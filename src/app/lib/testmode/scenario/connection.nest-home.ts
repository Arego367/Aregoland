import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { nestFetch, nestKeyUnknown, nestRotateFetch } from '@/app/lib/nest/nest-auth';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { addressIsAnothers } from '@/app/lib/nest/nest-home-way';
import { forgetSeal2, keepSeal2StandIn, seal2For } from '@/app/lib/nest/nest-seal2';
import i18n from '@/i18n/i18n';
import { sameDeviceId } from '@/app/lib/nest/nest-card';
import { CoreCard, queryCard, whenCards } from '@/app/lib/core/app-core';

/**
 * 5995q (card 10 10.92, 10.91): „Nest hinzufügen“ in the home network as read
 * on this device. `link`: the Nest page's app link `?nest=<code>` gives the 12
 * characters, a foreign host or a short code gives none. `name`: a found Nest's
 * row shows „Nest (x)“ as „x“, else the name, else the host. `offered`: only
 * the Android and the Windows app search (the browser and Apple apps keep
 * „Code eingeben“ alone). `search`: where offered, one search ends within 5 s
 * with a list (empty when no Nest is in this network) and lists only new Nests
 * with a code; the count goes to the figures (`nestHomeFound`). `words`: the
 * four texts stand, the notice names http://al-nest.local. The question stays
 * in the home network; nothing is stored or sent to our servers.
 *
 * 6775 (card 10 10.66): the own LINKED Nest found at home under al-nest.local.
 * `whose` (the core's rules, keys made here): asked are only linked Nests at
 * private addresses, at the byte port; only a key that certifies exactly the
 * id looked for is „own“ — another Nest is foreign, a key that does not fit its
 * id counts for nothing; the wait doubles from a minute to half an hour.
 * `another` (6775x, a stand-in address, `fetch` put back at the end): another
 * Nest answers at the address stored for ours. It refuses one sealed request;
 * then its health says whose it is, our Nest's key stays for the other ways and
 * nothing sealed goes there again.
 * `own` (live): where this device finds its Nest at home, the Nest answers
 * there by its id and the stored address list stays as it was. Skipped without
 * an own Nest, in an https browser, and where the Nest is not in this network.
 * `website` (live, 6845): asked as a foreign website would, through the shell's
 * HTTP door, no Nest page at home lets it read anything
 * (`nest-website-check.ts`). Runs before `own`: it needs no page that may fetch
 * http. Skipped without that door and where no Nest from 1.102 on answers.
 */
export default scenarioOf({
  id: 'connection.nest-home',
  texts: {
    title: 'Nest im Heimnetz finden',
    steps: {
      link: 'Link des Nests als Nest-Code erkennen',
      name: 'Name eines gefundenen Nests',
      offered: 'Suche nur in der Android- und Windows-App',
      search: 'Suche im Heimnetz endet und nennt nur neue Nests',
      words: 'Texte der Suche im Heimnetz',
      whose: 'Nur das eigene Nest zählt, kein fremdes',
      another: 'Fremdes Nest unter der gespeicherten Adresse: der eigene Schlüssel bleibt, nichts geht mehr dorthin',
      own: 'Eigenes Nest im Heimnetz unter al-nest.local gefunden',
      website: 'Keine Website liest die Seite des Nests',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const { nestCodeFromAppLink, nestCodeParam } = await import('@/app/lib/nest/nest-pair-open');
    const { homeNestName, homeSearchOffered, searchHomeNests } = await import('@/app/lib/nest/nest-home-search');
    await ctx.step('link', async () => {
      for (const link of ['https://app.aregoland.eu/?nest=K7P2QX9DMR4T', 'https://app.aregoland.eu/?nest=k7p2qx-9dmr4t']) {
        if (nestCodeFromAppLink(link) !== 'K7P2QX9DMR4T') throw new Error(`${link} gives no Nest code`);
      }
      if (nestCodeParam('K7P2QX \u2013 9DMR4T') !== 'K7P2QX9DMR4T') throw new Error('a spaced code is not read');
      for (const no of ['https://example.org/?nest=K7P2QX9DMR4T', 'https://app.aregoland.eu/?nest=K7P2QX', 'https://app.aregoland.eu/?nest=K7P2QX9DMR40', 'https://app.aregoland.eu/?qr=K7P2QX9DMR4T', 'kein Link']) {
        if (nestCodeFromAppLink(no) !== null) throw new Error(`${no} is taken as a Nest link`);
      }
    });
    await ctx.step('name', async () => {
      const cases: Array<[{ name: string; host: string }, string]> = [
        [{ name: 'Nest (aregohome)', host: 'al-nest.local' }, 'aregohome'],
        [{ name: 'Speicher im Keller', host: 'al-nest.local' }, 'Speicher im Keller'],
        [{ name: '', host: 'al-nest-2.local' }, 'al-nest-2'],
      ];
      for (const [n, want] of cases) {
        const got = homeNestName(n);
        if (got !== want) throw new Error(`${JSON.stringify(n)} shows as ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
      }
    });
    const offered = homeSearchOffered();
    await ctx.step('offered', async () => {
      const ua = navigator.userAgent;
      const tauri = !!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
      const want = tauri && /Android|Windows/i.test(ua);
      if (offered !== want) throw new Error(`search offered ${offered} in ${tauri ? 'the app' : 'the browser'} on ${ua}`);
    });
    await ctx.step('search', async () => {
      const at = performance.now();
      const found = await searchHomeNests();
      const ms = Math.round(performance.now() - at);
      if (!offered) {
        if (found !== null) throw new Error('a search ran where none is offered');
        return;
      }
      if (!Array.isArray(found)) throw new Error('the search gave no list');
      if (ms > 5000) throw new Error(`the search took ${ms} ms`);
      for (const n of found) {
        if (n.state !== 'new' || !/^[A-Z2-9]{12}$/.test(n.code)) throw new Error(`a Nest in state ${n.state} is listed`);
      }
      ctx.figures?.({ nestHomeFound: found.length, nestHomeMs: ms });
    });
    await ctx.step('words', async () => {
      for (const key of ['settings.nestHomeSearching', 'settings.nestHomeFound', 'settings.nestHomeNew', 'settings.nestHomeNone', 'settings.nestAddEnterConnect']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      if (!i18n.t('settings.nestHomeNone').includes('http://al-nest.local')) throw new Error('the notice names no http://al-nest.local');
    });
    await whenCards();
    await ctx.step('whose', async () => {
      const ask = <T>(q: string, args: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { nestAuthFlow: { q, ...args } });
      const bases = (found: unknown, port: number) => (JSON.parse(ask<string>('homeCandidates', { found: JSON.stringify(found), port })) as Array<{ base: string; shown: string }>).map((c) => `${c.base} ${c.shown}`).join(', ');
      // As a real Nest answers: `host` is its machine's name, al-nest[-n] stands in the instance (6775j).
      const nest = (state: string, address: string, label: string) => ({ instance: `${label}._aregoland-nest._tcp.local`, name: 'Nest (nest-test)', host: 'nest-test', state, code: '', address, port: 80 });
      const got = bases([nest('linked', '192.168.1.20', 'al-nest-2'), nest('new', '192.168.1.21', 'al-nest'), nest('linked', '203.0.113.7', 'al-nest-3'), nest('linked', '10.0.0.5', 'evil')], 8765);
      const want = 'http://192.168.1.20:8765 http://al-nest-2.local:8765, http://10.0.0.5:8765 http://10.0.0.5:8765';
      if (got !== want) throw new Error(`asked would be ${got}`);
      const names = bases(null, 8765);
      if (names !== ['al-nest', 'al-nest-2', 'al-nest-3'].map((n) => `http://${n}.local:8765 http://${n}.local:8765`).join(', ')) throw new Error(`without a search asked would be ${names}`);

      const nestKey = async () => {
        const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
        return { deviceId: await deriveDeviceIdFromJwk({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }), x: jwk.x, y: jwk.y };
      };
      const [mine, other] = [await nestKey(), await nestKey()];
      const is = (wanted: string, health: string) => (JSON.parse(ask<string>('homeCheck', { want: wanted, health })) as { is: string; key: { deviceId?: string } | null });
      const own = is(mine.deviceId, JSON.stringify({ ok: true, seal2: { ...mine, plain: 1 } }));
      if (own.is !== 'own' || own.key?.deviceId !== mine.deviceId) throw new Error(`the own Nest counts as ${own.is}`);
      const cases: Array<[string, string, string]> = [
        ['another Nest', JSON.stringify({ seal2: other }), 'foreign'],
        ['a foreign key under the own id', JSON.stringify({ seal2: { ...other, deviceId: mine.deviceId } }), 'none'],
        ['a health without a key', JSON.stringify({ ok: true }), 'none'],
        ['an unreadable health', '<html>', 'none'],
      ];
      for (const [what, health, expected] of cases) {
        const a = is(mine.deviceId, health);
        if (a.is !== expected || a.key !== null) throw new Error(`${what} counts as ${a.is}, not ${expected}`);
      }

      const now = 1_800_000_000_000;
      const due = (askedAgo: number | null, misses: number, force = false) => ask<boolean>('homeDue', { askedAt: JSON.stringify(askedAgo === null ? null : now - askedAgo), misses, now, force });
      const waits: Array<[number, number, boolean]> = [[1, 60_000, false], [2, 120_000, false], [3, 240_000, false], [12, 1_800_000, false], [12, 10_000, true]];
      if (!due(null, 0)) throw new Error('the first look is not due at once');
      for (const [misses, ms, force] of waits) {
        if (due(ms - 1, misses, force) || !due(ms, misses, force)) throw new Error(`after ${misses} misses the wait is not ${ms} ms${force ? ' for a person' : ''}`);
      }
    });
    await ctx.step('another', async () => {
      const key = async () => {
        const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
        return { deviceId: await deriveDeviceIdFromJwk({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }), x: jwk.x!, y: jwk.y!, plain: 1 as const };
      };
      const [mine, other] = [await key(), await key()];
      const origin = `https://nest-testlauf-${Math.random().toString(36).slice(2, 10)}.invalid`;
      if (!keepSeal2StandIn(origin, mine)) throw new Error('the stand-in takes no key');
      const realFetch = globalThis.fetch;
      let sealed = 0;
      const standIn: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (!url.startsWith(`${origin}/`)) return realFetch(input, init);
        if (url.startsWith(`${origin}/nest/health`)) return new Response(JSON.stringify({ ok: true, sig: 1, seal: 1, seal2: other }), { status: 200 });
        if (url.endsWith('/nest/sealed')) sealed += 1;
        return new Response('{"ok":false,"error":"unauthorized"}', { status: 401 });
      };
      globalThis.fetch = standIn;
      try {
        for (const round of [1, 2]) {
          const res = await nestFetch(`${origin}/nest/settings`, {}, 'testlauf-token');
          if (!nestKeyUnknown(res)) throw new Error(`round ${round}: the other Nest's ${res.status} counts as an answer of ours`);
        }
        if (sealed !== 1) throw new Error(`${sealed} sealed requests went to the other Nest, not 1`);
        if (!addressIsAnothers(origin)) throw new Error('the address does not count as another Nest\u2019s');
        if (seal2For(origin)?.deviceId !== mine.deviceId) throw new Error('our Nest\u2019s key is gone');
      } finally {
        if (globalThis.fetch === standIn) globalThis.fetch = realFetch;
        forgetSeal2(origin);
      }
    });
    const { homeWayPossible, lookForNestAtHome, nestShownAddress } = await import('@/app/lib/nest/nest-home-way');
    const t = getNestByteTransport();
    const nests = t.getEndpoints().filter((e) => !e.guest && !!e.deviceId);
    const { isNativeHttpAvailable, nativeHttpRequest } = await import('@/app/lib/native/http');
    if (!isNativeHttpAvailable()) ctx.skip('website', 'only the app\u2019s shell can ask a Nest at home from here');
    else {
      const { findNestPages, checkNestPageShut } = await import('@/app/lib/testmode/nest-website-check');
      const hosts = nests.flatMap((e) => { try { const u = new URL(e.url); return u.protocol === 'http:' ? [u.hostname] : []; } catch { return []; } });
      const { pages, older } = await findNestPages(nativeHttpRequest, [...hosts, 'al-nest.local', 'al-nest-2.local', 'al-nest-3.local']);
      ctx.figures?.({ nestPages: pages.length, nestPagesOlder: older });
      if (!pages.length) ctx.skip('website', older ? `${older} Nest page(s) at home, all older than 1.102` : 'no Nest page answers in this home network');
      else await ctx.step('website', async () => { for (const base of pages) await checkNestPageShut(nativeHttpRequest, base); });
    }
    if (!homeWayPossible()) { ctx.skip('own', 'an https browser page cannot fetch http at home'); return; }
    if (!nests.length) { ctx.skip('own', 'no own Nest bound by id on this device'); return; }
    const before = JSON.stringify(t.getStoredEndpoints());
    const looked = await Promise.all(nests.map(async (ep) => ({ ep, home: await lookForNestAtHome(ep.url, true) })));
    const hit = looked.find((l) => l.home);
    ctx.figures?.({ nestAtHome: looked.filter((l) => l.home).length });
    if (!hit?.home) { ctx.skip('own', `none of ${nests.length} own Nest(s) found in this home network (page ${location.protocol})`); return; }
    const { ep, home } = hit;
    await ctx.step('own', async () => {
      const { res, way } = await nestRotateFetch(ep.url, 'GET', null, 15_000, 'home');
      if (way !== 'home') throw new Error(`der Weg war ${way}, nicht das Heimnetz`);
      if (res.status !== 200) throw new Error(`das Nest antwortete im Heimnetz mit ${res.status}`);
      const info = await res.json().catch(() => null) as { deviceId?: unknown } | null;
      if (typeof info?.deviceId !== 'string' || !sameDeviceId(info.deviceId, ep.deviceId!)) throw new Error('im Heimnetz antwortet nicht das eigene Nest');
      if (nestShownAddress(ep.url) !== home.shown) throw new Error('die gezeigte Adresse ist nicht die gefundene');
      if (JSON.stringify(t.getStoredEndpoints()) !== before) throw new Error('die gespeicherte Adress-Liste hat sich geändert');
    });
  },
});
