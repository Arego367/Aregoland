/**
 * 3568x — the download entries a founder's app sends to the house's node
 * (`toWire`, src/app/lib/space-download-publish.ts) carry the release date.
 * The public page's big view prints „Geteilt am <date>“ only from
 * `updated_at` (PublicSpace.tsx); on dev every released file came without it.
 *
 *   npx tsx tests/space-download-wire.smoke.mjs
 */
import { toWire } from '../src/app/lib/space-download-publish.ts';

let fehler = 0;
const ok = (wahr, satz) => { console.log(`${wahr ? '✓' : '✗'} ${satz}`); if (!wahr) fehler++; };

const eintrag = {
  id: 'scdl-1', spaceId: 'space-1', roomId: 'room-1', title: 'Handbuch', description: '', version: '',
  fileName: 'handbuch.pdf', mimeType: 'application/pdf', sizeBytes: 1200, contentHash: 'a'.repeat(64),
  storageProvider: 's3', storageKey: 'k/handbuch.pdf', chunkBytes: 4096, access: 'open', entryKeyId: null,
  publicListed: true, createdByDeviceId: 'dev-1', createdAt: '2026-10-01T08:00:00.000Z', updatedAt: '2026-10-17T09:30:00.000Z',
};
const w = toWire(eintrag);
ok(w.updated_at === '2026-10-17T09:30:00.000Z', 'the entry goes out with its release date (updated_at = the record\'s updatedAt)');
ok(w.entry_id === 'scdl-1' && w.file_name === 'handbuch.pdf' && w.size_bytes === 1200, 'the other fields as before');
ok(w.public_url === null, 'a chunked entry still goes out without a link');

console.log(fehler ? `\n${fehler} red` : '\nall green');
process.exit(fehler ? 1 : 0);
