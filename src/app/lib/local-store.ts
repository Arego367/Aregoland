/**
 * Ehrlich in den Browser-Speicher schreiben — die EINE Stelle, an der ein
 * abgelehnter Schreibvorgang bemerkt wird (Aufgaben 1381 und 1445).
 *
 * Anlass: `localStorage.setItem` steckte app-weit in `try { … } catch { }`,
 * und der Aufrufer lief danach weiter, als wäre geschrieben worden. Bei den
 * Momenten hieß das: der Moment war nirgends, die Meldung „Neuer Moment" ging
 * trotzdem raus, das Paket reiste an die eigenen Geräte — und weil der
 * Verteiler einen Eintrag, den er hier nicht wiederfindet, als GELÖSCHT liest,
 * nahm er ihn dem Schwestergerät wieder weg. Aus einem stillen `catch` wurde
 * eine Löschung auf allen Geräten.
 *
 * Drei Sachen macht diese Stelle, und die drei gehören zusammen:
 *
 * 1. **Sie gibt zurück, wo der Wert danach liegt.** Der Rückgabewert ist die
 *    einzige ehrliche Auskunft — ein Aufrufer, der ihn nicht liest, kann
 *    nichts behaupten, was er nicht weiß. Und er unterscheidet seit 1889x
 *    „nicht im Schlüssel-Speicher" von „nirgends" ({@link placeLocal}): wer
 *    beides in ein `false` wirft, sagt einem Menschen „nicht gespeichert",
 *    während sein Gerät den Wert längst führt.
 * 2. **Sie merkt sich, welcher Schlüssel gerade nicht schreibbar ist.** Das
 *    ist ein ZUSTAND, kein Ereignis: er gilt so lange, bis derselbe Schlüssel
 *    wieder durchgeht. Genau daran hängt die Status-Karte an der betroffenen
 *    Stelle (`0 App Module.md` 0.1.13), die stehen bleibt, bis es vorbei ist.
 * 3. **Sie legt das Abgelehnte auf ein Nachhol-Brett** ({@link readLocal},
 *    Aufgabe 1445). Nach **P16** gilt, was nicht abgelegt wurde, als nicht
 *    geschehen — es bleibt liegen und wird weiter versucht, statt still zu
 *    verschwinden. Eine Warteschlange, deren Eintrag am vollen Speicher
 *    scheitert, meldete bisher „leer" und damit „alles zugestellt". Das Brett
 *    hält den Stand, den der Speicher nicht annehmen wollte: `readLocal` gibt
 *    ihn zurück, jeder spätere gelungene Schreibvorgang versucht ihn erneut
 *    abzulegen — und seit 1445t übersteht er auch einen Neustart.
 *
 * **Nicht in den localStorage — der ist ja gerade das Problem.** Der Merker
 * lebt im Arbeitsspeicher und ist nach einem Neustart weg; ist es weiterhin
 * voll, hebt ihn der nächste abgelehnte Schreibvorgang von selbst wieder. Ein
 * Zustand, der sich nur beweisen lässt, indem man es noch einmal versucht,
 * gehört nicht aufbewahrt.
 *
 * **Das Brett dagegen überlebt den Neustart (1445t)** — es liegt zusätzlich in
 * IndexedDB, die weiter annimmt, während der Schlüssel-Speicher voll ist.
 * Vorher war es flüchtig, und daraus wurde ein stiller Verlust: Widerruf
 * eingereiht, Gerät voll, App neu gestartet, Widerruf weg. Beim Start liest
 * {@link restoreShelf} es einmal ein und versucht sofort, es richtig abzulegen.
 * Ein Nachhol-Brett ersetzt trotzdem keinen Platz auf dem Gerät — der Mensch
 * muss es SEHEN (`0 App Module.md` 0.1.13).
 *
 * **Warum eine eigene Datei und nicht zehn sorgfältige Aufrufer:** ein
 * `catch { }` ist zwei Zeichen breit und in 94 Stellen dieser App
 * unbeobachtet. Eine Bitte an den nächsten Bauenden wäre ein Schalter und kein
 * Schutz (**S12**); ein Griff, der ohne Prüfung des Ergebnisses gar nicht
 * sinnvoll benutzbar ist, ist einer.
 */

import { largeEntryKept, localStoreCost, onLargeTrouble } from "./vault/local-vault";

// ── Ein Schlüssel trägt seine Reichweite (1685) ─────────────────────────────

/**
 * Ein Speicher-SCHLÜSSEL — und den gibt es nur durch eine Deklaration, die sagt,
 * wie weit das Abgelegte reicht.
 *
 * **Anlass.** Seit 1662 kann eine Funktion, die den Geräte-Verteiler ANFASST,
 * die Frage „reist das auf meine anderen Geräte, oder bleibt es hier?" nicht
 * mehr offen lassen: `syncUpsert` nimmt nur noch eine Topf-Marke. Wer den
 * Verteiler gar nicht rief und still in seinen eigenen Speicher schrieb, kam an
 * allen drei Netzen vorbei. Gemessen blieben so Daten eines Menschen auf dem
 * Gerät liegen, auf dem sie entstanden — darunter Schutz-Schalter wie „nicht
 * auffindbar", die dadurch nur auf DEM Gerät galten, auf dem man sie umgelegt
 * hatte.
 *
 * **Die Tür sitzt hier, weil hier der Weg ist.** Ausserhalb dieser Datei
 * schreibt der Baum nicht in den Speicher (der Linter hält das, siehe
 * `eslint.config.js`). {@link writeLocal} nimmt darum keinen rohen Text mehr an,
 * sondern nur diese Marke, und eine Marke entsteht allein über
 * {@link localKey} / {@link localKeyFamily} — beide verlangen die ANTWORT. Wer
 * sie nicht gibt, übersetzt nicht (**S12**: unmöglich gemacht, nicht verboten).
 *
 * **Erzwungen wird die Antwort, nicht eine Richtung.** „Bleibt auf dem Gerät"
 * ist oft richtig — ein privater Schlüssel verlässt es nie (**S3**), eine
 * Warteschlange „was habe ich schon zugestellt" hat drüben nichts zu suchen.
 * Nur muss es dastehen, und zwar mit Grund.
 *
 * Die Marke IST der Text (`localKey("aregoland_x", …)` ist zur Laufzeit
 * `"aregoland_x"`) — lesen, löschen und vergleichen geht darum unverändert.
 * Gesperrt ist nur die Gegenrichtung: aus einem beliebigen Text wird keine Marke.
 */
declare const localKeyBrand: unique symbol;
export type LocalKey = string & { readonly [localKeyBrand]: true };

/**
 * Warum etwas auf DIESEM Gerät bleibt. Eine geschlossene Menge, damit die
 * Antwort vergleichbar ist; der Satz daneben ({@link LocalReach} `why`) sagt es
 * für den einzelnen Schlüssel.
 *
 * * `secret` — Schlüssel oder Geheimnis dieses Geräts (**S3**).
 * * `device` — beschreibt dieses Gerät: Sperre, Sitzung, Kennung, Netz, Akku,
 *   Rechte des Betriebssystems, was DIESES Gerät gesehen oder gerade offen hat.
 * * `transport` — Zustell-Buchhaltung: Warteschlangen, Zeiger „bis wohin schon
 *   abgeholt", Lebenszeichen. Jedes Gerät führt seine eigene.
 * * `cache` — Zwischenspeicher oder Abgeleitetes, das aus einer anderen Quelle
 *   neu entsteht.
 * * `marker` — ein Einmal-Merker (Umzug erledigt, Hinweis gezeigt).
 * * `diagnostics` — Messungen und Protokolle dieses Geräts.
 * * `unserved` — gehört einem MENSCHEN und sollte mit ihm reisen, aber kein
 *   gebauter Weg trägt es. Das ist keine Begründung, sondern ein benannter
 *   Befund: die Antwort ist ehrlich, statt eine Lücke als „bleibt hier" zu
 *   tarnen (**P14**). Welche Schlüssel so antworten dürfen, hält das Deploy-Gate
 *   fest (`tests/local-key-reach.smoke.mjs`) — die Liste darf schrumpfen, aber
 *   eine neue Funktion kann sich nicht still dazulegen.
 */
export type LocalStayReason = "secret" | "device" | "transport" | "cache" | "marker" | "diagnostics" | "unserved";

/**
 * Wie etwas auf die anderen eigenen Geräte kommt, wenn NICHT über einen Topf.
 *
 * * `space` — über den Haus-Abgleich (`SpaceSyncPayload`), der an jedes Gerät
 *   jedes Mitglieds geht, die eigenen eingeschlossen.
 * * `server` — der Server hält den Stand, jedes eigene Gerät holt ihn selbst.
 * * `guardian` — kommt vom Verwalter an jedes Gerät des Kindes.
 * * `sender` — ein Absender stellt es jedem meiner Geräte selbst zu.
 */
export type LocalCarriedVia = "space" | "server" | "guardian" | "sender";

/**
 * Die Antwort auf „reist das, oder bleibt es hier?".
 *
 * * `{ travels: "pot", pot }` — ein Topf am Geräte-Verteiler trägt es. `pot` ist
 *   der Topf-NAME (der Text aus `definePot`/`defineValuePot`), bewusst keine
 *   Marke: die Marken liegen in den `*-sync.ts`-Dateien, und ein Import dorthin
 *   bräuchte fast jede Feature-Datei im Kreis. Dass es den Topf gibt UND dass er
 *   angemeldet ist, prüft das Deploy-Gate (`tests/local-key-reach.smoke.mjs`) —
 *   dieselbe Naht wie bei 1662: deklarieren ist nicht anmelden.
 * * `{ travels: <Weg>, how }` — ein anderer gebauter Weg trägt es.
 * * `{ stays: <Grund>, why }` — es bleibt hier.
 */
export type LocalReach =
  | { readonly travels: "pot"; readonly pot: string }
  | { readonly travels: LocalCarriedVia; readonly how: string }
  | { readonly stays: LocalStayReason; readonly why: string };

/** Name bzw. Präfix → die deklarierte Reichweite (Auskunft, siehe {@link localKeyReach}). */
const declaredKeys = new Map<string, { reach: LocalReach; family: boolean }>();

function declare(name: string, reach: LocalReach, family: boolean): void {
  const before = declaredKeys.get(name);
  if (before && JSON.stringify(before.reach) !== JSON.stringify(reach)) {
    // Zwei Antworten auf dieselbe Frage — laut, nicht still die letzte nehmen.
    // Das Gate hält jeden Namen auf EINE Deklaration; das hier fängt, was an
    // ihm vorbeikommt (etwa ein zur Laufzeit gebauter Name).
    console.error(`[local-store] Schlüssel "${name}" ist zweimal mit verschiedener Reichweite deklariert.`);
  }
  declaredKeys.set(name, { reach, family });
}

/**
 * Einen Speicher-Schlüssel deklarieren — der einzige Weg zu einem
 * {@link LocalKey}, den {@link writeLocal} annimmt.
 */
export function localKey(name: string, reach: LocalReach): LocalKey {
  declare(name, reach, false);
  return name as LocalKey;
}

/**
 * Eine Schlüssel-FAMILIE deklarieren: ein Präfix, an das zur Laufzeit ein Teil
 * gehängt wird (`aregoland_pinboard_pending_<Raum>`). Die Antwort gilt für jedes
 * Mitglied; der zurückgegebene Griff baut den vollen Schlüssel.
 */
export function localKeyFamily(prefix: string, reach: LocalReach): (suffix: string) => LocalKey {
  declare(prefix, reach, true);
  return (suffix: string) => (prefix + suffix) as LocalKey;
}

/**
 * Einen VORHANDENEN Schlüssel umziehen, ohne ihn zu kennen.
 *
 * Für die wenigen Wege, die keinen eigenen Schlüssel haben, sondern fremde
 * unverändert zurücklegen: Wiederherstellen aus der Sicherung oder dem nativen
 * Spiegel, Umbenennen beim Start, das Weglegen eines Profils, das Aufheben
 * einzelner Werte über ein Löschen hinweg. Die Reichweite hat entschieden, wer
 * den Schlüssel ANGELEGT hat — hier wird nur zurückgelegt, was schon da war.
 *
 * **Das ist die eine Stelle, an der ein Text zur Marke wird**, und darum ist sie
 * kein Schalter, sondern hat einen Riegel: das Deploy-Gate lässt sie nur in den
 * Dateien zu, die dort mit Grund und einer Bauform-Bedingung stehen
 * (`tests/local-key-reach.smoke.mjs`). Eine Feature-Datei, die sie für einen
 * eigenen Schlüssel nimmt, macht das Gate rot.
 */
export function movedLocalKey(name: string): LocalKey {
  return name as LocalKey;
}

/**
 * Welche Reichweite ist für diesen Schlüssel deklariert? Sieht nur, was in
 * dieser Sitzung schon geladen wurde (Deklarationen stehen am Kopf ihrer
 * Datei, und die App lädt Bildschirme nach) — `null` heisst also „hier nicht
 * bekannt", nicht „nicht deklariert". Die harte Auskunft gibt das Gate.
 */
export function localKeyReach(name: string): LocalReach | null {
  const exact = declaredKeys.get(name);
  if (exact && !exact.family) return exact.reach;
  let best: { prefix: string; reach: LocalReach } | null = null;
  for (const [prefix, entry] of declaredKeys) {
    if (entry.family && name.startsWith(prefix) && (!best || prefix.length > best.prefix.length)) {
      best = { prefix, reach: entry.reach };
    }
  }
  return best?.reach ?? exact?.reach ?? null;
}

/** Der Speicher hat einen Schreibvorgang abgelehnt oder wieder angenommen. */
export const LOCAL_WRITE_EVENT = "aregoland-local-write-changed";

/**
 * Im Schlüssel-Speicher liegt jetzt etwas anderes als eben (1483).
 *
 * **Das ist ein ANDERES Ereignis als {@link LOCAL_WRITE_EVENT}, und der
 * Unterschied ist der ganze Punkt.** Jenes meldet einen ZUSTAND — wird gerade
 * abgelehnt oder wieder angenommen. Es schweigt bei einem ganz normalen
 * gelungenen Schreibvorgang, und genau das ist dort richtig: die Status-Karte
 * am vollen Speicher (`0 App Module.md` 0.1.13) steht an zwölf Stellen der App
 * und soll nicht bei jeder Ablage neu rechnen. Wer aber wissen will, wie VIEL
 * dort liegt, braucht das Gegenteil: jede Änderung am Inhalt, auch die
 * unauffällige.
 *
 * Anlass (1483, im echten Chromium gemessen): Die Speicher-Karte zählte beim
 * Aufklappen einmal ab und hing danach am Ablehnungs-Ereignis. Lief im
 * Hintergrund der Momente-Umzug (1461) — 5.141.497 Zeichen raus, 22.753
 * blieben —, sagte sie weiter „4.9 MB belegt", obwohl der Platz längst frei
 * war. Nichts war abgelehnt worden, also erfuhr sie nichts. Der Mensch, der
 * diese Karte aufmacht, ist der mit dem vollen Gerät; ihm eine Zahl von vorhin
 * zu zeigen, ist plausibel danebenliegen (**A17**).
 */
export const LOCAL_STORE_EVENT = "aregoland-local-store-changed";

/**
 * Warum nichts geschrieben wurde.
 *
 * * `full` — das Kontingent ist erschöpft (`QuotaExceededError`). Der Mensch
 *   kann das selbst auflösen: Platz schaffen.
 * * `blocked` — der Browser lässt uns überhaupt nicht schreiben (privates
 *   Fenster, gesperrter Seiten-Speicher). Da hilft kein Aufräumen.
 *
 * Der Unterschied zählt, weil die Absage sagen muss, WER sie auflösen kann
 * (**P14**) — ein „schaff Platz" an jemanden, dessen Browser gar nichts
 * speichert, schickt ihn ins Leere.
 */
export type LocalWriteFailure = "full" | "blocked";

/**
 * Schlüssel → der abgelehnte Versuch. Leer = alles schreibbar.
 *
 * `chars` ist die Größe, die nicht mehr hineinpasste. Sie steht hier, damit der
 * Merker wieder WEGGEHT: nimmt der Speicher später irgendwo ebenso viele Zeichen
 * an, beweist dieser Eintrag nichts mehr. Ohne das klebte er an einem Schlüssel,
 * den vielleicht nie wieder jemand schreibt (eine Leitungs-Outbox etwa) — und
 * die Status-Karte stünde nach dem Aufräumen weiter da (`0 App Module.md`
 * 0.1.13: sie bleibt, bis es WIRKLICH vorbei ist, nicht länger).
 */
const failing = new Map<string, { reason: LocalWriteFailure; chars: number }>();

/**
 * Nachhol-Brett: Schlüssel → der Stand, den der Speicher NICHT annahm.
 *
 * Gedeckelt, und zwar bewusst knapp: Was hier liegt, liegt im Arbeitsspeicher
 * eines Geräts, dessen Speicher gerade nicht mehr mitmacht. Die Warteschlangen,
 * um die es geht (Zustellungen, Freigaben, Widerrufe), sind kleine Listen aus
 * Kennungen und Zeitstempeln — die passen zigfach hinein. Ein einzelner Moment
 * mit Video (~4 Mio. Zeichen) passt mit Absicht NICHT: große Inhalte kürzen
 * ihren eigenen Bestand und sagen es (`moments.ts`, `chats.ts`), sie brauchen
 * kein Brett. Passt etwas nicht, steht der Merker genauso — nur eben ohne
 * zweiten Versuch, und {@link placeLocal} sagt dann `nowhere` statt `shelved`.
 */
const shelf = new Map<string, string>();
/**
 * 1885k — THE CEILING OF THE SHELF PER KEY, and it is exported because a
 * caller has to be able to STAY UNDER IT. A queue that keeps one key for many
 * entries grows past this number at some size, and past it the shelf catches
 * nothing any more ({@link placeLocal} answers `nowhere`, and the new entry is
 * really lost). Whoever has to reserve room for something inside such a key
 * asks here instead of writing 512 down again — two places for one number is
 * how `guardian-relay-crypto.ts` got its envelope limit wrong twice (**A22**).
 */
export const LOCAL_SHELF_MAX_CHARS = 512 * 1024;
const SHELF_MAX_CHARS = LOCAL_SHELF_MAX_CHARS;
const SHELF_TOTAL_CHARS = 2 * 1024 * 1024;
/**
 * 6916: keys whose refused stand is thrown away, never tried again. The
 * moments' feed: a refused moment is told to the person and not sent, a
 * received one gets no receipt and its sender sends it again — and its picture
 * is dropped at once. A stand laid down later brought back what was refused,
 * without its picture, and the resend then found it "already here".
 */
const NOT_SHELVED: ReadonlySet<string> = new Set(["aregoland_moments"]);

/**
 * Wie oft der Speicher bisher einen Schreibvorgang abgelehnt hat.
 *
 * Ein Zählerstand allein sagt nichts; interessant ist die DIFFERENZ um einen
 * Abschnitt herum. Damit lässt sich eine Frage beantworten, die man sonst nur
 * an jeder einzelnen Stelle beantworten könnte: „ist bei DIESEM Vorgang etwas
 * nicht in den Speicher gekommen?" Der Verteiler nutzt genau das
 * ({@link localWriteRejections} in `sync-engine.ts`): ein Topf, der eine
 * Fern-Änderung mit „übernommen" quittiert, während nebenher ein Schreibvorgang
 * abgelehnt wurde, hat sie eben NICHT übernommen — und darf sie nicht als
 * vorhanden verbuchen. Ein Topf muss dafür nichts von dieser Stelle wissen.
 */
let rejections = 0;
/** 3471: the cause of the latest refusal — read together with {@link localWriteRejections}. */
let lastRejection: LocalWriteFailure | null = null;

export function localWriteRejections(): number {
  return rejections;
}

/**
 * 3471: why the store refused its LATEST write (`null`: it never refused). For
 * a section that saw {@link localWriteRejections} move and has to say why —
 * {@link localWriteFailure} answers for whichever key still fails first, which
 * may be an older one with another cause.
 */
export function lastLocalWriteRejection(): LocalWriteFailure | null {
  return lastRejection;
}

/*
 * 7123: a chat text goes to the vault's large home, which answers after
 * `setItem` has returned. When neither home took it, that is the same refusal,
 * said later. Its size proves nothing about the small store, so no other
 * write's success ends it — only its own.
 */
onLargeTrouble((key, kept) => {
  if (kept) {
    if (failing.delete(key)) emit();
    return;
  }
  rejections += 1;
  lastRejection = "full";
  failing.set(key, { reason: "full", chars: Number.MAX_SAFE_INTEGER });
  emit();
});

function shelfChars(): number {
  let n = 0;
  for (const [key, value] of shelf) n += key.length + value.length;
  return n;
}

function emit(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(LOCAL_WRITE_EVENT)); } catch { /* kein window (Test/SSR) */ }
}

/** Läuft schon eine Meldung für diesen Durchgang? Dann keine zweite. */
let storeChangeAngemeldet = false;

/**
 * Melden, dass im Schlüssel-Speicher jetzt etwas anderes liegt — höchstens
 * EINMAL je Durchgang.
 *
 * **Warum das Zusammenfassen hierher gehört und nicht zum Zuhörer.** Wer dieses
 * Ereignis hört, will wissen, wie viel dort liegt — und das lässt sich nur
 * beantworten, indem man ALLE Schlüssel abläuft und jeden Wert liest
 * ({@link measureLocalStore}). Auf einem vollen Gerät ist das die teuerste
 * Lesung der App. Geschrieben wird aber schubweise: ein Verteiler-Lauf legt
 * Dutzende Schlüssel hintereinander ab, `writeLocalList` läuft in Schleifen.
 * Ein Ereignis je Ablage hieße Dutzende volle Durchläufe — die App würde beim
 * Zusehen hakelig (**P10**).
 *
 * Ein „bitte selbst drosseln" an den nächsten Zuhörer wäre ein Schalter und
 * kein Schutz (**S12**), und dieselbe Datei macht diese Unterscheidung schon
 * für den ehrlichen Rückgabewert. Also fasst die Quelle zusammen: alles, was in
 * EINEM Durchgang geschrieben wird, ergibt eine Meldung. Ein Mikrotask, kein
 * Zeitgeber — der Zuhörer erfährt es noch im selben Zug, nur eben einmal, und
 * ein Prüflauf muss auf keine Uhr warten.
 */
function emitStoreChange(): void {
  if (typeof window === "undefined") return;
  if (storeChangeAngemeldet) return;
  storeChangeAngemeldet = true;
  queueMicrotask(() => {
    // Die Anmeldung fällt VOR dem Melden, nicht danach — sonst verschluckte
    // dieser Durchgang jede Ablage, die ein Zuhörer währenddessen auslöst.
    // Und andersherum kann kein Zuhörer einen halben Stand sehen: dieser
    // Mikrotask läuft erst, wenn `writeLocal`/`dropLocal` ganz durch sind
    // (Merker, Brett, Nachzügler), nie mittendrin.
    storeChangeAngemeldet = false;
    try { window.dispatchEvent(new Event(LOCAL_STORE_EVENT)); } catch { /* kein window (Test/SSR) */ }
  });
}

/**
 * Ein volles Kontingent von einem gesperrten Speicher unterscheiden.
 *
 * Die Browser sind sich beim Namen nicht einig: Chromium wirft
 * `QuotaExceededError` (Code 22), Firefox `NS_ERROR_DOM_QUOTA_REACHED`
 * (Code 1014), ältere Safari-Stände `QUOTA_EXCEEDED_ERR`. Geprüft wird darum
 * breit — und im Zweifel gilt „voll": das ist der Fall, den der Mensch selbst
 * auflösen kann, und ein falsches „dein Browser speichert nicht" wäre die
 * unangenehmere Fehlauskunft.
 */
function classify(error: unknown): LocalWriteFailure {
  const name = (error as { name?: unknown })?.name;
  const code = (error as { code?: unknown })?.code;
  if (name === "SecurityError") return "blocked";
  if (code === 22 || code === 1014) return "full";
  if (typeof name === "string" && /quota/i.test(name)) return "full";
  return "full";
}

/** `currentLength` konnte nicht nachsehen (Speicher gesperrt oder nicht gefragt). */
const NICHT_ERMITTELT = -1;
/** Der Schlüssel liegt noch gar nicht da. */
const NICHT_VORHANDEN = -2;

/**
 * Wie viele Zeichen belegt dieser Schlüssel gerade im Browser-Speicher? Gezählt
 * in der abgelegten Form ({@link localStoreCost}, Geräte-Tresor 0.88) — daran
 * misst der Browser sein Kontingent, nicht am Klartext.
 */
function currentLength(key: string): number {
  try {
    const prev = localStorage.getItem(key);
    return prev === null ? NICHT_VORHANDEN : localStoreCost(key, prev);
  } catch {
    return NICHT_ERMITTELT;
  }
}

/**
 * Wie viel freien Platz beweist ein gelungener Schreibvorgang WIRKLICH? (1445ac)
 *
 * **Der Fehler, den das behebt.** Vorher galt: es gingen `chars` Zeichen durch,
 * also sind `chars` Zeichen frei — und jeder Merker bis zu dieser Größe wurde
 * gelöscht. Das stimmt nur beim Anlegen eines NEUEN Schlüssels. Wird ein
 * BESTEHENDER überschrieben, gibt der Browser den alten Wert im selben Zug
 * frei; nötig ist bloß die Differenz. Ein 200.000-Zeichen-Schlüssel, der mit
 * 200.000 Zeichen überschrieben wird, braucht **null** zusätzlichen Platz und
 * gelingt darum auch auf einem randvollen Gerät — und löschte dabei jeden
 * Merker bis 200.000 Zeichen, also praktisch alle.
 *
 * **Warum das ausgerechnet den Kinderschutz traf.** Die Bedingung hängt an der
 * Größe: je KLEINER der abgelehnte Schreibvorgang, desto leichter fiel sein
 * Merker. Klein sind genau die Warteschlangen — Zustellung ans Kind, Freigaben,
 * Kontakt-Widerruf. Ein Moment mit Foto (266.000 Zeichen) überstand es mühelos,
 * die Zustellung ans Kind (ein paar hundert Zeichen) fiel beim ersten
 * beliebigen Schreibvorgang. Und „ein beliebiger Schreibvorgang" heißt hier
 * wörtlich jede normale Handlung: die Abgleich-Historie ist ein bestehender,
 * großer Schlüssel und wird bei JEDER Änderung neu geschrieben (gemessen in
 * 1445ac: Zustellung scheitert → Hinweis steht → Nutzer ändert einen
 * Tagebuch-Eintrag → Hinweis app-weit weg, Speicher unverändert voll, Sendung
 * liegt noch da).
 *
 * **Im Zweifel nichts behaupten.** Ließ sich die alte Größe nicht ermitteln,
 * beweist der Erfolg hier gar nichts — dann bleibt der Merker lieber einmal zu
 * lang stehen, als dass der Hinweis zu früh verschwindet (**P16**: im Zweifel
 * bleibt der sichere Zustand). Weggehen kann der Merker trotzdem immer: über
 * einen gelungenen Schreibvorgang auf denselben Schlüssel, oder weil das
 * Nachhol-Brett den abgelehnten Stand erneut unterbringt ({@link retryShelf}) —
 * und DAS ist der eigentliche Beweis, denn dort wird die Sache wirklich noch
 * einmal versucht statt gerechnet.
 */
function provenFreeChars(key: string, value: string, vorherigeLaenge: number): number {
  if (vorherigeLaenge === NICHT_VORHANDEN) return localStoreCost(key, value);
  if (vorherigeLaenge === NICHT_ERMITTELT) return 0;
  return Math.max(0, localStoreCost(key, value) - vorherigeLaenge);
}

/**
 * Wo der Wert nach dem Schreibvorgang WIRKLICH liegt (1889x).
 *
 * * `stored` — im Schlüssel-Speicher. Überlebt alles.
 * * `shelved` — der Speicher hat abgelehnt, das Nachhol-Brett hat aufgefangen.
 *   {@link readLocal} gibt den Wert zurück, {@link listLocalKeys} sieht seinen
 *   Schlüssel, der Geräte-Abgleich liest denselben Stand, der Neustart
 *   übersteht ihn ({@link restoreShelf}), und der nächste freie Platz legt ihn
 *   wirklich ab. Das Gerät hat den Wert also übernommen — nur eben nicht dort,
 *   wo er hingehört. Dass es eng ist, sagt der Mensch-sichtbare Zustand
 *   ({@link localWriteFailure}, `0 App Module.md` 0.1.13), nicht diese Auskunft.
 * * `nowhere` — abgelehnt UND nicht aufs Brett gekommen (zu groß, oder das
 *   Brett ist voll). Unter dem Schlüssel steht der bisherige Stand unverändert
 *   weiter da.
 */
export type LocalPlacement = "stored" | "shelved" | "nowhere";

/**
 * Schreiben und sagen, WO der Wert danach liegt — die vollständige Auskunft.
 *
 * **Warum es diese Auskunft gibt (1889x).** {@link writeLocal} beantwortet mit
 * einem einzigen `false` zwei verschiedene Fragen: „nicht im Schlüssel-Speicher"
 * und „nirgends". Für **P16** zählt nur die zweite — was als geschehen gilt,
 * entscheidet sich daran, ob der Wert noch da ist, nicht daran, in welchem
 * Speicher. Gemessen im Taschengeld (1889x): der Speicher lehnte die
 * Einstellung ab, das Brett fing sie auf, das Gerät des Verwalters zeigte den
 * neuen Betrag — und die App sagte ihm „nicht gespeichert" und verschickte
 * nichts, also bekam das Kind ihn nie.
 *
 * **Warum das die Wurzel trägt und nicht der Aufrufer.** Nur hier ist beides
 * bekannt: dass der Speicher abgelehnt hat UND ob das Brett aufgefangen hat
 * ({@link shelve} war bis 1889x `void` — die ehrliche Antwort war gar nicht
 * verfügbar, egal wie sorgfältig ein Aufrufer las).
 *
 * **Warum die WAHL trotzdem beim Aufrufer bleibt.** Ob ein Wert auf dem Brett
 * als vorhanden gilt, hängt daran, wie DIESER Wert gelesen wird. Wer über
 * {@link readLocal} liest — Warteschlangen, Kassenbücher, Einstellungen —, für
 * den ist `shelved` vorhanden. Eine ERLAUBNIS dagegen liest bewusst am Brett
 * vorbei, direkt am `localStorage` (1409z: Anker-Satz, Konto-Geräte-Liste): ein
 * Satz, den der Speicher nicht angenommen hat, darf nichts freischalten. Für
 * die ist `shelved` so gut wie `nowhere`. Ebenso der Chat-Verlauf
 * (`saveHistory`, 3546f): eine Nachricht nur auf dem Brett ist 'unsaved' —
 * keine Quittung, der Absender sendet nach —, auch wenn `loadHistory` sie
 * schon zeigt. Gewollt, kein Fehler. Ein einziger Rückgabewert kann das
 * nicht für alle entscheiden — darum sagt die Wurzel den Zustand und nicht das
 * Urteil (**P16**: im Zweifel bleibt der sichere Zustand).
 */
export function placeLocal(key: LocalKey, value: string): LocalPlacement {
  const chars = localStoreCost(key, value);
  // Wie groß liegt der Schlüssel JETZT da? Nur nötig, wenn überhaupt ein Merker
  // steht — sonst kostete dieses Lesen bei jedem Schreibvorgang Zeit für nichts
  // (und bei den großen Töpfen wäre das eine Kopie pro Schreibvorgang).
  const vorherigeLaenge = failing.size > 0 ? currentLength(key) : NICHT_ERMITTELT;
  try {
    localStorage.setItem(key, value);
    // Es liegt jetzt etwas anderes da — wer die Belegung anzeigt, muss das
    // erfahren, auch wenn nichts abgelehnt wurde (1483).
    emitStoreChange();
    if (shelf.delete(key)) forgetShelf(key);
    // Der eigene Schlüssel ist direkt bewiesen: DIESER Schreibvorgang ging ja
    // durch. Für alle anderen Merker zählt nur, wie viel Platz dieser Erfolg
    // WIRKLICH beweist — siehe `provenFreeChars`.
    const bewiesen = provenFreeChars(key, value, vorherigeLaenge);
    // 7123: a chat text neither home took is proven by its own write's end only.
    let changed = largeEntryKept(key) && failing.delete(key);
    for (const [other, tried] of failing) {
      if (tried.chars <= bewiesen) { failing.delete(other); changed = true; }
    }
    // Es ging wieder etwas hinein — also die Nachzügler noch einmal versuchen.
    if (retryShelf()) changed = true;
    if (changed) emit();
    return "stored";
  } catch (error) {
    rejections += 1;
    const reason = classify(error);
    lastRejection = reason;
    const before = failing.get(key);
    failing.set(key, { reason, chars });
    const aufgefangen = shelve(key, value);
    if (before?.reason !== reason) emit();
    return aufgefangen ? "shelved" : "nowhere";
  }
}

/**
 * Schreiben und zurückgeben, ob es im SCHLÜSSEL-SPEICHER liegt.
 *
 * **`false` heißt nicht „nirgends"** (1889x). Lehnt der Speicher ab, fängt das
 * Nachhol-Brett den Stand auf; hier steht trotzdem `false`, weil das die enge
 * Frage ist. Wer daraus ein „nicht gespeichert" für einen Menschen macht oder
 * entscheidet, ob eine Sache als geschehen gilt, fragt {@link placeLocal} —
 * dort sind „liegt auf dem Brett" und „liegt nirgends" zwei Antworten.
 */
export function writeLocal(key: LocalKey, value: string): boolean {
  return placeLocal(key, value) === "stored";
}

/**
 * Im Hintergrund ablegen — ohne Merker, ohne Brett, ohne Zähler.
 *
 * Für Zwischenspeicher und Hintergrund-Marker, deren Verlust wirklich folgenlos
 * ist (ein Wetter-Abruf, eine Aufräum-Marke, eine Takt-Uhr). Sie dürfen den
 * Zähler {@link localWriteRejections} nicht bewegen: an ihm hängt der Riegel
 * des Daten-Verteilers („ist bei DIESEM Vorgang etwas nicht in den Speicher
 * gekommen?", `0 App Module.md` 0.48), und ein nebenher hereinkommender Abruf
 * würde einen laufenden Abgleich verfälschen.
 *
 * Bis 1685 riefen diese Stellen `localStorage.setItem` darum selbst auf und
 * standen als Ausnahme im Linter — damit schrieben sie an der Speicher-Tür
 * vorbei, ohne ihre Reichweite zu sagen. Jetzt gehen sie durch dieselbe Tür,
 * nur mit dem stillen Verhalten, das sie brauchen. Rückgabe wie
 * {@link writeLocal}.
 */
export function writeLocalBackground(key: LocalKey, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Einen abgelehnten Stand aufs Brett legen, solange der Deckel es hergibt.
 * `true` = das Brett hat ihn, er ist also über {@link readLocal} weiter da;
 * `false` = er ist nirgends (1889x).
 */
function shelve(key: string, value: string): boolean {
  shelf.delete(key); // der neue Stand ersetzt den alten — auch beim Messen
  if (NOT_SHELVED.has(key)) return false;
  if (key.length + value.length > SHELF_MAX_CHARS) { forgetShelf(key); return false; }
  if (shelfChars() + key.length + value.length > SHELF_TOTAL_CHARS) { forgetShelf(key); return false; }
  shelf.set(key, value);
  // Und auf die Platte, damit ein Neustart ihn nicht verschluckt (1445t).
  persistShelf(key, value);
  return true;
}

/**
 * Die Nachzügler noch einmal ablegen. Läuft nach jedem gelungenen Schreibvorgang
 * — der ist der einzige Beleg dafür, dass wieder Platz da ist. Meldet, ob
 * dadurch ein Merker wegfiel.
 */
function retryShelf(): boolean {
  if (!shelf.size) return false;
  let changed = false;
  for (const [key, value] of [...shelf]) {
    try {
      localStorage.setItem(key, value);
      // Ein Nachzügler ist untergekommen — auch das ändert die Belegung, und
      // zwar OHNE dass ein Merker fallen muss (der Rückgabewert unten meldet
      // nur Letzteres). Darum hier und nicht beim Aufrufer (1483).
      emitStoreChange();
      shelf.delete(key);
      forgetShelf(key);
      if (failing.delete(key)) changed = true;
    } catch {
      break; // immer noch voll — die restlichen sparen wir uns
    }
  }
  return changed;
}

/**
 * Lesen — und dabei sehen, was der Speicher nicht annehmen wollte.
 *
 * Das Gegenstück zu {@link writeLocal}: liegt für den Schlüssel ein abgelehnter
 * Stand auf dem Nachhol-Brett, ist DAS der Stand, den die App gemeint hat. Wer
 * hier liest statt direkt am `localStorage`, meldet eine Warteschlange nicht als
 * „leer", nur weil das Einreihen scheiterte (**P16**).
 *
 * `null` heißt: unter diesem Schlüssel liegt nichts (auch nicht auf dem Brett).
 */
export function readLocal(key: string): string | null {
  const shelved = shelf.get(key);
  if (shelved !== undefined) return shelved;
  try { return localStorage.getItem(key); } catch { return null; }
}

/**
 * 3796: holds the key store itself exactly `value` under `key` — so a write of
 * it would change nothing? Never while a stand for the key lies on the
 * Nachhol-Brett (then the store holds an older one, or none) or a refusal of
 * it stands.
 */
export function storedUnchanged(key: LocalKey, value: string): boolean {
  if (shelf.has(key) || failing.has(key)) return false;
  try { return localStorage.getItem(key) === value; } catch { return false; }
}

/**
 * Eine Liste ablegen — leer heißt, der Schlüssel kommt weg (das ist überall in
 * der App das Muster für „nichts mehr offen"). Rückgabe wie {@link writeLocal}.
 */
export function writeLocalList(key: LocalKey, items: readonly unknown[]): boolean {
  return placeLocalList(key, items) === "stored";
}

/** Eine Liste ablegen und sagen, WO sie liegt — Rückgabe wie {@link placeLocal}. */
export function placeLocalList(key: LocalKey, items: readonly unknown[]): LocalPlacement {
  if (!items.length) { dropLocal(key); return "stored"; }
  return placeLocal(key, JSON.stringify(items));
}

/**
 * Alle Schlüssel einer Familie — inklusive derer, die nur auf dem Nachhol-Brett
 * liegen. Die Raum-Warteschlangen legen je Raum EINEN Schlüssel an
 * (`aregoland_pinboard_pending_<Raum>`) und fragen beim Zustellen ab, welche
 * Räume überhaupt etwas offen haben. Wer dafür nur den `localStorage` abläuft,
 * übersieht genau den Raum, dessen Einreihen am vollen Speicher scheiterte —
 * und stellt ihm nie wieder etwas zu.
 */
/**
 * Alle Namen im Schlüssel-Speicher, als Momentaufnahme — sicher auch dann, wenn
 * der Aufrufer beim Durchlaufen Schlüssel entfernt.
 *
 * Über `key(i)` bis `length`, nie über `Object.keys(localStorage)`: das liest am
 * Geräte-Tresor vorbei die versiegelten Rohnamen (`0 App Module.md` 0.88), und
 * der Linter lässt es darum nicht zu. Anders als {@link listLocalKeys} ohne das
 * Nachhol-Brett — genau das, was vorher `Object.keys` lieferte.
 */
export function localStorageKeys(): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key !== null) out.push(key);
    }
  } catch {
    // Speicher gesperrt — dann liegt dort auch nichts.
  }
  return out;
}

export function listLocalKeys(prefix: string): string[] {
  const keys = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) keys.add(key);
    }
  } catch { /* Speicher gesperrt */ }
  for (const key of shelf.keys()) if (key.startsWith(prefix)) keys.add(key);
  return [...keys];
}

/**
 * Eine Liste lesen, die über {@link writeLocalList} abgelegt wurde. Alles, was
 * kein Array ist (kaputter Stand, fremder Schreiber), zählt als leer.
 */
export function readLocalList<T>(key: string): T[] {
  try {
    const raw = readLocal(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * Schlüssel wegnehmen. Löschen macht Platz statt ihn zu verbrauchen und geht
 * darum auch bei vollem Speicher — es hebt den Merker für diesen Schlüssel
 * gleich mit auf.
 */
export function dropLocal(key: string): void {
  try {
    // Ob wirklich etwas wegging, sagt die Anzahl der Schlüssel — das ist die
    // einzige Auskunft, die nichts kostet. Ein `getItem` zum Nachsehen kopierte
    // den ganzen Wert, und das ausgerechnet bei den grossen Töpfen (1483).
    const vorher = localStorage.length;
    localStorage.removeItem(key);
    if (localStorage.length !== vorher) emitStoreChange();
  } catch { /* Speicher gesperrt */ }
  if (shelf.delete(key)) forgetShelf(key);
  let changed = failing.delete(key);
  // Wegnehmen schafft Platz — der beste Moment für die Nachzügler.
  if (retryShelf()) changed = true;
  if (changed) emit();
}

/**
 * Wird gerade einer dieser Schlüssel abgewiesen? Ein Eintrag zählt, wenn er
 * genau passt ODER mit dem übergebenen Anfang beginnt — so deckt ein einziger
 * Aufruf auch eine Schlüssel-Familie ab (`aregoland_moments_pending_<Raum>`).
 * Ohne Argument: irgendetwas in der App.
 */
export function localWriteFailure(...keysOrPrefixes: string[]): LocalWriteFailure | null {
  if (!failing.size) return null;
  if (!keysOrPrefixes.length) return failing.values().next().value?.reason ?? null;
  for (const [key, tried] of failing) {
    if (keysOrPrefixes.some((k) => key === k || key.startsWith(k))) return tried.reason;
  }
  return null;
}

/** Auf Änderungen am Schreib-Zustand hören (für die Status-Karte). */
export function subscribeLocalWrite(fn: () => void): () => void {
  window.addEventListener(LOCAL_WRITE_EVENT, fn);
  return () => window.removeEventListener(LOCAL_WRITE_EVENT, fn);
}

/**
 * Auf Änderungen am INHALT hören — für jeden, der zeigt, wie viel dort liegt
 * ({@link LOCAL_STORE_EVENT}, 1483). Zusammengefasst auf eine Meldung je
 * Durchgang; wer hier zuhört, muss nicht selbst drosseln.
 *
 * Nicht zu verwechseln mit {@link subscribeLocalWrite}: Wer den ZUSTAND
 * anzeigt („kommt gerade nichts an"), hört dort; wer die MENGE anzeigt, hier.
 * Wessen Anzeige von beidem abhängt — die Speicher-Karte zeigt die Belegung
 * UND ob es gerade voll ist —, hört auf beide.
 */
export function subscribeLocalStore(fn: () => void): () => void {
  window.addEventListener(LOCAL_STORE_EVENT, fn);
  return () => window.removeEventListener(LOCAL_STORE_EVENT, fn);
}

// ── Das Nachhol-Brett über den Neustart (1445t) ─────────────────────────────
//
// Bis 1445t lag das Brett NUR im Arbeitsspeicher, und das war ausdrücklich als
// Grenze benannt: nach einem Neustart war es weg. Der Tester hat durchgespielt,
// was daraus folgt — Verwalter widerruft eine Freigabe, Gerät voll, App neu
// gestartet, Widerruf weg. Kein einzelner Schritt darin behauptet etwas
// Falsches (die Warteschlange meldet danach ehrlich „leer"), zusammen ist es
// trotzdem ein stiller Verlust. Bei Kinderschutz reicht ein Hinweis nicht, wenn
// der Verlust VERMEIDBAR ist (**R1**, **R2**, **P1**; **G1**).
//
// Und vermeidbar ist er: IndexedDB nimmt weiter an, während der Schlüssel-
// Speicher schon voll ist — in 1445b und in der Gegenprobe gemessen (1 MB ging
// problemlos durch). Genau dann, wenn das Brett gebraucht wird, ist der andere
// Speicher da.
//
// **Der Lese-Weg bleibt synchron.** `hasGuardianDeliveries()` und
// `list…PendingRooms()` geben synchron Auskunft; ein asynchrones Lesen mitten im
// Betrieb würde jeden Aufrufer umbauen. Darum: beim Start EINMAL einlesen
// ({@link restoreShelf}), danach lebt das Brett wie bisher im Arbeitsspeicher.

const SHELF_DB = "aregoland-local-shelf";
const SHELF_STORE = "shelf";

let shelfDb: Promise<IDBDatabase> | null = null;

function openShelfDb(): Promise<IDBDatabase> {
  if (shelfDb) return shelfDb;
  shelfDb = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(SHELF_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SHELF_STORE)) db.createObjectStore(SHELF_STORE);
      };
      req.onsuccess = () => {
        // 4483: closed by the browser (storage cleared, disk error) — opened anew next time.
        req.result.onclose = () => { if (shelfDb === opening) shelfDb = null; };
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
  const opening = shelfDb;
  // 4483: a failed open is not kept either.
  shelfDb.catch(() => { if (shelfDb === opening) shelfDb = null; });
  return shelfDb;
}

/**
 * Die Schreibvorgänge aufs Brett laufen der REIHE nach.
 *
 * `shelve()` und `dropLocal()` sind synchron, das Ablegen in IndexedDB ist es
 * nicht. Ohne diese Kette könnte ein „weg damit" vor dem zugehörigen „leg hin"
 * landen — und der Eintrag stünde nach dem Neustart wieder da, obwohl er
 * längst zugestellt ist. Die Reihenfolge ist hier die ganze Richtigkeit.
 */
let shelfWrites: Promise<unknown> = Promise.resolve();

/**
 * 4617: the shelf on disk is SEALED. What lands here is a value the key store
 * refused — it can be the whole house-chat history or a 1:1 chat, i.e. message
 * text. The key store seals every value (the device vault, 0.88); IndexedDB
 * does not, so a plain copy here lay open next to it. Each value is sealed with
 * the device's at-rest key (`media-at-rest.ts`, the same key as the chat
 * media), bound to its key name; a value that cannot be sealed is NOT written
 * plain — it stays on the shelf in memory only, as before 1445t.
 */
function shelfAad(key: string): string {
  return `local-shelf:${key}`;
}

/**
 * The sealing comes in on first use, not at load: this file is in the public
 * page's bundle (`public.html`), which never shelves anything and must not
 * carry the at-rest crypto (`aregoland-public-bundle-guard`).
 */
function atRest(): Promise<typeof import("./media-at-rest")> {
  return import("./media-at-rest");
}

function queueShelfWrite(prepare: () => Promise<((store: IDBObjectStore) => void) | null>): void {
  if (typeof indexedDB === "undefined") return;
  shelfWrites = shelfWrites
    .then(async () => {
      // The database first: where there is none, nothing is sealed either.
      // Then the seal, which is async and must finish BEFORE the transaction
      // opens (a transaction commits by itself once its task ends).
      const db = await openShelfDb();
      const fn = await prepare().catch(() => null);
      if (!fn) return;
      await new Promise<void>((resolve) => {
        const tx = db.transaction(SHELF_STORE, "readwrite");
        fn(tx.objectStore(SHELF_STORE));
        tx.oncomplete = () => resolve();
        // Auch im Fehlerfall weiterlaufen: das Brett im Arbeitsspeicher gilt
        // ohnehin, die Platte ist nur die Absicherung über den Neustart.
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    })
    .catch(() => { /* kein IndexedDB (SSR/privates Fenster) — dann eben nur im Speicher */ });
}

/**
 * Settles once every shelf write queued so far is on disk (or given up) —
 * for check runs that restart the page right after (`tests/shelf-restart`).
 */
export function shelfWritesSettled(): Promise<void> {
  return shelfWrites.then(() => undefined, () => undefined);
}

function persistShelf(key: string, value: string): void {
  queueShelfWrite(async () => {
    const sealed = await (await atRest()).sealText(value, shelfAad(key));
    return (store) => { store.put(sealed, key); };
  });
}

function forgetShelf(key: string): void {
  queueShelfWrite(async () => (store) => { store.delete(key); });
}

/**
 * Das Brett vom letzten Mal einlesen — einmal beim Start, vor allem, was
 * Warteschlangen liest.
 *
 * Danach wird sofort versucht, die Nachzügler richtig abzulegen: seit dem
 * letzten Lauf kann Platz frei geworden sein. Was durchgeht, verlässt das Brett
 * (und die Platte) — was nicht, bleibt liegen und wird weiter versucht
 * (**P16**). Dass hier zurückgeschrieben wird, löst nebenbei die Frage, ob ein
 * alter Brett-Stand einen neueren echten Wert verdecken könnte: entweder er
 * geht durch (dann ist er der echte Wert), oder es ist weiterhin voll — und
 * dann hat auch niemand sonst etwas hineinschreiben können.
 */
export async function restoreShelf(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openShelfDb();
    const stored = await new Promise<{ key: string; value: unknown }[]>((resolve) => {
      const out: { key: string; value: unknown }[] = [];
      const tx = db.transaction(SHELF_STORE, "readonly");
      const req = tx.objectStore(SHELF_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) { resolve(out); return; }
        if (typeof cursor.key === "string") out.push({ key: cursor.key, value: cursor.value });
        cursor.continue();
      };
      req.onerror = () => resolve(out);
      tx.onabort = () => resolve(out);
    });
    // 4617: open the sealed entries. One that does not open (another key, moved
    // under another name) is gone for good and leaves the disk; a plain one
    // from before 4617 is taken once and written back sealed.
    const loaded: { key: string; value: string }[] = [];
    if (!stored.length) return;
    const { isSealedBytes, openText } = await atRest();
    for (const { key, value } of stored) {
      if (isSealedBytes(value)) {
        try { loaded.push({ key, value: await openText(value, shelfAad(key)) }); }
        catch { forgetShelf(key); }
      } else if (typeof value === "string") {
        loaded.push({ key, value });
        persistShelf(key, value);
      } else {
        forgetShelf(key);
      }
    }
    if (!loaded.length) return;
    // Nur auflegen, was noch in den Deckel passt — und nichts überschreiben, was
    // in diesem Lauf schon abgelehnt wurde (das ist der neuere Stand).
    for (const { key, value } of loaded) {
      if (shelf.has(key)) continue;
      if (NOT_SHELVED.has(key)) { forgetShelf(key); continue; } // from before 6916
      if (key.length + value.length > SHELF_MAX_CHARS) { forgetShelf(key); continue; }
      if (shelfChars() + key.length + value.length > SHELF_TOTAL_CHARS) break;
      shelf.set(key, value);
    }
    // Jetzt gleich versuchen — vielleicht ist wieder Platz.
    retryShelf();
    emit();
  } catch {
    /* kein IndexedDB — das Brett bleibt eben flüchtig wie vor 1445t */
  }
}

/** Ein Schlüssel und wie viel Platz er belegt. */
export interface LocalStoreEntry {
  key: string;
  /** Größe in UTF-16-Einheiten (Schlüssel + Wert). */
  chars: number;
}

/**
 * Was WIRKLICH im Schlüssel-Speicher liegt — gezählt, nicht geschätzt (1445r).
 *
 * **Warum es diese Funktion gibt.** `navigator.storage.estimate()` zählt den
 * `localStorage` GAR NICHT mit. In 1445b gemessen: `usage` blieb bei 0, während
 * 4 MiB darin lagen; in der Gegenprobe meldete es 243.568 Bytes bei 5,2 Mio.
 * Zeichen. Die Speicher-Seite sagte darum „0 B belegt von 480 MB", während
 * nichts mehr hineinging — die eine Seite der App, die aktiv falsch informierte.
 * Ein Ja der App muss wahr sein (**P16**), also wird hier abgezählt.
 *
 * **Die Einheit ist die, gegen die der Browser selbst misst.** Gezählt werden
 * UTF-16-Einheiten von Schlüssel und Wert — und zwar so, wie sie im Browser-
 * Speicher LIEGEN: versiegelt durch den Geräte-Tresor ({@link localStoreCost},
 * `0 App Module.md` 0.88), nicht der Klartext, den die App sieht. Der Deckel wurde in echtem Chromium
 * zu 5.242.132 solcher Einheiten ausgemessen (1445b) bzw. 5.226.000 (1445n) —
 * also rund 5 MiB, gerechnet in genau dieser Einheit. Wer stattdessen die Bytes
 * einer UTF-8-Kodierung zählte, bekäme eine Zahl, die zu keinem Deckel passt.
 *
 * **Es wird kein Deckel zurückgegeben**, und das ist Absicht: wie viel
 * hineinpasst, sagt kein Browser an, und es ist je Browser verschieden. Eine
 * Prozentzahl gegen einen geratenen Deckel wäre geraten (**A17**). Ob es voll
 * IST, weiß die App aus etwas Gemessenem — einem abgelehnten Schreibvorgang
 * ({@link localWriteFailure}).
 */
export function measureLocalStore(): { chars: number; entries: LocalStoreEntry[] } {
  const entries: LocalStoreEntry[] = [];
  let chars = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key === null) continue;
      const value = localStorage.getItem(key) ?? "";
      const size = localStoreCost(key, value);
      chars += size;
      entries.push({ key, chars: size });
    }
  } catch {
    // Speicher gesperrt (privates Fenster) — dann liegt dort auch nichts.
    return { chars: 0, entries: [] };
  }
  entries.sort((a, b) => b.chars - a.chars);
  return { chars, entries };
}

/** Nur für Prüfläufe: den Merker zurücksetzen. */
export function resetLocalWriteState(): void {
  const had = failing.size > 0;
  failing.clear();
  shelf.clear();
  // Auch die Platte, sonst schleppt der nächste Prüflauf das Brett des letzten mit.
  queueShelfWrite(async () => (store) => { store.clear(); });
  if (had) emit();
}
