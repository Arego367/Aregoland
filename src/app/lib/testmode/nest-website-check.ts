/**
 * 6845 (card 10 10.91): no website reads the page of a Nest at home. The step
 * `website` of `connection.nest-home`.
 *
 * The test apps show an https page, so their own fetch never reaches plain http
 * at home (mixed content, and dev's connect-src). The question goes through the
 * shell's HTTP door instead (`native/http.ts`), with the headers a browser
 * sends for a foreign website: `Origin`, and for a website that points its own
 * domain at the Nest (DNS rebinding) that domain as `Host`. What a browser
 * decides on stands in the answer: without `Access-Control-Allow-Origin` it
 * hands the website nothing.
 */
import type { NativeHttpRequest, NativeHttpResponse } from '@/app/lib/native/http';

export type AskHttp = (req: NativeHttpRequest) => Promise<NativeHttpResponse>;

/** The Nest that states its version on its page; an older one is not judged. */
const SINCE_MINOR = 102;
const ASK_MS = 8_000;
const WEBSITE = 'website.example';
/** A name without a dot is one of the home network for the Nest (`isHomeHost`). */
const HOME_NAME = 'nest';

interface PageFacts { v?: unknown; version?: unknown; code?: unknown }

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${ASK_MS / 1000} s`)), ASK_MS); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

function factsOf(res: NativeHttpResponse): PageFacts | null {
  try {
    const o = JSON.parse(new TextDecoder().decode(res.body)) as PageFacts | null;
    return o && typeof o === 'object' && o.v === '1' ? o : null;
  } catch { return null; }
}

function grantOf(res: NativeHttpResponse): string | null {
  const hit = Object.entries(res.headers).find(([k]) => k.toLowerCase() === 'access-control-allow-origin');
  return hit ? hit[1] : null;
}

const asWebsite = (ask: AskHttp, url: string, host: string) =>
  inTime(ask({ method: 'GET', url, headers: { Host: host, Origin: `http://${WEBSITE}` } }));

/** Pages of Nests at these hosts that are new enough to be judged, and what else answered. */
export async function findNestPages(ask: AskHttp, hosts: readonly string[]): Promise<{ pages: string[]; older: number }> {
  // Port 80, or 8780 where 80 was taken (10.91).
  const bases = [...new Set(hosts)].flatMap((h) => [`http://${h}`, `http://${h}:8780`]);
  const found = await Promise.all(bases.map(async (base) => {
    const res = await asWebsite(ask, `${base}/nest-home.json`, HOME_NAME).catch(() => null);
    const facts = res?.status === 200 ? factsOf(res) : null;
    if (!facts) return null;
    const [major, minor] = String(facts.version ?? '').split('.').map(Number);
    return { base, judged: major > 1 || (major === 1 && minor >= SINCE_MINOR) };
  }));
  return {
    pages: found.flatMap((f) => (f?.judged ? [f.base] : [])),
    older: found.filter((f) => f && !f.judged).length,
  };
}

/** Throws when a website could read this Nest's page. Names no address and no content. */
export async function checkNestPageShut(ask: AskHttp, base: string): Promise<void> {
  for (const path of ['/nest-home.json', '/']) {
    const res = await asWebsite(ask, base + path, HOME_NAME);
    if (res.status !== 200) throw new Error(`${path} answered ${res.status}, so nothing is proven`);
    const grant = grantOf(res);
    if (grant !== null) throw new Error(`the Nest lets websites read ${path} (Access-Control-Allow-Origin: ${grant.slice(0, 60)})`);
    if (path === '/nest-home.json' && factsOf(res)?.code !== undefined) throw new Error('/nest-home.json carries the pairing code');
  }
  // Under a website's own name the Nest sends on to its IP address. The shell
  // follows: to the page (no facts), or in a circle when it keeps the name.
  let facts: PageFacts | null = null;
  try {
    facts = factsOf(await asWebsite(ask, `${base}/nest-home.json`, WEBSITE));
  } catch (e) {
    if (!/redirect/i.test(String(e))) throw e;
  }
  if (facts) throw new Error('the Nest answers under the name of a website (DNS rebinding)');
}
