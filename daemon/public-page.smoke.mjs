// 3400t — the house's public page on the node (daemon/public-page.js), against
// the real module, a real sqlite and a real HTTP listener.
//
// Held here:
//   • Only the FOUNDER's sealed `node_site` packet sets the page; a member's
//     is ignored, an older one does not overwrite, one without a complete
//     Impressum is refused and the old page stays.
//   • Every field is rebuilt: a block or field the rules do not know never
//     goes out; events and files only with their switch.
//   • `/public-space/<slug>` answers in the shape the page always read, with
//     the node's signature (`node_proof`) that verifies against the node key;
//     a foreign slug is a 404, `/public-root` names the house.
//   • `/calendar.ics` only with the events block; the page files answer, a
//     path out of the folder does not.
//   • `POST /report` needs no account, keeps no address, goes SEALED to the
//     founder's devices only, refuses an unknown target, stops at the hourly
//     limit; the founder can ask for the reports again; a withdrawn page is gone.
//
// Run:  node daemon/public-page.smoke.mjs

import Database from 'better-sqlite3';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { get as httpsGet } from 'https';
import { tmpdir } from 'os';
import { join } from 'path';
import { createPublicPage, startPublicPageServer, pageProofCanonical, REPORT_LIMIT } from './public-page.js';
import { sealFor, openSealed } from './wishes-crypto.js';
import { importPrivateKey } from './identity.js';
import { createHandlers } from './handlers.js';

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }

const { subtle } = globalThis.crypto;
async function keyPair() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { pub: await subtle.exportKey('jwk', kp.publicKey), priv: await subtle.exportKey('jwk', kp.privateKey) };
}

const NODE_ID = 'node-3400t';
const SPACE_ID = 'space-3400t';
const node = await keyPair();
const founder = await keyPair();
const founderDevice = 'AC-founder-dev-1';
const frames = [];
let clock = Date.parse('2026-10-18T12:00:00Z');

const db = new Database(':memory:');
const page = createPublicPage({
  db, nodeId: NODE_ID, spaceId: SPACE_ID,
  privateKeyJwk: node.priv, publicKeyJwk: node.pub, signKey: await importPrivateKey(node.priv),
  send: (f) => { frames.push(f); return true; },
  now: () => clock,
});

const fullPage = {
  slug: 'Musterhaus',
  space: { name: 'Musterhaus', description: 'Ein Haus', language: 'de', tags: ['a'], created_at: '2026-01-01T00:00:00.000Z', al_h_id: 'AL-H-1001D', member_count: 7 },
  blocks: {
    impressum: { name: 'Max Muster', address: 'Weg 1, 12345 Ort', contact: 'max@example.org', evil: 'x' },
    willkommen: { heading: 'Hallo', text: 'Willkommen' },
    termine: {},
    dateien: {},
    unbekannt: { text: 'darf nicht hinaus' },
    news: { items: [] },
  },
  events: [
    { post_id: 'post-abc', title: 'Fest', event_date: '2026-11-01', event_time: '18:00', public: true, description: 'Kommt', secret: 'x' },
    { post_id: 'post-def', title: 'Intern', event_date: '2026-11-02', public: false },
  ],
  downloads: [
    { entry_id: 'scdl-12345678-1234-1234-1234-123456789abc', title: 'Antrag', file_name: 'a.pdf', size_bytes: 10, content_hash: 'a'.repeat(64), public_url: 'https://cloud.example.org/a.pdf', updated_at: '2026-10-17T09:30:00.000Z' },
    { entry_id: 'scdl-12345678-1234-1234-1234-123456789abd', title: 'Http', file_name: 'b.pdf', content_hash: 'b'.repeat(64), public_url: 'http://plain.example.org/b.pdf', updated_at: 'gestern' },
  ],
};
const reportTo = [{ device_id: founderDevice, key_jwk: { kty: 'EC', crv: 'P-256', x: founder.pub.x, y: founder.pub.y } }];

async function frame(payload, fromFounder = true) {
  return { type: 'node_site', space_id: SPACE_ID, from: founderDevice, from_founder: fromFounder, enc: await sealFor(NODE_ID, node.pub, payload) };
}
const publish = (ts, p = fullPage) => ({ kind: 'public-site', op: 'publish', space_id: SPACE_ID, ts, page: p, report_to: reportTo });

// ── The founder's packet ─────────────────────────────────────────────────────
await page.handleFrame(await frame(publish('2026-10-18T10:00:00Z'), false));
ok(page.page() === null, 'a member (not the founder) sets no page');

const handlers = createHandlers({ store: null, storage: null, log: () => {}, publicPage: page, spaceId: SPACE_ID });
ok(await handlers.dispatch(await frame(publish('2026-10-18T10:00:00Z'))) === true, 'the node line hands `node_site` to the page');
const p1 = page.page();
ok(p1?.slug === 'musterhaus', 'the founder sets the page (slug folded to lower case)');
ok(!('unbekannt' in p1.blocks) && !('evil' in p1.blocks.impressum), 'a block or field the rules do not know is dropped');
ok(!('news' in p1.blocks), 'an empty content block publishes nothing (P16)');
ok(p1.events.length === 1 && p1.events[0].title === 'Fest' && !('secret' in p1.events[0]), 'only public events, rebuilt');
ok(p1.downloads.length === 2 && p1.downloads[1].public_url === null, 'a file link that is not https goes out without link');
// 3568x: the release date the founder's app sends is what the page's big view shows as „Geteilt am“.
ok(p1.downloads[0].updated_at === '2026-10-17T09:30:00.000Z' && p1.downloads[1].updated_at === null, 'a download keeps its release date; one that is no date goes out without');

await page.handleFrame(await frame(publish('2026-10-18T09:00:00Z', { ...fullPage, space: { ...fullPage.space, name: 'Alt' } })));
ok(page.page().space.name === 'Musterhaus', 'an older packet does not overwrite');

const noImp = { ...fullPage, blocks: { ...fullPage.blocks, impressum: { name: 'Max', address: '', contact: 'x' } } };
await page.handleFrame(await frame(publish('2026-10-18T11:00:00Z', noImp)));
ok(page.page().blocks.impressum.address === 'Weg 1, 12345 Ort', 'without a complete Impressum the packet is refused, the old page stays');

ok(await page.handleFrame({ type: 'node_site', space_id: SPACE_ID, from_founder: true, enc: 'AAAA' }) === true && page.page().slug === 'musterhaus', 'a packet that does not open is dropped');

// ── HTTP ─────────────────────────────────────────────────────────────────────
const assets = mkdtempSync(join(tmpdir(), 'page-3400t-'));
mkdirSync(join(assets, 'assets'));
writeFileSync(join(assets, 'public.html'), '<!doctype html><div id="root"></div>');
writeFileSync(join(assets, 'assets', 'public-1.js'), 'console.log(1)');
writeFileSync(join(assets, 'secret.txt'), 'nein');
const server = await startPublicPageServer({ publicPage: page, port: 0, host: '127.0.0.1', assetsDir: assets });
const base = `http://127.0.0.1:${server.address().port}`;
const get = (path, init) => fetch(base + path, init);

const root = await (await get('/public-root')).json();
ok(root.slug === 'musterhaus', '/public-root names the house');

const r1 = await get('/public-space/MusterHaus');
const data = await r1.json();
ok(r1.status === 200 && data.slug === 'musterhaus' && data.space.id === SPACE_ID && data.space.name === 'Musterhaus', 'page data in the old shape (slug, space)');
ok(data.impressum.name === 'Max Muster' && data.site.blocks.willkommen.heading === 'Hallo' && Array.isArray(data.events) && Array.isArray(data.downloads), 'impressum, blocks, events, downloads in place');
ok(data.space.member_count === undefined && data.show_member_count === false, 'no member count without the head block');
const pub = await subtle.importKey('jwk', data.node_proof.key_jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
const sigOk = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(data.node_proof.signature, 'base64'), new TextEncoder().encode(pageProofCanonical(NODE_ID, data)));
ok(sigOk && data.node_proof.key_jwk.x === node.pub.x, 'the node signs its page (node_proof verifies with the node key)');
const tampered = { ...data, space: { ...data.space, name: 'Fremd' } };
ok(!(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(data.node_proof.signature, 'base64'), new TextEncoder().encode(pageProofCanonical(NODE_ID, tampered)))), 'a changed page does not verify');
ok((await get('/public-space/anderes')).status === 404, 'a foreign slug is a 404');
ok((await get('/public-space/musterhaus', { headers: { 'If-None-Match': r1.headers.get('etag') } })).status === 304, 'unchanged page answers 304');

const ics = await get('/calendar.ics');
const icsText = await ics.text();
ok(ics.status === 200 && icsText.includes('SUMMARY:Fest') && !icsText.includes('Intern'), '/calendar.ics carries the public events');
ok(ics.headers.get('access-control-allow-origin') === '*', '/calendar.ics may be read from every origin (3791: calendar web apps, the test run)');
ok((await get('/')).status === 200 && (await get('/musterhaus')).status === 200, 'the page files answer at / and /<slug>');
ok((await get('/assets/public-1.js')).status === 200, 'the page build files answer');
ok((await get('/secret.txt')).status === 404 && (await get('/assets/..%2Fsecret.txt')).status === 404 && (await get('/../secret.txt')).status === 404, 'nothing else from the folder, no way out of it');

// ── Reports ──────────────────────────────────────────────────────────────────
frames.length = 0;
const post = (body) => get('/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const rep = await post({ target: { kind: 'block', id: 'willkommen' }, reasons: ['copyright', 'nonsense', 'copyright'], note: 'Mein Foto', contact: 'a@example.org', name: 'A', good_faith: true });
ok(rep.status === 202, 'a report without account is taken (202)');
ok(frames.length === 1 && frames[0].type === 'node_report_send' && frames[0].target_user_id === founderDevice, 'it goes sealed to the founder device only');
const opened = await openSealed(founder.priv, founderDevice, frames[0].enc);
ok(opened?.kind === 'public-report' && opened.report.target.id === 'willkommen' && opened.report.reasons.join() === 'copyright', 'the founder opens it; reasons cleaned');
ok(opened?.report.quote === 'Hallo\nWillkommen', 'the report carries the words of the reported Bereich');
ok(opened.report.good_faith === true && opened.report.contact === 'a@example.org', 'good faith and contact as given');
ok(!JSON.stringify(opened).includes('127.0.0.1') && !/"ip"/i.test(JSON.stringify(opened)), 'no address in the report');
ok(!(await openSealed(node.priv, NODE_ID, frames[0].enc)), 'nobody but the founder device opens it');
ok((await post({ target: { kind: 'file', id: 'scdl-nope' } })).status === 400, 'an unknown target is refused');
ok((await post({ target: { kind: 'block', id: 'ausgedacht' } })).status === 400, 'a Bereich the page does not have is refused');
frames.length = 0;
const recht = await post({ target: { kind: 'block', id: 'recht', title: 'Rechtliches' } });
const rechtOpened = frames[0] ? await openSealed(founder.priv, founderDevice, frames[0].enc) : null;
ok(recht.status === 202 && rechtOpened?.report.target.id === 'recht' && rechtOpened.report.target.title === 'Rechtliches', '„Rechtliches“ can be reported, with its title');
ok(recht.headers.get('access-control-allow-origin') === '*', 'the form answers any origin (the app sends from its own)');
const pre = await get('/report', { method: 'OPTIONS', headers: { Origin: 'https://app.aregoland.eu', 'Access-Control-Request-Method': 'POST' } });
ok(pre.status === 204 && pre.headers.get('access-control-allow-methods')?.includes('POST'), 'the preflight is answered');
ok((await post({ contact: 'kein mail' })).status === 400, 'a contact that is no e-mail is refused');
ok((await post({})).status === 202, 'nothing is required');

frames.length = 0;
await page.handleFrame(await frame({ kind: 'public-site', op: 'reports', space_id: SPACE_ID, ts: '2026-10-18T11:30:00Z' }));
ok(frames.length === 3, 'the founder asks again and gets every kept report');

let last = 0;
for (let i = 0; i < REPORT_LIMIT.max; i++) last = (await post({ note: `n${i}` })).status;
ok(last === 429, 'the hourly limit stops a flood (429)');
clock += REPORT_LIMIT.windowMs + 1;
ok((await post({ note: 'later' })).status === 202, 'an hour later it takes again');
clock += 91 * 24 * 60 * 60 * 1000;
await post({ note: 'much later' });
ok(page.status().reports === 1, 'reports leave after 90 days');

frames.length = 0;
ok(await page.requestFromFounder() === 1 && frames[0]?.type === 'node_report_send' && frames[0].target_user_id === founderDevice, 'the node asks the founder\'s devices for the page when its line comes up');
const ask = await openSealed(founder.priv, founderDevice, frames[0].enc);
ok(ask?.kind === 'public-site' && ask.op === 'request' && ask.space_id === SPACE_ID, 'the ask is sealed to the founder and says what it wants');

// 3400w — the same door over TLS, for a proxy on another machine that pins the certificate.
const tlsDir = mkdtempSync(join(tmpdir(), 'page-tls-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '1', '-subj', '/CN=kz-node-page.intern',
  '-addext', 'subjectAltName=DNS:kz-node-page.intern', '-keyout', join(tlsDir, 'key.pem'), '-out', join(tlsDir, 'cert.pem')], { stdio: 'ignore' });
const tlsServer = await startPublicPageServer({ publicPage: page, port: 0, host: '127.0.0.1', assetsDir: assets, tls: { certFile: join(tlsDir, 'cert.pem'), keyFile: join(tlsDir, 'key.pem') } });
const tlsRoot = await new Promise((done, fail) => {
  httpsGet({ host: '127.0.0.1', port: tlsServer.address().port, path: '/public-root', servername: 'kz-node-page.intern', ca: readFileSync(join(tlsDir, 'cert.pem')) }, (r) => {
    let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => done(JSON.parse(b)));
  }).on('error', fail);
});
ok(tlsRoot.slug === 'musterhaus', 'with a certificate the page answers over TLS (the pinned certificate is accepted)');
const plainRefused = await fetch(`http://127.0.0.1:${tlsServer.address().port}/public-root`).then(() => false, () => true);
ok(plainRefused, '… and plain HTTP gets no page there');
tlsServer.close();
rmSync(tlsDir, { recursive: true, force: true });

await page.handleFrame(await frame({ kind: 'public-site', op: 'withdraw', space_id: SPACE_ID, ts: '2026-10-18T13:00:00Z' }));
ok((await get('/public-space/musterhaus')).status === 404 && (await get('/public-root').then((r) => r.json())).slug === '', 'a withdrawn page is gone');
ok((await post({ note: 'x' })).status === 404, 'no page, no report form');

server.close();
rmSync(assets, { recursive: true, force: true });
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
