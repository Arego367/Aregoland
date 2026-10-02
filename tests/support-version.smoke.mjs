// 2729ax / 2789 — the support message names the build it came from.
//
// What must hold (src/app/lib/support-message.ts, `sendSupportMessage`):
//   * on the web (no shell) the version is the bundle's commit alone, the
//     platform „web";
//   * in a shell the version is the shell's version plus the commit,
//     „0.0.48+abc1234", the platform the shell's system;
//   * without a commit (a bundle built outside git, a run without vite's
//     `define`) nothing dangles: the shell's version alone, or empty — never
//     „0.0.48+" or „+abc1234".
// The request is caught at `fetch`; nothing leaves the process.
// Run: npx tsx tests/support-version.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }

let sent = [];
globalThis.fetch = async (url, init) => {
  sent.push({ url: String(url), headers: init?.headers ?? {}, body: JSON.parse(init?.body ?? 'null') });
  return { ok: true, status: 200, json: async () => ({ ticket: 'a'.repeat(32) }) };
};

const { setSessionToken } = await import('../src/app/auth/session-token.ts');
const { sendSupportMessage } = await import('../src/app/lib/support-message.ts');
setSessionToken('token-for-the-check');

let ok = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); ok++; console.log(`✓ ${name}`); }
  catch (e) { fail++; console.error(`✗ ${name} — ${e?.message || e}`); }
}
function eq(a, b, label) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

/** Sends one message and returns what went out as version and platform. */
async function send() {
  sent = [];
  const result = await sendSupportMessage('Hallo', 'de');
  eq(result.ok, true, 'sent');
  eq(sent.length, 1, 'one request');
  eq(sent[0].url.endsWith('/support/message'), true, 'to /support/message');
  return { version: sent[0].body.version, platform: sent[0].body.platform };
}

function shell(version) {
  if (version === null) delete globalThis.__TAURI_INTERNALS__;
  else globalThis.__TAURI_INTERNALS__ = { invoke: async (cmd) => (cmd === 'plugin:app|version' ? version : null) };
}
function commit(hash) {
  if (hash === null) delete globalThis.__GIT_HASH__;
  else globalThis.__GIT_HASH__ = hash;
}

await check('web: the commit alone, platform web', async () => {
  shell(null); commit('abc1234');
  eq(await send(), { version: 'abc1234', platform: 'web' }, 'web');
});

await check('shell: its version plus the commit, platform its system', async () => {
  shell('0.0.48'); commit('abc1234');
  eq(await send(), { version: '0.0.48+abc1234', platform: 'Windows' }, 'shell');
});

await check('no commit: nothing dangles', async () => {
  shell('0.0.48'); commit(null);
  eq(await send(), { version: '0.0.48', platform: 'Windows' }, 'shell without commit');
  shell(null);
  eq(await send(), { version: '', platform: 'web' }, 'web without commit');
});

await check('an empty commit counts as none', async () => {
  shell('0.0.48'); commit('');
  eq(await send(), { version: '0.0.48', platform: 'Windows' }, 'empty commit');
});

shell(null); commit(null);
console.log(`\n${ok} checks passed, ${fail} failed.`);
process.exit(fail ? 1 : 0);
