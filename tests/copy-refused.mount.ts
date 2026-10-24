/**
 * Test-Helfer zu `copy-refused.spec.ts`. Liegt unter tests/, wird vom
 * Vite-Dev-Server ausgeliefert und transformiert; in den Produktions-Build geht
 * es nicht ein.
 *
 * Mountet die zwei Stellen, an denen 2948b/2948f das falsche „Kopiert" beseitigt
 * haben: den Geld-Bereich (Card 9.4) und die Scan-Karte im QR-Schirm. Die
 * Zwischenablage stellt der Test: fehlt ganz (unsicherer Kontext), lehnt ab
 * (Berechtigung verweigert) oder nimmt an und schreibt mit.
 *
 * Die Scan-Karte entsteht über den ECHTEN Scanner: die Kamera ist ein Canvas,
 * auf dem der Code mit dem App-eigenen Generator gezeichnet steht. So läuft der
 * Weg Kamera → Erkennung → Karte → Kopieren ohne Abkürzung.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import MoneyScreen from '@/app/components/MoneyScreen';
import QRCodeScreen from '@/app/components/QRCodeScreen';
import { encodeQr } from '@/app/lib/qr-encode';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3642v: card 9 lives in the core's cards module (card 0.134.5); the app
// opens Geld only once it stands — these mounts wait for it the same way.
await whenCards();

export type ClipboardMode = 'missing' | 'reject' | 'ok';

declare global {
  interface Window { __copied: string[] }
}

function stageClipboard(mode: ClipboardMode): void {
  window.__copied = [];
  const value = mode === 'missing'
    ? undefined
    : {
        writeText: (text: string) => {
          if (mode === 'reject') return Promise.reject(new DOMException('denied', 'NotAllowedError'));
          window.__copied.push(text);
          return Promise.resolve();
        },
      };
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

/** Die Kamera zeigt `text` als QR-Code, schwarz auf weiß mit Ruhezone. */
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
  // Ein Canvas-Strom liefert nur bei neuem Zeichnen neue Bilder.
  setInterval(draw, 100);
  const md = navigator.mediaDevices;
  md.getUserMedia = async () => canvas.captureStream(10);
  md.enumerateDevices = async () => [
    { kind: 'videoinput', deviceId: 'canvas', label: 'Canvas', groupId: 'c', toJSON() { return this; } } as MediaDeviceInfo,
  ];
}

function host(): HTMLElement {
  const el = document.createElement('div');
  el.id = 'copy-refused-host';
  // Über der App, die page.goto('/') mitbringt — sonst liegt der Host unter
  // ihr, außerhalb des Bildschirms.
  el.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow:auto';
  el.className = 'bg-background';
  document.body.appendChild(el);
  return el;
}

const noop = () => {};

export async function mountMoney(mode: ClipboardMode): Promise<void> {
  await i18n.changeLanguage('de');
  stageClipboard(mode);
  createRoot(host()).render(React.createElement(MoneyScreen, {
    onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
  }));
  await new Promise((r) => setTimeout(r, 150));
}

export async function mountScan(mode: ClipboardMode, scanned: string): Promise<void> {
  await i18n.changeLanguage('de');
  stageClipboard(mode);
  stageCamera(scanned);
  createRoot(host()).render(React.createElement(QRCodeScreen, {
    onBack: noop, onOpenProfile: noop, onOpenSettings: noop, initialMode: 'scan',
  }));
  await new Promise((r) => setTimeout(r, 150));
}
