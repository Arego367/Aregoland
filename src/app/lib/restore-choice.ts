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
 *     eintreffender Voll-Stand wird verworfen — ebenso jede Einzel-Änderung
 *     außerhalb der Grundlagen ({@link restoreQuestionHolds}). Stattdessen fragt das Gerät die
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
 *     ({@link RestoreFilter.untickedBeforeMs}) — Neues kommt auch in dieser Zeit an.
 *
 * „Neu" beantwortet der Abgleich, nicht der Topf (1708z): jede Prüfung bekommt
 * den Zeitpunkt, zu dem die Änderung ursprünglich gemacht wurde, aus der
 * Änderungs-Historie der Engine (`changedAtOf` in `sync-engine.ts`). Ein Feld,
 * das ein Topf selbst füllt (`addedAt`, `timestamp`, `updatedAt`), wird hier
 * nicht gelesen — es wandert nicht immer mit und fehlt manchmal ganz.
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
 * Die Wahl als Filter — auf der Leitung (Feld `restore` der Zustands-Anfrage)
 * und beim Empfänger dieselbe Form. Bewusst als AUSSCHLUSS-Liste von GRUPPEN
 * statt als Positiv-Liste von Töpfen: ein Geschwister auf einem NEUEREN Stand
 * kann Töpfe führen, die dieses Gerät noch gar nicht kennt. Beide Seiten ordnen
 * ihre eigenen Töpfe mit derselben Regel ({@link groupForPot}) einer Gruppe zu —
 * ein unbekannter Topf landet dabei in `other` und fällt damit unter dieselbe
 * Wahl wie alles andere Unbekannte.
 *
 * Die Feld-Namen sind absichtlich andere als bis 1708z (`skipGroups`,
 * `skipBeforeMs`, `minUpdatedAtMs`). Ein Geschwister auf altem Stand las jene
 * und filterte nach den Feldern der Töpfe; diese kennt es nicht, schickt darum
 * alles, und der Empfänger entscheidet allein.
 */
export interface RestoreFilter {
  /** Abgewählte Gruppen ({@link RESTORE_GROUPS}). */
  unticked?: string[];
  /**
   * Wann gewählt wurde (Epoch ms). Eine abgewählte Gruppe hält nur zurück, was
   * VOR diesem Zeitpunkt zuletzt geändert wurde. Ohne das Feld hält sie nichts
   * zurück — ohne Grenze lässt sich alt von neu nicht trennen.
   */
  untickedBeforeMs?: number;
  /**
   * Der Zeitraum: was vor diesem Zeitpunkt zuletzt geändert wurde, bleibt aus
   * einem VOLL-Stand draußen. Nie aus einem Delta oder einer Einzel-Änderung —
   * der Zeitraum begrenzt, was geholt wird, nicht was durchkommt.
   */
  minChangedAtMs?: number;
  /**
   * The period per row where the way back (0.1.72) widened it: group →
   * lower bound, `null` = everything. A row named here asks this instead of
   * {@link minChangedAtMs}. A sender on an older state does not know the field;
   * that is why the request lowers `minChangedAtMs` to the widest bound
   * ({@link requestRestoreFilter}) and the receiver decides per row.
   */
  minChangedAtByGroup?: Record<string, number | null>;
  /**
   * The fetch of the way back this request belongs to ({@link RestoreChoice.fetchAsk}).
   * The sender echoes it as `answers` on its state answer; only that answer ends
   * the fetch ({@link answerEndsFetch}).
   */
  ask?: string;
}

/** Woher ein Eintrag kommt — daran hängt, ob der Zeitraum gilt. */
export type RestoreEntryKind = "full" | "delta" | "change";

/** Die getroffene Wahl. */
export interface RestoreChoice {
  /** Ausgewählte Gruppen-Kennungen ({@link RESTORE_GROUPS}). */
  groups: string[];
  /** Zeitraum in Tagen; `null` = alles (kein Zeit-Filter). */
  days: number | null;
  /** Aus `days` gerechnete Untergrenze (Epoch ms) — beim Entscheiden fixiert. */
  minUpdatedAtMs: number | null;
  decidedAt: string;
  /**
   * 2757: rows widened from the way back (0.1.72) — group → its own period,
   * always at least as wide as the one before. A row named here is ticked.
   */
  widened?: Record<string, RestorePeriod>;
  /**
   * 2757: rows chosen on the way back that are on their way — until the next
   * state answer of a device has been taken over completely ({@link completeRestore}).
   */
  fetching?: string[];
  /**
   * 2780: the stamp of this fetch — new with every widening. An answer that was
   * already on its way when „Zurückholen“ was pressed does not carry it.
   */
  fetchAsk?: string;
}

/** A period in days (`null` = everything) and the bound it was fixed at. */
export interface RestorePeriod {
  days: number | null;
  minUpdatedAtMs: number | null;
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
      // 1730t: Das Ja eines Verwalters zu einer Gruppe. Ohne es lehnt das
      // wiederhergestellte Gerät eines Kindes unter 12 jede freigegebene Gruppe
      // ab — Verkabelung des Kontos, keine Datenart, die jemand wählt.
      "group_admission",
      "guardian_audit",
      // 1375h: Der Verlauf des Kindes gehört in dieselbe Gruppe wie der des
      // Verwalters. Er liegt seit 1375h NUR noch auf dem Gerät — beim Server ist
      // nichts mehr, was ein Wiederherstellen nachreichen könnte.
      "child_guardian_audit",
      "child_profile",
      // 1403: Der Weg zu den kind-gebundenen Daten — welche Geräte-Kennungen
      // ein Kind je hatte. Ohne ihn kommt das Kassenbuch an, die Karte findet
      // es nicht.
      "child_alias_memory",
      // 1707: Was ein Verwalter am Kind gesetzt hat, gehört zum Kind-Profil —
      // Einstellungen, Kalender-Layer und Kontakt-Freigaben.
      "child_guardian_setting",
      // 4351a: a child's waiting reports to its guardians, so any of its devices sends them.
      "guardian_relay_pending",
      // 4351b: a guardian's held packages to his child, so any of his devices delivers them.
      "guardian_delivery_pending",
      // 4351c: a guardian's marks to re-deliver a child's settings, and a signed
      // link request waiting for its guardian's answer — any own device sends them.
      "child_resend_pending",
      "child_link_pending",
      // 4351d: waiting contact requests and recommendations, and a guardian's
      // held contact revokes — any own device sends them.
      "contact_outbox",
      "contact_revoke_pending",
      // 4351e: a founder's waiting MLS welcomes for a house's new devices.
      "mls_welcome_pending",
      "child_visible_spaces",
      "call_grant",
      // 2958ly: which child requests were already answered on a sister device.
      "child_request_answer",
      "cloud_access",
      "allow_links",
      "link_safety",
      "blocked",
      "nest_placement",
      // 4237t: the Nest's addresses — without them a restored device shows no Nest.
      "nest_endpoints",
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
      // 2941cq: the account's proof fingerprint — a suspension check on the
      // new device needs it just the same.
      "account_proof_fp",
      "removed_device",
      "suspended_device",
      // Was an einen anderen Menschen noch unterwegs ist, und wer welche Bytes
      // hält. Keine Datenart, die jemand wählt, sondern die Zustellung selbst.
      "delivery_order",
      "delivery_intro",
      // Ob eine eigene Sendung angekommen ist (1834, Card 0.89) — gehört zur
      // Zustellung selbst, nicht zu einer Datenart.
      "sending_ledger",
      "media_holder",
      // Die Verwalter-Liste eines Kindes, die der Verwalter für Taschengeld und
      // Familien-Belohnungen braucht, um den Mit-Verwalter zu erreichen. Keine
      // Leute, die jemand hinzugefügt hat, sondern Verkabelung des Kontos.
      "family_round",
      // 3505: the own identities (Haus profiles) and the houses themselves.
      // Unnamed they stood under „Aus einer neueren App-Fassung" — and a person
      // who left that row unticked never got a house profile, nor any house
      // joined under one, on the new device. Houses are no data kind one
      // chooses: they come over the house sync anyway.
      "own_identities",
      "own_house",
      // 4350f: a parked leave request of a house, so any own device may post it.
      "space_leave_pending",
      // 4350g: a parked copy of a house file to a member, so any own device may deliver it.
      "cross_owner_outbox",
      "house_site",
    ],
    prefixes: ["setting_"],
  },
  { id: "people", pots: ["contact", "contact_category", "identity_contact", "person_removed"] },
  { id: "chats", pots: ["chat_message", "chat_read"] },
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
      "meal_suggestion",
      "family_reward",
    ],
  },
  { id: "diary", pots: ["diary_entry", "diary_media", "diary_media_want"] },
  // 597: the password vault — chosen on its own, a borrowed device need not
  // carry every password of its owner. Its cards and tickets (597ay) go with it.
  { id: "passwords", pots: ["password_entry", "vault_card", "vault_filter", "setting_vault_filter_menu", "vault_passkey"] },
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
      "food_offer",
    ],
  },
  // Auffangbecken für Töpfe, die DIESE App-Fassung nicht kennt — ein Geschwister
  // auf neuerem Stand kann sie anbieten. Jeder Topf, den dieser Stand kennt,
  // steht oben in einer benannten Zeile (der Smoke, der rot wurde, wenn einer
  // hier landet, fiel im Schnitt 2870a69d). Bewusst wählbar — nicht heimlich immer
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

const ALWAYS_GROUPS = new Set(alwaysGroupIds());
const DAY_MS = 24 * 60 * 60 * 1000;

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
 * 2943cj: a fetch of the way back is on its way and no answer has ended it yet
 * (`chosen` with the stamp of the fetch). The sync asks again on every heal tick
 * while this holds.
 */
export function isRestoreFetchPending(): boolean {
  return getRestorePhase() === "chosen" && !!loadRestoreChoice()?.fetchAsk;
}

/**
 * Does the open question hold back an entry of this pot? Everything but the
 * basics waits for the answer — also a single change. A sibling hands a freshly
 * met device everything its outbox still holds, and on an account that had one
 * device until now that is every change it ever made: contacts, chat mirror,
 * world. Taken in while the question is open, „Nichts zurückholen" would come
 * too late for all of it. Nothing is lost by waiting: the state request after
 * the answer brings what was chosen.
 */
export function restoreQuestionHolds(pot: string): boolean {
  return isRestoreQuestionOpen() && !ALWAYS_GROUPS.has(groupForPot(pot));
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
      ...(parsed.widened && typeof parsed.widened === "object" ? { widened: readWidened(parsed.widened) } : {}),
      ...(Array.isArray(parsed.fetching)
        ? { fetching: parsed.fetching.filter((g: unknown) => typeof g === "string") }
        : {}),
      ...(typeof parsed.fetchAsk === "string" ? { fetchAsk: parsed.fetchAsk } : {}),
    };
  } catch {
    return null;
  }
}

function readWidened(raw: Record<string, unknown>): Record<string, RestorePeriod> {
  const out: Record<string, RestorePeriod> = {};
  for (const [group, value] of Object.entries(raw)) {
    if (!value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    out[group] = {
      days: typeof v.days === "number" ? v.days : null,
      minUpdatedAtMs: typeof v.minUpdatedAtMs === "number" ? v.minUpdatedAtMs : null,
    };
  }
  return out;
}

/**
 * Die Antwort des Nutzers festhalten. `days` = null bedeutet „alles". Die
 * Zeit-Grenze wird HIER fixiert (nicht bei jeder Anfrage neu gerechnet), sonst
 * wanderte sie während des Holens mit der Uhr weiter.
 */
export function saveRestoreChoice(groups: string[], days: number | null, nowMs: number = Date.now()): boolean {
  const minUpdatedAtMs = days == null ? null : nowMs - days * DAY_MS;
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
  // 2757: what was chosen on the way back has arrived — its rows stop saying
  // „wird geholt". If this write fails they keep saying it until the next answer.
  const choice = loadRestoreChoice();
  if (choice?.fetching?.length || choice?.fetchAsk) {
    writeRaw(CHOICE_KEY, JSON.stringify({ ...choice, fetching: undefined, fetchAsk: undefined }));
  }
  writeRaw(PHASE_KEY, "done");
  writeRaw(OFFERS_KEY, null);
  announce();
}

/**
 * 2780: may this state answer end the fetch of the way back? Only the answer to
 * a request that carried the stamp of the fetch — one already on its way when
 * „Zurückholen“ was pressed was filtered against the old choice, or is a delta
 * from an old watermark, and does not bring the widened rows. Ending on it would
 * clear „wird geholt“ and set the watermark the way back just dropped: the place
 * looks finished and nothing arrives (**P16**).
 *
 * `answers` as the sender echoed it: `null` = a sender on this state whose
 * request carried no stamp; missing = a sender on an older state that cannot
 * echo — from it a full answer is the most it can say, as before 2780.
 */
export function answerEndsFetch(answers: string | null | undefined, full: boolean): boolean {
  const ask = choiceInForce()?.fetchAsk;
  if (!ask) return true;
  if (answers === undefined) return full;
  return answers === ask;
}

/**
 * Der Filter, den der EMPFÄNGER anwendet — `null`, wenn nichts zu filtern ist
 * (normales Gerät, offene Frage, oder eine Wahl, die nichts ausließ).
 *
 * Er gilt in `chosen` UND in `done`. Die Wahl spricht über das, was es beim
 * Wählen gab, gleich welches Geschwister es bringt und wann — auch eines, das
 * erst nach dem Koppeln zum ersten Mal auftaucht und seinen Voll-Stand schickt.
 * Ohne lesbaren Wahl-Zeitpunkt entfällt die Abwahl, statt auch Neues für immer
 * abzuweisen.
 *
 * Was die Anfrage mitträgt, sagt {@link requestRestoreFilter}.
 */
export function activeRestoreFilter(): RestoreFilter | null {
  const choice = choiceInForce();
  return choice ? filterOf(choice) : null;
}

/** The choice, while it is in force (`chosen` or `done`). */
function choiceInForce(): RestoreChoice | null {
  const phase = getRestorePhase();
  if (phase !== "chosen" && phase !== "done") return null;
  return loadRestoreChoice();
}

function filterOf(choice: RestoreChoice): RestoreFilter | null {
  const keep = new Set([...choice.groups, ...alwaysGroupIds()]);
  const unticked = RESTORE_GROUPS.filter((g) => !keep.has(g.id)).map((g) => g.id);
  const decidedMs = Date.parse(choice.decidedAt);
  const filter: RestoreFilter = {};
  if (unticked.length && Number.isFinite(decidedMs)) {
    filter.unticked = unticked;
    filter.untickedBeforeMs = decidedMs;
  }
  // The period in force speaks only for ticked rows the way back has not widened.
  const ownPeriod = selectableGroupIds().some((g) => keep.has(g) && !choice.widened?.[g]);
  if (choice.minUpdatedAtMs != null && ownPeriod) filter.minChangedAtMs = choice.minUpdatedAtMs;
  const widened = Object.entries(choice.widened ?? {});
  if (widened.length) {
    filter.minChangedAtByGroup = Object.fromEntries(widened.map(([g, p]) => [g, p.minUpdatedAtMs]));
  }
  const anyPeriod = filter.minChangedAtMs != null ||
    widened.some(([, p]) => p.minUpdatedAtMs != null);
  if (!filter.unticked && !anyPeriod) return null;
  return filter;
}

/**
 * What a row of the choice still holds back (0.1.72) — the same answer the
 * receiver gives through {@link filterDropsEntry}, read per row:
 * `whole` = unticked, everything from before the choice; `older` = everything
 * changed before the period of `days`; `null` = nothing.
 */
export type RestoreHold = { kind: "whole" } | { kind: "older"; days: number };

function holdOf(choice: RestoreChoice, group: string): RestoreHold | null {
  if (ALWAYS_GROUPS.has(group)) return null;
  if (!choice.groups.includes(group)) {
    return Number.isFinite(Date.parse(choice.decidedAt)) ? { kind: "whole" } : null;
  }
  const period = choice.widened?.[group] ?? { days: choice.days, minUpdatedAtMs: choice.minUpdatedAtMs };
  if (period.minUpdatedAtMs == null) return null;
  // A choice from before `days` was stored still holds back by its bound; the
  // row then names the age it amounts to at the moment of the choice.
  const days = period.days ?? Math.max(1, Math.round((Date.parse(choice.decidedAt) - period.minUpdatedAtMs) / DAY_MS));
  return { kind: "older", days };
}

/** One row of the place where the choice stands (0.1.72). */
export interface HeldBackRow {
  id: string;
  /** `fetching` = chosen on the way back and on its way. */
  state: "whole" | "older" | "fetching";
  /** For `older`: the period in days. */
  days?: number;
}

/**
 * The rows of the place, in the order of the question. Empty = the place does
 * not stand: the choice holds nothing back (any more), or there never was one.
 */
export function heldBackRows(): HeldBackRow[] {
  const choice = choiceInForce();
  if (!choice) return [];
  const fetching = new Set(choice.fetching ?? []);
  const rows: HeldBackRow[] = [];
  for (const id of selectableGroupIds()) {
    if (fetching.has(id)) { rows.push({ id, state: "fetching" }); continue; }
    const hold = holdOf(choice, id);
    if (hold) rows.push(hold.kind === "whole" ? { id, state: "whole" } : { id, state: "older", days: hold.days });
  }
  return rows;
}

/**
 * The way back: the rows that are still held back, for the second entrance
 * into the question — a row that is fully here is not in question.
 */
export function heldBackGroupIds(): string[] {
  const choice = choiceInForce();
  if (!choice) return [];
  return selectableGroupIds().filter((id) => holdOf(choice, id) !== null);
}

/**
 * The period in force on the way back — no pill narrower than this one is
 * offered. `null` = everything (then no pill but „Alles" is left).
 */
export function restorePeriodInForce(): number | null {
  return choiceInForce()?.days ?? null;
}

/**
 * The second entrance into the question (0.1.72): fetch these rows after all.
 * It replaces the choice in force — there stays one. A row only ever widens:
 * an unticked row becomes ticked with this period, a row held back by age keeps
 * the wider of its own bound and the new one. Nothing is unticked here.
 *
 * The phase goes back to `chosen`, so the next state answer comes filtered
 * against the new choice; the caller asks every sibling for its full state
 * again. `false` = the choice could not be stored, nothing changed.
 */
export function widenRestoreChoice(groups: string[], days: number | null, nowMs: number = Date.now()): boolean {
  const choice = choiceInForce();
  if (!choice) return false;
  const bound = days == null ? null : nowMs - days * DAY_MS;
  const ticked = new Set(choice.groups);
  const widened = { ...(choice.widened ?? {}) };
  const fetching = new Set(choice.fetching ?? []);
  for (const group of groups) {
    const hold = holdOf(choice, group);
    if (!hold) continue;
    if (hold.kind === "whole") {
      widened[group] = { days, minUpdatedAtMs: bound };
    } else {
      const cur = choice.widened?.[group] ?? { days: choice.days, minUpdatedAtMs: choice.minUpdatedAtMs };
      const wider = bound == null || (cur.minUpdatedAtMs != null && bound < cur.minUpdatedAtMs);
      widened[group] = wider ? { days, minUpdatedAtMs: bound } : cur;
    }
    ticked.add(group);
    fetching.add(group);
  }
  const next: RestoreChoice = {
    ...choice,
    groups: [...ticked],
    widened,
    fetching: [...fetching],
    fetchAsk: crypto.randomUUID(),
  };
  if (!writeRaw(CHOICE_KEY, JSON.stringify(next))) { announce(); return false; }
  // Chats fetched again: the bound for house channels widens with them, never
  // narrows. No floor at all is the widest there is — it stays none (2786f);
  // taking the new bound there would CREATE a floor the person never had.
  if (groups.includes("chats") && ticked.has("chats")) {
    const chatsBound = widened.chats?.minUpdatedAtMs ?? null;
    const cur = restoreHistoryFloor();
    const nextFloor = chatsBound == null || cur == null ? null : Math.min(chatsBound, Date.parse(cur));
    writeRaw(FLOOR_KEY, nextFloor == null ? null : new Date(nextFloor).toISOString());
  }
  const ok = writeRaw(PHASE_KEY, "chosen");
  announce();
  return ok;
}

/**
 * Der Filter, den die Zustands-Anfrage an das Geschwister mitträgt: nur solange
 * die Rückholung läuft (`chosen`), damit der Sender das Abgewählte gar nicht
 * erst über die Leitung schickt. Danach fragt der Transport ohne Filter; die
 * Wahl setzt der Empfänger allein durch.
 */
export function requestRestoreFilter(): RestoreFilter | null {
  if (getRestorePhase() !== "chosen") return null;
  const ask = loadRestoreChoice()?.fetchAsk;
  const own = activeRestoreFilter();
  // Even a choice that holds nothing back any more carries the stamp of its fetch.
  const filter = ask ? { ...own, ask } : own;
  if (!filter?.minChangedAtByGroup) return filter;
  // A sender on an older state reads only `minChangedAtMs` and applies it to
  // every row — so it carries the widest bound, and the receiver decides per row.
  const bounds = [filter.minChangedAtMs ?? null, ...Object.values(filter.minChangedAtByGroup)];
  const widest = bounds.some((b) => b == null) ? undefined : Math.min(...(bounds as number[]));
  return { ...filter, minChangedAtMs: widest };
}


/**
 * Fällt dieser Eintrag unter die Wahl? `true` = auslassen. Beide Seiten benutzen
 * dieselbe Prüfung — der Sender, um gar nicht erst zu schicken, der Empfänger,
 * um die Wahl gegenüber jedem Geschwister durchzusetzen. Ein so ausgelassener
 * Eintrag ist ENTSCHIEDEN, nicht verloren: er hält den Merker nicht an.
 *
 * `changedAtMs` ist der Zeitpunkt aus der Änderungs-Historie des Abgleichs, nie
 * ein Feld des Topfs. Fehlt er (Absender auf altem Stand), wird nichts
 * ausgelassen: ohne Antwort auf „ist das neu?" nicht zu holen hieße, es für
 * immer nicht zu holen.
 *
 * - Abgewählte Zeile: auslassen, was vor der Wahl zuletzt geändert wurde — für
 *   jede Art (`full`, `delta`, `change`). Sie sagt, welche ART von Sachen nicht
 *   auf dieses Gerät kommt.
 * - Zeitraum: auslassen, was vor dem Zeitraum zuletzt geändert wurde — nur aus
 *   einem Voll-Stand. Er sagt, wie VIEL auf einmal geholt wird; eine Änderung an
 *   etwas Altem ist Neues.
 *
 * Die Grundlagen sind von beidem ausgenommen.
 */
export function filterDropsEntry(
  filter: RestoreFilter | null | undefined,
  pot: string,
  changedAtMs: number | null | undefined,
  kind: RestoreEntryKind,
): boolean {
  if (!filter || changedAtMs == null || !Number.isFinite(changedAtMs)) return false;
  const group = groupForPot(pot);
  if (ALWAYS_GROUPS.has(group)) return false;
  if (filter.unticked?.includes(group) && filter.untickedBeforeMs != null && changedAtMs < filter.untickedBeforeMs) {
    return true;
  }
  if (kind !== "full") return false;
  const byGroup = filter.minChangedAtByGroup;
  const bound = byGroup && group in byGroup ? byGroup[group] : filter.minChangedAtMs;
  return bound != null && changedAtMs < bound;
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
