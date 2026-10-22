// Check run for the built-in test mode's core (3461e, plan 3461a points 4+5).
//
// Three promises the test devices rest on:
//   * a device runs only the scenarios it has the capabilities for, in
//     category order, minus what the plan switches off;
//   * a red result names the step that failed (or ran out of time) and why;
//   * the loop goes on after a red scenario and after a lost report, and
//     stops when told;
//   * 3550: the round turns — a scenario whose card section a change touched
//     since it last ran (on code loaded after the change) goes first, the
//     rest follow longest-unrun first.
//
// Runs as:  npx tsx tests/testmode-core.smoke.mjs

import { capabilitiesFrom, withPartner } from '../src/app/lib/testmode/capabilities.ts';
import { orderRound, runnableScenarios, sectionTouched } from '../src/app/lib/testmode/scenarios.ts';
import { runScenario, startTestLoop, ERROR_MAX } from '../src/app/lib/testmode/runner.ts';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const probe = (o = {}) => ({
  videoInputs: 0, audioInputs: 0, geolocation: false, webrtc: false,
  wakeWhenClosed: false, systemNotifications: false, ...o,
});

console.log('\n— capabilities come from what was measured —');
{
  const none = capabilitiesFrom(probe());
  ok(none.size === 0, 'nothing measured → no capability');
  const phone = capabilitiesFrom(probe({ videoInputs: 2, audioInputs: 1, geolocation: true, webrtc: true, wakeWhenClosed: true, systemNotifications: true }));
  ok(['camera', 'microphone', 'location', 'calls', 'push', 'notifications'].every((c) => phone.has(c)), 'a phone with everything has all six');
  ok(!capabilitiesFrom(probe({ webrtc: true })).has('calls'), 'peer connection without microphone → no calls');
  ok(!capabilitiesFrom(probe({ audioInputs: 1 })).has('calls'), 'microphone without peer connection → no calls');
}

console.log('\n— a partner scenario needs a second device with a role (3476) —');
{
  const own = new Set(['calls']);
  ok(!withPartner(own, 0).has('partner'), 'no partner on the test server → no partner scenarios (not red)');
  ok(withPartner(own, 1).has('partner') && withPartner(own, 1).has('calls'), 'a partner → partner scenarios run, own capabilities kept');
  ok(withPartner(own, null).has('partner'), 'partner list not fetched → they run, so the fetch error shows red');
  ok(!withPartner(new Set(['partner']), 0).has('partner'), 'a partner gone since the last round → off again');
  ok(!own.has('partner'), 'the measured set is not changed');
}

console.log('\n— a device runs what it can, in category order —');
{
  const noop = async () => {};
  const catalog = [
    { id: 'calls.ring', category: 'calls', needs: ['calls'], steps: [], sections: [], run: noop },
    { id: 'chat.text', category: 'chat', needs: [], steps: [], sections: [], run: noop },
    { id: 'media.photo', category: 'media', needs: ['camera'], steps: [], sections: [], run: noop },
    { id: 'connection.version', category: 'connection', needs: [], steps: [], sections: [], run: noop },
    { id: 'chat.read', category: 'chat', needs: [], steps: [], sections: [], run: noop },
  ];
  const ids = (l) => l.map((s) => s.id).join(',');
  ok(ids(runnableScenarios(catalog, new Set())) === 'connection.version,chat.text,chat.read', 'no capability → only the scenarios without needs, category order, catalog order inside');
  ok(ids(runnableScenarios(catalog, new Set(['calls', 'camera']))) === 'connection.version,chat.text,chat.read,media.photo,calls.ring', 'all capabilities → all, sorted');
  ok(ids(runnableScenarios(catalog, new Set(['camera']), { disabled: ['chat.text'] })) === 'connection.version,chat.read,media.photo', 'the plan switches one off');
}

console.log('\n— a scenario with everyMs runs at most once in that time (3483) —');
{
  const noop = async () => {};
  const catalog = [
    { id: 'connection.form', category: 'connection', needs: [], steps: [], sections: [], everyMs: 3_600_000, run: noop },
    { id: 'chat.text', category: 'chat', needs: [], steps: [], sections: [], run: noop },
  ];
  const ids = (l) => l.map((s) => s.id).join(',');
  const now = 10_000_000;
  const ran = (at) => (id) => at[id];
  ok(ids(runnableScenarios(catalog, new Set(), {}, ran({}), now)) === 'connection.form,chat.text', 'never ran here → it runs');
  ok(ids(runnableScenarios(catalog, new Set(), {}, ran({ 'connection.form': now - 60_000, 'chat.text': now - 60_000 }), now)) === 'chat.text', 'ran a minute ago → left out this round; one without everyMs runs every round [core]');
  ok(ids(runnableScenarios(catalog, new Set(), {}, ran({ 'connection.form': now - 3_600_000 }), now)) === 'connection.form,chat.text', 'its time has passed → it runs again');
}

console.log('\n— a red result says which step and why —');
{
  const green = await runScenario({ id: 'a.ok', category: 'chat', needs: [], async run(ctx) { await ctx.step('one', async () => 1); } }, { role: 'kind' });
  ok(green.ok && green.failedStep === null && green.error === null, 'green: ok, no step, no error');
  const red = await runScenario({
    id: 'a.red', category: 'chat', needs: [],
    async run(ctx) {
      await ctx.step('send', async () => {});
      await ctx.step('partner confirms', async () => { throw new Error('no receipt'); });
    },
  }, { role: 'kind' });
  ok(!red.ok && red.failedStep === 'partner confirms', 'red: the failed step is named');
  ok(red.error === 'no receipt', 'red: the error text is kept');
  const outside = await runScenario({ id: 'a.out', category: 'chat', needs: [], async run(ctx) { await ctx.step('x', async () => {}); throw new Error('after'); } }, { role: 'kind' });
  ok(!outside.ok && outside.failedStep === null, 'a throw between steps names no step');
  let aborted = false;
  const slow = await runScenario({
    id: 'a.slow', category: 'chat', needs: [], timeoutMs: 30,
    async run(ctx) {
      await ctx.step('wait for partner', () => new Promise((r) => { ctx.signal.addEventListener('abort', () => { aborted = true; r(); }); }));
    },
  }, { role: 'kind' });
  ok(!slow.ok && slow.failedStep === 'wait for partner' && /timed out/.test(slow.error), 'time up: red, the hanging step named');
  ok(aborted, 'time up: the scenario is told through its signal');
  const long = await runScenario({ id: 'a.long', category: 'chat', needs: [], async run() { throw new Error('x'.repeat(2000)); } }, { role: 'kind' });
  ok(long.error.length === ERROR_MAX, 'a long error text is cut');
}

console.log('\n— the loop goes on and stops —');
{
  const seen = [];
  let rounds = 0;
  const loop = startTestLoop({
    role: 'freund',
    pauseMs: 0,
    sleep: async () => {},
    scenarios: () => {
      rounds++;
      return [
        { id: 'chat.red', category: 'chat', needs: [], async run() { throw new Error('boom'); } },
        { id: 'chat.green', category: 'chat', needs: [], async run() {} },
      ];
    },
    report: (r) => {
      seen.push(`${r.scenario}:${r.ok}`);
      if (seen.length === 1) throw new Error('report lost');
      if (seen.length >= 5) loop.stop();
    },
  });
  await loop.done;
  ok(seen.slice(0, 4).join(',') === 'chat.red:false,chat.green:true,chat.red:false,chat.green:true', 'a red scenario and a lost report do not stop the loop');
  ok(rounds >= 3 && seen.length === 5, 'the loop starts new rounds and stops when told');
}

console.log('\n— 3550: the turning order —');
{
  const sc = (id, sections) => ({ id, category: 'chat', needs: [], steps: [], sections, run: async () => {} });
  const list = [sc('a', ['2.1']), sc('b', ['4.30']), sc('c', ['6.73', '0.1.104']), sc('d', ['6.91'])];
  const ids = (l) => l.map((s) => s.id).join(',');
  const runs = { a: { at: 100, loadedAt: 50 }, b: { at: 300, loadedAt: 50 }, c: { at: 200, loadedAt: 50 }, d: { at: 400, loadedAt: 50 } };
  const last = (id) => runs[id];
  ok(ids(orderRound(list, {}, last, 1000)) === 'a,c,b,d', 'nothing touched → longest unrun first');
  ok(ids(orderRound(list, {}, (id) => (id === 'd' ? undefined : runs[id]), 1000)) === 'd,a,c,b', 'never run goes before everything run');
  ok(ids(orderRound(list, { '4.30': 500, '6.91': 450 }, last, 1000)) === 'd,b,a,c', 'touched sections jump ahead, the oldest change first');
  ok(ids(orderRound(list, { '6.*': 500 }, last, 1000)) === 'c,d,a,b', 'a whole card lifts all its sections');
  ok(ids(orderRound(list, { '4.30': 500 }, (id) => (id === 'b' ? { at: 600, loadedAt: 550 } : runs[id]), 1000)) === 'a,c,d,b', 'run on code after the change → back down');
  ok(ids(orderRound(list, { '4.30': 500 }, (id) => (id === 'b' ? { at: 600, loadedAt: 50 } : runs[id]), 1000)) === 'b,a,c,d', 'run after the change but on older code → still ahead');
  ok(ids(orderRound(list, { '4.30': 1500 }, last, 1000)) === 'a,c,b,d', 'a change this page does not have yet lifts nothing');
  ok(sectionTouched('6.73', '6.73.2') && !sectionTouched('6.7', '6.73') && sectionTouched('0.*', '0.1.104') && !sectionTouched('6.*', '60.1'), 'section match: exact, below, whole card — never a prefix of a number');
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
