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
import {
  loadGroupMeta,
  saveGroupMeta,
  loadGroupMembers,
  saveGroupMembers,
  type GroupMember,
} from "@/app/lib/menschen-group-members";
import { loadPendingShares, removePendingShare } from "@/app/lib/share-consent";
import { mayJoinGroup } from "@/app/lib/group-guardian-admission";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

const GROUPS_KEY = "aregoland_family_groups";
const HOLD_KEY = "aregoland_family_group_hold";
const PENDING_PREFIX = "aregoland_family_group_pending_";
const META_KEY = "aregoland_group_meta";
const MIGRATED_KEY = localKey("aregoland_family_groups_migrated_v1", {
  stays: "marker",
  why: "Einmal-Merker: der Familien-Rückbau (1039b) ist auf diesem Gerät gelaufen.",
});

/** Der Alt-Datensatz aus `aregoland_family_groups` (früher `family-group.ts`). */
interface LegacyFamilyGroup {
  id: string;
  creatorId: string;
  name?: string;
  members: { deviceId: string; role: "guardian" | "child" }[];
  updatedAt: string;
}

function readLegacyGroups(): LegacyFamilyGroup[] {
  try {
    const raw = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "{}") as Record<string, LegacyFamilyGroup>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    return Object.values(raw).filter(
      (g) => g && typeof g.id === "string" && !!g.id && Array.isArray(g.members),
    );
  } catch {
    return [];
  }
}

/**
 * Die Gruppen-Meta so, wie sie im Speicher LIEGT — mit der Alt-Marke `family`,
 * die der laufende Code (`GroupMeta`) nicht mehr kennt. Bewusst eigen getippt,
 * damit das Modell die abgeschaffte Sorte nicht weiterschleppt.
 */
interface StoredGroupMeta {
  id: string;
  name: string;
  avatar?: string;
  createdAt: string;
  system?: { kind: string; childId?: string };
}

function readAllMeta(): StoredGroupMeta[] {
  try {
    const raw = JSON.parse(localStorage.getItem(META_KEY) ?? "{}") as Record<string, StoredGroupMeta>;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? Object.values(raw) : [];
  } catch {
    return [];
  }
}

function dropLegacyStorage(): void {
  try {
    localStorage.removeItem(GROUPS_KEY);
    localStorage.removeItem(HOLD_KEY);
    // Die Sende-Warteschlangen je Leitung (`…_pending_<roomId>`) tragen Pakete
    // eines Typs, den niemand mehr empfängt — sonst blieben sie bis zur nächsten
    // Datenbereinigung liegen und würden bei jedem Wieder-Online angestoßen.
    // Erst sammeln, dann löschen: `removeItem` mitten im Index-Lauf verschiebt
    // die folgenden Plätze und überspringt Einträge.
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PENDING_PREFIX)) stale.push(key);
    }
    for (const key of stale) localStorage.removeItem(key);
  } catch {
    /* Speicher nicht verfügbar → nichts abzubauen */
  }
}

/** Offene „X hat dich in die Familie aufgenommen"-Fragen (864) verfallen. */
function dropOpenFamilyShares(): void {
  try {
    for (const share of loadPendingShares()) {
      if ((share.kind as string) === "family_group") removePendingShare(share.id);
    }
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
  if (!myDeviceId) return false;
  if (readLocal(MIGRATED_KEY)) return false;
  let changed = false;
  // Datensätze, die (noch) nicht angelegt werden dürfen. Sie bleiben liegen und
  // der Lauf wiederholt sich beim nächsten Start: kommt das Ja des Verwalters,
  // entsteht die Gruppe dann — weggeworfen wäre sie für immer verloren.
  const deferred: LegacyFamilyGroup[] = [];

  // (2) Datensätze ohne Karte: die Gruppe hier als normale Gruppe anlegen —
  // sonst verlöre ein Gerät, das den Kreis nie geöffnet hatte, den Zugang zu
  // einem bereits empfangenen Verlauf.
  for (const g of readLegacyGroups()) {
    if (!g.members.some((m) => m?.deviceId === myDeviceId)) continue;
    // 2950h: dieselbe Frage wie jeder andere Weg, der eine unbekannte Gruppe
    // anlegt — ein Kind-Konto bekommt sie nur mit dem Ja des Verwalters.
    if (!loadGroupMeta(g.id) && !mayJoinGroup(g.id)) {
      deferred.push(g);
      continue;
    }
    // Der Karten-Name kam bisher aus dem ERSTELLER („Familie von Mama") — den
    // behält die Gruppe, damit sie nach dem Umstieg wiedererkennbar bleibt.
    const name = g.name || formatFamilyName(g.creatorId === myDeviceId ? ownName : resolveName(g.creatorId));
    if (!loadGroupMeta(g.id)) {
      saveGroupMeta({ id: g.id, name, createdAt: g.updatedAt || new Date().toISOString() });
      changed = true;
    }
    if (loadGroupMembers(g.id).length === 0) {
      // Der Ersteller bleibt Eigentümer, alle anderen sind Mitglieder. Die
      // frühere Zwischenrolle für Verwalter (`admin`) fiel mit 1380 weg: im
      // Kreis gibt es genau eine privilegierte Person.
      //
      // GENAU HIER lag der einzige Vergabe-Weg dieser Rolle, und er war legitim
      // — ein Verwalter einer migrierten Familie konnte damit Mitglieder
      // aufnehmen, die Gruppe umbenennen und Momente moderieren. Das nimmt ihm
      // die Änderung. Sie war aber nur die Projektion des Familien-Modells, das
      // Aras abgebaut hat (1039b), und ohne laufenden Vergabe-Weg wäre sie ein
      // Zombie: nirgends neu zu bekommen, aber überall noch gültig.
      const members: GroupMember[] = g.members
        .filter((m) => !!m?.deviceId)
        .map((m) => ({
          deviceId: m.deviceId,
          displayName: m.deviceId === myDeviceId ? ownName : resolveName(m.deviceId),
          role: m.deviceId === g.creatorId ? "owner" : "member",
        }));
      if (members.length > 0) {
        saveGroupMembers(g.id, members);
        changed = true;
      }
    }
    if (!loadPersistedChats().some((c) => c.id === g.id)) {
      savePersistedChat({
        id: g.id,
        name,
        avatarUrl: "",
        isGroup: true,
        lastMessage: "",
        time: "",
        sortKey: Date.now(),
        unreadCount: 0,
        roomId: g.id,
      });
      changed = true;
    }
  }

  // (1) System-Marke von den vorhandenen Familien-Karten nehmen — ab hier ist es
  // eine Gruppe wie jede andere (umbenennen, Mitglieder pflegen, verlassen).
  for (const meta of readAllMeta()) {
    if (meta?.system?.kind !== "family") continue;
    const { system: _system, ...rest } = meta;
    saveGroupMeta(rest);
    changed = true;
  }

  dropOpenFamilyShares();
  dropLegacyStorage();
  if (deferred.length > 0) {
    try {
      localStorage.setItem(GROUPS_KEY, JSON.stringify(Object.fromEntries(deferred.map((g) => [g.id, g]))));
    } catch {
      /* Speicher voll → der Datensatz ist nicht zu halten */
    }
    return changed;
  }
  writeLocal(MIGRATED_KEY, new Date().toISOString());
  return changed;
}
