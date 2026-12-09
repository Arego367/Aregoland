// 5995p: find a new Nest in the home network (card 10, 10.92). The search
// itself is the shell's (`nest_home_search`, desktop/src-tauri/src/nest_home.rs):
// one mDNS question for `_aregoland-nest._tcp.local`, about two seconds of
// answers. It stays in the home network; nothing goes to our servers and
// nothing is kept. Only the Android and Windows app search (designer order
// 5995n); in the browser and on Apple devices there is no search — the card
// keeps „Code eingeben“ alone.
import { isTauri } from "@/app/lib/tauri-bridge";

/** A Nest that answered, as the shell reads its service record. */
export interface HomeNest {
  instance: string;
  /** The Nest's name as it gave it (e.g. „Nest (wohnzimmer)“). */
  name: string;
  /** Its home-network name, e.g. `al-nest.local`. */
  host: string;
  state: string;
  /** The 12 characters while new, empty once linked. */
  code: string;
  address: string;
  port: number;
}

/** Whether this app searches the home network at all: the Android and the Windows app. */
export function homeSearchOffered(): boolean {
  if (!isTauri()) return false;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  return /Android|Windows/i.test(ua);
}

/**
 * The new Nests in the home network — linked ones are not listed (designer
 * order: „Ein Nest, das schon verbunden ist, erscheint nicht in der Suche“).
 * Null when this app does not search; an empty list when none answered (or
 * the network refused the question).
 */
export async function searchHomeNests(): Promise<HomeNest[] | null> {
  if (!homeSearchOffered()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const found = await invoke<HomeNest[]>("nest_home_search");
    return found.filter((n) => n.state === "new" && /^[A-Z2-9]{12}$/.test(n.code));
  } catch (err) {
    if (String(err).includes("unsupported")) return null;
    console.warn("[nest-home] search failed:", String(err));
    return [];
  }
}

/** The name a row shows: „Nest (wohnzimmer)“ → „wohnzimmer“, as the Nest's own page does. */
export function homeNestName(n: Pick<HomeNest, "name" | "host">): string {
  const name = n.name.trim();
  const inner = /^Nest \((.+)\)$/.exec(name);
  if (inner) return inner[1];
  return name || n.host.replace(/\.local$/i, "");
}
