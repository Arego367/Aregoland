/**
 * Test-Helfer zu `desktop-background.spec.ts` — rendert die Karte „Im
 * Hintergrund laufen" (Aufgabe 907f) mit einer nachgemachten PC-Hülle.
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Vorbild: `app-lock-settings.mount.ts`.
 *
 * Die Hülle wird über `window.__TAURI_INTERNALS__` nachgemacht: Genau daran
 * erkennt die App, dass sie in Tauri läuft, und genau dorthin schickt
 * `@tauri-apps/api/core` seine Aufrufe. So läuft der ECHTE Weg durch —
 * Brücke, Befehlsnamen, Argument-Namen — nur die Hülle ist gestellt.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DesktopBackgroundSection } from '@/app/components/settings/AppSettingsTab';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'desktop-background-host';

export interface MountOptions {
  language: string;
  /** Was die nachgemachte Hülle gespeichert hat. */
  startWithSystem: boolean;
  closeToTray: boolean;
  /** Nimmt die Hülle ein Setzen an — oder scheitert es (z.B. Registrierung gesperrt)? */
  setzenGehtSchief?: boolean;
}

/** Aufrufe an die Hülle, damit der Test prüfen kann, WAS ankam. */
export interface RecordedCall {
  cmd: string;
  args: Record<string, unknown>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: Record<string, unknown>;
    __aregoCalls?: RecordedCall[];
  }
}

function installFakeShell(opts: MountOptions) {
  const calls: RecordedCall[] = [];
  window.__aregoCalls = calls;
  let stand = { startWithSystem: opts.startWithSystem, closeToTray: opts.closeToTray };
  window.__TAURI_INTERNALS__ = {
    // `@tauri-apps/api/core` ruft genau diese Funktion auf.
    invoke: (cmd: string, args: Record<string, unknown>) => {
      calls.push({ cmd, args: args ?? {} });
      if (cmd === 'desktop_get_behavior') return Promise.resolve(stand);
      if (cmd === 'desktop_set_behavior') {
        if (opts.setzenGehtSchief) return Promise.reject(new Error('autostart_failed'));
        stand = {
          startWithSystem: Boolean(args.startWithSystem),
          closeToTray: Boolean(args.closeToTray),
        };
        return Promise.resolve(null);
      }
      if (cmd === 'desktop_present_window') return Promise.resolve(false);
      return Promise.reject(new Error(`unbekannter Befehl ${cmd}`));
    },
    transformCallback: (cb: unknown) => cb,
  };
}

function Harness() {
  const [open, setOpen] = useState(true);
  return React.createElement(DesktopBackgroundSection, {
    isOpen: open,
    onToggle: () => setOpen(v => !v),
  });
}

export function mountDesktopBackground(opts: MountOptions): void {
  installFakeShell(opts);
  void i18n.changeLanguage(opts.language);

  // Die echte App aus dem Weg räumen: sonst hängt die Karte unter ihr und liegt
  // außerhalb des sichtbaren Bereichs — dann lässt sich nichts anklicken.
  // Ausblenden statt entfernen, damit die laufende App nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(Harness));
}
