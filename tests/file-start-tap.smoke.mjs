// Aufgabe 3522 — a tapped „Neue Datei" opens its chat while the file travels.
//
// Measured on Aras' phone (21.10, Support #106/#107): the tap at 16:31:40, the
// circle file on the line from 16:31:44, complete at 16:32:12 — 32 s after the
// tap. The tap reservation (`noteNotificationTap`) lasts 30 s; redeemed only
// on the FINISHED file it had run out, and the chat never opened. The head of
// the file (`file_start`) names the chat at once — redeeming there opens it.
//
// Gegenproben (rot ohne den Fix):
//   • In file-start-tap.ts the screen check (`screens.includes`) removed →
//     „1:1 not from the Kreis" and „not from another screen" go red.
//   • In file-start-tap.ts the `hidden` condition removed → „hidden" goes red.
//   • In file-start-tap.ts `claimNotificationTapFor` replaced by `true` →
//     „without a tap nothing opens" goes red.
//
//   • In TestModeHost.tsx the closing effect removed → „a chat that opens
//     closes the Testlauf screen" goes red (3522au).
//
// Lauf:  npx tsx tests/file-start-tap.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const { noteNotificationTap, claimNotificationTapFor, dropNotificationTap } = await import("../src/app/lib/notification-target.ts");
const { claimTapOnFileStart, fileStartCategory } = await import("../src/app/lib/file-start-tap.ts");

const realNow = Date.now;
let now = 1_800_000_000_000;
Date.now = () => now;

const base = { chatId: "group-1", isGroup: true, hidden: false, wouldNotify: true, screen: "menschen" };

// ── Aras' timeline ──────────────────────────────────────────────────────────
noteNotificationTap({ screen: "messages" });
now += 4_000; // head arrives 4 s after the tap
ok("head 4 s after the tap opens the chat", claimTapOnFileStart(base) === true);
now += 28_000; // finished 32 s after the tap
ok("the finished file does not redeem a second time", claimNotificationTapFor("group-1") === false);

// Without the head: the same timeline ran out (the bug).
dropNotificationTap();
now = 1_800_000_000_000;
noteNotificationTap({ screen: "messages" });
// 3495be: a coarse tap now waits 180 s (cold start), so 32 s would redeem;
// the lapse itself still holds — past the window nothing is redeemed.
now += 200_000;
ok("redeemed only at the finished file, past the 180 s window is too late", claimNotificationTapFor("group-1") === false);

// ── conditions ──────────────────────────────────────────────────────────────
const fresh = () => { dropNotificationTap(); now += 1_000; noteNotificationTap({ screen: "messages" }); };

dropNotificationTap();
ok("without a tap nothing opens", claimTapOnFileStart(base) === false);

fresh();
ok("no chat on this device: nothing opens", claimTapOnFileStart({ ...base, chatId: null }) === false);
ok("…and the tap is kept for the finished message", claimNotificationTapFor("group-1") === true);

fresh();
ok("hidden conversation: nothing opens", claimTapOnFileStart({ ...base, hidden: true }) === false);

fresh();
ok("a file that would not notify: nothing opens", claimTapOnFileStart({ ...base, wouldNotify: false }) === false);

fresh();
ok("not from another screen", claimTapOnFileStart({ ...base, screen: "calendar" }) === false);

fresh();
ok("1:1 not from the Kreis", claimTapOnFileStart({ ...base, isGroup: false, chatId: "peer-1", screen: "kreis" }) === false);

fresh();
ok("circle from the Kreis", claimTapOnFileStart({ ...base, screen: "kreis" }) === true);

fresh();
ok("1:1 from the start page", claimTapOnFileStart({ ...base, isGroup: false, chatId: "peer-1", screen: "dashboard" }) === true);

dropNotificationTap();
noteNotificationTap({ screen: "chat", chatId: "peer-2" });
ok("an exact tap for another chat is not taken", claimTapOnFileStart({ ...base, isGroup: false, chatId: "peer-1" }) === false);
ok("…but by its own chat", claimTapOnFileStart({ ...base, isGroup: false, chatId: "peer-2" }) === true);

// ── category ────────────────────────────────────────────────────────────────
ok("image falls under messages", fileStartCategory("image/jpeg") === "messages");
ok("voice falls under messages", fileStartCategory("audio/webm") === "messages");
ok("pdf falls under files", fileStartCategory("application/pdf") === "files");
ok("no type falls under files", fileStartCategory(undefined) === "files");

// ── the probe says what became of a tap (3522bc) ────────────────────────────
// P98 could not tell „never reserved" from „the head came too late": every
// step of the reservation is a probe line now.
{
  const seen = [];
  globalThis.window = { dispatchEvent: (e) => { seen.push(e.detail?.outcome); return true; } };
  dropNotificationTap();
  seen.length = 0;
  noteNotificationTap({ screen: "messages" });
  ok("a reservation says „noted\"", seen.at(-1) === "noted");
  ok("a file head on another screen says why it did not redeem",
    claimTapOnFileStart({ ...base, isGroup: false, chatId: "peer-9", screen: "settings" }) === false && seen.at(-1) === "not-here:screen-settings");
  ok("a silent file says so", claimTapOnFileStart({ ...base, wouldNotify: false }) === false && seen.at(-1) === "not-here:silent");
  dropNotificationTap("chat-opened");
  ok("a dropped reservation says why", seen.at(-1) === "dropped:chat-opened");
  seen.length = 0;
  claimTapOnFileStart({ ...base, screen: "settings" });
  ok("without a waiting tap nothing is said", seen.length === 0);
  delete globalThis.window;
}

// ── the test app: the chat a tap opens is not hidden (3522au) ────────────────
// P98 on the Galaxy (23.10): the tap cold-started the test app, its Testlauf
// screen opened over everything, and the chat the file's head opened stood
// beneath it. Read from the source — mounting the host starts a real run.
{
  const { readFileSync } = await import("node:fs");
  const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
  const host = read("src/app/components/testmode/TestModeHost.tsx");
  const app = read("src/app/App.tsx");
  ok("the app hands its screen to the test host", /<TestModeHost [^>]*screen=\{currentScreen\}/.test(app));
  ok("a chat that opens closes the Testlauf screen",
    /if \(screen === "chatConversation"\) setRunScreenOpen\(false\)/.test(host));
  ok("the Testlauf screen does not open at start over a chat the app started in",
    /if \(screenRef\.current !== "chatConversation"\) setRunScreenOpen\(true\)/.test(host));
}

// ── the file notice stands on its own line (3522bg) ─────────────────────────
// P98 on the Galaxy (24.10): a „Neue Datei" posted 3 s before a text's „Neue
// Nachricht" was hidden in the system's bundle of the app's notices — the
// bundle showed only the newest. Each notice now has a group of its own, and
// every kind keeps its own id (none shares a slot).
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/WakeupNotifier.kt", import.meta.url), "utf8");
  ok("every wake notice is posted in a group of its own", /\.setGroup\(GROUP_PREFIX \+ r\.notificationId\)/.test(src));
  const ids = [...src.matchAll(/^\s*"(\w+)" -> Resolved\(Category\.\w+, R\.string\.\w+, (0x[0-9A-Fa-f]+)\)/gm)].map((m) => [m[1], m[2]]);
  const kinds = Object.fromEntries(ids);
  ok(`message and file have ids of their own (${kinds.message}, ${kinds.file})`, kinds.message && kinds.file && kinds.message !== kinds.file);
  ok(`no two kinds share an id (${ids.length} kinds)`, ids.length >= 10 && new Set(ids.map((x) => x[1])).size === ids.length);
}

// ── the app in the background: the file is announced (3522co) ──────────────
// P98 run 2 on the Galaxy: a picture into an app only in the background came
// over a line that still stood — the sender woke nobody, no notice stood, and
// the shell's enrich returned without posting. Now the head announces it, and
// the shell posts a first notice when none stands for that kind.
{
  const { readFileSync } = await import("node:fs");
  const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
  const hooks = read("src/app/hooks/use-p2p-handlers.ts");
  ok("the file's head is announced when the app is not in front (its chat as the tap's target)",
    /const announce = \(chatId: string, hidden: boolean\) => \{\s*if \(appIsVisible\(\) \|\| hidden \|\| !decide\(chatId\)\) return;\s*nativeEnrichWakeup\('file', '', undefined, encodeNotificationTarget\(targetForChat\(chatId\)\)\);/.test(hooks));
  ok("…once per file, in the 1:1 and the circle receive", (hooks.match(/if \(firstHead\) announce\(/g) ?? []).length === 2);
  const kt = read("desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/WakeupNotifier.kt");
  ok("the shell posts a first notice when none stands for the kind",
    /shownSound\[k\] = NotifPrefsStore\.soundsEnabled\(ctx\)\s*fresh = true/.test(kt) && /firstAlert = fresh,/.test(kt));
}

Date.now = realNow;
if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
