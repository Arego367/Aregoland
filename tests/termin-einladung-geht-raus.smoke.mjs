// The appointment reaches whoever is invited (1389 — P16, P14, S15).
//
// THE FINDING, measured in the running browser: Kreis -> group card -> „+ Termin",
// deselect „Ich selbst", the child stays, create. `aregoland-send-calendar-invite`
// fired NOT ONCE. New appointments carry „Privat" on by default (484), and
// „Privat" without a release list meant „stays on this device" — so an
// appointment with a child on it reached nobody, while the detail view said
// „Ausstehend" beside the child's name. Silently broken, and „Ausstehend" was a
// false statement on top of it.
//
// WHAT ARAS MEANT by the switch (step 1389d, his words): „Ich habe Pilates. Ein
// Kontakt sendet mir ein Termin und passt genau an die Zeit … dann sieht er nur
// ‚belegt' wenn es privat ist". The switch regulates the CONTENT, never the
// delivery. So: whoever is invited gets the appointment, and the release list
// decides per recipient whether title and place travel with it.
//
// WHAT THIS RUN HOLDS, in three pieces:
//
//  A. THE DECISION. `inviteTargets` is the ONE place that says who an
//     appointment's invitation goes to. It stood twice in the screen, and both
//     copies read the shield as „send nothing".
//  B. THE FORM CANNOT WITHHOLD ANY MORE. `shieldWhitelist` gives a shielded
//     appointment with invitees a list — the state that swallowed the delivery
//     is unreachable from the form, and the shield still holds the CONTENT.
//  C. THE STOCK STAYS PUT AND SAYS SO (**S15**, **P14**). An appointment saved
//     in the old state does not fly off by itself; where „Ausstehend" stood,
//     the detail view says that nothing was ever sent and what resolves it.
//
// NOT COVERED, NAMED: `CalendarScreen` is a React screen and not importable
// here. The save paths are DRIVEN (`addOrUpdateEvent` cut out of the screen and
// run: plain save, series „one" and „future"); the form and the detail view are
// held by a SOURCE check on the comment-stripped text. The wire is not driven — the
// way there and back is `termin-haltbarkeit` and `termin-antwort-leitung`, the
// target set is `termin-mensch`.
//
// COUNTER-PROBE — each mutant alone, measured on this build, Node v22.22.1:
//
//   healed                                                        0 failures
//   M1 `inviteTargets` returns [] for every shielded appointment   A 2 · B 1 · C 1 RED
//   M2 `shieldWhitelist` hands `current` through unchanged         A 2 · B 2 · C 1 RED
//   M3 `shieldWithheldDelivery` always false                       C 2 RED
//   M4 the main save path builds its target list itself again      A 1 RED
//   M5 the detail view prints the rsvp word for the stock too      C 1 RED
//   M6 `if (forEvent.id) return;` in `notifyInvitees` (series saves
//      send nothing)                                               A 2 RED (2373b)
//
// Runs as:  npx tsx tests/termin-einladung-geht-raus.smoke.mjs

import { readFileSync } from "node:fs";
import { cut, drive, importsFor, stripText, ts } from "./harness/source-reader.mjs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

const invitations = await import("../src/app/lib/calendar-invitations.ts");

const fails = { A: 0, B: 0, C: 0 };
let half = "A";
function ok(cond, msg) {
  if (!cond) { console.error(`FAIL [${half}]:`, msg); fails[half]++; } else console.log(`ok [${half}]:`, msg);
}

const ICH = "dev-ich";
const KIND = "dev-kind";
const OMA = "dev-oma";
const lade = (ids) => ids.map((id) => ({ deviceId: id, displayName: id, status: "pending" }));

// ── A. Who gets the appointment ──────────────────────────────────────────────
half = "A";
{
  // Genau der Termin aus dem Deckblatt: aus dem Zuweisungs-Blatt heraus
  // angelegt, „Ich selbst" abgewählt, das Kind bleibt — und der Schalter steht
  // auf AN, weil neue Termine so anfangen (484).
  const liste = invitations.shieldWhitelist(true, [KIND], undefined);
  const gruppenTermin = {
    id: "ev-1389", title: "Zahnarzt", date: "2026-10-01", startTime: "10:00", duration: "60",
    organizerDeviceId: ICH, organizerAttending: false,
    shielded: true, shieldedRecipients: liste, invitees: lade([KIND]),
  };
  const ziele = invitations.inviteTargets(gruppenTermin, ICH);
  ok(ziele.includes(KIND), `the group appointment reaches the child (${JSON.stringify(ziele)})`);
  ok(ziele.length === 1, "and only the child — I am not my own invitee");

  const offen = invitations.inviteTargets(
    { shielded: false, invitees: lade([KIND, OMA]) }, ICH);
  ok(offen.length === 2, "an unshielded appointment reaches everyone invited, as before");

  ok(invitations.inviteTargets({ invitees: lade([ICH]) }, ICH).length === 0,
    "counter-probe: an appointment with nobody but me on it sends nothing");
}

// ── B. The shield holds the CONTENT, not the delivery ────────────────────────
half = "B";
{
  ok(JSON.stringify(invitations.shieldWhitelist(true, [KIND, OMA], undefined)) === JSON.stringify([KIND, OMA]),
    "a shielded appointment with invitees releases all of them by default");
  ok(invitations.shieldWhitelist(true, [KIND, OMA], undefined) !== undefined,
    "so the state that swallowed the delivery is unreachable from the form");
  ok(JSON.stringify(invitations.shieldWhitelist(true, [KIND, OMA], [KIND])) === JSON.stringify([KIND]),
    "an own selection is kept as it is");
  ok(JSON.stringify(invitations.shieldWhitelist(true, [KIND, OMA], [])) === JSON.stringify([]),
    "the empty one included — nobody released is a decision, not an absence");
  ok(invitations.shieldWhitelist(false, [KIND], [KIND]) === undefined,
    "an unshielded appointment carries no list (no stale whitelist hanging on it)");
  ok(invitations.shieldWhitelist(true, [], undefined) === undefined,
    "without invitees there is nothing to release");

  // Und das ist der Schutz, den der Schalter meint: wer nicht freigegeben ist,
  // bekommt den Termin trotzdem — als blosses Zeitfenster.
  const ev = {
    id: "ev-1389b", title: "Pilates", date: "2026-10-01", startTime: "10:00", duration: "60",
    address: "Studio", note: "Matte", organizerDeviceId: ICH,
    shielded: true, shieldedRecipients: [KIND], invitees: lade([KIND, OMA]),
  };
  ok(invitations.inviteTargets(ev, ICH).length === 2, "both invitees are targets");
  const anKind = invitations.buildCalendarInviteMessage(ev, KIND, "Ich", ICH);
  ok(!anKind.blocked && anKind.title === "Pilates", "the released invitee sees the content");
  const anOma = invitations.buildCalendarInviteMessage(ev, OMA, "Ich", ICH);
  ok(anOma.blocked === true && anOma.title === "" && anOma.address === undefined && anOma.note === undefined,
    "the one not released gets the appointment as a bare time window — no title, no place, no note");
  ok(anOma.date === ev.date && anOma.startTime === ev.startTime,
    "and the time window really travels, so their calendar shows it as taken");
}

// ── C. The stock stays put and says so ───────────────────────────────────────
half = "C";
{
  const bestand = {
    id: "ev-alt", title: "Alt", date: "2026-10-01", startTime: "10:00", duration: "60",
    organizerDeviceId: ICH, shielded: true, shieldedRecipients: undefined, invitees: lade([KIND]),
  };
  ok(invitations.shieldWithheldDelivery(bestand) === true,
    "an appointment saved in the old state is recognised as one whose invitation never went out");
  ok(invitations.inviteTargets(bestand, ICH).length === 0,
    "**S15**: it does not fly off by itself — it was created in the belief that nothing goes out");
  ok(invitations.shieldWithheldDelivery({ shielded: true, shieldedRecipients: [] }) === false,
    "counter-probe: a released-to-nobody appointment is NOT that state (its invitees get the time window)");
  ok(invitations.shieldWithheldDelivery({ shielded: false }) === false,
    "counter-probe: an unshielded appointment is not either");

  // Und ein erneutes Speichern schickt ihn los — das ist der Satz, den der
  // Detail-Dialog dem Menschen gibt.
  const nachSpeichern = { ...bestand, shieldedRecipients: invitations.shieldWhitelist(true, [KIND], undefined) };
  ok(invitations.inviteTargets(nachSpeichern, ICH).includes(KIND),
    "**P14**: saving it again really is what resolves it");
}

// ── The two save paths and the detail view (source check) ────────────────────
const screen = readFileSync(new URL("../src/app/components/CalendarScreen.tsx", import.meta.url), "utf8");
const sendeLinie = readFileSync(new URL("../src/app/components/SendingLine.tsx", import.meta.url), "utf8");
const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));

/** Comments out, nothing else — a prose word must not count as code (CC Contents, trap 3). */
const ohneKommentar = (s) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

// The save paths, DRIVEN. `addOrUpdateEvent` is cut out of the screen and run
// with the real `inviteTargets` / `uninvitedPersons` / `stampUpdatedAt` behind
// it; `setEvents` runs its updater over a stored series, and every
// `window.dispatchEvent` is recorded. What goes out, on each path, is the
// measurement — the plain save, a single instance of a series („one") and a
// series from an instance on („future").
half = "A";
{
  const SCREEN = "src/app/components/CalendarScreen.tsx";
  const save = cut(SCREEN, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
    && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.name.getText() === "addOrUpdateEvent");
  ok(!!save.node, "precondition: the save path is found in the source");
  const sent = [];
  const errors = [];
  let events = [];
  let ids = 0;
  const scope = {
    ...(await importsFor(SCREEN, ["inviteTargets", "uninvitedPersons", "stampUpdatedAt", "truncateRRuleBefore"])),
    loadIdentity: () => ({ deviceId: ICH }),
    generateId: () => `gen-${++ids}`,
    setEvents: (u) => { events = typeof u === "function" ? u(events) : u; },
    cancelReminder: async () => {},
    window: { dispatchEvent: (e) => { sent.push({ type: e.type, detail: e.detail }); return true; } },
  };
  const run = save.node ? drive(save.text, scope, { name: SCREEN }).value : null;
  const invites = () => sent.filter((e) => e.type === "aregoland-send-calendar-invite");
  const saveAs = (ev, opts, before = []) => {
    sent.length = 0; events = before;
    try { run?.(ev, opts); } catch (e) { errors.push(e.message); }
    return invites();
  };
  const termin = (extra = {}) => ({
    id: "ev-1389", title: "Zahnarzt", date: "2026-10-01", startTime: "10:00", duration: "60",
    organizerDeviceId: ICH, shielded: true, shieldedRecipients: [KIND], invitees: lade([KIND]), ...extra,
  });

  const neu = saveAs(termin());
  ok(neu.length === 1 && JSON.stringify(neu[0].detail.inviteeDeviceIds) === JSON.stringify([KIND]),
    `the plain save sends the invitation to the child (${JSON.stringify(neu.map((e) => e.detail.inviteeDeviceIds))})`);
  ok(events.length === 1, "counter-probe: the plain save really stored the appointment (the drive runs the path)");

  const serie = termin({ id: "ser-1", rrule: "FREQ=WEEKLY", date: "2026-09-01" });
  for (const scopeName of ["one", "future"]) {
    const out = saveAs({ ...serie, title: "Geaendert" }, { scope: scopeName, instanceDate: "2026-10-06", originalMasterId: "ser-1" }, [serie]);
    ok(events.length === 2 && events.some((e) => e.id !== "ser-1" && e.date === "2026-10-06"),
      `counter-probe: the „${scopeName}" save split the series (${events.length} entries)`);
    ok(out.length === 1 && out[0].detail.event.id !== "ser-1" && JSON.stringify(out[0].detail.inviteeDeviceIds) === JSON.stringify([KIND]),
      `the „${scopeName}" save of a series sends the invitation for the new entry (${out.length})`);
  }

  const bestand = saveAs(termin({ shieldedRecipients: undefined }));
  ok(bestand.length === 0 && events.length === 1,
    `**S15**: an appointment in the old state is stored but sends nothing — the save path asks \`inviteTargets\` (${bestand.length})`);
  ok(saveAs(termin({ invitees: lade([ICH]) })).length === 0,
    "counter-probe: an appointment with nobody but me on it sends nothing");
  ok(errors.length === 0, `the drive ran without an error (${errors.join("; ") || "ok"})`);

  // One place decides about the shield, and it is not the save path.
  warnPoint(save.node && !/\bshielded\b/.test(stripText(save.text, { name: SCREEN, strings: false })),
    "the save path decides nothing about the shield itself any more — one place decides, and it is not here");
}

half = "B";
{
  warnPoint(/import \{[^}]*\bshieldWhitelist\b[^}]*\} from "@\/app\/lib\/calendar-invitations"/.test(screen),
    "the form takes its release list from the same place");
  const code = ohneKommentar(screen);
  warnPoint(/shieldedRecipients:\s*effectiveShieldedRecipients/.test(code),
    "and saves exactly that list, not the raw picker state");
  warnPoint(/shieldWhitelist\(shielded,\s*inviteePersons,\s*shieldedRecipients\)/.test(code),
    "computed from the switch and the invitees");
  warnPoint(!/calendar\.shieldedRecipientsActivate|calendar\.shieldedRecipientsActive/.test(screen),
    "the on/off button of the release list is gone — it switched to the state that sends nothing");
  warnPoint(de.calendar.shieldedRecipientsActivate === undefined && de.calendar.shieldedRecipientsActive === undefined,
    "and its texts are gone with it");
  warnPoint(!/nur ich sehe|nur lokal/.test(JSON.stringify(de.calendar)),
    "no German text claims any more that the appointment stays on this device");
}

half = "C";
{
  warnPoint(typeof de.calendar.invitationNeverSent === "string" && de.calendar.invitationNeverSent.length > 0,
    "the honest sentence exists");
  warnPoint(/erneut/i.test(de.calendar.invitationNeverSent),
    "**P14**: and it names what resolves it (saving again)");
  warnPoint(/shieldWithheldDelivery\(event\)/.test(ohneKommentar(sendeLinie)) && /invitationNeverSent/.test(sendeLinie),
    "the line above the invitees says it");
  const code = ohneKommentar(screen);
  warnPoint(/const neverSent = !event\.id\.startsWith\("invite-"\) && shieldWithheldDelivery\(event\)/.test(code),
    "the detail view knows the state");
  // Kein Regex-Literal: der Backtick im Quelltext-Muster bringt den
  // tsx-Zerteiler aus dem Tritt, noch bevor eine Zusicherung laufen kann.
  const rsvpWort = code.indexOf("calendar.rsvp$");
  const gatter = code.lastIndexOf("!neverSent", rsvpWort);
  warnPoint(rsvpWort > 0 && gatter > 0 && rsvpWort - gatter < 120,
    "and does not put „Ausstehend“ beside a name nothing was ever sent to");
}

const summe = fails.A + fails.B + fails.C;
console.log(`\nA (who gets it): ${fails.A} · B (content, not delivery): ${fails.B} · C (stock): ${fails.C}`);
if (summe > 0) { console.error("RED"); process.exit(1); }
console.log("All checks green");
