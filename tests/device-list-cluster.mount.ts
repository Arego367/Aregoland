/**
 * Test-Helfer zu `device-list-cluster.spec.ts` (Aufgabe 1131l). Liegt wie die
 * anderen `*.mount.ts` unter tests/, wird vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Nur der Dev-Server lädt das; in den Produktions-Build
 * geht es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import CloudDeviceBackupTab from '@/app/components/settings/CloudDeviceBackupTab';

/**
 * Rendert die Geräte-Liste („Geräte & Sicherung") in einen eigenen Wirt.
 *
 * Identität, EUDI-Hash und der lokale Konto-Geräte-Roster werden NICHT hier
 * gesetzt, sondern vom Test per `addInitScript` VOR dem App-Start: die App ruft
 * beim Booten `initAccountDevices()` → `refreshOwnDeviceProfile()` und schreibt
 * dabei den selbst erkannten Namen des eigenen Geräts in den Roster. Wer danach
 * seedet, verliert gegen den echten Start.
 *
 * Die Registry-Antwort stubbt der Test per `page.route` auf `/identity/list` —
 * so entscheidet er, ob das eigene Gerät darin steht und ob es abgespalten ist.
 */
export async function mountDeviceList(): Promise<void> {
  // 3359 (identity.ts fetchOwnCluster): without a session token the list asks
  // nothing and stays empty — the token is memory-only, so it is set here.
  // Before this line both name checks of the cluster spec were red on main.
  const { setSessionToken } = await import('@/app/auth/session-token');
  setSessionToken('session-device-list-mount');
  const host = document.createElement('div');
  host.id = 'device-list-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  document.body.appendChild(host);

  const noop = () => {};
  createRoot(host).render(
    React.createElement(CloudDeviceBackupTab, {
      onBack: noop,
      onOpenProfile: noop,
      onOpenQRCode: noop,
      onOpenSettings: noop,
    }),
  );
  await new Promise((r) => setTimeout(r, 400));
}
