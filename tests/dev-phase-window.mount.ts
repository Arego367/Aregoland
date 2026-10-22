/**
 * Test-Helfer zu `dev-phase-window.spec.ts`. Liegt unter tests/, wird vom
 * Vite-Dev-Server ausgeliefert und transformiert; in den Produktions-Build geht
 * es nicht ein. (2948b: beim Schnitt 2869bj fiel nur dieser Helfer weg, die
 * Prüfung blieb — darum zurückgeholt.)
 *
 * Mountet das Entwicklungs-Fenster (Card 9.7) offen auf einer wählbaren
 * FSK-Stufe und schreibt mit, was es auslöst: „Weiter", Schließen und den
 * Sprung in den Geld-Bereich. Mit `inMoney` steht das Fenster so, wie der
 * „Kaufen"-Knopf der Preise es öffnet (3527): der Verweis öffnet dort die
 * Spenden-Karte, statt noch einmal in den Geld-Bereich zu springen.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import DevPhaseWindow from '@/app/components/DevPhaseWindow';
import i18n from '@/i18n/i18n';

const FSK_KEY = 'aregoland_fsk';

declare global {
  interface Window { __devWindow: { continued: number; closed: number; openMoney: number; openSupport: number } }
}

export async function mountDevPhaseWindow(fskLevel: number, inMoney = false): Promise<void> {
  await i18n.changeLanguage('de');
  localStorage.setItem(FSK_KEY, JSON.stringify({
    level: fskLevel,
    verified: fskLevel > 0,
    verifiedAt: new Date().toISOString(),
    method: 'self',
  }));

  window.__devWindow = { continued: 0, closed: 0, openMoney: 0, openSupport: 0 };
  window.addEventListener('aregoland-open-money', () => { window.__devWindow.openMoney++; });

  const host = document.createElement('div');
  host.id = 'dev-window-host';
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(DevPhaseWindow, {
    open: true,
    onContinue: () => { window.__devWindow.continued++; },
    onClose: () => { window.__devWindow.closed++; },
    onOpenSupport: inMoney ? () => { window.__devWindow.openSupport++; } : undefined,
  }));
  await new Promise((r) => setTimeout(r, 150));
}
