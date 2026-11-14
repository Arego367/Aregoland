// Smoke for „Neu" in the Kreis (3454, card 11.51).
//
// Covered:
//   1) A member's content notes its place and area once; opening hands it over
//      and clears it; a removed place drops out.
//   2) While the person looks at that place (window open, app in front) the
//      news is not stored but announced live; in the background it is stored.
//   3) The receiving door counts only a stand that changed what lies here —
//      a resend writing the same bytes counts as nothing.
//   4) The notification line: one place = its name, what is new, and a tap
//      into that group; several = „Neues im Kreis" with the names and the
//      list; preview „none" = generic words, the target stays.
//   5) A tapped coarse „Neues im Kreis" is redeemed by the first news within
//      the window: the app gets the target of that group.
//   6) The target survives the transport (decode) with group or kids.
//
// Runs as:  npx tsx tests/kreis-news.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const bus = new EventTarget();
globalThis.window = globalThis;
globalThis.addEventListener = bus.addEventListener.bind(bus);
globalThis.removeEventListener = bus.removeEventListener.bind(bus);
globalThis.dispatchEvent = bus.dispatchEvent.bind(bus);
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
let visibility = "visible";
globalThis.document = {
  addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; },
  documentElement: { style: {} }, body: {},
  get visibilityState() { return visibility; },
  hasFocus: () => visibility === "visible",
};
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// 3642x: card 11 runs in the core's cards module (card 0.134.5) — load it once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { default: i18n } = await import("../src/i18n/i18n.ts");
await i18n.changeLanguage("de");
const news = await import("../src/app/lib/kreis-news.ts");
const notice = await import("../src/app/lib/kreis-news-notice.ts");
const target = { ...(await import("../src/app/lib/notification-target.ts")), ...(await import("../src/app/lib/notification-tap.ts")) };
const groups = await import("../src/app/lib/menschen-group-members.ts");

const FSK_KEY_NAME = "aregoland_fsk";
let failed = false;
const expect = (label, actual, want) => {
  const a = JSON.stringify(actual), e = JSON.stringify(want);
  if (a === e) console.log(`OK ${label}`);
  else { console.error(`X  ${label}\n   want: ${e}\n   got:  ${a}`); failed = true; }
};

console.log("── 1) note, take, prune ──");
{
  news.noteKreisNews("g1", "moments", 1000);
  news.noteKreisNews("g1", "moments", 2000);
  news.noteKreisNews("g1", "pinboard", 3000);
  news.noteKreisNews("kids", "pocketMoney", 4000);
  expect("one entry per place, each area once", news.loadKreisNews().g1, { at: 3000, areas: ["moments", "pinboard"] });
  expect("newest place first", news.kreisNewsKeys(), ["kids", "g1"]);
  expect("opening hands the areas over", news.takeKreisNews("g1"), ["moments", "pinboard"]);
  expect("…and clears them", news.loadKreisNews().g1, undefined);
  news.noteKreisNews("gone", "polls");
  news.pruneKreisNews(new Set(["kids"]));
  expect("a removed group drops out", news.kreisNewsKeys(), ["kids"]);
  news.takeKreisNews("kids");
}

console.log("── 2) looking at it ──");
{
  const live = [];
  const onLive = (e) => live.push(e.detail);
  addEventListener(news.KREIS_NEWS_LIVE_EVENT, onLive);
  news.setKreisNewsViewing("g2");
  expect("open and in front: not stored", news.noteKreisNews("g2", "polls"), false);
  expect("…announced live", live, [{ key: "g2", area: "polls" }]);
  expect("another place is still stored", news.noteKreisNews("g3", "costs"), true);
  visibility = "hidden";
  expect("window open, app in the background: stored", news.noteKreisNews("g2", "polls"), true);
  visibility = "visible";
  news.setKreisNewsViewing(null);
  removeEventListener(news.KREIS_NEWS_LIVE_EVENT, onLive);
  news.takeKreisNews("g2");
  news.takeKreisNews("g3");
}

console.log("── 3) only a changed stand counts ──");
{
  localStorage.setItem("aregoland_pinboard", "[1]");
  expect("same bytes written again: unchanged",
    news.storesChangedBy(["aregoland_pinboard"], () => { localStorage.setItem("aregoland_pinboard", "[1]"); return true; }),
    { result: true, changed: false });
  expect("new bytes: changed",
    news.storesChangedBy(["aregoland_pinboard", "aregoland_polls"], () => { localStorage.setItem("aregoland_polls", "[2]"); return true; }),
    { result: true, changed: true });
}

console.log("── 4) the notification line ──");
{
  groups.saveGroupMeta({ id: "fam", name: "Familie", createdAt: new Date().toISOString() });
  groups.saveGroupMeta({ id: "fr", name: "Freunde", createdAt: new Date().toISOString() });
  news.noteKreisNews("fam", "moments", 1000);
  news.noteKreisNews("fam", "pinboard", 1001);
  // Default preview „none" (and every account below FSK 18): the words stay
  // generic, as a group chat's do — the tap still opens the group (1336).
  const quiet = notice.kreisNewsNotice();
  expect("preview none: generic words", [quiet.title, quiet.body], ["Neues im Kreis", undefined]);
  expect("…target still the group", quiet.target, { screen: "kreis", groupId: "fam" });
  localStorage.setItem(FSK_KEY_NAME, JSON.stringify({ level: 18 }));
  localStorage.setItem("aregoland_notif_content", JSON.stringify({ chat_preview: "sender" }));
  const one = notice.kreisNewsNotice();
  expect("one place: its name", one.title, "Familie");
  expect("…what is new", one.body, "Neu: Momente, Pinnwand");
  expect("…the tap opens the group", one.target, { screen: "kreis", groupId: "fam" });
  news.noteKreisNews("fr", "polls", 2000);
  const two = notice.kreisNewsNotice();
  expect("several: generic title", two.title, "Neues im Kreis");
  expect("…the names, newest first", two.body, "Freunde, Familie");
  expect("…the tap opens the list", two.target, { screen: "kreis" });
  news.takeKreisNews("fr");
  news.takeKreisNews("fam");
  news.noteKreisNews("kids", "rewards");
  expect("children window: its title and target", [notice.kreisNewsNotice().title, notice.kreisNewsNotice().target], ["Kinder", { screen: "kreis", kids: true }]);
  news.takeKreisNews("kids");
}

console.log("── 5) a coarse tap is redeemed by the first news ──");
{
  const got = [];
  const onTarget = (e) => got.push(e.detail);
  target.onNotificationTarget((t) => got.push(t));
  removeEventListener(target.NOTIFICATION_TARGET_EVENT, onTarget);
  target.noteNotificationTap({ screen: "kreis" });
  await notice.noteAndAnnounceKreisNews("fam", "moments");
  expect("the news opens its group", got.at(-1), { screen: "kreis", groupId: "fam" });
  const n = got.length;
  await notice.noteAndAnnounceKreisNews("fr", "moments");
  expect("…once", got.length, n);
  target.noteNotificationTap({ screen: "kreis" });
  expect("an expired tap does not", target.claimCircleTap(Date.now() + 60_000), false);
  target.noteNotificationTap({ screen: "kreis", groupId: "fam" });
  expect("an exact tap leaves nothing to redeem", target.claimCircleTap(), false);
}

console.log("── 6) transport ──");
{
  const dec = (t) => target.decodeNotificationTarget(JSON.parse(target.encodeNotificationTarget(t)));
  expect("group", dec({ screen: "kreis", groupId: "fam" }), { screen: "kreis", groupId: "fam" });
  expect("kids", dec({ screen: "kreis", kids: true }), { screen: "kreis", kids: true });
  expect("coarse", dec({ screen: "kreis" }), { screen: "kreis" });
  expect("kids must be true, not a string", target.decodeNotificationTarget({ screen: "kreis", kids: "yes" }), { screen: "kreis" });
}

if (failed) { console.error("\nkreis-news smoke: RED"); process.exit(1); }
console.log("\nkreis-news smoke: green");
process.exit(0);
