// Smoke for the group's picture and name (2950s, card 11 Circle 11.41).
//
// Aras 2950o: „Gruppe verwalten" is the group's settings — the owner sets a
// group picture and renames the group there, not only behind „Mitglieder".
//
// Holds:
//   (1) WIRE PICTURE — only a small `data:image/{jpeg,png,webp};base64` is
//                      taken; a URL, an SVG, a huge one, junk are not ("" =
//                      removal passes).
//   (2) WIRE NAME    — trimmed, not empty, bounded.
//   (3) RECEIVE      — every place that takes a group picture from the wire
//                      goes through `acceptGroupAvatar`; `meta_updated`
//                      also checks the name.
//   (4) ONE BLOCK    — „Gruppe verwalten" and the group profile render the same
//                      `GroupIdentityEditor`; the old „folgt bald" control is gone
//                      in every language.
//   (5) ONE WAY OUT  — App.tsx hands the same `publishGroupMeta` to both, and it
//                      sends `meta_updated`.
//
// Runs as:  npx tsx tests/group-identity.smoke.mjs

import { readFileSync, readdirSync } from "node:fs";

const { acceptGroupAvatar, acceptGroupName, GROUP_AVATAR_MAX_CHARS } = await import("../src/app/lib/group-avatar.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const src = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

// ── (1) WIRE PICTURE ────────────────────────────────────────────────────────
{
  const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJ==";
  ok(acceptGroupAvatar(jpeg) === jpeg, "(1) a small JPEG data URL is taken");
  ok(acceptGroupAvatar("data:image/png;base64,iVBORw0KGgo=") !== undefined, "(1) PNG is taken");
  ok(acceptGroupAvatar("data:image/webp;base64,UklGRg==") !== undefined, "(1) WEBP is taken");
  ok(acceptGroupAvatar("") === "", "(1) the empty string is the removal");
  ok(acceptGroupAvatar("https://evil.example/p.jpg") === undefined, "(1) no remote URL (IP leak)");
  ok(acceptGroupAvatar("//evil.example/p.jpg") === undefined, "(1) no protocol-relative URL");
  ok(acceptGroupAvatar("blob:https://x/abc") === undefined, "(1) no blob: from another device");
  ok(acceptGroupAvatar("data:image/svg+xml;base64,PHN2Zz4=") === undefined, "(1) no SVG");
  ok(acceptGroupAvatar("data:text/html;base64,PGI+") === undefined, "(1) no other data type");
  ok(acceptGroupAvatar("data:image/jpeg;base64,abc\" onerror=\"x") === undefined, "(1) no junk after the data");
  ok(acceptGroupAvatar("data:image/jpeg;base64," + "A".repeat(GROUP_AVATAR_MAX_CHARS)) === undefined, "(1) not above the size bound");
  ok(acceptGroupAvatar(undefined) === undefined && acceptGroupAvatar(42) === undefined && acceptGroupAvatar({}) === undefined, "(1) no non-string");
}

// ── (2) WIRE NAME ───────────────────────────────────────────────────────────
{
  ok(acceptGroupName("  Familie  ") === "Familie", "(2) trimmed");
  ok(acceptGroupName("   ") === undefined && acceptGroupName("") === undefined, "(2) empty is no name");
  ok(acceptGroupName(7) === undefined, "(2) non-string is no name");
  ok(acceptGroupName("x".repeat(80)) === "x".repeat(80), "(2) a longer name from an invitation stays whole");
  ok(acceptGroupName("x".repeat(5000)) === undefined, "(2) an absurd one is refused");
}

// ── (3) RECEIVE ─────────────────────────────────────────────────────────────
{
  const handlers = src("../src/app/hooks/use-p2p-handlers.ts");
  const raw = handlers.match(/(?<!acceptGroupAvatar\()(msg|evt)\.groupMeta\??\.avatar/g) ?? [];
  ok(raw.length === 0, `(3) no wire picture read past acceptGroupAvatar in use-p2p-handlers.ts (${raw.length} left)`);
  const metaAt = handlers.indexOf("evt.action === 'meta_updated' && evt.groupMeta");
  const metaBranch = handlers.slice(metaAt, metaAt + 2000);
  ok(metaAt > 0 && metaBranch.includes("acceptGroupName(evt.groupMeta.name)"), "(3) meta_updated checks the name");
  ok(metaBranch.includes("if (!senderPrivileged) return notYetFiled"), "(3) meta_updated stays owner-only");
  const invite = src("../src/app/lib/group-invitation-apply.ts");
  ok(!/[^(]inv\.avatar/.test(invite.replace(/acceptGroupAvatar\(inv\.avatar\)/g, "")), "(3) the invitation's picture goes through acceptGroupAvatar");
}

// ── (4) ONE BLOCK ───────────────────────────────────────────────────────────
{
  const kreis = src("../src/app/components/KreisScreen.tsx");
  const sheetAt = kreis.indexOf("function GroupAreaManagerSheet(");
  const sheet = kreis.slice(sheetAt, kreis.indexOf("function GroupAreaRow(", sheetAt));
  ok(/<GroupIdentityEditor groupId=\{group\.id\} canEdit=\{iAmOwner && !membershipEnded\}/.test(sheet), "(4) „Gruppe verwalten“ carries picture and name, owner-gated");
  ok(sheet.includes("groupOwnership(group.id, identity.deviceId)"), "(4) the sheet asks the same owner question");
  ok(sheet.indexOf("<GroupIdentityEditor") < sheet.indexOf("onAction={onOpenMembers}"), "(4) picture and name stand above the members row");
  const profile = src("../src/app/components/GroupProfileScreen.tsx");
  ok(profile.includes("<GroupIdentityEditor groupId={groupId} canEdit={iAmOwner && !membershipEnded}"), "(4) the profile renders the same block");
  ok(!profile.includes("avatarSoon"), "(4) the dead „folgt bald“ control is gone");
  const editor = src("../src/app/components/GroupIdentityEditor.tsx");
  ok(editor.includes("makeGroupAvatar(file)") && editor.includes('accept="image/*"'), "(4) the picture is picked and re-encoded on the device");
  const dir = new URL("../src/i18n/locales/", import.meta.url);
  const left = readdirSync(dir).filter((f) => f.endsWith(".json") && readFileSync(new URL(f, dir), "utf8").includes('"avatarSoon"'));
  ok(left.length === 0, `(4) „avatarSoon“ gone in all languages (left: ${left.join(", ")})`);
  const de = JSON.parse(readFileSync(new URL("de.json", dir), "utf8")).groupProfile;
  ok(de.avatarChange && de.avatarRemove && de.avatarUnreadable && de.renameAria, "(4) the new texts stand in de");
}

// ── (5) ONE WAY OUT ─────────────────────────────────────────────────────────
{
  const app = src("../src/app/App.tsx");
  ok(app.includes("onMetaUpdated={publishGroupMeta}") && app.includes("onGroupMetaUpdated={publishGroupMeta}"), "(5) profile and Kreis share publishGroupMeta");
  const at = app.indexOf("const publishGroupMeta = useCallback(");
  ok(at > 0 && app.slice(at, at + 900).includes("action: 'meta_updated'"), "(5) publishGroupMeta sends meta_updated");
}

console.log(`group-identity: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
