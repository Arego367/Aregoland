// Der Austritt aus einer Gruppe verlässt das Gerät (11.26 / 11.38, Deckblatt 1484).
//
// Der Befund: „Gruppe entfernen" räumte sauber auf und schickte NICHTS. Niemand
// in der Gruppe erfuhr, dass jemand gegangen ist; der Ausgetretene stand bei
// allen weiter drin und bekam weiter alles — während seine App so tat, als sei
// es geschehen (**P16**, **P14**).
//
// Die Ursache war eine Reihenfolge, kein fehlendes Stück Code:
// `removeGroupForMe` ruft den Versand auf und räumt die Mitglieder-Liste in der
// nächsten Zeile ab. Der Versand las seine Empfänger aber erst NACH seinem
// ersten `await` — also aus der schon geleerten Liste. `recipients.length === 0`,
// Rückkehr ohne Sendung, nichts in der Outbox. Dieselbe Wurzel traf den
// Rauswurf: „du bist raus" geht an die Liste, in der der Betroffene noch steht —
// nach dem `await` stand er nicht mehr drin, und genau er ging leer aus.
//
// Warum dieser Lauf den ECHTEN Weg misst und keinen Nachbau: der Fanout lebt
// seit 1484 in `src/app/lib/group-fanout.ts` statt als `useCallback` in
// `App.tsx`. Importiert werden hier die echten Funktionen, echter Speicher,
// echte Outbox; nachgestellt ist nur die Leitung (was ein `dispatch` an den
// Draht gäbe) und die Verdrahtung aus `App.tsx`, die eine Zeile lang ist.
//
// Was gemessen wird:
//   1. Kreis-Weg („Gruppe entfernen"): das `left` geht mit dem verbleibenden
//      Mitglied als Empfänger los — und zwar zu einem Zeitpunkt, an dem die
//      Mitglieder-Liste im Speicher NACHWEISLICH schon leer ist.
//   2. Gruppen-Profil-Weg („Gruppe verlassen"): dasselbe über `onMemberRemoved`.
//   3. Offline: das `left` liegt danach in der Outbox — obwohl `leaveGroup`
//      dazwischen alle wartenden Ereignisse dieser Gruppe räumt. Beide
//      Richtungen: das ältere Wartende IST weg, das frische `left` ist DA.
//   4. Rauswurf: der gerade Entfernte ist noch im Empfänger-Kreis.
//   5. Die Räumung wartet nicht auf den Versand (hängende Leitung).
//   6. `member_added` trägt weiterhin Mitgliederliste + Meta.
//   7. Alleine in der Gruppe: keine Sendung, kein Wurf.
//   8. Quelltext-Anker auf die Bauform, jeweils mit Gegenprobe.
//
// Läuft als:  npm run test:group-leave-fanout

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

import { readFileSync } from "node:fs";

const { removeGroupForMe } = await import("../src/app/lib/group-teardown.ts");
const { sendGroupEventToMembers, groupFanoutServed } = await import("../src/app/lib/group-fanout.ts");
const { deliver } = await import("../src/app/lib/delivery-pipeline.ts");
const {
  loadGroupMeta, loadGroupMembers, saveGroupMeta, saveGroupMembers, removeGroupMember, addGroupMember,
} = await import("../src/app/lib/menschen-group-members.ts");
const { addGroupEventPending, loadGroupEventPending, removeGroupEventPending, groupEventKey } = await import("../src/app/lib/group-event-pending.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const ME = { deviceId: "me", displayName: "Ich" };
const DU = "du";
const G = "group-weg";     // die Gruppe, die verlassen wird
const K = "group-bleibt";  // eine zweite Gruppe — sie muss unangetastet bleiben
const ROOM = deriveRoomId(ME.deviceId, DU); // der Paar-Room, in dem die Outbox liegt
const now = "2026-08-30T10:00:00.000Z";

/**
 * Die Verdrahtung aus `App.tsx`, Zeile für Zeile: eine Hülle, die den Absender
 * heraussucht und den echten Fanout ruft. Sie ist dort bewusst NICHT `async` —
 * genau das ist der Riegel, und genau so steht sie hier.
 */
function wire(dispatch) {
  const gesendet = [];
  const send = (groupId, partial) =>
    sendGroupEventToMembers(ME, groupId, partial, (evt, recipients) => {
      gesendet.push({
        evt,
        recipients,
        // Der Zwischenstand, auf den es ankommt: steht die Mitglieder-Liste zu
        // diesem Zeitpunkt noch, oder ist sie schon geräumt? Nur wenn sie
        // geräumt ist und die Empfänger trotzdem da sind, kamen sie aus dem
        // synchron festgehaltenen Stand.
        mitgliederImSpeicher: loadGroupMembers(groupId).length,
      });
      return dispatch(evt, recipients);
    });
  return { gesendet, send };
}

/**
 * 1758m: der Mantel aus `App.tsx` (`dispatchGroupEvent`) — durch die echte
 * Zustell-Tuer, Zeile `group-timeline`, mit der echten Warteschlange. Gestellt
 * ist allein die Leitung: `erreicht` sagt, ob sie die Bytes nimmt; die
 * Gegenseite quittiert hier nicht (Fassung vor 1758m), die Tuer raeumt also
 * nach gelungenem Senden selbst.
 */
const tuerDispatch = (erreicht) => async (evt, recipients) => {
  const out = await deliver("group-timeline", { fromDeviceId: ME.deviceId, anchors: recipients.map((r) => r.deviceId) }, {
    acknowledges: () => false,
    park: (t, ack) => addGroupEventPending(t.roomId, t.deviceId, evt, ack),
    unpark: (t) => removeGroupEventPending(t.roomId, groupEventKey(evt)),
    send: async () => erreicht,
    wake: () => { /* Weck-Ruf, hier ohne Netz */ },
  });
  return groupFanoutServed(recipients, out);
};

/** Eine Leitung, die niemanden erreicht — echtes Parken über die Tuer. */
const offlineDispatch = tuerDispatch(false);

/** Eine Leitung, die jeden erreicht. */
const onlineDispatch = tuerDispatch(true);

function seed(gid, mitglieder = [{ deviceId: ME.deviceId, displayName: "Ich", role: "owner" }, { deviceId: DU, displayName: "Du" }]) {
  saveGroupMeta({ id: gid, name: gid, createdAt: now });
  saveGroupMembers(gid, mitglieder);
}

const evtOf = (gid, action, extra = {}) => ({
  _t: "group_event", groupId: gid, action, senderDeviceId: ME.deviceId, senderName: "Ich", ts: now, ...extra,
});

// ── 1. Kreis-Weg: „Gruppe entfernen" schickt das `left` wirklich los ─────────
{
  store.clear();
  seed(G);
  const { gesendet, send } = wire(onlineDispatch);

  // Aufbau-Gegenprobe: ohne sie hiesse „1 Empfaenger" unten nichts.
  ok(loadGroupMembers(G).length === 2, "Aufbau: die Gruppe hat zwei Mitglieder");

  // Genau die Verdrahtung aus `App.tsx` → `onRemoveGroup`.
  let lauf;
  removeGroupForMe(G, () => { lauf = send(G, { action: "left", memberDeviceId: ME.deviceId }); });
  await lauf;

  ok(gesendet.length === 1, "Austritt: genau eine Sendung");
  ok(gesendet[0]?.evt.action === "left", "Austritt: es ist ein `left`");
  ok(gesendet[0]?.evt.memberDeviceId === ME.deviceId, "Austritt: es nennt mich als den Gegangenen");
  ok(gesendet[0]?.recipients.length === 1 && gesendet[0].recipients[0].deviceId === DU,
    "Austritt: das verbleibende Mitglied ist Empfaenger");
  // DAS ist der Kern: die Empfaenger stehen fest, obwohl die Liste im Speicher
  // beim Senden schon leer ist. Vor 1484 war hier 0 Empfaenger bei 0 Mitgliedern.
  ok(gesendet[0]?.mitgliederImSpeicher === 0,
    "Austritt: beim Senden ist die Mitglieder-Liste laengst geraeumt (Empfaenger kamen aus dem festgehaltenen Stand)");
  ok(loadGroupMeta(G) === null && loadGroupMembers(G).length === 0, "Austritt: die Gruppe ist bei mir weg");
}

// ── 2. Gruppen-Profil-Weg: „Gruppe verlassen" tut dasselbe ──────────────────
{
  store.clear();
  seed(G);
  const { gesendet, send } = wire(onlineDispatch);

  // `GroupProfileScreen.handleLeave` → `onMemberRemoved(myDeviceId)` → isSelf → `left`.
  let lauf;
  const onMemberRemoved = (deviceId) => {
    const isSelf = deviceId === ME.deviceId;
    lauf = send(G, { action: isSelf ? "left" : "member_removed", memberDeviceId: deviceId });
  };
  removeGroupForMe(G, () => onMemberRemoved(ME.deviceId));
  await lauf;

  ok(gesendet.length === 1 && gesendet[0].evt.action === "left" && gesendet[0].recipients.length === 1,
    "Gruppen-Profil: derselbe Austritt geht auch von dort los");
}

// ── 3. Offline: das `left` liegt danach in der Outbox — und das Aufraeumen
//      hat trotzdem gewirkt ─────────────────────────────────────────────────
//
// Beide Richtungen gehoeren zusammen gemessen. Wer den Austritt „sauberer"
// abwartet, parkt das `left` VOR `leaveGroup` — und `removeGroupEventPendingForGroup`
// loescht es gleich wieder. Wer umgekehrt gar nicht mehr raeumt, laesst die
// Geister-Einladungen aus 541a liegen. Nur beides zusammen ist richtig.
{
  store.clear();
  // 4348: the outbox lies in the travelling pot — the line is a pair room of THIS device.
  store.set("aregoland_identity", JSON.stringify({ deviceId: ME.deviceId, displayName: ME.displayName }));
  seed(G);
  seed(K);
  // Aelteres Wartendes: eines fuer die Gruppe, die geht, eines fuer die andere.
  addGroupEventPending(ROOM, DU, evtOf(G, "meta_updated", { groupMeta: { name: "alt" } }));
  addGroupEventPending(ROOM, DU, evtOf(K, "meta_updated", { groupMeta: { name: "bleibt" } }));
  ok(loadGroupEventPending(ROOM).length === 2, "Aufbau: zwei wartende Ereignisse in derselben Leitung");

  const { send } = wire(offlineDispatch);
  let lauf;
  removeGroupForMe(G, () => { lauf = send(G, { action: "left", memberDeviceId: ME.deviceId }); });
  await lauf;

  const wartend = loadGroupEventPending(ROOM);
  ok(wartend.some((q) => q.key === `left:${G}`),
    "Offline: das `left` wartet in der Outbox (es wurde NACH dem Aufraeumen geparkt)");
  ok(!wartend.some((q) => q.key === `meta:${G}`),
    "Offline: das aeltere Wartende dieser Gruppe ist weg (das Aufraeumen wirkt weiterhin)");
  ok(wartend.some((q) => q.key === `meta:${K}`),
    "Offline: die zweite Gruppe behaelt ihr Wartendes");
}

// ── 4. Rauswurf: der gerade Entfernte ist noch im Empfaenger-Kreis ──────────
//
// `handleRemoveMember` (GroupProfileScreen) schickt „du bist raus", SOLANGE der
// Betroffene noch in der Liste steht, und entfernt ihn in der naechsten Zeile.
// Dieselbe Wurzel wie der Austritt: nach dem `await` war er nicht mehr drin.
{
  store.clear();
  seed(G, [
    { deviceId: ME.deviceId, displayName: "Ich", role: "owner" },
    { deviceId: DU, displayName: "Du" },
    { deviceId: "dritte", displayName: "Dritte" },
  ]);
  const { gesendet, send } = wire(onlineDispatch);

  const lauf = send(G, { action: "member_removed", memberDeviceId: DU });
  removeGroupMember(G, DU); // genau die naechste Zeile, wie im Screen
  await lauf;

  ok(gesendet.length === 1, "Rauswurf: eine Sendung");
  ok(gesendet[0]?.recipients.some((r) => r.deviceId === DU),
    "Rauswurf: der Entfernte bekommt sein „du bist raus\" noch");
  ok(gesendet[0]?.recipients.some((r) => r.deviceId === "dritte"),
    "Rauswurf: die uebrigen Mitglieder erfahren es auch");
  ok(gesendet[0]?.mitgliederImSpeicher === 2,
    "Rauswurf: im Speicher steht er beim Senden schon nicht mehr");
}

// ── 5. Die Raeumung wartet NICHT auf den Versand ────────────────────────────
//
// Die Zusage aus `removeGroupForMe`: der Austritt scheitert nie daran, dass der
// Fanout stolpert. Hier haengt die Leitung fuer immer — die Gruppe muss trotzdem
// weg sein, sobald `removeGroupForMe` zurueckkommt (synchron gemessen, ohne ein
// einziges `await` dazwischen).
{
  store.clear();
  seed(G);
  const { gesendet, send } = wire(() => new Promise(() => { /* antwortet nie */ }));
  let fertig = false;
  removeGroupForMe(G, () => { void send(G, { action: "left", memberDeviceId: ME.deviceId }).then(() => { fertig = true; }); });
  // Synchron gemessen, ohne ein einziges `await` seit dem Aufruf:
  ok(loadGroupMeta(G) === null && loadGroupMembers(G).length === 0,
    "Haengende Leitung: die Gruppe ist sofort weg, ohne auf den Versand zu warten");
  // Waits on the send reaching the wire, not a fixed 20 ms: it lies behind an
  // `await` in the fanout, and under gate load the clock lost (2585).
  const bis = Date.now() + 10_000;
  while (gesendet.length === 0 && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
  // Fixed wait on purpose: absence check — the hanging send may not finish in this window.
  await new Promise((r) => setTimeout(r, 20));
  ok(fertig === false, "Haengende Leitung: der Versand haengt tatsaechlich noch (sonst pruefte die Zeile darueber nichts)");
  ok(gesendet.length === 1 && gesendet[0].recipients.length === 1,
    "Haengende Leitung: er hat seine Empfaenger trotzdem festgehalten");
}

// ── 6. `member_added` traegt weiter Liste + Meta ────────────────────────────
//
// Der Umbau fasst die Empfaenger an, nicht das Paket: die Einladung an den
// Neuen muss weiterhin die volle Mitgliederliste und die Gruppen-Meta tragen
// (1380 — der Nachweis deckt genau die Liste, die reist).
{
  store.clear();
  seed(G);
  const { gesendet, send } = wire(onlineDispatch);
  const neu = { deviceId: "neue", displayName: "Neue", role: "member" };
  addGroupMember(G, neu);
  await send(G, { action: "member_added", member: neu });

  const einladung = gesendet.find((s) => s.evt.action === "group_announce");
  const anDieAnderen = gesendet.find((s) => s.evt.action === "member_added");
  ok(!!einladung, "member_added: die Neue bekommt die volle Einladung");
  ok(einladung?.recipients.length === 1 && einladung.recipients[0].deviceId === "neue",
    "member_added: die Einladung geht NUR an die Neue");
  ok(einladung?.evt.members?.length === 3, "member_added: die Einladung traegt die ganze Mitgliederliste");
  ok(einladung?.evt.groupMeta?.name === G, "member_added: die Einladung traegt die Gruppen-Meta");
  ok(!!anDieAnderen && anDieAnderen.recipients.every((r) => r.deviceId !== "neue"),
    "member_added: die uebrigen bekommen das schlanke `member_added`");
}

// ── 7. Alleine in der Gruppe: keine Sendung, kein Wurf ──────────────────────
{
  store.clear();
  seed(G, [{ deviceId: ME.deviceId, displayName: "Ich", role: "owner" }]);
  const { gesendet, send } = wire(onlineDispatch);
  let lauf;
  removeGroupForMe(G, () => { lauf = send(G, { action: "left", memberDeviceId: ME.deviceId }); });
  await lauf;
  ok(gesendet.length === 0, "Alleine: niemand da, also keine Sendung");
  ok(loadGroupMeta(G) === null, "Alleine: die Gruppe ist trotzdem weg");
  // Und ohne jeden Fanout laeuft die Raeumung ebenfalls (der Rueckruf ist optional).
  seed(K);
  removeGroupForMe(K);
  ok(loadGroupMeta(K) === null, "Ohne Rueckruf: die Raeumung laeuft trotzdem");
}

// ── 7b. Dasselbe mit einer GEBUNDENEN Kennung ───────────────────────────────
//
// Die Faelle oben nutzen eine ungebundene Kennung — dort steigt
// `refreshOwnFounderProof` in der ersten Zeile aus. Die neue Sorte (`group-g…`,
// 11.35) laeuft weiter: Anker aus der Kennung lesen, Konto-Anker ableiten
// (echte Krypto), vergleichen. Also mehr `await` zwischen dem Festhalten der
// Empfaenger und dem Senden — und genau darauf kommt es hier an.
{
  store.clear();
  const GB = `group-g${"a".repeat(24)}${"b".repeat(16)}`;
  seed(GB);
  const { gesendet, send } = wire(onlineDispatch);
  let lauf;
  removeGroupForMe(GB, () => { lauf = send(GB, { action: "left", memberDeviceId: ME.deviceId }); });
  await lauf;
  ok(gesendet.length === 1 && gesendet[0].recipients.length === 1,
    "Gebundene Kennung: der Austritt geht auch mit dem laengeren Vorlauf los");
  ok(gesendet[0]?.mitgliederImSpeicher === 0,
    "Gebundene Kennung: auch hier ist der Speicher beim Senden schon leer");
}

// ── 8. Quelltext-Anker auf die BAUFORM ──────────────────────────────────────
//
// Die Messungen oben fangen den Rueckfall („Lese-Zeile unter das `await`
// geschoben"). Sie fangen NICHT, dass jemand die Funktion `async` macht und die
// Lese-Zeile oben stehen laesst — das ist heute gleichwertig und morgen die
// offene Tuer. Der Anker haelt darum die Bauform selbst. Jede Zeile hier hat
// ihre Gegenprobe daneben: ein Muster ohne Treffer waere sonst keine Messung,
// sondern ein Tippfehler.
{
  const fanoutSrc = readFileSync(new URL("../src/app/lib/group-fanout.ts", import.meta.url), "utf8");
  const appSrc = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");

  const anfang = fanoutSrc.indexOf("export function sendGroupEventToMembers(");
  ok(anfang !== -1, "Anker-Gegenprobe: `sendGroupEventToMembers` steht in group-fanout.ts");
  const koerper = fanoutSrc.slice(anfang, fanoutSrc.indexOf("\n}", anfang));
  ok(koerper.includes("loadGroupMembers(groupId)"),
    "Anker-Gegenprobe: sie liest die Mitglieder-Liste selbst");
  ok(!koerper.includes("await"),
    "Anker: kein `await` in der Funktion, die die Empfaenger festhaelt");
  ok(!/export\s+async\s+function\s+sendGroupEventToMembers/.test(fanoutSrc),
    "Anker: sie ist nicht `async` — dann kann auch keiner ein `await` davor schieben");

  const huelleAnfang = appSrc.indexOf("const sendGroupEventToMembers = useCallback(");
  ok(huelleAnfang !== -1, "Anker-Gegenprobe: die Huelle steht in App.tsx");
  const huelle = appSrc.slice(huelleAnfang, appSrc.indexOf("}, [dispatchGroupEvent]);", huelleAnfang));
  ok(huelle.includes("fanoutToMembers("), "Anker-Gegenprobe: die Huelle ruft den echten Fanout");
  ok(!huelle.includes("await") && !huelle.includes("useCallback(async"),
    "Anker: die Huelle in App.tsx ist ebenfalls ohne `await` und nicht `async`");

  const teardownSrc = readFileSync(new URL("../src/app/lib/group-teardown.ts", import.meta.url), "utf8");
  const removeAnfang = teardownSrc.indexOf("export function removeGroupForMe(");
  ok(removeAnfang !== -1, "Anker-Gegenprobe: `removeGroupForMe` steht in group-teardown.ts");
  const removeKoerper = teardownSrc.slice(removeAnfang, teardownSrc.indexOf("\n}", removeAnfang));
  ok(!removeKoerper.includes("await") && !/export\s+async\s+function\s+removeGroupForMe/.test(teardownSrc),
    "Anker: `removeGroupForMe` wartet nicht auf den Fanout (sonst frisst das Aufraeumen das `left`)");
}

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
