// 4873 — the extension's stand-in for `app-core.ts`
// (`extension/src/stand-ins/app-core.ts`) against the core's vectors
// (native/shared/generated/vectors/account-mesh-pieces.json).
//
// Since 4092a `device-sync-mesh.ts` asks the core (card 2, part `sync`) for a
// frame's pieces and their reassembly; the extension carries no core and
// answers `pieces`, `piece` and `dropPieces` with its own TS copy of
// `core/src/transport/sync/mesh.rs`. The core is held to the same file
// (`core/tests/vectors_account_mesh_pieces.rs`); this run holds the stand-in to
// it the same way, so a rule the core changes cannot drift past the extension.
//
//   1 every frame is cut into the vectors' pieces (count, UTF-16 length,
//     SHA-256 under the vectors' frame id); a short one goes whole (null)
//   2 every received text goes up — whole, reassembled, or not at all — as the
//     vectors say, step by step, with their clock (repeats, guards, 32 frames
//     at most, 60 s staleness, teardown, two links, over-long texts)
//   3 a big frame cut and received back in reverse gives the vectors' lengths
//
// MUTANT (tests/mutants/tests/extension-mesh-pieces.smoke.mjs.patch): the
// stand-in counts a half frame as stale already AT 60 s, not past it → ✗ 2
// (the piece that lands at exactly 60,000 ms no longer finishes its frame).
//
// Lauf: npx tsx tests/extension-mesh-pieces.smoke.mjs

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const v = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/account-mesh-pieces.json', import.meta.url), 'utf8'));
const standIn = await import('../extension/src/stand-ins/app-core.ts');
const { CoreCard, queryCard, actCard } = standIn;

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
/** The writer's record of a text: itself, or its UTF-16 length and SHA-256 when long. */
const short = (s) => (s.length > 200 ? { len: s.length, sha256: sha(s) } : s);
const frameOf = (r) => r.unit.repeat(r.count);
const room = (link) => `dsrtc:room-${link}`;
const pieces = (raw, id) => queryCard(CoreCard.Account, { sync: { q: 'pieces', raw, id } });
/** `receiveFrame`: what goes up. */
const receive = (r, data) => {
  const got = actCard(CoreCard.Account, { sync: { op: 'piece', room: r, data } });
  if (got && typeof got.frame === 'string') return [got.frame];
  return got === null ? [data] : [];
};

let clock = 0;
const realNow = Date.now;
Date.now = () => clock;
try {
  for (const s of v.splits) {
    const raw = frameOf(s.recipe);
    const label = `${s.recipe.count}×${JSON.stringify(s.recipe.unit).slice(0, 24)}`;
    if (s.sent[0].whole) {
      ok(`1 ${label} goes whole`, pieces(raw, 'any') === null);
      continue;
    }
    const id = s.sent[0].head.slice(10, 46);
    const got = pieces(raw, id) ?? [];
    ok(`1 ${label} in ${s.sent.length} pieces`, got.length === s.sent.length);
    s.sent.forEach((w, i) => ok(`1 ${label} piece ${i}: length and bytes`, got[i]?.length === w.len && sha(got[i] ?? '') === w.sha256));
  }

  ok(`2 the vectors hold more than 60 steps (${v.steps.length})`, v.steps.length > 60);
  v.steps.forEach((step, i) => {
    const at = `step ${i} ${step.op}${step.link ? ` ${step.link}` : ''}`;
    let up;
    if (step.op === 'recv') {
      let data = step.data;
      if (typeof data !== 'string') {
        // The long texts of the writer: a piece of `y`s, rebuilt as the core's test does.
        const id = data.len === 48_289 ? 'f5' : 'f6';
        const shell = `{"__dsc":"${id}","i":0,"n":1,"d":""}`.length;
        const t = `{"__dsc":"${id}","i":0,"n":1,"d":"${'y'.repeat(data.len - shell)}"}`;
        ok(`${at}: the long text rebuilt`, sha(t) === data.sha256);
        data = t;
      }
      up = receive(room(step.link), data);
    } else if (step.op === 'wait') {
      clock += step.ms;
      up = [];
    } else if (step.op === 'teardown') {
      actCard(CoreCard.Account, { sync: { op: 'dropPieces', room: room(step.link) } });
      up = [];
    } else if (step.op === 'recvBig') {
      const ps = pieces(frameOf(step.recipe), '00000000-0000-4000-8000-000000000000') ?? [];
      const out = [];
      for (const p of [...ps].reverse()) out.push(...receive(room(step.link), p));
      // The frame id is a random draw of the writer's: lengths only.
      ok(`3 ${at}: lengths ${step.up.map((u) => u.len).join(',')}`, JSON.stringify(out.map((s) => s.length)) === JSON.stringify(step.up.map((u) => u.len)));
      return;
    } else {
      ok(`${at}: known op`, false);
      return;
    }
    ok(`2 ${at}: clock ${step.at}`, clock === step.at);
    ok(`2 ${at}: ${step.up.length} up`, JSON.stringify(up.map(short)) === JSON.stringify(step.up));
  });
} finally {
  Date.now = realNow;
}

console.log(failed ? `\n${failed} failed` : '\nextension-mesh-pieces: all green');
process.exit(failed ? 1 : 0);
