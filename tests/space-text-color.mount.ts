/**
 * Faelle fuer `space-text-color.spec.ts` — die Schriftfarbe des Hauses auf der
 * ECHTEN Haus-Liste (0.1.42).
 *
 * Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` (Identitaet, Kontakte,
 * Haus „Familie Wilkat" mit Farbe blau); hier steht nur, was diesen Fall
 * ausmacht: was im Erscheinungsbild-Speicher des Hauses steht.
 */
import React from 'react';

import SpacesScreen from '@/app/components/SpacesScreen';

import { makeCaseApi, NAV, NOOP, SPACE, type AuditCase, type AuditCases } from './ui-standard-audit.base';

const APPEARANCE_KEY = 'aregoland_space_appearance';

function hausListe(textColor?: 'light' | 'dark'): AuditCase {
  return {
    deck: '988',
    seed: () =>
      localStorage.setItem(
        APPEARANCE_KEY,
        JSON.stringify(textColor ? { [SPACE.id]: { textColor } } : {}),
      ),
    render: () =>
      React.createElement(SpacesScreen, { ...NAV, deepLink: null, onShowToast: NOOP } as never),
  };
}

const CASES: AuditCases = {
  /** Nichts gewaehlt — muss aussehen wie vor dem Umbau. */
  'liste-ohne-wahl': hausListe(),
  'liste-hell': hausListe('light'),
  'liste-dunkel': hausListe('dark'),
  /** Ein erfundener Wert aus dem Sync darf nichts in die Oberflaeche tragen. */
  'liste-unsinn': {
    deck: '988',
    seed: () =>
      localStorage.setItem(
        APPEARANCE_KEY,
        JSON.stringify({ [SPACE.id]: { textColor: '__proto__' } }),
      ),
    render: () =>
      React.createElement(SpacesScreen, { ...NAV, deepLink: null, onShowToast: NOOP } as never),
  },
};

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
