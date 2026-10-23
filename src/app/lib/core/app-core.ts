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
import { loadCore, loadCoreInNode, type CoreModule } from '@/app/lib/core';
import { dropLocal, listLocalKeys, movedLocalKey, readLocal, writeLocal } from '@/app/lib/local-store';
// The test world on the web IS the dev host (its own origin, its own store);
// not through testmode/test-world.ts, which the store bundle must not carry.
import { isPlaygroundHost } from '@/app/lib/playground-host';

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

type AppCoreHandle = InstanceType<CoreModule['AppCore']>;

let core: AppCoreHandle | null = null;
let starting: Promise<void> | null = null;
const listeners = new Map<CoreCard, Set<() => void>>();
const due = new Set<CoreCard>();

/** The web's store door, as the core calls it. */
const storeDoor = {
  get: (name: string): string | null => readLocal(name),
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

function make(m: CoreModule): void {
  const made = new m.AppCore(isPlaygroundHost() ? 'test' : 'real', storeDoor);
  made.subscribe(heard);
  core = made;
}

/** Once per page, before the app's own code (boot). Repeated calls share it. */
export function startAppCore(): Promise<void> {
  starting ??= loadCore()
    .then((m) => {
      if (!core) make(m);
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

function the(): AppCoreHandle {
  if (!core) {
    // Under node (smokes, vector writers) it starts here, from its file.
    const m = loadCoreInNode();
    if (m) make(m);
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
    return JSON.parse(the().read(card)) as T;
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
    return JSON.parse(the().query(card, JSON.stringify(question))) as T;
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
    return JSON.parse(the().act(card, JSON.stringify(action))) as T;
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

/** The cards the running core carries. */
export function coreCards(): CoreCard[] {
  return [...the().cards()] as CoreCard[];
}
