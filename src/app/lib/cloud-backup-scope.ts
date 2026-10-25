/**
 * Aregoland — Cloud-Geräteabgleich: wählbarer Sicherungs-Umfang
 *
 * Der Nutzer wählt PRO KACHEL UND PRO GERÄT, was in seine eigene Cloud
 * gesichert (`backup`) und was von dort auf dieses Gerät geladen (`load`) wird.
 * Beispiel: der PC sichert die Chat-Bilder, ein geteiltes Tablet nicht.
 *
 * ZWEI EBENEN, und die Trennung ist der ganze Trick:
 *   * KACHEL — was der Nutzer sieht und wählt. „Sichern Menschen" heißt alles,
 *     was in Menschen drin ist: Kontakte, Chat-Verläufe, Chat-Bilder.
 *   * KATEGORIE — wie es in der eigenen Cloud liegt (ein Paket je Kategorie,
 *     die Id steht im sichtbaren Pfad). Die bleibt unangetastet: Ihre Ids
 *     umzubenennen würde die Sicherungen, die JETZT in der Cloud liegen, für
 *     `runCloudRestore` unbekannt machen — es würde sie still überspringen
 *     (`skipped`), und der „PC verbrennt"-Fall ginge ins Leere. Eine Kachel
 *     bündelt darum 1..n Kategorien, statt sie zu ersetzen.
 *
 * PRO GERÄT heißt wörtlich: die Auswahl lebt in `localStorage` und wird NICHT
 * zwischen den Geräten abgeglichen — jedes Gerät entscheidet für sich.
 *
 * EISERNE REGEL / Reichweite: lokaler Schlüssel aus dem EUDI-Hash, nur eigene
 * Geräte, KEIN Server-Puffer. Diese Datei trifft nur die Umfang-Entscheidung —
 * sie transportiert nichts.
 *
 * EHRLICHE KEHRSEITE: Was hier abgewählt ist, liegt nirgends sonst — bei
 * Geräteverlust ist es weg, es gibt kein Server-Netz als Rückfall. Die UI
 * (`CloudBackupScopeView` in `CloudOffloadViews.tsx`) macht das deutlich.
 */

import type { BinaryMediaKind } from '@/app/lib/cloud-backup-engine';
import { writeLocal, localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from '@/app/lib/core/app-core';

/** Logischer Inhalts-Typ. Klartext, kein Geheimnis (steckt im sichtbaren Cloud-Pfad). */
export type CloudBackupCategoryId =
  | 'profile'
  | 'people'
  | 'calendar'
  | 'tasks'
  | 'spaces'
  | 'world'
  | 'settings'
  | 'cloudFiles'
  | 'chats'
  | 'chatMedia'
  | 'spaceChats'
  | 'spaceChatMedia'
  | 'kreis'
  | 'diary'
  | 'pocketMoney'
  | 'passwords';

/** Die Kacheln der App — eine Zeile je Kachel im Sicherungs-Umfang. */
export type CloudBackupTileId =
  | 'account'
  | 'menschen'
  | 'calendar'
  | 'kreis'
  | 'diary'
  | 'community'
  | 'world'
  | 'money'
  | 'cloud'
  | 'passwords';

/**
 * Was der Nutzer je Kachel wählt.
 *
 * VIER SCHALTER, NICHT SECHS: `backup`/`load` sind die RICHTUNG (sichert dieses
 * Gerät hoch, holt es herunter), `photos`/`voice` sind der INHALT (gehören
 * Bilder bzw. Sprachnachrichten überhaupt dazu). Inhalt × Richtung wären sechs
 * Schalter je Zeile — zu viel. Die Inhalts-Frage ist von der Richtung
 * unabhängig: „meine Chat-Bilder sollen nicht in die Wolke" gilt in beide
 * Richtungen, und genau so liest es sich auch.
 */
export interface CloudBackupTileScope {
  backup: boolean;
  load: boolean;
  /** Fotos & Videos dieser Kachel (nur bei Kacheln, die welche haben). */
  photos: boolean;
  /** Sprachnachrichten dieser Kachel (nur bei Kacheln, die welche haben). */
  voice: boolean;
  /**
   * Nur Kachel `kreis`: hat die Person den Foto-Schalter wirklich selbst gesetzt?
   * Vor dem Schalter stand dort `photos: false` als bloßer Default-Rest, obwohl
   * die Kreis-Medien immer mitgesichert wurden. Ohne diese Marke gilt der
   * gespeicherte Wert nicht — kein Umzug, alte Stände laden weiter Medien hoch.
   */
  photosChosen?: boolean;
}

export type CloudBackupScope = Record<CloudBackupTileId, CloudBackupTileScope>;

export interface CloudBackupTileDef {
  id: CloudBackupTileId;
  /** i18n-Schlüssel (settings.*). */
  labelKey: string;
  descKey: string;
  /** Die Kategorien, die diese Kachel abdeckt — „alles was da drin ist". */
  categories: CloudBackupCategoryId[];
  default: CloudBackupTileScope;
  /** Hat die Kachel Fotos/Videos? Sonst erscheint der Schalter nicht. */
  hasPhotos?: boolean;
  /** Hat die Kachel Sprachnachrichten? Sonst erscheint der Schalter nicht. */
  hasVoice?: boolean;
  /** Foto-Schalter erst ab `photosChosen` gültig; davor gilt „an" (siehe dort). */
  photosNeedChoice?: boolean;
  /** Größen-/Platz-Hinweis (i18n-Schlüssel) an den Medien-Schaltern. */
  sizeHintKey?: string;
}

/**
 * Kachel an, Medien aus: Der Kachel-Inhalt selbst (Kontakte, Termine, auch die
 * Chat-TEXTE) ist winzig und gehört gesichert. Die Medien sind der dicke
 * Brocken und bleiben eine bewusste Entscheidung.
 *
 * Genau das ist der Gewinn der Trennung: „Chat-Verlauf" war bisher als Ganzes
 * abgewählt, WEIL die Bilder darin steckten — der Text musste den Platzbedarf
 * der Bilder mitbezahlen. Jetzt reist der Text mit und die Bilder entscheidet
 * der Nutzer.
 */
const ON_NO_MEDIA: CloudBackupTileScope = { backup: true, load: true, photos: false, voice: false };
/** Kacheln ohne Medien — die zwei Medien-Flaggen sind dort bedeutungslos. */
const ON: CloudBackupTileScope = { backup: true, load: true, photos: false, voice: false };

/**
 * Die Kachel-Struktur der App. `identity` (AL-ID + privater Schlüssel) ist
 * BEWUSST keine Zeile: sie ist der Konto-Anker und wird immer mit-gesichert,
 * sonst ließe sich auf einem neuen Gerät gar nichts entschlüsseln.
 *
 * Die Reihenfolge folgt der Kachel-Reihenfolge des Startbildschirms
 * (`dashboard-tiles.ts`); „Mein Konto" steht vorn, weil es kein Kachel-Modul
 * ist, sondern das Konto selbst.
 */
export const CLOUD_BACKUP_TILES: CloudBackupTileDef[] = [
  { id: 'account', labelKey: 'cloudScopeTileAccount', descKey: 'cloudScopeTileAccountDesc',
    categories: ['profile', 'settings'], default: ON },
  { id: 'menschen', labelKey: 'cloudScopeTileMenschen', descKey: 'cloudScopeTileMenschenDesc',
    categories: ['people', 'chats', 'chatMedia'], default: ON_NO_MEDIA,
    hasPhotos: true, hasVoice: true, sizeHintKey: 'cloudScopeTileMenschenSize' },
  { id: 'calendar', labelKey: 'cloudScopeTileCalendar', descKey: 'cloudScopeTileCalendarDesc',
    categories: ['calendar', 'tasks'], default: ON },
  { id: 'kreis', labelKey: 'cloudScopeTileKreis', descKey: 'cloudScopeTileKreisDesc',
    categories: ['kreis'], default: { backup: true, load: true, photos: true, voice: false },
    hasPhotos: true, photosNeedChoice: true },
  { id: 'diary', labelKey: 'cloudScopeTileDiary', descKey: 'cloudScopeTileDiaryDesc',
    categories: ['diary'], default: { backup: true, load: true, photos: true, voice: true },
    hasPhotos: true, hasVoice: true, sizeHintKey: 'cloudScopeTileDiarySize' },
  { id: 'community', labelKey: 'cloudScopeTileCommunity', descKey: 'cloudScopeTileCommunityDesc',
    categories: ['spaces', 'spaceChats', 'spaceChatMedia'], default: ON_NO_MEDIA,
    hasPhotos: true, hasVoice: true, sizeHintKey: 'cloudScopeTileCommunitySize' },
  { id: 'world', labelKey: 'cloudScopeTileWorld', descKey: 'cloudScopeTileWorldDesc',
    categories: ['world'], default: ON },
  { id: 'money', labelKey: 'cloudScopeTileMoney', descKey: 'cloudScopeTileMoneyDesc',
    categories: ['pocketMoney'], default: ON },
  { id: 'cloud', labelKey: 'cloudScopeTileCloud', descKey: 'cloudScopeTileCloudDesc',
    categories: ['cloudFiles'], default: ON },
  { id: 'passwords', labelKey: 'cloudScopeTilePasswords', descKey: 'cloudScopeTilePasswordsDesc',
    categories: ['passwords'], default: ON },
];

/**
 * Alle Kategorien, in Kachel-Reihenfolge. Der Sicherungs-Motor arbeitet
 * weiterhin auf dieser Ebene — er kennt keine Kacheln, und der Cloud-Pfad trägt
 * die Kategorie-Id.
 */
export const CLOUD_BACKUP_CATEGORY_IDS: CloudBackupCategoryId[] =
  CLOUD_BACKUP_TILES.flatMap((tile) => tile.categories);

/** Welche Kachel deckt diese Kategorie ab? (Umkehrung von `categories`) */
const TILE_OF_CATEGORY = new Map<CloudBackupCategoryId, CloudBackupTileId>(
  CLOUD_BACKUP_TILES.flatMap((tile) => tile.categories.map((c) => [c, tile.id] as const)),
);

/**
 * Zu welcher Kachel gehört diese Kategorie? Für die Anzeige von Cloud-Inhalten,
 * deren Pfad noch die Kategorie trägt (Wiederherstellungs-Liste).
 */
export function tileOfCategory(id: string): CloudBackupTileDef | null {
  const tileId = TILE_OF_CATEGORY.get(id as CloudBackupCategoryId);
  return tileId ? (CLOUD_BACKUP_TILES.find((t) => t.id === tileId) ?? null) : null;
}

/**
 * Derselbe Schlüssel wie vor dem Kachel-Schnitt — der Inhalt wird beim ersten
 * Lesen umgezogen (`migrateLegacyScope`), nicht neben dem alten neu angelegt.
 * Sonst bliebe die Alt-Auswahl als Leiche liegen.
 */
export const CLOUD_BACKUP_SCOPE_KEY = localKey("aregoland_cloud_backup_scope", {
  stays: "device",
  why: "Die Auswahl „sichern/laden“ je Inhalts-Typ gilt ausdrücklich nur für dieses Gerät.",
});

// 3835ai: the choice's rules (defaults, the move from the old per-category
// shape, the Kreis photo switch, the engine's questions) are the core's —
// `core/src/cards/cloud/backup_rules.rs`, cards module. The table above stays
// here as the screens' description; `cloud-backup-scope.json` holds it equal
// to the core's.
const rules = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { backupRules: q });

/**
 * Liest die Geräte-Auswahl. Unbekannte/neue Kacheln fallen auf ihren Default
 * zurück; eine Auswahl im alten Kategorie-Schnitt wird einmal umgezogen (im
 * Zweifel sichernd: eine Kachel ist an, sobald eine ihrer Kategorien an war).
 */
export function getCloudBackupScope(): CloudBackupScope {
  return JSON.parse(rules<string>({ q: 'scope' })) as CloudBackupScope;
}

/** Schreibt die ganze Auswahl. */
export function setCloudBackupScope(scope: CloudBackupScope): void {
  writeLocal(CLOUD_BACKUP_SCOPE_KEY, JSON.stringify(scope));
}

/** Setzt eine einzelne Flagge einer Kachel und persistiert. Gibt den neuen Stand zurück. */
export function setCloudBackupTile(
  id: CloudBackupTileId,
  patch: Partial<CloudBackupTileScope>,
): CloudBackupScope {
  // A photo switch set on the Kreis tile counts as chosen (the core's rule).
  return JSON.parse(actCard<string>(CoreCard.Cloud, { backupRules: { op: 'setTile', id, patch: JSON.stringify(patch) } })) as CloudBackupScope;
}

/** Soll dieses Gerät den Inhalts-Typ HOCHLADEN? (vom Sicherungs-Motor gelesen) */
export function shouldBackupCategory(id: CloudBackupCategoryId): boolean {
  return rules<boolean>({ q: 'shouldBackup', category: id });
}

/** Soll dieses Gerät den Inhalts-Typ HERUNTERLADEN? */
export function shouldLoadCategory(id: CloudBackupCategoryId): boolean {
  return rules<boolean>({ q: 'shouldLoad', category: id });
}

/**
 * Gehört ein einzelnes großes Element dazu? Zusätzlich zur Richtung greift bei
 * den Medien-Kategorien der Inhalts-Schalter der Kachel.
 *
 * `kind: undefined` heißt „Element aus der Zeit vor der Trennung" (der Pfad
 * trägt noch keine Art): dann JA — lieber ein Foto zu viel geladen als eine
 * Sprachnotiz still verloren.
 */
export function shouldSyncMediaKind(id: CloudBackupCategoryId, kind: BinaryMediaKind | undefined): boolean {
  // `file` (PDF, ZIP …) hat keinen eigenen Schalter — es hängt an der Kachel.
  return rules<boolean>({ q: 'syncKind', category: id, kind: kind ?? null });
}
