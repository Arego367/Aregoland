/**
 * Report-file vectors (N2, cover 4457 step af, card 0 reports part): what
 * `src/app/lib/report-share.ts` built itself before its rules ran on the core
 * — the readable lines of a kept report (which lines, in which order, what
 * stands for an empty value), `echtheit.txt`, the file stamp from the moment
 * it was kept, `pruefwert.json` and `meldung.json`, which media go into the
 * zip under which name, and the PDF's pieces.
 *
 * The words come from a stand-in `t` that writes its key and its arguments,
 * so every translated line shows which key and which values it got; the dates
 * as the device writes them (`toLocaleString`, local time pinned). The PDF is
 * drawn on a stand-in canvas that writes down every call, so its bytes stand
 * for the pieces it was given. Built in a process of its own (`isolated.ts`).
 * The committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_report_files.rs`).
 */
import { createHash } from 'node:crypto';
import { installEnv } from './env';

let now = Date.UTC(2026, 10, 19, 10, 0, 0);

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('report-files-vectors-4457af');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const g = globalThis as unknown as Record<string, unknown>;
  const had = { document: g.document, createImageBitmap: g.createImageBitmap, fetch: g.fetch };
  // The stand-in canvas: every call written down; its "JPEG" is that transcript.
  g.document = {
    documentElement: { lang: '', dir: '' },
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`report-files vectors: no stand-in for <${tag}>`);
      const calls: string[] = [];
      const ctx: Record<string, unknown> = {
        fillRect: (...a: unknown[]) => calls.push(`fillRect ${a.join(',')}`),
        fillText: (t: string, x: number, y: number) => calls.push(`fillText ${JSON.stringify(t)} ${x},${y}`),
        drawImage: (_b: unknown, ...a: unknown[]) => calls.push(`drawImage ${a.join(',')}`),
        measureText: (t: string) => ({ width: [...t].length * 11 }),
      };
      for (const k of ['font', 'fillStyle', 'textBaseline']) {
        let v: unknown = '';
        Object.defineProperty(ctx, k, { get: () => v, set: (x) => { v = x; calls.push(`${k}=${String(x)}`); } });
      }
      return { width: 0, height: 0, getContext: () => ctx, toBlob: (cb: (b: Blob) => void) => cb(new Blob([calls.join('\n')], { type: 'image/jpeg' })) };
    },
  };
  g.createImageBitmap = async (b: Blob) => ({ width: 40 + b.size, height: 30, close() {} });
  g.fetch = async () => new Response('no', { status: 503 });
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');
    const R = await import('../../../src/app/lib/saved-reports');
    const S = await import('../../../src/app/lib/report-share');
    const Z = await import('../../../src/app/lib/zip-reader');
    localStorage.clear();
    const pair = await C.generateIdentityKeyPair();
    const deviceId = await D.deriveDeviceId(pair.publicKey);
    const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId, publicKeyJwk, privateKeyJwk, displayName: 'Ich', keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' }));
    const win = g.window as Record<string, unknown>;
    win.dispatchEvent = () => true;
    if (typeof g.CustomEvent !== 'function') g.CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const t = (key: string, opts?: Record<string, unknown>) => (opts ? `⟨${key} ${JSON.stringify(opts)}⟩` : `⟨${key}⟩`);
    const blob = (text: string, type = '') => new Blob([text], { type });
    const item = (o: Record<string, unknown>) => ({ mine: false, name: 'Pia', deviceId: 'PEER1', at: now, kind: 'text', text: 'Hallo', reported: false, ...o });
    const alIdOf = (d: string | null) => (d === 'PEER1' ? 'AL-11' : null);
    const reporter = { alId: 'AL-1', deviceId };

    const chat = await R.saveReport({
      target: { kind: 'message', name: 'Pia', deviceId: 'PEER1' }, targetAlId: 'AL-11', reasons: ['insult', 'spam'], note: 'Bitte prüfen',
      items: [item({ mine: true, name: 'Ich', deviceId, text: 'Zeile 1\nZeile 2' }), item({ kind: 'photo', text: '', mime: 'image/png', fileName: 'a.png', blob: blob('PNGDATA', 'image/png') }),
        item({ kind: 'voice', text: '', blob: null }), item({ kind: 'file', text: 'doc', mime: '', fileName: 'Plan.PDF', blob: blob('PDF', 'application/pdf') }),
        item({ kind: 'video', text: '', blob: blob('VID', 'video/mp4') }), item({ deviceId: 'OTHER', name: 'Max', reported: true })],
      alIdOf, reporter, device: 'Linux · 0.1.200',
    } as never);
    now += 60_000;
    const bare = await R.saveReport({ target: { kind: 'group', name: 'Kreis A' }, targetAlId: null, reasons: [], note: '', items: [], alIdOf, reporter: { alId: null, deviceId: null }, device: '' } as never);
    now += 60_000;
    const page = {
      snapshot: { url: 'https://h.example/haus', host: 'h.example', slug: 'haus', house: 'Haus Sonne', seenAt: now - 5000, data: { slug: 'haus', space: { id: 'S1', name: 'Haus Sonne', al_h_id: 'AH-7' }, node_proof: null, site: { blocks: { willkommen: { heading: 'Hallo', text: 'Schön' } } } } },
      target: { kind: 'block', id: 'willkommen', title: 'Willkommen' }, reasons: ['copyright', 'spam'], note: 'falsch', name: 'X', goodFaith: true, contact: '',
    };
    const pageRep = await R.savePageReport({ report: page as never, nodeOk: null, reporter, device: 'Web' });

    const proof = { fingerprint: 'f'.repeat(64), deviceId, signature: 'SIG==', confirmedAt: Date.UTC(2026, 10, 19, 11, 0, 0), confirmedAlId: 'AL-1' };
    const variants: Array<[string, unknown]> = [
      ['chat, kept, not sent, no proof', chat],
      ['chat, sent, proof confirmed', { ...chat, sentAt: now, proof }],
      ['chat, proof pending, no AL-IDs', { ...chat, proof: { ...proof, confirmedAt: null, confirmedAlId: null }, reporter: { alId: null, deviceId: null }, target: { ...(chat as { target: object }).target, alId: null } }],
      ['bare group report', bare],
      ['page report, no proof', pageRep],
      ['page report, proof', { ...pageRep, proof }],
    ];

    const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
    const steps: unknown[] = [];
    for (const [label, rep] of variants) {
      let lines: unknown = null;
      let lerr: string | null = null;
      try { lines = S.reportTextLines(rep as never, t, 'de'); } catch (e) { lerr = `threw ${(e as Error).message}`; }
      let files: unknown = null;
      let ferr: string | null = null;
      try {
        const f = await S.buildReportFiles(rep as never, t, 'de');
        const pdf = new Uint8Array(await f.pdf.arrayBuffer());
        const zip = new Uint8Array(await f.zip.arrayBuffer());
        files = {
          pdf: { name: f.pdf.name, type: f.pdf.type, sha256: sha(pdf), length: pdf.length },
          zip: { name: f.zip.name, type: f.zip.type },
          entries: Z.listZipEntries(zip).map((e) => {
            const bytes = Z.readStoredEntry(zip, e);
            return /\.(txt|json)$/.test(e.name) ? { name: e.name, text: new TextDecoder().decode(bytes) } : { name: e.name, sha256: sha(bytes), length: bytes.length };
          }),
        };
      } catch (e) { ferr = `threw ${(e as Error).message}`; }
      steps.push({ label, report: JSON.stringify(rep), lines: JSON.stringify(lines), linesError: lerr, files: JSON.stringify(files), filesError: ferr });
    }
    localStorage.clear();
    return { about: 'the files of a kept report: its readable lines, echtheit.txt, the stamp, pruefwert.json and meldung.json, the media in the zip and their names, the PDF (card 0 reports; cover 4457 step af)', steps };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    g.document = had.document;
    g.createImageBitmap = had.createImageBitmap;
    g.fetch = had.fetch;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ label: string; linesError: string | null; filesError: string | null; files: string }>;
  if (steps.some((s) => s.linesError || s.filesError)) problems.push('report-files: a step threw');
  if (!steps[0]?.files.includes('pruefwert.json')) problems.push('report-files: the chat report has no pruefwert.json');
  return problems;
}
