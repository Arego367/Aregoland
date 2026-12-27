/**
 * 6785 — the founder's website settings in Greek (scenario
 * `house.website-words`, card 6.107): the section in each of its states, the
 * question before a block goes public, and the edit sheet of every block with
 * its refusals. Made-up node and blocks; nothing is stored or sent.
 */

import { createElement, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { drawnInGreek, noFixedWord } from '@/app/lib/testmode/greek-words';
import type { SiteBlockId, SiteBlockPayload } from '@/app/lib/space-site-publish';

type SectionProps = ComponentProps<typeof import('@/app/components/spaces/WebsiteSection').default>;

const SPACE = 'testlauf-website-words';
const NODE = 'Δοκιμή';
const HOST = 'site.example.org';

/**
 * What stays as it is in every language: the law; addresses and the example of a number.
 */
const FIXED = [
  /§ 5 DDG/, /https:\/\/(?:app\.aregoland\.eu\/\?invite=)?/, /\bapp\.aregoland\.eu\b/, /\bpost@example\.org\b/, /\bsite\.example\.org\b/, /^DE\d+$/, /\bAregoland\b/,
];

const TEXT: SiteBlockPayload = { heading: 'Άλφα', text: 'Βήτα' };
const ITEMS: SiteBlockPayload = { heading: 'Άλφα', items: [{ title: 'Άλφα', text: 'Βήτα', url: 'https://', date: '2026-01-02' }] };

/** Every block switched on and filled, so each state line and each toggle stands. */
const BLOCKS: SectionProps['bausteine'] = {
  impressum: { enabled: true, payload: { name: 'Άλφα', address: 'Βήτα', contact: 'Γάμα' } },
  app: { enabled: true, payload: {} },
  willkommen: { enabled: true, payload: TEXT },
  links: { enabled: true, payload: ITEMS },
  angebot: { enabled: true, payload: { ...ITEMS, open: true } },
  news: { enabled: false, payload: ITEMS },
  kontakt: { enabled: false, payload: { address: 'Βήτα' } },
};

const nothing = () => {};

async function section(over: Partial<SectionProps>) {
  const { default: WebsiteSection } = await import('@/app/components/spaces/WebsiteSection');
  return createElement(WebsiteSection, { spaceId: SPACE, bausteine: BLOCKS, onGeaendert: nothing, onZuKnoten: nothing, key: JSON.stringify(over), ...over });
}

const page = (online: boolean): SectionProps['knotenStand'] => ({ kind: 'domain', name: NODE, url: `https://${HOST}`, online });

/** The section without a node, with a node without a domain, and with the page on its node. */
export function checkSectionWords(signal: AbortSignal): Promise<void> {
  return drawnInGreek(signal, async ({ draw }) => {
    noFixedWord('ohne Knoten', draw(await section({ knotenStand: { kind: 'none' } })), FIXED);
    noFixedWord('Knoten ohne Adresse', draw(await section({ knotenStand: { kind: 'no-domain', name: NODE } })), FIXED);
    noFixedWord('Knoten online', draw(await section({ knotenStand: page(true) })), FIXED);
    // 7027c: without a complete Impressum nothing is public — the box leads to the form.
    for (const online of [true, false]) {
      const state = `Impressum unvollständig, Knoten ${online ? 'online' : 'offline'}`;
      const half = { ...BLOCKS, impressum: { enabled: true, payload: { name: 'Άλφα', address: 'Βήτα' } } };
      const drawn = draw(await section({ knotenStand: page(online), bausteine: half }));
      noFixedWord(state, drawn, FIXED);
      for (const untrue of ['spaces.siteNodeOnline', 'spaces.siteNodeOfflineText']) {
        if (drawn.textContent?.includes(i18n.t(untrue))) throw new Error(`${state}: der Bereich nennt die Seite erreichbar`);
      }
      const fill = [...drawn.querySelectorAll('button')].find((b) => b.textContent?.trim() === i18n.t('spaces.siteImprintFill'));
      if (!fill) throw new Error(`${state}: der Knopf zum Impressum fehlt`);
      flushSync(() => fill.click());
      dialog(state);
    }
    noFixedWord('Knoten offline, nichts an', draw(await section({ knotenStand: page(false), bausteine: {} })), FIXED);
  });
}

/** The open dialog of this check; it stands outside the drawn host. */
function dialog(state: string): Element {
  const all = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
  if (!all.length) throw new Error(`${state}: das Fenster ging nicht auf`);
  return all[all.length - 1];
}

/** The question before each block goes public, and the one before it is hidden. */
export function checkAskWords(signal: AbortSignal): Promise<void> {
  return drawnInGreek(signal, async ({ draw }) => {
    const filled = Object.fromEntries(['willkommen', 'links', 'angebot', 'kontakt', 'news', 'beitreten', 'recht:datenschutz', 'recht:agb', 'recht:widerruf']
      .map((id) => [id, { enabled: false, payload: { ...ITEMS, ...TEXT, address: 'Βήτα', invite: 'https://app.aregoland.eu/?invite=' } }]));
    for (const on of [false, true]) {
      const blocks = Object.fromEntries([...Object.keys(filled), 'app', 'termine', 'dateien', 'kopf'].map((id) => [id, { enabled: on, payload: filled[id]?.payload ?? {} }]));
      const count = draw(await section({ knotenStand: page(true), bausteine: blocks })).querySelectorAll('[role="switch"]').length;
      if (count !== Object.keys(blocks).length) throw new Error(`${count} statt ${Object.keys(blocks).length} Schalter in der Liste`);
      for (let i = 0; i < count; i++) {
        // Drawn anew each time: the question before is gone then.
        const toggle = draw(await section({ knotenStand: page(true), bausteine: blocks, impressumSchnappschuss: { name: String(i) } })).querySelectorAll<HTMLElement>('[role="switch"]')[i];
        const name = toggle.getAttribute('aria-label') ?? '';
        flushSync(() => toggle.click());
        noFixedWord(`Frage zu „${name}“`, dialog(name), FIXED);
        draw(null);
      }
    }
  });
}

/** The edit sheet of every block that has fields, public and not, with an entry in each list. */
export function checkSheetWords(signal: AbortSignal): Promise<void> {
  return drawnInGreek(signal, async ({ draw }) => {
    const { default: Sheet, BAUSTEIN_FORMULARE } = await import('@/app/components/spaces/WebsiteBlockSheet');
    const ids = Object.keys(BAUSTEIN_FORMULARE) as SiteBlockId[];
    for (const id of ids) {
      for (const enabled of [true, false]) {
        const formular = BAUSTEIN_FORMULARE[id]!;
        const state = `Blatt ${id}${enabled ? ', öffentlich' : ''}`;
        // Empty and switched on from the toggle: saving is refused before anything is sent.
        const payload: SiteBlockPayload = !formular.liste || !enabled ? {} : { items: [{ text: 'Βήτα', url: 'http' }] };
        draw(createElement(Sheet, { key: state, spaceId: SPACE, blockId: id, name: NODE, formular, payload, enabled, wollteEinschalten: !enabled, onClose: nothing, onGespeichert: nothing }));
        noFixedWord(state, dialog(state), FIXED);
        if (enabled && id !== 'links') { draw(null); continue; }
        const save = [...dialog(state).querySelectorAll('button')].find((b) => b.textContent?.trim() === i18n.t('common.save'));
        if (!save) throw new Error(`${state}: kein Knopf „${i18n.t('common.save')}“`);
        flushSync(() => save.click());
        noFixedWord(`${state}, Absage`, dialog(state), FIXED);
        if (![...dialog(state).querySelectorAll('[role="alert"]')].some((a) => a.textContent?.trim())) throw new Error(`${state}: Speichern wurde nicht abgelehnt`);
        draw(null);
      }
    }
  });
}
