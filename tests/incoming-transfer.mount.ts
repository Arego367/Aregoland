/**
 * Test helper for `incoming-transfer.spec.ts` (0 App Module.md 0.1.111) —
 * mounts the real bubbles of files on their way into a chat: a picture
 * running, a PDF running, and a picture stopped for 25 s. Lives under tests/:
 * the dev server serves it, the production build never sees it.
 * Model: `multi-tap-counter.mount.ts`.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import IncomingTransferBubbles from '@/app/components/IncomingTransferBubbles';
import { progressTransfer, resetTransfersForTest, startTransfer } from '@/app/lib/incoming-transfers';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'incoming-transfer-host';
const MB = 1024 * 1024;

export async function mountTransfers(isGroup: boolean, dark: boolean): Promise<void> {
  await i18n.changeLanguage('de');
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('light', !dark);
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  resetTransfersForTest();
  const now = Date.now();
  const base = { chatRoomId: 'room-1', senderName: 'Karin Wilkat', totalChunks: 100 };
  startTransfer({ ...base, msgId: 'm1', lineKey: 'l|m1', kind: 'image', fileName: 'IMG_1.jpg', size: 5.4 * MB }, now);
  progressTransfer('l|m1', 39, now);
  startTransfer({ ...base, msgId: 'm2', lineKey: 'l|m2', kind: 'file', fileName: 'Anmeldung-Sommerfest.pdf', size: 2.3 * MB }, now);
  progressTransfer('l|m2', 35, now);
  startTransfer({ ...base, msgId: 'm3', lineKey: 'l|m3', kind: 'image', fileName: 'IMG_2.jpg', size: 5.2 * MB }, now - 25_000);
  progressTransfer('l|m3', 8, now - 25_000);

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;overflow:auto;background:var(--background);';
  document.body.appendChild(host);
  const list = document.createElement('div');
  list.className = 'p-4 space-y-4';
  host.appendChild(list);
  createRoot(list).render(React.createElement(IncomingTransferBubbles, {
    roomId: 'room-1', isGroup, shownIds: new Set<string>(), onAppear: () => {},
  }));
  await new Promise((resolve) => setTimeout(resolve, 300));
}
