// Check run: the scenario connection.licences asks its list once more when a
// load hung (3918 — the iPhone's whole web view stood still for one ask on
// 26.10 and was green on the next loop), names a second hang with a health
// GET, and leaves room for both asks and the probe.
//
// Runs as:  node tests/testmode-licences-retry.smoke.mjs

import { readFileSync } from 'node:fs';

let failed = 0;
function ok(cond, msg) {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failed++;
}

const src = readFileSync('src/app/lib/testmode/catalog.ts', 'utf8');
const lib = readFileSync('src/app/lib/licences.ts', 'utf8');
const twiceAt = src.indexOf('async function loadLicencesTwice(');
ok(twiceAt >= 0, 'catalog.ts has loadLicencesTwice');
const twice = src.slice(twiceAt, src.indexOf('\n}\n', twiceAt));
ok((twice.match(/await loadLicences\(\)/g) ?? []).length === 2, 'a hung load is asked once more [core]');
ok(/if \(!hung\(e\)\) throw e;/.test(twice), 'only a hang is asked again, a fault is reported at once [core]');
ok(/httpProbe\(VIRTUAL_SERVER, 3_000\)/.test(twice), 'a second hang names itself with a health GET');
ok(lib.includes("blieb ohne Antwort"), 'loadLicences names a hang the way loadLicencesTwice looks for');
ok(/loading = null;/.test(lib), 'a hung load is not kept, so the second ask fetches again [core]');
const block = src.slice(src.indexOf("id: 'connection.licences'"));
ok(/ctx\.step\('list', async \(\) => loadLicencesTwice\(\)\)/.test(block), 'the list step reads through loadLicencesTwice [core]');
const movedAt = src.indexOf('async function serverMovedOn(');
const moved = src.slice(movedAt, src.indexOf('\n}\n', movedAt));
ok(/if \(pageAt < 0\) return known\.length > 0;/.test(moved), 'a page the server no longer remembers counts as moved on (3970)');
const wait = Number(/LICENCES_WAIT_MS = (\d+)_000/.exec(lib)?.[1] ?? 0) * 1000;
const t = Number(/timeoutMs: (\d+)_000/.exec(block)?.[1] ?? 0) * 1000;
ok(wait > 0 && t >= wait * 2 + 3_000 + 2_000, 'the scenario leaves room for two asks and the stall probe');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
