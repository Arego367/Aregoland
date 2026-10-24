/**
 * Welche Speicher-Schlüssel welche STELLE angehen (Aufgabe 1445).
 *
 * `StorageFailureNotice` zeigt die Absage des vollen Gerätespeichers dort, wo
 * sie gilt (**P14**) — und „wo sie gilt" ist eine Frage der Schlüssel. Die
 * Listen stehen hier, damit sie an EINER Stelle nachgeführt werden und keine
 * Oberfläche einen Schlüssel-Namen als Zeichenkette mit sich herumträgt: ein
 * umbenannter Schlüssel ließe den Hinweis sonst still verschwinden, und das
 * wäre genau der Fehler, gegen den er gebaut ist.
 *
 * Darum stehen hier ausschließlich IMPORTIERTE Konstanten. Wer eine neue
 * Warteschlange oder einen neuen Inhalts-Topf baut, trägt ihren Schlüssel in
 * die passende Liste ein — und exportiert ihn dafür aus seinem Modul.
 *
 * Ein Schlüssel-ANFANG deckt eine ganze Familie ab (`localWriteFailure` prüft
 * auf Präfix): `aregoland_pinboard_pending_` erfasst alle Räume auf einmal.
 */

import { CONTACTS_KEY, BLOCKED_KEY } from "@/app/auth/contacts";
import { CAL_EVENTS_KEY } from "@/app/lib/calendar-keys";
import { CHILD_RESEND_PENDING_KEY } from "@/app/lib/child-settings-resend";
import { GRANTS_KEY, PENDING_CONTACT_REVOKES_KEY } from "@/app/lib/contact-grants";
import { DIARY_ENTRIES_KEY, DIARY_SETTINGS_KEY } from "@/app/lib/diary";
import { REBIND_ORPHANS_KEY, REBIND_PENDING_KEY } from "@/app/lib/guardian-audit-notify";
import { CHILD_PROFILES_KEY, LINKED_CHILDREN_KEY } from "@/app/lib/guardian-children";
import { CHILD_ALLOW_LINKS_KEY, CHILD_SPACE_SEARCH_KEY } from "@/app/lib/child-lock";
import { FSK_STORAGE_KEY } from "@/app/auth/fsk";
import { GUARDIAN_DELIVERY_KEY } from "@/app/lib/guardian-delivery-outbox";
import { GUARDIAN_RELAY_STORE_KEY } from "@/app/lib/guardian-relay-outbox";
import { PENDING_SHARES_KEY } from "@/app/lib/share-consent";
import { TASKS_KEY, TASK_LISTS_KEY } from "@/app/lib/tasks";
import { RECIPES_KEY } from "@/app/lib/recipes";
import { COOKING_SETTINGS_KEY } from "@/app/lib/cooking-settings";
import { PASSWORDS_KEY } from "@/app/lib/passwords/entries";
import { VAULT_CARDS_KEY } from "@/app/lib/passwords/cards";
import { VAULT_FILTERS_KEY } from "@/app/lib/passwords/vault-filters";
import { VAULT_PASSKEYS_KEY } from "@/app/lib/passwords/passkeys";
import { MEAL_PLAN_KEY } from "@/app/lib/meal-plan";
import { SHOPPING_ITEMS_KEY, SHOPPING_PANTRY_KEY, SHOPPING_MEMBERS_KEY } from "@/app/lib/shopping-list";
import { WEEK_PLAN_HANDLED_KEY } from "@/app/lib/week-plan";
import { BRING_PENDING_PREFIX } from "@/app/lib/bring-list";
import { FOOD_PENDING_PREFIX } from "@/app/lib/food-offers";
import { MEAL_SUGGESTION_PENDING_PREFIX } from "@/app/lib/meal-suggestions";
import { COST_PENDING_PREFIX } from "@/app/lib/cost-split";
import { FAMILY_ROUND_PENDING_PREFIX } from "@/app/lib/family-round";
import { GROUP_AREAS_PENDING_PREFIX } from "@/app/lib/group-areas";
import { GROUP_EVENT_PENDING_PREFIX } from "@/app/lib/group-event-pending";
import { ATTACHMENT_PENDING_PREFIX } from "@/app/lib/group-attachments";
import { BUDGET_PENDING_PREFIX } from "@/app/lib/group-budget";
import { TIMETABLE_PENDING_PREFIX } from "@/app/lib/group-timetable";
import { PINBOARD_PENDING_PREFIX } from "@/app/lib/pinboard";
import { POCKET_MONEY_PENDING_PREFIX } from "@/app/lib/pocket-money";
import { MOMENTS_KEY, MOMENTS_PENDING_PREFIX } from "@/app/lib/moments";
import { BACKGROUND_SETTINGS_KEY } from "@/app/lib/background";
import { DARK_MODE_KEY, THEME_KEY, THEME_PROFILES_KEY } from "@/app/lib/theme";
import { DASHBOARD_COLUMNS_PREFIX, DASHBOARD_TILES_PREFIX } from "@/app/lib/dashboard-tiles";
import {
  STORAGE_ACTIVE as WEATHER_ACTIVE_KEY,
  STORAGE_HEADER_HOURS_PREFIX,
  STORAGE_LOCATIONS as WEATHER_LOCATIONS_KEY,
  STORAGE_VIEW_PREFIX,
} from "@/app/lib/weather";
import { POLL_PENDING_PREFIX } from "@/app/lib/poll";
import { SPACES_KEY } from "@/app/lib/spaces-domain";
import { SHOPPING_PENDING_PREFIX } from "@/app/lib/shopping-list";
import { KNOWN_DEVICES_KEY } from "@/app/lib/device-sync";
import { CLOUD_INDEX_STORAGE_KEYS } from "@/app/lib/cloud-index-sync";
import { CLOUD_FOLDER_SECRETS_KEY } from "@/app/lib/cloud-folder-secret-sync";
import { NOTIF_SETTINGS_KEY } from "@/app/lib/notif-settings";
import { NOTIF_CONTENT_KEY } from "@/app/lib/notif-content";
import { QUIET_HOURS_KEY, QUIET_HOURS_GUARDIAN_KEY } from "@/app/lib/quiet-hours";
import { BACKUP_CLOUD_ACCESS_KEY } from "@/app/lib/cloud-access-sync";
import { CLOUD_BACKUP_SCOPE_KEY } from "@/app/lib/cloud-backup-scope";
import { CLOUD_BACKUP_STATUS_KEY } from "@/app/lib/cloud-backup-status";
import {
  BINARY_STATE_KEY,
  ENABLED_KEY as CLOUD_BACKUP_ENABLED_KEY,
  LOAD_STATE_KEY,
  STAND_STATE_KEY,
  UPLOAD_STATE_KEY,
} from "@/app/lib/cloud-backup-state";

/**
 * Verwalter → Kind: die gehaltenen Zustellungen und alles, was mit ihnen
 * zusammenhängt. Hier hängt Kinderschutz dran — ein still verschwundener
 * Kontakt-Widerruf lässt eine Freigabe bestehen, die der Verwalter für
 * aufgehoben hält (**R1**, **R2**).
 */
export const FAMILY_STORAGE_KEYS = [
  GUARDIAN_DELIVERY_KEY,
  GRANTS_KEY,
  PENDING_CONTACT_REVOKES_KEY,
  CHILD_RESEND_PENDING_KEY,
  REBIND_ORPHANS_KEY,
  REBIND_PENDING_KEY,
  LINKED_CHILDREN_KEY,
  CHILD_PROFILES_KEY,
  // Der Verwalter-Verlauf: was er getan hat, sieht das Kind dort nach. Eine
  // Notiz, die nicht abgelegt wurde, fehlt dort ohne jede Spur.
  "aregoland_guardian_audit_detail",
];

/** Menschen: die Kontakt-Liste, gesperrte Kontakte, eingegangene Freigaben. */
export const PEOPLE_STORAGE_KEYS = [CONTACTS_KEY, BLOCKED_KEY, PENDING_SHARES_KEY];

/**
 * Alltag: Termine, Aufgaben, Rezepte, Essensplan und die Einkaufsliste.
 *
 * Alles, was der Alltag hält, steht in EINER Liste — der Speicher ist nicht
 * nach Ansicht getrennt, und wer ihn voll hat, verliert in jeder dasselbe.
 *
 * Dazu der Haushalt der Einkaufsliste (ein aufgenommenes Mitglied, das nicht
 * abgelegt wird, bekommt die Liste nie) und der „Woche behandelt"-Merker der
 * Wochenplan-Hilfe (nicht abgelegt → das Banner kommt nach dem Neustart zurück).
 */
export const DAY_STORAGE_KEYS = [
  CAL_EVENTS_KEY,
  TASKS_KEY,
  TASK_LISTS_KEY,
  RECIPES_KEY,
  MEAL_PLAN_KEY,
  SHOPPING_ITEMS_KEY,
  SHOPPING_PANTRY_KEY,
  SHOPPING_MEMBERS_KEY,
  WEEK_PLAN_HANDLED_KEY,
];

/** Kochen: the recipes, the person's own meals, sorts, shops and saved filters, the Wochenplan and Vorräte. */
export const COOKING_STORAGE_KEYS = [RECIPES_KEY, COOKING_SETTINGS_KEY, MEAL_PLAN_KEY, SHOPPING_PANTRY_KEY];

/**
 * Welt: die eigenen Filter, Listen, Gesehen-Vermerke und Einstellungen des Feeds.
 *
 * Der Feed selbst ist flüchtig — verloren geht hier, was der Mensch sich
 * EINGERICHTET hat.
 */
export const WORLD_STORAGE_KEYS = [
  "aregoland_world_filters",
  "aregoland_world_lists",
  // Auch „gesehen" ist etwas, das der Mensch selbst gesetzt hat — ein Vermerk,
  // den der Speicher abwies, wäre beim nächsten Öffnen still wieder „neu".
  "aregoland_world_seen",
  "aregoland_world_settings",
];

/**
 * Wolke: die Liste der eigenen Geräte, das Verzeichnis der Wolke (Ordner,
 * Dateien, Fassungen, Markierungen, Kopien, Einstellungen, Anbieter-Konten) und
 * die Ordner-Geheimnisse.
 *
 * Die Geräte-Liste ist die Grundlage dafür, dass der Abgleich weiß, wem er
 * etwas schicken soll. Das Verzeichnis ist das, was der Mensch in der Wolke
 * SIEHT (2949t): ein Ordner, der nicht abgelegt wurde, fehlt beim nächsten
 * Öffnen, obwohl seine Dateien beim Anbieter liegen.
 */
export const CLOUD_STORAGE_KEYS = [
  KNOWN_DEVICES_KEY,
  ...CLOUD_INDEX_STORAGE_KEYS,
  CLOUD_FOLDER_SECRETS_KEY,
];

/**
 * Sicherung: Zugang zum Schließfach, Auswahl, Schalter, Lauf-Ausgang und die
 * Buchhaltung, was schon oben bzw. schon zurückgeholt ist (2949t).
 *
 * Die Buchhaltung meldet sich sonst nirgends: die Maschine nimmt ein `false`
 * von `setItem` hin (der nächste Lauf macht dieselbe Arbeit noch einmal —
 * harmlos für die Daten). Für den Menschen heißt es aber, dass jede Sicherung
 * wieder von vorn hochlädt, und das soll er dort erfahren, wo er sichert.
 */
export const CLOUD_BACKUP_STORAGE_KEYS = [
  BACKUP_CLOUD_ACCESS_KEY,
  CLOUD_BACKUP_SCOPE_KEY,
  CLOUD_BACKUP_ENABLED_KEY,
  CLOUD_BACKUP_STATUS_KEY,
  UPLOAD_STATE_KEY,
  BINARY_STATE_KEY,
  LOAD_STATE_KEY,
  STAND_STATE_KEY,
];

/**
 * Tagebuch: die Einträge selbst (die Medien liegen in der IndexedDB) und die
 * eigenen Fragen samt Schalter — ein abgelehnter Schalter sähe sonst gesetzt
 * aus, ohne zu liegen.
 */
export const DIARY_STORAGE_KEYS = [DIARY_ENTRIES_KEY, DIARY_SETTINGS_KEY];

/** Passwort-Tresor (597): die Einträge mit Passwörtern und 2FA-Schlüsseln, Kundenkarten und Tickets (597ay). */
export const PASSWORDS_STORAGE_KEYS = [PASSWORDS_KEY, VAULT_CARDS_KEY, VAULT_FILTERS_KEY, VAULT_PASSKEYS_KEY];

/**
 * Haus und Gruppen: die Warteschlangen für abwesende Mitglieder. Je Raum ein
 * eigener Schlüssel — der ANFANG deckt alle Räume auf einmal ab.
 *
 * Anhänge sind der Sonderfall (11.20): ihre Bytes liegen in der IndexedDB und
 * werden weiter angenommen, während der Schlüssel-Speicher schon voll ist.
 * Verloren geht der Eintrag, der auf sie zeigt — ein verwaister Anhang belegt
 * dann Platz, ohne jemandem zu nützen. Genau darum steht er mit in der Liste.
 */
export const ROOM_QUEUE_STORAGE_KEYS = [
  PINBOARD_PENDING_PREFIX,
  POLL_PENDING_PREFIX,
  SHOPPING_PENDING_PREFIX,
  BUDGET_PENDING_PREFIX,
  POCKET_MONEY_PENDING_PREFIX,
  TIMETABLE_PENDING_PREFIX,
  BRING_PENDING_PREFIX,
  FOOD_PENDING_PREFIX,
  MEAL_SUGGESTION_PENDING_PREFIX,
  COST_PENDING_PREFIX,
  GROUP_AREAS_PENDING_PREFIX,
  FAMILY_ROUND_PENDING_PREFIX,
  ATTACHMENT_PENDING_PREFIX,
  // 1950: Der Gruppen-LEBENSLAUF — Einladung, Rauswurf, Austritt,
  // Namensänderung. Er stand als einziger nicht hier, obwohl an ihm die
  // Einladung hängt: nimmt der Speicher den Eintrag nicht an, ist sie weder
  // zugestellt noch gemerkt, und der Einladende erfährt es sonst nirgends.
  GROUP_EVENT_PENDING_PREFIX,
];

/**
 * Houses: the pot the houses themselves lie in (2117). An approved join is
 * settled only once the house lies there (`storeApprovedSpace`) — on a full
 * device the answer waits at the server, and this is where the person learns
 * why nothing arrives.
 */
export const SPACES_STORAGE_KEYS = [SPACES_KEY];

/**
 * Momente: der Feed selbst und die Leitungs-Warteschlangen. Für den Menschen
 * ist beides dieselbe Auskunft — hier kommt gerade nichts an (1381).
 */
export const MOMENTS_STORAGE_KEYS = [MOMENTS_KEY, MOMENTS_PENDING_PREFIX];

/**
 * Erscheinungsbild: das aktive Bild und die gesicherten Themes.
 *
 * Bis 1445s war das hier gar nicht vertreten — `theme.ts` galt seit 1445b als
 * unbedenklich. Das war auf EINE Frage bezogen (ist es schlimm, wenn es
 * verloren geht?) und übersah die andere (ist es schlimm, wenn es WIRFT?). Es
 * ist beides: ein gewähltes Erscheinungsbild ist Inhalt, und der Wurf riss die
 * ganze Seite mit.
 */
export const APPEARANCE_STORAGE_KEYS = [
  DARK_MODE_KEY,
  THEME_KEY,
  THEME_PROFILES_KEY,
  BACKGROUND_SETTINGS_KEY,
];

/**
 * Benachrichtigungen: die Schalter, was eine Benachrichtigung zeigt, die
 * eigenen und die Verwalter-Ruhezeiten.
 *
 * 3642bt (card 0.134.4): alle vier lesen über das Nachhol-Brett — eine
 * Änderung, die der Speicher ablehnt, gilt trotzdem sofort. Genau darum muss
 * die Seite sagen, dass sie nicht im Speicher liegt (**P14**).
 */
export const NOTIFICATIONS_STORAGE_KEYS = [
  NOTIF_SETTINGS_KEY,
  NOTIF_CONTENT_KEY,
  QUIET_HOURS_KEY,
  QUIET_HOURS_GUARDIAN_KEY,
];

/**
 * Startseite: Kacheln, Spaltenzahl, gewählter Start-Bildschirm — und die
 * Wetter-EINSTELLUNGEN (Ansicht, Kopf-Stunden, Orte, aktiver Ort).
 *
 * Die Wetter-ZWISCHENSPEICHER stehen mit Absicht nicht dabei: die erneuern sich
 * beim nächsten Abruf von selbst und melden bewusst nichts (`weather.ts`,
 * `cacheWrite`). Ein Hinweis, der bei jedem verlorenen Wetter-Abruf erschiene,
 * stünde ständig da und sagte damit nichts mehr.
 */
export const START_SCREEN_STORAGE_KEYS = [
  DASHBOARD_TILES_PREFIX,
  DASHBOARD_COLUMNS_PREFIX,
  "aregoland_start_screen",
  STORAGE_VIEW_PREFIX,
  STORAGE_HEADER_HOURS_PREFIX,
  WEATHER_LOCATIONS_KEY,
  WEATHER_ACTIVE_KEY,
];

/**
 * Die Seite des KINDES: was der Verwalter geschickt hat und das Kind-Gerät
 * übernehmen soll (1445p).
 *
 * **Warum das eine eigene Liste ist.** Beim Verwalter geht es um das HALTEN der
 * Zustellung, hier um das ÜBERNEHMEN. Seit 1445 quittiert das Kind ehrlich
 * `applied:false`, wenn der Wert nirgends liegt — der Verwalter behält die
 * Zustellung dann und schickt sie erneut. Nur erfuhr davon auf dem Kind-Gerät
 * niemand: das Kind sieht eine Einstellung, die sein Verwalter längst geändert
 * hat, in seiner alten Fassung und kann sich nicht erklären, warum. Der Hinweis
 * sagt ihm, woran es liegt und was hilft — sonst steht die Absage nur in einer
 * Quittung, die kein Mensch liest (**P14**).
 */
export const CHILD_APPLIED_STORAGE_KEYS = [
  // Die Alters-Stufe selbst (1409c): faellt der Verwalter weg, setzt die App auf
  // Stufe 0 zurueck — und wenn der Speicher das nicht annimmt, nimmt sie
  // stattdessen den alten Satz WEG (`writeFskRecord`). Sicher ist das, aber
  // erklaerungsbeduerftig: ohne diesen Eintrag saehe das Kind seine Stufe
  // wechseln, ohne je zu erfahren, warum.
  FSK_STORAGE_KEY,
  "aregoland_guardian_fsk_last",
  "aregoland_child_room_likes",
  "aregoland_child_call_votes",
  "aregoland_child_world_mode",
  CHILD_ALLOW_LINKS_KEY,
  CHILD_SPACE_SEARCH_KEY,
  "aregoland_language",
  "aregoland_start_screen",
];

/**
 * Die Seite des KINDES, die andere Richtung (2158): was das Kind-Gerät den
 * Verwaltern MELDET — Bitten, Entscheidungen, Kalender-Abos, Cloud-Dienste.
 *
 * **Warum eine eigene Liste neben {@link CHILD_APPLIED_STORAGE_KEYS}.** Dort
 * geht es ums Übernehmen dessen, was der Verwalter geschickt hat; hier ums
 * Aufbewahren dessen, was zu ihm soll, bis eines seiner Geräte es abholt. Ein
 * Satz für beides sagte in einer der beiden Richtungen etwas Falsches.
 *
 * Eine Bitte, die nirgends liegt, sagt ihren Grund schon dort, wo das Kind
 * gebeten hat. Die reinen Hinweise (die Entscheidung über eine Anfrage, ein
 * Kalender-Abo, ein Cloud-Dienst) haben keine solche Stelle — sie gelten beim
 * Kind in jedem Fall, und wer sie auslöste, darf nichts anderes sehen als
 * sonst (**P9**). Für sie ist diese Karte der Ort: sie steht, solange die
 * Warteschlange abgewiesen wird, und geht, wenn sie wieder angenommen wird.
 */
export const CHILD_REPORT_STORAGE_KEYS = [GUARDIAN_RELAY_STORE_KEY];
