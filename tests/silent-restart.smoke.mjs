// 5216f — the silent restart onto a staged version (Aras 5216d: „Beides").
//
// A phone app only ever thawed by wake pushes kept its web part for days while
// the new one lay ready (#286). Back after at least an hour in the background,
// with the new version ready, no call running or ringing and no typed text on
// the page, the embedded app restarts onto the new version. Here: the rule
// (`silentRestartDue`) and the typed-text look (`pageHoldsTypedText`).
//
// Runs as:  npx tsx tests/silent-restart.smoke.mjs

globalThis.localStorage ??= {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
  key(i) { return [...this._m.keys()][i] ?? null; },
  get length() { return this._m.size; },
};
globalThis.window ??= globalThis;

const { silentRestartDue, pageHoldsTypedText, SILENT_RESTART_HIDDEN_MS } = await import('../src/app/lib/version-sync.ts');

let failed = false;
const expect = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`}`);
  if (!ok) failed = true;
};

const H = SILENT_RESTART_HIDDEN_MS;
const base = { hiddenMs: H, ready: true, busy: false, typed: false };
expect('ten minutes are 600 000 ms (5548n)', H, 600_000);
expect('an hour away, ready, quiet → restart', silentRestartDue(base), true);
expect('longer away → restart', silentRestartDue({ ...base, hiddenMs: 3 * 86_400_000 }), true);
expect('59 minutes away → no restart', silentRestartDue({ ...base, hiddenMs: H - 60_000 }), false);
expect('never hidden → no restart', silentRestartDue({ ...base, hiddenMs: null }), false);
expect('nothing ready → no restart', silentRestartDue({ ...base, ready: false }), false);
expect('a call runs or rings → no restart', silentRestartDue({ ...base, busy: true }), false);
expect('typed text on the page → no restart', silentRestartDue({ ...base, typed: true }), false);

// A small stand-in document: the fields as querySelectorAll hands them.
const field = (tagName, o = {}) => ({ tagName, type: o.type ?? 'text', value: o.value ?? '', disabled: !!o.disabled, readOnly: !!o.readOnly });
const editable = (attr, text) => ({ getAttribute: () => attr, textContent: text });
const doc = (fields, editables = []) => ({ querySelectorAll: (sel) => (sel === 'input, textarea' ? fields : editables) });

expect('no document → nothing typed', pageHoldsTypedText(undefined), false);
expect('empty fields → nothing typed', pageHoldsTypedText(doc([field('INPUT'), field('TEXTAREA')])), false);
expect('white space only → nothing typed', pageHoldsTypedText(doc([field('TEXTAREA', { value: '  \n' })])), false);
expect('a half-written chat line → typed', pageHoldsTypedText(doc([field('TEXTAREA', { value: 'Hallo Ma' })])), true);
expect('a search field with text → typed', pageHoldsTypedText(doc([field('INPUT', { type: 'search', value: 'Brot' })])), true);
expect('a checkbox or range does not count', pageHoldsTypedText(doc([field('INPUT', { type: 'checkbox', value: 'on' }), field('INPUT', { type: 'range', value: '5' })])), false);
expect('a read-only or disabled field does not count', pageHoldsTypedText(doc([field('INPUT', { value: 'x', readOnly: true }), field('INPUT', { value: 'y', disabled: true })])), false);
expect('an editable element with text → typed', pageHoldsTypedText(doc([], [editable('true', 'Notiz')])), true);
expect('contenteditable="false" does not count', pageHoldsTypedText(doc([], [editable('false', 'Text')])), false);

if (failed) { console.error('silent-restart: FAILED'); process.exit(1); }
console.log('silent-restart: all green');
