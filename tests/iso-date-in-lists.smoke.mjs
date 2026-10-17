// 3385f — test gap for 3373a „ISO dates in lists“.
//
// Lists outside the date field (school holidays, absences, the calendar search
// filter) showed the stored `YYYY-MM-DD` raw. Since 3373a they go through
// `formatIsoDateIn(iso, language)`: the language's order and separator from
// `Intl`, and a value that is no ISO date stays as it is (raw rather than empty).
//
// Run:  npx tsx tests/iso-date-in-lists.smoke.mjs

const { formatIsoDateIn } = await import('../src/app/lib/date-field-format.ts');

let failed = false;
const expect = (label, actual, expected) => {
  if (actual !== expected) {
    console.error(`X ${label}\n  expected: ${JSON.stringify(expected)}\n  got:      ${JSON.stringify(actual)}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

expect('de: day.month.year', formatIsoDateIn('2026-10-03', 'de'), '03.10.2026');
expect('en-US: month/day/year', formatIsoDateIn('2026-10-03', 'en-US'), '10/03/2026');
expect('en-GB: day/month/year', formatIsoDateIn('2026-10-03', 'en-GB'), '03/10/2026');
expect('unknown language falls back to day.month.year', formatIsoDateIn('2026-10-03', 'xx-invalid-'), '03.10.2026');
expect('a value that is no ISO date stays raw', formatIsoDateIn('nächste Woche', 'de'), 'nächste Woche');
expect('an empty value stays empty', formatIsoDateIn('', 'de'), '');

if (failed) {
  console.error('\nFAILED');
  process.exit(1);
}
console.log('\nall OK');
