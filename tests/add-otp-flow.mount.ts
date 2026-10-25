/**
 * Test helper for `add-otp-flow.spec.ts` (3372b). Lives under tests/, served
 * and transformed by the Vite dev server; not in the build.
 *
 * Mounts the REAL „2FA-Code hinzufügen" flow (AddOtpFlow.tsx) in the list
 * context. The camera is a canvas stream showing one QR code — the same stage
 * as copy-refused.mount.ts — so the real scanner reads it.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import AddOtpFlow from '@/app/components/passwords/AddOtpFlow';
import { encodeQr } from '@/app/lib/qr-encode';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

export const HOST_ID = 'add-otp-host';

declare global {
  interface Window {
    __accounts: Array<{ name: string; secret: string; account: string }>;
    __imported: Array<Array<{ secret: string; issuer: string }>>;
    __closed: number;
  }
}

function stageCamera(text: string): void {
  const modules = encodeQr(text);
  const scale = 8;
  const quiet = 4;
  const side = (modules.length + quiet * 2) * scale;
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext('2d')!;
  const draw = () => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, side, side);
    ctx.fillStyle = '#000';
    modules.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    }));
  };
  draw();
  setInterval(draw, 100);
  const md = navigator.mediaDevices;
  md.getUserMedia = async () => canvas.captureStream(10);
  md.enumerateDevices = async () => [
    { kind: 'videoinput', deviceId: 'canvas', label: 'Canvas', groupId: 'c', toJSON() { return this; } } as MediaDeviceInfo,
  ];
}

/** `existingSecret`: a code already in the vault (base32). `importResult`: what onImport answers. */
export async function mountAddOtp(qr: string, existingSecret: string | null, importResult = -1): Promise<void> {
  // 3642z: names, „schon im Tresor" and the running code come from the core's
  // cards module (card 0.134.5).
  await whenCards();
  await i18n.changeLanguage('de');
  stageCamera(qr);
  window.__accounts = [];
  window.__imported = [];
  window.__closed = 0;
  document.getElementById(HOST_ID)?.remove();
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  const now = new Date().toISOString();
  const entries = existingSecret
    ? [{ id: 'e1', name: 'GitHub', tone: 'violet', createdAt: now, updatedAt: now,
        otp: { secret: existingSecret, issuer: 'GitHub', account: 'old', algorithm: 'SHA1', digits: 6, period: 30 } }]
    : [];
  createRoot(host).render(React.createElement(AddOtpFlow, {
    context: 'list',
    entries: entries as never,
    onClose: () => { window.__closed++; },
    onNewPassword: () => {},
    onAccount: (account, name) => { window.__accounts.push({ name, secret: account.secret, account: account.account }); return true; },
    onImport: (accounts) => {
      window.__imported.push(accounts.map((a) => ({ secret: a.secret, issuer: a.issuer })));
      return importResult >= 0 ? importResult : accounts.length;
    },
  }));
  await new Promise((r) => setTimeout(r, 200));
}
