// 5961: a new custom role must not vanish from the stored role list.
//
// THE FAULT (6:P198 run of 5921). The founder created „Sperrer“; afterwards
// neither his nor the member's device offered it under „Wer soll die Meldung
// sehen?“ — the list is `space.customRoles`, so the stored role list had lost
// it. The role settings signed the matrix (an await) and then wrote the house
// they had built BEFORE the signing over the stored one: a second matrix
// change in flight, or a house sync stored meanwhile, was overwritten, and the
// slower of two role changes wrote its old role list back.
//
// This run drives `src/app/lib/role-matrix-save.ts` against an in-memory store
// with signings that end in a chosen order, and checks that SpacesScreen saves
// matrix changes only through it.
//
// MUTANT: section 6 runs the old order (sign, then write the pre-signing
// house) through the same interleaving and must lose the role — so this run
// tells the old order from the new.
import { readFileSync } from "node:fs";
import { writeRoleMatrixEdit, shareSignedRoleMatrix } from "../src/app/lib/role-matrix-save.ts";

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log("  ok  " + msg); else { failed++; console.log("  RED " + msg); } };

// ── an in-memory house store with controllable signing ──────────────────────
function makeWorld() {
  const store = new Map();
  let clock = 100;
  const writes = [];
  const pending = [];
  const names = (s) => (s.customRoles ?? []).map((r) => r.name).sort().join("|");
  const deps = (admin) => ({
    load: (id) => (store.has(id) ? structuredClone(store.get(id)) : null),
    write: (s, gossip) => { if (!store.has(s.id)) return false; store.set(s.id, structuredClone(s)); writes.push({ gossip, roles: names(s) }); return true; },
    // Signing ends only when the run says so (`release`), like a core call
    // with an account-key touch.
    sign: (s) => new Promise((resolve) => {
      const signedOver = { roles: names(s), admin: admin ?? s.roleMatrix?.admin ?? [] };
      pending.push(() => resolve({ updated_at: ++clock, ...signedOver }));
    }),
    fits: (s) => s.roleMatrix.roles === names(s),
  });
  const release = async (i = 0) => { const [fn] = pending.splice(i, 1); if (fn) fn(); await new Promise((r) => setTimeout(r, 0)); };
  const house = () => store.get("h1");
  store.set("h1", { id: "h1", customRoles: [{ name: "Helfer" }], members: ["A", "B"], roleMatrix: { updated_at: 1, roles: "Helfer", admin: [] } });
  return { store, deps, release, house, writes, pending, names };
}
const addRole = (name) => (fresh) => ({ ...fresh, customRoles: [...(fresh.customRoles ?? []), { name }] });

// ── 1. the new role is stored at once, before any signing ends ──────────────
{
  console.log("1. stored at once");
  const w = makeWorld();
  const written = writeRoleMatrixEdit("h1", addRole("Sperrer"), w.deps());
  ok(written && w.names(w.house()) === "Helfer|Sperrer", "the role is in the stored list before the signing ends");
  ok(w.writes.length === 1 && w.writes[0].gossip === false, "that first write is local only");
  const done = shareSignedRoleMatrix("h1", w.deps(), { edited: true });
  await w.release();
  ok((await done) === "signed", "signed");
  ok(w.house().roleMatrix.roles === "Helfer|Sperrer", "the grant covers the new role");
  ok(w.writes.at(-1).gossip === true, "the signed state goes out");
}

// ── 2. two role creations in flight, the first signing ends LAST ────────────
{
  console.log("2. two creations, slower one last");
  const w = makeWorld();
  writeRoleMatrixEdit("h1", addRole("Sperrer"), w.deps());
  const a = shareSignedRoleMatrix("h1", w.deps(), { edited: true });
  writeRoleMatrixEdit("h1", addRole("Leser"), w.deps());
  const b = shareSignedRoleMatrix("h1", w.deps(), { edited: true });
  await w.release(1); // the second signing ends first
  await w.release(0); // the first ends later: signed over the old list → signs again
  await w.release(0);
  await Promise.all([a, b]);
  ok(w.names(w.house()) === "Helfer|Leser|Sperrer", "both new roles stay stored");
  ok(w.house().roleMatrix.roles === "Helfer|Leser|Sperrer", "the stored grant covers both");
}

// ── 3. a house sync stored during the signing is kept ───────────────────────
{
  console.log("3. sync during signing");
  const w = makeWorld();
  writeRoleMatrixEdit("h1", addRole("Sperrer"), w.deps());
  const a = shareSignedRoleMatrix("h1", w.deps(), { edited: true });
  w.store.set("h1", { ...w.house(), members: ["A", "B", "C"] }); // the inbox listener
  await w.release();
  await a;
  ok(w.house().members.length === 3, "the member the sync brought stays");
  ok(w.names(w.house()) === "Helfer|Sperrer", "and the role stays");
}

// ── 4. the admin switch while a role creation signs ─────────────────────────
{
  console.log("4. admin switch during a role creation");
  const w = makeWorld();
  writeRoleMatrixEdit("h1", addRole("Sperrer"), w.deps());
  const a = shareSignedRoleMatrix("h1", w.deps(), { edited: true });
  const b = shareSignedRoleMatrix("h1", w.deps(["moderateBlocks"]), { edited: false });
  await w.release(1); // admin grant first (covers Sperrer: signed over the stored house)
  await w.release(0); // role grant: another grant was attached meanwhile → signs again
  await w.release(0);
  await Promise.all([a, b]);
  ok(w.names(w.house()) === "Helfer|Sperrer", "the role stays");
  ok(w.house().roleMatrix.admin.includes("moderateBlocks"), "the admin switch stays");
}

// ── 5. this device may not sign: stored and sent unsigned ───────────────────
{
  console.log("5. unsigned");
  const w = makeWorld();
  const deps = { ...w.deps(), sign: async () => null };
  writeRoleMatrixEdit("h1", addRole("Sperrer"), deps);
  ok((await shareSignedRoleMatrix("h1", deps, { edited: true })) === "unsigned", "answers unsigned");
  ok(w.names(w.house()) === "Helfer|Sperrer" && w.writes.at(-1).gossip === true, "the role stays and goes out");
  ok((await shareSignedRoleMatrix("h1", deps, { edited: false })) === "unsigned" && w.writes.length === 2, "an admin switch writes nothing unsigned");
  const thrower = { ...w.deps(), sign: async () => { throw new Error("no key"); } };
  ok((await shareSignedRoleMatrix("h1", thrower, { edited: true })) === "unsigned", "a failing signing counts as unsigned");
  w.store.delete("h1");
  ok((await shareSignedRoleMatrix("h1", deps, { edited: true })) === "gone", "a house no longer stored is not brought back");
  ok(writeRoleMatrixEdit("h1", addRole("X"), deps) === null && !w.store.has("h1"), "nor by the local write");
}

// ── 6. MUTANT: the old order loses the role ─────────────────────────────────
{
  console.log("6. old order (must lose the role)");
  const w = makeWorld();
  const d = w.deps();
  const oldSave = (updated) => d.sign(updated).then((g) => d.write(g ? { ...updated, roleMatrix: g } : updated, true));
  const snapshot = w.house(); // selectedSpace at the tap
  const a = oldSave(addRole("Sperrer")(snapshot));
  const b = d.sign(snapshot).then((g) => d.write({ ...snapshot, roleMatrix: g }, true)); // admin switch, same snapshot
  await w.release(0);
  await w.release(0);
  await Promise.all([a, b]);
  ok(w.names(w.house()) === "Helfer", "the old order drops „Sperrer“ (this run tells them apart)");
}

// ── 7. SpacesScreen saves matrix changes only through role-matrix-save ──────
{
  console.log("7. wiring");
  const src = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
  ok(src.includes("from \"@/app/lib/role-matrix-save\""), "SpacesScreen imports role-matrix-save");
  ok(!/\.then\(\s*grant\s*=>/.test(src), "no grant is written from a `.then` after the signing");
  const calls = [...src.matchAll(/signSpaceRoleMatrix\(/g)].length;
  // maintainRoleMatrix (re-reads and attaches only a fitting grant) and the
  // one `sign` handed to role-matrix-save.
  ok(calls === 2, `signSpaceRoleMatrix called in two places (found ${calls})`);
  ok(/shareSignedRoleMatrix\(/.test(src) && /writeRoleMatrixEdit\(/.test(src), "role edits and the admin switch go through it");
}

if (failed) { console.log(`\nrole-matrix-save: ${failed} RED`); process.exit(1); }
console.log("\nrole-matrix-save: all green");
