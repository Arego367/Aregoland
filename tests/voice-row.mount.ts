/**
 * Test helper for `voice-row.spec.ts` (4134). Served and transformed by the
 * Vite dev server like app code; never part of the production build.
 *
 * Records a real voice message with the browser's own `MediaRecorder` (WebM
 * without a duration header, as Chrome sends it) and renders the real
 * `AudioMessage` with it — once as a chat bubble (clock time + sending sign),
 * once as in the media list (no clock time).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AudioMessage } from '@/app/components/ChatScreen';
import i18n from '@/i18n/i18n';

const HOST_ID = 'voice-row-host';

async function recordWebm(seconds: number): Promise<string> {
  const ctx = new AudioContext();
  const osc = ctx.createOscillator();
  const dest = ctx.createMediaStreamDestination();
  osc.connect(dest);
  osc.start();
  const rec = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus' });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.start(100); // the timeslice the chat recorder uses
  await new Promise((r) => setTimeout(r, seconds * 1000));
  const stopped = new Promise((r) => { rec.onstop = r; });
  rec.stop();
  await stopped;
  osc.stop();
  void ctx.close();
  const blob = new Blob(chunks, { type: 'audio/webm' });
  return await new Promise<string>((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.readAsDataURL(blob);
  });
}

export async function mountVoiceRows(seconds: number): Promise<void> {
  await i18n.changeLanguage('de');
  await import('@/styles/index.css');
  await document.fonts.ready;
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;padding:16px;background:#111;color:#eee;';
  document.body.appendChild(host);

  const fileData = await recordWebm(seconds);
  const msg = (id: string) => ({
    id, text: '', sender: 'me', timestamp: '2026-10-30T16:50:00Z', type: 'file',
    fileName: 'sprachnachricht.webm', fileMime: 'audio/webm', fileData,
  });
  createRoot(host).render(
    React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px', width: '300px' } },
      // the chat bubble's padding, as in ChatScreen's own bubble
      React.createElement('div', { 'data-row': 'bubble', className: 'rounded-2xl px-4 py-2 bg-accent text-accent-fg' },
        React.createElement(AudioMessage as never, { msg: msg('v1'), timestamp: '16:50', sendingState: 'delivered' } as never)),
      React.createElement('div', { 'data-row': 'list' },
        React.createElement(AudioMessage as never, { msg: msg('v2') } as never)),
    ),
  );
}
