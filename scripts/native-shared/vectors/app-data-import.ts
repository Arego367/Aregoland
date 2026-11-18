/**
 * Data-import vectors (N2, cover 4457 piece 5, card 0 DSGVO): a data export
 * played back — written by the web app's own code in `src/app/lib/gdpr-export.ts`
 * (`readGdprFile`, `validateGdprImport`, `importGdprExport`, `importGdprData`,
 * `gdprUnhandledExportKeys`) before its rules ran on the core:
 *
 *   * which files read as an export at all;
 *   * per category which keys come back (texts as they are, the rest as
 *     JSON), the chat histories by prefix, what is excluded and why (the
 *     identity, the anchors, the age level, a guardian's settings, wishes and
 *     held answers), what is skipped (unknown or not an object);
 *   * an archive: the media under `medien/` back into the store with the kind,
 *     origin and type their message names (else guessed from the ending),
 *     folder entries and unreadable names skipped, then the messages; what is
 *     still missing per kind; an old plain JSON file without media;
 *   * every exported key has an answer (none unhandled).
 *
 * After every step: the answer, what the store holds of the keys written and
 * which media lie in the media store. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_app_data_import.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const now = Date.UTC(2026, 10, 18, 12, 0, 0);

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('app-data-import-vectors-4457f');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const G = await import('../../../src/app/lib/gdpr-export');
    const M = await import('../../../src/app/lib/chat-media');
    const ZW = await import('../../../src/app/lib/zip-writer');
    localStorage.clear();
    const enc = new TextEncoder();
    const exportData = {
      exportDate: '2026-11-01T10:00:00.000Z', appVersion: 'v',
      categories: [
        { category: 'profil', data: { aregoland_identity: { deviceId: 'D' }, aregoland_al_id: 'AL-1', aregoland_profile: { name: 'Ich' }, aregoland_child_profiles: null, aregoland_unknown: 1 } },
        { category: 'kontakte', data: { aregoland_contacts: [{ deviceId: 'P1' }], aregoland_blocked: 'text-wert' } },
        { category: 'chats', data: { aregoland_chats: [], 'aregoland_msg_ME:P1': [{ id: 'm1', mediaId: 'cm-1', type: 'image' }, { id: 'm2', mediaId: 'cm-2', type: 'audio' }, { id: 'm3', mediaId: 'cm-3', fileMime: 'application/pdf' }, { id: 'm4', mediaId: 'cm-gone', type: 'image' }], aregoland_msg_x: null, other: 'x' } },
        { category: 'spaces', data: { aregoland_spaces: [{ id: 'S' }], aregoland_space_chats: { S: [{ mediaId: 'cm-4', fileMime: 'video/mp4' }, { mediaId: 'cm-1' }], T: 'kein' } } },
        { category: 'einstellungen', data: { aregoland_fsk: 18, aregoland_language: 'de' } },
        { category: 'beitritte', data: { aregoland_pending_join_requests: [], aregoland_child_space_join_wish: ['h'], aregoland_held_join_responses: [] } },
        { category: 'server_konto', data: { a: 1 } },
        { category: 'welt', data: 'kein Objekt' },
        { category: 'constructor', data: { aregoland_x: 1 } },
        { category: 'kreis', data: [1, 2] },
        { category: 'tagebuch', data: {} },
      ],
    };
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    for (const [label, text] of [
      ['valid', JSON.stringify(exportData)], ['not JSON', 'kaputt'], ['null', 'null'], ['no date', '{"categories":[]}'],
      ['categories not a list', '{"exportDate":"d","categories":{}}'], ['a category without data', '{"exportDate":"d","categories":[{"category":"x"}]}'],
      ['a null category', '{"exportDate":"d","categories":[null]}'], ['date a number', '{"exportDate":5,"categories":[]}'], ['empty list', '{"exportDate":"d","categories":[]}'],
    ] as Array<[string, string]>) {
      st({ op: 'read', label, text }, () => G.readGdprFile(text));
    }
    st({ op: 'unhandled' }, () => G.gdprUnhandledExportKeys());
    st({ op: 'excluded' }, () => G.GDPR_IMPORT_EXCLUDED);
    st({ op: 'import', label: 'the export' }, () => G.importGdprExport(exportData as never));
    st({ op: 'clear' }, () => localStorage.clear());
    st({ op: 'importData', label: 'plain JSON' }, () => G.importGdprData(enc.encode(JSON.stringify(exportData))));
    st({ op: 'clear' }, () => localStorage.clear());
    const zip = new ZW.ZipWriter(new Date(now));
    zip.addText('daten.json', JSON.stringify(exportData));
    zip.addFile('medien/cm-1.jpg', enc.encode('JPEG'));
    zip.addFile('medien/cm-2.weba', enc.encode('VOICE'));
    zip.addFile('medien/cm-3.pdf', enc.encode('PDF'));
    zip.addFile('medien/cm-4.bin', enc.encode('VID'));
    zip.addFile('medien/orphan.PNG', enc.encode('ORPH'));
    zip.addFile('medien/noext', enc.encode('NOEXT'));
    zip.addFile('medien/.hidden', enc.encode('H'));
    zip.addFile('medien/sub/', new Uint8Array());
    zip.addFile('medien/', new Uint8Array());
    zip.addText('fehlende-medien.txt', 'x');
    const archive = new Uint8Array(await (await zip.finish()).arrayBuffer());
    st({ op: 'importData', label: 'an archive' }, () => G.importGdprData(archive));
    const noDaten = new ZW.ZipWriter(new Date(now));
    noDaten.addText('andere.json', '{}');
    const noDatenBytes = new Uint8Array(await (await noDaten.finish()).arrayBuffer());
    st({ op: 'importData', label: 'an archive without daten.json' }, () => G.importGdprData(noDatenBytes));
    st({ op: 'importData', label: 'invalid JSON file' }, () => G.importGdprData(enc.encode('kaputt')));

    const media = ['cm-1', 'cm-2', 'cm-3', 'cm-4', 'orphan', 'noext', '.hidden', 'cm-gone'];
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String((e as Error).message ?? e).slice(0, 60)}`; }
      const held: Array<[string, string | null]> = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; held.push([k, localStorage.getItem(k)]); }
      held.sort((a, b) => (a[0] < b[0] ? -1 : 1));
      const stored: Record<string, unknown> = {};
      for (const id of media) {
        const m = await M.getChatMedia(id);
        if (m) stored[id] = { kind: m.kind, origin: m.origin, dataUrl: m.dataUrl, storedAt: m.storedAt };
      }
      out.push({ ...step, error, ret: JSON.stringify(ret), held: JSON.stringify(held), media: JSON.stringify(stored) });
    }
    localStorage.clear();
    return { about: 'a data export played back: which files read, which keys come back, which are excluded and why, the media of an archive, what is still missing (card 0, DSGVO; cover 4457 piece 5)', archive: btoa(String.fromCharCode(...archive)), steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: string }>;
  if (steps.some((s) => s.error && !/daten|invalid/.test(String(s.label)))) problems.push('app-data-import: a step threw');
  if (!steps.some((s) => s.op === 'import' && s.ret.includes('"excludedKeys":[{'))) problems.push('app-data-import: nothing was excluded');
  if (steps.find((s) => s.op === 'unhandled')?.ret !== '[]') problems.push('app-data-import: an exported key has no answer');
  return problems;
}
