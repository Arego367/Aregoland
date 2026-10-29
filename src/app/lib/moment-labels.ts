/**
 * „Nur bei dir" — people, tags and albums on moments (1490bg, card 0.1.105, 11.8).
 *
 * The person marks by hand who is on a moment (a contact or a free name — no
 * face recognition), gives it tags, and gathers moments into albums. All of
 * it is the person's own: it stays on this phone and goes into the backup of
 * their own cloud (category Kreis), never on the line to anyone — others do not
 * see it. Sharing tags with others is a later piece (1490bv), off by default.
 *
 * AN ALBUM IS A NAMED TAG (draft: „Jeder ausgewählte Moment bekommt den Namen
 * als Stichwort. Mehr ist ein Album nicht."): `albums` lists the names, and a
 * moment belongs to an album when it carries that name among its tags. The
 * „Stichwörter" view therefore leaves album names out, and the full view shows
 * them on their own row.
 *
 * Labels hang on the moment's id, so they stay with a moment whether it lies
 * warm or in the cold archive. A label of a withdrawn moment is not swept: the
 * window only ever holds the active profile's moments, so a sweep from there
 * would take another profile's labels; a stale entry costs a few bytes and
 * shows nowhere (the views list only moments that exist).
 *
 * Built so the phone-wide part (all photos, cover sheet 3340) can lift it: it
 * knows ids and dates, not moments' wire or storage.
 */

import { localKey } from "@/app/lib/local-store";
import { circleAct, circleAsk, jsonOrNull } from "@/app/lib/core/circle-core";

/*
 * Card 11 (4000a): the record, its reader (made clean on every read) and its
 * writers run in the core (`core/src/cards/circle/moment_labels.rs`, cards
 * module); those functions here are adapters. The event and the readers over
 * a state the caller already holds stay here — they read no record.
 */

export const MOMENT_LABELS_KEY = localKey("aregoland_moments_labels", {
  stays: "device",
  why: "Wer auf einem Moment ist, Stichwörter und Alben gehören nur der Person auf ihrem Handy („Nur bei dir“, 1490bg) — zu niemandem über die Leitung; in die eigene Wolke geht der Schlüssel mit der Kategorie Kreis.",
});

/** Fired when labels change — the window, the full view and the settings read again. */
export const MOMENT_LABELS_EVENT = "aregoland-moment-labels-changed";

/** Someone on a moment: a contact (`deviceId`) or a free name (no `deviceId`). */
export interface MomentPerson {
  deviceId?: string;
  name: string;
}

export interface MomentLabels {
  tags?: string[];
  people?: MomentPerson[];
  /** 1490bu: the photo's own capture time (`YYYY-MM-DDTHH:MM:SS`, local), read before the metadata went. */
  takenAt?: string;
  /** 1490bu: the photo's own GPS place — here always; on the line only with „Ort mitschicken". */
  place?: { lat: number; lon: number };
}

export interface MomentAlbum {
  name: string;
  createdAt: string;
}

interface LabelsState {
  v: 1;
  moments: Record<string, MomentLabels>;
  albums: MomentAlbum[];
  /** Tags in the order last used — the pills in the tag sheet offer them. */
  tags: string[];
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(MOMENT_LABELS_EVENT)); } catch { /* noop */ }
}

/** Names compare without case and outer space: „Ostsee" and „ostsee " are one tag. */
export function sameLabel(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}

/** A person is the same when the contact is the same, or — for free names — the name. */
export function samePerson(a: MomentPerson, b: MomentPerson): boolean {
  if (a.deviceId || b.deviceId) return a.deviceId === b.deviceId;
  return sameLabel(a.name, b.name);
}

/** The key a person is filtered by: the contact, or the free name. */
export function personKey(p: MomentPerson): string {
  return p.deviceId ? `d:${p.deviceId}` : `n:${p.name.trim().toLocaleLowerCase()}`;
}

export function loadMomentLabelsState(): LabelsState {
  return JSON.parse(circleAsk<string>("momentLabels", { q: "state" })) as LabelsState;
}

/**
 * A writer's answer. `false`: it lies nowhere — the caller says so (0.1.56). A
 * refused key store whose value the shelf caught counts as placed: it reads
 * back and is retried (0.48), and the existing storage notice tells the person.
 */
function written<T>(done: { told: boolean } & T): T {
  if (done.told) notify();
  return done;
}

export function momentLabels(momentId: string, state: LabelsState = loadMomentLabelsState()): MomentLabels {
  return state.moments[momentId] ?? {};
}

function isAlbumName(state: LabelsState, name: string): boolean {
  return state.albums.some((a) => sameLabel(a.name, name));
}

/** The album a moment belongs to (the first, by the order albums were made), or `null`. */
export function momentAlbum(momentId: string, state: LabelsState = loadMomentLabelsState()): MomentAlbum | null {
  const tags = state.moments[momentId]?.tags ?? [];
  return state.albums.find((a) => tags.some((t) => sameLabel(t, a.name))) ?? null;
}

/** Tags that are not album names — what the „Stichwort" row and the „Stichwörter" view show. */
export function momentPlainTags(momentId: string, state: LabelsState = loadMomentLabelsState()): string[] {
  return (state.moments[momentId]?.tags ?? []).filter((t) => !isAlbumName(state, t));
}

/** A tag on one or many moments („Stichwort setzen"). `false`: not stored. */
export function addMomentTag(ids: readonly string[], tag: string): boolean {
  return written(circleAct<{ ok: boolean; told: boolean }>("momentLabels", { op: "addTag", ids: jsonOrNull(ids), tag: jsonOrNull(tag) })).ok;
}

/** Take a tag (or the album name) off one moment. */
export function removeMomentTag(momentId: string, tag: string): boolean {
  return written(circleAct<{ ok: boolean; told: boolean }>("momentLabels", { op: "removeTag", momentId: jsonOrNull(momentId), tag: jsonOrNull(tag) })).ok;
}

/** „Album anlegen": the album, and its name as a tag on every chosen moment. An existing name is joined. */
export function createMomentAlbum(name: string, ids: readonly string[], now: Date = new Date()): MomentAlbum | null {
  // `now.toISOString()` throws for an invalid date — the core says so only
  // where the code made a new album (`null` here).
  let at: string | null;
  try { at = now.toISOString(); } catch { at = null; }
  const done = written(circleAct<{ album: string | null; told: boolean }>("momentLabels", {
    op: "createAlbum", name: jsonOrNull(name), ids: jsonOrNull(ids), now: jsonOrNull(at ?? undefined),
  }));
  return done.album === null ? null : (JSON.parse(done.album) as MomentAlbum);
}

export function addMomentPerson(momentId: string, person: MomentPerson): boolean {
  return written(circleAct<{ ok: boolean; told: boolean }>("momentLabels", { op: "addPerson", momentId: jsonOrNull(momentId), person: jsonOrNull(person) })).ok;
}

export function removeMomentPerson(momentId: string, person: MomentPerson): boolean {
  return written(circleAct<{ ok: boolean; told: boolean }>("momentLabels", { op: "removePerson", momentId: jsonOrNull(momentId), person: jsonOrNull(person) })).ok;
}

/** Every person marked anywhere, once (the „Personen" view and the search). */
export function markedPeople(state: LabelsState = loadMomentLabelsState()): MomentPerson[] {
  const out: MomentPerson[] = [];
  for (const l of Object.values(state.moments)) {
    for (const p of l.people ?? []) if (!out.some((x) => samePerson(x, p))) out.push(p);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Every plain tag in use, most recently used first (the „Stichwörter" view and the tag sheet). */
export function usedTags(state: LabelsState = loadMomentLabelsState()): string[] {
  const inUse: string[] = [];
  for (const l of Object.values(state.moments)) {
    for (const t of l.tags ?? []) if (!isAlbumName(state, t) && !inUse.some((x) => sameLabel(x, t))) inUse.push(t);
  }
  const ordered = state.tags.filter((t) => inUse.some((x) => sameLabel(x, t)));
  return [...ordered, ...inUse.filter((t) => !ordered.some((x) => sameLabel(x, t)))];
}

/** Moment ids with this tag or album name. */
export function idsWithTag(tag: string, state: LabelsState = loadMomentLabelsState()): Set<string> {
  const out = new Set<string>();
  for (const [id, l] of Object.entries(state.moments)) if ((l.tags ?? []).some((t) => sameLabel(t, tag))) out.add(id);
  return out;
}

/** Moment ids with this person. */
export function idsWithPerson(key: string, state: LabelsState = loadMomentLabelsState()): Set<string> {
  const out = new Set<string>();
  for (const [id, l] of Object.entries(state.moments)) if ((l.people ?? []).some((p) => personKey(p) === key)) out.add(id);
  return out;
}

/** What a search word finds — albums, people, tags (the „Suchen" field). */
export function searchMomentLabels(query: string, state: LabelsState = loadMomentLabelsState()): {
  albums: MomentAlbum[]; people: MomentPerson[]; tags: string[];
} {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return { albums: [], people: [], tags: [] };
  const has = (s: string) => s.toLocaleLowerCase().includes(q);
  return {
    albums: state.albums.filter((a) => has(a.name)),
    people: markedPeople(state).filter((p) => has(p.name)),
    tags: usedTags(state).filter(has),
  };
}

/**
 * 1490bu: what the share sheet chose for a new moment of one's own — its
 * capture time and place from the photo, its album and its tags — in ONE
 * write. `false`: it lies nowhere (the moment is shared all the same; the
 * labels are the person's own extra, and the caller says they were not kept).
 */
export function setNewMomentLabels(momentId: string, input: {
  takenAt?: string;
  place?: { lat: number; lon: number };
  album?: string;
  tags?: readonly string[];
}): boolean {
  return written(circleAct<{ ok: boolean; told: boolean }>("momentLabels", { op: "setNew", momentId: jsonOrNull(momentId), input: jsonOrNull(input) })).ok;
}
