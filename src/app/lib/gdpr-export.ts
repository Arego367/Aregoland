/**
 * DSGVO Art. 20 — Structured data export.
 * Collects all user data from localStorage and produces a downloadable JSON file.
 * Runs entirely client-side (Privacy-First).
 *
 * 535f: Zusätzlich holt der "Full"-Pfad die server-seitig zum eigenen Gerät
 * gespeicherten Konto-/Geräte-Metadaten (Art. 15 + 20) über /account/export,
 * die rein lokal nicht sichtbar sind (FSK/Verwalter, Geräte-Anker, Push-Token,
 * Reminder-Fälligkeiten). Inhalte liegen nie am Server (eiserne Regel).
 */
import { proofHeaders } from "@/app/lib/proof-headers";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { todayLocal } from "@/app/lib/calendar-grid";
import { signData } from "@/app/auth/crypto";
import {
  getChatMedia,
  putChatMedia,
  hasChatMedia,
  chatMediaKindOf,
  type ChatMediaKind,
  type ChatMediaOrigin,
} from "@/app/lib/chat-media";
import { getMomentMedia } from "@/app/lib/moment-media";
import { momentSmallId, readArchivedMomentsOfActiveProfile } from "@/app/lib/moments";
import { getDiaryMedia } from "@/app/lib/diary-media";
import { ZipWriter } from "@/app/lib/zip-writer";
import { looksLikeZip, listZipEntries, readStoredEntry, type ZipEntry } from "@/app/lib/zip-reader";
import { appStateLabel } from "@/app/lib/app-state";
import { writeLocal, movedLocalKey } from "@/app/lib/local-store";
import { listBindings, listIdentities } from "@/app/lib/identities/registry";
import { readIdentityKeys } from "@/app/lib/identities/keys";
import { activeSignalIdentityId } from "@/app/lib/signal/identity-scope";

interface ExportCategory {
  category: string;
  data: unknown;
}

const EXPORT_KEYS: { category: string; keys: string[]; prefix?: string }[] = [
  {
    category: "profil",
    // 1347h: `aregoland_child_alias_memory` gehört dazu — es ist eine Zuordnung
    // „diese Geräte-Kennungen gehören diesem Kind", also Kennungen, die wir auf
    // dem Gerät halten. Was wir halten, gehört in die Auskunft.
    //
    // 1726f: `aregoland_al_id` dazu — einer der drei Konto-Anker, die
    // `backupItems()` bei JEDER Sicherung mit ablegt (`ACCOUNT_KEYS`). Er stand
    // weder im Export noch als Ausschluss, also still draußen; gefunden vom
    // Prüfer, als er die Reichweite der Wache maß. Die AL-ID ist die öffentliche
    // Kennung, die dieser Mensch anderen ohnehin zeigt, und die Server-Hälfte
    // gibt ihren Wert selbst heraus (`al_id_registry.spalten`, `weggelassen: {}`)
    // — zwei Hälften derselben Auskunft sagen damit dasselbe.
    //
    // DER ZWEITE ANKER, `aregoland_eudi_hash`, STEHT HIER NICHT MEHR (1726n).
    // Er kam in 1726f mit hinein, weil er am Quelltext gelesen ausdrücklich der
    // ÖFFENTLICHE Konto-Anker ist (`identity.ts`) und die Server-Hälfte mit „Den
    // Wert selbst hat nur dein Gerät" hierher zu verweisen schien. Für DIESES
    // Archiv war die Frage aber längst entschieden, und zwar von Aras (1142):
    // „Das mit EUDI hat da nichts verloren." — Herleitung in 1142f Punkt 5: der
    // Anker wirkt an anderer Stelle wie ein Losungswort, und ein Export ist eine
    // Datei, die durch fremde Hände geht. Der Server lässt ihn deshalb an drei
    // Stellen ausdrücklich weg (`user_auth`, `eudi_identity_link`,
    // `al_id_account_anchor`), und `exportGdprData` legt genau diese Antwort als
    // Kategorie `server_konto` in DIESELBE `daten.json`. Stünde der Wert zwei
    // Kategorien weiter, widerspräche das Archiv sich selbst.
    //
    // Der Satz der Server-Hälfte ist kein Verweis („schlag ihn drüben nach"),
    // sondern der Trost: du verlierst nichts, er liegt in deiner App. Die
    // richtige Antwort auf die Beobachtung des Prüfers — zwei Hälften zeigen
    // aufeinander und dazwischen liegt nichts — ist darum die BENANNTE Lücke in
    // GDPR_EXPORT_OMISSIONS, nicht der Wert. Nicht das Weglassen war der Fehler
    // dieses Deckblatts, das Schweigen war es.
    //
    // Zurück kommt die AL-ID trotzdem nicht — Grund in GDPR_IMPORT_EXCLUDED.
    keys: [
      "aregoland_identity",
      "aregoland_al_id",
      "aregoland_profile",
      "aregoland_child_profiles",
      "aregoland_child_alias_memory",
    ],
  },
  {
    category: "kontakte",
    // 1726: `aregoland_contact_categories_at` gehört dazu — der Zeitstempel je
    // Kontakt, WANN dieser Mensch die Kreis-Zuordnung zuletzt geändert hat
    // (`contact-categories.ts`). Ohne ihn steht die Zuordnung ohne ihre eigene
    // Geschichte da, und beim Rückspielen gewinnt jeder fremde Stand (LWW).
    keys: [
      "aregoland_contacts",
      "aregoland_contact_status",
      "aregoland_blocked",
      "aregoland_blocked_labels",
      "aregoland_contact_categories",
      "aregoland_contact_categories_at",
    ],
  },
  {
    // 1726: Bis dahin stand hier NUR `aregoland_calendar_events` — Geburtstage,
    // Etiketten, Ebenen, Zeitblöcke, Tages-Aufbau und die Termin-Vorgaben
    // fehlten der Auskunft still, obwohl die Sicherung sie längst führt. Der
    // Tester hat sechs davon als echten Inhalt angelegt und im Archiv nicht
    // wiedergefunden (1714m).
    category: "kalender",
    keys: [
      "aregoland_calendar_events",
      "aregoland_calendar_time_blocks",
      "aregoland_calendar_labels",
      "aregoland_calendar_birthdays",
      "aregoland_calendar_days_config",
      "aregoland_calendar_layers",
      "aregoland_calendar_event_defaults",
    ],
  },
  {
    category: "spaces",
    // 1726: `aregoland_spaces_order` dazu — die selbst gewählte Reihenfolge der
    // Häuser. Sie steht nirgends sonst; ohne sie kommt der Bestand zurück und
    // die Ordnung, die dieser Mensch hergestellt hat, ist weg.
    keys: ["aregoland_spaces", "aregoland_spaces_order", "aregoland_deleted_spaces", "aregoland_space_deaths", "aregoland_space_appearance", "aregoland_space_custom_emojis", "aregoland_space_image_refs", "aregoland_space_chats", "aregoland_space_versions"],
  },
  {
    category: "chats",
    keys: ["aregoland_chats"],
    prefix: "aregoland_msg_",
  },
  {
    // 1272: Der Weg INS Haus — eigene Anfrage, Bitte ans Verwalter-Gerät,
    // zurückgehaltene Zusage. Bewusst nicht unter `spaces`: dort stehen Häuser,
    // in denen das Konto ist oder war, hier steht, wohin es gerade WILL. Drei
    // eigene Lebensläufe, und beim Rückspielen drei verschiedene Antworten
    // (siehe GDPR_KEY_MAP und GDPR_IMPORT_EXCLUDED) — in `spaces` ließe sich das
    // gar nicht ausdrücken.
    //
    // Der Server-Teil deckt das NICHT ab, auch wenn er ähnlich klingt:
    // `account-export.js` gibt unter `meine_beitritts_anfragen` die Zeilen aus
    // `join_requests` heraus, also nur die NOCH OFFENEN, ohne Haus-Namen (der
    // steht dort nur in der versiegelten Hülle). Ist die Anfrage beantwortet,
    // ist die Server-Zeile weg und die Marke hier der einzige Beleg, dass dieser
    // Mensch je gefragt hat. Die Bitte des Kindes und die gehaltene Zusage haben
    // überhaupt keine Server-Seite — sie stehen nur hier.
    category: "beitritte",
    keys: [
      "aregoland_pending_join_requests",
      "aregoland_child_space_join_wish",
      "aregoland_held_join_responses",
    ],
  },
  {
    // 1375j: Der Verwalter-Verlauf. Bis dahin holte ihn `fetchOwnGuardianAuditData`
    // vom Server; seit 1375h/i liegt er auf dem Gerät, und ohne diesen Eintrag
    // fiele er still aus der Auskunft — genau das, was Card 2.6 ausschließt
    // („Eine Lücke bleibt nie still"). Beide Seiten stehen hier, weil beide
    // vorkommen können: `child_guardian_audit` ist der Verlauf, den ein Kind über
    // sich führt, `guardian_audit_detail` der, den ein Verwalter über sein
    // eigenes Handeln führt.
    category: "verwalter_verlauf",
    keys: ["aregoland_child_guardian_audit", "aregoland_guardian_audit_detail"],
  },
  {
    category: "einstellungen",
    // 1726: `aregoland_fsk` und `aregoland_child_settings` gehören in die
    // AUSKUNFT — die Stufe und die vom Verwalter zugestellten Kind-Einstellungen
    // (`visibleSpaceIds`; bei Bestandsgeräten noch ein totes `calls_enabled`, 4703f) sind Angaben über diesen Menschen,
    // und zwar die folgenreichsten, die die App über ihn führt. Was sie
    // BEWIRKEN, lässt sich aus der Datei nicht wieder scharf machen: beide
    // stehen mit Grund in GDPR_IMPORT_EXCLUDED.
    keys: [
      "aregoland_tabs",
      "aregoland_language",
      "aregoland_dark_mode",
      "aregoland_start_screen",
      "aregoland_notifications",
      "aregoland_privacy_visibility",
      "aregoland_fsk",
      "aregoland_child_settings",
    ],
  },
  {
    // 1726: Aufgaben und Aufgaben-Listen. Standen in der Sicherung, nicht in der
    // Auskunft — vom Tester angelegt und im Archiv nicht wiedergefunden (1714m).
    category: "aufgaben",
    keys: ["aregoland_tasks", "aregoland_task_lists"],
  },
  {
    // 1726: Tagebuch — Einträge (Text, Stimmung, Datum) und die eigenen
    // täglichen Fragen. Die Fotos und Sprachnotizen dazu liegen in der
    // Medien-Datenbank; 2912w: sie gehen über `collectOtherMediaRefs` in den
    // Ordner `medien/`, hier steht der Text.
    category: "tagebuch",
    keys: ["aregoland_diary_entries", "aregoland_diary_settings"],
  },
  {
    // 597: Passwort-Tresor — Passwörter, Notizen und 2FA-Schlüssel. Sie gehören
    // dem Menschen wie alles andere hier; ohne sie könnte er den Tresor nicht
    // mitnehmen. Wo das Archiv danach liegt, entscheidet er.
    category: "tresor",
    keys: ["aregoland_passwords", "aregoland_vault_cards", "aregoland_vault_filters", "aregoland_vault_filter_menu", "aregoland_vault_passkeys"],
  },
  {
    // Kochen (0.1.106): the own recipes (photo inside, as the device keeps it)
    // and the person's meals, sorts, allergens, shops and saved filters.
    category: "kochen",
    keys: ["aregoland_recipes", "aregoland_cooking_settings"],
  },
  {
    // 1726: Kreis — die Momente dieses Menschen.
    category: "kreis",
    keys: ["aregoland_moments"],
  },
  {
    // 1726: Taschengeld — Einstellung (Betrag/Rhythmus), Kassenbuch und offene
    // Anfragen. Die Outbox (`aregoland_pocket_money_pending_*`) steht bewusst
    // nicht dabei: sie gehört dem Sende-Weg, nicht dem Bestand — dieselbe
    // Grenze, die auch die Sicherung zieht.
    category: "taschengeld",
    keys: [
      "aregoland_pocket_money_config",
      "aregoland_pocket_money_ledger",
      "aregoland_pocket_money_requests",
    ],
  },
  {
    // 1726: Der Wolke-INDEX. Der schwerste der 28 Schlüssel, und der Quelltext
    // der Sicherung sagt selbst warum: die Datei-Bytes liegen beim Anbieter
    // dieses Menschen als verschlüsselte Blobs, „deren Namen und Zuordnung nur
    // der Index kennt". Ohne den Index ist sein Bestand dort wertlos — eine
    // Auskunft, die ihn weglässt, händigt einen Schlüsselbund ohne Schlösser aus.
    //
    // `aregoland_cloud_index_replicas` steht hier so wenig wie in der Sicherung:
    // es ist Laufzeit-Buchführung darüber, welches Gerät welche Datei gerade
    // vorhält, keine Angabe über den Menschen.
    //
    // Aus `aregoland_cloud_index_providers` fällt das Feld `config` heraus — es
    // trägt bei PKCE-Konten den lebenden OAuth-Zugang. Steht mit Grund in
    // GDPR_EXPORT_OMISSIONS und im Archiv, nicht nur hier.
    category: "wolke",
    keys: [
      "aregoland_cloud_index_folders",
      "aregoland_cloud_index_files",
      "aregoland_cloud_index_versions",
      "aregoland_cloud_index_tags",
      "aregoland_cloud_index_settings",
      "aregoland_cloud_index_providers",
    ],
  },
  {
    // 1726: Welt — die eigenen Filter, Listen, Einstellungen und was dieser
    // Mensch schon gesehen hat. `world_seen` ist die Sorte Angabe, die man
    // besonders ungern still weglässt: sie beschreibt sein Verhalten.
    category: "welt",
    keys: [
      "aregoland_world_filters",
      "aregoland_world_lists",
      "aregoland_world_seen",
      "aregoland_world_settings",
    ],
  },
];

/**
 * 2941at — WHERE ONE PART OF THE ARCHIVE READS FROM. The active profile reads
 * its `aregoland_*` keys as they stand; a sleeping profile (profiles.ts) lies
 * as the same keys under its snapshot prefix `__p_<id>__`, and its source
 * hands them out without the prefix. So every collector below reads a sleeping
 * profile exactly as the active one, and its `daten.json` names the keys the
 * way an import knows them.
 */
export interface GdprPartSource {
  get(key: string): string | null;
  /** Every key of this part, under the name the active profile would carry. */
  keys(): string[];
}

function allLocalKeys(): string[] {
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key) out.push(key);
  }
  return out;
}

export const ACTIVE_PART: GdprPartSource = {
  get: (key) => localStorage.getItem(key),
  keys: allLocalKeys,
};

/** The source of a sleeping profile, by its snapshot prefix (`profileSnapshotPrefix`). */
export function snapshotPart(prefix: string): GdprPartSource {
  return {
    get: (key) => localStorage.getItem(prefix + key),
    keys: () => allLocalKeys().filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)),
  };
}

function collectPrefixKeys(prefix: string, src: GdprPartSource): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of src.keys()) {
    if (key.startsWith(prefix)) {
      const raw = src.get(key);
      if (raw === null) continue;
      try {
        result[key] = JSON.parse(raw);
      } catch {
        result[key] = raw;
      }
    }
  }
  return result;
}

function collectCategory(entry: typeof EXPORT_KEYS[number], src: GdprPartSource): ExportCategory {
  const data: Record<string, unknown> = {};

  for (const key of entry.keys) {
    const raw = src.get(key);
    if (raw === null) continue;
    try {
      data[key] = JSON.parse(raw);
    } catch {
      data[key] = raw;
    }
  }

  if (entry.prefix) {
    Object.assign(data, collectPrefixKeys(entry.prefix, src));
  }

  // 1490bi: the feed stores each recipient list once (`aregoland_moments_recipients`)
  // and its entries point at it. The export hands the moments out whole, as they
  // were before — readable for the person, and the same form an import writes back.
  if (Array.isArray(data.aregoland_moments)) {
    let lists: Record<string, unknown> = {};
    try { lists = JSON.parse(src.get("aregoland_moments_recipients") ?? "{}") ?? {}; } catch { /* no lists: nothing to fill in */ }
    data.aregoland_moments = (data.aregoland_moments as Record<string, unknown>[]).map((m) => {
      if (!m || typeof m !== "object" || typeof m.recipientsRef !== "string") return m;
      const { recipientsRef, ...rest } = m;
      const list = lists[recipientsRef as string];
      return { ...rest, recipients: Array.isArray(list) ? list : [] };
    });
  }

  return { category: entry.category, data };
}

/**
 * Aufgabe 286: Allowlist der Identitäts-Felder, die in den DSGVO-Export dürfen.
 * Bewusst KEINE Blocklist einzelner Namen — ein umbenanntes oder neu
 * hinzukommendes Schlüssel-Feld (privateKeyJwk, signingPrivateKeyJwk, …) würde
 * sonst wieder durchrutschen. Nur ausdrücklich gelistete (nicht-geheime) Felder
 * werden kopiert; alles andere fällt raus. publicKeyJwk ist öffentlich und darf
 * raus, privateKeyJwk steht bewusst NICHT auf der Liste.
 */
const IDENTITY_EXPORT_ALLOWLIST = [
  "deviceId",
  "displayName",
  "publicKeyJwk",
  "credentialId",
  "keystoreAlias",
  "hardwareSecurityLevel",
  "hardwareUnlockRequired",
  "createdAt",
  "keyMaterial",
  "keyType",
  "isMainDevice",
  "is_child",
  "accountType",
  "guardians",
] as const;

/**
 * True, wenn der Wert wie ein privater JWK aussieht (enthält Schlüssel-Geheimnis).
 * EC/RSA: privater Exponent `d`; symmetrisch (oct): `k`; RSA-CRT-Parameter `p`/`q`.
 * Öffentliche JWKs (publicKeyJwk) haben keines dieser Felder und bleiben erhalten.
 */
function isPrivateJwk(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const o = value as Record<string, unknown>;
  if (typeof o.kty !== "string") return false;
  return "d" in o || "k" in o || "p" in o || "q" in o;
}

/**
 * Entfernt rekursiv jedes private Schlüsselmaterial aus beliebigen Strukturen.
 * Defensive Absicherung über die Identitäts-Allowlist hinaus: selbst wenn an
 * anderer Stelle (oder durch ein künftig umbenanntes Feld) ein privater JWK in
 * den Export geriete, wird er hier verworfen — unabhängig vom Feld-Namen.
 */
function stripPrivateJwksDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripPrivateJwksDeep);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (isPrivateJwk(val)) continue;
      out[key] = stripPrivateJwksDeep(val);
    }
    return out;
  }
  return value;
}

/**
 * 1726: Die Felder eines Anbieter-Kontos, die in die Auskunft dürfen.
 *
 * Wie bei {@link IDENTITY_EXPORT_ALLOWLIST} bewusst eine ALLOWLIST und keine
 * Liste verbotener Namen: `config` ist ein `Record<string, unknown>`, dessen
 * Inhalt je Anbieter frei ist — welche Felder darin ein Geheimnis sind, lässt
 * sich gar nicht abschließend aufzählen. Beim PKCE-Weg stehen dort heute
 * `refresh_token` und `access_token` im Klartext (`cloud-oauth-pkce.ts`), also
 * ein lebender Vollzugriff auf die fremde Cloud dieses Menschen. Ein ZIP im
 * Download-Ordner ist dafür der falsche Ort.
 *
 * Was bleibt, beantwortet die Auskunfts-Frage trotzdem: WELCHE Anbieter-Konten
 * dieser Mensch angebunden hat, wie er sie genannt hat, wie groß sie sind und
 * wann sie zuletzt erreichbar waren.
 */
const PROVIDER_EXPORT_ALLOWLIST = [
  "id",
  "provider",
  "label",
  "quotaBytes",
  "lastTestAt",
  "lastTestOk",
  "createdAt",
  "updatedAt",
] as const;

/**
 * 1726 — Was die Auskunft bewusst NICHT enthält, und warum
 * ({@link GDPR_EXPORT_OMISSIONS}, direkt unter diesem Typ).
 *
 * Zwei Formen, und der Unterschied entscheidet, wer davon betroffen ist:
 *  - `scope: "key"` — der ganze localStorage-Schlüssel bleibt draußen.
 *  - `scope: "field"` — der Schlüssel ist in der Auskunft, aber entkernt: nur
 *    die Felder aus `keepFields` kommen mit.
 *
 * DREI DINGE HÄNGEN AN DIESER EINEN LISTE, und das ist der Zweck:
 *  1. Sie ENTKERNT (siehe {@link sanitizeExport}) — es gibt keine zweite Stelle,
 *     an der ein Feld wegfällt, die man vergessen könnte.
 *  2. Sie steht im ARCHIV (`nicht-im-export.txt`) — ein Ausschluss, den nur der
 *     Quelltext kennt, ist für den Menschen dasselbe wie ein stilles Weglassen,
 *     und genau das ist bei einer Auskunft der schlimmere Fehler (dieselbe Linie
 *     wie `fehlende-daten.txt` und `fehlende-medien.txt`).
 *  3. Sie ist die zweite Hälfte der WACHE: ein Smoke (im Schnitt 2870a69d
 *     gelöscht) verlangte, dass jeder Schlüssel, den dieses Gerät sichert
 *     (`backedUpStorageKeys()` in `cloud-backup-engine.ts` — die Kategorien UND
 *     die Konto-Anker), entweder in {@link EXPORT_KEYS} steht ODER hier mit
 *     `scope: "key"` und Grund. Wer einen Schlüssel zur Sicherung hinzufügt und
 *     den Export vergisst, wird rot statt still (**S12**).
 *
 * Bis 1726n stand hier kein einziger `scope: "key"`-Eintrag, und das war eine
 * Aussage und kein leerer Platz: es gab keinen gesicherten Schlüssel, den die
 * Auskunft weglässt. Seit 1726n gibt es genau einen — den EUDI-Anker —, und die
 * Aussage ist damit nicht schwächer geworden, sondern wahr: der Ausschluss steht
 * jetzt im Archiv, statt still zu fehlen. Wer den nächsten hinzufügt, schreibt
 * seinen Grund so, dass ein Mensch ihn ohne Quelltext versteht.
 */
export interface GdprExportOmission {
  /** Der localStorage-Schlüssel, um den es geht. */
  key: string;
  scope: "key" | "field";
  /** Nur bei `scope: "field"`: die Felder, die bleiben. Alles andere fällt. */
  keepFields?: readonly string[];
  /** Ein Satz für Menschen — er landet wortwörtlich im Archiv. */
  reason: string;
}

/** Die Liste selbst — Begründung und die drei Verwendungen stehen darüber. */
export const GDPR_EXPORT_OMISSIONS: readonly GdprExportOmission[] = [
  {
    // 1726n — der EINZIGE `scope: "key"`-Eintrag, und er ist keine Abwägung von
    // hier: Aras hat sie 1142 für dieses Archiv getroffen („Das mit EUDI hat da
    // nichts verloren."), Herleitung in 1142f Punkt 5. Die Server-Hälfte
    // desselben Archivs hält den Wert an drei Stellen zurück und nennt statt
    // seiner die Kategorie mit Zweck und Frist (`EUDI_KATEGORIE`,
    // `account-export.js`) — sie landet als Kategorie `server_konto` in
    // derselben `daten.json`. Stünde der Wert zwei Kategorien weiter, sagte eine
    // Datei zweimal Verschiedenes. Art. 15 ist mit der Kategorie gedeckt.
    //
    // Der Satz unten und der der Server-Hälfte werden zusammen gelesen und
    // müssen zusammenpassen: dort steht, WAS der Anker ist, wozu es ihn gibt und
    // wie lange er bleibt; hier steht, warum sein WERT nicht in der Datei liegt.
    // Keiner der beiden wiederholt den anderen, und keiner widerspricht ihm.
    //
    // Zurückgespielt wird er ohnehin nicht — eigener Grund in
    // GDPR_IMPORT_EXCLUDED, der stehen bleibt: ein Archiv aus der Zeit vor 1726n
    // trägt den Wert noch, und dann muss der Import ihn benennen statt ihn still
    // zu übergehen.
    key: "aregoland_eudi_hash",
    scope: "key",
    reason:
      'Dein Konto-Anker steht nicht in diesem Archiv. Er schließt an anderer ' +
      'Stelle etwas auf, und eine Datei wie diese geht durch fremde Hände: über ' +
      'deinen Download-Ordner, deine Mail, deine Cloud. Deshalb bleibt sein Wert ' +
      'auf deinem Gerät. Was er ist, wozu es ihn gibt und wie lange er bleibt, ' +
      'steht trotzdem in deiner Auskunft — bei den Konto-Daten vom Server ' +
      '(Kategorie „server_konto" in daten.json). Verloren geht dir nichts: du ' +
      'brauchst ihn aus dieser Datei nicht, er kommt von selbst wieder, wenn du ' +
      'dein Konto auf ein Gerät zurückholst.',
  },
  {
    key: "aregoland_identity",
    scope: "field",
    keepFields: IDENTITY_EXPORT_ALLOWLIST,
    // Einfache Anführungszeichen wie in GDPR_IMPORT_EXCLUDED, damit das deutsche
    // Zitat-Paar „…" im Text stehen kann, ohne die Zeichenkette zu schließen.
    reason:
      'Deine Konto-Identität steht in der Auskunft, aber ohne deinen privaten ' +
      'Schlüssel. Er darf dein Gerät nicht verlassen — das ist die Zusage, auf ' +
      'der die ganze Verschlüsselung steht. Ohne ihn kann niemand deine ' +
      'Nachrichten mitlesen, auch wir nicht. Dein Konto holst du dir über ' +
      '„Vorhandenes Konto hinzufügen" oder aus deiner Sicherung auf ein neues ' +
      'Gerät, nicht aus dieser Datei.',
  },
  {
    key: "aregoland_cloud_index_providers",
    scope: "field",
    keepFields: PROVIDER_EXPORT_ALLOWLIST,
    reason:
      "Deine angebundenen Cloud-Konten stehen in der Auskunft — welcher " +
      "Anbieter, wie du sie genannt hast, wie groß sie sind. Die Zugangsdaten " +
      "dazu stehen NICHT darin: das sind lebende Schlüssel zu deiner Cloud, und " +
      "jeder, der diese Datei in die Hand bekäme, käme damit an all deine " +
      "Dateien dort. Sie bleiben auf deinem Gerät.",
  },
];

/** Nur die Felder aus `keep` behalten — bei einer Liste je Eintrag. */
function keepOnly(value: unknown, keep: readonly string[]): unknown {
  if (Array.isArray(value)) return value.map((v) => keepOnly(v, keep));
  if (typeof value !== "object" || value === null) return value;
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const field of keep) if (field in src) out[field] = src[field];
  return out;
}

/**
 * Entkernt die Schlüssel aus {@link GDPR_EXPORT_OMISSIONS} und wirft danach
 * jedes private Schlüsselmaterial weg.
 *
 * Bis 1726 stand die Identitäts-Entkernung hier fest verdrahtet und nur für die
 * Kategorie `profil`. Sie kommt jetzt aus der Liste — dieselbe Wirkung, aber
 * derselbe Satz, den auch das Archiv hinschreibt. Zwei Fassungen einer Zusage
 * laufen auseinander; eine kann es nicht.
 */
function sanitizeExport(categories: ExportCategory[]): ExportCategory[] {
  return categories.map((cat) => {
    let data = cat.data;

    if (typeof data === "object" && data !== null && !Array.isArray(data)) {
      const d = { ...(data as Record<string, unknown>) };
      let touched = false;
      for (const om of GDPR_EXPORT_OMISSIONS) {
        if (!om.keepFields || !Object.hasOwn(d, om.key)) continue;
        d[om.key] = keepOnly(d[om.key], om.keepFields);
        touched = true;
      }
      if (touched) data = d;
    }

    // Defensive Netz: privates Schlüsselmaterial darf nirgendwo im Export landen.
    return { ...cat, data: stripPrivateJwksDeep(data) };
  });
}

/**
 * Warum eine Kategorie fehlt. Nur Gründe, bei denen wirklich etwas fehlt —
 * „der Server gibt dazu bewusst nichts heraus" ist keine Lücke, sondern die
 * richtige Antwort.
 */
export type GdprExportGapReason =
  /** Das Signieren scheiterte (Fingerabdruck abgebrochen, Schlüssel nicht nutzbar). */
  | "signature_failed"
  /** Der Server war nicht erreichbar oder antwortete unlesbar. */
  | "unreachable"
  /** Der Server antwortete mit einem Fehler. */
  | "server_error"
  /** 3403: a further identity whose key this device does not hold (not set up here yet). */
  | "not_on_this_device";

/** Eine Kategorie, die in den Export gehört hätte, aber nicht geholt werden konnte. */
export interface GdprExportGap {
  /** Wie die Kategorie in `categories` hieße, wenn sie da wäre. */
  category: string;
  reason: GdprExportGapReason;
  /** HTTP-Status, falls der Server überhaupt geantwortet hat. */
  status?: number;
}

export interface GdprExportResult {
  exportDate: string;
  appVersion: string;
  categories: ExportCategory[];
  /**
   * Kategorien, die fehlen, obwohl es sie geben müsste. Fehlt das Feld, ist der
   * Export vollständig. Landet zusätzlich als `fehlende-daten.txt` im Archiv —
   * ein Export, der etwas verschweigt, ist bei einer Auskunft schlimmer als
   * einer, der die Lücke benennt.
   */
  gaps?: GdprExportGap[];
  /**
   * 1726 — Was aus {@link GDPR_EXPORT_OMISSIONS} auf DIESES Archiv wirklich
   * zutrifft (der Schlüssel liegt auf diesem Gerät). Landet zusätzlich als
   * `nicht-im-export.txt`. Fehlt das Feld, wurde nichts weggelassen.
   *
   * Getrennt von {@link gaps} und das mit Absicht: eine Lücke ist ein Unfall,
   * den ein zweiter Versuch heilen kann („der Server war nicht erreichbar");
   * das hier ist eine Entscheidung, die bei jedem Versuch gleich ausfällt. Beides
   * in einer Liste hieße, dem Menschen ein „versuch es später nochmal"
   * hinzuschreiben, das nie eintritt (**P14**).
   */
  omissions?: GdprExportOmission[];
}

/**
 * Ergebnis eines der beiden Server-Teile. Die Unterscheidung ist der Kern:
 * `data: null, gap: null` heißt „dazu gibt es nichts" (richtig so, z.B. ein
 * Konto ohne Verwalter-Verlauf), `gap` gesetzt heißt „dazu gibt es etwas, wir
 * kamen aber nicht heran". Nur der zweite Fall gehört sichtbar ins Archiv.
 */
export interface GdprServerPart {
  data: unknown | null;
  gap: GdprExportGap | null;
}

/** Collect all user data into a structured export object */
export function collectGdprExport(src: GdprPartSource = ACTIVE_PART): GdprExportResult {
  const raw = EXPORT_KEYS.map((entry) => collectCategory(entry, src));
  const sanitized = sanitizeExport(raw);
  // 1726: Nur die Auslassungen nennen, die diesen Menschen wirklich betreffen —
  // wer nie ein Cloud-Konto angebunden hat, soll nicht lesen, dass dessen
  // Zugangsdaten fehlen. Gefragt wird der Gerätespeicher, nicht `sanitized`:
  // ein ganz weggelassener Schlüssel steht dort per Definition nicht drin.
  const omissions = GDPR_EXPORT_OMISSIONS.filter((om) => src.get(om.key) !== null);
  return {
    exportDate: new Date().toISOString(),
    appVersion: appStateLabel(),
    categories: sanitized,
    ...(omissions.length ? { omissions: [...omissions] } : {}),
  };
}

/**
 * 535f: Holt die server-seitig zum eigenen Gerät gespeicherten Konto-/Geräte-
 * Daten (DSGVO Art. 15 + 20). Authentifiziert über die eigene Signatur; der
 * Server gibt nur Zeilen heraus, deren device_id == requester ist. Inhalte hält
 * der Server nie — nur Metadaten.
 *
 * Ein Fehlschlag (offline, Signatur abgebrochen, Server-Fehler) lässt den
 * lokalen Export unberührt, wird aber als Lücke gemeldet: diese Kategorie gibt
 * es für JEDES Konto, ein leeres Ergebnis ist hier also nie die richtige
 * Antwort. Wer sie nicht bekommt, soll das schwarz auf weiß sehen.
 */
export async function fetchServerAccountData(identity: UserIdentity): Promise<GdprServerPart> {
  return fetchServerPart(identity.deviceId, identity.publicKeyJwk,
    (data) => signData(getSigningKey(identity), data));
}

/** The server part of one device id, signed by `sign` (the main identity or a further one, 3403). */
async function fetchServerPart(
  deviceId: string,
  publicKeyJwk: JsonWebKey,
  sign: (data: string) => Promise<string>,
): Promise<GdprServerPart> {
  const category = "server_konto";
  const ts = new Date().toISOString();
  let sig: string;
  try {
    sig = await sign(deviceId + "account_export" + ts);
  } catch {
    return { data: null, gap: { category, reason: "signature_failed" } };
  }
  try {
    // 2955cq: the proof in headers, not in the address.
    const params = new URLSearchParams({ requester_id: deviceId });
    const resp = await fetch(`/account/export/${encodeURIComponent(deviceId)}?${params}`, {
      headers: proofHeaders({ signature: sig, timestamp: ts, publicKeyJwk }),
    });
    if (!resp.ok) return { data: null, gap: { category, reason: "server_error", status: resp.status } };
    const data = await resp.json();
    // 2912w: this category exists for every account — an answer without it is a gap.
    if (!data?.export) return { data: null, gap: { category, reason: "server_error", status: resp.status } };
    return { data: data.export, gap: null };
  } catch {
    return { data: null, gap: { category, reason: "unreachable" } };
  }
}

/**
 * 1375j: `fetchOwnGuardianAuditData` ist ENTFERNT. Den Verwalter-Verlauf holte
 * es von `GET /child-settings/export/:child_id`; seit 1375h/i liegt er auf dem
 * Gerät und geht über {@link EXPORT_KEYS} (Kategorie `verwalter_verlauf`) mit
 * hinaus. Die Auskunft verliert nichts, sie holt es näher.
 */
/**
 * Wie collectGdprExport, aber inkl. der server-seitigen Konto-Daten (Art. 15).
 * Ohne Identität (nicht eingeloggt) entfällt der Server-Teil — der lokale
 * Export bleibt vollständig erhalten. Was trotz Identität nicht zu holen war,
 * steht danach in `gaps` und im Archiv in `fehlende-daten.txt`.
 */
/**
 * 2912w: the cold moment archive (IndexedDB, beyond the warm cap) belongs to the
 * export like the warm feed in `kreis`. Unreadable = said so in the category,
 * never silently left out.
 * 3005: only this profile's part — the store is one per device and also holds
 * the moments of the other profiles on it.
 */
async function addArchivedMoments(base: GdprExportResult): Promise<void> {
  try {
    const archived = await readArchivedMomentsOfActiveProfile();
    if (archived.length) base.categories.push({ category: "kreis_archiv", data: stripPrivateJwksDeep(archived) });
  } catch {
    base.categories.push({ category: "kreis_archiv", data: { nicht_lesbar: "Das Momente-Archiv auf diesem Gerät war beim Export nicht lesbar." } });
  }
}

export async function collectGdprExportFull(
  identity: UserIdentity | null,
  src: GdprPartSource = ACTIVE_PART,
): Promise<GdprExportResult> {
  const base = collectGdprExport(src);
  // The moment archive (IndexedDB) belongs to the profile active on this device.
  const withArchive = src === ACTIVE_PART;
  if (!identity) {
    if (withArchive) await addArchivedMoments(base);
    return base;
  }

  // 1375j: Es ist wieder nur EIN Server-Teil zu holen — der Verwalter-Verlauf
  // kommt aus dem lokalen Topf. Damit fällt auch der Grund für das
  // Nacheinander-Holen aus 1178 weg: Dort standen ZWEI Holer, die je vorher
  // signieren, und bei einem Passkey-Konto (`keyType: 'webauthn'`) ist jede
  // Signatur ein `navigator.credentials.get()`. Davon lässt der Browser nur EINE
  // gleichzeitig zu — parallel geholt fehlte darum bei jedem Fingerabdruck-Konto
  // genau eine Kategorie im Export, ohne Fehler und ohne Hinweis. Der Preis dafür
  // war ein zweiter Fingerabdruck-Dialog. Beides ist jetzt erledigt: ein Holer,
  // eine Signatur, ein Dialog, keine stille Lücke.
  const server = await fetchServerAccountData(identity);
  if (withArchive) await addArchivedMoments(base);

  if (server.data) {
    // Defensives Netz auch über die Server-Daten (der Server hält zwar kein
    // privates Schlüsselmaterial, aber die Export-Garantie gilt überall gleich).
    base.categories.push({ category: "server_konto", data: stripPrivateJwksDeep(server.data) });
  }

  const gaps = [server.gap].filter((g): g is GdprExportGap => g !== null);
  if (gaps.length) base.gaps = gaps;
  return base;
}

// ── DSGVO-Archiv: Chat-Medien als echte Dateien beilegen (Aufgabe 832) ───────
//
// Der Export ist ein ZIP: `daten.json` (der localStorage-/Server-Teil oben) plus
// ein Ordner `medien/<mediaId>.<endung>` mit den Bytes. Kein Base64 in der JSON —
// das bläht sie um ein Drittel auf und niemand kann die Fotos darin ansehen; ein
// Ordner mit echten JPGs erfüllt Art. 20 (gängiges, maschinenlesbares Format)
// besser als eine Gigabyte-JSON, die kein Programm mehr aufkriegt.
//
// Die Bytes liegen in der Medien-Datenbank (`chat-media.ts`, IndexedDB), auf die
// `daten.json` nur über die `mediaId` verweist. Diese Verweise laufen wir hier ab
// und legen die zugehörigen Bytes bei — genau das, was dem Export bisher fehlte.

/** Eine Nachricht, die auf ein Medium zeigt — mit dem Kontext für die Fehl-Liste. */
interface ChatMediaRef {
  mediaId: string;
  /** 2912w: besides chat media also moment media and diary photos/voice notes. */
  origin: ChatMediaOrigin | "moment" | "diary";
  /** Raum- bzw. Kanal-Id (roher Bezeichner — nur als grober Hinweis). */
  container: string;
  timestamp?: string;
  type?: string;
  fileMime?: string;
  fileName?: string;
}

/**
 * Sammelt jede `mediaId`, auf die eine exportierte Nachricht zeigt — 1:1-/
 * Gruppen-Verläufe (`aregoland_msg_*`) und Haus-Chats (`aregoland_space_chats`),
 * dieselben Quellen, die auch in `daten.json` landen. Ein kaputter Verlauf wird
 * übersprungen: der Export soll nicht an einer korrupten Zeile scheitern.
 */
function collectChatMediaRefs(sources: readonly GdprPartSource[] = [ACTIVE_PART]): ChatMediaRef[] {
  const refs: ChatMediaRef[] = [];
  const seen = new Set<string>();
  const push = (r: ChatMediaRef) => {
    if (r.mediaId && !seen.has(r.mediaId)) { seen.add(r.mediaId); refs.push(r); }
  };

  // 2941at: one media store serves every profile on the device (chat-media.ts
  // knows no profile), so the parts of one archive share one `medien/` folder.
  for (const src of sources) {
    for (const key of src.keys()) {
      if (!key.startsWith("aregoland_msg_")) continue;
      const container = key.slice("aregoland_msg_".length);
      try {
        const msgs = JSON.parse(src.get(key) ?? "[]");
        if (!Array.isArray(msgs)) continue;
        for (const m of msgs) {
          if (m?.mediaId) push({
            mediaId: m.mediaId, origin: "direct", container,
            timestamp: m.timestamp, type: m.type, fileMime: m.fileMime, fileName: m.fileName,
          });
        }
      } catch { /* korrupter Verlauf — überspringen */ }
    }

    try {
      const raw = src.get("aregoland_space_chats");
      if (raw) {
        const all = JSON.parse(raw) as Record<string, unknown>;
        for (const [container, msgs] of Object.entries(all)) {
          if (!Array.isArray(msgs)) continue;
          for (const m of msgs) {
            if (m?.mediaId) push({
              mediaId: m.mediaId, origin: "space", container,
              timestamp: m.timestamp, type: m.type, fileMime: m.fileMime, fileName: m.fileName,
            });
          }
        }
      }
    } catch { /* korrupt — überspringen */ }
  }

  return refs;
}

/**
 * 2912w: the media of moments (warm feed and cold archive) and of the diary lie
 * in their own IndexedDB stores; `daten.json` only carries their ids. Without
 * these refs the archive left them out silently.
 */
async function collectOtherMediaRefs(seen: Set<string>): Promise<ChatMediaRef[]> {
  const refs: ChatMediaRef[] = [];
  const push = (r: ChatMediaRef) => {
    if (r.mediaId && !seen.has(r.mediaId)) { seen.add(r.mediaId); refs.push(r); }
  };
  const fromMoments = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const m of list) {
      if (typeof m?.mediaId === "string") push({ mediaId: m.mediaId, origin: "moment", container: String(m.id ?? ""), timestamp: m.createdAt, type: m.mediaKind === "video" ? "video" : "image" });
    }
  };
  try { fromMoments(JSON.parse(localStorage.getItem("aregoland_moments") ?? "[]")); } catch { /* korrupt — überspringen */ }
  // 3005: only the active profile's archived moments — their media, not the device's.
  try { fromMoments(await readArchivedMomentsOfActiveProfile()); } catch { /* Archiv nicht lesbar — steht in kreis_archiv */ }
  try {
    const entries = JSON.parse(localStorage.getItem("aregoland_diary_entries") ?? "[]");
    if (Array.isArray(entries)) {
      for (const e of entries) {
        for (const id of Array.isArray(e?.photos) ? e.photos : []) if (typeof id === "string") push({ mediaId: id, origin: "diary", container: String(e.id ?? ""), timestamp: e.createdAt, type: "image" });
        for (const id of Array.isArray(e?.voices) ? e.voices : []) if (typeof id === "string") push({ mediaId: id, origin: "diary", container: String(e.id ?? ""), timestamp: e.createdAt, type: "audio" });
      }
    }
  } catch { /* korrupt — überspringen */ }
  return refs;
}

/**
 * 2912w: one lookup for every media origin. Chat media errors propagate (the
 * caller then reports the whole chat store as unreadable, as before); a failing
 * moment or diary store makes only that one item "missing".
 */
async function loadMediaForRef(ref: ChatMediaRef): Promise<{ kind: ChatMediaKind; dataUrl: string } | null> {
  if (ref.origin === "direct" || ref.origin === "space") {
    const media = await getChatMedia(ref.mediaId);
    return media ? { kind: media.kind, dataUrl: media.dataUrl } : null;
  }
  try {
    if (ref.origin === "moment") {
      const media = await getMomentMedia(ref.mediaId);
      // 1490bq: the cleanup rule moved the original to the own cloud — the small version lies here.
      const dataUrl = media?.inCloud ? (await getMomentMedia(momentSmallId(ref.mediaId)))?.dataUrl : media?.dataUrl;
      return dataUrl ? { kind: "photo", dataUrl } : null;
    }
    const media = await getDiaryMedia(ref.mediaId);
    // A preview-only device holds the reduced image; the original lies in the own cloud.
    const dataUrl = media?.dataUrl || media?.preview || "";
    return media && dataUrl ? { kind: media.kind === "voice" ? "voice" : "photo", dataUrl } : null;
  } catch {
    return null;
  }
}

/** Länge der dekodierten Bytes eines Base64-DataURL — ohne wirklich zu dekodieren. */
function base64DataUrlByteLength(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const len = b64.length;
  if (len === 0) return 0;
  let pad = 0;
  if (b64.endsWith("==")) pad = 2; else if (b64.endsWith("=")) pad = 1;
  return Math.floor((len * 3) / 4) - pad;
}

/** Dekodiert einen Base64-DataURL in seine rohen Bytes. */
function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/gif": "gif",
  "image/webp": "webp", "image/heic": "heic", "image/heif": "heif", "image/bmp": "bmp",
  "image/svg+xml": "svg", "image/avif": "avif",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
  "video/x-matroska": "mkv", "video/3gpp": "3gp", "video/mpeg": "mpeg",
  "audio/webm": "weba", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a",
  "audio/aac": "aac", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav",
  "audio/flac": "flac",
  "application/pdf": "pdf", "application/zip": "zip", "text/plain": "txt",
};

/** MIME aus dem DataURL-Kopf (`data:<mime>;base64,…`). */
function mimeOfDataUrl(dataUrl: string): string {
  const m = /^data:([^;,]+)/.exec(dataUrl);
  return m ? m[1].toLowerCase() : "";
}

/** Datei-Endung für ein Medium: erst über den MIME, dann über den Original-Namen, sonst „bin". */
function extForMedia(dataUrl: string, fileName?: string): string {
  const mime = mimeOfDataUrl(dataUrl);
  if (MIME_EXT[mime]) return MIME_EXT[mime];
  if (fileName) {
    const dot = fileName.lastIndexOf(".");
    if (dot > 0 && dot < fileName.length - 1) {
      const ext = fileName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "");
      if (ext) return ext.slice(0, 8);
    }
  }
  const slash = mime.indexOf("/");
  if (slash >= 0) {
    const sub = mime.slice(slash + 1).replace(/[^a-z0-9]/g, "");
    if (sub) return sub.slice(0, 8);
  }
  return "bin";
}

export interface GdprMediaKindStat { count: number; bytes: number; }

interface PresentMedia { ref: ChatMediaRef; kind: ChatMediaKind; ext: string; sizeBytes: number; }

export interface GdprMediaAnalysis {
  photo: GdprMediaKindStat;
  voice: GdprMediaKindStat;
  file: GdprMediaKindStat;
  /** Anzahl der Verweise, zu denen keine Bytes mehr da sind. */
  missing: number;
  /** true, wenn die Medien-Datenbank gar nicht lesbar war. */
  mediaUnavailable: boolean;
  /** Intern für den Bau — die tatsächlich vorhandenen Medien. */
  present: PresentMedia[];
  /** Intern für den Bau — die fehlenden Verweise (für `fehlende-medien.txt`). */
  missingRefs: ChatMediaRef[];
}

const emptyStat = (): GdprMediaKindStat => ({ count: 0, bytes: 0 });

/**
 * Sieht nach, was tatsächlich exportiert würde: läuft die Medien-Verweise ab,
 * schlägt jeden in der Medien-Datenbank nach und zählt Anzahl/Größe je Art
 * (Fotos & Videos / Sprachnachrichten / Anhänge). Lädt dafür jedes Medium
 * EINMAL, misst die Größe und verwirft die Bytes wieder — der Speicher bleibt
 * bei EINEM Medium, auch bei tausenden. Für die Vorab-Auswahl vor dem Export.
 */
export async function analyzeGdprMedia(sources: readonly GdprPartSource[] = [ACTIVE_PART]): Promise<GdprMediaAnalysis> {
  const chatRefs = collectChatMediaRefs(sources);
  // 2912w: photos/files outside chats live in the active profile's stores only.
  const refs = sources.includes(ACTIVE_PART)
    ? [...chatRefs, ...(await collectOtherMediaRefs(new Set(chatRefs.map((r) => r.mediaId))))]
    : chatRefs;
  const present: PresentMedia[] = [];
  const missingRefs: ChatMediaRef[] = [];
  const stat: Record<ChatMediaKind, GdprMediaKindStat> = {
    photo: emptyStat(), voice: emptyStat(), file: emptyStat(),
  };

  for (const ref of refs) {
    let media: { kind: ChatMediaKind; dataUrl: string } | null;
    try {
      media = await loadMediaForRef(ref);
    } catch {
      // Datenbank nicht lesbar — wir können den Bestand nicht beurteilen und
      // sagen das ehrlich, statt alles fälschlich als „fehlend" zu führen.
      return {
        photo: emptyStat(), voice: emptyStat(), file: emptyStat(),
        missing: 0, mediaUnavailable: true, present: [], missingRefs: [],
      };
    }
    if (!media) { missingRefs.push(ref); continue; }
    const sizeBytes = base64DataUrlByteLength(media.dataUrl);
    const ext = extForMedia(media.dataUrl, ref.fileName);
    present.push({ ref, kind: media.kind, ext, sizeBytes });
    stat[media.kind].count++;
    stat[media.kind].bytes += sizeBytes;
  }

  return {
    photo: stat.photo, voice: stat.voice, file: stat.file,
    missing: missingRefs.length, mediaUnavailable: false, present, missingRefs,
  };
}

function formatMediaTimestamp(ts?: string): string {
  if (!ts) return "unbekanntes Datum";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function missingKindLabel(ref: ChatMediaRef): string {
  const kind = chatMediaKindOf(ref.type, ref.fileMime);
  if (kind === "photo") return "Foto oder Video";
  if (kind === "voice") return "Sprachnachricht";
  return ref.fileName ? `Datei „${ref.fileName}"` : "Datei";
}

/** Alltagsdeutsche Liste der Medien, deren Bytes nicht (mehr) da sind. */
function renderMissingList(missing: ChatMediaRef[]): string {
  const lines = missing.map((r) => {
    const wo = r.origin === "space" ? "Haus-Chat" : r.origin === "moment" ? "Kreis-Moment" : r.origin === "diary" ? "Tagebuch" : "Direktnachricht";
    return `- ${missingKindLabel(r)} vom ${formatMediaTimestamp(r.timestamp)} (${wo}) — Verweis ${r.mediaId}: Inhalt konnte nicht beigelegt werden (nicht mehr abrufbar).`;
  });
  return [
    "Fehlende Medien",
    "===============",
    "",
    "Zu den folgenden Nachrichten gehörte ein Foto, ein Video oder eine",
    "Sprachnachricht, deren Inhalt auf diesem Gerät nicht mehr abrufbar war",
    "(gelöscht, verdrängt oder beschädigt). Der Verweis steht weiterhin in deinen",
    "Daten (daten.json) — die Datei selbst konnte nicht beigelegt werden. Damit",
    "steht schwarz auf weiß, was fehlt; nichts wurde stillschweigend weggelassen.",
    "",
    `Anzahl: ${missing.length}`,
    "",
    ...lines,
    "",
  ].join("\n");
}

/** Wie eine fehlende Kategorie im Klartext heißt. */
const GAP_CATEGORY_LABEL: Record<string, string> = {
  server_konto: "Deine Konto-Daten vom Server",
};

/** Was der Nutzer tun kann, je nachdem woran es lag. */
function gapReasonText(gap: GdprExportGap): string {
  switch (gap.reason) {
    case "signature_failed":
      return (
        "Das Bestätigen mit Fingerabdruck, Gesicht oder Geräte-Schlüssel hat nicht " +
        "geklappt (abgebrochen oder zu lange gewartet). Starte den Export noch " +
        "einmal und bestätige, wenn dein Gerät danach fragt."
      );
    case "unreachable":
      return (
        "Der Server war nicht erreichbar. Prüfe deine Verbindung und starte den " +
        "Export später noch einmal."
      );
    case "server_error":
      return (
        `Der Server hat mit einem Fehler geantwortet${gap.status ? ` (Code ${gap.status})` : ""}. ` +
        "Starte den Export später noch einmal. Bleibt es dabei, melde dich über " +
        "Hilfe & Support."
      );    case "not_on_this_device":
      return (
        "Dieses Profil ist auf diesem Gerät noch nicht eingerichtet, darum kann " +
        "dieses Gerät seine Angaben beim Server nicht abfragen. Starte den Export " +
        "auf einem Gerät, auf dem du das Profil schon benutzt."
      );
  }
}

/**
 * Hinweis fürs Archiv, wenn ein Server-Teil nicht geholt werden konnte (1178).
 * Gleiche Linie wie `fehlende-medien.txt`: Ein Export, der eine Kategorie still
 * weglässt, sieht vollständig aus und ist es nicht — bei einer Auskunft ist das
 * der schlimmere Fehler. Also steht hier schwarz auf weiß, was fehlt und warum.
 */
function renderGapList(gaps: GdprExportGap[]): string {
  const lines: string[] = [];
  for (const gap of gaps) {
    // `Object.hasOwn`, nicht der nackte Zugriff: ein Kategorie-Name wie
    // „__proto__" träfe sonst die Prototyp-Kette und schriebe „[object Object]"
    // ins Archiv, statt in den Rückfall zu laufen.
    const label = Object.hasOwn(GAP_CATEGORY_LABEL, gap.category)
      ? GAP_CATEGORY_LABEL[gap.category]
      : gap.category;
    lines.push(`- ${label} (${gap.category})`);
    lines.push(`  ${gapReasonText(gap)}`);
    lines.push("");
  }
  return [
    "Fehlende Daten",
    "==============",
    "",
    "Zu deinem Export gehören auch Angaben, die auf dem Server liegen. Die",
    "folgenden konnten diesmal nicht geholt werden — sie fehlen also in",
    "daten.json. Damit steht schwarz auf weiß, was fehlt; nichts wurde",
    "stillschweigend weggelassen.",
    "",
    `Anzahl: ${gaps.length}`,
    "",
    ...lines,
    "Fehlten zusätzlich Fotos, Videos oder Sprachnachrichten, steht das in",
    "fehlende-medien.txt.",
    "",
  ].join("\n");
}

/**
 * 1726 — Was bewusst nicht im Archiv steht, im Klartext. Der Gegenpol zu
 * `fehlende-daten.txt`: dort steht, was schiefging, hier steht, was wir
 * entschieden haben. Beides gehört ins Archiv, denn wer es öffnet, sieht sonst
 * ein vollständig aussehendes Archiv und hat keinen Weg, den Unterschied zu
 * bemerken.
 */
function renderOmissionList(omissions: GdprExportOmission[]): string {
  const lines: string[] = [];
  for (const om of omissions) {
    const art = om.scope === "key"
      ? "gar nicht im Archiv"
      : "im Archiv, aber ohne einzelne Angaben";
    lines.push(`- ${om.key} — ${art}`);
    lines.push(`  ${om.reason}`);
    lines.push("");
  }
  return [
    "Nicht im Export",
    "===============",
    "",
    "Das Folgende steht bewusst nicht (oder nicht vollständig) in diesem Archiv.",
    "Kein Fehler — zu jedem Punkt steht der Grund dabei. Es steht hier, damit du",
    "weißt, was in dieser Datei NICHT steht; nichts wurde stillschweigend",
    "weggelassen.",
    "",
    "Anders als bei fehlenden Daten hilft ein zweiter Versuch hier nicht — die",
    "Entscheidung fällt jedes Mal gleich aus.",
    "",
    `Anzahl: ${omissions.length}`,
    "",
    ...lines,
    "Ging beim Export zusätzlich etwas schief, steht das in fehlende-daten.txt",
    "und fehlende-medien.txt.",
    "",
  ].join("\n");
}

/** Hinweis fürs Archiv, wenn der Medien-Speicher beim Export gar nicht lesbar war. */
function renderMediaUnavailableNote(): string {
  return [
    "Chat-Medien nicht lesbar",
    "========================",
    "",
    "Deine Fotos, Videos und Sprachnachrichten liegen in einem eigenen Speicher",
    "auf diesem Gerät. Dieser Speicher war beim Export nicht lesbar, darum konnten",
    "die Medien nicht beigelegt werden. Die Verweise stehen weiterhin in deinen",
    "Daten (daten.json). Versuche den Export später noch einmal.",
    "",
  ].join("\n");
}

export interface GdprMediaSelection {
  /** Fotos & Videos beilegen. */
  photos: boolean;
  /** Sprachnachrichten beilegen. */
  voice: boolean;
}

/**
 * Baut das ZIP-Archiv: `daten.json`, den Ordner `medien/` mit den ausgewählten
 * Medien und — falls nötig — `fehlende-medien.txt`. Anhänge (`file`) sind wie
 * beim Sicherungs-Motor immer dabei; nur Fotos/Videos und Sprachnachrichten
 * hängen an der Auswahl. Jedes Medium wird hier frisch geladen und sofort in den
 * ZIP-Blob geschrieben — der Spitzen-Speicher bleibt bei EINEM Medium.
 */
/**
 * 1142o: Der Auskunfts-Block des Servers (Art. 15 Abs. 1 DSGVO) als lesbarer
 * Text. Die Inhalte kommen VOM SERVER — hier wird nur umgebrochen, nichts
 * formuliert: sonst gäbe es zwei Fassungen derselben Zusage, und die eine wäre
 * irgendwann falsch (R6). Fehlt der Server-Teil (offline, kein Konto), gibt es
 * die Datei nicht, statt eine leere Hülle beizulegen.
 */
function renderAuskunft(exportData: GdprExportResult): string | null {
  const server = exportData.categories.find((c) => c.category === "server_konto")?.data as
    | { auskunft?: Record<string, unknown> } | undefined;
  const a = server?.auskunft;
  if (!a || typeof a !== "object") return null;

  const zeilen: string[] = ["Auskunft nach Art. 15 DSGVO", "=========================", ""];
  const absatz = (titel: string, wert: unknown): void => {
    if (wert === undefined || wert === null) return;
    zeilen.push(titel, "-".repeat(titel.length));
    if (Array.isArray(wert)) {
      for (const e of wert) {
        if (typeof e === "string") zeilen.push(`- ${e}`);
        else if (e && typeof e === "object") {
          const o = e as { gruppe?: string; beschreibung?: string; zeilen?: number };
          const anzahl = typeof o.zeilen === "number" ? ` (${o.zeilen})` : "";
          zeilen.push(`- ${o.gruppe ?? ""}${anzahl}: ${o.beschreibung ?? ""}`);
        }
      }
    } else {
      zeilen.push(String(wert));
    }
    zeilen.push("");
  };

  absatz("Worum es geht", a.was_das_ist);
  absatz("Verantwortlicher", a.verantwortlicher);
  absatz("Zwecke der Verarbeitung", a.zwecke);
  absatz("Kategorien der Daten (in Klammern: wie viele Zeilen)", a.kategorien);
  absatz("Kategorien ohne Werte", a.kategorien_ohne_werte);
  absatz("Empfänger", a.empfaenger);
  absatz("Speicherdauer", a.speicherdauer);
  absatz("Deine Rechte", a.deine_rechte);
  absatz("Beschwerderecht", a.beschwerderecht);
  absatz("Herkunft der Daten", a.herkunft);
  absatz("Automatisierte Entscheidungen", a.automatisierte_entscheidungen);
  zeilen.push("Die Daten selbst stehen in daten.json, deine Medien im Ordner medien/.");
  return zeilen.join("\n");
}

/**
 * 2941at — ANOTHER PROFILE IN THE SAME ARCHIVE (Aras 2941as, B: one backup
 * for all profiles before „Lokal löschen"). It stands in a folder of its own
 * with the same files the root carries for the active profile; its server
 * part was fetched with ITS identity, so it is signed with its own key. The
 * media of all parts lie together in the root's `medien/`.
 */
export interface GdprOtherPart {
  /** The folder in the archive, e.g. `profil-2-Arbeit/`. */
  folder: string;
  exportData: GdprExportResult;
}

/** `daten.json` and the readable notes of one part, under `base` (`""` = root). */
function addPartFiles(zip: ZipWriter, base: string, exportData: GdprExportResult): void {
  zip.addText(`${base}daten.json`, JSON.stringify(exportData, null, 2));
  // 1142o: Die Angaben nach Art. 15 Abs. 1 DSGVO zusätzlich als lesbare Datei.
  // Sie stehen ohnehin in `daten.json` (Kategorie `server_konto`), aber wer sein
  // Archiv öffnet, findet sie dort zwischen tausenden Zeilen JSON nicht — und
  // eine Auskunft, die niemand lesen kann, ist keine.
  const auskunftText = renderAuskunft(exportData);
  if (auskunftText) zip.addText(`${base}auskunft.txt`, auskunftText);

  // 1178: Was vom Server nicht zu holen war, wird benannt — VOR dem
  // Medien-Ausstieg unten, sonst verschwindet der Hinweis genau dann, wenn
  // ohnehin schon etwas schiefgeht.
  if (exportData.gaps?.length) zip.addText(`${base}fehlende-daten.txt`, renderGapList(exportData.gaps));

  // 1726: Was bewusst weggelassen wurde — ebenfalls VOR dem Medien-Ausstieg
  // unten, aus demselben Grund: der Hinweis darf nicht genau dann verschwinden,
  // wenn ohnehin schon etwas schiefgeht.
  if (exportData.omissions?.length) {
    zip.addText(`${base}nicht-im-export.txt`, renderOmissionList(exportData.omissions));
  }
}

export async function buildGdprArchive(
  exportData: GdprExportResult | null,
  analysis: GdprMediaAnalysis,
  selection: GdprMediaSelection,
  others: readonly GdprOtherPart[] = [],
): Promise<Blob> {
  const zip = new ZipWriter(new Date());
  // `null` = the active profile was deselected in the rescue (2941at); the
  // root then carries only the media of the parts that were chosen.
  if (exportData) addPartFiles(zip, "", exportData);
  for (const part of others) addPartFiles(zip, part.folder, part.exportData);

  // Medien-Speicher war beim Analysieren nicht lesbar: daten.json + eine ehrliche
  // Notiz, statt still ein medienloses Archiv.
  if (analysis.mediaUnavailable) {
    zip.addText("medien-nicht-lesbar.txt", renderMediaUnavailableNote());
    return zip.finish();
  }

  const missing: ChatMediaRef[] = [...analysis.missingRefs];
  for (const m of analysis.present) {
    if (m.kind === "photo" && !selection.photos) continue; // abgewählt
    if (m.kind === "voice" && !selection.voice) continue; // abgewählt
    try {
      const media = await loadMediaForRef(m.ref);
      if (!media) { missing.push(m.ref); continue; } // zwischen Analyse und Bau verschwunden
      zip.addFile(`medien/${m.ref.mediaId}.${m.ext}`, dataUrlToBytes(media.dataUrl));
    } catch {
      // Ein DB-Fehler ODER kaputtes Base64 (atob wirft) bei EINEM Medium darf den
      // ganzen Export nicht abreißen — es wandert sichtbar in die Fehl-Liste, der
      // Rest des Archivs entsteht trotzdem. Dieselbe Linie wie collectChatMediaRefs.
      missing.push(m.ref);
    }
  }

  if (missing.length) zip.addText("fehlende-medien.txt", renderMissingList(missing));
  return zip.finish();
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Sammelt die vollständigen Daten (lokal + Server-Konto), baut das ZIP-Archiv
 * mit der gewählten Medien-Auswahl und stößt den Download an. `analysis` kommt
 * aus {@link analyzeGdprMedia} (für die Vorab-Ansicht).
 */
/** 2941at: a sleeping profile chosen for the archive — its folder and its source. */
export interface GdprOtherChoice {
  folder: string;
  source: GdprPartSource;
}

/** A part's folder in the archive: `profil-<n>-<name>/`. */
function partFolderName(index: number, name: string): string {
  const safe = name.normalize("NFC").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  return `profil-${index}${safe ? `-${safe}` : ""}/`;
}

/**
 * 3403 — THE PERSON'S FURTHER IDENTITIES (profiles, 2.7.3). Since 3301 (H5f) a
 * profile is made in place and never becomes the active namespace, so the
 * active part above carries none of what the server holds under it: its device
 * rows, its AL-ID, its push token. Each gets a folder of its own, with its
 * record on this device and its server part, signed with ITS key — the server
 * answers a profile device with that profile's rows (`sammleKontoKontext`).
 *
 * A HIDDEN identity is left out without a word (2.7.4: nothing on this device
 * gives it away); shown again with the unlock secret, it is in the next export.
 * The one active on this page is the active part already.
 */
export async function collectIdentityParts(firstIndex: number): Promise<GdprOtherPart[]> {
  const active = activeSignalIdentityId();
  const bindings = listBindings();
  const parts: GdprOtherPart[] = [];
  let index = firstIndex;
  for (const record of listIdentities()) {
    if (record.hidden || record.id === active) continue;
    const exportData: GdprExportResult = {
      exportDate: new Date().toISOString(),
      appVersion: appStateLabel(),
      categories: [{
        category: "profil",
        data: stripPrivateJwksDeep({
          ...record,
          orte: bindings.filter((b) => b.identityId === record.id).map(({ kind, ref }) => ({ kind, ref })),
        }),
      }],
    };
    const keys = readIdentityKeys(record.id);
    // One after the other, like the parts above (1178).
    const server = keys
      ? await fetchServerPart(keys.deviceId, keys.publicKeyJwk,
        (data) => signData({ keyType: "jwk", privateKeyJwk: keys.privateKeyJwk }, data))
      : { data: null, gap: { category: "server_konto", reason: "not_on_this_device" } satisfies GdprExportGap };
    if (server.data) exportData.categories.push({ category: "server_konto", data: stripPrivateJwksDeep(server.data) });
    if (server.gap) exportData.gaps = [server.gap];
    parts.push({ folder: partFolderName(index++, record.nickname), exportData });
  }
  return parts;
}

/** The identity a part signs its server request with — read from that part. */
function identityOfPart(src: GdprPartSource): UserIdentity | null {
  try {
    const raw = src.get("aregoland_identity");
    return raw ? (JSON.parse(raw) as UserIdentity) : null;
  } catch {
    return null;
  }
}

export async function downloadGdprArchive(
  identity: UserIdentity | null,
  selection: GdprMediaSelection,
  analysis: GdprMediaAnalysis,
  /** 2941at: the sleeping profiles that go along; `includeActive: false` leaves the active one out. */
  parts: { includeActive?: boolean; others?: readonly GdprOtherChoice[] } = {},
): Promise<void> {
  const exportData = parts.includeActive === false ? null : await collectGdprExportFull(identity);
  // One after the other, not in parallel: a passkey account signs with a
  // browser prompt, and the browser allows one at a time (1178).
  const others: GdprOtherPart[] = [];
  for (const o of parts.others ?? []) {
    others.push({ folder: o.folder, exportData: await collectGdprExportFull(identityOfPart(o.source), o.source) });
  }
  // 3403: the further identities live in the active part's stores — they go with it.
  if (exportData) others.push(...await collectIdentityParts(others.length + 1));
  const blob = await buildGdprArchive(exportData, analysis, selection, others);
  const date = todayLocal();
  downloadBlob(blob, `aregoland-datenexport-${date}.zip`);
}

// ── ARE-308 Phase 4: GDPR Re-Import ─────────────────────────────────────────

/** Validiert, ob eine JSON-Datei ein gültiger GDPR-Export ist. */
export function validateGdprImport(data: unknown): data is GdprExportResult {
  if (typeof data !== 'object' || data === null) return false;
  const obj = data as Record<string, unknown>;
  if (typeof obj.exportDate !== 'string') return false;
  if (!Array.isArray(obj.categories)) return false;
  return obj.categories.every(
    (c: unknown) => typeof c === 'object' && c !== null && 'category' in c && 'data' in c,
  );
}

/** Mapping GDPR-Kategorien → localStorage-Keys. */
const GDPR_KEY_MAP: Record<string, string[]> = {
  // 1347h: spiegelt die Export-Liste oben — was exportiert wird, muss sich auch
  // wieder einspielen lassen, sonst fehlt nach dem Rückspielen genau die
  // Zuordnung, an der Profil und Taschengeld der Kinder hängen.
  // `aregoland_identity` fehlt hier mit Absicht — der Grund steht in
  // GDPR_IMPORT_EXCLUDED, damit der Ausschluss dem Menschen gegenüber begründet
  // dasteht und nicht wie ein vergessener Eintrag aussieht.
  profil: ['aregoland_profile', 'aregoland_child_profiles', 'aregoland_child_alias_memory'],
  kontakte: ['aregoland_contacts', 'aregoland_contact_status', 'aregoland_blocked', 'aregoland_blocked_labels', 'aregoland_contact_categories', 'aregoland_contact_categories_at'],
  // 1726: Die sechs neuen Kalender-Schlüssel spiegeln die Export-Liste — sonst
  // käme der Termin zurück und sein Etikett, seine Ebene und sein Zeitblock
  // nicht, und der Mensch hielte einen halben Kalender für einen ganzen.
  kalender: [
    'aregoland_calendar_events', 'aregoland_calendar_time_blocks', 'aregoland_calendar_labels',
    'aregoland_calendar_birthdays', 'aregoland_calendar_days_config', 'aregoland_calendar_layers',
    'aregoland_calendar_event_defaults',
  ],
  // 1726: Was seit dieser Aufgabe zusätzlich in der Auskunft steht, kommt auch
  // zurück — dieselbe Antwort, die der ECHTE Wiederherstellungs-Weg schon gibt
  // (`cloud-backup-engine.ts`, CATEGORY_SOURCES). Zwei Wege mit verschiedenen
  // Antworten wären zwei Wahrheiten.
  aufgaben: ['aregoland_tasks', 'aregoland_task_lists'],
  tagebuch: ['aregoland_diary_entries', 'aregoland_diary_settings'],
  tresor: ['aregoland_passwords', 'aregoland_vault_cards', 'aregoland_vault_filters', 'aregoland_vault_filter_menu', 'aregoland_vault_passkeys'],
  kochen: ['aregoland_recipes', 'aregoland_cooking_settings'],
  kreis: ['aregoland_moments'],
  taschengeld: [
    'aregoland_pocket_money_config', 'aregoland_pocket_money_ledger', 'aregoland_pocket_money_requests',
  ],
  wolke: [
    'aregoland_cloud_index_folders', 'aregoland_cloud_index_files', 'aregoland_cloud_index_versions',
    'aregoland_cloud_index_tags', 'aregoland_cloud_index_settings', 'aregoland_cloud_index_providers',
  ],
  welt: [
    'aregoland_world_filters', 'aregoland_world_lists', 'aregoland_world_seen', 'aregoland_world_settings',
  ],
  spaces: ['aregoland_spaces', 'aregoland_spaces_order', 'aregoland_deleted_spaces', 'aregoland_space_deaths', 'aregoland_space_appearance', 'aregoland_space_custom_emojis', 'aregoland_space_image_refs', 'aregoland_space_chats', 'aregoland_space_versions'],
  chats: ['aregoland_chats'],
  einstellungen: ['aregoland_tabs', 'aregoland_language', 'aregoland_dark_mode', 'aregoland_start_screen', 'aregoland_notifications', 'aregoland_privacy_visibility'],
  // 1272: Nachgezogen — die Kategorie steht seit 1375j im Export, hier fehlte
  // sie. Beim Rückspielen fiel der Verwalter-Verlauf damit still durch, obwohl
  // ihn der ECHTE Wiederherstellungs-Weg längst zurückholt (`restore-choice.ts`,
  // Gruppe `basics`: `guardian_audit` + `child_guardian_audit`, nicht abwählbar).
  // Zwei Wiederherstellungs-Wege mit verschiedenen Antworten wären zwei
  // Wahrheiten; die Antwort stand schon fest, sie war nur hier nicht eingetragen.
  verwalter_verlauf: ['aregoland_child_guardian_audit', 'aregoland_guardian_audit_detail'],
  // 1272: Von den drei Beitritts-Schlüsseln kommt NUR die Marke zurück. Warum
  // die beiden anderen nicht, steht in GDPR_IMPORT_EXCLUDED — und zwar dort und
  // nicht als Lücke hier, denn eine Antwort, die es nur als Abwesenheit gibt,
  // ist von einem Versehen nicht zu unterscheiden (genau so ist der
  // Verwalter-Verlauf oben zwei Aufgaben lang liegen geblieben).
  //
  // Die Marke MUSS zurück: seit 1157 ist sie der einzige Beleg, dass dieses
  // Gerät selbst gefragt hat, und ohne sie verwirft der Empfangs-Riegel eine
  // eintreffende Zusage des Gründers still. Aus demselben Grund liegt sie in der
  // Cloud-Sicherung (1211). Und eine ALTE Marke hängt niemanden mehr fest: der
  // Abgleich aus 1220 (`reconcilePendingRequests`, läuft beim Öffnen der
  // Haus-Suche) stempelt sie mit `closed_at`, dann steht an der Kachel der Grund
  // statt des Abzeichens und der Beitreten-Knopf ist wieder da (**P14**).
  beitritte: ['aregoland_pending_join_requests'],
};

/**
 * 1272 — Was in der Auskunft steht, aber NICHT zurückgespielt wird, und warum.
 *
 * Der Export ist eine Auskunft (Art. 15): er zeigt alles, was auf dem Gerät über
 * diesen Menschen liegt. Der Import ist etwas anderes — er macht Daten wieder
 * WIRKSAM. Beides fällt bei den meisten Schlüsseln zusammen; bei denen hier
 * nicht, und dann gilt der Export.
 *
 * Der Text ist für Menschen: er landet in {@link GdprImportResult.excludedKeys}
 * und ist das, was eine Oberfläche (heute gibt es keine) hinschreiben würde.
 * Ohne ihn wäre „nicht zurückgespielt" ein stilles Weglassen — dieselbe Bauform,
 * die auf der Export-Seite als `gaps`/`fehlende-daten.txt` ausdrücklich
 * ausgeschlossen ist.
 */
export const GDPR_IMPORT_EXCLUDED: Record<string, string> = {
  // 1714n: Die Identität ist im Export ABSICHTLICH entkernt — `sanitizeExport`
  // lässt über IDENTITY_EXPORT_ALLOWLIST nur nicht-geheime Felder durch, und
  // `stripPrivateJwksDeep` wirft jeden privaten JWK weg (**S3**). Was in der
  // Datei steht, trägt darum nur noch `key_ops: ["verify"]`.
  //
  // Zurückgeschrieben überbügelte diese Hülle die ECHTE Identität des Geräts,
  // und danach kam die App nicht mehr hoch: weißer Schirm, 0 Elemente im DOM,
  // `software_identity_missing_private_key` — ein Neuladen heilt es nicht, der
  // Zustand liegt ja im Speicher. Gemessen vom Tester als Gegenprobenpaar,
  // dasselbe Archiv, ein Unterschied: mit Identität 0 Elemente, ohne Identität
  // 6 Kacheln, und die Kontakte kamen in BEIDEN Läufen zurück. Es hing allein
  // an diesem Schlüssel.
  //
  // Nur die Felder ohne Schlüsselbezug zu übernehmen wäre der schlechtere
  // Griff: `displayName` steht ohnehin in `aregoland_profile` (kommt zurück),
  // und alles Übrige — deviceId, publicKeyJwk, credentialId, keystoreAlias —
  // beschreibt genau das Schlüsselpaar, das nicht mitkommt. Eine halb
  // übernommene Identität wäre wieder eine, deren öffentliche Seite nicht zu
  // ihrer privaten passt, nur leiser.
  //
  // Die Auskunft behält sie: was auf dem Gerät über diesen Menschen liegt,
  // gehört hinein (Art. 15). Der Import macht Daten wieder WIRKSAM — hier
  // fallen die beiden auseinander, und dann gilt der Export.
  aregoland_identity:
    'Deine Konto-Identität steht in der Auskunft, wird aber nicht zurückgespielt. ' +
    'Der Export lässt deinen privaten Schlüssel bewusst weg — er darf dein Gerät ' +
    'nicht verlassen. Zurückgeschrieben würde diese Hülle die echte Identität ' +
    'dieses Geräts überschreiben, und danach ließe sich dein Konto hier gar nicht ' +
    'mehr aufschließen. Dein Konto holst du dir stattdessen über „Vorhandenes ' +
    'Konto hinzufügen" auf dieses Gerät oder aus deiner Cloud-Sicherung zurück.',
  // 1726f: Die beiden Konto-Anker kommen NICHT aus einer Datei zurück. Beides
  // sind Werte, die dort gelesen werden, wo sie hinterlegt sind — der Anker am
  // Server (`eudi_identity_link`), die AL-ID in der Registry, die sie fortlaufend
  // vergibt; das Gerät hält von der AL-ID ausdrücklich „nur eine Kopie lokal vor"
  // (`identity.ts`). Aus einer Datei zurückgeschrieben wäre beides eine
  // Behauptung des Aufrufers über sich selbst (**S17**), und beim Anker wäre es
  // dieselbe Bruchart wie bei der Identität (1714n): eine fremde oder veraltete
  // Kennung überschreibt die echte, und danach findet das Gerät sein eigenes
  // Konto nicht mehr.
  //
  // Verloren geht nichts. Der Anker kommt über die Konto-Rettung bzw. die
  // Geräte-Kopplung zurück (`RecoveryVault.eudi_hash`), die AL-ID beim nächsten
  // Server-Kontakt über `/whoami`. Dieselbe Trennung fährt auch die Sicherung:
  // dort kommen die Anker ausschließlich aus dem `account`-Paket
  // (`RESTORE_ACCOUNT_ONLY_KEYS`), nie aus einem Kategorie-Paket.
  //
  // 1726n: Der Anker steht seitdem gar nicht mehr im Export
  // (GDPR_EXPORT_OMISSIONS, `scope: "key"`). Der Eintrag hier bleibt trotzdem,
  // und sein Satz auch — er wird nur noch bei einem Archiv AUS DER ZEIT DAVOR
  // gelesen, und in dem steht der Anker wirklich drin. Ihn zu streichen hieße,
  // eine alte Datei still zu übergehen; ihn umzuschreiben hieße, dem Menschen
  // über das Archiv in seiner Hand etwas Falsches zu sagen.
  aregoland_eudi_hash:
    'Dein Konto-Anker steht in der Auskunft, wird aber nicht zurückgespielt. Er ist ' +
    'die Marke, an der deine Geräte als EIN Konto zusammenfinden — aus einer Datei ' +
    'eingesetzt würde er die echte Marke dieses Geräts überschreiben, und danach ' +
    'fände es dein Konto nicht mehr. Er kommt von selbst wieder, wenn du dein Konto ' +
    'auf ein Gerät zurückholst.',
  aregoland_al_id:
    'Deine Aregoland-ID steht in der Auskunft, wird aber nicht zurückgespielt. Sie ' +
    'wird dir zugeteilt und liegt hier nur als Kopie; dein Gerät holt sie sich beim ' +
    'nächsten Kontakt zum Server von selbst wieder.',
  // 1726: Die FSK-Stufe steht in der Auskunft (sie ist die folgenreichste
  // Angabe, die die App über diesen Menschen führt), kommt aber NICHT aus einer
  // Datei zurück. Der Unterschied ist der von **S17**: was ein Aufrufer über
  // sich behauptet, gilt nicht — die Stufe wird dort gelesen, wo sie hinterlegt
  // ist, sonst hat er sie sich selbst gegeben. Ein DSGVO-Archiv ist ein
  // unverschlüsseltes ZIP im Download-Ordner; wer es zurückspielen darf, darf
  // die Zeile vorher ändern.
  //
  // Der Schaden ist gemessen, nicht ausgedacht: derselbe Rückfall über den
  // Sicherungs-Weg liess `aregoland_fsk` von 6 auf 16 springen, nachdem der
  // Verwalter die Stufe gerade gesenkt hatte (Befund des Prüfers, 1629u). Dort
  // brauchte es dafür ein aufgehobenes altes Paket — hier genügte ein Texteditor.
  //
  // Verloren geht nichts: die Stufe hängt am Konto-Anker, nicht an dieser Datei.
  // Auf einem neuen Gerät steht sie nach dem Anmelden wieder da.
  aregoland_fsk:
    'Deine Schutzstufe steht in der Auskunft, wird aber nicht zurückgespielt. Sie ' +
    'gehört zu deinem Konto, nicht zu dieser Datei — sonst könnte sie jeder ändern, ' +
    'der die Datei öffnet. Auf einem neuen Gerät ist sie nach dem Anmelden von ' +
    'selbst wieder da.',
  // 1726: Dieselbe Linie, andere Seite: die Kind-Einstellungen stellt der
  // VERWALTER zu (`child-lock.ts`, `applyGuardianSetting`) — sichtbare Räume,
  // Anrufe erlaubt. Aus der eigenen Datei zurückgeschrieben wäre das die
  // Entscheidung eines anderen Menschen, die dieser hier über sich selbst neu
  // setzt. Sie kommt beim nächsten Zustellen des Verwalters ohnehin wieder.
  aregoland_child_settings:
    'Die Einstellungen, die deine Verwalter für dich gesetzt haben, stehen in der ' +
    'Auskunft, werden aber nicht zurückgespielt. Sie kommen von ihnen, nicht aus ' +
    'dieser Datei — dein Gerät bekommt sie von selbst wieder zugestellt.',
  // Eine Bitte sagt, wohin dieses Konto GERADE will — sie ist ein Zustand, kein
  // Bestand. Aus einer Sicherung eingespielt behauptete sie das über ein Haus,
  // an dem längst niemand mehr auf eine Antwort wartet; sie stünde also als
  // Aussage über jetzt da und wäre falsch.
  //
  // **Bis 1515 stand hier ein schwererer Grund, und der ist weggefallen:** die
  // Bitte hing das Kind DAUERHAFT fest (Abzeichen statt Beitreten-Knopf, ohne
  // Frist und ohne Rückweg, und sie sperrte sogar den 1220-Ausweg für dieselbe
  // Kachel aus). Das gibt es nicht mehr — sie läuft nach
  // `SPACE_JOIN_WISH_UNANSWERED_MS` in einen Grund an der Kachel und lässt sich
  // zurückziehen. Die Entscheidung bleibt trotzdem: der Grund oben trägt sie
  // allein, und verloren geht nichts, was ein Tipp nicht wiederholt.
  aregoland_child_space_join_wish:
    'Deine offenen Bitten an deine Verwalter stehen in der Auskunft, werden aber ' +
    'nicht zurückgespielt. Eine Bitte sagt, wohin du GERADE willst — eine alte aus ' +
    'einer Sicherung würde das über ein Haus behaupten, an dem niemand mehr auf ' +
    'dich wartet. Frag dort einfach neu an.',
  // Die gehaltene Zusage ist Quarantäne, kein Bestand: sie liegt genau deshalb
  // da, weil noch NICHT feststeht, ob sie echt ist (der Inbox-Relay
  // authentifiziert den Absender nicht). Zurückgespielt wird sie wieder scharf
  // und löst beim nächsten Zustimmen des Verwalters ein Haus aus dem Inhalt
  // aus, den sie mitbringt. Sie hat aus demselben Grund eine eigene Frist
  // (30 Tage ab `held_at`) und liegt bewusst nicht in der Cloud-Sicherung
  // (`cloud-backup-engine.ts`) — zwei Wiederherstellungs-Wege mit
  // verschiedenen Antworten wären zwei Wahrheiten.
  aregoland_held_join_responses:
    'Zurückgehaltene Beitritts-Zusagen stehen in der Auskunft, werden aber nicht ' +
    'zurückgespielt. Sie warten auf die Zustimmung deines Verwalters und verfallen ' +
    'nach 30 Tagen; aus einer Datei wieder eingesetzt könnten sie dich in ein Haus ' +
    'bringen, das du so nie angefragt hast.',
};

/**
 * 1272 — Schlüssel, die exportiert werden, für die aber niemand entschieden hat,
 * ob sie zurückkommen. Leer heißt: zu jedem Schlüssel im Export gibt es eine
 * Antwort — entweder in {@link GDPR_KEY_MAP} oder in {@link GDPR_IMPORT_EXCLUDED}.
 *
 * Abgeleitet statt gepflegt: eine dritte, handgeschriebene Liste wäre beim
 * nächsten neuen Schlüssel falsch. Genau das ist hier passiert — der
 * Verwalter-Verlauf kam 1375j in den Export und blieb auf der Import-Seite
 * liegen, ohne dass irgendwo etwas rot wurde.
 *
 * `server_konto` steht bewusst nicht in dieser Rechnung: es ist keine
 * EXPORT_KEYS-Kategorie, sondern kommt zur Laufzeit vom Server dazu, und es
 * gehört nicht in den Gerätespeicher. Es fällt sichtbar als ganze Kategorie in
 * `skippedCategories`, nicht unbemerkt zwischen den Schlüsseln einer Kategorie,
 * die als wiederhergestellt gilt.
 */
export function gdprUnhandledExportKeys(): string[] {
  const restorable = new Set(Object.values(GDPR_KEY_MAP).flat());
  return EXPORT_KEYS.flatMap(e => e.keys).filter(
    k => !restorable.has(k) && !Object.hasOwn(GDPR_IMPORT_EXCLUDED, k),
  );
}

/** Ein Schlüssel aus der Datei, der absichtlich nicht zurückgeschrieben wurde. */
export interface GdprImportExclusion {
  key: string;
  /** Der Grund aus {@link GDPR_IMPORT_EXCLUDED} — für Menschen lesbar. */
  reason: string;
}

export interface GdprImportResult {
  restoredCategories: string[];
  restoredKeys: number;
  skippedCategories: string[];
  /**
   * Schlüssel, die in der Datei standen und absichtlich nicht zurückgeschrieben
   * wurden. Nur die tatsächlich vorhandenen — was gar nicht in der Datei stand,
   * fehlt auch niemandem.
   */
  excludedKeys: GdprImportExclusion[];
}

/**
 * Importiert Daten aus einem GDPR-Export zurück in localStorage.
 *
 * Die Konto-Identität kommt dabei NICHT zurück — sie steht mit Grund in
 * {@link GDPR_IMPORT_EXCLUDED} (1714n). Der Export entkernt sie (**S3**), und
 * eine entkernte Identität über die echte zu schreiben macht das Konto auf
 * diesem Gerät unbrauchbar. Alles andere aus der Datei wird wirksam.
 */
export function importGdprExport(data: GdprExportResult): GdprImportResult {
  const restoredCategories: string[] = [];
  const skippedCategories: string[] = [];
  const excludedKeys: GdprImportExclusion[] = [];
  let restoredKeys = 0;

  for (const cat of data.categories) {
    if (typeof cat.data !== 'object' || cat.data === null) {
      skippedCategories.push(cat.category);
      continue;
    }

    const catData = cat.data as Record<string, unknown>;
    // `Object.hasOwn`, nicht der nackte Zugriff — gleiche Begründung wie bei
    // GAP_CATEGORY_LABEL oben: eine Kategorie namens `constructor` träfe sonst
    // die Prototyp-Kette, und die Schleife darunter liefe auf etwas los, das
    // keine Schlüssel-Liste ist. Der Import einer fremden Datei darf daran nicht
    // abbrechen.
    const knownKeys = Object.hasOwn(GDPR_KEY_MAP, cat.category) ? GDPR_KEY_MAP[cat.category] : undefined;
    let restored = false;

    // 1272: Erst sagen, was NICHT zurückkommt. Das sind Schlüssel, die sehr wohl
    // in der Auskunft stehen — sie fehlen dem Menschen also nicht, sie wirken nur
    // nicht wieder. Der Unterschied gehört ausgesprochen, sonst sieht ein
    // absichtlicher Ausschluss aus wie ein vergessener Eintrag.
    for (const key of Object.keys(catData)) {
      if (Object.hasOwn(GDPR_IMPORT_EXCLUDED, key)) {
        excludedKeys.push({ key, reason: GDPR_IMPORT_EXCLUDED[key] });
      }
    }

    if (knownKeys) {
      // Bekannte Kategorie: nur erlaubte Keys wiederherstellen
      for (const key of knownKeys) {
        if (key in catData && catData[key] != null) {
          const val = catData[key];
          // Ein Umzug aus der eigenen Auskunft (1685): nur Schlüssel aus der Liste
          // der bekannten Kategorie-Schlüssel, ihre Reichweite steht dort, wo sie
          // deklariert sind.
          writeLocal(movedLocalKey(key), typeof val === 'string' ? val : JSON.stringify(val));
          restoredKeys++;
          restored = true;
        }
      }
    }

    // Prefix-basierte Keys (z.B. aregoland_msg_*)
    if (cat.category === 'chats') {
      for (const [key, val] of Object.entries(catData)) {
        if (key.startsWith('aregoland_msg_') && val != null) {
          writeLocal(movedLocalKey(key), typeof val === 'string' ? val : JSON.stringify(val));
          restoredKeys++;
          restored = true;
        }
      }
    }

    if (restored) {
      restoredCategories.push(cat.category);
    } else {
      skippedCategories.push(cat.category);
    }
  }

  return { restoredCategories, restoredKeys, skippedCategories, excludedKeys };
}

/** Liest und parst eine GDPR-Export JSON-Datei. */
export function readGdprFile(jsonString: string): GdprExportResult | null {
  try {
    const data = JSON.parse(jsonString);
    if (validateGdprImport(data)) return data;
    return null;
  } catch {
    return null;
  }
}

// ── 832c: Rückspielen mit Medien ─────────────────────────────────────────────
//
// Gegenstück zum ZIP-Export: das Archiv wird gelesen, die Bytes aus `medien/`
// wandern ZUERST zurück in die Medien-Datenbank, DANN werden die Nachrichten
// geschrieben — sonst zeigen die Nachrichten kurz auf Medien, die es noch nicht
// gibt (genau die leeren Blasen aus dem Befund). Ein altes reines JSON wird am
// Datei-Typ erkannt und wie bisher behandelt (dann eben ohne Medien).

/** Reverse zu MIME_EXT — die kanonische MIME-Art je Endung, für den DataURL-Kopf. */
const EXT_MIME: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
  webp: "image/webp", heic: "image/heic", heif: "image/heif", bmp: "image/bmp",
  svg: "image/svg+xml", avif: "image/avif",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime",
  mkv: "video/x-matroska", "3gp": "video/3gpp", mpeg: "video/mpeg",
  weba: "audio/webm", ogg: "audio/ogg", mp3: "audio/mpeg", m4a: "audio/mp4",
  aac: "audio/aac", wav: "audio/wav", flac: "audio/flac",
  pdf: "application/pdf", zip: "application/zip", txt: "text/plain",
};

/** Art eines Mediums allein aus der Endung — Rückfall, wenn keine Nachricht darauf zeigt. */
function kindFromExt(ext: string): ChatMediaKind {
  const mime = EXT_MIME[ext.toLowerCase()] ?? "";
  if (mime.startsWith("image/") || mime.startsWith("video/")) return "photo";
  if (mime.startsWith("audio/")) return "voice";
  return "file";
}

/** Bytes → Base64 (blockweise, damit auch große Medien den Stack nicht sprengen). */
function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

interface ImportedRef { kind: ChatMediaKind; origin: ChatMediaOrigin; fileMime?: string; }

/**
 * Baut aus den EXPORTIERTEN Nachrichten (daten.json) die Zuordnung
 * mediaId → Art/Herkunft/MIME. Die Herkunft steckt nicht im Archiv-Pfad, sondern
 * darin, WELCHE Nachricht das Medium trägt: ein 1:1-/Gruppen-Verlauf ist
 * „direct", ein Haus-Chat „space". Der MIME macht die zurückgeschriebene DataURL
 * wieder anzeigbar.
 */
function collectRefsFromExport(data: GdprExportResult): Map<string, ImportedRef> {
  const map = new Map<string, ImportedRef>();
  const take = (msgs: unknown, origin: ChatMediaOrigin) => {
    if (!Array.isArray(msgs)) return;
    for (const m of msgs as Array<Record<string, unknown>>) {
      const id = m?.mediaId;
      if (typeof id === "string" && !map.has(id)) {
        const type = typeof m.type === "string" ? m.type : undefined;
        const fileMime = typeof m.fileMime === "string" ? m.fileMime : undefined;
        map.set(id, { kind: chatMediaKindOf(type, fileMime), origin, fileMime });
      }
    }
  };
  for (const cat of data.categories) {
    if (typeof cat.data !== "object" || cat.data === null) continue;
    const d = cat.data as Record<string, unknown>;
    if (cat.category === "spaces") {
      const sc = d["aregoland_space_chats"];
      if (sc && typeof sc === "object") {
        for (const msgs of Object.values(sc as Record<string, unknown>)) take(msgs, "space");
      }
    }
    if (cat.category === "chats") {
      for (const [key, val] of Object.entries(d)) {
        if (key.startsWith("aregoland_msg_")) take(val, "direct");
      }
    }
  }
  return map;
}

export interface GdprArchiveImportResult extends GdprImportResult {
  /** true = ZIP-Archiv (neu, mit Medien), false = reine JSON-Datei (alt). */
  fromArchive: boolean;
  /** Wie viele Medien-Bytes zurückgeschrieben wurden. */
  restoredMedia: number;
  /** Verweise ohne Inhalt nach dem Rückspielen, je Art. */
  missingPhotos: number;
  missingVoice: number;
  missingFiles: number;
}

/**
 * Schreibt die Bytes aus dem `medien/`-Ordner zurück in die Medien-Datenbank.
 * Art/Herkunft/MIME kommen aus der Nachricht, die das Medium trägt (`refs`);
 * fehlt der Verweis (verwaistes Medium im Archiv), wird die Art aus der Endung
 * geraten und „direct" angenommen. Gibt die Zahl der zurückgeschriebenen Medien.
 */
async function restoreArchiveMedia(
  bytes: Uint8Array,
  entries: ZipEntry[],
  refs: Map<string, ImportedRef>,
): Promise<number> {
  let restored = 0;
  for (const entry of entries) {
    if (!entry.name.startsWith("medien/")) continue;
    const rest = entry.name.slice("medien/".length);
    if (!rest || rest.endsWith("/")) continue; // Ordner-Eintrag, kein Medium
    const dot = rest.lastIndexOf(".");
    const mediaId = dot > 0 ? rest.slice(0, dot) : rest;
    const ext = dot > 0 ? rest.slice(dot + 1) : "";
    if (!mediaId) continue;
    let data: Uint8Array;
    try {
      data = readStoredEntry(bytes, entry);
    } catch {
      continue; // fremd komprimiert o.Ä. — nicht lesbar, zählt später als „fehlt"
    }
    const ref = refs.get(mediaId);
    const kind = ref?.kind ?? kindFromExt(ext);
    const origin = ref?.origin ?? "direct";
    const mime = ref?.fileMime ?? EXT_MIME[ext.toLowerCase()] ?? "application/octet-stream";
    const dataUrl = `data:${mime};base64,${bytesToBase64(data)}`;
    try {
      await putChatMedia({ id: mediaId, kind, origin, dataUrl, storedAt: new Date().toISOString() });
      restored++;
    } catch {
      // Ein Medium, das sich nicht ablegen lässt, darf den Import nicht abreißen.
    }
  }
  return restored;
}

/**
 * Zählt nach dem Rückspielen, zu wie vielen Verweisen KEINE Bytes im Speicher
 * liegen — je Art. `hasChatMedia` fragt gezielt, ohne die Bytes zu laden.
 */
async function countMissingMedia(
  refs: Map<string, ImportedRef>,
): Promise<{ photos: number; voice: number; files: number }> {
  let photos = 0, voice = 0, files = 0;
  for (const [id, ref] of refs) {
    let present = false;
    try { present = await hasChatMedia(id); } catch { present = false; }
    if (present) continue;
    if (ref.kind === "photo") photos++;
    else if (ref.kind === "voice") voice++;
    else files++;
  }
  return { photos, voice, files };
}

/**
 * Spielt ein ZIP-Archiv zurück: erst die Medien-Bytes aus `medien/` in die
 * Medien-Datenbank, DANN die Nachrichten. `daten.json` muss enthalten sein.
 */
async function importGdprArchive(bytes: Uint8Array): Promise<GdprArchiveImportResult> {
  const entries = listZipEntries(bytes);
  const datenEntry = entries.find((e) => e.name === "daten.json");
  if (!datenEntry) throw new Error("gdpr_import_no_daten");
  const data = readGdprFile(new TextDecoder().decode(readStoredEntry(bytes, datenEntry)));
  if (!data) throw new Error("gdpr_import_invalid");

  const refs = collectRefsFromExport(data);
  // Reihenfolge ist die ganze Sicherheit: erst die Bytes …
  const restoredMedia = await restoreArchiveMedia(bytes, entries, refs);
  // … dann die Nachrichten, die auf sie zeigen.
  const base = importGdprExport(data);
  const missing = await countMissingMedia(refs);

  return {
    ...base,
    fromArchive: true,
    restoredMedia,
    missingPhotos: missing.photos,
    missingVoice: missing.voice,
    missingFiles: missing.files,
  };
}

/**
 * Spielt einen DSGVO-Export zurück. Erkennt am Datei-Typ, ob ein ZIP-Archiv
 * (neu, mit Medien) oder eine reine JSON-Datei (alt, ohne Medien) reinkommt.
 * Auch beim alten Format wird gezählt, zu wie vielen Verweisen keine Bytes da
 * sind — der Nutzer erfährt hinterher, was ohne Inhalt ankam.
 */
export async function importGdprData(input: ArrayBuffer | Uint8Array): Promise<GdprArchiveImportResult> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (looksLikeZip(bytes)) return importGdprArchive(bytes);

  // Altes Format: reine JSON-Datei ohne Medien.
  const data = readGdprFile(new TextDecoder().decode(bytes));
  if (!data) throw new Error("gdpr_import_invalid");
  const refs = collectRefsFromExport(data);
  const base = importGdprExport(data);
  const missing = await countMissingMedia(refs);
  return {
    ...base,
    fromArchive: false,
    restoredMedia: 0,
    missingPhotos: missing.photos,
    missingVoice: missing.voice,
    missingFiles: missing.files,
  };
}

