/**
 * Faelle fuer `space-look.spec.ts` — der Haus-Look auf dem ECHTEN Haus-Schirm
 * (0 App Module.md 0.1.54, 6 Spaces Module.md 6.86).
 *
 * Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` (Identitaet, Kontakte,
 * Haus „Familie Wilkat"); hier steht nur, was diesen Fall ausmacht: was im
 * Erscheinungsbild-Speicher des Hauses steht und ob das Mitglied den Look fuer
 * sich abgeschaltet hat.
 */
import React from 'react';

import SpacesScreen from '@/app/components/SpacesScreen';
import { SPACE_LOOK_OFF_KEY } from '@/app/lib/space-look';

import { makeCaseApi, NAV, NOOP, SPACE, type AuditCase, type AuditCases } from './ui-standard-audit.base';

const APPEARANCE_KEY = 'aregoland_space_appearance';

/** Der Look, den das Testhaus mitbringt: Akzent pink, Hintergrund warm. */
export const LOOK = { accent: 'pink', background: 'warm' } as const;

function hausListe(opts: { look?: unknown; abgeschaltet?: boolean } = {}): AuditCase {
  return {
    deck: '996',
    seed: () => {
      localStorage.setItem(
        APPEARANCE_KEY,
        JSON.stringify(opts.look ? { [SPACE.id]: { look: opts.look } } : {}),
      );
      localStorage.setItem(
        SPACE_LOOK_OFF_KEY,
        JSON.stringify(opts.abgeschaltet ? { [SPACE.id]: true } : {}),
      );
    },
    render: () =>
      React.createElement(SpacesScreen, { ...NAV, deepLink: null, onShowToast: NOOP } as never),
  };
}

const CASES: AuditCases = {
  /** Haus mit Look — er muss im Haus greifen und beim Verlassen zurueckfallen. */
  'mit-look': hausListe({ look: LOOK }),
  /** Haus ohne Look — Bestand, es darf sich nichts aendern. */
  'ohne-look': hausListe(),
  /** Ebene 3: das Mitglied will sein eigenes Aussehen behalten. */
  'abgeschaltet': hausListe({ look: LOOK, abgeschaltet: true }),
  /** Ein erfundener Wert aus dem Sync darf nichts in die Oberflaeche tragen. */
  'unsinn': hausListe({ look: { accent: '__proto__', background: 'constructor' } }),
};

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
