/**
 * Die Kreis-Inhalte der Demo — Gruppen, Termine, Aufgaben, Listen, Taschengeld,
 * Belohnung, Pinnwand, Abstimmung, Kosten teilen (Deckblatt 1703).
 *
 * Quelle ist wie überall das Datenblatt der Demo-Familie (früher `Doku/Designer`, 6247 gelöscht),
 * Abschnitt für Abschnitt. Was dort steht, steht hier; was dort nicht steht,
 * steht hier auch nicht.
 *
 * ── DREI SACHEN, DIE MAN HIER WISSEN MUSS ──────────────────────────────────
 *
 * 1. **Termine, Aufgaben und Listen haben keine Gruppen-Kennung.** Sie liegen in
 *    den persönlichen Töpfen (`aregoland_calendar_events`, `aregoland_tasks`,
 *    `aregoland_task_lists`), und der Kreis zeigt in einer Gruppe genau das,
 *    dessen Eingeladene ein MITGLIED dieser Gruppe sind. Die Zuordnung ist also
 *    die Eingeladenen-Liste, nicht ein Feld.
 *
 * 2. **Die eigenen Geräte zählen dabei NICHT mit** (`groupSharedDevicesById` in
 *    `KreisScreen.tsx`). Ein Eintrag, zu dem nur Max selbst eingeladen ist,
 *    steht darum in keiner Gruppen-Runde — er ist seine eigene Sache und steht
 *    im Alltag. Genau ein Punkt des Datenblatts fällt darunter, und er ist
 *    unten benannt.
 *
 * 3. **Ein Bereich erscheint, sobald er Inhalt hat** (`visibleGroupAreas`:
 *    „eingeschaltet ODER Aktivität"). Die Bereichs-Schalter werden trotzdem
 *    gesetzt — das Datenblatt nennt sie ausdrücklich je Gruppe, und ohne sie
 *    stünde ein Bereich ohne Inhalt (die Momente) gar nicht da.
 *
 * ── WAS BEWUSST FEHLT ──────────────────────────────────────────────────────
 *
 * **Taschengeld ist kein Gruppen-Bereich.** Das Datenblatt führt es bei
 * „Familie Mustermann" unter den aktiven Bereichen; im Code gibt es diesen Bereich
 * nicht (`GROUP_AREA_KEYS`). Taschengeld und Belohnung hängen am Kinder-Bereich
 * des Kreises, nicht an einer Gruppe — sie sind darum gesetzt, aber nicht als
 * Bereich der Gruppe.
 *
 * ── ZWEI WELTEN, EINE WERKBANK (2736an) ────────────────────────────────────
 *
 * `makeGroup`, `event`, `task`, die Zeit-Helfer und die beiden Kassen sind
 * exportiert: die Leute auf dev (`demo-stadt-seed.ts`) legen ihren Kreis mit
 * genau diesen an. Wer hier eine Form ändert, ändert sie für beide Welten —
 * so ist es gewollt; eine zweite Fassung liefe beim nächsten Feld daneben.
 */

import { generateGroupId } from "@/app/lib/menschen-group-members";
import { todayLocal } from "@/app/lib/calendar-grid";
import { MENSCHEN, type SichtId } from "./demo-menschen";
import { writeLocal, writeLocalList } from "@/app/lib/local-store";
import { META_KEY as GROUP_META_KEY, MEMBERS_KEY as GROUP_MEMBERS_KEY } from "@/app/lib/menschen-group-members";
import { CHATS_KEY } from "@/app/lib/chats";
import { CONFIG_KEY as GROUP_AREA_CONFIG_KEY } from "@/app/lib/group-areas";
import { CALENDAR_EVENTS_KEY } from "@/app/lib/calendar-events-store";
import { TASKS_KEY, TASK_LISTS_KEY } from "@/app/lib/tasks";
import { BRING_KEY as BRING_LISTS_KEY } from "@/app/lib/bring-list";
import { PINBOARD_KEY } from "@/app/lib/pinboard";
import { POLL_KEY as POLLS_KEY } from "@/app/lib/poll";
import { CONFIG_KEY as POCKET_MONEY_CONFIG_KEY, LEDGER_KEY as POCKET_MONEY_LEDGER_KEY } from "@/app/lib/pocket-money";
import { KEY as FAMILY_REWARDS_KEY } from "@/app/lib/family-rewards";
import { EXPENSE_KEY as COST_EXPENSES_KEY } from "@/app/lib/cost-split";
import { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair } from "@/app/auth/crypto";

/** Wer in der Demo vorkommt — die Kennungen kommen aus `demo-data.ts`. */
export interface DemoPeople {
  /** Aus wessen Sicht die Demo läuft (1703ap). */
  sicht: SichtId;
  max: string;
  maria: string;
  lea: string;
  lina: string;
}

/** Ein Mensch in einer Gruppe: Kennung und Anzeigename. */
export interface Member {
  deviceId: string;
  displayName: string;
}

/** Die sechs übrigen Eltern der „Klasse 7b" (Datenblatt, Abschnitt Gruppen). */
const PARENTS = [
  "Sabine Reuter",
  "Thomas Ehlert",
  "Nadine Kowalski",
  "Murat Demir",
  "Katrin Wolter",
  "Jens Hoffmann",
] as const;

/** Wer wofür gestimmt hat (Datenblatt, Abstimmung). */
const VOTES: Record<string, "nordsee" | "harz" | "berlin"> = {
  "Sabine Reuter": "nordsee",
  "Thomas Ehlert": "berlin",
  "Nadine Kowalski": "nordsee",
  "Murat Demir": "nordsee",
  "Katrin Wolter": "harz",
  "Jens Hoffmann": "nordsee",
};

/**
 * Die drei übrigen Mitreisenden im „Wochenende Harz" (Datenblatt, Abschnitt
 * Gruppen). Freunde, keine Verwandten — und ausdrücklich ohne die Kinder: die
 * Abrechnung teilt 353,40 € durch FÜNF, mit Lea und Lina ginge sie nicht auf.
 */
const HARZ_OTHERS = ["Tobias Grabowski", "Lena Barth", "Deniz Kaya"] as const;

// ── Zeit ───────────────────────────────────────────────────────────────────
//
// Alles wird RELATIV zum Start gerechnet, nie als festes Datum. Das Datenblatt
// nennt die Termine bewusst als Wochentage — ein festes Datum machte die Demo
// in vier Wochen zu einer Ansicht voller vergangener Termine.
//
// The anchor is the LOCAL day of today (`todayLocal`, the way the circle
// compares since 2912x), written as 00:00 UTC of that date. From there the
// demo counts whole UTC days: pure date arithmetic without a DST jump; `day()`
// reads the date of such an anchor back.

export const DAY_MS = 86_400_000;

/** Aus einer Liste mit „geht mich nichts an"-Löchern die echten Einträge. */
export function nurEchte(
  eintraege: (Record<string, unknown> | null)[],
): Record<string, unknown>[] {
  return eintraege.filter((e): e is Record<string, unknown> => e !== null);
}

/** `YYYY-MM-DD` of an anchor (00:00 UTC of a date, see `todayStart`). */
export function day(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** Today's local date, as 00:00 UTC of that date. */
export function todayStart(): number {
  return Date.parse(`${todayLocal()}T00:00:00.000Z`);
}

/** Der nächste Wochentag (0 = So … 6 = Sa) ab heute, heute eingeschlossen. */
export function nextWeekday(weekday: number): number {
  const start = todayStart();
  const diff = (weekday - new Date(start).getUTCDay() + 7) % 7;
  return start + diff * DAY_MS;
}

/** Der letzte Wochentag bis heute, heute eingeschlossen. */
export function lastWeekday(weekday: number): number {
  const start = todayStart();
  const diff = (new Date(start).getUTCDay() - weekday + 7) % 7;
  return start - diff * DAY_MS;
}

export const iso = (at: number) => new Date(at).toISOString();
export const daysAgo = (n: number) => iso(Date.now() - n * DAY_MS);

// ── Gruppen ────────────────────────────────────────────────────────────────

/**
 * Eine Gruppe anlegen: Stammdaten, Mitglieder, Karte in der Liste, Bereiche.
 *
 * Die Karte in `aregoland_chats` ist nicht Beiwerk, sondern Bedingung: der
 * Kreis läuft ausschließlich über sie (`loadKreisGroupChats`). Ohne sie stünde
 * die Gruppe im Speicher und in keiner Liste.
 *
 * Die Kennung kommt aus `generateGroupId()` der App — eine ungebundene
 * `group-…`-Kennung. Beim Start zieht die App eine eigene Gruppe von selbst auf
 * eine gebundene `group-g…`-Kennung um und nimmt dabei alle Inhalte mit
 * (`moveGroupContentLocal`). Das ist der echte Weg der App; eine von Hand
 * gebaute gebundene Kennung wäre eine erfundene Ableitung.
 */
export function makeGroup(
  name: string,
  members: Member[],
  areas: string[],
  sortKey: number,
  meta: Record<string, unknown>,
  memberMap: Record<string, unknown>,
  chats: unknown[],
  areaConfig: Record<string, unknown>,
  ownerId: string,
): string {
  const id = generateGroupId();
  const now = iso(Date.now());
  meta[id] = { id, name, createdAt: daysAgo(120), updatedAt: daysAgo(120) };
  memberMap[id] = members.map((m) => ({
    deviceId: m.deviceId,
    displayName: m.displayName,
    role: m.deviceId === ownerId ? "owner" : "member",
  }));
  chats.push({
    id,
    name,
    avatarUrl: "",
    isGroup: true,
    lastMessage: "",
    time: "",
    sortKey,
    unreadCount: 0,
    roomId: id,
  });
  areaConfig[id] = { groupId: id, enabled: areas, updatedAt: now, setBy: ownerId };
  return id;
}

/** Ein Termin, wie ihn `aregoland_calendar_events` trägt. */
export function event(
  title: string,
  at: number,
  startTime: string,
  duration: string,
  color: string,
  invitees: Member[] | null,
  extra: Record<string, unknown> = {},
): Record<string, unknown> | null {
  // `null` heißt: dieser Eintrag geht die laufende Sicht nichts an. Nicht
  // „leer", sondern gar nicht da — er liegt ja im persönlichen Topf DIESES
  // Menschen, und wer nicht beteiligt ist, hat ihn nie bekommen.
  if (!invitees) return null;
  return {
    id: crypto.randomUUID(),
    title,
    date: day(at),
    startTime,
    duration,
    reminder: "none",
    color,
    invitees: invitees.map((m) => ({
      deviceId: m.deviceId,
      displayName: m.displayName,
      status: "accepted",
    })),
    updatedAt: iso(Date.now()),
    ...extra,
  };
}

/**
 * A task or a list entry. `members` is EVERYBODY in it, me included: the app
 * keeps my own row and the maker on every shared task, and without them the
 * first plain save turned me into a maker who takes no part (7067).
 */
export function task(
  title: string,
  members: Member[] | null,
  opts: {
    done?: boolean;
    createdDaysAgo?: number;
    completedDaysAgo?: number;
    listId?: string;
    description?: string;
    /** 4698 (0.1.119): the group it belongs to — a group task carries it, never derived from its people. */
    groupId?: string | null;
    /** Who made it — every shared task names its maker, me or somebody else. */
    invitedBy?: string;
  } = {},
): Record<string, unknown> | null {
  if (!members) return null;
  const created = daysAgo(opts.createdDaysAgo ?? 7);
  const status = opts.done ? "done" : "open";
  const shared = members.length > 1;
  if (shared && !opts.invitedBy) throw new Error(`demo_task_without_maker:${title}`);
  return {
    id: crypto.randomUUID(),
    title,
    status,
    createdAt: created,
    updatedAt: created,
    ...(opts.done ? { completedAt: daysAgo(opts.completedDaysAgo ?? 0) } : {}),
    ...(opts.listId ? { listId: opts.listId } : {}),
    ...(opts.description ? { description: opts.description } : {}),
    ...(opts.groupId ? { groupId: opts.groupId } : {}),
    ...(shared
      ? {
          invitedBy: opts.invitedBy,
          invitedMembers: members.map((m) => ({
            deviceId: m.deviceId,
            name: m.displayName,
            status,
            updatedAt: created,
          })),
        }
      : {}),
  };
}

/**
 * Alle Kreis-Inhalte in den (bereits abgetrennten) Speicher legen.
 */
export async function seedDemoKreis(people: DemoPeople): Promise<void> {
  const max: Member = { deviceId: people.max, displayName: "Max Mustermann" };
  const maria: Member = { deviceId: people.maria, displayName: "Maria Musterfrau" };
  const lea: Member = { deviceId: people.lea, displayName: "Lea Mustermann" };
  const lina: Member = { deviceId: people.lina, displayName: "Lina Mustermann" };

  // Die sechs Eltern und die drei übrigen Harz-Mitreisenden bekommen echte
  // Schlüsselpaare wie alle anderen — eine Geräte-Kennung ist der Fingerabdruck
  // eines öffentlichen Schlüssels und wird nicht ausgedacht.
  const freshId = async (): Promise<string> => {
    const { publicKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    return deriveDeviceIdFromJwk(publicKeyJwk);
  };
  const parents: Member[] = [];
  for (const displayName of PARENTS) parents.push({ deviceId: await freshId(), displayName });
  const harzOthers: Member[] = [];
  for (const displayName of HARZ_OTHERS) harzOthers.push({ deviceId: await freshId(), displayName });

  const meta: Record<string, unknown> = {};
  const ich = { max, maria, lea, lina }[people.sicht];

  /**
   * Wer außer MIR an einem Eintrag beteiligt ist — oder `null`, wenn ich es
   * gar nicht bin.
   *
   * DAS IST DIE GANZE PERSPEKTIVE, und sie ist eine Ableitung, keine vierfache
   * Fassung: Ein Termin, eine Aufgabe, eine Liste liegt im persönlichen Topf
   * dessen, den sie angeht (`aregoland_calendar_events` & Co. tragen keine
   * Gruppen-Kennung, siehe oben). Wer nicht beteiligt ist, hat den Eintrag nie
   * bekommen — er fehlt also, statt leer zu sein.
   *
   * WER ANGELEGT HAT, ist dabei immer Max, und auch das ist abgeleitet: Das
   * Datenblatt beschreibt SEINE Welt und nennt ihn den Gründer der Gruppen.
   * Wer die Klavierstunde eingetragen hat, steht dort nirgends — eine Antwort
   * darauf wäre erfunden. An einer geteilten Aufgabe steht er als `invitedBy`.
   */
  const ausMeinerSicht = (weitere: Member[]): Member[] | null => {
    const alle = [max, ...weitere];
    if (!alle.some((m) => m.deviceId === ich.deviceId)) return null;
    return alle.filter((m) => m.deviceId !== ich.deviceId);
  };

  /** Everybody in a task, me included (see `task`) — `null` when I am not in it. */
  const everybodyIn = (others: Member[]): Member[] | null =>
    ausMeinerSicht(others) ? [max, ...others] : null;

  /** Bin ich in dieser Gruppe? Sonst gibt es sie in meiner Sicht nicht. */
  const binDrin = (mitglieder: Member[]): boolean =>
    mitglieder.some((m) => m.deviceId === ich.deviceId);

  const memberMap: Record<string, unknown> = {};
  const chats: unknown[] = [];
  const areaConfig: Record<string, unknown> = {};

  // Die Mitglieder-Listen stehen im Datenblatt, Abschnitt „Gruppen". Eine
  // Gruppe, in der ich nicht bin, gibt es in meiner Sicht nicht — Maria ist
  // nicht in der Klasse 7b, die Kinder sind nur in der Familie.
  const familieMit = [max, maria, lea, lina];
  const klasseMit = [max, ...parents];
  const harzMit = [max, maria, ...harzOthers];

  const familyId = binDrin(familieMit)
    ? makeGroup(
        "Familie Mustermann",
        familieMit,
        ["events", "tasks", "lists", "moments", "pinboard"],
        Date.now(),
        meta, memberMap, chats, areaConfig, max.deviceId,
      )
    : null;
  const classId = binDrin(klasseMit)
    ? makeGroup(
        "Klasse 7b Eltern",
        klasseMit,
        ["events", "bring", "polls"],
        Date.now() - 60_000,
        meta, memberMap, chats, areaConfig, max.deviceId,
      )
    : null;
  const harzId = binDrin(harzMit)
    ? makeGroup(
        "Wochenende Harz",
        harzMit,
        ["events", "costs", "lists"],
        Date.now() - 120_000,
        meta, memberMap, chats, areaConfig, max.deviceId,
      )
    : null;

  writeLocal(GROUP_META_KEY, JSON.stringify(meta));
  writeLocal(GROUP_MEMBERS_KEY, JSON.stringify(memberMap));
  writeLocalList(CHATS_KEY, chats);
  writeLocal(GROUP_AREA_CONFIG_KEY, JSON.stringify(areaConfig));

  // ── Termine ───────────────────────────────────────────────────────────────
  // 4699 (0.1.121): made in a group, an appointment carries it — never a null.
  const inGroup = (id: string | null) => (id ? { groupId: id } : {});
  const events = [
    // Familie Mustermann
    event("Klavierstunde Lina", nextWeekday(1), "15:30", "1h", "purple", ausMeinerSicht([lina]), {
      ...inGroup(familyId),
      // „Erinnerung 3× gestellt" (Datenblatt). Der PLAN dazu liegt in
      // IndexedDB und entsteht erst beim Speichern eines Termins — vorgefüllte
      // Termine legen keinen an. Hier steht die Einstellung, und die ist es,
      // was der Mensch im Termin sieht.
      reminders: [{ preset: "1day" }, { preset: "1h" }, { preset: "10min" }],
    }),
    event("Lea Schwimmen", nextWeekday(3), "17:00", "1h", "teal", ausMeinerSicht([lea, maria]), {
      ...inGroup(familyId),
      note: "Maria bringt sie",
    }),
    // Der Pizza-Abend steht seit acht Wochen jede Woche drin: Startdatum acht
    // Wochen zurück, Serie ohne Ende. Ein `COUNT=8` wäre genau falsch — die
    // Serie wäre abgelaufen und der Termin stünde in keiner Runde mehr.
    event("Pizza-Abend", lastWeekday(5) - 56 * DAY_MS, "19:00", "2h", "orange", ausMeinerSicht([lea, lina]), {
      rrule: "FREQ=WEEKLY;INTERVAL=1",
      ...inGroup(familyId),
    }),
    event("Oma kommt", nextWeekday(0), "10:00", "allday", "pink", ausMeinerSicht([lea, lina]), inGroup(familyId)),
    // Klasse 7b Eltern
    event("Elternabend", nextWeekday(4), "19:30", "2h", "blue", ausMeinerSicht(parents), inGroup(classId)),
    event("Schulfest", nextWeekday(6) + 14 * DAY_MS, "14:00", "allday", "green", ausMeinerSicht(parents), inGroup(classId)),
    // Wochenende Harz — Freitag bis Sonntag in drei Wochen
    event(
      "Wochenende Harz",
      nextWeekday(5) + 21 * DAY_MS,
      "16:00",
      "allday",
      "teal",
      ausMeinerSicht([maria, ...harzOthers]),
      { endDate: day(nextWeekday(5) + 23 * DAY_MS), spanMode: "continuous", ...inGroup(harzId) },
    ),
  ];
  writeLocalList(CALENDAR_EVENTS_KEY, nurEchte(events));

  // ── Aufgaben ──────────────────────────────────────────────────────────────
  //
  // „Leas Schwimmsachen suchen" ist Max zugewiesen — und damit SEINE Aufgabe:
  // sie hat keine anderen Eingeladenen und steht deshalb im Alltag, nicht in der
  // Familien-Runde. Das ist die Sprache der App (Card 11.13: „die Empfänger sind
  // die Eingeladenen"), nicht eine Auslassung.
  const tasks = [
    // 4698: the family's tasks are group tasks of „Familie Mustermann" (their
    // group id); Max' own one stays an own task in Alltag.
    task("Zimmer aufräumen", everybodyIn([lea]), { createdDaysAgo: 4, groupId: familyId, invitedBy: max.deviceId }),
    task("Spülmaschine ausräumen", everybodyIn([lina]), { done: true, createdDaysAgo: 1, completedDaysAgo: 0, groupId: familyId, invitedBy: max.deviceId }),
    task("Leas Schwimmsachen suchen", everybodyIn([]), { createdDaysAgo: 2 }),
    task("Geschenk für Schulfest besorgen", everybodyIn([maria]), { createdDaysAgo: 6, groupId: familyId, invitedBy: max.deviceId }),
    task("Müll rausbringen", everybodyIn([lea]), { done: true, createdDaysAgo: 3, completedDaysAgo: 1, groupId: familyId, invitedBy: max.deviceId }),
  ];

  // ── Listen ────────────────────────────────────────────────────────────────
  const shoppingId = crypto.randomUUID();
  const packingId = crypto.randomUUID();
  const shoppingMembers = [lea, lina];
  const harzMembers = [maria, ...harzOthers];
  // Ein Listen-EINTRAG bekommt weiterhin keine Eingeladenen (Grund gleich
  // darunter) — die Sicht entscheidet hier nur, ob es ihn überhaupt gibt:
  // `null` = die Liste geht mich nichts an, `[]` = sie geht mich an und der
  // Eintrag bleibt ohne Eingeladene.
  const einkaufSicht = ausMeinerSicht(shoppingMembers) ? [] : null;
  const packSicht = ausMeinerSicht(harzMembers) ? [] : null;

  // Die EINTRÄGE einer Liste bekommen bewusst keine Eingeladenen. Sie sind
  // Aufgaben im selben Topf, und die Gruppen-Runde zieht ihre Aufgaben aus
  // ebendiesem Topf (`loadTasks()`, ohne Listen-Filter): mit Eingeladenen stünde
  // „Milch" in derselben Gruppe unter AUFGABEN. Die Liste selbst wird dadurch
  // nicht weniger geteilt — sie trägt ihre Mitglieder, und die Einträge zählt
  // sie über ihre Kennung.
  tasks.push(
    task("Milch", einkaufSicht, { listId: shoppingId }),
    task("Brot", einkaufSicht, { listId: shoppingId }),
    task("Klopapier", einkaufSicht, {
      listId: shoppingId,
      description: "Lina sagt es ist alle, Papa glaubt ihr nicht",
    }),
    task("Nudeln", einkaufSicht, { listId: shoppingId }),
    task("Apfelsaft", einkaufSicht, { listId: shoppingId, done: true, completedDaysAgo: 1 }),
    task("Zahnpasta", einkaufSicht, { listId: shoppingId, done: true, completedDaysAgo: 2 }),
    task("Regenjacken (alle vier)", packSicht, { listId: packingId }),
    task("Leas Wanderschuhe", packSicht, { listId: packingId, description: "passen die noch?" }),
    task("Kartenspiel", packSicht, { listId: packingId }),
    task("Ladekabel", packSicht, { listId: packingId, description: "letztes Mal vergessen" }),
  );
  writeLocalList(TASKS_KEY, nurEchte(tasks));

  const liste = (
    id: string,
    title: string,
    mitglieder: Member[],
    createdDaysAgo: number,
    updatedDaysAgo: number,
  ): Record<string, unknown> | null => {
    const weitere = ausMeinerSicht(mitglieder);
    if (!weitere) return null;
    return {
      id,
      title,
      createdAt: daysAgo(createdDaysAgo),
      updatedAt: daysAgo(updatedDaysAgo),
      invitedBy: max.deviceId,
      invitedMembers: weitere.map((m) => ({
        deviceId: m.deviceId, name: m.displayName, role: "editor",
      })),
    };
  };
  writeLocalList(TASK_LISTS_KEY,
    nurEchte([
      liste(shoppingId, "Einkaufen", shoppingMembers, 30, 1),
      liste(packingId, "Packliste Harz", harzMembers, 10, 2),
    ]),
  );

  // ── „Wer bringt was" (Klasse 7b) ──────────────────────────────────────────
  const bringNow = iso(Date.now());
  writeLocalList(BRING_LISTS_KEY, classId ? [
    {
      id: `bring-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      groupId: classId,
      title: "Wer bringt was — Schulfest",
      titleUpdatedAt: daysAgo(5),
      createdBy: max.deviceId,
      createdAt: daysAgo(5),
      items: [
        // „beansprucht von Max" bzw. „beansprucht" (Datenblatt). Wer den
        // zweiten beansprucht hat, steht dort nicht — also bleibt er bei dem,
        // der die Liste angelegt hat, statt eine Person zu erfinden.
        { id: "bi-kuchen", label: "Kuchen", claimedByDeviceId: max.deviceId, claimedByName: "Max Mustermann", updatedAt: daysAgo(4) },
        { id: "bi-getraenke", label: "Getränke", claimedByDeviceId: max.deviceId, claimedByName: "Max Mustermann", updatedAt: daysAgo(3) },
        { id: "bi-teller", label: "Pappteller", updatedAt: bringNow },
        { id: "bi-grill", label: "Grill", updatedAt: bringNow },
      ],
    },
  ] : []);

  // ── Pinnwand (Familie Mustermann) ─────────────────────────────────────────────
  //
  // „angepinnt" ist kein Schalter, sondern die Reihenfolge: der größte `order`
  // steht oben.
  writeLocalList(PINBOARD_KEY, familyId ? [
    { id: "pin-wlan", groupId: familyId, authorDeviceId: max.deviceId, authorName: "Max Mustermann",
      text: "WLAN-Passwort", order: 3, createdAt: daysAgo(90), updatedAt: daysAgo(90) },
    { id: "pin-notfall", groupId: familyId, authorDeviceId: max.deviceId, authorName: "Max Mustermann",
      text: "Notfallnummern — Kinderarzt, Oma", order: 2, createdAt: daysAgo(60), updatedAt: daysAgo(60) },
    { id: "pin-vertretung", groupId: familyId, authorDeviceId: max.deviceId, authorName: "Max Mustermann",
      text: "Schul-Vertretungsplan", link: "https://example.com/vertretungsplan",
      order: 1, createdAt: daysAgo(20), updatedAt: daysAgo(20) },
  ] : []);

  // ── Abstimmung (Klasse 7b) ────────────────────────────────────────────────
  //
  // Die Prozente rechnet der Balken selbst — sie gehören nicht in die Daten.
  const options = { nordsee: "po-nordsee", harz: "po-harz", berlin: "po-berlin" };
  const voters = [
    { member: max, choice: "harz" as const },
    ...parents.map((p) => ({ member: p, choice: VOTES[p.displayName] })),
  ];
  writeLocalList(POLLS_KEY, classId ? [
    {
      id: "poll-klassenfahrt",
      groupId: classId,
      question: "Wohin auf Klassenfahrt?",
      options: [
        { id: options.nordsee, label: "Nordsee" },
        { id: options.harz, label: "Harz" },
        { id: options.berlin, label: "Berlin-Stadtführung" },
      ],
      multi: false,
      votes: voters.map((v) => ({
        voterDeviceId: v.member.deviceId,
        voterName: v.member.displayName,
        optionIds: [options[v.choice]],
        updatedAt: daysAgo(7),
      })),
      createdBy: max.deviceId,
      createdAt: daysAgo(9),
      updatedAt: daysAgo(9),
    },
  ] : []);

  // ── Kosten teilen (Wochenende Harz) ───────────────────────────────────────
  //
  // Beträge in CENT, ganzzahlig. Fünf Teilnehmer, gleich geteilt: 353,40 € →
  // 70,68 € je Person, und die drei Posten gehen ohne Restcent auf
  // (24000/5, 6840/5, 4500/5). Die Ausgleichs-Zahlen rechnet `computeDebts`
  // selbst — hier stehen nur die Posten.
  const costMembers = [max, maria, ...harzOthers];
  const participants = costMembers.map((m) => ({ deviceId: m.deviceId, name: m.displayName }));
  const expense = (note: string, cents: number, payer: Member, daysBack: number) => ({
    id: `exp-${note.toLowerCase()}`,
    groupId: harzId,
    note,
    amountCents: cents,
    payerDeviceId: payer.deviceId,
    payerName: payer.displayName,
    participants,
    splitMode: "equal",
    createdBy: payer.deviceId,
    createdAt: daysAgo(daysBack),
    updatedAt: daysAgo(daysBack),
  });
  writeLocalList(COST_EXPENSES_KEY, harzId ? [
    expense("Hütte", 24000, max, 12),
    expense("Einkauf", 6840, maria, 8),
    expense("Benzin", 4500, max, 8),
  ] : []);

  // ── Taschengeld und Belohnung ─────────────────────────────────────────────
  //
  // Sie hängen am KIND, nicht an einer Gruppe. Wer welche sieht, folgt daraus:
  // der Verwalter die seiner Kinder, das Kind sein eigenes (read-only, 11.10),
  // und Maria gar keine — sie verwaltet niemanden. Eine Sicht, in der beide
  // Kinder-Kassen bei einer Nicht-Verwalterin stünden, wäre eine erfundene
  // Oberfläche.
  const kennung: Record<string, string> = {
    max: max.deviceId, maria: maria.deviceId, lea: lea.deviceId, lina: lina.deviceId,
  };
  const kassen = MENSCHEN.filter(
    (m) => m.taschengeld !== null && (m.id === people.sicht || m.verwalter.includes(people.sicht)),
  );
  seedPocketMoney(
    kassen.map((m) => ({ childId: kennung[m.id], ...m.taschengeld! })),
    max.deviceId,
  );
  seedRewards(
    kassen.map((m) => ({ childId: kennung[m.id], punkte: m.belohnung ?? 0 })),
    max.deviceId,
  );
}

/**
 * Taschengeld (Datenblatt): Lea 5,00 € je Woche, Stand 18,50 €; Lina 2,50 € je
 * Woche, Stand 7,00 €.
 *
 * Der STAND liegt nirgends als Zahl — er wird aus dem Kassenbuch gerechnet
 * (`pocketMoneyBalanceCents`). Er entsteht hier also aus Gutschriften minus
 * einer Ausgabe; anders käme kein Stand heraus, der kein Vielfaches des
 * Wochenbetrags ist.
 *
 * Die Gutschriften liegen NICHT im Buch: die App rechnet sie aus der
 * Einstellung (11.14). Die Einstellung trägt darum schon ihre (leere)
 * Vorgeschichte und beginnt am ersten Gutschrift-Tag — ohne `history` wäre sie
 * Altbestand, und der Kreis höbe sie beim ersten Öffnen neu an.
 *
 * Die Ausgabe trägt keinen Zweck: das Datenblatt nennt keinen, und ein
 * erfundener wäre genau das, was hier nicht sein soll.
 */
export function seedPocketMoney(
  plan: { childId: string; wochenCent: number; gutschriften: number; ausgabeCent: number }[],
  guardian: string,
): void {
  const WEEKDAY = 6; // Samstag
  const configs: Record<string, unknown> = {};
  const ledger: Record<string, unknown>[] = [];


  for (const p of plan) {
    const last = lastWeekday(WEEKDAY);
    const dates: string[] = [];
    for (let i = p.gutschriften - 1; i >= 0; i--) dates.push(day(last - i * 7 * DAY_MS));
    configs[p.childId] = {
      childId: p.childId,
      amountCents: p.wochenCent,
      rhythm: "weekly",
      weekday: WEEKDAY,
      startDate: dates[0],
      active: true,
      configuredBy: guardian,
      updatedAt: iso(last),
      history: [],
      carried: [],
    };
    ledger.push({
      id: `pmx-${p.childId}`,
      childId: p.childId,
      kind: "expense",
      amountCents: p.ausgabeCent,
      date: day(todayStart() - 2 * DAY_MS),
      createdBy: guardian,
      createdAt: daysAgo(2),
    });
  }

  writeLocal(POCKET_MONEY_CONFIG_KEY, JSON.stringify(configs));
  writeLocalList(POCKET_MONEY_LEDGER_KEY, ledger);
}

/**
 * Belohnungs-Punkte (Datenblatt): Lea 12, Lina 15.
 *
 * Ein Punkt ist ein Eintrag — `points` wird beim Lesen ohnehin hart auf 1
 * gesetzt. Wofür der Punkt vergeben wurde, sagt das Datenblatt nicht, also
 * bleibt `taskTitle` leer statt erfunden.
 */
export function seedRewards(plan: { childId: string; punkte: number }[], guardian: string): void {
  const awards: Record<string, unknown>[] = [];
  // Die Tage liegen mit Lücken, nicht am Stück — und das ist Absicht. Die
  // App rechnet daraus eine TAGES-Serie („lückenlose Kette bis heute oder
  // gestern", `deriveRewardStreak`), beschriftet sie aber als „{{count}} Wochen
  // in Folge". Fünfzehn Punkte an fünfzehn Tagen ergäben damit den Satz
  // „15 Wochen in Folge" — eine falsche Aussage, mitten im Bild eines Videos.
  // Der Fehler gehört der App und ist gemeldet; die Demo führt ihn nicht vor.
  const add = (childDeviceId: string, count: number) => {
    for (let i = 0; i < count; i++) {
      const d = day(todayStart() - (3 + i * 2) * DAY_MS);
      awards.push({
        id: `reward-${childDeviceId}-${i}`,
        childDeviceId,
        points: 1,
        day: d,
        awardedBy: guardian,
        updatedAt: `${d}T18:00:00.000Z`,
      });
    }
  };
  for (const p of plan) add(p.childId, p.punkte);
  writeLocalList(FAMILY_REWARDS_KEY, awards);
}
