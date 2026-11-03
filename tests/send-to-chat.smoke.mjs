// 4317 (10.15b) — „An wen senden?": who is offered and how the files reach the
// chosen chat (`src/app/lib/send-targets.ts`, `src/app/lib/chat-file-handoff.ts`).
//
//   1 the chats first, the most recent on top; then the contacts without a chat, by name
//   2 a contact that already has a chat is offered once (also under a further identity)
//   3 the name search narrows the list
//   4 the files handed to a chat are taken by THAT chat, exactly once
//   5 another chat takes nothing; a hand-over left too long is dropped
//
// MUTANT (tests/mutants/tests/send-to-chat.smoke.mjs.patch): the hand-over is
// not cleared when taken → ✗ 4 (a second opening sends the files again).
//
// Lauf: npx tsx tests/send-to-chat.smoke.mjs

globalThis.window = globalThis;
globalThis.CustomEvent = class CustomEvent extends Event { constructor(n, o) { super(n); this.detail = o?.detail; } };
const seen = [];
globalThis.addEventListener ??= () => {};
globalThis.dispatchEvent = (e) => { seen.push(e.type); return true; };

const { buildSendTargets, filterSendTargets, chatIdOfTarget } = await import('../src/app/lib/send-targets.ts');
const { handOffFilesToChat, takeHandedOffFiles, HANDOFF_TTL_MS, CHAT_HANDOFF_EVENT } = await import('../src/app/lib/chat-file-handoff.ts');

let pass = 0, fail = 0;
const expect = (name, actual, wanted) => {
  const a = JSON.stringify(actual), w = JSON.stringify(wanted);
  if (a === w) { pass++; console.log('✓', name); } else { fail++; console.error('✗', name, '\n  wanted', w, '\n  got   ', a); }
};

const chats = [
  { id: 'aaa', name: 'Mama', avatarUrl: '', isGroup: false, roomId: 'r1', sortKey: 10 },
  { id: 'grp', name: 'Klasse 5b', avatarUrl: '', isGroup: true, roomId: 'r2', sortKey: 30 },
  { id: 'idc', name: 'Papa (Verein)', avatarUrl: '', isGroup: false, roomId: 'r3', sortKey: 20, identityId: 'id1', peerId: 'ppp' },
];
const contacts = [
  { deviceId: 'zzz', displayName: 'Zoe' },
  { deviceId: 'aaa', displayName: 'Mama' },
  { deviceId: 'ppp', displayName: 'Papa' },
  { deviceId: 'bbb', displayName: 'Ben' },
];
const list = buildSendTargets(chats, contacts);

// 1
expect('1 order: chats by recency, then contacts by name', list.map((t) => t.name), ['Klasse 5b', 'Papa (Verein)', 'Mama', 'Ben', 'Zoe']);
expect('1 kinds', list.map((t) => t.kind), ['chat', 'chat', 'chat', 'contact', 'contact']);
expect('1 a group is marked', list[0].isGroup, true);

// 2
expect('2 a contact with a chat is offered once', list.filter((t) => t.name.startsWith('Mama')).length, 1);
expect('2 a peer under a further identity is offered once', list.filter((t) => t.name.startsWith('Papa')).length, 1);
expect('2 the chat id of a chat / of a contact', [chatIdOfTarget(list[2]), chatIdOfTarget(list[3])], ['aaa', 'bbb']);

// 3
expect('3 search narrows', filterSendTargets(list, 'pa').map((t) => t.name), ['Papa (Verein)']);
expect('3 search ignores case and blanks', filterSendTargets(list, '  KLASSE ').length, 1);
expect('3 empty search = all', filterSendTargets(list, '').length, list.length);

// 4
const f1 = { name: 'a.jpg' }, f2 = { name: 'b.pdf' };
handOffFilesToChat('aaa', [f1, f2], 1000);
expect('4 the hand-over rings the chats', seen.includes(CHAT_HANDOFF_EVENT), true);
expect('4 the chosen chat takes its files', takeHandedOffFiles('aaa', 1001).map((f) => f.name), ['a.jpg', 'b.pdf']);
expect('4 taken once — a second opening gets nothing', takeHandedOffFiles('aaa', 1002), []);

// 5
handOffFilesToChat('aaa', [f1], 2000);
expect('5 another chat takes nothing', takeHandedOffFiles('bbb', 2001), []);
expect('5 … and the files still wait for theirs', takeHandedOffFiles('aaa', 2002).length, 1);
handOffFilesToChat('aaa', [f1], 3000);
expect('5 too late: dropped', takeHandedOffFiles('aaa', 3000 + HANDOFF_TTL_MS + 1), []);
expect('5 … and gone for good', takeHandedOffFiles('aaa', 3000), []);
handOffFilesToChat('aaa', [], 4000);
expect('5 nothing handed over without files', takeHandedOffFiles('aaa', 4001), []);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
