// Check run: the scenario connection.wake-stranger sends its wake-up once
// more when the send got no HTTP answer at all (5962 — the iPhone's POST threw
// a bare „Load failed" seconds after its page reloaded into a new build, and
// the next loop was green), signed afresh each time, after the shared POST
// pauses (4485); a hang and a lasting gap still name themselves with a health
// GET, and the run leaves room for all of it.
//
// Runs as:  node tests/testmode-wake-stranger-retry.smoke.mjs

import { readFileSync } from 'node:fs';

let failed = 0;
function ok(cond, msg) {
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failed++;
}

const src = readFileSync('src/app/lib/testmode/catalog.ts', 'utf8');
const at = src.indexOf("id: 'connection.wake-stranger'");
ok(at >= 0, 'catalog.ts has connection.wake-stranger');
const block = src.slice(at, src.indexOf('\n});\n', at));
const sendAt = block.indexOf('const send = async');
const sendBody = block.slice(sendAt, block.indexOf('\n    };\n', sendAt));
ok(/signData\(/.test(sendBody) && /new Date\(\)\.toISOString\(\)/.test(sendBody), 'each send signs afresh with a new timestamp [core]');
ok(/if \(!\(err instanceof TypeError\)\) throw err;\s*return err;/.test(sendBody), 'only a bare network error comes back for a resend [core]');
ok(/if \(ctrl\.signal\.aborted\) \{\s*throw new Error\(`\/push\/wakeup blieb ohne Antwort/.test(sendBody), 'a hung send still names itself, not resent');
const loopAt = block.indexOf('const sendAnswered = async');
ok(loopAt >= 0, 'the scenario has sendAnswered');
const loop = block.slice(loopAt, block.indexOf('\n    };\n', loopAt));
ok(/if \(r instanceof Response\) return r;/.test(loop), 'an answer of any status counts at once [core]');
ok(/attempt >= POST_RESEND_PAUSES_MS\.length/.test(loop) && /pause\(POST_RESEND_PAUSES_MS\[attempt\], ctx\.signal\)/.test(loop), 'resends follow the shared POST pauses [core]');
ok(/httpProbe\(VIRTUAL_SERVER\)/.test(loop), 'a lasting gap names the health GET');
const step = block.slice(block.indexOf("ctx.step('send'"));
ok((step.slice(0, step.indexOf('});')).match(/(?:await|return) sendAnswered\(\)/g) ?? []).length === 2, 'both sends of the send step go through sendAnswered [core]');
const t = Number(/timeoutMs: (\d+)_000/.exec(block)?.[1] ?? 0) * 1000;
ok(t >= 61_000 + 2 * (1_500 + 4_000) + 15_000 + 5_000, 'the scenario leaves room for the brake wait, the resends and a probe');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
