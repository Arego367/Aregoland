/**
 * The Nest invitation (5737b; plan 5594c D1, ceo 5594d; design 5592; card 10
 * 10.77): the owner offers a place on the own Nest to a contact, the contact
 * keeps the offer until answered or gone.
 *
 * **Owner side.** {@link inviteToNest} opens a place on the own Nest
 * (`POST /nest/places`, body sealed with the account's byte key — the Nest
 * answers `{ id, tag, claim, deviceId, publicKeyJwk, keyHalf, share, until }`
 * sealed the same way), notes the invitation in the owner's pot
 * `nest_invite_sent` (so any own device can tell a real answer from a made-up
 * one) and hands the invitation to the outbox ({@link NEST_INVITE_SEND_EVENT},
 * row `nest-invite`). {@link takeNestInviteAnswer} takes the contact's
 * „declined" (row `nest-invite-answer`): only from a device of the person the
 * place was offered to, only for a place still `invited` on the own Nest — then
 * the place is withdrawn (`DELETE /nest/places/<id>`). A DELETE on an ACTIVE
 * place would start its removal (10.81), so the state is read first.
 *
 * **Guest side.** {@link takeNestInvite} keeps an offer in the pot `nest_invite`
 * — it travels to the guest's own devices, so the card shows on all of them.
 * {@link answerNestInvite} writes the answer into the same entry (last write
 * wins), so an answer on one device clears the card on the others; a decline
 * goes to the owner ({@link NEST_INVITE_ANSWER_SEND_EVENT}). Every device drops
 * an entry at its `until` (the claim's end, 7 days, 5736) by itself
 * ({@link sweepNestInvites}); the pot takes no entry past it.
 *
 * **Pending per line.** Both rows wait in the travelling pot like the family
 * round (family `house`, queues `nest-invite` / `nest-invite-answer`), one entry
 * per place and line, the newest kept; cleared only by the receipt (`ack`).
 *
 * No interface here: the owner's form lives in the Nest page's „Gäste" card
 * (5354a), the guest's card on the Wolke (5739); the wiring to the pair line
 * is 5737c.
 */
import { definePot, registerJsonArrayPot, syncUpsert } from "@/app/lib/sync-engine";
import { localKey, readLocalList, writeLocal } from "@/app/lib/local-store";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { registerAskSource } from "@/app/lib/delivery-ask";
import {
  announceCirclePending, receiptQueue, stampReceipt, type ReceiptQueueOps, type WithReceipt,
} from "@/app/lib/circle-receipts";
import { loadCircleQueue, mayDeliverCircleItem, writeCircleQueue } from "@/app/lib/circle-pot";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";

/** 5737b: the rules are the core's (card Cloud part `nestInvite`, `core/src/cards/cloud/nest_invite.rs`). */
const ask = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestInvite: { q, ...args } });
const jt = (v: unknown): string => JSON.stringify(v ?? null);

/* ────────────────────────────────────────────────────────────────────────────
 * What travels
 * ──────────────────────────────────────────────────────────────────────────── */

/** The offer as it travels to the contact's devices (row `nest-invite`). */
export interface NestInvite {
  /** The place's id on the owner's Nest — the invitation's id everywhere. */
  placeId: string;
  /** The owner's Nest address the place was opened at. */
  nest: string;
  /** The owner's Nest's own device id, when known (the guest may reach it over its line). */
  nestDeviceId: string | null;
  /** The place's OWN device id and public key (never the Nest's). */
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  /** The place's key bound to its tag (`nestKeyHalf`, 10.13). */
  keyHalf: string;
  /** `X-Nest-Place` of the claim. */
  tag: string;
  /** The one-time claim secret (32 bytes, base64url). */
  claim: string;
  /** The claim's end, ms since epoch. */
  until: number;
  /** The share in bytes, or null (the Nest's default). */
  share: number | null;
  /** A child's place (10.80): the child's device takes it by itself. */
  child: boolean;
  /** The name the owner sends along. */
  ownerName: ShareableName;
  /** The owner's device that opened the place. */
  ownerDeviceId: string;
  sentAt: string;
}

/** The contact's answer back (row `nest-invite-answer`). Accepting needs none. */
export interface NestInviteAnswer {
  placeId: string;
  nest: string;
  decision: "declined";
  answeredAt: string;
}

/** The guest's entry: the offer and, once given, the answer. */
export interface HeldNestInvite extends NestInvite {
  id: string;
  answer?: "accepted" | "declined";
  updatedAt: string;
}

/** The owner's note of an offer made (pot `nest_invite_sent`). */
export interface SentNestInvite {
  id: string;
  placeId: string;
  nest: string;
  /** The contact the place was offered to (any device id of that person). */
  contactDeviceId: string;
  until: number;
  /** Set once the place was withdrawn after a decline. */
  withdrawn?: boolean;
  updatedAt: string;
}

/** Does an offer have the shape the Nest gave it, and is it still good at `now`? */
export function isNestInvite(v: unknown, now: number = Date.now()): v is NestInvite {
  return ask<boolean>("offer", { offer: jt(v), now });
}

export function isNestInviteAnswer(v: unknown): v is NestInviteAnswer {
  return ask<boolean>("answer", { answer: jt(v) });
}

/** Only the fields that travel — nothing a store added. */
export function wireNestInvite(i: NestInvite): NestInvite {
  return {
    placeId: i.placeId, nest: i.nest, nestDeviceId: i.nestDeviceId, deviceId: i.deviceId, publicKeyJwk: i.publicKeyJwk,
    keyHalf: i.keyHalf, tag: i.tag, claim: i.claim, until: i.until, share: i.share, child: i.child,
    ownerName: i.ownerName, ownerDeviceId: i.ownerDeviceId, sentAt: i.sentAt,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * Events (the outbox listens, 5737c; the interface refreshes)
 * ──────────────────────────────────────────────────────────────────────────── */

/** detail `{ invite: NestInvite, contactDeviceId: string }` — send the offer. */
export const NEST_INVITE_SEND_EVENT = "aregoland-send-nest-invite";
/** detail `{ answer: NestInviteAnswer, ownerDeviceId: string }` — send the decline. */
export const NEST_INVITE_ANSWER_SEND_EVENT = "aregoland-send-nest-invite-answer";
/** The guest's held offers changed. */
export const NEST_INVITES_EVENT = "aregoland-nest-invites-changed";
/** The owner's sent offers changed. */
export const NEST_INVITES_SENT_EVENT = "aregoland-nest-invites-sent-changed";

function fire(name: string, detail?: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(detail === undefined ? new Event(name) : new CustomEvent(name, { detail }));
  } catch { /* noop */ }
}

/* ────────────────────────────────────────────────────────────────────────────
 * Guest side — the pot `nest_invite`
 * ──────────────────────────────────────────────────────────────────────────── */

const HELD_KEY = localKey("aregoland_nest_invites", { travels: "pot", pot: "nest_invite" });
const POT_HELD = definePot<HeldNestInvite>("nest_invite");

/** The invitation's id: the place on that Nest. */
export function nestInviteId(nest: string, placeId: string): string {
  return ask<string | null>("id", { nest: String(nest), placeId: String(placeId) }) ?? `${nest}#${placeId}`;
}

function isHeld(v: unknown, now: number): v is HeldNestInvite {
  return ask<boolean>("held", { entry: jt(v), now });
}

function readHeld(): HeldNestInvite[] {
  return readLocalList<HeldNestInvite>(HELD_KEY);
}

function writeHeld(all: HeldNestInvite[]): boolean {
  if (!writeLocal(HELD_KEY, JSON.stringify(all))) return false;
  fire(NEST_INVITES_EVENT);
  return true;
}

/**
 * An offer that came over the pair line (5737c checks first that the sender is
 * a contact and that `ownerDeviceId` is the sender's account). Kept once per
 * place: the same offer again changes nothing, and an answered one is never
 * opened again. `false`: not taken (malformed, gone, or the store refused).
 */
export function takeNestInvite(raw: unknown, now: number = Date.now()): boolean {
  const all = readHeld();
  const verdict = ask<"new" | "have" | "refuse">("take", { offer: jt(raw), ids: jt(all.map((h) => h.id)), now });
  if (verdict === "refuse") return false;
  if (verdict === "have") return true; // already held, answered or not — the receipt may go
  const invite = wireNestInvite(raw as NestInvite);
  const id = nestInviteId(invite.nest, invite.placeId);
  const held: HeldNestInvite = { ...invite, id, updatedAt: invite.sentAt };
  if (!writeHeld([...all, held])) return false;
  syncUpsert(POT_HELD, held);
  return true;
}

/** The offers waiting for an answer at `now`, oldest first. */
export function openNestInvites(now: number = Date.now()): HeldNestInvite[] {
  return readHeld().filter((h) => isHeld(h, now) && !h.answer).sort((a, b) => a.sentAt.localeCompare(b.sentAt));
}

/** One held offer by id (also answered), or null. */
export function heldNestInvite(id: string, now: number = Date.now()): HeldNestInvite | null {
  return readHeld().find((h) => h.id === id && isHeld(h, now)) ?? null;
}

/**
 * The guest's answer, on this device and — through the pot — on every own
 * device. A decline goes to the owner. `null`: no open offer under `id`
 * (gone, answered already, or the store refused).
 */
export function answerNestInvite(id: string, answer: "accepted" | "declined", now: number = Date.now()): HeldNestInvite | null {
  const all = readHeld();
  const idx = all.findIndex((h) => h.id === id && isHeld(h, now) && !h.answer);
  if (idx < 0) return null;
  // Strictly newer than what it replaces, so the pot's last write wins.
  const at = ask<number>("stamp", { updatedMs: Date.parse(all[idx].updatedAt), now });
  const next: HeldNestInvite = { ...all[idx], answer, updatedAt: new Date(at).toISOString() };
  const out = [...all];
  out[idx] = next;
  if (!writeHeld(out)) return null;
  syncUpsert(POT_HELD, next);
  if (answer === "declined") {
    const msg: NestInviteAnswer = { placeId: next.placeId, nest: next.nest, decision: "declined", answeredAt: next.updatedAt };
    fire(NEST_INVITE_ANSWER_SEND_EVENT, { answer: msg, ownerDeviceId: next.ownerDeviceId });
  }
  return next;
}

/** Drop every held offer past its `until` — on this device only, each device does it itself. Returns how many went. */
export function sweepNestInvites(now: number = Date.now()): number {
  const all = readHeld();
  const kept = all.filter((h) => isHeld(h, now));
  if (kept.length === all.length) return 0;
  return writeHeld(kept) ? all.length - kept.length : 0;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Owner side — open, send, take the decline
 * ──────────────────────────────────────────────────────────────────────────── */

const SENT_KEY = localKey("aregoland_nest_invites_sent", { travels: "pot", pot: "nest_invite_sent" });
const POT_SENT = definePot<SentNestInvite>("nest_invite_sent");

function isSent(v: unknown, now: number): v is SentNestInvite {
  return ask<boolean>("sent", { entry: jt(v), now });
}

function readSent(): SentNestInvite[] {
  return readLocalList<SentNestInvite>(SENT_KEY);
}

function putSent(entry: SentNestInvite, now: number): boolean {
  const all = readSent().filter((s) => s.id !== entry.id && isSent(s, now));
  if (!writeLocal(SENT_KEY, JSON.stringify([...all, entry]))) return false;
  syncUpsert(POT_SENT, entry);
  fire(NEST_INVITES_SENT_EVENT);
  return true;
}

/** The owner's open offers (not withdrawn, not past `until`). */
export function sentNestInvites(now: number = Date.now()): SentNestInvite[] {
  return readSent().filter((s) => isSent(s, now) && !s.withdrawn);
}

/** The Nest calls the owner side needs — the real ones by default, a stand-in in the smoke. */
export interface NestPlaceDoors {
  /** Own Nest addresses (owner places), with the Nest's device id when bound. */
  endpoints(): { url: string; deviceId: string | null }[];
  /** `POST /nest/places` on `nest`: the place, or a reason it did not open. */
  open(nest: string, body: { name: string; child: boolean; share: number | null }): Promise<
    | { ok: true; place: { id: string; tag: string; claim: string; deviceId: string; publicKeyJwk: JsonWebKey; keyHalf: string; share: number | null; until: number } }
    | { ok: false; error: string }
  >;
  /** The state of a place in `GET /nest/guests`: `invited`, `active`, or null (not there). */
  stateOf(nest: string, placeId: string): Promise<"invited" | "active" | null>;
  /** `DELETE /nest/places/<id>`: true on 200 or 404 (gone already). */
  withdraw(nest: string, placeId: string): Promise<boolean>;
  /** Is `deviceId` a device of the same person as `contactDeviceId`? */
  samePerson(deviceId: string, contactDeviceId: string): boolean;
}

let doors: NestPlaceDoors | null = null;

/** The smoke sets stand-ins; the app's are built on first use. */
export function setNestPlaceDoors(d: NestPlaceDoors | null): void {
  doors = d;
}

async function realDoors(): Promise<NestPlaceDoors> {
  if (doors) return doors;
  const [{ getNestByteTransport }, { nestFetch }, crypto, { getAccountSecret }, { getEudiHash }, { buildDeliveryIndex }] = await Promise.all([
    import("@/app/lib/nest/nest-byte-transport"),
    import("@/app/lib/nest/nest-auth"),
    import("@/app/lib/nest/nest-byte-crypto"),
    import("@/app/auth/account-secret"),
    import("@/app/auth/identity"),
    import("@/app/lib/delivery-targets"),
  ]);
  const material = async () => {
    const secret = getAccountSecret();
    const hash = getEudiHash();
    if (!secret || !hash) throw new Error("nest-invite: no account secret or account hash on this device");
    return crypto.deriveNestByteMaterial(hash, secret);
  };
  const base = (nest: string) => nest.replace(/\/+$/, "");
  const call = async (url: string, method: string, body: unknown = null) => {
    const mat = await material();
    return nestFetch(url, {
      method,
      headers: body == null ? {} : { "Content-Type": "application/octet-stream" },
      body: body == null ? undefined : await crypto.sealPiece(mat.key, new TextEncoder().encode(JSON.stringify(body))) as BodyInit,
      signal: AbortSignal.timeout(15_000),
    }, mat.authToken);
  };
  return (doors = {
    endpoints: () => getNestByteTransport().getEndpoints().map((ep) => ({ url: ep.url, deviceId: ep.deviceId ?? null })),
    async open(nest, body) {
      const res = await call(`${base(nest)}/nest/places`, "POST", body);
      if (!res.ok) {
        const e = await res.json().catch(() => null) as { error?: string } | null;
        return { ok: false, error: e?.error ?? `http_${res.status}` };
      }
      const mat = await material();
      const plain = await crypto.openPiece(mat.key, new Uint8Array(await res.arrayBuffer()));
      if (!plain) return { ok: false, error: "unreadable" };
      const p = (JSON.parse(new TextDecoder().decode(plain)) as { place?: unknown }).place as
        { id: string; tag: string; claim: string; deviceId: string; publicKeyJwk: JsonWebKey; keyHalf: string; share: number | null; until: number } | undefined;
      return p ? { ok: true, place: p } : { ok: false, error: "no_place" };
    },
    async stateOf(nest, placeId) {
      const res = await call(`${base(nest)}/nest/guests`, "GET");
      if (!res.ok) throw new Error(`nest-invite: guest list ${res.status}`);
      const view = await res.json() as { guests?: { id?: string; state?: string }[] };
      const row = view.guests?.find((g) => g.id === placeId);
      return row?.state === "invited" || row?.state === "active" ? row.state : null;
    },
    async withdraw(nest, placeId) {
      const res = await call(`${base(nest)}/nest/places/${encodeURIComponent(placeId)}`, "DELETE");
      return res.status === 200 || res.status === 404;
    },
    samePerson(deviceId, contactDeviceId) {
      return buildDeliveryIndex().devicesOf(contactDeviceId).includes(deviceId);
    },
  });
}

/** Why an offer could not be made. */
export type NestInviteRefusal = "no_nest" | "full" | "over_limit" | "no_limit" | "no_own_disk" | "not_stored" | "failed";

/**
 * Open a place on the own Nest for `contactDeviceId` and hand the offer to
 * the outbox. The first own Nest that opens one is taken; a Nest that is a
 * guest place, older than 1.48 or out of reach is passed over.
 */
export async function inviteToNest(opts: {
  contactDeviceId: string;
  /** The place's name on the owner's guest list (the contact's name). */
  name: string;
  child: boolean;
  share: number | null;
  ownerName: ShareableName;
  ownerDeviceId: string;
  now?: number;
}): Promise<{ ok: true; invite: NestInvite } | { ok: false; reason: NestInviteRefusal }> {
  const d = await realDoors();
  let refused: NestInviteRefusal = "no_nest";
  for (const ep of d.endpoints()) {
    let opened: Awaited<ReturnType<NestPlaceDoors["open"]>>;
    try {
      opened = await d.open(ep.url, { name: opts.name, child: opts.child, share: opts.share });
    } catch {
      continue; // out of reach now
    }
    if (!opened.ok) {
      if (opened.error === "full" || opened.error === "over_limit" || opened.error === "no_limit" || opened.error === "no_own_disk") refused = opened.error;
      continue;
    }
    const p = opened.place;
    const now = opts.now ?? Date.now();
    const invite: NestInvite = {
      placeId: p.id, nest: ep.url, nestDeviceId: ep.deviceId, deviceId: p.deviceId, publicKeyJwk: p.publicKeyJwk,
      keyHalf: p.keyHalf, tag: p.tag, claim: p.claim, until: p.until, share: p.share ?? null, child: opts.child,
      ownerName: opts.ownerName, ownerDeviceId: opts.ownerDeviceId, sentAt: new Date(now).toISOString(),
    };
    if (!isNestInvite(invite, now)) {
      await d.withdraw(ep.url, p.id).catch(() => false);
      return { ok: false, reason: "failed" };
    }
    const note: SentNestInvite = {
      id: nestInviteId(ep.url, p.id), placeId: p.id, nest: ep.url, contactDeviceId: opts.contactDeviceId,
      until: p.until, updatedAt: invite.sentAt,
    };
    if (!putSent(note, now)) {
      // Without the note no own device could take the answer: no offer.
      await d.withdraw(ep.url, p.id).catch(() => false);
      return { ok: false, reason: "not_stored" };
    }
    fire(NEST_INVITE_SEND_EVENT, { invite, contactDeviceId: opts.contactDeviceId });
    return { ok: true, invite };
  }
  return { ok: false, reason: refused };
}

/** What became of an answer. */
export type NestAnswerVerdict = "withdrawn" | "malformed" | "unknown" | "stranger" | "claimed" | "unreachable";

/**
 * The contact's decline (5737c hands it in with the sending device). Taken
 * only for an offer this account made to that person, and only while the
 * place is still an invitation — never a removal of an active place.
 * `unreachable`: the Nest did not answer; the caller keeps no receipt back,
 * so the answer comes again.
 */
export async function takeNestInviteAnswer(raw: unknown, senderDeviceId: string, now: number = Date.now()): Promise<NestAnswerVerdict> {
  if (!isNestInviteAnswer(raw)) return "malformed";
  const id = nestInviteId(raw.nest, raw.placeId);
  const note = readSent().find((s) => s.id === id && isSent(s, now)) ?? null;
  const d = note ? await realDoors() : null;
  const facts = { known: !!note, samePerson: !!note && !!d && d.samePerson(senderDeviceId, note.contactDeviceId), withdrawn: note?.withdrawn === true };
  const first = ask<"unknown" | "stranger" | "withdrawn" | "ask">("verdict", facts);
  if (first !== "ask" || !note || !d) return first === "ask" ? "unknown" : first;
  let state: "invited" | "active" | null;
  try {
    state = await d.stateOf(note.nest, note.placeId);
  } catch {
    return "unreachable";
  }
  const then = ask<"claimed" | "withdraw" | "gone">("verdict", { ...facts, state: state ?? "none" });
  if (then === "claimed") return "claimed";
  if (then === "withdraw") {
    let gone = false;
    try { gone = await d.withdraw(note.nest, note.placeId); } catch { /* not reached */ }
    if (!gone) return "unreachable";
  }
  const at = ask<number>("stamp", { updatedMs: Date.parse(note.updatedAt), now });
  putSent({ ...note, withdrawn: true, updatedAt: new Date(at).toISOString() }, now);
  return "withdrawn";
}

/* ────────────────────────────────────────────────────────────────────────────
 * Pending per line (house queues `nest-invite`, `nest-invite-answer`)
 * ──────────────────────────────────────────────────────────────────────────── */

type Queue = "nest-invite" | "nest-invite-answer";

function lineQueue<T>(roomId: string, queue: Queue): WithReceipt<T>[] {
  return loadCircleQueue<WithReceipt<T>>(roomId, queue);
}

function writeLine(roomId: string, queue: Queue, items: unknown[]): boolean {
  const stored = writeCircleQueue(roomId, queue, queue, items);
  announceCirclePending();
  return stored;
}

/** One entry per place and line — the newest replaces what still waits. `false`: not in the pot (counts as not sent). */
function park<T extends { placeId: string; nest: string }>(roomId: string, queue: Queue, item: T, ack: AckId): boolean {
  const id = nestInviteId(item.nest, item.placeId);
  const rest = lineQueue<T>(roomId, queue).filter((x) => nestInviteId(x.nest, x.placeId) !== id);
  return writeLine(roomId, queue, [...rest, stampReceipt<T>(item, queue, ack)]);
}

function unpark(roomId: string, queue: Queue, nest: string, placeId: string): boolean {
  const id = nestInviteId(nest, placeId);
  const all = lineQueue<{ placeId: string; nest: string }>(roomId, queue);
  const rest = all.filter((x) => nestInviteId(x.nest, x.placeId) !== id);
  return rest.length === all.length || writeLine(roomId, queue, rest);
}

export const loadNestInvitePending = (roomId: string) => lineQueue<NestInvite>(roomId, "nest-invite");
export const addNestInvitePending = (roomId: string, invite: NestInvite, ack: AckId = null) => park(roomId, "nest-invite", wireNestInvite(invite), ack);
export const removeNestInvitePending = (roomId: string, invite: Pick<NestInvite, "nest" | "placeId">) => unpark(roomId, "nest-invite", invite.nest, invite.placeId);

export const loadNestAnswerPending = (roomId: string) => lineQueue<NestInviteAnswer>(roomId, "nest-invite-answer");
export const addNestAnswerPending = (roomId: string, answer: NestInviteAnswer, ack: AckId = null) => park(roomId, "nest-invite-answer", answer, ack);
export const removeNestAnswerPending = (roomId: string, answer: Pick<NestInviteAnswer, "nest" | "placeId">) => unpark(roomId, "nest-invite-answer", answer.nest, answer.placeId);

function opsOf<T extends object>(queue: Queue): ReceiptQueueOps<T> {
  let real: ReceiptQueueOps<T> | null = null;
  // Built on first use: the receipt rules ask the door's tables (import cycle, as family-round.ts).
  const r = () => (real ??= receiptQueue<T>(queue, {
    load: (roomId) => lineQueue<T>(roomId, queue),
    write: (roomId, items) => writeLine(roomId, queue, items),
    mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, queue),
  }));
  return {
    kind: queue,
    mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, queue),
    removeByAckIds: (roomId, ackIds) => r().removeByAckIds(roomId, ackIds),
    bumpAttempts: (roomId, ackId) => r().bumpAttempts(roomId, ackId),
    endTrying: (roomId, ackId, until) => r().endTrying(roomId, ackId, until),
    ensureDeadlines: (roomId, now) => r().ensureDeadlines(roomId, now),
    ensureReceiptIds: (roomId) => r().ensureReceiptIds(roomId),
    load: (roomId) => r().load(roomId),
    askIds: (roomId) => r().askIds(roomId),
    reopenEnded: (roomId, pick, now) => r().reopenEnded(roomId, pick, now),
    reopenPicked: (roomId, pick, rules, now) => r().reopenPicked(roomId, pick, rules, now),
    scan: (items, rules) => r().scan(items, rules),
    sweep: (roomId, target, rules, now) => r().sweep(roomId, target, rules, now),
    sendingsAnsweredBy: (roomId, ackIds) => r().sendingsAnsweredBy(roomId, ackIds),
  };
}

export const nestInviteReceipts: ReceiptQueueOps<NestInvite> = opsOf<NestInvite>("nest-invite");

/** A receipt came back on this line — clear the invitation or decline that waited for it. */
export function removeNestInvitesByAckIds(roomId: string, ackIds: readonly string[]): number {
  if (!ackIds.length || !targetOfRoom(roomId)) return 0;
  return nestInviteReceipts.removeByAckIds(roomId, ackIds) + nestAnswerReceipts.removeByAckIds(roomId, ackIds);
}
export const nestAnswerReceipts: ReceiptQueueOps<NestInviteAnswer> = opsOf<NestInviteAnswer>("nest-invite-answer");

for (const ops of [nestInviteReceipts, nestAnswerReceipts] as ReceiptQueueOps<object>[]) {
  const kind = ops.kind as Queue;
  registerAskSource(kind, (roomId) => (targetOfRoom(roomId) ? ops.askIds(roomId).map((id) => ({ kind, id })) : []));
}

/* ────────────────────────────────────────────────────────────────────────────
 * The distributor (own devices)
 * ──────────────────────────────────────────────────────────────────────────── */

let wired = false;

/** Once in the start chain (5737c wires it into BackgroundPiece). */
export function initNestInviteSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<HeldNestInvite>({
    pot: POT_HELD,
    storageKey: HELD_KEY,
    changeEvents: [NEST_INVITES_EVENT],
    accept: async (item) => { await whenCards(); return isHeld(item, Date.now()); },
  });
  registerJsonArrayPot<SentNestInvite>({
    pot: POT_SENT,
    storageKey: SENT_KEY,
    changeEvents: [NEST_INVITES_SENT_EVENT],
    accept: async (item) => { await whenCards(); return isSent(item, Date.now()); },
  });
  void whenCards().then(() => sweepNestInvites());
}
