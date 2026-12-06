/**
 * Rückbau der Familien-Gruppen (Aras 1039b) — Bestandsschutz beim Umstieg.
 *
 * Es gibt keine automatisch gebildete Familien-Gruppe mehr: kein eigener
 * `family_group`-Transport, kein Ersteller-Monopol, keine Mitglieder-Grenze
 * „nur Kind und seine Verwalter". Wer mit seinen Kindern schreiben will, legt
 * eine ganz normale Gruppe an und wählt die Leute frei aus.
 *
 * Was schon geschrieben wurde, bleibt: jede bestehende Familien-Gruppe wird zur
 * NORMALEN Gruppe. Sie behält ihre Kennung (`fg-…`, siehe `room-id.ts`) und
 * damit Chat-Verlauf, Momente und alle gruppen-gebundenen Inhalte — es fällt
 * nur die System-Marke (`GroupMeta.system.kind === "family"`), die Mitglieder,
 * Name und Verlassen in der Oberfläche gesperrt hielt.
 *
 * Zwei Wege, weil die Familie an zwei Orten lag:
 *   (1) die materialisierte Karte (Chat + Meta + Mitglieder) — dort fällt nur
 *       die System-Marke;
 *   (2) der Familien-Speicher `aregoland_family_groups` — auf einem Gerät, das
 *       den Kreis nie geöffnet hatte, gab es noch gar keine Karte. Aus dem
 *       Datensatz wird sie hier angelegt, sonst hinge ein bereits empfangener
 *       Verlauf an einem Raum ohne Gruppe.
 * Danach fallen die Alt-Speicher (Datensätze, Wartetopf, Sende-Warteschlangen,
 * offene Aufnahme-Fragen) weg — sie gehören zu einer Leitung, die es nicht mehr
 * gibt.
 *
 * Since 3893b the rules are the core's (`core/src/cards/circle/family.rs`,
 * part `familyMove`); this file reads and drops the legacy stores (keys of a
 * line that no longer exists, read past the shelf) and writes through the
 * group, chat and share adapters.
 *
 * Rein lokal, kein Server, kein P2P. Einmalig (2950h): ein Merker hält fest,
 * dass der Rückbau auf diesem Gerät gelaufen ist — vorher lief er bei jedem
 * Start erneut. Weg (2) legt eine Gruppe außerdem nur an, wenn dieses Konto ihr
 * beitreten darf ({@link mayJoinGroup}): auch eine Gruppe aus dem Alt-Speicher
 * entsteht nicht an der Aufnahme-Regel vorbei, die jeder andere Weg fragt.
 * Ein so zurückgestellter Datensatz bleibt im Alt-Speicher, und der Merker wird
 * erst gesetzt, wenn keiner mehr wartet.
 */
import type { ShareableName } from "@/app/lib/shareable-name";
import { loadPersistedChats, savePersistedChat } from "@/app/lib/chats";
import { saveGroupMeta, saveGroupMembers, type GroupMember } from "@/app/lib/menschen-group-members";
import { loadPendingShares, removePendingShare } from "@/app/lib/share-consent";
import { mayJoinGroup } from "@/app/lib/group-guardian-admission";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";

/**
 * The legacy family record of a gone line. Only read once and dropped — except
 * the records that may not be created yet, which are written back to wait for
 * the guardian's yes (6002: through the store door, not raw).
 */
const GROUPS_KEY = localKey("aregoland_family_groups", {
  stays: "device",
  why: "Alt-Datensatz der Familie (vor 1039b), nur noch die zurückgestellten Einträge bis zum Ja des Verwalters; wird beim Rückbau gelesen und gelöscht.",
});
/** The once-only marker — the core reads and writes it (`familyMove`). */
export const MIGRATED_KEY = localKey("aregoland_family_groups_migrated_v1", {
  stays: "marker",
  why: "Einmal-Merker: der Familien-Rückbau (1039b) ist auf diesem Gerät gelaufen.",
});

/** The legacy record's stored text — through `readLocal`, so a deferred rest the full store put on the shelf is seen too. */
function readLegacyText(): string | null {
  return readLocal(GROUPS_KEY);
}

function dropLegacyStorage(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key !== null) keys.push(key);
    }
    for (const key of legacyDrops(keys)) localStorage.removeItem(key);
  } catch {
    /* Speicher nicht verfügbar → nichts abzubauen */
  }
}

/** The legacy keys the move drops: the groups, their hold, every pending record. */
export function legacyDrops(keys: readonly string[]): string[] {
  // 4456bv: what the move drops and the moved group's chat are the core's (card 11, part `familyMove`).
  return moveAsk<string[]>({ q: "drops", keys: [...keys] });
}

/** The open shares of the old family kind (their ids). */
export function familyShareIds(shares: ReadonlyArray<{ id: string; kind: unknown }>): string[] {
  return moveAsk<string[]>({ q: "shares", shares: shares.map((s) => ({ id: s.id, kind: s.kind })) });
}

/** The chat a moved group gets. */
export function movedGroupChat(id: string, name: string, now: number): Record<string, unknown> {
  return JSON.parse(moveAsk<string>({ q: "chat", id: String(id), name: String(name), now })) as Record<string, unknown>;
}

/** Offene „X hat dich in die Familie aufgenommen"-Fragen (864) verfallen. */
function dropOpenFamilyShares(): void {
  try {
    for (const id of familyShareIds(loadPendingShares())) removePendingShare(id);
  } catch {
    /* nichts zu räumen */
  }
}

/**
 * Macht aus jeder Familien-Gruppe eine normale Gruppe. `resolveName` liefert den
 * Namen zu einer Geräte-Kennung (der Aufrufer reicht ihn herein, damit dieses
 * Modul keinen UI-Resolver zieht) — und zwar die SENDE-Fassung: die Mitglieder-
 * Liste und der Karten-Name gehen mit der nächsten Aufnahme als `group_announce`
 * an alle, mein lokaler Spitzname darf darin nicht stehen (0.1.60). `ownName`
 * ist mein eigener Name,
 * `formatFamilyName` den Karten-Namen aus dem Ersteller („Familie von X") für
 * einen Datensatz, der noch gar keine Karte hatte. Liefert true, wenn etwas
 * umgestellt wurde.
 */
export function migrateFamilyGroupsToNormalGroups(
  myDeviceId: string,
  resolveName: (deviceId: string) => ShareableName,
  ownName: ShareableName,
  formatFamilyName: (creatorName: string) => string,
): boolean {
  // The plan is the core's (`familyMove`, 3893b): which legacy records become
  // groups — only mine, the creator as owner, the names as sent, and only where
  // the level lets a group come into being here (2950h: {@link mayJoinGroup},
  // otherwise the record waits for the next start) — and the once-only marker.
  // It asks for the level and the names (`{need}`); the writes go through the
  // group, chat and share adapters here.
  const q: Record<string, unknown> = {
    q: "plan",
    legacy: readLegacyText(),
    me: myDeviceId ?? "",
    ownName,
    chats: loadPersistedChats().map((c) => c.id),
  };
  type Plan = {
    skip?: boolean;
    need?: { mayJoin?: string[]; names?: unknown[]; family?: unknown[] };
    steps?: { id: string; meta?: string; members?: string; chat?: { name: string } }[];
    deferred?: string | null;
  };
  let plan = moveAsk<Plan>(q);
  for (let round = 0; round < 3 && plan.need; round += 1) {
    if (plan.need.mayJoin) {
      q.mayJoin = plan.need.mayJoin.filter((id) => mayJoinGroup(id));
      q.names = (plan.need.names ?? []).map((id) => [id, resolveName(id as string)]);
    }
    if (plan.need.family) q.family = plan.need.family.map((n) => [n, formatFamilyName(n as string)]);
    plan = moveAsk<Plan>(q);
  }
  if (plan.skip) return false;
  let changed = false;

  // (2) Datensätze ohne Karte: die Gruppe hier als normale Gruppe anlegen —
  // sonst verlöre ein Gerät, das den Kreis nie geöffnet hatte, den Zugang zu
  // einem bereits empfangenen Verlauf. Der Karten-Name kam aus dem ERSTELLER
  // („Familie von Mama"); der Ersteller bleibt Eigentümer, alle anderen sind
  // Mitglieder — die Zwischenrolle `admin` fiel mit 1380 weg.
  for (const step of plan.steps ?? []) {
    if (step.meta) {
      saveGroupMeta(JSON.parse(step.meta));
      changed = true;
    }
    if (step.members) {
      saveGroupMembers(step.id, JSON.parse(step.members) as GroupMember[]);
      changed = true;
    }
    if (step.chat) {
      savePersistedChat(movedGroupChat(step.id, step.chat.name, Date.now()) as unknown as Parameters<typeof savePersistedChat>[0]);
      changed = true;
    }
  }

  // (1) System-Marke von den vorhandenen Familien-Karten nehmen — ab hier ist es
  // eine Gruppe wie jede andere (umbenennen, Mitglieder pflegen, verlassen).
  for (const rest of moveAsk<{ text: string; keys: string[] }[]>({ q: "marks" })) {
    saveGroupMeta(JSON.parse(rest.text));
    changed = true;
  }

  dropOpenFamilyShares();
  dropLegacyStorage();
  if (plan.deferred) {
    // Datensätze, die (noch) nicht angelegt werden dürfen, bleiben liegen und der
    // Lauf wiederholt sich beim nächsten Start: kommt das Ja des Verwalters,
    // entsteht die Gruppe dann — weggeworfen wäre sie für immer verloren.
    // A refused write lands on the catch-up shelf (`writeLocal`) instead of being lost.
    writeLocal(GROUPS_KEY, plan.deferred);
    return changed;
  }
  moveAct({ op: "done" });
  return changed;
}

/** A stored shape the code could not read: the core says no, JavaScript threw. */
function rethrown(err: unknown): unknown {
  if (err instanceof CoreRefused && err.rule === "people-type-error") {
    return new TypeError("A stored group record has a shape the code cannot read");
  }
  return err;
}

function moveAsk<T>(question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Circle, { familyMove: question });
  } catch (err) {
    throw rethrown(err);
  }
}

function moveAct<T>(action: Record<string, unknown>): T {
  try {
    return actCard<T>(CoreCard.Circle, { familyMove: action });
  } catch (err) {
    throw rethrown(err);
  }
}
