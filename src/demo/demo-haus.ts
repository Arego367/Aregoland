/**
 * The demo's invented house „TSV Lindenau“ (5527ce, designer order; Aras
 * Q1820: the demo brings an invented house like its circles). Only where the
 * demo-stadt people exist (dev and the local dev server, 5527cr): seen as one
 * of them, or as the ?demo=1 visitor Max Mustermann, a plain member.
 *
 * Two halves, because the house's record is the core's (newHouseRecord, the
 * store's lifts) and the core starts only after the demo seed (main.tsx):
 *
 * 1. `planDemoHaus` runs inside the seed, where the people's device ids are
 *    made (my contacts' ids, a fresh real id for everyone else). It keeps
 *    only who is who — nothing is written.
 * 2. `seedDemoHaus` runs once the core stands and builds the house with the
 *    app's own builders (newHouseRecord, createGlobalChannel, saveSpaces,
 *    saveSpaceChatMessage; the messages signed with their authors' own
 *    pairs, `demoKeysOf`). Like everything of the demo it lives in the
 *    demo's own store and never leaves the device.
 *
 * The house has no node entry by design (CEO 5527cq): the node list is a read
 * of our server, which the demo does not answer, so „Knoten“ shows what it
 * shows when the server cannot be reached.
 */
import { nextWeekday, todayStart, type Member } from "./demo-kreis";
import { STADT_HAUS, hausMitglieder, stadtFreigegeben } from "./demo-stadt";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

interface HousePlan {
  /** The table id of the person I am, or null for the ?demo=1 visitor. */
  me: string | null;
  /** My own device id. */
  myDeviceId: string;
  /** Every house member of the table by its id (me included). */
  people: Record<string, Member>;
  /** The ?demo=1 visitor as a plain member, else null. */
  visitor: Member | null;
}

let plan: HousePlan | null = null;

/**
 * Keeps who sits in the house, from the view's person `me` (a table id) or,
 * with `me` null, for the ?demo=1 visitor `visitor`. A child of the table is
 * no member, so its view has no house; off dev nothing is planned.
 */
export async function planDemoHaus(o: {
  me: string | null;
  myDeviceId: string;
  idOf: (id: string) => Promise<Member>;
  visitor?: Member;
}): Promise<void> {
  plan = null;
  if (!stadtFreigegeben()) return;
  const members = hausMitglieder();
  if (o.me !== null && !members.includes(o.me)) return;
  if (o.me === null && !o.visitor) return;
  const people: Record<string, Member> = {};
  for (const id of members) people[id] = await o.idOf(id);
  plan = { me: o.me, myDeviceId: o.myDeviceId, people, visitor: o.me === null ? o.visitor ?? null : null };
}

/** Builds the planned house — once the core stands (main.tsx, demo branch). */
export async function seedDemoHaus(): Promise<void> {
  const p = plan;
  plan = null;
  if (!p) return;
  const [{ newHouseRecord }, domain, { createSpaceItemId }, { saveSpaceChatMessage, signSpaceChatMessage }, { demoKeysOf }] = await Promise.all([
    import("@/app/lib/house-actions"),
    import("@/app/lib/spaces-domain"),
    import("@/app/lib/space-id"),
    import("@/app/lib/space-chats"),
    import("./demo-data"),
  ]);
  const { getTemplate, loadSpaces, saveSpaces } = domain;
  type Space = import("@/app/lib/spaces-domain").Space;
  type SpaceChannel = import("@/app/lib/spaces-domain").SpaceChannel;
  type SpaceMember = import("@/app/lib/spaces-domain").SpaceMember;
  type ShareableName = import("@/app/lib/shareable-name").ShareableName;

  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const founder = p.people[STADT_HAUS.gruender];
  const tmpl = getTemplate("club");
  const record: Space = await newHouseRecord({
    founderId: founder.deviceId,
    name: STADT_HAUS.name,
    description: STADT_HAUS.beschreibung,
    template: "club",
    color: tmpl.gradient,
    tags: [],
    features: { ...tmpl.defaultFeatures, rooms: true, tasks: true, events: true, news: true, wishes: true, publicVisibility: false },
  });
  const id = record.id;
  const createdAt = iso(now - 400 * DAY_MS);

  // The roster: founder, admins, every other adult a plain member holding the
  // club template's role „Mitglied“ (a member without a house role is a guest
  // of the antechamber, 6091ba), the visitor too.
  const { default: i18n } = await import("@/i18n/i18n");
  const memberRoleName = i18n.t("spaces.templateRole_member");
  const plainRole = record.customRoles.some((r) => r.name === memberRoleName) ? memberRoleName : "guest";
  const roleOf = (pid: string | null): string =>
    pid === STADT_HAUS.gruender ? "founder" : pid !== null && STADT_HAUS.admins.includes(pid) ? "admin" : plainRole;
  const member = (m: Member, role: string, joinedDaysAgo: number): SpaceMember => ({
    deviceId: m.deviceId,
    displayName: m.displayName as ShareableName,
    // A house role stands in `role` as its name, as the role picker writes it.
    role: role as SpaceMember["role"],
    ...(role === "founder" || role === "admin" || role === "guest" ? {} : { roles: [role] }),
    joinedAt: iso(now - joinedDaysAgo * DAY_MS),
  });
  const members: SpaceMember[] = Object.entries(p.people).map(([pid, m], i) =>
    member(m, roleOf(pid), pid === STADT_HAUS.gruender ? 400 : 380 - i * 9));
  if (p.visitor) members.push(member(p.visitor, plainRole, 30));

  // The channels: the record's global one, then the table's others.
  const allRoles = ["founder", "admin", plainRole];
  const boardRoles = ["founder", "admin"];
  const channelOf = new Map<string, SpaceChannel>();
  const channels: SpaceChannel[] = [];
  for (const k of STADT_HAUS.kanaele) {
    const own = k.global ? record.channels.find((c) => c.isGlobal) : undefined;
    const ch: SpaceChannel = own
      ? { ...own, createdAt }
      : {
        id: createSpaceItemId("ch"),
        spaceId: id,
        name: k.name,
        isGlobal: false,
        readRoles: k.vorstand ? boardRoles : allRoles,
        writeRoles: k.vorstand ? boardRoles : allRoles,
        createdAt,
        unreadCount: 0,
      };
    channelOf.set(k.name, ch);
    channels.push(ch);
  }

  // The rooms, each with its general channel as the app makes it.
  const rooms = STADT_HAUS.raeume.map((r) => {
    const roomId = createSpaceItemId("sub");
    const roles = r.vorstand ? boardRoles : allRoles;
    return {
      id: roomId,
      spaceId: id,
      name: r.name,
      creatorId: founder.deviceId,
      memberIds: r.mitglieder.map((pid) => p.people[pid]?.deviceId).filter((d): d is string => !!d),
      channels: [{
        id: `ch-sub-${roomId}`, spaceId: id, name: r.name, isGlobal: false,
        readRoles: roles, writeRoles: roles, createdAt, unreadCount: 0,
      }],
      createdAt,
    };
  });

  // News and events are the house's posts (cards 6.39, 6.55), newest first.
  type SpacePost = import("@/app/lib/spaces-domain").SpacePost;
  const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const dayOfDate = (days: number) => {
    const d = new Date(todayStart() + days * DAY_MS);
    return `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.`;
  };
  const posts: SpacePost[] = [];
  for (const b of STADT_HAUS.beitraege) {
    const author = p.people[b.von];
    posts.push({
      id: createSpaceItemId("post"),
      authorId: author.deviceId,
      authorName: author.displayName as ShareableName,
      authorRole: roleOf(b.von) as SpaceMember["role"],
      title: b.titel,
      text: b.inTagen === undefined ? b.text : b.text.replace("{datum}", dayOfDate(b.inTagen)),
      badge: b.art,
      pinned: !!b.angeheftet,
      upvotes: b.gefaellt.map((pid) => p.people[pid]?.deviceId).filter((d): d is string => !!d),
      comments: [],
      createdAt: iso(now - b.vorTagen * DAY_MS),
    });
  }
  for (const t of STADT_HAUS.termine) {
    const at = nextWeekday(t.wochentag) + (t.inWochen ?? 0) * 7 * DAY_MS;
    posts.push({
      id: createSpaceItemId("post"),
      authorId: founder.deviceId,
      authorName: founder.displayName as ShareableName,
      authorRole: "founder",
      title: t.titel,
      text: "",
      badge: "event",
      pinned: false,
      upvotes: [],
      comments: [],
      createdAt: iso(now - 20 * DAY_MS),
      rsvp: {},
      eventDate: ymd(at),
      eventTime: t.zeit,
      eventLocation: t.ort,
      duration: t.dauer,
      ...(t.minuten ? { customDurationMinutes: t.minuten } : {}),
      ...(t.woechentlich ? { rrule: "FREQ=WEEKLY;INTERVAL=1" } : {}),
      visibleToAll: true,
    });
  }
  posts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const space: Space = { ...record, members, channels, rooms, posts, createdAt };
  if (!saveSpaces([...loadSpaces().filter((s) => s.id !== id), space])) throw new Error("demo_haus_not_saved");

  // The house's tasks (card 6.34), through the app's own door.
  const { addRoomTask } = await import("@/app/lib/room-tasks");
  for (const a of STADT_HAUS.aufgaben) {
    addRoomTask(id, {
      title: a.titel,
      assignedTo: a.fuer.map((pid) => p.people[pid]?.deviceId).filter((d): d is string => !!d),
      createdBy: p.people[a.von].deviceId,
      visibleToAll: true,
    });
  }

  // The wishes (card 6.135): each wish, every voter's one ballot, the house's answer.
  const wishes = await import("@/app/lib/space-wishes");
  const { WISH_RULE_DEFAULTS } = await import("@/app/lib/space-wishes-rules");
  const category = WISH_RULE_DEFAULTS.categories[0] ?? "";
  const ballots = new Map<string, { votes: Record<string, "ja" | "nein">; egal: string[] }>();
  for (const w of STADT_HAUS.wuensche) {
    const wishId = crypto.randomUUID();
    const at = iso(now - w.vorTagen * DAY_MS);
    wishes.storeWishRecord("wish", {
      id: wishId, spaceId: id, updatedAt: at, createdAt: at,
      text: w.text, category, authorId: p.people[w.von].deviceId,
    });
    for (const [pid, vote] of Object.entries(w.stimmen)) {
      const b = ballots.get(pid) ?? { votes: {}, egal: [] };
      if (vote === "egal") b.egal.push(wishId);
      else b.votes[wishId] = vote;
      ballots.set(pid, b);
    }
    if (w.antwort) {
      wishes.storeWishRecord("verdict", {
        id: wishes.verdictId(wishId), spaceId: id, updatedAt: iso(now - (w.vorTagen - 2) * DAY_MS),
        itemId: wishId, itemKind: "wish", status: w.antwort.status, reason: w.antwort.text,
        byId: p.people[w.antwort.von].deviceId,
      });
    }
  }
  for (const [pid, b] of ballots) {
    const voterId = p.people[pid].deviceId;
    wishes.storeWishRecord("ballot", {
      id: wishes.ballotId(voterId), spaceId: id, updatedAt: iso(now - DAY_MS),
      voterId, votes: b.votes, ...(b.egal.length ? { egal: b.egal } : {}),
    });
  }

  // The messages — only what my role may read lies on my device.
  const myRole = roleOf(p.me);
  for (const k of STADT_HAUS.kanaele) {
    const ch = channelOf.get(k.name)!;
    if (!ch.readRoles.includes(myRole)) continue;
    for (const n of k.nachrichten) {
      const author = p.people[n.von];
      if (!author) continue;
      const msg = {
        id: crypto.randomUUID(),
        channelId: ch.id,
        authorId: author.deviceId,
        authorName: author.displayName as ShareableName,
        text: n.text,
        timestamp: iso(now - n.vorMinuten * MINUTE_MS),
        type: "text" as const,
      };
      // Signed with the author's own pair, as the author's device would.
      const keys = demoKeysOf(author.deviceId);
      await saveSpaceChatMessage(ch.id, keys
        ? await signSpaceChatMessage(msg, { privateKeyJwk: keys.privateKeyJwk }, keys.publicKeyJwk)
        : msg);
    }
  }
}
