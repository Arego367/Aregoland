// Guard: `localStorage` behind the device vault (1841a, `0 App Module.md` 0.88).
//
// Runs the real vault module against a Storage stand-in that behaves like the
// browser's where it matters here: methods on the prototype, `length` as a
// prototype getter, a character quota that throws `QuotaExceededError`. What
// needs a real browser (profile files on disk, other tabs, the boot order in a
// page) is measured in `tests/vault-profile-files.spec.ts`.
//
// Runs as:  npx tsx tests/vault-local.smoke.mjs

import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.error('FAIL:', m); } };
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// ── A Storage like the browser's ─────────────────────────────────────────────
const quota = new WeakMap();
class FakeStorage {
  constructor(limit = Infinity) { this._m = new Map(); quota.set(this, limit); }
  getItem(k) { k = String(k); return this._m.has(k) ? this._m.get(k) : null; }
  setItem(k, v) {
    k = String(k); v = String(v);
    let used = 0;
    for (const [a, b] of this._m) if (a !== k) used += a.length + b.length;
    if (used + k.length + v.length > quota.get(this)) throw new DOMException('full', 'QuotaExceededError');
    this._m.set(k, v);
  }
  removeItem(k) { this._m.delete(String(k)); }
  clear() { this._m.clear(); }
  key(i) { return [...this._m.keys()][i] ?? null; }
}
Object.defineProperty(FakeStorage.prototype, 'length', { configurable: true, enumerable: true, get() { return this._m.size; } });
globalThis.Storage = FakeStorage;
const win = new EventTarget();
globalThis.window = win;
const device = (limit) => { const s = new FakeStorage(limit); win.localStorage = s; globalThis.localStorage = s; return s; };
// Raw access goes through `_m`: once the vault is open, the prototype methods
// answer from the view, exactly as in the browser.
// The raw view a file search would get: every stored name and value.
const rawDump = (s) => [...s._m].map(([k, v]) => `${k}\u0000${v}`).join('\u0001');

const vaultMod = await import('../src/app/lib/vault/local-vault.ts');
const { openDeviceVault, closeVaultForTests, localStoreCost, onVaultRawChange, vaultRawKeys, VAULT_PLAIN_KEYS, VAULT_ENTRY_PREFIX } = vaultMod;
const { VAULT_HEADER_KEY, parseHeader } = await import('../src/app/lib/vault/header.ts');

const MARKERS = {
  aregoland_identity: JSON.stringify({ privateKeyJwk: { d: 'MARKER-PRIVATE-d-9f3a' }, name: 'Jürgen' }),
  aregoland_unlock_secret: 'MARKER-UNLOCK-7c21',
  aregoland_diary_entries: JSON.stringify([{ text: 'MARKER-DIARY Tagebuch äöü ß 😀' }]),
  'aregoland_msg_room-MARKERROOM': JSON.stringify([{ text: 'MARKER-CHAT' }]),
};
const LONE = 'MARKER-LONE\uD800end';

// ── 1. Existing plaintext is brought over, and nothing readable stays ────────
{
  const s = device();
  for (const [k, v] of Object.entries(MARKERS)) FakeStorage.prototype.setItem.call(s, k, v);
  FakeStorage.prototype.setItem.call(s, 'aregoland_lone', LONE);
  FakeStorage.prototype.setItem.call(s, 'aregoland_dark_mode', 'false');
  const r = await openDeviceVault();
  ok(r.state === 'open' && r.provider === 'none' && r.hardware === false, `vault opens with the none slot (got ${JSON.stringify(r)})`);
  ok(r.migratedNow === 5, `five plaintext entries brought over (got ${r.migratedNow})`);
  const raw = rawDump(s);
  ok(!/MARKER|aregoland_identity|aregoland_msg_|MARKERROOM|Jürgen/.test(raw), 'no marker, key name or content left in the raw store');
  ok(s._m.get('aregoland_dark_mode') === 'false', 'the plain key stays readable before the vault (boot-theme.js)');
  for (const [k, v] of Object.entries(MARKERS)) ok(localStorage.getItem(k) === v, `reads back exactly: ${k}`);
  ok(localStorage.getItem('aregoland_lone') === LONE, 'a string with a lone surrogate reads back exactly');
  ok(localStorage.length === 6, `length counts the real entries (got ${localStorage.length})`);
  const names = []; for (let i = 0; i < localStorage.length; i++) names.push(localStorage.key(i));
  ok(names.sort().join() === [...Object.keys(MARKERS), 'aregoland_lone', 'aregoland_dark_mode'].sort().join(), 'key(i) lists the real names');
  const h = parseHeader((s._m.get(VAULT_HEADER_KEY) ?? null));
  ok(h && h !== 'invalid' && h.migrated.local === true, 'header marks the migration done');
  ok([...s._m.keys()].every((k) => k === VAULT_HEADER_KEY || k === 'aregoland_dark_mode' || k.startsWith(VAULT_ENTRY_PREFIX)), 'only header, plain keys and sealed entries lie in the raw store');

  // Writes go through sealed; the raw change reports stored names only.
  const seen = [];
  const stop = onVaultRawChange((k) => seen.push(k));
  localStorage.setItem('aregoland_new', 'MARKER-NEW');
  localStorage.removeItem('aregoland_unlock_secret');
  stop();
  ok(localStorage.getItem('aregoland_new') === 'MARKER-NEW' && localStorage.getItem('aregoland_unlock_secret') === null, 'set and remove through the view');
  ok(!rawDump(s).includes('MARKER-NEW'), 'a new write is sealed in the same call');
  ok(seen.length === 2 && seen.every((k) => k.startsWith(VAULT_ENTRY_PREFIX)), 'the mirror hears stored names, never real ones');
  ok(vaultRawKeys().every((k) => k === VAULT_HEADER_KEY || k in VAULT_PLAIN_KEYS || k.startsWith(VAULT_ENTRY_PREFIX)), 'vaultRawKeys lists only what the vault owns');
  let reserved = false;
  try { localStorage.setItem(VAULT_HEADER_KEY, '{}'); } catch { reserved = true; }
  ok(reserved, 'the header cannot be overwritten through the view');

  // The cost is exactly what the entry occupies.
  let exact = true;
  for (const [name, value] of [['aregoland_a', ''], ['aregoland_b', 'x'.repeat(1000)], ['aregoland_c', 'äöü😀'.repeat(50)], ['aregoland_d', LONE], ['aregoland_dark_mode', 'true']]) {
    const before = new Set(s._m.keys());
    localStorage.setItem(name, value);
    const storedName = [...s._m.keys()].find((k) => !before.has(k)) ?? name;
    const occupied = storedName.length + s._m.get(storedName).length;
    if (occupied !== localStoreCost(name, value)) { exact = false; console.error(`  cost ${name}: ${localStoreCost(name, value)} vs ${occupied}`); }
  }
  ok(exact, 'localStoreCost equals the characters the entry occupies');
  const json = JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ id: `m${i}`, text: 'Hallo, wie geht es dir?' })));
  const cost = localStoreCost('aregoland_msg_x', json);
  ok(cost < ('aregoland_msg_x'.length + json.length) * 0.6, `sealed ASCII JSON takes fewer characters than plaintext (${cost} vs ${json.length})`);

  // 2. Re-open the same device: the data is still there.
  closeVaultForTests();
  device(); // a different store in between must not matter
  win.localStorage = s; globalThis.localStorage = s;
  const again = await openDeviceVault();
  ok(again.state === 'open' && again.migratedNow === 0 && again.notAccepted === 0, 'reopens without migrating again');
  ok(localStorage.getItem('aregoland_new') === 'MARKER-NEW' && localStorage.getItem('aregoland_identity') === MARKERS.aregoland_identity, 'data survives a restart');

  // 3. A plaintext entry planted after the migration is not believed.
  closeVaultForTests();
  s._m.set('aregoland_fsk', '{"level":18}');
  const planted = await openDeviceVault();
  ok(planted.state === 'open' && planted.notAccepted === 1, 'planted plaintext is counted as not accepted');
  ok(localStorage.getItem('aregoland_fsk') === null && !s._m.has('aregoland_fsk'), 'planted plaintext is neither read nor kept');

  // 4. Sealed values swapped between names open as nothing, and are kept.
  closeVaultForTests();
  const sealedNames = [...s._m.keys()].filter((k) => k.startsWith(VAULT_ENTRY_PREFIX));
  const [n1, n2] = sealedNames;
  const v1 = s._m.get(n1), v2 = s._m.get(n2);
  s._m.set(n1, v2); s._m.set(n2, v1);
  const swapped = await openDeviceVault();
  ok(swapped.state === 'open' && swapped.unreadable === 2, `swapped entries fail authentication (unreadable ${swapped.unreadable})`);
  ok(s._m.has(n1) && s._m.has(n2), 'unreadable entries are kept, not deleted');
  closeVaultForTests();
  s._m.set(n1, v1); s._m.set(n2, v2);

  // 5. The header: changed, broken, gone.
  const goodHeader = s._m.get(VAULT_HEADER_KEY);
  const flipped = JSON.parse(goodHeader); flipped.migrated.local = false;
  s._m.set(VAULT_HEADER_KEY, JSON.stringify(flipped));
  const t1 = await openDeviceVault();
  ok(t1.state === 'failed' && t1.reason === 'header_tampered', 'a header flipped back to "not migrated" is refused');
  s._m.set(VAULT_HEADER_KEY, '{nope');
  const t2 = await openDeviceVault();
  ok(t2.state === 'failed' && t2.reason === 'header_unreadable', 'an unreadable header is refused');
  s._m.delete(VAULT_HEADER_KEY);
  const t3 = await openDeviceVault();
  ok(t3.state === 'failed' && t3.reason === 'header_missing', 'sealed entries without a header are refused, not overwritten by a new vault');
  ok(sealedNames.every((k) => s._m.has(k)), 'a refused open deletes nothing');
  ok(Storage.prototype.getItem === FakeStorage.prototype.getItem || !vaultMod.isVaultOpen(), 'a refused open leaves the store unpatched');
  s._m.set(VAULT_HEADER_KEY, goodHeader);

  // 6. clear() empties the view and keeps the vault.
  const reopened = await openDeviceVault();
  ok(reopened.state === 'open', 'the restored header opens again');
  localStorage.clear();
  ok(localStorage.length === 0 && s._m.size === 1 && s._m.has(VAULT_HEADER_KEY), 'clear() leaves only the header');
  localStorage.setItem('aregoland_after_clear', 'v');
  closeVaultForTests();
  await openDeviceVault();
  ok(localStorage.getItem('aregoland_after_clear') === 'v', 'writes after clear() open at the next start');
  closeVaultForTests();
}

// ── 7. A full store: a rejected write throws and changes nothing ─────────────
{
  const s = device(4000);
  await openDeviceVault();
  localStorage.setItem('aregoland_small', 'kept');
  let threw = null;
  try { localStorage.setItem('aregoland_big', 'y'.repeat(20000)); } catch (e) { threw = e; }
  ok(threw instanceof DOMException && threw.name === 'QuotaExceededError', 'a full quota throws QuotaExceededError at the caller');
  ok(localStorage.getItem('aregoland_big') === null && localStorage.length === 1, 'the view is unchanged after a rejected write');
  ok(!rawDump(s).includes('yyyy'), 'nothing of the rejected value reached the store');
  closeVaultForTests();
}

// ── 8. Too full to migrate and no transit store: nothing is dropped ──────────
{
  const s = device(9000);
  const big = 'z'.repeat(8000);
  FakeStorage.prototype.setItem.call(s, 'aregoland_huge', big);
  const r = await openDeviceVault();
  // The header fits (8000 + header < 9000); the sealed copy of 8000 chars does
  // not fit next to its plaintext, and without IndexedDB there is no transit.
  ok(r.state === 'open', `opens (got ${JSON.stringify(r)})`);
  ok(localStorage.getItem('aregoland_huge') === big, 'the value that could not be moved is still readable');
  const h = parseHeader((s._m.get(VAULT_HEADER_KEY) ?? null));
  ok(h && h !== 'invalid' && h.migrated.local === false, 'the migration stays open and is retried next start');
  closeVaultForTests();
}

// ── 8b. Writes while the vault opens are held, not planted ──────────────────
// A page runs code after its load event, and the opening can end later: such a
// write used to land in plaintext and be dropped as not accepted.
{
  const s = device();
  FakeStorage.prototype.setItem.call(s, 'aregoland_legacy', 'LEGACY-HELD');
  const first = await openDeviceVault();
  ok(first.state === 'open', 'a device to hold writes on');
  closeVaultForTests();

  const opening = openDeviceVault(); // not awaited: the opening is still running
  localStorage.setItem('aregoland_early', 'MARKER-EARLY');
  localStorage.removeItem('aregoland_legacy');
  localStorage.setItem('aregoland_dark_mode', 'true');
  ok(localStorage.getItem('aregoland_early') === 'MARKER-EARLY', 'a held write reads back before the vault is open');
  ok(localStorage.getItem('aregoland_legacy') === null, 'a held removal reads back before the vault is open');
  let reserved = false;
  try { localStorage.setItem(VAULT_HEADER_KEY, '{}'); } catch { reserved = true; }
  ok(reserved, 'the header cannot be written while the vault opens either');
  ok(!rawDump(s).includes('MARKER-EARLY') && !s._m.has('aregoland_early'), 'a held write does not reach the store in plaintext');
  const r = await opening;
  ok(r.state === 'open' && r.notAccepted === 0, `the opening does not count held writes as planted (got ${JSON.stringify(r)})`);
  ok(localStorage.getItem('aregoland_early') === 'MARKER-EARLY' && localStorage.getItem('aregoland_legacy') === null, 'held writes apply through the vault, in order');
  ok(s._m.get('aregoland_dark_mode') === 'true', 'a held plain key lands plain');
  ok(!rawDump(s).includes('MARKER-EARLY'), 'the applied write is sealed');
  closeVaultForTests();
  const again = await openDeviceVault();
  ok(again.state === 'open' && localStorage.getItem('aregoland_early') === 'MARKER-EARLY' && localStorage.getItem('aregoland_legacy') === null, 'held writes survive a restart');
  closeVaultForTests();

  // A refused opening keeps holding: nothing lands on a store the app cannot read.
  const good = s._m.get(VAULT_HEADER_KEY);
  s._m.set(VAULT_HEADER_KEY, '{nope');
  const refusing = openDeviceVault();
  localStorage.setItem('aregoland_during_refusal', 'MARKER-REFUSED');
  const refused = await refusing;
  localStorage.setItem('aregoland_after_refusal', 'MARKER-REFUSED');
  ok(refused.state === 'failed' && !rawDump(s).includes('MARKER-REFUSED'), 'a refused opening writes nothing to the store');
  closeVaultForTests();
  s._m.set(VAULT_HEADER_KEY, good);
}

// ── 9. The plain list, and who reads before the vault ────────────────────────
{
  const reasons = Object.entries(VAULT_PLAIN_KEYS);
  ok(reasons.length >= 1 && reasons.every(([, why]) => typeof why === 'string' && why.length >= 60 && /\.$/.test(why)), 'every plain key carries a sentence');
  const bootTheme = read('public/boot-theme.js');
  const readsBeforeVault = [...bootTheme.matchAll(/getItem\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  ok(readsBeforeVault.length > 0 && readsBeforeVault.every((k) => k in VAULT_PLAIN_KEYS), `boot-theme.js reads only plain keys (${readsBeforeVault.join(', ')})`);
}

// ── 10. The wiring: order at boot, and a mirror that cannot see plaintext ────
// Driven since 2373b. Until then this section matched main.tsx and
// storage-mirror.ts as text, and a commented-out `return;` after
// showVaultFailure (the app then loads over data it cannot read) stayed green.
// Now the boot body of main.tsx, initStorageMirror and the mirror's flush are
// cut out of their files (tests/harness/source-reader.mjs) and RUN against the
// real vault above; what they call is the measurement. The dynamic `import()`
// calls of the boot body are routed to a recorder (`__load`), nothing else of
// the cut text is touched.
// Measured mutants, each red at its own check:
//   main.tsx  `return;` after showVaultFailure commented out        -> 10b
//   main.tsx  `if (false)` around the failed-vault branch            -> 10b
//   main.tsx  restoreIdbIfWiped moved behind `await import("./main-app")` -> 10a
//   storage-mirror.ts `if (!isVaultOpen()) return;` commented out    -> 10d
//   storage-mirror.ts `if (false && !isVaultOpen()) return;`         -> 10d
//   storage-mirror.ts flush puts `localStorage.getItem(key)` instead of vaultRawGet -> 10e
{
  const { cut, drive, parse, findAll, ts, importsFor, code, settle } = await import('./harness/source-reader.mjs');
  // A top-level `const NAME = <number or string literal>`. Local on purpose:
  // the shared `topConst` hands back the transpiler's "use strict" prologue
  // instead of the value (measured 2373b), and the shared reader is not
  // changed from here.
  const literalConst = (path, name) => {
    const d = findAll(parse(path), (n) => ts.isVariableDeclaration(n) && ts.isSourceFile(n.parent.parent.parent) && n.name.getText() === name)[0];
    const e = d?.initializer;
    if (e && ts.isNumericLiteral(e)) return Number(e.text.replace(/_/g, ''));
    if (e && ts.isStringLiteral(e)) return e.text;
    return undefined;
  };

  // 10a/b: the boot body of main.tsx, driven.
  const MAIN = 'src/main.tsx';
  const boot = findAll(parse(MAIN), (n) => ts.isArrowFunction(n) && ts.isParenthesizedExpression(n.parent)
    && ts.isCallExpression(n.parent.parent) && ts.isVoidExpression(n.parent.parent.parent))[0];
  ok(!!boot, 'stage: the boot body of main.tsx is cut out');
  const bootRun = async (vaultResult) => {
    const steps = [];
    const scope = {
      demoRequested: false,
      // 1902z: one running app per profile — claimed before anything touches storage.
      claimAppInstance: async () => { steps.push('claim'); },
      restoreLocalStorageIfWiped: async () => { steps.push('restore-local'); },
      openDeviceVault: async () => { steps.push('vault'); return vaultResult; },
      restoreIdbIfWiped: async () => { steps.push('restore-idb'); },
      __load: async (spec) => {
        steps.push(`load ${spec}`);
        return spec.endsWith('boot-failure') ? { showVaultFailure: (reason) => steps.push(`failure ${reason}`) } : {};
      },
    };
    const text = boot ? boot.getText().replace(/\bimport\(/g, '__load(') : 'async () => {}';
    await drive(text, scope, { strict: true, name: MAIN }).value();
    return steps;
  };
  const opened = await bootRun({ state: 'open' });
  ok(opened.join(' > ') === 'claim > restore-local > vault > restore-idb > load ./main-app',
    `10a boot order: app lock (1902z) → mirror restore → vault → IndexedDB restore → app (${opened.join(' > ')})`);
  const failed = await bootRun({ state: 'failed', reason: 'header_tampered' });
  ok(failed.includes('failure header_tampered'),
    `10b counter-probe: a failed vault reaches showVaultFailure with its reason (${failed.join(' > ')})`);
  ok(!failed.includes('load ./main-app') && !failed.includes('restore-idb'),
    `10b a failed vault stops the boot before the app loads (${failed.join(' > ')})`);

  // 10c-e: the native mirror.
  const MIRROR = 'src/app/lib/native/storage-mirror.ts';
  const mirrorCode = code(MIRROR);
  ok(!/Storage\.prototype|localStorage\./.test(mirrorCode), '10c the native mirror neither patches Storage nor reads localStorage');

  const init = cut(MIRROR, 'initStorageMirror');
  ok(!!init.node, 'stage: initStorageMirror is cut out');
  const initRun = () => {
    const heard = [];
    const markDirty = () => {};
    const scope = {
      installed: false,
      silenced: false,
      window: {},
      isAppStorageAvailable: () => true,
      isVaultOpen: vaultMod.isVaultOpen,
      onVaultRawChange: (fn) => { heard.push(fn); return () => {}; },
      markDirty,
      setTimeout: () => 0,
      FULL_SWEEP_DELAY_MS: literalConst(MIRROR, 'FULL_SWEEP_DELAY_MS'),
      fullSweep: async () => {},
    };
    drive(init.text, scope, { strict: true, name: MIRROR }).value();
    return { heard, markDirty, installed: scope.installed };
  };
  device();
  const closed = initRun();
  ok(closed.heard.length === 0 && closed.installed === false, `10d without an open vault the mirror stays off (${closed.heard.length} listener(s))`);
  await openDeviceVault();
  const live = initRun();
  ok(live.heard.length === 1 && live.heard[0] === live.markDirty && live.installed === true,
    '10d counter-probe: with an open vault the mirror listens to the raw change (onVaultRawChange(markDirty))');

  // 10e: what the mirror writes is the stored (sealed) form, driven through flush.
  localStorage.setItem('aregoland_identity', 'MARKER-MIRROR-9d1');
  const sealedKey = vaultRawKeys().find((k) => k.startsWith(VAULT_ENTRY_PREFIX));
  const flushCut = cut(MIRROR, 'flush');
  ok(!!flushCut.node && !!sealedKey, 'stage: flush is cut out, a sealed entry is there');
  ok(typeof literalConst(MIRROR, 'MIRROR_PREFIX') === 'string', 'stage: the mirror prefix is read from its file');
  const mirrorScope = {
    ...(await importsFor(MIRROR, ['vaultRawGet', 'VAULT_ENTRY_PREFIX', 'denseToBytes'])),
    MIRROR_PREFIX: literalConst(MIRROR, 'MIRROR_PREFIX'),
  };
  mirrorScope.keyToFile = drive(cut(MIRROR, 'keyToFile').text, mirrorScope, { strict: true, name: MIRROR }).value;
  mirrorScope.storedValueToFile = drive(cut(MIRROR, 'storedValueToFile').text, mirrorScope, { strict: true, name: MIRROR }).value;
  const put = [];
  Object.assign(mirrorScope, {
    flushRunning: null,
    silenced: false,
    dirty: new Set([sealedKey]),
    appStoragePut: async (file, bytes) => { put.push({ file, bytes }); },
    appStorageDelete: async () => {},
  });
  await drive(flushCut.text, mirrorScope, { strict: true, name: MIRROR }).value();
  await settle();
  ok(put.length === 1, `10e counter-probe: the driven flush writes the dirty entry (${put.length} file(s))`);
  const onDisk = put.map((p) => `${p.file}\u0000${new TextDecoder().decode(p.bytes)}`).join('');
  ok(put.length === 1 && !/MARKER-MIRROR|aregoland_identity/.test(onDisk),
    '10e the native mirror mirrors the stored form: neither the value nor the real name reaches the disk');
  closeVaultForTests();
}

console.log(`vault-local: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
