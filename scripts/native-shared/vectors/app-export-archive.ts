/**
 * Export-archive vectors (N2, cover 4457 piece 4b, card 0 DSGVO Art. 15/20):
 * the archive around `daten.json` — written by the web app's own code in
 * `src/app/lib/gdpr-export.ts` (`analyzeGdprMedia`, `buildGdprArchive`,
 * `collectIdentityParts`) before its rules ran on the core:
 *
 *   * the media references the export follows — 1:1 and group histories,
 *     house chats, moments, the diary's photos and voice notes — each once;
 *   * the analysis: per kind how many and how big (from the data URL, without
 *     decoding), the file ending from the type, else the name, else „bin";
 *     a reference without bytes as missing;
 *   * the archive: which media go in under which name by the person's choice,
 *     `fehlende-medien.txt`, `fehlende-daten.txt` for every kind of gap,
 *     `nicht-im-export.txt`, `auskunft.txt` from the server's block (the note
 *     for an unreadable media store is the core test's — the vector world's
 *     store is open once and cannot fail);
 *   * the further identities' folders and their names.
 *
 * After every step: the answer and the archive's entries (name and content).
 * Built in a process of its own (`isolated.ts`). The committed file is the web
 * app's behaviour from before the switch (`core/tests/vectors_app_export_archive.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const now = Date.UTC(2026, 10, 18, 9, 30, 0);

export async function build() {
  // The missing-media list writes local times: the same zone on every machine (as the day writers do).
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('app-export-archive-vectors-4457t');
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
  (globalThis as { fetch: unknown }).fetch = async () => { throw new TypeError('offline'); };
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const G = await import('../../../src/app/lib/gdpr-export');
    const M = await import('../../../src/app/lib/chat-media');
    const DM = await import('../../../src/app/lib/diary-media');
    const MM = await import('../../../src/app/lib/moment-media');
    const Z = await import('../../../src/app/lib/zip-reader');
    localStorage.clear();
    const url = (mime: string, text: string) => `data:${mime};base64,${btoa(text)}`;
    localStorage.setItem('aregoland_msg_ME:P1', JSON.stringify([
      { id: 'm1', text: 'hi', sender: 'me', timestamp: '2026-03-10T10:00:00.000Z', type: 'image', mediaId: 'cm-p1' },
      { id: 'm2', sender: 'them', timestamp: '2026-03-10T10:01:00.000Z', type: 'audio', mediaId: 'cm-v1' },
      { id: 'm3', timestamp: 'kaputt', type: 'file', mediaId: 'cm-missing', fileName: 'Brief.pdf', fileMime: 'application/pdf' },
      { id: 'm4', mediaId: 'cm-p1' }, { id: 'm5', mediaId: '' }, null, { id: 'm6', mediaId: 'cm-odd', fileName: 'Bild.JPEG', type: 'image' },
      { id: 'm7', mediaId: 'cm-noext', fileName: 'ohne', fileMime: 'video/mp4' },
    ]));
    localStorage.setItem('aregoland_msg_group-x', 'kaputt{');
    localStorage.setItem('aregoland_msg_ME:P2', '{"kein":"array"}');
    localStorage.setItem('aregoland_space_chats', JSON.stringify({ S1: [{ id: 's1', mediaId: 'cm-p2', timestamp: '2026-03-11T09:00:00.000Z', type: 'image' }, { id: 's2', mediaId: 'cm-f1', type: 'file', fileName: 'Plan.pdf' }], S2: 'kein array' }));
    localStorage.setItem('aregoland_moments', JSON.stringify([{ id: 'mo1', mediaId: 'mm-1', createdAt: '2026-04-01T08:00:00.000Z', mediaKind: 'video' }, { id: 'mo2', mediaId: 5 }, { mediaId: 'mm-gone' }]));
    localStorage.setItem('aregoland_diary_entries', JSON.stringify([{ id: 'd1', createdAt: '2026-05-01T12:00:00.000Z', photos: ['dm-1', 7], voices: ['dm-v'] }, { id: 'd2', photos: 'kein array' }]));
    await M.putChatMedia({ id: 'cm-p1', kind: 'photo', origin: 'direct', dataUrl: url('image/jpeg', 'JPEGDATA1'), storedAt: '2026-03-10T10:00:00.000Z' } as never);
    await M.putChatMedia({ id: 'cm-v1', kind: 'voice', origin: 'direct', dataUrl: url('audio/webm', 'VOICE'), storedAt: '2026-03-10T10:01:00.000Z' } as never);
    await M.putChatMedia({ id: 'cm-p2', kind: 'photo', origin: 'space', dataUrl: url('image/x-unknown', 'XX'), storedAt: '2026-03-11T09:00:00.000Z' } as never);
    await M.putChatMedia({ id: 'cm-f1', kind: 'file', origin: 'space', dataUrl: url('application/pdf', 'PDF'), storedAt: '2026-03-11T09:05:00.000Z' } as never);
    await M.putChatMedia({ id: 'cm-odd', kind: 'photo', origin: 'direct', dataUrl: url('', 'A'), storedAt: '2026-03-12T09:05:00.000Z' } as never);
    await M.putChatMedia({ id: 'cm-noext', kind: 'photo', origin: 'direct', dataUrl: 'data:,ohne-base64', storedAt: '2026-03-12T09:06:00.000Z' } as never);
    await MM.putMomentMedia({ id: 'mm-1', dataUrl: url('video/mp4', 'MOMENT'), storedAt: '2026-04-01T08:00:00.000Z' } as never);
    await DM.putDiaryMedia({ id: 'dm-1', kind: 'photo', dataUrl: url('image/png', 'DIARY'), storedAt: '2026-05-01T12:00:00.000Z' } as never);
    await DM.putDiaryMedia({ id: 'dm-v', kind: 'voice', dataUrl: url('audio/ogg', 'VOICENOTE'), storedAt: '2026-05-01T12:00:00.000Z' } as never);
    localStorage.setItem('aregoland_identities', JSON.stringify([
      { id: 'i1', deviceIds: ['X'], nickname: 'Arbeit & Büro', alId: 'AL-9' },
      { id: 'i2', deviceIds: [], nickname: '  ', hidden: false },
      { id: 'i3', deviceIds: [], nickname: 'Versteckt', hidden: true },
      { id: 'i4', deviceIds: [], nickname: 'Ein sehr sehr langer Name über vierundzwanzig' },
    ]));

    // What the device held — the replay builds the core's inputs from it.
    const seed = {
      keys: Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((k) => k.startsWith('aregoland_')).map((k) => [k, localStorage.getItem(k)]),
      media: {
        'cm-p1': ['photo', url('image/jpeg', 'JPEGDATA1')], 'cm-v1': ['voice', url('audio/webm', 'VOICE')], 'cm-p2': ['photo', url('image/x-unknown', 'XX')],
        'cm-f1': ['file', url('application/pdf', 'PDF')], 'cm-odd': ['photo', url('', 'A')], 'cm-noext': ['photo', 'data:,ohne-base64'],
        'mm-1': ['photo', url('video/mp4', 'MOMENT')], 'dm-1': ['photo', url('image/png', 'DIARY')], 'dm-v': ['voice', url('audio/ogg', 'VOICENOTE')],
      },
    };
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    let analysis: Awaited<ReturnType<typeof G.analyzeGdprMedia>> | null = null;
    const zipOf = async (blob: Blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const out: Array<[string, string]> = [];
      for (const e of Z.listZipEntries(bytes)) {
        const b = Z.readStoredEntry(bytes, e);
        out.push([e.name, e.name.endsWith('.json') ? `<json ${b.length}>` : new TextDecoder().decode(b)]);
      }
      return out;
    };
    const base = (o: Record<string, unknown> = {}) => ({ exportDate: '2026-11-18T09:30:00.000Z', appVersion: 'v', categories: [], ...o });
    st({ op: 'analyze', part: 'active' }, async () => { analysis = await G.analyzeGdprMedia([G.ACTIVE_PART]); return analysis; });
    st({ op: 'analyze', part: 'sleeping', label: 'a sleeping part only' }, () => G.analyzeGdprMedia([G.snapshotPart('__p_none__')]));
    const archive = (label: string, data: unknown, selection: { photos: boolean; voice: boolean }, others: unknown[] = []) =>
      st({ op: 'archive', label, data: JSON.stringify(data), selection, others: JSON.stringify(others) }, async () => zipOf(await G.buildGdprArchive(data as never, analysis!, selection, others as never)));
    archive('everything', base(), { photos: true, voice: true });
    archive('no photos, no voice', base(), { photos: false, voice: false });
    archive('gaps and omissions', base({
      gaps: [{ category: 'server_konto', reason: 'server_error', status: 503 }, { category: 'server_konto', reason: 'server_error' }, { category: 'server_konto', reason: 'unreachable' }, { category: 'server_konto', reason: 'signature_failed' }, { category: '__proto__', reason: 'not_on_this_device' }],
      omissions: [{ key: 'aregoland_eudi_hash', scope: 'key', reason: 'Grund A' }, { key: 'aregoland_identity', scope: 'field', keepFields: ['deviceId'], reason: 'Grund B' }],
    }), { photos: true, voice: false });
    archive('the server\'s Auskunft', base({ categories: [{ category: 'server_konto', data: { auskunft: {
      was_das_ist: 'Text', verantwortlicher: { name: 'X' }, zwecke: ['a', 'b'], kategorien: [{ gruppe: 'Konto', beschreibung: 'Zeilen', zeilen: 3 }, { gruppe: 'Push' }, 7, null], kategorien_ohne_werte: [], empfaenger: null, speicherdauer: 12, deine_rechte: ['r'],
    } } }] }), { photos: false, voice: true });
    archive('Auskunft not an object', base({ categories: [{ category: 'server_konto', data: { auskunft: 'nur Text' } }] }), { photos: false, voice: false });
    archive('active part left out, two others', null, { photos: true, voice: true }, [
      { folder: 'profil-1-Schlaf/', exportData: base({ omissions: [{ key: 'k', scope: 'key', reason: 'r' }] }) },
      { folder: 'profil-2/', exportData: base({ gaps: [{ category: 'server_konto', reason: 'not_on_this_device' }] }) },
    ]);
    st({ op: 'identityParts', first: 3 }, async () => (await G.collectIdentityParts(3)).map((p) => [p.folder, JSON.stringify(p.exportData)]));
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String(e).slice(0, 80)}`; }
      out.push({ ...step, now, error, ret: JSON.stringify(ret), tz: new Date('2026-03-10T10:00:00.000Z').getTimezoneOffset() });
    }
    localStorage.clear();
    return { seed: JSON.stringify(seed), about: 'the archive around daten.json: the media references, the analysis, the files of the archive and their texts, the further identities\' folders (card 0, DSGVO; cover 4457 piece 4b)', steps: out };
  } finally {
    (globalThis as { fetch: unknown }).fetch = realFetch;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: string }>;
  if (steps.some((s) => s.error)) problems.push('app-export-archive: a step threw');
  if (!steps.some((s) => s.ret.includes('fehlende-medien.txt'))) problems.push('app-export-archive: no missing media named');
  return problems;
}
