/**
 * Prüffall zur Android-Zurück-Taste (3529, `src/app/lib/device-back.ts`).
 *
 * Gebaut wird eine kleine Seite aus den echten Bausteinen, auf die der Router
 * schaut: ein Kopf-Pfeil, ein Unteransichts-Pfeil darunter, ein echter Dialog
 * (`CenteredDialog`, Ebene mit Esc-Ausgang) und eine Vollbild-Fläche
 * (`inset-visible`). Jeder Schritt sagt, was der Router getan hat.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { CenteredDialog } from '@/app/components/ui/AppDialog';
import { handleDeviceBack, installDeviceBack, setDeviceBackFallback } from '@/app/lib/device-back';

export const HOST_ID = 'device-back-host';

export interface Lage {
  subView: boolean;
  dialog: { open: boolean; dismissable: boolean; withArrow: boolean };
  surface: 'none' | 'withArrow' | 'bare' | 'backdrop';
  screen: 'dashboard' | 'other';
}

export interface Befund {
  answer: boolean;
  /** Was gedrückt oder ausgelöst wurde, in Reihenfolge. */
  log: string[];
  /** Antwort über den globalen Namen, den die Shell ruft. */
  globalInstalled: boolean;
}

let root: Root | null = null;

function host(): HTMLElement {
  let el = document.getElementById(HOST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = HOST_ID;
    document.body.appendChild(el);
  }
  return el;
}

export async function abraeumen(): Promise<void> {
  root?.unmount();
  root = null;
  await new Promise((r) => setTimeout(r, 30));
}

export async function druecken(lage: Lage): Promise<Befund> {
  // Die App selbst (Willkommen-Weg, Sperren) liegt aus dem Weg.
  const app = document.getElementById('root');
  if (app) app.style.display = 'none';
  await abraeumen();
  const log: string[] = [];
  const h = React.createElement;
  root = createRoot(host());
  root.render(
    h('div', null,
      h('header', null, h('button', { 'data-device-back': '', onClick: () => log.push('head') }, '←')),
      lage.subView ? h('button', { 'data-device-back': '', onClick: () => log.push('sub') }, '← Liste') : null,
      h('button', { 'data-device-back': '', disabled: true, onClick: () => log.push('disabled') }, '←'),
      h('button', { 'data-device-back': '', style: { display: 'none' }, onClick: () => log.push('hidden') }, '←'),
      lage.surface === 'none' ? null : h('div', {
        className: 'inset-visible z-50 bg-background',
        ...(lage.surface === 'backdrop' ? { 'data-device-back': '', onClick: () => log.push('backdrop') } : {}),
      }, lage.surface === 'withArrow'
        ? h('button', { 'data-device-back': '', onClick: () => log.push('surface') }, '×')
        : h('p', null, 'Fläche')),
      h(CenteredDialog, {
        open: lage.dialog.open,
        dismissable: lage.dialog.dismissable,
        onClose: () => log.push('dialog-esc'),
        ariaLabel: 'Dialog',
        children: lage.dialog.withArrow
          ? h('button', { 'data-device-back': '', onClick: () => log.push('dialog-arrow') }, '←')
          : h('p', null, 'Inhalt'),
      }),
    ),
  );
  await new Promise((r) => setTimeout(r, 120));
  setDeviceBackFallback(() => {
    if (lage.screen === 'dashboard') return false;
    log.push('fallback');
    return true;
  });
  installDeviceBack();
  const answer = handleDeviceBack();
  const globalInstalled = window.__aregolandDeviceBack === handleDeviceBack;
  return { answer, log, globalInstalled };
}
