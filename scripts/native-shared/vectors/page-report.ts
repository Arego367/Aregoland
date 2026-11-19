/**
 * Page-report vectors (N2, cover 4457 piece 6, card 0.1.104 „Public pages and
 * houses"): a report about a house's public page — written by the web app's
 * own code in `src/app/lib/page-report.ts` before its rules ran on the core:
 *
 *   * cleaning a text, an e-mail and the reasons, the same on every side;
 *   * the node's canonical form of its page and whether its signature holds
 *     (signed, changed, unsigned, broken keys and signatures);
 *   * the words of the reported part for every kind of Bereich;
 *   * the canonical form of a report and its fingerprint;
 *   * the bodies to the node and to us;
 *   * the handover into the app (what is packed, what is read back);
 *   * the readable lines for the PDF and `meldung.txt`.
 *
 * Every step: its input as JSON text, the answer as JSON text (or what it
 * threw). The node key and its signature are fixed (made once with WebCrypto;
 * ECDSA signs with a random k). The committed file is the web app's behaviour
 * from before the switch (`core/tests/vectors_page_report.rs`).
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { installEnv } from './env';

type Step = { op: string; label: string; input: string; ret: string | null; error: string | null };

const KEY = { kty: 'EC', crv: 'P-256', x: 'HOs0g_XN09PK4x9pKeLdXI5nogLPJQNI-RaBBYc0ZRw', y: 'rR-xFezSZ4SfHz_xO6aPQktCnvj5RrDbBqZ2shpZVWw' };
const SIG = 'ZYPiFqGhf9EWRSGQIfgngk1uGUsZ6wns2jVeynD7D6sZjH0QoBz7ZjsTlAFFee+7J57dnJKxmcB2Ay7ZpGDUmg==';

export const PAGE = {
  slug: 'haus', space: { id: 'S1', name: 'Gartenhaus  ', description: 'Wir gärtnern\r\nzusammen', al_h_id: 'ALH-1' },
  impressum: { name: 'Anna', address: 'Weg 1', contact: 'a@b.de', vertretung: '', register: 'HRB 1', ustid: 'DE1' },
  events: [{ post_id: 'e1', title: 'Fest', event_date: '2026-12-01', event_time: '18:00', event_location: 'Hof', description: null }, { title: 'Ohne Datum' }],
  downloads: [{ entry_id: 'd1', title: 'Plan', file_name: 'plan.pdf', content_hash: 'h' }, { file_name: 'x.txt' }],
  site: { blocks: {
    willkommen: { heading: 'Hallo', text: 'Schön, dass du da bist 🌱' },
    beitreten: { heading: '', text: '   ' },
    links: { items: [{ title: 'Web', url: 'https://x.de' }, { url: 'https://y.de' }, 5, { title: 7 }] },
    angebot: { heading: 'Angebot', items: [{ title: 'Beete', text: 'zu vergeben' }] },
    news: { items: [{ date: '2026-11-01', title: 'Neu', text: 'Kompost' }] },
    kontakt: { address: 'Weg 1', phone: '0123', email: 'a@b.de', hours: 'Mo' },
    'recht:datenschutz': { text: 'DS' }, 'recht:agb': { text: 'AGB' }, 'recht:widerruf': { text: 12 },
    eigenes: { b: [1, { z: 1, a: null, writeProof: 'x' }], a: 'ä', 'Z': true, 'é': 1.5 },
  } },
};

export async function build() {
  const env = installEnv('page-report-vectors-4457g');
  try {
    const P = await import('../../../src/app/lib/page-report');
    const steps: Step[] = [];
    const st = async (op: string, label: string, input: unknown, run: () => unknown) => {
      let ret: string | null = null;
      let error: string | null = null;
      try { ret = JSON.stringify((await run()) ?? null); } catch (e) { error = `threw ${(e as Error).name}`; }
      steps.push({ op, label, input: JSON.stringify(input), ret, error });
    };
    const signed = { ...PAGE, node_proof: { v: 1, node_id: 'node-1', key_jwk: KEY, signature: SIG } };

    // The limits: single constants before 4457ab, `PAGE_REPORT_LIMITS` since; the version as the canonical form writes it.
    const M = P as unknown as Record<string, unknown> & { PAGE_REPORT_LIMITS?: { note: number; name: number; contact: number } };
    const probe = { snapshot: { url: '', host: '', slug: '', house: '', seenAt: 0, data: {} }, target: { kind: 'house', id: null, title: null }, reasons: [], note: '', name: '', goodFaith: false, contact: '' };
    await st('tables', 'reasons, words, limits', {}, async () => ({
      reasons: P.PAGE_REPORT_REASONS, words: P.PAGE_REPORT_REASON_WORD,
      note: M.PAGE_REPORT_LIMITS?.note ?? M.PAGE_REPORT_NOTE_MAX, name: M.PAGE_REPORT_LIMITS?.name ?? M.PAGE_REPORT_NAME_MAX, contact: M.PAGE_REPORT_LIMITS?.contact ?? M.PAGE_REPORT_CONTACT_MAX,
      version: JSON.parse(await P.pageReportCanonical(probe as never)).v, prefix: P.HANDOVER_PREFIX,
    }));

    const texts: unknown[] = ['  a\r\nb\rc  ', '\u0000x\u0007\u0008\t\u000b\u001fy\u007f', ' ﻿  z 　', 5, null, '', 'äöü🌱'.repeat(3), '\ud83c', 'abcdef'];
    for (const value of texts) for (const max of [3, 4000]) await st('cleanText', String(max), { value, max }, () => P.cleanText(value, max));
    for (const value of ['a@b.de', ' a@b.de ', 'a@b', 'a@@b.de', 'a b@c.de', '@b.de', 'a@.de', 'a@b.d', 'a@b.c.de', 'x'.repeat(65) + '@b.de', 'x'.repeat(64) + '@b.de', 'a@' + 'b'.repeat(190) + '.de', 'a@' + 'b'.repeat(191) + '.de', 'a@b.de\n', 7, 'ä@ö.üü'])
      await st('cleanContact', '', { value }, () => P.cleanContact(value));
    for (const list of [['spam', 'insult', 'spam', 'x'], [], ['other', 'copyright', 'mobbing', 'threat', 'inappropriate', 'spam', 'insult'], 'insult and spam', [1, null]])
      await st('cleanReasons', '', { list }, () => P.cleanReasons(list as never));

    for (const value of [PAGE, null, 'x', 1.5e21, [null, 'a', { b: 1 }], { writeProof: 1, a: { writeProof: 2, c: 3 } }, { b: 1, a: 2, B: 0, 'é': 1, 'Z': 1, '10': 1, '9': 1 }, true, -0])
      await st('canonical', '', { value }, () => P.canonicalValue(value));
    await st('proofCanonical', 'signed page', { nodeId: 'node-1', data: signed }, () => P.pageProofCanonical('node-1', signed as never));

    const verifies: Array<[string, unknown]> = [
      ['signed', signed],
      ['page changed', { ...signed, slug: 'anders' }],
      ['no proof', PAGE],
      ['proof null', { ...PAGE, node_proof: null }],
      ['proof 0', { ...PAGE, node_proof: 0 }],
      ['v 2', { ...signed, node_proof: { ...signed.node_proof, v: 2 } }],
      ['node id a number', { ...signed, node_proof: { ...signed.node_proof, node_id: 1 } }],
      ['other node id', { ...signed, node_proof: { ...signed.node_proof, node_id: 'node-2' } }],
      ['no key', { ...signed, node_proof: { ...signed.node_proof, key_jwk: null } }],
      ['key a text', { ...signed, node_proof: { ...signed.node_proof, key_jwk: 'k' } }],
      ['key RSA', { ...signed, node_proof: { ...signed.node_proof, key_jwk: { ...KEY, kty: 'RSA' } } }],
      ['key P-384', { ...signed, node_proof: { ...signed.node_proof, key_jwk: { ...KEY, crv: 'P-384' } } }],
      ['key without y', { ...signed, node_proof: { ...signed.node_proof, key_jwk: { ...KEY, y: '' } } }],
      ['key off the curve', { ...signed, node_proof: { ...signed.node_proof, key_jwk: { ...KEY, y: KEY.x } } }],
      ['key short', { ...signed, node_proof: { ...signed.node_proof, key_jwk: { ...KEY, x: 'AAAA' } } }],
      ['signature not base64', { ...signed, node_proof: { ...signed.node_proof, signature: '!!!' } }],
      ['signature short', { ...signed, node_proof: { ...signed.node_proof, signature: SIG.slice(0, 40) } }],
      ['signature with spaces', { ...signed, node_proof: { ...signed.node_proof, signature: ` ${SIG.slice(0, 20)}\n${SIG.slice(20)} ` } }],
      ['signature flipped', { ...signed, node_proof: { ...signed.node_proof, signature: 'A' + SIG.slice(1) } }],
    ];
    for (const [label, data] of verifies) await st('verify', label, { data }, () => P.verifyNodeProof(data as never));

    const targets = [{ kind: 'house', id: null, title: null }, ...['willkommen', 'beitreten', 'links', 'angebot', 'news', 'kontakt', 'termine', 'dateien', 'recht', 'eigenes', 'fehlt', 'constructor', '__proto__', 'toString'].map((id) => ({ kind: 'block', id, title: `T ${id}` })), { kind: 'block', id: null, title: null }];
    for (const target of targets) await st('quote', String(target.id), { data: PAGE, target }, () => P.pageQuote(PAGE as never, target as never));
    const odd: Array<[string, unknown, unknown]> = [
      ['empty page, house', {}, targets[0]],
      ['empty page, termine', {}, { kind: 'block', id: 'termine', title: null }],
      ['empty page, recht', {}, { kind: 'block', id: 'recht', title: null }],
      ['blocks null', { site: { blocks: null } }, { kind: 'block', id: 'willkommen', title: null }],
      ['events an object', { events: { a: 1 } }, { kind: 'block', id: 'termine', title: null }],
      ['an event null', { events: [null] }, { kind: 'block', id: 'termine', title: null }],
      ['a link null', { site: { blocks: { links: { items: [null] } } } }, { kind: 'block', id: 'links', title: null }],
      ['items not a list', { site: { blocks: { links: { items: 'x' } } } }, { kind: 'block', id: 'links', title: null }],
      ['own block 0', { site: { blocks: { eigen: 0 } } }, { kind: 'block', id: 'eigen', title: null }],
      ['own block a text', { site: { blocks: { eigen: 'Text' } } }, { kind: 'block', id: 'eigen', title: null }],
      ['space a text', { space: 'x' }, targets[0]],
    ];
    for (const [label, data, target] of odd) await st('quote', label, { data, target }, () => P.pageQuote(data as never, target as never));

    const snapshot = { url: 'https://haus.example/haus#termine', host: 'haus.example', slug: 'haus', house: 'Gartenhaus', seenAt: 1_795_000_123_456, data: signed };
    const reports: Array<[string, unknown]> = [
      ['block, all said', { snapshot, target: { kind: 'block', id: 'termine', title: 'Termine' }, reasons: ['spam', 'copyright'], note: ' Bitte prüfen\r\n', name: ' Anna A. ', goodFaith: true, contact: 'a@b.de' }],
      ['house, nothing said', { snapshot: { ...snapshot, data: PAGE }, target: { kind: 'house', id: null, title: null }, reasons: [], note: '', name: '', goodFaith: false, contact: '' }],
      ['bad contact, name without copyright', { snapshot, target: { kind: 'block', id: 'willkommen', title: 'Willkommen' }, reasons: ['insult', 'bogus'], note: 'x'.repeat(4100), name: 'Bob', goodFaith: true, contact: 'kein' }],
      ['good faith not true', { snapshot: { ...snapshot, seenAt: 999 }, target: { kind: 'block', id: 'recht', title: null }, reasons: ['copyright'], note: 'n', name: '', goodFaith: 'yes', contact: ' c@d.org ' }],
      ['proof without signature', { snapshot: { ...snapshot, data: { ...PAGE, node_proof: { v: 1, node_id: 'n' } } }, target: { kind: 'house', id: null, title: null }, reasons: ['other'], note: '', name: '', goodFaith: false, contact: '' }],
    ];
    for (const [label, r] of reports) {
      await st('reportCanonical', label, { report: r }, () => P.pageReportCanonical(r as never));
      await st('fingerprint', label, { report: r }, () => P.pageReportFingerprint(r as never));
      await st('nodeBody', label, { report: r }, () => P.nodeReportBody(r as never));
      await st('platformPart', label, { report: r }, () => P.platformPagePart(r as never));
      await st('handoverText', label, { report: r }, async () => {
        const h = await P.encodeHandover(r as never);
        const b64 = h.slice(P.HANDOVER_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/');
        return gunzipSync(Buffer.from(b64, 'base64')).toString('utf8');
      });
    }
    const pack = (o: unknown) => P.HANDOVER_PREFIX + gzipSync(Buffer.from(JSON.stringify(o))).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const reads: Array<[string, unknown]> = [
      ['a whole report', { v: 1, ...(reports[0][1] as object) }],
      ['v 2', { v: 2, ...(reports[0][1] as object) }],
      ['no snapshot', { v: 1, target: { kind: 'house' } }],
      ['no target', { v: 1, snapshot }],
      ['data a text', { v: 1, snapshot: { ...snapshot, data: 'x' }, target: { kind: 'house' } }],
      ['data null', { v: 1, snapshot: { ...snapshot, data: null }, target: { kind: 'house' } }],
      ['data a list', { v: 1, snapshot: { ...snapshot, data: [] }, target: { kind: 'house' } }],
      ['raw fields', { v: 1, snapshot: { url: 5, host: ' h ', slug: 's'.repeat(50), house: null, seenAt: 'x', data: {} }, target: { kind: 'block', id: 'i'.repeat(50), title: '   ' }, reasons: 'spam', note: 3, name: null, goodFaith: 1, contact: 'a@b.de' }],
      ['block without id', { v: 1, snapshot: { ...snapshot, seenAt: 12.7 }, target: { kind: 'block', id: 3, title: 'x' }, reasons: ['mobbing', 'mobbing'] }],
      ['not an object', 5],
      ['null', null],
    ];
    for (const [label, o] of reads) await st('handoverRead', label, { value: o, now: Date.now() }, () => P.decodeHandover('#' + pack(o)));
    await st('handoverRead', 'no prefix (the web\'s check)', { web: true }, () => P.decodeHandover('#x=abc'));

    const extras: Array<[string, unknown]> = [
      ['app, stamped, signed', { fingerprint: 'f'.repeat(64), stampedAt: 1_795_000_200_000, nodeOk: true, alId: 'AL-9' }],
      ['no account, not stamped, unsigned', { fingerprint: 'ab', stampedAt: null, nodeOk: null }],
      ['forged', { fingerprint: 'cd', stampedAt: null, nodeOk: false, alId: null }],
    ];
    for (const [rl, r] of reports) for (const [el, extra] of extras)
      await st('lines', `${rl} / ${el}`, { report: r, extra }, () => P.pageReportLines(r as never, extra as never));
    return { about: 'a report about a house\'s public page: cleaning, the node\'s signature, the reported words, the canonical form and fingerprint, the bodies, the handover, the readable lines (card 0.1.104; cover 4457 piece 6)', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const v = doc.steps.filter((s) => s.op === 'verify');
  if (v.find((s) => s.label === 'signed')?.ret !== 'true') problems.push('page-report: the signed page does not verify');
  if (v.find((s) => s.label === 'page changed')?.ret !== 'false') problems.push('page-report: a changed page verifies');
  if (v.find((s) => s.label === 'no proof')?.ret !== 'null') problems.push('page-report: an unsigned page reads as forged');
  return problems;
}
