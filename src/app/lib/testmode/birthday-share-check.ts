/**
 * 4476ie (card 4 4.66): the birthday in the profile — what the switches let
 * out and what a contact can read from it. Run by `connection.birthday-share`
 * over a made-up profile; nothing is sent.
 */
import { AGE_UNITS, computeAge, formatBirthdayFragment, partsAllowAge, reduceBirthday, visibleAgeUnits, type BirthdayParts } from '@/app/lib/birthday';
import { PROFILE_KEY } from '@/app/lib/own-profile-sync';
import { PRIVACY_VISIBILITY_KEY } from '@/app/lib/privacy-visibility';
import { buildMyProfileShare } from '@/app/lib/shared-contact-profiles';
import { newId, turn } from './profile-withdrawn-check';

const ISO = '1985-03-07';

/** All eight choices of day, month and year: exactly the chosen parts go out, an age only with the whole date. */
export function birthdayParts(): void {
  for (let n = 0; n < 8; n++) {
    const parts: BirthdayParts = { day: !!(n & 1), month: !!(n & 2), year: !!(n & 4) };
    const out = reduceBirthday(ISO, parts, ['years']);
    const chosen = Object.entries(parts).filter(([, on]) => on).map(([k]) => k).join('+') || 'nichts';
    if (n === 0) { if (out !== null) throw new Error('ohne gewählten Teil geht trotzdem ein Geburtstag hinaus'); continue; }
    if (out?.day !== (parts.day ? 7 : undefined) || out?.month !== (parts.month ? 3 : undefined) || out?.year !== (parts.year ? 1985 : undefined)) throw new Error(`bei ${chosen} geht „${JSON.stringify(out)}“ hinaus`);
    if (partsAllowAge(parts) !== (n === 7) || !!out?.ageUnits !== (n === 7)) throw new Error(`bei ${chosen} ist das Alter ${n === 7 ? 'gesperrt' : 'frei'}`);
  }
  const noYear = formatBirthdayFragment({ day: 7, month: 3 }, 'de-DE');
  if (noYear !== '7. März') throw new Error(`ohne Jahr liest der Kontakt „${noYear}“`);
}

/** The age turns on the birthday itself, and a contact reads only the units that were let out. */
export function birthdayAge(): void {
  const born = new Date(1985, 2, 7).getTime();
  const years = (month: number, day: number) => computeAge(born, new Date(2026, month, day, 12).getTime())?.years;
  if (years(2, 6) !== 40 || years(2, 7) !== 41) throw new Error(`am Tag davor ${years(2, 6)}, am Geburtstag ${years(2, 7)} Jahre`);
  const units = visibleAgeUnits(reduceBirthday(ISO, { day: true, month: true, year: true }, ['days', 'years']) ?? {});
  if ([...units].sort().join() !== 'days,years') throw new Error(`der Kontakt liest das Alter in „${units.join()}“`);
  if (visibleAgeUnits({ day: 7, month: 3, year: 1985 }).length !== AGE_UNITS.length) throw new Error('ein Geburtstag ohne Auswahl zeigt nicht alle Einheiten');
}

/** The profile as a contact gets it: the birthday only where its visibility and the personal group let it out. */
export function birthdayVisible(): void {
  const to = { kind: 'contact', deviceId: newId() } as const;
  const shared = (visibility: string | undefined, personal: 'all' | 'none') => turn([
    [PROFILE_KEY, JSON.stringify({ firstName: 'Testlauf', birthday: ISO, birthdayVisibility: visibility, birthdayParts: { day: true, month: true, year: false } })],
    [PRIVACY_VISIBILITY_KEY, JSON.stringify({ personal, address: 'none', contact: 'none', social: 'none' })],
  ], () => buildMyProfileShare(to));
  const open = shared('contacts', 'all');
  if (open.birthday?.day !== 7 || open.birthday.month !== 3) throw new Error('der freigegebene Geburtstag geht nicht zum Kontakt');
  if (JSON.stringify(open).includes('1985')) throw new Error('das abgewählte Jahr verlässt das Gerät');
  for (const [v, p, why] of [['none', 'all', 'obwohl niemand ihn sehen darf'], [undefined, 'all', 'obwohl nichts eingestellt ist'], ['contacts', 'none', 'obwohl der Kontakt nichts Persönliches sehen darf']] as const) {
    if (shared(v, p).birthday) throw new Error(`der Geburtstag geht hinaus, ${why}`);
  }
}
