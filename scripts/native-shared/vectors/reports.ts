/**
 * Reports and support vectors (N2, 3642bi; card 0.1.104, card 2.3), written by
 * the web app's own functions —
 *
 *   * the quick-report settings `aregoland_report_settings` (load, save);
 *   * the support tickets `aregoland_support_tickets` after every writer, step
 *     by step — record, report ticket, follow-up, merge of answers, read, done,
 *     hide, the cap of 50 — with the lists, the unread count and each ticket's
 *     status, latest answer and waiting time; broken stores; the pending thread;
 *   * the reading of the server's answers (`readAnswers`) and the status rules
 *     on hand-made tickets (broken ones too);
 *   * the support send rules (`checkSupportFiles`, `supportResultFromResponse`,
 *     `supportDoneResult`) over tables;
 *   * the canonical form of a report and its fingerprint (`report-canonical.ts`),
 *     the signed proof string, the media names inside the zip;
 *   * the founder's page reports (`readFounderPageReport`, `storePageReport`,
 *     family `aregoland_page_reports_`).
 *
 * The clock is set per step (`now`). The store is the stand-in's (`env.ts`).
 * Every medium of a canonical case is given as hex bytes; `media` is the
 * SHA-256 the platform computes over it. Records the caller builds travel as
 * TEXT (`raw`), because this file sorts object members and the store keeps the
 * writer's order. A function that throws records `{ threw: true }`.
 */
import { FIXED_NOW, installEnv, sha256hex, unhex } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;
const T = (n: number | string) => String(n).repeat(32).slice(0, 32);

const SETTINGS_KEY = 'aregoland_report_settings';
/** The events this part fires (the store's own change notice is not its). */
const OWN_EVENTS = ['aregoland-report-settings-changed', 'aregoland-support-tickets-changed', 'aregoland-page-reports-changed'];
const TICKETS_KEY = 'aregoland_support_tickets';

type Step = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; steps: Step[] }

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

/** What a call answered — or that it threw (the store's broken records do that). */
function attempt(fn: () => unknown): unknown {
  try {
    const r = fn();
    return r === undefined ? null : r;
  } catch {
    return { threw: true };
  }
}

const SETTINGS_STEPS: Step[] = [
  { op: 'load', now: T0 },
  { op: 'save', now: T0 + MIN, patch: { keepCopy: false } },
  { op: 'save', now: T0 + 2 * MIN, patch: { sendEarlier: false } },
  { op: 'save', now: T0 + 3 * MIN, patch: {} },
  { op: 'raw', now: T0 + 4 * MIN, value: '{"sendEarlier":true,"keepCopy":"ja","extra":1}' },
  { op: 'save', now: T0 + 5 * MIN, patch: { sendEarlier: false } },
  { op: 'raw', now: T0 + 6 * MIN, value: 'kaputt' },
  { op: 'raw', now: T0 + 7 * MIN, value: 'null' },
  { op: 'raw', now: T0 + 8 * MIN, value: '[true]' },
  { op: 'raw', now: T0 + 9 * MIN, value: '{"keepCopy":false}' },
  { op: 'raw', now: T0 + 10 * MIN, value: null },
  { op: 'save', now: T0 + 11 * MIN, patch: { keepCopy: true, sendEarlier: true } },
];

const answerRaw = (ticket: string, text: string, at: unknown, extra: Record<string, unknown> = {}) => ({ ticket, text, answered_at: at, ...extra });

const TICKET_SCENARIOS: Scenario[] = [
  {
    name: 'a-request-and-its-answers',
    steps: [
      { op: 'record', now: T0, ticket: T(1), text: 'Erste Zeile\nRest', opts: { files: ['a.png'], diag: true, filesMissing: 1 } },
      { op: 'record', now: T0 + MIN, ticket: T(2), text: '  \n Zweite Frage', opts: {} },
      { op: 'record', now: T0 + 2 * MIN, ticket: T(1), text: 'Erste Zeile\nRest', opts: { files: ['a.png'], diag: true, filesMissing: 1, issue: 12 } },
      { op: 'record', now: T0 + 3 * MIN, ticket: T(3), text: 'Ohne alles', opts: { files: [], diag: false, filesMissing: 0, issue: null } },
      { op: 'merge', now: T0 + 4 * MIN, raw: { answers: [answerRaw(T(1), 'Antwort eins', T0 + 4 * MIN, { video: 'https://v.example/x', section: { file: '4 Menschen Bedienung.md', heading: '  Kontakte  ' } }), answerRaw(T(9), 'Von anderswo', 77)] } },
      { op: 'merge', now: T0 + 5 * MIN, raw: { answers: [answerRaw(T(1), 'Antwort eins', T0 + 4 * MIN, { video: 'https://v.example/x', section: { file: '4 Menschen Bedienung.md', heading: '  Kontakte  ' } })] } },
      { op: 'read', now: T0 + 6 * MIN, ticket: T(1) },
      { op: 'read', now: T0 + 6 * MIN, ticket: T(2) },
      { op: 'followup', now: T0 + 7 * MIN, ticket: T(1), text: 'Hilft nicht' },
      { op: 'followup', now: T0 + 7 * MIN, ticket: T('f'), text: 'Unbekannt' },
      { op: 'followupAt', now: T0 + 8 * MIN, ticket: T(1), text: 'Noch eine', at: 5 },
      { op: 'merge', now: T0 + 9 * MIN, raw: { answers: [answerRaw(T(1), 'Antwort zwei', 1.5)] } },
      { op: 'merge', now: T0 + 10 * MIN, raw: { answers: [answerRaw(T(1), 'Antwort drei', 2)] } },
      { op: 'done', now: T0 + 11 * MIN, ticket: T(2) },
      { op: 'doneAt', now: T0 + 11 * MIN, ticket: T(3), at: 0 },
      { op: 'hide', now: T0 + 12 * MIN, ticket: T(9) },
      { op: 'merge', now: T0 + 13 * MIN, raw: { answers: [answerRaw(T(9), 'Zu spät', 99)] } },
      { op: 'hide', now: T0 + 14 * MIN, ticket: T('e') },
      { op: 'merge', now: T0 + 15 * MIN, raw: { answers: [] } },
      { op: 'merge', now: T0 + 15 * MIN, raw: null },
    ],
  },
  {
    name: 'reports-stand-apart',
    steps: [
      { op: 'reportTicket', now: T0, ticket: T(3), name: 'Mia', issue: null },
      { op: 'reportTicket', now: T0 + MIN, ticket: T(4), name: 'Leo', issue: 7 },
      { op: 'record', now: T0 + 2 * MIN, ticket: T(5), text: 'Frage', opts: { issue: 3 } },
      { op: 'merge', now: T0 + 3 * MIN, raw: { answers: [answerRaw(T(3), 'Zur Meldung', 50), answerRaw(T(5), 'Zur Frage', 51)] } },
      { op: 'reportTicket', now: T0 + 4 * MIN, ticket: T(3), name: 'Mia 2', issue: 0 },
      { op: 'hide', now: T0 + 5 * MIN, ticket: T(4) },
      { op: 'read', now: T0 + 6 * MIN, ticket: T(3) },
    ],
  },
  {
    name: 'broken-store',
    steps: [
      { op: 'raw', now: T0, value: '[{"ticket":"x","text":5,"sentAt":1},null,3,"s",{"ticket":"y","text":null,"sentAt":2,"followups":"ab","unread":1},{"sentAt":3,"text":"z","ticket":"z","unread":true,"answer":{"answeredAt":1,"text":"t"},"zusatz":{"b":1,"a":[1,2]}},{"ticket":"n","text":"x","sentAt":4,"followups":5}]' },
      { op: 'followup', now: T0 + MIN, ticket: 'y', text: 'nach' },
      { op: 'read', now: T0 + 2 * MIN, ticket: 'z' },
      { op: 'merge', now: T0 + 3 * MIN, raw: { answers: [answerRaw(T('a'), 'neu', 3)] } },
      { op: 'followup', now: T0 + 4 * MIN, ticket: 'n', text: 'geht nicht' },
      { op: 'raw', now: T0 + 5 * MIN, value: '[{"ticket":"cccccccccccccccccccccccccccccccc","text":"a","sentAt":1,"followups":[1,{"text":"f","sentAt":2}]},{"ticket":"cccccccccccccccccccccccccccccccc","text":"b","sentAt":2}]' },
      { op: 'done', now: T0 + 6 * MIN, ticket: T('c') },
      { op: 'merge', now: T0 + 7 * MIN, raw: { answers: [answerRaw(T('c'), 'x', 1)] } },
      { op: 'raw', now: T0 + 7 * MIN, value: '[{"ticket":"cccccccccccccccccccccccccccccccc","text":"a","sentAt":1,"followups":[1,2,1]}]' },
      { op: 'merge', now: T0 + 7 * MIN, raw: { answers: [answerRaw(T('c'), 'y', 2)] } },
      { op: 'raw', now: T0 + 8 * MIN, value: '{"ticket":"x"}' },
      { op: 'raw', now: T0 + 9 * MIN, value: 'kaputt' },
      { op: 'raw', now: T0 + 10 * MIN, value: '[{"ticket":"dddddddddddddddddddddddddddddddd","text":null,"sentAt":1e21,"unread":0,"answer":0,"followups":[{"text":"a","sentAt":-0,"answer":{"text":"\\u00e4\\u2028","answeredAt":0.1}}]}]' },
      { op: 'merge', now: T0 + 11 * MIN, raw: { answers: [answerRaw(T('d'), 'x', 1)] } },
      { op: 'merge', now: T0 + 11 * MIN, raw: { answers: [answerRaw(T('d'), '\u00e4\u2028', 0.1)] } },
      { op: 'record', now: T0 + 12 * MIN, ticket: T('d'), text: 'neu', opts: {} },
    ],
  },
  {
    name: 'only-fifty-stay',
    steps: [
      { op: 'fill', now: T0, count: 52 },
      { op: 'reportTicket', now: T0 + MIN, ticket: T('b'), name: 'X', issue: null },
    ],
  },
  {
    name: 'pending-thread',
    steps: [
      { op: 'peek', now: T0 },
      { op: 'request', now: T0, ticket: T(1) },
      { op: 'peek', now: T0 },
      { op: 'take', now: T0 },
      { op: 'take', now: T0 },
      { op: 'request', now: T0, ticket: T(2) },
      { op: 'request', now: T0, ticket: null },
      { op: 'peek', now: T0 },
    ],
  },
];

/** What the server may answer at GET /support/answers — good and bad entries. */
const ANSWER_INPUTS: unknown[] = [
  null, 5, 'x', {}, { answers: null }, { answers: {} }, { answers: [] },
  {
    answers: [
      null, 7, { ticket: T(1) }, { ticket: 'ABCDEF'.repeat(6).slice(0, 32), text: 'x' }, { ticket: T(1), text: '   ' }, { ticket: T(1), text: 5 },
      { ticket: T(1), text: 'gut', answered_at: 12 },
      { ticket: T(2), text: 'ohne Zeit' },
      { ticket: T(3), text: 'mit Video', video: 'https://v/x', answered_at: '12' },
      { ticket: T(4), text: 'falsches Video', video: 'http://v/x', answered_at: 1 },
      { ticket: T(5), text: 'Abschnitt', section: { file: 'Hilfe.md', heading: ' Eins ' }, answered_at: 1 },
      { ticket: T(6), text: 'Abschnitt weg', section: { file: '../x.md', heading: 'Eins' }, answered_at: 1 },
      { ticket: T(7), text: 'Abschnitt Umlaut', section: { file: 'Über_das-Konto 2.md', heading: 'Ä' }, answered_at: 1 },
      { ticket: T(8), text: 'Überschrift leer', section: { file: 'Hilfe.md', heading: '  ' }, answered_at: 1 },
      { ticket: T(9), text: 'Überschrift lang', section: { file: 'Hilfe.md', heading: 'h'.repeat(161) }, answered_at: 1 },
      { ticket: T(9), text: 'Überschrift 160', section: { file: 'Hilfe.md', heading: 'h'.repeat(160) }, answered_at: 1 },
      { ticket: T('a'), text: 'Datei lang', section: { file: `${'d'.repeat(81)}.md`, heading: 'x' }, answered_at: 1 },
      { ticket: T('a'), text: 'Datei 80', section: { file: `${'d'.repeat(80)}.md`, heading: 'x' }, answered_at: 1 },
      { ticket: T('b'), text: 'Datei ohne md', section: { file: 'Hilfe.txt', heading: 'x' }, answered_at: 1 },
      { ticket: T('c'), text: 'Abschnitt kaputt', section: 'Hilfe.md', answered_at: 1 },
      { ticket: T('d'), text: 'Abschnitt Ziffern', section: { file: '١٢ Kapitel.md', heading: 'x' }, answered_at: 1 },
      { ticket: T('e'), text: 'Zeit NaN-artig', answered_at: null },
      { ticket: T('f'), text: ' ﻿', answered_at: 1 },
    ],
  },
];

/** Hand-made tickets for the status rules — the shapes the store may hold. */
const STATUS_INPUTS: unknown[] = [
  { ticket: T(1), text: 'x', sentAt: 1 },
  { ticket: T(1), text: 'x', sentAt: 1, answer: { text: 'a', answeredAt: 5 } },
  { ticket: T(1), text: 'x', sentAt: 1, answer: { text: 'a', answeredAt: 5 }, doneAt: 9 },
  { ticket: T(1), text: 'x', sentAt: 1, answer: { text: 'a', answeredAt: 5 }, doneAt: 0 },
  { ticket: T(1), text: 'x', sentAt: 1, answer: { text: 'a', answeredAt: 5 }, followups: [{ text: 'f', sentAt: 20 }] },
  { ticket: T(1), text: 'x', sentAt: 1, answer: { text: 'a', answeredAt: 5 }, followups: [{ text: 'f', sentAt: 20, answer: { text: 'b', answeredAt: 30 } }] },
  { ticket: T(1), text: 'x', sentAt: 1, followups: [{ text: 'f', sentAt: 20, answer: { text: 'b', answeredAt: 30 } }, { text: 'g', sentAt: 40 }] },
  { ticket: T(1), text: 'x', sentAt: 1, followups: [] },
  { ticket: T(1), text: 'x', sentAt: 1, followups: 'ab' },
  { ticket: T(1), text: 'x', sentAt: 1, followups: '' },
  { ticket: T(1), text: 'x', sentAt: 1, followups: 5 },
  { ticket: T(1), text: 'x', sentAt: 1, followups: [null] },
  { ticket: T(1), text: 'x', sentAt: 1, followups: [0] },
  { ticket: T(1), text: 'x', sentAt: 1, followups: null, answer: 0 },
  { ticket: T(1), text: 'x', followups: [{ sentAt: 'früh' }] },
  { ticket: T(1), text: 'x', answer: 'ja' },
];

const FILE_INPUTS: Array<Array<{ type: string; size: number }>> = [
  [],
  [{ type: 'image/jpeg', size: 1000 }],
  [{ type: '', size: 1000 }],
  [{ type: 'application/zip', size: 1000 }],
  [{ type: '', size: 11 * 1024 * 1024 }],
  [{ type: 'image/png', size: 10 * 1024 * 1024 }],
  [{ type: 'image/png', size: 10 * 1024 * 1024 + 1 }],
  [{ type: 'image/png', size: 9e6 }, { type: 'image/webp', size: 9e6 }, { type: 'application/pdf', size: 9e6 }],
  [{ type: 'application/zip', size: 99e6 }],
  Array.from({ length: 10 }, () => ({ type: 'image/png', size: 1 })),
  Array.from({ length: 11 }, () => ({ type: 'image/png', size: 1 })),
  [{ type: 'image/PNG', size: 1 }],
];

const RESPONSE_INPUTS: Array<{ status: number; error?: unknown; ticket?: unknown; missing?: unknown; issue?: unknown }> = [
  { status: 200 },
  { status: 201, ticket: T(1), missing: 2, issue: 14 },
  { status: 200, ticket: T(1).toUpperCase(), missing: 0, issue: 0 },
  { status: 299, ticket: 'abc', missing: 1.5, issue: -3 },
  { status: 200, ticket: 5, missing: '2', issue: '4' },
  { status: 300 },
  { status: 199 },
  { status: 404, error: 'followup_unknown' },
  { status: 400, error: 'ticket_invalid' },
  { status: 400, error: 'issue_invalid' },
  { status: 409, error: 'followup_waiting' },
  { status: 415, error: 'attachment_type' },
  { status: 413, error: 'attachment_too_large' },
  { status: 413, error: 'attachments_too_large' },
  { status: 400, error: 'attachments_too_many' },
  { status: 400, error: 'attachment_broken' },
  { status: 400, error: 'attachment_empty' },
  { status: 413, error: 'diagnostics_too_large' },
  { status: 400, error: 'text_too_long' },
  { status: 413 },
  { status: 429 },
  { status: 429, error: 'text_too_long' },
  { status: 401 },
  { status: 403, error: 'no_al_id' },
  { status: 403 },
  { status: 500 },
  { status: 502, error: null },
  { status: 0 },
];

const DONE_INPUTS: Array<{ status: number; error?: unknown }> = [
  { status: 200 }, { status: 204, error: 'x' }, { status: 404, error: 'issue_gone' }, { status: 404, error: 'ticket_unknown' }, { status: 404 },
  { status: 401 }, { status: 403, error: 'no_al_id' }, { status: 429 }, { status: 500 }, { status: 0 },
];

const MEDIA_NAMES: Array<{ n: number; mime?: string; fileName?: string; blobType?: string }> = [
  { n: 1, mime: 'image/jpeg' },
  { n: 2, mime: 'IMAGE/PNG; charset=x' },
  { n: 3, mime: ' audio/webm;codecs=opus ' },
  { n: 4, mime: 'application/x-unknown', fileName: 'Brief.DOCX' },
  { n: 5, fileName: 'ohne-endung' },
  { n: 6, fileName: 'x.toolongext' },
  { n: 7, fileName: 'a.tar.gz' },
  { n: 8, mime: '', blobType: 'video/quicktime' },
  { n: 9, mime: '', fileName: 'Ü.mp3' },
  { n: 10 },
  { n: 11, mime: 'audio/aac', fileName: 'x.wav' },
  { n: 12, mime: '﻿image/gif' },
  { n: 13, fileName: 'name.ä1' },
];

const DEV = 'AC-1111-2222-3333-4444-5555-6666';
interface CanonItem { mine?: unknown; name?: unknown; deviceId?: unknown; at?: unknown; kind?: unknown; text?: unknown; reported?: unknown; blobHex?: string | null }
interface CanonCase { name: string; target: Record<string, unknown>; reasons: unknown[]; note: unknown; items: CanonItem[] }

const CANONICAL_CASES: CanonCase[] = [
  {
    name: 'the-smoke-report',
    target: { kind: 'message', name: 'Bob  Bauer', deviceId: DEV },
    reasons: ['threat', 'insult', 'threat'],
    note: '  Jeden\r\nTag ',
    items: [
      { mine: false, name: '  Bob \n Bauer ', deviceId: DEV, at: 1792260000123, kind: 'text', text: 'Du bist\r\ndumm\u0007 ', reported: false },
      { mine: true, name: 'Ich', deviceId: DEV, at: 1792260001000, kind: 'text', text: 'Lass mich', reported: false },
      { mine: false, name: 'Bob', deviceId: 'not-an-id', at: 1792260002000, kind: 'photo', text: 'Bild', reported: false, blobHex: 'ffd8ffe009080706' },
      { mine: false, name: 'Bob', deviceId: DEV, at: 1792260003000, kind: 'voice', text: '', reported: true, blobHex: '00010203' },
      { mine: false, name: 'Bob', deviceId: DEV, at: 1792260004000, kind: 'video', text: '', reported: false, blobHex: null },
      { mine: false, name: 'Bob', deviceId: DEV, at: 1792260005000, kind: 'text', text: 'mit Blob', reported: false, blobHex: 'aa' },
    ],
  },
  {
    name: 'a-person-no-messages',
    target: { kind: 'person', name: ' Eva Mai ', deviceId: 'AC-abcdef' },
    reasons: [],
    note: '',
    items: [],
  },
  {
    name: 'a-group-without-device',
    target: { kind: 'group', name: 'Klasse 5b' },
    reasons: ['spam', 'other', 'spam', 'mobbing'],
    note: '\r\r\n\u0000\u001f\u007f\u0080 x\u000b\u000c',
    items: [{ mine: 0, name: 'Tab\tName', deviceId: 'AC-12345', at: 1.5, kind: 'file', text: 'Datei.pdf', reported: 1, blobHex: '' }],
  },
  {
    name: 'device-ids-checked',
    target: { kind: 'message', name: 'x', deviceId: 'AC-12345' },
    reasons: ['insult'],
    note: 'n',
    items: [
      { mine: false, name: 'a', deviceId: 'AC-123456', at: 1, kind: 'text', text: 't', reported: false },
      { mine: false, name: 'b', deviceId: `AC-${'f'.repeat(60)}`, at: 2, kind: 'text', text: 't', reported: false },
      { mine: false, name: 'c', deviceId: `AC-${'f'.repeat(61)}`, at: 3, kind: 'text', text: 't', reported: false },
      { mine: false, name: 'd', deviceId: 'ac-123456', at: 4, kind: 'text', text: 't', reported: false },
      { mine: false, name: 'e', deviceId: 5, at: 5, kind: 'text', text: 't', reported: false },
      { mine: false, name: 5, deviceId: null, at: 6, kind: 'text', text: null, reported: false },
    ],
  },
  {
    name: 'cut-at-the-limits',
    target: { kind: 'message', name: `${'n'.repeat(79)}😀 rest`, deviceId: null },
    reasons: ['other'],
    note: `${'a'.repeat(3999)}😀b`,
    items: [
      { mine: false, name: `  ${'x '.repeat(50)}`, deviceId: null, at: 7, kind: 'text', text: `${'t'.repeat(3998)}😀😀`, reported: false },
      { mine: false, name: 'q', deviceId: null, at: 8, kind: 'text', text: `\n\n${'u'.repeat(4000)}  `, reported: false },
    ],
  },
  {
    name: 'missing-fields',
    target: { name: 'nur Name' },
    reasons: ['x'],
    note: 7,
    items: [{ name: 'leer' }],
  },
];

const PROOF_STRINGS: Array<[string, string]> = [
  [DEV, 'ab'.repeat(32)],
  ['', ''],
  ['AC-x|y', 'z'],
];

/** A page report as a node sends it (`payload.report`). */
const pageRaw = (id: string, receivedAt: string, extra: Record<string, unknown> = {}) => ({
  id, received_at: receivedAt, target: { kind: 'block', id: 'termine', title: 'Termine' }, quote: 'Fest am Samstag', reasons: ['spam', 'copyright', 'insult', 'x'],
  note: 'Bitte\r\nprüfen', contact: 'a@b.de', name: 'Eva', good_faith: true, ...extra,
});
const ID = (c: string) => `${c.repeat(8)}-${c.repeat(4)}-${c.repeat(4)}-${c.repeat(4)}-${c.repeat(12)}`;

const FOUNDER_INPUTS: unknown[] = [
  null, 5, 'x', [], {},
  pageRaw(ID('a'), '2026-10-21T12:00:00.000Z'),
  pageRaw(ID('A'), '2026-10-21T12:00:00.000Z'),
  pageRaw('a'.repeat(36), '2026-10-21T12:00:00.000Z'),
  pageRaw(ID('b'), 'gestern'),
  pageRaw(ID('b'), 5),
  pageRaw(ID('b'), '2026-10-21'),
  pageRaw(ID('b'), '2026-10-21T12:00:00+02:00'),
  pageRaw(ID('c'), '2026-10-21T12:00:00.000Z', { target: { kind: 'house', id: 'x', title: 'y' } }),
  pageRaw(ID('c'), '2026-10-21T12:00:00.000Z', { target: { kind: 'file', id: `  ${'i'.repeat(130)}`, title: '' } }),
  pageRaw(ID('c'), '2026-10-21T12:00:00.000Z', { target: { kind: 'event', id: 5, title: 'T'.repeat(130) } }),
  pageRaw(ID('c'), '2026-10-21T12:00:00.000Z', { target: { kind: 'other' } }),
  pageRaw(ID('c'), '2026-10-21T12:00:00.000Z', { target: null, reasons: 'spam', note: 5, contact: 'kein-mail', name: '  ', good_faith: 'true', quote: 'q'.repeat(600) }),
  pageRaw(ID('d'), '2026-10-21T12:00:00.000Z', { contact: `${'l'.repeat(64)}@x.de`, name: 'n'.repeat(250) }),
  pageRaw(ID('d'), '2026-10-21T12:00:00.000Z', { contact: `${'l'.repeat(65)}@x.de` }),
  pageRaw(ID('d'), '2026-10-21T12:00:00.000Z', { contact: `a@${'d'.repeat(190)}.de` }),
  pageRaw(ID('d'), '2026-10-21T12:00:00.000Z', { contact: `a@${'d'.repeat(191)}.de` }),
  pageRaw(ID('d'), '2026-10-21T12:00:00.000Z', { contact: 'a@b.c.d' }),
  pageRaw(ID('d'), '2026-10-21T12:00:00.000Z', { contact: 'a@b.c' }),
  pageRaw(ID('d'), '2026-10-21T12:00:00.000Z', { contact: ' a@b..de ' }),
  pageRaw(ID('d'), '2026-10-21T12:00:00.000Z', { contact: 'a b@c.de' }),
  pageRaw(ID('d'), '2026-10-21T12:00:00.000Z', { contact: 'a@@c.de' }),
  pageRaw(ID('d'), '2026-10-21T12:00:00.000Z', { contact: 'ä@ö.üü' }),
];

const PAGE_STEPS: Step[] = [
  { op: 'store', now: T0, space: 's1', raw: pageRaw(ID('1'), '2026-10-21T12:00:00.000Z') },
  { op: 'store', now: T0 + MIN, space: 's1', raw: pageRaw(ID('2'), '2026-10-20T12:00:00.000Z', { note: 'älter' }) },
  { op: 'store', now: T0 + 2 * MIN, space: 's1', raw: pageRaw(ID('3'), '2026-10-22T12:00:00.000Z', { note: 'neuer' }) },
  { op: 'store', now: T0 + 3 * MIN, space: 's1', raw: pageRaw(ID('1'), '2026-10-23T12:00:00.000Z', { note: 'dieselbe id' }) },
  { op: 'store', now: T0 + 4 * MIN, space: 's1', raw: pageRaw(ID('4'), '2026-10-21T12:00:00.000Z', { note: 'gleiche Zeit' }) },
  { op: 'store', now: T0 + 5 * MIN, space: 's2', raw: pageRaw(ID('5'), '2026-10-21T12:00:00.000Z') },
  { op: 'raw', now: T0 + 6 * MIN, space: 's3', value: '[{"receivedAt":"2026-10-20T00:00:00.000Z","id":"x","b":{"z":1,"a":2}}]' },
  { op: 'store', now: T0 + 7 * MIN, space: 's3', raw: pageRaw(ID('6'), '2026-10-21T12:00:00.000Z') },
  { op: 'raw', now: T0 + 8 * MIN, space: 's4', value: 'kaputt' },
  { op: 'store', now: T0 + 9 * MIN, space: 's4', raw: pageRaw(ID('7'), '2026-10-21T12:00:00.000Z') },
  { op: 'raw', now: T0 + 10 * MIN, space: 's5', value: '{"id":"x"}' },
  { op: 'store', now: T0 + 11 * MIN, space: 's5', raw: pageRaw(ID('8'), '2026-10-21T12:00:00.000Z') },
  { op: 'raw', now: T0 + 12 * MIN, space: 's6', value: '[null]' },
  { op: 'store', now: T0 + 13 * MIN, space: 's6', raw: pageRaw(ID('9'), '2026-10-21T12:00:00.000Z') },
  { op: 'raw', now: T0 + 14 * MIN, space: 's7', value: '[]' },
  { op: 'store', now: T0 + 15 * MIN, space: 's7', raw: pageRaw(ID('9'), '2026-10-21T12:00:00.000Z') },
  { op: 'fill', now: T0 + 16 * MIN, space: 's8', count: 502 },
];

export async function build() {
  const env = installEnv('reports-vectors-3642bi');
  // 3642bz: card 0's reports live in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const hadCustom = Object.getOwnPropertyDescriptor(g, 'CustomEvent');
  let events: string[] = [];
  let restoreFetch = () => {};
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { if (OWN_EVENTS.includes(e.type)) events.push(e.type); return true; }, configurable: true, writable: true });
  if (typeof g.CustomEvent !== 'function') {
    Object.defineProperty(g, 'CustomEvent', { value: class extends Event { detail: unknown; constructor(t: string, o?: { detail?: unknown }) { super(t); this.detail = o?.detail; } }, configurable: true, writable: true });
  }
  try {
    const settings = await import('../../../src/app/lib/report-settings');
    const tickets = await import('../../../src/app/lib/support-tickets');
    const message = await import('../../../src/app/lib/support-message');
    const canonical = await import('../../../src/app/lib/report-canonical');
    const proof = await import('../../../src/app/lib/report-proof');
    const send = await import('../../../src/app/lib/report-send');
    const pages = await import('../../../src/app/lib/page-reports');
    const session = await import('../../../src/app/auth/session-token');

    // The server of GET /support/answers and its receipt, for fetchSupportAnswers.
    let serverAnswers: unknown = null;
    let acked: unknown = null;
    const hadFetch = g.fetch;
    g.fetch = async (url: string, init?: { method?: string; body?: string }) => {
      if (String(url).endsWith('/support/answers/ack')) {
        acked = JSON.parse(init?.body ?? 'null');
        return new Response('{}', { status: 200 });
      }
      if (String(url).endsWith('/support/answers')) return new Response(JSON.stringify(serverAnswers), { status: 200 });
      throw new Error(`reports vectors: no stand-in for ${String(url)}`);
    };
    restoreFetch = () => { g.fetch = hadFetch; };
    session.setSessionToken('reports-vectors-token');

    // ── settings ──
    localStorage.clear();
    const settingSteps = [];
    for (const st of SETTINGS_STEPS) {
      clock = st.now;
      events = [];
      let ret: unknown = null;
      if (st.op === 'load') ret = settings.loadReportSettings();
      else if (st.op === 'save') ret = settings.saveReportSettings(st.patch as never);
      else if (st.value === null) localStorage.removeItem(SETTINGS_KEY);
      else localStorage.setItem(SETTINGS_KEY, st.value as string);
      settingSteps.push({ ...st, ret, events, after: { stored: localStorage.getItem(SETTINGS_KEY), settings: settings.loadReportSettings() } });
    }

    // ── tickets ──
    const view = (t: unknown) => ({
      status: attempt(() => tickets.supportTicketStatus(t as never)),
      latest: attempt(() => tickets.latestSupportAnswer(t as never)),
      waitingSince: attempt(() => tickets.supportWaitingSince(t as never)),
    });
    const ticketScenarios = [];
    for (const sc of TICKET_SCENARIOS) {
      localStorage.clear();
      tickets.takeSupportThread();
      const out = [];
      for (const st of sc.steps) {
        clock = st.now;
        events = [];
        let ret: unknown = null;
        switch (st.op) {
          case 'record': ret = attempt(() => tickets.recordSupportTicket(st.ticket as string, st.text as string, st.opts as never)); break;
          case 'reportTicket': ret = attempt(() => tickets.recordReportTicket(st.ticket as string, st.name as string, st.issue as number | null)); break;
          case 'followup': ret = attempt(() => tickets.recordSupportFollowup(st.ticket as string, st.text as string)); break;
          case 'followupAt': ret = attempt(() => tickets.recordSupportFollowup(st.ticket as string, st.text as string, st.at as number)); break;
          case 'read': ret = attempt(() => tickets.markSupportTicketRead(st.ticket as string)); break;
          case 'done': ret = attempt(() => tickets.markSupportTicketDone(st.ticket as string)); break;
          case 'doneAt': ret = attempt(() => tickets.markSupportTicketDone(st.ticket as string, st.at as number)); break;
          case 'hide': ret = attempt(() => tickets.hideSupportTicket(st.ticket as string)); break;
          case 'merge': {
            // fetchSupportAnswers itself, over a stand-in server.
            serverAnswers = st.raw;
            acked = null;
            ret = { neu: await tickets.fetchSupportAnswers(), acked };
            break;
          }
          case 'fill':
            for (let i = 0; i < (st.count as number); i++) tickets.recordSupportTicket(String(i).padStart(32, '0'), `Frage ${i}`);
            break;
          case 'request': ret = tickets.requestSupportThread(st.ticket as string | null) ?? null; break;
          case 'peek': ret = tickets.peekSupportThread(); break;
          case 'take': ret = tickets.takeSupportThread(); break;
          case 'raw':
            if (st.value === null) localStorage.removeItem(TICKETS_KEY);
            else localStorage.setItem(TICKETS_KEY, st.value as string);
            break;
          default: throw new Error(`reports vectors: no op ${st.op}`);
        }
        const support = tickets.loadSupportTickets();
        const reports = tickets.loadReportTickets();
        out.push({
          ...st,
          ret,
          events: st.op === 'fill' ? events.length : events,
          after: {
            stored: localStorage.getItem(TICKETS_KEY),
            support,
            reports,
            unread: tickets.unreadSupportCount(),
            views: [...support, ...reports].map(view),
            pending: tickets.peekSupportThread(),
          },
        });
      }
      ticketScenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    tickets.takeSupportThread();

    clock = T0;
    const readAnswers = ANSWER_INPUTS.map((raw) => ({ raw, answers: attempt(() => tickets.readAnswers(raw)) }));
    const statuses = STATUS_INPUTS.map((t) => ({ ticket: t, ...view(t) }));
    const unreadOf = [
      [],
      [{ unread: true }, { unread: 1 }, { unread: 0 }, {}, { unread: 'x' }],
    ].map((list) => ({ list, count: tickets.unreadSupportCount(list as never) }));

    // ── support send rules ──
    const files = FILE_INPUTS.map((list) => ({ files: list, refused: message.checkSupportFiles(list) }));
    const responses = RESPONSE_INPUTS.map((r) => ({ ...r, result: message.supportResultFromResponse(r.status, r.error, r.ticket, r.missing, r.issue) }));
    const doneResults = DONE_INPUTS.map((r) => ({ ...r, result: message.supportDoneResult(r.status, r.error) }));

    // ── canonical form, proof string, media names ──
    const canonicals = [];
    for (const c of CANONICAL_CASES) {
      const items = c.items.map((it) => {
        const { blobHex, ...rest } = it;
        return { ...rest, ...(blobHex === undefined ? {} : { blob: blobHex === null ? null : new Blob([unhex(blobHex)]) }) };
      });
      const input = { target: c.target, reasons: c.reasons, note: c.note, items } as never;
      canonicals.push({
        ...c,
        // What the platform hands the core for each item: the SHA-256 of its medium.
        digests: c.items.map((it) => (it.blobHex === undefined || it.blobHex === null ? null : sha256hex(unhex(it.blobHex)))),
        canonical: await canonical.reportCanonical(input),
        fingerprint: await canonical.reportFingerprint(input),
      });
    }
    const proofStrings = PROOF_STRINGS.map(([deviceId, fingerprint]) => ({ deviceId, fingerprint, signed: proof.reportProofSignedString(deviceId, fingerprint) }));
    const mediaNames = MEDIA_NAMES.map((m) => ({
      ...m,
      name: send.reportMediaName(m.n, { mime: m.mime, fileName: m.fileName, blob: m.blobType === undefined ? undefined : new Blob([], { type: m.blobType }) }),
    }));

    // ── the founder's page reports ──
    const founder = FOUNDER_INPUTS.map((raw) => ({ raw, report: pages.readFounderPageReport('s1', 'node-1', raw) }));
    localStorage.clear();
    const pageSteps = [];
    for (const st of PAGE_STEPS) {
      clock = st.now;
      events = [];
      let ret: unknown = null;
      const key = `aregoland_page_reports_${st.space as string}`;
      if (st.op === 'store') {
        const rep = pages.readFounderPageReport(st.space as string, 'node-1', st.raw);
        ret = attempt(() => pages.storePageReport(rep!));
      } else if (st.op === 'fill') {
        for (let i = 0; i < (st.count as number); i++) {
          const id = `${String(i).padStart(8, '0')}-0000-0000-0000-000000000000`;
          pages.storePageReport(pages.readFounderPageReport(st.space as string, 'node-1', pageRaw(id, new Date(T0 + (i % 7) * MIN).toISOString(), { note: `n${i}` }))!);
        }
      } else {
        localStorage.setItem(key, st.value as string);
      }
      pageSteps.push({ ...st, ret, events: st.op === 'fill' ? events.length : events, after: { stored: localStorage.getItem(key), list: pages.loadPageReports(st.space as string) } });
    }
    localStorage.clear();

    return {
      about: 'reports and support (3642bi): settings, support tickets step by step, answers, send rules, the canonical form and fingerprint, media names, founder page reports',
      limits: {
        // Single constants before 4457ai, `SUPPORT_LIMITS` since.
        ...((m: Record<string, unknown> & { SUPPORT_LIMITS?: { text: number; fileMax: number; filesSumMax: number; filesMax: number } }) => ({
          supportTextMax: m.SUPPORT_LIMITS?.text ?? m.SUPPORT_TEXT_MAX,
          supportFileTypes: [...(m.SUPPORT_FILE_TYPES as readonly string[])],
          supportFileMax: m.SUPPORT_LIMITS?.fileMax ?? m.SUPPORT_FILE_MAX,
          supportFilesSumMax: m.SUPPORT_LIMITS?.filesSumMax ?? m.SUPPORT_FILES_SUM_MAX,
          supportFilesMax: m.SUPPORT_LIMITS?.filesMax ?? m.SUPPORT_FILES_MAX,
        }))(message as unknown as Record<string, unknown>),
        reportReasons: [...send.REPORT_REASONS],
        // Single constants before 4457ae, `REPORT_LIMITS` since.
        reportNoteMax: (send as unknown as { REPORT_LIMITS?: { note: number } }).REPORT_LIMITS?.note ?? (send as unknown as { REPORT_NOTE_MAX: number }).REPORT_NOTE_MAX,
        reportMediaMax: (send as unknown as { REPORT_LIMITS?: { media: number } }).REPORT_LIMITS?.media ?? (send as unknown as { REPORT_MEDIA_MAX: number }).REPORT_MEDIA_MAX,
        reportProofVersion: canonical.REPORT_PROOF_VERSION,
      },
      settings: settingSteps,
      tickets: ticketScenarios,
      readAnswers,
      statuses,
      unreadOf,
      files,
      responses,
      doneResults,
      canonicals,
      proofStrings,
      mediaNames,
      founder,
      pageSteps,
    };
  } finally {
    restoreFetch();
    (await import('../../../src/app/auth/session-token')).clearSessionToken();
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch); else delete g.dispatchEvent;
    if (hadCustom) Object.defineProperty(g, 'CustomEvent', hadCustom); else delete g.CustomEvent;
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.tickets.length !== TICKET_SCENARIOS.length) problems.push('reports: a ticket scenario is missing');
  if (doc.canonicals.length !== CANONICAL_CASES.length) problems.push('reports: a canonical case is missing');
  if (!doc.canonicals.some((c) => c.canonical.includes('\\ud83d'))) problems.push('reports: no canonical case cuts a surrogate pair');
  return problems;
}
