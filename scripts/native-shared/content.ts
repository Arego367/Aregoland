/**
 * Content the native apps show as it stands in the web app (cover 4076c): the
 * emergency hotlines (card 1 2.3.4, `src/app/data/emergencyContacts.ts`) as
 * `native/shared/generated/content/emergency-contacts.json`.
 *
 * Every surface that covers the whole app and cannot be dismissed carries the
 * way to these hotlines (card 0 0.27, `LockEmergencyPanel`); the native start
 * screen's problem view is the first such surface on Android. One list for all
 * platforms: a second, hand-kept copy would drift, and the one read in an
 * emergency would be the older one (the reason `LockEmergencyPanel` gives for
 * reading the help screen's list). NOT committed (gitignored, cover 6303): the
 * platform build writes it (Android: build-app.sh), so it cannot lag the source.
 *
 * The legal pages (cover 4476ao) as `content/legal-pages.json`: which locale
 * keys, blocks and glyphs the privacy statement and the terms show, held
 * together with the web components by `legal-pages.ts`.
 *
 * The emergency file is the source's data as it is: every country (today only DE), the
 * fallback country, categories and contacts in source order, no field added. The
 * words around the hotlines are locale keys (6785): a native screen reads them
 * from its string resources, names of organisations and numbers from here.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { checkLegalPages, LEGAL_OUT, legalPagesJson } from './legal-pages';
import type { Part } from './types';

export const EMERGENCY_SOURCE = 'src/app/data/emergencyContacts.ts';
export const EMERGENCY_OUT = 'content/emergency-contacts.json';

const CONTACT_FIELDS = ['id', 'name', 'nameKey', 'descriptionKey', 'phone', 'altPhones', 'websiteUrl', 'chatUrl', 'mailUrl', 'hours', 'hoursKey'];

export const part: Part = {
  name: 'content',
  dir: 'content',
  committed: false,
  async generate(root) {
    const mod = await import(pathToFileURL(path.join(root, EMERGENCY_SOURCE)).href);
    const data = {
      source: EMERGENCY_SOURCE,
      defaultCountry: mod.DEFAULT_EMERGENCY_COUNTRY,
      countries: mod.emergencyContactsByCountry,
    };
    return [
      { path: EMERGENCY_OUT, data: `${JSON.stringify(data, null, 2)}\n` },
      { path: LEGAL_OUT, data: legalPagesJson() },
    ];
  },
  async verify(root, outputs) {
    const bad: string[] = checkLegalPages(root);
    const data = JSON.parse(String(outputs[0].data));
    if (typeof data.defaultCountry !== 'string' || !data.countries?.[data.defaultCountry]) {
      bad.push(`content: the fallback country ${data.defaultCountry} has no hotlines`);
    }
    for (const [country, cats] of Object.entries<any[]>(data.countries ?? {})) {
      if (!Array.isArray(cats) || cats.length === 0) bad.push(`content: ${country} has no categories`);
      for (const cat of cats ?? []) {
        if (!cat.id || !cat.titleKey || !Array.isArray(cat.contacts) || cat.contacts.length === 0) bad.push(`content: ${country}/${cat.id} is incomplete`);
        for (const c of cat.contacts ?? []) {
          for (const k of Object.keys(c)) if (!CONTACT_FIELDS.includes(k)) bad.push(`content: ${country}/${c.id} has a field the native apps do not read: ${k}`);
          if (!c.id || !c.name || !c.descriptionKey) bad.push(`content: ${country}/${c.id ?? '?'} lacks id, name or description key`);
          if (!c.phone && !c.websiteUrl && !c.chatUrl && !c.mailUrl) bad.push(`content: ${country}/${c.id} has no way to reach it`);
        }
      }
    }
    return bad;
  },
};
