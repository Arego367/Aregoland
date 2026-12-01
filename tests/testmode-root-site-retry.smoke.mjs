// Check run: the live-root scenarios (connection.root-house, root-node-page,
// root-node-calendar) ask again after a network gap (3834). The kind Android
// reported a single „TypeError: Failed to fetch" on root-node-page and was
// green on the next loop; every read of ROOT_SITE goes through fetchRootSite,
// which repeats only a request that got no HTTP answer at all.
//
// Runs as:  node tests/testmode-root-site-retry.smoke.mjs

import { readFileSync } from 'node:fs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const src = readFileSync(process.argv[2] ?? 'src/app/lib/testmode/catalog.ts', 'utf8');
const root = src.indexOf('function fetchRootSite(');
ok(root >= 0, 'catalog.ts has fetchRootSite');
// 3917: fetchRootSite hands its URL to fetchUntilAnswered, which the privacy
// page reads through too.
ok(/return fetchUntilAnswered\(`\$\{ROOT_SITE\}\$\{path\}`/.test(src.slice(root, src.indexOf('\n}\n', root))), 'fetchRootSite reads through fetchUntilAnswered [core]');
const start = src.indexOf('async function fetchUntilAnswered(');
ok(start >= 0, 'catalog.ts has fetchUntilAnswered');
const body = src.slice(start, src.indexOf('\n}\n', start));
ok(/askUntilAnswered\(/.test(body), 'fetchUntilAnswered asks through askUntilAnswered [core]');
ok(/if \(one\.signal\.aborted \|\| e instanceof TypeError\) return null;\s*throw e;/.test(body), 'only a network error (TypeError) or a hung ask is asked again [core]');
// 3916: a request that hangs is given up after ROOT_SITE_ASK_MS and asked
// again; three asks and the pauses fit inside a step of 30 s.
ok(/setTimeout\(\(\) => \{ hung \+= 1; one\.abort\(\); \}, ROOT_SITE_ASK_MS\)/.test(body), 'a hung ask is given up after ROOT_SITE_ASK_MS [core]');
const askMs = Number((/const ROOT_SITE_ASK_MS = ([\d_]+);/.exec(src)?.[1] ?? 'NaN').replace(/_/g, ''));
ok(askMs * 3 + 1500 + 4000 + 3000 < 30_000, `three hung asks, the pauses and the probe stay under 30 s (${askMs} ms each)`);
ok(/httpProbe\(/.test(body), 'a read without any answer names the stall with a health GET');
ok(/signal\.aborted/.test(body), 'an aborted run is not asked again');
// 5680 (2nd case after 5221): kz-node restarts after every live delivery and
// nginx answers 502 for those seconds — a root read asks again on a gateway
// answer, and hands the last one on if it stays.
ok(/fetchUntilAnswered\(`\$\{ROOT_SITE\}\$\{path\}`.*, ROOT_SITE_GATEWAY\);/.test(src), 'fetchRootSite asks again on a gateway answer [core]');
ok(/const ROOT_SITE_GATEWAY = \[502, 503, 504\]/.test(src), 'the gateway answers are 502, 503 and 504');
ok(/if \(!askAgainOn\.includes\(answer\.status\)\) return answer;\s*gateway = answer;\s*return null;/.test(body), 'a gateway answer is kept and asked again [core]');
ok(/if \(!res && gateway\) return gateway;/.test(body), 'a gateway answer that stays is handed on, not turned into „no answer" [core]');
const direct = src.split('${ROOT_SITE}').length - 1;
ok(direct === 1, `no scenario fetches ROOT_SITE past fetchRootSite (${direct} use(s), 1 expected) [core]`);
const calls = src.split('fetchRootSite(').length - 2;
ok(calls >= 6, `the six live-root reads go through fetchRootSite (${calls} call(s))`);
// 3919: the directory reads ask again too (the iPhone's line stood still
// once on 26.10), and the run leaves room for two such reads.
const dir = src.slice(src.indexOf("id: 'connection.no-directory'"));
const dirBlock = dir.slice(0, dir.indexOf('\n});\n'));
ok(/fetchUntilAnswered\(apiUrl\(path\)/.test(dirBlock) && !/\bfetch\(/.test(dirBlock), 'connection.no-directory reads through fetchUntilAnswered [core]');
const dirMs = Number((/timeoutMs: ([\d_]+)/.exec(dirBlock)?.[1] ?? 'NaN').replace(/_/g, ''));
ok(dirMs >= 2 * (askMs * 3 + 1500 + 4000 + 3000), `connection.no-directory leaves room for two reads (${dirMs} ms)`);
// 3926: the server-version read asks again too (the kind phone lost one ask
// on 26.10 with „Failed to fetch"), and the run leaves room for it.
const ver = src.slice(src.indexOf("id: 'connection.server-version'"));
const verBlock = ver.slice(0, ver.indexOf('\n});\n'));
ok(/fetchUntilAnswered\(apiUrl\('\/version'\)/.test(verBlock) && !/\bfetch\(/.test(verBlock), 'connection.server-version reads through fetchUntilAnswered [core]');
const verMs = Number((/timeoutMs: ([\d_]+)/.exec(verBlock)?.[1] ?? 'NaN').replace(/_/g, ''));
ok(verMs >= askMs * 3 + 1500 + 4000 + 3000, `connection.server-version leaves room for one read (${verMs} ms)`);

// 3952: the node code POST asks again when it hangs (the iPhone's line stood
// still on 26.10 and the bare fetch held the step for the whole run), and the
// run leaves room for its two registrations.
const reg = src.slice(src.indexOf('async function registerNodeCode('));
const regBody = reg.slice(0, reg.indexOf('\n}\n'));
ok(/fetchUntilAnswered\(apiUrl\('\/code'\)/.test(regBody) && !/\bfetch\(/.test(regBody), 'registerNodeCode posts through fetchUntilAnswered [core]');
const npc = src.slice(src.indexOf("id: 'connection.node-pairing-code'"));
const npcBlock = npc.slice(0, npc.indexOf('\n});\n'));
const npcMs = Number((/timeoutMs: ([\d_]+)/.exec(npcBlock)?.[1] ?? 'NaN').replace(/_/g, ''));
ok(npcMs >= 2 * (askMs * 3 + 1500 + 4000 + 3000), `connection.node-pairing-code leaves room for two registrations (${npcMs} ms)`);

// 3953: root-node-page reads the live root three times (two in „page", one
// in „report") — the run must outlast a stall in each, not cut the first off.
const rnp = src.slice(src.indexOf("id: 'connection.root-node-page'"));
const rnpBlock = rnp.slice(0, rnp.indexOf('\n});\n'));
const rnpMs = Number((/timeoutMs: ([\d_]+)/.exec(rnpBlock)?.[1] ?? 'NaN').replace(/_/g, ''));
ok(rnpMs >= 3 * (askMs * 3 + 1500 + 4000 + 3000), `connection.root-node-page leaves room for three root reads (${rnpMs} ms)`);

// 3954: root-node-calendar's old-address read asks again when it hangs, and
// the run leaves room for its two reads.
const rnc = src.slice(src.indexOf("id: 'connection.root-node-calendar'"));
const rncBlock = rnc.slice(0, rnc.indexOf('\n});\n'));
ok(/fetchUntilAnswered\(apiUrl\(/.test(rncBlock) && !/\bfetch\(/.test(rncBlock), 'connection.root-node-calendar reads through fetchUntilAnswered [core]');
const rncMs = Number((/timeoutMs: ([\d_]+)/.exec(rncBlock)?.[1] ?? 'NaN').replace(/_/g, ''));
ok(rncMs >= 2 * (askMs * 3 + 1500 + 4000 + 3000), `connection.root-node-calendar leaves room for two reads (${rncMs} ms)`);

// 4060: the request switch's read and POST ask again when they hang (the
// iPhone's read held the step for the whole run on 29.10), signed afresh per
// ask, and the run leaves room for both and the whoami level read between.
const rsw = src.slice(src.indexOf("id: 'connection.request-switch'"));
const rswBlock = rsw.slice(0, rsw.indexOf('\n});\n'));
ok((rswBlock.match(/fetchUntilAnswered\(apiUrl\(/g) ?? []).length === 2 && !/\bfetch\(/.test(rswBlock), 'connection.request-switch reads and posts through fetchUntilAnswered [core]');
ok(/const made = typeof init === 'function' \? await init\(\) : init;/.test(body), 'fetchUntilAnswered builds a signed request afresh for every ask');
const rswMs = Number((/timeoutMs: ([\d_]+)/.exec(rswBlock)?.[1] ?? 'NaN').replace(/_/g, ''));
ok(rswMs >= 2 * (askMs * 3 + 1500 + 4000 + 3000) + 26_500, `connection.request-switch leaves room for two reads and the level (${rswMs} ms)`);

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
