/**
 * The house's public site, slice f (N2, 4016f; card 6 part 9f), written by
 * the web app's own functions in `space-site-store.ts`, `space-site-publish.ts`
 * and `space-site-node.ts`: the https and invite checks, the building blocks'
 * limits — a payload cleaned to them, whether it has content, the check
 * before it is kept with each refusal, whether a block stands open — the
 * invite link from what was typed, the site pot's entries read and written,
 * publishing a block (no identity, not the founder, each refusal, kept), the
 * packet the founder hands the house's node, the public events noted for it,
 * and what the page tab says about the node.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text) and its answer (`ret`, JSON text; a throw is `{"throws": name}`); a
 * case with a store names it (`store`, else the file's), a writing one what
 * stood after (`after`, only the keys that changed; `null` = removed). What
 * the web answers when the core asks stands beside them: `urls` (every text
 * `new URL` read, with the parts the site reads, `null` where it threw),
 * `siblings` (this device's own linked devices), `roster` (the founder
 * device keys and names the node roster read), `downloads` (the public files'
 * rows of each house).
 *
 * Since 4016f these functions are adapters over the core
 * (`core/src/cards/house/site.rs`), so writing this file runs the core — the
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_site.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

const SITE = 'aregoland_house_site';
const SPACES = 'aregoland_spaces';
const EVENTS = (s: string) => `aregoland_site_node_events_${s}`;

export async function build() {
  const env = installEnv('house-site-4016f');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  const RealURL = URL;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now() { return FIXED_NOW; }
  } as DateConstructor;
  g.Date = PinnedDate;
  // Every text `new URL` reads, with the parts the site reads off it.
  const urls: Record<string, string | null> = {};
  const parts = (u: URL) => JSON.stringify({
    protocol: u.protocol, hostname: u.hostname, username: u.username, password: u.password, hash: u.hash, pathname: u.pathname,
    keys: [...u.searchParams.keys()], invite: u.searchParams.get('invite'),
  });
  const RecordingURL = class extends RealURL {
    constructor(text: string | URL, base?: string | URL) {
      try {
        super(text, base);
      } catch (e) {
        if (base === undefined && !String(text).startsWith('file:')) urls[String(text)] = null;
        throw e;
      }
      // The module loader's own `file:` addresses are not the site's.
      if (base === undefined && this.protocol !== 'file:') urls[String(text)] = parts(this);
    }
  } as typeof URL;
  g.URL = RecordingURL;
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { value: { origin: 'https://app.aregoland.eu', href: 'https://app.aregoland.eu/' }, configurable: true, writable: true });
  const realFetch = g.fetch;
  let nodesAnswer: unknown = { nodes: [] };
  g.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => nodesAnswer, text: async () => JSON.stringify(nodesAnswer) });
  try {
    // The identity first: the modules below draw from the stream as they load,
    // and which ones load changes with the code, not with the site.
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const keys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const D = await deriveDeviceIdFromJwk(keys.publicKeyJwk);
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const store = await import('../../../src/app/lib/space-site-store');
    const pub = await import('../../../src/app/lib/space-site-publish');
    const node = await import('../../../src/app/lib/space-site-node');
    const { wishNodeRoster } = await import('../../../src/app/lib/space-wishes');
    const { publicDownloadsWire } = await import('../../../src/app/lib/space-download-publish');
    const { readSpaceNodes } = await import('../../../src/app/lib/space-nodes');
    const { loadOwnLinkedDeviceIds } = await import('../../../src/app/lib/device-sync');
    const { getSigningKey } = await import('../../../src/app/auth/identity');
    const ls = globalThis.localStorage;

    const identityText = JSON.stringify({ deviceId: D, publicKeyJwk: keys.publicKeyJwk, privateKeyJwk: keys.privateKeyJwk, keyType: 'jwk', displayName: 'Ich', createdAt: '2026-01-01T00:00:00.000Z' });
    ls.setItem('aregoland_identity', identityText);

    const S = 'space-4016-site';
    const SM = 'space-4016-site-member';
    const SB = 'space-4016-site-bare';
    const SI = 'space-4016-site-impressum';
    const F = 'f0000000000000000000ffff';
    const M = 'm0000000000000000000mmmm';
    const spaces = [
      {
        id: S, name: 'Verein am Bach', description: 'Wir spielen am Bach.', template: 'verein', color: '#123456', founderId: D, features: {}, tags: ['sport', 'bach'], createdAt: '2026-03-01T10:00:00.000Z',
        members: [{ deviceId: D, role: 'founder', displayName: 'Gründerin', memberDevices: { identityPublicKeyJwk: keys.publicKeyJwk } }, { deviceId: M, role: 'member', displayName: 'Moritz' }],
      },
      { id: SM, name: 'Nachbarhaus', description: '', template: 'verein', color: '#654321', founderId: F, features: {}, members: [{ deviceId: F, role: 'founder' }, { deviceId: D, role: 'member' }] },
      { id: SB, name: 'Ohne Seite', template: 'verein', color: '#111111', founderId: D, features: {}, members: [{ deviceId: D, role: 'founder' }] },
      { id: SI, name: 'Nur Impressum', template: 'verein', color: '#222222', founderId: D, features: {}, members: [{ deviceId: D, role: 'founder' }, { deviceId: M, role: 'member' }, { deviceId: F, role: 'member' }] },
    ];
    const spacesText = JSON.stringify(spaces);
    ls.setItem(SPACES, spacesText);

    const T0 = '2026-10-20T12:00:00.000Z';
    const entry = (spaceId: string, blockId: string, enabled: unknown, payload: unknown, extra: Record<string, unknown> = {}) =>
      ({ id: `${spaceId}|${blockId}`, spaceId, blockId, ...(enabled === undefined ? {} : { enabled }), ...(payload === undefined ? {} : { payload }), ...extra, updatedAt: T0 });
    const impressum = { name: 'Verein am Bach e. V.', address: 'Bachweg 1, 12345 Bachdorf', contact: 'info@bach.example', vertretung: 'Anna Bach', register: 'VR 123', ustid: '' };
    const siteEntries = [
      entry(S, 'kopf', true, {}),
      entry(S, 'willkommen', true, { heading: 'Willkommen', text: 'Schön, dass du da bist.', open: true }),
      entry(S, 'links', false, { items: [{ title: 'Satzung', url: 'https://bach.example/satzung' }] }),
      entry(S, 'news', 'ja', { items: [{ title: 'Fest', text: 'Am Samstag', date: '2026-11-01' }] }),
      entry(S, 'angebot', true, undefined),
      entry(S, '#page', undefined, undefined, { page: { slug: 'verein-am-bach', impressumSnapshot: impressum } }),
      entry(SM, 'willkommen', true, { heading: 'Nachbarn', text: 'Hallo' }),
      entry(SI, '#page', undefined, undefined, { page: { impressumSnapshot: impressum } }),
      { id: `${S}|kontakt`, spaceId: 'space-other', blockId: 'kontakt', enabled: true, payload: { phone: '0123' }, updatedAt: T0 },
      entry(S, 'impressum', true, impressum),
    ];
    const siteText = JSON.stringify(siteEntries);
    ls.setItem(SITE, siteText);
    const eventsS = [{ post_id: 'p-1', title: 'Fest', event_date: '2026-11-01', event_time: '15:00', event_location: 'Am Bach', public: true }];
    ls.setItem(EVENTS(S), JSON.stringify(eventsS));
    const baseStore: Record<string, string> = { [SITE]: siteText, [SPACES]: spacesText, 'aregoland_identity': identityText, [EVENTS(S)]: JSON.stringify(eventsS) };

    type Case = { label: string; fn: string; args: Record<string, string | null>; ret: string | null; store?: Record<string, string | null>; after?: Record<string, string | null>; lang?: string | null };
    const cases: Case[] = [];
    const watched = () => [SITE, SPACES, EVENTS(S), EVENTS(SB), EVENTS(SM)];
    const snapshot = () => Object.fromEntries(watched().map((k) => [k, ls.getItem(k)]));
    const reset = () => {
      for (const k of watched()) ls.removeItem(k);
      for (const [k, v] of Object.entries(baseStore)) ls.setItem(k, v);
    };
    const run = async (label: string, fn: string, args: Record<string, unknown>, call: () => unknown, opts: { store?: Record<string, string | null>; lang?: string | null } = {}) => {
      reset();
      for (const [k, v] of Object.entries(opts.store ?? {})) {
        if (v === null) ls.removeItem(k);
        else ls.setItem(k, v);
      }
      const before = snapshot();
      let ret: string | null;
      try {
        ret = J(await call());
      } catch (e) {
        ret = JSON.stringify({ throws: (e as Error)?.name ?? 'Error' });
      }
      const now = snapshot();
      const after: Record<string, string | null> = {};
      for (const k of watched()) if (now[k] !== before[k]) after[k] = now[k];
      const c: Case = { label, fn, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, J(v)])), ret };
      if (opts.store) c.store = opts.store;
      if (Object.keys(after).length) c.after = after;
      if (opts.lang !== undefined) c.lang = opts.lang;
      cases.push(c);
    };

    // ── the https and invite checks ────────────────────────────────────────
    const urlInputs: unknown[] = [
      'https://bach.example/satzung', 'https://bach.example', 'http://bach.example/', 'HTTPS://BACH.EXAMPLE/X', ' https://bach.example/ ',
      'https://user@bach.example/', 'https://user:pw@bach.example/', 'https://:pw@bach.example/', 'https:///nohost', 'https://',
      'ftp://bach.example/', 'javascript:alert(1)', 'bach.example', '', 'https://bäch.example/', 'https://[::1]/', 'https://bach.example:8443/a?b=c#d',
      `https://bach.example/${'a'.repeat(1_975)}`, `https://bach.example/${'a'.repeat(1_980)}`, 'https://bach example/', 'data:text/html,hi',
      42, null, undefined, ['https://bach.example/'], { href: 'https://bach.example/' },
    ];
    for (const u of urlInputs) await run(`https: ${JSON.stringify(u)?.slice(0, 40)}`, 'siteUrlIsHttps', { url: u }, () => store.siteUrlIsHttps(u));
    for (const u of urlInputs.filter((x) => typeof x === 'string')) await run(`link url: ${JSON.stringify(u).slice(0, 40)}`, 'siteLinkUrlGueltig', { url: u }, () => pub.siteLinkUrlGueltig(u as string));
    const inviteInputs: unknown[] = [
      'https://app.aregoland.eu/?invite=ABCDEF', 'https://app.aregoland.eu/?invite=ABCDE2', 'https://app.aregoland.eu/?invite=ABCDEI', 'https://app.aregoland.eu/?invite=ABCDE0',
      'https://app.aregoland.eu/?invite=abcdef', 'https://app.aregoland.eu/?invite=ABCDEFG', 'https://aregoland.eu/?invite=ABCDEF', 'https://app.aregoland.eu/?invite=ABCDEF ',
      'https://app.aregoland.eu/?invite=ABCDEF\n', 'http://app.aregoland.eu/?invite=ABCDEF', 7, null, undefined,
    ];
    for (const u of inviteInputs) await run(`invite ours: ${JSON.stringify(u)?.slice(0, 50)}`, 'siteInviteIsOurs', { url: u }, () => store.siteInviteIsOurs(u));
    const typed = [
      'ABCDEF', 'abcdef', '  abcdef  ', 'ABCDEI', 'ABCDE', 'ABCDEFG', 'ſſſſſſ', 'abcdﬀ', 'K2K2K2', 'abc def',
      'https://app.aregoland.eu/?invite=abcdef', 'https://aregoland.de/?invite=ABCDEF', 'https://aregoland.com?invite=ABCDEF', 'https://www.aregoland.eu/?invite=ABCDEF',
      'https://app.aregoland.eu/join?invite=ABCDEF', 'https://app.aregoland.eu/?invite=ABCDEF&x=1', 'https://app.aregoland.eu/?invite=ABCDEF&invite=GHJKLM',
      'https://app.aregoland.eu/?invite=ABCDEF#frag', 'https://app.aregoland.eu/?invite=ABCDEF#', 'http://app.aregoland.eu/?invite=ABCDEF', 'https://u:p@app.aregoland.eu/?invite=ABCDEF',
      'https://APP.AREGOLAND.EU/?invite=ABCDEF', 'https://app.aregoland.eu:8443/?invite=ABCDEF', 'https://app.aregoland.eu/?Invite=ABCDEF', 'https://app.aregoland.eu/?invite=%41BCDEF',
      'https://app.aregoland.eu/?invite=ſſſſſſ', 'https://app.aregoland.eu/?invite', 'https://app.aregoland.eu/?invite=', 'https://evil.example/?invite=ABCDEF', '', 'nur Text',
    ];
    for (const t of typed) await run(`invite typed: ${JSON.stringify(t).slice(0, 50)}`, 'einladungsLinkNormal', { eingabe: t }, () => pub.einladungsLinkNormal(t));

    // ── the building blocks ─────────────────────────────────────────────────
    const ids = Object.keys(pub.SITE_LIMITS) as Array<keyof typeof pub.SITE_LIMITS>;
    for (const id of ids) {
      for (const p of [undefined, {}, { open: true }, { open: false }, { open: 'ja' }, null]) {
        await run(`open: ${id} ${JSON.stringify(p)}`, 'siteBlockOffen', { blockId: id, payload: p }, () => pub.siteBlockOffen(id, p as never));
      }
      await run(`needs content: ${id}`, 'siteBlockBrauchtInhalt', { blockId: id }, () => pub.siteBlockBrauchtInhalt(id));
    }
    for (const id of ['unbekannt', 'constructor', '__proto__', 'toString']) {
      await run(`needs content: ${id}`, 'siteBlockBrauchtInhalt', { blockId: id }, () => pub.siteBlockBrauchtInhalt(id as never));
      await run(`has content: ${id} {}`, 'siteBlockHatInhalt', { blockId: id, payload: {} }, () => pub.siteBlockHatInhalt(id as never, {}));
      await run(`has content: ${id} none`, 'siteBlockHatInhalt', { blockId: id, payload: undefined }, () => pub.siteBlockHatInhalt(id as never, undefined));
    }
    const long = (n: number, c = 'x') => c.repeat(n);
    const emoji = '😀';
    const raws: Record<string, unknown[]> = {
      kopf: [{}, { heading: 'x', open: true }],
      impressum: [{}, impressum, { ...impressum, name: long(250), ustid: 42 }, { name: '  ', address: '\t' }, { name: `${long(199)}${emoji}` }, ['Name'], 'Name', null, { name: 'A', open: true }],
      app: [{}, { open: false }],
      willkommen: [{ heading: 'Hallo', text: 'Text' }, { heading: long(130), text: long(2_100) }, { heading: '  ', text: '' }, { heading: 'H', open: true }, { heading: 'H', open: 'true' }, { text: 5 }],
      links: [
        { items: [{ title: 'Satzung', url: 'https://bach.example/satzung' }] },
        { items: [{ title: 'Satzung', url: '  https://bach.example/satzung  ' }] },
        { items: [{ title: ' ', url: 'https://bach.example/' }, { title: 'Gut', url: 'http://bach.example/' }, { title: 'Ok', url: 'https://bach.example/ok' }] },
        { items: [null, 'x', ['a'], { title: '', url: '' }, { title: 'T' }] },
        { items: Array.from({ length: 15 }, (_, i) => ({ title: `L${i}`, url: `https://bach.example/${i}` })) },
        { items: [{ title: long(130), url: 'https://bach.example/' }] },
        { items: [{ title: 'Lang', url: `https://bach.example/${long(1_990)}` }] },
        { items: 'nope' }, { items: { 0: { title: 'a', url: 'https://bach.example/' } } }, {}, { items: [], open: true }, { items: [{ title: 'X', url: 'https://bach.example/', extra: 'weg' }] },
      ],
      angebot: [{ heading: 'Unser Angebot', items: [{ title: 'Kurs', text: 'Montags' }] }, { heading: 'Nur Kopf', items: [] }, { heading: 5, items: [{ title: '', text: 'nur Text' }] }, { items: [{ title: long(150), text: long(450) }], open: false, heading: long(140) }],
      beitreten: [
        { heading: 'Mach mit', text: 'Komm vorbei', invite: 'https://app.aregoland.eu/?invite=ABCDEF' },
        { heading: 'Mach mit', text: 'Komm vorbei', invite: 'https://evil.example/?invite=ABCDEF' },
        { heading: 'Mach mit', text: '', invite: '' }, { invite: 7 }, { heading: 'H', text: 'T', invite: 'https://app.aregoland.eu/?invite=ABCDEF', open: true },
      ],
      kontakt: [{ address: 'Bachweg 1', phone: '0123', email: 'a@b.example', hours: 'Mo' }, { phone: long(70) }, { email: '' }],
      news: [{ items: [{ title: 'Fest', text: 'Am Samstag', date: '2026-11-01' }] }, { items: Array.from({ length: 25 }, (_, i) => ({ title: `N${i}`, date: long(30, '1') })) }, { items: [{ date: '2026-11-01' }] }, { items: [{ title: `${long(199)}${emoji}` }] }],
      termine: [{}, { open: true, items: [{ title: 'x' }] }],
      dateien: [{ open: false }],
      'recht:datenschutz': [{ text: 'Wir speichern nichts.' }, { text: long(21_000) }, { text: '' }],
      'recht:agb': [{ text: 'AGB' }, { text: ' \n ' }],
      'recht:widerruf': [{ text: 'Widerruf' }, {}],
    };
    for (const id of ids) {
      for (const raw of raws[id]) {
        const lbl = JSON.stringify(raw)?.slice(0, 60);
        await run(`clean: ${id} ${lbl}`, 'cleanSitePayload', { blockId: id, raw }, () => store.cleanSitePayload(id, raw));
        let clean: unknown;
        try { clean = store.cleanSitePayload(id, raw); } catch { clean = undefined; }
        if (clean !== undefined) await run(`clean has content: ${id} ${lbl}`, 'cleanBlockHasContent', { blockId: id, clean }, () => store.cleanBlockHasContent(id, clean as never));
        await run(`has content: ${id} ${lbl}`, 'siteBlockHatInhalt', { blockId: id, payload: raw }, () => pub.siteBlockHatInhalt(id, raw as never));
        for (const enabled of [true, false]) {
          await run(`check: ${id} ${enabled} ${lbl}`, 'checkSiteBlock', { blockId: id, enabled, raw }, () => store.checkSiteBlock(id, enabled, raw as never));
        }
      }
    }
    for (const id of ['unbekannt', 'constructor', '__proto__', 'hasOwnProperty']) {
      await run(`check: ${id}`, 'checkSiteBlock', { blockId: id, enabled: true, raw: {} }, () => store.checkSiteBlock(id, true, {}));
    }
    await run('clean has content: odd values', 'cleanBlockHasContent', { blockId: 'kontakt', clean: { phone: 0 } }, () => store.cleanBlockHasContent('kontakt', { phone: 0 } as never));
    await run('clean has content: an object', 'cleanBlockHasContent', { blockId: 'kontakt', clean: { phone: {} } }, () => store.cleanBlockHasContent('kontakt', { phone: {} } as never));
    await run('clean has content: items no list', 'cleanBlockHasContent', { blockId: 'news', clean: { items: 'abc' } }, () => store.cleanBlockHasContent('news', { items: 'abc' } as never));
    await run('has content: items a text', 'siteBlockHatInhalt', { blockId: 'news', payload: { items: 'abc' } }, () => pub.siteBlockHatInhalt('news', { items: 'abc' } as never));
    await run('has content: a text payload', 'siteBlockHatInhalt', { blockId: 'willkommen', payload: 'Hallo' }, () => pub.siteBlockHatInhalt('willkommen', 'Hallo' as never));
    await run('has content: a number field', 'siteBlockHatInhalt', { blockId: 'kontakt', payload: { phone: 5 } }, () => pub.siteBlockHatInhalt('kontakt', { phone: 5 } as never));

    // ── the site pot ────────────────────────────────────────────────────────
    for (const s of [S, SM, SB, SI, 'space-other']) {
      await run(`read blocks: ${s}`, 'readSiteBlocks', { spaceId: s }, () => store.readSiteBlocks(s));
      await run(`read page: ${s}`, 'readSitePage', { spaceId: s }, () => store.readSitePage(s));
    }
    const oddStore = JSON.stringify([
      entry(S, '__proto__', true, { text: 'x' }), { ...entry(S, '7', true, { a: 1 }), blockId: 7 }, entry(S, 'kopf', true, {}), entry(S, 'kopf', false, { later: true }),
      null, 'text', { id: `${S}|#page`, spaceId: S, blockId: '#page', updatedAt: T0 }, { id: `${S}|#page`, spaceId: S, blockId: '#page', page: { slug: 'zweite' }, updatedAt: T0 },
    ]);
    await run('read blocks: odd entries', 'readSiteBlocks', { spaceId: S }, () => store.readSiteBlocks(S), { store: { [SITE]: oddStore } });
    await run('read page: odd entries', 'readSitePage', { spaceId: S }, () => store.readSitePage(S), { store: { [SITE]: oddStore } });
    const oddKeys = JSON.stringify([
      entry(S, '__proto__', true, { text: 'x' }), { ...entry(S, '7', true, { a: 1 }), blockId: 7 }, entry(S, 'kopf', true, {}), entry(S, 'kopf', false, { later: true }),
      { ...entry(S, 'x', true, {}), blockId: null }, { ...entry(S, 'y', 1, 'Text') }, { id: `${S}|#page`, spaceId: S, blockId: '#page', updatedAt: T0 }, { id: `${S}|#page`, spaceId: S, blockId: '#page', page: { slug: 'zweite' }, updatedAt: T0 },
    ]);
    await run('read blocks: odd keys', 'readSiteBlocks', { spaceId: S }, () => store.readSiteBlocks(S), { store: { [SITE]: oddKeys } });
    await run('read page: the first of two', 'readSitePage', { spaceId: S }, () => store.readSitePage(S), { store: { [SITE]: oddKeys } });
    await run('keep page: onto the first of two', 'keepSitePage', { spaceId: S, patch: { slug: 'dritte' }, patchKeys: Object.keys({ slug: 'dritte' }) }, () => store.keepSitePage(S, { slug: 'dritte' }), { store: { [SITE]: oddKeys } });
    await run('keep block: onto odd keys', 'keepSiteBlock', { spaceId: S, blockId: 'kopf', enabled: true, clean: {} }, () => store.keepSiteBlock(S, 'kopf', true, {}), { store: { [SITE]: oddKeys } });
    await run('packet: odd keys', 'buildSitePacket', { spaceId: S }, () => node.buildSitePacket(S), { store: { [SITE]: oddKeys }, lang: null });
    await run('read blocks: no store', 'readSiteBlocks', { spaceId: S }, () => store.readSiteBlocks(S), { store: { [SITE]: null } });
    await run('read blocks: not a list', 'readSiteBlocks', { spaceId: S }, () => store.readSiteBlocks(S), { store: { [SITE]: '{"a":1}' } });
    await run('read page: no store', 'readSitePage', { spaceId: S }, () => store.readSitePage(S), { store: { [SITE]: null } });
    await run('keep block: a new one', 'keepSiteBlock', { spaceId: S, blockId: 'kontakt', enabled: true, clean: { address: 'Bachweg 1', phone: '', email: '', hours: '' } }, () => store.keepSiteBlock(S, 'kontakt', true, { address: 'Bachweg 1', phone: '', email: '', hours: '' }));
    await run('keep block: replaced', 'keepSiteBlock', { spaceId: S, blockId: 'willkommen', enabled: false, clean: { heading: 'Neu', text: '' } }, () => store.keepSiteBlock(S, 'willkommen', false, { heading: 'Neu', text: '' }));
    await run('keep block: into an empty store', 'keepSiteBlock', { spaceId: SB, blockId: 'kopf', enabled: true, clean: {} }, () => store.keepSiteBlock(SB, 'kopf', true, {}), { store: { [SITE]: null } });
    await run('keep page: slug added', 'keepSitePage', { spaceId: S, patch: { slug: 'bach' }, patchKeys: Object.keys({ slug: 'bach' }) }, () => store.keepSitePage(S, { slug: 'bach' }));
    await run('keep page: a new page', 'keepSitePage', { spaceId: SB, patch: { slug: 'ohne', impressumSnapshot: { name: 'X' } }, patchKeys: ['slug', 'impressumSnapshot'] }, () => store.keepSitePage(SB, { slug: 'ohne', impressumSnapshot: { name: 'X' } }));
    await run('keep page: undefined in the patch', 'keepSitePage', { spaceId: S, patch: { impressumSnapshot: { name: 'Y' } }, patchKeys: ['slug', 'impressumSnapshot'] }, () => store.keepSitePage(S, { slug: undefined, impressumSnapshot: { name: 'Y' } }));
    await run('keep page: the second of two', 'keepSitePage', { spaceId: S, patch: { slug: 'dritte' }, patchKeys: Object.keys({ slug: 'dritte' }) }, () => store.keepSitePage(S, { slug: 'dritte' }), { store: { [SITE]: oddStore } });

    // ── publishing a block ──────────────────────────────────────────────────
    const siblings = loadOwnLinkedDeviceIds();
    const publish = (label: string, spaceId: string, blockId: string, enabled: boolean, payload: unknown, st?: Record<string, string | null>) =>
      run(`publish: ${label}`, 'publishSiteBlock', { spaceId, blockId, enabled, payload }, async () => {
        const out = await pub.publishSiteBlock(spaceId, blockId as never, enabled, payload as never);
        await new Promise((r) => setTimeout(r, 0));
        return out;
      }, st ? { store: st } : {});
    await publish('kept', S, 'kontakt', true, { address: 'Bachweg 1', phone: long(70), extra: 'x' });
    await publish('switched off', S, 'willkommen', false, { heading: '', text: '' });
    await publish('impressum off', S, 'impressum', false, impressum);
    await publish('impressum empty', S, 'impressum', true, {});
    await publish('an empty block', S, 'willkommen', true, { heading: ' ' });
    await publish('a bad link', S, 'links', true, { items: [{ title: 'X', url: 'http://bach.example/' }] });
    await publish('a foreign invite', S, 'beitreten', false, { invite: 'https://evil.example/' });
    await publish('join incomplete', S, 'beitreten', true, { heading: 'H', text: '', invite: 'https://app.aregoland.eu/?invite=ABCDEF' });
    await publish('an unknown block', S, 'unbekannt', true, {});
    await publish('not the founder', SM, 'willkommen', true, { heading: 'H', text: 'T' });
    await publish('an unknown house', 'space-nowhere', 'willkommen', true, { heading: 'H', text: 'T' });
    await publish('no identity', S, 'willkommen', true, { heading: 'H', text: 'T' }, { aregoland_identity: null });
    await run('fetch blocks: the house', 'fetchSiteBlocks', { spaceId: S }, () => pub.fetchSiteBlocks(S));
    await run('fetch blocks: impressum only', 'fetchSiteBlocks', { spaceId: SI }, () => pub.fetchSiteBlocks(SI));

    // ── the packet for the house's node ─────────────────────────────────────
    const downloads: Record<string, string> = {};
    for (const s of [S, SM, SB, SI]) downloads[s] = JSON.stringify(await publicDownloadsWire(s));
    const roster: Record<string, string> = {};
    for (const sp of spaces) roster[sp.id] = JSON.stringify(wishNodeRoster(sp as never));
    const docLang = (lang: string | null) => {
      if (lang === null) delete g.document;
      else g.document = { documentElement: { lang } };
    };
    const packet = (label: string, spaceId: string, lang: string | null, st?: Record<string, string | null>) =>
      run(`packet: ${label}`, 'buildSitePacket', { spaceId }, async () => {
        docLang(lang);
        try { return await node.buildSitePacket(spaceId); } finally { docLang(null); }
      }, { ...(st ? { store: st } : {}), lang });
    await packet('the house', S, null);
    await packet('in English', S, 'en-GB');
    await packet('an empty lang', S, '');
    await packet('upper case', S, 'DE-at');
    await packet('one letter', S, 'x');
    await packet('impressum only', SI, null);
    await packet('no blocks', SB, null);
    await packet('not the founder', SM, null);
    await packet('no events', S, null, { [EVENTS(S)]: null });
    await packet('a bad slug', S, null, { [SITE]: JSON.stringify([entry(S, '#page', undefined, undefined, { page: { slug: 'Ä-haus' } }), entry(S, 'kopf', true, {})]) });
    await packet('an upper slug', S, null, { [SITE]: JSON.stringify([entry(S, '#page', undefined, undefined, { page: { slug: 'VEREIN-Bach' } }), entry(S, 'kopf', true, {})]) });
    await packet('a kelvin slug', S, null, { [SITE]: JSON.stringify([entry(S, '#page', undefined, undefined, { page: { slug: 'Kelvin' } }), entry(S, 'kopf', true, {})]) });
    await packet('an empty slug', S, null, { [SITE]: JSON.stringify([entry(S, '#page', undefined, undefined, { page: { slug: '' } }), entry(S, 'kopf', true, {})]) });
    await packet('no page entry', S, null, { [SITE]: JSON.stringify([entry(S, 'kopf', true, {})]) });
    await packet('only off blocks', S, null, { [SITE]: JSON.stringify([entry(S, '#page', undefined, undefined, { page: { slug: 'bach' } }), entry(S, 'kopf', false, {}), entry(S, 'news', 'ja', { items: [] })]) });
    await packet('no identity', S, null, { aregoland_identity: null });

    // ── the public events ───────────────────────────────────────────────────
    const evs = [
      { post_id: 'p-1', title: 'Fest', event_date: '2026-11-01', public: true },
      { post_id: 'p-2', title: 'Intern', event_date: '2026-11-02', public: false },
      { post_id: 'p-3', title: 'Ohne', event_date: '2026-11-03' },
      { post_id: 'p-4', title: 'Text', event_date: '2026-11-04', public: 'true' },
      { post_id: 'p-5', title: 'Lang', event_date: '2026-11-05', event_time: null, rrule: 'FREQ=WEEKLY', public: true, extra: 'bleibt' },
    ];
    await run('events: the public ones', 'noteSiteEvents', { spaceId: SB, events: evs }, () => node.noteSiteEvents(SB, evs));
    await run('events: none public', 'noteSiteEvents', { spaceId: S, events: [evs[1]] }, () => node.noteSiteEvents(S, [evs[1]]));
    await run('events: empty', 'noteSiteEvents', { spaceId: S, events: [] }, () => node.noteSiteEvents(S, []));

    // ── what the page tab says about the node ───────────────────────────────
    const n = (id: string, extra: Record<string, unknown>) => ({
      id, space_id: S, label: '', status: 'active', scoped_rooms: [], public_key: JSON.stringify(keys.publicKeyJwk), added_by: D, added_at: 1, is_online: false, ...extra,
    });
    const nodeLists: Array<[string, unknown[]]> = [
      ['none', []],
      ['only a room node', [n('node-room00000001', { scoped_rooms: ['r1'] })]],
      ['revoked', [n('node-gone00000001', { status: 'revoked' })]],
      ['no domain', [n('node-nodomain0001', { label: '  Keller  ' })]],
      ['no domain, no label', [n('node-nodomain0002', { label: '   ' })]],
      ['http domain', [n('node-http00000001', { page_url: 'http://bach.example' })]],
      ['a domain offline', [n('node-dom000000001', { label: 'Keller', page_url: 'https://bach.example' })]],
      ['the online one wins', [n('node-dom000000001', { label: 'A', page_url: 'https://a.example' }), n('node-dom000000002', { label: 'B', page_url: 'https://b.example', is_online: true })]],
      ['a domain after a wide one', [n('node-wide00000001', { label: 'Erst' }), n('node-dom000000003', { label: '', page_url: 'https://c.example' })]],
    ];
    const me = JSON.parse(identityText);
    for (const [label, list] of nodeLists) {
      nodesAnswer = { nodes: list };
      reset();
      const nodes = await readSpaceNodes(S, D, getSigningKey(me), keys.publicKeyJwk);
      await run(`node state: ${label}`, 'pageNodeState', { nodes }, async () => {
        nodesAnswer = { nodes: list };
        return node.pageNodeState(S);
      });
    }
    nodesAnswer = { nodes: [] };
    reset();
    for (const k of watched()) ls.removeItem(k);
    ls.removeItem('aregoland_identity');
    return {
      note: 'Card 6 public site, slice f (4016f): every case is one web function of space-site-store.ts, space-site-publish.ts or space-site-node.ts with its arguments (args, each JSON text) and its answer (ret, JSON text; a throw is {"throws": name}); a case reads `store` unless it names its own, `after` holds the keys a writing case changed (null = removed). `urls` is every text new URL read with the parts the site reads (null = it threw), `siblings` this device\'s linked devices, `roster` the node roster of each house, `downloads` its public file rows, `lang` the page language a packet case ran under (null = no document).',
      store: baseStore,
      me: D,
      siblings: JSON.stringify(siblings),
      roster,
      downloads,
      urls,
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.URL = RealURL;
    g.fetch = realFetch;
    delete g.document;
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation);
    else delete g.location;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null; after?: unknown }>;
  const any = (what: string, ok: (c: (typeof cases)[number]) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-site: no case where ${what}`);
  };
  any('a block was published', (c) => c.fn === 'publishSiteBlock' && c.ret === '{"ok":true}' && !!c.after);
  any('the founder was refused', (c) => c.fn === 'publishSiteBlock' && (c.ret ?? '').includes('block_not_founder'));
  any('a packet was built', (c) => c.fn === 'buildSitePacket' && (c.ret ?? '').includes('"public-site"'));
  any('an invite link was normalised', (c) => c.fn === 'einladungsLinkNormal' && (c.ret ?? 'null') !== 'null');
  any('a node serves a domain', (c) => c.fn === 'pageNodeState' && (c.ret ?? '').includes('"domain"'));
  any('a check threw', (c) => c.fn === 'checkSiteBlock' && (c.ret ?? '').includes('throws'));
  if (cases.length < 200) problems.push(`house-site: only ${cases.length} cases`);
  return problems;
}
