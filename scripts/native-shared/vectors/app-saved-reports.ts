/**
 * Saved-report vectors (N2, cover 4457 piece 3, card 0 0.1.104 „Für mich
 * speichern" / „Meldung speichern", 3375bj): a report kept on this device —
 * written by the web app's own code in `src/app/lib/saved-reports.ts` before
 * its rules ran on the core:
 *
 *   * a report kept from chosen messages: the target with its AL-ID, the
 *     reasons, the note trimmed, every message with whose AL-ID it carries,
 *     the media originals numbered (the mime from the item, else the blob,
 *     else octet-stream), a medium without its original marked missing;
 *   * a page report kept (3400): the house as the target, „copyright" not
 *     among the reasons, the page as it came;
 *   * the list newest first, one report read, the items it gives back;
 *   * sent, amend sent; amended — what stays, what is dropped with its
 *     original, what is added (numbered after every medium ever kept, in the
 *     chat's order), the proof taken anew;
 *   * the proof: signed, confirmed by us or not, kept once;
 *   * „Jetzt prüfen": no proof, changed, offline, confirmed, not known;
 *
 * After every step: the answer (blobs as their size), every kept report as
 * its opened text, every medium's key, type and size, and the events. Built
 * in a process of its own (`isolated.ts`). The committed file is the web
 * app's behaviour from before the switch (`core/tests/vectors_app_saved_reports.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 17, 10, 0, 0);

export async function build() {
  const env = installEnv('app-saved-reports-vectors-4457d');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const realFetch = globalThis.fetch;
  let evidence: unknown = null;
  let confirm: unknown = null;
  (globalThis as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url);
    const body = u.includes('/support/report-proof') ? confirm : u.includes('/evidence/check') ? evidence : null;
    if (body === null) return new Response('no', { status: 503 });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');
    const T = await import('../../../src/app/auth/session-token');
    const R = await import('../../../src/app/lib/saved-reports');
    localStorage.clear();
    const pair = await C.generateIdentityKeyPair();
    const deviceId = await D.deriveDeviceId(pair.publicKey);
    const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId, publicKeyJwk, privateKeyJwk, displayName: 'Ich', keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' }));
    const events: string[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = (e: { type: string }) => { events.push(e.type); return true; };
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const blob = (text: string, type = '') => new Blob([text], { type });
    const plain = (v: unknown): unknown => {
      if (v instanceof Blob) return { blob: v.size, type: v.type };
      if (Array.isArray(v)) return v.map(plain);
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
      return v;
    };
    const ids: string[] = [];
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const item = (o: Record<string, unknown>) => ({ mine: false, name: 'Pia', deviceId: 'PEER1', at: now, kind: 'text', text: 'Hallo', reported: false, ...o });
    const meta = (it: Record<string, unknown>) => { const { blob: b, ...rest } = it as { blob?: Blob | null }; return { ...rest, hasBlob: !!b, blobType: b ? b.type : null, size: b ? b.size : null, textOfBlob: null }; };
    const save = (label: string, input: Record<string, unknown>) => {
      const items = (input.items as Array<Record<string, unknown>>);
      st({ op: 'save', label, input: JSON.stringify({ ...input, items: items.map(meta), alIds: items.map((it) => (input.alIdOf as (d: string | null) => string | null)(it.deviceId as string | null)) }) }, async () => { const r = await R.saveReport(input as never); ids.push(r.id); return r; });
    };
    const alIdOf = (d: string | null) => (d === 'PEER1' ? 'AL-11' : null);
    const reporter = { alId: 'AL-1', deviceId };

    save('text and media', {
      target: { kind: 'message', name: 'Pia', deviceId: 'PEER1' }, targetAlId: 'AL-11', reasons: ['insult', 'spam'], note: '  Bitte prüfen  ',
      items: [item({ mine: true, name: 'Ich', deviceId }), item({ kind: 'image', text: '', mime: 'image/png', fileName: 'a.png', blob: blob('PNGDATA', 'image/jpeg') }),
        item({ kind: 'audio', text: '', blob: null }), item({ kind: 'file', text: 'doc', mime: '', fileName: undefined, blob: blob('PDF', 'application/pdf') }),
        item({ kind: 'video', text: '', blob: blob('VID') }), item({ deviceId: 'OTHER', name: 'Max', reported: true })],
      alIdOf, reporter, device: 'Linux · 0.1.200',
    });
    clock(1000);
    save('a group, nothing chosen', { target: { kind: 'group', name: 'Kreis A' }, targetAlId: null, reasons: [], note: '', items: [], alIdOf, reporter: { alId: null, deviceId: null }, device: 'Web' });
    clock(1000);
    const page = {
      snapshot: { url: 'https://h.example/haus', host: 'h.example', slug: 'haus', house: 'Haus Sonne', seenAt: now - 5000, data: { slug: 'haus', space: { id: 'S1', name: 'Haus Sonne', al_h_id: 'AH-7' }, node_proof: null } },
      target: { kind: 'block', id: 'willkommen', title: 'Willkommen' }, reasons: ['copyright', 'spam'], note: ' falsch ', name: 'X', goodFaith: true, contact: '',
    };
    st({ op: 'savePage', input: JSON.stringify({ report: page, nodeOk: null, reporter, device: 'Web' }) }, async () => { const r = await R.savePageReport({ report: page as never, nodeOk: null, reporter, device: 'Web' }); ids.push(r.id); return r; });
    const page2 = { ...page, snapshot: { ...page.snapshot, data: { slug: 'x' } }, reasons: ['other'] };
    st({ op: 'savePage', label: 'no space', input: JSON.stringify({ report: page2, nodeOk: true, reporter, device: 'Web' }) }, async () => { const r = await R.savePageReport({ report: page2 as never, nodeOk: true, reporter, device: 'Web' }); ids.push(r.id); return r; });
    st({ op: 'list' }, () => R.listSavedReports());
    st({ op: 'has' }, () => R.hasSavedReports());
    st({ op: 'get', which: 0 }, () => R.getSavedReport(ids[0]));
    st({ op: 'get', label: 'unknown' }, () => R.getSavedReport('nope'));
    st({ op: 'items', which: 0 }, async () => { const r = await R.getSavedReport(ids[0]); return r ? R.savedReportItems(r) : null; });
    st({ op: 'media', which: 0, n: 2 }, () => R.savedReportMedia(ids[0], 2));
    st({ op: 'media', which: 0, n: 9 }, () => R.savedReportMedia(ids[0], 9));
    clock(1000);
    st({ op: 'sent', which: 0, ticket: 'T-1' }, () => R.markSavedReportSent(ids[0], 'T-1'));
    st({ op: 'sent', which: 1, ticket: null, at: 5 }, () => R.markSavedReportSent(ids[1], null, 5));
    st({ op: 'sent', label: 'unknown', ticket: 'x' }, () => R.markSavedReportSent('nope', 'x'));
    clock(1000);
    st({ op: 'amendSent', which: 0 }, () => R.markSavedReportAmendSent(ids[0]));

    // The proof.
    st({ op: 'check', which: 0, label: 'no proof' }, async () => R.checkSavedReport((await R.getSavedReport(ids[0]))!));
    st({ op: 'prove', which: 0, label: 'no token' }, async () => R.ensureSavedReportProof((await R.getSavedReport(ids[0]))!));
    st({ op: 'prove', which: 0, label: 'again, kept once' }, async () => R.ensureSavedReportProof((await R.getSavedReport(ids[0]))!));
    st({ op: 'token' }, () => T.setSessionToken('tok', 3_600_000));
    st({ op: 'confirmWith', value: 'confirmed' }, () => { confirm = { confirmedAt: now + 7, alId: 'AL-1' }; });
    st({ op: 'prove', which: 0, label: 'confirmed' }, async () => R.ensureSavedReportProof((await R.getSavedReport(ids[0]))!));
    st({ op: 'confirmWith', value: 'odd' }, () => { confirm = { confirmedAt: 'x' }; });
    st({ op: 'prove', which: 2, label: 'page, odd confirmation' }, async () => R.ensureSavedReportProof((await R.getSavedReport(ids[2]))!));
    for (const [label, e] of [['offline', null], ['confirmed', { proof: { confirmed_at: 123, al_id: 'AL-1' }, stamped_at: 1 }], ['not known', { proof: null }]] as Array<[string, unknown]>) {
      st({ op: 'evidence', label, value: e }, () => { evidence = e; });
      st({ op: 'check', which: 0, label }, async () => R.checkSavedReport((await R.getSavedReport(ids[0]))!));
      st({ op: 'check', which: 2, label: `page ${label}` }, async () => R.checkSavedReport((await R.getSavedReport(ids[2]))!));
    }

    // Amended.
    clock(1000);
    const add = [item({ at: now - 50_000, text: 'früher' }), item({ mine: true, at: now + 1, kind: 'image', text: '', mime: '', blob: blob('IMG2', 'image/gif') }), item({ kind: 'audio', at: now - 1, blob: null })];
    const amend = (label: string, which: number, change: Record<string, unknown>) => {
      const ch = change as { add?: Array<Record<string, unknown>>; alIdOf?: (d: string | null) => string | null };
      st({ op: 'amend', label, which, change: JSON.stringify({ ...change, add: (ch.add ?? null) && ch.add!.map(meta), alIds: (ch.add ?? []).map((it) => (ch.alIdOf ? ch.alIdOf(it.deviceId as string | null) : null)), alIdOf: !!ch.alIdOf }) }, () => R.amendSavedReport(ids[which], change as never));
    };
    amend('drop the image, add three', 0, { reasons: ['threat'], note: ' neu ', keep: [true, false, true], add, alIdOf, reporterAlId: undefined });
    amend('keep all, no add', 1, { reasons: ['spam'], note: 'x', keep: [] });
    amend('reporter alId given', 0, { reasons: [], note: '', keep: [true, true, true, true, true, true, true, true], add: [item({ mine: true })], reporterAlId: 'AL-NEU' });
    amend('reporter alId null', 0, { reasons: [], note: '', keep: [false, false], add: [item({ mine: true, at: 1 })], reporterAlId: null });
    st({ op: 'amend', label: 'unknown', which: -1 }, () => R.amendSavedReport('nope', { reasons: [], note: '', keep: [] }));
    st({ op: 'list', label: 'after amending' }, () => R.listSavedReports());

    const dump = async () => {
      const rows = (await new Promise<unknown[]>((resolve) => {
        const req = indexedDB.open('aregoland-saved-reports', 1);
        req.onsuccess = () => {
          const db = req.result;
          const t = db.transaction(['reports', 'media'], 'readonly');
          const a = t.objectStore('reports').getAll();
          const b = t.objectStore('media').getAll();
          t.oncomplete = () => { resolve([a.result, b.result]); db.close(); };
        };
      })) as [Array<{ id: string; meta: unknown }>, Array<{ key: string; reportId: string; mime: string; blob: Blob }>];
      const reports: Record<string, string | null> = {};
      for (const r of rows[0]) reports[r.id] = (await R.openReportRowForHandover(r.id, r))?.meta ?? null;
      const media: Record<string, unknown> = {};
      for (const m of rows[1]) {
        const o = await R.openReportMediaForHandover(m.key, m);
        media[m.key] = { reportId: m.reportId, mime: m.mime, text: o ? await o.blob.text() : null };
      }
      return { reports, media };
    };

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      if (ret instanceof Blob) ret = { blob: ret.size, type: ret.type, text: await ret.text() };
      out.push({ ...step, now, error, ret: plain(ret), ids: [...ids], ...(await dump()), events: events.splice(0).filter((e) => e === R.SAVED_REPORTS_EVENT).length });
    }
    return { about: 'a report kept on this device: kept from messages or from a public page, listed, read back, sent, amended, proven, checked, deleted (card 0 0.1.104; cover 4457 piece 3)', deviceId, steps: out };
  } finally {
    (globalThis as { fetch: unknown }).fetch = realFetch;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error)) problems.push('app-saved-reports: a step threw');
  if (!steps.some((s) => s.op === 'amend' && s.ret)) problems.push('app-saved-reports: nothing was amended');
  if (!steps.some((s) => s.op === 'check' && (s.ret as { state?: string })?.state === 'ok')) problems.push('app-saved-reports: no check came back ok');
  return problems;
}
