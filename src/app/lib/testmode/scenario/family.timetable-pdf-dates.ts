import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { schoolBreaks as schoolBreaks5185 } from '@/app/data/german-school-holidays';
import { newTimetablePieceId as newTimetablePieceId5186, timetableEntriesFromText as fromText5186, createTimetablePlan, heutigerTag, loadTimetablePlans, setTimetableFreeDay as freeDay4234, setTimetableHolidays as holidays4234 } from '@/app/lib/group-timetable';
import { readPdfText as readPdf5186 } from '@/app/lib/pdf-text';
import { circleAct } from '@/app/lib/core/circle-core';
import { httpProbe } from '@/app/lib/testmode/virtual-accounts';
import { createElement } from 'react';
import MultiSelect from '@/app/components/MultiSelect';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * A one-page PDF with a text layer (Helvetica, one line per row), its
 * cross-reference table counted — what a school's „Termine" PDF holds,
 * without a file from outside (5186).
 */
function testPdf5186(lines: string[]): Blob {
  const esc = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
  const body = lines.map((l, i) => `BT /F1 12 Tf 50 ${780 - i * 20} Td (${esc(l)}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([out], { type: 'application/pdf' });
}

/**
 * 6432: the read step's pieces wait each on its own, inside the scenario's
 * 60 s (normal: the whole read takes 0.5–3 s). A piece that does not come
 * names itself, how late a 100 ms timer fired at that moment (a busy page)
 * and a plain health GET.
 */
const PDF_ENGINE_WAIT_MS = 15_000;

const PDF_WORKER_WAIT_MS = 10_000;

const PDF_READ_WAIT_MS = 25_000;

async function pdfPiece6432<T>(what: string, work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const asked = Date.now();
      void new Promise<number>((ok) => setTimeout(() => ok(Date.now() - asked), 100))
        .then(async (lag) => {
          const probe = await httpProbe(VIRTUAL_SERVER, 3_000);
          reject(new Error(`${what} did not come (${ms / 1000} s waited); a 100 ms timer fired after ${lag} ms; ${probe}`));
        });
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 5186 (card 11 11.31): „Aus PDF eintragen" — a school's PDF read on the
 * device (pdf.js from our own origin, 0.1.122), the core finds the entries
 * with kind and year, what already stands in the plan counts as present,
 * the ticked ones are written as own entries exactly as the form writes
 * them; a file that is no PDF is refused. A plan in a test group, dropped
 * locally at the end; nothing leaves the device.
 */
export default scenarioOf({
  id: 'family.timetable-pdf-dates',
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-5186';
    const made: string[] = [];
    const mine = () => loadTimetablePlans(groupId).find((p) => p.id === made[0]) ?? null;
    let text = '';
    try {
      await ctx.step('read', async () => {
        const pdf = testPdf5186([
          'Termine im Schuljahr 2026/27',
          'Herbstferien 12.10. - 23.10.2026',
          'Mi, 18.11.2026 Buss- und Bettag (unterrichtsfrei)',
          'Do, 26.11.2026 Elternsprechtag 15:00 Uhr',
          'Fr, 12.02.2027 beweglicher Ferientag',
          'Seite 1 von 1',
        ]);
        // 6432: a single 60 s hang on kind (emulator, page 57 % busy after a
        // build switch) said only „timed out“. Each piece now names itself.
        const t0 = Date.now();
        await pdfPiece6432('the pdf.js engine chunk', import('pdfjs-dist/legacy/build/pdf.mjs'), PDF_ENGINE_WAIT_MS);
        const engineMs = Date.now() - t0;
        const t1 = Date.now();
        const worker = await pdfPiece6432(
          'the pdf.js worker file',
          fetch(new URL('/pdf/pdf.worker.min.js', window.location.href).toString()).then((res) => `HTTP ${res.status}`, (e: unknown) => `net error ${e instanceof Error ? e.message : String(e)}`),
          PDF_WORKER_WAIT_MS,
        );
        const workerMs = Date.now() - t1;
        if (!worker.startsWith('HTTP 200')) throw new Error(`the pdf.js worker file answered ${worker}`);
        const r = await pdfPiece6432(
          `reading the PDF (engine loaded in ${engineMs} ms, worker file ${worker} in ${workerMs} ms)`,
          readPdf5186(pdf),
          PDF_READ_WAIT_MS,
        );
        text = r.text;
        if (r.pages !== 1 || r.scanned !== 0) throw new Error(`read ${r.pages} pages, ${r.scanned} scanned`);
        if (!text.includes('Herbstferien 12.10. - 23.10.2026')) throw new Error(`the text layer reads ${JSON.stringify(text)}`);
        if (text.split('\n')[0] !== 'Termine im Schuljahr 2026/27') throw new Error('the lines are not top to bottom');
      });
      await ctx.step('found', async () => {
        const got = fromText5186(text, '2026-10-01', []);
        const want = [
          ['Herbstferien', 'holidays', '2026-10-12', '2026-10-23'],
          ['Buss- und Bettag (unterrichtsfrei)', 'holiday', '2026-11-18', '2026-11-18'],
          ['Elternsprechtag', 'event', '2026-11-26', '2026-11-26'],
          ['beweglicher Ferientag', 'holiday', '2027-02-12', '2027-02-12'],
        ];
        const seen = got.map((e) => [e.name, e.kind, e.from, e.to]);
        if (JSON.stringify(seen) !== JSON.stringify(want)) throw new Error(`found ${JSON.stringify(seen)}`);
        if (got.some((e) => e.present)) throw new Error('an entry of an empty plan reads as present');
      });
      await ctx.step('enter', async () => {
        const plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        if (!plan) throw new Error('the plan was not stored');
        made.push(plan.id);
        holidays4234(plan.id, 'NI');
        // Niedersachsen's own Herbstferien 2026 stand in the plan by the state: present.
        const p0 = mine()!;
        const taken = [
          ...schoolBreaks5185('NI').map((b) => ({ from: b.from, to: b.to, free: true })),
        ];
        const first = fromText5186(text, '2026-10-01', taken);
        const autumn = schoolBreaks5185('NI').find((b) => b.from <= '2026-10-12' && '2026-10-23' <= b.to);
        if (Boolean(autumn) !== first.find((e) => e.name === 'Herbstferien')!.present) throw new Error('the state\'s Herbstferien are not read as present');
        for (const e of first.filter((x) => !x.present)) {
          if (!freeDay4234(p0.id, { id: newTimetablePieceId5186('fd'), kind: e.kind, name: e.name, from: e.from, to: e.to })) throw new Error(`${e.name} was not stored`);
        }
        const own = (mine()!.freeDays ?? []).filter((d) => !d.removed);
        if (own.length !== first.filter((x) => !x.present).length) throw new Error(`${own.length} own entries stored`);
        if (!own.some((d) => d.name === 'Elternsprechtag' && d.kind === 'event' && d.updatedAt)) throw new Error('the Termin is not an own entry with its stamp');
        // Read again: now all of it stands in the plan.
        const again = fromText5186(text, '2026-10-01', [...taken, ...own.map((d) => ({ from: d.from, to: d.to, free: d.kind !== 'event' }))]);
        if (!again.every((e) => e.present)) throw new Error(`read again, not present: ${again.filter((e) => !e.present).map((e) => e.name).join(', ')}`);
      });
      await ctx.step('rows', async () => {
        // 0.1.38: the list form's row with a second line and a value — what the
        // check list „Aus dem PDF gelesen" shows (name, kind, date; present grey).
        const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;visibility:hidden');
        let picked: string[] = ['a'];
        try {
          flushSync(() => root.render(createElement(MultiSelect<string>, {
            form: 'list', ariaLabel: i18n.t('kreis.timetablePdfRead'), value: picked, onChange: (v: string[]) => { picked = v; },
            options: [
              { value: 'a', label: 'Elternsprechtag', description: i18n.t('kreis.timetableFreeKindEvent'), trailing: '26.11.2026' },
              { value: 'b', label: 'Herbstferien', description: i18n.t('kreis.timetablePdfPresent'), trailing: '12.10.–23.10.', disabled: true },
            ],
          })));
          const rows = [...probe.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
          if (rows.length !== 2) throw new Error(`${rows.length} Zeilen gezeichnet`);
          if (rows[0].getAttribute('aria-checked') !== 'true' || rows[1].getAttribute('aria-checked') !== 'false') throw new Error('der Haken steht falsch');
          for (const [i, want] of [['Elternsprechtag', i18n.t('kreis.timetableFreeKindEvent'), '26.11.2026'], ['Herbstferien', i18n.t('kreis.timetablePdfPresent'), '12.10.–23.10.']].entries()) {
            const text = rows[i].textContent ?? '';
            for (const w of want) if (!text.includes(w)) throw new Error(`Zeile ${i + 1} ohne „${w}": „${text}"`);
          }
          if (!rows[1].disabled) throw new Error('„Schon im Plan" lässt sich anhaken');
          if (rows[0].getBoundingClientRect().height < 44) throw new Error(`Zeile nur ${rows[0].getBoundingClientRect().height} px hoch`);
          flushSync(() => rows[0].click());
          if (picked.length !== 0) throw new Error('ein Tipp auf die Zeile nimmt den Haken nicht weg');
        } finally { done(); }
      });
      await ctx.step('refused', async () => {
        let reason = '';
        try { await readPdf5186(new Blob(['kein PDF'], { type: 'application/pdf' })); } catch (e) { reason = e instanceof Error ? e.message : String(e); }
        if (reason !== 'pdf_unreadable') throw new Error(`a broken file gave ${JSON.stringify(reason)}`);
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.timetablePdfAdd', 'kreis.timetablePdfHint', 'kreis.timetablePdfReading', 'kreis.timetablePdfNothing', 'kreis.timetablePdfAllPast', 'kreis.timetablePdfUnreadable', 'kreis.timetablePdfRead', 'kreis.timetablePdfCheckHint', 'kreis.timetablePdfPresent']) {
          const t = i18n.t(key);
          if (!t || t === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      for (const id of made) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plans are still stored');
    });
  },
});
