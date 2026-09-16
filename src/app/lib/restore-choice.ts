/**
 * Neuverbinden-Abfrage — „was willst du zurückholen?" (Aufgabe 869).
 *
 * Verbindet sich ein Gerät NEU mit dem Profil (Kopplung per QR, Neu-Koppeln nach
 * Abgleich-Ausfall, Konto-Rückholung), lief der Erst-Abgleich bisher stumm und
 * vollständig durch: das Geschwister-Gerät schickte seinen ganzen Bestand, das
 * frische Gerät nahm alles. Auf einem geliehenen/kleinen Gerät ist das weder
 * gewollt noch nötig.
 *
 * Ablauf jetzt (EINMALIG beim Neuverbinden, nicht bei jedem Abgleich):
 *  1. Der Kopplungs-Weg setzt die Frage auf `pending`
 *     (`markDeviceNeedsInitialSnapshot` in `device-sync.ts` ruft
 *     {@link beginRestoreChoice}).
 *  2. Solange sie offen ist, fragt der Transport KEINEN Zustand an
 *     (`sync-engine.ts` gibt keine `sync_state_request` heraus) und ein trotzdem
 *     eintreffender Voll-Stand wird verworfen. Stattdessen fragt das Gerät die
 *     erreichbaren Geschwister nach ihrem ANGEBOT (`restore_offer_request`):
 *     je Topf Anzahl, ungefähre Größe und Zeitspanne — keine Inhalte.
 *  3. Die Abfrage zeigt daraus, WER was und WIE VIEL anbietet. Der Nutzer wählt
 *     je Gruppe (Chats, Kalender, Aufgaben …) und einen Zeitraum in Tagen.
 *  4. Nach der Wahl (`chosen`) trägt jede Zustands-Anfrage den Filter
 *     ({@link RestoreFilter}) — das Geschwister sendet nur das Gewählte. Der
 *     Empfänger filtert die eingehende Antwort NOCH EINMAL mit demselben Filter
 *     (ein Geschwister auf altem Stand kennt das Filter-Feld nicht und schickt
 *     alles; die Wahl des Nutzers gilt trotzdem).
 *  5. Ist der erste gefilterte Voll-Stand GANZ übernommen, ist die Sache `done` —
 *     ab da fragt der Transport wieder ohne Filter. Die WAHL gilt aber weiter
 *     ({@link activeRestoreFilter}): sie spricht über einen Zeitpunkt, nicht über
 *     die Geschwister, die beim Koppeln erreichbar waren. Ein Geschwister, dem
 *     dieses Gerät noch nie begegnet ist, schickt später seinen Voll-Stand — was
 *     darin abgewählt und älter als die Wahl ist, bleibt draußen; NEUE Änderungen
 *     kommen immer, unabhängig von der Einmal-Wahl. Konnte
 *     dieses Gerät etwas nicht übernehmen (Topf unbekannt, Speicher voll), bleibt
 *     die Phase auf `chosen` und der Merker stehen (`sync-engine.ts`,
 *     `applyState`): der nächste Stand kommt wieder gefiltert, die Wahl gilt
 *     weiter. Die Wahl spricht dabei nur über das, was es BEIM WÄHLEN schon gab
 *     ({@link RestoreFilter.skipBeforeMs}) — Neues kommt auch in dieser Zeit an.
 *
 * Reine Zustands-/Regel-Schicht: dieses Modul kennt weder Transport noch UI und
 * importiert nichts aus `device-sync.ts`/`sync-engine.ts` (die importieren es).
 */

import { dropLocal, readLocal, writeLocal, type LocalKey, localKey } from "@/app/lib/local-store";
// ── Speicher-Schlüssel ───────────────────────────────────────────────────────

const PHASE_KEY = localKey("aregoland_restore_phase", {
  stays: "device",
  why: "Stand der einmaligen Rückhol-Frage beim Neuverbinden DIESES Geräts.",
});
const CHOICE_KEY = localKey("aregoland_restore_choice", {
  stays: "device",
  why: "Die Wahl der Rückhol-Frage beim Neuverbinden DIESES Geräts.",
});
/**
 * Die Schluessel, an denen die Wahl haengt — fuer `StorageFailureNotice` im
 * Neuverbinden-Blatt (1409f). Liegt die Wahl nicht, bleibt die Frage stehen; der
 * Mensch muss erfahren, warum sein „Fertig" nichts tut (**P14**).
 */
export const RESTORE_STORAGE_KEYS = [PHASE_KEY, CHOICE_KEY, "aregoland_restore_floor"];
const OFFERS_KEY = localKey("aregoland_restore_offers", {
  stays: "cache",
  why: "Angebote der Geschwister-Geräte für die Rückhol-Frage, jederzeit neu abfragbar.",
});
/**
 * Untergrenze für nachgeladene Verläufe, die NICHT über den Geräte-Abgleich
 * kommen (Haus-Kanäle holen ihren Verlauf per Digest bei den Mitgliedern).
 * Überlebt die Restore-Phase bewusst: „hol mir nur die letzten N Tage" gilt auch
 * für den Kanal, den dieses Gerät erst danach öffnet. Sobald der lokale Verlauf
 * jünger ist, ist die Grenze wirkungslos (der Aufrufer nimmt den späteren der
 * beiden Zeitpunkte).
 */
const FLOOR_KEY = localKey("aregoland_restore_floor", {
  stays: "device",
  why: "Untergrenze, wie weit dieses Gerät Verläufe nachlädt.",
});

/** Feuert bei jeder Änderung an Phase, Wahl oder eingegangenen Angeboten. */
export const RESTORE_CHANGED_EVENT = "aregoland-restore-choice-changed";

/** Höchstens so viele Angebote merken (ein Konto hat wenige Geräte). */
const MAX_OFFERS = 12;

// ── Typen ────────────────────────────────────────────────────────────────────

/** Was ein Geschwister-Gerät in EINEM Topf anzubieten hat — Menge, keine Inhalte. */
export interface RestoreOfferPot {
  /** Anzahl Einträge. */
  n: number;
  /** Ungefähre Größe in Bytes (JSON-Länge des Bestands). */
  bytes: number;
  /** Ältester/jüngster Änderungs-Zeitstempel (ISO), falls bekannt. */
  oldest?: string;
  newest?: string;
}

/** Das Angebot EINES Geschwister-Geräts. */
export interface RestoreOffer {
  deviceId: string;
  /** Menschen-lesbarer Geräte-Name des Anbieters. */
  deviceName: string;
  pots: Record<string, RestoreOfferPot>;
  /** Wann das Angebot hier eintraf (Epoch ms) — nur zum Aufräumen. */
  at: number;
}

/**
 * Der Filter, den das frische Gerät seiner Zustands-Anfrage mitgibt. Bewusst als
 * AUSSCHLUSS-Liste von GRUPPEN statt als Positiv-Liste von Töpfen: ein
 * Geschwister auf einem NEUEREN Stand kann Töpfe führen, die dieses Gerät noch
 * gar nicht kennt. Beide Seiten ordnen ihre eigenen Töpfe mit derselben Regel
 * ({@link groupForPot}) einer Gruppe zu — ein unbekannter Topf landet dabei in
 * `other` und fällt damit unter dieselbe Wahl wie alles andere Unbekannte.
 */
export interface RestoreFilter {
  /** Abgewählte Gruppen ({@link RESTORE_GROUPS}) — deren Töpfe bleiben draußen. */
  skipGroups?: string[];
  /**
   * Wann gewählt wurde (Epoch ms). Eine abgewählte Gruppe hält nur Einträge
   * zurück, die älter sind — was danach geändert wurde, ist „Neues" und kommt
   * an. Ohne das Feld (Gerät auf älterem Stand) gilt die Abwahl für den ganzen
   * Topf. Ein Eintrag ohne Zeitstempel zählt als alt: von ihm lässt sich nicht
   * zeigen, dass er nach der Wahl entstand.
   */
  skipBeforeMs?: number;
  /**
   * Einträge, die älter sind als dieser Zeitpunkt (Epoch ms), auslassen. Gilt
   * NICHT für die Grundlagen-Gruppen (`always`) — die sind klein und ohne sie
   * wäre das Gerät kaputt.
   */
  minUpdatedAtMs?: number;
}

/** Die getroffene Wahl. */
export interface RestoreChoice {
  /**
   * Eine Antwort ließ sich nicht ganz übernehmen, die Phase blieb darum auf
   * `chosen`. Ab da trägt die Anfrage die abgewählten Gruppen nicht mehr: ein
   * Geschwister auf altem Stand kennt {@link RestoreFilter.skipBeforeMs} nicht und
   * hielte sonst auch das zurück, was während des Wartens NEU entstand — und der
   * Merker ginge über den fertigen Stand hinweg. Die Wahl setzt dann allein der
   * Empfänger durch, der die Grenze kennt.
   */
  retrying?: boolean;
  /** Ausgewählte Gruppen-Kennungen ({@link RESTORE_GROUPS}). */
  groups: string[];
  /** Zeitraum in Tagen; `null` = alles (kein Zeit-Filter). */
  days: number | null;
  /** Aus `days` gerechnete Untergrenze (Epoch ms) — beim Entscheiden fixiert. */
  minUpdatedAtMs: number | null;
  decidedAt: string;
}

/**
 * `none` — normales Gerät, nichts zu fragen.
 * `pending` — Gerät frisch verbunden, Frage offen (Abgleich hält an).
 * `chosen` — Nutzer hat gewählt, das Gewählte wird gerade geholt.
 * `done` — Erst-Abgleich durch, ab hier normaler Abgleich ohne Filter.
 */
export type RestorePhase = "none" | "pending" | "chosen" | "done";

// ── Gruppen (Töpfe → das, was der Nutzer sieht) ──────────────────────────────

/**
 * Eine wählbare Datenart in der Abfrage. `always` heißt: gehört zu den
 * Grundlagen (Identität, Verwalter-Anker, Kinderschutz, Einstellungen) — klein,
 * ohne sie wäre das Gerät kaputt. Die kommen immer und ohne Zeit-Grenze mit,
 * sind darum auch nicht abwählbar.
 */
export interface RestoreGroupSpec {
  id: string;
  /** Exakte Topf-Namen. */
  pots: string[];
  /** Topf-Präfixe (fangen auch später hinzukommende Töpfe derselben Familie). */
  prefixes?: string[];
  always?: boolean;
}

export const RESTORE_GROUPS: RestoreGroupSpec[] = [
  {
    id: "basics",
    always: true,
    pots: [
      "account_device",
      "account_key",
      "own_profile",
      "guardian_anchor",
      "guardian_audit",
      // 1375h: Der Verlauf des Kindes gehört in dieselbe Gruppe wie der des
      // Verwalters. Er liegt seit 1375h NUR noch auf dem Gerät — beim Server ist
      // nichts mehr, was ein Wiederherstellen nachreichen könnte.
      "child_guardian_audit",
      "child_profile",
      // 1707: Was ein Verwalter am Kind gesetzt hat, gehört zum Kind-Profil —
      // Einstellungen, Kalender-Layer und Kontakt-Freigaben.
      "child_guardian_setting",
      "child_visible_spaces",
      "call_grant",
      "cloud_access",
      "allow_links",
      "link_safety",
      "blocked",
      "nest_placement",
      "cloud_folder_secret",
      "space_folder_secret",
      "space_room_rights",
      "reward_config",
      "pocket_money_config",
      "group_areas",
      "world_settings",
      "world_filter",
      "diary_settings",
      // Die Sicherheits-Spur des Kontos: das Entsperr-Geheimnis (ohne es fiele
      // ein frisch gekoppeltes Gerät auf den alten Server-Anker zurück) und die
      // Notizen über entfernte und stillgelegte Geräte (**S6** — sie stehen auf
      // ALLEN Geräten, auch auf dem neuen).
      "unlock_secret",
      "removed_device",
      "suspended_device",
      // Was an einen anderen Menschen noch unterwegs ist, und wer welche Bytes
      // hält. Keine Datenart, die jemand wählt, sondern die Zustellung selbst.
      "delivery_order",
      "delivery_intro",
      "media_holder",
    ],
    prefixes: ["setting_"],
  },
  { id: "people", pots: ["contact", "contact_category", "family_round"] },
  { id: "chats", pots: ["chat_message"] },
  { id: "calendar", pots: [], prefixes: ["cal_"] },
  {
    id: "tasks",
    pots: [
      "task",
      "task_list",
      "shopping_item",
      "shopping_member",
      "shopping_pantry",
      "meal_plan",
      "recipe",
      "family_reward",
    ],
  },
  { id: "diary", pots: ["diary_entry", "diary_media", "diary_media_want"] },
  { id: "money", pots: ["pocket_money_entry", "pocket_money_request"] },
  { id: "cloud", pots: [], prefixes: ["cloudidx_", "spaceidx_"] },
  { id: "world", pots: ["world_list", "world_seen"] },
  // Die Kreise selbst und was nur in ihnen liegt. Termine, Aufgaben und Listen
  // eines Kreises teilen sich den Topf mit den eigenen und kommen mit deren Zeile.
  {
    id: "circles",
    pots: [
      "group",
      "moment",
      "pinboard_entry",
      "poll",
      "cost_expense",
      "cost_settlement",
      "budget_config",
      "budget_entry",
      "timetable_plan",
      "bring_list",
    ],
  },
  // Auffangbecken für Töpfe, die DIESE App-Fassung nicht kennt — ein Geschwister
  // auf neuerem Stand kann sie anbieten. Jeder Topf, den dieser Stand kennt,
  // steht oben in einer benannten Zeile; `tests/restore-group-coverage.smoke.mjs`
  // wird rot, wenn einer hier landet. Bewusst wählbar — nicht heimlich immer
  // mitholen.
  { id: "other", pots: [] },
];

const GROUP_BY_POT = new Map<string, string>();
for (const g of RESTORE_GROUPS) for (const p of g.pots) GROUP_BY_POT.set(p, g.id);

/** Zu welcher Gruppe gehört dieser Topf? Unbekanntes landet in `other`. */
export function groupForPot(pot: string): string {
  const exact = GROUP_BY_POT.get(pot);
  if (exact) return exact;
  for (const g of RESTORE_GROUPS) {
    if (g.prefixes?.some((prefix) => pot.startsWith(prefix))) return g.id;
  }
  return "other";
}

/** Kennungen der Gruppen, die immer mitkommen (nicht abwählbar). */
export function alwaysGroupIds(): string[] {
  return RESTORE_GROUPS.filter((g) => g.always).map((g) => g.id);
}

/** Kennungen der Gruppen, die der Nutzer wählt. */
export function selectableGroupIds(): string[] {
  return RESTORE_GROUPS.filter((g) => !g.always).map((g) => g.id);
}

// ── Phase + Wahl ─────────────────────────────────────────────────────────────

function readRaw(key: string): string | null {
  // Ueber `readLocal` (1409n) — sonst meldet diese Stelle „keine Wahl da",
  // waehrend die Wahl auf dem Nachhol-Brett liegt.
  return readLocal(key);
}

/**
 * Ablegen — `false` heisst, der Wert liegt NICHT da (1409f).
 *
 * Das `try` von frueher ist weg: `writeLocal` wirft seit 1445 nicht mehr, es
 * MELDET. Wegnehmen (`value === null`) geht immer — Loeschen macht Platz.
 */
function writeRaw(key: LocalKey, value: string | null): boolean {
  if (value === null) { dropLocal(key); return true; }
  return writeLocal(key, value);
}

function announce(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(RESTORE_CHANGED_EVENT)); } catch { /* noop */ }
}

export function getRestorePhase(): RestorePhase {
  const raw = readRaw(PHASE_KEY);
  return raw === "pending" || raw === "chosen" || raw === "done" ? raw : "none";
}

/** Frage offen? Solange das gilt, wird KEIN Bestand geholt. */
export function isRestoreQuestionOpen(): boolean {
  return getRestorePhase() === "pending";
}

/**
 * Vom Kopplungs-Weg gerufen: dieses Gerät verbindet sich neu, die Frage steht an.
 * Alte Angebote/Wahl aus einer früheren Kopplung fallen dabei weg.
 */
export function beginRestoreChoice(): void {
  writeRaw(PHASE_KEY, "pending");
  writeRaw(CHOICE_KEY, null);
  writeRaw(OFFERS_KEY, null);
  announce();
}

export function loadRestoreChoice(): RestoreChoice | null {
  try {
    const parsed = JSON.parse(readRaw(CHOICE_KEY) ?? "null");
    if (!parsed || !Array.isArray(parsed.groups)) return null;
    return {
      groups: parsed.groups.filter((g: unknown) => typeof g === "string"),
      days: typeof parsed.days === "number" ? parsed.days : null,
      minUpdatedAtMs: typeof parsed.minUpdatedAtMs === "number" ? parsed.minUpdatedAtMs : null,
      decidedAt: typeof parsed.decidedAt === "string" ? parsed.decidedAt : "",
      ...(parsed.retrying === true ? { retrying: true } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Die Antwort des Nutzers festhalten. `days` = null bedeutet „alles". Die
 * Zeit-Grenze wird HIER fixiert (nicht bei jeder Anfrage neu gerechnet), sonst
 * wanderte sie während des Holens mit der Uhr weiter.
 */
export function saveRestoreChoice(groups: string[], days: number | null, nowMs: number = Date.now()): boolean {
  const minUpdatedAtMs = days == null ? null : nowMs - days * 24 * 60 * 60 * 1000;
  const choice: RestoreChoice = {
    groups: [...new Set(groups)],
    days,
    minUpdatedAtMs,
    decidedAt: new Date(nowMs).toISOString(),
  };
  // Die PHASE zuletzt, und nur wenn Wahl und Untergrenze wirklich liegen
  // (1409f). Andersherum stuende die Phase auf „chosen" ohne Wahl —
  // `activeRestoreFilter()` gibt dann `null` zurueck, also KEIN Filter: es kaeme
  // alles zurueck, auch die abgewaehlten Gruppen. Bleibt die Phase dagegen auf
  // „pending", wird gar nichts geholt und die Frage steht weiter da. Nichts ist
  // hier die sichere Seite, alles die freie (**P16**).
  if (!writeRaw(CHOICE_KEY, JSON.stringify(choice))) { announce(); return false; }
  // Untergrenze für Verläufe außerhalb des Geräte-Abgleichs (Haus-Kanäle).
  // Ohne Chats gilt „ab jetzt" — auch wenn ein Zeitraum gewählt ist: wer Chats
  // abwählt, will keinen alten Verlauf, egal wie weit zurück.
  const floorMs = choice.groups.includes("chats") ? minUpdatedAtMs : nowMs;
  if (!writeRaw(FLOOR_KEY, floorMs == null ? null : new Date(floorMs).toISOString())) { announce(); return false; }
  const ok = writeRaw(PHASE_KEY, "chosen");
  announce();
  return ok;
}

/**
 * Der erste (gefilterte) Voll-Stand ist übernommen — ab jetzt normaler Abgleich.
 * Der Filter greift danach NICHT mehr: neue Änderungen sollen immer ankommen.
 */
export function completeRestore(): void {
  if (getRestorePhase() === "none") return;
  writeRaw(PHASE_KEY, "done");
  writeRaw(OFFERS_KEY, null);
  announce();
}

/**
 * Der Filter, den der EMPFÄNGER anwendet — `null`, wenn nichts zu filtern ist
 * (normales Gerät, offene Frage, oder eine Wahl, die nichts ausließ).
 * Enthält die abgewählten Gruppen und die Zeit-Grenze; die Grundlagen sind von
 * beidem ausgenommen (sie stehen nie in `skipGroups`, und die Zeit-Grenze
 * überspringt sie in {@link filterDropsByAge}).
 *
 * Er gilt in `chosen` UND in `done`. Die Wahl spricht über das, was es beim
 * Wählen gab, gleich welches Geschwister es bringt und wann — auch eines, das
 * erst nach dem Koppeln zum ersten Mal auftaucht und seinen Voll-Stand schickt.
 * In `done` hält darum eine abgewählte Gruppe nur zurück, was vor der Wahl lag
 * ({@link RestoreFilter.skipBeforeMs}); ohne lesbaren Wahl-Zeitpunkt entfällt
 * die Abwahl dort ganz, statt auch Neues für immer abzuweisen.
 *
 * Was die Anfrage mitträgt, sagt {@link requestRestoreFilter}.
 */
export function activeRestoreFilter(): RestoreFilter | null {
  const phase = getRestorePhase();
  if (phase !== "chosen" && phase !== "done") return null;
  const choice = loadRestoreChoice();
  if (!choice) return null;
  const keep = new Set([...choice.groups, ...alwaysGroupIds()]);
  const skipGroups = RESTORE_GROUPS.filter((g) => !keep.has(g.id)).map((g) => g.id);
  const decidedMs = Date.parse(choice.decidedAt);
  const filter: RestoreFilter = {};
  if (skipGroups.length && (Number.isFinite(decidedMs) || phase === "chosen")) {
    filter.skipGroups = skipGroups;
    if (Number.isFinite(decidedMs)) filter.skipBeforeMs = decidedMs;
  }
  if (choice.minUpdatedAtMs != null) filter.minUpdatedAtMs = choice.minUpdatedAtMs;
  if (phase === "done" && !filter.skipGroups && filter.minUpdatedAtMs == null) return null;
  return filter;
}

/**
 * Der Filter, den die Zustands-Anfrage an das Geschwister mitträgt. Beim ersten
 * Holen derselbe wie {@link activeRestoreFilter} — der Sender lässt das
 * Abgewählte gar nicht erst über die Leitung. Nach einer nicht ganz übernommenen
 * Antwort ({@link RestoreChoice.retrying}) ohne die abgewählten Gruppen; die
 * Zeit-Grenze bleibt, denn sie hält nie etwas Neues zurück.
 */
export function requestRestoreFilter(): RestoreFilter | null {
  // Nach der Rückholung fragt der Transport wieder ohne Filter; die Wahl setzt
  // dann allein der Empfänger durch. Ein Geschwister auf altem Stand kennt
  // `skipBeforeMs` nicht und hielte eine abgewählte Gruppe als ganzen Topf
  // zurück — auch das, was nach der Wahl neu entstand.
  if (getRestorePhase() !== "chosen") return null;
  const filter = activeRestoreFilter();
  if (!filter || !loadRestoreChoice()?.retrying) return filter;
  return filter.minUpdatedAtMs != null ? { minUpdatedAtMs: filter.minUpdatedAtMs } : {};
}

/**
 * Eine Antwort ließ sich nicht ganz übernehmen — die Rückholung bleibt offen
 * (siehe {@link RestoreChoice.retrying}). Die Phase bleibt `chosen`.
 */
export function noteRestoreRetrying(): void {
  if (getRestorePhase() !== "chosen") return;
  const choice = loadRestoreChoice();
  if (!choice || choice.retrying) return;
  writeRaw(CHOICE_KEY, JSON.stringify({ ...choice, retrying: true }));
}

const ALWAYS_GROUPS = new Set(alwaysGroupIds());

/**
 * Fällt dieser Topf GANZ unter den Filter? `true` = auslassen, ohne einen Eintrag
 * anzusehen. Das gilt nur für eine Abwahl ohne Wahl-Zeitpunkt
 * ({@link RestoreFilter.skipBeforeMs}) — mit ihm entscheidet
 * {@link filterDropsEntry} je Eintrag.
 */
export function filterDropsPot(filter: RestoreFilter | null | undefined, pot: string): boolean {
  if (!filter?.skipGroups?.length || filter.skipBeforeMs != null) return false;
  return filter.skipGroups.includes(groupForPot(pot));
}

/**
 * Fällt dieser Eintrag unter den Filter — abgewählte Gruppe oder zu alt? `true` =
 * auslassen. Beide Seiten benutzen dieselbe Prüfung — der Sender, um gar nicht
 * erst zu schicken, der Empfänger, um die Wahl auch gegenüber einem Geschwister
 * auf altem Stand durchzusetzen (das kennt das Filter-Feld nicht und schickt
 * alles). Ein so ausgelassener Eintrag ist ENTSCHIEDEN, nicht verloren: er hält
 * den Merker nicht an.
 */
export function filterDropsEntry(
  filter: RestoreFilter | null | undefined,
  pot: string,
  updatedAtMs: number,
): boolean {
  if (!filter) return false;
  if (filter.skipGroups?.length && filter.skipGroups.includes(groupForPot(pot))) {
    if (filter.skipBeforeMs == null) return true;
    if (!updatedAtMs || updatedAtMs < filter.skipBeforeMs) return true;
  }
  return filterDropsByAge(filter, pot, updatedAtMs);
}

/** Fällt dieser Eintrag unter die Zeit-Grenze? `true` = auslassen. */
export function filterDropsByAge(
  filter: RestoreFilter | null | undefined,
  pot: string,
  updatedAtMs: number,
): boolean {
  if (!filter || filter.minUpdatedAtMs == null) return false;
  if (ALWAYS_GROUPS.has(groupForPot(pot))) return false;
  // Ohne brauchbaren Zeitstempel NICHT wegwerfen — lieber zu viel als ein
  // Eintrag, der nur wegen eines fehlenden Stempels verschwindet.
  if (!updatedAtMs) return false;
  return updatedAtMs < filter.minUpdatedAtMs;
}

/**
 * Untergrenze für Verläufe, die nicht über den Geräte-Abgleich kommen
 * (Haus-Kanal-Digest). ISO-Zeitstempel oder `null` (keine Grenze).
 */
export function restoreHistoryFloor(): string | null {
  const raw = readRaw(FLOOR_KEY);
  return raw && !Number.isNaN(Date.parse(raw)) ? raw : null;
}

// ── Angebote der Geschwister-Geräte ──────────────────────────────────────────

export function listRestoreOffers(): RestoreOffer[] {
  try {
    const parsed = JSON.parse(readRaw(OFFERS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (o): o is RestoreOffer =>
        !!o && typeof o.deviceId === "string" && !!o.pots && typeof o.pots === "object",
    );
  } catch {
    return [];
  }
}

/** Ein eingegangenes Angebot merken (je Gerät gilt das jüngste). */
export function noteRestoreOffer(offer: RestoreOffer): void {
  if (!offer.deviceId) return;
  const others = listRestoreOffers().filter((o) => o.deviceId !== offer.deviceId);
  writeRaw(OFFERS_KEY, JSON.stringify([...others, offer].slice(-MAX_OFFERS)));
  announce();
}

/** Zusammenfassung EINER Gruppe über alle Angebote. */
export interface RestoreGroupSummary {
  id: string;
  items: number;
  bytes: number;
  /** Namen der Geräte, die zu dieser Gruppe etwas anbieten. */
  devices: string[];
  /** Ältester Eintrag über alle Geräte (ISO), falls bekannt. */
  oldest?: string;
}

/**
 * Angebote zu „wer bietet was und wie viel" verdichten — die Zahlen, die die
 * Abfrage anzeigt. Mehrere Geräte, die dieselben Einträge halten, werden dabei
 * NICHT entdoppelt (das ginge nur über die IDs, und die reisen bewusst nicht
 * mit): angezeigt wird das Maximum je Topf, also die realistische Obergrenze
 * statt einer aufaddierten Fantasie-Zahl.
 */
export function summarizeOffers(
  offers: RestoreOffer[],
  /**
   * 1187: Beschriftung für ein Gerät ohne gesetzten Namen. Vorher stand dort der
   * Anfang seiner Geräte-Kennung — die ist eine interne Adresse und steht
   * nirgends in der Oberfläche (1101a). Diese Datei kommt bewusst ohne Importe
   * aus, darum reicht die Abfrage den übersetzten Text herein.
   */
  unnamedDeviceLabel = "",
): RestoreGroupSummary[] {
  const perGroup = new Map<string, RestoreGroupSummary>();
  const maxPerPot = new Map<string, { n: number; bytes: number }>();
  for (const offer of offers) {
    for (const [pot, stat] of Object.entries(offer.pots)) {
      if (!stat || typeof stat.n !== "number") continue;
      const cur = maxPerPot.get(pot);
      if (!cur || stat.n > cur.n) maxPerPot.set(pot, { n: stat.n, bytes: Number(stat.bytes) || 0 });
    }
  }
  for (const [pot, stat] of maxPerPot) {
    const id = groupForPot(pot);
    const entry = perGroup.get(id) ?? { id, items: 0, bytes: 0, devices: [] };
    entry.items += stat.n;
    entry.bytes += stat.bytes;
    perGroup.set(id, entry);
  }
  for (const offer of offers) {
    const name = offer.deviceName?.trim() || unnamedDeviceLabel;
    if (!name) continue;
    for (const [pot, stat] of Object.entries(offer.pots)) {
      if (!stat || !stat.n) continue;
      const entry = perGroup.get(groupForPot(pot));
      if (!entry) continue;
      if (!entry.devices.includes(name)) entry.devices.push(name);
      if (stat.oldest && (!entry.oldest || stat.oldest < entry.oldest)) entry.oldest = stat.oldest;
    }
  }
  return RESTORE_GROUPS.map((g) => perGroup.get(g.id) ?? { id: g.id, items: 0, bytes: 0, devices: [] });
}
