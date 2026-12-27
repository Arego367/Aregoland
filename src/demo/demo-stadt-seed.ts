/**
 * Die Leute auf dev in den (bereits abgetrennten) Speicher legen — aus der
 * Sicht EINES von ihnen (Deckblatt 2736, Schritt AN).
 *
 * Die Welt steht in `demo-stadt.ts`; hier steht nur, wie sie in den Speicher
 * kommt, und das mit den Bausteinen, mit denen auch Familie Mustermann hineinkommt:
 * `seedIch`/`seedKontakte` aus `demo-data.ts` für mich und meine Kontakte,
 * `makeGroup`/`event`/`task` und die Kassen aus `demo-kreis.ts` für den Kreis.
 * Die Formen der übrigen Einträge (Pinnwand, Abstimmung, „Wer bringt was",
 * Kosten teilen) sind dieselben wie dort, Feld für Feld.
 *
 * DIE PERSPEKTIVE ist dieselbe Ableitung wie bei den Mustermanns: Ein Eintrag
 * liegt nur bei denen, die er nennt. Was mich nicht nennt, gibt es in meiner
 * Sicht nicht — es fehlt, statt leer zu sein. Ein Kreis, in dem ich nicht bin,
 * ebenso; und mit ihm alles, was an ihm hängt.
 *
 * Wer an einem Eintrag beteiligt ist, aber nicht mein Kontakt (Finn beim
 * Grillen der Brandts aus Ellas Sicht), bekommt wie die Eltern der Klasse 7b
 * eine echte Geräte-Kennung — ausgedacht wird keine.
 */
import { writeLocal, writeLocalList } from "@/app/lib/local-store";
import { META_KEY as GROUP_META_KEY, MEMBERS_KEY as GROUP_MEMBERS_KEY } from "@/app/lib/menschen-group-members";
import { CHATS_KEY } from "@/app/lib/chats";
import { CONFIG_KEY as GROUP_AREA_CONFIG_KEY } from "@/app/lib/group-areas";
import { CALENDAR_EVENTS_KEY } from "@/app/lib/calendar-events-store";
import { TASKS_KEY, TASK_LISTS_KEY } from "@/app/lib/tasks";
import { BRING_KEY as BRING_LISTS_KEY } from "@/app/lib/bring-list";
import { PINBOARD_KEY } from "@/app/lib/pinboard";
import { POLL_KEY as POLLS_KEY } from "@/app/lib/poll";
import { EXPENSE_KEY as COST_EXPENSES_KEY } from "@/app/lib/cost-split";
import { createKeys, seedIch, seedKontakte } from "./demo-data";
import { planDemoHaus } from "./demo-haus";
import { voll } from "./demo-menschen";
import {
  DAY_MS, daysAgo, event, lastWeekday, makeGroup, nextWeekday, nurEchte, seedPocketMoney, seedRewards, task,
  type Member,
} from "./demo-kreis";
import {
  STADT_AUFGABEN, STADT_AUSGABEN, STADT_KREISE, STADT_LISTEN, STADT_MENSCHEN, STADT_MITBRINGEN, STADT_PINNWAND,
  STADT_TERMINE, STADT_UMFRAGEN, kontakteVon, stadtMensch,
} from "./demo-stadt";

const WOCHE = 7 * DAY_MS;

export async function seedStadt(id: string): Promise<void> {
  const ich = stadtMensch(id);
  if (!ich) throw new Error(`demo_unbekannte_sicht:${id}`);
  const kennung = await seedKontakte(ich, kontakteVon(id), await seedIch(ich));

  // Wer beteiligt ist, ohne mein Kontakt zu sein: eine echte Kennung, einmal.
  const mitglied = async (pid: string): Promise<Member> => {
    if (!kennung[pid]) {
      kennung[pid] = (await createKeys()).deviceId;
    }
    const mensch = STADT_MENSCHEN.find((m) => m.id === pid);
    if (!mensch) throw new Error(`demo_stadt_mensch:${pid}`);
    return { deviceId: kennung[pid], displayName: voll(mensch) };
  };
  /** Die anderen Beteiligten — oder `null`, wenn mich der Eintrag nichts angeht. */
  const ausMeinerSicht = async (mit: string[]): Promise<Member[] | null> => {
    if (!mit.includes(id)) return null;
    return Promise.all(mit.filter((p) => p !== id).map(mitglied));
  };

  // ── Kreise ────────────────────────────────────────────────────────────────
  const meta: Record<string, unknown> = {};
  const memberMap: Record<string, unknown> = {};
  const chats: unknown[] = [];
  const areaConfig: Record<string, unknown> = {};
  const gruppe: Record<string, string> = {};
  let rang = 0;
  for (const k of STADT_KREISE) {
    if (!k.mitglieder.includes(id)) continue;
    const mitglieder = await Promise.all(k.mitglieder.map(mitglied));
    const besitzer = (await mitglied(k.gruender)).deviceId;
    gruppe[k.id] = makeGroup(
      k.name, mitglieder, k.bereiche, Date.now() - rang++ * 60_000,
      meta, memberMap, chats, areaConfig, besitzer,
    );
  }
  // 5527ce: the house — who is who is known here; it is built once the core stands.
  await planDemoHaus({ me: id, myDeviceId: kennung[id], idOf: mitglied });

  writeLocal(GROUP_META_KEY, JSON.stringify(meta));
  writeLocal(GROUP_MEMBERS_KEY, JSON.stringify(memberMap));
  writeLocalList(CHATS_KEY, chats);
  writeLocal(GROUP_AREA_CONFIG_KEY, JSON.stringify(areaConfig));

  // ── Termine ───────────────────────────────────────────────────────────────
  const termine: (Record<string, unknown> | null)[] = [];
  for (const t of STADT_TERMINE) {
    const am = t.serie
      ? lastWeekday(t.wochentag) - t.serie.seitWochen * WOCHE
      : nextWeekday(t.wochentag) + (t.inWochen ?? 0) * WOCHE;
    const dauer = typeof t.dauer === "number" ? "custom" : t.dauer;
    termine.push(event(t.titel, am, t.zeit, dauer, t.farbe, await ausMeinerSicht(t.mit), {
      ...(typeof t.dauer === "number" ? { customDurationMinutes: t.dauer } : {}),
      ...(t.serie ? { rrule: `FREQ=WEEKLY;INTERVAL=${t.serie.alle}` } : {}),
      ...(t.notiz ? { note: t.notiz } : {}),
    }));
  }
  writeLocalList(CALENDAR_EVENTS_KEY, nurEchte(termine));

  // ── Aufgaben und Listen ───────────────────────────────────────────────────
  //
  // Die Einträge einer Liste bekommen wie bei den Mustermanns keine Eingeladenen:
  // sonst stünde „Milch" in der Gruppen-Runde unter AUFGABEN (Grund im Kopf
  // von `demo-kreis.ts`, Abschnitt Listen).
  const aufgaben: (Record<string, unknown> | null)[] = [];
  for (const a of STADT_AUFGABEN) {
    aufgaben.push(task(a.titel, a.mit.includes(id) ? await Promise.all(a.mit.map(mitglied)) : null, {
      done: a.erledigt, createdDaysAgo: a.vorTagen, completedDaysAgo: a.erledigt ? Math.max(0, a.vorTagen - 1) : undefined,
      description: a.notiz,
      // 4699al: a group task carries its group; a shared one its maker (7067: me too).
      ...(a.kreis && gruppe[a.kreis] ? { groupId: gruppe[a.kreis] } : {}),
      invitedBy: (await mitglied(a.von)).deviceId,
    }));
  }
  const listen: Record<string, unknown>[] = [];
  for (const l of STADT_LISTEN) {
    const andere = await ausMeinerSicht(l.mit);
    if (!andere) continue;
    const listId = crypto.randomUUID();
    listen.push({
      id: listId,
      title: l.titel,
      createdAt: daysAgo(30),
      updatedAt: daysAgo(1),
      invitedBy: (await mitglied(l.von)).deviceId,
      invitedMembers: andere.map((m) => ({ deviceId: m.deviceId, name: m.displayName, role: "editor" })),
    });
    for (const e of l.eintraege) {
      aufgaben.push(task(e.titel, [], { listId, done: e.erledigt, completedDaysAgo: 1, description: e.notiz }));
    }
  }
  writeLocalList(TASKS_KEY, nurEchte(aufgaben));
  writeLocalList(TASK_LISTS_KEY, listen);

  // ── Was an einem Kreis hängt ──────────────────────────────────────────────
  //
  // Nur aus Kreisen, in denen ich bin (`gruppe` kennt nur die).
  const pins: Record<string, unknown>[] = [];
  let ordnung = STADT_PINNWAND.length;
  for (const [i, p] of STADT_PINNWAND.entries()) {
    const gid = gruppe[p.kreis];
    if (!gid) continue;
    const autor = await mitglied(p.von);
    pins.push({
      id: `pin-${p.kreis}-${i}`, groupId: gid, authorDeviceId: autor.deviceId, authorName: autor.displayName,
      text: p.text, ...(p.link ? { link: p.link } : {}), order: ordnung--,
      createdAt: daysAgo(10 + i * 7), updatedAt: daysAgo(10 + i * 7),
    });
  }
  writeLocalList(PINBOARD_KEY, pins);

  const umfragen: Record<string, unknown>[] = [];
  for (const [i, u] of STADT_UMFRAGEN.entries()) {
    const gid = gruppe[u.kreis];
    if (!gid) continue;
    const optionen = u.optionen.map((label, j) => ({ id: `po-${u.kreis}-${j}`, label }));
    const stimmen = [];
    for (const [wer, wahl] of Object.entries(u.stimmen)) {
      const m = await mitglied(wer);
      stimmen.push({ voterDeviceId: m.deviceId, voterName: m.displayName, optionIds: [optionen[wahl].id], updatedAt: daysAgo(2) });
    }
    umfragen.push({
      id: `poll-${u.kreis}-${i}`, groupId: gid, question: u.frage, options: optionen, multi: false, votes: stimmen,
      createdBy: (await mitglied(u.von)).deviceId, createdAt: daysAgo(4), updatedAt: daysAgo(4),
    });
  }
  writeLocalList(POLLS_KEY, umfragen);

  const mitbringen: Record<string, unknown>[] = [];
  for (const b of STADT_MITBRINGEN) {
    const gid = gruppe[b.kreis];
    if (!gid) continue;
    const items = [];
    for (const [j, e] of b.eintraege.entries()) {
      const wer = e.wer ? await mitglied(e.wer) : null;
      items.push({
        id: `bi-${b.kreis}-${j}`, label: e.was,
        ...(wer ? { claimedByDeviceId: wer.deviceId, claimedByName: wer.displayName } : {}),
        updatedAt: daysAgo(wer ? 2 : 0),
      });
    }
    mitbringen.push({
      id: `bring-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, groupId: gid, title: b.titel,
      titleUpdatedAt: daysAgo(5), createdBy: (await mitglied(b.von)).deviceId, createdAt: daysAgo(5), items,
    });
  }
  writeLocalList(BRING_LISTS_KEY, mitbringen);

  const ausgaben: Record<string, unknown>[] = [];
  for (const [i, a] of STADT_AUSGABEN.entries()) {
    const gid = gruppe[a.kreis];
    if (!gid) continue;
    const teilnehmer = await Promise.all(STADT_KREISE.find((k) => k.id === a.kreis)!.mitglieder.map(mitglied));
    const zahler = await mitglied(a.zahler);
    ausgaben.push({
      id: `exp-${a.kreis}-${i}`, groupId: gid, note: a.notiz, amountCents: a.cent,
      payerDeviceId: zahler.deviceId, payerName: zahler.displayName,
      participants: teilnehmer.map((m) => ({ deviceId: m.deviceId, name: m.displayName })),
      splitMode: "equal", createdBy: zahler.deviceId, createdAt: daysAgo(a.vorTagen), updatedAt: daysAgo(a.vorTagen),
    });
  }
  writeLocalList(COST_EXPENSES_KEY, ausgaben);

  // ── Taschengeld und Belohnung ─────────────────────────────────────────────
  //
  // Wie bei den Mustermanns am KIND: der Verwalter sieht die seiner Kinder, das Kind
  // sein eigenes, alle anderen keine.
  const kassen = STADT_MENSCHEN.filter(
    (m) => m.taschengeld !== null && (m.id === id || m.verwalter.includes(id)),
  );
  const verwalter = kassen[0] ? (await mitglied(kassen[0].verwalter[0])).deviceId : kennung[id];
  const plan = [];
  for (const m of kassen) plan.push({ childId: (await mitglied(m.id)).deviceId, ...m.taschengeld! });
  seedPocketMoney(plan, verwalter);
  const punkte = [];
  for (const m of kassen) punkte.push({ childId: (await mitglied(m.id)).deviceId, punkte: m.belohnung ?? 0 });
  seedRewards(punkte, verwalter);
}
