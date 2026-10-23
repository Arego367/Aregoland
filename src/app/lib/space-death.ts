/**
 * Aregoland — Haus-Tod: die vom Gründer unterschriebene Todesnachricht (Card 6.87).
 *
 * PROBLEM: Löschte der Gründer sein Haus, starb es nur auf SEINEM Gerät
 * (`handleDeleteSpace`: lokal wegräumen + Verzeichnis-Eintrag abmelden). Jedes
 * Mitglied behielt seine Kopie und konnte darin weiter chatten, anrufen, syncen,
 * Leute aufnehmen — das Haus lief ohne seinen Gründer weiter. Grundsatz P11 sagt
 * das Gegenteil: Hausrecht hat der Gründer. Schließt er sein Haus, ist es zu.
 *
 * VERFAHREN — kein zweites Signatur-Verfahren, sondern dasselbe eine Ebene
 * weiter: die Konto-Schlüssel-Kette aus 834 (`verifyAccountKeyChain`), wie sie
 * schon der Rollen-/Gründer-Nachweis (6.76) und die Rechte-Matrix (6.79)
 * benutzen. Die Arego-ID IST der SHA-256-Fingerabdruck des öffentlichen
 * Schlüssels, `founder_id` bindet also selbst-zertifizierend an einen Schlüssel:
 * jedes Gerät prüft die Todesnachricht allein gegen den ihm lokal bekannten
 * Gründer — ohne Verzeichnis, ohne Server, ohne dass der Gründer online ist.
 *
 * NUR DER GRÜNDER — anders als bei Rollen und Rechte-Matrix gibt es hier KEINEN
 * Vollmacht-Pfad. Eine Vollmacht deckt Vergaben ab, die der Gründer ohnehin
 * jederzeit selbst zurücknehmen kann; das Ende des Hauses kann er nicht
 * zurücknehmen. Wer Rollen verwalten darf, darf darum nicht das Haus schließen
 * (P11: Hausrecht hat der Gründer, nicht seine Verwalter).
 *
 * FAIL-CLOSED an drei Stellen:
 *  - Ohne gültige Unterschrift des Gründers GENAU DIESES Hauses ist eine
 *    Todesnachricht kein Tod ({@link verifySpaceDeath}). Unsigniert, fremd
 *    signiert, für ein anderes Haus, vom abgelösten Gründer nach einer Übergabe —
 *    alles wird verworfen.
 *  - Kennt das Gerät das Haus gar nicht, gibt es nichts zu töten: dann fehlt der
 *    lokal vertraute Gründer, gegen den zu prüfen wäre, und die Nachricht fällt
 *    durch. Ein Fremder kann so keine Todesnachrichten für Häuser pflanzen, in
 *    denen er nichts zu suchen hat.
 *  - Scheitert das Unterschreiben auf dem Gründer-Gerät, wird NICHT gelöscht
 *    (Aufrufer-Seite, `handleDeleteSpace`) — genauso wie die manuelle
 *    Gründer-Übergabe abbricht, wenn sie nicht unterschrieben werden kann. Ein
 *    Tod, der nur lokal gilt, ist genau der Zustand, den dieses Modul abschafft.
 *
 * NICHT ÜBER DEN SERVER (S11). Es gibt keinen Endpoint, kein Feld und keinen
 * Verzeichnis-Zustand, mit dem sich ein Haus töten ließe — der Tod ist allein
 * diese unterschriebene Aussage, und sie reist P2P (`space-death-sync.ts`).
 * Hätten wir einen Server-Hebel, könnten wir jedes beliebige Haus abschalten;
 * genau den darf es nicht geben. Der bloße Verzeichnis-Abgang
 * (`DELETE /spaces/<id>`, 30-Tage-Inaktivität) bleibt, was er war: das Haus ist
 * dann nicht mehr auffindbar, lebt P2P aber weiter.
 *
 * WAS AUF DEN GERÄTEN LIEGT, BLEIBT LIEGEN. Der Tod nimmt dem Haus jede
 * Funktion, räumt aber kein fremdes Gerät auf: Verlauf, Beiträge und Dateien
 * bleiben lesbar stehen, bis das Mitglied sie selbst löscht. Wir moderieren
 * nicht und wir putzen nicht hinterher (P11).
 *
 * Der TRANSPORT (senden/empfangen/weitertragen) liegt bewusst nebenan in
 * `space-death-sync.ts` — dieses Modul darf `spaces-api.ts` nicht importieren
 * (das importiert seinerseits den Toten-Merker für seine Sende-Sperre, sonst
 * entstünde ein Import-Ring).
 */

import { hausDeviceId, hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import type { SpaceMemberDevices } from "@/app/lib/spaces-domain";

import { placeLocal, readLocal, localKey, type LocalPlacement } from "@/app/lib/local-store";
import { founderSiblingPersona } from "@/app/lib/founder-signing";

/** localStorage-Schlüssel des Toten-Buchs (Haus-ID → Todesnachweis). */
export const SPACE_DEATHS_KEY = localKey("aregoland_space_deaths", {
  travels: "space",
  how: "Die unterschriebene Todesnachricht eines Hauses reist im Haus-Abgleich.",
});

/** Custom-Event: ein Haus ist gestorben (UI/Listener hängen sich hier ein). */
export const SPACE_DIED_EVENT = "aregoland-space-died";

/**
 * 2096 (card 0.1.90): the death book changed: an acknowledgement came in, the
 * teardown went through, a row was hidden. The founder's list keeps a row for a
 * close that is not over yet, and that row has to go the moment it is.
 */
export const SPACE_DEATHS_CHANGED_EVENT = "aregoland-space-deaths-changed";

/**
 * Vom GRÜNDER unterschriebene Todesnachricht eines Hauses. Selbst-tragend: jeder
 * Empfänger prüft sie eigenständig gegen den ihm lokal bekannten `founderId`.
 *
 * Kein Ablauf und kein Widerruf — ein Haus wird nicht wieder lebendig. Es gibt
 * darum auch keinen LWW-Anker: `died_at` ist reine Chronik (wann der Gründer
 * geschlossen hat), keine Reihenfolge-Entscheidung.
 */
export interface SpaceDeath {
  v: 1;
  space_id: string;
  /** Der Gründer, der geschlossen hat — der Autoritäts-Anker der Prüfung. */
  founder_id: string;
  /** Zeitpunkt der Schließung (ms). Steht im Signier-String, also unverbiegbar. */
  died_at: number;
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
}

/**
 * Kanonischer Signier-String. Eigenes Präfix (`space-death`) — verschieden von
 * allen anderen Nachweisen derselben Kette (`space-role-grant`,
 * `space-founder-transfer`, `space-role-delegation`, `space-role-matrix`, …),
 * damit keine echte Unterschrift aus einem anderen Verfahren als Todesnachricht
 * umgedeutet werden kann (Cross-Protocol-Schutz).
 */
export function spaceDeathCanonical(
  d: Pick<SpaceDeath, "space_id" | "founder_id" | "died_at">,
): string {
  return `space-death|${d.space_id}|${d.founder_id}|${d.died_at}`;
}

/**
 * Gründer-Pfad: unterschreibt „Haus S ist geschlossen". `allowTouch` ist hier
 * IMMER angebracht — das Löschen ist eine bewusste, mehrstufig bestätigte
 * Bedien-Aktion, der einmalige Beglaubigungs-Touch auf einem Fingerabdruck-Konto
 * passt genau dorthin.
 *
 * Liefert null, wenn nicht unterschrieben werden kann (kein Konto-Schlüssel,
 * kein Zertifikat, Touch abgebrochen). Der Aufrufer löscht dann NICHT.
 *
 * 3305: FROM THE FOUNDER'S OTHER DEVICE. The founder is a person, not the one
 * device that made the house: a PC linked to the same account shows the
 * founder's controls, and closing has to work there too. That device signs
 * with the account key it shares with the founder device, and it carries the
 * founder device's own link to that key — the device key and certificate from
 * the account-signed device proof in the roster (`founderDevices`, 1221k).
 * The proof is then the same as if the founder device had signed: `founder_id`
 * stays the founder, and {@link verifySpaceDeath} needs no second path. Only a
 * device the proof lists may do this, and only while the proof names the
 * account key this device holds now; otherwise null, the caller does not close.
 */
export async function createSpaceDeath(args: {
  spaceId: string;
  allowTouch?: boolean;
  now?: number;
  /** The founder of the space, as the local space record knows it. */
  founderId?: string;
  /** The founder member's device proof; needed when this device is not `founderId`. */
  founderDevices?: SpaceMemberDevices;
}): Promise<SpaceDeath | null> {
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  if (!args.spaceId) return null;
  const founderId = args.founderId ?? identity.deviceId;
  const onFounderDevice = founderId === identity.deviceId;
  // 3510aw: the same check every founder record now reads (founder-signing.ts).
  const viaSibling = onFounderDevice ? null : founderSiblingPersona(args.spaceId, founderId, args.founderDevices);
  if (!onFounderDevice && !viaSibling) return null;
  const cert = onFounderDevice
    ? await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? true }, identity.deviceId)
    : viaSibling!.accountKeyCert;
  if (!cert) return null;
  const base = {
    space_id: args.spaceId,
    founder_id: founderId,
    died_at: typeof args.now === "number" ? args.now : Date.now(),
  };
  const account_signature = await signWithAccountKey(spaceDeathCanonical(base), identity.deviceId);
  if (!account_signature) return null;
  const death: SpaceDeath = {
    v: 1,
    ...base,
    founder_identity_public_key_jwk: onFounderDevice ? identity.publicKeyJwk : viaSibling!.identityPublicKeyJwk,
    founder_account_key_jwk: accountKeyJwk,
    founder_account_key_cert: cert,
    account_signature,
  };
  // From the other device the parts come from two places; the members accept
  // only what checks, so this device checks it before anything goes out.
  if (!onFounderDevice && !(await verifySpaceDeath(death, { spaceId: args.spaceId, founderId }))) return null;
  return death;
}

/**
 * Empfänger-Prüfung gegen das ERWARTETE Haus und den lokal vertrauten Gründer.
 * `expected.founderId` ist immer der Gründer aus dem eigenen Haus-Stand — nie
 * einer, der mit der Nachricht mitreist. Ein leerer/fehlender erwarteter Gründer
 * lässt die Prüfung fail-closed durchfallen (wir kennen das Haus nicht).
 */
export async function verifySpaceDeath(
  death: SpaceDeath | null | undefined,
  expected: { spaceId: string; founderId: string | undefined },
): Promise<boolean> {
  const d = death;
  if (!d || d.v !== 1) return false;
  if (!expected.spaceId || !expected.founderId) return false;
  if (d.space_id !== expected.spaceId) return false;
  if (d.founder_id !== expected.founderId) return false;
  if (typeof d.died_at !== "number" || !Number.isFinite(d.died_at)) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: d.founder_id,
    identityPublicKeyJwk: d.founder_identity_public_key_jwk,
    accountKeyJwk: d.founder_account_key_jwk,
    accountKeyCert: d.founder_account_key_cert,
    payload: spaceDeathCanonical(d),
    accountSignature: d.account_signature,
  });
}

// ── Das Toten-Buch (lokal) ────────────────────────────────────────────────────

/** Ein Eintrag im Toten-Buch: der Nachweis + ob wir ihn schon weitergetragen haben. */
interface DeathRecord {
  death: SpaceDeath;
  /** ISO-Stempel des einmaligen Weitertragens an die anderen Mitglieder. */
  forwardedAt?: string;
  /**
   * 1213 — DIE ZUSTELL-OUTBOX: wem wir den Tod noch schulden. Geräte-IDs der
   * Mitglieder, von denen noch keine Empfangs-Quittung da ist.
   *
   * Warum es sie geben MUSS: der Server hält keinen Offline-Puffer (379a,
   * „Empfänger offline heißt: Sender hält lokal und versucht später erneut").
   * Wer gerade nicht verbunden ist, bekommt vom `POST /space-sync` nur einen
   * inhaltsleeren Weck-Ruf — die Nachricht selbst ist weg. Ohne diese Liste war
   * der Tod also ein einziger Zuruf in die Sekunde des Löschens: wer da nicht
   * online war, erfuhr es nie, und der Gründer merkte davon nichts (der
   * Rückgabewert wurde weggeworfen, der Weitertrage-Merker VOR dem Senden
   * gesetzt). Genau dieser Zustand ist Deckblatt 1213.
   *
   * Die Liste leert sich NUR gegen die Quittung des Empfängers
   * (`space-death-ack`) — nicht gegen ein „der Server hat's angenommen" und
   * nicht gegen „an einen offenen Socket übergeben". Beides sagt nichts darüber,
   * ob der Tod im Buch der Gegenseite steht: ein Umschlag, den der Empfänger
   * nicht aufbekommt (Sitzung neu aufgesetzt), wäre sonst still verbucht.
   *
   * Kein Ablauf und kein Deckel — dieselbe Haltung wie bei der Verwalter→Kind-
   * Outbox (483h): die Zustellung kommt an, sobald sich beide Geräte einmal
   * gleichzeitig sehen, und sei es Monate später. Ein Ablauf wäre nichts als
   * eine Frist, nach der ein geschlossenes Haus bei jemandem weiterlebt.
   */
  pending?: string[];
  /**
   * 2096 — THE SERVER TEARDOWN IS HELD TOO. Only on the founder's device: set
   * when it closes, cleared once the server has confirmed the teardown or does
   * not know the space (any more).
   *
   * Why it matters for the member who never gets the death: the teardown
   * removes the founder anchor and the published member list, and with them
   * `space-meta:`, `space-chat:` and the call line shut for everybody (1535). A
   * member the death cannot reach still ends up in the SAFE state: the space
   * stands still at their end. `purgeSpaceOnServer` was sent only once,
   * though, and its answer was discarded. A founder who closed while offline
   * left the server holding a live space, and the members who never heard went
   * on chatting in it. That is the freer state, and the death was meant to
   * prevent exactly that.
   */
  purgePending?: true;
  /**
   * 2096 (card 0.1.90): what the founder's list needs to keep the row of a
   * close that is not over there yet. The local clearing takes the space
   * record, so the name is kept here, and only the name. The picture is the
   * initials circle out of it. `listIndex` is where the tile stood in the
   * founder's own order, so the row stays at its spot. Set only on the
   * founder's device, at the close.
   */
  closedName?: string;
  listIndex?: number;
  /**
   * 3305: this device made the close. The founder's other device signs in the
   * founder's name (`founder_id` is not its own id), so the row needs its own
   * mark of where the close was made.
   */
  closedHere?: true;
  /** „Aus meiner Liste entfernen": hides the row. Outbox and teardown keep running. */
  hidden?: true;
}

/**
 * Das gelesene Buch. Neben den heilen Einträgen hält es fest, was sich NICHT
 * lesen ließ — beides gehört zum Tod-Merker:
 *  - `broken`: Zeilen unter einer Haus-ID, die keinen gültigen Eintrag ergeben.
 *    Das Buch schreibt nur dieses Modul; eine kaputte Zeile ist also ein
 *    beschädigter Tod, kein fremder Einfall. Sie bleibt beim Speichern
 *    unverändert stehen, und ihr Haus gilt als tot (fail-closed).
 *  - `damaged`: ganze Bücher, die sich gar nicht lesen ließen (kaputtes JSON).
 *    Sie werden unter {@link DAMAGED_FIELD} mitgeschrieben statt beim nächsten
 *    Speichern still überschrieben, und jedes Haus, dessen ID darin vorkommt,
 *    gilt als tot. Ein Tod, der ohne Nachweis verschwindet, öffnete die Sperre
 *    wieder — genau das darf ein Lesefehler nicht.
 */
interface DeathBook {
  records: Record<string, DeathRecord>;
  broken: Record<string, unknown>;
  damaged: string[];
}

/** Reservierter Schlüssel im Buch für unlesbare Vorgänger-Stände (keine Haus-ID). */
const DAMAGED_FIELD = "__damaged";

/**
 * Lese-Zwischenspeicher. {@link isSpaceDead} liegt auf JEDEM ausgehenden
 * Haus-Paket (`sendSpaceSync`) und auf jedem Empfang — es darf darum nicht bei
 * jedem Aufruf JSON parsen. Zwischengespeichert wird gegen den ROHEN String aus
 * der Ablage: ändert ihn ein anderer Tab, fällt der Vergleich auf und wir
 * parsen neu. Gelesen wird über `readLocal` — liegt der Stand wegen vollen
 * Speichers nur auf dem Nachhol-Brett, ist DAS das Buch (P16).
 */
let cacheRaw: string | null = null;
let cacheBook: DeathBook = { records: {}, broken: {}, damaged: [] };

function isDeathShape(value: unknown): value is SpaceDeath {
  const d = value as SpaceDeath | null;
  return !!d
    && typeof d === "object"
    && d.v === 1
    && typeof d.space_id === "string" && !!d.space_id
    && typeof d.founder_id === "string" && !!d.founder_id
    && typeof d.died_at === "number" && Number.isFinite(d.died_at)
    && typeof d.account_signature === "string" && !!d.account_signature;
}

function parseBook(raw: string | null): DeathBook {
  const book: DeathBook = { records: {}, broken: {}, damaged: [] };
  if (!raw) return book;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    book.damaged.push(raw);
    return book;
  }
  for (const [spaceId, rec] of Object.entries(parsed as Record<string, unknown>)) {
    if (!spaceId) continue;
    if (spaceId === DAMAGED_FIELD) {
      if (Array.isArray(rec)) {
        for (const d of rec) if (typeof d === "string" && d) book.damaged.push(d);
      }
      continue;
    }
    const r = rec as DeathRecord | null;
    if (!r || typeof r !== "object" || !isDeathShape(r.death) || r.death.space_id !== spaceId) {
      book.broken[spaceId] = rec;
      continue;
    }
    // 1213: Die Outbox muss durch diese Reinigung MIT durch — sie wird hier
    // sonst bei jedem Lesen still weggeputzt (die Reinigung baut den Eintrag
    // neu auf, statt ihn durchzureichen), und die Zustellung endete wieder
    // mit dem Neustart der App.
    const pending = Array.isArray(r.pending)
      ? [...new Set(r.pending.filter((id): id is string => typeof id === "string" && !!id))]
      : [];
    book.records[spaceId] = {
      death: r.death,
      ...(typeof r.forwardedAt === "string" ? { forwardedAt: r.forwardedAt } : {}),
      ...(pending.length ? { pending } : {}),
      // 2096: the same trap as the outbox above: whatever this rebuild
      // leaves out is gone at the next start.
      ...(r.purgePending === true ? { purgePending: true as const } : {}),
      ...(typeof r.closedName === "string" && r.closedName.trim()
        ? { closedName: r.closedName.trim().slice(0, 200) } : {}),
      ...(Number.isInteger(r.listIndex) && (r.listIndex as number) >= 0
        ? { listIndex: r.listIndex } : {}),
      ...(r.closedHere === true ? { closedHere: true as const } : {}),
      ...(r.hidden === true ? { hidden: true as const } : {}),
    };
  }
  return book;
}

function loadBook(): DeathBook {
  const raw = readLocal(SPACE_DEATHS_KEY);
  if (raw === cacheRaw) return cacheBook;
  const book = parseBook(raw);
  cacheRaw = raw;
  cacheBook = book;
  return book;
}

/** Das ganze Toten-Buch (Haus-ID → heiler Eintrag). */
function loadRecords(): Record<string, DeathRecord> {
  return loadBook().records;
}

/**
 * Speichert die heilen Einträge — und schreibt kaputte Zeilen und unlesbare
 * Vorgänger unverändert mit, damit ein Lesefehler keinen Tod löscht. Liefert,
 * WO der Stand liegt: `nowhere` heißt, er ist verloren (auch nicht auf dem
 * Nachhol-Brett), und der Aufrufer darf nicht so tun, als wäre er gespeichert.
 */
function saveRecords(records: Record<string, DeathRecord>): LocalPlacement {
  const { broken, damaged } = loadBook();
  const out: Record<string, unknown> = {};
  for (const [id, rec] of Object.entries(broken)) if (!records[id]) out[id] = rec;
  Object.assign(out, records);
  if (damaged.length) out[DAMAGED_FIELD] = damaged;
  const raw = JSON.stringify(out);
  const placement = placeLocal(SPACE_DEATHS_KEY, raw);
  if (placement !== "nowhere") {
    const healed = Object.fromEntries(Object.entries(broken).filter(([id]) => !records[id]));
    cacheRaw = raw;
    cacheBook = { records, broken: healed, damaged };
  }
  try {
    window.dispatchEvent(new CustomEvent(SPACE_DEATHS_CHANGED_EVENT));
  } catch { /* no window (test/worker) */ }
  return placement;
}

/**
 * Ist dieses Haus tot? DIE eine Frage, an der alle Sperren hängen — Senden,
 * Empfangen, Chat, Anruf, Beitritt, Oberfläche. Synchron und billig (s.o.).
 */
export function isSpaceDead(spaceId: string | undefined | null): boolean {
  if (!spaceId) return false;
  const book = loadBook();
  if (book.records[spaceId]) return true;
  // Fail-closed: eine beschädigte Zeile oder ein unlesbares Buch, in dem dieses
  // Haus vorkommt, heißt „tot" — nicht „lebt".
  if (Object.prototype.hasOwnProperty.call(book.broken, spaceId)) return true;
  if (book.damaged.length) {
    const needle = JSON.stringify(spaceId);
    return book.damaged.some((d) => d.includes(needle));
  }
  return false;
}

/** 3505: every death this device holds a proof of (for the own devices' pot). */
export function listSpaceDeaths(): SpaceDeath[] {
  return Object.values(loadRecords()).map((r) => r.death).filter((d): d is SpaceDeath => !!d);
}

/** Der Todesnachweis eines Hauses (zum Weiterreichen), oder null. */
export function getSpaceDeath(spaceId: string | undefined | null): SpaceDeath | null {
  if (!spaceId) return null;
  return loadRecords()[spaceId]?.death ?? null;
}

/**
 * Trägt einen GEPRÜFTEN Nachweis ein. Idempotent: ein zweiter Nachweis für
 * dasselbe Haus ändert nichts — ein Haus stirbt einmal, und der zuerst
 * eingetragene Nachweis bleibt der maßgebliche (sonst könnte ein später
 * eingespielter, ebenfalls echter Nachweis den Weitertrage-Merker
 * zurücksetzen und bei jedem Start eine neue Runde auslösen).
 *
 * Liefert true, wenn das Haus JETZT neu gestorben ist (der Aufrufer schaltet
 * dann ab und trägt weiter), false, wenn es schon im Buch stand — oder wenn der
 * Eintrag NIRGENDS abgelegt werden konnte (Speicher voll, auch das
 * Nachhol-Brett): dann ist kein Tod verbucht, es feuert kein Ereignis, und der
 * Empfangs-Pfad quittiert nicht (der Absender wiederholt). Wer selbst schließt,
 * prüft danach {@link isSpaceDead}.
 *
 * NICHT gedeckelt, mit Absicht: ein Eintrag entsteht nur für ein Haus, das
 * dieses Gerät kennt, und nur mit der echten Unterschrift von dessen Gründer.
 * Es gibt also keinen Weg, das Buch von außen zu fluten — ein Deckel wäre
 * stattdessen ein Hebel, einen echten Tod wieder herauszudrängen.
 */
export function recordSpaceDeath(death: SpaceDeath): boolean {
  if (!isDeathShape(death)) return false;
  const records = loadRecords();
  if (records[death.space_id]) return false;
  if (saveRecords({ ...records, [death.space_id]: { death } }) === "nowhere") return false;
  try {
    window.dispatchEvent(new CustomEvent(SPACE_DIED_EVENT, { detail: { spaceId: death.space_id } }));
  } catch { /* kein window (Test/Worker) */ }
  return true;
}

/**
 * Steht das Weitertragen an? Jedes Gerät trägt einen frisch gelernten Tod GENAU
 * EINMAL an die übrigen Mitglieder weiter (epidemisch) — der Merker liegt
 * dauerhaft im Buch, damit nicht jeder App-Start eine neue Runde auslöst.
 */
export function needsDeathForward(spaceId: string): boolean {
  const rec = loadRecords()[spaceId];
  return !!rec && !rec.forwardedAt;
}

/** Merkt, dass wir diesen Tod weitergetragen haben. */
export function markDeathForwarded(spaceId: string, nowIso?: string): void {
  const records = loadRecords();
  const rec = records[spaceId];
  if (!rec || rec.forwardedAt) return;
  saveRecords({ ...records, [spaceId]: { ...rec, forwardedAt: nowIso ?? new Date().toISOString() } });
}

// ── Die Zustell-Outbox (1213) ─────────────────────────────────────────────────
//
// `forwardedAt` beantwortet „haben wir unsere Runde angestoßen?" — genau einmal
// pro Gerät. Die Outbox darunter beantwortet die andere Frage: „ist sie auch
// angekommen?". Beides muss getrennt bleiben: das Anstoßen darf sich nicht
// wiederholen (sonst startet jeder App-Start eine neue Verteil-Runde), das
// Zustellen dagegen MUSS sich wiederholen, bis es geklappt hat.

/**
 * Nimmt Empfänger in die Outbox auf (Vereinigung mit dem, was schon offen ist).
 *
 * Nur für ein Haus, das im Buch steht: die Outbox ohne Nachweis wäre eine Liste
 * von Geräte-IDs ohne etwas zu senden. Sich selbst und den Systemeintrag lassen
 * wir gar nicht erst hinein.
 */
export function setDeathPending(spaceId: string, recipients: readonly string[]): void {
  if (!spaceId || !recipients.length) return;
  const records = loadRecords();
  const rec = records[spaceId];
  if (!rec) return;
  const next = new Set(rec.pending ?? []);
  for (const id of recipients) {
    if (typeof id !== "string" || !id || id === "aregoland") continue;
    next.add(id);
  }
  if (next.size === (rec.pending?.length ?? 0)) return;
  saveRecords({ ...records, [spaceId]: { ...rec, pending: [...next] } });
}

/** Wem wir den Tod dieses Hauses noch schulden. */
export function getDeathPending(spaceId: string | undefined | null): string[] {
  if (!spaceId) return [];
  return [...(loadRecords()[spaceId]?.pending ?? [])];
}

/**
 * Streicht Empfänger aus der Outbox — aufgerufen ausschließlich mit einer
 * eingegangenen Empfangs-Quittung (`space-death-ack`), deren Absender der
 * libsignal-Umschlag beglaubigt hat. Nie mit einer selbst behaupteten ID (S17).
 */
export function clearDeathPending(spaceId: string, recipients: readonly string[]): void {
  if (!spaceId || !recipients.length) return;
  const records = loadRecords();
  const rec = records[spaceId];
  if (!rec?.pending?.length) return;
  const gone = new Set(recipients);
  const left = rec.pending.filter((id) => !gone.has(id));
  if (left.length === rec.pending.length) return;
  const { pending: _drop, ...rest } = rec;
  saveRecords({ ...records, [spaceId]: left.length ? { ...rest, pending: left } : rest });
}

/** Alle offenen Zustellungen — die Arbeitsliste des Wiederhol-Takts. */
export function pendingDeathDeliveries(): { spaceId: string; death: SpaceDeath; pending: string[] }[] {
  const out: { spaceId: string; death: SpaceDeath; pending: string[] }[] = [];
  for (const [spaceId, rec] of Object.entries(loadRecords())) {
    if (rec.pending?.length) out.push({ spaceId, death: rec.death, pending: [...rec.pending] });
  }
  return out;
}

/**
 * Liegt überhaupt etwas an? Der Wiederhol-Takt fragt das bei jedem Tick — die
 * Antwort kostet einen Blick ins zwischengespeicherte Buch, keinen Verkehr.
 */
export function hasPendingSpaceDeaths(): boolean {
  for (const rec of Object.values(loadRecords())) {
    if (rec.pending?.length) return true;
  }
  return false;
}

// ── The held server teardown (2096) ───────────────────────────────────────────

/** Marks the teardown of a space this device closed as still owed to the server. */
export function setPurgePending(spaceId: string): void {
  const records = loadRecords();
  const rec = records[spaceId];
  if (!rec || rec.purgePending) return;
  saveRecords({ ...records, [spaceId]: { ...rec, purgePending: true } });
}

/** The server confirmed, or the trying ended: nothing more is owed. */
export function clearPurgePending(spaceId: string): void {
  const records = loadRecords();
  const rec = records[spaceId];
  if (!rec?.purgePending) return;
  const { purgePending: _drop, ...rest } = rec;
  saveRecords({ ...records, [spaceId]: rest });
}

/** Spaces whose teardown the server has not confirmed yet: the tick's work list. */
export function pendingSpacePurges(): string[] {
  return Object.entries(loadRecords())
    .filter(([, rec]) => rec.purgePending === true)
    .map(([spaceId]) => spaceId);
}

/** Is anything owed to the server? One look into the cached book, no traffic. */
export function hasPendingSpacePurges(): boolean {
  return Object.values(loadRecords()).some((rec) => rec.purgePending === true);
}

// ── The founder's row for a close that is not over yet (2096, card 0.1.90) ────

/** Keeps name and list position of a space this device just closed. */
export function rememberClosedSpace(spaceId: string, name: string, listIndex: number): void {
  const records = loadRecords();
  const rec = records[spaceId];
  if (!rec) return;
  const next: DeathRecord = { ...rec, closedHere: true };
  if (name.trim()) next.closedName = name.trim().slice(0, 200);
  if (Number.isInteger(listIndex) && listIndex >= 0) next.listIndex = listIndex;
  saveRecords({ ...records, [spaceId]: next });
}

/** 3305: was the close of this space made on this device? */
export function isClosedHere(spaceId: string): boolean {
  return loadRecords()[spaceId]?.closedHere === true;
}

/** Hides the row. Stops nothing: the outbox and the owed teardown go on. */
export function hideClosingSpace(spaceId: string): void {
  const records = loadRecords();
  const rec = records[spaceId];
  if (!rec || rec.hidden) return;
  saveRecords({ ...records, [spaceId]: { ...rec, hidden: true } });
}

export interface ClosingSpace {
  spaceId: string;
  /** `null` for a close made before the name was kept. */
  name: string | null;
  listIndex: number | null;
  /** Some member has not acknowledged yet. The count is deliberately not here (0.1.90, P9). */
  delivering: boolean;
  teardownOwed: boolean;
}

/**
 * The spaces THIS device closed whose close is not over there yet: a member is
 * still in the outbox, or the server teardown is still owed. A row goes by
 * itself once both are done. Hidden rows are left out.
 */
export function closingSpaces(myDeviceId: string | undefined | null): ClosingSpace[] {
  if (!myDeviceId) return [];
  const out: ClosingSpace[] = [];
  for (const [spaceId, rec] of Object.entries(loadRecords())) {
    // 3301 (H1): the founder as this Haus knew me (a profile, or the main identity).
    if ((rec.death.founder_id !== (hausDeviceId(spaceId) ?? myDeviceId) && !rec.closedHere) || rec.hidden) continue;
    const delivering = !!rec.pending?.length;
    const teardownOwed = rec.purgePending === true;
    if (!delivering && !teardownOwed) continue;
    out.push({
      spaceId,
      name: rec.closedName ?? null,
      listIndex: rec.listIndex ?? null,
      delivering,
      teardownOwed,
    });
  }
  return out;
}
