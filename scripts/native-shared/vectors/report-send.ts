/**
 * Chat-report sending vectors (N2, cover 4457 step ae, card 0 reports part):
 * what `src/app/lib/report-send.ts` decided itself before its rules ran on
 * the core —
 *
 *   * the kind of a reported message (text, call and task marker as text,
 *     video by its type, else the media kind) and its time (`at`, else the
 *     timestamp, else 0);
 *   * the items of a report: sorted by time, mine without a name, the text
 *     (none for a voice note, the file name for a file);
 *   * what `postReport` sends: the note trimmed and capped, the media total
 *     capped, the media names, the zip's entries, the body (the page's
 *     copyright reason, the house only with an id, name and good faith only
 *     with copyright, the proof, the version and platform) and the timeout;
 *     what an answer of 413 means;
 *   * what `postReportAmend` sends, and what its 404 means.
 *
 * Each request is recorded as the body around its media (`head`, `tail`) and
 * the media's SHA-256 and length; the zip's entries by name and size. Built
 * in a process of its own (`isolated.ts`); local time pinned (the zip's dates
 * are local). The committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_report_send.rs`).
 */
import { createHash } from 'node:crypto';
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string; label: string };

const NOW = Date.UTC(2026, 10, 19, 9, 0, 0);

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('report-send-vectors-4457ae');
  const g = globalThis as unknown as { fetch: unknown };
  const hadFetch = g.fetch;
  try {
    const send = await import('../../../src/app/lib/report-send');
    const media = await import('../../../src/app/lib/chat-media');
    const zip = await import('../../../src/app/lib/zip-reader');
    const session = await import('../../../src/app/auth/session-token');
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    localStorage.clear();

    let answer: { status: number; body: unknown } = { status: 200, body: { ticket: 'T-1' } };
    let sent: Array<Record<string, unknown>> = [];
    g.fetch = async (url: string, init?: { method?: string; body?: string; headers?: Record<string, string>; signal?: unknown }) => {
      const u = String(url);
      if (u.endsWith('/support/report') || u.endsWith('/support/report-amend')) {
        const body = init?.body ?? '';
        const at = body.indexOf(',"media":"');
        let rec: Record<string, unknown>;
        if (at >= 0) {
          const start = at + ',"media":'.length;
          const end = body.indexOf('"', start + 1) + 1;
          const b64 = JSON.parse(body.slice(start, end)) as string;
          const bytes = Uint8Array.from(Buffer.from(b64, 'base64'));
          rec = {
            head: body.slice(0, start), tail: body.slice(end),
            media: { sha256: createHash('sha256').update(bytes).digest('hex'), length: bytes.length },
            entries: zip.listZipEntries(bytes).map((e) => ({ name: e.name, size: e.uncompressedSize })),
          };
        } else rec = { whole: body };
        sent.push({ path: u.slice(u.lastIndexOf('/support/')), request: init?.headers?.['x-support-request'] ?? null, ...rec });
        return new Response(JSON.stringify(answer.body), { status: answer.status });
      }
      throw new Error(`report-send vectors: no stand-in for ${u}`);
    };
    session.setSessionToken('report-send-vectors-token');

    const enc = new TextEncoder();
    const dataUrl = (mime: string, text: string) => `data:${mime};base64,${Buffer.from(text).toString('base64')}`;
    await media.putChatMedia({ id: 'm-photo', kind: 'photo', origin: 'direct', dataUrl: dataUrl('image/jpeg', 'JPEGBYTES'), storedAt: new Date(NOW).toISOString() });
    await media.putChatMedia({ id: 'm-voice', kind: 'voice', origin: 'direct', dataUrl: dataUrl('audio/webm', 'VOICE'), storedAt: new Date(NOW).toISOString() });
    await media.putChatMedia({ id: 'm-video', kind: 'photo', origin: 'direct', dataUrl: dataUrl('video/mp4', 'VIDEO!'), storedAt: new Date(NOW).toISOString() });
    await media.putChatMedia({ id: 'm-pdf', kind: 'file', origin: 'direct', dataUrl: dataUrl('application/pdf', '%PDF-1'), storedAt: new Date(NOW).toISOString() });
    void enc;

    const msgs: Record<string, Record<string, unknown>> = {
      text: { id: '1', sender: 'them', type: 'text', text: 'Hallo du', timestamp: '2026-11-19T08:00:00.000Z', at: Date.UTC(2026, 10, 19, 8, 0, 0) },
      call: { id: '2', sender: 'me', type: 'call', text: 'Anruf', timestamp: '2026-11-19T07:00:00.000Z' },
      marker: { id: '3', sender: 'them', type: 'task_discussion_marker', text: '', timestamp: 'kaputt' },
      photo: { id: '4', sender: 'them', type: 'image', text: 'Bild!', mediaId: 'm-photo', fileMime: 'image/jpeg', timestamp: '2026-11-19T08:05:00.000Z', at: Date.UTC(2026, 10, 19, 8, 5, 0) },
      voice: { id: '5', sender: 'them', type: 'audio', text: 'should not show', mediaId: 'm-voice', fileMime: 'audio/webm', timestamp: '2026-11-19T08:06:00.000Z' },
      video: { id: '6', sender: 'me', type: 'file', mediaId: 'm-video', fileMime: 'video/mp4', fileName: 'clip.mp4', timestamp: '2026-11-19T08:07:00.000Z', at: Number.NaN },
      pdf: { id: '7', sender: 'them', type: 'file', mediaId: 'm-pdf', fileMime: 'application/pdf', fileName: 'Plan.pdf', timestamp: '2026-11-19T08:08:00+01:00' },
      inline: { id: '8', sender: 'them', type: 'image', fileData: dataUrl('image/png', 'PNG'), fileMime: 'image/png', timestamp: '2026-11-19T08:09:00.000Z' },
      gone: { id: '9', sender: 'them', type: 'file', fileMime: 'application/zip', fileName: 'weg.zip', timestamp: '2026-11-19T08:10:00.000Z' },
      odd: { id: '10', sender: 'them', type: 'location', text: '52.5,13.4', timestamp: '2026-11-19T08:11:00.000Z' },
      bare: { id: '11', sender: 'them', type: 'file', timestamp: '' },
    };

    const steps: Step[] = [];
    const st = async (step: Step, run: () => unknown) => {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error).message}`; }
      steps.push({ ...step, error, ret: JSON.stringify(ret), sent: JSON.stringify(sent), answer: JSON.stringify(answer) });
      sent = [];
    };

    await st({ op: 'tables', label: 'reasons and limits', input: '{}' }, () => {
      // Single constants before 4457ae, `REPORT_LIMITS` since.
      const s = send as unknown as { REPORT_LIMITS?: { note: number; media: number }; REPORT_NOTE_MAX?: number; REPORT_MEDIA_MAX?: number };
      return { reasons: send.REPORT_REASONS, note: s.REPORT_LIMITS?.note ?? s.REPORT_NOTE_MAX, media: s.REPORT_LIMITS?.media ?? s.REPORT_MEDIA_MAX };
    });
    for (const [label, m] of Object.entries(msgs)) {
      await st({ op: 'kind', label, input: JSON.stringify(m) }, () => send.reportKindOf(m as never));
      await st({ op: 'time', label, input: JSON.stringify(m) }, () => send.reportTimeOf(m as never));
    }
    const chosen = (names: string[], extra: Record<string, Record<string, unknown>> = {}) => names.map((n) => ({
      msg: msgs[n], senderName: n === 'call' || n === 'video' ? 'Ich' : `Person ${n}`, senderDeviceId: n === 'text' ? null : `dev-${n}`, ...(extra[n] ?? {}),
    }));
    const itemsOf = async (c: ReturnType<typeof chosen>) => (await send.reportItems(c as never)).map(({ blob, ...rest }) => ({ ...rest, blob: blob ? { type: blob.type, size: blob.size } : blob ?? 'none' }));
    const all = Object.keys(msgs);
    await st({ op: 'items', label: 'every kind', input: JSON.stringify(chosen(all, { photo: { reported: true } })) }, () => itemsOf(chosen(all, { photo: { reported: true } })));
    await st({ op: 'items', label: 'none', input: '[]' }, () => itemsOf([]));

    const target = { kind: 'message', name: 'Person text', deviceId: 'dev-p' };
    const post = async (label: string, over: Record<string, unknown>, names = all) => {
      const items = await send.reportItems(chosen(names) as never);
      const input = { target, reasons: ['spam', 'insult'], note: '  Bitte prüfen \n', items, locale: 'de', requestId: 'req-1', ...over };
      const shown = { ...input, items: (input.items as Array<Record<string, unknown>>).map(({ blob, ...rest }) => ({ ...rest, blob: blob ? { type: (blob as Blob).type, size: (blob as Blob).size } : null })) };
      await st({ op: 'post', label, input: JSON.stringify(shown), now: NOW }, () => send.postReport(input as never));
    };
    await post('every kind, a ticket', {});
    await post('text only, no device for the target', { target: { kind: 'person', name: 'P' } }, ['text', 'call']);
    await post('a page with copyright and a house', { reasons: ['other'], proof: 'proof-1', page: { part: { url: 'u' }, extraReasons: ['copyright'], name: 'Anna', goodFaith: true, house: { space_id: 'S1', al_h_id: null } } }, ['text']);
    await post('a page without part, house without ids, no copyright', { page: { part: null, extraReasons: [], house: { space_id: null, al_h_id: null } } }, ['text']);
    await post('copyright without a name, good faith not true', { page: { part: { a: 1 }, extraReasons: ['copyright'], goodFaith: 'yes' } }, ['text']);
    await post('the note too long', { note: ' ' + 'x'.repeat(4001) + ' ' }, ['text']);
    await post('the note at the limit with spaces', { note: '   ' + 'y'.repeat(4000) + '   ' }, ['text']);
    answer = { status: 413, body: { error: 'payload' } };
    await post('the server says 413', {}, ['photo']);
    answer = { status: 400, body: { error: 'attachments_too_large' } };
    await post('the server says attachments too large', {}, ['photo']);
    answer = { status: 200, body: { ticket: 'T-2', attachmentsMissing: 2 } };
    await post('the server misses two', {}, ['photo', 'gone']);
    answer = { status: 200, body: { ticket: 'T-3' } };
    {
      const big = new Blob([new Uint8Array(81 * 1024 * 1024)], { type: 'video/mp4' });
      const items = [
        { mine: false, name: 'A', deviceId: 'd', at: 1, kind: 'photo', text: '', reported: false, mime: 'image/png', fileName: undefined, blob: new Blob([new Uint8Array(10)], { type: 'image/png' }) },
        { mine: false, name: 'A', deviceId: 'd', at: 0, kind: 'video', text: '', reported: false, mime: 'video/mp4', fileName: 'big.mp4', blob: big },
      ];
      const input = { target, reasons: [], note: '', items, locale: 'en' };
      const shown = { ...input, items: items.map(({ blob, ...rest }) => ({ ...rest, blob: { type: blob.type, size: blob.size } })) };
      await st({ op: 'post', label: 'the media over the limit', input: JSON.stringify(shown), now: NOW }, () => send.postReport(input as never));
    }
    session.clearSessionToken();
    await post('no session', {}, ['text']);
    session.setSessionToken('report-send-vectors-token');

    const amend = async (label: string, over: Record<string, unknown>) => {
      const input = {
        ticket: 'T-1', target, reasons: ['mobbing'], note: ' neu ', locale: 'de', requestId: 'req-a',
        messages: [{ mine: true, name: '', deviceId: null, at: 5, kind: 'text', text: 'x', reported: false, extra: 'dropped' }, { mine: false, name: 'B', deviceId: 'd', at: 6, kind: 'photo', text: '', reported: true }],
        ...over,
      };
      await st({ op: 'amend', label, input: JSON.stringify(input), now: NOW }, () => send.postReportAmend(input as never));
    };
    answer = { status: 200, body: {} };
    await amend('a change', {});
    await amend('with a proof, target without device', { proof: 'p-2', target: { kind: 'group', name: 'G', deviceId: '' } });
    await amend('the note too long', { note: 'z'.repeat(4001) });
    answer = { status: 404, body: { error: 'x' } };
    await amend('an unknown ticket', {});
    answer = { status: 429, body: { error: 'rate' } };
    await amend('too many', {});
    answer = { status: 200, body: { ticket: 'T-1' } };

    localStorage.clear();
    return { about: 'a chat report sent: the kind and time of a message, the items, the checks, media names and zip, the body and what the answer means; and a change sent later (card 0 reports; cover 4457 step ae)', steps };
  } finally {
    g.fetch = hadFetch;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label: string; error: string | null; ret: string; sent: string }>;
  if (steps.some((s) => s.error)) problems.push('report-send: a step threw');
  const first = steps.find((s) => s.op === 'post' && s.label === 'every kind, a ticket');
  if (!first || !first.ret.includes('"ok":true') || !first.sent.includes('"entries"')) problems.push('report-send: the full report went out without its media');
  if (!steps.find((s) => s.label === 'the note too long' && s.op === 'post')?.ret.includes('too-long')) problems.push('report-send: a too long note went out');
  return problems;
}
