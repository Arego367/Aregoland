/**
 * Which of our languages the device speaks — the one rule for the app's
 * language choice (`deviceLanguage()` in i18n.ts), the notices before the start
 * (`boot-notice.ts`) and the browser extension (`extension/src/language.ts`).
 * Out of the browser or the shell itself: no server, no location. No imports:
 * it runs before anything else of the app and is part of the extension.
 */

/** Device languages that mean one of our codes under another name: Norwegian says `nb`/`nn`, our file is `no`. */
const ALIASES: Readonly<Record<string, string>> = { nb: 'no', nn: 'no' };

/** The first language of the device that `known` takes; English when there is none. */
export function matchDeviceLanguage(known: (code: string) => boolean): string {
  const tags: unknown[] = [];
  if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages)) tags.push(...navigator.languages);
    if (navigator.language) tags.push(navigator.language);
  }
  for (const tag of tags) {
    if (typeof tag !== 'string' || tag === '') continue;
    const base = tag.toLowerCase().split('-')[0];
    const code = ALIASES[base] ?? base;
    if (known(code)) return code;
  }
  return 'en';
}
