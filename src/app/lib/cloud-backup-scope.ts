/**
 * Aregoland — Cloud-Geräteabgleich: wählbarer Sicherungs-Umfang (Aufgabe 486b)
 *
 * Der Nutzer wählt PRO INHALTS-TYP UND PRO GERÄT, was in seine eigene Cloud
 * gesichert (`backup`) und was von dort auf dieses Gerät geladen (`load`) wird.
 * Beispiel aus der Aufgabe: der PC sichert Chats, ein geteiltes Tablet nicht.
 *
 * PRO GERÄT heißt hier wörtlich: die Auswahl lebt in `localStorage` und wird
 * NICHT zwischen den Geräten abgeglichen — jedes Gerät entscheidet für sich.
 * Der Sicherungs-Motor (`cloud-backup-engine.ts`) liest diese Auswahl, bevor er
 * einen Inhalts-Typ in die eigene Cloud schreibt oder von dort holt. Die Kategorien
 * spiegeln die App-Kachel-Struktur (Aras' Entscheidung zu 486a/486d) und gruppieren
 * die `BACKUP_KEYS`/`SETTINGS_KEYS` aus `backup.ts`.
 *
 * EISERNE REGEL / Reichweite unverändert wie 486a: lokaler Schlüssel aus dem
 * EUDI-Hash, nur eigene Geräte, KEIN Server-Puffer. Diese Datei trifft nur die
 * Umfang-Entscheidung — sie transportiert nichts.
 *
 * EHRLICHE KEHRSEITE: Was hier abgewählt ist, liegt nirgends sonst — bei
 * Geräteverlust ist es weg, es gibt kein Server-Netz als Rückfall. Die UI
 * (`CloudBackupScopeView` in `CloudOffloadViews.tsx`) macht das deutlich.
 */

/** Logischer Inhalts-Typ. Klartext, kein Geheimnis (steckt im sichtbaren Cloud-Pfad, 486t). */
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
  | 'kreis'
  | 'diary'
  | 'pocketMoney';

/** Pro Kategorie: sichert dieses Gerät sie hoch / lädt es sie herunter? */
export interface CloudBackupCategoryScope {
  backup: boolean;
  load: boolean;
}

export type CloudBackupScope = Record<CloudBackupCategoryId, CloudBackupCategoryScope>;

export interface CloudBackupCategoryDef {
  id: CloudBackupCategoryId;
  /** i18n-Schlüssel (settings.*). */
  labelKey: string;
  descKey: string;
  /** Default für ein neues Gerät — App-Zustand an, große Medien opt-in (Aufgabe 486b). */
  default: CloudBackupCategoryScope;
  /**
   * Größen-/Platz-Hinweis (i18n-Schlüssel) — für Kategorien, die spürbar wachsen
   * (Chats, Medien). Treibt den Opt-in-Hinweis in der UI. Optional.
   */
  sizeHintKey?: string;
  /** localStorage-`BACKUP_KEYS`-Felder, die dieser Inhalts-Typ abdeckt (Doku/Abgleich-Mapping). */
  backupFields: string[];
}

const ON: CloudBackupCategoryScope = { backup: true, load: true };
const OPT_IN: CloudBackupCategoryScope = { backup: false, load: false };

/**
 * Kachel-Struktur der App. `identity` (AL-ID + privater Schlüssel) ist BEWUSST
 * keine Kategorie: sie ist der Konto-Anker und wird immer mit-gesichert, sonst
 * ließe sich auf einem neuen Gerät (486c) gar nichts entschlüsseln.
 */
export const CLOUD_BACKUP_CATEGORIES: CloudBackupCategoryDef[] = [
  { id: 'profile',    labelKey: 'cloudScopeCatProfile',    descKey: 'cloudScopeCatProfileDesc',    default: ON,
    backupFields: ['profile'] },
  { id: 'people',     labelKey: 'cloudScopeCatPeople',     descKey: 'cloudScopeCatPeopleDesc',     default: ON,
    backupFields: ['contacts', 'contactCategories', 'contactStatus', 'blocklist'] },
  { id: 'calendar',   labelKey: 'cloudScopeCatCalendar',   descKey: 'cloudScopeCatCalendarDesc',   default: ON,
    backupFields: ['calendar', 'timeBlocks', 'calendarLabels', 'calendarBirthdays', 'calendarDaysConfig', 'calendarLayers', 'calendarEventDefaults'] },
  { id: 'tasks',      labelKey: 'cloudScopeCatTasks',      descKey: 'cloudScopeCatTasksDesc',      default: ON,
    backupFields: [] },
  { id: 'spaces',     labelKey: 'cloudScopeCatSpaces',     descKey: 'cloudScopeCatSpacesDesc',     default: ON,
    backupFields: ['spaces', 'spacesOrder', 'spaceAppearance', 'deletedSpaces', 'spaceVersions'] },
  { id: 'world',      labelKey: 'cloudScopeCatWorld',      descKey: 'cloudScopeCatWorldDesc',      default: ON,
    backupFields: [] },
  { id: 'settings',   labelKey: 'cloudScopeCatSettings',   descKey: 'cloudScopeCatSettingsDesc',   default: ON,
    backupFields: ['settings', 'tabs', 'notifications', 'privacyVisibility', 'fsk', 'childProfiles', 'childSettings'] },
  { id: 'cloudFiles', labelKey: 'cloudScopeCatCloudFiles', descKey: 'cloudScopeCatCloudFilesDesc', default: ON,
    backupFields: [] },
  { id: 'kreis',      labelKey: 'cloudScopeCatKreis',      descKey: 'cloudScopeCatKreisDesc',      default: ON,
    backupFields: [] },
  { id: 'diary',      labelKey: 'cloudScopeCatDiary',      descKey: 'cloudScopeCatDiaryDesc',      default: ON,
    sizeHintKey: 'cloudScopeCatDiarySize',
    backupFields: [] },
  { id: 'pocketMoney', labelKey: 'cloudScopeCatPocketMoney', descKey: 'cloudScopeCatPocketMoneyDesc', default: ON,
    backupFields: [] },
  { id: 'chats',      labelKey: 'cloudScopeCatChats',      descKey: 'cloudScopeCatChatsDesc',      default: OPT_IN,
    sizeHintKey: 'cloudScopeCatChatsSize',
    backupFields: ['spaceChats'] },
  { id: 'chatMedia',  labelKey: 'cloudScopeCatChatMedia',  descKey: 'cloudScopeCatChatMediaDesc',  default: OPT_IN,
    sizeHintKey: 'cloudScopeCatChatMediaSize',
    backupFields: [] },
];

const STORAGE_KEY = 'aregoland_cloud_backup_scope';

function defaultScope(): CloudBackupScope {
  const out = {} as CloudBackupScope;
  for (const cat of CLOUD_BACKUP_CATEGORIES) out[cat.id] = { ...cat.default };
  return out;
}

/**
 * Liest die Geräte-Auswahl. Unbekannte/neue Kategorien fallen auf ihren Default
 * zurück (vorwärtskompatibel, falls später ein Inhalts-Typ dazukommt).
 */
export function getCloudBackupScope(): CloudBackupScope {
  const base = defaultScope();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Record<CloudBackupCategoryId, Partial<CloudBackupCategoryScope>>>;
    for (const cat of CLOUD_BACKUP_CATEGORIES) {
      const stored = parsed[cat.id];
      if (stored && typeof stored === 'object') {
        base[cat.id] = {
          backup: typeof stored.backup === 'boolean' ? stored.backup : cat.default.backup,
          load: typeof stored.load === 'boolean' ? stored.load : cat.default.load,
        };
      }
    }
  } catch { /* korrupt → Defaults */ }
  return base;
}

/** Schreibt die ganze Auswahl. */
export function setCloudBackupScope(scope: CloudBackupScope): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(scope)); } catch { /* Quota */ }
}

/** Setzt eine einzelne Flagge einer Kategorie und persistiert. Gibt den neuen Stand zurück. */
export function setCloudBackupCategory(
  id: CloudBackupCategoryId,
  patch: Partial<CloudBackupCategoryScope>,
): CloudBackupScope {
  const scope = getCloudBackupScope();
  scope[id] = { ...scope[id], ...patch };
  setCloudBackupScope(scope);
  return scope;
}

/** Soll dieses Gerät den Inhalts-Typ HOCHLADEN? (vom künftigen Byte-Transfer, 486a, gelesen) */
export function shouldBackupCategory(id: CloudBackupCategoryId): boolean {
  return getCloudBackupScope()[id]?.backup ?? false;
}

/** Soll dieses Gerät den Inhalts-Typ HERUNTERLADEN? (vom künftigen Byte-Transfer, 486a, gelesen) */
export function shouldLoadCategory(id: CloudBackupCategoryId): boolean {
  return getCloudBackupScope()[id]?.load ?? false;
}
