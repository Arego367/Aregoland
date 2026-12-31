/**
 * What a house sent and this device cannot place YET (7197av, card 6 6.24).
 *
 * A post answered `early` gets no receipt, so „it comes again" — but over a
 * standing line nobody sends it again, and a copy on the relay is taken only
 * at the next opening. With both apps open the post stayed away until the
 * person opened the chat. What was missing was often there a second later:
 * the house, the member list, the channel, a right.
 *
 * So the receiver looks again by itself: as soon as the houses on this device
 * change, and after growing pauses. In memory only; after a restart the
 * sender's order and the copy on the relay carry it.
 */
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import { logDiag } from "@/app/lib/diagnostics";

/** The pauses between two looks; after the last one it is let go. */
export const HOUSE_LOOK_MS = [1_000, 3_000, 10_000, 30_000, 2 * 60_000, 10 * 60_000];
/** Several changes of the houses in a row are one look. */
const CHANGE_MS = 300;
/** At most this many, and this many characters together; the oldest goes first. */
const MAX_HELD = 200;
const MAX_CHARS = 8 * 1024 * 1024;

/** One look; `true`: settled, nothing is missing any more (or no later look can help). */
type Look = () => Promise<boolean>;
interface Held { look: Look; chars: number; looks: number; at: number }

const held = new Map<string, Held>();
let timer: ReturnType<typeof setTimeout> | null = null;
let wired = false;
let running: Promise<void> | null = null;

/** Hold it; the same `key` again keeps its place and its pauses. */
export function lookAgainLater(key: string, chars: number, look: Look): void {
  const before = held.get(key);
  if (before) { before.look = look; return; }
  held.set(key, { look, chars, looks: 0, at: Date.now() + HOUSE_LOOK_MS[0] });
  let sum = 0;
  for (const h of held.values()) sum += h.chars;
  for (const [k, h] of held) {
    if (held.size <= MAX_HELD && sum <= MAX_CHARS) break;
    held.delete(k);
    sum -= h.chars;
  }
  if (!wired) {
    wired = true;
    let soon: ReturnType<typeof setTimeout> | null = null;
    subscribeSpacesChanged(() => { if (held.size) soon ??= setTimeout(() => { soon = null; void lookNow(true); }, CHANGE_MS); });
  }
  arm();
}

function arm(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (!held.size) return;
  const next = Math.min(...[...held.values()].map((h) => h.at));
  timer = setTimeout(() => { timer = null; void lookNow(false); }, Math.max(0, next - Date.now()));
}

/** In the order they came, one after the other. `all`: the houses changed — a look out of turn, the pauses go on as they were. */
function lookNow(all: boolean): Promise<void> {
  if (running) return running.then(() => lookNow(all));
  running = (async () => {
    for (const [key, h] of [...held]) {
      const due = h.at <= Date.now();
      if ((!all && !due) || held.get(key) !== h) continue;
      const settled = await h.look().catch(() => false);
      if (settled) {
        held.delete(key);
        logDiag("sync", "house packet placed at a later look", `looks=${h.looks + 1}`);
      } else if (due) {
        h.looks += 1;
        if (h.looks >= HOUSE_LOOK_MS.length) held.delete(key);
        else h.at = Date.now() + HOUSE_LOOK_MS[h.looks];
      }
    }
  })().finally(() => { running = null; arm(); });
  return running;
}
