/**
 * Test helper for `report-sheet.spec.ts` (3375bi). Served and transformed by
 * the Vite dev server like the other *.mount.ts helpers; never part of a build.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ReportSheet from '@/app/components/ReportSheet';
import ChatScreen from '@/app/components/ChatScreen';
import { setSessionToken } from '@/app/auth/session-token';
import type { StoredMessage } from '@/app/lib/chats';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3642bz: reports and support live in the core's cards module (card 0.134.5);
// the app opens Hilfe only once it stands — these mounts wait for it the same way.
await whenCards();

let root: Root | null = null;

function host(): HTMLElement {
  document.getElementById('report-host')?.remove();
  const el = document.createElement('div');
  el.id = 'report-host';
  el.style.cssText = 'position:fixed;inset:0;z-index:9999;';
  document.body.appendChild(el);
  return el;
}

const msg = (id: string, sender: 'me' | 'them', text: string, at: number, extra: Partial<StoredMessage> = {}): StoredMessage => ({
  id, text, sender, timestamp: new Date(at).toISOString().slice(11, 16), at, status: 'read', type: 'text', ...extra,
});

/** The sheet alone, for a reported message with 8 messages before it. */
/** A tiny real JPEG (1×1, white) as the photo of a message — its original travels as these bytes. */
export const TINY_JPEG_B64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

/** The chat of the sheet: 8 messages, then the reported one. */
function sheetHistory(withPhoto = false): StoredMessage[] {
  const t0 = Date.UTC(2026, 9, 17, 18, 0, 0);
  const history: StoredMessage[] = [];
  for (let i = 1; i <= 8; i++) history.push(msg(`m${i}`, i % 2 ? 'them' : 'me', `Nachricht ${i}`, t0 + i * 60_000));
  if (withPhoto) {
    history[history.length - 1] = msg('m8', 'them', '', t0 + 8 * 60_000, { type: 'image', fileMime: 'image/jpeg', fileName: 'bild.jpg', fileData: `data:image/jpeg;base64,${TINY_JPEG_B64}` });
  }
  history.push(msg('bad', 'them', 'Du bist dumm', t0 + 9 * 60_000));
  return history;
}

/** 3384af — the sheet's chat kept on this device, as the chat with Jonas (so „Meldung ergänzen" can choose from it). */
export async function seedJonasChat(): Promise<void> {
  const { loadIdentity, createIdentity } = await import('@/app/auth/identity');
  const me = loadIdentity() ?? await createIdentity('Test');
  const { deriveRoomId } = await import('@/app/auth/share');
  const { saveHistory } = await import('@/app/lib/chats');
  saveHistory(deriveRoomId(me.deviceId, 'AC-1111-2222-3333-4444-5555-6666'), sheetHistory());
}

export async function mountSheet(opts: { canBlock: boolean; withPhoto?: boolean }): Promise<void> {
  await i18n.changeLanguage('de');
  setSessionToken('test-session-token');
  root?.unmount();
  const history = sheetHistory(opts.withPhoto);
  const reported = history[history.length - 1];
  (window as unknown as { __reportBlocked: number }).__reportBlocked = 0;
  root = createRoot(host());
  root.render(React.createElement(ReportSheet, {
    open: true,
    onClose: () => { (window as unknown as { __reportClosed: boolean }).__reportClosed = true; },
    target: { kind: 'message', name: 'Jonas Bauer', deviceId: 'AC-1111-2222-3333-4444-5555-6666' },
    firstName: 'Jonas',
    history,
    reported,
    senderOf: () => ({ name: 'Jonas Bauer', deviceId: 'AC-1111-2222-3333-4444-5555-6666' }),
    canBlock: opts.canBlock,
    onBlocked: () => { (window as unknown as { __reportBlocked: number }).__reportBlocked++; },
  }));
  await new Promise((r) => setTimeout(r, 300));
}

/** A 1:1 chat, to reach „Melden" through its ⋮ menu — with `withHistory` three messages kept in it first (3384 marking). */
export async function mountChat(withHistory = false): Promise<void> {
  await i18n.changeLanguage('de');
  root?.unmount();
  if (withHistory) {
    const { saveHistory } = await import('@/app/lib/chats');
    const t0 = Date.UTC(2026, 9, 17, 18, 0, 0);
    saveHistory('AC-TEST-1:AC-TEST-2', [msg('h1', 'them', 'Erste', t0), msg('h2', 'me', 'Zweite', t0 + 60_000), msg('h3', 'them', 'Dritte', t0 + 120_000)]);
  }
  const noop = () => {};
  const asyncNoop = async () => false as const;
  root = createRoot(host());
  root.render(React.createElement(ChatScreen as never, {
    chatId: 'AC-TEST-1', chatName: 'Testkontakt', chatAvatar: '', isGroup: false,
    roomId: 'AC-TEST-1:AC-TEST-2', onBack: noop,
    p2pStatus: 'connected', p2pError: null,
    sendP2PMessage: asyncNoop, sendP2PFile: asyncNoop, sendP2PEdit: asyncNoop,
    sendP2PDelete: asyncNoop, sendP2PChatClear: asyncNoop,
    registerMessageHandler: noop, unregisterMessageHandler: noop,
    registerStatusHandler: noop, unregisterStatusHandler: noop,
    registerEditHandler: noop, unregisterEditHandler: noop,
    registerDeleteHandler: noop, unregisterDeleteHandler: noop,
    registerClearHandler: noop, unregisterClearHandler: noop,
    sendCallSignal: asyncNoop, connectCallRoom: asyncNoop,
    registerCallSignalHandler: noop, unregisterCallSignalHandler: noop,
    setActiveCallRooms: noop, getCallChannelSecurity: () => null,
    showToast: noop,
  } as never));
  await new Promise((r) => setTimeout(r, 400));
}

/** „Weitere Anliegen": the gate, then the list (3375bj). */
export async function mountMore(): Promise<void> {
  await i18n.changeLanguage('de');
  setSessionToken('test-session-token');
  root?.unmount();
  const { default: ReportsGate } = await import('@/app/components/ReportsGate');
  const { default: SavedReportsTab } = await import('@/app/components/SavedReportsTab');
  const noop = () => {};
  const el = host();
  root = createRoot(el);
  const Shell = () => {
    const [open, setOpen] = React.useState(false);
    return open
      ? React.createElement(SavedReportsTab, { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop })
      : React.createElement(ReportsGate, { onOpen: () => setOpen(true), onCancel: noop });
  };
  root.render(React.createElement(Shell));
  await new Promise((r) => setTimeout(r, 300));
}

/** Empties the saved reports between tests. */
export async function clearSaved(): Promise<void> {
  const { listSavedReports, deleteSavedReport } = await import('@/app/lib/saved-reports');
  for (const r of await listSavedReports()) await deleteSavedReport(r.id);
}

/** Turns the app lock on with a PIN (test seam for the gate's app-lock way). */
export async function enableAppLock(pin: string): Promise<void> {
  const { enablePin } = await import('@/app/auth/app-lock');
  await enablePin(pin);
}

/** Hilfe, its menu — where „Meine Anliegen" carries the „Weitere Anliegen" row. */
export async function mountHelp(): Promise<void> {
  await i18n.changeLanguage('de');
  root?.unmount();
  const { default: HelpScreen } = await import('@/app/components/HelpScreen');
  const noop = () => {};
  root = createRoot(host());
  root.render(React.createElement(HelpScreen, { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop }));
  await new Promise((r) => setTimeout(r, 600));
}

/**
 * 3384f: a „sent" that lands while the proof's confirmation is still on its
 * way. Saves a report, starts the proof, holds its confirmation (a stand-in
 * for `/support/report-proof`), marks the report sent meanwhile, then lets the
 * confirmation through. Returns the kept report.
 */
export async function proofDuringSend(): Promise<{ sentAt: number | null; ticket: string | null; confirmedAt: number | null }> {
  setSessionToken('test-session-token');
  const { loadIdentity, createIdentity } = await import('@/app/auth/identity');
  if (!loadIdentity()) await createIdentity('Test');
  const { saveReport, ensureSavedReportProof, markSavedReportSent, getSavedReport } = await import('@/app/lib/saved-reports');
  let asked!: () => void;
  const wasAsked = new Promise<void>((r) => { asked = r; });
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  const realFetch = window.fetch;
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith('/support/report-proof')) return realFetch(input, init);
    asked();
    await held;
    return new Response(JSON.stringify({ ok: true, alId: 'AL-TEST-1', confirmedAt: Date.UTC(2026, 9, 17, 20, 0, 0) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const rep = await saveReport({
      target: { kind: 'message', name: 'Jonas Bauer', deviceId: 'AC-1111-2222-3333-4444-5555-6666' } as never,
      targetAlId: null, reasons: ['insult'] as never, note: '',
      items: [{ mine: false, name: 'Jonas Bauer', deviceId: 'AC-1111-2222-3333-4444-5555-6666', at: Date.UTC(2026, 9, 17, 18, 0, 0), kind: 'text', text: 'Du bist dumm', reported: true }] as never,
      alIdOf: () => null, reporter: { alId: null, deviceId: null }, device: 'test',
    });
    const proving = ensureSavedReportProof(rep);
    const first = await Promise.race([wasAsked.then(() => 'asked'), proving.then(() => 'done'), new Promise((r) => setTimeout(() => r('timeout'), 5000))]);
    if (first !== 'asked') throw new Error(`the confirmation was never asked (${first})`);
    await markSavedReportSent(rep.id, 'e'.repeat(32), Date.UTC(2026, 9, 17, 20, 5, 0));
    release();
    await proving;
    const kept = await getSavedReport(rep.id);
    return { sentAt: kept?.sentAt ?? null, ticket: kept?.ticket ?? null, confirmedAt: kept?.proof?.confirmedAt ?? null };
  } finally {
    window.fetch = realFetch;
  }
}
