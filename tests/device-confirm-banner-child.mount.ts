/**
 * Test-Helfer zu `device-confirm-banner-child.spec.ts` (1951a). Wird vom
 * Vite-Dev-Server ausgeliefert und transformiert, geht nie in den Build.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import DeviceConfirmBanner from '@/app/components/settings/DeviceConfirmBanner';
import { deviceLockedHint } from '@/app/auth/device-trust';
import i18n from '@/i18n/i18n';

export interface BannerSetup {
  isChild: boolean;
  fsk: number;
  guardians: string[];
  /** Kontakt-Namen je Verwalter-Kennung; fehlt einer, kennt das Gerät ihn nicht. */
  names: Record<string, string>;
}

let root: Root | null = null;

/** Legt den Konto-Zustand eines UNBESTÄTIGTEN Geräts ab und mountet das Banner. */
export async function mountBanner(setup: BannerSetup): Promise<string> {
  await i18n.changeLanguage('de');
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && !(document.getElementById('root')?.childElementCount)) {
    await new Promise((r) => setTimeout(r, 50));
  }
  await new Promise((r) => setTimeout(r, 100));
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';

  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: 'AC-9999-0000-1111-2222-3333-4444',
    is_child: setup.isChild,
    guardians: setup.guardians,
  }));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: setup.fsk }));
  localStorage.setItem('aregoland_eudi_hash', 'mock-anchor-1951a');
  localStorage.setItem('aregoland_contacts', JSON.stringify(
    Object.entries(setup.names).map(([deviceId, displayName]) => ({ deviceId, displayName })),
  ));
  localStorage.setItem('aregoland_device_trusted', 'false');

  root?.unmount();
  document.getElementById('banner-host')?.remove();
  const host = document.createElement('div');
  host.id = 'banner-host';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(DeviceConfirmBanner));
  await new Promise((r) => setTimeout(r, 250));
  return deviceLockedHint(i18n.t.bind(i18n) as never);
}
