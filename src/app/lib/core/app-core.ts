/**
 * The app model in the core (N2, 3642n; card 0.134 „The app model on the
 * web"). One `AppCore` per page, made at boot before the app's own code loads
 * (`main.tsx`), so every module adapter can ask it synchronously — the same
 * contract the native apps get: `read(card)` is everything a card's screens
 * show, `act(card, action)` is one thing a person does, and a change notice
 * names the card that changed.
 *
 * The core's store is the web's own store door (`local-store.ts`): what the
 * core writes goes through the same reach check, sealing and refusal
 * bookkeeping as every other write here. Only names the generated door list
 * declares can reach it — the core has no other keys (0.134 „The doors as
 * types").
 */
import type { CardsModule } from '@/app/lib/core/cards-core';
import { loadCore, type CoreModule } from '@/app/lib/core';
import { dropLocal, listLocalKeys, movedLocalKey, readLocal, writeLocal } from '@/app/lib/local-store';
// The test world on the web IS the dev host (its own origin, its own store);
// not through testmode/test-world.ts, which the store bundle must not carry.
import { isPlaygroundHost } from '@/app/lib/playground-host';
import { mayReloadForCoreTrap, takeCoreTrapReload } from '@/app/lib/chunk-reload-guard';

/** The module cards (card numbers of `Doku/`), as the core numbers them. */
export const CoreCard = {
  App: 0,
  Account: 2,
  Dashboard: 3,
  People: 4,
  Day: 5,
  House: 6,
  World: 7,
  Discover: 8,
  Money: 9,
  Cloud: 10,
  Circle: 11,
  Diary: 12,
  Passwords: 13,
  Cooking: 14,
} as const;
export type CoreCard = (typeof CoreCard)[keyof typeof CoreCard];

/** A rule of the card said no; `rule` names it, the UI says its own sentence. */
export class CoreRefused extends Error {
  constructor(readonly rule: string) {
    super(`refused: ${rule}`);
    this.name = 'CoreRefused';
  }
}

/**
 * 3642by (card 0.134.5): the card lives in the cards module, which is not
 * there yet — it loads right after the first paint. Callers answer as if the
 * gate were closed and the value unknown (never open, never a wrong number);
 * screens of those cards await {@link whenCards} in their chunk loader.
 */
export class CoreNotReady extends Error {
  constructor(readonly card: CoreCard) {
    super(`core: card ${card} lives in the cards module, which is still loading`);
    this.name = 'CoreNotReady';
  }
}

type AppCoreHandle = InstanceType<CoreModule['AppCore']>;

/**
 * The cards in the cards module (card 0.134.5). A card moves into the start
 * module only by a decision there (the start budget, check-core-wasm.mjs).
 */
export const CARDS_MODULE_CARDS: ReadonlySet<CoreCard> = new Set<CoreCard>([CoreCard.Discover, CoreCard.Money, CoreCard.Cooking, CoreCard.Diary, CoreCard.Account, CoreCard.World, CoreCard.Circle, CoreCard.Passwords, CoreCard.Cloud, CoreCard.Day]);

/** Card 0's parts that live in the cards module (named by their key). */
const CARDS_MODULE_APP_PARTS: ReadonlySet<string> = new Set<string>(['reports', 'dataExport']);

/**
 * Card 2's parts that live in the START module (card 0.134.5, 3642 card 2
 * part 2): the identity is read at boot and by the first screen, the
 * child-link code by the scanner synchronously (3906b), the own device roster
 * by every gate on an own device's frame (3906c), the contacts' rosters by
 * every fan-out to a contact's devices (3906p), the account key by every
 * pairing payload and device list it signs (3906e), its succession graph by
 * the person index and every received device list (3906ae), its certificate by
 * every pairing payload and every received device list and house proof (3995a),
 * the founder rules by the receivers and the house screen (3995b), the
 * account secret by the device sync and the cloud keys when they start, its
 * rotation by the device list, the proof fingerprint by the pairing payload
 * and the suspension check, the whoami readers by the inbox listener and the
 * ended-account screen (all 3996a), what a received device roster proves
 * (6296: device-roster-share.ts and roster-attestation.ts ask it), the sync
 * records by the device sync at boot
 * and the deletion notes every received record asks (3996b); the child's
 * calendar on the guardian's terms (4456c: the receivers hold an invitation
 * and file a proposal from the start on).
 * Card 2's other parts (and its read model) are in the cards module.
 */
const START_MODULE_ACCOUNT_PARTS: ReadonlySet<string> = new Set<string>(['identity', 'childLink', 'roster', 'rosters', 'accountKey', 'lineage', 'cert', 'founder', 'secret', 'rotation', 'proofFp', 'truth', 'sync', 'guardianLock', 'guardianApply', 'guardianAdmission', 'guardianDelivery', 'guardianOutbox', 'guardianRelay', 'guardianMirror', 'guardianNotes', 'childConsent', 'childLinkPending', 'childAccount', 'childAliases', 'guardianAudit', 'auditNotes', 'guardianState', 'childCalendar', 'deviceHold', 'familyRound', 'contactGrants', 'parentInbox', 'deviceNotes', 'sealKeys', 'identityPlaces', 'identityRegistry', 'identityJoin', 'profileMerge', 'profiles', 'pay', 'proofState', 'softBlocks', 'fskActions', 'restore', 'alIdForced', 'legacy', 'rosterTrust']);

/**
 * Card 11's parts that live in the START module (3893a): the groups, read by
 * the receivers, the call gate and the sync pot from the start on; beside them
 * (3893b) the family points ledger (its pot and receiver run from the start)
 * and the old family group's move (runs at start); the house timetable (4003),
 * read synchronously by the house's full sync and feature check
 * (`spaces-domain.ts`); the area switches (4005: the receivers, the group
 * packets' meta, a group's teardown and move and the sync pot ask them from
 * the start on); the receipt queues' rules (4001: the receipt handler, the
 * start sweep and every flush ask them from the start on); the round rules
 * (4456b: the group window builds its rows synchronously, the test device's
 * scenario asks without waiting). Card 11's other
 * parts (and its read model) are in the cards module.
 */
const START_MODULE_CIRCLE_PARTS: ReadonlySet<string> = new Set<string>(['groups', 'rewards', 'familyMove', 'timetable', 'school', 'areaSwitches', 'receipts', 'attachmentHead', 'round']);

function namesPart(payload: unknown, parts: ReadonlySet<string>): boolean {
  return !!payload && typeof payload === 'object' && Object.keys(payload).some((k) => parts.has(k));
}

function inCardsModule(card: CoreCard, payload?: unknown): boolean {
  if (card === CoreCard.Account) return !namesPart(payload, START_MODULE_ACCOUNT_PARTS);
  if (card === CoreCard.Circle) return !namesPart(payload, START_MODULE_CIRCLE_PARTS);
  if (CARDS_MODULE_CARDS.has(card)) return true;
  return card === CoreCard.App && namesPart(payload, CARDS_MODULE_APP_PARTS);
}

let core: AppCoreHandle | null = null;
let cardsCore: AppCoreHandle | null = null;
let cardsStarting: Promise<void> | null = null;
let starting: Promise<void> | null = null;
const listeners = new Map<CoreCard, Set<() => void>>();
const due = new Set<CoreCard>();

/**
 * 4226: per name the last text a stamp was asked for, and its number. The
 * same text (the vault hands out the very same string, so `===` is cheap)
 * keeps its number; any other text — whoever wrote it — gets a new one. The
 * core then copies a large value only when it changed: the deletion notes
 * (~250 k characters on the kind2 PC) were copied 1,971 times in the first
 * minute after an update, once per incoming record.
 */
const stamps = new Map<string, { text: string | null; n: number }>();
let stampCount = 0;

function stampOf(name: string, text: string | null = readLocal(name)): number {
  const seen = stamps.get(name);
  if (seen && seen.text === text) return seen.n;
  stampCount += 1;
  stamps.set(name, { text, n: stampCount });
  return stampCount;
}

/** The web's store door, as the core calls it. */
const storeDoor = {
  get: (name: string): string | null => readLocal(name),
  stamp: (name: string): number => stampOf(name),
  // What the store really holds — without the shelf of refused writes, which
  // a permission must never open on (card 2 2.5.1b).
  committed: (name: string): string | null => {
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  // movedLocalKey: the core holds only declared names (its keys are generated
  // from the same list), so this never invents a reach.
  put: (name: string, value: string): boolean => writeLocal(movedLocalKey(name), value),
  remove: (name: string): void => dropLocal(name),
  list: (prefix: string): string[] => listLocalKeys(prefix),
};

/**
 * 7179: the deletion notes have one keeper, the start module. It holds a
 * changed note in memory for two seconds (4182), while the cards module keeps
 * its own notes over the same store: it read the stored text without what
 * waits, and its write then won over the waiting notes — a deletion of those
 * seconds had no note, and a device that was off could bring the entry back.
 * So the cards module's door reads the keeper's notes while a change waits,
 * and tells the keeper once it stored them with its own change in them. A
 * wipe or a restore writes past both and still wins (3718): the keeper sees
 * the changed store and has nothing waiting any more.
 */
const NOTES_NAME = 'aregoland_sync_tombstones';
let heldNotes: { epoch: number; gen: number; text: string } | null = null;

/** The keeper's notes while a change waits; `null` = the store is current. */
function waitingNotes(): string | null {
  if (!core) return null;
  try {
    const have = heldNotes?.epoch === epoch ? heldNotes : null;
    const now = JSON.parse(core.query(CoreCard.Account, JSON.stringify({ sync: { q: 'notesWaiting', have: have?.gen ?? null } }))) as { gen: number; text?: string } | null;
    if (!now) heldNotes = null;
    else if (now.text !== undefined) heldNotes = { epoch, gen: now.gen, text: now.text };
    return heldNotes?.text ?? null;
  } catch (err) {
    console.warn('[core] the waiting deletion notes could not be read', err);
    return null;
  }
}

function readForCards(name: string): string | null {
  return (name === NOTES_NAME ? waitingNotes() : null) ?? readLocal(name);
}

/** The store door as the cards module calls it. */
const cardsDoor = {
  ...storeDoor,
  get: readForCards,
  // A number of its own: the start module's stamp stays the stored text's.
  stamp: (name: string): number => (name === NOTES_NAME ? stampOf(`cards:${name}`, readForCards(name)) : stampOf(name)),
  put: (name: string, value: string): boolean => {
    const stored = storeDoor.put(name, value);
    // A refused text that lies nowhere took nothing over: the notes wait on.
    if (name === NOTES_NAME && core && (stored || readLocal(name) === value)) {
      heldNotes = null;
      try {
        core.act(CoreCard.Account, JSON.stringify({ sync: { op: 'notesTaken' } }));
      } catch (err) {
        console.warn('[core] the deletion notes could not be handed over', err);
      }
    }
    return stored;
  },
};

/**
 * Notices are handed on after the action that caused them has returned: a
 * listener reads the card, and the core is still inside `act` while it tells.
 */
function heard(card: number): void {
  const c = card as CoreCard;
  if (due.has(c)) return;
  due.add(c);
  queueMicrotask(() => {
    due.delete(c);
    for (const fn of [...(listeners.get(c) ?? [])]) {
      try {
        fn();
      } catch (err) {
        console.warn('[core] change listener failed', err);
      }
    }
  });
}

/** The start module, kept to make a fresh core after a trap (6399). */
let coreModule: CoreModule | null = null;

/**
 * 6435: counts the cores made — a fresh core after a trap holds none of the
 * old one's waiting state, so an answer cached from the old one is stale.
 */
let epoch = 0;
export function coreEpoch(): number {
  return epoch;
}

function make(m: CoreModule): void {
  epoch += 1;
  coreModule = m;
  const made = new m.AppCore(isPlaygroundHost() ? 'test' : 'real', storeDoor);
  made.subscribe(heard);
  core = made;
}

/**
 * 6399 — a panic in the core (`panic = "abort"`) is a WebAssembly trap. The
 * trap leaves the core object borrowed: every later call answered „recursive
 * use of an object detected which would lead to unsafe aliasing in rust“ and
 * the page stayed broken until a reload (5285av). What the core holds lives in
 * the store, so the page drops the trapped object and makes a fresh one on the
 * same module; every card is told it changed. Is the fresh one trapped again
 * within {@link TRAP_AGAIN_MS} (a lock of the module itself stayed held), the
 * page reloads once — a fresh page is a fresh module — braked by
 * `mayReloadForCoreTrap` so a trap at boot cannot loop.
 */
const TRAP_AGAIN_MS = 60_000;
let lastTrapAt = 0;
let trapCount = 0;
/** Calls on the core now running (a call the core makes back into the page nests). */
let depth = 0;
/** A trap passes every nested call on its way out; it is recovered from once. */
const handled = new WeakSet<object>();

function isTrap(err: unknown): boolean {
  if (typeof err === 'object' && err !== null && handled.has(err)) return false;
  if (typeof WebAssembly !== 'undefined' && err instanceof WebAssembly.RuntimeError) return true;
  // A borrow left over by a trap no call here saw; inside a running call the
  // same words name a call back into the busy core, which is no trap.
  return depth === 1 && err instanceof Error && err.message.includes('recursive use of an object detected');
}

function tellDiag(ev: string, detail: string): void {
  void import('@/app/lib/diagnostics')
    .then((d) => d.logDiag('delivery', ev, detail))
    .catch(() => {});
}

function recoverFromTrap(handle: AppCoreHandle, card: CoreCard, err: unknown): void {
  const now = Date.now();
  const again = now - lastTrapAt < TRAP_AGAIN_MS;
  lastTrapAt = now;
  trapCount += 1;
  const what = err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120);
  console.error(`[core] trapped on card ${card}; a fresh core takes over`, err);
  if (again && typeof location !== 'undefined' && mayReloadForCoreTrap(now)) {
    location.reload();
    return;
  }
  if (handle === core && coreModule) {
    core = null;
    make(coreModule);
  } else if (handle === cardsCore && cardsWasmModule) {
    epoch += 1;
    const made = new cardsWasmModule.AppCore(isPlaygroundHost() ? 'test' : 'real', cardsDoor);
    made.subscribe(heard);
    cardsCore = made as unknown as AppCoreHandle;
  } else {
    return;
  }
  for (const c of Object.values(CoreCard)) heard(c);
  tellDiag('core trapped, fresh core', `card=${card} n=${trapCount}${again ? ' again' : ''} ${what}`);
}

/** Runs one call on the card's core; a trap hands the page a fresh core (6399). */
function onCore<R>(card: CoreCard, payload: unknown, call: (h: AppCoreHandle) => R): R {
  const h = the(card, payload);
  depth += 1;
  try {
    return call(h);
  } catch (err) {
    if (isTrap(err)) {
      if (typeof err === 'object' && err !== null) handled.add(err);
      recoverFromTrap(h, card, err);
    }
    throw err;
  } finally {
    depth -= 1;
  }
}

/** Once per page, before the app's own code (boot). Repeated calls share it. */
export function startAppCore(): Promise<void> {
  starting ??= loadCore()
    .then((m) => {
      if (!core) make(m);
      const reloadedAt = takeCoreTrapReload();
      if (reloadedAt !== null) tellDiag('core trapped again, page reloaded', `at=${new Date(reloadedAt).toISOString()}`);
    })
    .catch((err: unknown) => {
      starting = null;
      throw err;
    });
  return starting;
}

/** Is the core up? (Code that may run before boot asks, the rest just calls.) */
export function appCoreStarted(): boolean {
  return core !== null;
}

/** The event the page hears when the cards module is up (badges, hooks). */
export const CARDS_CORE_READY_EVENT = 'aregoland-cards-core-ready';

/** Waits between tries when the cards module does not load (ms). */
const CARDS_RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

/**
 * Loads the cards module — once; after the first paint by the app, earlier
 * when a screen of those cards is the landing screen. It retries until it
 * stands (offline, cache miss): the person is told once, and told again
 * after each further failed run of tries is not repeated (card 0.134.5).
 */
export function whenCards(): Promise<void> {
  cardsStarting ??= (async () => {
    let attempt = 0;
    let told = false;
    // 7185: out of the caller first. A chunk that asks for the cards while it
    // loads is still running then, and the browser reads it whole a second
    // time to note who hung the module's link into the page.
    await Promise.resolve();
    for (;;) {
      try {
        const m = await import('@/app/lib/core/cards-core').then((x) => x.loadCardsModule());
        cardsWasmModule = m;
        const made = new m.AppCore(isPlaygroundHost() ? 'test' : 'real', cardsDoor);
        made.subscribe(heard);
        cardsCore = made as unknown as AppCoreHandle;
        if (told) void import('@/app/lib/core/cards-notice').then((n) => n.cardsLoadNotice(false));
        try {
          window.dispatchEvent(new Event(CARDS_CORE_READY_EVENT));
        } catch {
          /* no window (node) */
        }
        return;
      } catch (err) {
        console.warn('[core] the cards module did not load', err);
        if (!told) {
          told = true;
          void import('@/app/lib/core/cards-notice').then((n) => n.cardsLoadNotice(true)).catch(() => {});
        }
        const wait = CARDS_RETRY_MS[Math.min(attempt, CARDS_RETRY_MS.length - 1)];
        attempt++;
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            try {
              window.removeEventListener('online', done);
            } catch {
              /* no window */
            }
            resolve();
          };
          const timer = setTimeout(done, wait);
          try {
            window.addEventListener('online', done);
          } catch {
            /* no window */
          }
        });
      }
    }
  })();
  return cardsStarting;
}

/** The cards module's own exports (its byte face, 3835k) once it stands. */
let cardsWasmModule: CardsModule | null = null;

/**
 * The cards module's byte functions (card 10's Nest and file bytes, 3835k):
 * waits for the module like every card of it.
 */
export async function cardsWasm(): Promise<CardsModule> {
  await whenCards();
  return cardsWasmModule as CardsModule;
}

/** The cards module's byte face if it stands already, else null (a display that may not wait). */
export function cardsWasmNow(): CardsModule | null {
  return cardsWasmModule;
}

/** Is the cards module up? */
export function cardsReady(): boolean {
  return cardsCore !== null;
}

function the(card?: CoreCard, payload?: unknown): AppCoreHandle {
  if (card !== undefined && inCardsModule(card, payload)) {
    if (!cardsCore) throw new CoreNotReady(card);
    return cardsCore;
  }
  if (!core) throw new Error('core: the app core is not started (startAppCore runs at boot)');
  return core;
}

function translated(err: unknown): unknown {
  const text = err instanceof Error ? err.message : String(err);
  return text.startsWith('refused: ') ? new CoreRefused(text.slice('refused: '.length)) : err;
}

/** The card's read model. */
export function readCard<T>(card: CoreCard): T {
  try {
    return JSON.parse(onCore(card, undefined, (h) => h.read(card))) as T;
  } catch (err) {
    throw translated(err);
  }
}

/**
 * Asks the card's rules one question (a gate, or a slice of its read model);
 * the answer's shape is the question's. Changes nothing.
 */
export function queryCard<T>(card: CoreCard, question: unknown): T {
  try {
    return JSON.parse(onCore(card, question, (h) => h.query(card, JSON.stringify(question)))) as T;
  } catch (err) {
    throw translated(err);
  }
}

/**
 * Runs one action of the card and gives its outcome; a rule that says no
 * throws {@link CoreRefused}.
 */
export function actCard<T = null>(card: CoreCard, action: unknown): T {
  try {
    return JSON.parse(onCore(card, action, (h) => h.act(card, JSON.stringify(action)))) as T;
  } catch (err) {
    throw translated(err);
  }
}

/**
 * {@link actCard} for an action whose answer is a text (card 0's part
 * `delivery`, 4454u): the text as the card wrote it, unparsed — a caller that
 * caches by the text parses a large answer once, or not at all.
 */
export function actCardText(card: CoreCard, action: unknown): string {
  try {
    return onCore(card, action, (h) => h.actText(card, JSON.stringify(action)));
  } catch (err) {
    throw translated(err);
  }
}

/** `fn` after every change of the card; returns the cancel. */
export function onCardChange(card: CoreCard, fn: () => void): () => void {
  let set = listeners.get(card);
  if (!set) listeners.set(card, (set = new Set()));
  set.add(fn);
  return () => {
    set.delete(fn);
  };
}

/**
 * A question to a card of the cards module with the answer to give while the
 * module is still loading — a gate's CLOSED answer, `null` for a value not
 * known yet (a badge then shows nothing; card 0.134.5).
 */
export function queryCardOr<T, W>(card: CoreCard, question: unknown, whileLoading: W): T | W {
  if (inCardsModule(card, question) && !cardsCore) return whileLoading;
  return queryCard<T>(card, question);
}

/** The cards the running modules carry. */
export function coreCards(): CoreCard[] {
  return [...the().cards(), ...(cardsCore ? cardsCore.cards() : [])] as CoreCard[];
}
