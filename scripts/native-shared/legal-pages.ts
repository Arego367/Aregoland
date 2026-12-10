/**
 * The two legal pages as the native apps draw them (cover 4476ao; designer
 * order 4476aa: the first run shows the privacy statement and the terms
 * readable full screen, the web's words and order): privacy statement
 * (`PrivacyPolicy.tsx`) and terms of use (`TermsOfService.tsx`) →
 * `native/shared/generated/content/legal-pages.json` (part `content`).
 *
 * The terms' structure is the web's own list (`terms-of-service.ts`, which the
 * public page reads too). The privacy statement has no such list: its React
 * component writes the sections out. Its structure stands here, and the
 * check below reads `PrivacyPolicy.tsx` and holds the two together — every
 * `officialPrivacy*` key in the same order, every section glyph and tone in the
 * same order. A paragraph added on the web without a line here (or the other
 * way round) fails `pnpm build`; the same holds for the terms' glyphs, which
 * only the component names.
 *
 * Only locale keys: the texts stay in the 27 locale files and reach the
 * natives through the string part (`strings.ts`). Marks in the texts are the
 * web's: `<b>…</b>` bold, `{{email}}` the contact address.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  TERMS_DATE_KEY,
  TERMS_EMAIL_KEY,
  TERMS_NOTICE_LABEL_KEY,
  TERMS_NOTICE_TEXT_KEY,
  TERMS_SECTIONS,
  type TermsBlock,
} from '../../src/app/lib/terms-of-service';

export const LEGAL_OUT = 'content/legal-pages.json';
export const PRIVACY_COMPONENT = 'src/app/components/PrivacyPolicy.tsx';
export const TERMS_COMPONENT = 'src/app/components/TermsOfService.tsx';

/**
 * One block of a section. The terms' kinds (`p`, `address`, `contact`, `sub`,
 * `ul`) plus what only the privacy statement has: `pair` (two texts in one
 * paragraph, a space between — S1P3 „… erreichst du unter" + the address,
 * plain) and `link` (text, a link that shows its own address, text — S9).
 */
export type LegalBlock =
  | TermsBlock
  | { kind: 'pair'; keys: [string, string] }
  | { kind: 'link'; preKey: string; href: string; postKey: string };

export interface LegalSection {
  id: string;
  /** Lucide name as the component imports it (`ScrollText`); the glyph is `ic_scroll_text`. */
  icon: string;
  /** The glyph's colour role or palette tone, as the component's class `text-<tone>`. */
  tone: string;
  titleKey: string;
  blocks: LegalBlock[];
}

export interface LegalPage {
  noticeLabelKey: string;
  noticeTextKey: string;
  dateKey: string;
  /** The key whose text `{{email}}` and a `contact` block show. */
  emailKey: string;
  sections: LegalSection[];
}

const s = (k: string) => `spaces.${k}`;
const ps = (...keys: string[]): LegalBlock[] => keys.map((k) => ({ kind: 'p', key: s(k) }));

/** `PrivacyPolicy.tsx`, section by section. */
export const PRIVACY_PAGE: LegalPage = {
  noticeLabelKey: s('officialPrivacyNoticeLabel'),
  noticeTextKey: s('officialPrivacyNoticeText'),
  dateKey: s('officialPrivacyDate'),
  emailKey: s('officialPrivacyS1P3Contact'),
  sections: [
    {
      id: 's1', icon: 'Shield', tone: 'accent', titleKey: s('officialPrivacyS1Title'),
      blocks: [
        ...ps('officialPrivacyS1P1'),
        { kind: 'address', key: s('officialPrivacyS1P2') },
        { kind: 'pair', keys: [s('officialPrivacyS1P3Pre'), s('officialPrivacyS1P3Contact')] },
      ],
    },
    { id: 's2', icon: 'Server', tone: 'accent', titleKey: s('officialPrivacyS2Title'), blocks: ps('officialPrivacyS2P1Eu', 'officialPrivacyS2P2', 'officialPrivacyS2P2Relay', 'officialPrivacyS2P3') },
    { id: 's3', icon: 'Lock', tone: 'accent', titleKey: s('officialPrivacyS3Title'), blocks: ps('officialPrivacyS3P1', 'officialPrivacyS3P2') },
    {
      id: 's4', icon: 'Smartphone', tone: 'icon-violet', titleKey: s('officialPrivacyS4Title'),
      blocks: ps(
        'officialPrivacyS4P1', 'officialPrivacyS4P1b', 'officialPrivacyS4P1c', 'officialPrivacyS4P1d', 'officialPrivacyS4P1e',
        'officialPrivacyS4P1f', 'officialPrivacyS4P2', 'officialPrivacyS4P3', 'officialPrivacyS4P4', 'officialPrivacyS4P4b', 'officialPrivacyS4P5', 'officialPrivacyS4P6',
      ),
    },
    { id: 's5', icon: 'Bell', tone: 'warning', titleKey: s('officialPrivacyS5Title'), blocks: ps('officialPrivacyS5P1', 'officialPrivacyS5P2', 'officialPrivacyS5P3') },
    {
      id: 's6', icon: 'Cookie', tone: 'warning', titleKey: s('officialPrivacyS6Title'),
      blocks: [
        ...ps('officialPrivacyS6P1', 'officialPrivacyS6P2', 'officialPrivacyS6P2b', 'officialPrivacyS6P3'),
        { kind: 'sub', key: s('officialPrivacyS6ExtTitle') },
        ...ps('officialPrivacyS6ExtP1', 'officialPrivacyS6ExtP2', 'officialPrivacyS6ExtP3'),
      ],
    },
    {
      id: 's7', icon: 'Ban', tone: 'danger', titleKey: s('officialPrivacyS7Title'),
      blocks: [
        ...ps('officialPrivacyS7P1', 'officialPrivacyS7P2'),
        { kind: 'ul', keys: ['Li1', 'Li3', 'Li4', 'Li5', 'Li6', 'Li7', 'Li8'].map((l) => s(`officialPrivacyS7${l}`)) },
        ...ps('officialPrivacyS7P3'),
      ],
    },
    {
      id: 's8', icon: 'ScrollText', tone: 'icon-cyan', titleKey: s('officialPrivacyS8Title'),
      blocks: [
        ...ps('officialPrivacyS8P1'),
        { kind: 'ul', keys: [1, 2, 3, 4, 5, 6, 7].map((n) => s(`officialPrivacyS8Li${n}`)) },
        ...ps('officialPrivacyS8P2'),
      ],
    },
    {
      id: 's9', icon: 'RefreshCw', tone: 'icon-indigo', titleKey: s('officialPrivacyS9Title'),
      blocks: [{ kind: 'link', preKey: s('officialPrivacyS9P1Pre'), href: 'https://aregoland.eu/datenschutz', postKey: s('officialPrivacyS9P1Post') }],
    },
    { id: 's10', icon: 'Scale', tone: 'icon-teal', titleKey: s('officialPrivacyS10Title'), blocks: ps('officialPrivacyS10P1', 'officialPrivacyS10P2', 'officialPrivacyS10P3', 'officialPrivacyS10P4') },
    {
      id: 's11', icon: 'LifeBuoy', tone: 'icon-teal', titleKey: s('officialPrivacyS11Title'),
      blocks: ps(
        'officialPrivacyS11P1', 'officialPrivacyS11P2', 'officialPrivacyS11P3', 'officialPrivacyS11P4', 'officialPrivacyS11P4b',
        'officialPrivacyS11P4c', 'officialPrivacyS11P4d', 'officialPrivacyS11P4e', 'officialPrivacyS11P4f', 'officialPrivacyS11P4g', 'officialPrivacyS11P5',
      ),
    },
    { id: 'dev', icon: 'Hammer', tone: 'accent', titleKey: s('officialPrivacyDevTitle'), blocks: ps('officialPrivacyDevP1', 'officialPrivacyDevP2', 'officialPrivacyDevP3', 'officialPrivacyDevP4') },
  ],
};

/** `TermsOfService.tsx`'s `SECTION_ICONS`, by section id. */
const TERMS_ICONS: Record<string, [string, string]> = {
  s1: ['Mail', 'accent'],
  s2: ['Construction', 'warning'],
  s3: ['EyeOff', 'accent'],
  s4: ['CircleCheck', 'icon-green'],
  s5: ['Ban', 'danger'],
  s6: ['Clock', 'icon-indigo'],
  s7: ['House', 'icon-violet'],
  s8: ['Users', 'icon-cyan'],
  s9: ['Flag', 'warning'],
  s10: ['MessageCircle', 'icon-teal'],
  s11: ['RefreshCw', 'icon-indigo'],
};

export const TERMS_PAGE: LegalPage = {
  noticeLabelKey: TERMS_NOTICE_LABEL_KEY,
  noticeTextKey: TERMS_NOTICE_TEXT_KEY,
  dateKey: TERMS_DATE_KEY,
  emailKey: TERMS_EMAIL_KEY,
  sections: TERMS_SECTIONS.map((sec) => {
    const [icon, tone] = TERMS_ICONS[sec.id] ?? ['', ''];
    return { id: sec.id, icon, tone, titleKey: sec.titleKey, blocks: sec.blocks };
  }),
};

/** `ScrollText` → `scroll_text` (the glyph part's file name `ic_<snake>`). */
export const glyphName = (lucide: string) => lucide.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

/** Every key a page shows, in reading order. */
export function pageKeys(page: LegalPage): string[] {
  const out = [page.noticeLabelKey, page.noticeTextKey];
  for (const sec of page.sections) {
    out.push(sec.titleKey);
    for (const b of sec.blocks) {
      if (b.kind === 'ul' || b.kind === 'pair') out.push(...b.keys);
      else if (b.kind === 'contact') out.push(b.labelKey);
      else if (b.kind === 'link') out.push(b.preKey, b.postKey);
      else out.push(b.key);
    }
  }
  out.push(page.dateKey);
  return out;
}

/** The glyphs a component draws in its sections, in source order: `<Shield size={14} className="text-accent"`. */
function componentIcons(src: string): string[] {
  return [...src.matchAll(/<([A-Z]\w*) size=\{14\} className="text-([\w-]+)"/g)].map((m) => `${m[1]}/${m[2]}`);
}

/** Each failure one sentence; empty when data, components and locale keys agree. */
export function checkLegalPages(root: string): string[] {
  const bad: string[] = [];
  const read = (p: string) => readFileSync(path.join(root, p), 'utf-8');
  const de = JSON.parse(read('src/i18n/locales/de.json'));
  const has = (key: string) => typeof key.split('.').reduce<any>((o, k) => o?.[k], de) === 'string';

  const privacySrc = read(PRIVACY_COMPONENT);
  const webKeys = (privacySrc.match(/officialPrivacy\w+/g) ?? []).filter((k, i, all) => all.indexOf(k) === i);
  const ours = pageKeys(PRIVACY_PAGE)
    .map((k) => k.replace(/^spaces\./, ''))
    .filter((k, i, all) => all.indexOf(k) === i);
  // The component writes its sections first and the notice and date below in
  // its return, so those three are checked apart from the reading order.
  const webOrder = webKeys.filter((k) => !/Notice|Date$/.test(k));
  const ourOrder = ours.filter((k) => !/Notice|Date$/.test(k));
  if (webOrder.join(' ') !== ourOrder.join(' ')) {
    const at = webOrder.findIndex((k, i) => ourOrder[i] !== k);
    bad.push(`legal pages: ${PRIVACY_COMPONENT} and legal-pages.ts part at ${webOrder[at] ?? ourOrder[at]} (web ${webOrder[at] ?? '—'}, here ${ourOrder[at] ?? '—'}) — change both`);
  }
  for (const k of ['officialPrivacyNoticeLabel', 'officialPrivacyNoticeText', 'officialPrivacyDate']) {
    if (!webKeys.includes(k)) bad.push(`legal pages: ${PRIVACY_COMPONENT} no longer shows ${k}`);
  }
  if (!privacySrc.includes('href="https://aregoland.eu/datenschutz"')) bad.push(`legal pages: ${PRIVACY_COMPONENT}'s §9 link changed — change legal-pages.ts too`);
  const icons = (page: LegalPage) => page.sections.map((sec) => `${sec.icon}/${sec.tone}`);
  if (componentIcons(privacySrc).join(' ') !== icons(PRIVACY_PAGE).join(' ')) {
    bad.push(`legal pages: the section glyphs of ${PRIVACY_COMPONENT} are not legal-pages.ts's (${componentIcons(privacySrc).join(', ')})`);
  }
  if (componentIcons(read(TERMS_COMPONENT)).join(' ') !== icons(TERMS_PAGE).join(' ')) {
    bad.push(`legal pages: the section glyphs of ${TERMS_COMPONENT} are not legal-pages.ts's (${componentIcons(read(TERMS_COMPONENT)).join(', ')})`);
  }
  for (const page of [PRIVACY_PAGE, TERMS_PAGE]) {
    for (const key of [...pageKeys(page), page.emailKey]) if (!has(key)) bad.push(`legal pages: ${key} is not in de.json`);
    for (const sec of page.sections) {
      const glyph = `native/shared/generated/glyphs/android/ic_${glyphName(sec.icon)}.xml`;
      try {
        readFileSync(path.join(root, glyph));
      } catch {
        bad.push(`legal pages: section ${sec.id} wants the glyph ${glyph}, which the glyph part does not export`);
      }
    }
  }
  return bad;
}

export function legalPagesJson(): string {
  const page = (p: LegalPage) => ({ ...p, sections: p.sections.map((sec) => ({ ...sec, icon: glyphName(sec.icon) })) });
  return `${JSON.stringify({ sources: [PRIVACY_COMPONENT, 'src/app/lib/terms-of-service.ts'], privacy: page(PRIVACY_PAGE), terms: page(TERMS_PAGE) }, null, 2)}\n`;
}
