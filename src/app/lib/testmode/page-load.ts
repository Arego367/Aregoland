/**
 * What keeps a test page busy (3644). The elternteil iPhone's page is ended by
 * iOS every few minutes — its main thread runs JavaScript at ~90 % and its
 * memory climbs to ~0.7 GB — and nothing on the phone can be watched from
 * outside (no inspector on iOS 27). So the page measures itself and says it in
 * its own result, `connection.page-load`: how much of each window the main
 * thread was blocked (a 200 ms tick that comes late), and what it did with the
 * key store meanwhile — reads and writes per key with their characters, and
 * the large `JSON.parse` calls. A busy window is red with these numbers, a
 * quiet one green. A hidden page is not measured (3656): the browser clamps
 * its timers to one a second there, so every tick came ~0.8 s late and an idle
 * background tab read as 52–80 % blocked; the time hidden is named instead.
 * Nor is a paused test run (3657): a device job pauses the loop and then drives
 * the phone itself — permission dialogs, other apps, the screen read out — and
 * the Galaxy's WebView stood 11.9 s still under it; the time paused is named.
 * Nor are the browser's own whole-second timer steps (3703): WebKit on the Mac
 * aligns a repeating timer to whole seconds while a visible page sits still on
 * screen, and both Mac pages read 35–80 % blocked with every block ~1.0 s on a
 * page doing next to nothing — so the tick is never a repeating timer (below).
 * Nor the Mac's own timer holds (3772): grosseltern and safari-mac read blocks
 * of 9.2–10.1, ~20, 30, 42 and 55 s — steps of ten seconds, on the small
 * store of safari-mac as on the big one of grosseltern — while their pages
 * were visible. A late timer cannot tell a held page from a busy one, so where
 * a worker runs, the block is measured by its pulse instead
 * (`page-load-pulse.ts`): a pulse that waits in the page's queue is time the
 * main thread was busy; a held page takes every pulse at once. The late tick
 * then only counts the time hidden and paused; without a worker it measures as
 * before.
 * Each large parse also says where its text came from (3776): the kind
 * Galaxy read 52 % blocked in its start minute with 347 large parses of 180 M
 * characters, while the keys it read came to some 15 M — the rest came from
 * somewhere the key list does not show. A text the page just read from the
 * store is named by its key; any other by the code that parsed it, as its
 * stack frame (function, file, line and column of the build the result names).
 * An answer of the shell comes as a script the shell runs in the page
 * (`runCallback(<id>, JSON.parse('…'))`) — its frame is only `<anonymous>`,
 * so such a parse is named by the shell command still waiting for its answer
 * (3784: the freund PC parsed 63 M characters from `<anonymous>:1:57` in five
 * minutes). And where the browser reports its own long tasks (Chromium: the
 * Windows WebView2, Android's WebView), those are the block (3784): freund read
 * one block of exactly 60.0 s in a window with no other block at all — a page
 * the system held, which takes the queued pulses as if they had waited behind
 * work. A long task is work the page did; a held page has none.
 * The pulse alone did not tell the Mac's hold apart (3794): safari-mac kept
 * reading blocks of 10.0, 20.2, 30.5 and 43.5 s in windows that parsed some
 * 2 M characters all told. So the worker also says how late its own pulse came:
 * a block the worker itself was held across is the system holding the whole
 * page, named as held, not as busy. And each block counts the store reads,
 * writes and large parses the page did inside it — the longest one says it,
 * so a block with none in it shows itself in the text.
 * Those counts ran to the next pulse on time, so they took in the page's
 * catch-up after a hold too (3852): from 12:23 on 25.10 grosseltern — the
 * Apple shell's test app on the Mac, its worker on time — read blocks of
 * 10.0, 19.7, 20.1 s „with“ 15–443 accesses, while its large parses came to
 * well under a second of work. A block now also says how long its first pulse
 * waited and how many accesses came before that pulse was taken: a page
 * held still has none there, work has them. And the Apple shell's answers
 * (`settle` of native/shared/ipc-shim.js, a user script) are named by their
 * command: the shim's internals are frozen, so its transport is watched.
 * Each large write also says the code that wrote it (3796b): after the fix
 * for repeated history writes, safari-mac still wrote one conversation 110–113
 * times in some start minutes, each a changed text — the key alone does not
 * say whose. A write is named by the three frames above the store's own
 * module, as for parses (3796d: the first frames named only the store's door
 * and the conversation's saver — `be ← Un` of the store chunk, `z0` =
 * `saveHistory` — never who called it).
 * Where the browser says which scripts ran in its long frames (3867:
 * Chromium's long-animation-frame reports), the page names them too: from
 * 19:03 on 25.10 the freund PC read 69–100 % blocked in every window, single
 * tasks of 13–18 s, while its store work and large parses came to well under
 * a second — nothing the page counted said what ran. Each script is named by
 * what started it (a timer, a message, a promise), its function and its place
 * in the build (file and character position), with its time summed.
 * Only in the test world (test-run.ts starts it with the
 * start watch); a person's page never counts anything.
 *
 * Counts, sizes, key names and code places only — never a value.
 */

import type { ScenarioResult } from '@/app/lib/testmode/runner';
import { storeCallDiff, storeCallSnapshot, type StoreCallCount } from '@/app/lib/native/store-call-stats';
import { setDeliveryActWatch } from '@/app/lib/core/delivery-act-watch';
import { setMuxDispatchWatch, setMuxPartWatch } from '@/app/lib/mux-dispatch-watch';

/** When a window is reported, from the page's start; the last one repeats. */
export const PAGE_LOAD_REPORT_AT_MS = [60_000, 120_000, 300_000] as const;
const TICK_MS = 200;
/** A window counts as busy from this share of blocked time on. */
export const BUSY_SHARE = 0.25;
/** …or when one block alone was this long. */
export const BLOCK_MS = 3_000;
const BIG_PARSE = 10_000;
/** How many of the newest large reads a parse is matched against. */
const RECENT_READS = 16;
/**
 * 5700: a key read this often in one window names the code reading it (its
 * caller at this read, once per key and window). The kind2 PC read its
 * ~480 k delivery queue ~1,300 times in a start minute (a 9 s block), three
 * times over three days, and the text never said who asked.
 */
const HOT_READS = 200;
/**
 * 6435: the delivery part's actions — each one reads the queue's stamp, so
 * the reads of `delivery_queue` are these actions. From this many actions in
 * a window on, the text names them by op, and the code that drives the most
 * frequent one: sampled at its {@link ACT_SAMPLE_FIRST}th action and every
 * {@link ACT_SAMPLE_EVERY}th after, the caller with the most samples named.
 * kind's page read the queue ~10 times a second for hours on 15.12, and the
 * hot reader's frames were the core's own wrappers (stamp ← act ← …).
 */
const HOT_ACTS = 200;
const ACT_SAMPLE_FIRST = 50;
const ACT_SAMPLE_EVERY = 100;
/** Distinct callers kept per op (the rest are not sampled). */
const ACT_CALLERS = 12;
/** What the server keeps of a result's text (signaling-server/testgeraete.js). */
const ERROR_MAX = 500;
/** A pulse that waited less than this was taken by a free page. */
export const PULSE_WAIT_MS = 50;
/** A worker pulse this late on its own clock: the system held the page (3794). */
export const HELD_GAP_MS = 1_000;
/** Below this much visible time a window says nothing about the share. */
export const MIN_VISIBLE_MS = 10_000;

interface Count { n: number; chars: number }

export interface PageLoadWindow {
  ms: number;
  /** Time the page was hidden — its ticks are throttled, not blocked. */
  hiddenMs: number;
  /** Time the test run was paused — a device job drives the device then. */
  pausedMs: number;
  /** Time the system held the whole page, worker included (3794). */
  heldMs: number;
  blockedMs: number;
  longestBlockMs: number;
  /** Store reads, writes and large parses inside the longest block, where a pulse measured it. */
  longestBlockCalls: number | null;
  /** How long the longest block's first pulse waited, and the accesses before it was taken (3852). */
  longestBlockFirst: { waitMs: number; calls: number } | null;
  gets: Map<string, Count>;
  /** 5700: per key read {@link HOT_READS} times, the code that read it then. */
  getFrom?: Map<string, string>;
  /** 6435: the delivery part's actions per op, and per op the sampled callers with their samples. */
  acts?: Map<string, Count>;
  actFrom?: Map<string, Map<string, number>>;
  sets: Map<string, Count>;
  parses: Count;
  /** Per source — the key a parsed text was read from, else the parsing code. */
  parseFrom: Map<string, Count>;
  /** Large writes per writing code — its three frames above the store (3796b). */
  setFrom: Map<string, Count>;
  /** Scripts in the browser's long frames, their time in `chars` (3867). */
  scriptFrom: Map<string, Count>;
  /** 6491d: the mux line's frames that ran {@link MUX_SLOW_MS} or longer, per type, their time in `chars`. */
  mux?: Map<string, Count>;
  /** 6491d: the longest of them. */
  muxLongest?: { type: string; ms: number } | null;
  /** 6491k: pieces inside the line's frames (the closes, the status, the session load) of {@link MUX_SLOW_MS} or longer, their time in `chars`. */
  muxParts?: Map<string, Count>;
  storeChars: number;
  /** The measure's own ticks whose body ran long, their time in `chars` (4402). */
  slowTicks: Count;
  /** The JS heap's largest size seen and its limit in bytes, where the browser says it (4402). */
  heap: { usedBytes: number; limitBytes: number } | null;
  /**
   * 4518: the native store's calls in the window — how long they held the
   * page in all, and the mirror's writes per page key (most held first).
   */
  store?: { total: StoreCallCount; keys: [string, StoreCallCount][]; areas?: [string, StoreCallCount][] };
}

/** 6491d: a line frame handled in less time is not counted. */
export const MUX_SLOW_MS = 20;

/**
 * 6491d: the line's slow frames — `Leitung: joined×40/12.3s, … (längster joined 2.4s); `,
 * or nothing under a second in all. 6491ab: the pieces (6491k) follow on their
 * own total: since 6491s the closes run in a task of their own, outside every
 * frame, and tied to the frames' second they stayed unnamed.
 */
export function slowFrames(w: Pick<PageLoadWindow, 'mux' | 'muxLongest' | 'muxParts'>, k: number): string {
  const total = (m: Map<string, Count> | undefined): number => [...(m?.values() ?? [])].reduce((a, c) => a + c.chars, 0);
  const counted = (m: Map<string, Count>): string => [...m.entries()].sort((a, b) => b[1].chars - a[1].chars).slice(0, k)
    .map(([type, c]) => `${type}×${c.n}/${(c.chars / 1000).toFixed(1)}s`).join(', ');
  let text = '';
  if (w.mux && total(w.mux) >= 1000) {
    const longest = w.muxLongest ? ` (längster ${w.muxLongest.type} ${(w.muxLongest.ms / 1000).toFixed(1)}s)` : '';
    text += `Leitung: ${counted(w.mux)}${longest}; `;
  }
  if (w.muxParts && total(w.muxParts) >= 1000) text += `Leitungs-Stücke: ${counted(w.muxParts)}; `;
  return text;
}

function add(map: Map<string, Count>, key: string, chars: number): void {
  const c = map.get(key);
  if (c) { c.n++; c.chars += chars; } else map.set(key, { n: 1, chars });
}

function short(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}G`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}

function top(map: Map<string, Count>, k: number): string {
  return [...map].sort((a, b) => b[1].chars - a[1].chars || b[1].n - a[1].n).slice(0, k)
    .map(([key, c]) => `${key.replace(/^aregoland_/, '')}×${c.n}/${short(c.chars)}`).join(', ');
}

/** Scripts by their summed time: `name×n/12.3s`. */
function topScripts(map: Map<string, Count>, k: number): string {
  return [...map].sort((a, b) => b[1].chars - a[1].chars || b[1].n - a[1].n).slice(0, k)
    .map(([key, c]) => `${key}×${c.n}/${(c.chars / 1000).toFixed(1)}s`).join(', ');
}

/** 5700: ` ← caller` of the most read key (by characters), where it was read often enough to be named. */
function hotReader(w: Pick<PageLoadWindow, 'gets' | 'getFrom'>, room: number): string {
  const first = [...w.gets].sort((a, b) => b[1].chars - a[1].chars || b[1].n - a[1].n)[0];
  const caller = first ? w.getFrom?.get(first[0]) : undefined;
  return caller && room > 0 ? ` (von ${caller.slice(0, room)})` : '';
}

/**
 * 6435: ` Zustell-Kern a×n, b×m (a von caller, s/S)` — the delivery actions of
 * the window by op, where there were {@link HOT_ACTS} of them; the caller of
 * the most frequent one shrinks with `room` (0: no caller).
 */
export function hotActs(w: Pick<PageLoadWindow, 'acts' | 'actFrom'>, k: number, room: number): string {
  if (!w.acts) return '';
  let total = 0;
  for (const c of w.acts.values()) total += c.n;
  if (total < HOT_ACTS) return '';
  const ops = [...w.acts].sort((a, b) => b[1].n - a[1].n);
  const list = ops.slice(0, Math.max(1, Math.min(k, 3))).map(([op, c]) => `${op}×${c.n}`).join(', ');
  const top = ops[0][0];
  const callers = [...(w.actFrom?.get(top) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  let samples = 0;
  for (const [, n] of callers) samples += n;
  const from = callers[0] && room > 0 ? ` (${top} von ${callers[0][0].slice(0, room)}, ${callers[0][1]}/${samples})` : '';
  return `; Zustell-Kern ${total}×: ${list}${from}`;
}

/**
 * 6435: the code that drove a delivery action, from a stack taken in the
 * measure's watcher: past the watcher, the watch door and the act wrapper
 * (three frames), a queue action (`q…`) also runs the queue's wrapper and its
 * exported reader (`queueAct` ← `loadQueueOrders`, two more) — the four frames
 * after those. A frame in the same file as the one before keeps only its
 * function and position: the first live red named „At unterbau-….js:47:73029
 * ← o6 unterbau-…" and the room ran out before the code asking.
 */
export function actCaller(stack: string | undefined, op: string): string {
  const frames = framesOf(stack).slice(/^q[A-Z]/.test(op) ? 5 : 3, (/^q[A-Z]/.test(op) ? 5 : 3) + 4);
  let file = '';
  const parts = frames.map((f) => {
    if (!f) return '?';
    const same = f.file === file;
    file = f.file;
    return same ? f.text.replace(`${f.file}:`, ':') : f.text;
  });
  return parts.join(' ← ') || '?';
}

function visibleMs(w: Pick<PageLoadWindow, 'ms' | 'hiddenMs' | 'pausedMs'> & { heldMs?: number }): number {
  return Math.max(0, w.ms - w.hiddenMs - w.pausedMs - (w.heldMs ?? 0));
}

export function isBusy(w: Pick<PageLoadWindow, 'ms' | 'hiddenMs' | 'pausedMs' | 'blockedMs' | 'longestBlockMs'> & { heldMs?: number }): boolean {
  const visible = visibleMs(w);
  return (visible >= MIN_VISIBLE_MS && w.blockedMs / visible >= BUSY_SHARE) || w.longestBlockMs >= BLOCK_MS;
}

/**
 * The code that called `JSON.parse`, from a stack taken inside its wrapper:
 * the frame after the wrapper's own, as `function file:line:column` with the
 * file's path and query dropped. V8 writes `at fn (url:1:2)`, WebKit and
 * Firefox `fn@url:1:2`; either may leave the function out.
 */
export function parseCaller(stack: string | undefined): string {
  const first = frameAt(stack, 1);
  if (first === null) return '?';
  // 4304: a parse inside the core's query wrapper names the code that asked the core.
  const frames = framesOf(stack).slice(1);
  if (!frames[0] || !isCoreFile(frames[0].file)) return first;
  const outside = frames.find((f) => f !== null && !isCoreFile(f.file));
  return outside ? `${first} ← ${outside.text}` : first;
}

/**
 * 4304: the core's chunk (`aregoland-core-<hash>.js`, the wasm glue
 * `aregoland_core*.js`). A write the core makes runs setItem ← the store
 * adapter ← the wasm import ← wasm frames ← the act wrapper, all of it in that
 * chunk: three freund reds named „put ← … ← W" and never the code that made
 * the core write a chat history 421 times in a minute.
 */
function isCoreFile(file: string): boolean {
  return /^aregoland[-_]core\b/.test(file);
}

/** 4304: deep enough to reach past the core's wasm frames (V8 stops at 10). */
const CALLER_STACK_DEPTH = 60;

/**
 * The stack of the code that called this, `CALLER_STACK_DEPTH` frames deep
 * where the engine allows it — as `new Error().stack` there would read: this
 * function's own frame is taken out.
 */
export function deepStack(): string | undefined {
  const E = Error as { stackTraceLimit?: number };
  const limit = E.stackTraceLimit;
  let stack: string | undefined;
  if (typeof limit !== 'number') stack = new Error().stack;
  else {
    E.stackTraceLimit = Math.max(limit, CALLER_STACK_DEPTH + 1);
    try { stack = new Error().stack; } finally { E.stackTraceLimit = limit; }
  }
  if (stack === undefined) return undefined;
  const lines = stack.split('\n');
  lines.splice(lines[0]?.trim() === 'Error' ? 1 : 0, 1);
  return lines.join('\n');
}

/**
 * The code that wrote a large text, from a stack taken inside the store's
 * wrapper (3796b): the three frames above the store's own module, nearest
 * first — the module's saver, its caller and that one's caller. The store's
 * module is the file of the first frame after the wrapper (the door,
 * `writeLocal`); its frames are skipped (3796d: three frames from the wrapper
 * on named the door twice and the saver once, never the one calling it). A
 * stack wholly in one file (a single bundle, a test) names its first five
 * (4030: on the freund PC the door, the deletion notes and `syncRemove` all
 * lie in one chunk, and three frames stopped right before the one that
 * removed a few hundred entries one by one).
 */
export function writeCaller(stack: string | undefined): string {
  const frames = framesOf(stack).slice(1).filter((f): f is { file: string; text: string } => f !== null);
  if (frames.length === 0) return '?';
  const store = frames[0].file;
  let i = 0;
  while (i < frames.length && frames[i].file === store) i++;
  // 4304: a write the core made — the three frames past the core's chunk, after „Kern".
  if (i < frames.length && isCoreFile(frames[i].file)) {
    let j = i;
    while (j < frames.length && isCoreFile(frames[j].file)) j++;
    if (j < frames.length) return ['Kern', ...frames.slice(j, j + 3).map((f) => f.text)].join(' ← ');
  }
  const chain = i < frames.length ? frames.slice(i, i + 3) : frames.slice(0, 5);
  return chain.map((f) => f.text).join(' ← ');
}

function frameAt(stack: string | undefined, i: number): string | null {
  return framesOf(stack)[i]?.text ?? null;
}

/** Each stack frame as `function file:line:column`, null where one does not parse (`[native code]`). */
function framesOf(stack: string | undefined): ({ file: string; text: string } | null)[] {
  return (stack ?? '').split('\n').map((l) => l.trim()).filter((l) => l && l !== 'Error').map((frame) => {
    const m = /^(?:at\s+)?(?:(.*?)\s*[@(])?\s*([^\s()@]+?):(\d+):(\d+)\)?$/.exec(frame);
    if (!m) return null;
    const fn = (m[1] ?? '').replace(/^async\s+/, '').slice(0, 24);
    const file = m[2].replace(/[?#].*$/, '').split('/').pop() || '?';
    return { file, text: `${fn ? `${fn} ` : ''}${file}:${m[3]}:${m[4]}` };
  });
}

export function windowResult(w: PageLoadWindow, at: number): ScenarioResult {
  const busy = isBusy(w);
  const visible = visibleMs(w);
  // The server keeps 500 characters: the lists shrink until the whole text fits.
  const textWith = (k: number, room = 140, tail = true): string => `blockiert ${Math.round((100 * w.blockedMs) / Math.max(1, visible))} % von ${Math.round(visible / 1000)} s (längster Block ${(w.longestBlockMs / 1000).toFixed(1)} s`
    + (w.longestBlockCalls !== null && w.longestBlockMs > 0 ? `, darin ${w.longestBlockCalls} Zugriffe` : '')
    + (w.longestBlockFirst && w.longestBlockMs > 0 ? `; erster Puls wartete ${(w.longestBlockFirst.waitMs / 1000).toFixed(1)} s, bis dahin ${w.longestBlockFirst.calls} Zugriffe` : '') + '); '
    + (w.scriptFrom.size > 0 ? `lange Skripte: ${topScripts(w.scriptFrom, Math.min(k, 2))}; ` : '')
    + slowFrames(w, Math.min(k, 3))
    + (w.hiddenMs > 0 ? `verborgen ${Math.round(w.hiddenMs / 1000)} s; ` : '')
    + (w.pausedMs > 0 ? `angehalten ${Math.round(w.pausedMs / 1000)} s; ` : '')
    + (w.heldMs > 0 ? `vom System gehalten ${Math.round(w.heldMs / 1000)} s; ` : '')
    + (w.slowTicks.n > 0 ? `eigener Takt langsam ${w.slowTicks.n}×/${(w.slowTicks.chars / 1000).toFixed(1)}s; ` : '')
    + (w.heap ? `Heap ${Math.round(w.heap.usedBytes / 1048576)}/${Math.round(w.heap.limitBytes / 1048576)} MB; ` : '')
    + (w.store && w.store.total.n > 0 ? `Ablage ${w.store.total.n}×/${short(w.store.total.bytes)}B hielt ${(w.store.total.heldMs / 1000).toFixed(1)} s`
      + (w.store.areas && w.store.areas.length > 0 ? ` [${w.store.areas.slice(0, Math.min(k, 3)).map(([area, c]) => `${area} ${c.n}×/${(c.heldMs / 1000).toFixed(1)}s`).join(', ')}]` : '')
      + (w.store.keys.length > 0 ? ` (Spiegel ${w.store.keys.slice(0, Math.min(k, 2)).map(([key, c]) => `${key.replace(/^aregoland_/, '')}×${c.n}/${short(c.bytes)}B/${(c.heldMs / 1000).toFixed(1)}s`).join(', ')})` : '') + '; ' : '')
    + `Speicher ${short(w.storeChars)} Zeichen; gelesen: ${top(w.gets, k) || '—'}${hotActs(w, k, room) || hotReader(w, room)}; geschrieben: ${top(w.sets, k) || '—'}`
    + (tail ? (w.setFrom.size > 0 ? `; große Schreiber: ${top(w.setFrom, Math.min(k, 2))}` : '') + '; '
      + `große JSON.parse: ${w.parses.n}×/${short(w.parses.chars)}`
      + (w.parseFrom.size > 0 ? ` aus ${top(w.parseFrom, k)}` : '') : '');
  const prefix = 'Die Seite war beschäftigt: ';
  // 5700: the hot reader's name shrinks only after the lists, and goes last.
  // 6435: before it, the large writers and parses at the tail go (the server
  // cut kind's texts there, and the hot reader with them).
  let k = 4;
  let text = textWith(k);
  for (const [room, tail] of [[140, true], [140, false], [60, false], [0, false]] as const) {
    k = 4;
    text = textWith(k, room, tail);
    while (k > 1 && prefix.length + text.length > ERROR_MAX) text = textWith(--k, room, tail);
    if (prefix.length + text.length <= ERROR_MAX) break;
  }
  return {
    scenario: 'connection.page-load',
    category: 'connection',
    sections: ['0.130'],
    ok: !busy,
    failedStep: busy ? 'main-thread' : null,
    error: busy ? `${prefix}${text}` : null,
    durationMs: w.ms,
    at,
  };
}

function storeChars(): number {
  let n = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? '';
      n += k.length + (localStorage.getItem(k)?.length ?? 0);
    }
  } catch { /* store locked */ }
  return n;
}

/**
 * Runs `fn` every `ms` on a timer the browser does not align (3703). WebKit
 * aligns only nested timers — one set inside a timer's own callback, as every
 * `setInterval` round is — to whole seconds on an idle page; a timer set from a
 * message task starts at nesting level 0 and fires on time. So each round is
 * set from a MessageChannel message. Where there is no MessageChannel, a plain
 * interval.
 */
export function unalignedTicker(fn: () => void, ms: number): () => void {
  if (typeof MessageChannel === 'undefined') {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }
  const channel = new MessageChannel();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  channel.port1.onmessage = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      if (stopped) return;
      try { fn(); } finally { channel.port2.postMessage(0); }
    }, ms);
  };
  channel.port2.postMessage(0);
  return () => {
    stopped = true;
    clearTimeout(timer);
    channel.port1.close();
  };
}

/**
 * Starts the pulse worker; `onPulse` gets each pulse's send time and how long
 * the worker's own clock took since its last pulse (3794). Returns its stop,
 * or null where no worker can run (then the tick measures alone).
 */
export type PulseSource = (onPulse: (sentAt: number, gapMs?: number) => void) => (() => void) | null;

/**
 * Starts the browser's long-task reports; `onTask` gets each one's duration.
 * Returns its stop, or null where the browser has none (WebKit, Gecko).
 */
export type TaskSource = (onTask: (durationMs: number) => void) => (() => void) | null;

const longTasks: TaskSource = (onTask) => {
  if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes?.includes('longtask')) return null;
  try {
    const observer = new PerformanceObserver((list) => { for (const e of list.getEntries()) onTask(e.duration); });
    observer.observe({ type: 'longtask' });
    return () => observer.disconnect();
  } catch {
    return null;
  }
};

/** One script of a long frame as the browser reports it (`PerformanceScriptTiming`). */
export interface FrameScript {
  invoker?: string;
  sourceFunctionName?: string;
  sourceURL?: string;
  sourceCharPosition?: number;
  duration: number;
}

/**
 * Starts the browser's long-frame reports (3867); `onScript` gets each script
 * that ran in one. Returns its stop, or null where the browser has none.
 */
export type ScriptSource = (onScript: (script: FrameScript) => void) => (() => void) | null;

/**
 * The JS heap's size and limit (4402), where the browser says it — Chromium's
 * `performance.memory`, coarse and cached there; null elsewhere.
 */
export type HeapSource = () => { usedBytes: number; limitBytes: number } | null;

const browserHeap: HeapSource = () => {
  const m = (globalThis.performance as { memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number } } | undefined)?.memory;
  return m && (m.usedJSHeapSize ?? 0) > 0 && (m.jsHeapSizeLimit ?? 0) > 0
    ? { usedBytes: m.usedJSHeapSize as number, limitBytes: m.jsHeapSizeLimit as number }
    : null;
};

/** A tick whose own body ran this long: the whole thread was slowed (4402). */
const SLOW_TICK_MS = 50;

const longFrames: ScriptSource = (onScript) => {
  if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) return null;
  try {
    const observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) for (const s of (e as { scripts?: FrameScript[] }).scripts ?? []) onScript(s);
    });
    observer.observe({ type: 'long-animation-frame' });
    return () => observer.disconnect();
  } catch {
    return null;
  }
};

/**
 * A long frame's script as `invoker → function file:position`: what started
 * it, the function the browser entered and its character position in the
 * file (a build's chunk is a few long lines, so the position finds it). Any
 * part the browser leaves out is left out.
 */
export function scriptName(s: FrameScript): string {
  const file = (s.sourceURL ?? '').replace(/[?#].*$/, '').split('/').pop() ?? '';
  const fn = (s.sourceFunctionName ?? '').slice(0, 24);
  const where = file ? `${file}:${s.sourceCharPosition ?? -1}` : '';
  const code = [fn, where].filter(Boolean).join(' ');
  const invoker = (s.invoker ?? '').replace(/^https?:\/\/\S*\//, '').slice(0, 32);
  return [invoker, code].filter(Boolean).join(' → ') || '?';
}

/** The shell command of a pending answer, without its plugin (`plugin:x|mirror_seal` → `mirror_seal`). */
function commandName(cmd: string): string {
  return cmd.replace(/^plugin:[^|]*\|/, '').slice(0, 24);
}

interface TauriInternals { invoke?: (cmd: string, args?: unknown, opts?: unknown) => Promise<unknown> }

/** Tauri may lay its internals read-only; then redefined, else left (the answers stay `<anonymous>`). */
function setInvoke(internals: TauriInternals, fn: NonNullable<TauriInternals['invoke']>): void {
  try { internals.invoke = fn; } catch { /* read-only */ }
  if (internals.invoke === fn) return;
  try { Object.defineProperty(internals, 'invoke', { value: fn, configurable: true, writable: true }); } catch { /* frozen */ }
}

interface AppleTransport { postMessage?: (this: unknown, wire: unknown) => unknown }

/**
 * Where the Apple shell's `aregolandIpc` handler takes its `postMessage` — the
 * prototype WebKit gives it (the shim asks for the handler at every call), else
 * the handler itself. Null outside that shell.
 */
function appleTransport(): AppleTransport | null {
  const handler = (window as { webkit?: { messageHandlers?: { aregolandIpc?: AppleTransport } } }).webkit?.messageHandlers?.aregolandIpc;
  if (!handler || typeof handler.postMessage !== 'function') return null;
  const proto = Object.getPrototypeOf(handler) as AppleTransport | null;
  return proto && typeof proto.postMessage === 'function' && proto !== Object.prototype ? proto : handler;
}

const workerPulse: PulseSource = (onPulse) => {
  if (typeof Worker === 'undefined') return null;
  try {
    const worker = new Worker(new URL('./page-load-pulse.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent) => {
      const d: unknown = e.data;
      if (Array.isArray(d) && typeof d[0] === 'number' && typeof d[1] === 'number') onPulse(d[0], d[1]);
      else if (typeof d === 'number') onPulse(d);
    };
    return () => worker.terminate();
  } catch {
    return null;
  }
};

let running = false;

/**
 * Starts the measuring (once per page); the returned function ends it.
 * `paused` says whether the test run stands paused right now.
 */
export function startPageLoad(
  send: (r: ScenarioResult) => Promise<unknown>,
  now: () => number = Date.now,
  paused: () => boolean = () => false,
  pulse: PulseSource = workerPulse,
  tasks: TaskSource = longTasks,
  frames: ScriptSource = longFrames,
  heap: HeapSource = browserHeap,
): () => void {
  if (running || typeof window === 'undefined' || typeof Storage === 'undefined') return () => {};
  running = true;
  const fresh = (): PageLoadWindow => ({ ms: 0, hiddenMs: 0, pausedMs: 0, heldMs: 0, blockedMs: 0, longestBlockMs: 0, longestBlockCalls: null, longestBlockFirst: null, gets: new Map(), getFrom: new Map(), acts: new Map(), actFrom: new Map(), sets: new Map(), parses: { n: 0, chars: 0 }, parseFrom: new Map(), setFrom: new Map(), scriptFrom: new Map(), mux: new Map(), muxLongest: null, muxParts: new Map(), storeChars: 0, slowTicks: { n: 0, chars: 0 }, heap: null });
  let w = fresh();
  // 4518: the native store's calls since the window began.
  let storeAt = storeCallSnapshot();
  let measuring = false; // the store sum below reads every key — not counted
  // Store reads, writes and large parses so far — what a block had inside it (3794).
  let calls = 0;

  const proto = Storage.prototype;
  const get = proto.getItem, set = proto.setItem;
  const parse = JSON.parse;
  // The newest large texts read, so a parse of one is named by its key (3776).
  const recent: { key: string; value: string }[] = [];
  // 6435: the last text each key gave. The vault hands out the very same
  // string while nobody wrote the key, so a read of an unchanged text copies
  // nothing: it counts, but its characters do not (kind's queue stood at the
  // top of „gelesen" with 56 M characters that were one 16 k text read over).
  const lastRead = new Map<string, string | null>();
  proto.getItem = function getItem(this: Storage, key: string) {
    const v = get.call(this, key);
    if (!measuring) {
      calls++;
      const same = lastRead.has(String(key)) && lastRead.get(String(key)) === v;
      lastRead.set(String(key), v);
      add(w.gets, String(key), same ? 0 : v?.length ?? 0);
      if (w.gets.get(String(key))?.n === HOT_READS && !w.getFrom?.has(String(key))) w.getFrom?.set(String(key), writeCaller(deepStack()));
      if (v && v.length >= BIG_PARSE) {
        recent.push({ key: String(key), value: v });
        if (recent.length > RECENT_READS) recent.shift();
      }
    }
    return v;
  };
  const readFrom = (text: string): string | null => {
    for (let i = recent.length - 1; i >= 0; i--) {
      if (recent[i].value.length === text.length && recent[i].value === text) return recent[i].key;
    }
    return null;
  };
  proto.setItem = function setItem(this: Storage, key: string, value: string) {
    if (!measuring) {
      calls++;
      const chars = String(value).length;
      add(w.sets, String(key), chars);
      if (chars >= BIG_PARSE) add(w.setFrom, writeCaller(deepStack()), chars);
    }
    return set.call(this, key, value);
  };
  // 6435: the delivery part's actions by op, their callers sampled ({@link actCaller}).
  // 6491d: the mux line's slow frames by type.
  setMuxDispatchWatch((type, ms) => {
    if (measuring || ms < MUX_SLOW_MS) return;
    if (w.mux) add(w.mux, type, ms);
    if (!w.muxLongest || ms > w.muxLongest.ms) w.muxLongest = { type, ms };
  });
  setMuxPartWatch((part, ms) => {
    if (measuring || ms < MUX_SLOW_MS) return;
    if (w.muxParts) add(w.muxParts, part, ms);
  });
  setDeliveryActWatch((op) => {
    if (measuring) return;
    const c = w.acts?.get(op);
    const n = c ? ++c.n : 1;
    if (!c) w.acts?.set(op, { n: 1, chars: 0 });
    if (n !== ACT_SAMPLE_FIRST && (n < ACT_SAMPLE_FIRST || (n - ACT_SAMPLE_FIRST) % ACT_SAMPLE_EVERY !== 0)) return;
    const callers = w.actFrom?.get(op) ?? new Map<string, number>();
    w.actFrom?.set(op, callers);
    const from = actCaller(deepStack(), op);
    if (callers.has(from) || callers.size < ACT_CALLERS) callers.set(from, (callers.get(from) ?? 0) + 1);
  });
  // The shell commands waiting for their answer (3784).
  const pending = new Map<string, number>();
  const internals = (window as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  const invoke = internals?.invoke;
  if (internals && invoke) {
    const counted = (cmd: string, args?: unknown, opts?: unknown): Promise<unknown> => {
      const name = commandName(String(cmd));
      pending.set(name, (pending.get(name) ?? 0) + 1);
      const done = (): void => { const n = (pending.get(name) ?? 1) - 1; if (n > 0) pending.set(name, n); else pending.delete(name); };
      try {
        const p = invoke.call(internals, cmd, args, opts);
        void Promise.resolve(p).then(done, done);
        return p;
      } catch (err) {
        done();
        throw err;
      }
    };
    setInvoke(internals, counted);
  }
  // The Apple shell's answers (3852): the shim (native/shared/ipc-shim.js)
  // freezes its internals, so its transport is watched instead — each large
  // answer is kept with its command until the shim's `settle` parses it.
  const answers: { name: string; text: string }[] = [];
  const apple = appleTransport();
  const post = apple?.postMessage;
  let ours: AppleTransport['postMessage'];
  if (apple && post) {
    ours = apple.postMessage = function postMessage(this: unknown, wire: unknown): unknown {
      const name = commandName(/^\{"id":\d+,"cmd":"([^"]*)"/.exec(typeof wire === 'string' ? wire : '')?.[1] ?? '?');
      const p = post.call(this, wire);
      if (!p || typeof (p as Promise<unknown>).then !== 'function') return p;
      return (p as Promise<unknown>).then((reply) => {
        if (typeof reply === 'string' && reply.length >= BIG_PARSE) {
          answers.push({ name, text: reply });
          if (answers.length > RECENT_READS) answers.shift();
        }
        return reply;
      });
    };
  }
  const answerFrom = (text: string): string | null => {
    for (let i = answers.length - 1; i >= 0; i--) {
      if (answers[i].text.length === text.length && answers[i].text === text) return `Hülle ${answers.splice(i, 1)[0].name}`;
    }
    return null;
  };
  const fromShell = (caller: string): string | null =>
    /(?:^|\s)<anonymous>:\d/.test(caller) && pending.size > 0 ? `Hülle ${[...pending.keys()].slice(0, 2).join('/')}` : null;
  JSON.parse = function (text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) {
    if (typeof text === 'string' && text.length >= BIG_PARSE) {
      calls++;
      w.parses.n++;
      w.parses.chars += text.length;
      const caller = readFrom(text) ?? answerFrom(text) ?? parseCaller(deepStack());
      add(w.parseFrom, fromShell(caller) ?? caller, text.length);
    }
    return parse.call(JSON, text, reviver);
  } as typeof JSON.parse;

  const startedAt = now();
  let windowStart = startedAt;
  let expected = startedAt + TICK_MS;
  let reports = 0;
  let lastTick = startedAt;
  const hidden = (): boolean => typeof document !== 'undefined' && document.visibilityState !== 'visible';
  // A tick that saw the page hidden at either end is throttled, not blocked.
  let hiddenSeen = hidden();
  const onVisibility = (): void => { hiddenSeen = true; };
  // Likewise a tick that saw the run paused at either end: the job's, not the page's.
  let pausedSeen = paused();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  // Pulses came in (3772): they measure the block, the tick only hidden and paused time.
  let pulsing = false;
  let runStart = 0, runEnd = 0;
  // Long tasks (3784): where the browser reports them, they alone are the block.
  const stopTasks = tasks((durationMs) => {
    if (hidden() || paused()) return;
    w.blockedMs += durationMs;
    if (durationMs > w.longestBlockMs) w.longestBlockMs = durationMs;
  });
  const tasking = stopTasks !== null;
  // The scripts of the long frames (3867): what ran, by its summed time.
  const stopFrames = frames((script) => {
    if (hidden() || paused()) return;
    add(w.scriptFrom, scriptName(script), Math.max(0, script.duration));
  });

  const stopTick = unalignedTicker(() => {
    const t = now();
    const throttled = hiddenSeen || hidden();
    hiddenSeen = hidden();
    const held = pausedSeen || paused();
    pausedSeen = paused();
    if (throttled) {
      w.hiddenMs += t - lastTick;
    } else if (held) {
      w.pausedMs += t - lastTick;
    } else if (!pulsing && !tasking) {
      const late = Math.max(0, t - expected);
      w.blockedMs += late;
      if (late > w.longestBlockMs) w.longestBlockMs = late;
    }
    lastTick = t;
    expected = t + TICK_MS;
    // The heap's largest size in the window (4402).
    const h = heap();
    if (h && (!w.heap || h.usedBytes > w.heap.usedBytes)) w.heap = h;
    // The tick's own body is a few reads; run long, the thread was slowed (4402).
    const spent = now() - t;
    if (spent >= SLOW_TICK_MS && !throttled && !held) { w.slowTicks.n++; w.slowTicks.chars += spent; }
    const due = PAGE_LOAD_REPORT_AT_MS[Math.min(reports, PAGE_LOAD_REPORT_AT_MS.length - 1)];
    if (t - (reports < PAGE_LOAD_REPORT_AT_MS.length ? startedAt : windowStart) < due) return;
    w.ms = t - windowStart;
    measuring = true;
    w.storeChars = storeChars();
    const storeNow = storeCallSnapshot();
    w.store = storeCallDiff(storeAt, storeNow);
    storeAt = storeNow;
    measuring = false;
    void send(windowResult(w, windowStart));
    recent.length = 0;
    reports++;
    windowStart = t;
    w = fresh();
  }, TICK_MS);

  // The pulse (3772): a run of pulses that waited is one block, from the first
  // one's send to the last one's taking; overlapping waits count once. A run
  // is booked when a pulse comes on time again (3794): as held if the worker's
  // own clock stalled across it — inside it, or on the first pulse after it,
  // which is the one the stall delayed — else as busy. An open run at a
  // window's end is booked into the next window.
  // Its first pulse (3852): how long it waited, and the accesses before it was taken.
  let runOpen = false, runWait = 0, runHeld = false, callsAtFree = 0;
  let runFirst = { waitMs: 0, calls: 0 };
  const book = (): void => {
    if (!runOpen) return;
    runOpen = false;
    if (runHeld) { w.heldMs += runWait; return; }
    w.blockedMs += runWait;
    if (runEnd - runStart >= w.longestBlockMs) {
      w.longestBlockMs = runEnd - runStart;
      w.longestBlockCalls = calls - callsAtFree;
      w.longestBlockFirst = runFirst;
    }
  };
  const stopPulse = tasking ? null : pulse((sentAt, gapMs = 0) => {
    pulsing = true;
    const t = now();
    if (hidden() || paused()) return;
    const stalled = gapMs >= HELD_GAP_MS;
    if (t - sentAt < PULSE_WAIT_MS) {
      if (runOpen && stalled && sentAt - gapMs <= runEnd) runHeld = true;
      book();
      callsAtFree = calls;
      return;
    }
    if (sentAt > runEnd) {
      book();
      runOpen = true;
      runStart = sentAt;
      runWait = 0;
      runHeld = false;
      runFirst = { waitMs: t - sentAt, calls: calls - callsAtFree };
    }
    const from = Math.max(sentAt, runEnd);
    if (t > from) runWait += t - from;
    runEnd = Math.max(runEnd, t);
    if (stalled) runHeld = true;
  });

  return () => {
    stopTick();
    stopPulse?.();
    stopTasks?.();
    stopFrames?.();
    // Only our own: a wrapper laid over it since (watch.ts) stays.
    if (internals && invoke && internals.invoke !== invoke && internals.invoke?.name === 'counted') setInvoke(internals, invoke);
    // Likewise only our own on the Apple shell's transport.
    if (apple && post && apple.postMessage === ours) apple.postMessage = post;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    proto.getItem = get;
    proto.setItem = set;
    JSON.parse = parse;
    setDeliveryActWatch(null);
    setMuxDispatchWatch(null);
    setMuxPartWatch(null);
    running = false;
  };
}
