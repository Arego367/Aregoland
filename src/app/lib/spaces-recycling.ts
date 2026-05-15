// Räume-Recycling-Foundation (Aufgabe 1160a) — Lookup + Auto-Erstellung
// impliziter Räume für Multi-Member-Chats aus Containern und migrierten
// Group-Contacts. Sub b (Mini-Chat-Routing) und Sub c (Group-Contact-Migration)
// rufen `findSpaceByMemberSet` / `createImplicitSpace` auf, ohne eine Parallel-
// Infrastruktur zu Räumen aufzubauen.

import { loadIdentity } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import { sendSpaceSync, type SpaceSyncPayload } from "./spaces-api";
import { SpaceVersionStore } from "./gossip";
import { notifySpacesChanged } from "./spaces-events";

const SPACES_KEY = "aregoland_spaces";

export type ImplicitSpaceRole = "founder" | "admin" | "guest";

export interface ImplicitSpaceMember {
  aregolandId: string;
  displayName: string;
  role: ImplicitSpaceRole;
  joinedAt?: string;
}

export interface ImplicitSpaceChannel {
  id: string;
  spaceId: string;
  name: string;
  isGlobal: boolean;
  readRoles: string[];
  writeRoles: string[];
  membersVisible: boolean;
  createdAt: string;
  unreadCount: number;
}

// Strukturell kompatibel mit dem `Space`-Interface in SpacesScreen.tsx —
// die zusätzliche Foundation-Markierung `isImplicit` differenziert Räume,
// die aus Multi-Member-Triggern entstanden sind.
export interface ImplicitSpace {
  id: string;
  name: string;
  description: string;
  template: string;
  color: string;
  identityRule: string;
  founderId: string;
  members: ImplicitSpaceMember[];
  posts: unknown[];
  channels: ImplicitSpaceChannel[];
  subrooms: unknown[];
  customRoles: unknown[];
  tags?: string[];
  guestPermissions: { readChats: boolean };
  createdAt: string;
  visibility: "public" | "private";
  fsk?: number;
  settings: {
    membersVisible: boolean;
    coHostingAllowed: boolean;
    publicJoin: boolean;
    idVerification: boolean;
  };
  isImplicit?: boolean;
}

function loadStoredSpaces(): ImplicitSpace[] {
  try {
    return JSON.parse(localStorage.getItem(SPACES_KEY) ?? "[]") as ImplicitSpace[];
  } catch {
    return [];
  }
}

function saveStoredSpaces(spaces: ImplicitSpace[]): void {
  localStorage.setItem(SPACES_KEY, JSON.stringify(spaces));
  notifySpacesChanged();
}

function normalizeMemberSet(memberIds: string[], selfId: string): Set<string> {
  return new Set<string>([selfId, ...memberIds.filter(Boolean)]);
}

/**
 * Findet einen Raum, dessen Mitglieder-Set exakt {eigene Aregoland-ID,
 * ...memberIds} entspricht. Reihenfolge und Duplikate werden ignoriert.
 *
 * Recycling-Strategie: nicht-implizite Räume haben Vorrang vor impliziten —
 * ein bestehender „echter" Familien- oder Vereins-Raum wird wiederverwendet,
 * bevor ein neuer Mini-Raum erzeugt wird.
 *
 * Gibt `null` zurück, wenn:
 *  - keine Identity vorhanden ist
 *  - das angeforderte Mitglieder-Set 1:1 wäre (nur ich + 1 Person — kein
 *    Multi-Member-Fall, gehört in die bestehende 1:1-Chat-Mechanik)
 *  - kein passender Raum existiert
 */
export function findSpaceByMemberSet(memberIds: string[]): ImplicitSpace | null {
  const id = loadIdentity();
  if (!id) return null;
  const wanted = normalizeMemberSet(memberIds, id.aregolandId);
  if (wanted.size < 3) return null;

  const all = loadStoredSpaces();
  const sorted = [...all].sort(
    (a, b) => Number(!!a.isImplicit) - Number(!!b.isImplicit),
  );
  for (const sp of sorted) {
    const set = new Set((sp.members ?? []).map((m) => m.aregolandId));
    if (set.size !== wanted.size) continue;
    let match = true;
    for (const w of wanted) {
      if (!set.has(w)) {
        match = false;
        break;
      }
    }
    if (match) return sp;
  }
  return null;
}

const DEFAULT_TEMPLATE = "family";
const DEFAULT_COLOR = "from-pink-600 to-rose-500";
const DEFAULT_IDENTITY_RULE = "real_name";
const DEFAULT_FSK = 6;

function resolveDisplayName(aregolandId: string): string {
  const contact = loadContacts().find((c) => c.aregolandId === aregolandId);
  return contact?.displayName || aregolandId;
}

/**
 * Legt einen impliziten Raum mit der eigenen Identity als Gründer und
 * `memberIds` als Gast-Mitgliedern an. Schickt jedem Mitglied via bestehender
 * `sendSpaceSync`-Mechanik (1146-Sync-Pfad) eine Beitritts-Einladung — kein
 * neuer Sync-Pfad.
 *
 * @param memberIds zusätzliche Mitglieder (ohne die eigene Aregoland-ID)
 * @param suggestedName Anzeigename des Raums (z.B. Container-Titel)
 * @returns angelegter Raum oder `null` bei fehlender Identity
 */
export function createImplicitSpace(
  memberIds: string[],
  suggestedName: string,
): ImplicitSpace | null {
  const id = loadIdentity();
  if (!id) return null;

  const now = new Date().toISOString();
  const spaceId = `space-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const uniqueMembers = Array.from(
    new Set(memberIds.filter((m) => m && m !== id.aregolandId)),
  );

  const globalChannel: ImplicitSpaceChannel = {
    id: `ch-global-${spaceId}`,
    spaceId,
    name: "Global",
    isGlobal: true,
    readRoles: ["founder", "admin", "guest"],
    writeRoles: ["founder", "admin", "guest"],
    membersVisible: true,
    createdAt: now,
    unreadCount: 0,
  };

  const space: ImplicitSpace = {
    id: spaceId,
    name: suggestedName.trim() || "Gruppe",
    description: "",
    template: DEFAULT_TEMPLATE,
    color: DEFAULT_COLOR,
    identityRule: DEFAULT_IDENTITY_RULE,
    founderId: id.aregolandId,
    members: [
      {
        aregolandId: id.aregolandId,
        displayName: id.displayName,
        role: "founder",
        joinedAt: now,
      },
      ...uniqueMembers.map<ImplicitSpaceMember>((m) => ({
        aregolandId: m,
        displayName: resolveDisplayName(m),
        role: "guest",
        joinedAt: now,
      })),
    ],
    posts: [],
    channels: [globalChannel],
    subrooms: [],
    customRoles: [],
    tags: [],
    guestPermissions: { readChats: true },
    createdAt: now,
    visibility: "private",
    fsk: DEFAULT_FSK,
    settings: {
      membersVisible: true,
      coHostingAllowed: false,
      publicJoin: false,
      idVerification: false,
    },
    isImplicit: true,
  };

  const stored = loadStoredSpaces();
  stored.push(space);
  saveStoredSpaces(stored);

  // Initiale Version setzen — Empfänger akzeptieren Sync nur mit Version > 0.
  try {
    SpaceVersionStore.increment(space.id, id.aregolandId, "founder");
  } catch {
    /* ignore */
  }
  const versionMeta = SpaceVersionStore.get(space.id);

  const payload: SpaceSyncPayload = {
    space_id: space.id,
    name: space.name,
    description: space.description,
    template: space.template,
    color: space.color,
    identityRule: space.identityRule,
    founderId: space.founderId,
    members: space.members.map((m) => ({
      aregolandId: m.aregolandId,
      displayName: m.displayName,
      role: m.role,
      joinedAt: m.joinedAt,
    })),
    channels: space.channels.map((ch) => ({
      id: ch.id,
      spaceId: ch.spaceId,
      name: ch.name,
      isGlobal: ch.isGlobal,
      readRoles: ch.readRoles,
      writeRoles: ch.writeRoles,
      membersVisible: ch.membersVisible,
      createdAt: ch.createdAt,
    })),
    customRoles: [],
    subrooms: [],
    tags: [],
    visibility: space.visibility,
    guestPermissions: space.guestPermissions,
    settings: space.settings,
    versionMeta,
    isImplicit: true,
  };

  for (const m of uniqueMembers) {
    // Fire-and-forget — der Versions-Sync (SpaceVersionStore + space-meta-WS)
    // gleicht offline-Mitglieder nachträglich ab, sobald sie online kommen.
    sendSpaceSync(m, payload).catch(() => {
      /* ignore */
    });
  }

  return space;
}
